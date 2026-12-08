import { strict as assert } from "node:assert";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulEgeniusInBaza, puneRegistrulInBaza, puneTabeleleEgeniusInBaza } from "./baza-de-proba";
import { citesteConfigEgenius, type EgeniusConfig } from "./config";
import type { RandPlata } from "./server";

/*
 * NUMAI PENTRU PROBE. Lumea in care ruleaza probele UniCredit eGenius (serverul, cronul, intoarcerea, panoul):
 *
 *   baza         baza de proba a proiectului, cu tabelele si functiile eGenius copiate (`baza-de-proba.ts`)
 *   banca        `egenius.unicredit.ro`, inlocuita la nivel de `fetch`: fiecare proba spune ce raspunde ea
 *   jurnalul     `logError` scrie printr-un client facut de el (`createAdminClient`), catre o gazda NASCOCITA pe care
 *                o tine tot `fetch`-ul de aici: intrarile se strang in `lume.jurnal`, deci se pot masura
 *   plafoanele   `consumaLimita` merge pe acelasi drum: `consuma_limita` e socotita aici, pe chei, in memorie
 *
 * ⚠ NIMIC NU IESE DIN MASINA. `fetch` e inlocuit pentru TOT procesul probei, de la incarcarea fisierului, si nu se mai
 * pune la loc (fiecare fisier de proba e un proces). O cerere catre alta gazda decat cele doua de mai sus ARUNCA si e
 * tinuta minte (`lume.inAfara`); inchiderea fiecarei probe cere ca lista sa fie goala.
 *
 * ⚠ Datele de acces, cheia si gazda bazei sunt siruri nascocite pentru probe: nu sunt ale niciunui cont.
 *
 * ⚠ De ce o gazda nascocita si nu „fara chei in mediu” (ca la ING WebPay): fara chei, `logError` si `consumaLimita`
 * cad tacut, deci urmele critice si plafoanele nu se pot proba. Aici se pot. Baza de proba ramane FARA
 * `consuma_limita` (vezi `baza-de-proba.ts`): regula comuna a banilor intorsi o cere prin clientul primit, nu prin
 * `consumaLimita`.
 *
 * ⚠ Dupa o comanda marcata platita pornesc efectele de fundal ale platformei (facturarea, raportarile). Ele isi fac
 * singure clientul si ajung tot aici: primesc „tabel necunoscut” (HTTP 400, pe care clientul nu-l reia) si se opresc.
 */

export const GAZDA_BANCII = "egenius.unicredit.ro";
const GAZDA_BAZEI = "baza-de-proba.invalid";

process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";
process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${GAZDA_BAZEI}`;
process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-nascocita-numai-pentru-probe";

export const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
export const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
export const COMANDA = "00000000-0000-4000-8000-0000000000c1";
/** ID de comerciant nascocit; prefixul TEST il face „de test” (`mediulEgenius`). */
export const MID = "TESTEDINIO01";
export const PAROLA = "Parola-de-proba_1x";
export const SECRET_NOTIFICARI = "Secret-nascocit-de-notificari_1x";
export const CFG_BRUT = {
  enabled: true, merchant_id: MID, api_password: PAROLA, operatie: "PURCHASE", operatii_ingaduite: null, notificari: false,
  secret_notificari: "", legatura_verificata: true, versiune_acces: "versiunea-1",
};
export const CONFIRMARE = `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`;
export const adresaEsecului = (motiv: string) => `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=${encodeURIComponent(motiv)}&orderId=${COMANDA}`;
export const punte = (idPlata: string) => `https://www.edinio.com/api/egenius/plata/${idPlata}`;
/* Datele cumparatorului din comanda semanata: nu au voie sa ajunga la banca. */
const CUMPARATOR = ["Ana Pop", "ana@example.com", "0722123456"];

export const MIN = 60_000;
export const ORA = 3600_000;
export const peste = (ms: number) => new Date(Date.now() + ms).toISOString();
export const acumCu = peste;

/** Un apel catre banca, asa cum l-a facut clientul nostru. */
export type ApelBanca = {
  adresa: string;
  metoda: string;
  /** ID-ul de comerciant din cale. */
  comerciant: string;
  /** Operatia, dupa cale si metoda. */
  fel: "pornire" | "intrebare" | "rambursare" | "optiuni" | "altceva";
  /** `order.id`: din cale (intrebare, rambursare) ori din corp (pornire). */
  idPlata: string;
  /** Id-ul tranzactiei din cale (rambursare). */
  idTranzactie: string;
  corp: Rand | null;
  /** Antetul `Authorization`. */
  autorizare: string;
};

