"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, BadgeCheck, BellRing, CheckCircle, ChevronRight, CreditCard, Loader2, RefreshCw, Undo2 } from "lucide-react";
import {
  AlegereCarduri, BaraSalvare, CardCifre, ComutatorPrincipal, CumFunctioneaza, ListaConfigurare, PaginaIntegrare, RandComutator, Sectiune,
  ZonaDeconectare, type StareAntet,
} from "@/components/dashboard/integrare/PaginaIntegrare";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { ExplicatieCard } from "@/components/dashboard/ExplicatieCard";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { PLACEHOLDER_SECRET_SALVAT, secretulEsteSalvat } from "@/lib/integrari/secrete";
import { deconecteazaIngwebpay, salveazaConfigIngwebpay, verificaLegaturaIngwebpay } from "@/lib/actions/ingwebpay.actions";
import {
  INGWEBPAY_CONFIG_IMPLICITA, INGWEBPAY_TITLU_IMPLICIT, type CampIngwebpay, type IngwebpayConfig, type IngwebpayConfigInput,
} from "@/lib/ingwebpay/config";
import { CUM_SE_INTORC_BANII_ING } from "@/lib/ingwebpay/panou";
import type { RezultatVerificareLegaturaIng } from "@/lib/ingwebpay/salvare";

/**
 * Panoul ING WebPay (plata cu cardul prin ING Bank). Textele sunt pentru COMERCIANT, deci cu diacritice. Acelasi
 * tipar ca PayU, Viva si LibraPay: antet cu starea si comutatorul, pasii numerotati in stanga, in dreapta lista de
 * configurare, cifrele pe 30 de zile si „cum funcționează”. Salvarea e o bara lipita jos.
 *
 * ⚠⚠ PAGINA NU TRIMITE NIMIC LA ING FARA CA OMUL SA O CEARA. Dupa trei parole gresite la rand banca blocheaza
 * utilizatorul (ghidul ei), deci:
 *   - „Verifică legătura” intreaba banca numai cu datele SALVATE, iar cu datele refuzate nu apare deloc;
 *   - o parola scrisa in formular se verifica o singura data, la salvare, si campul se goleste dupa un refuz (a doua
 *     apasare pe „Salvează” n-are voie sa retrimita aceeasi parola gresita);
 *   - cand serverul cere o confirmare (ING n-a primit ultimele incercari), intrebarea e o fereastra a PAGINII, cu
 *     textul serverului: nu `window.confirm`, care se apasa din reflex.
 *
 * ⚠ FARA „TITLUL AFISAT”: eticheta din formularul de comanda se schimba numai din Setari, Metode de plata.
 */

export type StareIngwebpayPanou = {
  gata: boolean;
  /** ING a primit datele de acces salvate (la salvare ori la „Verifică legătura”). */
  legaturaVerificata: boolean;
  /** Clipa la care ING a refuzat datele de acces salvate; `null` = nerefuzate. Cat e scrisa, platile sunt oprite. */
  accesRefuzatLa: string | null;
  /** Ce a raspuns ING atunci, pe scurt. */
  accesRefuzatMesaj: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  platite30: number;
  /** Respinse, neterminate ori nepornite, in 30 de zile. */
  faraBani30: number;
  /** Plati despre care banca mai are ceva de spus (clientul plateste acum, ori banii sunt blocati). */
  inDrum: number;
  /** Dintre ele: pre-autorizate, de incasat din consola ING. */
  deIncasat: number;
};

type Config = IngwebpayConfig & { _completate?: Record<string, boolean> };

