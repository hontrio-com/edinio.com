import {
  BarChart2, FileText, LayoutDashboard, LifeBuoy, MessageSquare, Package, Pencil, Settings,
  ShoppingBag, ShoppingCart, Sparkles, Ticket, Undo2, Users, Zap,
  type LucideIcon,
} from "lucide-react";
import { EDITEAZA_VITRINA, ORICE_MEMBRU, areVoie, type Calitate, type Cerinta } from "@/lib/acces/cerinte";

/*
  ═══════════════════════════════════════════════════════════════════════════
  MENIUL PANOULUI, INTR-UN SINGUR LOC
  ═══════════════════════════════════════════════════════════════════════════

  ⚠ ERAU DOUA COPII, SI DIVERGISERA.

  `Sidebar.tsx` (ecran lat) si `DashboardTopbar.tsx` (sertarul de pe telefon)
  isi tineau fiecare propria lista. Al doilea spunea despre sine ca il
  oglindeste pe primul, dar ii lipseau intrari intregi: „Oferte" si „SMS
  Marketing" nu existau deloc pe telefon, iar „Design sectiuni" lipsea si el.
  Adica functii intregi invizibile pentru cine lucreaza de pe telefon, fara ca
  nimeni sa afle, fiindca panoul „merge".

  Exista o proba care apara grupurile Produse si Comenzi
  (`navigatia-nu-divergeaza.test.ts`), scrisa cand s-a vazut ca retururile
  lipseau de pe telefon. Proba nu era de ajuns, fiindca apara doar doua grupuri
  din unsprezece; acum nu mai are ce sa apere, fiindca lista e una singura.

  ⚠ ORDINEA E CEA CERUTA DE PROPRIETAR (20.09.2026), in ordinea in care isi
  foloseste el panoul: intai ce se intampla azi (comenzi, clienti), apoi ce
  vinde (produse, discounturi, oferte), apoi cum merge (statistici, cosuri
  abandonate, SMS), apoi legaturile cu altii. „Editeaza magazinul" si „Pagini"
  nu erau in lista lui si stau la urma, langa Integrari: tin de construirea
  magazinului, nu de lucrul zilnic.
*/

/*
  ⚠ CERINTA FIECAREI INTRARI (etapa E7 a lucrarii „magazine si roluri”). Un membru al echipei vede in meniu doar ce
  poate deschide. Cerinta de aici e ACEEASI cu cea pe care o cere pagina la poarta: o proba
  (`permisiuni-pe-functii.test.ts`) le compara, ca meniul sa nu arate o legatura spre o pagina care il intoarce.
  Meniul e doar confort: adevarul e la poarta de pe server si in baza.
*/
export type IntrarePanou = {
  href: string;
  icon: LucideIcon;
  label: string;
  /** Ce trebuie sa aiba omul ca sa vada intrarea. Un grup cu copii nu are cerinta lui: apare cat are macar un copil la vedere. */
  cerinta?: Cerinta;
  /** Adevarat doar pentru intrarile care apar cand comerciantul are functia pornita. */
  cheieOptionala?: "smso";
  /** Grupul se deschide la clic pe nume, fara sa duca nicaieri: pagina lui principala e pe tot ecranul. */
  doarDeschide?: true;
  children?: { href: string; label: string; cerinta: Cerinta; beta?: boolean }[];
};

export const MENIU_PANOU: IntrarePanou[] = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Panou principal", cerinta: ORICE_MEMBRU },
  {
    href: "/dashboard/orders", icon: ShoppingCart, label: "Comenzi",
    children: [
      { href: "/dashboard/orders", label: "Toate comenzile", cerinta: "comenzi.vede" },
      { href: "/dashboard/returns", label: "Retururi", cerinta: "retururi.vede" },
      { href: "/dashboard/settlements", label: "Decontări", cerinta: "decontari.vede" },
    ],
  },
  { href: "/dashboard/customers", icon: Users, label: "Clienți", cerinta: "clienti.vede" },
  {
    href: "/dashboard/products", icon: Package, label: "Produse",
    children: [
      { href: "/dashboard/products", label: "Toate produsele", cerinta: "produse.vede" },
      { href: "/dashboard/products/categories", label: "Categorii", cerinta: "produse.vede" },
      { href: "/dashboard/products/brands", label: "Branduri", cerinta: "produse.vede" },
      { href: "/dashboard/products/bundles", label: "Pachete", cerinta: "produse.vede" },
    ],
  },
  { href: "/dashboard/discounts", icon: Ticket, label: "Discounturi", cerinta: "discounturi.vede" },
  { href: "/dashboard/offers", icon: Sparkles, label: "Oferte", cerinta: "oferte.vede" },
  { href: "/dashboard/analytics", icon: BarChart2, label: "Statistici", cerinta: "statistici.vede" },
  { href: "/dashboard/abandoned", icon: ShoppingBag, label: "Coșuri abandonate", cerinta: "cosuri.vede" },
  { href: "/dashboard/sms", icon: MessageSquare, label: "SMS Marketing", cerinta: "sms.vede", cheieOptionala: "smso" },
  { href: "/dashboard/features", icon: Zap, label: "Integrări", cerinta: "integrari.vede" },
  {
    href: "/dashboard/editor", icon: Pencil, label: "Editează magazinul",
    /*
     * Un singur editor din 25.10.2026 (etapa 2 a editorului unic): „Design
     * magazin” si „Design sectiuni” erau doua ecrane pentru acelasi magazin.
     *
     * ⚠ Clicul pe nume DESCHIDE lista, nu duce in editor (cerut de el, 08.11.2026): editorul e pe tot ecranul, fara
     * bara laterala, deci cine intra direct in el nu afla niciodata ca exista „Teme” si „Biblioteca Media”.
     */
    doarDeschide: true,
    children: [
      { href: "/dashboard/editor", label: "Editor", cerinta: EDITEAZA_VITRINA },
      // Etapa 17 a editorului unic (28.10.2026, raspunsul lui: „Pagină nouă „Teme””).
      { href: "/dashboard/editor/teme", label: "Teme", cerinta: "design.editeaza" },
      { href: "/dashboard/editor/media", label: "Biblioteca Media", cerinta: "media.vede" },
    ],
  },
  {
    href: "/dashboard/pages", icon: FileText, label: "Pagini",
    children: [
      { href: "/dashboard/pages", label: "Toate paginile", cerinta: "pagini.editeaza" },
      { href: "/dashboard/pages/forms", label: "Formulare", cerinta: "formulare.editeaza" },
      { href: "/dashboard/pages/messages", label: "Mesaje", cerinta: "mesaje.vede" },
    ],
  },
];

