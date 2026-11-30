import test from "node:test";
import assert from "node:assert/strict";

import { LIMITA_MEMBRI, MODULE, PERMISIUNI, ROLURI_DE_SISTEM, rolulDeSistem, type Permisiune } from "@/lib/acces/permisiuni";
import type { Calitate } from "@/lib/acces/cerinte";
import {
  PERMISIUNE_DE_BAZA, eRolulAdministrator, emailCurat, fapteleVederii, leArePeToate, locuriInEchipa, numeDeRol,
  permisiuniIntregi, poateDaRolul, poateSchimbaMembrul, poateScrieRolul, vedereaFaptei, type RolJudecat,
} from "./reguli";

/*
 * REGULILE ECHIPEI (etapa E8 din docs/magazine-si-roluri/PLAN.md, hotararea D12 si lista de atac 8.7).
 *
 * Ce se pazeste: proprietarul poate tot; rolul de Administrator il da si il ia doar el; nimeni nu da ce nu are si nu
 * schimba un om mai puternic decat el; nimeni nu-si schimba singur locul in echipa.
 */

const MAGAZIN = "magazin-1";
const PROPRIETAR: Calitate = { fel: "proprietar" };

function rolSistem(cheie: string): RolJudecat {
  const r = rolulDeSistem(cheie);
  assert.ok(r, `rolul de sistem „${cheie}” exista`);
  return { cheie: r.cheie, business_id: null, permisiuni: r.permisiuni };
}

function membru(rol: RolJudecat, nume = "rol"): Calitate {
  return { fel: "membru", rol: { id: "rol", cheie: rol.cheie, nume }, permisiuni: rol.permisiuni };
}

const ADMINISTRATOR = rolSistem("administrator");
const MANAGER = rolSistem("manager");
const AGENT = rolSistem("agent-vanzari");
const OPERATOR = rolSistem("operator-comenzi");
/** Un rol propriu cu voie la echipa si aproape nimic altceva: cel care ar putea incerca sa-si faca singur un rol cu tot. */
const SEF: RolJudecat = { cheie: null, business_id: MAGAZIN, permisiuni: ["panou.vede", "comenzi.vede", "echipa.vede", "echipa.administreaza"] };
/** Un rol propriu cu TOATE permisiunile: la fel de puternic ca Administratorul, dar nu e rolul de sistem. */
const TOT: RolJudecat = { cheie: null, business_id: MAGAZIN, permisiuni: [...PERMISIUNI] };

test("rolul de Administrator e cel de sistem, nu orice rol cu toate permisiunile", () => {
  assert.equal(eRolulAdministrator(ADMINISTRATOR), true);
  assert.equal(eRolulAdministrator(MANAGER), false);
  assert.equal(eRolulAdministrator(TOT), false, "un rol propriu cu tot nu e „Administrator”");
  assert.equal(eRolulAdministrator({ cheie: "administrator", business_id: MAGAZIN }), false, "o cheie pusa pe un rol propriu nu il face de sistem");
});

test("proprietarul le are pe toate; un membru doar pe ale rolului lui", () => {
  assert.equal(leArePeToate(PROPRIETAR, PERMISIUNI), true);
  assert.equal(leArePeToate(membru(ADMINISTRATOR), PERMISIUNI), true);
  assert.equal(leArePeToate(membru(MANAGER), AGENT.permisiuni), true, "managerul are tot ce are agentul");
  assert.equal(leArePeToate(membru(AGENT), MANAGER.permisiuni), false);
  assert.equal(leArePeToate(membru(SEF), []), true, "multimea goala e cuprinsa in orice");
});

test("cine ce rol poate da", () => {
  // proprietarul: orice rol al magazinului lui
  for (const rol of [ADMINISTRATOR, MANAGER, AGENT, OPERATOR, SEF, TOT]) {
    assert.deepEqual(poateDaRolul(PROPRIETAR, rol, MAGAZIN), { voie: true });
  }
  // rolul altui magazin nu se da nimanui, nici de catre proprietar
  const strain: RolJudecat = { cheie: null, business_id: "magazin-2", permisiuni: ["panou.vede"] };
  for (const actor of [PROPRIETAR, membru(ADMINISTRATOR)]) {
    const v = poateDaRolul(actor, strain, MAGAZIN);
    assert.equal(v.voie, false);
    assert.match(v.voie ? "" : v.motiv, /altui magazin/);
  }
  // administratorul: orice, mai putin Administrator
  const admin = membru(ADMINISTRATOR);
  assert.equal(poateDaRolul(admin, ADMINISTRATOR, MAGAZIN).voie, false, "un administrator nu face alt administrator");
  for (const rol of [MANAGER, AGENT, OPERATOR, SEF, TOT]) assert.equal(poateDaRolul(admin, rol, MAGAZIN).voie, true);
  // seful de echipa (rol propriu, putine drepturi): doar roluri cuprinse in al lui
  const sef = membru(SEF);
  assert.equal(poateDaRolul(sef, SEF, MAGAZIN).voie, true, "isi poate da propriul fel de rol altcuiva");
  for (const rol of [ADMINISTRATOR, MANAGER, AGENT, OPERATOR, TOT]) {
    assert.equal(poateDaRolul(sef, rol, MAGAZIN).voie, false, "nu da un rol cu drepturi pe care nu le are");
  }
});

