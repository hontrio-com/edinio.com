import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  areCuiDeFacturare, clientFacturaDinMetadata, firmaDinAnaf, firmaFaraAnaf, metadataFacturare, sursaFirmeiFacturii,
} from "./firma-abonament";
import type { AnafCompany } from "@/lib/anaf/lookup";

const anaf: AnafCompany = {
  cui: "18547290",
  business_name: "EXEMPLU SRL",
  county: "Cluj",
  city: "Cluj-Napoca",
  address: "Str. Lunga nr. 1",
  post_code: "400000",
  reg_com: "J12/1/2020",
  vat_payer: true,
  inactive: false,
};

test("un CUI lipsa sau gresit se cere din nou; unul bun, cu sau fara RO, nu", () => {
  assert.equal(areCuiDeFacturare(null), false);
  assert.equal(areCuiDeFacturare(""), false);
  assert.equal(areCuiDeFacturare("12345"), false);
  assert.equal(areCuiDeFacturare("18547290"), true);
  assert.equal(areCuiDeFacturare("RO18547290"), true);
});

test("„RO” se pune doar platitorilor de TVA", () => {
  assert.equal(firmaDinAnaf(anaf).cui, "RO18547290");
  assert.equal(firmaDinAnaf({ ...anaf, vat_payer: false }).cui, "18547290");
});

test("firma trece prin metadata Stripe si iese client de factura, cu CUI", () => {
  const meta = { user_id: "u", plan: "basic", ...metadataFacturare(firmaDinAnaf(anaf)) };
  assert.deepEqual(clientFacturaDinMetadata(meta, "a@b.ro"), {
    name: "EXEMPLU SRL",
    email: "a@b.ro",
    vatCode: "RO18547290",
    address: "Str. Lunga nr. 1",
    city: "Cluj-Napoca",
    county: "Cluj",
  });
});

test("fara firma in metadata (abonamente vechi) nu inventeaza un client", () => {
  assert.equal(clientFacturaDinMetadata({ user_id: "u", plan: "basic" }, "a@b.ro"), null);
  assert.equal(clientFacturaDinMetadata(undefined, "a@b.ro"), null);
  assert.equal(clientFacturaDinMetadata({ fact_cui: "12345", fact_nume: "X" }, "a@b.ro"), null);
});

test("metadata ramane sub plafonul Stripe de 500 de caractere", () => {
  const lung = metadataFacturare({ ...firmaDinAnaf(anaf), address: "x".repeat(900) });
  for (const v of Object.values(lung)) assert.ok(v.length <= 500);
});

const deMana = { nume: "  Firma Noua SRL ", regCom: "", adresa: "Str. Noua nr. 2", oras: "Iasi", judet: "Iasi" };

test("cand ANAF nu da firma (n-o gaseste sau nu raspunde), se primeste scrisa de mana", () => {
  const f = firmaFaraAnaf("RO18547290", deMana);
  assert.deepEqual(f, {
    cui: "18547290", business_name: "Firma Noua SRL", reg_com: "",
    address: "Str. Noua nr. 2", city: "Iasi", county: "Iasi",
  });
  // si ajunge pe factura, cu CUI si adresa
  const client = clientFacturaDinMetadata(metadataFacturare(f!), "a@b.ro");
  assert.equal(client?.vatCode, "18547290");
  assert.equal(client?.address, "Str. Noua nr. 2");
});

test("de mana se cere totusi un CUI corect, denumire si adresa completa", () => {
  assert.equal(firmaFaraAnaf("12345", deMana), null, "CUI care nu trece cifra de control");
  assert.equal(firmaFaraAnaf("18547290", { ...deMana, nume: " " }), null, "fara denumire");
  assert.equal(firmaFaraAnaf("18547290", { ...deMana, adresa: "" }), null, "fara adresa");
  assert.equal(firmaFaraAnaf("18547290", { ...deMana, oras: "" }), null, "fara localitate");
  assert.equal(firmaFaraAnaf("18547290", { ...deMana, judet: "" }), null, "fara judet");
  assert.equal(firmaFaraAnaf("18547290", undefined), null, "fara nimic");
});

test("Registrul Comertului e optional", () => {
  assert.ok(firmaFaraAnaf("18547290", { ...deMana, regCom: undefined }));
});

/*
  REGULA: plata unui abonament porneste doar prin `usePlataAbonament`, care stie
  sa deschida fereastra de CUI. Un buton nou care ar chema ruta direct ar primi
  `cereCui` si i-ar arata omului doar o eroare.
*/
test("nimeni nu cheama /api/stripe/checkout ocolind fereastra de CUI", () => {
  const fisiere: string[] = [];
  const umbla = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) umbla(p);
      else if (/\.tsx?$/.test(n) && !n.endsWith(".test.ts")) fisiere.push(p);
    }
  };
  umbla("src");
  const ruta = new RegExp("fetch\\(\\s*[\"'`]/api/stripe/checkout[\"'`]");
  const cheama = fisiere.filter((f) => ruta.test(readFileSync(f, "utf8")));
  assert.deepEqual(cheama.map((f) => f.split("\\").join("/")), ["src/components/dashboard/PlataAbonament.tsx"]);
});

