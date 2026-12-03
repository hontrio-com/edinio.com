"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  Plus, ExternalLink, Copy, Trash2, Pencil, ArrowUp, ArrowDown, X, Loader2,
  FileText, Menu as MenuIcon, Link2, Store, Home, } from "lucide-react";
import { deletePage, duplicatePage, seteazaPaginaAcasa, updateStoreMenu } from "@/lib/actions/page.actions";
import { PaginaNoua } from "./PaginaNoua";
import { meniuCuAcasa, newMenuItemId, type MenuItem } from "@/lib/pages/menu";
import { SEGMENT_MAGAZIN } from "@/lib/pages/reserved-slugs";
import { adresaEditoruluiPentruPagina, type CheiePagina } from "@/lib/editor-magazin/pagini";
import { adresaSetarii } from "@/lib/editor-magazin/setari";

interface PageRow { id: string; slug: string; title: string; is_published: boolean; updated_at: string }
interface Business { id: string; slug: string; custom_domain: string | null; store_name: string | null; business_name: string }

const inputCls = "w-full px-3 py-2.5 text-sm border border-border rounded-lg bg-surface text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30";

function publicBase(b: Business): string {
  return b.custom_domain ? `https://${b.custom_domain}` : `https://edinio.com/${b.slug}`;
}

/** Adresa unei pagini de sistem. Slug gol = prima pagina, si atunci fara slash final. */
function adresa(b: Business, slug: string): string {
  return slug ? `${publicBase(b)}/${slug}` : publicBase(b);
}

