import { pluralRo } from "@/lib/utils/format";

/*
 * DETALIILE faptelor sensibile scrise in jurnalul magazinului (docs/magazine-si-roluri/PLAN.md, capitolul 5.7:
 * „pentru faptele sensibile (pret, stergere, export de clienti ...) se scrie si detaliul”).
 *
 * Aici se COMPUNE detaliul, din ce stie actiunea; scrierea o face `noteazaFaptaCuDetaliu` (`lib/acces/jurnal`).
 * Despartit de scriere ca sa poata fi probat: regula „pretul neschimbat nu lasa niciun rand” e a acestui fisier.
 *
 * ⚠ CE NU INTRA IN DETALII: date de client. La stergerea datelor unui om, jurnalul tine cati, nu cine: altfel numele
 * sters din comenzi ar ramane scris aici.
 *
 * Textele ajung in panou (pagina jurnalului): cu diacritice. Modul PUR.
 */

/** Forma detaliului: `nume` e lucrul atins, `ce` spune ce s-a intamplat cu el (vezi `detaliileRandului`). */
export interface DetaliuJurnal {
  nume?: string;
  ce?: string;
}

function lei(v: number): string {
  return `${v.toLocaleString("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lei`;
}

function numar(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Schimbarea pretului unui produs. `null` cand pretul n-a fost atins (ori nu se poate citi vreunul dintre ele):
 * salvarea unui produs fara schimbare de pret nu lasa niciun rand de pret in jurnal.
 */
export function detaliulPretului(numeProdus: string, vechi: unknown, nou: unknown): DetaliuJurnal | null {
  const a = numar(vechi);
  const b = numar(nou);
  if (a === null || b === null) return null;
  /* La bani: doua preturi care arata la fel pe ecran sunt acelasi pret. */
  if (Math.round(a * 100) === Math.round(b * 100)) return null;
  return { nume: numeProdus.trim().slice(0, 120), ce: `de la ${lei(a)} la ${lei(b)}` };
}

/** Felurile in care „Produsele mele” schimba pretul mai multor produse deodata (`BulkAction`, in actiunile de produse). */
export type ModPretInMasa = "inc_pct" | "dec_pct" | "inc_amt" | "dec_amt" | "set";

/* Un fel nou adaugat acolo cere un text aici: altfel nu se compileaza. */
const CUM_S_AU_SCHIMBAT: Record<ModPretInMasa, (valoare: number) => string> = {
  inc_pct: (v) => `mărite cu ${v}%`,
  dec_pct: (v) => `scăzute cu ${v}%`,
  inc_amt: (v) => `mărite cu ${lei(v)}`,
  dec_amt: (v) => `scăzute cu ${lei(v)}`,
  set: (v) => `puse la ${lei(v)}`,
};

/** Schimbarea pretului la mai multe produse deodata: cate si cum. */
export function detaliulPreturilorInMasa(cate: number, mod: ModPretInMasa, valoare: number): DetaliuJurnal {
  return { ce: `${pluralRo(cate, "produs", "produse")}, ${CUM_S_AU_SCHIMBAT[mod](valoare)}` };
}

/** Numele lucrului atins (un produs sters, un domeniu), cat se stie. */
export function detaliulNumelui(numeLucru: string | null | undefined): DetaliuJurnal {
  const nume = (numeLucru ?? "").trim().slice(0, 120);
  return nume ? { nume } : {};
}

/** O categorie stearsa, cu cate subcategorii a luat cu ea. */
export function detaliulCategorieiSterse(numeCategorie: string | null | undefined, subcategorii: number): DetaliuJurnal {
  const cate = Math.max(0, Math.trunc(subcategorii));
  return { ...detaliulNumelui(numeCategorie), ...(cate > 0 ? { ce: `cu ${pluralRo(cate, "subcategorie", "subcategorii")}` } : null) };
}

/** Un brand sters: numele lui si de pe cate produse a fost scos. */
export function detaliulBranduluiSters(numeBrand: string | null | undefined, produse: number): DetaliuJurnal {
  const cate = Math.max(0, Math.trunc(produse));
  return { ...detaliulNumelui(numeBrand), ...(cate > 0 ? { ce: `scos de pe ${pluralRo(cate, "produs", "produse")}` } : null) };
}

/**
 * O plata rambursata: comanda, suma si prin cine. `suma` lipsa (`null`) = rambursare integrala a carei suma o stie
 * doar procesatorul.
 */
export function detaliulRambursarii(numarComanda: string | number | null | undefined, suma: number | null, prin: string): DetaliuJurnal {
  const cat = suma !== null && Number.isFinite(suma) && suma > 0 ? lei(suma) : "integral";
  return { ...detaliulComenziiSterse(numarComanda), ce: `${cat}, prin ${prin}` };
}

/**
 * O plata DECLARATA anulata la procesator (LibraPay): comerciantul a anulat-o in contul lui, iar Edinio doar tine minte.
 * Nu e o rambursare trimisa de aici, deci nu spune „rambursat”.
 */
export function detaliulPlatiiDeclarateAnulate(numarComanda: string | number | null | undefined, suma: number | null, la: string): DetaliuJurnal {
  const cat = suma !== null && Number.isFinite(suma) && suma > 0 ? `${lei(suma)}, ` : "";
  return { ...detaliulComenziiSterse(numarComanda), ce: `${cat}anulată la ${la}` };
}

/** Plata unui abonament: planul si felul in care se plateste. */
export function detaliulPlanului(numePlan: string | null | undefined, interval: "monthly" | "annual"): DetaliuJurnal {
  const plan = (numePlan ?? "").trim().slice(0, 60);
  return { ce: `${plan ? `planul ${plan}` : "un plan"}, ${interval === "annual" ? "anual" : "lunar"}` };
}

/** „12 produse”, „o comandă”, „3 clienți”: detaliul unei fapte care are doar un numar. */
export function detaliulCate(cate: number, unu: string, multe: string): DetaliuJurnal {
  return { ce: pluralRo(Math.max(0, Math.trunc(cate)), unu, multe) };
}

/** O comanda (stearsa, rambursata): numarul ei, asa cum il vede omul in lista. */
export function detaliulComenziiSterse(numarComanda: string | number | null | undefined): DetaliuJurnal {
  const n = String(numarComanda ?? "").trim();
  return n ? { nume: n.startsWith("#") ? n : `comanda ${n}` } : {};
}
