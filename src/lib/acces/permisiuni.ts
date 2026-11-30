/*
 * PERMISIUNILE SI ROLURILE: SINGURA SURSA (docs/magazine-si-roluri/PLAN.md, capitolul 5.4).
 *
 * Un om poate lucra intr-un magazin care nu e al lui, printr-un ROL. Un rol e o multime de PERMISIUNI. O permisiune e
 * o cheie de forma `modul.fapta`: `comenzi.vede`, `produse.sterge`, `setari.vanzare.editeaza`.
 *
 * ⚠ DIN FISIERUL ACESTA SE GENEREAZA TOT: rolurile de sistem din baza si regulile de acces pentru membri
 * (`scripts/roluri-in-baza.mjs`), verificarile de pe server, meniul si probele. Aceeasi regula nu se scrie de mana in
 * trei locuri. Dupa orice schimbare aici: `npm run roluri-baza -- --scrie`, apoi migratia noua pe baza.
 *
 * PROPRIETARUL nu are rol: e `businesses.user_id` si are voie tot, ca pana acum. Trei fapte sunt numai ale lui, in
 * afara oricarui rol: stergerea magazinului, mutarea proprietatii si schimbarea rolului unui administrator.
 *
 * Modul PUR (fara importuri), ca sa poata fi citit din probe, din scripturi si din componentele de client.
 */

/** Modulele panoului si faptele fiecaruia, cu numele aratate in editorul de roluri. */
export const MODULE = {
  panou: { nume: "Panou principal", fapte: { vede: "Vede panoul principal" } },
  comenzi: {
    nume: "Comenzi",
    fapte: {
      vede: "Vede comenzile",
      creeaza: "Adaugă comenzi",
      editeaza: "Editează comenzi",
      anuleaza: "Anulează și șterge comenzi, rambursează plăți",
      awb: "Emite și anulează AWB-uri",
      facturi: "Emite și anulează facturi",
      exporta: "Exportă comenzile",
    },
  },
  retururi: { nume: "Retururi", fapte: { vede: "Vede retururile", gestioneaza: "Gestionează retururile" } },
  decontari: { nume: "Decontări", fapte: { vede: "Vede decontările" } },
  clienti: {
    nume: "Clienți",
    fapte: {
      vede: "Vede clienții",
      editeaza: "Editează clienți și segmente",
      exporta: "Exportă clienții",
      sterge: "Șterge clienți și datele lor",
    },
  },
  produse: {
    nume: "Produse",
    fapte: {
      vede: "Vede produsele, categoriile și brandurile",
      editeaza: "Adaugă și editează produse",
      sterge: "Șterge produse, categorii și branduri",
      import: "Importă produse",
      stoc: "Schimbă stocul",
    },
  },
  discounturi: { nume: "Discounturi", fapte: { vede: "Vede discounturile", editeaza: "Adaugă și editează discounturi" } },
  oferte: { nume: "Oferte", fapte: { vede: "Vede ofertele", editeaza: "Adaugă și editează oferte" } },
  statistici: { nume: "Statistici", fapte: { vede: "Vede statisticile" } },
  cosuri: { nume: "Coșuri abandonate", fapte: { vede: "Vede coșurile abandonate", recupereaza: "Recuperează coșuri" } },
  sms: { nume: "SMS Marketing", fapte: { vede: "Vede campaniile SMS", trimite: "Trimite campanii SMS" } },
  integrari: {
    nume: "Integrări",
    fapte: { vede: "Vede integrările", administreaza: "Conectează integrări și le schimbă cheile" },
  },
  design: { nume: "Editează magazinul", fapte: { editeaza: "Editează designul și temele" } },
  media: { nume: "Bibliotecă media", fapte: { vede: "Vede fișierele", incarca: "Încarcă fișiere", sterge: "Șterge fișiere" } },
  pagini: { nume: "Pagini", fapte: { editeaza: "Adaugă și editează pagini" } },
  formulare: { nume: "Formulare", fapte: { editeaza: "Adaugă și editează formulare" } },
  mesaje: { nume: "Mesaje din formulare", fapte: { vede: "Vede mesajele", raspunde: "Răspunde la mesaje" } },
  "setari.magazin": { nume: "Setări: magazin", fapte: { vede: "Vede setările magazinului", editeaza: "Schimbă setările magazinului" } },
  "setari.vanzare": { nume: "Setări: vânzare", fapte: { vede: "Vede setările de vânzare", editeaza: "Schimbă plățile, livrarea și TVA-ul" } },
  "setari.clienti": { nume: "Setări: clienți", fapte: { vede: "Vede setările de clienți", editeaza: "Schimbă conturile de client" } },
  "setari.legal": { nume: "Setări: legal", fapte: { vede: "Vede textele legale", editeaza: "Schimbă textele legale" } },
  abonament: { nume: "Abonament", fapte: { vede: "Vede abonamentul și facturile", administreaza: "Plătește și schimbă planul" } },
  echipa: { nume: "Echipă", fapte: { vede: "Vede echipa", administreaza: "Invită, scoate și schimbă roluri" } },
  jurnal: { nume: "Jurnal", fapte: { vede: "Vede jurnalul magazinului" } },
  suport: { nume: "Suport", fapte: { vede: "Vede tichetele lui", scrie: "Scrie suportului Edinio" } },
} as const;

export type Modul = keyof typeof MODULE;

/** Cheia unei permisiuni: `modul.fapta`. */
export type Permisiune = { [M in Modul]: `${M}.${keyof (typeof MODULE)[M]["fapte"] & string}` }[Modul];

