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
import { sursaPentru } from "./config";

/*
 * ═══ Viva: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~30 de locuri (lista e in `docs/plati/VIVA.md`). Fiecare uitare de aici a existat deja
 * la altcineva (Netopia fara intoarcere, Klarna lipsa din selectul Setarilor, iPay pe ramura „altfel”). Proba asta cade
 * la prima uitare. In plus fata de PayU: notificarile Viva NU sunt semnate, deci starea se citeste OBLIGATORIU din API.
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-02-28-viva.sql";

describe("modelul comun si regulile despre bani", () => {
  test("Viva e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("viva"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.viva, "Card online (Viva)");
    assert.ok(!/[ăâîșțĂÂÎȘȚ]/.test(PAYMENT_METHOD_DEFAULT_LABELS.viva));
    assert.equal(RUTA_PORNIRE_PLATA.viva, "/api/viva/start");
    assert.ok((PLATI_ONLINE as readonly string[]).includes("viva"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("viva"), true);
    assert.equal(tipIncasareOblio("viva"), "Card");
    assert.equal(modulDePlata("viva"), 1);
  });

  test("⚠ gata de incasat doar cu toate cheile SI cu sursa de plata creata pentru contul si mediul de acum", () => {
    const plin = { enabled: true, sandbox: true, merchant_id: "18a8c8bd-2c25-41b2-bb67-34f59b21b6f8", api_key: "k", client_id: "c.apps.vivapayments.com", client_secret: "s", cod_sursa: "1234" };
    const cuSursa = { ...plin, sursa_pentru: sursaPentru(plin) };
    assert.equal(processorReadiness({ viva_config: cuSursa }).viva, true);
    assert.equal(processorReadiness({ viva_config: plin }).viva, false, "fara sursa, Viva ar intoarce clientul pe adresele comerciantului");
    assert.equal(processorReadiness({ viva_config: { ...cuSursa, sandbox: false } }).viva, false, "sursa facuta pe demo nu merge pe contul real");
    assert.equal(processorReadiness({ viva_config: { ...cuSursa, api_key: "" } }).viva, false);
  });

  test("se ofera si comenzilor internationale (card in lei, ca Netopia, Stripe, Revolut si PayU)", () => {
    const m = metodeLaComanda([{ type: "viva" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
  });
});

describe("rutele publice, secretele, migratia", () => {
  test("poarta MFA lasa sa treaca pornirea, intoarcerea si notificarile (vin de la cumparator si de la Viva)", () => {
    assert.equal(apiFaraPoarta("/api/viva/start"), true);
    assert.equal(apiFaraPoarta("/api/viva/intoarcere/succes"), true);
    assert.equal(apiFaraPoarta("/api/viva/intoarcere/esec"), true);
    assert.equal(apiFaraPoarta("/api/viva/notificare/1a2b3c4d-0000-4000-8000-000000000000"), true);
  });

  test("⚠ secretele: aceleasi nume in cod si in migratie, iar vederea se reface dupa ele", () => {
    assert.deepEqual([...CAMPURI_SECRETE.viva_config].sort(), ["api_key", "client_secret"]);
    const m = readFileSync(MIGRATIE, "utf8");
    for (const camp of CAMPURI_SECRETE.viva_config) assert.ok(m.includes(`('viva_config', '${camp}')`), `${camp} nu se cripteaza in baza`);
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''viva_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
  });

  test("⚠ pagina de plata (`adresa_plata`) nu se citeste din browser; restul platii da", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /revoke all on table public\.viva_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.viva_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    assert.ok(!grant.includes("adresa_plata"), "pagina de plata se poate citi din browser");
    for (const c of ["stare", "order_code", "suma_bani", "istoric", "transaction_id"]) assert.ok(grant.includes(c), c);
    assert.match(m, /pune_regula_membri\('public\.viva_plati', 'select'/, "echipa magazinului nu-si vede platile");
    assert.match(m, /order_code ~ '\^\[0-9\]\{6,20\}\$'/, "codul comenzii Viva nu e pazit ca text de cifre");
  });

  test("⚠ registrul de operatii primeste furnizorul `viva` (rambursarea), si in cod si in baza", () => {
    assert.match(viu("src/lib/operatii/registru.ts"), /\| "payu" \| "viva"/);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("replace(v_def, '''payu''::text', '''payu''::text, ''viva''::text')"), "migratia nu adauga `viva` in constrangerea registrului");
  });

  test("⚠ migratia e in productie (05.12.2026): nu mai asteapta, iar schema de referinta o cuprinde", () => {
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-02-28-viva\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.viva_plati ("), "tabelul platilor Viva lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}viva_order_code text,?$/m, "`orders.viva_order_code` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(viva_config, '{api_key,client_secret}'::text[]) AS viva_config"),
      "vederea setarilor nu decripteaza secretele Viva");
    assert.ok(baseline.includes("    when 'viva_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
  });
});

describe("⚠⚠ notificarea: nimic din ce spune nu se crede", () => {
  const ruta = viu("src/app/api/viva/notificare/[magazin]/route.ts");
  const i = (s: string) => {
    const k = ruta.indexOf(s);
    assert.ok(k >= 0, `nu mai gasesc „${s}” in ruta notificarilor`);
    return k;
  };
  test("starea se CITESTE din API (cu cheile magazinului) inainte de orice aplicare", () => {
    assert.ok(i("citesteComandaLaViva(") < i("aplicaStareaViva("));
    assert.ok(i("citesteComandaLaViva(") < i("verificaRambursarileViva("));
    assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(ruta), "notificarea marcheaza plata pe ocolite");
  });
  test("plata se cauta in magazinul din adresa SI dupa codul comenzii; alt cont Viva nu se aplica", () => {
    assert.match(ruta, /\.eq\("business_id", magazin\)\.eq\("order_code", orderCode\)/);
    assert.match(ruta, /n\.merchantId && n\.merchantId !== cfg\.merchant_id/);
    assert.ok(i("configPotrivita(cfg, plata)") < i("citesteComandaLaViva("));
  });
  test("verificarea adresei (GET) intoarce cheia contului si nu scrie nimic in setari", () => {
    const get = ruta.slice(ruta.indexOf("export async function GET"), ruta.indexOf("export async function POST"));
    assert.match(get, /Key: /);
    assert.ok(!/\.update\(/.test(get), "o adresa publica rescrie setarile");
  });
});

describe("intoarcerea clientului si cronul", () => {
  test("⚠ intoarcerea nu crede adresa (`/succes`, `eventId`): hotaraste starea citita de la Viva", () => {
    const r = viu("src/app/api/viva/intoarcere/[rezultat]/route.ts");
    assert.ok(r.indexOf("citesteComandaLaViva(") > 0);
    assert.ok(r.indexOf("aplicaStareaViva(") > r.indexOf("citesteComandaLaViva("));
    assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(r), "intoarcerea marcheaza plata pe ocolite");
  });

  test("⚠⚠ intoarcerea: comanda deja platita NU sare peste o plata inca deschisa (plata dubla se afla pe loc)", () => {
    /*
     * Masurat pe demo (05.12.2026, comanda #1375): clientul a platit si pagina veche, ramasa deschisa in alta fila.
     * Scurtatura „comanda e platita, deci confirmarea” il intorcea fara sa intrebe Viva, iar plata lui ramanea
     * „trimisa”: comerciantul afla de plata dubla abia de la cron (notificarile Viva sunt optionale).
     */
    const r = viu("src/app/api/viva/intoarcere/[rezultat]/route.ts");
    assert.ok(!/if \(order\.payment_status === "paid"\) return reusita\(\)/.test(r), "scurtatura veche: comanda platita sare peste citirea platii");
    const sarit = r.match(/if \(([^)]*)\) return reusita\(\);/g) ?? [];
    const scurtatura = sarit.find((s) => s.includes("comandaPlatita") && r.indexOf(s) < r.indexOf("citesteComandaLaViva("));
    assert.ok(scurtatura, "nu mai gasesc scurtatura dinaintea citirii");
    assert.match(scurtatura!, /comandaPlatita && plata\.stare === "platita"/, "se sare numai cand chiar plata asta e deja scrisa platita");
    /* Omul cu comanda platita vede confirmarea si cand pagina de pe care vine a fost refuzata ori nu se poate citi. */
    assert.match(r, /const nereusita = \(motiv: string\) => \(comandaPlatita \? reusita\(\) : esuata\(motiv\)\)/);
    assert.ok(r.indexOf("if (comandaPlatita) return reusita();") > r.indexOf("aplicaStareaViva("), "confirmarea vine DUPA aplicarea starii");
  });

  test("⚠⚠ cronul intreaba si despre platile INCASATE (rambursari), si inchide platile deschise ale comenzilor anulate", () => {
    const c = viu("src/app/api/cron/viva-reconciliere/route.ts");
    assert.match(c, /verificaRambursarileViva\(admin, cfg, p, "viva-reconciliere"\)/, "cronul nu pazeste rambursarile");
    assert.match(c, /inchidePlataDeschisaViva\(/);
    assert.match(c, /p\.orders\?\.status === "cancelled"/);
    assert.match(viu("src/lib/viva/server.ts"), /baniiSAuIntors\(/, "Viva si-a facut propria regula despre banii intorsi");
    assert.match(viu("src/lib/viva/server.ts"), /from "@\/lib\/plati\/banii-s-au-intors"/);
  });

  test("⚠⚠ paza rambursarilor trece prin TOATE platile incasate, pe rand: nici „cele mai noi N comenzi”, nici cap de rand blocat", () => {
    /*
     * 05.12.2026. Lista pornea de la cele mai noi 300 de comenzi platite prin Viva de pe toata platforma: cu cateva
     * magazine active, o comanda iesea din paza in cateva zile, iar rambursarea facuta apoi din contul Viva nu mai
     * ajungea la ea (notificarile Viva sunt optionale, deci cronul e singurul care o vede).
     */
    const c = viu("src/app/api/cron/viva-reconciliere/route.ts");
    const paza = c.slice(c.indexOf("const { data: deVerificat"));
    assert.ok(paza.length > 200, "nu mai gasesc paza rambursarilor");
    const interogare = paza.slice(0, paza.indexOf(";"));
    assert.match(interogare, /\.from\("viva_plati"\)/);
    assert.match(interogare, /\.eq\("stare", "platita"\)/);
    assert.match(interogare, /\.order\("interogata_la", \{ ascending: true, nullsFirst: true \}\)/, "randul nu mai e dupa „cea mai de demult intrebata”");
    assert.ok(!/\.in\("order_code"/.test(interogare), "paza porneste iar de la o lista de comenzi");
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
    /* Plata intoarsa toata nu mai costa un apel la Viva si iese din rand de tot (altfel ar ocupa un loc la fiecare trei ore). */
    const intoarsa = iesiri.find((rand) => rand.includes("if (intoarsaToata(p))"));
    assert.ok(intoarsa, "plata intoarsa toata nu mai are iesirea ei din bucla");
    assert.ok(bucla.indexOf(intoarsa!) < bucla.indexOf("verificaRambursarileViva("), "plata intoarsa toata se intreaba inca la Viva");
    assert.ok(intoarsa!.includes("await amana(p.id, (ZILE_RAMBURSARE + 1) * 86_400_000)"), "plata intoarsa toata ramane in rand");
    /* Nici trecerea 3 n-o mai intreaba: nu mai poate incasa comanda. */
    const inceput3 = c.indexOf("for (const p of (nemarcate.data");
    const trecerea3 = c.slice(inceput3, c.indexOf("for (const p of deIntrebat"));
    assert.ok(inceput3 > 0 && trecerea3.includes("if (intoarsaToata(p)) continue;"), "trecerea 3 intreaba inca platile intoarse toate");
  });

  test("⚠⚠ platile incasate si NEMARCATE se aleg in baza, nu dintr-o lista a tuturor platilor incasate", () => {
    /* O lista taiata la N a tuturor platilor incasate lasa plata nemarcata la coada, cu atat mai mult cu cat creste volumul. */
    const c = viu("src/app/api/cron/viva-reconciliere/route.ts");
    const inceput = c.indexOf("orders!inner(");
    assert.ok(inceput > 0, "candidatele nu se mai aleg cu `orders!inner`");
    const interogare = c.slice(inceput, c.indexOf(".limit(200)", inceput));
    assert.match(interogare, /\.eq\("stare", "platita"\)/);
    assert.match(interogare, /\.eq\("orders\.payment_method", "viva"\)/);
    assert.match(interogare, /\.not\("orders\.payment_status", "in", "\(paid,refunded\)"\)/);
    assert.match(interogare, /\.neq\("orders\.status", "cancelled"\)/);
    assert.match(interogare, /\.gte\("created_at"/, "fereastra dupa `updated_at` nu se mai termina: fiecare intrebare o impinge");
  });

  test("⚠ niciun `return` timpuriu al cronului nu face paza rambursarilor cod mort", () => {
    const c = viu("src/app/api/cron/viva-reconciliere/route.ts");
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
    assert.ok(vercel.crons.some((c) => c.path === "/api/cron/viva-reconciliere"));
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `viva_config` pe AMBELE drumuri (altfel orice comanda Viva e refuzata)", () => {
    const o = viu("src/lib/actions/order.actions.ts");
    assert.equal((o.match(/tbi_config, payu_config, viva_config/g) ?? []).length, 2);
  });

  test("Setarile, vitrina si paginile citesc `viva_config` (altfel Viva pare „neconfigurat”)", () => {
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /viva_config/, f);
    }
  });

  test("cardul Viva e livrat in pagina Integrari (nu „in curand”) si duce la configurare", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/viva\.png", id: "viva"/);
    assert.ok(!/viva\.png", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "viva" \? "\/dashboard\/features\/viva"/);
    assert.match(pagina, /integration\.id === "viva" \? vivaActive/);
  });

  test("⚠⚠ rambursarea are buton PROPRIU, nu e legata de selectorul de stare; si statusul nu se scrie de acolo", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "viva"\s*&& order\.payment_status === "paid"\s*&& Boolean\(order\.viva_order_code\)/);
    assert.match(o, /<VivaComandaPanel /);
    assert.ok(!viu("src/lib/actions/order.actions.ts").includes("rambourseazaPrinViva"), "schimbarea de status cheama rambursarea Viva");
    const a = viu("src/lib/actions/viva.actions.ts");
    const f = a.slice(a.indexOf("export async function rambourseazaPrinViva"));
    assert.ok(!/aplica_tranzitia_comenzii|payment_status: "refunded"/.test(f), "rambursarea scrie singura starea platii");
    assert.match(f, /"comenzi\.anuleaza"/);
  });

  test("⚠ caseta comenzii nu scrie „Clientul are pagina de plata” dupa ce Edinio a cerut inchiderea ei la Viva", () => {
    const a = viu("src/lib/actions/viva.actions.ts");
    const f = a.slice(a.indexOf("export async function platileVivaAleComenzii"), a.indexOf("export async function rambourseazaPrinViva"));
    assert.match(f, /\.select\("[^"]*\banulare_ceruta_la\b[^"]*"\)/, "caseta nu citeste inchiderea ceruta");
    assert.match(f, /inchidereCeruta = !!p\.anulare_ceruta_la && \(p\.stare === "trimisa" \|\| p\.stare === "in_curs"\)/);
    assert.match(f, /eticheta: inchidereCeruta \? "Închidere cerută la Viva"/);
  });

  test("⚠ caseta comenzii: o plata intoarsa integral nu mai cere rambursare (nici „in plus”, nici „nelegata”)", () => {
    const a = viu("src/lib/actions/viva.actions.ts");
    const f = a.slice(a.indexOf("export async function platileVivaAleComenzii"), a.indexOf("export async function rambourseazaPrinViva"));
    assert.match(f, /intoarsaIntegral = p\.stare === "platita" && Number\(p\.suma_bani\) > 0 && rambursatBani >= Number\(p\.suma_bani\)/);
    assert.match(f, /inPlus: inPlus && !intoarsaIntegral/);
    assert.match(f, /neatribuita: nelegata && !comandaPlatita && !intoarsaIntegral/);
    assert.match(f, /: intoarsaIntegral \? "Rambursată integral"/);
    assert.match(viu("src/components/dashboard/viva/VivaComandaPanel.tsx"), /p\.intoarsaIntegral \? "neutru"/);
  });

  test("⚠ rambursarea trece prin REGISTRU, cu furnizorul `viva`, intreaba Viva INAINTE si rezerva cheia de idempotenta", () => {
    const s = viu("src/lib/viva/server.ts");
    const f = s.slice(s.indexOf("export async function ramburseazaPlataViva"), s.indexOf("export async function inchidePlataDeschisaViva"));
    assert.ok(f.indexOf("citesteComandaLaViva(") >= 0 && f.indexOf("citesteComandaLaViva(") < f.indexOf("cuRegistru("));
    assert.ok(f.indexOf("rambursare_ceruta") >= 0 && f.indexOf("rambursare_ceruta") < f.indexOf("cuRegistru("), "cheia nu e rezervata inainte de apel");
    assert.ok(f.indexOf("cuRegistru(") < f.indexOf("ramburseazaTranzactiaViva("), "apelul a iesit de sub registru");
    assert.match(f, /furnizor: "viva"/);
  });

  test("⚠ plafonul durabil de pornire se consuma abia dupa ce stim ca comanda exista; pagina deschisa se refoloseste", () => {
    const s = viu("src/lib/viva/server.ts");
    const f = s.slice(s.indexOf("export async function pornestePlataViva"), s.indexOf("export type SursaStare"));
    assert.ok(f.indexOf("if (!order) return") < f.indexOf("consumaLimita(`pay-start:"));
    assert.ok(f.indexOf("deRefolosit") > 0 && f.indexOf("deRefolosit") < f.indexOf("creeazaComandaViva("), "o noua incercare nu mai intreaba de pagina deschisa");
    assert.ok(f.indexOf("x.stare === \"platita\"") < f.indexOf("creeazaComandaViva("), "o comanda platita poate porni a doua plata");
  });

  test("textele vitrinei din pornire si intoarcere: fara diacritice (le citeste cumparatorul)", () => {
    const intoarcere = viu("src/app/api/viva/intoarcere/[rezultat]/route.ts");
    const pornire = viu("src/app/api/viva/start/route.ts");
    for (const t of [intoarcere, pornire]) assert.ok(!/[ăâîșțĂÂÎȘȚ]/.test(t));
    const s = viu("src/lib/viva/server.ts");
    const corpPornire = s.slice(s.indexOf("export async function pornestePlataViva"), s.indexOf("export type SursaStare"));
    for (const m of corpPornire.match(/mesaj: "[^"]*"/g) ?? []) assert.ok(!/[ăâîșț]/.test(m), m);
  });
});

