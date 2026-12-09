import { strict as assert } from "node:assert";
import { test, describe, before, after } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";

/*
  ═══ PROXY-UL ADEVARAT, CU O BAZA DE PROBA ═══

  Invarianta SEO (03.09.2026): Edinio.com indexeaza numai continutul platformei.
  Storefront-urile merchant sunt noindex pe host-ul platformei si devin
  indexabile doar pe custom domain.

  Hotararea e probata in `indexare-pe-platforma.test.ts`. Dar hotararea buna,
  neaplicata, nu apara nimic: aici se ruleaza CHIAR `proxy()`, cu `NextRequest`
  adevarate, si se citeste antetul de pe raspunsul lui. Singurul lucru inlocuit
  e baza: un server HTTP local care vorbeste PostgREST atat cat il intreaba
  proxy-ul (`businesses` dupa `slug`, si dupa `custom_domain`). Asa proba vede
  si cate interogari se fac — deci si daca cache-ul chiar serveste a doua cerere.

  ⚠ Env-ul se pune INAINTE de a importa proxy-ul: clientii Supabase se fac la
  fiecare cerere din `process.env`, iar adresa bazei de proba se afla abia dupa
  ce serverul porneste.
*/

type Rand = { custom_domain: string | null; custom_domain_healthy: boolean | null; is_published: boolean };

/** Magazinele din baza de proba, dupa slug. */
const MAGAZINE: Record<string, Rand> = {
  "floraria-mea": { custom_domain: null, custom_domain_healthy: null, is_published: true },
  "cache-fara-domeniu": { custom_domain: null, custom_domain_healthy: null, is_published: true },
  "cu-domeniu": { custom_domain: "magazin-client.ro", custom_domain_healthy: true, is_published: true },
  "neverificat": { custom_domain: "proaspat.ro", custom_domain_healthy: null, is_published: true },
  "domeniu-mort": { custom_domain: "mort.ro", custom_domain_healthy: false, is_published: true },
  "nepublicat": { custom_domain: null, custom_domain_healthy: null, is_published: false },
  "nepublicat-cu-domeniu": { custom_domain: "nepublicat.ro", custom_domain_healthy: null, is_published: false },
  "baza-cazuta": { custom_domain: null, custom_domain_healthy: null, is_published: true },
};

/** Fiecare cerere primita de baza de proba: cale + interogare. */
const jurnal: string[] = [];
/** Cand e adevarat, baza raspunde 500 la orice. */
let bazaCazuta = false;

/** Numele si logo-ul din ecranul „in curand” (`domeniu_pentru_proxy`). */
const NUME: Record<string, string> = { "nepublicat-cu-domeniu": "Bijuterii <b>JH</b>" };

const baza = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://baza");
  jurnal.push(url.pathname + url.search);
  const json = (cod: number, corp: unknown) => {
    res.writeHead(cod, { "content-type": "application/json" });
    res.end(JSON.stringify(corp));
  };
  if (bazaCazuta) return json(500, { message: "baza a picat" });
  /*
   * ⚠ `domeniu_pentru_proxy` (security definer): intoarce si magazinele NEPUBLICATE.
   * Tabela de mai jos, citita cu cheia anonima, NU le intoarce, ca in baza adevarata.
   */
  if (url.pathname === "/rest/v1/rpc/domeniu_pentru_proxy") {
    let corp = "";
    for await (const bucata of req) corp += bucata;
    const lista: string[] = (JSON.parse(corp || "{}").p_domenii ?? []).slice(0, 4);
    return json(200, Object.entries(MAGAZINE)
      .filter(([, m]) => m.custom_domain && lista.includes(m.custom_domain))
      .map(([s, m]) => ({ slug: s, custom_domain: m.custom_domain, is_published: m.is_published, nume: NUME[s] ?? s, logo_url: null, culoare: "#a0522d" })));
  }
  if (url.pathname !== "/rest/v1/businesses") return json(404, { message: "ruta de proba necunoscuta" });

  const slug = url.searchParams.get("slug");
  const domenii = url.searchParams.get("custom_domain");
  if (slug?.startsWith("eq.")) {
    const m = MAGAZINE[slug.slice(3)];
    // `is_published=eq.true` e in interogare; baza de proba il respecta.
    const publicat = url.searchParams.get("is_published") === "eq.true";
    const randuri = m && (!publicat || m.is_published)
      ? [{ custom_domain: m.custom_domain, custom_domain_healthy: m.custom_domain_healthy }]
      : [];
    return json(200, randuri);
  }
  if (domenii?.startsWith("in.(")) {
    /*
     * ⚠⚠ Ca baza ADEVARATA: cheia anonima trece prin RLS-ul „Public can view published
     * businesses”, deci aici NU ies magazinele nepublicate. Baza de proba de dinainte le
     * intorcea, si asa a trecut defectul de pe `jhbijouxmagazin.ro` (25.09.2026).
     */
    const lista = domenii.slice(4, -1).split(",").map((d) => d.replace(/^"|"$/g, ""));
    const randuri = Object.entries(MAGAZINE)
      .filter(([, m]) => m.custom_domain && lista.includes(m.custom_domain) && m.is_published)
      .map(([s, m]) => ({ slug: s, custom_domain: m.custom_domain, is_published: m.is_published }));
    return json(200, randuri);
  }
  return json(200, []);
});

