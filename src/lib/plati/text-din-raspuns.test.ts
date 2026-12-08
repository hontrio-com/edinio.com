import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { faraEntitatiHtml, textDinRaspuns } from "./text-din-raspuns";

/**
 * Pagina ADEVARATA a portii Akamai din fata mediului de test ING WebPay, primita pe 07.12.2026 la 15:23 UTC la un
 * `POST .../mpi_uat/rest/getOrderStatus.do` (HTTP 503, `text/html`, 278 de octeti; `server-timing` cu `origin; dur=0`:
 * poarta n-a primit nimic de la serverul bancii). Copiata octet cu octet din jurnalul masuratorii; aceeasi pagina e
 * si in `ingwebpay/client.test.ts`, prin clientul ING.
 */
const PAGINA_AKAMAI_503_ING =
  "<HTML><HEAD><TITLE>Error</TITLE></HEAD><BODY>\nAn error occurred while processing your request.<p>\n"
  + "Reference&#32;&#35;30&#46;dda0d517&#46;1796656986&#46;e925da3\n"
  + "<P>https&#58;&#47;&#47;errors&#46;edgesuite&#46;net&#47;30&#46;dda0d517&#46;1796656986&#46;e925da3</P>\n"
  + "</BODY></HTML>\n";

describe("textul unui raspuns al portii de plata", () => {
  test("⚠ pagina Akamai MASURATA la ING: referinta se citeste, fara entitati si fara HTML", () => {
    assert.equal(PAGINA_AKAMAI_503_ING.length, 278);
    assert.equal(
      textDinRaspuns(PAGINA_AKAMAI_503_ING),
      "Error An error occurred while processing your request. Reference #30.dda0d517.1796656986.e925da3 "
        + "https://errors.edgesuite.net/30.dda0d517.1796656986.e925da3",
    );
  });

  test("entitatile: zecimale, hexazecimale si cele numite uzuale, o singura data", () => {
    assert.equal(faraEntitatiHtml("a&#46;b &#x2E; &#X2e; &amp; &lt;&gt; &quot;x&quot; &apos;y&apos; z&nbsp;w"), "a.b . . & <> \"x\" 'y' z w");
    /* O singura trecere: textul `&#32;` scris cu `&amp;` ramane text, nu se face spatiu. */
    assert.equal(faraEntitatiHtml("&amp;#32; &amp;lt;"), "&#32; &lt;");
    /* La fel in textul intreg: ce arata un browser („&#46;”, „&lt;b&gt;” scrise ca text), nu o a doua desfacere. */
    assert.equal(textDinRaspuns("cod &amp;#46; si &amp;lt;b&amp;gt;x"), "cod &#46; si &lt;b&gt;x");
    /* Majusculele numelor sunt primite (unele porti le scriu asa). */
    assert.equal(faraEntitatiHtml("&AMP; &LT;"), "& <");
    /* O entitate necunoscuta ori neterminata ramane cum e. */
    assert.equal(faraEntitatiHtml("&copy; &#46 &amp &#xZZ;"), "&copy; &#46 &amp &#xZZ;");
  });

  test("⚠ codurile de control, surogatele si cele din afara Unicode se fac spatiu, nu caractere", () => {
    assert.equal(faraEntitatiHtml("a&#0;b&#7;c&#x1F;d"), "a b c d");
    assert.equal(faraEntitatiHtml("a&#55296;b&#xDFFF;c"), "a b c");
    assert.equal(faraEntitatiHtml("a&#1114112;b&#x110000;c"), "a b c");
    assert.equal(faraEntitatiHtml("&#1114111;"), String.fromCodePoint(0x10ffff));
    assert.equal(faraEntitatiHtml("&#259;&#x219;"), "ăș");
  });

  test("⚠ o eticheta scrisa cu entitati nu ajunge eticheta in mesaj", () => {
    const t = textDinRaspuns("<p>&lt;script&gt;alert(1)&lt;/script&gt; &lt;b&gt;gros&lt;/b&gt; a &amp; b &lt; c</p>");
    assert.ok(!/[<>]/.test(t), `ramas HTML: ${t}`);
    assert.ok(!t.includes("alert(1)"), "scriptul scris cu entitati trebuia scos cu totul");
    assert.equal(t, "gros a & b c");
  });

  test("scripturile si stilurile se scot cu totul, etichetele se fac spatii, spatiile se strang", () => {
    assert.equal(
      textDinRaspuns("<html><head><style>p{color:red}</style><script>var a=1</script></head><body><h1>Service\n\tUnavailable</h1>x</body></html>"),
      "Service Unavailable x",
    );
    assert.equal(textDinRaspuns("<SCRIPT type=x>a</SCRIPT>b<STYLE>c</STYLE>d"), "b d");
  });

  test("lungimea: cel mult `maxim` caractere, dupa desfacere (300 implicit)", () => {
    const lung = "&#46;".repeat(400);
    assert.equal(textDinRaspuns(lung).length, 300);
    assert.equal(textDinRaspuns(lung), ".".repeat(300));
    assert.equal(textDinRaspuns("abcdef", 3), "abc");
  });

  test("un corp gol ori lipsa da text gol", () => {
    assert.equal(textDinRaspuns(""), "");
    assert.equal(textDinRaspuns(undefined as unknown as string), "");
    assert.equal(textDinRaspuns("   <br/>  "), "");
  });
});
