/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din rute si din actiuni care
 * si-au verificat deja omul.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { finalizeazaPlataComenzii } from "@/lib/orders/finalizare-plata";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { baniiSAuIntors } from "@/lib/plati/banii-s-au-intors";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { formatPrice, formatPriceValue } from "@/lib/utils/format";
import {
  COD_MONEDA_INGWEBPAY, MONEDA_INGWEBPAY, SESIUNE_PLATA_ING_MS,
  citesteConfigIngwebpay, contulIng, ingwebpayGata, ingwebpayPoateChema, piedicaIntrebariiIng, type IngwebpayConfig,
} from "./config";
import { adresaDeIntoarcereBunaIng, corpulInregistrariiIng } from "./cerere";
import { inregistreazaPlataIng, intreabaStareaLaIng, refuzulOpresteAccesulIng, type CredentialeIng } from "./client";
import { CUM_SE_INTORC_BANII_ING } from "./panou";
import {
  baniiDinStareaIng, hotarasteBanii, inBani, intorsDupaCitire, stareaDinStatusIng, statusIngInCuvinte, toataIntoarsa, treceLaIng,
  type BaniiPlatii, type DecizieBani, type MotivSemnal, type StareIng, type StarePlataIngwebpay,
} from "./stari";

type Admin = SupabaseClient<Database>;
export type RandPlata = Database["public"]["Tables"]["ingwebpay_plati"]["Row"];

/** Cate intrari de istoric pastram pe o plata: destul pentru viata oricarei plati reale. */
const ISTORIC_MAXIM = 60;
/** Pagina ING tine 10 minute (ghidul, 2.3); o refolosim numai cat mai are cel putin doua. */
const MARJA_REFOLOSIRE_MS = 2 * 60_000;
/** Cat asteptam peste ora la care pagina ar fi trebuit sa moara, inainte sa socotim plata expirata. */
const MARJA_EXPIRARE_MS = 5 * 60_000;
/** O plata „creata” mai tanara de atat e probabil inca in zbor (dublul clic): nu se porneste alta. */
const IN_ZBOR_MS = 60_000;
/** O verificare 3-D Secure inceputa mai poate aduce bani cel mult atat de la pornirea platii. */
const TREI_D_SECURE_MS = 30 * 60_000;
/** Cate plati deschise ale aceleiasi comenzi se intreaba la ING inaintea unei plati noi (cele mai noi intai). */
const MAX_INTREBATE_LA_PORNIRE = 4;
/** Cat timp o plata deschisa cu soarta nestiuta opreste o plata noua pe aceeasi comanda. */
const NESTIUTA_OPRESTE_MS = 24 * 3600_000;

/* Motivele scrise pe plata le citeste comerciantul, in caseta comenzii: cu diacritice. */
const MOTIV_EXPIRATA = "Pagina de plată a expirat fără ca plata să fie făcută.";
export const MOTIV_NECUNOSCUTA_LA_ING = "ING WebPay nu mai cunoaște această plată.";
/** Pornirea a murit inainte de raspunsul bancii (randul a ramas „creata”): il inchid pornirea urmatoare si cronul. */
export const MOTIV_PORNIRE_NEINCHEIATA = "Răspunsul ING de la pornire nu a ajuns; clientul nu a primit pagina de plată.";
const MOTIV_ALTA_PORNIRE = "O altă pornire a plății acestei comenzi a ajuns prima la bancă; pe aceasta clientul nu a primit-o.";
const MOTIV_NERECITITA = "Plata nu a putut fi pregătită (baza de date nu a răspuns); clientul nu a primit pagina de plată.";
/**
 * Indexul unic partial din migratie (`order_id` unde `stare = 'creata'`): o singura plata in pregatire pe comanda.
 * Numele lui vine in mesajul erorii 23505 si spune CARE unicitate a cazut (aceasta ori cea a numarului trimis).
 */
const INDEX_IN_PREGATIRE = "ingwebpay_plati_in_pregatire_idx";

function adresaAplicatiei(): string {
  const v = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  return (v || "https://www.edinio.com").replace(/\/+$/, "");
}

/** `returnUrl`: unde aduce ING clientul dupa plata (isi adauga singur `?orderId=`; valoarea aceea nu se crede). */
export function adresaIntoarcerii(idPlata: string): string {
  return `${adresaAplicatiei()}/api/ingwebpay/intoarcere/${idPlata}`;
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

/** Datele cu care se vorbeste cu ING despre O ANUMITA plata: mediul ei, nu neaparat cel de acum. */
function credentialePentru(cfg: IngwebpayConfig, plata: Pick<RandPlata, "mediu">): CredentialeIng {
  return { sandbox: plata.mediu === "test", username: cfg.username, password: cfg.password };
}

/**
 * Configurarea se potriveste cu plata? O plata pornita cu alt utilizator API (ori in alt mediu) nu se poate intreba
 * cu datele de acum: ING ar raspunde ca nu o cunoaste. Atunci se sare, nu se trag concluzii. Fara parola in clar nu
 * se cheama banca deloc.
 *
 * ⚠ NICI CU DATELE DE ACCES REFUZATE (`acces_refuzat_la`): o parola pe care ING a refuzat-o nu se mai trimite pana nu
 * o scrie comerciantul din nou (dupa trei refuzuri la rand banca blocheaza utilizatorul). E singura poarta prin care
 * trece orice intrebare catre ING, deci e si locul intrerupatorului.
 *
 * Regula insasi sta in `piedicaIntrebariiIng` (`config.ts`): aceeasi o citeste si caseta platii, ca sa-i spuna omului
 * DE CE nu poate intreba banca.
 */
export function configPotrivita(cfg: IngwebpayConfig, plata: Pick<RandPlata, "mediu" | "utilizator">): boolean {
  return piedicaIntrebariiIng(cfg, plata) === null;
}

/**
 * Pagina de plata a murit de-a binelea: au trecut cele zece minute ale ei (ghidul, 2.3: „O sesiune de plata ramane
 * deschisa timp de 10 minute, dupa care tranzactia se incheie cu time out”) si inca o marja. Durata e luata din
 * ghid, nu masurata: de aceea marja, si de aceea cronul mai intreaba o data o plata socotita expirata.
 */
export function sesiuneaAMurit(p: Pick<RandPlata, "valabila_pana" | "created_at">, acum = Date.now()): boolean {
  const pana = p.valabila_pana ? Date.parse(p.valabila_pana) : Date.parse(p.created_at) + SESIUNE_PLATA_ING_MS;
  return Number.isFinite(pana) && acum > pana + MARJA_EXPIRARE_MS;
}

/** Cat stim ca s-a intors din plata: 0 = nimic; `null` = s-au intors bani si nu stim cat. */
function intorsulDin(plata: Pick<RandPlata, "intors_bani">): number | null {
  return plata.intors_bani === null || plata.intors_bani === undefined ? null : Number(plata.intors_bani);
}

/**
 * Din plata s-au intors TOTI banii, din cate stim. O asemenea plata nu mai tine comanda (clientul poate plati din
 * nou) si nu mai are ce afla. „Nu stim cat s-a intors” NU e „toti”.
 */
export function intoarsaToata(plata: Pick<RandPlata, "stare" | "suma_bani" | "intors_bani">): boolean {
  return plata.stare === "platita" && toataIntoarsa({ sumaBani: Number(plata.suma_bani), intorsBani: intorsulDin(plata) });
}

async function proprietarul(admin: Admin, businessId: string): Promise<string | null> {
  const p = await proprietariiMagazinelor(admin, [businessId]);
  return p.get(businessId) ?? null;
}

type PlataDeSpus = Pick<RandPlata, "id" | "business_id" | "order_id" | "order_number" | "ing_order_id">;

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
    detalii: { plata: plata.id, ing_order_id: plata.ing_order_id, ...detalii },
  });
}

/** Ce a scris baza dupa o verificare neprimita de ING. `scris: false` = baza nu a putut nota nimic. */
export type SocotealaRefuzIng = {
  scris: boolean;
  /** Cate verificari la rand nu a primit ING pentru contul acesta, cu tot cu aceasta; `null` = nu stim. */
  refuzuri: number | null;
  /** Chemarea asta a pus intrerupatorul pe configurarea salvata (numai ea ii scrie comerciantului). */
  opritAcum: boolean;
};

/**
 * ING NU A PRIMIT datele de acces ale unui cont: se noteaza in baza (`ingwebpay_noteaza_refuz`).
 *
 * - Socoteala contului (magazin, mediu, utilizator) creste cu unu, durabil: dupa ea se cere confirmarea omului la a
 *   treia verificare (regula 3 din `config.ts`).
 * - Cu `opreste` (refuz DOVEDIT), baza pune si intrerupatorul pe configurarea salvata, daca e a ACELUIASI cont si
 *   are inca versiunea `versiune` (cea citita de apelant inaintea cererii). Un refuz sosit tarziu, pentru date pe
 *   care comerciantul tocmai le-a inlocuit, ori unul pentru alt utilizator decat cel salvat, nu opreste nimic.
 */
