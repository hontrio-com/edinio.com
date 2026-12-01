import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { magazineleContului } from "@/lib/acces/magazin-curent";
import { abonamentulInAsteptare, abonamentulMagazinului, abonamentulSeCitesteDePeCont } from "./magazin";

/*
 * CLIENTUL STRIPE AL UNUI ABONAMENT (etapa E3).
 *
 * Pana la E3 era unul pe CONT (`users_profile.stripe_customer_id`). Acum e unul pe MAGAZIN: fiecare magazin isi
 * plateste abonamentul lui, cu firma lui pe factura, iar portalul Stripe arata doar abonamentul acelui magazin.
 * Clientii de dinainte raman ai magazinului pe care il aveau conturile lor (copiati de pe cont la trecere).
 */

type ClientBaza = SupabaseClient<Database>;

/** Clientul Stripe al magazinului, pentru portal si pentru reluarea platii. `null` daca n-a platit niciodata. */
export async function clientulStripeAlMagazinului(db: ClientBaza, businessId: string): Promise<string | null> {
  return (await abonamentulMagazinului(db, businessId)).stripe_customer_id;
}

/**
 * Clientul Stripe de REFOLOSIT la o plata noua, sau `null` (atunci Stripe face unul nou, din adresa de e-mail).
 *
 *  - plata pentru un magazin care exista: clientul lui. La schimbarea planului, webhookul anuleaza abonamentul vechi
 *    al ACELUIASI client, deci clientul trebuie sa fie doar al acestui magazin;
 *  - plata dinaintea magazinului (inscriere, „Adauga un magazin”): clientul platii care isi asteapta deja magazinul,
 *    daca omul a mai platit o data si n-a apucat sa-l creeze. Altfel unul nou: al doilea magazin NU refoloseste
 *    clientul primului.
 *
 * ⚠ UN CLIENT IMPARTIT NU SE REFOLOSESTE. Un cont vechi cu mai multe magazine pe acelasi abonament are acelasi client
 * pe toate randurile. Daca unul dintre magazine plateste separat PE ACEL CLIENT, webhookul ar vedea abonamentul comun
 * drept „planul vechi” al lui. Deci magazinul care plateste separat primeste client nou.
 */
export async function clientulStripeAlPlatii(db: ClientBaza, userId: string, businessId: string | null): Promise<string | null> {
  if (!businessId) {
    const asteapta = (await abonamentulInAsteptare(db, userId))?.stripe_customer_id ?? null;
    /*
     * ⚠ In starea „de pe cont” (`ABONAMENT_DE_PE_CONT=1`) „plata care asteapta” e planul CONTULUI, cu clientul celui
     * mai vechi magazin al omului (01.12.2026). Refolosit la plata pentru INCA un magazin, clientul ar fi ajuns
     * impartit intre doua magazine: la stergerea primului, abonamentul lui n-ar mai fi fost anulat (un client care
     * mai tine si alt rand nu se atinge), iar omul ar fi platit mai departe pentru un magazin sters. Deci acolo
     * clientul contului se refoloseste numai cat omul nu are inca niciun magazin (o plata reluata la inscriere).
     */
    if (asteapta && abonamentulSeCitesteDePeCont()) {
      const { data: magazine, error } = await magazineleContului(db, userId, "id");
      if (error || (magazine ?? []).length > 0) return null;
    }
    return asteapta;
  }

  const client = await clientulStripeAlMagazinului(db, businessId);
  if (!client || abonamentulSeCitesteDePeCont()) return client;

  const { data: randuri, error } = await db.from("abonamente_magazin").select("business_id").eq("stripe_customer_id", client);
  /* La o citire cazuta se merge ca inainte de E3 (clientul se refoloseste): in productie nu exista clienti impartiti. */
  if (error) return client;
  return (randuri ?? []).some((r) => r.business_id !== businessId) ? null : client;
}

/**
 * Toti clientii Stripe ai unui cont: ai magazinelor lui, ai platilor care asteapta un magazin si cel vechi, de pe
 * cont. Pentru stergerea contului, care trebuie sa opreasca TOATE abonamentele omului. Cu clientul de serviciu.
 *
 * Intoarce si `necitit`: daca o citire a cazut, lista poate fi incompleta, iar cine sterge un cont trebuie sa stie.
 *
 * ⚠ CLIENTUL DE PE CONT NU E NEAPARAT AL OMULUI (01.12.2026). Coloana veche de pe cont il tine minte pe clientul
 * magazinului pe care contul il avea. Daca magazinul acela a trecut la alt om (mutarea proprietatii), abonamentul
 * clientului il plateste acum proprietarul nou: stergerea contului vechi i l-ar fi anulat. De aceea clientul de pe
 * cont se ia in seama doar cat nu e al unui magazin strain ori al platii in asteptare a altui cont. Unul care nu mai
 * apare pe niciun rand ramane al omului (un abonament de dinaintea randurilor pe magazin).
 */
