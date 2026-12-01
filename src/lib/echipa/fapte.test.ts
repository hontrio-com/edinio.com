import test from "node:test";
import assert from "node:assert/strict";

import { client } from "@/lib/abonament/baza-de-proba";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import { PERMISIUNI } from "@/lib/acces/permisiuni";
import { PERMISIUNI_SEF_DE_ECHIPA, calitateaDinScena, idCont, scenaEchipei, type Scena } from "./baza-de-proba";
import { amprentaJetonului, eJeton } from "./jeton";
import {
  ROLURI_PROPRII_CEL_MULT, invita, pleaca, puneStarea, retrimite, revoca, salveazaRol, schimbaRolul, scoate, stergeRol,
  type Context, type TrimiteInvitatia,
} from "./fapte";

/*
 * FAPTELE ECHIPEI, pe o baza in memorie cu oameni si roluri adevarate (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Ce se pazeste: fiecare fapta scrie exact ce trebuie si nimic altceva; regulile dintre oameni se aplica la FIECARE
 * fapta (nu doar in interfata); locurile de pe plan se numara corect; jetonul unei invitatii nu ajunge in baza.
 * Lista de atac din plan (8.7) e la capat.
 */

const ACUM = new Date("2026-12-01T10:00:00.000Z");
/* Scena are 6 oameni in echipa: probele care nu sunt despre locuri merg pe planul fara limita. */
const PLAN = { plan: "ultra", planCitit: true };

/** Contextul unei fapte facute de omul `contId`, cu calitatea lui de acum in scena. */
function ctx(s: Scena, contId: string): Context {
  return { admin: client(s.baza), magazin: { id: s.magazin, user_id: s.proprietar }, calitate: calitateaDinScena(s, contId), contId, adrese: s.adrese, acum: ACUM };
}

/** Un trimitator de e-mail care doar tine minte ce i s-a cerut sa trimita. */
function posta(reuseste = true): { trimite: TrimiteInvitatia; plecate: { catre: string; rol: string; jeton: string }[] } {
  const plecate: { catre: string; rol: string; jeton: string }[] = [];
  return { plecate, trimite: async (d) => { plecate.push(d); return reuseste; } };
}

const invitatiile = (s: Scena): Rand[] => s.baza.randuri("invitatii_magazin").filter((i) => i.business_id === s.magazin);
const deschise = (s: Scena): Rand[] => invitatiile(s).filter((i) => i.acceptata_la === null && i.revocata_la === null);
const membrul = (s: Scena, contId: string): Rand | undefined =>
  s.baza.randuri("membri_magazin").find((m) => m.business_id === s.magazin && m.user_id === contId);

function refuzat(rezultat: { ok: boolean; mesaj?: string }, tipar: RegExp): void {
  assert.equal(rezultat.ok, false, "fapta trebuia refuzata");
  assert.match(rezultat.mesaj ?? "", tipar);
}

// ───────────────────────────── invitatiile ─────────────────────────────

test("proprietarul invita un om: randul tine AMPRENTA jetonului, e-mailul primeste jetonul, 7 zile", async () => {
  const s = await scenaEchipei();
  const p = posta();
  const r = await invita(ctx(s, s.proprietar), { email: "  Noul.Om@Exemplu.RO ", rolId: s.rol.manager, ...PLAN }, p.trimite);
  assert.equal(r.ok, true);
  assert.ok(r.ok && r.emailTrimis);

  const [rand] = invitatiile(s);
  assert.equal(invitatiile(s).length, 1);
  assert.equal(rand.email, "noul.om@exemplu.ro", "adresa se scrie curatata");
  assert.equal(rand.rol_id, s.rol.manager);
  assert.equal(rand.invitat_de, s.proprietar);
  assert.equal(rand.expira_la, new Date(ACUM.getTime() + 7 * 24 * 3600 * 1000).toISOString());

  assert.equal(p.plecate.length, 1);
  assert.equal(p.plecate[0].catre, "noul.om@exemplu.ro");
  assert.equal(p.plecate[0].rol, "Manager");
  assert.ok(eJeton(p.plecate[0].jeton), "jetonul din e-mail are forma unui jeton");
  assert.equal(rand.amprenta_jeton, amprentaJetonului(p.plecate[0].jeton), "in baza e amprenta jetonului trimis");
  assert.ok(!JSON.stringify(s.baza.randuri("invitatii_magazin")).includes(p.plecate[0].jeton), "jetonul insusi nu ajunge in baza");

  assert.ok(r.ok && r.jurnal.actiune === "echipa.invitatie_trimisa");
  assert.deepEqual(r.ok && r.jurnal.detalii, { email: "noul.om@exemplu.ro", rol_nou: "Manager" });
});

