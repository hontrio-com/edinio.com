import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { verdictulPlatii, conversiaDinPlata, type SesiuneStripe } from "./verdict-plata";

/*
  ═══════════════════════════════════════════════════════════════════════════════
  O PLATA SE CREDE DE LA STRIPE, NU DE LA ADRESA DIN BARA
  ═══════════════════════════════════════════════════════════════════════════════
*/

const OM = "user-123";
const buna: SesiuneStripe = {
  id: "cs_test_abc",
  status: "complete",
  payment_status: "paid",
  amount_total: 24900,
  currency: "ron",
  client_reference_id: OM,
  metadata: { user_id: OM, plan: "pro", interval: "annual" },
};

test("⚠ o sesiune NEPLATITA nu produce nicio conversie", () => {
  /*
    ═══ ⚠ DEFECTUL PE CARE IL INCHIDE ═══

    Pagina socotea plata reusita din `?success=1` plus `sessionStorage`. Cine
    pornea o plata si o abandona avea deja amandoua: intrand apoi pe adresa aia,
    browserul trimitea `purchase` catre GA4, Google Ads, Meta si TikTok pentru bani
    care nu s-au incasat. Nu trebuia rea-vointa — un „inapoi" dupa o plata picata
    ajunge in acelasi loc.

    ⚠ SI DE CE E GRAV TOCMAI LA GOOGLE ADS: licitarea invata pe conversii. O
    conversie falsa nu e o cifra gresita intr-un raport, e bani cheltuiti aiurea de
    acolo inainte.
  */
  const cazuri: Array<[string, SesiuneStripe]> = [
    ["formularul nu s-a incheiat", { ...buna, status: "open" }],
    ["banii n-au plecat", { ...buna, payment_status: "unpaid" }],
    ["plata amanata", { ...buna, payment_status: "no_payment_required" }],
    ["suma zero", { ...buna, amount_total: 0 }],
    ["fara suma", { ...buna, amount_total: null }],
  ];
  for (const [de_ce, s] of cazuri) {
    const v = verdictulPlatii(s, OM);
    assert.equal(v.ok, false, `s-a raportat o conversie desi ${de_ce}`);
    if (!v.ok) assert.equal(v.motiv, "neplatita");
  }
});

test("⚠ sesiunea altcuiva nu e conversia mea", () => {
  /*
    ⚠ CE APARA. Id-ul sesiunii vine din adresa, deci il poate scrie oricine. Fara
    verificarea proprietarului, cineva ar putea raporta drept a lui o plata
    adevarata a altui om — si ar dubla conversia aceluia.
  */
  const v = verdictulPlatii(buna, "alt-user");
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.motiv, "alt-om");

  /*
    ═══ ⚠ RANDURILE ASTEA CEREAU PANA AZI EXACT PE DOS ═══

    Scriau ca „daca unul lipseste, celalalt tine" — adica probau un `||`, sub un
    comentariu de productie care spunea „se cer AMANDOUA". Comentariul avea
    dreptate, codul nu, iar proba apara codul.

    ⚠ CE STRICA `SAU`. O sesiune cu `client_reference_id` si `metadata.user_id`
    DEOSEBITE ar fi fost socotita „a mea" de amandoi oamenii — deci aceeasi plata
    numarata de doua ori. Nu exista azi o cale prin care sa se desparta, si tocmai
    de aceea despartirea trebuie sa cada zgomotos.
  */
  assert.equal(verdictulPlatii({ ...buna, client_reference_id: null }, OM).ok, false,
    "lipsa unui semn de proprietate a trecut");
  assert.equal(verdictulPlatii({ ...buna, metadata: { plan: "pro" } }, OM).ok, false,
    "lipsa celuilalt semn a trecut");

  /* ⚠ Si cazul care conteaza: cele doua semne arata catre oameni DEOSEBITI. */
  const despartita = { ...buna, client_reference_id: "user-A", metadata: { user_id: "user-B" } };
  assert.equal(verdictulPlatii(despartita, "user-A").ok, false, "o sesiune despartita a trecut pentru A");
  assert.equal(verdictulPlatii(despartita, "user-B").ok, false, "o sesiune despartita a trecut pentru B");
});

