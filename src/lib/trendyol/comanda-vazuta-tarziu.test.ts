import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ingestPackage, pollPackages, pollPackagesToateVitrinele, type AducePagina } from "./orders";
import { DECALAJ_ORDER_DATE_MS, INTARZIERE_SIGURA_MS } from "./data-comenzii";
import type { TrendyolSyncContext } from "./sync";
import type { TrendyolShipmentPackage, TrendyolStoreFront } from "./types";

/*
 * ═════════════════════════════════════════════════════════════════════════════
 * COMANDA TRENDYOL VAZUTA TARZIU, PE DRUMUL EI INTREG                  (01.12.2026)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Regulile (data, tara) sunt probate in `data-comenzii.test.ts` si `vitrina-comenzii.test.ts`. Aici se cere ca
 * inregistrarea adevarata sa le foloseasca: ce se scrie in `orders`, ce se indreapta la revedere, cand porneste
 * citirea unei vitrine din alta tara si ca recuperarea ei nu tine trecerea pe loc.
 */

const MIN = 60_000;
const ZI = 24 * 60 * MIN;

type Apel = { tabel: string; verb: string | null; valori: unknown; filtre: [string, string, unknown][] };
type Rpc = { nume: string; args: Record<string, unknown> };

/** O baza falsa, cat sa mearga `ingestPackage`: tine minte ce s-a scris si raspunde dupa tabel si verb. */
function bazaFalsa(cunoscut: { id: string; order_id: string | null; last_modified_date: number | null } | null = null) {
  const scrieri: Apel[] = [];
  const rpcuri: Rpc[] = [];
  const raspuns = (a: Apel): { data: unknown; error: null } => {
    if (a.tabel === "trendyol_orders" && a.verb === "select") return { data: cunoscut, error: null };
    if (a.tabel === "orders" && a.verb === "insert") return { data: { id: "comanda-noua" }, error: null };
    return { data: null, error: null };
  };
  const from = (tabel: string) => {
    const a: Apel = { tabel, verb: null, valori: null, filtre: [] };
    const scrie = (verb: string) => (valori: unknown) => { a.verb = verb; a.valori = valori; scrieri.push(a); return lant; };
    const filtru = (fel: string) => (coloana: string, valoare: unknown) => { a.filtre.push([fel, coloana, valoare]); return lant; };
    const lant: Record<string, unknown> = {
      select: () => { a.verb ??= "select"; return lant; },
      insert: scrie("insert"), update: scrie("update"), upsert: scrie("upsert"),
      eq: filtru("eq"), gt: filtru("gt"), in: filtru("in"), not: () => lant,
      maybeSingle: () => Promise.resolve(raspuns(a)),
      single: () => Promise.resolve(raspuns(a)),
      then: (bine: (v: unknown) => unknown, rau?: (e: unknown) => unknown) => Promise.resolve(raspuns(a)).then(bine, rau),
    };
    return lant;
  };
  const rpc = (nume: string, args: Record<string, unknown>) => {
    rpcuri.push({ nume, args });
    return Promise.resolve(
      nume === "consuma_stoc_comanda_marketplace"
        ? { data: { gasit: true, deja: true, lipsa: [] }, error: null }
        : { data: null, error: null },
    );
  };
  return { admin: { from, rpc } as never, scrieri, rpcuri };
}

const context = (config: Record<string, unknown> = {}, origine: TrendyolStoreFront = "RO") =>
  ({ businessId: "magazin", auth: { storefront: origine }, config }) as unknown as TrendyolSyncContext;

/** Un pachet fara linii (deci fara stoc de atins), pus la `pusaAcum` milisecunde in urma. */
function pachet(id: number, pusaAcum: number, extra: Record<string, unknown> = {}): TrendyolShipmentPackage {
  const pusa = Date.now() - pusaAcum;
  return {
    shipmentPackageId: id, orderNumber: `${id}00`, status: "Delivered", lines: [],
    orderDate: pusa + DECALAJ_ORDER_DATE_MS,
    packageHistories: [{ createdDate: pusa, status: "Created" }],
    lastModifiedDate: Date.now() - 1_000,
    ...extra,
  } as TrendyolShipmentPackage;
}

