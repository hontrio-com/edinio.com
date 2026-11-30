"use client";

import { useState, useRef, useEffect, useTransition, useOptimistic } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell, LogOut, ChevronDown, X, Menu, ShoppingCart, Settings,
  CreditCard, Megaphone, LifeBuoy, ShieldCheck, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { markNotificationsRead, markOrderNotificationsSeen } from "@/lib/actions/notification.actions";
import { Logo } from "@/components/ui/Logo";
import { CardMagazin } from "@/components/dashboard/ComutatorMagazin";
import type { MagazinDeAles } from "@/lib/magazine-multiple/lista";
import { CautareGlobala } from "@/components/dashboard/CautareGlobala";
import { ButonAdauga } from "@/components/dashboard/ButonAdauga";
import { ButonScapaDeStoc } from "@/components/dashboard/ScapaDeStoc";
import { ButonHontrio, RandHontrio } from "@/components/dashboard/ButonHontrio";
import { intrareActiva, meniuPentru } from "@/lib/navigatie-panou";
import { areVoie, type Calitate } from "@/lib/acces/cerinte";
import { formatPrice } from "@/lib/utils/format";
import { PLAN_LABELS as PLAN_NAMES } from "@/lib/plans";
import type { Database } from "@/types/database.types";

type Business = Database["public"]["Tables"]["businesses"]["Row"];

type OrderNotif = {
  id: string;
  customer_name: string;
  created_at: string;
  total: number;
};

type PlatformNotif = {
  id: string;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
  created_at: string;
};

/*
  ⚠ MENIUL NU MAI E SCRIS AICI. Fisierul asta tinea a DOUA lista, despre care
  spunea ca o oglindeste pe cea din `Sidebar` - si nu o oglindea: „Oferte" si
  „SMS Marketing" lipseau cu totul, deci nu existau pentru cine lucreaza de pe
  telefon. Acum amandoua meniurile citesc `@/lib/navigatie-panou`.
*/

const PLAN_BADGE_STYLES: Record<string, string> = {
  free:    "bg-muted text-muted-foreground",
  basic:   "bg-info/10 text-info",
  premium: "bg-primary/10 text-[var(--primary-text)]",
  ultra:   "bg-warning/10 text-warning",
};

// Referinta stabila pentru baza stratului optimist: adevarul despre citit sta in
// `notifications[].is_read`, deci suprapunerea porneste mereu goala.
const FARA_CITIRI_LOCALE: ReadonlySet<string> = new Set<string>();

interface Props {
  userFullName: string;
  /** Chipul utilizatorului, desenat pe server din id-ul lui (vezi `@/lib/avatar-blob`). */
  avatarSvg: string;
  plan: string;
  recentOrders: OrderNotif[];
  notifications: PlatformNotif[];
  ordersSeenAt?: string | null;
  currentBusiness: Business | null;
  /** Magazinele omului, pentru cardul din sertarul de pe telefon (care e si comutator de magazin). */
  magazine: MagazinDeAles[];
  poateAdaugaMagazin: boolean;
  smsoEnabled?: boolean;
  /** In ce calitate lucreaza omul in magazin: din ea se face meniul de pe telefon. */
  calitate: Calitate | null;
  unreadSupportCount?: number;
  isAdmin?: boolean;
}

