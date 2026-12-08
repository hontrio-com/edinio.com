import "../globals.css";
import { fontAplicatie } from "../fonturi";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { DashboardTopbar } from "@/components/dashboard/DashboardTopbar";
import { BottomNav } from "@/components/dashboard/BottomNav";
import { GracePeriodBanner } from "@/components/dashboard/GracePeriodBanner";
import { zileRamase } from "@/lib/abonament-timp";
import { avatarUtilizator } from "@/lib/avatar-blob";
import { TrialBanner } from "@/components/dashboard/TrialBanner";
import { PaymentPastDueBanner } from "@/components/dashboard/PaymentPastDueBanner";
import { abonamentulMagazinului, abonamenteleMagazinelor, motivInactivMagazin } from "@/lib/abonament/magazin";
import { ABONAMENT_NECITIT, eTestare, eTestareActiva } from "@/lib/abonament/forma";
import { esteAdminConfirmat } from "@/lib/admin-guard";
import { sesiuneCurentaNeconfirmata } from "@/lib/auth/cere-mfa";
import { ScrollToTop } from "@/components/dashboard/ScrollToTop";
import { ImpersonationBanner } from "@/components/dashboard/ImpersonationBanner";
import { CadruPanou } from "@/components/dashboard/CadruPanou";
import { NotificariToast } from "@/components/ui/NotificariToast";
import { Suspense } from "react";
import { TurActualizare } from "@/components/dashboard/TurActualizare";
import { deschideLaIntrare } from "@/lib/actualizari/tur-actualizare";
import { curentulDinLista, magazinAlesInBrowser, magazineleInCareLucrez } from "@/lib/acces/magazin-curent";
import { notificarileMagazinului } from "@/lib/notificari/ale-magazinului";
import { MagazinCurentProvider } from "@/components/dashboard/MagazinCurent";
import { VegheMagazin } from "@/components/dashboard/VegheMagazin";
import { magazinePentruComutator } from "@/lib/magazine-multiple/lista";
import { poateAdaugaMagazine } from "@/lib/magazine-multiple/comutator-functie";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { CalitateProvider } from "@/components/dashboard/CalitateaMea";
import { FaraMagazin } from "@/components/dashboard/FaraMagazin";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const esteImpersonare = (await cookies()).get("impersonare")?.value != null;

  /*
   * Magazinele in care LUCREAZA omul (etapa E7 a lucrarii „magazine si roluri”): ale lui si cele in care e membru al
   * echipei, fiecare cu calitatea lui acolo. Pana la E7 erau doar cele al caror proprietar e.
   */
  const [{ data: profile }, lucru] = await Promise.all([
    supabase.from("users_profile").select("full_name, role, onboarding_completed, orders_seen_at, mfa_email_enabled, announcements_seen_at").eq("id", user.id).single(),
    magazineleInCareLucrez(supabase, user.id, "*"),
  ]);

  /*
   * Poarta MFA, verificata pe SERVER.
   *
   * SEMANTICA NOUA (05.08.2026). Pana acum se intreba „exista o provocare MFA
   * neexpirata?", iar raspunsul devenea „nu" dupa 10 minute, cand codul expira —
   * adica „codul a expirat" insemna „liber". Sesiunea Supabase traieste mult
   * peste 10 minute, deci cine avea doar parola astepta si intra. Acum se
   * intreba „sesiunea ASTA a fost confirmata cu al doilea factor?", iar raspunsul
   * nu se schimba singur cu trecerea timpului. Detaliile in src/lib/auth/mfa.ts.
   *
   * Aceeasi poarta ruleaza acum si in proxy (rute /api/** si actiuni de server)
   * si in `requireAdmin`, nu doar aici.
   *
   * Conditia `!== false` in loc de `=== true`: cand `mfa_email_enabled` e citit
   * cu succes si e FALS, nu mai punem nicio intrebare — conturile fara al doilea
   * factor nu platesc nimic si se comporta exact ca inainte. Daca insa citirea
   * profilului a esuat (`profile` e null), intrebam poarta, care are propria ei
   * citire cu service role. Varianta veche trata „nu stiu" ca „e in regula".
   */
  if (profile?.mfa_email_enabled !== false) {
    if (await sesiuneCurentaNeconfirmata(user.id)) redirect("/login/mfa");
  }

  /*
   * Pasii de deschidere a unui magazin sunt pentru cine n-are inca unul AL LUI si nici nu lucreaza in al altcuiva. Un
   * om primit intr-o echipa n-a deschis niciodata un magazin: trimis aici, n-ar mai ajunge in panoul in care a fost
   * invitat.
   */
  const eMembruUndeva = lucru.magazine.some((m) => m.calitate.fel === "membru");
  if (!profile || (!profile.onboarding_completed && !eMembruUndeva)) redirect("/onboarding/details");

  /*
   * Turul actualizarii („Ce e nou în Edinio”): se deschide singur o singura data, pentru conturile de dinainte de
   * lansare care nu l-au inchis inca, si niciodata in impersonare. Regula si continutul: `lib/actualizari`.
   */
  const turLaIntrare = deschideLaIntrare({
    contCreatLa: user.created_at,
    vazutLa: profile.announcements_seen_at,
    impersonare: esteImpersonare,
  });

  const allBusinesses = lucru.magazine.map((m) => m.magazin);
  /*
   * Magazinul ales in acest browser, daca omul lucreaza in el; altfel cel mai nou al lui (ca pana acum); altfel primul
   * in care e membru. E aceeasi regula ca la pagini (`magazinulCurent`): lista vine cu ale lui intai, cel mai nou primul.
   */
  const alesInBrowser = await magazinAlesInBrowser();
  const currentBusiness = curentulDinLista(allBusinesses, alesInBrowser);

  /*
   * NICIUN MAGAZIN in care sa lucreze (etapa E8): omul a fost scos dintr-o echipa ori suspendat si n-are magazin al
   * lui, sau si-a sters singurul magazin. Pasii lui de deschidere sunt socotiti incheiati, deci nu e trimis la ei:
   * stratul de intrare l-ar intoarce aici, la nesfarsit. Cadrul deseneaza un ecran al lui, in locul paginii.
   *
   * ⚠ „N-am putut citi magazinele” nu e „n-are magazine”: atunci pagina cade pe ecranul de eroare, care se poate
   * reincerca, in loc sa-i spuna omului ca nu lucreaza nicaieri.
   */
  if (!currentBusiness) {
    if (lucru.eroare) throw new Error("Magazinele contului nu au putut fi citite.");
    const { data: suspendate } = await supabase.from("membri_magazin").select("business_id").eq("user_id", user.id).eq("stare", "suspendat");
    const idSuspendate = (suspendate ?? []).map((m) => m.business_id);
    /* Numele lor se citesc cu cheia de serviciu: un om suspendat nu mai poate citi magazinul. Identificatorii vin din randurile LUI. */
    const { data: magazineSuspendate } = idSuspendate.length > 0
      ? await createAdminClient().from("businesses").select("store_name, business_name").in("id", idSuspendate)
      : { data: [] };
    return (
      <div className={`${fontAplicatie.variable} zona-aplicatie min-h-screen bg-background`}>
        <FaraMagazin
          email={user.email ?? ""}
          suspendate={(magazineSuspendate ?? []).map(numeleMagazinului)}
          eAdmin={esteAdminConfirmat(user, profile.role)}
        />
      </div>
    );
  }
  /* In ce calitate lucreaza aici: proprietar, sau membru cu rolul si permisiunile lui (din ele se face meniul). */
  const calitate = lucru.magazine.find((m) => m.magazin.id === currentBusiness?.id)?.calitate ?? null;
  const eMembru = calitate?.fel === "membru";
  /* Meniul: dupa calitate. Fara niciun magazin (cont nou), meniul intreg, ca pana acum: paginile duc la deschiderea magazinului. */
  const calitateMeniu = calitate ?? ({ fel: "proprietar" } as const);
  /*
   * Clopotelul de comenzi noi si numarul de retururi sunt ale magazinului IN CARE ESTI, nu ale tuturor magazinelor
   * contului. Cu un singur magazin e acelasi lucru. Cu mai multe, o cifra adunata peste toate ar fi stat langa o lista
   * de comenzi care arata doar unul, iar omul ar fi cautat comenzile „lipsa”.
   */
  const businessIds = currentBusiness ? [currentBusiness.id] : [];

  /*
   * Abonamentul MAGAZINULUI in care esti (etapa E3 din docs/magazine-si-roluri/PLAN.md), nu al contului: cu doua
   * magazine, fiecare are planul, limita si plata lui. Fara niciun magazin nu e nimic de citit si nimic de blocat.
   */
  const abonament = currentBusiness ? await abonamentulMagazinului(supabase, currentBusiness.id) : ABONAMENT_NECITIT;
  /* Testarea gratuita in curs: zilele ramase, socotite o data, aici (meniurile le arata, `null` = nu e in testare). */
  const zileTestare = eTestareActiva(abonament) ? zileRamase(abonament.plan_expires_at) : null;

  // Blocheaza COMPLET dashboard-ul cand magazinul e inactiv: fara abonament, plan gratuit expirat
  // SAU abonament platit neplatit (perioada de gratie expirata → magazin oprit).
  // Userul e trimis la /reactivare, unde poate plati; plata reactiveaza automat
  // accesul. Adminii sunt exceptati.
  // Exceptarea cere AMBELE surse de rol (claim din JWT + coloana blocata), nu
  // doar coloana: altfel „sunt admin" devenea si o cale de a sari peste plata.
  //
  // Doar magazinul CURENT: pana la E3, un singur magazin suspendat bloca tot contul. Acum cel neplatit nu il
  // opreste pe celalalt.
  if (currentBusiness && !esteAdminConfirmat(user, profile.role)) {
    const inactive = motivInactivMagazin(abonament, [currentBusiness.suspended_until]);
    if (inactive) redirect("/reactivare");
  }

  /*
   * COMUTATORUL DE MAGAZIN (etapa E5): magazinele omului, pentru cardul din capul meniului. Cu un singur magazin nu se
   * citeste nimic in plus. Cu mai multe, se citesc si abonamentele celorlalte, ca lista sa spuna care e inactiv sau
   * are plata restanta; o citire cazuta lasa lista fara aceste semne, nu le ghiceste.
   */
  const maiMulteMagazine = allBusinesses.length > 1;
  const abonamenteleToate = maiMulteMagazine ? await abonamenteleMagazinelor(supabase, allBusinesses.map((b) => b.id)) : null;
  const magazineDeAles = magazinePentruComutator(allBusinesses, currentBusiness?.id ?? null, (id) => {
    if (!abonamenteleToate || abonamenteleToate.necitite) return null;
    const a = abonamenteleToate.deLa(id);
    const suspendat = allBusinesses.find((b) => b.id === id)?.suspended_until ?? null;
    if (motivInactivMagazin(a, [suspendat])) return "inchis";
    return a.plan !== "free" && a.plan !== "trial" && a.payment_failed_at ? "restant" : null;
  });
  /*
   * „Adaugă un magazin” e la vedere doar pentru conturile numite (`MAGAZINE_MULTIPLE`), si niciodata in impersonare.
   * Un om care e doar membru (n-are niciun magazin AL LUI) il vede oricum: pentru el nu e „inca un magazin”, e primul,
   * iar plata si crearea lui il lasa deja sa treaca (`api/stripe/checkout`, `createBusiness`).
   */
  const areMagazinPropriu = lucru.magazine.some((m) => m.calitate.fel === "proprietar");
  const poateAdaugaMagazin = !esteImpersonare && (poateAdaugaMagazine(user.id) || !areMagazinPropriu);

  const [ordersResult, smsoResult, supportResult, notificationsResult, returnsResult, stareResult] = await Promise.all([
    businessIds.length > 0
      ? supabase
          .from("orders")
          .select("id, customer_name, created_at, total")
          .in("business_id", businessIds)
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] as { id: string; customer_name: string; created_at: string; total: number }[] }),
    currentBusiness
      ? supabase.from("store_settings").select("smso_config").eq("business_id", currentBusiness.id).single()
      : Promise.resolve({ data: null }),
    supabase
      .from("support_tickets")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("has_unread_reply", true),
    /*
     * Notificarile magazinului IN CARE ESTI, plus cele ale contului (fara magazin: mesajele platformei si cele de
     * dinainte de etapa E4). Pana la E4 clopotelul le arata pe toate ale contului, deci cu doua magazine o expediere
     * returnata a unuia aparea si in celalalt.
     */
    /*
     * ⚠ Un MEMBRU vede notificarile magazinului (randurile sunt ale proprietarului, deci nu se cauta dupa `user_id`),
     * nu si pe cele ale contului proprietarului (fara magazin). Baza i le arata doar daca rolul lui are `panou.vede`.
     */
    (eMembru && currentBusiness
      ? supabase.from("notifications").select("id, title, message, type, is_read, created_at").eq("business_id", currentBusiness.id)
      : notificarileMagazinului(
          supabase.from("notifications").select("id, title, message, type, is_read, created_at").eq("user_id", user.id),
          currentBusiness?.id ?? null,
        ))
      .order("created_at", { ascending: false })
      .limit(20),
    businessIds.length > 0
      ? supabase
          .from("return_requests")
          .select("id", { count: "exact", head: true })
          .in("business_id", businessIds)
          .eq("is_read", false)
      : Promise.resolve({ count: 0 }),
    /* Cand a vazut omul ultima oara comenzile noi ale ACESTUI magazin (clopotelul). Pana la E4 era o data pe cont. */
    currentBusiness
      ? supabase.from("stare_membru").select("comenzi_vazute_la, notificari_vazute_la").eq("user_id", user.id).eq("business_id", currentBusiness.id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const recentOrders = ordersResult.data ?? [];
  const smsoEnabled = (smsoResult.data?.smso_config as { enabled?: boolean } | null)?.enabled === true;
  const unreadSupportCount = supportResult.count ?? 0;
  const unreadReturnsCount = returnsResult.count ?? 0;
  /*
   * „Citita” e un singur semn pe rand, al proprietarului. Un membru isi tine semnul LUI pe (om, magazin): tot ce e mai
   * vechi decat ultima deschidere a clopotelului e citit pentru el, fara sa-i stinga proprietarului nimic.
   */
  const notificariVazuteLa = stareResult.data?.notificari_vazute_la ?? null;
  const notifications = (notificationsResult.data ?? []).map((n) => (
    eMembru ? { ...n, is_read: notificariVazuteLa !== null && n.created_at <= notificariVazuteLa } : n
  ));
  /*
   * ⚠ Fara rand in `stare_membru` se cade pe data veche, de pe cont: asa, intre migratie si completarea datelor
   * (si pentru cine n-a deschis inca niciodata clopotelul in magazinul asta), clopotelul nu se aprinde de la sine
   * pentru toate comenzile. Coloana de pe cont se scoate la strangere, cu tot cu randul asta.
   */
  const comenziVazuteLa = stareResult.data?.comenzi_vazute_la ?? (eMembru ? null : profile.orders_seen_at);

  /* Banda de gratie e a magazinului curent (pana la E3: a oricarui magazin suspendat al contului). */
  const suspendedBusiness = currentBusiness?.suspended_until ? currentBusiness : undefined;

  // Banner de plata restanta pentru abonamente platite aflate in dunning Stripe
  // (inainte de suspendarea publica gestionata de GracePeriodBanner). Semnalul e
  // `payment_failed_at` — starea REALA de esec setata din webhook-ul
  // invoice.payment_failed si stearsa la urmatoarea plata reusita. NU folosim
  // `plan_expires_at < now()`: acela devine true si in fereastra draft/finalizare
  // a Stripe (inainte de orice incercare de plata) → fals „plata esuata".
  const isPaidPlan = abonament.plan !== "free" && abonament.plan !== "trial";
  const showPastDueBanner = isPaidPlan && !suspendedBusiness && !!abonament.payment_failed_at;

  return (
    <div className={`${fontAplicatie.variable} zona-aplicatie min-h-screen bg-background`}>
      <ScrollToTop />
      {/*
        ⚠ AICI NU MAI STAU PIXELII, si e reparatia zilei de 03.09.2026.

        Pana azi panoul randa `EdinioMetaPixel`, `EdinioTikTokPixel` si
        `EtichetaGoogleAds`. Hotararea fusese luata ca sa se pastreze retargetarea
        clientilor activi, si nu era o scapare — dar are doua urmari pe care nimeni
        nu le voise.

        ⚠ PRIMA: PANOUL NU MASOARA NIMIC AICI. Nu se randeaza eticheta GA4, nici
        runtime-ul, nici bannerul, si niciun ecran din panou nu trage vreun
        eveniment. Deci singurul lucru pe care il faceau cei trei era sa incarce
        cod de la `connect.facebook.net`, `analytics.tiktok.com` si `googletagmanager.com`
        intr-o aplicatie autentificata.

        ⚠ A DOUA, SI E CEA GREA: `fbevents.js` isi pune propriul carlig pe
        schimbarea istoricului — masurat pe 01.09.2026, si de asta noi nu trimitem
        `PageView`. Adica FIECARE navigare prin panou pleca la Meta, oricat de
        tacuti eram noi. `CAI_FARA_PAGE_VIEW` oprea `page_view`-ul NOSTRU si atat;
        pixelul lor nu-l atingea. Deci comenzile, clientii si facturile
        comerciantului produceau adrese de ecran in contul de reclame — si nici
        macar in rapoartele noastre, fiindca GA4 nu e aici.

        ⚠ SI ARGUMENTUL SCRIS DEJA IN `fara-urmarire.ts`: pe un ecran autentificat,
        cookie-ul de sesiune Supabase NU e `httpOnly` (modelul lor pentru clienti de
        browser cere sa fie citibil din JS). Un script tert incarcat aici ruleaza cu
        drepturile paginii. Motivul pentru care s-a curatat previzualizarea de
        articol e IDENTIC, si acolo miza era mai mica.

        ⚠ CE SE PIERDE, spus limpede: nu se mai pot face audiente de retargetare
        din comerciantii activi. Palnia de achizitie e neatinsa — site-ul, ajutorul,
        autentificarea si inrolarea isi pastreaza pixelii, fiindca acolo se cumpara.
      */}
      {/*
        ⚠ AICI NU SE PUNE BANNERUL, si e o hotarare a proprietarului: o
        intrebare despre cookie-uri peste o aplicatie in care omul lucreaza e
        deranjanta, si el a vazut-o oricum pe site inainte sa-si faca cont.
      
        ⚠ URMAREA, SCRISA CA SA NU PARA O SCAPARE: fara banner nu se poate da
        acord DE AICI, iar pixelii de mai sus atarna de acord. Deci pentru cine
        n-a ales niciodata pe site — de pilda cine intra direct pe un semn de
        carte catre `/dashboard` — ei raman stinsi pentru totdeauna.
      
        Nu e un defect: fara acord, a nu masura e raspunsul corect. Dar inseamna
        ca retargetarea din aplicatie acopera numai pe cine a acceptat pe site.
      */}
      {/*
        Bara laterala, bannerele, bara de sus si meniul de jos trec prin `CadruPanou`:
        in editorul magazinului nu se deseneaza, iar editorul ia tot ecranul (25.10.2026).
      */}
      {/*
        Magazinul in care e randat cadrul, la indemana selectorului de imagini si a incarcarilor de fisiere (biblioteca
        media e a unui magazin, iar serverul nu-l mai ia din cookie). Vezi `MagazinCurent`.
      */}
      <MagazinCurentProvider magazin={currentBusiness?.id ?? null}>
      {/* In ce calitate lucreaza omul aici, la indemana componentelor care ascund ce nu poate face. Vezi `CalitateaMea`. */}
      <CalitateProvider calitate={calitateMeniu}>
      <CadruPanou
        banda={esteImpersonare ? <ImpersonationBanner /> : null}
        laterala={
          <Sidebar
            currentBusiness={currentBusiness}
            magazine={magazineDeAles}
            poateAdaugaMagazin={poateAdaugaMagazin}
            plan={abonament.plan}
            zileTestare={zileTestare}
            smsoEnabled={smsoEnabled}
            calitate={calitateMeniu}
            unreadSupportCount={unreadSupportCount}
            unreadReturnsCount={unreadReturnsCount}
            isAdmin={esteAdminConfirmat(user, profile.role)}
          />
        }
        /*
          Lista cu chei, nu fragment: un fragment cu mai multi copii, trimis de pe server
          unei componente de client, ajunge acolo ca lista fara chei (avertisment React,
          vazut la proba 4.7). Nici `div` in jur: bara de sus e `sticky` si s-ar fi
          lipit doar in interiorul lui.
        */
        sus={[
          eTestare(abonament) && abonament.plan_expires_at ? (
            <TrialBanner key="proba" planExpiresAt={abonament.plan_expires_at} zileRamase={zileRamase(abonament.plan_expires_at)} />
          ) : null,
          suspendedBusiness?.suspended_until ? (
            <GracePeriodBanner key="gratie" zileRamase={zileRamase(suspendedBusiness.suspended_until)} />
          ) : null,
          showPastDueBanner && currentBusiness ? <PaymentPastDueBanner key="restanta" businessId={currentBusiness.id} /> : null,
          <DashboardTopbar
            key="bara"
            userFullName={profile.full_name}
            /* ⚠ Desenat pe server din id-ul utilizatorului: acelasi id da mereu
               acelasi chip, deci si conturile de azi il capata pe al lor, fara
               nicio schimbare in baza. Biblioteca nu ajunge in pachetul
               browserului. */
            avatarSvg={avatarUtilizator(user.id, 28)}
            plan={abonament.plan}
            zileTestare={zileTestare}
            recentOrders={recentOrders}
            notifications={notifications}
            ordersSeenAt={comenziVazuteLa}
            currentBusiness={currentBusiness}
            magazine={magazineDeAles}
            poateAdaugaMagazin={poateAdaugaMagazin}
            smsoEnabled={smsoEnabled}
            calitate={calitateMeniu}
            unreadSupportCount={unreadSupportCount}
            isAdmin={esteAdminConfirmat(user, profile.role)}
          />,
        ]}
        jos={<BottomNav isAdmin={esteAdminConfirmat(user, profile.role)} />}
      >
        {children}
      </CadruPanou>
      </CalitateProvider>
      </MagazinCurentProvider>
      {/*
        Cu mai multe magazine: fila afla cand browserul a trecut pe altul (in alta fila) si intreaba ce face. Pe un
        browser fara alegere (cookie lipsa sau al altui cont) tine minte ultimul magazin folosit. Vezi `VegheMagazin`.
      */}
      {maiMulteMagazine && currentBusiness && (
        <VegheMagazin
          curent={currentBusiness.id}
          magazine={magazineDeAles.map(({ id, nume }) => ({ id, nume }))}
          faraAlegere={alesInBrowser !== currentBusiness.id}
        />
      )}
      {/* Pe telefon, mesajele apar deasupra barei de jos. */}
      <NotificariToast pesteBaraDeJos />
      {/* `Suspense`: fereastra citeste `?tur=actualizare` din adresa (`useSearchParams`). */}
      <Suspense fallback={null}>
        <TurActualizare laIntrare={turLaIntrare} />
      </Suspense>
    </div>
  );
}
