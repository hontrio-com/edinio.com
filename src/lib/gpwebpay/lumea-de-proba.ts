import { strict as assert } from "node:assert";
import type { KeyObject } from "node:crypto";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulGpInBaza, puneRegistrulInBaza, puneTabeleleGpInBaza } from "./baza-de-proba";
import { GP_FURNIZOR, GP_GAZDA_REALA, GP_GAZDA_TEST, citesteConfigGpwebpay, type GpwebpayConfig } from "./config";
import { certificatDeProba, perecheDeProba, perecheFixa } from "./chei-de-proba";
import { EROARE_INTERNA_WS_DE_PROBA, codeazaCampurileGp, eroareWsDeProba, raspunsSemnatDeGpe, raspunsWsDeProba, type CampDeProba } from "./gpe-de-proba";
import { citesteXmlGp, type NodXmlGp } from "./soap";
import { semnaturaSeVerificaGp, sirulDeSemnatGp } from "./semnatura";
import type { RandPlata } from "./server";

/*
 * NUMAI PENTRU PROBE. Lumea in care ruleaza probele BCR GP webpay (serverul, intoarcerea, cronul, panoul):
 *
 *   baza         baza de proba a proiectului, cu tabelele si functiile GP webpay copiate (`baza-de-proba.ts`)
 *   GPE          serviciul web (`test.3dsecure.gpwebpay.com` si `3dsecure.gpwebpay.com`), inlocuit la nivel de
 *                `fetch`: fiecare proba spune ce raspunde el. Raspunsurile se SEMNEAZA cu o cheie „GPE” facuta la
 *                rulare (`chei-de-proba.ts`), iar cererile noastre se VERIFICA cu cheia publica a magazinului
 *   jurnalul     `logError` scrie printr-un client facut de el, catre o gazda NASCOCITA tinuta tot de `fetch`-ul de
 *                aici: intrarile se strang in `lume.jurnal`
 *   plafoanele   `consumaLimita` merge pe acelasi drum: `consuma_limita` e socotita aici, pe chei, in memorie
 *
 * ⚠ NIMIC NU IESE DIN MASINA. `fetch` e inlocuit pentru TOT procesul probei; o cerere catre alta gazda ARUNCA si e
 * tinuta minte (`lume.inAfara`); inchiderea fiecarei probe cere ca lista sa fie goala. Nicio cerere nu ajunge la GPE.
 *
 * ⚠ Cheile, numarul de comerciant si gazda bazei sunt nascocite pentru probe: nu sunt ale niciunui cont. Cheia privata
 * a magazinului se face la rulare, criptata cu o parola de proba; nicio cheie privata nu sta scrisa in cod.
 */

const GAZDA_BAZEI = "baza-de-proba.invalid";

process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";
process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${GAZDA_BAZEI}`;
process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-nascocita-numai-pentru-probe";

export const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
export const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
export const COMANDA = "00000000-0000-4000-8000-0000000000c1";
/** Numar de comerciant nascocit. */
export const MERCHANT = "9876543210";
export const PAROLA_CHEII = "Parola-cheii-de-proba_1x";
/** Cheia magazinului, facuta la rulare si criptata cu parola de proba (ca fisierul din portal). */
export const CHEIE_MAGAZIN = perecheDeProba({ parola: PAROLA_CHEII });
/** Cheia „GPE” de proba si certificatul ei (ce lipeste comerciantul din portal). */
export const GPE = perecheFixa("gpe");
export const CERTIFICAT_GPE = certificatDeProba(GPE.privata, GPE.publica, { cn: "GPE de proba" });
/** O cheie straina: un raspuns semnat cu ea nu e al GPE. */
export const STRAINA = perecheFixa("straina");
export const CFG_BRUT = {
  enabled: true, sandbox: true, merchant_number: MERCHANT, cheie_privata: CHEIE_MAGAZIN.pemCriptat, parola_cheii: PAROLA_CHEII,
  cheie_publica_gpe: CERTIFICAT_GPE, serviciu_web: "da", legatura_verificata: true, versiune_chei: "versiunea-1",
  chei_refuzate_la: "", chei_refuzate_mesaj: "",
};
export const CONFIRMARE = `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`;
export const adresaEsecului = (motiv: string) => `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=${encodeURIComponent(motiv)}&orderId=${COMANDA}`;
export const formular = (idPlata: string) => `https://www.edinio.com/api/gpwebpay/plata/${idPlata}`;
export const intoarcere = (idPlata: string) => `https://www.edinio.com/api/gpwebpay/intoarcere/${idPlata}`;
/* Datele cumparatorului din comanda semanata: nu au voie sa ajunga la GPE. */
const CUMPARATOR = ["Ana Pop", "ana@example.com", "0722123456"];

