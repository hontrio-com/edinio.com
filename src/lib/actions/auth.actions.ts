"use server";

import { revalidatePath } from "next/cache";
import { idConversieCont } from "@/lib/edinio-marketing/cont-nou";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { sendAccountWelcomeEmail } from "@/lib/email";
import { rateLimit, clientIpFromHeaders } from "@/lib/utils/rate-limit";
import { consumaLimita, reseteazaLimita, mesajLimita } from "@/lib/utils/limita-durabila";
import { idSesiuneCurenta, uitaStareaMfa } from "@/lib/auth/stare-mfa";
import { sesiuneCurentaNeconfirmata } from "@/lib/auth/cere-mfa";
import { COOKIE_SESIUNE, cuDurataNoastra } from "@/lib/supabase/cookie-sesiune";
import {
  citesteCampuriMfa,
  confirmaSesiuneaMfa,
  scrieCampuriMfa,
  trimiteCodMfa,
  verificaCodMfa,
} from "@/lib/auth/flux-mfa";
import {
  COOKIE_ASTEPTARE,
  DURATA_ASTEPTARE_SEC,
  optiuniCookieAsteptare,
  sigileazaSesiune,
} from "@/lib/auth/sesiune-asteptare";
import { puneLaCoada } from "@/lib/edinio-marketing/server/coada-conversii";
import { destinatiiActive } from "@/lib/edinio-marketing/server/destinatii-active";
import { consimtamantulCererii, martoriiCererii } from "@/lib/edinio-marketing/server/consimtamant-server";
import { clientiiStripeAiContului } from "@/lib/abonament/client-stripe";
import { anuleazaAbonamenteleClientilor, platileStripe } from "@/lib/abonament/plati-stripe";
import { logError } from "@/lib/error-logger";
import { COOKIE_INVITATIE, caleaInvitatieiInAsteptare } from "@/lib/echipa/invitatie-in-asteptare";
import { ceOpresteStergereaContului, echipeleMagazinelorContului } from "@/lib/echipa/stergere-cont";

/**
 * IP-ul apelantului. ATENTIE la ce se poate si ce nu se poate face cu el:
 * `x-forwarded-for` e pus de Vercel in fata aplicatiei, deci primul element e
 * de incredere in productie. Nu ne bazam DOAR pe el — la login limitam si pe
 * adresa de email, tocmai pentru cazul in care atacatorul roteste IP-uri.
 */
async function ipApelant(): Promise<string> {
  return clientIpFromHeaders(await headers());
}

/**
 * Limitele de autentificare, intr-un singur loc.
 *
 * De ce sunt necesare aici, si nu ne bazam pe Supabase: `signInWithPassword` e
 * apelat de pe SERVER (e Server Action), deci GoTrue vede IP-ul functiei Vercel,
 * nu al atacatorului. Limitarea per-IP din Supabase e practic anulata — si, mai
 * rau, daca se declanseaza ii loveste pe TOTI utilizatorii deodata.
 */
const LIMITE = {
  // 8 incercari / 15 min per IP, apoi blocare 15 min.
  loginIp:    { limita: 8,  fereastra: 900,  blocare: 900 },
  // 5 incercari / 15 min pe ACELASI email, apoi blocare 30 min. Opreste atacul
  // tintit pe un cont anume chiar daca atacatorul isi schimba IP-ul.
  loginEmail: { limita: 5,  fereastra: 900,  blocare: 1800 },
  // Inregistrarea trimite 2 emailuri Resend + confirmarea Supabase la fiecare apel.
  register:   { limita: 3,  fereastra: 3600, blocare: 3600 },
  // Resetarea trimite un email catre orice adresa data.
  forgot:     { limita: 3,  fereastra: 3600, blocare: 3600 },
} as const;

/*
 * Generarea codului, verificarea lui, plafonul de incercari si citirea/scrierea
 * campurilor MFA au trecut in `src/lib/auth/flux-mfa.ts`.
 *
 * Motivul: pasii care trebuie sa ruleze CU SESIUNEA NECONFIRMATA (verificarea
 * codului, retrimiterea, iesirea din cont) sunt acum rute /api/auth/**, nu
 * actiuni de server — vezi comentariul din src/lib/auth/poarta-mfa.ts despre
 * manifestul GLOBAL de actiuni. Acelasi cod e deci chemat si din rute, si de
 * aici, iar un modul `"use server"` nu poate gazdui ajutoare interne fara sa le
 * transforme in endpointuri publice.
 */


