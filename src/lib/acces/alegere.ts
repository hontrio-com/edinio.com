import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { ORICE_MEMBRU } from "./cerinte";
import { magazinulMeuSauNimic } from "./magazin";

/*
 * ALEGEREA MAGAZINULUI: ce se tine minte, si ce se scrie cand omul trece dintr-un magazin in altul
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Magazinul ales sta intr-un cookie al browserului (`magazin-curent.ts`). Aici stau cele doua lucruri din jurul lui
 * care ating baza, despartite de cookie ca sa poata fi probate:
 *  - `noteazaFolosirea`: „ultima oara am lucrat in magazinul X”, pe (om, magazin), in `stare_membru`;
 *  - `magazinulDeTinutMinte`: pe un browser care n-are inca o alegere buna (calculator nou, cookie sters, alegerea
 *    lasata de alt cont), magazinul in care omul a lucrat ULTIMA oara, nu cel mai nou creat.
 *
 * ⚠ Nimic de aici nu da acces: un magazin se tine minte numai daca e al contului (poarta).
 */

type ClientBaza = SupabaseClient<Database>;

/** „Am lucrat acum in magazinul acesta.” Se cheama cu clientul de serviciu: in `stare_membru` nu se scrie din browser. */
export async function noteazaFolosirea(admin: ClientBaza, contId: string, businessId: string, acum: Date): Promise<boolean> {
  const { error } = await admin
    .from("stare_membru")
    .upsert({ user_id: contId, business_id: businessId, folosit_la: acum.toISOString() }, { onConflict: "user_id,business_id" });
  return !error;
}

/**
 * Magazinul de tinut minte pentru contul `contId` pe un browser fara alegere: ultimul folosit, daca mai e al lui;
 * altfel cel pe care il vede acum pe ecran (`afisat`), daca e al lui; altfel nimic.
 *
 * `db` e clientul OMULUI: isi citeste doar randurile lui din `stare_membru` (regula tabelului), iar magazinul trece
 * prin poarta.
 */
export async function magazinulDeTinutMinte(db: ClientBaza, contId: string, afisat: string | null): Promise<string | null> {
  const { data: folosite } = await db
    .from("stare_membru")
    .select("business_id, folosit_la")
    .eq("user_id", contId)
    .not("folosit_la", "is", null)
    .order("folosit_la", { ascending: false })
    .limit(5);

  /* De la cel mai recent: primul care mai e al contului (unul sters sau dat altcuiva cade singur din lista). */
  for (const rand of folosite ?? []) {
    const { data } = await magazinulMeuSauNimic(db, contId, rand.business_id, ORICE_MEMBRU);
    if (data) return data.id;
  }

  if (afisat) {
    const { data } = await magazinulMeuSauNimic(db, contId, afisat, ORICE_MEMBRU);
    if (data) return data.id;
  }
  return null;
}
