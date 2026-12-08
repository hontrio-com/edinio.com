import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { faraComentarii } from "./fara-comentarii";
import { eAbonamentPlatitActiv } from "@/lib/abonament/forma";

/*
  ═══════════════════════════════════════════════════════════════════════════════
  CE PLEACA SI DE PE SERVER, SI CE NUMAI DIN BROWSER
  ═══════════════════════════════════════════════════════════════════════════════

  ⚠ DE CE EXISTA PROBA ASTA. Pe 02.09.2026 coada de conversii era gata, probata
  pana la serverele Meta si TikTok, si totusi INCOMPLETA: purtau `sign_up` cu
  email si `generate_lead`, dar nu si inscrierea prin Google, nici `trial_start`,
  nici `purchase`. Nimic n-o arata — fiecare bucata in parte era corecta, si
  numai socoteala intregului lipsea.

  Un eveniment care pleaca DOAR din browser se pierde la fiecare blocant de
  reclame. Pentru evenimentele de intentie (`begin_checkout`)
  asta e primit: sunt semnale, nu conversii. Pentru o conversie implinita, nu.

  ⚠ LISTA DE MAI JOS E O DECLARATIE, NU O OGLINDA. Daca o cale de server dispare,
  proba cade. Daca se adauga una noua, proba cade si ea — si atunci se scrie aici,
  dinadins, ce s-a schimbat.
*/

/** Conversii implinite: trebuie sa plece si de pe server. */
/* `trial_start` a lipsit de aici intre 12.10.2026 si 08.12.2026, cat testarea gratuita a fost scoasa. */
const DE_PE_SERVER = ["generate_lead", "sign_up", "trial_start", "purchase"];

/*
  ⚠ LISTA GOLURILOR E GOALA, SI ASA A AJUNS SA FIE.

  Pana pe 02.09.2026 scria aici `purchase`, cu motivul: suma adevarata o stie doar
  webhook-ul Stripe, iar `event_id`-ul browserului era id-ul magazinului, pe care
  webhook-ul nu-l are — la ora lui magazinul inca nu exista.

  S-a legat mutand martorul: `success_url` poarta inapoi `{CHECKOUT_SESSION_ID}`,
  deci amandoua drumurile numesc aceeasi sesiune. Proba de mai jos a CAZUT cand
  s-a intamplat, exact cum a fost scrisa sa cada — ca nota sa fie mutata, nu
  stearsa in tacere.
*/
const NELEGAT_INCA: string[] = [];

function fisiereSursa(rad: string): string[] {
  const iesire: string[] = [];
  for (const n of readdirSync(rad)) {
    const p = join(rad, n);
    if (statSync(p).isDirectory()) iesire.push(...fisiereSursa(p));
    else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".test.ts")) iesire.push(p);
  }
  return iesire;
}

/**
 * Numele evenimentelor din fiecare `puneLaCoada(...)` AJUNS din sursa.
 *
 * ⚠ SE CERE O INSTRUCTIUNE DE SINE STATATOARE, nu doar sirul undeva in fisier.
 * Prima forma cauta `puneLaCoada(` oriunde, si a trecut verde peste mutantul
 * `if (false) await puneLaCoada(...)`: apelul era scris, ramura era moarta, si
 * socoteala acoperirii spunea ca totul e legat.
 *
 * Ramane o proba de sursa, cu marginile ei — nu poate dovedi ca ramura chiar se
 * executa, doar ca nimeni n-a pus o paza pe acelasi rand.
 */
function evenimentePuseLaCoada(): Set<string> {
  const gasite = new Set<string>();
  const RAND = String.fromCharCode(10);
  for (const f of fisiereSursa("src")) {
    const linii = readFileSync(f, "utf8").split(RAND);
    for (let i = 0; i < linii.length; i++) {
      if (linii[i].trim() !== "await puneLaCoada(") continue;
      const m = linii.slice(i, i + 6).join(RAND).match(/name: "([a-z_]+)"/);
      if (m) gasite.add(m[1]);
    }
  }
  return gasite;
}

test("⚠ fiecare conversie implinita pleaca SI de pe server", () => {
  const puse = evenimentePuseLaCoada();
  const lipsa = DE_PE_SERVER.filter((e) => !puse.has(e));
  assert.deepEqual(
    lipsa, [],
    `evenimente care pleaca doar din browser, deci pierdute la blocantele de reclame: ${lipsa.join(", ")}`,
  );
});

test("golul cunoscut e chiar gol — altfel lista de mai sus minte", () => {
  /*
    ⚠ CAND `purchase` SE LEAGA, PROBA ASTA CADE. E dinadins: cade ca sa fie mutat
    in lista de sus, nu ca sa fie sters de aici in tacere. O nota care spune „nu e
    legat inca" despre ceva legat e mai rea decat lipsa notei.
  */
  const puse = evenimentePuseLaCoada();
  for (const e of NELEGAT_INCA) {
    assert.ok(!puse.has(e), `"${e}" s-a legat — muta-l in DE_PE_SERVER si scoate-l din NELEGAT_INCA`);
  }
});

