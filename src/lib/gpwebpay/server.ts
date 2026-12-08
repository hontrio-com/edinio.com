/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din rute si din actiuni care
 * si-au verificat deja omul.
 */

import { randomUUID, type KeyObject } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { baniiSAuIntors } from "@/lib/plati/banii-s-au-intors";
import { cheieOperatie, cuRegistru, eAtarnata } from "@/lib/operatii/registru";
import { cuReferintaRamasa, eroareNesigura, eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice } from "@/lib/utils/format";
import {
  MONEDA_GP, SESIUNE_PLATA_GP_MS,
  adresaPortiiGp, citesteConfigGpwebpay, gpwebpayGata, gpwebpayPoateSemna, mediulGp, piedicaIntrebariiGp,
  type GpwebpayConfig, type PiedicaIntrebareGp,
} from "./config";
import { SUMA_MAXIMA_GP_BANI, adresaDeIntoarcereBunaGp, campurileFormularuluiGp } from "./cerere";
import {
  RAMBURSARI_MAXIME_GP, intreabaStareaGp, messageIdRambursariiGp, ramburseazaLaGp,
  type ChemareGp, type RaspunsWsGp,
} from "./client";
import {
  BUTON_VERIFICA_GPWEBPAY, BUTON_VERIFICA_LEGATURA_GPWEBPAY, CUM_SE_ELIBEREAZA_GPWEBPAY, CUM_SE_INCASEAZA_GPWEBPAY,
  CUM_SE_INTORC_BANII_GPWEBPAY, ETICHETA_CHEIE_GPE_GPWEBPAY, MOTIV_FARA_INTOARCERE, NUME_GPWEBPAY, PORTAL_GPWEBPAY,
  referintaPlatiiGp,
} from "./cuvinte";
import { paginaFormularuluiGp, paginaFormularuluiIndisponibila } from "./formular";
import { citesteCheiaPublicaGpe, deschideCheiaPrivataGp, semneazaGp } from "./semnatura";
import type { VerdictIntoarcereGp } from "./raspuns";
import {
  SEMNAL_INCASARE_NECONFIRMATA_GP,
  citireaStariiGp, codIntoarcereGp, hotarasteBaniiGp, inBani, intoarsaToata, intorsDin, intorsDupaCitireGp,
  prcodeGpInCuvinte, sensulEroriiLaIntrebareGp, sensulEroriiLaRambursareGp, statusGpInCuvinte, statusIntregGp,
  treceLaGp,
  type CitireGp, type DecizieBaniGp, type InchidereGp, type IntorsGp, type MotivSemnalGp, type StarePlataGp,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["gpwebpay_plati"]["Row"];
type PatchPlata = Database["public"]["Tables"]["gpwebpay_plati"]["Update"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/**
 * Cat mai poate trai pagina bancii peste cele „aproximativ 15 minute” din specificatie (`SESIUNE_PLATA_GP_MS`), de
 * la clipa in care clientul a primit formularul. Specificatia nu da o cifra; o autentificare 3-D Secure inceputa nu e
 * intrerupta. Pana atunci un rand fara bani nu se inchide „dupa timp”.
 */
const MARJA_PAGINA_MS = 15 * 60_000;
/** O plata „creata” mai tanara de atat e probabil inca in zbor (dublul clic): nu se porneste alta. */
const IN_ZBOR_MS = 60_000;
/** Cat asteapta un rand „creata” sa i se ceara formularul: browserul il cere imediat dupa pornire. */
const FORMULAR_VALABIL_MS = 10 * 60_000;
/** O autorizare in curs la banca (3-D Secure) opreste o plata noua cel mult atat de la primirea formularului. */
const IN_CURS_OPRESTE_MS = 60 * 60_000;
/** Cate plati deschise ale aceleiasi comenzi se intreaba la banca inaintea unei plati noi (cele mai noi intai). */
const MAX_INTREBATE_LA_PORNIRE = 4;
/** Cat timp o plata deschisa cu soarta nestiuta opreste o plata noua pe aceeasi comanda. */
const NESTIUTA_OPRESTE_MS = 24 * 3600_000;
/**
 * Cat tine „GPE a semnat ca plata a reusit” (`succes_semnat_la`) cand serviciul web spune altfel: in fereastra asta
 * randul nu se inchide fara bani si pe comanda nu se porneste alta plata (vezi `noteazaIntoarcereaGp`).
 */
const SUCCES_SEMNAT_TINE_MS = 24 * 3600_000;
/** Dupa cat timp de la „reusit” fara niciun ban la serviciul web afla si comerciantul. */
const SUCCES_FARA_BANI_DE_SPUS_MS = 15 * 60_000;

/* Motivele scrise pe plata le citeste comerciantul, in caseta comenzii: cu diacritice. */
const MOTIV_EXPIRATA = "Pagina de plată a expirat fără ca plata să fie făcută.";
const MOTIV_RENUNTATA = "Clientul s-a întors în magazin fără să plătească.";
const MOTIV_RENUNTAT_LA_BANCA = "Clientul a renunțat la plată pe pagina băncii.";
const MOTIV_SESIUNE_BANCA = "Sesiunea de plată a expirat pe pagina băncii.";
const MOTIV_ANULATA_AUTOMAT = "Banca a anulat automat plata, fără ca ea să fie făcută.";
/** Formularul n-a fost cerut (randul a ramas „creata”): il inchid pornirea urmatoare si cronul. */
export const MOTIV_PORNIRE_NEINCHEIATA = "Clientul nu a deschis pagina de plată (pornirea nu s-a încheiat); banca nu a primit plata.";
const MOTIV_ALTA_PORNIRE = "O altă pornire a plății acestei comenzi a fost scrisă în aceeași clipă; pe aceasta clientul nu a primit-o.";
const MOTIV_NERECITITA = "Plata nu a putut fi pregătită (baza de date nu a răspuns); clientul nu a primit pagina de plată.";
const MOTIV_FORMULAR_TARZIU = "Clientul nu a deschis pagina de plată la timp; banca nu a primit plata.";
const MOTIV_COMANDA_SCHIMBATA = "Comanda s-a schimbat după pornirea plății (total, metodă de plată ori stare), deci clientul nu a primit pagina de plată.";
const MOTIV_COMANDA_PLATITA = "Comanda era deja plătită când clientul a deschis pagina de plată, deci banca nu a primit plata aceasta.";
const MOTIV_ALTA_PLATA = "Comanda are deja o plată încasată ori pre-autorizată, deci clientul nu a primit pagina de plată.";
const MOTIV_CONFIG_SCHIMBATA = "Configurarea BCR GP webpay s-a schimbat ori a fost oprită după pornirea plății, deci clientul nu a primit pagina de plată.";
const MOTIV_NESEMNATA = "Formularul plății nu s-a putut semna cu cheia salvată, deci clientul nu a primit pagina de plată.";
/* `MOTIV_FARA_INTOARCERE` sta in `cuvinte.ts` (vezi `inchideFaraIntoarcereGp`): il recunoaste si caseta platii. */
export { MOTIV_FARA_INTOARCERE };
/** Motivul scris pe o plata inchisa `expirata` dupa serviciul web: ce a spus banca, ori de ce am inchis-o noi. */
function motivulExpirarii(cod: string, inchide: InchidereGp): string {
  if (cod === "UNPAID_20") return MOTIV_RENUNTAT_LA_BANCA;
  if (cod === "UNPAID_21") return MOTIV_ANULATA_AUTOMAT;
  return inchide === "intoarcere" ? MOTIV_RENUNTATA : MOTIV_EXPIRATA;
}

/**
 * Indexul unic partial din migratie (`order_id` unde `stare = 'creata'`): o singura plata in pregatire pe comanda.
 * Numele lui vine in mesajul erorii 23505 si spune CARE unicitate a cazut.
 */
const INDEX_IN_PREGATIRE = "gpwebpay_plati_in_pregatire_idx";

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/**
 * `URL` din formular: unde aduce GPE clientul, cu raspunsul semnat. FARA parametri (specificatia: adresele cu
 * parametri pot fi blocate); plata se gaseste dupa id-ul din cale.
 */
export function adresaIntoarceriiGp(idPlata: string): string {
  return `${adresaAplicatiei()}/api/gpwebpay/intoarcere/${idPlata}`;
}

/** Pagina NOASTRA care trimite formularul semnat la poarta GPE. */
export function adresaFormularuluiGp(idPlata: string): string {
  return `${adresaAplicatiei()}/api/gpwebpay/plata/${idPlata}`;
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
 * Adresa de intoarcere se poate trimite in formular? Forma ceruta de GPE (`adresaDeIntoarcereBunaGp`) si https. Numai
 * `next dev` ingaduie http, pe masina proprie: orice build (productie, previzualizare) are NODE_ENV „production”.
 */
export function intoarcereaSePoateTrimite(adresa: string): boolean {
  if (!adresaDeIntoarcereBunaGp(adresa)) return false;
  return adresa.startsWith("https://") || process.env.NODE_ENV === "development";
}

/* Intrarile care nu se imping afara din istoric: dupa ele se numara rambursarile din panou (`numarulRambursariiGp`). */
const deTinutInIstoric = (x: Json): boolean =>
  !!x && typeof x === "object" && !Array.isArray(x) && typeof x.fel === "string" && x.fel.startsWith("rambursare");

/**
 * Istoricul cu o intrare noua, de cel mult `ISTORIC_MAXIM` intrari: cele mai vechi pleaca primele.
 *
 * ⚠ URMA RAMBURSARILOR NU PLEACA NICIODATA. Adresa de intoarcere o poate chema oricine are id-ul platii, cu orice
 * raspuns: fara paza asta, cateva zeci de intoarceri ar impinge afara cererile de rambursare, iar numaratoarea lor ar
 * lua-o de la capat (registrul si GPE ar opri tot o a doua trimitere, dar soarta celei dintai s-ar pierde).
 */
function istoricCu(vechi: Json, intrare: Record<string, Json>): Json[] {
  const lista = [...(Array.isArray(vechi) ? (vechi as Json[]) : []), intrare];
  let deScos = lista.length - ISTORIC_MAXIM;
  if (deScos <= 0) return lista;
  return lista.filter((x, i) => {
    if (deScos > 0 && i < lista.length - 1 && !deTinutInIstoric(x)) {
      deScos--;
      return false;
    }
    return true;
  });
}

/**
 * Adauga o intrare in istoricul platii fara sa calce ce a scris altcineva intre timp: scriere conditionata pe
 * `updated_at`, reluata pe randul proaspat (de cel mult trei ori). Intoarce randul scris, ori `null`. Istoricul e urma
 * pentru om (si pentru rambursarile din panou), nu o regula despre bani: un esec aici nu opreste nimic.
 */
async function adaugaInIstoric(admin: Admin, plata: RandPlata, intrare: Record<string, Json>): Promise<RandPlata | null> {
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const { data, error } = await admin
      .from("gpwebpay_plati")
      .update({ istoric: istoricCu(curenta.istoric, intrare) })
      .eq("id", curenta.id)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (!error && data && data[0]) return data[0] as RandPlata;
    const { data: proaspat } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
    if (!proaspat) return null;
    curenta = proaspat as RandPlata;
  }
  return null;
}

/**
 * Cere ca plata sa fie intrebata la urmatoarea rulare a cronului (`de_intrebat_la`). O foloseste rambursarea pornita
 * din panou al carei rezultat nu se vede inca la serviciul web, ca adevarul sa nu astepte paza de la cateva ore.
 */
async function cereIntrebareCurand(admin: Admin, idPlata: string): Promise<void> {
  await admin.from("gpwebpay_plati").update({ de_intrebat_la: new Date().toISOString() }).eq("id", idPlata);
}

/* ─── Cheile ──────────────────────────────────────────────────────────────── */

export type CheiDeschiseGp =
  | { ok: true; cheiePrivata: KeyObject; cheiePublicaGpe: KeyObject }
  | { ok: false; motiv: string };

/* O configurare citita o data (o cerere, o rulare a cronului) isi deschide cheile o singura data. */
const CHEI_DESCHISE = new WeakMap<GpwebpayConfig, CheiDeschiseGp>();

/**
 * Cheia privata a magazinului (deschisa cu parola ei) si cheia publica a GPE, din configurarea citita cu cheia de
 * serviciu. Nu arunca. ⚠ Motivul nu poarta nimic din cheie ori din parola.
 */
export function cheileDeschiseGp(cfg: GpwebpayConfig): CheiDeschiseGp {
  const tinute = CHEI_DESCHISE.get(cfg);
  if (tinute) return tinute;
  const privata = deschideCheiaPrivataGp(cfg.cheie_privata, cfg.parola_cheii);
  const publica = citesteCheiaPublicaGpe(cfg.cheie_publica_gpe);
  const r: CheiDeschiseGp = !privata.ok
    ? { ok: false, motiv: `cheia privata nu se poate folosi (${privata.motiv})` }
    : !publica.ok
      ? { ok: false, motiv: `cheia publica GPE nu se poate folosi (${publica.motiv})` }
      : { ok: true, cheiePrivata: privata.cheie, cheiePublicaGpe: publica.cheie };
  CHEI_DESCHISE.set(cfg, r);
  return r;
}

/** Cu ce se vorbeste cu GPE despre O ANUMITA plata: contul ei (numar de comerciant, mediu) si cheile de acum. */
function chemareaPentru(plata: Pick<RandPlata, "mediu" | "merchant_number">, chei: Extract<CheiDeschiseGp, { ok: true }>): ChemareGp {
  return {
    sandbox: plata.mediu === "test",
    merchantNumber: plata.merchant_number,
    cheiePrivata: chei.cheiePrivata,
    cheiePublicaGpe: chei.cheiePublicaGpe,
  };
}

/**
 * Configurarea se potriveste cu plata? O plata pornita cu alt numar de comerciant ori in alt mediu nu se poate intreba
 * cu datele de acum; nici cu datele respinse de GPE, nici fara serviciu web, nici fara cheie in clar. Regula insasi sta
 * in `piedicaIntrebariiGp` (`config.ts`): aceeasi o citeste si caseta platii.
 */
export function configPotrivita(cfg: GpwebpayConfig, plata: Pick<RandPlata, "mediu" | "merchant_number">): boolean {
  return piedicaIntrebariiGp(cfg, plata) === null;
}

/* ─── Timpul platii ───────────────────────────────────────────────────────── */

/** Clipa de la care se socoteste viata paginii bancii: primirea formularului (ori scrierea randului). */
function inceputulPaginii(p: Pick<RandPlata, "trimisa_la" | "created_at">): number {
  return Date.parse(p.trimisa_la ?? p.created_at);
}

/** Paginii bancii i-a trecut timpul: nimeni nu mai poate plati pe ea. */
export function sesiuneaAMurit(p: Pick<RandPlata, "trimisa_la" | "created_at">, acum = Date.now()): boolean {
  const inceput = inceputulPaginii(p);
  return Number.isFinite(inceput) && acum > inceput + SESIUNE_PLATA_GP_MS + MARJA_PAGINA_MS;
}

/** GPE a semnat ca plata a reusit de mai putin de o zi (vezi `noteazaIntoarcereaGp`). */
export function succesulSemnatTine(p: Pick<RandPlata, "succes_semnat_la">, acum = Date.now()): boolean {
  return !!p.succes_semnat_la && acum - Date.parse(p.succes_semnat_la) < SUCCES_SEMNAT_TINE_MS;
}

export type SursaStare = "intoarcere" | "cron" | "pornire" | "panou";

/**
 * Cu ce drept inchide citirea asta un rand fara bani (`InchidereGp`, in `stari.ts`):
 *
 *   - GPE a semnat „reusit” de mai putin de o zi: NIMIC nu se inchide (banii pot aparea; iar daca nu apar, e semn ca
 *     citim gresit raspunsul, deci tocmai atunci nu se trag concluzii);
 *   - paginii i-a trecut timpul: se inchide tot ce nu e autorizare in curs;
 *   - clientul s-a intors in magazin: se inchide ce nu mai e in curs la banca;
 *   - altfel pagina e (poate) inca in mainile clientului: nu se inchide.
 */
export function felulInchiderii(
  p: Pick<RandPlata, "trimisa_la" | "created_at" | "succes_semnat_la">,
  sursa: SursaStare,
  acum = Date.now(),
): InchidereGp {
  if (succesulSemnatTine(p, acum)) return "nu";
  if (sesiuneaAMurit(p, acum)) return "timp";
  return sursa === "intoarcere" ? "intoarcere" : "nu";
}

/* ─── Banii intorsi ───────────────────────────────────────────────────────── */

/* `intorsDin` si `intoarsaToata` stau in `stari.ts` (pure): le citeste si caseta platii, pe aceeasi regula. */
export { intoarsaToata, intorsDin };

function intorsInBani(i: IntorsGp, sumaBani: number): number | null {
  return i === "nimic" ? 0 : i === "tot" ? sumaBani : null;
}

/* ─── Vestile ─────────────────────────────────────────────────────────────── */

async function proprietarul(admin: Admin, businessId: string): Promise<string | null> {
  const p = await proprietariiMagazinelor(admin, [businessId]);
  return p.get(businessId) ?? null;
}

type PlataDeSpus = Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "numar">;

async function spune(
  admin: Admin,
  plata: PlataDeSpus,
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
    detalii: { plata: plata.id, numar: plata.numar, ...detalii },
  });
}

