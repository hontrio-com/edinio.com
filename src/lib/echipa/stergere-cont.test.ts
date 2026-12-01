import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { client } from "@/lib/abonament/baza-de-proba";
import { bazaEchipei, scenaEchipei } from "./baza-de-proba";
import { ceOpresteStergereaContului, echipeleMagazinelorContului } from "./stergere-cont";

/*
 * STERGEREA UNUI CONT CARE ARE MAGAZINE SI ECHIPA (docs/magazine-si-roluri/PLAN.md, tabelul de riscuri; etapa E8).
 *
 * Regula: un cont nu se sterge cat timp vreun magazin al lui are oameni in echipa. Proprietarul hotaraste intai ce
 * se intampla cu magazinul. Aici: regula, textele ei, citirea echipelor pe o baza in memorie si locul din
 * `deleteAccount` in care se verifica (inaintea oricarui lucru care nu se mai poate intoarce).
 *
 * ⚠ Ce face BAZA la stergerea unui cont (cascadele) se citeste din migratia rolurilor; proba de mai jos tine
 * legaturile acelea asa cum le-a gasit.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

test("regula: fara echipa nimic nu opreste stergerea; cu echipa, se spune in ce magazin si ce e de facut", () => {
  assert.equal(ceOpresteStergereaContului([]), null, "un cont fara niciun magazin (doar membru, sau nou)");
  assert.equal(ceOpresteStergereaContului([{ nume: "Casa Lumen", membri: 0 }, { nume: "Outlet", membri: 0 }]), null);

  const unul = ceOpresteStergereaContului([{ nume: "Casa Lumen", membri: 3 }, { nume: "Outlet", membri: 0 }]);
  assert.match(unul ?? "", /^Magazinul „Casa Lumen” are 3 oameni în echipă, care ar rămâne fără el\./);
  assert.match(unul ?? "", /mută proprietatea către unul dintre ei \(Setări, Proprietate\), scoate-i din echipă sau șterge magazinul\.$/);
  assert.doesNotMatch(unul ?? "", /Outlet/, "magazinul fara echipa nu e pomenit");
  assert.match(ceOpresteStergereaContului([{ nume: "Casa Lumen", membri: 1 }]) ?? "", /are 1 om în echipă/);
  assert.match(ceOpresteStergereaContului([{ nume: "Casa Lumen", membri: 25 }]) ?? "", /are 25 de oameni în echipă/);

  const doua = ceOpresteStergereaContului([{ nume: "A", membri: 1 }, { nume: "B", membri: 2 }, { nume: "C", membri: 4 }]);
  assert.match(doua ?? "", /^Magazinele „A”, „B” și „C” au oameni în echipă, care ar rămâne fără ele\./);
  /* Fara liniuta lunga in textele aratate omului. */
  assert.doesNotMatch(`${unul}${doua}`, new RegExp(String.fromCharCode(0x2014)));
});

test("echipele magazinelor contului: se numara oamenii fiecarui magazin, activi si suspendati", async () => {
  const s = await scenaEchipei();
  const db = client(s.baza) as never;
  /* Proprietarul din scena are un magazin cu sase oameni (cate unul pe rol de sistem si unul pe un rol propriu). */
  const ale = await echipeleMagazinelorContului(db, s.proprietar);
  assert.equal(ale?.length, 1);
  assert.equal(ale?.[0].nume, "Casa Probei", "numele magazinului, nu al firmei");
  assert.equal(ale?.[0].membri, 6);
  assert.match(ceOpresteStergereaContului(ale ?? []) ?? "", /^Magazinul „Casa Probei” are 6 oameni în echipă/);

  /* Un om din echipa, fara magazin al lui: nimic nu-i opreste stergerea contului. */
  const membru = await echipeleMagazinelorContului(db, s.om.manager);
  assert.deepEqual(membru, []);
  assert.equal(ceOpresteStergereaContului(membru ?? []), null);

  /* Un suspendat se numara si el: poate fi reactivat oricand, deci magazinul inca are echipa. */
  s.baza.schimba("membri_magazin", (r) => r.business_id === s.magazin, { stare: "suspendat" });
  assert.equal((await echipeleMagazinelorContului(db, s.proprietar))?.[0].membri, 6);

  /* Fara niciun om in echipa: zero, si stergerea e libera. */
  s.baza.sterge("membri_magazin", (r) => r.business_id === s.magazin);
  const gol = await echipeleMagazinelorContului(db, s.proprietar);
  assert.equal(gol?.[0].membri, 0);
  assert.equal(ceOpresteStergereaContului(gol ?? []), null);
});

