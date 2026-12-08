"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { areCuiDeFacturare, type FirmaFacturare } from "@/lib/billing/firma-abonament";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWelcomeEmail } from "@/lib/email";
import { logError } from "@/lib/error-logger";
import { aduSiVerificaPlata } from "@/lib/edinio-marketing/server/plata-stripe";
import { NON_STORE_SEGMENTS } from "@/lib/segmente-rezervate";
import { esteSlugDeMagazinDemo } from "@/lib/teme/gazde-demo";
import { culoareaPesteTema, culoareValida, stilDupaId } from "@/lib/onboarding/aspect";
import { CULOARE_MAGAZIN_RE } from "@/lib/storefront/culoare-magazin";
import { designInitial } from "@/lib/onboarding/design-initial";
import type { DesignContext } from "@/lib/storefront/design/types";
import { temaDupaCheie } from "@/lib/teme/teme";
import { citesteLoculPentruDemo, motivulLimitei } from "@/lib/teme/limita-demo";
import { aplicaTema } from "@/lib/actions/store-design.actions";
import { abonamentulMagazinului, abonamentulSeCitesteDePeCont } from "@/lib/abonament/magazin";
import { abonamentulPentruMagazinNou } from "@/lib/abonament/magazin-nou";
import { magazinulAreTestarea, pornesteTestarea } from "@/lib/abonament/testare";
import { puneLaCoada } from "@/lib/edinio-marketing/server/coada-conversii";
import { destinatiiActive } from "@/lib/edinio-marketing/server/destinatii-active";
import { consimtamantulCererii, martoriiCererii } from "@/lib/edinio-marketing/server/consimtamant-server";
import { eAbonamentPlatitActiv } from "@/lib/abonament/forma";
import { magazinulMeu, magazinulNumit } from "@/lib/acces/magazin";
import { DOAR_PROPRIETARUL, type Cerinta } from "@/lib/acces/cerinte";
import { poateAdaugaMagazine } from "@/lib/magazine-multiple/comutator-functie";

/*
 * Adresa magazinului se valideaza AICI, pe server, nu doar in formular.
 *
 * Pana pe 05.08.2026 singura validare (zod + slugify) traia in componenta de
 * onboarding, adica in browser, iar apelantul citeste slug-ul din
 * sessionStorage — deci nici nu era nevoie de un apel brut de actiune, era
 * destul devtools. Migratia din 04.08 a inchis doar UPDATE-ul pe `slug`;
 * INSERT-ul a ramas deschis.
 *
 * Ce scapa apoi din aplicatie: rutele de intoarcere de la plata construiesc
 * `new URL(`/${slug}/confirm...`, baseUrl)`. Un slug care incepe cu „/" face din
 * asta „//evil.com/confirm..." — adica schimba GAZDA, nu calea. Rezultatul e ca
 * https://www.edinio.com/api/stripe/return?... raspunde 307 catre alt domeniu:
 * redirectare deschisa, gazduita pe domeniul platformei, buna de phishing cu
 * marca Edinio. Cine scoate verificarea de mai jos redeschide exact asta.
 *
 * Regula e mai stricta decat cea din formular (care accepta si „---"): minim 3,
 * maxim 50, fara liniuta la capete. Lista de segmente rezervate NU se copiaza
 * aici — vine din `src/lib/segmente-rezervate.ts`, aceeasi lista pe care o
 * citeste si proxy-ul (si pe care o verifica o proba impotriva rutelor de pe disc).
 *
 * Liniutele de la capete se TAIE, nu se refuza. `slugify` le taie deja, dar
 * formularul scurteaza rezultatul la 50 de caractere DUPA aceea, si taietura
 * poate cadea exact pe o liniuta. Un refuz acolo ar pica in ultimul pas al
 * onboarding-ului, pe un slug pe care omul nu l-a scris el.
 */
const SLUG_MAGAZIN = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

function normalizeazaSlug(brut: string): string {
  return (brut ?? "").trim().replace(/^-+|-+$/g, "");
}

