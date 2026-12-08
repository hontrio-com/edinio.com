/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP
 * public. Functiile de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama
 * numai din rute si din actiuni care si-au verificat deja omul.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { baniiSAuIntors } from "@/lib/plati/banii-s-au-intors";
import { cheieOperatie, cuRegistru, marcheazaAnulata } from "@/lib/operatii/registru";
import { eroareNesigura, eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice, formatPriceValue } from "@/lib/utils/format";
import { MONEDA_PAYU, citesteConfigPayu, payuGata, type PayuConfig } from "./config";
import { corpulComenziiPayu, extOrderIdPayu } from "./cerere";
import {
  anuleazaComandaPayu, captureazaComandaPayu, citesteComandaLaPayu, citesteRambursarilePayu, creeazaComandaPayu,
  creeazaRambursarePayu,
} from "./client";
import {
  hotarasteBanii, inBani, rambursareAnulata, stareaDinStatusPayu, sumaRambursata, treceLaPayu,
  type ComandaPayu, type DecizieBani, type MotivSemnal, type StarePlataPayu,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["payu_plati"]["Row"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/** Legatura spre pagina PayU traieste 24 de ore (masurat); o refolosim cel mult pana cu 10 minute inainte. */
const VALABILITATE_MS = 24 * 3600_000;
const MARJA_REFOLOSIRE_MS = 10 * 60_000;
/** O plata „creata” mai tanara de atat e probabil inca in zbor (dublul clic): nu se porneste alta. */
const IN_ZBOR_MS = 60_000;
/**
 * Indexul unic partial din migratia `migrations/2027-03-05-pornirile-deodata.sql` (`order_id` unde `stare = 'creata'`):
 * o singura plata in pregatire pe comanda. Numele lui vine in mesajul erorii 23505 si spune CARE unicitate a cazut
 * (aceasta ori cea a lui `ext_order_id`).
 */
const INDEX_IN_PREGATIRE = "payu_plati_in_pregatire_idx";
/* Motivele randurilor „creata” inchise la pornire. Le citeste comerciantul, in panou: cu diacritice. */
export const MOTIV_PORNIRE_NEINCHEIATA = "Răspunsul PayU de la pornire nu a ajuns; clientul nu a primit pagina de plată.";
const MOTIV_ALTA_PORNIRE = "O altă pornire a plății acestei comenzi a ajuns prima la PayU; pe aceasta clientul nu a primit-o.";
const MOTIV_NERECITITA = "Plata nu a putut fi pregătită (baza de date nu a răspuns); clientul nu a primit pagina de plată.";
/** Prefixul rambursarilor pornite din Edinio (`extRefundId`), ca sa le recunoastem in lista lor. */
export const PREFIX_RAMBURSARE = "edn-r-";

/**
 * Cheia de registru a rambursarii din panou. Plata care a incasat comanda: `rambursare:payu:<comanda>`, ca la
 * ceilalti procesatori. O plata IN PLUS (plata dubla) are cheia ei, `<comanda>:<plata>`: rambursarea ei nu
 * are voie sa blocheze, si nici sa fie blocata de, rambursarea comenzii.
 */
export function cheieRambursariiPayu(orderId: string, idPlataInPlus: string | null): string {
  return cheieOperatie("rambursare", "payu", idPlataInPlus ? `${orderId}:${idPlataInPlus}` : orderId);
}

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/** `notifyUrl`: unde ne anunta PayU fiecare schimbare a platii (si a rambursarilor ei). */
export function adresaNotificarii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/payu/notificare/${idPlata}`;
}

/** `continueUrl`: unde se intoarce clientul de pe pagina PayU (PayU adauga `?error=...` la esec). */
export function adresaIntoarcerii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/payu/intoarcere/${idPlata}`;
}

/** Pagina de confirmare a magazinului. In adresa pleaca doar id-ul comenzii, nimic personal. */
export function adreseleConfirmarii(slug: string, orderId: string): { reusita: string; esuata: (motiv: string) => string } {
  const baza = `${adresaAplicatiei()}/${encodeURIComponent(slug)}/confirm`;
  const id = encodeURIComponent(orderId);
  return {
    reusita: `${baza}?orderId=${id}`,
    esuata: (motiv: string) => `${baza}?status=esuat&motiv=${encodeURIComponent(motiv)}&orderId=${id}`,
  };
}

function istoricCu(vechi: Json, intrare: Record<string, Json>): Json[] {
  const lista = Array.isArray(vechi) ? (vechi as Json[]) : [];
  return [...lista, intrare].slice(-ISTORIC_MAXIM);
}

/** Credentialele cu care se vorbeste cu PayU despre O ANUMITA plata: mediul ei, nu neaparat cel de acum. */
function credentialePentru(cfg: PayuConfig, plata: Pick<RandPlata, "mediu">): PayuConfig {
  return { ...cfg, sandbox: plata.mediu === "test" };
}

/**
 * Configurarea se potriveste cu plata? O plata facuta pe alt punct (sau in alt mediu) nu se poate intreba
 * cu cheile de acum: PayU ar raspunde 403. Atunci se sare, nu se trag concluzii.
 */
/**
 * Din plata s-au intors TOTI banii (cat stim noi: `rambursat_bani`, adica rambursari FINALIZATE). O asemenea plata nu
 * mai tine comanda (clientul poate plati din nou) si nu mai are ce rambursa.
 */
export function intoarsaToata(plata: Pick<RandPlata, "suma_bani" | "rambursat_bani">): boolean {
  const suma = Number(plata.suma_bani);
  return suma > 0 && (Number(plata.rambursat_bani) || 0) >= suma;
}

export function configPotrivita(cfg: PayuConfig, plata: Pick<RandPlata, "mediu" | "pos_id">): boolean {
  return !!cfg.client_secret && cfg.pos_id === plata.pos_id && (cfg.sandbox ? "test" : "live") === plata.mediu;
}

async function proprietarul(admin: Admin, businessId: string): Promise<string | null> {
  const p = await proprietariiMagazinelor(admin, [businessId]);
  return p.get(businessId) ?? null;
}

async function spune(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "payu_order_id">,
  actiune: string,
  titlu: string,
  mesaj: string,
  detalii: Record<string, unknown> = {},
): Promise<void> {
  await semnaleazaExpedierea(admin, {
    userId: await proprietarul(admin, plata.business_id),
    businessId: plata.business_id,
    orderId: plata.order_id,
    orderNumber: plata.order_number,
    tip: "plata",
    titlu,
    mesaj,
    actiune,
    detalii: { plata: plata.id, payu_order_id: plata.payu_order_id, ...detalii },
  });
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”, „1.234,50 lei”), nu „76.95 lei”. */
const lei = (bani: number) => formatPrice(bani / 100);

// ═══════════════════════════════════════════════════════════════════════════
// 1. PORNIREA PLATII
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatPornire = { ok: true; adresa: string } | { ok: false; status: number; mesaj: string };

/* Mesajele de aici le citeste CUMPARATORUL, in vitrina: fara diacritice. */
const NEPREGATITA = "Nu am putut pregati plata. Reincearca peste cateva momente.";
const NEPORNITA = "Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.";
const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";

/**
 * Inchide randul „creata” al unei porniri care nu mai merge la PayU: moarta inainte de raspunsul lor, oprita de alta
 * pornire a aceleiasi comenzi, ori necitita dupa scriere. Scriere conditionata pe stare: un rand care intre timp a
 * primit raspunsul PayU nu se atinge. Intoarce `true` numai daca randul chiar s-a inchis.
 */
async function inchidePornireaPayu(admin: Admin, plata: Pick<RandPlata, "id" | "istoric">, motiv: string): Promise<boolean> {
  const la = new Date().toISOString();
  const { data, error } = await admin
    .from("payu_plati")
    .update({ stare: "eroare", motiv, istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare: "eroare" }) })
    .eq("id", plata.id).eq("stare", "creata")
    .select("id");
  return !error && !!data && data.length > 0;
}