/** O veste despre magazin, nelegata de o comanda. */
async function spuneMagazinului(admin: Admin, businessId: string, actiune: string, titlu: string, mesaj: string, detalii: Record<string, unknown>): Promise<void> {
  await semnaleazaExpedierea(admin, {
    userId: await proprietarul(admin, businessId),
    businessId,
    tip: "plata",
    titlu,
    mesaj,
    actiune,
    detalii,
  });
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”, „1.234,50 lei”), nu „76.95 lei”. */
const lei = (bani: number) => formatPrice(bani / 100);

/**
 * Cheile salvate nu se pot folosi (cheia privata nu se deschide cu parola, certificatul GPE nu se citeste). La salvare
 * se verifica, deci aici ajunge numai o configurare stricata. Comerciantul afla o data la sase ore.
 */
async function spuneCheileNeutilizabile(admin: Admin, businessId: string, motiv: string, actiune: string): Promise<void> {
  if (!(await consumaLimita(`gpwebpay-configurare:${businessId}:cheie`, 1, 6 * 3600)).permis) return;
  await logError({ action: actiune, message: `cheile GP webpay salvate nu se pot folosi: ${motiv}`, businessId, severity: "critical" });
  await spuneMagazinului(admin, businessId, actiune,
    `${NUME_GPWEBPAY}: cheile salvate nu se pot folosi`,
    "Cheia privată salvată nu se poate deschide cu parola ei, ori certificatul GP webpay salvat nu se poate citi. "
      + `Până se repară, clienții nu pot plăti prin ${NUME_GPWEBPAY}, iar plățile începute nu se pot verifica. `
      + `Scrie din nou cheia privată, parola ei și certificatul GP webpay în Integrări > ${NUME_GPWEBPAY} și salvează.`,
    { motiv: "cheie" });
}

/**
 * Un raspuns al GPE nu trece verificarea semnaturii cu certificatul salvat. Cauza obisnuita: certificatul celuilalt
 * mediu (`gpe.signing_test` pentru plati reale ori invers) ori unul vechi. Cat ramane asa, nicio plata nu se confirma
 * singura. Comerciantul afla o data la sase ore.
 */
export async function spuneSemnaturaNeverificata(admin: Admin, plata: PlataDeSpus, actiune: string, deUnde: "intoarcere" | "serviciu"): Promise<void> {
  if (!(await consumaLimita(`gpwebpay-semnatura:${plata.business_id}`, 1, 6 * 3600)).permis) return;
  await logError({
    action: actiune,
    message: `raspunsul GP webpay (${deUnde === "serviciu" ? "serviciul web" : "adus de client"}) nu se verifica cu cheia publica GPE salvata`,
    details: { plata: plata.id },
    businessId: plata.business_id,
    severity: "critical",
  });
  await spune(admin, plata, actiune, `Răspunsurile ${NUME_GPWEBPAY} nu trec verificarea semnăturii`,
    `Un răspuns al GP webpay despre plata comenzii ${plata.order_number} nu se verifică cu „${ETICHETA_CHEIE_GPE_GPWEBPAY}” salvat în Integrări > ${NUME_GPWEBPAY}. `
      + "De obicei e pus certificatul celuilalt mediu (gpe.signing_test pentru plăți reale ori invers) ori unul vechi"
      + (deUnde === "intoarcere" ? "; mai rar, răspunsul a fost modificat pe drum de cineva" : "")
      + ". Cât rămâne așa, plățile nu se confirmă singure: caută-le în "
      + `${PORTAL_GPWEBPAY} și marchează comenzile de mână. Pune certificatul potrivit mediului ales și salvează. Dacă plățile de după se confirmă normal, nu mai e nimic de făcut.`,
    { motiv: "semnatura", deUnde });
}

// ═══════════════════════════════════════════════════════════════════════════
// 0. DATELE DE SEMNARE: INTRERUPATORUL SI CE A ARATAT GPE
// ═══════════════════════════════════════════════════════════════════════════

/** De unde a venit refuzul care a oprit platile: incepe vestea catre comerciant. */
type LoculRefuzului = "intrebare" | "verificare" | "rambursare";

async function spuneCaPlatileSuntOprite(
  admin: Admin,
  p: { businessId: string; raspuns: string; actiune: string; deUnde: LoculRefuzului; plata?: PlataDeSpus | null },
): Promise<void> {
  const nr = p.plata?.order_number;
  const cuCe = "GP webpay a respins semnătura ori numărul de comerciant din configurare";
  const intamplare = p.deUnde === "intrebare"
    ? `Am vrut să aflăm de la GP webpay starea plății${nr ? ` comenzii ${nr}` : ""}, dar ${cuCe}.`
    : p.deUnde === "rambursare"
      ? `Am vrut să trimitem la GP webpay rambursarea plății${nr ? ` comenzii ${nr}` : ""}, dar ${cuCe}. Rambursarea NU a plecat.`
      : `La verificarea legăturii, ${cuCe}.`;
  const titlu = `${NUME_GPWEBPAY}: plățile sunt oprite până scrii din nou cheile`;
  const mesaj = `${intamplare} ${p.raspuns} `
    + `Ca să nu trimitem clienții pe o pagină de eroare a băncii, am oprit plățile prin ${NUME_GPWEBPAY} și verificarea plăților începute. `
    + `Verifică numărul de comerciant și mediul (test ori real), apoi scrie din nou cheia privată și parola ei în Integrări > ${NUME_GPWEBPAY} și salvează: `
    + `totul repornește după salvare. Dacă ai făcut de curând altă cheie în ${PORTAL_GPWEBPAY}, pune-o pe cea nouă.`;
  const detalii = { motiv: "chei_refuzate", deUnde: p.deUnde };
  if (p.plata) {
    await spune(admin, p.plata, p.actiune, titlu, mesaj, detalii);
    return;
  }
  await spuneMagazinului(admin, p.businessId, p.actiune, titlu, mesaj, detalii);
}

/** Ce a scris baza dupa un refuz al cheilor. `scris: false` = baza nu a putut nota nimic. */
export type UrmaRefuzuluiGp = { scris: boolean; opritAcum: boolean };

/**
 * ═══ INTRERUPATORUL: GPE A RESPINS, SEMNAT, SEMNATURA NOASTRA (31) ORI NUMARUL DE COMERCIANT (11) ═══
 *
 * De aici incolo nimic nu se mai semneaza cu datele astea, pana le scrie comerciantul din nou. Regula: `config.ts`.
 *
 * 1. ⚠ `cfg` SE MARCHEAZA PE LOC (cand refuzul e al versiunii lui), inaintea oricarei scrieri: cine il mai are in mana
 *    (bucla de la pornire, cronul) nu mai trece de `configPotrivita`, chiar daca baza nu raspunde.
 * 2. Refuzul se noteaza in baza (`gpwebpay_noteaza_refuz`) numai pe ACELASI numar de comerciant si pe ACEEASI versiune
 *    a datelor cu care s-a semnat cererea respinsa (`versiune`). Un refuz sosit tarziu, pentru date inlocuite intre
 *    timp, nu opreste datele noi.
 *
 * ⚠⚠ INTRERUPATORUL IL PUNE NUMAI UN RASPUNS LA O CERERE A SERVERULUI (serviciul web: intrebare, rambursare,
 * verificarea legaturii), NICIODATA UNUL ADUS DE CLIENT. Clientul poate schimba un camp al formularului (suma) inainte
 * sa-l trimita: GPE raspunde semnat „semnatura gresita” (31), chiar pentru plata noastra. Daca asa ceva ar opri
 * platile, orice client ar putea opri platile unui magazin (vezi `inchideNepornitaGp`).
 * 3. Comerciantul afla O DATA: numai chemarea care a pus intrerupatorul ii scrie. Daca baza nu poate nota, i se scrie
 *    oricum (cel mult o data la sase ore).
 */
export async function noteazaCheileRefuzateGp(
  admin: Admin,
  cfg: GpwebpayConfig,
  p: { businessId: string; versiune: string; raspuns: string; actiune: string; deUnde: LoculRefuzului; plata?: PlataDeSpus | null },
): Promise<UrmaRefuzuluiGp> {
  const raspuns = p.raspuns.slice(0, 300);
  if ((cfg.versiune_chei || "") === (p.versiune || "")) {
    cfg.chei_refuzate_la = new Date().toISOString();
    cfg.chei_refuzate_mesaj = raspuns;
    cfg.legatura_verificata = false;
  }
  const { data, error } = await admin.rpc("gpwebpay_noteaza_refuz", {
    p_business_id: p.businessId, p_merchant_number: cfg.merchant_number, p_versiune: p.versiune || "", p_mesaj: raspuns,
  });
  const scris = !error && typeof data === "boolean";
  if (!scris) {
    await logError({
      action: p.actiune,
      message: `refuzul cheilor GP webpay nu s-a putut nota, deci intrerupatorul NU e pus: ${error?.message ?? "raspuns fara forma asteptata"}`,
      details: { mediu: mediulGp(cfg) },
      businessId: p.businessId,
      severity: "critical",
    });
    if (!(await consumaLimita(`gpwebpay-configurare:${p.businessId}:chei`, 1, 6 * 3600)).permis) return { scris: false, opritAcum: false };
  } else if (data !== true) {
    /* L-a pus altcineva cu o clipa inainte (si i-a scris comerciantului), ori datele au fost intre timp inlocuite. */
    return { scris: true, opritAcum: false };
  }
  await logError({
    action: p.actiune,
    message: `GP webpay a respins datele de semnare (${p.deUnde}); platile sunt oprite pana la o salvare noua`,
    details: { mediu: mediulGp(cfg) },
    businessId: p.businessId,
    severity: "critical",
  });
  await spuneCaPlatileSuntOprite(admin, { businessId: p.businessId, raspuns, actiune: p.actiune, deUnde: p.deUnde, plata: p.plata });
  return { scris, opritAcum: scris };
}

/**
 * CE A ARATAT GPE despre datele salvate (`gpwebpay_noteaza_primire`): `verificata` = a primit semnatura noastra;
 * `serviciuWeb` = „da” (a raspuns semnat la o intrebare), „nu” (PRCODE 25) ori „” (nu atinge). Scrie numai pe aceeasi
 * versiune si numai daca schimba ceva; marcheaza si `cfg` pe loc, ca o bucla sa nu cheme baza la fiecare plata. Nu
 * arunca si nu opreste nimic.
 */
