import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { buildClassicDesign } from "@/lib/storefront/design/defaults";
import { comutaBaraDeAnunt, ID_BARA_ANUNT, removeSection, toggleSection, updateSection } from "@/lib/storefront/design/edit";
import { parseStoreDesign } from "@/lib/storefront/design/parse";
import { SECTION_REGISTRY, type Field } from "@/lib/storefront/design/registry";
import { createBlock, type Block } from "@/lib/pages/blocks.types";
import type { DateEditorPagina } from "@/lib/pages/date-editor-pagina";
import { adaugaSablon } from "@/lib/storefront/design/sabloane-produs";
import { EDITOR_PARAM, EDITOR_VALUE, cheiaPaginiiProprii, despartireId, esteEditorDeDesign, idBloc, semneDeEditor } from "@/lib/storefront/design/preview-protocol";
import type { DesignContext, StoreDesign } from "@/lib/storefront/design/types";
import { FEREASTRA_LIPIRE_MS, MAX_ISTORIC, anuleaza, istoricGol, noteaza, reface } from "./istoric";
import { adresaEditoruluiPentruPagina, adresaPrevizualizarii, iesireaEditorului, idPaginaProprie, notaPaginii, PAGINI_EDITOR, paginaCeruta, paginaSectiunii, sectiunilePaginii, type MagazinPentruPagini } from "./pagini";
import {
  ajutorPublicare, baraPaginii, deSalvat, mesajDupaSalvare, paginaModificata, reductorPagina, rezumatBloc, stareaPublicarii,
  type StarePagina, type StarePaginiiDeschise,
} from "./pagina-proprie";
import { contextDesign, rederiva } from "./derivare";
import { CHEI_CONTINUT, CHEI_RETRASE, felBloc, felContinut, nodulCheii } from "./noduri";

/*
 * Logica editorului unic (etapa 2, 25.10.2026), fara React: anuleaza/refa,
 * paginile si adresele previzualizarii, bara de anunt adusa inapoi, re-derivarea
 * de dupa o salvare de continut si harta nodurilor.
 */

const ctx = (pageContent: Record<string, unknown> = {}): DesignContext =>
  ({ primaryColor: "#07c527", pageContent, features: {} });
const salvat = (d: StoreDesign, c = ctx()) => parseStoreDesign(JSON.parse(JSON.stringify(d)), c);

// ── Istoricul ────────────────────────────────────────────────────────────────

test("anuleaza aduce starea de dinainte, refa o duce inapoi", () => {
  let ist = istoricGol<string>();
  ist = noteaza(ist, "a", { acum: 1000 });
  ist = noteaza(ist, "b", { acum: 5000 });
  const unu = anuleaza(ist, "c");
  assert.ok(unu);
  assert.equal(unu.stare, "b");
  const doi = anuleaza(unu.istoric, unu.stare);
  assert.ok(doi);
  assert.equal(doi.stare, "a");
  assert.equal(anuleaza(doi.istoric, doi.stare), null, "nimic mai vechi");
  const inapoi = reface(doi.istoric, doi.stare);
  assert.ok(inapoi);
  assert.equal(inapoi.stare, "b");
});

test("⚠ tastarea in acelasi camp e UN singur pas, nu cate unul pe litera", () => {
  let ist = istoricGol<string>();
  // Titlul „Hai” scris litera cu litera: trei stari de dinainte, aceeasi cheie.
  ist = noteaza(ist, "", { cheie: "setari:hero:titlu", acum: 1000 });
  ist = noteaza(ist, "H", { cheie: "setari:hero:titlu", acum: 1200 });
  ist = noteaza(ist, "Ha", { cheie: "setari:hero:titlu", acum: 1400 });
  assert.equal(ist.trecut.length, 1, "un singur pas");
  assert.equal(anuleaza(ist, "Hai")?.stare, "", "anuleaza scoate tot cuvantul");
});

test("lipirea se rupe dupa o pauza sau la alt camp", () => {
  let ist = istoricGol<string>();
  ist = noteaza(ist, "1", { cheie: "x", acum: 0 });
  ist = noteaza(ist, "2", { cheie: "x", acum: FEREASTRA_LIPIRE_MS + 10 });
  ist = noteaza(ist, "3", { cheie: "y", acum: FEREASTRA_LIPIRE_MS + 20 });
  assert.equal(ist.trecut.length, 3);
});

test("o modificare noua sterge ce se putea reface", () => {
  let ist = istoricGol<string>();
  ist = noteaza(ist, "a", { acum: 0 });
  const inapoi = anuleaza(ist, "b")!;
  const nou = noteaza(inapoi.istoric, "a", { acum: 10_000 });
  assert.equal(reface(nou, "z"), null);
});

test("istoricul are un plafon si uita cele mai vechi stari", () => {
  let ist = istoricGol<number>();
  for (let i = 0; i < MAX_ISTORIC + 15; i++) ist = noteaza(ist, i, { acum: i * 10_000 });
  assert.equal(ist.trecut.length, MAX_ISTORIC);
  assert.equal(ist.trecut[0], 15, "s-au uitat primele cincisprezece");
});

// ── Paginile ─────────────────────────────────────────────────────────────────

const magazin = (over: Partial<MagazinPentruPagini> = {}): MagazinPentruPagini =>
  ({ slug: "floraria", produsSlug: "buchet", unSingurProdus: false, ...over });

test("⚠⚠ fiecare adresa de previzualizare porneste modul editor", () => {
  /*
   * O adresa fara semnele editorului ar randa magazinul PUBLICAT si n-ar asculta
   * mesajele: alegeai un design si in dreapta nu se schimba nimic.
   */
  const d = buildClassicDesign(ctx());
  for (const { cheie } of PAGINI_EDITOR) {
    const adresa = adresaPrevizualizarii(cheie, d, magazin());
    const sp = Object.fromEntries(new URL(adresa, "https://x.ro").searchParams);
    assert.ok(esteEditorDeDesign(semneDeEditor(sp), true), `${cheie}: ${adresa}`);
    assert.equal(sp[EDITOR_PARAM], EDITOR_VALUE);
  }
});

test("paginile care nu exista ca pagini cad pe pagina principala, cu nota", () => {
  const d = buildClassicDesign(ctx());
  // Implicitul tuturor: cos in sertar, comanda in fereastra, produse acasa.
  for (const cheie of ["magazin", "cos", "comanda"] as const) {
    assert.match(adresaPrevizualizarii(cheie, d, magazin()), /^\/floraria\?/, cheie);
    assert.ok(notaPaginii(cheie, d, magazin()), `${cheie}: lipseste nota`);
  }
});

test("cand designul pune cosul pe pagina, previzualizarea merge pe pagina cosului", () => {
  const d = updateSection(buildClassicDesign(ctx()), "cart_drawer", { variant: "page_split" });
  assert.match(adresaPrevizualizarii("cos", d, magazin()), /^\/floraria\/cos\?/);
  assert.equal(notaPaginii("cos", d, magazin()), null);
});

test("pagina de produs: produsul ales, cu prefixul magazinului", () => {
  const d = buildClassicDesign(ctx());
  assert.match(adresaPrevizualizarii("produs", d, magazin({ prefixProdus: "p" })), /^\/floraria\/p\/buchet\?/);
  assert.match(adresaPrevizualizarii("produs", d, magazin({ produsSlug: null })), /^\/floraria\?/);
  assert.ok(notaPaginii("produs", d, magazin({ produsSlug: null })));
});

test("magazinul cu un singur produs: pagina principala ESTE pagina de produs", () => {
  const d = buildClassicDesign(ctx());
  const m = magazin({ unSingurProdus: true });
  assert.deepEqual(sectiunilePaginii(d, "acasa", m).map((s) => s.kind), ["product_page"]);
  assert.match(adresaPrevizualizarii("produs", d, m), /^\/floraria\?/);
});

test("⚠⚠ cu sabloane, previzualizarea paginii de produs IMPUNE sablonul editat (4b)", () => {
  const d = salvat(buildClassicDesign(ctx()));
  // Fara sabloane adresa ramane cea de dinainte: nicio schimbare pentru magazinele de azi.
  assert.doesNotMatch(adresaPrevizualizarii("produs", d, magazin()), /sablon=/);

  const r = adaugaSablon(d, "Tablouri")!;
  const m = magazin();
  const implicit = new URL(adresaPrevizualizarii("produs", r.design, m), "https://x.ro");
  assert.equal(implicit.searchParams.get("sablon"), r.design.product.page.id, "Implicit e impus si el: altfel produsul si-ar arata sablonul lui");
  const ales = new URL(adresaPrevizualizarii("produs", r.design, m, { sablon: r.id, slug: "tablou-mare" }), "https://x.ro");
  assert.equal(ales.searchParams.get("sablon"), r.id);
  assert.match(ales.pathname, /^\/floraria\/[a-z-]+\/tablou-mare$/, "produsul care foloseste sablonul, cand s-a gasit unul");
  assert.ok(esteEditorDeDesign(semneDeEditor(Object.fromEntries(ales.searchParams)), true));
  // Pe celelalte pagini si in magazinul cu un singur produs nu se impune nimic.
  assert.doesNotMatch(adresaPrevizualizarii("acasa", r.design, m), /sablon=/);
  assert.doesNotMatch(adresaPrevizualizarii("produs", r.design, magazin({ unSingurProdus: true })), /sablon=/);
});

test("⚠ arborele paginii de produs arata sablonul editat, iar clicul pe orice sablon duce pe pagina de produs", () => {
  const d = salvat(buildClassicDesign(ctx()));
  const r = adaugaSablon(d, "Tablouri")!;
  const m = magazin();
  assert.deepEqual(sectiunilePaginii(r.design, "produs", m, r.id).map((s) => s.id), [r.id]);
  assert.deepEqual(sectiunilePaginii(r.design, "produs", m).map((s) => s.id), [r.design.product.page.id]);
  assert.equal(paginaSectiunii(r.design, r.id, "acasa", m), "produs");
  assert.equal(paginaSectiunii(r.design, r.id, "acasa", magazin({ unSingurProdus: true })), null, "fara sabloane la un singur produs");
});

// ── Paginile proprii (etapa 5) ───────────────────────────────────────────────

const PAGINA = "11111111-2222-4333-8444-555555555555";
const cuPagini = (over: Partial<MagazinPentruPagini> = {}) =>
  magazin({ paginiProprii: [{ id: PAGINA, titlu: "Despre noi", slug: "despre-noi", publicata: true }], ...over });

