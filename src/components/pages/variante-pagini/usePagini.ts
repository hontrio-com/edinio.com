"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { arrayMove } from "@dnd-kit/sortable";
import { CreditCard, Home, ShoppingCart, Store, type LucideIcon } from "lucide-react";
import { deletePage, duplicatePage, seteazaPaginaAcasa, updateStoreMenu } from "@/lib/actions/page.actions";
import { meniuCuAcasa, newMenuItemId, type MenuItem } from "@/lib/pages/menu";
import { SEGMENT_MAGAZIN } from "@/lib/pages/reserved-slugs";
import { adresaEditoruluiPentruPagina, type CheiePagina } from "@/lib/editor-magazin/pagini";
import { adresaSetarii } from "@/lib/editor-magazin/setari";

/*
  PROTOTIP (26.11.2026), NECOMIS: variantele de design ale sectiunii „Pagini”, aratate proprietarului ca sa aleaga.

  Aici e LOGICA paginii, aceeasi cu a paginii de azi (`PagesListClient`): aceleasi actiuni de server, aceleasi
  mesaje la cadere, aceeasi regula a meniului. E o copie dinadins: pagina de azi ramane neatinsa cat timp alege.
  Varianta aleasa ia locul lui `PagesListClient`, iar copia de acolo dispare.
*/

export interface PaginaProprie {
  id: string;
  slug: string;
  title: string;
  is_published: boolean;
  updated_at: string;
  /** „acum 3 zile”, scris pe server (in browser n-ar fi acelasi text la hidratare). */
  modificata?: string;
}

export interface Magazin { id: string; slug: string; custom_domain: string | null; store_name: string | null; business_name: string }

export interface DatePagini {
  business: Magazin;
  pages: PaginaProprie[];
  initialMenu: MenuItem[];
  /** Comerciantul a scos intrarea implicita „Acasa”; vezi `meniuCuAcasa`. */
  faraAcasaInitial: boolean;
  catalogPePagina: boolean;
  cosPePagina: boolean;
  comandaPePagina: boolean;
  /** Prefixul catalogului (Setari > Permalink-uri). */
  prefixCatalog?: string;
  /** Pagina proprie care se deschide la adresa magazinului; null = pagina cu sectiuni. */
  paginaAcasaId?: string | null;
  /** Pentru filele sectiunii: cate formulare are magazinul si cate mesaje sunt necitite. */
  numarFormulare: number;
  mesajeNecitite: number;
}

/** O pagina a magazinului care nu e rand in tabelul de pagini: prima pagina, catalogul, cosul, comanda. */
export interface PaginaSistem {
  cheie: CheiePagina;
  titlu: string;
  icon: LucideIcon;
  /** E pagina adevarata acum (altfel sta pe pagina principala sau intr-o fereastra peste magazin). */
  activa: boolean;
  /** „Pagină”, „Pe Acasă”, „În fereastră”. */
  stare: string;
  /** Adresa publica, cand e pagina. */
  adresa: string | null;
  /** Calea din magazin pentru previzualizare (fara domeniu), cand e pagina. */
  cale: string | null;
  /** Ce se intampla cand nu e pagina. */
  explicatie: string;
  nota?: string;
  actiune: { href: string; eticheta: string };
}

export type Pagini = ReturnType<typeof usePagini>;

