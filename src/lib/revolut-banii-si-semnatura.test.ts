import { strict as assert } from "node:assert";
import { test, describe } from "node:test";
import { readFileSync } from "node:fs";
import { verifyWebhookSignature } from "./revolut";
import { createHmac } from "node:crypto";
import { PAYMENT_PROCESSOR_TYPES, type PaymentProcessorType } from "@/lib/payment-methods";

/*
 * ═══════════════════════════════════════════════════════════════════════════
 * REVOLUT: BANII CARE SE INTORC SI SEMNATURA CARE TACEA      (17.09.2026)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠ EXPUNEREA MASURATA: un magazin configurat (acum `enabled: false`, dar cu `secret_key`,
 * `webhook_id` SI `signing_secret`, deci un webhook chiar a fost inregistrat la ei) si O SINGURA
 * comanda reala, `ORD-MSKFBSOC-730`, 24,13 lei, din 08.08.2026, ramasa `cancelled/unpaid`.
 *
 * ⚠ Verificat anume: NIMIC din calea Revolut nu anuleaza comenzi. Anularea aceea a fost a omului.
 *
 * ⚠⚠ SI REVOLUT ARE DOAR TREI EVENIMENTE DE WEBHOOK. Documentatia lor Merchant API, citita din chiar
 * pachetul paginii (site-ul e un SPA care intoarce doar navigatia unui client obisnuit):
 * `ORDER_AUTHORISED`, `ORDER_CANCELLED`, `ORDER_COMPLETED`. **Niciunul despre rambursari.**
 *
 * Deci o rambursare NU poate fi impinsa catre noi niciodata. Singurul mod de a afla e `refunded_amount`
 * de pe comanda lor, camp care lipsea cu totul din tipul nostru.
 */

const viu = (cale: string) =>
  readFileSync(cale, "utf8").replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

describe("Semnatura webhookului", () => {
  const SECRET = "wsk_secret-de-proba";
  const CORP = '{"event":"ORDER_COMPLETED","order_id":"abc"}';
  const TS = "1700000000000";
  const bun = "v1=" + createHmac("sha256", SECRET).update(`v1.${TS}.${CORP}`).digest("hex");

  test("✅ forma ceruta de ei: `v1.{timestamp}.{corp}`, HMAC-SHA256", () => {
    assert.equal(verifyWebhookSignature(SECRET, bun, TS, CORP), true);
  });

  test("⚠⚠ un corp SCHIMBAT nu mai trece", () => {
    assert.equal(verifyWebhookSignature(SECRET, bun, TS, CORP + " "), false);
  });

  test("⚠⚠ alt secret nu trece", () => {
    assert.equal(verifyWebhookSignature("wsk_altul", bun, TS, CORP), false);
  });

  test("⚠⚠ alt timestamp nu trece: el intra in ce se semneaza", () => {
    assert.equal(verifyWebhookSignature(SECRET, bun, "1700000000001", CORP), false);
  });

  test("⚠ lipsa oricareia dintre cele trei = refuz", () => {
    assert.equal(verifyWebhookSignature("", bun, TS, CORP), false);
    assert.equal(verifyWebhookSignature(SECRET, null, TS, CORP), false);
    assert.equal(verifyWebhookSignature(SECRET, bun, null, CORP), false);
  });

  test("⚠⚠ si un secret GOL nu poate fi folosit ca sa se falsifice", () => {
    /*
     * ═══ PROBA DE DEASUPRA NU APARA ASTA, SI AM AFLAT-O DE LA BANC ═══
     *
     * Ea cerea doar ca un secret gol sa nu valideze o semnatura facuta cu secretul ADEVARAT, ceea ce
     * e adevarat oricum: cheile difera. Mutantul care scotea `!signingSecret` din garda a TRECUT.
     *
     * Ce trebuie aparat e altceva: `createHmac("sha256", "")` nu se plange, scoate un HMAC perfect
     * valid pe o cheie pe care o stie toata lumea. Fara garda, oricine ar semna cu cheia goala si ar
     * fi crezut. Aceeasi lectie ca la jetonul Netopia, vezi `probele-semneaza-cu-cheia-goala`.
     */
    const forjat = "v1=" + createHmac("sha256", "").update(`v1.${TS}.${CORP}`).digest("hex");
    assert.equal(verifyWebhookSignature("", forjat, TS, CORP), false, "cheia goala valideaza");
    assert.equal(verifyWebhookSignature(undefined, forjat, TS, CORP), false);
    assert.equal(verifyWebhookSignature(null, forjat, TS, CORP), false);
  });

  test("⚠ mai multe semnaturi in acelasi antet: e de ajuns una buna", () => {
    /* Asa se face rotatia de secret la ei: o vreme trimit doua. */
    assert.equal(verifyWebhookSignature(SECRET, `v1=deadbeef ${bun}`, TS, CORP), true);
  });
});