test("⚠⚠ pagina ceruta in adresa: una fixa, una proprie A MAGAZINULUI, altfel Acasa", () => {
  const m = cuPagini();
  assert.equal(paginaCeruta("produs", m), "produs");
  assert.equal(paginaCeruta(`pagina:${PAGINA}`, m), `pagina:${PAGINA}`);
  assert.equal(paginaCeruta("pagina:alt-magazin", m), "acasa", "o pagina straina nu se deschide");
  assert.equal(paginaCeruta(`pagina:${PAGINA}`, magazin()), "acasa", "fara lista, nicio pagina proprie");
  assert.equal(paginaCeruta(["produs"], m), "acasa");
  assert.equal(idPaginaProprie(`pagina:${PAGINA}`), PAGINA);
  assert.equal(idPaginaProprie("acasa"), null);
});

test("⚠ pagina proprie: previzualizarea la adresa ei, in modul editor, fara sectiuni de design", () => {
  const d = buildClassicDesign(ctx());
  const m = cuPagini();
  const adresa = adresaPrevizualizarii(`pagina:${PAGINA}`, d, m);
  assert.match(adresa, /^\/floraria\/despre-noi\?/);
  assert.ok(esteEditorDeDesign(semneDeEditor(Object.fromEntries(new URL(adresa, "https://x.ro").searchParams)), true));
  assert.match(adresaPrevizualizarii("pagina:straina", d, m), /^\/floraria\?/);
  assert.deepEqual(sectiunilePaginii(d, `pagina:${PAGINA}`, m), []);
  assert.equal(notaPaginii(`pagina:${PAGINA}`, d, m), null);
  // Pe o ciorna, nota spune si DE UNDE se publica (03.12.2026: „O publici din setările ei” nu ajuta pe nimeni).
  assert.match(notaPaginii(`pagina:${PAGINA}`, d, cuPagini({ paginiProprii: [{ id: PAGINA, titlu: "x", slug: "x", publicata: false }] }))!, /e ciornă.*„Publică pagina”/);
});

test("⚠⚠ clicul pe continutul sau pe un bloc al paginii proprii duce pe pagina ei", () => {
  const d = buildClassicDesign(ctx());
  const m = cuPagini();
  const sectiune = cheiaPaginiiProprii(PAGINA);
  assert.equal(sectiune, `pagina:${PAGINA}`);
  assert.equal(paginaSectiunii(d, sectiune, "acasa", m), sectiune);
  // Un bloc vine ca `<sectiune>/<bloc>`; editorul il desparte inainte sa caute pagina.
  const { sectiune: s, bloc } = despartireId(idBloc(sectiune, "b_abc_1"));
  assert.equal(s, sectiune);
  assert.equal(bloc, "b_abc_1");
  assert.equal(paginaSectiunii(d, "pagina:straina", "acasa", m), null);
  // Antetul ramane pe pagina aleasa, si cand ea e o pagina proprie.
  assert.equal(paginaSectiunii(d, d.chrome.header.id, sectiune, m), sectiune);
});

test("starea paginii: „nesalvat” se judeca pe tot randul; salvarea trimite tot, cu versiunea", () => {
  const s: StarePagina = { titlu: "Despre", slug: "despre", publicata: true, blocks: [], css: "", seo: {} };
  assert.equal(paginaModificata(s, s), false);
  assert.equal(paginaModificata(s, { ...s }), false, "o copie identica nu e o modificare");
  assert.equal(paginaModificata(s, { ...s, titlu: "Despre noi" }), true);
  assert.equal(paginaModificata(s, { ...s, seo: { title: "x" } }), true);
  assert.deepEqual(deSalvat(s, "2026-10-25T10:00:00Z"), {
    title: "Despre", slug: "despre", blocks: [], page_css: "", seo: {}, is_published: true, versiune: "2026-10-25T10:00:00Z",
  });
});

// ── Pagina proprie deschisa in editor (5.3): starea ei, fara React ───────────

const dePeServer = (over: Partial<DateEditorPagina["pagina"]> = {}) => ({
  pagina: { id: PAGINA, titlu: "Despre", slug: "despre", publicata: true, blocks: [], css: "", seo: {}, versiune: "v1", ...over },
}) as unknown as DateEditorPagina;
const nimicDeschis: StarePaginiiDeschise = { deschisa: null, lipsa: null };
const deschide = () => reductorPagina(nimicDeschis, { tip: "incarcata", id: PAGINA, date: dePeServer() });
const scrie = (s: StarePaginiiDeschise, fn: (p: StarePagina) => StarePagina, cheie: string | null, acum: number) =>
  reductorPagina(s, { tip: "aplica", fn, cheie, acum });
const deSalvatPeEcran = (s: StarePaginiiDeschise) => paginaModificata(s.deschisa!.salvata, s.deschisa!.curenta);

test("pagina deschisa porneste salvata, cu versiunea citita de la server", () => {
  const s = deschide();
  assert.equal(s.deschisa?.id, PAGINA);
  assert.equal(s.deschisa?.versiune, "v1");
  assert.equal(s.deschisa?.curenta.titlu, "Despre");
  assert.equal(deSalvatPeEcran(s), false);
  assert.equal(s.deschisa?.istoric.trecut.length, 0);
});

test("o modificare care nu schimba nimic nu intra in istoric", () => {
  const s = deschide();
  assert.equal(scrie(s, (p) => p, "titlu", 1000), s, "aceeasi stare, nu una noua");
});

test("⚠⚠ tastarea in titlu e un singur pas: Anuleaza intoarce pagina salvata, Refa o readuce", () => {
  let s = deschide();
  s = scrie(s, (p) => ({ ...p, titlu: "D" }), "titlu", 1000);
  s = scrie(s, (p) => ({ ...p, titlu: "De" }), "titlu", 1200);
  s = scrie(s, (p) => ({ ...p, titlu: "Des" }), "titlu", 1400);
  assert.equal(s.deschisa?.istoric.trecut.length, 1);
  assert.equal(deSalvatPeEcran(s), true);
  const inapoi = reductorPagina(s, { tip: "anuleaza" });
  assert.equal(inapoi.deschisa?.curenta.titlu, "Despre");
  assert.equal(deSalvatPeEcran(inapoi), false, "inapoi la ce e in baza: nimic de salvat");
  assert.equal(reductorPagina(inapoi, { tip: "reface" }).deschisa?.curenta.titlu, "Des");
  const neatinsa = deschide();
  assert.equal(reductorPagina(neatinsa, { tip: "anuleaza" }), neatinsa, "fara istoric, Anuleaza nu face nimic");
});

test("⚠⚠ salvarea: ce a plecat devine „salvat”, iar ce s-a scris cat era pe drum ramane de salvat", () => {
  let s = deschide();
  s = scrie(s, (p) => ({ ...p, titlu: "Despre noi" }), "titlu", 1000);
  const trimisa = s.deschisa!.curenta;
  s = scrie(s, (p) => ({ ...p, css: ".x{}" }), "css", 1500);
  s = reductorPagina(s, { tip: "salvata", id: PAGINA, trimisa, slug: "despre", versiune: "v2" });
  assert.equal(s.deschisa?.versiune, "v2", "urmatoarea salvare pleaca cu versiunea noua, altfel garda o respinge");
  assert.equal(s.deschisa?.salvata.titlu, "Despre noi");
  assert.equal(s.deschisa?.curenta.css, ".x{}", "scrisul de pe drum nu se pierde");
  assert.equal(deSalvatPeEcran(s), true, "si nu se socoteste salvat");
  assert.equal(s.deschisa?.istoric.trecut.length, 2, "istoricul ramane dupa salvare");
});

test("⚠ adresa curatata de server ajunge si pe ecran, daca omul n-a schimbat-o intre timp", () => {
  const s = scrie(deschide(), (p) => ({ ...p, slug: "Despre Noi" }), "slug", 1000);
  const trimisa = s.deschisa!.curenta;
  const salvata = reductorPagina(s, { tip: "salvata", id: PAGINA, trimisa, slug: "despre-noi", versiune: "v2" });
  assert.equal(salvata.deschisa?.salvata.slug, "despre-noi");
  assert.equal(salvata.deschisa?.curenta.slug, "despre-noi");
  assert.equal(deSalvatPeEcran(salvata), false);
  // A scris alta adresa cat era salvarea pe drum: ramane a lui, de salvat.
  const rescrisa = scrie(s, (p) => ({ ...p, slug: "contact" }), "slug", 5000);
  const dupa = reductorPagina(rescrisa, { tip: "salvata", id: PAGINA, trimisa, slug: "despre-noi", versiune: "v2" });
  assert.equal(dupa.deschisa?.curenta.slug, "contact");
  assert.equal(deSalvatPeEcran(dupa), true);
});

test("⚠⚠ pagina lasata se uita: la intoarcere se citeste din nou, fara modificarile renuntate", () => {
  const s = scrie(deschide(), (p) => ({ ...p, titlu: "Renuntat" }), "titlu", 1000);
  const inchisa = reductorPagina(s, { tip: "inchisa" });
  assert.deepEqual(inchisa, nimicDeschis);
  assert.equal(reductorPagina(inchisa, { tip: "inchisa" }), inchisa, "nimic deschis: aceeasi stare");
  const lipsa = reductorPagina(s, { tip: "lipsa", id: PAGINA });
  assert.deepEqual(lipsa, { deschisa: null, lipsa: PAGINA });
  assert.deepEqual(reductorPagina(lipsa, { tip: "inchisa" }), nimicDeschis, "si o pagina lipsa se cauta din nou");
  // Raspunsul salvarii altei pagini nu atinge pagina deschisa.
  const deschisa = deschide();
  const straina = reductorPagina(deschisa, { tip: "salvata", id: "alta", trimisa: deschisa.deschisa!.curenta, slug: "x", versiune: "v9" });
  assert.equal(straina, deschisa);
});

// ── Publicarea paginii proprii (03.12.2026) ──────────────────────────────────
/*
 * Raportat de un comerciant: a salvat o pagina de sase ori, a apasat „Publică” din bara de sus (care i-a
 * publicat designul) si pagina a ramas ciorna. Ecranul spunea „Totul e publicat”, „Pagina e salvată.” si
 * „Salvarea o duce direct în magazin”, iar publicarea era un comutator palid, sub titlul „Publicată”.
 */

const ciornaDePeServer = () => reductorPagina(nimicDeschis, { tip: "incarcata", id: PAGINA, date: dePeServer({ publicata: false }) });
const bara = (s: StarePaginiiDeschise) => baraPaginii(s.deschisa!.salvata, s.deschisa!.curenta);

