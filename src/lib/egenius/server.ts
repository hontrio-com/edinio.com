/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din rute si din actiuni care
 * si-au verificat deja omul.
 */

import { randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { baniiSAuIntors } from "@/lib/plati/banii-s-au-intors";
import { cheieOperatie, cuRegistru, eAtarnata } from "@/lib/operatii/registru";
import { cuReferintaRamasa, eroareNesigura, eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice, formatPriceValue } from "@/lib/utils/format";
import {
  ETICHETA_OPERATIE_EGENIUS, MONEDA_EGENIUS, SESIUNE_PLATA_EGENIUS_MS,
  citesteConfigEgenius, egeniusGata, egeniusPoateChema, mediulEgenius, piedicaIntrebariiEgenius, secretulNotificarilorEgenius,
  type EgeniusConfig, type OperatieEgenius, type PiedicaIntrebareEgenius,
} from "./config";
import {
  PREFIX_RAMBURSARE_EGENIUS,
  adresaDeIntoarcereBunaEgenius, adresaDeNotificareBunaEgenius, corpulInitieriiEgenius, corpulRambursariiEgenius, idTranzactieiDeRambursare,
  type CorpInitiere,
} from "./cerere";
import {
  initiazaPlataEgenius, intreabaComandaEgenius, ramburseazaLaEgenius, refuzulOpresteAccesulEgenius,
  type CredentialeEgenius, type MotivRefuzInitiere,
} from "./client";
import {
  BUTON_VERIFICA_EGENIUS, BUTON_VERIFICA_LEGATURA_EGENIUS, CUM_SE_ELIBEREAZA_EGENIUS, CUM_SE_INCASEAZA_EGENIUS, CUM_SE_INTORC_BANII_EGENIUS,
  ETICHETA_FELUL_PLATII_EGENIUS, ETICHETA_NOTIFICARI_EGENIUS, PORTAL_EGENIUS,
  referintaPlatiiEgenius,
} from "./cuvinte";
import {
  citireaComenziiEgenius, hotarasteBaniiEgenius, inBani, intorsDupaCitire, soartaTranzactieiEgenius, stareaNegasiteiEgenius, statusEgeniusInCuvinte,
  toataIntoarsaEgenius, treceLaEgenius,
  type CitireEgenius, type ComandaEgenius, type DecizieBani, type InchidereEgenius, type MotivSemnal, type StarePlataEgenius,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["egenius_plati"]["Row"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/**
 * `valabila_pana` = pana cand trimitem NOI clientul pe pagina bancii: 30 de minute de la pornire (`interaction.timeout`,
 * cerut de noi). Pagina-punte o mai deschide, iar pornirea o mai refoloseste, numai cat mai sunt cel putin cinci.
 */
const MARJA_REFOLOSIRE_MS = 5 * 60_000;
/**
 * Cat mai poate trai pagina bancii dupa ultima clipa in care am deschis-o noi.
 *
 * ⚠ Referinta nu spune DE CAND numara banca cele 30 de minute: de la pornirea platii ori de cand i s-a aratat
 * clientului pagina. Luam cazul lung: clientul a deschis-o in ultima clipa ingaduita de noi si are de atunci inca 30
 * de minute, plus o marja (referinta: durata e „best effort”, o autentificare 3-D Secure inceputa nu e intrerupta).
 */
const PAGINA_MAI_TRAIESTE_MS = SESIUNE_PLATA_EGENIUS_MS + 5 * 60_000;
/** O plata „creata” mai tanara de atat e probabil inca in zbor (dublul clic): nu se porneste alta. */
const IN_ZBOR_MS = 60_000;
/** O tranzactie inceputa la banca (3-D Secure, raspuns asteptat) opreste o plata noua cel mult atat de la pornirea platii. */
const IN_CURS_OPRESTE_MS = 60 * 60_000;
/** Cate plati deschise ale aceleiasi comenzi se intreaba la banca inaintea unei plati noi (cele mai noi intai). */
const MAX_INTREBATE_LA_PORNIRE = 4;
/** Cat timp o plata deschisa cu soarta nestiuta opreste o plata noua pe aceeasi comanda. */
const NESTIUTA_OPRESTE_MS = 24 * 3600_000;
/**
 * Cat timp tine „pagina bancii i-a spus clientului ca plata a reusit”: in fereastra asta randul nu se inchide fara
 * bani si pe comanda nu se porneste alta plata (vezi `noteazaIntoarcereaEgenius`).
 */
const SUCCES_PAGINA_TINE_MS = 24 * 3600_000;
/** Dupa cat timp de la „reusit” fara niciun ban la banca afla si comerciantul. */
const SUCCES_FARA_BANI_DE_SPUS_MS = 15 * 60_000;

/* Motivele scrise pe plata le citeste comerciantul, in caseta comenzii: cu diacritice. */
const MOTIV_EXPIRATA = "Pagina de plată a expirat fără ca plata să fie făcută.";
const MOTIV_RENUNTATA = "Clientul s-a întors în magazin fără să plătească.";
/** Pornirea a murit inainte de raspunsul bancii (randul a ramas „creata”): il inchid pornirea urmatoare si cronul. */
export const MOTIV_PORNIRE_NEINCHEIATA = "Răspunsul băncii de la pornire nu a ajuns; clientul nu a primit pagina de plată.";
const MOTIV_ALTA_PORNIRE = "O altă pornire a plății acestei comenzi a ajuns prima la bancă; pe aceasta clientul nu a primit-o.";
const MOTIV_NERECITITA = "Plata nu a putut fi pregătită (baza de date nu a răspuns); clientul nu a primit pagina de plată.";
/**
 * Indexul unic partial din migratie (`order_id` unde `stare = 'creata'`): o singura plata in pregatire pe comanda.
 * Numele lui vine in mesajul erorii 23505 si spune CARE unicitate a cazut.
 */
const INDEX_IN_PREGATIRE = "egenius_plati_in_pregatire_idx";

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/**
 * `returnUrl`, `cancelUrl` si `timeoutUrl`: unde aduce banca clientul. La o plata reusita banca adauga
 * `resultIndicator`; el se compara numai, nu dovedeste nimic (`noteazaIntoarcereaEgenius`).
 */
export function adresaIntoarcerii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/egenius/intoarcere/${idPlata}`;
}

/** `order.notificationUrl`: unde ne da de veste banca despre tranzactiile platii (numai un semnal). */
export function adresaNotificarii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/egenius/notificare/${idPlata}`;
}

/**
 * Pagina NOASTRA de trecere spre banca. Banca nu da o adresa a paginii de plata: clientul ajunge acolo prin
 * biblioteca ei de JavaScript, care cere numai sesiunea. Pagina-punte o incarca si porneste plata.
 */
export function adresaPuntii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/egenius/plata/${idPlata}`;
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

/**
 * Adauga o intrare in istoricul platii fara sa calce ce a scris altcineva intre timp: scriere conditionata pe
 * `updated_at`, reluata pe randul proaspat (de cel mult trei ori). Intoarce randul scris, ori `null`.
 *
 * ⚠ DE CE RELUATA. Banca trimite o notificare chiar cand executa o rambursare, iar notificarea misca randul
 * (`notificata_la`): fara reluare, urma rambursarii s-ar pierde tocmai cand e mai probabil sa fie nevoie de ea.
 * Istoricul e urma pentru om, nu o regula despre bani: un esec aici nu opreste nimic.
 */
async function adaugaInIstoric(admin: Admin, plata: RandPlata, intrare: Record<string, Json>): Promise<RandPlata | null> {
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const { data, error } = await admin
      .from("egenius_plati")
      .update({ istoric: istoricCu(curenta.istoric, intrare) })
      .eq("id", curenta.id)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (!error && data && data[0]) return data[0] as RandPlata;
    const { data: proaspat } = await admin.from("egenius_plati").select("*").eq("id", curenta.id).maybeSingle();
    if (!proaspat) return null;
    curenta = proaspat as RandPlata;
  }
  return null;
}

/**
 * Cere ca plata sa fie intrebata la banca la urmatoarea rulare a cronului: pune semnul platilor „de intrebat”
 * (`notificata_la`, acelasi pe care il pune notificarea bancii). Il foloseste rambursarea pornita din panou al carei
 * rezultat nu se vede inca in totalurile bancii, ca adevarul sa nu astepte paza de la cateva ore.
 *
 * Scriere neconditionata, ca a notificarii: e numai un semn, iar o citire inceputa inaintea lui nu il sterge
 * (`aplicaCitireaEgenius`).
 */
async function cereIntrebareCurand(admin: Admin, idPlata: string): Promise<void> {
  await admin.from("egenius_plati").update({ notificata_la: new Date().toISOString() }).eq("id", idPlata);
}

/** Datele cu care se vorbeste cu banca despre O ANUMITA plata: ID-ul ei de comerciant si parola salvata acum. */
function credentialePentru(cfg: EgeniusConfig, plata: Pick<RandPlata, "merchant_id">): CredentialeEgenius {
  return { merchant_id: plata.merchant_id, api_password: cfg.api_password };
}

/**
 * Configurarea se potriveste cu plata? O plata pornita cu alt ID de comerciant nu se poate intreba cu datele de
 * acum: banca ar raspunde ca nu o cunoaste (un ID de test si unul real sunt conturi diferite). Atunci se sare, nu se
 * trag concluzii. Fara parola in clar nu se cheama banca deloc.
 *
 * ⚠ NICI CU DATELE DE ACCES REFUZATE (`acces_refuzat_la`): o parola pe care banca a refuzat-o nu se mai trimite pana
 * nu o scrie comerciantul din nou. E singura poarta prin care trece orice cerere despre o plata, deci e si locul
 * intrerupatorului.
 *
 * Regula insasi sta in `piedicaIntrebariiEgenius` (`config.ts`): aceeasi o citeste si caseta platii, ca sa-i spuna
 * omului DE CE nu poate intreba banca.
 */
export function configPotrivita(cfg: EgeniusConfig, plata: Pick<RandPlata, "merchant_id">): boolean {
  return piedicaIntrebariiEgenius(cfg, plata) === null;
}

/**
 * Clientul mai poate fi trimis pe pagina bancii a platii asteia? O intreaba pornirea (refolosirea paginii) si
 * pagina-punte (care altfel il intoarce in magazin): aceeasi regula, ca nimeni sa nu ajunga pe o pagina pe sfarsite.
 */
export function paginaBanciiSePoateDeschide(p: Pick<RandPlata, "valabila_pana" | "sesiune_id">, acum = Date.now()): boolean {
  return !!p.sesiune_id && !!p.valabila_pana && Date.parse(p.valabila_pana) - MARJA_REFOLOSIRE_MS > acum;
}

/**
 * Paginii de plata i-a trecut timpul: nimeni nu mai poate plati pe ea. Adica ultima deschidere ingaduita de noi
 * (`paginaBanciiSePoateDeschide`) plus cat mai poate trai pagina dupa aceea (`PAGINA_MAI_TRAIESTE_MS`): o ora de la
 * pornire. Pana atunci un rand fara bani nu se inchide „dupa timp”; iar dupa, cronul mai intreaba o vreme si randul
 * inchis. Un rand fara `valabila_pana` se socoteste de la scrierea lui.
 */
export function sesiuneaAMurit(p: Pick<RandPlata, "valabila_pana" | "created_at">, acum = Date.now()): boolean {
  const pana = p.valabila_pana ? Date.parse(p.valabila_pana) : Date.parse(p.created_at) + SESIUNE_PLATA_EGENIUS_MS;
  return Number.isFinite(pana) && acum > pana - MARJA_REFOLOSIRE_MS + PAGINA_MAI_TRAIESTE_MS;
}

/** Pagina bancii i-a spus clientului „reusit” de mai putin de o zi (vezi `noteazaIntoarcereaEgenius`). */
export function succesulPaginiiTine(p: Pick<RandPlata, "succes_pagina_la">, acum = Date.now()): boolean {
  return !!p.succes_pagina_la && acum - Date.parse(p.succes_pagina_la) < SUCCES_PAGINA_TINE_MS;
}

export type SursaStare = "intoarcere" | "cron" | "pornire" | "panou" | "notificare";

/**
 * Cu ce drept inchide citirea asta un rand fara bani (`InchidereEgenius`, in `stari.ts`):
 *
 *   - pagina bancii a spus „reusit” de mai putin de o zi: NIMIC nu se inchide (banii pot aparea; iar daca nu apar,
 *     e semn ca citim gresit raspunsul bancii, deci tocmai atunci nu se trag concluzii);
 *   - paginii i-a trecut timpul: se inchide daca nicio tranzactie care poate lua bani nu e nehotarata;
 *   - clientul s-a intors in magazin: se inchide daca la banca nimic nu e in curs;
 *   - altfel pagina e (poate) inca in mainile clientului: nu se inchide.
 */
export function felulInchiderii(
  p: Pick<RandPlata, "valabila_pana" | "created_at" | "succes_pagina_la">,
  sursa: SursaStare,
  acum = Date.now(),
): InchidereEgenius {
  if (succesulPaginiiTine(p, acum)) return "nu";
  if (sesiuneaAMurit(p, acum)) return "timp";
  return sursa === "intoarcere" ? "intoarcere" : "nu";
}

/** Cat stim ca s-a intors din plata: 0 = nimic; `null` = s-au intors bani si nu stim cat. */
function intorsulDin(plata: Pick<RandPlata, "intors_bani">): number | null {
  return plata.intors_bani === null || plata.intors_bani === undefined ? null : Number(plata.intors_bani);
}

/** Cel mai mare total LUAT vazut la banca pentru plata; `null` = banca n-a aratat niciodata bani luati. */
function incasatulDin(plata: Pick<RandPlata, "incasat_bani">): number | null {
  return plata.incasat_bani === null || plata.incasat_bani === undefined ? null : Number(plata.incasat_bani);
}

/**
 * Din plata s-au intors TOTI banii luati, din cate stim. O asemenea plata nu mai tine comanda (clientul poate plati
 * din nou) si nu mai are ce afla. „Nu stim cat s-a intors” NU e „toti”.
 */
export function intoarsaToata(plata: Pick<RandPlata, "stare" | "suma_bani" | "incasat_bani" | "intors_bani">): boolean {
  return plata.stare === "platita"
    && toataIntoarsaEgenius({ incasatBani: incasatulDin(plata) ?? Number(plata.suma_bani), intorsBani: intorsulDin(plata) });
}

async function proprietarul(admin: Admin, businessId: string): Promise<string | null> {
  const p = await proprietariiMagazinelor(admin, [businessId]);
  return p.get(businessId) ?? null;
}

type PlataDeSpus = Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number">;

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
    detalii: { plata: plata.id, ...detalii },
  });
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”, „1.234,50 lei”), nu „76.95 lei”. */
const lei = (bani: number) => formatPrice(bani / 100);

// ═══════════════════════════════════════════════════════════════════════════
// 0. DATELE DE ACCES: INTRERUPATORUL
// ═══════════════════════════════════════════════════════════════════════════

/** De unde a venit refuzul care a oprit platile: incepe vestea catre comerciant. */
type LoculRefuzului = "pornire" | "intrebare" | "verificare" | "rambursare";

/**
 * Vestea catre comerciant: platile prin UniCredit eGenius sunt oprite pana scrie din nou datele de acces.
 *
 * ⚠ NU SPUNE MAI MULT DECAT STIM. Ce raspunde banca la o parola gresita nu e masurat (clientul socoteste orice HTTP
 * 401 drept refuz al datelor de acces): vestea spune ca banca a refuzat CEREREA facuta cu datele din configurare si
 * da raspunsul ei, nu afirma ca parola e gresita.
 */
async function spuneCaPlatileSuntOprite(
  admin: Admin,
  p: { businessId: string; merchantId: string; raspuns: string; actiune: string; deUnde: LoculRefuzului; plata?: PlataDeSpus | null },
): Promise<void> {
  const nr = p.plata?.order_number;
  const cuCe = "banca a refuzat cererea făcută cu ID-ul de comerciant și parola API din configurare";
  const intamplare = p.deUnde === "pornire"
    ? `Un client a vrut să plătească${nr ? ` comanda ${nr}` : ""} prin UniCredit eGenius, dar ${cuCe}.`
    : p.deUnde === "intrebare"
      ? `Am vrut să aflăm de la UniCredit eGenius starea plății${nr ? ` comenzii ${nr}` : ""}, dar ${cuCe}.`
      : p.deUnde === "rambursare"
        ? `Am vrut să trimitem la UniCredit eGenius rambursarea plății${nr ? ` comenzii ${nr}` : ""}, dar ${cuCe}. Rambursarea NU a plecat.`
        : `La verificarea legăturii, ${cuCe}.`;
  const titlu = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";
  const mesaj = `${intamplare} ${p.raspuns} `
    + "Ca să nu trimitem la nesfârșit date de acces pe care banca le refuză, am oprit plățile prin UniCredit eGenius și verificarea plăților începute. "
    + "Scrie ID-ul de comerciant și parola API corecte în Integrări > UniCredit eGenius și salvează: totul repornește imediat ce banca le primește. "
    + `Dacă ai generat de curând altă parolă API în ${PORTAL_EGENIUS}, scrie-o pe cea nouă.`;
  const detalii = { mediu: mediulEgenius(p.merchantId), motiv: "acces_refuzat", deUnde: p.deUnde };
  if (p.plata) {
    await spune(admin, p.plata, p.actiune, titlu, mesaj, detalii);
    return;
  }
  await semnaleazaExpedierea(admin, {
    userId: await proprietarul(admin, p.businessId),
    businessId: p.businessId,
    tip: "plata",
    titlu,
    mesaj,
    actiune: p.actiune,
    detalii,
  });
}

/** Ce a scris baza dupa un refuz al datelor de acces. `scris: false` = baza nu a putut nota nimic. */
export type UrmaRefuzuluiEgenius = {
  scris: boolean;
  /** Chemarea asta a pus intrerupatorul pe configurarea salvata (numai ea ii scrie comerciantului). */
  opritAcum: boolean;
};

/**
 * ═══ INTRERUPATORUL: BANCA A REFUZAT O CERERE FACUTA CU DATELE SALVATE ═══
 *
 * Se cheama dupa ORICE raspuns al bancii socotit refuz al datelor de acces (`client.ts`: HTTP 401, la orice
 * operatie). De aici incolo nimic nu mai pleaca la banca cu datele astea, pana cand banca primeste o parola scrisa de
 * om. Regula si motivul ei: antetul din `config.ts`.
 *
 * 1. ⚠ `cfg` SE MARCHEAZA PE LOC, inaintea oricarei scrieri: cine il mai are in mana (bucla de la pornire, cronul,
 *    care tine o configurare pe magazin pentru toata rularea) nu mai trece de `configPotrivita`, chiar daca baza nu
 *    raspunde.
 * 2. Refuzul se noteaza in baza (`egenius_noteaza_refuz`): intrerupatorul se pune numai pe ACELASI ID de comerciant
 *    si pe ACEEASI versiune a datelor cu care s-a facut cererea. Un refuz sosit tarziu, pentru date pe care
 *    comerciantul tocmai le-a inlocuit, nu opreste datele noi.
 * 3. Comerciantul afla O DATA: numai chemarea care a pus intrerupatorul ii scrie. Daca baza nu poate nota, i se scrie
 *    oricum (cel mult o data la sase ore): fara intrerupator, tocmai atunci trebuie sa afle.
 */
export async function noteazaAccesulRefuzatEgenius(
  admin: Admin,
  cfg: EgeniusConfig,
  p: {
    businessId: string;
    /** Ce a raspuns banca, in cuvintele clientului nostru. */
    raspuns: string;
    actiune: string;
    deUnde: LoculRefuzului;
    plata?: PlataDeSpus | null;
  },
): Promise<UrmaRefuzuluiEgenius> {
  const versiune = cfg.versiune_acces;
  const merchantId = cfg.merchant_id;
  const raspuns = p.raspuns.slice(0, 300);
  cfg.acces_refuzat_la = new Date().toISOString();
  cfg.acces_refuzat_mesaj = raspuns;
  cfg.legatura_verificata = false;

  const { data, error } = await admin.rpc("egenius_noteaza_refuz", {
    p_business_id: p.businessId, p_merchant_id: merchantId, p_versiune: versiune, p_mesaj: raspuns,
  });
  const scris = !error && typeof data === "boolean";
  if (!scris) {
    await logError({
      action: p.actiune,
      message: `refuzul datelor de acces UniCredit eGenius nu s-a putut nota, deci intrerupatorul NU e pus: ${error?.message ?? "raspuns fara forma asteptata"}`,
      details: { mediu: mediulEgenius(merchantId) },
      businessId: p.businessId,
      severity: "critical",
    });
    /* Plafonul e al vestii ASTEIA (`:acces`): o veste de configurare spusa cu putin inainte nu o inghite. */
    if (!(await consumaLimita(`egenius-configurare:${p.businessId}:acces`, 1, 6 * 3600)).permis) return { scris: false, opritAcum: false };
  } else if (data !== true) {
    /* L-a pus altcineva cu o clipa inainte (si i-a scris comerciantului), ori datele au fost intre timp inlocuite. */
    return { scris: true, opritAcum: false };
  }
  await spuneCaPlatileSuntOprite(admin, { businessId: p.businessId, merchantId, raspuns, actiune: p.actiune, deUnde: p.deUnde, plata: p.plata });
  return { scris, opritAcum: scris };
}

/**
 * BANCA A PRIMIT datele de acces salvate (`egenius_noteaza_primire`): configurarea, daca e a aceluiasi ID, are
 * versiunea `versiune` si nu e oprita, se bifeaza verificata. Nu arunca si nu opreste nimic. Intrerupatorul NU se
 * sterge de aici: il sterge numai salvarea care scrie date primite de banca.
 */
export async function noteazaPrimireaEgenius(
  admin: Admin,
  p: { businessId: string; merchantId: string; versiune: string; actiune: string },
): Promise<void> {
  const { error } = await admin.rpc("egenius_noteaza_primire", {
    p_business_id: p.businessId, p_merchant_id: p.merchantId, p_versiune: p.versiune,
  });
  if (error) {
    await logError({
      action: p.actiune,
      message: `primirea datelor de acces UniCredit eGenius nu s-a putut nota (legatura a ramas nebifata): ${error.message}`,
      details: { mediu: mediulEgenius(p.merchantId) },
      businessId: p.businessId,
      severity: "error",
    });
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
/** Pagina bancii a spus „reusit”, iar banii nu se vad inca: clientul NU e lasat sa plateasca a doua oara. */
const REUSITA_IN_VERIFICARE = "Banca a anuntat ca plata acestei comenzi a reusit si o verificam acum. Nu plati din nou: daca in cateva minute comanda nu apare platita, scrie magazinului.";

/**
 * Porneste plata UniCredit eGenius a unei comenzi si intoarce adresa paginii NOASTRE de trecere spre banca
 * (`adresaPuntii`).
 *
 * ⚠ RANDUL SE SCRIE INAINTEA APELULUI („creata”). Id-ul lui e `order.id` trimis bancii si intra in adresa de
 * intoarcere, deci plata se poate intreba la banca oricand, chiar daca raspunsul de la pornire se pierde. Sesiunea
 * primita se scrie INAINTE ca omul sa fie trimis la plata: fara ea pagina-punte nu are ce porni.
 *
 * ⚠ DUBLUL CLIC SI INTOARCEREA DIN PAGINA BANCII nu fac o a doua plata: o plata inca deschisa, pe aceeasi suma, cu
 * acelasi ID de comerciant si acelasi fel de tranzactie, cu pagina inca vie, se REFOLOSESTE (dupa ce o intrebam la
 * banca). Doua pagini de plata vii pe aceeasi comanda inseamna un client care poate plati de doua ori.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA NU AJUNG AMANDOUA LA BANCA. Refolosirea de mai sus e o citire urmata de o
 * scriere: doua cereri sosite deodata citesc amandoua „nicio plata deschisa” si ar porni fiecare cate o sesiune
 * (gasit la ING WebPay, la proba pe simulator din 06.12.2026). Le desparte BAZA, nu ceasul:
 *   1. indexul unic `egenius_plati_in_pregatire_idx` ingaduie o singura plata „creata” pe comanda: a doua scriere
 *      cade (23505), iar pornirea ei se opreste cu „se pregateste”;
 *   2. dupa scriere, platile comenzii se RECITESC: una pe care n-o stiam (o pornire care a apucat sa termine intre
 *      citirea si scrierea mea, cat am asteptat eu banca) are deja pagina ei, deci ma opresc;
 *   3. un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere (altfel
 *      indexul ar tine comanda fara plata pana la cron). Daca nu se lasa inchis, pornirea se opreste.
 *
 * ⚠⚠ O PLATA NOUA NU SE PORNESTE CAT SOARTA UNEIA MAI VECHI E NESTIUTA. Inaintea unei plati noi se intreaba FIECARE
 * plata inca deschisa a comenzii: platita ori pre-autorizata = clientul merge la confirmare; ceva in curs la banca =
 * asteapta; fara raspuns = nu se porneste alta (cel mult o zi de la pornirea ei). Altfel clientul ar putea plati a
 * doua oara o comanda deja platita.
 *
 * ⚠⚠ NICI CAT PAGINA BANCII A SPUS „REUSIT” SI BANII NU SE VAD (`succes_pagina_la`, cel mult o zi): omului caruia
 * banca i-a spus ca a platit nu i se deschide o a doua pagina de plata.
 */
export async function pornestePlataEgenius(
  admin: Admin,
  p: { orderId: string; businessId: string },
): Promise<RezultatPornire> {
  const ACTIUNE = "egenius/start";
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("egenius_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug, business_name, store_name").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: ACTIUNE, message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (!order) return { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." };
  /*
   * Plafonul DURABIL pe COMANDA (nu pe magazin: o cheie pe magazin ar lasa pe oricine sa blocheze plata tuturor
   * cumparatorilor lui), consumat abia dupa ce stim ca comanda exista, ca tabela de limite sa nu se umple cu chei
   * inventate. Refolosirea paginii deschise face ca reincercarile cinstite sa nu creeze plati noi; plafonul opreste
   * buclele.
   */
  if (!(await consumaLimita(`pay-start:${order.id}`, 8, 3600)).permis) {
    return { ok: false, status: 429, mesaj: "Ai incercat de prea multe ori sa platesti aceasta comanda. Incearca din nou peste o ora sau scrie magazinului." };
  }
  if (order.payment_method !== "egenius") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata prin UniCredit eGenius." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  }
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.egenius_config ?? null;
  if (!egeniusGata(raw)) return { ok: false, status: 400, mesaj: "Plata prin UniCredit eGenius nu este disponibila la acest magazin." };
  if (!egeniusPoateChema(raw)) {
    /* Serverul citeste cu cheia de serviciu, deci parola trebuia sa vina decriptata. Textul cifrat nu pleaca la banca. */
    await logError({ action: ACTIUNE, message: "parola API UniCredit eGenius a ajuns nedecriptata la server; plata nu se porneste", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  const cfg = citesteConfigEgenius(raw);
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0) return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  const mediu = mediulEgenius(cfg.merchant_id);
  const credentiale: CredentialeEgenius = { merchant_id: cfg.merchant_id, api_password: cfg.api_password };

  const { data: existente, error: eE } = await admin
    .from("egenius_plati")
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
   * O plata deja facuta ori pre-autorizata (comanda poate fi inca nemarcata: cronul n-a ajuns la ea, ori suma s-a
   * schimbat) nu se mai porneste o data: clientul merge pe pagina de confirmare, nu la o a doua plata.
   *
   * ⚠ AFARA DE CEA DIN CARE S-AU INTORS TOTI BANII: o plata nelegata de comanda, intoarsa de comerciant, nu mai tine
   * comanda, iar clientul trebuie sa poata plati din nou. Se judeca dupa ce STIM (`intors_bani`): intoarsa doar in
   * parte, ori cu suma nestiuta, plata ramane oprita.
   */
  const confirmare = biz?.slug ? adreseleConfirmarii(biz.slug, order.id).reusita : null;
  const laConfirmare = (): RezultatPornire => (confirmare ? { ok: true, adresa: confirmare } : { ok: false, status: 409, mesaj: DEJA_FACUTA });
  if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();
  if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  /*
   * Platile de judecat inaintea uneia noi: cele inca deschise si, pe langa ele, cele INCHISE fara bani despre care
   * pagina bancii i-a spus clientului „reusit” in ultima zi (o plata inchisa dupa timp, la care clientul s-a intors
   * apoi cu semnul reusitei). Nici peste ele nu se porneste alta plata.
   */
  const deschisa = (x: RandPlata) => x.stare === "trimisa" || x.stare === "in_curs";
  const deJudecat = lista.filter((x) => !!x.sesiune_id
    && (deschisa(x) || ((x.stare === "expirata" || x.stare === "respinsa") && succesulPaginiiTine(x))));
  const deIntrebat = deJudecat.filter((x) => configPotrivita(cfg, x)).slice(0, MAX_INTREBATE_LA_PORNIRE);
  /*
   * ⚠ „REUSIT” PE PAGINA BANCII, FARA BANI VAZUTI, PE O PLATA PE CARE NU O PUTEM INTREBA ACUM (alt ID de comerciant
   * intre timp, ori prea multe plati deschise): nu se porneste alta plata peste ea.
   */
  if (deJudecat.some((x) => succesulPaginiiTine(x) && !deIntrebat.includes(x))) {
    return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
  }
  for (const x of deIntrebat) {
    const varsta = Date.now() - Date.parse(x.created_at);
    const refolosibila = deschisa(x) && Number(x.suma_bani) === sumaBani && x.operatie === cfg.operatie && paginaBanciiSePoateDeschide(x);
    const r = await intreabaSiAplicaEgenius(admin, cfg, x, "pornire");
    if (r.fel === "refuz" && r.deAcces) {
      /*
       * ⚠⚠ DUPA UN REFUZ DE ACCES NU SE MAI FACE NICIO CERERE: nici pentru celelalte plati deschise ale comenzii,
       * nici pornirea unei plati noi. Intrerupatorul e pus deja (`intreabaSiAplicaEgenius`). Clientul nu e trimis
       * nici pe pagina veche, chiar daca mai traieste: o plata facuta acolo n-am mai putea-o confirma.
       */
      return { ok: false, status: 502, mesaj: NEPORNITA };
    }
    if (r.fel !== "aplicata") {
      /* Nu stim ce s-a intamplat cu plata asta (banca n-a raspuns ori a refuzat intrebarea, raspuns neinteles, baza). */
      if (succesulPaginiiTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
      /* ⚠ Un raspuns care se contrazice (bani posibili) nu trimite omul nici pe pagina veche: intai se lamureste. */
      if (r.fel !== "nelamurita" && refolosibila) return { ok: true, adresa: adresaPuntii(x.id) };
      if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };
      continue;
    }
    if (r.stare === "preautorizata") return laConfirmare();
    if (r.stare === "platita") {
      if (!toataIntoarsaEgenius({ incasatBani: r.incasat ?? Number(x.suma_bani), intorsBani: r.intors })) return laConfirmare();
      continue;
    }
    /* Fara bani la banca. Cat tine „reusit”-ul paginii, nici refolosirea paginii, nici o plata noua. */
    if (succesulPaginiiTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };
    if (r.stare === "trimisa" || r.stare === "in_curs") {
      if (refolosibila) return { ok: true, adresa: adresaPuntii(x.id) };
      /* Ceva e in curs la banca (3-D Secure in alta fereastra, un raspuns asteptat): o plata noua acum ar putea fi a doua. */
      if (r.stare === "in_curs" && varsta < IN_CURS_OPRESTE_MS) return { ok: false, status: 409, mesaj: IN_VERIFICARE };
    }
    /* Respinsa, neterminata, ori neplatita cu pagina pe sfarsite, pe alta suma ori cu alt fel de tranzactie: nu opreste o plata noua. */
  }

  // ─── O plata noua ─────────────────────────────────────────────────────────
  /*
   * ⚠ ADRESA DE INTOARCERE SE JUDECA INAINTE DE A SCRIE CEVA. Una gresita e o problema a PLATFORMEI
   * (`NEXT_PUBLIC_APP_URL`), nu a comenzii: opreste toate platile eGenius pana e reparata. Se spune deci ca atare
   * (503, urma critica). Numai `next dev` ingaduie masina proprie pe http: orice build (productie, previzualizare)
   * are NODE_ENV „production” si cere https.
   */
  const ingaduieIntoarcereaLocala = process.env.NODE_ENV === "development";
  const id = randomUUID();
  if (!adresaDeIntoarcereBunaEgenius(adresaIntoarcerii(id), ingaduieIntoarcereaLocala)) {
    await logError({ action: ACTIUNE, message: "adresa de intoarcere a platformei nu e o adresa https (NEXT_PUBLIC_APP_URL): nicio plata UniCredit eGenius nu poate porni", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  /*
   * Adresa de notificare pleaca numai cand magazinul primeste notificari (are secretul lor) si numai pe https. In
   * dezvoltare, pe masina proprie, nu exista o adresa https: plata porneste fara ea (starea se afla oricum intreband).
   */
  const notificare = secretulNotificarilorEgenius(cfg) && adresaDeNotificareBunaEgenius(adresaNotificarii(id)) ? adresaNotificarii(id) : null;
  let corp: CorpInitiere;
  try {
    corp = corpulInitieriiEgenius({
      operatie: cfg.operatie,
      sumaBani,
      adresaIntoarcere: adresaIntoarcerii(id),
      adresaNotificare: notificare,
      numarComanda: order.order_number,
      numeMagazin: biz?.store_name || biz?.business_name || "",
      idPlata: id,
      ingaduieIntoarcereaLocala,
    });
  } catch (e) {
    await logError({ action: ACTIUNE, message: `cererea catre banca nu s-a putut alcatui: ${(e as Error).message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  }
  /*
   * ⚠ RANDURILE „creata” RAMASE DE LA PORNIRI MOARTE se inchid acum (cele tinere au oprit pornirea mai sus). Functia
   * lor a murit inainte de raspunsul bancii, deci clientul n-a primit nicio pagina; lasate asa, indexul unic ar tine
   * comanda fara plata pana le inchide cronul. Scrierea e conditionata de stare: daca randul nu se lasa inchis (baza
   * a cazut, ori pornirea aceea tocmai a terminat), NU mergem mai departe peste el.
   */
  for (const x of lista) {
    if (x.stare === "creata" && !(await inchidePlataDeschisaEgenius(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA))) {
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
  }
  const { data: scrisa, error: eI } = await admin
    .from("egenius_plati")
    .insert({
      id,
      business_id: order.business_id,
      order_id: order.id,
      order_number: order.order_number,
      mediu,
      merchant_id: cfg.merchant_id,
      operatie: cfg.operatie,
      suma_bani: sumaBani,
      moneda: MONEDA_EGENIUS,
      stare: "creata",
    })
    .select("*")
    .single();
  if (!scrisa) {
    if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {
      /* Alta pornire a aceleiasi comenzi a scris prima: ea merge la banca, aceasta se opreste. Nimic de consemnat. */
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
    await logError({ action: ACTIUNE, message: `plata nu s-a putut scrie: ${eI?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const plata = scrisa as RandPlata;

  /*
   * ⚠⚠ RECITIREA DE DUPA SCRIERE (capul functiei, pct. 2). Cat timp randul meu e „creata”, nicio alta pornire a
   * comenzii nu mai poate scrie; ce a scris vreuna INAINTE de mine si n-am vazut la prima citire apare acum. Cele mai
   * noi `lista.length + 1` randuri sunt al meu si cele stiute: orice alt id e o plata pe care n-am judecat-o, deci
   * la banca nu mai pleaca nimic. Clientul reia, iar pornirea urmatoare o vede si o judeca (o intreaba, o refoloseste).
   */
  const stiute = new Set(lista.map((x) => x.id));
  const { data: acum, error: eR } = await admin
    .from("egenius_plati")
    .select("id")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(lista.length + 1);
  if (eR || !acum) {
    await inchidePlataDeschisaEgenius(admin, plata, "eroare", MOTIV_NERECITITA);
    await logError({ action: ACTIUNE, message: `platile comenzii nu s-au putut reciti dupa scriere: ${eR?.message ?? "fara raspuns"}`, details: { orderId: order.id, plata: id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (acum.some((x) => x.id !== id && !stiute.has(x.id))) {
    await inchidePlataDeschisaEgenius(admin, plata, "eroare", MOTIV_ALTA_PORNIRE);
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const r = await initiazaPlataEgenius(credentiale, corp);
  const la = new Date().toISOString();

  if (r.fel === "creata") {
    const { data: scrise, error } = await admin
      .from("egenius_plati")
      .update({
        stare: "trimisa",
        sesiune_id: r.sessionId,
        indicator_succes: r.indicator,
        valabila_pana: new Date(Date.now() + SESIUNE_PLATA_EGENIUS_MS).toISOString(),
        istoric: [{ la, fel: "inregistrata", stare: "trimisa" }],
      })
      .eq("id", plata.id).eq("stare", "creata")
      .select("id");
    if (error || !scrise || scrise.length === 0) {
      /*
       * ⚠ SESIUNEA SE SCRIE INAINTE SA TRIMITEM OMUL LA PLATA: pagina-punte o citeste din rand. Fara ea omul n-ar avea
       * ce plati; mai bine o pornire refuzata, pe care o reia imediat. Sesiunea ramasa la banca nu a ajuns la nimeni.
       */
      await logError({ action: ACTIUNE, message: `raspunsul bancii nu s-a scris: ${error?.message ?? "randul nu mai era «creata»"}`, details: { orderId: order.id, plata: plata.id }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
    return { ok: true, adresa: adresaPuntii(plata.id) };
  }

  await admin.from("egenius_plati").update({
    stare: "eroare",
    motiv: r.mesaj.slice(0, 500),
    istoric: [{ la, fel: r.fel, status: r.status, cod: r.cod }],
  }).eq("id", plata.id).eq("stare", "creata");

  await logError({
    action: ACTIUNE,
    message: `${r.fel === "refuz" ? `banca a refuzat pornirea platii (${r.motiv})` : "raspuns necunoscut de la banca"}: ${r.mesaj}`,
    details: { orderId: order.id, plata: plata.id, status: r.status, cod: r.cod, mediu },
    businessId: p.businessId,
    severity: r.fel === "refuz" ? "critical" : "error",
  });
  if (r.fel === "refuz") {
    const motiv = r.motiv;
    if (refuzulOpresteAccesulEgenius(motiv)) {
      /* ⚠ Refuz al datelor de acces: intrerupatorul. Nicio alta cerere nu mai pleaca la banca pana nu scrie comerciantul datele din nou. */
      await noteazaAccesulRefuzatEgenius(admin, cfg, { businessId: p.businessId, raspuns: r.mesaj, actiune: ACTIUNE, deUnde: "pornire", plata });
    } else if ((await consumaLimita(`egenius-configurare:${p.businessId}:${motiv}`, 1, 6 * 3600)).permis) {
      /*
       * ⚠ ORICE ALT REFUZ AL PORNIRII SE SPUNE COMERCIANTULUI: cat tine, clientii nu pot plati, iar el n-ar afla decat
       * din vanzarile pierdute. O data la sase ore PENTRU FIECARE MOTIV (un singur plafon pe magazin ar inghiti vestea
       * noua de dupa o schimbare care n-a reparat nimic; lectia de la ING WebPay, 06.12.2026).
       */
      const [titlu, mesaj] = vesteaDeConfigurare(motiv, r.mesaj, cfg.operatie, order.order_number);
      await spune(admin, plata, ACTIUNE, titlu, mesaj, { cod: r.cod, mediu, motiv });
    }
  }
  return { ok: false, status: 502, mesaj: NEPORNITA };
}

/**
 * Ce i se spune comerciantului cand banca refuza pornirea platii din alt motiv decat datele de acces (pentru ele e
 * intrerupatorul, `noteazaAccesulRefuzatEgenius`). Cu diacritice: e pentru panou.
 *
 * ⚠ NUMELE CAMPULUI SI AL BUTONULUI SUNT CELE DIN PAGINA DE CONFIGURARE (`EgeniusConfigClient`), litera cu litera:
 * omul le cauta dupa ce citeste vestea. Proba de recensamant le tine legate.
 */
function vesteaDeConfigurare(motiv: Exclude<MotivRefuzInitiere, "credentiale">, raspuns: string, operatie: OperatieEgenius, nr: string): [string, string] {
  /* Refuzurile care tin de configurare opresc TOATE platile; cele fara cauza stiuta pot fi ale unei singure comenzi. */
  const pana = "Până atunci, clienții nu pot plăti prin UniCredit eGenius.";
  const dacaSeRepeta = "Dacă se întâmplă și la alte comenzi, clienții nu pot plăti prin UniCredit eGenius până se lămurește.";
  switch (motiv) {
    case "operatie":
      return ["UniCredit eGenius: felul plății ales nu e primit de bancă",
        `Un client a vrut să plătească prin UniCredit eGenius, dar banca a refuzat felul plății din configurare (${ETICHETA_OPERATIE_EGENIUS[operatie]}). `
        + `În Integrări > UniCredit eGenius apasă „${BUTON_VERIFICA_LEGATURA_EGENIUS}” ca să afli ce îngăduie contul tău, apoi alege la „${ETICHETA_FELUL_PLATII_EGENIUS}” ce îngăduie banca, `
        + `ori cere băncii să-l deschidă pe celălalt. ${raspuns} ${pana}`];
    case "moneda":
      return ["UniCredit eGenius: contul nu primește plăți în lei",
        "Un client a vrut să plătească prin UniCredit eGenius, dar banca a refuzat moneda (RON): contul tău de comerciant nu e deschis pentru plăți în lei. "
        + `Cere băncii să îl deschidă pentru RON. ${raspuns} ${pana}`];
    case "notificare":
      return ["UniCredit eGenius: banca nu primește adresa de notificare",
        "Un client a vrut să plătească prin UniCredit eGenius, dar banca a refuzat adresa de notificare trimisă odată cu plata: "
        + `notificările nu sunt pornite (ori sunt pornite altfel) în ${PORTAL_EGENIUS}. Pornește-le acolo, ori debifează „${ETICHETA_NOTIFICARI_EGENIUS}” în Integrări > UniCredit eGenius și salvează: `
        + `plățile merg și fără notificări, fiindcă Edinio întreabă banca singur. ${raspuns} ${pana}`];
    case "respinsa":
      return ["UniCredit eGenius a respins pornirea unei plăți",
        `Un client a vrut să plătească comanda ${nr} prin UniCredit eGenius, dar banca a respins cererea din motive de securitate (de pildă o restricție pusă pe contul tău de comerciant). `
        + `Cere băncii să verifice de ce respinge cererile venite de la Edinio. ${raspuns} ${dacaSeRepeta}`];
    case "date":
      return ["UniCredit eGenius a refuzat pornirea unei plăți",
        `Un client a vrut să plătească comanda ${nr} prin UniCredit eGenius, dar banca a refuzat cererea de pornire a plății. ${raspuns} `
        + `${dacaSeRepeta} Scrie-ne: e posibil să fie nevoie de o schimbare la noi ori în contul tău de la bancă.`];
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. STAREA PLATII (intoarcerea clientului, cronul, notificarea, butonul din panou)
// ═══════════════════════════════════════════════════════════════════════════

const ACTIUNEA_SURSEI: Record<SursaStare, string> = {
  intoarcere: "egenius/intoarcere",
  cron: "egenius-reconciliere",
  pornire: "egenius/start",
  panou: "egenius/panou",
  notificare: "egenius/notificare",
};

export type RezultatAplicare =
  | {
    fel: "aplicata";
    stare: StarePlataEgenius;
    decizie: DecizieBani["fel"];
    /** Cat stim ca s-a intors din plata, dupa citirea asta (0 = nimic; `null` = nu stim cat). */
    intors: number | null;
    /** Cel mai mare total luat vazut la banca, dupa citirea asta; `null` = banca n-a aratat niciodata bani luati. */
    incasat: number | null;
    /**
     * Citirea asta a schimbat ce stim despre banii intorsi: bani intorsi pe care nu-i stiam, ori „nimic intors” dupa
     * un „nu stim cat” (o rambursare ori o anulare inceputa a cazut).
     */
    intorsSchimbat: boolean;
  }
  /**
   * Banca a raspuns, dar raspunsul nu ajunge pentru o hotarare (se contrazice, ii lipsesc totalurile): pe plata nu
   * s-a schimbat nimic. NU e tacerea bancii, dar plata ramane neverificata.
   */
  | { fel: "nelamurita"; mesaj: string }
  /** Baza n-a raspuns ori o marcare a picat: intrebarea trebuie reluata. */
  | { fel: "reincearca"; mesaj: string };

/** Un raspuns neinteles se scrie in jurnal cel mult o data la sase ore pe plata (cronul o intreaba la fiecare rulare). */
async function noteazaNelamurita(plata: Pick<RandPlata, "id" | "business_id" | "stare">, actiune: string, mesaj: string, grav: boolean): Promise<void> {
  if (!(await consumaLimita(`egenius-nelamurit:${plata.id}`, 1, 6 * 3600)).permis) return;
  await logError({
    action: actiune,
    message: `raspunsul UniCredit eGenius despre plata nu ajunge pentru o hotarare: ${mesaj}`,
    details: { plata: plata.id, stare: plata.stare },
    businessId: plata.business_id,
    severity: grav ? "critical" : "error",
  });
}

/* Doua valori numerice ale unui rand (ori `null`), comparate ca numere: baza le poate da si ca text. */
const aceeasiSuma = (a: number | string | null | undefined, b: number | string | null | undefined): boolean =>
  (a === null || a === undefined ? null : Number(a)) === (b === null || b === undefined ? null : Number(b));

/**
 * Randul a aflat ceva de la banca intre doua versiuni ale lui? Campurile de aici le scrie numai o citire aplicata (ori
 * o inchidere): semnele (`notificata_la`, `succes_pagina_la`), `semnal` si istoricul nu sunt cunoastere despre bani.
 */
function aAflatCeva(proaspat: RandPlata, tinut: RandPlata): boolean {
  return proaspat.stare !== tinut.stare
    || !aceeasiSuma(proaspat.incasat_bani, tinut.incasat_bani)
    || !aceeasiSuma(proaspat.autorizat_bani, tinut.autorizat_bani)
    || !aceeasiSuma(proaspat.intors_bani, tinut.intors_bani)
    || proaspat.status_banca !== tinut.status_banca
    || proaspat.cod_refuz !== tinut.cod_refuz;
}

/**
 * ⚠⚠ UN RASPUNS AL BANCII POATE FI MAI VECHI DECAT RANDUL PESTE CARE AJUNGE. Doi cititori intreaba banca deodata
 * (intoarcerea clientului si notificarea, cronul si butonul din panou); cel care a intrebat PRIMUL poate scrie AL
 * DOILEA. Raspunsul lui nu arata ce a aflat celalalt, iar regula citeste lipsa banilor ca pe o veste: „nimic luat pe
 * un rand platit” = banii s-au intors; „zero intors, limpede” = sterge „nu stim cat”; „nimic in curs” = inchide.
 *
 * Cat randul e cel TINUT in mana cand am intrebat banca (scrierea e conditionata de `updated_at`), raspunsul nostru e
 * mai nou decat tot ce stie randul, deci lipsa chiar e o veste. Dupa o ciocnire, pe un rand care a aflat intre timp
 * altceva, nu mai stim care raspuns e cel nou. Atunci se aplica numai un raspuns care arata CEL PUTIN banii pe care ii
 * stie randul; altfel nu se aplica nimic si se intreaba din nou (cine intreaba data viitoare tine randul proaspat).
 */
function raspunsulPoateFiMaiVechi(proaspat: RandPlata, tinut: RandPlata, c: ComandaEgenius): boolean {
  if (!aAflatCeva(proaspat, tinut)) return false;
  const inc = c.incasatBani ?? 0;
  const aut = c.autorizatBani ?? 0;
  /* Un raspuns fara niciun ban nu trage nicio concluzie peste un rand care a aflat ceva cat il asteptam. */
  if (inc <= 0 && aut <= 0) return true;
  if (proaspat.stare === "platita" && inc <= 0) return true;
  if (inc < (incasatulDin(proaspat) ?? 0)) return true;
  const intors = intorsulDin(proaspat);
  /*
   * Randul tine „nu stim cat s-a intors” si a aflat ceva cat asteptam: o suma limpede de-a noastra l-ar sterge fara sa
   * stim ca e mai noua (un zero vechi ar spune „nu s-a intors nimic” chiar cand o rambursare e in curs).
   */
  if (intors === null) return true;
  return (c.rambursatBani ?? 0) < intors;
}

const RASPUNS_MAI_VECHI = "plata a aflat altceva de la banca in timpul intrebarii; raspunsul acesta poate fi mai vechi, deci nu se aplica";

/**
 * Aplica pe o plata comanda citita de la banca (`RETRIEVE ORDER`), apoi face ce cere regula despre bani
 * (`hotarasteBaniiEgenius`).
 *
 * ⚠ RANDUL SE SCRIE INAINTE DE EFECTE, cu doua conditii in `WHERE`: starea si `updated_at` citite. Doua citiri
 * sosite deodata (intoarcerea clientului, notificarea, cronul) nu pot scrie amandoua peste aceeasi citire; a doua
 * reciteste si se aplica peste prima. Starea se socoteste din nou la fiecare incercare, fata de randul proaspat
 * (`citireaComenziiEgenius` vrea sa stie ce stia randul inainte). ⚠ Numai daca raspunsul nu poate fi mai VECHI decat
 * ce a aflat randul intre timp (`raspunsulPoateFiMaiVechi`): altfel nu se aplica, se intreaba din nou.
 *
 * ⚠ BANII INTORSI SI CONTESTATIA SE TIN MINTE IN ACEEASI SCRIERE: numai cine a scris cresterea o spune comerciantului,
 * o singura data. Daca vestea nu se poate duce la capat (baza cazuta), cresterea se da inapoi, ca citirea urmatoare
 * s-o reia.
 *
 * ⚠ REGULA DESPRE BANI SE REIA la fiecare citire a unei plati intrate, nu doar la prima: daca marcarea comenzii a
 * picat, citirea urmatoare o reia (`finalizeazaPlataComenzii` e idempotenta). Ce se spune omului se tine minte in
 * `semnal`: acelasi motiv nu se spune de doua ori, oricate citiri ar urma.
 *
 * ⚠ SEMNUL NOTIFICARII (`notificata_la`) SE STERGE NUMAI DACA E CEL VAZUT INAINTE DE A INTREBA BANCA (`plata`, randul
 * primit): o notificare sosita cat asteptam raspunsul vorbeste despre ceva ce raspunsul poate nu cuprinde, deci
 * ramane de intrebat.
 */
export async function aplicaCitireaEgenius(
  admin: Admin,
  plata: RandPlata,
  comanda: ComandaEgenius,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataEgenius;
    const inchide = felulInchiderii(curenta, sursa);
    const rc = citireaComenziiEgenius(comanda, {
      sumaCerutaBani: Number(curenta.suma_bani),
      inchide,
      inainte: { stare: anterioara, incasatBani: incasatulDin(curenta) },
    });
    if (rc.fel === "nelamurit") {
      await noteazaNelamurita(curenta, actiune, rc.mesaj, anterioara === "platita" || anterioara === "preautorizata");
      return { fel: "nelamurita", mesaj: rc.mesaj };
    }
    const citire = rc.citire;
    const stare = treceLaEgenius(anterioara, citire.stare);
    /* Citirea spune chiar starea in care am ajuns (nu una intarziata, pe care o stare finala a batut-o deja). */
    const laZi = stare === citire.stare;
    const cuBani = laZi && stare === "platita";
    const intorsVechi = intorsulDin(curenta);
    const intorsNou = cuBani ? intorsDupaCitire(intorsVechi, citire.intorsBani) : "neschimbat";
    const contestataNoua = cuBani && citire.contestatie && !curenta.contestata;
    /* `incasat_bani` tine cel mai MARE total luat vazut: un total care scade e o incasare anulata, nu o corectie. */
    const incasatVechi = incasatulDin(curenta);
    const incasatCreste = laZi && citire.incasatBani > (incasatVechi ?? 0);
    const autorizatSchimbat = laZi && citire.autorizatBani !== (curenta.autorizat_bani === null ? 0 : Number(curenta.autorizat_bani));
    const statusNou = comanda.status || null;
    const statusSchimbat = laZi && statusNou !== curenta.status_banca;
    const codNou = citire.motiv || null;
    const codSchimbat = laZi && codNou !== curenta.cod_refuz;
    const stergeNotificarea = plata.notificata_la !== null && curenta.notificata_la === plata.notificata_la;
    const la = new Date().toISOString();
    /* Istoricul tine schimbarile; o citire care afla acelasi lucru nu-l mai lungeste. */
    const deTinutMinte = stare !== anterioara || statusSchimbat || incasatCreste || intorsNou !== "neschimbat" || contestataNoua;
    const { data: scrise, error } = await admin
      .from("egenius_plati")
      .update({
        stare,
        ...(statusSchimbat ? { status_banca: statusNou } : {}),
        ...(codSchimbat ? { cod_refuz: codNou } : {}),
        ...(incasatCreste ? { incasat_bani: citire.incasatBani } : {}),
        ...(autorizatSchimbat ? { autorizat_bani: citire.autorizatBani } : {}),
        /*
         * `motiv` e al starilor fara bani hotarate de NOI (`expirata`, `eroare`). Iesita din ele (platita in ultimul
         * minut, pre-autorizata, respinsa de banca), plata nu-l mai poarta (lectia de la ING WebPay, 06.12.2026: o
         * plata „platita” ramanea cu „Pagina de plata a expirat”).
         */
        ...(stare === "expirata" && anterioara !== "expirata" ? { motiv: inchide === "intoarcere" ? MOTIV_RENUNTATA : MOTIV_EXPIRATA }
          : stare !== anterioara && (anterioara === "expirata" || anterioara === "eroare") ? { motiv: null } : {}),
        ...(intorsNou !== "neschimbat" ? { intors_bani: intorsNou } : {}),
        ...(contestataNoua ? { contestata: true } : {}),
        ...(stergeNotificarea ? { notificata_la: null } : {}),
        ...(deTinutMinte ? {
          istoric: istoricCu(curenta.istoric, {
            la, fel: sursa, stare,
            ...(comanda.status ? { status: comanda.status } : {}),
            ...(codNou ? { cod: codNou } : {}),
            ...(incasatCreste ? { incasat: citire.incasatBani } : {}),
            ...(intorsNou !== "neschimbat" ? { intors: intorsNou === null ? "necunoscut" : intorsNou } : {}),
            ...(contestataNoua ? { contestatie: true } : {}),
          }),
        } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("egenius_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      /* Fata de `plata`, randul tinut cand am intrebat banca: numai fata de el raspunsul e sigur mai nou. */
      if (raspunsulPoateFiMaiVechi(curenta, plata, comanda)) return { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI };
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    if (!laZi || (stare !== "platita" && stare !== "preautorizata")) {
      if (stare !== "platita" && stare !== "preautorizata") await spuneSuccesFaraBani(admin, dupa, sursa);
      return { fel: "aplicata", stare, decizie: "nimic", intors: intorsulDin(dupa), incasat: incasatulDin(dupa), intorsSchimbat: false };
    }
    const rezultat = await faEfectul(admin, dupa, comanda, citire, intorsNou === "neschimbat" ? null : { vechi: intorsVechi, nou: intorsNou }, contestataNoua, sursa);
    if (stare === "platita") await lamuresteRambursarileEgenius(admin, dupa, comanda, actiune);
    return rezultat;
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/* Intrarile din istoric care spun SOARTA unei rambursari pornite din panou. */
const RAMBURSARE_CU_SOARTA: ReadonlySet<string> = new Set(["rambursare", "rambursare_refuzata", "rambursare_lamurita"]);
const ID_RAMBURSARE_DIN_PANOU = new RegExp(`^${PREFIX_RAMBURSARE_EGENIUS}[1-9][0-9]{0,3}$`);

/**
 * Id-urile rambursarilor cerute din panou a caror soarta NU e scrisa in istoric: raspunsul bancii s-a pierdut
 * (`rambursare_nesigura`) ori apelul s-a intrerupt dupa ce cererea a fost tinuta minte (`rambursare_ceruta`).
 *
 * Urma unei rambursari in istoric, toate cu `id`-ul tranzactiei trimis bancii:
 *
 *   rambursare_ceruta     cererea e tinuta minte, INAINTE de orice apel
 *   rambursare            banca a primit-o (rezultatul ei e in `cod`)
 *   rambursare_refuzata   banca a refuzat-o: banii n-au plecat
 *   rambursare_nesigura   raspunsul nu a ajuns: nu stim
 *   rambursare_oprita     cererea NU a mai plecat (registrul a oprit-o: alta e in lucru, a plecat deja, ori n-a raspuns)
 *   rambursare_lamurita   o citire de mai tarziu a aflat soarta uneia ramase fara raspuns
 *
 * Hotaraste ULTIMA intrare a fiecarui id (acelasi id se reia dupa un refuz al cererii). O cerere OPRITA nu schimba
 * nimic: dupa ea ramane soarta de dinaintea cererii.
 */
export function rambursariNeincheiate(istoric: Json): string[] {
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
  return [...ultima].filter(([, fel]) => !RAMBURSARE_CU_SOARTA.has(fel)).map(([id]) => id);
}

/**
 * LAMURESTE RAMBURSARILE RAMASE FARA RASPUNS. O rambursare pornita din panou al carei raspuns s-a pierdut lasa in
 * registru un rand „nu stim”: opreste reluarea si sta in pagina comenzii drept operatie blocata. Lista tranzactiilor
 * bancii poarta id-ul pus de noi (`edn-r-<n>`), deci o citire de mai tarziu poate afla ce s-a ales de ea:
 *
 *   reusita      randul de registru se incheie reusit; banii intorsi i-a spus regula comuna (`spuneBaniiIntorsi`)
 *   cazuta       randul se incheie esuat (nu mai blocheaza), iar comerciantul afla ca banii NU au plecat
 *   nehotarata   nu se atinge nimic: o hotaraste o citire de mai tarziu
 *   nu apare     nu se atinge nimic
 *
 * ⚠ „NU APARE IN LISTA” NU E DOVADA CA N-A AJUNS (nemasurat daca lista bancii e la zi cu cererile abia primite):
 * randul ramane blocat, iar comerciantul il deblocheaza din pagina comenzii dupa ce verifica in portalul bancii.
 *
 * ⚠ UN RAND DE REGISTRU INCA IN ZBOR NU SE ATINGE (`eAtarnata`: `in_curs` de mai putin de trei minute): e al apelului
 * care il tine si care il incheie singur; inchis de aici, apelul lui ar scrie in jurnal o alarma falsa.
 *
 * Nu schimba nimic din regula despre bani si nu opreste nimic: un esec de aici se scrie in jurnal, iar citirea
 * urmatoare reia (soarta ramane nescrisa in istoric pana reuseste tot).
 */
async function lamuresteRambursarileEgenius(admin: Admin, plata: RandPlata, comanda: ComandaEgenius, actiune: string): Promise<void> {
  const neincheiate = rambursariNeincheiate(plata.istoric);
  if (neincheiate.length === 0) return;
  let curenta = plata;
  for (const id of neincheiate) {
    const t = comanda.tranzactii.find((x) => x.id === id && (x.tip === "REFUND" || x.tip === ""));
    if (!t) continue;
    const soarta = soartaTranzactieiEgenius(t);
    if (soarta === "nehotarata") continue;
    const { data: randuri, error } = await admin
      .from("operatii_externe")
      .select("id, stare, creat_la")
      .eq("business_id", plata.business_id)
      .eq("cheie", cheieRambursariiEgenius(plata.id, id))
      .in("stare", ["in_curs", "necunoscut"]);
    if (error) {
      await logError({
        action: actiune, message: `registrul nu s-a putut citi pentru rambursarea ${id}, a carei soarta se vede acum la banca: ${error.message}`,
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
        p_stare: soarta === "reusita" ? "reusit" : "esuat",
        p_referinta_externa: id,
        p_eroare: soarta === "reusita" ? null : `rambursarea ${id} apare respinsa la banca${t.cod ? ` (${t.cod})` : ""}`,
      });
      if (eI || (data as { gasit?: boolean } | null)?.gasit !== true) inchise = false;
    }
    if (!inchise) {
      await logError({
        action: actiune, message: `rambursarea ${id} apare ${soarta} la banca, dar randul ei de registru nu s-a putut incheia; ramane blocat pana la citirea urmatoare`,
        details: { plata: plata.id }, businessId: plata.business_id, severity: "error",
      });
      continue;
    }
    const scris = await adaugaInIstoric(admin, curenta, {
      la: new Date().toISOString(), fel: "rambursare_lamurita", id, rezultat: t.rezultat, ...(t.cod ? { cod: t.cod } : {}),
    });
    if (!scris) continue;
    curenta = scris;
    if (soarta === "cazuta") {
      const nr = plata.order_number;
      await spune(
        admin, plata, actiune,
        `Rambursarea plății UniCredit eGenius a comenzii ${nr} nu a reușit`,
        `Rambursarea pornită din Edinio pentru comanda ${nr} nu a reușit: la UniCredit eGenius apare respinsă${t.cod ? ` (${t.cod})` : ""}. `
          + `Banii NU au plecat către client. Dacă mai vrei să-i întorci, încearcă din nou ${CUM_SE_INTORC_BANII_EGENIUS}.`,
        { motiv: "rambursare_cazuta", rambursare: id, cod: t.cod },
      );
    }
  }
}

/**
 * Banca spune ca NU CUNOASTE plata (`negasita`, in `client.ts`): clientul n-a incercat nicio plata pe pagina ei.
 * Deci: nimic platit, nimic in curs. Cat pagina e a clientului randul ramane `trimisa`; dupa ce s-a intors ori i-a
 * trecut timpul, se inchide `expirata` (si mai e intrebat de cron, ca orice rand inchis fara bani).
 *
 * ⚠⚠ „NECUNOSCUTA” PENTRU O PLATA PE CARE BANCA O CUNOSTEA SE CONTRAZICE. Un rand despre care banca ne-a mai spus
 * ceva (bani, o stare, un refuz) nu se atinge: nici nu se inchide, nici nu isi pierde banii. Se scrie in jurnal si
 * se intreaba din nou.
 *
 * ⚠ Cititul lui „necunoscuta” e o PRESUPUNERE (fisa, „Ce nu stim”): fara cont de test, raspunsul bancii pentru o
 * comanda fara nicio incercare nu e masurat. De aceea randul inchis asa mai e intrebat, iar daca pagina bancii a spus
 * „reusit”, randul nu se inchide deloc si comerciantul afla (`spuneSuccesFaraBani`).
 */
async function aplicaNegasitaEgenius(admin: Admin, plata: RandPlata, sursa: SursaStare): Promise<RezultatAplicare> {
  const actiune = ACTIUNEA_SURSEI[sursa];
  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataEgenius;
    const cuBani = anterioara === "platita" || anterioara === "preautorizata"
      || (incasatulDin(curenta) ?? 0) > 0 || Number(curenta.autorizat_bani ?? 0) > 0;
    const stiutaDeBanca = cuBani || anterioara === "in_curs" || anterioara === "respinsa"
      || curenta.status_banca !== null || curenta.cod_refuz !== null;
    if (stiutaDeBanca) {
      const mesaj = "banca nu mai cunoaste o plata despre care ne-a mai raspuns";
      await noteazaNelamurita(curenta, actiune, mesaj, cuBani);
      return { fel: "nelamurita", mesaj };
    }
    const inchide = felulInchiderii(curenta, sursa);
    const stare = treceLaEgenius(anterioara, stareaNegasiteiEgenius(inchide));
    const schimbata = stare !== anterioara;
    const stergeNotificarea = plata.notificata_la !== null && curenta.notificata_la === plata.notificata_la;
    const la = new Date().toISOString();
    /* Se scrie si cand nu se schimba nimic: scrierea muta `updated_at`, dupa care cronul isi socoteste pauza. */
    const { data: scrise, error } = await admin
      .from("egenius_plati")
      .update({
        stare,
        ...(schimbata && stare === "expirata" ? { motiv: inchide === "intoarcere" ? MOTIV_RENUNTATA : MOTIV_EXPIRATA } : {}),
        ...(stergeNotificarea ? { notificata_la: null } : {}),
        ...(schimbata ? { istoric: istoricCu(curenta.istoric, { la, fel: sursa, stare, banca: "necunoscuta" }) } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("egenius_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      /*
       * „Necunoscuta” sosit peste un rand care a aflat ceva cat asteptam raspunsul (clientul tocmai a platit, iar alta
       * citire a scris-o): raspunsul nostru e cel vechi. Nu e o contrazicere a bancii, deci nici alarma in jurnal.
       */
      if (aAflatCeva(curenta, plata)) return { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI };
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    await spuneSuccesFaraBani(admin, dupa, sursa);
    return { fel: "aplicata", stare, decizie: "nimic", intors: intorsulDin(dupa), incasat: incasatulDin(dupa), intorsSchimbat: false };
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/** Ce i se spune comerciantului despre legatura platii cu comanda; se tine minte in `semnal`. */
type Semnal = MotivSemnal | "asteapta_incasarea" | "succes_fara_bani";

const TITLU_SEMNAL: Record<Semnal, (nr: string) => string> = {
  plata_dubla: (nr) => `Comanda ${nr} a fost plătită de două ori prin UniCredit eGenius`,
  platita_altfel: (nr) => `Plată UniCredit eGenius primită pentru comanda ${nr}, deja marcată plătită`,
  comanda_anulata: (nr) => `Plată UniCredit eGenius primită pentru o comandă anulată (${nr})`,
  comanda_stearsa: (nr) => `Plată UniCredit eGenius primită pentru o comandă ștearsă (${nr})`,
  alta_metoda: (nr) => `Plată UniCredit eGenius primită, dar comanda ${nr} are altă metodă de plată`,
  suma_diferita: (nr) => `Suma plătită prin UniCredit eGenius diferă de comanda ${nr}`,
  suma_banca_diferita: (nr) => `UniCredit eGenius arată altă sumă pentru comanda ${nr}`,
  incasare_partiala: (nr) => `Plata UniCredit eGenius a comenzii ${nr} e încasată doar în parte`,
  asteapta_incasarea: (nr) => `Plata UniCredit eGenius a comenzii ${nr} e pre-autorizată: încaseaz-o din ${PORTAL_EGENIUS}`,
  succes_fara_bani: (nr) => `Plata UniCredit eGenius a comenzii ${nr} trebuie verificată de tine`,
};

/**
 * ⚠⚠ PAGINA BANCII I-A SPUS CLIENTULUI „REUSIT”, IAR BANCA NU NE ARATA NICIUN BAN, la un sfert de ora dupa. Se spune
 * comerciantului o data si se scrie o urma CRITICA: ori banca intarzie, ori citim gresit raspunsul ei (fisa, „Ce nu
 * stim”). In ambele cazuri un om trebuie sa se uite, iar noi trebuie sa aflam.
 */
async function spuneSuccesFaraBani(admin: Admin, plata: RandPlata, sursa: SursaStare): Promise<void> {
  if (!plata.succes_pagina_la || plata.semnal === "succes_fara_bani") return;
  if (!(Date.now() - Date.parse(plata.succes_pagina_la) >= SUCCES_FARA_BANI_DE_SPUS_MS)) return;
  const q = admin.from("egenius_plati").update({ semnal: "succes_fara_bani" }).eq("id", plata.id);
  const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
  if (error || !luat || luat.length === 0) return;
  const actiune = ACTIUNEA_SURSEI[sursa];
  const nr = plata.order_number;
  await logError({
    action: actiune,
    message: "pagina bancii a spus «reusit», dar UniCredit eGenius nu arata niciun ban pentru plata, la un sfert de ora dupa: de verificat cititul raspunsului",
    details: { plata: plata.id, stare: plata.stare, status_banca: plata.status_banca },
    businessId: plata.business_id,
    severity: "critical",
  });
  await spune(admin, plata, actiune, TITLU_SEMNAL.succes_fara_bani(nr),
    `Pagina de plată UniCredit eGenius i-a arătat clientului că plata de ${lei(Number(plata.suma_bani))} a comenzii ${nr} a reușit, dar banca nu ne arată încă niciun ban pentru ea. `
    + `Verifică plata: ${referintaPlatiiEgenius(plata.id)}. Dacă e încasată, marchează comanda plătită din pagina ei și scrie-ne (e semn că Edinio citește greșit răspunsul băncii). `
    + `Dacă e doar pre-autorizată, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS}, apoi marchează comanda plătită. `
    + "Dacă nu apare deloc acolo, clientul nu a plătit. Mai întrebăm banca singuri încă o zi; în acest timp clientul nu poate porni altă plată pentru comandă.",
    { motiv: "succes_fara_bani" });
}

function mesajSemnal(
  motiv: Exclude<Semnal, "succes_fara_bani">,
  nr: string,
  plata: RandPlata,
  comanda: ComandaEgenius,
  citire: CitireEgenius,
  total: number | null,
  intrata: boolean,
): string {
  const suma = lei(Number(plata.suma_bani));
  const ref = referintaPlatiiEgenius(plata.id);
  const ce = intrata ? "a încasat" : "a blocat pe card (pre-autorizare, fără să încaseze încă)";
  const intoarce = intrata ? `Întoarce plata ${CUM_SE_INTORC_BANII_EGENIUS}` : `Eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}`;
  switch (motiv) {
    case "plata_dubla":
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, care era deja plătită. Clientul a plătit de două ori. `
        + `${intoarce} (${ref}). Comanda nu a fost modificată.`;
    case "platita_altfel":
      /*
       * ⚠ NU „dubla”: comanda nu poarta id-ul altei plati eGenius, deci nu stim pentru ce a fost marcata platita. Poate
       * fi marcata de mana tocmai pentru plata asta (asa i se spune omului sa faca atunci cand banca nu raspunde).
       */
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, care era deja marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
        + (intrata
          ? `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut. Dacă clientul a plătit și altfel, plata UniCredit eGenius e în plus: întoarce-o ${CUM_SE_INTORC_BANII_EGENIUS} (${ref}). `
          : `Dacă e plata comenzii, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS} (${ref}). Dacă e în plus, eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}. `)
        + "Comanda nu a fost modificată.";
    case "comanda_anulata":
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `${intoarce} (${ref}), sau reactivează comanda dacă o trimiți (apoi apasă „${BUTON_VERIFICA_EGENIUS}” în pagina comenzii, ca plata să se lege de ea`
        + `${intrata ? "" : `, și încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS}`}).`;
    case "comanda_stearsa":
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. `
        + (intrata ? `Întoarce plata din ${PORTAL_EGENIUS}` : `Eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}`) + ` (${ref}).`;
    case "alta_metoda":
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește; dacă plata UniCredit eGenius e în plus: ${intoarce} (${ref}).`;
    case "suma_diferita":
      return `UniCredit eGenius ${ce} ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită; diferența trebuie lămurită cu clientul."
        + (intrata ? "" : ` Banii sunt doar blocați: dacă păstrezi plata, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS} (${ref}).`);
    case "suma_banca_diferita":
      return `UniCredit eGenius arată pentru plata comenzii ${nr} suma ${comanda.sumaBani === null ? "necitibilă" : formatPriceValue(comanda.sumaBani / 100)} `
        + `(moneda ${comanda.moneda || "nespusă"}), din care ${intrata ? `încasat ${formatPriceValue(citire.incasatBani / 100)}` : `blocat ${formatPriceValue(citire.autorizatBani / 100)}`}, `
        + `dar am cerut ${suma} (moneda ${MONEDA_EGENIUS}). Comanda nu a fost marcată plătită. Verifică plata: ${ref}.`;
    case "incasare_partiala":
      return `UniCredit eGenius a încasat doar ${lei(citire.incasatBani)} din ${suma} pentru comanda ${nr} (de pildă o pre-autorizare încasată în parte din ${PORTAL_EGENIUS}). `
        + `Comanda nu a fost marcată plătită automat. Încasează restul (${ref}) ori lămurește diferența cu clientul; dacă suma încasată e cea bună, marchează comanda plătită din pagina ei.`;
    case "asteapta_incasarea":
      return `UniCredit eGenius a blocat ${suma} pe cardul clientului pentru comanda ${nr} (pre-autorizare), dar banii nu sunt încă încasați. `
        + `Încasează plata ${CUM_SE_INCASEAZA_EGENIUS}, ori elibereaz-o ${CUM_SE_ELIBEREAZA_EGENIUS} (${ref}). `
        + "Comanda se marchează plătită singură după încasare. "
        + (plata.operatie === "AUTHORIZE"
          ? "Plata a pornit ca pre-autorizare fiindcă așa e ales în Integrări > UniCredit eGenius, la „Felul plății”."
          : "Edinio a cerut încasare directă: contul tău e probabil configurat la bancă pentru plăți în doi pași.");
  }
}

type ComandaCitita = {
  id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null;
  payment_method: string | null; total: number | string | null; egenius_order_id: string | null;
};

async function faEfectul(
  admin: Admin,
  plata: RandPlata,
  comanda: ComandaEgenius,
  citire: CitireEgenius,
  schimbare: { vechi: number | null; nou: number | null } | null,
  contestataNoua: boolean,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const stare = plata.stare as StarePlataEgenius;
  const actiune = ACTIUNEA_SURSEI[sursa];
  const nr = plata.order_number;
  const intors = intorsulDin(plata);
  const gata = (decizie: DecizieBani["fel"]): RezultatAplicare => ({
    fel: "aplicata", stare, decizie, intors, incasat: incasatulDin(plata), intorsSchimbat: !!schimbare,
  });

  /*
   * Ce s-a scris adineauri (schimbarea lui `intors_bani`, contestatia) se da inapoi daca vestea despre ele nu se poate
   * duce la capat: citirea urmatoare o afla din nou si o spune. Fiecare pe bucata ei, ca o veste deja spusa sa nu se
   * mai spuna o data.
   */
  const daInapoiIntorsul = async () => {
    if (!schimbare) return;
    const q = admin.from("egenius_plati").update({ intors_bani: schimbare.vechi }).eq("id", plata.id);
    await (schimbare.nou === null ? q.is("intors_bani", null) : q.eq("intors_bani", schimbare.nou));
  };
  const daInapoiContestatia = async () => {
    if (contestataNoua) await admin.from("egenius_plati").update({ contestata: false }).eq("id", plata.id).eq("contestata", true);
  };

  const citesteComanda = async (): Promise<{ ok: true; o: ComandaCitita | null } | { ok: false; mesaj: string }> => {
    if (!plata.order_id) return { ok: true, o: null };
    const { data, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, payment_method, total, egenius_order_id")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { ok: false, mesaj: error.message };
    return { ok: true, o: (data as ComandaCitita | null) ?? null };
  };

  let c = await citesteComanda();
  if (!c.ok) {
    await daInapoiIntorsul();
    await daInapoiContestatia();
    return { fel: "reincearca", mesaj: c.mesaj };
  }
  let o = c.o;

  // ─── Banii care s-au intors (numai cand citirea asta a aflat ceva nou) ──────
  if (schimbare) {
    const v = await spuneBaniiIntorsi(admin, plata, comanda, schimbare.nou, o, actiune);
    if (v.fel === "esec") {
      await daInapoiIntorsul();
      await daInapoiContestatia();
      return { fel: "reincearca", mesaj: v.mesaj };
    }
    if (v.comandaSchimbata) {
      c = await citesteComanda();
      if (!c.ok) {
        await daInapoiContestatia();
        return { fel: "reincearca", mesaj: c.mesaj };
      }
      o = c.o;
    }
  }

  // ─── Contestatia (o data: cand citirea asta a aflat-o) ──────────────────────
  if (contestataNoua) {
    const v = await spuneContestatia(admin, plata, citire, o, actiune);
    if (v.fel === "esec") {
      await daInapoiContestatia();
      return { fel: "reincearca", mesaj: v.mesaj };
    }
  }

  const d = hotarasteBaniiEgenius({
    stare,
    idPlata: plata.id,
    sumaBancaBani: comanda.sumaBani,
    monedaBanca: comanda.moneda,
    sumaCerutaBani: Number(plata.suma_bani),
    confirmatBani: stare === "platita" ? citire.incasatBani : citire.autorizatBani,
    /*
     * ⚠⚠ INAINTE DE ORICE MARCARE SE STIE CAT S-A INTORS. Vine din CHIAR citirea asta (totalurile bancii), adunat cu
     * ce stiam: `intors_bani` de dupa scriere. `null` (nu stim cat) opreste marcarea la fel ca o suma.
     */
    intorsBani: stare === "platita" ? intors : 0,
    contestata: plata.contestata,
    comanda: o ? { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, egenius_order_id: o.egenius_order_id } : null,
  });

  /* Banii au aparut: alarma „pagina a spus reusit, banca nu arata bani” nu mai e adevarata. Vestea noua, daca e una, o inlocuieste mai jos. */
  if (plata.semnal === "succes_fara_bani" && d.fel !== "semnaleaza" && d.fel !== "asteapta_incasarea") {
    await admin.from("egenius_plati").update({ semnal: null }).eq("id", plata.id).eq("semnal", "succes_fara_bani");
  }

  if (d.fel === "marcheaza_platita") {
    if (!o) return gata("nimic");
    const r = await finalizeazaPlataComenzii(admin, { id: o.id, businessId: o.business_id }, { egenius_order_id: plata.id });
    if (r.fel === "esuat") return { fel: "reincearca", mesaj: r.error };
    return gata(d.fel);
  }

  const deSpus: Exclude<Semnal, "succes_fara_bani"> | null = d.fel === "semnaleaza" ? d.motiv : d.fel === "asteapta_incasarea" ? "asteapta_incasarea" : null;
  if (deSpus && deSpus !== plata.semnal) {
    /* Intai se revendica motivul (scriere conditionata), apoi se spune: doua citiri deodata nu-l spun de doua ori. */
    const q = admin.from("egenius_plati").update({ semnal: deSpus }).eq("id", plata.id);
    const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (luat && luat.length > 0) {
      await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr),
        mesajSemnal(deSpus, nr, plata, comanda, citire, o ? inBani(o.total) : null, stare === "platita"),
        { motiv: deSpus, suma_banca: comanda.sumaBani, moneda_banca: comanda.moneda, status: comanda.status });
    }
  }
  return gata(d.fel);
}

/**
 * Spune comerciantului ca din plata s-au intors bani, si misca starea comenzii cand e cazul.
 *
 * ⚠ ACEEASI REGULA CA LA TOTI PROCESATORII (`lib/plati/banii-s-au-intors.ts`) pentru plata care a incasat comanda:
 * toti banii intorsi = comanda „rambursata”; o parte = comerciantul afla, comanda ramane platita. La fel pentru o
 * rambursare pornita de AICI si pentru una facuta din portalul bancii: amandoua se afla din totalurile bancii.
 *
 * ⚠ BANII INTORSI AI UNEI PLATI IN PLUS NU SUNT RAMBURSAREA COMENZII. Comanda e incasata de plata din
 * `orders.egenius_order_id`; banii intorsi de la ALTA plata nu o fac „rambursata”.
 *
 * ⚠ „NU STIM CAT” (`nou === null`) nu misca nimic: comerciantul afla. De cele mai multe ori e o rambursare ori o
 * anulare INCA IN CURS la banca: citirea urmatoare gaseste suma, iar atunci vestea se spune din nou, cu ea.
 *
 * ⚠ ZERO DUPA „NU STIM CAT” (`nou === 0`): banca arata limpede ca nu s-a intors nimic (rambursarea inceputa a cazut).
 * Omului i s-a spus ca se intorc bani, deci i se spune si ca nu s-au mai intors (`intorsDupaCitire`, in `stari.ts`).
 */
async function spuneBaniiIntorsi(
  admin: Admin,
  plata: RandPlata,
  comanda: ComandaEgenius,
  nou: number | null,
  o: ComandaCitita | null,
  actiune: string,
): Promise<{ fel: "ok"; comandaSchimbata: boolean } | { fel: "esec"; mesaj: string }> {
  if (!o) return { fel: "ok", comandaSchimbata: false };
  const nr = plata.order_number;
  const suma = Number(plata.suma_bani);
  const ref = referintaPlatiiEgenius(plata.id);
  const aComenzii = o.egenius_order_id === plata.id;
  const comandaPlatita = o.payment_status === "paid" || o.payment_status === "refunded";
  /* „In plus” numai cand se stie: comanda poarta id-ul ALTEI plati eGenius (aceeasi regula ca in `hotarasteBaniiEgenius`, 2). */
  const inPlus = comandaPlatita && !!o.egenius_order_id;
  const despreComanda = aComenzii
    ? ""
    : inPlus
      ? " Era o plată în plus (comanda e încasată prin altă plată UniCredit eGenius), deci starea comenzii nu s-a schimbat."
      : comandaPlatita
        ? " Comanda e marcată plătită fără legătură cu plata aceasta, deci starea ei nu s-a schimbat: dacă banii întorși erau chiar plata comenzii, schimbă tu starea plății în „Rambursată”."
        : " Plata nu fusese legată de comandă (comanda n-a fost marcată plătită), deci starea comenzii nu s-a schimbat.";

  if (nou === 0) {
    await spune(admin, plata, actiune, `Plata UniCredit eGenius a comenzii ${nr}: nu s-a întors niciun ban`,
      `Te anunțasem că din plata de ${lei(suma)} a comenzii ${nr} se întorc bani. UniCredit eGenius arată acum limpede că nu s-a întors nimic din ea `
      + `(de pildă o rambursare începută a fost respinsă), deci banii sunt tot la tine. Dacă voiai să-i întorci, încearcă din nou ${CUM_SE_INTORC_BANII_EGENIUS}.`,
      { status: comanda.status, intors: 0 });
    return { fel: "ok", comandaSchimbata: false };
  }

  if (nou === null) {
    await spune(admin, plata, actiune, `Din plata UniCredit eGenius a comenzii ${nr} se întorc bani`,
      `UniCredit eGenius arată că din plata de ${lei(suma)} a comenzii ${nr} se întorc bani chiar acum (o rambursare ori o anulare în curs), ori s-au întors și nu am putut afla câți `
      + `(starea la bancă: ${statusEgeniusInCuvinte(comanda.status)}). Întrebăm din nou singuri; plata o poți vedea și tu: ${ref}.`
      + (aComenzii ? " Starea comenzii nu s-a schimbat deocamdată: se marchează rambursată singură dacă banca arată că s-au întors toți banii." : despreComanda),
      { status: comanda.status });
    return { fel: "ok", comandaSchimbata: false };
  }

  if (!aComenzii) {
    await spune(admin, plata, actiune,
      inPlus ? `Plata în plus a comenzii ${nr} a fost întoarsă` : `Plata nelegată de comanda ${nr} a fost întoarsă`,
      `UniCredit eGenius a întors ${lei(nou)} din plata de ${lei(suma)} a comenzii ${nr} (${ref}).${despreComanda}`,
      { status: comanda.status, intors: nou });
    return { fel: "ok", comandaSchimbata: false };
  }

  const v = await baniiSAuIntors(admin, o, {
    intors: nou,
    incasat: incasatulDin(plata) ?? suma,
    moneda: MONEDA_EGENIUS,
    referinta: plata.id,
  }, { actiune, furnizor: "UniCredit eGenius" });
  if (v.fel === "esec") return { fel: "esec", mesaj: v.mesaj };
  return { fel: "ok", comandaSchimbata: v.fel === "integral" };
}

/**
 * Plata e CONTESTATA la banca (chargeback). Se spune o data, prin regula comuna (care nu misca comanda: o contestatie
 * se poate castiga). De aici incolo plata nu mai marcheaza singura nicio comanda (`contestata`, in regula banilor).
 */
async function spuneContestatia(
  admin: Admin, plata: RandPlata, citire: CitireEgenius, o: ComandaCitita | null, actiune: string,
): Promise<{ fel: "ok" } | { fel: "esec"; mesaj: string }> {
  const incasat = incasatulDin(plata) ?? Number(plata.suma_bani);
  const suma = citire.contestatBani !== null && citire.contestatBani > 0 ? citire.contestatBani : incasat;
  if (o) {
    const v = await baniiSAuIntors(admin, o, { intors: suma, incasat, moneda: MONEDA_EGENIUS, contestatie: true, referinta: plata.id }, { actiune, furnizor: "UniCredit eGenius" });
    return v.fel === "esec" ? { fel: "esec", mesaj: v.mesaj } : { fel: "ok" };
  }
  const nr = plata.order_number;
  await spune(admin, plata, actiune, `Contestație la o plată UniCredit eGenius (comanda ${nr}, ștearsă din Edinio)`,
    `Clientul a contestat la banca lui plata de ${lei(suma)} făcută prin UniCredit eGenius pentru comanda ${nr}, care a fost ștearsă din Edinio. `
    + `Răspunde contestației în ${PORTAL_EGENIUS}, la termenul cerut acolo (${referintaPlatiiEgenius(plata.id)}).`,
    { motiv: "contestatie" });
  return { fel: "ok" };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. INTREBAREA (singurul drum pe care Edinio afla ceva sigur de la banca)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatIntrebare =
  | Extract<RezultatAplicare, { fel: "aplicata" }>
  /** Banca a raspuns, dar raspunsul nu ajunge pentru o hotarare; pe plata nu s-a schimbat nimic. */
  | { fel: "nelamurita"; mesaj: string }
  /** Banca a refuzat intrebarea; `deAcces` = din cauza ID-ului ori a parolei. */
  | { fel: "refuz"; mesaj: string; deAcces: boolean }
  /** Banca ori baza n-au raspuns: nu stim; se reia. */
  | { fel: "reincearca"; mesaj: string }
  /** Plata nu se poate intreba cu datele de acum (alt ID de comerciant, magazin deconectat, date refuzate) ori n-a pornit la banca. */
  | { fel: "sarita"; mesaj: string };

/* Pentru jurnal: de ce nu s-a putut intreba banca. */
const PIEDICA_IN_JURNAL: Record<Exclude<PiedicaIntrebareEgenius, null>, string> = {
  deconectat: "magazinul nu mai are UniCredit eGenius conectat",
  alte_date: "configurarea UniCredit eGenius e acum a altui ID de comerciant decat cel al platii",
  acces_refuzat: "UniCredit eGenius a refuzat datele de acces; nu se mai trimite nimic pana nu sunt scrise din nou",
  parola_necitita: "parola API UniCredit eGenius nu se poate citi (a ajuns nedecriptata ori lipseste)",
};

/**
 * Intreaba banca despre o plata (`RETRIEVE ORDER`) si aplica raspunsul.
 *
 * ⚠ UN REFUZ DE ACCES PUNE INTRERUPATORUL CHIAR AICI (`noteazaAccesulRefuzatEgenius`), nu la apelant: oricine
 * intreaba (intoarcerea clientului, cronul, notificarea, butonul din panou), urmatoarea intrebare cu acelasi `cfg` e
 * sarita.
 *
 * ⚠ O PLATA FARA SESIUNE N-A PORNIT LA BANCA (pornirea a fost refuzata ori raspunsul ei s-a pierdut): clientul n-a
 * primit nicio pagina de plata, deci nu e nimic de intrebat.
 *
 * ⚠ ACEEASI INTREBARE E SI PAZA BANILOR INTORSI (cronul o pune platilor INTRATE). O rambursare facuta din portalul
 * bancii se afla sigur numai asa (notificarea, cand magazinul o are, e doar un semnal care grabeste intrebarea): o
 * plata pe care n-o mai intreaba nimeni e o rambursare pe care n-o mai afla nimeni. Intrebarea reia si regula despre
 * bani: o plata intrata a carei comanda a ramas nemarcata (baza cazuta la marcare, comanda intre timp reactivata) se
 * leaga acum, daca din ea nu s-a intors nimic.
 *
 * ⚠ O INTREBARE PICATA NU INSEAMNA „NU S-A INTORS NIMIC”. Orice alt rezultat decat `aplicata` (tacere, raspuns
 * neinteles, refuz, sarire) lasa neatins ce tine minte randul; se reia.
 */
export async function intreabaSiAplicaEgenius(
  admin: Admin,
  cfg: EgeniusConfig,
  plata: RandPlata,
  sursa: SursaStare,
): Promise<RezultatIntrebare> {
  if (!plata.sesiune_id) return { fel: "sarita", mesaj: "plata n-a pornit la banca" };
  const piedica = piedicaIntrebariiEgenius(cfg, plata);
  if (piedica) return { fel: "sarita", mesaj: PIEDICA_IN_JURNAL[piedica] };
  const r = await intreabaComandaEgenius(credentialePentru(cfg, plata), plata.id);
  if (r.fel === "negasita") return aplicaNegasitaEgenius(admin, plata, sursa);
  if (r.fel === "refuz") {
    if (r.deAcces) {
      await noteazaAccesulRefuzatEgenius(admin, cfg, { businessId: plata.business_id, raspuns: r.mesaj, actiune: ACTIUNEA_SURSEI[sursa], deUnde: "intrebare", plata });
    }
    return { fel: "refuz", mesaj: r.mesaj, deAcces: r.deAcces };
  }
  if (r.fel === "necunoscut") return { fel: "reincearca", mesaj: r.mesaj };
  return aplicaCitireaEgenius(admin, plata, r.comanda, sursa);
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. SEMNELE: INTOARCEREA CLIENTULUI SI NOTIFICAREA BANCII
// ═══════════════════════════════════════════════════════════════════════════

/** `resultIndicator` din adresa de intoarcere e chiar `successIndicator` primit la pornire? Comparat in timp constant. */
export function indicatorulSePotriveste(pastrat: string | null, primit: string | null): boolean {
  if (!pastrat || !primit || primit.length > 128) return false;
  const a = Buffer.from(pastrat, "utf8");
  const b = Buffer.from(primit, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Ce a strigat pagina-punte cand a trimis omul inapoi (functiile `data-error`, `data-cancel`, `data-timeout` ale bibliotecii bancii). */
export type SemnalPagina = "eroare" | "renuntare" | "timp";

/**
 * Clientul s-a intors de la banca: se tine minte ce a spus PAGINA, inainte de a intreba banca.
 *
 * ⚠⚠ `resultIndicator` NU DOVEDESTE NIMIC SI NU MARCHEAZA NIMIC. La o plata reusita banca il adauga la adresa de
 * intoarcere, egal cu `successIndicator` primit de serverul nostru la pornire (necitibil din browser). Daca se
 * potrivesc, se scrie `succes_pagina_la`, folosit NUMAI in directia prudenta: cat banca nu arata bani, randul nu se
 * inchide, omul nu e trimis pe pagina de esec (care are buton de reincercare) si pe comanda nu porneste alta plata,
 * cel mult o zi. De ce: cititul raspunsului „comanda necunoscuta” e nemasurat (fisa, „Ce nu stim”); daca e gresit,
 * fiecare client care a platit ar vedea „plata nefinalizata, poti incerca din nou” si ar plati a doua oara. Cu paza
 * asta greseala devine zgomotoasa (comerciantul si noi aflam) si fara paguba.
 *
 * Semnalul paginii-punte (`eroare`, `renuntare`, `timp`) intra numai in istoric si, la eroare, in jurnal: il poate
 * scrie oricine in adresa, deci nu hotaraste nimic.
 */
export async function noteazaIntoarcereaEgenius(
  admin: Admin,
  plata: RandPlata,
  p: { indicator: string | null; semnal: SemnalPagina | null; cauza: string | null },
): Promise<RandPlata> {
  const la = new Date().toISOString();
  if (!plata.succes_pagina_la && indicatorulSePotriveste(plata.indicator_succes, p.indicator)) {
    const intrare = istoricCu(plata.istoric, { la, fel: "pagina", semnal: "reusit" });
    /* Intai cu istoric, pe randul neschimbat; daca randul s-a miscat intre timp, macar semnul (istoricul altuia nu se calca). */
    const { data: cuIstoric } = await admin.from("egenius_plati").update({ succes_pagina_la: la, istoric: intrare })
      .eq("id", plata.id).eq("updated_at", plata.updated_at).is("succes_pagina_la", null).select("*");
    if (cuIstoric && cuIstoric[0]) return cuIstoric[0] as RandPlata;
    await admin.from("egenius_plati").update({ succes_pagina_la: la }).eq("id", plata.id).is("succes_pagina_la", null);
    const { data: proaspata } = await admin.from("egenius_plati").select("*").eq("id", plata.id).maybeSingle();
    /* Baza n-a raspuns: mergem cu randul din mana, marcat pe loc (directia prudenta). */
    return (proaspata as RandPlata | null) ?? { ...plata, succes_pagina_la: la };
  }
  if (p.semnal) {
    const cauza = p.cauza && /^[A-Z_]{1,40}$/.test(p.cauza) ? p.cauza : null;
    if (p.semnal === "eroare") {
      await logError({
        action: "egenius/punte",
        message: `biblioteca de plata a bancii a raportat o eroare pe pagina-punte${cauza ? ` (${cauza})` : ""}; clientul a fost adus inapoi`,
        details: { plata: plata.id },
        businessId: plata.business_id,
        severity: "error",
      });
    }
    const { data: scrise } = await admin.from("egenius_plati")
      .update({ istoric: istoricCu(plata.istoric, { la, fel: "pagina", semnal: p.semnal, ...(cauza ? { cauza } : {}) }) })
      .eq("id", plata.id).eq("updated_at", plata.updated_at).select("*");
    if (scrise && scrise[0]) return scrise[0] as RandPlata;
  }
  return plata;
}

/**
 * Banca a trimis o notificare despre plata (ruta a verificat deja secretul): se pune SEMNUL ca plata e de intrebat.
 * Semnul il sterge prima citire aplicata care a inceput dupa el (`aplicaCitireaEgenius`); pana atunci cronul o
 * intreaba la fiecare rulare. Intoarce randul proaspat, ori `null` daca baza n-a putut scrie semnul (atunci ruta
 * raspunde cu eroare, iar banca trimite notificarea din nou).
 *
 * ⚠ DIN NOTIFICARE NU SE CREDE NIMIC: nici starea, nici sumele. In istoric intra numai ca a sosit (cu numarul ei de
 * la banca, daca are forma asteptata).
 */
export async function noteazaNotificareaEgenius(
  admin: Admin,
  plata: RandPlata,
  p: { idNotificare: string | null; incercare: string | null },
): Promise<RandPlata | null> {
  const la = new Date().toISOString();
  const id = p.idNotificare && /^[A-Za-z0-9-]{1,64}$/.test(p.idNotificare) ? p.idNotificare : null;
  const incercare = p.incercare && /^[0-9]{1,3}$/.test(p.incercare) ? Number(p.incercare) : null;
  const istoric = istoricCu(plata.istoric, { la, fel: "notificare", ...(id ? { id } : {}), ...(incercare !== null ? { incercare } : {}) });
  /* Intai cu istoric, pe randul neschimbat; daca randul s-a miscat intre timp, macar semnul (istoricul altuia nu se calca). */
  const { data: cuIstoric } = await admin.from("egenius_plati").update({ notificata_la: la, istoric })
    .eq("id", plata.id).eq("updated_at", plata.updated_at).select("*");
  if (cuIstoric && cuIstoric[0]) return cuIstoric[0] as RandPlata;
  const { data, error } = await admin.from("egenius_plati").update({ notificata_la: la }).eq("id", plata.id).select("*");
  if (error || !data || data.length === 0) return null;
  return data[0] as RandPlata;
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. RAMBURSAREA PORNITA DIN PANOU
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatRambursareDinPanou =
  | { ok: true; sumaBani: number; deja: boolean; mesaj: string }
  | { ok: false; mesaj: string };

/**
 * Cheia de registru a unei rambursari din panou: plata SI id-ul tranzactiei de rambursare trimis bancii
 * (`edn-r-<n>`). Fiecare incercare cu id nou e alta operatie; aceeasi incercare reluata (dublul clic, un raspuns
 * pierdut) are aceeasi cheie, deci registrul o opreste.
 */
export function cheieRambursariiEgenius(idPlata: string, idRambursare: string): string {
  return cheieOperatie("rambursare", "egenius", `${idPlata}:${idRambursare}`);
}

/** Mesajul clientului incheiat ca o propozitie: unele vin fara punct („UniCredit eGenius a răspuns neașteptat la ...: HTTP 503”). */
const propozitie = (s: string): string => { const m = s.trim(); return /[.!?]$/.test(m) ? m : `${m}.`; };

/* De ce nu se poate rambursa de aici, in cuvintele comerciantului. */
const PIEDICA_PENTRU_OM: Record<Exclude<PiedicaIntrebareEgenius, null>, string> = {
  deconectat: `UniCredit eGenius nu mai e conectat la acest magazin. Rambursează plata din ${PORTAL_EGENIUS}.`,
  alte_date: `Plata a fost făcută cu alt ID de comerciant decât cel configurat acum. Rambursează-o din ${PORTAL_EGENIUS}.`,
  acces_refuzat: "Banca a refuzat datele de acces salvate. Scrie-le din nou în Integrări > UniCredit eGenius, apoi încearcă iar.",
  parola_necitita: "Parola API salvată nu se poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi încearcă iar.",
};

/**
 * Trimite banii unei plati UniCredit eGenius inapoi la client: TOT ce n-a fost inca intors.
 *
 * ⚠ INTAI SE INTREABA BANCA (`RETRIEVE ORDER`) ce s-a luat si ce s-a intors deja. Ce ramane se ramburseaza; daca nu
 * ramane nimic, nu se trimite nimic. Asa un raspuns pierdut, o rambursare facuta intre timp din portalul bancii ori
 * un al doilea clic nu pot trimite banii de doua ori.
 *
 * ⚠⚠ NU SE TRIMITE NIMIC CAT NU STIM CAT S-A INTORS (`intorsBani === null`): o rambursare ori o anulare inca in curs
 * la banca nu e inca in totaluri, iar una noua peste ea ar intoarce banii a doua oara (poarta are si starea
 * `EXCESSIVELY_REFUNDED`). La fel cand lista tranzactiilor arata rambursari reusite mai mari decat totalul intors, si
 * cand plata e contestata (banii contestati sunt deja retinuti de banca).
 *
 * ⚠ SUB REGISTRU (`cuRegistru`), ca la ceilalti procesatori. Id-ul tranzactiei de rambursare (`edn-r-<n>`) se ia din
 * lista BANCII (cel mai mare numar al nostru de acolo, plus unu), deci aceeasi cerere reluata pleaca sub ACELASI id:
 * ghidul bancii spune ca o cerere identica retrimisa nu se executa a doua oara (nemasurat; registrul e a doua paza).
 * O rambursare respinsa de banca isi pastreaza numarul acolo, deci urmatoarea ia numarul urmator.
 *
 * ⚠ STAREA COMENZII NU SE SCRIE DE AICI. Dupa cerere se intreaba din nou banca si se aplica raspunsul, prin ACEEASI
 * regula ca o rambursare facuta din portalul ei (`spuneBaniiIntorsi`). O rambursare inca in curs se incheie la o
 * citire de mai tarziu (notificarea ori cronul).
 */
export async function ramburseazaPlataEgenius(
  admin: Admin,
  cfg: EgeniusConfig,
  plata: RandPlata,
  aComenzii: boolean,
): Promise<RezultatRambursareDinPanou> {
  const ACTIUNE = "egenius/rambursare";
  const ref = referintaPlatiiEgenius(plata.id);
  if (!plata.order_id) return { ok: false, mesaj: `Plata nu e legată de o comandă din Edinio, deci rambursarea se face din ${PORTAL_EGENIUS}.` };
  /* Fara sesiune clientul n-a primit pagina bancii: nu s-a putut lua niciun ban. */
  if (!plata.sesiune_id) return { ok: false, mesaj: "Plata nu a ajuns la UniCredit eGenius (clientul nu a primit pagina de plată), deci nu s-au luat bani pentru ea." };
  const piedica = piedicaIntrebariiEgenius(cfg, plata);
  if (piedica) return { ok: false, mesaj: PIEDICA_PENTRU_OM[piedica] };
  if (plata.stare === "preautorizata") {
    return { ok: false, mesaj: `Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează ${CUM_SE_ELIBEREAZA_EGENIUS}.` };
  }
  if (plata.stare !== "platita") return { ok: false, mesaj: "Plata nu e încasată, deci nu e nimic de rambursat." };

  const cred = credentialePentru(cfg, plata);
  const r0 = await intreabaComandaEgenius(cred, plata.id);
  if (r0.fel === "refuz" && r0.deAcces) {
    await noteazaAccesulRefuzatEgenius(admin, cfg, { businessId: plata.business_id, raspuns: r0.mesaj, actiune: ACTIUNE, deUnde: "rambursare", plata });
    return { ok: false, mesaj: `${PIEDICA_PENTRU_OM.acces_refuzat} Rambursarea nu a plecat.` };
  }
  if (r0.fel === "negasita") {
    await logError({ action: ACTIUNE, message: "banca nu mai cunoaste o plata incasata", details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return { ok: false, mesaj: `Banca a răspuns că nu cunoaște plata aceasta, deși o arătase încasată. Nu am trimis nimic. Verifică plata: ${ref}.` };
  }
  if (r0.fel !== "comanda") {
    return { ok: false, mesaj: `Nu am putut afla de la bancă ce s-a întors deja (${r0.mesaj}). Nu am trimis nimic. Încearcă din nou peste câteva minute.` };
  }

  /* Ce a spus banca se aplica intai pe plata (si pe comanda), ca o rambursare facuta intre timp din portal sa nu astepte cronul. */
  const a = await aplicaCitireaEgenius(admin, plata, r0.comanda, "panou");
  if (a.fel !== "aplicata") {
    return {
      ok: false,
      mesaj: a.fel === "nelamurita"
        ? `Răspunsul băncii despre plată se contrazice (${a.mesaj}), deci nu am trimis nicio rambursare. Verifică plata: ${ref}.`
        : "Nu am putut aplica starea plății citită de la bancă (plata s-a schimbat chiar atunci, ori baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde.",
    };
  }
  /* Randul de DUPA aplicare: ce tine minte el (cel mai mare total luat, cat s-a intors, contestatia) intra in socoteala. */
  const { data: proaspata, error: eP } = await admin.from("egenius_plati").select("*").eq("id", plata.id).maybeSingle();
  if (eP || !proaspata) return { ok: false, mesaj: "Nu am putut citi plata (baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde." };
  let curenta = proaspata as RandPlata;
  const neincasata = { ok: false as const, mesaj: `Banca nu arată plata ca încasată, deci nu am trimis nicio rambursare. Verifică plata: ${ref}.` };
  if (curenta.stare !== "platita") return neincasata;
  const rc = citireaComenziiEgenius(r0.comanda, {
    sumaCerutaBani: Number(curenta.suma_bani),
    inchide: "nu",
    inainte: { stare: "platita", incasatBani: incasatulDin(curenta) },
  });
  if (rc.fel !== "citita" || rc.citire.stare !== "platita") return neincasata;
  const citire = rc.citire;
  if (citire.contestatie || curenta.contestata) {
    return { ok: false, mesaj: `Plata e contestată de client la banca lui: banii contestați sunt deja reținuți, deci nu trimitem și o rambursare. Lămurește contestația în ${PORTAL_EGENIUS}.` };
  }
  /*
   * ⚠ „NU STIM CAT S-A INTORS” OPRESTE RAMBURSAREA, fie ca o spune citirea de acum (o intoarcere in curs, rambursari
   * reusite pe care totalul nu le cuprinde inca, un total luat scazut), fie ca o tine minte randul.
   */
  const intorsStiut = intorsulDin(curenta);
  if (citire.intorsBani === null || intorsStiut === null) {
    return {
      ok: false,
      mesaj: "La bancă e în curs o rambursare ori o anulare a acestei plăți, ori suma întoarsă până acum nu se poate afla, deci nu trimitem alta peste ea. "
        + `Întrebăm din nou singuri; dacă după aceea mai rămâne ceva de întors, încearcă iar, ori rambursează din ${PORTAL_EGENIUS}.`,
    };
  }
  /* Suma intoarsa tinuta minte nu scade niciodata: se ia cea mai mare dintre ce stim si ce arata banca acum. */
  const intors = Math.max(citire.intorsBani, intorsStiut);
  const ramas = citire.incasatBani - intors;
  const despreComanda = aComenzii ? "Comanda se marchează rambursată." : "Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.";
  if (ramas <= 0) {
    return { ok: true, sumaBani: 0, deja: true, mesaj: `Banii acestei plăți au fost deja întorși. ${despreComanda}` };
  }

  let idRambursare: string;
  try {
    idRambursare = idTranzactieiDeRambursare(r0.comanda.tranzactii.map((t) => t.id));
  } catch {
    return { ok: false, mesaj: `Plata are deja prea multe rambursări pornite din Edinio. Rambursează restul din ${PORTAL_EGENIUS}.` };
  }

  /*
   * Cererea se tine minte in istoric INAINTE de apel, pe randul neschimbat de la citirea de mai sus. Doua apasari
   * sosite deodata nu trec amandoua de aici (a doua gaseste randul miscat); registrul e a doua paza.
   */
  const { data: rezervat, error: eRez } = await admin.from("egenius_plati")
    .update({ istoric: istoricCu(curenta.istoric, { la: new Date().toISOString(), fel: "rambursare_ceruta", id: idRambursare, suma_bani: ramas }) })
    .eq("id", curenta.id).eq("updated_at", curenta.updated_at)
    .select("*");
  if (eRez || !rezervat || rezervat.length === 0) {
    return { ok: false, mesaj: "Plata s-a schimbat chiar acum (o notificare ori o altă rambursare). Nu am trimis nimic. Încearcă din nou peste câteva secunde." };
  }
  curenta = rezervat[0] as RandPlata;

  /* Refuzul de acces vazut in apel se trateaza dupa registru (in afara lui), ca intrerupatorul sa nu atarne de soarta randului de registru. */
  const vazut: { refuzDeAcces: string | null; chemata: boolean } = { refuzDeAcces: null, chemata: false };
  const noteaza = async (fel: string, cod: string) => {
    const scris = await adaugaInIstoric(admin, curenta, { la: new Date().toISOString(), fel, id: idRambursare, ...(cod ? { cod } : {}) });
    if (scris) curenta = scris;
  };
  /* `vazut.chemata`: cererea a ajuns sa fie trimisa? Registrul o poate opri inainte (alta in lucru, deja plecata, registrul cazut). */
  const r = await cuRegistru(
    admin,
    { businessId: plata.business_id, orderId: plata.order_id, fel: "rambursare", furnizor: "egenius", cheie: cheieRambursariiEgenius(plata.id, idRambursare) },
    async () => {
      vazut.chemata = true;
      const rod = await ramburseazaLaEgenius(cred, plata.id, idRambursare, corpulRambursariiEgenius(ramas));
      if (rod.fel === "necunoscut") {
        await noteaza("rambursare_nesigura", rod.cod);
        /* Daca cererea a ajuns totusi, banca o arata la intrebarea urmatoare: cronul intreaba la prima lui rulare. */
        await cereIntrebareCurand(admin, plata.id);
        throw cuReferintaRamasa(eroareNesigura(`${propozitie(rod.mesaj)} Nu știm dacă rambursarea a ajuns la bancă. `
          + `Verifică plata înainte să încerci din nou: ${ref}.`), idRambursare);
      }
      if (rod.fel === "refuz") {
        /* Banca a refuzat CEREREA (datele de acces, forma ei): nu s-a creat nicio tranzactie. */
        if (rod.deAcces) vazut.refuzDeAcces = rod.mesaj;
        await noteaza("rambursare_refuzata", rod.cod);
        throw eroareRefuz(rod.deAcces ? `${PIEDICA_PENTRU_OM.acces_refuzat} Rambursarea nu a plecat.` : `${rod.mesaj} Banii nu au plecat.`);
      }
      if (rod.rezultat === "FAILURE") {
        /* Tranzactia exista la banca, RESPINSA: banii n-au plecat, iar numarul ei ramane luat (urmatoarea ia alt numar). */
        await noteaza("rambursare_refuzata", rod.cod || "FAILURE");
        throw eroareRefuz(`UniCredit eGenius a respins rambursarea${rod.cod ? ` (${rod.cod})` : ""}. Banii nu au plecat. Încearcă din nou ori rambursează din ${PORTAL_EGENIUS}.`);
      }
      return { referinta: idRambursare, detalii: { suma_bani: ramas, rezultat: rod.rezultat, cod: rod.cod, plata: plata.id } as never, valoare: rod };
    },
    verdictFurnizor,
  );
  if (vazut.refuzDeAcces !== null) {
    await noteazaAccesulRefuzatEgenius(admin, cfg, { businessId: plata.business_id, raspuns: vazut.refuzDeAcces, actiune: ACTIUNE, deUnde: "rambursare", plata });
  }
  /* Cererea tinuta minte mai sus n-a mai plecat: urma ei se inchide, ca sa nu para una ramasa fara raspuns. */
  if (!vazut.chemata) await noteaza("rambursare_oprita", r.fel === "deja" ? "deja_trimisa" : r.fel === "blocat" ? "registru_blocat" : "registru_cazut");
  if (r.fel === "blocat" || r.fel === "eroare") return { ok: false, mesaj: r.mesaj };
  if (r.fel === "deja") return { ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la bancă pentru această plată." };

  await noteaza("rambursare", r.valoare.rezultat);
  /*
   * Adevarul vine tot de la banca: se intreaba din nou si se aplica pe regula comuna (`spuneBaniiIntorsi`), aceeasi
   * ca pentru o rambursare facuta din portalul ei. O citire picata o lasa cronului.
   */
  const { data: recitita } = await admin.from("egenius_plati").select("*").eq("id", plata.id).maybeSingle();
  if (recitita) curenta = recitita as RandPlata;
  const v = await intreabaSiAplicaEgenius(admin, cfg, curenta, "panou");
  const vazuta = v.fel === "aplicata" && v.intors !== null && v.intors >= intors + ramas;
  const inCurs = r.valoare.rezultat !== "SUCCESS" || (v.fel === "aplicata" && v.intors === null);
  if (vazuta) return { ok: true, sumaBani: ramas, deja: false, mesaj: `Am întors ${lei(ramas)} prin UniCredit eGenius. ${despreComanda}` };
  /* Banii trimisi nu se vad inca in totalurile bancii: cronul intreaba la prima lui rulare, nu la paza de peste cateva ore. */
  await cereIntrebareCurand(admin, plata.id);
  if (inCurs) {
    return {
      ok: true, sumaBani: ramas, deja: false,
      mesaj: `Rambursarea de ${lei(ramas)} a fost trimisă la bancă și e încă în curs acolo. Afli când se încheie`
        + (aComenzii ? "; comanda se marchează rambursată atunci." : ". Starea comenzii nu se schimbă: plata nu e cea care a încasat-o."),
    };
  }
  return {
    ok: true, sumaBani: ramas, deja: false,
    mesaj: `Banca a primit rambursarea de ${lei(ramas)}. `
      + (aComenzii ? "Comanda se marchează rambursată la următoarea verificare a plății." : despreComanda),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 6. CE MAI FACE CRONUL
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Inchide o plata ramasa deschisa: `expirata` (n-a mai fost platita) sau `eroare` (n-a pornit). Scriere conditionata
 * pe starea citita: o plata care intre timp s-a platit nu se atinge.
 */
export async function inchidePlataDeschisaEgenius(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "stare" | "istoric">,
  stare: "expirata" | "eroare",
  motiv: string,
): Promise<boolean> {
  const la = new Date().toISOString();
  const { data, error } = await admin
    .from("egenius_plati")
    .update({ stare, motiv, istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare }) })
    .eq("id", plata.id).eq("stare", plata.stare)
    .select("id");
  return !error && !!data && data.length > 0;
}

/**
 * Despre platile deschise ale unui magazin nu am putut afla nimic de ore bune (banca nu raspunde, raspunsul ei nu se
 * intelege, datele de acces sunt refuzate ori s-au schimbat de la pornirea lor). Comerciantul afla, cel mult o data
 * pe zi, ce comenzi are de verificat in portalul bancii.
 */
export async function spuneCaEgeniusNuRaspunde(admin: Admin, businessId: string, comenzi: readonly string[], actiune: string): Promise<void> {
  const numere = [...new Set(comenzi.filter(Boolean))];
  if (numere.length === 0) return;
  if (!(await consumaLimita(`egenius-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;
  const lista = numere.slice(0, 5).join(", ") + (numere.length > 5 ? ` și încă ${numere.length - 5}` : "");
  await semnaleazaExpedierea(admin, {
    userId: await proprietarul(admin, businessId),
    businessId,
    tip: "plata",
    titlu: "UniCredit eGenius: plăți pe care nu le-am putut verifica",
    mesaj: `Nu am putut afla de la UniCredit eGenius ce s-a întâmplat cu ${numere.length === 1 ? `plata pornită pentru comanda ${lista}` : `plățile pornite pentru comenzile ${lista}`}, `
      + "deși au trecut mai bine de șase ore: banca nu a răspuns limpede la întrebări, ori datele de acces din Integrări > UniCredit eGenius sunt refuzate ori s-au schimbat de atunci. "
      + `Caută plățile în ${PORTAL_EGENIUS}: dacă una e încasată, marchează comanda plătită din pagina ei; dacă e doar pre-autorizată, încaseaz-o întâi ${CUM_SE_INCASEAZA_EGENIUS}. `
      + "Întrebăm din nou singuri, de îndată ce banca ne răspunde.",
    actiune,
    detalii: { comenzi: numere.slice(0, 20) },
  });
}