export const MIN = 60_000;
export const ORA = 3600_000;
export const ZI = 86_400_000;
export const peste = (ms: number) => new Date(Date.now() + ms).toISOString();

/** O cerere catre serviciul web, asa cum a facut-o clientul nostru. */
export type ApelGp = {
  adresa: string;
  operatie: "getPaymentStatus" | "processRefund" | "altceva";
  messageId: string;
  furnizor: string;
  merchantNumber: string;
  /** `paymentNumber`: numarul platii la GPE. */
  numar: string;
  /** `amount` (rambursarea), in bani; `null` la intrebare. */
  suma: string | null;
  /** Semnatura cererii se verifica cu cheia publica a magazinului. */
  semnaturaBuna: boolean;
  corp: string;
};

export type IntrareJurnal = {
  action: string; message: string; details: Rand; business_id: string | null; severity: "info" | "warning" | "error" | "critical";
};

type Raspunde = (a: ApelGp) => Response | Promise<Response>;

export const lume: {
  baza: BazaInMemorie;
  /** Cererile catre serviciul web, in ordine. */
  apeluri: ApelGp[];
  /** Ce raspunde GPE. Fara el, orice cerere e o greseala a probei. */
  peGpe: Raspunde;
  /**
   * Cheia publica cu care TREBUIE sa se verifice semnatura fiecarei cereri: a cheii magazinului din oficiu; alta numai
   * in probele salvarii, unde cererea de verificare pleaca semnata cu cheia scrisa atunci in formular.
   */
  cheiaMagazinului: KeyObject;
  jurnal: IntrareJurnal[];
  limite: Map<string, number>;
  ferestre: Map<string, number>;
  limiteleCad: boolean;
  jurnalulCade: boolean;
  alteCereri: string[];
  inAfara: string[];
} = {
  baza: new BazaInMemorie(), apeluri: [], peGpe: neasteptat, cheiaMagazinului: CHEIE_MAGAZIN.publica, jurnal: [], limite: new Map(),
  ferestre: new Map(), limiteleCad: false, jurnalulCade: false, alteCereri: [], inAfara: [],
};

export const json = (corp: unknown, status = 200): Response =>
  new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });

export function neasteptat(a: ApelGp): never {
  throw new Error(`cerere neasteptata catre GPE: ${a.operatie} ${a.numar}`.trim());
}

/** Campurile cererii SOAP (numele locale si textele), in ordinea din plic, si operatia. */
function citesteCererea(corp: string): { operatie: ApelGp["operatie"]; campuri: Map<string, string>; ordine: string[] } {
  const r = citesteXmlGp(corp);
  if (!r.ok) return { operatie: "altceva", campuri: new Map(), ordine: [] };
  const body = r.radacina.copii.find((x) => x.local === "Body") as NodXmlGp | undefined;
  const op = body?.copii[0];
  const interior = op?.copii[0];
  const operatie = op?.local === "getPaymentStatus" || op?.local === "processRefund" ? op.local : "altceva";
  const perechi = (interior?.copii ?? []).map((x) => [x.local, x.text] as [string, string]);
  return { operatie, campuri: new Map(perechi), ordine: perechi.map(([n]) => n) };
}

async function laGpe(u: URL, metoda: string, textCorp: string, init: RequestInit | undefined): Promise<Response> {
  const { operatie, campuri } = citesteCererea(textCorp);
  const camp = (n: string) => campuri.get(n) ?? "";
  const valori = operatie === "processRefund"
    ? [camp("messageId"), camp("provider"), camp("merchantNumber"), camp("paymentNumber"), camp("amount")]
    : [camp("messageId"), camp("provider"), camp("merchantNumber"), camp("paymentNumber")];
  const a: ApelGp = {
    adresa: u.href,
    operatie,
    messageId: camp("messageId"),
    furnizor: camp("provider"),
    merchantNumber: camp("merchantNumber"),
    numar: camp("paymentNumber"),
    suma: operatie === "processRefund" ? camp("amount") : null,
    semnaturaBuna: !!camp("signature") && semnaturaSeVerificaGp(sirulDeSemnatGp(valori), camp("signature"), lume.cheiaMagazinului),
    corp: textCorp,
  };
  lume.apeluri.push(a);
  /* Ce cere clientul nostru la FIECARE cerere catre GPE: POST, fara redirectari urmate, cu limita de timp. */
  assert.equal(metoda, "POST", "o cerere catre serviciul web nu e POST");
  assert.equal(init?.redirect, "manual", "o cerere catre GPE urmeaza redirectarile");
  assert.ok(init?.signal, "o cerere catre GPE nu are limita de timp");
  return lume.peGpe(a);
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
  /* Efectele de fundal ale platformei: HTTP 400, pe care clientul bazei nu-l reia. */
  lume.alteCereri.push(`${metoda} ${u.pathname}`);
  return json({ code: "PROBA", message: "lumea de proba: tabel necunoscut", details: null, hint: null }, 400);
}