/**
 * Porneste plata PayU a unei comenzi si intoarce adresa paginii PayU.
 *
 * ⚠ RANDUL SE SCRIE INAINTEA APELULUI („creata”), cu `ext_order_id` si cu id-ul din `notifyUrl`. Daca
 * raspunsul PayU se pierde, notificarea tot gaseste plata (dupa id-ul din adresa si `extOrderId`).
 *
 * ⚠ DUBLUL CLIC SI INTOARCEREA DIN PAGINA LOR nu fac o a doua plata: o plata inca deschisa la PayU, pe
 * aceeasi suma si pe acelasi punct, se REFOLOSESTE (dupa ce o intrebam la PayU ca e inca deschisa). Doua
 * plati deschise pe aceeasi comanda inseamna un client care poate plati de doua ori.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA NU AJUNG AMANDOUA LA PAYU (08.12.2026, reteta de la ING WebPay). Refolosirea
 * de mai sus e o citire urmata de o scriere: doua cereri sosite deodata (dublul clic pe „Incearca din nou”, doua file)
 * citesc amandoua „nicio plata deschisa” si ar deschide fiecare cate o comanda la PayU. Le desparte BAZA, nu ceasul:
 *   1. indexul unic `payu_plati_in_pregatire_idx` ingaduie o singura plata „creata” pe comanda: a doua scriere cade
 *      (23505), iar pornirea ei se opreste cu „se pregateste”;
 *   2. dupa scriere, platile comenzii se RECITESC: una pe care n-o stiam (o pornire care a apucat sa termine intre
 *      citirea si scrierea mea, cat am asteptat eu PayU) are deja pagina ei, deci ma opresc;
 *   3. un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere (altfel indexul
 *      ar tine comanda fara plata pana la cron). Daca nu se lasa inchis, pornirea se opreste.
 */