let proxy: (typeof import("./proxy"))["proxy"];
let NextRequest: (typeof import("next/server"))["NextRequest"];

before(async () => {
  await new Promise<void>((r) => baza.listen(0, "127.0.0.1", () => r()));
  const { port } = baza.address() as AddressInfo;
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "cheie-anonima-de-proba";
  ({ proxy } = await import("./proxy"));
  ({ NextRequest } = await import("next/server"));
});

after(async () => {
  await new Promise<void>((r) => baza.close(() => r()));
});

/** O cerere GET catre `url`, cu antetul `Host` luat din ea — asa cum ajunge la proxy. */
function cerere(url: string) {
  const u = new URL(url);
  return new NextRequest(url, { headers: { host: u.host } });
}

const robots = (r: Response) => r.headers.get("x-robots-tag");
const interogariMagazine = () =>
  jurnal.filter((p) => p.startsWith("/rest/v1/businesses") || p.startsWith("/rest/v1/rpc/domeniu_pentru_proxy")).length;

describe("vitrina servita pe www.edinio.com: fiecare ruta de sub /{slug} e noindex", () => {
  const CAI = [
    "/floraria-mea",
    "/floraria-mea/",
    "/floraria-mea/product/trandafiri",
    "/floraria-mea/magazin",
    "/floraria-mea/magazin/flori",
    "/floraria-mea/politici/retur",
    "/floraria-mea/despre-noi",
    "/floraria-mea/cautare?q=lalele",
    "/floraria-mea/o-ruta-scrisa-maine/x/y",
    /* ⚠ Slugul scris cu codificare procentuala: Next il decodifica si serveste
       aceeasi vitrina, deci si proxy-ul trebuie s-o recunoasca. Pana pe
       04.09.2026 segmentul brut `floraria%2Dmea` nu era gasit in baza si adresa
       iesea FARA antet. */
    "/floraria%2Dmea",
    "/floraria%2Dmea/product/trandafiri",
    "/%66loraria-mea",
  ];
  for (const cale of CAI) {
    test(`${cale} → X-Robots-Tag: noindex, follow`, async () => {
      const r = await proxy(cerere(`https://www.edinio.com${cale}`));
      assert.equal(r.status, 200, "vitrina trebuie servita, nu redirectata");
      assert.equal(robots(r), "noindex, follow");
      assert.equal(r.headers.get("location"), null);
    });
  }

  test("valoarea pastreaza `follow`: doar indexarea e oprita", async () => {
    const r = await proxy(cerere("https://www.edinio.com/floraria-mea"));
    assert.match(robots(r) ?? "", /\bnoindex\b/);
    assert.match(robots(r) ?? "", /\bfollow\b/);
    assert.doesNotMatch(robots(r) ?? "", /nofollow/);
  });

  test("baza e intrebata NUMAI dupa magazine publicate", async () => {
    await proxy(cerere("https://www.edinio.com/floraria-mea"));
    const ultima = jurnal.filter((p) => p.includes("slug=eq.floraria-mea")).at(-1) ?? "";
    assert.match(ultima, /is_published=eq\.true/, "interogarea nu filtreaza dupa is_published");
  });
});