export type IntrareJurnal = {
  action: string; message: string; details: Rand; business_id: string | null; severity: "info" | "warning" | "error" | "critical";
};

type Raspunde = (a: ApelBanca) => Response | Promise<Response>;

export const lume: {
  baza: BazaInMemorie;
  /** Apelurile catre banca, in ordine. */
  apeluri: ApelBanca[];
  /** Ce raspunde banca. Fara el, orice apel e o greseala a probei. */
  peBanca: Raspunde;
  /** Ce a scris `logError` (si oglinda fiecarei vesti catre comerciant, cu `severity: "warning"`). */
  jurnal: IntrareJurnal[];
  /** Cate incercari s-au consumat pe fiecare cheie de plafon (`consumaLimita`). */
  limite: Map<string, number>;
  /** Fereastra ceruta (in secunde) la ultima incercare pe fiecare cheie de plafon. */
  ferestre: Map<string, number>;
  /** Plafoanele nu raspund (baza cazuta): `consumaLimita` lasa cererea sa treaca. */
  limiteleCad: boolean;
  /** Jurnalul nu raspunde. */
  jurnalulCade: boolean;
  /** Cererile efectelor de fundal catre baza nascocita (numai pentru diagnostic). */
  alteCereri: string[];
  /** Cererile catre alte gazde: au aruncat. Trebuie sa ramana goala. */
  inAfara: string[];
} = {
  baza: new BazaInMemorie(), apeluri: [], peBanca: neasteptat, jurnal: [], limite: new Map(), ferestre: new Map(), limiteleCad: false,
  jurnalulCade: false, alteCereri: [], inAfara: [],
};

export const json = (corp: unknown, status = 200): Response =>
  new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });

export function neasteptat(a: ApelBanca): never {
  throw new Error(`apel neasteptat catre banca: ${a.metoda} ${a.fel} ${a.idPlata} ${a.idTranzactie}`.trim());
}

function obiectDin(textCorp: string): Rand | null {
  if (!textCorp) return null;
  try {
    const v: unknown = JSON.parse(textCorp);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Rand) : null;
  } catch {
    return null;
  }
}

function antet(init: RequestInit | undefined, nume: string): string {
  const h = init?.headers;
  if (!h) return "";
  if (h instanceof Headers) return h.get(nume) ?? "";
  for (const [k, v] of Array.isArray(h) ? h : Object.entries(h as Record<string, string>)) {
    if (k.toLowerCase() === nume.toLowerCase()) return String(v);
  }
  return "";
}

async function laBanca(u: URL, metoda: string, textCorp: string, init: RequestInit | undefined): Promise<Response> {
  const m = /^\/api\/rest\/version\/100\/merchant\/([^/]+)(\/.*)$/.exec(u.pathname);
  const rest = m?.[2] ?? "";
  const corp = obiectDin(textCorp);
  const deComanda = /^\/order\/([^/]+)$/.exec(rest);
  const deTranzactie = /^\/order\/([^/]+)\/transaction\/([^/]+)$/.exec(rest);
  const a: ApelBanca = {
    adresa: u.href,
    metoda,
    comerciant: m ? decodeURIComponent(m[1]) : "",
    fel: metoda === "POST" && rest === "/session" ? "pornire"
      : metoda === "GET" && deComanda ? "intrebare"
        : metoda === "PUT" && deTranzactie ? "rambursare"
          : metoda === "POST" && rest === "/paymentOptionsInquiry" ? "optiuni" : "altceva",
    idPlata: deComanda ? decodeURIComponent(deComanda[1]) : deTranzactie ? decodeURIComponent(deTranzactie[1])
      : String((corp?.order as Rand | undefined)?.id ?? ""),
    idTranzactie: deTranzactie ? decodeURIComponent(deTranzactie[2]) : "",
    corp,
    autorizare: antet(init, "Authorization"),
  };
  lume.apeluri.push(a);
  /* Ce cere clientul nostru la FIECARE cerere catre banca: nu urmeaza redirectari si are o limita de timp. */
  assert.equal(init?.redirect, "manual", "o cerere catre banca urmeaza redirectarile");
  assert.ok(init?.signal, "o cerere catre banca nu are limita de timp");
  return lume.peBanca(a);
}

