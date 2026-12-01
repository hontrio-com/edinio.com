import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { indiciiDinMetadate, magazineleAbonamentuluiAnulat, magazineleTintei, randulUrmeazaAbonamentul } from "./eveniment";
import {
  campuriPentruCont, oglindestePeCont, scrieAbonament, tintaAbonamentului,
  type CampuriAbonament, type RandDeCreat, type RandTinta,
} from "./scriere";

/*
 * CE FACE FIECARE EVENIMENT STRIPE CU ABONAMENTUL UNUI MAGAZIN (etapa E3 din docs/magazine-si-roluri/PLAN.md).
 *
 * Pana la E3 cele patru ramuri ale webhookului scriau planul pe CONT (`users_profile`, dupa `metadata.user_id`) si
 * ridicau sau puneau suspendarea pe TOATE magazinele contului. Acum planul se scrie pe randul din `abonamente_magazin`
 * al magazinului platit, iar suspendarea se atinge numai la magazinele acelui abonament: un om cu doua magazine si un
 * abonament neplatit ramane cu celalalt deschis.
 *
 * ═══ DE CE STAU AICI, NU IN RUTA ═══
 *
 * Ruta cere semnatura Stripe, chei si o baza, deci acolo nu ruleaza nicio proba. Iar regulile astea hotarasc daca un
 * comerciant care a platit are magazinul deschis. Aici primesc doar un client de baza si, unde trebuie, o functie care
 * citeste un abonament de la Stripe: se pot proba cap-coada cu o baza in memorie si un Stripe fals
 * (`scenarii-bani.test.ts`). In ruta raman semnatura, e-mailurile, factura fiscala si conversiile.
 *
 * Fiecare functie scrie abonamentul si, la fel, coloanele vechi de pe cont (`oglindestePeCont`), cat dureaza trecerea.
 */

type ClientBaza = SupabaseClient<Database>;

/** Statusurile Stripe care inseamna „abonamentul e viu”. Aceleasi ca in cronul de reconciliere. */
export const STATUSURI_VII: readonly string[] = ["active", "trialing", "past_due"];

/** Cat ii trebuie regulii „randul urmeaza abonamentul viu cel mai nou” dintr-un abonament Stripe. */
export interface AbonamentStripeVazut {
  status: string;
  /** Cand a fost creat, in secunde unix. */
  created: number;
}

/** Citeste un abonament de la Stripe. Arunca atunci cand Stripe nu raspunde. */
export type CitesteAbonamentStripe = (id: string) => Promise<AbonamentStripeVazut>;

/** Ce stim despre abonamentul unui eveniment, din obiectele Stripe si din metadatele puse de noi la plata. */
export interface EvenimentAbonament {
  metadata: Record<string, string> | null | undefined;
  customerId: string | null;
  subscriptionId: string | null;
}

export type Urmare =
  /**
   * Scris. `magazine` = magazinele atinse (pot lipsi: o plata care inca isi asteapta magazinul).
   * `sarite` apare numai la o factura platita si numai cand nu e gol: magazinele al caror rand NU s-a scris, fiindca e
   * legat de un abonament viu mai NOU decat cel al evenimentului. Banii s-au incasat insa: e semnul unui abonament
   * vechi ramas in viata dupa o schimbare de plan (anularea lui a cazut), adica al unei taxari duble. Ruta il striga.
   */
  | { fel: "scris"; magazine: string[]; sarite?: string[] }
  /** Nu e al nimanui cunoscut. Se scrie in jurnal si evenimentul se inchide: reluat, n-ar gasi altceva. */
  | { fel: "fara-tinta"; motiv: string }
  /** Baza n-a raspuns. Ruta raspunde 500 si Stripe reia evenimentul; toate scrierile de aici se pot repeta. */
  | { fel: "eroare"; mesaj: string };

/**
 * Un rand legat de ALT abonament Stripe: il poate scrie evenimentul acestui abonament?
 *
 * Regula: randul urmeaza abonamentul VIU cel mai NOU. Fara ea, o plata intarziata a abonamentului vechi (cel
 * inlocuit la o schimbare de plan) ar calca planul nou cu cel vechi: incidentul din 24.07, pe alta usa.
 *
 * ⚠ „NU STIU” SCRIE. Daca Stripe nu raspunde, evenimentul se scrie, ca inainte de E3: riscul de aici e un platitor
 * ramas neprelungit, iar acela costa mai mult decat o suprascriere rara, pe care urmatoarea plata o indreapta.
 */