const comenziScrise = (scrieri: Apel[]) => scrieri.filter((s) => s.tabel === "orders" && s.verb === "insert");
const indreptari = (scrieri: Apel[]) => scrieri.filter((s) => s.tabel === "orders" && s.verb === "update");
const vitrinePornite = (rpcuri: Rpc[]) => rpcuri.filter((r) => r.nume === "jsonb_merge_config");

test("⚠ un pachet vazut prima oara dupa 30 de zile intra cu data LUI, nu cu data de azi", async () => {
  const b = bazaFalsa();
  const p = pachet(4231175152, 30 * ZI);
  assert.equal(await ingestPackage(b.admin, context(), p), "created");

  const [scrisa] = comenziScrise(b.scrieri);
  const rand = scrisa.valori as Record<string, unknown>;
  const asteptat = new Date(Number(p.orderDate) - DECALAJ_ORDER_DATE_MS).toISOString();
  assert.equal(rand.created_at, asteptat, "comanda veche a primit clipa scrierii in loc de data ei");
  assert.equal(rand.order_number, "TY-4231175152");
  assert.equal(rand.status, "delivered");
});

test("⚠ un pachet vazut la timp NU primeste nicio data: ramane clipa scrierii, ca pana acum", async () => {
  const b = bazaFalsa();
  assert.equal(await ingestPackage(b.admin, context(), pachet(4407695463, 20_000, { status: "Created" })), "created");
  const rand = comenziScrise(b.scrieri)[0].valori as Record<string, unknown>;
  assert.equal("created_at" in rand, false, "o comanda proaspata a primit o data scrisa de mana");
});

test("⚠ o comanda deja scrisa cu data intrarii se indreapta la revedere, cu garda in aceeasi instructiune", async () => {
  /* Evenimentul e VECHI (acelasi ceas ca la ultima vedere): starea nu se atinge, dar data se indreapta. */
  const acum = Date.now();
  const p = pachet(4300000001, 25 * ZI, { lastModifiedDate: acum - 60_000 });
  const b = bazaFalsa({ id: "lateral", order_id: "comanda-veche", last_modified_date: acum - 60_000 });
  assert.equal(await ingestPackage(b.admin, context(), p), "updated");

  assert.equal(comenziScrise(b.scrieri).length, 0, "pachetul cunoscut a facut o comanda noua");
  const [indreptare] = indreptari(b.scrieri);
  assert.ok(indreptare, "data comenzii vechi nu s-a mai indreptat la revedere");
  const pusa = Number(p.orderDate) - DECALAJ_ORDER_DATE_MS;
  assert.deepEqual(indreptare.valori, { created_at: new Date(pusa).toISOString() });
  assert.deepEqual(indreptare.filtre, [
    ["eq", "id", "comanda-veche"],
    ["eq", "business_id", "magazin"],
    ["gt", "created_at", new Date(pusa + INTARZIERE_SIGURA_MS).toISOString()],
  ], "indreptarea nu e legata de comanda, de magazin si de pragul peste care data e gresita");
});

test("un pachet fara data de la ei nu indreapta nimic la revedere", async () => {
  const acum = Date.now();
  const b = bazaFalsa({ id: "lateral", order_id: "comanda-veche", last_modified_date: acum });
  const faraData = { shipmentPackageId: 9, orderNumber: "900", status: "Delivered", lines: [], lastModifiedDate: acum } as TrendyolShipmentPackage;
  assert.equal(await ingestPackage(b.admin, context(), faraData), "updated");
  assert.equal(indreptari(b.scrieri).length, 0);
});

