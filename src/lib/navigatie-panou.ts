import {
  BarChart2, FileText, LayoutDashboard, MessageSquare, Package, Pencil,
  ShoppingBag, ShoppingCart, Sparkles, Ticket, Users, Zap,
  type LucideIcon,
} from "lucide-react";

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

export type IntrarePanou = {
  href: string;
  icon: LucideIcon;
  label: string;
  /** Adevarat doar pentru intrarile care apar cand comerciantul are functia pornita. */
  cheieOptionala?: "smso";
  /** Grupul se deschide la clic pe nume, fara sa duca nicaieri: pagina lui principala e pe tot ecranul. */
  doarDeschide?: true;
  children?: { href: string; label: string; beta?: boolean }[];
};

export const MENIU_PANOU: IntrarePanou[] = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Panou principal" },
  {
    href: "/dashboard/orders", icon: ShoppingCart, label: "Comenzi",
    children: [
      { href: "/dashboard/orders", label: "Toate comenzile" },
      { href: "/dashboard/returns", label: "Retururi" },
      { href: "/dashboard/settlements", label: "Decontări" },
    ],
  },
  { href: "/dashboard/customers", icon: Users, label: "Clienți" },
  {
    href: "/dashboard/products", icon: Package, label: "Produse",
    children: [
      { href: "/dashboard/products", label: "Toate produsele" },
      { href: "/dashboard/products/categories", label: "Categorii" },
      { href: "/dashboard/products/brands", label: "Branduri" },
      { href: "/dashboard/products/bundles", label: "Pachete" },
    ],
  },
  { href: "/dashboard/discounts", icon: Ticket, label: "Discounturi" },
  { href: "/dashboard/offers", icon: Sparkles, label: "Oferte" },
  { href: "/dashboard/analytics", icon: BarChart2, label: "Statistici" },
  { href: "/dashboard/abandoned", icon: ShoppingBag, label: "Coșuri abandonate" },
  { href: "/dashboard/sms", icon: MessageSquare, label: "SMS Marketing", cheieOptionala: "smso" },
  { href: "/dashboard/features", icon: Zap, label: "Integrări" },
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
      { href: "/dashboard/editor", label: "Editor" },
      // Etapa 17 a editorului unic (28.10.2026, raspunsul lui: „Pagină nouă „Teme””).
      { href: "/dashboard/editor/teme", label: "Teme" },
      { href: "/dashboard/editor/media", label: "Biblioteca Media" },
    ],
  },
  {
    href: "/dashboard/pages", icon: FileText, label: "Pagini",
    children: [
      { href: "/dashboard/pages", label: "Toate paginile" },
      { href: "/dashboard/pages/forms", label: "Formulare" },
      { href: "/dashboard/pages/messages", label: "Mesaje" },
    ],
  },
];

/** Intrarile de aratat, dupa ce se stie ce are pornit comerciantul. */
export function meniuPentru({ smsoEnabled }: { smsoEnabled: boolean }): IntrarePanou[] {
  return MENIU_PANOU.filter((i) => i.cheieOptionala !== "smso" || smsoEnabled);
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
export const BARA_DE_JOS: { href: string; icon: LucideIcon; label: string }[] = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Acasă" },
  { href: "/dashboard/orders", icon: ShoppingCart, label: "Comenzi" },
  { href: "/dashboard/products", icon: Package, label: "Produse" },
  { href: "/dashboard/analytics", icon: BarChart2, label: "Statistici" },
];

/**
 * „Adauga”: cele trei lucruri pe care un comerciant le face cel mai des, la o apasare distanta din orice pagina.
 * Pe ecran lat e butonul din bara de sus (`ButonAdauga`); pe telefon, butonul rotund din mijlocul barei de jos
 * (`BottomNav`). O singura lista, ca cele doua sa nu ajunga sa ofere lucruri diferite.
 *
 * ⚠ Discountul nu are pagina proprie: formularul lui e o fereastra care se deschide din lista. De aceea legatura
 * duce la `?nou=1`, iar lista o citeste la prima randare (vezi `DiscountsClient`). Fara asta, „Adauga discount” ar
 * fi lasat omul in fata listei, cautand acelasi buton ca inainte.
 */
export const DE_ADAUGAT: { href: string; icon: LucideIcon; titlu: string; detaliu: string }[] = [
  { href: "/dashboard/products/new", icon: Package, titlu: "Produs", detaliu: "Un produs nou în catalog" },
  { href: "/dashboard/discounts?nou=1", icon: Ticket, titlu: "Discount", detaliu: "Un cod promoțional" },
  { href: "/dashboard/offers/new", icon: Sparkles, titlu: "Ofertă", detaliu: "O reducere pe produse" },
];

/**
 * Clasa pe care o poarta o bara lipita de marginea de jos care IA LOCUL barei de navigare (selectia de comenzi,
 * pasul urmator al unei comenzi). Cat exista una in pagina, bara de navigare nu se deseneaza: vezi `BottomNav`.
 */
export const INLOCUIESTE_BARA_DE_JOS = "inlocuieste-bara-de-jos";
