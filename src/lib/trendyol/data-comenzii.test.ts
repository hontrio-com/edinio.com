import test from "node:test";
import assert from "node:assert/strict";
import {
  DECALAJ_ORDER_DATE_MS, INTARZIERE_NESIGURA_MS, INTARZIERE_SIGURA_MS,
  dataComenziiTrendyol, dataDeScris, indreptareaDatei,
} from "./data-comenzii";
import type { TrendyolShipmentPackage } from "./types";

/*
 * ═════════════════════════════════════════════════════════════════════════════
 * DATA COMENZII TRENDYOL E A LOR, NU CLIPA IN CARE AM VAZUT-O NOI     (01.12.2026)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Un magazin a vazut intr-o zi 84 de comenzi „de azi”. Zece erau de azi; 74 erau comenzi din alte tari, puse cu doua
 * pana la sapte saptamani inainte si deja livrate, pe care le vedeam prima oara. Se scriau cu clipa intrarii.
 */

const MIN = 60_000;
const ORA = 60 * MIN;
const ZI = 24 * ORA;
const ACUM = Date.UTC(2026, 11, 1, 12, 0, 0);

const pachet = (p: Partial<TrendyolShipmentPackage> & Record<string, unknown>) =>
  ({ shipmentPackageId: 1, orderNumber: "1", lines: [], ...p }) as TrendyolShipmentPackage;

test("⚠ exemplul din documentatia lor: `orderDate` e cu trei ore peste prima intrare din istoric", () => {
  /* Cifrele lor, din raspunsul de exemplu al getShipmentPackages. */
  const d = dataComenziiTrendyol(pachet({
    orderDate: 1762253333685,
    packageHistories: [{ createdDate: 1762242537624, status: "Awaiting" }, { createdDate: 1762242600000, status: "Created" }],
  }));
  assert.deepEqual(d, { ms: 1762253333685 - DECALAJ_ORDER_DATE_MS, sigura: true });
  /* Adica la patru secunde de nasterea pachetului, nu la trei ore. */
  assert.ok(Math.abs((d as { ms: number }).ms - 1762242537624) < 10_000);
});

test("⚠ daca la ei `orderDate` vine totusi ca epoca obisnuita, istoricul o spune si nu se mai scad trei ore", () => {
  const pusa = ACUM - 20 * ZI;
  const d = dataComenziiTrendyol(pachet({ orderDate: pusa + 3_000, packageHistories: [{ createdDate: pusa }] }));
  assert.deepEqual(d, { ms: pusa + 3_000, sigura: true });
});

test("fara istoric ramane citirea din documentatie, dar marcata nesigura", () => {
  const pusa = ACUM - 20 * ZI;
  assert.deepEqual(
    dataComenziiTrendyol(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS })),
    { ms: pusa, sigura: false },
  );
  /* Un istoric gol ori stricat nu dovedeste nimic. */
  for (const istoric of [[], [{}], [{ createdDate: "nu e numar" }], "text", null]) {
    assert.deepEqual(
      dataComenziiTrendyol(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS, packageHistories: istoric as never })),
      { ms: pusa, sigura: false },
    );
  }
});

test("⚠ un pachet refacut mai tarziu (istoricul incepe dupa comanda) nu muta comanda la ziua refacerii", () => {
  const pusa = ACUM - 20 * ZI;
  const d = dataComenziiTrendyol(pachet({
    orderDate: pusa + DECALAJ_ORDER_DATE_MS,
    packageHistories: [{ createdDate: pusa + 5 * ZI }, { createdDate: pusa + 6 * ZI }],
  }));
  assert.deepEqual(d, { ms: pusa, sigura: false });
});

test("fara `orderDate`, clipa nasterii pachetului e cea mai veche intrare din istoric, oricum ar fi ordonat", () => {
  const pusa = ACUM - 3 * ZI;
  assert.deepEqual(
    dataComenziiTrendyol(pachet({ packageHistories: [{ createdDate: pusa + 2 * ORA }, { createdDate: pusa }, { createdDate: pusa + ORA }] })),
    { ms: pusa, sigura: true },
  );
  assert.equal(dataComenziiTrendyol(pachet({})), null);
  for (const stricat of [0, -5, Number.NaN, "", "abc", null]) {
    assert.equal(dataComenziiTrendyol(pachet({ orderDate: stricat as never })), null, `orderDate = ${String(stricat)}`);
  }
});