describe("paginile platformei NU primesc noindex si nu intreaba baza", () => {
  /*
    ⚠ `/industrii/moda` A IESIT DIN LISTA pe 04.09.2026, si NU fiindca proba ar
    fi cazut — tocmai de asta merita spus.

    Proba judeca PROXY-UL, nu aplicatia: intreaba daca o cale a platformei trece
    fara `X-Robots-Tag` si fara sa interogheze baza de magazine. Dupa stergerea
    industriilor, `/industrii/moda` face exact asta — trece prin proxy — dar
    aplicatia din spate raspunde 410 cu `x-robots-tag: noindex`. Randul ar fi
    ramas VERDE afirmand, prin numele testului, ca adresa „ramane indexabila".

    Exact tiparul „proba care confirma ca SCRIE ceva, nu ca FACE ceva". Aici
    scapa mai usor: proba nu masoara statusul final, deci nu putea cadea.
    Se scoate, nu se repara: n-are ce cauta o adresa moarta intr-o lista de
    pagini vii. Ce se intampla CU ADEVARAT pe /industrii se probeaza in
    `src/app/industrii/route.test.ts`.
  */
  const CAI = ["/", "/preturi", "/contact", "/blog", "/blog/un-articol", "/blog/categorie/x", "/ajutor/setari/un-ghid",
    "/integrari", "/integrari/fan-courier", "/vs/shopify", "/termeni", "/cookies/setari", "/intrebari-frecvente"];
  for (const cale of CAI) {
    test(`${cale} ramane indexabila`, async () => {
      const inainte = interogariMagazine();
      const r = await proxy(cerere(`https://www.edinio.com${cale}`));
      assert.equal(r.status, 200);
      assert.equal(robots(r), null, `${cale} a primit X-Robots-Tag`);
      assert.equal(interogariMagazine(), inainte, `${cale} a facut o interogare de magazin degeaba`);
    });
  }
});

describe("ce NU e magazin nu e tratat ca vitrina", () => {
  test("un slug inexistent (404 al platformei) nu primeste antetul, nici din cache", async () => {
    const inainte = interogariMagazine();
    const r = await proxy(cerere("https://www.edinio.com/nu-exista-asa-ceva/product/x"));
    assert.equal(r.status, 200);
    assert.equal(robots(r), null);
    assert.equal(interogariMagazine() - inainte, 1, "prima cerere trebuia sa intrebe baza");
    // A doua, din cache: tot fara antet, fara alta interogare.
    const aDoua = await proxy(cerere("https://www.edinio.com/nu-exista-asa-ceva"));
    assert.equal(robots(aDoua), null);
    assert.equal(interogariMagazine() - inainte, 1, "slugul inexistent n-a fost tinut in cache");
  });

  test("o secventa procentuala invalida nu arunca si nu e magazin", async () => {
    const r = await proxy(cerere("https://www.edinio.com/%E0%A4%A"));
    assert.equal(r.status, 200);
    assert.equal(robots(r), null);
  });

  test("un magazin NEPUBLICAT nu e magazin pentru proxy", async () => {
    /* Pagina lui e deja `noindex` din metadata („in curand disponibil"); aici
       doar nu-l confundam cu o vitrina vie. */
    const r = await proxy(cerere("https://www.edinio.com/nepublicat"));
    assert.equal(robots(r), null);
  });
});

