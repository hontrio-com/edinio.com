import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

export type OptiuniClientAdmin = {
  /**
   * Limita fiecarei cereri catre PostgREST, in ms. Depasita, cererea intoarce `{ error }` (AbortError) si
   * nu se mai reia. Fara ea, o cerere asteapta cat tine baza, adica pana la limita functiei Vercel.
   */
  termenMs?: number;
  /**
   * ⚠ Opreste reincercarile automate ale bibliotecii. supabase-js 2.106 reia SINGUR, de pana la 3 ori,
   * orice citire (GET) care primeste 503 sau 520 ori o eroare de retea, cu pauze de 1, 2 si 4 secunde.
   * Pentru o pagina a comerciantului e un ajutor. Pe un webhook, intr-un val, inseamna de patru ori mai
   * multe cereri intr-o baza deja sufocata si cel putin 7 secunde de asteptare platita pe fiecare citire.
   * Ce nu se poate face acum se lasa cronului (vezi `src/lib/intrari/locuri.ts`), nu se reia pe loc.
   */
  faraReincercari?: boolean;
};

export function createAdminClient(optiuni: OptiuniClientAdmin = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY env var");
  const client = createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    db: { timeout: optiuni.termenMs },
  });
  if (optiuni.faraReincercari) opresteReincercarile(client);
  return client;
}

/**
 * Clientul pentru rutele pe care le cheama altii (webhook-uri, notificari, semnale din vitrina): 5 secunde
 * pe cerere si nicio reincercare. Intr-un val, o baza care nu raspunde se vede in 5 secunde, nu in 300.
 */
export function clientPentruIntrari(termenMs = 5_000) {
  return createAdminClient({ termenMs, faraReincercari: true });
}

/**
 * `rest` e `protected` in tipuri, dar e campul din care fiecare `.from()`, `.rpc()` si `.schema()` isi
 * iau `retry`, iar supabase-js nu-l lasa setat din `createClient`. ⚠ `src/lib/intrari/intrari.test.ts`
 * trimite clientul intr-o baza de proba care raspunde 503: daca o versiune noua muta campul, proba cade.
 */
function opresteReincercarile(client: object): void {
  const rest = (client as { rest?: { retry?: boolean } }).rest;
  if (!rest) throw new Error("supabase-js: clientul nu mai are `rest`; reincercarile nu se pot opri");
  rest.retry = false;
}

/**
 * Fetch ALL auth users, paginating past the 1000-per-page API cap.
 * A single listUsers({ perPage: 1000 }) silently drops users beyond the first
 * 1000 — which previously meant they vanished from admin lists/exports and never
 * received automated emails.
 */
export async function listAllAuthUsers(client: SupabaseClient): Promise<User[]> {
  const all: User[] = [];
  const perPage = 1000;
  for (let page = 1; page <= 1000; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    const users = data?.users ?? [];
    if (error || users.length === 0) break;
    all.push(...users);
    if (users.length < perPage) break;
  }
  return all;
}
