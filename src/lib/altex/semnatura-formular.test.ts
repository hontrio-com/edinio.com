import test from "node:test";
import assert from "node:assert/strict";
import { campuriCaObiect, interogare } from "./client";
import { semnatura } from "./semnatura";
import { campuriAwb } from "./awb-cerere";

/*
 * Semnatura cererilor cu FORMULAR (factura, AWB) si a celor GET cu liste, verificata cu PHP 8.4.
 *
 * Serverul Altex reface parametrii din `$_POST` (formular, fara fisiere) si din `$_GET` (interogare), adica din
 * parserul PHP al sirului de interogare. Vectorii de mai jos au semnatura scoasa din PHP: `parse_str` pe corpul
 * codat ca formular (acelasi parser ca `$_POST`), apoi exemplul lor din documentatie (`http_build_query` cu `|`,
 * RFC 3986, sha512). 7 din 7 identice, pe 04.12.2026. Cheile sunt cele din exemplul lor.
 */

const PUB = "ba5633f6156159807a2c44b1ecc8b6bd";
const PRIV = "a7c8e7bee0c5d38f96d3dfb436b0e63a";
/* 29 februarie, intr-un an bisect: `ddmm` = 2902. */
const ZI = new Date(Date.UTC(2028, 1, 29, 12));

test("factura: campurile formularului, cu lista de linii, semneaza ca $_POST", () => {
  const campuri: [string, string][] = [
    ["name", "Factura EDN 0123"], ["comments", "Plată: ramburs (100%) & livrare"],
    ["products[0]", "101"], ["products[1]", "102"], ["invoice_number", "123"],
  ];
  assert.deepEqual(campuriCaObiect(campuri), {
    name: "Factura EDN 0123", comments: "Plată: ramburs (100%) & livrare", products: ["101", "102"], invoice_number: "123",
  });
  assert.equal(
    semnatura(PUB, PRIV, campuriCaObiect(campuri), ZI),
    "2902ac1e38088c2ba3b6c735af594ef35f03fbc7a63f4a11a89f9c32a80b5776a8aaf383388b93ef5688b21612a44ad2f6d5db99b4fed06a9b5fec379bc2e5f34853",
  );
});

test("AWB extern: numarul si curierul", () => {
  const campuri: [string, string][] = [["number", "1234567890"], ["courier_id", "7"]];
  assert.equal(
    semnatura(PUB, PRIV, campuriCaObiect(campuri), ZI),
    "2902e338b5b0285c941bf761ddf6c61b6d2e1f8f8c9571b32661051f7e0eb05de4a4072f66c5785404466af4338b78d01f69a8dbec2b9550d98a8bdd0eabaf65f10a",
  );
});

test("AWB generat prin Altex: diacritice, apostrof, paranteze, stelute, semnul exclamarii", () => {
  const campuri = campuriAwb({
    curierId: 3, locatieId: 11, colete: 2, greutateKg: 1.25, lungimeCm: 30, latimeCm: 20, inaltimeCm: 10, valoareDeclarata: 499.9,
    asigurare: true, format: "10x14",
    expeditor: { nume: "Magazin Ștefan S.R.L.", persoana: "Ion Popescu", telefon: "0722 123 456", adresa: "Str. Unirii nr. 5, bl. A", judet: "Iași", oras: "Iași", codPostal: "700001" },
    destinatar: { persoana: "Maria-Ioana D'Souza", telefon: "+40 733 111 222", adresa: "Bd. Eroilor (intrarea *2*) nr. 10!", judet: "Cluj", oras: "Cluj-Napoca", codPostal: "400129" },
  });
  assert.equal(
    semnatura(PUB, PRIV, campuriCaObiect(campuri), ZI),
    "2902b008942f35bfe4e7c3bc6708d6c235c799f939ae17e1201124daa8167a84ddacf8185b58e356a95d1eaa60f4f946291b6fa15f72a0233eb3ebadac4c15b40378",
  );
  /* Telefonul expeditorului pleaca numai cu cifre (le cer 10), formatul 10x14 e „1”, asigurarea „1”. */
  const m = new Map(campuri);
  assert.equal(m.get("sender_phone"), "0722123456");
  assert.equal(m.get("order_awb_format"), "1");
  assert.equal(m.get("apply_insurance"), "1");
  assert.equal(m.get("order_weight"), "1.25");
});

test("GET: interogarea trimisa si semnatura vin din ACELASI obiect, ca $_GET", () => {
  const cazuri: [Record<string, unknown>, string][] = [
    [{ product_codes: ["0f3a2b1c4d5e6f708192a3b4c5d6e7f8-1a2b3c4d5e6f7081", "x y"], page_nr: 1, items_per_page: 100 },
      "2902ddebf32677f2212687fb1b50a4a0bf1069b2bf4639c0d98266878db836c874f40d39b0496facb64f979a51e8bbcaa42bce9c12d1b4028de6eb1333e81b928fdb"],
    [{ start_date: "2026-12-01", page_nr: 2, items_per_page: 100 },
      "29028b78f286bd6ee8e5cc113e173566c9f0767f9e947927b638df9686c241f63235230a144f03aa986534a0eedbeb8f2522ed073a4cb9ebf5b6da5b9f8d977d5212"],
    [{ eans: ["5941234567890"], page_nr: 1, items_per_page: 100 },
      "290263c13d6593da4ef400963344a20db8b4879fc5e0b9ccb6301c3403ae35284d3531c32b384a82f378062c19bf63178f7b92de8335bc37794e44dfc7b239390303"],
    [{ product_ids: ["65a11f80eec78f7f2a333115", "65a7cd9dadbb5d3e964f84c2"], page_nr: 1, items_per_page: 100 },
      "2902fdce7faaef7f956aff7006b640f45bc40143516f17d4a2aa6696842aa28566f54917eadbdcb2082b6622c54abbd4fb0e2d41ae86efe7243e6bdb435ba76b9b13"],
  ];
  for (const [params, asteptata] of cazuri) assert.equal(semnatura(PUB, PRIV, params, ZI), asteptata, JSON.stringify(params));
  /* Lista se scrie cu paranteze codate, ca in PHP; spatiul e `%20`. */
  assert.equal(interogare({ product_codes: ["a b", "c"], page_nr: 1 }), "product_codes%5B0%5D=a%20b&product_codes%5B1%5D=c&page_nr=1");
  assert.equal(interogare(undefined), "");
});

test("campurile cu index explicit si fara index devin aceeasi lista", () => {
  assert.deepEqual(campuriCaObiect([["a[]", "1"], ["a[]", "2"]]), { a: ["1", "2"] });
  assert.deepEqual(campuriCaObiect([["a[0]", "1"], ["a[1]", "2"], ["b", "x"]]), { a: ["1", "2"], b: "x" });
});
