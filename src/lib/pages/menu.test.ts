import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cuSteagulCiornei, meniuCuAcasa, meniuDupaPagina, meniulVizitatorului, menuItemHref, type MenuItem } from "./menu";

/**
 * Intrarea „Magazin" din meniu duce la produse, nu la o pagina anume.
 *
 * Cat timp catalogul era pe prima pagina, cele doua coincideau si nimeni n-avea
 * de unde sti ca sunt doua lucruri. De cand exista pagina de catalog, un meniu
 * care scrie „Magazin" si duce la vitrina e o promisiune incalcata.
 */

const magazin: MenuItem = { id: "m1", type: "home", label: "Magazin" };

test("fara pagina de catalog, intrarea Magazin ramane exact unde era", () => {
  assert.equal(menuItemHref(magazin, "/pravalie", "/pravalie"), "/pravalie");
  assert.equal(menuItemHref(magazin, "", "/"), "/");
});

test("cu pagina de catalog, intrarea Magazin duce acolo", () => {
  assert.equal(menuItemHref(magazin, "/pravalie", "/pravalie/magazin"), "/pravalie/magazin");
  assert.equal(menuItemHref(magazin, "", "/magazin"), "/magazin");
});

test("un apel care nu spune unde e catalogul nu produce slash in plus", () => {
  assert.equal(menuItemHref(magazin, "/pravalie"), "/pravalie");
  assert.equal(menuItemHref(magazin, ""), "/");
});

test("paginile si linkurile externe nu se ating de radacina catalogului", () => {
  assert.equal(
    menuItemHref({ id: "m2", type: "page", label: "Contact", target: "contact" }, "/pravalie", "/pravalie/magazin"),
    "/pravalie/contact",
  );
  assert.equal(
    menuItemHref({ id: "m3", type: "link", label: "Blog", target: "https://exemplu.ro" }, "/pravalie", "/pravalie/magazin"),
    "https://exemplu.ro",
  );
});

test("categoriile pornesc de la catalog, nu de la radacina magazinului", () => {
  assert.equal(
    menuItemHref({ id: "m4", type: "category", label: "Hartie", target: "Hartie" }, "/pravalie", "/pravalie/magazin"),
    "/pravalie/magazin?cat=Hartie",
  );
});

/**
 * „Acasa" e implicita: nu se afla in datele salvate, dar se vede in meniu.
 *
 * Regula pe care o apara testele: stearsa, ramane stearsa. Fara steag,
 * `meniuCuAcasa` ar fi pus-o la loc la urmatoarea randare, iar butonul de
 * stergere ar fi parut ca nu face nimic.
 */

const acasa: MenuItem = { id: "x", type: "acasa", label: "Acasa" };

test("un meniu gol capata totusi Acasa", () => {
  assert.deepEqual(meniuCuAcasa([]).map((m) => m.type), ["acasa"]);
});

test("Acasa sta prima, inaintea a ce a pus comerciantul", () => {
  const contact: MenuItem = { id: "c", type: "page", label: "Contact", target: "contact" };
  assert.deepEqual(meniuCuAcasa([contact]).map((m) => m.label), ["Acasa", "Contact"]);
});

test("materializata o data, nu se dubleaza", () => {
  const meniu = [acasa, { id: "c", type: "page", label: "Contact", target: "contact" } as MenuItem];
  assert.equal(meniuCuAcasa(meniu).filter((m) => m.type === "acasa").length, 1);
});

test("stearsa cu tot cu steag, nu se mai intoarce", () => {
  assert.deepEqual(meniuCuAcasa([], true), []);
});

test("mutata mai jos, ramane unde a pus-o comerciantul", () => {
  const contact: MenuItem = { id: "c", type: "page", label: "Contact", target: "contact" };
  assert.deepEqual(meniuCuAcasa([contact, acasa]).map((m) => m.label), ["Contact", "Acasa"]);
});

test("Acasa duce la prima pagina chiar cand produsele au pagina lor", () => {
  assert.equal(menuItemHref(acasa, "/pravalie", "/pravalie/magazin"), "/pravalie");
  assert.equal(menuItemHref(acasa, "", "/magazin"), "/");
});

/**
 * O pagina proprie nepublicata nu se vede in meniul magazinului (03.12.2026).
 *
 * Raportat de un comerciant: „Pagină nouă” pune pagina in meniu din start si o lasa ciorna, deci
 * magazinul primea pe loc o legatura care dadea „pagina negasita” oricui apasa pe ea. Intrarea
 * ramane in meniul salvat, cu steagul `ciorna`, si apare singura la publicare.
 */

