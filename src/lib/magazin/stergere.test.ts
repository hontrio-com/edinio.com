import test from "node:test";
import assert from "node:assert/strict";

import { client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";
import { bazaEchipei, idCont } from "@/lib/echipa/baza-de-proba";
import { PREA_MARE_DE_LA, TABELE_FARA_CHEIE, mutaProprietatea, stergeMagazinul, type PlatiMagazin, type Unelte } from "./stergere";

/*
 * STERGEREA UNUI MAGAZIN si MUTAREA PROPRIETATII (etapa E8 din docs/magazine-si-roluri/PLAN.md, hotararea D8).
 *
 * Ce se pazeste, cu bani si cu date in joc:
 *  - abonamentul de plata se anuleaza INAINTE de stergere, dar numai al magazinului sters: unul impartit cu alt
 *    magazin (conturile vechi) ramane;
 *  - „nu stiu” (baza n-a raspuns, serviciul de plati nu e configurat) opreste stergerea, nu o lasa sa treaca;
 *  - un pas cazut lasa magazinul intreg, iar mesajul spune ce s-a facut deja;
 *  - un magazin prea mare e refuzat inainte sa se fi atins ceva;
 *  - se sterge doar magazinul dat, al proprietarului dat.
 *
 * Cascada din baza (112 chei straine) nu se poate proba aici: e masurata pe baza de proba, intr-un bloc care se
 * anuleaza (registrul lucrarii, jurnalul etapei E8).
 */

interface Scena {
  baza: BazaInMemorie;
  proprietar: string;
  magazin: string;
  /** Alt magazin al aceluiasi om. */
  frate: string;
  /** Magazinul altui om. */
  strain: string;
}

async function scena(campuri: Rand = {}): Promise<Scena> {
  const baza = bazaEchipei();
  baza.tabel("products", { implicite: (b) => ({ id: `produs-${b.numar()}` }) });
  baza.tabel("orders", { implicite: (b) => ({ id: `comanda-${b.numar()}` }) });
  for (const tabel of TABELE_FARA_CHEIE) baza.tabel(tabel, { implicite: (b) => ({ id: `rand-${b.numar()}` }) });
  baza.functie("aduce_planul_contului_la_zi", () => null);

  const proprietar = await contNou(baza, idCont(1));
  const altul = await contNou(baza, idCont(2));
  const magazin = await magazinNou(baza, proprietar, { store_name: "De sters", business_name: "DE STERS SRL", custom_domain: null, ...campuri });
  const frate = await magazinNou(baza, proprietar, { store_name: "Fratele", business_name: "FRATELE SRL", custom_domain: null });
  const strain = await magazinNou(baza, altul, { store_name: "Strainul", business_name: "STRAINUL SRL", custom_domain: null });

  for (const id of [magazin, frate, strain]) {
    await baza.from("products").insert([{ business_id: id }, { business_id: id }]);
    await baza.from("orders").insert({ business_id: id });
    for (const tabel of TABELE_FARA_CHEIE) await baza.from(tabel).insert({ business_id: id });
  }
  return { baza, proprietar, magazin, frate, strain };
}

/** Un serviciu de plati fals: tine minte ce i s-a cerut si poate fi facut sa cada. */
function platiFalse(active: Record<string, string[]> = {}, cadeLa: string[] = []) {
  const anulate: string[] = [];
  const intrebati: string[] = [];
  const plati: PlatiMagazin = {
    async activeAleClientului(clientId) { intrebati.push(clientId); return active[clientId] ?? []; },
    async anuleaza(id) {
      if (cadeLa.includes(id)) throw new Error("serviciul de plati a cazut");
      anulate.push(id);
    },
  };
  return { plati, anulate, intrebati };
}

function unelte(s: Scena, plati: PlatiMagazin | null, domeniu: { scoase: string[]; reuseste?: boolean } = { scoase: [] }): Unelte {
  return {
    admin: client(s.baza),
    plati,
    scoateDomeniul: async (d) => { domeniu.scoase.push(d); return { success: domeniu.reuseste !== false }; },
  };
}

const exista = (s: Scena, id: string) => s.baza.randuri("businesses").some((b) => b.id === id);
const randul = (s: Scena, id: string) => ({ id, custom_domain: (s.baza.randuri("businesses").find((b) => b.id === id)?.custom_domain as string | null) ?? null });
const abonament = (s: Scena, magazinId: string, campuri: Rand) => s.baza.from("abonamente_magazin").insert({ business_id: magazinId, plan: "premium", sursa: "stripe", ...campuri });

test("un magazin fara abonament de plata si fara domeniu se sterge; celelalte raman neatinse", async () => {
  const s = await scena();
  const p = platiFalse();
  const chemari: Rand[] = [];
  s.baza.functie("aduce_planul_contului_la_zi", (a) => { chemari.push(a); return null; });

  const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
  assert.deepEqual(r, { ok: true, abonamenteAnulate: 0, domeniuScos: null });
  assert.equal(exista(s, s.magazin), false);
  assert.ok(exista(s, s.frate) && exista(s, s.strain));
  assert.deepEqual(p.anulate, []);

  /* Tabelele fara cheie straina: randurile magazinului sters pleaca, ale celorlalte raman. */
  for (const tabel of TABELE_FARA_CHEIE) {
    assert.deepEqual(s.baza.randuri(tabel).map((x) => x.business_id).sort(), [s.frate, s.strain].sort(), tabel);
  }
  /* Coloanele de plan de pe contul proprietarului se aduc la zi (regula e in baza). */
  assert.deepEqual(chemari, [{ p_cont: s.proprietar }]);
});

test("abonamentul numit pe randul magazinului se anuleaza inaintea stergerii, o singura data", async () => {
  const s = await scena();
  await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_magazin" });
  await abonament(s, s.frate, { stripe_customer_id: "cus_2", stripe_subscription_id: "sub_frate" });
  const p = platiFalse();
  let existaLaAnulare: boolean | null = null;
  const plati: PlatiMagazin = { ...p.plati, anuleaza: async (id) => { existaLaAnulare = exista(s, s.magazin); await p.plati.anuleaza(id); } };

  const r = await stergeMagazinul(unelte(s, plati), randul(s, s.magazin), s.proprietar);
  assert.deepEqual(r, { ok: true, abonamenteAnulate: 1, domeniuScos: null });
  assert.deepEqual(p.anulate, ["sub_magazin"], "doar abonamentul magazinului sters");
  assert.equal(existaLaAnulare, true, "la clipa anularii magazinul inca exista: dupa stergere n-ar mai fi de unde afla ce de anulat");
  assert.deepEqual(p.intrebati, [], "cu abonamentul numit, clientul nu mai e intrebat");
  assert.equal(s.baza.randuri("abonamente_magazin").some((a) => a.business_id === s.frate), true, "abonamentul fratelui e la locul lui");
});

test("⚠ un abonament impartit cu ALT magazin nu se anuleaza: celalalt traieste din el", async () => {
  const s = await scena();
  await abonament(s, s.magazin, { stripe_customer_id: "cus_vechi", stripe_subscription_id: "sub_comun" });
  await abonament(s, s.frate, { stripe_customer_id: "cus_vechi", stripe_subscription_id: "sub_comun", nascut_in_asteptare: false });
  const p = platiFalse({ cus_vechi: ["sub_comun"] });
  const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
  assert.deepEqual(r, { ok: true, abonamenteAnulate: 0, domeniuScos: null });
  assert.deepEqual(p.anulate, []);
  assert.equal(exista(s, s.magazin), false);
});

test("doar clientul de plata, fara abonament numit: se anuleaza abonamentele lui in viata, daca nu-l imparte nimeni", async () => {
  const s = await scena();
  await abonament(s, s.magazin, { stripe_customer_id: "cus_singur", stripe_subscription_id: null });
  const p = platiFalse({ cus_singur: ["sub_a", "sub_b"] });
  const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
  assert.deepEqual(r, { ok: true, abonamenteAnulate: 2, domeniuScos: null });
  assert.deepEqual([p.intrebati, p.anulate], [["cus_singur"], ["sub_a", "sub_b"]]);

  /* Acelasi client pe doua magazine: nu se stie care abonament e al cui, deci nu se anuleaza nimic. */
  const s2 = await scena();
  await abonament(s2, s2.magazin, { stripe_customer_id: "cus_comun", stripe_subscription_id: null });
  await abonament(s2, s2.frate, { stripe_customer_id: "cus_comun", stripe_subscription_id: null });
  const p2 = platiFalse({ cus_comun: ["sub_x"] });
  assert.deepEqual(await stergeMagazinul(unelte(s2, p2.plati), randul(s2, s2.magazin), s2.proprietar), { ok: true, abonamenteAnulate: 0, domeniuScos: null });
  assert.deepEqual([p2.intrebati, p2.anulate], [[], []]);
});

test("⚠⚠ „nu stiu” opreste stergerea: abonamentul necitit, serviciul de plati neconfigurat sau cazut", async () => {
  /* randul de abonament nu se poate citi */
  {
    const s = await scena();
    await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
    s.baza.cade("abonamente_magazin", "select");
    const p = platiFalse();
    const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
    assert.ok(!r.ok && r.pas === "plata");
    assert.match(r.ok ? "" : r.mesaj, /nu am șters nimic/);
    assert.ok(exista(s, s.magazin));
    assert.deepEqual(p.anulate, []);
  }
  /* serviciul de plati nu e configurat, iar magazinul are un abonament de anulat */
  for (const campuri of [{ stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" }, { stripe_customer_id: "cus_1", stripe_subscription_id: null }]) {
    const s = await scena();
    await abonament(s, s.magazin, campuri);
    const r = await stergeMagazinul(unelte(s, null), randul(s, s.magazin), s.proprietar);
    assert.ok(!r.ok && r.pas === "plata", JSON.stringify(campuri));
    assert.ok(exista(s, s.magazin));
  }
  /* ...dar fara nimic de anulat, lipsa serviciului de plati nu opreste nimic */
  {
    const s = await scena();
    await abonament(s, s.magazin, { stripe_customer_id: null, stripe_subscription_id: null, sursa: "admin" });
    assert.equal((await stergeMagazinul(unelte(s, null), randul(s, s.magazin), s.proprietar)).ok, true);
  }
  /* serviciul de plati cade la intrebare */
  {
    const s = await scena();
    await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: null });
    const plati: PlatiMagazin = { activeAleClientului: async () => { throw new Error("cazut"); }, anuleaza: async () => {} };
    const r = await stergeMagazinul(unelte(s, plati), randul(s, s.magazin), s.proprietar);
    assert.ok(!r.ok && r.pas === "plata");
    assert.ok(exista(s, s.magazin));
  }
});

test("⚠ anularea care cade lasa magazinul intreg, iar mesajul spune daca o parte s-a anulat deja", async () => {
  {
    const s = await scena();
    await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
    const p = platiFalse({}, ["sub_1"]);
    const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
    assert.ok(!r.ok && r.pas === "plata");
    assert.match(r.ok ? "" : r.mesaj, /nu am șters nimic/);
    assert.ok(exista(s, s.magazin));
  }
  {
    const s = await scena();
    await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: null });
    const p = platiFalse({ cus_1: ["sub_a", "sub_b"] }, ["sub_b"]);
    const r = await stergeMagazinul(unelte(s, p.plati), randul(s, s.magazin), s.proprietar);
    assert.ok(!r.ok && r.pas === "plata");
    assert.match(r.ok ? "" : r.mesaj, /O parte din abonament a fost anulată.*NU a fost șters/);
    assert.deepEqual(p.anulate, ["sub_a"]);
    assert.ok(exista(s, s.magazin));
  }
});

