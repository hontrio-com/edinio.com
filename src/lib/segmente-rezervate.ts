/**
 * Primele segmente de cale de pe gazda platformei care sunt rute ale
 * APLICATIEI sau ale site-ului de prezentare, nu sluguri de magazin.
 *
 * O singura lista, citita din trei locuri cu scopuri diferite, si de aceea
 * trebuie sa fie una singura:
 *   - `src/proxy.ts` sare peste ele cand cauta un magazin dupa primul segment
 *     (altfel fiecare cerere spre /integrari ar face o interogare degeaba, iar
 *     un magazin cu slug-ul „curieri" si domeniu propriu ar fura pagina);
 *   - `createBusiness` (src/lib/actions/business.actions.ts) le REFUZA ca slug
 *     de magazin: un magazin cu slug egal cu o ruta a platformei e un magazin
 *     la care nu se poate ajunge niciodata, fiindca ruta aplicatiei castiga;
 *   - proba sitemapului platformei (src/app/sitemap.test.ts) si santinela le
 *     folosesc pe dos: o adresa al carei prim segment e aici NU POATE fi o
 *     vitrina, deci „toate adresele din sitemapul platformei incep cu un segment
 *     de aici" e chiar invarianta „sitemapul platformei nu anunta niciun
 *     magazin". Sitemapul insusi NU filtreaza dupa lista (ar scoate tacut pagini
 *     noi); proba cade zgomotos, iar santinela masoara pe productie.
 *
 * A stat in `src/proxy.ts` pana pe 03.09.2026. S-a mutat aici ca sa poata fi
 * importata fara sa traga dupa ea `next/server`, clientul Supabase si poarta
 * MFA — de care nici sitemapul, nici probele n-au nevoie.
 *
 * ⚠ LISTA SE VERIFICA IMPOTRIVA DISCULUI: proba din `segmente-rezervate.test.ts`
 * parcurge `src/app` (inclusiv grupurile de rute `(website)`, `(auth)`...) si
 * cade daca o ruta de nivel intai lipseste de aici. Pana pe 04.09.2026 lipseau
 * `auth`, `reactivare` si `preview-sectiune`: un magazin cu unul din slugurile
 * astea si domeniu propriu ar fi trimis vizitatorii rutei aplicatiei cu 307 pe
 * domeniul lui, iar proxy-ul intreba baza degeaba la fiecare cerere.
 *
 * „migrare" a fost scos pe 05.08.2026 odata cu pagina /migrare, si s-a intors pe
 * 30.08.2026, cand pagina a fost refacuta ca pagina de prezentare. Randul de mai
 * jos e adevarul; nota asta e doar ca sa nu para o scapare.
 *
 * Tinut in acord cu `src/lib/website/nav.ts`: un segment NOU de nivel intai
 * adaugat in meniu se adauga si aici.
 */
export const NON_STORE_SEGMENTS: ReadonlySet<string> = new Set([
  // Aplicatia: panou, autentificare, onboarding, admin, API.
  "dashboard", "login", "register", "forgot-password", "reset-password",
  "onboarding", "admin", "api", "auth", "reactivare",
  // Pagina unei invitatii in echipa unui magazin (30.11.2026). Verificat in productie si pe baza de proba: niciun magazin cu slugul `invitatie`.
  "invitatie",
  // Previzualizarea unei sectiuni din editorul de design (src/app/(public)/preview-sectiune).
  "preview-sectiune",
  // Site de prezentare si paginile juridice.
  "despre", "preturi", "contact", "termeni", "cookies", "gdpr",
  "confidentialitate", "start", "migrare", "demo",
  // Site de prezentare — paginile din mega menu.
  "magazin-online", "integrari", "optimizare",
  "mentenanta-gratuita", "vs", "ajutor", "blog",
  "intrebari-frecvente",
  // 16.11.2026: pagina temelor. Verificat in productie: niciun magazin cu slugul `teme`.
  "teme",
  /*
   * ⚠ `industrii` NU MAI ARE PAGINĂ, ȘI TOCMAI DE ACEEA STĂ AICI (04.09.2026).
   *
   * Cele nouă pagini au fost șterse; adresa răspunde 410 din
   * `src/app/industrii/route.ts`. Rezervarea NU e o urmă rămasă în urmă — e
   * singurul lucru care oprește un magazin să ia slugul.
   *
   * Ruta de 410 nu ține locul: `rute-pe-disc.ts` caută `page.tsx`/`page.ts`, nu
   * `route.ts`, iar proxy-ul hotărăște oricum înaintea rutei. Fără rândul ăsta,
   * un magazin cu slugul `industrii` ar fi recunoscut ca vitrină, iar adresa ar
   * răspunde când 410, când magazinul, după cum se nimerește.
   */
  "industrii",
  /*
   * ⚠ ADRESE CARE NU MAI AU PAGINA, DAR AU REDIRECTARE (04.09.2026).
   *
   * `redirects()` din `next.config.ts` ruleaza INAINTEA proxy-ului. Un magazin
   * cu slugul `index` sau `roadmap` ar fi trimis cu 308 catre pagina de start
   * Edinio, respectiv catre blog, inainte ca proxy-ul sa apuce sa-l recunoasca:
   * vitrina ar fi de negasit la adresa ei, si nici macar n-ar primi antetul
   * `noindex`. Verificat inainte de rezervare: niciunul din cele 131 de
   * magazine din baza nu are vreunul din slugurile astea.
   *
   * `despre`, `magazin-online` si `start` sunt mai sus, tot cu redirectare.
   * Regula, aparata de proba: ORICE `source` din `redirects()` are primul
   * segment rezervat aici.
   */
  "index", "roadmap",
  /*
   * Fisierele platformei servite de la radacina. Niciunul nu poate fi slug de
   * magazin (slugul nu accepta puncte), dar fara ele aici proxy-ul intreba baza
   * la fiecare cerere de robots.txt sau sitemap.xml — si, de pe 04.09.2026, o
   * pana a bazei le-ar fi facut sa raspunda 503 in loc sa fie servite, fiindca
   * un prim segment necunoscut se rezolva acum cu esec inchis (vezi
   * `indexare-pe-platforma.ts`). Un robots.txt cu 5xx il face pe Google sa
   * opreasca crawlarea intregului site pana la 30 de zile.
   */
  "sitemap.xml", "robots.txt", "llms.txt", "sitemap-magazine.xml",
  /* Fisierul prin care Bing dovedeste ca domeniul e al nostru (IndexNow).
     Cale FIXA dinadins: `/{cheie}.txt` la radacina, cum ingaduie protocolul, ar
     fi un segment cu nume imprevizibil, deci o interogare in baza la fiecare
     verificare. Vezi `src/lib/indexnow.ts`. */
  "indexnow-key.txt",
  "site.webmanifest", "indice-ajutor.json",
]);

