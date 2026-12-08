import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { faraComentarii } from "@/lib/edinio-marketing/fara-comentarii";
import { apiFaraPoarta } from "@/lib/auth/poarta-mfa";
import { CAMPURI_SECRETE } from "@/lib/integrari/secrete";
import { PLATI_ONLINE } from "@/lib/orders/vanzare-confirmata";
import { PAYMENT_METHOD_DEFAULT_LABELS, PAYMENT_PROCESSOR_TYPES, RUTA_PORNIRE_PLATA, isCardPaymentMethod, metodeLaComanda, processorReadiness } from "@/lib/payment-methods";
import { tipIncasareOblio } from "@/lib/billing/incasare";
import { modulDePlata } from "@/lib/easysales/mapare-comanda";

/*
 * ═══ PayU: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~25 de locuri (lista e in `docs/plati/PAYU.md`). Fiecare uitare de aici a existat
 * deja la altcineva: Netopia fara ruta de intoarcere a raportat venit pentru plati refuzate, Klarna lipsa din
 * selectul Setarilor arata „neconfigurat” desi era gata, iar iPay pe ramura „altfel” ar fi inghitit orice procesator
 * uitat. Proba asta cade la prima uitare.
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-02-26-payu.sql";

describe("modelul comun si regulile despre bani", () => {
  test("PayU e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("payu"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.payu, "Card online (PayU)");
    assert.ok(!/[ăâîșțĂÂÎȘȚ]/.test(PAYMENT_METHOD_DEFAULT_LABELS.payu));
    assert.equal(RUTA_PORNIRE_PLATA.payu, "/api/payu/start");
    assert.ok((PLATI_ONLINE as readonly string[]).includes("payu"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("payu"), true);
    assert.equal(tipIncasareOblio("payu"), "Card");
    assert.equal(modulDePlata("payu"), 1);
  });

  test("⚠ gata de incasat doar cu second key (altfel notificarile nu se pot verifica)", () => {
    const plin = { enabled: true, pos_id: "300746", client_secret: "s", second_key: "k" };
    assert.equal(processorReadiness({ payu_config: plin }).payu, true);
    assert.equal(processorReadiness({ payu_config: { ...plin, second_key: "" } }).payu, false);
  });

  test("se ofera si comenzilor internationale (card in lei, ca Netopia, Stripe si Revolut)", () => {
    const m = metodeLaComanda([{ type: "payu" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
  });
});

describe("rutele publice, secretele, migratia", () => {
  test("poarta MFA lasa sa treaca pornirea, intoarcerea si notificarile (vin de la cumparator si de la PayU)", () => {
    assert.equal(apiFaraPoarta("/api/payu/start"), true);
    assert.equal(apiFaraPoarta("/api/payu/intoarcere/1a2b3c4d-0000-4000-8000-000000000000"), true);
    assert.equal(apiFaraPoarta("/api/payu/notificare/1a2b3c4d-0000-4000-8000-000000000000"), true);
  });

  test("⚠ secretele: aceleasi nume in cod si in migratie, iar vederea se reface dupa ele", () => {
    assert.deepEqual([...CAMPURI_SECRETE.payu_config].sort(), ["client_secret", "second_key"]);
    const m = readFileSync(MIGRATIE, "utf8");
    for (const camp of CAMPURI_SECRETE.payu_config) assert.ok(m.includes(`('payu_config', '${camp}')`), `${camp} nu se cripteaza in baza`);
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''payu_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
  });

  test("⚠ pagina de plata (`adresa_plata`) nu se citeste din browser; restul platii da", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /revoke all on table public\.payu_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.payu_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    assert.ok(!grant.includes("adresa_plata"), "pagina de plata se poate citi din browser");
    for (const c of ["stare", "payu_order_id", "suma_bani", "istoric"]) assert.ok(grant.includes(c), c);
    assert.match(m, /pune_regula_membri\('public\.payu_plati', 'select'/, "echipa magazinului nu-si vede platile");
  });

  test("⚠ registrul de operatii primeste furnizorul `payu` (rambursarea), si in cod si in baza", () => {
    assert.match(viu("src/lib/operatii/registru.ts"), /\| "revolut" \| "payu"/);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("replace(v_def, '''revolut''::text', '''revolut''::text, ''payu''::text')"), "migratia nu adauga `payu` in constrangerea registrului");
  });

  test("⚠ migratia e in productie (05.12.2026): nu mai asteapta, iar schema de referinta o cuprinde", () => {
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-02-26-payu\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.payu_plati ("), "tabelul platilor PayU lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}payu_order_id text,?$/m, "`orders.payu_order_id` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(payu_config, '{client_secret,second_key}'::text[]) AS payu_config"),
      "vederea setarilor nu decripteaza secretele PayU");
    assert.ok(baseline.includes("    when 'payu_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
  });
});

describe("⚠⚠ notificarea: trei lacate, in ordinea buna", () => {
  const ruta = viu("src/app/api/payu/notificare/[plata]/route.ts");
  const i = (s: string) => {
    const k = ruta.indexOf(s);
    assert.ok(k >= 0, `nu mai gasesc „${s}” in ruta notificarilor`);
    return k;
  };
  test("plata din adresa se cauta INAINTE de corp; semnatura se verifica INAINTE de citirea corpului si de orice aplicare", () => {
    assert.ok(i("UUID.test(") < i("request.arrayBuffer()"));
    assert.ok(i('.from("payu_plati")') < i("request.arrayBuffer()"));
    assert.ok(i("const valid = verificaSemnaturaPayu(") < i("citesteNotificareaPayu("));
    assert.ok(i("if (!valid)") < i("aplicaStareaPayu("));
    assert.ok(i("if (!valid)") < i("verificaRambursarilePayu("));
  });
  test("⚠ semnatura chiar se foloseste (nu doar apare): fara cheie si cu semnatura gresita se iese cu 401", () => {
    const ramura = /if \(!valid\) \{[\s\S]*?\n {2}\}/.exec(ruta)?.[0] ?? "";
    assert.match(ramura, /status: 401/);
    assert.ok(!/aplicaStareaPayu|payment_status/.test(ramura), "se lucreaza pe o notificare neverificata");
    assert.match(ruta, /if \(!cfg\.second_key\) \{[\s\S]*?status: 401/);
  });
  test("notificarea trebuie sa fie CHIAR despre plata din adresa (extOrderId si orderId), inainte de aplicare", () => {
    assert.ok(i("n.comanda.extOrderId !== plata.ext_order_id") < i("aplicaStareaPayu("));
    assert.ok(i("n.orderId !== plata.payu_order_id") < i("verificaRambursarilePayu("));
  });
  test("⚠ o notificare neverificata se spune (jurnal + comerciant), nu tace", () => {
    assert.match(ruta, /strigaCheia/);
    assert.match(ruta, /semnaleazaExpedierea\(/);
  });
});

describe("intoarcerea clientului si cronul", () => {
  test("⚠ intoarcerea nu crede parametrul `error` din adresa: hotaraste statusul citit de la PayU", () => {
    const r = viu("src/app/api/payu/intoarcere/[plata]/route.ts");
    assert.ok(r.indexOf("citesteComandaLaPayu(") > 0);
    assert.ok(r.indexOf("aplicaStareaPayu(") > r.indexOf("citesteComandaLaPayu("));
    assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(r), "intoarcerea marcheaza plata pe ocolite");
  });

  test("⚠⚠ cronul intreaba si despre platile INCASATE (rambursari), si inchide platile deschise ale comenzilor anulate", () => {
    const c = viu("src/app/api/cron/payu-reconciliere/route.ts");
    assert.match(c, /verificaRambursarilePayu\(admin, cfg, p, "payu-reconciliere"\)/, "cronul nu pazeste rambursarile");
    assert.match(c, /inchidePlataDeschisaPayu\(/);
    assert.match(c, /p\.orders\?\.status === "cancelled"/);
    assert.match(viu("src/lib/payu/server.ts"), /baniiSAuIntors\(/, "PayU si-a facut propria regula despre banii intorsi");
    assert.match(viu("src/lib/payu/server.ts"), /from "@\/lib\/plati\/banii-s-au-intors"/);
  });

  test("⚠⚠ paza rambursarilor trece prin TOATE platile incasate, pe rand: nici „cele mai noi N comenzi”, nici cap de rand blocat", () => {
    /*
     * 05.12.2026, ca la Viva. Lista pornea de la cele mai noi 300 de comenzi platite prin PayU de pe toata platforma si
     * lua numai plata de pe comanda: cu mai multe magazine o comanda iesea din paza in cateva zile, iar banii intorsi ai
     * unei plati in plus ori nelegate de comanda nu se vedeau deloc (masurat pe sandbox, comanda #1365).
     */
    const c = viu("src/app/api/cron/payu-reconciliere/route.ts");
    const paza = c.slice(c.indexOf("const { data: deVerificat"));
    assert.ok(paza.length > 200, "nu mai gasesc paza rambursarilor");
    const interogare = paza.slice(0, paza.indexOf(";"));
    assert.match(interogare, /\.from\("payu_plati"\)/);
    assert.match(interogare, /\.eq\("stare", "platita"\)/);
    assert.match(interogare, /\.order\("interogata_la", \{ ascending: true, nullsFirst: true \}\)/, "randul nu mai e dupa „cea mai de demult intrebata”");
    assert.ok(!/\.in\("payu_order_id"/.test(interogare), "paza porneste iar de la o lista de comenzi");
    assert.ok(!/\.from\("orders"\)/.test(c), "cronul citeste iar o lista de comenzi (cele mai noi N), care lasa restul fara paza");
    /* Fiecare iesire din bucla (in afara de bugetul de timp si de setarile necitite) isi lasa locul din rand. */
    const bucla = paza.slice(paza.indexOf("for (const p of (deVerificat"));
    const iesiri = bucla.split("\n").filter((rand) => /continue; \}/.test(rand));
    assert.ok(iesiri.length >= 5, `iesirile buclei: ${iesiri.length}`);
    for (const rand of iesiri) {
      if (/Date\.now\(\) > termen|cfg === undefined/.test(rand)) continue;
      assert.match(rand, /await amana\(p\.id/, `iesire care lasa plata in capul randului: ${rand.trim()}`);
    }
    assert.match(bucla, /await amana\(p\.id\);\s*\}/, "plata intrebata cu bine nu-si lasa locul");
    /* Plata intoarsa toata nu mai costa un apel la PayU si iese din rand de tot. */
    const intoarsa = iesiri.find((rand) => rand.includes("if (intoarsaToata(p))"));
    assert.ok(intoarsa, "plata intoarsa toata nu mai are iesirea ei din bucla");
    assert.ok(bucla.indexOf(intoarsa!) < bucla.indexOf("verificaRambursarilePayu("), "plata intoarsa toata se intreaba inca la PayU");
    assert.ok(intoarsa!.includes("await amana(p.id, (ZILE_RAMBURSARE + 1) * 86_400_000)"), "plata intoarsa toata ramane in rand");
    /* Nici trecerea 3 n-o mai intreaba: nu mai poate incasa comanda. */
    const inceput3 = c.indexOf("for (const p of (nemarcate.data");
    const trecerea3 = c.slice(inceput3, c.indexOf("for (const p of deIntrebat"));
    assert.ok(inceput3 > 0 && trecerea3.includes("if (intoarsaToata(p)) continue;"), "trecerea 3 intreaba inca platile intoarse toate");
  });

  test("⚠⚠ platile incasate si NEMARCATE se aleg in baza, nu dintr-o lista a tuturor platilor incasate", () => {
    /* O lista taiata la N a tuturor platilor incasate lasa plata nemarcata la coada, cu atat mai mult cu cat creste volumul. */
    const c = viu("src/app/api/cron/payu-reconciliere/route.ts");
    const inceput = c.indexOf("orders!inner(");
    assert.ok(inceput > 0, "candidatele nu se mai aleg cu `orders!inner`");
    const interogare = c.slice(inceput, c.indexOf(".limit(200)", inceput));
    assert.match(interogare, /\.eq\("stare", "platita"\)/);
    assert.match(interogare, /\.eq\("orders\.payment_method", "payu"\)/);
    assert.match(interogare, /\.not\("orders\.payment_status", "in", "\(paid,refunded\)"\)/);
    assert.match(interogare, /\.neq\("orders\.status", "cancelled"\)/);
    assert.match(interogare, /\.gte\("created_at"/, "fereastra dupa `updated_at` nu se mai termina: fiecare scriere o impinge");
  });

  test("⚠ o plata care nu se poate intreba (alt punct de vanzare, PayU fara raspuns) nu ramane in capul listei", () => {
    /* Altfel 60 de plati deschise ale unui magazin trecut de la test la real ar opri trecerile 1 si 3 pentru toata lumea. */
    const c = viu("src/app/api/cron/payu-reconciliere/route.ts");
    const bucla = c.slice(c.indexOf("for (const p of deIntrebat.slice(0, MAX_INTEROGARI))"), c.indexOf("const { data: deVerificat"));
    assert.ok(bucla.length > 200, "nu mai gasesc bucla intrebarilor");
    const note = bucla.match(/\.update\(\{ interogata_la: new Date\(\)\.toISOString\(\) \}\)\.eq\("id", p\.id\)/g) ?? [];
    assert.equal(note.length, 2, "cele doua iesiri fara raspuns (configurarea nepotrivita, PayU fara raspuns) isi noteaza clipa");
    assert.ok(bucla.indexOf("if (cfg !== undefined) await admin.from(\"payu_plati\").update({ interogata_la") > 0, "setarile necitite nu inseamna „magazin deconectat”");
    /* Platile intrebate aici nu ajung la paza rambursarilor: banii intorsi se cauta pe loc. */
    assert.ok(bucla.indexOf("verificaRambursarilePayu(") > bucla.indexOf("aplicaStareaPayu("), "plata reluata nu mai e intrebata de rambursari");
  });

  test("⚠⚠ inainte de ORICE marcare se intreaba PayU de rambursari (nu doar la reluare)", () => {
    /* Prima veste poate veni tarziu (notificare reluata, cron, clientul intors a doua zi), cu banii deja rambursati din panoul PayU. */
    const s = viu("src/lib/payu/server.ts");
    const efect = s.slice(s.indexOf("async function faEfectul("), s.indexOf("export async function verificaRambursarilePayu("));
    const intrebare = efect.indexOf("if (d.fel === \"marcheaza_platita\") {");
    assert.ok(intrebare > 0, "intrebarea despre rambursari e iar conditionata (de pilda de `!prima`)");
    const marcare = efect.indexOf("finalizeazaPlataComenzii(");
    assert.ok(marcare > intrebare, "marcarea vine inaintea intrebarii");
    const intre = efect.slice(intrebare, marcare);
    assert.ok(intre.includes("citesteRambursarilePayu("), "inainte de marcare nu se mai citesc rambursarile");
    assert.ok(intre.includes("if (!rambursari.ok) return { fel: \"reincearca\""), "o citire picata nu mai opreste marcarea");
    assert.ok(intre.includes("!rambursareAnulata(x.status)"), "si o rambursare IN CURS trebuie sa opreasca marcarea");
    assert.equal(efect.split("finalizeazaPlataComenzii(").length - 1, 1, "a aparut o a doua marcare, pe langa intrebare");
  });

  test("⚠ niciun `return` timpuriu al cronului nu face paza rambursarilor cod mort", () => {
    const c = viu("src/app/api/cron/payu-reconciliere/route.ts");
    const corp = c.slice(c.indexOf("export async function GET"));
    const pazaLa = corp.indexOf("const { data: deVerificat");
    assert.ok(pazaLa > 0, "nu mai gasesc paza rambursarilor");
    const pana = corp.slice(0, pazaLa);
    for (const r of pana.match(/return NextResponse\.json\([^;]*\);/g) ?? []) {
      assert.match(r, /status: (401|503)/, `iesire care ar face paza rambursarilor cod mort: ${r}`);
    }
  });

  test("cronul e programat", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string }[] };
    assert.ok(vercel.crons.some((c) => c.path === "/api/cron/payu-reconciliere"));
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `payu_config` pe AMBELE drumuri (altfel orice comanda PayU e refuzata)", () => {
    const o = viu("src/lib/actions/order.actions.ts");
    assert.equal((o.match(/revolut_config, tbi_config, payu_config/g) ?? []).length, 2);
  });

  test("Setarile, vitrina si paginile citesc `payu_config` (altfel PayU pare „neconfigurat”)", () => {
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /payu_config/, f);
    }
  });

  test("cardul PayU e livrat in pagina Integrari (nu „in curand”) si duce la configurare", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/payu\.png", id: "payu"/);
    assert.ok(!/payu\.png", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "payu" \? "\/dashboard\/features\/payu"/);
    assert.match(pagina, /integration\.id === "payu" \? payuActive/);
  });

  test("⚠ caseta comenzii: o plata intoarsa integral nu mai cere rambursare (nici „in plus”, nici „nelegata”)", () => {
    const a = viu("src/lib/actions/payu.actions.ts");
    const f = a.slice(a.indexOf("export async function platilePayuAleComenzii"), a.indexOf("export async function rambourseazaPrinPayu"));
    assert.match(f, /intoarsaIntegral = p\.stare === "platita" && Number\(p\.suma_bani\) > 0 && rambursatBani >= Number\(p\.suma_bani\)/);
    assert.match(f, /inPlus: inPlus && !intoarsaIntegral/);
    assert.match(f, /neatribuita: nelegata && !comandaPlatita && !intoarsaIntegral/);
    assert.match(f, /eticheta: intoarsaIntegral \? "Rambursată integral"/);
    assert.match(viu("src/components/dashboard/payu/PayuComandaPanel.tsx"), /p\.intoarsaIntegral \? "neutru"/);
  });

  test("⚠⚠ rambursarea are buton PROPRIU, nu e legata de selectorul de stare; si statusul nu se scrie de acolo", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "payu"\s*&& order\.payment_status === "paid"\s*&& Boolean\(order\.payu_order_id\)/);
    assert.match(o, /<PayuComandaPanel /);
    assert.ok(!viu("src/lib/actions/order.actions.ts").includes("rambourseazaPrinPayu"), "schimbarea de status cheama rambursarea PayU");
    const a = viu("src/lib/actions/payu.actions.ts");
    const f = a.slice(a.indexOf("export async function rambourseazaPrinPayu"));
    assert.ok(!/aplica_tranzitia_comenzii|payment_status: "refunded"/.test(f), "rambursarea scrie singura starea platii");
    assert.match(f, /"comenzi\.anuleaza"/);
  });

  test("⚠ rambursarea trece prin REGISTRU, cu furnizorul `payu`, si intreaba PayU INAINTE (ce s-a intors deja)", () => {
    const s = viu("src/lib/payu/server.ts");
    const f = s.slice(s.indexOf("export async function ramburseazaPlataPayu"), s.indexOf("export async function inchidePlataDeschisaPayu"));
    assert.ok(f.indexOf("citesteRambursarilePayu(") >= 0 && f.indexOf("citesteRambursarilePayu(") < f.indexOf("cuRegistru("));
    assert.ok(f.indexOf("cuRegistru(") < f.indexOf("creeazaRambursarePayu("), "apelul a iesit de sub registru");
    assert.match(f, /furnizor: "payu"/);
  });

  test("⚠ plafonul durabil de pornire se consuma abia dupa ce stim ca comanda exista", () => {
    const s = viu("src/lib/payu/server.ts");
    const f = s.slice(s.indexOf("export async function pornestePlataPayu"));
    assert.ok(f.indexOf("if (!order) return") < f.indexOf("consumaLimita(`pay-start:"));
  });

  test("textele vitrinei din pornire si intoarcere: fara diacritice (le citeste cumparatorul)", () => {
    const intoarcere = viu("src/app/api/payu/intoarcere/[plata]/route.ts");
    const pornire = viu("src/app/api/payu/start/route.ts");
    for (const t of [intoarcere, pornire]) assert.ok(!/[ăâîșțĂÂÎȘȚ]/.test(t));
    const s = viu("src/lib/payu/server.ts");
    const corpPornire = s.slice(s.indexOf("export async function pornestePlataPayu"), s.indexOf("export type SursaStare"));
    for (const m of corpPornire.match(/mesaj: "[^"]*"/g) ?? []) assert.ok(!/[ăâîșț]/.test(m), m);
  });
});

