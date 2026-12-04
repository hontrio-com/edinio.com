import { cache, Suspense } from "react";
import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { OkaziiClient, type ParteOkazii } from "@/components/dashboard/OkaziiClient";
import {
  AntetMarketplace, FapteMarketplace, FapteMarketplaceSchelet, type FaptMarketplace,
} from "@/components/dashboard/integrare/AntetMarketplace";
import { FileMarketplace, type FilaMarketplace } from "@/components/dashboard/integrare/FileMarketplace";
import { getStareOkazii, type StareOkazii } from "@/lib/actions/okazii.actions";
import { acumCatTimp, pluralRo } from "@/lib/utils/format";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

/**
 * Okazii.ro (04.12.2026), dupa tiparul Pepita si eMAG: antet cu sigla si starea legaturii, apoi file.
 *
 * ⚠ ANTETUL SPUNE NUMAI CE STIM: cheia API e verificata la conectare (deci „Conectat” e un fapt), iar despre feed
 * stim doar daca l-au citit si cand. Daca l-au si importat, se vede in contul lor, nu la noi.
 */

const TITLU = "Okazii.ro";
const DESCRIERE = "Listează produsele pe Okazii.ro printr-un feed și primește comenzile automat în Edinio, cu AWB-ul și factura trimise înapoi.";

const starea = cache((businessId: string) => getStareOkazii(businessId));

export default async function OkaziiPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { data: biz, error } = await magazinulCurent(supabase, user.id, "integrari.vede");
  if (error) throw new Error("Nu am putut citi magazinul. Încearcă din nou peste câteva momente.");
  if (!biz) redirect("/dashboard");

  return (
    <div className="p-4 pb-16 sm:p-6 sm:pb-16">
      <Suspense fallback={<AntetMarketplace id="okazii" titlu={TITLU} descriere={DESCRIERE} stari={<Skeleton className="h-6 w-44 rounded-md" />} fapte={<FapteMarketplaceSchelet />} />}>
        <AntetOkazii businessId={biz.id} />
      </Suspense>
      <Suspense fallback={<Schelet />}>
        <ContinutOkazii businessId={biz.id} />
      </Suspense>
    </div>
  );
}

async function AntetOkazii({ businessId }: { businessId: string }) {
  const stare = await starea(businessId);
  if ("error" in stare) {
    return <AntetMarketplace id="okazii" titlu={TITLU} descriere={DESCRIERE} stari={<EtichetaStare ton="rau">Starea legăturii nu s-a putut citi</EtichetaStare>} />;
  }
  return (
    <AntetMarketplace
      id="okazii"
      titlu={TITLU}
      descriere={DESCRIERE}
      panou={stare.stare.config.connected ? { href: "https://magazine.okazii.ro/admin/", text: "Contul Okazii" } : null}
      stari={<Stari stare={stare.stare} />}
      fapte={<FapteMarketplace fapte={fapte(stare.stare)} />}
    />
  );
}

function Stari({ stare }: { stare: StareOkazii }) {
  const c = stare.config;
  if (!c.connected) return <EtichetaStare ton="neutru">Neconectat</EtichetaStare>;
  if (c.needs_reconnect) return <EtichetaStare ton="rau">Cheia API a fost refuzată</EtichetaStare>;
  return (
    <>
      <EtichetaStare ton="bun">Conectat</EtichetaStare>
      {!c.feed_activ
        ? <EtichetaStare ton="asteptare">Feed oprit</EtichetaStare>
        : c.feed_citit_la
          ? <EtichetaStare ton="bun">Okazii citește feedul</EtichetaStare>
          : <EtichetaStare ton="asteptare">Feedul n-a fost citit încă</EtichetaStare>}
    </>
  );
}

function fapte(stare: StareOkazii): FaptMarketplace[] {
  const c = stare.config;
  if (!c.connected) {
    return [
      { eticheta: "Produsele", valoare: "Prin feed", detaliu: "Okazii citește catalogul de la noi." },
      { eticheta: "Comenzile", valoare: "Prin API", detaliu: "Intră singure, cu stocul scăzut." },
      { eticheta: "AWB și factură", valoare: "Pleacă automat", detaliu: "Cele emise din Edinio ajung la Okazii." },
      { eticheta: "Livrarea Okazii", valoare: "Din comandă", detaliu: "AWB-ul prin contractul lor." },
    ];
  }
  return [
    { eticheta: "Feedul", valoare: c.feed_citit_la ? `Citit ${acumCatTimp(c.feed_citit_la)}` : "Încă necitit", detaliu: "Frecvența o alegi în contul Okazii." },
    { eticheta: "Ce pleacă", valoare: c.mod_includere === "toate" ? "Toate produsele active" : "Doar cele alese", detaliu: c.mod_includere === "toate" ? (stare.scoase ? `În afară de ${pluralRo(stare.scoase, "produs scos", "produse scoase")}.` : "Niciun produs scos.") : pluralRo(stare.alese, "produs ales", "produse alese") },
    { eticheta: "Comenzi", valoare: pluralRo(stare.comenziTotal, "comandă", "comenzi"), detaliu: stare.comenziProblema > 0 ? `${stare.comenziProblema} de verificat` : "Toate intrate întregi." },
    { eticheta: "Facturarea", valoare: c.factureaza_clientul ? "Automată" : "O emiți tu", detaliu: "Factura emisă pleacă la Okazii." },
  ];
}

function Schelet() {
  return (
    <div className="space-y-5">
      <div className="flex gap-2 border-b border-border pb-3">
        {["w-24", "w-20", "w-20", "w-16", "w-16"].map((w, i) => <Skeleton key={i} className={`h-5 rounded-md ${w}`} />)}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[116px] rounded-xl sm:h-[168px]" />)}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}

async function ContinutOkazii({ businessId }: { businessId: string }) {
  const r = await starea(businessId);
  if ("error" in r) {
    return <Callout variant="danger" icon={AlertTriangle}>{r.error} Reîncarcă pagina peste câteva momente.</Callout>;
  }
  const stare = r.stare;
  const ecran = (parte: ParteOkazii) => <OkaziiClient businessId={businessId} stare={stare} parte={parte} />;
  if (!stare.config.connected || stare.config.needs_reconnect) return ecran("prezentare");

  const file: FilaMarketplace[] = [
    { id: "prezentare", titlu: "Prezentare", continut: ecran("prezentare") },
    { id: "produse", titlu: "Produse", numar: stare.config.mod_includere === "alese" ? stare.alese : undefined, atentie: stare.config.mod_includere === "alese" && stare.alese === 0, continut: ecran("produse") },
    { id: "comenzi", titlu: "Comenzi", numar: stare.comenziTotal, atentie: stare.comenziProblema > 0, continut: ecran("comenzi") },
    { id: "feed", titlu: "Feed", atentie: !stare.config.feed_activ, continut: ecran("feed") },
    { id: "setari", titlu: "Setări", continut: ecran("setari") },
  ];
  return <FileMarketplace file={file} eticheta="Secțiunile integrării Okazii" />;
}
