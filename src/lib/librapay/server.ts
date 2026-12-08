/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile de
 * aici primesc clientul de SISTEM; se cheama numai din rute si din actiuni care si-au verificat deja omul.
 */

import { randomBytes, randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { liniaAdresei } from "@/lib/orders/adresa";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice } from "@/lib/utils/format";
import { CHEIE_HEX_VALIDA, MONEDA_LIBRAPAY, adresaPlatiiLibrapay, citesteConfigLibrapay, librapayPoateSemna } from "./config";
import {
  ORDIN_LIBRAPAY, adresaIntoarceriiLibrapay, baniDinSumaLibrapay, dateCustomLibrapay, descriereLibrapay, ordinLibrapay,
  sumaLibrapay, timestampLibrapay,
} from "./cerere";
import { paginaFormularului } from "./formular";
import { raspunsDinCampuri, semneazaCererea, textulCampului, verificaRaspunsul, type CampuriRaspunsBrute } from "./semnatura";
import {
  FEREASTRA_PROASPETIMII_MS, felulMesajului, hotarasteBanii, inBani, intorsDupaAnulare, motivPentruClient, toataIntoarsa,
  treceLaLibrapay, type ComandaPentruBani, type FelMesaj, type MesajLibrapay, type MotivNelegare, type StarePlataLibrapay,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["librapay_plati"]["Row"];
type PatchPlata = Database["public"]["Tables"]["librapay_plati"]["Update"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/**
 * Dublul clic: o plata abia pornita, pe aceeasi suma si pe acelasi terminal, al carei formular NU a fost inca dat
 * clientului, se refoloseste in loc sa se faca alta.
 */
const REFOLOSIRE_MS = 60_000;
/**
 * Indexul unic partial din migratia LibraPay (`order_id` unde plata e „creata” si NEDESCHISA, `nedeschisa` mai jos):
 * cel mult o plata pe care pornirea o mai poate da, pe comanda. Numele lui vine in mesajul erorii 23505 si spune ca a
 * cazut aceasta unicitate (alta pornire a aceleiasi comenzi a scris prima), nu cea a `ORDER`-ului.
 */
const INDEX_NEDESCHISA = "librapay_plati_nedeschisa_idx";
/** Cat timp de la pornire se mai poate deschide formularul platii. Dupa, clientul porneste alta plata. */
export const FORMULAR_VALABIL_MS = 20 * 60_000;
/** O hotarare ramasa „in lucru” mai mult de atat e a unui proces mort: o preia urmatorul mesaj ori cronul. */
export const HOTARARE_INTEPENITA_MS = 2 * 60_000;

/* Mesajele de aici le citeste CUMPARATORUL, in vitrina: fara diacritice. */
const NEPREGATITA = "Nu am putut pregati plata. Reincearca peste cateva momente.";
const NEPORNITA = "Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.";
const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
const NEFINALIZATA = "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";
const DUPLICATA = "Aceasta plata a mai fost trimisa o data. Daca ai platit deja, comanda se confirma in cateva minute; altfel poti incerca din nou.";
const LEGATURA_EXPIRATA = "Legatura de plata a expirat. Poti incerca din nou.";
export const NEVERIFICATA = "Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.";

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/**
 * Adresa de notificare (IPN) pe care comerciantul o trece in Internet Banking, la LibraPay. Una singura pentru toata
 * platforma: plata se gaseste dupa `ORDER`, iar mesajul se verifica cu cheia magazinului ei.
 */
export function adresaNotificariiLibrapay(): string {
  return `${adresaAplicatiei()}/api/librapay/notificare`;
}

/** Pagina (a noastra) care trimite formularul semnat la LibraPay. Relativa: ramane pe gazda pe care e clientul. */
export function adresaFormularului(idPlata: string): string {
  return `/api/librapay/formular/${idPlata}`;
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

/**
 * Pagina magazinului pentru un raspuns care NU s-a putut verifica.
 *
 * ⚠ FARA ID-UL COMENZII. Cine nu a dovedit, prin semnatura, ca vine de la LibraPay nu afla de la noi id-ul unei
 * comenzi: cu el, pagina de confirmare arata numele clientului si ce a cumparat. `ORDER`-ul e un numar, deci se poate
 * incerca; id-ul comenzii nu.
 */
export function adresaFaraComanda(slug: string, motiv: string): string {
  return `${adresaAplicatiei()}/${encodeURIComponent(slug)}/confirm?status=esuat&motiv=${encodeURIComponent(motiv)}`;
}

function istoricCu(vechi: Json, intrare: Record<string, Json>): Json[] {
  const lista = Array.isArray(vechi) ? (vechi as Json[]) : [];
  return [...lista, intrare].slice(-ISTORIC_MAXIM);
}

/** Mesajul cu amprenta asta a mai fost tinut minte (pe canalul dat, ori pe oricare)? */
function vazut(istoric: Json, amprenta: string, sursa?: string): boolean {
  if (!Array.isArray(istoric)) return false;
  return (istoric as unknown[]).some((x) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return false;
    const o = x as Record<string, unknown>;
    return o.id === amprenta && (sursa === undefined || o.sursa === sursa);
  });
}

async function proprietarul(admin: Admin, businessId: string): Promise<string | null> {
  const p = await proprietariiMagazinelor(admin, [businessId]);
  return p.get(businessId) ?? null;
}

async function spune(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "ordin">,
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
    detalii: { plata: plata.id, ordin: plata.ordin, ...detalii },
  });
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”), nu „76.95 lei”. */
const lei = (bani: number) => formatPrice(bani / 100);

/** `n` cifre la intamplare, din generatorul criptografic. */
function cifreLaIntamplare(n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) s += String(randomInt(0, 10));
  return s;
}

/** Originea proprie a magazinului (domeniul lui), cand are unul care raspunde. */
function origineaMagazinului(biz: { custom_domain: string | null; custom_domain_healthy: boolean | null } | null): string | null {
  const d = (biz?.custom_domain ?? "").trim().toLowerCase();
  if (!d || biz?.custom_domain_healthy === false) return null;
  if (!/^[a-z0-9.-]+$/.test(d)) return null;
  return `https://${d}`;
}

/**
 * Adresa de intoarcere (`BACKREF`) pe care o poarta platile unui magazin: pe domeniul lui cand are unul care raspunde,
 * altfel pe adresa platformei. Un singur loc, pentru pornirea platii si pentru panou (unde comerciantul o vede, in caz
 * ca banca i-o cere).
 */
export function adresaIntoarceriiMagazinului(biz: { custom_domain: string | null; custom_domain_healthy: boolean | null } | null): string {
  return adresaIntoarceriiLibrapay(origineaMagazinului(biz), adresaAplicatiei());
}

/**
 * O scriere pe randul platii care NU hotaraste nimic despre comanda (clipa unui mesaj, istoricul, un refuz, coloanele
 * de incasare ori de anulare).
 *
 * ⚠ CONDITIONATA DE `updated_at`-ul CITIT. Doua mesaje sosite deodata (intoarcerea clientului si notificarea) nu-si
 * sterg unul altuia istoricul: cine pierde reciteste randul si isi reface scrierea peste cel proaspat. `patch` primeste
 * de fiecare data randul cel mai nou; `null` = nu mai e nimic de scris.
 */