describe("⚠⚠ porniri sosite deodata (08.12.2026, reteta de la ING WebPay)", () => {
  test("indexul „in pregatire” e acelasi in migratie, in cod si in baza de proba, iar pornirea reciteste INAINTE de Viva", () => {
    const m = readFileSync("migrations/2027-03-05-pornirile-deodata.sql", "utf8");
    assert.match(m, /create unique index if not exists viva_plati_in_pregatire_idx\s+on public\.viva_plati \(order_id\) where stare = 'creata';/);
    const s = viu("src/lib/viva/server.ts");
    assert.ok(s.includes('const INDEX_IN_PREGATIRE = "viva_plati_in_pregatire_idx";'));
    assert.ok(readFileSync("src/lib/viva/server.test.ts", "utf8")
      .includes('{ nume: "viva_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },'), "baza de proba nu mai are indexul din migratie");
    const pornire = s.slice(s.indexOf("export async function pornestePlataViva"), s.indexOf("async function inchideIncercarileInlocuite"));
    assert.ok(pornire.includes('if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {'));
    /* Ordinea: randurile moarte se inchid, randul se scrie, platile se recitesc, abia apoi pleaca cererea la Viva. */
    const locuri = [
      "inchidePornireaViva(admin, x, MOTIV_PORNIRE_NEINCHEIATA)",
      'stare: "creata",',
      ".limit(lista.length + 1);",
      "acum.some((x) => x.id !== plata.id && !stiute.has(x.id))",
      "await creeazaComandaViva(cfg, corp)",
    ].map((bucata) => pornire.indexOf(bucata));
    assert.ok(locuri.every((l) => l > 0), `lipseste o bucata: ${locuri.join(", ")}`);
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat: ${locuri.join(", ")}`);
    /* Inchiderea e conditionata de stare: un rand care a primit intre timp raspunsul Viva nu se atinge. */
    const inchide = s.slice(s.indexOf("async function inchidePornireaViva"), s.indexOf("export async function pornestePlataViva"));
    assert.ok(inchide.length > 0 && inchide.includes('.eq("id", plata.id).eq("stare", "creata")'));
    /* Cronul inchide randurile uitate cu acelasi motiv, pe nume. */
    assert.ok(viu("src/app/api/cron/viva-reconciliere/route.ts").includes('.update({ stare: "eroare", motiv: MOTIV_PORNIRE_NEINCHEIATA })'));
  });
});