test("o invitatie cu e-mail care nu pleaca ramane, iar cel care invita afla", async () => {
  const s = await scenaEchipei();
  const p = posta(false);
  const r = await invita(ctx(s, s.proprietar), { email: "om@exemplu.ro", rolId: s.rol.manager, ...PLAN }, p.trimite);
  assert.ok(r.ok && r.emailTrimis === false);
  assert.equal(deschise(s).length, 1);
});

test("invitatii refuzate: adresa stricata, rol lipsa, rolul altui magazin, proprietarul, un om deja in echipa", async () => {
  const s = await scenaEchipei();
  const p = posta();
  const c = ctx(s, s.proprietar);
  refuzat(await invita(c, { email: "nu-e-adresa", rolId: s.rol.manager, ...PLAN }, p.trimite), /adresă de e-mail validă/);
  refuzat(await invita(c, { email: "om@exemplu.ro", rolId: "manager", ...PLAN }, p.trimite), /Alege un rol/);
  refuzat(await invita(c, { email: "om@exemplu.ro", rolId: idCont(999), ...PLAN }, p.trimite), /nu mai există/);
  refuzat(await invita(c, { email: "om@exemplu.ro", rolId: s.rolStrain, ...PLAN }, p.trimite), /nu mai există/);
  refuzat(await invita(c, { email: s.adresa(s.proprietar).toUpperCase(), rolId: s.rol.manager, ...PLAN }, p.trimite), /proprietarului/);
  refuzat(await invita(c, { email: s.adresa(s.om.manager), rolId: s.rol.manager, ...PLAN }, p.trimite), /deja parte din echipă/);
  assert.equal(invitatiile(s).length, 0, "niciun refuz n-a lasat un rand");
  assert.equal(p.plecate.length, 0, "si n-a plecat niciun e-mail");
});

test("rolul de Administrator il da doar proprietarul; nimeni nu da un rol mai puternic decat al lui", async () => {
  const s = await scenaEchipei();
  const p = posta();
  refuzat(await invita(ctx(s, s.om.administrator), { email: "a@exemplu.ro", rolId: s.rol.administrator, ...{ plan: "ultra", planCitit: true } }, p.trimite), /Doar proprietarul/);
  assert.equal((await invita(ctx(s, s.om.administrator), { email: "a@exemplu.ro", rolId: s.rol.manager, plan: "ultra", planCitit: true }, p.trimite)).ok, true);
  refuzat(await invita(ctx(s, s.om.sef), { email: "b@exemplu.ro", rolId: s.rol.manager, plan: "ultra", planCitit: true }, p.trimite), /mai multe drepturi/);
  refuzat(await invita(ctx(s, s.om.sef), { email: "b@exemplu.ro", rolId: s.rol["operator-comenzi"], plan: "ultra", planCitit: true }, p.trimite), /mai multe drepturi/);
  assert.equal((await invita(ctx(s, s.om.sef), { email: "b@exemplu.ro", rolId: s.rolSefDeEchipa, plan: "ultra", planCitit: true }, p.trimite)).ok, true);
  assert.equal((await invita(ctx(s, s.proprietar), { email: "c@exemplu.ro", rolId: s.rol.administrator, plan: "ultra", planCitit: true }, p.trimite)).ok, true);
  assert.deepEqual(deschise(s).map((i) => i.email).sort(), ["a@exemplu.ro", "b@exemplu.ro", "c@exemplu.ro"]);
});

