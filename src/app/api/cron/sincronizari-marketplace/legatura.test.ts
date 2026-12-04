import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

/*
 * ═════════════════════════════════════════════════════════════════════════════
 * SINCRONIZARILE DE MARKETPLACE, PORNITE DEODATA: LEGATURA             (01.12.2026)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Purtarea (pornesc deodata, una stricata nu le opreste pe celelalte) e probata in `src/lib/cron/impreuna.test.ts`.
 * Aici se cere ca legatura sa fie cea buna: ruta comuna e programata, iar membrii ei NU mai sunt programati si
 * singuri. O trecere ramasa in amandoua locurile ar rula de doua ori pe minut, fara nicio eroare.
 */

const viu = (cale: string) =>
  readFileSync(cale, "utf8").replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const RUTA = "src/app/api/cron/sincronizari-marketplace/route.ts";
const CALE = "/api/cron/sincronizari-marketplace";
const MEMBRI = ["emag-sync", "gmc-sync", "trendyol-sync", "okazii-sync", "altex-sync", "baselinker-sync"] as const;

type Cron = { path: string; schedule: string };
const cronuri = () => (JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Cron[] }).crons;

test("⚠ ruta comuna e programata o singura data, in fiecare minut", () => {
  const ale = cronuri().filter((c) => c.path === CALE);
  assert.equal(ale.length, 1, "ruta comuna nu e programata, sau e programata de doua ori");
  assert.equal(ale[0].schedule, "* * * * *", "ritmul sincronizarilor s-a schimbat: fiecare isi socoteste pasii pe minut");
});

test("⚠ niciun membru nu mai e programat si singur: ar rula de doua ori pe minut", () => {
  const programate = new Set(cronuri().map((c) => c.path));
  for (const m of MEMBRI) {
    assert.equal(programate.has(`/api/cron/${m}`), false, `${m} e si in ruta comuna, si programat singur`);
  }
});

test("ruta porneste exact membrii stiuti, fiecare o data, cu cererea primita", () => {
  const sursa = viu(RUTA);
  const importate = [...sursa.matchAll(/import \{ GET as (\w+) \} from "\.\.\/([\w-]+)\/route";/g)];
  assert.deepEqual(importate.map((m) => m[2]).sort(), [...MEMBRI].sort(), "lista membrilor s-a schimbat fara ca proba sa stie");

  for (const [, functie, membru] of importate) {
    const chemari = sursa.split(`{ nume: "${membru}", ruleaza: () => ${functie}(req) }`).length - 1;
    assert.equal(chemari, 1, `${membru} nu e pornit exact o data, sub numele lui, cu cererea primita`);
  }
  /* Nimic altceva nu se strecoara in lista. */
  assert.equal((sursa.match(/\{ nume: "/g) ?? []).length, MEMBRI.length);
});

test("⚠ poarta cronului e INAINTEA oricarei treceri", () => {
  const sursa = viu(RUTA);
  const poarta = sursa.indexOf('if (!verificaCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });');
  const pornirea = sursa.indexOf("await ruleazaImpreuna([");
  assert.ok(poarta > 0, "ruta comuna nu mai verifica secretul cronului");
  assert.ok(pornirea > poarta, "trecerile pornesc inaintea verificarii");
  assert.match(sursa, /import \{ verificaCron \} from "@\/lib\/cron-auth";/);
});

test("fiecare membru exista inca, cu `GET`-ul si cu poarta lui (ruta comuna nu o inlocuieste)", () => {
  for (const m of MEMBRI) {
    const cale = `src/app/api/cron/${m}/route.ts`;
    assert.ok(existsSync(cale), `${cale} a disparut`);
    const sursa = viu(cale);
    assert.match(sursa, /export async function GET\(req: NextRequest\)/, `${m} nu mai exporta GET(req)`);
    assert.match(sursa, /verificaCron\(req\)/, `${m} nu-si mai verifica singur secretul`);
  }
});

test("⚠ limita rutei comune nu e sub limita niciunui membru", () => {
  const limita = (sursa: string) => {
    const m = sursa.match(/^export const maxDuration = (\d+);/m);
    return m ? Number(m[1]) : null;
  };
  const comuna = limita(viu(RUTA));
  assert.ok(comuna !== null, "ruta comuna nu-si mai spune limita");
  for (const m of MEMBRI) {
    /* Fara limita proprie, un membru mergea pe cea implicita a platformei: 300 de secunde. */
    const a = limita(viu(`src/app/api/cron/${m}/route.ts`)) ?? 300;
    assert.ok((comuna as number) >= a, `${m} avea ${a} s, iar ruta comuna are ${comuna} s: ar fi oprit mai devreme`);
  }
});

test("o trecere care arunca ajunge in jurnalul de erori, ca alarma critica", () => {
  const sursa = viu(RUTA);
  assert.match(sursa, /if \(r\.stare !== "aruncat"\) continue;/);
  assert.match(sursa, /action: "cron\/sincronizari-marketplace",/);
  assert.match(sursa, /severity: "critical",/);
  assert.match(sursa, /status: toateBine \? 200 : 500/, "o trecere cazuta nu se mai vede in codul raspunsului");
});
