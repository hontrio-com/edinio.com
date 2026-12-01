import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  emailFirstOrder, emailInactive14d, emailInactive7d, emailMilestone, emailMilestone10, emailNoOrders, emailNoProducts,
  emailOnboardingHelp, emailOnboardingLastChance, emailOnboardingNotStarted, emailOnboardingStuck, emailReactivate3d,
  emailReactivate7d, emailStoreOffline, emailTrialExpired, emailTrialExpires1d, emailTrialExpires3d, emailTrialTips,
} from "@/lib/email-automations";
import { UrmaTrimiterilor } from "./urma";

/*
 * URMA E-MAILURILOR AUTOMATE CAND UN MAGAZIN ISI SCHIMBA PROPRIETARUL (01.12.2026).
 *
 * La prima mutare de proprietate din productie (doua magazine adunate pe contul celui de-al treilea), functia din
 * baza muta urmele magazinului la noul proprietar numai daca acesta nu avea deja aceeasi cheie. Unicitatea e pe
 * (cont, cheie), iar randurile de dinainte de etapa E4 au cheia simpla: `milestone_10` al magazinului mutat se ciocnea
 * cu `milestone_10` al magazinului pe care noul proprietar il avea deja si ramanea in urma. Cronul de la ora urmatoare
 * nu l-ar mai fi gasit si i-ar fi trimis „primele 10 comenzi” pentru un magazin cu 387.
 *
 * Acum (`migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql`):
 *   - urma unui e-mail despre MAGAZIN trece la noul proprietar; daca s-ar ciocni, trece cu cheia pe magazin;
 *   - urma unui e-mail despre OM ramane a omului care l-a primit.
 * Functia traieste in baza si se probeaza acolo (`scripts/tests/proba-echipa.sql`, plus repetitia pe baza goala). Aici
 * se tin cele doua lucruri pe care ea se sprijina si pe care le-ar putea strica o schimbare din COD: cum citeste codul
 * un rand trecut cu cheia pe magazin si care e-mailuri sunt „despre om”.
 */

const M_VECHI = "00000000-0000-4000-8000-000000000001";
const M_MUTAT = "00000000-0000-4000-8000-000000000002";
const M_ALTUL = "00000000-0000-4000-8000-000000000003";

test("⚠⚠ randul ramas pe fostul proprietar NU tine loc: noului proprietar i s-ar fi trimis e-mailul inca o data", () => {
  /* Starea pe care o lasa functia veche: urma magazinului mutat e tot pe fostul proprietar. */
  const urma = new UrmaTrimiterilor([
    { user_id: "nou", business_id: M_VECHI, email_key: "milestone_10" },
    { user_id: "fost", business_id: M_MUTAT, email_key: "milestone_10" },
  ]);
  assert.equal(urma.trimis("nou", M_MUTAT, "milestone_10"), false, "de aici venea e-mailul trimis a doua oara");
});

test("un rand trecut cu cheia pe magazin e citit ca „trimis, pentru acel magazin”, si doar pentru el", () => {
  /* Starea pe care o lasa functia de acum. */
  const urma = new UrmaTrimiterilor([
    { user_id: "nou", business_id: M_VECHI, email_key: "milestone_10" },
    { user_id: "nou", business_id: M_MUTAT, email_key: `milestone_10#${M_MUTAT}` },
    { user_id: "nou", business_id: M_MUTAT, email_key: "milestone_50" },
  ]);
  assert.equal(urma.trimis("nou", M_MUTAT, "milestone_10"), true, "ciocnirea, trecuta cu cheia pe magazin");
  assert.equal(urma.trimis("nou", M_MUTAT, "milestone_50"), true, "fara ciocnire, trecuta cu cheia ei");
  assert.equal(urma.trimis("nou", M_VECHI, "milestone_10"), true, "randul lui de dinainte e tot al magazinului lui");
  assert.equal(urma.trimis("nou", M_VECHI, "milestone_50"), false, "magazinul lui de dinainte n-a primit ce a primit cel mutat");
  assert.equal(urma.trimis("nou", M_ALTUL, "milestone_10"), false, "un al treilea magazin isi primeste e-mailul lui");
});

