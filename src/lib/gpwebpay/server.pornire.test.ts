import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  CHEIE_MAGAZIN, COMANDA, CONFIRMARE, MAGAZIN, MERCHANT, MIN, ORA,
  adresaEsecului, cfgInBaza, comanda, cuInainteDe, cuInterogarea, eroareLaGpe, formular, inchideLumea, intoarcere, lume, lumeNoua,
  peRand, peste, plataTrimisa, plati, proaspata, schimbaCfg, seminte, stareLaGpe, taceGpe, titluri, urme,
} from "./lumea-de-proba";
import { ORDINEA_FORMULARULUI_GP } from "./cerere";
import { semnaturaSeVerificaGp, sirulDeSemnatGp } from "./semnatura";
import { formularulPlatiiGp, pornestePlataGp, type RandPlata } from "./server";

/*
 * ═══ PORNIREA PLATII SI FORMULARUL SEMNAT (BCR GP WEBPAY), CAP-COADA ═══
 *
 * `pornestePlataGp` (randul platii si adresa paginii noastre) si `formularulPlatiiGp` (pagina care trimite formularul
 * semnat la GPE), pe baza de proba, cu serviciul web inlocuit la nivel de `fetch`. La GPE nu pleaca nimic la pornire:
 * plata incepe cand browserul trimite formularul. Serviciul web se intreaba numai despre platile mai vechi ale comenzii.
 */

const porneste = (orderId = COMANDA, businessId = MAGAZIN) => pornestePlataGp(lume.baza as never, { orderId, businessId });
const formularul = (id: string) => formularulPlatiiGp(lume.baza as never, id);
const gpe = (...r: Parameters<typeof peRand>) => { lume.peGpe = peRand(...r); };
/** Codul HTTP al unei porniri refuzate (0 = pornirea a reusit). */
const codul = (r: Awaited<ReturnType<typeof porneste>>): number => (r.ok ? 0 : r.status);

/** Id-ul platii din adresa intoarsa de pornire. */
function idDin(adresa: string): string {
  const m = /^https:\/\/www\.edinio\.com\/api\/gpwebpay\/plata\/([0-9a-f-]{36})$/.exec(adresa);
  assert.ok(m, `adresa paginii de plata nu are forma asteptata: ${adresa}`);
  return m[1];
}

/** Campurile ascunse ale formularului, in ordinea din pagina, cu entitatile HTML desfacute. */
function campurile(html: string): [string, string][] {
  const desface = (v: string) => v.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map((m) => [desface(m[1]), desface(m[2])]);
}

