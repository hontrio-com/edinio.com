import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { elementele, mesajAltex, verdictDinStatus } from "./client";
import { asteptareaDupaPauze, asteptareaDupaRefuz, INCERCARI_MAXIME } from "./coada";
import { deCititInDetaliu, liniileDeFacturat, numarFacturaIntreg } from "./sync";
import { eanExistent, idDinRaspuns } from "./oferte";
import { amprentaCheii, cheiaSePotriveste, cheieAprobariNoua, idProdusDinApel } from "./aprobare";
import { campuriAwb, cerereAwbGresita, type CerereAwbAltex } from "./awb-cerere";
import { citesteConfigAltex, configAltexFaraSecrete } from "./config";
import { curierAltexPentru } from "./nomenclator";

/* ── clientul: verdictele si mesajele lor ── */

test("verdictele: cheile opresc magazinul, panele se reiau, refuzurile ard o incercare", () => {
  for (const s of [401, 403]) assert.equal(verdictDinStatus(s), "chei");
  for (const s of [0, 408, 425, 429, 500, 502, 503]) assert.equal(verdictDinStatus(s), "trecatoare", String(s));
  for (const s of [400, 404, 405, 409, 415, 422]) assert.equal(verdictDinStatus(s), "refuz", String(s));
});

test("mesajul lor: lista, obiect pe campuri (Symfony) sau nimic", () => {
  /* Masurat pe viu, fara chei: `{"message":["Access Denied."],"status":"error","data":[]}`. */
  assert.equal(mesajAltex({ message: ["Access Denied."], status: "error", data: [] }, 401), "Access Denied.");
  assert.equal(mesajAltex({ message: { ean: ["This EAN is already exists on marketplace."], offer: { price: "Too low" } } }, 400),
    "ean: This EAN is already exists on marketplace.; offer.price: Too low");
  assert.equal(mesajAltex(null, 502), "Altex a răspuns cu codul 502.");
  assert.equal(mesajAltex({ message: ["a", "a"] }, 400), "a", "fara repetitii");
});

test("lista din `data.items`: tablou sau obiect pe id", () => {
  assert.deepEqual(elementele({ items: [{ id: 1 }] }), [{ id: 1 }]);
  assert.deepEqual(elementele({ items: { 7: { id: 7 } } as never }), [{ id: 7 }]);
  assert.deepEqual(elementele(null), []);
});

test("id-urile din raspunsul de creare, oricum ar veni", () => {
  assert.equal(idDinRaspuns(["65a1"], 0), "65a1");
  assert.equal(idDinRaspuns({ 0: { id: 17 } }, 0), "17");
  assert.equal(idDinRaspuns({ 0: { offer_id: 9 } }, 0), "9");
  assert.equal(idDinRaspuns(42, 0), "42");
  assert.equal(idDinRaspuns({}, 0), null);
  assert.equal(idDinRaspuns(null, 0), null);
});

test("refuzul pentru EAN existent se recunoaste (textul din ghidul easySales)", () => {
  assert.equal(eanExistent("ean: This EAN is already exists on marketplace."), true);
  assert.equal(eanExistent("Altex does not allow EAN duplicates"), true);
  assert.equal(eanExistent("price: Too low"), false);
});

/* ── coada ── */

test("asteptarile: panele 1, 2, 5, 10, 30 de minute apoi orar; refuzurile tot mai rar; abandon dupa 5", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((p) => asteptareaDupaPauze(p) / 60_000), [1, 2, 5, 10, 30, 60, 60]);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => asteptareaDupaRefuz(i) / 60_000), [10, 20, 40, 80, 80]);
  assert.equal(INCERCARI_MAXIME, 5);
});

/* ── comenzile: ce se citeste in detaliu ── */

test("detaliile se cer pentru comenzile noi, cele schimbate si cele deschise necitite de 3 ore", () => {
  const acum = Date.parse("2026-12-04T12:00:00Z");
  const stiute = new Map([
    [2, { status_la_ei: 1, stare: "importata", ultima_citire: "2026-12-04T11:59:00Z" }],
    [3, { status_la_ei: 2, stare: "importata", ultima_citire: "2026-12-04T11:59:00Z" }],
    [4, { status_la_ei: 2, stare: "carantina", ultima_citire: "2026-12-04T11:59:00Z" }],
    [5, { status_la_ei: 2, stare: "importata", ultima_citire: "2026-12-04T08:00:00Z" }],
    [6, { status_la_ei: 9, stare: "importata", ultima_citire: "2026-12-01T08:00:00Z" }],
  ]);
  const lista = [{ order_id: 1, status: 1 }, { order_id: 2, status: 1 }, { order_id: 3, status: 7 }, { order_id: 4, status: 2 }, { order_id: 5, status: 2 }, { order_id: 6, status: 9 }, { order_id: -1 }];
  /* Noua (1), starea schimbata (3), carantina (4), deschisa veche (5); nu cea neschimbata (2), nici cea finalizata (6). */
  assert.deepEqual(deCititInDetaliu(lista, stiute, acum), [1, 3, 4, 5]);
  assert.deepEqual(deCititInDetaliu(lista, stiute, acum, 2), [1, 3], "plafonul pastreaza ordinea importantei");
});

