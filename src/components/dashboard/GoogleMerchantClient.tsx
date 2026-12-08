"use client";

import { useEffect, useState, useTransition } from "react";
import { EtichetaStare, type TonEticheta } from "@/components/ui/eticheta-stare";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ShoppingBag, Globe, Loader2, RefreshCw, Link2, Check, AlertTriangle,
  CircleCheck, Clock, CircleX, Settings as SettingsIcon, Plug,
} from "lucide-react";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import {
  getMerchantProducts,
  startGoogleMerchantOAuth, listMerchantAccounts, selectMerchantAccount,
  disconnectMerchant, setMerchantSettings, queueSyncAll, setCategoryMap, getMerchantAccountIssues,
  getMerchantPrograms, enableMerchantFreeListings,
  type MerchantStatus, type MerchantProductRow, type MerchantAccountIssueRow,
  type PaginaMerchant, type FiltruMerchant,
} from "@/lib/actions/google-merchant.actions";
import { problemeDeAfisat, numeleSuprafetei } from "@/lib/google-merchant/probleme";
import { GOOGLE_CATEGORIES, caleaDeAfisat } from "@/lib/google-merchant/taxonomy";
import { cn } from "@/lib/utils/cn";
import { pluralRo } from "@/lib/utils/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout } from "@/components/ui/callout";
import { selectCls } from "@/lib/ui";
import { Paginatie } from "@/components/dashboard/Paginatie";

export function GoogleMerchantClient({ businessId, status, produse, categories, available = true }: {
  businessId: string;
  status: MerchantStatus | null;
  /** Prima pagina a tabelului, cu numaratoarea din baza. `null` cand starea n-a putut fi citita. */
  produse: PaginaMerchant | null;
  categories: string[];
  available?: boolean;
}) {
  const [busy, startBusy] = useTransition();

  // Surface the OAuth callback result.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("gmc");
    if (!p) return;
    if (p === "connected") toast.success("Google Merchant conectat.");
    else if (p === "choose") toast.message("Alege contul Merchant Center.");
    else if (p === "norefresh") toast.error("Reconectează-te și acceptă accesul offline.");
    else if (p === "noscope") toast.error("Nu ai acordat permisiunea pentru Google Shopping. Reconectează-te și lasă bifată permisiunea de gestionare a produselor Shopping.");
    else if (p === "error") toast.error("Conectarea Google a eșuat. Încearcă din nou.");
    /*
     * ⚠ „S-a autorizat la Google, dar n-am putut salva" NU e acelasi lucru cu „autorizarea a
     * esuat". Codul de autorizare e de unica folosinta si a fost deja consumat, deci omul trebuie
     * sa reia TOT dansul — iar mesajul trebuie sa-i spuna asta, nu sa-l lase sa creada ca a gresit
     * el ceva.
     */
    else if (p === "save_failed") {
      toast.error("Autorizarea la Google a mers, dar nu am putut salva conexiunea. Apasă din nou pe conectare.");
    }
    window.history.replaceState({}, "", "/dashboard/features/google-merchant");
  }, []);

  if (!status) {
    return <Callout variant="danger" title="Nu am putut încărca starea. Reîncarcă pagina." />;
  }

  // Not yet live for the public (OAuth verification pending), or platform
  // hasn't configured Google OAuth credentials yet.
  if (!available || !status.configured) {
    return (
      <EmptyState icon={Clock} title="Disponibil în curând">
        Integrarea Google Merchant se activează în curând pentru magazinul tău. Revino mai târziu.
      </EmptyState>
    );
  }

  // Google requires product links on a claimed domain (edinio.com/slug can't be
  // claimed). We don't block — we warn — so the merchant can connect & demo.
  const domainWarning = !status.hasDomain ? (
    <Callout variant="warning" icon={Globe}>
      Pentru ca produsele să fie aprobate de Google, magazinul are nevoie de un <strong>domeniu propriu</strong> conectat
      (Google nu acceptă listarea pe adresa edinio.com/numele-tău). Te poți conecta și acum, dar produsele nu vor fi
      aprobate până nu adaugi un domeniu. <Link href="/dashboard/settings" className="font-medium underline">Conectează un domeniu</Link>.
    </Callout>
  ) : null;

  let body: React.ReactNode;
  if (!status.connected && status.needsAccount) {
    body = <AccountPicker businessId={businessId} />;
  } else if (!status.connected) {
    body = (
      <EmptyState icon={ShoppingBag} title="Conectează Google Merchant Center">
        Listează-ți produsele gratuit pe Google (Shopping + free listings) și pregătește campaniile Google Ads.
        Sincronizăm automat produsele, stocul și prețurile.
        <ul className="mx-auto mt-4 max-w-sm space-y-1.5 text-left text-sm text-muted-foreground">
          <li className="flex items-center gap-2"><Check className="h-4 w-4 text-primary" /> Sincronizare produse, stoc și preț</li>
          <li className="flex items-center gap-2"><Check className="h-4 w-4 text-primary" /> Statusuri și diagnoză în timp real</li>
          <li className="flex items-center gap-2"><Check className="h-4 w-4 text-primary" /> Conectezi propriul cont Merchant Center</li>
        </ul>
        <Button
          size="lg"
          className="mt-6"
          onClick={() => startBusy(async () => {
            let res: Awaited<ReturnType<typeof startGoogleMerchantOAuth>>;
            try {
              res = await startGoogleMerchantOAuth(businessId);
            } catch {
              /* ⚠ Daca pica, pagina de autorizare nici nu s-a deschis: nimic nu s-a conectat,
                 si o a doua apasare e nevinovata. */
              toast.error(
                "Nu am primit raspuns de la server, deci pagina de autorizare Google nu s-a deschis. "
                + "Nu s-a conectat nimic. Incearca din nou.",
                { duration: 12000 },
              );
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            window.location.href = res.url;
          })}
          disabled={busy}
        >
          {busy ? <><Loader2 className="animate-spin" /> Se deschide Google...</> : <><Plug /> Conectează Google Merchant</>}
        </Button>
      </EmptyState>
    );
  } else {
    body = <ConnectedDashboard businessId={businessId} status={status} produse={produse} categories={categories} />;
  }

  return <div className="space-y-4">{domainWarning}{body}</div>;
}