export async function poatePreluaRandul(
  citeste: CitesteAbonamentStripe,
  legatDe: string,
  alEvenimentului: { created: number | null },
): Promise<boolean> {
  let vechi: AbonamentStripeVazut;
  try {
    vechi = await citeste(legatDe);
  } catch (err) {
    console.error("[abonament] abonamentul de care e legat randul nu s-a putut citi:", legatDe, err);
    return true;
  }
  if (!STATUSURI_VII.includes(vechi.status)) return true;
  if (alEvenimentului.created === null) return false;
  return alEvenimentului.created > vechi.created;
}

/** Scrie campurile pe abonamentul tintei si, la fel, pe coloanele vechi de pe cont. Intoarce magazinele atinse. */
async function scrieSiOglindeste(
  admin: ClientBaza,
  tinta: { randuri: readonly RandTinta[]; deCreat: readonly RandDeCreat[] },
  campuri: CampuriAbonament,
): Promise<{ eroare: string | null; magazine: string[] }> {
  const scris = await scrieAbonament(admin, tinta, campuri, "stripe");
  if (scris.eroare) return { eroare: scris.eroare, magazine: [] };
  /* Oglinda se socoteste din TINTA, nu din ce s-a scris: o ramura care nu creeaza randuri (plata esuata) tot trebuie
     sa ajunga pe cont, altfel banda de plata restanta n-ar aparea cat timp se citeste de pe cont. */
  const tintite = magazineleTintei(tinta);
  const eroareCont = await oglindestePeCont(admin, tintite, campuriPentruCont(campuri));
  return { eroare: eroareCont, magazine: [...new Set([...scris.magazine, ...tintite.magazine])] };
}

/** Pune sau ridica suspendarea (`businesses.suspended_until`) la magazinele date. */
async function scrieSuspendarea(admin: ClientBaza, magazine: readonly string[], pana: string | null): Promise<string | null> {
  if (magazine.length === 0) return null;
  const { error } = await admin.from("businesses").update({ suspended_until: pana }).in("id", [...magazine]);
  return error?.message ?? null;
}

/**
 * `checkout.session.completed`: un abonament NOU a fost platit.
 *
 * Al cui e: magazinul din metadate (plata pentru un magazin care exista) sau, cand magazinul se creeaza abia dupa
 * plata (inscriere, „Adauga un magazin”), un rand in asteptare pe care il ia magazinul nou. Abonamentele deschise
 * inainte de E3 n-au magazin in metadate: se regasesc dupa clientul Stripe.
 *
 * ⚠ PREIA randul si daca acesta era legat de alt abonament (planul vechi, la schimbare): de aceea aici nu se intreaba
 * `poatePreluaRandul`, ca la facturi. Ridica suspendarea magazinelor platite.
 */
export async function laAbonamentNou(
  admin: ClientBaza,
  ev: EvenimentAbonament & { plan: string; interval: "monthly" | "annual"; expiraLa: string },
): Promise<Urmare> {
  const tinta = await tintaAbonamentului(admin, indiciiDinMetadate(ev.metadata, ev.customerId, ev.subscriptionId));
  if (tinta.fel === "eroare") return tinta;
  if (tinta.fel === "necunoscuta") return { fel: "fara-tinta", motiv: tinta.motiv };

  const scris = await scrieSiOglindeste(admin, tinta, {
    plan: ev.plan,
    plan_expires_at: ev.expiraLa,
    plan_interval: ev.interval,
    stripe_customer_id: ev.customerId,
    stripe_subscription_id: ev.subscriptionId,
    payment_failed_at: null, // reactivare: curata orice stare de plata restanta
  });
  if (scris.eroare) return { fel: "eroare", mesaj: scris.eroare };

  const eSuspendare = await scrieSuspendarea(admin, scris.magazine, null);
  if (eSuspendare) return { fel: "eroare", mesaj: eSuspendare };
  return { fel: "scris", magazine: scris.magazine };
}

/**
 * `invoice.payment_succeeded`: o plata reusita, initiala sau reinnoire (si recuperarea dupa o plata esuata).
 *
 * Prelungeste planul, sterge semnul de plata restanta si ridica suspendarea, la magazinele ACESTUI abonament.
 * Un rand legat intre timp de un abonament mai nou nu se scrie cu planul celui vechi (`poatePreluaRandul`).
 * `magazine` gol nu e o eroare: factura fiscala se emite oricum, in ruta, pentru banii incasati.
 */
