"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, BadgeCheck, Check, Copy, ExternalLink, Globe, LayoutTemplate, Loader2, MailCheck, MousePointerClick,
  RefreshCw, ShieldCheck, ShoppingBag,
} from "lucide-react";
import {
  deconecteazaOptinMonster, salveazaOptinMonster, schimbaAdresaOptinMonster, type CampOptinMonster,
} from "@/lib/actions/optinmonster.actions";
import {
  ABONATI_IMPLICITI, citesteCodul, idValid, paragrafPolitica, type AbonatiOptinMonster,
} from "@/lib/optinmonster/config";
import type { DatePanouOM } from "@/lib/optinmonster/panou";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/field";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { ExplicatieCard } from "@/components/dashboard/ExplicatieCard";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import {
  BaraSalvare, CardCifre, ComutatorPrincipal, CumFunctioneaza, ListaConfigurare, PaginaIntegrare, RandComutator, Sectiune,
  ZonaDeconectare, useFormularIntegrare, type StareAntet,
} from "@/components/dashboard/integrare/PaginaIntegrare";

/**
 * Pagina OptinMonster. Scheletul e cel comun al paginilor de integrari (`PaginaIntegrare`).
 *
 * ⚠ NU SE CERE NICIO CHEIE. Cele doua numere ale contului (Account ID, User ID) sunt publice: stau in codul
 * de instalare, deci in pagina fiecarui vizitator. Omul lipeste codul, iar de aici se citesc numai numerele
 * (`citesteCodul`); din ce a lipit nu se executa nimic.
 *
 * ⚠ ADRESA WEBHOOKULUI vine gata scrisa de server si poarta secretul: se arata numai aici, ca omul s-o poata
 * lipi in OptinMonster. Formularul nu trimite niciodata secretul inapoi.
 *
 * ⚠ FARA DOMENIU PROPRIU, comutatorul principal nu se poate porni: scriptul lor se incarca numai pe domeniul
 * magazinului (vezi `optinMonsterPeGazda`), iar serverul refuza oricum pornirea.
 */

export type FormularOptinMonster = {
  cont: string;
  utilizator: string;
  activ: boolean;
  venituri: boolean;
  abonati: AbonatiOptinMonster;
};