export async function clientiiStripeAiContului(admin: ClientBaza, userId: string): Promise<{ clienti: string[]; necitit: boolean }> {
  const clienti = new Set<string>();
  let necitit = false;

  const { data: cont, error: eCont } = await admin.from("users_profile").select("stripe_customer_id").eq("id", userId).maybeSingle();
  if (eCont) necitit = true;
  const clientulDePeCont = cont?.stripe_customer_id ?? null;

  const { data: magazine, error: eMagazine } = await magazineleContului(admin, userId, "id");
  if (eMagazine) necitit = true;
  const iduri = (magazine ?? []).map((m) => m.id);

  if (iduri.length > 0) {
    const { data, error } = await admin.from("abonamente_magazin").select("stripe_customer_id").in("business_id", iduri);
    if (error) necitit = true;
    for (const r of data ?? []) if (r.stripe_customer_id) clienti.add(r.stripe_customer_id);
  }
  const { data: inAsteptare, error: eAsteptare } = await admin
    .from("abonamente_magazin").select("stripe_customer_id").eq("cont_in_asteptare", userId);
  if (eAsteptare) necitit = true;
  for (const r of inAsteptare ?? []) if (r.stripe_customer_id) clienti.add(r.stripe_customer_id);

  if (clientulDePeCont && !clienti.has(clientulDePeCont)) {
    const { data: randuri, error } = await admin
      .from("abonamente_magazin").select("business_id, cont_in_asteptare").eq("stripe_customer_id", clientulDePeCont);
    if (error) {
      /* „Nu stiu al cui e” nu il face al omului: lista se declara incompleta, iar clientul ramane neatins. */
      necitit = true;
    } else {
      const alAltcuiva = (randuri ?? []).some((r) => (r.business_id ? !iduri.includes(r.business_id) : r.cont_in_asteptare !== userId));
      if (!alAltcuiva) clienti.add(clientulDePeCont);
    }
  }

  return { clienti: [...clienti], necitit };
}

/**
 * Contul care tine un client Stripe pe coloana VECHE, de pe cont. Plasa webhookului pentru abonamentele deschise
 * inainte de E3 care nu au contul in metadate: fara ea, anularea unui asemenea abonament s-ar pierde in tacere.
 * Dispare odata cu coloanele de pe cont. Cu clientul de serviciu.
 */
export async function contulClientuluiStripe(admin: ClientBaza, customerId: string): Promise<string | null> {
  const { data } = await admin.from("users_profile").select("id").eq("stripe_customer_id", customerId).maybeSingle();
  return data?.id ?? null;
}

/**
 * Clientul Stripe mai tine si ALTE randuri decat cele platite acum? (un cont vechi cu mai multe magazine pe acelasi
 * abonament are acelasi client pe toate). De raspuns depinde daca abonamentele vechi fara magazin in metadate se
 * anuleaza la o plata noua: vezi `seAnuleazaLaSchimbare`.
 *
 * ⚠ La o citire cazuta raspunde „nu”, adica se merge ca inainte de E3 (abonamentul vechi se anuleaza): in productie
 * nu exista clienti impartiti, iar un abonament vechi lasat in viata ar taxa omul de doua ori.
 */
export async function clientulMaiTineAlteRanduri(
  admin: ClientBaza,
  customerId: string,
  platiteAcum: { magazine: readonly string[]; cont: string | null },
): Promise<boolean> {
  const { data, error } = await admin
    .from("abonamente_magazin").select("business_id, cont_in_asteptare").eq("stripe_customer_id", customerId);
  if (error) {
    console.error("[abonament] randurile clientului Stripe nu s-au putut citi:", error.message);
    return false;
  }
  return (data ?? []).some((r) =>
    r.business_id ? !platiteAcum.magazine.includes(r.business_id) : r.cont_in_asteptare !== platiteAcum.cont);
}

/**
 * Ce abonamente de plata se anuleaza la STERGEREA unui magazin (etapa E8). `null` = nu s-a putut afla: „nu stiu”
 * opreste stergerea, altfel omul ar putea ramane taxat pentru un magazin care nu mai e.
 *
 *  - randul magazinului are un abonament numit: se anuleaza acela, daca nu-l mai are si alt rand (conturile vechi au
 *    mai multe magazine pe o singura plata: celalalt magazin traieste din ea);
 *  - are doar clientul de plata (abonamentele de dinainte de „abonament pe magazin”): se anuleaza abonamentele in
 *    viata ale clientului, daca acel client nu mai tine si alt rand;
 *  - n-are nimic de la serviciul de plati (plan pus de mana, ori fara abonament): nimic de anulat.
 *
 * `activeAleClientului` intreaba serviciul de plati; `null` = serviciul nu e configurat aici.
 */
export async function abonamenteleDeAnulatLaStergere(
  admin: ClientBaza,
  businessId: string,
  activeAleClientului: ((clientId: string) => Promise<string[]>) | null,
): Promise<string[] | null> {
  const { data: rand, error } = await admin
    .from("abonamente_magazin").select("stripe_customer_id, stripe_subscription_id").eq("business_id", businessId).maybeSingle();
  if (error) return null;
  if (!rand) return [];

  if (rand.stripe_subscription_id) {
    const { data: cuAcelasi, error: e } = await admin
      .from("abonamente_magazin").select("business_id").eq("stripe_subscription_id", rand.stripe_subscription_id);
    if (e) return null;
    return (cuAcelasi ?? []).some((r) => r.business_id !== businessId) ? [] : [rand.stripe_subscription_id];
  }

  if (rand.stripe_customer_id) {
    const { data: aleClientului, error: e } = await admin
      .from("abonamente_magazin").select("business_id").eq("stripe_customer_id", rand.stripe_customer_id);
    if (e) return null;
    if ((aleClientului ?? []).some((r) => r.business_id !== businessId)) return [];
    if (!activeAleClientului) return null;
    try {
      return await activeAleClientului(rand.stripe_customer_id);
    } catch {
      return null;
    }
  }
  return [];
}