export function usePagini({ business, pages, initialMenu, faraAcasaInitial, catalogPePagina, cosPePagina, comandaPePagina, prefixCatalog = SEGMENT_MAGAZIN, paginaAcasaId = null, numarFormulare, mesajeNecitite }: DatePagini) {
  const router = useRouter();
  const [meniuSalvat, setMeniu] = useState<MenuItem[]>(initialMenu);
  const [faraAcasa, setFaraAcasa] = useState(faraAcasaInitial);
  /* Lista pe care o vede comerciantul e cea pe care o vede si clientul: „Acasa” e implicita (vezi `meniuCuAcasa`). */
  const meniu = meniuCuAcasa(meniuSalvat, faraAcasa);
  const [nouDeschis, setNouDeschis] = useState(false);
  const [ocupat, startTransition] = useTransition();

  const bazaPublica = business.custom_domain ? `https://${business.custom_domain}` : `https://edinio.com/${business.slug}`;
  const faraProtocol = (adresa: string) => adresa.replace(/^https?:\/\//, "");
  const ePaginaAcasa = (p: PaginaProprie) => p.id === paginaAcasaId;
  /** Adresa la care se vede pagina: cea principala (publicata) sta chiar la adresa magazinului. */
  const adresaPaginii = (p: PaginaProprie) => (ePaginaAcasa(p) && p.is_published ? bazaPublica : `${bazaPublica}/${p.slug}`);
  /** Calea din magazin, pe platforma, pentru previzualizare: `/<magazin>/<pagina>`. */
  const caleaPaginii = (p: PaginaProprie) => `/${business.slug}/${encodeURIComponent(p.slug)}`;
  const editorulPaginii = (p: PaginaProprie) => adresaEditoruluiPentruPagina(p.id);

  const eInMeniu = (slug: string) => meniu.some((m) => m.type === "page" && m.target === slug);

  function salveaza(urmator: MenuItem[], faraAcasaNou = faraAcasa) {
    setMeniu(urmator);
    setFaraAcasa(faraAcasaNou);
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof updateStoreMenu>>;
      try {
        res = await updateStoreMenu(business.id, urmator, faraAcasaNou);
      } catch {
        /* ⚠ Meniul de pe ecran s-a schimbat DEJA, inainte de salvare, si la cadere ramane asa. Doar o reincarcare
           adevarata a paginii il reaseaza, si mesajul cere exact asta. */
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă meniul s-a salvat. Meniul de pe ecran arată cum l-ai lăsat tu, "
          + "nu neapărat cum îl văd clienții: reîncarcă pagina ca să vezi meniul adevărat.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in res) toast.error(res.error);
    });
  }

  function comutaInMeniu(p: PaginaProprie) {
    salveaza(eInMeniu(p.slug)
      ? meniu.filter((m) => !(m.type === "page" && m.target === p.slug))
      : [...meniu, { id: newMenuItemId(), type: "page" as const, label: p.title, target: p.slug }]);
  }

  /** Sterge pagina. Intrebarea („Ștergi…?”) o pune ecranul, intr-o fereastra a lui. */
  function sterge(p: PaginaProprie) {
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof deletePage>>;
      try {
        res = await deletePage(p.id);
      } catch {
        toast.error("Nu am primit răspuns de la server, deci nu știm dacă pagina s-a șters. Lista se reîncarcă: dacă mai apare, nu s-a șters.", { duration: 12000 });
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      if (eInMeniu(p.slug)) salveaza(meniu.filter((m) => !(m.type === "page" && m.target === p.slug)));
      toast.success("Pagina a fost ștearsă.");
      router.refresh();
    });
  }

  function duplica(p: PaginaProprie) {
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof duplicatePage>>;
      try {
        res = await duplicatePage(p.id);
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă duplicatul s-a făcut. Lista se reîncarcă: uită-te acolo înainte să apeși "
          + "din nou, ca să nu iasă două copii.",
          { duration: 12000 },
        );
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Pagina a fost duplicată.");
      router.refresh();
    });
  }

  /** Ce se deschide la adresa magazinului: pagina cu sectiuni (null) sau o pagina proprie. */
  function alegeAcasa(pageId: string | null) {
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof seteazaPaginaAcasa>>;
      try {
        res = await seteazaPaginaAcasa(business.id, pageId);
      } catch {
        toast.error("Nu am primit răspuns de la server. Lista se reîncarcă: uită-te ce scrie la Acasă înainte să încerci din nou.");
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(pageId ? "Pagina principală a fost schimbată." : "Pagina principală e din nou cea cu secțiuni.");
      router.refresh();
    });
  }

  /* ── Meniul ── */
  function mutaInMeniu(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= meniu.length) return;
    salveaza(arrayMove(meniu, i, j));
  }
  /** Dupa o tragere: intrarea `idTrasa` ajunge pe locul intrarii `idTinta`. */
  function asazaInMeniu(idTrasa: string, idTinta: string) {
    const deLa = meniu.findIndex((m) => m.id === idTrasa);
    const la = meniu.findIndex((m) => m.id === idTinta);
    if (deLa < 0 || la < 0 || deLa === la) return;
    salveaza(arrayMove(meniu, deLa, la));
  }
  function scoateDinMeniu(i: number) {
    /* Stearsa, „Acasa” ramane stearsa: fara steag, `meniuCuAcasa` ar pune-o la loc la urmatoarea incarcare. */
    const scoasa = meniu[i]?.type === "acasa";
    salveaza(meniu.filter((_, k) => k !== i), scoasa ? true : faraAcasa);
  }
  const areAcasaInMeniu = meniu.some((m) => m.type === "acasa");
  /* Si intrarea veche de tip `page` catre `/magazin` duce tot la produse: nu oferim inca una peste ea. */
  const areMagazinInMeniu = meniu.some((m) => m.type === "home" || (m.type === "page" && m.target === SEGMENT_MAGAZIN));
  function adaugaAcasa() {
    salveaza([{ id: newMenuItemId(), type: "acasa", label: "Acasa" }, ...meniu], false);
  }
  function adaugaMagazin() {
    if (areMagazinInMeniu) return;
    salveaza([{ id: newMenuItemId(), type: "home", label: "Magazin" }, ...meniu]);
  }
  function adaugaLegatura() {
    salveaza([...meniu, { id: newMenuItemId(), type: "link", label: "Link nou", target: "https://" }]);
  }
  /** Scrie in intrare fara sa salveze (la fiecare litera); salvarea vine la iesirea din camp, cu `salveazaMeniul`. */
  function scrieInIntrare(i: number, schimbare: Partial<MenuItem>) {
    setMeniu(meniu.map((m, k) => (k === i ? { ...m, ...schimbare } : m)));
  }
  const salveazaMeniul = () => salveaza(meniu);

  /* ── Paginile de sistem ── */
  const paginaAcasa = paginaAcasaId ? pages.find((p) => p.id === paginaAcasaId) ?? null : null;
  const laAdresa = (slug: string) => (slug ? `${bazaPublica}/${slug}` : bazaPublica);
  const inMagazin = (slug: string) => (slug ? `/${business.slug}/${slug}` : `/${business.slug}`);
  const designul = (cheie: CheiePagina) => ({ href: `/dashboard/editor?pagina=${cheie}`, eticheta: "Alege designul" });
  const sistem: PaginaSistem[] = [
    {
      cheie: "acasa", titlu: "Acasă", icon: Home, activa: true, stare: "Pagină",
      adresa: laAdresa(""), cale: inMagazin(""), explicatie: "", actiune: designul("acasa"),
    },
    {
      cheie: "magazin", titlu: "Magazin", icon: Store, activa: catalogPePagina, stare: catalogPePagina ? "Pagină" : "Pe Acasă",
      adresa: catalogPePagina ? laAdresa(prefixCatalog) : null, cale: catalogPePagina ? inMagazin(prefixCatalog) : null,
      explicatie: "Acum produsele stau pe pagina principală, sub celelalte secțiuni.",
      /* Pagina principala proprie muta catalogul pe pagina lui; nu se poate intoarce cat timp ea e aleasa. */
      nota: paginaAcasa ? "Cu o pagină proprie ca pagină principală, produsele au mereu pagina lor." : undefined,
      actiune: designul("magazin"),
    },
    {
      cheie: "cos", titlu: "Coș", icon: ShoppingCart, activa: cosPePagina, stare: cosPePagina ? "Pagină" : "În fereastră",
      adresa: cosPePagina ? laAdresa("cos") : null, cale: cosPePagina ? inMagazin("cos") : null,
      explicatie: "Acum coșul se deschide ca sertar peste magazin.", actiune: designul("cos"),
    },
    {
      cheie: "comanda", titlu: "Finalizare comandă", icon: CreditCard, activa: comandaPePagina, stare: comandaPePagina ? "Pagină" : "În fereastră",
      adresa: comandaPePagina ? laAdresa("checkout") : null, cale: comandaPePagina ? inMagazin("checkout") : null,
      explicatie: "Acum comanda se completează într-o fereastră peste magazin.",
      /* Tipul nu mai e un design: se alege in editor, Setări > Comanda. */
      actiune: { href: adresaSetarii("formular"), eticheta: "Alege tipul" },
    },
  ];

  /** Paginile care pot fi alese ca pagina principala: cele publicate si cea aleasa acum (chiar daca e ciorna). */
  const candidateAcasa = pages.filter((p) => p.is_published || p.id === paginaAcasaId);

  return {
    magazin: business, pagini: pages, meniu, ocupat, sistem, paginaAcasaId, paginaAcasa, candidateAcasa,
    numarFormulare, mesajeNecitite,
    bazaPublica, faraProtocol, adresaPaginii, caleaPaginii, editorulPaginii, ePaginaAcasa,
    eInMeniu, comutaInMeniu, sterge, duplica, alegeAcasa,
    mutaInMeniu, asazaInMeniu, scoateDinMeniu, areAcasaInMeniu, areMagazinInMeniu, adaugaAcasa, adaugaMagazin, adaugaLegatura,
    scrieInIntrare, salveazaMeniul,
    nouDeschis, setNouDeschis,
  };
}
