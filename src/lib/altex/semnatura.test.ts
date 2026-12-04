import assert from "node:assert/strict";
import { test } from "node:test";
import { caLaEi, codZi, httpBuildQuery, numereCaInPhp, rawurlencode, semnatura } from "./semnatura";

/*
 * ⚠ CE APARA PROBELE DE AICI: Altex reface semnatura din parametrii PRIMITI, cu `http_build_query` din PHP. Un singur
 * caracter codat altfel decat la ei (o paranteza, un spatiu, o zecimala) si FIECARE cerere e refuzata ca neautorizata,
 * cu un mesaj care nu spune de ce. Fara cheie Altex nu putem proba pe viu; probam deci impotriva PHP-ului insusi.
 *
 * VECTORII de mai jos sunt scosi cu PHP 8.4.26 rulat local (04.12.2026), cu codul din documentatia lor
 * (`X-Request-Signature`), pe corpul JSON decodat ca la ei (`json_decode($corp, true)`). Unealta:
 * `semnatura-altex.php` + `semnatura-altex-cazuri.mjs` (scratchpadul sesiunii), cheile de proba din documentatie.
 */

const PUB = "ba5633f6156159807a2c44b1ecc8b6bd";
const PRIV = "a7c8e7bee0c5d38f96d3dfb436b0e63a";