/**
 * Intrarile de aratat: dupa ce are pornit comerciantul si dupa calitatea omului in magazin. Proprietarul le vede pe
 * toate. Un membru vede ce ii lasa rolul; un grup din care nu vede niciun copil dispare, iar unul din care vede doar o
 * parte duce spre primul copil vazut.
 */
export function meniuPentru({ smsoEnabled, calitate }: { smsoEnabled: boolean; calitate: Calitate | null }): IntrarePanou[] {
  const meniu: IntrarePanou[] = [];
  for (const intrare of MENIU_PANOU) {
    if (intrare.cheieOptionala === "smso" && !smsoEnabled) continue;
    if (!intrare.children) {
      if (areVoie(calitate, intrare.cerinta ?? ORICE_MEMBRU)) meniu.push(intrare);
      continue;
    }
    const copii = intrare.children.filter((c) => areVoie(calitate, c.cerinta));
    if (copii.length === 0) continue;
    if (copii.length === intrare.children.length) { meniu.push(intrare); continue; }
    meniu.push({ ...intrare, href: copii.some((c) => c.href === intrare.href) ? intrare.href : copii[0].href, children: copii });
  }
  return meniu;
}

/**
 * Prima pagina din meniu pe care omul o poate deschide, in afara de „Panou principal” (care se deschide oricui din
 * echipa). `null` = rolul lui nu deschide nicio pagina din meniu.
 */
export function primaPaginaPermisa(calitate: Calitate | null): string | null {
  for (const intrare of meniuPentru({ smsoEnabled: true, calitate })) {
    if (intrare.href === "/dashboard") continue;
    return intrare.children?.[0]?.href ?? intrare.href;
  }
  return null;
}

/**
 * E intrarea asta cea deschisa acum?
 *
 * ⚠ Se uita SI la copii: „Retururi" sta la `/dashboard/returns`, in afara lui
 * `/dashboard/orders`, deci fara verificarea asta grupul Comenzi s-ar fi stins
 * exact cand omul e inauntrul lui.
 */
export function intrareActiva(intrare: IntrarePanou, caleaCurenta: string): boolean {
  if (intrare.href === "/dashboard") return caleaCurenta === "/dashboard";
  if (caleaCurenta.startsWith(intrare.href)) return true;
  return (intrare.children ?? []).some((c) => caleaCurenta.startsWith(c.href));
}

/*
  ═══════════════════════════════════════════════════════════════════════════
  BARA DE JOS, PE TELEFON
  ═══════════════════════════════════════════════════════════════════════════

  Nu e o oglinda a meniului: e o alegere de patru sectiuni, in ordinea ceruta de proprietar pe 20.09.2026
  (Acasa, Comenzi, Produse, Statistici). „Editor” a ramas pe dinafara: pe telefon nu se editeaza design.
  Sta aici, langa meniu, ca o sectiune redenumita sa nu lase in bara o legatura catre nicaieri.
*/
export interface IntrareBara {
  href: string;
  icon: LucideIcon;
  label: string;
  /** Ce trebuie sa aiba omul ca sa vada fila: aceeasi cerinta cu a paginii ei. */
  cerinta: Cerinta;
}