test("⚠⚠ bara paginii spune unde e pagina fata de MAGAZIN, nu doar daca s-a salvat", () => {
  // Ciorna: salvarea NU o duce la clienti, deci bara n-are voie sa spuna „salvată” si atat.
  let s = ciornaDePeServer();
  assert.equal(stareaPublicarii(s.deschisa!.salvata, s.deschisa!.curenta), "ciorna");
  assert.deepEqual(bara(s), {
    text: "Ciornă: clienții nu o văd până nu apeși „Publică pagina”.",
    atentie: true,
    salveaza: { eticheta: "Salvează ciorna", activ: false },
    publica: true,
  });
  s = scrie(s, (p) => ({ ...p, titlu: "Despre noi" }), "titlu", 1000);
  assert.deepEqual(bara(s), {
    text: "Ciornă cu modificări nesalvate: clienții nu o văd până nu apeși „Publică pagina”.",
    atentie: true,
    salveaza: { eticheta: "Salvează ciorna", activ: true },
    publica: true,
  });
  // Comutatorul pornit, inca nesalvat: un singur buton, cel care publica.
  s = reductorPagina(s, { tip: "publicare", valoare: true });
  assert.equal(stareaPublicarii(s.deschisa!.salvata, s.deschisa!.curenta), "se-publica");
  assert.deepEqual(bara(s), { text: "Pagina se publică la salvare: clienții o vor vedea.", atentie: true, salveaza: null, publica: true });
  // Publicata si salvata: linistit, fara „Publică pagina”.
  const p = deschide();
  assert.deepEqual(bara(p), { text: "Pagina e publicată și salvată.", atentie: false, salveaza: { eticheta: "Salvează pagina", activ: false }, publica: false });
  const pm = scrie(p, (x) => ({ ...x, titlu: "Alt titlu" }), "titlu", 1000);
  assert.deepEqual(bara(pm), {
    text: "Pagina are modificări nesalvate. Salvarea le duce direct în magazin.",
    atentie: true,
    salveaza: { eticheta: "Salvează pagina", activ: true },
    publica: false,
  });
  // Comutatorul oprit pe o pagina publicata: bara spune ca salvarea o ascunde.
  const stinsa = reductorPagina(p, { tip: "publicare", valoare: false });
  assert.equal(stareaPublicarii(stinsa.deschisa!.salvata, stinsa.deschisa!.curenta), "devine-ciorna");
  assert.deepEqual(bara(stinsa), {
    text: "La salvare pagina trece pe ciornă: clienții nu o vor mai vedea.",
    atentie: true,
    salveaza: { eticheta: "Salvează ca ciornă", activ: true },
    publica: false,
  });
});

test("textele despre publicare: comutatorul isi spune pozitia in cuvinte, iar mesajul de dupa salvare spune ce vad clientii", () => {
  assert.match(ajutorPublicare("ciorna"), /^Oprit: pagina e ciornă/);
  assert.match(ajutorPublicare("publicata"), /^Pornit: pagina e publicată/);
  assert.match(ajutorPublicare("se-publica"), /„Publică pagina”/);
  assert.match(ajutorPublicare("devine-ciorna"), /ciornă la salvare/);
  const ciorna: StarePagina = { titlu: "x", slug: "x", publicata: false, blocks: [], css: "", seo: {} };
  const publicata: StarePagina = { ...ciorna, publicata: true };
  assert.equal(mesajDupaSalvare(false, publicata), "Pagina a fost publicată: clienții o pot vedea.");
  assert.equal(mesajDupaSalvare(true, publicata), "Pagina a fost salvată.");
  assert.equal(mesajDupaSalvare(true, ciorna), "Pagina a trecut pe ciornă: clienții nu o mai văd.");
  // ⚠ Pe o ciorna, „Pagina a fost salvată.” se citea ca „a ajuns la clienti”.
  assert.equal(mesajDupaSalvare(false, ciorna), "Ciorna a fost salvată. Clienții nu o văd până o publici.");
});

test("⚠⚠ publicarea nu e un pas de Anuleaza / Refa: un pas inapoi nu scoate pagina din magazin", () => {
  // Scrie un titlu pe ciorna, apoi publica (cum face „Publică pagina”: comutatorul, apoi salvarea).
  let s = scrie(ciornaDePeServer(), (p) => ({ ...p, titlu: "Despre noi" }), "titlu", 1000);
  const inainte = s.deschisa!.istoric;
  s = reductorPagina(s, { tip: "publicare", valoare: true });
  assert.equal(s.deschisa!.curenta.publicata, true);
  assert.equal(s.deschisa!.istoric, inainte, "comutatorul nu lasa niciun pas in istoric");
  const trimisa = s.deschisa!.curenta;
  s = reductorPagina(s, { tip: "salvata", id: PAGINA, trimisa, slug: "despre", versiune: "v2" });
  assert.equal(deSalvatPeEcran(s), false);
  assert.equal(stareaPublicarii(s.deschisa!.salvata, s.deschisa!.curenta), "publicata");
  // Anuleaza desface titlul scris INAINTE de publicare. Starea din istoric are `publicata: false`:
  // adusa intreaga, urmatoarea „Salvează pagina” ar fi scos pagina din magazin fara ca omul s-o ceara.
  const inapoi = reductorPagina(s, { tip: "anuleaza" });
  assert.equal(inapoi.deschisa!.curenta.titlu, "Despre");
  assert.equal(inapoi.deschisa!.curenta.publicata, true, "pagina ramane publicata");
  assert.equal(stareaPublicarii(inapoi.deschisa!.salvata, inapoi.deschisa!.curenta), "publicata");
  const refacut = reductorPagina(inapoi, { tip: "reface" });
  assert.equal(refacut.deschisa!.curenta.titlu, "Despre noi");
  assert.equal(refacut.deschisa!.curenta.publicata, true);
  // Si invers: trecuta pe ciorna din comutator, un pas inapoi peste alt camp nu o publica la loc.
  let c = scrie(deschide(), (p) => ({ ...p, css: ".x{}" }), "css", 1000);
  c = reductorPagina(c, { tip: "publicare", valoare: false });
  assert.equal(reductorPagina(c, { tip: "anuleaza" }).deschisa!.curenta.publicata, false);
  // Acelasi comutator apasat pe pozitia in care e deja nu schimba nimic.
  assert.equal(reductorPagina(c, { tip: "publicare", valoare: false }), c);
  // Refa, la fel: pasul anulat a fost tinut minte cu publicarea de ATUNCI. Comutatorul oprit intre timp
  // ramane oprit cand pasul se reface, altfel Refa ar fi publicat pagina la loc pe tacute.
  let r = scrie(deschide(), (p) => ({ ...p, css: ".x{}" }), "css", 1000);
  r = reductorPagina(r, { tip: "anuleaza" });
  r = reductorPagina(r, { tip: "publicare", valoare: false });
  r = reductorPagina(r, { tip: "reface" });
  assert.equal(r.deschisa!.curenta.css, ".x{}", "pasul s-a refacut");
  assert.equal(r.deschisa!.curenta.publicata, false, "iar publicarea a ramas cea de pe ecran");
});

test("randul unui bloc in arbore se recunoaste dupa textul lui", () => {
  assert.equal(rezumatBloc({ ...createBlock("heading"), text: "Despre noi" } as Block), "Despre noi");
  assert.equal(rezumatBloc({ ...createBlock("text"), html: "<p>Livram&nbsp;in <strong>toata</strong>\n tara</p>" } as Block), "Livram in toata tara");
  const lung = rezumatBloc({ ...createBlock("heading"), text: "x".repeat(60) } as Block);
  assert.equal(lung?.length, 40);
  assert.ok(lung?.endsWith("…"));
  assert.equal(rezumatBloc({ ...createBlock("image"), alt: "", caption: "Atelierul" } as Block), "Atelierul");
  assert.equal(rezumatBloc({ ...createBlock("button"), label: "   " } as Block), null);
  assert.equal(rezumatBloc(createBlock("spacer")), null);
});

test("fiecare pagina isi arata sectiunile ei", () => {
  const d = buildClassicDesign(ctx());
  const m = magazin();
  assert.equal(sectiunilePaginii(d, "acasa", m), d.home);
  assert.deepEqual(sectiunilePaginii(d, "produs", m).map((s) => s.kind), ["product_page"]);
  assert.deepEqual(sectiunilePaginii(d, "magazin", m).map((s) => s.kind), ["shop_page"]);
  assert.deepEqual(sectiunilePaginii(d, "cos", m).map((s) => s.kind), ["cart_drawer"]);
  assert.deepEqual(sectiunilePaginii(d, "comanda", m).map((s) => s.kind), ["checkout"]);
});

// ── Clicul din previzualizare (etapa 3) ─────────────────────────────────────

test("⚠⚠ clicul pe o sectiune de pe alta pagina muta editorul pe pagina ei", () => {
  /*
   * Pe „Coșul”, cu cos in sertar, previzualizarea arata prima pagina. Clicul pe
   * banner nu gasea niciun nod pe pagina cosului si nu facea nimic.
   */
  const d = buildClassicDesign(ctx());
  const m = magazin();
  assert.equal(paginaSectiunii(d, "hero", "cos", m), "acasa");
  assert.equal(paginaSectiunii(d, "catalog", "comanda", m), "acasa");
  assert.equal(paginaSectiunii(d, d.product.page.id, "acasa", m), "produs");
});

test("antetul si subsolul raman pe pagina aleasa: sunt pe toate", () => {
  const d = buildClassicDesign(ctx());
  for (const { cheie } of PAGINI_EDITOR) {
    assert.equal(paginaSectiunii(d, d.chrome.header.id, cheie, magazin()), cheie);
    assert.equal(paginaSectiunii(d, d.chrome.footer.id, cheie, magazin()), cheie);
  }
});

test("pagina aleasa are intaietate, iar o sectiune de nicaieri nu muta nimic", () => {
  const d = buildClassicDesign(ctx());
  // Magazinul cu un singur produs are pagina de produs si pe „Pagina principală”.
  const m = magazin({ unSingurProdus: true });
  assert.equal(paginaSectiunii(d, d.product.page.id, "acasa", m), "acasa");
  assert.equal(paginaSectiunii(d, d.product.page.id, "produs", m), "produs");
  assert.equal(paginaSectiunii(d, "nu_exista", "acasa", magazin()), null);
});

// ── Bara de anunt ────────────────────────────────────────────────────────────

