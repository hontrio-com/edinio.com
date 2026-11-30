import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { BARA_DE_JOS, MENIU_PANOU, meniuPentru, primaPaginaPermisa } from "../../lib/navigatie-panou";
import type { Calitate } from "../../lib/acces/cerinte";
import { ROLURI_DE_SISTEM } from "../../lib/acces/permisiuni";

const PROPRIETAR: Calitate = { fel: "proprietar" };
/** Calitatea unui membru cu rolul de sistem dat. */
function membru(cheie: string): Calitate {
  const rol = ROLURI_DE_SISTEM.find((r) => r.cheie === cheie);
  assert.ok(rol, cheie);
  return { fel: "membru", rol: { id: cheie, cheie, nume: rol.nume }, permisiuni: rol.permisiuni };
}

/**
 * Meniul panoului: UN SINGUR LOC, si nimeni nu-si mai face copie.
 *
 * ⚠ ISTORIA, fiindca explica de ce proba arata asa.
 *
 * `Sidebar.tsx` (ecran lat) si `DashboardTopbar.tsx` (sertarul de pe telefon) isi tineau
 * fiecare propria lista. Al doilea spunea despre sine ca il oglindeste pe primul si nu il
 * oglindea: masurat pe 20.09.2026, lipseau „Oferte", „SMS Marketing" si „Design sectiuni".
 * Adica functii intregi invizibile pentru cine lucreaza de pe telefon.
 *
 * Prima forma a probei compara cele doua liste intre ele, grup cu grup, si apara doar doua
 * grupuri din unsprezece — restul divergisera demult. Acum lista e una singura
 * (`@/lib/navigatie-panou`), deci nu mai e nimic de comparat: proba apara chiar REGULA,
 * adica faptul ca nu s-a intors nimeni la doua copii.
 */

const RADACINA = path.resolve(process.cwd(), "src/components/dashboard");

/** ⚠ Terminatiile se normalizeaza: pe Windows git scrie CRLF, iar potrivirile pe rand cad tacut. */
function sursa(fisier: string): string {
  return readFileSync(path.join(RADACINA, fisier), "utf8").replace(/\r\n/g, "\n");
}

const MENIURI = ["Sidebar.tsx", "DashboardTopbar.tsx"] as const;

for (const fisier of MENIURI) {
  test(`${fisier} citeste meniul comun, nu unul propriu`, () => {
    const s = sursa(fisier);
    assert.match(
      s,
      /from "@\/lib\/navigatie-panou"/,
      "meniul trebuie sa vina din modulul comun",
    );
    /*
     * ⚠ Semnul unei liste proprii e `children: [` sau un `label: "..."` langa un `href:`.
     * Daca cineva scrie iar un meniu aici, proba cade inainte ca telefonul sa ramana fara
     * jumatate din sectiuni.
     */
    assert.doesNotMatch(s, /children:\s*\[/, `${fisier} si-a facut din nou lista lui de submeniuri`);
    assert.doesNotMatch(
      s,
      /href:\s*"\/dashboard[^"]*",\s*icon:/,
      `${fisier} si-a facut din nou lista lui de sectiuni`,
    );
  });
}

test("⚠ proba chiar citeste doua fisiere diferite", () => {
  /* Perechea obligatorie: doua verificari identice trec si cand cititorul aduce, din
     greseala, acelasi fisier de doua ori. */
  assert.notEqual(sursa("Sidebar.tsx"), sursa("DashboardTopbar.tsx"));
});

test("ordinea sectiunilor e cea ceruta de proprietar (20.09.2026)", () => {
  const ceruta = [
    "Panou principal", "Comenzi", "Clienți", "Produse", "Discounturi",
    "Oferte", "Statistici", "Coșuri abandonate", "SMS Marketing", "Integrări",
  ];
  assert.deepEqual(MENIU_PANOU.map((i) => i.label).slice(0, ceruta.length), ceruta);
});

test("Decontarile si Retururile stau sub Comenzi, nu in radacina", () => {
  const comenzi = MENIU_PANOU.find((i) => i.label === "Comenzi");
  const cai = (comenzi?.children ?? []).map((c) => c.href);
  assert.ok(cai.includes("/dashboard/returns"), "Retururile au disparut din grupul Comenzi");
  assert.ok(cai.includes("/dashboard/settlements"), "Decontarile au disparut din grupul Comenzi");
  assert.ok(
    !MENIU_PANOU.some((i) => i.href === "/dashboard/settlements"),
    "Decontarile s-au intors in radacina meniului",
  );
});

test("SMS Marketing se arata doar cand comerciantul il are pornit", () => {
  const cuSms = meniuPentru({ smsoEnabled: true, calitate: PROPRIETAR }).map((i) => i.label);
  const faraSms = meniuPentru({ smsoEnabled: false, calitate: PROPRIETAR }).map((i) => i.label);
  assert.ok(cuSms.includes("SMS Marketing"));
  assert.ok(!faraSms.includes("SMS Marketing"));
  /* ⚠ Si nu dispare altceva odata cu el. */
  assert.equal(faraSms.length, cuSms.length - 1);
});

