import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { logError } from "@/lib/error-logger";

type Admin = SupabaseClient<Database>;

/**
 * „Banii s-au intors la cumparator." Un singur loc, pentru toate drumurile.
 *
 * ═══ ⚠⚠ CE LIPSEA CU TOTUL (16.09.2026) ═══
 *
 * Masurat: in TOT codul se tratau sase feluri de evenimente Stripe, si niciunul nu era despre bani
 * intorsi. Nici `charge.refunded`, nici `charge.dispute.created`. Iar cronul de reconciliere se uita
 * exclusiv la comenzile `unpaid`, deci nici el n-avea cum sa afle.
 *
 * Adica: comerciantul ramburseaza un cumparator din panoul Stripe (locul unde e cel mai la indemana
 * s-o faca, si unde a facut-o dintotdeauna), sau cumparatorul castiga o contestatie, si comanda
 * ramane **`paid` la noi pentru totdeauna**. Banii dusi, marfa dusa, iar platforma arata o vanzare
 * incheiata cu bine.
 *
 * ⚠ E aceeasi gaura pe care Netopia o avea in aceeasi zi, dar aici muscatura e mai probabila:
 * panoul Stripe face rambursarea cu doua clicuri.
 *
 * ═══ ⚠⚠ RAMBURSAREA PARTIALA NU SE POATE SCRIE, SI NU SE MINTE ═══
 *
 * `orders_payment_status_check` ingaduie exact trei valori: `unpaid`, `paid`, `refunded`. Nu exista
 * `partially_refunded` (desi `marfa-a-plecat-fara-bani.ts` il numara intr-un set, unde e valoare
 * MOARTA: baza nu-l poate tine).
 *
 * Deci la o rambursare partiala NU se scrie `refunded`: ar spune ca s-au intors toti banii, ceea ce
 * e fals, si ar scoate comanda din semnalul de marfa plecata fara bani. Se lasa `paid` (adevarat:
 * o parte din bani CHIAR au ramas) si se strica tacerea: comerciantul primeste o notificare cu suma
 * exacta. O necunoscuta spusa e mai buna decat o cifra gresita scrisa in baza.
 *
 * ═══ ⚠ O CONTESTATIE NU E O RAMBURSARE ═══
 *
 * La `charge.dispute.created` banii sunt RETINUTI de banca, dar litigiul se poate castiga. Deci
 * comanda NU se misca deloc, si se striga tare: pentru comerciant asta e marfa plecata plus bani
 * blocati plus un termen de raspuns la care, daca nu se prezinta, pierde din oficiu.
 */

export type IntoarcereaBanilor = {
  /** Cat s-a intors, in subunitati (bani). */
  intors: number;
  /** Cat se incasase, in subunitati. */
  incasat: number;
  /** Moneda incasarii, asa cum o spune procesatorul. */
  moneda: string;
  /** Contestatie (chargeback), nu rambursare hotarata de comerciant. */
  contestatie?: boolean;
  /** Ce anume ne-a spus-o, pentru jurnal. */
  referinta?: string | null;
};

export type VerdictIntoarcere =
  | { fel: "integral" }
  | { fel: "partial" }
  | { fel: "contestata" }
  /** Nu s-a intors nimic, sau comanda stia deja. Nimic de facut, si nimic de spus. */
  | { fel: "nimic" }
  | { fel: "esec"; mesaj: string };

export interface ComandaAtinsa {
  id: string;
  business_id: string;
  order_number: string | null;
  status: string | null;
  payment_status: string | null;
  total: number | string | null;
}

const lei = (bani: number, moneda: string) =>
  `${(bani / 100).toFixed(2)} ${String(moneda || "ron").toUpperCase()}`;

/*
 * ═══ ⚠⚠ O VESTE CARE NU SCRIE NIMIC PE COMANDA SE SPUNE O SINGURA DATA (05.12.2026) ═══
 *
 * Rambursarea partiala si contestatia nu schimba comanda (vezi antetul), deci garda de repetare de mai jos
 * (`dejaIntoarsa`) nu le acopera. Iar cronurile Klarna (la 5 minute), Revolut si iPay (la 15) cheama regula pe
 * FIECARE comanda platita, 120 de zile: o rambursare partiala ajungea la comerciant la fiecare rulare, adica de sute
 * de ori. PayU o ocolea cu memoria lui (`rambursat_bani`); ceilalti nu aveau niciuna.
 *
 * Memoria: contorul durabil `consuma_limita`, pe cheia (fel, comanda, suma), prin clientul primit. O suma NOUA (inca
 * o rambursare partiala) e o veste noua si se spune. Randul ramane cat timp cronul il atinge (curatenia sterge doar
 * cheile neatinse de 24 de ore, adica dupa ce comanda a iesit din fereastra cronului).
 *
 * ⚠ La o cadere a bazei se SPUNE: o veste in plus e mai buna decat una pierduta despre bani intorsi.
 */
const MEMORIE_VESTI_SEC = 150 * 86_400;

async function primaOara(admin: Admin, cheie: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("consuma_limita", {
      p_cheie: cheie, p_limita: 1, p_fereastra_sec: MEMORIE_VESTI_SEC, p_blocare_sec: 0,
    });
    if (error) return true;
    const rand = (Array.isArray(data) ? data[0] : data) as { permis?: unknown } | null;
    return rand?.permis !== false;
  } catch {
    return true;
  }
}