test("cine pe cine poate schimba (rol, suspendare, scoatere)", () => {
  const eu = "om-eu";
  const altul = "om-altul";
  // nimeni pe el insusi, nici proprietarul (care oricum n-are rand de membru)
  for (const actor of [PROPRIETAR, membru(ADMINISTRATOR), membru(SEF)]) {
    const v = poateSchimbaMembrul(actor, eu, { userId: eu, rol: AGENT });
    assert.equal(v.voie, false);
    assert.match(v.voie ? "" : v.motiv, /singur/);
  }
  // proprietarul: pe oricine altcineva, si pe un administrator
  for (const rol of [ADMINISTRATOR, MANAGER, SEF, TOT]) {
    assert.equal(poateSchimbaMembrul(PROPRIETAR, eu, { userId: altul, rol }).voie, true);
  }
  // administratorul: pe oricine, mai putin pe alt administrator
  const admin = membru(ADMINISTRATOR);
  assert.equal(poateSchimbaMembrul(admin, eu, { userId: altul, rol: ADMINISTRATOR }).voie, false);
  for (const rol of [MANAGER, AGENT, OPERATOR, SEF, TOT]) {
    assert.equal(poateSchimbaMembrul(admin, eu, { userId: altul, rol }).voie, true);
  }
  // seful de echipa: doar pe cei cu drepturi cuprinse in ale lui
  const sef = membru(SEF);
  assert.equal(poateSchimbaMembrul(sef, eu, { userId: altul, rol: SEF }).voie, true);
  for (const rol of [ADMINISTRATOR, MANAGER, AGENT, OPERATOR, TOT]) {
    assert.equal(poateSchimbaMembrul(sef, eu, { userId: altul, rol }).voie, false, "nu schimba un om mai puternic decat el");
  }
});

test("cine ce rol propriu poate scrie", () => {
  assert.equal(poateScrieRolul(PROPRIETAR, [...PERMISIUNI]).voie, true);
  assert.equal(poateScrieRolul(membru(ADMINISTRATOR), [...PERMISIUNI]).voie, true);
  const sef = membru(SEF);
  assert.equal(poateScrieRolul(sef, ["panou.vede", "comenzi.vede"]).voie, true);
  // ⚠ atacul: un om cu voie doar la echipa isi face un rol cu tot
  const cuTot = poateScrieRolul(sef, [...PERMISIUNI]);
  assert.equal(cuTot.voie, false);
  assert.match(cuTot.voie ? "" : cuTot.motiv, /drepturi pe care nu le ai/);
  assert.equal(poateScrieRolul(sef, ["produse.sterge"]).voie, false);
  // nu micsoreaza un rol mai puternic decat el (ar lua altora drepturi pe care el nu le poate da inapoi)
  const peVechi = poateScrieRolul(sef, ["panou.vede"], MANAGER.permisiuni);
  assert.equal(peVechi.voie, false);
  assert.match(peVechi.voie ? "" : peVechi.motiv, /mai multe drepturi/);
  // isi poate micsora un rol de puterea lui
  assert.equal(poateScrieRolul(sef, ["panou.vede"], SEF.permisiuni).voie, true);
});

test("fiecare fapta isi stie vederea, iar fiecare vedere isi stie faptele", () => {
  assert.equal(vedereaFaptei("comenzi.editeaza"), "comenzi.vede");
  assert.equal(vedereaFaptei("setari.vanzare.editeaza"), "setari.vanzare.vede");
  assert.equal(vedereaFaptei("comenzi.vede"), null, "vederea nu atarna de alta vedere");
  assert.equal(vedereaFaptei("design.editeaza"), null, "modulul n-are vedere");
  assert.deepEqual(fapteleVederii("retururi.vede"), ["retururi.gestioneaza"]);
  assert.deepEqual(fapteleVederii("comenzi.editeaza"), []);
  // pe toata lista: orice fapta dintr-un modul cu vedere trimite la vederea ACELUI modul
  for (const p of PERMISIUNI) {
    const modul = p.slice(0, p.lastIndexOf("."));
    const areVedere = "vede" in (MODULE[modul as keyof typeof MODULE].fapte as Record<string, string>);
    const asteptat = p.endsWith(".vede") || !areVedere ? null : `${modul}.vede`;
    assert.equal(vedereaFaptei(p), asteptat, p);
  }
});