test("⚠⚠ ochiul aduce bara de anunt cand designul n-o are deloc, si ea ramane dupa citire", () => {
  // Stearsa din lista: `null` + id in `sterse`. Comutatorul vechi n-o mai aduce.
  const c = ctx({ announcement_bar: { enabled: true } });
  const fara = removeSection(salvat(buildClassicDesign(c), c), ID_BARA_ANUNT);
  assert.equal(salvat(fara, c).chrome.announcement, null, "pornim fara bara");
  const cu = comutaBaraDeAnunt(fara);
  const citit = salvat(cu, c);
  assert.ok(citit.chrome.announcement, "bara exista dupa citire");
  assert.equal(citit.chrome.announcement.enabled, true);
  assert.ok(!(citit.sterse ?? []).includes(ID_BARA_ANUNT), "nu mai e in lista celor sterse");
});

test("cand bara exista, ochiul doar o stinge si o aprinde", () => {
  const c = ctx({ announcement_bar: { enabled: true } });
  const d = salvat(buildClassicDesign(c), c);
  assert.equal(d.chrome.announcement?.enabled, true, "pornim cu bara aprinsa");
  const stinsa = comutaBaraDeAnunt(d);
  assert.equal(salvat(stinsa, c).chrome.announcement?.enabled, false);
  assert.equal(salvat(comutaBaraDeAnunt(stinsa), c).chrome.announcement?.enabled, true);
});

// ── Re-derivarea ─────────────────────────────────────────────────────────────

test("⚠⚠ dupa o salvare de continut, randul nou apare in ciorna din ecran", () => {
  const d = salvat(buildClassicDesign(ctx()));
  const rand = { id: "rand-nou", title: "Noutati", enabled: true, mode: "selected", layout: "grid", productIds: [] };
  const dupa = rederiva(d, ctx({ product_sections: [rand] }));
  const i = dupa.home.findIndex((s) => s.id === "rand-nou");
  assert.ok(i >= 0, "randul nou e in lista");
  assert.ok(i < dupa.home.findIndex((s) => s.kind === "product_grid"), "inaintea catalogului");
});

test("⚠⚠ re-derivarea pastreaza alegerile omului: ochiul, varianta, stergerea", () => {
  const c = ctx({ reviews_section: { enabled: true, items: [] } });
  let d = salvat(buildClassicDesign(c), c);
  assert.equal(d.home.find((s) => s.id === "reviews")?.enabled, true, "pornim cu recenziile aprinse");
  d = toggleSection(d, "reviews"); // ochiul stinge recenziile
  d = updateSection(d, "hero", { variant: "overlay" }); // varianta aleasa din galerie
  d = removeSection(d, "usp"); // banda de incredere stearsa anume
  // Continutul se schimba: un banner nou ar deriva hero-ul „banners”.
  const dupa = rederiva(d, ctx({ reviews_section: { enabled: true, items: [] }, hero_banners: ["https://x.ro/b.jpg"] }));
  assert.equal(dupa.home.find((s) => s.id === "reviews")?.enabled, false, "ochiul ramane stins");
  assert.equal(dupa.home.find((s) => s.kind === "hero")?.variant, "overlay", "varianta aleasa ramane");
  assert.equal(dupa.home.some((s) => s.id === "usp"), false, "stergerea ramane");
});

test("re-derivarea fara schimbare de continut nu schimba nimic", () => {
  const d = salvat(buildClassicDesign(ctx()));
  assert.deepEqual(rederiva(d, ctx()), d);
});

test("contextul se construieste ca pe server", () => {
  assert.deepEqual(
    contextDesign({ primaryColor: null, pageContent: {}, features: null, coverUrl: null, tagline: "x" }),
    { primaryColor: "#07c527", pageContent: {}, features: {}, coverUrl: null, tagline: "x" },
  );
});

// ── Harta nodurilor ──────────────────────────────────────────────────────────

const RAD = process.cwd();
const sursa = (f: string) => readFileSync(path.join(RAD, f), "utf8").replace(/\r\n/g, "\n");

test("⚠⚠ nicio cheie a editorului vechi nu se pierde la mutare", () => {
  /*
   * `ContinutPagina` e forma pe care o edita editorul vechi, mutata neschimbata.
   * Fiecare cheie are fie un nod care o scrie, fie un motiv scris pentru care nu
   * mai are control. Una fara niciuna ar fi o setare care a disparut tacut.
   */
  const text = sursa("src/lib/editor-magazin/continut.ts");
  const corp = text.slice(text.indexOf("export interface ContinutPagina {"), text.indexOf("\n}\n", text.indexOf("export interface ContinutPagina {")));
  const chei = [...corp.matchAll(/^\s{2}(\w+)\?:/gm)].map((m) => m[1]);
  assert.ok(chei.length >= 40, `doar ${chei.length} chei gasite in ContinutPagina`);
  for (const cheie of chei) {
    assert.ok(nodulCheii(cheie) || CHEI_RETRASE[cheie], `„${cheie}” nu mai are niciun control si niciun motiv`);
  }
});

test("⚠ cheile retrase nu le mai scrie niciun nod, iar o cheie are un singur nod", () => {
  const vazute = new Map<string, string>();
  for (const [nod, chei] of Object.entries(CHEI_CONTINUT)) {
    for (const cheie of chei) {
      assert.ok(!CHEI_RETRASE[cheie], `${nod} scrie cheia retrasa „${cheie}”`);
      assert.ok(!vazute.has(cheie), `„${cheie}” e si a lui ${vazute.get(cheie)}, si a lui ${nod}`);
      vazute.set(cheie, nod);
    }
  }
});

test("fiecare sectiune a designului are un nod de continut", () => {
  const d = buildClassicDesign(ctx({ product_sections: [{ id: "r1", enabled: true }] }));
  const toate = [d.chrome.announcement!, d.chrome.header, ...d.home, d.chrome.footer,
    d.product.page, d.shop.page, d.commerce.productCard, d.commerce.cartDrawer, d.commerce.checkout];
  for (const s of toate) assert.ok(felContinut(s), `${s.kind} (${s.id}) n-are nod`);
  assert.equal(felContinut(d.home.find((s) => s.id === "featured")!), "recomandate");
  assert.equal(felContinut(d.home.find((s) => s.id === "r1")!), "rand");
});

test("⚠ blocurile cu continut au fiecare nodul lor, cu cheile lor; restul n-au nod", () => {
  // O salvare din „Beneficiile” nu are voie sa ia cu ea ce s-a scris intre timp
  // in „Întrebările frecvente”: de aceea un nod pe bloc, nu unul pe pagina.
  // ⚠ `dovada` are nod din etapa 12: comerciantul alege ce numara contorul („Acum” sau ultimele 24 de ore).
  const cuNod = { beneficii: "benefits_section", cum_functioneaza: "how_it_works_section", intrebari: "faq_section", livrare: "delivery_estimate", detalii: "delivery_estimate", cumparare: "button_effect", dovada: "social_proof_window" };
  for (const [tip, cheie] of Object.entries(cuNod)) {
    const nod = felBloc(tip);
    assert.ok(nod, tip);
    assert.deepEqual(CHEI_CONTINUT[nod], [cheie], tip);
  }
  // ⚠ La Detaliat estimarea e un rand din caseta „Detalii produs”: comutatorul ei sta in panoul casetei,
  // altfel n-avea de unde porni (gasit la ghidurile din 28.10). Acelasi comutator ca la blocul de la Clasic.
  const bloc = sursa("src/components/editor-magazin/continut/ContinutBloc.tsx");
  assert.match(bloc, /case "livrare":\s*return <div className="space-y-4"><EstimareaLivrarii continut=\{continut\} \/><\/div>;/);
  assert.match(bloc, /case "detalii":\s*return \([\s\S]{0,300}?<EstimareaLivrarii continut=\{continut\} \/>/);
  for (const tip of ["titlu", "pret", "variante", "incredere", "insigna", "oferte", "descriere"]) {
    assert.equal(felBloc(tip), null, tip);
  }
  // Comutatoarele de vizibilitate dublate de ochiul blocului au iesit din editor.
  for (const cheie of ["trust_badges_enabled", "show_social_proof", "show_quality_badge", "trust_badges"]) {
    assert.ok(CHEI_RETRASE[cheie], cheie);
  }
});

// ── Ce scrie fiecare nod ─────────────────────────────────────────────────────

const DOSAR_COMPONENTE = "src/components/editor-magazin";
const componente = (): string[] =>
  (readdirSync(path.join(RAD, DOSAR_COMPONENTE), { recursive: true, withFileTypes: false }) as string[])
    .map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(DOSAR_COMPONENTE, f));
