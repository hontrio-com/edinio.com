import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";

/*
 * NUMAI PENTRU PROBE. Copiile din memorie ale lucrurilor din baza pe care lucreaza UniCredit eGenius
 * (`migrations/2027-03-03-egenius.sql`, `jsonb_merge_config` si registrul de operatii externe):
 *
 *   egenius_plati                platile, cu valorile implicite, verificarile, indexul „o singura plata in pregatire”
 *                                si declansatorul `updated_at` din migratie
 *   egenius_noteaza_refuz        banca a refuzat datele de acces: intrerupatorul, pe acelasi ID si aceeasi versiune
 *   egenius_noteaza_primire      banca a primit datele: legatura se bifeaza verificata
 *   jsonb_merge_config           imbinarea unui petic in `egenius_config`, cu cele doua secrete pastrate cand vin goale
 *   operatii_externe + functii   registrul sub care pleaca rambursarea din panou
 *
 * ⚠ Sunt COPII: regulile adevarate sunt cele din SQL si se probeaza pe o baza adevarata, la repetitia migratiei pe o
 * baza goala. Aici stau ca probele serverului, ale cronului si ale panoului sa vada aceleasi urmari ca in productie
 * (cine a pus intrerupatorul, pe ce versiune, ce a tinut registrul), nu ca sa dovedeasca functiile.
 *
 * ⚠ Fara `consuma_limita`, INTENTIONAT: regula comuna a banilor intorsi (`lib/plati/banii-s-au-intors.ts`) isi tine
 * memoria vestilor in ea, prin clientul primit. Fara ea spune „e prima oara” de fiecare data, deci ce opreste in probe
 * o veste repetata e numai memoria PLATII (`intors_bani`, `contestata`, `semnal`): exact ce au de dovedit probele.
 */

const obiect = (v: unknown): Rand | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rand) : null);

function configurarea(x: BazaInMemorie, magazin: unknown): Rand | null {
  return obiect(x.randuri("store_settings").find((r) => r.business_id === magazin)?.egenius_config);
}

/** Caile secrete ale `egenius_config` (`privat.campuri_secrete`, in migratie). */
const SECRETE = ["api_password", "secret_notificari"] as const;

/**
 * `jsonb_merge_config`, cat foloseste salvarea eGenius: peticul se imbina peste ce e in baza; un secret sosit gol il
 * pastreaza pe cel vechi, iar `null` scris anume il sterge. Fara rand de setari nu scrie nimic si NU da eroare (ca
 * functia adevarata): de aceea salvarea reciteste.
 *
 * Exportata ca o proba sa o poata inveli (sa vada peticul ori sa schimbe randul chiar inaintea imbinarii).
 */
export function imbinaConfigEgeniusInBaza(a: Rand, x: BazaInMemorie): null {
  if (a.p_column !== "egenius_config") throw new Error(`baza de proba: jsonb_merge_config pe „${String(a.p_column)}” nu e copiata`);
  const petic = obiect(a.p_patch);
  if (!petic) throw new Error("peticul trebuie sa fie un obiect jsonb");
  const rand = x.randuri("store_settings").find((r) => r.business_id === a.p_business_id);
  if (!rand) return null;
  const curent = obiect(rand.egenius_config) ?? {};
  const nou: Rand = { ...curent, ...petic };
  for (const cale of SECRETE) {
    if (cale in petic && petic[cale] === null) delete nou[cale];
    else if (!String(nou[cale] ?? "") && String(curent[cale] ?? "")) nou[cale] = curent[cale];
  }
  x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { egenius_config: nou });
  return null;
}

const STARI = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];
const sumaBuna = (v: unknown): boolean => v === null || v === undefined || Number(v) >= 0;

/**
 * Tabelele pe care lucreaza platile UniCredit eGenius: magazinul, setarile, notificarile, comenzile si
 * `egenius_plati`, cu valorile implicite, indexul unic, verificarile si declansatorul din migratie. Plus
 * `aplica_tranzitia_comenzii`, cat ii trebuie regulii comune a banilor intorsi.
 *
 * ⚠ CEASUL E CEL ADEVARAT, ca in baza (`default now()`, declansatorul `set_updated_at`): un rand scris acum e „de
 * acum”, iar o scriere muta `updated_at` la clipa ei (cronul isi socoteste pauzele dupa el). Clipele sunt totusi strict
 * crescatoare: doua randuri scrise in aceeasi milisecunda au o ordine, iar o scriere schimba mereu `updated_at` (pe el
 * sta lacatul optimist).
 */
