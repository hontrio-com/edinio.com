import test from "node:test";
import assert from "node:assert/strict";

import { client, magazinNou, membruNou } from "@/lib/abonament/baza-de-proba";
import { scenaEchipei, type Scena } from "@/lib/echipa/baza-de-proba";
import {
  scrieFaptaDinModul, scrieIntrareaSuportului, scrieRandulPortii, uitaCeTineaMinteJurnalul, type Cerere,
} from "./jurnal";
import type { FaptaDeJurnal } from "./magazin";

/*
 * REGULILE JURNALULUI, PE O BAZA IN MEMORIE (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.7).
 *
 * Ce se scrie, ce nu si de cate ori:
 *  - randul PORTII: faptele membrilor mereu, ale proprietarului doar intr-un magazin cu echipa, ale suportului mereu;
 *    aceeasi fapta o data la 30 de secunde, iar integrarea la care s-a umblat face randuri separate;
 *  - randul cu DETALIU al unei actiuni ia locul randului general pentru aceeasi apasare;
 *  - intrarea suportului Edinio intr-un cont lasa un rand in fiecare magazin in care lucreaza contul.
 *
 * Scriitorii adevarati (`noteazaFaptaCuDetaliu` si rudele ei) sunt aceleasi functii, chemate cu clientul de serviciu si
 * cu ce se afla din cererea in curs.
 */

const OM: Cerere = { caSuport: false, adresaIp: "203.0.113.7" };
const SUPORT: Cerere = { caSuport: true, adresaIp: "198.51.100.9" };
const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const SECUNDA = 1000;

const db = (s: Scena) => client(s.baza) as never;
const randuri = (s: Scena) => s.baza.randuri("jurnal_magazin") as Array<Record<string, unknown> & { detalii: Record<string, unknown> }>;

async function scena(): Promise<Scena> {
  uitaCeTineaMinteJurnalul();
  return scenaEchipei();
}

const fapta = (s: Scena, contId: string, permisiune: string, peste: Partial<FaptaDeJurnal> = {}): FaptaDeJurnal => ({
  magazinId: s.magazin, contId, permisiune,
  rol: contId === s.proprietar ? null : { id: s.rol.manager, cheie: "manager", nume: "Manager" },
  ...peste,
});

test("randul portii: fapta unui membru se scrie cu omul, rolul, permisiunea si adresa cererii", async () => {
  const s = await scena();
  await scrieRandulPortii(db(s), fapta(s, s.om.manager, "comenzi.editeaza"), OM, T0);
  assert.equal(randuri(s).length, 1);
  const r = randuri(s)[0];
  assert.deepEqual(
    { magazin: r.business_id, om: r.user_id, nume: r.nume_om, actiune: r.actiune, suport: r.ca_suport, ip: r.adresa_ip, detalii: r.detalii },
    { magazin: s.magazin, om: s.om.manager, nume: "Om Manager", actiune: "comenzi.editeaza", suport: false, ip: "203.0.113.7", detalii: { rol: "manager" } },
  );
});

test("⚠ randul portii: fapta PROPRIETARULUI se scrie numai intr-un magazin cu echipa, ori cand o face suportul", async () => {
  const s = await scena();
  const vecin = s.baza.randuri("businesses").find((b) => b.id === s.altMagazin)?.user_id as string;

  /* Magazinul vecinului n-are pe nimeni in echipa: jurnalul lui nu creste cu fiecare apasare a proprietarului. */
  await scrieRandulPortii(db(s), { magazinId: s.altMagazin, contId: vecin, permisiune: "produse.editeaza", rol: null }, OM, T0);
  assert.equal(randuri(s).length, 0);
  /* Aceeasi fapta, facuta de suportul Edinio din contul lui: se scrie, marcata. */
  await scrieRandulPortii(db(s), { magazinId: s.altMagazin, contId: vecin, permisiune: "produse.editeaza", rol: null }, SUPORT, T0);
  assert.deepEqual(randuri(s).map((r) => [r.business_id, r.ca_suport, r.detalii.rol]), [[s.altMagazin, true, "proprietar"]]);
  /* Intr-un magazin cu echipa, fapta proprietarului se scrie ca a oricui. */
  await scrieRandulPortii(db(s), fapta(s, s.proprietar, "produse.editeaza"), OM, T0);
  assert.equal(randuri(s).length, 2);
  assert.deepEqual(randuri(s)[1].detalii, { rol: "proprietar" });
});

