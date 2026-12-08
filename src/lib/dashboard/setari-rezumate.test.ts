import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseCookieBannerConfig } from "@/lib/cookie-consent";
import { rezumateSetari, type DatePentruRezumate } from "./setari-rezumate";
import { SECTIUNI } from "./setari-sectiuni";

/*
 * Randul de sub numele fiecarei sectiuni din Setari spune starea SALVATA a magazinului („TVA 21%, inclus în
 * prețuri”). Proprietarul judeca dupa el fara sa deschida sectiunea, deci un rand care minte e mai rau decat
 * unul care lipseste: probele tin fiecare rand legat de datele din care se socoteste.
 */

const bannerImplicit = parseCookieBannerConfig(null);

function date(peste: Partial<DatePentruRezumate> = {}): DatePentruRezumate {
  return {
    numeCont: "Ana Pop",
    plan: "basic",
    planAnual: false,
    urmatoareaPlata: "2027-03-18T10:00:00Z",
    plataRestanta: false,
    verificareInDoiPasi: false,
    produsUnic: null,
    unSingurProdus: false,
    domeniu: null,
    seo: {},
    permalinkuri: { produs: "product", magazin: "magazin", brand: "brand" },
    livrare: { pornita: true, gratuitDeLa: null },
    tva: { platitor: false, cota: 21, inclus: true },
    plati: [{ type: "cash_on_delivery", enabled: true, label: "Ramburs la curier" }],
    smtp: { pornit: false, dePe: "" },
    notificari: { comenziNoi: true, adresa: "" },
    politici: {},
    banner: { ...bannerImplicit, enabled: true, position: "bottom-bar" },
    conturi: null,
    ...peste,
  };
}

test("rezumatele sunt numai pentru sectiuni care exista", () => {
  const existente = new Set<string>(SECTIUNI.map((s) => s.id));
  for (const cheie of Object.keys(rezumateSetari(date({ conturi: { pornite: true, obligatorii: false } })))) {
    assert.ok(existente.has(cheie), `rezumat pentru o sectiune care nu exista: ${cheie}`);
  }
});

test("contul: numele, planul si verificarea in doi pasi", () => {
  const r = rezumateSetari(date({ plan: "ultra", planAnual: true, verificareInDoiPasi: true }));
  assert.equal(r.general, "Ana Pop");
  assert.equal(r.plan, "Ultra, plată anuală");
  assert.equal(r.securitate, "Verificare în doi pași pornită");
  assert.equal(rezumateSetari(date({ numeCont: "  " })).general, "Nume necompletat");
  assert.equal(rezumateSetari(date()).plan, "Basic, plată lunară");
  assert.equal(rezumateSetari(date()).securitate, "Verificare în doi pași oprită");
});

test("⚠ Facturarea spune ceva numai unde se poate citi sigur: fara abonament nu are rezumat", () => {
  for (const plan of ["free", "trial", null]) {
    const r = rezumateSetari(date({ plan, urmatoareaPlata: null }));
    assert.equal(r.plan, "Fără abonament");
    assert.equal("facturare" in r, false, `planul ${String(plan)} a primit un rezumat de facturare`);
  }
  /* Testarea gratuita (readusa pe 08.12.2026): `free` cu data in viitor se spune pe nume, tot fara facturare. */
  const acum = Date.parse("2027-03-10T10:00:00Z");
  const inTestare = rezumateSetari(date({ plan: "free", urmatoareaPlata: "2027-03-18T10:00:00Z" }), acum);
  assert.equal(inTestare.plan, "Testare gratuită, până pe 18 martie 2027");
  assert.equal("facturare" in inTestare, false, "testarea gratuita a primit un rezumat de facturare");
  /* Testarea incheiata nu mai e o testare: magazinul e fara abonament (si inchis pana la un plan). */
  const dupa = rezumateSetari(date({ plan: "free", urmatoareaPlata: "2027-03-18T10:00:00Z" }), Date.parse("2027-03-19T10:00:00Z"));
  assert.equal(dupa.plan, "Fără abonament");
  assert.equal(rezumateSetari(date({ plataRestanta: true })).facturare, "Plată restantă");
  assert.equal(rezumateSetari(date({ urmatoareaPlata: null })).facturare, undefined);
  assert.equal(rezumateSetari(date({ urmatoareaPlata: "nu e o data" })).facturare, undefined);
});

test("⚠ ziua urmatoarei plati e cea din Romania, oriunde ar rula serverul", () => {
  /* 22:30 UTC pe 17 martie e deja 18 martie la Bucuresti (inainte de ora de vara, UTC+2). */
  assert.equal(rezumateSetari(date({ urmatoareaPlata: "2027-03-17T22:30:00Z" })).facturare, "Următoarea plată: 18 martie 2027");
  assert.equal(rezumateSetari(date({ urmatoareaPlata: "2027-03-18T10:00:00Z" })).facturare, "Următoarea plată: 18 martie 2027");
});

