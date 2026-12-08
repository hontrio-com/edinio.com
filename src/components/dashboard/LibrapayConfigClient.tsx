"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, BadgeCheck, BellRing, Copy, CreditCard, Landmark, Undo2 } from "lucide-react";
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
import { deconecteazaLibrapay, salveazaConfigLibrapay } from "@/lib/actions/librapay.actions";
import { LIBRAPAY_CONFIG_IMPLICITA, LIBRAPAY_TITLU_IMPLICIT, type CampLibrapay, type LibrapayConfig } from "@/lib/librapay/config";

/**
 * Panoul LibraPay (plata cu cardul prin Libra Internet Bank). Textele sunt pentru COMERCIANT, deci cu diacritice.
 * Acelasi tipar ca PayU si Viva: antet cu starea si comutatorul, pasii numerotati in stanga, in dreapta lista de
 * configurare, cifrele pe 30 de zile si „cum funcționează”. Salvarea e o bara lipita jos.
 *
 * ⚠ FARA „VERIFICA LEGATURA”: LibraPay nu are niciun apel de proba. Datele se verifica abia la prima plata, pe pagina
 * LibraPay, deci pagina o spune deschis si cere o plata de proba.
 *
 * ⚠ FARA „TITLUL AFISAT”: eticheta din formularul de comanda se schimba numai din Setari, Metode de plata (campul
 * `title` al celorlalti procesatori se salveaza si nu il citeste nimeni).
 */

export type StareLibrapayPanou = {
  gata: boolean;
  /** Adresa de notificare (IPN) pe care comerciantul o trece la LibraPay. */
  adresaNotificari: string;
  /** Adresa la care LibraPay intoarce clientul dupa plata (pleaca singura cu fiecare plata). */
  adresaIntoarcere: string;
  /** ID Merchant nu e „0000000” + Terminal, cum spune manualul. */
  identificatoriNeobisnuiti: boolean;
  ultimaNotificare: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  aprobate30: number;
  refuzate30: number;
  neterminate30: number;
};