test("⚠ primul pachet dintr-o alta tara porneste citirea vitrinei aceleia, o singura data", async () => {
  const b = bazaFalsa();
  const ctx = context();
  await ingestPackage(b.admin, ctx, pachet(1, 20_000, { orderCountryCode: "BG" }));
  assert.deepEqual(vitrinePornite(b.rpcuri).map((r) => r.args), [
    { p_business_id: "magazin", p_column: "trendyol_config", p_patch: { cross_country_storefronts: ["BG"] } },
  ]);

  /* Al doilea pachet din Bulgaria, in aceeasi rulare: nu mai scrie nimic. */
  await ingestPackage(b.admin, ctx, pachet(2, 20_000, { orderCountryCode: "BG" }));
  assert.equal(vitrinePornite(b.rpcuri).length, 1, "aceeasi vitrina s-a scris de doua ori");

  /* Grecia vine cu adresa depozitului din Romania: tot se porneste, si lista le tine pe amandoua. */
  await ingestPackage(b.admin, ctx, pachet(3, 20_000, { orderCountryCode: "GR", shipmentAddress: { countryCode: "RO" } }));
  assert.deepEqual(vitrinePornite(b.rpcuri)[1].args.p_patch, { cross_country_storefronts: ["BG", "GR"] });
  assert.deepEqual(ctx.config.cross_country_storefronts, ["BG", "GR"]);
});

test("un pachet din tara magazinului, unul deja stiut ori unul care nu a intrat nu pornesc nimic", async () => {
  const b = bazaFalsa();
  await ingestPackage(b.admin, context(), pachet(1, 20_000, { orderCountryCode: "RO" }));
  await ingestPackage(b.admin, context({ cross_country_storefronts: ["BG"] }), pachet(2, 20_000, { orderCountryCode: "BG" }));
  /* Fara id, pachetul e sarit: nu a intrat, deci nu e o dovada. */
  const sarit = { orderNumber: "x", lines: [], orderCountryCode: "GR" } as unknown as TrendyolShipmentPackage;
  assert.equal(await ingestPackage(b.admin, context(), sarit), "skipped");
  assert.equal(vitrinePornite(b.rpcuri).length, 0);
});

/* ───────────────────────── citirea pe vitrine: orizont si termen ───────────────────────── */

type Citire = { vitrina: unknown; deUnde: number | undefined; termen: number | undefined };

function citeste(jurnal: Citire[], dureaza: (vitrina: unknown) => void = () => {}): typeof pollPackages {
  return (async (_admin: unknown, ctx: TrendyolSyncContext, deUnde?: number, deps?: { termenMs?: number }) => {
    const vitrina = (ctx.auth as { storefront?: unknown }).storefront;
    jurnal.push({ vitrina, deUnde, termen: deps?.termenMs });
    dureaza(vitrina);
    return { ingested: 1, ok: true, fereastraSfarsitMs: 1 };
  }) as unknown as typeof pollPackages;
}

test("⚠ o vitrina straina fara marcaj porneste cu o luna in urma; cea de origine citeste ca pana acum", async () => {
  const ACUM = Date.UTC(2026, 11, 2, 10, 0, 0);
  const jurnal: Citire[] = [];
  const r = await pollPackagesToateVitrinele(
    {} as never, context({ cross_country_storefronts: ["BG", "GR"] }), { GR: ACUM - 3 * MIN },
    { acum: () => ACUM, citeste: citeste(jurnal) },
  );

  assert.deepEqual(jurnal.map((j) => j.vitrina), ["RO", "BG", "GR"]);
  assert.equal(jurnal[0].deUnde, undefined, "vitrina de origine fara marcaj a primit alt inceput decat pana acum");
  assert.equal(jurnal[0].termen, undefined, "vitrina de origine a primit un termen");
  assert.equal(jurnal[1].deUnde, ACUM - 30 * ZI + 2 * MIN, "Bulgaria, abia pornita, nu a pornit cu o luna in urma");
  assert.equal(jurnal[2].deUnde, ACUM - 3 * MIN, "Grecia avea marcaj si nu l-a folosit");
  assert.equal(jurnal[1].termen, ACUM + 45_000);
  assert.equal(jurnal[2].termen, ACUM + 45_000, "vitrinele straine nu impart acelasi termen");
  assert.deepEqual(r.peVitrina.map((v) => v.vitrina), ["RO", "BG", "GR"]);
  assert.equal(r.ingested, 3);
});