export async function baniiSAuIntors(
  admin: Admin,
  order: ComandaAtinsa,
  ce: IntoarcereaBanilor,
  /**
   * Cine si de unde. `actiune` intra in jurnal (ca sa se deosebeasca vestea primita de la ei de cea
   * cautata de noi), `furnizor` intra in textul catre comerciant.
   */
  de: { actiune: string; furnizor: string },
): Promise<VerdictIntoarcere> {
  const { actiune, furnizor } = de;

  if (!(ce.intors > 0)) return { fel: "nimic" };

  /*
   * ⚠ GARDA DE REPETARE, si e singura pe care ne putem bizui pe drumul cronului: acolo nu exista
   * niciun id de eveniment de deduplicat, iar comanda se reciteste la fiecare rulare. Daca e deja
   * scrisa `refunded`, nu se mai scrie si nu se mai striga.
   */
  const dejaIntoarsa = (order.payment_status ?? "").trim() === "refunded";

  const proprietari = await proprietariiMagazinelor(admin, [order.business_id]);
  const userId = proprietari.get(order.business_id) ?? null;
  const numar = order.order_number ?? order.id;

  /*
   * ⚠⚠ CONTESTATIA NU MISCA NIMIC. Se poate castiga, iar o comanda trecuta pe „rambursata" si apoi
   * castigata ar trebui data inapoi de mana. Aici informatia valoreaza mai mult decat scrierea.
   */
  if (ce.contestatie) {
    /* O data pe contestatie (referinta ei) si suma; cronul iPay o reciteste la fiecare rulare. */
    if (!(await primaOara(admin, `banii-intorsi:contestatie:${order.id}:${ce.referinta ?? ""}:${ce.intors}`))) {
      return { fel: "contestata" };
    }
    await semnaleazaExpedierea(admin, {
      userId,
      businessId: order.business_id,
      orderId: order.id,
      orderNumber: numar,
      tip: "plata",
      titlu: "Contestatie la plata cu cardul",
      mesaj:
        `Cumparatorul a contestat plata de ${lei(ce.intors, ce.moneda)} pentru comanda ${numar}. `
        + `Banii sunt retinuti de banca pana se lamureste. Raspunde in contul tau ${furnizor}, la termenul `
        + "cerut acolo: fara raspuns, contestatia se pierde din oficiu. Comanda nu a fost modificata.",
      actiune,
      detalii: { referinta: ce.referinta ?? null, intors: ce.intors, incasat: ce.incasat, moneda: ce.moneda },
    });
    return { fel: "contestata" };
  }

  /* Partial: nu se poate scrie in baza, deci se spune. Vezi antetul. */
  if (ce.intors < ce.incasat) {
    if (dejaIntoarsa) return { fel: "nimic" };
    /* O data pe suma intoarsa: aceeasi rambursare partiala, recitita de cron, nu mai e o veste. */
    if (!(await primaOara(admin, `banii-intorsi:partial:${order.id}:${ce.intors}:${ce.incasat}:${String(ce.moneda || "").toLowerCase()}`))) {
      return { fel: "partial" };
    }
    await semnaleazaExpedierea(admin, {
      userId,
      businessId: order.business_id,
      orderId: order.id,
      orderNumber: numar,
      tip: "plata",
      titlu: "Rambursare partiala la comanda " + numar,
      mesaj:
        `S-au intors ${lei(ce.intors, ce.moneda)} din ${lei(ce.incasat, ce.moneda)} pentru comanda ${numar}. `
        + "Comanda ramane marcata platita, fiindca o parte din bani au ramas incasati, iar platforma nu "
        + `are o stare de «rambursat partial». Daca ai rambursat tot, verifica in ${furnizor}.`,
      actiune,
      detalii: { referinta: ce.referinta ?? null, intors: ce.intors, incasat: ce.incasat, moneda: ce.moneda },
    });
    return { fel: "partial" };
  }

  if (dejaIntoarsa) return { fel: "nimic" };

  /*
   * ⚠ INTEGRAL: se scrie prin `aplica_tranzitia_comenzii`, ca la panou si ca la Netopia. Un `update`
   * direct ar fi lasat cuponul si stocul neatinse, deci „rambursat" ar fi insemnat doua lucruri
   * diferite dupa cum a fost aflat. Un cuvant, un inteles.
   *
   * ⚠ Statusul comenzii NU se schimba: o rambursare nu inseamna neaparat ca marfa s-a intors.
   */
  const { data: t, error: eT } = await admin.rpc("aplica_tranzitia_comenzii", {
    p_order_id: order.id,
    p_status: (order.status ?? "pending") as string,
    p_payment_status: "refunded",
    p_business_id: order.business_id,
  });
  const rez = t as { gasit?: boolean } | null;
  if (eT || rez?.gasit !== true) {
    await logError({
      action: actiune,
      message: `${furnizor} a rambursat ${lei(ce.intors, ce.moneda)} pentru comanda ${numar}, dar comanda NU s-a putut marca rambursata: ${eT?.message ?? "tranzitia n-a raspuns valid"}`,
      details: { orderId: order.id, referinta: ce.referinta ?? null },
      businessId: order.business_id,
      severity: "critical",
    });
    return { fel: "esec", mesaj: eT?.message ?? "tranzitia comenzii n-a raspuns valid" };
  }

  await semnaleazaExpedierea(admin, {
    userId,
    businessId: order.business_id,
    orderId: order.id,
    orderNumber: numar,
    tip: "plata",
    titlu: "Comanda " + numar + " a fost rambursata",
    mesaj:
      `S-au intors ${lei(ce.intors, ce.moneda)} catre cumparator pentru comanda ${numar}. `
      + "Am marcat-o rambursata. Daca ai emis factura, storneaz-o.",
    actiune,
    detalii: { referinta: ce.referinta ?? null, intors: ce.intors, incasat: ce.incasat, moneda: ce.moneda },
  });
  return { fel: "integral" };
}