const VECTORI_PHP: { nume: string; corp: string; zi: string; interogare: string; semnatura: string }[] = [
  { nume: "gol", corp: "{}", zi: "0412",
    interogare: "",
    semnatura: "041281f585135ca698b0035e7ca03561ef0d001348611d125744437faefc77e3db44923be8265fd37b5200fc3aa348c09f6176a17ebcc05dfc5e841528142a7534c2" },
  { nume: "paginare", corp: "{\"page_nr\":2,\"items_per_page\":10}", zi: "0101",
    interogare: "page_nr=2|items_per_page=10",
    semnatura: "01018b2bfee213506639bde3113d5a8918f7fd6ffbcb833e499c9d6df8538f7dd8662f4594ef8291efb760819d95d88e3c5a626fd2fe2512f5550355ea38849cb233" },
  { nume: "siruri cu spatii si diacritice", corp: "{\"name\":\"Mașină de spălat ȘȚ ăîâ\",\"description\":\"50% reducere & transport (gratuit)!\"}", zi: "3112",
    interogare: "name=Ma%C8%99in%C4%83%20de%20sp%C4%83lat%20%C8%98%C8%9A%20%C4%83%C3%AE%C3%A2|description=50%25%20reducere%20%26%20transport%20%28gratuit%29%21",
    semnatura: "3112968204e3f5c0b70ca24ca16f200f99e0c75927c3ebc1c519c4644187d05d0effa77dc64ec9868fb174238e247ea52debb0dcabc2da324062e7d67c732546eb9b" },
  { nume: "caractere rezervate RFC3986", corp: "{\"s\":\"a!b'c(d)e*f~g-h_i.j k+l/m?n=o&p|q#r[s]t{u}v\\\"w<x>y\\\\z\"}", zi: "2902",
    interogare: "s=a%21b%27c%28d%29e%2Af~g-h_i.j%20k%2Bl%2Fm%3Fn%3Do%26p%7Cq%23r%5Bs%5Dt%7Bu%7Dv%22w%3Cx%3Ey%5Cz",
    semnatura: "29026db02d9cfd7bb5fe1a7a6fade8f73534ea90d6fa6c06160b45b5223cba9a7a67bc4cc466c15d2c7be7a31c586e31cd4e795f35a68ec5941b2cfd019814dbe61f" },
  { nume: "emoji si surogate", corp: "{\"s\":\"cadou 🎁 ok\",\"t\":\"€ ₤ ¥\"}", zi: "0412",
    interogare: "s=cadou%20%F0%9F%8E%81%20ok|t=%E2%82%AC%20%E2%82%A4%20%C2%A5",
    semnatura: "0412415174b9afae224c86dc32276b99916a60f4353fe1d0eb975f385f4cd491019bfc54bb392c938740b8fb74902776354532bb0011b249785630c4a73ef02a2d98" },
  { nume: "imbricat ca POST product", corp: "{\"0\":{\"attribute_set_id\":456,\"category_ids\":[2604],\"ean\":\"95216102\",\"name\":\"Vehicul pentru copii 1.0\",\"description\":\"Masinuta de plimbare, Dinozaur Cozy Coupe, Little Tikes.\",\"attributes\":{\"brand\":72463,\"culoare_global\":[59783],\"baby_gen_pentru\":[\"54765\"],\"varsta_text_global\":12,\"autonomie_h_global\":\"2h\",\"dimensiuni_l_x_a_x_i_cm_global\":\"20x60x20\"},\"images\":{\"0\":\"https://example.com/b.jpg\",\"1\":\"https://example.com/c.jpg\",\"main\":\"https://example.com/a.jpg\",\"energy_class_image\":\"https://example.com/e.jpg\"},\"offer\":{\"seller_product_code\":\"COD-1\",\"seller_product_url\":\"https://magazin.ro/p/x?a=1&b=2\",\"status\":1,\"price\":200,\"selling_price\":149.99,\"min_selling_price\":100.5,\"min_delivery_interval\":1,\"max_delivery_interval\":2,\"vat\":21,\"max_products_on_order\":12,\"stock\":123}}}", zi: "0101",
    interogare: "0%5Battribute_set_id%5D=456|0%5Bcategory_ids%5D%5B0%5D=2604|0%5Bean%5D=95216102|0%5Bname%5D=Vehicul%20pentru%20copii%201.0|0%5Bdescription%5D=Masinuta%20de%20plimbare%2C%20Dinozaur%20Cozy%20Coupe%2C%20Little%20Tikes.|0%5Battributes%5D%5Bbrand%5D=72463|0%5Battributes%5D%5Bculoare_global%5D%5B0%5D=59783|0%5Battributes%5D%5Bbaby_gen_pentru%5D%5B0%5D=54765|0%5Battributes%5D%5Bvarsta_text_global%5D=12|0%5Battributes%5D%5Bautonomie_h_global%5D=2h|0%5Battributes%5D%5Bdimensiuni_l_x_a_x_i_cm_global%5D=20x60x20|0%5Bimages%5D%5B0%5D=https%3A%2F%2Fexample.com%2Fb.jpg|0%5Bimages%5D%5B1%5D=https%3A%2F%2Fexample.com%2Fc.jpg|0%5Bimages%5D%5Bmain%5D=https%3A%2F%2Fexample.com%2Fa.jpg|0%5Bimages%5D%5Benergy_class_image%5D=https%3A%2F%2Fexample.com%2Fe.jpg|0%5Boffer%5D%5Bseller_product_code%5D=COD-1|0%5Boffer%5D%5Bseller_product_url%5D=https%3A%2F%2Fmagazin.ro%2Fp%2Fx%3Fa%3D1%26b%3D2|0%5Boffer%5D%5Bstatus%5D=1|0%5Boffer%5D%5Bprice%5D=200|0%5Boffer%5D%5Bselling_price%5D=149.99|0%5Boffer%5D%5Bmin_selling_price%5D=100.5|0%5Boffer%5D%5Bmin_delivery_interval%5D=1|0%5Boffer%5D%5Bmax_delivery_interval%5D=2|0%5Boffer%5D%5Bvat%5D=21|0%5Boffer%5D%5Bmax_products_on_order%5D=12|0%5Boffer%5D%5Bstock%5D=123",
    semnatura: "0101858a90d18a226f8b089c4a24c34d0b1981824285f214bf2337a6b0077a566b5ff1faeaccb0025b91228cb5c9639243002e81e168eaa54778defd2c71a4a5312e" },
  { nume: "booleene si null", corp: "{\"a\":true,\"b\":false,\"c\":null,\"d\":[],\"e\":{},\"f\":\"\",\"g\":0}", zi: "3112",
    interogare: "a=1|b=0|f=|g=0",
    semnatura: "3112ec6a1a9456664606807010a2b34a70272779039c3a3b3658e0036099589b071ae08f723f65792466fee1920bdf113ef87fa20ad8b582c3684a5d33892c00224e" },
  { nume: "zecimale", corp: "{\"a\":19.99,\"b\":19.9,\"c\":1500,\"d\":0.5,\"e\":1234567.89,\"f\":21,\"g\":9,\"h\":100.05,\"i\":0.01,\"j\":99999.99}", zi: "2902",
    interogare: "a=19.99|b=19.9|c=1500|d=0.5|e=1234567.89|f=21|g=9|h=100.05|i=0.01|j=99999.99",
    semnatura: "2902768c8fcc39ac9038dde2cf791deb74c50a36ceb23948f31be643f10f9b4c22c077a369a50329a3db29d2a63642dbccb6b6891d8a569cc83d88789649386b9ea7" },
  { nume: "negative si mari", corp: "{\"a\":-5,\"b\":-0.25,\"c\":2147483648,\"d\":9007199254740991}", zi: "0412",
    interogare: "a=-5|b=-0.25|c=2147483648|d=9007199254740991",
    semnatura: "041206e644e5aaa1184601b8255ae11f2876a01520af146c27689706ac4e50c5f5f43a8cbc764cacafbd0955bc96d504cd639c525b63dfb05e026f5bbf459654f655" },
  { nume: "lista la radacina", corp: "[{\"offer_id\":3233,\"stock\":12},{\"offer_id\":3234,\"stock\":0}]", zi: "0101",
    interogare: "0%5Boffer_id%5D=3233|0%5Bstock%5D=12|1%5Boffer_id%5D=3234|1%5Bstock%5D=0",
    semnatura: "0101791686c14ae4204f864bcd9d2a08dde757002785c65ea91dec878c4e3758934ed4b1af8a6361bdbfae6d7502f24af66fac876918dec62a716c32873d387da7df" },
  { nume: "update oferte ca in doc", corp: "{\"0\":{\"offer_id\":\"3233\",\"status\":1,\"price\":50,\"selling_price\":40,\"min_selling_price\":25,\"vat\":19,\"selling_price_date_start\":\"2018-12-10\",\"selling_price_date_end\":\"2018-12-20\",\"max_products_on_order\":10}}", zi: "3112",
    interogare: "0%5Boffer_id%5D=3233|0%5Bstatus%5D=1|0%5Bprice%5D=50|0%5Bselling_price%5D=40|0%5Bmin_selling_price%5D=25|0%5Bvat%5D=19|0%5Bselling_price_date_start%5D=2018-12-10|0%5Bselling_price_date_end%5D=2018-12-20|0%5Bmax_products_on_order%5D=10",
    semnatura: "3112e626e0a0886aa108255b0866039f88b762fa739f9095c9b7c230e8012d4326d7410fa61ecb791ba0c61e29d18d20c9e1e45f0102094af14cb28ff00e41488d73" },
  { nume: "chei cu caractere", corp: "{\"a b\":\"1\",\"c[d]\":\"2\",\"ș\":\"3\",\"x.y\":\"4\"}", zi: "2902",
    interogare: "a%20b=1|c%5Bd%5D=2|%C8%99=3|x.y=4",
    semnatura: "2902c4e33153d20d8b59add96070ca63f6f19264815213d312e96ee2afacfbc47a44314bb0d3cffc00f8e1be25e78a791075c58645756e13bb660934f19add419b89" },
  { nume: "siruri numerice", corp: "{\"ean\":\"0012345678905\",\"cod\":\"00042\",\"tel\":\"+40722123456\"}", zi: "0412",
    interogare: "ean=0012345678905|cod=00042|tel=%2B40722123456",
    semnatura: "0412d49b4820bb2751adee66babfbed758107818ae701c7e8a21691e8ff9656c15029f9c74d2059760688d70ded3c71eb729eaa56a1c90053f9a7aab561b37d67224" },
  { nume: "stoc configurabil", corp: "{\"stock\":[{\"size\":25589,\"quantity\":10},{\"size\":25590,\"quantity\":0}]}", zi: "0101",
    interogare: "stock%5B0%5D%5Bsize%5D=25589|stock%5B0%5D%5Bquantity%5D=10|stock%5B1%5D%5Bsize%5D=25590|stock%5B1%5D%5Bquantity%5D=0",
    semnatura: "0101094349704357ee984609a9c899801b9a7b2a96299ebf8c8cb706c8b25c385c38e3eda5e2cad015a61ba19f871f84715703cdd3ff644cb2836031a0f7af3305dc" },
  { nume: "linii noi in text", corp: "{\"d\":\"rand1\\nrand2\\r\\nrand3\\ttab\"}", zi: "3112",
    interogare: "d=rand1%0Arand2%0D%0Arand3%09tab",
    semnatura: "31128424f8df97b590fe8a203499bef6ebeab708f699119ea78bdf24799ebdc4477f7cd9893541f5137ea731e861f396a69d4000a3b130042b25a79392c095eca2ca" },
  { nume: "html in descriere", corp: "{\"description\":\"<p>Text <strong>bold</strong> &amp; <a href=\\\"https://x.ro\\\">link</a></p>\"}", zi: "2902",
    interogare: "description=%3Cp%3EText%20%3Cstrong%3Ebold%3C%2Fstrong%3E%20%26amp%3B%20%3Ca%20href%3D%22https%3A%2F%2Fx.ro%22%3Elink%3C%2Fa%3E%3C%2Fp%3E",
    semnatura: "2902ee05adf443a50ba786c8f5d9914d123fdb0c6b4c3fd1d7247aae3a3f35410af33f2df15dfdcf8faf1fe0fc5de69f2738f33148f41e0bf974f18ca89cd98ad9b7" },
];

