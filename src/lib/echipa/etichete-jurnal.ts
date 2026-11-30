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
  "suport.intrare": { modul: "suport", text: "Suportul Edinio a intrat în contul proprietarului" },
} as const satisfies Record<string, { modul: Modul; text: string }>;

export type CheieFapta = keyof typeof FAPTE_CU_DETALIU;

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