test("locurile de pe plan: scena are 6 oameni in echipa", async () => {
  const s = await scenaEchipei();
  assert.equal(s.baza.randuri("membri_magazin").filter((m) => m.business_id === s.magazin).length, 6);
  const p = posta();
  const c = ctx(s, s.proprietar);
  const cere = (plan: string | null, planCitit = true, email = "nou@exemplu.ro") => invita(c, { email, rolId: s.rol.manager, plan, planCitit }, p.trimite);

  refuzat(await cere("premium"), /Echipa are deja 5 oameni/);
  refuzat(await cere("basic"), /Echipa are deja un om/);
  refuzat(await cere("free"), /nu include o echipă/);
  refuzat(await cere(null), /nu include o echipă/);
  refuzat(await cere("ultra", false), /Nu am putut verifica planul/);
  assert.equal(invitatiile(s).length, 0);
  assert.equal((await cere("ultra")).ok, true, "fara limita pe Ultra");
});

test("locurile: invitatiile care asteapta se numara, cele expirate nu, iar a doua invitatie pe aceeasi adresa o inlocuieste pe prima", async () => {
  const s = await scenaEchipei();
  /* Echipa de un om: raman doar proprietarul si managerul. */
  s.baza.sterge("membri_magazin", (m) => m.business_id === s.magazin && m.user_id !== s.om.manager);
  const p = posta();
  const c = ctx(s, s.proprietar);
  const cere = (email: string, plan = "premium") => invita(c, { email, rolId: s.rol["agent-vanzari"], plan, planCitit: true }, p.trimite);

  for (const email of ["a@x.ro", "b@x.ro", "c@x.ro", "d@x.ro"]) assert.equal((await cere(email)).ok, true, email);
  refuzat(await cere("e@x.ro"), /Echipa are deja 5 oameni/);

  /* Aceeasi adresa din nou: locul ei e deja numarat, invitatia veche se retrage, jetonul e altul. */
  const amprentaVeche = deschise(s).find((i) => i.email === "a@x.ro")?.amprenta_jeton;
  assert.equal((await cere("a@x.ro")).ok, true);
  assert.equal(deschise(s).filter((i) => i.email === "a@x.ro").length, 1, "o singura invitatie deschisa pe adresa");
  assert.equal(invitatiile(s).filter((i) => i.email === "a@x.ro" && i.revocata_la !== null).length, 1, "cea veche e retrasa");
  assert.notEqual(deschise(s).find((i) => i.email === "a@x.ro")?.amprenta_jeton, amprentaVeche);

  /* O invitatie expirata nu mai tine locul. */
  s.baza.schimba("invitatii_magazin", (i) => i.email === "b@x.ro", { expira_la: new Date(ACUM.getTime() - 1000).toISOString() });
  assert.equal((await cere("e@x.ro")).ok, true);
  refuzat(await cere("f@x.ro"), /Echipa are deja 5 oameni/);
});

test("retrimiterea: jeton nou, cel vechi nu mai merge, inca 7 zile", async () => {
  const s = await scenaEchipei();
  const p = posta();
  const ultra = { plan: "ultra", planCitit: true };
  await invita(ctx(s, s.proprietar), { email: "om@exemplu.ro", rolId: s.rol.manager, ...ultra }, p.trimite);
  const [inainte] = deschise(s);
  const maiTarziu = { ...ctx(s, s.om.administrator), acum: new Date(ACUM.getTime() + 3 * 24 * 3600 * 1000) };
  const r = await retrimite(maiTarziu, { invitatieId: inainte.id, ...ultra }, p.trimite);
  assert.equal(r.ok, true);
  const [dupa] = deschise(s);
  assert.equal(dupa.id, inainte.id, "acelasi rand");
  assert.notEqual(dupa.amprenta_jeton, inainte.amprenta_jeton);
  assert.equal(dupa.amprenta_jeton, amprentaJetonului(p.plecate[1].jeton));
  assert.notEqual(amprentaJetonului(p.plecate[0].jeton), dupa.amprenta_jeton, "jetonul din primul e-mail nu mai deschide nimic");
  assert.equal(dupa.expira_la, new Date(maiTarziu.acum.getTime() + 7 * 24 * 3600 * 1000).toISOString());
  assert.equal(dupa.invitat_de, s.om.administrator);
  assert.ok(r.ok && r.jurnal.actiune === "echipa.invitatie_retrimisa");

  refuzat(await retrimite(ctx(s, s.proprietar), { invitatieId: idCont(5), ...ultra }, p.trimite), /nu mai există/);
  refuzat(await retrimite(ctx(s, s.proprietar), { invitatieId: "orice", ...ultra }, p.trimite), /nu mai există/);
});

