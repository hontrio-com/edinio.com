"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, BadgeCheck, BellRing, CheckCircle, ChevronRight, Copy, CreditCard, Loader2, Undo2 } from "lucide-react";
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
import { deconecteazaViva, salveazaConfigViva, verificaLegaturaViva, type VerificareViva } from "@/lib/actions/viva.actions";
import { VIVA_CONFIG_IMPLICITA, VIVA_TITLU_IMPLICIT, type VivaConfig } from "@/lib/viva/config";
import { EVENIMENTE_VIVA } from "@/lib/viva/stari";

/**
 * Panoul Viva (Smart Checkout, contul comerciantului). Textele sunt pentru COMERCIANT, deci cu diacritice. Acelasi
 * tipar ca PayU: antet cu starea si comutatorul, pasii numerotati in stanga, in dreapta lista de configurare, cifrele
 * pe 30 de zile si „cum funcționează”. Salvarea e o bara lipita jos, care apare doar cand sunt modificari nesalvate.
 */

export type StareVivaPanou = {
  gata: boolean;
  /** Codul sursei de plata creata de Edinio in contul Viva; `null` = inca necreata. */
  sursa: string | null;
  /** Adresa notificarilor (o pune comerciantul in contul Viva). */
  adresaNotificari: string;
  ultimaNotificare: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  platite30: number;
  anulate30: number;
  deschise30: number;
};