export function puneTabeleleEgeniusInBaza(b: BazaInMemorie): BazaInMemorie {
  let ultima = 0;
  const acum = (): string => {
    ultima = Math.max(Date.now(), ultima + 1);
    return new Date(ultima).toISOString();
  };
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("egenius_plati", {
      implicite: (x) => {
        const clipa = acum();
        return {
          id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
          moneda: "RON", stare: "creata", intors_bani: 0, contestata: false, istoric: [],
          sesiune_id: null, indicator_succes: null, succes_pagina_la: null, status_banca: null, valabila_pana: null, motiv: null,
          cod_refuz: null, incasat_bani: null, autorizat_bani: null, semnal: null, interogata_la: null, notificata_la: null,
          created_at: clipa, updated_at: clipa,
        };
      },
      unice: [
        { nume: "egenius_plati_pkey", coloane: ["id"] },
        { nume: "egenius_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },
      ],
      /* Copia verificarilor din migratie (`migrations/2027-03-03-egenius.sql`, sectiunea 3). */
      verifica: (r) => {
        if (!STARI.includes(String(r.stare))) return "egenius_plati_stare_check";
        if (r.mediu !== "test" && r.mediu !== "live") return "egenius_plati_mediu_check";
        if (r.operatie !== "PURCHASE" && r.operatie !== "AUTHORIZE") return "egenius_plati_operatie_check";
        if (!(Number(r.suma_bani) > 0)) return "egenius_plati_suma_check";
        if (!sumaBuna(r.incasat_bani)) return "egenius_plati_incasat_check";
        if (!sumaBuna(r.autorizat_bani)) return "egenius_plati_autorizat_check";
        if (!sumaBuna(r.intors_bani)) return "egenius_plati_intors_check";
        if (!Array.isArray(r.istoric)) return "egenius_plati_istoric_check";
        return null;
      },
      /* Cheia straina spre comanda: cronul isi alege platile incasate si nemarcate cu `orders!inner(...)`. */
      legaturi: { orders: "order_id" },
      /* Declansatorul `set_updated_at`: fiecare scriere muta `updated_at` la clipa ei. */
      inainteDeScriere: (nou, vechi) => {
        if (!vechi) return;
        ultima = Math.max(Date.now(), ultima + 1, Date.parse(String(vechi.updated_at)) + 1);
        nou.updated_at = new Date(ultima).toISOString();
      },
    });
  b.functie("aplica_tranzitia_comenzii", (a, x) => {
    x.schimba("orders", (r) => r.id === a.p_order_id, { payment_status: a.p_payment_status, status: a.p_status });
    return { gasit: x.randuri("orders").some((r) => r.id === a.p_order_id) };
  });
  return b;
}

/** Functiile de acces din migratie (sectiunea 4) si imbinarea configurarii, copiate in baza de proba. */
export function puneAccesulEgeniusInBaza(b: BazaInMemorie): BazaInMemorie {
  /* Aceleasi conditii ca in `where`-ul celor doua functii: acelasi ID (fara spatii), aceeasi versiune, neoprita. */
  const aContului = (c: Rand | null, a: Rand, comerciant: string): c is Rand => !!c
    && String(c.versiune_acces ?? "") === String(a.p_versiune ?? "")
    && String(c.merchant_id ?? "").trim() === comerciant
    && String(c.acces_refuzat_la ?? "") === "";

  b.functie("egenius_noteaza_refuz", (a, x) => {
    const comerciant = String(a.p_merchant_id ?? "").trim();
    if (!a.p_business_id || !comerciant) return null;
    const c = configurarea(x, a.p_business_id);
    if (!aContului(c, a, comerciant)) return false;
    x.schimba("store_settings", (r) => r.business_id === a.p_business_id, {
      egenius_config: {
        ...c,
        acces_refuzat_la: new Date().toISOString(),
        acces_refuzat_mesaj: String(a.p_mesaj ?? "").slice(0, 300),
        legatura_verificata: false,
      },
    });
    return true;
  });

  b.functie("egenius_noteaza_primire", (a, x) => {
    const comerciant = String(a.p_merchant_id ?? "").trim();
    if (!a.p_business_id || !comerciant) return false;
    const c = configurarea(x, a.p_business_id);
    if (!aContului(c, a, comerciant) || c.legatura_verificata === true) return false;
    x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { egenius_config: { ...c, legatura_verificata: true } });
    return true;
  });

  b.functie("jsonb_merge_config", imbinaConfigEgeniusInBaza);

  return b;
}

/**
 * Registrul de operatii externe (`rezerva_operatie_externa`, `incheie_operatie_externa`,
 * `marcheaza_operatie_anulata`), cat ii trebuie rambursarii: o cheie cu un rand viu (`in_curs`, `reusit`,
 * `necunoscut`) nu se mai rezerva si raspunsul poarta starea lui; dupa un rand `esuat` ori `anulat` se scrie altul,
 * nou. Randurile stau in tabelul `operatii_externe` al bazei de proba.
 */
