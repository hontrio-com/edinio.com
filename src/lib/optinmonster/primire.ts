import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { MemorieScurta } from "@/lib/intrari/memorie-scurta";
import { jurnalRar } from "@/lib/intrari/locuri";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { rateLimit } from "@/lib/utils/rate-limit";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { maybeSyncMailchimpSubscriber } from "@/lib/mailchimp-sync";
import { maybeSyncBrevoSubscriber } from "@/lib/brevo-sync";
import { maybeSyncKlaviyoSubscriber } from "@/lib/klaviyo-sync";
import { maybeSyncTheMarketerSubscriber } from "@/lib/themarketer/sync";
import { citesteOptinMonster, optinMonsterPrimeste, secretWebhookValid, type AbonatiOptinMonster } from "./config";
import { campuriMesaj, cheiaTrimiterii, eticheteAbonat, pleacaLaNewsletter, type AbonatOM } from "./abonat";

/**
 * Primirea abonatilor trimisi de OptinMonster: al cui e secretul din adresa si unde se aseaza abonatul.
 *
 * ⚠ MAGAZINUL VINE IN ADRESA, secretul doar se compara. Citirea e a unui singur rand, dupa cheia lui
 * (`business_id`), deci vederea `store_settings` decripteaza o singura configurare, nu pe toate (vezi
 * `src/lib/intrari/durate.test.ts`, regula 3). Raspunsul se tine minte un minut pe instanta.
 */

type Admin = SupabaseClient<Database>;

export type StareWebhook = {
  /** SHA-256 al secretului, in hex: secretul insusi nu sta in memoria instantei mai mult decat cererea. */
  semn: string;
  /** Contul e legat si primirea abonatilor e pornita (`optinMonsterPrimeste`); nu tine de comutatorul campaniilor. */
  primeste: boolean;
  abonati: AbonatiOptinMonster;
};

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/*
 * Un minut pentru un magazin care primeste; zece secunde pentru unul care nu primeste sau n-are secret.
 * ⚠ Dupa schimbarea adresei, cea veche mai merge cel mult un minut pe instantele calde: scris si in panou.
 * ⚠ Ce se tine minte ajunge numai pentru un „da”. Un REFUZ se verifica intai cu baza: vezi `stareaPentruCheie`.
 */
const stari = new MemorieScurta<StareWebhook | null>({
  ttlMs: 60_000,
  ttlGolMs: 10_000,
  eGol: (v) => v === null || !v.primeste,
  maxIntrari: 1000,
});

