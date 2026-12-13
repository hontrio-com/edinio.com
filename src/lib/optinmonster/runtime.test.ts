import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { SCRIPT_OPTINMONSTER } from "./config";
import { NUME_REGULI, NUME_TEXTE } from "./date-pagina";
import { ATRIBUT_INLINE, SEMNAL_LOC } from "./semnale";
import {
  loculCampanieiAAparut, opresteOptinMonster, paginaSchimbata, pornesteOptinMonster, uitaOptinMonster,
} from "./runtime";

/*
 * OptinMonster in pagina, RULAT: `runtime.ts` adevarat, peste un browser de proba (un document si o
 * fereastra scrise aici, numai cu ce foloseste modulul). Scriptul lor nu se incarca: locul lui il tin
 * obiectele pe care le-ar pune el pe `window` si evenimentele pe care le-ar trimite pe `document`.
 *
 * ⚠ CE APARA:
 *   - numerele gresite nu ajung in pagina; scriptul se incarca o singura data, cu numerele in atributele lor;
 *   - variabilele promise in panou chiar exista, si spun cosul de ACUM, nu cel de la incarcare;
 *   - schimbarea paginii reporneste campaniile o data, nu de cate ori s-a chemat;
 *   - dupa oprire (acord retras) nicio campanie noua nu mai apare si ce era pe ecran dispare;
 *   - un loc de campanie aparut tarziu reporneste numai campania lui.
 */

/* ── browserul de proba ──────────────────────────────────────────────────── */

class Clase {
  private s = new Set<string>();
  add(...c: string[]) { for (const x of c) this.s.add(x); }
  remove(...c: string[]) { for (const x of c) this.s.delete(x); }
  contains(c: string) { return this.s.has(c); }
}

class Element {
  id = "";
  type = "";
  src = "";
  async = false;
  textContent = "";
  parinte: Element | null = null;
  copii: Element[] = [];
  classList = new Clase();
  dataset: Record<string, string> = {};
  private atribute = new Map<string, string>();
  readonly tagName: string;
  /* Fara proprietati declarate in parametri: probele ruleaza cu tipurile sterse, nu compilate. */
  constructor(tagName: string) { this.tagName = tagName; }
  getAttribute(nume: string): string | null {
    if (nume === "id") return this.id || null;
    if (nume === "type") return this.type || null;
    return this.atribute.get(nume) ?? null;
  }
  setAttribute(nume: string, valoare: string) { this.atribute.set(nume, valoare); }
  appendChild(copil: Element) { copil.remove(); copil.parinte = this; this.copii.push(copil); return copil; }
  remove() {
    if (!this.parinte) return;
    this.parinte.copii = this.parinte.copii.filter((x) => x !== this);
    this.parinte = null;
  }
  replaceChildren(...noi: Element[]) {
    for (const x of [...this.copii]) x.remove();
    for (const x of noi) this.appendChild(x);
  }
  get firstElementChild(): Element | null { return this.copii[0] ?? null; }
  get childElementCount(): number { return this.copii.length; }
  toate(): Element[] { return this.copii.flatMap((c) => [c, ...c.toate()]); }
}

type Ascultator = (e: { type: string; detail?: unknown }) => void;

class Tinta {
  private ascultatori = new Map<string, Set<Ascultator>>();
  addEventListener(tip: string, f: Ascultator) {
    if (!this.ascultatori.has(tip)) this.ascultatori.set(tip, new Set());
    this.ascultatori.get(tip)!.add(f);
  }
  removeEventListener(tip: string, f: Ascultator) { this.ascultatori.get(tip)?.delete(f); }
  dispatchEvent(e: { type: string; detail?: unknown }) { for (const f of [...(this.ascultatori.get(e.type) ?? [])]) f(e); return true; }
  numar(tip: string) { return this.ascultatori.get(tip)?.size ?? 0; }
}