describe("cache-ul deosebeste magazinul fara domeniu de ce nu e magazin", () => {
  test("a doua cerere vine din cache si POARTA antetul", async () => {
    /*
      ⚠ Defectul pe care l-ar fi avut cache-ul vechi: tinea `TintaProprie | null`,
      iar `null` insemna si „fara domeniu", si „nu e magazin". A doua cerere ar fi
      iesit fara `noindex`.
    */
    const inainte = interogariMagazine();
    const prima = await proxy(cerere("https://www.edinio.com/cache-fara-domeniu/product/a"));
    const aDoua = await proxy(cerere("https://www.edinio.com/cache-fara-domeniu/product/b"));
    assert.equal(interogariMagazine() - inainte, 1, "a doua cerere a intrebat baza din nou");
    assert.equal(robots(prima), "noindex, follow");
    assert.equal(robots(aDoua), "noindex, follow");
  });

  test("o citire picata raspunde 503, nu serveste vitrina fara antet, si nu se tine minte", async () => {
    /*
      ⚠ „ORICE cerere" inseamna si cea din timpul unei pene. Forma dinainte
      raspundea atunci ca pentru un 404 — adica servea vitrina FARA `noindex`.
      Acum: 503 „reveniti", fara cache, ca pe ramura domeniilor proprii; iar
      cererea urmatoare intreaba baza din nou si primeste antetul.
    */
    bazaCazuta = true;
    try {
      const r = await proxy(cerere("https://www.edinio.com/baza-cazuta"));
      assert.equal(r.status, 503);
      assert.equal(r.headers.get("retry-after"), "30");
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.headers.get("x-middleware-next"), null, "vitrina a fost servita in timpul penei");
    } finally {
      bazaCazuta = false;
    }
    const inainte = interogariMagazine();
    const r = await proxy(cerere("https://www.edinio.com/baza-cazuta"));
    assert.equal(interogariMagazine() - inainte, 1, "esecul a fost pus in cache");
    assert.equal(r.status, 200);
    assert.equal(robots(r), "noindex, follow");
  });

  test("paginile platformei nu ajung la baza, deci o pana nu le da 503", async () => {
    bazaCazuta = true;
    try {
      for (const cale of ["/", "/preturi", "/blog", "/robots.txt", "/sitemap.xml", "/llms.txt"]) {
        const r = await proxy(cerere(`https://www.edinio.com${cale}`));
        assert.equal(r.status, 200, `${cale} a cazut odata cu baza`);
        assert.equal(robots(r), null);
      }
    } finally {
      bazaCazuta = false;
    }
  });
});

describe("magazin cu domeniu propriu", () => {
  test("domeniu sanatos: 307 catre domeniul lui, pastrand calea si interogarea", async () => {
    const r = await proxy(cerere("https://www.edinio.com/cu-domeniu/product/x?a=1"));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), "https://magazin-client.ro/product/x?a=1");
    assert.equal(robots(r), null, "redirectul nu are ce sa poarte");
  });

  test("si cand slugul e scris cu codificare procentuala", async () => {
    const r = await proxy(cerere("https://www.edinio.com/cu%2Ddomeniu/product/x"));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), "https://magazin-client.ro/product/x");
  });

  test("radacina magazinului merge la radacina domeniului", async () => {
    const r = await proxy(cerere("https://www.edinio.com/cu-domeniu"));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), "https://magazin-client.ro/");
  });

  test("domeniu inca neverificat: tot redirect", async () => {
    const r = await proxy(cerere("https://www.edinio.com/neverificat/magazin"));
    assert.equal(r.status, 307);
    assert.equal(r.headers.get("location"), "https://proaspat.ro/magazin");
  });

  test("domeniu DOVEDIT stricat: servit pe platforma, cu noindex", async () => {
    const r = await proxy(cerere("https://www.edinio.com/domeniu-mort/magazin"));
    assert.equal(r.status, 200);
    assert.equal(robots(r), "noindex, follow");
  });

  test("previzualizarea nu se redirecteaza, dar e noindex", async () => {
    const r = await proxy(cerere("https://www.edinio.com/cu-domeniu?preview=1"));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("location"), null);
    assert.equal(robots(r), "noindex, follow");
  });

  test("si previzualizarea unui magazin fara domeniu e noindex", async () => {
    const r = await proxy(cerere("https://www.edinio.com/floraria-mea?preview=1"));
    assert.equal(robots(r), "noindex, follow");
  });
});