describe("O semnatura invalida nu mai dispare in tacere", () => {
  const w = viu("src/app/api/revolut/webhook/route.ts");

  test("⚠⚠ se scrie in JURNAL, nu doar in consola", () => {
    /*
     * ═══ DE CE CONTEAZA, DESI RASPUNSUL RAMANE 200 ═══
     *
     * 200 e corect pentru o cerere falsificata: n-are rost s-o punem pe Revolut s-o repete. Dar are
     * un al doilea inteles, mult mai suparator: daca `signing_secret` se roteste la EI si nu si la
     * noi, FIECARE webhook legitim devine „invalid", e aruncat cu 200 (deci nerepetat), si integrarea
     * se opreste complet fara ca cineva sa afle.
     *
     * `console.error` nu ajunge nicaieri: jurnalele de rulare se rotesc si nimeni nu le citeste.
     */
    const ramura = /if \(!valid\) \{[\s\S]*?\n  \}/.exec(w)?.[0] ?? "";
    assert.ok(ramura, "ramura de semnatura invalida a disparut");
    assert.match(ramura, /await logError\(/, "semnatura invalida se pierde iar in consola");
    assert.match(ramura, /businessId,/, "nu se stie CARUI magazin i se intampla");
    assert.match(ramura, /severity: "warning"/, "o cerere falsificata izolata nu e o alarma critica");
  });

  test("⚠ si tot NU se actioneaza pe ea", () => {
    const ramura = /if \(!valid\) \{[\s\S]*?\n  \}/.exec(w)?.[0] ?? "";
    assert.ok(!/finalizeRevolutOrder|payment_status/.test(ramura), "se lucreaza pe un webhook neverificat");
  });

  test("⚠⚠ si verificarea vine INAINTEA oricarei atingeri a comenzii, SI chiar se face", () => {
    /*
     * ⚠ ORDINEA SINGURA NU E DE AJUNS. Prima forma cerea doar ca `verifyWebhookSignature` sa apara
     * inaintea lui `from("orders")`, iar mutantul `const valid = true || verifyWebhookSignature(...)`
     * a TRECUT: numele ramanea la locul lui, dar verificarea devenea moarta. Aceeasi lectie ca la
     * poarta de cron, unde proba masura POZITIA si nu SENSUL.
     */
    assert.match(
      w,
      /const valid = verifyWebhookSignature\(/,
      "verificarea semnaturii a fost scurtcircuitata",
    );
    assert.ok(
      w.indexOf("verifyWebhookSignature") < w.indexOf('from("orders")'),
      "comanda se cauta inainte de a sti cine cheama",
    );
  });
});

describe("Banii care se intorc", () => {
  const c = viu("src/app/api/cron/revolut-reconcile/route.ts");
  const r = viu("src/lib/revolut.ts");

  test("⚠⚠ `refunded_amount` lipsea din tip; acum e acolo si se citeste", () => {
    assert.match(r, /refunded_amount\?: number;/, "campul a disparut din tip");
    assert.match(c, /rev\.data\.refunded_amount/, "rambursarile nu se mai vad");
  });

  test("⚠⚠ cronul intreaba despre comenzile PLATITE", () => {
    /* Singura cale: Revolut n-are niciun eveniment de webhook despre rambursari. */
    assert.match(c, /\.eq\("payment_status", "paid"\)/, "cronul nu pazeste rambursarile");
    assert.match(c, /baniiSAuIntors\(/, "cronul si-a facut propria regula");
  });

  test("⚠⚠ si NICIUN `return` timpuriu nu face trecerea noua cod MORT", () => {
    /* A PATRA OARA aceeasi capcana intr-o zi. */
    const corp = c.slice(c.indexOf("export async function GET"));
    const pana = corp.slice(0, corp.indexOf('eq("payment_status", "paid")'));
    for (const i of pana.match(/return NextResponse\.json\([^;]*\);/g) ?? []) {
      assert.match(i, /status: (401|503)/, `iesire care ar face paza rambursarilor cod mort: ${i}`);
    }
  });

  test("⚠ magazinele se string din AMANDOUA listele", () => {
    assert.match(c, /\[\.\.\.neplatite, \.\.\.\(platite \?\? \[\]\)\]\.map/,
      "magazinele cu doar comenzi platite raman nepazite");
  });

  test("⚠⚠ o interogare picata NU lamureste nimic", () => {
    const i = c.indexOf("paza rambursarii a esuat");
    assert.ok(i > 0, "paza rambursarii nu mai are catch propriu");
    const ramura = c.slice(c.lastIndexOf("} catch (e) {", i), c.indexOf("}", i) + 1);
    assert.ok(!/baniiSAuIntors/.test(ramura), "o pana de retea misca acum comanda");
  });
});

describe("Rambursarea pornita din panou", () => {
  const a = viu("src/lib/actions/revolut.actions.ts");
  const f = /export async function rambourseazaPrinRevolut[\s\S]*$/.exec(a)?.[0] ?? "";

  test("⚠⚠ unealta nu mai e SCRISA SI NECHEMATA", () => {
    assert.ok(f, "actiunea de rambursare a disparut");
    assert.match(f, /refundOrder\(/);
  });

  test("⚠⚠ trece prin REGISTRU si cere cele trei conditii", () => {
    assert.match(f, /cuRegistru\(/);
    assert.match(f, /furnizor: "revolut"/);
    assert.match(f, /if \(order\.payment_method !== "revolut"\) \{/);
    assert.match(f, /if \(order\.payment_status !== "paid"\) \{/);
    assert.match(f, /if \(!revolutOrderId\) \{/);
    assert.ok(f.indexOf("cuRegistru(") < f.indexOf("refundOrder("), "apelul a iesit de sub registru");
  });

  test("⚠⚠ statusul NU se scrie de aici", () => {
    assert.ok(!/aplica_tranzitia_comenzii/.test(f));
    assert.ok(!/payment_status: "refunded"/.test(f));
  });
});

// ─── Recensamantul care apara toti cei cinci ─────────────────────────────────

describe("Toti procesatorii, aceeasi regula si aceeasi purtare", () => {
  test("⚠⚠ fiecare cron de plati are o trecere care intreaba despre banii INCASATI", () => {
    /*
     * ═══ PLASA CARE INCHIDE TRECEREA INTREAGA ═══
     *
     * Aceeasi gaura a fost gasita la TOTI cinci: nimeni nu intreba vreodata daca banii au iesit la
     * loc. Randul asta cade daca un cron de plati o pierde, sau daca un procesator nou apare fara ea.
     *
     * ⚠ LISTA E `PAYMENT_PROCESSOR_TYPES`, NU UNA SCRISA AICI (05.12.2026). Scrisa de mana, proba
     * spunea „cade daca al saselea procesator apare fara ea” si n-a cazut cand a aparut al saptelea
     * (Viva): nimeni nu-l trecuse in lista. Acum un procesator fara rand in harta de mai jos pica
     * proba, iar randul lui se scrie cu ochii deschisi.
     *
     * ⚠ TREI FORME, DINTRE CARE DOAR DOUA SUNT PAZA:
     *  - `comenzi`: cronul citeste comenzile PLATITE prin procesatorul lui si intreaba de ele.
     *  - `plati`: procesatorii cu tabel propriu de plati (PayU, Viva, ING WebPay) trec prin TOATE platile
     *    incasate, nu doar prin cea care a platit comanda. E paza mai larga: vede si banii intorsi
     *    ai unei plati IN PLUS ori NELEGATE de comanda, pe care forma `comenzi` nu-i vede (masurat pe
     *    mediul de test PayU, comanda demo #1365). Cronul PayU a avut forma `comenzi` pana pe
     *    05.12.2026. Amanuntele formei (randul dupa `interogata_la`, iesirile) le cer probele de
     *    legatura ale fiecaruia; aici se cere doar ca trecerea sa existe si sa intrebe.
     *  - `vesti`: tbi. Cronul lui n-are nicio trecere despre banii intorsi: rambursarea se afla
     *    numai din vestile bancii (starile 4-6, la `refundLink`). E o exceptie DECLARATA, nu o
     *    paza. Daca tbi capata o trecere, randul se muta pe forma ei (proba o cere).
     *    La fel LibraPay (05.12.2026): nu are niciun API de intrebat (manualul are doar formularul si
     *    raspunsul semnat), deci cronul lui nu poate afla bani intorsi. Anularile se afla numai din
     *    notificarile LibraPay, iar pe comanda nu scriu nimic singure: comerciantul e anuntat.
     *    De aceea o plata LibraPay nelegata de comanda nu se mai judeca niciodata a doua oara
     *    (vezi `src/lib/librapay/stari.ts`).
     */
    type Paza =
      | { cron: string; forma: "comenzi" }
      | { cron: string; forma: "plati"; tabel: string; verifica: string }
      | { cron: string; forma: "vesti" };
    const PAZA: Record<PaymentProcessorType, Paza> = {
      stripe: { cron: "src/app/api/cron/stripe-reconcile/route.ts", forma: "comenzi" },
      ipay: { cron: "src/app/api/cron/ipay-reconcile/route.ts", forma: "comenzi" },
      klarna: { cron: "src/app/api/cron/klarna-reconcile/route.ts", forma: "comenzi" },
      revolut: { cron: "src/app/api/cron/revolut-reconcile/route.ts", forma: "comenzi" },
      netopia: { cron: "src/app/api/cron/netopia-reconciliere/route.ts", forma: "comenzi" },
      payu: { cron: "src/app/api/cron/payu-reconciliere/route.ts", forma: "plati", tabel: "payu_plati", verifica: "verificaRambursarilePayu" },
      viva: { cron: "src/app/api/cron/viva-reconciliere/route.ts", forma: "plati", tabel: "viva_plati", verifica: "verificaRambursarileViva" },
      tbi: { cron: "src/app/api/cron/tbi-reconciliere/route.ts", forma: "vesti" },
      librapay: { cron: "src/app/api/cron/librapay-reconciliere/route.ts", forma: "vesti" },
      /* ING WebPay (06.12.2026): banca nu trimite nicio veste, deci trecerea asta e SINGURUL drum pe care se afla
         banii intorsi din consola ING. */
      ingwebpay: { cron: "src/lib/ingwebpay/reconciliere.ts", forma: "plati", tabel: "ingwebpay_plati", verifica: "verificaBaniiIntorsiIngwebpay" },
      /* UniCredit eGenius (07.12.2026): notificarile bancii doar grabesc o intrebare; banii intorsi din portalul ei se
         afla tot intreband, iar trecerea asta e paza lor (si pentru platile in plus ori nelegate de comanda). */
      egenius: { cron: "src/lib/egenius/reconciliere.ts", forma: "plati", tabel: "egenius_plati", verifica: "intreabaSiAplicaEgenius" },
      /* BCR GP webpay (07.12.2026): GP webpay nu trimite nicio veste serverului; banii intorsi din portalul lui se afla
         numai intreband serviciul web, iar trecerea asta e paza lor (si pentru platile in plus ori nelegate de comanda).
         Un magazin fara serviciu web n-are paza: fisa o spune, iar caseta platii il trimite in portal. */
      gpwebpay: { cron: "src/lib/gpwebpay/reconciliere.ts", forma: "plati", tabel: "gpwebpay_plati", verifica: "intreabaSiAplicaGp" },
    };
    assert.deepEqual(Object.keys(PAZA).sort(), [...PAYMENT_PROCESSOR_TYPES].sort(),
      "un procesator de plati n-are paza banilor intorsi declarata aici");

    for (const [tip, p] of Object.entries(PAZA)) {
      const s = viu(p.cron);
      if (p.forma === "comenzi") {
        assert.match(s, /\.eq\("payment_status", "paid"\)/, `${p.cron} nu pazeste rambursarile`);
        continue;
      }
      if (p.forma === "vesti") {
        assert.ok(!/baniiSAuIntors|verificaRambursari/.test(s),
          `${tip}: cronul are acum o trecere despre banii intorsi; muta-i randul pe forma ei`);
        continue;
      }
      /* Trecerea: platile INCASATE citite din tabelul lor (toate coloanele, fara legatura cu comanda), apoi intrebate. */
      const inceput = s.indexOf(`.from("${p.tabel}")\n    .select("*")\n    .eq("stare", "platita")`);
      assert.ok(inceput > 0, `${p.cron} nu mai trece prin platile incasate din ${p.tabel}`);
      const intreaba = s.indexOf(`await ${p.verifica}(admin, cfg, p, `, inceput);
      assert.ok(intreaba > inceput, `${p.cron} citeste platile incasate, dar nu le mai intreaba de rambursari`);
      /* Si nimic dintre citire si intrebare nu inchide ruta (altfel trecerea ar fi cod mort). */
      assert.ok(!/\n {2}return /.test(s.slice(inceput, intreaba)), `${p.cron}: un return al rutei sta intre citirea platilor incasate si intrebare`);
    }
  });

  test("⚠⚠ si niciunul nu si-a facut propria regula despre ce inseamna «banii s-au intors»", () => {
    for (const f of [
      "src/app/api/cron/stripe-reconcile/route.ts",
      "src/app/api/cron/ipay-reconcile/route.ts",
      "src/app/api/cron/klarna-reconcile/route.ts",
      "src/app/api/cron/revolut-reconcile/route.ts",
      "src/app/api/stripe/connect/webhook/route.ts",
      /* PayU si Viva: regula se cheama din modulul comun al vestilor si al cronului. */
      "src/lib/payu/server.ts",
      "src/lib/viva/server.ts",
      /* ING WebPay: regula se cheama din modulul comun al intoarcerii, al cronului si al panoului. */
      "src/lib/ingwebpay/server.ts",
      /* UniCredit eGenius: la fel, din modulul comun al intoarcerii, al notificarii, al cronului si al panoului. */
      "src/lib/egenius/server.ts",
      /* BCR GP webpay: la fel, din modulul comun al intoarcerii, al cronului si al panoului. */
      "src/lib/gpwebpay/server.ts",
    ]) {
      assert.match(viu(f), /from "@\/lib\/plati\/banii-s-au-intors"/, `${f} nu foloseste regula comuna`);
    }
  });

  test("⚠⚠ si niciun buton de rambursare nu e legat de selectorul de status", () => {
    /*
     * In panou „rambursat" e o eticheta pusa dupa o rambursare facuta de mana. Legata de ea, apasarea
     * obisnuita ar trimite banii a doua oara, la fiecare comanda deja rambursata manual.
     */
    const o = viu("src/lib/actions/order.actions.ts");
    for (const n of [
      "rambourseazaPrinNetopia", "rambourseazaPrinIpay",
      "rambourseazaPrinKlarna", "rambourseazaPrinRevolut", "rambourseazaPrinPayu", "rambourseazaPrinViva", "rambourseazaPrinEgenius",
      "rambourseazaPrinGpwebpay",
    ]) {
      assert.ok(!o.includes(n), `schimbarea de status cheama ${n}`);
    }
  });
});
