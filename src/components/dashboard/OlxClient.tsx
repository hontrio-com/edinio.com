"use client";

import { useCallback, useEffect, useState, useTransition, useRef } from "react";
import { EtichetaStare, type TonEticheta } from "@/components/ui/eticheta-stare";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, Loader2, RefreshCw, Check, X, CircleCheck, Clock, CircleX, Plug, Tag, ExternalLink, AlertTriangle, Search, Ban, Play, Trash2, ShoppingBag, ShoppingCart, MapPin, Image as ImageIcon, ArrowRight, KeyRound } from "lucide-react";
import { suggestOlxCityFromShop, suggestOlxLocationByCoords, reincearcaOlxOprite,
  startOlxOAuth, disconnectOlx, saveOlxSettings, publishAllOlx, getOlxAdverts,
  publishOlxProduct, deactivateOlxProduct, activateOlxProduct, deleteOlxAdvert, finishOlxAdvert,
  buyOlxAdvertPacket, searchCities, getCityDistricts,
  type OlxStatus, type OlxAdvertRow,
} from "@/lib/actions/olx.actions";
import type { OlxCity, OlxDistrict } from "@/lib/olx/types";
import Image from "next/image";
import { GpsrSettings } from "./GpsrSettings";
import { MediaPicker } from "@/components/media/MediaPicker";
import {
  getOlxLogosAnunt, puneOlxLogoAnunt, stergeOlxLogoAnunt,
} from "@/lib/actions/olx-cont.actions";
import { cn } from "@/lib/utils/cn";
import { cePachetAnunt, incheieIntentia, intentiaPentru } from "@/lib/olx/intentie-de-cumparare";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout, GrupCallout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Switch } from "@/components/ui/switch";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { ZonaDeconectare } from "@/components/dashboard/integrare/PaginaIntegrare";
import { CardStatistica } from "@/components/dashboard/CardStatistica";
import { Paginatie } from "@/components/dashboard/Paginatie";
import { marimeaRandului } from "@/lib/dashboard/cifra-pe-un-rand";
import OlxConflicte from "./OlxConflicte";
import OlxSanatatePanel from "./OlxSanatate";
import { selectCls } from "@/lib/ui";
import { OlxCategoryMapper } from "./OlxCategoryMapper";
import { OlxAccountPanel } from "./OlxAccountPanel";
import { OlxMessenger } from "./OlxMessenger";
import { OlxImport } from "./OlxImport";
import { DoarCitireFara, useAreVoie } from "@/components/dashboard/CalitateaMea";
import { NOTA_ADMINISTRARE_INTEGRARE } from "@/lib/integrari/nota-administrare";

/*
  ⚠ NU E UN BLOC DE CERINTE, SI DE-AIA NU E GALBEN. OLX nu cere nicio cheie de la
  comerciant: conectarea e o autorizare la ei, dintr-o apasare. Cele trei randuri
  spun ce capata dupa ea, iar galbenul ar fi insemnat „ceva e in neregula" pe un
  ecran unde nu e nimic in neregula.

  Erau trei buline cu bifa desenata subtire, intr-o coloana ingusta si centrata.
*/
const CE_PRIMESTI: { titlu: string; text: string }[] = [
  {
    titlu: "Produsele pleacă pe OLX ca anunțuri",
    text: "Fiecare produs dintr-o categorie mapată își capătă anunțul lui pe OLX.ro.",
  },
  {
    titlu: "Stocul și prețul se actualizează singure",
    text: "Când le schimbi în magazin, schimbarea pleacă mai departe către anunț.",
  },
  {
    titlu: "Pachete și promovări direct din panou",
    text: "Se plătesc din creditul contului tău OLX, fără să mai treci pe olx.ro.",
  },
];

/** Ce bucata a paginii randeaza ecranul: fiecare fila a paginii OLX are una. */
export type ParteOlx = "prezentare" | "anunturi" | "categorii" | "mesaje" | "cont" | "setari";

/**
 * ⚠ `parte` (15.11.2026): pagina e pe file (`FileMarketplace`), ca la eMAG, Trendyol si About You. Fiecare
 * fila cere din ecranul asta bucata ei; contul (numele, felul de vanzator) a urcat in antetul paginii.
 * Neconectat, nu exista file: ecranul arata conectarea, oricare ar fi `parte`.
 */