test("⚠ fara moneda nu se raporteaza nimic", () => {
  /*
    ⚠ CE APARA. `moneda` se turna „ron" cand Stripe tacea, iar apelantul verifica
    apoi `moneda === "RON"` si trecea — deci paza lui se sprijinea pe o presupunere
    a NOASTRA, nu pe un raspuns al lui Stripe. O sesiune platita are intotdeauna
    moneda; lipsa ei inseamna ca ceva e in neregula.
  */
  const v = verdictulPlatii({ ...buna, currency: null }, OM);
  assert.equal(v.ok, false, "o sesiune fara moneda a produs o conversie");
});

test("⚠ suma vine din INCASARE, nu din tabelul de preturi", () => {
  /*
    ⚠ CE APARA. Browserul isi calcula suma din `PLAN_PRICES`. Webhook-ul o ia din
    `amount_total`, si comentariul lui spune apasat ca asa trebuie. Cele doua ar fi
    raportat acelasi abonament cu doua sume la prima reducere sau la primul pret
    schimbat in Stripe si uitat in cod.
  */
  const v = verdictulPlatii({ ...buna, amount_total: 19900 }, OM);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.suma, 199, "suma nu s-a adus din subunitati in unitati intregi");
    assert.equal(v.moneda, "RON");
    assert.equal(v.sesiune, "cs_test_abc", "id-ul trimis nu e cel al sesiunii — perechea cu webhook-ul se rupe");
  }
});

test("⚠ un interval necunoscut nu se toarna in lunar", () => {
  /*
    Turnat „monthly", un abonament anual s-ar raporta lunar si nimic n-ar arata de
    ce. `null` il lasa pe apelant sa cada pe ce a ales omul.
  */
  assert.equal((verdictulPlatii({ ...buna, metadata: { user_id: OM } }, OM) as { interval: unknown }).interval, null);
  assert.equal((verdictulPlatii(buna, OM) as { interval: unknown }).interval, "annual");
});