test("factura: numarul ca intreg, din cifrele de la coada; liniile active", () => {
  assert.equal(numarFacturaIntreg("EDN0123"), 123);
  assert.equal(numarFacturaIntreg("EDN 2026 0045"), 45);
  assert.equal(numarFacturaIntreg("FACT-ABC"), null);
  assert.equal(numarFacturaIntreg("EDN0000"), null);
  assert.deepEqual(liniileDeFacturat([{ id: 1, activa: true }, { id: 2, activa: false }, { id: 3 }, { id: "x" }]), [1, 3]);
  assert.deepEqual(liniileDeFacturat(null), []);
});

/* ── anuntul aprobarilor ── */

test("cheia adresei: lunga, aleatoare, comparata dupa amprenta; apelul nu poarta decat un id", () => {
  const cheie = cheieAprobariNoua();
  assert.match(cheie, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(cheie, cheieAprobariNoua());
  const amprenta = amprentaCheii(cheie);
  assert.equal(cheiaSePotriveste(cheie, amprenta), true);
  assert.equal(cheiaSePotriveste(cheieAprobariNoua(), amprenta), false);
  assert.equal(cheiaSePotriveste("scurta", amprentaCheii("scurta")), false, "forma gresita nu ajunge la comparatie");
  assert.equal(cheiaSePotriveste(cheie, undefined), false);
  assert.equal(idProdusDinApel("65a11f80eec78f7f2a333115"), "65a11f80eec78f7f2a333115");
  assert.equal(idProdusDinApel("x'; drop table"), null);
});

test("⚠ ruta apelului nu scrie nimic din corp: doar porneste recitirea autentificata", () => {
  const ruta = readFileSync("src/app/api/altex/aprobare/[magazin]/[cheie]/route.ts", "utf8");
  assert.match(ruta, /cheiaSePotriveste\(cheie, config\.callback_amprenta\)/);
  assert.match(ruta, /verificaAprobarile\(admin, ctx, 20, produs \?\? undefined\)/);
  assert.doesNotMatch(ruta, /\.(update|insert|upsert)\(/);
  assert.match(ruta, /rateLimit\(/);
});

/* ── configurarea si secretele ── */

test("configurarea: orice forma iese completa, cu limite; secretele nu coboara in browser", () => {
  const c = citesteConfigAltex({ connected: true, public_key: "pub", private_key: "priv", callback_token: "tok", callback_amprenta: "amp", livrare_min: 5, livrare_max: 2, marja_minima: 90, harta_categorii: { Huse: { categorie_id: 1, set_atribute_id: 2 }, Rau: { categorie_id: "x" } } });
  assert.equal(c.livrare_max, 5, "maximul nu poate fi sub minim");
  assert.equal(c.marja_minima, 50);
  assert.deepEqual(Object.keys(c.harta_categorii), ["Huse"]);
  assert.equal(c.accepta_automat, true, "implicit pornit, ca la eMAG");
  const jos = configAltexFaraSecrete(c) as Record<string, unknown>;
  assert.equal("private_key" in jos || "callback_token" in jos || "callback_amprenta" in jos, false);
  assert.equal(jos.areCheiePrivata, true);
  assert.deepEqual(citesteConfigAltex(null).harta_categorii, {});
});

/* ── AWB-ul ── */

const CERERE: CerereAwbAltex = {
  curierId: 3, locatieId: 11, colete: 1, greutateKg: 2, lungimeCm: 30, latimeCm: 20, inaltimeCm: 10, valoareDeclarata: 100,
  asigurare: false, format: "A4",
  expeditor: { nume: "SRL", persoana: "Ion", telefon: "0722123456", adresa: "Str. 1", judet: "Iasi", oras: "Iasi", codPostal: "700001" },
  destinatar: { persoana: "Ana", telefon: "0733111222", adresa: "Str. 2", judet: "Cluj", oras: "Cluj-Napoca", codPostal: "400129" },
};

test("cererea de AWB: ce lipseste se spune inainte de orice cerere", () => {
  assert.equal(cerereAwbGresita(CERERE), null);
  assert.match(cerereAwbGresita({ ...CERERE, destinatar: { ...CERERE.destinatar, codPostal: "" } })!, /Altex nu îl dă/);
  assert.match(cerereAwbGresita({ ...CERERE, expeditor: { ...CERERE.expeditor, telefon: "12345" } })!, /10 cifre/);
  assert.match(cerereAwbGresita({ ...CERERE, greutateKg: 0 })!, /Greutatea/);
  assert.match(cerereAwbGresita({ ...CERERE, curierId: 0 })!, /curierul/);
  const m = new Map(campuriAwb(CERERE));
  assert.equal(m.get("order_awb_format"), "0");
  assert.equal(m.get("apply_insurance"), "0");
  assert.equal(m.get("document_type"), "pdf");
  assert.equal(m.get("address_id"), "11");
});

test("curierul Altex se potriveste pe cuvinte, nu pe nume exact", () => {
  const lista = [{ id: 1, name: "Fan Courier" }, { id: 2, name: "Urgent Cargus" }, { id: 3, name: "Sameday" }, { id: 4, name: "DPD Romania" }];
  assert.equal(curierAltexPentru("FAN Courier", lista), 1);
  assert.equal(curierAltexPentru("Cargus", lista), 2);
  assert.equal(curierAltexPentru("Sameday", lista), 3);
  assert.equal(curierAltexPentru("DPD", lista), 4);
  assert.equal(curierAltexPentru("GLS", lista), null, "lipsa din lista lor: se spune, nu se ghiceste");
  assert.equal(curierAltexPentru("curierul magazinului", lista), null);
});