export function puneRegistrulInBaza(b: BazaInMemorie): BazaInMemorie {
  b.tabel("operatii_externe", {
    implicite: (x) => ({
      id: `op-${x.numar()}`, stare: "in_curs", incercari: 1, referinta_externa: null, detalii: null, ultima_eroare: null,
      creat_la: new Date().toISOString(), actualizat_la: new Date().toISOString(),
    }),
  });
  const VII = ["in_curs", "reusit", "necunoscut"];
  b.functie("rezerva_operatie_externa", (a, x) => {
    if (!String(a.p_cheie ?? "").trim()) return { rezervat: false, motiv: "fara cheie" };
    if (a.p_order_id) {
      const comanda = x.randuri("orders").find((r) => r.id === a.p_order_id);
      if (!comanda) return { rezervat: false, motiv: "comanda negasita" };
      if (comanda.business_id !== a.p_business_id) return { rezervat: false, motiv: "alt magazin" };
    }
    /* Indexul unic al registrului priveste numai randurile VII: unul `esuat` ori `anulat` lasa loc altuia, nou. */
    const viu = (r: Rand) => r.business_id === a.p_business_id && r.cheie === a.p_cheie && VII.includes(String(r.stare));
    const vechi = x.randuri("operatii_externe").find(viu);
    if (vechi) {
      x.schimba("operatii_externe", viu, { incercari: Number(vechi.incercari ?? 1) + 1 });
      return {
        rezervat: false, motiv: vechi.stare, id: vechi.id, referinta_externa: vechi.referinta_externa, detalii: vechi.detalii,
        incercari: Number(vechi.incercari ?? 1) + 1, ultima_eroare: vechi.ultima_eroare, creat_la: vechi.creat_la,
      };
    }
    const scris = x.executa(x.from("operatii_externe").insert({
      business_id: a.p_business_id, order_id: a.p_order_id, fel: a.p_fel, furnizor: a.p_furnizor, cheie: a.p_cheie,
    }).select("id"));
    return { rezervat: true, id: (scris.data as Rand[])[0].id };
  });
  /*
   * Ca functia adevarata: se incheie numai un rand inca NEHOTARAT (`in_curs`, `necunoscut`); referinta si detaliile
   * date `null` le pastreaza pe cele vechi; un rand deja hotarat raspunde `deja: true` si nu se atinge.
   */
  b.functie("incheie_operatie_externa", (a, x) => {
    if (!["reusit", "esuat", "necunoscut"].includes(String(a.p_stare))) return { gasit: false, motiv: "stare nevalida" };
    const rand = x.randuri("operatii_externe").find((r) => r.id === a.p_id);
    if (!rand) return { gasit: false };
    if ((rand.business_id ?? null) !== (a.p_business_id ?? null)) return { gasit: false, motiv: "alt magazin" };
    if (rand.stare !== "in_curs" && rand.stare !== "necunoscut") {
      return { gasit: true, deja: true, stare: rand.stare, referinta_externa: rand.referinta_externa };
    }
    const referinta = a.p_referinta_externa ?? rand.referinta_externa ?? null;
    x.schimba("operatii_externe", (r) => r.id === a.p_id, {
      stare: a.p_stare, referinta_externa: referinta, detalii: a.p_detalii ?? rand.detalii ?? null,
      ultima_eroare: a.p_stare === "reusit" ? null : (a.p_eroare ?? rand.ultima_eroare ?? null),
      actualizat_la: new Date().toISOString(),
    });
    return { gasit: true, stare: a.p_stare, referinta_externa: referinta };
  });
  /* Ca functia adevarata: elibereaza numai un rand `reusit` ori `necunoscut` (unul inca `in_curs` nu se atinge). */
  b.functie("marcheaza_operatie_anulata", (a, x) => {
    if (!String(a.p_cheie ?? "").trim()) return { gasit: false, motiv: "argumente lipsa" };
    const aCheii = (r: Rand) => (r.business_id ?? null) === (a.p_business_id ?? null) && r.cheie === a.p_cheie
      && (r.stare === "reusit" || r.stare === "necunoscut");
    const rand = x.randuri("operatii_externe").find(aCheii);
    if (!rand) return { gasit: false };
    x.schimba("operatii_externe", aCheii, { stare: "anulat", actualizat_la: new Date().toISOString() });
    return { gasit: true, referinta_externa: rand.referinta_externa };
  });
  return b;
}
