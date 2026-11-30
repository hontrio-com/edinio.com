import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { client } from "@/lib/abonament/baza-de-proba";
import { scenaEchipei } from "./baza-de-proba";
import { echipaMagazinuluiPentruAdmin, locurileContuluiPentruAdmin } from "./pentru-admin";

/*
 * ECHIPA IN PANOUL DE ADMIN (etapa E8 din docs/magazine-si-roluri/PLAN.md): cine lucreaza intr-un magazin si in ce
 * magazine lucreaza un om, citite pe o baza in memorie, plus legarea lor in cele doua pagini de Admin.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");
const ACUM = new Date("2026-12-01T10:00:00Z");

test("echipa unui magazin: fiecare om cu numele, adresa, rolul si starea lui; activii intai", async () => {
  const s = await scenaEchipei();
  const db = client(s.baza) as never;
  s.baza.schimba("membri_magazin", (r) => r.user_id === s.om.manager, { stare: "suspendat" });

  const echipa = await echipaMagazinuluiPentruAdmin(db, s.magazin, s.adrese, ACUM);
  assert.ok(echipa);
  assert.equal(echipa.membri.length, 6);
  assert.equal(echipa.membri[echipa.membri.length - 1].id, s.om.manager, "suspendatul e la coada");
  assert.equal(echipa.membri[echipa.membri.length - 1].stare, "suspendat");
  const administrator = echipa.membri.find((m) => m.id === s.om.administrator);
  assert.deepEqual(
    { nume: administrator?.nume, email: administrator?.email, rol: administrator?.rol, stare: administrator?.stare },
    { nume: "Om Administrator", email: "administrator@proba.test", rol: "Administrator", stare: "activ" },
  );
  assert.equal(echipa.membri.find((m) => m.id === s.om.sef)?.rol, "Șef de echipă", "si rolurile proprii isi arata numele");
  /* Proprietarul nu e membru: pagina de Admin il arata separat. */
  assert.equal(echipa.membri.some((m) => m.id === s.proprietar), false);
  assert.equal(echipa.invitatiiCareAsteapta, 0);
});

test("invitatiile care asteapta: doar cele neacceptate, neretrase si inca valabile", async () => {
  const s = await scenaEchipei();
  const db = client(s.baza) as never;
  const invitatie = (email: string, peste: Record<string, unknown>) => s.baza.from("invitatii_magazin").insert({
    business_id: s.magazin, email, rol_id: s.rol.manager, amprenta_jeton: `amprenta-${email}`,
    expira_la: "2026-12-05T00:00:00Z", ...peste,
  });
  await invitatie("asteapta@proba.test", {});
  await invitatie("expirata@proba.test", { expira_la: "2026-11-20T00:00:00Z" });
  await invitatie("acceptata@proba.test", { acceptata_la: "2026-11-30T00:00:00Z" });
  await invitatie("retrasa@proba.test", { revocata_la: "2026-11-30T00:00:00Z" });
  assert.equal((await echipaMagazinuluiPentruAdmin(db, s.magazin, s.adrese, ACUM))?.invitatiiCareAsteapta, 1);
  /* Un magazin fara echipa: lista goala, nu „nu stiu”. */
  const gol = await echipaMagazinuluiPentruAdmin(db, s.altMagazin, s.adrese, ACUM);
  assert.deepEqual(gol, { membri: [], invitatiiCareAsteapta: 0 });
});

test("in ce magazine lucreaza un om: magazinele altora, cu rolul lui in fiecare", async () => {
  const s = await scenaEchipei();
  const db = client(s.baza) as never;
  /* Managerul lucreaza si in magazinul vecinului, cu rolul propriu al aceluia. */
  await s.baza.from("membri_magazin").insert({ business_id: s.altMagazin, user_id: s.om.manager, rol_id: s.rolStrain, stare: "suspendat" });

  const locuri = await locurileContuluiPentruAdmin(db, s.om.manager);
  assert.equal(locuri?.length, 2);
  assert.deepEqual(locuri?.map((l) => [l.magazin, l.rol, l.stare]).sort(), [
    ["Casa Probei", "Manager", "activ"],
    [locuri?.find((l) => l.magazinId === s.altMagazin)?.magazin, "Rolul vecinului", "suspendat"],
  ].sort());
  /* Proprietarul nu e membru nicaieri: magazinele LUI stau in alt card. */
  assert.deepEqual(await locurileContuluiPentruAdmin(db, s.proprietar), []);
});

test("⚠ o citire cazuta e „nu stiu”, nu „n-are echipa”", async () => {
  const s = await scenaEchipei();
  const db = client(s.baza) as never;
  s.baza.cade("membri_magazin", "select");
  assert.equal(await echipaMagazinuluiPentruAdmin(db, s.magazin, s.adrese, ACUM), null);
  s.baza.cade("membri_magazin", "select");
  assert.equal(await locurileContuluiPentruAdmin(db, s.om.manager), null);
});

test("paginile de Admin citesc echipa si o dau cardurilor lor", () => {
  const magazin = sursa("src/app/(admin)/admin/magazine/[id]/page.tsx");
  assert.match(magazin, /const echipa = await echipaMagazinuluiPentruAdmin\(admin, business\.id, adreseleDinAutentificare\(admin\)\);/);
  assert.match(magazin, /echipa=\{echipa\}/);
  const utilizator = sursa("src/app/(admin)/admin/utilizatori/[id]/page.tsx");
  assert.match(utilizator, /locurileContuluiPentruAdmin\(admin, id\)/);
  assert.match(utilizator, /locuriInEchipe=\{locuriInEchipe\}/);
  /* Cardurile spun si „nu stiu”: `null` nu se deseneaza ca o echipa goala. */
  assert.match(sursa("src/components/admin/AdminBusinessDetailClient.tsx"), /echipa === null \?/);
  assert.match(sursa("src/components/admin/AdminUserDetail.tsx"), /locuriInEchipe === null \?/);
});
