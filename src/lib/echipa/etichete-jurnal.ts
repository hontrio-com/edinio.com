import { MODULE, ePermisiune, type Modul } from "@/lib/acces/permisiuni";

/*
 * CE SCRIE IN JURNALUL MAGAZINULUI si cum se citeste (docs/magazine-si-roluri/PLAN.md, capitolul 5.7).
 *
 * Un rand din jurnal are in `actiune` una din doua feluri de chei:
 *   - o PERMISIUNE (`comenzi.editeaza`): randul scris singur de poarta, la orice fapta trecuta de ea. Spune ce fel de
 *     fapta a fost, nu si asupra carui lucru;
 *   - o FAPTA CU DETALIU (`echipa.invitatie_trimisa`): scrisa chiar de actiune, cu tinta si detaliile ei. Lista lor e
 *     aici, ca o cheie scrisa gresit sa nu se compileze si ca pagina jurnalului sa aiba un text pentru fiecare.
 *
 * Modul PUR: il citesc si serverul (cheile), si pagina jurnalului (textele).
 */

export const FAPTE_CU_DETALIU = {
  // echipa
  "echipa.invitatie_trimisa": { modul: "echipa", text: "A trimis o invitație în echipă" },
  "echipa.invitatie_retrimisa": { modul: "echipa", text: "A retrimis o invitație" },
  "echipa.invitatie_revocata": { modul: "echipa", text: "A retras o invitație" },
  "echipa.invitatie_acceptata": { modul: "echipa", text: "A acceptat invitația în echipă" },
  "echipa.rol_schimbat": { modul: "echipa", text: "A schimbat rolul unui om din echipă" },
  "echipa.membru_suspendat": { modul: "echipa", text: "A suspendat un om din echipă" },
  "echipa.membru_reactivat": { modul: "echipa", text: "A reactivat un om din echipă" },
  "echipa.membru_scos": { modul: "echipa", text: "A scos un om din echipă" },
  "echipa.a_plecat": { modul: "echipa", text: "A plecat din echipă" },
  "echipa.rol_creat": { modul: "echipa", text: "A creat un rol" },
  "echipa.rol_editat": { modul: "echipa", text: "A schimbat un rol" },
  "echipa.rol_sters": { modul: "echipa", text: "A șters un rol" },
  // magazinul insusi
  "magazin.proprietate_mutata": { modul: "echipa", text: "A mutat proprietatea magazinului" },
  // suportul Edinio
  "suport.intrare": { modul: "suport", text: "Suportul Edinio a intrat în cont" },
  // faptele sensibile din module (PLAN.md 5.7): pret, stergeri, exporturi
  "produse.pret_schimbat": { modul: "produse", text: "A schimbat prețul unui produs" },
  "produse.preturi_schimbate": { modul: "produse", text: "A schimbat prețul mai multor produse" },
  "produse.produs_sters": { modul: "produse", text: "A șters un produs" },
  "produse.produse_sterse": { modul: "produse", text: "A șters mai multe produse" },
  "comenzi.comanda_stearsa": { modul: "comenzi", text: "A șters o comandă" },
  "comenzi.exportate": { modul: "comenzi", text: "A exportat comenzi" },
  "clienti.exportati": { modul: "clienti", text: "A exportat clienți" },
  "clienti.date_sterse": { modul: "clienti", text: "A șters datele unor clienți" },
  "produse.categorie_stearsa": { modul: "produse", text: "A șters o categorie" },
  "produse.brand_sters": { modul: "produse", text: "A șters un brand" },
  "media.fisiere_sterse": { modul: "media", text: "A șters fișiere din biblioteca media" },
  "comenzi.plata_rambursata": { modul: "comenzi", text: "A rambursat o plată" },
  "comenzi.plata_declarata_anulata": { modul: "comenzi", text: "A declarat o plată anulată la procesator" },
  // abonamentul magazinului
  "abonament.plata_pornita": { modul: "abonament", text: "A pornit plata unui abonament" },
  "abonament.pagina_de_plati": { modul: "abonament", text: "A deschis pagina de plăți a abonamentului" },
  "abonament.plata_reincercata": { modul: "abonament", text: "A reîncercat plata abonamentului" },
  "abonament.domeniu_plata_pornita": { modul: "abonament", text: "A pornit plata unui domeniu" },
} as const satisfies Record<string, { modul: Modul; text: string }>;

export type CheieFapta = keyof typeof FAPTE_CU_DETALIU;

