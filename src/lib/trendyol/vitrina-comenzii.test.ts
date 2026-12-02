import test from "node:test";
import assert from "node:assert/strict";
import { vitrinaDeDestinatie } from "./vitrina-comenzii";
import type { TrendyolShipmentPackage } from "./types";

/*
 * ═════════════════════════════════════════════════════════════════════════════
 * DIN CE TARA VINE O COMANDA TRENDYOL                                 (01.12.2026)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Comenzile din alte tari se citesc cu vitrina de destinatie. Lista vitrinelor unui magazin nu o scria nimeni, deci
 * citirea lor nu pornea niciodata. De aici se umple din dovada: tara primului pachet vazut de acolo.
 */

const pachet = (p: Record<string, unknown>) =>
  ({ shipmentPackageId: 1, orderNumber: "1", lines: [], ...p }) as TrendyolShipmentPackage;

test("⚠ tara clientului hotaraste: un pachet din Bulgaria ori Grecia arata vitrina lui", () => {
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: "BG" }), "RO"), "BG");
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: "GR" }), "RO"), "GR");
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: " gr " }), "RO"), "GR", "litere mici si spatii");
});

test("⚠ adresa depozitului din Romania nu ascunde o comanda greceasca", () => {
  /* Cazul masurat: 46 de comenzi in euro cu adresa de livrare in Romania, toate la acelasi depozit. */
  assert.equal(
    vitrinaDeDestinatie(pachet({ orderCountryCode: "GR", shipmentAddress: { countryCode: "RO", city: "Stefanestii de Jos" } }), "RO"),
    "GR",
  );
});

test("⚠ cand tara clientului e spusa si e cea a magazinului, adresa nu o mai contrazice", () => {
  assert.equal(
    vitrinaDeDestinatie(pachet({ orderCountryCode: "RO", shipmentAddress: { countryCode: "BG" } }), "RO"),
    null,
  );
});

test("fara tara clientului, ramane tara din adresa de livrare", () => {
  assert.equal(vitrinaDeDestinatie(pachet({ shipmentAddress: { countryCode: "BG" } }), "RO"), "BG");
  assert.equal(vitrinaDeDestinatie(pachet({ shipmentAddress: { countryCode: "RO" } }), "RO"), null);
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: "", shipmentAddress: { countryCode: "gr" } }), "RO"), "GR");
});

test("o tara care nu e vitrina cunoscuta, una mascata ori lipsa: nu se porneste nimic", () => {
  for (const tara of ["TR", "US", "***", "", null, undefined, 7]) {
    assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: tara }), "RO"), null, `tara ${String(tara)}`);
    assert.equal(vitrinaDeDestinatie(pachet({ shipmentAddress: { countryCode: tara } }), "RO"), null, `adresa ${String(tara)}`);
  }
  assert.equal(vitrinaDeDestinatie(pachet({}), "RO"), null);
});

test("originea magazinului nu e mereu Romania: pentru un magazin din Grecia, Romania e vitrina straina", () => {
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: "RO" }), "GR"), "RO");
  assert.equal(vitrinaDeDestinatie(pachet({ orderCountryCode: "GR" }), "GR"), null);
});
