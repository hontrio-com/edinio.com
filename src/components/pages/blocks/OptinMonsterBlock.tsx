import { Megaphone } from "lucide-react";
import { BlockShell } from "../BlockShell";
import { LocOptinMonster } from "./LocOptinMonster";
import { campanieValida } from "@/lib/optinmonster/config";
import type { OptinMonsterBlock } from "@/lib/pages/blocks.types";

/**
 * Blocul „Campanie OptinMonster”.
 *
 * In MAGAZIN lasa doar locul campaniei, si numai cand scriptul lor are voie pe cererea asta (`activ`, adica
 * `optinMonsterPeCerere`: domeniul propriu, magazin pornit). Fara loc, fara campanie valida sau cu
 * OptinMonster oprit, blocul nu lasa nimic in pagina. Cat timp campania nu s-a desenat (acord lipsa, regulile
 * ei nu se potrivesc), blocul nu ocupa loc: regula `.pg-om-bloc` din `stil-comun.css`.
 *
 * In EDITOR arata un cartonas: scriptul lor nu ruleaza in previzualizare.
 */
export function OptinMonsterBlockView({ block, activ, preview }: { block: OptinMonsterBlock; activ: boolean; preview?: boolean }) {
  const campanie = campanieValida(block.campanie) ? block.campanie.toLowerCase() : "";

  if (preview) {
    return (
      <div className="px-4 py-3">
        <div className="mx-auto max-w-6xl rounded-xl border border-dashed border-border bg-muted/40 px-4 py-5 text-center">
          <p className="flex items-center justify-center gap-1.5 text-sm font-semibold text-foreground">
            <Megaphone className="h-4 w-4" aria-hidden /> Campanie OptinMonster
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {campanie ? `Campania ${campanie}` : "Lipește identificatorul campaniei în panoul din stânga."}
          </p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            În magazin, aici apare campania ta, numai pe domeniul propriu și după acordul pentru marketing.
          </p>
        </div>
      </div>
    );
  }

  if (!activ || !campanie) return null;
  return (
    <div className="pg-om-bloc">
      <BlockShell style={block.style}>
        <LocOptinMonster campanie={campanie} />
      </BlockShell>
    </div>
  );
}
