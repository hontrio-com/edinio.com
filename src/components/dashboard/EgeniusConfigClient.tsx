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
import { deconecteazaEgenius, salveazaConfigEgenius, verificaLegaturaEgenius } from "@/lib/actions/egenius.actions";
import {
  EGENIUS_CONFIG_IMPLICITA, EGENIUS_TITLU_IMPLICIT, ETICHETA_OPERATIE_EGENIUS, mediulEgenius,
  type CampEgenius, type EgeniusConfig, type EgeniusConfigInput, type OperatieEgenius,
} from "@/lib/egenius/config";
import {
  BUTON_VERIFICA_EGENIUS, BUTON_VERIFICA_LEGATURA_EGENIUS, CUM_SE_INCASEAZA_EGENIUS, CUM_SE_INTORC_BANII_EGENIUS,
  ETICHETA_FELUL_PLATII_EGENIUS, ETICHETA_NOTIFICARI_EGENIUS, PORTAL_EGENIUS,
} from "@/lib/egenius/cuvinte";
import type { RezultatVerificareLegaturaEgenius } from "@/lib/egenius/salvare";

/**
 * Panoul UniCredit eGenius (plata cu cardul prin UniCredit Bank). Textele sunt pentru COMERCIANT, deci cu diacritice.
 * Acelasi tipar ca ING WebPay: antet cu starea si comutatorul, pasii numerotati in stanga, in dreapta lista de
 * configurare, cifrele pe 30 de zile si „cum funcționează”. Salvarea e o bara lipita jos.
 *
 * ⚠ PAGINA NU TRIMITE NIMIC LA BANCA FARA CA OMUL SA O CEARA:
 *   - „Verifică legătura” intreaba banca numai cu datele SALVATE, iar cu datele refuzate nu apare deloc;
 *   - o parola scrisa in formular se verifica o singura data, la salvare, iar campul se goleste dupa un refuz (a doua
 *     apasare pe „Salvează” n-are voie sa retrimita aceeasi parola gresita).
 *
 * ⚠ MEDIUL NU SE ALEGE: il spune ID-ul de comerciant (cel de test incepe cu `TEST`). Un ID schimbat e alt cont, deci
 * cere si parola lui, iar secretul notificarilor salvat pentru celalalt nu mai e bun (`planulSalvariiEgenius`).
 *
 * ⚠ FARA „TITLUL AFISAT”: eticheta din formularul de comanda se schimba numai din Setari, Metode de plata.
 */

export type StareEgeniusPanou = {
  gata: boolean;
  /** Banca a primit datele de acces salvate (la salvare ori la „Verifică legătura”). */
  legaturaVerificata: boolean;
  /** Clipa la care banca a refuzat datele de acces salvate; `null` = nerefuzate. Cat e scrisa, platile sunt oprite. */
  accesRefuzatLa: string | null;
  /** Ce a raspuns banca atunci, pe scurt. */
  accesRefuzatMesaj: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  platite30: number;
  /** Respinse, neterminate ori nepornite, in 30 de zile. */
  faraBani30: number;
  /** Plati despre care banca mai are ceva de spus (clientul plateste acum, ori banii sunt blocati). */
  inDrum: number;
  /** Dintre ele: pre-autorizate, de incasat din portalul bancii. */
  deIncasat: number;
};

