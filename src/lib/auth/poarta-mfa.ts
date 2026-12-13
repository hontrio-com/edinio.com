import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import type { Database } from "@/types/database.types";
import { COOKIE_SESIUNE } from "@/lib/supabase/cookie-sesiune";
import { claimuriDinToken, type ClaimuriSesiune } from "./mfa";
import { MESAJ_REFUZ, sesiuneNeconfirmataPentru } from "./stare-mfa";

/**
 * Poarta MFA aplicata pe cererea BRUTA, din `src/proxy.ts`.
 *
 * E A DOUA plasa, nu apararea principala: din 05.08.2026 sesiunea nici nu se mai
 * emite inainte de al doilea factor (src/lib/auth/sesiune-asteptare.ts), deci in
 * mod normal nu exista sesiuni neconfirmate pe care sa le opreasca. Rostul ei e
 * sa prinda doua lucruri: sesiunile deschise INAINTE de aceasta schimbare, si
 * orice regresie viitoare care ar reintroduce o sesiune inainte de cod.
 *
 * Doua suprafete treceau complet pe langa vechea poarta (care statea in
 * layout-ul de /dashboard): rutele /api/** — scoase explicit din `config.matcher`
 * — si actiunile de server, inaintea carora niciun layout nu se randeaza.
 * Proxy-ul e singurul loc prin care trec amandoua.
 *
 * Fisierul asta NU importa `next/headers`: e impachetat impreuna cu proxy-ul.
 * Pentru cod care ruleaza in interiorul unei cereri Next.js exista `./cere-mfa.ts`.
 */

/**
 * Numele cookie-ului de sesiune AL PROIECTULUI NOSTRU, eventual taiat in bucati `.0`, `.1`.
 *
 * `-code-verifier` e exclus dinadins: e cookie-ul PKCE, nu sesiunea. Cine il
 * confunda ajunge sa creada ca exista sesiune acolo unde nu e.
 *
 * ⚠ DOAR AL NOSTRU, NU ORICE `sb-*-auth-token` (gasit 10.11.2026, la proba de
 * dinaintea lansarii editorului). Pe aceeasi gazda pot sta cookie-urile ALTEI
 * aplicatii facute cu Supabase: pe domeniul propriu al unui magazin, ramase de la
 * site-ul de dinainte (traiesc pana la 400 de zile), sau pe `localhost`, langa alt
 * proiect. Poarta le lua drept sesiune, citea `sub`-ul lor, nu-l gasea in
 * `users_profile` si refuza (fara profil = neconfirmat): ORICE actiune de server
 * primea 403, deci si comanda din cos a unui cumparator anonim, fara niciun mesaj.
 *
 * Aplicatia citeste doar cheia `sb-<ref>-auth-token`, cu `<ref>` = prima eticheta
 * din adresa Supabase (`defaultStorageKey` din `@supabase/supabase-js`;
 * `COOKIE_SESIUNE` nu-i schimba numele). Deci poarta se uita exact acolo: un cookie
 * cu alt nume nu autentifica pe nimeni, nici la noi, nici dupa poarta.
 */
export function numeleCookieuluiDeSesiune(adresa = process.env.NEXT_PUBLIC_SUPABASE_URL): RegExp {
  let ref = "";
  try {
    ref = new URL(adresa ?? "").hostname.split(".")[0] ?? "";
  } catch {
    ref = "";
  }
  // Fara adresa nu exista nici sesiune (clientul Supabase n-are unde se conecta): ramane forma larga, ca inainte.
  if (!/^[a-z0-9-]+$/i.test(ref)) return /^sb-.*-auth-token(\.\d+)?$/;
  return new RegExp(`^sb-${ref}-auth-token(\\.\\d+)?$`);
}

function areCookieDeSesiune(request: NextRequest): boolean {
  // Fara niciun cookie de sesiune nu exista utilizator de verificat, deci
  // webhook-urile, cronurile si vizitatorii anonimi ies de aici fara sa atinga
  // nici serverul de autentificare, nici baza.
  const nume = numeleCookieuluiDeSesiune();
  return request.cookies.getAll().some((c) => nume.test(c.name));
}

