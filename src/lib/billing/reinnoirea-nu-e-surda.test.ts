import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { abonamentul, bazaAbonamente, client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import { laAbonamentNou, laFacturaPlatita } from "@/lib/abonament/evenimente-stripe";
import { alegeDeVerificat } from "@/lib/subscriptions/reconciliere";

/* ══════════════════════════════════════════════════════════════════════════
   RAMURA DE REINNOIRE ERA SINGURA SURDA (28.08.2026, noaptea tarziu)
   ══════════════════════════════════════════════════════════════════════════

   In acelasi fisier, aceleasi doua scrieri isi citesc raspunsul si intorc 500 ca Stripe sa
   relivreze: pe `checkout.session.completed` si pe `subscription.deleted`. Pe
   `invoice.payment_succeeded` — ramura care se aprinde la FIECARE plata, initiala si toate
   reinnoirile — nu si-l citeau. Iar ruta iese cu `{ received: true }` orice s-ar intampla, deci
   Stripe nu mai relivreaza niciodata.

   Ce se pierdea, la fiecare reinnoire:

     `plan_expires_at` nu se prelungea         -> un client platitor pica din plan
     o schimbare de plan la reinnoire          -> nu se scria
     `payment_failed_at` ramanea aprins        -> bannerul „plată restantă" pe un cont la zi

   ⚠ SI NIMIC NU REPARA PE URMA. `reconcile-subscriptions` filtreaza `.is("payment_failed_at",
   null)` si DOAR suspenda: nu prelungeste, nu curata semnul, nu ridica suspendarea. Mai rau, cu
   semnul ramas aprins userul iese definitiv si din interogarea plasei — deci tocmai contul
   stricat devine cel invizibil.

   ⚠ DE CE RELUAREA E SIGURA, si de-aia 500 e raspunsul potrivit: factura fiscala se emite
   DEFERAT, prin `after()`, deci un 500 se intoarce inainte ca ea sa fie macar programata. Iar
   `emitSubscriptionInvoice` e oricum idempotenta — sare daca exista deja o serie Smartbill, si
   `unique(stripe_invoice_id)` opreste restul.

   ⚠ DIN ETAPA E3 (docs/magazine-si-roluri/PLAN.md) scrierile nu mai stau in ruta: planul e al MAGAZINULUI, iar ce
   face fiecare eveniment cu el sta in `lib/abonament/evenimente-stripe.ts`. Paza e aceeasi, in doua jumatati: functia
   spune „eroare” cand ORICARE dintre scrierile ei cade (probat mai jos chemand-o, cu o baza care cade), iar ruta
   raspunde 500 la „eroare”.
*/

const ruta = readFileSync("src/app/api/stripe/webhook/route.ts", "utf8");

/** Bucata dintre doua marcaje de ramura, ca sa nu numaram scrieri din alta ramura. */
function ramura(dela: string, panaLa: string): string {
  const i = ruta.indexOf(dela);
  assert.notEqual(i, -1, `n-am gasit ramura ${dela}`);
  const j = ruta.indexOf(panaLa, i + dela.length);
  assert.notEqual(j, -1, `n-am gasit sfarsitul ramurii ${dela}`);
  return ruta.slice(i, j);
}

const REINNOIRE = 'if (event.type === "invoice.payment_succeeded")';
const ESEC = 'if (event.type === "invoice.payment_failed")';

/** Un magazin cu abonament la zi, si evenimentul reinnoirii lui. */
async function magazinCuAbonament() {
  const baza = bazaAbonamente();
  await contNou(baza, "ana");
  const meta = { user_id: "ana", plan: "basic", interval: "monthly", magazin_nou: "1" };
  await laAbonamentNou(client(baza), { metadata: meta, customerId: "cus_1", subscriptionId: "sub_1", plan: "basic", interval: "monthly", expiraLa: "2026-12-01T00:00:00.000Z" });
  const magazin = await magazinNou(baza, "ana");
  const reinnoire = { metadata: meta, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "basic", interval: "monthly" as const, expiraLa: "2027-01-01T00:00:00.000Z" };
  return { baza, magazin, reinnoire };
}
const stripeTacut = async () => { throw new Error("Stripe nu raspunde"); };

test("⚠ scrierea planului la reinnoire isi citeste raspunsul si cere reluarea", async () => {
  const r = ramura(REINNOIRE, ESEC);
  assert.match(r, /const urmare = await laFacturaPlatita\(admin, citesteAbonamentStripe, \{/, "reinnoirea trece prin functia modulului");
  /*
   * ⚠ 500, NU `received: true`. Un 200 ii spune lui Stripe „am inregistrat" — si atunci nu mai
   * relivreaza, iar plata ramane incasata la ei si nescrisa la noi, pentru totdeauna.
   */
  assert.match(r, /if \(urmare\.fel === "eroare"\) \{[\s\S]{0,260}?status: 500/,
    "un esec trebuie sa ceara relivrarea, nu sa iasa cu 200");

  /* Si functia chiar spune „eroare” cand scrierea planului cade, iar planul ramane cel vechi. */
  const { baza, magazin, reinnoire } = await magazinCuAbonament();
  baza.cade("abonamente_magazin", "update", "scrierea planului a cazut");
  assert.deepEqual(await laFacturaPlatita(client(baza), stripeTacut, reinnoire), { fel: "eroare", mesaj: "scrierea planului a cazut" });
  assert.equal(abonamentul(baza, magazin)?.plan_expires_at, "2026-12-01T00:00:00.000Z");
});

test("⚠ si ridicarea suspendarii, la fel", async () => {
  const { baza, magazin, reinnoire } = await magazinCuAbonament();
  await baza.from("businesses").update({ suspended_until: "2026-11-01T00:00:00.000Z" }).eq("id", magazin);

  baza.cade("businesses", "update", "suspendarea nu s-a putut ridica");
  assert.deepEqual(await laFacturaPlatita(client(baza), stripeTacut, reinnoire), { fel: "eroare", mesaj: "suspendarea nu s-a putut ridica" },
    "ridicarea suspendarii trebuie sa-si prinda eroarea");

  /* Reluat de Stripe, evenimentul o ridica. */
  assert.deepEqual(await laFacturaPlatita(client(baza), stripeTacut, reinnoire), { fel: "scris", magazine: [magazin] });
  assert.equal(baza.randuri("businesses").find((b) => b.id === magazin)?.suspended_until, null);
});

test("⚠ si la plata initiala, unde profilul era pazit iar suspendarea nu", async () => {
  /*
   * Un om care tocmai a platit si ramane suspendat e chiar cazul in care tacerea costa cel mai
   * mult: el vede ca a platit, si magazinul lui e tot inchis.
   */
  const r = ramura('if (event.type === "checkout.session.completed")',
    'if (event.type === "customer.subscription.deleted")');
  assert.match(r, /const urmare = await laAbonamentNou\(admin, \{/);
  assert.match(r, /if \(urmare\.fel === "eroare"\) \{[\s\S]{0,260}?status: 500/);

  const { baza, magazin } = await magazinCuAbonament();
  await baza.from("businesses").update({ suspended_until: "2026-11-01T00:00:00.000Z" }).eq("id", magazin);
  const plata = { metadata: { user_id: "ana", plan: "basic", interval: "monthly", business_id: magazin }, customerId: "cus_1", subscriptionId: "sub_2", plan: "basic", interval: "monthly" as const, expiraLa: "2027-01-01T00:00:00.000Z" };
  baza.cade("businesses", "update", "suspendarea nu s-a putut ridica");
  assert.deepEqual(await laAbonamentNou(client(baza), plata), { fel: "eroare", mesaj: "suspendarea nu s-a putut ridica" });
});

test("⚠ niciun 500 nu se intoarce DUPA ce s-a programat factura fiscala", () => {
  /*
   * ⚠ AICI E CONDITIA CARE FACE RELUAREA SIGURA. Un 500 intors dupa `after(...)` ar lasa factura
   * programata SI ar cere relivrarea — adica exact drumul catre o a doua factura fiscala pentru
   * aceiasi bani. Idempotenta lui `emitSubscriptionInvoice` ar prinde-o, dar o paza care se
   * bizuie pe alta paza nu e o paza.
   */
  const r = ramura(REINNOIRE, ESEC);
  /*
   * ⚠ SE CAUTA CHEMAREA, NU CUVANTUL. `indexOf("after(")` nimerea intai propria mea NOTA de
   * deasupra, care scrie „prin `after()`" — deci proba masura distanta fata de un comentariu si
   * cadea pe cod bun. A patra oara in doua zile cand o ancora prinde altceva decat apara.
   */
  const iAfter = r.indexOf("after(() => emitSubscriptionInvoice(");
  assert.ok(iAfter > 0, "factura se emite deferat, prin after()");
  const dupaAfter = r.slice(iAfter);
  assert.doesNotMatch(dupaAfter, /status: 500/,
    "dupa programarea facturii nu se mai cere relivrarea");
});

test("⚠ plasa de reconciliere chiar NU repara asta, deci webhook-ul nu se poate bizui pe ea", () => {
  /*
   * Probele de mai sus apara o alegere: „500, ca sa reia Stripe". Alegerea are sens numai cat timp
   * nimic altceva nu prinde plata pierduta. Daca maine plasa ar invata sa prelungeasca planurile,
   * proba asta cade prima si intreaba din nou — asta e rostul ei.
   */
  const plasa = readFileSync("src/app/api/cron/reconcile-subscriptions/route.ts", "utf8");
  /* Din E3 regula „pe cine verifica” sta in `alegeDeVerificat`, deci se intreaba chemand-o, nu citind interogarea. */
  const magazine = [{ id: "m1", suspended_until: null }];
  const platitor = { business_id: "m1", plan: "basic", stripe_customer_id: "cus_1" };
  assert.equal(alegeDeVerificat([platitor], magazine).length, 1, "martor: un abonament la zi intra la verificare");
  assert.deepEqual(alegeDeVerificat([{ ...platitor, payment_failed_at: "2026-11-01T00:00:00.000Z" }], magazine), [],
    "plasa inca ocoleste abonamentele cu semnul aprins");
  assert.match(plasa, /const deVerificat = alegeDeVerificat\(abonamente, bizRows\);/);
  assert.doesNotMatch(plasa, /plan_expires_at:/,
    "plasa inca nu prelungeste niciun plan");
});
