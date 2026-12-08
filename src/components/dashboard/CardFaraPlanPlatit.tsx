import Link from "next/link";
import { Zap } from "lucide-react";

import { cn } from "@/lib/utils/cn";
import { ETICHETA_TESTARE } from "@/lib/plans";

/*
 * Cardul de sub meniu, pe un magazin fara plan platit (in meniul lateral si in meniul de pe telefon, acelasi).
 *
 * Testarea gratuita (readusa pe 08.12.2026) e tot planul `free`, deci pana atunci cardul ii spunea omului in testare
 * „fara abonament activ”, desi magazinul lui era online. Acum, cat tine testarea, spune cate zile mai are. Zilele se
 * socotesc pe server (`zileRamase`, din `@/lib/abonament-timp`), ca textul sa fie acelasi la hidratare.
 */
export function CardFaraPlanPlatit({ zileTestare, className, laApasare }: {
  /** Zilele ramase din testarea gratuita in curs; `null` cand magazinul nu e in testare. */
  zileTestare: number | null;
  className?: string;
  laApasare?: () => void;
}) {
  const inTestare = zileTestare !== null && zileTestare > 0;
  return (
    <div className={cn("rounded-xl border border-primary/20 bg-gradient-to-br from-primary/10 to-primary/5 p-3", className)}>
      <div className="mb-1.5 flex items-center gap-2">
        <Zap className="h-3.5 w-3.5 flex-shrink-0 text-primary" />
        <span className="text-xs font-semibold text-foreground">{inTestare ? ETICHETA_TESTARE : "Fara abonament activ"}</span>
      </div>
      <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">
        {inTestare
          ? `${zileTestare === 1 ? "Mai ai o zi" : `Mai ai ${zileTestare} zile`}. Alege un plan ca să rămâi online.`
          : "Alege un plan ca sa iti pastrezi magazinul online."}
      </p>
      <Link href="/dashboard/settings#abonament" onClick={laApasare}
        className="block rounded-lg bg-primary py-1.5 text-center text-xs font-semibold text-white transition-colors hover:bg-primary/90">
        Alege un plan
      </Link>
    </div>
  );
}
