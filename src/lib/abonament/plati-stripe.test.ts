import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { PlatiMagazin } from "@/lib/magazin/stergere";
import { ABONAMENT_INCHEIAT, anuleazaAbonamenteleClientilor } from "./plati-stripe";

/*
 * CAND DISPARE UN CONT, NICIUN ABONAMENT AL LUI NU RAMANE IN VIATA (01.12.2026).
 *
 * Gasit la verificarea de dupa lansarea lucrarii „magazine si roluri”, citind tot ce sterge lucruri pentru care
 * cineva plateste:
 *   - `deleteAccount` (omul isi sterge contul) anula numai abonamentele cu starea „active” si inghitea esecul fiecarei
 *     anulari. Un abonament cu plata restanta (in productie erau patru in ziua aceea) ramanea in viata: Stripe il mai
 *     reincearca saptamani, iar omul era taxat pentru un cont sters, fara cont din care sa opreasca plata;
 *   - stergerea din panoul de Admin nu anula nimic si nu se uita la echipele magazinelor.
 * Stergerea unui MAGAZIN (etapa E8) le facea bine pe amandoua. Regula ei e acum una singura, pentru toate trei.
 *
 * Regula se probeaza chemand-o, cu un serviciu de plati fals; cele trei locuri care o folosesc (actiuni si rute care
 * cer sesiune, parola ori drept de administrator) se citesc.
 */

/** Un serviciu de plati fals: abonamentele in viata ale fiecarui client, si ce s-a anulat. */
function platiFalse(aleClientilor: Record<string, string[]>, cade: { laIntrebare?: string; laAnulare?: string } = {}) {
  const anulate: string[] = [];
  const intrebati: string[] = [];
  const plati: PlatiMagazin = {
    async activeAleClientului(client) {
      intrebati.push(client);
      if (client === cade.laIntrebare) throw new Error("Stripe nu raspunde");
      return aleClientilor[client] ?? [];
    },
    async anuleaza(abonament) {
      if (abonament === cade.laAnulare) throw new Error("Stripe nu raspunde");
      anulate.push(abonament);
    },
  };
  return { plati, anulate, intrebati };
}

test("toate abonamentele tuturor clientilor contului se anuleaza; fiecare client e intrebat o singura data", async () => {
  const { plati, anulate, intrebati } = platiFalse({ cus_a: ["sub_1", "sub_2"], cus_b: ["sub_3"], cus_c: [] });
  assert.deepEqual(await anuleazaAbonamenteleClientilor(plati, ["cus_a", "cus_b", "cus_c", "cus_a"]), { anulate: 3, esec: false });
  assert.deepEqual(anulate, ["sub_1", "sub_2", "sub_3"]);
  assert.deepEqual(intrebati, ["cus_a", "cus_b", "cus_c"]);

  assert.deepEqual(await anuleazaAbonamenteleClientilor(platiFalse({}).plati, []), { anulate: 0, esec: false }, "un cont fara niciun client de plata");
});

test("⚠⚠ la primul esec se opreste si il spune: nimic nu se mai sterge dupa", async () => {
  /* Stripe nu raspunde la intrebarea „ce abonamente are clientul”: nu se stie ce a ramas viu. */
  const laIntrebare = platiFalse({ cus_a: ["sub_1"], cus_b: ["sub_2"] }, { laIntrebare: "cus_b" });
  assert.deepEqual(await anuleazaAbonamenteleClientilor(laIntrebare.plati, ["cus_a", "cus_b"]), { anulate: 1, esec: true });
  assert.deepEqual(laIntrebare.anulate, ["sub_1"]);

  /* O anulare cade: restul nu se mai incearca, iar cate s-au anulat pana atunci se spune (mesajul catre om depinde de asta). */
  const laAnulare = platiFalse({ cus_a: ["sub_1", "sub_2", "sub_3"], cus_b: ["sub_4"] }, { laAnulare: "sub_2" });
  assert.deepEqual(await anuleazaAbonamenteleClientilor(laAnulare.plati, ["cus_a", "cus_b"]), { anulate: 1, esec: true });
  assert.deepEqual(laAnulare.anulate, ["sub_1"]);
  assert.deepEqual(laAnulare.intrebati, ["cus_a"], "al doilea client nici nu mai e intrebat");

  const laPrima = platiFalse({ cus_a: ["sub_1"] }, { laAnulare: "sub_1" });
  assert.deepEqual(await anuleazaAbonamenteleClientilor(laPrima.plati, ["cus_a"]), { anulate: 0, esec: true });
});

const sursa = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n");

test("⚠ serviciul de plati anuleaza tot ce nu e incheiat, nu doar ce e „active”", () => {
  /* Un abonament cu plata restanta (`past_due`), in proba ori neplatit inca poate taxa omul: numai cele doua stari de mai jos nu. */
  assert.deepEqual([...ABONAMENT_INCHEIAT].sort(), ["canceled", "incomplete_expired"]);
  const cod = sursa("src/lib/abonament/plati-stripe.ts");
  assert.match(cod, /stripe\.subscriptions\.list\(\{ customer: clientId, status: "all", limit: 100 \}\)/);
  assert.match(cod, /lista\.data\.filter\(\(a\) => !ABONAMENT_INCHEIAT\.has\(a\.status\)\)\.map\(\(a\) => a\.id\)/);
  assert.doesNotMatch(cod, /status: "active"/);
  /* Un abonament care nu mai exista la Stripe nu e un esec; orice alta eroare este. */
  assert.match(cod, /if \(\(e as \{ code\?: string \} \| null\)\?\.code === "resource_missing"\) return;\s*throw e;/);
});