test("domeniul propriu se scoate din rutare doar daca nu-l mai foloseste alt magazin", async () => {
  {
    const s = await scena({ custom_domain: "desters.ro" });
    const d = { scoase: [] as string[] };
    const r = await stergeMagazinul(unelte(s, platiFalse().plati, d), randul(s, s.magazin), s.proprietar);
    assert.deepEqual(r, { ok: true, abonamenteAnulate: 0, domeniuScos: "desters.ro" });
    assert.deepEqual(d.scoase, ["desters.ro"]);
  }
  {
    const s = await scena({ custom_domain: "comun.ro" });
    s.baza.schimba("businesses", (b) => b.id === s.strain, { custom_domain: "comun.ro" });
    const d = { scoase: [] as string[] };
    const r = await stergeMagazinul(unelte(s, platiFalse().plati, d), randul(s, s.magazin), s.proprietar);
    assert.deepEqual(r, { ok: true, abonamenteAnulate: 0, domeniuScos: null });
    assert.deepEqual(d.scoase, [], "magazinul celuilalt ar fi ramas fara rutare");
    assert.equal(exista(s, s.magazin), false);
  }
});

test("⚠ domeniul care nu se poate scoate opreste stergerea, iar mesajul spune ca abonamentul e deja anulat", async () => {
  const s = await scena({ custom_domain: "desters.ro" });
  await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  const p = platiFalse();
  const d = { scoase: [] as string[], reuseste: false };
  const r = await stergeMagazinul(unelte(s, p.plati, d), randul(s, s.magazin), s.proprietar);
  assert.ok(!r.ok && r.pas === "domeniu");
  assert.match(r.ok ? "" : r.mesaj, /desters\.ro nu a putut fi scos din rutare\. Magazinul NU a fost șters\. Abonamentul a fost deja anulat\./);
  assert.ok(exista(s, s.magazin));
  assert.deepEqual(p.anulate, ["sub_1"]);

  /* Gazduirea arunca in loc sa raspunda: tot refuz, nu o stergere pe jumatate. */
  const s2 = await scena({ custom_domain: "desters.ro" });
  const cuAruncare: Unelte = { ...unelte(s2, platiFalse().plati), scoateDomeniul: async () => { throw new Error("gazduirea a cazut"); } };
  const r2 = await stergeMagazinul(cuAruncare, randul(s2, s2.magazin), s2.proprietar);
  assert.ok(!r2.ok && r2.pas === "domeniu");
  assert.ok(exista(s2, s2.magazin));
});