test("randul portii: aceeasi fapta a aceluiasi om se scrie o data la 30 de secunde", async () => {
  const s = await scena();
  const f = fapta(s, s.om.manager, "comenzi.editeaza");
  await scrieRandulPortii(db(s), f, OM, T0);
  await scrieRandulPortii(db(s), f, OM, T0 + 5 * SECUNDA);
  await scrieRandulPortii(db(s), f, OM, T0 + 29 * SECUNDA);
  assert.equal(randuri(s).length, 1, "un import pe bucati cheama poarta de zeci de ori");
  /* Alta permisiune, alt om, ori aceeasi fapta facuta de suport: randuri separate. */
  await scrieRandulPortii(db(s), fapta(s, s.om.manager, "comenzi.awb"), OM, T0 + 6 * SECUNDA);
  await scrieRandulPortii(db(s), fapta(s, s.om.administrator, "comenzi.editeaza"), OM, T0 + 6 * SECUNDA);
  await scrieRandulPortii(db(s), f, SUPORT, T0 + 6 * SECUNDA);
  assert.equal(randuri(s).length, 4);
  /* Dupa fereastra, se scrie din nou. */
  await scrieRandulPortii(db(s), f, OM, T0 + 31 * SECUNDA);
  assert.equal(randuri(s).length, 5);
});

test("⚠ integrarea la care s-a umblat ajunge in rand si desparte randurile intre ele", async () => {
  const s = await scena();
  const cu = (despre?: string) => fapta(s, s.om.administrator, "integrari.administreaza", {
    rol: { id: s.rol.administrator, cheie: "administrator", nume: "Administrator" }, ...(despre ? { despre } : null),
  });
  await scrieRandulPortii(db(s), cu("Netopia"), OM, T0);
  await scrieRandulPortii(db(s), cu("Netopia"), OM, T0 + 2 * SECUNDA);      // aceeasi integrare: tace
  await scrieRandulPortii(db(s), cu("fGO"), OM, T0 + 3 * SECUNDA);          // alta integrare: rand nou
  await scrieRandulPortii(db(s), cu(), OM, T0 + 4 * SECUNDA);               // fara nume: alt rand, fara detaliu
  assert.deepEqual(randuri(s).map((r) => [r.actiune, r.detalii]), [
    ["integrari.administreaza", { rol: "administrator", nume: "Netopia" }],
    ["integrari.administreaza", { rol: "administrator", nume: "fGO" }],
    ["integrari.administreaza", { rol: "administrator" }],
  ]);
});

test("⚠ fapta cu detaliu a unei actiuni: rolul se citeste din baza, iar randul general pentru aceeasi apasare tace", async () => {
  const s = await scena();
  const baza = { magazinId: s.magazin, permisiune: "produse.sterge" as const, actiune: "produse.produs_sters" as const };

  await scrieFaptaDinModul(db(s), OM, { ...baza, contId: s.om["responsabil-produse"], tintaTip: "produs", tintaId: "p1", detalii: { nume: "Inel" } }, T0);
  const r = randuri(s)[0];
  assert.deepEqual(
    { om: r.user_id, nume: r.nume_om, actiune: r.actiune, tip: r.tinta_tip, tinta: r.tinta_id, detalii: r.detalii, suport: r.ca_suport },
    { om: s.om["responsabil-produse"], nume: "Om Responsabil produse", actiune: "produse.produs_sters", tip: "produs", tinta: "p1", detalii: { nume: "Inel", rol: "responsabil-produse" }, suport: false },
  );

  /* Randul general al portii pentru aceeasi apasare (amanat pana dupa raspuns) gaseste fapta acoperita si nu se scrie, */
  const general = fapta(s, s.om["responsabil-produse"], "produse.sterge", { rol: { id: s.rol["responsabil-produse"], cheie: "responsabil-produse", nume: "Responsabil produse" } });
  await scrieRandulPortii(db(s), general, OM, T0 + SECUNDA);
  /* nici cand vine de la poarta unei integrari (o rambursare prin Netopia isi scrie randul ei cu suma). */
  await scrieRandulPortii(db(s), { ...general, despre: "Netopia" }, OM, T0 + SECUNDA);
  assert.equal(randuri(s).length, 1);
  /* Alta permisiune a aceluiasi om se scrie, iar dupa fereastra se scrie si cea acoperita. */
  await scrieRandulPortii(db(s), { ...general, permisiune: "produse.editeaza" }, OM, T0 + SECUNDA);
  await scrieRandulPortii(db(s), general, OM, T0 + 31 * SECUNDA);
  assert.deepEqual(randuri(s).map((x) => x.actiune), ["produse.produs_sters", "produse.editeaza", "produse.sterge"]);

  /* Un rol propriu al magazinului n-are cheie: in rand ramane numele lui. */
  await scrieFaptaDinModul(db(s), OM, { ...baza, contId: s.om.sef, actiune: "comenzi.exportate", permisiune: "comenzi.exporta", detalii: { ce: "41 de comenzi" } }, T0);
  assert.deepEqual(randuri(s)[3].detalii, { ce: "41 de comenzi", rol: "Șef de echipă" });
  /* Fapta cu detaliu se scrie de fiecare data, nu o data la jumatate de minut: doua exporturi sunt doua randuri. */
  await scrieFaptaDinModul(db(s), OM, { ...baza, contId: s.om.sef, actiune: "comenzi.exportate", permisiune: "comenzi.exporta", detalii: { ce: "3 comenzi" } }, T0 + SECUNDA);
  assert.equal(randuri(s).length, 5);
});