test("retrimiterea unei invitatii EXPIRATE isi cere locul inapoi: fara loc pe plan, nu pleaca", async () => {
  const s = await scenaEchipei();
  const p = posta();
  await invita(ctx(s, s.proprietar), { email: "om@exemplu.ro", rolId: s.rol.manager, plan: "ultra", planCitit: true }, p.trimite);
  const [inv] = deschise(s);
  s.baza.schimba("invitatii_magazin", (i) => i.id === inv.id, { expira_la: new Date(ACUM.getTime() - 1000).toISOString() });
  /* 6 oameni in echipa, planul da 5: invitatia expirata nu se mai poate reaprinde. */
  refuzat(await retrimite(ctx(s, s.proprietar), { invitatieId: inv.id, plan: "premium", planCitit: true }, p.trimite), /Echipa are deja 5 oameni/);
  refuzat(await retrimite(ctx(s, s.proprietar), { invitatieId: inv.id, plan: "ultra", planCitit: false }, p.trimite), /Nu am putut verifica planul/);
  assert.equal(p.plecate.length, 1, "n-a plecat al doilea e-mail");
  assert.equal(deschise(s)[0].amprenta_jeton, inv.amprenta_jeton, "si jetonul a ramas cel vechi");
  assert.equal((await retrimite(ctx(s, s.proprietar), { invitatieId: inv.id, plan: "ultra", planCitit: true }, p.trimite)).ok, true);
});

test("retragerea unei invitatii: o data, de cine are voie la rolul ei", async () => {
  const s = await scenaEchipei();
  const p = posta();
  const ultra = { plan: "ultra", planCitit: true };
  await invita(ctx(s, s.proprietar), { email: "viitor.admin@exemplu.ro", rolId: s.rol.administrator, ...ultra }, p.trimite);
  await invita(ctx(s, s.proprietar), { email: "viitor.sef@exemplu.ro", rolId: s.rolSefDeEchipa, ...ultra }, p.trimite);
  const admin = deschise(s).find((i) => i.rol_id === s.rol.administrator) as Rand;
  const sef = deschise(s).find((i) => i.rol_id === s.rolSefDeEchipa) as Rand;

  refuzat(await revoca(ctx(s, s.om.administrator), admin.id), /Doar proprietarul/);
  refuzat(await revoca(ctx(s, s.om.sef), admin.id), /Doar proprietarul/);
  assert.equal(deschise(s).length, 2);

  const r = await revoca(ctx(s, s.om.sef), sef.id);
  assert.ok(r.ok && r.jurnal.actiune === "echipa.invitatie_revocata");
  assert.equal(deschise(s).length, 1);
  assert.equal(invitatiile(s).find((i) => i.id === sef.id)?.revocata_la, ACUM.toISOString());
  refuzat(await revoca(ctx(s, s.proprietar), sef.id), /nu mai există/);
  assert.equal((await revoca(ctx(s, s.proprietar), admin.id)).ok, true);
});

// ───────────────────────────── membrii ─────────────────────────────