test("inscrierea prin Google are propria cale de server, nu doar cea cu email", () => {
  /*
    ⚠ MASURAT: 28 din 168 de conturi vin prin Google (01.09.2026). `register()`
    poarta doar `signup_origin: "email"`, deci fara calea din `auth/callback`
    inscrierile prin Google n-ar ajunge NICIODATA pe server — 17% din conversii
    lipsa, si nimic care s-o arate.
  */
  /*
    ⚠ SI AICI SE CERE O INSTRUCTIUNE DE SINE STATATOARE, din acelasi motiv. In
    plus, socoteala de mai sus NU poate prinde disparitia asta: `sign_up` ramane
    acoperit de calea cu email, deci lista ar arata complet in timp ce Google ar
    fi tacut. De aceea calea prin Google are proba ei.
  */
  const RAND = String.fromCharCode(10);
  const linii = readFileSync("src/app/auth/callback/route.ts", "utf8").split(RAND);
  const i = linii.findIndex((l) => l.trim() === "await puneLaCoada(");
  assert.ok(i > 0, "callback-ul OAuth nu mai pune inscrierea la coada, sau apelul e sub o paza");
  assert.match(
    linii.slice(i, i + 4).join(RAND), /name: "sign_up", signup_origin: origine/,
    "originea nu mai vine de la server — inscrierile prin Google s-ar numara ca email",
  );
});

