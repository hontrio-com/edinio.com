import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { ROLURI_DE_SISTEM, rolulDeSistem } from "@/lib/acces/permisiuni";
import { ORICE_MEMBRU, type Calitate } from "@/lib/acces/cerinte";
import {
  BARA_DE_JOS, DE_ADAUGAT, FILE_POSIBILE_IN_BARA, LOCURI_IN_BARA, baraDeJosPentru, deAdaugatPentru,
} from "@/lib/navigatie-panou";

/*
 * CADRUL PANOULUI DUPA ROL (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 6.3): bara de jos de pe telefon,
 * butonul „Adaugă”, panoul principal si drumurile din Setari.
 *
 * Meniul din bara laterala se filtra deja din E7 (`navigatia-nu-divergeaza.test.ts`). Aici e restul cadrului: tot ce
 * arata o legatura sau un buton spre ceva ce omul nu poate deschide sau face. E doar confort (serverul refuza
 * oricum), dar o fila moarta in mijlocul ecranului nu e confort.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");
const lista = JSON.parse(sursa("src/lib/acces/permisiuni-pe-functii.json")) as { functii: Record<string, string> };

function membru(cheie: string): Calitate {
  const r = rolulDeSistem(cheie);
  assert.ok(r, cheie);
  return { fel: "membru", rol: { id: cheie, cheie, nume: r.nume }, permisiuni: r.permisiuni };
}
const cuPermisiuni = (...permisiuni: string[]): Calitate => ({ fel: "membru", rol: { id: "x", cheie: null, nume: "Rol propriu" }, permisiuni });
const PROPRIETAR: Calitate = { fel: "proprietar" };

test("bara de jos de pe telefon: fiecare rol are filele pe care le poate deschide, niciuna moarta", () => {
  const etichete = (c: Calitate | null) => baraDeJosPentru(c).map((i) => i.label);
  assert.deepEqual(etichete(PROPRIETAR), ["Acasă", "Comenzi", "Produse", "Statistici"], "bara aleasa de proprietar, neschimbata");
  assert.deepEqual(etichete(membru("administrator")), ["Acasă", "Comenzi", "Produse", "Statistici"]);
  assert.deepEqual(etichete(membru("manager")), ["Acasă", "Comenzi", "Produse", "Statistici"]);
  /* Agentul si operatorul nu vad statisticile: locul il ia urmatoarea pagina pe care o pot deschide. */
  assert.deepEqual(etichete(membru("agent-vanzari")), ["Acasă", "Comenzi", "Produse", "Clienți"]);
  assert.deepEqual(etichete(membru("operator-comenzi")), ["Acasă", "Comenzi", "Produse", "Clienți"]);
  assert.deepEqual(etichete(membru("responsabil-produse")), ["Acasă", "Produse", "Oferte", "Suport"]);
  /* Un rol propriu foarte ingust tot are o bara: panoul, suportul si setarile contului se deschid oricui. */
  assert.deepEqual(etichete(cuPermisiuni("panou.vede")), ["Acasă", "Suport", "Setări"]);
  assert.deepEqual(etichete(cuPermisiuni("panou.vede", "retururi.vede")), ["Acasă", "Retururi", "Suport", "Setări"]);
});

test("⚠ fiecare fila care poate ajunge in bara cere exact ce cere pagina ei", () => {
  for (const fila of FILE_POSIBILE_IN_BARA) {
    const pagina = `src/app/(dashboard)${fila.href}/page.tsx`;
    const peServer = lista.functii[pagina];
    assert.ok(peServer, `${fila.label}: pagina ${pagina} nu e in lista „functie -> permisiune”`);
    assert.equal(peServer, fila.cerinta === ORICE_MEMBRU ? "ORICE_MEMBRU" : fila.cerinta, `${fila.label}: fila cere altceva decat pagina ei`);
  }
  /* Pentru orice rol de sistem: intre trei si patru file, fara dubluri, cu panoul principal prima. */
  for (const r of ROLURI_DE_SISTEM) {
    const bara = baraDeJosPentru(membru(r.cheie));
    assert.ok(bara.length >= 3 && bara.length <= LOCURI_IN_BARA, `${r.cheie}: ${bara.length} file`);
    assert.equal(new Set(bara.map((i) => i.href)).size, bara.length, `${r.cheie}: o fila apare de doua ori`);
    assert.equal(bara[0].href, "/dashboard");
  }
  assert.equal(BARA_DE_JOS.length, LOCURI_IN_BARA);
});

