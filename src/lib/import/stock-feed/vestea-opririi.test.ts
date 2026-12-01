import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { bazaAbonamente, client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import { destinatarulVestii } from "./sources";

/*
 * VESTEA „UN FEED DE STOC A FOST OPRIT” MERGE LA PROPRIETARUL DE ACUM AL MAGAZINULUI (01.12.2026).
 *
 * Sursa de stoc tine minte cine a configurat-o (`user_id`), iar notificarea se scria pe numele lui. Doua lucruri s-au
 * schimbat odata cu lucrarea „magazine si roluri”:
 *   - magazinul isi poate schimba proprietarul, iar sursa o poate configura un membru al echipei: cel care a
 *     configurat-o nu mai e neaparat cel care raspunde de magazin;
 *   - sursa e a MAGAZINULUI si ramane dupa ce autorul isi sterge contul (migratia
 *     `2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql`): coloana autorului poate fi goala, iar
 *     `notifications.user_id` e obligatoriu, deci scrisa cu autorul notificarea ar fi cazut.
 *
 * Regula se probeaza chemand-o, pe baza din memorie; locul in care e folosita (`markRun`, care scrie si in jurnalul de
 * erori cu clientul de serviciu) se citeste.
 */

test("proprietarul de acum al magazinului, oricine ar fi configurat sursa", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await contNou(baza, "bob");
  const magazin = await magazinNou(baza, "ana");

  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: "ana" }), "ana", "a configurat-o proprietarul");
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: "membrul-care-a-configurat" }), "ana", "a configurat-o un membru al echipei");
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: null }), "ana", "autorul si-a sters contul: sursa a ramas, fara autor");

  /* Mutarea proprietatii: sursa ramane cu autorul ei, vestea il urmeaza pe proprietarul nou. */
  baza.schimba("businesses", (r) => r.id === magazin, { user_id: "bob" });
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: "ana" }), "bob");
});

test("magazinul nu se poate citi: autorul sursei, ca pana acum; fara autor, nimeni", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await contNou(baza, "bob");
  const magazin = await magazinNou(baza, "bob");

  baza.cade("businesses", "select");
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: "ana" }), "ana", "„nu stiu” nu pierde vestea");
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: "ana" }), "bob", "dupa ce baza isi revine, proprietarul");

  baza.cade("businesses", "select");
  assert.equal(await destinatarulVestii(db, { business_id: magazin, user_id: null }), null, "nici magazin citit, nici autor");
  assert.equal(await destinatarulVestii(db, { business_id: "00000000-0000-4000-8000-999999999999", user_id: "ana" }), "ana", "magazinul nu mai exista");
  assert.equal(await destinatarulVestii(db, { business_id: "00000000-0000-4000-8000-999999999999", user_id: null }), null);
});

const sursa = readFileSync("src/lib/import/stock-feed/sources.ts", "utf8").replace(/\r\n/g, "\n");
const marcheaza = sursa.slice(sursa.indexOf("export async function markRun("));

test("⚠ `markRun` scrie notificarea destinatarului, nu autorului sursei, si nu o scrie fara destinatar", () => {
  assert.match(marcheaza, /const destinatar = await destinatarulVestii\(client, source\);/);
  assert.match(marcheaza, /const \{ error: eroareNotificare \} = destinatar\s*\? await client\.from\("notifications"\)\.insert\(\{\s*user_id: destinatar,\s*business_id: source\.business_id,/);
  assert.doesNotMatch(marcheaza, /user_id: source\.user_id/, "nimic nu se mai scrie pe numele autorului sursei");
  /* Fara destinatar nu se incearca o scriere care ar cadea pe coloana obligatorie: se spune in jurnal de ce. */
  assert.match(marcheaza, /: \{ error: \{ message: "nu se stie cui i se scrie: [^"]+" \} \};/);
  assert.match(marcheaza, /action: "stockFeed\.notificareEsuata"/);
  /* Jurnalul de erori primeste autorul numai daca exista (`userId` nu primeste `null`). */
  assert.match(marcheaza, /userId: source\.user_id \?\? undefined,/);
});

test("tipul sursei spune ca autorul poate lipsi (altfel TypeScript ar lasa codul sa-l creada mereu prezent)", () => {
  assert.match(sursa, /export interface StockFeedSource \{\s*id: string;\s*business_id: string;\s*\/\*\*[\s\S]*?\*\/\s*user_id: string \| null;/);
  const executor = readFileSync("src/lib/import/committer.ts", "utf8").replace(/\r\n/g, "\n");
  assert.match(executor, /interface JobRow \{\s*id: string;\s*business_id: string;\s*\/\*\*[^\n]*\*\/\s*user_id: string \| null;/);
});