/**
 * Citeste `sub` si `session_id` DIRECT din cookie, fara supabase-js.
 *
 * DE CE, si de ce merita cei ~20 de randuri: `auth.getSession()` REIMPROSPATEAZA
 * tokenul cand a expirat. In poarta asta, cookie-urile rezultate ajungeau pe un
 * raspuns pe care, pe calea actiunilor de server, il aruncam — deci browserul
 * ramanea cu tokenul vechi, iar refresh-ul urmator pornea de la un refresh token
 * deja rotit. Fereastra de reutilizare a Supabase (10 secunde) ascundea problema
 * de cele mai multe ori, dar nu intotdeauna, si esecul ar fi aratat ca o
 * deconectare la intamplare — genul de defect pe care nu-l reproduce nimeni.
 *
 * Poarta nu are nevoie de un token PROASPAT: are nevoie de identitatea celui care
 * a trimis cererea. Aceea e in tokenul prezentat, expirat sau nu. Reimprospatarea
 * ramane treaba lui `updateSession` si a rutei de dedesubt, unde a fost mereu.
 *
 * Formatul e cel al @supabase/ssr: valoarea e sesiunea in JSON, eventual
 * prefixata cu `base64-` si taiata in bucati `.0`, `.1` (utils/chunker.js).
 * Daca formatul se schimba vreodata, `evalueazaCerere` cade inapoi pe
 * `getSession()`, deci poarta nu se rupe — doar redevine mai scumpa.
 */
function claimuriDinCookieuri(request: NextRequest): ClaimuriSesiune | null {
  // Ordonare NUMERICA dupa indicele bucatii, nu alfabetica: cu 10 bucati sau mai
  // multe, `.10` ar veni inaintea lui `.2` si JSON-ul s-ar reasambla gresit.
  const indice = (nume: string) => Number(nume.match(/\.(\d+)$/)?.[1] ?? -1);
  // Tot doar al nostru: altfel bucatile a doua sesiuni de pe aceeasi gazda s-ar lipi intr-un singur sir.
  const numeSesiune = numeleCookieuluiDeSesiune();
  const bucati = request.cookies
    .getAll()
    .filter((c) => numeSesiune.test(c.name))
    .sort((a, b) => indice(a.name) - indice(b.name));
  if (bucati.length === 0) return null;

  try {
    let brut = bucati.map((c) => c.value).join("");
    if (brut.startsWith("base64-")) {
      const b64 = brut.slice("base64-".length).replace(/-/g, "+").replace(/_/g, "/");
      const umplut = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
      const binar = atob(umplut);
      brut = new TextDecoder().decode(Uint8Array.from(binar, (c) => c.charCodeAt(0)));
    }
    const sesiune = JSON.parse(brut) as { access_token?: unknown };
    return typeof sesiune.access_token === "string" ? claimuriDinToken(sesiune.access_token) : null;
  } catch {
    return null;
  }
}

/**
 * Raspunsul de refuz, potrivit cu ce a cerut clientul.
 *
 * O redirectare pentru navigatiile de browser (aterizarile de la Stripe, un
 * formular trimis fara JS): altfel omul ar vedea un JSON crud in pagina. JSON
 * pentru tot restul — actiuni de server si apeluri `fetch` — fiindca acolo un
 * 303 catre HTML ar produce o eroare de parsare fara niciun inteles.
 */
function refuz(request: NextRequest): NextResponse {
  const accepta = request.headers.get("accept") ?? "";
  const eNavigare =
    request.headers.get("sec-fetch-mode") === "navigate" ||
    (accepta.includes("text/html") && !request.headers.has("next-action"));

  if (eNavigare) {
    const url = request.nextUrl.clone();
    url.pathname = "/login/mfa";
    url.search = "";
    // 303: chiar si dupa un POST, browserul continua cu GET.
    return NextResponse.redirect(url, 303);
  }
  return NextResponse.json({ error: MESAJ_REFUZ, mfa: "neconfirmat" }, { status: 403 });
}

/**
 * Poarta pentru o cerere care are (sau nu) o sesiune in cookie-uri.
 *
 * Intoarce `null` cand cererea poate merge mai departe, sau raspunsul de refuz.
 * Al doilea element din pereche e raspunsul de trecere, care poate purta
 * cookie-uri de sesiune reimprospatate — nu se pierd.
 */
