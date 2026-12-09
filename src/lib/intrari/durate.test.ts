import assert from "node:assert/strict";
import { test, describe } from "node:test";
import fs from "node:fs";
import path from "node:path";

/**
 * PAZA RUTELOR API: CAT POATE TINE O FUNCTIE, CINE STA LA COADA SI CE NU SE FACE LA FIECARE APEL.
 *
 * ═══ ⚠⚠ DE CE (09.12.2026) ═══
 *
 * Pe 08.12 un val de ~100 de mii de notificari Google Merchant a sufocat baza (cazuta 5 minute), iar
 * functiile Vercel care o asteptau au costat 415 GB-ore de memorie in doua ore. Trei lucruri au facut din
 * val o paguba: fiecare notificare decripta configurarea TUTUROR magazinelor ca sa-si gaseasca magazinul,
 * nimic nu limita cate cereri asteapta deodata, iar o cerere agatata tinea functia pana la plafonul
 * platformei, 300 de secunde. Memoria `valul-gmc-a-dat-jos-baza-2026-12-08`.
 *
 * Probele de aici cad cand o ruta noua uita una dintre regulile de atunci, ca sa nu se mai intample la
 * nicio integrare, oricare ar fi ea:
 *   1. fiecare `route.ts` din `src/app/api` isi scrie `maxDuration` (rutele chemate de altii: cel mult 60);
 *   2. rutele cu volum chemate de altii (webhook, notificare, semnale din vitrina) stau in locurile
 *      instantei (`cuLoc` / `ocupaLoc` din `src/lib/intrari/locuri.ts`), sau au motivul scris aici; cele
 *      care raspund mereu 200 raspund 200 si peste plafon (`MEREU_200`);
 *   3. niciun filtru pe un camp dintr-o configurare pe care vederea `store_settings` o DECRIPTEAZA, in afara
 *      cronurilor: filtrul acela decripteaza fiecare rand al tabelului la fiecare apel.
 */

const RADACINA = process.cwd();
const API = path.join(RADACINA, "src", "app", "api");

function fisiere(dir: string, potrivire: (nume: string) => boolean): string[] {
  const iesire: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) iesire.push(...fisiere(p, potrivire));
    else if (potrivire(e.name)) iesire.push(p);
  }
  return iesire;
}

const relativ = (p: string) => path.relative(RADACINA, p).split(path.sep).join("/");

