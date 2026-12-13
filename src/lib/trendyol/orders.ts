// Trendyol order ingestion. Trendyol collects payment and delegates fulfillment to
// the seller via its contracted cargo: orders flow back as shipment packages via
// the order webhook (primary) and a polling safety net. Each ingested package
// becomes a normal Edinio order (order_source.marketplace="trendyol", payment
// already "paid") plus a trendyol_orders side row holding the Trendyol-specific
// per-line lineIds, statuses and cargo tracking needed to fulfil in Faza 4.
//
// Idempotent on shipmentPackageId. It does NOT go through the storefront checkout,
// so it never triggers Edinio payment capture or auto-invoicing. Money fields are
// plain decimals (Trendyol, unlike About You, does not use minor units).

import type { SupabaseClient } from "@supabase/supabase-js";
import { impingeStoculPeCeleLalteCanale } from "@/lib/marketplace/stoc-pe-canale";
import { logError } from "@/lib/error-logger";
import { EroareCitireBaza, randCitit } from "@/lib/supabase/rand-citit";
import type { Database } from "@/types/database.types";
import type { TrendyolSyncContext } from "./sync";
import { getOrders, isTrendyolError } from "./client";
import { edinioStatusForTrendyol } from "./webhooks";
import type { TrendyolShipmentPackage, TrendyolStoreFront } from "./types";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { dataDeScris, indreptareaDatei } from "./data-comenzii";
import { vitrinaDeDestinatie } from "./vitrina-comenzii";
import { patchTrendyolConfig } from "./config";
// Regula marcajului e comuna cu About You, deci sta in `lib/marketplace`.
export { marcajUrmator } from "@/lib/marketplace/marcaj";

type Db = SupabaseClient<Database>;

function num(v: unknown): number { return typeof v === "number" && Number.isFinite(v) ? v : 0; }
function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100; }

function toSideLines(pkg: TrendyolShipmentPackage) {
  return (Array.isArray(pkg.lines) ? pkg.lines : []).map((l) => ({
    lineId: l.lineId,
    barcode: l.barcode ?? null,
    quantity: l.quantity,
    status: l.orderLineItemStatusName ?? null,
  }));
}

/**
 * Clientul si adresa, aduse la forma pe care o citeste restul aplicatiei.
 *
 * ⚠ Adresa se NORMALIZEAZA, nu se copiaza.
 *
 * Trendyol trimite `address1`, `district`, `postalCode`, `countryCode`; Edinio
 * citeste peste tot `address`, `county`, `postal_code`, `country`. Scris ca
 * atare, obiectul trecea de tipuri si de baza de date, dar comanda aparea cu
 * adresa GOALA in panou, pe factura si pe AWB — adica exact acolo unde e
 * nevoie de ea. Campurile brute raman langa cele normalizate: nu strica nimic
 * si pastreaza ce n-am tradus (`neighborhood`, `id`).
 */