test("schimbarea rolului: proprietarul oricui; administratorul nu atinge un administrator si nu face unul", async () => {
  const s = await scenaEchipei();
  const r = await schimbaRolul(ctx(s, s.proprietar), s.om["agent-vanzari"], s.rol.manager);
  assert.equal(r.ok, true);
  assert.equal(membrul(s, s.om["agent-vanzari"])?.rol_id, s.rol.manager);
  assert.deepEqual(r.ok && r.jurnal, {
    actiune: "echipa.rol_schimbat", tintaTip: "membru", tintaId: s.om["agent-vanzari"],
    detalii: { nume: "Om Agent de vânzări", rol_vechi: "Agent de vânzări", rol_nou: "Manager" },
  });

  const admin = ctx(s, s.om.administrator);
  refuzat(await schimbaRolul(admin, s.om["operator-comenzi"], s.rol.administrator), /Doar proprietarul magazinului poate da/);
  assert.equal((await schimbaRolul(admin, s.om["operator-comenzi"], s.rol.manager)).ok, true);
  /* Al doilea administrator, pus de proprietar. */
  assert.equal((await schimbaRolul(ctx(s, s.proprietar), s.om.manager, s.rol.administrator)).ok, true);
  refuzat(await schimbaRolul(admin, s.om.manager, s.rol["agent-vanzari"]), /poate schimba un administrator/);
  assert.equal(membrul(s, s.om.manager)?.rol_id, s.rol.administrator);

  refuzat(await schimbaRolul(ctx(s, s.proprietar), s.om.sef, s.rolSefDeEchipa), /are deja rolul/);
  refuzat(await schimbaRolul(ctx(s, s.proprietar), s.om.sef, s.rolStrain), /nu mai există/);
  refuzat(await schimbaRolul(ctx(s, s.proprietar), idCont(777), s.rol.manager), /nu mai face parte/);
});

test("suspendarea si reactivarea", async () => {
  const s = await scenaEchipei();
  const tinta = s.om["responsabil-produse"];
  const r = await puneStarea(ctx(s, s.om.administrator), tinta, "suspendat");
  assert.ok(r.ok && r.jurnal.actiune === "echipa.membru_suspendat");
  assert.equal(membrul(s, tinta)?.stare, "suspendat");
  refuzat(await puneStarea(ctx(s, s.om.administrator), tinta, "suspendat"), /deja suspendat/);
  const inapoi = await puneStarea(ctx(s, s.proprietar), tinta, "activ");
  assert.ok(inapoi.ok && inapoi.jurnal.actiune === "echipa.membru_reactivat");
  assert.equal(membrul(s, tinta)?.stare, "activ");
  refuzat(await puneStarea(ctx(s, s.proprietar), tinta, "activ"), /are deja acces/);
});

test("scoaterea unui om ii sterge randul si urma din magazin, nu si pe cele din alte magazine", async () => {
  const s = await scenaEchipei();
  const tinta = s.om.manager;
  await s.baza.from("stare_membru").insert([
    { user_id: tinta, business_id: s.magazin, folosit_la: ACUM.toISOString() },
    { user_id: tinta, business_id: s.altMagazin, folosit_la: ACUM.toISOString() },
    { user_id: s.om.sef, business_id: s.magazin, folosit_la: ACUM.toISOString() },
  ]);
  await s.baza.from("membri_magazin").insert({ business_id: s.altMagazin, user_id: tinta, rol_id: s.rol.manager });

  const r = await scoate(ctx(s, s.om.administrator), tinta);
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.jurnal.detalii, { nume: "Om Manager", rol_vechi: "Manager" });
  assert.equal(membrul(s, tinta), undefined);
  assert.equal(s.baza.randuri("membri_magazin").filter((m) => m.user_id === tinta && m.business_id === s.altMagazin).length, 1, "ramane in celalalt magazin");
  assert.deepEqual(
    s.baza.randuri("stare_membru").map((x) => `${x.user_id === tinta ? "scos" : "altul"}@${x.business_id === s.magazin ? "aici" : "dincolo"}`).sort(),
    ["altul@aici", "scos@dincolo"],
  );
  refuzat(await scoate(ctx(s, s.om.administrator), tinta), /nu mai face parte/);
});

test("plecarea: un om din echipa pleaca singur; proprietarul nu", async () => {
  const s = await scenaEchipei();
  const r = await pleaca(ctx(s, s.om["agent-vanzari"]));
  assert.ok(r.ok && r.jurnal.actiune === "echipa.a_plecat");
  assert.equal(membrul(s, s.om["agent-vanzari"]), undefined);
  refuzat(await pleaca(ctx(s, s.proprietar)), /Ești proprietarul magazinului/);
  assert.equal(s.baza.randuri("businesses").find((b) => b.id === s.magazin)?.user_id, s.proprietar);
});