function motivSlugRespins(slug: string): string | null {
  if (!SLUG_MAGAZIN.test(slug)) {
    return "Adresa magazinului trebuie sa aiba intre 3 si 50 de caractere, doar litere mici, cifre si liniute, si sa nu inceapa sau sa se termine cu liniuta.";
  }
  // Si `tema-*`: adresele magazinelor demo ale temelor (etapa 19), care stau si pe subdomeniile lor.
  if (NON_STORE_SEGMENTS.has(slug) || esteSlugDeMagazinDemo(slug)) {
    return "Aceasta adresa este rezervata de platforma. Alege alta.";
  }
  return null;
}

/**
 * Asteapta abonamentul platit al magazinului abia creat: `true` cand e pe el, `false` dupa `pana` ms. Pentru datele
 * demo ale temei alese la inscriere (vezi `createBusiness`): limita lor se citeste din planul MAGAZINULUI. Neexportata:
 * in fisierul asta orice export e o actiune de server, adica un capat HTTP.
 *
 * Din etapa E3 abonamentul care astepta magazinul trece pe el chiar la creare, deci prima citire raspunde de obicei
 * „da”. Asteptarea ramane pentru starea „de pe cont” (`ABONAMENT_DE_PE_CONT=1`), unde planul il scrie webhook-ul.
 */
