import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  detaliulBranduluiSters, detaliulCate, detaliulCategorieiSterse, detaliulComenziiSterse, detaliulNumelui, detaliulPlanului,
  detaliulPlatiiDeclarateAnulate, detaliulPretului, detaliulPreturilorInMasa, detaliulRambursarii,
} from "./detalii-jurnal";
import { FAPTE_CU_DETALIU, detaliileRandului, modululRandului, textulRandului } from "./etichete-jurnal";

/*
 * DETALIILE FAPTELOR SENSIBILE DIN JURNAL (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.7): pretul,
 * stergerile, exporturile si intrarea suportului Edinio.
 *
 * Doua lucruri se pazesc: ca detaliul spune adevarul (un pret neschimbat nu lasa rand, numele unui client sters nu
 * ajunge in jurnal) si ca actiunile chiar il scriu, in locul potrivit.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

test("pretul: se scrie doar cand chiar s-a schimbat, cu amandoua valorile", () => {
  assert.deepEqual(detaliulPretului("Brățară tenis", 329, 349.5), { nume: "Brățară tenis", ce: "de la 329,00 lei la 349,50 lei" });
  /* Din baza pretul vine si ca text; formularul il trimite ca numar. */
  assert.deepEqual(detaliulPretului("Inel", "189.00", 199), { nume: "Inel", ce: "de la 189,00 lei la 199,00 lei" });
  /* Neschimbat (si la a treia zecimala): niciun rand. */
  assert.equal(detaliulPretului("Inel", 189, 189), null);
  assert.equal(detaliulPretului("Inel", "189.00", 189.001), null);
  /* Un pret care nu se poate citi nu inventeaza o schimbare. */
  assert.equal(detaliulPretului("Inel", null, 189), null);
  assert.equal(detaliulPretului("Inel", 189, "abc"), null);
  assert.equal(detaliulPretului("Inel", undefined, undefined), null);
  /* Un nume foarte lung se scurteaza: detaliul e o propozitie, nu o fisa. */
  assert.equal(detaliulPretului("x".repeat(400), 1, 2)?.nume?.length, 120);
});

test("preturile in masa: cate produse si cum", () => {
  assert.deepEqual(detaliulPreturilorInMasa(12, "inc_pct", 10), { ce: "12 produse, mărite cu 10%" });
  assert.deepEqual(detaliulPreturilorInMasa(1, "dec_pct", 5), { ce: "1 produs, scăzute cu 5%" });
  assert.deepEqual(detaliulPreturilorInMasa(25, "inc_amt", 3), { ce: "25 de produse, mărite cu 3,00 lei" });
  assert.deepEqual(detaliulPreturilorInMasa(2, "dec_amt", 1.5), { ce: "2 produse, scăzute cu 1,50 lei" });
  assert.deepEqual(detaliulPreturilorInMasa(40, "set", 99), { ce: "40 de produse, puse la 99,00 lei" });
});

test("stergerile si exporturile: numele lucrului sau numarul lor", () => {
  assert.deepEqual(detaliulNumelui("  Colier cu pandantiv  "), { nume: "Colier cu pandantiv" });
  assert.deepEqual(detaliulNumelui(null), {});
  assert.deepEqual(detaliulCategorieiSterse("Inele", 0), { nume: "Inele" });
  assert.deepEqual(detaliulCategorieiSterse("Bijuterii", 3), { nume: "Bijuterii", ce: "cu 3 subcategorii" });
  assert.deepEqual(detaliulCategorieiSterse("Bijuterii", 1), { nume: "Bijuterii", ce: "cu 1 subcategorie" });
  assert.deepEqual(detaliulBranduluiSters("Armaf", 12), { nume: "Armaf", ce: "scos de pe 12 produse" });
  assert.deepEqual(detaliulBranduluiSters("Armaf", 0), { nume: "Armaf" });
  assert.deepEqual(detaliulComenziiSterse("#1040"), { nume: "#1040" });
  assert.deepEqual(detaliulComenziiSterse(7001), { nume: "comanda 7001" });
  assert.deepEqual(detaliulComenziiSterse(null), {});
  assert.deepEqual(detaliulCate(41, "comandă", "comenzi"), { ce: "41 de comenzi" });
  assert.deepEqual(detaliulCate(1, "client", "clienți"), { ce: "1 client" });
  assert.deepEqual(detaliulCate(3, "client", "clienți"), { ce: "3 clienți" });
});

