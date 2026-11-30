import type { IndiciiAbonament, RandDeCreat, RandTinta } from "./scriere";

/*
 * Regulile PURE ale webhookului Stripe despre „al cui e evenimentul” (etapa E3). Stau aici, nu in ruta, ca sa se
 * probeze dand cazuri: ruta cere semnatura Stripe, chei si o baza, deci acolo n-ar rula nicio proba.
 */

const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Numele campurilor din metadatele Stripe. Le scrie `api/stripe/checkout`, le citeste webhookul. */
export const META_MAGAZIN = "business_id";
export const META_MAGAZIN_NOU = "magazin_nou";

/**
 * Metadatele cu care pleaca o plata de abonament, pe langa cele de dinainte (`user_id`, `plan`, `interval`):
 * magazinul platit, sau semnul ca magazinul se creeaza abia dupa plata.
 */
export function metadateleMagazinului(magazin: { id: string } | null): Record<string, string> {
  return magazin ? { [META_MAGAZIN]: magazin.id } : { [META_MAGAZIN_NOU]: "1" };
}

/**
 * Indiciile unui eveniment, din metadatele abonamentului (sau ale sesiunii de plata).
 *
 * ⚠ Un `business_id` care nu arata a identificator se IGNORA, nu se trimite la baza: metadatele le scriem noi, dar
 * trec prin Stripe si se pot edita din panoul lor.
 * ⚠ `magazin_nou` conteaza numai FARA magazin: cand exista amandoua, magazinul castiga.
 */
export function indiciiDinMetadate(
  meta: Record<string, string> | null | undefined,
  customerId: string | null,
  subscriptionId: string | null,
): IndiciiAbonament {
  const brut = (meta?.[META_MAGAZIN] ?? "").trim();
  const businessId = ARATA_A_ID.test(brut) ? brut : null;
  return {
    businessId,
    magazinNou: !businessId && meta?.[META_MAGAZIN_NOU] === "1",
    userId: meta?.user_id?.trim() || null,
    customerId: customerId || null,
    subscriptionId: subscriptionId || null,
  };
}

/** Magazinele si conturile in asteptare pe care le priveste o tinta: randurile gasite plus cele de creat. */
export function magazineleTintei(tinta: {
  randuri: readonly Pick<RandTinta, "business_id" | "cont_in_asteptare">[];
  deCreat: readonly RandDeCreat[];
}): { magazine: string[]; conturiInAsteptare: string[] } {
  const magazine = new Set<string>();
  const conturi = new Set<string>();
  for (const r of tinta.randuri) {
    if (r.business_id) magazine.add(r.business_id);
    else if (r.cont_in_asteptare) conturi.add(r.cont_in_asteptare);
  }
  for (const d of tinta.deCreat) {
    if ("business_id" in d) magazine.add(d.business_id);
    else conturi.add(d.cont_in_asteptare);
  }
  return { magazine: [...magazine], conturiInAsteptare: [...conturi] };
}

/**
 * Randul poate fi scris de evenimentul acestui abonament FARA sa intrebam Stripe?
 * Da cand randul nu e legat de niciun abonament (copiat de pe cont), cand e legat chiar de acesta, sau cand
 * evenimentul nu-si cunoaste abonamentul. Altfel hotaraste `poatePreluaRandul` din ruta, care intreaba Stripe.
 */
export function randulUrmeazaAbonamentul(
  rand: Pick<RandTinta, "stripe_subscription_id">,
  subscriptionId: string | null,
): boolean {
  return !rand.stripe_subscription_id || !subscriptionId || rand.stripe_subscription_id === subscriptionId;
}

/**
 * Magazinele care intra in GRATIE cand un abonament e anulat: numai cele ale caror randuri nu sunt legate de ALT
 * abonament. Un magazin care intre timp si-a luat abonamentul lui nu se suspenda fiindca a murit cel vechi.
 */
export function magazineleAbonamentuluiAnulat(
  tinta: { randuri: readonly RandTinta[]; deCreat: readonly RandDeCreat[] },
  subscriptionId: string,
): string[] {
  const ale = tinta.randuri.filter((r) => !r.stripe_subscription_id || r.stripe_subscription_id === subscriptionId);
  return magazineleTintei({ randuri: ale, deCreat: tinta.deCreat }).magazine;
}

/**
 * La o plata noua, abonamentele VECHI ale aceluiasi client se anuleaza (planul vechi, la schimbare). Care dintre ele?
 *
 *  - cele care poarta in metadate chiar magazinul platit acum: da;
 *  - cele fara magazin in metadate (deschise inainte de E3, sau platite inainte de a exista magazinul): da, DAR numai
 *    daca clientul Stripe nu mai tine si alte randuri. Un client impartit de mai multe magazine (un cont vechi cu mai
 *    multe magazine pe acelasi abonament) nu-si pierde abonamentul comun fiindca unul dintre ele a platit separat;
 *  - cele care poarta ALT magazin: niciodata.
 */
export function seAnuleazaLaSchimbare(
  metaVechi: Record<string, string> | null | undefined,
  magazinPlatit: string | null,
  clientulMaiTineSiAlteRanduri: boolean,
): boolean {
  const alVechiului = indiciiDinMetadate(metaVechi, null, null).businessId;
  if (alVechiului) return alVechiului === magazinPlatit;
  return !clientulMaiTineSiAlteRanduri;
}