const fetchDeProba = (async (intrare: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const adresa = typeof intrare === "string" ? intrare : intrare instanceof URL ? intrare.href : intrare.url;
  const u = new URL(adresa);
  const metoda = String(init?.method ?? "GET").toUpperCase();
  const textCorp = init?.body === undefined || init?.body === null ? "" : String(init.body);
  if (u.host === GP_GAZDA_TEST || u.host === GP_GAZDA_REALA) return laGpe(u, metoda, textCorp, init);
  if (u.host === GAZDA_BAZEI) return laBaza(u, metoda, textCorp);
  lume.inAfara.push(`${metoda} ${u.origin}${u.pathname}`);
  throw new TypeError(`lumea de proba: o cerere a vrut sa iasa din ea (${u.host})`);
}) as typeof fetch;
globalThis.fetch = fetchDeProba;

/** De chemat in `beforeEach`: baza goala, GPE mut, jurnal si plafoane goale. */
export function lumeNoua(): BazaInMemorie {
  lume.baza = puneRegistrulInBaza(puneAccesulGpInBaza(puneTabeleleGpInBaza(new BazaInMemorie())));
  lume.apeluri = [];
  lume.peGpe = neasteptat;
  lume.cheiaMagazinului = CHEIE_MAGAZIN.publica;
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

const PEM_CORP = (pem: string): string => pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "").slice(0, 120);

/**
 * De chemat in `afterEach`. Asteapta efectele de fundal, apoi cere ce trebuie sa tina dupa ORICE proba:
 *
 *   - nimic n-a vrut sa iasa din lumea de proba;
 *   - cheia privata (in clar ori criptata) si parola ei nu au ajuns nicaieri: nici pe plata, nici in vestile catre
 *     comerciant, nici in registru, nici in jurnal, nici la GPE;
 *   - fiecare cerere catre GPE a fost semnata cu cheia magazinului si poarta furnizorul pentru Romania;
 *   - la GPE nu au plecat datele cumparatorului;
 *   - niciun text scris nu poarta linia lunga.
 */
export async function inchideLumea(): Promise<void> {
  await asteaptaFundalul();
  assert.deepEqual(lume.inAfara, [], "o cerere a vrut sa iasa din lumea de proba");
  const b = lume.baza;
  const scris = JSON.stringify([b.randuri("gpwebpay_plati"), b.randuri("notifications"), b.randuri("operatii_externe"), lume.jurnal]);
  const laGpe = JSON.stringify(lume.apeluri.map((a) => a.corp));
  for (const [nume, secret] of [
    ["parola cheii", PAROLA_CHEII],
    ["cheia privata in clar", PEM_CORP(CHEIE_MAGAZIN.pemClar)],
    ["cheia privata criptata", PEM_CORP(CHEIE_MAGAZIN.pemCriptat)],
  ] as const) {
    assert.ok(!scris.includes(secret), `${nume} a ajuns intr-un text scris`);
    assert.ok(!laGpe.includes(secret), `${nume} a plecat la GPE`);
  }
  assert.ok(!scris.includes(String.fromCharCode(0x2014)), "linie lunga intr-un text scris");
  for (const a of lume.apeluri) {
    assert.equal(a.semnaturaBuna, true, `o cerere catre GPE (${a.operatie}) nu poarta semnatura magazinului`);
    assert.equal(a.furnizor, GP_FURNIZOR, "o cerere catre GPE are alt furnizor");
  }
  /* GPE cere `messageId` unic pe comerciant si operatie (altfel PRCODE 80): o intrebare nu-l repeta niciodata. */
  const intrebari = lume.apeluri.filter((a) => a.operatie === "getPaymentStatus").map((a) => a.messageId);
  assert.equal(new Set(intrebari).size, intrebari.length, "doua intrebari catre GPE au acelasi messageId");
  for (const a of lume.apeluri.filter((x) => x.operatie === "processRefund")) {
    assert.match(a.messageId, /^ednR[1-9][0-9]?x[0-9a-f]{32}$/, "o rambursare a plecat cu un messageId care nu e al incercarii ei");
  }
  for (const bucata of CUMPARATOR) assert.ok(!laGpe.includes(bucata), `datele cumparatorului au plecat la GPE (${bucata})`);
}