async function asteaptaPlanulPlatit(db: ReturnType<typeof createAdminClient>, businessId: string, pana: number): Promise<boolean> {
  const limita = Date.now() + pana;
  for (;;) {
    if (eAbonamentPlatitActiv(await abonamentulMagazinului(db, businessId))) return true;
    if (Date.now() >= limita) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
}

export async function createBusiness(data: {
  business_name: string;
  tagline?: string;
  phone: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  city?: string;
  county?: string;
  slug: string;
  logo_url?: string;
  cover_url?: string;
  primary_color: string;
  // NU exista `plan` aici, intentionat. Planul e decis EXCLUSIV pe server:
  // planurile platite vin din webhook-ul Stripe (checkout.session.completed /
  // invoice.payment_succeeded); fara plata confirmata nu se creeaza magazinul. Cand
  // parametrul exista, oricine putea trimite `plan: "ultra"` si primea planul
  // cel mai scump fara sa plateasca.
  //
  /*
    ATENTIE: ID-UL SESIUNII STRIPE, cand omul vine de la o plata. NU e un
    "am platit" pe cuvantul clientului: serverul il duce la Stripe si intreaba
    acolo. Un id inventat da "n-a platit", adica magazinul nu se creeaza —
    partea sigura.
  */
  sesiuneStripe?: string;
  /**
   * Stilul ales la pasul „Aspectul" (`lib/onboarding/aspect.ts`). Venit din
   * browser, deci trece prin `stilDupaId`: un id necunoscut da stilul clasic.
   * Din 16.11.2026 pasul alege o tema; stilul il mai poarta doar ciornele de dinainte.
   */
  stil?: string;
  /**
   * Tema aleasa la pasul „Aspect” (din 16.11.2026). Venita din browser, deci trece prin
   * `temaDupaCheie`: o cheie necunoscuta lasa designul stilului.
   */
  tema?: string;
  /** Bifa „Importă și datele demo” de la acelasi pas: doar un `true` adevarat, si doar cat incape planul. */
  dateDemo?: boolean;
  /**
   * Firma verificata in ANAF de `/api/stripe/checkout`, cand omul a platit din
   * onboarding: acolo magazinul nu exista inca, deci datele n-aveau unde sa se
   * scrie. `business_name` de mai sus ramane numele afisat (`store_name`).
   */
  firma?: FirmaFacturare;
  /**
   * Omul a ales testarea gratuita pe pagina de plan (readusa pe 08.12.2026). E doar o cerere: DREPTUL il hotaraste
   * baza (`porneste_testarea`), iar o plata care asteapta magazinul trece inaintea ei.
   */
  testare?: boolean;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Nu esti autentificat." };

  const slug = normalizeazaSlug(data.slug);
  // Venita de la client, deci se primeste doar cu un CUI care trece cifra de control.
  const firma = data.firma && areCuiDeFacturare(data.firma.cui) && data.firma.business_name?.trim()
    ? data.firma
    : null;
  const motiv = motivSlugRespins(slug);
  if (motiv) return { error: motiv };

  /*
    ⚠ AL DOILEA MAGAZIN (etapa E5 din docs/magazine-si-roluri/PLAN.md). Un cont care are deja un magazin poate
    deschide altul numai daca „Adaugă un magazin” e pornit pentru el (`MAGAZINE_MULTIPLE`). Poarta sta AICI, nu doar pe
    pagina si pe buton: actiunea se poate chema direct. Primul magazin al unui cont (inscrierea) nu e atins.
    `magazinulNumit` fara nume raspunde „fara-magazin” doar cand contul chiar n-are niciunul.
  */
  const areMagazin = await magazinulNumit(supabase, user.id, undefined, DOAR_PROPRIETARUL);
  if (areMagazin.fel === "eroare") return { error: "Nu am putut verifica magazinele contului. Încearcă din nou." };
  if (areMagazin.fel !== "fara-magazin" && !poateAdaugaMagazine(user.id)) {
    return { error: "Contul tău are deja un magazin." };
  }

  /*
    ═══════════════════════════════════════════════════════════════════════════
    ⚠ FARA PLATA SAU TESTARE, FARA MAGAZIN
    ═══════════════════════════════════════════════════════════════════════════

    Pe 12.10.2026 testarea gratuita a fost scoasa, iar pe 08.12.2026 a fost readusa
    (vezi mai jos). Magazinul se creeaza NUMAI cand:
      - Stripe confirma plata sesiunii cu care s-a intors omul, sau
      - omul are deja un abonament platit care ASTEAPTA un magazin (webhook-ul a
        ajuns primul, ori l-a asezat un administrator), sau
      - omul a ales testarea gratuita si baza i-o da (primul magazin, o data).

    ⚠ DIN ETAPA E3 (docs/magazine-si-roluri/PLAN.md) ABONAMENTUL E AL MAGAZINULUI,
    iar fiecare magazin nou CONSUMA o plata. Pana atunci ajungea „contul are un
    plan platit”, deci un cont platit putea crea oricate magazine pe el. Acum
    randul platit care asteapta trece pe magazinul nou chiar in tranzactia care il
    creeaza (declansatorul din baza), iar o sesiune platita care a creat deja un
    magazin nu mai creeaza altul. Vezi `lib/abonament/magazin-nou.ts`.

    ⚠ DE CE INAINTE DE INSERT, nu dupa. Un magazin creat si apoi lasat fara plan
    ar fi ramas ACTIV PE VECI: `getInactiveReason` socoteste `free` fara data de
    expirare drept cont activ (asa sunt conturile care nu si-au terminat
    onboarding-ul). Deci intrebarea se pune inainte sa existe ceva de lasat in urma.

    ⚠ „NU STIU" NU E „N-A PLATIT". La `indisponibil` (Stripe n-a raspuns) se
    refuza la fel, dar cu alt motiv: pagina reincearca singura, fiindca intre timp
    webhook-ul aseaza de obicei planul, iar a doua cerere trece prin ramura
    „abonament activ". Omul nu e trimis la o plata noua: ar fi platit de doua ori.

    SE INTREABA STRIPE, nu clientul: `data.sesiuneStripe` e doar un id. Un id
    inventat sau al altcuiva da „n-a platit".
  */
  const adminDb = createAdminClient();
  const plata = data.sesiuneStripe
    ? await aduSiVerificaPlata(data.sesiuneStripe, user.id)
    : ({ ok: false, motiv: "fara-sesiune" } as const);

  const abonament = await abonamentulPentruMagazinNou(adminDb, user.id, plata);
  let testarePornita = false;
  if (!abonament.ok) {
    if (abonament.motiv === "indisponibil") {
      return {
        error: "Nu am putut confirma plata cu Stripe chiar acum. Datele magazinului sunt păstrate; reîncearcă în câteva secunde.",
        plataNeconfirmata: true as const,
      };
    }
    if (abonament.motiv === "plata-folosita") {
      return { error: "Plata aceasta a creat deja un magazin. Reîncarcă pagina ca să intri în panou." };
    }
    /*
      ═══ ⚠ TESTAREA GRATUITA (readusa pe 08.12.2026), NUMAI PE „N-A PLATIT” ═══

      Se ajunge aici doar cand STIM ca nu e nicio plata (`fara-plata`): o plata confirmata sau un abonament platit care
      asteapta a trecut deja pe ramura de sus, iar „nu stiu” (`indisponibil`) a iesit mai devreme. Cine tocmai a
      platit nu primeste, deci, si o testare (nici `trial_start` langa `purchase` pentru acelasi om).

      ⚠ NUMAI PRIMUL MAGAZIN: „Adaugă un magazin” ramane platit (hotararea lui). Baza o verifica si ea.

      ⚠ DREPTUL IL HOTARASTE BAZA (`porneste_testarea`, vezi `lib/abonament/testare.ts`), intr-o tranzactie: o
      citire facuta aici si o scriere facuta dupa ar fi lasat loc unei a doua cereri intre ele. Randul scris de ea
      ASTEAPTA magazinul, iar declansatorul il muta pe magazin chiar in tranzactia care il creeaza, ca pe o plata.
    */
    if (data.testare !== true || areMagazin.fel !== "fara-magazin") {
      return { error: "Ca să creezi magazinul, alege un plan și finalizează plata." };
    }
    const pornire = await pornesteTestarea(adminDb, user.id);
    if (pornire.fel === "eroare") {
      await logError({ action: "createBusiness.testare", message: pornire.mesaj, userId: user.id, severity: "critical" });
      return { error: "Nu am putut porni testarea gratuită. Datele magazinului sunt păstrate; încearcă din nou." };
    }
    if (pornire.fel === "refuzata") {
      return {
        error: "Perioada de testare gratuită a fost folosită deja pe acest cont. Alege un plan ca să creezi magazinul.",
        testareRefuzata: true as const,
      };
    }
    testarePornita = true;
  }

  const { data: business, error: bizError } = await supabase
    .from("businesses")
    .insert({
      user_id: user.id,
      type: "ministore",
      slug,
      business_name: firma?.business_name || data.business_name,
      ...(firma ? {
        store_name: data.business_name,
        cui: firma.cui,
        reg_com: firma.reg_com || null,
      } : {}),
      tagline: data.tagline || null,
      phone: data.phone,
      whatsapp: data.whatsapp || null,
      email: data.email || null,
      address: data.address || firma?.address || null,
      city: data.city || firma?.city || null,
      county: data.county || firma?.county || null,
      store_address: data.address || null,
      store_city: data.city || null,
      store_county: data.county || null,
      logo_url: data.logo_url || null,
      cover_url: data.cover_url || null,
      /* Text venit din browser, pus in CSS-ul magazinului: numai `#rrggbb`. */
      primary_color: culoareValida(data.primary_color),
    })
    .select()
    .single();

  if (bizError) {
    if (bizError.code === "23505") {
      return { error: "Aceasta adresa de magazin este deja folosita. Alege alta." };
    }
    await logError({ action: "createBusiness", message: bizError.message, details: { code: bizError.code, hint: bizError.hint, slug }, userId: user.id, severity: "critical" });
    return { error: "Nu am putut crea magazinul. Incearca din nou." };
  }

  // Create store settings
  await supabase.from("store_settings").insert({ business_id: business.id });

  /*
    Magazinul trebuie sa fi luat abonamentul care il astepta (declansatorul `businesses_revendica_abonamentul`, in
    aceeasi tranzactie cu crearea). Daca nu l-a luat, doua cereri au pornit deodata pe aceeasi plata si cealalta a
    ajuns prima: magazinul acesta exista, dar e inchis pana la o plata. Nu se sterge de aici (omul il vede si il poate
    plati), dar se striga, fiindca nu trebuia sa se intample.
  */
  if (!abonamentulSeCitesteDePeCont() && (await abonamentulMagazinului(adminDb, business.id)).stare === "lipsa") {
    await logError({
      action: "createBusiness.faraAbonament",
      message: "magazin creat fara abonament: plata care il astepta a fost luata de alt magazin",
      details: { slug },
      userId: user.id,
      severity: "critical",
    });
  }

  /*
    ⚠ ASPECTUL ALES LA INSCRIERE (27.09.2026): antetul si subsolul stilului, plus
    hero-ul cu numele magazinului, aprins. Fara el, un magazin nou n-avea hero
    deloc (se aprinde doar cu bannere sau cu slogan, iar la inscriere nu exista
    niciunul), deci pagina incepea direct cu o grila goala.

    Se scrie un design INTREG, construit din cel clasic: `parseStoreDesign` il
    impaca la fiecare citire cu datele magazinului, deci bannerele adaugate mai
    tarziu schimba singure varianta hero-ului (n-are `variantOverride`), iar
    sectiunile aprinse din „Editeaza magazinul" apar in continuare.

    ⚠ NU OPRESTE CREAREA: magazinul exista deja. O scriere cazuta lasa designul
    clasic, adica exact ce primea oricine pana azi.
  */
  {
    const stil = stilDupaId(data.stil);
    const ctx: DesignContext = {
      primaryColor: business.primary_color ?? culoareValida(data.primary_color),
      pageContent: {},
      features: {},
      coverUrl: null,
      tagline: null,
    };
    const design = designInitial(stil.id, ctx);
    const { error: designError } = await supabase
      .from("store_settings")
      .update({ storefront_design: design as never, storefront_design_pub_at: new Date().toISOString() } as never)
      .eq("business_id", business.id);
    if (designError) {
      await logError({ action: "createBusiness.design", message: designError.message, details: { code: designError.code, stil: stil.id }, userId: user.id });
    }
  }

  /*
    ⚠ TEMA ALEASA LA INSCRIERE (16.11.2026, cerut de el: „La Aspect in loc de stilul
    magazinului, adaugi Teme”).

    Pe ACELASI drum ca pagina „Teme” (`aplicaTema`): designul de mai sus intra in
    Istoric (deci „Pune la loc” il readuce), tema se publica cu identitatea ei
    (culoare, fundal, fonturi), iar semnul ei o arata ca aplicata in pagina „Teme”.

    Datele demo (bifa, pornita la intrare): doar cu `true` si doar cat incape planul,
    citit abia acum, dupa plata. Altfel tema fara ele: magazinul nu ramane pe
    designul simplu din cauza datelor demo.

    ⚠ PLANUL POATE VENI DUPA. Aici se ajunge si cu plata confirmata direct de Stripe
    (`plata.ok`), INAINTEA webhook-ului care scrie planul. Limita citita atunci e a
    planului gratuit (10 produse): o tema cu 18 produse demo s-ar fi aplicat FARA ele,
    pe tacute (si `aplicaTema` isi reface singura verificarea, din abonamentul
    magazinului). Deci, dupa o plata confirmata, se asteapta planul platit cel mult 6 s
    (webhook-ul ajunge de obicei in 1-2 s), apoi se citeste locul. Din etapa E3
    abonamentul e deja pe magazin la creare, deci asteptarea se incheie la prima citire. Tot fara plan: tema intra fara datele
    demo (le importa din „Teme”), iar jurnalul spune de ce.

    Culoarea: alegerea temei pune la pas culoarea ei; daca omul a ales alta dupa, a
    lui castiga (raspunsul lui: „Rămâne, după temă”). Se scrie DUPA tema, care pune
    culoarea ei.

    ⚠ NU OPRESTE CREAREA, ca designul de mai sus: o tema cazuta lasa magazinul pe
    designul stilului, iar omul o aplica din pagina „Teme”.
  */
  const tema = temaDupaCheie(data.tema);
  if (tema) {
    let cuDateDemo = data.dateDemo === true;
    if (cuDateDemo) {
      if (plata.ok) await asteaptaPlanulPlatit(adminDb, business.id, 6_000);
      const loc = await citesteLoculPentruDemo(supabase, user.id, business.id, tema.cheie, tema.date);
      cuDateDemo = !("error" in loc) && loc.incap;
      if (!cuDateDemo) {
        await logError({
          action: "createBusiness.dateDemo",
          message: "error" in loc ? loc.error : motivulLimitei(loc),
          details: { tema: tema.cheie },
          userId: user.id,
          severity: "warning",
        });
      }
    }
    const aplicata = await aplicaTema(business.id, tema.cheie, cuDateDemo);
    if ("error" in aplicata) {
      await logError({ action: "createBusiness.tema", message: aplicata.error, details: { tema: tema.cheie, cuDateDemo }, userId: user.id });
    } else {
      const culoare = culoareaPesteTema(data.primary_color, tema.identitate.culoare);
      if (culoare) {
        const { error: eCuloare } = await supabase.from("businesses").update({ primary_color: culoare })
          .eq("id", business.id).eq("user_id", user.id);
        if (eCuloare) {
          await logError({ action: "createBusiness.culoare", message: eCuloare.message, details: { tema: tema.cheie }, userId: user.id });
        }
      }
    }
  }

  // Marcheaza onboarding-ul incheiat.
  //
  // `onboarding_completed` e o coloana PRIVILEGIATA: clientul utilizatorului nu
  // mai are voie s-o scrie (vezi migrations/2026-08-04-blocare-escaladare-rol.sql),
  // asa ca trecem prin service role. Planul NU se atinge aici: l-a scris webhook-ul
  // Stripe sau `porneste_testarea` (ori exista deja), iar fara el n-am fi ajuns pana
  // aici (poarta de sus).
  const { error: profileError } = await adminDb
    .from("users_profile")
    .update({ onboarding_completed: true } as never)
    .eq("id", user.id);

  if (profileError) {
    await logError({
      action: "createBusiness.profileUpdate",
      message: profileError.message,
      details: { code: profileError.code },
      userId: user.id,
      severity: "critical",
    });
  }

  // Send welcome email + notify admin (non-blocking)
  if (user.email) {
    const { data: profile } = await supabase
      .from("users_profile")
      .select("full_name")
      .eq("id", user.id)
      .single();
    const ownerName = profile?.full_name ?? "";
    sendWelcomeEmail(user.email, {
      name: ownerName,
      business_name: data.business_name,
      slug: business.slug,
      business_id: business.id,
    }).catch(() => {});
    import("@/lib/email").then(({ sendAdminNewStoreNotification }) => {
      sendAdminNewStoreNotification({
        ownerName,
        ownerEmail: user.email!,
        businessName: data.business_name,
        slug: business.slug,
      }).catch(() => {});
    }).catch(() => {});
  }

  /*
    ═══ ⚠ TESTAREA SE RAPORTEAZA DUPA CE A SCRIS CHIAR BAZA ═══

    `trial_start` pleaca numai daca magazinul a luat CHIAR randul testarii (sursa `testare`). Daca intre pornire si
    creare a sosit o plata care astepta, declansatorul a dat-o pe ea magazinului (o plata bate o testare), iar atunci
    omul n-a inceput o testare: a cumparat, iar conversia ei o trimite webhook-ul.

    `event_id` e id-ul magazinului, ACELASI pe care il foloseste browserul (`onboarding/plan/page.tsx`, dupa
    `trialRaportat` intors de aici): furnizorii unesc cele doua drumuri si numara UN trial, nu doua.

    ⚠ `purchase` NU se pune aici. Suma adevarata o stie doar webhook-ul Stripe, din
    cat s-a incasat; citita din alta parte ar fi o presupunere raportata ca venit.
  */
  const trialRaportat = testarePornita && (await magazinulAreTestarea(adminDb, business.id));
  if (trialRaportat) {
    const anteturi = await headers();
    /* ⚠ Hotararea se citeste O data: si amprenta, si poarta atarna de ea. */
    const consim = await consimtamantulCererii();
    await puneLaCoada(
      { name: "trial_start", plan_id: "free", event_id: business.id },
      {
        ctx: {
          ip: anteturi.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
          userAgent: anteturi.get("user-agent"),
        },
        amprentaOmului: consim?.vid ?? user.id,
        /* ⚠ Vezi nota din `auth.actions.ts`: `_fbc` leaga testarea de reclama platita. */
        martori: await martoriiCererii(),
      },
      destinatiiActive(),
      { fel: "cookie", stare: consim },
    );
  }

  revalidatePath("/dashboard", "layout");
  return { success: true, businessId: business.id, slug: business.slug, trialRaportat };
}

/*
 * Coloanele magazinului scrise prin `updateBusiness`, fiecare cu cine are voie s-o schimbe (etapa E7 din
 * docs/magazine-si-roluri/PLAN.md). `features` sunt comutatoarele din Integrari; publicarea magazinului si infatisarea
 * lui se schimba si din editor, si din Setari; restul sunt datele magazinului.
 */
const SETARI_SAU_DESIGN: Cerinta = ["setari.magazin.editeaza", "design.editeaza"];
const CERINTA_DATELOR: Cerinta = "setari.magazin.editeaza";
const CERINTA_COLOANEI: Readonly<Record<string, Cerinta>> = {
  features: "integrari.administreaza",
  is_published: SETARI_SAU_DESIGN,
  logo_url: SETARI_SAU_DESIGN,
  cover_url: SETARI_SAU_DESIGN,
  primary_color: SETARI_SAU_DESIGN,
  gallery: SETARI_SAU_DESIGN,
  tagline: SETARI_SAU_DESIGN,
};

export async function updateBusiness(
  businessId: string,
  data: Partial<{
    business_name: string;
    store_name: string | null;
    tagline: string | null;
    description: string | null;
    phone: string | null;
    whatsapp: string | null;
    email: string | null;
    website: string | null;
    address: string | null;
    city: string | null;
    county: string | null;
    store_address: string | null;
    store_city: string | null;
    store_county: string | null;
    lat: number | null;
    lng: number | null;
    logo_url: string | null;
    cover_url: string | null;
    primary_color: string;
    social: Record<string, string>;
    gallery: string[];
    features: Record<string, boolean>;
    is_published: boolean;
  }>
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Nu esti autentificat." };

  // Lista alba, aplicata la RULARE. Tipul `Partial<{...}>` de mai sus dispare la
  // compilare, iar `data` vine INTREG de la client (e Server Action), deci pana
  // acum orice cheie in plus ajungea direct in UPDATE: `suspended_until: null`
  // anula suspendarea/perioada de gratie, `custom_domain` ocolea validarea si
  // sincronizarea cu Vercel din /api/domains/connect, `slug` permitea mutarea
  // magazinului pe alta adresa. `user_id` era deja blocat de RLS (USING tine loc
  // de WITH CHECK), dar il tinem afara oricum.
  const COLOANE_PERMISE = new Set([
    "business_name", "store_name", "tagline", "description",
    "phone", "whatsapp", "email", "website",
    "address", "city", "county",
    "store_address", "store_city", "store_county",
    "lat", "lng",
    "logo_url", "cover_url", "primary_color",
    "social", "gallery", "features", "is_published",
  ]);

  const payload: Record<string, unknown> = {};
  for (const [cheie, valoare] of Object.entries(data ?? {})) {
    if (COLOANE_PERMISE.has(cheie)) payload[cheie] = valoare;
  }

  if (Object.keys(payload).length === 0) {
    return { error: "Nu exista nimic de salvat." };
  }

  /*
   * Culoarea vine intreaga de la client, ca tot restul. Baza o respinge pe cea care nu e `#rrggbb` (constrangerea
   * `businesses_primary_color_hex`, 20.11.2026); verificata aici inainte, omul primeste un mesaj care spune ce e
   * gresit, nu „Nu am putut salva”. Aceeasi regula, din aceeasi constanta.
   */
  if ("primary_color" in payload && !(typeof payload.primary_color === "string" && CULOARE_MAGAZIN_RE.test(payload.primary_color))) {
    return { error: "Culoarea principală nu este validă. Alege o culoare din selector." };
  }

  /*
   * Fiecare coloana isi cere permisiunea ei (`CERINTA_COLOANEI`). Scrierea se face apoi cu cheia de serviciu: baza
   * lasa doar PROPRIETARUL sa scrie in `businesses`, deci cu drepturile unui membru n-ar fi schimbat niciun rand si
   * n-ar fi spus nimic.
   */
  const cerute = new Set(Object.keys(payload).map((coloana) => CERINTA_COLOANEI[coloana] ?? CERINTA_DATELOR));
  for (const cerinta of cerute) {
    const { data: alLui } = await magazinulMeu(supabase, user.id, businessId, cerinta);
    if (!alLui) return { error: "Nu am putut salva modificarile." };
  }

  const { error } = await createAdminClient()
    .from("businesses")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .update(payload as any)
    .eq("id", businessId);

  if (error) {
    logError({ action: "updateBusiness", message: error.message, details: { code: error.code, hint: error.hint, businessId }, userId: user.id });
    return { error: "Nu am putut salva modificarile." };
  }

  // Note: replaced/removed logo/cover/gallery images are intentionally NOT deleted
  // from R2 here — the Media Library is the single deletion authority. They stay in
  // the library for reuse and are removed only via deleteMedia.

  revalidatePath("/dashboard/editor");
  revalidatePath("/dashboard/features");
  revalidatePath(`/[slug]`, "page");
  return { success: true };
}

export async function checkSlugAvailability(slug: string): Promise<boolean> {
  /*
   * Aceleasi reguli ca la INSERT, si pe aceeasi valoare NORMALIZATA.
   *
   * Pasul 1 al onboarding-ului e ULTIMUL loc in care omul mai poate schimba
   * adresa: dupa el vine alegerea planului, iar pentru planurile platite
   * `createBusiness` ruleaza abia la INTOARCEREA de la Stripe, cu abonamentul
   * deja incasat (onboarding/plan/page.tsx: `finalizeBusiness` din ramura
   * `?success=1`). Orice „liber" mincinos aici se plateste acolo: toast de
   * eroare, niciun magazin, si nicio cale inapoi in afara de a relua plata.
   *
   * Doua feluri de minciuna, amandoua aparute odata cu verificarea de pe server:
   *   - segment rezervat („demo", „start", „contact") — oracolul zicea „liber",
   *     serverul refuza;
   *   - forma nenormalizata — „florarie-" chiar nu exista in tabel, dar se
   *     insereaza „florarie", care poate fi luata, deci 23505 dupa plata.
   *     (Liniuta terminala nu e ipotetica: formularul taie la 50 de caractere
   *     DUPA slugify, iar taietura poate cadea pe o liniuta.)
   *
   * Raspunsul ramane boolean, deci un slug rezervat apare in interfata drept
   * „deja folosita". Nu e formularea ideala, dar e adevarata — adresa e luata,
   * de platforma — si opreste omul INAINTE de plata, ceea ce conteaza.
   */
  const normalizat = normalizeazaSlug(slug);
  if (motivSlugRespins(normalizat)) return false;

  // Use admin client to bypass RLS — unpublished businesses are hidden from anon
  // but the UNIQUE constraint still blocks the INSERT
  const admin = createAdminClient();
  const { data } = await admin
    .from("businesses")
    .select("id")
    .eq("slug", normalizat)
    .maybeSingle();
  return !data;
}
