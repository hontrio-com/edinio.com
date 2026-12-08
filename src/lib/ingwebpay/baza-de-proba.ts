import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";

/*
 * NUMAI PENTRU PROBE. Copiile din memorie ale lucrurilor din baza de care atarna datele de acces ING WebPay
 * (`migrations/2027-03-02-ingwebpay.sql`, sectiunea 4, si `jsonb_merge_config`):
 *
 *   ingwebpay_refuzuri           socoteala verificarilor neprimite, pe cont (magazin, mediu, utilizator)
 *   ingwebpay_noteaza_refuz      ING nu a primit datele: socoteala creste; cu `p_opreste`, intrerupatorul
 *   ingwebpay_noteaza_primire    ING a primit datele: socoteala se sterge; legatura se bifeaza verificata
 *   jsonb_merge_config           imbinarea unui petic in `ingwebpay_config`, cu parola pastrata cand vine goala
 *
 * Si tabelele platilor (`puneTabeleleIngInBaza`), ca probele serverului si ale panoului sa lucreze pe aceeasi baza.
 *
 * ⚠ Sunt COPII: regulile adevarate sunt cele din SQL si se probeaza pe o baza adevarata, la repetitia migratiei.
 * Aici stau ca probele serverului si ale salvarii sa vada aceleasi urmari ca in productie (cine a pus intrerupatorul,
 * pe ce versiune, cat arata socoteala), nu ca sa dovedeasca functiile.
 */

const obiect = (v: unknown): Rand | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rand) : null);

/** Contul unei configurari, cum il citeste functia din baza: mediul din `sandbox`, utilizatorul cu litere mici. */
function contulConfigurarii(c: Rand): { mediu: string; utilizator: string } {
  return { mediu: c.sandbox === false ? "live" : "test", utilizator: String(c.username ?? "").trim().toLowerCase() };
}

function configurarea(x: BazaInMemorie, magazin: unknown): Rand | null {
  return obiect(x.randuri("store_settings").find((r) => r.business_id === magazin)?.ingwebpay_config);
}

/**
 * `jsonb_merge_config`, cat foloseste salvarea ING: peticul se imbina peste ce e in baza; parola (singura cale
 * secreta) sosita goala o pastreaza pe cea veche, iar `null` scris anume o sterge. Fara rand de setari nu scrie
 * nimic si NU da eroare (ca functia adevarata): de aceea salvarea reciteste.
 *
 * Exportata ca o proba sa o poata inveli (sa vada peticul ori sa schimbe randul chiar inaintea imbinarii).
 */
export function imbinaConfigIngInBaza(a: Rand, x: BazaInMemorie): null {
  if (a.p_column !== "ingwebpay_config") throw new Error(`baza de proba: jsonb_merge_config pe „${String(a.p_column)}” nu e copiata`);
  const petic = obiect(a.p_patch);
  if (!petic) throw new Error("peticul trebuie sa fie un obiect jsonb");
  const rand = x.randuri("store_settings").find((r) => r.business_id === a.p_business_id);
  if (!rand) return null;
  const curent = obiect(rand.ingwebpay_config) ?? {};
  const nou: Rand = { ...curent, ...petic };
  if ("password" in petic && petic.password === null) delete nou.password;
  else if (!String(nou.password ?? "") && String(curent.password ?? "")) nou.password = curent.password;
  x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { ingwebpay_config: nou });
  return null;
}

const STARI = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];

/**
 * Tabelele pe care lucreaza platile ING WebPay: magazinul, setarile, notificarile, comenzile si `ingwebpay_plati`, cu
 * valorile implicite, indecsii unici, verificarile si declansatorul din migratie. Plus `aplica_tranzitia_comenzii`,
 * cat ii trebuie marcarii unei comenzi platite.
 */