export const BARA_DE_JOS: IntrareBara[] = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Acasă", cerinta: ORICE_MEMBRU },
  { href: "/dashboard/orders", icon: ShoppingCart, label: "Comenzi", cerinta: "comenzi.vede" },
  { href: "/dashboard/products", icon: Package, label: "Produse", cerinta: "produse.vede" },
  { href: "/dashboard/analytics", icon: BarChart2, label: "Statistici", cerinta: "statistici.vede" },
];

/** Cate file are bara. */
export const LOCURI_IN_BARA = 4;

/*
  ⚠ BARA UNUI OM DIN ECHIPA (etapa E8 a lucrarii „magazine si roluri”). Proprietarul are cele patru file alese de el.
  Un om din echipa le are pe cele pe care rolul lui le deschide; locurile ramase libere se umplu, in ordinea de mai
  jos, cu ce mai poate deschide. „Suport” si „Setări” se deschid oricui, deci bara are mereu cel putin trei file:
  o fila catre o pagina care il intoarce pe om in panou ar fi o fila moarta.
*/
const REZERVE_BARA: IntrareBara[] = [
  { href: "/dashboard/customers", icon: Users, label: "Clienți", cerinta: "clienti.vede" },
  { href: "/dashboard/returns", icon: Undo2, label: "Retururi", cerinta: "retururi.vede" },
  { href: "/dashboard/offers", icon: Sparkles, label: "Oferte", cerinta: "oferte.vede" },
  { href: "/dashboard/discounts", icon: Ticket, label: "Discounturi", cerinta: "discounturi.vede" },
  { href: "/dashboard/abandoned", icon: ShoppingBag, label: "Coșuri", cerinta: "cosuri.vede" },
  { href: "/dashboard/pages/messages", icon: MessageSquare, label: "Mesaje", cerinta: "mesaje.vede" },
  { href: "/dashboard/features", icon: Zap, label: "Integrări", cerinta: "integrari.vede" },
  { href: "/dashboard/suport", icon: LifeBuoy, label: "Suport", cerinta: ORICE_MEMBRU },
  { href: "/dashboard/settings", icon: Settings, label: "Setări", cerinta: ORICE_MEMBRU },
];

/** Toate filele care pot ajunge in bara: cele patru alese si rezervele. Pentru proba care le compara cu paginile lor. */
export const FILE_POSIBILE_IN_BARA: readonly IntrareBara[] = [...BARA_DE_JOS, ...REZERVE_BARA];

/** Filele barei de jos pentru omul acesta. Proprietarul (si contul fara magazin) le are pe cele patru alese. */
export function baraDeJosPentru(calitate: Calitate | null): IntrareBara[] {
  if (!calitate || calitate.fel === "proprietar") return BARA_DE_JOS;
  const ale = BARA_DE_JOS.filter((i) => areVoie(calitate, i.cerinta));
  for (const rezerva of REZERVE_BARA) {
    if (ale.length >= LOCURI_IN_BARA) break;
    if (areVoie(calitate, rezerva.cerinta)) ale.push(rezerva);
  }
  return ale;
}

/**
 * „Adauga”: cele trei lucruri pe care un comerciant le face cel mai des, la o apasare distanta din orice pagina.
 * Pe ecran lat e butonul din bara de sus (`ButonAdauga`); pe telefon, butonul rotund din mijlocul barei de jos
 * (`BottomNav`). O singura lista, ca cele doua sa nu ajunga sa ofere lucruri diferite.
 *
 * ⚠ Discountul nu are pagina proprie: formularul lui e o fereastra care se deschide din lista. De aceea legatura
 * duce la `?nou=1`, iar lista o citeste la prima randare (vezi `DiscountsClient`). Fara asta, „Adauga discount” ar
 * fi lasat omul in fata listei, cautand acelasi buton ca inainte.
 */
export const DE_ADAUGAT: { href: string; icon: LucideIcon; titlu: string; detaliu: string; cerinta: Cerinta }[] = [
  { href: "/dashboard/products/new", icon: Package, titlu: "Produs", detaliu: "Un produs nou în catalog", cerinta: "produse.editeaza" },
  { href: "/dashboard/discounts?nou=1", icon: Ticket, titlu: "Discount", detaliu: "Un cod promoțional", cerinta: "discounturi.editeaza" },
  { href: "/dashboard/offers/new", icon: Sparkles, titlu: "Ofertă", detaliu: "O reducere pe produse", cerinta: "oferte.editeaza" },
];

/** Ce poate adauga omul acesta. Fara nimic (agentul de vanzari, operatorul de comenzi), butonul „Adaugă” nu se arata. */
export function deAdaugatPentru(calitate: Calitate | null): typeof DE_ADAUGAT {
  if (!calitate) return DE_ADAUGAT;
  return DE_ADAUGAT.filter((a) => areVoie(calitate, a.cerinta));
}

/**
 * Clasa pe care o poarta o bara lipita de marginea de jos care IA LOCUL barei de navigare (selectia de comenzi,
 * pasul urmator al unei comenzi). Cat exista una in pagina, bara de navigare nu se deseneaza: vezi `BottomNav`.
 */
export const INLOCUIESTE_BARA_DE_JOS = "inlocuieste-bara-de-jos";