/*
  ═════════════════════════════════════════════════════════════════════════════════════════════
  ⚠ DE CE `login` INTOARCE O DESTINATIE IN LOC SA REDIRECTEZE
  ═════════════════════════════════════════════════════════════════════════════════════════════

  Pana pe 03.09.2026 aici erau trei `redirect(...)`. Documentatia Next spune insa
  limpede: „In a Server Action, `redirect` performs a client-side navigation when
  JavaScript is available" (`next/dist/docs/.../redirect.md`). Adica o navigare
  MOALE: documentul nu se schimba.

  ⚠ CE STRICA ASTA, si e ceva ce eu insumi am sustinut gresit intr-o nota din
  `fara-urmarire.ts` — scrisesem ca redirectarea serverului catre `/login/mfa` e o
  navigare de document, deci acoperita de poarta de cale. Nu e.

  `/login` incarca dinadins Meta, TikTok si Google Ads: acolo ajung oamenii din
  reclame, si tocmai pixelul aseaza `_fbc`. Dar un script INCARCAT nu se descarca
  atunci cand componenta lui se demonteaza. Deci dupa o navigare moale:

    - pe `/login/mfa` — ecranul unde se tasteaza codul — scripturile terte sunt
      inca in pagina, desi poarta de cale spune ca n-au voie acolo;
    - pe `/dashboard` — de unde i-am scos chiar in ziua aceea — la fel, si
      `fbevents.js` isi trage singur `PageView` la fiecare schimbare de istoric
      (masurat pe 01.09.2026). Adica exact ce am reparat dimineata se intorcea pe
      calea cea mai umblata: intrarea obisnuita in aplicatie.

  ⚠ DECI IESIREA DIN `/login` E INTOTDEAUNA UN DOCUMENT NOU. Clientul primeste
  destinatia si o deschide cu `window.location.assign`, care distruge documentul
  vechi cu tot ce s-a incarcat in el.

  ⚠ CE NU SE SCHIMBA: cookie-urile. Sunt asezate mai sus, in aceeasi cerere, iar
  raspunsul actiunii le duce la browser inainte de navigare. Documentul nou pleaca
  deja autentificat.

  ⚠ SI CE COSTA: o incarcare intreaga de pagina la fiecare autentificare, in loc
  de una moale. O data pe sesiune, pe drumul pe care omul oricum asteapta.
*/
export async function login(formData: { email: string; password: string }) {
  const ip = await ipApelant();
  const email = formData.email.trim().toLowerCase();

  // Prima linie, in memorie: taie rafalele fara sa atinga baza.
  if (!rateLimit(`login:${ip}`, 12, 60_000)) {
    return { error: "Prea multe incercari. Incearca din nou peste un minut." };
  }

  // A doua linie, durabila si globala. Limitam pe DOUA chei independente: IP-ul
  // (opreste maturarea a multe conturi de la aceeasi sursa) si adresa de email
  // (opreste atacul tintit pe un cont anume, chiar daca IP-ul se roteste).
  const limIp = await consumaLimita(`login:ip:${ip}`, LIMITE.loginIp.limita, LIMITE.loginIp.fereastra, LIMITE.loginIp.blocare);
  if (!limIp.permis) return { error: mesajLimita(limIp) };

  const limEmail = await consumaLimita(`login:email:${email}`, LIMITE.loginEmail.limita, LIMITE.loginEmail.fereastra, LIMITE.loginEmail.blocare);
  if (!limEmail.permis) return { error: mesajLimita(limEmail) };

  const cookieStore = await cookies();

  /*
   * ---------------------------------------------------------------------------
   * CAUZA, si de ce clientul asta STRANGE cookie-urile in loc sa le scrie
   *
   * `signInWithPassword` intoarce o sesiune VALIDA. Pana la 05.08.2026
   * cookie-urile ei se scriau imediat, iar al doilea factor doar intarzia
   * redirectarea catre panou. Cine avea numai parola era, tehnic, autentificat:
   * nu trebuia decat sa NU urmeze redirectarea si sa cheme direct /api/**, o
   * actiune de server sau /admin (constatarile 1 si 2 din audit).
   *
   * Clientul de mai jos nu scrie nimic in cookie-uri: pune deoparte ce ar fi
   * scris. Dupa ce stim daca respectivul cont are al doilea factor, decidem:
   *   - MFA stins  -> se scriu, exact ca inainte, in aceeasi cerere. Pentru
   *     conturile fara MFA nu se schimba absolut nimic.
   *   - MFA pornit -> NU se scriu. Tokenurile pleaca sigilate spre browser
   *     (AES-256-GCM, cheie care nu paraseste serverul) si redevin sesiune abia
   *     dupa ce codul din email e verificat.
   * ---------------------------------------------------------------------------
   */
  const cookieuriSesiune: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: COOKIE_SESIUNE,
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(deScris) { cookieuriSesiune.push(...deScris); },
      },
    },
  );

  const { data: authData, error } = await supabase.auth.signInWithPassword({
    email,
    password: formData.password,
  });

  if (error || !authData.user || !authData.session) {
    return { error: "Email sau parola incorecta. Incearca din nou." };
  }

  const user = authData.user;
  const sesiune = authData.session;

  function scrieSesiunea() {
    for (const { name, value, options } of cookieuriSesiune) {
      cookieStore.set(name, value, cuDurataNoastra(options));
    }
  }

  // Autentificare reusita: stergem contoarele, ca utilizatorul legitim sa nu
  // ramana pedepsit pentru incercarile esuate de dinainte.
  await Promise.all([
    reseteazaLimita(`login:ip:${ip}`),
    reseteazaLimita(`login:email:${email}`),
  ]);

  /*
   * Profilul se citeste cu SERVICE ROLE, nu cu clientul utilizatorului.
   *
   * Motivul: clientul de mai sus nu si-a persistat sesiunea nicaieri, deci nu ne
   * bazam pe el pentru citirea care decide o poarta de securitate. (`mfa_otp` si
   * `mfa_otp_expires_at`, pe care le intoarce aceeasi functie, chiar sunt scoase
   * din lista alba de SELECT a rolului `authenticated`;
   * `mfa_email_enabled` NU e — il citeste si layout-ul de panou cu clientul
   * utilizatorului.)
   *
   * ESECUL E DELIBERAT „deschis" AICI si „inchis" IN POARTA: daca citirea cade,
   * autentificarea merge mai departe ca inainte (disponibilitate — nu blocam
   * toata lumea pentru o pana de baza), iar poarta, care are propria ei citire,
   * opreste sesiunea daca respectivul cont chiar are MFA. Cele doua straturi
   * gresesc in directii opuse, dinadins.
   */
  const profile = await citesteCampuriMfa(user.id);

  revalidatePath("/", "layout");

  if (profile?.mfa_email_enabled) {
    /*
     * Sigilam INAINTE de a decide ce facem cu cookie-urile, ca sa nu ramanem
     * intr-o stare din care omul nu mai poate nici intra, nici astepta.
     */
    let sigiliu: string | null = null;
    try {
      sigiliu = sigileazaSesiune({
        u: user.id,
        r: sesiune.refresh_token,
        e: Date.now() + DURATA_ASTEPTARE_SEC * 1000,
      });
    } catch (e) {
      console.error("[mfa] sigilarea sesiunii in asteptare a esuat", e);
    }

    if (sigiliu) {
      /*
       * Sesiunea NU se emite. Stergem si eventualele cookie-uri de sesiune deja
       * aflate in browser (o autentificare mai veche, sau alt cont): numele lor
       * sunt exact cele pe care clientul tocmai voia sa le scrie, deci nu
       * ghicim nimic.
       */
      for (const { name } of cookieuriSesiune) cookieStore.delete(name);
      cookieStore.set(COOKIE_ASTEPTARE, sigiliu, optiuniCookieAsteptare());
    } else {
      /*
       * Plasa de siguranta: fara cheia de sigilare nu putem tine sesiunea
       * deoparte. O scriem ca inainte si ne bazam pe poarta din proxy, care o va
       * gasi neconfirmata si o va opri. Mai bine o poarta decat un om blocat
       * afara din contul lui.
       */
      scrieSesiunea();
    }

    // Codul se trimite DUPA ce sesiunea a fost pusa deoparte: daca trimiterea
    // esueaza (plafon atins), omul ajunge oricum pe /login/mfa, de unde poate
    // cere altul — dar fara sesiune valida in mana nimanui.
    await trimiteCodMfa(user.id, user.email!);

    cookieStore.set("mfa_pending", "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: DURATA_ASTEPTARE_SEC, secure: process.env.NODE_ENV === "production" });
    return { mergiLa: "/login/mfa" };
  }

  // Fara al doilea factor: sesiunea se scrie chiar aici, ca pana acum.
  scrieSesiunea();

  /*
   * O invitatie in echipa deschisa in acest browser inainte de intrare (etapa E8 a lucrarii „magazine si roluri”):
   * omul se intoarce la ea, nu in panoul lui si nu la pasii de deschidere a unui magazin. Adresa se construieste doar
   * dintr-un sir cu forma unui jeton. Cu al doilea factor, acelasi lucru il face ruta care verifica codul.
   */
  const invitatie = caleaInvitatieiInAsteptare(cookieStore.get(COOKIE_INVITATIE)?.value);
  if (invitatie) return { mergiLa: invitatie };

  if (!profile?.onboarding_completed) {
    cookieStore.delete("onboarding_done");
    return { mergiLa: "/onboarding/details" };
  }

  // Set cookie so proxy middleware skips onboarding DB check on redirect
  cookieStore.set("onboarding_done", "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30, secure: process.env.NODE_ENV === "production" });

  return { mergiLa: "/dashboard" };
}

/*
 * `verifyMfaLogin` si retrimiterea codului de pe /login/mfa NU mai sunt actiuni
 * de server: sunt rutele POST /api/auth/mfa/verifica si /api/auth/mfa/retrimite.
 *
 * DE CE, pe scurt: sunt singurii pasi care trebuie sa ruleze CU SESIUNEA
 * NECONFIRMATA, iar poarta din proxy opreste orice actiune de server intr-o
 * astfel de sesiune. O scutire pe calea /login/mfa ar fi fost o usa deschisa:
 * id-ul unei actiuni se rezolva dintr-un manifest GLOBAL, nu pe pagina, deci un
 * POST catre calea scutita cu id-ul ORICAREI alte actiuni ar fi executat-o.
 * Explicatia lunga, cu referinte in node_modules, e in src/lib/auth/poarta-mfa.ts.
 */

/**
 * Trimite un cod pentru pornirea/oprirea MFA din Setari.
 *
 * Aici sesiunea e deja confirmata (altfel nici nu se ajunge in Setari), deci
 * ramane actiune de server. Retrimiterea de pe /login/mfa e alta cale.
 */
export async function sendMfaOtp(): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Neautorizat" };
  return await trimiteCodMfa(user.id, user.email);
}