async function evalueazaCerere(
  request: NextRequest,
): Promise<{ refuz: NextResponse | null; trecere: NextResponse }> {
  const trecereSimpla = NextResponse.next({ request });

  if (!areCookieDeSesiune(request)) return { refuz: null, trecere: trecereSimpla };

  // Calea normala: identitatea se citeste local, din cookie. Nicio cerere de
  // retea, niciun token reimprospatat pe care sa-l pierdem.
  const dinCookie = claimuriDinCookieuri(request);
  if (dinCookie) {
    if (!(await sesiuneNeconfirmataPentru(dinCookie.sub, dinCookie.session_id))) {
      return { refuz: null, trecere: trecereSimpla };
    }
    return { refuz: refuz(request), trecere: trecereSimpla };
  }

  /*
   * Rezerva, pentru cazul in care formatul cookie-ului se schimba intr-o versiune
   * viitoare de @supabase/ssr. Costa un drum in plus si poate reimprospata
   * tokenul, dar e mai bine decat o poarta care nu mai stie pe cine verifica.
   */
  let trecere = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // Poarta poate reimprospata tokenul, deci rescrie cookie-ul de sesiune:
      // trebuie sa foloseasca aceleasi optiuni ca restul, altfel ar reintroduce
      // pe usa din dos cei 400 de zile impliciti ai bibliotecii.
      cookieOptions: COOKIE_SESIUNE,
      cookies: {
        getAll() { return request.cookies.getAll(); },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          trecere = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => trecere.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data: { session } } = await supabase.auth.getSession();
  const claimuri = claimuriDinToken(session?.access_token);

  // Fara claimuri lizibile nu avem pe cine verifica. Nu refuzam: cererea nu e
  // autentificata, iar autentificarea propriu-zisa o face tot ruta de dedesubt.
  if (!claimuri) return { refuz: null, trecere };

  if (!(await sesiuneNeconfirmataPentru(claimuri.sub, claimuri.session_id))) {
    return { refuz: null, trecere };
  }

  /*
   * Refuzul duce mai departe cookie-urile reimprospatate de `getSession()`.
   *
   * Fara asta, pe calea de rezerva tokenul se rotea, dar `Set-Cookie` se pierdea
   * odata cu raspunsul de trecere aruncat — adica exact modul de esec pe care
   * comentariul lui `claimuriDinCookieuri` il descrie ca evitat: browserul ramane
   * cu tokenul vechi si urmatoarea reimprospatare porneste de la un refresh token
   * deja rotit.
   */
  const respins = refuz(request);
  trecere.cookies.getAll().forEach((c) => respins.cookies.set(c));
  return { refuz: respins, trecere };
}

/**
 * Prefixele de sub /api care NU trec prin poarta.
 *
 * Doua feluri de rute, cu acelasi lucru in comun — apelantul NU e un comerciant
 * cu sesiune de confirmat:
 *
 *   - webhook-uri (Stripe, Netopia, Revolut, Klarna, Notice, Brevo, Mailchimp,
 *     Google Merchant, AboutYou, Trendyol) — vin de la furnizor, cu semnatura
 *     proprie; cronuri — vin de la Vercel, cu secretul lor; pornirea si
 *     intoarcerea de la plata — le foloseste CUMPARATORUL, care nu are cont;
 *     /api/img, personalizarile si dezabonarea — publice prin natura lor;
 *   - /api/auth/** — chiar pasii care SCOT omul dintr-o sesiune neconfirmata:
 *     verificarea codului, retrimiterea lui si iesirea din cont. Fara ei ar
 *     exista o fundatura perfecta: poarta ar bloca inclusiv singurul lucru care
 *     o poate deschide.
 *
 * CE NU MAI E PE LISTA, si de ce: `/api/stripe/connect/refresh` si
 * `/api/stripe/connect/return` fusesera trecute drept „aterizari de redirectare".
 * Nu sunt: amandoua cer sesiune, verifica proprietatea magazinului si intorc,
 * respectiv, un link de onboarding Stripe. Sunt navigatii de browser cu cookie
 * de sesiune, adica exact ce trebuie sa treaca prin poarta.
 *
 * Callback-urile OAuth au ramas: sunt aterizari dintr-un flux inceput DIN panou
 * (deci dintr-o sesiune deja confirmata), iar un refuz acolo ar lasa integrarea
 * pe jumatate conectata, cu tokenul pierdut.
 *
 * O ruta noua uitata de pe lista NU se rupe: fara cookie de sesiune poarta iese
 * imediat. Uitarea greseste, deci, in directia buna.
 */