test("permisiunile unui rol propriu: curate, cu vederile lor si cu panoul principal", () => {
  assert.deepEqual(permisiuniIntregi(["comenzi.editeaza"]), ["panou.vede", "comenzi.vede", "comenzi.editeaza"]);
  assert.deepEqual(permisiuniIntregi([]), [PERMISIUNE_DE_BAZA], "si un rol gol vede panoul principal");
  // chei inventate, dubluri si valori care nu sunt siruri cad
  assert.deepEqual(
    permisiuniIntregi(["produse.vede", "produse.vede", "tot.poate", 7, null, { a: 1 }, "PRODUSE.VEDE"]),
    ["panou.vede", "produse.vede"],
  );
  // ordinea e cea din lista de permisiuni, oricum ar veni
  assert.deepEqual(permisiuniIntregi(["sms.trimite", "clienti.sterge"]), ["panou.vede", "clienti.vede", "clienti.sterge", "sms.vede", "sms.trimite"]);
  // un modul fara vedere nu aduce nimic in plus
  assert.deepEqual(permisiuniIntregi(["design.editeaza", "pagini.editeaza"]), ["panou.vede", "design.editeaza", "pagini.editeaza"]);
  // rezultatul nu mai are nicio fapta fara vederea ei
  const intregi = new Set<Permisiune>(permisiuniIntregi(PERMISIUNI.filter((p) => !p.endsWith(".vede"))));
  for (const p of intregi) {
    const vedere = vedereaFaptei(p);
    if (vedere) assert.ok(intregi.has(vedere), `${p} a venit fara ${vedere}`);
  }
  // rolurile de SISTEM respecta deja regula: altfel matricea ar avea un rol care pare sa dea ceva si nu da
  for (const r of ROLURI_DE_SISTEM) {
    assert.deepEqual(permisiuniIntregi(r.permisiuni), [...r.permisiuni].sort((a, b) => PERMISIUNI.indexOf(a) - PERMISIUNI.indexOf(b)), r.cheie);
  }
});

test("numele unui rol si adresa de e-mail se curata", () => {
  assert.equal(numeDeRol("  Casier   de  seară "), "Casier de seară");
  assert.equal(numeDeRol("A"), null);
  assert.equal(numeDeRol("x".repeat(41)), null);
  assert.equal(numeDeRol(12), null);
  assert.equal(emailCurat("  Ana.Pop@Exemplu.RO "), "ana.pop@exemplu.ro");
  assert.equal(emailCurat("ana+magazin2@gmail.com"), "ana+magazin2@gmail.com", "adresele cu „+” sunt adrese");
  for (const stricata of ["", "ana", "ana@", "@exemplu.ro", "ana@exemplu", "ana pop@exemplu.ro", "a@b.c", null, 5, `${"a".repeat(250)}@x.ro`]) {
    assert.equal(emailCurat(stricata), null, String(stricata));
  }
});

test("locurile din echipa pe plan: membrii si invitatiile care asteapta le ocupa", () => {
  assert.deepEqual(LIMITA_MEMBRI, { basic: 1, premium: 5, ultra: null }, "cifrele de confirmat de proprietarul platformei");
  assert.deepEqual(locuriInEchipa("basic", 0, 0), { limita: 1, ocupate: 0, libere: 1 });
  assert.deepEqual(locuriInEchipa("basic", 1, 0), { limita: 1, ocupate: 1, libere: 0 });
  assert.deepEqual(locuriInEchipa("basic", 0, 1), { limita: 1, ocupate: 1, libere: 0 }, "o invitatie care asteapta tine locul");
  assert.deepEqual(locuriInEchipa("premium", 2, 2), { limita: 5, ocupate: 4, libere: 1 });
  assert.deepEqual(locuriInEchipa("premium", 6, 0), { limita: 5, ocupate: 6, libere: 0 }, "dupa trecerea pe un plan mai mic: fara locuri, nu cu locuri negative");
  assert.deepEqual(locuriInEchipa("ultra", 40, 3), { limita: null, ocupate: 43, libere: null });
  // fara abonament, plan gratuit sau necunoscut: nicio echipa
  for (const plan of ["free", "trial", "ceva", "", null, undefined]) {
    assert.deepEqual(locuriInEchipa(plan, 0, 0), { limita: 0, ocupate: 0, libere: 0 }, String(plan));
  }
});
