import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { celMaiBunAbonament } from "./forma";

/*
 * Baza de proba a abonamentului: cele trei tabele pe care le atinge (`abonamente_magazin`, `businesses`,
 * `users_profile`), in memorie, cu regulile din migratia etapei E3
 * (docs/magazine-si-roluri/migratii/2027-02-15-abonament-pe-magazin.sql).
 *
 * ⚠ Regulile de aici sunt COPII ale celor din baza: un rand e al unui magazin sau in asteptare; un magazin are cel
 * mult un rand; o plata facuta inaintea magazinului are un singur rand, pentru totdeauna; magazinul nou ia randul
 * platit care il astepta. Cele adevarate se probeaza pe baza (`scripts/tests/proba-abonament-magazin.sql`). Cine
 * schimba migratia schimba si aici.
 */

const PLANURI = ["free", "basic", "premium", "ultra"];
const INTERVALE = ["monthly", "annual"];
const SURSE = ["copiat", "stripe", "admin"];

/** Un identificator de magazin in forma pe care o are in baza (UUID), usor de recunoscut intr-un mesaj de proba. */
export function idMagazin(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function bazaAbonamente(): BazaInMemorie {
  const baza = new BazaInMemorie();

  baza.tabel("users_profile", {
    implicite: () => ({
      full_name: "", role: "user", plan: "free", plan_interval: null, plan_expires_at: null,
      payment_failed_at: null, stripe_customer_id: null,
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

  return baza;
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
