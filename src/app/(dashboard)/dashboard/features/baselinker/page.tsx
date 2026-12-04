import { cache, Suspense } from "react";
import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { BaseLinkerClient, type ParteBaseLinker } from "@/components/dashboard/baselinker/BaseLinkerClient";
import {
  AntetMarketplace, FapteMarketplace, FapteMarketplaceSchelet, type FaptMarketplace,
} from "@/components/dashboard/integrare/AntetMarketplace";
import { FileMarketplace, type FilaMarketplace } from "@/components/dashboard/integrare/FileMarketplace";
import { getStareBaseLinker, type StareBaseLinker } from "@/lib/actions/baselinker.actions";
import { acumCatTimp, pluralRo } from "@/lib/utils/format";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

/**
 * BaseLinker (04.12.2026), dupa tiparul paginilor de marketplace: antet cu sigla si starea legaturii, apoi file.
 *
 * ⚠ ANTETUL SPUNE NUMAI CE STIM: tokenul e verificat la conectare (deci „Conectat” e un fapt), comenzile au starea
 * trimiterii scrisa de noi, iar stocul are ora ultimei citiri.
 */

const TITLU = "BaseLinker";
const DESCRIERE = "Trimiți comenzile magazinului în BaseLinker, unde se fac factura și AWB-ul, iar starea, AWB-ul și stocul se întorc în Edinio.";

const starea = cache((businessId: string) => getStareBaseLinker(businessId));

export default async function BaseLinkerPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { data: biz, error } = await magazinulCurent(supabase, user.id, "integrari.vede");
  if (error) throw new Error("Nu am putut citi magazinul. Încearcă din nou peste câteva momente.");
  if (!biz) redirect("/dashboard");

  return (
    <div className="p-4 pb-16 sm:p-6 sm:pb-16">
      <Suspense fallback={<AntetMarketplace id="baselinker" titlu={TITLU} eticheta="Administrare comenzi" descriere={DESCRIERE} stari={<Skeleton className="h-6 w-44 rounded-md" />} fapte={<FapteMarketplaceSchelet />} />}>
        <AntetBaseLinker businessId={biz.id} />
      </Suspense>
      <Suspense fallback={<Schelet />}>
        <ContinutBaseLinker businessId={biz.id} />
      </Suspense>
    </div>
  );
}

async function AntetBaseLinker({ businessId }: { businessId: string }) {
  const stare = await starea(businessId);
  if ("error" in stare) {
    return <AntetMarketplace id="baselinker" titlu={TITLU} eticheta="Administrare comenzi" descriere={DESCRIERE} stari={<EtichetaStare ton="rau">Starea legăturii nu s-a putut citi</EtichetaStare>} />;
  }
  return (
    <AntetMarketplace
      id="baselinker"
      titlu={TITLU}
      eticheta="Administrare comenzi"
      descriere={DESCRIERE}
      panou={stare.stare.config.connected ? { href: "https://panel.baselinker.com/", text: "Panoul BaseLinker" } : null}
      stari={<Stari stare={stare.stare} />}
      fapte={<FapteMarketplace fapte={fapte(stare.stare)} />}
    />
  );
}

function Stari({ stare }: { stare: StareBaseLinker }) {
  const c = stare.config;
  if (!c.connected) return <EtichetaStare ton="neutru">Neconectat</EtichetaStare>;
  if (c.needs_reconnect) return <EtichetaStare ton="rau">Tokenul a fost refuzat</EtichetaStare>;
  const deVerificat = stare.comenzi.eroare ?? 0;
  return (
    <>
      <EtichetaStare ton="bun">Conectat</EtichetaStare>
      {!c.comenzi_active && <EtichetaStare ton="neutru">Trimiterea comenzilor e oprită</EtichetaStare>}
      {deVerificat > 0 && <EtichetaStare ton="asteptare">{pluralRo(deVerificat, "comandă de verificat", "comenzi de verificat")}</EtichetaStare>}
      {c.stoc_eroare && <EtichetaStare ton="rau">Stocul nu se aplică</EtichetaStare>}
    </>
  );
}