class Document extends Tinta {
  readyState = "complete";
  documentElement = new Element("html");
  head = new Element("head");
  body = new Element("body");
  constructor() {
    super();
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string) { return new Element(tag); }
  getElementById(id: string) { return this.documentElement.toate().find((e) => e.id === id) ?? null; }
  /** Numai selectoarele pe care le foloseste modulul; unul nou cade aici, ca proba sa afle de el. */
  querySelectorAll(selector: string): Element[] {
    const toate = this.documentElement.toate();
    if (selector === 'script[type="application/ld+json"]') return toate.filter((e) => e.tagName === "script" && e.type === "application/ld+json");
    if (selector === `[${ATRIBUT_INLINE}]`) return toate.filter((e) => e.getAttribute(ATRIBUT_INLINE) !== null);
    if (selector === '[id^="om-"][id$="-holder"]') return toate.filter((e) => e.id.startsWith("om-") && e.id.endsWith("-holder"));
    if (selector === ".om-content-lock") return toate.filter((e) => e.classList.contains("om-content-lock"));
    const cuValoare = new RegExp(`^\\[${ATRIBUT_INLINE}="([a-z0-9]+)"\\]$`).exec(selector);
    if (cuValoare) return toate.filter((e) => e.getAttribute(ATRIBUT_INLINE) === cuValoare[1]);
    throw new Error(`selector necunoscut browserului de proba: ${selector}`);
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
}

class Fereastra extends Tinta {
  [cheie: string]: unknown;
  location = { pathname: "/" };
  cos: unknown = null;
  stocareBlocata = false;
  inactiv: (() => void)[] = [];
  get localStorage() {
    if (this.stocareBlocata) throw new Error("stocare blocata");
    const cos = this.cos;
    return { getItem: (cheie: string) => (cheie === "cart_casa-lumen" && cos !== null ? JSON.stringify(cos) : null) };
  }
  /** Browserul „are timp” cand o spune proba. */
  requestIdleCallback = (f: () => void) => { this.inactiv.push(f); return this.inactiv.length; };
  liber() { for (const f of this.inactiv.splice(0)) f(); }
}

let doc: Document;
let w: Fereastra;

const CONT = "654321";
const UTILIZATOR = "123456";
const GLOBAL = `om${CONT}_${UTILIZATOR}`;
const CAMPANIE = "abcdefghij0123456789";
const OPTIUNI = { cont: CONT, utilizator: UTILIZATOR, slug: "casa-lumen", prefixe: { produs: "product", magazin: "magazin", brand: "brand" } };

const asteapta = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Asteapta pana cand conditia e adevarata (cel mult 5 s): ceasurile modulului sunt de 120 si 200 ms. */
async function pana(conditie: () => boolean, mesaj: string) {
  const limita = Date.now() + 5000;
  while (!conditie()) {
    if (Date.now() > limita) assert.fail(`nu s-a intamplat in 5 s: ${mesaj}`);
    await asteapta(10);
  }
}
/** Destul ca orice ceas al modulului (cel mult 200 ms) sa fi batut. */
const DUPA_CEASURI = 450;

const scripturi = () => doc.head.copii.filter((e) => e.tagName === "script" && e.id === "edinio-optinmonster");

/** Un bloc „Campanie OptinMonster” in pagina: invelisul lui React si locul dinauntru. */
function puneBlocul(id = CAMPANIE): { invelis: Element; loc: Element } {
  const invelis = doc.createElement("div");
  invelis.setAttribute(ATRIBUT_INLINE, id);
  const loc = doc.createElement("div");
  loc.id = `om-${id}-holder`;
  invelis.appendChild(loc);
  doc.body.appendChild(invelis);
  return { invelis, loc };
}

function puneProdusul(nume: string, pret: number) {
  const s = doc.createElement("script");
  s.type = "application/ld+json";
  s.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: nume, offers: { "@type": "Offer", price: pret, priceCurrency: "RON" } });
  doc.head.appendChild(s);
}

const globaleVechi = { window: (globalThis as Record<string, unknown>).window, document: (globalThis as Record<string, unknown>).document };

beforeEach(() => {
  uitaOptinMonster();
  doc = new Document();
  w = new Fereastra();
  (globalThis as Record<string, unknown>).window = w;
  (globalThis as Record<string, unknown>).document = doc;
});

after(() => {
  uitaOptinMonster();
  (globalThis as Record<string, unknown>).window = globaleVechi.window;
  (globalThis as Record<string, unknown>).document = globaleVechi.document;
});

/* ── pornirea ────────────────────────────────────────────────────────────── */

test("numerele care nu sunt numere nu ajung in pagina", () => {
  for (const [cont, utilizator] of [["", UTILIZATOR], [CONT, ""], ["12a", UTILIZATOR], [CONT, "1 2"], ['1"><script>', UTILIZATOR], ["0123", UTILIZATOR], [CONT, "-5"]]) {
    pornesteOptinMonster({ ...OPTIUNI, cont, utilizator });
    w.liber();
    assert.equal(scripturi().length, 0, `${cont} / ${utilizator}`);
    assert.equal(w.edinio, undefined);
    assert.equal(doc.numar("om.Campaign.startShow"), 0);
  }
});