const API_FARA_POARTA = [
  "/api/auth/",
  "/api/img",
  "/api/cron/",
  "/api/upload-customization",
  "/api/recovery/",
  "/api/woot/cities",
  "/api/woot/counties",
  // plati: pornire, intoarcere, notificare
  "/api/stripe/webhook",
  "/api/stripe/connect/webhook",
  "/api/stripe/order-checkout",
  "/api/stripe/return",
  "/api/netopia/start",
  "/api/netopia/notify",
  "/api/ipay/start",
  "/api/ipay/return",
  "/api/klarna/start",
  "/api/klarna/return",
  "/api/klarna/callback",
  "/api/revolut/start",
  "/api/revolut/return",
  "/api/revolut/webhook",
  "/api/tbi/start",
  /* Vestile tbi, cu jetonul in cale: `/api/tbi/notificare/<jeton>`. */
  "/api/tbi/notificare/",
  /* PayU: pornirea, intoarcerea clientului si notificarile, cu id-ul platii in cale. */
  "/api/payu/start",
  "/api/payu/intoarcere/",
  "/api/payu/notificare/",
  /* Viva: pornirea, intoarcerea clientului (`/succes`, `/esec`) si notificarile, cu magazinul in cale. */
  "/api/viva/start",
  "/api/viva/intoarcere/",
  "/api/viva/notificare/",
  /* LibraPay: pornirea, pagina formularului semnat (cu id-ul platii in cale), intoarcerea clientului si notificarile. */
  "/api/librapay/start",
  "/api/librapay/formular/",
  "/api/librapay/intoarcere",
  "/api/librapay/notificare",
  /* ING WebPay: pornirea si intoarcerea clientului, cu id-ul platii in cale. Banca nu trimite notificari. */
  "/api/ingwebpay/start",
  "/api/ingwebpay/intoarcere/",
  /* UniCredit eGenius: pornirea, pagina-punte catre pagina bancii, intoarcerea clientului si notificarile bancii, cu
     id-ul platii in cale. */
  "/api/egenius/start",
  "/api/egenius/plata/",
  "/api/egenius/intoarcere/",
  "/api/egenius/notificare/",
  /* BCR GP webpay: pornirea, pagina formularului semnat si intoarcerea clientului, cu id-ul platii in cale. GP webpay
     nu trimite notificari serverului. */
  "/api/gpwebpay/start",
  "/api/gpwebpay/plata/",
  "/api/gpwebpay/intoarcere/",
  // webhook-uri de integrari
  "/api/notice/webhook",
  "/api/brevo/webhook",
  "/api/mailchimp/webhook",
  "/api/google-merchant/webhook",
  "/api/aboutyou/webhook",
  "/api/ty/webhook",
  "/api/easysales/webhook",
  /*
   * Meta Conversions API: evenimentele de palnie trimise din vitrina, de vizitatori. Pe `www.edinio.com/<slug>`
   * un comerciant logat care isi rasfoieste magazinul are cookie de sesiune, iar poarta i-ar fi oprit
   * evenimentele. Capatul nu atinge nimic al contului; vezi `app/api/meta/eveniment/route.ts`.
   */
  "/api/meta/eveniment",
  "/api/tiktok/eveniment",
  /*
   * Pepita: cele doua feeduri pe care le CITESTE ea, si adresa pe care ne IMPINGE
   * comenzile. Toate trei sunt chemate de o masina, fara cookie, cu cheia proprie in
   * cale. `evalueazaCerere` ar iesi oricum pe prima linie la o cerere fara sesiune,
   * dar scutirea le scoate cu totul din drumul portii: feedul de stoc e citit din ora
   * in ora pentru fiecare magazin conectat, iar o cerere spre serverul de
   * autentificare la fiecare citire ar fi cost curat.
   */
  "/api/pepita/",
  /*
   * Okazii.ro si Altex (04.12.2026): feedul pe care il CITESTE Okazii si anuntul aprobarilor pe care il TRIMITE Altex.
   * Le cheama masinile lor, fara cookie, cu cheia in cale; aceeasi socoteala ca la Pepita. ⚠ NUMAI aceste doua cai:
   * eticheta Okazii (`/api/okazii/eticheta`) e o descarcare a comerciantului, cu sesiune, deci trece prin poarta.
   */
  "/api/okazii/feed/",
  "/api/altex/aprobare/",
  /*
   * OptinMonster: abonatii pe care ii TRIMITE el, cu magazinul si secretul in cale. Il cheama serverele lor, fara
   * cookie; aceeasi socoteala ca la Pepita.
   */
  "/api/optinmonster/webhook/",
  /*
   * Hontrio: intrarea in autorizare, schimbul codului si rutele de citire. Le cheama serverul
   * Hontrio, cu jetonul lui, fara cookie; o sincronizare citeste zeci de pagini la rand, deci aceeasi
   * socoteala ca la Pepita. Intrarea in autorizare (`/autorizare`) e o navigare de browser, dar nu
   * atinge nimic al contului: doar verifica cererea si o tine minte. Aprobarea propriu-zisa e o
   * actiune de server din panou, care trece prin poarta.
   */
  "/api/hontrio/",
  // aterizari OAuth
  "/api/google-analytics/oauth/callback",
  "/api/google-merchant/oauth/callback",
  "/api/olx/oauth/callback",
];

