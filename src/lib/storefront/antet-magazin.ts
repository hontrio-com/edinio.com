import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";

/**
 * Datele de antet ale magazinului, citite O SINGURA DATA pe randare.
 *
 * PROBLEMA. Layout-ul magazinului interoga baza de doua ori pentru acelasi
 * rand: o data in `generateMetadata` (titlu, descriere, favicon) si o data in
 * corpul layout-ului (culoare, pixeli, banner de cookies). Amandoua cer
 * `businesses` plus o bucata din `store_settings`, pe acelasi slug, in aceeasi
 * randare. Masurat in productie: 3.135.127 de apeluri.
 *
 * `cache` din React deduplica pe durata UNEI cereri. Nu e un cache intre
 * cereri — deci nu exista nicio invechire, iar comerciantul vede modificarile
 * instantaneu, ca pana acum. Castigul e pur: doua drumuri la baza devin unul.
 *
 * Coloanele sunt REUNIUNEA celor doua liste de dinainte, nu `*`: pe langa
 * traficul de retea, `store_settings(*)` ar declansa cele 39 de decriptari de
 * credentiale la fiecare vizita pe un magazin public, degeaba.
 */
export const incarcaAntetMagazin = cache(async (slug: string) => {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("businesses")
    // Un singur literal, NU concatenare: supabase-js deduce tipul randului din
    // textul lui `select`, iar un sir compus ii scapa si intoarce `GenericStringError`.
    // ⚠ theMarketer: NUMAI campurile publice, prin cale JSON (`tm_*`). Coloana poarta si cheia REST, iar
    // randul asta ajunge in componente de vitrina; cheia nu are ce cauta in el. Vezi `themarketer/vitrina.ts`.
    // ⚠ Netopia (19.11.2026): la fel, NUMAI `enabled` si `badge_html` (insigna din subsol, HTML public), prin cale JSON
    // (`np_*`); cheia API si semnatura POS raman in baza. Pana atunci subsolul cerea insigna din browser, printr-o
    // actiune de server, la fiecare afisare a fiecarei pagini; aici vine in randul adus oricum. Vezi `[slug]/layout.tsx`.
    // ⚠ Chatul de suport (22.11.2026): la fel, NUMAI ce e public, prin cale JSON (`sp_*`): daca e pornit, furnizorul,
    // identificatorii de widget (`conturi`), aspectul butonului si comutatoarele. Cele trei secrete de semnare stau la
    // primul nivel al coloanei si nu sunt cerute aici, deci nu ajung in randul de antet. Vezi `lib/suport/config.ts`.
    // ⚠ OptinMonster (13.12.2026): la fel, NUMAI ce e public, prin cale JSON (`om_*`): daca e pornit, cele doua numere
    // ale contului (stau oricum in pagina vizitatorului) si comutatorul veniturilor. Secretul webhookului de abonati
    // sta la primul nivel al coloanei si nu e cerut aici. Vezi `lib/optinmonster/config.ts`.
    // Reuniunea antetului CU `COLOANE_BUSINESS_PUBLIC`: acelasi rand era cerut inca
    // o data de fiecare pagina de magazin, cu clientul vizitatorului. Doua
    // dus-intorsuri pe vizita pentru un rand deja adus. Vezi `incarcaMagazinul`.
    .select("id, user_id, slug, business_name, store_name, tagline, description, phone, whatsapp, email, website, address, city, county, cui, reg_com, store_address, store_city, store_county, logo_url, cover_url, gallery, primary_color, is_published, suspended_until, custom_domain, social, features, type, updated_at, store_settings(page_content, marketing_config, cookie_banner_config, google_analytics_config, cont_client_config, tm_activ:themarketer_config->enabled, tm_cheie:themarketer_config->>tracking_key, tm_urmarire:themarketer_config->urmarire, tm_captura:themarketer_config->captura_email, tm_push:themarketer_config->push, tm_fidelitate:themarketer_config->fidelitate, tm_recenzii:themarketer_config->recenzii, sp_activ:suport_config->activ, sp_furnizor:suport_config->>furnizor, sp_conturi:suport_config->conturi, sp_aspect:suport_config->aspect, sp_date:suport_config->date, om_activ:optinmonster_config->activ, om_cont:optinmonster_config->>cont, om_utilizator:optinmonster_config->>utilizator, om_venituri:optinmonster_config->venituri, np_activ:netopia_config->enabled, np_insigna:netopia_config->>badge_html)")
    .eq("slug", slug)
    .maybeSingle();
  if (!error) return data;

  /*
    ⚠⚠ O EROARE AICI ERA TACUTA si facea din FIECARE vitrina un 404: randul venea
    `null`, iar paginile cheama `notFound()`. Cel mai la indemana drum spre ea e o
    coloana ceruta si inca inexistenta (`cont_client_config`, daca vreodata codul
    pleaca inaintea migratiilor), fiindca o coloana lipsa rupe TOATA interogarea.
    Se scrie in jurnal si se incearca o data fara setarile optionale ale
    conturilor: vitrina merge mai departe, cu conturile stinse.
  */
  await logError({
    action: "storefront/antet",
    message: `antetul magazinului nu s-a putut citi: ${error.message}`,
    details: { slug, code: error.code },
    severity: "error",
  });
  const { data: rezerva } = await admin
    .from("businesses")
    .select("id, user_id, slug, business_name, store_name, tagline, description, phone, whatsapp, email, website, address, city, county, cui, reg_com, store_address, store_city, store_county, logo_url, cover_url, gallery, primary_color, is_published, suspended_until, custom_domain, social, features, type, updated_at, store_settings(page_content, marketing_config, cookie_banner_config, google_analytics_config)")
    .eq("slug", slug)
    .maybeSingle();
  return rezerva as typeof data;
});

