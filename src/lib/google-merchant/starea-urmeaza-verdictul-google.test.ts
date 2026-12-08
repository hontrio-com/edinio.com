import assert from "node:assert/strict";
import { test, describe } from "node:test";
import { readFileSync } from "node:fs";

import { mapProductStatus } from "./client";
import { asteaptaGoogle, problemeDeAfisat } from "./probleme";

/*
 * ═══════════════════════════════════════════════════════════════
 * STAREA DIN PANOU URMEAZA VERDICTUL LUI GOOGLE              (08.12.2026)
 * ═══════════════════════════════════════════════════════════════
 *
 * ⚠⚠ La eSAFE, dupa revendicarea site-ului, Google tinea ofertele in prima verificare: pe
 * destinatii, 11.414 in asteptare si 8 respinse (listarile gratuite). Panoul arata 20.697 de
 * oferte „Respinse”, le punea pe toate in „De reparat” si deschidea pagina chiar pe fila aceea.
 *
 * Cauza: orice problema cu gravitatea DISAPPROVED facea oferta respinsa, iar Google pune
 * DISAPPROVED si pe asteptari, cu `resolution: "pending_processing"`.
 *
 * Formele de mai jos sunt cele masurate pe productie: coduri, gravitati, `resolution` cu litere
 * mici, aceeasi problema pe mai multe suprafete.
 */

const RO = ["RO"];
const DOC = "https://support.google.com/merchants/answer/12153802";

/** Destinatiile unei oferte aflate in prima verificare: toate in asteptare. */
const IN_ASTEPTARE_PE_TOT = [
  { reportingContext: "SHOPPING_ADS", pendingCountries: RO },
  { reportingContext: "FREE_LISTINGS", pendingCountries: RO },
  { reportingContext: "DISPLAY_ADS", pendingCountries: RO },
];
const PRIMA_VERIFICARE = [
  ...["SHOPPING_ADS", "DISPLAY_ADS", "DEMAND_GEN_ADS", "VIDEO_ADS"].map((reportingContext) => ({
    code: "pending_initial_policy_review_shopping_ads", severity: "DISAPPROVED", resolution: "pending_processing",
    reportingContext, description: "Pending initial review",
    detail: "Please wait up to 3 business days for the review to be completed", documentation: DOC, applicableCountries: RO,
  })),
  {
    code: "pending_initial_policy_review_free_listings", severity: "DISAPPROVED", resolution: "pending_processing",
    reportingContext: "FREE_LISTINGS", description: "Pending initial review",
    detail: "Please wait up to 3 business days for the review to be completed", documentation: DOC, applicableCountries: RO,
  },
];
const TITLU_CU_MAJUSCULE = {
  code: "title_all_caps", severity: "NOT_IMPACTED", resolution: "merchant_action",
  reportingContext: "SHOPPING_ADS", description: "Too many capital letters in title",
};
const FARA_POZA = {
  code: "item_missing_required_attribute", severity: "DISAPPROVED", resolution: "merchant_action",
  attribute: "image link", reportingContext: "SHOPPING_ADS", description: "Missing image",
};
const SITE_NEREVENDICAT = {
  code: "homepage_not_claimed", severity: "DISAPPROVED", resolution: "merchant_action",
  reportingContext: "SHOPPING_ADS", description: "Unclaimed website",
};
const POZA_SE_DESCARCA = {
  code: "image_link_pending_crawl", severity: "DISAPPROVED", resolution: "pending_processing",
  attribute: "image link", reportingContext: "FREE_LISTINGS", description: "Image not retrieved yet",
};

const stare = (itemLevelIssues: unknown[], destinationStatuses: unknown[]) =>
  mapProductStatus({ productStatus: { itemLevelIssues, destinationStatuses } }).status;

/* ══ 1. Starea scrisa in baza, din raspunsul lui Google ════════════════════ */

describe("starea ofertei, din raspunsul lui Google", () => {
  test("⚠⚠ in prima verificare oferta e „in asteptare”, nu respinsa", () => {
    assert.equal(stare([...PRIMA_VERIFICARE, TITLU_CU_MAJUSCULE], IN_ASTEPTARE_PE_TOT), "pending");
  });

  test("⚠ ce trebuie sa faca comerciantul ramane „respins”, chiar cu destinatiile in asteptare", () => {
    /* Fara poza sau pe un site nerevendicat, oferta nu se aproba oricat ar astepta: „In asteptare”
       l-ar fi lasat pe comerciant sa astepte o aprobare care nu mai vine. */
    assert.equal(stare([...PRIMA_VERIFICARE, FARA_POZA], IN_ASTEPTARE_PE_TOT), "disapproved");
    assert.equal(stare([SITE_NEREVENDICAT, ...PRIMA_VERIFICARE], IN_ASTEPTARE_PE_TOT), "disapproved");
  });

  test("⚠ o destinatie respinsa de Google ramane respinsa, oricare ar fi problemele", () => {
    assert.equal(
      stare(PRIMA_VERIFICARE, [{ reportingContext: "FREE_LISTINGS", disapprovedCountries: RO }, IN_ASTEPTARE_PE_TOT[0]]),
      "disapproved",
    );
    assert.equal(
      stare([], [{ reportingContext: "SHOPPING_ADS", approvedCountries: RO }, { reportingContext: "FREE_LISTINGS", disapprovedCountries: RO }]),
      "disapproved",
    );
  });

  test("aprobata undeva, cu poza inca in descarcare: aprobata", () => {
    assert.equal(
      stare([POZA_SE_DESCARCA], [{ reportingContext: "SHOPPING_ADS", approvedCountries: RO }, { reportingContext: "FREE_LISTINGS", pendingCountries: RO }]),
      "active",
    );
  });

  test("`resolution` se citeste fara sa conteze literele mari, iar lipsa ei e treaba comerciantului", () => {
    assert.equal(stare([{ ...POZA_SE_DESCARCA, resolution: "PENDING_PROCESSING" }], IN_ASTEPTARE_PE_TOT), "pending");
    const faraRezolvare = Object.fromEntries(Object.entries(POZA_SE_DESCARCA).filter(([cheie]) => cheie !== "resolution"));
    assert.equal(stare([faraRezolvare], IN_ASTEPTARE_PE_TOT), "disapproved");
  });

  test("fara nimic de la Google: in asteptare", () => {
    assert.equal(stare([], []), "pending");
    assert.equal(mapProductStatus({}).status, "pending");
  });

  test("problemele si destinatiile se pastreaza intocmai, pentru panou", () => {
    const r = mapProductStatus({ productStatus: { itemLevelIssues: PRIMA_VERIFICARE, destinationStatuses: IN_ASTEPTARE_PE_TOT } });
    assert.deepEqual(r.issues, PRIMA_VERIFICARE);
    assert.deepEqual(r.destinations, IN_ASTEPTARE_PE_TOT);
  });
});

