import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* ══════════════════════════════════════════════════════════════════════════
   LUCRURI CERUTE DE COMERCIANTI, LA LISTA DE PRODUSE     (30.08 – 14.11.2026)
   ══════════════════════════════════════════════════════════════════════════

   Toate vin din folosirea zilnica, nu dintr-un audit, si cele mai multe lovesc exact pe cine
   lucreaza mai incet sau se uita mai atent.

   ⚠ Pe 02.12.2026 lista a fost refacuta in asezarea „Registru” a Comenzilor
   (`components/dashboard/produse/`). Probele de aici au trecut pe fisierele noi cu ACELEASI
   reguli: forma s-a schimbat (banda de confirmare din rand a devenit fereastra, cele trei
   pictograme au devenit un meniu cu nume), rostul fiecarei reguli nu.
*/

const citeste = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n");
const pagina = citeste("src/app/(dashboard)/dashboard/products/page.tsx");
const lista = citeste("src/components/dashboard/produse/ListaProduse.tsx");
const piese = citeste("src/components/dashboard/produse/piese.tsx");
const lot = citeste("src/components/dashboard/produse/lot.tsx");
const editare = citeste("src/app/(dashboard)/dashboard/products/[productId]/edit/page.tsx");
const sigla = citeste("src/components/dashboard/SiglaMarketplace.tsx");
const formular = citeste("src/components/dashboard/ProductForm.tsx");

