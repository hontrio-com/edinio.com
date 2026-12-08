"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, BadgeCheck, BellRing, CheckCircle, ChevronRight, CreditCard, FileUp, Loader2, RefreshCw, Undo2 } from "lucide-react";
import {
  AlegereCarduri, BaraSalvare, CardCifre, ComutatorPrincipal, CumFunctioneaza, ListaConfigurare, PaginaIntegrare, Sectiune,
  ZonaDeconectare, type StareAntet,
} from "@/components/dashboard/integrare/PaginaIntegrare";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { ExplicatieCard } from "@/components/dashboard/ExplicatieCard";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/field";
import { PLACEHOLDER_SECRET_SALVAT, secretulEsteSalvat } from "@/lib/integrari/secrete";
import { deconecteazaGpwebpay, salveazaConfigGpwebpay, verificaLegaturaGpwebpay } from "@/lib/actions/gpwebpay.actions";
import {
  GPWEBPAY_CONFIG_IMPLICITA, GPWEBPAY_TITLU_IMPLICIT, LUNGIME_MAXIMA_PEM_GP, gresealaConfigGpwebpay,
  type CampGpwebpay, type GpwebpayConfig, type GpwebpayConfigInput, type ServiciuWebGp,
} from "@/lib/gpwebpay/config";
import {
  BUTON_VERIFICA_GPWEBPAY, BUTON_VERIFICA_LEGATURA_GPWEBPAY, CUM_SE_INCASEAZA_GPWEBPAY, ETICHETA_CHEIE_GPE_GPWEBPAY,
  ETICHETA_CHEIE_PRIVATA_GPWEBPAY, ETICHETA_MERCHANT_GPWEBPAY, ETICHETA_PAROLA_CHEII_GPWEBPAY, NUME_GPWEBPAY, PORTAL_GPWEBPAY,
} from "@/lib/gpwebpay/cuvinte";
import type { RezultatVerificareLegaturaGp } from "@/lib/gpwebpay/salvare";

/**
 * Panoul BCR GP webpay (plata cu cardul prin BCR, pe poarta Global Payments). Textele sunt pentru COMERCIANT, deci cu
 * diacritice. Acelasi tipar ca ING WebPay si UniCredit eGenius: antet cu starea si comutatorul, pasii numerotati in
 * stanga, in dreapta lista de configurare, cifrele pe 30 de zile si „cum funcționează”. Salvarea e o bara lipita jos.
 *
 * ⚠ PAGINA NU TRIMITE NIMIC LA BANCA FARA CA OMUL SA O CEARA:
 *   - „Verifică legătura” intreaba GP webpay numai cu datele SALVATE, iar cu cheile respinse nu apare deloc;
 *   - o cheie scrisa in formular se verifica o singura data, la salvare, iar campurile cheii si parolei se golesc dupa
 *     un refuz (a doua apasare pe „Salvează” n-are de ce sa retrimita aceeasi cheie respinsa).
 *
 * ⚠ CHEIA PRIVATA SI PAROLA EI NU COBOARA NICIODATA IN PAGINA: goale in formular inseamna „pastreaza-le”. Fisierele
 * alese din calculator se citesc AICI, in browser, si ajung numai in campuri: nu pleaca nicaieri pana la „Salvează”.
 *
 * ⚠ CERTIFICATUL GP WEBPAY NU E SECRET (e acelasi pentru toti comerciantii unui mediu): se arata inapoi, intreg.
 *
 * ⚠ FARA „TITLUL AFISAT”: eticheta din formularul de comanda se schimba numai din Setari, Metode de plata.
 */