test("⚠⚠ un magazin prea mare e refuzat INAINTE sa se fi atins abonamentul sau domeniul", async () => {
  const s = await scena({ custom_domain: "mare.ro" });
  await abonament(s, s.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  await s.baza.from("orders").insert(Array.from({ length: PREA_MARE_DE_LA }, () => ({ business_id: s.magazin })));
  const p = platiFalse();
  const d = { scoase: [] as string[] };
  const r = await stergeMagazinul(unelte(s, p.plati, d), randul(s, s.magazin), s.proprietar);
  assert.ok(!r.ok && r.pas === "marime");
  assert.match(r.ok ? "" : r.mesaj, /prea multe produse și comenzi.*Suport/);
  assert.deepEqual([p.anulate, d.scoase], [[], []], "nimic atins");
  assert.ok(exista(s, s.magazin));

  /* La prag inca se sterge: 2 produse si 1 comanda din scena, plus cat mai e pana la prag. */
  const s2 = await scena();
  await s2.baza.from("orders").insert(Array.from({ length: PREA_MARE_DE_LA - 3 }, () => ({ business_id: s2.magazin })));
  assert.equal((await stergeMagazinul(unelte(s2, platiFalse().plati), randul(s2, s2.magazin), s2.proprietar)).ok, true);

  /* „Nu stiu cat de mare e” nu sterge. */
  const s3 = await scena();
  s3.baza.cade("products", "select");
  const r3 = await stergeMagazinul(unelte(s3, platiFalse().plati), randul(s3, s3.magazin), s3.proprietar);
  assert.ok(!r3.ok && r3.pas === "marime");
  assert.ok(exista(s3, s3.magazin));
});

test("⚠⚠ se sterge doar magazinul dat, al proprietarului dat: altfel nimic", async () => {
  /* Magazinul a trecut la alt om intre poarta si stergere: garda din filtru nu-l lasa sters. */
  const s = await scena();
  s.baza.schimba("businesses", (b) => b.id === s.magazin, { user_id: idCont(2) });
  const r = await stergeMagazinul(unelte(s, platiFalse().plati), randul(s, s.magazin), s.proprietar);
  assert.ok(!r.ok && r.pas === "baza");
  assert.match(r.ok ? "" : r.mesaj, /NU a fost șters.*Suport/);
  assert.ok(exista(s, s.magazin));
  for (const tabel of TABELE_FARA_CHEIE) assert.equal(s.baza.randuri(tabel).length, 3, `${tabel}: curatenia nu porneste daca magazinul n-a fost sters`);

  /* Baza cade chiar la stergere, dupa ce abonamentul si domeniul au fost atinse: mesajul le spune pe amandoua. */
  const s2 = await scena({ custom_domain: "desters.ro" });
  await abonament(s2, s2.magazin, { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  s2.baza.cade("businesses", "delete");
  const r2 = await stergeMagazinul(unelte(s2, platiFalse().plati, { scoase: [] }), randul(s2, s2.magazin), s2.proprietar);
  assert.ok(!r2.ok && r2.pas === "baza");
  assert.match(r2.ok ? "" : r2.mesaj, /Abonamentul a fost deja anulat\. Domeniul desters\.ro a fost scos din rutare\. Scrie-ne din Suport/);
  assert.ok(exista(s2, s2.magazin));

  /* Curatenia de dupa (tabelele fara cheie, coloanele de pe cont) poate cadea: magazinul e sters si raspunsul e bun. */
  const s3 = await scena();
  s3.baza.cade(TABELE_FARA_CHEIE[0], "delete");
  s3.baza.cadeFunctia("aduce_planul_contului_la_zi");
  assert.equal((await stergeMagazinul(unelte(s3, platiFalse().plati), randul(s3, s3.magazin), s3.proprietar)).ok, true);
  assert.equal(exista(s3, s3.magazin), false);
});

test("lista tabelelor fara cheie straina e cea masurata pe baza", () => {
  assert.deepEqual([...TABELE_FARA_CHEIE].sort(), [
    "aboutyou_bulk_jobs", "aboutyou_ceas_stare", "aboutyou_intentii", "aboutyou_listari_scoase", "aboutyou_sku_istoric",
    "aboutyou_veghe", "aboutyou_webhook_inbox",
  ]);
  assert.equal(PREA_MARE_DE_LA, 6000);
});

test("mutarea proprietatii: baza hotaraste, aici se citeste raspunsul ei", async () => {
  const s = await scena();
  const chemari: Rand[] = [];
  let raspuns: unknown = { stare: "mutata" };
  s.baza.functie("muta_proprietatea_magazinului", (a) => { chemari.push(a); return raspuns; });
  const admin = client(s.baza);

  assert.deepEqual(await mutaProprietatea(admin, s.magazin, s.proprietar, idCont(2)), { ok: true });
  assert.deepEqual(chemari, [{ p_magazin: s.magazin, p_de_la: s.proprietar, p_catre: idCont(2) }]);

  const asteptate: [unknown, RegExp][] = [
    [{ stare: "nu_e_membru_activ" }, /om din echipă care are acces acum/],
    [{ stare: "acelasi_om" }, /deja proprietarul/],
    [{ stare: "nu_e_proprietar" }, /Doar proprietarul/],
    [{ stare: "fara_rol_de_administrator" }, /Nu am putut muta/],
    [{ stare: "altceva" }, /Nu am putut muta/],
    [null, /Nu am putut muta/],
    ["mutata", /Nu am putut muta/],
    [[{ stare: "mutata" }], /Nu am putut muta/],
  ];
  for (const [ce, tipar] of asteptate) {
    raspuns = ce;
    const r = await mutaProprietatea(admin, s.magazin, s.proprietar, idCont(2));
    assert.equal(r.ok, false, JSON.stringify(ce));
    assert.match(r.ok ? "" : r.mesaj, tipar);
  }
  s.baza.cadeFunctia("muta_proprietatea_magazinului");
  assert.equal((await mutaProprietatea(admin, s.magazin, s.proprietar, idCont(2))).ok, false, "baza n-a raspuns");
});
