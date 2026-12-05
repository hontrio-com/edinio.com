import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { bazaAbonamente, client, contNou, magazinNou, membruNou, rolNou } from "@/lib/abonament/baza-de-proba";
import { AJUTATOARE_CU_POARTA, CALCULATA, cerinteleDinCod, type IntrareCod } from "./cerinte-din-cod";
import { permisiunileCerintei, trece, type Cerinta } from "./cerinte";
import {
  ACTIUNI_EXCEPTATE, CERINTE_CALCULATE, FELURI_EXCEPTIE, PAGINI_EXCEPTATE, RUTE_EXCEPTATE, type FelExceptie, type NumeFel,
} from "./exceptii-poarta";
import {
  SI, calitateaRolului, cerintaDinText, cheiaIntrarii, hotarareaPentru, listaDinCod, rezumatulListei, textulListei,
  type Hotarare, type ListaScrisa,
} from "./lista-functii";
import { magazinulMeuSauNimic, puneScriitorulDeJurnal } from "./magazin";
import { COLOANE_SETARI, TABELE_ALE_MAGAZINULUI } from "./permisiuni-baza";
import { ROLURI_DE_SISTEM } from "./permisiuni";
import { MENIU_PANOU } from "@/lib/navigatie-panou";

/*
 * FIECARE FUNCTIE ISI DECLARA PERMISIUNEA (etapa E7 din docs/magazine-si-roluri/PLAN.md, capitolele 6.2 si 8.3).
 *
 * Proba citeste TOT codul (arborele de sintaxa) si pazeste patru lucruri:
 *  1. fiecare actiune de server, fiecare metoda de ruta si fiecare pagina a panoului trece prin poarta, sau sta pe
 *     lista exceptiilor, cu motivul si, unde se poate citi, cu dovada pazei ei;
 *  2. lista „functie → permisiune” tinuta in depozit e cea din cod: o permisiune schimbata se vede intr-un rand;
 *  3. pentru fiecare rol si fiecare functie, „are voie” sau „e refuzat” iese exact cum spune matricea, cu poarta
 *     adevarata chemata pe o baza in memorie;
 *  4. poarta si baza spun acelasi lucru: o scriere facuta cu drepturile omului, intr-o functie deschisa membrilor, e
 *     deschisa si in baza pentru aceeasi permisiune (altfel n-ar scrie nimic si n-ar spune nimic).
 */

const RADACINA = process.cwd();
const INTRARI = cerinteleDinCod(RADACINA);
const LISTA = listaDinCod(RADACINA);
puneScriitorulDeJurnal(null);

const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8").replace(/\r\n/g, "\n");

/** Exceptia unei intrari fara poarta, sau `null` daca n-are niciuna. */
function exceptia(x: IntrareCod): { fel: NumeFel; regula: FelExceptie } | null {
  let fel: NumeFel | undefined;
  if (x.fel === "actiune") fel = ACTIUNI_EXCEPTATE[cheiaIntrarii(x)];
  else if (x.fel === "pagina") fel = PAGINI_EXCEPTATE[x.fisier];
  else fel = RUTE_EXCEPTATE.find((r) => r.tipar.test(x.fisier))?.fel;
  return fel ? { fel, regula: FELURI_EXCEPTIE[fel] } : null;
}

// ───────────────────────────── 1. poarta sau exceptie ─────────────────────────────

test("recensamant: cate functii, rute si pagini trec prin poarta", () => {
  const cate = (fel: string, cuPoarta: boolean) => INTRARI.filter((x) => x.fel === fel && (x.cerinte.length > 0) === cuPoarta).length;
  /* Numere care se pot doar mari prin poarta: o functie noua fara poarta trebuie sa apara pe lista de exceptii. */
  assert.ok(INTRARI.length > 1100, `am citit doar ${INTRARI.length} intrari: cititorul nu mai gaseste fisierele`);
  assert.ok(cate("actiune", true) >= 716, `actiuni prin poarta: ${cate("actiune", true)}`);
  assert.ok(cate("ruta", true) >= 37, `rute prin poarta: ${cate("ruta", true)}`);
  assert.ok(cate("pagina", true) >= 90, `pagini prin poarta: ${cate("pagina", true)}`);
});

test("⚠⚠ nicio functie fara poarta si fara exceptie scrisa", () => {
  const fara = INTRARI.filter((x) => x.cerinte.length === 0 && !exceptia(x)).map((x) => `${cheiaIntrarii(x)} (${x.fel})`);
  assert.deepEqual(
    fara,
    [],
    "O functie exportata dintr-un fisier „use server”, o ruta sau o pagina a panoului nu cheama poarta. Cheam-o cu "
    + "`magazinulMeu(supabase, user.id, magazin, \"<permisiunea>\")` din `@/lib/acces/magazin`. Daca functia chiar nu "
    + "tine de un magazin (vitrina, contul omului, platforma, un webhook), pune-o in `src/lib/acces/exceptii-poarta.ts`, "
    + "cu felul ei.",
  );
});