export async function numaraRefuzulIng(
  admin: Admin,
  p: {
    businessId: string;
    cont: Pick<IngwebpayConfig, "sandbox" | "username">;
    versiune: string;
    opreste: boolean;
    mesaj: string;
    actiune: string;
  },
): Promise<SocotealaRefuzIng> {
  const { mediu, utilizator } = contulIng(p.cont);
  const { data, error } = await admin.rpc("ingwebpay_noteaza_refuz", {
    p_business_id: p.businessId, p_mediu: mediu, p_utilizator: utilizator, p_versiune: p.versiune,
    p_opreste: p.opreste, p_mesaj: p.mesaj.slice(0, 300),
  });
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (error || !o) {
    await logError({
      action: p.actiune,
      message: `refuzul datelor de acces ING WebPay nu s-a putut nota${p.opreste ? ", deci intrerupatorul NU e pus" : ""}: ${error?.message ?? "raspuns fara forma asteptata"}`,
      details: { mediu },
      businessId: p.businessId,
      severity: "critical",
    });
    return { scris: false, refuzuri: null, opritAcum: false };
  }
  const n = Number(o.refuzuri);
  return { scris: true, refuzuri: Number.isSafeInteger(n) && n >= 0 ? n : null, opritAcum: o.oprit_acum === true };
}

/** De unde a venit refuzul care a oprit platile: incepe vestea catre comerciant. */
type LoculRefuzului = "pornire" | "intrebare" | "verificare" | "salvare";

/**
 * Vestea catre comerciant: platile prin ING WebPay sunt oprite pana scrie din nou datele de acces.
 *
 * ⚠ NU SPUNE MAI MULT DECAT STIM. Cuvintele bancii pentru o parola gresita nu sunt masurate, iar un refuz nelamurit
 * opreste si el cererile (`client.ts`, regula 3): vestea spune ca banca a refuzat CEREREA facuta cu datele din
 * configurare si da raspunsul ei intreg, nu afirma ca parola e gresita.
 */
