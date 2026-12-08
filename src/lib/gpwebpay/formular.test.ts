import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { escapeazaHtmlGp, paginaFormularuluiGp, paginaFormularuluiIndisponibila } from "./formular";

/*
 * Pagina care trimite formularul semnat la GP webpay. Scriptul ei se ruleaza aici, intr-un context `vm`, cu o fereastra,
 * un document si o navigare facute de proba: ce trimite, ce opreste, unde duce clientul. Scrise la proba mutatiilor
 * (08.12.2026): 12 din 13 mutatii ale paginii treceau neobservate.
 *
 * ⚠ Textele escapate asteptate sunt scrise de mana: `escapeazaHtmlGp` s-ar strica odata cu codul.
 */

const ID = "7d3c1f2e-8a4b-4c5d-9e6f-0a1b2c3d4e5f";
const ACTIUNE = "https://test.3dsecure.gpwebpay.com/pgw/order.do";
const INTOARCERE = `https://www.edinio.com/api/gpwebpay/intoarcere/${ID}`;
const DATE = {
  actiune: ACTIUNE,
  campuri: [["MERCHANTNUMBER", "9876543210"], ["ORDERNUMBER", "500000000000123"], ["DIGEST", "QUJD+/=="]] as const,
  intoarcere: INTOARCERE,
};
/** O valoare care ar rupe atributul daca n-ar fi escapata, si forma ei escapata. */
const RAU = `x" onfocus="f()" a='<b>&`;
const RAU_ESCAPAT = "x&quot; onfocus=&quot;f()&quot; a=&#39;&lt;b&gt;&amp;";

/** Textul unui atribut, cum il da browserul scriptului (entitatile intoarse). */
const dinAtribut = (s: string): string =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

type Urme = { trimiteri: number; duse: string[]; oprite: number };
type Ascultator = (e: unknown) => void;

/** Ruleaza scriptul paginii, cu felul de navigare dat (`null` = browser fara Navigation Timing). */
function deschide(html: string, felNavigare: string | null) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script, "pagina nu mai are script");
  const atribut = /data-intoarcere="([^"]*)"/.exec(html)?.[1];
  assert.ok(atribut !== undefined, "formularul nu mai are data-intoarcere");
  const urme: Urme = { trimiteri: 0, duse: [], oprite: 0 };
  const peFereastra: Record<string, Ascultator[]> = {};
  const peFormular: Record<string, Ascultator[]> = {};
  const formular = {
    getAttribute: (nume: string) => (nume === "data-intoarcere" ? dinAtribut(atribut) : null),
    addEventListener: (tip: string, f: Ascultator) => {
      (peFormular[tip] ??= []).push(f);
    },
    submit: () => {
      urme.trimiteri += 1;
    },
  };
  const performance = { getEntriesByType: (tip: string) => (tip === "navigation" && felNavigare ? [{ type: felNavigare }] : []) };
  const window = {
    performance,
    location: { replace: (adresa: string) => urme.duse.push(adresa) },
    addEventListener: (tip: string, f: Ascultator) => {
      (peFereastra[tip] ??= []).push(f);
    },
  };
  const document = { getElementById: (id: string) => (id === "PaymentForm" ? formular : null) };
  runInNewContext(script, { window, performance, document });
  return {
    urme,
    /** Un clic pe „Continua catre plata” (evenimentul `submit`; `f.submit()` din script nu-l da). */
    apasa: () => {
      const e = { preventDefault: () => (urme.oprite += 1) };
      for (const f of peFormular.submit ?? []) f(e);
    },
    /** Evenimentul `pageshow`: pagina adusa din cache-ul de navigare (`persisted`) ori aratata obisnuit. */
    aratata: (persisted: boolean) => {
      for (const f of peFereastra.pageshow ?? []) f({ persisted });
    },
  };
}