export type StareGpPanou = {
  gata: boolean;
  /** GP webpay a primit cheile salvate si a raspuns semnat (la salvare ori la „Verifică legătura”). */
  legaturaVerificata: boolean;
  /** Ce stim despre serviciul web: "" nestiut, „da” pornit, „nu” oprit pentru cont (PRCODE 25). */
  serviciuWeb: ServiciuWebGp;
  /** Clipa la care GP webpay a respins cheile salvate; `null` = nerespinse. Cat e scrisa, platile sunt oprite. */
  cheiRefuzateLa: string | null;
  /** Ce a raspuns GP webpay atunci, pe scurt. */
  cheiRefuzateMesaj: string | null;
  ultimaPlata: string | null;
  pornite30: number;
  platite30: number;
  /** Respinse, neterminate ori nepornite, in 30 de zile. */
  faraBani30: number;
  /** Plati despre care banca mai are ceva de spus (clientul plateste acum, ori banii sunt blocati). */
  inDrum: number;
  /** Dintre ele: pre-autorizate, de incasat din portal. */
  deIncasat: number;
};

type Config = GpwebpayConfig & { _completate?: Record<string, boolean> };

/** Cat de mare poate fi un fisier ales pentru o cheie: o cheie ori un certificat GP webpay au cativa KB. */
const MARIME_MAXIMA_FISIER = 64 * 1024;

const CUM_FUNCTIONEAZA = [
  { Icon: CreditCard, text: "Clientul plătește cu cardul, în lei, pe pagina securizată GP webpay (Global Payments), pentru BCR." },
  { Icon: BadgeCheck, text: "Când banca spune că banii au fost încasați, comanda devine plătită și confirmată, cu factură dacă o ai automată." },
  { Icon: RefreshCw, text: "Edinio citește răspunsul semnat al băncii când clientul se întoarce în magazin. Cu serviciul web GP webpay pornit, întreabă și singur banca, până află ce s-a întâmplat cu fiecare plată." },
  { Icon: BellRing, text: "Plată în plus, comandă anulată sau sumă schimbată: comanda nu se atinge și primești o notificare." },
  { Icon: Undo2, text: `Toată plata se rambursează din pagina comenzii; o parte, din ${PORTAL_GPWEBPAY}. Cu serviciul web pornit, Edinio află singur și de rambursările făcute acolo.` },
] as const;

