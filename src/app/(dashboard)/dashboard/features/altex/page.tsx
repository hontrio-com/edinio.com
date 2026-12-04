import { cache, Suspense } from "react";
import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { AltexClient, type ParteAltex } from "@/components/dashboard/AltexClient";
import {
  AntetMarketplace, FapteMarketplace, FapteMarketplaceSchelet, type FaptMarketplace,
} from "@/components/dashboard/integrare/AntetMarketplace";
import { FileMarketplace, type FilaMarketplace } from "@/components/dashboard/integrare/FileMarketplace";
import { getStareAltex, type StareAltex } from "@/lib/actions/altex.actions";
import { pluralRo } from "@/lib/utils/format";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

/**
 * Altex (04.12.2026), dupa tiparul eMAG: antet cu sigla si starea legaturii, apoi file.
 *
 * ⚠ ANTETUL SPUNE NUMAI CE STIM: cheile sunt verificate la conectare (deci „Conectat” e un fapt), iar ofertele au
 * starea citita de la Altex (aprobata, in aprobare, respinsa).
 */

const TITLU = "Altex";
const DESCRIERE = "Listează produsele pe Altex Marketplace, ține stocul și prețul la zi și primește comenzile automat în Edinio, cu AWB-ul și factura trimise înapoi.";

const starea = cache((businessId: string) => getStareAltex(businessId));

export default async function AltexPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { data: biz, error } = await magazinulCurent(supabase, user.id, "integrari.vede");
  if (error) throw new Error("Nu am putut citi magazinul. Încearcă din nou peste câteva momente.");
  if (!biz) redirect("/dashboard");

  return (
    <div className="p-4 pb-16 sm:p-6 sm:pb-16">
      <Suspense fallback={<AntetMarketplace id="altex" titlu={TITLU} descriere={DESCRIERE} stari={<Skeleton className="h-6 w-44 rounded-md" />} fapte={<FapteMarketplaceSchelet />} />}>
        <AntetAltex businessId={biz.id} />
      </Suspense>
      <Suspense fallback={<Schelet />}>
        <ContinutAltex businessId={biz.id} />
      </Suspense>
    </div>
  );
}

async function AntetAltex({ businessId }: { businessId: string }) {
  const stare = await starea(businessId);
  if ("error" in stare) {
    return <AntetMarketplace id="altex" titlu={TITLU} descriere={DESCRIERE} stari={<EtichetaStare ton="rau">Starea legăturii nu s-a putut citi</EtichetaStare>} />;
  }
  return (
    <AntetMarketplace
      id="altex"
      titlu={TITLU}
      descriere={DESCRIERE}
      panou={stare.stare.config.connected ? { href: "https://marketplace.altex.ro/", text: "Altex Marketplace" } : null}
      stari={<Stari stare={stare.stare} />}
      fapte={<FapteMarketplace fapte={fapte(stare.stare)} />}
    />
  );
}

function Stari({ stare }: { stare: StareAltex }) {
  const c = stare.config;
  if (!c.connected) return <EtichetaStare ton="neutru">Neconectat</EtichetaStare>;
  if (c.needs_reconnect) return <EtichetaStare ton="rau">Cheile au fost refuzate</EtichetaStare>;
  const respinse = (stare.oferte.respins ?? 0) + (stare.oferte.eroare ?? 0);
  return (
    <>
      <EtichetaStare ton="bun">Conectat</EtichetaStare>
      {respinse > 0 && <EtichetaStare ton="asteptare">{pluralRo(respinse, "ofertă de verificat", "oferte de verificat")}</EtichetaStare>}
    </>
  );
}

function fapte(stare: StareAltex): FaptMarketplace[] {
  const c = stare.config;
  if (!c.connected) {
    return [
      { eticheta: "Produsele", valoare: "Prin API", detaliu: "Cu EAN, categorie și atribute." },
      { eticheta: "Stocul și prețul", valoare: "La zi", detaliu: "Pleacă la fiecare schimbare." },
      { eticheta: "Comenzile", valoare: "Automat", detaliu: "Intră și se acceptă singure." },
      { eticheta: "AWB și factură", valoare: "Pleacă automat", detaliu: "Cele emise din Edinio ajung la Altex." },
    ];
  }
  const aprobate = stare.oferte.aprobat ?? 0;
  const inAprobare = (stare.oferte.in_aprobare ?? 0) + (stare.oferte.trimis ?? 0);
  return [
    { eticheta: "Oferte", valoare: pluralRo(aprobate, "aprobată", "aprobate"), detaliu: inAprobare > 0 ? `${inAprobare} în aprobare` : "Niciuna în așteptare." },
    { eticheta: "Produse alese", valoare: pluralRo(stare.produseAlese, "produs", "produse"), detaliu: stare.coada.inAsteptare > 0 ? `${stare.coada.inAsteptare} schimbări de trimis` : "Totul e trimis." },
    { eticheta: "Comenzi", valoare: pluralRo(stare.comenziTotal, "comandă", "comenzi"), detaliu: stare.comenziProblema > 0 ? `${stare.comenziProblema} de verificat` : "Toate intrate întregi." },
    { eticheta: "Facturarea", valoare: c.factureaza_clientul ? "Automată" : "O emiți tu", detaliu: "Factura emisă pleacă la Altex." },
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

async function ContinutAltex({ businessId }: { businessId: string }) {
  const r = await starea(businessId);
  if ("error" in r) {
    return <Callout variant="danger" icon={AlertTriangle}>{r.error} Reîncarcă pagina peste câteva momente.</Callout>;
  }
  const stare = r.stare;
  const ecran = (parte: ParteAltex) => <AltexClient businessId={businessId} stare={stare} parte={parte} />;
  if (!stare.config.connected || stare.config.needs_reconnect) return ecran("prezentare");

  const respinse = (stare.oferte.respins ?? 0) + (stare.oferte.eroare ?? 0);
  const file: FilaMarketplace[] = [
    { id: "prezentare", titlu: "Prezentare", continut: ecran("prezentare") },
    { id: "produse", titlu: "Produse", numar: stare.produseAlese, atentie: respinse > 0 || stare.coada.abandonate > 0, continut: ecran("produse") },
    { id: "categorii", titlu: "Categorii", atentie: Object.keys(stare.config.harta_categorii).length === 0, continut: ecran("categorii") },
    { id: "comenzi", titlu: "Comenzi", numar: stare.comenziTotal, atentie: stare.comenziProblema > 0, continut: ecran("comenzi") },
    { id: "retururi", titlu: "Retururi", numar: stare.retururi || undefined, continut: ecran("retururi") },
    { id: "setari", titlu: "Setări", continut: ecran("setari") },
  ];
  return <FileMarketplace file={file} eticheta="Secțiunile integrării Altex" />;
}