function fapte(stare: StareBaseLinker): FaptMarketplace[] {
  const c = stare.config;
  if (!c.connected) {
    return [
      { eticheta: "Comenzile", valoare: "Pleacă singure", detaliu: "În cel mult un minut de la plasare." },
      { eticheta: "Factura și AWB-ul", valoare: "În BaseLinker", detaliu: "Edinio nu emite a doua oară." },
      { eticheta: "Starea și AWB-ul", valoare: "Se întorc", detaliu: "Clientul vede AWB-ul în cont." },
      { eticheta: "Stocul", valoare: "Din catalogul lor", detaliu: "Pe produsele legate după SKU sau EAN." },
    ];
  }
  const trimise = (stare.comenzi.trimisa ?? 0) + (stare.comenzi.inchisa ?? 0);
  const asteapta = (stare.comenzi.asteapta_plata ?? 0) + (stare.comenzi.de_trimis ?? 0) + (stare.comenzi.in_curs ?? 0);
  return [
    { eticheta: "Comenzi trimise", valoare: pluralRo(trimise, "comandă", "comenzi"), detaliu: asteapta > 0 ? `${asteapta} în așteptare` : "Niciuna în așteptare." },
    { eticheta: "De verificat", valoare: pluralRo(stare.comenzi.eroare ?? 0, "comandă", "comenzi"), detaliu: (stare.comenzi.eroare ?? 0) > 0 ? "Vezi fila Comenzi." : "Toate au plecat." },
    { eticheta: "Produse legate", valoare: pluralRo(stare.legaturi, "articol", "articole"), detaliu: c.legare_la ? `Legate ${acumCatTimp(c.legare_la)}.` : "Încă nelegate." },
    { eticheta: "Stocul", valoare: c.stoc_activ ? "Din BaseLinker" : "Ținut în Edinio", detaliu: c.stoc_activ && c.stoc_citit_la ? `Citit ${acumCatTimp(c.stoc_citit_la)}.` : c.stoc_activ ? "Încă necitit." : "Preluarea e oprită." },
  ];
}

function Schelet() {
  return (
    <div className="space-y-5">
      <div className="flex gap-2 border-b border-border pb-3">
        {["w-24", "w-20", "w-20", "w-16"].map((w, i) => <Skeleton key={i} className={`h-5 rounded-md ${w}`} />)}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[116px] rounded-xl sm:h-[168px]" />)}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}

async function ContinutBaseLinker({ businessId }: { businessId: string }) {
  const r = await starea(businessId);
  if ("error" in r) {
    return <Callout variant="danger" icon={AlertTriangle}>{r.error} Reîncarcă pagina peste câteva momente.</Callout>;
  }
  const stare = r.stare;
  const ecran = (parte: ParteBaseLinker) => <BaseLinkerClient businessId={businessId} stare={stare} parte={parte} />;
  if (!stare.config.connected || stare.config.needs_reconnect) return ecran("prezentare");

  const neconfigurat = !stare.config.inventory_id || !stare.config.depozit || !stare.config.status_nou_id;
  const file: FilaMarketplace[] = [
    { id: "prezentare", titlu: "Prezentare", continut: ecran("prezentare") },
    { id: "comenzi", titlu: "Comenzi", numar: (stare.comenzi.trimisa ?? 0) + (stare.comenzi.inchisa ?? 0) || undefined, atentie: (stare.comenzi.eroare ?? 0) > 0, continut: ecran("comenzi") },
    { id: "produse", titlu: "Produse", numar: stare.legaturi || undefined, atentie: !!stare.config.stoc_eroare, continut: ecran("produse") },
    { id: "setari", titlu: "Setări", atentie: neconfigurat, continut: ecran("setari") },
  ];
  return <FileMarketplace file={file} eticheta="Secțiunile integrării BaseLinker" />;
}