/** `store_settings` vine ca obiect sau ca tablou, dupa cum decide PostgREST. */
export function setarileDin<T>(rand: { store_settings?: T | T[] | null } | null): T | null {
  const brut = rand?.store_settings;
  if (!brut) return null;
  return Array.isArray(brut) ? (brut[0] ?? null) : brut;
}

/**
 * Randul de magazin pentru o pagina publica, plus verdictul de acces.
 *
 * DE CE EXISTA. Fiecare pagina de magazin cerea `businesses` inca o data, cu
 * clientul vizitatorului, desi `incarcaAntetMagazin` il adusese deja in aceeasi
 * randare. Doua drumuri la baza pentru acelasi rand, la fiecare vizita.
 *
 * POARTA SE MUTA IN COD, SI TREBUIE SA FIE IDENTICA. Citirea de dinainte trecea
 * prin RLS, iar politica publica e `is_published = true`: pentru un strain, un
 * magazin nepublicat intorcea NIMIC, deci pagina raspundea 404. Citit acum cu
 * cheia de serviciu, randul vine intotdeauna — asa ca refuzul trebuie scris aici,
 * altfel magazinele nepublicate ar fi devenit pagini vizibile, cu raspuns 200 si
 * indexabile.
 *
 * `null` inseamna „nu exista niciun magazin cu slug-ul asta" — apelantul face
 * `notFound()`. Magazinul care EXISTA dar nu e publicat NU e `null`: vine cu
 * `nepublicat: true`, si apelantul arata ecranul „in curand disponibil".
 *
 * DE CE NU MAI E 404. Ecranul acela era scris de mult in ambele pagini si era COD
 * MORT: citirea trecea prin RLS, iar politica publica e `is_published = true`,
 * deci pentru un strain randul nici nu sosea si pagina raspundea 404 inainte sa
 * ajunga la el. Un comerciant care isi trimite linkul inainte de publicare —
 * lucrul cel mai firesc din lume — isi trimitea prietenii intr-o pagina de eroare.
 *
 * Raspunsul e 200, dar paginile TREBUIE sa-l dea `noindex` (vezi
 * `metadataMagazinNepublicat`): altfel magazinele nepublicate ar intra in indexul
 * Google exact ca pagini „in curand", si ar ramane acolo si dupa publicare.
 */
export async function incarcaMagazinul(slug: string, userId: string | undefined) {
  const rand = await incarcaAntetMagazin(slug);
  if (!rand) return null;
  const esteProprietar = !!userId && userId === rand.user_id;
  const nepublicat = !rand.is_published && !esteProprietar;
  /*
   * `store_settings` NU pleaca mai departe.
   *
   * Randul de antet il poarta imbricat (`marketing_config`,
   * `google_analytics_config`, `cookie_banner_config`), iar `business` ajunge
   * INTREG ca prop la componente de client — React serializeaza props-urile in
   * HTML. `pentruBrowser` taie campurile interne ale magazinului, dar nu stie de
   * un obiect imbricat care n-a existat pana acum. Fara linia asta, unificarea
   * celor doua citiri ar fi trimis configuratiile de marketing in pagina fiecarui
   * vizitator anonim — un castig de un dus-intors platit cu o scurgere.
   *
   * Paginile isi citesc oricum `store_settings` separat, cu coloanele lor.
   */
  const { store_settings: _setari, ...business } = rand;
  return { business, esteProprietar, nepublicat };
}

/** Metadata unei vitrine nepublicate: numele magazinului, si NICIODATA indexabila. */
export function metadataMagazinNepublicat(nume: string) {
  return {
    title: { absolute: nume },
    description: "Magazinul este in curand disponibil.",
    robots: { index: false, follow: false },
  } as const;
}