test("banii: o rambursare isi spune comanda, suma si procesatorul; o plata de abonament, planul si felul ei", () => {
  assert.deepEqual(detaliulRambursarii("#1040", 120, "Netopia"), { nume: "#1040", ce: "120,00 lei, prin Netopia" });
  assert.deepEqual(detaliulRambursarii("EM-77", 49.9, "iPay"), { nume: "comanda EM-77", ce: "49,90 lei, prin iPay" });
  /* O rambursare integrala a carei suma o stie doar procesatorul nu inventeaza una. */
  assert.deepEqual(detaliulRambursarii("#1040", null, "tbi bank"), { nume: "#1040", ce: "integral, prin tbi bank" });
  assert.deepEqual(detaliulRambursarii(null, Number.NaN, "tbi bank"), { ce: "integral, prin tbi bank" });
  assert.deepEqual(detaliulPlanului("Premium", "annual"), { ce: "planul Premium, anual" });
  assert.deepEqual(detaliulPlanului("Basic", "monthly"), { ce: "planul Basic, lunar" });
  assert.deepEqual(detaliulPlanului("", "monthly"), { ce: "un plan, lunar" });
});

test("pagina jurnalului are un text si un modul pentru fiecare fapta noua, iar detaliul se citeste intr-o propozitie", () => {
  const noi = [
    "produse.pret_schimbat", "produse.preturi_schimbate", "produse.produs_sters", "produse.produse_sterse",
    "comenzi.comanda_stearsa", "comenzi.exportate", "clienti.exportati", "clienti.date_sterse",
    "produse.categorie_stearsa", "produse.brand_sters", "media.fisiere_sterse", "comenzi.plata_rambursata",
    "comenzi.plata_declarata_anulata",
    "abonament.plata_pornita", "abonament.pagina_de_plati", "abonament.plata_reincercata", "abonament.domeniu_plata_pornita",
  ] as const;
  for (const cheie of noi) {
    assert.ok(FAPTE_CU_DETALIU[cheie], cheie);
    assert.equal(modululRandului(cheie), cheie.split(".")[0], `${cheie}: modulul e cel din fata punctului, ca filtrul paginii sa-l gaseasca`);
    assert.notEqual(textulRandului(cheie), cheie, `${cheie}: are text`);
  }
  assert.equal(textulRandului("suport.intrare"), "Suportul Edinio a intrat în cont");
  assert.equal(detaliileRandului({ rol: "manager", ...detaliulPretului("Inel", 189, 199) }), "Inel, de la 189,00 lei la 199,00 lei");
  assert.equal(detaliileRandului({ rol: "manager", ...detaliulCate(41, "comandă", "comenzi") }), "41 de comenzi");
  assert.equal(detaliileRandului({ rol: "proprietar", nume: "contul lui Ana Pop" }), "contul lui Ana Pop");
});