test("⚠ si pagina CHIAR nu mai trimite fara confirmare", () => {
  /*
    ⚠ CUTITUL TAIE IN AMANDOUA PARTILE. Regulile de mai sus sunt ale unei functii
    pure; ce conteaza e ca `purchase` sa stea sub verdictul ei.
  */
  const cod = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");
  const iPurchase = cod.indexOf('name: "purchase"');
  assert.ok(iPurchase > 0, "pagina nu mai trage purchase");

  /*
    ═══════════════════════════════════════════════════════════════════════════
    ⚠ NU O FEREASTRA DE 900 DE CARACTERE, CI CHIAR CONDITIA CARE IL INCONJOARA
    ═══════════════════════════════════════════════════════════════════════════

    Forma dinainte taia `cod.slice(iPurchase - 900, iPurchase)` si cerea
    `if (plata.ok`. A cazut pe 03.09.2026 din DOUA motive, si niciunul nu era o
    schimbare de purtare:
      - conditia a crescut si s-a rupt pe mai multe randuri, deci sirul cerut nu
        se mai potrivea desi regula era mai stricta ca inainte;
      - comentariul de deasupra ei a crescut si el, impingand `if`-ul afara din
        fereastra.

    O fereastra de lungime fixa masoara distanta in caractere, nu structura. Aici
    se citeste chiar conditia care inchide `purchase`, oricat de lunga ar fi si
    oricat text ar sta deasupra.
  */
  /*
    ⚠ REGULA S-A MUTAT INTR-O FUNCTIE PURA, deci aici nu se mai citeste conditia.
    Randurile astea au cerut o vreme forma ei — si un mutant cu `|| true` a trecut
    verde, fiindca sirurile cerute erau tot acolo. Ce ramane de aparat aici e
    LEGATURA: `purchase` sta sub raspunsul functiei, si nimic nu-l ocoleste.
    Regula insasi e probata mai jos, chemand-o.
  */
  const i = cod.lastIndexOf("if (", iPurchase);
  assert.ok(i > 0, "`purchase` nu mai sta sub nicio conditie");
  assert.match(cod.slice(i, iPurchase), /conversia/,
    "`purchase` nu mai sta sub raspunsul lui `conversiaDinPlata`");
  assert.match(cod, /conversiaDinPlata\(plata\)/, "pagina nu mai cheama regula");
  assert.match(cod, /verificaPlataOnboarding\(/, "pagina nu mai confirma plata la server");
  assert.ok(!/\|\| plan|\?\? paidInterval/.test(cod),
    "s-a intors caderea pe ce a ales omul in browser");
});


test("⚠ daca Stripe nu stie planul sau intervalul, browserul NU inventeaza", () => {
  /*
    ════════════════════════════════════════════════════════════════════════
    ⚠ SI DE CE PROBA ASTA CHEAMA, IN LOC SA CITEASCA SURSA
    ════════════════════════════════════════════════════════════════════════

    Regula a stat o vreme intr-o conditie lunga dintr-o componenta React. Proba ei
    era o scanare a sursei, si cerea ca „monthly" si „annual" sa APARA in conditie.

    Mutantul `(... === "monthly" || ... === "annual" || true)` a trecut VERDE:
    sirurile erau tot acolo, iar poarta nu mai oprea nimic. De aia hotararea a fost
    scoasa intr-o functie pura — ca sa se poata cere REGULA, nu forma.

    ⚠ CE APARA. `plan_id` si `billing_period` sunt dimensiunile dupa care se
    citeste ce se vinde. Umplute din `sessionStorage`, un raport pe planuri arata ce
    si-au DORIT oamenii amestecat cu ce au CUMPARAT.
  */
  const bun = {
    ok: true as const, sesiune: "cs_1", plan: "pro",
    interval: "annual" as const, suma: 249, moneda: "RON",
    abonamentStripe: "sub_1", clientStripe: "cus_1",
    pentruMagazinNou: true, abonamentViu: true, platitPanaLa: null,
  };

  const c = conversiaDinPlata(bun);
  assert.ok(c, "martorul: o plata intreaga chiar produce o conversie");
  assert.deepEqual(c, {
    plan_id: "pro", billing_period: "annual", value: 249, currency: "RON", event_id: "cs_1",
  });

  assert.equal(conversiaDinPlata({ ...bun, interval: null }), null,
    "interval necunoscut: conversia a plecat oricum, deci browserul l-ar fi inventat");
  assert.equal(conversiaDinPlata({ ...bun, plan: "" }), null,
    "plan necunoscut: conversia a plecat oricum");
  assert.equal(conversiaDinPlata({ ...bun, moneda: "EUR" }), null,
    "moneda straina a trecut drept lei");
  assert.equal(conversiaDinPlata({ ok: false, motiv: "indisponibil" }), null,
    "o plata neconfirmata a produs o conversie");
});

test("abonamentul si clientul Stripe ai sesiunii ajung in verdict, ca identificator sau ca obiect", () => {
  /*
    Cu ele `createBusiness` gaseste (sau scrie) abonamentul care asteapta magazinul nou: etapa E3 din
    docs/magazine-si-roluri/PLAN.md. Stripe le da ca identificator sau, cand sesiunea e ceruta cu `expand`, ca obiect.
  */
  const cuId = verdictulPlatii({ ...buna, subscription: "sub_abc", customer: "cus_abc" }, OM);
  assert.ok(cuId.ok);
  assert.equal(cuId.abonamentStripe, "sub_abc");
  assert.equal(cuId.clientStripe, "cus_abc");

  const cuObiect = verdictulPlatii({ ...buna, subscription: { id: "sub_obj" }, customer: { id: "cus_obj" } }, OM);
  assert.ok(cuObiect.ok);
  assert.equal(cuObiect.abonamentStripe, "sub_obj");
  assert.equal(cuObiect.clientStripe, "cus_obj");

  /* Lipsa lor nu strica verdictul: plata ramane buna, doar ca magazinul nou isi cauta abonamentul printre cele care asteapta. */
  const fara = verdictulPlatii(buna, OM);
  assert.ok(fara.ok);
  assert.equal(fara.abonamentStripe, null);
  assert.equal(fara.clientStripe, null);
});

test("⚠⚠ verdictul spune PENTRU CE a fost plata si daca abonamentul ei mai e in viata", () => {
  /*
    01.12.2026. `createBusiness` creeaza un magazin dupa o plata confirmata, iar identificatorul sesiunii il trimite
    browserul. „Platita si a omului” e adevarat si pentru sesiunea cu care si-a platit magazinul EXISTENT, si pentru
    una veche, al carei abonament a fost anulat. Din amandoua iesea inca un magazin (`lib/abonament/magazin-nou.ts`).
    De aceea verdictul poarta trei lucruri citite de la Stripe, nu de la om.
  */
  const MAGAZIN = "0b8f4c2e-1a2b-4c3d-8e9f-001122334455";
  const cu = (metadata: Record<string, string>, subscription?: SesiuneStripe["subscription"]) => {
    const v = verdictulPlatii({ ...buna, metadata: { ...buna.metadata, ...metadata }, subscription }, OM);
    assert.ok(v.ok);
    return v;
  };

  /* Pentru ce a fost plata: semnul `magazin_nou`, fara magazin numit. */
  assert.equal(cu({ magazin_nou: "1" }).pentruMagazinNou, true, "inscrierea si „Adaugă un magazin”");
  assert.equal(cu({ business_id: MAGAZIN }).pentruMagazinNou, false, "plata unui magazin care exista");
  assert.equal(cu({}).pentruMagazinNou, false, "o sesiune fara niciun semn (deschisa inainte de lansare)");
  assert.equal(cu({ magazin_nou: "1", business_id: MAGAZIN }).pentruMagazinNou, false, "cu amandoua, magazinul castiga, ca in webhook");
  assert.equal(cu({ magazin_nou: "da" }).pentruMagazinNou, false, "numai valoarea scrisa de ruta de plata");
  assert.equal(cu({ magazin_nou: "1", business_id: "nu-e-un-id" }).pentruMagazinNou, true, "un magazin care nu arata a identificator se ignora, ca in webhook");

  /* Starea abonamentului: numai cand Stripe o da (sesiunea ceruta cu abonamentul desfacut). */
  assert.equal(cu({}, "sub_1").abonamentViu, null, "doar identificatorul: nu se stie");
  assert.equal(cu({}).abonamentViu, null);
  assert.equal(cu({}, { id: "sub_1" }).abonamentViu, null, "obiect fara stare: nu se stie");
  assert.equal(cu({}, { id: "sub_1", status: "active" }).abonamentViu, true);
  assert.equal(cu({}, { id: "sub_1", status: "trialing" }).abonamentViu, true);
  for (const mort of ["canceled", "incomplete_expired", "unpaid", "paused", "past_due"]) {
    assert.equal(cu({}, { id: "sub_1", status: mort }).abonamentViu, false, `${mort}: perioada curenta nu e platita`);
  }
  /* Prima plata inca se aseaza: „nu stiu”, nu „mort”. Un om care tocmai a platit nu e trimis sa plateasca din nou. */
  assert.equal(cu({}, { id: "sub_1", status: "incomplete" }).abonamentViu, null);

  /* Sfarsitul perioadei platite: de pe abonament ori, la versiunile noi ale API-ului, de pe liniile lui. */
  const SECUNDE = 1_800_000_000;
  const ISO = new Date(SECUNDE * 1000).toISOString();
  assert.equal(cu({}, { id: "sub_1", status: "active", current_period_end: SECUNDE }).platitPanaLa, ISO);
  assert.equal(cu({}, { id: "sub_1", status: "active", items: { data: [{ current_period_end: SECUNDE - 50 }, { current_period_end: SECUNDE }] } }).platitPanaLa, ISO);
  assert.equal(cu({}, { id: "sub_1", status: "active" }).platitPanaLa, null, "Stripe nu spune: se socoteste ca la cumparare");
  assert.equal(cu({}, "sub_1").platitPanaLa, null);
  assert.equal(cu({}, { id: "sub_1", status: "active", current_period_end: 0 }).platitPanaLa, null);
});

test("sesiunea se cere de la Stripe cu abonamentul desfacut (altfel verdictul n-ar sti daca mai e viu)", () => {
  const sursa = readFileSync("src/lib/edinio-marketing/server/plata-stripe.ts", "utf8");
  assert.match(sursa, /checkout\.sessions\.retrieve\(sid, \{ expand: \["subscription"\] \}\)/);
});