describe("pe domeniul propriu magazinul e indexabil", () => {
  test("cererea e rescrisa pe /{slug}/... FARA X-Robots-Tag", async () => {
    const r = await proxy(cerere("https://magazin-client.ro/product/x"));
    assert.equal(r.status, 200);
    assert.equal(robots(r), null, "platforma a pus noindex pe domeniul propriu");
    const rescriere = r.headers.get("x-middleware-rewrite") ?? "";
    assert.match(rescriere, /\/cu-domeniu\/product\/x/, "cererea nu a fost rescrisa pe magazin");
  });

  test("radacina domeniului e vitrina magazinului", async () => {
    const r = await proxy(cerere("https://magazin-client.ro/"));
    assert.match(r.headers.get("x-middleware-rewrite") ?? "", /\/cu-domeniu$/);
    assert.equal(robots(r), null);
  });

  test("/sitemap.xml si /robots.txt raman ale domeniului: nu se rescriu, nu poarta antetul", async () => {
    for (const cale of ["/sitemap.xml", "/robots.txt"]) {
      const r = await proxy(cerere(`https://magazin-client.ro${cale}`));
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-middleware-rewrite"), null, `${cale} a fost rescris`);
      assert.equal(robots(r), null);
    }
  });

  test("www.domeniu/sitemap.xml e trimis la apex, ca sitemapul sa nu iasa gol", async () => {
    const r = await proxy(cerere("https://www.magazin-client.ro/sitemap.xml"));
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "https://magazin-client.ro/sitemap.xml");
  });

  test("pe un domeniu necunoscut, /sitemap.xml si /robots.txt raspund 404, nu un sitemap gol cu 200", async () => {
    /*
      ⚠ Pana pe 04.09.2026 cele doua adrese ieseau din proxy INAINTE de cautarea
      domeniului, deci un domeniu strain indreptat catre noi primea de la
      `sitemap.ts` un `<urlset>` gol cu 200 — forma pe care Google o tine minte.
    */
    for (const cale of ["/sitemap.xml", "/robots.txt"]) {
      const r = await proxy(cerere(`https://strain.ro${cale}`));
      assert.equal(r.status, 404, `${cale} pe un domeniu strain n-a dat 404`);
      assert.equal(r.headers.get("x-middleware-next"), null, `${cale} a fost servit pe un domeniu strain`);
    }
  });

  test("pe domeniul unui magazin NEPUBLICAT, /sitemap.xml raspunde 404", async () => {
    const r = await proxy(cerere("https://nepublicat.ro/sitemap.xml"));
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("x-middleware-next"), null);
  });

  test("cand baza pica, /sitemap.xml pe domeniu propriu raspunde 503, nu gol", async () => {
    bazaCazuta = true;
    try {
      const r = await proxy(cerere("https://domeniu-neintrebat-inca.ro/sitemap.xml"));
      assert.equal(r.status, 503);
      assert.equal(r.headers.get("cache-control"), "no-store");
    } finally {
      bazaCazuta = false;
    }
  });

  test("cand baza pica, /robots.txt pe domeniu propriu se serveste totusi (robots.ts e pur)", async () => {
    /*
      Un robots.txt cu 5xx il face pe Google sa trateze TOT hostul ca interzis la
      crawlare pana la un raspuns bun. `robots.ts` decide doar dupa gazda, deci
      n-are de ce sa astepte baza — spre deosebire de sitemap, care chiar
      citeste magazinul. Domeniul e „rece" (neintrebat inca), ca sa nu iasa
      din cache.
    */
    bazaCazuta = true;
    try {
      const r = await proxy(cerere("https://alt-domeniu-rece.ro/robots.txt"));
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-middleware-next"), "1", "robots.txt n-a fost servit in timpul penei");
      assert.equal(r.headers.get("x-middleware-rewrite"), null);
    } finally {
      bazaCazuta = false;
    }
  });
});