test("⚠ fapta cu detaliu a PROPRIETARULUI: aceeasi regula ca la randul portii", async () => {
  const s = await scena();
  const vecin = s.baza.randuri("businesses").find((b) => b.id === s.altMagazin)?.user_id as string;
  const laVecin = { magazinId: s.altMagazin, contId: vecin, actiune: "produse.pret_schimbat" as const, permisiune: "produse.editeaza" as const, detalii: { nume: "Inel", ce: "de la 1,00 lei la 2,00 lei" } };

  await scrieFaptaDinModul(db(s), OM, laVecin, T0);
  assert.equal(randuri(s).length, 0, "magazin fara echipa: proprietarul stie ce a facut");
  await scrieFaptaDinModul(db(s), SUPORT, laVecin, T0);
  assert.deepEqual(randuri(s).map((r) => [r.ca_suport, r.adresa_ip, r.detalii.rol]), [[true, "198.51.100.9", "proprietar"]]);

  await scrieFaptaDinModul(db(s), OM, { ...laVecin, magazinId: s.magazin, contId: s.proprietar }, T0);
  assert.deepEqual(randuri(s)[1].detalii, { nume: "Inel", ce: "de la 1,00 lei la 2,00 lei", rol: "proprietar" });

  /* Un magazin care nu exista nu primeste niciun rand. */
  await scrieFaptaDinModul(db(s), OM, { ...laVecin, magazinId: "00000000-0000-4000-8000-000000000000" }, T0);
  assert.equal(randuri(s).length, 2);
});

test("⚠ primul om intrat in echipa porneste jurnalul proprietarului in cel mult un minut", async () => {
  const s = await scena();
  const vecin = s.baza.randuri("businesses").find((b) => b.id === s.altMagazin)?.user_id as string;
  const f: FaptaDeJurnal = { magazinId: s.altMagazin, contId: vecin, permisiune: "produse.editeaza", rol: null };

  await scrieRandulPortii(db(s), f, OM, T0);
  assert.equal(randuri(s).length, 0);
  await membruNou(s.baza, s.altMagazin, s.om.manager, s.rol.manager);
  /* „N-are echipa” se tine minte un minut: in minutul acela raspunsul e cel vechi. */
  await scrieRandulPortii(db(s), f, OM, T0 + 30 * SECUNDA);
  assert.equal(randuri(s).length, 0);
  await scrieRandulPortii(db(s), f, OM, T0 + 61 * SECUNDA);
  assert.equal(randuri(s).length, 1);
});

test("⚠ intrarea suportului Edinio: un rand in fiecare magazin in care lucreaza contul, marcat", async () => {
  const s = await scena();
  const alTreilea = await magazinNou(s.baza, s.proprietar, { store_name: "Al treilea" });
  /* Managerul lucreaza la „Casa Probei”; la vecin e suspendat. */
  await membruNou(s.baza, s.altMagazin, s.om.manager, s.rol.manager, { stare: "suspendat" });

  await scrieIntrareaSuportului(db(s), s.om.manager, "198.51.100.9");
  assert.deepEqual(
    randuri(s).map((r) => [r.business_id, r.user_id, r.nume_om, r.actiune, r.ca_suport, r.adresa_ip, r.tinta_tip, r.tinta_id, r.detalii]),
    [[s.magazin, s.om.manager, "Om Manager", "suport.intrare", true, "198.51.100.9", "cont", s.om.manager, { rol: "membru", nume: "contul lui Om Manager" }]],
    "doar magazinul in care e activ: unde e suspendat, suportul n-are ce face din contul lui",
  );

  /* Proprietarul a doua magazine: cate un rand in fiecare, chiar daca unul n-are echipa. */
  await scrieIntrareaSuportului(db(s), s.proprietar, null);
  assert.deepEqual(
    randuri(s).slice(1).map((r) => [r.business_id, r.detalii.rol, r.adresa_ip]).sort(),
    [[s.magazin, "proprietar", null], [alTreilea, "proprietar", null]].sort(),
  );

  /* Un cont fara niciun magazin (nici al lui, nici ca membru): nimic. */
  const inainte = randuri(s).length;
  await scrieIntrareaSuportului(db(s), "11111111-1111-4111-8111-000000000099", null);
  assert.equal(randuri(s).length, inainte);
});