function EmptyState({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl ring-1 ring-foreground/10 bg-card p-8 text-center">
      <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-6 w-6" /></div>
      <h2 className="mb-2 text-lg font-bold text-foreground">{title}</h2>
      <div className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}

function AccountPicker({ businessId }: { businessId: string }) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<{ id: string; name: string }[] | null>(null);
  const [manual, setManual] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, startSave] = useTransition();

  useEffect(() => {
    listMerchantAccounts(businessId).then((res) => {
      setAccounts("error" in res ? [] : res.accounts);
      setLoading(false);
      if ("error" in res) toast.error(res.error);
    });
  }, [businessId]);

  function pick(accountId: string, name?: string) {
    startSave(async () => {
      let res: Awaited<ReturnType<typeof selectMerchantAccount>>;
      try {
        res = await selectMerchantAccount(businessId, accountId.trim(), name);
      } catch {
        /* ⚠ Scrie la noi contul Merchant Center ales. */
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim daca s-a legat contul Merchant Center. "
          + "Reimprospateaza pagina: daca vezi contul conectat, s-a facut.",
          { duration: 12000 },
        );
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Cont Merchant Center conectat.");
      router.refresh();
    });
  }

  return (
    <EmptyState icon={ShoppingBag} title="Alege contul Merchant Center">
      {loading ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="mx-auto mt-4 max-w-sm space-y-2 text-left">
          {(accounts ?? []).map((a) => (
            <button key={a.id} onClick={() => pick(a.id, a.name)} disabled={saving}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-left transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-60">
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{a.name || `Cont ${a.id}`}</span><span className="block text-xs text-muted-foreground">ID: {a.id}</span></span>
              <Link2 className="h-4 w-4 shrink-0 text-primary" />
            </button>
          ))}
          <div className="pt-2">
            <label className="mb-1 block text-xs font-medium text-foreground">Sau introdu ID-ul contului manual</label>
            <div className="flex gap-2">
              <Input value={manual} onChange={(e) => setManual(e.target.value.replace(/\D/g, ""))} placeholder="ex: 1234567890" />
              <Button onClick={() => manual && pick(manual)} disabled={saving || !manual} className="shrink-0">
                {saving ? <Loader2 className="animate-spin" /> : "Conectează"}
              </Button>
            </div>
          </div>
          <div className="mt-1 border-t border-border pt-3">
            <p className="mb-2 text-xs text-muted-foreground">
              Primești o eroare de permisiuni (&bdquo;insufficient scopes&rdquo;)? Reconectează contul Google și lasă
              <strong> bifată</strong> permisiunea pentru Google Shopping.
            </p>
            <Button
              variant="outline" size="sm" className="w-full" disabled={saving}
              onClick={() => startSave(async () => {
                let res: Awaited<ReturnType<typeof startGoogleMerchantOAuth>>;
                try {
                  res = await startGoogleMerchantOAuth(businessId);
                } catch {
                  /* ⚠ Daca pica, pagina de autorizare nici nu s-a deschis: nimic nu s-a conectat,
                     si o a doua apasare e nevinovata. */
                  toast.error(
                    "Nu am primit raspuns de la server, deci pagina de autorizare Google nu s-a deschis. "
                    + "Nu s-a conectat nimic. Incearca din nou.",
                    { duration: 12000 },
                  );
                  return;
                }
                if ("error" in res) { toast.error(res.error); return; }
                window.location.href = res.url;
              })}
            >
              <Plug className="h-4 w-4" /> Reconectează contul Google
            </Button>
          </div>
        </div>
      )}
    </EmptyState>
  );
}

