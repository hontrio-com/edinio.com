import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { MemorieScurta } from "@/lib/intrari/memorie-scurta";
import { jurnalRar } from "@/lib/intrari/locuri";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { maybeSyncMailchimpSubscriber } from "@/lib/mailchimp-sync";
import { maybeSyncBrevoSubscriber } from "@/lib/brevo-sync";
import { maybeSyncKlaviyoSubscriber } from "@/lib/klaviyo-sync";
import { maybeSyncTheMarketerSubscriber } from "@/lib/themarketer/sync";
import { citesteOptinMonster, optinMonsterGata, secretWebhookValid, type AbonatiOptinMonster } from "./config";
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
  /** OptinMonster e pornit si legat, iar primirea abonatilor e pornita. */
  primeste: boolean;
  abonati: AbonatiOptinMonster;
};

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/*
 * Un minut pentru un magazin care primeste; zece secunde pentru unul care nu primeste sau n-are secret, ca
 * pornirea din panou sa se vada repede. ⚠ Dupa schimbarea adresei, cea veche mai merge cel mult un minut pe
 * instantele calde: scris si in panou.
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
      primeste: optinMonsterGata(config) && config.abonati.activ,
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
