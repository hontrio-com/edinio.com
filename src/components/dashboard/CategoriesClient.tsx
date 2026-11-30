"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Image from "next/image";
import { toast } from "sonner";
import {
  Plus, Pencil, Trash2, Check, X, ChevronRight, ChevronUp, ChevronDown, CornerUpRight,
  Eye, EyeOff, FolderOpen, Folder, Tag, ImagePlus, Loader2, Search,
} from "lucide-react";
import {
  createCategory, updateCategory, deleteCategory, moveCategory, reorderCategories,
} from "@/lib/actions/category.actions";
import { uploadImage } from "@/lib/actions/upload.actions";
import { MediaPicker } from "@/components/media/MediaPicker";
import { Button } from "@/components/ui/button";
import { buildCategoryForest, collectSubtreeIds, searchCategoryForest } from "@/lib/categories/tree";
import { idCategoriiAscunse } from "@/lib/categories/vizibilitate";
import { stareDescriere, titluEticheta } from "@/lib/categories/descriere-google";
import { EditorDescriereCategorie } from "@/components/dashboard/EditorDescriereCategorie";
import { pluralRo } from "@/lib/utils/format";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import { ZonaBlocata } from "@/components/ui/zona-blocata";

interface Category {
  id: string;
  business_id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: boolean;
  image_url?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface Props {
  /** Magazinul paginii: il primeste fiecare fapta (etapa E5: actiunile nu-si mai iau magazinul din cookie). */
  businessId: string;
  initialCategories: Category[];
  /**
   * Descrierile pentru Google scrise pe categorii (id -> text publicat), citite SEPARAT de lista.
   * Tinute in afara lui `Category` dinadins: lista si descrierile vin din doua citiri, iar a doua
   * poate cadea fara s-o ia pe prima cu ea.
   */
  descrieriInitiale: Record<string, string>;
  /** `false` = descrierile n-au putut fi citite: eticheta nu pretinde „text automat". */
  descrieriCitite: boolean;
}

// Indentation per tree level (px). Depth 1 lands on the old pl-10 (40px) look.
const INDENT_BASE = 12;
const INDENT_STEP = 28;

// Monotonic ids for optimistic rows — unlike Date.now(), two quick creates
// can never collide.
let tempSeq = 0;
function nextTempId(): string {
  tempSeq += 1;
  return `temp-${tempSeq}`;
}

function EditableLabel({
  value,
  onSave,
  onCancel,
  autoFocus = true,
}: {
  value: string;
  onSave: (val: string) => void;
  onCancel: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === "Enter") { e.preventDefault(); if (text.trim()) onSave(text.trim()); }
    if (e.key === "Escape") onCancel();
  }