test("⚠ „nu stiu” opreste stergerea: o citire cazuta nu se ia drept „n-are echipa”", async () => {
  for (const tabel of ["businesses", "membri_magazin"]) {
    const s = await scenaEchipei();
    s.baza.cade(tabel, "select");
    assert.equal(await echipeleMagazinelorContului(client(s.baza) as never, s.proprietar), null, `${tabel} n-a raspuns`);
    /* Dupa ce baza isi revine, raspunsul e iar cel adevarat. */
    assert.equal((await echipeleMagazinelorContului(client(s.baza) as never, s.proprietar))?.[0].membri, 6);
  }
  /* Baza de proba goala raspunde curat: niciun magazin. */
  assert.deepEqual(await echipeleMagazinelorContului(client(bazaEchipei()) as never, "11111111-1111-4111-8111-000000000099"), []);
});

test("⚠⚠ `deleteAccount` verifica echipele INAINTEA anularii abonamentelor si a stergerii", () => {
  const cod = sursa("src/lib/actions/auth.actions.ts");
  const inceput = cod.indexOf("export async function deleteAccount(");
  const corp = cod.slice(inceput, cod.indexOf("\nexport async function ", inceput + 10));
  const iParola = corp.indexOf("signInWithPassword");
  const iEchipe = corp.indexOf("await echipeleMagazinelorContului(admin0, user.id)");
  const iAbonamente = corp.indexOf("clientiiStripeAiContului(admin0, user.id)");
  const iStergere = corp.indexOf("admin.auth.admin.deleteUser(user.id)");
  assert.ok(iParola > 0 && iEchipe > iParola, "dupa ce omul si-a dovedit parola (altfel textul ar spune unui strain ce magazine are contul)");
  assert.ok(iAbonamente > iEchipe && iStergere > iAbonamente, "inaintea a tot ce nu se mai poate intoarce");
  assert.match(corp, /if \(echipe === null\) return \{ error: "Nu am putut verifica echipele magazinelor tale, deci contul nu a fost șters\./);
  assert.match(corp, /const opresteEchipa = ceOpresteStergereaContului\(echipe\);\s*if \(opresteEchipa\) return \{ error: opresteEchipa \};/);
});

test("⚠⚠ `deleteAccount`: „nu stiu ce abonamente are omul” opreste stergerea, inainte de orice anulare", () => {
  const cod = sursa("src/lib/actions/auth.actions.ts");
  const inceput = cod.indexOf("export async function deleteAccount(");
  const corp = cod.slice(inceput, cod.indexOf("\nexport async function ", inceput + 10));
  const iLista = corp.indexOf("clientiiStripeAiContului(admin0, user.id)");
  const iOprire = corp.indexOf("if (clientiNecititi) {");
  /* Anularile se fac cu regula comuna a stergerilor (`lib/abonament/plati-stripe`), nu cu o bucla proprie. */
  const iAnulare = corp.indexOf("await anuleazaAbonamenteleClientilor(plati, clientiStripe)");
  assert.ok(iLista > 0 && iOprire > iLista && iAnulare > iOprire, "lista, apoi oprirea, apoi abia anularile");
  /* Pana la 01.12.2026 o lista care putea fi incompleta doar se scria in jurnal, iar stergerea mergea mai departe. */
  assert.match(corp.slice(iOprire, iAnulare),
    /return \{ error: "Nu am putut verifica abonamentele tale, deci contul nu a fost șters\. Încearcă din nou peste câteva minute\." \};/);
  assert.doesNotMatch(corp, /if \(clientiNecititi\) console\.error/, "s-a intors la „scrie in jurnal si mergi mai departe”");
});

test("ce face baza la stergerea unui cont: locurile lui din echipe pleaca, urmele raman cu numele alaturi", () => {
  const migratie = sursa("migrations/2027-02-17-roluri-in-baza.sql");
  /* Locul din echipa pleaca odata cu contul, ca si echipa odata cu magazinul. */
  assert.match(migratie, /business_id uuid not null references public\.businesses\(id\) on delete cascade,\s*user_id uuid not null references auth\.users\(id\) on delete cascade,/);
  /* Cine a invitat si cine a acceptat raman goale, invitatia ramane. */
  assert.match(migratie, /invitat_de uuid references auth\.users\(id\) on delete set null,/);
  assert.match(migratie, /acceptata_de uuid references auth\.users\(id\) on delete set null,/);
  /* Jurnalul nu are cheie straina pe om si ii tine numele: randurile raman de citit dupa ce contul dispare. */
  const jurnal = migratie.slice(migratie.indexOf("create table if not exists public.jurnal_magazin"));
  assert.match(jurnal.slice(0, jurnal.indexOf(");")), /\n {2}user_id uuid,\n {2}nume_om text not null default '',/);
});