export function DashboardTopbar({ userFullName, avatarSvg, plan, recentOrders, notifications, ordersSeenAt = null, currentBusiness, magazine, poateAdaugaMagazin, smsoEnabled = false, unreadSupportCount = 0, isAdmin = false, calitate }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navOverride, setNavOverride] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [readOrderIds, setReadOrderIds] = useState<Set<string>>(new Set());
  const [notifTab, setNotifTab] = useState<"all" | "orders" | "platform">("all");
  const [, startMarkRead] = useTransition();

  // Anunturile isi tin starea de citit in baza (`is_read`). Pana acum bulina se
  // stingea abia dupa dus-intors la server + refresh, deci clicul parea fara efect.
  // Suprapunerea de mai jos o stinge instant; se goleste singura cand tranzitia se
  // incheie — moment in care randurile vin deja citite de la server. Daca actiunea
  // esueaza, React repune bulina: adevarul ramane al serverului.
  const [cititeOptimist, marcheazaCititeOptimist] = useOptimistic<ReadonlySet<string>, string[]>(
    FARA_CITIRI_LOCALE,
    (stare, ids) => new Set([...stare, ...ids]),
  );

  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const planLabel = PLAN_NAMES[plan] ?? plan;
  const planCls = PLAN_BADGE_STYLES[plan] ?? PLAN_BADGE_STYLES.free;
  /* ⚠ Doar PRENUMELE in bara: „Iordachescu Robert-Andrei" taia jumatate din
     latimea barii si se termina oricum in trei puncte. Numele intreg ramane in
     capul meniului care se deschide. */
  const prenume = userFullName?.trim().split(/\s+/)[0] || "Contul meu";

  // Load read order IDs from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem("edinio_read_notifs");
      if (stored) {
        const parsed = JSON.parse(stored) as string[];
        const currentIds = new Set(recentOrders.map(o => o.id));
        const cleaned = parsed.filter(id => currentIds.has(id));
        setReadOrderIds(new Set(cleaned));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem("edinio_read_notifs", JSON.stringify(cleaned));
        }
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  useEffect(() => { setMobileOpen(false); }, [pathname]);

  // Submenu expansion: defaults to the section the user is currently in; once they
  // tap a section header, their choice takes over. Derived (no effect) so it can't
  // trigger cascading renders. "__none__" = user collapsed everything.
  /* Un grup e cel curent si cand pagina sta sub unul din COPII: Retururile si Decontarile
     traiesc in afara lui `/dashboard/orders`, deci pe ele meniul nu s-ar fi deschis. */
  const meniu = meniuPentru({ smsoEnabled, calitate });
  const activeParentHref = meniu.find((it) => it.children && intrareActiva(it, pathname))?.href ?? null;
  const expandedHref = navOverride ?? activeParentHref;

  // An order notification is read when the server watermark covers it (durable,
  // syncs across devices) OR it was just dismissed locally (instant per-item feedback).
  const ordersSeenTime = ordersSeenAt ? new Date(ordersSeenAt).getTime() : 0;
  const isOrderUnread = (o: OrderNotif) =>
    new Date(o.created_at).getTime() > ordersSeenTime && !readOrderIds.has(o.id);

  const unreadOrderCount = recentOrders.filter(isOrderUnread).length;
  const isPlatformUnread = (n: PlatformNotif) => !n.is_read && !cititeOptimist.has(n.id);
  const unreadPlatformCount = notifications.filter(isPlatformUnread).length;
  const totalUnread = unreadOrderCount + unreadPlatformCount;

  // Build unified notification list
  type UnifiedNotif = { id: string; kind: "order" | "platform"; title: string; subtitle: string; created_at: string; isUnread: boolean; href?: string; notifData?: PlatformNotif };
  const allNotifs: UnifiedNotif[] = [
    ...recentOrders.map(o => ({
      id: o.id,
      kind: "order" as const,
      title: `Comanda noua de la ${o.customer_name}`,
      subtitle: formatPrice(o.total),
      created_at: o.created_at,
      isUnread: isOrderUnread(o),
      href: `/dashboard/orders/${o.id}`,
    })),
    ...notifications.map(n => ({
      id: n.id,
      kind: "platform" as const,
      title: n.title,
      subtitle: n.message.length > 80 ? n.message.slice(0, 80) + "..." : n.message,
      created_at: n.created_at,
      isUnread: isPlatformUnread(n),
      notifData: n,
    })),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const filteredNotifs = notifTab === "all" ? allNotifs : notifTab === "orders" ? allNotifs.filter(n => n.kind === "order") : allNotifs.filter(n => n.kind === "platform");

  function markAllRead() {
    // Optimistic: hide order dots immediately (local overlay).
    const newIds = new Set([...readOrderIds, ...recentOrders.map(o => o.id)]);
    setReadOrderIds(newIds);
    try { localStorage.setItem("edinio_read_notifs", JSON.stringify([...newIds])); } catch {}
    // Durable: persist a server-side watermark so the read state survives reloads,
    // cache clears and other devices (the localStorage flag alone did not). The
    // optimistic update above already clears the badge and the action calls
    // revalidatePath, so we skip an immediate router.refresh() (and its refetch)
    // in the common orders-only case. Refresh only when platform notifications
    // exist, whose is_read must be reflected back from the DB.
    const unreadPlatformIds = notifications.filter(n => !n.is_read).map(n => n.id);
    startMarkRead(async () => {
      // Si anunturile isi sting bulina instant (setter-ul optimist cere tranzitie).
      marcheazaCititeOptimist(unreadPlatformIds);
      try {
        /* Semnul „comenzi vazute” e al magazinului in care esti; fara magazin nu sunt comenzi de marcat. */
        if (currentBusiness) await markOrderNotificationsSeen(currentBusiness.id);
      } catch {
        /* ⚠ PRIMA DIN DOUA ASTEPTARI, si nici macar atribuita, de aceea blocul n-are `let`.
           ⚠ TACE, ca si ramura de eroare de mai jos: in tot fisierul nu exista `toast`, iar casa a
           ales sa nu spuna nimic cand marcarea ca citit nu reuseste. Bulinele stinse optimist revin
           singure la urmatoarea incarcare adevarata. Catchul sta aici ca pagina sa nu moara. */
        return;
      }
      if (unreadPlatformIds.length > 0) {
        let rezultat: Awaited<ReturnType<typeof markNotificationsRead>>;
        try {
          rezultat = await markNotificationsRead(unreadPlatformIds, currentBusiness?.id ?? null);
        } catch {
          /* ⚠ A DOUA ASTEPTARE din acelasi maner, si de aceea are blocul ei. Invelita doar prima, a
             doua ar fi ramas descoperita, iar clichetul n-ar fi prins diferenta: el cere doar un
             `catch` oriunde in corp. Tace din acelasi motiv ca prima. */
          return;
        }
        if ("error" in rezultat) return; // fara refresh: React repune bulinele
        router.refresh();
      }
    });
  }

  function formatTimeAgo(dateStr: string) {
    const diff = Date.now() - new Date(dateStr).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return "acum";
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    return `${Math.floor(h / 24)}z`;
  }

  return (
    <>
      <header className="sticky top-0 z-30 h-14 bg-background/95 backdrop-blur-sm border-b border-border flex items-center gap-3 px-4 lg:px-5">

        {/* Mobile: hamburger */}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg hover:bg-accent transition-colors"
          aria-label="Deschide meniu"
        >
          <Menu className="h-5 w-5 text-foreground" />
        </button>

        {/* Cautare in tot panoul: produse, comenzi, clienti (vezi `CautareGlobala`) */}
        <CautareGlobala businessId={currentBusiness?.id ?? null} />

        {/* Dreapta: partener + adauga + clopotel + cont */}
        <div className="ml-auto flex items-center gap-1.5">
          {/*
            ⚠ INAINTEA lui „Adauga", nu dupa: „Adauga" e actiunea proprie a
            comerciantului si ramane cea mai la indemana, langa clopotel si cont.
            Un buton de partener nu are ce cauta inaintea ei in ordinea apasarii.

            Hontrio (24.11.2026) sta langa Scapa de Stoc, in aceeasi forma: sunt
            cele doua usi catre platforme din afara panoului. Sub `lg` ramane
            doar Hontrio: Scapa de Stoc se vede de la laptop in sus (cerut de
            proprietar; clasele sunt in fiecare buton).
          */}
          {/*
            Usile catre platformele din afara sunt ale celui care hotaraste integrarile magazinului: proprietarul si
            administratorul. Un om din echipa cu alt rol nu are ce face cu ele (etapa E8, „magazine si roluri”).
          */}
          {areVoie(calitate, "integrari.administreaza") && <ButonHontrio />}
          {areVoie(calitate, "integrari.administreaza") && <ButonScapaDeStoc />}
          <ButonAdauga />

        {/* Notification bell */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => { setNotifOpen(v => !v); setUserOpen(false); }}
            className="relative w-8 h-8 flex items-center justify-center rounded-lg hover:bg-accent transition-colors"
            aria-label="Notificări"
          >
            <Bell className="h-4.5 w-4.5 text-muted-foreground" />
            {totalUnread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-primary text-white text-[10px] font-bold flex items-center justify-center leading-none">
                {totalUnread > 9 ? "9+" : totalUnread}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="fixed inset-x-4 top-[3.75rem] sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 max-w-sm bg-popover border border-border rounded-2xl shadow-xl z-50 overflow-hidden flex flex-col max-h-[500px]">
              {/* Header */}
              <div className="px-5 py-4 border-b border-border flex-shrink-0">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">Notificari</p>
                    {totalUnread > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-primary/10 text-[var(--primary-text)] text-[11px] font-bold">
                        {totalUnread} noi
                      </span>
                    )}
                  </div>
                  {totalUnread > 0 && (
                    <button type="button" onClick={markAllRead}
                      className="text-xs font-medium text-muted-foreground hover:text-primary transition-colors">
                      Marcheaza ca citite
                    </button>
                  )}
                </div>
                {allNotifs.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    {(["all", "orders", "platform"] as const).map(tab => {
                      const labels = { all: "Toate", orders: "Comenzi", platform: "Anunturi" };
                      return (
                        <button key={tab} type="button" onClick={() => setNotifTab(tab)}
                          className={cn(
                            "flex-1 text-xs font-medium py-1.5 rounded-lg transition-colors",
                            notifTab === tab ? "bg-primary text-white" : "bg-muted text-muted-foreground hover:text-foreground"
                          )}>
                          {labels[tab]}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* List */}
              <div className="overflow-y-auto flex-1">
                {filteredNotifs.length > 0 ? (
                  filteredNotifs.map(notif => {
                    const isOrder = notif.kind === "order";
                    return isOrder ? (
                      <Link key={notif.id} href={notif.href!}
                        onClick={() => {
                          setNotifOpen(false);
                          const newIds = new Set([...readOrderIds, notif.id]);
                          setReadOrderIds(newIds);
                          try { localStorage.setItem("edinio_read_notifs", JSON.stringify([...newIds])); } catch {}
                        }}
                        className="flex items-start gap-3.5 px-5 py-3.5 hover:bg-accent transition-colors border-b border-border/50 last:border-0">
                        <div className="flex-shrink-0 mt-1.5">
                          {notif.isUnread ? <span className="block w-2 h-2 rounded-full bg-primary" /> : <span className="block w-2 h-2 rounded-full bg-transparent" />}
                        </div>
                        <div className={cn("w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0", notif.isUnread ? "bg-warning/10" : "bg-muted")}>
                          <ShoppingCart className={cn("h-4 w-4", notif.isUnread ? "text-warning" : "text-muted-foreground")} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={cn("text-sm leading-snug", notif.isUnread ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>{notif.title}</p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs font-medium text-foreground">{notif.subtitle}</span>
                            <span className="text-xs text-muted-foreground">·</span>
                            <span className="text-xs text-muted-foreground">{formatTimeAgo(notif.created_at)}</span>
                          </div>
                        </div>
                      </Link>
                    ) : (
                      <div key={notif.id}
                        onClick={() => {
                          if (notif.isUnread && notif.notifData) {
                            startMarkRead(async () => {
                              marcheazaCititeOptimist([notif.id]); // bulina dispare la clic
                              let rezultat: Awaited<ReturnType<typeof markNotificationsRead>>;
                              try {
                                rezultat = await markNotificationsRead([notif.id], currentBusiness?.id ?? null);
                              } catch {
                                /* ⚠ Tace, ca si ramura de eroare de sub el: bulina stinsa optimist revine singura. */
                                return;
                              }
                              if ("error" in rezultat) return; // fara refresh: React repune bulina
                              router.refresh();
                            });
                          }
                        }}
                        className="flex items-start gap-3.5 px-5 py-3.5 hover:bg-accent transition-colors border-b border-border/50 last:border-0 cursor-default">
                        <div className="flex-shrink-0 mt-1.5">
                          {notif.isUnread ? <span className="block w-2 h-2 rounded-full bg-primary" /> : <span className="block w-2 h-2 rounded-full bg-transparent" />}
                        </div>
                        <div className={cn("w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0", notif.isUnread ? "bg-info/10" : "bg-muted")}>
                          <Megaphone className={cn("h-4 w-4", notif.isUnread ? "text-info" : "text-muted-foreground")} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={cn("text-sm leading-snug", notif.isUnread ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>{notif.title}</p>
                          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{notif.subtitle}</p>
                          <span className="text-xs text-muted-foreground mt-1 block">{formatTimeAgo(notif.created_at)}</span>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="px-5 py-12 text-center">
                    <Bell className="h-8 w-8 text-muted-foreground/50 mx-auto mb-3" />
                    <p className="text-sm font-medium text-foreground mb-1">Nicio notificare</p>
                    <p className="text-xs text-muted-foreground">Comenzile si anunturile vor aparea aici</p>
                  </div>
                )}
              </div>

              {/* Footer */}
              {recentOrders.length > 0 && (
                <div className="px-5 py-3 border-t border-border flex-shrink-0 bg-muted/30">
                  <Link href="/dashboard/orders" onClick={() => setNotifOpen(false)}
                    className="text-xs font-semibold text-primary hover:text-primary/80 transition-colors">
                    Vezi toate comenzile
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>

        {/* User dropdown */}
        <div className="relative" ref={userRef}>
          <button
            type="button"
            onClick={() => { setUserOpen(v => !v); setNotifOpen(false); }}
            // Etapa 25.14: pe telefon se vede doar avatarul, deci butonul n-avea nume (axe, „button-name”).
            aria-label="Contul tău"
            aria-expanded={userOpen}
            className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg hover:bg-accent transition-colors"
          >
            {/* ⚠ SVG venit de pe server, desenat din id-ul utilizatorului. Nu trece
                prin el niciun text scris de om: vezi `@/lib/avatar-blob`. */}
            <span
              className="h-7 w-7 flex-shrink-0 overflow-hidden rounded-full ring-1 ring-foreground/10 [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: avatarSvg }}
            />
            <span className="hidden max-w-[120px] truncate text-sm font-medium text-foreground lg:block">{prenume}</span>
            <ChevronDown className={cn("hidden lg:block h-3.5 w-3.5 text-muted-foreground transition-transform", userOpen && "rotate-180")} />
          </button>

          {userOpen && (
            <div className="absolute right-0 top-full mt-2 w-56 bg-popover border border-border rounded-xl shadow-lg z-50 overflow-hidden">
              <div className="px-4 py-3 border-b border-border">
                <p className="text-sm font-semibold text-foreground truncate">{userFullName || "Contul meu"}</p>
                <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold mt-1", planCls)}>
                  {planLabel}
                </span>
              </div>
              <Link href="/dashboard/settings" onClick={() => setUserOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                <Settings className="h-4 w-4" />
                Setari cont
              </Link>
              <Link href="/dashboard/settings#abonament" onClick={() => setUserOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                <CreditCard className="h-4 w-4" />
                Facturare si abonament
              </Link>
              <div className="border-t border-border">
                <form action="/api/auth/iesire" method="post">
                  <button type="submit" className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-destructive hover:bg-destructive/5 transition-colors">
                    <LogOut className="h-4 w-4" />
                    Deconecteaza-te
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>

        </div>{/* end right side */}
      </header>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
        </div>
      )}

      {/* Mobile drawer */}
      <aside aria-label="Meniul panoului" inert={!mobileOpen} className={cn(
        "lg:hidden fixed inset-y-0 left-0 w-72 bg-sidebar border-r border-sidebar-border z-50 flex flex-col transition-transform duration-300",
        mobileOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        {/* Drawer header */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-sidebar-border">
          <Logo size="sm" href="/dashboard" eager />
          <button type="button" onClick={() => setMobileOpen(false)} aria-label="Închide meniul"
            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-accent transition-colors">
            <X className="h-4.5 w-4.5 text-muted-foreground" />
          </button>
        </div>

        {/* Business info */}
        <div className="px-3 py-3 border-b border-sidebar-border">
          <CardMagazin magazine={magazine} curent={currentBusiness?.id ?? null} poateAdauga={poateAdaugaMagazin} />
        </div>

        {/* Navigation */}
        <nav aria-label="Meniu" className="flex-1 min-h-0 px-3 py-3 space-y-0.5 overflow-y-auto">
          {meniu.map((item) => {
            const Icon = item.icon;
            const subCopil = item.children?.some((c) => pathname.startsWith(c.href)) ?? false;
            const active = item.href === "/dashboard"
              ? pathname === "/dashboard"
              : pathname.startsWith(item.href) || subCopil;

            if (item.children) {
              const expanded = expandedHref === item.href;
              return (
                <div key={item.href}>
                  <button
                    type="button"
                    onClick={() => setNavOverride(expanded ? "__none__" : item.href)}
                    aria-expanded={expanded}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all",
                      active ? "bg-primary/10 text-[var(--primary-text)]" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4 flex-shrink-0" />
                    <span className="flex-1 text-left">{item.label}</span>
                    <ChevronDown className={cn("h-4 w-4 flex-shrink-0 transition-transform", expanded && "rotate-180")} />
                  </button>
                  {expanded && (
                    <div className="ml-7 mt-0.5 mb-1 space-y-0.5 border-l border-sidebar-border pl-3">
                      {item.children.map((child) => (
                        <Link
                          key={child.href}
                          href={child.href}
                          onClick={() => setMobileOpen(false)}
                          className={cn(
                            "block px-2 py-2 rounded-md text-xs font-medium transition-all",
                            pathname === child.href ? "text-[var(--primary-text)] bg-primary/5" : "text-muted-foreground hover:text-foreground hover:bg-accent"
                          )}
                        >
                          {child.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all",
                  active ? "bg-primary/10 text-[var(--primary-text)]" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}>
                <Icon className="h-4 w-4 flex-shrink-0" />
                <span className="flex-1">{item.label}</span>
                {/* ⚠ Eticheta „Nou” a fost scoasa si de aici (16.09.2026): cele doua meniuri
                    spun acelasi lucru, deci scoasa dintr-unul singur ar fi ramas pe telefon. */}
              </Link>
            );
          })}

          <div className="my-2 border-t border-sidebar-border" />

          {/* Support */}
          <Link href="/dashboard/suport" onClick={() => setMobileOpen(false)}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all",
              pathname.startsWith("/dashboard/suport") ? "bg-primary/10 text-[var(--primary-text)]" : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}>
            <LifeBuoy className="h-4 w-4 flex-shrink-0" />
            <span className="flex-1">Suport</span>
            {unreadSupportCount > 0 && (
              <span className="min-w-[18px] h-[18px] flex items-center justify-center bg-primary text-white text-[10px] font-bold rounded-full px-1">
                {unreadSupportCount}
              </span>
            )}
          </Link>

          {/*
            Hontrio, cu numele intreg. In bara de sus, sub `xl`, butonul lui e doar
            semnul „H"; aici scrie si ce face. Meniul asta se vede doar sub `lg`.
          */}
          {areVoie(calitate, "integrari.administreaza") && <RandHontrio laApasare={() => setMobileOpen(false)} />}

          {/* Admin */}
          {isAdmin && (
            <Link href="/admin" onClick={() => setMobileOpen(false)}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold text-warning bg-warning/10 hover:bg-warning/15 transition-all">
              <ShieldCheck className="h-4 w-4 flex-shrink-0" />
              Panou Admin
            </Link>
          )}
        </nav>

        {/* Upgrade banner (free plan) */}
        {plan === "free" && (
          <div className="mx-3 mb-3 p-3 rounded-xl bg-gradient-to-br from-primary/10 to-primary/5 border border-primary/20">
            <div className="flex items-center gap-2 mb-1.5">
              <Zap className="h-3.5 w-3.5 text-primary flex-shrink-0" />
              <span className="text-xs font-semibold text-foreground">Fara abonament activ</span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed mb-2">
              Alege un plan ca sa iti pastrezi magazinul online.
            </p>
            <Link href="/dashboard/settings#abonament"
              className="block text-center text-xs font-semibold text-white bg-primary hover:bg-primary/90 rounded-lg py-1.5 transition-colors">
              Alege un plan
            </Link>
          </div>
        )}

        {/* Settings */}
        <div className="px-3 pb-2">
          <Link
            href="/dashboard/settings"
            onClick={() => setMobileOpen(false)}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all",
              pathname.startsWith("/dashboard/settings")
                ? "bg-primary/10 text-[var(--primary-text)]"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <Settings className="h-4 w-4 flex-shrink-0" />
            Setari
          </Link>
        </div>

        {/* User */}
        <div className="px-3 py-3 border-t border-sidebar-border">
          <div className="flex items-center justify-between px-2 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-7 w-7 flex-shrink-0 overflow-hidden rounded-full ring-1 ring-foreground/10 [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: avatarSvg }}
              />
              <span className="text-xs font-medium text-foreground truncate">{userFullName || "Contul meu"}</span>
            </div>
            <form action="/api/auth/iesire" method="post">
              <button type="submit" className="text-muted-foreground hover:text-destructive transition-colors" aria-label="Deconecteaza-te">
                <LogOut className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>
    </>
  );
}