  return (
    <div className="flex items-center gap-1.5 flex-1">
      <input
        ref={ref}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={handleKey}
        className="flex-1 px-2 py-1 text-sm border border-primary rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 bg-surface text-foreground"
        placeholder="Nume categorie..."
      />
      <button
        type="button"
        onClick={() => { if (text.trim()) onSave(text.trim()); }}
        disabled={!text.trim()}
        className="w-7 h-7 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary/90 disabled:opacity-40 transition-colors flex-shrink-0"
      >
        <Check className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="w-7 h-7 rounded-lg border border-border text-muted-foreground flex items-center justify-center hover:bg-muted transition-colors flex-shrink-0"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function CategoriesClient({ businessId, initialCategories, descrieriInitiale, descrieriCitite }: Props) {
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [isPending, startTransition] = useTransition();
  /*
   * Categoriile le schimba cine poate edita produse si le sterge cine le poate sterge (etapa E8 din
   * docs/magazine-si-roluri/PLAN.md, 6.3). Cine doar VEDE produsele primeste arborele intreg, de deschis si de
   * cautat, fara butoanele de pe randuri si fara „Categorie noua”.
   */
  const poateEdita = useAreVoie("produse.editeaza");
  const poateSterge = useAreVoie("produse.sterge");
  // Descrierile pentru Google: eticheta de pe rand si editorul (Sheet) care se deschide din ea.
  const [descrieri, setDescrieri] = useState<Record<string, string>>(descrieriInitiale);
  const [descriereCatId, setDescriereCatId] = useState<string | null>(null);
  const [descriereDeschisa, setDescriereDeschisa] = useState(false);
  const [deschideri, setDeschideri] = useState(0);

  // Which item is being edited (id) or "new-root" / "new-sub-{parentId}"
  const [editing, setEditing] = useState<string | null>(null);
  // Which categories are expanded (showing children + add sub form)
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Confirm delete
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // Care categorie se muta acum, si unde a ales omul sa o duca
  const [moving, setMoving] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState<string>("");
  // Name filter (diacritics/case-insensitive); while active the tree is
  // filtered to matches + their ancestors/descendants, all forced open.
  const [search, setSearch] = useState("");

  // The server sends rows ordered by (sort_order, created_at, id) and
  // optimistic inserts append; the forest keeps sibling order from the array.
  // Import-created hierarchies can be arbitrarily deep — the forest promotes
  // orphaned/corrupt rows to roots so every row stays visible and manageable.
  const forest = useMemo(() => buildCategoryForest(categories), [categories]);
  const searchRes = useMemo(() => searchCategoryForest(categories, search), [categories, search]);
  const searchActive = searchRes !== null;
  // Cine nu se vede in magazin: categoriile stinse SI tot ce atarna sub ele.
  // Randurile de sub o categorie stinsa raman `is_active = true` in baza, deci
  // fara asta ar fi aratat aprinse intr-un raion inchis.
  const ascunse = useMemo(() => idCategoriiAscunse(categories), [categories]);

  const totalCount = categories.length;
  const rootCount = forest.roots.length;
  const visibleRoots = searchRes
    ? forest.roots.filter(r => searchRes.visibleIds.has(r.id))
    : forest.roots;

  function rawChildren(id: string): Category[] {
    return forest.childrenOf.get(id) ?? [];
  }

  function visibleChildren(id: string): Category[] {
    const kids = rawChildren(id);
    return searchRes ? kids.filter(k => searchRes.visibleIds.has(k.id)) : kids;
  }

  function toggleExpanded(id: string) {
    if (searchActive) return; // filtered view is always fully expanded
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  /**
   * Ordinea, mutata cu un pas in sus sau in jos intre frati.
   *
   * Se trimite GRUPUL INTREG, renumerotat 0..n-1, nu doar cele doua randuri
   * schimbate intre ele. Motivul e in date: importul scrie `sort_order = 0` pe
   * tot ce creeaza, iar adaugarea din panou pune numarul de frati de la acel
   * moment — pe Vetdepo, cele 12 radacini au 0, 0, 6, 10, 13, 16, 20, 24, 32, 33,
   * 34, 37. Cu un simplu schimb intre doi vecini, un grup plin de zerouri n-ar fi
   * avut ce sa schimbe. Renumerotarea repara grupul la prima apasare.
   */
  function handleReorder(cat: Category, delta: -1 | 1) {
    const frati = cat.parent_id ? rawChildren(cat.parent_id) : forest.roots;
    const i = frati.findIndex(f => f.id === cat.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= frati.length) return;

    const ordonati = [...frati];
    [ordonati[i], ordonati[j]] = [ordonati[j], ordonati[i]];
    const items = ordonati.map((c, idx) => ({ id: c.id, sort_order: idx }));
    const noiIndici = new Map(items.map(x => [x.id, x.sort_order]));
    const inainte = categories;

    setCategories(prev => {
      const cu = prev.map(c => (noiIndici.has(c.id) ? { ...c, sort_order: noiIndici.get(c.id)! } : c));
      // Sortare stabila pe tot vectorul: padurea pastreaza ordinea din lista,
      // deci fara ea randurile ar fi ramas pe loc pana la un refresh. Grupurile
      // neatinse nu se misca — la valori egale, sortarea stabila pastreaza
      // ordinea de acum, care e chiar cea trimisa de server.
      return [...cu].sort((a, b) => a.sort_order - b.sort_order);
    });

    startTransition(async () => {
      let result: Awaited<ReturnType<typeof reorderCategories>>;
      try {
        result = await reorderCategories(businessId, items);
      } catch {
        /* ⚠ Ordinea de pe ecran s-a schimbat deja. `inainte` e lista dinainte, pastrata tocmai
           pentru asta, si o punem la loc exact ca ramura de eroare de mai jos. */
        setCategories(inainte);
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca noua ordine s-a salvat. Am pus lista inapoi cum era: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) {
        setCategories(inainte);
        toast.error(result.error);
      }
    });
  }

  /**
   * Stinge sau aprinde o categorie. Stinsa, iese din magazin cu tot ce e sub ea.
   */
  function handleToggleActive(cat: Category) {
    const nou = !cat.is_active;
    setCategories(prev => prev.map(c => (c.id === cat.id ? { ...c, is_active: nou } : c)));
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof updateCategory>>;
      try {
        result = await updateCategory(businessId, cat.id, { is_active: nou });
      } catch {
        /* ⚠ Ochiul s-a schimbat deja pe ecran. Se intoarce. */
        setCategories(prev => prev.map(c => (c.id === cat.id ? { ...c, is_active: !nou } : c)));
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca categoria si-a schimbat starea. Am pus ochiul inapoi cum era: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) {
        setCategories(prev => prev.map(c => (c.id === cat.id ? { ...c, is_active: !nou } : c)));
        toast.error(result.error);
        return;
      }
      toast.success(nou ? "Categoria se vede in magazin." : "Categoria nu mai apare in magazin.");
    });
  }

  // ── Create root category (optimistic)
  function handleCreateRoot(name: string) {
    const sort_order = categories.filter(c => !c.parent_id).length;
    const tempId = nextTempId();
    setCategories(prev => [...prev, { id: tempId, business_id: "", parent_id: null, name, sort_order, is_active: true, image_url: null, created_at: "", updated_at: "" }]);
    setEditing(null);
    toast.success("Categorie adaugata.");
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof createCategory>>;
      try {
        result = await createCategory(businessId, { name, sort_order });
      } catch {
        /* ⚠ Randul temporar e deja pe ecran, SI mesajul de izbanda a plecat INAINTE de tranzitie.
           Lauda aceea e falsa acum, deci mesajul de eroare o dezice pe fata. */
        setCategories(prev => prev.filter(c => c.id !== tempId));
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca categoria s-a creat. Am scos-o din lista, iar mesajul de dinainte a plecat "
          + "prea devreme: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) { toast.error(result.error); setCategories(prev => prev.filter(c => c.id !== tempId)); return; }
      setCategories(prev => prev.map(c => c.id === tempId ? { ...c, id: result.id } : c));
    });
  }