const faraComentarii = (f: string) => sursa(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("⚠⚠ editorul unic nu cheama `elibereazaComutatoare` (stearsa in etapa 6)", () => {
  /*
   * Decizia 3 din PLAN.md. Actiunea scoate semnul ochiului de pe sectiunile ale
   * caror chei s-au salvat. In doua ecrane impaca doua controale; aici ar fi
   * reaprins, la salvarea unui text, o sectiune stinsa anume din ochi.
   */
  assert.ok(componente().length >= 10, "nu gasesc componentele editorului");
  for (const f of componente()) assert.doesNotMatch(faraComentarii(f), /elibereazaComutatoare/, f);
});

test("⚠⚠ fiecare nod scrie doar cheile lui, si niciuna retrasa", () => {
  /*
   * Fiecare nod isi salveaza cheile atinse. O cheie scrisa prin alt nod ar pleca
   * in baza la salvarea lui, nu a celui pe care il vede omul; o cheie retrasa ar
   * readuce un al doilea control pentru ce comanda ochiul.
   */
  let verificate = 0;
  // Motorul de continut nu e un nod: dupa o salvare isi aliniaza copia din ecran
  // cu ce a ajuns in baza (`setPcBrut`), fara sa noteze chei.
  for (const f of componente().filter((x) => !x.endsWith("useContinutMagazin.ts"))) {
    const text = faraComentarii(f);
    const noduri = new Set<string>();
    for (const m of text.matchAll(/seteaza(?:SiSalveaza)?\((?:"(\w+)"|(NOD_STIL))/g)) noduri.add(m[1] ?? "stil");
    const chei = [...text.matchAll(/\.\.\.p, (\w+):/g)].map((m) => m[1]);
    if (chei.length === 0) continue;
    const permise = new Set([...noduri].flatMap((n) => CHEI_CONTINUT[n as keyof typeof CHEI_CONTINUT] ?? []));
    for (const cheie of chei) {
      assert.ok(!CHEI_RETRASE[cheie], `${f} scrie cheia retrasa „${cheie}”`);
      assert.ok(permise.has(cheie), `${f} scrie „${cheie}”, care nu e a niciunui nod din fisier (${[...noduri].join(", ")})`);
      verificate += 1;
    }
  }
  assert.ok(verificate >= 30, `doar ${verificate} scrieri gasite; s-a schimbat forma lor?`);
});

// ── Pagina proprie in editor (5.3), pe sursa ─────────────────────────────────

const EDITOR = "src/components/editor-magazin/EditorMagazin.tsx";
const HOOK_PAGINA = "src/components/editor-magazin/usePaginaProprie.ts";

test("⚠⚠ datele unei pagini proprii se dau doar proprietarului ei", () => {
  /*
   * `datePaginaInEditor` e o actiune de server: oricine o poate chema cu orice id. Pagina iese
   * doar daca magazinul ei e al celui logat; altfel `null`, ca pentru o pagina lipsa.
   */
  const actiune = faraComentarii("src/lib/actions/editor-pagini.actions.ts");
  assert.match(actiune, /^"use server";/);
  assert.match(actiune, /\/\^\[0-9a-zA-Z-\]\{1,64\}\$\/\.test\(pageId\)\) return null;/);
  assert.match(actiune, /if \(!user\) return null;\s*return dateEditorPagina\(supabase, pageId, user\.id\);/);
  const date = faraComentarii("src/lib/pages/date-editor-pagina.ts");
  assert.match(date, /^import "server-only";/);
  assert.match(date, /magazinulMeuSauNimic\(supabase, userId, page\.business_id, citire\(EDITEAZA_VITRINA\), COLOANE_MAGAZIN\);\s*if \(!business\) return null;/);
});

test("⚠⚠ editorul deschide din adresa doar paginile proprii ale magazinului", () => {
  const s = faraComentarii("src/app/(dashboard)/dashboard/editor/page.tsx");
  assert.match(s, /\.from\("custom_pages"\)\.select\("id, title, slug, is_published"\)\s*\.eq\("business_id", magazin\.id\)/);
  assert.match(s, /paginaInitiala=\{paginaDinAdresa\(paginaCeruta, \{ paginiProprii \}\)\}/);
});

test("⚠⚠ munca nesalvata pe pagina nu se pierde fara intrebare", () => {
  const s = faraComentarii(EDITOR);
  // Pagina se schimba intr-un singur loc, care uita si pagina proprie de pe ecran.
  assert.equal(s.match(/\bsetPagina\(/g)?.length, 1, "pagina se schimba doar prin `schimbaPagina`");
  assert.match(s, /const schimbaPagina = useCallback\(\(p: CheiePagina\) => \{\s*setPagina\(p\);[\s\S]*?inchidePagina\(\);\s*\}, \[inchidePagina\]\);/);
  // Bara, arborele si clicul din previzualizare intreaba intai, daca pagina are modificari.
  assert.match(s, /const cerePagina = useCallback\(\(p: CheiePagina\) => \{\s*if \(p === pagina\) return;\s*if \(paginaDeschisa\.modificata\) \{\s*setSchimbareCeruta\(p\);\s*return;\s*\}\s*schimbaPagina\(p\);/);
  assert.match(s, /onPagina=\{cerePagina\}/);
  assert.match(s, /onDeschidePagina=\{\(id\) => cerePagina\(cheiaPaginiiProprii\(id\)\)\}/);
  assert.match(s, /if \(unde !== pagina\) \{\s*if \(paginaDeschisa\.modificata\) \{\s*setSchimbareCeruta\(unde\);\s*return;\s*\}\s*schimbaPagina\(unde\);/);
  // „Salvează și treci” trece doar dupa o salvare reusita.
  assert.match(s, /if \(!\(await salveazaPagina\(\)\)\) return;\s*setSchimbareCeruta\(null\);\s*if \(p\) schimbaPagina\(p\);/);
  // „Ieși” intreaba si pentru pagina (si cat se urca o imagine, etapa 6); inchiderea ferestrei, prin hook.
  // Si setarile scrise si nesalvate din fila „Setări” (etapa 8).
  assert.match(s, /continutNesalvat=\{continut\.incarc \|\| paginaDeschisa\.modificata \|\| setari\.nesalvate\.length > 0\}/);
  assert.match(faraComentarii(HOOK_PAGINA), /if \(!modificata\) return;\s*const handler = \(e: BeforeUnloadEvent\) => e\.preventDefault\(\);\s*window\.addEventListener\("beforeunload", handler\);/);
});

test("⚠⚠ salvarea paginii pleaca cu versiunea si nu socoteste salvat ce n-a ajuns in baza", () => {
  const s = faraComentarii(HOOK_PAGINA);
  assert.match(s, /res = await updatePage\(d\.id, deSalvat\(trimisa, d\.versiune\)\);/);
  // Fara raspuns sau cu eroare: nimic nu se marcheaza salvat.
  assert.match(s, /\} catch \{\s*setSalvez\(false\);\s*toast\.error\([^;]*\);\s*return null;\s*\}/);
  assert.match(s, /if \("error" in res\) \{\s*toast\.error\([^;]*\);\s*return null;\s*\}\s*despacha\(\{ tip: "salvata", id: d\.id, trimisa, slug: res\.slug, versiune: res\.versiune \}\);/);
  assert.equal(s.match(/tip: "salvata"/g)?.length, 1);
});

// Publicarea paginii proprii (03.12.2026), pe sursa; regulile fara React sunt mai sus, langa reductor.

test("⚠⚠ „Publică pagina” trece comutatorul inainte de salvare, iar ce pleaca are publicarea ceruta", () => {
  const s = faraComentarii(HOOK_PAGINA);
  assert.match(s, /const salveaza = useCallback\(async \(cu\?: \{ publicata: boolean \}\): Promise<StarePagina \| null> => \{\s*const d = acum\.current;\s*if \(!d\) return null;\s*if \(cu\) despacha\(\{ tip: "publicare", valoare: cu\.publicata \}\);\s*const trimisa = cu && cu\.publicata !== d\.curenta\.publicata \? \{ \.\.\.d\.curenta, publicata: cu\.publicata \} : d\.curenta;/);
  // Mesajul de dupa salvare se judeca pe ce era in baza INAINTE, nu pe ecran.
  assert.match(s, /toast\.success\(mesajDupaSalvare\(d\.salvata\.publicata, trimisa\)\);/);
  assert.doesNotMatch(s, /toast\.success\("Pagina a fost salvată\."\)/, "acelasi mesaj si pe o ciorna");
  // Comutatorul din setari nu trece prin `aplica`, deci nu intra in istoric.
  assert.match(s, /const schimbaPublicarea = useCallback\(\(valoare: boolean\) => despacha\(\{ tip: "publicare", valoare \}\), \[\]\);/);
  const panou = faraComentarii("src/components/editor-magazin/PanouriPagina.tsx");
  assert.match(panou, /titlu="Publicare"\s*ajutor=\{ajutorPublicare\([^)]*\)\)\}\s*pornit=\{stare\.publicata\}\s*onSchimba=\{pagina\.schimbaPublicarea\}/);
  assert.doesNotMatch(panou, /publicata: v/, "publicarea schimbata prin `aplica` ar fi un pas de Anuleaza");
  assert.doesNotMatch(panou, /titlu="Publicată"/, "titlul se citea ca starea paginii");
});

test("⚠⚠ bara de jos a paginii are „Publică pagina” cat pagina e ciorna, iar cea de sus nu mai spune „Totul e publicat”", () => {
  const panou = faraComentarii("src/components/editor-magazin/PanouriPagina.tsx");
  assert.match(panou, /\{bara\.publica && \(\s*<Button size="sm"[^>]*disabled=\{salvez\} onClick=\{onPublica\}>[\s\S]{0,200}?Publică pagina/);
  assert.match(panou, /disabled=\{!bara\.salveaza\.activ \|\| salvez\} onClick=\{onSalveaza\}>/);
  const e = faraComentarii(EDITOR);
  assert.match(e, /<BaraPaginiiProprii bara=\{paginaDeschisa\.bara\} salvez=\{paginaDeschisa\.salvez\}\s*onSalveaza=\{\(\) => void salveazaPagina\(\)\} onPublica=\{\(\) => void salveazaPagina\(\{ publicata: true \}\)\} \/>/);
  // Bara de sus afla de ciorna numai cand e ciorna IN BAZA si omul are voie la pagini.
  assert.match(e, /paginaCiorna=\{idPagina && poatePagini && paginaDeschisa\.publicataInMagazin === false\s*\? \{ publica: \(\) => void salveazaPagina\(\{ publicata: true \}\), inCurs: paginaDeschisa\.salvez \}\s*: null\}/);
  // Dupa o publicare (sau o trecere pe ciorna) previzualizarea se reincarca: banda „ciornă” vine cu pagina.
  assert.match(e, /if \(eraPublicata !== null && eraPublicata !== salvata\.publicata\) reincarca\(\);/);
  const b = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  assert.match(b, /\{paginaCiorna && designLinistit\s*\? <p className="[^"]*">Pagina e ciornă<\/p>/);
  // „Publică” din dreapta publica pagina numai cand designul n-are ce publica (sau omul n-are voie la design).
  assert.match(b, /const publicaPagina = paginaCiorna && \(ciorna\.doarCitire \|\| !ciorna\.areModificari\) \? paginaCiorna : null;/);
  assert.match(b, /\{publicaPagina \? \(\s*<button type="button" onClick=\{publicaPagina\.publica\} disabled=\{publicaPagina\.inCurs \|\| ciorna\.blocata \|\| seIncarca\}/);
  assert.match(b, /Publică<span className="hidden sm:inline"> pagina<\/span>/);
});

test("textele care trimit la publicare spun de unde se face", () => {
  const nou = faraComentarii("src/components/pages/PaginaNoua.tsx");
  assert.match(nou, /Rămâne ciornă: o vezi doar tu până apeși „Publică pagina” în editor\./);
  assert.doesNotMatch(nou, /o publici din editor/);
  const ruta = faraComentarii("src/app/(public)/[slug]/[pageSlug]/page.tsx");
  // Text de vitrina: fara diacritice.
  assert.match(ruta, /Aceasta pagina e ciorna: o vezi doar tu\. Ca sa o vada si clientii, apasa „Publica pagina” in editor\./);
  assert.doesNotMatch(ruta, /Publica-o din panou/);
  const lista = faraComentarii("src/components/pages/PagesListClient.tsx");
  assert.match(lista, /\{!p\.is_published && isInMenu\(p\.slug\) && \(\s*<p[^>]*>În meniul magazinului apare după ce o publici\.<\/p>/);
});

// ── Ecranul vechi se retrage (5.4) ───────────────────────────────────────────

test("⚠⚠ adresa editorului pentru o pagina proprie o deschide chiar pe ea, iar „Ieși” duce inapoi in „Pagini”", () => {
  const adresa = new URL(adresaEditoruluiPentruPagina(PAGINA), "https://x.ro");
  assert.equal(adresa.pathname, "/dashboard/editor");
  assert.equal(paginaCeruta(adresa.searchParams.get("pagina"), cuPagini()), `pagina:${PAGINA}`);
  assert.equal(iesireaEditorului(adresa.searchParams.get("din")), "/dashboard/pages");
  // Orice altceva duce in panou: adresa nu poate trimite omul in alta parte.
  for (const din of [undefined, null, "", "https://rau.ro", "/dashboard/pages", ["pagini"]]) assert.equal(iesireaEditorului(din), "/dashboard");
});

test("⚠⚠ nimic nu mai deschide editorul de pagini vechi: ruta lui trimite in editorul unic", () => {
  assert.ok(!existsSync(path.join(RAD, "src/components/pages/PageBuilder.tsx")), "o a doua copie a editorului de pagini");
  assert.match(faraComentarii("src/app/(dashboard)/dashboard/pages/[pageId]/edit/page.tsx"), /redirect\(adresaEditoruluiPentruPagina\(pageId\)\);/);
  assert.match(faraComentarii("src/components/pages/PagesListClient.tsx"), /<Link href=\{adresaEditoruluiPentruPagina\(p\.id\)\}/);
  assert.match(faraComentarii("src/components/pages/PaginaNoua.tsx"), /router\.push\(adresaEditoruluiPentruPagina\(res\.pageId\)\);/);
  // Nicio legatura scrisa de mana spre ruta veche (sau spre `/dashboard/pages/<id>`, care nu exista).
  const legaturi: string[] = [];
  const cauta = (dosar: string) => {
    for (const intrare of readdirSync(path.join(RAD, dosar), { withFileTypes: true })) {
      const rel = `${dosar}/${intrare.name}`;
      if (intrare.isDirectory()) cauta(rel);
      else if (/\.tsx?$/.test(intrare.name) && !/\.test\.ts$/.test(intrare.name)) {
        // `/dashboard/pages/${id}...` = o pagina anume; formularele (`/dashboard/pages/forms/...`) nu se potrivesc.
        for (const m of faraComentarii(rel).matchAll(/["`]\/dashboard\/pages\/\$\{[^`"]*/g)) legaturi.push(`${rel}: ${m[0]}`);
      }
    }
  };
  cauta("src");
  assert.deepEqual(legaturi, []);
  // „Ieși” duce unde spune adresa, validata pe server.
  assert.match(faraComentarii("src/app/(dashboard)/dashboard/editor/page.tsx"), /iesire=\{iesireaEditorului\(sp\.din\)\}/);
  assert.match(faraComentarii("src/components/editor-magazin/BaraEditor.tsx"), /router\.push\(laIesire\);/);
});

test("⚠ un bloc nou se pune chiar sub blocul ales, si in coloane, nu doar la sfarsitul paginii", () => {
  // Editorul de pagini retras avea „+” intre oricare doua blocuri; fara el, un bloc de sus cerea zeci de sageti.
  // Lista e in `ListaBlocuri` din etapa 9 (aceeasi la paginile proprii si la „Conținut liber”), iar pagina o foloseste.
  const arbore = faraComentarii("src/components/editor-magazin/ListaBlocuri.tsx");
  assert.match(faraComentarii("src/components/editor-magazin/ArborePagina.tsx"), /<ListaBlocuri blocuri={blocuri} cheie={cheie}/);
  assert.match(arbore, /onClick=\{\(\) => onAdauga\(sub\(i \+ 1, /);
  assert.match(arbore, /rand\(b, i, blocuri, \(index, dupa\) => \(\{ fel: "sus", index, dupa \}\)\)/);
  assert.match(arbore, /rand\(nb, ni, dinColoana, \(index, dupa\) => \(\{ fel: "coloana", idColoane: b\.id, coloana: ci, index, dupa \}\)\)/);
  const editor = faraComentarii("src/components/editor-magazin/EditorMagazin.tsx");
  assert.match(editor, /blocks: t\.fel === "sus" \? insertAtTop\(s\.blocks, t\.index, nou\) : insertIntoColumn\(s\.blocks, t\.idColoane, t\.coloana, t\.index, nou\)/);
});

// ── Totul la „Publică” (6.4), pe sursa ───────────────────────────────────────

test("⚠⚠ editorul nu mai scrie continut direct in magazin: totul trece prin ciorna", () => {
  /*
   * Afara: fila „Setări” (etapa 8, decizia lui din 27.10: „Direct, cu „Salvează””). Formularul de comanda
   * si catalogul nu sunt continut de design, iar cheile lor nu sunt pe lista alba a ciornei
   * (`setari-in-editor.test.ts`), deci „Publică” nu le atinge.
   */
  const SETARI_DIRECTE = path.join(DOSAR_COMPONENTE, "setari");
  for (const f of componente().filter((x) => !x.startsWith(SETARI_DIRECTE))) {
    const t = faraComentarii(f);
    assert.doesNotMatch(t, /updatePageContent\(/, f);
    assert.doesNotMatch(t, /BaraSalvare/, f);
  }
  const ciorna = faraComentarii("src/components/editor-magazin/useCiornaDesign.ts");
  assert.match(ciorna, /const coloana = ciornaCuContinut\(deSalvat\.design, deSalvat\.continut\);/);
  assert.match(ciorna, /res = await saveDesignDraft\(businessId, coloana, cioarnaInBaza\.current\);/);
  assert.match(ciorna, /res = await publishDesign\(businessId, ciornaCuContinut\(dePublicat\.design, dePublicat\.continut\)\);/);
});

test("⚠⚠ previzualizarea se reincarca dupa ce continutul ajunge in baza, si dupa „Renunță”", () => {
  const ciorna = faraComentarii("src/components/editor-magazin/useCiornaDesign.ts");
  assert.match(ciorna, /if \(amprentaNoua !== continutInBaza\.current\) \{\s*continutInBaza\.current = amprentaNoua;\s*laContinutInBaza\.current\(\);/);
  // Renunta: ciorna (cu continut) dispare, deci previzualizarea, randata pe server din ea, se reface.
  assert.match(ciorna, /despacha\(\{ tip: "inlocuieste", ciorna: goala \}\);[\s\S]*?laContinutInBaza\.current\(\);\s*\}\s*toast\.success\("Ai renunțat/);
  const editor = faraComentarii(EDITOR);
  assert.match(editor, /const laContinutInBaza = useCallback\(\(\) => reincarcaAcum\.current\(\), \[\]\);/);
  assert.match(editor, /useEffect\(\(\) => \{ reincarcaAcum\.current = reincarca; \}, \[reincarca\]\);/);
  // Stilul (culoare, fonturi, fundal) se vede pe loc, prin mesaj, din ciorna.
  assert.match(editor, /const ctxStil = useMemo\(\(\) => contextCuCiorna\(ciorna\.ctxPublicat, ciorna\.continut\), \[ciorna\.ctxPublicat, ciorna\.continut\]\);/);
});

test("⚠⚠ editorul reia ciorna CU continutul ei, iar baza garzii il poarta", () => {
  const s = faraComentarii("src/app/(dashboard)/dashboard/editor/page.tsx");
  assert.match(s, /parseStoreDesign\(setari\.storefront_design_draft, contextCuCiorna\(ctx, continutCiorna\)\)/);
  assert.match(s, /cioarnaInitiala=\{ciorna \? ciornaCuContinut\(ciorna, continutCiorna\) : null\}/);
  assert.match(s, /continutCiornaInitial=\{continutCiorna\}/);
});

test("bara spune o singura stare pentru tot: nepublicat sau publicat", () => {
  const s = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  assert.match(s, /"Modificări nepublicate" : "Totul e publicat"/);
  assert.doesNotMatch(s, /de design nepublicate|Designul e publicat/);
});

test("⚠⚠ „Renunță” intreaba inainte: arunca ciorna intreaga si pasii Anuleaza / Refa (proba din 10.11)", () => {
  const s = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  // Nici butonul din bara, nici randul din meniul „...” nu mai arunca ciorna direct: amandoua deschid fereastra.
  assert.doesNotMatch(s, /onClick=\{\(\) => void ciorna\.renunta\(\)\}/);
  assert.equal((s.match(/onClick=\{\(\) => setConfirmaRenuntarea\(true\)\}/g) ?? []).length, 2);
  // Singurul drum spre renuntare e butonul din fereastra.
  assert.equal((s.match(/ciorna\.renunta\(\)/g) ?? []).length, 1);
  assert.match(s, /<Dialog open=\{confirmaRenuntarea\}[\s\S]*?Renunți la modificările nepublicate\?[\s\S]*?void ciorna\.renunta\(\);/);
});

test("⚠ codul culorii din Stil urmeaza ciorna, si la Anuleaza / Renunță (vazut la proba 6.5)", () => {
  // O copie locala a culorii ramanea pe verdele renuntat cand bulina arata deja portocaliul publicat.
  const s = faraComentarii("src/components/editor-magazin/continut/PanouStil.tsx");
  assert.doesNotMatch(s, /useState\(culoare\)/);
  assert.match(s, /const \[hexScris, setHexScris\] = useState<string \| null>\(null\);\s*const hex = hexScris \?\? culoare;/);
  assert.match(s, /const alegeCuloare = \(c: string\) => \{ setHexScris\(null\); setCuloare\(c\); \};/);
});

// ── Istoricul publicarilor (7.4), pe sursa ────────────────────────────────────

const ISTORIC = "src/components/editor-magazin/IstoricVersiuni.tsx";

test("⚠⚠ „Readu în editor” pune versiunea in CIORNA, ca un pas; niciodata direct in magazin", () => {
  const s = faraComentarii(ISTORIC);
  assert.doesNotMatch(s, /publishDesign|saveDesignDraft|publica\(/, "readusa, versiunea nu pleaca singura spre clienti");
  // Abia dupa ce versiunea a venit intreaga de la server.
  assert.match(s, /if \("error" in r\) \{\s*toast\.error\(r\.error\);\s*return;\s*\}\s*if \(!ciorna\.readuVersiunea\(r\)\) \{/);
  const hook = faraComentarii("src/components/editor-magazin/useCiornaDesign.ts");
  assert.match(hook, /despacha\(\{ tip: "readu", ciorna: ciornaDinVersiune\(v, continutPublicatAcum\.current, ctxPublicatAcum\.current\), acum: Date\.now\(\) \}\);/);
});

test("⚠⚠ cu modificari nepublicate, intai intrebarea; cat se urca o imagine sau se publica, nimic", () => {
  const s = faraComentarii(ISTORIC);
  assert.match(s, /const cere = \(v: VersiuneInLista\) => \{\s*if \(ciorna\.areModificari\) setIntreb\(v\.id\);\s*else void readu\(v\);\s*\};/);
  assert.match(s, /le recuperezi cu Anulează/);
  // Ambele butoane care readuc sunt oprite cat se urca o imagine, cat se publica (sau se renunta) si cat
  // se aduce alta.
  assert.equal(s.split("disabled={ocupat || ciorna.blocata || aduc !== null").length - 1, 2);
  const e = faraComentarii(EDITOR);
  assert.match(e, /<IstoricVersiuni businessId=\{magazin\.id\} ciorna=\{ciorna\} ocupat=\{continut\.incarc\}/);
});

test("„În magazin acum” dupa data publicarii, nu dupa pozitia in lista", () => {
  const s = faraComentarii(ISTORIC);
  assert.match(s, /const inMagazin = esteInMagazin\(v\.la, lista\.publicatLa\);/);
  assert.doesNotMatch(s, /versiuni\[0\]|index === 0|i === 0/);
  // O citire cazuta e o eroare cu „Încearcă din nou”, nu o lista goala.
  assert.match(s, /if \("error" in r\) setEroare\(r\.error\);\s*else setLista\(r\);/);
});

test("istoricul se deschide din bara si de pe telefon, din meniul „...”", () => {
  const s = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  assert.match(s, /<button type="button" onClick=\{onIstoric\}[^>]*aria-label="Istoricul publicărilor"/);
  assert.match(s, /<DropdownMenuItem className="rounded-lg p-2\.5" onClick=\{onIstoric\}>\s*<History className="h-4 w-4" \/> Istoricul publicărilor/);
  // Din etapa 6 „Renunță” arunca si continutul, nu doar designul.
  assert.doesNotMatch(s, /modificările de design/);
  assert.match(faraComentarii(EDITOR), /onIstoric=\{\(\) => setIstoricDeschis\(true\)\}/);
});

test("⚠ readusa de pe o pagina proprie, editorul trece pe „Acasă”, unde Anuleaza o scoate (recitirea 7.5)", () => {
  // Pe pagina proprie, Anuleaza din bara e al paginii: versiunea readusa n-ar mai fi avut cum sa fie anulata.
  const e = faraComentarii(EDITOR);
  assert.match(e, /const dupaVersiuneReadusa = useCallback\(\(\) => \{[\s\S]*?if \(idPagina\) cerePagina\("acasa"\);\s*\}, \[idPagina, cerePagina\]\);/);
  // Prin `cerePagina`, nu `schimbaPagina`: o pagina nesalvata intreaba inainte.
  assert.doesNotMatch(e, /dupaVersiuneReadusa = useCallback\(\(\) => \{[^}]*schimbaPagina/);
  assert.match(e, /onReadusa=\{dupaVersiuneReadusa\}/);
});

// ── Verificarea de dinaintea listei lui (27.10.2026), pe sursa ─────────────────

test("⚠⚠ cat se publica sau se renunta, ciorna nu primeste modificari (nici din panou, nici din Ctrl+Z)", () => {
  // La intoarcere, Publica / Renunta pun pe ecran ciorna goala: o modificare facuta intre timp se pierdea fara semn.
  const h = faraComentarii("src/components/editor-magazin/useCiornaDesign.ts");
  /* Din E8 (magazine si roluri): nici de la cine nu are voie sa schimbe designul (`doarCitire`). */
  assert.match(h, /\(urmatorul: StoreDesign \| \(\(d: StoreDesign\) => StoreDesign\), cheie\?: string\) => \{\s*if \(blocata\.current \|\| doarCitireAcum\.current\) return;\s*despacha\(\{ tip: "aplica"/);
  assert.match(h, /\(fn: \(c: ContinutCiorna\) => ContinutCiorna, cheie\?: string\) => \{\s*if \(blocata\.current \|\| doarCitireAcum\.current\) return;\s*despacha\(\{ tip: "aplicaContinut"/);
  assert.match(h, /const anuleazaPas = useCallback\(\(\) => \{ if \(!blocata\.current\) despacha\(\{ tip: "anuleaza" \}\); \}, \[\]\);/);
  assert.match(h, /const refaPas = useCallback\(\(\) => \{ if \(!blocata\.current\) despacha\(\{ tip: "reface" \}\); \}, \[\]\);/);
  assert.match(h, /\): boolean => \{\s*if \(blocata\.current\) return false;\s*despacha\(\{ tip: "readu"/);
  // Publica si Renunta tin ciorna blocata pana la capat, pe orice drum (si pe cel cu eroare).
  assert.match(h, /const publica = useCallback\(async \(\): Promise<boolean> => \{\s*if \(blocata\.current\) return false;\s*blocata\.current = true;\s*try \{[\s\S]*?\} finally \{\s*blocata\.current = false;\s*\}\s*\}, \[businessId\]\);/);
  assert.match(h, /const renunta = useCallback\(async \(\) => \{\s*if \(blocata\.current\) return;\s*blocata\.current = true;\s*setRenuntaInCurs\(true\);\s*try \{[\s\S]*?\} finally \{\s*blocata\.current = false;\s*setRenuntaInCurs\(false\);\s*\}\s*\}, \[businessId\]\);/);
  assert.match(h, /blocata: publicaInCurs \|\| renuntaInCurs,/);
  // Ecranul e oprit cat dureaza, iar „Renunță” nu porneste peste o publicare (nici invers).
  const e = faraComentarii(EDITOR);
  assert.match(e, /<div className="flex flex-1 min-h-0" inert=\{ciorna\.blocata\}>\s*<aside/);
  const b = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  // „Renunță” deschide intai fereastra (10.11); butonul din bara, randul din meniu si cel din fereastra sunt oprite cat e blocata.
  assert.match(b, /onClick=\{\(\) => setConfirmaRenuntarea\(true\)\} disabled=\{ciorna\.blocata\}/);
  assert.match(b, /disabled=\{ciorna\.blocata\} onClick=\{\(\) => setConfirmaRenuntarea\(true\)\}>Renunță la modificările nepublicate/);
  assert.match(b, /<Button variant="destructive" disabled=\{ciorna\.blocata\}\s*onClick=\{\(\) => \{ setConfirmaRenuntarea\(false\); void ciorna\.renunta\(\); \}\}>/);
  assert.match(b, /onClick=\{\(\) => void ciorna\.publica\(\)\} disabled=\{!ciorna\.areModificari \|\| ciorna\.blocata \|\| seIncarca\}/);
  assert.match(b, /<Button disabled=\{ciorna\.blocata\} onClick=\{\(\) => void pleaca\(true\)\}>Publică și ieși<\/Button>/);
  // Fereastra istoricului nu spune „Ai readus...” cand pasul n-a intrat.
  assert.match(faraComentarii(ISTORIC), /if \(!ciorna\.readuVersiunea\(r\)\) \{\s*toast\.error\(/);
});

test("⚠ „Publică” asteapta imaginea care se urca: altfel ea ajungea in ciorna DUPA publicare", () => {
  const e = faraComentarii(EDITOR);
  assert.match(e, /seIncarca=\{continut\.incarc\}/);
  const b = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  assert.match(b, /const stare = seIncarca\s*\? "Se încarcă o imagine\.\.\."/);
  assert.match(b, /\{continutNesalvat && !seIncarca && <p/);
});

test("⚠ numele sablonului urmeaza designul la Anuleaza / Refa din bara, nu o copie locala", () => {
  // Copia locala ramanea pe textul vechi, iar urmatoarea tasta il scria la loc (ca la codul culorii, 6.5).
  const s = faraComentarii("src/components/editor-magazin/PanouSablon.tsx");
  assert.doesNotMatch(s, /useState\(sablon\?\.nume/);
  assert.match(s, /const nume = scris && scris\.nume === sablon\.nume \? scris\.text : sablon\.nume;/);
  assert.match(s, /setScris\(\{ text, nume: numeCurat\(text\) \|\| sablon\.nume \}\);/);
  assert.match(s, /<input type="text" value=\{nume\}/);
});

// ── Fila „Setări” (etapa 8, lista lui de pe 27.10.2026), pe sursa ─────────────

const STARE_SETARI = "src/components/editor-magazin/setari/useSetariMagazin.ts";

test("⚠⚠ fila „Setări” sta langa „Secțiuni” si „Stil”, iar notele o deschid pe loc", () => {
  const e = faraComentarii(EDITOR);
  assert.match(e, /\[\["sectiuni", "Secțiuni"\], \["stil", "Stil"\], \["setari", "Setări"\]\]/);
  assert.match(e, /\{fila === "setari" \? \(\s*<FilaSetari setari=\{setari\} deschisa=\{setareDeschisa\} onDeschide=\{setSetareDeschisa\} onInapoi=\{\(\) => setSetareDeschisa\(null\)\} \/>/);
  assert.match(e, /const deschideSetarea = useCallback\(\(cheie: CheieSetare\) => \{\s*setFila\("setari"\);\s*setSetareDeschisa\(cheie\);\s*setVedereMobil\("panou"\);\s*\}, \[\]\);/);
  assert.match(e, /<DeschideSetareaContext\.Provider value=\{deschideSetarea\}>/);
  // Nota cu `setare` foloseste contextul (in editor) sau adresa (in afara lui).
  const nav = faraComentarii("src/components/editor-magazin/navigare.tsx");
  assert.match(nav, /const deschide = useContext\(DeschideSetareaContext\);\s*if \(deschide\) \{/);
  assert.match(nav, /<Link href=\{adresaSetarii\(setare\)\}/);
  assert.match(faraComentarii("src/components/editor-magazin/continut/ui.tsx"), /\{setare && eticheta \? \(\s*<TrimitereSetare setare=\{setare\}>/);
});

test("⚠⚠ setarile scrise raman pana la salvare, iar „Ieși” si inchiderea ferestrei intreaba", () => {
  // Starea sta in editor (`useSetariMagazin` chemat din `EditorMagazin`), nu in panouri, care se inchid.
  const e = faraComentarii(EDITOR);
  assert.match(e, /const setari = useSetariMagazin\(\{ businessId: magazin\.id, initiale: setariInitiale, dupaSalvare: dupaSalvareSetari \}\);/);
  assert.doesNotMatch(faraComentarii("src/components/editor-magazin/setari/PanouriSetari.tsx"), /useState|useSetariMagazin\(/);
  const s = faraComentarii(STARE_SETARI);
  assert.match(s, /if \(!areNesalvate\) return;\s*const handler = \(e: BeforeUnloadEvent\) => e\.preventDefault\(\);/);
});

test("⚠ dupa fiecare salvare reusita, previzualizarea si datele editorului se reincarca", () => {
  const s = faraComentarii(STARE_SETARI);
  // Trei salvari (datele generale, formularul, catalogul), fiecare doar dupa raspunsul bun.
  assert.equal(s.match(/if \("error" in rezultat\) \{ toast\.error\(rezultat\.error\); return; \}/g)?.length, 3);
  assert.equal(s.match(/dupaSalvare\(\);/g)?.length, 3);
  const e = faraComentarii(EDITOR);
  assert.match(e, /const dupaSalvareSetari = useCallback\(\(\) => \{\s*reincarcaAcum\.current\(\);\s*router\.refresh\(\);\s*\}, \[router\]\);/);
});

test("⚠ fiecare salvare socoteste salvat exact ce a trimis, iar „Ieși” intreaba de toate trei, pe nume", () => {
  /*
   * Gasit de mutanti (etapa 8): fara `setSalvat`, panoul ramanea „nesalvat” dupa o salvare reusita; fara
   * formular sau catalog in `nesalvate`, „Ieși” si inchiderea ferestrei le pierdeau tacut. Hook-ul nu se
   * poate rula aici (fara React), deci proba intreaba din ce se compune fiecare pas.
   */
  const s = faraComentarii(STARE_SETARI);
  const corp = (de: string, pana: string) => s.slice(s.indexOf(de), s.indexOf(pana));
  const salvari = [
    { nume: "datele generale", c: corp("function useDateleGenerale(", "function useFormularComanda("), trimis: "trimise",
      apel: /await updateGeneralSettings\(businessId, trimise\.date, trimise\.formatComanda\);/ },
    { nume: "formularul", c: corp("function useFormularComanda(", "function useCatalog("), trimis: "curat",
      apel: /await updatePageContent\(businessId, \{ checkout_config: curat \}\);/ },
    { nume: "catalogul", c: corp("function useCatalog(", "export function useSetariMagazin("), trimis: "trimis",
      apel: /await updatePageContent\(businessId, trimis\);/ },
  ];
  for (const { nume, c, trimis, apel } of salvari) {
    assert.match(c, apel, `${nume}: nu mai pleaca ce credeam`);
    // Abia dupa raspunsul bun, si chiar valoarea trimisa (nu una citita intre timp de pe ecran).
    assert.match(
      c,
      new RegExp(`if \\("error" in rezultat\\) \\{ toast\\.error\\(rezultat\\.error\\); return; \\}\\s*(?:setConfig\\(${trimis}\\);\\s*)?setSalvat\\(${trimis}\\);`),
      `${nume}: nu se socoteste salvat ce s-a trimis`,
    );
  }
  const tot = corp("export function useSetariMagazin(", "export type SetariMagazin");
  assert.match(tot, /\.\.\.generale\.modificate,/);
  assert.match(tot, /\.\.\.\(formular\.modificat \? \["formular" as const\] : \[\]\),/);
  assert.match(tot, /\.\.\.\(catalog\.modificat \? \["catalog" as const\] : \[\]\),/);
  assert.match(tot, /const areNesalvate = nesalvate\.length > 0;/);
});

test("ruta editorului aduce setarile si citeste `?fila=setari&setare=...`", () => {
  const p = faraComentarii("src/app/(dashboard)/dashboard/editor/page.tsx");
  assert.match(p, /setareCeruta=\{setareDinAdresa\(sp\.fila, sp\.setare\)\}/);
  assert.match(p, /generale: dateleMagazinuluiDinRand\(magazin\),/);
  assert.match(p, /formular: formularDinPageContent\(pageContent\),/);
  assert.match(p, /filaInitiala=\{setareCeruta \? "setari" : "sectiuni"\}/);
  // Setarea ceruta ajunge deschisa (din Setari, `?sectiune=catalog`, se deschide chiar „Catalog”, nu lista).
  assert.match(p, /setareInitiala=\{setareCeruta && setareCeruta !== "lista" \? setareCeruta : null\}/);
  const e = faraComentarii(EDITOR);
  assert.match(e, /const \[fila, setFila\] = useState<FilaEditor>\(filaInitiala\);/);
  assert.match(e, /const \[setareDeschisa, setSetareDeschisa\] = useState<CheieSetare \| null>\(setareInitiala\);/);
  // Coloanele noi din select (contactul, firma, retelele) sunt ale proprietarului: selectul cere `user_id`.
  assert.match(p, /magazinulCurent\(supabase, userId, /);
});

test("⚠ „are modificari?” compara designul cu amprenta canonica, nu cu `JSON.stringify` (recitirea probei 9.5)", () => {
  // Blocurile din „Conținut liber” pastreaza ordinea cheilor prin parser; vezi `amprentaDesignului` din `ciorna.ts`.
  const h = faraComentarii("src/components/editor-magazin/useCiornaDesign.ts");
  assert.match(h, /const amprentaPublicat = useMemo\(\(\) => amprentaDesignului\(publicat\), \[publicat\]\);/);
  assert.match(h, /\(\) => amprentaDesignului\(design\) !== amprentaPublicat \|\| areContinut\(continut\),\s*\[design, amprentaPublicat, continut\],/);
  assert.doesNotMatch(h, /JSON\.stringify/);
});

test("⚠ notele editorului nu trimit la ecranele scoase, iar „Recomandate” numeste semnul din Produse (ghidurile, 28.10)", () => {
  // „Design magazin” si „Design secțiuni” nu mai exista din etapa 2; o nota care le pomeneste trimite omul nicaieri.
  const texte: string[] = [];
  const dinCampuri = (campuri: readonly Field[]) => {
    for (const f of campuri) {
      if (f.help) texte.push(f.help);
      if (f.type === "repeater") dinCampuri(f.fields);
    }
  };
  for (const meta of Object.values(SECTION_REGISTRY)) {
    for (const v of Object.values(meta?.variants ?? {})) {
      if (v.note) texte.push(v.note);
      dinCampuri(v.fields);
    }
  }
  assert.ok(texte.length > 10, `prea putine texte citite: ${texte.length}`);
  for (const t of texte) assert.doesNotMatch(t, /Design (magazin|sec[tț]iuni)/i, t);
  // In Produse semnul e „Recomandat” (butonul „Recomandă”); „Popular” e doar eticheta din magazin.
  // Sursa intreaga: `faraComentarii` ia `accept="image/*"` drept inceput de comentariu si taie nota.
  const acasa = sursa("src/components/editor-magazin/continut/ContinutAcasa.tsx");
  assert.match(acasa, /În rând apar produsele marcate „Recomandat”/);
  // Mesajele editorului citate in ghiduri: cu diacritice, exact cum le citeaza centrul de ajutor.
  const actiuni = sursa("src/lib/actions/store-design.actions.ts");
  assert.match(actiuni, /"Designul a fost modificat în altă filă\. Reîncarcă pagina ca să nu pierzi acele modificări\."/);
  assert.match(actiuni, /"Nu există modificări de publicat\."/);
});

test("actiunea care cauta produsul unui sablon primeste orice: nu cade pe altceva decat liste", () => {
  const s = faraComentarii("src/lib/actions/editor-sabloane.actions.ts");
  assert.match(s, /\(Array\.isArray\(produse\) \? produse : \[\]\)\.filter\(/);
  assert.match(s, /\(Array\.isArray\(numeCategorii\) \? numeCategorii : \[\]\)\.filter\(/);
});

test("⚠⚠ „Publică” ramane in ecran pe orice latime: ce iese din bara sta in meniul „...” (verificarea din 28.10)", () => {
  // Intre 640 si 990 px grupul din dreapta se strangea sub butoanele lui si „Publică” iesea din ecran,
  // de tot pe 800 px. Regula: ce lipseste din bara la o latime sta in meniu la aceeasi latime.
  const b = faraComentarii("src/components/editor-magazin/BaraEditor.tsx");
  const meniu = b.match(/<DropdownMenuTrigger aria-label="Mai multe" className="(\w+):hidden /);
  assert.ok(meniu, "meniul „...” are un prag");
  const prag = meniu[1];
  // Sub 1024 px nu incap toate in bara (masurat in Chrome, 28.10).
  assert.equal(prag, "lg");
  const clasa = (ancora: RegExp) => {
    const m = b.match(ancora);
    assert.ok(m, String(ancora));
    return m[1];
  };
  const dinBara = {
    istoric: clasa(/onClick=\{onIstoric\}[^>]*?className="([^"]+)"/),
    reincarca: clasa(/onClick=\{onReincarca\}[^>]*?className="([^"]+)"/),
    deschide: clasa(/<a href=\{adresaPublica\}[^>]*?className="([^"]+)"/),
    vizibil: clasa(/onClick=\{\(\) => setConfirma\(true\)\} disabled=\{publicareInCurs\}[^>]*?className="([^"]+)"/),
    renunta: clasa(/onClick=\{\(\) => setConfirmaRenuntarea\(true\)\} disabled=\{ciorna\.blocata\}\s*className="([^"]+)"/),
    stare: clasa(/<div className="(hidden \w+:block min-w-0 text-right)">/),
  };
  for (const [nume, c] of Object.entries(dinBara)) {
    assert.match(c, new RegExp(`^hidden ${prag}:(inline-flex|flex|block) `), `${nume} apare in bara exact de unde dispare meniul`);
  }
  for (const text of ["Anulează", "Refă", "Istoricul publicărilor", "Renunță la modificările nepublicate", "Reîncarcă previzualizarea", "Deschide magazinul"]) {
    assert.match(b, new RegExp(String.raw`<DropdownMenuItem[^>]*>[\s\S]{0,120}?` + text), `in meniu: ${text}`);
  }
  assert.match(b, /onClick=\{\(\) => setConfirma\(true\)\}>\s*<span[^>]*\/>\s*\{publicat \? "Magazin vizibil: ascunde-l"/);
  // Grupul din dreapta nu se strange; cand nu e loc, se strange lista paginilor (un titlu lung de pagina proprie).
  // Nici butoanele de 36 px de langa ea: cu titlul lung ajungeau la 16 px (masurat, 28.10).
  assert.match(b, /<div className="ml-auto flex items-center gap-2 shrink-0">/);
  assert.match(dinBara.reincarca, /\bw-9 h-9 shrink-0\b/);
  assert.match(dinBara.deschide, /\bw-9 h-9 shrink-0\b/);
  assert.match(b, /<label className="flex-1 sm:flex-initial flex items-center gap-2 min-w-0">/);
  assert.match(b, /aria-label="Pagina pe care o editezi"\s*className="h-9 w-full sm:w-auto min-w-0 /);
});