beforeEach(() => {
  lumeNoua();
  seminte();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════
describe("pornirea: o plata noua", () => {
  test("scrie randul „creata” (numarul din sir, contul si mediul de acum, suma in bani) si da adresa paginii NOASTRE", async () => {
    const r = await porneste();
    assert.equal(r.ok, true);
    const id = idDin(r.ok ? r.adresa : "");
    const [p] = plati();
    assert.equal(p.id, id);
    assert.equal(p.stare, "creata");
    assert.equal(p.mediu, "test");
    assert.equal(p.merchant_number, MERCHANT);
    assert.equal(Number(p.suma_bani), 2413);
    assert.equal(p.order_number, "#0123");
    assert.ok(Number(p.numar) >= 500_000_000_000_001);
    assert.equal(p.trimisa_la, null);
    assert.equal(lume.apeluri.length, 0, "la pornire nu pleaca nimic la GPE");
    assert.equal(r.ok && r.adresa, formular(id));
  });

  test("fiecare pornire are alt numar la GPE", async () => {
    const a = await porneste();
    lume.baza.schimba("gpwebpay_plati", () => true, { stare: "eroare" });
    const b = await porneste();
    assert.ok(a.ok && b.ok);
    const [x, y] = plati();
    assert.notEqual(x.numar, y.numar);
  });

  test("comanda altui magazin ori inexistenta: 404, nimic scris", async () => {
    assert.equal(codul(await porneste(COMANDA, "00000000-0000-4000-8000-0000000000b9")), 404);
    assert.equal(codul(await porneste("00000000-0000-4000-8000-0000000000c9")), 404);
    assert.equal(plati().length, 0);
  });

  test("plafonul pe COMANDA: a noua pornire intr-o ora e oprita (429)", async () => {
    for (let i = 0; i < 8; i++) {
      await porneste();
      lume.baza.schimba("gpwebpay_plati", () => true, { stare: "eroare" });
    }
    const r = await porneste();
    assert.equal(codul(r), 429);
    assert.equal(lume.ferestre.get(`pay-start:${COMANDA}`), 3600);
  });

  test("alta metoda, comanda platita ori anulata: 400, nimic scris", async () => {
    lume.baza.schimba("orders", () => true, { payment_method: "ramburs" });
    assert.equal(codul(await porneste()), 400);
    lume.baza.schimba("orders", () => true, { payment_method: "gpwebpay", payment_status: "paid" });
    assert.equal(codul(await porneste()), 400);
    lume.baza.schimba("orders", () => true, { payment_status: "unpaid", status: "cancelled" });
    assert.equal(codul(await porneste()), 400);
    assert.equal(plati().length, 0);
  });

  test("metoda oprita ori cu cheile refuzate de GPE: nu e disponibila (400)", async () => {
    schimbaCfg({ enabled: false });
    assert.equal(codul(await porneste()), 400);
    schimbaCfg({ enabled: true, chei_refuzate_la: peste(-ORA) });
    assert.equal(codul(await porneste()), 400);
    assert.equal(plati().length, 0);
  });

  test("cheia ajunsa cifrata la server: 503, urma critica, nimic scris", async () => {
    schimbaCfg({ cheie_privata: "enc.v1.AAAA" });
    const r = await porneste();
    assert.equal(codul(r), 503);
    assert.equal(urme("critical").length, 1);
    assert.equal(plati().length, 0);
  });

  test("cheia care nu se deschide cu parola salvata: 503; comerciantul afla", async () => {
    schimbaCfg({ parola_cheii: "alta-parola-decat-a-cheii" });
    const r = await porneste();
    assert.equal(codul(r), 503);
    assert.deepEqual(titluri(), ["BCR GP webpay: cheile salvate nu se pot folosi"]);
    assert.equal(plati().length, 0);
  });

  test("certificatul GP webpay salvat nu se poate citi: 503; comerciantul afla, nimic scris", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    schimbaCfg({ cheie_publica_gpe: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----" });
    const r = await porneste();
    assert.equal(codul(r), 503);
    assert.deepEqual(titluri(), ["BCR GP webpay: cheile salvate nu se pot folosi"]);
    assert.equal(plati().length, 0);
  });

  test("setarile ori magazinul nu se pot citi: 503 („reincearca”, nu „nu e disponibila”), urma, nimic scris", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    for (const tabel of ["store_settings", "businesses"]) {
      const inainte = urme().length;
      lume.baza.cade(tabel, "select");
      assert.equal(codul(await porneste()), 503, tabel);
      assert.equal(urme().length, inainte + 1, tabel);
    }
    assert.equal(plati().length, 0);
  });

  test("un total care nu se poate plati online: 400", async () => {
    lume.baza.schimba("orders", () => true, { total: 0 });
    assert.equal(codul(await porneste()), 400);
    lume.baza.schimba("orders", () => true, { total: 10_000_001 });
    assert.equal(codul(await porneste()), 400);
  });

  test("o adresa a platformei proasta de trimis: nicio plata nu porneste (503, urma critica)", async () => {
    const vechi = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = "http://www.edinio.com";
    try {
      const r = await porneste();
      assert.equal(codul(r), 503);
      assert.equal(urme("critical").length, 1);
      assert.equal(plati().length, 0);
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = vechi;
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("pornirea: platile mai vechi ale comenzii", () => {
  test("o plata incasata (din care nu s-a intors totul) duce clientul la confirmare", async () => {
    await plataTrimisa({ stare: "platita" });
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(plati().length, 1);
  });

  test("din care s-au intors TOTI banii nu mai tine comanda: plata noua", async () => {
    await plataTrimisa({ stare: "platita", intors_bani: 2413 });
    const r = await porneste();
    assert.ok(r.ok && r.adresa !== CONFIRMARE);
    assert.equal(plati().length, 2);
  });

  test("o pre-autorizare duce la confirmare", async () => {
    await plataTrimisa({ stare: "preautorizata" });
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
  });

  test("dublul clic: o plata „creata” de sub un minut opreste a doua pornire (409)", async () => {
    assert.equal((await porneste()).ok, true);
    const r = await porneste();
    assert.equal(codul(r), 409);
    assert.equal(plati().length, 1);
  });

  test("o plata „creata” ramasa de la o pornire moarta se inchide `eroare`, apoi porneste alta", async () => {
    const veche = await plataTrimisa({ stare: "creata", trimisa_la: null, created_at: peste(-5 * MIN) });
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(proaspata(veche).stare, "eroare");
    assert.equal(proaspata(veche).motiv, "Clientul nu a deschis pagina de plată (pornirea nu s-a încheiat); banca nu a primit plata.");
    assert.equal(plati().length, 2);
  });

  test("o plata trimisa se intreaba INTAI: incasata intre timp -> comanda marcata, clientul la confirmare", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(plati().length, 1);
  });

  test("o plata trimisa pe care clientul n-a inceput-o (state 1): nu opreste o plata noua", async () => {
    await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    const r = await porneste();
    assert.ok(r.ok && r.adresa !== CONFIRMARE);
    assert.equal(plati().length, 2);
  });

  test("3-D Secure in curs pe o plata de sub o ora: 409, nicio plata noua", async () => {
    await plataTrimisa();
    gpe(stareLaGpe("2", "PENDING_AUTHORIZATION"));
    const r = await porneste();
    assert.equal(codul(r), 409);
    assert.equal(plati().length, 1);
  });

  test("GPE tace despre o plata de sub o zi: 503, nicio plata noua", async () => {
    await plataTrimisa();
    gpe(taceGpe());
    const r = await porneste();
    assert.equal(codul(r), 503);
    assert.equal(plati().length, 1);
  });

  test("GPE tace despre o plata mai veche de o zi: nu mai opreste", async () => {
    await plataTrimisa({ created_at: peste(-26 * ORA), trimisa_la: peste(-26 * ORA) });
    gpe(taceGpe());
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(plati().length, 2);
  });

  test("GPE tace despre o plata de cateva ore (sub o zi): tot 503, nicio plata noua", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    await plataTrimisa({ created_at: peste(-5 * ORA), trimisa_la: peste(-5 * ORA) });
    gpe(taceGpe());
    assert.equal(codul(await porneste()), 503);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ platile comenzii nu se pot citi: 503, nicio plata noua (soarta celor vechi nu se stie)", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }));
    const r = await pornestePlataGp(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(codul(r), 503);
    assert.equal(plati().length, 0);
    assert.equal(urme().length, 1);
  });

  test("⚠⚠ o plata „in_curs” se intreaba si ea: 3-D Secure inca in curs, 409, nicio plata noua", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    await plataTrimisa({ stare: "in_curs" });
    gpe(stareLaGpe("2", "PENDING_AUTHORIZATION"));
    assert.equal(codul(await porneste()), 409);
    assert.equal(lume.apeluri.length, 1);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ mai multe plati deschise se intreaba toate (pana la patru): una mai veche, incasata, duce la confirmare", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    await plataTrimisa({ created_at: peste(-9 * MIN), trimisa_la: peste(-8 * MIN) });
    await plataTrimisa({ created_at: peste(-5 * MIN), trimisa_la: peste(-4 * MIN) });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"), stareLaGpe("8", "CAPTURED"));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(lume.apeluri.length, 2);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ o plata deschisa aflata acum pre-autorizata duce la confirmare, nu la o plata noua", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(plati().length, 1);
  });

  test("o plata deschisa aflata acum intoarsa toata (REFUNDED) nu mai tine comanda: plata noua", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    await plataTrimisa();
    gpe(stareLaGpe("11", "REFUNDED"));
    const r = await porneste();
    assert.ok(r.ok && r.adresa !== CONFIRMARE);
    assert.equal(plati().length, 2);
  });

  test("o plata „trimisa” fara formular dat (`trimisa_la` gol) nu se intreaba si nu opreste o plata noua", async () => {
    /* Gasita la proba mutatiilor (08.12.2026): GPE nu stie de o plata al carei formular nu l-a primit nimeni. */
    await plataTrimisa({ trimisa_la: null });
    const r = await porneste();
    assert.ok(r.ok && r.adresa !== CONFIRMARE);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ GPE respinge cheile (31) la intrebare: nicio plata noua, platile oprite, comerciantul afla", async () => {
    await plataTrimisa();
    gpe(eroareLaGpe(31));
    const r = await porneste();
    assert.equal(codul(r), 502);
    assert.equal(plati().length, 1);
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.deepEqual(titluri(), ["BCR GP webpay: plățile sunt oprite până scrii din nou cheile"]);
  });

  test("⚠⚠ „reusit” semnat de GPE, fara bani vazuti: nicio plata noua (cat tine), chiar daca serviciul web spune „in asteptare”", async () => {
    await plataTrimisa({ succes_semnat_la: peste(-1 * MIN) });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    const r = await porneste();
    assert.equal(codul(r), 409);
    assert.match(r.ok === false ? r.mesaj : "", /Nu plati din nou/);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ „reusit” semnat pe o plata pe care n-o putem intreba acum (alt numar de comerciant): nicio plata noua", async () => {
    await plataTrimisa({ succes_semnat_la: peste(-1 * MIN), merchant_number: "1111111111" });
    const r = await porneste();
    assert.equal(codul(r), 409);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ „reusit” semnat pe o plata inchisa fara bani (expirata): se intreaba si ea; fara bani, tot nicio plata noua", async () => {
    await plataTrimisa({ stare: "expirata", succes_semnat_la: peste(-30 * MIN) });
    gpe(stareLaGpe("20", "UNPAID"));
    const r = await porneste();
    assert.equal(codul(r), 409);
    assert.equal(lume.apeluri.length, 1);
  });

  test("dupa o zi, „reusit”-ul nu mai opreste: plata noua", async () => {
    await plataTrimisa({ stare: "expirata", succes_semnat_la: peste(-25 * ORA), created_at: peste(-26 * ORA), trimisa_la: peste(-26 * ORA) });
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(lume.apeluri.length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("pornirea: doua porniri in aceeasi clipa le desparte BAZA", () => {
  test("alta pornire a scris randul „creata” chiar inaintea noastra: indexul ne opreste (409)", async () => {
    const baza = cuInainteDe(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").insert({
        business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", merchant_number: MERCHANT, suma_bani: 2413,
      }));
    });
    const r = await pornestePlataGp(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(codul(r), 409);
    assert.equal(plati().length, 1);
  });

  test("o plata a comenzii pe care n-am judecat-o apare la recitire: a noastra se inchide, clientul reia (409)", async () => {
    const baza = cuInainteDe(3, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").insert({
        business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", merchant_number: MERCHANT, suma_bani: 2413,
        stare: "trimisa", trimisa_la: new Date().toISOString(),
      }));
    });
    const r = await pornestePlataGp(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(codul(r), 409);
    const a = plati().find((p) => p.stare === "eroare");
    assert.ok(a, "plata noastra trebuia inchisa");
    assert.equal(a.motiv, "O altă pornire a plății acestei comenzi a fost scrisă în aceeași clipă; pe aceasta clientul nu a primit-o.");
  });

  test("recitirea pica: plata noastra se inchide (503), nu ramane „creata”", async () => {
    const baza = cuInterogarea(3, () => ({ data: null, error: { message: "baza a cazut" } }));
    const r = await pornestePlataGp(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(codul(r), 503);
    assert.equal(plati()[0].stare, "eroare");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("formularul semnat", () => {
  async function pornita(): Promise<RandPlata> {
    const r = await porneste();
    assert.ok(r.ok);
    return proaspata({ id: idDin(r.ok ? r.adresa : "") });
  }

  test("campurile in ordinea din specificatie, semnate cu cheia magazinului; randul revendicat „trimisa”", async () => {
    const p = await pornita();
    const r = await formularul(p.id);
    assert.ok(r.ok);
    const html = r.ok ? r.html : "";
    assert.match(html, /action="https:\/\/test\.3dsecure\.gpwebpay\.com\/pgw\/order\.do"/);
    const c = campurile(html);
    assert.deepEqual(c.map(([n]) => n), [...ORDINEA_FORMULARULUI_GP, "DIGEST"]);
    const v = new Map(c);
    assert.equal(v.get("MERCHANTNUMBER"), MERCHANT);
    assert.equal(v.get("OPERATION"), "CREATE_ORDER");
    assert.equal(v.get("ORDERNUMBER"), String(p.numar));
    assert.equal(v.get("AMOUNT"), "2413");
    assert.equal(v.get("CURRENCY"), "946");
    assert.equal(v.get("DEPOSITFLAG"), "1");
    assert.equal(v.get("URL"), intoarcere(p.id));
    assert.equal(v.get("MD"), p.id);
    const sir = sirulDeSemnatGp(ORDINEA_FORMULARULUI_GP.map((n) => v.get(n)!));
    assert.equal(semnaturaSeVerificaGp(sir, v.get("DIGEST")!, CHEIE_MAGAZIN.publica), true);
    const x = proaspata(p);
    assert.equal(x.stare, "trimisa");
    assert.ok(x.trimisa_la);
    assert.equal(x.versiune_chei, "versiunea-1");
    assert.equal(String((x.istoric as { fel: string }[]).at(-1)!.fel), "formular");
    assert.equal(lume.apeluri.length, 0);
  });

  test("se da O SINGURA DATA: a doua deschidere merge la ruta de intoarcere", async () => {
    const p = await pornita();
    assert.ok((await formularul(p.id)).ok);
    assert.deepEqual(await formularul(p.id), { ok: false, catre: intoarcere(p.id) });
  });

  test("mediul real: formularul pleaca la gazda reala", async () => {
    schimbaCfg({ sandbox: false });
    const p = await pornita();
    const r = await formularul(p.id);
    assert.match(r.ok ? r.html : "", /action="https:\/\/3dsecure\.gpwebpay\.com\/pgw\/order\.do"/);
  });

  test("o plata necunoscuta: prima pagina", async () => {
    assert.deepEqual(await formularul("00000000-0000-4000-8000-00000000dead"), { ok: false, catre: null });
  });

  test("⚠ plata ori magazinul nu se pot citi: pagina „Incearca din nou” spre ACEEASI adresa; randul ramane „creata”", async () => {
    for (const tabel of ["gpwebpay_plati", "businesses"]) {
      lume.baza.schimba("gpwebpay_plati", () => true, { stare: "eroare" });
      const p = await pornita();
      const inainte = urme().length;
      lume.baza.cade(tabel, "select");
      const r = await formularul(p.id);
      assert.ok(!r.ok && "indisponibila" in r, `${tabel}: ${JSON.stringify(r).slice(0, 120)}`);
      const html = "indisponibila" in r ? r.indisponibila : "";
      assert.ok(html.includes(`<a class="buton" href="${formular(p.id)}">Incearca din nou</a>`), tabel);
      assert.ok(html.includes("Nu am putut pregati pagina de plata."), tabel);
      /* Fara formular si fara nimic despre plata: pagina nu trimite nimic si nu spune ca plata a reusit ori a picat. */
      assert.ok(!/<form|<input|DIGEST|order\.do/.test(html), tabel);
      assert.ok(!/[ăâîșțĂÂÎȘȚ]/.test(html), `${tabel}: textul cumparatorului are diacritice`);
      assert.equal(proaspata(p).stare, "creata", tabel);
      assert.equal(urme().length, inainte + 1, `${tabel}: caderea nu a lasat o urma`);
      /* Redeschisa dupa ce baza si-a revenit, e aceeasi plata: formularul se da (o singura data). */
      const dinNou = await formularul(p.id);
      assert.ok(dinNou.ok, tabel);
      assert.equal(proaspata(p).stare, "trimisa", tabel);
    }
    assert.equal(lume.apeluri.length, 0);
  });

  test("magazinul fara adresa (slug gol): prima pagina, nu o adresa pe alta gazda", async () => {
    const p = await pornita();
    lume.baza.schimba("businesses", () => true, { slug: "" });
    assert.deepEqual(await formularul(p.id), { ok: false, catre: null });
  });

  test("deschis dupa zece minute: plata se inchide, clientul afla ca pagina a expirat", async () => {
    const p = await pornita();
    lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { created_at: peste(-11 * MIN) });
    const r = await formularul(p.id);
    assert.deepEqual(r, { ok: false, catre: adresaEsecului("Pagina de plata a expirat. Porneste plata din nou.") });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("comanda platita intre timp: plata se inchide, clientul la confirmare", async () => {
    const p = await pornita();
    lume.baza.schimba("orders", () => true, { payment_status: "paid" });
    assert.deepEqual(await formularul(p.id), { ok: false, catre: CONFIRMARE });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("comanda modificata intre timp (alt total): plata se inchide, nu se semneaza alta suma", async () => {
    const p = await pornita();
    lume.baza.schimba("orders", () => true, { total: 30 });
    const r = await formularul(p.id);
    assert.deepEqual(r, { ok: false, catre: adresaEsecului("Comanda s-a schimbat intre timp. Porneste plata din nou.") });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("comanda anulata intre timp: plata se inchide, confirmarea o spune", async () => {
    const p = await pornita();
    lume.baza.schimba("orders", () => true, { status: "cancelled" });
    assert.deepEqual(await formularul(p.id), { ok: false, catre: CONFIRMARE });
  });

  test("alta plata a comenzii a fost incasata intre timp: plata se inchide", async () => {
    const p = await pornita();
    await plataTrimisa({ stare: "platita" });
    assert.deepEqual(await formularul(p.id), { ok: false, catre: CONFIRMARE });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("configurarea schimbata (alt comerciant) ori cheile refuzate intre timp: nu se semneaza", async () => {
    const p = await pornita();
    schimbaCfg({ merchant_number: "1111111111" });
    const r = await formularul(p.id);
    assert.equal(r.ok, false);
    assert.equal(proaspata(p).stare, "eroare");
    schimbaCfg({ merchant_number: MERCHANT });
    lume.baza.schimba("gpwebpay_plati", () => true, { stare: "eroare" });
    const q = await pornita();
    schimbaCfg({ chei_refuzate_la: peste(-1 * MIN) });
    assert.equal((await formularul(q.id)).ok, false);
    assert.equal(proaspata(q).stare, "eroare");
  });

  test("revendicarea pierduta (a doua fila a luat-o intre timp): fara formular, la intoarcere", async () => {
    const p = await pornita();
    const baza = cuInainteDe(3, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ stare: "trimisa", trimisa_la: new Date().toISOString() }).eq("id", p.id));
    });
    assert.deepEqual(await formularulPlatiiGp(baza as never, p.id), { ok: false, catre: intoarcere(p.id) });
  });

  test("⚠ revendicarea nu se poate scrie: fara formular, „reincearca”, urma; randul ramane „creata”", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    const inainte = urme().length;
    const baza = cuInterogarea(3, () => ({ data: null, error: { message: "baza a cazut" } }));
    assert.deepEqual(await formularulPlatiiGp(baza as never, p.id), { ok: false, catre: adresaEsecului("Nu am putut pregati plata. Reincearca peste cateva momente.") });
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(urme().length, inainte + 1);
  });

  test("⚠⚠ celelalte plati ale comenzii nu se pot citi: fara formular (una poate fi incasata), randul ramane „creata”", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    const inainte = urme().length;
    const baza = cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut" } }));
    assert.deepEqual(await formularulPlatiiGp(baza as never, p.id), { ok: false, catre: adresaEsecului("Nu am putut pregati plata. Reincearca peste cateva momente.") });
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(urme().length, inainte + 1);
  });

  test("⚠⚠ alta plata a comenzii pre-autorizata intre timp: plata se inchide (banii clientului sunt deja blocati)", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    await plataTrimisa({ stare: "preautorizata" });
    assert.deepEqual(await formularul(p.id), { ok: false, catre: CONFIRMARE });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("alta plata a comenzii, intoarsa toata: nu mai tine comanda, formularul se da", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    await plataTrimisa({ stare: "platita", intors_bani: 2413 });
    assert.ok((await formularul(p.id)).ok);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("comanda stearsa intre timp: plata se inchide, prima pagina", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    lume.baza.sterge("orders", () => true);
    assert.deepEqual(await formularul(p.id), { ok: false, catre: null });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("plata ramasa fara comanda (`order_id` golit la stergerea ei): se inchide fara sa intrebe de comanda", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). Postgres refuza `id = null` pe o coloana uuid; aici citirea comenzii cade la fel. */
    const p = await pornita();
    lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { order_id: null });
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "invalid input syntax for type uuid" } }), "orders");
    assert.deepEqual(await formularulPlatiiGp(baza as never, p.id), { ok: false, catre: null });
    assert.equal(proaspata(p).stare, "eroare");
  });

  test("cheia salvata nu se mai deschide (alta parola): fara formular, comerciantul afla", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await pornita();
    schimbaCfg({ parola_cheii: "alta-parola-decat-a-cheii" });
    assert.equal((await formularul(p.id)).ok, false);
    assert.equal(proaspata(p).stare, "eroare");
    assert.deepEqual(titluri(), ["BCR GP webpay: cheile salvate nu se pot folosi"]);
  });
});