test("⚠ fara timp ramas, vitrina straina e sarita si NU apare in rezultat: marcajul ei ramane neatins", async () => {
  let ceas = Date.UTC(2026, 11, 2, 10, 0, 0);
  const inceput = ceas;
  const jurnal: Citire[] = [];
  /* Bulgaria isi mananca tot termenul (recuperarea unei luni); Grecia mai asteapta o trecere. */
  const r = await pollPackagesToateVitrinele(
    {} as never, context({ cross_country_storefronts: ["BG", "GR"] }), {},
    { acum: () => ceas, citeste: citeste(jurnal, (v) => { if (v === "BG") ceas += 60_000; }) },
  );
  assert.deepEqual(jurnal.map((j) => j.vitrina), ["RO", "BG"]);
  assert.deepEqual(r.peVitrina.map((v) => v.vitrina), ["RO", "BG"]);
  assert.equal(jurnal[1].termen, inceput + 45_000);
});

test("⚠ termenul dat de ruta e UNUL pe toata trecerea: al doilea magazin nu primeste inca 45 de secunde", async () => {
  const ACUM = Date.UTC(2026, 11, 2, 10, 0, 0);
  const jurnal: Citire[] = [];
  await pollPackagesToateVitrinele(
    {} as never, context({ cross_country_storefronts: ["BG"] }), {},
    { acum: () => ACUM, citeste: citeste(jurnal), termenStraineMs: ACUM + 7_000 },
  );
  assert.equal(jurnal[1].termen, ACUM + 7_000);

  /* Termenul trecut deja: vitrina straina nu se mai citeste deloc in trecerea asta. */
  const altul: Citire[] = [];
  await pollPackagesToateVitrinele(
    {} as never, context({ cross_country_storefronts: ["BG"] }), {},
    { acum: () => ACUM, citeste: citeste(altul), termenStraineMs: ACUM - 1 },
  );
  assert.deepEqual(altul.map((j) => j.vitrina), ["RO"]);
});

test("un magazin fara vitrine straine citeste o singura vitrina, exact ca pana acum", async () => {
  const jurnal: Citire[] = [];
  await pollPackagesToateVitrinele({} as never, context(), { RO: 123 }, { citeste: citeste(jurnal) });
  assert.deepEqual(jurnal, [{ vitrina: "RO", deUnde: 123, termen: undefined }]);
});