/**
 * INTEGRARILE, cu numele sub care apar in jurnal (PLAN.md 5.7: „chei de integrari ... se scrie si detaliul”).
 *
 * Fisierul de actiuni al unei integrari isi ia poarta cu numele ei (`poartaIntegrarii`, in `lib/acces/magazin`), iar
 * orice fapta trecuta de poarta aceea ajunge in jurnal cu numele alaturi: „Conectează integrări și le schimbă cheile,
 * Netopia”. Lista e aici ca un nume scris gresit sa nu se compileze; ce fisier poarta ce nume pazeste proba
 * `integrarile-in-jurnal.test.ts`.
 */
export const INTEGRARI_IN_JURNAL = [
  "About You", "Altex", "BaseLinker", "BCR GP webpay", "Brevo", "Cargus", "Catalog Facebook", "Chat în magazin", "Colete Online", "Curiera", "DHL Express", "DPD",
  "E-mailurile magazinului", "easybill", "easySales", "eColet", "eMAG", "e-packet", "Factureaza.ro", "Facturis",
  "FAN Courier", "FedEx", "fGO", "GLS", "Google Analytics", "Google Merchant", "Hontrio", "ING WebPay", "Innoship", "iPay", "Klarna",
  "Klaviyo", "LibraPay", "Mailchimp", "Meta (Conversions API)", "Netopia", "notice.ro", "Oblio", "Okazii.ro", "OLX", "OptinMonster", "Packeta", "Pall-Ex",
  "PayU", "Pepita", "Pixeli și etichete de marketing", "Poșta Română", "Revolut", "SAGA", "Sameday", "Shipo", "SmartBill", "SmartShip",
  "SMSO", "Stripe", "tbi bank", "theMarketer", "TikTok (Events API)", "Trendyol", "UniCredit eGenius", "UPS", "Viva", "Woot",
] as const;

export type IntegrareInJurnal = (typeof INTEGRARI_IN_JURNAL)[number];

function eFaptaCuDetaliu(actiune: string): actiune is CheieFapta {
  return Object.prototype.hasOwnProperty.call(FAPTE_CU_DETALIU, actiune);
}

/** Modulul de care tine un rand din jurnal (pentru filtrul paginii). `null` = cheie necunoscuta. */
export function modululRandului(actiune: string): Modul | null {
  if (eFaptaCuDetaliu(actiune)) return FAPTE_CU_DETALIU[actiune].modul;
  if (ePermisiune(actiune)) return actiune.slice(0, actiune.lastIndexOf(".")) as Modul;
  return null;
}

/** Textul unui rand din jurnal. O cheie necunoscuta (scrisa de o versiune mai noua a codului) se arata ca atare. */
export function textulRandului(actiune: string): string {
  if (eFaptaCuDetaliu(actiune)) return FAPTE_CU_DETALIU[actiune].text;
  if (ePermisiune(actiune)) {
    const modul = actiune.slice(0, actiune.lastIndexOf(".")) as Modul;
    const fapta = actiune.slice(actiune.lastIndexOf(".") + 1);
    const fapte = MODULE[modul].fapte as Record<string, string>;
    return fapte[fapta] ?? actiune;
  }
  return actiune;
}

/** Numele modulului unui rand, pentru filtru. */
export function numeleModulului(modul: Modul): string {
  return MODULE[modul].nume;
}

const sir = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/**
 * Detaliile unui rand, pe scurt, intr-o propozitie: „ana@exemplu.ro, ca Manager”. Citeste doar chei cunoscute si
 * doar siruri: detaliile sunt scrise de server, dar pagina nu se bazeaza pe forma lor.
 */
export function detaliileRandului(detalii: unknown): string {
  if (!detalii || typeof detalii !== "object") return "";
  const d = detalii as Record<string, unknown>;
  const bucati: string[] = [];
  const cine = sir(d.nume) ?? sir(d.email) ?? sir(d.catre);
  if (cine) bucati.push(cine);
  const rolNou = sir(d.rol_nou);
  const rolVechi = sir(d.rol_vechi);
  if (rolNou && rolVechi) bucati.push(`din ${rolVechi} în ${rolNou}`);
  else if (rolNou) bucati.push(`ca ${rolNou}`);
  const ce = sir(d.ce);
  if (ce) bucati.push(ce);
  return bucati.join(", ");
}

/** Rolul celui care a facut fapta, asa cum l-a scris serverul in rand (`detalii.rol`). */
export function rolulDinRand(detalii: unknown): string | null {
  if (!detalii || typeof detalii !== "object") return null;
  return sir((detalii as Record<string, unknown>).rol);
}