export function PagesListClient({ business, pages, initialMenu, faraAcasaInitial, catalogPePagina, cosPePagina, comandaPePagina, prefixCatalog = SEGMENT_MAGAZIN, paginaAcasaId = null }: {
  business: Business;
  pages: PageRow[];
  initialMenu: MenuItem[];
  /** Comerciantul a scos intrarea implicita „Acasa"; vezi `meniuCuAcasa`. */
  faraAcasaInitial: boolean;
  /** Magazinul si-a ales cosul, respectiv finalizarea comenzii, ca pagini proprii. */
  catalogPePagina: boolean;
  cosPePagina: boolean;
  comandaPePagina: boolean;
  /** Prefixul catalogului (Setari > Permalink-uri). */
  prefixCatalog?: string;
  /** Pagina proprie care se deschide la adresa magazinului; null = pagina cu sectiuni. */
  paginaAcasaId?: string | null;
}) {
  const router = useRouter();
  const [menuSalvat, setMenu] = useState<MenuItem[]>(initialMenu);
  const [faraAcasa, setFaraAcasa] = useState(faraAcasaInitial);
  /*
   * Lista pe care o vede comerciantul e cea pe care o vede si clientul.
   *
   * „Acasa" e implicita, deci nu se afla in datele salvate pana cand cineva
   * atinge meniul. Editorul lucreaza pe lista COMPLETA si salveaza tot ce e in
   * ea, asa ca intrarea se materializeaza singura la prima modificare; pana
   * atunci nu ocupa niciun rand in baza.
   */
  const menu = meniuCuAcasa(menuSalvat, faraAcasa);
  const [createOpen, setCreateOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const isInMenu = (s: string) => menu.some((m) => m.type === "page" && m.target === s);
  /*
   * Paginile nepublicate, dupa adresa (03.12.2026). O ciorna pusa in meniu nu apare in magazin pana la
   * publicare (`meniulVizitatorului`): lista o spune, ca omul sa nu caute intrarea in antet degeaba.
   */
  const ciorne = new Set(pages.filter((p) => !p.is_published).map((p) => p.slug));

  function persistMenu(next: MenuItem[], faraAcasaNou = faraAcasa) {
    setMenu(next);
    setFaraAcasa(faraAcasaNou);
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof updateStoreMenu>>;
      try {
        res = await updateStoreMenu(business.id, next, faraAcasaNou);
      } catch {
        /* ⚠ Meniul de pe ecran s-a schimbat DEJA, inainte de salvare (`setMenu` de mai sus), si
           la cadere ramane asa. `router.refresh()` n-ar indrepta nimic: el reaminteste serverul,
           dar starea locala a componentei ramane cea noua. Doar o reincarcare adevarata a paginii
           o reaseaza, si mesajul cere exact asta. */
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

  function toggleInMenu(p: PageRow) {
    const next = isInMenu(p.slug)
      ? menu.filter((m) => !(m.type === "page" && m.target === p.slug))
      : [...menu, { id: newMenuItemId(), type: "page" as const, label: p.title, target: p.slug }];
    persistMenu(next);
  }

  function handleDelete(p: PageRow) {
    if (!confirm(`Stergi pagina "${p.title}"? Aceasta actiune nu poate fi anulata.`)) return;
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof deletePage>>;
      try {
        res = await deletePage(p.id);
      } catch {
        /* ⚠ Stergere: nestiuta e doar scrierea la noi. */
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă pagina s-a șters. Lista se reîncarcă: dacă mai apare, nu s-a șters.",
          { duration: 12000 },
        );
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      if (isInMenu(p.slug)) persistMenu(menu.filter((m) => !(m.type === "page" && m.target === p.slug)));
      toast.success("Pagina a fost ștearsă.");
      router.refresh();
    });
  }

  /*
   * Ce se deschide la adresa magazinului: pagina cu sectiuni (null) sau o pagina
   * de aici. Vezi `lib/pages/pagina-acasa.ts`.
   */
  function alegePaginaAcasa(pageId: string | null) {
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof seteazaPaginaAcasa>>;
      try {
        res = await seteazaPaginaAcasa(business.id, pageId);
      } catch {
        toast.error("Nu am primit raspuns de la server. Lista se reincarca: uita-te ce scrie la Acasa inainte sa incerci din nou.");
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(pageId ? "Pagina principala a fost schimbata." : "Pagina principala e din nou cea cu sectiuni.");
      router.refresh();
    });
  }

  function handleDuplicate(p: PageRow) {
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof duplicatePage>>;
      try {
        res = await duplicatePage(p.id);
      } catch {
        /* ⚠ Se poate sa fi fost duplicata si totusi sa nu stim. */
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca duplicatul s-a facut. Lista se reincarca: uita-te acolo inainte sa apesi "
          + "din nou, ca sa nu iasa doua copii.",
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

  /* menu editing */
  function moveMenu(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= menu.length) return;
    const next = [...menu];
    [next[i], next[j]] = [next[j], next[i]];
    persistMenu(next);
  }
  function removeMenu(i: number) {
    // Stearsa, „Acasa" ramane stearsa: fara steag, `meniuCuAcasa` ar fi pus-o la
    // loc la urmatoarea incarcare si butonul de stergere n-ar fi facut nimic.
    const scoasa = menu[i]?.type === "acasa";
    persistMenu(menu.filter((_, k) => k !== i), scoasa ? true : faraAcasa);
  }
  function addAcasa() {
    persistMenu([{ id: newMenuItemId(), type: "acasa", label: "Acasa" }, ...menu], false);
  }
  /*
   * Intrarea „Magazin" duce la produse, oriunde ar sta ele.
   *
   * Tipul ramane `home`, dar adresa lui se rezolva la randare prin
   * `menuItemHref`: prima pagina cat timp acolo e catalogul, pagina de Magazin
   * de indata ce magazinul si-a activat-o. Un al doilea tip de intrare, doar
   * pentru catalog, ar fi lasat comerciantii care apucasera sa adauge „Magazin"
   * cu un link catre prima pagina si fara niciun semn ca acum exista altul mai
   * bun.
   */
  function addHome() {
    if (areLinkCatreMagazin) return;
    persistMenu([{ id: newMenuItemId(), type: "home", label: "Magazin" }, ...menu]);
  }
  // Si intrarea veche de tip `page` catre `/magazin`, adaugata cat timp catalogul
  // avea buton propriu: duce in acelasi loc, deci butonul nu trebuie sa ofere
  // inca unul peste ea.
  const areLinkCatreMagazin = menu.some(
    (m) => m.type === "home" || (m.type === "page" && m.target === SEGMENT_MAGAZIN),
  );
  function addLink() {
    persistMenu([...menu, { id: newMenuItemId(), type: "link", label: "Link nou", target: "https://" }]);
  }
  function editMenuItem(i: number, patch: Partial<MenuItem>) {
    setMenu(menu.map((m, k) => (k === i ? { ...m, ...patch } : m)));
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 sm:py-8">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Pagini</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Creează pagini personalizate (Contact, Despre noi, FAQ) cu blocuri.</p>
        </div>
        <button type="button" onClick={() => setCreateOpen(true)}
          className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-primary rounded-lg hover:bg-primary/90 transition-colors shrink-0">
          <Plus className="h-4 w-4" /> Pagină nouă
        </button>
      </div>

      {/* Quick links (reachable on mobile where the sidebar submenu is hidden) */}
      <div className="flex items-center gap-2 mb-6 flex-wrap">
        <Link href="/dashboard/pages/forms" className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border hover:bg-muted transition-colors">Formulare</Link>
        <Link href="/dashboard/pages/messages" className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border hover:bg-muted transition-colors">Mesaje</Link>
      </div>

      <PaginiDeSistem business={business} catalogPePagina={catalogPePagina} cosPePagina={cosPePagina} comandaPePagina={comandaPePagina} prefixCatalog={prefixCatalog}
        pagini={pages} paginaAcasaId={paginaAcasaId} onAlegeAcasa={alegePaginaAcasa} ocupat={isPending} />

      {/* Pages list */}
      {pages.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-border rounded-2xl">
          <FileText className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground mb-1">Nicio pagină încă</p>
          <p className="text-xs text-muted-foreground">Apasă „Pagină nouă” pentru a începe.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {pages.map((p) => (
            <div key={p.id} className="flex items-center gap-3 p-3 sm:p-4 bg-surface border border-border rounded-xl">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-foreground truncate">{p.title}</span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${p.is_published ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>
                    {p.is_published ? "Publicat" : "Ciorna"}
                  </span>
                  {p.id === paginaAcasaId && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                      <Home className="h-3 w-3" /> PAGINA PRINCIPALA
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground truncate mt-0.5">
                  {p.id === paginaAcasaId
                    ? (p.is_published ? publicBase(business) : "Cat timp e ciorna, la adresa magazinului se vede pagina cu sectiuni.")
                    : `${publicBase(business)}/${p.slug}`}
                </p>
                {!p.is_published && isInMenu(p.slug) && (
                  <p className="text-[11px] text-amber-700 mt-0.5">În meniul magazinului apare după ce o publici.</p>
                )}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none shrink-0" title="Afișează în meniu">
                <input type="checkbox" checked={isInMenu(p.slug)} onChange={() => toggleInMenu(p)} className="w-4 h-4 rounded accent-green-600" />
                <span className="hidden sm:inline">În meniu</span>
              </label>
              <a href={p.id === paginaAcasaId && p.is_published ? publicBase(business) : `${publicBase(business)}/${p.slug}`} target="_blank" rel="noopener noreferrer" title="Vezi pagina"
                className="w-9 h-9 rounded-lg border border-border flex items-center justify-center hover:bg-muted transition-colors shrink-0">
                <ExternalLink className="h-4 w-4 text-muted-foreground" />
              </a>
              <button type="button" onClick={() => handleDuplicate(p)} title="Duplică" aria-label="Duplică pagina" disabled={isPending}
                className="w-9 h-9 rounded-lg border border-border hidden sm:flex items-center justify-center hover:bg-muted transition-colors shrink-0">
                <Copy className="h-4 w-4 text-muted-foreground" />
              </button>
              <button type="button" onClick={() => handleDelete(p)} title="Șterge" aria-label="Șterge pagina" disabled={isPending}
                className="w-9 h-9 rounded-lg border border-border flex items-center justify-center hover:bg-red-50 hover:border-red-200 transition-colors">
                <Trash2 className="h-4 w-4 text-red-500" />
              </button>
              <Link href={adresaEditoruluiPentruPagina(p.id)}
                className="flex items-center gap-1.5 px-3 h-9 text-sm font-semibold text-white bg-primary rounded-lg hover:bg-primary/90 transition-colors">
                <Pencil className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Editează</span>
              </Link>
            </div>
          ))}
        </div>
      )}

      {/* Menu editor */}
      <div className="mt-10 bg-surface border border-border rounded-2xl p-4 sm:p-5">
        <div className="flex items-center gap-2 mb-1">
          <MenuIcon className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">Meniul de navigare</h2>
        </div>
        <p className="text-xs text-muted-foreground mb-4">Ordinea de aici se vede în antetul magazinului (pe un rând pe desktop, în meniul ascuns pe telefon). „Acasa” vine din start la orice magazin și duce la prima pagină; o poți șterge dacă nu o vrei. „Magazin” = legătură către produsele magazinului (pagina de Magazin dacă e activată, altfel prima pagină); „link” = o adresă externă.</p>

        <div className="space-y-2">
          {menu.map((m, i) => (
            <div key={m.id} className="flex items-center gap-2">
              <div className="flex flex-col">
                <button type="button" onClick={() => moveMenu(i, -1)} disabled={i === 0} className="text-muted-foreground hover:text-foreground disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => moveMenu(i, 1)} disabled={i === menu.length - 1} className="text-muted-foreground hover:text-foreground disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
              </div>
              <span className="w-6 h-6 rounded-md bg-muted flex items-center justify-center shrink-0">
                {m.type === "acasa" ? <Home className="h-3.5 w-3.5 text-muted-foreground" /> : m.type === "home" ? <Store className="h-3.5 w-3.5 text-muted-foreground" /> : m.type === "link" ? <Link2 className="h-3.5 w-3.5 text-muted-foreground" /> : <FileText className="h-3.5 w-3.5 text-muted-foreground" />}
              </span>
              <input value={m.label} onChange={(e) => editMenuItem(i, { label: e.target.value })} onBlur={() => persistMenu(menu)}
                className={`${inputCls} flex-1`} placeholder="Eticheta" />
              {m.type === "link" && (
                <input value={m.target ?? ""} onChange={(e) => editMenuItem(i, { target: e.target.value })} onBlur={() => persistMenu(menu)}
                  className={`${inputCls} flex-1`} placeholder="https://..." />
              )}
              {m.type === "page" && <span className="text-xs text-muted-foreground truncate max-w-[120px]">/{m.target}</span>}
              {m.type === "page" && !!m.target && ciorne.has(m.target) && (
                <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700" title="Pagina e ciornă: în meniul magazinului apare după ce o publici">Ciornă</span>
              )}
              <button type="button" onClick={() => removeMenu(i)} className="w-8 h-8 rounded-lg border border-border flex items-center justify-center hover:bg-red-50 hover:border-red-200 shrink-0">
                <X className="h-4 w-4 text-red-500" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 mt-4">
          {!menu.some((m) => m.type === "acasa") && (
            <button type="button" onClick={addAcasa} className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors" title="Adaugă în meniu o legătură către prima pagină a magazinului">
              <Home className="h-3.5 w-3.5" /> Adaugă legătura către Acasă
            </button>
          )}
          {!areLinkCatreMagazin && (
            <button type="button" onClick={addHome} className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors" title={catalogPePagina ? "Adaugă în meniu o legătură către pagina cu toate produsele" : "Adaugă în meniu o legătură către pagina principală a magazinului"}>
              <Store className="h-3.5 w-3.5" /> Adaugă legătura către magazin
            </button>
          )}
          <button type="button" onClick={addLink} className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors">
            <Link2 className="h-3.5 w-3.5" /> Adaugă o legătură
          </button>
          {isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
      </div>

      {createOpen && (
        <PaginaNoua businessId={business.id} adresaBaza={publicBase(business)} onClose={() => setCreateOpen(false)} />
      )}
    </div>
  );
}

/**
 * Paginile de sistem: prima pagina, catalogul, cosul si finalizarea comenzii.
 *
 * Nu sunt randuri in tabelul de pagini si nu se pot sterge, duplica sau
 * redenumi — sunt pasi ai cumpararii, nu continut. Apar totusi aici pentru ca
 * asta cauta comerciantul cand se intreaba „unde e pagina mea de cos": in
 * Pagini, nu intr-un catalog de design-uri.
 *
 * Cat timp magazinul le are ca panouri (sertar si fereastra), randurile spun
 * raspicat ca paginile nu exista si trimit acolo unde se schimba.
 */
function PaginiDeSistem({
  business,
  catalogPePagina,
  cosPePagina,
  comandaPePagina,
  prefixCatalog,
  pagini,
  paginaAcasaId,
  onAlegeAcasa,
  ocupat,
}: {
  business: Business;
  catalogPePagina: boolean;
  cosPePagina: boolean;
  comandaPePagina: boolean;
  prefixCatalog: string;
  pagini: PageRow[];
  paginaAcasaId: string | null;
  onAlegeAcasa: (pageId: string | null) => void;
  ocupat: boolean;
}) {
  const paginaAcasa = paginaAcasaId ? pagini.find((p) => p.id === paginaAcasaId) ?? null : null;
  const randuri = [
    {
      /*
       * Prima pagina e singura care exista la orice magazin, mereu.
       *
       * N-are ce sa o stinga si nu are alternativa de tip panou, deci nu are nici
       * insigna de „inactiv". Apare aici din acelasi motiv ca celelalte: e locul
       * unde comerciantul cauta paginile magazinului, iar lipsa ei de aici o
       * facea sa para ceva ce nu se poate atinge.
       */
      titlu: "Acasa",
      slug: "",
      editor: "acasa",
      activa: true,
      inactivInsigna: "",
      inactivExplicatie: "",
    },
    {
      titlu: "Magazin",
      slug: prefixCatalog,
      editor: "magazin",
      activa: catalogPePagina,
      inactivInsigna: "PE ACASA",
      inactivExplicatie: "Acum produsele stau pe pagina principală, sub celelalte secțiuni.",
      /* Pagina principala proprie muta catalogul aici; nu se poate intoarce cat timp ea e aleasa. */
      nota: paginaAcasa ? "Cu o pagina proprie ca pagina principala, produsele au mereu pagina lor." : "",
    },
    {
      titlu: "Cos",
      slug: "cos",
      editor: "cos",
      activa: cosPePagina,
      inactivInsigna: "IN FEREASTRA",
      inactivExplicatie: "Acum cosul se deschide ca sertar peste magazin.",
    },
    {
      titlu: "Finalizare comanda",
      slug: "checkout",
      editor: "comanda",
      activa: comandaPePagina,
      inactivInsigna: "IN FEREASTRA",
      inactivExplicatie: "Acum comanda se completeaza intr-o fereastra peste magazin.",
      /* Tipul nu mai e un design (etapa 15): se alege in editor, Setări > Comanda. */
      alege: { href: adresaSetarii("formular"), eticheta: "Alege tipul" },
    },
  ] satisfies ({ editor: CheiePagina } & Record<string, unknown>)[];

  return (
    <div className="mb-8">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Pagini de sistem</h2>
      <div className="space-y-2">
        {randuri.map((r) => (
          <div key={r.slug} className="flex items-center gap-3 p-3 sm:p-4 bg-surface border border-border rounded-xl">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-foreground truncate">{r.titlu}</span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${r.activa ? "bg-green-100 text-green-700" : "bg-muted text-muted-foreground"}`}>
                  {r.activa ? "PAGINA" : r.inactivInsigna}
                </span>
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {r.activa ? adresa(business, r.slug) : r.inactivExplicatie}
              </p>
              {"nota" in r && r.nota ? <p className="text-xs text-muted-foreground mt-0.5">{r.nota}</p> : null}
              {r.slug === "" && (
                /*
                  Ce se deschide la adresa magazinului (01.10.2026). Doar paginile
                  publicate: o ciorna nu se vede de clienti. Cea aleasa ramane in
                  lista si daca a fost trecuta pe ciorna intre timp, ca sa se vada.
                */
                <label className="mt-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                  <span className="text-xs text-muted-foreground shrink-0">Se deschide:</span>
                  <select
                    value={paginaAcasaId ?? ""}
                    disabled={ocupat}
                    onChange={(e) => onAlegeAcasa(e.target.value || null)}
                    className="w-full sm:w-auto max-w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="">Pagina cu sectiuni (din Editeaza magazinul)</option>
                    {pagini.filter((p) => p.is_published || p.id === paginaAcasaId).map((p) => (
                      <option key={p.id} value={p.id}>{p.title}{p.is_published ? "" : " (ciorna)"}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {r.activa && (
              <a href={adresa(business, r.slug)} target="_blank" rel="noopener noreferrer" title="Vezi pagina"
                className="p-2 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground shrink-0">
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            {/* Direct pe pagina ei din editorul unic, nu in ecranul vechi „Design sectiuni”; comanda, la tipul ei. */}
            <Link href={("alege" in r && r.alege?.href) || `/dashboard/editor?pagina=${r.editor}`}
              className="shrink-0 px-3 py-2 text-xs font-semibold rounded-lg border border-border hover:bg-muted transition-colors">
              {("alege" in r && r.alege?.eticheta) || "Alege designul"}
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
