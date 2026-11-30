import test from "node:test";
import assert from "node:assert/strict";

import { bazaAbonamente, client, contNou, magazinNou, membruNou, rolNou } from "@/lib/abonament/baza-de-proba";
import type { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import {
  calitateaDeMembru, magazinulCuCalitate, magazinulMeu, magazinulMeuSauNimic, magazinulNumit, poartaIntegrarii,
  puneScriitorulDeJurnal, type FaptaDeJurnal,
} from "./magazin";
import {
  DOAR_PROPRIETARUL, EDITEAZA_VITRINA, INCARCA_FISIERE, ORICE_FAPTA_PE_COMENZI, ORICE_MEMBRU, SCHIMBA_LISTARI,
  SCRIE_COMENZI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, VEDE_SETARI, areVoie, cerintaStariiComenzii, eFapta,
  permisiuneaFolosita, permisiunileCerintei, trece, type Calitate, type Cerinta,
} from "./cerinte";
import { PERMISIUNI, ROLURI_DE_SISTEM, type Permisiune } from "./permisiuni";
import { magazinulCurentCu } from "./magazin-curent";

/*
 * POARTA CU ROLURI (etapa E7 din docs/magazine-si-roluri/PLAN.md).
 *
 * Ce se pazeste aici, cu poarta adevarata chemata pe o baza in memorie in care filtrele chiar aleg randuri:
 *  - proprietarul trece de orice, cu o singura citire, ca pana la roluri;
 *  - un membru trece exact de permisiunile rolului lui: pentru fiecare rol de sistem si fiecare permisiune, raspunsul
 *    portii e cel din matricea din `./permisiuni` (asteptarea se ia direct din lista rolului, nu din `trece`);
 *  - un membru suspendat, un om din alt magazin, un rol al altui magazin si un strain nu trec de nimic;
 *  - faptele ajung la jurnal, vederile nu.
 *
 * ⚠ Regulile bazei (RLS) se probeaza pe baza adevarata: `scripts/tests/proba-roluri.sql`. Aici e stratul de pe server.
 */

/* Jurnalul adevarat e un modul de server; probele il inlocuiesc cu unul care doar tine minte. */
const fapte: FaptaDeJurnal[] = [];
puneScriitorulDeJurnal((f) => { fapte.push(f); });

const PROPRIETAR = "om-proprietar";
const STRAIN = "om-strain";
const SUSPENDAT = "om-suspendat";
const CU_ROL_STRAIN = "om-cu-rol-din-alt-magazin";
const CU_ROL_PROPRIU = "om-cu-rol-propriu";
const DIN_ALT_MAGAZIN = "om-din-alt-magazin";
const membrul = (cheie: string) => `om-${cheie}`;

interface Scena { b: BazaInMemorie; magazin: string; altMagazin: string }

/** Un magazin cu proprietar si cate un membru pe fiecare rol de sistem, plus oamenii care NU au ce cauta in el. */
async function scena(): Promise<Scena> {
  const b = bazaAbonamente();
  for (const om of [PROPRIETAR, STRAIN, SUSPENDAT, CU_ROL_STRAIN, CU_ROL_PROPRIU, DIN_ALT_MAGAZIN]) await contNou(b, om);
  const magazin = await magazinNou(b, PROPRIETAR, { slug: "al-proprietarului" });
  const altMagazin = await magazinNou(b, STRAIN, { slug: "al-strainului" });

  const roluri = new Map<string, string>();
  for (const rol of ROLURI_DE_SISTEM) {
    roluri.set(rol.cheie, await rolNou(b, { cheie: rol.cheie, nume: rol.nume, permisiuni: [...rol.permisiuni] }));
    await contNou(b, membrul(rol.cheie));
    await membruNou(b, magazin, membrul(rol.cheie), roluri.get(rol.cheie) ?? "");
  }
  const administrator = roluri.get("administrator") ?? "";
  await membruNou(b, magazin, SUSPENDAT, administrator, { stare: "suspendat" });
  /* Un rol propriu al ALTUI magazin, pus pe un om din magazinul nostru: nu are voie sa deschida nimic. */
  const rolStrain = await rolNou(b, { business_id: altMagazin, nume: "Tot, dar al altui magazin", permisiuni: [...PERMISIUNI] });
  await membruNou(b, magazin, CU_ROL_STRAIN, rolStrain);
  const rolPropriu = await rolNou(b, { business_id: magazin, nume: "Statistici și SMS", permisiuni: ["panou.vede", "statistici.vede", "sms.vede", "sms.trimite"] });
  await membruNou(b, magazin, CU_ROL_PROPRIU, rolPropriu);
  /* Administrator, dar in CELALALT magazin. */
  await membruNou(b, altMagazin, DIN_ALT_MAGAZIN, administrator);
  return { b, magazin, altMagazin };
}

const trecePoarta = async (s: Scena, om: string, magazin: string, cerinta: Cerinta): Promise<boolean> =>
  (await magazinulMeuSauNimic(client(s.b), om, magazin, cerinta)).data !== null;

// ───────────────────────────── regula de trecere (pura) ─────────────────────────────

test("regula de trecere: proprietarul trece de orice; un membru, de ce are in rol", () => {
  const proprietar: Calitate = { fel: "proprietar" };
  const membru: Calitate = { fel: "membru", rol: { id: "r", cheie: null, nume: "R" }, permisiuni: ["comenzi.vede", "comenzi.awb"] };
  for (const c of [DOAR_PROPRIETARUL, ORICE_MEMBRU, "echipa.administreaza", ["sms.trimite"]] as Cerinta[]) assert.equal(trece(proprietar, c), true);

  assert.equal(trece(membru, "comenzi.vede"), true);
  assert.equal(trece(membru, "comenzi.editeaza"), false);
  assert.equal(trece(membru, ORICE_MEMBRU), true, "orice membru activ, cu orice rol");
  assert.equal(trece(membru, DOAR_PROPRIETARUL), false, "nici macar un administrator nu e proprietar");
  /* O lista = oricare dintre ele. */
  assert.equal(trece(membru, ["produse.vede", "comenzi.awb"]), true);
  assert.equal(trece(membru, ["produse.vede", "clienti.vede"]), false);
  assert.equal(trece(membru, []), false, "o lista goala nu deschide nimic unui membru");
  /* Un rol fara nicio permisiune e tot membru: vede cadrul, nimic altceva. */
  const gol: Calitate = { fel: "membru", rol: { id: "g", cheie: null, nume: "Gol" }, permisiuni: [] };
  assert.equal(trece(gol, ORICE_MEMBRU), true);
  assert.equal(trece(gol, "panou.vede"), false);

  assert.equal(areVoie(null, ORICE_MEMBRU), false, "fara calitate (strain) nu e voie la nimic");
  assert.equal(areVoie(undefined, "comenzi.vede"), false);
  assert.equal(areVoie(membru, "comenzi.awb"), true);
});

test("fapta sau vedere: in jurnal ajung doar faptele, cu permisiunea pe care omul chiar o are", () => {
  assert.equal(eFapta("comenzi.vede"), false);
  assert.equal(eFapta("comenzi.editeaza"), true);
  assert.equal(eFapta(ORICE_MEMBRU), false);
  assert.equal(eFapta(DOAR_PROPRIETARUL), false, "faptele proprietarului din afara rolurilor se scriu cu detaliul lor, nu de poarta");
  /* O lista care lasa sa treaca si o vedere nu e sigur o fapta. */
  assert.equal(eFapta(VEDE_LISTARI), false);
  assert.equal(eFapta(SCHIMBA_LISTARI), true);
  assert.equal(eFapta(["comenzi.awb", "integrari.vede"]), false);

  const membru: Calitate = { fel: "membru", rol: { id: "r", cheie: null, nume: "R" }, permisiuni: ["comenzi.awb"] };
  assert.equal(permisiuneaFolosita(membru, ORICE_FAPTA_PE_COMENZI), "comenzi.awb", "nu prima din lista, ci prima pe care o are");
  assert.equal(permisiuneaFolosita({ fel: "proprietar" }, ORICE_FAPTA_PE_COMENZI), "comenzi.facturi");
  assert.equal(permisiuneaFolosita(membru, "comenzi.vede"), null);
  assert.deepEqual(permisiunileCerintei(ORICE_MEMBRU), []);
  assert.deepEqual(permisiunileCerintei("sms.vede"), ["sms.vede"]);
});

test("listele folosite de poarta si de harta bazei numesc doar permisiuni care exista", () => {
  const stiute = new Set<string>(PERMISIUNI);
  for (const [nume, lista] of Object.entries({
    VEDE_LISTARI, SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, SCRIE_COMENZI, ORICE_FAPTA_PE_COMENZI, INCARCA_FISIERE,
    VEDE_SETARI, EDITEAZA_VITRINA,
  })) {
    assert.ok(lista.length > 0, nume);
    for (const p of lista) assert.ok(stiute.has(p), `${nume}: „${p}” nu e o permisiune`);
    assert.equal(new Set(lista).size, lista.length, `${nume}: are dubluri`);
  }
  /* Facturarea automata o porneste orice scriere pe o comanda: aceleasi patru permisiuni cu care baza lasa scrierea. */
  assert.deepEqual([...ORICE_FAPTA_PE_COMENZI].sort(), [...SCRIE_COMENZI].sort());
});

test("⚠ starea unei comenzi: anularea si rambursarea cer `comenzi.anuleaza`, orice altceva `comenzi.editeaza`", () => {
  const veche = { stare: "confirmed", plata: "pending" };
  assert.equal(cerintaStariiComenzii({ stare: "shipped", plata: "pending" }, veche), "comenzi.editeaza");
  assert.equal(cerintaStariiComenzii({ stare: "cancelled", plata: "pending" }, veche), "comenzi.anuleaza");
  assert.equal(cerintaStariiComenzii({ stare: "refunded", plata: "pending" }, veche), "comenzi.anuleaza");
  assert.equal(cerintaStariiComenzii({ stare: "confirmed", plata: "refunded" }, veche), "comenzi.anuleaza", "si plata data inapoi e o rambursare");
  assert.equal(cerintaStariiComenzii({ stare: "confirmed", plata: "paid" }, veche), "comenzi.editeaza");
  /* O comanda DEJA anulata, careia i se schimba altceva: nu se anuleaza a doua oara. */
  assert.equal(cerintaStariiComenzii({ stare: "cancelled", plata: "paid" }, { stare: "cancelled", plata: "pending" }), "comenzi.editeaza");
  /* In masa nu se stie starea de dinainte: cea ceruta se socoteste schimbata. */
  assert.equal(cerintaStariiComenzii({ stare: "cancelled" }), "comenzi.anuleaza");
  assert.equal(cerintaStariiComenzii({ stare: "delivered" }), "comenzi.editeaza");
});

// ───────────────────────────── proprietarul si strainul ─────────────────────────────

test("⚠⚠ proprietarul trece de ORICE cerinta, cu o singura citire, ca pana la roluri", async () => {
  const s = await scena();
  for (const cerinta of [...PERMISIUNI, DOAR_PROPRIETARUL, ORICE_MEMBRU, SCHIMBA_LISTARI] as Cerinta[]) {
    const inainte = s.b.jurnal.length;
    const r = await magazinulMeu(client(s.b), PROPRIETAR, s.magazin, cerinta, "id, slug");
    assert.deepEqual(r.data, { id: s.magazin, slug: "al-proprietarului" }, String(cerinta));
    assert.equal(s.b.jurnal.length - inainte, 1, `${String(cerinta)}: proprietarul nu plateste nicio citire in plus`);
  }
});

test("⚠⚠ un strain, un om din ALT magazin si un membru cu identificatorul altui magazin nu trec de nimic", async () => {
  const s = await scena();
  for (const cerinta of [...PERMISIUNI, ORICE_MEMBRU, DOAR_PROPRIETARUL] as Cerinta[]) {
    assert.equal(await trecePoarta(s, STRAIN, s.magazin, cerinta), false, `strain: ${String(cerinta)}`);
    assert.equal(await trecePoarta(s, DIN_ALT_MAGAZIN, s.magazin, cerinta), false, `administrator in alt magazin: ${String(cerinta)}`);
    /* Administratorul magazinului nostru, cu identificatorul celuilalt magazin (trimis de mana in cerere). */
    assert.equal(await trecePoarta(s, membrul("administrator"), s.altMagazin, cerinta), false, `alt magazin: ${String(cerinta)}`);
  }
  /* Refuzul e raspunsul unui strain: `single` da eroarea de zero randuri, `maybeSingle` da nimic, fara eroare. */
  const cuRand = await magazinulMeu(client(s.b), STRAIN, s.magazin, "comenzi.vede");
  assert.equal(cuRand.data, null);
  assert.equal(cuRand.error?.code, "PGRST116");
  const sauNimic = await magazinulMeuSauNimic(client(s.b), STRAIN, s.magazin, "comenzi.vede");
  assert.deepEqual({ data: sauNimic.data, error: sauNimic.error }, { data: null, error: null });
});

// ───────────────────────────── matricea: rol × permisiune ─────────────────────────────

test("⚠⚠ MATRICEA: pentru fiecare rol de sistem si fiecare permisiune, poarta raspunde exact ce spune rolul", async () => {
  const s = await scena();
  let verificate = 0;
  for (const rol of ROLURI_DE_SISTEM) {
    const are = new Set<string>(rol.permisiuni);
    for (const p of PERMISIUNI) {
      const r = await magazinulMeu(client(s.b), membrul(rol.cheie), s.magazin, p, "id, slug");
      assert.equal(r.data !== null, are.has(p), `${rol.nume} · ${p}`);
      if (are.has(p)) assert.deepEqual(r.data, { id: s.magazin, slug: "al-proprietarului" }, "membrul primeste randul magazinului, cu coloanele cerute");
      else assert.equal(r.error?.code, "PGRST116", "refuzul arata ca raspunsul unui strain");
      verificate++;
    }
    /* Orice membru activ vede cadrul; niciunul nu e proprietar, nici administratorul. */
    assert.equal(await trecePoarta(s, membrul(rol.cheie), s.magazin, ORICE_MEMBRU), true, rol.nume);
    assert.equal(await trecePoarta(s, membrul(rol.cheie), s.magazin, DOAR_PROPRIETARUL), false, rol.nume);
  }
  assert.equal(verificate, ROLURI_DE_SISTEM.length * PERMISIUNI.length);
  assert.equal(verificate, 270, "5 roluri × 54 de permisiuni");
});

test("o lista trece cu ORICARE dintre permisiunile ei: cine lucreaza cu ce, pe marketplace-uri", async () => {
  const s = await scena();
  const cuCine = async (cerinta: Cerinta) => {
    const trec: string[] = [];
    for (const rol of ROLURI_DE_SISTEM) if (await trecePoarta(s, membrul(rol.cheie), s.magazin, cerinta)) trec.push(rol.cheie);
    return trec;
  };
  /* Listarile le schimba cine administreaza integrarile sau cine editeaza produse: nu si agentul sau operatorul. */
  assert.deepEqual(await cuCine(SCHIMBA_LISTARI), ["administrator", "manager", "responsabil-produse"]);
  /* Comenzile venite din marketplace-uri le vede cine vede comenzile sau integrarile. */
  assert.deepEqual(await cuCine(VEDE_COMENZI_DIN_AFARA), ["administrator", "manager", "agent-vanzari", "operator-comenzi"]);
  /* Cheile integrarilor: doar administratorul (managerul le vede, nu le schimba). */
  assert.deepEqual(await cuCine("integrari.administreaza"), ["administrator"]);
  assert.deepEqual(await cuCine("integrari.vede"), ["administrator", "manager"]);
  /* Banii inapoi la client: managerul da, agentul si operatorul nu. */
  assert.deepEqual(await cuCine("comenzi.anuleaza"), ["administrator", "manager"]);
  assert.deepEqual(await cuCine(ORICE_FAPTA_PE_COMENZI), ["administrator", "manager", "agent-vanzari", "operator-comenzi"]);
});

// ───────────────────────────── cine NU e membru, desi are un rand ─────────────────────────────

test("⚠⚠ un membru SUSPENDAT nu trece de nimic, nici de „orice membru”", async () => {
  const s = await scena();
  for (const cerinta of [...PERMISIUNI, ORICE_MEMBRU] as Cerinta[]) {
    assert.equal(await trecePoarta(s, SUSPENDAT, s.magazin, cerinta), false, String(cerinta));
  }
  assert.deepEqual(await calitateaDeMembru(client(s.b), SUSPENDAT, s.magazin), { fel: "fara" });
  /* Repus activ, trece pe loc: permisiunile se citesc din baza la fiecare cerere, nu se tin in sesiune. */
  s.b.schimba("membri_magazin", (r) => r.user_id === SUSPENDAT, { stare: "activ" });
  assert.equal(await trecePoarta(s, SUSPENDAT, s.magazin, "echipa.administreaza"), true);
  s.b.sterge("membri_magazin", (r) => r.user_id === SUSPENDAT);
  assert.equal(await trecePoarta(s, SUSPENDAT, s.magazin, ORICE_MEMBRU), false, "scos din echipa: nimic, de la urmatoarea cerere");
});

test("⚠⚠ un rol al ALTUI magazin nu deschide nimic, oricate permisiuni ar avea", async () => {
  const s = await scena();
  for (const cerinta of [...PERMISIUNI, ORICE_MEMBRU] as Cerinta[]) {
    assert.equal(await trecePoarta(s, CU_ROL_STRAIN, s.magazin, cerinta), false, String(cerinta));
  }
});

test("un rol PROPRIU al magazinului deschide exact permisiunile bifate in el", async () => {
  const s = await scena();
  const bifate = new Set(["panou.vede", "statistici.vede", "sms.vede", "sms.trimite"]);
  for (const p of PERMISIUNI) assert.equal(await trecePoarta(s, CU_ROL_PROPRIU, s.magazin, p), bifate.has(p), p);
  const { calitate } = await magazinulCuCalitate(client(s.b), CU_ROL_PROPRIU, s.magazin, "comenzi.vede");
  assert.ok(calitate && calitate !== "eroare" && calitate.fel === "membru");
  assert.equal(calitate.rol.cheie, null, "un rol propriu nu are cheie de sistem");
  assert.equal(calitate.rol.nume, "Statistici și SMS");
});

test("⚠ o permisiune scoasa din rol se pierde la urmatoarea cerere", async () => {
  const s = await scena();
  assert.equal(await trecePoarta(s, CU_ROL_PROPRIU, s.magazin, "sms.trimite"), true);
  s.b.schimba("roluri_magazin", (r) => r.nume === "Statistici și SMS", { permisiuni: ["panou.vede", "sms.vede"] });
  assert.equal(await trecePoarta(s, CU_ROL_PROPRIU, s.magazin, "sms.trimite"), false);
  assert.equal(await trecePoarta(s, CU_ROL_PROPRIU, s.magazin, "sms.vede"), true);
});

// ───────────────────────────── calitatea, citirile, „nu stiu” ─────────────────────────────

test("poarta spune si in ce calitate a gasit omul: proprietar, membru, sau nimic", async () => {
  const s = await scena();
  const calitatea = async (om: string, cerinta: Cerinta) => (await magazinulCuCalitate(client(s.b), om, s.magazin, cerinta)).calitate;
  assert.deepEqual(await calitatea(PROPRIETAR, "comenzi.vede"), { fel: "proprietar" });
  assert.equal(await calitatea(STRAIN, "comenzi.vede"), null);
  /* Membru FARA permisiunea ceruta: fara magazin in raspuns, dar calitatea e de membru („lucreaza aici, n-are voie la asta”). */
  const operator = await magazinulCuCalitate(client(s.b), membrul("operator-comenzi"), s.magazin, "sms.trimite");
  assert.equal(operator.raspuns.data, null);
  assert.ok(operator.calitate && operator.calitate !== "eroare" && operator.calitate.fel === "membru");
  assert.equal(operator.calitate.rol.cheie, "operator-comenzi");
  /* Cu cerinta „doar proprietarul”, calitatea de membru nici nu se mai citeste. */
  const inainte = s.b.jurnal.length;
  assert.equal(await calitatea(membrul("administrator"), DOAR_PROPRIETARUL), null);
  assert.equal(s.b.jurnal.length - inainte, 1, "o singura citire: e proprietar sau nu");
});

test("un membru costa trei citiri: e proprietar? apoi randul lui si magazinul, deodata", async () => {
  const s = await scena();
  const inainte = s.b.jurnal.length;
  await magazinulMeu(client(s.b), membrul("manager"), s.magazin, "produse.vede");
  assert.deepEqual(s.b.jurnal.slice(inainte), [
    { tabel: "businesses", operatie: "select" },
    { tabel: "membri_magazin", operatie: "select" },
    { tabel: "businesses", operatie: "select" },
  ]);
});

test("⚠⚠ „nu stiu” nu deschide nimic: o baza care nu raspunde nu lasa pe nimeni sa treaca", async () => {
  const s = await scena();
  /* Citirea de proprietar cade: eroarea se da mai departe, fara drumul de membru. */
  s.b.cade("businesses", "select");
  const r1 = await magazinulMeuSauNimic(client(s.b), membrul("administrator"), s.magazin, "comenzi.vede");
  assert.equal(r1.data, null);
  assert.ok(r1.error, "eroarea bazei nu se ascunde sub „nu ai voie”");

  /* Citirea randului de membru cade: administratorul nu trece, iar calitatea e „nu stiu”, nu „strain”. */
  s.b.cade("membri_magazin", "select");
  const r2 = await magazinulCuCalitate(client(s.b), membrul("administrator"), s.magazin, "comenzi.vede");
  assert.equal(r2.raspuns.data, null);
  assert.equal(r2.calitate, "eroare");
});

test("magazinul NUMIT de o cerere: un membru isi numeste magazinul; fara nume se cauta doar printre ale lui", async () => {
  const s = await scena();
  const manager = membrul("manager");
  assert.deepEqual(await magazinulNumit(client(s.b), manager, s.magazin, "produse.vede"), { fel: "gasit", magazin: { id: s.magazin } });
  assert.deepEqual(await magazinulNumit(client(s.b), manager, s.magazin, "integrari.administreaza"), { fel: "strain" }, "fara permisiune, ca un strain");
  assert.deepEqual(await magazinulNumit(client(s.b), manager, s.altMagazin, "produse.vede"), { fel: "strain" });
  /* Un cont care e doar membru n-are niciun magazin AL LUI: fara nume nu primeste unul ghicit. */
  assert.deepEqual(await magazinulNumit(client(s.b), manager, undefined, "produse.vede"), { fel: "fara-magazin" });
});

// ───────────────────────────── jurnalul ─────────────────────────────

test("⚠ in jurnal ajung FAPTELE trecute de poarta, cu omul, magazinul, permisiunea si rolul; vederile si refuzurile nu", async () => {
  const s = await scena();
  const db = client(s.b);
  fapte.length = 0;

  await magazinulMeu(db, membrul("operator-comenzi"), s.magazin, "comenzi.vede");          // vedere
  await magazinulMeu(db, membrul("operator-comenzi"), s.magazin, ORICE_MEMBRU);            // cadrul
  await magazinulMeu(db, membrul("operator-comenzi"), s.magazin, "produse.sterge");        // refuzat
  await magazinulMeu(db, STRAIN, s.magazin, "comenzi.editeaza");                           // strain
  assert.equal(fapte.length, 0);

  await magazinulMeu(db, membrul("operator-comenzi"), s.magazin, "comenzi.awb");
  await magazinulMeuSauNimic(db, membrul("operator-comenzi"), s.magazin, ORICE_FAPTA_PE_COMENZI);
  await magazinulMeu(db, PROPRIETAR, s.magazin, "produse.sterge");
  await magazinulMeu(db, PROPRIETAR, s.magazin, DOAR_PROPRIETARUL);
  assert.deepEqual(fapte.map((f) => [f.contId, f.magazinId === s.magazin, f.permisiune, f.rol?.cheie ?? null]), [
    [membrul("operator-comenzi"), true, "comenzi.awb", "operator-comenzi"],
    /* Dintr-o lista se noteaza prima permisiune pe care omul o are (operatorul are si facturi, prima din lista). */
    [membrul("operator-comenzi"), true, "comenzi.facturi", "operator-comenzi"],
    /* Fapta proprietarului ajunge si ea la scriitor (rol `null`); el hotaraste daca o scrie (magazin cu echipa, suport). */
    [PROPRIETAR, true, "produse.sterge", null],
  ]);
});

test("⚠ DESCHIDEREA unei pagini nu e o fapta: „magazinul curent” nu scrie in jurnal, nici cu o cerinta de fapta", async () => {
  const s = await scena();
  const db = client(s.b);
  fapte.length = 0;

  /* Editorul se deschide cu `EDITEAZA_VITRINA` (design SAU pagini): managerul are paginile si trece. */
  const editor = await magazinulCurentCu(db, membrul("manager"), s.magazin, EDITEAZA_VITRINA, "id");
  assert.equal(editor.data?.id, s.magazin, "poarta verifica la fel: managerul intra");
  /* „Produs nou” se deschide cu `produse.editeaza`; proprietarul trece si el fara urma. */
  assert.equal((await magazinulCurentCu(db, membrul("responsabil-produse"), s.magazin, "produse.editeaza", "id")).data?.id, s.magazin);
  assert.equal((await magazinulCurentCu(db, PROPRIETAR, s.magazin, "produse.editeaza", "id")).data?.id, s.magazin);
  /* Si refuzul ramane refuz: operatorul nu deschide editorul. */
  assert.equal((await magazinulCurentCu(db, membrul("operator-comenzi"), s.magazin, EDITEAZA_VITRINA, "id")).data, null);
  assert.equal(fapte.length, 0, "nimic in jurnal: prins in browser, deschiderea editorului scria „pagini.editeaza”");

  /* Aceeasi cerinta, pe drumul unei FAPTE (`magazinulMeu`), se scrie; cu `deschidere`, nu. */
  await magazinulMeu(db, membrul("manager"), s.magazin, EDITEAZA_VITRINA);
  await magazinulMeu(db, membrul("manager"), s.magazin, EDITEAZA_VITRINA, "id", { deschidere: true });
  await magazinulMeuSauNimic(db, PROPRIETAR, s.magazin, "produse.editeaza", "id", { deschidere: true });
  await magazinulCuCalitate(db, membrul("manager"), s.magazin, "pagini.editeaza", "id", { deschidere: true });
  assert.deepEqual(fapte.map((f) => [f.contId, f.permisiune]), [[membrul("manager"), "pagini.editeaza"]]);
});

test("⚠ poarta unei INTEGRARI: aceleasi raspunsuri, iar fapta ajunge la jurnal cu numele integrarii", async () => {
  const s = await scena();
  const db = client(s.b);
  const netopia = poartaIntegrarii("Netopia");
  fapte.length = 0;

  /* Aceleasi verificari ca poarta simpla: administratorul trece, operatorul si strainul nu. */
  assert.equal((await netopia.magazinulMeu(db, membrul("administrator"), s.magazin, "integrari.administreaza")).data?.id, s.magazin);
  assert.equal((await netopia.magazinulMeu(db, membrul("operator-comenzi"), s.magazin, "integrari.administreaza")).data, null);
  assert.equal((await netopia.magazinulMeuSauNimic(db, STRAIN, s.magazin, "integrari.administreaza")).data, null);
  /* Coloanele cerute ajung la fel la raspuns. */
  assert.equal((await netopia.magazinulMeuSauNimic(db, PROPRIETAR, s.magazin, "integrari.administreaza", "id, slug")).data?.slug, "al-proprietarului");
  assert.equal((await netopia.magazinulCuCalitate(db, membrul("manager"), s.magazin, "comenzi.anuleaza")).calitate !== null, true);
  const numit = await netopia.magazinulNumit(db, membrul("administrator"), s.magazin, "integrari.administreaza");
  assert.equal(numit.fel, "gasit");
  /* O vedere nu lasa urma nici pe poarta unei integrari; o deschidere de pagina, nici ea. */
  await netopia.magazinulMeu(db, membrul("administrator"), s.magazin, "integrari.vede");
  await netopia.magazinulMeu(db, membrul("administrator"), s.magazin, "integrari.administreaza", "id", { deschidere: true });

  assert.deepEqual(fapte.map((f) => [f.contId, f.permisiune, f.despre]), [
    [membrul("administrator"), "integrari.administreaza", "Netopia"],
    [PROPRIETAR, "integrari.administreaza", "Netopia"],
    /* Si celelalte fapte facute prin fisierul integrarii ii poarta numele: o rambursare prin Netopia. */
    [membrul("manager"), "comenzi.anuleaza", "Netopia"],
    [membrul("administrator"), "integrari.administreaza", "Netopia"],
  ]);

  /* Poarta simpla nu pune niciun nume, iar numele se poate da si la chemare (fisierele care tin mai multe integrari). */
  fapte.length = 0;
  await magazinulMeu(db, membrul("administrator"), s.magazin, "integrari.administreaza");
  await magazinulMeu(db, membrul("administrator"), s.magazin, "integrari.administreaza", undefined, { despre: "SMSO" });
  assert.deepEqual(fapte.map((f) => ("despre" in f ? f.despre : null)), [null, "SMSO"]);
});

test("un scriitor de jurnal care arunca nu opreste poarta; fara scriitor nu se scrie nimic", async () => {
  const s = await scena();
  puneScriitorulDeJurnal(() => { throw new Error("jurnalul a cazut"); });
  const r = await magazinulMeu(client(s.b), membrul("manager"), s.magazin, "produse.editeaza");
  assert.ok(r.data, "fapta trece, cu sau fara jurnal");

  puneScriitorulDeJurnal(null);
  fapte.length = 0;
  await magazinulMeu(client(s.b), membrul("manager"), s.magazin, "produse.editeaza");
  assert.equal(fapte.length, 0);
  puneScriitorulDeJurnal((f) => { fapte.push(f); });
});

test("recensamant: fiecare permisiune din matrice e ceruta de macar un rol, iar administratorul le are pe toate", () => {
  const cerute = new Set<Permisiune>(ROLURI_DE_SISTEM.flatMap((r) => [...r.permisiuni]));
  assert.deepEqual(PERMISIUNI.filter((p) => !cerute.has(p)), []);
  assert.deepEqual([...(ROLURI_DE_SISTEM.find((r) => r.cheie === "administrator")?.permisiuni ?? [])], [...PERMISIUNI]);
});