function AccountIssuesBanner({ businessId }: { businessId: string }) {
  const [issues, setIssues] = useState<MerchantAccountIssueRow[]>([]);
  useEffect(() => {
    let alive = true;
    getMerchantAccountIssues(businessId).then((rows) => { if (alive) setIssues(rows); });
    return () => { alive = false; };
  }, [businessId]);
  if (issues.length === 0) return null;
  return (
    <Callout variant="warning" icon={AlertTriangle}>
      <p className="font-semibold">Probleme la nivel de cont Merchant Center</p>
      <p className="mt-0.5 text-xs">Acestea pot bloca aprobarea tuturor produselor până le rezolvi în Merchant Center:</p>
      <ul className="mt-2 space-y-1.5">
        {issues.map((i, idx) => (
          <li key={idx} className="text-xs">
            <span className="font-medium">{i.title}</span>
            {i.detail ? `: ${i.detail}` : ""}
            {i.documentationUri && (
              <> <a href={i.documentationUri} target="_blank" rel="noreferrer" className="font-medium underline">soluție</a></>
            )}
          </li>
        ))}
      </ul>
    </Callout>
  );
}

/** Numele programelor pe romaneste. */
const NUME_PROGRAM: Record<string, string> = { "free-listings": "Listări gratuite", "shopping-ads": "Reclame Shopping" };

/**
 * Unde pot aparea produsele: starea programelor contului Merchant.
 *
 * ⚠ DE CE (masurat 17.09.2026): la 6 din 7 magazine, Google verifica produsele si le intorcea cu ZERO
 * destinatii, iar panoul le arata „In asteptare” la nesfarsit. Atunci cauza a fost sursa de date fara tara
 * (reparata automat, `tari-sursa.ts`), cu programele PORNITE. Un program oprit da insa acelasi simptom, deci
 * aici se spune starea fiecarui program, ce cerinte lipsesc si, cand Google permite, listarile gratuite se
 * pornesc dintr-un buton.
 */
