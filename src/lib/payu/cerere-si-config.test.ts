import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { corpulComenziiPayu, extOrderIdPayu, ipPentruPayu, numarCurat, numeleClientului, telefonPentruPayu } from "./cerere";
import {
  citesteConfigPayu, clientIdPayu, greseliConfigPayu, legaturaVerificataDupaSalvare, payuGata, PAYU_CONFIG_IMPLICITA, PAYU_TITLU_IMPLICIT,
} from "./config";

const DATE = {
  posId: "300746",
  extOrderId: "0123-1a2b3c4d",
  sumaBani: 2413,
  numarComanda: "#0123",
  numeMagazin: "Casa Lumen",
  notifyUrl: "https://www.edinio.com/api/payu/notificare/1a2b3c4d-0000-4000-8000-000000000000",
  continueUrl: "https://www.edinio.com/api/payu/intoarcere/1a2b3c4d-0000-4000-8000-000000000000",
  ip: "86.120.10.20",
  client: { email: "ana@example.com", telefon: "0722 123 456", nume: "Ana Maria Pop" },
};

describe("cererea de creare a comenzii PayU", () => {
  test("campurile obligatorii din referinta lor, cu sumele ca TEXT in bani si moneda RON", () => {
    const c = corpulComenziiPayu(DATE);
    for (const camp of ["customerIp", "merchantPosId", "description", "currencyCode", "totalAmount", "products"]) {
      assert.ok(camp in c, camp);
    }
    assert.equal(c.currencyCode, "RON");
    assert.equal(c.totalAmount, "2413");
    assert.equal(c.merchantPosId, "300746");
    assert.equal(c.extOrderId, "0123-1a2b3c4d");
    assert.equal(c.notifyUrl, DATE.notifyUrl);
    assert.equal(c.continueUrl, DATE.continueUrl);
  });

  test("⚠⚠ un singur produs, cu TOTALUL: suma produselor e exact suma platita, prin constructie", () => {
    const c = corpulComenziiPayu(DATE) as { products: { name: string; unitPrice: string; quantity: string }[]; totalAmount: string };
    assert.equal(c.products.length, 1);
    assert.equal(Number(c.products[0].unitPrice) * Number(c.products[0].quantity), Number(c.totalAmount));
    assert.equal(c.products[0].name, "Comanda 0123");
  });

  test("⚠ o suma care nu e un numar intreg pozitiv de bani nu pleaca la PayU", () => {
    for (const sumaBani of [0, -1, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => corpulComenziiPayu({ ...DATE, sumaBani }), String(sumaBani));
    }
  });

  test("cumparatorul: emailul, telefonul in forma ceruta de ei, numele, limba romana", () => {
    const c = corpulComenziiPayu(DATE) as { buyer: Record<string, string> };
    assert.deepEqual(c.buyer, { language: "ro", firstName: "Ana", lastName: "Maria Pop", email: "ana@example.com", phone: "+40 722123456" });
  });

  test("⚠ datele stricate ale clientului nu opresc plata: se lasa deoparte, nu se trimit", () => {
    const c = corpulComenziiPayu({ ...DATE, client: { email: "nu e email", telefon: "suna-ma", nume: "" } }) as { buyer: Record<string, string> };
    assert.deepEqual(c.buyer, { language: "ro" });
  });

  test("descrierile intra in limitele lor (description 4000, visibleDescription 80, nume produs 255)", () => {
    const lung = "x".repeat(5000);
    const c = corpulComenziiPayu({ ...DATE, numeMagazin: lung, numarComanda: lung }) as Record<string, unknown> & { products: { name: string }[] };
    assert.ok(String(c.description).length <= 4000);
    assert.ok(String(c.visibleDescription).length <= 80);
    assert.ok(c.products[0].name.length <= 255);
  });

  test("IP-ul clientului: IPv4/IPv6 valide trec; restul devine 127.0.0.1 (PayU refuza 0.0.0.0)", () => {
    assert.equal(ipPentruPayu("86.120.10.20"), "86.120.10.20");
    assert.equal(ipPentruPayu("2a02:2f0e:3c1:1500::1"), "2a02:2f0e:3c1:1500::1");
    for (const x of ["0.0.0.0", "unknown", "", null, undefined, "256.1.1.1", "1.2.3", "::", "1:::2", "86.120.10.20, 10.0.0.1"]) {
      assert.equal(ipPentruPayu(x), "127.0.0.1", String(x));
    }
  });

  test("telefonul: numerele romanesti primesc prefixul +40; altele trec cum sunt; textul nu", () => {
    assert.equal(telefonPentruPayu("0722123456"), "+40 722123456");
    assert.equal(telefonPentruPayu("+40 722-123-456"), "+40 722123456");
    assert.equal(telefonPentruPayu("40722123456"), "+40 722123456");
    assert.equal(telefonPentruPayu("+359888123456"), "+359888123456");
    assert.equal(telefonPentruPayu("12345"), null);
    assert.equal(telefonPentruPayu("telefon"), null);
  });

  test("numele: primul cuvant e prenumele", () => {
    assert.deepEqual(numeleClientului("Ion"), { firstName: "Ion" });
    assert.deepEqual(numeleClientului("  Ion   Popescu  Junior "), { firstName: "Ion", lastName: "Popescu Junior" });
    assert.deepEqual(numeleClientului(null), {});
  });

  test("⚠ extOrderId: numarul comenzii (cautabil in panoul PayU) + 8 caractere din id-ul platii; plati diferite, id-uri diferite", () => {
    assert.equal(extOrderIdPayu("#0123", "1a2b3c4d-5e6f-4000-8000-000000000000"), "0123-1a2b3c4d");
    assert.notEqual(
      extOrderIdPayu("#0123", "1a2b3c4d-0000-4000-8000-000000000000"),
      extOrderIdPayu("#0123", "9f8e7d6c-0000-4000-8000-000000000000"),
    );
    assert.equal(numarCurat("ORD MSK/FB#730"), "ORDMSK-FB730");
    assert.ok(extOrderIdPayu("x".repeat(500), "1a2b3c4d").length <= 49);
    assert.equal(numarCurat(""), "comanda");
  });
});