test("magazinul: felul lui, domeniul, SEO si adresele", () => {
  const r = rezumateSetari(date());
  assert.equal(r["tip-magazin"], "Magazin cu catalog");
  assert.equal(r.domeniu, "Fără domeniu propriu");
  assert.equal(r.seo, "Titlu automat, descriere automată");
  assert.equal(r.permalinkuri, "/product, /magazin, /brand");
  const altul = rezumateSetari(date({ unSingurProdus: true, produsUnic: "Lampa Luna", domeniu: "casalumen.ro", seo: { title: "Casa Lumen", description: " " } }));
  assert.equal(altul["tip-magazin"], "Un singur produs: Lampa Luna");
  assert.equal(altul.domeniu, "casalumen.ro");
  assert.equal(altul.seo, "Titlu propriu, descriere automată");
  assert.equal(rezumateSetari(date({ unSingurProdus: true }))["tip-magazin"], "Un singur produs");
});

test("vanzarea: livrarea, TVA-ul si platile", () => {
  assert.equal(rezumateSetari(date()).livrare, "Pornită");
  assert.equal(rezumateSetari(date({ livrare: { pornita: true, gratuitDeLa: 300 } })).livrare, "Pornită, gratuită de la 300 lei");
  assert.equal(rezumateSetari(date({ livrare: { pornita: true, gratuitDeLa: 0 } })).livrare, "Pornită");
  assert.equal(rezumateSetari(date({ livrare: { pornita: false, gratuitDeLa: 300 } })).livrare, "Oprită");

  assert.equal(rezumateSetari(date()).taxe, "Neplătitor de TVA");
  assert.equal(rezumateSetari(date({ tva: { platitor: true, cota: 21, inclus: true } })).taxe, "TVA 21%, inclus în prețuri");
  assert.equal(rezumateSetari(date({ tva: { platitor: true, cota: 9, inclus: false } })).taxe, "TVA 9%, adăugat la prețuri");
});

test("⚠ platile: numai cele pornite, iar mai multi procesatori de card sunt tot „card”, o singura data", () => {
  const r = rezumateSetari(date({
    plati: [
      { type: "cash_on_delivery", enabled: true, label: "Ramburs" },
      { type: "netopia", enabled: true, label: "Card" },
      { type: "stripe", enabled: true, label: "Card" },
      { type: "klarna", enabled: false, label: "Klarna" },
      { type: "tbi", enabled: true, label: "Rate" },
    ],
  }));
  assert.equal(r.plati, "Ramburs, card, rate tbi");
  assert.equal(rezumateSetari(date({ plati: [{ type: "stripe", enabled: false, label: "Card" }] })).plati, "Nicio metodă pornită");
});

test("clientii: e-mailul, notificarile si conturile", () => {
  assert.equal(rezumateSetari(date()).email, "Trimise prin Edinio");
  assert.equal(rezumateSetari(date({ smtp: { pornit: true, dePe: "comenzi@casalumen.ro" } })).email, "De pe comenzi@casalumen.ro");
  assert.equal(rezumateSetari(date({ smtp: { pornit: true, dePe: "" } })).email, "SMTP propriu");

  assert.equal(rezumateSetari(date()).notificari, "Pornite");
  assert.equal(rezumateSetari(date({ notificari: { comenziNoi: true, adresa: "comenzi@casalumen.ro" } })).notificari, "comenzi@casalumen.ro");
  assert.equal(rezumateSetari(date({ notificari: { comenziNoi: false, adresa: "comenzi@casalumen.ro" } })).notificari, "Oprite");

  /* Starea conturilor se incarca separat si poate lipsi: atunci sectiunea ramane fara rezumat, nu cu unul ghicit. */
  assert.equal("conturi-clienti" in rezumateSetari(date()), false);
  assert.equal(rezumateSetari(date({ conturi: { pornite: false, obligatorii: false } }))["conturi-clienti"], "Oprite");
  assert.equal(rezumateSetari(date({ conturi: { pornite: true, obligatorii: false } }))["conturi-clienti"], "Pornite");
  assert.equal(rezumateSetari(date({ conturi: { pornite: true, obligatorii: true } }))["conturi-clienti"], "Pornite, cerute la comandă");
});

test("⚠ politicile: se numara paginile AFISATE, cu regula vitrinei; fara text propriu o umple modelul", () => {
  /* Nimic scris: toate sase se arata, cu modelul generat. */
  assert.equal(rezumateSetari(date()).politici, "6 din 6 afișate");
  assert.equal(rezumateSetari(date({ politici: { terms: "", return: "<p>Retur in 14 zile</p>" } })).politici, "6 din 6 afișate");
  /* Doar o politica stinsa din sectiune dispare din magazin. */
  assert.equal(rezumateSetari(date({ politici: { terms: { content: "x", enabled: false }, gdpr: { content: "", enabled: false } } })).politici, "4 din 6 afișate");
});

test("bannerul de cookie-uri: pornit sau oprit, cu pozitia lui", () => {
  assert.equal(rezumateSetari(date()).cookies, "Pornit, bară jos");
  assert.equal(rezumateSetari(date({ banner: { ...bannerImplicit, enabled: true, position: "bottom-right" } })).cookies, "Pornit, card dreapta-jos");
  assert.equal(rezumateSetari(date({ banner: { ...bannerImplicit, enabled: true, position: "center" } })).cookies, "Pornit, fereastră centrată");
  assert.equal(rezumateSetari(date({ banner: { ...bannerImplicit, enabled: false } })).cookies, "Oprit");
});