type Config = EgeniusConfig & { _completate?: Record<string, boolean> };

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește cu cardul, în lei, pe pagina securizată a UniCredit Bank (egenius.unicredit.ro)." },
  { Icon: BadgeCheck, text: "Când banca spune că banii au fost încasați, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: RefreshCw, text: "Edinio întreabă banca la întoarcerea clientului, apoi singur (din zece în zece minute în prima oră, mai rar după aceea), până află ce s-a întâmplat cu fiecare plată. Cu notificările băncii pornite, află mai repede." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: `Banii se întorc clientului ${CUM_SE_INTORC_BANII_EGENIUS}. Edinio află singur și de rambursările făcute din ${PORTAL_EGENIUS}.` },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

/** Felurile de plata, in cuvintele comerciantului, legate cu „și”. */
function felurile(operatii: readonly OperatieEgenius[]): string {
  return operatii.map((op) => ETICHETA_OPERATIE_EGENIUS[op]).join(" și ");
}

export default function EgeniusConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StareEgeniusPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara secrete: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Config>(
    () => ({ ...EGENIUS_CONFIG_IMPLICITA, ...initialConfig, api_password: "", secret_notificari: "" }),
    [initialConfig],
  );
  const [cfg, setCfg] = useState<Config>(baza);
  const [eroare, setEroare] = useState<{ camp?: CampEgenius; mesaj: string } | null>(null);
  const [verificare, setVerificare] = useState<RezultatVerificareLegaturaEgenius | null>(null);
  /* Intrebarea serverului inaintea deconectarii (plati in drum), cu textul lui. */
  const [deConfirmat, setDeConfirmat] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [verificand, startVerificare] = useTransition();
  const parolaSalvata = secretulEsteSalvat(initialConfig, "api_password");
  const secretSalvat = secretulEsteSalvat(initialConfig, "secret_notificari");
  const configurat = !!initialConfig && !!initialConfig.merchant_id && parolaSalvata;
  const refuzate = !!stare.accesRefuzatLa;
  const mediuSalvat = configurat ? mediulEgenius(baza.merchant_id) : null;

  /* Ce pleaca la server: numai cele sase campuri ale formularului. */
  const deTrimis = (c: Config): EgeniusConfigInput => ({
    enabled: c.enabled, merchant_id: c.merchant_id.trim(), api_password: c.api_password,
    operatie: c.operatie, notificari: c.notificari, secret_notificari: c.secret_notificari,
  });
  const modificat = JSON.stringify(deTrimis(cfg)) !== JSON.stringify(deTrimis(baza));
  /* ID-ul din formular e altul decat cel salvat: parola si secretul salvate sunt ale altui cont. */
  const contSchimbat = configurat && cfg.merchant_id.trim() !== baza.merchant_id;
  const dateDeAccesModificate = contSchimbat || !!cfg.api_password;
  /* Secretul notificarilor salvat ramane bun numai pentru acelasi ID (serverul nu-l mosteneste pe altul). */
  const secretPastrat = secretSalvat && !contSchimbat;
  const midScris = cfg.merchant_id.trim();
  /*
   * Felurile ingaduite, spuse de banca la ultima salvare a unei parole. Valabile numai pentru contul salvat si numai
   * cand nu s-a scris o parola noua: atunci raspunde banca din nou, la salvare.
   */
  const ingaduite = !dateDeAccesModificate ? baza.operatii_ingaduite : null;
  const felNeingaduit = !!ingaduite && !ingaduite.includes(cfg.operatie);

  function set<K extends keyof Config>(k: K, v: Config[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (k === "merchant_id" || k === "api_password") setVerificare(null);
    if (eroare?.camp === k || !eroare?.camp) setEroare(null);
  }

  function renunta() {
    setCfg(baza);
    setEroare(null);
    setVerificare(null);
  }

  function salveaza() {
    setEroare(null);
    if (!midScris) {
      setEroare({ camp: "merchant_id", mesaj: "Scrie ID-ul de comerciant primit de la bancă." });
      return;
    }
    if (!cfg.api_password && !parolaSalvata) {
      setEroare({ camp: "api_password", mesaj: `Scrie parola API generată în ${PORTAL_EGENIUS}.` });
      return;
    }
    if (!cfg.api_password && contSchimbat) {
      setEroare({
        camp: "api_password",
        mesaj: "Ai schimbat ID-ul de comerciant: scrie și parola lui API. ID-ul de test și cel real sunt conturi diferite, fiecare cu parola lui.",
      });
      return;
    }
    if (cfg.notificari && !cfg.secret_notificari && !secretPastrat) {
      setEroare({
        camp: "secret_notificari",
        mesaj: `Ca să primești notificările băncii, scrie secretul lor: îl găsești în ${PORTAL_EGENIUS}, la Notificări Webhook, după ce le pornești acolo.`,
      });
      return;
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigEgenius>>;
      try {
        r = await salveazaConfigEgenius(businessId, deTrimis(cfg));
      } catch {
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea UniCredit eGenius și nici ce a răspuns banca. "
          + "Reîmprospătează pagina ca să vezi cum a rămas, înainte să salvezi din nou.",
          { duration: 14000 },
        );
        return;
      }
      if (r.success) {
        if (r.avertisment) toast.warning(r.avertisment, { duration: 14000 });
        else if (r.verificata) {
          toast.success(cfg.enabled ? "Salvat. UniCredit eGenius a primit datele de acces, iar plata e activă." : "Salvat. UniCredit eGenius a primit datele de acces.");
        } else toast.success("Configurarea UniCredit eGenius a fost salvată.");
        setCfg((c) => ({ ...c, api_password: "", secret_notificari: "" }));
        router.refresh();
        return;
      }
      setEroare({ camp: r.fel === "gresit" ? r.camp : r.fel === "refuzate" ? "api_password" : undefined, mesaj: r.error });
      toast.error(r.error, { duration: 14000 });
      if (r.fel === "refuzate") {
        /* ⚠ Parola refuzata se sterge din camp: o a doua apasare pe „Salvează” n-are voie sa o retrimita. */
        setCfg((c) => ({ ...c, api_password: "" }));
        router.refresh();
      }
    });
  }

  function verifica() {
    setVerificare(null);
    startVerificare(async () => {
      let r: RezultatVerificareLegaturaEgenius;
      try {
        r = await verificaLegaturaEgenius(businessId);
      } catch {
        setVerificare({ fel: "necunoscut", mesaj: "Nu am primit răspuns de la server, deci nu știm ce a răspuns UniCredit eGenius. Reîmprospătează pagina înainte să încerci din nou." });
        return;
      }
      setVerificare(r);
      if (r.fel === "buna" || r.fel === "neingaduita" || r.fel === "credentiale") {
        /*
         * ⚠ Rezultatul se spune si printr-un toast. Pagina se reincarca, iar cand starea salvata se schimba (legatura
         * neverificata devine verificata, ori datele ajung refuzate) cardul se monteaza din nou (cheia din pagina) si
         * caseta cu rezultatul dispare odata cu starea lui: omul ar apasa butonul fara sa vada niciun raspuns (gasit
         * la proba ING in browser, 06.12.2026).
         */
        if (r.fel === "buna") toast.success("UniCredit eGenius a primit datele de acces salvate.");
        else if (r.fel === "neingaduita") toast.warning(r.mesaj, { duration: 14000 });
        else toast.error(r.mesaj, { duration: 14000 });
        router.refresh();
      }
    });
  }

  function deconecteaza(confirmat = false) {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaEgenius>>;
      try {
        r = await deconecteazaEgenius(businessId, confirmat);
      } catch {
        toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă UniCredit eGenius mai apare conectat.", { duration: 12000 });
        router.refresh();
        return;
      }
      if (r.success) {
        toast.success("UniCredit eGenius a fost deconectat.");
        setCfg({ ...EGENIUS_CONFIG_IMPLICITA });
        setVerificare(null);
        router.refresh();
        return;
      }
      if (r.fel === "confirmare") {
        setDeConfirmat(r.error);
        return;
      }
      toast.error(r.error);
    });
  }

  const eroareCamp = (camp: CampEgenius) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleDeAcces = !!(midScris && (cfg.api_password || (parolaSalvata && !contSchimbat)));
  /* Bifa vine dintr-o DOVADA: banca a primit datele salvate (la salvare ori la verificarea de acum). */
  const legaturaBuna = !refuzate && !contSchimbat
    && (verificare?.fel === "buna" || verificare?.fel === "neingaduita" || (!verificare && configurat && stare.legaturaVerificata));

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" }
      : refuzate ? { ton: "rau", text: "Oprită: date de acces refuzate" }
        : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(mediuSalvat ? [{ ton: mediuSalvat === "test" ? "asteptare" : "info", text: mediuSalvat === "test" ? "Mod test" : "Plăți reale" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="egenius"
      titlu="Plăți online"
      descriere="Clienții plătesc cu cardul pe pagina securizată a UniCredit Bank (eGenius), iar comanda devine plătită când banca spune că banii au fost încasați."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta="UniCredit eGenius la comandă" activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel="Activează UniCredit eGenius" />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "ID-ul de comerciant și parola API", facut: dateleDeAcces },
          { text: "Datele de acces primite de bancă", facut: legaturaBuna },
          { text: "UniCredit eGenius activ", facut: stare.gata },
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
                eticheta: <>De încasat din {PORTAL_EGENIUS}<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta={`De încasat din ${PORTAL_EGENIUS}`}
                  text={`Plăți pre-autorizate: banii sunt doar blocați pe cardul clientului. Îi încasezi ${CUM_SE_INCASEAZA_EGENIUS}; neîncasați, banii se deblochează. Cu felul de plată „încasare directă”, aici e zero.`} /></>,
                valoare: stare.deIncasat,
              },
            ]}
          />
        )}
        <CumFunctioneaza id="egenius" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      {refuzate && (
        <Callout variant="danger" icon={AlertTriangle} title="Plățile prin UniCredit eGenius sunt oprite: scrie din nou parola API">
          Banca a refuzat ID-ul de comerciant și parola API salvate ({data(stare.accesRefuzatLa)}).
          {stare.accesRefuzatMesaj ? ` Răspunsul primit: ${stare.accesRefuzatMesaj}` : ""}{" "}
          Ca să nu trimitem la nesfârșit o parolă greșită, metoda nu mai apare la comandă, iar plățile începute nu mai sunt
          verificate. Scrie parola API corectă la pasul 1 și salvează: totul repornește imediat ce banca o primește. Dacă ai
          generat de curând altă parolă în {PORTAL_EGENIUS}, scrie-o pe cea nouă.
        </Callout>
      )}
      {configurat && !refuzate && !stare.legaturaVerificata && !verificare && (
        <Callout variant="warning" icon={AlertTriangle} title="Datele de acces nu au fost încă primite de bancă">
          Când le-ai salvat, UniCredit eGenius nu a răspuns, deci nu știm dacă sunt bune. Prima plată le va încerca: dacă banca
          le refuză, oprim plățile și te anunțăm. Le poți verifica acum cu „{BUTON_VERIFICA_LEGATURA_EGENIUS}”, de la pasul 1.
        </Callout>
      )}

      <Sectiune pas={1} titlu="Datele de acces"
        descriere={`ID-ul de comerciant îl primești de la UniCredit Bank. Parola API o generezi tu în ${PORTAL_EGENIUS}, portalul băncii.`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ID de comerciant" htmlFor="egenius-merchant" error={eroareCamp("merchant_id")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="ID de comerciant"
              text="Codul magazinului tău la bancă (Merchant ID). Contul de test are un ID care începe cu TEST și e alt cont decât cel real, cu altă parolă API: pentru plăți reale scrii ID-ul fără TEST și parola lui. Copiază-l exact cum l-ai primit." />}>
            {/* Fara `maxLength`, la toate campurile: un text lipit prea lung ar fi taiat pe tacute si trimis asa la banca.
                Lungimea o judeca serverul si o spune in cuvinte, fara sa trimita nimic. */}
            <Input id="egenius-merchant" value={cfg.merchant_id} onChange={(e) => set("merchant_id", e.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="off" />
          </Field>
          <Field label="Parola API" htmlFor="egenius-parola" error={eroareCamp("api_password")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Parola API"
              text={`Parola de integrare generată în ${PORTAL_EGENIUS} pentru acest ID de comerciant. Se păstrează criptată și nu se mai afișează după salvare. Lasă câmpul gol ca să o păstrezi pe cea salvată: atunci nu trimitem nimic la bancă.`} />}>
            <Input id="egenius-parola" type="password" value={cfg.api_password} onChange={(e) => set("api_password", e.target.value)}
              placeholder={parolaSalvata && !contSchimbat ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>
        {midScris && (
          <p className="text-sm text-muted-foreground">
            {mediulEgenius(midScris) === "test"
              ? "ID de test (începe cu TEST): plățile nu sunt reale."
              : "ID real: clienții plătesc cu adevărat. Pentru probe folosește ID-ul de test, cel care începe cu TEST."}
            {contSchimbat ? " Ai schimbat ID-ul: scrie și parola lui API." : ""}
          </p>
        )}

        {configurat && !refuzate && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => verifica()} disabled={verificand || saving || dateDeAccesModificate}>
              {verificand ? <Loader2 className="animate-spin" /> : <ChevronRight />}
              {verificand ? "Se verifică..." : BUTON_VERIFICA_LEGATURA_EGENIUS}
            </Button>
            <span className="text-xs text-muted-foreground">
              {dateDeAccesModificate
                ? "Verifică datele salvate. Pe cele scrise acum le verificăm când salvezi."
                : "Întreabă banca o singură dată, cu datele salvate. Nu pornește nicio plată."}
            </span>
          </div>
        )}
        {verificare?.fel === "buna" && (
          <Callout variant="success" icon={CheckCircle} title="UniCredit eGenius a primit datele de acces">
            ID-ul de comerciant și parola API salvate sunt bune{mediuSalvat === "test" ? ", pe contul de test" : ", pe contul real"}.
          </Callout>
        )}
        {verificare && verificare.fel !== "buna" && (
          <Callout variant={verificare.fel === "necunoscut" || verificare.fel === "neingaduita" ? "warning" : "danger"} icon={AlertTriangle}
            title={verificare.fel === "credentiale" ? "UniCredit eGenius a refuzat datele de acces salvate"
              : verificare.fel === "oprita" ? "Datele de acces salvate sunt refuzate"
                : verificare.fel === "neingaduita" ? "Legătura merge, dar felul plății nu e îngăduit contului"
                  : "Nu am putut verifica"}>
            {verificare.mesaj}
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={2} titlu={ETICHETA_FELUL_PLATII_EGENIUS} descriere="Când se iau banii de pe cardul clientului. Contul tău de la bancă trebuie să îngăduie felul ales.">
        <AlegereCarduri
          eticheta={ETICHETA_FELUL_PLATII_EGENIUS}
          valoare={cfg.operatie}
          onChange={(v) => set("operatie", v)}
          optiuni={[
            { valoare: "PURCHASE", titlu: "Încasare directă (obișnuit)", text: "Banii se iau de pe card la plată, iar comanda devine plătită imediat ce banca o confirmă." },
            {
              valoare: "AUTHORIZE", titlu: "Pre-autorizare", avertizare: true,
              text: `Banii doar se blochează pe cardul clientului. Îi încasezi tu ${CUM_SE_INCASEAZA_EGENIUS}; comanda devine plătită după ce îi încasezi. Neîncasați, banii se deblochează.`,
            },
          ]}
        />
        {eroareCamp("operatie") && <p className="text-sm text-destructive">{eroareCamp("operatie")}</p>}
        {ingaduite && (
          <p className={felNeingaduit ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            Banca a spus, la ultima verificare, că acest cont îngăduie: {felurile(ingaduite)}.
            {felNeingaduit ? ` Cu ${ETICHETA_OPERATIE_EGENIUS[cfg.operatie]}, salvarea va fi refuzată: alege felul îngăduit ori cere băncii să-l deschidă.` : ""}
          </p>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="Notificările băncii (opțional)"
        descriere="Fără ele totul merge la fel: Edinio află starea fiecărei plăți întrebând banca. Cu ele, află mai repede.">
        <RandComutator
          titlu={ETICHETA_NOTIFICARI_EGENIUS}
          text={`Pornește-le întâi în ${PORTAL_EGENIUS}, la Notificări Webhook, apoi scrie aici secretul afișat acolo. Adresa la care sosesc notificările o trimite Edinio băncii la fiecare plată.`}
          activ={cfg.notificari}
          onChange={(v) => set("notificari", v)}
          ariaLabel={ETICHETA_NOTIFICARI_EGENIUS}
        />
        {cfg.notificari && (
          <Field label="Secretul notificărilor" htmlFor="egenius-secret" error={eroareCamp("secret_notificari")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta="Secretul notificărilor"
              text={`Șirul generat de bancă atunci când pornești notificările în ${PORTAL_EGENIUS}. După el știm că o notificare vine chiar de la bancă. Se păstrează criptat și nu se mai afișează după salvare. Lasă câmpul gol ca să-l păstrezi pe cel salvat.`} />}>
            <Input id="egenius-secret" type="password" value={cfg.secret_notificari} onChange={(e) => set("secret_notificari", e.target.value)}
              placeholder={secretPastrat ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        )}
      </Sectiune>

      <Sectiune pas={4} titlu="Banii și comenzile" descriere={`Ce face Edinio singur și ce rămâne de făcut în ${PORTAL_EGENIUS}.`}>
        <Callout variant="info" title="Edinio întreabă banca despre fiecare plată">
          Când clientul se întoarce în magazin și apoi singur, din zece în zece minute în prima oră și mai rar după aceea.
          Dacă un client plătește și închide pagina, comanda devine plătită de regulă în cel mult zece minute (mai repede, cu
          notificările pornite). Din pagina comenzii poți întreba pe loc, cu „{BUTON_VERIFICA_EGENIUS}”.
        </Callout>
        <p className="text-sm text-muted-foreground">
          Banii se întorc clientului {CUM_SE_INTORC_BANII_EGENIUS}; Edinio află singur și trece comanda la „Rambursată” când
          s-au întors toți. La comandă, metoda apare ca „{EGENIUS_TITLU_IMPLICIT}”. Numele și ordinea metodelor se schimbă din{" "}
          <Link href="/dashboard/settings?sectiune=plati" className="font-medium text-foreground underline underline-offset-2">Setări, Metode de plată</Link>.
        </p>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere="Șterge datele UniCredit eGenius din Edinio. Plățile deja încasate rămân neatinse.">
          <ButonDeconectare
            nume="UniCredit eGenius"
            cePierzi={`ID-ul de comerciant, parola API și secretul notificărilor se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin UniCredit eGenius. Fără datele de acces, Edinio nu mai află nici ce s-a întâmplat cu plățile începute, nici dacă întorci bani din ${PORTAL_EGENIUS}, și nu mai poate rambursa din pagina comenzii. Plățile deja încasate rămân neatinse. Ca să te întorci, scrii din nou ID-ul de comerciant și parola API.`}
            pending={disconnecting}
            marime="default"
            onConfirma={() => deconecteaza()}
          />
        </ZonaDeconectare>
      )}

      <BaraSalvare modificat={modificat} saving={saving} onSalveaza={() => salveaza()} onRenunta={renunta} />

      {/* Intrebarea serverului, in pagina: omul citeste cate plati sunt in drum inainte sa spuna „da”. */}
      <Dialog open={!!deConfirmat} onOpenChange={(deschis) => { if (!deschis) setDeConfirmat(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ai plăți UniCredit eGenius în drum</DialogTitle>
            <DialogDescription>{deConfirmat}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
            <Button type="button" variant="destructive" onClick={() => { setDeConfirmat(null); deconecteaza(true); }}>
              Deconectează oricum
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PaginaIntegrare>
  );
}