function parseCustomer(pkg: TrendyolShipmentPackage): { name: string; phone: string; email: string | null; address: Record<string, unknown> } {
  const a = (pkg.shipmentAddress ?? {}) as Record<string, unknown>;
  const str = (o: Record<string, unknown>, k: string) => {
    const v = o[k];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const name = [pkg.customerFirstName, pkg.customerLastName].filter(Boolean).join(" ")
    || str(a, "fullName") || [str(a, "firstName"), str(a, "lastName")].filter(Boolean).join(" ") || "Client Trendyol";
  const phone = str(a, "phone") || "";
  const email = pkg.customerEmail || null;

  /*
   * Strada: `address1` (+`address2`), nu `fullAddress`.
   *
   * `fullAddress` e o concatenare facuta de ei, cu orasul lipit la coada si spatii
   * multiple in mijloc: „str. Panselutelor, nr24      Dumbravita". Pusa pe AWB,
   * curierul primeste orasul de doua ori.
   */
  const strada = [str(a, "address1"), str(a, "address2")].filter(Boolean).join(", ")
    || str(a, "fullAddress")
    || "";
  const address: Record<string, unknown> = {
    ...a,
    address: strada,
    city: str(a, "city") ?? "",
    /*
     * Judetul e in `countyName`, verificat pe comenzi reale: „Timis",
     * „Constanța", „București".
     *
     * NU in `district`, care doar repeta orasul („Dumbravita" / „Dumbravita"),
     * si nici in `stateName`, care vine gol. Ghicit gresit, comenzile ar fi
     * plecat la curier cu judetul „Dumbravita" — o localitate care exista, deci
     * nici macar n-ar fi picat vizibil la validare.
     */
    county: str(a, "countyName") ?? str(a, "stateName") ?? "",
    postal_code: str(a, "postalCode") ?? "",
    country: str(a, "countryCode") ?? "",
  };
  return { name, phone, email, address };
}

/**
 * Consuma stocul comenzii, o singura data, si spune daca a reusit.
 *
 * Chemat de AMANDOUA ramurile — si la comanda noua, si la una care exista deja.
 * A doua chemare e tocmai reparatia: `consuma_stoc_comanda_marketplace` e
 * idempotenta prin marcajul `stoc_marketplace_la`, deci daca prima incercare a
 * picat, sincronizarea urmatoare o duce la capat; daca a reusit, a doua nu face
 * nimic (`deja: true`).
 *
 * Se cheama SI cu liste goale (pachet deja anulat, sau fara produse mapate):
 * atunci marcheaza „n-a consumat nimic" si nu se mai reincearca la infinit.
 */
async function consumaStoculComenzii(
  admin: Db, ctx: TrendyolSyncContext, orderId: string,
  qtyByProduct: Map<string, number>,
  qtyByVariant: Map<string, { product_id: string; variant_title: string; quantity: number }>,
): Promise<"ok" | "failed"> {
  const produse = [...qtyByProduct.entries()].map(([product_id, quantity]) => ({ product_id, quantity }));
  const variante = [...qtyByVariant.values()];
  const { data: rez, error } = await admin.rpc("consuma_stoc_comanda_marketplace", {
    p_order_id: orderId, p_business_id: ctx.businessId,
    p_produse: produse, p_variante: variante,
  });
  const r = rez as { gasit?: boolean; deja?: boolean; lipsa?: unknown[] } | null;
  if (error || r?.gasit !== true) {
    await logError({
      action: "trendyol/orders", message: error?.message ?? "consumul de stoc n-a raspuns valid",
      details: { orderId, raspuns: r }, businessId: ctx.businessId, severity: "critical",
    });
    return "failed";
  }
  if (!r.deja && Array.isArray(r.lipsa) && r.lipsa.length > 0) {
    await logError({
      action: "trendyol/orders",
      message: "Comanda de marketplace a cerut mai mult stoc decat exista; s-a scazut cat s-a putut.",
      details: { orderId, lipsa: r.lipsa }, businessId: ctx.businessId, severity: "warning",
    });
  }
  return "ok";
}

/**
 * ⚠ Marginea la care o citire picata devine `"failed"`, nu o hotarare gresita.
 *
 * `"failed"` opreste avansarea cursorului (vezi `pollPackages`), deci pachetul se reciteste.
 * Prinsa mai adanc, fiecare citire ar fi trebuit sa stie singura ce sa faca; neprinsa deloc,
 * o pana pe UN pachet ar fi rupt pagina intreaga.
 */
/**
 * Porneste citirea unei vitrine din alta tara, la primul pachet vazut de acolo.
 *
 * De ce si cum se afla tara: `vitrina-comenzii.ts`. Lista (`cross_country_storefronts`) e citita de
 * `pollPackagesToateVitrinele` si de retururi; pana acum nu o scria nimeni, deci comenzile din strainatate veneau doar
 * prin notificari, iar cele vechi abia la livrare, cu data zilei in care le vedeam.
 *
 * ⚠ NU ARUNCA si nu schimba verdictul pachetului: e o notita, iar pachetul a intrat deja. Scrierea pierduta se reface
 * singura la urmatorul pachet din acea tara.
 *
 * ⚠ Doua cereri deodata pot scrie fiecare lista ei (imbinarea inlocuieste cheia intreaga), deci una dintre vitrine
 * poate lipsi pana la urmatorul ei pachet. Nu se pierde nimic: marcajul vitrinei nu exista inca, iar citirea ei
 * porneste cu o luna in urma.
 */
async function noteazaVitrinaDeDestinatie(admin: Db, ctx: TrendyolSyncContext, pkg: TrendyolShipmentPackage): Promise<void> {
  try {
    const origine = (ctx.auth.storefront ?? "RO") as TrendyolStoreFront;
    const vitrina = vitrinaDeDestinatie(pkg, origine);
    if (!vitrina) return;
    const stiute = Array.isArray(ctx.config.cross_country_storefronts) ? ctx.config.cross_country_storefronts : [];
    if (stiute.includes(vitrina)) return;
    const noi = [...stiute, vitrina];
    const scris = await patchTrendyolConfig(admin as never, ctx.businessId, { cross_country_storefronts: noi });
    if (!scris) return;
    /* Aceeasi rulare mai vede pachete din aceeasi tara: fara asta, fiecare ar mai scrie o data. */
    ctx.config.cross_country_storefronts = noi;
    await logError({
      action: "trendyol/comenzi",
      message: `comenzi din alta tara (${vitrina}): de acum se citesc si de pe vitrina aceea`,
      details: { vitrina, vitrine: noi, shipmentPackageId: pkg?.shipmentPackageId ?? null },
      businessId: ctx.businessId, severity: "info",
    });
  } catch (e) {
    console.error("[trendyol/comenzi] vitrina de destinatie nu s-a putut nota:", e instanceof Error ? e.message : e);
  }
}

/**
 * Indreapta data unei comenzi DEJA scrise, cand a fost scrisa mult dupa ce a fost pusa.
 *
 * Se cheama la fiecare revedere a pachetului, deci comenzile intrate „cu data de azi” inainte de reparatie se
 * indreapta singure cand vitrina lor e recitita. O singura instructiune, cu garda in ea: atinge randul numai daca
 * `created_at` e peste prag, deci a doua oara nu mai gaseste nimic de scris.
 *
 * ⚠ NU schimba verdictul pachetului: o indreptare cazuta se reia la revederea urmatoare.
 */
async function indreaptaDataComenzii(admin: Db, ctx: TrendyolSyncContext, orderId: string, pkg: TrendyolShipmentPackage): Promise<void> {
  const i = indreptareaDatei(pkg);
  if (!i) return;
  const { error } = await admin.from("orders")
    .update({ created_at: i.data } as never)
    .eq("id", orderId).eq("business_id", ctx.businessId)
    .gt("created_at", i.scrisaDupa);
  if (error) {
    await logError({
      action: "trendyol/comenzi", message: `data comenzii nu s-a putut indrepta: ${error.message}`,
      details: { orderId }, businessId: ctx.businessId, severity: "warning",
    });
  }
}

export async function ingestPackage(admin: Db, ctx: TrendyolSyncContext, pkg: TrendyolShipmentPackage): Promise<"created" | "updated" | "skipped" | "failed"> {
  try {
    const verdict = await ingestPackageCitit(admin, ctx, pkg);
    if (verdict === "created" || verdict === "updated") await noteazaVitrinaDeDestinatie(admin, ctx, pkg);
    return verdict;
  } catch (e) {
    if (e instanceof EroareCitireBaza) {
      await logError({
        action: "trendyol/orders",
        message: `pachetul nu s-a putut citi din baza: ${e.message}`,
        details: { shipmentPackageId: pkg?.id }, businessId: ctx.businessId, severity: "warning",
      });
      return "failed";
    }
    throw e;
  }
}

async function ingestPackageCitit(admin: Db, ctx: TrendyolSyncContext, pkg: TrendyolShipmentPackage): Promise<"created" | "updated" | "skipped" | "failed"> {
  const packageId = pkg.shipmentPackageId != null ? String(pkg.shipmentPackageId) : undefined;
  if (!packageId) return "skipped";
  const now = new Date().toISOString();
  const sideLines = toSideLines(pkg);
  const edinioStatus = edinioStatusForTrendyol(pkg.status ?? pkg.shipmentPackageStatus);
  const tracking = pkg.cargoTrackingNumber != null ? String(pkg.cargoTrackingNumber) : null;

  // Resolve product ids from barcode (variant -> product) for names + stock.
  const lines = Array.isArray(pkg.lines) ? pkg.lines : [];
  const barcodes = [...new Set(lines.map((l) => l.barcode).filter(Boolean) as string[])];
  const info = new Map<string, { productId: string | null; variantTitle: string | null }>();
  if (barcodes.length > 0) {
    const { data: vs, error: eVar } = await admin
      .from("trendyol_variants").select("barcode, product_id, variant_title").eq("business_id", ctx.businessId).in("barcode", barcodes);
    /*
     * „Nu exista mapare" si „n-am putut CITI maparea" sunt doua lucruri diferite.
     *
     * Fara verificare, o citire picata dadea o harta goala -> `product_id` null ->
     * comanda intra, stocul nu se scade, iar randul lateral scris facea ca
     * sincronizarea urmatoare sa nu mai incerce. Un incident de doua secunde
     * devenea permanent. Se iese INAINTE sa se scrie ceva.
     */
    if (eVar) {
      await logError({
        action: "trendyol/orders", message: `maparea codurilor de bare nu s-a putut citi: ${eVar.message}`,
        details: { packageId }, businessId: ctx.businessId, severity: "critical",
      });
      /*
       * „failed", NU „skipped".
       *
       * `pollPackages` nu socotea `skipped` drept esec, deci marcajul de timp
       * avansa peste o comanda pe care n-am reusit s-o citim — si dupa ce iesea
       * din fereastra, se pierdea definitiv. Comentariul spunea corect ca „nu
       * exista mapare" si „n-am putut citi maparea" sunt lucruri diferite;
       * fluxul de control nu-l respecta.
       */
      return "failed";
    }
    for (const v of vs ?? []) {
      info.set(v.barcode, { productId: v.product_id, variantTitle: v.variant_title ?? null });
    }
  }

  /*
   * ⚠ UN PACHET DEJA ANULAT NU CONSUMA STOC.
   *
   * Daca Edinio vede pentru prima data un pachet care e deja `Cancelled`,
   * `Returned` sau `Unsupplied`, comanda se NASTE anulata — deci nu va exista
   * nicio tranzitie `activ -> anulat` care sa elibereze mai tarziu. Consumat la
   * nastere, stocul ramanea scazut pe vecie.
   *
   * About You facea deja asta, filtrand liniile anulate. Trendyol nu.
   */
  const terminal = edinioStatus === "cancelled" || edinioStatus === "refunded";
  const qtyByProduct = new Map<string, number>();
  // Si pe COMBINATIE, nu doar pe produs: vezi migratia `2026-08-19-stoc-marketplace`.
  const qtyByVariant = new Map<string, { product_id: string; variant_title: string; quantity: number }>();
  const edinioItems = lines.map((l) => {
    const pid = l.barcode ? info.get(l.barcode)?.productId ?? null : null;
    const qty = num(l.quantity) || 1;
    if (pid && !terminal) qtyByProduct.set(pid, (qtyByProduct.get(pid) ?? 0) + qty);
    const vt = l.barcode ? info.get(l.barcode)?.variantTitle ?? null : null;
    if (pid && vt && !terminal) {
      const k = `${pid}::${vt}`;
      const e = qtyByVariant.get(k);
      if (e) e.quantity += qty;
      else qtyByVariant.set(k, { product_id: pid, variant_title: vt, quantity: qty });
    }
    const price = num(l.lineUnitPrice) || num(l.price);
    /* ⚠ Garantia SGR pe linie: se pastreaza, nu se aduna la pret. Vezi nota din ingest. */
    const sgr = num(l.lineSgrFee);
    return {
      product_id: pid, name: l.productName ?? `Barcode ${l.barcode}`, barcode: l.barcode ?? null,
      price, quantity: qty, ...(sgr > 0 ? { sgr } : {}),
    };
  });

  /*
   * ═══ ⚠ „N-AM PUTUT INTREBA" NU E „PACHET NOU" (26.08.2026) ═══
   *
   * Forma dinainte nu citea `error`. O pana de o clipa dadea `existing = null`, iar de acolo
   * se pleaca pe calea de PACHET NOU pentru unul pe care il avem deja:
   *
   *   - se creeaza a doua comanda pentru acelasi colet;
   *   - se consuma stocul inca o data;
   *   - iar garda „un eveniment vechi nu rescrie unul nou" nu mai are cu ce compara, deci
   *     un `Delivered` poate fi readus pe `Picking`.
   *
   * Aruncarea e prinsa la marginea lui `ingestPackage` si devine `"failed"` — verdictul care
   * OPRESTE avansarea cursorului, deci pachetul se reciteste la trecerea urmatoare.
   */
  const existing = randCitit<{ id: string; order_id: string | null; last_modified_date: number | null }>(
    "trendyol.pachetulCunoscut", await admin
      .from("trendyol_orders").select("id, order_id, last_modified_date")
      .eq("business_id", ctx.businessId).eq("shipment_package_id", packageId).maybeSingle() as never);

  /*
   * ═══ ⚠ UN PACHET SPART NU E O COMANDA NOUA (26.08.2026) ═══
   *
   * Cand comerciantul anuleaza doar o parte dintr-un pachet, Trendyol il SPARGE si da restului
   * un `shipmentPackageId` NOU. La noi, randul lateral se cauta dupa acel id — deci pachetul nou
   * nu se gasea, se facea o comanda NOUA, si `consuma_stoc_comanda_marketplace` scadea A DOUA
   * OARA aceleasi bucati.
   *
   * ⚠ IAR PACHETUL VECHI, ajuns pe `UnSupplied`, elibera la randul lui TOT `stoc_rezervat`-ul
   * comenzii vechi — inclusiv al marfii care chiar pleaca la client pe pachetul nou. Stocul
   * urca inapoi cu bucatile alea, se impinge pe toate canalele, si se vinde ce nu mai exista.
   *
   * ⚠ EI NE SPUN LEGATURA, si n-o citeam: `originPackageIds` da id-ul pachetului INITIAL, si se
   * completeaza chiar dupa anulare sau spargere. Cu el, pachetul nou se leaga de ACEEASI comanda
   * si nu mai consuma nimic a doua oara.
   */
  let dinPachetulVechi: { id: string; order_id: string | null } | null = null;
  if (!existing) {
    const brute = pkg.originPackageIds;
    const parinti = (Array.isArray(brute) ? brute : brute != null ? [brute] : [])
      .map((x) => String(x).trim())
      .filter((x) => x && x !== packageId);
    for (const parinte of parinti) {
      const gasit = randCitit<{ id: string; order_id: string | null }>(
        "trendyol.pachetulParinte", await admin
          .from("trendyol_orders").select("id, order_id")
          .eq("business_id", ctx.businessId).eq("shipment_package_id", parinte)
          .not("order_id", "is", null).maybeSingle() as never);
      if (gasit?.order_id) { dinPachetulVechi = gasit; break; }
    }
  }
  const modificatLa = Number.isFinite(Number(pkg.lastModifiedDate)) ? Number(pkg.lastModifiedDate) : null;
  if (existing) {
    const ex = existing as { id: string; order_id: string | null; last_modified_date: number | null };
    /*
     * ⚠ UN EVENIMENT VECHI NU RESCRIE UNUL NOU.
     *
     * Doua surse scriu aici — cronul si webhook-ul — si nimic nu garanta
     * ordinea intre ele. O pagina de cron pornita inainte de webhook putea
     * ajunge dupa el si sa readuca pachetul pe „Picking" peste „Delivered": nu
     * doar un status gresit in panou, ci si o trecere prin
     * `tranzitieComandaMarketplace` care REZERVA din nou stocul unei comenzi
     * deja expediate.
     *
     * `lastModifiedDate` e ceasul lor, singurul comun celor doua cai. Egal
     * inseamna „acelasi eveniment", deci tot se sare: reluarea nu aduce nimic.
     *
     * Garda opreste STATUSUL si tranzitia, nu si consumul de stoc de mai jos:
     * acela e idempotent si e tocmai reparatia unui consum picat anterior. O
     * iesire devreme ar inchide o gaura deschizand alta, exact ca in cazul
     * documentat mai jos.
     */
    const evenimentVechi = modificatLa != null && ex.last_modified_date != null
      && modificatLa <= ex.last_modified_date;
    if (!evenimentVechi) {
      /*
       * ⚠ `last_modified_date` NU SE SCRIE AICI.
       *
       * Marcajul de ordine nu are voie sa avanseze inaintea pasului pe care il
       * protejeaza. Scris odata cu statusul, o tranzitie care pica imediat dupa
       * (lock timeout, indisponibilitate) lasa marcajul deja avansat — iar
       * reluarea urmatoare vede „eveniment vechi" si sare peste tranzitie
       * pentru totdeauna. Adica exact defectul reparat mai jos, reintrodus pe
       * alt drum: comanda ramane pe statusul vechi cu stocul REZERVAT, iar
       * comerciantul expediaza o comanda pe care Trendyol a anulat-o.
       *
       * Se scrie la final, dupa ce tranzitia a raspuns.
       */
      await admin.from("trendyol_orders")
        .update({
          status: pkg.status ?? "Created", lines: sideLines as never, cargo_tracking_number: tracking,
          last_synced_at: now, updated_at: now,
        } as never)
        .eq("id", ex.id);
    }
    /*
     * Ciclul de viata trece prin ACELASI motor ca panoul si loturile.
     *
     * Aici se scria direct in `orders`, deci o anulare venita de la Trendyol punea
     * statusul pe `cancelled` si LASA STOCUL CONSUMAT — tocmai pe sursa de comenzi
     * pe care n-o controlam si care anuleaza cel mai des.
     */
    /*
     * ⚠ REZULTATUL TRANZITIEI SE CITESTE.
     *
     * Era aruncat, si tocmai pe ramura pe care ajunge o ANULARE venita de la
     * Trendyol (comanda exista deja de la ingestul initial). Cand tranzitia pica,
     * `aplica_tranzitia_comenzii` nu scrie nimic: statusul ramane vechi si stocul
     * ramane REZERVAT. Ingestul iesea totusi „updated", `ok` ramanea `true`, iar
     * marcajul de timp sarea peste comanda — cu doar cinci minute de suprapunere,
     * pierderea era definitiva de la rularea urmatoare.
     *
     * Rezultat: comerciantul pregateste si expediaza o comanda pe care Trendyol
     * a anulat-o, iar marfa ramane blocata in `stoc_rezervat` — produsul pare
     * epuizat pe toate celelalte canale.
     */
    let reiaTranzitia = false;
    if (ex.order_id && !evenimentVechi) {
      const t = await tranzitieComandaMarketplace(admin, {
        orderId: ex.order_id, businessId: ctx.businessId,
        status: edinioStatus, sursa: "trendyol",
        campuriSuplimentare: { tracking_number: tracking },
        /*
         * ═══ ⚠ „RETURNAT" NU INSEAMNA „INAPOI PE RAFT" (26.08.2026) ═══
         *
         * `aplica_tranzitia_comenzii` trateaza `refunded` si `cancelled` la fel: amandoua
         * intorc vanzarea, deci elibereaza stocul INTREGII comenzi. Pentru o anulare
         * (`Cancelled`, `Unsupplied`, `UnPacked`) e corect — marfa n-a plecat nicaieri.
         *
         * Pentru un RETUR nu. Trendyol are retururi pe LINIE si pe cantitate: dintr-o
         * comanda de trei produse clientul poate intoarce unul, iar pachetul devine
         * `Returned`. Repus automat, stocul creste cu trei.
         *
         * ⚠ Si marfa intoarsa nu e mereu vandabila: vine desfacuta, incompleta, ori pur si
         * simplu alta. Aceeasi hotarare s-a luat pentru eMAG cu o zi inainte, si acolo se
         * vede si mai limpede — modulul de retururi spune negru pe alb ca omul o pune inapoi
         * de mana, dupa ce se uita la ea.
         *
         * ⚠ SE UITA LA STATUSUL EDINIO, nu la cel Trendyol: `Returned` e singurul care
         * ajunge la `refunded`, dar daca maine mai apare unul, regula tine oricum.
         */
        elibereazaStoc: edinioStatus !== "refunded",
      });
      // `definitiv` NU blocheaza: un singur pachet otravit ar ingheta fereastra
      // magazinului pentru totdeauna. Vezi `RezultatTranzitie`.
      if (t === "reincearca") reiaTranzitia = true;
    }
    /*
     * ⚠ RANDUL LATERAL EXISTA NU INSEAMNA CA INGESTUL S-A TERMINAT.
     *
     * Aici se intorcea „updated" imediat, deci nu se mai ajungea NICIODATA la
     * consumul de stoc. Iar consumul e tocmai partea care poate pica singura: un
     * timeout de doua secunde lasa `stoc_marketplace_la` NULL, si sincronizarea
     * urmatoare intra pe ramura asta si se intoarce. Functia din baza era
     * reparabila; apelantul sarea peste reparatie.
     *
     * Starea „ingest complet" nu e „exista rand lateral", ci
     * „exista comanda SI `stoc_marketplace_la` nu e NULL".
     */
    if (ex.order_id) {
      const r = await consumaStoculComenzii(admin, ctx, ex.order_id, qtyByProduct, qtyByVariant);
      if (r === "failed") return "failed";

    /*
     * ⚠ SI PE CELELALTE CANALE. Stocul tocmai s-a schimbat, iar eMAG, About You si restul inca il au
     * pe cel vechi si continua sa-l vanda. Vezi `impingeStoculPeCeleLalteCanale`:
     * fara pasul asta, „un singur inventar" e adevarat doar cat timp se vinde pe un
     * singur canal.
     */
      await impingeStoculPeCeleLalteCanale(ctx.businessId, [...qtyByProduct.keys()], "trendyol");
      /* Comanda scrisa candva cu data intrarii, nu cu a ei: se indreapta la revedere. Vezi `data-comenzii.ts`. */
      await indreaptaDataComenzii(admin, ctx, ex.order_id, pkg);
    }
    /*
     * Marcajul de ordine se aseaza ABIA ACUM, cand toti pasii au trecut.
     *
     * Daca tranzitia cere reluare, marcajul ramane cel vechi: trecerea urmatoare
     * reintra pe aceeasi ramura si duce treaba la capat, in loc s-o considere
     * un eveniment deja procesat.
     */
    if (!evenimentVechi && !reiaTranzitia && modificatLa != null) {
      await admin.from("trendyol_orders")
        .update({ last_modified_date: modificatLa } as never)
        .eq("id", ex.id);
    }
    /*
     * Iesirea pe esecul tranzitiei sta AICI, nu imediat dupa ea: un `return` mai
     * sus ar sari peste consumul de stoc, care e tocmai reparatia unui consum
     * picat anterior. S-ar inchide o gaura deschizand alta — o comanda cu
     * `stoc_marketplace_la` NULL n-ar mai fi dusa la capat niciodata.
     */
    return reiaTranzitia ? "failed" : "updated";
  }

  const total = num(pkg.packageTotalPrice) || num(pkg.totalPrice) || edinioItems.reduce((s, i) => s + i.price * i.quantity, 0);

  /*
   * ═══ ⚠ GARANTIA SGR, PASTRATA DAR NEADUNATA (26.08.2026) ═══
   *
   * Trendyol a adaugat in 2026 `lineSgrFee` si `totalSgrFee` pe comenzi si pe retururi. Noi
   * stiam SGR doar pe partea de PRODUS — cat declaram la publicare (`sgrPrice`) — si pe
   * comanda nu-l citeam deloc.
   *
   * ⚠ NU SE ADUNA LA TOTAL. `packageTotalPrice` e ce a platit clientul, iar daca garantia e
   * deja inauntru, adunarea ar umfla comanda si ar strica si rambursul, si contabilitatea. Se
   * pastreaza ca sa se poata VERIFICA — si ca la primul retur cu SGR sa existe cifra, nu o a
   * doua presupunere.
   */
  const sgrPachet = num(pkg.totalSgrFee);
  const vatAmount = round2(lines.reduce((s, l) => {
    const lineTotal = num(l.lineUnitPrice) * num(l.quantity);
    const vr = num(l.vatRate);
    return s + (vr > 0 ? lineTotal - lineTotal / (1 + vr / 100) : 0);
  }, 0));
  const subtotal = round2(total - vatAmount);
  const cust = parseCustomer(pkg);

  /*
   * ═══ ⚠ PACHETUL SPART SE LEAGA DE COMANDA VECHE, NU FACE UNA NOUA ═══
   *
   * Vezi nota lunga de la `dinPachetulVechi`. Se scrie randul lateral pentru id-ul NOU, dar
   * aratand spre ACEEASI comanda — deci nu se creeaza nimic si nu se consuma nimic a doua oara.
   *
   * ⚠ SI NU SE CONSUMA STOC. Bucatile ramase erau deja rezervate de comanda veche; consumate
   * inca o data, stocul ar fi scazut de doua ori pentru aceeasi marfa.
   */
  if (dinPachetulVechi?.order_id) {
    const acumIso = new Date().toISOString();
    const { error: eLegat } = await admin.from("trendyol_orders").upsert({
      business_id: ctx.businessId,
      order_id: dinPachetulVechi.order_id,
      shipment_package_id: packageId,
      order_number: pkg.orderNumber ?? null,
      status: pkg.shipmentPackageStatus ?? pkg.status ?? "Created",
      currency: pkg.currencyCode ?? null,
      cargo_tracking_number: tracking,
      lines: (pkg.lines ?? []) as never,
      last_modified_date: modificatLa,
      last_synced_at: acumIso,
      updated_at: acumIso,
    } as never, { onConflict: "business_id,shipment_package_id" });
    if (eLegat) throw new EroareCitireBaza("trendyol.legareaPachetuluiSpart", eLegat.message);

    await logError({
      action: "trendyol/comenzi",
      message: "pachet spart de ei dupa o anulare partiala: s-a legat de comanda existenta, fara consum nou de stoc",
      details: {
        pachetNou: packageId,
        pachetVechi: (Array.isArray(pkg.originPackageIds) ? pkg.originPackageIds : [pkg.originPackageIds]).map(String),
        orderId: dinPachetulVechi.order_id,
      },
      businessId: ctx.businessId, severity: "warning",
    });
    return "updated";
  }

  /*
   * ═══ ⚠ DATA COMENZII E A LOR, NU CLIPA IN CARE AM VAZUT-O NOI (01.12.2026) ═══
   *
   * `null` pentru o comanda vazuta la timp: ramane clipa scrierii, ca pana acum. O comanda vazuta cu intarziere
   * (la conectare, dupa o intrerupere, ori venita doar prin notificarea de livrare) isi primeste data adevarata,
   * altfel apare drept „comanda de azi” si umfla ziua in care a intrat. Vezi `data-comenzii.ts`.
   */
  const dataLor = dataDeScris(pkg);
  const { data: created, error } = await admin.from("orders").insert({
    business_id: ctx.businessId,
    order_number: `TY-${packageId}`,
    ...(dataLor ? { created_at: dataLor } : {}),
    customer_name: cust.name,
    customer_phone: cust.phone,
    customer_email: cust.email,
    shipping_address: { ...cust.address, source: "trendyol" } as never,
    items: edinioItems as never,
    /*
     * `stoc_rezervat` NU se scrie aici.
     *
     * Il scrie `consuma_stoc_comanda_marketplace`, in aceeasi instructiune cu
     * consumul, si cu ce s-a luat CU ADEVARAT. Scris aici cu ce s-a CERUT, o
     * picare a consumului ar lasa o comanda din care nu s-a scazut nimic dar care
     * pretinde ca a consumat — iar anularea ar ADAUGA stoc care n-a existat.
     */
    subtotal,
    total: round2(total),
    vat_amount: vatAmount,
    /*
     * ⚠ SUMELE DE MAI SUS SUNT BRUTE, si asta se SCRIE, nu se deduce mai tarziu din setarea de
     * atunci a magazinului. Pe un magazin cu preturi fara TVA, facturarea le-ar fi citit ca nete
     * si ar fi adaugat cota deasupra. Vezi `invoiceVat`.
     */
    prices_include_vat: true,
    payment_method: "trendyol",
    payment_status: "paid",
    status: edinioStatus,
    tracking_number: tracking,
    order_source: {
      marketplace: "trendyol", order_number: pkg.orderNumber, shipment_package_id: packageId,
      /*
       * ═══ ⚠ MONEDA SE SCRIE AICI, NU DOAR IN RANDUL LATERAL (26.08.2026) ═══
       *
       * `orders.total` e citit peste tot in casa ca LEI. Sub Cross-Country insa, `packageTotalPrice`
       * vine in moneda vitrinei: EUR pe Grecia, BGN pe Bulgaria, SAR in Golf. Il scriam ca atare,
       * fara niciun semn.
       *
       * `trendyol_orders.currency` retinea moneda — dar acolo n-o citeste nimeni la facturare, la
       * afisare sau la raportare. About You o pune anume in `order_source`, chiar cu explicatia
       * asta („`orders.total` e citit peste tot ca lei"); noi n-o puneam.
       *
       * ⚠ CE AR FI COSTAT: o comanda greceasca de 89,90 EUR facturata ca 89,90 LEI — un document
       * fiscal gresit, care nu se retrage, se STORNEAZA. Iar urcat la Trendyol, nici de-acolo nu
       * se mai poate scoate: 409 la a doua trimitere si niciun capat de corectie.
       */
      ...(pkg.currencyCode ? { currency: String(pkg.currencyCode).toUpperCase() } : {}),
      /* ⚠ Se pastreaza, NU se aduna la total. Vezi nota de la `sgrPachet`: `packageTotalPrice`
         e ce a platit clientul, iar garantia adunata a doua oara ar umfla comanda si ar strica
         si rambursul, si contabilitatea. */
      ...(sgrPachet > 0 ? { sgr: sgrPachet } : {}),
    } as never,
  } as never).select("id").single();

  // Recover from a prior/partial ingest: order_number is unique per business.
  let orderId: string;
  let isNew = true;
  if (error || !created) {
    const { data: found, error: eCautare } = await admin.from("orders").select("id")
      .eq("business_id", ctx.businessId).eq("order_number", `TY-${packageId}`).maybeSingle();
    if (!found) {
      /*
       * ⚠ AICI SE INTORCEA „skipped", SI ERA ACEEASI GRESEALA REPARATA CU 120 DE
       * LINII MAI SUS PENTRU MAPAREA CODURILOR DE BARE.
       *
       * `pollPackages` socoteste esec DOAR pe „failed"; „skipped" trece drept
       * sincronizare curata, deci marcajul de timp avanseaza si pachetul se pierde
       * DEFINITIV — fara niciun log, fiindca `error`-ul insertului era aruncat.
       *
       * Dar nici „failed" necazut nu merge oriunde: o problema PERMANENTA de date
       * (o constrangere incalcata de ce ne trimite Trendyol) ar ingheta fereastra
       * intregului magazin la nesfarsit. Deci se separa, ca peste tot in proiect,
       * refuzul DOVEDIT de „nu stim": codurile de mai jos inseamna „randul asta nu
       * va intra niciodata asa", si atunci se strica un singur pachet, zgomotos,
       * in loc sa se opreasca tot.
       */
      const cod = error?.code ?? eCautare?.code;
      const dateNepotrivite = cod === "23502" || cod === "23514" || cod === "22001" || cod === "22P02";
      await logError({
        action: "trendyol/orders",
        message: `comanda nu s-a putut salva si nici regasi: ${error?.message ?? eCautare?.message ?? "motiv necunoscut"}`,
        details: { packageId, code: cod, permanent: dateNepotrivite },
        businessId: ctx.businessId,
        severity: "critical",
      });
      return dateNepotrivite ? "skipped" : "failed";
    }
    orderId = (found as { id: string }).id;
    isNew = false;
    await indreaptaDataComenzii(admin, ctx, orderId, pkg);
  } else {
    orderId = (created as { id: string }).id;
  }

  await admin.from("trendyol_orders").upsert({
    business_id: ctx.businessId,
    order_id: orderId,
    shipment_package_id: packageId,
    order_number: pkg.orderNumber ?? null,
    status: pkg.status ?? "Created",
    currency: pkg.currencyCode ?? null,
    cargo_tracking_number: tracking,
    lines: sideLines as never,
    // Ceasul lui Trendyol, ca trecerea urmatoare sa stie ce e mai nou si ce nu.
    last_modified_date: modificatLa,
    last_synced_at: now,
  } as never, { onConflict: "business_id,shipment_package_id" });

  // Aceeasi cale ca pe ramura „exista deja": un singur loc care consuma si
  // raporteaza. Un esec aici NU se raporteaza ca reusita — vezi `pollPackages`.
  if ((await consumaStoculComenzii(admin, ctx, orderId, qtyByProduct, qtyByVariant)) === "failed") {
    return "failed";
  }

  return isNew ? "created" : "updated";
}

// Fetch a single order by its Trendyol order number and ingest its packages.
export async function ingestByOrderNumber(admin: Db, ctx: TrendyolSyncContext, orderNumber: string): Promise<void> {
  const res = await getOrders(ctx.auth, { orderNumber, size: 50 });
  if (isTrendyolError(res)) return;
  for (const pkg of res.data?.content ?? []) await ingestPackage(admin, ctx, pkg);
}

/**
 * Fereastra de interogare a comenzilor.
 *
 * ═══ ⚠ SUNT DOUA PLAFOANE DIFERITE, SI LE CONFUNDAM INTR-UNUL ═══
 *
 * Trendyol pune doua limite deosebite, iar noi le tratam ca pe una singura:
 *
 *   LATIMEA FERESTREI   cel mult 14 zile intr-o cerere
 *   CAT DE MULT IN URMA capatul clasic da date doar pe ULTIMA LUNA
 *                       („Erişilebilir veri kapsamı son 1 ay ile sınırlandırılacaktır")
 *
 * Codul dinainte lua „14 zile" si ca latime, SI ca orizont — deci pentru un magazin oprit o
 * luna cerea `acum - 14 zile` si ii spunea marcajului ca a citit tot pana acum.
 *
 * ⚠ CE COSTA: ultima sincronizare pe 1 august, cronul revine pe 31. Se citea 17 -> 31 august,
 * marcajul ajungea la 31, iar cele saisprezece zile dintre 1 si 17 nu se mai citeau NICIODATA.
 * Nu incet, nu cu o eroare — definitiv, si tocmai pentru magazinul care avea cel mai mult
 * nevoie de recuperare.
 *
 * ⚠ „Lasam pasul urmator sa continue" era o presupunere pe care n-o verifica nimeni: nimic nu
 * continua, fiindca marcajul trecuse deja de gaura.
 *
 * ⚠ ACUM SE MERGE FEREASTRA CU FEREASTRA. Se porneste de unde s-a ramas, se cere cel mult
 * paisprezece zile, iar marcajul se opreste la sfarsitul ferestrei CITITE. Trecerea urmatoare
 * continua de-acolo, pana se ajunge din urma.
 *
 * ⚠ SI CAND CHIAR NU SE POATE, SE SPUNE. Peste o luna, ei pur si simplu nu mai au datele —
 * `taiat` iese `true`, iar apelantul striga in jurnal. O pierdere pe care n-o putem evita e cu
 * totul altceva decat una pe care o ascundem.
 */
const DOUA_SAPTAMANI = 14 * 24 * 60 * 60 * 1000;

/** Cat de mult in urma mai au ei datele, pe capatul clasic. Fluxul are trei luni. */
const ORIZONT_DATE = 30 * 24 * 60 * 60 * 1000;

export function fereastraComenzi(
  sinceMs: number | undefined, acum = Date.now(),
): { startDate: number; endDate: number; taiat: boolean } {
  /* O marja de un minut: ceasurile noastre si ale lor nu bat perfect. */
  const celMaiDevreme = acum - ORIZONT_DATE + 60_000;
  const cerut = sinceMs ?? acum - DOUA_SAPTAMANI;

  /* ⚠ `taiat` inseamna „am pierdut ceva si n-avem cum sa-l luam", nu „am ales sa nu ne uitam". */
  const taiat = cerut < celMaiDevreme;
  const startDate = Math.min(Math.max(cerut, celMaiDevreme), acum);
  const endDate = Math.min(startDate + DOUA_SAPTAMANI, acum);
  return { startDate, endDate, taiat };
}

// Poll recent shipment packages for one business (cron safety net). `sinceMs` is a
// unix-millisecond timestamp (Trendyol uses GMT+3 epoch millis).
/** Sursa paginilor, injectabila ca sa se poata proba bucla fara reteaua Trendyol. */
export type AducePagina = (p: { startDate: number; endDate: number; page: number }) =>
  Promise<{ content: TrendyolShipmentPackage[]; totalPages?: number } | { eroare: true }>;

/**
 * Comenzile magazinului, de pe TOATE vitrinele pe care vinde.
 *
 * ⚠ Sub Cross Country, antetul `storeFrontCode` difera pe servicii: produsele se
 * citesc cu vitrina de ORIGINE (RO), dar comenzile cu cea de DESTINATIE (BG/GR).
 * Un cod care tine o singura vitrina per conexiune citeste produsele corect si
 * NU vede NICIODATA comenzile din tarile in care comerciantul s-a extins —
 * clientii de acolo comanda, iar magazinul nu afla.
 *
 * Romania e singura tara-sursa de Cross Country din tot v3.0, deci exact
 * comerciantii nostri sunt cazul pentru care exista complicatia asta.
 *
 * Lista e goala pentru cei neextinsi, adica pentru toti azi: atunci se citeste o
 * singura vitrina si nu se schimba nimic.
 */
export interface RezultatPeVitrina {
  vitrina: TrendyolStoreFront;
  ingested: number;
  ok: boolean;
  cursorMs?: number;
  /** ⚠ Pana unde s-a citit CU ADEVARAT. Vezi `marcajUrmator`, capcana a patra. */
  fereastraSfarsitMs?: number;
}

/**
 * Cat timp au, intr-o trecere, vitrinele din alte tari ale unui magazin, cand apelantul nu da un termen al lui.
 *
 * ⚠ O vitrina abia pornita are de recitit o luna de comenzi. Fara termen, o singura trecere ar fi putut dura cat
 * limita functiei, iar marcajele se scriu abia DUPA citire: oprita de platforma la jumatate, ar fi luat-o de la capat
 * la fiecare minut. Cu termen, citirea se opreste singura, isi muta marcajul pana unde a ajuns si continua data
 * viitoare (aceeasi regula ca la plafonul de pagini).
 */
const BUGET_VITRINE_STRAINE_MS = 45_000;

export interface OptiuniVitrine {
  /** Pana cand au voie vitrinele din alte tari sa citeasca. Il da ruta, ca sa fie UNUL pe toata trecerea. */
  termenStraineMs?: number;
  /** Pentru probe. */
  acum?: () => number;
  citeste?: typeof pollPackages;
}

export async function pollPackagesToateVitrinele(
  admin: Db, ctx: TrendyolSyncContext, marcaje: Partial<Record<TrendyolStoreFront, number>>,
  optiuni: OptiuniVitrine = {},
): Promise<{ ingested: number; peVitrina: RezultatPeVitrina[] }> {
  const acum = optiuni.acum ?? Date.now;
  const citeste = optiuni.citeste ?? pollPackages;
  const origine = (ctx.auth.storefront ?? "RO") as TrendyolStoreFront;
  const destinatii = (ctx.config.cross_country_storefronts ?? []).filter((v) => v && v !== origine);
  const vitrine: TrendyolStoreFront[] = [origine, ...destinatii];
  let termenStraine = optiuni.termenStraineMs ?? null;

  /*
   * ⚠ MARCAJ PE FIECARE VITRINA, NU UNUL COMUN.
   *
   * Cu un singur marcaj, o vitrina care cade ii tine pe loc pe celelalte, iar
   * una care merge inainte o poate SARI pe cea cazuta. Prima varianta lua
   * `Math.min`, deci un 429 pe Grecia ar fi facut Romania sa reciteasca la
   * nesfarsit aceleasi comenzi — sau, cu `max`, comenzile grecesti s-ar fi
   * pierdut definitiv dupa ce ieseau din fereastra de doua saptamani.
   *
   * Fiecare vitrina isi tine pozitia ei, deci un esec pe una nu atinge restul.
   */
  const peVitrina: RezultatPeVitrina[] = [];
  let ingested = 0;
  for (const vitrina of vitrine) {
    const eOrigine = vitrina === origine;
    const ctxVitrina = eOrigine
      ? ctx
      : { ...ctx, auth: { ...ctx.auth, storefront: vitrina } };
    /* Vitrina de origine citeste ca pana acum, fara termen. Termenul celorlalte porneste dupa ea. */
    if (!eOrigine) {
      termenStraine ??= acum() + BUGET_VITRINE_STRAINE_MS;
      /* Fara timp ramas, vitrina NU apare in rezultat: marcajul ei ramane cum era si se reia data viitoare. */
      if (acum() >= termenStraine) continue;
    }
    /*
     * ⚠ O VITRINA STRAINA FARA MARCAJ PORNESTE CU O LUNA IN URMA, nu cu doua saptamani.
     *
     * E abia pornita (vezi `noteazaVitrinaDeDestinatie`), deci tot ce a vandut acolo pana azi nu s-a citit
     * niciodata. O luna e cat mai au ei datele; de acolo merge fereastra cu fereastra, pana ajunge din urma.
     * Doua minute de marja, ca `fereastraComenzi` sa nu vada cererea drept „mai veche decat tin ei datele”.
     */
    const deUnde = marcaje[vitrina] ?? (eOrigine ? undefined : acum() - ORIZONT_DATE + 2 * 60_000);
    const r = eOrigine
      ? await citeste(admin, ctxVitrina, deUnde)
      : await citeste(admin, ctxVitrina, deUnde, { termenMs: termenStraine as number, acum });
    ingested += r.ingested;
    peVitrina.push({
      vitrina, ingested: r.ingested, ok: r.ok,
      cursorMs: r.cursorMs, fereastraSfarsitMs: r.fereastraSfarsitMs,
    });
  }
  return { ingested, peVitrina };
}

export async function pollPackages(
  admin: Db, ctx: TrendyolSyncContext, sinceMs?: number,
  deps?: {
    aduPagina?: AducePagina;
    ingereaza?: (pkg: TrendyolShipmentPackage) => Promise<"created" | "updated" | "skipped" | "failed">;
    /**
     * Pana cand are voie citirea sa dureze. Dupa el se opreste intre doua pachete, cu `ok = false` si cu cursorul pe
     * ultimul pachet dus la capat: apelantul muta marcajul pana acolo, iar trecerea urmatoare continua.
     */
    termenMs?: number;
    acum?: () => number;
  },
): Promise<{ ingested: number; ok: boolean; cursorMs?: number; fereastraSfarsitMs?: number }> {
  let ingested = 0;
  let ok = true;
  const acum = deps?.acum ?? Date.now;
  const termenDepasit = () => deps?.termenMs != null && acum() >= deps.termenMs;
  let opritDeTermen = false;
  /*
   * ═══ CURSORUL: ULTIMA COMANDA CHIAR DUSA LA CAPAT ═══
   *
   * `cursorMs` creste cat timp pachetele reusesc, SI SE OPRESTE la primul care
   * pica. Apelantul poate astfel muta marcajul pana exact acolo: ce s-a citit nu
   * se reciteste, iar ce n-a mers ramane in fereastra urmatoare. Fara el, singurele
   * doua purtari posibile erau „sar peste tot ce n-am citit" (pierdere definitiva)
   * si „nu misc nimic" (blocaj permanent, fiindca fereastra ramane aceeasi).
   */
  let cursorMs: number | undefined;
  let cursorInghetat = false;
  /*
   * ⚠ Fereastra se socoteste pe ACELASI ceas ca termenul (13.12.2026). Pana atunci lua ceasul adevarat chiar
   * si cand apelantul dadea unul: in productie e acelasi lucru (ceasul dat e `Date.now`), dar proba cu date
   * fixe din `comanda-vazuta-tarziu.test.ts` a inceput sa cada la 30 de zile dupa ziua scrisa in ea, cand
   * pachetele ei au iesit din orizontul de o luna.
   */
  const { startDate, endDate, taiat } = fereastraComenzi(sinceMs, acum());
  if (taiat) {
    /*
     * ⚠ NU E O EROARE A NOASTRA, si nici nu se poate repara: peste o luna ei nu mai au datele.
     * Dar tacut, comerciantul ar fi crezut ca are toate comenzile. Se spune o data, la fiecare
     * trecere care chiar taie — si asta se intampla numai la o intrerupere lunga.
     */
    await logError({
      action: "trendyol/comenzi",
      message: "sincronizarea a lipsit mai mult decat tin ei datele; comenzile mai vechi de o luna nu se mai pot aduce",
      details: {
        ultimaSincronizare: sinceMs ? new Date(sinceMs).toISOString() : null,
        seCitesteDeLa: new Date(startDate).toISOString(),
        vitrina: ctx.auth.storefront ?? null,
      },
      businessId: ctx.businessId, severity: "critical",
    });
  }
  /*
   * ⚠ `ok` INSEAMNA „AM CITIT TOT SI TOTUL A INTRAT", nu „n-a explodat nimic".
   *
   * Apelantul sare marcajul la „acum" numai daca `ok`. Pe `!ok` foloseste
   * `cursorMs`, adica muta marcajul exact pana la ultima comanda dusa la capat.
   * Deci cele doua cazuri in care NU am citit tot — plafonul de pagini si un
   * pachet care pica la ingest — nu mai inseamna nici pierdere, nici blocaj:
   * inseamna „reiau de aici".
   *
   * Plafonul nu se ridica la un numar mai mare: asta doar muta pragul si
   * inmulteste cererile catre un API cu limita de 50 la 10 secunde.
   */
  const MAX_PAGINI = 5;
  let maiSuntPagini = false;
  for (let page = 0; page < MAX_PAGINI; page++) {
    if (termenDepasit()) { ok = false; opritDeTermen = true; break; }
    /*
     * ⚠ „ASC", NU „DESC", SI DE ASTA ATARNA TOT CURSORUL.
     *
     * Cu DESC citim cele mai NOI comenzi, iar la trunchiere raman necitite cele
     * mai vechi — adica tocmai cele de langa marginea de JOS a ferestrei, care e
     * chiar marcajul. Un cursor mutat „la cea mai veche citita" ar face fereastra
     * urmatoare `[cea mai veche citita, acum]`: exact aceleasi 500 de comenzi noi,
     * la infinit, iar restanta nu s-ar atinge niciodata. Reteta „muta marcajul la
     * cea mai veche comanda citita" e corecta doar cu ASC, unde ce s-a citit e
     * chiar prefixul cel mai vechi si marcajul are voie sa treaca peste el.
     */
    const pagina = deps?.aduPagina
      ? await deps.aduPagina({ startDate, endDate, page })
      : await (async () => {
        const res = await getOrders(ctx.auth, { startDate, endDate, page, size: 100, orderByField: "PackageLastModifiedDate", orderByDirection: "ASC" });
        if (isTrendyolError(res)) return { eroare: true as const };
        return { content: res.data?.content ?? [], totalPages: res.data?.totalPages };
      })();
    if ("eroare" in pagina) { ok = false; break; }
    const content = pagina.content;
    if (content.length === 0) break;
    for (const pkg of content) {
      /* Intre doua pachete, niciodata in mijlocul unuia: ce a inceput se duce la capat. */
      if (termenDepasit()) { ok = false; opritDeTermen = true; break; }
      const r = deps?.ingereaza ? await deps.ingereaza(pkg) : await ingestPackage(admin, ctx, pkg);
      if (r === "created") ingested++;
      // Un pachet nereusit opreste avansarea marcajului pentru TOATA fereastra:
      // altfel el singur s-ar pierde, iar restul ar parea in regula.
      if (r === "failed") ok = false;
      /*
       * Cursorul se opreste la primul pachet REINCERCABIL si nu mai porneste:
       * altfel ar sari peste el exact ca marcajul de dinainte — regresia reparata
       * deja o data pentru maparea codurilor de bare.
       *
       * ⚠ DOAR pe „failed", NU si pe „skipped". „skipped" inseamna un pachet care
       * nu va intra NICIODATA asa cum e (date respinse de o constrangere, pachet
       * fara id). Inghetat si pe el, cursorul ar ramane in urma acelui pachet la
       * fiecare rulare — si cum trunchierea stinge acum `ok`, fereastra s-ar opri
       * definitiv exact acolo. Un pachet otravit are voie sa strice un pachet, nu
       * sincronizarea magazinului.
       */
      if (r === "failed") cursorInghetat = true;
      if (!cursorInghetat) {
        const t = Number(pkg.lastModifiedDate);
        if (Number.isFinite(t) && t > 0) cursorMs = cursorMs == null ? t : Math.max(cursorMs, t);
      }
    }
    if (opritDeTermen) break;
    const totalPages = Number(pagina.totalPages ?? 1);
    if (page + 1 >= totalPages) break;
    if (page + 1 >= MAX_PAGINI) maiSuntPagini = totalPages > MAX_PAGINI;
  }

  /*
   * ⚠ TRUNCHIEREA TREBUIE SA STINGA `ok`. ALTFEL CURSORUL E COD MORT.
   *
   * Prima forma a acestei reparatii lasa `ok = true` la trunchiere (ca inainte) si
   * doar loga. Dar apelantul citeste `cursorMs` NUMAI pe ramura `else` a lui
   * `if (r.ok)` — deci cursorul nu se folosea niciodata exact in cazul pentru care
   * a fost scris, iar marcajul sarea tot la „acum". Cu sortarea intoarsa pe ASC,
   * asta ar fi mutat pierderea de pe comenzile VECHI pe cele NOI: mai rau decat
   * inainte.
   *
   * Acum `ok = false` NU mai inseamna blocaj, fiindca exista cursor: apelantul
   * muta marcajul pana la ultima comanda dusa la capat si continua de acolo.
   * Blocajul permanent de care se temea comentariul de mai jos aparea doar cat
   * timp singura alegere era „acum" sau „nimic".
   */
  if (maiSuntPagini) ok = false;
  /*
   * ⚠ CURSORUL TREBUIE SA CREASCA. Daca nu, e blocaj, nu progres.
   *
   * Cazul: toate pachetele citite au aceeasi milisecunda de modificare, deci
   * `cursorMs` iese egal cu marginea de jos a ferestrei si urmatoarea rulare cere
   * exact aceleasi randuri. Absurd de improbabil la 100 pe pagina, dar daca s-ar
   * intampla ar fi tacut — asa ca se refuza cursorul si se striga.
   */
  if (cursorMs != null && sinceMs != null && cursorMs <= sinceMs) {
    await logError({
      action: "trendyol/orders",
      message: "Cursorul de sincronizare nu a avansat peste marcajul curent; fereastra ramane pe loc.",
      details: { cursorMs, sinceMs }, businessId: ctx.businessId, severity: "critical",
    });
    cursorMs = undefined;
  }

  if (maiSuntPagini) {
    /*
     * ⚠ DE CE `ok = false` E ACUM CORECT, DESI INAINTE ERA O CAPCANA.
     *
     * Prima incercare, demult, punea `ok = false` si ATAT. Suna corect — „nu avansa
     * peste ce n-ai citit" — dar producea BLOCAJ PERMANENT: fereastra ramanea
     * aceeasi, deci la minutul urmator se citeau exact aceleasi cinci pagini, se
     * gasea iar surplus, si se bloca iar. Sincronizarea s-ar fi oprit cu totul.
     *
     * Nici plafonul mai mare nu repara nimic — doar muta pragul, si inmulteste
     * cererile catre un API cu limita de 50 la 10 secunde.
     *
     * Diferenta de acum e CURSORUL: `ok = false` nu mai inseamna „nu misca nimic",
     * ci „nu sari la acum — muta marcajul exact pana unde am ajuns". Cu ASC,
     * paginile citite sunt chiar cele mai vechi, deci marcajul poate trece peste
     * ele fara sa sara nimic, si fereastra urmatoare continua de acolo. Progresul e
     * garantat: un magazin cu restanta o recupereaza in transe de cate 500 pe minut.
     *
     * Cazul in care NU se poate construi cursorul (lipseste `lastModifiedDate`)
     * ramane singurul care blocheaza — si atunci trebuie sa strige, fiindca acolo
     * chiar nu exista drum bun.
     */
    await logError({
      action: "trendyol/orders",
      message: cursorMs != null
        ? `Fereastra de sincronizare are peste ${MAX_PAGINI} pagini (${MAX_PAGINI * 100} comenzi): restul se preia la rularile urmatoare, de la cursor.`
        : `Fereastra de sincronizare are peste ${MAX_PAGINI} pagini (${MAX_PAGINI * 100} comenzi) SI nu s-a putut construi un cursor (lipseste lastModifiedDate): fereastra ramane pe loc si sincronizarea se OPRESTE pana se rezolva.`,
      details: { cursorMs }, businessId: ctx.businessId, severity: "critical",
    });
  }
  /* ⚠ `endDate` pleaca mai departe: marcajul n-are voie sa treaca de unde s-a citit. Vezi
     `marcajUrmator`, capcana a patra. */
  return { ingested, ok, cursorMs, fereastraSfarsitMs: endDate };
}

// Best-effort extraction of packages from a webhook payload (same shape as the
// shipment-packages response: { content: [...] }, or a single package object).
export function extractPackages(payload: unknown): TrendyolShipmentPackage[] {
  const p = (payload ?? {}) as { content?: unknown; shipmentPackageId?: unknown };
  if (Array.isArray(p.content)) return p.content as TrendyolShipmentPackage[];
  if (p.shipmentPackageId != null) return [payload as TrendyolShipmentPackage];
  return [];
}