test("⚠⚠ `deleteAccount`: anuleaza cu regula comuna si NU sterge contul dupa un esec", () => {
  const cod = sursa("src/lib/actions/auth.actions.ts");
  const inceput = cod.indexOf("export async function deleteAccount(");
  const corp = cod.slice(inceput, cod.indexOf("\nexport async function ", inceput + 10));

  const iLista = corp.indexOf("clientiiStripeAiContului(admin0, user.id)");
  const iAnulare = corp.indexOf("await anuleazaAbonamenteleClientilor(plati, clientiStripe)");
  const iOprire = corp.indexOf("if (anulare.esec) {");
  const iStergere = corp.indexOf("admin.auth.admin.deleteUser(user.id)");
  assert.ok(iLista > 0 && iAnulare > iLista && iOprire > iAnulare && iStergere > iOprire, "lista, anularea, oprirea la esec, abia apoi stergerea");

  /* Fara cheie de plati nu se poate nici intreba, nici anula: tot esec, nu „n-are ce anula”. */
  assert.match(corp, /const plati = platileStripe\(\);\s*const anulare = plati \? await anuleazaAbonamenteleClientilor\(plati, clientiStripe\) : \{ anulate: 0, esec: true \};/);
  /* Intre oprire si stergere e un `return` cu mesajul potrivit si o urma pe care o vede suportul. */
  const oprire = corp.slice(iOprire, iStergere);
  assert.match(oprire, /action: "deleteAccount\.abonamentNeanulat",[\s\S]*?severity: "critical",/);
  assert.match(oprire, /return \{\s*error: anulare\.anulate > 0\s*\? "O parte din abonamente au fost anulate, dar nu toate, deci contul NU a fost șters\. [^"]+"\s*: "Abonamentul nu a putut fi anulat, deci contul nu a fost șters\. [^"]+",\s*\};/);

  /* Ce era inainte nu se intoarce: numai cele „active”, cu esecul inghitit. */
  assert.doesNotMatch(corp, /status: "active"/);
  assert.doesNotMatch(corp, /subscriptions\.cancel\([^)]*\)\.catch\(\(\) => \{\}\)/);
  assert.doesNotMatch(corp, /stripe\.subscriptions\./, "deleteAccount nu mai vorbeste singur cu Stripe");
});

test("⚠⚠ stergerea din panoul de Admin trece prin aceleasi doua porti: echipele, apoi abonamentele", () => {
  const cod = sursa("src/app/api/admin/users/[id]/delete/route.ts");
  const iEchipe = cod.indexOf("await echipeleMagazinelorContului(adminClient, id)");
  const iClienti = cod.indexOf("await clientiiStripeAiContului(adminClient, id)");
  const iAnulare = cod.indexOf("await anuleazaAbonamenteleClientilor(plati, clienti)");
  const iStergere = cod.indexOf("adminClient.auth.admin.deleteUser(id)");
  assert.ok(iEchipe > 0 && iClienti > iEchipe && iAnulare > iClienti && iStergere > iAnulare, "echipele, clientii de plata, anularea, abia apoi stergerea");

  /* Fiecare „nu stiu” si fiecare refuz iese INAINTEA stergerii. */
  const inainteaStergerii = cod.slice(0, iStergere);
  assert.match(inainteaStergerii, /if \(echipe === null\) \{\s*return NextResponse\.json\(/);
  assert.match(inainteaStergerii, /if \(cuEchipa\.length > 0\) \{\s*return NextResponse\.json\(/);
  assert.match(inainteaStergerii, /if \(necitit\) \{\s*return NextResponse\.json\(/);
  assert.match(inainteaStergerii, /if \(anulare\.esec\) \{[\s\S]*?return NextResponse\.json\(/);
  assert.match(inainteaStergerii, /const anulare = plati \? await anuleazaAbonamenteleClientilor\(plati, clienti\) : \{ anulate: 0, esec: true \};/);
  /* Administratorul nu se poate sterge pe el insusi: a ramas. */
  assert.match(inainteaStergerii, /if \(admin\.id === id\) return NextResponse\.json\(/);
});

test("stergerea unui magazin foloseste acelasi serviciu de plati (nu o copie a lui)", () => {
  const cod = sursa("src/lib/actions/proprietate.actions.ts");
  assert.match(cod, /import \{ platileStripe \} from "@\/lib\/abonament\/plati-stripe";/);
  assert.match(cod, /\{ admin: createAdminClient\(\), plati: platileStripe\(\), scoateDomeniul: removeDomainFromVercel \},/);
  assert.doesNotMatch(cod, /stripe\.subscriptions\./);
});
