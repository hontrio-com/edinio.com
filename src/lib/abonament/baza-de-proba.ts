import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { celMaiBunAbonament } from "./forma";

/*
 * Baza de proba a abonamentului: cele trei tabele pe care le atinge (`abonamente_magazin`, `businesses`,
 * `users_profile`) si cele doua ale echipei (`roluri_magazin`, `membri_magazin`), in memorie, cu regulile din migratia etapei E3
 * (migrations/2027-02-15-abonament-pe-magazin.sql).
 *
 * ⚠ Regulile de aici sunt COPII ale celor din baza: un rand e al unui magazin sau in asteptare; un magazin are cel
 * mult un rand; o plata facuta inaintea magazinului are un singur rand, pentru totdeauna; magazinul nou ia randul
 * platit care il astepta. Cele adevarate se probeaza pe baza (`scripts/tests/proba-abonament-magazin.sql`). Cine
 * schimba migratia schimba si aici.
 */

const PLANURI = ["free", "basic", "premium", "ultra"];
const INTERVALE = ["monthly", "annual"];
const SURSE = ["copiat", "stripe", "admin", "testare"];

/** Un identificator de magazin in forma pe care o are in baza (UUID), usor de recunoscut intr-un mesaj de proba. */
export function idMagazin(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function bazaAbonamente(): BazaInMemorie {
  const baza = new BazaInMemorie();

  baza.tabel("users_profile", {
    implicite: () => ({
      full_name: "", role: "user", plan: "free", plan_interval: null, plan_expires_at: null,
      payment_failed_at: null, stripe_customer_id: null, testarea_folosita_la: null,
    }),
  });

  baza.tabel("businesses", {
    /*
     * ⚠ Identificator in forma de UUID, nu „magazin-1”: webhookul IGNORA un `business_id` din metadate care nu arata a
     * identificator. Cu nume scurte, scenariile ar merge fara s-o stie pe drumul abonamentelor vechi (dupa cont), nu pe
     * cel al magazinului numit in plata, si ar trece din intamplare.
     */
    implicite: (b) => ({ id: idMagazin(b.numar()), suspended_until: null, created_at: b.clipa() }),
    /* Declansatorul `businesses_revendica_abonamentul`: magazinul nou ia cel mai bun rand care il astepta. */
    dupaInserare: (nou, b) => {
      const asteapta = b.randuri("abonamente_magazin")
        .filter((r) => r.cont_in_asteptare === nou.user_id && r.business_id === null)
        .sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
      const ales = celMaiBunAbonament(asteapta as { plan: string; plan_expires_at: string | null }[]) as Rand | null;
      if (ales) b.schimba("abonamente_magazin", (r) => r.id === ales.id, { business_id: nou.id, cont_in_asteptare: null });
    },
    /* `abonamente_magazin_business_id_fkey ... on delete cascade`. */
    dupaStergere: (sters, b) => b.sterge("abonamente_magazin", (r) => r.business_id === sters.id),
  });

  baza.tabel("abonamente_magazin", {
    implicite: (b) => ({
      id: `rand-${b.numar()}`, business_id: null, cont_in_asteptare: null,
      plan: "free", plan_interval: null, plan_expires_at: null, payment_failed_at: null,
      stripe_customer_id: null, stripe_subscription_id: null,
      sursa: "copiat", nascut_in_asteptare: false, created_at: b.clipa(),
    }),
    /* Declansatorul `abonamente_magazin_nascut_in_asteptare`: semnul il pune baza si nu se mai schimba. */
    inainteDeScriere: (nou, vechi) => {
      nou.nascut_in_asteptare = vechi ? vechi.nascut_in_asteptare : nou.cont_in_asteptare !== null && nou.cont_in_asteptare !== undefined;
    },
    verifica: (r) => {
      const alMagazinului = r.business_id !== null && r.business_id !== undefined;
      const inAsteptare = r.cont_in_asteptare !== null && r.cont_in_asteptare !== undefined;
      if (alMagazinului === inAsteptare) return "abonamente_magazin_al_cui_check";
      if (!PLANURI.includes(r.plan as string)) return "abonamente_magazin_plan_check";
      if (r.plan_interval !== null && !INTERVALE.includes(r.plan_interval as string)) return "abonamente_magazin_plan_interval_check";
      if (!SURSE.includes(r.sursa as string)) return "abonamente_magazin_sursa_check";
      return null;
    },
    unice: [
      { nume: "abonamente_magazin_business_id_key", coloane: ["business_id"] },
      {
        nume: "abonamente_magazin_o_plata_un_magazin_key",
        coloane: ["stripe_subscription_id"],
        unde: (r) => r.nascut_in_asteptare === true,
      },
    ],
  });

  /*
   * Echipa (etapa E6, migrations/2027-02-17-roluri-in-baza.sql). Poarta (`lib/acces/magazin`)
   * citeste randul omului din `membri_magazin` impreuna cu rolul lui cand magazinul nu e al contului, deci tabelele
   * trebuie sa existe si in probele in care nu e niciun membru.
   */
  baza.tabel("roluri_magazin", {
    implicite: (b) => ({ id: `rol-${b.numar()}`, business_id: null, cheie: null, nume: "", descriere: "", permisiuni: [] }),
  });
  baza.tabel("membri_magazin", {
    implicite: (b) => ({ stare: "activ", invitat_de: null, created_at: b.clipa() }),
    unice: [{ nume: "membri_magazin_pkey", coloane: ["business_id", "user_id"] }],
    legaturi: { roluri_magazin: "rol_id" },
  });

  /*
   * TESTAREA GRATUITA (migrations/2027-03-06-testarea-gratuita.sql): copia functiei `porneste_testarea`,
   * pas cu pas. Fara tranzactii aici: ordonarea a doua chemari deodata pe randul contului se probeaza pe baza
   * (repetitia migratiei si proba pe DEMO), nu in memorie. Marginile (1-30 de zile, contul lipsa) arunca, ca `raise`.
   */
  baza.functie("porneste_testarea", (a, b) => {
    const cont = a.p_cont as string | null;
    const zile = a.p_zile as number | null;
    if (!cont) throw new Error("porneste_testarea: contul lipseste");
    if (zile === null || zile === undefined || zile < 1 || zile > 30) {
      throw new Error(`porneste_testarea: ${zile} zile, in afara marginilor (1-30)`);
    }
    const acum = Date.now();
    if (b.randuri("businesses").some((r) => r.user_id === cont)) return null;

    const testareaCareAsteapta = (): string | null => {
      const ale = b.randuri("abonamente_magazin")
        .filter((r) => r.cont_in_asteptare === cont && r.business_id === null && r.sursa === "testare"
          && typeof r.plan_expires_at === "string" && Date.parse(r.plan_expires_at) > acum)
        .map((r) => r.plan_expires_at as string)
        .sort((x, y) => Date.parse(y) - Date.parse(x));
      return ale[0] ?? null;
    };
    const asteapta = testareaCareAsteapta();
    if (asteapta) return asteapta;
    if (b.randuri("abonamente_magazin").some((r) => r.cont_in_asteptare === cont)) return null;

    const pana = new Date(acum + zile * 86_400_000).toISOString();
    const profil = b.randuri("users_profile").find((r) => r.id === cont);
    const areDrept = !!profil && profil.testarea_folosita_la === null && (profil.plan ?? "free") === "free"
      && profil.plan_expires_at === null;
    if (!areDrept) return testareaCareAsteapta();
    b.schimba("users_profile", (r) => r.id === cont, {
      testarea_folosita_la: new Date(acum).toISOString(), plan: "free", plan_expires_at: pana, plan_interval: null,
    });
    const scris = b.executa(b.from("abonamente_magazin").insert({
      cont_in_asteptare: cont, plan: "free", plan_interval: null, plan_expires_at: pana, sursa: "testare",
    }));
    if (scris.error) throw new Error(scris.error.message);
    return pana;
  });

  return baza;
}

/** Un rol: de sistem (fara `business_id`) sau al unui magazin. Intoarce identificatorul. */
export async function rolNou(baza: BazaInMemorie, campuri: Rand = {}): Promise<string> {
  const { data } = await baza.from("roluri_magazin").insert(campuri).select("id").single();
  return (data as { id: string }).id;
}

/** Un membru al magazinului, cu rolul dat (activ, daca `campuri` nu spune altfel). */
export async function membruNou(baza: BazaInMemorie, businessId: string, userId: string, rolId: string, campuri: Rand = {}): Promise<void> {
  await baza.from("membri_magazin").insert({ business_id: businessId, user_id: userId, rol_id: rolId, ...campuri });
}

/** Baza de proba, turnata la tipul clientului pe care il cere codul. */
export function client(baza: BazaInMemorie): SupabaseClient<Database> {
  return baza as unknown as SupabaseClient<Database>;
}

/** Un cont (rand in `users_profile`). Intoarce identificatorul. */
export async function contNou(baza: BazaInMemorie, id: string, campuri: Rand = {}): Promise<string> {
  await baza.from("users_profile").insert({ id, ...campuri });
  return id;
}

/**
 * Un magazin al contului, creat ca in aplicatie (INSERT in `businesses`, deci cu declansatorul de revendicare).
 * Intoarce identificatorul.
 */
export async function magazinNou(baza: BazaInMemorie, userId: string, campuri: Rand = {}): Promise<string> {
  const { data } = await baza.from("businesses").insert({ user_id: userId, ...campuri }).select("id").single();
  return (data as { id: string }).id;
}

/** Randul de abonament al unui magazin, sau `undefined`. */
export function abonamentul(baza: BazaInMemorie, businessId: string): Rand | undefined {
  return baza.randuri("abonamente_magazin").find((r) => r.business_id === businessId);
}
