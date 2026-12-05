"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, BadgeCheck, BellRing, CheckCircle, ChevronRight, CreditCard, Loader2, Undo2 } from "lucide-react";
import {
  AlegereCarduri, BaraSalvare, CardCifre, ComutatorPrincipal, CumFunctioneaza, ListaConfigurare, PaginaIntegrare, Sectiune,
  ZonaDeconectare, type StareAntet,
} from "@/components/dashboard/integrare/PaginaIntegrare";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { ExplicatieCard } from "@/components/dashboard/ExplicatieCard";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { PLACEHOLDER_SECRET_SALVAT, secretulEsteSalvat } from "@/lib/integrari/secrete";
import { deconecteazaPayu, salveazaConfigPayu, verificaLegaturaPayu, type VerificarePayu } from "@/lib/actions/payu.actions";
import { PAYU_CONFIG_IMPLICITA, PAYU_TITLU_IMPLICIT, type PayuConfig } from "@/lib/payu/config";

/**
 * Panoul PayU (platforma GPO Europe). Textele sunt pentru COMERCIANT, deci cu diacritice. Acelasi tipar ca tbi:
 * antet cu starea si comutatorul, pasii numerotati in stanga, in dreapta lista de configurare, cifrele pe 30 de
 * zile si „cum funcționează”. Salvarea e o bara lipita jos, care apare doar cand sunt modificari nesalvate.
 */

export type StarePayuPanou = {
  gata: boolean;
  ultimaNotificare: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  platite30: number;
  anulate30: number;
  deschise30: number;
};