export function OlxClient({
  businessId, status, adverts, advertsTotal, advertsPagini, advertsDeLa, advertsError, categories, parte,
}: {
  businessId: string;
  status: OlxStatus | null;
  parte: ParteOlx;
  /** PRIMA pagină a tabelului, randată pe server. Restul le cere `AdvertTable`. */
  adverts: OlxAdvertRow[];
  /** Câte anunțuri are magazinul în total, numărate în bază. */
  advertsTotal: number;
  advertsPagini: number;
  /** Indicele primului rând al paginii, numărat de la 0. Din el se scrie rezumatul barei. */
  advertsDeLa: number;
  /** Lista n-a putut fi citita. Se spune, in loc sa se arate un tabel gol linistitor. */
  advertsError?: string | null;
  categories: string[];
}) {
  const [busy, startBusy] = useTransition();
  /* Conectarea contului e a celui care administreaza integrarile (etapa E8); managerul vede doar ce ar aduce. */
  const administreaza = useAreVoie("integrari.administreaza");

  useEffect(() => {
    /* ⚠ O singura data: fiecare fila montata are ecranul ei, iar mesajul ar fi iesit de cateva ori. */
    if (parte !== "prezentare") return;
    const p = new URLSearchParams(window.location.search).get("olx");
    if (!p) return;
    if (p === "connected") toast.success("Cont OLX conectat.");
    else if (p === "norefresh") toast.error("Reconectează-te și acceptă accesul.");
    else if (p === "error") toast.error("Conectarea OLX a eșuat. Încearcă din nou.");
    else if (p === "canal_easysales") {
      toast.error("OLX e declarat ca vândut prin easySales. Un canal se vinde fie direct, fie prin easySales: scoate-l întâi din lista easySales.");
    }
    else if (p === "cont_folosit") {
      toast.error("Acest cont OLX este deja conectat la alt magazin Edinio sau nu l-am putut verifica. Un cont poate fi legat de un singur magazin; deconectează-l întâi din celălalt sau scrie-ne la suport.");
    }
    /*
     * ⚠ „S-a autorizat la OLX, dar n-am putut salva" NU e acelasi lucru cu „autorizarea a
     * esuat". Codul de autorizare e de unica folosinta si a fost deja consumat, deci omul trebuie
     * sa reia TOT dansul — iar mesajul trebuie sa-i spuna asta, nu sa-l lase sa creada ca a gresit
     * el ceva.
     */
    else if (p === "save_failed") {
      toast.error("Autorizarea la OLX a mers, dar nu am putut salva conexiunea. Apasă din nou pe conectare.");
    }
    window.history.replaceState({}, "", "/dashboard/features/olx");
  }, [parte]);

  if (!status) {
    return (
      <Callout variant="danger" icon={AlertTriangle} className="max-w-3xl">
        Nu am putut încărca starea. Reîncarcă pagina.
      </Callout>
    );
  }

  if (!status.configured) {
    return (
      <EmptyState icon={Clock} title="Disponibil în curând">
        Integrarea OLX se activează în curând pentru magazinul tău. Revino mai târziu.
      </EmptyState>
    );
  }

  if (!status.connected) {
    return (
      /*
        ⚠ MARGINIT LA `max-w-3xl`, desi pagina e pe tot ecranul. Restul paginii are
        nevoie de latime (lista de anunturi si maparea categoriilor), dar un singur
        buton intins pe 1900px nu e mai usor de gasit, ci mai greu.
      */
      <Panel step={1} title="Conectează contul OLX" className="max-w-3xl p-5">
        <p className="text-sm text-muted-foreground">
          Te trimitem pe OLX.ro ca să autorizezi Edinio. N-ai de completat nicio cheie: legătura se
          face cu chiar contul tău de acolo, iar tu urmărești apoi fiecare anunț dintr-un singur loc.
        </p>
        <ul className="grid gap-x-10 gap-y-3.5 sm:grid-cols-2">
          {CE_PRIMESTI.map((p) => (
            <li key={p.titlu} className="flex gap-2.5">
              {/*
                ⚠ CHIAR BIFA DE PE CARDURILE DE PRET ale site-ului de prezentare,
                cerută de el pe 22.09.2026: `h-4 w-4`, `strokeWidth={2.5}`, verde.
                Vezi `PricingSection.tsx`. Verdele e acelasi simbol in amandoua
                locurile: site-ul scrie `VERDE_CITIBIL`, care e `var(--primary)`,
                adica exact ce da `text-primary` aici.

                ⚠ Cea dinainte era `h-4` cu grosimea implicita (2), adica o bifa mai
                subtire decat a lui. Se vedea alaturi.
              */}
              <Check className="mt-[3px] h-4 w-4 flex-shrink-0 text-primary" strokeWidth={2.5} />
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-foreground">{p.titlu}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
        {!administreaza && <p className="text-xs text-muted-foreground">{NOTA_ADMINISTRARE_INTEGRARE}</p>}
        {administreaza && <Button
          onClick={() => startBusy(async () => {
            let res: Awaited<ReturnType<typeof startOlxOAuth>>;
            try {
              res = await startOlxOAuth(businessId);
            } catch {
              /* ⚠ Doar cere adresa de autorizare. Nu se schimba nimic, nici la noi, nici la OLX. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu s-a putut deschide conectarea la OLX. "
                + "Nu s-a schimbat nimic, deci poti incerca din nou linistit.",
                { duration: 12000 },
              );
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            window.location.href = res.url;
          })}
          disabled={busy}
        >
          {busy ? <><Loader2 className="animate-spin" /> Se deschide OLX...</> : <><Plug /> Conectează OLX</>}
        </Button>}
      </Panel>
    );
  }

  return (
    <ConnectedDashboard
      businessId={businessId} status={status} adverts={adverts}
      advertsTotal={advertsTotal} advertsPagini={advertsPagini} advertsDeLa={advertsDeLa}
      advertsError={advertsError} categories={categories} parte={parte} />
  );
}

function EmptyState({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <Panel className="max-w-3xl p-8 text-center">
      <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-6 w-6" /></div>
      <h2 className="mb-2 text-lg font-bold text-foreground">{title}</h2>
      <div className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">{children}</div>
    </Panel>
  );
}

function ConnectedDashboard({
  businessId, status, adverts, advertsTotal, advertsPagini, advertsDeLa, advertsError, categories, parte,
}: {
  businessId: string; status: OlxStatus; adverts: OlxAdvertRow[]; parte: ParteOlx;
  advertsTotal: number; advertsPagini: number; advertsDeLa: number;
  advertsError?: string | null; categories: string[];
}) {
  const router = useRouter();
  const [syncing, startSync] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [showConflicte, setShowConflicte] = useState(false);

  const c = status.counts;

  // Poll while the queue drains so counts + statuses refresh without a reload.
  useEffect(() => {
    /* ⚠ Doar fila „Prezentare”: fiecare fila montata ar fi pornit ceasul ei, adica reincarcari inmultite. */
    if (parte !== "prezentare") return;
    if (c.queued <= 0) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [c.queued, router, parte]);

  /*
    ═══ CIFRELE ═══

    ⚠ ACELASI `CardStatistica` ca la Panou, Oferte, Statistici si Trendyol, cerut
    de el pe 22.09.2026. Erau patru cutii desenate aici, cu bulina colorata si
    cifra la 24px: semanau cu cardurile casei fara sa fie ele, deci se retusau
    separat si divergeau.

    ⚠ `limited` NU E AICI, dinadins. E o EXCEPTIE („anunturile astea exista, dar
    nu se vad"), nu o statistica, si ramane un `Callout` sub cifre, langa cele
    doua iesiri din ea. Pusa intre carduri, ar fi aratat ca inca o numaratoare.

    ⚠ Explicatiile sunt scrise din interogarile din `getOlxStatus`, nu din ce pare.
  */
  const cifre = [
    {
      label: "Anunțuri", value: c.published, icon: Tag,
      explicatie: "Câte anunțuri ține Edinio pentru magazinul tău, în orice stare: și cele active, și cele în moderare, respinse sau expirate.",
    },
    {
      label: "Active", value: c.active, icon: CircleCheck,
      explicatie: "Anunțurile pe care OLX le arată acum cumpărătorilor.",
    },
    {
      label: "În așteptare", value: c.pending, icon: Clock,
      explicatie: "Anunțurile trimise la OLX care așteaptă moderarea sau plata lor. Până trec, nu se văd.",
    },
    {
      label: "Respinse", value: c.rejected, icon: CircleX,
      explicatie: "Anunțurile refuzate, blocate sau șterse de OLX, plus cele la care trimiterea a dat eroare. Motivul se vede pe fiecare rând, în fila Anunțuri.",
    },
  ];
  const marimeCifre = marimeaRandului(cifre.map((x) => x.value));

  /*
    ⚠ FARA CASUTA CENUSIE A BROWSERULUI: intrebarea o pune `ButonDeconectare`, in
    fereastra casei. Doua intrebari una peste alta se invata sa se apese fara citire.
  */
  const deconecteaza = () => startDisconnect(async () => {
    let res: Awaited<ReturnType<typeof disconnectOlx>>;
    try {
      res = await disconnectOlx(businessId);
    } catch {
      /*
       * ⚠ AICI REINCERCAREA CHIAR E SIGURA, si se spune, tocmai fiindca la
       * celelalte deconectari nu e.
       *
       * `disconnectOlx` nu vorbeste deloc cu OLX: anunturile raman la ei, cum
       * scrie si in fereastra de confirmare. Iar ordinea ei e aleasa anume: intai
       * SCRIE ca e deconectat, si abia daca asta intra sterge coada si anunturile.
       * Cel mai rau caz ramane deci un cont ramas conectat, nu unul pe jumatate.
       */
      toast.error(
        "Nu am primit raspuns de la server, deci nu stim daca deconectarea s-a "
        + "salvat. Reimprospateaza pagina: daca inca arata conectat, poti apasa "
        + "din nou fara grija, iar la OLX nu s-a atins nimic.",
        { duration: 12000 },
      );
      router.refresh();
      return;
    }
    if ("error" in res) { toast.error(res.error); return; }
    toast.success("OLX deconectat.");
    router.refresh();
  });

  /* Reconectarea, din randul „Reconectează contul OLX” al listei „De făcut”. */
  const reconecteaza = () => startSync(async () => {
            let res: Awaited<ReturnType<typeof startOlxOAuth>>;
            try {
              res = await startOlxOAuth(businessId);
            } catch {
              /* ⚠ Aceeasi actiune ca la conectare, din bannerul de sesiune expirata. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu s-a putut deschide conectarea la OLX. "
                + "Nu s-a schimbat nimic, deci poti incerca din nou linistit.",
                { duration: 12000 },
              );
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            window.location.href = res.url;
  });

  /* „Publică tot”, din fila Anunturi. */
  const publicaTot = () => startSync(async () => {
            let res: Awaited<ReturnType<typeof publishAllOlx>>;
            try {
              res = await publishAllOlx(businessId);
            } catch {
              /* ⚠ Baga produsele mapate in coada de publicare spre OLX. Nu stim cate au apucat sa intre. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu stim cate produse au intrat la publicare. "
                + "Pagina se reincarca: uita-te la coada inainte sa apesi din nou.",
                { duration: 12000 },
              );
              router.refresh();
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            /*
             * ⚠ CE S-A SARIT SE SPUNE, nu se tace. „Publică tot" nu invie anunturile pe care
             * omul le-a sters dinadins — dar daca numarul ar tace despre ele, el ar crede ca
             * pleaca si alea si s-ar mira mai tarziu ca nu apar.
             */
            const coada = res.queued > 0
              ? `${res.queued} produse adăugate la publicare.`
              : "Niciun produs mapat de publicat.";
            const sarite = res.sarite > 0
              ? ` ${res.sarite} ${res.sarite === 1 ? "anunț a fost șters" : "anunțuri au fost șterse"} de tine și nu se republică`
                + " automat: publică-le individual dacă le vrei înapoi."
              : "";
            toast.success(coada + sarite);
            router.refresh();
  });

  /* Lucrarile oprite, din randul lor al listei „De făcut”. */
  const reiaOprite = () => startSync(async () => {
            let res: Awaited<ReturnType<typeof reincearcaOlxOprite>>;
            try {
              res = await reincearcaOlxOprite(businessId);
            } catch {
              /* ⚠ Repune la lucru ce s-a oprit. Nu stim cate s-au reluat. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu stim daca lucrarile oprite s-au reluat. "
                + "Pagina se reincarca: uita-te la panoul de sanatate inainte sa apesi din nou.",
                { duration: 12000 },
              );
              router.refresh();
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            toast.success(res.reluate > 0
              ? `${res.reluate} ${res.reluate === 1 ? "lucrare reluată" : "lucrări reluate"}. Se procesează în câteva minute.`
              : "Nu mai era nimic oprit.");
            router.refresh();
  });

  /* ═══ FILELE CU O SINGURA BUCATA ═══ */
  if (parte === "categorii") {
    return <OlxCategoryMapper businessId={businessId} categories={categories} initialMap={status.categoryMap} />;
  }
  if (parte === "mesaje") {
    /* Buyer messages (OLX-style messenger) */
    return <OlxMessenger businessId={businessId} />;
  }
  if (parte === "cont") {
    return (
      <div className="space-y-4">
      {/*
        Account / monetization.

        ⚠ NU MAI PRIMESTE LISTA TABELULUI. Tabelul aduce de azi o pagina de cincizeci, iar
        „Promovează un anunț" are nevoie de TOATE anunturile ajunse la OLX, nu de pagina care se
        intampla sa fie deschisa. Panoul si-o cere singur, la deschiderea acordeonului. Vezi
        `getOlxAnunturiVii`.
      */}
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE}>
        <OlxAccountPanel businessId={businessId} />
      </DoarCitireFara>
      </div>
    );
  }

  if (parte === "anunturi") {
    return (
      <div className="space-y-4">
        {/*
          ⚠ „PUBLICĂ TOT” STA CHIAR DEASUPRA ANUNȚURILOR (15.11.2026). Statea in cartonasul contului, sus pe
          pagina; cu pagina pe file, locul lui e langa lista pe care o umple.
        */}
        <Panel className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Publică pe OLX</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Toate produsele din categoriile legate pleacă la publicare. Cele șterse de tine pe OLX nu se republică singure.
            </p>
          </div>
          <Button onClick={publicaTot} disabled={syncing || !status.ready}>
            {syncing ? <Loader2 className="animate-spin" /> : <RefreshCw />} Publică tot
          </Button>
        </Panel>

      {/*
        ⚠ ANUNȚURILE DE DINAINTE DE EDINIO (etapa 16).

        Reconcilierea adoptă singură doar anunțurile care poartă `external_id` = produsul Edinio.
        Cine folosea OLX înainte n-are așa ceva pe niciun anunț, iar fără ecranul ăsta singura lui
        ieșire era să publice din nou din Edinio: două anunțuri vii pentru același produs, unul cu
        istoricul și mesajele, altul nou și gol.

        ⚠ Se scanează la cerere, nu la încărcarea paginii: citirea contului lor durează și nu are
        de ce să pornească singură de fiecare dată când intră cineva pe panou.
      */}
      <OlxImport businessId={businessId} onImportat={() => router.refresh()} />

      {/* Advert table */}
      {advertsError && (
        <Callout variant="danger" icon={AlertTriangle}>
          {advertsError} Tabelul de mai jos e gol fiindcă n-am putut citi, nu fiindcă n-ai anunțuri.
        </Callout>
      )}
      <AdvertTable
        businessId={businessId} anunturiInitiale={adverts} totalInitial={advertsTotal}
        paginiInitiale={advertsPagini} deLaInitial={advertsDeLa} inCoada={c.queued}
        ready={status.ready}
      />
      </div>
    );
  }

  if (parte === "setari") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE}>
      <div className="space-y-4">
        <OlxSettings businessId={businessId} status={status} onSaved={() => router.refresh()} />
      {/*
        ⚠ Sub setările OLX, dar NU o setare de OLX: aceleași date le cer și eMAG, și About You.
        Se arată aici fiindcă aici e comerciantul când conectează primul marketplace — iar textul
        panoului spune limpede că valorile se folosesc pe toate canalele.
      */}
        <DoarCitireFara cerinta="setari.legal.editeaza" nota={null}>
          <GpsrSettings businessId={businessId} />
        </DoarCitireFara>

        {/* ⚠ Cartonasul „Conectat la OLX” (numele, felul de vanzator) a urcat in antetul paginii; deconectarea
            sta aici, la final, departe de lucrurile de zi cu zi. Intrebarea o pune `ButonDeconectare`. */}
        <ZonaDeconectare
          descriere={`Contul ${status.olxUserName ?? "OLX"} (${status.advertiserType === "business" ? "firmă" : "persoană fizică"}). Anunțurile rămân pe OLX.`}
        >
          <ButonDeconectare
            nume="OLX"
            cePierzi="Legătura cu contul tău OLX se șterge din Edinio, împreună cu rândurile locale ale anunțurilor și cu tot ce aștepta în coada de sincronizare. Anunțurile rămân pe OLX, neatinse, dar Edinio nu le mai poate trimite prețul și stocul."
            pending={disconnecting}
            onConfirma={deconecteaza}
          />
        </ZonaDeconectare>
      </div>
      </DoarCitireFara>
    );
  }

  /* ═══ FILA „PREZENTARE” ═══ */
  return (
    /* ⚠ `space-y-4`, ca la Trendyol: acelasi ritm pe toate ecranele de marketplace. */
    <div className="space-y-4">
      {c.queued > 0 && (
        /*
          ⚠ ROTITA RAMANE ROTITA. `Callout` isi deseneaza iconita cu clase fixe, deci
          nu o poate invarti; pusa aici, in corp, spune mai departe ca lucrarea chiar
          se misca — singurul lucru pe care blocul asta il are de spus.
        */
        <Callout variant="info">
          <div className="flex items-start gap-3">
            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-info" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Se publică {c.queued} {c.queued === 1 ? "produs" : "produse"} pe OLX…</p>
              <p className="text-xs text-muted-foreground">Se procesează automat, câteva pe minut. Poți rămâne pe pagină: statusul se actualizează singur.</p>
            </div>
          </div>
        </Callout>
      )}

      {/*
        ═══ „DE FĂCUT ÎN CONTUL OLX” (15.11.2026) ═══

        Aceeasi lista ca la eMAG (forma aleasa de proprietar): ce cere o mana de la comerciant, intr-o
        singura carte, cu titlul la imperativ si butonul pe rand. Nu se arata deloc cand nu e nimic.
        ⚠ Banda „Se publică…” (rotita) sta INAINTEA ei si in afara ei: e o stare care se misca singura,
        nu un lucru de facut.
      */}
      {/*
        ⚠ „ÎN COADĂ" ȘI „OPRITĂ" NU SUNT ACELAȘI LUCRU (31.08.2026).

        Numărul de mai sus le lua pe toate, iar peste lucrări oprite rotița se învârtea la
        nesfârșit deasupra unei cozi în care nu se mai mișca nimic. Ecranul mințea, cu cea mai
        liniștitoare față cu putință — iar omul aștepta zile în șir ceva ce nu avea să se întâmple.

        ⚠ Cauza cea mai obișnuită e sesiunea expirată, iar aceea se repară singură la reconectare.
        Butonul e pentru celelalte: o pană lungă la ei, o limitare de o zi.
      */}
      {/*
        ⚠ DOUĂ ANUNȚURI PENTRU ACELAȘI PRODUS: ALEGE OMUL (01.09.2026).

        `external_id` n-are constrângere de unicitate la OLX, iar Edinio chiar a avut o fereastră
        în care un `POST` reușit urmat de o interogare anti-duplicat picată ducea la un al doilea.
        Când produsul e vandabil, „care dintre ele e cel bun?" n-are răspuns tehnic: unul poate
        purta istoricul, mesajele și o promovare plătită. Publicarea stă până alege el.
      */}
      <GrupCallout
        titlu="De făcut în contul OLX"
        descriere="Lucrurile care așteaptă o mână de la tine."
        numar={(n) => `${n} de rezolvat`}
      >
        {status.needsReconnect && (
          <Callout
            variant="danger"
            icon={KeyRound}
            title="Reconectează contul OLX"
            action={
              <Button size="sm" onClick={reconecteaza} disabled={syncing}>
                Reconectează
              </Button>
            }
          >
            Sesiunea OLX a expirat. Până reconectezi, anunțurile nu se mai sincronizează.
          </Callout>
        )}
        {!status.ready && status.readinessError && !status.needsReconnect && (
          <Callout
            variant="warning"
            icon={AlertTriangle}
            title={status.readinessError}
            action={
              <a href="#setari" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                Deschide setările
                <ArrowRight data-icon="inline-end" />
              </a>
            }
          >
            Până atunci nu se publică nimic pe OLX.
          </Callout>
        )}
        {c.conflicte > 0 && (
          <Callout
            variant="danger"
            icon={AlertTriangle}
            title={c.conflicte === 1
              ? "Alege anunțul bun pentru un produs"
              : `Alege anunțul bun pentru ${c.conflicte} produse`}
            action={
              <Button variant="outline" size="sm" onClick={() => setShowConflicte((v) => !v)}>
                {showConflicte ? "Ascunde" : "Alege"}
              </Button>
            }
          >
            {c.conflicte === 1 ? "Are două anunțuri pe OLX." : "Au câte două anunțuri pe OLX."}{" "}
            Publicarea lor e oprită până alegi pe care îl păstrezi; celălalt se retrage.
            {showConflicte && (
              <div className="mt-3">
                <OlxConflicte businessId={businessId} total={c.conflicte} onRezolvat={() => router.refresh()} />
              </div>
            )}
          </Callout>
        )}
        {c.oprite > 0 && (
          <Callout
            variant="warning"
            icon={AlertTriangle}
            title={`Reia ${c.oprite} ${c.oprite === 1 ? "lucrare oprită" : "lucrări oprite"}`}
            action={
              <Button size="sm" disabled={syncing} onClick={reiaOprite}>
                {syncing ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reîncearcă
              </Button>
            }
          >
            S-au oprit după mai multe încercări eșuate. Modificările de preț și stoc din ele nu au ajuns la OLX.
          </Callout>
        )}
        {/*
          ⚠ „Limited" era un fund de sac: îi spuneam doar să cumpere. Dacă nu voia, anunțul rămânea
          acolo, numărat, pentru totdeauna. `finish` îl mută în „încheiate" la ei — nu e o ștergere,
          istoricul rămâne, și îl poate reactiva mai târziu cumpărând un pachet.
        */}
        {c.limited > 0 && (
          <Callout
            variant="warning"
            icon={ShoppingBag}
            title={c.limited === 1
              ? "Activează un anunț ajuns la limita gratuită"
              : `Activează ${c.limited} anunțuri ajunse la limita gratuită`}
            action={
              <a href="#cont" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                Vezi pachetele
                <ArrowRight data-icon="inline-end" />
              </a>
            }
          >
            Au atins limita de anunțuri gratuite în categoria lor. Cumpără un pachet din fila „Cont OLX”, sau
            închide-le din fila Anunțuri, dacă nu vrei să plătești acum.
          </Callout>
        )}
      </GrupCallout>

      {/*
        ⚠ Sănătatea stă SUS, deasupra numerelor de anunțuri. Alea spun cum arată catalogul; asta
        spune dacă mașinăria care îl duce acolo mai merge — și numai a doua e o veste.
      */}
      <DoarCitireFara cerinta="integrari.administreaza" nota={null}>
        <OlxSanatatePanel businessId={businessId} />
      </DoarCitireFara>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cifre.map((x) => (
          <CardStatistica
            key={x.label}
            marime={marimeCifre}
            icon={x.icon}
            label={x.label}
            value={x.value}
            explicatie={x.explicatie}
            empty={x.value === 0}
          />
        ))}
      </div>
    </div>
  );
}

function OlxSettings({ businessId, status, onSaved }: { businessId: string; status: OlxStatus; onSaved: () => void }) {
  const [saving, startSave] = useTransition();
  const [advertiserType, setAdvertiserType] = useState(status.advertiserType);
  const [cityId, setCityId] = useState<number | undefined>(status.cityId);
  const [cityName, setCityName] = useState(status.cityName ?? "");
  const [sugestie, setSugestie] = useState<{ oras: string; potriviri: OlxCity[] } | null>(null);

  /* Sugestia se cere o singură dată, la deschiderea setărilor, și numai dacă n-are deja localitate. */
  useEffect(() => {
    if (status.cityId) return;
    let anulat = false;
    void suggestOlxCityFromShop(businessId).then((r) => {
      if (anulat || "error" in r || r.oras === null) return;
      setSugestie({ oras: r.oras, potriviri: r.potriviri });
    });
    return () => { anulat = true; };
  }, [businessId, status.cityId]);
  const [districtId, setDistrictId] = useState<number | undefined>(status.districtId);
  const [districts, setDistricts] = useState<OlxDistrict[]>([]);
  const [contactName, setContactName] = useState(status.contactName ?? "");
  const [contactPhone, setContactPhone] = useState(status.contactPhone ?? "");
  const [courier, setCourier] = useState(status.courierEnabled);
  const [autoSync, setAutoSync] = useState(status.autoSync);
  const [autoExtend, setAutoExtend] = useState(status.autoExtend);

  // City autocomplete
  const [cityQuery, setCityQuery] = useState("");
  const [cityResults, setCityResults] = useState<OlxCity[]>([]);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generatieCautare = useRef(0);

  useEffect(() => {
    if (!cityId) return;
    let cancelled = false;
    getCityDistricts(businessId, cityId).then((r) => { if (!cancelled) setDistricts("error" in r ? [] : r.districts); });
    return () => { cancelled = true; };
  }, [businessId, cityId]);

  function onCityQuery(q: string) {
    setCityQuery(q);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (q.trim().length < 2) { generatieCautare.current++; setCityResults([]); return; }
    setSearching(true);
    // `clearTimeout` anuleaza doar un temporizator IN ASTEPTARE, nu o cerere
    // deja plecata. Fara numarul de generatie, raspunsul lent pentru „buc"
    // sosea dupa cel pentru „bucuresti" si il suprascria — omul vedea orase
    // care nu corespund cu ce scrisese.
    const a_mea = ++generatieCautare.current;
    searchTimer.current = setTimeout(async () => {
      const res = await searchCities(businessId, q);
      if (a_mea !== generatieCautare.current) return;
      setCityResults("error" in res ? [] : res.cities);
      setSearching(false);
    }, 350);
  }

  function pickCity(city: OlxCity) {
    setCityId(city.id);
    setCityName(city.name);
    setCityQuery("");
    setCityResults([]);
    setDistrictId(undefined);
  }

  /*
    ⚠ COORDONATELE VIN DE LA BROWSER, la apăsarea omului. Edinio nu ține nicăieri latitudinea
    magazinului: coloanele `businesses.lat`/`lng` există în schemă, dar nimic nu le scrie. Deci
    singura sursă adevărată de punct pe hartă e chiar browserul lui, cu permisiunea lui.

    ⚠ Ruta OLX `/locations` dă și CARTIERUL, nu doar orașul — iar la București un anunț fără sector
    se vede mult mai prost. Căutarea după nume nu poate da asta.
  */
  const [cautaPunct, setCautaPunct] = useState(false);
  function dupaCoordonate() {
    if (!navigator.geolocation) {
      toast.error("Browserul tău nu poate da poziția. Caută localitatea după nume.");
      return;
    }
    setCautaPunct(true);
    navigator.geolocation.getCurrentPosition(
      (poz) => {
        void suggestOlxLocationByCoords(businessId, poz.coords.latitude, poz.coords.longitude)
          .then((r) => {
            setCautaPunct(false);
            if ("error" in r) { toast.error(r.error); return; }
            if ("gasit" in r) { toast.info("OLX nu are nicio localitate pentru punctul ăsta."); return; }
            pickCity(r.oras);
            if (r.cartier?.id != null) setDistrictId(r.cartier.id);
            toast.success(r.cartier?.name
              ? `Am găsit ${r.oras.name}, ${r.cartier.name}.`
              : `Am găsit ${r.oras.name}.`);
          });
      },
      () => {
        setCautaPunct(false);
        toast.error("Nu am primit poziția. Caută localitatea după nume.");
      },
      { timeout: 10_000 },
    );
  }

  return (
    <Panel title="Setări anunțuri OLX" className="p-5">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Tip vânzător">
          <select aria-label="Tip vânzător" value={advertiserType} onChange={(e) => setAdvertiserType(e.target.value as "private" | "business")} className={selectCls}>
            <option value="private">Persoană fizică</option>
            <option value="business">Firmă</option>
          </select>
        </Field>

        <Field label="Localitate" required className="relative">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              value={cityQuery || cityName}
              onChange={(e) => onCityQuery(e.target.value)}
              placeholder="Caută orașul..."
            />
            {searching && <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
          </div>
          {/*
            ⚠ SUGESTIA E FOLOSITĂ, NU DOAR SCRISĂ (01.09.2026). Magazinul are `store_city` de la
            înregistrare, iar ecranul îi cerea omului să caute din nou — a doua oară aceeași
            întrebare, tocmai la pasul unde oricine se plictisește și alege primul lucru din listă.

            ⚠ Rămâne o SUGESTIE. Adresa magazinului poate fi un depozit, iar anunțurile pot trebui
            puse în alt oraș. Se arată și se confirmă; nu se scrie singură.
          */}
          {!cityId && sugestie && sugestie.potriviri.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 px-2.5 py-2">
              <span className="text-[11px] text-muted-foreground">
                Magazinul tău e în {sugestie.oras}:
              </span>
              {sugestie.potriviri.slice(0, 3).map((c) => (
                <Button key={c.id} size="sm" variant="outline" onClick={() => pickCity(c)}>
                  {c.name}
                </Button>
              ))}
            </div>
          )}
          <Button
            size="sm" variant="ghost" className="mt-1.5" disabled={cautaPunct}
            onClick={dupaCoordonate}
          >
            {cautaPunct
              ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Caut…</>
              : <><MapPin className="h-3.5 w-3.5" /> Detectează după poziția mea</>}
          </Button>
          {cityResults.length > 0 && (
            <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-border bg-popover shadow-lg">
              {cityResults.map((city) => (
                <button key={city.id} onClick={() => pickCity(city)}
                  className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted">
                  <span className="text-sm text-foreground">{city.name}</span>
                  {city.county && <span className="text-xs text-muted-foreground">jud. {city.county}</span>}
                </button>
              ))}
            </div>
          )}
        </Field>

        {districts.length > 0 && (
          <Field label="Cartier (opțional)">
            <select aria-label="Cartier" value={districtId ?? ""} onChange={(e) => setDistrictId(e.target.value ? Number(e.target.value) : undefined)} className={selectCls}>
              <option value="">Fără cartier</option>
              {districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
        )}

        <Field label="Nume de contact" required><Input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="numele afișat pe anunț" /></Field>
        <Field label="Telefon de contact" required><Input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="07xxxxxxxx" /></Field>
      </div>

      {/*
        ⚠ COMUTATOARE, NU BIFE. Cele trei hotarari de mai jos sunt aceleasi ca la
        „Mediu de test" de la curieri si ca la Trendyol, iar acolo casa foloseste
        `Switch`. Trei `<input type="checkbox">` desenate de mana, cu eticheta lor
        de doua cuvinte, nu se potriveau cu nimic altceva din panou — si niciunul
        nu spunea CE face, pe un ecran unde fiecare dintre ele umbla la anunturi
        care se vad public.
      */}
      <RandDeComutator
        titlu="Livrare prin OLX"
        text="Anunțurile pleacă marcate cu OLX Livrare, deci cumpărătorul poate comanda cu livrare prin ei."
        pornit={courier}
        comuta={setCourier}
      />
      <RandDeComutator
        titlu="Sincronizare automată"
        text="Când schimbi prețul sau stocul unui produs în magazin, schimbarea pleacă singură către anunțul lui de pe OLX."
        atentie={!autoSync
          ? "Cu ea stinsă, modificările nu mai intră în coadă. Retragerea de la ștergerea unui produs pleacă oricum."
          : undefined}
        pornit={autoSync}
        comuta={setAutoSync}
      />
      <RandDeComutator
        titlu="Reînnoire automată"
        text="Anunțurile aproape de expirare se prelungesc singure, ca să nu cadă din listă fără să afli."
        pornit={autoExtend}
        comuta={setAutoExtend}
      />

      <div className="flex justify-end">
        <Button
          size="lg"
          onClick={() => startSave(async () => {
            if (!cityId) { toast.error("Alege localitatea."); return; }
            if (!contactName.trim()) { toast.error("Completează numele de contact."); return; }
            if (!contactPhone.trim()) { toast.error("Completează telefonul de contact."); return; }
            const district = districts.find((d) => d.id === districtId);
            let res: Awaited<ReturnType<typeof saveOlxSettings>>;
            try {
              res = await saveOlxSettings(businessId, {
                advertiser_type: advertiserType,
                city_id: cityId, city_name: cityName,
                district_id: districtId ?? null, district_name: district?.name ?? null,
                contact_name: contactName, contact_phone: contactPhone,
                courier_enabled: courier, auto_sync: autoSync, auto_extend: autoExtend,
              });
            } catch {
              /* ⚠ Scrie setarile la noi. */
              toast.error(
                "Nu am primit raspuns de la server, deci nu stim daca setarile s-au salvat. "
                + "Reimprospateaza si uita-te la ele inainte sa salvezi din nou.",
                { duration: 12000 },
              );
              return;
            }
            if ("error" in res) { toast.error(res.error); return; }
            toast.success("Setări salvate.");
            onSaved();
          })}
          disabled={saving}>
          {saving ? <><Loader2 className="animate-spin" /> Se salvează...</> : "Salvează setările"}
        </Button>
      </div>
    </Panel>
  );
}

/**
 * Tabelul de anunțuri, o pagină o dată.
 *
 * ═══ ⚠ DE CE ARE BARĂ CU NUMERE (22.09.2026) ═══
 *
 * Citirea se oprea la 200 de rânduri și nu spunea nimic despre oprire, iar cardul „Anunțuri" de
 * deasupra se numără în bază. Pe un cont cu mii de anunțuri ecranul scria mia sus și arăta două
 * sute jos, fără niciun drum către al 201-lea. Comerciantul citea tabelul ca pe tot catalogul lui.
 *
 * ⚠ Prima pagină vine RANDATĂ DE PE SERVER, ca ecranul să nu se nască gol și să nu mai coste o
 * cerere. Celelalte se cer de aici, cu `getOlxAdverts(businessId, p)`.
 *
 * ⚠ Pagina se RECITEȘTE după fiecare acțiune de pe un rând, nu doar `router.refresh()`. Rândurile
 * trăiesc de azi în starea componentei, iar `router.refresh()` reîmprospătează numai componentele
 * de server: fără recitire, un anunț șters ar fi rămas pe ecran cu toate butoanele lui vii.
 */
function AdvertTable({ businessId, anunturiInitiale, totalInitial, paginiInitiale, deLaInitial, inCoada, ready }: {
  businessId: string;
  anunturiInitiale: OlxAdvertRow[];
  totalInitial: number;
  paginiInitiale: number;
  deLaInitial: number;
  /** Câte lucrări se golesc acum din coadă. Cât timp e peste zero, rândurile se recitesc singure. */
  inCoada: number;
  ready: boolean;
}) {
  /*
    ⚠ RUTELE DE LOGO PE ANUNȚ EXISTAU ÎN CLIENT ȘI NU AJUNGEAU LA NIMENI. `getAdvertLogos`,
    `addAdvertLogo` și `deleteAdvertLogo` erau scrise, ba chiar probate pe fir, dar nicio acțiune
    de server nu le chema — deci comerciantul n-avea de unde să le atingă. Cod care există și nu se
    poate folosi arată, dintr-un inventar de funcții, exact ca o funcție livrată.
  */
  const [logoPentru, setLogoPentru] = useState<{ id: number; nume: string } | null>(null);
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  /* Cumpararea unui pachet se plateste din creditul OLX: e a celui care administreaza integrarile, nu a oricui listeaza. */
  const administreaza = useAreVoie("integrari.administreaza");

  const [adverts, setAdverts] = useState(anunturiInitiale);
  const [total, setTotal] = useState(totalInitial);
  const [pagina, setPagina] = useState(1);
  const [pagini, setPagini] = useState(paginiInitiale);
  const [deLa, setDeLa] = useState(deLaInitial);
  const [seIncarca, startIncarcare] = useTransition();

  /*
    ⚠ PAGINA CERUTĂ SE POATE STRÂNGE, și de aceea se citește din răspuns, nu din ce s-a cerut.
    Cineva care șterge ultimele anunțuri de pe pagina 8 rămâne pe o pagină care nu mai există;
    serverul o strânge la ultima adevărată și o spune înapoi. Vezi `fereastraPaginii`.
  */
  const incarcaPagina = useCallback((p: number) => {
    startIncarcare(async () => {
      let r: Awaited<ReturnType<typeof getOlxAdverts>>;
      try {
        r = await getOlxAdverts(businessId, p);
      } catch {
        /* ⚠ O CITIRE: aduce o pagină de anunțuri și atât. Nu scrie nimic, deci reîncercarea e sigură. */
        toast.error(
          "Nu am primit raspuns de la server, deci pagina de anunturi nu s-a putut citi. "
          + "Nu s-a schimbat nimic, deci poti incerca din nou linistit.",
          { duration: 12000 },
        );
        return;
      }
      if ("error" in r) { toast.error(r.error); return; }
      setAdverts(r.adverts);
      setTotal(r.total);
      setPagina(r.pagina);
      setPagini(r.pagini);
      setDeLa(r.deLa);
    });
  }, [businessId]);

  /*
    ⚠ CÂT TIMP COADA SE GOLEȘTE, SE RECITESC ȘI RÂNDURILE (22.09.2026).

    Până azi rândurile veneau de pe server, deci bătaia de cinci secunde a panoului de deasupra
    (`router.refresh()`, cât timp `c.queued > 0`) le aducea la zi odată cu cifrele. Acum ele
    trăiesc aici, iar `router.refresh()` nu atinge starea unei componente de client: cifrele de
    sus s-ar fi mișcat, iar tabelul ar fi rămas pe „În coadă" până la o reîncărcare cu mâna.
  */
  useEffect(() => {
    if (inCoada <= 0) return;
    const t = setInterval(() => incarcaPagina(pagina), 5000);
    return () => clearInterval(t);
  }, [inCoada, pagina, incarcaPagina]);

  function act(offerId: string, fn: () => Promise<{ success: true } | { error: string }>, okMsg: string) {
    setBusyId(offerId);
    fn().then((res) => {
      setBusyId(null);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(okMsg);
      /* Cifrele de sus stau în componente de server; rândurile de aici, în starea asta. */
      router.refresh();
      incarcaPagina(pagina);
    });
  }

  return (
    <Panel className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-5 py-4">
        <Tag className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Anunțuri pe OLX</h3>
        {/* ⚠ Numărul din bază, nu lungimea paginii: „(50)" peste trei mii de anunțuri ar fi o minte. */}
        <span className="text-xs text-muted-foreground">({total})</span>
        {seIncarca && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>
      {adverts.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            {ready ? "Încă niciun anunț publicat. Apasă „Publică tot” sau publică produse individual." : "Completează setările și mapează categoriile ca să poți publica anunțuri."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border">
          {adverts.map((a) => {
            const rowBusy = busyId === a.offer_id;
            const canDeactivate = ["active", "new", "unconfirmed"].includes(a.status);
            const canActivate = ["removed_by_user", "outdated"].includes(a.status);
            const isLimited = a.status === "limited" && !!a.olx_advert_id;
            return (
              <div key={a.offer_id} className="flex items-center gap-3 px-5 py-3">
                <AdvertStatusBadge status={a.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-medium text-foreground">{a.name}</p>
                    {a.olx_url && <a href={a.olx_url} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-primary"><ExternalLink className="h-3.5 w-3.5" /></a>}
                  </div>
                  {/*
                    ⚠ MOTIVUL LOR, CUVANT CU CUVANT (01.09.2026). Până azi omul vedea „Moderat" și
                    atât, iar singurul lui drum era suportul — care nu știa nici el, fiindcă nici
                    Edinio nu întrebase. Textul se arată ca atare: reformulat, ar deveni
                    presupunerea noastră despre ce au vrut ei să zică, și omul ar corecta altceva.
                  */}
                  {a.moderation_text ? (
                    <p className="text-xs text-destructive">
                      <span className="font-medium">OLX a respins anunțul:</span> {a.moderation_text}
                    </p>
                  ) : a.error ? (
                    <p className="truncate text-xs text-destructive">{a.error}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{a.last_synced_at ? "Sincronizat" : "În coadă"}</p>
                  )}
                  {/*
                    ⚠ `null` înseamnă „nu știm", nu „nimeni": de-aia nu se scrie zero, și de-aia
                    rândul lipsește cu totul până vine primul răspuns de la ei.
                  */}
                  {(a.stat_vizualizari != null || a.stat_telefon != null || a.stat_urmaritori != null) && (
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
                      {a.stat_vizualizari != null && <span>{a.stat_vizualizari.toLocaleString("ro-RO")} vizualizări</span>}
                      {a.stat_telefon != null && <span>{a.stat_telefon.toLocaleString("ro-RO")} telefon afișat</span>}
                      {a.stat_urmaritori != null && <span>{a.stat_urmaritori.toLocaleString("ro-RO")} urmăritori</span>}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {rowBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : (
                    <>
                      {a.product_id && (
                        <IconBtn title="Republică" onClick={() => act(a.offer_id, () => publishOlxProduct(businessId, a.product_id!).then((r) => "error" in r ? r : { success: true as const }), "Anunț republicat.")}><RefreshCw className="h-3.5 w-3.5" /></IconBtn>
                      )}
                      {canDeactivate && a.product_id && (
                        <IconBtn title="Dezactivează" onClick={() => act(a.offer_id, () => deactivateOlxProduct(businessId, a.product_id!), "Anunț dezactivat.")}><Ban className="h-3.5 w-3.5" /></IconBtn>
                      )}
                      {canActivate && a.product_id && (
                        <IconBtn title="Activează" onClick={() => act(a.offer_id, () => activateOlxProduct(businessId, a.product_id!), "Anunț activat.")}><Play className="h-3.5 w-3.5" /></IconBtn>
                      )}
                      {isLimited && administreaza && (
                        <IconBtn title="Cumpără pachet și activează" onClick={() => {
                          /*
                            ⚠ ACELAȘI TEXT CA LA CELELALTE DOUĂ BUTOANE CU BANI. Erau trei purtări:
                            unul fără confirmare și fără preț, unul cu preț dar fără confirmare, și ăsta
                            cu confirmare dar fără sumă. Aici suma chiar n-o știm: prețul pachetului de
                            anunț îl stabilește OLX și nu ni-l spune dinainte — și se spune asta, în loc
                            să se tăinuiască.
                          */
                          if (!window.confirm(
                            `Cumperi un pachet pentru anunțul „${a.name}" și îl activezi?`
                            + "\n\nSe plătește din creditul contului tău OLX; suma o stabilește OLX și nu ne-o spune dinainte."
                            + "\n\nPlata nu se poate anula din Edinio.",
                          )) return;
                          /*
                            ⚠ INTENȚIA STĂ PE RÂND, nu în panou. Aici nu există niciun loc unde să
                            trăiască o stare de componentă — e un buton dintr-un tabel — iar
                            `localStorage`, cheiat pe ce se cumpără, e chiar răspunsul: același anunț
                            înseamnă aceeași intenție, orice s-ar întâmpla cu ecranul între timp.
                          */
                          const ce = cePachetAnunt(a.olx_advert_id!, false);
                          act(a.offer_id, async () => {
                            const r = await buyOlxAdvertPacket(businessId, a.olx_advert_id!, intentiaPentru(businessId, ce));
                            if (!("error" in r)) incheieIntentia(businessId, ce);
                            return r;
                          }, "Pachet cumpărat, anunț activat.");
                        }}><ShoppingCart className="h-3.5 w-3.5" /></IconBtn>
                      )}
                      {/*
                        ⚠ CEALALTĂ IEȘIRE DIN „LIMITED". Până azi îi spuneam doar să cumpere; dacă
                        nu voia, anunțul rămânea acolo, numărat, pentru totdeauna. `finish` îl mută
                        în „încheiate" la ei — nu e ștergere, istoricul rămâne, și poate reveni.
                      */}
                      {a.olx_advert_id && (
                        <IconBtn title="Logo pe anunț" onClick={() => setLogoPentru({ id: a.olx_advert_id!, nume: a.name })}>
                          <ImageIcon className="h-3.5 w-3.5" />
                        </IconBtn>
                      )}
                      {isLimited && a.olx_advert_id && (
                        <IconBtn title="Închide anunțul (fără să cumperi)" onClick={() => {
                          if (!window.confirm(`Închizi anunțul „${a.name}” pe OLX? Nu se șterge, îl poți reactiva mai târziu cumpărând un pachet.`)) return;
                          act(a.offer_id, () => finishOlxAdvert(businessId, a.olx_advert_id!), "Anunț închis pe OLX.");
                        }}><Archive className="h-3.5 w-3.5" /></IconBtn>
                      )}
                      <IconBtn title="Șterge anunțul" danger onClick={() => {
                        if (!window.confirm(`Sigur ștergi anunțul „${a.name}” de pe OLX? Acțiunea nu poate fi anulată.`)) return;
                        act(a.offer_id, () => deleteOlxAdvert(businessId, a.offer_id), "Anunț șters de pe OLX.");
                      }}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/*
        ⚠ NUMERE, NU DOUĂ SĂGEȚI. La 3.351 de produse ies 68 de pagini, iar cu „înainte" singur
        drumul până la ultima e de 67 de apăsări. Bara se ascunde singură sub două pagini, deci pe
        conturile mici nu se vede nimic în plus. Vezi `Paginatie`.
      */}
      {adverts.length > 0 && (
        <div className="border-t border-border px-5 py-3">
          <Paginatie
            pagina={pagina}
            pagini={pagini}
            laSchimbare={(p) => incarcaPagina(p)}
            seIncarca={seIncarca}
            rezumat={`${deLa + 1}–${deLa + adverts.length} din ${total}`}
          />
        </div>
      )}
      {logoPentru && (
        <LogoAnunt
          businessId={businessId} advertId={logoPentru.id} nume={logoPentru.nume}
          onClose={() => setLogoPentru(null)}
        />
      )}
    </Panel>
  );
}

/**
 * Logo-urile puse pe UN anunț: ce e acum acolo, ce se adaugă, ce se scoate.
 *
 * ⚠ ADRESE, NU FIȘIERE. OLX nu primește imaginea de la noi: vine el s-o ia de la adresa dată. De
 * aceea se alege din biblioteca magazinului, care e publică.
 *
 * ⚠ O citire picată NU se arată ca „n-are niciun logo": arătată așa, l-ar împinge pe om să pună al
 * doilea peste primul, tocmai când noi n-am putut afla ce e acolo.
 */
function LogoAnunt({ businessId, advertId, nume, onClose }: {
  businessId: string; advertId: number; nume: string; onClose: () => void;
}) {
  const [logos, setLogos] = useState<{ id?: number; url?: string }[] | null>(null);
  const [eroare, setEroare] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [lucreaza, startLucru] = useTransition();

  const reincarca = useCallback(() => {
    void getOlxLogosAnunt(businessId, advertId).then((r) => {
      if ("error" in r) { setEroare(r.error); setLogos(null); return; }
      setEroare(null);
      setLogos(r.logos);
    });
  }, [businessId, advertId]);
  useEffect(reincarca, [reincarca]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-md space-y-3 rounded-2xl ring-1 ring-foreground/10 bg-card p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-foreground">Logo pe anunț</h4>
            <p className="text-[11px] text-muted-foreground">{nume}</p>
          </div>
          <button onClick={onClose} aria-label="Închide" className="text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        {eroare && <p className="text-xs text-destructive">{eroare}</p>}
        {!eroare && logos && (
          <div className="flex flex-wrap items-center gap-2">
            {logos.map((l, i) => (
              <span key={l.id ?? l.url ?? i} className="relative block rounded-lg border border-border p-1">
                {l.url
                  ? <Image src={l.url} alt="Logo anunț" width={48} height={48} className="h-12 w-auto rounded object-contain" unoptimized />
                  : <span className="block h-12 w-12 rounded bg-muted" />}
                {l.id != null && (
                  <button
                    type="button" disabled={lucreaza} aria-label="Scoate logo-ul"
                    onClick={() => startLucru(async () => {
                      let r: Awaited<ReturnType<typeof stergeOlxLogoAnunt>>;
                      try {
                        r = await stergeOlxLogoAnunt(businessId, advertId, l.id as number);
                      } catch {
                        /* ⚠ Scoate logoul de pe anunt, LA OLX. */
                        toast.error(
                          "Nu am primit raspuns de la server, deci nu stim daca logoul s-a scos de pe anunt. "
                          + "Uita-te la anunt in contul OLX inainte sa incerci din nou.",
                          { duration: 12000 },
                        );
                        return;
                      }
                      if ("error" in r) { toast.error(r.error); return; }
                      toast.success("Logo scos.");
                      reincarca();
                    })}
                    className="absolute -right-1.5 -top-1.5 rounded-full border border-border bg-background p-0.5 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
            {logos.length === 0 && (
              <p className="text-[11px] text-muted-foreground">Anunțul n-are niciun logo.</p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={lucreaza} onClick={() => setPicker(true)}>
            {lucreaza ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Adaugă din bibliotecă"}
          </Button>
        </div>

        <MediaPicker
          open={picker}
          onClose={() => setPicker(false)}
          onSelect={(urls) => {
            setPicker(false);
            const url = urls[0];
            if (!url) return;
            startLucru(async () => {
              let r: Awaited<ReturnType<typeof puneOlxLogoAnunt>>;
              try {
                r = await puneOlxLogoAnunt(businessId, advertId, url);
              } catch {
                /* ⚠ Trimite logoul LA OLX. */
                toast.error(
                  "Nu am primit raspuns de la server, deci nu stim daca logoul a ajuns la OLX. "
                  + "Uita-te la anunt in contul OLX inainte sa trimiti din nou.",
                  { duration: 12000 },
                );
                return;
              }
              if ("error" in r) { toast.error(r.error); return; }
              toast.success("Logo trimis la OLX.");
              reincarca();
            });
          }}
        />
      </div>
    </div>
  );
}

function IconBtn({ title, onClick, children, danger }: { title: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button title={title} aria-label={title} onClick={onClick}
      className={cn("flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted", danger ? "hover:text-destructive" : "hover:text-foreground")}>
      {children}
    </button>
  );
}

export function AdvertStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; ton: TonEticheta }> = {
    active: { label: "Activ", ton: "bun" },
    new: { label: "În moderare", ton: "asteptare" },
    unconfirmed: { label: "În moderare", ton: "asteptare" },
    unpaid: { label: "Neplătit", ton: "asteptare" },
    limited: { label: "Limită atinsă", ton: "asteptare" },
    removed_by_user: { label: "Dezactivat", ton: "neutru" },
    /* ⚠ Sters de om: randul ramane, ca sincronizarea sa nu recreeze anuntul. „Postează pe OLX" e iesirea. */
    sters_de_om: { label: "Șters de tine", ton: "neutru" },
    outdated: { label: "Expirat", ton: "neutru" },
    moderated: { label: "Respins", ton: "rau" },
    blocked: { label: "Blocat", ton: "rau" },
    disabled: { label: "Dezactivat de OLX", ton: "rau" },
    removed_by_moderator: { label: "Șters de OLX", ton: "rau" },
    error: { label: "Eroare", ton: "rau" },
  };
  const s = map[status] ?? map.new;
  /* ⚠ ICONITA A IESIT, punctul colorat spune acelasi lucru. Vezi `EtichetaStare`. */
  return <EtichetaStare ton={s.ton} marime="mic">{s.label}</EtichetaStare>;
}

/**
 * Un rând de setare cu comutator: titlu, lămurire, și o notă de atenție când
 * alegerea are un cost.
 *
 * ⚠ ACELASI DESEN CA LA TRENDYOL SI LA CURIERI („Mediu de test" la GLS), ca sa nu
 * fie al treilea fel de comutator din panou. Scris o data aici fiindca ecranul
 * are trei.
 */
function RandDeComutator({
  titlu, text, atentie, pornit, comuta,
}: {
  titlu: string;
  text: string;
  atentie?: string;
  pornit: boolean;
  comuta: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{titlu}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{text}</p>
        {atentie && <p className="mt-1.5 text-xs leading-relaxed text-warning">{atentie}</p>}
      </div>
      <Switch checked={pornit} onCheckedChange={comuta} className="mt-0.5 flex-shrink-0" />
    </div>
  );
}