test("⚠ actiunile chiar scriu detaliul, dupa ce fapta a reusit", () => {
  const produse = sursa("src/lib/actions/product.actions.ts");
  /* Pretul vechi se citeste inaintea scrierii, din acelasi rand care se citea deja. */
  assert.match(produse, /\.select\("images, is_active, price, name"\)/);
  assert.match(produse, /const pretSchimbat = detaliulPretului\(data\.name, oldProduct\?\.price, data\.price\);\s*if \(pretSchimbat\) \{\s*await noteazaFaptaCuDetaliu\(\{\s*magazinId: businessId, contId: user\.id, actiune: "produse\.pret_schimbat", permisiune: "produse\.editeaza",/);
  assert.match(produse, /actiune: "produse\.produs_sters", permisiune: "produse\.sterge",/);
  assert.match(produse, /actiune: "produse\.produse_sterse", permisiune: "produse\.sterge",/);
  assert.match(produse, /actiune: "produse\.preturi_schimbate", permisiune: "produse\.editeaza",/);

  const comenzi = sursa("src/lib/actions/order.actions.ts");
  assert.match(comenzi, /actiune: "comenzi\.comanda_stearsa", permisiune: "comenzi\.anuleaza",/);
  const exportComenzi = sursa("src/lib/actions/export-comenzi.actions.ts");
  assert.match(exportComenzi, /actiune: "comenzi\.exportate", permisiune: "comenzi\.exporta",/);

  /* Clientii: se scrie CATI, niciodata cine. */
  const clienti = sursa("src/lib/actions/customer-manage.actions.ts");
  assert.match(clienti, /actiune: "clienti\.date_sterse", permisiune: "clienti\.sterge",/);
  assert.match(clienti, /actiune: "clienti\.exportati", permisiune: "clienti\.exporta",/);
  for (const bucata of clienti.split("noteazaFaptaCuDetaliu({").slice(1)) {
    const apel = bucata.slice(0, bucata.indexOf("});"));
    assert.doesNotMatch(apel, /nume:|email|telefon|cheie/, "detaliul unei fapte despre clienti nu poarta date de client");
  }
  const conturi = sursa("src/lib/actions/conturi-panou.actions.ts");
  assert.match(conturi, /actiune: "clienti\.date_sterse", permisiune: "clienti\.sterge",/);

  /* Categoria, brandul si fisierele: numele ori numarul lor, scrise dupa ce stergerea a reusit. */
  const categorii = sursa("src/lib/actions/category.actions.ts");
  const stergeCategoria = categorii.slice(categorii.indexOf("export async function deleteCategory("));
  const iRefuz = stergeCategoria.indexOf('if (error) return { error: "Eroare la stergere." };');
  const iCategorie = stergeCategoria.indexOf('actiune: "produse.categorie_stearsa"');
  assert.ok(iRefuz > 0 && iCategorie > iRefuz, "categoria: urma vine dupa stergerea reusita");
  assert.ok(stergeCategoria.includes("detaliulCategorieiSterse(stearsa.name, subarbore.size - 1)"));
  const branduri = sursa("src/lib/actions/branduri.actions.ts");
  assert.match(branduri, /if \(nou === null && userId\) \{\s*await noteazaFaptaCuDetaliu\(\{\s*magazinId: businessId, contId: userId, actiune: "produse\.brand_sters", permisiune: "produse\.sterge",/);
  assert.match(sursa("src/lib/actions/media.actions.ts"), /actiune: "media\.fisiere_sterse", permisiune: "media\.sterge",/);
});

test("⚠ o rambursare lasa urma cu suma, de indata ce procesatorul a primit-o", () => {
  for (const [fisier, nume] of [["netopia", "Netopia"], ["ipay", "iPay"], ["klarna", "Klarna"], ["revolut", "Revolut"]] as const) {
    const cod = sursa(`src/lib/actions/${fisier}.actions.ts`);
    const iDeja = cod.indexOf(`"Rambursarea fusese deja trimisa la ${nume} pentru aceasta comanda."`);
    const iUrma = cod.indexOf('actiune: "comenzi.plata_rambursata", permisiune: "comenzi.anuleaza",');
    /* Dupa refuzuri si dupa „fusese deja trimisa” (banii aceia au plecat la prima apasare, care si-a scris randul). */
    assert.ok(iDeja > 0 && iUrma > iDeja, `${fisier}: urma se scrie dupa ce rambursarea chiar a plecat`);
    assert.ok(cod.includes(`detaliulRambursarii(order.order_number, suma, "${nume}")`), fisier);
  }
  const tbi = sursa("src/lib/actions/tbi.actions.ts");
  const iReusita = tbi.indexOf("if (r.ok) {");
  const iUrmaTbi = tbi.indexOf('actiune: "comenzi.plata_rambursata", permisiune: "comenzi.anuleaza",');
  assert.ok(iReusita > 0 && iUrmaTbi > iReusita && iUrmaTbi - iReusita < 600, "tbi: urma se scrie numai la o rambursare reusita");
  assert.ok(tbi.includes('detaliulRambursarii(comanda?.order_number, p.tip === "partial" ? Number(p.suma) : null, "tbi bank")'));
});

test("⚠ o plata DECLARATA anulata (LibraPay) lasa urma o singura data si nu spune „rambursat”", () => {
  /* Comerciantul a anulat-o in Internet Banking, iar Edinio doar tine minte: de aici nu a plecat niciun ban. */
  assert.deepEqual(detaliulPlatiiDeclarateAnulate("#1040", 24.13, "LibraPay"), { nume: "#1040", ce: "24,13 lei, anulată la LibraPay" });
  assert.deepEqual(detaliulPlatiiDeclarateAnulate("EM-77", 1200, "LibraPay"), { nume: "comanda EM-77", ce: "1.200,00 lei, anulată la LibraPay" });
  /* Fara suma (ori cu una fara sens) nu se inventeaza una. */
  assert.deepEqual(detaliulPlatiiDeclarateAnulate(null, null, "LibraPay"), { ce: "anulată la LibraPay" });
  assert.deepEqual(detaliulPlatiiDeclarateAnulate("#1040", 0, "LibraPay"), { nume: "#1040", ce: "anulată la LibraPay" });
  assert.deepEqual(detaliulPlatiiDeclarateAnulate("#1040", Number.NaN, "LibraPay"), { nume: "#1040", ce: "anulată la LibraPay" });
  assert.equal(textulRandului("comenzi.plata_declarata_anulata"), "A declarat o plată anulată la procesator");
  assert.ok(!textulRandului("comenzi.plata_declarata_anulata").toLowerCase().includes("rambursa"));
  assert.equal(
    detaliileRandului({ rol: "manager", ...detaliulPlatiiDeclarateAnulate("#1040", 24.13, "LibraPay") }),
    "#1040, 24,13 lei, anulată la LibraPay",
  );

  const cod = sursa("src/lib/actions/librapay.actions.ts");
  const iRegula = cod.indexOf("const r = await declaraPlataAnulataLibrapay(admin, plata.id, order.business_id);");
  const iRefuz = cod.indexOf("if (!r.ok) return { success: false, error: r.mesaj };");
  const iSchimbat = cod.indexOf("if (r.schimbat) {");
  const iUrma = cod.indexOf('actiune: "comenzi.plata_declarata_anulata", permisiune: "comenzi.anuleaza",');
  /* Dupa refuzuri, si numai cand declaratia a fost scrisa ACUM: a doua apasare gaseste plata deja anulata si nu mai lasa rand. */
  assert.ok(iRegula > 0 && iRefuz > iRegula && iSchimbat > iRefuz && iUrma > iSchimbat && iUrma - iSchimbat < 200, "urma se scrie numai la o declaratie care a schimbat ceva");
  assert.ok(cod.includes('detaliulPlatiiDeclarateAnulate(order.order_number, Number(plata.suma_bani) / 100, "LibraPay")'));
  assert.equal(cod.split('actiune: "comenzi.plata_declarata_anulata"').length - 1, 1, "un singur loc scrie urma");
  /* Iar regula chiar spune daca a schimbat ceva. */
  const regula = sursa("src/lib/librapay/server.ts");
  assert.ok(regula.includes('const DEJA: RezultatDeclarare = { ok: true, mesaj: "Plata era deja trecută ca anulată.", schimbat: false };'));
});

test("⚠ abonamentul: plata pornita, pagina de plati deschisa si plata reincercata lasa urma in jurnalul magazinului", () => {
  const plata = sursa("src/app/api/stripe/checkout/route.ts");
  /* Dupa ce pagina de plata chiar s-a facut, si numai pentru un magazin care exista. */
  const iSesiune = plata.indexOf("const session = await stripe.checkout.sessions.create(sessionParams);");
  const iUrma = plata.indexOf('actiune: "abonament.plata_pornita", permisiune: "abonament.administreaza",');
  assert.ok(iSesiune > 0 && iUrma > iSesiune);
  assert.match(plata, /if \(magazin\) \{\s*await noteazaFaptaCuDetaliu\(\{\s*magazinId: magazin\.id, contId: user\.id, actiune: "abonament\.plata_pornita"/);
  assert.ok(plata.includes("detaliulPlanului(PLAN_LABELS[plan] ?? plan, interval)"));

  const portal = sursa("src/app/api/stripe/portal/route.ts");
  const iPortal = portal.indexOf("stripe.billingPortal.sessions.create(");
  assert.ok(iPortal > 0 && portal.indexOf('actiune: "abonament.pagina_de_plati"') > iPortal);
  const reia = sursa("src/app/api/stripe/retry-payment/route.ts");
  assert.match(reia, /if \(invoice\?\.hosted_invoice_url\) \{\s*if \(magazin\) \{\s*await noteazaFaptaCuDetaliu\(\{\s*magazinId: magazin\.id, contId: user\.id, actiune: "abonament\.plata_reincercata"/);
  assert.ok(reia.includes('actiune: "abonament.pagina_de_plati", permisiune: "abonament.administreaza",'));
  const domeniu = sursa("src/app/api/stripe/domain-checkout/route.ts");
  const iDomeniu = domeniu.indexOf("await stripe.checkout.sessions.create(");
  assert.ok(iDomeniu > 0 && domeniu.indexOf('actiune: "abonament.domeniu_plata_pornita"') > iDomeniu);
});

test("⚠ exportul de clienti trece prin poarta: fisierul se face doar dupa ce serverul a zis da", () => {
  /*
   * Fisierul se compune in browser, din clientii deja incarcati in pagina, deci pana la E8 permisiunea
   * `clienti.exporta` nu era ceruta nicaieri. Acum butonul intreaba intai serverul, care verifica permisiunea si
   * lasa urma in jurnal; la refuz, fisierul nu se mai face.
   */
  const actiuni = sursa("src/lib/actions/customer-manage.actions.ts");
  assert.match(actiuni, /export async function noteazaExportulDeClienti\(\s*businessId: string,\s*cati: number,\s*\): Promise<\{ ok: true \} \| \{ error: string \}> \{/);
  assert.match(actiuni, /magazinulMeuSauNimic\(supabase, user\.id, businessId, "clienti\.exporta"\)/);
  const bara = sursa("src/components/dashboard/clienti/BaraSelectie.tsx");
  const iCerere = bara.indexOf("await noteazaExportulDeClienti(businessId, alesi.length)");
  const iFisier = bara.indexOf("new Blob([csvulClientilor(alesi)]");
  assert.ok(iCerere > 0 && iFisier > iCerere, "intai intrebarea catre server, apoi fisierul");
  assert.match(bara.slice(iCerere, iFisier), /if \("error" in raspuns\) \{ toast\.error\(raspuns\.error\); return; \}/);
  /* Si o cerere care nu ajunge la server opreste exportul: fara raspuns, nu se face niciun fisier. */
  assert.match(bara.slice(iCerere, iFisier), /\} catch \{\s*toast\.error\("Nu am primit răspuns de la server, deci exportul nu a pornit\. Încearcă din nou\."\);\s*return;\s*\}/);
});

test("⚠ suportul Edinio lasa urma in jurnalul fiecarui magazin in care lucreaza contul preluat", () => {
  const ruta = sursa("src/app/api/admin/impersonate/route.ts");
  /* Dupa ce preluarea a reusit (cookie-ul de marcaj e pus), nu inainte. */
  const iMarcaj = ruta.indexOf("raspuns.cookies.set(COOKIE_IMPERSONARE");
  const iUrma = ruta.indexOf("await noteazaIntrareaSuportului(body.userId");
  assert.ok(iMarcaj > 0 && iUrma > iMarcaj);
  const jurnal = sursa("src/lib/acces/jurnal.ts");
  assert.match(jurnal, /db\.from\("businesses"\)\.select\("id"\)\.eq\("user_id", contId\),\s*db\.from\("membri_magazin"\)\.select\("business_id"\)\.eq\("user_id", contId\)\.eq\("stare", "activ"\),/);
  assert.match(jurnal, /actiune: "suport\.intrare" satisfies CheieFapta,\s*ca_suport: true,/);
  /* Fapta proprietarului intr-un magazin fara echipa nu umple jurnalul; a suportului se scrie mereu. */
  assert.match(jurnal, /if \(magazin\.user_id === fapta\.contId\) \{\s*if \(!cerere\.caSuport && !\(await areEchipa\(db, fapta\.magazinId, acum\)\)\) return;/);
});
