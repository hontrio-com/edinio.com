import { NextRequest, NextResponse } from "next/server";
import { clientPentruIntrari } from "@/lib/supabase/admin";
import { obtineTokenul } from "@/lib/google-merchant/oauth";
import { getProduct, mapProductStatus } from "@/lib/google-merchant/client";
import { DEFAULT_CONTENT_LANGUAGE, DEFAULT_FEED_LABEL } from "@/lib/google-merchant/types";
import { magazineleContului, uitaContul, type MagazinGmc } from "@/lib/google-merchant/magazinele-contului";
import { MemorieScurta } from "@/lib/intrari/memorie-scurta";
import { cuLoc, jurnalRar, mesajPierdut } from "@/lib/intrari/locuri";

/*
 * Notificarile PRODUCT_STATUS_CHANGE de la Merchant API: starea unei oferte s-a schimbat la Google, deci se
 * reciteste si se scrie in `gmc_products`, pentru panou.
 *
 * ═══ ⚠⚠ VALUL DIN 08.12.2026, SI CE IL OPRESTE ACUM ═══
 *
 * Dupa revendicarea site-ului eSAFE, Google a reverificat zeci de mii de oferte si a trimis peste 100 de mii
 * de notificari in 45 de minute (~64 pe secunda). Fiecare decripta configurarea tuturor magazinelor ca sa-si
 * gaseasca magazinul; baza Small s-a sufocat si a cazut 5 minute, iar functiile care o asteptau au costat
 * 415 GB-ore de memorie Vercel in doua ore. Memoria `valul-gmc-a-dat-jos-baza-2026-12-08`.
 *
 * Acum, la fiecare notificare:
 *   1. cel mult 25 in lucru pe instanta; restul se confirma pe loc, fara baza si fara Google (`cuLoc`);
 *   2. magazinele contului vin din memoria instantei (`magazineleContului`, 5 minute), nu din vederea care
 *      decripteaza;
 *   3. 5 secunde pe cererea catre baza, fara reincercarile bibliotecii (`clientPentruIntrari`), 6 secunde
 *      catre Google, iar toata functia are 15 secunde (`maxDuration`);
 *   4. ce nu se poate citi acum (Google 429/5xx/fara raspuns, token indisponibil sau revocat, produs sters)
 *      trece pe seama cronului, ca inainte: oferta se da la recitit, iar `gmc-sync` o ia prima.
 *
 * ═══ ⚠ SE RASPUNDE MEREU 200, si la caderi (hotararea veche, pastrata 09.12.2026) ═══
 *
 * „We always ack (2xx) so Google doesn't retry forever”, scria forma de dinainte. Un 503 ar fi adus
 * notificarea inapoi, dar la o defectiune care tine (o greseala de-a noastra, cota Google epuizata, o baza
 * cazuta ore intregi) Google ar fi reluat-o zile la rand, si fiecare reluare e o functie platita. Asa ca o
 * notificare pe care n-o putem duce la capat se confirma oricum: cand baza raspunde, oferta se da la recitit;
 * cand nici baza nu raspunde, ramane un rand in jurnal, iar cronul o prinde la tura lui (reciteste tot
 * catalogul, cele mai vechi intai, 40 de oferte pe minut).
 */
export const maxDuration = 15;

const LOCURI = 25;
const TERMEN_GOOGLE_MS = 6_000;

const confirmat = () => NextResponse.json({ ok: true });

/** Nici baza nu raspunde: un rand rar in jurnal si confirmarea; starea o aduce cronul. */
const pierdut = (motiv: string, detalii?: unknown): NextResponse => {
  mesajPierdut("gmc/webhook", motiv, detalii);
  return confirmat();
};

/**
 * Conturile al caror catalog s-a dat deja la reverificat de o notificare fara oferta: 10 minute pe instanta.
 * ⚠ Reverificarea atinge TOT catalogul (la eSAFE ~44 de mii de randuri); repetata la fiecare notificare de
 * felul asta, intr-un val, ar fi rescris catalogul de zeci de ori pe minut.
 */
const reverificariCerute = new MemorieScurta<true>({ ttlMs: 10 * 60_000, maxIntrari: 500 });

export async function POST(req: NextRequest) {
  // Shared-secret OBLIGATORIU: abonamentul de notificari inregistreaza un URL de
  // callback cu ?token=<secret>, deci POST-urile falsificate (care nu-l stiu)
  // sunt confirmate si ignorate.
  //
  // Varianta de dinainte lasa ruta DESCHISA cand secretul lipsea din mediu, cu
  // doar un plafon pe IP. Dar `account_id` nu e secret: oricine trimitea
  // {"account":"accounts/<id-ul altui comerciant>"} ajungea, cu clientul de
  // serviciu, pe ramura finala si stergea `last_status_at` de pe TOT catalogul
  // unui magazin strain. Fail-closed, ca la cele 12 rute de cron (vezi
  // src/lib/cron-auth.ts): fara secret nu intra nimeni. Ce se pierde e doar
  // prospetimea starilor: cronul gmc-sync le reinterogheaza oricum.
  const secret = process.env.GMC_WEBHOOK_SECRET;
  if (!secret) {
    jurnalRar("gmc-webhook:fara-secret", "[gmc/webhook] GMC_WEBHOOK_SECRET nu e setat, notificare respinsa");
    return confirmat();
  }
  if (req.nextUrl.searchParams.get("token") !== secret) {
    return confirmat();
  }
  return cuLoc("gmc-webhook", LOCURI, () => prelucreaza(req), { plin: confirmat });
}