/** Ziua din vector, intr-un an bisect (29.02 trebuie sa existe). */
function ziua(cod: string): Date {
  return new Date(Date.UTC(2028, Number(cod.slice(2)) - 1, Number(cod.slice(0, 2)), 12, 0, 0));
}

test("⚠⚠ fiecare vector scos din PHP iese identic: aceeasi interogare, aceeasi semnatura", () => {
  assert.ok(VECTORI_PHP.length >= 16);
  for (const v of VECTORI_PHP) {
    const valoare = JSON.parse(v.corp);
    assert.equal(httpBuildQuery(valoare), v.interogare, `${v.nume}: interogarea`);
    assert.equal(semnatura(PUB, PRIV, valoare, ziua(v.zi)), v.semnatura, `${v.nume}: semnatura`);
  }
});

test("semnatura are 4 cifre de zi + 128 de hexa mici", () => {
  const s = semnatura(PUB, PRIV, { page_nr: 1 }, ziua("0412"));
  assert.match(s, /^0412[0-9a-f]{128}$/);
});

test("ziua e in UTC, nu in ora locala", () => {
  /* 31 decembrie, 23:30 in UTC: la Bucuresti e deja 1 ianuarie, dar codul e al zilei UTC. */
  assert.equal(codZi(new Date(Date.UTC(2026, 11, 31, 23, 30))), "3112");
  assert.equal(codZi(new Date(Date.UTC(2027, 0, 1, 0, 5))), "0101");
});

