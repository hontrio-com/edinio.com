import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";
import { PRIMUL_NUMAR_GP } from "./cerere";

/*
 * NUMAI PENTRU PROBE. Copiile din memorie ale lucrurilor din baza pe care lucreaza BCR GP webpay
 * (`migrations/2027-03-04-gpwebpay.sql`, `jsonb_merge_config` si registrul de operatii externe):
 *
 *   gpwebpay_plati               platile, cu valorile implicite, verificarile, numarul din sir, indexul „o singura
 *                                plata in pregatire” si declansatorul `updated_at` din migratie
 *   gpwebpay_numar_nou           un numar nou din acelasi sir (verificarea legaturii)
 *   gpwebpay_noteaza_refuz       GPE a respins datele de semnare: intrerupatorul, pe acelasi numar si aceeasi versiune
 *   gpwebpay_noteaza_primire     ce a aratat GPE (semnatura primita, serviciul web pornit ori nu)
 *   jsonb_merge_config           imbinarea unui petic in `gpwebpay_config`, cu cele doua secrete pastrate cand vin goale
 *   operatii_externe + functii   registrul sub care pleaca rambursarea din panou (aceeasi copie ca la eGenius)
 *
 * ⚠ Sunt COPII: regulile adevarate sunt cele din SQL si se probeaza pe o baza adevarata, la repetitia migratiei pe o
 * baza goala. Aici stau ca probele serverului, ale cronului si ale panoului sa vada aceleasi urmari ca in productie.
 *
 * ⚠ Fara `consuma_limita`, INTENTIONAT (ca la eGenius): plafoanele le tine lumea de proba, pe drumul `fetch`.
 */

export { puneRegistrulInBaza } from "@/lib/egenius/baza-de-proba";

const obiect = (v: unknown): Rand | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rand) : null);

function configurarea(x: BazaInMemorie, magazin: unknown): Rand | null {
  return obiect(x.randuri("store_settings").find((r) => r.business_id === magazin)?.gpwebpay_config);
}

/** Caile secrete ale `gpwebpay_config` (`privat.campuri_secrete`, in migratie). */
const SECRETE = ["cheie_privata", "parola_cheii"] as const;

/**
 * `jsonb_merge_config`, cat foloseste salvarea GP webpay: peticul se imbina peste ce e in baza; un secret sosit gol il
 * pastreaza pe cel vechi, iar `null` scris anume il sterge. Fara rand de setari nu scrie nimic si NU da eroare (ca
 * functia adevarata): de aceea salvarea reciteste.
 */
export function imbinaConfigGpInBaza(a: Rand, x: BazaInMemorie): null {
  if (a.p_column !== "gpwebpay_config") throw new Error(`baza de proba: jsonb_merge_config pe „${String(a.p_column)}” nu e copiata`);
  const petic = obiect(a.p_patch);
  if (!petic) throw new Error("peticul trebuie sa fie un obiect jsonb");
  const rand = x.randuri("store_settings").find((r) => r.business_id === a.p_business_id);
  if (!rand) return null;
  const curent = obiect(rand.gpwebpay_config) ?? {};
  const nou: Rand = { ...curent, ...petic };
  for (const cale of SECRETE) {
    if (cale in petic && petic[cale] === null) delete nou[cale];
    else if (!String(nou[cale] ?? "") && String(curent[cale] ?? "")) nou[cale] = curent[cale];
  }
  x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { gpwebpay_config: nou });
  return null;
}

const STARI = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];
const ULTIMUL_NUMAR = 999_999_999_999_999;

/**
 * Tabelele pe care lucreaza platile BCR GP webpay: magazinul, setarile, notificarile, comenzile si `gpwebpay_plati`,
 * cu valorile implicite, unicitatile, verificarile si declansatorul din migratie. Plus `aplica_tranzitia_comenzii`,
 * cat ii trebuie regulii comune a banilor intorsi, si `gpwebpay_numar_nou`, din ACELASI sir ca numerele platilor.
 *
 * ⚠ CEASUL E CEL ADEVARAT, ca in baza (vezi eGenius): clipele sunt strict crescatoare, iar o scriere muta mereu
 * `updated_at` (pe el sta lacatul optimist).
 */
