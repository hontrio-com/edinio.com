import {
  Bell, Cookie, FileText, Globe, Link2, Lock, Mail, Package, Percent, Receipt, Search, Settings, Truck, UserRound,
  Wallet, Zap, type LucideIcon,
} from "lucide-react";

/*
  SECTIUNILE PAGINII DE SETARI: lista lor, pe zone, cu numele, lamurirea si cautarea.

  E singura lista. Din ea se deseneaza navigarea paginii (`setari/CadruSetari.tsx`), cu ea se verifica o sectiune
  ceruta in adresa (`?sectiune=…`, `#…`), iar `SettingsClient` trebuie sa aiba un corp pentru fiecare (o proba
  le tine la un loc). Numele sunt cele pe care le folosesc ghidurile de ajutor („Setări > Banner Cookies”).

  ⚠ „Catalog” si „Formular de comanda” NU sunt aici: s-au mutat in fila „Setări” a editorului (27.10.2026), la fel
  datele magazinului din „General”. Adresele lor vechi duc acolo (`settings/page.tsx`).
*/

export type IdSectiuneSetari =
  | "general" | "tip-magazin" | "plan" | "facturare" | "livrare"
  | "taxe" | "plati" | "domeniu" | "seo" | "email" | "notificari" | "politici" | "cookies"
  | "conturi-clienti" | "permalinkuri" | "securitate";

export type IdGrupa = "cont" | "magazin" | "vanzare" | "clienti" | "legal";

export interface Grupa {
  id: IdGrupa;
  nume: string;
  lamurire: string;
}

export const GRUPE: readonly Grupa[] = [
  { id: "cont", nume: "Cont", lamurire: "Datele tale, abonamentul și siguranța contului" },
  { id: "magazin", nume: "Magazin", lamurire: "Felul magazinului, adresa lui și cum apare în Google" },
  { id: "vanzare", nume: "Vânzare", lamurire: "Livrare, taxe și plăți" },
  { id: "clienti", nume: "Clienți", lamurire: "E-mailuri, notificări și conturi de client" },
  { id: "legal", nume: "Legal", lamurire: "Politicile magazinului și acordul pentru cookie-uri" },
];

export interface Sectiune {
  id: IdSectiuneSetari;
  grupa: IdGrupa;
  nume: string;
  lamurire: string;
  icon: LucideIcon;
  /** Cuvinte dupa care omul cauta sectiunea, pe langa nume si lamurire. Fara diacritice. */
  cuvinte: string;
}

/** In ordinea in care apar: pe zone, iar in zona de la ce se atinge des la ce se atinge rar. */
export const SECTIUNI: readonly Sectiune[] = [
  { id: "general", grupa: "cont", nume: "General", lamurire: "Numele tău, adresa de e-mail și drumul spre datele magazinului", icon: Settings, cuvinte: "cont profil nume email datele magazinului firma" },
  { id: "plan", grupa: "cont", nume: "Plan", lamurire: "Abonamentul tău Edinio și schimbarea lui", icon: Zap, cuvinte: "abonament basic premium ultra upgrade pret lunar anual" },
  { id: "facturare", grupa: "cont", nume: "Facturare", lamurire: "Plățile și facturile abonamentului", icon: Receipt, cuvinte: "facturi plata card abonament istoric" },
  { id: "securitate", grupa: "cont", nume: "Securitate", lamurire: "Parola, verificarea în doi pași și ștergerea contului", icon: Lock, cuvinte: "parola 2fa doi pasi autentificare stergere cont" },

  { id: "tip-magazin", grupa: "magazin", nume: "Tip magazin", lamurire: "Magazin cu catalog sau pagină pentru un singur produs", icon: Package, cuvinte: "one product store un singur produs landing catalog" },
  { id: "domeniu", grupa: "magazin", nume: "Domeniu", lamurire: "Adresa la care se deschide magazinul", icon: Globe, cuvinte: "adresa site dns domeniu propriu ro com" },
  { id: "seo", grupa: "magazin", nume: "SEO", lamurire: "Cum apare magazinul în Google și la distribuire", icon: Search, cuvinte: "google titlu descriere meta imagine search console indexare" },
  { id: "permalinkuri", grupa: "magazin", nume: "Permalink-uri", lamurire: "Forma adreselor de produs, de catalog și de brand", icon: Link2, cuvinte: "link url adrese produs magazin brand" },

  { id: "livrare", grupa: "vanzare", nume: "Livrare", lamurire: "Metode, prețuri, transport gratuit și timp de livrare", icon: Truck, cuvinte: "curier transport gratuit comanda minima timp de livrare awb reguli zone" },
  { id: "taxe", grupa: "vanzare", nume: "Taxe", lamurire: "TVA și felul în care se arată prețurile", icon: Percent, cuvinte: "tva pret platitor cota impozit" },
  { id: "plati", grupa: "vanzare", nume: "Metode de plată", lamurire: "Ce plăți primești, în ce ordine apar și reducerile lor", icon: Wallet, cuvinte: "card ramburs netopia stripe klarna revolut rate discount taxa ramburs" },

  { id: "email", grupa: "clienti", nume: "Email", lamurire: "Adresa de pe care pleacă mesajele și șabloanele lor", icon: Mail, cuvinte: "smtp expeditor sabloane mesaje comanda mail" },
  { id: "notificari", grupa: "clienti", nume: "Notificări", lamurire: "Unde primești vestea unei comenzi noi", icon: Bell, cuvinte: "comanda noua instiintare mail test" },
  { id: "conturi-clienti", grupa: "clienti", nume: "Conturi clienți", lamurire: "Contul în care clienții își văd comenzile", icon: UserRound, cuvinte: "cont client autentificare login inregistrare comenzile mele" },

  { id: "politici", grupa: "legal", nume: "Politici", lamurire: "Termeni, livrare, retur, confidențialitate, GDPR, anulare", icon: FileText, cuvinte: "termeni conditii retur confidentialitate gdpr anulare livrare" },
  { id: "cookies", grupa: "legal", nume: "Banner Cookies", lamurire: "Acordul vizitatorilor pentru cookie-uri și poziția bannerului", icon: Cookie, cuvinte: "cookie consimtamant gdpr acord google ads banner" },
];