function cand(iso: string | null): string {
  if (!iso) return "încă niciunul";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "încă niciunul";
  return d.toLocaleString("ro-RO", { timeZone: "Europe/Bucharest", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function copiaza(text: string, mesaj: string, dupa?: () => void) {
  void navigator.clipboard?.writeText(text).then(() => {
    toast.success(mesaj);
    dupa?.();
  }).catch(() => toast.error("Nu am putut copia. Selectează textul și copiază-l de mână."));
}

function CampAdresa({ eticheta, adresa, nota }: { eticheta: string; adresa: string; nota?: string }) {
  const [copiat, setCopiat] = useState(false);
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-foreground">{eticheta}</span>
      <div className="flex items-center gap-2">
        <input readOnly aria-label={eticheta} value={adresa} onFocus={(e) => e.target.select()}
          className="min-w-0 flex-1 rounded-lg border border-input bg-muted/30 px-3 py-2 font-mono text-xs text-foreground" />
        <Button type="button" variant="outline" size="sm"
          onClick={() => copiaza(adresa, "Adresa a fost copiată.", () => { setCopiat(true); setTimeout(() => setCopiat(false), 1500); })}>
          {copiat ? <Check /> : <Copy />} {copiat ? "Copiat" : "Copiază"}
        </Button>
      </div>
      {nota && <p className="text-[11px] leading-relaxed text-muted-foreground">{nota}</p>}
    </div>
  );
}

/** Un nume de variabila si ce inseamna, pe un rand. Numele se copiaza la clic. */
function Variabile({ randuri }: { randuri: { nume: string; text: string }[] }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {randuri.map((r) => (
        <li key={r.nume} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-baseline sm:gap-3">
          <button type="button" onClick={() => copiaza(r.nume, `${r.nume} a fost copiat.`)} title="Copiază"
            className="shrink-0 self-start rounded-md border border-border bg-muted/40 px-2 py-0.5 text-left font-mono text-[11px] text-foreground transition-colors hover:bg-muted sm:w-48">
            {r.nume}
          </button>
          <span className="text-xs leading-relaxed text-muted-foreground">{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

const REGULI = [
  { nume: "edinio.pagina", text: "Felul paginii: acasa, produs, catalog, brand, cos, comanda, multumire, cautare, politici sau pagina." },
  { nume: "edinio.cos_gol", text: "da sau nu." },
  { nume: "edinio.cos_produse", text: "Câte bucăți sunt în coș." },
  { nume: "edinio.cos_valoare", text: "Valoarea coșului, în lei întregi." },
  { nume: "edinio.produs", text: "Numele produsului de pe pagină (gol pe celelalte pagini)." },
];

const TEXTE = [
  { nume: "{{edinio_cos_produse}}", text: "Câte bucăți sunt în coș." },
  { nume: "{{edinio_cos_valoare}}", text: "Valoarea coșului, scrisă cu virgulă (de exemplu 249,90). Moneda o scrii tu în text." },
  { nume: "{{edinio_produs}}", text: "Numele produsului de pe pagină." },
  { nume: "{{edinio_produs_pret}}", text: "Prețul produsului de pe pagină." },
];

export function OptinMonsterClient({
  businessId,
  initial,
  adresaWebhook,
  primireConfigurata,
  domeniu,
  date,
  furnizoriNewsletter,
  eroareCitire,
}: {
  businessId: string;
  initial: FormularOptinMonster;
  /**
   * Adresa de lipit in integrarea „Webhook” din OptinMonster. `null` cat timp primirea n-a fost pornita
   * niciodata SI pentru cine doar vede integrarile: adresa tine loc de parola, deci serverul o da numai cui
   * le administreaza (`adresaWebhookOptinMonster`).
   */
  adresaWebhook: string | null;
  /** Primirea a fost pornita macar o data (exista adresa), fie ca omul are voie s-o vada, fie ca nu. */
  primireConfigurata: boolean;
  /** Domeniul propriu al magazinului (fara `www`), sau `null`. */
  domeniu: string | null;
  date: DatePanouOM;
  /** Furnizorii de newsletter conectati care primesc abonatii din formulare. */
  furnizoriNewsletter: string[];
  eroareCitire: boolean;
}) {
  const router = useRouter();
  /* Numai pentru textul de sub comutatorul primirii: adevarul despre adresa il tine serverul. */
  const administreaza = useAreVoie("integrari.administreaza");
  const [saving, setSaving] = useState(false);
  const [rotesc, setRotesc] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [cod, setCod] = useState("");
  const [campGresit, setCampGresit] = useState<CampOptinMonster>(null);

  const conectat = idValid(initial.cont) && idValid(initial.utilizator);
  /* La prima conectare, cu domeniu propriu, campaniile pornesc odata cu salvarea: de asta a venit omul aici. */
  const { cfg: f, setCfg: setF, modificat, marcheazaSalvat, renunta } = useFormularIntegrare<FormularOptinMonster>(
    conectat ? initial : { ...initial, activ: !!domeniu },
  );
  const pune = <K extends keyof FormularOptinMonster>(k: K, v: FormularOptinMonster[K]) => setF((p) => ({ ...p, [k]: v }));
  const puneAbonati = (schimbare: Partial<AbonatiOptinMonster>) => setF((p) => ({ ...p, abonati: { ...p.abonati, ...schimbare } }));

  function laCod(text: string) {
    setCod(text);
    const citit = citesteCodul(text);
    if (citit?.fel === "cont") {
      setF((p) => ({ ...p, cont: citit.cont, utilizator: citit.utilizator }));
      setCampGresit(null);
    }
  }
  const codCitit = cod.trim() ? citesteCodul(cod) : null;

  async function handleSave() {
    const cont = f.cont.trim();
    const utilizator = f.utilizator.trim();
    if (!idValid(cont)) { setCampGresit("cont"); return toast.error("Account ID-ul trebuie să fie un număr. Îl găsești în codul de instalare."); }
    if (!idValid(utilizator)) { setCampGresit("utilizator"); return toast.error("User ID-ul trebuie să fie un număr. Îl găsești în codul de instalare."); }
    setSaving(true);
    try {
      const trimis: FormularOptinMonster = { ...f, cont, utilizator };
      const r = await salveazaOptinMonster(businessId, trimis);
      if ("error" in r) {
        setCampGresit(r.camp ?? null);
        toast.error(r.error, { duration: 10000 });
        return;
      }
      setCampGresit(null);
      toast.success(conectat ? "Setările OptinMonster au fost salvate." : "OptinMonster e conectat.");
      marcheazaSalvat(trimis);
      setCod("");
      router.refresh();
    } catch {
      toast.error("Nu am primit răspuns de la server. Verifică dacă s-a salvat, apoi încearcă din nou.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRotire() {
    if (!window.confirm("Generez o adresă nouă? Cea veche nu mai primește abonați, deci trebuie să o înlocuiești în integrarea Webhook din OptinMonster.")) return;
    setRotesc(true);
    try {
      const r = await schimbaAdresaOptinMonster(businessId);
      if ("error" in r) toast.error(r.error, { duration: 10000 });
      else { toast.success("Adresa nouă e gata. Lipește-o în OptinMonster."); router.refresh(); }
    } catch {
      toast.error("Nu am primit răspuns de la server. Încearcă din nou.");
    } finally {
      setRotesc(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      const r = await deconecteazaOptinMonster(businessId);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success("OptinMonster a fost deconectat.");
      marcheazaSalvat({ cont: "", utilizator: "", activ: !!domeniu, venituri: true, abonati: { ...ABONATI_IMPLICITI } });
      setCod("");
      setCampGresit(null);
      router.refresh();
    } catch {
      toast.error("Nu am primit răspuns de la server. Încearcă din nou.");
    } finally {
      setDisconnecting(false);
    }
  }

  /* Scriptul lor ajunge in magazin numai cu integrarea salvata pornita, pe domeniul propriu. */
  const inMagazin = conectat && initial.activ && !!domeniu;
  /*
   * Primirea abonatilor nu tine de comutatorul campaniilor (vezi `optinMonsterPrimeste`), deci are starea ei
   * in antet: cu un singur „oprit” acolo, pagina ar fi spus ca nu se intampla nimic in timp ce abonatii intra.
   */
  const primireSalvata = conectat && initial.abonati.activ && primireConfigurata;
  const stari: StareAntet[] = !conectat
    ? [{ ton: "neutru", text: "Neconectat" }]
    : [
      !initial.activ
        ? { ton: "neutru", text: "Conectat, campanii oprite" }
        : domeniu
          ? { ton: "bun", text: `Activ pe ${domeniu}` }
          : { ton: "asteptare", text: "Fără domeniu propriu" },
      ...(primireSalvata ? [{ ton: "bun" as const, text: "Primește abonați" }] : []),
    ];
  const legatura = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline";

  return (
    <PaginaIntegrare
      id="optinmonster"
      titlu="Ferestre și formulare de abonare"
      descriere="Arăți în magazin campaniile făcute în contul tău OptinMonster: ferestre, bare, formulare în pagină și roți cu premii."
      stari={stari}
      actiune={
        <ComutatorPrincipal
          eticheta="Campaniile în magazin"
          activ={f.activ}
          onChange={(v) => pune("activ", v)}
          /* Inainte de conectare comutatorul arata ce se va salva, nu ce e in magazin: textul o spune. */
          textPornit={conectat ? "Pornite" : "Pornesc la conectare"}
          textOprit="Oprite"
          disabled={eroareCitire || (!domeniu && !f.activ)}
        />
      }
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Contul OptinMonster legat", facut: conectat },
          { text: "Domeniu propriu conectat", facut: !!domeniu },
          { text: "Campaniile pornite în magazin", facut: inMagazin },
          { text: "Abonații ajung în Mesaje", facut: primireSalvata },
        ]} />
        {conectat && date.abonati && (
          <CardCifre titlu="Abonați primiți" randuri={[
            { eticheta: "În total", valoare: date.abonati.total },
            { eticheta: "Ultimul", valoare: cand(date.abonati.ultimul) },
          ]} />
        )}
        <CumFunctioneaza id="optinmonster" puncte={[
          { Icon: MousePointerClick, text: "Campaniile le faci și le schimbi în OptinMonster. Aici doar legi contul; în magazin apar după regulile fiecărei campanii." },
          { Icon: Globe, text: "Scriptul OptinMonster se încarcă numai pe domeniul propriu al magazinului, nu și pe adresa www.edinio.com." },
          { Icon: ShieldCheck, text: "Apare abia după acordul vizitatorului pentru cookie-urile de marketing, ca pixelii Meta și TikTok." },
          { Icon: MailCheck, text: "Abonații adunați de campanii pot ajunge în Mesaje și, dacă vrei, la furnizorul tău de newsletter." },
        ]} />
        <Panel className="p-4">
          <p className="text-sm font-semibold text-foreground">Pentru politica de confidențialitate</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{paragrafPolitica(f.abonati.activ, f.venituri)}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3"
            onClick={() => copiaza(paragrafPolitica(f.abonati.activ, f.venituri), "Textul a fost copiat.")}>
            <Copy /> Copiază textul
          </Button>
        </Panel>
      </>}
    >
      {eroareCitire && (
        <Callout variant="danger" icon={AlertTriangle} title="Setările OptinMonster nu s-au putut citi">
          Reîmprospătează pagina. Până atunci nu salva nimic, ca să nu se piardă ce era deja configurat.
        </Callout>
      )}
      {!domeniu && (
        <Callout variant="warning" icon={Globe} title="OptinMonster cere domeniul propriu al magazinului">
          Campaniile apar numai pe domeniul tău, nu și pe adresa www.edinio.com.{" "}
          <Link href="/dashboard/settings?sectiune=domeniu" className="font-medium underline underline-offset-2">Conectează un domeniu</Link>,
          apoi pornește campaniile de aici. Contul îl poți lega de pe acum, iar abonații trimiși prin webhook îi primești și fără domeniu.
        </Callout>
      )}

      <Sectiune pas={1} titlu="Contul OptinMonster"
        descriere="Lipește codul de instalare la nivel de cont (Global Embed). Îl găsești în OptinMonster, la orice campanie: Publish, Any Site, Global Embed.">
        <Field label="Codul de instalare" htmlFor="om-cod"
          hint={!cod.trim()
            ? "Din cod se citesc numai cele două numere ale contului. Nu se rulează nimic din ce lipești."
            : codCitit?.fel === "cont"
              ? `Am citit Account ID ${codCitit.cont} și User ID ${codCitit.utilizator}.`
              : undefined}
          error={!cod.trim() || codCitit?.fel === "cont"
            ? undefined
            : codCitit?.fel === "campanie"
              ? "Acesta e codul unei singure campanii (Campaign Embed). Aici e nevoie de codul la nivel de cont: Global Embed."
              : "Nu am găsit numerele contului în textul lipit. Le poți scrie de mână mai jos."}>
          <Textarea id="om-cod" rows={3} value={cod} onChange={(e) => laCod(e.target.value)} spellCheck={false}
            placeholder="<script>(function(d,u,ac){ ... })(document, 12345, 67890);</script>" className="max-h-40 font-mono text-xs" />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Account ID" htmlFor="om-cont" required
            error={campGresit === "cont" ? "Un număr, fără alte semne." : undefined}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce e" eticheta="Account ID"
              text="Numărul contului tău OptinMonster. În codul de instalare e al doilea număr, după User ID. E public: ajunge în pagina fiecărui vizitator." />}>
            <Input id="om-cont" type="text" inputMode="numeric" autoComplete="off" value={f.cont} aria-invalid={campGresit === "cont"}
              onChange={(e) => { pune("cont", e.target.value.trim()); if (campGresit === "cont") setCampGresit(null); }} className="font-mono" />
          </Field>
          <Field label="User ID" htmlFor="om-utilizator" required
            error={campGresit === "utilizator" ? "Un număr, fără alte semne." : undefined}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce e" eticheta="User ID"
              text="Numărul utilizatorului tău OptinMonster. În codul de instalare e primul număr. E public, ca Account ID." />}>
            <Input id="om-utilizator" type="text" inputMode="numeric" autoComplete="off" value={f.utilizator} aria-invalid={campGresit === "utilizator"}
              onChange={(e) => { pune("utilizator", e.target.value.trim()); if (campGresit === "utilizator") setCampGresit(null); }} className="font-mono" />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <a href="https://app.optinmonster.com/" target="_blank" rel="noopener noreferrer" className={legatura}>
            Deschide OptinMonster <ExternalLink className="h-3 w-3" />
          </a>
          <span className="text-xs text-muted-foreground">Edinio nu îți cere nicio parolă și nicio cheie API.</span>
        </div>
      </Sectiune>

      {conectat && (<>
        <Sectiune pas={2} titlu="Domeniul magazinului, în OptinMonster"
          descriere="OptinMonster arată o campanie numai pe site-urile alese la ea.">
          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
            <li>
              În OptinMonster, la Account, Sites, adaugă domeniul{" "}
              {domeniu ? <span className="font-mono text-foreground">{domeniu}</span> : "magazinului tău"}.
            </li>
            <li>La fiecare campanie, în Publish, alege domeniul la Websites și pune campania pe Publish.</li>
            <li>Verifică instalarea cu butonul de mai jos.</li>
          </ol>
          {inMagazin ? (
            <div className="space-y-2">
              <a href={`https://${domeniu}/?om-verify-site=true`} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/50">
                <BadgeCheck className="h-4 w-4" /> Verifică instalarea <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
              </a>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Se deschide magazinul tău. Acceptă cookie-urile de marketing, dacă ți se cer, iar în colțul din stânga jos
                apare pentru câteva clipe insigna verde „Verified”. Verificarea automată din OptinMonster caută codul direct
                în pagină și nu îl găsește, fiindcă la noi se încarcă abia după acordul vizitatorului; de aceea se verifică așa.
              </p>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {domeniu
                ? "Pornește campaniile din comutatorul de sus și salvează; apoi apare aici butonul de verificare."
                : "Butonul de verificare apare după ce conectezi un domeniu și pornești campaniile."}
            </p>
          )}
        </Sectiune>

        <Sectiune pas={3} titlu="Unde apar campaniile" descriere="Ce se întâmplă singur și ce pui tu în pagină.">
          <ul className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
            <li className="flex gap-2.5">
              <MousePointerClick className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
              <span>Ferestrele, barele, casetele din colț și campaniile pe tot ecranul apar singure, după regulile de afișare din OptinMonster.</span>
            </li>
            <li className="flex gap-2.5">
              <LayoutTemplate className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
              <span>
                Campaniile de tip Inline apar acolo unde pui blocul „Campanie OptinMonster”: într-o pagină proprie sau într-un
                „Conținut liber” din <Link href="/dashboard/editor" className="font-medium text-foreground underline underline-offset-2">Editează magazinul</Link>.
                Blocul cere identificatorul campaniei și nu ocupă loc cât timp campania nu se afișează.
              </span>
            </li>
            <li className="flex gap-2.5">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
              <span>Nu apar în editorul magazinului, în contul clientului și nici înainte de acordul pentru cookie-urile de marketing.</span>
            </li>
            {/*
              Masurat in politica de continut a platformei (`form-action`, next.config.ts) si citit in scriptul lor:
              campurile OptinMonster pleaca prin `fetch`, deci trec; un formular strain, trimis de browser la adresa
              lui, e oprit, iar OptinMonster socoteste totusi campania completata. Proba `optinmonster-legat` tine
              avertismentul lipit de politica.
            */}
            <li className="flex gap-2.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
              <span>
                Un formular „Custom HTML” (formularul altui serviciu, lipit în campanie) care trimite datele direct către alt
                site este blocat de platformă, iar abonatul se pierde. Folosește câmpurile OptinMonster, cu o integrare de-a lor
                sau cu webhookul de la pasul 6.
              </span>
            </li>
          </ul>
        </Sectiune>

        <Sectiune pas={4} titlu="Date din magazin pentru campanii"
          descriere="Pentru regulile de afișare și pentru textele campaniilor. Ambele cer planul Pro sau unul mai mare în OptinMonster.">
          <div className="space-y-2">
            <p className="text-xs font-medium text-foreground">Reguli de afișare</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              La Display Rules, alege „JavaScript Variable” și scrie la cheie unul dintre numele de mai jos.
            </p>
            <Variabile randuri={REGULI} />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Valorile se compară ca text. Pentru „coș de cel puțin 200 de lei”, alege „matches the pattern” la{" "}
              <span className="font-mono">edinio.cos_valoare</span> și scrie <span className="font-mono">{"^([2-9]\\d{2}|\\d{4,})$"}</span>.
            </p>
          </div>
          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs font-medium text-foreground">Texte în campanie (Smart Tags)</p>
            <p className="text-xs leading-relaxed text-muted-foreground">Scrie eticheta în textul campaniei, cu acoladele duble.</p>
            <Variabile randuri={TEXTE} />
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            De aici nu pleacă date despre vizitator: doar ce arată magazinul oricui (felul paginii, coșul, produsul privit).
          </p>
        </Sectiune>

        <Sectiune pas={5} titlu="Vânzările aduse de campanii" descriere="Funcția Revenue Attribution din OptinMonster (planul Pro sau unul mai mare).">
          <RandComutator
            titlu="Trimite comenzile la OptinMonster"
            text="După o comandă confirmată, valoarea și numărul ei pleacă la OptinMonster, ca să vezi acolo ce campanie a dus la vânzare. Pleacă numai pentru vizitatorii care au dat acordul de marketing; comenzile de pe marketplace-uri nu pleacă."
            activ={f.venituri}
            onChange={(v) => pune("venituri", v)}
          />
        </Sectiune>

        <Sectiune pas={6} titlu="Abonații, în Edinio" descriere="Prin integrarea Webhook din OptinMonster (planul Pro sau unul mai mare).">
          <RandComutator
            titlu="Primește abonații în Mesaje"
            text="Fiecare om care completează o campanie apare în Mesaje, cu campania, pagina și câmpurile completate. Adresa IP nu se păstrează."
            activ={f.abonati.activ}
            onChange={(v) => puneAbonati({ activ: v })}
          />
          {primireSalvata && f.abonati.activ && !adresaWebhook && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {administreaza
                ? "Adresa webhookului nu s-a putut citi acum. Reîncarcă pagina."
                : "Primirea e pornită. Adresa webhookului ține loc de parolă, așa că o vede numai proprietarul magazinului și cine administrează integrările."}
            </p>
          )}
          {primireSalvata && f.abonati.activ && adresaWebhook && (
            <div className="space-y-3 rounded-lg border border-border p-3">
              <CampAdresa eticheta="Adresa webhookului" adresa={adresaWebhook}
                nota="În OptinMonster, la campanie: Integrations, Add New Integration, Webhook. Lipește adresa la Webhook URL și salvează campania. O faci la fiecare campanie de la care vrei abonații." />
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" size="sm" onClick={handleRotire} disabled={rotesc}>
                  {rotesc ? <Loader2 className="animate-spin" /> : <RefreshCw />} Generează o adresă nouă
                </Button>
                <span className="text-[11px] text-muted-foreground">Dacă adresa a ajuns unde nu trebuia. Cea veche se oprește în cel mult un minut.</span>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Adresa ține loc de parolă: OptinMonster nu are altă autentificare pentru webhook. Nu o publica.
              </p>
            </div>
          )}
          {f.abonati.activ && !primireSalvata && (
            <p className="text-xs leading-relaxed text-muted-foreground">Salvează, iar adresa de lipit în OptinMonster apare aici.</p>
          )}
          <RandComutator
            separat
            titlu="Trimite-i și la newsletter"
            text={furnizoriNewsletter.length > 0
              ? `Abonatul ajunge și la ${furnizoriNewsletter.join(", ")}, ca la blocul de newsletter din pagini. Pornește doar dacă OptinMonster nu îi trimite deja acolo, altfel ajung de două ori.`
              : "Acum nu ai niciun furnizor de newsletter conectat care primește abonați din formulare (Mailchimp, Brevo, Klaviyo sau theMarketer), deci nu are unde să plece."}
            activ={f.abonati.newsletter}
            onChange={(v) => puneAbonati({ newsletter: v })}
            disabled={!f.abonati.activ}
          />
          <RandComutator
            separat
            titlu="Numai cu acordul bifat în campanie"
            text="La newsletter pleacă doar cine a bifat căsuța de acord din formularul campaniei (Privacy Checkbox). Fără căsuță în campanie, nu pleacă nimeni. Oprește doar dacă acordul îl iei altfel."
            activ={f.abonati.cere_acord}
            onChange={(v) => puneAbonati({ cere_acord: v })}
            disabled={!f.abonati.activ || !f.abonati.newsletter}
          />
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
            <ShoppingBag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
            Emailul de bun venit și cuponul le trimite OptinMonster sau furnizorul tău de newsletter, nu Edinio.
          </p>
        </Sectiune>

        <ZonaDeconectare descriere="Scoate OptinMonster din magazin și oprește adresa webhookului. Contul și campaniile tale din OptinMonster rămân neatinse.">
          <ButonDeconectare
            nume="OptinMonster"
            cePierzi="Numerele contului și setările se șterg din Edinio, campaniile dispar din magazin, iar adresa webhookului nu mai primește abonați. Abonații deja primiți rămân în Mesaje. Ca să te întorci, lipești din nou codul de instalare; adresa webhookului va fi alta."
            pending={disconnecting}
            marime="default"
            onConfirma={handleDisconnect}
          />
        </ZonaDeconectare>
      </>)}

      <BaraSalvare
        modificat={conectat ? modificat : undefined}
        saving={saving}
        onSalveaza={handleSave}
        onRenunta={conectat ? () => { renunta(); setCod(""); setCampGresit(null); } : undefined}
        textSalveaza={conectat ? "Salvează" : "Conectează"}
      />
    </PaginaIntegrare>
  );
}
