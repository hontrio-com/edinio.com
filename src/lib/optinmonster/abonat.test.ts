import assert from "node:assert/strict";
import { test } from "node:test";
import {
  campuriMesaj, cheiaTrimiterii, citesteAbonatul, emailCurat, eticheteAbonat, pleacaLaNewsletter, type AbonatOM,
} from "./abonat";

/*
 * Abonatul trimis de OptinMonster prin webhook.
 *
 * ⚠ Corpul de mai jos are forma din documentatia lor („How to Connect OptinMonster with a Webhook”), cu
 * valori inventate. Tot ce vine in el e scris de un strain, prin formularul campaniei.
 */

const CORP = {
  lead: {
    email: "  Ana.Pop@Example.com ",
    ipAddress: "203.0.113.7",
    referrer: "https://magazin.example/produse",
    timestamp: 1765620000,
    privacyConsent: true,
    firstName: "Ana",
    lastName: "Pop",
    phone: "0712 345 678",
  },
  lead_options: { list: "abc", tags: ["vip"], data: {} },
  campaign: { id: "ABCD1234EFGH5678IJKL", title: "Reducere de bun venit" },
  meta: { FieldsElement1: "Bucuresti", FieldsElement2: 34, FieldsElement3: true, FieldsElement4: { x: 1 }, FieldsElement5: ["a"] },
  smart_tags: { page_url: "https://magazin.example/cos#sus", coupon_code: "BUNVENIT10", coupon_label: "10%" },
};

test("abonatul se citeste din forma documentata", () => {
  assert.deepEqual(citesteAbonatul(CORP), {
    email: "ana.pop@example.com",
    nume: "Ana Pop",
    telefon: "0712 345 678",
    campanieId: "abcd1234efgh5678ijkl",
    campanie: "Reducere de bun venit",
    pagina: "https://magazin.example/cos",
    acord: true,
    cupon: "BUNVENIT10",
    campuri: [
      { label: "FieldsElement1", value: "Bucuresti" },
      { label: "FieldsElement2", value: "34" },
      { label: "FieldsElement3", value: "Da" },
    ],
    moment: "1765620000",
  });
});

test("adresa IP nu se pastreaza nicaieri", () => {
  assert.ok(!JSON.stringify(citesteAbonatul(CORP)).includes("203.0.113.7"));
  assert.ok(!JSON.stringify(campuriMesaj(citesteAbonatul(CORP)!)).includes("203.0.113.7"));
});

test("fara adresa buna si fara telefon nu exista abonat", () => {
  /* Asa arata si proba conexiunii facuta de ei la legare. */
  for (const corp of [null, undefined, "", 7, [], {}, { lead: {} }, { lead: { email: "nu-e-adresa" } }, { lead: { firstName: "Ana" } }]) {
    assert.equal(citesteAbonatul(corp), null, JSON.stringify(corp));
  }
});

test("o campanie care cere numai telefonul da un abonat fara adresa", () => {
  const a = citesteAbonatul({ lead: { phone: "0712345678" }, campaign: { title: "Suna-ma" } });
  assert.equal(a?.email, "");
  assert.equal(a?.telefon, "0712345678");
  assert.equal(a?.acord, null);
});

test("o integrare veche, fara bifa de acord, da un acord necunoscut, nu unul refuzat", () => {
  const faraAcord: Record<string, unknown> = { ...CORP.lead };
  delete faraAcord.privacyConsent;
  assert.equal(citesteAbonatul({ ...CORP, lead: faraAcord })?.acord, null);
  assert.equal(citesteAbonatul({ ...CORP, lead: { ...CORP.lead, privacyConsent: false } })?.acord, false);
  /* Un text nu e un acord. */
  assert.equal(citesteAbonatul({ ...CORP, lead: { ...CORP.lead, privacyConsent: "true" } })?.acord, null);
});

test("adresa de email se compara si se pastreaza cu litere mici", () => {
  assert.equal(emailCurat(" Ana@Example.COM "), "ana@example.com");
  for (const rea of ["", "ana", "ana@", "@example.com", "ana@example", "a b@example.com", "ana@exa mple.com", "<a@b.co>", 7, null]) {
    assert.equal(emailCurat(rea), "", JSON.stringify(rea));
  }
  assert.equal(emailCurat(`${"a".repeat(300)}@example.com`), "");
});

test("textele lungi se taie, iar randurile noi devin spatii", () => {
  const a = citesteAbonatul({
    lead: { email: "a@example.com", firstName: "x".repeat(500), lastName: "y".repeat(500), phone: "1".repeat(500), timestamp: "9".repeat(500) },
    campaign: { id: "z".repeat(500), title: `Titlu\ncu\trand  nou${"t".repeat(500)}` },
    smart_tags: { coupon_code: "c".repeat(500) },
    meta: { ["k".repeat(500)]: "v".repeat(5000) },
  })!;
  assert.equal(a.nume.length, 120);
  assert.equal(a.telefon.length, 40);
  assert.equal(a.moment.length, 20);
  assert.equal(a.campanieId, "");
  assert.equal(a.campanie.length, 120);
  assert.ok(a.campanie.startsWith("Titlu cu rand nou"));
  assert.equal(a.cupon.length, 60);
  assert.deepEqual(a.campuri.map((c) => [c.label.length, c.value.length]), [[60, 300]]);
});