export function puneTabeleleIngInBaza(b: BazaInMemorie): BazaInMemorie {
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("ingwebpay_plati", {
      implicite: (x) => ({
        id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
        stare: "creata", moneda: "RON", intors_bani: 0, istoric: [],
        numar_trimis: null, ing_order_id: null, numar_ing: null, status_ing: null, action_code: null, action_code_descriere: null,
        adresa_plata: null, valabila_pana: null, motiv: null, depus_bani: null, semnal: null, interogata_la: null,
        created_at: x.clipa(), updated_at: x.clipa(),
      }),
      unice: [
        { nume: "ingwebpay_plati_ing_order_idx", coloane: ["ing_order_id"] },
        { nume: "ingwebpay_plati_numar_trimis_idx", coloane: ["business_id", "mediu", "numar_trimis"] },
        { nume: "ingwebpay_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },
      ],
      /* Copia verificarilor din migratie (`migrations/2027-03-02-ingwebpay.sql`). */
      verifica: (r) => {
        if (!STARI.includes(String(r.stare))) return "ingwebpay_plati_stare_check";
        if (r.mediu !== "test" && r.mediu !== "live") return "ingwebpay_plati_mediu_check";
        if (!(Number(r.suma_bani) > 0)) return "ingwebpay_plati_suma_check";
        if (r.intors_bani !== null && !(Number(r.intors_bani) >= 0)) return "ingwebpay_plati_intors_check";
        if (r.depus_bani !== null && !(Number(r.depus_bani) >= 0)) return "ingwebpay_plati_depus_check";
        if (r.status_ing !== null && !(Number(r.status_ing) >= 0 && Number(r.status_ing) <= 7)) return "ingwebpay_plati_status_check";
        if (!Array.isArray(r.istoric)) return "ingwebpay_plati_istoric_check";
        return null;
      },
      /* Cheia straina spre comanda: cronul isi alege platile incasate si nemarcate cu `orders!inner(...)`. */
      legaturi: { orders: "order_id" },
      /* Declansatorul `set_updated_at`: fiecare scriere muta `updated_at` (pe el sta lacatul optimist). */
      inainteDeScriere: (nou, vechi) => { if (vechi) nou.updated_at = new Date(Date.parse(String(vechi.updated_at)) + 1000 + Math.floor(Math.random() * 1000)).toISOString(); },
    });
  b.functie("aplica_tranzitia_comenzii", (a, x) => {
    x.schimba("orders", (r) => r.id === a.p_order_id, { payment_status: a.p_payment_status, status: a.p_status });
    return { gasit: x.randuri("orders").some((r) => r.id === a.p_order_id) };
  });
  return b;
}

/** Declara tabelul socotelii si functiile de acces in baza de proba. */
export function puneAccesulIngInBaza(b: BazaInMemorie): BazaInMemorie {
  b.tabel("ingwebpay_refuzuri", {
    implicite: () => ({ refuzuri: 0, ultimul_la: new Date().toISOString() }),
    unice: [{ nume: "ingwebpay_refuzuri_pkey", coloane: ["business_id", "mediu", "utilizator"] }],
    verifica: (r) => {
      if (r.mediu !== "test" && r.mediu !== "live") return "ingwebpay_refuzuri_mediu_check";
      if (!(Number(r.refuzuri) >= 0)) return "ingwebpay_refuzuri_numar_check";
      return null;
    },
  });

  b.functie("ingwebpay_noteaza_refuz", (a, x) => {
    const utilizator = String(a.p_utilizator ?? "").trim().toLowerCase();
    if (!a.p_business_id || (a.p_mediu !== "test" && a.p_mediu !== "live") || !utilizator) return null;
    const alContului = (r: Rand) => r.business_id === a.p_business_id && r.mediu === a.p_mediu && r.utilizator === utilizator;
    const rand = x.randuri("ingwebpay_refuzuri").find(alContului);
    const refuzuri = Number(rand?.refuzuri ?? 0) + 1;
    if (rand) x.schimba("ingwebpay_refuzuri", alContului, { refuzuri, ultimul_la: new Date().toISOString() });
    else x.executa(x.from("ingwebpay_refuzuri").insert({ business_id: a.p_business_id, mediu: a.p_mediu, utilizator, refuzuri }));

    let opritAcum = false;
    if (a.p_opreste === true) {
      const c = configurarea(x, a.p_business_id);
      const cont = c ? contulConfigurarii(c) : null;
      if (c && cont
        && String(c.versiune_acces ?? "") === String(a.p_versiune ?? "")
        && cont.utilizator === utilizator && cont.mediu === a.p_mediu
        && String(c.acces_refuzat_la ?? "") === "") {
        x.schimba("store_settings", (r) => r.business_id === a.p_business_id, {
          ingwebpay_config: {
            ...c,
            acces_refuzat_la: new Date().toISOString(),
            acces_refuzat_mesaj: String(a.p_mesaj ?? "").slice(0, 300),
            legatura_verificata: false,
          },
        });
        opritAcum = true;
      }
    }
    return { refuzuri, oprit_acum: opritAcum };
  });

  b.functie("ingwebpay_noteaza_primire", (a, x) => {
    const utilizator = String(a.p_utilizator ?? "").trim().toLowerCase();
    if (!a.p_business_id || (a.p_mediu !== "test" && a.p_mediu !== "live") || !utilizator) return false;
    x.sterge("ingwebpay_refuzuri", (r) => r.business_id === a.p_business_id && r.mediu === a.p_mediu && r.utilizator === utilizator);
    const c = configurarea(x, a.p_business_id);
    const cont = c ? contulConfigurarii(c) : null;
    if (!c || !cont
      || String(c.versiune_acces ?? "") !== String(a.p_versiune ?? "")
      || cont.utilizator !== utilizator || cont.mediu !== a.p_mediu
      || String(c.acces_refuzat_la ?? "") !== ""
      || c.legatura_verificata === true) return false;
    x.schimba("store_settings", (r) => r.business_id === a.p_business_id, { ingwebpay_config: { ...c, legatura_verificata: true } });
    return true;
  });

  b.functie("jsonb_merge_config", imbinaConfigIngInBaza);

  return b;
}

/** Socoteala unui cont, cum sta in baza de proba (0 = fara rand). */
export function refuzurileDinBaza(b: BazaInMemorie, magazin: string, mediu: "test" | "live", utilizator: string): number {
  const rand = b.randuri("ingwebpay_refuzuri").find((r) => r.business_id === magazin && r.mediu === mediu && r.utilizator === utilizator.toLowerCase());
  return Number(rand?.refuzuri ?? 0);
}