/**
 * Extensiile de fisier care, pe o cerere OBISNUITA, inseamna „nu e o pagina".
 *
 * Le citeste proxy-ul (`GET /logo.svg` e un fisier din `public/` si nu are
 * nevoie de nimic din proxy; un POST catre aceeasi cale e insa o actiune de
 * server, deci filtrul se aplica numai la ce nu e POST) si proba listei de mai
 * sus: orice fisier din radacina lui `public/` sau orice ruta de metadate din
 * `src/app` care NU se termina cu una din extensiile astea ajunge la cautarea
 * de slug, deci trebuie sa fie rezervat aici (vezi `sitemap.xml`,
 * `site.webmanifest`). Sta aici, nu in proxy, ca proba sa o poata importa fara
 * `next/server`.
 *
 * ⚠ `mp4`/`webm` (15.11.2026, bannerul video tbi de pe pagina produsului): fara ele, pe un DOMENIU
 * PROPRIU proxy-ul rescria `/plati/tbi/rate-tbi.mp4` spre `/<slug>/plati/...`, adica 404, deci clipul
 * lipsea tocmai pe magazinele reale.
 */
export const EXTENSII_STATICE = /\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|css|js|mp4|webm)$/i;

/**
 * Fisierele notificarilor push theMarketer: au extensie de fisier static, dar NU stau in `public/`. Pe un
 * domeniu propriu trebuie rescrise spre vitrina (`/<slug>/firebase-messaging-sw.js`), unde le serveste
 * ruta magazinului, numai daca are modulul push pornit. ⚠ EXACT aceste doua cai, nimic pe prefix: orice
 * alt `.js` ramane fisier static.
 */
export const FISIERE_PUSH_THEMARKETER: ReadonlySet<string> = new Set(["/firebase-messaging-sw.js", "/firebase-config.js"]);

/**
 * Pictogramele cerute DIN OFICIU la radacina unui domeniu, fara sa fie anuntate in pagina: `/favicon.ico`
 * (orice browser, si robotul de pictograme al Google cand nu poate folosi ce anunta pagina) si
 * `/apple-touch-icon(-precomposed).png` (iOS, la „Adauga pe ecranul principal”).
 *
 * In `public/` acestea sunt ale EDINIO. Pe gazdele platformei raman fisiere statice; pe un domeniu PROPRIU
 * proxy-ul le rescrie spre vitrina (`/<slug>/favicon.ico`), unde ruta magazinului trimite la pictograma lui
 * sau raspunde 404. Pana pe 10.12.2026 `esafe.ro/favicon.ico` era pictograma Edinio, iar Google o arata langa
 * „esafe.ro” in cautare. Vezi `lib/storefront/pictograma-magazin.ts`. ⚠ EXACT aceste trei cai, nimic pe
 * prefix: alt `.png` sau `.ico` ramane fisier static.
 */
export const PICTOGRAME_DIN_OFICIU: ReadonlySet<string> = new Set(["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]);

/**
 * Primul segment al unei cai („/floraria-mea/product/x" → „floraria-mea";
 * „/" → „"), DECODIFICAT.
 *
 * ⚠ DECODIFICAT, si iata de ce (04.09.2026). `request.nextUrl.pathname` pastreaza
 * codificarea procentuala asa cum a venit: pentru `/floraria%2Dmea` segmentul
 * brut e `floraria%2Dmea`, care nu e in baza, deci proxy-ul l-ar fi luat drept
 * „nu e magazin" — in timp ce Next decodifica parametrul rutei si serveste
 * vitrina `floraria-mea`, FARA `X-Robots-Tag`. Adica o adresa scrisa altfel
 * ocolea invarianta. Decodificarea aduce segmentul la forma in care il vede si
 * ruta, si baza.
 *
 * O secventa invalida (`%E0%A4%A`) arunca la decodificare; atunci se pastreaza
 * bruta — nici ruta nu ar putea-o potrivi cu un slug.
 */
export function primulSegment(pathname: string): string {
  const brut = pathname.split("/")[1] ?? "";
  if (!brut.includes("%")) return brut;
  try {
    return decodeURIComponent(brut);
  } catch {
    return brut;
  }
}