// ─── Baza ──────────────────────────────────────────────────────────────────

/** Magazinul, setarile lui si o comanda de 24,13 lei cu plata prin BCR GP webpay. */
export function seminte(comanda: Partial<Rand> = {}, cfg: Partial<Rand> = {}): void {
  const b = lume.baza;
  b.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" }).then(() => undefined);
  b.from("store_settings").insert({ business_id: MAGAZIN, gpwebpay_config: { ...CFG_BRUT, ...cfg } }).then(() => undefined);
  b.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "gpwebpay", customer_name: CUMPARATOR[0], customer_email: CUMPARATOR[1], customer_phone: CUMPARATOR[2],
    gpwebpay_order_id: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

/** Configurarea citita, proaspata: intrerupatorul o marcheaza PE LOC, deci nu se imparte intre probe. */
export const cfgProaspat = (extra: Partial<Rand> = {}): GpwebpayConfig => citesteConfigGpwebpay({ ...CFG_BRUT, ...extra });
/** Configurarea magazinului, asa cum sta acum in baza. */
export const cfgInBaza = (): GpwebpayConfig =>
  citesteConfigGpwebpay(lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.gpwebpay_config ?? null);
export const schimbaCfg = (cu: Partial<Rand>): void => {
  const rand = lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN);
  lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { gpwebpay_config: { ...(rand?.gpwebpay_config as Rand), ...cu } });
};
export const comanda = (): Rand => lume.baza.randuri("orders").find((r) => r.id === COMANDA)!;
export const plati = (): RandPlata[] => lume.baza.randuri("gpwebpay_plati") as unknown as RandPlata[];
export const proaspata = (p: Pick<RandPlata, "id">): RandPlata => plati().find((x) => x.id === p.id)!;
export const notificari = (): Rand[] => lume.baza.randuri("notifications");
export const titluri = (): string[] => notificari().map((n) => String(n.title));
export const istoric = (p: Pick<RandPlata, "id">): Rand[] => (proaspata(p).istoric as unknown as Rand[]) ?? [];
/** Urmele din jurnal care NU sunt oglinda unei vesti: erorile si urmele critice ale actiunilor GP webpay. */
export const urme = (severitate?: "error" | "critical"): IntrareJurnal[] =>
  lume.jurnal.filter((j) => j.action.startsWith("gpwebpay") && (severitate ? j.severity === severitate : j.severity === "error" || j.severity === "critical"));

/**
 * O plata al carei formular l-a primit clientul acum doua minute, cum o lasa `formularulPlatiiGp`: clientul e pe pagina
 * GPE, care mai traieste inca peste 25 de minute (15 din specificatie si marja noastra).
 */
export async function plataTrimisa(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const { data, error } = await lume.baza.from("gpwebpay_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", merchant_number: MERCHANT,
    suma_bani: 2413, stare: "trimisa", versiune_chei: "versiunea-1",
    created_at: peste(-3 * MIN), trimisa_la: peste(-2 * MIN),
    istoric: [{ la: peste(-3 * MIN), fel: "pornita" }, { la: peste(-2 * MIN), fel: "formular" }],
    ...extra,
  } as Rand).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