test("`orderDate` scris ca text numeric se citeste la fel", () => {
  const pusa = ACUM - 9 * ZI;
  assert.deepEqual(
    dataComenziiTrendyol(pachet({ orderDate: String(pusa + DECALAJ_ORDER_DATE_MS) as never, packageHistories: [{ createdDate: pusa }] })),
    { ms: pusa, sigura: true },
  );
});

test("⚠ o comanda vazuta la timp isi pastreaza clipa scrierii: nu se scrie nicio data", () => {
  for (const intarziere of [0, 20_000, 2 * MIN, INTARZIERE_SIGURA_MS]) {
    const pusa = ACUM - intarziere;
    assert.equal(
      dataDeScris(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS, packageHistories: [{ createdDate: pusa }] }), ACUM),
      null, `intarziere de ${intarziere} ms`,
    );
  }
});

test("⚠ o comanda vazuta cu intarziere isi primeste data adevarata", () => {
  for (const intarziere of [INTARZIERE_SIGURA_MS + 1, 3 * ORA, 2 * ZI, 45 * ZI]) {
    const pusa = ACUM - intarziere;
    assert.equal(
      dataDeScris(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS, packageHistories: [{ createdDate: pusa }] }), ACUM),
      new Date(pusa).toISOString(), `intarziere de ${intarziere} ms`,
    );
  }
});

test("⚠ citirea nesigura nu muta o comanda proaspata cu trei ore in urma: sub sase ore nu se atinge", () => {
  /* Daca la ei `orderDate` ar fi de fapt epoca obisnuita si n-am avea istoric, o comanda de acum ar parea de acum
     trei ore. Pragul de sase ore o lasa pe loc. */
  const proaspataCititaGresit = pachet({ orderDate: ACUM - 10_000 });
  assert.equal(dataDeScris(proaspataCititaGresit, ACUM), null);
  assert.equal(dataDeScris(pachet({ orderDate: ACUM - INTARZIERE_NESIGURA_MS + DECALAJ_ORDER_DATE_MS }), ACUM), null);
  /* Peste prag, data se scrie si fara istoric. */
  const pusa = ACUM - 20 * ZI;
  assert.equal(dataDeScris(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS }), ACUM), new Date(pusa).toISOString());
});

test("o data din viitor ori absurd de veche nu se scrie", () => {
  assert.equal(dataDeScris(pachet({ orderDate: ACUM + 2 * ZI + DECALAJ_ORDER_DATE_MS }), ACUM), null);
  assert.equal(dataDeScris(pachet({ orderDate: ACUM - 5 * 365 * ZI }), ACUM), null);
  assert.equal(indreptareaDatei(pachet({ orderDate: ACUM + 2 * ZI + DECALAJ_ORDER_DATE_MS }), ACUM), null);
  assert.equal(indreptareaDatei(pachet({ orderDate: ACUM - 5 * 365 * ZI }), ACUM), null);
  assert.equal(indreptareaDatei(pachet({}), ACUM), null);
});

test("⚠ indreptarea unei comenzi deja scrise: data buna si pragul peste care data scrisa e socotita gresita", () => {
  const pusa = ACUM - 30 * ZI;
  const sigura = indreptareaDatei(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS, packageHistories: [{ createdDate: pusa }] }), ACUM);
  assert.deepEqual(sigura, {
    data: new Date(pusa).toISOString(),
    scrisaDupa: new Date(pusa + INTARZIERE_SIGURA_MS).toISOString(),
  });
  const nesigura = indreptareaDatei(pachet({ orderDate: pusa + DECALAJ_ORDER_DATE_MS }), ACUM);
  assert.deepEqual(nesigura, {
    data: new Date(pusa).toISOString(),
    scrisaDupa: new Date(pusa + INTARZIERE_NESIGURA_MS).toISOString(),
  });
  /* O comanda proaspata are si ea o „indreptare”, dar garda din baza (`created_at` > prag) nu o lasa sa scrie. */
  const proaspata = indreptareaDatei(pachet({ orderDate: ACUM - 5_000 + DECALAJ_ORDER_DATE_MS, packageHistories: [{ createdDate: ACUM - 5_000 }] }), ACUM);
  assert.equal(proaspata?.scrisaDupa, new Date(ACUM - 5_000 + INTARZIERE_SIGURA_MS).toISOString());
});