test("urma unui e-mail despre OM, lasata fostului proprietar fara magazin, nu-i ia noului proprietar e-mailul lui", () => {
  const urma = new UrmaTrimiterilor([
    { user_id: "fost", business_id: null, email_key: "inactive_14d" },
    { user_id: "nou", business_id: M_VECHI, email_key: "inactive_7d" },
  ]);
  assert.equal(urma.trimis("fost", null, "inactive_14d"), true, "fostul proprietar chiar l-a primit");
  assert.equal(urma.trimis("nou", null, "inactive_14d"), false, "noul proprietar nu: mutata cu magazinul, urma i l-ar fi luat");
});

// ───────────────────────────── care e-mailuri sunt despre om ─────────────────────────────

const DESPRE_OM = [
  emailOnboardingNotStarted(""), emailOnboardingStuck("", "plan"), emailOnboardingHelp(""), emailOnboardingLastChance(""),
  emailInactive7d("", ""), emailInactive14d("", ""),
];
const DESPRE_MAGAZIN = [
  emailTrialTips("", "", M_MUTAT), emailNoProducts("", "", M_MUTAT), emailNoOrders("", "", M_MUTAT),
  emailTrialExpires3d("", "", M_MUTAT), emailTrialExpires1d("", "", M_MUTAT), emailTrialExpired("", "", M_MUTAT),
  emailFirstOrder("", "", "1", "", 1, M_MUTAT), emailMilestone10("", "", M_MUTAT), emailMilestone("", "", 50, M_MUTAT),
  emailMilestone("", "", 100, M_MUTAT), emailReactivate3d("", "", M_MUTAT), emailReactivate7d("", "", M_MUTAT),
  emailStoreOffline("", "", M_MUTAT),
];
const PREFIXE_DE_OM = ["onboarding_", "inactive_"];
const eDeOm = (cheie: string) => PREFIXE_DE_OM.some((p) => cheie.startsWith(p));

test("⚠ prefixele din baza despart exact e-mailurile despre om de cele despre magazin", () => {
  for (const e of DESPRE_OM) assert.ok(eDeOm(e.key), `${e.key} e despre om, dar nu poarta un prefix de om: ar pleca odata cu magazinul`);
  for (const e of DESPRE_MAGAZIN) assert.ok(!eDeOm(e.key), `${e.key} e despre magazin, dar poarta un prefix de om: ar ramane in urma`);
});