export async function laFacturaPlatita(
  admin: ClientBaza,
  citeste: CitesteAbonamentStripe,
  ev: EvenimentAbonament & { subscriptionCreated: number | null; plan: string; interval: "monthly" | "annual"; expiraLa: string },
): Promise<Urmare> {
  const tinta = await tintaAbonamentului(admin, indiciiDinMetadate(ev.metadata, ev.customerId, ev.subscriptionId));
  if (tinta.fel === "eroare") return tinta;
  if (tinta.fel === "necunoscuta") return { fel: "fara-tinta", motiv: tinta.motiv };

  const randuri: RandTinta[] = [];
  const sarite: string[] = [];
  let randuriTinta: readonly RandTinta[] = tinta.randuri;
  let deCreat: readonly RandDeCreat[] = tinta.deCreat;

  /*
   * ⚠⚠ O PLATA CARE SI-AR FACE UN RAND NOU IN ASTEPTARE: e o plata noua, ori abonamentul VECHI al unui magazin care
   * si-a schimbat planul? (01.12.2026)
   *
   * Orice abonament deschis la inscriere ori la „Adaugă un magazin” poarta pe veci semnul „magazin nou”. Dupa ce
   * magazinul lui isi schimba planul, randul trece pe abonamentul nou, iar cel vechi nu mai e legat de nimic. Daca
   * acela mai incaseaza o plata (anularea lui a cazut: omul plateste de doua ori), tinta nu gasea niciun rand si ii
   * facea unul NOU, platit, in asteptare: un magazin in plus pe care nu l-a cerut nimeni, fara nicio alarma.
   *
   * Il da de gol clientul Stripe, impreuna cu VARSTA: clientul e al unui magazin, iar abonamentul evenimentului e
   * mai VECHI decat cel de care e legat randul magazinului. Atunci evenimentul e al acelui magazin:
   *   - abonamentul de pe rand e viu: plata nu se scrie nicaieri (magazinul il plateste pe cel nou), iar magazinul se
   *     intoarce in `sarite`, ca ruta sa strige taxarea dubla;
   *   - abonamentul de pe rand a murit: cel vechi, inca viu, preia randul (regula „randul urmeaza abonamentul viu”).
   * Orice altceva ramane o plata noua, cu randul ei in asteptare, ca pana acum: clientul nu e al niciunui magazin,
   * randul magazinului nu e legat de nimic, abonamentul evenimentului e mai NOU (o plata pentru alt magazin facuta pe
   * acelasi client), ori Stripe nu spune. „Nu stiu” nu ia nimanui magazinul platit.
   */
  if (tinta.randuri.length === 0 && tinta.deCreat.some((d) => "cont_in_asteptare" in d) && ev.customerId && ev.subscriptionId && ev.subscriptionCreated !== null) {
    const { data: aleClientului, error } = await admin
      .from("abonamente_magazin").select("id, business_id, cont_in_asteptare, stripe_subscription_id")
      .eq("stripe_customer_id", ev.customerId).not("business_id", "is", null);
    if (error) return { fel: "eroare", mesaj: error.message };
    const dePreluat: RandTinta[] = [];
    for (const rand of aleClientului ?? []) {
      if (!rand.business_id || !rand.stripe_subscription_id || rand.stripe_subscription_id === ev.subscriptionId) continue;
      let dePeRand: AbonamentStripeVazut;
      try {
        dePeRand = await citeste(rand.stripe_subscription_id);
      } catch {
        continue;
      }
      if (ev.subscriptionCreated >= dePeRand.created) continue;
      if (STATUSURI_VII.includes(dePeRand.status)) sarite.push(rand.business_id);
      else dePreluat.push(rand);
    }
    if (sarite.length > 0 || dePreluat.length > 0) {
      console.log("[abonament] plata pe abonamentul vechi al unui magazin:", { eveniment: ev.subscriptionId, sarite, preluate: dePreluat.map((r) => r.business_id) });
      randuriTinta = dePreluat;
      deCreat = [];
    }
  }

  for (const rand of randuriTinta) {
    if (randulUrmeazaAbonamentul(rand, ev.subscriptionId)) { randuri.push(rand); continue; }
    /* `randulUrmeazaAbonamentul` a spus „nu”, deci randul e legat de alt abonament decat al evenimentului. */
    if (await poatePreluaRandul(citeste, rand.stripe_subscription_id as string, { created: ev.subscriptionCreated })) {
      randuri.push(rand);
    } else {
      console.log("[abonament] rand legat de un abonament mai nou, neatins:", { rand: rand.id, eveniment: ev.subscriptionId });
      if (rand.business_id) sarite.push(rand.business_id);
    }
  }

  const scris = await scrieSiOglindeste(admin, { randuri, deCreat }, {
    plan: ev.plan,
    plan_expires_at: ev.expiraLa,
    plan_interval: ev.interval,
    payment_failed_at: null,
    ...(ev.subscriptionId ? { stripe_subscription_id: ev.subscriptionId } : {}),
    ...(ev.customerId ? { stripe_customer_id: ev.customerId } : {}),
  });
  if (scris.eroare) return { fel: "eroare", mesaj: scris.eroare };

  const eSuspendare = await scrieSuspendarea(admin, scris.magazine, null);
  if (eSuspendare) return { fel: "eroare", mesaj: eSuspendare };
  return { fel: "scris", magazine: scris.magazine, ...(sarite.length > 0 ? { sarite } : {}) };
}