test("scriptul lor se incarca o data, cand browserul e liber, cu numerele in atributele lor", () => {
  pornesteOptinMonster(OPTIUNI);
  assert.equal(scripturi().length, 0, "scriptul a pornit inainte ca browserul sa fie liber");
  w.liber();
  const [s] = scripturi();
  assert.ok(s, "scriptul nu a fost pus in <head>");
  assert.equal(s.src, SCRIPT_OPTINMONSTER);
  assert.equal(s.async, true);
  assert.equal(s.type, "text/javascript");
  /* ⚠ `data-user` = User ID, `data-account` = Account ID. Intoarse, scriptul lor nu gaseste nicio campanie. */
  assert.deepEqual(s.dataset, { user: UTILIZATOR, account: CONT });
  /* A doua pornire (alt efect, alta montare) nu mai pune unul. */
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  assert.equal(scripturi().length, 1);
  assert.equal(doc.numar("om.Campaign.startShow"), 1);
  assert.equal(doc.numar("om.Dtr.init"), 1);
  assert.equal(w.numar(SEMNAL_LOC), 1);
});

test("pe o pagina inca in incarcare, scriptul asteapta evenimentul `load`", () => {
  doc.readyState = "loading";
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  assert.equal(scripturi().length, 0);
  w.dispatchEvent({ type: "load" });
  assert.equal(scripturi().length, 0, "dupa `load` se asteapta si clipa libera");
  w.liber();
  assert.equal(scripturi().length, 1);
});

test("un browser fara `requestIdleCallback` (Safari vechi) incarca tot, cu o mica intarziere", async () => {
  (w as { requestIdleCallback?: unknown }).requestIdleCallback = undefined;
  pornesteOptinMonster(OPTIUNI);
  assert.equal(scripturi().length, 0);
  await pana(() => scripturi().length === 1, "scriptul fara requestIdleCallback");
});

test("acordul retras inainte ca scriptul sa apuce sa porneasca: nu mai porneste", () => {
  pornesteOptinMonster(OPTIUNI);
  opresteOptinMonster();
  w.liber();
  assert.equal(scripturi().length, 0);
});

/* ── datele pentru reguli si pentru texte ────────────────────────────────── */

test("⚠ `window.edinio` are exact variabilele din panou, toate texte, citite in clipa intrebarii", () => {
  pornesteOptinMonster(OPTIUNI);
  const e = w.edinio as Record<string, unknown>;
  assert.deepEqual(Object.keys(e), [...NUME_REGULI]);
  assert.deepEqual({ ...e }, { pagina: "acasa", cos_gol: "da", cos_produse: "0", cos_valoare: "0", produs: "" });
  /* Cosul se umple DUPA pornire: regula il vede, fiindca fiecare valoare e citita cand e intrebata. */
  w.cos = [{ quantity: 2, price: 100.5 }, { quantity: 1, price: 49 }];
  assert.equal(e.cos_gol, "nu");
  assert.equal(e.cos_produse, "3");
  assert.equal(e.cos_valoare, "250");
  /* Pagina se schimba fara reincarcare: felul ei si produsul sunt cele de acum. */
  w.location.pathname = "/product/lampa-de-birou";
  puneProdusul("Lampa de birou", 249.9);
  assert.equal(e.pagina, "produs");
  assert.equal(e.produs, "Lampa de birou");
  for (const nume of NUME_REGULI) assert.equal(typeof e[nume], "string", nume);
});

test("`window.edinio` pus de altcineva inainte ramane, cu ce avea in el", () => {
  w.edinio = { altceva: 1 };
  pornesteOptinMonster(OPTIUNI);
  const e = w.edinio as Record<string, unknown>;
  assert.equal(e.altceva, 1);
  assert.equal(e.pagina, "acasa");
});

test("stocarea blocata de browser nu darama pagina: cosul apare gol", () => {
  w.stocareBlocata = true;
  pornesteOptinMonster(OPTIUNI);
  const e = w.edinio as Record<string, unknown>;
  assert.equal(e.cos_gol, "da");
  assert.equal(e.cos_valoare, "0");
});