function laBaza(u: URL, metoda: string, textCorp: string): Response {
  if (metoda === "POST" && u.pathname === "/rest/v1/error_logs") {
    if (lume.jurnalulCade) return json({ code: "XX000", message: "lumea de proba: jurnalul nu raspunde", details: null, hint: null }, 500);
    const v: unknown = JSON.parse(textCorp);
    for (const r of Array.isArray(v) ? v : [v]) lume.jurnal.push(r as IntrareJurnal);
    return new Response(null, { status: 201 });
  }
  if (metoda === "POST" && u.pathname === "/rest/v1/rpc/consuma_limita") {
    if (lume.limiteleCad) return json({ code: "XX000", message: "lumea de proba: plafoanele nu raspund", details: null, hint: null }, 500);
    const a = JSON.parse(textCorp) as { p_cheie: string; p_limita: number; p_fereastra_sec: number };
    const pana = lume.limite.get(a.p_cheie) ?? 0;
    lume.limite.set(a.p_cheie, pana + 1);
    lume.ferestre.set(a.p_cheie, Number(a.p_fereastra_sec));
    return json([{ permis: pana < Number(a.p_limita), blocat_pana: null }]);
  }
  /* Efectele de fundal ale platformei: HTTP 400, pe care clientul bazei nu-l reia (503 si 520 le-ar relua, cu pauze). */
  lume.alteCereri.push(`${metoda} ${u.pathname}`);
  return json({ code: "PROBA", message: "lumea de proba: tabel necunoscut", details: null, hint: null }, 400);
}

const fetchDeProba = (async (intrare: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const adresa = typeof intrare === "string" ? intrare : intrare instanceof URL ? intrare.href : intrare.url;
  const u = new URL(adresa);
  const metoda = String(init?.method ?? "GET").toUpperCase();
  const textCorp = init?.body === undefined || init?.body === null ? "" : String(init.body);
  if (u.host === GAZDA_BANCII) return laBanca(u, metoda, textCorp, init);
  if (u.host === GAZDA_BAZEI) return laBaza(u, metoda, textCorp);
  lume.inAfara.push(`${metoda} ${u.origin}${u.pathname}`);
  throw new TypeError(`lumea de proba: o cerere a vrut sa iasa din ea (${u.host})`);
}) as typeof fetch;
globalThis.fetch = fetchDeProba;

/** De chemat in `beforeEach`: baza goala, banca muta, jurnal si plafoane goale. */
export function lumeNoua(): BazaInMemorie {
  lume.baza = puneRegistrulInBaza(puneAccesulEgeniusInBaza(puneTabeleleEgeniusInBaza(new BazaInMemorie())));
  lume.apeluri = [];
  lume.peBanca = neasteptat;
  lume.jurnal = [];
  lume.limite = new Map();
  lume.ferestre = new Map();
  lume.limiteleCad = false;
  lume.jurnalulCade = false;
  lume.alteCereri = [];
  lume.inAfara = [];
  return lume.baza;
}

export const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));

/**
 * De chemat in `afterEach`. Asteapta efectele de fundal, apoi cere ce trebuie sa tina dupa ORICE proba:
 *
 *   - nimic n-a vrut sa iasa din lumea de proba;
 *   - parola API si secretul notificarilor nu au ajuns nicaieri: nici pe plata (istoric, motiv), nici in vestile catre
 *     comerciant, nici in registru, nici in jurnal;
 *   - la banca nu au plecat datele cumparatorului, iar parola a plecat numai in antetul de autentificare;
 *   - niciun text scris nu poarta linia lunga.
 */
export async function inchideLumea(): Promise<void> {
  await asteaptaFundalul();
  assert.deepEqual(lume.inAfara, [], "o cerere a vrut sa iasa din lumea de proba");
  const b = lume.baza;
  const scris = JSON.stringify([b.randuri("egenius_plati"), b.randuri("notifications"), b.randuri("operatii_externe"), lume.jurnal]);
  assert.ok(!scris.includes(PAROLA), "parola API a ajuns intr-un text scris");
  assert.ok(!scris.includes(SECRET_NOTIFICARI), "secretul notificarilor a ajuns intr-un text scris");
  assert.ok(!scris.includes(String.fromCharCode(0x2014)), "linie lunga intr-un text scris");
  const laBancaAuPlecat = JSON.stringify(lume.apeluri.map((a) => [a.adresa, a.corp]));
  assert.ok(!laBancaAuPlecat.includes(PAROLA), "parola API a plecat la banca in afara antetului de autentificare");
  assert.ok(!laBancaAuPlecat.includes(SECRET_NOTIFICARI), "secretul notificarilor a plecat la banca");
  for (const bucata of CUMPARATOR) assert.ok(!laBancaAuPlecat.includes(bucata), `datele cumparatorului au plecat la banca (${bucata})`);
}