export async function verifyAndEnableMfaEmail(code: string): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const rezultat = await verificaCodMfa(user.id, code);
  if ("error" in rezultat) return rezultat;

  /*
   * Pornirea MFA din Setari CONFIRMA sesiunea curenta.
   *
   * Altfel activarea s-ar intoarce impotriva utilizatorului: in clipa in care
   * `mfa_email_enabled` devine true, poarta ar gasi o sesiune fara confirmare si
   * l-ar arunca la /login/mfa — desi tocmai a dovedit ca are acces la email,
   * introducand codul de aici. Asta ESTE al doilea factor, trecut cu succes.
   *
   * Daca nu putem citi sesiunea, refuzam pornirea in loc sa lasam contul cu MFA
   * activ si nicio sesiune confirmata — adica blocat afara.
   */
  const idSesiune = await idSesiuneCurenta(supabase);
  if (!idSesiune) {
    console.error("[mfa] sesiunea curenta nu a putut fi identificata la pornirea MFA", { userId: user.id });
    return { error: "Nu am putut activa verificarea in doi pasi. Incearca din nou." };
  }

  await scrieCampuriMfa(user.id, { mfa_email_enabled: true });
  await confirmaSesiuneaMfa(user.id, idSesiune);
  uitaStareaMfa(user.id, idSesiune);
  /* Lista sectiunilor din Setari arata starea SALVATA („Verificare în doi pași pornită”), socotita pe server:
     fara reimprospatare, randul ar fi ramas pe „oprită” pana la reincarcarea paginii. */
  revalidatePath("/dashboard/settings");
  return { success: true };
}