test("textele campaniei primesc etichetele din panou, la pornirea scriptului lor si chiar inainte de desenare", () => {
  w.cos = [{ quantity: 1, price: 1250 }];
  w.location.pathname = "/product/lampa";
  puneProdusul("Lampa", 89.5);
  pornesteOptinMonster(OPTIUNI);
  const puse: [string, string][] = [];
  const Dtr = { setCustomVariable: (cheie: string, valoare: string) => { puse.push([cheie, valoare]); } };
  doc.dispatchEvent({ type: "om.Dtr.init", detail: { Dtr } });
  assert.deepEqual(puse.map(([c]) => c), [...NUME_TEXTE]);
  assert.deepEqual(Object.fromEntries(puse), { edinio_cos_produse: "1", edinio_cos_valoare: "1.250", edinio_produs: "Lampa", edinio_produs_pret: "89,50" });
  for (const [, valoare] of puse) assert.equal(typeof valoare, "string");
  /* Cosul creste pana la afisare: campania arata valoarea de acum. */
  puse.length = 0;
  w.cos = [{ quantity: 2, price: 1250 }];
  doc.dispatchEvent({ type: "om.Campaign.startShow", detail: { Campaign: { id: CAMPANIE, Dtr } } });
  assert.equal(Object.fromEntries(puse).edinio_cos_valoare, "2.500");
  /* Un eveniment fara ce ne trebuie (alta versiune a scriptului lor) nu arunca. */
  doc.dispatchEvent({ type: "om.Dtr.init", detail: {} });
  doc.dispatchEvent({ type: "om.Dtr.init" });
  doc.dispatchEvent({ type: "om.Campaign.startShow", detail: { Campaign: { id: CAMPANIE, Dtr: { setCustomVariable: () => { throw new Error("nu mai primesc"); } } } } });
});

/* ── schimbarea paginii ──────────────────────────────────────────────────── */