test("⚠ fara plata confirmata sau testare data de BAZA nu se creeaza magazinul", () => {
  /*
    ═══ ⚠ CE APARA ═══

    Pe 12.10.2026 testarea gratuita a fost scoasa: magazinul se crea numai dupa o plata confirmata. Pe 08.12.2026 a
    fost readusa, dar NU ca inainte, cand `createBusiness` isi scria singur `plan: "free"` + 15 zile: acum o da BAZA
    (`porneste_testarea`), o data pe cont, intr-o tranzactie, iar actiunea doar o cere. Regula functiei e probata pe
    baza (repetitia migratiei) si chemand-o, in `lib/abonament/testare-gratuita.test.ts`; aici se pazeste locul ei.

    ⚠ DE CE CONTEAZA ORDINEA: un magazin creat si lasat pe `free` FARA data de expirare e ACTIV PE VECI
    (`getInactiveReason` il socoteste activ). Deci si plata, si testarea se hotarasc INAINTEA crearii.
  */
  const cod = readFileSync("src/lib/actions/business.actions.ts", "utf8");

  assert.match(cod, /aduSiVerificaPlata\(data\.sesiuneStripe, user\.id\)/,
    "serverul nu mai intreaba Stripe daca omul a platit");

  /*
    Din etapa E3 (docs/magazine-si-roluri/PLAN.md) poarta nu mai intreaba „are contul un plan platit?”, ci „are omul
    un abonament platit care ASTEAPTA un magazin?”: fiecare magazin nou consuma o plata. Regula ei e probata chemand-o,
    in `lib/abonament/scenarii-bani.test.ts`; aici se pazeste ca sta INAINTEA crearii, iar testarea dupa ea.
  */
  const iPoarta = cod.indexOf("const abonament = await abonamentulPentruMagazinNou(adminDb, user.id, plata);");
  const iTestare = cod.indexOf("const pornire = await pornesteTestarea(adminDb, user.id);");
  const iInsert = cod.indexOf('.from("businesses")');
  assert.ok(iPoarta > 0, "poarta de plata a disparut din createBusiness");
  assert.ok(iTestare > 0, "testarea nu mai e ceruta bazei");
  assert.ok(iInsert > 0, "nu mai gasesc crearea magazinului");
  assert.ok(iPoarta < iTestare && iTestare < iInsert,
    "ordinea e plata, testarea, crearea: altfel un magazin ar ramane activ pe veci, ori cine a platit ar primi si testarea");

  /*
    Ramura poartei iese din functie in toate cazurile fara drept: Stripe tace, plata e deja folosita, nu s-a cerut
    testarea (ori nu e primul magazin), testarea nu s-a putut porni, testarea a fost folosita.
  */
  const ramura = cod.slice(iPoarta, iInsert);
  assert.match(ramura, /if \(!abonament\.ok\) \{/);
  assert.equal((ramura.match(/return \{\s*error:/g) ?? []).length, 5, "poarta nu mai refuza in toate cele cinci cazuri");

  /* „Nu stiu” nu porneste o testare: cine poate sa fi platit chiar acum iese INAINTE, cu reluarea lui. */
  const iNuStiu = ramura.indexOf('if (abonament.motiv === "indisponibil") {');
  assert.ok(iNuStiu > 0 && iNuStiu < ramura.indexOf("pornesteTestarea("), "o pana la Stripe ar porni o testare");
  /* Numai la cererea omului si numai pentru primul magazin („Adaugă un magazin” ramane platit). */
  assert.match(ramura, /if \(data\.testare !== true \|\| areMagazin\.fel !== "fara-magazin"\) \{\s*return \{ error: /);
  /* Un raspuns lipsa al bazei nu e un „da”: fara testare pornita nu se trece mai departe. */
  assert.match(ramura, /if \(pornire\.fel === "eroare"\) \{[\s\S]*?return \{ error: /);
  assert.match(ramura, /if \(pornire\.fel === "refuzata"\) \{\s*return \{/);
  /* Numai o testare pornita de baza se tine minte, ca `trial_start` sa poata pleca dupa creare. */
  assert.match(ramura.slice(ramura.indexOf('if (pornire.fel === "refuzata") {')), /\}\s*testarePornita = true;\s*\}\s*const \{ data: business, error: bizError \} = await supabase/,
    "testarea pornita nu mai e tinuta minte: `trial_start` n-ar mai pleca");

  /* Planul nu se scrie din actiune: il scriu webhook-ul Stripe si baza. */
  assert.ok(!/plan_expires_at:\s*new Date\(Date\.now\(\)/.test(cod), "actiunea isi acorda singura o perioada gratuita");
  assert.ok(!/plan:\s*"free"/.test(cod), "actiunea scrie singura planul gratuit");
});

test("⚠ `trial_start` pleaca de pe server numai dupa ce magazinul a luat CHIAR randul testarii", () => {
  /*
    Ce a ALES omul nu e ce a primit: intre pornirea testarii si crearea magazinului poate sosi o plata care asteapta,
    iar declansatorul i-o da pe ea magazinului (o plata bate o testare). Atunci omul n-a inceput o testare, iar un
    `trial_start` ar fi o conversie falsa. Se raporteaza deci dupa ce se citeste randul magazinului.
  */
  const cod = readFileSync("src/lib/actions/business.actions.ts", "utf8");
  assert.match(cod, /const trialRaportat = testarePornita && \(await magazinulAreTestarea\(adminDb, business\.id\)\);/,
    "raportarea nu mai atarna de randul pe care l-a luat magazinul");
  const iGarda = cod.indexOf("if (trialRaportat) {");
  const iCoada = cod.indexOf("await puneLaCoada(", iGarda);
  assert.ok(iGarda > 0 && iCoada > iGarda, "punerea la coada nu mai vine dupa paza");
  assert.ok(cod.slice(iGarda, iCoada).indexOf("}") < 0,
    "punerea la coada a iesit din ramura pazita: s-ar raporta si cand magazinul n-a luat testarea");
  assert.match(cod.slice(iCoada, iCoada + 160), /\{ name: "trial_start", plan_id: "free", event_id: business\.id \}/,
    "`trial_start` de pe server nu mai poarta id-ul magazinului: s-ar despartii de perechea lui din browser");
  assert.equal(cod.split('name: "trial_start"').length - 1, 1, "`trial_start` se pune la coada din mai multe locuri");
  assert.match(cod, /return \{ success: true, businessId: business\.id, slug: business\.slug, trialRaportat \};/,
    "browserul nu mai afla daca s-a dat testarea");
});

test("⚠ abonamentul activ se recunoaste numai pe planurile PLATITE, cu data in viitor", () => {
  /* Altfel, un cont `free` (cele care nu si-au terminat onboarding-ul) ar trece prin poarta. */
  const acum = Date.UTC(2026, 10, 30);
  const maine = new Date(acum + 86_400_000).toISOString();
  const ieri = new Date(acum - 86_400_000).toISOString();
  assert.equal(eAbonamentPlatitActiv({ plan: "basic", plan_expires_at: maine }, acum), true, "martor: un plan platit, in termen");
  assert.equal(eAbonamentPlatitActiv({ plan: "free", plan_expires_at: maine }, acum), false, "plan gratuit");
  assert.equal(eAbonamentPlatitActiv({ plan: "trial", plan_expires_at: maine }, acum), false, "vechiul plan de testare");
  assert.equal(eAbonamentPlatitActiv({ plan: "ultra", plan_expires_at: ieri }, acum), false, "plan platit, dar expirat");
  assert.equal(eAbonamentPlatitActiv({ plan: "ultra", plan_expires_at: null }, acum), false, "plan platit fara data");

  /* Regula nu mai sta in fisierul de actiuni (unde orice export e o actiune publica), ci in modulul de abonament. */
  const cod = readFileSync("src/lib/actions/business.actions.ts", "utf8");
  assert.ok(!cod.includes("areAbonamentPlatitActiv"), "verificarea veche, pe cont, a reaparut in createBusiness");
  assert.doesNotMatch(cod, /export async function (asteaptaPlanulPlatit|abonamentulPentruMagazinNou)/,
    "un ajutor de plata s-a exportat dintr-un fisier \"use server\": ar deveni o actiune publica");
});

/* ═══ Abonamentul: cele doua drumuri trebuie sa numeasca aceeasi sesiune ═══ */

test("⚠ `success_url` de onboarding poarta inapoi id-ul sesiunii Stripe", () => {
  /*
    ⚠ AICI STA TOT. Fara sablonul asta, browserul n-are cu ce numi plata, si ar
    cadea inapoi pe id-ul magazinului — pe care webhook-ul nu-l are. Atunci
    acelasi abonament ar pleca sub doua nume si s-ar numara de DOUA ori.
  */
  const cod = readFileSync("src/app/api/stripe/checkout/route.ts", "utf8");
  const iOnboarding = cod.indexOf('return_to === "onboarding" ?');
  assert.ok(iOnboarding > 0, "ramura de onboarding a disparut din checkout");
  assert.ok(
    cod.slice(iOnboarding, iOnboarding + 200).includes("{CHECKOUT_SESSION_ID}"),
    "success_url nu mai poarta id-ul sesiunii — abonamentul s-ar numara de doua ori",
  );
});

test("⚠ browserul foloseste id-ul sesiunii pentru abonament, nu pe cel al magazinului", () => {
  const cod = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");

  /*
    ⚠ CE SE CERE ACUM, si de ce s-a schimbat. Pana pe 03.09.2026 pagina citea `sid`
    intr-o variabila si il trimitea direct. Proba asta cerea chiar forma aia.

    De cand plata se confirma la Stripe, `sid`-ul nu mai e crezut pe cuvant: se
    duce la server, iar `event_id` vine INAPOI de acolo, ca id al sesiunii pe care
    Stripe a recunoscut-o. Insusirea aparata ramane aceeasi — abonamentul poarta
    id-ul SESIUNII, nu al magazinului — dar drumul e altul.
  */
  /*
    ⚠ SE CERE REGULA, NU FORMA APELULUI. Prima varianta cerea chiar
    `verificaPlataOnboarding(searchParams.get("sid"))` si a cazut cand am scos
    `sid` intr-o variabila, ca sa-l pot reincerca — desi purtarea ramasese aceeasi.
    A doua oara in aceeasi zi cand o proba se rupe de la o rearanjare.

    Ce conteaza: id-ul din adresa ajunge la verificare, si verificarea e chemata.
  */
  assert.match(cod, /searchParams\.get\("sid"\)/, "pagina nu mai citeste id-ul sesiunii din adresa");
  assert.match(cod, /verificaPlataOnboarding\(/, "pagina nu mai confirma plata la server");

  const iPurchase = cod.indexOf('name: "purchase"');
  assert.ok(iPurchase > 0, "pagina nu mai trage purchase");

  /*
    {W} A TREIA OARA CAND O FELIE DE LUNGIME FIXA SE RUPE DE LA O REARANJARE.

    Randurile astea taiau `cod.slice(iPurchase, iPurchase + 400)` si cereau acolo
    `event_id: plata.sesiune` si `value: plata.suma`. Au cazut pe 03.09.2026 fiindca
    regula a fost SCOASA din pagina intr-o functie pura (`conversiaDinPlata`) — deci
    campurile nu mai sunt scrise aici, ci intr-un loc care se poate chema din proba.

    Purtarea nu s-a slabit, s-a intarit. Dar felia masura distanta in caractere.

    {W} CE SE CERE ACUM: legatura (pagina imprastie chiar raspunsul regulii) si
    campurile, cerute acolo unde sunt scrise. Regula insasi e probata prin CHEMARE
    in `verdict-plata.test.ts`.
  */
  const iSpread = cod.indexOf("...conversia", iPurchase);
  assert.ok(iSpread > iPurchase && iSpread - iPurchase < 80,
    "purchase nu mai e construit din raspunsul lui `conversiaDinPlata` — pagina isi scrie iar campurile");

  const regula = readFileSync("src/lib/edinio-marketing/verdict-plata.ts", "utf8");
  assert.match(regula, /event_id: p\.sesiune/,
    "purchase nu mai poarta id-ul sesiunii confirmate de Stripe");

  /*
    {W} SI CA SUMA VINE DE LA STRIPE, nu din tabelul de preturi. Webhook-ul o ia din
    `amount_total`; daca browserul si-o calculeaza singur, acelasi abonament pleaca
    cu doua sume la prima reducere sau la primul pret schimbat in Stripe.
  */
  assert.match(regula, /value: p\.suma/, "suma conversiei nu mai vine de la Stripe");
  assert.ok(!regula.includes("PLAN_PRICES"), "suma se calculeaza iar din tabelul de preturi");

  /*
    {W} SI CA PRETURILE DIN PAGINA NU AJUNG LA `purchase`. Ele sunt folosite chiar
    in fisierul asta, dar numai pentru `begin_checkout` — unde numarul e pretul
    DORIT, nu unul incasat. Se cere ca intre cele doua sa nu se amestece.
  */
  const bucataPurchase = cod.slice(iPurchase, cod.indexOf("}", iSpread) + 1);
  assert.ok(!bucataPurchase.includes("PLAN_PRICES") && !bucataPurchase.includes("getAnnualPrice"),
    "pretul din tabel a ajuns in `purchase` — venitul raportat nu mai e cel incasat");

  /*
    ⚠ Testarea gratuita (scoasa pe 12.10.2026, readusa pe 08.12.2026) ramane pe id-ul MAGAZINULUI: perechea ei de
    server e `createBusiness`, care il stie. Si pleaca numai cand serverul spune ca s-a dat, nu cand a ales omul.
  */
  const iTrial = cod.indexOf('name: "trial_start"');
  assert.ok(iTrial > 0 && cod.slice(iTrial, iTrial + 120).includes("event_id: result.businessId"),
    "testarea nu mai poarta id-ul magazinului: s-ar despartii de perechea ei de server");
  assert.match(cod, /if \("trialRaportat" in result && result\.trialRaportat && result\.businessId\) \{\s*urmareste\(\{ name: "trial_start"/,
    "browserul raporteaza testarea fara sa fi spus serverul ca s-a dat");
  assert.equal(cod.split('name: "trial_start"').length - 1, 1, "pagina trage `trial_start` din mai multe locuri");
});

/**
 * Chemarea `puneLaCoada(...)` care duce `name: "purchase"`, INTREAGA.
 *
 * ⚠ AICI STATEA `cod.slice(i, i + 400)`. Pe 03.09.2026 a cazut fara ca purtarea
 * sa se fi schimbat: am adaugat un comentariu inauntrul chemarii, si `ctx: {}` a
 * iesit din fereastra. Adica proba masura lungimea comentariilor, nu codul.
 *
 * O fereastra de marime fixa peste sursa e o proba care imbatraneste singura. Se
 * taie chemarea dupa PARANTEZE, cat tine ea.
 */
function chemareaDeCoada(cod: string): string {
  const nume = cod.indexOf('name: "purchase"');
  assert.ok(nume > 0, "webhook-ul nu mai pune abonamentul la coada");
  const start = cod.lastIndexOf("puneLaCoada(", nume);
  assert.ok(start > 0, "nu mai gasesc chemarea care duce abonamentul la coada");

  let adanc = 0;
  for (let i = start; i < cod.length; i++) {
    if (cod[i] === "(") adanc++;
    else if (cod[i] === ")") { adanc--; if (adanc === 0) return cod.slice(start, i + 1); }
  }
  assert.fail("chemarea `puneLaCoada` nu se inchide");
}

test("⚠ webhook-ul numeste ACEEASI sesiune, si raporteaza banii incasati", () => {
  const cod = readFileSync("src/app/api/stripe/webhook/route.ts", "utf8");
  const bucata = chemareaDeCoada(cod);

  assert.match(bucata, /event_id: session\.id/,
    "webhook-ul foloseste alt id decat browserul — abonamentul s-ar numara de doua ori");
  assert.match(bucata, /value: session\.amount_total \/ 100/,
    "suma nu mai vine din incasare — un pret citit din cod e o presupunere raportata ca venit");
});

test("⚠ webhook-ul NU trimite ip-ul si browserul — ar fi ale lui Stripe", () => {
  /*
    ⚠ CE APARA. Un webhook vine de la serverele Stripe. Trimise ca ale omului,
    ip-ul l-ar aseza in tara lor, iar `user_agent` ar fi al unui robot — deci
    potrivirea la Meta si TikTok ar fi stricata, nu ajutata. Ce nu stim lipseste.
  */
  const bucata = chemareaDeCoada(readFileSync("src/app/api/stripe/webhook/route.ts", "utf8"));
  assert.match(bucata, /ctx: \{\}/, "webhook-ul a inceput sa trimita un context");
  for (const camp of ["x-forwarded-for", "user-agent", "userAgent"]) {
    assert.ok(!bucata.includes(camp), `webhook-ul trimite "${camp}" — ar fi al lui Stripe, nu al omului`);
  }
});


test("⚠ cand Stripe TACE, magazinul nu se creeaza, dar omul NU e trimis la o plata noua", () => {
  /*
    `aduSiVerificaPlata` intoarce `indisponibil` cand Stripe n-a raspuns: omul poate
    sa fi platit chiar acum. Serverul refuza si atunci (nu stie), dar cu semnul
    `plataNeconfirmata`, iar pagina:
      - reia singura de cateva ori (intre timp webhook-ul aseaza de obicei planul);
      - apoi arata ecranul „Confirmăm plata" cu „Reîncearcă", FARA planuri.
    Intors la planuri, omul ar fi putut plati a doua oara.
  */
  const server = readFileSync("src/lib/actions/business.actions.ts", "utf8");
  const iInd = server.indexOf('if (abonament.motiv === "indisponibil") {');
  assert.ok(iInd > 0, "serverul nu mai deosebeste o pana la Stripe de o plata lipsa");
  assert.ok(server.slice(iInd, iInd + 400).includes("plataNeconfirmata: true"),
    "pana la Stripe nu mai e semnalata paginii");

  const pagina = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");
  assert.match(pagina, /for \(const pauza of \[1500, 3000, 5000, 8000\]\)/, "pagina nu mai reia crearea cand Stripe tace");
  assert.match(pagina, /if \(plataNeconfirmata\) \{\s*return \(/, "ecranul de reincercare a disparut");
  const iEcran = pagina.indexOf("if (plataNeconfirmata) {");
  const ecran = pagina.slice(iEcran, pagina.indexOf("\n  }\n", iEcran));
  assert.ok(ecran.includes("Reîncearcă") && ecran.includes("finalizeBusiness()"), "butonul de reincercare nu mai reia crearea");
  assert.ok(!ecran.includes("handleCreate("), "ecranul de reincercare porneste o plata noua");
});

test("⚠ pagina de plan arata testarea numai cui are dreptul, si o CERE serverului, fara plata", () => {
  /*
    Testarea readusa pe 08.12.2026: chenarul se arata dupa raspunsul serverului (`ofertaPasuluiDePlan`), iar apasarea
    lui cere crearea cu `testare`, fara sesiune Stripe. Dreptul il hotaraste baza, deci o pagina falsificata nu da
    nimic in plus; aici se pazeste ca pagina nu-l da singura si nu-l amesteca cu plata.
  */
  const pagina = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");
  assert.match(pagina, /ofertaPasuluiDePlan\(\)\.then\(\(o\) => \{ if \(viu\) setOferta\(o\); \}\)/,
    "chenarul nu mai asteapta raspunsul serverului");
  assert.match(pagina, /const testareDisponibila = oferta\.fel === "testare";/);
  assert.match(pagina, /\{testareDisponibila && \(/, "chenarul testarii se arata oricui");
  assert.match(pagina, /onClick=\{handleTestare\}/);
  assert.match(pagina, /await finalizeBusiness\("testare"\);/);
  assert.match(pagina, /sesiuneStripe: drum === "plata" \? searchParams\.get\("sid"\) \?\? undefined : undefined,/,
    "crearea fara plata (testarea, planul care asteapta) duce si o sesiune Stripe");
  /* `purchase` pleaca numai de pe drumul platii: testarea si planul care asteapta n-au incasat nimic acum. */
  assert.match(pagina, /\} else if \(drum === "plata"\) \{/, "`purchase` s-ar trage si fara plata");
  /* Planurile platite nu cer testarea: `handleCreate` merge numai la plata. */
  const iPlatit = pagina.indexOf("async function handleCreate(");
  assert.ok(iPlatit > 0 && !pagina.slice(iPlatit, pagina.indexOf("// Show loading state", iPlatit)).includes("finalizeBusiness"),
    "un plan platit creeaza magazinul fara plata");
  /* Un refuz al bazei scoate chenarul. */
  assert.match(pagina, /if \("testareRefuzata" in result && result\.testareRefuzata\) setOferta\(\{ fel: "nimic" \}\);/);
});

test("⚠ un plan platit care asteapta magazinul: pagina il creeaza pe el, fara planuri de plata pe ecran", () => {
  /*
    Ceruta in planul aprobat pe 08.12.2026: un cont caruia administratorul i-a pus un plan (ca maroxshop27) isi creeaza
    magazinul de la pasul de plan, fara linia din Consola. La fel cine a platit si a pierdut intoarcerea de la Stripe.
    Pe ecranul acela nu se arata planurile: alese, ar fi cerut a doua plata. Crearea trece prin aceeasi poarta, fara
    sesiune (`abonamentulPentruMagazinNou`, ramura „din asteptare”).
  */
  const pagina = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");
  const iEcran = pagina.indexOf('if (oferta.fel === "plan") {');
  assert.ok(iEcran > 0, "ecranul planului care asteapta a disparut");
  const ecran = pagina.slice(iEcran, pagina.indexOf("\n  }\n", iEcran));
  assert.match(ecran, /onClick=\{handlePlanInAsteptare\}/);
  assert.ok(!ecran.includes("handleCreate(") && !ecran.includes("PLANS.map"), "ecranul arata iar planuri de plata");
  assert.match(pagina, /async function handlePlanInAsteptare\(\) \{\s*setLoading\(true\);\s*setCreating\(true\);\s*await finalizeBusiness\("plan-in-asteptare"\);\s*\}/);
  /* Ecranul vine inaintea planurilor, dar dupa crearea in curs si dupa ecranul platii neconfirmate. */
  const iCreare = pagina.indexOf("if (creating) {");
  const iNeconfirmata = pagina.indexOf("if (plataNeconfirmata) {");
  const iPlanuri = pagina.indexOf("PLANS.map(");
  assert.ok(iCreare > 0 && iNeconfirmata > iCreare && iEcran > iNeconfirmata && iPlanuri > iEcran, "ordinea ecranelor");
  /* O creare cazuta intreaba din nou ce mai e de oferit: planul poate sa fi expirat ori sa fi fost folosit intre timp. */
  assert.match(pagina, /if \(drum === "plan-in-asteptare"\) ofertaPasuluiDePlan\(\)\.then\(setOferta\)/);
});

test("⚠ `add_payment_info` nu mai exista pe magistrala noastra", () => {
  /*
    ⚠ DE CE E O PROBA, si nu doar o stergere. Numele e standard la GA4, Meta si
    TikTok, deci tentatia de a-l pune inapoi e mare — arata a lucru corect. Numai
    ca in Stripe-hosted Checkout NU AVEM CUM sa vedem clipa in care omul isi trimite
    datele de plata: formularul e pe domeniul lor. Orice `add_payment_info` tras de
    aici afirma o fapta pe care n-am observat-o.

    ⚠ SI ARGUMENTUL CU CARE L-AM APARAT O ZI ERA FALS. Am scris ca numele
    imprumutat se plateste ca sa ramana optimizarea Meta pe un eveniment standard.
    Numarat pe 03.09.2026: 169 de conturi, 20 platitoare, 5 in ultimele 60 de zile.
    Meta cere zeci de conversii pe SAPTAMANA ca sa invete ceva. Nu era nicio
    optimizare de pastrat.

    ⚠ CE E IN LOCUL LUI: `begin_checkout`, mutat pe aceeasi apasare. Un singur
    eveniment in clipa aia, si acela adevarat.

    ⚠ CE NU ATINGE PROBA ASTA: `add_payment_info` din magazinul comerciantului
    (`checkout/checkout-core.ts`). Acolo formularul e al nostru, metoda de plata se
    alege sub ochii nostri, si evenimentul spune exact ce s-a intamplat.
  */
  const cod = readFileSync("src/lib/edinio-marketing/evenimente.ts", "utf8");
  assert.ok(!/\|\s*\{ name: "add_payment_info"/.test(cod),
    "`add_payment_info` s-a intors in taxonomie — afirma o fapta pe care Stripe-hosted Checkout n-o arata");

  for (const adaptor of ["adaptor-meta.ts", "adaptor-tiktok.ts", "adaptor-ga4.ts"]) {
    const a = readFileSync(`src/lib/edinio-marketing/${adaptor}`, "utf8");
    assert.ok(!/case "add_payment_info"/.test(a), `${adaptor} il cartografiaza din nou`);
  }

  const pagina = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");
  assert.ok(!/name: "add_payment_info"/.test(pagina),
    "pagina de planuri il trage din nou la predarea catre Stripe");
});


test("⚠ `begin_checkout` pleaca DUPA ce Stripe confirma sesiunea, pe amandoua drumurile", () => {
  /*
    ⚠ CE APARA. Sunt doua drumuri catre plata, si pana pe 03.09.2026 nu aveau
    aceeasi regula:

      - apasarea pe „continua": se verifica `res.ok` si `data.url`, ABIA APOI
        pleca evenimentul. Corect.
      - campania (`?plan=basic`, redirectare neasistata): evenimentul pleca
        INAINTE de `fetch`. Deci daca ruta de checkout cadea — cheie Stripe
        expirata, plan necunoscut, pana de retea — GA4, Meta si TikTok primeau
        „a inceput cumpararea" pentru o sesiune care nu s-a nascut niciodata.

    ⚠ SI DE CE TOCMAI PE DRUMUL ALA CONTEAZA. Acolo ajung oamenii din reclame
    platite. O palnie umflata exact la intrarea din campanie face costul pe
    rezultat sa para mai mic decat este — greseala care se citeste ca succes.

    ⚠ SE CERE REGULA, NU ORDINEA RANDURILOR: evenimentul trebuie sa stea INAUNTRUL
    ramurii care a vazut `data.url`.
  */
  const cod = readFileSync("src/app/(onboarding)/onboarding/plan/page.tsx", "utf8");

  /*
    ═══════════════════════════════════════════════════════════════════════════
    ⚠ PROBA ASTA A APARAT O ZI JUMATATE DIN CE ISI REVENDICA NUMELE
    ═══════════════════════════════════════════════════════════════════════════

    Prima forma taia numai ramura `if (data.url)` a drumului de CAMPANIE si cerea
    evenimentul acolo. Numele ei spunea insa „pe amandoua drumurile".

    Confruntata cu mutanti pe celalalt drum (`handleCreate`), a trecut VERDE la
    toti trei: evenimentul mutat INAINTE de `fetch`, poarta `if (!res.ok ||
    !data.url)` stearsa, si o copie a evenimentului pusa pe `.catch` — adica tras
    tocmai cand Stripe a cazut. Mutantul cu mutarea chiar trimite evenimentul la un
    raspuns 400, cu proba verde.

    ⚠ DE CE N-A MERS FORMA SIMPLA. „Cauta cel mai apropiat `fetch` de dinaintea
    evenimentului" nu ajuta: mutat sus in `handleCreate`, evenimentul ramane dupa
    `fetch`-ul DE CAMPANIE, care e mai devreme in fisier. O cautare inapoi nu stie
    in ce functie e.

    ⚠ CE SE CERE ACUM: ordinea jaloanelor, pe amandoua drumurile, si numarul lor.
    Sunt exact doua `begin_checkout` in fisier, si fiecare vine DUPA poarta lui.
  */
  const evenimente = [...cod.matchAll(/name: "begin_checkout"/g)].map((m) => m.index!);
  assert.equal(evenimente.length, 2,
    `pagina trage ${evenimente.length} \`begin_checkout\`, nu doua — s-a adaugat unul (poate pe \`.catch\`) sau s-a pierdut un drum`);

  /*
    Din 25.09.2026 ambele drumuri trec prin `plataAbonament.asteapta(...)` (fereastra
    de CUI), care da `null` cand sesiunea nu s-a creat. Regula e aceeasi: evenimentul
    sta sub poarta pe `data?.url`.
  */
  /* Drumul de campanie: evenimentul sta sub `if (data?.url)`. */
  const iGardaCampanie = cod.indexOf("if (data?.url) {");
  assert.ok(iGardaCampanie > 0, "drumul de campanie nu mai verifica `data.url`");
  assert.ok(evenimente[0] > iGardaCampanie,
    "`begin_checkout` de campanie a iesit de sub confirmarea sesiunii — pleaca si cand Stripe n-a creat nimic");

  /* Drumul cu apasare: cerere, apoi poarta, apoi evenimentul. */
  const iCerere = cod.lastIndexOf("plataAbonament.asteapta(");
  const iGardaApasare = cod.indexOf("if (!data?.url) {");
  assert.ok(iGardaApasare > 0, "drumul cu apasare nu mai are poarta pe raspunsul rutei");
  assert.ok(iCerere > 0 && iGardaApasare > iCerere,
    "poarta drumului cu apasare nu mai vine dupa cerere");
  assert.ok(evenimente[1] > iGardaApasare,
    "`begin_checkout` de la apasare a iesit de sub poarta — pleaca si cand ruta de checkout cade");
});

test("⚠ `plan_id` e obligatoriu IN TIP la `begin_checkout`, nu doar in comentariu", () => {
  /*
    ⚠ CE APARA. O zi comentariul de deasupra tipului a spus „`plan_id` E ACUM
    OBLIGATORIU" iar tipul de dedesubt a scris `plan_id?: string`. Cine citea nota
    credea ca invariantul e aparat de compilator; nu era.

    ⚠ SI DE CE NU E DE AJUNS CA APELANTII SUNT CORECTI AZI. Un apelant nou scris
    peste sase luni e chiar cazul pentru care exista tipul. Fara el, `content_name`
    pleaca `undefined` catre Meta si articolul GA4 iese fara nume — exact defectul
    de care s-a plans pixelul TikTok in productie.

    ⚠ SI TOTUSI REZERVA `?? "abonament"` RAMANE in adaptoare, si nu e cod mort:
    tipul nu supravietuieste unui `as never` si nici unui eveniment reconstruit din
    JSON. Tipul opreste greseala la scriere, rezerva o opreste la rulare.
  */
  const cod = readFileSync("src/lib/edinio-marketing/evenimente.ts", "utf8");

  const i = cod.indexOf('| { name: "begin_checkout"');
  assert.ok(i > 0, "nu mai gasesc forma lui `begin_checkout` in taxonomie");
  const forma = cod.slice(i, cod.indexOf("}", i) + 1);

  assert.ok(!/plan_id\?/.test(forma),
    "`plan_id` a redevenit optional la `begin_checkout` — tipul nu mai apara ce promite comentariul");
  assert.match(forma, /plan_id: string/, "`plan_id` nu mai e cerut");
  assert.match(forma, /value: number/, "`value` nu mai e cerut — evenimentul poate pleca fara suma");
  assert.match(forma, /currency: "RON"/, "`currency` nu mai e cerut");

  /* ⚠ Si ca rezerva de rulare n-a fost stearsa ca „acum inutila". */
  /*
    ⚠ SI META, CARE LIPSEA TOCMAI DIN LISTA ASTA. Motivul scris deasupra spune
    „fara el, `content_name` pleaca `undefined` catre Meta" — iar bucla verifica
    doua adaptoare si tocmai pe cel numit in motiv il sarea. Chiar tiparul
    „reparatia pe lista lasa ce n-a fost numit", intr-o proba care il descria.
  */
  for (const a of ["adaptor-tiktok.ts", "adaptor-ga4.ts", "adaptor-meta.ts"]) {
    const cod2 = readFileSync(`src/lib/edinio-marketing/${a}`, "utf8");
    assert.match(cod2, /plan_id \?\? "abonament"/,
      `${a}: rezerva de rulare a fost stearsa — un \`as never\` trece acum pe langa tip si campul iese gol`);
  }
});


test("⚠ webhook-ul nu raporteaza un venit pana n-au intrat banii", () => {
  /*
    ⚠ CE APARA. `checkout.session.completed` se aprinde cand FORMULARUL s-a
    incheiat, nu cand plata s-a incasat. Pentru metodele cu decontare intarziata
    (transfer bancar, SEPA), sesiunea vine „completed" cu
    `payment_status: "unpaid"`, iar banii sosesc mai tarziu, la
    `checkout.session.async_payment_succeeded`.

    ⚠ PANA PE 03.09.2026 FISIERUL NU SE UITA DELOC LA `payment_status` — cautare
    nefiltrata, zero potriviri. Deci browserul ajunsese mai STRICT decat serverul:
    `verdictulPlatii` cere de mult `payment_status === "paid"`, iar aici trecea
    orice. Pe cardurile de azi nu se poate intampla; la prima metoda cu decontare
    intarziata s-ar fi raportat un venit neincasat.

    ⚠ SE CERE SA PAZEASCA CHIAR TRIMITEREA, nu doar sa existe undeva in fisier.
  */
  /*
    ⚠ SE CAUTA IN COD, NU IN COMENTARII, si randurile astea au invatat-o pe
    pielea lor. Prima forma cauta in fisierul intreg — iar mutantul care inlocuia
    conditia cu `true` a TRECUT VERDE, fiindca sirul `payment_status === "paid"`
    aparea in comentariul de deasupra ei, unde e explicat de ce exista.

    Un fals NEGATIV, adica plasa care apara chiar defectul pentru care a fost
    scrisa. Aceeasi zi in care alta plasa cazuse pe propriul meu comentariu — de
    aia unealta sta acum intr-un singur loc, in `fara-comentarii.ts`.
  */
  const cod = faraComentarii(readFileSync("src/app/api/stripe/webhook/route.ts", "utf8"));

  assert.match(cod, /payment_status === "paid"/,
    "webhook-ul nu se mai uita daca banii au intrat — raporteaza venit pe o sesiune cu decontare intarziata");

  const iCoada = cod.indexOf('name: "purchase"');
  assert.ok(iCoada > 0, "webhook-ul nu mai trimite purchase");
  const iRamura = cod.lastIndexOf("} else if (", iCoada);
  assert.ok(iRamura > 0 && iRamura < iCoada, "nu mai gasesc ramura care trimite conversia");
  assert.match(cod.slice(iRamura, iCoada), /baniiAuIntrat/,
    "conditia banilor nu mai pazeste chiar trimiterea conversiei");
});