function faraComentarii(t: string): string {
  return t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

/* Corpul unei functii din componenta, pana la acolada ei de inchidere (doua spatii in fata). */
function corpExact(cod: string, antet: string): string {
  const i = cod.indexOf(antet);
  assert.ok(i > 0, `lipseste ${antet}`);
  const j = cod.indexOf("\n  }", i);
  assert.ok(j > i, `nu gasesc capatul lui ${antet}`);
  return cod.slice(i, j);
}

test("⚠ lista nu se remonteaza la fiecare litera scrisa in cautare", () => {
  /*
   * ═══ CINE SCRIE INCET PIERDEA FOCUSUL DUPA FIECARE LITERA ═══
   *
   * `<Suspense key={JSON.stringify(filtre)}>` cuprindea si textul cautat. Fiecare litera ajunsa la
   * server schimba cheia, React demonta toata lista, si caseta de cautare devenea alt nod DOM:
   * focusul se ducea, iar intre timp se vedea scheletul.
   *
   * ⚠ Un om care scrie repede nu simtea nimic — asteptarea de 400 ms ii aduna literele intr-o
   * singura cerere. Reclamat de un comerciant cu dificultati locomotorii: defectul lovea exact pe
   * cine scrie mai greu.
   */
  const cod = faraComentarii(pagina);
  assert.doesNotMatch(cod, /<Suspense[^>]*key=/,
    "o cheie pe `Suspense` remonteaza lista, deci arunca si caseta de cautare");
  assert.match(cod, /<Suspense fallback=/, "scheletul ramane, doar cheia pleaca");
  /* Nici lista nu primeste o cheie care sa o remonteze la schimbarea filtrelor. */
  assert.doesNotMatch(cod, /<ListaProduse\s+key=/);
});

test("⚠ dar selectia tot se goleste cand se schimba ce se vede", () => {
  /*
   * ⚠ Remontarea avea un rost adevarat: altfel raman bifate produse care nu mai sunt in lista, iar
   * actiunile pe mai multe produse, inclusiv STERGEREA, ar lucra pe ele. Rostul ramane, mijlocul
   * se schimba: selectia se goleste la desenare, cand adresa aduce alte filtre ori alta pagina.
   */
  const cod = faraComentarii(lista);
  assert.match(cod, /const semnaturaFiltre = JSON\.stringify\(filtre\);/,
    "nu se urmareste schimbarea filtrelor");
  assert.ok(cod.includes("if (semnaturaFiltre !== semnaturaVazuta) {\n    setSemnaturaVazuta(semnaturaFiltre);\n    golesteSelectia();\n  }"),
    "la schimbarea filtrelor selectia trebuie golita, altfel se lucreaza pe produse nevazute");
  /* Golirea scoate si „toate paginile”: altfel selectia veche ar trece drept a listei noi. */
  assert.ok(cod.includes("const golesteSelectia = useCallback(() => { setAlese(new Set()); setToatePaginile(false); }, []);"));
  /* Si orice navigare pornita din pagina (fila, filtru, pagina) o goleste pe loc, inainte de raspuns. */
  assert.ok(cod.includes("golesteSelectia();\n    mergiLa(urmator, optiuni);"));
  /* ⚠ Actiunile lucreaza doar pe ce SE VEDE bifat, ori pe toate paginile alese anume. */
  assert.ok(cod.includes("const iduriAlese = useCallback(() => (toatePaginile ? [...alese] : alesePePagina), [toatePaginile, alese, alesePePagina]);"));
});

test("⚠ intoarcerea din editare poarta TOATE filtrele, nu doar pagina", () => {
  /*
   * ⚠ Se ducea numai `?page=`. Cine cautase ceva se intorcea dupa „Salveaza" intr-o lista
   * NEFILTRATA: la aceeasi pagina, dar cu alte produse.
   *
   * ⚠ Apoi s-au dus cinci chei din sase: lista si pagina de editare isi tineau fiecare lista ei de
   * chei, scrisa de mana, si amandoua uitasera brandul. De pe 02.12.2026 exista O SINGURA scriere
   * (`coadaFiltrelorProduse`) si o singura citire (`citesteFiltreProduse`), folosite de amandoua.
   */
  const cod = faraComentarii(lista);
  assert.ok(cod.includes("const coada = useMemo(() => coadaFiltrelorProduse(filtre), [filtre]);"));
  assert.ok(cod.includes("const adresaProdusului = useCallback((id: string) => `/dashboard/products/${id}/edit${coada ? `?${coada}` : \"\"}`, [coada]);"));
  /* Nicio a doua lista de chei scrisa de mana in componente. */
  for (const [nume, sursa] of [["lista", lista], ["piese", piese], ["lot", lot]] as const) {
    assert.doesNotMatch(faraComentarii(sursa), /p\.set\("|new URLSearchParams\(/, `${nume} isi compune singura adresa`);
  }

  /*
   * ⚠ SE DECUPEAZA CHIAR functia care scrie si cea care citeste, nu se cauta in tot fisierul: o
   * cautare larga ramane verde cand se scoate o cheie dintr-una, daca mai apare in cealalta.
   */
  const filtre = faraComentarii(citeste("src/lib/dashboard/produse-filtre.ts"));
  const functia = (antet: string) => {
    const i = filtre.indexOf(antet);
    assert.ok(i > 0, `lipseste ${antet}`);
    return filtre.slice(i, filtre.indexOf("\n}\n", i));
  };
  const scriere = functia("export function coadaFiltrelorProduse(");
  const citire = functia("export function citesteFiltreProduse(");
  for (const cheie of ["search", "cat", "stare", "stoc", "brand", "page"]) {
    assert.match(scriere, new RegExp(`p\\.set\\("${cheie}"`), `adresa de intoarcere nu poarta \`${cheie}\``);
    assert.match(citire, new RegExp(`sp\\.${cheie}\\b`), `citirea nu cunoaste \`${cheie}\``);
  }

  /* ⚠ Si pagina de editare reface adresa cu functiile listei, nu cu ale ei. */
  const ed = faraComentarii(editare);
  assert.match(ed, /function intoarcereLaLista\(/, "editarea nu reface adresa listei");
  assert.ok(ed.includes('return adresaProduselor("/dashboard/products", citesteFiltreProduse(sp));'));
  assert.doesNotMatch(ed, /page=\$\{encodeURIComponent\(page\)\}/, "forma veche ducea numai pagina");
});

test("⚠ siglele marketplace-urilor isi pastreaza raportul", () => {
  /*
   * ═══ TOATE ERAU STRIVITE INTR-UN PATRAT DE 16×16 ═══
   *
   * Niciuna nu e patrata: Trendyol 4,35:1, eMAG 3,73:1, About You 9,86:1, OLX 1,73:1. Reclamat cu
   * poza: literele ieseau lipite si ilizibile.
   */
  assert.match(sigla, /width: "auto"/, "latimea trebuie sa iasa din raport, nu sa fie impusa");
  assert.match(sigla, /object-contain/, "fara `object-contain`, un parinte tot o poate intinde");
  assert.match(sigla, /maxWidth: latimeMax/,
    "fara margine de latime, About You ar impinge butonul afara din rand");

  /*
   * ⚠ Si nicaieri nu se mai deseneaza o sigla de marketplace cu latime SI inaltime fixate. Asta e
   * chiar forma defectului, si e usor de scris din nou din obisnuinta.
   */
  for (const [nume, sursa] of [["ProductForm", formular], ["bara de selectie a produselor", lot]] as const) {
    assert.doesNotMatch(sursa, /integrations\/(olx|trendyol|emag|aboutyou)[^"]*"[^/]*className="h-\d/,
      `${nume} deseneaza o sigla cu dimensiuni fixate`);
    assert.match(sursa, /<SiglaMarketplace piata=/, `${nume} nu foloseste componenta`);
  }
});

test("⚠ publicarea e UN buton, „Publică”, care deschide marketplace-urile conectate", () => {
  /*
   * ═══ „TREBUIA SA LASI CA INAINTE, DOAR PUBLICA SI SA SE DESCHIDA” (proprietarul, 02.12.2026) ═══
   *
   * Lista veche avea cate un buton de fiecare marketplace („Publică pe OLX”, „Publică pe eMAG”...).
   * La refacere au devenit un singur buton, „Publică”, cu lista in meniu. Proprietarul a intrebat
   * de ele, eu le-am scos la vedere ca butoane cu sigla pe bara, iar el le-a vrut inapoi in meniu:
   * bara ramane scurta, iar numele si sigla fiecaruia se vad cand o deschizi.
   *
   * ⚠ Deci NU se scot din nou pe bara, oricat de „mai vizibil” ar parea.
   */
  const cod = faraComentarii(lot);
  /* Un singur loc in care se insira marketplace-urile: meniul. */
  assert.equal(cod.split("lot.piete.map(").length - 1, 1, "marketplace-urile se insira intr-un singur loc, in meniul „Publică”");
  const inceput = cod.indexOf('<DropdownMenuTrigger disabled={lot.ocupat} aria-label="Publică produsele alese pe un marketplace" className={clasa}>');
  assert.ok(inceput > 0, "butonul „Publică” trebuie sa fie pe orice latime, cu clasa obisnuita a actiunilor");
  const meniul = cod.slice(inceput, cod.indexOf("</DropdownMenu>", inceput));
  assert.ok(meniul.includes('<Actiune lat={lat} eticheta="Publică" scurt="Publică" Icon={Send} />'), "pe buton scrie doar „Publică”");
  /* In meniu, fiecare marketplace CONECTAT are sigla si numele scris, si publica la apasare. */
  assert.ok(meniul.includes("{lot.piete.map((piata) => (\n              <DropdownMenuItem key={piata} onClick={() => lot.publica(piata)}>"), "randul din meniu nu publica");
  assert.ok(meniul.includes("<SiglaMarketplace piata={piata}"), "randul din meniu n-are sigla");
  assert.ok(meniul.includes('<span className="flex-1">Publică pe {NUME_PIATA[piata]}</span>'), "randul din meniu n-are numele scris");
  /* Si nicio publicare in afara meniului: niciun buton de pe bara nu trimite direct la un marketplace. */
  assert.doesNotMatch(cod.replace(meniul, ""), /lot\.publica\(/, "publicarea a iesit din meniu");
});

test("⚠ bara de selectie publica numai unde exista o cale pe ID-uri", () => {
  /*
   * ⚠ ABOUT YOU LIPSESTE DINADINS. Caile lui in masa pornesc de la `aboutyou_listings`, deci ating
   * numai produsele care AU DEJA o listare acolo. Un buton „Publica pe About You" ar fi sarit tacut
   * exact produsele pe care le-ar bifa cineva care vrea sa le publice — chiar defectul documentat
   * la eMAG, unde „la prima folosire nu se punea nimic la rand" si mesajul dadea vina pe altceva.
   */
  const cod = faraComentarii(lista);
  assert.match(cod, /publishProductsToOlx\(idMagazin, iduri\)/, "OLX");
  assert.match(cod, /bulkPublishTrendyol\(idMagazin, iduri\)/, "Trendyol");
  assert.match(cod, /publicaSelectiaPeEmag\(idMagazin, iduri\)/, "eMAG");
  for (const [nume, sursa] of [["lista", lista], ["piese", piese], ["lot", lot]] as const) {
    assert.doesNotMatch(faraComentarii(sursa), /aboutyou|AboutYou|About You/i,
      `${nume}: About You n-are cale pe id-uri; un buton acolo ar sari tacut produsele nelistate`);
  }
  assert.ok(faraComentarii(lot).includes('export type PiataDePublicat = "olx" | "trendyol" | "emag";'));

  /* ⚠ Publicarea apare numai celui care are voie sa listeze (din E8) si numai cu un marketplace conectat. */
  assert.ok(faraComentarii(lot).includes("{lot.poate.lista && lot.piete.length > 0 && ("), "meniul de publicare nu se ascunde");
  assert.ok(cod.includes("poate: { edita: poateEdita, sterge: poateSterge, lista: poateListari },"));
  assert.ok(cod.includes("const poateListari = areVoie(calitate, SCHIMBA_LISTARI);"));
  /* ⚠ Iar fiecare marketplace intra in lista numai daca integrarea lui e chiar conectata, citit pe server. */
  const p = faraComentarii(pagina);
  assert.match(p, /trendyol_config, emag_config/, "pagina nu citeste conexiunile");
  for (const [cheie, piata] of [["olx_config", "olx"], ["trendyol_config", "trendyol"], ["emag_config", "emag"]] as const) {
    assert.ok(p.includes(`...(conectat("${cheie}") ? ["${piata}" as const] : []),`), `${piata} apare si neconectat`);
  }
  assert.ok(p.includes('!!(setari?.[cheie] as { connected?: boolean } | null)?.connected'), "se citeste altceva decat `connected`");
});

/* ══════════════════════════════════════════════════════════════════════════
   „SELECTEAZA TOT" = PAGINA CURENTA                            (24.09.2026)
   ══════════════════════════════════════════════════════════════════════════

   Cerut de comerciant: bifa din capul listei lua TOATE produsele filtrate (mii, la un magazin
   mare), desi pe ecran erau 25, iar de ea atarna actiunile in masa, inclusiv stergerea. Acum bifa
   ia pagina, iar toate paginile se aleg anume, din bara de selectie.
*/

test("⚠ bifa din capul listei selecteaza NUMAI pagina curenta", () => {
  const cod = faraComentarii(lista);
  assert.ok(cod.includes("const alegePagina = useCallback(() => { setAlese(new Set(paginaAcum.current)); setToatePaginile(false); }, []);"),
    "bifa ia id-urile paginii");
  assert.ok(cod.includes("onChange={() => (paginaIntreaga ? golesteSelectia() : alegePagina())}"), "bifa de sus face altceva decat pagina");
  assert.ok(cod.includes("const paginaIntreaga = iduriPagina.length > 0 && alesePePagina.length === iduriPagina.length;"),
    "bifa se aprinde dupa pagina, nu dupa „toate paginile”");
  assert.equal((lista.match(/aria-label="Selectează produsele de pe pagina curentă"/g) ?? []).length, 1,
    "bifa de sus spune ca e pagina");
  /* Id-urile tuturor paginilor se cer intr-un singur loc, si nu din bifa. */
  assert.equal((cod.match(/idurileProduselorFiltrate\(/g) ?? []).length, 1);
});

test("⚠ toate paginile se aleg anume, din bara, iar un raspuns intarziat nu bifeaza lista veche", () => {
  const cod = faraComentarii(lista);
  const toate = cod.slice(cod.indexOf("const alegeToatePaginile = useCallback(async () => {"), cod.indexOf("}, [semnaturaFiltre, idMagazin, filtre]);"));
  assert.match(toate, /idurileProduselorFiltrate\(idMagazin, filtre\)/);
  assert.match(toate, /if \(semnaturaAcum\.current !== ceruta\) return;/,
    "filtrele schimbate cat astepta: raspunsul ar fi bifat produse nevazute");
  assert.ok(toate.indexOf("semnaturaAcum.current !== ceruta") < toate.indexOf("setAlese("));
  assert.ok(toate.indexOf("setAlese(new Set(r.ids));") < toate.indexOf("setToatePaginile(true);"));

  /* Butonul din bara: intai pagina, apoi toate paginile, apoi inapoi la pagina. Numarul e al filtrului. */
  const bara = faraComentarii(lot);
  assert.ok(bara.includes("? { lung: `Alege toate cele ${lot.totalFiltru.toLocaleString(\"ro-RO\")}`, scurt: `Toate ${lot.totalFiltru.toLocaleString(\"ro-RO\")}`, fa: lot.alegeToatePaginile }"));
  assert.ok(bara.includes("const maiMultePagini = lot.totalFiltru > lot.pePagina;"));
  /* O bifa scoasa de mana nu mai lasa selectia sa se numeasca „toate paginile”: ramane pagina de pe ecran. */
  const comuta = cod.slice(cod.indexOf("const comuta = useCallback((id: string) => {"), cod.indexOf("const alegePagina"));
  assert.match(comuta, /setToatePaginile\(false\);/);
  assert.match(comuta, /new Set\(paginaAcum\.current\.filter\(\(x\) => inainte\.has\(x\)\)\)/, "dupa o bifa scoasa de mana ar ramane alese produse nevazute");
});

/* ══════════════════════════════════════════════════════════════════════════
   „STERG SI NU SE STERGE”, „SALVEZ SI SE FACE COPIE”          (21.10.2026)
   ══════════════════════════════════════════════════════════════════════════

   Reclamat de un comerciant nou, si dovedit din jurnalele API: serverul era corect. Randul avea
   doua iconite fara text, „Duplica” PRIMA si nicio stergere. Duplicarea pornea la o apasare si
   deschidea editarea COPIEI, care arata ca originalul; omul apasa acolo „Sterge produsul” si
   stergea copia. In doua zile: 16 copii, 9 sterse la cateva secunde dupa, originalul neatins.
*/

test("⚠ copia porneste NUMAI din „Creează copia”, nu din meniul randului", () => {
  const cod = faraComentarii(lista);
  assert.equal((cod.match(/duplicateProduct\(/g) ?? []).length, 1, "copia se cheama dintr-un singur loc");
  assert.match(corpExact(cod, "function duplica(p: ProdusLista) {"), /await duplicateProduct\(p\.id, idMagazin\)/);
  /* Meniul doar CERE: ce primeste el drept „duplica” e deschiderea intrebarii, nu copia. */
  assert.ok(cod.includes("duplica: cereCopia,"));
  assert.ok(cod.includes('const cereCopia = useCallback((produs: ProdusLista) => setIntrebare({ fel: "duplica", produs }), []);'));
  assert.ok(faraComentarii(piese).includes("onClick={() => duplica(p)}"));
  /* „Creează copia” din fereastra e singurul care duplica. */
  assert.match(cod, /if \(!intrebare\) return;\s+if \(sterg\) sterge\(intrebare\.produs\);\s+else duplica\(intrebare\.produs\);/);
  assert.match(cod, /\{sterg \? "Șterge produsul" : "Creează copia"\}/);
});

test("⚠ dupa copie nu se deschide singura editarea copiei", () => {
  const corp = corpExact(faraComentarii(lista), "function duplica(p: ProdusLista) {");
  /* Singura navigare permisa e butonul din notificare, apasat de om. */
  const faraButon = corp.replace(/action: \{[^}]*\}/, "");
  assert.doesNotMatch(faraButon, /router\.push\(/, "copia navigheaza singura spre ea");
  assert.match(corp, /label: "Deschide copia", onClick: \(\) => router\.push\(adresaProdusului\(idCopie\)\)/);
  /* ⚠ Notificarile panoului dispar implicit dupa 1,8 s: „Produs duplicat” abia se vedea.
     ⚠ Se citeste durata mesajului de SUCCES: prima din functie e a erorii (12 s), si o proba
     care o citea pe aceea ramanea verde cu succesul pus inapoi pe 1,8 s. Bancul a aratat-o. */
  const succes = corp.slice(corp.indexOf("toast.success("));
  const durata = Number(succes.match(/duration: (\d+)/)?.[1] ?? 0);
  assert.ok(durata >= 5000, `mesajul despre copie sta prea putin pe ecran (${durata} ms)`);
  assert.match(corp, /originalul a rămas neschimbat/, "mesajul nu spune ca originalul n-a fost atins");
});

test("⚠ stergerea din rand cere confirmare si e chiar stergerea produsului", () => {
  const cod = faraComentarii(lista);
  assert.equal((cod.match(/deleteProduct\(/g) ?? []).length, 1, "stergerea se cheama dintr-un singur loc");
  const corp = corpExact(cod, "function sterge(p: ProdusLista) {");
  assert.match(corp, /await deleteProduct\(p\.id, idMagazin\)/);
  assert.ok(cod.includes("sterge: cereStergerea,"), "meniul sterge direct");
  assert.ok(faraComentarii(piese).includes("onClick={() => sterge(p)}"));
  /* Confirmarea scrie NUMELE: „stergi definitiv” fara nume ar lasa loc exact greselii de mai sus. */
  assert.ok(cod.includes('{sterg ? `Ștergi produsul „${intrebare?.produs.nume ?? ""}”?` : `Creezi o copie a produsului „${intrebare?.produs.nume ?? ""}”?`}'));
  /* Un produs sters nu ramane bifat pentru actiunile pe mai multe produse. */
  assert.match(corp, /n\.delete\(p\.id\)/);
});

test("⚠ „Editează” e primul rand al meniului, si fiecare actiune isi spune numele", () => {
  const cod = faraComentarii(piese);
  const meniu = cod.slice(cod.indexOf("export function MeniuProdus("), cod.indexOf("export const CardProdus"));
  const e = meniu.indexOf("Editează</>");
  const d = meniu.indexOf("Duplică");
  const s = meniu.indexOf("Șterge");
  assert.ok(e > 0 && d > e && s > d, "ordinea trebuie sa fie Editează, Duplică, Șterge");
  /* Pictogramele fara text erau chiar defectul: fiecare rand al meniului are cuvantul lui. */
  for (const text of ["Editează", "Duplică", "Dezactivează", "Activează", "Șterge"]) assert.ok(meniu.includes(text), text);
  assert.ok(meniu.includes('<DropdownMenuItem variant="destructive" disabled={ocupat} onClick={() => sterge(p)}>'));
  /*
   * Cine poate doar sa VADA produsul (agentul de vanzari) il deschide tot de aici, dar printr-un ochi care
   * spune „Vezi”: un creion ar promite o editare pe care formularul blocat n-o da (vazut in browser, pe telefon).
   */
  const doarVede = meniu.slice(meniu.indexOf("if (!poate.edita && !poate.sterge) {"), meniu.indexOf("<MeniuLaCerere"));
  assert.ok(doarVede.includes('title="Vezi produsul"'));
  assert.ok(doarVede.includes("aria-label={`Vezi produsul ${p.nume}`}"));
  assert.ok(doarVede.indexOf("<Eye ") > 0 && doarVede.indexOf("<Eye ") < doarVede.indexOf("</Link>"), "ochiul e chiar in legatura „Vezi”");
  /* Copia si activarea cer dreptul de editare, stergerea pe al ei. */
  assert.ok(meniu.includes("{poate.edita && (") && meniu.includes("{poate.sterge && ("));
  /* ⚠ O SINGURA copie a meniului, pentru fisa de telefon si pentru randul de tabel. */
  assert.equal((cod.match(/<MeniuProdus produs=\{p\} \/>/g) ?? []).length, 1, "fisa nu foloseste meniul comun");
  assert.equal((faraComentarii(lista).match(/<MeniuProdus produs=\{p\} className="ml-auto" \/>/g) ?? []).length, 1, "randul de tabel nu foloseste meniul comun");
});

test("⚠ 14.11.2026: stergerea spune ca scoate produsul si de pe marketplace, si arata calea buna", () => {
  /*
   * Un magazin si-a sters catalogul ca sa-l reimporte (12-14.11): produsele au iesit de la vanzare pe
   * Trendyol, iar ofertele eMAG au ramas fara produs, cu stocul inghetat. Nimic din fereastra de
   * stergere nu spunea asta. Acum, cu magazinul conectat, ambele confirmari o spun si trimit la
   * optiunea de import care actualizeaza in loc sa stearga.
   */
  const cod = faraComentarii(lista);
  assert.ok(cod.includes('const pieteConectate = [piete.includes("emag") ? "eMAG" : null, piete.includes("trendyol") ? "Trendyol" : null].filter(Boolean).join(" și ");'));
  /* Numele optiunii, intocmai ca pe ecranul importului: altfel omul cauta altceva decat vede. */
  const optiune = cod.match(/const OPTIUNEA_DE_ACTUALIZARE = "„([^”]+)”";/)?.[1];
  assert.ok(optiune, "lipseste numele optiunii");
  assert.ok(citeste("src/components/dashboard/import/ImportWizard.tsx").includes(`label="${optiune} (in loc sa le dublezi)"`),
    "optiunea citata nu mai e pe ecranul importului");
  /* La stergerea unui produs… */
  assert.match(cod, /\$\{pieteConectate\s*\?\s*` Dacă e pe \$\{pieteConectate\}, se scoate de la vânzare și acolo\. Ca să-l schimbi, folosește importul cu \$\{OPTIUNEA_DE_ACTUALIZARE\}/);
  /* …si la stergerea produselor alese, unde textul ajunge in fereastra barei de selectie. */
  assert.match(cod, /\? ` Cele de pe \$\{pieteConectate\} se scot de la vânzare și acolo\. Ca să schimbi produse existente, folosește importul cu \$\{OPTIUNEA_DE_ACTUALIZARE\}/, "lipseste din stergerea pe mai multe produse");
  assert.ok(faraComentarii(lot).includes("lamurire={<>Produsele dispar definitiv din catalog și nu pot fi aduse înapoi.{lot.avertismentPiete}</>}"));
});