test("⚠ termenul opreste citirea intre doua pachete, cu marcajul pe ultimul dus la capat, si nimic nu se pierde", async () => {
  const START = Date.UTC(2026, 11, 2, 10, 0, 0);
  let ceas = START;
  const pachete = Array.from({ length: 10 }, (_, i) =>
    ({ shipmentPackageId: i + 1, orderNumber: `${i + 1}`, lastModifiedDate: START - 20 * ZI + (i + 1) * MIN, lines: [] }) as TrendyolShipmentPackage);
  /* ⚠ Pagini de SASE, ca termenul sa cada in MIJLOCUL unei pagini: oprita doar intre pagini, citirea ar fi dus la
     capat toate cele sase, iar un pachet lung ar fi putut trece oricat peste termen. */
  const aduPagina: AducePagina = async ({ startDate, endDate, page }) => {
    const inFereastra = pachete.filter((p) => Number(p.lastModifiedDate) >= startDate && Number(p.lastModifiedDate) <= endDate);
    return { content: inFereastra.slice(page * 6, page * 6 + 6), totalPages: Math.ceil(inFereastra.length / 6) || 1 };
  };
  const intrate: number[] = [];
  /* Fiecare pachet dureaza zece secunde; termenul e la 35, deci intra patru (al patrulea a inceput inainte de termen). */
  const ingereaza = async (p: TrendyolShipmentPackage) => { intrate.push(p.shipmentPackageId); ceas += 10_000; return "created" as const; };

  const prima = await pollPackages({} as never, context(), START - 21 * ZI, { aduPagina, ingereaza, termenMs: START + 35_000, acum: () => ceas });
  assert.deepEqual(intrate, [1, 2, 3, 4]);
  assert.equal(prima.ok, false, "o citire oprita de termen a trecut drept completa: marcajul ar fi sarit peste rest");
  assert.equal(prima.cursorMs, Number(pachete[3].lastModifiedDate));

  /* Trecerile urmatoare continua de la cursor, fiecare cu termenul ei, pana se termina. */
  let cursor = prima.cursorMs as number;
  let ture = 1;
  for (; ture < 8; ture++) {
    const urm = await pollPackages({} as never, context(), cursor + 1, { aduPagina, ingereaza, termenMs: ceas + 35_000, acum: () => ceas });
    if (urm.ok) break;
    assert.ok(urm.cursorMs != null && urm.cursorMs > cursor, "o trecere oprita de termen nu a facut niciun progres");
    cursor = urm.cursorMs as number;
  }
  assert.deepEqual(intrate, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "s-a pierdut ori s-a repetat un pachet");
  assert.equal(ture, 2, "zece pachete, patru pe trecere: a treia trecere le termina");
});

test("fara termen, citirea merge pana la capat, ca pana acum", async () => {
  const START = Date.UTC(2026, 11, 2, 10, 0, 0);
  const pachete = Array.from({ length: 6 }, (_, i) =>
    ({ shipmentPackageId: i + 1, orderNumber: `${i + 1}`, lastModifiedDate: START - 60_000 + i, lines: [] }) as TrendyolShipmentPackage);
  const intrate: number[] = [];
  const r = await pollPackages({} as never, context(), START - 120_000, {
    aduPagina: async ({ page }) => ({ content: page === 0 ? pachete : [], totalPages: 1 }),
    ingereaza: async (p) => { intrate.push(p.shipmentPackageId); return "updated"; },
  });
  assert.equal(r.ok, true);
  assert.equal(intrate.length, 6);
});

/* ───────────────────────────────────── legatura ───────────────────────────────────── */

const viu = (cale: string) =>
  readFileSync(cale, "utf8").replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

test("⚠ ruta de sincronizare da vitrinelor straine un singur termen pe toata trecerea", () => {
  const ruta = viu("src/app/api/cron/trendyol-sync/route.ts");
  const termen = ruta.indexOf("const termenVitrineStraine = Date.now() + BUGET_VITRINE_STRAINE_MS;");
  const bucla = ruta.indexOf("for (const businessId of alegeInRotatie(sellerIds, ORDERS_BIZ)) {");
  assert.ok(termen > 0 && bucla > termen, "termenul se socoteste in bucla, deci fiecare magazin primeste altul");
  assert.match(ruta, /pollPackagesToateVitrinele\(admin, ctx, marcaje, \{ termenStraineMs: termenVitrineStraine \}\)/);
});

test("⚠ si webhookul, si citirea trec prin acelasi `ingestPackage`: nicio cale nu ocoleste data si vitrina", () => {
  const webhook = viu("src/app/api/ty/webhook/route.ts");
  assert.match(webhook, /for \(const pkg of packages\) await ingestPackage\(admin, ctx, pkg\);/);
  const comenzi = viu("src/lib/trendyol/orders.ts");
  assert.match(comenzi, /deps\?\.ingereaza \? await deps\.ingereaza\(pkg\) : await ingestPackage\(admin, ctx, pkg\)/);
  /* Vitrina se noteaza numai dupa un pachet dus la capat. */
  assert.match(comenzi, /if \(verdict === "created" \|\| verdict === "updated"\) await noteazaVitrinaDeDestinatie\(admin, ctx, pkg\);/);
});