/**
 * `invoice.payment_failed`: Stripe a incercat plata si a esuat. Aprinde semnul de plata restanta.
 *
 * Randurile legate de ALT abonament nu se ating: plata esuata a unui abonament vechi nu aprinde banda pe un magazin
 * care il plateste la zi pe cel nou. Si aici NU se creeaza randuri: un rand facut doar ca sa poarte semnul ar avea
 * planul `free`. Unde randul lipseste inca (inainte de copierea de pe cont), semnul ajunge pe cont, de unde il ia
 * copierea.
 */
export async function laPlataEsuata(admin: ClientBaza, ev: EvenimentAbonament & { laOra: string }): Promise<Urmare> {
  const tinta = await tintaAbonamentului(admin, indiciiDinMetadate(ev.metadata, ev.customerId, ev.subscriptionId));
  if (tinta.fel === "eroare") return tinta;
  if (tinta.fel === "necunoscuta") return { fel: "fara-tinta", motiv: tinta.motiv };

  const randuri = tinta.randuri.filter((r) => randulUrmeazaAbonamentul(r, ev.subscriptionId));
  const semn = { payment_failed_at: ev.laOra };
  const scris = await scrieAbonament(admin, { randuri, deCreat: [] }, semn, "stripe");
  if (scris.eroare) return { fel: "eroare", mesaj: scris.eroare };
  const tintite = magazineleTintei({ randuri, deCreat: tinta.deCreat });
  const eroareCont = await oglindestePeCont(admin, tintite, semn);
  if (eroareCont) return { fel: "eroare", mesaj: eroareCont };
  return { fel: "scris", magazine: tintite.magazine };
}

/**
 * `customer.subscription.deleted`: Stripe a anulat abonamentul (reincercarile de plata s-au terminat, sau omul a
 * renuntat). Magazinele lui intra in gratie pana la `gratiePanaLa`; dupa aceea vitrina si panoul se inchid.
 *
 * NUMAI magazinele acestui abonament: un magazin care si-a luat intre timp alt abonament (randul lui e legat de
 * acela) nu se suspenda fiindca a murit cel vechi. Planul nu se schimba: ramane cel platit, cu data lui.
 */
export async function laAbonamentAnulat(
  admin: ClientBaza,
  ev: EvenimentAbonament & { subscriptionId: string; gratiePanaLa: string },
): Promise<Urmare> {
  const tinta = await tintaAbonamentului(admin, indiciiDinMetadate(ev.metadata, ev.customerId, ev.subscriptionId));
  if (tinta.fel === "eroare") return tinta;
  if (tinta.fel === "necunoscuta") return { fel: "fara-tinta", motiv: tinta.motiv };

  const magazine = magazineleAbonamentuluiAnulat(tinta, ev.subscriptionId);
  const eSuspendare = await scrieSuspendarea(admin, magazine, ev.gratiePanaLa);
  if (eSuspendare) return { fel: "eroare", mesaj: eSuspendare };
  return { fel: "scris", magazine };
}

/**
 * OMUL unui eveniment de plata: cui i se scrie (e-mailul, notificarea) si pe numele cui se pune factura.
 *
 * Metadatele abonamentului Stripe poarta contul care a DESCHIS plata. Abonamentul e insa al MAGAZINULUI: dupa o mutare
 * de proprietate contul acela e fostul proprietar, iar cand plata a deschis-o un administrator din echipa, e un membru.
 * In amandoua cazurile factura scrisa pe numele lui nu apare la proprietar (lista de facturi se citeste dupa
 * `user_id`), iar vestea unei plati esuate ajunge la cine nu mai raspunde de magazin. Gasit pe 01.12.2026, la prima
 * mutare de proprietate din productie.
 *
 *  - toate magazinele evenimentului au ACELASI proprietar: el;
 *  - niciun magazin (o plata care inca isi asteapta magazinul), proprietari diferiti (un abonament vechi care acopera
 *    magazine ajunse la oameni diferiti) ori o citire cazuta: contul din eveniment, ca pana acum. „Nu stiu” nu muta
 *    vestea la altcineva.
 */
export async function omulEvenimentului(
  admin: ClientBaza,
  magazine: readonly string[],
  contDinEveniment: string,
): Promise<string> {
  if (magazine.length === 0) return contDinEveniment;
  const { data, error } = await admin.from("businesses").select("user_id").in("id", [...magazine]);
  if (error) {
    console.error("[abonament] proprietarii magazinelor platite nu s-au putut citi:", error.message);
    return contDinEveniment;
  }
  const proprietari = new Set((data ?? []).map((m) => m.user_id).filter((id): id is string => !!id));
  return proprietari.size === 1 ? [...proprietari][0] : contDinEveniment;
}