export async function verifyAndDisableMfaEmail(code: string): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const rezultat = await verificaCodMfa(user.id, code);
  if ("error" in rezultat) return rezultat;

  // Cu MFA stins poarta iese pe prima intrebare, deci confirmarile nu mai
  // inseamna nimic. Le stergem oricum: sa nu ramana o legatura veche care ar
  // „confirma" din start sesiunile existente daca MFA se reporneste maine.
  await scrieCampuriMfa(user.id, {
    mfa_email_enabled: false,
    mfa_otp: null,
    mfa_otp_expires_at: null,
    mfa_confirmat_la: null,
    mfa_sesiuni_confirmate: [],
  });
  uitaStareaMfa(user.id, await idSesiuneCurenta(supabase));
  /* La fel ca la pornire: randul „Securitate” din lista Setarilor trebuie sa spuna ce e salvat acum. */
  revalidatePath("/dashboard/settings");
  return { success: true };
}

export async function register(formData: {
  full_name: string;
  email: string;
  password: string;
}) {
  const ip = await ipApelant();

  if (!rateLimit(`register:${ip}`, 5, 60_000)) {
    return { error: "Prea multe incercari. Incearca din nou peste un minut." };
  }
  const lim = await consumaLimita(`register:ip:${ip}`, LIMITE.register.limita, LIMITE.register.fereastra, LIMITE.register.blocare);
  if (!lim.permis) return { error: mesajLimita(lim, "Prea multe inregistrari de la aceasta adresa. Incearca mai tarziu.") };

  const supabase = await createClient();

  const { data: dateCont, error } = await supabase.auth.signUp({
    email: formData.email,
    password: formData.password,
    options: {
      data: { full_name: formData.full_name },
    },
  });

  if (error) {
    // Raspuns IDENTIC indiferent daca adresa exista sau nu. Mesajul de dinainte
    // („Exista deja un cont...") transforma formularul intr-un oracol: un atacator
    // putea verifica in masa care adrese sunt inregistrate pe platforma, ceea ce
    // e prima etapa a oricarui atac cu parole reutilizate.
    return {
      error: "Nu am putut finaliza inregistrarea. Verifica datele si incearca din nou.",
    };
  }

  // Send account welcome email + notify admin (fire-and-forget)
  sendAccountWelcomeEmail(formData.email, { name: formData.full_name }).catch(() => {});
  import("@/lib/email").then(({ sendAdminNewUserNotification }) => {
    sendAdminNewUserNotification({ name: formData.full_name, email: formData.email, createdAt: new Date().toISOString() }).catch(() => {});
  }).catch(() => {});

  // Clear stale onboarding cookie from previous session
  const cookieStore = await cookies();
  cookieStore.delete("onboarding_done");

  /*
    ═══ ⚠ SEMNALUL DE CONT NOU, DUS PRINTR-UN JETON DE O SINGURA FOLOSINTA ═══

    Actiunea asta se incheie cu `redirect`, deci NU se intoarce niciodata la
    client pe calea de succes. Masuratoarea `sign_up` nu se poate trage in
    browser de aici — n-are unde.

    ⚠ SI NU SE POATE TRAGE NICI LA SOSIREA PE ONBOARDING: acolo ajunge si cine
    revine peste o saptamana la un cont vechi. Conversia s-ar numara de fiecare
    data, si numarul de conturi noi ar fi de cateva ori mai mare decat adevarul.

    Deci contul nou lasa o urma: un jeton scurt, citit O DATA de browser si sters
    imediat. Poarta doar un uuid — niciun email, niciun nume.

    ⚠ FARA `httpOnly`, dinadins: chiar browserul trebuie sa-l citeasca. E singurul
    cookie al platformei scris anume pentru masurare, si de aceea traieste cinci
    minute, nu mai mult.
  */
  /*
    ⚠ ID-UL E CALCULAT DIN CONT, nu aleator, si nu se scrie daca lipseste contul.

    Un `randomUUID()` (cum era) e unic, dar nu se poate reproduce: serverul n-ar
    putea trimite ACELASI id prin CAPI, si aceeasi inscriere venita pe doua
    drumuri ar aparea ca doua conversii. Vezi `idConversieCont`.

    ⚠ Daca `signUp` n-a intors un utilizator — nu s-a intamplat pana acum pe calea
    de succes, dar tipul lui il ingaduie — nu se scrie niciun jeton. Mai bine o
    inscriere nenumarata decat un id inventat care nu se leaga de nimic.
  */
  const idCont = dateCont?.user?.id;

  /*
    ⚠ HOTARAREA SE CITESTE O SINGURA DATA, si de aceea sta aici, in afara
    ambelor ramuri: si jetonul de masurare, si punerea la coada atarna de ea.
    Doua citiri ar fi putut da, teoretic, doua raspunsuri — si atunci am fi
    scris jetonul si n-am fi trimis conversia, sau pe dos.
  */
  const consim = await consimtamantulCererii();
  const consimMarketing = consim?.marketing === true;

  if (idCont) {
    if (consimMarketing) {
/*
      ═══ ⚠ SI JETONUL DE MASURARE ATARNA DE ACORD ═══

      `edinio_signup` nu tine minte nimic de care are nevoie site-ul: e citit
      EXCLUSIV de `UrmaPalnie`, ca sa traga evenimentul de inscriere. Deci nu e
      „strict necesar" — e o urmarire, si intra sub aceeasi regula ca pixelii.

      Lasat neconditionat, bannerul ar fi fost pe jumatate teatru: refuzam
      pixelii si scriam oricum un identificator de conversie pe terminalul
      omului. Urmarea, acceptata si scrisa aici: palnia de onboarding din browser
      se stinge pentru cine refuza — la fel ca restul masuratorii.
    */
      cookieStore.set("edinio_signup", `${idConversieCont(idCont)}.email`, {
        maxAge: 300,
        path: "/",
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      });
    }
  }

  /*
    ═══ ⚠ SI PE SERVER, CATRE FURNIZORII DE RECLAME ═══

    Acelasi cont nou pleaca si din browser (`UrmaContNou`), si de aici. Cele doua
    poarta ACELASI `event_id` — amprenta calculata din contul asta — deci
    furnizorii le unesc si numara O conversie, nu doua.

    ⚠ DE CE E NEVOIE DE amandoua: browserul se pierde la blocante de reclame si
    la cine inchide pagina prea repede; serverul nu vede niciodata ce n-a ajuns
    la el. Impreuna acopera mai mult decat oricare singur.

    ⚠ SE TRIMITE DOAR AMPRENTA, niciodata emailul. Trimiterea unui email cu hash
    ar creste mult potrivirea, dar e o hotarare cu urmari legale, nu una tehnica
    — si nu e a mea. Vezi nota din `sarcina-tiktok.ts`.
  */
  if (idCont) {
    await puneLaCoada(
      { name: "sign_up", signup_origin: "email", event_id: idConversieCont(idCont) },
      {
        ctx: { ip, userAgent: (await headers()).get("user-agent") },
        amprentaOmului: consim?.vid ?? idCont,
      /*
        ⚠ SI MARTORII LASATI DE PIXELI. Lipseau tocmai de la conversiile scumpe:
        `_fbc` poarta id-ul clicului pe reclama, adica legatura directa dintre
        inscriere si campania platita. Existau in fiecare cerere si nu-i citea
        nimeni aici.

        ⚠ Nicio hotarare legala noua: exista numai daca pixelul a rulat, adica
        numai dupa ce omul a acordat marketing.
      */
      martori: await martoriiCererii(),
      },
      destinatiiActive(),
      { fel: "cookie", stare: consim },
    );
  }

  revalidatePath("/", "layout");
  /* Contul facut de pe pagina obisnuita de un om cu o invitatie deschisa in browser: se intoarce la invitatie. */
  redirect(caleaInvitatieiInAsteptare(cookieStore.get(COOKIE_INVITATIE)?.value) ?? "/onboarding/details");
}

