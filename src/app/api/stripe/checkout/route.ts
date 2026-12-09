import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, getPriceId } from "@/lib/stripe";
import { consimtamantulCererii } from "@/lib/edinio-marketing/server/consimtamant-server";
import { lookupAnaf } from "@/lib/anaf/lookup";
import { rateLimit } from "@/lib/utils/rate-limit";
import {
  areCuiDeFacturare, firmaDinAnaf, firmaFaraAnaf, metadataFacturare,
  type FirmaFacturare, type FirmaManuala,
} from "@/lib/billing/firma-abonament";
import { magazinulNumit } from "@/lib/acces/magazin";
import { DOAR_PROPRIETARUL } from "@/lib/acces/cerinte";
import { clientulStripeAlPlatii } from "@/lib/abonament/client-stripe";
import { metadateleMagazinului } from "@/lib/abonament/eveniment";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulPlanului } from "@/lib/echipa/detalii-jurnal";
import { PLAN_LABELS } from "@/lib/plans";
import { poateAdaugaMagazine } from "@/lib/magazine-multiple/comutator-functie";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  const { plan, interval: rawInterval, return_to, cui, manual, business_id, magazin_nou } = await req.json() as {
    plan: string; interval?: string; return_to?: string; cui?: string; manual?: FirmaManuala;
    /** Magazinul pentru care se plateste. Fara el: magazinul in care lucreaza omul. */
    business_id?: string;
    /** Plata pentru un magazin care se creeaza abia DUPA ea („Adauga un magazin”), desi contul are deja magazine. */
    magazin_nou?: boolean;
  };
  /*
   * „Adaugă un magazin” (etapa E5 a lucrarii „magazine si roluri”): un cont care are deja un magazin plateste pentru
   * inca unul numai daca functia e pornita pentru el (`MAGAZINE_MULTIPLE`). Fara poarta de aici, cine isi scrie singur
   * cererea ar plati un abonament pe care `createBusiness` il refuza apoi. Sta inaintea oricarei alte verificari:
   * intai „are voie contul?”, apoi „e bun planul?”.
   */
  if (magazin_nou === true) {
    const areMagazin = await magazinulNumit(supabase, user.id, undefined, DOAR_PROPRIETARUL);
    if (areMagazin.fel === "eroare") return NextResponse.json({ error: "Magazinul nu a putut fi verificat. Incearca din nou." }, { status: 500 });
    if (areMagazin.fel !== "fara-magazin" && !poateAdaugaMagazine(user.id)) {
      return NextResponse.json({ error: "Contul tau are deja un magazin." }, { status: 403 });
    }
  }

  const interval: "monthly" | "annual" = rawInterval === "annual" ? "annual" : "monthly";
  const priceId = getPriceId(plan, interval);
  if (!priceId) {
    return NextResponse.json(
      { error: interval === "annual" ? "Planul anual nu este disponibil momentan." : "Plan invalid." },
      { status: 400 }
    );
  }

  /*
    FARA CUI NU SE PLATESTE. Factura abonamentului se emite pe firma din
    `businesses`; fara CUI iesea pe persoana fizica. Cine are deja un CUI bun nu
    vede nimic nou. Ceilalti primesc `cereCui`, clientul deschide fereastra
    „Date pentru factura" si revine cu CUI-ul, pe care il verificam AICI in ANAF:
    fereastra doar arata datele, nu le hotaraste. Reinnoirile automate nu trec pe
    aici, deci nu cer nimic nimanui.
  */
  /*
    PENTRU CARE MAGAZIN SE PLATESTE (etapa E3: abonamentul e al magazinului).
      - `magazin_nou`: niciunul inca; magazinul se creeaza dupa plata si ia abonamentul care il asteapta;
      - `business_id`: cel numit de pagina, DACA e al omului (un magazin strain raspunde „negasit”, nu cade pe altul);
      - fara niciunul: contul fara magazin plateste pentru unul nou (inscrierea), iar contul cu UN magazin, pentru
        el. Cu mai multe nu se ghiceste si nu se intreaba cookie-ul (etapa E5): cu doua file pe doua magazine, omul
        ar fi platit abonamentul celuilalt magazin.
  */
  const COLOANE_MAGAZIN = "id, business_name, store_name, cui";
  let magazin: { id: string; business_name: string; store_name: string | null; cui: string | null } | null = null;
  if (magazin_nou === true) {
    magazin = null;
  } else {
    const numit = await magazinulNumit(supabase, user.id, business_id, "abonament.administreaza", COLOANE_MAGAZIN);
    if (numit.fel === "eroare") return NextResponse.json({ error: "Magazinul nu a putut fi verificat. Incearca din nou." }, { status: 500 });
    if (numit.fel === "strain") return NextResponse.json({ error: "Magazin negasit." }, { status: 404 });
    if (numit.fel === "nenumit") return NextResponse.json({ error: "Reincarca pagina si incearca din nou." }, { status: 400 });
    magazin = numit.fel === "gasit" ? numit.magazin : null;
  }

  let firma: FirmaFacturare | null = null;
  if (!areCuiDeFacturare(magazin?.cui)) {
    if (!cui?.trim()) {
      return NextResponse.json(
        { error: "Completeaza CUI-ul firmei ca sa putem emite factura.", cereCui: true },
        { status: 422 },
      );
    }
    if (!rateLimit(`anaf:${user.id}`, 20, 60_000)) {
      return NextResponse.json({ error: "Prea multe cautari. Asteapta un minut.", cereCui: true }, { status: 429 });
    }
    const anaf = await lookupAnaf(cui);
    if (anaf.ok) {
      firma = firmaDinAnaf(anaf.company);
    } else {
      /*
        CAND ANAF NU DA FIRMA, NU SE OPRESTE VANZAREA. Fie nu raspunde (pica des),
        fie nu o gaseste (o firma noua apare la ei abia dupa cateva zile). Atunci
        se primeste firma scrisa de om in fereastra, cu un CUI care trece cifra de
        control si cu adresa completa (vezi `firmaFaraAnaf`).
      */
      const firmaDeMana = firmaFaraAnaf(cui, manual);
      if (!firmaDeMana) {
        return NextResponse.json(
          {
            error: anaf.reason === "not_found"
              ? "ANAF nu gaseste firma cu acest CUI. Verifica cifrele sau completeaza datele firmei."
              : "ANAF nu raspunde acum. Completeaza datele firmei si continua.",
            cereCui: true,
            manual: true,
          },
          { status: 422 },
        );
      }
      firma = firmaDeMana;
    }

    if (magazin) {
      // Numele afisat in magazin nu se schimba: vitrina arata `store_name ?? business_name`,
      // deci cand `store_name` lipseste, numele de pana acum se muta acolo.
      /* Cu cheia de serviciu, dupa poarta: in `businesses` baza lasa sa scrie doar proprietarul, nu si un membru. */
      const { error: eFirma } = await createAdminClient()
        .from("businesses")
        .update({
          cui: firma.cui,
          business_name: firma.business_name,
          ...(magazin.store_name ? {} : { store_name: magazin.business_name }),
          // Ce nu stim (ANAF cazut, camp gol la ei) nu sterge ce era deja scris.
          ...(firma.reg_com ? { reg_com: firma.reg_com } : {}),
          ...(firma.address ? { address: firma.address } : {}),
          ...(firma.city ? { city: firma.city } : {}),
          ...(firma.county ? { county: firma.county } : {}),
        })
        .eq("id", magazin.id);
      if (eFirma) {
        console.error("[checkout] datele firmei nu s-au putut salva:", eFirma);
        return NextResponse.json({ error: "Nu am putut salva datele firmei. Incearca din nou.", cereCui: true }, { status: 500 });
      }
    }
  }
  const facturare = firma ? metadataFacturare(firma) : {};

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const consim = await consimtamantulCererii();
  const cs = consim?.marketing ? "1" : "0";
  const vid = consim?.marketing ? consim.vid : undefined;

  /*
    ⚠ `{CHECKOUT_SESSION_ID}` NU E O VARIABILA DE-A NOASTRA. E un sablon pe care il
    inlocuieste Stripe la redirectionare, cu id-ul chiar al sesiunii platite.

    De ce e nevoie de el: `purchase` pleaca pe doua drumuri — din browser cand omul
    se intoarce, si din webhook cand banii chiar intra. Ca sa fie numarat O data,
    amandoua trebuie sa poarte ACELASI `event_id`. Id-ul magazinului nu putea fi
    acela: la ora webhook-ului magazinul inca nu exista. Id-ul sesiunii il stiu
    amandoi.

    ⚠ SE ADAUGA DOAR PE CALEA DE ONBOARDING, dinadins. Celelalte doua nu trag
    `purchase` din browser, deci n-au ce deduplica — iar drumul platii se atinge
    cat mai putin.
  */
  const successUrl =
    return_to === "onboarding" ? `${siteUrl}/onboarding/plan?success=1&sid={CHECKOUT_SESSION_ID}`
    /* „Adaugă un magazin”: tot cu id-ul sesiunii, fiindca magazinul se creeaza dupa plata, iar serverul intreaba Stripe. */
    : return_to === "magazin-nou" ? `${siteUrl}/dashboard/magazin-nou?success=1&sid={CHECKOUT_SESSION_ID}`
    : return_to === "reactivare" ? `${siteUrl}/reactivare?success=1`
    : `${siteUrl}/dashboard/settings?plan_success=1`;
  const cancelUrl =
    return_to === "onboarding" ? `${siteUrl}/onboarding/plan?cancelled=1`
    : return_to === "magazin-nou" ? `${siteUrl}/dashboard/magazin-nou?cancelled=1`
    : return_to === "reactivare" ? `${siteUrl}/reactivare`
    : `${siteUrl}/dashboard/settings`;

  // Clientul Stripe de refolosit, ca sa nu se dubleze: al MAGAZINULUI platit (sau al platii care isi asteapta
  // magazinul), nu al contului. Vezi `clientulStripeAlPlatii`.
  const existingCustomerId = await clientulStripeAlPlatii(supabase, user.id, magazin?.id ?? null);

  // NOTA: abonamentul vechi (la upgrade/reactivare) NU se anuleaza aici. Ar fi
  // periculos sa-l anulam inainte de plata: daca userul abandoneaza checkout-ul,
  // ar ramane fara abonament. Anularea vechiului abonament se face din webhook
  // (checkout.session.completed), abia dupa ce noua plata reuseste.

  // Build checkout session params
  const sessionParams: Parameters<typeof stripe.checkout.sessions.create>[0] = {
    mode: "subscription",
    payment_method_types: ["card"],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: user.id,
    /*
      ⚠ HOTARAREA CALATORESTE CU SESIUNEA. Webhook-ul care confirma plata vine de
      la serverele Stripe, nu de la browserul omului: acolo nu exista cookie-uri,
      deci nu are cum sa afle daca a acordat marketing. Singura clipa in care
      stim sigur e ACUM, cand el chiar apasa.

      `cs` = consimtamant. Se scrie „0" explicit, nu se omite: lipsa campului
      inseamna „sesiune deschisa inainte de poarta", si aia trebuie sa se
      deosebeasca de un refuz limpede.
    */
    /*
      ⚠ SI MAGAZINUL CALATORESTE CU SESIUNEA (`business_id`, sau `magazin_nou` cand magazinul se creeaza dupa plata).
      Webhookul scrie abonamentul pe magazinul numit aici; fara semn, l-ar cauta dupa clientul Stripe si dupa cont,
      ca la abonamentele deschise inainte de E3. Se pune si pe abonament: reinnoirile citesc metadatele LUI.
    */
    metadata: { user_id: user.id, plan, interval, cs, ...(vid ? { vid } : {}), ...facturare, ...metadateleMagazinului(magazin) },
    subscription_data: {
      metadata: { user_id: user.id, plan, interval, cs, ...(vid ? { vid } : {}), ...facturare, ...metadateleMagazinului(magazin) },
    },
  };

  // Reuse existing Stripe customer or pass email for new one
  if (existingCustomerId) {
    sessionParams.customer = existingCustomerId;
  } else {
    sessionParams.customer_email = user.email;
  }

  const session = await stripe.checkout.sessions.create(sessionParams);

  /*
   * In jurnalul magazinului ramane cine a pornit plata si pentru ce plan (docs/magazine-si-roluri/PLAN.md, 5.7).
   * Un magazin care inca nu exista (inscrierea, „Adaugă un magazin”) n-are jurnal.
   */
  if (magazin) {
    await noteazaFaptaCuDetaliu({
      magazinId: magazin.id, contId: user.id, actiune: "abonament.plata_pornita", permisiune: "abonament.administreaza",
      detalii: { ...detaliulPlanului(PLAN_LABELS[plan] ?? plan, interval) },
    });
  }

  // `firma` merge inapoi pentru onboarding: acolo magazinul se creeaza abia dupa
  // plata, iar `createBusiness` il primeste de la client.
  return NextResponse.json({ url: session.url, ...(firma ? { firma } : {}) });
}