/** Starea webhookului unui magazin, sau `null` cand magazinul n-are OptinMonster cu un secret. O cadere ARUNCA. */
export function stareaWebhookului(admin: Admin, businessId: string): Promise<StareWebhook | null> {
  return stari.ia(businessId, async () => {
    const { data, error } = await admin
      .from("store_settings")
      .select("optinmonster_config")
      .eq("business_id", businessId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const brut = (data as { optinmonster_config?: unknown } | null)?.optinmonster_config;
    if (!brut || typeof brut !== "object") return null;
    const config = citesteOptinMonster(brut);
    if (!secretWebhookValid(config.webhook_secret)) return null;
    return {
      semn: sha256(config.webhook_secret),
      primeste: optinMonsterPrimeste(config),
      abonati: config.abonati,
    };
  });
}

/** Comparare in timp constant, pe amprente de aceeasi lungime. */
export function secretulSePotriveste(stare: StareWebhook, cheie: string): boolean {
  const a = Buffer.from(sha256(cheie), "hex");
  const b = Buffer.from(stare.semn, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Recitiri ale starii pe minut, cerute de un refuz dat din memorie: pentru un magazin, respectiv pe instanta. */
export const RECITIRI_PE_MAGAZIN = 6;
export const RECITIRI_PE_INSTANTA = 60;

/**
 * Starea webhookului pentru cererea venita cu `cheie`, sau `null` cand cheia nu e a magazinului.
 *
 * ⚠⚠ UN REFUZ NU SE DA DIN MEMORIE FARA O RECITIRE. Starea se tine minte pe MAGAZIN (magazinul vine in adresa),
 * nu pe secret, ca in `magazinulSecretului`. De aceea, dupa „Genereaza o adresa noua”, instanta calda compara
 * adresa NOUA cu amprenta celei vechi inca un minut si raspundea „negasit” tocmai cat comerciantul o lipeste in
 * OptinMonster si o incearca: masurat la proba cu sesiune din 14.12.2026 (adresa abia aratata de panou, 404).
 * La fel, mai scurt, dupa repornirea primirii din panou („nu primeste”, tinut zece secunde): fara recitire,
 * abonatii veniti in acele secunde se pierdeau. Regula: cu o stare TINUTA MINTE, cheia nepotrivita ori primirea
 * oprita se verifica o data cu baza.
 *
 * ⚠ RECITIRILE AU PLAFON. Id-ul magazinului nu e un secret, iar chei gresite trimise la gramada n-au voie sa
 * ajunga fiecare in baza: pentru asta exista memoria scurta (vezi `src/lib/intrari/memorie-scurta.ts`). Cel
 * mult `RECITIRI_PE_MAGAZIN` pe minut pentru un magazin (intai, ca un magazin batut sa nu le manance pe ale
 * celorlalte) si `RECITIRI_PE_INSTANTA` in total. Peste plafon raspunde ce se tine minte, ca inainte.
 * O stare abia citita nu se mai reciteste: refuzul ei e adevarat.
 *
 * ⚠ STAREA GOALA NU SE RECITESTE (magazin necunoscut, fara configurare ori fara secret). Altfel, id-uri trimise
 * la intamplare ar fi golit plafonul instantei pentru magazinele adevarate si ar fi umplut limitatorul cu cate
 * o cheie de fiecare id. Nu se pierde nimic: fara secret nu exista o adresa pe care OptinMonster s-o stie, iar
 * starea goala traieste oricum numai zece secunde.
 *
 * O cadere a bazei ARUNCA, ca la `stareaWebhookului`, si la recitire.
 */
export async function stareaPentruCheie(admin: Admin, businessId: string, cheie: string): Promise<StareWebhook | null> {
  const tinutaMinte = stari.are(businessId);
  let stare = await stareaWebhookului(admin, businessId);
  const refuzDinMemorie = tinutaMinte && stare !== null && (!secretulSePotriveste(stare, cheie) || !stare.primeste);
  if (
    refuzDinMemorie
    && rateLimit(`optinmonster:recitire:${businessId}`, RECITIRI_PE_MAGAZIN, 60_000)
    && rateLimit("optinmonster:recitire", RECITIRI_PE_INSTANTA, 60_000)
  ) {
    stari.uita(businessId);
    stare = await stareaWebhookului(admin, businessId);
  }
  return stare && secretulSePotriveste(stare, cheie) ? stare : null;
}

/* ── aceeasi trimitere, venita a doua oara ───────────────────────────────── */

export const FEREASTRA_RELUARE_MS = 15 * 60_000;
const vazute = new Map<string, number>();

/** Trimiterea a fost PASTRATA de instanta asta in ultimul sfert de ora? */
export function aFostPastrata(businessId: string, cheie: string, acum = Date.now()): boolean {
  const cand = vazute.get(`${businessId}|${cheie}`);
  return cand !== undefined && cand > acum - FEREASTRA_RELUARE_MS;
}

/**
 * Tine minte o trimitere pastrata. ⚠ Se cheama numai DUPA ce randul a ajuns in baza: o trimitere notata
 * inainte si cazuta la scriere ar fi fost luata, la reluare, drept una deja pastrata, iar abonatul s-ar fi
 * pierdut cu un raspuns de succes.
 */
export function noteazaPastrata(businessId: string, cheie: string, acum = Date.now()): void {
  if (vazute.size > 2000) {
    for (const [c, t] of vazute) if (t <= acum - FEREASTRA_RELUARE_MS) vazute.delete(c);
    if (vazute.size > 2000) vazute.clear();
  }
  vazute.set(`${businessId}|${cheie}`, acum);
}

/** Pentru probe. */
export function uitaPrimirea(): void {
  vazute.clear();
  stari.goleste();
}

/* ── asezarea abonatului ─────────────────────────────────────────────────── */

/** Cati abonati primeste un magazin pe zi prin webhook. Peste, restul nu se mai pastreaza la noi. */
export const ABONATI_PE_ZI = 3000;

/**
 * Adrese care nu sunt ale unui om: numele de domeniu rezervate pentru probe (RFC 2606) si adresele de
 * exemplu ale OptinMonster. Ajung in „Mesaje” (se vede ca proba a mers), dar nu pleaca la furnizorul de
 * newsletter, unde ar fi ramas in lista comerciantului.
 */
export function adresaDeProba(email: string): boolean {
  const domeniu = email.split("@")[1] ?? "";
  return /(^|\.)(example\.(com|org|net)|optinmonster\.com)$/.test(domeniu) || /\.(test|example|invalid|localhost)$/.test(domeniu);
}

export type RezultatAsezare = "pastrat" | "reluare" | "limita" | "eroare";

/**
 * Aseaza abonatul in „Mesaje” si, daca regulile magazinului o cer, il trimite la furnizorii de newsletter
 * conectati (trimiterea aceea pleaca dupa raspuns, ca la abonarea din blocul de newsletter).
 *
 * ⚠ Scrierea in „Mesaje” se ASTEAPTA: raspunsul catre OptinMonster spune adevarul despre ea. Un raspuns de
 * succes dat inainte de scriere ar fi pierdut tacut abonatul la orice cadere a bazei.
 */
export async function asazaAbonatul(
  admin: Admin,
  businessId: string,
  abonat: AbonatOM,
  reguli: AbonatiOptinMonster,
): Promise<RezultatAsezare> {
  const cheie = cheiaTrimiterii(abonat);
  if (aFostPastrata(businessId, cheie)) return "reluare";

  /*
   * Aceeasi trimitere, venita pe alta instanta: se cauta dupa amprenta ei, in randurile ultimului sfert de ora.
   * ⚠ INAINTEA plafonului pe zi: o reluare nu e un abonat nou. Numarata, ar fi mancat din plafon, iar cu
   * plafonul atins vizitatorul ar fi citit „prea multe inscrieri” pentru o abonare deja pastrata.
   */
  const amprenta = sha256(cheie).slice(0, 32);
  const { data: existente, error: eroareCautare } = await admin
    .from("page_form_submissions")
    .select("id")
    .eq("business_id", businessId)
    .gte("created_at", new Date(Date.now() - FEREASTRA_RELUARE_MS).toISOString())
    .eq("data->>om_cheie", amprenta)
    .limit(1);
  if (!eroareCautare && existente && existente.length > 0) {
    noteazaPastrata(businessId, cheie);
    return "reluare";
  }

  const limita = await consumaLimita(`optinmonster:zi:${businessId}`, ABONATI_PE_ZI, 86_400);
  if (!limita.permis) {
    jurnalRar(`optinmonster-limita:${businessId}`, `[optinmonster/webhook] magazinul ${businessId} a trecut de ${ABONATI_PE_ZI} de abonati pe zi; restul nu se pastreaza`);
    return "limita";
  }

  const { error } = await admin.from("page_form_submissions").insert({
    business_id: businessId,
    page_id: null,
    block_id: null,
    form_id: null,
    data: {
      fields: campuriMesaj(abonat),
      optinmonster: true,
      ...(abonat.campanie ? { loc: abonat.campanie } : {}),
      om_cheie: amprenta,
    } as never,
  });
  if (error) {
    await logError({
      action: "optinmonster.webhook",
      message: `abonatul nu s-a putut pastra: ${error.message}`,
      businessId,
      details: { campanie: abonat.campanieId || abonat.campanie },
      severity: "error",
    });
    return "eroare";
  }
  noteazaPastrata(businessId, cheie);

  if (pleacaLaNewsletter(abonat, reguli) && !adresaDeProba(abonat.email)) {
    const comun = { businessId, source: "forms" as const, email: abonat.email, name: abonat.nume || undefined, phone: abonat.telefon || undefined };
    dupaRaspuns(() => maybeSyncMailchimpSubscriber({ ...comun, tags: eticheteAbonat(abonat) }), "maybeSyncMailchimpSubscriber", businessId);
    dupaRaspuns(() => maybeSyncBrevoSubscriber(comun), "maybeSyncBrevoSubscriber", businessId);
    dupaRaspuns(() => maybeSyncKlaviyoSubscriber(comun), "maybeSyncKlaviyoSubscriber", businessId);
    dupaRaspuns(() => maybeSyncTheMarketerSubscriber(comun), "maybeSyncTheMarketerSubscriber", businessId);
  }
  return "pastrat";
}