test("schimbarea paginii reporneste campaniile o singura data, oricate chemari apropiate ar fi", async () => {
  let reporniri = 0;
  w[GLOBAL] = { reset: () => { reporniri += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  paginaSchimbata();
  paginaSchimbata();
  paginaSchimbata();
  assert.equal(reporniri, 0, "repornirea asteapta continutul paginii noi");
  await pana(() => reporniri === 1, "repornirea dupa schimbarea paginii");
  await asteapta(DUPA_CEASURI);
  assert.equal(reporniri, 1);
});

test("fara scriptul lor in pagina, sau cu unul care arunca, schimbarea paginii trece in liniste", async () => {
  pornesteOptinMonster(OPTIUNI);
  paginaSchimbata();
  await asteapta(DUPA_CEASURI);
  w[GLOBAL] = { reset: () => { throw new Error("scriptul lor a cazut"); } };
  paginaSchimbata();
  await asteapta(DUPA_CEASURI);
  w[GLOBAL] = "nu e un obiect";
  paginaSchimbata();
  await asteapta(DUPA_CEASURI);
});

test("alt cont in pagina (obiectul altui cont) nu e repornit de noi", async () => {
  let straine = 0;
  w.om999_888 = { reset: () => { straine += 1; } };
  pornesteOptinMonster(OPTIUNI);
  paginaSchimbata();
  await asteapta(DUPA_CEASURI);
  assert.equal(straine, 0);
});

/* ── oprirea ─────────────────────────────────────────────────────────────── */

test("⚠ oprit: ce era pe ecran dispare, pagina nu ramane blocata, nicio campanie noua nu mai apare", async () => {
  let reporniri = 0;
  w[GLOBAL] = { reset: () => { reporniri += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  const { invelis } = puneBlocul();
  const fereastra = doc.createElement("div");
  fereastra.id = "om-zzzzzzzzzzzzzzzzzzzz-holder";
  doc.body.appendChild(fereastra);
  const blocat = doc.createElement("div");
  blocat.classList.add("om-content-lock");
  doc.body.appendChild(blocat);
  doc.documentElement.classList.add("om-position-popup");
  doc.body.classList.add("om-effect-overlay");

  paginaSchimbata();
  opresteOptinMonster();

  assert.equal(doc.getElementById(`om-${CAMPANIE}-holder`), null);
  assert.equal(doc.getElementById("om-zzzzzzzzzzzzzzzzzzzz-holder"), null);
  assert.equal(invelis.parinte, doc.body, "invelisul blocului e al lui React: ramane");
  assert.equal(doc.documentElement.classList.contains("om-position-popup"), false);
  assert.equal(doc.body.classList.contains("om-effect-overlay"), false);
  assert.equal(blocat.classList.contains("om-content-lock"), false);
  /* Repornirea ceruta chiar inainte de oprire nu mai are loc. */
  await asteapta(DUPA_CEASURI);
  assert.equal(reporniri, 0);

  /* Scriptul lor, ramas in pagina, vrea sa arate o campanie: locul ei iese inainte sa fie desenata. */
  const nou = doc.createElement("div");
  nou.id = `om-${CAMPANIE}-holder`;
  doc.body.appendChild(nou);
  const puse: string[] = [];
  doc.dispatchEvent({ type: "om.Campaign.startShow", detail: { Campaign: { id: CAMPANIE, Dtr: { setCustomVariable: (c: string) => { puse.push(c); } } } } });
  assert.equal(doc.getElementById(`om-${CAMPANIE}-holder`), null);
  assert.deepEqual(puse, [], "o campanie oprita nu mai primeste date din magazin");
  /* Un identificator care nu are forma unei campanii nu ajunge intr-o cautare dupa id. */
  doc.dispatchEvent({ type: "om.Campaign.startShow", detail: { Campaign: { id: "x\"]{}" } } });
  doc.dispatchEvent({ type: "om.Campaign.startShow", detail: {} });
  /* Nici schimbarea paginii nu le mai reporneste. */
  paginaSchimbata();
  await asteapta(DUPA_CEASURI);
  assert.equal(reporniri, 0);
});

test("oprit fara ca scriptul lor sa fi ajuns in pagina: nu se atinge nimic din document", () => {
  pornesteOptinMonster(OPTIUNI);
  const { loc } = puneBlocul();
  opresteOptinMonster();
  assert.equal(loc.parinte !== null, true, "locul unui bloc a fost scos desi scriptul lor nu s-a incarcat");
});

test("acordul dat din nou in acelasi document: locurile blocurilor revin si campaniile se reiau", async () => {
  let reporniri = 0;
  w[GLOBAL] = { reset: () => { reporniri += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  const { invelis } = puneBlocul();
  /* Un bloc cu o varianta de test A/B desenata in el (locul redenumit de scriptul lor) si unul cu id stricat. */
  const cuVarianta = puneBlocul("bbbbbbbbbbbbbbbbbbbb");
  cuVarianta.loc.id = "om-cccccccccccccccccccc-holder";
  const stricat = doc.createElement("div");
  stricat.setAttribute(ATRIBUT_INLINE, "nu-e-campanie");
  doc.body.appendChild(stricat);

  opresteOptinMonster();
  assert.equal(invelis.childElementCount, 0);

  pornesteOptinMonster(OPTIUNI);
  assert.equal(invelis.firstElementChild?.id, `om-${CAMPANIE}-holder`);
  assert.equal(cuVarianta.invelis.firstElementChild?.id, "om-bbbbbbbbbbbbbbbbbbbb-holder", "dupa oprire, locul revine cu id-ul campaniei de baza");
  assert.equal(stricat.childElementCount, 0, "un identificator stricat nu ajunge intr-un id din pagina");
  assert.equal(scripturi().length, 1, "scriptul lor nu se incarca a doua oara");
  await pana(() => reporniri === 1, "reluarea campaniilor dupa acordul dat din nou");
  /* O a treia pornire, fara oprire intre ele, nu mai reia nimic. */
  pornesteOptinMonster(OPTIUNI);
  await asteapta(DUPA_CEASURI);
  assert.equal(reporniri, 1);
});

/* ── locul unei campanii, aparut tarziu ──────────────────────────────────── */

test("un loc aparut tarziu reporneste numai campania lui", async () => {
  let generale = 0;
  let aLui = 0;
  let aAlteia = 0;
  w[GLOBAL] = { reset: () => { generale += 1; } };
  w[`om${CAMPANIE}`] = { id: CAMPANIE, reset: () => { aLui += 1; } };
  w.omdddddddddddddddddddd = { id: "dddddddddddddddddddd", reset: () => { aAlteia += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  puneBlocul();
  /* Blocul isi anunta locul prin semnalul lui, nu printr-un import. */
  w.dispatchEvent({ type: SEMNAL_LOC, detail: CAMPANIE });
  await pana(() => aLui === 1, "repornirea campaniei blocului");
  await asteapta(DUPA_CEASURI);
  assert.deepEqual([aLui, aAlteia, generale], [1, 0, 0]);
});

test("campania unui test A/B se gaseste dupa cea de baza, in lista scriptului lor", async () => {
  let varianta = 0;
  w[GLOBAL] = { reset: () => assert.fail("nu trebuia o repornire generala") };
  w._omapp = { campaigns: { x: null, y: "text", z: { id: "eeeeeeeeeeeeeeeeeeee", primary: CAMPANIE, reset: () => { varianta += 1; } } } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  puneBlocul();
  loculCampanieiAAparut(CAMPANIE);
  await pana(() => varianta === 1, "repornirea variantei");
});

test("cand scriptul lor nu da campania pe nume, se face o repornire generala", async () => {
  let generale = 0;
  w[GLOBAL] = { reset: () => { generale += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  puneBlocul();
  loculCampanieiAAparut(CAMPANIE);
  await pana(() => generale === 1, "repornirea generala");
  await asteapta(DUPA_CEASURI);
  assert.equal(generale, 1);
});

test("locul nu cere nimic cand nu e nimic de reluat", async () => {
  let generale = 0;
  let aLui = 0;
  w[GLOBAL] = { reset: () => { generale += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();

  /* 1. Scriptul lor stie campaniile paginii si asta nu e printre ele (oprita, nepublicata pe domeniu). */
  w._omapp = { campaigns: { a: { id: "ffffffffffffffffffff", reset: () => { generale += 100; } } } };
  const bloc = puneBlocul();
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(generale, 0, "campanie necunoscuta scriptului lor");

  /* 2. Campania deseneaza deja chiar in locul asta. */
  w[`om${CAMPANIE}`] = { id: CAMPANIE, holder: bloc.loc, reset: () => { aLui += 1; } };
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0, "campania e deja in locul ei");

  /* 3. Locul are deja ceva desenat in el. */
  w[`om${CAMPANIE}`] = { id: CAMPANIE, reset: () => { aLui += 1; } };
  bloc.loc.appendChild(doc.createElement("div"));
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0, "locul e deja desenat");

  /* 4. Locul a fost luat de o varianta (redenumit de scriptul lor). */
  bloc.loc.replaceChildren();
  bloc.loc.id = "om-gggggggggggggggggggg-holder";
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0, "locul e al unei variante");

  /* 5. Un identificator fara forma de campanie, sau un loc care nu exista in pagina. */
  loculCampanieiAAparut('x"]');
  loculCampanieiAAparut("hhhhhhhhhhhhhhhhhhhh");
  await asteapta(DUPA_CEASURI);
  assert.deepEqual([aLui, generale], [0, 0]);
});

test("locul aparut odata cu schimbarea paginii e prins de repornirea generala, nu cere inca una", async () => {
  let generale = 0;
  let aLui = 0;
  w[GLOBAL] = { reset: () => { generale += 1; } };
  w[`om${CAMPANIE}`] = { id: CAMPANIE, reset: () => { aLui += 1; } };
  pornesteOptinMonster(OPTIUNI);
  w.liber();
  /* Pagina noua: intai apare blocul ei, apoi efectul de cale cere repornirea generala. */
  puneBlocul();
  loculCampanieiAAparut(CAMPANIE);
  paginaSchimbata();
  await pana(() => generale === 1, "repornirea generala a paginii noi");
  await asteapta(DUPA_CEASURI);
  assert.deepEqual([generale, aLui], [1, 0]);
});

test("oprit sau fara scriptul lor, locul unui bloc nu porneste nimic", async () => {
  let aLui = 0;
  w[`om${CAMPANIE}`] = { id: CAMPANIE, reset: () => { aLui += 1; } };
  /* Niciodata pornit: semnalul blocului nu are cine sa-l asculte. */
  puneBlocul();
  w.dispatchEvent({ type: SEMNAL_LOC, detail: CAMPANIE });
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0);
  /* Pornit, dar obiectul contului lipseste (scriptul lor inca pe drum): il gaseste el singur la pornire. */
  pornesteOptinMonster(OPTIUNI);
  loculCampanieiAAparut(CAMPANIE);
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0);
  /* Pornit si oprit. */
  w[GLOBAL] = { reset: () => {} };
  opresteOptinMonster();
  w.dispatchEvent({ type: SEMNAL_LOC, detail: CAMPANIE });
  await asteapta(DUPA_CEASURI);
  assert.equal(aLui, 0);
  /* Un semnal cu altceva decat un text nu arunca. */
  w.dispatchEvent({ type: SEMNAL_LOC, detail: { id: CAMPANIE } });
  w.dispatchEvent({ type: SEMNAL_LOC });
});