/** Schimba un rand de plata de mana (ca o alta scriere sosita intre timp) si il intoarce proaspat. */
export async function schimbaPlata(p: Pick<RandPlata, "id">, cu: Partial<RandPlata>): Promise<RandPlata> {
  const { data, error } = await lume.baza.from("gpwebpay_plati").update(cu as Rand).eq("id", p.id).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

// ─── Baza, intre doua interogari ale codului probat ────────────────────────

export type RaspunsBaza = { data: unknown; error: { message: string; code?: string } | null };

function interogareCuRaspuns(raspuns: RaspunsBaza): unknown {
  const lant: unknown = new Proxy(() => undefined, {
    get: (...deCitit) => (deCitit[1] === "then"
      ? (bine: (v: unknown) => unknown, rau?: (e: unknown) => unknown) => Promise.resolve({ ...raspuns, count: null }).then(bine, rau)
      : () => lant),
  });
  return lant;
}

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

/** Baza lumii, cu a `aCata` interogare pe `tabel` INLOCUITA de un raspuns dat (vezi eGenius). */
export function cuInterogarea(aCata: number, raspuns: () => RaspunsBaza, tabel = "gpwebpay_plati"): BazaInMemorie {
  return cuACata(aCata, tabel, () => interogareCuRaspuns(raspuns()));
}

/** Baza lumii, cu `inainte()` rulat chiar INAINTEA celei de-a `aCata` interogari pe `tabel` (vezi eGenius). */
export function cuInainteDe(aCata: number, inainte: () => void, tabel = "gpwebpay_plati"): BazaInMemorie {
  return cuACata(aCata, tabel, (tinta) => {
    inainte();
    return tinta.from(tabel);
  });
}

// ─── GPE: serviciul web ────────────────────────────────────────────────────

const xmlRaspuns = (corp: string, status = 200): Response =>
  new Response(corp, { status, headers: { "Content-Type": "text/xml; charset=utf-8" } });

/** GPE raspunde semnat cu o stare (`getPaymentStatus` ori `processRefund`, dupa cerere). */
export const stareLaGpe = (state: string, status?: string, subStatus?: string, o: { gpe?: KeyObject } = {}): Raspunde => (a) =>
  xmlRaspuns(raspunsWsDeProba(
    { messageId: a.messageId, state, ...(status === undefined ? {} : { status }), ...(subStatus === undefined ? {} : { subStatus }) },
    { gpe: o.gpe ?? GPE.privata, operatie: a.operatie === "processRefund" ? "processRefund" : "getPaymentStatus" },
  ));

/** GPE raspunde semnat cu o eroare (`serviceException`). */
export const eroareLaGpe = (prcode: number, srcode = 0, text?: string, o: { gpe?: KeyObject } = {}): Raspunde => (a) =>
  xmlRaspuns(eroareWsDeProba({ messageId: a.messageId, prcode: String(prcode), srcode: String(srcode), ...(text ? { text } : {}) }, { gpe: o.gpe ?? GPE.privata }), 500);

/** Eroarea generala, nesemnata. */
export const eroareInternaLaGpe = (): Raspunde => () => xmlRaspuns(EROARE_INTERNA_WS_DE_PROBA, 500);

/** GPE nu raspunde la timp. */
export const taceGpe = (): Raspunde => () => {
  const e = new Error("fara raspuns");
  e.name = "TimeoutError";
  throw e;
};

/** Raspunsurile date, pe rand, la cererile care vin; dupa ele, orice cerere e o greseala a probei. */
export const peRand = (...raspunsuri: Raspunde[]): Raspunde => {
  const coada = [...raspunsuri];
  return (a) => {
    const r = coada.shift();
    return r ? r(a) : neasteptat(a);
  };
};

// ─── GPE: intoarcerea clientului ───────────────────────────────────────────

export type IntoarcereDeProba = {
  prcode: number;
  srcode?: number;
  /** `ORDERNUMBER`; implicit numarul platii. */
  numar?: string;
  /** `MD`; implicit id-ul platii. `null` = lipseste. */
  md?: string | null;
  resulttext?: string;
  /** Cheia cu care semneaza „GPE”; implicit cea de proba. */
  gpe?: KeyObject;
  /** Numarul de comerciant din `DIGEST1`; implicit al magazinului. */
  merchant?: string;
  /** Campuri in plus (ori in locul celor de mai sus). */
  extra?: CampDeProba[];
};

/** Campurile semnate pe care le aduce clientul de la GPE, scrise ca in adresa ori in corpul formularului. */
export function intoarcereSemnata(p: Pick<RandPlata, "id" | "numar">, x: IntoarcereDeProba): string {
  const campuri: CampDeProba[] = [
    ["OPERATION", "CREATE_ORDER"],
    ["ORDERNUMBER", x.numar ?? String(p.numar)],
    ...(x.md === null ? [] : [["MD", x.md ?? p.id] as CampDeProba]),
    ["PRCODE", String(x.prcode)],
    ["SRCODE", String(x.srcode ?? 0)],
    ["RESULTTEXT", x.resulttext ?? (x.prcode === 0 ? "OK" : "Declined")],
    ...(x.extra ?? []),
  ];
  return codeazaCampurileGp(raspunsSemnatDeGpe(campuri, { gpe: x.gpe ?? GPE.privata, merchantNumber: x.merchant ?? MERCHANT }));
}

/** Intoarcerea, cum o primeste `undeMergeClientulIntorsDeLaGp`: octetii din adresa (GET) ori din corp (POST). */
export const adusDin = (text: string, prin: "adresa" | "corp" = "adresa") => ({ octeti: Buffer.from(text, "latin1"), prin });
