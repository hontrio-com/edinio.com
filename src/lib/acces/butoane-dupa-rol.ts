import type { Cerinta } from "./cerinte";

/*
 * BUTOANELE DUPA ROL: listele tinute de mana (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 6.3).
 *
 * Regula o pazeste `butoane-dupa-rol.test.ts`: pentru orice FAPTA de server chemata dintr-o componenta a panoului
 * (o actiune a carei cerinta nu e o simpla vedere), orice drum de la o pagina pana la componenta trebuie sa treaca
 * printr-o intrebare despre rol (`useAreVoie`, `DoarCu`, `DoarCitireFara`), prin scheletul blocat al integrarilor
 * ori printr-o pagina care cere chiar fapta. Aici stau lucrurile pe care proba nu le poate citi singura din cod.
 *
 * Modul PUR: il citeste doar proba.
 */

const D = "src/components/dashboard/";

/**
 * PAZNICI: componente care isi ascund faptele printr-un mecanism al lor, cu proba lui. `dovada` e bucata de cod a
 * mecanismului: daca dispare din fisier, proba cade si paznicul trebuie regandit.
 */
export const PAZNICI: Readonly<Record<string, { cum: string; dovada: RegExp }>> = {
  [`${D}SettingsClient.tsx`]: {
    cum: "sectiunile din Setari: lista lor se alege dupa rol (`sectiunilePentru`), fiecare corp sta intr-o zona blocata "
      + "dupa `poateEditaSectiunea`, iar cerinta fiecarei sectiuni e comparata cu a serverului in `setari-sectiuni.test.ts`",
    dovada: /<ZonaBlocata blocata=\{!poate\}>\{corpulSectiunii\(sectiune\)\}<\/ZonaBlocata>/,
  },
  [`${D}SiteStatusBar.tsx`]: {
    cum: "butonul de publicare se arata dupa `poatePublica`, pe care pagina il socoteste cu lista coloanei "
      + "`is_published` de pe server (pazit de `cadru-dupa-rol.test.ts`)",
    dovada: /\{poatePublica && \(/,
  },
};

/**
 * Actiuni cu cerinta SOCOTITA LA RULARE (`CERINTE_CALCULATE`): ce trimite de fapt fiecare chemator, deci ce i se
 * poate cere lui. Fara un rand aici, proba ii cere chematorului toate cerintele posibile ale actiunii. `dovada` e
 * chemarea insasi: daca in fisier apare si o alta chemare a actiunii, randul nu se mai aplica.
 */
export const CE_CERE_DE_FAPT: Readonly<Record<string, Readonly<Record<string, { cerinte: readonly Cerinta[]; dovada: RegExp }>>>> = {
  /* Editorul schimba prin `updateBusiness` doar vizibilitatea magazinului: coloana `is_published`. */
  "src/components/editor-magazin/useContinutMagazin.ts": {
    updateBusiness: {
      cerinte: [["setari.magazin.editeaza", "design.editeaza"]],
      dovada: /updateBusiness\(magazin\.id, \{ is_published: !publicat \}\)/,
    },
  },
};

/**
 * Fapte care nu tin de rolul omului in magazinul in care lucreaza, ori care nu sunt butoane. Fiecare cu motivul ei.
 */
export const IN_AFARA_ROLURILOR: Readonly<Record<string, string>> = {
  "src/app/(dashboard)/dashboard/features/smso/page.tsx":
    "nu e un buton: pagina cere pe server adresa de webhook SMSO (compusa cu un secret, deci data doar celui care "
    + "administreaza integrarile); la refuz adresa pur si simplu nu se arata, iar formularul sta in scheletul blocat",
  "src/app/(dashboard)/dashboard/features/optinmonster/page.tsx":
    "nu e un buton: pagina cere pe server adresa webhookului OptinMonster (tine loc de parola, deci data doar celui "
    + "care administreaza integrarile); la refuz adresa nu se arata, iar formularul sta in scheletul blocat",
};

const LISTARI = "integrari.administreaza|produse.editeaza";
const MOTIV_LISTARI =
  "listarile de pe un marketplace: paginile lor se deschid doar cu `integrari.vede`, iar dintre rolurile de sistem o "
  + "are numai managerul, care poate si lista (editeaza produse). Butoanele raman la vedere doar pentru un rol propriu "
  + "care vede integrarile fara sa le administreze si fara sa editeze produse; o zona blocata i-ar fi luat si "
  + "cautarea, filtrele si paginile listei, pe care are voie sa le vada";

/**
 * Fapte lasate LA VEDERE dinadins: butonul apare si celui care nu-l poate folosi, iar serverul refuza apasarea, cu
 * mesaj. Fiecare cu motivul ei. `fapta`: cheia faptei (`produse.sterge`, `a|b` in ordine alfabetica) sau `*`
 * pentru toate faptele fisierului. ⚠ Proba cere ca niciun rol de SISTEM sa nu ajunga la ele: raman doar pentru
 * roluri proprii, facute de proprietar din combinatii rare de permisiuni.
 */
export const FAPTE_LASATE_LA_VEDERE: readonly { fisier: string; fapta: string; motiv: string }[] = [
  ...[
    "AboutYouCategoryMapping", "AboutYouListingEditor", "AboutYouListings",
    "EmagCampanii", "EmagCategoryMapping", "EmagDePublicat", "EmagListings",
    "TrendyolAutoMap", "TrendyolCategoryMapping", "TrendyolListingEditor", "TrendyolListings",
  ].map((nume) => ({ fisier: `${D}${nume}.tsx`, fapta: LISTARI, motiv: MOTIV_LISTARI })),
  {
    fisier: `${D}AbandonedCartsClient.tsx`,
    fapta: "cosuri.recupereaza",
    motiv: "cosurile abandonate: toate rolurile de sistem care le vad le pot si recupera. Butoanele de trimitere si "
      + "de stergere raman la vedere doar pentru un rol propriu cu `cosuri.vede` fara `cosuri.recupereaza`",
  },
  {
    fisier: `${D}AbandonedAutomationsTab.tsx`,
    fapta: "cosuri.recupereaza",
    motiv: "automatizarile cosurilor abandonate, fila aceleiasi pagini: aceeasi situatie ca la lista de cosuri, "
      + "doar pentru un rol propriu cu `cosuri.vede` fara `cosuri.recupereaza`",
  },
  {
    fisier: `${D}SMSMarketingClient.tsx`,
    fapta: "sms.trimite",
    motiv: "campaniile SMS: toate rolurile de sistem care le vad le pot si trimite. Butoanele raman la vedere doar "
      + "pentru un rol propriu cu `sms.vede` fara `sms.trimite`",
  },
];