describe("configurarea PayU", () => {
  test("citirea aduce orice forma la cea buna, fara sa arunce", () => {
    assert.deepEqual(citesteConfigPayu(null), PAYU_CONFIG_IMPLICITA);
    assert.deepEqual(citesteConfigPayu("text"), PAYU_CONFIG_IMPLICITA);
    const c = citesteConfigPayu({ enabled: true, sandbox: false, pos_id: " 145227 ", client_secret: " abc ", title: "" });
    assert.equal(c.enabled, true);
    assert.equal(c.sandbox, false);
    assert.equal(c.pos_id, "145227");
    assert.equal(c.client_secret, "abc");
    assert.equal(c.title, PAYU_TITLU_IMPLICIT);
    /* Mediul de test e implicit: un `sandbox` lipsa nu pune pe nimeni pe bani reali. */
    assert.equal(citesteConfigPayu({}).sandbox, true);
  });

  test("⚠ gata de incasat numai pornita, cu POS ID, client_secret SI second key", () => {
    const plin = { enabled: true, pos_id: "1", client_secret: "s", second_key: "k" };
    assert.equal(payuGata(plin), true);
    assert.equal(payuGata({ ...plin, enabled: false }), false);
    assert.equal(payuGata({ ...plin, pos_id: "" }), false);
    assert.equal(payuGata({ ...plin, client_secret: "" }), false);
    /* Fara cheia notificarilor, o plata facuta de un client care inchide tabul ar ajunge la comanda doar prin cron. */
    assert.equal(payuGata({ ...plin, second_key: "" }), false);
    assert.equal(payuGata(null), false);
  });

  test("client_id gol = POS ID (asa e la aproape toate punctele)", () => {
    assert.equal(clientIdPayu({ pos_id: "145227", client_id: "" }), "145227");
    assert.equal(clientIdPayu({ pos_id: "145227", client_id: "999" }), "999");
  });

  test("verificarea formei, la salvare", () => {
    const bun = { ...PAYU_CONFIG_IMPLICITA, pos_id: "300746", client_secret: "2ee86a66e5d97e3fadc400c9f19b065d", second_key: "b6ca15b0d1020e8094d9b5f8d163db54" };
    assert.equal(greseliConfigPayu(bun), null);
    assert.match(greseliConfigPayu({ ...bun, pos_id: "" }) ?? "", /POS ID este obligatoriu/);
    assert.match(greseliConfigPayu({ ...bun, pos_id: "30 0746" }) ?? "", /POS ID are numai cifre/);
    assert.match(greseliConfigPayu({ ...bun, client_secret: "2ee86a66 e5d97e3fadc400c9f19b065d" }) ?? "", /client_secret/);
    assert.match(greseliConfigPayu({ ...bun, second_key: "scurt" }) ?? "", /Second key/);
    /* Secretele goale inseamna „pastreaza-le pe cele salvate”, nu o greseala. */
    assert.equal(greseliConfigPayu({ ...bun, client_secret: "", second_key: "" }), null);
  });

  test("⚠ un secret care incepe cu marcajul `enc.v1.` nu se primeste la salvare (in baza ar ramane necifrat si s-ar citi gol): il opreste forma cheii, numai litere si cifre", () => {
    const bun = { ...PAYU_CONFIG_IMPLICITA, pos_id: "300746", client_secret: "2ee86a66e5d97e3fadc400c9f19b065d", second_key: "b6ca15b0d1020e8094d9b5f8d163db54" };
    assert.match(greseliConfigPayu({ ...bun, client_secret: "enc.v1.ww0EBwMCx2qz8sKk" }) ?? "", /^client_secret nu arată ca o cheie PayU/);
    assert.match(greseliConfigPayu({ ...bun, second_key: "enc.v1.ww0EBwMCx2qz8sKk" }) ?? "", /^Second key nu arată ca o cheie PayU/);
  });

  test("⚠ „Legatura cu PayU verificata” se bifeaza numai pe o verificare reusita (prins la proba in browser, 05.12)", () => {
    /* Citirea: numai `true` adevarat; orice altceva (lipsa, text, 1) inseamna neverificata. */
    assert.equal(citesteConfigPayu({ legatura_verificata: true }).legatura_verificata, true);
    for (const v of [undefined, "true", 1, null, false]) {
      assert.equal(citesteConfigPayu({ legatura_verificata: v }).legatura_verificata, false, String(v));
    }
    /* Salvarea: token primit acum = verificata, oricare ar fi fost inainte. */
    assert.equal(legaturaVerificataDupaSalvare(false, true, "buna"), true);
    /* Date schimbate, dar PayU n-a raspuns: bifa veche era pentru alte date. */
    assert.equal(legaturaVerificataDupaSalvare(true, true, "necunoscut"), false);
    /* Date schimbate fara secret (deci fara verificare): neverificata. */
    assert.equal(legaturaVerificataDupaSalvare(true, true, null), false);
    /* Nimic schimbat din ce ajunge la PayU (titlul, comutatorul, second key): ramane ce era. */
    assert.equal(legaturaVerificataDupaSalvare(true, false, null), true);
    assert.equal(legaturaVerificataDupaSalvare(false, false, null), false);
  });
});