function data(iso: string | null): string {
  if (!iso) return "niciodată";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "necunoscut" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

/** Octetii unui fisier binar, in base64 (certificatul `.cer` in forma DER). Pe bucati: `String.fromCharCode` are o limita de argumente. */
function inBase64(octeti: Uint8Array): string {
  let s = "";
  for (let i = 0; i < octeti.length; i += 0x8000) s += String.fromCharCode(...octeti.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Textul unui fisier ales pentru cheia privata ori pentru certificat, citit in browser. Un fisier text (PEM) se ia
 * asa cum e; un certificat binar (DER, ca unele fisiere `.cer`) se aduce la base64, forma pe care o citeste serverul.
 * Cheia privata trebuie sa fie text: portalul o da in PEM (`gpwebpay-pvk.key`).
 */
async function textulFisierului(f: File, fel: "cheie" | "certificat"): Promise<{ ok: true; text: string } | { ok: false; mesaj: string }> {
  if (f.size === 0) return { ok: false, mesaj: "Fișierul ales e gol." };
  if (f.size > MARIME_MAXIMA_FISIER) {
    return { ok: false, mesaj: fel === "cheie" ? "Fișierul e prea mare pentru o cheie. Alege gpwebpay-pvk.key." : "Fișierul e prea mare pentru un certificat. Alege gpe.signing_test ori gpe.signing_prod." };
  }
  const octeti = new Uint8Array(await f.arrayBuffer());
  const text = new TextDecoder("utf-8").decode(octeti).replace(/^﻿/, "").trim();
  if (text.includes("-----BEGIN")) {
    if (text.length > LUNGIME_MAXIMA_PEM_GP) return { ok: false, mesaj: "Textul din fișier e prea lung pentru o cheie." };
    return { ok: true, text };
  }
  if (fel === "cheie") {
    return { ok: false, mesaj: "Fișierul nu e o cheie în format text (PEM). Alege fișierul gpwebpay-pvk.key, făcut în portalul GP webpay." };
  }
  /* Un certificat DER incepe cu o SECVENTA ASN.1 (0x30); altceva nu e certificat. */
  if (octeti[0] !== 0x30) return { ok: false, mesaj: "Nu recunosc fișierul ca certificat. Alege gpe.signing_test ori gpe.signing_prod, din portalul GP webpay." };
  return { ok: true, text: inBase64(octeti) };
}

/** Butonul care alege un fisier din calculator si il pune in camp (fara sa-l trimita nicaieri). */
function AlegeFisierul({ fel, eticheta, accept, onText, onEroare, dezactivat }: {
  fel: "cheie" | "certificat";
  eticheta: string;
  accept: string;
  onText: (text: string) => void;
  onEroare: (mesaj: string) => void;
  dezactivat?: boolean;
}) {
  const intrare = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={intrare}
        type="file"
        accept={accept}
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          /* Se goleste, ca acelasi fisier sa poata fi ales din nou (altfel `onChange` nu mai vine). */
          e.target.value = "";
          if (!f) return;
          try {
            const r = await textulFisierului(f, fel);
            if (r.ok) onText(r.text);
            else onEroare(r.mesaj);
          } catch {
            onEroare("Fișierul nu s-a putut citi. Încearcă din nou ori lipește conținutul lui în câmp.");
          }
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={dezactivat} onClick={() => intrare.current?.click()}>
        <FileUp /> {eticheta}
      </Button>
    </>
  );
}

export default function GpwebpayConfigClient({
  businessId,
  initialConfig,
  stare,
}: {
  businessId: string;
  initialConfig: Config | null;
  stare: StareGpPanou;
}) {
  const router = useRouter();
  /* Starea salvata, fara secrete: fata de ea se masoara „ai modificari nesalvate”. */
  const baza = useMemo<Config>(
    () => ({ ...GPWEBPAY_CONFIG_IMPLICITA, ...initialConfig, cheie_privata: "", parola_cheii: "" }),
    [initialConfig],
  );
  const [cfg, setCfg] = useState<Config>(baza);
  const [eroare, setEroare] = useState<{ camp?: CampGpwebpay; mesaj: string } | null>(null);
  const [verificare, setVerificare] = useState<RezultatVerificareLegaturaGp | null>(null);
  /* Intrebarea serverului inaintea deconectarii (plati in drum), cu textul lui. */
  const [deConfirmat, setDeConfirmat] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [verificand, startVerificare] = useTransition();
  const cheiaSalvata = secretulEsteSalvat(initialConfig, "cheie_privata");
  const parolaSalvata = secretulEsteSalvat(initialConfig, "parola_cheii");
  const configurat = !!initialConfig && !!initialConfig.merchant_number && cheiaSalvata;
  const refuzate = !!stare.cheiRefuzateLa;

  /* Ce pleaca la server: numai cele sase campuri ale formularului. */
  const deTrimis = (c: Config): GpwebpayConfigInput => ({
    enabled: c.enabled, sandbox: c.sandbox, merchant_number: c.merchant_number.trim(),
    cheie_privata: c.cheie_privata.trim(), parola_cheii: c.parola_cheii, cheie_publica_gpe: c.cheie_publica_gpe.trim(),
  });
  const modificat = JSON.stringify(deTrimis(cfg)) !== JSON.stringify(deTrimis(baza));
  const merchantScris = cfg.merchant_number.trim();
  const contSchimbat = configurat && (merchantScris !== baza.merchant_number || cfg.sandbox !== baza.sandbox);
  /* Ce vede GP webpay s-a schimbat in formular: verificarea de acum ar fi despre altceva decat se salveaza. */
  const dateDeSemnareModificate = contSchimbat || !!cfg.cheie_privata.trim() || !!cfg.parola_cheii
    || cfg.cheie_publica_gpe.trim() !== baza.cheie_publica_gpe.trim();

  function set<K extends keyof Config>(k: K, v: Config[K]) {
    setCfg((c) => ({ ...c, [k]: v }));
    if (k !== "enabled") setVerificare(null);
    if (eroare?.camp === k || !eroare?.camp) setEroare(null);
  }

  function renunta() {
    setCfg(baza);
    setEroare(null);
    setVerificare(null);
  }

  function salveaza() {
    setEroare(null);
    const date = deTrimis(cfg);
    if (!date.cheie_privata && !cheiaSalvata) {
      setEroare({ camp: "cheie_privata", mesaj: `Lipește cheia privată a magazinului (fișierul gpwebpay-pvk.key, făcut în ${PORTAL_GPWEBPAY}).` });
      return;
    }
    if (!date.parola_cheii && !parolaSalvata) {
      setEroare({ camp: "parola_cheii", mesaj: `Scrie parola cheii private: e parola aleasă când ai făcut cheia în ${PORTAL_GPWEBPAY}.` });
      return;
    }
    /* Aceeasi regula de forma ca pe server (`gresealaConfigGpwebpay`): o greseala se spune fara drum pana acolo. */
    const gresit = gresealaConfigGpwebpay(date);
    if (gresit) {
      setEroare(gresit);
      return;
    }
    startSave(async () => {
      let r: Awaited<ReturnType<typeof salveazaConfigGpwebpay>>;
      try {
        r = await salveazaConfigGpwebpay(businessId, date);
      } catch {
        toast.error(
          `Nu am primit răspuns de la server, deci nu știm dacă s-a salvat configurarea ${NUME_GPWEBPAY} și nici ce a răspuns banca. `
          + "Reîmprospătează pagina ca să vezi cum a rămas, înainte să salvezi din nou.",
          { duration: 14000 },
        );
        return;
      }
      if (r.success) {
        if (r.avertisment) toast.warning(r.avertisment, { duration: 16000 });
        else if (r.oprita) {
          toast.warning(`Salvat, dar ${NUME_GPWEBPAY} rămâne oprită: GP webpay a respins cheile salvate. Lipește cheia corectă și parola ei, apoi salvează.`, { duration: 14000 });
        } else if (r.verificata) {
          toast.success(cfg.enabled ? "Salvat. GP webpay a primit cheile, iar plata e activă." : "Salvat. GP webpay a primit cheile.");
        } else toast.success(`Configurarea ${NUME_GPWEBPAY} a fost salvată.`);
        setCfg((c) => ({ ...c, cheie_privata: "", parola_cheii: "" }));
        router.refresh();
        return;
      }
      setEroare({ camp: r.fel === "gresit" ? r.camp : r.fel === "refuzate" ? "cheie_privata" : undefined, mesaj: r.error });
      toast.error(r.error, { duration: 14000 });
      if (r.fel === "refuzate") {
        /* ⚠ Cheia respinsa se sterge din camp, cu parola ei: a doua apasare pe „Salvează” n-are de ce sa o retrimita. */
        setCfg((c) => ({ ...c, cheie_privata: "", parola_cheii: "" }));
        router.refresh();
      }
    });
  }

  function verifica() {
    setVerificare(null);
    startVerificare(async () => {
      let r: RezultatVerificareLegaturaGp;
      try {
        r = await verificaLegaturaGpwebpay(businessId);
      } catch {
        setVerificare({ fel: "necunoscut", mesaj: "Nu am primit răspuns de la server, deci nu știm ce a răspuns GP webpay. Reîmprospătează pagina înainte să încerci din nou." });
        return;
      }
      setVerificare(r);
      if (r.fel === "buna" || r.fel === "fara_serviciu" || r.fel === "credentiale") {
        /*
         * ⚠ Rezultatul se spune si printr-un toast. Pagina se reincarca, iar cand starea salvata se schimba (legatura
         * verificata, serviciul web aflat, cheile respinse) cardul se monteaza din nou (cheia din pagina) si caseta cu
         * rezultatul dispare odata cu starea lui: omul ar apasa butonul fara sa vada niciun raspuns (gasit la proba ING
         * in browser, 06.12.2026).
         */
        if (r.fel === "buna") {
          if (r.mesaj) toast.warning(r.mesaj, { duration: 16000 });
          else toast.success("GP webpay a primit cheile salvate, iar serviciul web răspunde.");
        } else if (r.fel === "fara_serviciu") toast.warning(r.mesaj, { duration: 16000 });
        else toast.error(r.mesaj, { duration: 14000 });
        router.refresh();
      }
    });
  }

  function deconecteaza(confirmat = false) {
    startDisconnect(async () => {
      let r: Awaited<ReturnType<typeof deconecteazaGpwebpay>>;
      try {
        r = await deconecteazaGpwebpay(businessId, confirmat);
      } catch {
        toast.error(`Nu am primit răspuns de la server. Reîmprospătează pagina și verifică dacă ${NUME_GPWEBPAY} mai apare conectat.`, { duration: 12000 });
        router.refresh();
        return;
      }
      if (r.success) {
        toast.success(`${NUME_GPWEBPAY} a fost deconectat.`);
        setCfg({ ...GPWEBPAY_CONFIG_IMPLICITA });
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

  const eroareCamp = (camp: CampGpwebpay) => (eroare?.camp === camp ? eroare.mesaj : undefined);
  const dateleScrise = !!(merchantScris && (cfg.cheie_privata.trim() || cheiaSalvata) && (cfg.parola_cheii || parolaSalvata) && cfg.cheie_publica_gpe.trim());
  /* Bifele vin dintr-o DOVADA: GP webpay a primit cheile salvate (la salvare ori la verificarea de acum). */
  const legaturaBuna = !refuzate && !dateDeSemnareModificate
    && (verificare?.fel === "buna" || (!verificare && configurat && stare.legaturaVerificata));
  const serviciuPornit = !refuzate && !dateDeSemnareModificate
    && (verificare?.fel === "buna" || (!verificare && configurat && stare.serviciuWeb === "da"));
  const faraServiciu = configurat && !refuzate && (verificare ? verificare.fel === "fara_serviciu" : stare.serviciuWeb === "nu");

  const stariAntet: StareAntet[] = [
    !configurat ? { ton: "neutru", text: "Neconfigurată" }
      : refuzate ? { ton: "rau", text: "Oprită: chei respinse" }
        : stare.gata ? { ton: "bun", text: "Activă" } : { ton: "neutru", text: "Oprită" },
    ...(configurat ? [{ ton: baza.sandbox ? "asteptare" : "info", text: baza.sandbox ? "Mod test" : "Plăți reale" } satisfies StareAntet] : []),
    ...(faraServiciu ? [{ ton: "asteptare", text: "Fără serviciu web" } satisfies StareAntet] : []),
  ];

  return (
    <PaginaIntegrare
      id="gpwebpay"
      titlu="Plăți online"
      descriere="Clienții plătesc cu cardul pe pagina securizată GP webpay, pentru BCR, iar comanda devine plătită când banca spune că banii au fost încasați."
      stari={stariAntet}
      actiune={<ComutatorPrincipal eticheta={`${NUME_GPWEBPAY} la comandă`} activ={cfg.enabled} onChange={(v) => set("enabled", v)} ariaLabel={`Activează ${NUME_GPWEBPAY}`} />}
      aside={<>
        <ListaConfigurare pasi={[
          { text: "Numărul de comerciant, cheia și certificatul", facut: dateleScrise },
          { text: "Cheile primite de GP webpay", facut: legaturaBuna },
          { text: "Serviciul web GP webpay pornit", facut: serviciuPornit },
          { text: `${NUME_GPWEBPAY} activ`, facut: stare.gata },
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
                eticheta: <>De încasat din portal<ExplicatieCard marime="mic" intrebare="Ce înseamnă" eticheta="De încasat din portal"
                  text={`Plăți pe care banca le raportează ca pre-autorizate: banii sunt doar blocați pe cardul clientului. Le încasezi ${CUM_SE_INCASEAZA_GPWEBPAY}; neîncasați, banii se deblochează. Edinio cere încasarea pe loc, deci în mod obișnuit aici e zero.`} /></>,
                valoare: stare.deIncasat,
              },
            ]}
          />
        )}
        <CumFunctioneaza id="gpwebpay" puncte={[...CUM_FUNCTIONEAZA]} />
      </>}
    >
      {refuzate && (
        <Callout variant="danger" icon={AlertTriangle} title={`Plățile prin ${NUME_GPWEBPAY} sunt oprite: lipește din nou cheia privată`}>
          GP webpay a respins cheile salvate ({data(stare.cheiRefuzateLa)}).
          {stare.cheiRefuzateMesaj ? ` Răspunsul primit: ${stare.cheiRefuzateMesaj}` : ""}{" "}
          Ca să nu pornim plăți pe care banca le-ar respinge, metoda nu mai apare la comandă, iar Edinio nu mai întreabă banca
          despre plățile începute. Lipește cheia privată corectă și parola ei la pasul 2 și salvează: totul repornește imediat
          ce GP webpay le primește. Dacă ai făcut de curând altă cheie în {PORTAL_GPWEBPAY}, lipește-o pe cea nouă.
        </Callout>
      )}
      {faraServiciu && (
        <Callout variant="warning" icon={AlertTriangle} title="Serviciul web GP webpay nu e pornit pentru contul tău">
          Plățile merg, dar starea lor o aflăm numai când clientul se întoarce din pagina băncii: dacă închide pagina înainte,
          nu putem afla singuri dacă a plătit și îți spunem să cauți plata în {PORTAL_GPWEBPAY}. Rambursările le faci tot de
          acolo. Cere băncii să pornească serviciul web GP webpay pentru contul tău, apoi apasă „{BUTON_VERIFICA_LEGATURA_GPWEBPAY}”,
          de la pasul 2.
        </Callout>
      )}
      {configurat && !refuzate && !faraServiciu && !stare.legaturaVerificata && !verificare && (
        <Callout variant="warning" icon={AlertTriangle} title="Cheile nu au fost încă primite de GP webpay">
          Când le-ai salvat, GP webpay nu a răspuns, deci nu știm dacă sunt bune. Prima plată le va încerca: dacă banca le
          respinge, oprim plățile și te anunțăm. Le poți verifica acum cu „{BUTON_VERIFICA_LEGATURA_GPWEBPAY}”, de la pasul 2.
        </Callout>
      )}

      <Sectiune pas={1} titlu="Mediul de lucru" descriere="Pornește pe mediul de test GP webpay, apoi treci pe cel real, după ce banca ți-a aprobat magazinul.">
        <AlegereCarduri
          eticheta="Mediul de lucru"
          valoare={cfg.sandbox}
          onChange={(v) => set("sandbox", v)}
          optiuni={[
            { valoare: true, titlu: "Test", text: "Plățile nu sunt reale: merg pe mediul de test GP webpay. Folosește datele primite de la bancă pentru test.", avertizare: true },
            { valoare: false, titlu: "Real", text: "Clienții plătesc cu adevărat. Folosește datele primite de la bancă pentru plăți reale." },
          ]}
        />
        {configurat && cfg.sandbox !== baza.sandbox && (
          <p className="text-sm text-muted-foreground">
            Ai schimbat mediul. Certificatul GP webpay e altul pe fiecare mediu: gpe.signing_test pentru Test, gpe.signing_prod
            pentru Real. Pune-l pe cel al mediului ales la pasul 2. La salvare verificăm cheile cu GP webpay, pe mediul ales.
          </p>
        )}
      </Sectiune>

      <Sectiune pas={2} titlu="Datele de la bancă"
        descriere={`Numărul de comerciant îl primești de la BCR. Cheia privată o faci tu în ${PORTAL_GPWEBPAY} (fișierul gpwebpay-pvk.key, cu parola aleasă atunci), iar certificatul GP webpay îl descarci tot de acolo.`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={ETICHETA_MERCHANT_GPWEBPAY} htmlFor="gpwebpay-merchant" error={eroareCamp("merchant_number")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta={ETICHETA_MERCHANT_GPWEBPAY}
              text="Numărul magazinului tău la GP webpay (Merchant number), de cel mult 10 caractere, din contractul ori din e-mailul primit de la bancă. Copiază-l exact." />}>
            {/* Fara `maxLength`, la toate campurile: un text lipit prea lung ar fi taiat pe tacute si trimis asa la banca.
                Lungimea o judeca regula de forma si o spune in cuvinte, fara sa trimita nimic. */}
            <Input id="gpwebpay-merchant" value={cfg.merchant_number} onChange={(e) => set("merchant_number", e.target.value)}
              spellCheck={false} autoComplete="off" autoCapitalize="off" inputMode="text" />
          </Field>
          <Field label={ETICHETA_PAROLA_CHEII_GPWEBPAY} htmlFor="gpwebpay-parola" error={eroareCamp("parola_cheii")}
            ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta={ETICHETA_PAROLA_CHEII_GPWEBPAY}
              text={`Parola aleasă când ai făcut cheia privată în ${PORTAL_GPWEBPAY}. Se păstrează criptată și nu se mai afișează după salvare. Lasă câmpul gol ca să o păstrezi pe cea salvată.`} />}>
            <Input id="gpwebpay-parola" type="password" value={cfg.parola_cheii} onChange={(e) => set("parola_cheii", e.target.value)}
              placeholder={parolaSalvata ? PLACEHOLDER_SECRET_SALVAT : ""} autoComplete="new-password" spellCheck={false} />
          </Field>
        </div>

        <Field label={ETICHETA_CHEIE_PRIVATA_GPWEBPAY} htmlFor="gpwebpay-cheie" error={eroareCamp("cheie_privata")}
          ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta={ETICHETA_CHEIE_PRIVATA_GPWEBPAY}
            text={`Conținutul fișierului gpwebpay-pvk.key, făcut de tine în ${PORTAL_GPWEBPAY}. Cu ea se semnează fiecare plată și fiecare rambursare, deci se păstrează criptată și nu se mai afișează după salvare. Lasă câmpul gol ca să o păstrezi pe cea salvată.`} />}>
          <Textarea id="gpwebpay-cheie" value={cfg.cheie_privata} onChange={(e) => set("cheie_privata", e.target.value)}
            placeholder={cheiaSalvata ? PLACEHOLDER_SECRET_SALVAT : "-----BEGIN ENCRYPTED PRIVATE KEY----- ..."}
            rows={4} className="max-h-48 font-mono text-xs" spellCheck={false} autoComplete="off" autoCapitalize="off" />
          <div className="flex flex-wrap items-center gap-2">
            <AlegeFisierul fel="cheie" eticheta="Alege fișierul cheii" accept=".key,.pem,.txt"
              onText={(t) => set("cheie_privata", t)} onEroare={(m) => setEroare({ camp: "cheie_privata", mesaj: m })} dezactivat={saving} />
            <span className="text-xs text-muted-foreground">Fișierul se citește aici, în browser; pleacă la server numai când salvezi.</span>
          </div>
        </Field>

        <Field label={ETICHETA_CHEIE_GPE_GPWEBPAY} htmlFor="gpwebpay-certificat" error={eroareCamp("cheie_publica_gpe")}
          ajutor={<ExplicatieCard marime="mic" intrebare="Ce se scrie aici" eticheta={ETICHETA_CHEIE_GPE_GPWEBPAY}
            text={`Cheia publică a GP webpay, cu care verificăm că răspunsurile vin chiar de la bancă: gpe.signing_test pentru mediul de test, gpe.signing_prod pentru cel real. Se descarcă din ${PORTAL_GPWEBPAY}. Nu e secretă: e aceeași pentru toți comercianții.`} />}>
          <Textarea id="gpwebpay-certificat" value={cfg.cheie_publica_gpe} onChange={(e) => set("cheie_publica_gpe", e.target.value)}
            placeholder="-----BEGIN CERTIFICATE----- ..." rows={4} className="max-h-48 font-mono text-xs" spellCheck={false} autoComplete="off" autoCapitalize="off" />
          <AlegeFisierul fel="certificat" eticheta="Alege fișierul certificatului" accept=".cer,.crt,.pem,.der,.txt"
            onText={(t) => set("cheie_publica_gpe", t)} onEroare={(m) => setEroare({ camp: "cheie_publica_gpe", mesaj: m })} dezactivat={saving} />
        </Field>

        {configurat && !refuzate && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => verifica()} disabled={verificand || saving || dateDeSemnareModificate}>
              {verificand ? <Loader2 className="animate-spin" /> : <ChevronRight />}
              {verificand ? "Se verifică..." : BUTON_VERIFICA_LEGATURA_GPWEBPAY}
            </Button>
            <span className="text-xs text-muted-foreground">
              {dateDeSemnareModificate
                ? "Verifică datele salvate. Pe cele scrise acum le verificăm când salvezi."
                : "Întreabă GP webpay o singură dată, cu datele salvate, despre un număr de plată nou. Nu pornește nicio plată."}
            </span>
          </div>
        )}
        {verificare?.fel === "buna" && (
          <Callout variant={verificare.mesaj ? "warning" : "success"} icon={verificare.mesaj ? AlertTriangle : CheckCircle} title="GP webpay a primit cheile salvate">
            {verificare.mesaj ?? `Cheile sunt bune${baza.sandbox ? ", pe mediul de test" : ", pe mediul real"}, iar serviciul web GP webpay răspunde.`}
          </Callout>
        )}
        {verificare && verificare.fel !== "buna" && (
          <Callout variant={verificare.fel === "necunoscut" || verificare.fel === "fara_serviciu" ? "warning" : "danger"} icon={AlertTriangle}
            title={verificare.fel === "credentiale" ? "GP webpay a respins cheile salvate"
              : verificare.fel === "oprita" ? "Cheile salvate sunt respinse"
                : verificare.fel === "fara_serviciu" ? "Serviciul web GP webpay nu e pornit pentru contul tău"
                  : "Nu am putut verifica"}>
            {verificare.mesaj}
          </Callout>
        )}
      </Sectiune>

      <Sectiune pas={3} titlu="Banii și comenzile" descriere={`Ce face Edinio singur și ce rămâne de făcut în ${PORTAL_GPWEBPAY}.`}>
        <Callout variant="info" title="Edinio află starea fiecărei plăți de la bancă">
          Când clientul se întoarce în magazin, Edinio verifică răspunsul semnat al băncii. Cu serviciul web pornit, întreabă și
          singur banca până află ce s-a întâmplat cu fiecare plată, deci o plată făcută de un client care a închis pagina devine
          plătită de regulă în cel mult zece minute. Din pagina comenzii poți întreba pe loc, cu „{BUTON_VERIFICA_GPWEBPAY}”.
        </Callout>
        <p className="text-sm text-muted-foreground">
          Toată plata se rambursează din pagina comenzii; o parte, din {PORTAL_GPWEBPAY}. Comanda trece la „Rambursată” când
          banca arată toți banii întorși. La comandă, metoda apare ca „{GPWEBPAY_TITLU_IMPLICIT}”. Numele și ordinea metodelor
          se schimbă din{" "}
          <Link href="/dashboard/settings?sectiune=plati" className="font-medium text-foreground underline underline-offset-2">Setări, Metode de plată</Link>.
        </p>
      </Sectiune>

      {eroare && !eroare.camp && (
        <Callout variant="danger" icon={AlertTriangle} title="Nu s-a salvat">{eroare.mesaj}</Callout>
      )}

      {configurat && (
        <ZonaDeconectare descriere={`Șterge datele ${NUME_GPWEBPAY} din Edinio. Plățile deja încasate rămân neatinse.`}>
          <ButonDeconectare
            nume={NUME_GPWEBPAY}
            cePierzi={`Numărul de comerciant, cheia privată, parola ei și certificatul GP webpay se șterg din Edinio, deci cumpărătorii nu mai pot plăti prin ${NUME_GPWEBPAY}. Fără ele, Edinio nu mai află nici ce s-a întâmplat cu plățile începute, nici dacă întorci bani din ${PORTAL_GPWEBPAY}, și nu mai poate rambursa din pagina comenzii. Plățile deja încasate rămân neatinse. Ca să te întorci, scrii din nou datele de la bancă.`}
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
            <DialogTitle>Ai plăți {NUME_GPWEBPAY} în drum</DialogTitle>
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
