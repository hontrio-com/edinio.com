/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din rute si din actiuni
 * care si-au verificat deja omul.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { baniiSAuIntors } from "@/lib/plati/banii-s-au-intors";
import { cheieOperatie, cuRegistru } from "@/lib/operatii/registru";
import { eroareNesigura, eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice, formatPriceValue } from "@/lib/utils/format";
import { MONEDA_VIVA, SUMA_MINIMA_VIVA_BANI, citesteConfigViva, paginaDePlataViva, vivaGata, type VivaConfig } from "./config";
import { corpulComenziiViva } from "./cerere";
import { anuleazaComandaViva, citesteComandaLaViva, creeazaComandaViva, ramburseazaTranzactiaViva } from "./client";
import {
  contestatiaViva, hotarasteBaniiViva, inBani, incasareaViva, stareaDinComandaViva, sumaIntoarsaViva, treceLaViva, ultimulRefuzViva,
  type ComandaViva, type DecizieBani, type MotivSemnal, type StarePlataViva,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["viva_plati"]["Row"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/** Cat traieste comanda de plata la Viva (`paymentTimeout`, implicitul lor). */
export const TIMP_PLATA_SECUNDE = 1800;
/** Pagina se refoloseste numai daca mai are macar atat: altfel clientul ar ajunge pe o pagina care expira sub el. */
const MARJA_REFOLOSIRE_MS = 3 * 60_000;
/** O plata „creata” mai tanara de atat e probabil inca in zbor (dublul clic): nu se porneste alta. */
const IN_ZBOR_MS = 60_000;
/**
 * Indexul unic partial din migratia `migrations/2027-03-05-pornirile-deodata.sql` (`order_id` unde `stare = 'creata'`):
 * o singura plata in pregatire pe comanda. Numele lui vine in mesajul erorii 23505 si spune ca a cazut aceasta
 * unicitate (alta pornire a aceleiasi comenzi a scris prima), nu alta.
 */
const INDEX_IN_PREGATIRE = "viva_plati_in_pregatire_idx";
/* Motivele randurilor „creata” inchise la pornire. Le citeste comerciantul, in panou: cu diacritice. */
export const MOTIV_PORNIRE_NEINCHEIATA = "Răspunsul Viva de la pornire nu a ajuns; clientul nu a primit pagina de plată.";
const MOTIV_ALTA_PORNIRE = "O altă pornire a plății acestei comenzi a ajuns prima la Viva; pe aceasta clientul nu a primit-o.";
const MOTIV_NERECITITA = "Plata nu a putut fi pregătită (baza de date nu a răspuns); clientul nu a primit pagina de plată.";

/** Caile de intoarcere ale sursei de plata (relative la domeniu, fara `/` la inceput, cum le cere Viva). */
export const CAI_INTOARCERE_VIVA = { succes: "api/viva/intoarcere/succes", esec: "api/viva/intoarcere/esec" } as const;

/**
 * Cheia de registru a rambursarii din panou. Plata care a incasat comanda: `rambursare:viva:<comanda>`, ca la ceilalti
 * procesatori. O plata IN PLUS (plata dubla) are cheia ei, `<comanda>:<plata>`.
 */
export function cheieRambursariiViva(orderId: string, idPlataInPlus: string | null): string {
  return cheieOperatie("rambursare", "viva", idPlataInPlus ? `${orderId}:${idPlataInPlus}` : orderId);
}

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/**
 * Domeniul sursei de plata: gazda aplicatiei. ⚠ Viva refuza `localhost` (masurat: 400, cu si fara port), dar
 * primeste `127.0.0.1:3010`; local, `localhost` devine deci `127.0.0.1`, cu acelasi port.
 */
export function domeniulIntoarcerii(): { domeniu: string; securizat: boolean } {
  const u = new URL(adresaAplicatiei());
  const gazda = u.hostname === "localhost" ? "127.0.0.1" : u.hostname;
  return { domeniu: u.port ? `${gazda}:${u.port}` : gazda, securizat: u.protocol === "https:" };
}

/** Unde trimite Viva notificarile (o adresa pe MAGAZIN: comerciantul o pune o data in contul lui). */
export function adresaNotificarilorViva(businessId: string): string {
  return `${adresaAplicatiei()}/api/viva/notificare/${businessId}`;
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

/** Credentialele cu care se vorbeste cu Viva despre O ANUMITA plata: mediul ei, nu neaparat cel de acum. */
function credentialePentru(cfg: VivaConfig, plata: Pick<RandPlata, "mediu">): VivaConfig {
  return { ...cfg, sandbox: plata.mediu === "test" };
}

/**
 * Configurarea se potriveste cu plata? O plata facuta in alt cont Viva (sau in alt mediu) nu se poate intreba cu
 * cheile de acum: Viva ar spune ca n-o cunoaste. Atunci se sare, nu se trag concluzii.
 */
/**
 * Din plata s-au intors TOTI banii (cat stim noi: `rambursat_bani`). O asemenea plata nu mai tine comanda (clientul
 * poate plati din nou), nu mai are ce rambursa si nu mai are ce afla de la Viva.
 */
export function intoarsaToata(plata: Pick<RandPlata, "suma_bani" | "rambursat_bani">): boolean {
  const suma = Number(plata.suma_bani);
  return suma > 0 && (Number(plata.rambursat_bani) || 0) >= suma;
}

export function configPotrivita(cfg: VivaConfig, plata: Pick<RandPlata, "mediu" | "merchant_id">): boolean {
  return !!cfg.client_secret && !!cfg.api_key && !!cfg.client_id
    && cfg.merchant_id === plata.merchant_id && (cfg.sandbox ? "test" : "live") === plata.mediu;
}

async function spune(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "order_code">,
  actiune: string,
  titlu: string,
  mesaj: string,
  detalii: Record<string, unknown> = {},
): Promise<void> {
  const p = await proprietariiMagazinelor(admin, [plata.business_id]);
  await semnaleazaExpedierea(admin, {
    userId: p.get(plata.business_id) ?? null,
    businessId: plata.business_id,
    orderId: plata.order_id,
    orderNumber: plata.order_number,
    tip: "plata",
    titlu,
    mesaj,
    actiune,
    detalii: { plata: plata.id, order_code: plata.order_code, ...detalii },
  });
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”). */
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
 * Inchide randul „creata” al unei porniri care nu mai merge la Viva: moarta inainte de raspunsul lor, oprita de alta
 * pornire a aceleiasi comenzi, ori necitita dupa scriere. Scriere conditionata pe stare: un rand care intre timp a
 * primit raspunsul Viva nu se atinge. Intoarce `true` numai daca randul chiar s-a inchis.
 */
async function inchidePornireaViva(admin: Admin, plata: Pick<RandPlata, "id" | "istoric">, motiv: string): Promise<boolean> {
  const la = new Date().toISOString();
  const { data, error } = await admin
    .from("viva_plati")
    .update({ stare: "eroare", motiv, istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare: "eroare" }) })
    .eq("id", plata.id).eq("stare", "creata")
    .select("id");
  return !error && !!data && data.length > 0;
}

/**
 * Porneste plata Viva a unei comenzi si intoarce adresa paginii Smart Checkout.
 *
 * ⚠ RANDUL SE SCRIE INAINTEA APELULUI („creata”). Codul comenzii Viva se scrie INAINTE ca omul sa primeasca pagina:
 * fara el, plata n-ar mai putea fi intrebata (cronul, intoarcerea, notificarea o cauta dupa el).
 *
 * ⚠ DUBLUL CLIC, INTOARCEREA DIN PAGINA LOR si „Incearca din nou” nu fac o a doua plata: o comanda de plata inca
 * deschisa, pe aceeasi suma si in acelasi cont, se REFOLOSESTE (dupa ce o intrebam la Viva). Dupa un card refuzat
 * comanda Viva ramane deschisa (masurat: `stateId` 0), deci clientul reincearca pe aceeasi pagina.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA NU AJUNG AMANDOUA LA VIVA (08.12.2026, reteta de la ING WebPay). Refolosirea
 * de mai sus e o citire urmata de o scriere: doua cereri sosite deodata (dublul clic pe „Incearca din nou”, doua file)
 * citesc amandoua „nicio plata deschisa” si ar deschide fiecare cate o comanda de plata la Viva. Le desparte BAZA:
 *   1. indexul unic `viva_plati_in_pregatire_idx` ingaduie o singura plata „creata” pe comanda: a doua scriere cade
 *      (23505), iar pornirea ei se opreste cu „se pregateste”;
 *   2. dupa scriere, platile comenzii se RECITESC: una pe care n-o stiam (o pornire care a apucat sa termine intre
 *      citirea si scrierea mea, cat am asteptat eu Viva) are deja pagina ei, deci ma opresc;
 *   3. un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere (altfel indexul
 *      ar tine comanda fara plata pana la cron). Daca nu se lasa inchis, pornirea se opreste.
 */
export async function pornestePlataViva(
  admin: Admin,
  p: { orderId: string; businessId: string; ip: string | null },
): Promise<RezultatPornire> {
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method, customer_name, customer_email, customer_phone")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("viva_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug, business_name, store_name").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: "viva/start", message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (!order) return { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." };
  /* Plafonul DURABIL pe COMANDA, consumat dupa ce stim ca exista (ca la PayU). */
  if (!(await consumaLimita(`pay-start:${order.id}`, 8, 3600)).permis) {
    return { ok: false, status: 429, mesaj: "Ai incercat de prea multe ori sa platesti aceasta comanda. Incearca din nou peste o ora sau scrie magazinului." };
  }
  if (order.payment_method !== "viva") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata prin Viva." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.viva_config ?? null;
  if (!vivaGata(raw)) return { ok: false, status: 400, mesaj: "Plata prin Viva nu este disponibila la acest magazin." };
  const cfg = citesteConfigViva(raw);
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani < SUMA_MINIMA_VIVA_BANI) return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  const mediu = cfg.sandbox ? "test" : "live";

  const { data: existente, error: eE } = await admin
    .from("viva_plati").select("*").eq("order_id", order.id)
    .order("created_at", { ascending: false }).limit(20);
  if (eE) {
    await logError({ action: "viva/start", message: `platile existente nu s-au putut citi: ${eE.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const lista = (existente ?? []) as RandPlata[];
  const confirmare = biz?.slug ? adreseleConfirmarii(biz.slug, order.id).reusita : null;
  /*
   * O plata deja incasata (comanda poate fi inca nemarcata: suma schimbata, baza cazuta) nu se porneste a doua oara.
   *
   * ⚠ AFARA DE CEA DIN CARE S-AU INTORS TOTI BANII (05.12.2026): o plata nelegata de comanda, rambursata de comerciant,
   * nu mai tine comanda, iar clientul trebuie sa poata plati din nou. Inainte, „Incearca din nou” il plimba intre
   * confirmare si pornire, fara pagina de plata. Se judeca dupa ce STIM (`rambursat_bani`, scris de rambursarea din
   * panou si de paza banilor intorsi): pana nu vedem banii intorsi, plata ramane oprita. Intoarsa doar in parte, la fel.
   */
  if (lista.some((x) => x.stare === "platita" && !intoarsaToata(x))) {
    if (confirmare) return { ok: true, adresa: confirmare };
    return { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." };
  }
  if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const deRefolosit = lista.find((x) =>
    (x.stare === "trimisa" || x.stare === "in_curs")
    && x.mediu === mediu && x.merchant_id === cfg.merchant_id && x.suma_bani === sumaBani
    && !!x.adresa_plata && !!x.order_code
    && !!x.valabila_pana && Date.parse(x.valabila_pana) - MARJA_REFOLOSIRE_MS > Date.now());
  if (deRefolosit) {
    const r = await citesteComandaLaViva(credentialePentru(cfg, deRefolosit), deRefolosit.order_code!);
    if (r.fel === "gasita") {
      const a = await aplicaStareaViva(admin, cfg, deRefolosit, r.comanda, "pornire");
      const stare = a.fel === "aplicata" ? a.stare : null;
      if (stare === "trimisa" || stare === "in_curs") return { ok: true, adresa: deRefolosit.adresa_plata! };
      if (stare === "platita") {
        if (confirmare) return { ok: true, adresa: confirmare };
        return { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." };
      }
      /* anulata ori expirata: se porneste alta, mai jos. */
    } else if (r.fel === "necunoscut") {
      /* Viva nu raspunde: mai bine aceeasi pagina decat o a doua plata deschisa. */
      return { ok: true, adresa: deRefolosit.adresa_plata! };
    }
  }

  // ─── O plata noua ─────────────────────────────────────────────────────────
  /*
   * ⚠ RANDURILE „creata” RAMASE DE LA PORNIRI MOARTE se inchid acum (cele tinere au oprit pornirea mai sus). Functia
   * lor a murit inainte de raspunsul Viva, deci clientul n-a primit nicio pagina; lasate asa, indexul unic ar tine
   * comanda fara plata pana le inchide cronul. Scrierea e conditionata de stare: daca randul nu se lasa inchis (baza
   * a cazut, ori pornirea aceea tocmai a terminat), NU mergem mai departe peste el.
   */
  for (const x of lista) {
    if (x.stare === "creata" && !(await inchidePornireaViva(admin, x, MOTIV_PORNIRE_NEINCHEIATA))) {
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
  }
  const id = randomUUID();
  const { data: rand, error: eI } = await admin
    .from("viva_plati")
    .insert({
      id,
      business_id: order.business_id,
      order_id: order.id,
      order_number: order.order_number,
      mediu,
      merchant_id: cfg.merchant_id,
      cod_sursa: cfg.cod_sursa,
      suma_bani: sumaBani,
      moneda: MONEDA_VIVA,
      stare: "creata",
    })
    .select("*")
    .single();
  if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {
    /* Alta pornire a aceleiasi comenzi a scris prima: ea merge la Viva, aceasta se opreste. Nimic de consemnat. */
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }
  if (eI || !rand) {
    await logError({ action: "viva/start", message: `plata nu s-a putut scrie: ${eI?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const plata = rand as RandPlata;

  /*
   * ⚠⚠ RECITIREA DE DUPA SCRIERE (capul functiei, pct. 2). Cat timp randul meu e „creata”, nicio alta pornire a
   * comenzii nu mai poate scrie; ce a scris vreuna INAINTE de mine si n-am vazut la prima citire apare acum. Cele mai
   * noi `lista.length + 1` randuri sunt al meu si cele stiute: orice alt id e o plata pe care n-am judecat-o, deci
   * la Viva nu mai pleaca nimic. Clientul reia, iar pornirea urmatoare o vede si o judeca (o intreaba, o refoloseste).
   */
  const stiute = new Set(lista.map((x) => x.id));
  const { data: acum, error: eR } = await admin
    .from("viva_plati")
    .select("id")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(lista.length + 1);
  if (eR || !acum) {
    await inchidePornireaViva(admin, plata, MOTIV_NERECITITA);
    await logError({ action: "viva/start", message: `platile comenzii nu s-au putut reciti dupa scriere: ${eR?.message ?? "fara raspuns"}`, details: { orderId: order.id, plata: plata.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (acum.some((x) => x.id !== plata.id && !stiute.has(x.id))) {
    await inchidePornireaViva(admin, plata, MOTIV_ALTA_PORNIRE);
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  let corp: Record<string, unknown>;
  try {
    corp = corpulComenziiViva({
      sumaBani,
      numarComanda: order.order_number,
      numeMagazin: biz?.store_name || biz?.business_name || "",
      codSursa: cfg.cod_sursa,
      idPlata: plata.id,
      timpSecunde: TIMP_PLATA_SECUNDE,
      client: { email: order.customer_email, telefon: order.customer_phone, nume: order.customer_name },
    });
  } catch (e) {
    await admin.from("viva_plati").update({ stare: "eroare", motiv: (e as Error).message }).eq("id", plata.id).eq("stare", "creata");
    return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  }

  const r = await creeazaComandaViva(cfg, corp);
  const la = new Date().toISOString();

  if (r.fel === "creata") {
    const adresa = paginaDePlataViva(cfg.sandbox, r.orderCode);
    const { data: scrise, error } = await admin
      .from("viva_plati")
      .update({
        stare: "trimisa",
        stare_viva: "0",
        order_code: r.orderCode,
        adresa_plata: adresa,
        valabila_pana: new Date(Date.now() + TIMP_PLATA_SECUNDE * 1000).toISOString(),
        istoric: [{ la, fel: "creata", order_code: r.orderCode }],
      })
      .eq("id", plata.id).eq("stare", "creata")
      .select("id");
    if (error || !scrise || scrise.length === 0) {
      /*
       * ⚠ LEGATURA CU PLATA SE SCRIE INAINTE SA TRIMITEM OMUL LA PLATA. Fara codul comenzii plata n-ar mai putea fi
       * intrebata. Comanda Viva ramasa deschisa se anuleaza (cel mai bine), ca sa nu poata fi platita pe nevazute.
       */
      await logError({ action: "viva/start", message: `raspunsul Viva nu s-a scris: ${error?.message ?? "randul nu mai era «creata»"}`, details: { orderId: order.id, plata: plata.id, order_code: r.orderCode }, businessId: p.businessId, severity: "critical" });
      await anuleazaComandaViva(cfg, r.orderCode).catch(() => undefined);
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
    await inchideIncercarileInlocuite(admin, cfg, lista);
    return { ok: true, adresa };
  }

  await admin.from("viva_plati").update({
    stare: "eroare",
    motiv: r.mesaj.slice(0, 500),
    istoric: [{ la, fel: r.fel, status: r.status, cod: r.cod }],
  }).eq("id", plata.id).eq("stare", "creata");

  const deConfigurare = r.fel === "refuz" && r.motiv === "credentiale";
  await logError({
    action: "viva/start",
    message: `${r.fel === "refuz" ? `Viva a refuzat plata (${r.motiv})` : "raspuns necunoscut de la Viva"}: ${r.mesaj}`,
    details: { orderId: order.id, plata: plata.id, status: r.status, cod: r.cod, mediu },
    businessId: p.businessId,
    severity: r.fel === "refuz" ? "critical" : "error",
  });
  /*
   * ⚠ Datele de acces respinse (ori un cont care nu primeste lei) se spun COMERCIANTULUI: pana nu le repara, niciun
   * client nu poate plati, iar el n-ar afla decat din vanzarile pierdute. O data la sase ore.
   */
  if (r.fel === "refuz" && (await consumaLimita(`viva-configurare:${p.businessId}`, 1, 6 * 3600)).permis) {
    await spune(admin, plata, "viva/start",
      deConfigurare ? "Viva refuză datele de acces" : "Viva a refuzat pornirea unei plăți",
      deConfigurare
        ? "Un client a vrut să plătească prin Viva, dar Viva nu recunoaște Client ID și Client Secret (Smart Checkout). Verifică în "
          + "Integrări > Viva datele contului și mediul (demo sau real), cu butonul „Verifică legătura”. Până atunci, clienții nu pot plăti prin Viva."
        : `Un client a vrut să plătească prin Viva, dar Viva a refuzat crearea plății: ${r.mesaj} Verifică în contul Viva că plățile în lei (RON) sunt active.`,
      { cod: r.cod, mediu });
  }
  return { ok: false, status: 502, mesaj: NEPORNITA };
}

/**
 * ⚠ O PAGINA INLOCUITA SE INCHIDE LA VIVA. Cand pornim o plata noua desi comanda mai are una deschisa (alta suma, dupa
 * o editare a comenzii, ori prea aproape de expirare ca s-o refolosim), cea veche ar ramane platibila pana la expirare,
 * de exemplu intr-o alta fila: doua plati pentru aceeasi comanda. Se inchide deci (`DELETE`), o singura data
 * (`anulare_ceruta_la`). Fara efect asupra platii noi: o inchidere picata se scrie in jurnal, iar regula banilor ramane
 * plasa (o plata pe pagina veche se semnaleaza, nu se marcheaza).
 */
async function inchideIncercarileInlocuite(admin: Admin, cfg: VivaConfig, vechi: RandPlata[]): Promise<void> {
  for (const x of vechi) {
    if ((x.stare !== "trimisa" && x.stare !== "in_curs") || !x.order_code || x.anulare_ceruta_la) continue;
    if (!x.valabila_pana || Date.parse(x.valabila_pana) <= Date.now() || !configPotrivita(cfg, x)) continue;
    const r = await inchidePlataDeschisaViva(admin, cfg, x, "inlocuita").catch((e: unknown) => ({ ok: false as const, mesaj: String(e), necunoscut: true }));
    if (!r.ok) {
      await logError({ action: "viva/start", message: `pagina veche n-a putut fi inchisa la Viva: ${r.mesaj}`, details: { plata: x.id, order_code: x.order_code }, businessId: x.business_id, severity: "warning" });
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. STAREA PLATII (intoarcerea clientului, notificarea, cronul)
// ═══════════════════════════════════════════════════════════════════════════

export type SursaStare = "notificare" | "intoarcere" | "cron" | "pornire" | "rambursare";

export type RezultatAplicare =
  | { fel: "aplicata"; stare: StarePlataViva; decizie: DecizieBani["fel"] }
  /** Baza n-a raspuns: vestea trebuie primita din nou (ruta raspunde 503). */
  | { fel: "reincearca"; mesaj: string }
  /** Comanda Viva citita nu e plata asta (alt cod): ignorata, spusa in jurnal. */
  | { fel: "straina"; mesaj: string };

/**
 * Aplica starea CITITA DE LA VIVA (niciodata cea dintr-o notificare: Viva nu le semneaza) pe o plata, apoi face ce
 * cere regula despre bani (`hotarasteBaniiViva`).
 *
 * ⚠ RANDUL SE SCRIE INAINTE DE EFECTE, cu doua conditii in `WHERE`: starea si `updated_at` citite (ca la PayU si
 * tbi). Doua cai deodata (intoarcerea clientului si notificarea) nu pot scrie amandoua peste aceeasi citire.
 *
 * ⚠ REGULA DESPRE BANI SE REIA la fiecare citire „platita”, nu doar la prima: daca marcarea comenzii a picat, cronul
 * o reia (`finalizeazaPlataComenzii` e idempotenta). Ce se spune omului se spune insa numai la PRIMA trecere.
 */
export async function aplicaStareaViva(
  admin: Admin,
  cfg: VivaConfig,
  plata: RandPlata,
  comandaViva: ComandaViva,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  if (plata.order_code && comandaViva.orderCode !== plata.order_code) {
    return { fel: "straina", mesaj: `comanda Viva citita (${comandaViva.orderCode}) nu e plata ${plata.order_code}` };
  }
  const noua = stareaDinComandaViva(comandaViva);
  if (noua === null) {
    await logError({ action: `viva/${sursa}`, message: `stare Viva necunoscuta: stateId ${String(comandaViva.stateId)}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
    return { fel: "aplicata", stare: plata.stare as StarePlataViva, decizie: "nimic" };
  }
  const incasare = incasareaViva(comandaViva);
  const refuz = ultimulRefuzViva(comandaViva);
  const brut = `${comandaViva.stateId ?? "?"}${incasare ? `/${incasare.statusId}` : refuz ? "/E" : ""}`;

  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataViva;
    const stare = treceLaViva(anterioara, noua);
    const la = new Date().toISOString();
    const deTinutMinte = stare !== anterioara || brut !== curenta.stare_viva || sursa === "notificare";
    const { data: scrise, error } = await admin
      .from("viva_plati")
      .update({
        stare,
        ...(stare === noua ? { stare_viva: brut } : {}),
        ...(incasare && !curenta.transaction_id ? { transaction_id: incasare.transactionId } : {}),
        ...(sursa === "notificare" ? { ultima_notificare_la: la } : sursa === "cron" ? { interogata_la: la } : {}),
        ...(deTinutMinte ? {
          istoric: istoricCu(curenta.istoric, { la, fel: sursa, stare, viva: brut, ...(refuz && !incasare ? { refuz } : {}) }),
        } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("viva_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    if (stare !== noua || stare !== "platita") return { fel: "aplicata", stare, decizie: "nimic" };
    return await faEfectul(admin, dupa, comandaViva, anterioara !== stare, sursa);
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

const TITLU_SEMNAL: Record<MotivSemnal, (nr: string) => string> = {
  plata_dubla: (nr) => `Comanda ${nr} a fost plătită de două ori prin Viva`,
  comanda_anulata: (nr) => `Plată Viva primită pentru o comandă anulată (${nr})`,
  comanda_stearsa: (nr) => `Plată Viva primită pentru o comandă ștearsă (${nr})`,
  alta_metoda: (nr) => `Plată Viva primită, dar comanda ${nr} are altă metodă de plată`,
  suma_diferita: (nr) => `Suma plătită prin Viva diferă de comanda ${nr}`,
  suma_viva_diferita: (nr) => `Viva raportează altă sumă pentru comanda ${nr}`,
};

function mesajSemnal(motiv: MotivSemnal, nr: string, plata: RandPlata, sumaViva: number | null, codMoneda: string, total: number | null): string {
  const suma = lei(plata.suma_bani);
  const cod = plata.order_code ?? "?";
  switch (motiv) {
    case "plata_dubla":
      return `Viva a încasat ${suma} pentru comanda ${nr}, care era deja plătită printr-o altă plată Viva. Clientul a plătit de două ori. `
        + `Rambursează plata în plus (comanda Viva ${cod}) din pagina comenzii, la „Viva”, sau din contul Viva. Comanda nu a fost modificată.`;
    case "comanda_anulata":
      return `Viva a încasat ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `Rambursează plata (comanda Viva ${cod}) din pagina comenzii sau din contul Viva, ori reactivează comanda și marcheaz-o plătită dacă o trimiți.`;
    case "comanda_stearsa":
      return `Viva a încasat ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. Rambursează plata (comanda Viva ${cod}) din contul Viva.`;
    case "alta_metoda":
      return `Viva a încasat ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește; dacă plata Viva e în plus, rambursează-o (comanda Viva ${cod}).`;
    case "suma_diferita":
      return `Viva a încasat ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită; diferența trebuie lămurită cu clientul.";
    case "suma_viva_diferita":
      return `Viva raportează ${sumaViva === null ? "o sumă necitibilă" : `${formatPriceValue(sumaViva / 100)} (moneda ${codMoneda || "?"})`} `
        + `pentru plata comenzii ${nr}, dar am cerut ${suma}. Comanda nu a fost marcată plătită. Verifică plata (comanda Viva ${cod}) în contul Viva.`;
  }
}

async function faEfectul(admin: Admin, plata: RandPlata, cv: ComandaViva, prima: boolean, sursa: SursaStare): Promise<RezultatAplicare> {
  const stare = plata.stare as StarePlataViva;
  const actiune = `viva/${sursa}`;
  const nr = plata.order_number;
  const incasare = incasareaViva(cv);

  let comanda: Parameters<typeof hotarasteBaniiViva>[0]["comanda"] = null;
  let orderRow: { id: string; business_id: string; total: number | string | null } | null = null;
  if (plata.order_id) {
    const { data: o, error } = await admin
      .from("orders")
      .select("id, business_id, status, payment_status, payment_method, total, viva_order_code")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (o) {
      comanda = { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, viva_order_code: o.viva_order_code };
      orderRow = o;
    }
  }

  /*
   * Ce s-a intors din plata: ce arata Viva ACUM (tranzactiile negative reusite) si ce stiam deja (`rambursat_bani`),
   * care e mai mare. Contestatia pierduta = banii luati inapoi de banca, toti (ca in `verificaRambursarileViva`).
   */
  const contestatie = contestatiaViva(cv);
  const intorsBani = Math.max(
    sumaIntoarsaViva(cv),
    Number(plata.rambursat_bani) || 0,
    contestatie === "pierduta" ? plata.suma_bani : 0,
  );

  const d = hotarasteBaniiViva({
    stare,
    orderCode: plata.order_code ?? "",
    sumaVivaBani: incasare?.sumaBani ?? null,
    codMonedaViva: incasare?.codMoneda ?? "",
    sumaCerutaBani: plata.suma_bani,
    intorsBani,
    contestata: contestatie === "deschisa",
    comanda,
  });

  if (d.fel === "marcheaza_platita" && orderRow && plata.order_code) {
    const r = await finalizeazaPlataComenzii(admin, { id: orderRow.id, businessId: orderRow.business_id }, { viva_order_code: plata.order_code });
    if (r.fel === "esuat") return { fel: "reincearca", mesaj: r.error };
    if (incasare && incasare.numar > 1) {
      await logError({ action: actiune, message: `comanda Viva ${plata.order_code} are ${incasare.numar} plati incasate`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
    }
    return { fel: "aplicata", stare, decizie: d.fel };
  }

  if (d.fel === "semnaleaza" && prima) {
    await spune(admin, plata, actiune, TITLU_SEMNAL[d.motiv](nr),
      mesajSemnal(d.motiv, nr, plata, incasare?.sumaBani ?? null, incasare?.codMoneda ?? "", orderRow ? inBani(orderRow.total) : null),
      { motiv: d.motiv, suma_viva: incasare?.sumaBani ?? null, moneda_viva: incasare?.codMoneda ?? null });
  }
  return { fel: "aplicata", stare, decizie: d.fel };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. BANII CARE S-AU INTORS (anulari, rambursari, contestatii)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursari =
  | { fel: "ok"; rambursat: number; schimbat: boolean }
  | { fel: "reincearca"; mesaj: string }
  | { fel: "sarita"; mesaj: string };

/**
 * Banii intorsi ai unei plati, cititi la Viva (tranzactiile NEGATIVE reusite ale comenzii de plata), si ce urmeaza.
 *
 * ⚠ SE STRIGA NUMAI CAND SUMA INTOARSA CRESTE (`rambursat_bani`), dupa o scriere conditionata: doua cai deodata
 * (notificarea si cronul) n-o pot spune de doua ori, iar o rambursare partiala nu se spune la fiecare rulare.
 *
 * ⚠ BANII INTORSI AI UNEI PLATI DUBLE NU FAC COMANDA „RAMBURSATA”: comanda e incasata de plata din
 * `orders.viva_order_code`.
 *
 * ⚠ CONTESTATIA (M, MA, MI, MS) se spune prin aceeasi regula ca la ceilalti (`baniiSAuIntors`, care tine minte ce a
 * spus); pierduta (ML) inseamna banii luati inapoi de banca: se numara intorsi integral.
 */
export async function verificaRambursarileViva(
  admin: Admin,
  cfg: VivaConfig,
  plata: RandPlata,
  actiune: string,
  citita?: ComandaViva,
): Promise<RezultatRambursari> {
  if (!plata.order_code) return { fel: "sarita", mesaj: "plata n-are codul comenzii Viva" };
  if (!configPotrivita(cfg, plata)) return { fel: "sarita", mesaj: "configurarea Viva s-a schimbat de la plata asta" };
  let cv = citita ?? null;
  if (!cv) {
    const r = await citesteComandaLaViva(credentialePentru(cfg, plata), plata.order_code);
    /* O interogare picata NU inseamna „nu s-a rambursat”: se reia data viitoare. */
    if (r.fel !== "gasita") return { fel: "reincearca", mesaj: "mesaj" in r ? r.mesaj : `comanda Viva ${r.fel}` };
    cv = r.comanda;
  }
  const contestatie = contestatiaViva(cv);
  let intors = sumaIntoarsaViva(cv);
  if (contestatie === "pierduta") intors = Math.max(intors, plata.suma_bani);

  let o: { id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null; total: number | string | null; viva_order_code: string | null } | null = null;
  if (plata.order_id) {
    const { data, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, total, viva_order_code")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { fel: "reincearca", mesaj: error.message };
    o = data;
  }
  const aComenzii = !!o && !!plata.order_code && o.viva_order_code === plata.order_code;

  if (contestatie === "deschisa") {
    if (o && aComenzii) {
      await baniiSAuIntors(admin, o, {
        intors: plata.suma_bani, incasat: plata.suma_bani, moneda: plata.moneda, contestatie: true, referinta: plata.order_code,
      }, { actiune, furnizor: "Viva" });
    } else if ((await consumaLimita(`viva-contestatie:${plata.id}`, 1, 150 * 86_400)).permis) {
      await spune(admin, plata, actiune, `Contestație la o plată Viva a comenzii ${plata.order_number}`,
        `Cumpărătorul a contestat plata de ${lei(plata.suma_bani)} (comanda Viva ${plata.order_code}). Banii sunt reținuți de bancă până se lămurește. `
        + "Răspunde în contul Viva, la termenul cerut acolo.");
    }
  }

  if (intors <= plata.rambursat_bani) return { fel: "ok", rambursat: intors, schimbat: false };

  const vechi = plata.rambursat_bani;
  const { data: revendicat, error: eRev } = await admin.from("viva_plati")
    .update({ rambursat_bani: intors })
    .eq("id", plata.id).eq("rambursat_bani", vechi)
    .select("id");
  if (eRev) return { fel: "reincearca", mesaj: eRev.message };
  if (!revendicat || revendicat.length === 0) return { fel: "ok", rambursat: intors, schimbat: false };
  const daInapoi = async () => {
    await admin.from("viva_plati").update({ rambursat_bani: vechi }).eq("id", plata.id).eq("rambursat_bani", intors);
  };

  if (!o) return { fel: "ok", rambursat: intors, schimbat: true };
  if (!aComenzii) {
    const inPlus = o.payment_status === "paid" || o.payment_status === "refunded";
    await spune(admin, plata, actiune,
      inPlus ? `Plata în plus a comenzii ${plata.order_number} a fost rambursată` : `Plata nelegată de comanda ${plata.order_number} a fost rambursată`,
      `Viva a întors ${lei(intors)} din plata comenzii ${plata.order_number} (comanda Viva ${plata.order_code}). `
      + (inPlus
        ? "Era o plată în plus (comanda e încasată printr-o altă plată), deci starea comenzii nu s-a schimbat."
        : "Plata nu fusese legată de comandă (comanda n-a fost marcată plătită), deci starea comenzii nu s-a schimbat."));
    return { fel: "ok", rambursat: intors, schimbat: true };
  }
  const v = await baniiSAuIntors(admin, o, {
    intors, incasat: plata.suma_bani, moneda: plata.moneda, referinta: plata.order_code,
  }, { actiune, furnizor: "Viva" });
  if (v.fel === "esec") {
    await daInapoi();
    return { fel: "reincearca", mesaj: v.mesaj };
  }
  return { fel: "ok", rambursat: intors, schimbat: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. RAMBURSAREA PORNITA DIN PANOU
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursareDinPanou =
  | { ok: true; sumaBani: number; deja: boolean; mesaj: string }
  | { ok: false; mesaj: string };

/** Cate rambursari a pornit Edinio pe plata asta (fiecare cu cheia ei de idempotenta la Viva). */
function incercariDeRambursare(istoric: Json): number {
  return (Array.isArray(istoric) ? (istoric as Record<string, unknown>[]) : []).filter((x) => x && x.fel === "rambursare_ceruta").length;
}

function mesajRefuzRambursare(cod: string, mesaj: string): string {
  if (cod === "452") {
    return "Viva nu are sold suficient în contul tău pentru rambursare: Viva plătește rambursările din soldul contului. "
      + "Așteaptă decontarea încasărilor (sau alimentează contul Viva) și încearcă din nou. Anularea integrală în aceeași zi cu plata nu cere sold.";
  }
  if (cod === "403") return "Viva refuză: plata e deja anulată sau suma depășește ce a rămas de întors.";
  return `Viva a refuzat rambursarea: ${mesaj}`;
}

/**
 * Trimite banii unei plati Viva inapoi la client: TOT ce n-a fost inca intors.
 *
 * ⚠ INTAI SE INTREABA LA VIVA ce s-a intors deja (tranzactiile negative reusite). Ce ramane se rambureaza; daca nu
 * ramane nimic, nu se trimite nimic. Asa un raspuns pierdut, o rambursare facuta intre timp din contul Viva ori un al
 * doilea clic nu pot trimite banii de doua ori.
 *
 * ⚠ SUB REGISTRU (`cuRegistru`), ca la ceilalti procesatori. Iar fiecare incercare are cheia ei de idempotenta la
 * Viva (`edn-<plata>-<n>`), scrisa in istoric INAINTE de apel: Viva REDA si refuzurile pe aceeasi cheie (masurat),
 * deci dupa un refuz (ex. sold insuficient) a doua incercare trebuie sa plece cu alta cheie.
 *
 * ⚠ Rambursarea Viva e sincrona (masurat: tranzactia `F` vine in raspuns). Starea comenzii se aplica imediat dupa,
 * prin ACEEASI regula ca o rambursare facuta din contul Viva (`verificaRambursarileViva`).
 */
export async function ramburseazaPlataViva(
  admin: Admin,
  cfg: VivaConfig,
  plata: RandPlata,
  aComenzii: boolean,
): Promise<RezultatRambursareDinPanou> {
  if (!plata.order_code || !plata.order_id || !plata.transaction_id) {
    return { ok: false, mesaj: "Plata nu are identificatorii Viva, deci rambursarea se face din contul Viva." };
  }
  if (!configPotrivita(cfg, plata)) {
    return { ok: false, mesaj: "Plata a fost făcută cu alt cont Viva (sau în alt mediu) decât cel configurat acum. Rambursează-o din contul Viva." };
  }
  const cred = credentialePentru(cfg, plata);
  const r0 = await citesteComandaLaViva(cred, plata.order_code);
  if (r0.fel !== "gasita") return { ok: false, mesaj: `Nu am putut afla de la Viva ce s-a întors deja (${"mesaj" in r0 ? r0.mesaj : r0.fel}). Încearcă din nou peste câteva minute.` };
  const intors = sumaIntoarsaViva(r0.comanda);
  const ramas = plata.suma_bani - intors;
  const despreComanda = aComenzii ? "Comanda se marchează rambursată." : "Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.";
  if (ramas <= 0) {
    await verificaRambursarileViva(admin, cfg, plata, "viva/rambursare", r0.comanda);
    return { ok: true, sumaBani: 0, deja: true, mesaj: `Banii acestei plăți au fost deja întorși prin Viva. ${despreComanda}` };
  }

  /* Rezervam numarul incercarii (si deci cheia de idempotenta) INAINTE de apel. */
  const n = incercariDeRambursare(plata.istoric) + 1;
  const cheie = `edn-${plata.id.replace(/-/g, "").slice(0, 12)}-${n}`;
  const la = new Date().toISOString();
  const { data: rezervat, error: eRez } = await admin.from("viva_plati")
    .update({ istoric: istoricCu(plata.istoric, { la, fel: "rambursare_ceruta", n, suma_bani: ramas }) })
    .eq("id", plata.id).eq("updated_at", plata.updated_at)
    .select("*");
  if (eRez || !rezervat || rezervat.length === 0) {
    return { ok: false, mesaj: "Plata s-a schimbat chiar acum (o notificare sau o altă rambursare). Încearcă din nou peste câteva secunde." };
  }
  let curenta = rezervat[0] as RandPlata;

  const r = await cuRegistru(
    admin,
    { businessId: plata.business_id, orderId: plata.order_id, fel: "rambursare", furnizor: "viva", cheie: cheieRambursariiViva(plata.order_id, aComenzii ? null : plata.id) },
    async () => {
      const rod = await ramburseazaTranzactiaViva(cred, plata.transaction_id!, {
        sumaBani: ramas, codSursa: plata.cod_sursa, cheieIdempotenta: cheie, merchantTrns: `Rambursare comanda ${plata.order_number}`,
      });
      if (!rod.ok) {
        const text = rod.fel === "refuz" ? mesajRefuzRambursare(rod.cod, rod.mesaj) : rod.mesaj;
        await admin.from("viva_plati")
          .update({ istoric: istoricCu(curenta.istoric, { la: new Date().toISOString(), fel: rod.fel === "refuz" ? "rambursare_refuzata" : "rambursare_nesigura", n, cod: rod.cod }) })
          .eq("id", curenta.id);
        throw rod.fel === "refuz" ? eroareRefuz(text) : eroareNesigura(text);
      }
      return { referinta: rod.transactionId, detalii: { suma_bani: ramas, cheie, order_code: plata.order_code } as never, valoare: rod };
    },
    verdictFurnizor,
  );
  if (r.fel === "blocat" || r.fel === "eroare") return { ok: false, mesaj: r.mesaj };
  if (r.fel === "deja") return { ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la Viva pentru această plată." };

  const { data: dupa } = await admin.from("viva_plati")
    .update({ istoric: istoricCu(curenta.istoric, { la: new Date().toISOString(), fel: "rambursare", n, suma_bani: ramas, transactionId: r.referinta }) })
    .eq("id", curenta.id).select("*");
  if (dupa && dupa[0]) curenta = dupa[0] as RandPlata;
  /* Sincrona la Viva: starea comenzii se aplica acum, pe regula comuna. O citire picata o lasa cronului. */
  const v = await verificaRambursarileViva(admin, cfg, curenta, "viva/rambursare");
  return {
    ok: true, sumaBani: ramas, deja: false,
    mesaj: `Am întors ${lei(ramas)} prin Viva. `
      + (v.fel === "ok" ? despreComanda : `${aComenzii ? "Comanda se marchează rambursată la următoarea verificare." : despreComanda}`),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. PLATA DESCHISA A UNEI COMENZI ANULATE (cronul)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatInchidere = { ok: true } | { ok: false; mesaj: string; necunoscut: boolean };

/**
 * ⚠ O COMANDA ANULATA NU LASA IN URMA O PAGINA DE PLATA DESCHISA. Comanda Viva se inchide (`DELETE`), O SINGURA
 * DATA (`anulare_ceruta_la`), ca omul sa nu poata plati o marfa care nu mai vine. Acelasi drum inchide si pagina
 * inlocuita de o plata noua (`motiv` = „inlocuita”).
 */
export async function inchidePlataDeschisaViva(
  admin: Admin,
  cfg: VivaConfig,
  plata: RandPlata,
  motiv: "comanda_anulata" | "inlocuita" = "comanda_anulata",
): Promise<RezultatInchidere> {
  if (!plata.order_code) return { ok: false, mesaj: "plata n-are codul comenzii Viva", necunoscut: false };
  if (!configPotrivita(cfg, plata)) return { ok: false, mesaj: "configurarea Viva s-a schimbat de la plata asta", necunoscut: false };
  const la = new Date().toISOString();
  const { data: rezervat } = await admin.from("viva_plati")
    .update({ anulare_ceruta_la: la, istoric: istoricCu(plata.istoric, { la, fel: "anulare", motiv }) })
    .eq("id", plata.id).is("anulare_ceruta_la", null).eq("updated_at", plata.updated_at)
    .select("id");
  if (!rezervat || rezervat.length === 0) return { ok: true };
  const r = await anuleazaComandaViva(credentialePentru(cfg, plata), plata.order_code);
  if (r.ok) return { ok: true };
  return { ok: false, mesaj: r.mesaj, necunoscut: r.fel === "necunoscut" };
}