type Ruta = { ruta: string; fisier: string; text: string };
const RUTE: Ruta[] = fisiere(API, (n) => n === "route.ts").map((f) => ({
  ruta: relativ(f).replace(/^src\/app\/api\//, "").replace(/\/route\.ts$/, ""),
  fisier: relativ(f),
  text: fs.readFileSync(f, "utf8"),
}));

const durata = (text: string): number | null => {
  const m = /^export const maxDuration\s*=\s*(\d+)\s*;/m.exec(text);
  return m ? Number(m[1]) : null;
};

/** Rutele noastre, chemate de panou sau de programul cronurilor: nu le trimite nimeni valuri. */
const INTERNE = /^(admin|cron)\//;

/** Rute pe care le cheama altii (furnizori, procesatori, browserul cumparatorului dupa o plata). */
const CHEMATA_DE_ALTII = /(^|\/)(webhook|notificare|notify|callback|track|eveniment|intoarcere|return|aprobare|consimtamant)(\/|$)/;

/** Dintre ele, cele al caror volum il hotarasc altii: un val trimis de ei ajunge la noi intreg. */
const CU_VOLUM = /(^|\/)(webhook|notificare|notify|track|eveniment|consimtamant)(\/|$)/;

/** Rute chemate de altii care au nevoie de mai mult de 60 de secunde, cu motivul. */
const PESTE_60: Record<string, string> = {
  "stripe/webhook": "factura fiscala se emite in after(), iar SmartBill n-are limita de timp; taiata la mijloc, nu se mai emite",
};

/** Rute cu volum care NU stau in locurile instantei, cu motivul. */
const FARA_LOCURI: Record<string, string> = {
  "payu/notificare/[plata]": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "librapay/notificare": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "tbi/notificare/[jeton]": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "viva/notificare/[magazin]": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "egenius/notificare/[plata]": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "netopia/notify": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "revolut/webhook": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "stripe/connect/webhook": "plata: volumul e cat numarul de comenzi; o confirmare refuzata ar intarzia comanda",
  "stripe/webhook": "abonamentele Edinio: cateva evenimente pe zi; o plata refuzata ar intarzia ridicarea suspendarii",
};

describe("fiecare ruta API isi scrie plafonul de timp", () => {
  test("⚠ `export const maxDuration = <numar>;` in fiecare route.ts, intre 1 si 800 de secunde", () => {
    assert.ok(RUTE.length > 200, `doar ${RUTE.length} rute gasite: s-a mutat folderul?`);
    const fara = RUTE.filter((r) => durata(r.text) === null).map((r) => r.fisier);
    assert.deepEqual(fara, [],
      "Fara `maxDuration`, o cerere agatata (baza sau un furnizor care nu raspunde) tine functia 300 de secunde, cu "
      + "memoria platita tot timpul; intr-un val, asta inmulteste instantele. Scrie plafonul real al rutei.");
    const afara = RUTE.filter((r) => { const d = durata(r.text)!; return d < 1 || d > 800; }).map((r) => `${r.ruta}: ${durata(r.text)}`);
    assert.deepEqual(afara, []);
  });

  test("⚠ rutele chemate de altii au cel mult 60 de secunde, afara de cele cu motiv scris", () => {
    const peste = RUTE
      .filter((r) => !INTERNE.test(r.ruta) && CHEMATA_DE_ALTII.test(r.ruta) && durata(r.text)! > 60 && !(r.ruta in PESTE_60))
      .map((r) => `${r.ruta}: ${durata(r.text)}`);
    assert.deepEqual(peste, [],
      "O ruta pe care o cheama un furnizor nu are nevoie de minute: confirma primirea si lasa restul unui cron.");
    for (const r of Object.keys(PESTE_60)) assert.ok(RUTE.some((x) => x.ruta === r), `${r} nu mai exista: scoate-o din PESTE_60`);
  });
});

/**
 * Rutele care raspund DINADINS mereu 200, cu motivul scris in capul fiecareia. Un cod de eroare l-ar pune pe
 * expeditor sa reia, iar la unii reluarea e fara capat sau le opreste webhook-ul.
 */
const MEREU_200: Record<string, string> = {
  "google-merchant/webhook": "„so Google doesn't retry forever”; starea o reciteste cronul gmc-sync",
  "innoship/track": "hotararea proprietarului: un cod de eroare ar reface TOT lotul, la nesfarsit",
  "emag/webhook": "„un 5xx i-ar pune pe ei sa reincerce in bucla”; comanda o aduce cronul in cel mult un minut",
  "ty/webhook": "Trendyol reia la 5 minute si isi opreste singur webhook-ul dupa refuzuri repetate",
  "smso/webhook": "un raport de livrare reluat la nesfarsit n-ajuta pe nimeni",
  "notice/webhook": "„so notice.ro doesn't retry-storm us on our own errors”",
  "brevo/webhook": "„so Brevo never retry-storms us”",
  "mailchimp/webhook": "„so Mailchimp never retry-storms us”",
};

describe("rutele cu volum chemate de altii stau in locurile instantei", () => {
  test("⚠ fiecare webhook / notificare / semnal din vitrina foloseste `cuLoc` sau `ocupaLoc`, ori are motivul scris", () => {
    const fara = RUTE
      .filter((r) => !INTERNE.test(r.ruta) && CU_VOLUM.test(r.ruta) && !(r.ruta in FARA_LOCURI))
      .filter((r) => !/\b(cuLoc|ocupaLoc)\(/.test(r.text))
      .map((r) => r.ruta);
    assert.deepEqual(fara, [],
      "Fara plafon, un val trimis de furnizor ajunge intreg la baza, iar cererile care asteapta inmultesc instantele "
      + "Vercel (memorie platita). Inveleste POST-ul in `cuLoc(fel, maxim, ...)` din src/lib/intrari/locuri.ts.");
    for (const r of Object.keys(FARA_LOCURI)) assert.ok(RUTE.some((x) => x.ruta === r), `${r} nu mai exista: scoate-o din FARA_LOCURI`);
  });

  test("⚠ plafonul nu schimba raspunsul rutelor care raspund mereu 200: peste plafon tot 200, iar caderile nu devin 503", () => {
    /*
     * Pe 09.12.2026 plafonul a pus intai 503 peste tot, iar suita a prins doar Innoship si Brevo, din alte
     * motive. La Trendyol, refuzurile repetate i-ar fi oprit webhook-ul; la Google, o pana lunga ar fi adus
     * aceleasi notificari inapoi zile la rand. Proba asta tine hotararea fiecareia.
     */
    for (const [ruta, motiv] of Object.entries(MEREU_200)) {
      const r = RUTE.find((x) => x.ruta === ruta);
      assert.ok(r, `${ruta} nu mai exista: scoate-o din MEREU_200`);
      assert.match(r.text, /\bcuLoc\([\s\S]*?\{ plin: /, `${ruta}: peste plafon raspunde 503, desi ruta raspunde mereu 200 (${motiv})`);
      assert.doesNotMatch(r.text, /\braspunsAglomerat\(|status:\s*5\d\d/, `${ruta}: o cadere raspunde 5xx (${motiv})`);
    }
  });
});

/* ── filtre pe campuri din configurari decriptate ─────────────────────────── */

const BASELINE = fs.readFileSync(path.join(RADACINA, "migrations", "000-schema-baseline.sql"), "utf8");
const DECRIPTATE = new Set([...BASELINE.matchAll(/privat\.decripteaza_config\(([a-z_]+), '\{/g)].map((m) => m[1]));

/** Unde un astfel de filtru e ingaduit, cu motivul: ruleaza o data pe rulare de cron, nu la fiecare cerere. */
const FILTRE_INGADUITE: Record<string, string> = {
  "src/lib/emag/propagare.ts": "`propagariNeterminate`, chemata doar de cronul emag-sync",
  "src/lib/saga/server.ts": "`magazineCuTrimitereAutomata`, chemata doar de cronul saga-export",
  "src/lib/google-merchant/magazinele-contului.ts": "cautarea tinuta minte 5 minute pe instanta, pentru webhook",
};

describe("niciun filtru pe un camp dintr-o configurare decriptata, la fiecare apel", () => {
  test("lista coloanelor decriptate se citeste din baseline", () => {
    assert.ok(DECRIPTATE.size > 40, `doar ${DECRIPTATE.size} coloane decriptate gasite in baseline`);
    for (const c of ["google_merchant_config", "brevo_config", "mailchimp_config", "notice_config", "innoship_config"]) {
      assert.ok(DECRIPTATE.has(c), `${c} nu mai e decriptata de vedere?`);
    }
  });

  test("⚠ `.eq(\"<coloana>->>camp\")` si rudele lui stau doar in cronuri si in cautarile tinute minte", () => {
    const FILTRU = /\.(eq|neq|filter|not|is|in|like|ilike|gt|gte|lt|lte|or|match|contains)\(\s*["'`][^"'`]*?\b([a-z_]+_config)->>/g;
    const gasite: string[] = [];
    for (const f of fisiere(path.join(RADACINA, "src"), (n) => /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n))) {
      const r = relativ(f);
      if (r.startsWith("src/app/api/cron/") || r in FILTRE_INGADUITE) continue;
      const text = fs.readFileSync(f, "utf8");
      for (const m of text.matchAll(FILTRU)) {
        if (DECRIPTATE.has(m[2])) gasite.push(`${r}: ${m[0].replace(/\s+/g, " ")}`);
      }
    }
    assert.deepEqual(gasite, [],
      "`store_settings` e o vedere care decripteaza: filtrul pe un camp din configurare decripteaza configurarea "
      + "FIECARUI magazin, la fiecare apel. Asa a cazut baza pe 08.12. Foloseste o cautare tinuta minte "
      + "(src/lib/intrari/magazinul-secretului.ts, src/lib/google-merchant/magazinele-contului.ts) sau o amprenta "
      + "intr-o coloana necriptata (ca `themarketer_chei`).");
    for (const f of Object.keys(FILTRE_INGADUITE)) assert.ok(fs.existsSync(path.join(RADACINA, f)), `${f} nu mai exista`);
  });
});