describe("pictogramele cerute din oficiu: pe domeniul propriu ale magazinului, pe platforma ale noastre", () => {
  /*
   * Pana pe 10.12.2026 `/favicon.ico` era scos din matcher si, oricum, static: `esafe.ro/favicon.ico` era pictograma
   * Edinio din `public/`, iar Google o arata in cautare langa domeniul comerciantului. Vezi `PICTOGRAME_DIN_OFICIU`.
   */
  const caleRescrisa = (r: Response) => {
    const h = r.headers.get("x-middleware-rewrite");
    return h ? new URL(h).pathname : null;
  };

  for (const cale of ["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
    test(`${cale} pe domeniul propriu se rescrie spre ruta magazinului, fara noindex`, async () => {
      const r = await proxy(cerere(`https://magazin-client.ro${cale}`));
      assert.equal(r.status, 200);
      assert.equal(caleRescrisa(r), `/cu-domeniu${cale}`);
      assert.equal(robots(r), null);
    });
  }

  test("pe www.domeniu, pictograma e trimisa la apex, ca orice alta cale a magazinului", async () => {
    const r = await proxy(cerere("https://www.magazin-client.ro/favicon.ico"));
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "https://magazin-client.ro/favicon.ico");
  });

  test("pe un domeniu necunoscut nu se serveste pictograma Edinio: raspunsul e 404", async () => {
    const r = await proxy(cerere("https://strain-pictograma.ro/favicon.ico"));
    assert.equal(r.status, 404);
    assert.equal(caleRescrisa(r), null);
  });

  test("pe gazdele platformei raman fisierele din public/: fara rescriere, fara redirect si fara nicio intrebare catre baza", async () => {
    const inainte = interogariMagazine();
    for (const gazda of ["https://www.edinio.com", "https://edinio.com", "http://localhost:3000", "https://edinio-git-ramura.vercel.app"]) {
      for (const cale of ["/favicon.ico", "/apple-touch-icon.png"]) {
        const r = await proxy(cerere(`${gazda}${cale}`));
        assert.equal(r.status, 200, `${gazda}${cale}`);
        assert.equal(caleRescrisa(r), null, `${gazda}${cale} a fost rescris`);
        assert.equal(r.headers.get("location"), null, `${gazda}${cale} a fost redirectat`);
      }
    }
    assert.equal(interogariMagazine(), inainte, "proxy-ul a intrebat baza pentru o pictograma de pe platforma");
  });

  test("pe domeniul propriu, orice alt fisier static ramane static: se rescriu NUMAI cele trei cai", async () => {
    for (const cale of ["/favicon-32x32.png", "/logo.png", "/teme/jupiter/favicon.png", "/cu-domeniu/favicon.ico", "/favicon.ico.png"]) {
      const r = await proxy(cerere(`https://magazin-client.ro${cale}`));
      assert.equal(caleRescrisa(r), null, `${cale} a fost rescris`);
    }
  });

  test("matcher-ul nu mai scoate `favicon.ico` din proxy (altfel cererea nu ajunge deloc la rescriere)", async () => {
    const { config } = await import("./proxy");
    assert.ok(config.matcher.every((m) => !m.includes("favicon")), JSON.stringify(config.matcher));
  });
});

describe("gazdele de desfasurare (*.vercel.app) sunt noindex in intregime", () => {
  /*
    ⚠ Slugurile de aici sunt alese ca proba sa nu poata trece VACUU:
      - `cu-domeniu` ARE domeniu sanatos, deci pe platforma ar fi fost 307 —
        aici trebuie sa ramana 200 cu `noindex`, fara redirect;
      - `doar-pe-vercel` n-a fost cerut NICIODATA, deci nu e in cache: daca
        proxy-ul ar cauta magazine pe *.vercel.app, jurnalul bazei l-ar arata.
    Cu `floraria-mea` (cald in cache, fara domeniu) amandoua asertiunile ar fi
    trecut si daca proxy-ul ar fi cautat si redirectat.
  */
  for (const cale of ["/", "/preturi", "/cu-domeniu", "/cu-domeniu/product/x", "/doar-pe-vercel", "/blog"]) {
    test(`${cale} pe o previzualizare Vercel`, async () => {
      const r = await proxy(cerere(`https://edinio-git-ramura.vercel.app${cale}`));
      assert.equal(r.status, 200);
      assert.equal(robots(r), "noindex");
      assert.equal(r.headers.get("location"), null, "o previzualizare nu redirecteaza catre domeniile clientilor");
    });
  }

  test("pe *.vercel.app nu se cauta magazine deloc", async () => {
    await proxy(cerere("https://edinio-git-ramura.vercel.app/doar-pe-vercel"));
    assert.ok(!jurnal.some((p) => p.includes("slug=eq.doar-pe-vercel")), "proxy-ul a intrebat baza pe *.vercel.app");
  });
});