/* ══ 2. Problemele care asteapta dupa Google, cum le arata panoul ══════════ */

describe("problemele care asteapta dupa Google, in panou", () => {
  /* Toate codurile cu `pending_processing` de pe productie, la 08.12.2026. */
  const CODURI_DE_ASTEPTARE = [
    "pending_initial_policy_review_shopping_ads",
    "pending_initial_policy_review_free_listings",
    "image_link_pending_crawl",
    "attribute_pending_review",
    "pending_processing_dropped_item",
  ];

  test("`asteaptaGoogle`: doar `pending_processing`, oricum ar fi scris", () => {
    assert.equal(asteaptaGoogle({ resolution: "pending_processing" }), true);
    assert.equal(asteaptaGoogle({ resolution: "PENDING_PROCESSING" }), true);
    assert.equal(asteaptaGoogle({ resolution: "merchant_action" }), false);
    assert.equal(asteaptaGoogle({}), false);
    assert.equal(asteaptaGoogle(null), false);
  });

  test("⚠ cele cinci coduri de asteptare masurate pe productie au text in romana si sunt asteptari", () => {
    const fara: string[] = [];
    for (const code of CODURI_DE_ASTEPTARE) {
      const [p] = problemeDeAfisat([{ code, severity: "DISAPPROVED", resolution: "pending_processing", description: "English text", detail: "English detail" }]);
      if (p.titlu === "English text" || p.detaliu === "English detail") fara.push(code);
      assert.equal(p.inAsteptare, true, `${code} n-a iesit ca asteptare`);
    }
    assert.deepEqual(fara, [], "coduri de asteptare ramase in engleza:\n  " + fara.join("\n  "));
  });

  test("⚠ titlul aflat in verificare nu mai e numit „poza”", () => {
    /* Masurat la eSAFE: acelasi `attribute_pending_review` vine pe `image link` si pe `title`. */
    const [titlu] = problemeDeAfisat([{ code: "attribute_pending_review", attribute: "title", severity: "DISAPPROVED", resolution: "pending_processing" }]);
    assert.doesNotMatch(titlu.titlu, /poz/i);
    assert.match(titlu.titlu, /: title$/);
    const [poza] = problemeDeAfisat([{ code: "attribute_pending_review", attribute: "image link", severity: "DISAPPROVED", resolution: "pending_processing" }]);
    assert.match(poza.titlu, /: image link$/);
  });

  test("prima verificare pe patru suprafete de reclame ramane UN rand, si e asteptare", () => {
    const randuri = problemeDeAfisat(PRIMA_VERIFICARE);
    assert.equal(randuri.length, 2, "listarile gratuite si reclamele");
    const reclame = randuri.find((r) => r.cheie.startsWith("pending_initial_policy_review_shopping_ads"))!;
    assert.equal(reclame.suprafete.length, 4);
    assert.ok(randuri.every((r) => r.inAsteptare));
  });

  test("aceeasi problema, pe o suprafata cu treaba pentru comerciant: nu mai e doar asteptare", () => {
    const [p] = problemeDeAfisat([
      { code: "image_link_pending_crawl", severity: "DISAPPROVED", resolution: "pending_processing", reportingContext: "FREE_LISTINGS" },
      { code: "image_link_pending_crawl", severity: "DISAPPROVED", resolution: "merchant_action", reportingContext: "SHOPPING_ADS" },
    ]);
    assert.equal(p.inAsteptare, false);
  });

  test("⚠ motivul respingerii vine primul, inaintea asteptarii de aceeasi gravitate", () => {
    const cheie = problemeDeAfisat([...PRIMA_VERIFICARE, TITLU_CU_MAJUSCULE, FARA_POZA]).map((p) => p.cheie);
    assert.deepEqual(cheie, [
      "item_missing_required_attribute|image link",
      "pending_initial_policy_review_shopping_ads|",
      "pending_initial_policy_review_free_listings|",
      "title_all_caps|",
    ]);
  });

  test("⚠ panoul coloreaza dupa `inAsteptare`: rosu doar ce cere ceva de la comerciant", () => {
    const panou = readFileSync("src/components/dashboard/GoogleMerchantClient.tsx", "utf8");
    const lista = panou.slice(panou.indexOf("function IssueList("), panou.indexOf("function SettingField("));
    assert.match(lista, /iss\.severitate === "DISAPPROVED" && !iss\.inAsteptare\s*\?\s*"text-destructive"/);
    assert.equal((lista.match(/text-destructive/g) ?? []).length, 1, "rosul se mai pune si pe alt drum");
  });
});