async function prelucreaza(req: NextRequest): Promise<NextResponse> {
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return confirmat(); }
  // Pub/Sub-style envelope: { message: { data: base64 } }
  const envelope = body as { message?: { data?: string } };
  if (envelope.message?.data) {
    try { body = JSON.parse(Buffer.from(envelope.message.data, "base64").toString("utf8")); } catch { /* keep body */ }
  }

  const accountRaw = String((body.account ?? body.managingAccount ?? "") as string);
  const accountId = accountRaw.split("/").pop() || accountRaw;
  const resource = String((body.resource ?? body.name ?? body.product ?? "") as string);
  const offerId = resource.includes("~") ? resource.split("~").pop() ?? null : null;
  /* Id-ul unui cont Merchant e numeric; altceva nu are ce cauta in baza si nici in memoria instantei. */
  if (!/^\d{1,20}$/.test(accountId)) return confirmat();

  const admin = clientPentruIntrari();
  let magazine: MagazinGmc[];
  try {
    magazine = await magazineleContului(admin, accountId);
  } catch (e) {
    return pierdut("magazinele contului nu s-au putut citi", e instanceof Error ? e.message : String(e));
  }
  if (magazine.length === 0) return confirmat();
  const businessIds = magazine.map((m) => m.business_id);
  const acum = new Date().toISOString();

  if (!offerId) {
    /* Nu se stie ce produs: tot catalogul, la urmatoarele treceri ale cronului. ⚠ O data la 10 minute pe cont,
       si numai randurile care nu asteapta deja: o a doua notificare nu mai rescrie ce e deja la rand. */
    if (reverificariCerute.are(accountId)) return confirmat();
    reverificariCerute.pune(accountId, true);
    const { error } = await admin.from("gmc_products").update({ last_status_at: null })
      .in("business_id", businessIds).not("last_status_at", "is", null);
    if (error) {
      reverificariCerute.uita(accountId);
      return pierdut("catalogul nu s-a putut da la reverificat", error.message);
    }
    return confirmat();
  }

  /* Magazinul care chiar are oferta. Fara rand la noi, oferta nu e a noastra si nu e nimic de facut: nici
     Google nu se mai intreaba. Cererea merge pe indexul unic (business_id, offer_id). */
  const { data: rand, error: eRand } = await admin.from("gmc_products")
    .select("business_id").in("business_id", businessIds).eq("offer_id", offerId).limit(1).maybeSingle();
  if (eRand) return pierdut("oferta nu s-a putut cauta", eRand.message);
  if (!rand) return confirmat();
  const businessId = rand.business_id;
  const config = magazine.find((m) => m.business_id === businessId)?.config ?? {};

  if (!config.refresh_token || !config.account_id) return deReverificat(admin, businessId, offerId);

  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) {
    if (t.eroare === "indisponibil") {
      jurnalRar("gmc-webhook:token", "[gmc/webhook] tokenul Google nu s-a putut obtine; oferta trece pe seama cronului");
    } else {
      /* Revocat sau fara drept: probabil comerciantul s-a reconectat, deci configurarea se citeste din nou. */
      uitaContul(accountId);
    }
    return deReverificat(admin, businessId, offerId);
  }

  const res = await getProduct(
    t.token, config.account_id, config.content_language || DEFAULT_CONTENT_LANGUAGE,
    config.feed_label || DEFAULT_FEED_LABEL, offerId, TERMEN_GOOGLE_MS,
  );
  if ("error" in res) {
    if (res.status === 0 || res.status === 429 || res.status >= 500) {
      jurnalRar(`gmc-webhook:google-${res.status}`, `[gmc/webhook] Google a raspuns ${res.status === 0 ? "fara raspuns" : res.status}; oferta trece pe seama cronului`);
    }
    /*
     * N-am putut citi starea acum (Google cazut sau ne limiteaza, ori produsul sters: „If newValue is omitted,
     * the product was deleted", iar atunci `getProduct` da 404). ⚠ Se reverifica DOAR oferta asta, nu tot
     * catalogul: o forma mai veche stergea `last_status_at` pe toate produsele magazinului la fiecare astfel
     * de notificare. Cronul trateaza singur o oferta pe care Google n-o mai are (vezi `STARE_EXPIRAT`).
     */
    return deReverificat(admin, businessId, offerId);
  }

  const { status, issues, destinations } = mapProductStatus(res.data);
  const { error: eScris } = await admin.from("gmc_products")
    .update({ status, issues: issues as never, destinations: destinations as never, last_status_at: acum, updated_at: acum })
    .eq("business_id", businessId).eq("offer_id", offerId);
  if (eScris) return pierdut("starea nu s-a putut scrie", eScris.message);
  return confirmat();
}

/** Oferta asteapta cronul, care o reciteste la urmatoarea trecere. */
async function deReverificat(
  admin: ReturnType<typeof clientPentruIntrari>, businessId: string, offerId: string,
): Promise<NextResponse> {
  const { error } = await admin.from("gmc_products").update({ last_status_at: null })
    .eq("business_id", businessId).eq("offer_id", offerId);
  if (error) return pierdut("oferta nu s-a putut da la reverificat", error.message);
  return confirmat();
}