export const SECTIUNE = Object.fromEntries(SECTIUNI.map((s) => [s.id, s])) as Record<IdSectiuneSetari, Sectiune>;
export const GRUPA = Object.fromEntries(GRUPE.map((g) => [g.id, g])) as Record<IdGrupa, Grupa>;

/**
 * O sectiune ceruta din afara (adresa, `#…`) exista? Orice altceva e respins: un `?sectiune=orice` ar fi lasat
 * pagina fara nicio sectiune deschisa, fara nicio eroare.
 */
export function esteSectiune(v: string | null | undefined): v is IdSectiuneSetari {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SECTIUNE, v);
}

/** Textul fara diacritice si cu litere mici: „Plăți” se gaseste si scriind „plati”. */
export const faraDiacritice = (t: string) => t.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

/*
  ── Cautarea ──

  Se potriveste pe INCEPUT DE CUVANT, nu oriunde in text: cautat oriunde, „retur” gasea „pRETURi” (deci Livrare
  si Taxe), iar „plati” gasea orice. Fiecare cuvant cautat trebuie sa inceapa un cuvant al sectiunii.

  Romana isi schimba coada cuvintelor (plată, plăți, plățile), asa ca de la cinci litere in sus se cauta fara
  ultima litera: „plati” gaseste si „plata”.

  Nota unei potriviri: numele sectiunii bate cuvintele-cheie, care bat lamurirea si numele zonei. Dupa nota se
  alege sectiunea deschisa cu Enter.
*/

const cuvinteleDin = (t: string) => faraDiacritice(t).split(/[^a-z0-9]+/).filter(Boolean);

const radacina = (c: string) => (c.length >= 5 ? c.slice(0, -1) : c);

const INDEX = new Map(SECTIUNI.map((s) => [s.id, {
  nume: cuvinteleDin(s.nume),
  cuvinte: cuvinteleDin(s.cuvinte),
  rest: cuvinteleDin(`${s.lamurire} ${GRUPA[s.grupa].nume}`),
}]));

/** Nota potrivirii unei sectiuni cu toate cuvintele cautate; 0 = nu se potriveste. */
function nota(s: Sectiune, cautate: readonly string[]): number {
  const index = INDEX.get(s.id);
  if (!index) return 0;
  let total = 0;
  for (const c of cautate) {
    const r = radacina(c);
    const incepe = (cuvant: string) => cuvant.startsWith(r);
    const aici = index.nume.some(incepe) ? 3 : index.cuvinte.some(incepe) ? 2 : index.rest.some(incepe) ? 1 : 0;
    if (aici === 0) return 0;
    total += aici;
  }
  return total;
}

/** Sectiunile care se potrivesc cautarii, in ordinea lor din pagina. Cautarea goala le intoarce pe toate. */
export function cautaSectiuni(cautare: string): readonly Sectiune[] {
  const cautate = cuvinteleDin(cautare);
  if (cautate.length === 0) return SECTIUNI;
  return SECTIUNI.filter((s) => nota(s, cautate) > 0);
}

/** Aceleasi sectiuni, cu cea mai buna potrivire prima: pe prima o deschide Enter. */
export function celeMaiBunePotriviri(cautare: string): readonly Sectiune[] {
  const cautate = cuvinteleDin(cautare);
  if (cautate.length === 0) return SECTIUNI;
  return SECTIUNI
    .map((s, loc) => ({ s, loc, nota: nota(s, cautate) }))
    .filter((x) => x.nota > 0)
    .sort((a, b) => b.nota - a.nota || a.loc - b.loc)
    .map((x) => x.s);
}