test("campurile in plus: cel mult 12, numai valori simple", () => {
  const meta = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`camp${i}`, `valoare ${i}`]));
  const a = citesteAbonatul({ lead: { email: "a@example.com" }, meta })!;
  assert.equal(a.campuri.length, 12);
  assert.deepEqual(a.campuri[0], { label: "camp0", value: "valoare 0" });
  const stricate = citesteAbonatul({ lead: { email: "a@example.com" }, meta: { a: null, b: {}, c: [], d: "", e: "  " } })!;
  assert.deepEqual(stricate.campuri, []);
  assert.deepEqual(citesteAbonatul({ lead: { email: "a@example.com" }, meta: ["x"] })!.campuri, []);
});

test("pagina e numai o adresa http(s); altfel se ia pagina de unde a venit, sau nimic", () => {
  const cu = (smart: unknown, referrer?: unknown) => citesteAbonatul({ lead: { email: "a@example.com", referrer }, smart_tags: { page_url: smart } })!.pagina;
  assert.equal(cu("https://m.example/x?y=1#z"), "https://m.example/x?y=1");
  assert.equal(cu("javascript:alert(1)", "https://m.example/de-unde"), "https://m.example/de-unde");
  assert.equal(cu("javascript:alert(1)", "data:text/html,x"), "");
  assert.equal(cu(undefined, undefined), "");
});

/* ── ce vede comerciantul in „Mesaje” ────────────────────────────────────── */

test("randurile din Mesaje, in ordinea in care le citeste omul", () => {
  assert.deepEqual(campuriMesaj(citesteAbonatul(CORP)!), [
    { label: "Email", value: "ana.pop@example.com" },
    { label: "Nume", value: "Ana Pop" },
    { label: "Telefon", value: "0712 345 678" },
    { label: "Campanie", value: "Reducere de bun venit" },
    { label: "Pagina", value: "https://magazin.example/cos" },
    { label: "Acord (bifa din campanie)", value: "Da" },
    { label: "Cod cupon", value: "BUNVENIT10" },
    { label: "FieldsElement1", value: "Bucuresti" },
    { label: "FieldsElement2", value: "34" },
    { label: "FieldsElement3", value: "Da" },
  ]);
});

test("randurile fara valoare nu apar; acordul refuzat apare, cel necunoscut nu", () => {
  const minim = citesteAbonatul({ lead: { email: "a@example.com" } })!;
  assert.deepEqual(campuriMesaj(minim), [{ label: "Email", value: "a@example.com" }]);
  const refuzat = citesteAbonatul({ lead: { email: "a@example.com", privacyConsent: false } })!;
  assert.deepEqual(campuriMesaj(refuzat).at(-1), { label: "Acord (bifa din campanie)", value: "Nu" });
  const telefon = citesteAbonatul({ lead: { phone: "0712345678" } })!;
  assert.deepEqual(campuriMesaj(telefon), [{ label: "Telefon", value: "0712345678" }]);
});

/* ── aceeasi trimitere, venita a doua oara ───────────────────────────────── */

test("cheia trimiterii: campania, adresa si momentul", () => {
  const a = citesteAbonatul(CORP)!;
  assert.equal(cheiaTrimiterii(a), "abcd1234efgh5678ijkl|ana.pop@example.com|1765620000");
  /* Aceeasi trimitere, reluata: aceeasi cheie. */
  assert.equal(cheiaTrimiterii(citesteAbonatul(structuredClone(CORP))!), cheiaTrimiterii(a));
  /* Alt moment, alta adresa sau alta campanie: alta trimitere. */
  assert.notEqual(cheiaTrimiterii({ ...a, moment: "1765620001" }), cheiaTrimiterii(a));
  assert.notEqual(cheiaTrimiterii({ ...a, email: "alt@example.com" }), cheiaTrimiterii(a));
  assert.notEqual(cheiaTrimiterii({ ...a, campanieId: "zzzz1234efgh5678ijkl" }), cheiaTrimiterii(a));
});

test("cheia trimiterii cade pe titlu si pe telefon cand identificatorul si adresa lipsesc", () => {
  const a = citesteAbonatul({ lead: { phone: "0712345678", timestamp: 5 }, campaign: { title: "Suna-ma" } })!;
  assert.equal(cheiaTrimiterii(a), "Suna-ma|0712345678|5");
});

/* ── newsletterul ────────────────────────────────────────────────────────── */

const abonat = (p: Partial<AbonatOM>): AbonatOM => ({ ...citesteAbonatul(CORP)!, ...p });

test("la newsletter pleaca numai cu trimiterea pornita si cu o adresa de email", () => {
  assert.equal(pleacaLaNewsletter(abonat({}), { newsletter: false, cere_acord: false }), false);
  assert.equal(pleacaLaNewsletter(abonat({}), { newsletter: true, cere_acord: false }), true);
  assert.equal(pleacaLaNewsletter(abonat({ email: "" }), { newsletter: true, cere_acord: false }), false);
});

test("cand se cere acordul, numai bifa pusa il da: lipsa nu e un acord", () => {
  const reguli = { newsletter: true, cere_acord: true };
  assert.equal(pleacaLaNewsletter(abonat({ acord: true }), reguli), true);
  assert.equal(pleacaLaNewsletter(abonat({ acord: false }), reguli), false);
  assert.equal(pleacaLaNewsletter(abonat({ acord: null }), reguli), false);
  /* Fara cerinta acordului, hotararea e a comerciantului. */
  assert.equal(pleacaLaNewsletter(abonat({ acord: null }), { newsletter: true, cere_acord: false }), true);
});

test("etichetele pentru furnizorul de newsletter: sursa si campania", () => {
  assert.deepEqual(eticheteAbonat(abonat({})), ["OptinMonster", "Reducere de bun venit"]);
  assert.deepEqual(eticheteAbonat(abonat({ campanie: "" })), ["OptinMonster"]);
  assert.equal(eticheteAbonat(abonat({ campanie: "t".repeat(120) }))[1].length, 60);
});