/*
 * FACTURA CELUI DE-AL DOILEA MAGAZIN IESE PE FIRMA DATA LA PLATA (01.12.2026).
 *
 * Gasit la verificarea de dupa lansarea lucrarii „magazine si roluri”. La „Adaugă un magazin” omul plateste INAINTE
 * ca magazinul sa existe si da la plata CUI-ul firmei lui (ruta de plata il cere mereu cand nu e niciun magazin numit).
 * Webhookul, neavand magazin, lua firma celui mai nou magazin AL CONTULUI: primul magazin al omului. Cu doua firme,
 * factura fiscala a celui nou iesea pe firma celui vechi. Cat un cont avea un singur magazin nu se putea intampla:
 * „fara magazin” insemna inscrierea, deci contul n-avea de unde lua alta firma.
 */
test("⚠⚠ de unde se ia firma facturii: magazinul platit, apoi firma din plata unui magazin nou, abia apoi contul", () => {
  const cuFirma = { user_id: "ana", plan: "basic", interval: "monthly", ...metadataFacturare(firmaDinAnaf(anaf)) };
  const MAGAZIN = "0b8f4c2e-1a2b-4c3d-8e9f-001122334455";

  /* Magazinul platit exista: firma lui, orice ar purta plata. */
  assert.equal(sursaFirmeiFacturii(MAGAZIN, { ...cuFirma, magazin_nou: "1" }), "magazin");
  assert.equal(sursaFirmeiFacturii(MAGAZIN, null), "magazin");

  /* Plata pentru un magazin care inca nu exista, cu firma verificata la plata: firma din plata, NU a altui magazin al contului. */
  assert.equal(sursaFirmeiFacturii(null, { ...cuFirma, magazin_nou: "1" }), "plata");
  assert.equal(sursaFirmeiFacturii(undefined, { ...cuFirma, magazin_nou: "1" }), "plata");

  /* Fara semnul „magazin nou” (abonament mostenit, pe mai multe magazine) ori fara firma in plata: contul, ca inainte. */
  assert.equal(sursaFirmeiFacturii(null, cuFirma), "cont", "firma din metadate fara semnul „magazin nou” nu trece inaintea contului");
  assert.equal(sursaFirmeiFacturii(null, { user_id: "ana", plan: "basic", magazin_nou: "1" }), "cont", "plata fara firma: nu se emite pe nimeni");
  assert.equal(sursaFirmeiFacturii(null, { ...cuFirma, magazin_nou: "1", fact_cui: "123" }), "cont", "un CUI care nu trece cifra de control nu e o firma");
  assert.equal(sursaFirmeiFacturii(null, { ...cuFirma, magazin_nou: "da" }), "cont");
  assert.equal(sursaFirmeiFacturii(null, null), "cont");
  assert.equal(sursaFirmeiFacturii(null, undefined), "cont");
});

test("webhookul alege firma facturii cu regula de mai sus si nu mai intreaba contul la plata unui magazin nou", () => {
  const ruta = readFileSync("src/app/api/stripe/webhook/route.ts", "utf8");
  const functie = ruta.slice(ruta.indexOf("async function emitSubscriptionInvoice("), ruta.indexOf("async function emitDomainOrderInvoice("));
  assert.match(functie, /const sursaFirmei = sursaFirmeiFacturii\(magazinId, metaAbonament\);/);
  assert.match(functie, /sursaFirmei === "magazin"\s*\? admin\.from\("businesses"\)\.select\("business_name, address, city, county, cui"\)\.eq\("id", magazinId as string\)\.maybeSingle\(\)\s*: sursaFirmei === "plata"\s*\? Promise\.resolve\(\{ data: null \}\)\s*: magazinulContului\(admin, userId, "business_name, address, city, county, cui"\),/);
  /* Fara magazin citit, firma vine din plata: randul care o alege a ramas cum era. */
  assert.match(functie, /const dinPlata = areCuiDeFacturare\(bizData\?\.cui\) \? null : clientFacturaDinMetadata\(metaAbonament, userEmail\);/);
  assert.equal(functie.split("magazinulContului(").length - 1, 1, "contul se intreaba intr-un singur loc, ca ultima varianta");
});

test("⚠ „Reincearca SmartBill” din Admin ia firma de la MAGAZINUL facturii, nu de la cel mai nou magazin al contului", () => {
  /*
   * 01.12.2026. Factura isi poarta magazinul (`business_id`) din etapa E4, dar butonul lua firma de la
   * `magazinulContului`, adica de la cel mai nou magazin al omului: cu doua magazine pe doua firme, factura unuia s-ar
   * fi reemis pe firma celuilalt. Numai o factura fara magazin mai cade pe cont.
   */
  const ruta = readFileSync("src/app/api/admin/invoices/[id]/route.ts", "utf8").replace(/\r\n/g, "\n");
  const reincercare = ruta.slice(ruta.indexOf("export async function PUT("), ruta.indexOf("export async function POST("));
  assert.match(reincercare, /\.select\("id, user_id, business_id, plan, amount, smartbill_series, stripe_invoice_id"\)/);
  assert.match(reincercare, /invoice\.business_id\s*\? adminClient\.from\("businesses"\)\.select\(COLOANE_FIRMA\)\.eq\("id", invoice\.business_id\)\.maybeSingle\(\)\s*: magazinulContului\(adminClient, invoice\.user_id, COLOANE_FIRMA\),/);
  assert.equal(reincercare.split("magazinulContului(").length - 1, 1, "contul se intreaba numai cand factura n-are magazin");
});