type Config = LibrapayConfig & { _completate?: Record<string, boolean> };

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește cu cardul (Visa ori Mastercard), în lei, pe pagina securizată LibraPay." },
  { Icon: BadgeCheck, text: "Când LibraPay aprobă plata, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: Landmark, text: "Aprobarea doar blochează banii pe card. Îi încasezi din Internet Banking, la LibraPay (ori pornești acolo încasarea automată); neîncasați, se deblochează singuri după 30 de zile." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: "Banii se întorc clientului tot din Internet Banking, la LibraPay. Din Edinio nu se pot rambursa." },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export default function LibrapayConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StareLibrapayPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara cheie: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Config>(() => ({ ...LIBRAPAY_CONFIG_IMPLICITA, ...initialConfig, merchant_key: "" }), [initialConfig]);
  const [cfg, setCfg] = useState<Config>(baza);
  const [eroare, setEroare] = useState<{ camp?: CampLibrapay; mesaj: string } | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const cheieSalvata = secretulEsteSalvat(initialConfig, "merchant_key");
  const configurat = !!initialConfig && !!initialConfig.merchant_id && cheieSalvata;

  const comparabil = (c: Config) => {
    const { _completate: _, ...rest } = c;
    void _;
    return JSON.stringify(rest);
  };
  const modificat = comparabil(cfg) !== comparabil(baza);

  function set<K extends keyof Config>(k: K, v: Config[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (eroare?.camp === k || !eroare?.camp) setEroare(null);
  }

  function renunta() {
    setCfg(baza);
    setEroare(null);
  }

  function salveaza() {
    setEroare(null);
    if (cfg.enabled && !cfg.merchant_key.trim() && !cheieSalvata) {
      setEroare({ camp: "merchant_key", mesaj: "Ca să pornești LibraPay lipsește Merchant Key." });
      return;
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigLibrapay>>;
      try {
        const { _completate: _, ...deTrimis } = cfg;
        void _;
        r = await salveazaConfigLibrapay(businessId, deTrimis);
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea LibraPay. "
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
      if (r.avertisment) toast.warning(r.avertisment, { duration: 14000 });
      else toast.success(cfg.enabled ? "Salvat. Plata prin LibraPay e activă." : "Configurarea LibraPay a fost salvată.");
      setCfg((c) => ({ ...c, merchant_key: "" }));
      router.refresh();
    });
  }

  function deconecteaza() {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaLibrapay>>;
      try {
        r = await deconecteazaLibrapay(businessId);
      } catch {
        toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă LibraPay mai apare conectat.", { duration: 12000 });
        router.refresh();
        return;
      }
      if (!r.success) { toast.error(r.error ?? "Eroare la ștergere"); return; }
      toast.success("LibraPay a fost deconectat.");
      setCfg({ ...LIBRAPAY_CONFIG_IMPLICITA });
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

  const eroareCamp = (camp: CampLibrapay) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleComerciantului = !!(cfg.merchant_name.trim() && cfg.merchant_url.trim() && cfg.merchant_email.trim() && cfg.merchant_id.trim());
  const areCheie = !!cfg.merchant_key.trim() || cheieSalvata;

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" } : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(configurat ? [{ ton: initialConfig?.sandbox ? "asteptare" : "info", text: initialConfig?.sandbox ? "Mod test" : "Plăți reale" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="librapay"
      titlu="Plăți online"
      descriere="Clienții plătesc cu cardul pe pagina securizată LibraPay (Libra Internet Bank), iar comanda se confirmă când LibraPay aprobă plata."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta="LibraPay la comandă" activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel="Activează LibraPay" />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Datele comerciantului", facut: dateleComerciantului },
          { text: "Merchant Key", facut: areCheie },
          { text: "Notificările LibraPay ajung la Edinio", facut: !!stare.ultimaNotificare },
          { text: "LibraPay activ", facut: stare.gata },
        ]} />
        {configurat && (
          <CardCifre
            titlu="Ultimele 30 de zile"
            cifre={[
              { eticheta: "Plăți pornite", valoare: stare.pornite30 },
              { eticheta: "Aprobate", valoare: stare.aprobate30 },
              { eticheta: "Refuzate", valoare: stare.refuzate30 },
              { eticheta: "Neterminate", valoare: stare.neterminate30 },
            ]}
            randuri={[
              { eticheta: "Ultima plată pornită", valoare: data(stare.ultimaPlata) },
              {
                eticheta: <>Ultima notificare LibraPay<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta="Ultima notificare LibraPay"
                  text="LibraPay ne trimite starea fiecărei plăți la adresa de notificare de la pasul 3, semnată cu Merchant Key. Dacă aici scrie „niciodată” după ce ai avut plăți, adresa nu e trecută la LibraPay: plata unui client care închide pagina înainte să se întoarcă în magazin nu ajunge la comandă." /></>,
                valoare: data(stare.ultimaNotificare),
              },
            ]}
          />
        )}
        <CumFunctioneaza id="librapay" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      <Sectiune pas={1} titlu="Mediul de lucru" descriere="Pornește pe mediul de test dacă Libra ți l-a deschis, apoi treci pe cel real.">
        <AlegereCarduri
          eticheta="Mediul de lucru"
          valoare={cfg.sandbox}
          onChange={(v) => set("sandbox", v)}
          optiuni={[
            { valoare: true, titlu: "Test", text: "Plățile nu sunt reale. Mediul de test LibraPay se deschide doar de pe adresele IP pe care le-ai dat echipei LibraPay.", avertizare: true },
            { valoare: false, titlu: "Real", text: "Clienții plătesc cu adevărat." },
          ]}
        />
      </Sectiune>

      <Sectiune pas={2} titlu="Datele comerciantului"
        descriere="Le primești de la Libra Internet Bank, într-un PDF, odată cu contul LibraPay. Scrie-le exact cum sunt acolo.">
        <Callout variant="info" title="Copiază-le literă cu literă">
          Numele, adresa site-ului și e-mailul intră în semnătura fiecărei plăți. O literă, un spațiu ori un „www.” în plus
          înseamnă o eroare pe pagina LibraPay, la client. LibraPay nu are o verificare a datelor, deci le afli corecte abia
          la prima plată: fă una de probă după ce salvezi.
        </Callout>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nume merchant" htmlFor="librapay-nume" error={eroareCamp("merchant_name")}>
            <Input id="librapay-nume" value={cfg.merchant_name} onChange={(e) => set("merchant_name", e.target.value)} maxLength={120} spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="URL merchant" htmlFor="librapay-url" error={eroareCamp("merchant_url")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="URL merchant"
              text="Adresa site-ului, exact cum apare în datele primite de la Libra (cu sau fără „www.”, cu sau fără „https://”, cum e acolo). Nu adresa magazinului din Edinio, dacă banca a scris alta." />}>
            <Input id="librapay-url" value={cfg.merchant_url} onChange={(e) => set("merchant_url", e.target.value)} maxLength={120} spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Merchant Email" htmlFor="librapay-email" error={eroareCamp("merchant_email")}>
            <Input id="librapay-email" type="email" value={cfg.merchant_email} onChange={(e) => set("merchant_email", e.target.value)} maxLength={120} spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="ID Merchant" htmlFor="librapay-id" error={eroareCamp("merchant_id")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="ID Merchant"
              text="15 cifre: de obicei 0000000 urmat de cele 8 cifre ale terminalului. Dacă ai primit doar terminalul (8 cifre), scrie-l aici și completăm noi restul." />}>
            <Input id="librapay-id" inputMode="numeric" value={cfg.merchant_id} onChange={(e) => set("merchant_id", e.target.value)} placeholder="000000012345678" maxLength={20} spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Terminal, doar dacă diferă" htmlFor="librapay-terminal" error={eroareCamp("terminal")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Când îl completez" eticheta="Terminal"
              text="Aproape mereu terminalul e chiar ultimele 8 cifre din ID Merchant, și atunci lași câmpul gol. Completează-l doar dacă în datele de la Libra apare alt număr la Terminal." />}>
            <Input id="librapay-terminal" inputMode="numeric" value={cfg.terminal} onChange={(e) => set("terminal", e.target.value)} placeholder="gol = ultimele 8 cifre din ID Merchant" maxLength={12} spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Merchant Key" htmlFor="librapay-cheie" error={eroareCamp("merchant_key")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Merchant Key"
              text="Cheia de semnare primită de la Libra: de obicei 32 de cifre și litere de la A la F. Cu ea semnăm fiecare plată și verificăm că răspunsul vine chiar de la LibraPay. Se păstrează criptată și nu se mai afișează după salvare." />}>
            <Input id="librapay-cheie" type="password" value={cfg.merchant_key} onChange={(e) => set("merchant_key", e.target.value)}
              placeholder={cheieSalvata ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>
        {stare.identificatoriNeobisnuiti && !modificat && (
          <Callout variant="warning" icon={AlertTriangle} title="ID Merchant și Terminalul nu se potrivesc după regula obișnuită">
            De obicei ID Merchant e 0000000 urmat de terminal. La tine diferă: dacă așa sunt în datele de la Libra, e în ordine;
            altfel îndreaptă-le, fiindcă o plată semnată cu date greșite e respinsă pe pagina LibraPay.
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="Adresa de notificare (necesară)"
        descriere="Pe ea LibraPay ne anunță fiecare plată. Fără ea, plata unui client care închide pagina înainte să se întoarcă în magazin nu ajunge la comandă.">
        <Field label="Adresa de notificare (IPN)" htmlFor="librapay-notificari">
          <div className="flex gap-2">
            <Input id="librapay-notificari" readOnly value={stare.adresaNotificari} spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copiaza(stare.adresaNotificari)} aria-label="Copiază adresa de notificare">
              <Copy />
            </Button>
          </div>
        </Field>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Intră în Internet Banking, la LibraPay, apoi la Configurări.</li>
          <li>Lipește adresa de mai sus în câmpul IPN și salvează. Dacă nu găsești câmpul, cere echipei LibraPay să o treacă ei pentru terminalul tău.</li>
          <li>După prima plată, în caseta „Ultimele 30 de zile” apare „Ultima notificare LibraPay”. Dacă rămâne „niciodată”, adresa nu e trecută.</li>
        </ol>
        <Callout variant="info" title="Un terminal, un singur site">
          LibraPay trimite notificările unui terminal la o singură adresă. Dacă același terminal e folosit și de alt site,
          notificările lui ar veni aici și s-ar pierde pentru el: cere băncii un terminal separat pentru magazinul din Edinio.
        </Callout>
        <Field label="Adresa de întoarcere a clientului" htmlFor="librapay-intoarcere"
          hint="Aici îl aduce LibraPay pe client după plată. Pleacă singură cu fiecare plată; e aici doar în caz că banca ți-o cere.">
          <div className="flex gap-2">
            <Input id="librapay-intoarcere" readOnly value={stare.adresaIntoarcere} spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copiaza(stare.adresaIntoarcere)} aria-label="Copiază adresa de întoarcere">
              <Copy />
            </Button>
          </div>
        </Field>
      </Sectiune>

      <Sectiune pas={4} titlu="Încasarea banilor" descriere="LibraPay aprobă plata, dar banii ajung la tine abia după ce o încasezi.">
        <Callout variant="warning" icon={AlertTriangle} title="O plată aprobată nu e încă încasată">
          Aprobarea blochează suma pe cardul clientului (pre-autorizare). O încasezi din Internet Banking, la LibraPay
          („Tranzacții spre aprobare”, apoi „Încasează”), ori pornești la Configurări încasarea automată a comenzilor sub
          o sumă aleasă de tine. O plată neîncasată se deblochează singură după 30 de zile, iar Edinio nu are cum să vadă
          asta: comanda rămâne „plătită”.
        </Callout>
        <p className="text-sm text-muted-foreground">
          La comandă, metoda apare ca „{LIBRAPAY_TITLU_IMPLICIT}”. Numele și ordinea metodelor se schimbă din{" "}
          <Link href="/dashboard/settings?sectiune=plati" className="font-medium text-foreground underline underline-offset-2">Setări, Metode de plată</Link>.
        </p>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere="Șterge datele LibraPay din Edinio. Plățile deja aprobate rămân neatinse.">
          <ButonDeconectare
            nume="LibraPay"
            cePierzi="Datele comerciantului și cheia se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin LibraPay, iar răspunsurile LibraPay pentru plățile vechi nu se mai pot verifica. Plățile deja aprobate rămân neatinse (le încasezi mai departe din Internet Banking). Ca să te întorci, completezi din nou datele."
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