export async function pornestePlataPayu(
  admin: Admin,
  p: { orderId: string; businessId: string; ip: string | null },
): Promise<RezultatPornire> {
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method, customer_name, customer_email, customer_phone")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("payu_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug, business_name, store_name").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: "payu/start", message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (!order) return { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." };
  /*
   * Plafonul DURABIL pe COMANDA (nu pe magazin: o cheie pe magazin ar lasa pe oricine sa blocheze plata
   * tuturor cumparatorilor lui), consumat abia dupa ce stim ca comanda exista, ca tabela de limite sa nu se
   * umple cu chei inventate (ca la Revolut). Refolosirea paginii deschise face ca reincercarile cinstite sa
   * nu creeze plati noi; plafonul opreste buclele.
   */
  if (!(await consumaLimita(`pay-start:${order.id}`, 8, 3600)).permis) {
    return { ok: false, status: 429, mesaj: "Ai incercat de prea multe ori sa platesti aceasta comanda. Incearca din nou peste o ora sau scrie magazinului." };
  }
  if (order.payment_method !== "payu") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata prin PayU." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  }
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.payu_config ?? null;
  if (!payuGata(raw)) return { ok: false, status: 400, mesaj: "Plata prin PayU nu este disponibila la acest magazin." };
  const cfg = citesteConfigPayu(raw);
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0) return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  const mediu = cfg.sandbox ? "test" : "live";

  const { data: existente, error: eE } = await admin
    .from("payu_plati")
    .select("*")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (eE) {
    await logError({ action: "payu/start", message: `platile existente nu s-au putut citi: ${eE.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const lista = (existente ?? []) as RandPlata[];
  /*
   * O plata deja facuta sau autorizata (comanda poate fi inca nemarcata: notificarea n-a sosit, sau suma s-a
   * schimbat) nu se mai porneste o data: clientul merge pe pagina de confirmare, nu la o a doua plata.
   *
   * ⚠ AFARA DE CEA DIN CARE S-AU INTORS TOTI BANII (05.12.2026): o plata nelegata de comanda, rambursata de comerciant,
   * nu mai tine comanda, iar clientul trebuie sa poata plati din nou. Inainte, „Incearca din nou” il plimba intre
   * confirmare si pornire, fara pagina de plata. Se judeca dupa ce STIM (`rambursat_bani`, rambursari finalizate):
   * cu rambursarea inca in curs ori facuta doar in parte, plata ramane oprita.
   */
  const confirmare = biz?.slug ? adreseleConfirmarii(biz.slug, order.id).reusita : null;
  if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "asteapta_confirmare")) {
    if (confirmare) return { ok: true, adresa: confirmare };
    return { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." };
  }
  if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const deRefolosit = lista.find((x) =>
    (x.stare === "trimisa" || x.stare === "in_curs")
    && x.mediu === mediu && x.pos_id === cfg.pos_id && x.suma_bani === sumaBani
    && !!x.adresa_plata && !!x.payu_order_id
    && !!x.valabila_pana && Date.parse(x.valabila_pana) - MARJA_REFOLOSIRE_MS > Date.now());
  if (deRefolosit) {
    const r = await citesteComandaLaPayu(cfg, deRefolosit.payu_order_id!);
    if (r.fel === "gasita") {
      const aplicata = await aplicaStareaPayu(admin, cfg, deRefolosit, r.comanda, "pornire");
      const stare = aplicata.fel === "aplicata" ? aplicata.stare : null;
      if (stare === "trimisa" || stare === "in_curs") return { ok: true, adresa: deRefolosit.adresa_plata! };
      if (stare === "platita" || stare === "asteapta_confirmare") {
        if (confirmare) return { ok: true, adresa: confirmare };
        return { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." };
      }
      /* anulata (sau necitibila): se porneste alta, mai jos. */
    } else if (r.fel === "necunoscut") {
      /* PayU nu raspunde: mai bine aceeasi pagina decat o a doua plata deschisa. */
      return { ok: true, adresa: deRefolosit.adresa_plata! };
    }
  }

  // ─── O plata noua ─────────────────────────────────────────────────────────
  /*
   * ⚠ RANDURILE „creata” RAMASE DE LA PORNIRI MOARTE se inchid acum (cele tinere au oprit pornirea mai sus). Functia
   * lor a murit inainte de raspunsul PayU, deci clientul n-a primit nicio pagina; lasate asa, indexul unic ar tine
   * comanda fara plata pana le inchide cronul. Scrierea e conditionata de stare: daca randul nu se lasa inchis (baza
   * a cazut, ori pornirea aceea tocmai a terminat), NU mergem mai departe peste el.
   */
  for (const x of lista) {
    if (x.stare === "creata" && !(await inchidePornireaPayu(admin, x, MOTIV_PORNIRE_NEINCHEIATA))) {
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
  }
  let plata: RandPlata | null = null;
  for (let incercare = 0; incercare < 2 && !plata; incercare++) {
    const id = randomUUID();
    const { data, error } = await admin
      .from("payu_plati")
      .insert({
        id,
        business_id: order.business_id,
        order_id: order.id,
        order_number: order.order_number,
        mediu,
        pos_id: cfg.pos_id,
        ext_order_id: extOrderIdPayu(order.order_number, id),
        suma_bani: sumaBani,
        moneda: MONEDA_PAYU,
        stare: "creata",
      })
      .select("*")
      .single();
    if (data) plata = data as RandPlata;
    else if (error?.code === "23505" && error.message.includes(INDEX_IN_PREGATIRE)) {
      /* Alta pornire a aceleiasi comenzi a scris prima: ea merge la PayU, aceasta se opreste. Nimic de consemnat. */
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    } else if (!error || error.code !== "23505") {
      await logError({ action: "payu/start", message: `plata nu s-a putut scrie: ${error?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
  }
  if (!plata) return { ok: false, status: 503, mesaj: NEPREGATITA };

  /*
   * ⚠⚠ RECITIREA DE DUPA SCRIERE (capul functiei, pct. 2). Cat timp randul meu e „creata”, nicio alta pornire a
   * comenzii nu mai poate scrie; ce a scris vreuna INAINTE de mine si n-am vazut la prima citire apare acum. Cele mai
   * noi `lista.length + 1` randuri sunt al meu si cele stiute: orice alt id e o plata pe care n-am judecat-o, deci
   * la PayU nu mai pleaca nimic. Clientul reia, iar pornirea urmatoare o vede si o judeca (o intreaba, o refoloseste).
   */
  const idMeu = plata.id;
  const stiute = new Set(lista.map((x) => x.id));
  const { data: acum, error: eR } = await admin
    .from("payu_plati")
    .select("id")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(lista.length + 1);
  if (eR || !acum) {
    await inchidePornireaPayu(admin, plata, MOTIV_NERECITITA);
    await logError({ action: "payu/start", message: `platile comenzii nu s-au putut reciti dupa scriere: ${eR?.message ?? "fara raspuns"}`, details: { orderId: order.id, plata: idMeu }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (acum.some((x) => x.id !== idMeu && !stiute.has(x.id))) {
    await inchidePornireaPayu(admin, plata, MOTIV_ALTA_PORNIRE);
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  let corp: Record<string, unknown>;
  try {
    corp = corpulComenziiPayu({
      posId: cfg.pos_id,
      extOrderId: plata.ext_order_id,
      sumaBani,
      numarComanda: order.order_number,
      numeMagazin: biz?.store_name || biz?.business_name || "",
      notifyUrl: adresaNotificarii(plata.id),
      continueUrl: adresaIntoarcerii(plata.id),
      ip: p.ip,
      client: { email: order.customer_email, telefon: order.customer_phone, nume: order.customer_name },
    });
  } catch (e) {
    await admin.from("payu_plati").update({ stare: "eroare", motiv: (e as Error).message }).eq("id", plata.id).eq("stare", "creata");
    return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  }

  const r = await creeazaComandaPayu(cfg, corp);
  const la = new Date().toISOString();

  if (r.fel === "creata") {
    const { data: scrise, error } = await admin
      .from("payu_plati")
      .update({
        stare: "trimisa",
        status_payu: "NEW",
        payu_order_id: r.orderId,
        adresa_plata: r.redirectUri,
        valabila_pana: new Date(Date.now() + VALABILITATE_MS).toISOString(),
        istoric: [{ la, fel: "creata", payu_order_id: r.orderId }],
      })
      .eq("id", plata.id).eq("stare", "creata")
      .select("id");
    if (error || !scrise || scrise.length === 0) {
      /*
       * ⚠ LEGATURA CU PLATA SE SCRIE INAINTE SA TRIMITEM OMUL LA PLATA (ca la Revolut). Fara `payu_order_id`
       * plata nu se mai poate intreba din cron, iar o rambursare n-ar avea pe ce sa plece. Mai bine o pornire
       * refuzata, pe care clientul o reia imediat; comanda PayU ramasa NEW expira singura in 24 de ore.
       */
      await logError({ action: "payu/start", message: `raspunsul PayU nu s-a scris: ${error?.message ?? "randul nu mai era «creata»"}`, details: { orderId: order.id, plata: plata.id, payu_order_id: r.orderId }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
    return { ok: true, adresa: r.redirectUri };
  }

  if (r.fel === "fara_pagina") {
    await admin.from("payu_plati").update({ stare: "eroare", payu_order_id: r.orderId, motiv: r.mesaj, istoric: [{ la, fel: "fara_pagina", status: r.status }] })
      .eq("id", plata.id).eq("stare", "creata");
    await logError({ action: "payu/start", message: r.mesaj, details: { orderId: order.id, plata: plata.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 502, mesaj: NEPORNITA };
  }

  await admin.from("payu_plati").update({
    stare: "eroare",
    motiv: r.mesaj.slice(0, 500),
    istoric: [{ la, fel: r.fel, status: r.status, cod: r.cod }],
  }).eq("id", plata.id).eq("stare", "creata");

  const deConfigurare = r.fel === "refuz" && (r.motiv === "credentiale" || r.motiv === "moneda");
  await logError({
    action: "payu/start",
    message: `${r.fel === "refuz" ? `PayU a refuzat plata (${r.motiv})` : "raspuns necunoscut de la PayU"}: ${r.mesaj}`,
    details: { orderId: order.id, plata: plata.id, status: r.status, cod: r.cod, mediu },
    businessId: p.businessId,
    severity: deConfigurare || (r.fel === "refuz" && r.motiv === "date") ? "critical" : "error",
  });
  /*
   * ⚠ Datele de acces respinse si punctul in alta moneda se spun COMERCIANTULUI: pana nu le repara, niciun
   * client nu poate plati, iar el n-ar afla decat din vanzarile pierdute. O data la sase ore.
   */
  if (deConfigurare && (await consumaLimita(`payu-configurare:${p.businessId}`, 1, 6 * 3600)).permis) {
    await spune(admin, plata, "payu/start",
      r.motiv === "moneda" ? "PayU: punctul de vânzare nu e în lei" : "PayU refuză datele de acces",
      r.motiv === "moneda"
        ? "Un client a vrut să plătească prin PayU, dar punctul de vânzare din configurare nu acceptă plăți în lei (RON). "
          + "În panoul PayU, la punctul de vânzare, cere moneda RON (sau folosește un punct în lei). Până atunci, clienții nu pot plăti prin PayU."
        : "Un client a vrut să plătească prin PayU, dar PayU nu recunoaște POS ID-ul și cheia client_secret. Verifică în Integrări > PayU "
          + "datele punctului de vânzare și mediul (test sau real), cu butonul „Verifică legătura”. Până atunci, clienții nu pot plăti prin PayU.",
      { cod: r.cod, mediu });
  }
  if (r.fel === "refuz" && r.motiv === "antifrauda") {
    return { ok: false, status: 400, mesaj: "Plata a fost refuzata de sistemul de siguranta PayU. Alege alta metoda de plata." };
  }
  return { ok: false, status: 502, mesaj: NEPORNITA };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. STAREA PLATII (notificarea, intoarcerea clientului, cronul)
// ═══════════════════════════════════════════════════════════════════════════

export type SursaStare = "notificare" | "intoarcere" | "cron" | "pornire";

/** Ce spune API-ul PayU (nu notificarea) despre o veste care ar misca bani. */
export type ConfirmareVeste =
  /** Vestea nu misca bani (NEW, PENDING, CANCELED...): se aplica asa cum a venit. */
  | { fel: "fara_bani"; comanda: ComandaPayu }
  /** PayU confirma o stare care misca bani: se aplica plata CITITA de la PayU (statusul si suma ei). */
  | { fel: "confirmata"; comanda: ComandaPayu }
  /** PayU nu arata (inca) ce spune vestea: banii nu se misca acum; notificarea se reia, cronul o prinde oricum. */
  | { fel: "nu_inca"; comanda: ComandaPayu }
  /** PayU nu are plata asta, ori plata citita nu e a noastra (alt `extOrderId`): vestea nu se crede. */
  | { fel: "straina"; mesaj: string }
  | { fel: "reincearca"; mesaj: string };

/**
 * ⚠⚠ BANII NU SE MISCA PE CUVANTUL NOTIFICARII (05.12.2026, la proba cu punctul de test).
 *
 * Semnatura („second key”) e modelul de incredere al PayU si se verifica inainte. Dar o veste care ar marca
 * comanda platita (COMPLETED) ori ar cere captura (WAITING_FOR_CONFIRMATION) se confirma si la API, cu tokenul
 * OAuth al magazinului: cine ar afla doar „second key” (o cheie scapata, un fost angajat) n-ar putea falsifica o
 * plata. Costul: o citire in plus, o data sau de doua ori pe plata.
 *
 * ⚠ Plata citita trebuie sa poarte CHIAR `extOrderId`-ul nostru: cu cheia, o veste ar putea pune `orderId`-ul
 * platii ALTUI client (aceeasi suma, acelasi punct) langa `extOrderId`-ul nostru, iar API-ul ar spune sincer
 * „COMPLETED” despre plata aceea.
 */
export async function confirmaVesteaLaPayu(cfg: PayuConfig, plata: RandPlata, veste: ComandaPayu): Promise<ConfirmareVeste> {
  const noua = stareaDinStatusPayu(veste.status);
  if (noua !== "platita" && noua !== "asteapta_confirmare") return { fel: "fara_bani", comanda: veste };
  if (!configPotrivita(cfg, plata)) {
    return { fel: "reincearca", mesaj: "configurarea PayU s-a schimbat de la plata asta; vestea nu se poate confirma cu cheile de acum" };
  }
  const r = await citesteComandaLaPayu(credentialePentru(cfg, plata), veste.orderId);
  if (r.fel === "negasita") return { fel: "straina", mesaj: `PayU nu are plata ${veste.orderId.slice(0, 40)}` };
  if (r.fel !== "gasita") return { fel: "reincearca", mesaj: r.mesaj };
  if (r.comanda.extOrderId !== plata.ext_order_id || r.comanda.orderId !== veste.orderId) {
    return { fel: "straina", mesaj: `plata ${veste.orderId.slice(0, 40)} de la PayU nu e plata ${plata.ext_order_id}` };
  }
  const laPayu = stareaDinStatusPayu(r.comanda.status);
  if (laPayu === "platita" || laPayu === "asteapta_confirmare") return { fel: "confirmata", comanda: r.comanda };
  return { fel: "nu_inca", comanda: r.comanda };
}

export type RezultatAplicare =
  | { fel: "aplicata"; stare: StarePlataPayu; decizie: DecizieBani["fel"] }
  /** Baza (sau PayU, la captura) n-a raspuns: vestea trebuie primita din nou (ruta raspunde 503). */
  | { fel: "reincearca"; mesaj: string }
  /** Vestea nu e despre plata asta (alt orderId / extOrderId): ignorata, spusa in jurnal. */
  | { fel: "straina"; mesaj: string };

/**
 * Aplica starea spusa de PayU pe o plata, apoi face ce cere regula despre bani (`hotarasteBanii`).
 *
 * ⚠ RANDUL SE SCRIE INAINTE DE EFECTE, cu doua conditii in `WHERE`: starea si `updated_at` citite (ca la tbi).
 * Doua vesti sosite deodata (notificarea si intoarcerea clientului) nu pot scrie amandoua peste aceeasi
 * citire; a doua reciteste si se aplica peste prima. Asa notificarea catre comerciant pleaca o singura data.
 *
 * ⚠ REGULA DESPRE BANI SE REIA la fiecare veste COMPLETED, nu doar la prima: daca marcarea platii a picat
 * (baza cazuta), vestea repetata de PayU (sau cronul) o reia. `finalizeazaPlataComenzii` e idempotenta.
 * Ce se spune omului se spune insa numai la PRIMA trecere in stare.
 */
export async function aplicaStareaPayu(
  admin: Admin,
  cfg: PayuConfig,
  plata: RandPlata,
  comandaPayu: ComandaPayu,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  if (plata.payu_order_id ? comandaPayu.orderId !== plata.payu_order_id : (!!comandaPayu.extOrderId && comandaPayu.extOrderId !== plata.ext_order_id)) {
    return { fel: "straina", mesaj: `vestea e pentru alta plata PayU (${comandaPayu.orderId.slice(0, 40)})` };
  }
  const noua = stareaDinStatusPayu(comandaPayu.status);
  if (noua === null) {
    await logError({ action: `payu/${sursa}`, message: `status PayU necunoscut: ${comandaPayu.status.slice(0, 40)}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
    return { fel: "aplicata", stare: plata.stare as StarePlataPayu, decizie: "nimic" };
  }

  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataPayu;
    const stare = treceLaPayu(anterioara, noua);
    const la = new Date().toISOString();
    /* Istoricul tine schimbarile si notificarile; o intrebare care afla acelasi lucru nu-l mai lungeste. */
    const deTinutMinte = stare !== anterioara || comandaPayu.status !== curenta.status_payu || sursa === "notificare";
    const { data: scrise, error } = await admin
      .from("payu_plati")
      .update({
        stare,
        /* Statusul brut urmeaza starea: o veste intarziata (PENDING dupa COMPLETED) nu-l da inapoi. */
        ...(stare === noua ? { status_payu: comandaPayu.status } : {}),
        ...(curenta.payu_order_id ? {} : { payu_order_id: comandaPayu.orderId }),
        ...(sursa === "notificare" ? { ultima_notificare_la: la } : sursa === "cron" ? { interogata_la: la } : {}),
        ...(deTinutMinte ? {
          istoric: istoricCu(curenta.istoric, {
            la, fel: sursa, status: comandaPayu.status, stare,
            ...(comandaPayu.payMethodType ? { metoda: comandaPayu.payMethodType } : {}),
          }),
        } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("payu_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    /* Banii se hotarasc numai cand vestea spune chiar starea in care am ajuns (nu una intarziata). */
    if (stare !== noua || (stare !== "platita" && stare !== "asteapta_confirmare")) {
      return { fel: "aplicata", stare, decizie: "nimic" };
    }
    return await faEfectul(admin, cfg, dupa, comandaPayu, anterioara !== stare, sursa);
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

const TITLU_SEMNAL: Record<MotivSemnal, (nr: string) => string> = {
  plata_dubla: (nr) => `Comanda ${nr} a fost plătită de două ori prin PayU`,
  comanda_anulata: (nr) => `Plată PayU primită pentru o comandă anulată (${nr})`,
  comanda_stearsa: (nr) => `Plată PayU primită pentru o comandă ștearsă (${nr})`,
  alta_metoda: (nr) => `Plată PayU primită, dar comanda ${nr} are altă metodă de plată`,
  suma_diferita: (nr) => `Suma plătită prin PayU diferă de comanda ${nr}`,
  suma_payu_diferita: (nr) => `PayU raportează altă sumă pentru comanda ${nr}`,
};

function mesajSemnal(motiv: MotivSemnal, nr: string, plata: RandPlata, cp: ComandaPayu, total: number | null, capturata: boolean): string {
  const suma = lei(plata.suma_bani);
  const id = cp.orderId;
  const ce = capturata ? "a încasat" : "a autorizat (fără să încaseze încă)";
  switch (motiv) {
    case "plata_dubla":
      return `PayU ${ce} ${suma} pentru comanda ${nr}, care era deja plătită printr-o altă plată PayU. Clientul a plătit de două ori. `
        + `Rambursează plata în plus (id PayU ${id}) din panoul PayU sau din pagina comenzii, la „PayU”. Comanda nu a fost modificată.`;
    case "comanda_anulata":
      return `PayU ${ce} ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `Rambursează plata (id PayU ${id}) din panoul PayU, sau reactivează comanda și marcheaz-o plătită dacă o trimiți.`;
    case "comanda_stearsa":
      return `PayU ${ce} ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. Rambursează plata (id PayU ${id}) din panoul PayU.`;
    case "alta_metoda":
      return `PayU ${ce} ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește; dacă plata PayU e în plus, rambursează-o (id PayU ${id}) din panoul PayU.`;
    case "suma_diferita":
      return `PayU ${ce} ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită; diferența trebuie lămurită cu clientul.";
    case "suma_payu_diferita":
      return `PayU raportează ${cp.totalAmount === null ? "o sumă necitibilă" : `${formatPriceValue(cp.totalAmount / 100)} ${cp.currencyCode || "?"}`} `
        + `pentru plata comenzii ${nr}, dar am cerut ${suma}. Comanda nu a fost marcată plătită. Verifică plata (id PayU ${id}) în panoul PayU.`;
  }
}

async function faEfectul(
  admin: Admin,
  cfg: PayuConfig,
  plata: RandPlata,
  cp: ComandaPayu,
  prima: boolean,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const stare = plata.stare as StarePlataPayu;
  const actiune = `payu/${sursa}`;
  const nr = plata.order_number;

  /*
   * ⚠ O veste fara suma (n-ar trebui sa vina asa, dar nu ghicim): se citeste comanda la PayU, care e
   * autoritatea. Fara asta, regula ar striga „alta suma” la o plata buna.
   */
  let cpBun = cp;
  if (cp.totalAmount === null && plata.payu_order_id && configPotrivita(cfg, plata)) {
    const r = await citesteComandaLaPayu(credentialePentru(cfg, plata), plata.payu_order_id);
    if (r.fel === "gasita") cpBun = r.comanda;
    else if (r.fel === "necunoscut") return { fel: "reincearca", mesaj: r.mesaj };
  }

  let comanda: Parameters<typeof hotarasteBanii>[0]["comanda"] = null;
  let orderRow: { id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null; total: number | string | null } | null = null;
  if (plata.order_id) {
    const { data: o, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, payment_method, total, payu_order_id")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (o) {
      comanda = { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, payu_order_id: o.payu_order_id };
      orderRow = o;
    }
  }

  let d = hotarasteBanii({
    stare,
    payuOrderId: cpBun.orderId,
    sumaPayuBani: cpBun.totalAmount,
    monedaPayu: cpBun.currencyCode,
    sumaCerutaBani: plata.suma_bani,
    monedaCeruta: plata.moneda,
    /* Ce stim deja: rambursarile FINALIZATE vazute de paza (`verificaRambursarilePayu`). */
    intorsBani: Number(plata.rambursat_bani) || 0,
    comanda,
  });

  /*
   * ═══ ⚠⚠ INAINTE DE ORICE MARCARE SE INTREABA PAYU DE RAMBURSARI (05.12.2026) ═══
   *
   * Plata PayU ramane COMPLETED si dupa ce banii s-au intors (rambursarea e un obiect separat), iar ce stim noi sunt
   * doar rambursarile FINALIZATE deja vazute de paza. Una pornita adineauri (PENDING) ori facuta din panoul PayU nu e
   * inca la noi. Deci se intreaba PayU: orice rambursare neanulata opreste marcarea.
   *
   * ⚠ SI LA PRIMA VESTE, nu doar la reluare. Prima veste poate veni oricat de tarziu: notificarea reluata de PayU
   * (72 de ore) dupa o pana a noastra, cronul dupa notificari pierdute („second key” gresit), clientul care redeschide
   * a doua zi adresa de intoarcere. Intre timp comerciantul, care vede banii in panoul PayU si comanda „neplatita” la
   * el, a putut rambursa plata. Fara intrebarea asta, vestea intarziata marca platita o comanda cu banii deja pe drum
   * inapoi (si porneau factura, confirmarea catre client, expedierea).
   *
   * Costa un apel la fiecare comanda platita, o data (dupa marcare, vestile repetate sunt „deja platita”, fara apel).
   * PayU nu raspunde: nu se marcheaza acum, se reia (ca la orice „nu stim”): notificarea primeste 503 si PayU o
   * repeta, iar cronul intreaba si el.
   */
  if (d.fel === "marcheaza_platita") {
    const idPayu = plata.payu_order_id ?? cpBun.orderId;
    if (!idPayu || !configPotrivita(cfg, plata)) {
      /* Nu avem cu ce intreba (alt punct de vanzare decat la plata). Drumurile de azi nu ajung aici; daca ajunge unul, nu marcam pe nevazute. */
      await logError({ action: actiune, message: "plata incasata, comanda nemarcata: rambursarile nu se pot verifica (configurarea PayU s-a schimbat), deci nu se marcheaza automat", details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
      return { fel: "aplicata", stare, decizie: "nimic" };
    }
    const rambursari = await citesteRambursarilePayu(credentialePentru(cfg, plata), idPayu);
    if (!rambursari.ok) return { fel: "reincearca", mesaj: `rambursarile nu s-au putut citi inainte de marcare: ${rambursari.mesaj}` };
    if (rambursari.rambursari.some((x) => !rambursareAnulata(x.status))) d = { fel: "bani_intorsi" };
  }

  if (d.fel === "marcheaza_platita" && orderRow) {
    const r = await finalizeazaPlataComenzii(admin, { id: orderRow.id, businessId: orderRow.business_id }, { payu_order_id: cpBun.orderId });
    if (r.fel === "esuat") return { fel: "reincearca", mesaj: r.error };
    return { fel: "aplicata", stare, decizie: d.fel };
  }

  if (d.fel === "captureaza") {
    if (!plata.payu_order_id || !configPotrivita(cfg, plata)) {
      if (prima) {
        await spune(admin, plata, actiune, `Plata PayU a comenzii ${nr} așteaptă confirmarea ta`,
          `PayU a autorizat ${lei(plata.suma_bani)} pentru comanda ${nr}, dar plata trebuie confirmată (capturată) în panoul PayU: `
          + "datele PayU din Edinio s-au schimbat de la pornirea plății, deci n-o putem confirma automat. Fără confirmare, PayU o anulează după câteva zile.");
      }
      return { fel: "aplicata", stare, decizie: d.fel };
    }
    const r = await captureazaComandaPayu(credentialePentru(cfg, plata), plata.payu_order_id);
    const la = new Date().toISOString();
    if (r.ok) {
      await admin.from("payu_plati").update({ captura_ceruta_la: la, istoric: istoricCu(plata.istoric, { la, fel: "captura", rezultat: "ceruta" }) }).eq("id", plata.id);
      return { fel: "aplicata", stare, decizie: d.fel };
    }
    /* Necunoscut: se reia (PayU repeta vestea, cronul o intreaba). Refuzul se spune, o data pe zi. */
    if (r.fel === "necunoscut") return { fel: "reincearca", mesaj: r.mesaj };
    await logError({ action: actiune, message: `captura a fost refuzata: ${r.mesaj}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    if ((await consumaLimita(`payu-captura:${plata.id}`, 1, 24 * 3600)).permis) {
      await spune(admin, plata, actiune, `Plata PayU a comenzii ${nr} nu s-a putut confirma`,
        `PayU a autorizat ${lei(plata.suma_bani)} pentru comanda ${nr}, dar confirmarea automată (captura) a fost refuzată: ${r.mesaj} `
        + "Confirm-o din panoul PayU. Fără confirmare, PayU o anulează după câteva zile, iar banii nu ajung la tine.", { cod: r.cod });
    }
    return { fel: "aplicata", stare, decizie: d.fel };
  }

  if (d.fel === "anuleaza_la_payu") {
    const motiv = d.motiv;
    if (plata.anulare_ceruta_la) return { fel: "aplicata", stare, decizie: d.fel };
    if (!plata.payu_order_id || !configPotrivita(cfg, plata)) {
      if (prima) {
        await spune(admin, plata, actiune, TITLU_SEMNAL[motiv](nr),
          `${mesajSemnal(motiv, nr, plata, cpBun, orderRow ? inBani(orderRow.total) : null, false)} Anulează autorizarea din panoul PayU: datele PayU din Edinio s-au schimbat, deci n-o putem anula automat.`);
      }
      return { fel: "aplicata", stare, decizie: d.fel };
    }
    const r = await anuleazaComandaPayu(credentialePentru(cfg, plata), plata.payu_order_id);
    const la = new Date().toISOString();
    if (r.ok) {
      await admin.from("payu_plati").update({ anulare_ceruta_la: la, istoric: istoricCu(plata.istoric, { la, fel: "anulare", motiv }) }).eq("id", plata.id);
      await spune(admin, plata, actiune,
        motiv === "plata_dubla" ? `Am oprit o a doua plată PayU pentru comanda ${nr}` : `Am anulat plata PayU a comenzii ${nr}`,
        motiv === "plata_dubla"
          ? `Clientul a autorizat încă ${lei(plata.suma_bani)} prin PayU pentru comanda ${nr}, deja plătită. Am anulat autorizarea la PayU, deci banii nu se iau a doua oară.`
          : `Clientul a autorizat ${lei(plata.suma_bani)} prin PayU pentru comanda ${nr}, care e ${motiv === "comanda_stearsa" ? "ștearsă" : "anulată"}. Am anulat autorizarea la PayU, deci banii nu se iau.`,
        { motiv });
      return { fel: "aplicata", stare, decizie: d.fel };
    }
    if (r.fel === "necunoscut") return { fel: "reincearca", mesaj: r.mesaj };
    await logError({ action: actiune, message: `anularea autorizarii a fost refuzata: ${r.mesaj}`, details: { plata: plata.id, motiv }, businessId: plata.business_id, severity: "error" });
    if ((await consumaLimita(`payu-anulare:${plata.id}`, 1, 24 * 3600)).permis) {
      await spune(admin, plata, actiune, TITLU_SEMNAL[motiv](nr),
        `${mesajSemnal(motiv, nr, plata, cpBun, orderRow ? inBani(orderRow.total) : null, false)} Anularea automată la PayU a fost refuzată (${r.mesaj}): anulează autorizarea din panoul PayU.`,
        { motiv, cod: r.cod });
    }
    return { fel: "aplicata", stare, decizie: d.fel };
  }

  if (d.fel === "semnaleaza" && prima) {
    await spune(admin, plata, actiune, TITLU_SEMNAL[d.motiv](nr),
      mesajSemnal(d.motiv, nr, plata, cpBun, orderRow ? inBani(orderRow.total) : null, stare === "platita"),
      { motiv: d.motiv, total_payu: cpBun.totalAmount, moneda_payu: cpBun.currencyCode });
  }
  return { fel: "aplicata", stare, decizie: d.fel };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. BANII CARE S-AU INTORS
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursari =
  | { fel: "ok"; rambursat: number; schimbat: boolean }
  | { fel: "reincearca"; mesaj: string }
  | { fel: "sarita"; mesaj: string };

/**
 * Rambursarile unei plati, intrebate la PayU, si ce urmeaza din ele.
 *
 * ⚠ SE STRIGA NUMAI CAND SUMA RAMBURSATA CRESTE (`rambursat_bani`). Fara memorie, cronul ar spune aceeasi
 * rambursare partiala la fiecare rulare: exact defectul pe care il au azi cronurile Klarna, Revolut si iPay
 * (`baniiSAuIntors` nu tine minte ca a spus-o).
 *
 * ⚠ SE NUMARA NUMAI RAMBURSARILE FINALIZATE. O rambursare PENDING poate fi inca respinsa de banca cardului.
 *
 * ⚠ RAMBURSAREA UNEI PLATI DUBLE NU E RAMBURSAREA COMENZII. Comanda e incasata de plata din
 * `orders.payu_order_id`; banii intorsi de la ALTA plata nu o fac „rambursata”.
 */
export async function verificaRambursarilePayu(
  admin: Admin,
  cfg: PayuConfig,
  plata: RandPlata,
  actiune: string,
): Promise<RezultatRambursari> {
  if (!plata.payu_order_id) return { fel: "sarita", mesaj: "plata n-are orderId PayU" };
  if (!configPotrivita(cfg, plata)) return { fel: "sarita", mesaj: "configurarea PayU s-a schimbat de la plata asta" };
  const r = await citesteRambursarilePayu(credentialePentru(cfg, plata), plata.payu_order_id);
  /* O interogare picata NU inseamna „nu s-a rambursat”: se reia data viitoare. */
  if (!r.ok) return { fel: "reincearca", mesaj: r.mesaj };

  let o: { id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null; total: number | string | null; payu_order_id: string | null } | null = null;
  if (plata.order_id) {
    const { data, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, total, payu_order_id")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { fel: "reincearca", mesaj: error.message };
    o = data;
  }
  /* Plata care a incasat comanda, sau una in plus (plata dubla): alta cheie de registru, alt inteles al banilor intorsi. */
  const aComenzii = !!o && o.payu_order_id === plata.payu_order_id;

  // Rambursarile pornite din Edinio si ANULATE de PayU / banca: comerciantul afla, iar butonul se elibereaza.
  const anulate = r.rambursari.filter((x) => rambursareAnulata(x.status) && x.extRefundId.startsWith(PREFIX_RAMBURSARE));
  const deja = new Set(
    (Array.isArray(plata.istoric) ? (plata.istoric as Record<string, unknown>[]) : [])
      .filter((x) => x && x.fel === "rambursare_anulata")
      .map((x) => String(x.refundId)),
  );
  for (const a of anulate) {
    if (deja.has(a.refundId)) continue;
    const la = new Date().toISOString();
    const { data: scrise } = await admin.from("payu_plati")
      .update({ istoric: istoricCu(plata.istoric, { la, fel: "rambursare_anulata", refundId: a.refundId }) })
      .eq("id", plata.id).eq("updated_at", plata.updated_at).select("*");
    if (!scrise || scrise.length === 0) continue; /* alta cale tocmai a scris: o prinde rularea urmatoare */
    plata = scrise[0] as RandPlata;
    if (plata.order_id) await marcheazaAnulata(admin, plata.business_id, cheieRambursariiPayu(plata.order_id, aComenzii ? null : plata.id));
    await spune(admin, plata, actiune, `Rambursarea PayU a comenzii ${plata.order_number} nu s-a făcut`,
      `PayU a anulat rambursarea de ${a.amount === null ? "?" : lei(a.amount)} pentru comanda ${plata.order_number}`
      + `${a.eroare ? ` (${a.eroare})` : ""}. Banii NU s-au întors la client. Poți încerca din nou din pagina comenzii; dacă se repetă, cere ajutorul PayU.`,
      { refundId: a.refundId });
  }

  const rambursat = sumaRambursata(r.rambursari, plata.moneda);
  if (rambursat <= plata.rambursat_bani) return { fel: "ok", rambursat, schimbat: false };

  /*
   * ⚠ INTAI SE REVENDICA CRESTEREA (scriere conditionata), APOI SE STRIGA. Doua cai deodata (notificarea si
   * cronul) n-o pot spune de doua ori: numai cea care a scris spune. Daca regula de dupa pica, revendicarea
   * se da inapoi, ca rularea urmatoare s-o reia.
   */
  const vechi = plata.rambursat_bani;
  const { data: revendicat, error: eRev } = await admin.from("payu_plati")
    .update({ rambursat_bani: rambursat })
    .eq("id", plata.id).eq("rambursat_bani", vechi)
    .select("id");
  if (eRev) return { fel: "reincearca", mesaj: eRev.message };
  if (!revendicat || revendicat.length === 0) return { fel: "ok", rambursat, schimbat: false };

  const daInapoi = async () => {
    await admin.from("payu_plati").update({ rambursat_bani: vechi }).eq("id", plata.id).eq("rambursat_bani", rambursat);
  };

  if (!o) return { fel: "ok", rambursat, schimbat: true };

  if (!aComenzii) {
    /* Plata dubla (sau una care n-a incasat comanda) rambursata: comanda nu se atinge, comerciantul afla. „In plus”
       numai cand comanda e incasata prin alta plata; altfel plata doar nu fusese legata de comanda. */
    const inPlus = o.payment_status === "paid" || o.payment_status === "refunded";
    await spune(admin, plata, actiune,
      inPlus ? `Plata în plus a comenzii ${plata.order_number} a fost rambursată` : `Plata nelegată de comanda ${plata.order_number} a fost rambursată`,
      `PayU a întors ${lei(rambursat)} din plata ${plata.payu_order_id} a comenzii ${plata.order_number}. `
      + (inPlus
        ? "Era o plată în plus (comanda e încasată printr-o altă plată), deci starea comenzii nu s-a schimbat."
        : "Plata nu fusese legată de comandă (comanda n-a fost marcată plătită), deci starea comenzii nu s-a schimbat."));
    return { fel: "ok", rambursat, schimbat: true };
  }

  const v = await baniiSAuIntors(admin, o, {
    intors: rambursat,
    incasat: plata.suma_bani,
    moneda: plata.moneda,
    referinta: plata.payu_order_id,
  }, { actiune, furnizor: "PayU" });
  if (v.fel === "esec") {
    await daInapoi();
    return { fel: "reincearca", mesaj: v.mesaj };
  }
  return { fel: "ok", rambursat, schimbat: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. RAMBURSAREA PORNITA DIN PANOU
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursareDinPanou =
  | { ok: true; sumaBani: number; deja: boolean; mesaj: string }
  | { ok: false; mesaj: string };

/**
 * Trimite banii unei plati PayU inapoi la client: TOT ce n-a fost inca intors.
 *
 * ⚠ INTAI SE INTREABA LA PAYU ce s-a rambursat deja (finalizat sau in curs). Ce ramane se rambureaza; daca nu
 * ramane nimic, nu se trimite nimic. Asa un raspuns pierdut, o rambursare facuta intre timp din panoul PayU,
 * sau un al doilea clic nu pot trimite banii de doua ori, chiar daca registrul a fost eliberat.
 *
 * ⚠ SUB REGISTRU (`cuRegistru`), ca la ceilalti procesatori: doua apasari deodata n-au voie sa plece amandoua.
 * Iar `extRefundId` face cererea idempotenta si la PayU.
 *
 * ⚠ STAREA PLATII NU SE SCRIE DE AICI: o rambursare PayU e intai PENDING si poate fi respinsa de banca
 * cardului. Comanda devine „rambursata” abia cand PayU spune FINALIZED (notificarea sau cronul), prin
 * ACEEASI regula ca o rambursare facuta din panoul lor.
 */
export async function ramburseazaPlataPayu(
  admin: Admin,
  cfg: PayuConfig,
  plata: RandPlata,
  aComenzii: boolean,
): Promise<RezultatRambursareDinPanou> {
  if (!plata.payu_order_id || !plata.order_id) return { ok: false, mesaj: "Plata nu are identificatorul PayU, deci rambursarea se face din panoul PayU." };
  if (!configPotrivita(cfg, plata)) {
    return { ok: false, mesaj: "Plata a fost făcută cu alt punct de vânzare PayU (sau în alt mediu) decât cel configurat acum. Rambursează-o din panoul PayU." };
  }
  const cred = credentialePentru(cfg, plata);
  const lista = await citesteRambursarilePayu(cred, plata.payu_order_id);
  if (!lista.ok) return { ok: false, mesaj: `Nu am putut afla de la PayU ce s-a rambursat deja (${lista.mesaj}). Încearcă din nou peste câteva minute.` };

  let ocupat = 0;
  let aleNoastre = 0;
  for (const x of lista.rambursari) {
    if (x.extRefundId.startsWith(PREFIX_RAMBURSARE)) aleNoastre++;
    if (rambursareAnulata(x.status)) continue;
    if (x.currencyCode && x.currencyCode !== plata.moneda) continue;
    ocupat += x.amount ?? 0;
  }
  const ramas = plata.suma_bani - ocupat;
  /* ⚠ Ce se intampla cu COMANDA depinde de plata: numai plata care a incasat-o o face „rambursata”. O plata in plus
     (sau una nelegata) se intoarce fara ca starea comenzii sa se schimbe; mesajul nu are voie sa spuna altceva
     (prins la proba cu punctul de test, 05.12: toastul promitea „comanda se marchează rambursată” la plata dubla). */
  const despreComanda = (cand: string) => (aComenzii
    ? `Comanda se marchează rambursată ${cand}.`
    : "Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.");
  if (ramas <= 0) {
    const inCurs = lista.rambursari.some((x) => x.status === "PENDING");
    return {
      ok: true, sumaBani: 0, deja: true,
      mesaj: inCurs
        ? `O rambursare pentru această plată e deja în curs la PayU. ${despreComanda("când PayU o încheie")}`
        : `Banii acestei plăți au fost deja întorși prin PayU. ${despreComanda("la următoarea verificare")}`,
    };
  }

  const extRefundId = `${PREFIX_RAMBURSARE}${plata.id.slice(0, 8)}-${aleNoastre + 1}`;
  const r = await cuRegistru(
    admin,
    {
      businessId: plata.business_id,
      orderId: plata.order_id,
      fel: "rambursare",
      furnizor: "payu",
      cheie: cheieRambursariiPayu(plata.order_id, aComenzii ? null : plata.id),
    },
    async () => {
      const rod = await creeazaRambursarePayu(cred, plata.payu_order_id!, {
        sumaBani: ramas,
        extRefundId,
        descriere: `Rambursare comanda ${plata.order_number}`,
      });
      /* ⚠ Tacerea nu e incuviintare: un raspuns care nu e reusita opreste totul, cu verdictul potrivit. */
      if (!rod.ok) throw rod.fel === "refuz" ? eroareRefuz(rod.mesaj) : eroareNesigura(rod.mesaj);
      return { referinta: rod.rambursare.refundId, detalii: { suma_bani: ramas, extRefundId, payu_order_id: plata.payu_order_id } as never, valoare: rod.rambursare };
    },
    verdictFurnizor,
  );
  if (r.fel === "blocat" || r.fel === "eroare") return { ok: false, mesaj: r.mesaj };
  if (r.fel === "deja") return { ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la PayU pentru această plată." };

  const la = new Date().toISOString();
  await admin.from("payu_plati")
    .update({ istoric: istoricCu(plata.istoric, { la, fel: "rambursare", suma_bani: ramas, refundId: r.referinta, extRefundId }) })
    .eq("id", plata.id);
  return {
    ok: true, sumaBani: ramas, deja: false,
    mesaj: `Rambursarea de ${lei(ramas)} a fost trimisă la PayU. `
      + (aComenzii
        ? "Comanda se marchează rambursată când PayU confirmă (de obicei în câteva minute; la card, banca poate întârzia sau respinge rambursarea, și atunci afli)."
        : "Starea comenzii nu se schimbă: plata nu e cea care a încasat-o. Afli când PayU confirmă rambursarea (ori dacă banca o respinge)."),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. PLATA DESCHISA A UNEI COMENZI ANULATE (cronul)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatInchidere = { ok: true } | { ok: false; mesaj: string; necunoscut: boolean };

/**
 * ⚠ O COMANDA ANULATA NU LASA IN URMA O PAGINA DE PLATA DESCHISA. Clientul are legatura PayU 24 de ore;
 * daca magazinul anuleaza comanda intre timp, omul ar putea plati o marfa care nu mai vine. Plata NEW /
 * PENDING se anuleaza la PayU (DELETE), O SINGURA DATA (`anulare_ceruta_la`).
 */
export async function inchidePlataDeschisaPayu(admin: Admin, cfg: PayuConfig, plata: RandPlata): Promise<RezultatInchidere> {
  if (!plata.payu_order_id) return { ok: false, mesaj: "plata n-are orderId PayU", necunoscut: false };
  if (!configPotrivita(cfg, plata)) return { ok: false, mesaj: "configurarea PayU s-a schimbat de la plata asta", necunoscut: false };
  const la = new Date().toISOString();
  const { data: rezervat } = await admin.from("payu_plati")
    .update({ anulare_ceruta_la: la, istoric: istoricCu(plata.istoric, { la, fel: "anulare", motiv: "comanda_anulata" }) })
    .eq("id", plata.id).is("anulare_ceruta_la", null).eq("updated_at", plata.updated_at)
    .select("id");
  if (!rezervat || rezervat.length === 0) return { ok: true };
  const r = await anuleazaComandaPayu(credentialePentru(cfg, plata), plata.payu_order_id);
  if (r.ok) return { ok: true };
  return { ok: false, mesaj: r.mesaj, necunoscut: r.fel === "necunoscut" };
}