type Config = VivaConfig & { _completate?: Record<string, boolean> };
type Editabile = Pick<VivaConfig, "enabled" | "sandbox" | "merchant_id" | "api_key" | "client_id" | "client_secret" | "title">;

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește pe pagina securizată Viva, cu cardul, Apple Pay sau Google Pay." },
  { Icon: BadgeCheck, text: "Când Viva confirmă plata, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: "Rambursezi din pagina comenzii; comanda devine rambursată pe loc. La fel dacă rambursezi din contul Viva." },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

function editabile(c: Config): Editabile {
  return { enabled: c.enabled, sandbox: c.sandbox, merchant_id: c.merchant_id, api_key: c.api_key, client_id: c.client_id, client_secret: c.client_secret, title: c.title };
}

export default function VivaConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StareVivaPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara secrete: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Editabile>(() => editabile({ ...VIVA_CONFIG_IMPLICITA, ...initialConfig, api_key: "", client_secret: "" }), [initialConfig]);
  const [cfg, setCfg] = useState<Editabile>(baza);
  const [eroare, setEroare] = useState<{ camp?: keyof VivaConfig; mesaj: string } | null>(null);
  const [verificare, setVerificare] = useState<VerificareViva | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [verificand, startVerificare] = useTransition();
  const cheieSalvata = secretulEsteSalvat(initialConfig, "api_key");
  const secretSalvat = secretulEsteSalvat(initialConfig, "client_secret");
  const configurat = !!initialConfig && !!initialConfig.merchant_id && cheieSalvata && secretSalvat;
  const modificat = JSON.stringify(cfg) !== JSON.stringify(baza);

  function set<K extends keyof Editabile>(k: K, v: Editabile[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (k !== "enabled" && k !== "title") setVerificare(null);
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
        setVerificare(await verificaLegaturaViva(businessId, {
          sandbox: cfg.sandbox, merchant_id: cfg.merchant_id, api_key: cfg.api_key, client_id: cfg.client_id, client_secret: cfg.client_secret,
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
      if (!cfg.merchant_id.trim()) lipsa.push("Merchant ID");
      if (!cfg.api_key.trim() && !cheieSalvata) lipsa.push("API Key");
      if (!cfg.client_id.trim()) lipsa.push("Client ID");
      if (!cfg.client_secret.trim() && !secretSalvat) lipsa.push("Client Secret");
      if (lipsa.length) { setEroare({ mesaj: `Ca să pornești Viva lipsește: ${lipsa.join(", ")}.` }); return; }
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigViva>>;
      try {
        r = await salveazaConfigViva(businessId, { ...cfg, title: cfg.title.trim() || VIVA_TITLU_IMPLICIT });
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea Viva. "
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
      else toast.success(cfg.enabled ? "Salvat. Plata prin Viva e activă." : "Configurarea Viva a fost salvată.");
      setCfg((c) => ({ ...c, api_key: "", client_secret: "" }));
      router.refresh();
    });
  }

  function deconecteaza() {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaViva>>;
      try {
        r = await deconecteazaViva(businessId);
      } catch {
        toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă Viva mai apare conectat.", { duration: 12000 });
        router.refresh();
        return;
      }
      if (!r.success) { toast.error(r.error ?? "Eroare la ștergere"); return; }
      toast.success("Viva a fost deconectat.");
      setCfg(editabile({ ...VIVA_CONFIG_IMPLICITA }));
      setVerificare(null);
      router.refresh();
    });
  }

  async function copiaza(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Adresa a fost copiată.");
    } catch {
      toast.error("Nu am putut copia. Selectează adresa și copiaz-o de mână.");
    }
  }

  const eroareCamp = (camp: keyof VivaConfig) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleDeAcces = !!(cfg.merchant_id.trim() && cfg.client_id.trim()
    && (cfg.api_key.trim() || cheieSalvata) && (cfg.client_secret.trim() || secretSalvat));
  /* Bifa vine dintr-o DOVADA: verificarea de acum, ori salvarea care a primit token si cheie de la Viva. */
  const legaturaBuna = verificare?.fel === "buna"
    || (!verificare && configurat && initialConfig?.legatura_verificata === true);

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" } : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(configurat ? [{ ton: initialConfig?.sandbox ? "asteptare" : "info", text: initialConfig?.sandbox ? "Mod demo" : "Plăți reale" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="viva"
      titlu="Plăți online"
      descriere="Clienții plătesc pe pagina securizată Viva, iar comanda se confirmă când Viva încasează."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta="Viva la comandă" activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel="Activează Viva" />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Datele contului Viva", facut: dateleDeAcces },
          { text: "Legătura cu Viva verificată", facut: legaturaBuna },
          { text: "Sursa de plată creată de Edinio", facut: !!stare.sursa },
          { text: "Viva activ", facut: stare.gata },
        ]} />
        {configurat && (
          <CardCifre
            titlu="Ultimele 30 de zile"
            cifre={[
              { eticheta: "Plăți pornite", valoare: stare.pornite30 },
              { eticheta: "Plătite", valoare: stare.platite30 },
              { eticheta: "Anulate sau expirate", valoare: stare.anulate30 },
              { eticheta: "În lucru", valoare: stare.deschise30 },
            ]}
            randuri={[
              { eticheta: "Ultima plată pornită", valoare: data(stare.ultimaPlata) },
              {
                eticheta: <>Ultima notificare Viva<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta="Ultima notificare Viva"
                  text="Viva anunță singur fiecare plată, dacă ai pus adresa notificărilor în contul tău Viva (pasul 4). Fără ele, plățile se verifică oricum singure la Viva, la câteva minute." /></>,
                valoare: data(stare.ultimaNotificare),
              },
            ]}
          />
        )}
        <CumFunctioneaza id="viva" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      <Sectiune pas={1} titlu="Mediul de lucru" descriere="Pornește cu un cont demo Viva, apoi treci pe contul real.">
        <AlegereCarduri
          eticheta="Mediul de lucru"
          valoare={cfg.sandbox}
          onChange={(v) => set("sandbox", v)}
          optiuni={[
            { valoare: true, titlu: "Demo", text: "Plățile nu sunt reale. Datele vin din contul demo Viva (demo.vivapayments.com).", avertizare: true },
            { valoare: false, titlu: "Real", text: "Clienții plătesc cu adevărat." },
          ]}
        />
      </Sectiune>

      <Sectiune pas={2} titlu="Datele contului Viva"
        descriere="În contul Viva: Settings, apoi API Access. Contul trebuie să primească plăți în lei (RON).">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Merchant ID" htmlFor="viva-merchant" error={eroareCamp("merchant_id")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Merchant ID"
              text="În contul Viva, la Settings > API Access, secțiunea „Access credentials”. Are forma 1a2b3c4d-…, cu cratime." />}>
            <Input id="viva-merchant" value={cfg.merchant_id} onChange={(e) => set("merchant_id", e.target.value)} placeholder="1a2b3c4d-…" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="API Key" htmlFor="viva-api-key" error={eroareCamp("api_key")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="API Key"
              text="Tot în „Access credentials”, lângă Merchant ID. Cu el se fac rambursările și se creează sursa de plată. Se păstrează criptat și nu se mai afișează după salvare." />}>
            <Input id="viva-api-key" type="password" value={cfg.api_key} onChange={(e) => set("api_key", e.target.value)}
              placeholder={cheieSalvata ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
          <Field label="Client ID (Smart Checkout)" htmlFor="viva-client" error={eroareCamp("client_id")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Client ID"
              text="Pe aceeași pagină, mai jos, la „Smart Checkout Credentials”. Se termină de obicei în .apps.vivapayments.com. Dacă e gol, apasă acolo pe generare." />}>
            <Input id="viva-client" value={cfg.client_id} onChange={(e) => set("client_id", e.target.value)} placeholder="….apps.vivapayments.com" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Client Secret (Smart Checkout)" htmlFor="viva-secret" error={eroareCamp("client_secret")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Client Secret"
              text="Lângă Client ID, la „Smart Checkout Credentials”. Cu el se pornesc plățile. Se păstrează criptat și nu se mai afișează după salvare." />}>
            <Input id="viva-secret" type="password" value={cfg.client_secret} onChange={(e) => set("client_secret", e.target.value)}
              placeholder={secretSalvat ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={verifica} disabled={verificand || !dateleDeAcces}>
            {verificand ? <Loader2 className="animate-spin" /> : <ChevronRight />}
            {verificand ? "Se verifică..." : "Verifică legătura"}
          </Button>
          <span className="text-xs text-muted-foreground">Nu salvează nimic și nu pornește nicio plată.</span>
        </div>
        {verificare?.fel === "buna" && (
          <Callout variant="success" icon={CheckCircle} title="Legătura cu Viva e bună">
            Ambele perechi de chei se potrivesc{cfg.sandbox ? ", pe mediul demo" : ", pe mediul real"}.
            {modificat && " Salvează ca să le păstrezi: la salvare, Edinio creează și sursa de plată în contul tău Viva."}
          </Callout>
        )}
        {verificare && verificare.fel !== "buna" && (
          <Callout variant={verificare.fel === "necunoscut" ? "warning" : "danger"} icon={AlertTriangle}
            title={verificare.fel === "credentiale" ? "Viva nu recunoaște datele"
              : verificare.fel === "forma" ? "Datele nu au forma cerută" : "Nu am putut verifica"}>
            {verificare.mesaj}
            {verificare.fel === "credentiale" && " Verifică și mediul ales la pasul 1: datele demo nu merg pe mediul real, și invers."}
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="La comandă" descriere="Cum apare metoda de plată în formularul de comandă. O poți schimba și din Setări, Metode de plată.">
        <Field label="Titlul afișat" htmlFor="viva-titlu">
          <Input id="viva-titlu" type="text" value={cfg.title} onChange={(e) => set("title", e.target.value)} placeholder={VIVA_TITLU_IMPLICIT} maxLength={40} />
        </Field>
        {stare.sursa ? (
          <Callout variant="info" title={`Sursa de plată ${stare.sursa}, creată de Edinio`}>
            În contul tău Viva apare la Sales, Online Payments, Websites/Apps, cu numele „Edinio {stare.sursa}”. Prin ea, Viva îl
            întoarce pe client în magazin după plată. Nu o șterge și nu-i schimba adresele.
          </Callout>
        ) : configurat ? (
          <Callout variant="warning" icon={AlertTriangle} title="Sursa de plată nu e creată încă">
            Edinio o creează singur la salvare, după ce Viva confirmă datele. Până atunci clienții nu pot plăti prin Viva.
          </Callout>
        ) : null}
      </Sectiune>

      <Sectiune pas={4} titlu="Notificările Viva (recomandat)"
        descriere="Cu ele, comanda se confirmă în câteva secunde. Fără ele, Edinio verifică singur plățile la Viva, la câteva minute.">
        <Field label="Adresa notificărilor" htmlFor="viva-notificari">
          <div className="flex gap-2">
            <Input id="viva-notificari" readOnly value={stare.adresaNotificari} spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copiaza(stare.adresaNotificari)} aria-label="Copiază adresa notificărilor">
              <Copy />
            </Button>
          </div>
        </Field>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>În contul Viva: Settings, API Access, Webhooks, apoi Create Webhook.</li>
          <li>Lipește adresa de mai sus și apasă Verify (abia după ce ai salvat aici datele contului).</li>
          <li>
            Alege tipul evenimentului, bifează Active și salvează. Repetă pentru fiecare:{" "}
            {EVENIMENTE_VIVA.map((e, i) => (
              <span key={e.id}>{i > 0 ? ", " : ""}<strong className="font-medium text-foreground">{e.nume}</strong> ({e.rost})</span>
            ))}.
          </li>
        </ol>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere="Șterge datele Viva din Edinio. Plățile deja încasate rămân neatinse.">
          <ButonDeconectare
            nume="Viva"
            cePierzi="Datele contului Viva se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin Viva. Plățile deja încasate rămân neatinse. Sursa de plată rămâne în contul tău Viva; o poți șterge de acolo. Ca să te întorci, completezi din nou datele contului."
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