/** Toate permisiunile, in ordinea modulelor. */
export const PERMISIUNI: readonly Permisiune[] = (Object.keys(MODULE) as Modul[]).flatMap(
  (m) => Object.keys(MODULE[m].fapte).map((f) => `${m}.${f}` as Permisiune),
);

const MULTIME = new Set<string>(PERMISIUNI);

export function ePermisiune(valoare: unknown): valoare is Permisiune {
  return typeof valoare === "string" && MULTIME.has(valoare);
}

/** Toate faptele unui modul („e” din matrice). */
function tot(...module: Modul[]): Permisiune[] {
  return module.flatMap((m) => Object.keys(MODULE[m].fapte).map((f) => `${m}.${f}` as Permisiune));
}

export interface RolDeSistem {
  /** Cheia rolului in baza (`roluri_magazin.cheie`). Nu se schimba niciodata: membrii sunt legati de ea. */
  cheie: string;
  nume: string;
  descriere: string;
  permisiuni: readonly Permisiune[];
}

/*
 * Matricea din PLAN.md 5.4. „e” = tot ce tine de modul, „v” = doar vede.
 *
 * ⚠ Administratorul are TOATE permisiunile. Ce nu poate el sta in afara permisiunilor (vezi capul fisierului) si in
 * regula echipei: nu atinge proprietarul si nu schimba rolul altui administrator.
 */
export const ROLURI_DE_SISTEM: readonly RolDeSistem[] = [
  {
    cheie: "administrator",
    nume: "Administrator",
    descriere: "Face tot ce face proprietarul, mai puțin ștergerea magazinului și mutarea proprietății.",
    permisiuni: PERMISIUNI,
  },
  {
    cheie: "manager",
    nume: "Manager",
    descriere: "Conduce vânzarea de zi cu zi: comenzi, produse, clienți, promoții și conținut. Nu schimbă integrările, designul, abonamentul sau echipa.",
    permisiuni: [
      "panou.vede",
      ...tot("comenzi", "retururi"),
      "decontari.vede",
      "clienti.vede", "clienti.editeaza", "clienti.exporta",
      ...tot("produse", "discounturi", "oferte"),
      "statistici.vede",
      ...tot("cosuri", "sms"),
      "integrari.vede",
      ...tot("media", "pagini", "formulare", "mesaje"),
      "setari.vanzare.vede",
      ...tot("suport"),
    ],
  },
  {
    cheie: "agent-vanzari",
    nume: "Agent de vânzări",
    descriere: "Lucrează cu comenzile și cu clienții: preia comenzi, emite AWB-uri și facturi, recuperează coșuri, răspunde la mesaje.",
    permisiuni: [
      "panou.vede",
      "comenzi.vede", "comenzi.creeaza", "comenzi.editeaza", "comenzi.awb", "comenzi.facturi",
      "retururi.vede",
      "clienti.vede", "clienti.editeaza",
      "produse.vede",
      "discounturi.vede", "oferte.vede",
      ...tot("cosuri", "mesaje", "suport"),
    ],
  },
  {
    cheie: "responsabil-produse",
    nume: "Responsabil produse",
    descriere: "Ține catalogul: produse, categorii, stoc, oferte și fișierele lor. Nu vede comenzile și clienții.",
    permisiuni: ["panou.vede", ...tot("produse", "oferte", "media", "suport")],
  },
  {
    cheie: "operator-comenzi",
    nume: "Operator comenzi",
    descriere: "Pregătește și expediază comenzile: stări, AWB-uri, facturi și retururi.",
    permisiuni: [
      "panou.vede",
      "comenzi.vede", "comenzi.editeaza", "comenzi.awb", "comenzi.facturi",
      ...tot("retururi"),
      "clienti.vede",
      "produse.vede",
      ...tot("suport"),
    ],
  },
];

export function rolulDeSistem(cheie: string): RolDeSistem | undefined {
  return ROLURI_DE_SISTEM.find((r) => r.cheie === cheie);
}

/** Cheia rolului care are tot. Doar proprietarul ii schimba rolul unui om care il are (D12). */
export const CHEIE_ADMINISTRATOR = "administrator";

/**
 * Permisiunile unui rol, curatate: doar chei cunoscute, fara dubluri, in ordinea din `PERMISIUNI`. Asa se scriu
 * rolurile proprii ale unui magazin: o cheie inventata sau una scoasa intre timp din lista nu ajunge in baza.
 */
export function permisiuniCurate(alese: readonly unknown[]): Permisiune[] {
  const cerute = new Set(alese.filter(ePermisiune));
  return PERMISIUNI.filter((p) => cerute.has(p));
}

/** Are multimea `ale` vreuna dintre permisiunile `cerute`? */
export function areVreuna(ale: Iterable<string>, cerute: readonly Permisiune[]): boolean {
  const multime = ale instanceof Set ? ale : new Set(ale);
  return cerute.some((p) => multime.has(p));
}

/*
 * CATI MEMBRI poate avea un magazin, pe plan (hotararea D3: limita pe plan, cu cifre puse intr-un singur loc).
 * `null` = fara limita. Proprietarul nu se numara. ⚠ Cifrele sunt o propunere, de confirmat de proprietarul
 * platformei (docs/magazine-si-roluri/REGISTRU.md, tabelul D).
 */
export const LIMITA_MEMBRI: Readonly<Record<string, number | null>> = {
  basic: 1,
  premium: 5,
  ultra: null,
};

/** Limita de membri a unui plan; un plan necunoscut, gratuit sau lipsa nu poate avea niciun membru. */
export function limitaDeMembri(plan: string | null | undefined): number | null {
  if (!plan || !(plan in LIMITA_MEMBRI)) return 0;
  return LIMITA_MEMBRI[plan];
}