function ProgramePanel({ businessId, faraDestinatie }: { businessId: string; faraDestinatie: number }) {
  const router = useRouter();
  const [rez, setRez] = useState<Awaited<ReturnType<typeof getMerchantPrograms>> | null>(null);
  const [reincarca, setReincarca] = useState(0);
  const [pornire, startPornire] = useTransition();

  useEffect(() => {
    let alive = true;
    getMerchantPrograms(businessId)
      .then((r) => { if (alive) setRez(r); })
      .catch(() => { if (alive) setRez({ error: "Nu am primit răspuns de la server." }); });
    return () => { alive = false; };
  }, [businessId, reincarca]);

  const avertisment = faraDestinatie > 0 ? (
    <Callout variant="warning" icon={AlertTriangle}>
      <p className="font-semibold">{pluralRo(faraDestinatie)} nu {faraDestinatie === 1 ? "are" : "au"} unde să apară în Google</p>
      <p className="mt-0.5 text-xs">
        Google {faraDestinatie === 1 ? "l-a verificat" : "le-a verificat"}, dar nu {faraDestinatie === 1 ? "i-a" : "le-a"} dat nicio țară în care să apară, așa că {faraDestinatie === 1 ? "rămâne" : "rămân"} „În așteptare”.
        Țara magazinului o setăm automat pe sursa de date, iar Google reverifică produsele în câteva ore. Dacă mai jos un program apare oprit, pornește-l: și asta ține produsele pe loc.
      </p>
    </Callout>
  ) : null;

  if (!rez) return avertisment;
  if ("error" in rez) {
    return avertisment ? (
      <div className="space-y-2">
        {avertisment}
        <p className="text-xs text-muted-foreground">Starea programelor nu s-a putut citi acum: {rez.error} Verifică în Merchant Center, la Creștere, Programe.</p>
      </div>
    ) : null;
  }
  if (rez.programs.length === 0) return avertisment;

  return (
    <div className="space-y-3">
      {avertisment}
      <div className="rounded-2xl ring-1 ring-foreground/10 bg-card p-5">
        <h3 className="mb-3 text-sm font-semibold text-foreground">Unde pot apărea produsele</h3>
        <ul className="space-y-3">
          {rez.programs.map((p) => {
            const eticheta: { text: string; ton: TonEticheta } =
              p.state === "ENABLED" ? { text: "Pornit", ton: "bun" }
              : p.state === "ELIGIBLE" ? { text: "Oprit", ton: "asteptare" }
              : p.state === "NOT_ELIGIBLE" ? { text: "Cerințe neîndeplinite", ton: "rau" }
              : { text: "Necunoscut", ton: "neutru" };
            return (
              <li key={p.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{NUME_PROGRAM[p.id] ?? p.id}</span>
                  <EtichetaStare ton={eticheta.ton} marime="mic">{eticheta.text}</EtichetaStare>
                  {p.documentationUri && (
                    <a href={p.documentationUri} target="_blank" rel="noreferrer" className="text-xs text-primary underline">despre program</a>
                  )}
                </div>
                {p.unmetRequirements.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {p.unmetRequirements.map((r, i) => (
                      <li key={i} className="text-xs text-muted-foreground">
                        {r.title}
                        {r.affectedRegionCodes.length > 0 ? ` (${r.affectedRegionCodes.join(", ")})` : ""}
                        {r.documentationUri && <> <a href={r.documentationUri} target="_blank" rel="noreferrer" className="font-medium text-primary underline">cum rezolv</a></>}
                      </li>
                    ))}
                  </ul>
                )}
                {p.id === "free-listings" && p.state === "ELIGIBLE" && (
                  <Button
                    size="sm" className="mt-2" disabled={pornire}
                    onClick={() => startPornire(async () => {
                      let r: Awaited<ReturnType<typeof enableMerchantFreeListings>>;
                      try {
                        r = await enableMerchantFreeListings(businessId);
                      } catch {
                        /* ⚠ Porneste programul CHIAR LA GOOGLE. Starea se reciteste, deci omul vede ce a ramas. */
                        toast.error("Nu am primit răspuns de la server, deci nu știm dacă listările gratuite au pornit. Recitim starea programelor.", { duration: 12000 });
                        setReincarca((n) => n + 1);
                        return;
                      }
                      if ("error" in r) { toast.error(r.error, { duration: 12000 }); return; }
                      toast.success("Listările gratuite au pornit. Google reverifică produsele în următoarele ore.");
                      setReincarca((n) => n + 1);
                      router.refresh();
                    })}
                  >
                    {pornire ? <Loader2 className="animate-spin" /> : <Check />} Pornește listările gratuite
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function ConnectedDashboard({ businessId, status, produse, categories }: {
  businessId: string; status: MerchantStatus; produse: PaginaMerchant | null; categories: string[];
}) {
  const router = useRouter();
  const [syncing, startSync] = useTransition();
  const [savingSettings, startSettings] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [showSettings, setShowSettings] = useState(false);

  const [feedLabel, setFeedLabel] = useState(status.feedLabel);
  const [language, setLanguage] = useState(status.contentLanguage);
  const [country, setCountry] = useState(status.country);
  const [brand, setBrand] = useState(status.brandDefault ?? "");
  const [condition, setCondition] = useState(status.conditionDefault);
  const [autoSync, setAutoSync] = useState(status.autoSync);

  const c = status.counts;

  // The cron drains the queue asynchronously — poll while items are queued so
  // the counts + product table update without a manual page reload.
  useEffect(() => {
    if (c.queued <= 0) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [c.queued, router]);

  return (
    <div className="space-y-6">
      <AccountIssuesBanner businessId={businessId} />
      {/* Connection banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl ring-1 ring-foreground/10 bg-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success"><CircleCheck className="h-5 w-5" /></span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Conectat la Merchant Center</p>
            <p className="truncate text-xs text-muted-foreground">{status.accountName || `Cont ${status.accountId}`} · {status.email}</p>
            {/* ⚠ Fara abonare nu e o pana: statusurile se reverifica oricum din 30 in 30 de minute. */}
            <p className="text-xs text-muted-foreground" title={status.abonare.eroare}>
              {status.abonare.activa ? "Statusurile vin de la Google în timp real." : "Statusurile se actualizează la cel mult 30 de minute."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowSettings((s) => !s)}>
            <SettingsIcon /> Setări
          </Button>
          <Button
            onClick={() => startSync(async () => {
              let res: Awaited<ReturnType<typeof queueSyncAll>>;
              try {
                res = await queueSyncAll(businessId);
              } catch {
                /* ⚠ Pune produsele in coada de sincronizare, la noi. Cronul o goleste dupa aceea, iar
                   panoul numara singur cate mai sunt in coada. */
                toast.error(
                  "Nu am primit raspuns de la server, deci nu stim daca produsele au intrat in coada de sincronizare. "
                  + "Reimprospateaza pagina: daca vezi produse in coada, s-a facut.",
                  { duration: 12000 },
                );
                router.refresh();
                return;
              }
              if ("error" in res) { toast.error(res.error); return; }
              toast.success(res.queued > 0 ? `${res.queued} produse adăugate la sincronizare.` : "Niciun produs activ de sincronizat.");
              router.refresh();
            })}
            disabled={syncing}>
            {syncing ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sincronizează acum
          </Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Produse active" value={c.synced} />
        <Kpi label="Aprobate" value={c.active} tone="success" icon={CircleCheck} />
        <Kpi label="În așteptare" value={c.pending} tone="warning" icon={Clock} />
        <Kpi label="Respinse" value={c.disapproved} tone="danger" icon={CircleX} />
      </div>
      <ProgramePanel businessId={businessId} faraDestinatie={c.faraDestinatie} />
      {c.queued > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> {c.queued} produse în coada de sincronizare (se procesează automat).</p>
      )}
      {/* Google scoate produsul la 30 de zile de la ultima trimitere. Cu sincronizarea automată,
          cronul îl retrimite singur la 7 zile; aici se spune ce s-a pierdut deja și, când ea e
          stinsă, ce urmează să se piardă. */}
      {c.expirat > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {pluralRo(c.expirat)} {c.expirat === 1 ? "nu mai e" : "nu mai sunt"} la Google: au trecut 30 de zile de la ultima trimitere, sau {c.expirat === 1 ? "a fost scos" : "au fost scoase"} din Merchant Center.{" "}
          {status.autoSync
            ? `${c.expirat === 1 ? "Îl retrimitem" : "Le retrimitem"} automat în câteva minute.`
            : `Apasă „Sincronizează acum” ca ${c.expirat === 1 ? "să-l" : "să le"} retrimiți.`}
        </p>
      )}
      {!status.autoSync && c.laExpirare > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {pluralRo(c.laExpirare)} n-{c.laExpirare === 1 ? "a" : "au"} mai fost {c.laExpirare === 1 ? "trimis" : "trimise"} la Google de peste 23 de zile, iar Google {c.laExpirare === 1 ? "îl scoate" : "le scoate"} la 30. Pornește „Sincronizare automată” din setări ca să retrimitem produsele săptămânal, sau apasă „Sincronizează acum”.
        </p>
      )}

      {/* Settings */}
      {showSettings && (
        <div className="space-y-4 rounded-2xl ring-1 ring-foreground/10 bg-card p-5">
          <h3 className="text-sm font-semibold text-foreground">Setări feed</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <SettingField label="Feed label"><Input value={feedLabel} onChange={(e) => setFeedLabel(e.target.value)} /></SettingField>
            <SettingField label="Limbă"><Input value={language} onChange={(e) => setLanguage(e.target.value)} /></SettingField>
            <SettingField label="Țară"><Input value={country} onChange={(e) => setCountry(e.target.value)} /></SettingField>
            <SettingField label="Brand implicit"><Input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="numele magazinului" /></SettingField>
            <SettingField label="Stare produse">
              <select aria-label="Stare produse" value={condition} onChange={(e) => setCondition(e.target.value)} className={selectCls}>
                <option value="new">Nou</option>
                <option value="refurbished">Recondiționat</option>
                <option value="used">Folosit</option>
              </select>
            </SettingField>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-2.5">
              <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="h-4 w-4 accent-primary" />
              <span className="text-sm text-foreground">Sincronizare automată</span>
            </label>
          </div>
          <div className="flex justify-end">
            <Button
              size="lg"
              onClick={() => startSettings(async () => {
                let res: Awaited<ReturnType<typeof setMerchantSettings>>;
                try {
                  res = await setMerchantSettings(businessId, { feed_label: feedLabel, content_language: language, country, brand_default: brand, condition_default: condition as "new" | "refurbished" | "used", auto_sync: autoSync });
                } catch {
                  /* ⚠ Scrie setarile feedului, la noi. */
                  toast.error(
                    "Nu am primit raspuns de la server, deci nu stim daca setarile feedului s-au salvat. "
                    + "Reimprospateaza pagina ca sa vezi cum au ramas, inainte sa salvezi din nou.",
                    { duration: 12000 },
                  );
                  router.refresh();
                  return;
                }
                if ("error" in res) { toast.error(res.error); return; }
                toast.success("Setări salvate.");
                router.refresh();
              })}
              disabled={savingSettings}>
              {savingSettings ? <><Loader2 className="animate-spin" /> Se salvează...</> : "Salvează setările"}
            </Button>
          </div>
        </div>
      )}

      {/* Category mapping */}
      <CategoryMapping businessId={businessId} categories={categories} initialMap={status.categoryMap} />

      {/* Produsele din Google */}
      <TabelProduseMerchant businessId={businessId} initial={produse} />

      {/* Disconnect */}
      <div className="flex justify-end">
        <ButonDeconectare
          nume="Google Merchant"
          cePierzi="Cheia de acces și contul Merchant legat se șterg din Edinio, împreună cu tot ce știe Edinio despre sincronizare: ce produs a fost trimis, ce probleme avea, ce aștepta la rând. Ofertele deja urcate rămân în contul tău Google Merchant, dar nu mai sunt actualizate."
          eticheta="Deconectează Google Merchant"
          pending={disconnecting}
          onConfirma={() => startDisconnect(async () => {
            let res: Awaited<ReturnType<typeof disconnectMerchant>>;
            try {
              res = await disconnectMerchant(businessId);
            } catch {
              /*
               * ⚠⚠ SINGURA DECONECTARE CU DOUA FETE, masurata in actiune.
               *
               * `disconnectMerchant` cere un token si stinge abonamentul de notificari
               * CHIAR LA GOOGLE (`deleteNotificationSubscription`), fara plasa, INAINTE
               * sa-si goleasca propria configurare. O cadere la mijloc poate lasa
               * abonamentul stins acolo si randul viu la noi: panoul ar arata conectat,
               * dar notificarile n-ar mai veni.
               *
               * ⚠ SI E SINGURA CALE PROASTA, tocmai din cauza ORDINII: stergerea la Google
               * se face INAINTE de golirea configurarii, deci daca golirea s-a scris,
               * stergerea rulase deja. Nu ramane un abonament orfan la ei.
               *
               * De aceea mesajul are exact DOUA ramuri, nu trei: ori inca arata conectat si
               * mai apesi o data, ori arata deconectat si chiar s-a facut. Daca vine cineva
               * sa adauge a treia, sa se uite intai la ordinea din actiune.
               */
              toast.error(
                "Nu am primit raspuns de la server, deci nu stim unde s-a oprit "
                + "deconectarea. Reimprospateaza pagina: daca inca arata conectat, apasa "
                + "din nou; daca arata deconectat, s-a facut.",
                { duration: 12000 },
              );
              router.refresh();
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            toast.success("Google Merchant deconectat.");
            router.refresh();
          })}
        />
      </div>
    </div>
  );
}

function Kpi({ label, value, tone, icon: Icon }: { label: string; value: number; tone?: "success" | "warning" | "danger"; icon?: React.ElementType }) {
  const toneCls =
    tone === "success" ? "bg-success/10 text-success"
    : tone === "warning" ? "bg-warning/10 text-warning"
    : tone === "danger" ? "bg-destructive/10 text-destructive"
    : "bg-muted text-muted-foreground";
  return (
    <div className="rounded-2xl ring-1 ring-foreground/10 bg-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", toneCls)}>
          {Icon ? <Icon className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
        </span>
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
      </div>
      <p className="text-2xl font-bold tabular-nums text-foreground">{value}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; ton: TonEticheta }> = {
    active: { label: "Aprobat", ton: "bun" },
    pending: { label: "În așteptare", ton: "asteptare" },
    disapproved: { label: "Respins", ton: "rau" },
    error: { label: "Eroare", ton: "rau" },
    /* ⚠ Retras de NOI, nu de Google: pretul din catalog nu e cel platit pe pagina. Fara randul
       asta, produsul ar fi purtat eticheta implicita „In asteptare" — adica exact minciuna
       inversa: comerciantul ar fi asteptat o aprobare care nu vine niciodata. */
    exclus: { label: "Retras", ton: "asteptare" },
    /* ⚠ Google nu mai are oferta: au trecut 30 de zile de la ultima trimitere, sau a fost scoasa
       din Merchant Center. Fara randul asta ar fi purtat eticheta implicita „In asteptare". */
    expirat: { label: "Expirat la Google", ton: "rau" },
  };
  const s = map[status] ?? map.pending;
  /*
    ⚠ ICONITA A IESIT, punctul colorat spune acelasi lucru. Etichetele pline de
    culoare, cu iconita in ele, faceau lista sa arate ca un semafor: cand fiecare
    rand striga, nu se mai vede niciunul.
  */
  return <EtichetaStare ton={s.ton} marime="mic">{s.label}</EtichetaStare>;
}

/* ⚠ Problemele trec prin `problemeDeAfisat`: Google trimite aceeasi problema o data pe fiecare suprafata,
   iar panoul le arata de sase ori. Tot acolo se citeste linkul din `documentation`. */
/* ═══════════════════════════════════════════════════════════════════════════
   TABELUL „PRODUSE IN GOOGLE"                                    (23.09.2026)
   ═══════════════════════════════════════════════════════════════════════════

   ⚠⚠ SEMNALAT DE EL: „la Merchant vad ca nu e paginatie".

   Ce era: se citeau doua felii taiate fiecare la 200 de randuri, se lipeau, si
   antetul scria `products.length`, adica numarul randurilor ADUSE, ca si cum ar
   fi fost totalul. Nicio cale mai departe.

   Masurat pe productie, 23.09.2026, pe `okxi`: 1.304 randuri, dintre care 1.303
   refuzate de Google. Ecranul arata 200 si scria „(200)". Adica 1.103 produse nu
   se vindeau, si nu se puteau nici macar vedea, iar cifra din antet spunea ca aia
   e tot. Cel mai rau fel de taiere: lista minte si nimic nu o contrazice.

   ⚠ FILA SE DESCHIDE PE „DE REPARAT" cand exista ceva de reparat. Vechea felie
   incerca sa tina randurile cu motiv deasupra taieturii; fila le face pe TOATE
   ajungibile, si se numara cinstit. */
function TabelProduseMerchant({ businessId, initial }: {
  businessId: string;
  initial: PaginaMerchant | null;
}) {
  /* Filtrul de pornire se alege din ce a numarat serverul: daca e ceva stricat,
     acolo se uita omul intai. */
  const [filtru, setFiltru] = useState<FiltruMerchant>(
    (initial?.deReparat ?? 0) > 0 ? "de-reparat" : "toate",
  );
  const [date, setDate] = useState<PaginaMerchant | null>(initial);
  const [seIncarca, startIncarcare] = useTransition();

  /* ⚠ Serverul a trimis pagina 1 din „toate". Daca pornim pe „de reparat", se cere
     pagina potrivita imediat; fara asta, filele ar arata amandoua aceleasi randuri. */
  useEffect(() => {
    if (!initial || filtru === initial.filtru) return;
    startIncarcare(async () => {
      try {
        setDate(await getMerchantProducts(businessId, { pagina: 1, filtru }));
      } catch {
        /* ⚠ Un callback de tranzitie care asteapta TREBUIE sa prinda caderea: fara
           `catch`, React n-o duce la nicio margine si butoanele raman stinse pentru
           totdeauna, fara niciun cuvant. Vezi `callbackul-de-tranzitie-prinde-caderea`. */
        setFiltru(initial.filtru);
        toast.error("Nu am putut încărca lista de produse. Reîncarcă pagina.");
      }
    });
    /* O singura data, la deschidere: mai departe filele se schimba din `cere`. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function cere(p: number, f: FiltruMerchant) {
    setFiltru(f);
    startIncarcare(async () => {
      try {
        setDate(await getMerchantProducts(businessId, { pagina: p, filtru: f }));
      } catch {
        /* ⚠ Aceeasi regula ca mai sus. Si fila se da inapoi la cea care chiar se vede,
           ca sa nu ramana aprinsa una peste randurile celeilalte. */
        setFiltru(date?.filtru ?? "toate");
        toast.error("Nu am putut încărca pagina. Încearcă din nou.");
      }
    });
  }

  const randuri = date?.randuri ?? [];
  const total = date?.total ?? 0;
  const deReparat = date?.deReparat ?? initial?.deReparat ?? 0;
  const pePagina = date?.pePagina ?? 50;
  const pagina = date?.pagina ?? 1;
  const pagini = Math.max(1, Math.ceil(total / Math.max(1, pePagina)));

  const FILA = "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors";

  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-foreground/10 bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-4">
        <ShoppingBag className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Produse în Google</h3>
        {/* ⚠ Cifra e `total`, numarata in baza, NU cate randuri au venit. Asta era defectul. */}
        <span className="text-xs text-muted-foreground tabular-nums">({total})</span>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" disabled={seIncarca} onClick={() => cere(1, "de-reparat")}
            className={filtru === "de-reparat" ? `${FILA} bg-primary text-primary-foreground` : `${FILA} text-muted-foreground hover:bg-muted`}>
            De reparat{deReparat > 0 ? ` (${deReparat})` : ""}
          </button>
          <button type="button" disabled={seIncarca} onClick={() => cere(1, "toate")}
            className={filtru === "toate" ? `${FILA} bg-primary text-primary-foreground` : `${FILA} text-muted-foreground hover:bg-muted`}>
            Toate
          </button>
        </div>
      </div>

      {randuri.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            {filtru === "de-reparat"
              ? "Niciun produs refuzat de Google. Apasă pe „Toate” ca să le vezi pe celelalte."
              : "Încă niciun produs sincronizat. Apasă pe „Sincronizează acum” ca să trimiți produsele în Google."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border">
          {/* ⚠ Cheia randului e `offer_id`, nu produsul: un produs cu variante are cate un rand
              pe FIECARE oferta, iar randurile cu motiv ajung sa stea langa suratele lor. Cu doua
              chei la fel, React scoate unul dintre randuri la reimprospatare, si cel scos poate
              fi chiar cel pe care venise omul sa-l vada. `offer_id` e unic pe magazin (indexul
              `gmc_products_business_offer_uidx`). */}
          {randuri.map((p) => (
            <div key={p.offer_id} className="flex items-start gap-3 px-5 py-3">
              <StatusBadge status={p.status} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                {p.issues.length > 0 ? (
                  <IssueList issues={p.issues} />
                ) : p.error ? (
                  <p className="truncate text-xs text-destructive">{p.error}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">{p.last_synced_at ? "Sincronizat" : "În coadă"}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {pagini > 1 && (
        <div className="border-t border-border px-5 py-3">
          <Paginatie
            pagina={pagina}
            pagini={pagini}
            laSchimbare={(p) => cere(p, filtru)}
            seIncarca={seIncarca}
            rezumat={`${(pagina - 1) * pePagina + 1}\u2013${Math.min(pagina * pePagina, total)} din ${total}`}
          />
        </div>
      )}
    </div>
  );
}

function IssueList({ issues }: { issues: MerchantProductRow["issues"] }) {
  return (
    <ul className="mt-0.5 space-y-1">
      {problemeDeAfisat(issues).map((iss) => {
        /* ⚠ Rosu doar ce respinge produsul si cere ceva de la comerciant. Ce asteapta dupa Google (prima
           verificare, poza care se descarca) are culoarea etichetei „In asteptare”, nu pe cea a respingerii. */
        const cls = iss.severitate === "DISAPPROVED" && !iss.inAsteptare
          ? "text-destructive"
          : iss.severitate === "NOT_IMPACTED" ? "text-muted-foreground" : "text-warning";
        return (
          <li key={iss.cheie} className="text-xs leading-snug">
            <span className={cn("font-medium", cls)}>{iss.titlu}</span>
            {iss.detaliu ? <span className="text-muted-foreground">: {iss.detaliu}</span> : null}
            {iss.link ? <> <a href={iss.link} target="_blank" rel="noreferrer" className="font-medium text-primary underline">cum rezolv</a></> : null}
            {iss.suprafete.length > 0 && iss.severitate !== "NOT_IMPACTED" ? (
              <span className="block text-[11px] text-muted-foreground">Afectează: {iss.suprafete.map(numeleSuprafetei).join(", ")}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function SettingField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="mb-1 block text-xs font-medium text-foreground">{label}</label>{children}</div>;
}

function CategoryMapping({ businessId, categories, initialMap }: {
  businessId: string; categories: string[]; initialMap: Record<string, string>;
}) {
  const router = useRouter();
  /* ⚠ O cale veche GRESITA (din lista de dinainte de 17.09.2026) se arata ca cea corecta: altfel
     selectorul n-ar gasi-o printre optiuni, ar arata „nemapat”, iar o salvare ar sterge alegerea. */
  const [map, setMap] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initialMap).map(([k, v]) => [k, caleaDeAfisat(v)])));
  const [saving, startSave] = useTransition();
  if (categories.length === 0) return null;

  const mapped = categories.filter((c) => map[c]).length;

  return (
    <div className="space-y-4 rounded-2xl ring-1 ring-foreground/10 bg-card p-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Mapare categorii</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Asociază categoriile tale cu cele Google pentru o listare corectă ({mapped}/{categories.length} mapate).</p>
      </div>
      <div className="max-h-80 space-y-2 overflow-y-auto">
        {categories.map((cat) => (
          <div key={cat} className="flex items-center gap-3">
            <span className="w-2/5 truncate text-sm text-foreground" title={cat}>{cat}</span>
            <select aria-label={`Categorie Google pentru ${cat}`} value={map[cat] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [cat]: e.target.value }))}
              className={cn(selectCls, "flex-1")}>
              <option value="">Alege categoria Google</option>
              {GOOGLE_CATEGORIES.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="flex justify-end">
        <Button
          size="lg"
          onClick={() => startSave(async () => {
            let res: Awaited<ReturnType<typeof setCategoryMap>>;
            try {
              res = await setCategoryMap(businessId, map);
            } catch {
              /* ⚠ Scrie maparea categoriilor, la noi. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu stim daca maparea categoriilor s-a salvat. "
                + "Reimprospateaza pagina ca sa vezi cum a ramas, inainte sa salvezi din nou.",
                { duration: 12000 },
              );
              router.refresh();
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            toast.success("Mapare salvată. Re-sincronizează pentru a aplica.");
            router.refresh();
          })}
          disabled={saving}>
          {saving ? <><Loader2 className="animate-spin" /> Se salvează...</> : "Salvează maparea"}
        </Button>
      </div>
    </div>
  );
}