export async function noteazaCeAAratatGpe(
  admin: Admin,
  cfg: GpwebpayConfig,
  p: { businessId: string; versiune: string; serviciuWeb: "" | "da" | "nu"; verificata: boolean; actiune: string },
): Promise<void> {
  const aceeasi = (cfg.versiune_chei || "") === (p.versiune || "");
  if (aceeasi && (!p.verificata || cfg.legatura_verificata) && (!p.serviciuWeb || cfg.serviciu_web === p.serviciuWeb)) return;
  const { error } = await admin.rpc("gpwebpay_noteaza_primire", {
    p_business_id: p.businessId, p_merchant_number: cfg.merchant_number, p_versiune: p.versiune || "",
    p_serviciu_web: p.serviciuWeb, p_verificata: p.verificata,
  });
  if (error) {
    await logError({
      action: p.actiune,
      message: `ce a aratat GP webpay despre datele salvate nu s-a putut nota: ${error.message}`,
      details: { mediu: mediulGp(cfg) },
      businessId: p.businessId,
      severity: "error",
    });
    return;
  }
  if (aceeasi && !cfg.chei_refuzate_la) {
    if (p.verificata) cfg.legatura_verificata = true;
    if (p.serviciuWeb) cfg.serviciu_web = p.serviciuWeb;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. PORNIREA PLATII
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatPornire = { ok: true; adresa: string } | { ok: false; status: number; mesaj: string };

/* Mesajele de aici le citeste CUMPARATORUL, in vitrina: fara diacritice. */
const NEPREGATITA = "Nu am putut pregati plata. Reincearca peste cateva momente.";
const NEPORNITA = "Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.";
const DEJA_FACUTA = "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului.";
const NEVERIFICATA = "Nu am putut verifica o plata inceputa mai devreme pentru aceasta comanda. Reincearca peste cateva minute.";
const IN_VERIFICARE = "O plata pentru aceasta comanda este in curs de verificare la banca. Finalizeaz-o in fereastra bancii sau reincearca peste cateva minute.";
const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
/** GPE a semnat „reusit”, iar banii nu se vad la serviciul web: clientul NU e lasat sa plateasca a doua oara. */
const REUSITA_IN_VERIFICARE = "Banca a anuntat ca plata acestei comenzi a reusit si o verificam acum. Nu plati din nou: daca in cateva minute comanda nu apare platita, scrie magazinului.";
const PAGINA_EXPIRATA = "Pagina de plata a expirat. Porneste plata din nou.";
const COMANDA_SCHIMBATA = "Comanda s-a schimbat intre timp. Porneste plata din nou.";

/**
 * Porneste plata BCR GP webpay a unei comenzi: scrie randul platii si intoarce adresa paginii NOASTRE care trimite
 * formularul semnat (`adresaFormularuluiGp`). La GPE nu pleaca nimic de aici: plata incepe cand browserul clientului
 * trimite formularul.
 *
 * ⚠ UN NUMAR NOU LA FIECARE INCERCARE (`numar`, din sirul bazei): GPE respinge un `ORDERNUMBER` folosit deja (PRCODE
 * 14), deci o pagina de plata a bancii nu se poate redeschide. Dublul clic nu face doua plati: o plata „creata” din
 * ultimul minut (formularul inca necerut) opreste pornirea a doua.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA LE DESPARTE BAZA, nu ceasul (ca la eGenius):
 *   1. indexul unic `gpwebpay_plati_in_pregatire_idx` ingaduie o singura plata „creata” pe comanda;
 *   2. dupa scriere, platile comenzii se RECITESC: una pe care n-o stiam ma opreste;
 *   3. un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere.
 *
 * ⚠⚠ O PLATA NOUA NU SE PORNESTE CAT SOARTA UNEIA MAI VECHI E NESTIUTA. Inaintea unei plati noi se intreaba serviciul
 * web despre FIECARE plata inca deschisa a comenzii: platita ori pre-autorizata = clientul merge la confirmare; o
 * autorizare in curs = asteapta; fara raspuns = nu se porneste alta (cel mult o zi). O plata „trimisa” (clientul are
 * ori a avut pagina bancii, fara sa fi inceput plata) nu opreste: o a doua plata facuta totusi pe doua pagini ajunge la
 * comerciant ca „plata dubla”.
 *
 * ⚠⚠ NICI CAT GPE A SEMNAT „REUSIT” SI BANII NU SE VAD (`succes_semnat_la`, cel mult o zi).
 */
export async function pornestePlataGp(
  admin: Admin,
  p: { orderId: string; businessId: string },
): Promise<RezultatPornire> {
  const ACTIUNE = "gpwebpay/start";
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("gpwebpay_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: ACTIUNE, message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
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
  if (order.payment_method !== "gpwebpay") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata cu cardul prin BCR." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  }
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.gpwebpay_config ?? null;
  if (!gpwebpayGata(raw)) return { ok: false, status: 400, mesaj: "Plata cu cardul prin BCR nu este disponibila la acest magazin." };
  if (!gpwebpayPoateSemna(raw)) {
    /* Serverul citeste cu cheia de serviciu, deci cheia trebuia sa vina decriptata. Textul cifrat nu semneaza nimic. */
    await logError({ action: ACTIUNE, message: "cheia privata GP webpay a ajuns nedecriptata la server; plata nu se porneste", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  const cfg = citesteConfigGpwebpay(raw);
  const chei = cheileDeschiseGp(cfg);
  if (!chei.ok) {
    await spuneCheileNeutilizabile(admin, p.businessId, chei.motiv, ACTIUNE);
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0 || sumaBani > SUMA_MAXIMA_GP_BANI) {
    return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  }
  const mediu = mediulGp(cfg);

  const { data: existente, error: eE } = await admin
    .from("gpwebpay_plati")
    .select("*")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (eE) {
    await logError({ action: ACTIUNE, message: `platile existente nu s-au putut citi: ${eE.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const lista = (existente ?? []) as RandPlata[];
  /*
   * O plata deja facuta ori pre-autorizata (comanda poate fi inca nemarcata) nu se mai porneste o data: clientul merge
   * pe pagina de confirmare. ⚠ AFARA DE CEA DIN CARE S-AU INTORS TOTI BANII: aceea nu mai tine comanda.
   */
  const confirmare = biz?.slug ? adreseleConfirmarii(biz.slug, order.id).reusita : null;
  const laConfirmare = (): RezultatPornire => (confirmare ? { ok: true, adresa: confirmare } : { ok: false, status: 409, mesaj: DEJA_FACUTA });
  if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();
  if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  /*
   * Platile de judecat inaintea uneia noi: cele inca deschise (formularul dat) si, pe langa ele, cele INCHISE fara bani
   * despre care GPE a semnat „reusit” in ultima zi. Nici peste ele nu se porneste alta plata.
   */
  const deschisa = (x: RandPlata) => x.stare === "trimisa" || x.stare === "in_curs";
  const deJudecat = lista.filter((x) => !!x.trimisa_la
    && (deschisa(x) || ((x.stare === "expirata" || x.stare === "respinsa") && succesulSemnatTine(x))));
  const deIntrebat = deJudecat.filter((x) => configPotrivita(cfg, x)).slice(0, MAX_INTREBATE_LA_PORNIRE);
  /* ⚠ „Reusit” semnat, fara bani vazuti, pe o plata pe care nu o putem intreba acum: nu se porneste alta peste ea. */
  if (deJudecat.some((x) => succesulSemnatTine(x) && !deIntrebat.includes(x))) {
    return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
  }
  for (const x of deIntrebat) {
    const varsta = Date.now() - inceputulPaginii(x);
    const r = await intreabaSiAplicaGp(admin, cfg, x, "pornire");
    if (r.fel === "refuz" && r.deChei) {
      /* ⚠⚠ DUPA UN REFUZ AL CHEILOR NU SE MAI SEMNEAZA NIMIC: nici celelalte intrebari, nici un formular nou. */
      return { ok: false, status: 502, mesaj: NEPORNITA };
    }
    if (r.fel !== "aplicata") {
      /* Nu stim ce s-a intamplat cu plata asta (GPE n-a raspuns, raspuns neinteles, baza). */
      if (succesulSemnatTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
      if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };
      continue;
    }
    if (r.stare === "preautorizata") return laConfirmare();
    if (r.stare === "platita") {
      if (r.intors !== "tot") return laConfirmare();
      continue;
    }
    /* Fara bani la banca. Cat tine „reusit”-ul semnat, nicio plata noua. */
    if (succesulSemnatTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
    /* O autorizare in curs (3-D Secure in alta fereastra): o plata noua acum ar putea fi a doua. */
    if (r.stare === "in_curs" && varsta < IN_CURS_OPRESTE_MS) return { ok: false, status: 409, mesaj: IN_VERIFICARE };
    /* Trimisa (pagina neinceputa), respinsa ori neterminata: nu opreste o plata noua. */
  }

  // ─── O plata noua ─────────────────────────────────────────────────────────
  /*
   * ⚠ ADRESA DE INTOARCERE SE JUDECA INAINTE DE A SCRIE CEVA. Una gresita e o problema a PLATFORMEI
   * (`NEXT_PUBLIC_APP_URL`), nu a comenzii: opreste toate platile GP webpay pana e reparata.
   */
  const id = randomUUID();
  if (!intoarcereaSePoateTrimite(adresaIntoarceriiGp(id))) {
    await logError({ action: ACTIUNE, message: "adresa de intoarcere a platformei nu e buna de trimis la GP webpay (NEXT_PUBLIC_APP_URL): nicio plata nu poate porni", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  /*
   * ⚠ RANDURILE „creata” RAMASE DE LA PORNIRI MOARTE se inchid acum (cele tinere au oprit pornirea mai sus): formularul
   * lor n-a fost cerut, deci GPE nu stie de ele. Scrierea e conditionata de stare: daca randul nu se lasa inchis (baza
   * a cazut, ori formularul lui tocmai a fost cerut), NU mergem mai departe peste el.
   */
  for (const x of lista) {
    if (x.stare === "creata" && !(await inchidePlataDeschisaGp(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA))) {
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
  }
  const { data: scrisa, error: eI } = await admin
    .from("gpwebpay_plati")
    .insert({
      id,
      business_id: order.business_id,
      order_id: order.id,
      order_number: order.order_number,
      mediu,
      merchant_number: cfg.merchant_number,
      suma_bani: sumaBani,
      moneda: MONEDA_GP,
      stare: "creata",
      istoric: [{ la: new Date().toISOString(), fel: "pornita" }],
    })
    .select("*")
    .single();
  if (!scrisa) {
    if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {
      /* Alta pornire a aceleiasi comenzi a scris prima: ea merge mai departe, aceasta se opreste. */
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
    await logError({ action: ACTIUNE, message: `plata nu s-a putut scrie: ${eI?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const plata = scrisa as RandPlata;

  /*
   * ⚠⚠ RECITIREA DE DUPA SCRIERE. Cat timp randul meu e „creata”, nicio alta pornire a comenzii nu mai poate scrie; ce
   * a scris vreuna INAINTE de mine si n-am vazut la prima citire apare acum. Orice alt id decat al meu si cele stiute e
   * o plata pe care n-am judecat-o: clientul reia, iar pornirea urmatoare o vede si o judeca.
   */
  const stiute = new Set(lista.map((x) => x.id));
  const { data: acum, error: eR } = await admin
    .from("gpwebpay_plati")
    .select("id")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(lista.length + 1);
  if (eR || !acum) {
    await inchidePlataDeschisaGp(admin, plata, "eroare", MOTIV_NERECITITA);
    await logError({ action: ACTIUNE, message: `platile comenzii nu s-au putut reciti dupa scriere: ${eR?.message ?? "fara raspuns"}`, details: { orderId: order.id, plata: id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (acum.some((x) => x.id !== id && !stiute.has(x.id))) {
    await inchidePlataDeschisaGp(admin, plata, "eroare", MOTIV_ALTA_PORNIRE);
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }
  return { ok: true, adresa: adresaFormularuluiGp(plata.id) };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. FORMULARUL SEMNAT
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatFormular =
  | { ok: true; html: string }
  /** Formularul nu se (mai) da: clientul merge la `catre` (`null` = prima pagina). */
  | { ok: false; catre: string | null }
  /**
   * Baza n-a raspuns inainte sa stim unde e magazinul: o pagina cu „incearca din nou” spre ACEEASI adresa (raspuns 503).
   * Nimic nu s-a scris, deci redeschiderea e aceeasi plata. Fara ea, omul care tocmai a dat comanda ajungea pe prima
   * pagina a platformei.
   */
  | { ok: false; indisponibila: string };

/**
 * Pagina care trimite formularul semnat al unei plati la GPE (`order.do`).
 *
 * ⚠ SE DA O SINGURA DATA. Randul se REVENDICA in baza („creata” -> „trimisa”, conditionat de stare): o a doua
 * deschidere (reincarcarea, „inapoi” de pe pagina bancii, o a doua fila) ajunge la ruta de intoarcere, care intreaba
 * banca. Acelasi numar trimis a doua oara ar fi respins de GPE (PRCODE 14), deci formularul nu are ce cauta acolo.
 *
 * ⚠ TOTUL SE VERIFICA DIN NOU, la deschidere: intre pornire si pagina asta comanda a putut fi platita altfel, anulata
 * ori modificata, iar configurarea schimbata. Un formular semnat e o plata pe care clientul o poate face; nu se da
 * pentru o comanda care nu mai asteapta bani, pentru alta suma decat totalul de acum, ori cu alt cont decat cel cu
 * care s-a pornit plata. Un formular refuzat inchide randul (`eroare`), cu motivul pentru comerciant.
 *
 * ⚠ SEMNATURA SE FACE INAINTEA REVENDICARII: semnarea nu are urmari, iar un rand revendicat si nesemnat ar fi o plata
 * „trimisa” pe care clientul n-a primit-o. `versiune_chei` intra pe rand odata cu revendicarea: e versiunea cu care
 * s-a semnat formularul, singura pe care o poate opri un refuz al semnaturii adus de client.
 */
export async function formularulPlatiiGp(admin: Admin, idPlata: string): Promise<RezultatFormular> {
  const ACTIUNE = "gpwebpay/formular";
  const indisponibila = (): RezultatFormular => ({ ok: false, indisponibila: paginaFormularuluiIndisponibila(adresaFormularuluiGp(idPlata)) });
  const { data: rand, error: eP } = await admin.from("gpwebpay_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP) {
    await logError({ action: ACTIUNE, message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "error" });
    return indisponibila();
  }
  if (!rand) return { ok: false, catre: null };
  const plata = rand as RandPlata;
  /* Formularul s-a dat deja (ori plata s-a inchis): ruta de intoarcere intreaba banca si duce omul unde trebuie. */
  if (plata.stare !== "creata") return { ok: false, catre: adresaIntoarceriiGp(plata.id) };
  const inchide = (motiv: string) => inchidePlataDeschisaGp(admin, plata, "eroare", motiv);
  if (!plata.order_id) {
    await inchide(MOTIV_COMANDA_SCHIMBATA);
    return { ok: false, catre: null };
  }

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }, { data: altele, error: eA }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    admin.from("orders")
      .select("id, total, status, payment_status, payment_method")
      .eq("id", plata.order_id).eq("business_id", plata.business_id).maybeSingle(),
    admin.from("store_settings").select("gpwebpay_config").eq("business_id", plata.business_id).maybeSingle(),
    admin.from("gpwebpay_plati").select("id, stare, intors_bani, suma_bani")
      .eq("order_id", plata.order_id).in("stare", ["platita", "preautorizata"]).limit(20),
  ]);
  if (eB) {
    /* Randul ramane „creata”: redeschiderea il reia (ori il inchide pornirea urmatoare ori cronul). */
    await logError({ action: ACTIUNE, message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return indisponibila();
  }
  /* ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar trimite clientul pe o gazda straina. */
  if (!biz?.slug) return { ok: false, catre: null };
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  if (eO || eS || eA) {
    /* Randul ramane „creata”: il inchide pornirea urmatoare ori cronul. */
    await logError({ action: ACTIUNE, message: `citire picata: ${(eO ?? eS ?? eA)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { ok: false, catre: pagini.esuata(NEPREGATITA) };
  }
  if (!order) {
    await inchide(MOTIV_COMANDA_SCHIMBATA);
    return { ok: false, catre: null };
  }
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    await inchide(MOTIV_COMANDA_PLATITA);
    return { ok: false, catre: pagini.reusita };
  }
  /* Comanda anulata: pagina de confirmare o spune. */
  if (order.status === "cancelled" || order.status === "refunded") {
    await inchide(MOTIV_COMANDA_SCHIMBATA);
    return { ok: false, catre: pagini.reusita };
  }
  if (!(Date.now() - Date.parse(plata.created_at) <= FORMULAR_VALABIL_MS)) {
    await inchide(MOTIV_FORMULAR_TARZIU);
    return { ok: false, catre: pagini.esuata(PAGINA_EXPIRATA) };
  }
  if (order.payment_method !== "gpwebpay" || inBani(order.total) !== Number(plata.suma_bani)) {
    await inchide(MOTIV_COMANDA_SCHIMBATA);
    return { ok: false, catre: pagini.esuata(COMANDA_SCHIMBATA) };
  }
  const tineComanda = (altele ?? []).some((x) => x.id !== plata.id
    && (x.stare === "preautorizata" || (x.stare === "platita" && intorsDin(x as Pick<RandPlata, "intors_bani" | "suma_bani">) !== "tot")));
  if (tineComanda) {
    await inchide(MOTIV_ALTA_PLATA);
    return { ok: false, catre: pagini.reusita };
  }

  const raw = st?.gpwebpay_config ?? null;
  const cfg = citesteConfigGpwebpay(raw);
  if (!gpwebpayPoateSemna(raw) || cfg.merchant_number !== plata.merchant_number || mediulGp(cfg) !== plata.mediu) {
    await inchide(MOTIV_CONFIG_SCHIMBATA);
    return { ok: false, catre: pagini.esuata(NEPORNITA) };
  }
  const chei = cheileDeschiseGp(cfg);
  if (!chei.ok) {
    await spuneCheileNeutilizabile(admin, plata.business_id, chei.motiv, ACTIUNE);
    await inchide(MOTIV_NESEMNATA);
    return { ok: false, catre: pagini.esuata(NEPORNITA) };
  }
  const intoarcere = adresaIntoarceriiGp(plata.id);
  const f = intoarcereaSePoateTrimite(intoarcere)
    ? campurileFormularuluiGp({
      merchantNumber: plata.merchant_number,
      numar: String(plata.numar),
      sumaBani: Number(plata.suma_bani),
      adresaIntoarcere: intoarcere,
      idPlata: plata.id,
    })
    : { ok: false as const, motiv: "adresa de intoarcere a platformei nu e buna de trimis (NEXT_PUBLIC_APP_URL)" };
  let digest = "";
  if (f.ok) {
    try {
      digest = semneazaGp(f.sir, chei.cheiePrivata);
    } catch {
      digest = "";
    }
  }
  if (!f.ok || !digest) {
    await logError({
      action: ACTIUNE,
      message: `formularul GP webpay nu s-a putut face: ${f.ok ? "semnarea a cazut" : f.motiv}`,
      details: { plata: plata.id },
      businessId: plata.business_id,
      severity: "critical",
    });
    await inchide(MOTIV_NESEMNATA);
    return { ok: false, catre: pagini.esuata(NEPORNITA) };
  }

  const la = new Date().toISOString();
  const { data: luate, error: eL } = await admin
    .from("gpwebpay_plati")
    .update({
      stare: "trimisa",
      trimisa_la: la,
      versiune_chei: cfg.versiune_chei || null,
      istoric: istoricCu(plata.istoric, { la, fel: "formular" }),
    })
    .eq("id", plata.id).eq("stare", "creata")
    .select("id");
  if (eL) {
    await logError({ action: ACTIUNE, message: `formularul nu s-a putut revendica: ${eL.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { ok: false, catre: pagini.esuata(NEPREGATITA) };
  }
  /* L-a luat alta deschidere (a doua fila, reincarcarea) ori pornirea urmatoare l-a inchis: intoarcerea lamureste. */
  if (!luate || luate.length === 0) return { ok: false, catre: adresaIntoarceriiGp(plata.id) };
  return {
    ok: true,
    html: paginaFormularuluiGp({
      actiune: adresaPortiiGp(plata.mediu === "test"),
      campuri: [...f.campuri, ["DIGEST", digest]],
      intoarcere,
    }),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. STAREA PLATII (intoarcerea clientului, cronul, pornirea, butonul din panou)
// ═══════════════════════════════════════════════════════════════════════════

const ACTIUNEA_SURSEI: Record<SursaStare, string> = {
  intoarcere: "gpwebpay/intoarcere",
  cron: "gpwebpay-reconciliere",
  pornire: "gpwebpay/start",
  panou: "gpwebpay/panou",
};

export type RezultatAplicare =
  | {
    fel: "aplicata";
    stare: StarePlataGp;
    decizie: DecizieBaniGp["fel"];
    /** Ce stim ca s-a intors din plata, dupa citirea asta. */
    intors: IntorsGp;
    /** Citirea asta a schimbat ce stim despre banii intorsi. */
    intorsSchimbat: boolean;
  }
  /** Banca a raspuns, dar raspunsul nu ajunge pentru o hotarare: pe plata nu s-a schimbat nimic. */
  | { fel: "nelamurita"; mesaj: string }
  /** Baza n-a raspuns ori o marcare a picat: intrebarea trebuie reluata. */
  | { fel: "reincearca"; mesaj: string };

/** Un raspuns neinteles se scrie in jurnal cel mult o data la sase ore pe plata (cronul o intreaba la fiecare rulare). */
async function noteazaNelamurita(plata: Pick<RandPlata, "id" | "business_id" | "stare">, actiune: string, mesaj: string, grav: boolean): Promise<void> {
  if (!(await consumaLimita(`gpwebpay-nelamurit:${plata.id}`, 1, 6 * 3600)).permis) return;
  await logError({
    action: actiune,
    message: `raspunsul GP webpay despre plata nu ajunge pentru o hotarare: ${mesaj}`,
    details: { plata: plata.id, stare: plata.stare },
    businessId: plata.business_id,
    severity: grav ? "critical" : "error",
  });
}

/**
 * Randul a aflat ceva de la banca intre doua versiuni ale lui? Campurile de aici le scrie numai o citire aplicata (ori
 * o inchidere): semnele (`de_intrebat_la`, `succes_semnat_la`), `semnal` si istoricul nu sunt cunoastere despre bani.
 */
function aAflatCeva(proaspat: RandPlata, tinut: RandPlata): boolean {
  return proaspat.stare !== tinut.stare
    || (proaspat.intors_bani === null ? null : Number(proaspat.intors_bani)) !== (tinut.intors_bani === null ? null : Number(tinut.intors_bani))
    || proaspat.status_banca !== tinut.status_banca
    || proaspat.cod_refuz !== tinut.cod_refuz;
}

/** Ce a spus serviciul web despre plata (`getPaymentStatus` ori raspunsul unei rambursari). */
export type StareCititaGp = { state: string; status: string | null };

/**
 * ⚠⚠ UN RASPUNS AL BANCII POATE FI MAI VECHI DECAT RANDUL PESTE CARE AJUNGE (ca la eGenius): doi cititori intreaba
 * deodata, iar cel care a intrebat PRIMUL poate scrie AL DOILEA. Dupa o ciocnire, pe un rand care a aflat intre timp
 * altceva, se aplica numai un raspuns care arata CEL PUTIN banii pe care ii stie randul; altfel nu se aplica nimic si se
 * intreaba din nou.
 */
function raspunsulPoateFiMaiVechi(proaspat: RandPlata, tinut: RandPlata, s: StareCititaGp): boolean {
  if (!aAflatCeva(proaspat, tinut)) return false;
  const st = statusIntregGp(s.status);
  const cuBani = st === "CAPTURED" || st === "PARTIAL_PAYMENT" || st === "REFUNDED" || st === "PENDING_CAPTURE";
  /* Un raspuns fara niciun ban nu trage nicio concluzie peste un rand care a aflat ceva cat il asteptam. */
  if (!cuBani) return true;
  if (proaspat.stare === "platita" && st === "PENDING_CAPTURE") return true;
  /* „Nimic intors” peste un rand care stie de bani intorsi poate fi dinaintea intoarcerii. */
  if (st === "CAPTURED" && intorsDin(proaspat) !== "nimic") return true;
  return false;
}

const RASPUNS_MAI_VECHI = "plata a aflat altceva de la banca in timpul intrebarii; raspunsul acesta poate fi mai vechi, deci nu se aplica";
/** Codurile de refuz pe care le poarta o citire a serviciului web (`citireaStariiGp`). */
const COD_REFUZ_WS = /^(?:UNPAID_[0-9]{1,4}|ANULATA_LA_BANCA)$/;

/**
 * Aplica pe o plata starea citita de la serviciul web (`getPaymentStatus`), apoi face ce cere regula despre bani
 * (`hotarasteBaniiGp`).
 *
 * ⚠ RANDUL SE SCRIE INAINTE DE EFECTE, cu doua conditii in `WHERE`: starea si `updated_at` citite. Doua citiri sosite
 * deodata nu pot scrie amandoua peste aceeasi citire; a doua reciteste si se aplica peste prima (numai daca raspunsul
 * ei nu poate fi mai vechi: `raspunsulPoateFiMaiVechi`).
 *
 * ⚠ BANII INTORSI SE TIN MINTE IN ACEEASI SCRIERE: numai cine a scris schimbarea o spune comerciantului, o singura
 * data. Daca vestea nu se poate duce la capat, schimbarea se da inapoi, ca citirea urmatoare s-o reia.
 *
 * ⚠ REGULA DESPRE BANI SE REIA la fiecare citire a unei plati intrate: daca marcarea comenzii a picat, citirea
 * urmatoare o reia (`finalizeazaPlataComenzii` e idempotenta). Ce se spune omului se tine minte in `semnal`.
 *
 * ⚠ SEMNUL „DE INTREBAT” (`de_intrebat_la`) SE STERGE NUMAI DACA E CEL VAZUT INAINTE DE A INTREBA BANCA.
 */
export async function aplicaCitireaGp(
  admin: Admin,
  plata: RandPlata,
  s: StareCititaGp,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataGp;
    const inchide = felulInchiderii(curenta, sursa);
    const rc = citireaStariiGp(s, { inchide, inainte: anterioara });
    if (rc.fel === "nelamurit") {
      await noteazaNelamurita(curenta, actiune, rc.mesaj, anterioara === "platita" || anterioara === "preautorizata");
      if (anterioara === "platita") await spuneIncasareNeconfirmata(admin, curenta, s, sursa);
      return { fel: "nelamurita", mesaj: rc.mesaj };
    }
    const citire = rc.citire;
    const stare = treceLaGp(anterioara, citire.stare);
    /* Citirea spune chiar starea in care am ajuns (nu una intarziata, pe care o stare finala a batut-o deja). */
    const laZi = stare === citire.stare;
    const cuBani = laZi && stare === "platita";
    const suma = Number(curenta.suma_bani);
    const intorsVechi = intorsDin(curenta);
    const intorsNou = cuBani ? intorsDupaCitireGp(intorsVechi, citire.intors) : intorsVechi;
    const intorsSchimbat = intorsNou !== intorsVechi;
    const statusNou = statusIntregGp(s.status) || null;
    const statusSchimbat = laZi && statusNou !== curenta.status_banca;
    const codCitit = COD_REFUZ_WS.test(citire.motiv) ? citire.motiv : null;
    const codNou = !laZi ? curenta.cod_refuz : (codCitit ?? (stare === anterioara ? curenta.cod_refuz : null));
    const codSchimbat = codNou !== curenta.cod_refuz;
    const stergeIntrebarea = plata.de_intrebat_la !== null && curenta.de_intrebat_la === plata.de_intrebat_la;
    const la = new Date().toISOString();
    /* Istoricul tine schimbarile; o citire care afla acelasi lucru nu-l mai lungeste. */
    const deTinutMinte = stare !== anterioara || statusSchimbat || intorsSchimbat;
    const { data: scrise, error } = await admin
      .from("gpwebpay_plati")
      .update({
        stare,
        interogata_la: la,
        ...(statusSchimbat ? { status_banca: statusNou } : {}),
        ...(codSchimbat ? { cod_refuz: codNou } : {}),
        /*
         * `motiv` e al starilor fara bani hotarate de NOI (`expirata`, `eroare`). Iesita din ele (platita in ultimul
         * minut, respinsa de banca), plata nu-l mai poarta (lectia de la ING WebPay, 06.12.2026).
         */
        ...(stare === "expirata" && anterioara !== "expirata" ? { motiv: motivulExpirarii(citire.motiv, inchide) }
          : stare !== anterioara && (anterioara === "expirata" || anterioara === "eroare") ? { motiv: null } : {}),
        ...(intorsSchimbat ? { intors_bani: intorsInBani(intorsNou, suma) } : {}),
        ...(stergeIntrebarea ? { de_intrebat_la: null } : {}),
        ...(deTinutMinte ? {
          istoric: istoricCu(curenta.istoric, {
            la, fel: sursa, stare, state: s.state,
            ...(statusNou ? { status: statusNou } : {}),
            ...(codCitit ? { cod: codCitit } : {}),
            ...(intorsSchimbat ? { intors: intorsNou } : {}),
          }),
        } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      /* Fata de `plata`, randul tinut cand am intrebat banca: numai fata de el raspunsul e sigur mai nou. */
      if (raspunsulPoateFiMaiVechi(curenta, plata, s)) return { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI };
      continue;
    }
    let dupa = scrise[0] as RandPlata;
    /*
     * Banca arata acum banii luati (ori intorsi): avertismentul „incasare neconfirmata” nu mai e adevarat. Se scoate
     * inainte de regula despre bani, ca un motiv nou (de pilda plata in plus) sa se poata spune peste el.
     */
    if (cuBani && dupa.semnal === SEMNAL_INCASARE_NECONFIRMATA_GP) {
      const { data: scos } = await admin.from("gpwebpay_plati").update({ semnal: null })
        .eq("id", dupa.id).eq("semnal", SEMNAL_INCASARE_NECONFIRMATA_GP).select("*");
      if (scos && scos[0]) dupa = scos[0] as RandPlata;
    }
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    if (!laZi || (stare !== "platita" && stare !== "preautorizata")) {
      if (stare !== "platita" && stare !== "preautorizata") await spuneSuccesFaraBani(admin, dupa, sursa);
      return { fel: "aplicata", stare, decizie: "nimic", intors: intorsDin(dupa), intorsSchimbat: false };
    }
    const rezultat = await faEfectul(admin, dupa, citire, intorsSchimbat ? { vechi: intorsVechi, nou: intorsNou } : null, sursa);
    if (stare === "platita") await lamuresteRambursarileGp(admin, dupa, actiune);
    return rezultat;
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/**
 * Banca ne-a spus ceva despre plata (o stare, bani, un raspuns semnat adus de client): un „nu stiu de ea” ori un
 * „formular respins” de mai tarziu o contrazic, deci nu o inchid.
 */
function stiutaDeBanca(p: Pick<RandPlata, "stare" | "status_banca" | "succes_semnat_la" | "cod_refuz">): boolean {
  return p.stare === "platita" || p.stare === "preautorizata" || p.stare === "in_curs" || p.stare === "respinsa"
    || p.status_banca !== null || !!p.succes_semnat_la || (p.cod_refuz ?? "").startsWith("GP_");
}

/**
 * GPE spune, semnat, ca NU CUNOASTE plata (PRCODE 15): formularul n-a ajuns la ei. Deci: nimic platit, nimic in curs.
 * Cat pagina e (poate) a clientului randul ramane `trimisa`; dupa ce s-a intors ori i-a trecut timpul, se inchide
 * `expirata`.
 *
 * ⚠⚠ „NECUNOSCUTA” PENTRU O PLATA PE CARE GPE O CUNOSTEA SE CONTRAZICE. Un rand despre care banca ne-a mai spus ceva
 * (o stare, un raspuns semnat adus de client, bani) nu se atinge: se scrie in jurnal si se intreaba din nou.
 */
async function aplicaNegasitaGp(admin: Admin, plata: RandPlata, sursa: SursaStare, nepornita?: NepornitaGp): Promise<RezultatAplicare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataGp;
    const cuBani = anterioara === "platita" || anterioara === "preautorizata";
    if (stiutaDeBanca(curenta)) {
      const mesaj = "GP webpay nu mai cunoaste o plata despre care ne-a mai raspuns";
      await noteazaNelamurita(curenta, actiune, mesaj, cuBani || !!curenta.succes_semnat_la);
      await spuneSuccesFaraBani(admin, curenta, sursa);
      return { fel: "nelamurita", mesaj };
    }
    if (nepornita) {
      /*
       * Clientul a adus raspunsul semnat ca formularul a fost respins, iar GPE spune, tot semnat, ca nu stie de plata:
       * n-a pornit. Raspunsul serviciului web e semnat la o cerere semnata cu cheile de acum, deci cheile merg.
       */
      if (anterioara !== "trimisa") return { fel: "aplicata", stare: anterioara, decizie: "nimic", intors: intorsDin(curenta), intorsSchimbat: false };
      const w = await scrieNepornita(admin, curenta, nepornita);
      if (w.fel === "eroare") return { fel: "reincearca", mesaj: w.mesaj };
      if (w.fel === "scrisa") {
        await spuneNepornita(admin, w.rand, { ...nepornita, cheile: "merg" });
        return { fel: "aplicata", stare: "eroare", decizie: "nimic", intors: intorsDin(w.rand), intorsSchimbat: false };
      }
      const { data: proaspata, error: eR } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      if (aAflatCeva(curenta, plata)) return { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI };
      continue;
    }
    const inchide = felulInchiderii(curenta, sursa);
    const stare = treceLaGp(anterioara, inchide === "nu" ? "trimisa" : "expirata");
    const schimbata = stare !== anterioara;
    const stergeIntrebarea = plata.de_intrebat_la !== null && curenta.de_intrebat_la === plata.de_intrebat_la;
    const la = new Date().toISOString();
    /* Se scrie si cand nu se schimba nimic: `interogata_la` e locul platii in randul cronului. */
    const { data: scrise, error } = await admin
      .from("gpwebpay_plati")
      .update({
        stare,
        interogata_la: la,
        ...(schimbata && stare === "expirata" ? { motiv: inchide === "intoarcere" ? MOTIV_RENUNTATA : MOTIV_EXPIRATA } : {}),
        ...(stergeIntrebarea ? { de_intrebat_la: null } : {}),
        ...(schimbata ? { istoric: istoricCu(curenta.istoric, { la, fel: sursa, stare, banca: "necunoscuta" }) } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      if (aAflatCeva(curenta, plata)) return { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI };
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    return { fel: "aplicata", stare, decizie: "nimic", intors: intorsDin(dupa), intorsSchimbat: false };
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/** Ce i se spune comerciantului despre legatura platii cu comanda; se tine minte in `semnal`. */
type Semnal = MotivSemnalGp | "asteapta_incasarea" | "succes_fara_bani" | typeof SEMNAL_INCASARE_NECONFIRMATA_GP;
/** Semnalele cu vestea lor proprie (`spuneSuccesFaraBani`, `spuneIncasareNeconfirmata`), nu din regula despre bani. */
type SemnalCuVesteProprie = "succes_fara_bani" | typeof SEMNAL_INCASARE_NECONFIRMATA_GP;

const TITLU_SEMNAL: Record<Semnal, (nr: string) => string> = {
  plata_dubla: (nr) => `Comanda ${nr} a fost plătită de două ori prin ${NUME_GPWEBPAY}`,
  platita_altfel: (nr) => `Plată ${NUME_GPWEBPAY} primită pentru comanda ${nr}, deja marcată plătită`,
  comanda_anulata: (nr) => `Plată ${NUME_GPWEBPAY} primită pentru o comandă anulată (${nr})`,
  comanda_stearsa: (nr) => `Plată ${NUME_GPWEBPAY} primită pentru o comandă ștearsă (${nr})`,
  alta_metoda: (nr) => `Plată ${NUME_GPWEBPAY} primită, dar comanda ${nr} are altă metodă de plată`,
  suma_diferita: (nr) => `Suma plătită prin ${NUME_GPWEBPAY} diferă de comanda ${nr}`,
  plata_partiala: (nr) => `Plata ${NUME_GPWEBPAY} a comenzii ${nr} e încasată ori rambursată doar în parte`,
  numar_contestat: (nr) => `Plata ${NUME_GPWEBPAY} a comenzii ${nr} trebuie verificată de tine (număr de plată contestat)`,
  asteapta_incasarea: (nr) => `Plata ${NUME_GPWEBPAY} a comenzii ${nr} e pre-autorizată: încaseaz-o din ${PORTAL_GPWEBPAY}`,
  succes_fara_bani: (nr) => `Plata ${NUME_GPWEBPAY} a comenzii ${nr} trebuie verificată de tine`,
  incasare_neconfirmata: (nr) => `Comanda ${nr} e marcată plătită, dar banca nu arată banii încasați`,
};

/**
 * ⚠⚠ GPE A SEMNAT „REUSIT”, IAR SERVICIUL WEB NU ARATA NICIUN BAN, la un sfert de ora dupa. Se spune comerciantului
 * o data si se scrie o urma CRITICA: ori banca intarzie, ori citim gresit raspunsul ei. In ambele cazuri un om trebuie
 * sa se uite, iar noi trebuie sa aflam.
 */
async function spuneSuccesFaraBani(admin: Admin, plata: RandPlata, sursa: SursaStare): Promise<void> {
  if (!plata.succes_semnat_la || plata.semnal === "succes_fara_bani") return;
  if (plata.stare === "platita" || plata.stare === "preautorizata") return;
  if (!(Date.now() - Date.parse(plata.succes_semnat_la) >= SUCCES_FARA_BANI_DE_SPUS_MS)) return;
  const q = admin.from("gpwebpay_plati").update({ semnal: "succes_fara_bani" }).eq("id", plata.id);
  const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
  if (error || !luat || luat.length === 0) return;
  const actiune = ACTIUNEA_SURSEI[sursa];
  const nr = plata.order_number;
  await logError({
    action: actiune,
    message: "GP webpay a semnat «reusit» pentru plata, dar serviciul web nu arata niciun ban, la un sfert de ora dupa: de verificat cititul raspunsului",
    details: { plata: plata.id, stare: plata.stare, status_banca: plata.status_banca },
    businessId: plata.business_id,
    severity: "critical",
  });
  await spune(admin, plata, actiune, TITLU_SEMNAL.succes_fara_bani(nr),
    `Pagina GP webpay a trimis înapoi un răspuns semnat că plata de ${lei(Number(plata.suma_bani))} a comenzii ${nr} a reușit, dar serviciul web GP webpay nu ne arată încă niciun ban pentru ea. `
    + `Verifică plata: ${referintaPlatiiGp(plata.numar)}. Dacă e încasată, marchează comanda plătită din pagina ei și scrie-ne (e semn că Edinio citește greșit răspunsul băncii). `
    + `Dacă e doar pre-autorizată, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}, apoi marchează comanda plătită. `
    + "Dacă nu apare deloc acolo, clientul nu a plătit. Mai întrebăm banca singuri încă o zi; în acest timp clientul nu poate porni altă plată pentru comandă.",
    { motiv: "succes_fara_bani" });
}

/**
 * ⚠⚠ O PLATA VAZUTA INCASATA PE CARE BANCA NU O ARATA INCASATA. Plata e `platita` (de pilda din raspunsul semnat, cu
 * serviciul web cazut la intoarcere: #PGP28, 07.12.2026), iar serviciul web arata acum banii doar BLOCATI
 * (PENDING_CAPTURE, state 4: banca a facut pre-autorizare, desi Edinio cere incasare imediata) ori deloc luati
 * (PENDING_AUTHORIZATION, UNPAID). Plata si comanda nu se ating (o comanda platita nu se „demarcheaza” singura), dar
 * comerciantul afla, O DATA, inainte sa trimita marfa: o blocare neincasata o elibereaza banca, iar banii nu ajung la
 * el. Pana aici ramanea numai urma critica pentru noi. Un raspuns semnat proaspat isi poate inca astepta banca: ca la
 * `spuneSuccesFaraBani`, se spune abia la un sfert de ora dupa el.
 */
async function spuneIncasareNeconfirmata(admin: Admin, plata: RandPlata, s: StareCititaGp, sursa: SursaStare): Promise<void> {
  const status = statusIntregGp(s.status);
  const blocati = status === "PENDING_CAPTURE" && s.state === "4";
  if (!blocati && status !== "PENDING_AUTHORIZATION" && status !== "UNPAID") return;
  if (plata.stare !== "platita" || plata.semnal === SEMNAL_INCASARE_NECONFIRMATA_GP || intoarsaToata(plata)) return;
  if (plata.succes_semnat_la && !(Date.now() - Date.parse(plata.succes_semnat_la) >= SUCCES_FARA_BANI_DE_SPUS_MS)) return;
  /* Intai se revendica semnalul (scriere conditionata), apoi se spune: doua citiri deodata nu-l spun de doua ori. */
  const q = admin.from("gpwebpay_plati").update({ semnal: SEMNAL_INCASARE_NECONFIRMATA_GP }).eq("id", plata.id);
  const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
  if (error || !luat || luat.length === 0) return;
  const nr = plata.order_number;
  const despre = `Plata ${NUME_GPWEBPAY} de ${lei(Number(plata.suma_bani))} a comenzii ${nr} apare în Edinio încasată, `;
  const ref = referintaPlatiiGp(plata.numar);
  const unde = `${ref.charAt(0).toUpperCase()}${ref.slice(1)}.`;
  await spune(admin, plata, ACTIUNEA_SURSEI[sursa], TITLU_SEMNAL.incasare_neconfirmata(nr),
    blocati
      ? `${despre}dar banca arată acum banii doar blocați pe cardul clientului (pre-autorizare), nu încasați. `
        + `Înainte să trimiți comanda, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}: altfel banca eliberează banii, iar ei nu ajung la tine. `
        + `${unde} După încasare nu mai ai nimic de făcut: Edinio vede singur banii încasați.`
      : `${despre}dar banca nu o arată acum încasată: ${statusGpInCuvinte(status)}. Verific-o înainte să trimiți comanda. `
        + `${unde} Dacă nu e încasată, clientul nu a plătit: schimbă starea plății comenzii în „Neplătită” și lămurește cu clientul.`,
    { motiv: SEMNAL_INCASARE_NECONFIRMATA_GP, status });
}

function mesajSemnal(motiv: Exclude<Semnal, SemnalCuVesteProprie>, nr: string, plata: RandPlata, total: number | null, intrata: boolean): string {
  const suma = lei(Number(plata.suma_bani));
  const ref = referintaPlatiiGp(plata.numar);
  const ce = intrata ? "a încasat" : "a blocat pe card (pre-autorizare, fără să încaseze încă)";
  const intoarce = intrata ? `Întoarce plata ${CUM_SE_INTORC_BANII_GPWEBPAY}` : `Eliberează banii ${CUM_SE_ELIBEREAZA_GPWEBPAY}`;
  switch (motiv) {
    case "plata_dubla":
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, care era deja plătită. Clientul a plătit de două ori. `
        + `${intoarce} (${ref}). Comanda nu a fost modificată.`;
    case "platita_altfel":
      /* ⚠ NU „dubla”: comanda nu poarta id-ul altei plati GP webpay; poate fi marcata de mana chiar pentru plata asta. */
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, care era deja marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
        + (intrata
          ? `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut. Dacă clientul a plătit și altfel, plata ${NUME_GPWEBPAY} e în plus: întoarce-o ${CUM_SE_INTORC_BANII_GPWEBPAY} (${ref}). `
          : `Dacă e plata comenzii, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY} (${ref}). Dacă e în plus, eliberează banii ${CUM_SE_ELIBEREAZA_GPWEBPAY}. `)
        + "Comanda nu a fost modificată.";
    case "comanda_anulata":
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `${intoarce} (${ref}), sau reactivează comanda dacă o trimiți (apoi apasă „${BUTON_VERIFICA_GPWEBPAY}” în pagina comenzii, ca plata să se lege de ea`
        + `${intrata ? "" : `, și încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}`}).`;
    case "comanda_stearsa":
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. `
        + (intrata ? `Întoarce plata din ${PORTAL_GPWEBPAY}` : `Eliberează banii ${CUM_SE_ELIBEREAZA_GPWEBPAY}`) + ` (${ref}).`;
    case "alta_metoda":
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește; dacă plata ${NUME_GPWEBPAY} e în plus: ${intoarce} (${ref}).`;
    case "suma_diferita":
      return `${NUME_GPWEBPAY} ${ce} ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită; diferența trebuie lămurită cu clientul."
        + (intrata ? "" : ` Banii sunt doar blocați: dacă păstrezi plata, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY} (${ref}).`);
    case "plata_partiala":
      return `GP webpay arată plata de ${suma} a comenzii ${nr} ca încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât. `
        + `Comanda nu a fost marcată plătită automat. Verifică plata (${ref}): dacă suma încasată e cea bună, marchează comanda plătită din pagina ei; altfel lămurește diferența cu clientul.`;
    case "numar_contestat":
      return `La pornirea plății comenzii ${nr}, GP webpay a răspuns că numărul plății fusese deja folosit (PRCODE 14). `
        + `Acum arată ${intrata ? "bani încasați" : "bani blocați"} pentru numărul acesta, dar nu putem ști dacă sunt ai clientului tău ori ai altei plăți cu același număr (alt program pe același cont GP webpay). `
        + `Comanda nu a fost marcată plătită. Verifică plata (${ref}); dacă e a comenzii, marchează comanda plătită din pagina ei.`;
    case "asteapta_incasarea":
      return `${NUME_GPWEBPAY} a blocat ${suma} pe cardul clientului pentru comanda ${nr} (pre-autorizare), dar banii nu sunt încă încasați. `
        + `Încasează plata ${CUM_SE_INCASEAZA_GPWEBPAY}, ori anulează autorizarea ${CUM_SE_ELIBEREAZA_GPWEBPAY} (${ref}). `
        + "Comanda se marchează plătită singură după încasare. Edinio a cerut încasare imediată: contul tău e probabil configurat la bancă pentru plăți în doi pași.";
  }
}

type ComandaCitita = {
  id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null;
  payment_method: string | null; total: number | string | null; gpwebpay_order_id: string | null;
};

async function faEfectul(
  admin: Admin,
  plata: RandPlata,
  citire: CitireGp,
  schimbare: { vechi: IntorsGp; nou: IntorsGp } | null,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const stare = plata.stare as StarePlataGp;
  const actiune = ACTIUNEA_SURSEI[sursa];
  const nr = plata.order_number;
  const suma = Number(plata.suma_bani);
  const intors = intorsDin(plata);
  const gata = (decizie: DecizieBaniGp["fel"]): RezultatAplicare => ({ fel: "aplicata", stare, decizie, intors, intorsSchimbat: !!schimbare });

  /* Ce s-a scris adineauri despre banii intorsi se da inapoi daca vestea nu se poate duce la capat. */
  const daInapoiIntorsul = async () => {
    if (!schimbare) return;
    const nou = intorsInBani(schimbare.nou, suma);
    const q = admin.from("gpwebpay_plati").update({ intors_bani: intorsInBani(schimbare.vechi, suma) }).eq("id", plata.id);
    await (nou === null ? q.is("intors_bani", null) : q.eq("intors_bani", nou));
  };

  const citesteComanda = async (): Promise<{ ok: true; o: ComandaCitita | null } | { ok: false; mesaj: string }> => {
    if (!plata.order_id) return { ok: true, o: null };
    const { data, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, payment_method, total, gpwebpay_order_id")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { ok: false, mesaj: error.message };
    return { ok: true, o: (data as ComandaCitita | null) ?? null };
  };

  let c = await citesteComanda();
  if (!c.ok) {
    await daInapoiIntorsul();
    return { fel: "reincearca", mesaj: c.mesaj };
  }
  let o = c.o;

  // ─── Banii care s-au intors (numai cand citirea asta a aflat ceva nou) ──────
  if (schimbare) {
    const v = await spuneBaniiIntorsi(admin, plata, schimbare.nou, o, actiune);
    if (v.fel === "esec") {
      await daInapoiIntorsul();
      return { fel: "reincearca", mesaj: v.mesaj };
    }
    if (v.comandaSchimbata) {
      c = await citesteComanda();
      if (!c.ok) return { fel: "reincearca", mesaj: c.mesaj };
      o = c.o;
    }
  }

  const d = hotarasteBaniiGp({
    stare,
    idPlata: plata.id,
    sumaCerutaBani: suma,
    /* ⚠⚠ INAINTE DE ORICE MARCARE SE STIE CE S-A INTORS: `intors_bani` de dupa scriere. */
    intors: stare === "platita" ? intors : "nimic",
    partiala: citire.partiala,
    numarContestat: plata.numar_contestat,
    comanda: o ? { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, gpwebpay_order_id: o.gpwebpay_order_id } : null,
  });

  /* Banii au aparut: alarma „reusit semnat, fara bani” nu mai e adevarata. Vestea noua, daca e una, o inlocuieste. */
  if (plata.semnal === "succes_fara_bani" && d.fel !== "semnaleaza" && d.fel !== "asteapta_incasarea") {
    await admin.from("gpwebpay_plati").update({ semnal: null }).eq("id", plata.id).eq("semnal", "succes_fara_bani");
  }

  if (d.fel === "marcheaza_platita") {
    if (!o) return gata("nimic");
    const r = await finalizeazaPlataComenzii(admin, { id: o.id, businessId: o.business_id }, { gpwebpay_order_id: plata.id });
    if (r.fel === "esuat") return { fel: "reincearca", mesaj: r.error };
    return gata(d.fel);
  }

  const deSpus: Exclude<Semnal, SemnalCuVesteProprie> | null =
    d.fel === "semnaleaza" ? d.motiv : d.fel === "asteapta_incasarea" ? "asteapta_incasarea" : null;
  if (deSpus && deSpus !== plata.semnal) {
    /* Intai se revendica motivul (scriere conditionata), apoi se spune: doua citiri deodata nu-l spun de doua ori. */
    const q = admin.from("gpwebpay_plati").update({ semnal: deSpus }).eq("id", plata.id);
    const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
    if (error) return { fel: "reincearca", mesaj: error.message };
    /*
     * ⚠ „In parte” s-a spus chiar acum, de `spuneBaniiIntorsi` (citirea asta a aflat PARTIAL_PAYMENT): motivul se tine
     * minte, dar nu se spune a doua oara.
     */
    const spusDeja = deSpus === "plata_partiala" && schimbare?.nou === "nestiut";
    if (luat && luat.length > 0 && !spusDeja) {
      await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr),
        mesajSemnal(deSpus, nr, plata, o ? inBani(o.total) : null, stare === "platita"),
        { motiv: deSpus, status: plata.status_banca });
    }
  }
  return gata(d.fel);
}

/**
 * Spune comerciantului ce s-a schimbat la banii intorsi, si misca starea comenzii cand e cazul.
 *
 * ⚠ ACEEASI REGULA CA LA TOTI PROCESATORII (`lib/plati/banii-s-au-intors.ts`) pentru plata care a incasat comanda:
 * toti banii intorsi = comanda „rambursata”. La fel pentru o rambursare pornita de AICI si pentru una facuta din
 * portal: amandoua se afla de la serviciul web.
 *
 * ⚠ BANII INTORSI AI UNEI PLATI IN PLUS NU SUNT RAMBURSAREA COMENZII (comanda e incasata de plata din
 * `orders.gpwebpay_order_id`).
 *
 * ⚠ „IN PARTE, NU STIM CAT” (PARTIAL_PAYMENT) nu misca nimic: comerciantul afla. „Nimic” dupa „in parte”: banca arata
 * iar incasarea intreaga.
 */
async function spuneBaniiIntorsi(
  admin: Admin,
  plata: RandPlata,
  nou: IntorsGp,
  o: ComandaCitita | null,
  actiune: string,
): Promise<{ fel: "ok"; comandaSchimbata: boolean } | { fel: "esec"; mesaj: string }> {
  if (!o) return { fel: "ok", comandaSchimbata: false };
  const nr = plata.order_number;
  const suma = Number(plata.suma_bani);
  const ref = referintaPlatiiGp(plata.numar);
  const aComenzii = o.gpwebpay_order_id === plata.id;
  const comandaPlatita = o.payment_status === "paid" || o.payment_status === "refunded";
  const inPlus = comandaPlatita && !!o.gpwebpay_order_id;
  const despreComanda = aComenzii
    ? ""
    : inPlus
      ? ` Era o plată în plus (comanda e încasată prin altă plată ${NUME_GPWEBPAY}), deci starea comenzii nu s-a schimbat.`
      : comandaPlatita
        ? " Comanda e marcată plătită fără legătură cu plata aceasta, deci starea ei nu s-a schimbat: dacă banii întorși erau chiar plata comenzii, schimbă tu starea plății în „Rambursată”."
        : " Plata nu fusese legată de comandă (comanda n-a fost marcată plătită), deci starea comenzii nu s-a schimbat.";

  if (nou === "nimic") {
    await spune(admin, plata, actiune, `Plata ${NUME_GPWEBPAY} a comenzii ${nr}: încasată întreagă`,
      `Te anunțasem că plata de ${lei(suma)} a comenzii ${nr} apare încasată ori rambursată doar în parte. GP webpay o arată acum încasată întreagă (CAPTURED), `
      + `fără nimic întors, deci banii sunt la tine. Dacă voiai să-i întorci, încearcă din nou ${CUM_SE_INTORC_BANII_GPWEBPAY}.`,
      { status: plata.status_banca, intors: "nimic" });
    return { fel: "ok", comandaSchimbata: false };
  }

  if (nou === "nestiut") {
    await spune(admin, plata, actiune, TITLU_SEMNAL.plata_partiala(nr),
      `GP webpay arată plata de ${lei(suma)} a comenzii ${nr} ca încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât. Verifică plata: ${ref}.`
      + (aComenzii
        ? " Starea comenzii nu s-a schimbat: se marchează rambursată singură dacă banca arată că s-au întors toți banii."
        : `${despreComanda} Cât nu știm cât s-a încasat, plata nu marchează singură comanda.`),
      { status: plata.status_banca, intors: "nestiut" });
    return { fel: "ok", comandaSchimbata: false };
  }

  if (!aComenzii) {
    await spune(admin, plata, actiune,
      inPlus ? `Plata în plus a comenzii ${nr} a fost întoarsă` : `Plata nelegată de comanda ${nr} a fost întoarsă`,
      `GP webpay arată întoarsă toată plata de ${lei(suma)} a comenzii ${nr} (${ref}).${despreComanda}`,
      { status: plata.status_banca, intors: "tot" });
    return { fel: "ok", comandaSchimbata: false };
  }

  const v = await baniiSAuIntors(admin, o, {
    intors: suma,
    incasat: suma,
    moneda: MONEDA_GP,
    referinta: plata.id,
  }, { actiune, furnizor: NUME_GPWEBPAY });
  if (v.fel === "esec") return { fel: "esec", mesaj: v.mesaj };
  return { fel: "ok", comandaSchimbata: v.fel === "integral" };
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. INTREBAREA (serviciul web: singurul drum pe care Edinio intreaba singur)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatIntrebare =
  | Extract<RezultatAplicare, { fel: "aplicata" }>
  /** Banca a raspuns, dar raspunsul nu ajunge pentru o hotarare; pe plata nu s-a schimbat nimic. */
  | { fel: "nelamurita"; mesaj: string }
  /** GPE a respins cererea semnata; `deChei` = semnatura ori numarul de comerciant (intrerupatorul e pus). */
  | { fel: "refuz"; mesaj: string; deChei: boolean }
  /**
   * Banca ori baza n-au raspuns: nu stim; se reia. `cod` = GPE a raspuns semnat cu o eroare pe care n-o putem folosi
   * (`sensulEroriiLaIntrebareGp` = `nestiut`: tehnic, ori cererea noastra stricata); cronul o spune programatorului.
   */
  | { fel: "reincearca"; mesaj: string; cod?: string }
  /** Plata nu se poate intreba cu datele de acum ori n-a ajuns la banca. */
  | { fel: "sarita"; mesaj: string };

/* Pentru jurnal: de ce nu s-a putut intreba banca. */
const PIEDICA_IN_JURNAL: Record<Exclude<PiedicaIntrebareGp, null>, string> = {
  deconectat: "magazinul nu mai are GP webpay conectat",
  alte_date: "configurarea GP webpay e acum a altui numar de comerciant ori a altui mediu decat ale platii",
  chei_refuzate: "GP webpay a respins datele de semnare; nu se mai trimite nimic pana nu sunt scrise din nou",
  fara_serviciu: "serviciul web GP webpay nu e ingaduit contului",
  cheie_necitita: "cheia privata GP webpay nu se poate citi (a ajuns nedecriptata ori lipseste)",
};

/**
 * Intreaba serviciul web despre o plata (`getPaymentStatus`) si aplica raspunsul.
 *
 * ⚠ UN REFUZ AL CHEILOR PUNE INTRERUPATORUL CHIAR AICI (`noteazaCheileRefuzateGp`), nu la apelant.
 *
 * ⚠ O PLATA AL CAREI FORMULAR N-A FOST DAT (`trimisa_la` gol) N-A AJUNS LA GPE: nu e nimic de intrebat.
 *
 * ⚠ ACEEASI INTREBARE E SI PAZA BANILOR INTORSI (cronul o pune platilor INTRATE): o rambursare facuta din portal se
 * afla numai asa. Intrebarea reia si regula despre bani.
 *
 * ⚠ O INTREBARE PICATA NU INSEAMNA „NU S-A INTORS NIMIC”: orice alt rezultat decat `aplicata` lasa neatins ce tine
 * minte randul.
 */
export async function intreabaSiAplicaGp(
  admin: Admin,
  cfg: GpwebpayConfig,
  plata: RandPlata,
  sursa: SursaStare,
  /** Clientul a adus raspunsul semnat ca formularul a fost respins: un „nu stiu de plata” al GPE o inchide `eroare`. */
  nepornita?: NepornitaGp,
): Promise<RezultatIntrebare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  if (!plata.trimisa_la) return { fel: "sarita", mesaj: "clientul n-a primit formularul platii, deci GP webpay nu stie de ea" };
  const piedica = piedicaIntrebariiGp(cfg, plata);
  if (piedica) return { fel: "sarita", mesaj: PIEDICA_IN_JURNAL[piedica] };
  const chei = cheileDeschiseGp(cfg);
  if (!chei.ok) {
    await spuneCheileNeutilizabile(admin, plata.business_id, chei.motiv, actiune);
    return { fel: "sarita", mesaj: chei.motiv };
  }
  const r = await intreabaStareaGp(chemareaPentru(plata, chei), String(plata.numar));
  return aplicaRaspunsulServiciuluiGp(admin, cfg, plata, r, sursa, nepornita);
}

/** Ce face un raspuns al serviciului web la `getPaymentStatus` (si dupa o rambursare). */
async function aplicaRaspunsulServiciuluiGp(
  admin: Admin,
  cfg: GpwebpayConfig,
  plata: RandPlata,
  r: RaspunsWsGp,
  sursa: SursaStare,
  nepornita?: NepornitaGp,
): Promise<RezultatIntrebare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  if (r.fel === "necunoscut") {
    if (r.cod === "SEMNATURA") await spuneSemnaturaNeverificata(admin, plata, actiune, "serviciu");
    return { fel: "reincearca", mesaj: r.mesaj };
  }
  if (r.fel === "eroare") {
    const sens = sensulEroriiLaIntrebareGp(r.prcode);
    if (sens === "negasita") return aplicaNegasitaGp(admin, plata, sursa, nepornita);
    const cuvinte = `GP webpay a respins cererea: ${prcodeGpInCuvinte(r.prcode)} (PRCODE ${r.prcode}, SRCODE ${r.srcode}).`;
    if (sens === "chei_refuzate") {
      await noteazaCheileRefuzateGp(admin, cfg, { businessId: plata.business_id, versiune: cfg.versiune_chei, raspuns: cuvinte, actiune, deUnde: "intrebare", plata });
      return { fel: "refuz", mesaj: cuvinte, deChei: true };
    }
    if (sens === "fara_serviciu") {
      await noteazaCeAAratatGpe(admin, cfg, { businessId: plata.business_id, versiune: cfg.versiune_chei, serviciuWeb: "nu", verificata: false, actiune });
      /* Pe loc si cand baza n-a putut nota: urmatoarele plati ale rularii nu mai intreaba degeaba. */
      cfg.serviciu_web = "nu";
      return { fel: "sarita", mesaj: PIEDICA_IN_JURNAL.fara_serviciu };
    }
    const cod = codIntoarcereGp(r.prcode, r.srcode);
    return { fel: "reincearca", mesaj: `GP webpay a raspuns cu ${cod}${r.text ? ` (${r.text.slice(0, 80)})` : ""}`, cod };
  }
  /* Raspuns semnat la o cerere semnata cu cheile de acum: GPE le primeste, iar serviciul web e pornit. */
  await noteazaCeAAratatGpe(admin, cfg, { businessId: plata.business_id, versiune: cfg.versiune_chei, serviciuWeb: "da", verificata: true, actiune });
  const a = await aplicaCitireaGp(admin, plata, { state: r.state, status: r.status }, sursa);
  if (a.fel === "nelamurita") await spuneSuccesFaraBani(admin, plata, sursa);
  return a;
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. INTOARCEREA CLIENTULUI (raspunsul semnat adus de browser)
// ═══════════════════════════════════════════════════════════════════════════

/** Ultima intrare de intoarcere din istoric (pentru a nu scrie aceeasi intoarcere de doua ori la rand). */
function ultimaIntoarcere(istoric: Json): Record<string, Json> | null {
  if (!Array.isArray(istoric)) return null;
  for (let i = istoric.length - 1; i >= 0; i--) {
    const x = istoric[i];
    if (x && typeof x === "object" && !Array.isArray(x) && x.fel === "intoarcere") return x as Record<string, Json>;
  }
  return null;
}

/**
 * Clientul s-a intors de la GPE: se tine minte ce a adus, INAINTEA oricarei hotarari.
 *
 *   verificat 0/0   `succes_semnat_la` (prima data): GPE a semnat ca plata a reusit
 *   verificat 14    `numar_contestat`: GPE a semnat ca numarul era deja folosit
 *   orice altceva   numai urma, in istoric
 *
 * ⚠ ISTORICUL NU SE UMPLE CU INTOARCERI. Adresa de intoarcere o poate chema oricine are id-ul platii, de oricate ori:
 * o intoarcere la fel ca ultima nu se mai scrie, iar pe o plata deja incasata se scriu numai cele verificate. Istoricul
 * tine si urma rambursarilor pornite din panou, care nu are voie sa fie impinsa afara.
 */
export async function noteazaIntoarcereaGp(admin: Admin, plata: RandPlata, v: VerdictIntoarcereGp, prin: "adresa" | "corp"): Promise<RandPlata> {
  const la = new Date().toISOString();
  const intrare: Record<string, Json> = { la, fel: "intoarcere", prin };
  const patch: PatchPlata = {};
  switch (v.fel) {
    case "fara_date":
      intrare.semnat = false;
      intrare.motiv = "fara raspunsul bancii";
      break;
    case "neverificat":
      intrare.semnat = false;
      intrare.motiv = v.motiv.slice(0, 120);
      if (v.prcode) intrare.prcode_scris = v.prcode;
      if (v.srcode) intrare.srcode_scris = v.srcode;
      if (v.necunoscute.length > 0) intrare.necunoscute = v.necunoscute.slice(0, 20);
      break;
    case "nelegat":
      intrare.semnat = true;
      intrare.legat = false;
      intrare.motiv = v.motiv.slice(0, 120);
      break;
    case "verificat":
      intrare.semnat = true;
      intrare.cod = codIntoarcereGp(v.prcode, v.srcode);
      if (v.text) intrare.text = v.text.slice(0, 120);
      if (v.mdSufix) intrare.md = v.mdSufix.slice(0, 100);
      if (v.codare === "recodat") intrare.codare = "recodat";
      if (v.necunoscute.length > 0) intrare.necunoscute = v.necunoscute.slice(0, 20);
      if (v.prcode === 0 && v.srcode === 0 && !plata.succes_semnat_la) patch.succes_semnat_la = la;
      if (v.prcode === 14 && !plata.numar_contestat) patch.numar_contestat = true;
      break;
  }
  const areCeva = Object.keys(patch).length > 0;
  const ultima = ultimaIntoarcere(plata.istoric);
  const laFel = !!ultima && ultima.semnat === intrare.semnat && ultima.cod === intrare.cod && ultima.motiv === intrare.motiv;
  const deScris = areCeva || (!laFel && (plata.stare !== "platita" || v.fel === "verificat"));
  if (!deScris) return plata;

  const { data: cuIstoric } = await admin.from("gpwebpay_plati")
    .update({ ...patch, istoric: istoricCu(plata.istoric, intrare) })
    .eq("id", plata.id).eq("updated_at", plata.updated_at).select("*");
  if (cuIstoric && cuIstoric[0]) return cuIstoric[0] as RandPlata;
  /*
   * Randul s-a miscat intre timp: macar semnele (istoricul altuia nu se calca), apoi randul PROASPAT, si cand nu e
   * nimic de marcat. Hotararile de dupa (pagina la care ajunge clientul, starea) nu se iau pe randul citit inainte:
   * un „reusit” semnat tinut minte intre timp de alta intoarcere duce clientul la confirmare.
   */
  if (patch.succes_semnat_la) {
    await admin.from("gpwebpay_plati").update({ succes_semnat_la: patch.succes_semnat_la }).eq("id", plata.id).is("succes_semnat_la", null);
  }
  if (patch.numar_contestat) {
    await admin.from("gpwebpay_plati").update({ numar_contestat: true }).eq("id", plata.id).eq("numar_contestat", false);
  }
  const { data: proaspata } = await admin.from("gpwebpay_plati").select("*").eq("id", plata.id).maybeSingle();
  /* Baza n-a raspuns: mergem cu randul din mana, marcat pe loc (directia prudenta). */
  return (proaspata as RandPlata | null) ?? { ...plata, ...patch } as RandPlata;
}

/**
 * Serviciul web a inchis plata fara bani (ori GPE a respins semnat formularul ei): un „reusit” semnat adus mai tarziu
 * de client il contrazice. Doua raspunsuri semnate de GPE care se bat cap in cap nu marcheaza nimic; comerciantul afla.
 */
function contrazisaDeBanca(p: Pick<RandPlata, "stare" | "status_banca" | "cod_refuz">): boolean {
  return ((p.stare === "respinsa" || p.stare === "expirata") && p.status_banca !== null)
    || (p.stare === "eroare" && (p.cod_refuz ?? "").startsWith("GP_"));
}

export type RezultatSemnat = { fel: "platita" } | { fel: "respinsa"; motiv: string } | { fel: "expirata"; motiv: string };

/**
 * Aplica raspunsul SEMNAT adus de client, cand serviciul web nu raspunde (ori nu e pornit). E mecanismul principal din
 * specificatie: GPE semneaza numarul platii, `MD`-ul nostru si rezultatul, deci raspunsul e dovada pentru plata asta
 * (suma e cea semnata de noi in formular; GPE n-o poate schimba).
 *
 * ⚠ NU STIE NIMIC DESPRE BANII INTORSI DUPA (e o fotografie a clipei platii): `intors_bani` ramane cum il stie randul.
 *
 * ⚠ UN „REUSIT” CONTRAZIS DE BANCA (`contrazisaDeBanca`) nu marcheaza nimic: `succes_semnat_la` e pus deja, deci
 * randul nu se inchide, iar comerciantul afla dupa un sfert de ora.
 */
export async function aplicaRezultatSemnatGp(
  admin: Admin,
  plata: RandPlata,
  rezultat: RezultatSemnat,
  /** Cine aplica: intoarcerea clientului, ori cronul (un „reusit” semnat ramas neaplicat). Numai pentru jurnal. */
  sursa: Extract<SursaStare, "intoarcere" | "cron"> = "intoarcere",
): Promise<RezultatAplicare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataGp;
    if (!curenta.trimisa_la) {
      const mesaj = "raspuns semnat de GP webpay pentru o plata al carei formular nu l-am dat";
      await noteazaNelamurita(curenta, actiune, mesaj, true);
      return { fel: "nelamurita", mesaj };
    }
    if (rezultat.fel === "platita" && anterioara !== "platita" && contrazisaDeBanca(curenta)) {
      const mesaj = "GP webpay a semnat «reusit» pentru o plata pe care banca o aratase inchisa fara bani";
      await noteazaNelamurita(curenta, actiune, mesaj, true);
      await spuneSuccesFaraBani(admin, curenta, sursa);
      return { fel: "nelamurita", mesaj };
    }
    /*
     * ⚠⚠ UN RASPUNS SEMNAT NU MISCA O PRE-AUTORIZARE. `preautorizata` vine numai din serviciul web, intrebat DUPA
     * raspunsul semnat: 0/0 spune ca plata a trecut, nu ca banii au fost si incasati. Adus din nou (pagina de intoarcere
     * reincarcata peste plafon, ori cu serviciul web cazut), „reusit”-ul ar marca platita o comanda ai carei bani sunt
     * doar blocati (gasit pe simulator, #PGP29, 07.12.2026). Numai serviciul web o duce mai departe (CAPTURED, REVERSED);
     * niciun refuz semnat, mai vechi decat citirea bancii, n-o inchide.
     */
    if (anterioara === "preautorizata") {
      return { fel: "aplicata", stare: anterioara, decizie: "nimic", intors: intorsDin(curenta), intorsSchimbat: false };
    }
    const stare = treceLaGp(anterioara, rezultat.fel);
    const laZi = stare === rezultat.fel;
    if (stare === anterioara) {
      /* Nimic nou de scris; o plata intrata reia doar regula despre bani (marcarea poate sa fi picat). */
      if (laZi && stare === "platita") {
        return faEfectul(admin, curenta, { stare: "platita", intors: intorsDin(curenta), partiala: false, motiv: "" }, null, sursa);
      }
      return { fel: "aplicata", stare, decizie: "nimic", intors: intorsDin(curenta), intorsSchimbat: false };
    }
    const la = new Date().toISOString();
    const codNou = rezultat.fel === "platita" ? null : laZi ? rezultat.motiv : curenta.cod_refuz;
    const motivNou = stare === "expirata"
      ? (rezultat.fel !== "platita" && rezultat.motiv.startsWith("GP_50_") ? MOTIV_RENUNTAT_LA_BANCA : MOTIV_SESIUNE_BANCA)
      : (anterioara === "expirata" || anterioara === "eroare") ? null : curenta.motiv;
    const { data: scrise, error } = await admin
      .from("gpwebpay_plati")
      .update({
        stare,
        cod_refuz: codNou,
        motiv: motivNou,
        istoric: istoricCu(curenta.istoric, { la, fel: "semnat", stare, ...(codNou ? { cod: codNou } : {}), ...(sursa === "cron" ? { din: "cron" } : {}) }),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    if (stare === "platita") {
      return faEfectul(admin, dupa, { stare: "platita", intors: intorsDin(dupa), partiala: false, motiv: "" }, null, sursa);
    }
    return { fel: "aplicata", stare, decizie: "nimic", intors: intorsDin(dupa), intorsSchimbat: false };
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/** Raspunsul semnat adus de client: GPE a respins formularul platii (`sensulIntoarceriiGp` = `nepornita`). */
export type NepornitaGp = { prcode: number; srcode: number };

/** Ce stim despre cheile de acum, cand GPE a respins formularul: le-a primit serviciul web, le-a respins, ori nu stim. */
export type CheileLaNepornitaGp = "merg" | "refuzate" | "nestiute";

const cuvinteleNepornitei = (p: NepornitaGp): string =>
  `GP webpay a respins formularul plății: ${prcodeGpInCuvinte(p.prcode)} (PRCODE ${p.prcode}, SRCODE ${p.srcode}).`;

/**
 * Inchide `eroare` o plata `trimisa` despre care banca nu ne-a spus nimic, cu codul refuzului (scriere conditionata pe
 * stare si `updated_at`). `miscata` = randul s-a schimbat intre timp.
 */
async function scrieNepornita(
  admin: Admin,
  plata: RandPlata,
  p: NepornitaGp,
): Promise<{ fel: "scrisa"; rand: RandPlata } | { fel: "miscata" } | { fel: "eroare"; mesaj: string }> {
  const cod = codIntoarcereGp(p.prcode, p.srcode);
  const la = new Date().toISOString();
  const { data, error } = await admin.from("gpwebpay_plati")
    .update({ stare: "eroare", cod_refuz: cod, motiv: cuvinteleNepornitei(p), istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare: "eroare", cod }) })
    .eq("id", plata.id).eq("stare", plata.stare).eq("updated_at", plata.updated_at)
    .select("*");
  if (error) return { fel: "eroare", mesaj: error.message };
  return data && data[0] ? { fel: "scrisa", rand: data[0] as RandPlata } : { fel: "miscata" };
}

/**
 * Ce afla comerciantul (ori numai jurnalul) despre un formular respins de GPE. O data la sase ore pentru fiecare cod.
 *
 *   31 (semnatura) cu cheile primite de serviciul web    numai jurnalul: formularul a fost modificat in browser
 *   31 cu intrerupatorul pus                             nimic (comerciantul a aflat cand s-a pus)
 *   31 fara serviciu web                                 comerciantul: verifica cheile daca se repeta
 *   orice alt cod (campuri, comerciant, cont, cheie)     comerciantul: ce are de verificat
 */
async function spuneNepornita(admin: Admin, plata: RandPlata, p: NepornitaGp & { cheile: CheileLaNepornitaGp }): Promise<void> {
  const actiune = ACTIUNEA_SURSEI.intoarcere;
  const cod = codIntoarcereGp(p.prcode, p.srcode);
  const cuvinte = cuvinteleNepornitei(p);
  if (p.prcode === 31 && p.cheile === "refuzate") return;
  if (p.prcode === 31 && p.cheile === "merg") {
    if (!(await consumaLimita(`gpwebpay-formular-modificat:${plata.business_id}`, 1, 6 * 3600)).permis) return;
    await logError({
      action: actiune,
      message: "GP webpay a respins semnatura formularului (31), dar serviciul web primeste cheile salvate: formularul a fost probabil modificat in browser",
      details: { plata: plata.id, cod },
      businessId: plata.business_id,
      severity: "error",
    });
    return;
  }
  if (!(await consumaLimita(`gpwebpay-configurare:${plata.business_id}:${p.prcode}`, 1, 6 * 3600)).permis) return;
  await logError({ action: actiune, message: `GP webpay a respins formularul platii: ${cod}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
  const intamplare = `Un client a vrut să plătească comanda ${plata.order_number} prin ${NUME_GPWEBPAY}, dar ${cuvinte} `;
  const ceFaci = p.prcode === 31
    ? `De obicei înseamnă că cheia privată din Integrări > ${NUME_GPWEBPAY} nu mai e pereche cu cheia publică din ${PORTAL_GPWEBPAY} (de pildă după ce ai făcut acolo o cheie nouă). `
      + "Dacă se întâmplă și la alte comenzi, scrie din nou cheia privată și parola ei și salvează. Dacă a fost o singură dată, se poate ca pagina de plată să fi fost modificată în browserul clientului: nu e nimic de făcut. "
      + `Cu serviciul web GP webpay pornit, Edinio verifică singur cheile („${BUTON_VERIFICA_LEGATURA_GPWEBPAY}”).`
    : p.prcode === 11
      ? `Verifică numărul de comerciant și mediul (test ori real) în Integrări > ${NUME_GPWEBPAY}: poarta de plată nu recunoaște numărul acesta. Până se repară, clienții nu pot plăti prin ${NUME_GPWEBPAY}.`
      : p.prcode === 25 || p.prcode === 27 || p.prcode === 82
        ? `Ține de contul tău de la bancă: cere băncii (ori Global Payments) să verifice ce îngăduie contul pentru plățile cu cardul pe internet${p.prcode === 82 ? " și dacă au cheia publică a magazinului" : ""}. `
          + `Până atunci, clienții nu pot plăti prin ${NUME_GPWEBPAY}.`
        : `Dacă se întâmplă și la alte comenzi, clienții nu pot plăti prin ${NUME_GPWEBPAY} până se lămurește: scrie-ne.`;
  await spune(admin, plata, actiune, `${NUME_GPWEBPAY} a respins pornirea unei plăți`, intamplare + ceFaci, { cod, motiv: "formular_respins" });
}

/**
 * ⚠⚠ GPE A RESPINS SEMNAT FORMULARUL (`nepornita`), IAR SERVICIUL WEB NU POATE LAMURI: nu e pornit pentru cont, cheile
 * sunt respinse ori s-au schimbat. Raspunsul semnat e atunci singura stire: plata n-a pornit, randul se inchide
 * `eroare`, cu codul. Cand serviciul web se poate intreba, intrebarea lamureste (`intreabaSiAplicaGp` cu `nepornita`):
 * un formular modificat dupa o plata facuta pe acelasi numar nu inchide plata facuta.
 *
 * ⚠⚠ NU PUNE INTRERUPATORUL (vezi `noteazaCheileRefuzateGp`): un raspuns adus de client nu opreste platile.
 *
 * ⚠ Numai o plata `trimisa` despre care banca nu ne-a spus nimic (`stiutaDeBanca`). Randul care s-a miscat intre timp
 * se reciteste; daca a aflat ceva de la banca, nu se mai inchide.
 */
export async function inchideNepornitaGp(admin: Admin, plata: RandPlata, p: NepornitaGp & { cheile: Exclude<CheileLaNepornitaGp, "merg"> }): Promise<RandPlata> {
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    if (curenta.stare !== "trimisa" || stiutaDeBanca(curenta) || aAflatCeva(curenta, plata)) break;
    const w = await scrieNepornita(admin, curenta, p);
    if (w.fel === "scrisa") {
      curenta = w.rand;
      break;
    }
    if (w.fel === "eroare") break;
    const { data } = await admin.from("gpwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
    if (!data) break;
    curenta = data as RandPlata;
  }
  await spuneNepornita(admin, curenta, p);
  return curenta;
}

// ═══════════════════════════════════════════════════════════════════════════
// 6. RAMBURSAREA PORNITA DIN PANOU
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursareDinPanou =
  | { ok: true; sumaBani: number; deja: boolean; mesaj: string }
  | { ok: false; mesaj: string };

/**
 * Cheia de registru a unei rambursari din panou: plata SI `messageId`-ul ei (`ednR<n>x...`). Aceeasi incercare reluata
 * (dublul clic, un raspuns pierdut) are aceeasi cheie, deci registrul o opreste; GPE o opreste si el (PRCODE 80).
 */
export function cheieRambursariiGp(idPlata: string, messageId: string): string {
  return cheieOperatie("rambursare", "gpwebpay", `${idPlata}:${messageId}`);
}

const ID_RAMBURSARE_DIN_PANOU = /^ednR([1-9][0-9]?)x[0-9a-f]{32}$/;
/* Intrarile din istoric care spun SOARTA unei rambursari pornite din panou. */
const RAMBURSARE_CU_SOARTA: ReadonlySet<string> = new Set(["rambursare", "rambursare_refuzata", "rambursare_lamurita"]);

/** Ultima soarta scrisa a fiecarei rambursari din panou (dupa `messageId`). O cerere OPRITA reda soarta de dinainte. */
function sortileRambursarilor(istoric: Json): Map<string, string> {
  const ultima = new Map<string, string>();
  const inainteDeCerere = new Map<string, string | undefined>();
  for (const x of Array.isArray(istoric) ? istoric : []) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const fel = typeof x.fel === "string" ? x.fel : "";
    const id = typeof x.id === "string" ? x.id : "";
    if (!fel.startsWith("rambursare") || !ID_RAMBURSARE_DIN_PANOU.test(id)) continue;
    if (fel === "rambursare_oprita") {
      const veche = inainteDeCerere.get(id);
      if (veche === undefined) ultima.delete(id);
      else ultima.set(id, veche);
      continue;
    }
    if (fel === "rambursare_ceruta") inainteDeCerere.set(id, ultima.get(id));
    ultima.set(id, fel);
  }
  return ultima;
}

/**
 * Rambursarile cerute din panou a caror soarta NU e scrisa: raspunsul s-a pierdut (`rambursare_nesigura`) ori apelul
 * s-a intrerupt dupa ce cererea a fost tinuta minte (`rambursare_ceruta`).
 *
 *   rambursare_ceruta     cererea e tinuta minte, INAINTE de orice apel
 *   rambursare            GPE a primit-o (raspuns semnat)
 *   rambursare_refuzata   GPE a refuzat-o, semnat: banii n-au plecat
 *   rambursare_nesigura   raspunsul nu a ajuns ori nu spune nimic sigur (si PRCODE 80): nu stim
 *   rambursare_oprita     cererea NU a mai plecat (registrul a oprit-o)
 *   rambursare_lamurita   o citire de mai tarziu a aratat plata intoarsa toata
 */
export function rambursariNeincheiateGp(istoric: Json): string[] {
  return [...sortileRambursarilor(istoric)].filter(([, fel]) => !RAMBURSARE_CU_SOARTA.has(fel)).map(([id]) => id);
}

/**
 * Numarul incercarii de rambursare care pleaca acum (intra in `messageId`). Unul nou NUMAI dupa un refuz dovedit al
 * celei de dinainte: o cerere a carei soarta nu se stie, ori una primita de GPE, se reia sub ACELASI `messageId`, iar
 * GPE nu o executa a doua oara (PRCODE 80); registrul o opreste oricum inainte. `null` = prea multe incercari.
 */
export function numarulRambursariiGp(istoric: Json): number | null {
  const sorti = sortileRambursarilor(istoric);
  let max = 0;
  for (const id of sorti.keys()) max = Math.max(max, Number(ID_RAMBURSARE_DIN_PANOU.exec(id)?.[1] ?? 0));
  if (max === 0) return 1;
  const ultimaSoarta = [...sorti].find(([id]) => Number(ID_RAMBURSARE_DIN_PANOU.exec(id)?.[1] ?? 0) === max)?.[1];
  const n = ultimaSoarta === "rambursare_refuzata" ? max + 1 : max;
  return n <= RAMBURSARI_MAXIME_GP ? n : null;
}

/**
 * LAMURESTE RAMBURSARILE RAMASE FARA RASPUNS, cand serviciul web arata plata intoarsa TOATA: rambursarea (a noastra ori
 * una facuta din portal dupa ea) s-a facut, deci randul de registru se incheie reusit si nu mai blocheaza. Cat plata
 * apare incasata intreaga, nu se atinge nimic: o rambursare nesigura nu e dovedita nici facuta, nici cazuta, iar
 * comerciantul o deblocheaza din pagina comenzii dupa ce verifica in portal.
 *
 * ⚠ UN RAND DE REGISTRU INCA IN ZBOR NU SE ATINGE (`eAtarnata`): e al apelului care il tine.
 */
async function lamuresteRambursarileGp(admin: Admin, plata: RandPlata, actiune: string): Promise<void> {
  if (intorsDin(plata) !== "tot") return;
  const neincheiate = rambursariNeincheiateGp(plata.istoric);
  if (neincheiate.length === 0) return;
  let curenta = plata;
  for (const id of neincheiate) {
    const { data: randuri, error } = await admin
      .from("operatii_externe")
      .select("id, stare, creat_la")
      .eq("business_id", plata.business_id)
      .eq("cheie", cheieRambursariiGp(plata.id, id))
      .in("stare", ["in_curs", "necunoscut"]);
    if (error) {
      await logError({
        action: actiune, message: `registrul nu s-a putut citi pentru rambursarea ${id}, lamurita acum la banca: ${error.message}`,
        details: { plata: plata.id }, businessId: plata.business_id, severity: "error",
      });
      continue;
    }
    const vii = (randuri ?? []) as Array<{ id: string; stare: "in_curs" | "necunoscut"; creat_la: string }>;
    if (vii.some((r) => !eAtarnata({ stare: r.stare, creatLa: r.creat_la }))) continue;
    let inchise = true;
    for (const r of vii) {
      const { data, error: eI } = await admin.rpc("incheie_operatie_externa", {
        p_id: r.id,
        p_business_id: plata.business_id,
        p_stare: "reusit",
        p_referinta_externa: id,
        p_eroare: null,
      });
      if (eI || (data as { gasit?: boolean } | null)?.gasit !== true) inchise = false;
    }
    if (!inchise) {
      await logError({
        action: actiune, message: `rambursarea ${id} apare facuta la banca, dar randul ei de registru nu s-a putut incheia; ramane blocat pana la citirea urmatoare`,
        details: { plata: plata.id }, businessId: plata.business_id, severity: "error",
      });
      continue;
    }
    const scris = await adaugaInIstoric(admin, curenta, { la: new Date().toISOString(), fel: "rambursare_lamurita", id });
    if (scris) curenta = scris;
  }
}

/** Un mesaj pus intre paranteze in alta fraza, fara punctul lui de la capat. */
const faraPunctLaCapat = (s: string): string => s.replace(/[.\s]+$/, "");
/** Mesajul clientului GPE incheiat ca o propozitie: unele vin fara punct („GP webpay a răspuns neașteptat: HTTP 503”). */
const propozitie = (s: string): string => { const m = s.trim(); return /[.!?]$/.test(m) ? m : `${m}.`; };

/* De ce nu se poate rambursa de aici, in cuvintele comerciantului. */
const PIEDICA_PENTRU_OM: Record<Exclude<PiedicaIntrebareGp, null>, string> = {
  deconectat: `${NUME_GPWEBPAY} nu mai e conectat la acest magazin. Rambursează plata din ${PORTAL_GPWEBPAY}.`,
  alte_date: `Plata a fost făcută cu alt număr de comerciant ori în alt mediu decât cele configurate acum. Rambursează-o din ${PORTAL_GPWEBPAY}.`,
  chei_refuzate: `GP webpay a respins cheile salvate. Scrie-le din nou în Integrări > ${NUME_GPWEBPAY}, apoi încearcă iar.`,
  fara_serviciu: `Serviciul web GP webpay nu e pornit pentru contul tău, deci rambursarea nu poate pleca din Edinio. Rambursează plata din ${PORTAL_GPWEBPAY}.`,
  cheie_necitita: `Cheia privată salvată nu se poate citi. Scrie-o din nou în Integrări > ${NUME_GPWEBPAY}, apoi încearcă iar.`,
};

/**
 * Trimite inapoi la client TOTI banii unei plati BCR GP webpay (`processRefund`, suma intreaga).
 *
 * ⚠ NUMAI CAND SERVICIUL WEB SPUNE `CAPTURED` (fisa, hotararea 10): plata e incasata intreaga si nimic nu s-a intors.
 * Intai se intreaba serviciul web si se aplica raspunsul (o rambursare facuta intre timp din portal ajunge pe comanda).
 * O plata intoarsa in parte (`PARTIAL_PAYMENT`) se rambureaza din portal: starea nu spune cat a ramas.
 *
 * ⚠ NU SE RAMBURSEAZA O PLATA CU NUMARUL CONTESTAT (PRCODE 14 la pornire): banii aratati pentru numarul ei pot fi ai
 * altei plati.
 *
 * ⚠ SUB REGISTRU (`cuRegistru`), ca la ceilalti procesatori. `messageId`-ul (`numarulRambursariiGp`) e acelasi pentru
 * aceeasi incercare: GPE nu executa de doua ori un `messageId` (PRCODE 80). Unul nou numai dupa un refuz dovedit.
 *
 * ⚠ STAREA COMENZII NU SE SCRIE DE AICI. Dupa cerere se intreaba din nou serviciul web si se aplica raspunsul, prin
 * ACEEASI regula ca o rambursare facuta din portal (`spuneBaniiIntorsi`).
 */
export async function ramburseazaPlataGp(
  admin: Admin,
  cfg: GpwebpayConfig,
  plata: RandPlata,
  aComenzii: boolean,
): Promise<RezultatRambursareDinPanou> {
  const ACTIUNE = "gpwebpay/rambursare";
  const ref = referintaPlatiiGp(plata.numar);
  if (!plata.order_id) return { ok: false, mesaj: `Plata nu e legată de o comandă din Edinio, deci rambursarea se face din ${PORTAL_GPWEBPAY}.` };
  if (!plata.trimisa_la) return { ok: false, mesaj: "Clientul nu a primit pagina de plată, deci nu s-au luat bani pentru plata aceasta." };
  const piedica = piedicaIntrebariiGp(cfg, plata);
  if (piedica) return { ok: false, mesaj: PIEDICA_PENTRU_OM[piedica] };
  if (plata.stare === "preautorizata") {
    return { ok: false, mesaj: `Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează ${CUM_SE_ELIBEREAZA_GPWEBPAY}.` };
  }
  if (plata.stare !== "platita") return { ok: false, mesaj: "Plata nu e încasată, deci nu e nimic de rambursat." };
  if (plata.numar_contestat) {
    return { ok: false, mesaj: `La pornire, GP webpay a spus că numărul acestei plăți fusese deja folosit, deci banii arătați pentru el pot fi ai altei plăți. Verifică plata și, dacă e a acestei comenzi, rambursează-o din portal: ${ref}.` };
  }
  const chei = cheileDeschiseGp(cfg);
  if (!chei.ok) {
    await spuneCheileNeutilizabile(admin, plata.business_id, chei.motiv, ACTIUNE);
    return { ok: false, mesaj: PIEDICA_PENTRU_OM.cheie_necitita };
  }
  const chemare = chemareaPentru(plata, chei);

  const r0 = await intreabaStareaGp(chemare, String(plata.numar));
  if (r0.fel !== "stare") {
    const a0 = await aplicaRaspunsulServiciuluiGp(admin, cfg, plata, r0, "panou");
    if (a0.fel === "refuz" && a0.deChei) return { ok: false, mesaj: `${PIEDICA_PENTRU_OM.chei_refuzate} Rambursarea nu a plecat.` };
    if (a0.fel === "sarita" && cfg.serviciu_web === "nu") return { ok: false, mesaj: PIEDICA_PENTRU_OM.fara_serviciu };
    if (r0.fel === "eroare" && sensulEroriiLaIntrebareGp(r0.prcode) === "negasita") {
      await logError({ action: ACTIUNE, message: "GP webpay nu mai cunoaste o plata incasata", details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
      return { ok: false, mesaj: `GP webpay a răspuns că nu cunoaște plata aceasta, deși o arătase încasată. Nu am trimis nimic. Verifică plata: ${ref}.` };
    }
    return { ok: false, mesaj: `Nu am putut afla de la GP webpay starea plății (${r0.fel === "necunoscut" ? faraPunctLaCapat(r0.mesaj) : `PRCODE ${r0.prcode}`}). Nu am trimis nimic. Încearcă din nou peste câteva minute.` };
  }

  /* Ce a spus banca se aplica intai pe plata (si pe comanda), ca o rambursare facuta intre timp din portal sa nu astepte cronul. */
  await noteazaCeAAratatGpe(admin, cfg, { businessId: plata.business_id, versiune: cfg.versiune_chei, serviciuWeb: "da", verificata: true, actiune: ACTIUNE });
  const a = await aplicaCitireaGp(admin, plata, { state: r0.state, status: r0.status }, "panou");
  if (a.fel !== "aplicata") {
    return {
      ok: false,
      mesaj: a.fel === "nelamurita"
        ? `Răspunsul GP webpay despre plată nu se poate citi limpede (${faraPunctLaCapat(a.mesaj)}), deci nu am trimis nicio rambursare. Verifică plata: ${ref}.`
        : "Nu am putut aplica starea plății citită de la bancă (plata s-a schimbat chiar atunci, ori baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde.",
    };
  }
  const { data: proaspata, error: eP } = await admin.from("gpwebpay_plati").select("*").eq("id", plata.id).maybeSingle();
  if (eP || !proaspata) return { ok: false, mesaj: "Nu am putut citi plata (baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde." };
  let curenta = proaspata as RandPlata;
  const despreComanda = aComenzii ? "Comanda se marchează rambursată." : "Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.";
  if (curenta.stare !== "platita") return { ok: false, mesaj: `Banca nu arată plata ca încasată, deci nu am trimis nicio rambursare. Verifică plata: ${ref}.` };
  const intorsAcum = intorsDin(curenta);
  if (intorsAcum === "tot") return { ok: true, sumaBani: 0, deja: true, mesaj: `Banii acestei plăți au fost deja întorși. ${despreComanda}` };
  const status = statusIntregGp(r0.status);
  if (status !== "CAPTURED" || intorsAcum !== "nimic") {
    return {
      ok: false,
      mesaj: status === "PARTIAL_PAYMENT" || intorsAcum === "nestiut"
        ? `GP webpay arată plata încasată ori rambursată doar în parte, fără să spună cât a rămas, deci nu trimitem o rambursare din Edinio. Rambursează restul din portal: ${ref}.`
        : `GP webpay arată plata ${statusGpInCuvinte(r0.status)}, nu încasată întreagă, deci nu am trimis nicio rambursare. Verifică plata: ${ref}.`,
    };
  }
  const suma = Number(curenta.suma_bani);
  const n = numarulRambursariiGp(curenta.istoric);
  const messageId = n === null ? null : messageIdRambursariiGp(plata.id, n);
  if (!messageId) return { ok: false, mesaj: `Plata are deja prea multe rambursări pornite din Edinio. Rambursează-o din ${PORTAL_GPWEBPAY}.` };

  /*
   * Cererea se tine minte in istoric INAINTE de apel, pe randul neschimbat de la citirea de mai sus. Doua apasari
   * sosite deodata nu trec amandoua de aici (a doua gaseste randul miscat); registrul e a doua paza.
   */
  const { data: rezervat, error: eRez } = await admin.from("gpwebpay_plati")
    .update({ istoric: istoricCu(curenta.istoric, { la: new Date().toISOString(), fel: "rambursare_ceruta", id: messageId, suma_bani: suma }) })
    .eq("id", curenta.id).eq("updated_at", curenta.updated_at)
    .select("*");
  if (eRez || !rezervat || rezervat.length === 0) {
    return { ok: false, mesaj: "Plata s-a schimbat chiar acum (o altă verificare ori o altă rambursare). Nu am trimis nimic. Încearcă din nou peste câteva secunde." };
  }
  curenta = rezervat[0] as RandPlata;

  /* Refuzul cheilor vazut in apel se trateaza dupa registru, ca intrerupatorul sa nu atarne de soarta randului de registru. */
  const vazut: { refuzChei: string | null; chemata: boolean } = { refuzChei: null, chemata: false };
  const noteaza = async (fel: string, cod: string) => {
    const scris = await adaugaInIstoric(admin, curenta, { la: new Date().toISOString(), fel, id: messageId, ...(cod ? { cod } : {}) });
    if (scris) curenta = scris;
  };
  const r = await cuRegistru(
    admin,
    { businessId: plata.business_id, orderId: plata.order_id, fel: "rambursare", furnizor: "gpwebpay", cheie: cheieRambursariiGp(plata.id, messageId) },
    async () => {
      vazut.chemata = true;
      const rod = await ramburseazaLaGp(chemare, String(plata.numar), suma, messageId);
      if (rod.fel === "necunoscut") {
        await noteaza("rambursare_nesigura", rod.cod);
        /* Daca cererea a ajuns totusi, serviciul web o arata la intrebarea urmatoare: cronul intreaba la prima lui rulare. */
        await cereIntrebareCurand(admin, plata.id);
        /* Mesajul clientului poate veni fara punct („GP webpay a răspuns neașteptat: HTTP 503”): `propozitie` il incheie. */
        throw cuReferintaRamasa(eroareNesigura(`${propozitie(rod.mesaj)} Nu știm dacă rambursarea a ajuns la bancă. `
          + `Verifică plata înainte să încerci din nou: ${ref}.`), messageId);
      }
      if (rod.fel === "eroare") {
        const cod = codIntoarcereGp(rod.prcode, rod.srcode);
        const cuvinte = `${prcodeGpInCuvinte(rod.prcode)} (PRCODE ${rod.prcode}, SRCODE ${rod.srcode})`;
        if (sensulEroriiLaRambursareGp(rod.prcode) === "nestiut") {
          /* PRCODE 80 = messageId-ul a mai ajuns la GPE: poate executat. Ca si fara raspuns: nu stim. */
          await noteaza("rambursare_nesigura", cod);
          await cereIntrebareCurand(admin, plata.id);
          throw cuReferintaRamasa(eroareNesigura(`GP webpay a răspuns: ${cuvinte}. Nu știm dacă rambursarea s-a făcut. `
            + `Verifică plata înainte să încerci din nou: ${ref}.`), messageId);
        }
        if (rod.prcode === 11 || rod.prcode === 31) vazut.refuzChei = `GP webpay a respins cererea de rambursare: ${cuvinte}.`;
        await noteaza("rambursare_refuzata", cod);
        throw eroareRefuz(vazut.refuzChei
          ? `${PIEDICA_PENTRU_OM.chei_refuzate} Rambursarea nu a plecat.`
          : `GP webpay a refuzat rambursarea: ${cuvinte}. Banii nu au plecat. Încearcă din nou ori rambursează din ${PORTAL_GPWEBPAY}.`);
      }
      return { referinta: messageId, detalii: { suma_bani: suma, state: rod.state, status: rod.status, plata: plata.id } as never, valoare: rod };
    },
    verdictFurnizor,
  );
  if (vazut.refuzChei !== null) {
    await noteazaCheileRefuzateGp(admin, cfg, { businessId: plata.business_id, versiune: cfg.versiune_chei, raspuns: vazut.refuzChei, actiune: ACTIUNE, deUnde: "rambursare", plata });
  }
  /* Cererea tinuta minte mai sus n-a mai plecat: urma ei se inchide, ca sa nu para una ramasa fara raspuns. */
  if (!vazut.chemata) await noteaza("rambursare_oprita", r.fel === "deja" ? "deja_trimisa" : r.fel === "blocat" ? "registru_blocat" : "registru_cazut");
  if (r.fel === "blocat" || r.fel === "eroare") return { ok: false, mesaj: r.mesaj };
  if (r.fel === "deja") return { ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la bancă pentru această plată." };

  await noteaza("rambursare", statusIntregGp(r.valoare.status) || r.valoare.state);
  /*
   * Adevarul vine tot de la serviciul web: se intreaba din nou si se aplica pe regula comuna (`spuneBaniiIntorsi`),
   * aceeasi ca pentru o rambursare facuta din portal. O citire picata o lasa cronului.
   */
  const { data: recitita } = await admin.from("gpwebpay_plati").select("*").eq("id", plata.id).maybeSingle();
  if (recitita) curenta = recitita as RandPlata;
  const v = await intreabaSiAplicaGp(admin, cfg, curenta, "panou");
  if (v.fel === "aplicata" && v.intors === "tot") {
    return { ok: true, sumaBani: suma, deja: false, mesaj: `Am întors ${lei(suma)} prin ${NUME_GPWEBPAY}. ${despreComanda}` };
  }
  /* Banii trimisi nu se vad inca la serviciul web: cronul intreaba la prima lui rulare. */
  await cereIntrebareCurand(admin, plata.id);
  return {
    ok: true, sumaBani: suma, deja: false,
    mesaj: `Banca a primit rambursarea de ${lei(suma)}. `
      + (aComenzii ? "Comanda se marchează rambursată când GP webpay arată plata întoarsă (la următoarea verificare)." : despreComanda),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 7. CE MAI FACE CRONUL
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Inchide o plata ramasa deschisa: `expirata` (n-a mai fost platita) sau `eroare` (n-a pornit). Scriere conditionata
 * pe starea citita: o plata care intre timp s-a miscat nu se atinge.
 */
export async function inchidePlataDeschisaGp(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "stare" | "istoric">,
  stare: "expirata" | "eroare",
  motiv: string,
): Promise<boolean> {
  const la = new Date().toISOString();
  const { data, error } = await admin
    .from("gpwebpay_plati")
    .update({ stare, motiv, istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare }) })
    .eq("id", plata.id).eq("stare", plata.stare)
    .select("id");
  return !error && !!data && data.length > 0;
}

/**
 * ⚠⚠ FARA SERVICIU WEB, O PLATA A CAREI PAGINA A MURIT FARA INTOARCEREA CLIENTULUI E O PLATA NESTIUTA. Clientul poate
 * sa fi platit si sa fi inchis fereastra inainte de intoarcere: banii ar fi luati, iar comanda ar ramane neplatita.
 * Edinio nu are cum afla singur. Randul se inchide `expirata`, cu `MOTIV_FARA_INTOARCERE` (caseta platii ii spune
 * omului unde sa caute), iar comerciantul afla ADUNAT (`spuneFaraIntoarcereGp`). Un raspuns semnat adus mai tarziu de
 * client (`aplicaRezultatSemnatGp`) il face tot `platita`.
 *
 * ⚠ NU cat tine „reusit”-ul semnat (`succesulSemnatTine`): acela se aplica (`aplicaRezultatSemnatGp`), nu se inchide.
 */
export async function inchideFaraIntoarcereGp(admin: Admin, plata: RandPlata): Promise<boolean> {
  if (plata.stare !== "trimisa" && plata.stare !== "in_curs") return false;
  if (!plata.trimisa_la || !sesiuneaAMurit(plata) || succesulSemnatTine(plata)) return false;
  const la = new Date().toISOString();
  const { data, error } = await admin.from("gpwebpay_plati")
    .update({
      stare: "expirata",
      motiv: MOTIV_FARA_INTOARCERE,
      istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare: "expirata", motiv: "fara_intoarcere" }),
    })
    .eq("id", plata.id).eq("stare", plata.stare).eq("updated_at", plata.updated_at)
    .select("id");
  return !error && !!data && data.length > 0;
}

/** Cate zile in urma se cauta platile inchise fara intoarcere nespuse inca. */
const ZILE_FARA_INTOARCERE = 15;

/**
 * Comerciantul afla, ADUNAT, platile inchise fara intoarcerea clientului (`MOTIV_FARA_INTOARCERE`) despre care nu i
 * s-a spus inca: cel mult o veste la sase ore pe magazin, cu numerele comenzilor si ale platilor. Clientii care renunta
 * pe pagina bancii sunt multi; o veste pentru fiecare ar ingropa vestile care conteaza.
 *
 * ⚠ Fiecare plata se spune O SINGURA DATA: `semnal` „fara_intoarcere” se revendica (numai pe cele inca nespuse si
 * inca inchise) inainte de veste. Intoarce cate plati s-au spus.
 */
export async function spuneFaraIntoarcereGp(admin: Admin, businessId: string, actiune: string): Promise<number> {
  const { data: nespuse, error } = await admin.from("gpwebpay_plati")
    .select("id")
    .eq("business_id", businessId)
    .eq("stare", "expirata")
    .eq("motiv", MOTIV_FARA_INTOARCERE)
    .is("semnal", null)
    .gte("created_at", new Date(Date.now() - ZILE_FARA_INTOARCERE * 86_400_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(50);
  if (error || !nespuse || nespuse.length === 0) return 0;
  if (!(await consumaLimita(`gpwebpay-fara-intoarcere:${businessId}`, 1, 6 * 3600)).permis) return 0;
  const { data: luate, error: eL } = await admin.from("gpwebpay_plati")
    .update({ semnal: "fara_intoarcere" })
    .in("id", nespuse.map((x) => x.id))
    .eq("stare", "expirata")
    .is("semnal", null)
    .select("order_number, numar");
  if (eL || !luate || luate.length === 0) return 0;
  const lista = luate.slice(0, 10).map((x) => `comanda ${x.order_number} (Order number ${x.numar})`).join(", ")
    + (luate.length > 10 ? ` și încă ${luate.length - 10}` : "");
  await spuneMagazinului(admin, businessId, actiune,
    `${NUME_GPWEBPAY}: plăți de verificat în portal`,
    `${luate.length === 1 ? "Un client a primit pagina de plată" : `${luate.length} clienți au primit pagina de plată`}, dar nu s-au întors în magazin, `
      + `iar serviciul web GP webpay nu e pornit pentru contul tău, deci nu putem afla singuri dacă au plătit: ${lista}. `
      + `Caută-le în ${PORTAL_GPWEBPAY} după numărul comenzii (Order number). Dacă una e încasată, marchează comanda plătită din pagina ei; `
      + "de cele mai multe ori însă clientul a renunțat. "
      + `Ca Edinio să afle singur starea plăților, cere băncii să pornească serviciul web GP webpay pentru contul tău, apoi apasă „${BUTON_VERIFICA_LEGATURA_GPWEBPAY}” în Integrări > ${NUME_GPWEBPAY}.`,
    { motiv: "fara_intoarcere", comenzi: luate.slice(0, 20).map((x) => x.order_number) });
  return luate.length;
}

/**
 * Despre platile deschise ale unui magazin nu am putut afla nimic de ore bune (serviciul web nu raspunde, raspunsul nu
 * se intelege, cheile sunt respinse ori s-au schimbat de la pornirea lor). Comerciantul afla, cel mult o data pe zi,
 * ce comenzi are de verificat in portal.
 */
export async function spuneCaGpNuRaspunde(admin: Admin, businessId: string, comenzi: readonly string[], actiune: string): Promise<void> {
  const numere = [...new Set(comenzi.filter(Boolean))];
  if (numere.length === 0) return;
  if (!(await consumaLimita(`gpwebpay-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;
  const lista = numere.slice(0, 5).join(", ") + (numere.length > 5 ? ` și încă ${numere.length - 5}` : "");
  await spuneMagazinului(admin, businessId, actiune,
    `${NUME_GPWEBPAY}: plăți pe care nu le-am putut verifica`,
    `Nu am putut afla de la GP webpay ce s-a întâmplat cu ${numere.length === 1 ? `plata pornită pentru comanda ${lista}` : `plățile pornite pentru comenzile ${lista}`}, `
      + `deși au trecut mai bine de șase ore: serviciul web nu a răspuns limpede, ori cheile din Integrări > ${NUME_GPWEBPAY} sunt respinse ori s-au schimbat de atunci. `
      + `Caută plățile în ${PORTAL_GPWEBPAY}: dacă una e încasată, marchează comanda plătită din pagina ei; dacă e doar pre-autorizată, încaseaz-o întâi ${CUM_SE_INCASEAZA_GPWEBPAY}. `
      + "Întrebăm din nou singuri, de îndată ce banca ne răspunde.",
    { comenzi: numere.slice(0, 20) });
}