test("⚠ cronul trimite FARA magazin exact e-mailurile despre om; un e-mail nou trebuie asezat intr-una dintre liste", () => {
  const cron = readFileSync("src/lib/emailuri-automate/rulare.ts", "utf8").replace(/\r\n/g, "\n");
  /* Fiecare trimitere, cu constructorul e-mailului ei: `const e = emailX(...)` urmat de `trimiteOData(profile.id, <magazin>, ...)`. */
  const trimiteri = [...cron.matchAll(/const (e\d*) = (email[A-Za-z0-9]+)\([^;]*;\s*await trimiteOData\(profile\.id, ([a-z.]+|null), [^,]+, \1\b/g)]
    .map((m) => ({ constructor: m[2], magazin: m[3] }));
  /* „Magazin oprit” isi construieste e-mailul chiar in apel. */
  assert.match(cron, /await trimiteOData\(profile\.id, biz\.id, email, emailStoreOffline\(/);
  /* 4 de inscriere, 8 de proba si reactivare, 2 de inactivitate, 3 praguri de comenzi, prima comanda; plus „magazin oprit”. */
  assert.equal(trimiteri.length, 18, `am gasit ${trimiteri.length} trimiteri: proba nu mai vede codul cronului`);

  const faraMagazin = [...new Set(trimiteri.filter((t) => t.magazin === "null").map((t) => t.constructor))].sort();
  assert.deepEqual(faraMagazin, [
    "emailInactive14d", "emailInactive7d", "emailOnboardingHelp", "emailOnboardingLastChance", "emailOnboardingNotStarted",
    "emailOnboardingStuck",
  ], "un e-mail trimis fara magazin e despre OM: cheia lui trebuie sa poarte un prefix din `PREFIXE_DE_OM`, iar functia din baza sa-l stie");
  const cuMagazin = new Set(trimiteri.filter((t) => t.magazin !== "null").map((t) => t.constructor));
  for (const nume of faraMagazin) assert.ok(!cuMagazin.has(nume), `${nume} se trimite si cu magazin, si fara`);
});

test("⚠ functia din baza: omul isi pastreaza urmele, magazinul si le ia pe ale lui, iar ciocnirea trece cu cheia pe magazin", () => {
  const sql = readFileSync("migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql", "utf8").replace(/\r\n/g, "\n");
  const functie = sql.slice(sql.indexOf("create or replace function public.muta_proprietatea_magazinului("));
  const DE_OM = PREFIXE_DE_OM.map((p) => `starts_with(e.email_key, '${p}')`);

  /* 1. urmele despre om raman ale lui si se desprind de magazin */
  assert.ok(functie.includes(`update public.email_automations e set business_id = null
   where e.business_id = p_magazin and e.user_id = p_de_la
     and (${DE_OM.join(" or ")});`), "urmele despre om nu se mai desprind de magazinul dat");
  /* 2. urmele despre magazin trec, cat nu se ciocnesc */
  const NU_DE_OM = DE_OM.map((d) => `not ${d}`).join(" and ");
  assert.ok(functie.includes(`update public.email_automations e set user_id = p_catre
   where e.business_id = p_magazin and e.user_id = p_de_la
     and ${NU_DE_OM}
     and not exists (
       select 1 from public.email_automations x where x.user_id = p_catre and x.email_key = e.email_key
     );`), "mutarea urmelor despre magazin nu mai are forma stiuta");
  /* 3. cele ciocnite trec cu cheia pe magazin, in forma pe care o desface `urma.ts` */
  assert.ok(functie.includes(`set user_id = p_catre, email_key = e.email_key || '#' || p_magazin::text
   where e.business_id = p_magazin and e.user_id = p_de_la
     and ${NU_DE_OM}
     and position('#' in e.email_key) = 0`), "ciocnirea nu mai trece cu cheia pe magazin");
  /* Ordinea: intai desprinderea celor despre om, apoi mutarea, apoi ciocnirile. */
  const iOm = functie.indexOf("set business_id = null");
  const iMutare = functie.indexOf("update public.email_automations e set user_id = p_catre");
  const iCiocnire = functie.indexOf("set user_id = p_catre, email_key = e.email_key || '#' || p_magazin::text");
  assert.ok(iOm > 0 && iMutare > iOm && iCiocnire > iMutare);
  /* Nicio bara inversa: fisierul trece prin conector, unde barele se pierd pe drum. */
  assert.equal(sql.includes(String.fromCharCode(92)), false, "migratia contine o bara inversa");
});

test("⚠ functia din baza: contul ramas fara nimic nu mai tine clientul de plata al unui abonament care e al altcuiva", () => {
  const sql = readFileSync("migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql", "utf8").replace(/\r\n/g, "\n");
  const functie = sql.slice(
    sql.indexOf("create or replace function public.aduce_planul_contului_la_zi("),
    sql.indexOf("create or replace function public.muta_proprietatea_magazinului("),
  );
  assert.ok(functie.includes(`update public.users_profile u
         set stripe_customer_id = null
       where u.id = p_cont
         and u.stripe_customer_id is not null
         and exists (select 1 from public.abonamente_magazin m where m.stripe_customer_id = u.stripe_customer_id);`));
  /* Numai in ramura „contul nu are nimic”: un cont cu magazine isi ia clientul de la cel mai vechi magazin al lui. */
  const iNimic = functie.indexOf("if not found then\n      update public.users_profile u\n         set plan = 'free'");
  const iClient = functie.indexOf("set stripe_customer_id = null");
  const iIesire = functie.indexOf("return;\n    end if;\n  end if;", iNimic);
  assert.ok(iNimic > 0 && iClient > iNimic && iIesire > iClient, "golirea clientului a iesit din ramura contului fara nimic");
});