// ───────────────────────────── rolurile proprii ─────────────────────────────

test("un rol propriu se scrie cu permisiunile intregite (vederile lor, panoul principal)", async () => {
  const s = await scenaEchipei();
  const r = await salveazaRol(ctx(s, s.proprietar), { nume: "  Casier  ", descriere: " Incaseaza   si emite facturi ", permisiuni: ["comenzi.facturi", "tot.poate", "comenzi.facturi"] });
  assert.equal(r.ok, true);
  const rol = s.baza.randuri("roluri_magazin").find((x) => x.nume === "Casier") as Rand;
  assert.equal(rol.business_id, s.magazin);
  assert.equal(rol.cheie, null, "un rol propriu nu are cheie de sistem");
  assert.equal(rol.descriere, "Incaseaza si emite facturi");
  assert.deepEqual(rol.permisiuni, ["panou.vede", "comenzi.vede", "comenzi.facturi"]);
  assert.ok(r.ok && r.rolId === rol.id && r.jurnal.actiune === "echipa.rol_creat");
});

test("roluri refuzate: nume scurt, nume de sistem, nume luat, permisiuni care nu sunt lista", async () => {
  const s = await scenaEchipei();
  const c = ctx(s, s.proprietar);
  refuzat(await salveazaRol(c, { nume: "X", descriere: "", permisiuni: [] }), /între 2 și 40/);
  for (const nume of ["Administrator", "manager", "PROPRIETAR", "Agent de Vânzări"]) {
    refuzat(await salveazaRol(c, { nume, descriere: "", permisiuni: [] }), /rol care există deja/);
  }
  refuzat(await salveazaRol(c, { nume: "șef de ECHIPĂ", descriere: "", permisiuni: [] }), /Există deja un rol cu numele acesta/);
  refuzat(await salveazaRol(c, { nume: "Casier", descriere: "", permisiuni: "comenzi.vede" }), /Alege ce poate face/);
  assert.equal(s.baza.randuri("roluri_magazin").filter((r) => r.business_id === s.magazin).length, 1, "a ramas doar rolul scenei");
  /* Acelasi nume in ALT magazin nu incurca. */
  assert.equal((await salveazaRol(c, { nume: "Rolul vecinului", descriere: "", permisiuni: [] })).ok, true);
});

test("editarea unui rol propriu: doar al acestui magazin, niciodata unul de sistem", async () => {
  const s = await scenaEchipei();
  const c = ctx(s, s.proprietar);
  const r = await salveazaRol(c, { id: s.rolSefDeEchipa, nume: "Șef de tură", descriere: "", permisiuni: ["retururi.gestioneaza"] });
  assert.ok(r.ok && r.jurnal.actiune === "echipa.rol_editat");
  const rol = s.baza.randuri("roluri_magazin").find((x) => x.id === s.rolSefDeEchipa) as Rand;
  assert.equal(rol.nume, "Șef de tură");
  assert.deepEqual(rol.permisiuni, ["panou.vede", "retururi.vede", "retururi.gestioneaza"]);
  /* Omul cu rolul acesta are, de la urmatoarea cerere, permisiunile noi: rolul se citeste din baza de fiecare data. */
  assert.deepEqual(calitateaDinScena(s, s.om.sef), { fel: "membru", rol: { id: s.rolSefDeEchipa, cheie: null, nume: "Șef de tură" }, permisiuni: rol.permisiuni });

  refuzat(await salveazaRol(c, { id: s.rol.manager, nume: "Manager mai mic", descriere: "", permisiuni: [] }), /nu mai există/);
  refuzat(await salveazaRol(c, { id: s.rolStrain, nume: "Al meu acum", descriere: "", permisiuni: [...PERMISIUNI] }), /nu mai există/);
  assert.equal(s.baza.randuri("roluri_magazin").find((x) => x.id === s.rol.manager)?.nume, "Manager");
  assert.deepEqual(s.baza.randuri("roluri_magazin").find((x) => x.id === s.rolStrain)?.permisiuni, ["panou.vede"]);
});