describe("pagina formularului GP webpay: scriptul", () => {
  it("⚠ la prima deschidere formularul pleaca singur, o singura data; clicurile de dupa nu-l mai trimit", () => {
    for (const fel of ["navigate", "reload", null]) {
      const p = deschide(paginaFormularuluiGp(DATE), fel);
      assert.equal(p.urme.trimiteri, 1, String(fel));
      assert.deepEqual(p.urme.duse, [], String(fel));
      p.apasa();
      p.apasa();
      assert.equal(p.urme.oprite, 2, String(fel));
      assert.equal(p.urme.trimiteri, 1, String(fel));
    }
  });

  it("⚠ „inapoi” de pe pagina bancii (back_forward): formularul NU pleaca iar, clientul merge la ruta de intoarcere", () => {
    const p = deschide(paginaFormularuluiGp(DATE), "back_forward");
    assert.equal(p.urme.trimiteri, 0);
    assert.deepEqual(p.urme.duse, [INTOARCERE]);
    /* Daca pagina mai sta o clipa: primul clic trece (formularul nu plecase), al doilea nu. */
    p.apasa();
    assert.equal(p.urme.oprite, 0);
    p.apasa();
    assert.equal(p.urme.oprite, 1);
  });

  it("⚠ pagina adusa din cache-ul de navigare (bfcache) duce la ruta de intoarcere; o aratare obisnuita nu", () => {
    const p = deschide(paginaFormularuluiGp(DATE), "navigate");
    p.aratata(false);
    assert.deepEqual(p.urme.duse, []);
    p.aratata(true);
    assert.deepEqual(p.urme.duse, [INTOARCERE]);
    assert.equal(p.urme.trimiteri, 1);
  });
});

describe("pagina formularului GP webpay: textul", () => {
  it("escaparea: & < > \" ' devin entitati, restul ramane", () => {
    assert.equal(escapeazaHtmlGp(RAU), RAU_ESCAPAT);
    assert.equal(escapeazaHtmlGp("QUJD+/== 9876543210 https://a.b/c?d=1"), "QUJD+/== 9876543210 https://a.b/c?d=1");
  });

  it("⚠ fiecare valoare e escapata: numele si valoarea campurilor, adresa bancii, ruta de intoarcere", () => {
    const html = paginaFormularuluiGp({
      actiune: `${ACTIUNE}?a=${RAU}`,
      campuri: [[`N${RAU}`, `V${RAU}`]],
      intoarcere: `${INTOARCERE}?r=${RAU}`,
    });
    assert.ok(!html.includes(RAU), "o valoare a ajuns neescapata in pagina");
    assert.ok(html.includes(`<input type="hidden" name="N${RAU_ESCAPAT}" value="V${RAU_ESCAPAT}">`));
    assert.ok(html.includes(`action="${ACTIUNE}?a=${RAU_ESCAPAT}"`));
    assert.ok(html.includes(`data-intoarcere="${INTOARCERE}?r=${RAU_ESCAPAT}"`));
    /* Scriptul duce clientul exact la adresa data (browserul intoarce entitatile). */
    assert.deepEqual(deschide(html, "back_forward").urme.duse, [`${INTOARCERE}?r=${RAU}`]);
  });

  it("pagina „indisponibila”: adresa de reincercare escapata, fara formular si fara script", () => {
    const html = paginaFormularuluiIndisponibila(`https://www.edinio.com/api/gpwebpay/plata/${ID}?r=${RAU}`);
    assert.ok(!html.includes(RAU));
    assert.ok(html.includes(`<a class="buton" href="https://www.edinio.com/api/gpwebpay/plata/${ID}?r=${RAU_ESCAPAT}">`));
    assert.ok(!html.includes("<form") && !html.includes("<script"));
  });

  it("amandoua paginile: neindexate, cu referinta numai originea (fara id-ul platii); formularul pleaca prin POST, in UTF-8", () => {
    for (const html of [paginaFormularuluiGp(DATE), paginaFormularuluiIndisponibila(INTOARCERE)]) {
      assert.ok(html.includes('<meta charset="utf-8">'));
      assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'));
      assert.ok(html.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'));
    }
    assert.ok(paginaFormularuluiGp(DATE).includes(
      `<form id="PaymentForm" method="post" action="${ACTIUNE}" accept-charset="UTF-8" data-intoarcere="${INTOARCERE}">`,
    ));
  });
});