describe("gazdele platformei care nu primesc antetul", () => {
  test("localhost nu cauta magazine, nu redirecteaza si nu pune nimic", async () => {
    const r = await proxy(cerere("http://localhost:3000/cu-domeniu/product/x"));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("location"), null, "pe localhost s-a redirectat catre domeniul clientului");
    assert.equal(robots(r), null);
    await proxy(cerere("http://localhost:3000/doar-pe-localhost"));
    assert.ok(!jurnal.some((p) => p.includes("slug=eq.doar-pe-localhost")), "proxy-ul a intrebat baza pe localhost");
  });

  test("apexul edinio.com e trimis la www inainte de orice", async () => {
    const r = await proxy(cerere("https://edinio.com/floraria-mea"));
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "https://www.edinio.com/floraria-mea");
  });

  test("ajutor.edinio.com e trimis la www, pastrand calea si interogarea", async () => {
    /*
      ⚠ Subdomeniul a ramas legat de proiect cand mutarea centrului de ajutor
      s-a anulat, si servea TOT site-ul cu 200 — acelasi continut la a treia
      gazda, tinut laolalta doar de canonical. Aici ramura chiar ruleaza:
      Vercel n-are redirectare pe subdomeniu.
    */
    const r = await proxy(cerere("https://ajutor.edinio.com/ajutor/primii-pasi?x=1"));
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "https://www.edinio.com/ajutor/primii-pasi?x=1");
  });

  test("orice alt subdomeniu e trimis la www (domeniul cu stea al temelor); www si temele raman pe loc", async () => {
    /*
      Din 10.11.2026 demo-urile temelor stau pe `*.edinio.com` in Vercel, deci ORICE subdomeniu ajunge la
      aplicatie. Fara regula, `app.edinio.com` ar fi servit tot site-ul a doua oara, ca `ajutor` pana pe 04.09.
    */
    for (const [url, tinta] of [
      ["https://app.edinio.com/preturi?x=1", "https://www.edinio.com/preturi?x=1"],
      ["https://constructor.edinio.com/", "https://www.edinio.com/"],
      ["https://blog.edinio.com/floraria-mea/product/x", "https://www.edinio.com/floraria-mea/product/x"],
    ]) {
      const r = await proxy(cerere(url));
      assert.equal(r.status, 308, url);
      assert.equal(r.headers.get("location"), tinta, url);
    }
    assert.notEqual((await proxy(cerere("https://www.edinio.com/preturi"))).status, 308, "www s-a redirectat");
    const tema = await proxy(cerere("https://mercur.edinio.com/"));
    assert.notEqual(tema.status, 308, "subdomeniul unei teme s-a redirectat");
    assert.equal(new URL(tema.headers.get("x-middleware-rewrite") ?? "http://x/nimic").pathname, "/tema-mercur");
  });

  test("previzualizarea din editor NU se muta de pe gazda ei", async () => {
    /* Cadrul din panou e pe aceeasi origine; un salt cross-origin l-ar bloca
       X-Frame-Options. Aceeasi scutire ca inainte, acum si pentru subdomeniu. */
    const r = await proxy(cerere("https://edinio.com/floraria-mea?preview=1"));
    assert.notEqual(r.status, 308);
  });

  test("⚠ semnul de previzualizare NU tine un subdomeniu oarecare pe loc (auditul din 19.11.2026)", async () => {
    /*
      Scutirea de mai sus acoperea si subdomeniile: cu `?preview=1`, `orice.edinio.com` servea tot site-ul (si pagina
      de intrare in cont) cu 200. Panoul nu poate rula pe un subdomeniu, deci acolo scutirea nu apara nimic.
    */
    for (const [url, tinta] of [
      ["https://app.edinio.com/login?preview=1", "https://www.edinio.com/login?preview=1"],
      ["https://ajutor.edinio.com/preturi?preview=1&editor=design", "https://www.edinio.com/preturi?preview=1&editor=design"],
      ["https://orice.edinio.com/floraria-mea?preview=1", "https://www.edinio.com/floraria-mea?preview=1"],
    ]) {
      const r = await proxy(cerere(url));
      assert.equal(r.status, 308, url);
      assert.equal(r.headers.get("location"), tinta, url);
    }
    // Subdomeniul unei teme isi pastreaza drumul lui (rescriere spre magazinul demo), cu sau fara semn.
    const tema = await proxy(cerere("https://mercur.edinio.com/?preview=1"));
    assert.notEqual(tema.status, 308, "subdomeniul unei teme s-a redirectat");
  });
});

