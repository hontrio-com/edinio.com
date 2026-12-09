import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pictogramaDin, raspunsPictograma, tintaPictogramei, type CitirePictograma } from "./pictograma-magazin";
import { EXTENSII_STATICE, PICTOGRAME_DIN_OFICIU } from "@/lib/segmente-rezervate";

/*
 * `/favicon.ico` pe domeniul propriu al unui magazin (10.12.2026). Pana atunci se servea pictograma Edinio din
 * `public/`, iar Google o arata langa „esafe.ro”. Vezi `pictograma-magazin.ts` si proba proxy-ului.
 */

const CASCA = "https://edinio-cdn.com/logos/9fca/casca.png";
const SIGLA = "https://edinio-cdn.com/logos/9fca/sigla.webp";

function citire(r: { is_published?: boolean | null; logo_url?: string | null; favicon_url?: string | null }): CitirePictograma {
  return { eroare: false, rand: { is_published: true, logo_url: null, favicon_url: null, ...r } };
}

describe("pictogramaDin: pictograma din editor, altfel logo-ul", () => {
  test("pictograma din editor trece inaintea siglei", () => {
    assert.equal(pictogramaDin({ favicon_url: CASCA }, SIGLA), CASCA);
  });

  test("fara pictograma (lipsa, goala, doar spatii, alt tip): sigla", () => {
    for (const pc of [{}, { favicon_url: null }, { favicon_url: "" }, { favicon_url: "   " }, { favicon_url: 7 }, null, undefined, "text"]) {
      assert.equal(pictogramaDin(pc, SIGLA), SIGLA, JSON.stringify(pc));
    }
  });

  test("nici pictograma, nici sigla: nimic", () => {
    assert.equal(pictogramaDin({}, null), null);
    assert.equal(pictogramaDin({ favicon_url: " " }, " "), null);
    assert.equal(pictogramaDin(null, undefined), null);
  });
});

describe("tintaPictogramei: unde poate trimite redirectarea", () => {
  test("o adresa absoluta http(s) ramane cum e", () => {
    assert.equal(tintaPictogramei(CASCA), CASCA);
    assert.equal(tintaPictogramei("http://exemplu.ro/p.png"), "http://exemplu.ro/p.png");
  });

  test("o cale de la radacina (magazinele demo ale temelor) ramane relativa, cu interogarea ei", () => {
    assert.equal(tintaPictogramei("/teme/jupiter/favicon.png"), "/teme/jupiter/favicon.png");
    assert.equal(tintaPictogramei("/sigle/a.png?v=2"), "/sigle/a.png?v=2");
  });

  test("⚠ nicio adresa care ar intoarce cererea in aceeasi ruta, la nesfarsit", () => {
    for (const a of ["/favicon.ico", "/favicon.ico?v=3", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "https://esafe.ro/favicon.ico"]) {
      assert.equal(tintaPictogramei(a), null, a);
    }
  });

  test("refuzate: alte scheme, gazda fara schema, bara inversa, text oarecare", () => {
    for (const a of ["data:image/png;base64,AAAA", "javascript:alert(1)", "//strain.ro/p.png", "/\\strain.ro/p.png", "ftp://x.ro/p.png", "casca.png", ""]) {
      assert.equal(tintaPictogramei(a), null, a);
    }
  });
});

describe("raspunsPictograma", () => {
  test("magazin publicat cu pictograma: 307 catre ea, cu cache", () => {
    const r = raspunsPictograma(citire({ favicon_url: CASCA, logo_url: SIGLA }));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), CASCA);
    assert.match(r.headers.get("cache-control") ?? "", /max-age=\d+/);
  });

  test("doar sigla: 307 catre sigla, ca eticheta din pagina", () => {
    const r = raspunsPictograma(citire({ logo_url: SIGLA }));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), SIGLA);
  });

  test("⚠ fara nicio pictograma: 404, NU pictograma Edinio", () => {
    const r = raspunsPictograma(citire({}));
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("location"), null);
  });

  test("magazin nepublicat sau inexistent: 404", () => {
    for (const c of [citire({ is_published: false, favicon_url: CASCA }), citire({ is_published: null, favicon_url: CASCA }), { eroare: false, rand: null } as const]) {
      assert.equal(raspunsPictograma(c).status, 404);
    }
  });

  test("adresa refuzata: 404, nu o redirectare in bucla", () => {
    assert.equal(raspunsPictograma(citire({ favicon_url: "/favicon.ico" })).status, 404);
  });

  test("baza picata: 503 fara cache (nu se tine minte ca magazinul n-ar avea pictograma)", () => {
    const r = raspunsPictograma({ eroare: true });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("cache-control"), "no-store");
  });
});

test("fiecare cale din PICTOGRAME_DIN_OFICIU are ruta ei sub [slug], iar proxy-ul o vede ca fisier static", () => {
  assert.ok(PICTOGRAME_DIN_OFICIU.size >= 3);
  for (const cale of PICTOGRAME_DIN_OFICIU) {
    assert.ok(EXTENSII_STATICE.test(cale), `${cale}: fara extensie statica, ar ajunge la cautarea de slug pe platforma`);
    const ruta = join("src", "app", "(public)", "[slug]", cale.slice(1), "route.ts");
    assert.ok(existsSync(ruta), `lipseste ${ruta}: pe domeniul propriu rescrierea ar da in gol`);
    assert.match(readFileSync(ruta, "utf8"), /return raspunsPictogramaMagazin\(slug\);/);
  }
});
