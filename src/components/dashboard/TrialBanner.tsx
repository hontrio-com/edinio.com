import Link from "next/link";
import { AlertTriangle, Clock } from "lucide-react";
import { BandaCont, clasaButonBanda, type TonBanda } from "@/components/dashboard/BandaCont";
import { formatDate } from "@/lib/utils/format";

interface Props {
  planExpiresAt: string;
  /** Socotite pe server (vezi `@/lib/abonament-timp`), nu in randare. */
  zileRamase: number;
}

/*
  Cat a mai ramas din testarea gratuita (readusa pe 08.12.2026, `docs/testare-gratuita/TESTAREA-GRATUITA.md`). Se
  arata cat magazinul e pe `free` cu o data de sfarsit (`eTestare`); testarea tine 15 zile (`ZILE_TESTARE`), deci banda
  e acolo de la prima zi.

  ⚠ ACEEASI FORMA ca la plata esuata si la suspendare (`BandaCont`): pana acum
  fiecare avea propriul desen, iar banda asta era un degrade rosu-portocaliu la
  trei zile, adica mai tipatoare decat suspendarea propriu-zisa.

  ⚠ Treptele urmeaza cat de aproape e pierderea magazinului, nu cat de tare vrem
  sa vindem: peste 3 zile e o informare, sub 3 zile o atentionare, expirat e
  urgenta.
*/
export function TrialBanner({ planExpiresAt, zileRamase }: Props) {
  /* Departe de final, banda n-are ce spune: panoul nu e loc de reclama. */
  if (zileRamase > 15) return null;

  const expirat = zileRamase <= 0;
  const urgent = zileRamase <= 3;
  const ton: TonBanda = expirat ? "urgent" : urgent ? "atentie" : "informare";

  const titlu = expirat
    ? "Perioada de testare gratuită a expirat"
    : `${zileRamase} ${zileRamase === 1 ? "zi rămasă" : "zile rămase"} din testarea gratuită`;

  const detaliu = expirat
    ? "Magazinul tău nu mai este vizibil clienților. Alege un plan ca să-l repornești."
    : <>Alege un plan până pe {formatDate(planExpiresAt)} ca să rămâi online. Anulezi oricând.</>;

  return (
    <BandaCont
      ton={ton}
      pictograma={expirat ? AlertTriangle : Clock}
      titlu={titlu}
      detaliu={detaliu}
      actiune={
        <Link href="/dashboard/settings#abonament" className={clasaButonBanda(ton)}>
          Alege un plan
        </Link>
      }
    />
  );
}