test("⚠ o exceptie are si dovada ei: paza pe care o numeste chiar e in functie", () => {
  const faraDovada: string[] = [];
  for (const x of INTRARI) {
    if (x.cerinte.length > 0) continue;
    const e = exceptia(x);
    if (!e || !("dovada" in e.regula) || !e.regula.dovada) continue;
    if (!e.regula.dovada.test(x.corp)) faraDovada.push(`${cheiaIntrarii(x)}: exceptata ca „${e.fel}”, dar nu gasesc ${e.regula.dovada}`);
  }
  assert.deepEqual(faraDovada, []);
});

test("⚠ lista exceptiilor nu tine randuri moarte si nu excepteaza ce trece deja prin poarta", () => {
  const dupaCheie = new Map(INTRARI.map((x) => [cheiaIntrarii(x), x]));
  const moarte: string[] = [];
  for (const cheie of [...Object.keys(ACTIUNI_EXCEPTATE), ...Object.keys(PAGINI_EXCEPTATE)]) {
    const x = dupaCheie.get(cheie);
    if (!x) moarte.push(`${cheie}: nu mai exista`);
    else if (x.cerinte.length > 0) moarte.push(`${cheie}: trece prin poarta (${x.cerinte.join(SI)}), nu mai e exceptie`);
  }
  for (const regula of RUTE_EXCEPTATE) {
    const prinse = INTRARI.filter((x) => x.fel === "ruta" && regula.tipar.test(x.fisier));
    if (prinse.length === 0) moarte.push(`${regula.tipar}: nu mai prinde nicio ruta`);
  }
  assert.deepEqual(moarte, []);
  /* O ruta care trece prin poarta si e prinsa si de o regula de exceptie: regula e prea larga. */
  const sub = INTRARI.filter((x) => x.fel === "ruta" && x.cerinte.length > 0 && RUTE_EXCEPTATE.some((r) => r.tipar.test(x.fisier))).map(cheiaIntrarii);
  assert.deepEqual(sub, []);
});