const contact: MenuItem = { id: "c", type: "page", label: "Contact", target: "contact" };
const echipa: MenuItem = { id: "e", type: "page", label: "Echipa", target: "echipa", ciorna: true };

test("⚠⚠ vizitatorul nu vede in meniu o pagina inca nepublicata; restul meniului ramane la locul lui", () => {
  const meniu = [contact, echipa, { id: "l", type: "link", label: "Blog", target: "https://exemplu.ro" } as MenuItem];
  assert.deepEqual(meniulVizitatorului(meniu).map((m) => m.label), ["Acasa", "Contact", "Blog"]);
  // Publicata (steagul scos), intrarea apare exact unde a pus-o omul.
  const publicata = meniu.map((m) => (m.id === "e" ? { ...contact, id: "e", label: "Echipa", target: "echipa" } : m));
  assert.deepEqual(meniulVizitatorului(publicata).map((m) => m.label), ["Acasa", "Contact", "Echipa", "Blog"]);
  // „Acasa” scoasa de om ramane scoasa si aici.
  assert.deepEqual(meniulVizitatorului(meniu, true).map((m) => m.label), ["Contact", "Blog"]);
});

test("un meniu fara ciorne trece neschimbat, iar steagul nu ascunde decat pagini proprii", () => {
  const meniu = [acasa, contact];
  assert.equal(meniulVizitatorului(meniu), meniu, "aceeasi lista, nu o copie");
  // Un steag ratacit pe alt fel de intrare nu o ascunde: doar paginile proprii pot fi ciorne.
  const link = { id: "l", type: "link", label: "Blog", target: "https://exemplu.ro", ciorna: true } as MenuItem;
  assert.deepEqual(meniulVizitatorului([acasa, link]).map((m) => m.label), ["Acasa", "Blog"]);
  // Nici langa o ciorna adevarata, cand lista chiar se cerne.
  assert.deepEqual(meniulVizitatorului([acasa, echipa, link]).map((m) => m.label), ["Acasa", "Blog"]);
});