test("un magazin are cel mult un numar de roluri proprii", async () => {
  const s = await scenaEchipei();
  const c = ctx(s, s.proprietar);
  for (let i = 1; i < ROLURI_PROPRII_CEL_MULT; i++) assert.equal((await salveazaRol(c, { nume: `Rol ${i}`, descriere: "", permisiuni: [] })).ok, true);
  refuzat(await salveazaRol(c, { nume: "Inca unul", descriere: "", permisiuni: [] }), /cel mult/);
});

test("stergerea unui rol: nu cat il are cineva si nu cat exista invitatii cu el", async () => {
  const s = await scenaEchipei();
  const c = ctx(s, s.proprietar);
  /* Textul se acorda cu numarul: unui om i se da alt rol („Dă-i"), mai multora li se da („Dă-le"). */
  refuzat(await stergeRol(c, s.rolSefDeEchipa), /folosit de un om din echipă\. Dă-i alt rol/);
  assert.equal((await schimbaRolul(c, s.om.manager, s.rolSefDeEchipa)).ok, true);
  refuzat(await stergeRol(c, s.rolSefDeEchipa), /folosit de 2 oameni din echipă\. Dă-le alt rol/);
  assert.equal((await schimbaRolul(c, s.om.manager, s.rol.manager)).ok, true);
  assert.equal((await schimbaRolul(c, s.om.sef, s.rol.manager)).ok, true);
  await invita(c, { email: "om@exemplu.ro", rolId: s.rolSefDeEchipa, plan: "ultra", planCitit: true }, posta().trimite);
  refuzat(await stergeRol(c, s.rolSefDeEchipa), /invitații trimise cu rolul/);
  assert.equal((await revoca(c, deschise(s)[0].id)).ok, true);

  const r = await stergeRol(c, s.rolSefDeEchipa);
  assert.ok(r.ok && r.jurnal.actiune === "echipa.rol_sters");
  assert.equal(s.baza.randuri("roluri_magazin").some((x) => x.id === s.rolSefDeEchipa), false);
  refuzat(await stergeRol(c, s.rol.manager), /nu mai există/);
  refuzat(await stergeRol(c, s.rolStrain), /nu mai există/);
  assert.equal(s.baza.randuri("roluri_magazin").filter((x) => x.business_id === null).length, 5, "rolurile de sistem sunt toate");
});

// ───────────────────────────── lista de atac (PLAN.md 8.7) ─────────────────────────────

test("ATAC: un membru isi schimba singur rolul, se suspenda sau se scoate pe altul mai puternic", async () => {
  const s = await scenaEchipei();
  for (const cine of [s.om.administrator, s.om.sef]) {
    refuzat(await schimbaRolul(ctx(s, cine), cine, s.rol.manager), /singur/);
    refuzat(await puneStarea(ctx(s, cine), cine, "suspendat"), /singur/);
    refuzat(await scoate(ctx(s, cine), cine), /singur/);
  }
  /* Seful de echipa (voie la echipa, putine alte drepturi) nu atinge pe nimeni mai puternic decat el. */
  const sef = ctx(s, s.om.sef);
  for (const tinta of [s.om.administrator, s.om.manager, s.om["agent-vanzari"], s.om["operator-comenzi"]]) {
    refuzat(await schimbaRolul(sef, tinta, s.rolSefDeEchipa), /administrator|mai multe drepturi/);
    refuzat(await puneStarea(sef, tinta, "suspendat"), /administrator|mai multe drepturi/);
    refuzat(await scoate(sef, tinta), /administrator|mai multe drepturi/);
  }
  assert.equal(s.baza.randuri("membri_magazin").filter((m) => m.business_id === s.magazin && m.stare === "activ").length, 6, "echipa e neatinsa");
});