type Config = PayuConfig & { _completate?: Record<string, boolean> };

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește pe pagina securizată PayU, cu cardul (și, dacă PayU ți le-a pornit, cu alte metode, de exemplu RoPay)." },
  { Icon: BadgeCheck, text: "Când PayU confirmă plata, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: "Rambursezi din pagina comenzii; comanda devine rambursată când PayU confirmă. La fel dacă rambursezi din panoul PayU." },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export default function PayuConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StarePayuPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara secrete: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Config>(() => ({ ...PAYU_CONFIG_IMPLICITA, ...initialConfig, client_secret: "", second_key: "" }), [initialConfig]);
  const [cfg, setCfg] = useState<Config>(baza);
  const [eroare, setEroare] = useState<{ camp?: keyof PayuConfig; mesaj: string } | null>(null);
  const [verificare, setVerificare] = useState<VerificarePayu | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [verificand, startVerificare] = useTransition();
  const secretSalvat = secretulEsteSalvat(initialConfig, "client_secret");
  const cheieSalvata = secretulEsteSalvat(initialConfig, "second_key");
  const configurat = !!initialConfig && !!initialConfig.pos_id && secretSalvat;

  const comparabil = (c: Config) => {
    const { _completate: _, ...rest } = c;
    void _;
    return JSON.stringify(rest);
  };
  const modificat = comparabil(cfg) !== comparabil(baza);

  function set<K extends keyof Config>(k: K, v: Config[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (k === "pos_id" || k === "client_id" || k === "client_secret" || k === "sandbox") setVerificare(null);
    if (eroare?.camp === k || !eroare?.camp) setEroare(null);
  }

  function renunta() {
    setCfg(baza);
    setEroare(null);
    setVerificare(null);
  }

  function verifica() {
    setVerificare(null);
    startVerificare(async () => {
      try {
        setVerificare(await verificaLegaturaPayu(businessId, {
          sandbox: cfg.sandbox, pos_id: cfg.pos_id, client_id: cfg.client_id, client_secret: cfg.client_secret,
        }));
      } catch {
        setVerificare({ fel: "necunoscut", mesaj: "Nu am primit răspuns de la server. Reîncearcă." });
      }
    });
  }

  function salveaza() {
    setEroare(null);
    if (cfg.enabled) {
      const lipsa: string[] = [];
      if (!cfg.pos_id.trim()) lipsa.push("POS ID");
      if (!cfg.client_secret.trim() && !secretSalvat) lipsa.push("client_secret");
      if (!cfg.second_key.trim() && !cheieSalvata) lipsa.push("Second key");
      if (lipsa.length) { setEroare({ mesaj: `Ca să pornești PayU lipsește: ${lipsa.join(", ")}.` }); return; }
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigPayu>>;
      try {
        const { _completate: _, ...deTrimis } = cfg;
        void _;
        r = await salveazaConfigPayu(businessId, { ...deTrimis, title: deTrimis.title.trim() || PAYU_TITLU_IMPLICIT });
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea PayU. "
          + "Reîmprospătează pagina ca să vezi cum a rămas, înainte să salvezi din nou.",
          { duration: 12000 },
        );
        return;
      }
      if (!r.success) {
        setEroare({ camp: r.camp, mesaj: r.error });
        toast.error(r.error, { duration: 10000 });
        return;
      }
      if (r.avertisment) toast.warning(r.avertisment, { duration: 12000 });
      else toast.success(cfg.enabled ? "Salvat. Plata prin PayU e activă." : "Configurarea PayU a fost salvată.");
      setCfg((c) => ({ ...c, client_secret: "", second_key: "" }));
      router.refresh();
    });
  }

  function deconecteaza() {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaPayu>>;
      try {
        r = await deconecteazaPayu(businessId);
      } catch {
        toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă PayU mai apare conectat.", { duration: 12000 });
        router.refresh();
        return;
      }
      if (!r.success) { toast.error(r.error ?? "Eroare la ștergere"); return; }
      toast.success("PayU a fost deconectat.");
      setCfg({ ...PAYU_CONFIG_IMPLICITA });
      setVerificare(null);
      router.refresh();
    });
  }

  const eroareCamp = (camp: keyof PayuConfig) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleDeAcces = !!(cfg.pos_id.trim() && (cfg.client_secret.trim() || secretSalvat));
  /* Bifa vine dintr-o DOVADA: verificarea de acum, ori salvarea care a primit token de la PayU. „Configurat si
     pornit” nu dovedeste nimic (o salvare facuta cand PayU n-a raspuns trece si ea). */
  const legaturaBuna = verificare?.fel === "buna"
    || (!verificare && configurat && stare.gata && initialConfig?.legatura_verificata === true);

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" } : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(configurat ? [{ ton: initialConfig?.sandbox ? "asteptare" : "info", text: initialConfig?.sandbox ? "Mod test" : "Plăți reale" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="payu"
      titlu="Plăți online"
      descriere="Clienții plătesc pe pagina securizată PayU, iar comanda se confirmă când PayU încasează."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta="PayU la comandă" activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel="Activează PayU" />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Punctul de vânzare", facut: dateleDeAcces },
          { text: "Second key", facut: !!cfg.second_key.trim() || cheieSalvata },
          { text: "Legătura cu PayU verificată", facut: legaturaBuna },
          { text: "PayU activ", facut: stare.gata },
        ]} />
        {configurat && (
          <CardCifre
            titlu="Ultimele 30 de zile"
            cifre={[
              { eticheta: "Plăți pornite", valoare: stare.pornite30 },
              { eticheta: "Plătite", valoare: stare.platite30 },
              { eticheta: "Anulate", valoare: stare.anulate30 },
              { eticheta: "În lucru", valoare: stare.deschise30 },
            ]}
            randuri={[
              { eticheta: "Ultima plată pornită", valoare: data(stare.ultimaPlata) },
              {
                eticheta: <>Ultima notificare PayU<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta="Ultima notificare PayU"
                  text="PayU ne trimite singur fiecare schimbare a plății, semnată cu Second key. Adresa se pune automat în fiecare plată, deci nu ai nimic de configurat la ei. Dacă o notificare nu ajunge, plata se verifică singură la PayU, la câteva minute." /></>,
                valoare: data(stare.ultimaNotificare),
              },
            ]}
          />
        )}
        <CumFunctioneaza id="payu" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      <Sectiune pas={1} titlu="Mediul de lucru" descriere="Pornește cu un punct de vânzare din contul de test PayU, apoi treci pe cel real.">
        <AlegereCarduri
          eticheta="Mediul de lucru"
          valoare={cfg.sandbox}
          onChange={(v) => set("sandbox", v)}
          optiuni={[
            { valoare: true, titlu: "Test (Sandbox)", text: "Plățile nu sunt reale. Datele vin din contul de test PayU.", avertizare: true },
            { valoare: false, titlu: "Real", text: "Clienții plătesc cu adevărat." },
          ]}
        />
      </Sectiune>

      <Sectiune pas={2} titlu="Punctul de vânzare"
        descriere="Din panoul PayU: Magazinele mele, magazinul tău, apoi punctul de vânzare (POS). Punctul trebuie să fie în lei (RON).">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="POS ID" htmlFor="payu-pos" error={eroareCamp("pos_id")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="POS ID"
              text="Numărul punctului de vânzare, doar cifre (în panoul PayU apare ca POS ID sau pos_id). De obicei e același cu client_id." />}>
            <Input id="payu-pos" inputMode="numeric" value={cfg.pos_id} onChange={(e) => set("pos_id", e.target.value)} placeholder="123456" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="client_secret (OAuth)" htmlFor="payu-secret" error={eroareCamp("client_secret")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="client_secret"
              text="În panoul PayU, la punctul de vânzare, apare ca „OAuth protocol - client_secret”: 32 de litere și cifre. Se păstrează criptat și nu se mai afișează după salvare." />}>
            <Input id="payu-secret" type="password" value={cfg.client_secret} onChange={(e) => set("client_secret", e.target.value)}
              placeholder={secretSalvat ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
          <Field label="Second key (MD5)" htmlFor="payu-cheie" error={eroareCamp("second_key")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Second key"
              text="Tot la punctul de vânzare, „Second key (MD5)”. Cu ea verificăm că fiecare notificare vine chiar de la PayU. Se păstrează criptată." />}>
            <Input id="payu-cheie" type="password" value={cfg.second_key} onChange={(e) => set("second_key", e.target.value)}
              placeholder={cheieSalvata ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>
        <Field label="client_id (OAuth), doar dacă diferă de POS ID" htmlFor="payu-client" error={eroareCamp("client_id")}
          ajutor={<ExplicatieCard marime="mic" intrebare="Când îl completez" eticheta="client_id"
            text="Aproape mereu client_id e chiar POS ID-ul, și atunci lași câmpul gol. Completează-l doar dacă în panoul PayU apare alt număr la „OAuth protocol - client_id”." />}>
          <Input id="payu-client" value={cfg.client_id} onChange={(e) => set("client_id", e.target.value)} placeholder="gol = același cu POS ID" spellCheck={false} autoComplete="off" className="sm:max-w-xs" />
        </Field>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={verifica} disabled={verificand || !dateleDeAcces}>
            {verificand ? <Loader2 className="animate-spin" /> : <ChevronRight />}
            {verificand ? "Se verifică..." : "Verifică legătura"}
          </Button>
          <span className="text-xs text-muted-foreground">Nu salvează nimic și nu pornește nicio plată.</span>
        </div>
        {verificare?.fel === "buna" && (
          <Callout variant="success" icon={CheckCircle} title="Legătura cu PayU e bună">
            POS ID-ul și client_secret se potrivesc{cfg.sandbox ? ", pe mediul de test" : ", pe mediul real"}. Second key se verifică la prima notificare PayU.
            {modificat && " Salvează ca să le păstrezi."}
          </Callout>
        )}
        {verificare && verificare.fel !== "buna" && (
          <Callout variant={verificare.fel === "necunoscut" ? "warning" : "danger"} icon={AlertTriangle}
            title={verificare.fel === "credentiale" ? "PayU nu recunoaște datele" : "Nu am putut verifica"}>
            {verificare.mesaj}
            {verificare.fel === "credentiale" && " Verifică și mediul ales la pasul 1: datele de test nu merg pe mediul real, și invers."}
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="La comandă" descriere="Cum apare metoda de plată în formularul de comandă. O poți schimba și din Setări, Metode de plată.">
        <Field label="Titlul afișat" htmlFor="payu-titlu">
          <Input id="payu-titlu" type="text" value={cfg.title} onChange={(e) => set("title", e.target.value)} placeholder={PAYU_TITLU_IMPLICIT} maxLength={40} />
        </Field>
        <Callout variant="info" title="În panoul PayU nu ai nimic de configurat pentru Edinio">
          Adresa notificărilor și pagina de întoarcere se trimit automat cu fiecare plată. Dacă ai oprit „încasarea automată”
          (auto-receive) la punctul de vânzare, Edinio confirmă singur plățile autorizate ale comenzilor valide.
        </Callout>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere="Șterge datele PayU din Edinio. Plățile deja încasate rămân neatinse.">
          <ButonDeconectare
            nume="PayU"
            cePierzi="Datele punctului de vânzare se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin PayU, iar notificările pentru plățile vechi nu se mai pot verifica. Plățile deja încasate rămân neatinse. Ca să te întorci, completezi din nou datele din panoul PayU."
            pending={disconnecting}
            marime="default"
            onConfirma={deconecteaza}
          />
        </ZonaDeconectare>
      )}

      <BaraSalvare modificat={modificat} saving={saving} onSalveaza={salveaza} onRenunta={renunta} />
    </PaginaIntegrare>
  );
}