export function puneTabeleleGpInBaza(b: BazaInMemorie): BazaInMemorie {
  let ultima = 0;
  const acum = (): string => {
    ultima = Math.max(Date.now(), ultima + 1);
    return new Date(ultima).toISOString();
  };
  /* 500000000000000 + `gpwebpay_numar_seq` (de la 1): primul numar e PRIMUL_NUMAR_GP, fara ciclu. */
  let sir = PRIMUL_NUMAR_GP - 1;
  const numarNou = (): number => {
    if (sir >= ULTIMUL_NUMAR) throw new Error("gpwebpay_numar_seq a ajuns la capat");
    return ++sir;
  };
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("gpwebpay_plati", {
      implicite: (x) => {
        const clipa = acum();
        return {
          id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
          numar: numarNou(), versiune_chei: null, moneda: "RON", stare: "creata", status_banca: null, motiv: null, cod_refuz: null,
          intors_bani: 0, numar_contestat: false, succes_semnat_la: null, trimisa_la: null, semnal: null, interogata_la: null,
          de_intrebat_la: null, istoric: [], created_at: clipa, updated_at: clipa,
        };
      },
      unice: [
        { nume: "gpwebpay_plati_pkey", coloane: ["id"] },
        { nume: "gpwebpay_plati_numar_key", coloane: ["numar"] },
        { nume: "gpwebpay_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },
      ],
      /* Copia verificarilor din migratie (`migrations/2027-03-04-gpwebpay.sql`, sectiunea 3). */
      verifica: (r) => {
        const numar = Number(r.numar);
        if (!Number.isSafeInteger(numar) || numar < PRIMUL_NUMAR_GP || numar > ULTIMUL_NUMAR) return "gpwebpay_plati_numar_check";
        if (r.mediu !== "test" && r.mediu !== "live") return "gpwebpay_plati_mediu_check";
        if (!/^[A-Za-z0-9]{2,10}$/.test(String(r.merchant_number ?? ""))) return "gpwebpay_plati_merchant_check";
        if (!(Number(r.suma_bani) > 0 && Number(r.suma_bani) <= 1_000_000_000)) return "gpwebpay_plati_suma_check";
        if (r.moneda !== "RON") return "gpwebpay_plati_moneda_check";
        if (!(r.intors_bani === null || r.intors_bani === undefined || Number(r.intors_bani) >= 0)) return "gpwebpay_plati_intors_check";
        if (!STARI.includes(String(r.stare))) return "gpwebpay_plati_stare_check";
        if (!Array.isArray(r.istoric)) return "gpwebpay_plati_istoric_check";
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
  b.functie("gpwebpay_numar_nou", () => numarNou());
  return b;
}

/** Functiile datelor de semnare din migratie (sectiunea 6) si imbinarea configurarii, copiate in baza de proba. */
export function puneAccesulGpInBaza(b: BazaInMemorie): BazaInMemorie {
  /* Aceleasi conditii ca in `where`-ul celor doua functii: acelasi numar (fara spatii), aceeasi versiune, neoprita. */
  const aContului = (c: Rand | null, a: Rand, comerciant: string): c is Rand => !!c
    && String(c.versiune_chei ?? "") === String(a.p_versiune ?? "")
    && String(c.merchant_number ?? "").trim() === comerciant
    && String(c.chei_refuzate_la ?? "") === "";

  b.functie("gpwebpay_noteaza_refuz", (a, x) => {
    const comerciant = String(a.p_merchant_number ?? "").trim();
    if (!a.p_business_id || !comerciant) return null;
    const c = configurarea(x, a.p_business_id);
    if (!aContului(c, a, comerciant)) return false;
    x.schimba("store_settings", (r) => r.business_id === a.p_business_id, {
      gpwebpay_config: {
        ...c,
        chei_refuzate_la: new Date().toISOString(),
        chei_refuzate_mesaj: String(a.p_mesaj ?? "").slice(0, 300),
        legatura_verificata: false,
      },
    });
    return true;
  });

  b.functie("gpwebpay_noteaza_primire", (a, x) => {
    const comerciant = String(a.p_merchant_number ?? "").trim();
    const serviciu = String(a.p_serviciu_web ?? "");
    if (!a.p_business_id || !comerciant || !["", "da", "nu"].includes(serviciu)) return false;
    const petic: Rand = {};
    if (a.p_verificata === true) petic.legatura_verificata = true;
    if (serviciu) petic.serviciu_web = serviciu;
    if (Object.keys(petic).length === 0) return false;
    const c = configurarea(x, a.p_business_id);
    if (!aContului(c, a, comerciant)) return false;
    /* `not (cfg @> patch)`: nimic de schimbat, nimic scris. */
    if (Object.entries(petic).every(([k, v]) => c[k] === v)) return false;
    x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { gpwebpay_config: { ...c, ...petic } });
    return true;
  });

  b.functie("jsonb_merge_config", imbinaConfigGpInBaza);

  return b;
}