describe("⚠⚠ porniri sosite deodata (08.12.2026, reteta de la ING WebPay)", () => {
  test("indexul „in pregatire” e acelasi in migratie, in cod si in baza de proba, iar pornirea reciteste INAINTE de PayU", () => {
    const m = readFileSync("migrations/2027-03-05-pornirile-deodata.sql", "utf8");
    assert.match(m, /create unique index if not exists payu_plati_in_pregatire_idx\s+on public\.payu_plati \(order_id\) where stare = 'creata';/);
    const s = viu("src/lib/payu/server.ts");
    assert.ok(s.includes('const INDEX_IN_PREGATIRE = "payu_plati_in_pregatire_idx";'));
    assert.ok(readFileSync("src/lib/payu/server.test.ts", "utf8")
      .includes('{ nume: "payu_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },'), "baza de proba nu mai are indexul din migratie");
    const pornire = s.slice(s.indexOf("export async function pornestePlataPayu"), s.indexOf("export type SursaStare"));
    /* A doua scriere cade pe index si se opreste, fara sa mai traga alt id (asta e numai pentru `ext_order_id`). */
    assert.ok(pornire.includes('else if (error?.code === "23505" && error.message.includes(INDEX_IN_PREGATIRE)) {'));
    /* Ordinea: randurile moarte se inchid, randul se scrie, platile se recitesc, abia apoi pleaca cererea la PayU. */
    const locuri = [
      "inchidePornireaPayu(admin, x, MOTIV_PORNIRE_NEINCHEIATA)",
      'stare: "creata",',
      ".limit(lista.length + 1);",
      "acum.some((x) => x.id !== idMeu && !stiute.has(x.id))",
      "await creeazaComandaPayu(cfg, corp)",
    ].map((bucata) => pornire.indexOf(bucata));
    assert.ok(locuri.every((l) => l > 0), `lipseste o bucata: ${locuri.join(", ")}`);
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat: ${locuri.join(", ")}`);
    /* Inchiderea e conditionata de stare: un rand care a primit intre timp raspunsul PayU nu se atinge. */
    const inchide = s.slice(s.indexOf("async function inchidePornireaPayu"), s.indexOf("export async function pornestePlataPayu"));
    assert.ok(inchide.length > 0 && inchide.includes('.eq("id", plata.id).eq("stare", "creata")'));
    /* Cronul inchide randurile uitate cu acelasi motiv, pe nume. */
    assert.ok(viu("src/app/api/cron/payu-reconciliere/route.ts").includes('.update({ stare: "eroare", motiv: MOTIV_PORNIRE_NEINCHEIATA })'));
  });
});