describe("domeniul propriu care nu serveste un magazin: doua ecrane, amandoua 404 si noindex", () => {
  test("⚠⚠ magazin NEPUBLICAT cu domeniul legat: ecranul „in curand” al magazinului, NU „nu este conectat”", async () => {
    const r = await proxy(cerere("https://nepublicat.ro/"));
    assert.equal(r.status, 404);
    assert.equal(robots(r), "noindex");
    const corp = await r.text();
    assert.match(corp, /În curând/);
    assert.doesNotMatch(corp, /nu este conectat/);
    /* Proprietarul ajunge la magazinul lui de pe platforma, unde il vede intreg daca e logat. */
    assert.match(corp, /href="https:\/\/www\.edinio\.com\/nepublicat-cu-domeniu"/);
    /* Numele il scrie comerciantul: se scapa, nu ajunge ca HTML. */
    assert.match(corp, /Bijuterii &lt;b&gt;JH&lt;\/b&gt;/);
    assert.doesNotMatch(corp, /<b>JH<\/b>/);
  });

  test("si pe www: acelasi ecran al magazinului", async () => {
    const r = await proxy(cerere("https://www.nepublicat.ro/produs"));
    assert.equal(r.status, 404);
    assert.match(await r.text(), /În curând/);
  });

  test("domeniu necunoscut: ecranul Edinio, cu ce are de facut proprietarul", async () => {
    const r = await proxy(cerere("https://strain-necunoscut.ro/"));
    assert.equal(r.status, 404);
    assert.equal(robots(r), "noindex");
    const corp = await r.text();
    assert.match(corp, /nu este conectat încă/);
    assert.match(corp, /strain-necunoscut\.ro/);
    assert.doesNotMatch(corp, /În curând/);
  });
});

describe("etapa 19: subdomeniul demo al unei teme e magazinul ei demo, fara indexare", () => {
  test("jupiter.edinio.com: fiecare cale se rescrie pe /tema-jupiter, cu noindex, fara sa intrebe baza", async () => {
    const inainte = interogariMagazine();
    for (const [cale, tinta] of [
      ["/", "/tema-jupiter"],
      ["/product/calorifer", "/tema-jupiter/product/calorifer"],
      ["/magazin/gradina", "/tema-jupiter/magazin/gradina"],
      ["/cos", "/tema-jupiter/cos"],
    ]) {
      const r = await proxy(cerere(`https://jupiter.edinio.com${cale}`));
      const rescriere = new URL(r.headers.get("x-middleware-rewrite") ?? "http://x/nimic");
      assert.equal(rescriere.pathname, tinta, cale);
      assert.equal(robots(r), "noindex, follow", `${cale} fara noindex`);
    }
    assert.equal(interogariMagazine(), inainte, "subdomeniul demo nu cauta nimic in baza");
  });

  test("local, jupiter.localhost:3000 face la fel, cu interogarea pastrata (nu cade pe domeniile proprii)", async () => {
    const r = await proxy(cerere("http://jupiter.localhost:3000/magazin?cat=Gradina"));
    const rescriere = new URL(r.headers.get("x-middleware-rewrite") ?? "http://x/nimic");
    assert.equal(rescriere.pathname, "/tema-jupiter/magazin");
    assert.equal(rescriere.searchParams.get("cat"), "Gradina");
    assert.equal(r.status, 200);
  });

  test("robots.txt opreste tot, sitemap-ul nu exista: demo-ul nu are ce cauta in Google", async () => {
    const roboti = await proxy(cerere("https://jupiter.edinio.com/robots.txt"));
    assert.equal(roboti.status, 200);
    assert.match(await roboti.text(), /^User-agent: \*\nDisallow: \/\n$/);
    const harta = await proxy(cerere("https://jupiter.edinio.com/sitemap.xml"));
    assert.equal(harta.status, 404);
  });

  test("o adresa cu slugul in fata se muta fara el (altfel s-ar rescrie de doua ori), si cand e codificat", async () => {
    for (const [cale, tinta] of [
      ["/tema-jupiter/product/x", "/product/x"],
      ["/tema-jupiter", "/"],
      ["/tema%2Djupiter/product/x", "/product/x"],
    ]) {
      const r = await proxy(cerere(`https://jupiter.edinio.com${cale}`));
      assert.equal(r.status, 308, cale);
      assert.equal(new URL(r.headers.get("location") ?? "").pathname, tinta, cale);
    }
  });

  test("ce nu e subdomeniul unei teme nu se atinge: alt subdomeniu, alta gazda, o gazda care doar incepe la fel", async () => {
    for (const url of ["https://saturn.edinio.com/", "https://constructor.edinio.com/", "https://www.edinio.com/"]) {
      const r = await proxy(cerere(url));
      assert.doesNotMatch(r.headers.get("x-middleware-rewrite") ?? "", /tema-jupiter/, url);
    }
    // `jupiter.edinio.com.strain.ro` e un domeniu strain: cautat ca domeniu propriu, deci 404, nu demo-ul.
    const strain = await proxy(cerere("https://jupiter.edinio.com.strain.ro/"));
    assert.equal(strain.status, 404);
  });
});