async function noteaza(
  admin: Admin,
  plata: RandPlata,
  patch: (r: RandPlata) => PatchPlata | null,
): Promise<{ ok: true; rand: RandPlata; scris: boolean } | { ok: false; mesaj: string }> {
  let curenta = plata;
  for (let incercare = 0; incercare < 4; incercare++) {
    const p = patch(curenta);
    if (!p) return { ok: true, rand: curenta, scris: false };
    const { data, error } = await admin
      .from("librapay_plati").update(p).eq("id", curenta.id).eq("updated_at", curenta.updated_at).select("*");
    if (error) return { ok: false, mesaj: error.message };
    if (data && data.length > 0) return { ok: true, rand: data[0] as RandPlata, scris: true };
    const { data: proaspata, error: eR } = await admin.from("librapay_plati").select("*").eq("id", curenta.id).maybeSingle();
    if (eR || !proaspata) return { ok: false, mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
    curenta = proaspata as RandPlata;
  }
  return { ok: false, mesaj: "plata s-a schimbat de patru ori in timpul scrierii" };
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. PORNIREA PLATII
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatPornire = { ok: true; adresa: string } | { ok: false; status: number; mesaj: string };

/**
 * O plata NEDESCHISA: „creata”, fara formular dat unui browser, fara intoarcere si fara notificare, deci `ORDER`-ul ei
 * n-a plecat inca la LibraPay. Numai una ca asta se mai poate da clientului (dublul clic), si numai una pe comanda
 * ingaduie indexul `librapay_plati_nedeschisa_idx` (aceleasi patru conditii, in migratie).
 */
function nedeschisa(x: Pick<RandPlata, "stare" | "formular_la" | "intoarcere_la" | "ultima_notificare_la">): boolean {
  return x.stare === "creata" && !x.formular_la && !x.intoarcere_la && !x.ultima_notificare_la;
}

/**
 * Porneste plata LibraPay a unei comenzi si intoarce adresa paginii NOASTRE care trimite formularul semnat.
 *
 * LibraPay nu are un apel de „creeaza plata”: plata incepe cand browserul clientului trimite formularul. Aici se scrie
 * doar randul platii, cu `ORDER`-ul ei; formularul se face la deschiderea paginii (`formularulPlatiiLibrapay`), ca
 * `TIMESTAMP`-ul semnat sa fie al clipei in care pleaca (LibraPay il primeste cel mult o ora).
 *
 * ⚠ UN `ORDER` NOU LA FIECARE INCERCARE: unul repetat e, la LibraPay, o tranzactie duplicata. Dublul clic nu face insa
 * doua plati: una pornita in ultimul minut, pe aceeasi suma si pe acelasi terminal, despre care n-a venit nicio veste
 * si al carei formular nu a fost inca deschis, se refoloseste.
 *
 * ⚠ UN `ORDER` AL CARUI FORMULAR A FOST DAT UNUI BROWSER NU SE MAI DA A DOUA OARA. Formularul se trimite singur la
 * LibraPay, deci `ORDER`-ul acela a plecat (ori pleaca) la ei. Clientul care se intoarce de pe pagina cardului si
 * apasa din nou „plateste” in acelasi minut ar retrimite acelasi `ORDER`: nu stim ce face LibraPay cu el (manualul are
 * codul „tranzactie duplicata”), deci primeste unul nou. Dublul clic adevarat ramane acoperit: cele doua porniri vin
 * inainte ca browserul sa ceara pagina formularului.
 *
 * ⚠ O PLATA APROBATA SI NEINTOARSA OPRESTE ALTA. Comanda poate fi inca nemarcata (suma schimbata, veste tarzie), dar
 * banii clientului sunt blocati: a doua plata i-ar bloca inca o data. Omul merge pe pagina de confirmare.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA NU FAC DOUA `ORDER`-URI (08.12.2026, reteta pornirilor deodata de la ING
 * WebPay, potrivita LibraPay). Refolosirea de mai sus e o citire urmata de o scriere: doua cereri sosite deodata (doua
 * file, dublul clic) citeau amandoua „nimic de refolosit” si scriau fiecare cate o plata, deci doua formulare si doua
 * plati posibile. Le desparte BAZA: indexul unic `librapay_plati_nedeschisa_idx` ingaduie o singura plata nedeschisa pe
 * comanda; a doua scriere cade (23505) si primeste formularul celei scrise prima. Aici nu e niciun apel catre banca
 * intre scriere si raspuns (formularul il trimite browserul), deci plata scrisa prima se poate da pe loc.
 */
export async function pornestePlataLibrapay(
  admin: Admin,
  p: { orderId: string; businessId: string },
): Promise<RezultatPornire> {
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("librapay_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug, business_name, store_name, custom_domain, custom_domain_healthy").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: "librapay/start", message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (!order) return { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." };
  /*
   * Plafonul DURABIL pe COMANDA (nu pe magazin: o cheie pe magazin ar lasa pe oricine sa blocheze plata tuturor
   * cumparatorilor lui), consumat abia dupa ce stim ca comanda exista. Aceeasi cheie ca la ceilalti procesatori.
   */
  if (!(await consumaLimita(`pay-start:${order.id}`, 8, 3600)).permis) {
    return { ok: false, status: 429, mesaj: "Ai incercat de prea multe ori sa platesti aceasta comanda. Incearca din nou peste o ora sau scrie magazinului." };
  }
  if (order.payment_method !== "librapay") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata prin LibraPay." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  }
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.librapay_config ?? null;
  /* `librapayPoateSemna`, nu `librapayGata`: aici se porneste o plata care va fi semnata, deci cheia trebuie sa fie in clar. */
  if (!librapayPoateSemna(raw)) return { ok: false, status: 400, mesaj: "Plata prin LibraPay nu este disponibila la acest magazin." };
  const cfg = citesteConfigLibrapay(raw);
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0) return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  try {
    sumaLibrapay(sumaBani);
  } catch {
    return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  }
  const mediu = cfg.sandbox ? "test" : "live";

  const { data: existente, error: eE } = await admin
    .from("librapay_plati")
    .select("*")
    .eq("order_id", order.id)
    .in("stare", ["autorizata", "creata"])
    .order("created_at", { ascending: false })
    .limit(200);
  if (eE) {
    await logError({ action: "librapay/start", message: `platile existente nu s-au putut citi: ${eE.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const lista = (existente ?? []) as RandPlata[];

  if (lista.some((x) => x.stare === "autorizata" && !toataIntoarsa({ sumaBani: Number(x.suma_bani), intorsBani: x.intors_bani === null ? null : Number(x.intors_bani) }))) {
    if (biz?.slug) return { ok: true, adresa: adreseleConfirmarii(biz.slug, order.id).reusita };
    return { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." };
  }

  const acum = Date.now();
  /* O plata pe care o mai putem da clientului: nedeschisa, pe aceleasi date, pornita in ultimul minut. */
  const deDat = (x: RandPlata) => nedeschisa(x) && x.mediu === mediu && x.terminal === cfg.terminal
    && Number(x.suma_bani) === sumaBani && acum - Date.parse(x.created_at) < REFOLOSIRE_MS;
  const deRefolosit = lista.find(deDat);
  if (deRefolosit) return { ok: true, adresa: adresaFormularului(deRefolosit.id) };

  /*
   * ⚠ O PLATA NEDESCHISA PE CARE N-O MAI DAM (pornita de mai bine de un minut, ori pe alta suma, alt terminal, alt
   * mediu) se inchide ca „expirata” inainte de cea noua: altfel ar tine indexul unic, iar legatura ei, ramasa poate
   * intr-o alta fila, ar mai da un formular (pagina formularului refuza o plata care nu mai e „creata”). Scrierea e
   * conditionata de randul citit (starea, cele trei campuri goale, `updated_at`): un formular deschis ori o veste
   * sosita intre timp il lasa neatins, iar randul iese singur din index. „expirata” e doar o eticheta: o aprobare
   * sosita totusi pe ea o inlocuieste si se judeca dupa regula banilor, ca oricare alta. O scriere picata opreste
   * pornirea.
   */
  for (const x of lista) {
    if (!nedeschisa(x)) continue;
    const { error: eX } = await admin
      .from("librapay_plati")
      .update({ stare: "expirata", istoric: istoricCu(x.istoric, { la: new Date().toISOString(), fel: "inlocuita" }) })
      .eq("id", x.id).eq("stare", "creata").eq("updated_at", x.updated_at)
      .is("formular_la", null).is("intoarcere_la", null).is("ultima_notificare_la", null);
    if (eX) return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const numeMagazin = biz?.store_name || biz?.business_name || "";
  const backref = adresaIntoarceriiMagazinului(biz ?? null);
  let plata: RandPlata | null = null;
  for (let incercare = 0; incercare < 4 && !plata; incercare++) {
    const ordin = ordinLibrapay(order.order_number, cifreLaIntamplare(12));
    const { data, error } = await admin
      .from("librapay_plati")
      .insert({
        business_id: order.business_id,
        order_id: order.id,
        order_number: order.order_number,
        mediu,
        terminal: cfg.terminal,
        ordin,
        descriere: descriereLibrapay(order.order_number, numeMagazin, ordin),
        backref,
        suma_bani: sumaBani,
        moneda: MONEDA_LIBRAPAY,
        stare: "creata",
        istoric: [{ la: new Date().toISOString(), fel: "pornita" }],
      })
      .select("*")
      .single();
    if (data) plata = data as RandPlata;
    else if (error?.code === "23505" && error.message.includes(INDEX_NEDESCHISA)) {
      /*
       * Alta pornire a aceleiasi comenzi a scris prima o plata nedeschisa: clientul o primeste pe aceea (acelasi
       * `ORDER`, ca la dublul clic). Daca nu se mai potriveste (alte date), ori nu se poate citi, pornirea se opreste.
       */
      const { data: aceea, error: eA } = await admin
        .from("librapay_plati")
        .select("*")
        .eq("order_id", order.id).eq("stare", "creata")
        .is("formular_la", null).is("intoarcere_la", null).is("ultima_notificare_la", null)
        .limit(1)
        .maybeSingle();
      if (eA) {
        await logError({ action: "librapay/start", message: `plata scrisa de alta pornire nu s-a putut citi: ${eA.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
        return { ok: false, status: 503, mesaj: NEPREGATITA };
      }
      if (aceea && deDat(aceea as RandPlata)) return { ok: true, adresa: adresaFormularului((aceea as RandPlata).id) };
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
    /* 23505 = `ORDER`-ul exista deja (indexul unic): se trage altul. Orice alta eroare opreste pornirea. */
    else if (!error || error.code !== "23505") {
      await logError({ action: "librapay/start", message: `plata nu s-a putut scrie: ${error?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
  }
  if (!plata) {
    await logError({ action: "librapay/start", message: "patru ORDER-uri la rand existau deja", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  return { ok: true, adresa: adresaFormularului(plata.id) };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. FORMULARUL SEMNAT
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatFormular =
  | { ok: true; html: string }
  /** Formularul nu se (mai) poate face: clientul merge la `catre` (`null` = prima pagina). */
  | { ok: false; catre: string | null };

const obiect = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const textSau = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/**
 * Pagina care trimite formularul semnat al unei plati la LibraPay.
 *
 * ⚠ TOTUL SE VERIFICA DIN NOU, la deschidere: intre pornire si pagina asta comanda a putut fi platita altfel, anulata
 * ori modificata, iar configurarea schimbata. Un formular semnat e o plata pe care clientul o poate face; nu se da
 * pentru o comanda care nu mai asteapta bani, pentru alta suma decat totalul de acum, ori cu alte date decat cele cu
 * care s-a pornit plata.
 *
 * ⚠ `TIMESTAMP` SI `NONCE` SUNT ALE DESCHIDERII, nu ale pornirii: LibraPay respinge o cerere mai veche de o ora.
 * `ORDER`, `DESC` si `BACKREF` sunt ale platii (scrise la pornire) si nu se schimba.
 */
export async function formularulPlatiiLibrapay(admin: Admin, idPlata: string): Promise<RezultatFormular> {
  const { data: rand, error: eP } = await admin.from("librapay_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: "librapay/formular", message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "error" });
    return { ok: false, catre: null };
  }
  const plata = rand as RandPlata;
  if (!plata.order_id) return { ok: false, catre: null };

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug, business_name, store_name").eq("id", plata.business_id).maybeSingle(),
    admin.from("orders")
      .select("id, order_number, total, status, payment_status, payment_method, customer_name, customer_email, customer_phone, shipping_address, billing_company")
      .eq("id", plata.order_id).eq("business_id", plata.business_id).maybeSingle(),
    admin.from("store_settings").select("librapay_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  /* ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar trimite clientul pe o gazda straina. */
  if (eB || !biz?.slug) {
    if (eB) await logError({ action: "librapay/formular", message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { ok: false, catre: null };
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  if (eO || eS) {
    await logError({ action: "librapay/formular", message: `citire picata: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { ok: false, catre: pagini.esuata(NEPREGATITA) };
  }
  if (!order) return { ok: false, catre: null };

  /* Plata asta e deja aprobata (clientul s-a intors cu „inapoi” pe pagina formularului): confirmarea, nu alta plata. */
  if (plata.stare === "autorizata") return { ok: false, catre: pagini.reusita };
  if (order.payment_status === "paid" || order.payment_status === "refunded") return { ok: false, catre: pagini.reusita };
  /* Comanda anulata: pagina de confirmare o spune („Comanda a fost anulata”). */
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, catre: pagini.reusita };
  if (plata.stare !== "creata") return { ok: false, catre: pagini.esuata(NEFINALIZATA) };
  if (!(Date.now() - Date.parse(plata.created_at) <= FORMULAR_VALABIL_MS)) return { ok: false, catre: pagini.esuata(LEGATURA_EXPIRATA) };
  if (order.payment_method !== "librapay") return { ok: false, catre: pagini.esuata(NEFINALIZATA) };
  if (inBani(order.total) !== Number(plata.suma_bani)) {
    return { ok: false, catre: pagini.esuata("Totalul comenzii s-a schimbat. Porneste plata din nou.") };
  }

  const raw = st?.librapay_config ?? null;
  const cfg = citesteConfigLibrapay(raw);
  if (!librapayPoateSemna(raw) || cfg.terminal !== plata.terminal || (cfg.sandbox ? "test" : "live") !== plata.mediu) {
    return { ok: false, catre: pagini.esuata(NEPORNITA) };
  }

  let campuri: [string, string][];
  try {
    const amount = sumaLibrapay(Number(plata.suma_bani));
    const timestamp = timestampLibrapay(new Date());
    const nonce = randomBytes(16).toString("hex");
    const pSign = semneazaCererea({
      amount,
      currency: plata.moneda,
      order: plata.ordin,
      desc: plata.descriere,
      merchName: cfg.merchant_name,
      merchUrl: cfg.merchant_url,
      merchant: cfg.merchant_id,
      terminal: plata.terminal,
      email: cfg.merchant_email,
      trtype: "0",
      timestamp,
      nonce,
      backref: plata.backref,
    }, cfg.merchant_key);
    if (!pSign) throw new Error("cheia de semnare nu e valida");
    const sa = obiect(order.shipping_address) ?? {};
    const firma = obiect(order.billing_company);
    const dateCustom = dateCustomLibrapay({
      numarComanda: order.order_number,
      ordin: plata.ordin,
      sumaBani: Number(plata.suma_bani),
      numeMagazin: biz.store_name || biz.business_name || "",
      emailComerciant: cfg.merchant_email,
      client: { nume: order.customer_name, email: order.customer_email, telefon: order.customer_phone },
      livrare: {
        adresa: textSau(liniaAdresei(sa as { address?: string | null; street?: string | null; street_no?: string | null })),
        oras: textSau(sa.city),
        judet: textSau(sa.county),
        codPostal: textSau(sa.postal_code),
        tara: textSau(sa.country),
      },
      firma: firma && textSau(firma.company_name)
        ? { nume: textSau(firma.company_name), cui: textSau(firma.cui), adresa: textSau(firma.address), oras: textSau(firma.city), judet: textSau(firma.county) }
        : null,
    });
    /* Campurile si ordinea din formularul manualului (capitolul II). */
    campuri = [
      ["AMOUNT", amount],
      ["CURRENCY", plata.moneda],
      ["ORDER", plata.ordin],
      ["DESC", plata.descriere],
      ["TERMINAL", plata.terminal],
      ["TIMESTAMP", timestamp],
      ["NONCE", nonce],
      ["BACKREF", plata.backref],
      ["DATA_CUSTOM", dateCustom],
      ["P_SIGN", pSign],
    ];
  } catch (e) {
    await logError({ action: "librapay/formular", message: `formularul nu s-a putut face: ${(e as Error).message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return { ok: false, catre: pagini.esuata(NEPORNITA) };
  }

  /* Prima deschidere se tine minte (cronul afla din ea ca omul a ajuns la formular). O scriere picata nu opreste plata. */
  const la = new Date().toISOString();
  const notat = await noteaza(admin, plata, (r) => (r.stare === "creata" && !r.formular_la
    ? { formular_la: la, istoric: istoricCu(r.istoric, { la, fel: "formular" }) }
    : null));
  if (!notat.ok) {
    await logError({ action: "librapay/formular", message: `deschiderea formularului nu s-a putut nota: ${notat.mesaj}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
  }

  return {
    ok: true,
    html: paginaFormularului({ actiune: adresaPlatiiLibrapay(plata.mediu === "test"), campuri, inapoi: pagini.esuata(NEFINALIZATA) }),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. MESAJELE LIBRAPAY (intoarcerea clientului si notificarea IPN)
// ═══════════════════════════════════════════════════════════════════════════

export type SursaMesaj = "intoarcere" | "notificare";
type SursaHotarare = SursaMesaj | "cron";

export type RezultatMesaj =
  /** Nu e un raspuns LibraPay: campuri lipsa ori repetate, `ORDER` cu alta forma. */
  | { fel: "nu_e_mesaj"; catre: null }
  /** `ORDER`-ul nu e al niciunei plati de la noi (alt site pe acelasi terminal, o incercare). */
  | { fel: "necunoscuta"; ordin: string; catre: null }
  /** Semnatura nu s-a putut verifica (cheia lipseste ori nu se potriveste). NIMIC nu s-a schimbat. */
  | { fel: "neverificat"; motiv: "cheie" | "forma" | "semnatura"; catre: string | null }
  /** Semnat cu cheia magazinului, dar pentru alt terminal decat al platii: nu e despre plata asta. Ignorat. */
  | { fel: "strain"; catre: string | null }
  /** Baza n-a raspuns (ori marcarea comenzii a picat): mesajul trebuie primit din nou. */
  | { fel: "reincearca"; mesaj: string; catre: string | null }
  /** Mesaj verificat si aplicat. */
  | { fel: "aplicat"; mesaj: FelMesaj; catre: string | null };

function mesajDinCampuri(b: CampuriRaspunsBrute): MesajLibrapay {
  return {
    terminal: textulCampului(b.TERMINAL, 16),
    trtype: textulCampului(b.TRTYPE, 8),
    order: textulCampului(b.ORDER, 32),
    amount: textulCampului(b.AMOUNT, 24),
    currency: textulCampului(b.CURRENCY, 8),
    desc: textulCampului(b.DESC, 120),
    action: textulCampului(b.ACTION, 8),
    rc: textulCampului(b.RC, 8),
    message: textulCampului(b.MESSAGE, 200),
    rrn: textulCampului(b.RRN, 40),
    intRef: textulCampului(b.INT_REF, 64),
    approval: textulCampului(b.APPROVAL, 32),
    timestamp: textulCampului(b.TIMESTAMP, 20),
  };
}

/**
 * ⚠ UN RASPUNS CARE NU SE POATE VERIFICA SE SPUNE, nu se pierde in tacere. Cauza obisnuita e cheia (Merchant Key)
 * gresita ori schimbata; cat ramane asa, NICIO plata LibraPay nu ajunge la comanda. Comerciantul afla o data la
 * sase ore.
 */
async function strigaSemnatura(admin: Admin, plata: RandPlata, actiune: string, motiv: "cheie" | "forma" | "semnatura"): Promise<void> {
  /* Si jurnalul are un plafon: LibraPay repeta o notificare neverificata pana primeste „1”, adica oricat ramane cheia gresita. */
  if ((await consumaLimita(`librapay-semn-jurnal:${plata.business_id}`, 30, 3600)).permis) {
    await logError({
      action: actiune,
      message: `raspuns LibraPay neverificat: ${motiv === "cheie" ? "cheia lipseste din configurare" : motiv === "forma" ? "P_SIGN nu are forma unei semnaturi" : "semnatura nu se potriveste"}`,
      details: { plata: plata.id, ordin: plata.ordin, orderId: plata.order_id },
      businessId: plata.business_id,
      severity: "warning",
    });
  }
  if (!(await consumaLimita(`librapay-cheie:${plata.business_id}`, 1, 6 * 3600)).permis) return;
  await spune(admin, plata, actiune, "Răspunsurile LibraPay nu trec verificarea",
    motiv === "cheie"
      ? "LibraPay a trimis starea unei plăți, dar în Integrări > LibraPay nu mai este salvată o cheie (Merchant Key) cu care să o verificăm. "
        + "Scrie din nou cheia primită de la Libra. Până atunci, nicio plată LibraPay nu ajunge la comandă: verifică plățile în Internet Banking, la LibraPay, încasează-le acolo și marchează comenzile de mână."
      : "LibraPay a trimis starea unei plăți, dar semnătura ei nu se potrivește cu Merchant Key salvată în Integrări > LibraPay. "
        + "Copiază din nou cheia din datele primite de la Libra și verifică mediul ales (test sau real). Până atunci, nicio plată LibraPay nu ajunge la comandă: "
        + "verifică plățile în Internet Banking, la LibraPay, încasează-le acolo și marchează comenzile de mână. Dacă plățile de după s-au confirmat normal, mesajul a fost unul stricat pe drum și nu e nimic de făcut.",
    { motiv });
}

/**
 * Primeste un raspuns LibraPay (aceleasi campuri la intoarcerea clientului si in notificarea IPN), il verifica si il
 * aplica.
 *
 * ═══ CUM SE DOVEDESTE UN MESAJ ═══
 *
 *   1. `ORDER` trebuie sa fie al unei plati de la noi (unic in toata platforma).
 *   2. SEMNATURA: `P_SIGN` = HMAC-SHA1 peste cele 14 campuri, cu cheia magazinului platii. Pana aici nu se scrie nimic.
 *   3. `TERMINAL`-ul semnat trebuie sa fie al platii.
 *
 * ⚠ LIBRAPAY NU ARE UN API LA CARE SA CONFIRMAM VESTEA (ca la PayU ori Viva). Semnatura e singura dovada, deci cheia e
 * singurul secret: de aceea aprobarea marcheaza comanda o singura data si numai proaspata (`hotarasteBanii`).
 *
 * `catre` e pagina la care merge CLIENTUL (o foloseste numai ruta de intoarcere).
 */
export async function primesteMesajulLibrapay(
  admin: Admin,
  campuri: Map<string, Buffer | null>,
  sursa: SursaMesaj,
): Promise<RezultatMesaj> {
  const actiune = `librapay/${sursa}`;
  const primit = raspunsDinCampuri(campuri);
  if (!primit) return { fel: "nu_e_mesaj", catre: null };
  const ordin = textulCampului(primit.brute.ORDER, 32);
  if (!ORDIN_LIBRAPAY.test(ordin)) return { fel: "nu_e_mesaj", catre: null };

  const { data: rand, error: eP } = await admin.from("librapay_plati").select("*").eq("ordin", ordin).maybeSingle();
  if (eP) {
    await logError({ action: actiune, message: `plata nu s-a putut citi: ${eP.message}`, details: { ordin }, severity: "critical" });
    return { fel: "reincearca", mesaj: eP.message, catre: null };
  }
  if (!rand) return { fel: "necunoscuta", ordin, catre: null };
  const plata = rand as RandPlata;

  const [{ data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("store_settings").select("librapay_config").eq("business_id", plata.business_id).maybeSingle(),
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
  ]);
  const slug = !eB && biz?.slug ? biz.slug : null;
  const neclar = slug ? adresaFaraComanda(slug, NEVERIFICATA) : null;
  if (eS) {
    await logError({ action: actiune, message: `configurarea nu s-a putut citi: ${eS.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return { fel: "reincearca", mesaj: eS.message, catre: neclar };
  }

  const cfg = citesteConfigLibrapay(st?.librapay_config);
  const v = verificaRaspunsul(primit.brute, primit.pSign, CHEIE_HEX_VALIDA.test(cfg.merchant_key) ? cfg.merchant_key : "");
  if (!v.ok) {
    await strigaSemnatura(admin, plata, actiune, v.motiv);
    return { fel: "neverificat", motiv: v.motiv, catre: neclar };
  }

  const m = mesajDinCampuri(primit.brute);
  if (m.terminal !== plata.terminal) {
    await logError({
      action: actiune,
      message: "mesaj LibraPay semnat, dar pentru alt terminal decat al platii: ignorat",
      details: { plata: plata.id, ordin, terminal: m.terminal.slice(0, 16) },
      businessId: plata.business_id,
      severity: "critical",
    });
    return { fel: "strain", catre: neclar };
  }
  if (m.desc !== plata.descriere) {
    /* Nu opreste nimic (LibraPay poate scurta ori rescrie descrierea), dar se vede. */
    await logError({ action: actiune, message: "DESC din raspunsul LibraPay difera de cel trimis", details: { plata: plata.id, primit: m.desc.slice(0, 80) }, businessId: plata.business_id, severity: "warning" });
  }

  const pagini = slug && plata.order_id ? adreseleConfirmarii(slug, plata.order_id) : null;
  /* Amprenta mesajului: `P_SIGN` acopera TIMESTAMP si NONCE, deci e alta la fiecare mesaj nou. */
  const amprenta = primit.pSign.trim().toUpperCase().slice(0, 16);
  const fel = felulMesajului(m);
  const ctx: Context = { admin, sursa, actiune, m, amprenta };

  if (fel === "aprobare") {
    const r = await aplicaAprobarea(ctx, plata);
    const catre = pagini ? pagini.reusita : neclar;
    return r.ok ? { fel: "aplicat", mesaj: fel, catre } : { fel: "reincearca", mesaj: r.mesaj, catre };
  }

  const r = await aplicaAlteMesaje(ctx, plata, fel);
  if (!r.ok) {
    await logError({ action: actiune, message: `mesajul LibraPay nu s-a putut scrie: ${r.mesaj}`, details: { plata: plata.id, fel }, businessId: plata.business_id, severity: "critical" });
    return { fel: "reincearca", mesaj: r.mesaj, catre: neclar };
  }
  const aprobata = r.rand.stare === "autorizata";
  let catre: string | null;
  if (!pagini) catre = neclar;
  else if (aprobata) catre = pagini.reusita;
  else if (fel === "refuz") catre = pagini.esuata(motivPentruClient(m.rc));
  else if (fel === "duplicat") catre = pagini.esuata(DUPLICATA);
  else catre = neclar;
  return { fel: "aplicat", mesaj: fel, catre };
}

type Context = { admin: Admin; sursa: SursaMesaj; actiune: string; m: MesajLibrapay; amprenta: string };
type Aplicare = { ok: true; rand: RandPlata } | { ok: false; mesaj: string };

/** Clipa mesajului, pe canalul lui. */
const clipaCanalului = (sursa: SursaMesaj, la: string): PatchPlata => (sursa === "intoarcere" ? { intoarcere_la: la } : { ultima_notificare_la: la });

function intrareIstoric(ctx: Context, la: string, fel: string, altele: Record<string, Json> = {}): Record<string, Json> {
  return {
    la, fel, sursa: ctx.sursa, id: ctx.amprenta,
    ...(ctx.m.trtype ? { trtype: ctx.m.trtype } : {}),
    ...(ctx.m.action ? { action: ctx.m.action } : {}),
    ...(ctx.m.rc ? { rc: ctx.m.rc } : {}),
    ...altele,
  };
}

/**
 * O APROBARE (TRTYPE 0, ACTION 0, RC 00).
 *
 * ⚠⚠ PRIMA APROBARE SE REVENDICA INTR-O SINGURA SCRIERE: starea devine „autorizata” si hotararea „in_lucru” numai
 * daca randul e exact cel citit (`stare` si `updated_at`). Intoarcerea clientului si notificarea, sosite deodata, nu
 * pot castiga amandoua: cea care pierde reciteste, gaseste plata deja aprobata si nu mai hotaraste nimic. Asa regula
 * despre bani ruleaza O DATA pe plata.
 */
async function aplicaAprobarea(ctx: Context, plata: RandPlata): Promise<{ ok: true } | { ok: false; mesaj: string }> {
  const { admin, m, sursa } = ctx;
  /* Suma aprobata se tine minte numai in moneda platii; altfel ramane NULL, iar NULL nu e niciodata „aceeasi suma”. */
  const aprobatBani = m.currency.toUpperCase() === plata.moneda.toUpperCase() ? baniDinSumaLibrapay(m.amount) : null;

  let curenta = plata;
  for (let incercare = 0; incercare < 4; incercare++) {
    if (curenta.stare === "autorizata") return await aprobareRepetata(ctx, curenta);
    const la = new Date().toISOString();
    const { data: scrise, error } = await admin
      .from("librapay_plati")
      .update({
        stare: "autorizata",
        hotarare: "in_lucru",
        hotarare_la: la,
        autorizata_la: la,
        action: m.action || null,
        rc: m.rc || null,
        mesaj: m.message || null,
        rrn: m.rrn || null,
        int_ref: m.intRef || null,
        aprobare: m.approval || null,
        aprobat_bani: aprobatBani,
        timestamp_librapay: m.timestamp || null,
        ...clipaCanalului(sursa, la),
        istoric: istoricCu(curenta.istoric, intrareIstoric(ctx, la, "aprobare", { ...(m.rrn ? { rrn: m.rrn } : {}), suma: m.amount.slice(0, 16) })),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) {
      await logError({ action: ctx.actiune, message: `aprobarea nu s-a putut scrie: ${error.message}`, details: { plata: curenta.id }, businessId: curenta.business_id, severity: "critical" });
      return { ok: false, mesaj: error.message };
    }
    if (scrise && scrise.length > 0) return await executaHotararea(admin, scrise[0] as RandPlata, sursa);
    const { data: proaspata, error: eR } = await admin.from("librapay_plati").select("*").eq("id", curenta.id).maybeSingle();
    if (eR || !proaspata) return { ok: false, mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
    curenta = proaspata as RandPlata;
  }
  return { ok: false, mesaj: "plata s-a schimbat de patru ori in timpul aprobarii" };
}

/**
 * O aprobare pentru o plata DEJA aprobata: celalalt canal (notificarea dupa intoarcere), o repetare a notificarii ori
 * clientul care redeschide adresa de intoarcere.
 *
 * ⚠ NU SE MAI HOTARASTE NIMIC, afara de o hotarare ramasa neincheiata (marcarea picata tehnic, ori un proces mort):
 * aceea se reia, prin aceeasi regula. O plata „marcata” ori „nelegata” nu se mai judeca niciodata singura.
 */
async function aprobareRepetata(ctx: Context, plata: RandPlata): Promise<{ ok: true } | { ok: false; mesaj: string }> {
  const { admin, m, sursa } = ctx;
  const la = new Date().toISOString();
  const altRrn = !!m.rrn && !!plata.rrn && m.rrn !== plata.rrn;
  let nou = false;
  const notat = await noteaza(admin, plata, (r) => {
    nou = !vazut(r.istoric, ctx.amprenta);
    return {
      ...clipaCanalului(sursa, la),
      ...(vazut(r.istoric, ctx.amprenta, sursa) ? {} : {
        istoric: istoricCu(r.istoric, intrareIstoric(ctx, la, altRrn ? "aprobare_alt_rrn" : "aprobare_repetata", m.rrn ? { rrn: m.rrn } : {})),
      }),
    };
  });
  if (!notat.ok) return { ok: false, mesaj: notat.mesaj };
  const curenta = notat.rand;

  /*
   * ⚠ ACEEASI PLATA, ALTA REFERINTA A BANCII. Un `ORDER` are o singura tranzactie; a doua aprobare, cu alt RRN, poate
   * insemna ca banii au fost blocati de doua ori. Nu putem intreba LibraPay, deci o vede omul. O data pe plata.
   */
  if (altRrn && nou && (await consumaLimita(`librapay-rrn:${plata.id}`, 1, 30 * 86_400)).permis) {
    await spune(admin, curenta, ctx.actiune, `LibraPay a aprobat de două ori plata comenzii ${curenta.order_number}`,
      `LibraPay a trimis o a doua aprobare, cu altă referință a băncii (RRN ${m.rrn}, prima: ${plata.rrn}), pentru aceeași plată de ${lei(Number(curenta.suma_bani))} a comenzii ${curenta.order_number}. `
      + `E posibil ca banii să fi fost blocați de două ori pe cardul clientului. Verifică în Internet Banking, la LibraPay (ORDER ${curenta.ordin}): dacă apar două tranzacții, anuleaz-o pe cea în plus.`,
      { rrn: m.rrn, rrn_vechi: plata.rrn });
  }

  const preluata = await preiaHotararea(admin, curenta);
  if (preluata) return await executaHotararea(admin, preluata, sursa);
  return { ok: true };
}

/**
 * Celelalte mesaje: refuz, duplicat, raspuns contradictoriu, incasare, anulare, operatie esuata, tip necunoscut.
 * Niciunul nu marcheaza si nu schimba o comanda.
 */
async function aplicaAlteMesaje(ctx: Context, plata: RandPlata, fel: Exclude<FelMesaj, "aprobare">): Promise<Aplicare> {
  const { admin, m, sursa } = ctx;
  const la = new Date().toISOString();
  /*
   * Mesajul e NOU (nu l-a mai tinut minte nimeni, pe niciun canal)? Se afla din randul peste care scrierea chiar a
   * reusit: doua livrari ale aceluiasi mesaj, sosite deodata, nu pot fi amandoua „prima”.
   */
  let nou = false;
  /* Plata era deja stiuta ca intoarsa TOATA inaintea mesajului asta? Atunci o anulare nu mai aduce nicio veste. */
  let eraIntoarsaToata = false;

  const notat = await noteaza(admin, plata, (r) => {
    const patch: PatchPlata = { ...clipaCanalului(sursa, la) };
    nou = !vazut(r.istoric, ctx.amprenta);
    eraIntoarsaToata = toataIntoarsa({ sumaBani: Number(r.suma_bani), intorsBani: r.intors_bani === null ? null : Number(r.intors_bani) });
    const deTinutMinte = !vazut(r.istoric, ctx.amprenta, sursa);
    const stare = r.stare as StarePlataLibrapay;

    if (fel === "refuz") {
      /* Dupa o aprobare, un refuz nu mai schimba nimic. RC 990 = timpul de plata a expirat, nu un card respins. */
      if (stare !== "autorizata") {
        patch.stare = treceLaLibrapay(stare, m.rc === "990" ? "expirata" : "respinsa");
        patch.action = m.action || null;
        patch.rc = m.rc || null;
        patch.mesaj = m.message || null;
      }
    } else if (fel === "incasare") {
      if (!r.incasata_la) patch.incasata_la = la;
      const suma = baniDinSumaLibrapay(m.amount);
      if (suma !== null && suma > 0) patch.incasat_bani = suma;
    } else if (fel === "anulare_totala" || fel === "anulare_partiala") {
      /* ⚠ SE TINE MINTE IN ORICE STARE: o anulare sosita inaintea aprobarii tot opreste marcarea (`hotarasteBanii`). */
      patch.intors_bani = intorsDupaAnulare({
        sumaBani: Number(r.suma_bani),
        intorsBani: r.intors_bani === null ? null : Number(r.intors_bani),
        totala: fel === "anulare_totala",
      });
      patch.intors_la = la;
    }
    if (deTinutMinte) {
      patch.istoric = istoricCu(r.istoric, intrareIstoric(ctx, la, fel, {
        ...(fel === "incasare" || fel === "anulare_totala" || fel === "anulare_partiala" ? { suma: m.amount.slice(0, 16) } : {}),
        ...(m.message ? { mesaj: m.message.slice(0, 80) } : {}),
      }));
    }
    return patch;
  });
  if (!notat.ok) return notat;
  const curenta = notat.rand;
  const nr = curenta.order_number;
  const suma = lei(Number(curenta.suma_bani));
  const aprobata = curenta.stare === "autorizata";

  /* Ce urmeaza se spune O DATA pe mesaj: o notificare repetata ori o adresa redeschisa nu mai striga. */
  if (!nou) return { ok: true, rand: curenta };

  if (fel === "contradictoriu") {
    await logError({ action: ctx.actiune, message: `raspuns LibraPay contradictoriu (ACTION ${m.action || "gol"}, RC ${m.rc || "gol"}): comanda nu s-a atins`, details: { plata: curenta.id }, businessId: curenta.business_id, severity: "error" });
    if ((await consumaLimita(`librapay-contradictoriu:${curenta.id}`, 1, 24 * 3600)).permis) {
      /* Pe o plata deja aprobata nu mai e nimic de marcat: sfatul „marcheaza de mana” ar trimite omul sa caute o comanda neplatita. */
      await spune(admin, curenta, ctx.actiune, `Răspuns LibraPay neclar pentru comanda ${nr}`,
        `LibraPay a trimis pentru plata de ${suma} a comenzii ${nr}${aprobata ? ", pe care o aprobase deja," : ""} un răspuns care spune și „aprobat”, și „respins” (ACTION ${m.action || "gol"}, RC ${m.rc || "gol"}). `
        + (aprobata
          ? `Comanda nu a fost modificată. Verifică în Internet Banking, la LibraPay (ORDER ${curenta.ordin}), că plata este în continuare aprobată.`
          : `Comanda nu a fost modificată. Verifică plata în Internet Banking, la LibraPay (ORDER ${curenta.ordin}): dacă a fost aprobată, încasează banii acolo și marchează comanda plătită de mână.`),
        { action: m.action, rc: m.rc });
    }
  } else if (fel === "necunoscut") {
    await logError({ action: ctx.actiune, message: `mesaj LibraPay cu TRTYPE necunoscut (${m.trtype.slice(0, 8)}): tinut minte, neaplicat`, details: { plata: curenta.id, action: m.action, rc: m.rc }, businessId: curenta.business_id, severity: "warning" });
  } else if (fel === "incasare" && !aprobata) {
    /* Incasarea unei plati pe care n-am vazut-o aprobata: banii sunt la comerciant, comanda e neplatita la noi. */
    await spune(admin, curenta, ctx.actiune, `LibraPay anunță încasarea unei plăți neconfirmate (${nr})`,
      `LibraPay anunță că plata de ${suma} a comenzii ${nr} a fost încasată, dar confirmarea ei nu a ajuns la Edinio, deci comanda nu a fost marcată plătită. `
      + `Verifică plata în Internet Banking, la LibraPay (ORDER ${curenta.ordin}), și marchează comanda plătită de mână.`);
  } else if (fel === "anulare_partiala" && !aprobata) {
    await spune(admin, curenta, ctx.actiune, `LibraPay anunță o anulare parțială pentru o plată neconfirmată (${nr})`,
      `LibraPay anunță că din plata comenzii ${nr} s-a întors o parte, dar confirmarea plății nu a ajuns la Edinio, deci comanda nu a fost marcată plătită. `
      + `Verifică plata în Internet Banking, la LibraPay (ORDER ${curenta.ordin}).`);
  } else if ((fel === "anulare_totala" || fel === "anulare_partiala") && aprobata && !eraIntoarsaToata) {
    /*
     * ⚠ NUMAI CAND ADUCE O VESTE. „O data pe mesaj” nu ajunge: daca LibraPay isi repeta vestea cu alt TIMESTAMP si alt
     * NONCE (deci cu alta semnatura), fiecare repetare e un mesaj nou. Pe o plata deja stiuta ca intoarsa toata (dintr-o
     * anulare de dinainte ori declarata de comerciant), o alta anulare nu mai schimba nimic: ramane doar in istoric.
     */
    await spuneAnularea(admin, curenta, fel === "anulare_totala", ctx.actiune, m.amount);
  }
  return { ok: true, rand: curenta };
}

/**
 * O anulare (totala ori partiala) anuntata pentru o plata aprobata.
 *
 * ⚠ COMANDA NU SE ATINGE. Mesajele de anulare nu sunt in manualul LibraPay (numerele vin dintr-o biblioteca
 * neoficiala), deci nu muta singure o comanda: comerciantul afla si hotaraste.
 */
async function spuneAnularea(admin: Admin, plata: RandPlata, totala: boolean, actiune: string, sumaMesaj: string): Promise<void> {
  const nr = plata.order_number;
  const suma = lei(Number(plata.suma_bani));
  if (plata.hotarare === "marcata") {
    await spune(admin, plata, actiune,
      totala ? `Plata LibraPay a comenzii ${nr} a fost anulată` : `Din plata LibraPay a comenzii ${nr} s-a întors o parte`,
      totala
        ? `LibraPay anunță anularea plății de ${suma} care a plătit comanda ${nr}. Comanda a rămas plătită în Edinio: dacă banii s-au întors la client, anulează comanda ori marcheaz-o rambursată.`
        : `LibraPay anunță o anulare parțială a plății de ${suma} care a plătit comanda ${nr} (suma din mesaj: ${sumaMesaj.slice(0, 16) || "necunoscută"}). `
          + `Comanda a rămas plătită în Edinio; verifică în Internet Banking, la LibraPay (ORDER ${plata.ordin}), cât s-a întors.`,
      { totala });
    return;
  }
  /* O plata nelegata, anulata toata: vestea buna, dupa alarma de la aprobare. Motivul „bani_intorsi” n-a strigat, deci nici acum. */
  if (plata.hotarare === "nelegata" && totala && plata.motiv !== "bani_intorsi") {
    await spune(admin, plata, actiune, `Plata LibraPay nelegată de comanda ${nr} a fost anulată`,
      `LibraPay anunță anularea plății de ${suma} (ORDER ${plata.ordin}) care nu fusese legată de comanda ${nr}. Banii se întorc la client; nu mai e nimic de făcut pentru plata aceasta.`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. HOTARAREA DESPRE COMANDA
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Preia o hotarare neincheiata: „de_marcat” (marcarea a picat tehnic) ori „in_lucru” ramasa de la un proces mort.
 * Intoarce randul revendicat, sau `null` daca nu e nimic de preluat ori a preluat-o altcineva chiar acum.
 */
async function preiaHotararea(admin: Admin, plata: RandPlata): Promise<RandPlata | null> {
  if (plata.stare !== "autorizata") return null;
  const hotarare = plata.hotarare;
  if (hotarare !== "de_marcat" && hotarare !== "in_lucru") return null;
  /* „in_lucru” proaspat: cineva o hotaraste chiar acum. (Scris pozitiv: o clipa necitibila nu e „proaspata”.) */
  if (hotarare === "in_lucru" && Date.now() - Date.parse(plata.hotarare_la ?? "") <= HOTARARE_INTEPENITA_MS) return null;
  let q = admin.from("librapay_plati")
    .update({ hotarare: "in_lucru", hotarare_la: new Date().toISOString() })
    .eq("id", plata.id).eq("stare", "autorizata").eq("hotarare", hotarare);
  q = plata.hotarare_la ? q.eq("hotarare_la", plata.hotarare_la) : q.is("hotarare_la", null);
  const { data, error } = await q.select("*");
  if (error || !data || data.length === 0) return null;
  return data[0] as RandPlata;
}

const TITLU_NELEGARE: Record<MotivNelegare, (nr: string) => string> = {
  alta_suma: (nr) => `LibraPay a aprobat altă sumă pentru comanda ${nr}`,
  comanda_stearsa: (nr) => `Plată LibraPay primită pentru o comandă ștearsă (${nr})`,
  plata_in_plus: (nr) => `Comanda ${nr} a fost plătită de două ori prin LibraPay`,
  comanda_anulata: (nr) => `Plată LibraPay primită pentru o comandă anulată (${nr})`,
  alta_metoda: (nr) => `Plată LibraPay primită, dar comanda ${nr} are altă metodă de plată`,
  total_schimbat: (nr) => `Suma plătită prin LibraPay diferă de comanda ${nr}`,
  bani_intorsi: (nr) => `Plata LibraPay a comenzii ${nr} are și o anulare`,
  veste_tarzie: (nr) => `Confirmare LibraPay întârziată pentru comanda ${nr}`,
};

/**
 * ═══ PLATILE RAMASE IN PLUS ═══
 *
 * Comanda tocmai a fost platita prin plata `platitoare`. Daca mai are si ALTE plati LibraPay aprobate si nelegate, cu
 * banii neintorsi (aprobate tarziu, cu alt total, cu comanda pe alta metoda...), acelea au devenit plati in plus: banii
 * clientului sunt blocati de doua ori. La aprobarea lor comerciantul a fost trimis sa verifice si, poate, sa marcheze
 * comanda de mana; sfatul acela nu mai e bun, deci i se spune din nou, limpede. O data pe plata ramasa.
 *
 * ⚠ NU OPRESTE SI NU SCHIMBA NIMIC: comanda e deja platita. O citire picata se scrie in jurnal si atat (caseta platii
 * arata oricum plata ca „in plus”, din `librapay_order` al comenzii).
 */
async function spunePlatileRamaseInPlus(admin: Admin, platitoare: RandPlata, actiune: string): Promise<void> {
  if (!platitoare.order_id) return;
  const { data, error } = await admin.from("librapay_plati").select("*")
    .eq("order_id", platitoare.order_id).eq("stare", "autorizata").eq("hotarare", "nelegata");
  if (error) {
    await logError({ action: actiune, message: `platile ramase in plus nu s-au putut citi: ${error.message}`, details: { plata: platitoare.id }, businessId: platitoare.business_id, severity: "warning" });
    return;
  }
  /* Plata platitoare nu e printre ele: tocmai a fost scrisa „marcata”. */
  for (const r of (data ?? []) as RandPlata[]) {
    /* O plata ai carei bani s-au intors toti nu mai e in plus. `null` (o anulare cu suma nestiuta) ramane in plus. */
    if (toataIntoarsa({ sumaBani: Number(r.suma_bani), intorsBani: r.intors_bani === null ? null : Number(r.intors_bani) })) continue;
    if (!(await consumaLimita(`librapay-in-plus:${r.id}`, 1, 30 * 86_400)).permis) continue;
    await spune(admin, r, actiune, TITLU_NELEGARE.plata_in_plus(r.order_number),
      `Comanda ${r.order_number} a fost plătită acum prin altă plată LibraPay (ORDER ${platitoare.ordin}), dar are și plata de ${lei(Number(r.aprobat_bani ?? r.suma_bani))} `
      + `aprobată mai devreme și nelegată de comandă (ORDER ${r.ordin}${r.rrn ? `, RRN ${r.rrn}` : ""}). Clientul a plătit de două ori: `
      + "anulează plata în plus în Internet Banking, la LibraPay, apoi apasă „Am anulat plata la LibraPay” în pagina comenzii.",
      { motiv: "plata_in_plus", platitoare: platitoare.ordin });
  }
}

/** Cat a trecut, in cuvinte: „25 de minute”, „5 ore”, „3 zile”. */
function durata(ms: number): string {
  const minute = Math.max(1, Math.round(ms / 60_000));
  const cu = (n: number, unu: string, multe: string) => (n === 1 ? unu : `${n} ${n % 100 === 0 || n % 100 >= 20 ? "de " : ""}${multe}`);
  if (minute < 120) return cu(minute, "un minut", "minute");
  const ore = Math.round(minute / 60);
  if (ore < 48) return cu(ore, "o oră", "ore");
  return cu(Math.round(ore / 24), "o zi", "zile");
}

/*
 * ⚠ „PASTREZI BANII” SE SPUNE IMPREUNA CU „INCASEAZA-I” (gasit la proba din 06.12.2026). Aprobarea LibraPay e o
 * pre-autorizare: o plata nelegata pe care omul o pastreaza (isi marcheaza comanda de mana) ramane neincasata daca nu
 * i se spune, iar banii se deblocheaza singuri dupa 30 de zile. Aceeasi regula ca in caseta (`INDRUMARE`, `panou.ts`).
 */
function mesajNelegare(motiv: MotivNelegare, plata: RandPlata, total: number | null): string {
  const nr = plata.order_number;
  const suma = lei(Number(plata.suma_bani));
  const unde = `în Internet Banking, la LibraPay (ORDER ${plata.ordin}${plata.rrn ? `, RRN ${plata.rrn}` : ""})`;
  const apasa = "apasă „Am anulat plata la LibraPay” în pagina comenzii";
  const declara = `apoi ${apasa}`;
  switch (motiv) {
    case "alta_suma":
      return `LibraPay a aprobat ${plata.aprobat_bani === null ? "o sumă pe care nu o putem citi" : lei(Number(plata.aprobat_bani))} pentru comanda ${nr}, dar am cerut ${suma}. `
        + `Comanda nu a fost marcată plătită. Verifică plata ${unde}: dacă o păstrezi, încasează banii acolo și marchează comanda plătită de mână; dacă o anulezi, ${apasa}.`;
    case "comanda_stearsa":
      return `LibraPay a aprobat ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. Banii sunt blocați pe cardul clientului: anulează plata ${unde}.`;
    case "plata_in_plus":
      return `LibraPay a aprobat încă ${suma} pentru comanda ${nr}, care era deja plătită. Clientul a plătit de două ori. `
        + `Anulează plata în plus ${unde}, ${declara}. Comanda nu a fost modificată.`;
    case "comanda_anulata":
      return `LibraPay a aprobat ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `Anulează plata ${unde}, ${declara}; sau, dacă trimiți comanda, reactiveaz-o, marcheaz-o plătită de mână și încasează banii în Internet Banking.`;
    case "alta_metoda":
      return `LibraPay a aprobat ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește: dacă rămâne la plata aceasta, încasează banii ${unde} și marchează comanda plătită de mână; dacă e în plus, anuleaz-o acolo, ${declara}.`;
    case "total_schimbat":
      return `LibraPay a aprobat ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită: lămurește diferența cu clientul. "
        + `Dacă păstrezi plata, încasează banii ${unde} și marchează comanda plătită de mână; dacă o anulezi, ${apasa}.`;
    case "bani_intorsi":
      return `LibraPay a aprobat ${suma} pentru comanda ${nr}, dar pentru aceeași plată a venit și o anulare. Comanda nu a fost marcată plătită. `
        + `Verifică plata ${unde}: dacă păstrezi ce a rămas, încasează suma acolo și marchează comanda plătită de mână.`;
    case "veste_tarzie":
      return `Confirmarea LibraPay pentru plata de ${suma} a comenzii ${nr} a ajuns la ${durata(Date.now() - Date.parse(plata.created_at))} de la pornirea plății, `
        + "prea târziu ca să fie aplicată automat: LibraPay nu ne lasă să întrebăm dacă plata a fost anulată între timp. "
        + `Verifică plata ${unde}: dacă e în regulă, încasează banii acolo și marchează comanda plătită de mână; dacă a fost anulată, ${apasa}.`;
  }
}

/**
 * Hotaraste ce se intampla cu COMANDA la o plata aprobata si face ce a hotarat. `plata` e randul abia revendicat
 * (`hotarare = in_lucru`, cu `hotarare_la`-ul nostru).
 *
 * ⚠ FIECARE SCRIERE DE INCHEIERE CERE REVENDICAREA NOASTRA (`hotarare_la`). Un proces ramas in urma (preluat de
 * altul dupa doua minute) nu mai poate scrie peste hotararea celui care l-a preluat.
 *
 * ⚠ DUPA CE S-A SCRIS „marcata” ORI „nelegata”, PLATA NU MAI TRECE NICIODATA PE AICI (`preiaHotararea` ia numai
 * „de_marcat” si „in_lucru” intepenit). Vezi capul lui `stari.ts`: fara un API de intrebat, o plata judecata a doua
 * oara, peste o zi, ar putea marca platita o comanda ai carei bani s-au intors.
 */
async function executaHotararea(admin: Admin, plata: RandPlata, sursa: SursaHotarare): Promise<{ ok: true } | { ok: false; mesaj: string }> {
  const actiune = `librapay/${sursa}`;
  const revendicare = plata.hotarare_la;

  const incheie = async (patch: PatchPlata) => {
    let q = admin.from("librapay_plati").update({ ...patch, hotarare_la: new Date().toISOString() })
      .eq("id", plata.id).eq("hotarare", "in_lucru");
    q = revendicare ? q.eq("hotarare_la", revendicare) : q.is("hotarare_la", null);
    return await q.select("*");
  };
  const lasaDeMarcat = async (mesaj: string): Promise<{ ok: false; mesaj: string }> => {
    const { error } = await incheie({ hotarare: "de_marcat" });
    await logError({
      action: actiune,
      message: `plata LibraPay e aprobata, dar comanda nu s-a putut marca: ${mesaj}${error ? ` (nici starea nu s-a putut scrie: ${error.message})` : ""}. Se reia.`,
      details: { plata: plata.id, ordin: plata.ordin, orderId: plata.order_id },
      businessId: plata.business_id,
      severity: "critical",
    });
    return { ok: false, mesaj };
  };

  let comanda: ComandaPentruBani = null;
  let orderRow: { id: string; business_id: string; total: number | string | null } | null = null;
  if (plata.order_id) {
    const { data: o, error } = await admin
      .from("orders")
      .select("id, business_id, status, payment_status, payment_method, total, librapay_order")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return await lasaDeMarcat(error.message);
    if (o) {
      comanda = { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, librapay_order: o.librapay_order };
      orderRow = o;
    }
  }

  const d = hotarasteBanii({
    ordin: plata.ordin,
    sumaCerutaBani: Number(plata.suma_bani),
    monedaCeruta: plata.moneda,
    sumaAprobataBani: plata.aprobat_bani === null ? null : Number(plata.aprobat_bani),
    /* `aprobat_bani` se scrie numai cand moneda din mesaj e moneda platii (`aplicaAprobarea`). */
    monedaAprobata: plata.moneda,
    intorsBani: plata.intors_bani === null ? null : Number(plata.intors_bani),
    /* Dupa ceasul NOSTRU, de la pornirea platii. */
    varstaMs: Date.now() - Date.parse(plata.created_at),
    comanda,
  });

  let motiv: MotivNelegare | null = null;
  let tacut = false;

  if (d.fel === "marcheaza_platita" && orderRow) {
    const r = await finalizeazaPlataComenzii(admin, { id: orderRow.id, businessId: orderRow.business_id }, { librapay_order: plata.ordin });
    if (r.fel === "esuat") return await lasaDeMarcat(r.error);
    if (r.fel === "deja-platita") {
      /*
       * Intre citirea de mai sus si scriere, comanda a fost platita de altcineva. De plata asta (o reluare dupa un
       * proces mort) ori de alta (a doua fila, alta metoda)? Se citeste cine a marcat-o.
       */
      const { data: o2, error: e2 } = await admin.from("orders").select("librapay_order").eq("id", orderRow.id).maybeSingle();
      if (e2) return await lasaDeMarcat(e2.message);
      if (!o2 || o2.librapay_order !== plata.ordin) motiv = o2 ? "plata_in_plus" : "comanda_stearsa";
    }
  } else if (d.fel === "nelegata") {
    motiv = d.motiv;
    tacut = d.tacut;
  } else if (d.fel === "marcheaza_platita") {
    /* Nu se ajunge aici (fara comanda, regula spune „comanda_stearsa”); daca totusi, nu se marcheaza pe nevazute. */
    motiv = "comanda_stearsa";
  }

  if (motiv === null) {
    const { data: scrise, error } = await incheie({ hotarare: "marcata", motiv: null });
    if (error) {
      /* Comanda E platita; randul platii ramane „in_lucru” si se incheie la reluare („deja platita prin plata asta”). */
      await logError({ action: actiune, message: `comanda e marcata platita, dar hotararea nu s-a putut scrie pe plata: ${error.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
      return { ok: true };
    }
    const dupa = (scrise?.[0] as RandPlata | undefined) ?? null;
    /* O anulare sosita chiar in timpul marcarii n-a avut cui sa-i spuna (plata nu era inca „marcata”): se spune acum. */
    if (dupa && dupa.intors_bani !== 0) {
      await spuneAnularea(admin, dupa, toataIntoarsa({ sumaBani: Number(dupa.suma_bani), intorsBani: dupa.intors_bani === null ? null : Number(dupa.intors_bani) }), actiune, "");
    }
    if (dupa) await spunePlatileRamaseInPlus(admin, dupa, actiune);
    return { ok: true };
  }

  const { data: scrise, error } = await incheie({ hotarare: "nelegata", motiv });
  if (error) {
    await logError({ action: actiune, message: `hotararea „nelegata” (${motiv}) nu s-a putut scrie: ${error.message}. Se reia.`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return { ok: false, mesaj: error.message };
  }
  /* Niciun rand: alt proces a preluat hotararea intre timp. El spune ce e de spus. */
  if (!scrise || scrise.length === 0) return { ok: true };
  if (!tacut) {
    const dupa = scrise[0] as RandPlata;
    await spune(admin, dupa, actiune, TITLU_NELEGARE[motiv](dupa.order_number),
      mesajNelegare(motiv, dupa, orderRow ? inBani(orderRow.total) : null), { motiv });
  }
  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. CRONUL
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Reia hotararile neincheiate: marcarea picata tehnic („de_marcat”) si cele ramase „in_lucru” de la un proces mort.
 * Prin ACEEASI regula: dincolo de fereastra de prospetime, plata devine „nelegata” si comerciantul e anuntat.
 */
export async function reiaHotararileLibrapay(
  admin: Admin,
  p: { limita: number; termen: number },
): Promise<{ ok: true; reluate: number; nereusite: number; sarite: number } | { ok: false; mesaj: string }> {
  const { data, error } = await admin
    .from("librapay_plati")
    .select("*")
    .eq("stare", "autorizata")
    .in("hotarare", ["in_lucru", "de_marcat"])
    .order("hotarare_la", { ascending: true })
    .limit(p.limita);
  if (error) return { ok: false, mesaj: error.message };
  let reluate = 0;
  let nereusite = 0;
  let sarite = 0;
  for (const rand of (data ?? []) as RandPlata[]) {
    if (Date.now() > p.termen) { sarite++; continue; }
    const preluata = await preiaHotararea(admin, rand);
    if (!preluata) continue;
    const r = await executaHotararea(admin, preluata, "cron");
    if (r.ok) reluate++;
    else nereusite++;
  }
  return { ok: true, reluate, nereusite, sarite };
}

/**
 * Platile pornite si ramase fara nicio veste dincolo de fereastra de prospetime devin „expirata”. E doar o eticheta:
 * o aprobare sosita dupa o inlocuieste (si, fiind tarzie, nu marcheaza singura comanda).
 */
export async function expiraPlatileLibrapay(admin: Admin): Promise<{ ok: true; expirate: number } | { ok: false; mesaj: string }> {
  const prag = new Date(Date.now() - FEREASTRA_PROASPETIMII_MS).toISOString();
  const { data, error } = await admin
    .from("librapay_plati")
    .update({ stare: "expirata" })
    .eq("stare", "creata")
    .lt("created_at", prag)
    .select("id");
  if (error) return { ok: false, mesaj: error.message };
  return { ok: true, expirate: (data ?? []).length };
}

/**
 * Dupa cat timp de la aprobare o plata fara notificare inseamna ca notificarile nu ajung. Manualul nu spune in cat timp
 * vin; singura cifra publica (ghidul MerchantPro, despre confirmarea unei incasari) e „aproximativ 20 de minute”.
 */
const FARA_NOTIFICARE_DUPA_MS = 2 * 3600_000;
const FARA_NOTIFICARE_PANA_MS = 48 * 3600_000;

/**
 * ⚠ NOTIFICARILE (IPN) LE PORNESTE COMERCIANTUL, in Internet Banking. Fara ele merge doar intoarcerea clientului: cine
 * plateste si inchide pagina inainte sa se intoarca in magazin ramane cu banii blocati si cu o comanda neplatita, iar
 * noi nu avem pe cine intreba. Cand platile unui magazin se confirma numai prin intoarcere, comerciantul afla (o data
 * pe saptamana) ca adresa de notificare lipseste.
 */
export async function semnaleazaNotificariLipsaLibrapay(admin: Admin): Promise<{ ok: true; semnalate: number } | { ok: false; mesaj: string }> {
  const acum = Date.now();
  const { data, error } = await admin
    .from("librapay_plati")
    .select("id, business_id, order_id, order_number, ordin, autorizata_la")
    .eq("stare", "autorizata")
    .not("intoarcere_la", "is", null)
    .is("ultima_notificare_la", null)
    .lt("autorizata_la", new Date(acum - FARA_NOTIFICARE_DUPA_MS).toISOString())
    .gte("autorizata_la", new Date(acum - FARA_NOTIFICARE_PANA_MS).toISOString())
    .order("autorizata_la", { ascending: false })
    .limit(200);
  if (error) return { ok: false, mesaj: error.message };
  const peMagazin = new Map<string, Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "ordin">>();
  for (const r of data ?? []) if (!peMagazin.has(r.business_id)) peMagazin.set(r.business_id, r);

  let semnalate = 0;
  for (const [businessId, plata] of peMagazin) {
    /* Magazinul a primit notificari in ultima saptamana: adresa e pusa, lipseste doar un mesaj. Nu se striga. */
    const { data: cuNotificare, error: eN } = await admin
      .from("librapay_plati")
      .select("id")
      .eq("business_id", businessId)
      .gte("ultima_notificare_la", new Date(acum - 7 * 86_400_000).toISOString())
      .limit(1);
    if (eN || (cuNotificare ?? []).length > 0) continue;
    if (!(await consumaLimita(`librapay-ipn:${businessId}`, 1, 7 * 86_400)).permis) continue;
    await spune(admin, plata, "librapay-reconciliere", "Notificările LibraPay nu ajung la Edinio",
      `Plata comenzii ${plata.order_number} a fost confirmată doar la întoarcerea clientului în magazin; notificarea LibraPay (IPN) nu a ajuns. `
      + `Fără notificări, plata unui client care închide pagina înainte să se întoarcă nu ajunge la comandă. `
      + `Trece în Internet Banking, la LibraPay > Configurări, adresa de notificare: ${adresaNotificariiLibrapay()} (ori cere-o echipei LibraPay).`);
    semnalate++;
  }
  return { ok: true, semnalate };
}

// ═══════════════════════════════════════════════════════════════════════════
// 6. „AM ANULAT PLATA LA LIBRAPAY” (din panou)
// ═══════════════════════════════════════════════════════════════════════════

/** `schimbat`: declaratia a fost scrisa ACUM (o a doua apasare gaseste plata deja trecuta ca anulata si nu schimba nimic). */
export type RezultatDeclarare = { ok: true; mesaj: string; schimbat: boolean } | { ok: false; mesaj: string };

/**
 * Comerciantul declara ca a anulat, in Internet Banking, o plata aprobata care NU a platit comanda.
 *
 * ⚠ NU MUTA BANI SI NU ATINGE COMANDA. LibraPay nu are un apel de anulare si nici nu stim sigur ca anunta anularile
 * facute in Internet Banking. Fara declaratie, o plata nelegata ar tine comanda blocata pentru totdeauna (clientul n-ar
 * mai putea plati din nou). Declaratia tine minte ca banii s-au intors: plata nu mai cere nimic si nu mai opreste alta.
 *
 * ⚠ NUMAI PENTRU O PLATA NELEGATA. Plata care a platit comanda se desface din comanda (anulare, rambursare), nu de aici.
 */
export async function declaraPlataAnulataLibrapay(admin: Admin, idPlata: string, businessId: string): Promise<RezultatDeclarare> {
  const { data: rand, error } = await admin
    .from("librapay_plati").select("*").eq("id", idPlata).eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false, mesaj: "Plata nu s-a putut citi. Încearcă din nou peste câteva momente." };
  if (!rand) return { ok: false, mesaj: "Plata nu a fost găsită." };
  const poate = (r: RandPlata) => r.stare === "autorizata" && r.hotarare === "nelegata";
  const plata = rand as RandPlata;
  if (!poate(plata)) {
    return {
      ok: false,
      mesaj: plata.stare !== "autorizata"
        ? "Numai o plată aprobată de LibraPay poate fi declarată anulată."
        : plata.hotarare === "marcata"
          ? "Plata aceasta a plătit comanda. Dacă ai întors banii, anulează comanda ori marcheaz-o rambursată."
          : "Plata este încă în curs de verificare. Încearcă din nou peste câteva minute.",
    };
  }
  const intoarsa = (r: RandPlata) => toataIntoarsa({ sumaBani: Number(r.suma_bani), intorsBani: r.intors_bani === null ? null : Number(r.intors_bani) });
  const DEJA: RezultatDeclarare = { ok: true, mesaj: "Plata era deja trecută ca anulată.", schimbat: false };
  if (intoarsa(plata)) return DEJA;
  const la = new Date().toISOString();
  const notat = await noteaza(admin, plata, (r) => (poate(r) && !intoarsa(r)
    ? { intors_bani: Number(r.suma_bani), intors_la: la, declarata_anulata_la: la, istoric: istoricCu(r.istoric, { la, fel: "declarata_anulata" }) }
    : null));
  if (!notat.ok) return { ok: false, mesaj: "Declarația nu s-a putut salva. Încearcă din nou peste câteva momente." };
  if (!notat.scris) {
    /* Randul s-a schimbat intre citire si scriere: ori a ajuns intre timp o anulare (nimic de adaugat), ori nu mai e nelegat. */
    return intoarsa(notat.rand) ? DEJA : { ok: false, mesaj: "Plata s-a schimbat între timp. Reîmprospătează pagina și verifică din nou." };
  }
  return { ok: true, mesaj: `Am notat că plata a fost anulată la LibraPay.${await urmareaDeclararii(admin, plata)}`, schimbat: true };
}

/**
 * Ce urmeaza dupa declarare, spus comerciantului. „Clientul poate plati din nou” e adevarat numai pentru o comanda
 * care inca asteapta bani si pe care n-o mai tine nicio alta plata aprobata; la o plata in plus (comanda platita prin
 * alta plata) nu mai are cine plati, deci nu se adauga nimic. Doar text: o citire picata lasa mesajul scurt.
 */
async function urmareaDeclararii(admin: Admin, plata: RandPlata): Promise<string> {
  if (!plata.order_id) return "";
  const [{ data: o, error: eO }, { data: alte, error: eA }] = await Promise.all([
    admin.from("orders").select("payment_status, status").eq("id", plata.order_id).eq("business_id", plata.business_id).maybeSingle(),
    admin.from("librapay_plati").select("id, suma_bani, intors_bani").eq("order_id", plata.order_id).eq("stare", "autorizata"),
  ]);
  if (eO || eA || !o) return "";
  if (o.payment_status === "paid" || o.payment_status === "refunded" || o.status === "cancelled" || o.status === "refunded") return "";
  const maiTine = (alte ?? []).some((x) => x.id !== plata.id
    && !toataIntoarsa({ sumaBani: Number(x.suma_bani), intorsBani: x.intors_bani === null ? null : Number(x.intors_bani) }));
  return maiTine
    ? " Comanda mai are o plată LibraPay aprobată și neanulată: până o lămurești și pe aceea, clientul nu poate porni altă plată."
    : " Clientul poate plăti din nou comanda.";
}
