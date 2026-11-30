import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Skeleton } from "@/components/ui/skeleton";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { PaginaIntegrare } from "@/components/dashboard/integrare/PaginaIntegrare";
import { EasySalesConfigClient } from "@/components/dashboard/EasySalesConfigClient";
import { getEasySalesStatus } from "@/lib/actions/easysales.actions";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

/**
 * easySales: comenzile magazinului se proceseaza in easySales (factura, AWB), iar starea se
 * intoarce in Edinio. Planul intreg: `docs/marketplace/EASYSALES-PLAN.md`.
 *
 * ⚠ PE TOT ECRANUL, ca la eMAG si Trendyol: pagina are conexiunea, comenzile, setarile si lista
 * comenzilor de verificat. Antetul pleaca inaintea starii (care face cateva numaratori in baza).
 */
export default async function EasySalesPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: biz } = await magazinulCurent(supabase, user.id, "integrari.vede");
  if (!biz) redirect("/dashboard");

  /*
   * Cadrul comun (`PaginaIntegrare`) sta AICI, pe server, ca la Google Merchant: antetul pleaca imediat,
   * iar starea contului easySales curge dupa el, prin `Suspense`.
   */
  return (
    <PaginaIntegrare
      id="easysales"
      titlu="Gestiune comenzi"
      descriere="Comenzile magazinului se procesează în easySales, iar statusul și AWB-ul se întorc în Edinio."
    >
      <Suspense fallback={<Schelet />}>
        <Continut businessId={biz.id} />
      </Suspense>
    </PaginaIntegrare>
  );
}

function Schelet() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-48 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

async function Continut({ businessId }: { businessId: string }) {
  const stare = await getEasySalesStatus(businessId);
  if ("error" in stare) {
    return <p className="text-sm text-destructive">{stare.error}</p>;
  }
  return <EasySalesConfigClient businessId={businessId} stare={stare} />;
}