test("rawurlencode codeaza ca PHP: spatiul e %20, iar !'()* se codeaza", () => {
  assert.equal(rawurlencode("a b"), "a%20b");
  assert.equal(rawurlencode("!'()*"), "%21%27%28%29%2A");
  assert.equal(rawurlencode("~-_."), "~-_.");
  assert.equal(rawurlencode("ș"), "%C8%99");
});

test("null si listele goale se sar; booleenele devin 1 si 0", () => {
  assert.equal(httpBuildQuery({ a: null, b: [], c: {}, d: true, e: false, f: "" }), "d=1|e=0|f=");
});

test("cheile imbricate au parantezele CODATE", () => {
  assert.equal(httpBuildQuery({ a: { b: [1, 2] } }), "a%5Bb%5D%5B0%5D=1|a%5Bb%5D%5B1%5D=2");
});

test("⚠ zecimalele cu zgomot se aduc la forma PHP (verificat cu PHP 8.4: 0.1+0.2 iese „0.3” la ei)", () => {
  const curat = numereCaInPhp({ a: 0.1 + 0.2, b: 1e20, c: 1 / 3, d: 19.989999999999998, e: 123456789012345.67, f: -0.30000000000000004, h: 7 });
  /* Exact sirul scos de PHP pe acelasi corp. */
  assert.equal(httpBuildQuery(caLaEi(curat)), "a=0.3|b=100000000000000000000|c=0.333333|d=19.99|e=123456789012345.67|f=-0.3|h=7");
});

test("caLaEi scoate ce nu ajunge in JSON (undefined) si pastreaza ordinea cheilor", () => {
  const x = caLaEi({ b: 1, a: undefined, c: [undefined, 2] });
  assert.deepEqual(x, { b: 1, c: [null, 2] });
  assert.equal(httpBuildQuery(x), "b=1|c%5B1%5D=2");
});