test("⚠⚠ magazinul isi ia meniul numai prin `meniulVizitatorului`: antetul si subsolul, pe toate paginile", () => {
  // Cele doua locuri din care pleaca meniul spre vitrina: prima pagina si catalogul (`MiniStoreRenderer`)
  // si restul paginilor (`buildChromeData`). Subsolul il citeste din acelasi context (`useStoreChrome`).
  const citeste = (cale: string) => readFileSync(new URL(cale, import.meta.url), "utf8");
  const chrome = citeste("../storefront/chrome-value.ts");
  assert.match(chrome, /menu: meniulVizitatorului\(pageContent\.menu \?\? \[\], pageContent\.menu_fara_acasa\),/);
  const primaPagina = citeste("../../components/ministore/MiniStoreRenderer.tsx");
  assert.match(primaPagina, /const menu = meniulVizitatorului\(pageContent\.menu \?\? \[\], pageContent\.menu_fara_acasa\);/);
  for (const [nume, sursa] of [["chrome-value.ts", chrome], ["MiniStoreRenderer.tsx", primaPagina]] as const) {
    assert.doesNotMatch(sursa, /meniuCuAcasa\(/, `${nume}: meniul necernut ar arata clientilor paginile nepublicate`);
  }
  // Lista din panou („Pagini”) ramane pe meniul intreg: omul isi vede si intrarile ciornelor.
  assert.match(citeste("../../components/pages/PagesListClient.tsx"), /const menu = meniuCuAcasa\(menuSalvat, faraAcasa\);/);
});

test("lista din panou isi vede toate intrarile, si pe cele catre ciorne", () => {
  assert.deepEqual(meniuCuAcasa([contact, echipa]).map((m) => m.label), ["Acasa", "Contact", "Echipa"]);
});

test("⚠⚠ steagul se pune dupa paginile nepublicate ale magazinului si se scoate la publicare", () => {
  const faraSteag: MenuItem = { id: "e", type: "page", label: "Echipa", target: "echipa" };
  const cuSteag = cuSteagulCiornei([contact, faraSteag], new Set(["echipa"]));
  assert.deepEqual(cuSteag, [contact, { ...faraSteag, ciorna: true }]);
  assert.equal(cuSteag[0], contact, "intrarea neatinsa e acelasi obiect");
  // Publicata intre timp: steagul dispare cu totul din intrare, nu ramane `false`.
  const dupaPublicare = cuSteagulCiornei(cuSteag, new Set());
  assert.deepEqual(dupaPublicare, [contact, faraSteag]);
  assert.ok(!("ciorna" in dupaPublicare[1]));
});

test("fara nimic de schimbat, lista se intoarce aceeasi (apelantul nu scrie degeaba)", () => {
  const meniu = [contact, echipa];
  assert.equal(cuSteagulCiornei(meniu, new Set(["echipa"])), meniu);
  const curat = [acasa, contact];
  assert.equal(cuSteagulCiornei(curat, new Set(["alta-pagina"])), curat);
});

test("⚠ o intrare catre altceva decat o pagina proprie nepublicata nu primeste steagul", () => {
  // Intrarea veche de tip `page` catre `/magazin` si una catre o pagina stearsa: nu stim nimic despre ele.
  const magazinVechi: MenuItem = { id: "m", type: "page", label: "Produse", target: "magazin" };
  const stearsa: MenuItem = { id: "s", type: "page", label: "Veche", target: "nu-mai-exista" };
  const categorie: MenuItem = { id: "k", type: "category", label: "Echipa", target: "echipa" };
  const meniu = [magazinVechi, stearsa, categorie];
  assert.equal(cuSteagulCiornei(meniu, new Set(["echipa"])), meniu, "categoria „echipa” nu e pagina „echipa”");
  // Un `ciorna: false` scris candva se curata: forma din baza are steagul doar cand e pus.
  const cuFals = [{ ...contact, ciorna: false }];
  assert.deepEqual(cuSteagulCiornei(cuFals, new Set()), [contact]);
});

// ── Meniul urmeaza pagina salvata (`updatePage`): adresa si publicarea ──

test("⚠⚠ publicarea unei pagini ii scoate steagul din meniu; trecerea pe ciorna i-l pune", () => {
  const faraSteag: MenuItem = { id: "e", type: "page", label: "Echipa", target: "echipa" };
  // Publicata: intrarea apare in magazin, la locul ei.
  const publicata = meniuDupaPagina([contact, echipa], { vechi: "echipa", nou: "echipa", ciorna: false });
  assert.deepEqual(publicata, [contact, faraSteag]);
  assert.deepEqual(meniulVizitatorului(publicata).map((m) => m.label), ["Acasa", "Contact", "Echipa"]);
  // Trecuta pe ciorna: dispare din magazin, ramane in meniul salvat.
  const ciorna = meniuDupaPagina(publicata, { vechi: "echipa", nou: "echipa", ciorna: true });
  assert.deepEqual(ciorna, [contact, echipa]);
  assert.deepEqual(meniulVizitatorului(ciorna).map((m) => m.label), ["Acasa", "Contact"]);
  // ⚠ O intrare dinaintea steagului (pagina pusa in meniu ca ciorna inainte de 03.12.2026) il primeste la prima salvare a paginii.
  assert.deepEqual(meniuDupaPagina([contact, faraSteag], { vechi: "echipa", nou: "echipa", ciorna: true }), [contact, echipa]);
});

test("adresa schimbata muta intrarea si ii pastreaza steagul cand salvarea nu spune nimic despre publicare", () => {
  const mutata = meniuDupaPagina([contact, echipa], { vechi: "echipa", nou: "echipa-noastra" });
  assert.deepEqual(mutata, [contact, { ...echipa, target: "echipa-noastra" }]);
  // Adresa noua si publicare in aceeasi salvare.
  assert.deepEqual(
    meniuDupaPagina([contact, echipa], { vechi: "echipa", nou: "echipa-noastra", ciorna: false }),
    [contact, { id: "e", type: "page", label: "Echipa", target: "echipa-noastra" }],
  );
});

test("o salvare care nu schimba nimic in meniu intoarce aceeasi lista; celelalte intrari nu se ating", () => {
  const meniu = [contact, echipa];
  // Editorul trimite publicarea la fiecare salvare: cele mai multe nu au ce schimba.
  assert.equal(meniuDupaPagina(meniu, { vechi: "echipa", nou: "echipa", ciorna: true }), meniu);
  assert.equal(meniuDupaPagina(meniu, { vechi: "contact", nou: "contact", ciorna: false }), meniu);
  // Pagina nu e in meniu.
  assert.equal(meniuDupaPagina(meniu, { vechi: "alta", nou: "alta", ciorna: true }), meniu);
  // O categorie cu acelasi nume ca adresa paginii nu e intrarea ei.
  const categorie: MenuItem = { id: "k", type: "category", label: "Echipa", target: "echipa" };
  const cuCategorie = [categorie, contact];
  assert.equal(meniuDupaPagina(cuCategorie, { vechi: "echipa", nou: "echipa", ciorna: true }), cuCategorie);
  const dupa = meniuDupaPagina(meniu, { vechi: "echipa", nou: "echipa", ciorna: false });
  assert.equal(dupa[0], contact, "intrarea altei pagini e acelasi obiect");
});