/** Antetul de autentificare asteptat: `merchant.<ID>` si parola API. */
export const autorizareaAsteptata = (comerciant = MID, parola = PAROLA) =>
  `Basic ${Buffer.from(`merchant.${comerciant}:${parola}`, "utf8").toString("base64")}`;

// ─── Baza ──────────────────────────────────────────────────────────────────

/** Magazinul, setarile lui si o comanda de 24,13 lei cu plata prin UniCredit eGenius. */
export function seminte(comanda: Partial<Rand> = {}, cfg: Partial<Rand> = {}): void {
  const b = lume.baza;
  b.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" }).then(() => undefined);
  b.from("store_settings").insert({ business_id: MAGAZIN, egenius_config: { ...CFG_BRUT, ...cfg } }).then(() => undefined);
  b.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "egenius", customer_name: CUMPARATOR[0], customer_email: CUMPARATOR[1], customer_phone: CUMPARATOR[2],
    egenius_order_id: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

/** Configurarea citita, proaspata: intrerupatorul datelor de acces o marcheaza PE LOC, deci nu se imparte intre probe. */
export const cfgProaspat = (extra: Partial<Rand> = {}): EgeniusConfig => citesteConfigEgenius({ ...CFG_BRUT, ...extra });
/** Configurarea magazinului, asa cum sta acum in baza. */
export const cfgInBaza = (): EgeniusConfig =>
  citesteConfigEgenius(lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.egenius_config ?? null);
export const comanda = (): Rand => lume.baza.randuri("orders").find((r) => r.id === COMANDA)!;
export const plati = (): RandPlata[] => lume.baza.randuri("egenius_plati") as unknown as RandPlata[];
export const proaspata = (p: Pick<RandPlata, "id">): RandPlata => plati().find((x) => x.id === p.id)!;
export const notificari = (): Rand[] => lume.baza.randuri("notifications");
export const titluri = (): string[] => notificari().map((n) => String(n.title));
/** Istoricul unei plati, ca lista de intrari. */
export const istoric = (p: Pick<RandPlata, "id">): Rand[] => (proaspata(p).istoric as unknown as Rand[]) ?? [];
/** Urmele din jurnal care NU sunt oglinda unei vesti: erorile si urmele critice ale actiunilor eGenius. */
export const urme = (severitate?: "error" | "critical"): IntrareJurnal[] =>
  lume.jurnal.filter((j) => j.action.startsWith("egenius") && (severitate ? j.severity === severitate : j.severity === "error" || j.severity === "critical"));

export const sesiune = (n: number) => `SESSION000277655563${String(n).padStart(12, "0")}`;
export const indicator = (n: number) => `ind${String(n).padStart(13, "0")}`;

/**
 * O plata pornita acum doua minute, cum o lasa `pornestePlataEgenius`: clientul are pagina, pe care o mai putem
 * deschide inca 28 de minute.
 */
export async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const n = plati().length + 1;
  const { data, error } = await lume.baza.from("egenius_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", merchant_id: MID, operatie: "PURCHASE",
    suma_bani: 2413, stare: "trimisa", sesiune_id: sesiune(n), indicator_succes: indicator(n),
    created_at: peste(-2 * MIN), valabila_pana: peste(28 * MIN),
    istoric: [{ la: peste(-2 * MIN), fel: "inregistrata", stare: "trimisa" }],
    ...extra,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

/** Schimba un rand de plata de mana (ca o alta scriere sosita intre timp) si il intoarce proaspat. */
export async function schimbaPlata(p: Pick<RandPlata, "id">, cu: Partial<RandPlata>): Promise<RandPlata> {
  const { data, error } = await lume.baza.from("egenius_plati").update(cu as Rand).eq("id", p.id).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

// ─── Baza, intre doua interogari ale codului probat ────────────────────────

/** Raspunsul unei interogari, cum il da clientul bazei. */
export type RaspunsBaza = { data: unknown; error: { message: string; code?: string } | null };

/** O interogare care raspunde la fel orice filtru i s-ar pune; nu ajunge la baza. */
function interogareCuRaspuns(raspuns: RaspunsBaza): unknown {
  const lant: unknown = new Proxy(() => undefined, {
    get: (...deCitit) => (deCitit[1] === "then"
      ? (bine: (v: unknown) => unknown, rau?: (e: unknown) => unknown) => Promise.resolve({ ...raspuns, count: null }).then(bine, rau)
      : () => lant),
  });
  return lant;
}

/** Baza lumii, cu chemarile `from(tabel)` numarate: a `aCata` face `laEa` in locul interogarii obisnuite. */
function cuACata(aCata: number, tabel: string, laEa: (tinta: BazaInMemorie) => unknown): BazaInMemorie {
  let interogari = 0;
  return new Proxy(lume.baza, {
    get(tinta, cheie) {
      if (cheie === "from") return (t: string) => (t === tabel && ++interogari === aCata ? laEa(tinta) : tinta.from(t));
      const v: unknown = Reflect.get(tinta, cheie, tinta);
      return typeof v === "function" ? v.bind(tinta) : v;
    },
  });
}

/**
 * Baza lumii, cu a `aCata` interogare pe `tabel` INLOCUITA de un raspuns dat (o eroare, alte randuri): interogarea
 * aceea nu ajunge la baza. Se numara chemarile `from(tabel)`, in ordinea in care le face codul probat.
 *
 * ⚠ De ce nu `baza.cade(...)`: acela pica urmatoarea interogare EXECUTATA de felul dat, deci nu poate alege a doua
 * scriere fara s-o piarda pe prima, nici o citire anume dintr-un `Promise.all` (toate se executa dupa ce s-au
 * alcatuit toate).
 */
export function cuInterogarea(aCata: number, raspuns: () => RaspunsBaza, tabel = "egenius_plati"): BazaInMemorie {
  return cuACata(aCata, tabel, () => interogareCuRaspuns(raspuns()));
}

/**
 * Baza lumii, cu `inainte()` rulat chiar INAINTEA celei de-a `aCata` interogari pe `tabel`: altcineva scrie intre
 * doua interogari ale codului probat. Interogarea insasi ajunge la baza. `inainte` scrie direct pe baza lumii
 * (`lume.baza.schimba`, ori `executa`, ca sa se miste si `updated_at`): scrierile lui nu se numara.
 *
 * ⚠ Clipa e cea a chemarii `from(tabel)`. Codul probat isi asteapta interogarile pe rand, deci e si clipa dinaintea
 * executiei; intr-un `Promise.all` nu ar fi.
 */
export function cuInainteDe(aCata: number, inainte: () => void, tabel = "egenius_plati"): BazaInMemorie {
  return cuACata(aCata, tabel, (tinta) => {
    inainte();
    return tinta.from(tabel);
  });
}

// ─── Banca ─────────────────────────────────────────────────────────────────

/** Suma in forma bancii: un numar zecimal (2413 -> 24.13). */
export const zecimal = (bani: number): number => Number((bani / 100).toFixed(2));

/** `INITIATE_CHECKOUT` reusit, cu forma din referinta. */
export const sesiuneNoua = (sessionId = sesiune(900), successIndicator: string | null = indicator(900)): Response => json({
  merchant: MID, result: "SUCCESS", session: { id: sessionId, updateStatus: "SUCCESS", version: "8c1f0a4201" },
  ...(successIndicator === null ? {} : { successIndicator }),
});

/** Eroarea bancii (`result: "ERROR"`). */
export const eroareBanca = (cauza: string, x: Rand = {}, status = 400): Response => json({ error: { cause: cauza, ...x }, result: "ERROR" }, status);

/** Banca nu cunoaste comanda (clientul n-a incercat nicio plata). ⚠ Forma presupusa: fisa, „Ce nu stim”. */
export const necunoscutaLaBanca = (): Response => eroareBanca("INVALID_REQUEST", { explanation: "Unable to find order" });

/** HTTP 401: banca refuza ID-ul de comerciant si parola API. */
export const refuzDeAcces = (): Response => json({ error: { cause: "INVALID_REQUEST", explanation: "Invalid credentials." }, result: "ERROR" }, 401);

/** Banca nu raspunde la timp. */
export const taceBanca = (): never => {
  const e = new Error("fara raspuns");
  e.name = "TimeoutError";
  throw e;
};

export type TranzactieDeProba = {
  /** `transaction.type`: PAYMENT, AUTHORIZATION, CAPTURE, REFUND, AUTHENTICATION, VOID_... */
  tip: string;
  /** `result`; implicit SUCCESS. */
  rezultat?: string;
  id?: string;
  /** `transaction.amount`, in bani; implicit 2413. */
  suma?: number | null;
  /** `response.gatewayCode`; implicit APPROVED la reusita, DECLINED la esec, PENDING altfel. */
  cod?: string;
};

export type ComandaDeProba = {
  status?: string;
  /** `amount`, in bani; implicit 2413. `null` = lipseste din raspuns. */
  suma?: number | null;
  moneda?: string;
  autorizat?: number | null;
  incasat?: number | null;
  rambursat?: number | null;
  tranzactii?: TranzactieDeProba[] | null;
  comerciant?: string;
  /** Alte campuri puse in raspuns asa cum sunt (`chargeback`, de pilda). */
  extra?: Rand;
};

/** `RETRIEVE ORDER`, cu forma din referinta: totalurile si lista tranzactiilor. Sumele se dau in bani. */
export function comandaLaBanca(idPlata: string, x: ComandaDeProba = {}): Rand {
  const tranzactii = x.tranzactii === undefined ? [] : x.tranzactii;
  return {
    id: idPlata,
    merchant: x.comerciant ?? MID,
    result: "SUCCESS",
    ...(x.status === undefined ? {} : { status: x.status }),
    ...(x.suma === null ? {} : { amount: zecimal(x.suma ?? 2413) }),
    currency: x.moneda ?? "RON",
    ...(x.autorizat === null ? {} : { totalAuthorizedAmount: zecimal(x.autorizat ?? 0) }),
    ...(x.incasat === null ? {} : { totalCapturedAmount: zecimal(x.incasat ?? 0) }),
    ...(x.rambursat === null ? {} : { totalRefundedAmount: zecimal(x.rambursat ?? 0) }),
    ...(tranzactii === null ? {} : {
      transaction: tranzactii.map((t, i) => {
        const rezultat = t.rezultat ?? "SUCCESS";
        return {
          result: rezultat,
          response: { gatewayCode: t.cod ?? (rezultat === "SUCCESS" ? "APPROVED" : rezultat === "FAILURE" ? "DECLINED" : "PENDING") },
          transaction: { id: t.id ?? String(i + 1), type: t.tip, ...(t.suma === null ? {} : { amount: zecimal(t.suma ?? 2413) }), currency: "RON" },
        };
      }),
    }),
    ...(x.extra ?? {}),
  };
}

/** Plata facuta: banii luati (incasare directa). */
export const platitaLaBanca = (idPlata: string, x: ComandaDeProba = {}): Rand => comandaLaBanca(idPlata, {
  status: "CAPTURED", autorizat: 2413, incasat: 2413,
  tranzactii: [{ tip: "AUTHENTICATION", suma: 2413 }, { tip: "PAYMENT" }],
  ...x,
});

/** Banii blocati, neincasati (pre-autorizare). */
export const preautorizataLaBanca = (idPlata: string, x: ComandaDeProba = {}): Rand => comandaLaBanca(idPlata, {
  status: "AUTHORIZED", autorizat: 2413,
  tranzactii: [{ tip: "AUTHENTICATION", suma: 2413 }, { tip: "AUTHORIZATION" }],
  ...x,
});

/** Un card refuzat: nimic luat, o tranzactie cazuta. */
export const respinsaLaBanca = (idPlata: string, x: ComandaDeProba = {}): Rand => comandaLaBanca(idPlata, {
  status: "FAILED",
  tranzactii: [{ tip: "PAYMENT", rezultat: "FAILURE", cod: "DECLINED" }],
  ...x,
});

/** 3-D Secure pornit, fara nicio tranzactie de plata inca. */
export const inCursLaBanca = (idPlata: string, x: ComandaDeProba = {}): Rand => comandaLaBanca(idPlata, {
  status: "AUTHENTICATION_INITIATED",
  tranzactii: [{ tip: "AUTHENTICATION", rezultat: "PENDING", cod: "PENDING" }],
  ...x,
});

/** Banca raspunde la intrebarea despre plata cu `raspuns(a)`; orice alt apel e o greseala a probei. */
export const laIntrebare = (raspuns: (a: ApelBanca) => Rand | Response): Raspunde => (a) => {
  if (a.fel !== "intrebare") return neasteptat(a);
  const r = raspuns(a);
  return r instanceof Response ? r : json(r);
};
