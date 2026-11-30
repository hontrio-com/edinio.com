/**
 * Cine intra in reconcilierea abonamentelor — regula care hotaraste, pana la urma,
 * cui i se poate inchide magazinul.
 *
 * ═══ DE CE STA SEPARAT DE CRON ═══
 *
 * Fiindca acolo nu poate fi testata: ruta cere `CRON_SECRET`, client Supabase si
 * chei Stripe, iar niciuna nu exista la rulare de teste. Iar regula asta ARE nevoie
 * de test: `suspended_until` inchide si panoul, si cosul, si checkout-ul. O
 * greseala aici nu strica un ecran — opreste vanzarile unui comerciant care
 * plateste.
 *
 * Acelasi motiv ca la [[stoc-rezervat]] si [[refuz-stoc]].
 *
 * ═══ PE CLIENTUL STRIPE, NU PE CONT (etapa E3 din docs/magazine-si-roluri/PLAN.md) ═══
 *
 * Abonamentul e al magazinului, iar fiecare magazin are clientul lui Stripe. Intrebarea „mai are un abonament viu?”
 * se pune deci o data pe CLIENT, iar gratia cade numai pe magazinele acelui client: un om cu doua magazine si un
 * singur abonament mort ramane cu celalalt deschis. Conturile de dinainte au un singur client pe toate magazinele
 * lor, deci pentru ele iese exact ce iesea cand regula era scrisa pe cont.
 */

/** Un rand de abonament, cat ii trebuie regulii. `business_id` gol = platit, in asteptarea magazinului. */
export interface AbonamentDeReconciliat {
  business_id: string | null;
  plan: string | null;
  stripe_customer_id: string | null;
  payment_failed_at?: string | null;
}

export interface MagazinRand {
  id: string;
  suspended_until: string | null;
}

/** Un client Stripe despre care merita intrebat, cu magazinele care ar intra in gratie daca nu mai are abonament. */
export interface ClientDeVerificat {
  stripe_customer_id: string;
  plan: string;
  magazine: string[];
}

const PLANURI_PLATITE: readonly string[] = ["basic", "premium", "ultra"];

/**
 * Cei carora chiar merita sa le cerem Stripe-ului parerea.
 *
 * Motivele de sarire, toate INSPRE „nu suspenda":
 *
 *  - plan neplatit: n-are ce abonament sa fi pierdut;
 *  - fara `stripe_customer_id` — n-avem ce intreba;
 *  - plata restanta (`payment_failed_at`): neplata se trateaza separat, prin dunning; fara asta, o factura
 *    intarziata ar inchide magazinul inainte ca reincercarile Stripe sa apuce sa-si faca treaba;
 *  - fara niciun magazin (plata care isi asteapta magazinul): n-are ce sa fie suspendat;
 *  - deja in gratie — cronul e idempotent, dar un al doilea drum la Stripe pentru
 *    un magazin deja suspendat e munca in gol.
 *
 * ⚠ „In gratie" inseamna ORICARE magazin al clientului are `suspended_until`, nu
 * toate. Asa era si inainte, si asa ramane: omul e deja instiintat, iar a-l
 * trece din nou prin verificare nu adauga nimic. Daca cineva schimba vreodata
 * regula pe „toate magazinele", un client cu doua magazine si unul singur suspendat
 * ar fi verificat la fiecare ora, la nesfarsit.
 */
export function alegeDeVerificat(
  abonamente: AbonamentDeReconciliat[],
  magazine: MagazinRand[],
): ClientDeVerificat[] {
  const suspendat = new Map(magazine.map((m) => [m.id, Boolean(m.suspended_until)]));
  const peClient = new Map<string, ClientDeVerificat & { inGratie: boolean }>();

  for (const a of abonamente) {
    if (!a.plan || !PLANURI_PLATITE.includes(a.plan)) continue;
    if (!a.stripe_customer_id || a.payment_failed_at) continue;
    /* Magazinul trebuie sa EXISTE in lista citita: un rand al unui magazin necitit nu face clientul verificabil. */
    if (!a.business_id || !suspendat.has(a.business_id)) continue;

    const client = peClient.get(a.stripe_customer_id)
      ?? { stripe_customer_id: a.stripe_customer_id, plan: a.plan, magazine: [], inGratie: false };
    if (suspendat.get(a.business_id)) client.inGratie = true;
    else client.magazine.push(a.business_id);
    peClient.set(a.stripe_customer_id, client);
  }

  return [...peClient.values()]
    .filter((c) => !c.inGratie && c.magazine.length > 0)
    .map(({ stripe_customer_id, plan, magazine: ale }) => ({ stripe_customer_id, plan, magazine: ale }));
}