export async function forgotPassword(email: string) {
  const ip = await ipApelant();
  const adresa = email.trim().toLowerCase();

  if (!rateLimit(`forgot:${ip}`, 5, 60_000)) {
    // Raspuns de succes chiar si cand limitam: altfel diferenta de mesaj devine
    // tot un oracol de enumerare.
    return { success: true };
  }

  // Doua chei: IP-ul (bombardare de la o sursa) si adresa tinta (o singura
  // victima inundata cu emailuri de resetare de la mai multe IP-uri).
  const [limIp, limAdresa] = await Promise.all([
    consumaLimita(`forgot:ip:${ip}`, LIMITE.forgot.limita, LIMITE.forgot.fereastra, LIMITE.forgot.blocare),
    consumaLimita(`forgot:email:${adresa}`, LIMITE.forgot.limita, LIMITE.forgot.fereastra, LIMITE.forgot.blocare),
  ]);
  if (!limIp.permis || !limAdresa.permis) return { success: true };

  const supabase = await createClient();

  await supabase.auth.resetPasswordForEmail(adresa, {
    redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback?next=/reset-password`,
  });

  // Mereu acelasi raspuns, indiferent de rezultat: pagina afiseaza deja mesajul
  // neutru „Daca exista un cont cu aceasta adresa...". Un mesaj de eroare
  // diferentiat ar spune atacatorului care adrese sunt inregistrate.
  return { success: true };
}

export async function resetPassword(password: string) {
  const supabase = await createClient();

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    return { error: "Nu am putut reseta parola. Link-ul poate fi expirat." };
  }

  return { success: true };
}


/**
 * Schimbarea parolei din Setari.
 *
 * Cerea DOAR sesiunea, si se facea direct din browser cu
 * `supabase.auth.updateUser({ password })`. Orice sesiune imprumutata — laptop
 * lasat deschis, cookie exfiltrat, XSS — devenea preluare DEFINITIVA: atacatorul
 * punea alta parola, iar GoTrue inchide automat toate celelalte sesiuni, deci
 * proprietarul real era dat afara pe loc si nu mai putea intra.
 *
 * Acum: parola veche e obligatorie, iar o provocare MFA neterminata blocheaza
 * operatiunea.
 */
export async function schimbaParola(
  parolaVeche: string,
  parolaNoua: string,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Neautorizat" };

  if (parolaNoua.length < 8) return { error: "Parola noua trebuie sa aiba cel putin 8 caractere." };
  if (!parolaVeche) return { error: "Introdu parola actuala." };

  const lim = await consumaLimita(`schimba-parola:${user.id}`, 5, 900, 900);
  if (!lim.permis) return { error: mesajLimita(lim, "Prea multe incercari. Incearca mai tarziu.") };

  // Semantica noua: nu „exista un cod in curs?", ci „sesiunea asta a trecut de
  // al doilea factor?". Diferenta conta chiar aici: inainte, dupa 10 minute
  // provocarea expira si schimbarea parolei se debloca singura.
  if (await sesiuneCurentaNeconfirmata(user.id)) {
    return { error: "Finalizeaza autentificarea in doi pasi inainte de a schimba parola." };
  }

  /*
   * Verificarea parolei vechi se face pe un client SEPARAT, fara cookie-uri.
   * Cu clientul obisnuit, `signInWithPassword` ar rescrie sesiunea curenta — iar
   * la parola gresita ar putea chiar sa o strice.
   */
  const { createClient: clientCurat } = await import("@supabase/supabase-js");
  const verificator = clientCurat(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { error: eroareParola } = await verificator.auth.signInWithPassword({
    email: user.email,
    password: parolaVeche,
  });
  if (eroareParola) return { error: "Parola actuala este incorecta." };

  const { error } = await supabase.auth.updateUser({ password: parolaNoua });
  if (error) return { error: "Nu am putut schimba parola." };

  await reseteazaLimita(`schimba-parola:${user.id}`);
  return { success: true };
}

/*
 * `logout` NU mai e actiune de server: e ruta POST /api/auth/iesire.
 *
 * Iesirea din cont trebuie sa functioneze si dintr-o sesiune pe care poarta o
 * refuza — altfel omul ramane inchis intr-un panou care nu-i raspunde la nimic,
 * fara nicio usa. Rutele /api/auth/** sunt singurele scutite de poarta, tocmai
 * pentru asta. Formularele de deconectare trimit direct acolo, deci merg si fara
 * JavaScript.
 */

/**
 * Stergerea definitiva a contului.
 *
 * Doua lipsuri, amandoua cu consecinte reale:
 *
 *  1. Nu cerea NIMIC in plus fata de sesiune. O sesiune imprumutata putea sterge
 *     ireversibil contul, magazinele si comenzile. Acum cere parola.
 *  2. Nu anula abonamentul Stripe. Contul disparea din baza, dar abonamentul
 *     ramanea activ si clientul continua sa fie taxat luni la rand, fara sa mai
 *     aiba unde sa se conecteze ca sa-l opreasca.
 */
export async function deleteAccount(parola?: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Neautorizat" };

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return { error: "Stergerea contului nu este disponibila momentan. Contactati suportul." };

  const lim = await consumaLimita(`sterge-cont:${user.id}`, 3, 900, 900);
  if (!lim.permis) return { error: mesajLimita(lim, "Prea multe incercari. Incearca mai tarziu.") };

  /*
   * Verificare MFA PROPRIE, ca la `schimbaParola`, nu doar poarta din proxy.
   *
   * Operatiunea e ireversibila si sterge magazinele si comenzile. Poarta o
   * acopera deja, dar exact asta a fost problema pe 05.08: o singura poarta,
   * intr-un singur loc, se dovedeste ocolibila pe o cale la care nu te astepti.
   * O actiune ireversibila merita sa nu depinda de un singur strat.
   */
  if (await sesiuneCurentaNeconfirmata(user.id)) {
    return { error: "Finalizeaza autentificarea in doi pasi inainte de a sterge contul." };
  }

  // Reconfirmarea parolei: operatiunea e IREVERSIBILA.
  if (!parola) return { error: "Introdu parola pentru a confirma stergerea." };
  const { createClient: clientCurat } = await import("@supabase/supabase-js");
  const verificator = clientCurat(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { error: eroareParola } = await verificator.auth.signInWithPassword({
    email: user.email,
    password: parola,
  });
  if (eroareParola) return { error: "Parola este incorecta." };

  /*
   * ⚠ Limita se consuma la :622, INAINTE de MFA si INAINTE de parola, si pe drumul asta nu se
   * reseteaza nicaieri, spre deosebire de `schimbaParola` (:589) si de login (:186-187). Deci
   * trei apasari, fie ele si nevinovate dupa o cadere, inchideau butonul 15 minute.
   *
   * ⚠ Se reseteaza DOAR dupa ce parola s-a dovedit corecta, deci nu se da nimic pe gratis: cine
   * a dovedit parola poate sterge contul oricum.
   */
  await reseteazaLimita(`sterge-cont:${user.id}`);

  const admin0 = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  /*
   * ⚠ UN MAGAZIN CU ECHIPA NU DISPARE ODATA CU CONTUL PROPRIETARULUI (etapa E8 din docs/magazine-si-roluri/PLAN.md).
   * Stergerea contului sterge si magazinele lui, iar oamenii care lucreaza in ele ar ramane dintr-odata fara magazin.
   * Proprietarul hotaraste intai ce se intampla cu el: muta proprietatea, scoate oamenii, ori sterge magazinul.
   * Se verifica INAINTEA anularii abonamentelor: un refuz aici nu lasa nimic schimbat. „Nu stiu” opreste stergerea.
   * Regula si textele: `lib/echipa/stergere-cont.ts`.
   */
  const echipe = await echipeleMagazinelorContului(admin0, user.id);
  if (echipe === null) return { error: "Nu am putut verifica echipele magazinelor tale, deci contul nu a fost șters. Încearcă din nou peste câteva minute." };
  const opresteEchipa = ceOpresteStergereaContului(echipe);
  if (opresteEchipa) return { error: opresteEchipa };

  // Anuleaza abonamentele INAINTE de stergere: dupa ce randurile dispar nu mai
  // exista de unde afla clientii Stripe, si omul ramane taxat.
  //
  // TOTI clientii Stripe ai contului (etapa E3 din docs/magazine-si-roluri/PLAN.md): fiecare magazin are abonamentul
  // si clientul lui, plus platile care inca isi asteapta magazinul si clientul vechi, de pe cont. Pana la E3 era unul
  // singur, de pe cont: cu doua magazine, al doilea abonament ar fi ramas viu dupa stergerea contului.
  const { clienti: clientiStripe, necitit: clientiNecititi } = await clientiiStripeAiContului(admin0, user.id);
  /*
   * „Nu stiu” opreste stergerea, ca la echipe (01.12.2026). Pana acum o lista care putea fi incompleta doar se scria in
   * jurnalul serverului, iar stergerea mergea mai departe: omul putea ramane taxat pentru un abonament neanulat, fara
   * cont din care sa-l opreasca. Pana aici nu s-a schimbat nimic, deci poate incerca din nou.
   *
   * Lista cuprinde clientul de pe coloana veche a contului numai daca nu e al unui magazin care a trecut la alt om
   * (mutarea proprietatii): abonamentul aceluia il plateste proprietarul lui de acum. Vezi `clientiiStripeAiContului`.
   */
  if (clientiNecititi) {
    console.error("[deleteAccount] clientii Stripe ai contului nu s-au putut citi; stergerea s-a oprit", { userId: user.id });
    return { error: "Nu am putut verifica abonamentele tale, deci contul nu a fost șters. Încearcă din nou peste câteva minute." };
  }
  /*
   * ⚠ SE ANULEAZA TOT CE AR MAI PUTEA TAXA OMUL, SI UN ESEC OPRESTE STERGEREA (01.12.2026).
   *
   * Pana acum se anulau numai abonamentele „active”, iar esecul fiecarei anulari era inghitit. Doua feluri de
   * abonamente ramaneau astfel in viata dupa ce contul disparea:
   *   - cele cu plata restanta (`past_due`): Stripe le mai reincearca saptamani, iar cardul refacut intre timp e taxat
   *     pentru un cont care nu mai exista;
   *   - cele a caror anulare a cazut (Stripe n-a raspuns o clipa).
   * In amandoua, omul era taxat luna de luna, fara cont din care sa opreasca plata si fara rand in baza dupa care sa
   * fie gasit. De aceea aceeasi regula ca la stergerea unui magazin (`anuleazaAbonamenteleClientilor`): tot ce nu e
   * incheiat se anuleaza, iar la primul esec nu se mai sterge nimic. Omul poate incerca din nou; daca o parte s-a
   * anulat deja, mesajul o spune si il trimite la suport, iar suportul afla din jurnal.
   */
  if (clientiStripe.length > 0) {
    const plati = platileStripe();
    const anulare = plati ? await anuleazaAbonamenteleClientilor(plati, clientiStripe) : { anulate: 0, esec: true };
    if (anulare.esec) {
      await logError({
        action: "deleteAccount.abonamentNeanulat",
        message: `stergerea contului s-a oprit: un abonament de plata nu a putut fi anulat (${anulare.anulate} anulate inainte)`,
        severity: "critical",
        userId: user.id,
        details: { anulate: anulare.anulate, clienti: clientiStripe.length },
      });
      return {
        error: anulare.anulate > 0
          ? "O parte din abonamente au fost anulate, dar nu toate, deci contul NU a fost șters. Scrie-ne din Suport, ca să ducem noi ștergerea la capăt."
          : "Abonamentul nu a putut fi anulat, deci contul nu a fost șters. Încearcă din nou peste câteva minute.",
      };
    }
  }

  /*
   * ⚠ AICI ERA O STERGERE CARE NU FACEA NIMIC, SI A FOST SCOASA. Nu o pune la loc.
   *
   * Randul era `await supabase.from("users_profile").delete().eq("id", user.id)`, cu clientul
   * cu RLS. `users_profile` are RLS pornit si NICIO politica de DELETE, deci atingea zero
   * randuri si nu dadea eroare. Rezultatul nici nu era citit. Comentariul de deasupra spunea
   * ca restul pleaca in cascada de aici, si era fals: nimic nu refera `users_profile`.
   *
   * ⚠ SI NU TREBUIE FACUT SA MEARGA, desi asta pare reparatia. Doua motive:
   *   1. e de prisos: `users_profile` e COPILUL lui `auth.users` (`on delete cascade`), deci
   *      stergerea utilizatorului de mai jos il ia oricum;
   *   2. ar fi PAGUBITOR: ar sterge profilul INAINTE de `deleteUser`, iar daca acela cade
   *      dupa, ramane login viu si profil sters. Exact starea despicata de care ne temeam,
   *      si care azi nu se poate produce tocmai fiindca randul nu exista.
   *
   * Cascada adevarata incepe la `admin.auth.admin.deleteUser` de mai jos, unde eroarea CHIAR
   * se verifica.
   */

  // Delete auth user via admin client
  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await admin.auth.admin.deleteUser(user.id);
  /*
   * ⚠ MESAJUL SPUNE SI CE S-A INTAMPLAT DEJA, nu doar ca n-a mers.
   *
   * Cand se ajunge aici, abonamentul Stripe a fost DEJA anulat mai sus, in blocul care cheama
   * `anuleazaAbonamenteleClientilor`. Ordinea aceea ramane dinadins: mutata dupa stergere, ar
   * deschide capcana inversa, adica stergerea trece, anularea cade, si omul ramane taxat fara
   * cont si fara sa mai existe de unde afla `stripe_customer_id`.
   *
   * ⚠ Si nu mai invita la reapasare: `consumaLimita` pe cheia `sterge-cont`, de la intrarea in
   * functie, da trei incercari la 900 de secunde si se consuma inaintea parolei. Textul e scurt
   * fiindca se arata cu durata implicita a toastului; unul de cinci randuri ar disparea necitit.
   *
   * ⚠ Aici scrisesem intai numere de rand, `(:657-672)` si `:622`. Au fost scoase, nu inlocuite:
   * primul se invechise CHIAR IN SESIUNEA in care l-am scris, fiindca tot eu inserasem zece
   * randuri deasupra. Un numar nou ar putrezi la fel; numele lucrului, nu.
   */
  if (error) {
    return { error: "Contul NU a fost sters, dar abonamentul a fost deja anulat. Nu reincerca: scrie-ne la suport si ducem noi stergerea la capat." };
  }

  await supabase.auth.signOut();
  const cs = await cookies();
  cs.delete("onboarding_done");
  redirect("/login");
}

export async function trackOnboardingStep(step: "details" | "aspect" | "plan") {
  /*
    ⚠ „aspect" E PASUL NOU DIN 27.09.2026, intre date si plan. Ordinea de mai jos
    tine pasul MAXIM atins, deci un om care revine la pasul 1 nu coboara. Valoarea
    vine din browser (e Server Action), deci ce nu e in lista nu se scrie.
  */
  const stepOrder: Record<string, number> = { registered: 0, details: 1, aspect: 2, plan: 3, completed: 4 };
  if (!(["details", "aspect", "plan"] as string[]).includes(step)) return;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  const { createAdminClient: getAdmin } = await import("@/lib/supabase/admin");
  const admin = getAdmin();
  const { data } = await admin.from("users_profile").select("onboarding_step").eq("id", user.id).single();
  const currentStep = (data as unknown as { onboarding_step?: string })?.onboarding_step ?? "registered";
  if (stepOrder[step] > (stepOrder[currentStep] ?? 0)) {
    await admin.from("users_profile").update({ onboarding_step: step } as never).eq("id", user.id);
  }
}