test("⚠ bara de jos de pe telefon nu trimite nicaieri in afara meniului", () => {
  /*
   * Bara de jos isi are lista ei, fiindca e o alegere de patru sectiuni, nu o oglinda. Dar o
   * legatura catre o sectiune care nu exista in meniu ar fi o cale pe care nimeni n-o poate
   * gasi altfel, si care s-ar rupe tacut la prima redenumire de pagina.
   */
  /* Din 25.11.2026 lista barei sta langa meniu (`BARA_DE_JOS`), iar bara o citeste de acolo. */
  const caiBara = BARA_DE_JOS.map((i) => i.href);
  assert.equal(caiBara.length, 4, "bara de jos are patru sectiuni, cu butonul „Adaugă” intre ele");

  const caiMeniu = new Set(MENIU_PANOU.flatMap((i) => [i.href, ...(i.children ?? []).map((c) => c.href)]));
  for (const cale of caiBara) {
    assert.ok(caiMeniu.has(cale), `bara de jos duce la ${cale}, care nu exista in meniu`);
  }

  /* Si nu si-a facut la loc o lista a ei: ar fi a treia copie a meniului. */
  const bara = sursa("BottomNav.tsx");
  assert.match(bara, /import \{ LOCURI_IN_BARA, baraDeJosPentru, deAdaugatPentru, type IntrareBara \} from "@\/lib\/navigatie-panou";/);
  assert.doesNotMatch(bara, /href:\s*"\/dashboard/, "bara de jos si-a facut din nou lista ei de sectiuni");
});

// ───────────────────────────── meniul dupa rol (etapa E7 a lucrarii „magazine si roluri”) ─────────────────────────────

/** Meniul unei calitati, scris scurt: „Comenzi[Toate comenzile, Retururi]”. */
function scurt(calitate: Calitate | null): string[] {
  return meniuPentru({ smsoEnabled: true, calitate }).map((i) => (i.children ? `${i.label}[${i.children.map((c) => c.label).join(", ")}]` : i.label));
}

test("⚠⚠ proprietarul si administratorul vad meniul intreg", () => {
  const intreg = MENIU_PANOU.map((i) => (i.children ? `${i.label}[${i.children.map((c) => c.label).join(", ")}]` : i.label));
  assert.deepEqual(scurt(PROPRIETAR), intreg);
  assert.deepEqual(scurt(membru("administrator")), intreg);
  /* Aceleasi obiecte, nu copii: pentru proprietar nu se schimba nimic. */
  assert.deepEqual(meniuPentru({ smsoEnabled: true, calitate: PROPRIETAR }), MENIU_PANOU);
});

test("⚠⚠ fiecare rol vede in meniu doar ce poate deschide", () => {
  assert.deepEqual(scurt(membru("operator-comenzi")), [
    "Panou principal", "Comenzi[Toate comenzile, Retururi]", "Clienți", "Produse[Toate produsele, Categorii, Branduri, Pachete]",
  ]);
  assert.deepEqual(scurt(membru("agent-vanzari")), [
    "Panou principal", "Comenzi[Toate comenzile, Retururi]", "Clienți", "Produse[Toate produsele, Categorii, Branduri, Pachete]",
    "Discounturi", "Oferte", "Coșuri abandonate", "Pagini[Mesaje]",
  ]);
  assert.deepEqual(scurt(membru("responsabil-produse")), [
    "Panou principal", "Produse[Toate produsele, Categorii, Branduri, Pachete]", "Oferte", "Editează magazinul[Biblioteca Media]",
  ]);
  /* Managerul: tot ce tine de vanzare si de continut, fara teme (design) si fara editorul de design... dar cu paginile. */
  assert.deepEqual(scurt(membru("manager")), [
    "Panou principal", "Comenzi[Toate comenzile, Retururi, Decontări]", "Clienți", "Produse[Toate produsele, Categorii, Branduri, Pachete]",
    "Discounturi", "Oferte", "Statistici", "Coșuri abandonate", "SMS Marketing", "Integrări",
    "Editează magazinul[Editor, Biblioteca Media]", "Pagini[Toate paginile, Formulare, Mesaje]",
  ]);
});

test("⚠ un grup din care omul vede doar o parte duce spre primul copil vazut, nu spre o pagina care il intoarce", () => {
  const meniu = meniuPentru({ smsoEnabled: true, calitate: membru("responsabil-produse") });
  const editor = meniu.find((i) => i.label === "Editează magazinul");
  assert.equal(editor?.href, "/dashboard/editor/media", "editorul cere design sau pagini; biblioteca media e tot ce vede");
  const agent = meniuPentru({ smsoEnabled: true, calitate: membru("agent-vanzari") }).find((i) => i.label === "Pagini");
  assert.equal(agent?.href, "/dashboard/pages/messages");
  /* Cand copilul principal e la vedere, grupul duce tot la el. */
  assert.equal(meniuPentru({ smsoEnabled: true, calitate: membru("operator-comenzi") }).find((i) => i.label === "Comenzi")?.href, "/dashboard/orders");
});

test("un rol fara nicio pagina vede doar „Panou principal”; fara calitate (strain) nu vede nimic", () => {
  const gol: Calitate = { fel: "membru", rol: { id: "g", cheie: null, nume: "Gol" }, permisiuni: [] };
  assert.deepEqual(scurt(gol), ["Panou principal"]);
  assert.equal(primaPaginaPermisa(gol), null);
  assert.deepEqual(scurt(null), []);
  assert.equal(primaPaginaPermisa(membru("operator-comenzi")), "/dashboard/orders");
  assert.equal(primaPaginaPermisa(membru("responsabil-produse")), "/dashboard/products");
  assert.equal(primaPaginaPermisa(PROPRIETAR), "/dashboard/orders");
});

test("fiecare intrare fara copii si fiecare copil isi spune cerinta", () => {
  for (const i of MENIU_PANOU) {
    if (i.children) for (const c of i.children) assert.ok(c.cerinta, `${i.label} › ${c.label}`);
    else assert.ok(i.cerinta, i.label);
  }
});