export function apiFaraPoarta(pathname: string): boolean {
  return API_FARA_POARTA.some((p) => pathname === p || pathname.startsWith(p));
}

/**
 * Poarta pentru rutele /api/**.
 *
 * Asta e „punctul comun" cerut de audit: rutele API nu au layout si nu treceau
 * prin proxy (matcher-ul excludea `api/`), deci nu exista niciun loc in care sa
 * pui o singura verificare pentru cele ~86 de rute. Acum exista.
 */
export async function poartaMfaApi(request: NextRequest): Promise<NextResponse> {
  if (apiFaraPoarta(request.nextUrl.pathname)) return NextResponse.next({ request });
  const { refuz: r, trecere } = await evalueazaCerere(request);
  return r ?? trecere;
}

/**
 * Poarta pentru actiunile de server.
 *
 * DE CE ORICE POST, si nu doar cererile cu antetul `Next-Action`: Next.js are
 * TREI feluri de a invoca o actiune, si numai unul poarta antetul. Calea MPA
 * (`<form action>` fara JS) trimite identificatorul in CORPUL multipart, ca
 * `$ACTION_REF_n` / `$ACTION_ID_<id>`; exista si o forma urlencoded. Verificat in
 * node_modules/next/dist/server/lib/server-action-request-meta.js:
 *   isPossibleServerAction = POST && (antet Next-Action || multipart || urlencoded)
 * O poarta pe antet lasa deci deschisa calea multipart: un POST multipart catre
 * /dashboard/settings ajungea la `deleteAccount`. Iar actiunea ruleaza INAINTE de
 * orice randare, deci nici poarta din layout nu apuca sa existe.
 *
 * Regula „orice POST catre o cale de pagina" nu depinde de forma cererii, deci nu
 * se poate ocoli schimband codificarea si nu se strica la urmatoarea versiune de
 * Next.
 *
 * DE CE NU EXISTA NICIO SCUTIRE DE CALE (nici macar /login/mfa): id-ul actiunii
 * se rezolva dintr-un manifest GLOBAL, nu unul pe pagina
 * (action-handler.js:1027, `serverModuleMap[actionId]`). Adica un POST catre o
 * cale scutita, cu id-ul oricarei alte actiuni din aplicatie, ar fi executat-o.
 * O scutire de cale ar fi fost o usa lasata deschisa cu numele scris pe ea.
 * Pasii care TREBUIE sa mearga cu sesiunea neconfirmata sunt de aceea rute
 * /api/auth/**, nu actiuni de server.
 *
 * Cererile fara sesiune (cumparatorul anonim care plaseaza o comanda, formularul
 * de contact, autentificarea insasi) ies din `evalueazaCerere` pe prima linie.
 */
export async function poartaMfaActiuneServer(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "POST") return null;
  const { refuz: r } = await evalueazaCerere(request);
  return r;
}