test("butonul „Adaugă”: doar ce are voie omul sa adauge; fara nimic, nu se arata", () => {
  const titluri = (c: Calitate | null) => deAdaugatPentru(c).map((a) => a.titlu);
  assert.deepEqual(titluri(PROPRIETAR), ["Produs", "Discount", "Ofertă"]);
  assert.deepEqual(titluri(membru("manager")), ["Produs", "Discount", "Ofertă"]);
  assert.deepEqual(titluri(membru("responsabil-produse")), ["Produs", "Ofertă"]);
  assert.deepEqual(titluri(membru("agent-vanzari")), []);
  assert.deepEqual(titluri(membru("operator-comenzi")), []);

  /* Cerinta fiecarui lucru de adaugat e cea pe care o cere serverul la salvarea lui. */
  const peServer: Record<string, string> = {
    Produs: lista.functii["src/app/(dashboard)/dashboard/products/new/page.tsx"],
    Discount: lista.functii["src/lib/actions/discount.actions.ts::createDiscount"],
    "Ofertă": lista.functii["src/lib/actions/offer.actions.ts::createOffer"],
  };
  for (const a of DE_ADAUGAT) assert.equal(peServer[a.titlu], a.cerinta, a.titlu);

  /* Bara cu buton rotund doar cand are ce deschide; altfel, bara dreapta, cu filele omului asezate egal. */
  const bara = sursa("src/components/dashboard/BottomNav.tsx");
  assert.match(bara, /const cuButonRotund = bara\.length === LOCURI_IN_BARA && \(deAdaugat\.length > 0 \|\| isAdmin\);/);
  assert.match(bara, /if \(!cuButonRotund\) \{\s*const coloane = bara\.length \+ \(deAdaugat\.length > 0 \? 1 : 0\);/);
  assert.match(bara, /\{bara\.map\(\(intrare, i\) => <Fila key=\{intrare\.href\} intrare=\{intrare\} deschisa=\{deschisa === i\} cuPastila \/>\)\}/);
  /* Amandoua formele barei poarta aceeasi clasa care le ascunde cand pagina are bara ei lipita jos. */
  assert.equal((bara.match(/\[body:has\(\.inlocuieste-bara-de-jos\)_&\]:hidden/g) ?? []).length, 2);
  /* Usile catre platformele din afara sunt ale celui care hotaraste integrarile. */
  const sus = sursa("src/components/dashboard/DashboardTopbar.tsx");
  assert.match(sus, /\{areVoie\(calitate, "integrari\.administreaza"\) && <ButonHontrio \/>\}/);
  assert.match(sus, /\{areVoie\(calitate, "integrari\.administreaza"\) && <ButonScapaDeStoc \/>\}/);
  /* Si randul din meniul de pe telefon: prins in browser, un operator de comenzi il vedea desi butonul de sus era ascuns. */
  assert.match(sus, /\{areVoie\(calitate, "integrari\.administreaza"\) && <RandHontrio laApasare=\{\(\) => setMobileOpen\(false\)\} \/>\}/);
  assert.equal((sus.match(/<RandHontrio\b/g) ?? []).length, 1);
});

test("panoul principal: lista de pornire e a proprietarului, cifrele de vanzari ale celui care vede comenzile", () => {
  const pagina = sursa("src/app/(dashboard)/dashboard/page.tsx");
  /* Calitatea: proprietar dupa randul magazinului; altfel randul de membru. „Nu stiu” = un om fara nicio permisiune. */
  assert.match(pagina, /let calitate: Calitate = \{ fel: "proprietar" \};\s*if \(business\.user_id !== user\.id\) \{/);
  assert.match(pagina, /calitate = membru\.fel === "membru" \? membru : \{ fel: "membru", rol: \{ id: "", cheie: null, nume: "" \}, permisiuni: \[\] \};/);
  assert.match(pagina, /\{eProprietar && \(\s*<ActivationChecklist/);
  assert.match(pagina, /\{eProprietar && arataAjutor && <AjutorConfigurare \/>\}/);
  assert.match(pagina, /\{vedeProduse && \(\s*<StocScazutRand/);
  assert.match(pagina, /\{vedeComenzi && \(<>/);
  assert.match(pagina, /\{vedeStatistici && <CardStatistica marime=\{marimeCifre\}\s*label="Rata de conversie"/);
  assert.match(pagina, /\{!vedeComenzi && \(/);
  /* Butonul de publicare cere exact ce cere serverul pe coloana `is_published`. */
  assert.match(pagina, /poatePublica=\{areVoie\(calitate, \["setari\.magazin\.editeaza", "design\.editeaza"\]\)\}/);
  const actiune = sursa("src/lib/actions/business.actions.ts");
  assert.match(actiune, /const SETARI_SAU_DESIGN: Cerinta = \["setari\.magazin\.editeaza", "design\.editeaza"\];/);
  assert.match(actiune, /is_published: SETARI_SAU_DESIGN,/);
  const stare = sursa("src/components/dashboard/SiteStatusBar.tsx");
  assert.match(stare, /\{poatePublica && \(\s*<Button size="sm" onClick=\{\(\) => setShowConfirm\(true\)\}/);
});

test("invitarea: rolul se alege, nu vine ales (primul din lista e Administrator)", () => {
  const sectiune = sursa("src/components/dashboard/setari/EchipaSetari.tsx");
  assert.match(sectiune, /<select id="echipa-rol" value=\{rolAles\} onChange=\{\(e\) => setRolAles\(e\.target\.value\)\} className=\{CAMP\} required>\s*<option value="">Alege rolul<\/option>/);
  assert.match(sectiune, /if \(!adresa \|\| !rolAles\) return;/);
  assert.match(sectiune, /disabled=\{asteapta\("invitatie-noua"\) \|\| !email\.trim\(\) \|\| !rolAles\}/);
  /*
   * Drumul din „General” spre fila „Setări” a editorului se arata doar celui care o poate folosi: fila scrie date
   * ale magazinului, ale vanzarii si de design, deci cere cele trei drepturi (aceeasi socoteala ca in editor).
   * Prins in browser: cu „poate deschide editorul”, managerul era trimis intr-o fila pe care o vedea blocata.
   */
  const client = sursa("src/components/dashboard/SettingsClient.tsx");
  assert.match(client, /\{areVoie\(calitate, "design\.editeaza"\) && areVoie\(calitate, "setari\.magazin\.editeaza"\) && areVoie\(calitate, "setari\.vanzare\.editeaza"\) && \(\s*<div className="bg-card ring-1 ring-foreground\/10 rounded-xl overflow-hidden">\s*<div className="px-5 py-4 border-b border-border">\s*<p className="text-sm font-semibold text-foreground">Datele magazinului<\/p>/);
  const editor = sursa("src/components/editor-magazin/EditorMagazin.tsx");
  assert.match(editor, /const poateFilaSetari = poateDesign && poateDateleMagazinului && poateSetarileDeVanzare;/);
  assert.match(editor, /const corpBlocat = fila === "setari" \? !poateFilaSetari : pePaginaProprie \? !poatePagini : !poateDesign;/);
});