/** Ce asteapta un „da” al omului, cu textul venit de la server. */
type DeConfirmat = { ce: "salvare" | "verificare" | "deconectare"; mesaj: string };

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește cu cardul, în lei, pe pagina securizată ING WebPay (securepay.ing.ro)." },
  { Icon: BadgeCheck, text: "Când ING confirmă că banii au fost luați, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: RefreshCw, text: "ING nu trimite notificări. Edinio întreabă banca la întoarcerea clientului, apoi singur (din zece în zece minute în prima oră, mai rar după aceea), până află ce s-a întâmplat cu fiecare plată." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: `Banii se întorc clientului ${CUM_SE_INTORC_BANII_ING}. Din Edinio nu se pot rambursa; Edinio află singur că s-au întors.` },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export default function IngwebpayConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StareIngwebpayPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara parola: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Config>(() => ({ ...INGWEBPAY_CONFIG_IMPLICITA, ...initialConfig, password: "" }), [initialConfig]);
  const [cfg, setCfg] = useState<Config>(baza);
  const [eroare, setEroare] = useState<{ camp?: CampIngwebpay; mesaj: string } | null>(null);
  const [verificare, setVerificare] = useState<RezultatVerificareLegaturaIng | null>(null);
  const [deConfirmat, setDeConfirmat] = useState<DeConfirmat | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [verificand, startVerificare] = useTransition();
  const parolaSalvata = secretulEsteSalvat(initialConfig, "password");
  const configurat = !!initialConfig && !!initialConfig.username && parolaSalvata;
  const refuzate = !!stare.accesRefuzatLa;

  /* Ce pleaca la server: numai cele sase campuri ale formularului. */
  const deTrimis = (c: Config): IngwebpayConfigInput => ({
    enabled: c.enabled, sandbox: c.sandbox, username: c.username.trim(), password: c.password,
    numar_comanda: c.numar_comanda, trimite_email: c.trimite_email,
  });
  const modificat = JSON.stringify(deTrimis(cfg)) !== JSON.stringify(deTrimis(baza));
  /* Utilizatorul ori mediul din formular sunt altele decat cele salvate: parola salvata e a altui cont. */
  const contSchimbat = configurat && (cfg.username.trim() !== baza.username || cfg.sandbox !== baza.sandbox);
  const dateDeAccesModificate = contSchimbat || !!cfg.password;

  function set<K extends keyof Config>(k: K, v: Config[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (k === "username" || k === "password" || k === "sandbox") setVerificare(null);
    if (eroare?.camp === k || !eroare?.camp) setEroare(null);
  }

  function renunta() {
    setCfg(baza);
    setEroare(null);
    setVerificare(null);
  }

  function salveaza(confirmat = false) {
    setEroare(null);
    if (!cfg.username.trim()) {
      setEroare({ camp: "username", mesaj: "Scrie utilizatorul API primit de la ING." });
      return;
    }
    if (!cfg.password && !parolaSalvata) {
      setEroare({ camp: "password", mesaj: "Scrie parola utilizatorului API." });
      return;
    }
    if (!cfg.password && contSchimbat) {
      setEroare({ camp: "password", mesaj: "Ai schimbat utilizatorul API ori mediul: scrie și parola lui. Parola salvată e a celuilalt cont și nu o trimitem pentru acesta." });
      return;
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigIngwebpay>>;
      try {
        r = await salveazaConfigIngwebpay(businessId, deTrimis(cfg), confirmat);
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea ING WebPay și nici ce a răspuns banca. "
          + "Reîmprospătează pagina ca să vezi cum a rămas, înainte să salvezi din nou.",
          { duration: 14000 },
        );
        return;
      }
      if (r.success) {
        if (r.avertisment) toast.warning(r.avertisment, { duration: 14000 });
        else if (r.verificata) toast.success(cfg.enabled ? "Salvat. ING WebPay a primit datele de acces, iar plata e activă." : "Salvat. ING WebPay a primit datele de acces.");
        else toast.success("Configurarea ING WebPay a fost salvată.");
        setCfg((c) => ({ ...c, password: "" }));
        router.refresh();
        return;
      }
      if (r.fel === "confirmare") {
        setDeConfirmat({ ce: "salvare", mesaj: r.error });
        return;
      }
      setEroare({ camp: r.fel === "gresit" ? r.camp : r.fel === "refuzate" ? "password" : undefined, mesaj: r.error });
      toast.error(r.error, { duration: 14000 });
      if (r.fel === "refuzate") {
        /* ⚠ Parola refuzata se sterge din camp: o a doua apasare pe „Salvează” n-are voie sa o retrimita. */
        setCfg((c) => ({ ...c, password: "" }));
        router.refresh();
      }
    });
  }

  function verifica(confirmat = false) {
    setVerificare(null);
    startVerificare(async () => {
      let r: RezultatVerificareLegaturaIng;
      try {
        r = await verificaLegaturaIngwebpay(businessId, confirmat);
      } catch {
        setVerificare({ fel: "necunoscut", mesaj: "Nu am primit răspuns de la server, deci nu știm ce a răspuns ING WebPay. Reîmprospătează pagina înainte să încerci din nou." });
        return;
      }
      if (r.fel === "confirmare") {
        setDeConfirmat({ ce: "verificare", mesaj: r.mesaj });
        return;
      }
      setVerificare(r);
      if (r.fel === "buna" || r.fel === "credentiale") {
        /*
         * ⚠ Rezultatul se spune si printr-un toast. Pagina se reincarca, iar cand starea salvata se schimba (legatura
         * neverificata devine verificata, ori datele ajung refuzate) cardul se monteaza din nou (cheia din pagina) si
         * caseta cu rezultatul dispare odata cu starea lui: omul apasa butonul si n-ar vedea niciun raspuns (gasit la
         * proba in browser, 06.12.2026).
         */
        if (r.fel === "buna") toast.success("ING WebPay a primit datele de acces salvate.");
        else toast.error("ING WebPay a refuzat datele de acces salvate. Plățile prin ING WebPay sunt oprite până le scrii din nou.", { duration: 14000 });
        router.refresh();
      }
    });
  }

  function deconecteaza(confirmat = false) {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaIngwebpay>>;
      try {
        r = await deconecteazaIngwebpay(businessId, confirmat);
      } catch {
        toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă ING WebPay mai apare conectat.", { duration: 12000 });
        router.refresh();
        return;
      }
      if (r.success) {
        toast.success("ING WebPay a fost deconectat.");
        setCfg({ ...INGWEBPAY_CONFIG_IMPLICITA });
        setVerificare(null);
        router.refresh();
        return;
      }
      if (r.fel === "confirmare") {
        setDeConfirmat({ ce: "deconectare", mesaj: r.error });
        return;
      }
      toast.error(r.error);
    });
  }

  /** Omul a citit intrebarea si a spus „da”: aceeasi cerere pleaca din nou, de data asta confirmata. */
  function confirma() {
    const ce = deConfirmat?.ce;
    setDeConfirmat(null);
    if (ce === "salvare") salveaza(true);
    else if (ce === "verificare") verifica(true);
    else if (ce === "deconectare") deconecteaza(true);
  }

  const eroareCamp = (camp: CampIngwebpay) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleDeAcces = !!(cfg.username.trim() && (cfg.password || parolaSalvata));
  /* Bifa vine dintr-o DOVADA: ING a primit datele salvate (la salvare ori la verificarea de acum). */
  const legaturaBuna = !refuzate && (verificare?.fel === "buna" || (!verificare && configurat && stare.legaturaVerificata));

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" }
      : refuzate ? { ton: "rau", text: "Oprită: date de acces refuzate" }
        : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(configurat ? [{ ton: initialConfig?.sandbox ? "asteptare" : "info", text: initialConfig?.sandbox ? "Mod test" : "Plăți reale" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="ingwebpay"
      titlu="Plăți online"
      descriere="Clienții plătesc cu cardul pe pagina securizată ING WebPay (ING Bank), iar comanda se confirmă când banca spune că banii au fost luați."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta="ING WebPay la comandă" activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel="Activează ING WebPay" />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Utilizatorul API și parola", facut: dateleDeAcces },
          { text: "Datele de acces primite de ING", facut: legaturaBuna },
          { text: "ING WebPay activ", facut: stare.gata },
        ]} />
        {configurat && (
          <CardCifre
            titlu="Ultimele 30 de zile"
            cifre={[
              { eticheta: "Plăți pornite", valoare: stare.pornite30 },
              { eticheta: "Plătite", valoare: stare.platite30 },
              { eticheta: "Fără bani luați", valoare: stare.faraBani30 },
              { eticheta: "În drum", valoare: stare.inDrum },
            ]}
            randuri={[
              { eticheta: "Ultima plată pornită", valoare: data(stare.ultimaPlata) },
              {
                eticheta: <>De încasat din consola ING<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta="De încasat din consola ING"
                  text="Plăți pe care banca le raportează ca pre-autorizate: banii sunt doar blocați pe cardul clientului. Le încasezi din consola ING WebPay, cu „Complete”, în cel mult 14 zile de la plată (7 la cardurile Maestro); neîncasați, banii se deblochează. Edinio pornește plățile într-un singur pas, cu încasare pe loc, deci în mod obișnuit aici e zero." /></>,
                valoare: stare.deIncasat,
              },
            ]}
          />
        )}
        <CumFunctioneaza id="ingwebpay" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      {refuzate && (
        <Callout variant="danger" icon={AlertTriangle} title="Plățile prin ING WebPay sunt oprite: scrie din nou datele de acces">
          ING WebPay a refuzat utilizatorul API și parola salvate ({data(stare.accesRefuzatLa)}).
          {stare.accesRefuzatMesaj ? ` Răspunsul primit: ${stare.accesRefuzatMesaj}` : ""}{" "}
          Ca să nu trimitem din nou o parolă greșită (după trei refuzuri la rând ING blochează utilizatorul, iar deblocarea
          o cere la telefon reprezentantul firmei), metoda nu mai apare la comandă, iar plățile începute nu mai sunt
          verificate. Scrie utilizatorul API și parola corecte la pasul 2 și salvează: totul repornește imediat ce ING le
          primește. Dacă ai schimbat de curând parola în consola ING, scrie-o pe cea nouă.
        </Callout>
      )}
      {configurat && !refuzate && !stare.legaturaVerificata && !verificare && (
        <Callout variant="warning" icon={AlertTriangle} title="Datele de acces nu au fost încă primite de ING">
          Când le-ai salvat, ING WebPay nu a răspuns, deci nu știm dacă sunt bune. Prima plată le va încerca: dacă banca le
          refuză, oprim plățile și te anunțăm. Le poți verifica acum cu „Verifică legătura”, de la pasul 2.
        </Callout>
      )}

      <Sectiune pas={1} titlu="Mediul de lucru" descriere="Pornește pe mediul de test al băncii, apoi treci pe cel real, cu utilizatorul primit pentru el.">
        <AlegereCarduri
          eticheta="Mediul de lucru"
          valoare={cfg.sandbox}
          onChange={(v) => set("sandbox", v)}
          optiuni={[
            { valoare: true, titlu: "Test", text: "Plățile nu sunt reale. Se folosesc utilizatorul API și parola primite de la ING pentru mediul de test.", avertizare: true },
            { valoare: false, titlu: "Real", text: "Clienții plătesc cu adevărat. Se folosesc utilizatorul API și parola de producție, primite după ce banca ți-a aprobat magazinul." },
          ]}
        />
        {contSchimbat && cfg.sandbox !== baza.sandbox && (
          <p className="text-sm text-muted-foreground">
            Ai schimbat mediul: ING dă alt utilizator API și altă parolă pentru fiecare mediu. Scrie-le pe amândouă la pasul 2.
          </p>
        )}
      </Sectiune>

      <Sectiune pas={2} titlu="Utilizatorul API"
        descriere="Îl primești de la ING Bank odată cu serviciul ING WebPay: parola vine pe e-mail, iar codul de utilizator îl află reprezentantul firmei, la telefon.">
        <Callout variant="warning" icon={AlertTriangle} title="Scrie-le cu grijă: după trei parole greșite la rând, ING blochează utilizatorul">
          Deblocarea o cere la telefon reprezentantul firmei. De aceea Edinio trimite datele la ING o singură dată, când
          salvezi o parolă scrisă aici; dacă banca le refuză, nu salvează nimic și nu mai încearcă singur. Ghidul băncii
          cere schimbarea periodică a parolei: când o schimbi în consola ING, scrie-o imediat și aici, altfel la primul
          refuz oprim plățile prin ING WebPay și te anunțăm. Scrie aici o parolă nouă numai după ce ai schimbat-o la ING.
        </Callout>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Utilizator API" htmlFor="ingwebpay-utilizator" error={eroareCamp("username")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Utilizator API"
              text="Codul utilizatorului API (cel tehnic, pentru lei), nu al utilizatorilor de Administrare ori de Raportare cu care intri în consola ING. Literele mari și mici contează: copiază-l exact cum l-ai primit de la bancă." />}>
            {/* Fara `maxLength`, la amandoua campurile: un text lipit prea lung ar fi taiat pe tacute si trimis asa la ING
                (o incercare din cele trei). Lungimea o judeca serverul si o spune in cuvinte, fara sa trimita nimic. */}
            <Input id="ingwebpay-utilizator" value={cfg.username} onChange={(e) => set("username", e.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="off" />
          </Field>
          <Field label="Parola utilizatorului API" htmlFor="ingwebpay-parola" error={eroareCamp("password")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Parola utilizatorului API"
              text="Parola de acum a utilizatorului API (cea aleasă la activarea lui, nu parola inițială din e-mail, dacă ai schimbat-o). Se păstrează criptată și nu se mai afișează după salvare. Lasă câmpul gol ca să o păstrezi pe cea salvată: atunci nu trimitem nimic la ING." />}>
            <Input id="ingwebpay-parola" type="password" value={cfg.password} onChange={(e) => set("password", e.target.value)}
              placeholder={parolaSalvata ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>

        {configurat && !refuzate && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => verifica()} disabled={verificand || saving || dateDeAccesModificate}>
              {verificand ? <Loader2 className="animate-spin" /> : <ChevronRight />}
              {verificand ? "Se verifică..." : "Verifică legătura"}
            </Button>
            <span className="text-xs text-muted-foreground">
              {dateDeAccesModificate
                ? "Verifică datele salvate. Pe cele scrise acum le verificăm când salvezi."
                : "Întreabă ING o singură dată, cu datele salvate. Nu pornește nicio plată."}
            </span>
          </div>
        )}
        {verificare?.fel === "buna" && (
          <Callout variant="success" icon={CheckCircle} title="ING WebPay a primit datele de acces">
            Utilizatorul API și parola salvate sunt bune{initialConfig?.sandbox ? ", pe mediul de test" : ", pe mediul real"}.
          </Callout>
        )}
        {verificare && verificare.fel !== "buna" && verificare.fel !== "confirmare" && (
          <Callout variant={verificare.fel === "necunoscut" ? "warning" : "danger"} icon={AlertTriangle}
            title={verificare.fel === "credentiale" ? "ING WebPay a refuzat datele de acces salvate"
              : verificare.fel === "oprita" ? "Datele de acces salvate sunt refuzate"
                : "Nu am putut verifica"}>
            {verificare.mesaj}
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="Cum e configurat contul la ING" descriere="Două setări care trebuie să fie la fel aici și la bancă.">
        <AlegereCarduri
          eticheta="Numărul comenzii pe pagina de plată"
          valoare={cfg.numar_comanda}
          onChange={(v) => set("numar_comanda", v)}
          optiuni={[
            { valoare: "ing", titlu: "Îl dă ING (obișnuit)", text: "Așa e configurat un cont din oficiu. Lasă așa dacă nu ai cerut băncii altceva." },
            { valoare: "magazin", titlu: "Îl dă magazinul", text: "Numai dacă ai cerut băncii să schimbe setarea. Altfel ING respinge fiecare plată.", avertizare: true },
          ]}
        />
        <RandComutator
          separat
          titlu="ING îi trimite clientului confirmarea plății pe e-mail"
          text="Trimitem băncii adresa de e-mail din comandă, iar ING îi scrie clientului când plata e făcută. Pornește numai dacă banca ți-a activat confirmarea pe e-mail: tu răspunzi de acordul clientului pentru folosirea adresei."
          activ={cfg.trimite_email}
          onChange={(v) => set("trimite_email", v)}
          ariaLabel="ING trimite clientului confirmarea plății pe e-mail"
        />
      </Sectiune>

      <Sectiune pas={4} titlu="Banii și comenzile" descriere="Ce face Edinio singur și ce rămâne de făcut în consola ING.">
        <Callout variant="info" title="ING nu ne anunță când o plată se încheie">
          Edinio întreabă banca despre fiecare plată: când clientul se întoarce în magazin și apoi singur, din zece în zece
          minute în prima oră și mai rar după aceea. Dacă un client plătește și închide pagina, comanda devine plătită de
          regulă în cel mult zece minute. Din pagina comenzii poți întreba pe loc, cu „Verifică la ING”.
        </Callout>
        <p className="text-sm text-muted-foreground">
          Banii se întorc clientului {CUM_SE_INTORC_BANII_ING}; Edinio află singur și trece comanda la „Rambursată” când
          s-au întors toți. La comandă, metoda apare ca „{INGWEBPAY_TITLU_IMPLICIT}”. Numele și ordinea metodelor se schimbă din{" "}
          <Link href="/dashboard/settings?sectiune=plati" className="font-medium text-foreground underline underline-offset-2">Setări, Metode de plată</Link>.
        </p>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere="Șterge datele ING WebPay din Edinio. Plățile deja încasate rămân neatinse.">
          <ButonDeconectare
            nume="ING WebPay"
            cePierzi="Utilizatorul API și parola se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin ING WebPay. ING nu trimite notificări: fără datele de acces, Edinio nu mai află nici ce s-a întâmplat cu plățile începute, nici dacă întorci bani din consola ING. Plățile deja încasate rămân neatinse. Ca să te întorci, scrii din nou utilizatorul API și parola."
            pending={disconnecting}
            marime="default"
            onConfirma={() => deconecteaza()}
          />
        </ZonaDeconectare>
      )}

      <BaraSalvare modificat={modificat} saving={saving} onSalveaza={() => salveaza()} onRenunta={renunta} />

      {/* Intrebarea serverului, in pagina: omul citeste cate incercari n-a primit ING (ori cate plati sunt in drum) inainte sa spuna „da”. */}
      <Dialog open={!!deConfirmat} onOpenChange={(deschis) => { if (!deschis) setDeConfirmat(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {deConfirmat?.ce === "deconectare" ? "Ai plăți ING WebPay în drum" : "ING WebPay nu a primit ultimele încercări"}
            </DialogTitle>
            <DialogDescription>{deConfirmat?.mesaj}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
            <Button type="button" variant="destructive" onClick={confirma}>
              {deConfirmat?.ce === "deconectare" ? "Deconectează oricum" : "Trimite încă o încercare"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PaginaIntegrare>
  );
}