test("ATAC: un om cu voie doar la echipa isi face un rol cu tot (direct, sau largindu-l pe al lui)", async () => {
  const s = await scenaEchipei();
  const sef = ctx(s, s.om.sef);
  refuzat(await salveazaRol(sef, { nume: "Tot", descriere: "", permisiuni: [...PERMISIUNI] }), /drepturi pe care nu le ai/);
  refuzat(await salveazaRol(sef, { id: s.rolSefDeEchipa, nume: "Șef de echipă", descriere: "", permisiuni: [...PERMISIUNI] }), /drepturi pe care nu le ai/);
  refuzat(await salveazaRol(sef, { nume: "Aproape", descriere: "", permisiuni: [...PERMISIUNI_SEF_DE_ECHIPA, "produse.sterge"] }), /drepturi pe care nu le ai/);
  assert.deepEqual(s.baza.randuri("roluri_magazin").find((x) => x.id === s.rolSefDeEchipa)?.permisiuni, PERMISIUNI_SEF_DE_ECHIPA);
  /* In marginile lui poate: un rol mai mic decat al lui. */
  assert.equal((await salveazaRol(sef, { nume: "Vede comenzi", descriere: "", permisiuni: ["comenzi.vede"] })).ok, true);
});

test("ATAC: un administrator incearca sa scoata, sa suspende sau sa schimbe proprietarul", async () => {
  const s = await scenaEchipei();
  const admin = ctx(s, s.om.administrator);
  refuzat(await scoate(admin, s.proprietar), /nu mai face parte/);
  refuzat(await puneStarea(admin, s.proprietar, "suspendat"), /nu mai face parte/);
  refuzat(await schimbaRolul(admin, s.proprietar, s.rol["operator-comenzi"]), /nu mai face parte/);
  assert.equal(s.baza.randuri("businesses").find((b) => b.id === s.magazin)?.user_id, s.proprietar);
  assert.equal(membrul(s, s.proprietar), undefined, "proprietarul n-a primit un rand de membru");
});

test("ATAC: identificatori din ALT magazin (un om, un rol, o invitatie) nu ating nimic", async () => {
  const s = await scenaEchipei();
  const vecin = idCont(900);
  await s.baza.from("users_profile").insert({ id: vecin, full_name: "Om din vecini" });
  await s.baza.from("membri_magazin").insert({ business_id: s.altMagazin, user_id: vecin, rol_id: s.rol.manager });
  await s.baza.from("invitatii_magazin").insert({
    business_id: s.altMagazin, email: "alt@exemplu.ro", rol_id: s.rol.manager, amprenta_jeton: "x".repeat(64), expira_la: new Date(ACUM.getTime() + 1000).toISOString(),
  });
  const invitatieVecina = s.baza.randuri("invitatii_magazin")[0].id;
  const c = ctx(s, s.proprietar);

  refuzat(await scoate(c, vecin), /nu mai face parte/);
  refuzat(await puneStarea(c, vecin, "suspendat"), /nu mai face parte/);
  refuzat(await schimbaRolul(c, vecin, s.rol["operator-comenzi"]), /nu mai face parte/);
  refuzat(await revoca(c, invitatieVecina), /nu mai există/);
  refuzat(await retrimite(c, { invitatieId: invitatieVecina, plan: "ultra", planCitit: true }, posta().trimite), /nu mai există/);
  refuzat(await stergeRol(c, s.rolStrain), /nu mai există/);

  const dincolo = s.baza.randuri("membri_magazin").find((m) => m.business_id === s.altMagazin && m.user_id === vecin);
  assert.deepEqual([dincolo?.stare, dincolo?.rol_id], ["activ", s.rol.manager]);
  assert.equal(s.baza.randuri("invitatii_magazin")[0].revocata_la, null);
  assert.equal(s.baza.randuri("roluri_magazin").some((r) => r.id === s.rolStrain), true);
});

test("ATAC: valori care nu sunt identificatori nu ajung la baza", async () => {
  const s = await scenaEchipei();
  const c = ctx(s, s.proprietar);
  const inainte = s.baza.jurnal.length;
  for (const stricat of ["", "1 or 1=1", null, undefined, {}, ["a"], `${idCont(10)}' --`]) {
    refuzat(await scoate(c, stricat), /nu mai face parte/);
    refuzat(await revoca(c, stricat), /nu mai există/);
    refuzat(await stergeRol(c, stricat), /nu mai există/);
  }
  assert.equal(s.baza.jurnal.length, inainte, "nicio interogare n-a plecat");
});