  // ── Create subcategory at any depth (optimistic)
  function handleCreateSub(parentId: string, name: string) {
    const sort_order = rawChildren(parentId).length;
    const tempId = nextTempId();
    setCategories(prev => [...prev, { id: tempId, business_id: "", parent_id: parentId, name, sort_order, is_active: true, image_url: null, created_at: "", updated_at: "" }]);
    setEditing(null);
    toast.success("Subcategorie adaugata.");
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof createCategory>>;
      try {
        result = await createCategory(businessId, { name, parent_id: parentId, sort_order });
      } catch {
        /* ⚠ La fel ca la categoria de nivel principal: randul temporar e pe ecran si lauda a
           plecat inainte de raspuns. */
        setCategories(prev => prev.filter(c => c.id !== tempId));
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca subcategoria s-a creat. Am scos-o din lista, iar mesajul de dinainte a plecat "
          + "prea devreme: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) { toast.error(result.error); setCategories(prev => prev.filter(c => c.id !== tempId)); return; }
      setCategories(prev => prev.map(c => c.id === tempId ? { ...c, id: result.id } : c));
    });
  }

  // ── Rename (optimistic, reverted on server error — e.g. duplicate name)
  function handleRename(id: string, name: string) {
    const previousName = categories.find(c => c.id === id)?.name;
    setCategories(prev => prev.map(c => c.id === id ? { ...c, name } : c));
    setEditing(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof updateCategory>>;
      try {
        result = await updateCategory(businessId, id, { name });
      } catch {
        /* ⚠ Numele nou e deja pe ecran. `previousName` poate lipsi daca randul n-a fost gasit,
           deci se pune la loc doar cand chiar avem ce pune, exact ca ramura de eroare. */
        if (previousName !== undefined) {
          setCategories(prev => prev.map(c => c.id === id ? { ...c, name: previousName } : c));
        }
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca numele s-a salvat. Am pus numele vechi inapoi: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) {
        toast.error(result.error);
        if (previousName !== undefined) {
          setCategories(prev => prev.map(c => c.id === id ? { ...c, name: previousName } : c));
        }
        return;
      }
      const mutate = result.produseMutate ?? 0;
      toast.success(mutate > 0
        ? `Redenumit. ${pluralRo(mutate, "produs a venit", "produse au venit")} cu ea.`
        : "Redenumit.");
    });
  }

  // ── Delete (optimistic; DB cascades over the whole subtree, so remove it
  // here too and restore rows at their original positions on error)
  /**
   * Mutarea, optimist ca restul: rândul sare pe loc sub noul părinte, iar dacă
   * serverul refuză, se pune la loc de unde a plecat.
   */
  function handleMove(id: string, newParentId: string | null) {
    const inainte = categories;
    setCategories(prev => prev.map(c => (c.id === id ? { ...c, parent_id: newParentId } : c)));
    setMoving(null);
    setMoveTarget("");
    // Noul parinte se deschide, altfel categoria pare ca a disparut.
    if (newParentId) setExpanded(prev => new Set([...prev, newParentId]));

    startTransition(async () => {
      let result: Awaited<ReturnType<typeof moveCategory>>;
      try {
        result = await moveCategory(businessId, id, newParentId);
      } catch {
        /* ⚠ Randul a sarit deja sub noul parinte, cu tot ce are sub el. Se intoarce de unde a
           plecat, din lista pastrata in `inainte`. */
        setCategories(inainte);
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca mutarea s-a salvat. Am adus categoria inapoi unde era: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) {
        setCategories(inainte);
        toast.error(result.error);
      } else {
        toast.success("Categoria a fost mutata.");
      }
    });
  }

  function handleDelete(id: string) {
    const subtree = collectSubtreeIds(categories, id);
    const backup = categories
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => subtree.has(c.id));
    const parinte = categories.find(c => c.id === categories.find(x => x.id === id)?.parent_id)?.name ?? null;
    setCategories(prev => prev.filter(c => !subtree.has(c.id)));
    setConfirmDelete(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteCategory>>;
      try {
        result = await deleteCategory(businessId, id);
      } catch {
        /* ⚠ Ramura intreaga a disparut deja de pe ecran. `backup` tine fiecare rand cu indicele
           lui, ca sa se aseze la loc unde era, nu la coada. */
        setCategories(prev => {
          const next = [...prev];
          for (const { c, index } of backup) next.splice(Math.min(index, next.length), 0, c);
          return next;
        });
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca stergerea s-a facut. Am pus categoria inapoi in lista: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) {
        toast.error(result.error);
        setCategories(prev => {
          const next = [...prev];
          for (const { c, index } of backup) next.splice(Math.min(index, next.length), 0, c);
          return next;
        });
        return;
      }
      // Cate produse au fost duse undeva — altfel mutarea lor ar fi tacuta, si
      // exact tacerea asta a lasat pe Vetdepo 557 de produse pe nume moarte.
      toast.success(result.produseMutate > 0
        ? `Stearsa. ${pluralRo(result.produseMutate, "produs a trecut", "produse au trecut")} ${parinte ? `la „${parinte}"` : "fara categorie"}.`
        : "Stearsa.");
    });
  }

  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [pickerCatId, setPickerCatId] = useState<string | null>(null);

  async function applyCategoryImage(categoryId: string, url: string) {
    const result = await updateCategory(businessId, categoryId, { image_url: url });
    if ("error" in result) { toast.error(result.error); return; }
    setCategories(prev => prev.map(c => c.id === categoryId ? { ...c, image_url: url } : c));
    toast.success("Imagine salvata");
  }

  async function handleImageUpload(categoryId: string, file: File) {
    if (!file.type.startsWith("image/")) { toast.error("Fisierul trebuie sa fie o imagine"); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("Imaginea trebuie sa fie sub 5MB"); return; }
    setUploadingId(categoryId);
    try {
      // Upload to R2 via the shared server action (same as product images) —
      // avoids the Supabase Storage RLS limits on re-upload.
      const uploaded = await uploadImage(businessId, file, "products", "categories");
      if ("error" in uploaded) throw new Error(uploaded.error);
      await applyCategoryImage(categoryId, uploaded.url);
    } catch (e) { toast.error((e as Error).message ?? "Eroare la upload"); }
    finally { setUploadingId(null); }
  }

  async function handleRemoveImage(categoryId: string) {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof updateCategory>>;
      try {
        result = await updateCategory(businessId, categoryId, { image_url: null });
      } catch {
        /* ⚠ Singurul din fisier care NU e optimist: imaginea se scoate de pe ecran abia dupa ce
           raspunde serverul. Deci n-am ce da inapoi, si ecranul nu minte nici asa. */
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca imaginea s-a sters. Imaginea se vede in continuare pe ecran: reincarca pagina ca sa vezi cum e pe server.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in result) { toast.error(result.error); return; }
      setCategories(prev => prev.map(c => c.id === categoryId ? { ...c, image_url: null } : c));
      toast.success("Imagine stearsa");
    });
  }

  /** Shared image cell: upload label + Media Library trigger, any depth. */
  function imageControls(cat: Category, size: "root" | "sub", isTemp: boolean) {
    const box = size === "root" ? "w-9 h-9" : "w-8 h-8";
    const icon = size === "root" ? "h-4 w-4" : "h-3.5 w-3.5";
    return (
      <ZonaBlocata blocata={!poateEdita} className="contents">
        <label className={`relative ${box} rounded-lg border border-border bg-muted flex items-center justify-center flex-shrink-0 overflow-hidden group hover:border-primary/50 transition-colors ${isTemp ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
          {uploadingId === cat.id ? (
            <Loader2 className={`${icon} animate-spin text-muted-foreground`} />
          ) : cat.image_url ? (
            <>
              <Image src={cat.image_url} alt="" fill sizes={size === "root" ? "36px" : "32px"} className="object-cover" />
              <button type="button" onClick={(e) => { e.preventDefault(); handleRemoveImage(cat.id); }}
                className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                <X className={`${size === "root" ? "h-3.5 w-3.5" : "h-3 w-3"} text-white`} />
              </button>
            </>
          ) : (
            <ImagePlus className={`${icon} text-muted-foreground group-hover:text-primary transition-colors`} />
          )}
          <input type="file" accept="image/*" className="hidden" disabled={isTemp}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImageUpload(cat.id, f); e.target.value = ""; }} />
        </label>
        <button type="button" title="Alege din Biblioteca Media" onClick={() => setPickerCatId(cat.id)} disabled={isTemp}
          className={`w-7 ${size === "root" ? "h-9" : "h-8"} flex items-center justify-center flex-shrink-0 text-muted-foreground hover:text-primary transition-colors disabled:opacity-40`}>
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </ZonaBlocata>
    );
  }

  function deschideDescrierea(id: string) {
    setDescriereCatId(id);
    setDeschideri(n => n + 1);
    setDescriereDeschisa(true);
  }

  function descriereSalvata(id: string, text: string | null) {
    setDescrieri(prev => {
      const next = { ...prev };
      if (text) next[id] = text; else delete next[id];
      return next;
    });
  }

  /**
   * Eticheta „Google" de langa nume: deschide descrierea categoriei pentru Google.
   *
   * Gri = textul automat, colorata = text scris de comerciant. Are text VIZIBIL, nu doar o
   * pictograma: randul are deja cinci butoane numai cu pictograma, iar un al saselea n-ar fi fost
   * gasit de nimeni. Sta langa nume, nu intre actiuni: ghidurile din `ajutor-categorii/produse.ts`
   * numesc butoanele dupa locul lor pe rand, iar unul in plus printre ele le-ar fi mutat pe toate.
   */
  function etichetaGoogle(cat: Category, isTemp: boolean) {
    if (!poateEdita) return null;
    const stare = stareDescriere(descrieri[cat.id], descrieriCitite);
    const titlu = titluEticheta(stare);
    return (
      <button
        type="button"
        onClick={() => deschideDescrierea(cat.id)}
        disabled={isTemp}
        title={titlu}
        aria-label={titlu}
        className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold leading-none flex-shrink-0 transition-colors disabled:opacity-40 ${
          stare === "proprie"
            ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
            : "border-border text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
      >
        Google
      </button>
    );
  }

  /**
   * Sagetile de ordine, la marginea din stanga a actiunilor.
   *
   * Dezactivate la capete, si ascunse cu totul cat timp e o cautare pornita:
   * acolo lista arata doar potrivirile, deci „mai sus" ar fi insemnat altceva
   * decat se vede — un pas peste frati care nu sunt pe ecran.
   */
  function orderActions(cat: Category, isTemp: boolean) {
    if (searchActive || !poateEdita) return null;
    const frati = cat.parent_id ? rawChildren(cat.parent_id) : forest.roots;
    const i = frati.findIndex(f => f.id === cat.id);
    const buton = "w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-25 disabled:hover:bg-transparent";
    return (
      <div className="flex flex-col flex-shrink-0 -my-1">
        <button type="button" title="Mai sus" aria-label={`Muta ${cat.name} mai sus`}
          onClick={() => handleReorder(cat, -1)} disabled={isTemp || i <= 0} className={buton}>
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button type="button" title="Mai jos" aria-label={`Muta ${cat.name} mai jos`}
          onClick={() => handleReorder(cat, 1)} disabled={isTemp || i < 0 || i >= frati.length - 1} className={buton}>
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  /** Row action buttons: add subcategory / rename / move / hide / delete — any depth. */
  function rowActions(cat: Category, isTemp: boolean) {
    if (!poateEdita && !poateSterge) return null;
    const subAscunsa = !cat.is_active ? false : ascunse.has(cat.id);
    return (
      <div className="flex items-center gap-0.5 flex-shrink-0">
        {poateEdita && (<>
        <button
          type="button"
          onClick={() => handleToggleActive(cat)}
          disabled={isTemp}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors disabled:opacity-40 ${
            cat.is_active
              ? "text-muted-foreground hover:text-foreground hover:bg-muted"
              : "text-amber-600 hover:bg-amber-500/10"
          }`}
          title={cat.is_active
            ? (subAscunsa
              ? "Ascunsa fiindca o categorie de deasupra e stinsa"
              : "Ascunde din magazin (cu tot ce e sub ea)")
            : "Arata din nou in magazin"}
        >
          {cat.is_active ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => { setExpanded(prev => new Set([...prev, cat.id])); setEditing(`new-sub-${cat.id}`); }}
          disabled={isTemp}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-40"
          title="Adauga subcategorie"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => setEditing(cat.id)} disabled={isTemp}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-40">
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => { setMoveTarget(cat.parent_id ?? ""); setMoving(cat.id); }}
          disabled={isTemp}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-40"
          title="Muta in alta categorie"
        >
          <CornerUpRight className="h-3.5 w-3.5" />
        </button>
        </>)}
        {poateSterge && <button type="button" onClick={() => setConfirmDelete(cat.id)} disabled={isTemp}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-40">
          <Trash2 className="h-3.5 w-3.5" />
        </button>}
      </div>
    );
  }

  /**
   * Rândul de mutare: alegi unde duci categoria, cu tot ce are sub ea.
   *
   * Din listă lipsesc categoria însăși și tot ce atârnă sub ea. Nu e o
   * curățenie de fațadă: mutată acolo, ramura s-ar închide într-un cerc și ar
   * ieși cu totul din arbore, adică nu s-ar mai vedea nicăieri și n-ar mai
   * putea fi nici adusă înapoi, nici ștearsă. Serverul verifică din nou același
   * lucru, fiindcă lista din pagină nu e o barieră.
   */
  function moveForm(cat: Category) {
    const interzise = collectSubtreeIds(categories, cat.id);
    const destinatii: { id: string; name: string; depth: number }[] = [];
    const strange = (nod: Category, depth: number) => {
      if (interzise.has(nod.id) || nod.id.startsWith("temp-")) return;
      destinatii.push({ id: nod.id, name: nod.name, depth });
      for (const k of rawChildren(nod.id)) strange(k, depth + 1);
    };
    for (const r of forest.roots) strange(r, 0);

    const acasa = cat.parent_id === null;
    return (
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <select
          value={moveTarget}
          onChange={(e) => setMoveTarget(e.target.value)}
          aria-label={`Muta ${cat.name} in`}
          className="flex-1 min-w-0 px-2 py-1 text-sm bg-card ring-1 ring-foreground/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="" disabled={acasa}>
            {acasa ? "Este deja la nivelul principal" : "Nivel principal (fara parinte)"}
          </option>
          {destinatii.map((d) => (
            <option key={d.id} value={d.id}>
              {`${"  ".repeat(d.depth)}${d.depth > 0 ? "└ " : ""}${d.name}`}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => handleMove(cat.id, moveTarget || null)}
          disabled={isPending || (acasa && !moveTarget)}
          className="px-2.5 py-1 text-xs font-semibold text-white bg-primary hover:bg-primary/90 rounded-lg transition-colors disabled:opacity-40 flex-shrink-0">
          Muta
        </button>
        <button type="button" onClick={() => setMoving(null)}
          className="px-2.5 py-1 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors flex-shrink-0">
          Anuleaza
        </button>
      </div>
    );
  }

  /** Inline delete confirmation with the FULL subtree count (any depth). */
  function deleteConfirm(cat: Category) {
    const descendants = collectSubtreeIds(categories, cat.id).size - 1;
    return (
      <div className="flex items-center gap-2 flex-1">
        <p className="text-sm text-foreground flex-1">
          Stergi <strong>{cat.name}</strong>
          {descendants > 0 && <span className="text-muted-foreground"> si {pluralRo(descendants, "subcategorie", "subcategorii")}</span>}
          ?
        </p>
        <button type="button" onClick={() => handleDelete(cat.id)} disabled={isPending}
          className="px-2.5 py-1 text-xs font-semibold text-white bg-destructive hover:bg-destructive/90 rounded-lg transition-colors">
          Sterge
        </button>
        <button type="button" onClick={() => setConfirmDelete(null)}
          className="px-2.5 py-1 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors">
          Anuleaza
        </button>
      </div>
    );
  }

  /** "Add subcategory" inline form row, indented at the children level. */
  function addSubForm(parentId: string, depth: number) {
    return (
      <div className="flex items-center gap-2 pr-3 py-2.5 border-b border-border/50 last:border-0"
        style={{ paddingLeft: INDENT_BASE + depth * INDENT_STEP }}>
        <Tag className="h-3.5 w-3.5 text-primary flex-shrink-0" />
        <EditableLabel
          value=""
          onSave={(name) => handleCreateSub(parentId, name)}
          onCancel={() => setEditing(null)}
        />
      </div>
    );
  }

  /** One nested row (depth >= 1) plus, when open, its add-form and children. */
  function renderNode(cat: Category, depth: number): ReactNode {
    const kids = visibleChildren(cat.id);
    const hasKids = rawChildren(cat.id).length > 0;
    const isTemp = cat.id.startsWith("temp-");
    const isEditing = editing === cat.id;
    const isConfirmingDelete = confirmDelete === cat.id;
    const isMoving = moving === cat.id;
    const isAddingSub = editing === `new-sub-${cat.id}`;
    const isOpen = searchActive ? (kids.length > 0 || isAddingSub) : (expanded.has(cat.id) || isAddingSub);
    const esteAscunsa = ascunse.has(cat.id);

    return (
      <Fragment key={cat.id}>
        <div className={`flex items-center gap-2 pr-3 py-2 border-b border-border/50 last:border-0 hover:bg-muted/40 transition-colors ${esteAscunsa ? "opacity-60" : ""}`}
          style={{ paddingLeft: INDENT_BASE + depth * INDENT_STEP }}>
          {/* Expand toggle / alignment slot */}
          {hasKids || isAddingSub ? (
            <button
              type="button"
              onClick={() => toggleExpanded(cat.id)}
              className="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronRight className={`h-4 w-4 transition-transform ${isOpen ? "rotate-90" : ""}`} />
            </button>
          ) : (
            <span className="w-4 flex-shrink-0" />
          )}

          {imageControls(cat, "sub", isTemp)}

          {isEditing ? (
            <EditableLabel
              value={cat.name}
              onSave={(name) => handleRename(cat.id, name)}
              onCancel={() => setEditing(null)}
            />
          ) : isConfirmingDelete ? (
            deleteConfirm(cat)
          ) : isMoving ? (
            moveForm(cat)
          ) : (
            <>
              <span className="flex-1 min-w-0 flex items-center gap-2">
                <span className={`min-w-0 text-sm truncate ${esteAscunsa ? "text-muted-foreground line-through decoration-muted-foreground/40" : "text-foreground"}`}>
                  {cat.name}
                </span>
                {etichetaGoogle(cat, isTemp)}
              </span>
              {esteAscunsa && <span className="text-[10px] text-amber-600 flex-shrink-0">ascunsa</span>}
              {hasKids && (
                <span className="text-xs text-muted-foreground flex-shrink-0">{rawChildren(cat.id).length} sub</span>
              )}
              {orderActions(cat, isTemp)}
              {rowActions(cat, isTemp)}
            </>
          )}
        </div>

        {isOpen && isAddingSub && addSubForm(cat.id, depth + 1)}
        {isOpen && kids.map((k) => renderNode(k, depth + 1))}
      </Fragment>
    );
  }

  return (
    <div className="p-6 max-w-2xl">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Categorii produse</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {totalCount === 0
              ? "Nicio categorie"
              : `${pluralRo(rootCount, "categorie", "categorii")}, ${pluralRo(totalCount - rootCount, "subcategorie", "subcategorii")}`}
          </p>
        </div>
        {poateEdita && (
          <Button onClick={() => setEditing("new-root")} disabled={editing === "new-root"}>
            <Plus />
            Categorie noua
          </Button>
        )}
      </div>

      {/* Empty state */}
      {totalCount === 0 && editing !== "new-root" && (
        <div className="text-center py-16 border-2 border-dashed border-border rounded-2xl">
          <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center mx-auto mb-4">
            <Tag className="h-6 w-6 text-muted-foreground" />
          </div>
          <p className="font-medium text-foreground mb-1">Nicio categorie creata</p>
          <p className="text-sm text-muted-foreground mb-4">Organizeaza-ti produsele in categorii si subcategorii.</p>
          {poateEdita && (
            <Button onClick={() => setEditing("new-root")}>
              <Plus />
              Adauga prima categorie
            </Button>
          )}
        </div>
      )}

      {/* Search (useful once the list grows; stays while a filter is typed) */}
      {(totalCount >= 5 || search.length > 0) && (
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cauta o categorie..."
            className="w-full pl-9 pr-9 py-2 text-sm border border-border rounded-xl bg-surface text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-colors"
          />
          {search.length > 0 && (
            <button type="button" onClick={() => setSearch("")} aria-label="Sterge cautarea"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Add root form */}
      {editing === "new-root" && (
        <div className="flex items-center gap-2 mb-3 p-3 rounded-xl border-2 border-primary/30 bg-primary/5">
          <FolderOpen className="h-4 w-4 text-primary flex-shrink-0" />
          <EditableLabel
            value=""
            onSave={handleCreateRoot}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {/* No search results */}
      {searchRes && searchRes.matchCount === 0 && totalCount > 0 && (
        <div className="text-center py-10 border border-dashed border-border rounded-xl">
          <p className="text-sm text-muted-foreground">Nicio categorie gasita pentru &quot;{search.trim()}&quot;.</p>
        </div>
      )}

      {/* Categories tree */}
      {visibleRoots.length > 0 && (
        <div className="space-y-2">
          {visibleRoots.map((cat) => {
            const kids = visibleChildren(cat.id);
            const hasKids = rawChildren(cat.id).length > 0;
            const isTemp = cat.id.startsWith("temp-");
            const isEditing = editing === cat.id;
            const isConfirmingDelete = confirmDelete === cat.id;
            const isMoving = moving === cat.id;
            const isAddingSub = editing === `new-sub-${cat.id}`;
            const isOpen = searchActive ? (kids.length > 0 || isAddingSub) : (expanded.has(cat.id) || isAddingSub);
            const esteAscunsa = ascunse.has(cat.id);

            return (
              <div key={cat.id} className={`border rounded-xl overflow-hidden ${esteAscunsa ? "border-amber-500/30" : "border-border"}`}>
                {/* Root category row */}
                <div className={`flex items-center gap-2 px-3 py-2.5 bg-surface hover:bg-muted/40 transition-colors ${isEditing ? "bg-muted/40" : ""} ${esteAscunsa ? "opacity-60" : ""}`}>
                  {/* Expand toggle */}
                  <button
                    type="button"
                    onClick={() => toggleExpanded(cat.id)}
                    className="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {hasKids || isAddingSub ? (
                      <ChevronRight className={`h-4 w-4 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                    ) : (
                      <Folder className="h-4 w-4" />
                    )}
                  </button>

                  {imageControls(cat, "root", isTemp)}

                  {isEditing ? (
                    <EditableLabel
                      value={cat.name}
                      onSave={(name) => handleRename(cat.id, name)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : isConfirmingDelete ? (
                    deleteConfirm(cat)
                  ) : isMoving ? (
                    moveForm(cat)
                  ) : (
                    <>
                      <span className="flex-1 min-w-0 flex items-center gap-2">
                        <span className={`min-w-0 text-sm font-semibold truncate ${esteAscunsa ? "text-muted-foreground line-through decoration-muted-foreground/40" : "text-foreground"}`}>
                          {cat.name}
                        </span>
                        {etichetaGoogle(cat, isTemp)}
                      </span>
                      {esteAscunsa && <span className="text-[10px] text-amber-600 flex-shrink-0">ascunsa</span>}
                      {hasKids && (
                        <span className="text-xs text-muted-foreground flex-shrink-0">{rawChildren(cat.id).length} sub</span>
                      )}
                      {orderActions(cat, isTemp)}
                      {rowActions(cat, isTemp)}
                    </>
                  )}
                </div>

                {/* Subtree (any depth) */}
                {isOpen && (
                  <div className="border-t border-border bg-muted/20">
                    {isAddingSub && addSubForm(cat.id, 1)}

                    {kids.map((sub) => renderNode(sub, 1))}

                    {/* Add sub button (when expanded, not searching, not already adding) */}
                    {!isAddingSub && !searchActive && poateEdita && (
                      <button
                        type="button"
                        onClick={() => setEditing(`new-sub-${cat.id}`)}
                        className="w-full flex items-center gap-2 px-3 py-2 pl-10 text-xs text-muted-foreground hover:text-primary hover:bg-muted/50 transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        Adauga subcategorie
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Info box */}
      {totalCount > 0 && (
        <div className="mt-6 p-4 rounded-xl bg-muted/50 border border-border">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Categoriile create aici apar ca optiuni in formularul de adaugare/editare produs si, in aceasta ordine, in magazin. Poti crea subcategorii pe oricate niveluri.
            Sagetile schimba ordinea intre categoriile de la acelasi nivel. Ochiul ascunde o categorie din magazin impreuna cu subcategoriile si cu produsele ei — in panou ramane, iar produsele raman active.
            Stergerea unei categorii sterge si subcategoriile ei, iar produsele din ele trec la categoria de deasupra.
            {/* ⚠ Citata in centrul de ajutor (`ajutor-categorii/produse.ts`). Se schimba impreuna. */}
            {" "}Eticheta Google de lângă nume deschide descrierea cu care apare categoria în Google: gri înseamnă textul automat, colorată înseamnă un text scris de tine.
          </p>
        </div>
      )}

      <MediaPicker
        open={pickerCatId !== null}
        onClose={() => setPickerCatId(null)}
        accept="image"
        bucket="products"
        onSelect={(urls) => { if (pickerCatId && urls[0]) void applyCategoryImage(pickerCatId, urls[0]); }}
      />

      <EditorDescriereCategorie
        businessId={businessId}
        deschis={descriereDeschisa}
        onDeschis={setDescriereDeschisa}
        categorie={categories.find(c => c.id === descriereCatId) ?? null}
        deschidere={deschideri}
        salvata={descriereCatId ? descrieri[descriereCatId] ?? null : null}
        citite={descrieriCitite}
        onSalvata={descriereSalvata}
      />
    </div>
  );
}