async function spuneCaPlatileSuntOprite(
  admin: Admin,
  p: { businessId: string; mediu: "test" | "live"; raspuns: string; actiune: string; deUnde: LoculRefuzului; plata?: PlataDeSpus | null },
): Promise<void> {
  const nr = p.plata?.order_number;
  const intamplare = p.deUnde === "pornire"
    ? `Un client a vrut să plătească${nr ? ` comanda ${nr}` : ""} prin ING WebPay, dar banca a refuzat cererea făcută cu utilizatorul API și parola din configurare.`
    : p.deUnde === "intrebare"
      ? `Am vrut să aflăm de la ING WebPay starea plății${nr ? ` comenzii ${nr}` : ""}, dar banca a refuzat cererea făcută cu utilizatorul API și parola din configurare.`
      : p.deUnde === "verificare"
        ? "La verificarea legăturii, ING WebPay a refuzat cererea făcută cu utilizatorul API și parola din configurare."
        : "La salvarea configurării, ING WebPay a refuzat parola scrisă în formular. E pentru același utilizator API ca parola salvată, deci nu mai știm dacă cea salvată mai e bună.";
  const titlu = "ING WebPay: plățile sunt oprite până scrii din nou datele de acces";
  const mesaj = `${intamplare} ${p.raspuns} `
    + "Ca să nu trimitem din nou o parolă greșită (după trei refuzuri la rând ING blochează utilizatorul, iar deblocarea o cere la telefon "
    + "reprezentantul firmei), am oprit plățile prin ING WebPay și verificarea plăților începute. Scrie utilizatorul API și parola corecte în "
    + "Integrări > ING WebPay și salvează: totul repornește imediat ce ING le primește. Dacă ai schimbat de curând parola în consola ING, scrie-o pe cea nouă.";
  const detalii = { mediu: p.mediu, motiv: "acces_refuzat", deUnde: p.deUnde };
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

/**
 * ═══ INTRERUPATORUL: ING A REFUZAT O CERERE FACUTA CU DATELE SALVATE ═══
 *
 * Se cheama dupa ORICE raspuns al bancii socotit refuz al datelor de acces (`client.ts`): inregistrarea refuzata cu
 * un motiv care opreste accesul (`refuzulOpresteAccesulIng`), intrebarea refuzata cu `deAcces`, „Verifica legatura”
 * refuzata. De aici incolo nimic nu mai pleaca la ING cu datele astea, pana cand ING primeste o parola scrisa de om.
 * Regula si motivul ei (trei parole gresite la rand blocheaza utilizatorul la banca): antetul din `config.ts`.
 *
 * 1. ⚠ `cfg` SE MARCHEAZA PE LOC, inaintea oricarei scrieri: cine il mai are in mana (bucla de la pornire, cronul,
 *    care tine o configurare pe magazin pentru tot runul) nu mai trece de `configPotrivita`, chiar daca baza nu
 *    raspunde.
 * 2. Refuzul se noteaza in baza (`numaraRefuzulIng`): socoteala contului creste, iar intrerupatorul se pune pe
 *    versiunea datelor cu care s-a facut cererea.
 * 3. Comerciantul afla O DATA: numai chemarea care a pus intrerupatorul ii scrie. Daca baza nu poate nota, i se scrie
 *    oricum (cel mult o data la sase ore): fara intrerupator, tocmai atunci trebuie sa afle.
 */
export async function noteazaAccesulRefuzatIng(
  admin: Admin,
  cfg: IngwebpayConfig,
  p: {
    businessId: string;
    /** Ce a raspuns ING, in cuvintele clientului nostru (poarta codul si mesajul bancii). */
    raspuns: string;
    actiune: string;
    deUnde: "pornire" | "intrebare" | "verificare";
    plata?: PlataDeSpus | null;
  },
): Promise<SocotealaRefuzIng> {
  const versiune = cfg.versiune_acces;
  const raspuns = p.raspuns.slice(0, 300);
  const cont = { sandbox: cfg.sandbox, username: cfg.username };
  cfg.acces_refuzat_la = new Date().toISOString();
  cfg.acces_refuzat_mesaj = raspuns;
  cfg.legatura_verificata = false;

  const socoteala = await numaraRefuzulIng(admin, { businessId: p.businessId, cont, versiune, opreste: true, mesaj: raspuns, actiune: p.actiune });
  if (!socoteala.scris) {
    /* Plafonul e al vestii ASTEIA (`:acces`): o veste de configurare spusa cu putin inainte nu o inghite. */
    if (!(await consumaLimita(`ingwebpay-configurare:${p.businessId}:acces`, 1, 6 * 3600)).permis) return socoteala;
  } else if (!socoteala.opritAcum) {
    /* L-a pus altcineva cu o clipa inainte (si i-a scris comerciantului), ori datele au fost intre timp inlocuite. */
    return socoteala;
  }
  await spuneCaPlatileSuntOprite(admin, { businessId: p.businessId, mediu: contulIng(cont).mediu, raspuns, actiune: p.actiune, deUnde: p.deUnde, plata: p.plata });
  return socoteala;
}

/**
 * ING NU A PRIMIT o parola SCRISA ACUM in formular (salvarea din panou). Nimic din formular nu se salveaza; aici se
 * tine numai socoteala si, daca refuzul e dovedit iar parola era pentru utilizatorul salvat, se opresc si datele
 * salvate.
 *
 * ⚠ DE CE O PAROLA SCRISA OPRESTE DATELE SALVATE. Omul a scris alta parola pentru ACELASI utilizator: de regula
 * fiindca a schimbat-o la ING, deci cea salvata nu mai e buna. Banca numara parolele gresite pe utilizator, oricine
 * le-ar trimite: doua incercari gresite in formular si o plata pornita cu parola veche ar fi trei la rand. Daca omul
 * doar a gresit o litera, platile repornesc de indata ce scrie parola buna.
 *
 * `dovedit: false` = n-a venit niciun raspuns (retea, timp depasit): se numara (cererea poate a ajuns la banca), dar
 * nu opreste nimic.
 */
export async function noteazaVerificareaNeprimitaIng(
  admin: Admin,
  p: {
    businessId: string;
    /** Contul pentru care s-a scris parola. */
    cont: Pick<IngwebpayConfig, "sandbox" | "username">;
    /** `versiune_acces` a configurarii salvate, citita inaintea verificarii. */
    versiuneSalvata: string;
    dovedit: boolean;
    raspuns: string;
    actiune: string;
  },
): Promise<SocotealaRefuzIng> {
  const raspuns = p.raspuns.slice(0, 300);
  const socoteala = await numaraRefuzulIng(admin, {
    businessId: p.businessId, cont: p.cont, versiune: p.versiuneSalvata, opreste: p.dovedit, mesaj: raspuns, actiune: p.actiune,
  });
  if (socoteala.opritAcum) {
    await spuneCaPlatileSuntOprite(admin, { businessId: p.businessId, mediu: contulIng(p.cont).mediu, raspuns, actiune: p.actiune, deUnde: "salvare" });
  }
  return socoteala;
}

/**
 * ING A PRIMIT datele de acces ale unui cont (`ingwebpay_noteaza_primire`): socoteala lui se sterge, iar configurarea
 * salvata, daca e a aceluiasi cont, are versiunea `versiune` si nu e oprita, se bifeaza verificata. Nu arunca si nu
 * opreste nimic: o socoteala ramasa nestearsa inseamna cel mult o confirmare ceruta in plus.
 */
export async function noteazaPrimireaIng(
  admin: Admin,
  p: { businessId: string; cont: Pick<IngwebpayConfig, "sandbox" | "username">; versiune: string; actiune: string },
): Promise<void> {
  const { mediu, utilizator } = contulIng(p.cont);
  const { error } = await admin.rpc("ingwebpay_noteaza_primire", {
    p_business_id: p.businessId, p_mediu: mediu, p_utilizator: utilizator, p_versiune: p.versiune,
  });
  if (error) {
    await logError({
      action: p.actiune,
      message: `primirea datelor de acces ING WebPay nu s-a putut nota (socoteala refuzurilor a ramas): ${error.message}`,
      details: { mediu },
      businessId: p.businessId,
      severity: "error",
    });
  }
}

/** Cate verificari la rand nu a primit ING pentru un cont, din cate tine minte baza. `null` = baza nu a raspuns. */
export async function refuzurileContuluiIng(
  admin: Admin,
  businessId: string,
  cont: Pick<IngwebpayConfig, "sandbox" | "username">,
): Promise<number | null> {
  const { mediu, utilizator } = contulIng(cont);
  if (!utilizator) return 0;
  const { data, error } = await admin
    .from("ingwebpay_refuzuri")
    .select("refuzuri")
    .eq("business_id", businessId).eq("mediu", mediu).eq("utilizator", utilizator)
    .maybeSingle();
  if (error) return null;
  const n = Number(data?.refuzuri ?? 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/* Sumele din mesajele catre comerciant, ca in restul panoului („76,95 lei”, „1.234,50 lei”), nu „76.95 lei”. */
const lei = (bani: number) => formatPrice(bani / 100);

/** Cum gaseste comerciantul plata in consola ING: dupa numarul ei de acolo si dupa id. */
function referinta(plata: Pick<RandPlata, "numar_ing" | "numar_trimis" | "ing_order_id">): string {
  const numar = plata.numar_ing || plata.numar_trimis;
  const id = plata.ing_order_id ? `id ${plata.ing_order_id}` : "";
  return [numar ? `numărul ${numar} la ING` : "", id].filter(Boolean).join(", ") || "fără id ING";
}

/** Banii se intorc numai din consola ING; Edinio nu are un apel pentru asta. Aceleasi cuvinte ca in caseta platii. */
const CUM_SE_INTORC = CUM_SE_INTORC_BANII_ING;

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

/**
 * Porneste plata ING WebPay a unei comenzi si intoarce adresa paginii de plata a bancii.
 *
 * ⚠ RANDUL SE SCRIE INAINTEA APELULUI („creata”), cu id-ul care intra in adresa de intoarcere. Legatura cu plata de
 * la ING (`ing_order_id`) se scrie INAINTE ca omul sa fie trimis la plata: fara ea, plata nu s-ar mai putea intreba
 * (ING nu trimite notificari), deci o plata facuta ar ramane nevazuta.
 *
 * ⚠ DUBLUL CLIC SI INTOARCEREA DIN PAGINA BANCII nu fac o a doua plata: o plata inca deschisa la ING, pe aceeasi
 * suma si cu acelasi utilizator, cu pagina inca vie, se REFOLOSESTE (dupa ce o intrebam la ING ca e inca deschisa).
 * Doua pagini de plata vii pe aceeasi comanda inseamna un client care poate plati de doua ori.
 *
 * ⚠⚠ DOUA PORNIRI SOSITE IN ACEEASI CLIPA NU AJUNG AMANDOUA LA BANCA. Refolosirea de mai sus e o citire urmata de o
 * scriere: doua cereri sosite deodata (dublul clic pe „Incearca din nou”, doua file) citesc amandoua „nicio plata
 * deschisa” si ar inregistra fiecare cate o pagina de plata (gasit la proba pe simulator, 06.12.2026: trei porniri
 * deodata, trei pagini la banca). Le desparte BAZA, nu ceasul:
 *   1. indexul unic `ingwebpay_plati_in_pregatire_idx` ingaduie o singura plata „creata” pe comanda: a doua scriere
 *      cade (23505), iar pornirea ei se opreste cu „se pregateste”;
 *   2. dupa scriere, platile comenzii se RECITESC: una pe care n-o stiam (o pornire care a apucat sa termine intre
 *      citirea si scrierea mea, cat am asteptat eu banca) are deja pagina ei, deci ma opresc;
 *   3. un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere (altfel
 *      indexul ar tine comanda fara plata pana la cron). Daca nu se lasa inchis, pornirea se opreste.
 *
 * ⚠⚠ O PLATA NOUA NU SE PORNESTE CAT SOARTA UNEIA MAI VECHI E NESTIUTA. ING nu trimite notificari: o plata facuta in
 * ultimul minut al paginii, cu fereastra inchisa inainte de intoarcere, o afla numai intrebarea. Deci inaintea unei
 * plati noi se intreaba FIECARE plata inca deschisa a comenzii (nu doar cea cu pagina vie): platita ori
 * pre-autorizata = clientul merge la confirmare; in verificare 3-D Secure = asteapta; fara raspuns = nu se
 * porneste alta (cel mult o zi de la pornirea ei). Altfel clientul ar putea plati a doua oara o comanda deja platita.
 */
export async function pornestePlataIngwebpay(
  admin: Admin,
  p: { orderId: string; businessId: string },
): Promise<RezultatPornire> {
  const [{ data: order, error: eO }, { data: st, error: eS }, { data: biz, error: eB }] = await Promise.all([
    admin.from("orders")
      .select("id, business_id, order_number, total, status, payment_status, payment_method, customer_email")
      .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle(),
    admin.from("store_settings").select("ingwebpay_config").eq("business_id", p.businessId).maybeSingle(),
    admin.from("businesses").select("slug, business_name, store_name").eq("id", p.businessId).maybeSingle(),
  ]);
  if (eO || eS || eB) {
    await logError({ action: "ingwebpay/start", message: `citire picata: ${(eO ?? eS ?? eB)!.message}`, details: { orderId: p.orderId }, businessId: p.businessId, severity: "error" });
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
  if (order.payment_method !== "ingwebpay") return { ok: false, status: 400, mesaj: "Comanda nu are aleasa plata prin ING WebPay." };
  if (order.payment_status === "paid" || order.payment_status === "refunded") {
    return { ok: false, status: 400, mesaj: "Comanda a fost deja platita." };
  }
  if (order.status === "cancelled" || order.status === "refunded") return { ok: false, status: 400, mesaj: "Comanda a fost anulata." };

  const raw = st?.ingwebpay_config ?? null;
  if (!ingwebpayGata(raw)) return { ok: false, status: 400, mesaj: "Plata prin ING WebPay nu este disponibila la acest magazin." };
  if (!ingwebpayPoateChema(raw)) {
    /* Serverul citeste cu cheia de serviciu, deci parola trebuia sa vina decriptata. Textul cifrat nu pleaca la banca. */
    await logError({ action: "ingwebpay/start", message: "parola ING WebPay a ajuns nedecriptata la server; plata nu se porneste", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  const cfg = citesteConfigIngwebpay(raw);
  const sumaBani = inBani(order.total);
  if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0) return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
  const mediu = cfg.sandbox ? "test" : "live";
  const credentiale: CredentialeIng = { sandbox: cfg.sandbox, username: cfg.username, password: cfg.password };

  const { data: existente, error: eE } = await admin
    .from("ingwebpay_plati")
    .select("*")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (eE) {
    await logError({ action: "ingwebpay/start", message: `platile existente nu s-au putut citi: ${eE.message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  const lista = (existente ?? []) as RandPlata[];
  /*
   * O plata deja facuta ori pre-autorizata (comanda poate fi inca nemarcata: cronul n-a ajuns la ea, ori suma s-a
   * schimbat) nu se mai porneste o data: clientul merge pe pagina de confirmare, nu la o a doua plata.
   *
   * ⚠ AFARA DE CEA DIN CARE S-AU INTORS TOTI BANII: o plata nelegata de comanda, intoarsa de comerciant din consola
   * ING, nu mai tine comanda, iar clientul trebuie sa poata plati din nou. Se judeca dupa ce STIM (`intors_bani`):
   * intoarsa doar in parte, ori cu suma nestiuta, plata ramane oprita.
   */
  const confirmare = biz?.slug ? adreseleConfirmarii(biz.slug, order.id).reusita : null;
  const laConfirmare = (): RezultatPornire => (confirmare ? { ok: true, adresa: confirmare } : { ok: false, status: 409, mesaj: DEJA_FACUTA });
  if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();
  if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const deschise = lista.filter((x) => (x.stare === "trimisa" || x.stare === "in_curs") && !!x.ing_order_id && configPotrivita(cfg, x));
  for (const x of deschise.slice(0, MAX_INTREBATE_LA_PORNIRE)) {
    const varsta = Date.now() - Date.parse(x.created_at);
    const refolosibila = Number(x.suma_bani) === sumaBani && !!x.adresa_plata
      && !!x.valabila_pana && Date.parse(x.valabila_pana) - MARJA_REFOLOSIRE_MS > Date.now();
    const r = await intreabaStareaLaIng(credentiale, x.ing_order_id!);
    if (r.fel === "refuz" && r.deAcces) {
      /*
       * ⚠⚠ DUPA UN REFUZ DE ACCES NU SE MAI FACE NICIO CERERE: nici pentru celelalte plati deschise ale comenzii,
       * nici inregistrarea unei plati noi. Fiecare ar fi inca o parola gresita trimisa la banca. Clientul nu e
       * trimis nici pe pagina veche, chiar daca mai traieste: o plata facuta acolo n-am mai putea-o confirma.
       */
      await noteazaAccesulRefuzatIng(admin, cfg, { businessId: p.businessId, raspuns: r.mesaj, actiune: "ingwebpay/start", deUnde: "intrebare", plata: x });
      return { ok: false, status: 502, mesaj: NEPORNITA };
    }
    if (r.fel === "negasita") {
      /* ING nu stie de plata asta: n-are de unde aduce bani. Odata moarta si pagina ei, se inchide. */
      if (sesiuneaAMurit(x)) await inchidePlataDeschisaIngwebpay(admin, x, "expirata", MOTIV_NECUNOSCUTA_LA_ING);
      continue;
    }
    const a = r.fel === "stare" ? await aplicaStareaIngwebpay(admin, x, r.stare, "pornire") : null;
    if (!a || a.fel !== "aplicata") {
      /* Nu stim ce s-a intamplat cu plata asta (ING n-a raspuns ori a refuzat intrebarea, raspuns despre alta plata, baza). */
      if (refolosibila) return { ok: true, adresa: x.adresa_plata! };
      if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };
      continue;
    }
    if (a.stare === "preautorizata") return laConfirmare();
    if (a.stare === "platita") {
      if (!toataIntoarsa({ sumaBani: Number(x.suma_bani), intorsBani: a.intors })) return laConfirmare();
      continue;
    }
    if (a.stare === "trimisa" || a.stare === "in_curs") {
      if (refolosibila) return { ok: true, adresa: x.adresa_plata! };
      /* Clientul e in mijlocul verificarii 3-D Secure, in alta fereastra: o plata noua acum ar putea fi a doua. */
      if (a.stare === "in_curs" && varsta < TREI_D_SECURE_MS) return { ok: false, status: 409, mesaj: IN_VERIFICARE };
    }
    /* Respinsa, expirata, ori neplatita cu pagina pe sfarsite ori pe alta suma: nu opreste o plata noua. */
  }

  // ─── O plata noua ─────────────────────────────────────────────────────────
  /*
   * ⚠ ADRESA DE INTOARCERE SE JUDECA INAINTE DE A SCRIE CEVA. Una gresita e o problema a PLATFORMEI
   * (`NEXT_PUBLIC_APP_URL`), nu a comenzii: opreste toate platile ING pana e reparata. Se spune deci ca atare (503,
   * urma critica), nu „totalul nu poate fi platit” (asa iesea inainte de proba in browser din 06.12.2026).
   * Numai `next dev` ingaduie masina proprie pe http: orice build (productie, previzualizare) are NODE_ENV
   * „production” si cere https.
   */
  const ingaduieIntoarcereaLocala = process.env.NODE_ENV === "development";
  if (!adresaDeIntoarcereBunaIng(adresaIntoarcerii(randomUUID()), ingaduieIntoarcereaLocala)) {
    await logError({ action: "ingwebpay/start", message: "adresa de intoarcere a platformei nu e o adresa https (NEXT_PUBLIC_APP_URL): nicio plata ING WebPay nu poate porni", details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 503, mesaj: NEPORNITA };
  }
  /*
   * ⚠ RANDURILE „creata” RAMASE DE LA PORNIRI MOARTE se inchid acum (cele tinere au oprit pornirea mai sus). Functia
   * lor a murit inainte de raspunsul bancii, deci clientul n-a primit nicio pagina; lasate asa, indexul unic ar tine
   * comanda fara plata pana le inchide cronul. Scrierea e conditionata de stare: daca randul nu se lasa inchis (baza
   * a cazut, ori pornirea aceea tocmai a terminat), NU mergem mai departe peste el.
   */
  for (const x of lista) {
    if (x.stare === "creata" && !(await inchidePlataDeschisaIngwebpay(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA))) {
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    }
  }
  let plata: RandPlata | null = null;
  let campuri: Record<string, string> | null = null;
  for (let incercare = 0; incercare < 2 && !plata; incercare++) {
    const id = randomUUID();
    let corp: ReturnType<typeof corpulInregistrariiIng>;
    try {
      corp = corpulInregistrariiIng({
        utilizator: cfg.username,
        parola: cfg.password,
        sumaBani,
        adresaIntoarcere: adresaIntoarcerii(id),
        numarComanda: order.order_number,
        numeMagazin: biz?.store_name || biz?.business_name || "",
        idPlata: id,
        cineDaNumarul: cfg.numar_comanda,
        email: order.customer_email,
        trimiteEmail: cfg.trimite_email,
        ingaduieIntoarcereaLocala,
      });
    } catch (e) {
      await logError({ action: "ingwebpay/start", message: `cererea catre ING nu s-a putut alcatui: ${(e as Error).message}`, details: { orderId: order.id }, businessId: p.businessId, severity: "error" });
      return { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." };
    }
    const { data, error } = await admin
      .from("ingwebpay_plati")
      .insert({
        id,
        business_id: order.business_id,
        order_id: order.id,
        order_number: order.order_number,
        mediu,
        utilizator: cfg.username,
        numar_trimis: corp.numarTrimis,
        suma_bani: sumaBani,
        moneda: MONEDA_INGWEBPAY,
        stare: "creata",
      })
      .select("*")
      .single();
    if (data) {
      plata = data as RandPlata;
      campuri = corp.campuri;
    } else if (error?.code === "23505" && error.message.includes(INDEX_IN_PREGATIRE)) {
      /* Alta pornire a aceleiasi comenzi a scris prima: ea merge la banca, aceasta se opreste. Nimic de consemnat. */
      return { ok: false, status: 409, mesaj: SE_PREGATESTE };
    } else if (!error || error.code !== "23505") {
      await logError({ action: "ingwebpay/start", message: `plata nu s-a putut scrie: ${error?.message ?? "fara rand"}`, details: { orderId: order.id }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
  }
  if (!plata || !campuri) return { ok: false, status: 503, mesaj: NEPREGATITA };

  /*
   * ⚠⚠ RECITIREA DE DUPA SCRIERE (capul functiei, pct. 2). Cat timp randul meu e „creata”, nicio alta pornire a
   * comenzii nu mai poate scrie; ce a scris vreuna INAINTE de mine si n-am vazut la prima citire apare acum. Cele mai
   * noi `lista.length + 1` randuri sunt al meu si cele stiute: orice alt id e o plata pe care n-am judecat-o, deci
   * la banca nu mai pleaca nimic. Clientul reia, iar pornirea urmatoare o vede si o judeca (o intreaba, o refoloseste).
   */
  const idMeu = plata.id;
  const stiute = new Set(lista.map((x) => x.id));
  const { data: acum, error: eR } = await admin
    .from("ingwebpay_plati")
    .select("id")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(lista.length + 1);
  if (eR || !acum) {
    await inchidePlataDeschisaIngwebpay(admin, plata, "eroare", MOTIV_NERECITITA);
    await logError({ action: "ingwebpay/start", message: `platile comenzii nu s-au putut reciti dupa scriere: ${eR?.message ?? "fara raspuns"}`, details: { orderId: order.id, plata: idMeu }, businessId: p.businessId, severity: "error" });
    return { ok: false, status: 503, mesaj: NEPREGATITA };
  }
  if (acum.some((x) => x.id !== idMeu && !stiute.has(x.id))) {
    await inchidePlataDeschisaIngwebpay(admin, plata, "eroare", MOTIV_ALTA_PORNIRE);
    return { ok: false, status: 409, mesaj: SE_PREGATESTE };
  }

  const r = await inregistreazaPlataIng(credentiale, campuri);
  const la = new Date().toISOString();

  if (r.fel === "creata") {
    const { data: scrise, error } = await admin
      .from("ingwebpay_plati")
      .update({
        stare: "trimisa",
        status_ing: 0,
        ing_order_id: r.orderId,
        adresa_plata: r.formUrl,
        valabila_pana: new Date(Date.now() + SESIUNE_PLATA_ING_MS).toISOString(),
        istoric: [{ la, fel: "inregistrata", stare: "trimisa" }],
      })
      .eq("id", plata.id).eq("stare", "creata")
      .select("id");
    if (error || !scrise || scrise.length === 0) {
      /*
       * ⚠ LEGATURA CU PLATA SE SCRIE INAINTE SA TRIMITEM OMUL LA PLATA. Fara `ing_order_id` plata nu se mai poate
       * intreba, iar ING nu ne anunta nimic: o plata facuta ar ramane nevazuta. Mai bine o pornire refuzata, pe care
       * clientul o reia imediat; plata ramasa neplatita la ING expira singura.
       */
      await logError({ action: "ingwebpay/start", message: `raspunsul ING nu s-a scris: ${error?.message ?? "randul nu mai era «creata»"}`, details: { orderId: order.id, plata: plata.id, ing_order_id: r.orderId }, businessId: p.businessId, severity: "critical" });
      return { ok: false, status: 503, mesaj: NEPREGATITA };
    }
    return { ok: true, adresa: r.formUrl };
  }

  if (r.fel === "fara_pagina") {
    await admin.from("ingwebpay_plati").update({ stare: "eroare", ing_order_id: r.orderId, motiv: r.mesaj, istoric: [{ la, fel: "fara_pagina" }] })
      .eq("id", plata.id).eq("stare", "creata");
    await logError({ action: "ingwebpay/start", message: r.mesaj, details: { orderId: order.id, plata: plata.id }, businessId: p.businessId, severity: "critical" });
    return { ok: false, status: 502, mesaj: NEPORNITA };
  }

  await admin.from("ingwebpay_plati").update({
    stare: "eroare",
    motiv: r.mesaj.slice(0, 500),
    istoric: [{ la, fel: r.fel, status: r.status, cod: r.cod }],
  }).eq("id", plata.id).eq("stare", "creata");

  await logError({
    action: "ingwebpay/start",
    message: `${r.fel === "refuz" ? `ING a refuzat plata (${r.motiv})` : "raspuns necunoscut de la ING"}: ${r.mesaj}`,
    details: { orderId: order.id, plata: plata.id, status: r.status, cod: r.cod, mediu },
    businessId: p.businessId,
    severity: r.fel === "refuz" && r.motiv !== "duplicat" ? "critical" : "error",
  });
  if (r.fel === "refuz" && refuzulOpresteAccesulIng(r.motiv)) {
    /*
     * ⚠ Refuz al datelor de acces, ori unul nelamurit (care se poarta la fel): intrerupatorul. Nicio alta cerere nu
     * mai pleaca la ING pana nu scrie comerciantul datele din nou.
     */
    await noteazaAccesulRefuzatIng(admin, cfg, { businessId: p.businessId, raspuns: r.mesaj, actiune: "ingwebpay/start", deUnde: "pornire", plata });
  } else if (r.fel === "refuz" && (r.motiv === "moneda" || r.motiv === "numar_lipsa" || r.motiv === "numar_gresit")
    && (await consumaLimita(`ingwebpay-configurare:${p.businessId}:${r.motiv}`, 1, 6 * 3600)).permis) {
    /*
     * ⚠ Utilizatorul pe alta moneda si nepotrivirea despre cine da numarul comenzii se spun COMERCIANTULUI: pana nu
     * le repara, niciun client nu poate plati, iar el n-ar afla decat din vanzarile pierdute. O data la sase ore
     * PENTRU FIECARE MOTIV.
     *
     * ⚠ DE CE PLAFONUL E PE MOTIV, nu unul pe magazin. Omul citeste vestea si schimba ceva in configurare; daca dupa
     * schimbare banca refuza din ALT motiv (a ales „Îl dă magazinul”, iar contul lui cere de fapt numarul bancii; a
     * scris alt utilizator, care e pe alta moneda), vestea noua e tocmai cea care ii spune ca n-a reparat nimic. Cu
     * un singur plafon ea era inghitita sase ore, iar el credea ca platile merg (gasit la proba pe simulator,
     * 06.12.2026: a doua nepotrivire, la un minut dupa prima, n-a mai ajuns la comerciant).
     */
    const [titlu, mesaj] = vesteaDeConfigurare(r.motiv, r.mesaj);
    await spune(admin, plata, "ingwebpay/start", titlu, mesaj, { cod: r.cod, mediu, motiv: r.motiv });
  }
  return { ok: false, status: 502, mesaj: NEPORNITA };
}

/**
 * Ce i se spune comerciantului cand ING refuza inregistrarea din cauza configurarii de la banca (nu a datelor de
 * acces: pentru ele e intrerupatorul, `noteazaAccesulRefuzatIng`). Cu diacritice: e pentru panou.
 *
 * ⚠ NUMELE CAMPULUI SI ALE VARIANTELOR SUNT CELE DIN PAGINA DE CONFIGURARE (`IngwebpayConfigClient`), litera cu
 * litera: omul le cauta dupa ce citeste vestea. Proba de recensamant le tine legate.
 */
function vesteaDeConfigurare(motiv: "moneda" | "numar_lipsa" | "numar_gresit", raspuns: string): [string, string] {
  const pana = "Până atunci, clienții nu pot plăti prin ING WebPay.";
  switch (motiv) {
    case "moneda":
      return ["ING WebPay: utilizatorul API nu e pentru lei",
        "Un client a vrut să plătească prin ING WebPay, dar utilizatorul API din configurare nu acceptă plăți în lei (RON). "
        + `ING dă câte un utilizator API pentru fiecare monedă: scrie-l pe cel pentru RON în Integrări > ING WebPay. ${raspuns} ${pana}`];
    case "numar_lipsa":
      return ["ING WebPay așteaptă numărul comenzii de la magazin",
        "Un client a vrut să plătească prin ING WebPay, dar banca a răspuns că lipsește numărul comenzii: contul tău e configurat la ING "
        + `să primească numărul de la magazin. În Integrări > ING WebPay, la „Numărul comenzii pe pagina de plată”, alege „Îl dă magazinul”. ${pana}`];
    case "numar_gresit":
      return ["ING WebPay nu primește numărul comenzii trimis de magazin",
        "Un client a vrut să plătească prin ING WebPay, dar banca a respins numărul comenzii trimis de Edinio: contul tău e probabil "
        + `configurat la ING ca numărul să îl dea banca. În Integrări > ING WebPay, la „Numărul comenzii pe pagina de plată”, alege „Îl dă ING”. ${pana}`];
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. STAREA PLATII (intoarcerea clientului, cronul, butonul din panou)
// ═══════════════════════════════════════════════════════════════════════════

export type SursaStare = "intoarcere" | "cron" | "pornire" | "panou";

export type RezultatAplicare =
  | {
    fel: "aplicata";
    stare: StarePlataIngwebpay;
    decizie: DecizieBani["fel"];
    /** Cat stim ca s-a intors din plata, dupa citirea asta (0 = nimic; `null` = nu stim cat). */
    intors: number | null;
    /** Citirea asta a aflat bani intorsi pe care nu-i stiam. */
    intorsSchimbat: boolean;
  }
  /** Baza n-a raspuns ori o marcare a picat: intrebarea trebuie reluata. */
  | { fel: "reincearca"; mesaj: string }
  /** Raspunsul nu e despre plata asta (alt id, alt numar de comanda): ignorat, spus in jurnal. */
  | { fel: "straina"; mesaj: string };

/** Raspunsul vorbeste despre alta plata decat cea intrebata? `null` = nu. */
function altaPlata(plata: RandPlata, s: StareIng): string | null {
  if (s.ecouOrderId && plata.ing_order_id && s.ecouOrderId !== plata.ing_order_id) {
    return `raspunsul e despre plata ING ${s.ecouOrderId.slice(0, 40)}, nu despre ${plata.ing_order_id}`;
  }
  if (s.orderNumber && plata.numar_trimis && s.orderNumber !== plata.numar_trimis) {
    return `raspunsul e despre comanda ING ${s.orderNumber.slice(0, 40)}, nu despre ${plata.numar_trimis}`;
  }
  if (s.orderNumber && plata.numar_ing && s.orderNumber !== plata.numar_ing) {
    return `raspunsul e despre comanda ING ${s.orderNumber.slice(0, 40)}, nu despre ${plata.numar_ing}`;
  }
  return null;
}

/**
 * Aplica starea spusa de ING pe o plata, apoi face ce cere regula despre bani (`hotarasteBanii`).
 *
 * ⚠ RANDUL SE SCRIE INAINTE DE EFECTE, cu doua conditii in `WHERE`: starea si `updated_at` citite. Doua intrebari
 * sosite deodata (intoarcerea clientului si cronul) nu pot scrie amandoua peste aceeasi citire; a doua reciteste si
 * se aplica peste prima.
 *
 * ⚠ BANII INTORSI SE TIN MINTE IN ACEEASI SCRIERE. Raspunsul ING spune dintr-o data si starea, si cat e incasat acum,
 * deci `intors_bani` se scrie odata cu starea: numai cine a scris cresterea o spune comerciantului, o singura data.
 * Daca vestea nu se poate duce la capat (baza cazuta), cresterea se da inapoi, ca intrebarea urmatoare s-o reia.
 *
 * ⚠ REGULA DESPRE BANI SE REIA la fiecare citire a unei plati intrate, nu doar la prima: daca marcarea comenzii a
 * picat, intrebarea urmatoare o reia (`finalizeazaPlataComenzii` e idempotenta). Ce se spune omului se tine minte in
 * `semnal`: acelasi motiv nu se spune de doua ori, oricate intrebari ar urma.
 */
export async function aplicaStareaIngwebpay(
  admin: Admin,
  plata: RandPlata,
  citita: StareIng,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const straina = altaPlata(plata, citita);
  if (straina) {
    await logError({ action: `ingwebpay/${sursa}`, message: `raspunsul ING nu e despre plata intrebata: ${straina}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return { fel: "straina", mesaj: straina };
  }
  const dinStatus = stareaDinStatusIng(citita.status);
  if (dinStatus === null) {
    await logError({ action: `ingwebpay/${sursa}`, message: `status ING necunoscut: ${citita.status}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
    return { fel: "aplicata", stare: plata.stare as StarePlataIngwebpay, decizie: "nimic", intors: intorsulDin(plata), intorsSchimbat: false };
  }

  let curenta = plata;
  for (let incercare = 0; incercare < 3; incercare++) {
    const anterioara = curenta.stare as StarePlataIngwebpay;
    /*
     * ⚠ „Inregistrata, neplatita” (0) dupa ce pagina de plata a murit = plata nu mai poate fi facuta: `expirata`.
     * Se hotaraste AICI, in aceeasi scriere conditionata, ca toate drumurile (pornirea, intoarcerea, cronul,
     * butonul din panou) sa o hotarasca la fel. `platita` bate si `expirata`: daca banca spune mai tarziu ca banii
     * au intrat, plata redevine platita (cronul mai intreaba o data o plata expirata, tocmai pentru asta).
     */
    const noua: StarePlataIngwebpay = dinStatus === "trimisa" && sesiuneaAMurit(curenta) ? "expirata" : dinStatus;
    const stare = treceLaIng(anterioara, noua);
    /* Citirea spune chiar starea in care am ajuns (nu una intarziata, pe care o stare finala a batut-o deja). */
    const laZi = stare === noua;
    const bani = laZi && stare === "platita" ? baniiDinStareaIng(citita, Number(curenta.suma_bani)) : null;
    const intorsVechi = intorsulDin(curenta);
    const intorsNou = bani ? intorsDupaCitire(intorsVechi, bani.intorsBani) : "neschimbat";
    const la = new Date().toISOString();
    /* Istoricul tine schimbarile; o intrebare care afla acelasi lucru nu-l mai lungeste. */
    const deTinutMinte = stare !== anterioara || (laZi && citita.status !== curenta.status_ing) || intorsNou !== "neschimbat";
    const { data: scrise, error } = await admin
      .from("ingwebpay_plati")
      .update({
        stare,
        /* Statusul brut urmeaza starea: o citire intarziata nu-l da inapoi. */
        ...(laZi ? {
          status_ing: citita.status,
          ...(citita.actionCode !== null ? { action_code: citita.actionCode, action_code_descriere: citita.actionCodeDescription || null } : {}),
          ...(bani && citita.depusBani !== null ? { depus_bani: citita.depusBani } : {}),
        } : {}),
        ...(!curenta.numar_ing && citita.orderNumber ? { numar_ing: citita.orderNumber } : {}),
        /*
         * `motiv` e al starilor fara bani hotarate de NOI (`expirata`, `eroare`). Iesita din ele (platita in ultimul
         * minut, pre-autorizata, respinsa de banca), plata nu-l mai poarta: altfel o plata „platita” ramanea cu
         * „Pagina de plata a expirat fara ca plata sa fie facuta” (gasit la proba in browser, 06.12.2026).
         */
        ...(stare === "expirata" && anterioara !== "expirata" ? { motiv: MOTIV_EXPIRATA }
          : stare !== anterioara && (anterioara === "expirata" || anterioara === "eroare") ? { motiv: null } : {}),
        ...(intorsNou !== "neschimbat" ? { intors_bani: intorsNou } : {}),
        ...(deTinutMinte ? {
          istoric: istoricCu(curenta.istoric, {
            la, fel: sursa, status: citita.status, stare,
            ...(citita.actionCode !== null ? { cod: citita.actionCode, ...(citita.actionCodeDescription ? { descriere: citita.actionCodeDescription } : {}) } : {}),
            ...(bani && citita.depusBani !== null ? { incasat: citita.depusBani } : {}),
            ...(intorsNou !== "neschimbat" ? { intors: intorsNou === null ? "necunoscut" : intorsNou } : {}),
          }),
        } : {}),
      })
      .eq("id", curenta.id)
      .eq("stare", curenta.stare)
      .eq("updated_at", curenta.updated_at)
      .select("*");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (!scrise || scrise.length === 0) {
      const { data: proaspata, error: eR } = await admin.from("ingwebpay_plati").select("*").eq("id", curenta.id).maybeSingle();
      if (eR || !proaspata) return { fel: "reincearca", mesaj: eR?.message ?? "plata a disparut intre citire si scriere" };
      curenta = proaspata as RandPlata;
      continue;
    }
    const dupa = scrise[0] as RandPlata;
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    if (!laZi || (stare !== "platita" && stare !== "preautorizata")) {
      return { fel: "aplicata", stare, decizie: "nimic", intors: intorsulDin(dupa), intorsSchimbat: false };
    }
    return await faEfectul(admin, dupa, citita, bani, intorsNou === "neschimbat" ? null : { vechi: intorsVechi, nou: intorsNou }, sursa);
  }
  return { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" };
}

/** Ce i se spune comerciantului despre legatura platii cu comanda; se tine minte in `semnal`. */
type Semnal = MotivSemnal | "asteapta_incasarea";

const TITLU_SEMNAL: Record<Semnal, (nr: string) => string> = {
  plata_dubla: (nr) => `Comanda ${nr} a fost plătită de două ori prin ING WebPay`,
  platita_altfel: (nr) => `Plată ING WebPay primită pentru comanda ${nr}, deja marcată plătită`,
  comanda_anulata: (nr) => `Plată ING WebPay primită pentru o comandă anulată (${nr})`,
  comanda_stearsa: (nr) => `Plată ING WebPay primită pentru o comandă ștearsă (${nr})`,
  alta_metoda: (nr) => `Plată ING WebPay primită, dar comanda ${nr} are altă metodă de plată`,
  suma_diferita: (nr) => `Suma plătită prin ING WebPay diferă de comanda ${nr}`,
  suma_ing_diferita: (nr) => `ING WebPay raportează altă sumă pentru comanda ${nr}`,
  incasare_necitita: (nr) => `Plata ING WebPay a comenzii ${nr} trebuie verificată de tine`,
  asteapta_incasarea: (nr) => `Plata ING WebPay a comenzii ${nr} e pre-autorizată: încaseaz-o din consola ING`,
};

function mesajSemnal(motiv: Semnal, nr: string, plata: RandPlata, citita: StareIng, total: number | null, intrata: boolean): string {
  const suma = lei(Number(plata.suma_bani));
  const ref = referinta(plata);
  const ce = intrata ? "a încasat" : "a blocat pe card (pre-autorizare, fără să încaseze încă)";
  const intoarce = intrata ? `Întoarce plata (${ref}) ${CUM_SE_INTORC}` : `Eliberează banii (${ref}) din consola ING WebPay, cu „Reverse”`;
  switch (motiv) {
    case "plata_dubla":
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, care era deja plătită. Clientul a plătit de două ori. `
        + `${intoarce}. Comanda nu a fost modificată.`;
    case "platita_altfel":
      /*
       * ⚠ NU „dubla”: comanda nu poarta id-ul altei plati ING, deci nu stim pentru ce a fost marcata platita. Poate fi
       * marcata de mana tocmai pentru plata asta (asa i se spune omului sa faca atunci cand banca nu raspunde).
       */
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, care era deja marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
        + (intrata
          ? `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut. Dacă clientul a plătit și altfel, plata ING WebPay e în plus: întoarce-o (${ref}) ${CUM_SE_INTORC}. `
          : `Dacă e plata comenzii, încaseaz-o (${ref}) din consola ING WebPay, cu „Complete”, în cel mult 14 zile (7 la cardurile Maestro). Dacă e în plus, eliberează banii cu „Reverse”. `)
        + "Comanda nu a fost modificată.";
    case "comanda_anulata":
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, care e anulată. Comanda nu a fost marcată plătită. `
        + `${intoarce}, sau reactivează comanda dacă o trimiți (apoi apasă „Verifică la ING” în pagina comenzii, ca plata să se lege de ea).`;
    case "comanda_stearsa":
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, care a fost ștearsă din Edinio. ${intoarce}.`;
    case "alta_metoda":
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, dar metoda de plată a comenzii a fost schimbată între timp. Comanda nu a fost marcată plătită. `
        + `Verifică cu clientul cum plătește; dacă plata ING WebPay e în plus: ${intoarce}.`;
    case "suma_diferita":
      return `ING WebPay ${ce} ${suma} pentru comanda ${nr}, dar totalul comenzii este acum ${total === null ? "altul" : lei(total)} `
        + "(comanda a fost modificată după pornirea plății). Comanda nu a fost marcată plătită; diferența trebuie lămurită cu clientul.";
    case "suma_ing_diferita":
      return `ING WebPay raportează ${citita.sumaBani === null ? "o sumă necitibilă" : `${formatPriceValue(citita.sumaBani / 100)} (moneda ${citita.moneda || "nespusă"})`} `
        + `pentru plata comenzii ${nr}, dar am cerut ${suma} (moneda ${COD_MONEDA_INGWEBPAY}, lei). Comanda nu a fost marcată plătită. Verifică plata (${ref}) în consola ING WebPay.`;
    case "incasare_necitita":
      return `ING WebPay spune că plata de ${suma} a comenzii ${nr} este autorizată, dar nu ne-a spus cât este încasat acum, deci nu putem ști dacă din ea s-au întors bani. `
        + `Comanda nu a fost marcată plătită automat. Verifică plata (${ref}) în consola ING WebPay: dacă banii sunt încasați, marchează comanda plătită din pagina ei.`;
    case "asteapta_incasarea":
      return `ING WebPay a blocat ${suma} pe cardul clientului pentru comanda ${nr} (pre-autorizare), dar banii nu sunt încă încasați. `
        + `Încasează plata (${ref}) din consola ING WebPay, cu „Complete”, în cel mult 14 zile (7 la cardurile Maestro), ori elibereaz-o cu „Reverse”. `
        + "Comanda se marchează plătită singură după încasare. Edinio nu pornește pre-autorizări: contul tău ING e probabil configurat pentru plăți în doi pași.";
  }
}

type ComandaCitita = {
  id: string; business_id: string; order_number: string | null; status: string | null; payment_status: string | null;
  payment_method: string | null; total: number | string | null; ingwebpay_order_id: string | null;
};

async function faEfectul(
  admin: Admin,
  plata: RandPlata,
  citita: StareIng,
  bani: BaniiPlatii | null,
  schimbare: { vechi: number | null; nou: number | null } | null,
  sursa: SursaStare,
): Promise<RezultatAplicare> {
  const stare = plata.stare as StarePlataIngwebpay;
  const actiune = `ingwebpay/${sursa}`;
  const nr = plata.order_number;
  const intors = intorsulDin(plata);
  const gata = (decizie: DecizieBani["fel"]): RezultatAplicare => ({ fel: "aplicata", stare, decizie, intors, intorsSchimbat: !!schimbare });

  /* Cresterea lui `intors_bani` scrisa adineauri se da inapoi daca vestea despre ea nu se poate duce la capat. */
  const daInapoi = async () => {
    if (!schimbare) return;
    const q = admin.from("ingwebpay_plati").update({ intors_bani: schimbare.vechi }).eq("id", plata.id);
    await (schimbare.nou === null ? q.is("intors_bani", null) : q.eq("intors_bani", schimbare.nou));
  };

  const citesteComanda = async (): Promise<{ ok: true; o: ComandaCitita | null } | { ok: false; mesaj: string }> => {
    if (!plata.order_id) return { ok: true, o: null };
    const { data, error } = await admin
      .from("orders")
      .select("id, business_id, order_number, status, payment_status, payment_method, total, ingwebpay_order_id")
      .eq("id", plata.order_id).maybeSingle();
    if (error) return { ok: false, mesaj: error.message };
    return { ok: true, o: (data as ComandaCitita | null) ?? null };
  };

  let c = await citesteComanda();
  if (!c.ok) {
    await daInapoi();
    return { fel: "reincearca", mesaj: c.mesaj };
  }
  let o = c.o;

  // ─── Banii care s-au intors (numai cand citirea asta a aflat ceva nou) ──────
  if (schimbare) {
    const v = await spuneBaniiIntorsi(admin, plata, citita, schimbare.nou, o, actiune);
    if (v.fel === "esec") {
      await daInapoi();
      return { fel: "reincearca", mesaj: v.mesaj };
    }
    if (v.comandaSchimbata) {
      c = await citesteComanda();
      if (!c.ok) return { fel: "reincearca", mesaj: c.mesaj };
      o = c.o;
    }
  }

  const d = hotarasteBanii({
    stare,
    ingOrderId: plata.ing_order_id ?? "",
    sumaIngBani: citita.sumaBani,
    monedaIng: citita.moneda,
    sumaCerutaBani: Number(plata.suma_bani),
    monedaCeruta: COD_MONEDA_INGWEBPAY,
    /*
     * ⚠⚠ INAINTE DE ORICE MARCARE SE STIE CAT S-A INTORS. Vine din CHIAR citirea asta (suma incasata acum), adunata
     * cu ce stiam: `intors_bani` de dupa scriere. `null` (nu stim cat) opreste marcarea la fel ca o suma.
     */
    intorsBani: stare === "platita" ? intors : 0,
    incasareNecitita: bani?.incasareNecitita ?? false,
    comanda: o ? { status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, total: o.total, ingwebpay_order_id: o.ingwebpay_order_id } : null,
  });

  if (d.fel === "marcheaza_platita") {
    if (!o || !plata.ing_order_id) return gata("nimic");
    const r = await finalizeazaPlataComenzii(admin, { id: o.id, businessId: o.business_id }, { ingwebpay_order_id: plata.ing_order_id });
    if (r.fel === "esuat") return { fel: "reincearca", mesaj: r.error };
    return gata(d.fel);
  }

  const deSpus: Semnal | null = d.fel === "semnaleaza" ? d.motiv : d.fel === "asteapta_incasarea" ? "asteapta_incasarea" : null;
  if (deSpus && deSpus !== plata.semnal) {
    /* Intai se revendica motivul (scriere conditionata), apoi se spune: doua intrebari deodata nu-l spun de doua ori. */
    const q = admin.from("ingwebpay_plati").update({ semnal: deSpus }).eq("id", plata.id);
    const { data: luat, error } = await (plata.semnal === null ? q.is("semnal", null) : q.eq("semnal", plata.semnal)).select("id");
    if (error) return { fel: "reincearca", mesaj: error.message };
    if (luat && luat.length > 0) {
      await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr),
        mesajSemnal(deSpus, nr, plata, citita, o ? inBani(o.total) : null, stare === "platita"),
        { motiv: deSpus, suma_ing: citita.sumaBani, moneda_ing: citita.moneda, status: citita.status });
    }
  }
  return gata(d.fel);
}

/**
 * Spune comerciantului ca din plata s-au intors bani, si misca starea comenzii cand e cazul.
 *
 * ⚠ ACEEASI REGULA CA LA TOTI PROCESATORII (`lib/plati/banii-s-au-intors.ts`) pentru plata care a incasat comanda:
 * toti banii intorsi = comanda „rambursata”; o parte = comerciantul afla, comanda ramane platita.
 *
 * ⚠ BANII INTORSI AI UNEI PLATI IN PLUS NU SUNT RAMBURSAREA COMENZII. Comanda e incasata de plata din
 * `orders.ingwebpay_order_id`; banii intorsi de la ALTA plata nu o fac „rambursata”.
 *
 * ⚠ „NU STIM CAT” (`nou === null`) nu misca nimic: comerciantul afla si se uita el in consola ING.
 */
async function spuneBaniiIntorsi(
  admin: Admin,
  plata: RandPlata,
  citita: StareIng,
  nou: number | null,
  o: ComandaCitita | null,
  actiune: string,
): Promise<{ fel: "ok"; comandaSchimbata: boolean } | { fel: "esec"; mesaj: string }> {
  if (!o) return { fel: "ok", comandaSchimbata: false };
  const nr = plata.order_number;
  const suma = Number(plata.suma_bani);
  const ref = referinta(plata);
  const aComenzii = !!plata.ing_order_id && o.ingwebpay_order_id === plata.ing_order_id;
  const comandaPlatita = o.payment_status === "paid" || o.payment_status === "refunded";
  /* „In plus” numai cand se stie: comanda poarta id-ul ALTEI plati ING (aceeasi regula ca in `hotarasteBanii`, 2). */
  const inPlus = comandaPlatita && !!o.ingwebpay_order_id;
  const despreComanda = aComenzii
    ? ""
    : inPlus
      ? " Era o plată în plus (comanda e încasată prin altă plată ING WebPay), deci starea comenzii nu s-a schimbat."
      : comandaPlatita
        ? " Comanda e marcată plătită fără legătură cu plata aceasta, deci starea ei nu s-a schimbat: dacă banii întorși erau chiar plata comenzii, schimbă tu starea plății în „Rambursată”."
        : " Plata nu fusese legată de comandă (comanda n-a fost marcată plătită), deci starea comenzii nu s-a schimbat.";

  if (nou === null) {
    await spune(admin, plata, actiune, `Din plata ING WebPay a comenzii ${nr} s-au întors bani`,
      `ING WebPay arată că din plata de ${lei(suma)} a comenzii ${nr} (${ref}) s-au întors bani, dar nu am putut afla câți `
      + `(starea la ING: ${statusIngInCuvinte(citita.status)}). Verifică plata în consola ING WebPay.`
      + (aComenzii ? " Starea comenzii nu s-a schimbat: dacă s-au întors toți banii, schimbă tu starea plății în „Rambursată”." : despreComanda),
      { status: citita.status, incasat: citita.depusBani });
    return { fel: "ok", comandaSchimbata: false };
  }

  if (!aComenzii) {
    await spune(admin, plata, actiune,
      inPlus ? `Plata în plus a comenzii ${nr} a fost întoarsă` : `Plata nelegată de comanda ${nr} a fost întoarsă`,
      (citita.status === 3
        ? `Autorizarea plății ING WebPay a comenzii ${nr} (${ref}) a fost anulată: ${lei(nou)} se întorc la client.`
        : `ING WebPay a întors ${lei(nou)} din plata comenzii ${nr} (${ref}).`) + despreComanda,
      { status: citita.status, intors: nou });
    return { fel: "ok", comandaSchimbata: false };
  }

  const v = await baniiSAuIntors(admin, o, {
    intors: nou,
    incasat: suma,
    moneda: MONEDA_INGWEBPAY,
    referinta: plata.ing_order_id,
  }, { actiune, furnizor: "ING WebPay" });
  if (v.fel === "esec") return { fel: "esec", mesaj: v.mesaj };
  return { fel: "ok", comandaSchimbata: v.fel === "integral" };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. INTREBAREA (singurul drum pe care Edinio afla ceva de la ING)
// ═══════════════════════════════════════════════════════════════════════════

export type RezultatIntrebare =
  | Extract<RezultatAplicare, { fel: "aplicata" }>
  /** ING nu stie de plata asta. */
  | { fel: "negasita"; mesaj: string }
  /** ING a refuzat intrebarea; `deAcces` = din cauza utilizatorului ori a parolei. */
  | { fel: "refuz"; mesaj: string; deAcces: boolean }
  /** ING ori baza n-au raspuns: nu stim; se reia. */
  | { fel: "reincearca"; mesaj: string }
  /** Plata nu se poate intreba cu datele de acum (alt utilizator API, alt mediu, magazin deconectat). */
  | { fel: "sarita"; mesaj: string };

const ACTIUNEA_SURSEI: Record<SursaStare, string> = {
  intoarcere: "ingwebpay/intoarcere",
  cron: "ingwebpay-reconciliere",
  pornire: "ingwebpay/start",
  panou: "ingwebpay/panou",
};

/**
 * Intreaba ING despre o plata si aplica raspunsul.
 *
 * ⚠ UN REFUZ DE ACCES PUNE INTRERUPATORUL CHIAR AICI (`noteazaAccesulRefuzatIng`), nu la apelant: oricine intreaba
 * (intoarcerea clientului, cronul, butonul din panou), urmatoarea intrebare cu acelasi `cfg` e sarita.
 */
export async function intreabaSiAplicaIngwebpay(
  admin: Admin,
  cfg: IngwebpayConfig,
  plata: RandPlata,
  sursa: SursaStare,
): Promise<RezultatIntrebare> {
  if (!plata.ing_order_id) return { fel: "sarita", mesaj: "plata n-are id ING" };
  if (!configPotrivita(cfg, plata)) {
    return {
      fel: "sarita",
      mesaj: cfg.acces_refuzat_la ? "ING WebPay a refuzat datele de acces; nu se mai trimite nimic pana nu sunt scrise din nou" : "configurarea ING WebPay s-a schimbat de la plata asta",
    };
  }
  const r = await intreabaStareaLaIng(credentialePentru(cfg, plata), plata.ing_order_id);
  if (r.fel === "negasita") return { fel: "negasita", mesaj: r.mesaj };
  if (r.fel === "refuz") {
    if (r.deAcces) {
      await noteazaAccesulRefuzatIng(admin, cfg, { businessId: plata.business_id, raspuns: r.mesaj, actiune: ACTIUNEA_SURSEI[sursa], deUnde: "intrebare", plata });
    }
    return { fel: "refuz", mesaj: r.mesaj, deAcces: r.deAcces };
  }
  if (r.fel === "necunoscut") return { fel: "reincearca", mesaj: r.mesaj };
  const a = await aplicaStareaIngwebpay(admin, plata, r.stare, sursa);
  if (a.fel === "straina") return { fel: "reincearca", mesaj: a.mesaj };
  return a;
}

export type RezultatPaza =
  | { fel: "ok"; intors: number | null; schimbat: boolean }
  /**
   * O intrebare picata NU inseamna „nu s-a intors nimic”: se reia. `deAcces` = banca a refuzat utilizatorul ori
   * parola; `tacere` = n-am primit niciun raspuns de folosit (banca nu raspunde, raspuns necitibil, baza cazuta).
   */
  | { fel: "reincearca"; mesaj: string; deAcces: boolean; tacere: boolean }
  | { fel: "sarita"; mesaj: string };

/**
 * Paza banilor intorsi: intreaba ING despre o plata INTRATA si tine minte ce s-a intors din ea.
 *
 * ⚠ E SINGURUL DRUM pe care Edinio afla de o rambursare: ING nu trimite notificari, iar rambursarea se face din
 * consola bancii. O plata pe care n-o mai intreaba nimeni e o rambursare pe care n-o mai afla nimeni.
 *
 * Aceeasi intrebare reia si regula despre bani (`aplicaStareaIngwebpay`): o plata intrata a carei comanda a ramas
 * nemarcata (baza cazuta la marcare, comanda intre timp reactivata) se leaga acum, daca din ea nu s-a intors nimic.
 */
export async function verificaBaniiIntorsiIngwebpay(
  admin: Admin,
  cfg: IngwebpayConfig,
  plata: RandPlata,
  sursa: SursaStare,
): Promise<RezultatPaza> {
  const r = await intreabaSiAplicaIngwebpay(admin, cfg, plata, sursa);
  if (r.fel === "aplicata") return { fel: "ok", intors: r.intors, schimbat: r.intorsSchimbat };
  if (r.fel === "sarita") return r;
  return { fel: "reincearca", mesaj: r.mesaj, deAcces: r.fel === "refuz" && r.deAcces, tacere: r.fel === "reincearca" };
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. CE MAI FACE CRONUL
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Inchide o plata ramasa deschisa: `expirata` (n-a mai fost platita, ori nu am mai putut afla nimic despre ea) sau
 * `eroare` (n-a pornit). Scriere conditionata pe starea citita: o plata care intre timp s-a platit nu se atinge.
 */
export async function inchidePlataDeschisaIngwebpay(
  admin: Admin,
  plata: Pick<RandPlata, "id" | "stare" | "istoric">,
  stare: "expirata" | "eroare",
  motiv: string,
): Promise<boolean> {
  const la = new Date().toISOString();
  const { data, error } = await admin
    .from("ingwebpay_plati")
    .update({ stare, motiv, istoric: istoricCu(plata.istoric, { la, fel: "inchisa", stare }) })
    .eq("id", plata.id).eq("stare", plata.stare)
    .select("id");
  return !error && !!data && data.length > 0;
}

/**
 * Despre platile deschise ale unui magazin nu am putut afla nimic de ore bune (ING nu raspunde, datele de acces sunt
 * refuzate ori s-au schimbat de la pornirea lor). Fara notificari de la banca, o intrebare fara raspuns e o plata
 * despre care nu stie nimeni nimic: comerciantul afla, cel mult o data pe zi, ce comenzi are de verificat in consola ING.
 */
export async function spuneCaIngNuRaspunde(admin: Admin, businessId: string, comenzi: readonly string[], actiune: string): Promise<void> {
  const numere = [...new Set(comenzi.filter(Boolean))];
  if (numere.length === 0) return;
  if (!(await consumaLimita(`ingwebpay-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;
  const lista = numere.slice(0, 5).join(", ") + (numere.length > 5 ? ` și încă ${numere.length - 5}` : "");
  await semnaleazaExpedierea(admin, {
    userId: await proprietarul(admin, businessId),
    businessId,
    tip: "plata",
    titlu: "ING WebPay: plăți pe care nu le-am putut verifica",
    mesaj: `Nu am putut afla de la ING WebPay ce s-a întâmplat cu ${numere.length === 1 ? `plata pornită pentru comanda ${lista}` : `plățile pornite pentru comenzile ${lista}`}, `
      + "deși au trecut mai bine de șase ore: banca nu a răspuns la întrebări, ori datele de acces din Integrări > ING WebPay sunt refuzate ori s-au schimbat de atunci. "
      + "Caută plățile în consola ING WebPay: dacă una e încasată, marchează comanda plătită din pagina ei. Întrebăm din nou singuri, de îndată ce banca ne răspunde.",
    actiune,
    detalii: { comenzi: numere.slice(0, 20) },
  });
}