test("⚠⚠ nicio actiune de server nu-si primeste cerinta de la browser", () => {
  /*
   * Ajutatoarele dintr-un fisier primesc `cerinta` ca prim parametru. O functie EXPORTATA dintr-un fisier „use server”
   * e un capat chemabil din browser cu orice argumente: daca ar primi ea cerinta, omul si-ar alege singur permisiunea.
   */
  const vinovate = INTRARI
    .filter((x) => x.fel !== "pagina")
    .filter((x) => /^[^{]*?\(\s*cerinta\s*[:?,)]/.test(x.corp) || /^[^{]*?[(,]\s*cerinta\s*:\s*Cerinta\b/.test(x.corp.slice(0, x.corp.indexOf("{") + 1)))
    .map(cheiaIntrarii);
  assert.deepEqual(vinovate, []);
});

test("ajutatoarele din alte fisiere care cheama poarta fac chiar ce spune tabelul lor", () => {
  for (const [nume, a] of Object.entries(AJUTATOARE_CU_POARTA)) {
    assert.ok(existsSync(path.join(RADACINA, a.fisier)), `${a.fisier} nu mai exista`);
    const s = citeste(a.fisier);
    const inceput = s.search(new RegExp(`export (?:async function|const) ${nume}\\b`));
    assert.ok(inceput >= 0, `${a.fisier} nu mai exporta ${nume}`);
    const urmatoarea = s.indexOf("\nexport ", inceput + 10);
    const corp = s.slice(inceput, urmatoarea < 0 ? undefined : urmatoarea);
    if (a.dovada) {
      assert.match(corp, a.dovada, `${nume}: nu mai face ce spune randul lui`);
    } else if (typeof a.cerinta === "string") {
      /* Cerinta fixa: ajutatorul o da chiar el portii (direct, sau printr-un alt ajutator cunoscut, ca pagina de chat). */
      const scrisa = /^[A-Z_]+$/.test(a.cerinta) ? a.cerinta : `"${a.cerinta}"`;
      assert.ok(corp.includes(scrisa), `${nume}: nu mai cere ${a.cerinta}`);
    } else {
      /* Cerinta vine de la cel care cheama: e parametrul functiei si ajunge neschimbata la poarta. */
      assert.match(corp, /\bcerinta\b[^\n]*Cerinta/, `${nume}: nu mai are parametrul „cerinta”`);
      assert.match(corp, /magazinul(?:Meu|MeuSauNimic|Curent)\([^\n]*\bcerinta\b/, `${nume}: cerinta nu mai ajunge la poarta`);
      if (a.cerinta.implicit) assert.ok(corp.includes(`cerinta: Cerinta = "${a.cerinta.implicit}"`), `${nume}: cerinta implicita s-a schimbat`);
    }
  }
});

// ───────────────────────────── 2. lista scrisa e cea din cod ─────────────────────────────

test("⚠⚠ lista „functie → permisiune” din depozit e la zi cu codul", () => {
  const scrisa = citeste("src/lib/acces/permisiuni-pe-functii.json");
  assert.equal(
    scrisa,
    textulListei(LISTA),
    "Permisiunea unei functii s-a schimbat, sau a aparut ori a disparut una. Uita-te la diferenta, apoi: npm run permisiuni-functii -- --scrie",
  );
  const faraPoarta = INTRARI.filter((x) => x.cerinte.length === 0);
  const exceptate = {
    actiuni: faraPoarta.filter((x) => x.fel === "actiune").length,
    rute: faraPoarta.filter((x) => x.fel === "ruta").length,
    pagini: faraPoarta.filter((x) => x.fel === "pagina").length,
  };
  assert.equal(citeste("docs/magazine-si-roluri/PERMISIUNI-PE-FUNCTII.md"), rezumatulListei(LISTA, exceptate), "rezumatul de citit a ramas in urma");
});

test("fiecare cerinta din lista numeste permisiuni care exista; cele socotite la rulare sunt exact cele descrise", () => {
  const calculate: string[] = [];
  for (const [cheie, cerinta] of Object.entries(LISTA.functii)) {
    for (const text of cerinta.split(SI)) {
      assert.ok(!text.startsWith("(") || text === CALCULATA, `${cheie}: cerinta „${text}” nu s-a putut citi din cod`);
      if (text === CALCULATA) calculate.push(cheie);
      else assert.doesNotThrow(() => cerintaDinText(text), `${cheie}: ${text}`);
    }
  }
  assert.deepEqual([...new Set(calculate)].sort(), Object.keys(CERINTE_CALCULATE).sort());
  for (const [cheie, c] of Object.entries(CERINTE_CALCULATE)) {
    assert.ok(c.pot.length >= 2, `${cheie}: o cerinta socotita la rulare alege intre macar doua`);
    for (const p of c.pot) assert.doesNotThrow(() => cerintaDinText(p));
  }
});

test("paginile panoului: fiecare cere o vedere a modulului ei, niciuna o fapta", () => {
  /*
   * O pagina se DESCHIDE cu o vedere (sau, la editoare si formulare de adaugare, cu permisiunea de a edita, fiindca
   * modulul n-are alta). Faptele se cer la apasare, in actiune. O pagina care ar cere, de pilda, `comenzi.anuleaza`
   * ar ascunde lista de comenzi de cine are voie doar s-o vada.
   */
  const pagini = INTRARI.filter((x) => x.fel === "pagina" && x.cerinte.length > 0);
  const ciudate: string[] = [];
  for (const p of pagini) {
    for (const text of p.cerinte) {
      const c = cerintaDinText(text);
      if (c === null) { ciudate.push(`${p.fisier}: cerinta socotita la rulare`); continue; }
      for (const perm of permisiunileCerintei(c)) {
        if (!/\.(vede|editeaza|import|stoc|administreaza)$/.test(perm)) ciudate.push(`${p.fisier}: ${perm}`);
      }
    }
  }
  assert.deepEqual(ciudate, []);
  /* Cadrul si pagina de acasa se deschid oricarui om din echipa: ce vede in ele hotaraste permisiunea fiecarei bucati. */
  assert.equal(LISTA.functii["src/app/(dashboard)/dashboard/page.tsx"], "ORICE_MEMBRU");
  assert.equal(LISTA.functii["src/app/(dashboard)/dashboard/orders/page.tsx"], "comenzi.vede");
  assert.equal(LISTA.functii["src/app/(dashboard)/dashboard/products/page.tsx"], "produse.vede");
  /* Setarile au si contul omului, si echipa, si jurnalul: se deschid oricui, iar sectiunile se aleg dupa rol (E8). */
  assert.equal(LISTA.functii["src/app/(dashboard)/dashboard/settings/page.tsx"], "ORICE_MEMBRU");
});

test("⚠ deschiderea unei pagini nu se scrie in jurnal, iar drumul paginilor nu e folosit pentru fapte", () => {
  /*
   * Jurnalul il scrie poarta, la orice trecere cu o cerinta de fapta. Zece pagini se deschid cu o astfel de cerinta
   * (editorul, „Produs nou”, importul): deschiderea lor nu e o fapta. Prins in browser (E8): un manager a deschis
   * editorul si jurnalul a scris „pagini.editeaza”. De atunci „magazinul curent” (drumul paginilor) nu mai scrie, iar
   * o pagina care trece pe alt drum spune singura `deschidere: true`.
   */
  const eFaptaInText = (text: string) => {
    const c = cerintaDinText(text);
    return c !== null && c !== "membru" && permisiunileCerintei(c).length > 0 && permisiunileCerintei(c).every((x) => !x.endsWith(".vede"));
  };
  const paginiCuFapta = INTRARI.filter((x) => x.fel === "pagina" && x.cerinte.some(eFaptaInText));
  assert.ok(paginiCuFapta.length >= 9, `pagini care se deschid cu o permisiune de fapta: ${paginiCuFapta.length}`);
  const scriuLaDeschidere: string[] = [];
  for (const pagina of paginiCuFapta) {
    /* Chemarile portii din pagina, altele decat „magazinul curent”: fiecare trebuie sa spuna ca e o deschidere. */
    const peAltDrum = [...pagina.corp.matchAll(/\b(magazinulMeu|magazinulMeuSauNimic|magazinulCuCalitate)\(([^;]*);/g)];
    for (const m of peAltDrum) {
      if (/"[a-z.]+\.vede"|ORICE_MEMBRU|VEDE_[A-Z_]+/.test(m[2])) continue;
      if (!/\{ deschidere: true \}/.test(m[2])) scriuLaDeschidere.push(`${pagina.fisier}: ${m[1]}(...) fara { deschidere: true }`);
    }
  }
  assert.deepEqual(scriuLaDeschidere, []);

  /* Invers: o actiune ori o ruta care ar cere o fapta prin „magazinul curent” ar pierde randul ei din jurnal. */
  const peDrumulPaginilor = INTRARI.filter((x) => x.fel !== "pagina" && /\bmagazinulCurent(Cu)?\(/.test(x.corp) && x.cerinte.some(eFaptaInText))
    .map((x) => cheiaIntrarii(x));
  assert.deepEqual(peDrumulPaginilor, []);
  const curent = citeste("src/lib/acces/magazin-curent.ts");
  assert.match(curent, /const DESCHIDERE = \{ deschidere: true \} as const;/);
  assert.equal((curent.match(/, DESCHIDERE\)/g) ?? []).length, 2, "amandoua chemarile portii din „magazinul curent” sunt deschideri");
});

/*
 * Paginile care NU il intorc pe om cand poarta ii refuza magazinul, fiecare cu motivul. Restul il duc in panou
 * (`redirect("/dashboard")`), la deschiderea unui magazin, sau raspund „negasit”.
 */
const PAGINI_FARA_INTOARCERE: Readonly<Record<string, string>> = {
  "src/app/(dashboard)/layout.tsx": "cadrul: fara magazin deseneaza panoul gol, iar pagina hotaraste unde il duce pe om",
  "src/app/(dashboard)/dashboard/settings/page.tsx":
    "are si setarile CONTULUI (nume, parola), ale oricui; fara voie la setarile magazinului, datele lui raman goale",
  "src/app/(dashboard)/dashboard/features/hontrio/autorizare/page.tsx":
    "spune pe ecran ca omul nu e intr-un magazin in care poate conecta integrari",
  "src/app/(dashboard)/dashboard/suport/page.tsx":
    "tichetele sunt ale omului; lista magazinelor despre care poate scrie suportului poate fi goala",
};

test("⚠⚠ o pagina careia poarta ii refuza magazinul il intoarce pe om, nu se deseneaza goala de date", () => {
  /*
   * Gasit in browser la etapa E7, cu o sesiune de operator de comenzi: lista de integrari si pagina Stripe se desenau
   * si fara magazin (poarta il refuzase), fiindca nu intrebau deloc daca l-au primit. Un om fara voie la integrari
   * vedea pagina, goala de date, in loc sa fie intors in panou.
   */
  const INTOARCE = /redirect\("\/dashboard"\)|redirect\("\/onboarding\/details"\)|notFound\(\)/;
  /* Cele patru pagini de chat doar deseneaza `PaginaSuport`, care intoarce ea omul: se judeca dupa textul ei. */
  const paginaDeChat = citeste("src/components/dashboard/suport/PaginaSuport.tsx");
  assert.match(paginaDeChat, /if \(!business\) redirect\("\/dashboard"\);/);
  const neintoarse = INTRARI
    .filter((x) => x.fel === "pagina" && x.cerinte.length > 0 && !(x.fisier in PAGINI_FARA_INTOARCERE))
    .filter((x) => !INTOARCE.test(x.corp) && !/<PaginaSuport /.test(x.corp))
    .map((x) => x.fisier);
  assert.deepEqual(neintoarse, []);
  for (const fisier of Object.keys(PAGINI_FARA_INTOARCERE)) {
    const x = INTRARI.find((i) => i.fisier === fisier);
    assert.ok(x && x.cerinte.length > 0, `${fisier}: nu mai e o pagina care trece prin poarta`);
  }
});

test("⚠⚠ meniul si paginile cer acelasi lucru: o legatura din meniu nu duce la o pagina care il intoarce pe om", () => {
  /*
   * Meniul ascunde ce omul nu poate deschide, dupa cerinta scrisa pe fiecare intrare (`navigatie-panou.ts`). Pagina
   * cere la poarta cerinta EI. Daca cele doua ar spune lucruri diferite, omul ar vedea o legatura care il intoarce in
   * panou, sau n-ar vedea una spre o pagina la care are voie.
   */
  const deComparat = (c: Cerinta): string => (typeof c === "string" && c.includes(".") ? c : Array.isArray(c) ? [...c].sort().join("|") : String(c));
  let comparate = 0;
  for (const intrare of MENIU_PANOU) {
    for (const { href, cerinta } of intrare.children ?? [intrare]) {
      assert.ok(cerinta, `${href}: fara cerinta in meniu`);
      const aPaginii = LISTA.functii[`src/app/(dashboard)${href}/page.tsx`];
      assert.ok(aPaginii, `${href}: pagina nu trece prin poarta`);
      const cititaDinPagina = cerintaDinText(aPaginii);
      assert.ok(cititaDinPagina !== null, `${href}: cerinta paginii e socotita la rulare`);
      assert.equal(deComparat(cititaDinPagina), deComparat(cerinta), `${href}: meniul si pagina cer lucruri diferite`);
      comparate++;
    }
  }
  assert.ok(comparate >= 21, `am comparat doar ${comparate} intrari`);
});

// ───────────────────────────── 3. rol × functie, cu poarta adevarata ─────────────────────────────

const A = "src/lib/actions/";

test("⚠⚠ ROL × FUNCTIE: pentru fiecare rol si fiecare functie, poarta raspunde exact ce spune matricea", async () => {
  /* Un magazin cu cate un membru pe fiecare rol de sistem. */
  const b = bazaAbonamente();
  await contNou(b, "proprietar");
  const magazin = await magazinNou(b, "proprietar");
  for (const rol of ROLURI_DE_SISTEM) {
    await contNou(b, rol.cheie);
    await membruNou(b, magazin, rol.cheie, await rolNou(b, { cheie: rol.cheie, nume: rol.nume, permisiuni: [...rol.permisiuni] }));
  }

  /* Poarta ADEVARATA, chemata o data pentru fiecare cerinta diferita din cod si fiecare rol. */
  const cerinteDiferite = new Set<string>();
  for (const [cheie, cerinta] of Object.entries(LISTA.functii)) {
    for (const text of cerinta.split(SI)) {
      if (text === CALCULATA) for (const p of CERINTE_CALCULATE[cheie].pot) cerinteDiferite.add(p);
      else cerinteDiferite.add(text);
    }
  }
  assert.ok(cerinteDiferite.size >= 60, `doar ${cerinteDiferite.size} cerinte diferite`);
  const laPoarta = new Map<string, boolean>();
  for (const text of cerinteDiferite) {
    const cerinta = cerintaDinText(text) as Cerinta;
    for (const rol of ROLURI_DE_SISTEM) {
      const r = await magazinulMeuSauNimic(client(b), rol.cheie, magazin, cerinta);
      const trecut = r.data !== null;
      laPoarta.set(`${rol.cheie}|${text}`, trecut);
      /* Asteptarea, luata direct din lista rolului (matricea), nu din regula de trecere a portii. */
      const are = new Set<string>(rol.permisiuni);
      const dupaMatrice = text === "ORICE_MEMBRU" ? true : text === "DOAR_PROPRIETARUL" ? false : permisiunileCerintei(cerinta).some((p) => are.has(p));
      assert.equal(trecut, dupaMatrice, `${rol.nume} · ${text}`);
      assert.equal(trece(calitateaRolului(rol.cheie), cerinta), dupaMatrice, `regula de trecere · ${rol.nume} · ${text}`);
    }
    /* Proprietarul trece de orice. */
    assert.ok((await magazinulMeuSauNimic(client(b), "proprietar", magazin, cerinta)).data, `proprietar · ${text}`);
  }

  /* Fiecare functie, pentru fiecare rol: hotararea iesita din raspunsurile portii e cea numarata in lista scrisa. */
  let verificate = 0;
  for (const rol of ROLURI_DE_SISTEM) {
    const numar = { are: 0, refuzat: 0, depinde: 0 };
    for (const [cheie, cerinta] of Object.entries(LISTA.functii)) {
      const raspunsuri: boolean[] = [];
      for (const text of cerinta.split(SI)) {
        const texte = text === CALCULATA ? [...CERINTE_CALCULATE[cheie].pot] : [text];
        for (const t of texte) raspunsuri.push(laPoarta.get(`${rol.cheie}|${t}`) ?? false);
      }
      const hotarare: Hotarare = raspunsuri.every(Boolean) ? "are" : raspunsuri.some(Boolean) ? "depinde" : "refuzat";
      assert.equal(hotarare, hotarareaPentru(calitateaRolului(rol.cheie), cheie, cerinta), `${rol.nume} · ${cheie}`);
      numar[hotarare]++;
      verificate++;
    }
    assert.deepEqual(numar, LISTA.roluri[rol.cheie], `${rol.nume}: numaratoarea din lista scrisa`);
  }
  assert.equal(verificate, ROLURI_DE_SISTEM.length * Object.keys(LISTA.functii).length);
});

test("⚠⚠ fluxurile principale, spuse de mana: ce poate si ce nu poate fiecare rol", () => {
  /*
   * Lista de mai sus e generata; aici stau, scrise de mana, raspunsurile care conteaza cel mai mult. Daca harta
   * permisiunilor pe functii se strica (o emitere de AWB ajunge la „integrari”, o rambursare la „editeaza”), pica aici
   * cu numele omului si al functiei.
   */
  const lista: ListaScrisa = LISTA;
  const poate = (rol: string, cheie: string): Hotarare => {
    const cerinta = lista.functii[cheie];
    assert.ok(cerinta, `nu gasesc ${cheie} in lista`);
    return hotarareaPentru(calitateaRolului(rol), cheie, cerinta);
  };
  const ROLURI = ["administrator", "manager", "agent-vanzari", "responsabil-produse", "operator-comenzi"];
  const asteptat = (cheie: string, cuVoie: string[], depinde: string[] = []) => {
    for (const rol of ROLURI) {
      const h = poate(rol, cheie);
      const vrut: Hotarare = cuVoie.includes(rol) ? "are" : depinde.includes(rol) ? "depinde" : "refuzat";
      assert.equal(h, vrut, `${rol} · ${cheie}`);
    }
  };
  const COMENZI = ["administrator", "manager", "agent-vanzari", "operator-comenzi"];
  const TOTI = ROLURI;

  // comanda: o vede cine lucreaza cu comenzile; o editeaza la fel; o anuleaza doar administratorul si managerul
  asteptat("src/app/(dashboard)/dashboard/orders/page.tsx", COMENZI);
  asteptat(`${A}order.actions.ts::updateOrderDetails`, COMENZI);
  asteptat(`${A}order.actions.ts::updateOrder`, ["administrator", "manager"], ["agent-vanzari", "operator-comenzi"]);
  asteptat(`${A}order.actions.ts::deleteOrder`, ["administrator", "manager"]);
  asteptat(`${A}export-comenzi.actions.ts::exportaComenzileAction`, ["administrator", "manager"]);
  // AWB si factura: toti cei patru; cheile curierului si ale facturarii, doar administratorul
  asteptat(`${A}dpd.actions.ts::createDpdShipmentAction`, COMENZI);
  asteptat(`${A}bulk-orders.actions.ts::bulkGenerateAwbs`, COMENZI);
  asteptat(`${A}smartbill.actions.ts::generateOrderInvoice`, COMENZI);
  asteptat(`${A}fgo.actions.ts::maybeAutoGenerateInvoice`, COMENZI);
  asteptat(`${A}dpd.actions.ts::saveDpdConfig`, ["administrator"]);
  asteptat(`${A}store.actions.ts::updateSmartbillConfig`, ["administrator"]);
  // banii inapoi la client
  asteptat(`${A}netopia.actions.ts::rambourseazaPrinNetopia`, ["administrator", "manager"]);
  // retururi: operatorul le gestioneaza, agentul doar le vede
  asteptat("src/app/(dashboard)/dashboard/returns/page.tsx", COMENZI);
  asteptat(`${A}return.actions.ts::updateReturnStatus`, ["administrator", "manager", "operator-comenzi"]);
  // produs: il editeaza si il sterge cine tine catalogul; agentul si operatorul doar il vad
  asteptat("src/app/(dashboard)/dashboard/products/page.tsx", TOTI);
  asteptat(`${A}product.actions.ts::updateProduct`, ["administrator", "manager", "responsabil-produse"]);
  asteptat(`${A}product.actions.ts::deleteProduct`, ["administrator", "manager", "responsabil-produse"]);
  asteptat(`${A}import.actions.ts::startImport`, ["administrator", "manager", "responsabil-produse"]);
  // listarile pe marketplace-uri: cine tine catalogul sau integrarile; conectarea, doar administratorul
  asteptat(`${A}emag.actions.ts::trimiteAcumPeEmag`, ["administrator", "manager", "responsabil-produse"]);
  asteptat(`${A}emag.actions.ts::connectEmag`, ["administrator"]);
  asteptat(`${A}emag.actions.ts::emiteAwbEmag`, COMENZI);
  // discount si oferta
  asteptat(`${A}discount.actions.ts::createDiscount`, ["administrator", "manager"]);
  asteptat(`${A}offer.actions.ts::createOffer`, ["administrator", "manager", "responsabil-produse"]);
  // clienti: exportul si stergerea
  asteptat(`${A}customer-manage.actions.ts::adaugaClient`, ["administrator", "manager", "agent-vanzari"]);
  asteptat(`${A}customer-manage.actions.ts::anonimizeazaClienti`, ["administrator"]);
  // designul, setarile, abonamentul: doar administratorul
  asteptat(`${A}store-design.actions.ts::publishDesign`, ["administrator"]);
  asteptat(`${A}store.actions.ts::updateVatSettings`, ["administrator"]);
  asteptat("src/app/api/stripe/portal/route.ts::POST", ["administrator"]);
  asteptat("src/app/api/domains/connect/route.ts::POST", ["administrator"]);
  // SMS: administratorul si managerul
  asteptat(`${A}sms.actions.ts::creeazaCampanie`, ["administrator", "manager"]);
  // un magazin nou il deschide doar omul pentru el insusi: nu tine de niciun rol
  asteptat(`${A}business.actions.ts::createBusiness`, []);
  // cadrul panoului si comutatorul de magazin: orice om din echipa
  asteptat("src/app/(dashboard)/dashboard/page.tsx", TOTI);
  asteptat(`${A}magazin-curent.actions.ts::alegeMagazinul`, TOTI);
});

// ───────────────────────────── 4. poarta si baza spun acelasi lucru ─────────────────────────────

/*
 * Scrierile revazute de mana: locuri in care regula mecanica de mai jos nu poate citi destul din sursa. Fiecare cu
 * motivul pentru care e in ordine. Cheia: `fisier::functie|tabel.comanda`.
 */
const SCRIERI_REVAZUTE: Readonly<Record<string, string>> = {
  [`${A}product.actions.ts::bulkProductAction|products.delete`]:
    "stergerea se face doar pe ramura `delete`, care a cerut `produse.sterge` la poarta",
  [`${A}media.actions.ts::getMediaPageData|media_library.insert`]:
    "auto-repararea bibliotecii la deschiderea paginii: la cine doar vede, baza o refuza si pagina merge mai departe (rezultatul nu se asteapta)",
  [`${A}store-design.actions.ts::saveDesignDraft|store_settings.update`]: "`writeSettings`: coloanele designului, toate deschise cu `design.editeaza`",
  [`${A}store-design.actions.ts::publishDesign|store_settings.update`]: "`writeSettings`: coloanele designului si `page_content`, deschise cu `design.editeaza`",
  [`${A}store-design.actions.ts::discardDesignDraft|store_settings.update`]: "`writeSettings`: ciorna designului",
  [`${A}store-design.actions.ts::aplicaTema|store_settings.update`]: "`writeSettings`: coloanele designului si `page_content`",
  [`${A}store-design.actions.ts::puneLaLocDesignulDeDinainte|store_settings.update`]: "`writeSettings`: coloanele designului si `page_content`",
  [`${A}store-design.actions.ts::stergeDateleDemo|store_settings.update`]: "`writeSettings`: coloanele designului si `page_content`",
  [`${A}curiera.actions.ts::disconnectCuriera|store_settings.update`]: "o singura coloana, `curiera_config`, numita printr-o constanta",
  [`${A}epacket.actions.ts::disconnectEpacket|store_settings.update`]: "o singura coloana, `epacket_config`, numita printr-o constanta",
  [`${A}store.actions.ts::updateVatSettings|store_settings.update`]: "coloanele de TVA, adunate intr-un obiect: toate cer `setari.vanzare.editeaza`",
  [`${A}store.actions.ts::updateShippingConfig|store_settings.update`]: "coloanele de livrare, adunate intr-un obiect: toate cer `setari.vanzare.editeaza`",
  /* PayU (05.12.2026), IN ASTEPTARE: `payu_config` nu e inca in schema de referinta, deci nici in `COLOANE_SETARI`.
     O deschide pentru `integrari.administreaza` chiar migratia `docs/plati/2027-02-26-payu.sql` (peticeste
     `setari_permisiunile_coloanei`); fara ea, declansatorul `setari_pazeste_coloanele` arunca 42501, nu tace. La
     lansare coloana intra in harta, randurile astea raman nefolosite si proba de mai jos cere scoaterea lor. */
  [`${A}payu.actions.ts::salveazaConfigPayu|store_settings.update`]: "`payu_config`, deschisa membrilor cu `integrari.administreaza` de migratia PayU in asteptare",
  [`${A}payu.actions.ts::deconecteazaPayu|store_settings.update`]: "`payu_config`, deschisa membrilor cu `integrari.administreaza` de migratia PayU in asteptare",
  /* Viva (05.12.2026), IN ASTEPTARE, ca PayU: `viva_config` o deschide pentru `integrari.administreaza` migratia
     `docs/plati/2027-02-28-viva.sql`. La lansare coloana intra in harta, iar randurile astea se scot. */
  [`${A}viva.actions.ts::salveazaConfigViva|store_settings.update`]: "`viva_config`, deschisa membrilor cu `integrari.administreaza` de migratia Viva in asteptare",
  [`${A}viva.actions.ts::deconecteazaViva|store_settings.update`]: "`viva_config`, deschisa membrilor cu `integrari.administreaza` de migratia Viva in asteptare",
};

test("⚠⚠ poarta si baza spun acelasi lucru: o scriere cu drepturile omului e deschisa membrilor pentru aceeasi permisiune", () => {
  /*
   * Un membru trece de poarta cu permisiunea P, iar functia scrie apoi cu clientul LUI. Daca baza nu deschide scrierea
   * aceea pentru P, un UPDATE sau un DELETE nu schimba niciun rand si nu da nicio eroare: functia raspunde „salvat”.
   * Regula: pentru macar una dintre cerintele functiei, FIECARE permisiune a ei deschide scrierea in baza.
   */
  const CAMP = { insert: ["adauga"], update: ["modifica"], delete: ["sterge"], upsert: ["adauga", "modifica"] } as const;
  const probleme: string[] = [];
  const revazuteFolosite = new Set<string>();

  for (const x of INTRARI) {
    if (x.cerinte.length === 0 || x.scrieri.length === 0) continue;
    const cheie = cheiaIntrarii(x);
    /* Cerintele functiei, ca liste de permisiuni. „Orice membru” si „doar proprietarul” nu numesc niciuna. */
    const cerinte: Array<{ text: string; permisiuni: readonly string[] | null }> = x.cerinte.map((text) => {
      if (text === CALCULATA) return { text, permisiuni: CERINTE_CALCULATE[cheie]?.pot ?? [] };
      const c = cerintaDinText(text) as Cerinta;
      return { text, permisiuni: text === "DOAR_PROPRIETARUL" ? null : permisiunileCerintei(c) };
    });
    if (cerinte.every((c) => c.permisiuni === null)) continue; // doar proprietarul: baza il lasa oricum

    for (const s of x.scrieri) {
      const semn = `${cheie}|${s.tabel}.${s.comanda}`;
      /** Permisiunile care deschid scrierea in baza; `null` = nu e deschisa membrilor deloc; `undefined` = nu se poate citi. */
      let deschisa: readonly string[] | null | undefined;
      if (s.tabel === "store_settings") {
        if (s.comanda === "insert") continue; // randul exista de la crearea magazinului: ramura e o plasa pentru proprietar
        if (s.coloane === null) deschisa = undefined;
        else {
          const coloane = s.coloane.filter((c) => c !== "updated_at" && c !== "business_id");
          /* O coloana care nu e in harta o scrie doar proprietarul. */
          const liste: Array<readonly string[] | null> = coloane.map((c) => (c in COLOANE_SETARI ? COLOANE_SETARI[c] : null));
          deschisa = liste.includes(null) ? null : PERMISIUNI_COMUNE(liste as ReadonlyArray<readonly string[]>);
        }
      } else if (s.tabel === "businesses") {
        deschisa = null; // in `businesses` scrie doar proprietarul; membrii, prin server, cu cheia de serviciu
      } else {
        const t = TABELE_ALE_MAGAZINULUI[s.tabel];
        if (!t) continue; // nu e un tabel al magazinului (contul omului, suportul): alta regula a bazei
        const liste = CAMP[s.comanda].map((camp) => t[camp] ?? null);
        deschisa = liste.includes(null) ? null : PERMISIUNI_COMUNE(liste as ReadonlyArray<readonly string[]>);
      }

      const deschise: readonly string[] | null = deschisa ?? null;
      const inOrdine = deschise !== null
        && cerinte.some((c) => c.permisiuni !== null && c.permisiuni.length > 0 && c.permisiuni.every((p) => deschise.includes(p)));
      if (inOrdine) continue;
      if (semn in SCRIERI_REVAZUTE) { revazuteFolosite.add(semn); continue; }
      probleme.push(`${semn} (rand ${s.linie}): functia cere ${x.cerinte.join(SI)}, iar baza ${
        deschisa === undefined ? "nu se poate citi din sursa (coloane dintr-o variabila)" : deschisa === null ? "nu deschide scrierea membrilor" : `o deschide doar cu ${deschisa.join("|")}`}`);
    }
  }
  assert.deepEqual(
    probleme,
    [],
    "O functie deschisa membrilor scrie cu drepturile omului intr-un loc pe care baza nu-l deschide pentru aceeasi "
    + "permisiune. Ori scrie cu cheia de serviciu (dupa poarta), ori deschide regula in `permisiuni-baza.ts`, ori, daca "
    + "ai revazut-o si e in ordine, pune-o in SCRIERI_REVAZUTE cu motivul.",
  );
  assert.deepEqual(Object.keys(SCRIERI_REVAZUTE).filter((k) => !revazuteFolosite.has(k)), [], "randuri revazute care nu mai sunt de trebuinta");
});

/** Permisiunile care deschid TOATE scrierile unei functii pe un tabel: cele comune tuturor listelor. */
function PERMISIUNI_COMUNE(liste: ReadonlyArray<readonly string[]>): string[] {
  if (liste.length === 0) return [];
  return liste[0].filter((p) => liste.every((l) => l.includes(p)));
}

test("⚠ nimic din panou nu mai scrie in `businesses` cu drepturile omului, in afara de crearea magazinului", () => {
  /*
   * Baza lasa doar PROPRIETARUL sa scrie in `businesses`. Un membru cu voie la setari sau la design scrie prin server:
   * poarta, apoi cheia de serviciu, pe identificatorul magazinului verificat.
   */
  const gasite = INTRARI
    .filter((x) => x.cerinte.length > 0 && x.scrieri.some((s) => s.tabel === "businesses"))
    .map((x) => `${cheiaIntrarii(x)}: ${x.scrieri.filter((s) => s.tabel === "businesses").map((s) => s.comanda).join(",")}`);
  assert.deepEqual(gasite, [`${A}business.actions.ts::createBusiness: insert,update`]);
});
