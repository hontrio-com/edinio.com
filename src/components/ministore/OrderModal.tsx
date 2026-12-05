"use client";

import { CAMP_COD_POSTAL_OPRIT, codPostalDeTrimis, eroareCodPostalRo } from "@/lib/orders/cod-postal-checkout";
import { ButonGarantieLegala } from "@/components/storefront/GarantieLegala";
import { useState, useEffect, useId, useRef, useTransition } from "react";
import Image from "next/image";
import {
  X, User, Phone, MapPin, Home, Loader2, Banknote, CreditCard, CalendarClock,
  Minus, Plus, Check, Tag, Truck, BadgePercent, ChevronRight, Package, Mail,
  Upload, Palette, Lock,
} from "lucide-react";
import { formatPrice } from "@/lib/utils/format";
import { placeOrder } from "@/lib/actions/order.actions";
import { validateDiscount, type ValidatedDiscount } from "@/lib/actions/discount.actions";
import { getPublicStoreConfig } from "@/lib/actions/store.actions";
import { computeVat, vatBase, type VatConfig } from "@/lib/utils/vat";
import { EU_COUNTRIES } from "@/lib/eu-countries";
import { trackAbandonedCart } from "@/lib/actions/abandoned-cart.actions";
import { getCartSessionId } from "@/lib/cart-session";
import { getAttribution } from "@/lib/storefront/attribution";
import type { StarePersonalizare } from "@/components/storefront/sections/product/_shared/usePersonalizare";
import { pretPeTrepte, type QuantityTier, type Trepte } from "@/lib/storefront/quantity-tiers";
import { lineKey, useCartOptional, type CartItem } from "@/components/storefront/cart/CartProvider";
import { pastreazaPentruTheMarketer } from "@/lib/themarketer/comanda-browser";
import { fbTrack, ttqTrack, gtagEvent, mktrEvent, mktrCapteazaEmailul } from "@/lib/marketing";
import { semnaleazaInceputulComenzii } from "@/lib/analitice/semnal";
import { continutPixel } from "@/lib/facebook/pixel-continut";
import { continutTikTok } from "@/lib/tiktok/continut";
import { CourierSelector, type CourierSelection } from "./CourierSelector";
import { rambursulDeCotat } from "@/lib/shipping/recotarea";
import { CompanyFields, useCompanyBilling } from "./CompanyFields";
import { JUDETE } from "@/lib/ro/judete";
import { normalizeCountyName, sectorBucuresti } from "@/lib/utils/ro-address";
import { computeCardDiscount, computeCodDiscount, computeCodFee, DEFAULT_COD_FEE, metodeLaComanda, RUTA_PORNIRE_PLATA, type PaymentMethodType, type PaymentProcessorType, type CardDiscountConfig, type CodFeeConfig } from "@/lib/payment-methods";
import { mesajLimiteTbi, type LimiteTbi } from "@/lib/tbi/config";
import { OferteDinFormular, type OfertaDeAratat } from "./OrderBump";
import { getCheckoutBumps } from "@/lib/actions/offer.actions";
import { fbtInCos } from "@/lib/offers/fbt-in-cos";
import {
  cheileScoase, liniileAcceptate, linieDeSchimbat, ofertePeCareLePoateArata, subtotalulOfertelor,
} from "@/lib/offers/linii-acceptate";
import type { ResolvedOffer } from "@/lib/offers/offer.types";
import type { CampPersonalizare } from "@/lib/customization/definitie";
import { ESEC_CUPON } from "@/lib/discounts/mesaj";
import { useContulLaComanda } from "@/components/storefront/cont/contul-la-comanda";
import { IntrareLaComanda } from "@/components/storefront/sections/checkout/IntrareLaComanda";
import { AlegereMetodaPlata } from "@/components/storefront/sections/checkout/AlegereMetodaPlata";
import { MESAJ_CONT_NECESAR } from "@/lib/cont/config";


export type { QuantityTier };

/**
 * ⚠ ERA O COPIE, SI RAMASESE IN URMA. Descria cinci tipuri din noua (lipseau `numar`,
 * `dimensiuni`, `butoane`, `comutator` si `fisier`) si mai purta `options: string[]`, forma pe care
 * fostul `select` a lasat-o in urma pe 07.09.2026.
 *
 * Nu s-a vazut fiindca nimic nu citea prin ea: cititorul adevarat e `normalizeazaDefinitia`, care
 * primeste `unknown`. Adica o descriere care putea sa minta oricat fara sa scartaie — si care
 * INDRUMA gresit pe cine o citea ca sa afle ce campuri exista.
 *
 * Acum e un alias catre forma adevarata. Se schimba intr-un singur loc, sau nicaieri.
 */
export type CustomizationFieldDef = CampPersonalizare;

interface CheckoutConfig {
  custom_fields?: Array<{ id: string; label: string; type: "text" | "textarea" | "select" | "checkbox"; options?: string; required: boolean; placeholder?: string; pe_awb?: boolean; }>;
  extras?: Array<{ id: string; label: string; price: number; description?: string; }>;
  hidden_fields?: string[];
  email_field?: { enabled: boolean; required: boolean };
  /** Codul postal la comenzile din Romania (pana acum doar la livrarea internationala). */
  postal_field?: { enabled: boolean; required: boolean };
  company_fields?: { enabled: boolean };
}

interface Props {
  open: boolean;
  onClose: () => void;
  product: {
    id: string;
    name: string;
    price: number;
    compare_at_price?: number | null;
    images: string[];
      /**
     * Combinatia aleasa, separat de nume. Serverul o foloseste ca sa pretuiasca
     * produsul din combinatia LUI: fara ea, orice pret de varianta activa trecea
     * pentru orice varianta.
     */
    variantTitle?: string | null;
  };
  business: {
    id: string;
    slug: string;
    basePath: string;
    primary_color: string;
  };
  shippingCost: number;
  freeShippingThreshold: number | null;
  minOrderAmount?: number | null;
  /**
   * Treptele produsului, in forma motorului.
   *
   * ⚠ FORMA INTREAGA, nu doar pachetele: daca ar primi numai pachetele,
   * fereastra ar arata pretul fara pragurile de cantitate, iar serverul le-ar
   * aplica oricum. Clientul ar vedea o suma si ar plati alta - mai mica, dar
   * tot alta decat cea confirmata.
   */
  trepte?: Trepte;
  /**
   * Cate bucati a ales clientul INAINTE sa deschida formularul.
   *
   * Paginile de produs cu selector de cantitate il trimit incoace; fara el,
   * clientul alege 3 bucati, apasa „Comanda acum" si formularul reincepe de la
   * una singura. Cand produsul are trepte de cantitate, se alege treapta cu
   * exact acest numar de bucati, daca exista.
   */
  initialQuantity?: number;
  /**
   * Personalizarea, colectata DEJA pe pagina de produs.
   *
   * ⚠ Fereastra nu mai tine ea starea si nu mai cere aceleasi campuri a doua oara: le arata ca
   * rezumat si duce valorile mai departe. Pretul afisat aici include suplimentul; `product_price`
   * ramane pretul de CATALOG, fiindca acolo se uita `authoritativeSubtotal`.
   */
  personalizare?: StarePersonalizare;
  /** Items already in the storefront cart, carried into this order. */
  /*
   * ⚠ Chiar forma din cos, nu o copie ingustata.
   *
   * Scrisa aici camp cu camp, forma se poate desincroniza tacut de cea adevarata: tipul spune
   * ca un camp nu exista, dar obiectul il poarta oricum, si atunci merge din intamplare pana la
   * prima rescriere care construieste liniile camp cu camp.
   */
  cartItems?: CartItem[];
  /** Called after the order is placed so the caller can clear the cart. */
  /**
   * Comanda a plecat cu liniile astea de cos in ea.
   *
   * Primeste lista REALA, dupa ce clientul a mai putut sterge sau reduce
   * linii in formular: apelantul scade exact ce s-a comandat, nu ce era in
   * cos cand s-a deschis modalul.
   */
  /*
   * ⚠ SI PERSONALIZAREA. `cosDupaComanda` scoate din cos exact liniile comandate, iar identitatea
   * unei linii include personalizarea: „Robert" si „Maria" sunt doua linii ale aceluiasi produs.
   * La rulare campul ajungea oricum (se dau chiar obiectele din cos, filtrate) — dar tipul PERMITEA
   * un apelant care remapeaza si il pierde, si atunci s-ar fi scos din cos linia gresita.
   */
  onCartConsumed?: (liniiComandate: { productId: string; variantTitle?: string; customization?: Record<string, unknown> }[]) => void;
  /**
   * Clientul a schimbat o linie de cos din formular: `qty` zero inseamna stearsa.
   *
   * Sectiunea „Din cosul tau" arata cosul REAL al magazinului, deci si editarea
   * trebuie sa ajunga acolo. Cat timp raminea doar in starea locala, stergerea
   * disparea la prima reinchidere a formularului, fiindca modalul isi reciteste
   * liniile din `cartItems` la fiecare deschidere.
   *
   * Cheia are forma din `lineKey` (produs, sau produs::varianta).
   */
  onCartLineChange?: (key: string, qty: number) => void;
  /** Pre-accepted "frequently bought together" set — companions at FBT-distributed prices. */
  fbtOffer?: { id: string; items: { product_id: string; name: string; imageUrl: string | null; price: number; quantity: number }[] };
}

const inputCls = "flex-1 px-3 py-2.5 text-sm text-foreground bg-surface placeholder:text-muted-foreground focus:outline-none";

function IconInput({ icon: Icon, error, children }: {
  icon: React.ElementType; error?: boolean; children: React.ReactNode;
}) {
  return (
    <div className={`flex overflow-hidden rounded-lg border ${error ? "border-red-400" : "border-border"} focus-within:border-foreground/40 transition-colors`}>
      <span className="flex items-center justify-center w-10 shrink-0 bg-muted/40">
        <Icon size={15} className="text-muted-foreground" />
      </span>
      {children}
    </div>
  );
}

export function OrderModal({ open, onClose, product, business, shippingCost, freeShippingThreshold, minOrderAmount, trepte, initialQuantity, personalizare, cartItems, onCartConsumed, onCartLineChange, fbtOffer }: Props) {
  const color = business.primary_color;
  // Cosul magazinului, cand exista: de acolo vin preturile autoritare ale liniilor
  // purtate. Lipseste in miniatura din catalogul de design-uri, care randeaza
  // formularul fara provider.
  const cosMagazin = useCartOptional();
  // Upsell-ul de cantitate se suprima in fluxul "Cumpara impreuna" (FBT): setul FBT
  // se vinde exact cum apare pe card (ancora la pret de baza, 1 buc + companion cu
  // discount FBT), fara ca discountul de cantitate sa se cumuleze peste cel de set.
  const tiers = trepte?.pachete;
  /*
    ⚠ MAI MULT DE UN RAND, nu „macar unul". `pachete` poarta mereu bucata
    simpla (`qty: 1`), deci `length > 0` e adevarat si cand produsul are DOAR
    praguri de cantitate. Atunci fereastra arata o lista de ales cu o singura
    optiune, „1 bucata" - iar clientul care voia 10 nu mai avea de unde sa le
    ceara. Prins pe viu, apasand „+" pe randul de 10 bucati.
  */
  const hasTiers = !!tiers && tiers.length > 1 && !fbtOffer;
  const hasCustomization = !!personalizare?.definitie;
  /*
   * ⚠ SE TRIMIT VALORILE BRUTE, nu `{ type, label, value }`.
   *
   * Etichetele veneau de la client si ajungeau nemodificate in comanda — adica in hartia dupa
   * care se produce marfa. Acum serverul le pune pe ale lui, din definitia produsului.
   *
   * ⚠ Sta AICI, nu in handler, fiindca il cere si cotarea transportului (vezi `cart` de mai
   * jos): valoarea declarata la curier trebuie sa fie a fototapetului de 910 lei, nu a pretului
   * de catalog de 89. Doua copii ale aceleiasi expresii s-ar fi departat.
   */
  const customizationPayload = hasCustomization ? personalizare?.valori : undefined;
  const [liveCheckoutConfig, setLiveCheckoutConfig] = useState<CheckoutConfig | undefined>(undefined);
  const [newsletterOffer, setNewsletterOffer] = useState(false);
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<{ type: PaymentMethodType; label: string }[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>("cash_on_delivery");
  /* Limitele platii in rate tbi, din configurarea publica; `null` = tbi nu e oferit. */
  const [limiteTbi, setLimiteTbi] = useState<LimiteTbi | null>(null);
  const [cardDiscountConfig, setCardDiscountConfig] = useState<CardDiscountConfig>({ enabled: false, type: "percent", value: 0 });
  const [codDiscountConfig, setCodDiscountConfig] = useState<CardDiscountConfig>({ enabled: false, type: "percent", value: 0 });
  const [codFeeConfig, setCodFeeConfig] = useState<CodFeeConfig>(DEFAULT_COD_FEE);
  const [vatConfig, setVatConfig] = useState<VatConfig>({ vat_enabled: false, vat_rate: 19, prices_include_vat: true, show_vat_breakdown: true });
  const customFields = liveCheckoutConfig?.custom_fields ?? [];
  const extras = liveCheckoutConfig?.extras ?? [];
  // Discount code is OFF by default (hidden unless the merchant enabled it in the editor).
  const hiddenFields = liveCheckoutConfig?.hidden_fields ?? ["discount"];
  const emailFieldBrut = liveCheckoutConfig?.email_field ?? { enabled: true, required: false };
  /* Codul postal in Romania, cand magazinul il cere. Aceeasi regula ca pe pagina: `cod-postal-checkout.ts`. */
  const campCodPostal = liveCheckoutConfig?.postal_field ?? CAMP_COD_POSTAL_OPRIT;
  // Comenzi pe firma — acelasi reglaj si acelasi carlig ca in formularul pe cos,
  // ca validarea CUI-ului sa nu poata diverge intre cele doua cai de comanda.
  const companyFieldsOn = liveCheckoutConfig?.company_fields?.enabled === true;

  // `onClose` vine ca functie noua la fiecare randare a paginii gazda. Citita
  // direct in efectul de resetare, il re-declansa si golea formularul sub
  // degetele clientului; prin ref, efectul ramane legat doar de `open`.
  const inchide = useRef(onClose);
  useEffect(() => { inchide.current = onClose; }, [onClose]);

  // Treapta aleasa NU are stare proprie: se deduce din `quantity` (vezi
  // `pretPeTrepte`). Cat timp a avut, butonul de treapta scria cantitatea iar
  // bifa citea starea, deci apasarea pe „2 bucati" nu misca nimic pe ecran, iar
  // comanda pleca cu pretul treptei ramase in stare — cea de o bucata.
  /*
    ⚠ PORNESTE DE LA CANTITATEA CERUTA, cand vine una. Butonul „+" din tabelul
    de reduceri deschide fereastra ca sa se comande CHIAR atata; lasata pe 1,
    apasarea n-ar fi facut nimic vizibil, iar omul ar fi crezut ca butonul e
    stricat.
  */
  const [quantity, setQuantity] = useState(Math.max(1, Math.floor(Number(initialQuantity) || 1)));
  const [form, setForm] = useState({ name: "", phone: "", email: "", county: "", city: "", address: "", country: "RO", postCode: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  /*
   * Bucurestiul se alege pe sectoare — vezi nota lunga din `CheckoutForm.tsx`.
   * ⚠ `sectorAles` se DERIVA din `form.city`: tinut separat, o valoare veche ar
   * ramane in stare in timp ce selectorul arata gol, si ar pleca pe comanda.
   */
  const inBucuresti = normalizeCountyName(form.county || "").toLowerCase() === "bucuresti";
  const sectorAles = (() => {
    const n = sectorBucuresti(form.city);
    return n ? `Sector ${n}` : "";
  })();
  const schimbaJudetul = (judet: string) => {
    const spreBucuresti = normalizeCountyName(judet).toLowerCase() === "bucuresti";
    setForm((f) => {
      const n = sectorBucuresti(f.city);
      const pastreaza = spreBucuresti ? n !== null : n === null;
      return { ...f, county: judet, city: pastreaza ? (spreBucuresti ? `Sector ${n}` : f.city) : "" };
    });
  };

  const [isPending, startTransition] = useTransition();
  const [selectedExtras, setSelectedExtras] = useState<Record<string, boolean>>({});
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [courierSelection, setCourierSelection] = useState<CourierSelection | null>(null);

  /*
   * ⚠ Livrarea la punct GLS PORNESTE campul de email, nu doar il face
   * obligatoriu. MyGLS il cere la serviciul PSD (pagina 36): coletul ajunge la
   * un ghiseu, iar omul trebuie sa afle ca il poate ridica. Intr-un magazin
   * care a oprit campul, verificarea de mai jos cerea un email pe un camp CARE
   * NU EXISTA pe ecran — comanda nu se putea trimite si nimic nu spunea de ce.
   */
  /* ⚠ Doi curieri cer emailul la livrarea in punct, si numai ei: GLS il are camp
     obligatoriu pe adresa de livrare, iar Shipo trimite ACOLO codul de ridicare
     („emailul este obligatoriu pentru locker/pudo" — documentatia lor). Largita la
     toate lockerele, regula ar bloca degeaba comenzi care azi merg la SmartShip si
     Packeta, unde emailul nu se cere. */
  const laPunctGls = courierSelection?.deliveryType === "locker"
    && (courierSelection?.courier === "gls" || courierSelection?.courier === "shipo");
  const emailField = laPunctGls ? { enabled: true, required: true } : emailFieldBrut;
  // Order created by a previous identical submit (e.g. retry after the card
  // processor errored) — reused so the retry doesn't place a duplicate order
  // and re-send merchant/customer notifications.
  const placedRef = useRef<{ payloadKey: string; orderId: string } | null>(null);
  // Panoul e un dialog modal: fara marcaj de dialog si fara captarea focusului,
  // un utilizator de tastatura sau de cititor de ecran continua sa tabuleze prin
  // pagina de dedesubt, fara sa afle ca s-a deschis un formular de comanda.
  const titluId = useId();
  const panouRef = useRef<HTMLDivElement>(null);
  const [hasCouriers, setHasCouriers] = useState(false);
  const [bumps, setBumps] = useState<ResolvedOffer[]>([]);
  const [acceptedBumps, setAcceptedBumps] = useState<Set<string>>(new Set());
  /** Cadoul la alegere: ce a ales cumpărătorul, pe ofertă. */
  const [alegeriCadou, setAlegeriCadou] = useState<Record<string, string>>({});
  /*
    ⚠⚠ LINIILE DIN COȘ PE CARE UN UPGRADE LE-A SCOS DIN COMANDĂ.

    Se ține aici, în formular, și NU se atinge coșul adevărat: cumpărătorul poate
    debifa upgrade-ul, iar atunci linia trebuie să se întoarcă. Scoasă direct din
    coș (prin `onCartLineChange`), debifarea ar fi trebuit s-o pună la loc — și
    orice închidere a formularului între cele două apăsări ar fi lăsat omul fără
    produsul lui, fără ca nimic să spună de ce.

    ⚠ La comandă reușită ele pleacă ODATĂ cu liniile comandate către
    `onCartConsumed`: altfel crema de 50 ml, schimbată cu cea de 100, ar fi rămas
    în coș după comandă și s-ar fi comandat a doua oară.
  */
  const [inlocuite, setInlocuite] = useState<Record<string, string>>({});
  /* Cheile scoase, derivate o singura data: le cer si filtrul de cos, si lista de golit. */
  const cheiScoase = cheileScoase(inlocuite);
  const [intlEnabled, setIntlEnabled] = useState(false);
  const isIntl = intlEnabled && form.country !== "RO";
  /* ⚠ Contul la comanda: aceeasi regula ca in `checkout-core.ts`, a doua copie a
     aceluiasi formular. Adresa verificata intra numai intr-un camp de email VIZIBIL. */
  const contLaComanda = useContulLaComanda({
    activ: open,
    laAdresa: (email) => {
      if (emailField.enabled || isIntl) setForm((f) => (f.email.trim() ? f : { ...f, email }));
      setErrors((e) => {
        if (e._ !== MESAJ_CONT_NECESAR) return e;
        const rest = { ...e };
        delete rest._;
        return rest;
      });
    },
  });
  // In afara tarii, blocul de firma nu se arata: cifra de control a CUI-ului e
  // romaneasca, deci un cod de TVA european ar fi respins si ar bloca comanda.
  const companyEnabled = companyFieldsOn && !isIntl;
  const companyBilling = useCompanyBilling(companyEnabled);
  // DPD international services don't support cash-on-delivery — EU orders pay online.
  // Klarna is hardcoded to RO/RON (the store currency); Klarna requires the consumer
  // country to match the currency, so it can't serve non-RO orders — exclude it abroad.
  /*
   * ⚠ PALL-EX NU INCASEAZA LA LIVRARE, deci rambursul nu are ce cauta pe el.
   *
   * API-ul ClientPlus n-are niciun camp de incasare. Lasata la vedere, combinatia
   * „Livrare paletizata Pall-Ex" + „Plata la livrare" se putea chiar plasa:
   * comanda iesea `unpaid`, cu taxa de ramburs incasata pentru un serviciu care
   * nu exista, iar la emitere formularul ii cerea comerciantului sa confirme ca
   * trimite marfa fara nicio cale de a lua banii. Clientului i se promisese ceva
   * imposibil.
   */
  /* ⚠ Lista metodelor se socoteste MAI JOS, dupa total: plata in rate tbi depinde de suma, iar
     `total` e declarat acolo (citit aici, ar fi fost in zona moarta a lui `const`). */

  // Customization state


  // Editable copy of the carried-over cart (change quantity / remove inside the form).
  const [cartLines, setCartLines] = useState<CartItem[]>(cartItems ?? []);

  // Discount state
  const [discountInput, setDiscountInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState<ValidatedDiscount | null>(null);
  const [discountError, setDiscountError] = useState("");
  const [isValidating, setIsValidating] = useState(false);
  // Collapsed by default — a visible coupon field depresses conversion (shoppers
  // leave to hunt for codes). Revealed on demand via "Ai un cod?".
  const [showDiscountField, setShowDiscountField] = useState(false);

  // Cantitatea, totalul afisat si pretul unitar trimis serverului ies TOATE din
  // acelasi calcul, ca sa nu mai poata spune lucruri diferite (vezi
  // `pretPeTrepte`). Bifa de pe butonul de treapta citeste tot de acolo.
  const treapta = pretPeTrepte(hasTiers ? trepte : undefined, quantity, product.price);
  /*
   * ⚠ SUPLIMENTUL PERSONALIZARII INTRA IN SUBTOTALUL AFISAT, ca omul sa vada aici acelasi numar
   * ca pe pagina si ca pe factura. Serverul il socoteste din nou, din valori — vezi
   * `verificaPersonalizarea`. Ce pleaca de aici nu e niciodata un pret.
   */
  /*
   * ⚠ `bazaInclusa` SE CITESTE SI AICI, nu doar pe server.
   *
   * Prima versiune aduna orbeste suplimentul peste treapta: la un fototapet cu baza STINSA,
   * fereastra arata 89 + 910 = 999, pagina arata 910, si serverul incasa 910. Trei numere pentru
   * aceeasi comanda, iar cel gresit era chiar cel de sub butonul de plata — si el intra si in
   * reducerea de card, si in pragul de comanda minima, si in previzualizarea de TVA.
   *
   * Formula e acum aceeasi ca in `placeOrder`: `(bazaInclusa ? baza : 0) + supliment * cantitate`.
   */
  const productSubtotal =
    (personalizare?.detalii.bazaInclusa === false ? 0 : treapta.subtotal)
    + (personalizare?.supliment ?? 0) * quantity;
  // Cart carried over from the storefront. `subtotal` is the COMBINED goods value
  // (this product + cart) so discount, min-order, free-shipping and total all
  // account for it; `productSubtotal` stays for this product's own lines.
  /*
    ⚠⚠ LINIILE SCHIMBATE DE UN UPGRADE IES DINTR-UN SINGUR LOC, chiar de aici.
    `cart` e sursa pentru subtotal, pentru liniile trimise serverului, pentru
    cupon, pentru cotarea transportului și pentru ce scrie pe ecran. Scoase
    numai din unul dintre ele, celelalte ar fi rămas cu produsul înăuntru — iar
    unul dintre „celelalte” e chiar ce se încasează.
  */
  const cart = cheiScoase.size === 0 ? cartLines : cartLines.filter((l) => !cheiScoase.has(lineKey(l)));
  /*
    ⚠⚠ CE SE SCOATE DIN COȘUL MAGAZINULUI după o comandă reușită: liniile chiar
    comandate PLUS cele pe care un upgrade le-a scos. Fără cele din urmă, crema
    de 50 ml schimbată cu cea de 100 ar fi rămas în coș după comandă și s-ar fi
    comandat a doua oară, la următoarea finalizare.
  */
  const liniiDeGolit = cheiScoase.size === 0
    ? cart
    : [...cart, ...cartLines.filter((l) => cheiScoase.has(lineKey(l)))];
  /*
   * ⚠ ACEEASI cheie ca in cos, nu o a doua copie.
   *
   * Era scrisa aici a doua oara, litera cu litera: produs plus varianta. Comportamentul e
   * identic azi — de aceea nici nu s-a vazut — dar proiectul are tiparul asta scris de patru
   * ori, si de fiecare data a doua copie a divergit. Iar cand diverge, se vede ca doua linii
   * contopite intr-un rand, cu `+`/`-` si stergerea lucrand pe amandoua: clientul scoate din
   * comanda o linie pe care n-o vede.
   */
  const cartLineKey = lineKey;
  // Liniile purtate din cos se socotesc prin cos, ca sa poarte cu ele treptele de
  // cantitate: acelasi numar in sertar, pe pagina de cos, aici si la server.
  const totalLinieCos = (i: { productId: string; price: number; quantity: number; variantTitle?: string }) =>
    cosMagazin ? cosMagazin.lineTotal({ ...i, name: "", imageUrl: null } as never) : i.price * i.quantity;
  // Si pretul pe bucata trece prin cos, din exact acelasi motiv ca totalul de mai
  // sus: `i.price` e instantaneul salvat in localStorage la adaugare in cos, deci
  // eticheta „X lei bucata" statea langa un total calculat la zi si cele doua nu
  // se inmulteau. 
  const pretBucataCos = (i: { productId: string; price: number; quantity: number; variantTitle?: string }) =>
    cosMagazin ? cosMagazin.lineUnit({ ...i, name: "", imageUrl: null } as never) : i.price;
  /*
   * ═══ ⚠ SI LINIILE PURTATE DIN COS POT FI NEVALIDATE ═══
   *
   * Produsul de pe care s-a apasat „Comanda acum" isi stie pretul: definitia lui e chiar in pagina,
   * si `productSubtotal` il socoteste local. Dar liniile purtate din cos trec prin `cosMagazin`,
   * care cade pe pretul lor de BAZA cat timp cererea de preturi nu s-a intors sau a picat: 89 in
   * loc de 910 pe un fototapet. `placeOrder` recalculeaza si incaseaza 910, deci omul ar confirma
   * un total si i s-ar cere altul.
   *
   * ⚠ SI LINIILE DE REVIZUIT, nu doar cele nevalidate. O linie purtata din cos poate fi stricata
   * (comerciantul a stins marimea, a scos optiunea) fara ca asta sa se vada aici: „Comanda acum" o
   * ducea mai departe, clientul completa tot formularul, si abia serverul o refuza. Nu se pierdeau
   * bani, dar omul afla prea tarziu ce nu se poate. Vezi `pretulNesigur`.
   *
   * ⚠ Fara `CartProvider` (miniatura din editor) nu exista nici cerere, nici buton adevarat, deci
   * nu e nimic de asteptat.
   */
  const liniiNevalidate = cosMagazin
    ? cart.filter((i) => cosMagazin.linePretNesigur(i)).length
    : 0;
  /*
   * Setul „cumparate frecvent impreuna" asezat peste liniile purtate din cos.
   *
   * Companionul aflat DEJA in cos nu se mai adauga a doua oara: linia lui ramane
   * cu toate bucatile si primeste pretul de set pe UNA SINGURA, exact ce face
   * serverul in `aplicaOfertaPeLinii`. Companionul care nu e in cos iese prin
   * `companioniNoi` si pleaca ca linie proprie, ca pana acum.
   *
   * Pretul pe bucata e chiar cel cu care pleaca linia catre server: totalul ei
   * (cu trepte cu tot) impartit la cantitate, NEROTUNJIT, ca in `pretPeTrepte`.
   */
  const fbt = fbtInCos(
    cart.map((i) => ({
      product_id: i.productId,
      name: i.name,
      price: i.quantity > 0 ? totalLinieCos(i) / i.quantity : 0,
      quantity: i.quantity,
    })),
    fbtOffer?.items ?? [],
  );
  const economiaFbtPeLinie = (idx: number) => fbt.economiePeLinie[idx] ?? 0;
  /** Linia din cos e chiar un companion al setului acceptat? */
  const esteCompanionFbt = (i: { productId: string }) =>
    (fbtOffer?.items ?? []).some((c) => c.product_id === i.productId);
  const cartSubtotal = cart.reduce((s, i) => s + totalLinieCos(i), 0) - fbt.economieTotala;
  /*
    Ofertele bifabile adaugă produsul lor la subtotalul de marfă, deci el curge
    singur mai departe în reducere, în transportul gratuit, în reducerea de card
    și în total.

    ⚠⚠ REGULA STĂ ÎN `lib/offers/linii-acceptate.ts`, nu aici. Era scrisă și
    aici, și în `checkout-core.ts`, iar cele două se potriveau doar fiindcă
    niciuna nu se atinsese de la scriere. Cu patru tipuri de ofertă — dintre care
    unul scoate o linie din coș și altul aduce mai multe bucăți — două copii s-ar
    fi despărțit la prima retușare, iar despărțirea se vede în bani.
  */
  const produseInComanda = new Set<string>([
    ...cart.map((c) => c.productId),
    ...(fbtOffer?.items ?? []).map((i) => i.product_id),
  ]);
  /* ⚠ COSUL INTREG, nu `cart`: oferta care a scos o linie trebuie s-o gaseasca
     mai departe, altfel iese chiar ea de pe ecran si pretul ei nu mai intra. */
  const liniiDeSchimb = cartLines.map((c) => ({ key: lineKey(c), productId: c.productId, quantity: c.quantity }));
  const visibleBumps = ofertePeCareLePoateArata(bumps, liniiDeSchimb, produseInComanda, inlocuite);
  const liniiOferte = liniileAcceptate(visibleBumps, acceptedBumps, produseInComanda, alegeriCadou);
  const bumpSubtotal = subtotalulOfertelor(liniiOferte);
  /*
    Ce desenează rândurile de ofertă: linia care intră și, la schimb, cea care
    iese. Numele și prețul liniei scoase se iau din coșul de ACUM, nu din ce a
    spus serverul: cumpărătorul poate schimba cantitatea între timp.
  */
  const ofertePeEcran: OfertaDeAratat[] = visibleBumps.flatMap((o) => {
    const linie = liniiOferte.find((l) => l.offerId === o.id)
      ?? liniileAcceptate([o], new Set([o.id]), produseInComanda, alegeriCadou)[0];
    if (!linie) return [];
    const deSchimbat = linieDeSchimbat(o, liniiDeSchimb, inlocuite);
    /* ⚠ Din cosul INTREG: dupa bifare linia e scoasa din `cart`, iar cautata
       acolo n-ar mai fi fost gasita — randul ar fi scris pretul intreg in loc
       de diferenta, si n-ar mai fi spus ce iese din comanda. */
    const dinCos = deSchimbat ? cartLines.find((c) => lineKey(c) === deSchimbat.key) : undefined;
    return [{
      oferta: o,
      linie,
      schimba: dinCos
        ? {
            nume: dinCos.name,
            /* ⚠ Prin coș, ca să poarte treptele de cantitate: același număr ca
               în sertar, pe pagina de coș, aici și la server. */
            pretPeBucata: dinCos.quantity > 0 ? totalLinieCos(dinCos) / dinCos.quantity : dinCos.price,
          }
        : undefined,
    }];
  });
  const fbtSubtotal = fbt.companioniNoi.reduce((s, i) => s + i.price * i.quantity, 0);
  const subtotal = Math.round((productSubtotal + cartSubtotal + bumpSubtotal + fbtSubtotal) * 100) / 100;
  // Editarea scrie in DOUA locuri: starea locala, ca formularul sa se actualizeze
  // pe loc, si cosul magazinului prin `onCartLineChange`, ca modificarea sa
  // supravietuiasca inchiderii formularului.
  const setCartQty = (key: string, qty: number) => {
    setCartLines((lines) => qty <= 0 ? lines.filter((l) => cartLineKey(l) !== key) : lines.map((l) => cartLineKey(l) === key ? { ...l, quantity: qty } : l));
    onCartLineChange?.(key, Math.max(0, qty));
  };
  const removeCartLine = (key: string) => {
    setCartLines((lines) => lines.filter((l) => cartLineKey(l) !== key));
    onCartLineChange?.(key, 0);
  };
  const extrasTotal = extras.filter(e => selectedExtras[e.id]).reduce((s, e) => s + e.price, 0);

  /*
   * ⚠⚠ LINIILE PENTRU CUPON, si AMPRENTA lor — geamanul celor din
   * `checkout-core.ts`. Aici intra si PRODUSUL formularului, care pe drumul
   * asta e chiar inima comenzii: un cod restrans la el, folosit de pe pagina
   * lui, trebuie sa-l gaseasca.
   *
   * ⚠ Browserul spune doar CE produse si CAT fac. Categoriile le afla serverul
   * din catalog — vezi `validateDiscount`.
   */
  const liniiPentruCupon = [
    { productId: product.id, categorie: null, valoare: Math.round(productSubtotal * 100) / 100 },
    ...cart.map((l) => ({ productId: l.productId, categorie: null, valoare: Math.round(l.price * l.quantity * 100) / 100 })),
    ...liniiOferte.map((l) => ({ productId: l.product.id, categorie: null, valoare: Math.round(l.pret * l.bucati * 100) / 100 })),
    ...fbt.companioniNoi.map((i) => ({ productId: i.product_id, categorie: null, valoare: Math.round(i.price * i.quantity * 100) / 100 })),
  ].filter((l) => l.valoare > 0);

  /*
   * ⚠⚠ CONTINUTUL, NU TOTALUL. Cumparatorul scoate produsul potrivit si pune
   * altul, nepotrivit, la acelasi pret: totalul nu se schimba, efectul n-ar
   * porni, iar ecranul ar pastra reducerea pe un cos care nu mai indeplineste
   * restrangerea.
   */
  const amprentaCosului = liniiPentruCupon.map((l) => `${l.productId}:${l.valoare}`).join("|");

  // Apply discount to subtotal
  const discountAmount = appliedDiscount ? appliedDiscount.discountAmount : 0;
  const discountedSubtotal = subtotal - discountAmount;

  // Shipping: courier price > flat rate fallback; free_shipping discount overrides
  const baseShippingCost = courierSelection ? courierSelection.price : shippingCost;
  /*
   * ⚠⚠ STEAGUL DE LA SERVER, NU TIPUL CUPONULUI. Un cod de transport gratuit
   * poate fi marginit la anumite produse: citit din `type`, ecranul ar fi scris
   * „Gratuit" pe un cos care nu-l indeplineste, iar serverul ar fi incasat
   * transportul.
   */
  const isFreeShipping = appliedDiscount?.transportGratuit === true;
  const shipping = isFreeShipping
    ? 0
    : freeShippingThreshold && subtotal >= freeShippingThreshold
      ? 0
      : baseShippingCost;

  // Card-payment discount (mirrors the server): only for online card methods, on
  // the goods value after promo. Updates live as the customer switches method.
  const cardDiscountAmount = computeCardDiscount(cardDiscountConfig, paymentMethod, discountedSubtotal + extrasTotal);
  // Ramburs discount (mirrors the server): only when the customer picks cash on delivery.
  const codDiscountAmount = computeCodDiscount(codDiscountConfig, paymentMethod, discountedSubtotal + extrasTotal);
  // Taxa de ramburs (oglinda serverului): calculata INAINTEA TVA-ului, fiindca
  // intra in baza lui alaturi de marfa si extraoptiuni.
  const codFeeAmount = computeCodFee(codFeeConfig, paymentMethod, discountedSubtotal + extrasTotal, vatConfig);
  // VAT: aceeasi baza si acelasi helper ca serverul si ca finalizarea cosului —
  // marfa, extraoptiunile si TRANSPORTUL, dupa toate reducerile, plus taxa de ramburs.
  const bazaTva = vatBase({
    goods: subtotal,
    extras: extrasTotal,
    shipping,
    discount: discountAmount,
    cardDiscount: cardDiscountAmount,
    codDiscount: codDiscountAmount,
    codFee: codFeeAmount,
  });
  const { vatAmount, vatAddOn } = computeVat(bazaTva, vatConfig);
  // Round to 2 decimals (cents): float math would otherwise show e.g. 179.35999999999999.
  const total = Math.max(0, Math.round((discountedSubtotal + extrasTotal + shipping - cardDiscountAmount - codDiscountAmount + codFeeAmount + vatAddOn) * 100) / 100);
  /*
   * Totalul DACA s-ar plati in rate prin tbi: fara reducerea de card si fara taxa sau reducerea de
   * ramburs. Aceeasi formula ca serverul pentru metoda `tbi`.
   */
  const totalTbi = (() => {
    const { vatAddOn: adaos } = computeVat(
      vatBase({ goods: subtotal, extras: extrasTotal, shipping, discount: discountAmount, cardDiscount: 0, codDiscount: 0, codFee: 0 }),
      vatConfig,
    );
    return Math.max(0, Math.round((discountedSubtotal + extrasTotal + shipping + adaos) * 100) / 100);
  })();
  const faraRamburs = isIntl || courierSelection?.courier === "pallex";
  /* Regula intreaga, comuna cu finalizarea cosului: `metodeLaComanda`. */
  const availablePaymentMethods = metodeLaComanda(paymentMethods, {
    faraRamburs, international: isIntl, firma: companyBilling.ePj, totalTbi, tbi: limiteTbi,
  });
  const tbiPermis = availablePaymentMethods.some((m) => m.type === "tbi");
  const motivTbi = !tbiPermis && limiteTbi && paymentMethods.some((m) => m.type === "tbi") && !isIntl
    ? (companyBilling.ePj
      ? "Plata in rate prin tbi bank este disponibila doar pentru persoane fizice."
      : mesajLimiteTbi(limiteTbi))
    : null;
  /* Metoda care nu mai e oferita se muta pe prima oferita: fara ramburs, sau plata in rate tbi
     iesita din limite. Un singur efect, aceeasi regula ca in `checkout-core.ts`. */
  useEffect(() => {
    if ((faraRamburs || paymentMethod === "tbi") && !availablePaymentMethods.some((m) => m.type === paymentMethod)) {
      setPaymentMethod(availablePaymentMethods[0]?.type ?? "cash_on_delivery");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isIntl, faraRamburs, tbiPermis]);

  // Minimum order value is checked against the pre-discount subtotal (mirrors the server guard).
  const belowMinOrder = minOrderAmount != null && subtotal < minOrderAmount;

  // Abandoned-cart capture (buy-now / single product). Server ignores it unless
  // the store opted in; debounced + fire-and-forget.
  const [sessionId, setSessionId] = useState("");
  useEffect(() => { setSessionId(getCartSessionId(business.slug)); }, [business.slug]);

  const trackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!open || !sessionId) return;
    const phoneDigits = form.phone.replace(/\D/g, "");
    if (!form.email.includes("@") && phoneDigits.length < 6) return;
    const unit = quantity > 0 ? Math.round((productSubtotal / quantity) * 100) / 100 : product.price;
    if (trackTimer.current) clearTimeout(trackTimer.current);
    trackTimer.current = setTimeout(() => {
      /*
       * theMarketer: emailul scris in checkout, pentru automatizarea lor de cos abandonat. Pleaca numai
       * cu scriptul incarcat (acord) si cu „captarea emailului” pornita de comerciant; o data pe adresa.
       */
      if (form.email.trim()) mktrCapteazaEmailul(form.email, form.phone.replace(/[\s\-().]/g, ""));
      void trackAbandonedCart({
        businessId: business.id,
        sessionId,
        source: "buy_now",
        name: form.name.trim() || undefined,
        email: form.email.trim() || undefined,
        phone: form.phone.replace(/[\s\-().]/g, "") || undefined,
        /*
         * ═══ ⚠ SI LINIILE PURTATE DIN COS, NU DOAR PRODUSUL DE PE „CUMPARA ACUM" ═══
         *
         * `placeOrder` le comanda demult pe amandoua (vezi `additional_items` mai jos), dar
         * instantaneul de aici salva o singura linie. Iar cosul abandonat se scrie pe SESIUNE:
         * clientul cu o cana „Robert" in cos care apasa „Comanda acum" pe un tricou si apoi se
         * razgandeste ramanea cu un cos de recuperat din care cana disparuse. Recuperarea ii
         * restaura mai putin decat avea, si `restoreCart` SUPRASCRIE, deci pierderea era definitiva.
         *
         * ⚠ Personalizarea si varianta pleaca pentru fiecare linie, ca linia sa se poata reface.
         *
         * ⚠⚠ PRETUL E CEL CHIAR INCASAT PE BUCATA: `totalLinieCos(i) / i.quantity`.
         *
         * Aici scria „prin `pretBucataCos`: acolo intra treptele de cantitate", si NU e adevarat.
         * `pretBucataCos` e `lineUnit`, iar `lineUnit` inseamna dinadins „o bucata INAINTE de
         * trepte" — exista ca eticheta „N buc x P" sa se inmulteasca la totalul liniei (vezi
         * `CartProvider`). Bun pentru ECRAN, gresit pentru INSTANTANEU: un bec de 39 de lei cu
         * treapta la 2 bucati (70,20, adica 35,10 bucata) se salva la 39, iar subtotalul cosului
         * abandonat iesea mai mare decat cosul adevarat — chiar numarul pe care pragul „trimite
         * doar peste 300 de lei" il citeste.
         *
         * ⚠ `i.price` ramane oricum exclus: e instantaneul de catalog din localStorage, adica 89
         * in loc de 910 pentru un fototapet.
         */
        items: [
          {
            product_id: product.id,
            name: product.name,
            price: unit,
            quantity,
            image_url: product.images?.[0] ?? null,
            ...(product.variantTitle ? { variant_title: product.variantTitle } : {}),
            ...(customizationPayload ? { customization: customizationPayload } : {}),
          },
          ...cartLines.map((i) => ({
            product_id: i.productId,
            name: i.variantTitle ? `${i.name} (${i.variantTitle})` : i.name,
            price: i.quantity > 0 ? Math.round((totalLinieCos(i) / i.quantity) * 100) / 100 : pretBucataCos(i),
            quantity: i.quantity,
            /* ⚠ Poza de rezerva pleaca si in cosul abandonat: din el se reface cosul la recuperare. */
            image_url: (cosMagazin?.lineImage(i) ?? i.imageUrl) ?? null,
            ...(i.variantTitle ? { variant_title: i.variantTitle } : {}),
            ...(i.customization ? { customization: i.customization } : {}),
          })),
        ],
      });
    }, 1500);
    return () => { if (trackTimer.current) clearTimeout(trackTimer.current); };
    /*
     * ⚠ `cartLines` E IN DEPENDINTE. Fara el, o linie scoasa din cos in timp ce formularul e
     * deschis nu s-ar fi vazut niciodata in instantaneu. `pretBucataCos` nu intra: e refacut la
     * fiecare randare, deci ar reporni cronometrul fara oprire.
     *
     * ⚠⚠ `cartLines`, NU `cart`: `cart` e cosul DUPA ce un upgrade bifat a scos o linie, iar aia
     * e o proiectie a formularului, nu cosul omului. Salvat asa, recuperarea i-ar fi trimis inapoi
     * un cos fara produsul pe care tocmai il avea.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId, business.id, business.slug, form.name, form.phone, form.email, productSubtotal, quantity, product.id, product.name, product.price, product.images, cartLines]);

  // Funnel event: opening the order form = InitiateCheckout / begin_checkout.
  // The single-product buy-now flow has no cart step, so this is where the
  // mid-funnel signal is emitted (mirrors the cart checkout modal).
  /*
   * ═══ ⚠ PRETUL RAPORTAT E CEL PERSONALIZAT, NU CEL DE CATALOG ═══
   *
   * Aici mergea `product.price`. Pentru un fototapet de 910 lei, evenimentul pleca cu 89 — iar pe
   * cifrele astea se socotesc mai tarziu pragurile de licitatie si randamentul reclamelor. Cosul si
   * pagina de finalizare fusesera deja reparate; drumul „cumpara acum", care N-ARE pas de cos, nu.
   *
   * ⚠ `productSubtotal` E CHIAR SUMA AUTORITARA a liniilor produsului asta — aceeasi formula ca in
   * `placeOrder`, si tot ea se afiseaza sub butonul de plata. Deci nu se socoteste nimic a doua
   * oara aici.
   *
   * ⚠ SI SE CITESTE PRINTR-UN REF, nu din dependinte. Pus in dependinte, evenimentul ar fi plecat
   * din nou la fiecare litera scrisa in campul de gravura si la fiecare schimbare de cantitate —
   * adica zeci de „begin_checkout" pentru o singura deschidere de formular. Palnia s-ar fi umplut
   * cu zgomot exact pe produsele personalizate.
   *
   * ⚠ SI NIMIC DIN VALORI: nici textul personalizarii, nici numele fisierelor. Doar suma si
   * identificatorul produsului.
   */
  const quantityLaDeschidere = useRef(1);
  quantityLaDeschidere.current = Math.max(1, quantity);
  const sumaPentruPalnie = useRef(0);
  sumaPentruPalnie.current = quantity > 0
    ? Math.round((productSubtotal / quantity) * 100) / 100
    : Number(product.price) || 0;

  useEffect(() => {
    if (!open) return;
    const pePiesa = sumaPentruPalnie.current;
    const value = Math.round(pePiesa * quantityLaDeschidere.current * 100) / 100;
    fbTrack("InitiateCheckout", {
      value, currency: "RON", content_name: product.name, num_items: quantityLaDeschidere.current,
      ...continutPixel([{ productId: product.id, areVariante: !!product.variantTitle, cantitate: quantityLaDeschidere.current, pret: pePiesa }]),
    });
    ttqTrack("InitiateCheckout", {
      value, currency: "RON", num_items: quantityLaDeschidere.current,
      ...continutTikTok([{ productId: product.id, areVariante: !!product.variantTitle, cantitate: quantityLaDeschidere.current, pret: pePiesa, nume: product.name }]),
    });
    gtagEvent("begin_checkout", { currency: "RON", value, items: [{ item_id: product.id, item_name: product.name, price: pePiesa, quantity: quantityLaDeschidere.current }] });
    /* theMarketer: fereastra de comanda E pagina de finalizare. */
    mktrEvent("__sm__initiate_checkout");
    /* Si spre Statistici: fereastra nu randeaza nicio pagina, deci serverul n-are cand scrie treapta (`semnal.ts`). */
    semnaleazaInceputulComenzii(business.id, product.id);
  }, [open, product.id, product.name, business.id]);

  // Reset on open
  useEffect(() => {
    if (!open) return;
    // Cantitatea aleasa pe pagina, cand pagina are selector. Treapta se bifeaza
    // singura daca exista una cu exact atatea bucati.
    //
    // In fluxul „cumpara impreuna" ramane 1: cardul ofera setul o data si
    // formularul scrie „1 buc" langa ancora, dar cantitatea de pe pagina venea
    // prin `initialQuantity` si se incasau toate bucatile.
    const cerute = Math.max(1, Math.floor(Number(initialQuantity) || 1));
    setQuantity(fbtOffer ? 1 : cerute);
    setErrors({});
    setDiscountInput("");
    setAppliedDiscount(null);
    setDiscountError("");
    setShowDiscountField(false);
    setCourierSelection(null);
    setHasCouriers(false);
    setAcceptedBumps(new Set());
    setAlegeriCadou({});
    /* ⚠ Si liniile scoase de un upgrade: altfel o deschidere noua a formularului
       ar fi pornit cu o linie ascunsa pentru o oferta nemaibifata. */
    setInlocuite({});
    // Re-sync the carried cart from the latest prop on open, so products added from the
    // page's cross-sell after this modal first mounted are included in the order.
    //
    // Liniile companionilor din setul FBT RAMAN aici, cu cantitatea lor. Pana pe
    // 2026-08-04 se scoteau de tot, iar setul intra cu 1 bucata fixa: cine avea
    // 3 bucati din companion in cos nu-l mai vedea nicaieri in formular si pleca
    // cu una. Acum linia ramane si primeste pretul de set pe o bucata (`fbtInCos`),
    // exact ca la server.
    setCartLines(cartItems ?? []);
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") inchide.current(); };
    document.addEventListener("keydown", handler);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = "";
    };
    // `onClose` se citeste printr-un ref: e o functie noua la fiecare randare
    // a paginii, deci in dependente re-declansa TOT blocul de resetare si
    // golea formularul sub degetele clientului.
  }, [open]);

  // Focusul intra in panou la deschidere si se intoarce pe butonul declansator la
  // inchidere. Efect separat, cu `open` singura dependenta: efectul de resetare
  // depinde si de `onClose`, care vine ca functie noua la fiecare randare a
  // paginii, iar o re-rulare ar fura focusul din formular.
  useEffect(() => {
    if (!open) return;
    const declansator = document.activeElement as HTMLElement | null;
    panouRef.current?.focus();
    return () => { declansator?.focus?.(); };
  }, [open]);

  // Fetch checkout config fresh when modal opens — via a secret-free server action.
  useEffect(() => {
    if (!open) return;
    getPublicStoreConfig(business.id).then((data) => {
      if (!data) return;
      if (data.page_content) {
        const pc = data.page_content as { checkout_config?: CheckoutConfig };
        setLiveCheckoutConfig(pc.checkout_config);
      }
      setIntlEnabled(data.international_shipping === true);
      setNewsletterOffer(data.mailchimp_newsletter === true || data.brevo_newsletter === true || data.klaviyo_newsletter === true);
      setVatConfig({
        vat_enabled: data.vat_enabled,
        vat_rate: data.vat_rate,
        prices_include_vat: data.prices_include_vat,
        show_vat_breakdown: data.show_vat_breakdown,
      });
      const methods = data.payment_methods ?? [];
      setPaymentMethods(methods);
      setLimiteTbi(data.tbi ?? null);
      setPaymentMethod((prev) => (methods.some((m) => m.type === prev) ? prev : methods[0]?.type ?? "cash_on_delivery"));
      setCardDiscountConfig(data.card_discount);
      setCodDiscountConfig(data.cod_discount);
      setCodFeeConfig(data.cod_fee);
      // Check if any courier is enabled in shipping_zones (Settings > Livrare)
      const zones = data.shipping_zones as Record<string, { enabled?: boolean }> | null;
      const anyEnabled = zones && Object.values(zones).some((z) => z?.enabled);
      setHasCouriers(!!anyEnabled);
    });
  }, [open, business.id]);

  // Order-bump offers applicable to this order (the buy-now product + carried cart).
  //
  // Se recitesc si cand se schimba liniile purtate din cos, nu doar la deschidere:
  // serverul verifica acum declansatorul la plasarea comenzii, iar un bump aprins
  // de un produs pe care clientul tocmai l-a scos din formular ar fi ramas bifat
  // si ar fi oprit comanda. Lista reincarcata il scoate singura, fiindca
  // `acceptedBumpOffers` se filtreaza pe ofertele inca aplicabile.
  /*
    ⚠⚠ COSUL INTREG (`cartLines`), NU `cart`. Un upgrade bifat SCOATE din
    comanda produsul pe care il schimba, iar `cart` e cosul DUPA scoatere.
    Cerute pe el, ofertele se recereau fara chiar produsul care le aprinde,
    serverul nu mai gasea declansatorul si oferta DISPAREA de pe ecran in
    clipa bifarii — iar pretul ei nu mai intra in comanda.
  */
  const idProduseComanda = [product.id, ...cartLines.map((c) => c.productId)].join(",");
  /*
    ⚠⚠ SI COSUL, pentru PORTILE ofertei („se arata doar daca trece de 200 de
    lei"). Se trimite CE VEDE OMUL: produsul din formular, cu cantitatea si
    pretul lui de acum, plus liniile purtate din cos.

    ⚠ Serverul NU-l crede pe cuvant si nici nu trebuie: a arata o oferta nu
    costa niciun ban, iar la trimiterea comenzii aceeasi poarta se pune din nou,
    pe liniile adevarate. Vezi `lib/offers/porti.ts`.

    ⚠ E cheie de efect, ca si lista de produse: un tablou nou la fiecare randare
    ar fi recerut bump-urile la fiecare apasare de tasta din formular.
  */
  const cosulPentruPorti = JSON.stringify([
    /* ⚠ `productSubtotal` e totalul liniei principale, cu trepte cu tot, deci
       impartit la cantitate da chiar pretul pe bucata care se incaseaza. */
    { productId: product.id, quantity, unitPrice: productSubtotal / Math.max(1, quantity) },
    ...cartLines.map((c) => ({ productId: c.productId, quantity: c.quantity, unitPrice: totalLinieCos(c) / Math.max(1, c.quantity) })),
  ]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // Pe esec lista se GOLESTE, nu ramane cea veche: `acceptedBumpOffers` se
    // filtreaza prin ea, deci o lista invechita ar trimite la server un bump pe
    // care el il refuza acum, si comanda s-ar opri din cauza unei erori de retea.
    getCheckoutBumps(business.id, idProduseComanda.split(","), JSON.parse(cosulPentruPorti))
      .then((b) => { if (!cancelled) setBumps(b ?? []); })
      .catch(() => { if (!cancelled) setBumps([]); });
    return () => { cancelled = true; };
  }, [open, business.id, idProduseComanda, cosulPentruPorti]);

  // Re-validate discount when quantity/tier changes (min_order_amount may no longer be met)
  useEffect(() => {
    if (appliedDiscount) {
      // If subtotal changed and discount was fixed/percent, re-derive discountAmount
      // Re-validate silently — if it fails, remove the discount
      (async () => {
        const result = await validateDiscount(appliedDiscount.code, business.id, subtotal, liniiPentruCupon);
        if (!result.valid) {
          setAppliedDiscount(null);
          setDiscountError(result.error);
        } else {
          setAppliedDiscount(result.discount);
          setDiscountError("");
        }
      })();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, amprentaCosului]);

  async function handleApplyDiscount() {
    if (!discountInput.trim()) return;
    setIsValidating(true);
    setDiscountError("");
    const result = await validateDiscount(discountInput.trim(), business.id, subtotal, liniiPentruCupon);
    setIsValidating(false);
    if (!result.valid) {
      setDiscountError(result.error);
      setAppliedDiscount(null);
    } else {
      setAppliedDiscount(result.discount);
      setDiscountError("");
    }
  }

  function handleRemoveDiscount() {
    setAppliedDiscount(null);
    setDiscountInput("");
    setDiscountError("");
  }

  /** Capcana de focus: cat timp panoul e deschis, Tab nu are voie sa iasa din el. */
  function laTabInPanou(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !panouRef.current) return;
    const focusabile = Array.from(
      panouRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0);
    if (focusabile.length === 0) return;
    const primul = focusabile[0];
    const ultimul = focusabile[focusabile.length - 1];
    const activ = document.activeElement;
    if (e.shiftKey && (activ === primul || activ === panouRef.current)) {
      e.preventDefault();
      ultimul.focus();
    } else if (!e.shiftKey && activ === ultimul) {
      e.preventDefault();
      primul.focus();
    }
  }

  function toggleBump(offer: ResolvedOffer, checked: boolean) {
    setAcceptedBumps((prev) => {
      const next = new Set(prev);
      if (checked) next.add(offer.id); else next.delete(offer.id);
      return next;
    });
    /*
      ⚠⚠ UPGRADE-UL SCOATE LINIA ODATĂ CU BIFA, și o pune la loc la debifare.
      Linia iese doar din COMANDĂ (vezi `inlocuite`), nu din coșul magazinului:
      dacă omul se răzgândește, ea trebuie să fie tot acolo. Scoasă din coșul
      adevărat, o închidere a formularului între bifare și răzgândire i-ar fi
      șters produsul fără ca nimic să spună de ce.

      ⚠ Se caută linia din coșul ÎNTREG, nu din `cart`: la debifare, linia e deja
      scoasă din `cart`, deci n-ar mai fi fost găsită și ar fi rămas ascunsă.
    */
    if (!offer.reguli?.inlocuieste) return;
    setInlocuite((prev) => {
      /* ⚠ Se sterge dupa ID-UL OFERTEI, nu cautand dupa produs: doua upgrade-uri
         pe acelasi produs si-ar fi sters linia unul altuia. */
      if (!checked) { const next = { ...prev }; delete next[offer.id]; return next; }
      const linie = linieDeSchimbat(
        offer,
        cartLines.map((l) => ({ key: lineKey(l), productId: l.productId, quantity: l.quantity })),
        prev,
      );
      if (!linie) return prev;
      return { ...prev, [offer.id]: linie.key };
    });
  }

  /** Cadoul la alegere: cumpărătorul a apăsat pe alt produs din listă. */
  function alegeCadoul(offerId: string, productId: string) {
    setAlegeriCadou((prev) => ({ ...prev, [offerId]: productId }));
  }

  function validate() {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 3) e.name = "Minim 3 caractere";
    const phoneDigits = form.phone.replace(/[\s\-().]/g, "");
    // RO number for domestic; a lenient international format for EU orders.
    const phoneOk = isIntl ? /^\+?\d{6,15}$/.test(phoneDigits) : /^(\+?40|0)7\d{8}$/.test(phoneDigits);
    if (!phoneOk) e.phone = "Numar de telefon invalid";
    // DPD requires the recipient email for international shipments.
    if ((emailField.enabled || isIntl) && (emailField.required || isIntl) && !form.email.trim()) e.email = "Email obligatoriu";
    if ((emailField.enabled || isIntl) && form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = "Format email invalid";
    if (isIntl) {
      if (form.postCode.trim().length < 3) e.postCode = "Introduceti codul postal";
    } else {
      if (!form.county) e.county = "Selectati judetul";
      const eroareCod = eroareCodPostalRo(campCodPostal, form.postCode);
      if (eroareCod) e.postCode = eroareCod;
    }
    if (form.city.trim().length < 2) e.city = "Introduceti orasul";
    /* ⚠ Aceeasi regula ca in checkout-ul de pagina (`checkout-core.ts`). Cele
       doua formulare sunt scrise separat, deci o regula pusa intr-unul singur
       lasa cealalta jumatate din comenzi cu orasul stricat. */
    else if (!isIntl && normalizeCountyName(form.county || "").toLowerCase() === "bucuresti"
             && sectorBucuresti(form.city) === null) {
      e.city = "Alegeti sectorul";
    }
    if (form.address.trim().length < 5 && !(courierSelection?.deliveryType === "locker")) e.address = "Minim 5 caractere";
    Object.assign(e, companyBilling.validateCompany());
    if (hasCouriers && !courierSelection) e.courier = "Selecteaza o metoda de livrare";
    if (courierSelection?.deliveryType === "locker" && !courierSelection.lockerId) {
      /* La Posta punctul e un OFICIU POSTAL, nu un locker: mesajul il trimite pe
         cumparator sa caute un dulap care nu exista. Vezi si CourierSelector. La Curiera
         lista amesteca lockere, puncte si oficii. ⚠ Oglinda in checkout-core. */
      e.courier = courierSelection.courier === "posta" ? "Alege un oficiu postal"
        : courierSelection.courier === "curiera" ? "Selecteaza un punct de ridicare"
        : "Selecteaza un locker";
    }
    /*
     * ⚠ Livrarea la punct GLS cere emailul, chiar daca magazinul l-a facut
     * optional.
     *
     * MyGLS il cere obligatoriu la serviciul PSD, si pe buna dreptate: coletul
     * ajunge la un ghiseu, iar cumparatorul trebuie sa AFLE ca il poate ridica.
     * Fara instiintare, coletul sta pana expira termenul si se intoarce la
     * comerciant, care plateste si dusul, si intorsul.
     *
     * Cerut aici, la alegere, nu la emiterea AWB-ului: acolo comanda e deja
     * plasata, iar comerciantul ar ramane cu un colet pe care nu-l poate expedia
     * si fara nicio cale de a mai obtine emailul de la client.
     */
    if (laPunctGls && !form.email.trim()) {
      e.email = "Emailul e obligatoriu pentru livrarea la punct GLS";
    }
    for (const field of customFields) {
      if (field.required) {
        if (field.type === "checkbox" && customValues[field.id] !== "da") {
          e[field.id] = "Camp obligatoriu";
        } else if (field.type !== "checkbox" && !customValues[field.id]?.trim()) {
          e[field.id] = "Camp obligatoriu";
        }
      }
    }
    /*
     * ⚠ Personalizarea se verifica prin CARLIG, cu acelasi modul ca serverul.
     *
     * Regula scrisa a doua oara aici ar fi divergit de cea de pe server, si divergenta s-ar fi
     * vazut ca un camp completat pe ecran si refuzat la comanda. Erorile se aprind langa campuri,
     * pe pagina — acolo unde sunt si campurile.
     */
    const persOk = personalizare ? personalizare.verifica() : true;
    setErrors(e);
    /* Cheile sunt in ordinea campurilor (`Object.keys` o pastreaza): prima e primul camp gresit. */
    return { ok: Object.keys(e).length === 0 && persOk, primul: Object.keys(e)[0] ?? null };
  }

  /*
   * ⚠ LA O EROARE, PRIVIREA SI FOCUSUL MERG LA PRIMUL CAMP GRESIT, ca in `checkout-core.ts` (05.12.2026).
   *
   * Pana azi fereastra doar aprindea mesajul sub camp. O bifa obligatorie („Termeni”) lasata goala la mijlocul
   * unei ferestre lungi oprea trimiterea in tacere: clientul apasa butonul de jos si nu se intampla nimic vizibil.
   * Campurile poarta `name` egal cu cheia erorii; selectorul de curier nu e un camp, deci acolo privirea merge la
   * mesajul lui (`data-eroare`), dupa ce se randeaza.
   */
  function duLaPrimaEroare(formular: HTMLFormElement, cheie: string | null) {
    if (!cheie) return;
    const camp = formular.elements.namedItem(cheie);
    if (camp instanceof HTMLElement) {
      camp.scrollIntoView({ block: "center", behavior: "smooth" });
      camp.focus({ preventScroll: true });
      return;
    }
    requestAnimationFrame(() => {
      const mesaj = formular.querySelector<HTMLElement>(`[data-eroare="${cheie}"]`) ?? formular.querySelector<HTMLElement>("p.text-red-500");
      mesaj?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const verdict = validate();
    if (!verdict.ok) {
      duLaPrimaEroare(e.currentTarget as HTMLFormElement, verdict.primul);
      return;
    }
    const unitPrice = treapta.unitPrice;
    startTransition(async () => {
      /* ⚠ Ca in `checkout-core.ts`: pasul de intrare deschis opreste trimiterea AICI,
         inaintea evenimentelor de plata catre pixeli si a serverului. */
      if (contLaComanda.necesar && (await contLaComanda.maiECerut())) {
        setErrors({ _: MESAJ_CONT_NECESAR });
        contLaComanda.duLaBloc();
        return;
      }
      const allAdditional = [
        /*
         * ⚠ SI PERSONALIZAREA, nu doar produsul si cantitatea.
         *
         * Pana pe 07.09.2026 se trimiteau numai cele patru campuri de mai jos, iar serverul — care
         * n-avea de unde sti ce a ales clientul — REFUZA intreaga comanda daca vreo linie din cos
         * cerea personalizare. Adica: pui un fototapet „Robert" in cos, apesi „Comanda acum" pe
         * alt produs, si nu poti finaliza, desi linia din cos e perfect valida.
         *
         * ⚠ SE TRIMITE CE A ALES, NU CAT COSTA. Serverul reciteste definitia din baza si
         * socoteste el suplimentul (`verificaPersonalizarea`); un pret venit de aici nu se citeste
         * nicaieri.
         */
        ...cart.map((i) => ({ product_id: i.productId, name: i.name, quantity: i.quantity, variant_title: i.variantTitle, customization: i.customization })),
        ...liniiOferte.map((l) => ({ product_id: l.product.id, name: l.product.name, quantity: l.bucati })),
        // Doar companionii FARA linie in cos: ceilalti au plecat deja mai sus, cu
        // cantitatea lor reala. Trimisi si aici, serverul ar fi vazut DOUA linii
        // ale aceluiasi produs, ar fi redus-o pe prima (cea din cos) si ar fi
        // incasat-o pe a doua intreaga — companionul platit inca o data.
        ...fbt.companioniNoi.map((i) => ({ product_id: i.product_id, name: i.name, quantity: i.quantity })),
      ];
      const acceptedOfferIds = [...liniiOferte.map((l) => l.offerId), ...(fbtOffer ? [fbtOffer.id] : [])];
      const payload = {
        business_id: business.id,
        cart_session_id: sessionId || undefined,
        product_id: product.id,
        product_name: product.name,
        variant_title: product.variantTitle ?? undefined,
        product_price: unitPrice,
        quantity,
        shipping_cost: shipping,
        shipping_token: courierSelection?.token,
        // Rambursul pentru care s-a cerut chiar cotatia de mai sus. Serverul il
        // compara cu totalul real si jurnalizeaza diferenta; nu decide nimic pe el.
        cod_declarat: paymentMethod === "cash_on_delivery" ? subtotal : 0,
        customer_name: form.name,
        customer_phone: form.phone.replace(/[\s\-().]/g, ""),
        customer_email: form.email.trim() || undefined,
        newsletter_opt_in: newsletterOffer && newsletterOptIn && !!form.email.trim(),
        customer_county: form.county,
        customer_city: form.city,
        customer_country: isIntl ? form.country : undefined,
        customer_postal_code: codPostalDeTrimis(isIntl, campCodPostal, form.postCode),
        customer_address: courierSelection?.deliveryType === "locker" && courierSelection.lockerAddress
          ? courierSelection.lockerAddress
          : form.address,
        /*
         * ⚠ Strada LUI, pastrata separat — vezi nota din `checkout-core.ts`. Cele DOUA
         * checkout-uri trebuie sa trimita acelasi lucru: altfel adresa de rezerva a GLS ar
         * exista pe comenzile din magazin si ar lipsi pe cele scrise de comerciant, tacut.
         */
        customer_home_address: form.address,
        // Datele de pe factura pentru comenzile pe firma. Separate de adresa de
        // livrare de mai sus, care ramane cea pe care s-a cotat transportul.
        billing_company: companyBilling.billingPayload() ?? undefined,
        discount_id: appliedDiscount?.id,
        discount_code: appliedDiscount?.code,
        discount_amount: discountAmount,
        vat_amount: vatAmount,
        vat_rate: vatConfig.vat_enabled ? vatConfig.vat_rate : 0,
        extras: extras.filter(ex => selectedExtras[ex.id]).map(ex => ({ id: ex.id, label: ex.label, price: ex.price })),
        custom_fields: Object.keys(customValues).length > 0 ? customValues : undefined,
        customization: customizationPayload,
        payment_method: paymentMethod,
        selected_courier: courierSelection?.courier,
        courier_label: courierSelection?.courierLabel,
        delivery_type: courierSelection?.deliveryType,
        locker_id: courierSelection?.lockerId,
        locker_name: courierSelection?.lockerName,
        locker_address: courierSelection?.lockerAddress,
        locker_city: courierSelection?.lockerCity,
        locker_county: courierSelection?.lockerCounty,
        /* ⚠ Reteaua punctului FAN. Vezi nota din `order.actions.ts`: acelasi `locker_id`
           poate fi FANbox, PayPoint sau oficiu, si se emit diferit. */
        fan_point_type: courierSelection?.fanPointType,
        sameday_point_net: courierSelection?.samedayPointNet,
        /* ⚠ La livrarea in punct, adresa de livrare E a punctului, iar GLS cere
           obligatoriu codul postal — pe care comenzile romanesti nu-l primesc din
           checkout. Acolo unde curierul il da, ajunge asa pe comanda. */
        locker_post_code: courierSelection?.lockerPostCode,
        /* ⚠ FISA SEMNATA a punctului. Cele sase campuri de mai sus ajungeau pe comanda exact cum
           le trimitea browserul, iar la emitere `locker_city` si `locker_county` INLOCUIESC
           destinatarul de pe AWB (Sameday), respectiv `recipientCity` (DPD). Serverul scrie de
           azi campurile din TOKEN si le arunca pe cele de mai sus. Amandoua checkout-urile
           trebuie sa-l trimita: lipsa lui pe unul singur inseamna jumatate din cumparatori
           refuzati la punct. */
        locker_token: courierSelection?.lockerToken,
        woot_service_id: courierSelection?.wootServiceId,
        woot_courier_name: courierSelection?.wootCourierName,
        woot_service_name: courierSelection?.wootServiceName,
        colete_service_id: courierSelection?.coleteServiceId,
        colete_service_name: courierSelection?.coleteServiceName,
        ecolet_service_slug: courierSelection?.ecoletServiceSlug,
        ecolet_courier_name: courierSelection?.ecoletCourierName,
        ecolet_service_name: courierSelection?.ecoletServiceName,
        innoship_courier_id: courierSelection?.innoshipCourierId,
        innoship_service_id: courierSelection?.innoshipServiceId,
        innoship_option_id: courierSelection?.innoshipOptionId,
        innoship_courier_name: courierSelection?.innoshipCourierName,
        innoship_service_name: courierSelection?.innoshipServiceName,
        /* ⚠ Cheia ofertei SmartShip are DOUA parti: curierul si CONTRACTUL pe
           care a fost cotata (`show_byoc` intoarce acelasi curier de doua ori, la
           preturi diferite). Iar la locker se adauga si reteaua, fiindca easybox
           si FANbox sunt nomenclatoare separate. */
        smartship_courier_id: courierSelection?.smartshipCourierId,
        smartship_courier_name: courierSelection?.smartshipCourierName,
        smartship_own_contract: courierSelection?.smartshipOwnContract,
        /* ⚠ Numele astea sunt citite mai tarziu de `ShipoAwbModal`, litera cu
           litera. Un camp scris altfel se pierde TACUT: alegerea clientului n-ar
           ajunge niciodata pe comanda, si comerciantul ar emite pe alt serviciu. */
        shipo_rate_id: courierSelection?.shipoRateId,
        shipo_courier_slug: courierSelection?.shipoCourierSlug,
        shipo_courier_name: courierSelection?.shipoCourierName,
        fedex_service_type: courierSelection?.fedexServiceType,
        fedex_service_name: courierSelection?.fedexServiceName,
        ups_service_code: courierSelection?.upsServiceCode,
        ups_service_name: courierSelection?.upsServiceName,
        /* ⚠ Sunt DOUA checkout-uri scrise separat: asta si `checkout-core.ts` din
           storefront. Completat doar unul, jumatate din comenzile DHL ajung fara produs.
           ⚠ Si spre deosebire de serviciul UPS de deasupra, produsul DHL nu e o
           comoditate: `productCode` e obligatoriu la emitere, deci o comanda fara el nu
           poate primi AWB pana cand comerciantul nu recoteaza de mana. */
        dhl_product_code: courierSelection?.dhlProductCode,
        dhl_product_name: courierSelection?.dhlProductName,
        dhl_local_product_code: courierSelection?.dhlLocalProductCode,
        smartship_locker_net: courierSelection?.smartshipLockerNet,
        additional_items: allAdditional.length > 0 ? allAdditional : undefined,
        accepted_offer_ids: acceptedOfferIds.length > 0 ? acceptedOfferIds : undefined,
        source: getAttribution(business.basePath) ?? undefined,
      };
      const payloadKey = JSON.stringify(payload);
      let orderId = placedRef.current?.payloadKey === payloadKey ? placedRef.current.orderId : null;
      if (!orderId) {
        /*
         * ⚠ PRINDEREA, fiindca o aruncare de aici nu e prinsa de NIMENI in fereastra.
         *
         * React re-arunca respingerea unei actiuni de tranzitie la randare (vezi sursa
         * `react-dom` 19.2.4, `trackUsedThenable`, ramura `rejected`), iar singurele bariere
         * de erori din proiect sunt `app/error.tsx` si `app/global-error.tsx`, amandoua la
         * radacina. Cumparatorul ar primi deci o pagina de 500 peste formularul de comanda si
         * ar pierde tot ce a completat.
         *
         * ⚠ MESAJUL SPUNE CE STIM SI CE NU. Comanda poate sa fi fost inregistrata, cu
         * raspunsul pierdut pe drum, iar `placedRef` de mai jos nu apuca sa fie pus. Prinderea
         * nu inrautateste nimic: azi pagina cade cu totul, deci `placedRef` se pierde oricum,
         * impreuna cu formularul.
         */
        /* Meta `AddPaymentInfo`: aceeasi clipa ca in checkout-ul pe pagina, trimiterea cu metoda de plata aleasa. */
        fbTrack("AddPaymentInfo", {
          value: Math.round((sumaPentruPalnie.current * Math.max(1, quantity)) * 100) / 100, currency: "RON",
          ...continutPixel([{ productId: product.id, areVariante: !!product.variantTitle, cantitate: Math.max(1, quantity), pret: sumaPentruPalnie.current }]),
        });
        /* ⚠ `AddPaymentInfo` LIPSEA si la TikTok: e in lista lor de evenimente standard (`ADD_BILLING`). */
        ttqTrack("AddPaymentInfo", {
          value: Math.round((sumaPentruPalnie.current * Math.max(1, quantity)) * 100) / 100, currency: "RON",
          ...continutTikTok([{ productId: product.id, areVariante: !!product.variantTitle, cantitate: Math.max(1, quantity), pret: sumaPentruPalnie.current, nume: product.name }]),
        });
        let result: Awaited<ReturnType<typeof placeOrder>>;
        try {
          result = await placeOrder(payload);
        } catch {
          setErrors({ _: "Nu am primit raspuns de la server si nu stim daca s-a inregistrat comanda. Verifica-ti emailul sau scrie-ne inainte sa trimiti din nou." });
          return;
        }
        if (result.error || !result.orderId) {
          /*
            ⚠⚠ ACEEASI REGULA CA PE DRUMUL CU COS (`checkout-core.ts`), si
            scrisa a doua oara fiindca ecranul asta e a doua copie a aceluiasi
            formular, cu starea lui.

            Serverul re-valideaza cuponul la plasare si OPRESTE comanda daca nu
            mai e bun — dinadins. Dar pana azi omul ramanea blocat: mesajul se
            arata, cuponul ramanea aplicat, si orice noua apasare pe „Trimite"
            dadea acelasi raspuns. Vechiul text ii spunea macar sa reincarce
            pagina; acum textul e cel unic, care nu are voie sa spuna de ce.
          */
          if (result.error === ESEC_CUPON) {
            handleRemoveDiscount();
            setShowDiscountField(true);
          }
          if ("contNecesar" in result && result.contNecesar === true) contLaComanda.ceruDeServer();
          setErrors({ _: result.error ?? "Eroare la plasarea comenzii." });
          return;
        }
        orderId = result.orderId;
        placedRef.current = { payloadKey, orderId };
      }

      /* theMarketer: ca la checkout-ul cosului, datele scrise de om, pentru pagina de multumire. */
      if (orderId) {
        pastreazaPentruTheMarketer(orderId, {
          email: form.email, telefon: form.phone, nume: form.name,
          oras: form.city, judet: form.county, adresa: form.address,
        });
      }

      if (paymentMethod !== "cash_on_delivery") {
        /* Harta comuna (`RUTA_PORNIRE_PLATA`): un procesator nou nu mai poate cadea tacut pe iPay. */
        const endpoint = RUTA_PORNIRE_PLATA[paymentMethod as PaymentProcessorType];
        /* ⚠ Aceeasi prindere, dar cu ALT mesaj, fiindca omul stie alt lucru in clipa asta:
           comanda EXISTA deja, iar `placedRef` e pus, deci o reincercare NU creeaza a doua
           comanda. Vezi si nota de mai jos, de la golirea cosului, care amana anume stergerea
           tocmai ca o plata nepornita sa lase formularul intreg. */
        let res: Response;
        try {
          res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId, businessId: business.id }),
          });
        } catch {
          setErrors({ _: "Comanda s-a inregistrat, dar plata nu a pornit. Incearca din nou: nu se va crea o a doua comanda." });
          return;
        }
        let data: { url?: string; redirectUrl?: string; error?: string } = {};
        try { data = await res.json(); } catch { /* non-JSON response (e.g. error page) — show generic error below */ }
        const redirect = data.url ?? data.redirectUrl;
        if (redirect) {
          // Order created with the cart folded in — clear it so it isn't re-ordered.
          // Deferred to here so a failed payment start keeps the form (and payloadKey)
          // intact for the retry above.
          if (liniiDeGolit.length > 0) onCartConsumed?.(liniiDeGolit);
          window.location.href = redirect;
          return;
        }
        setErrors({ _: data.error ?? "Eroare la initierea platii cu cardul." });
        return;
      }

      if (liniiDeGolit.length > 0) onCartConsumed?.(liniiDeGolit);
      onClose();
      // Doar `orderId`: numele si totalul se citesc pe pagina din comanda. In adresa ar fi ajuns in
      // `page_location`-ul pixelilor, in istoricul browserului si in Referer (vezi `checkout-core.ts`).
      window.location.href = `${business.basePath}/confirm?orderId=${orderId}`;
    });
  }

  /*
   * Etapa 25.25 (11.11.2026): intrarea ferestrei in CSS (fond si panou, ca inainte), nu cu framer-motion (~54 KB pe pagina
   * de produs). Iesirea e pe loc; cu miscare redusa nu se misca nimic.
   */
  return (
    <>
      {open && (
        <>
          <div
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
          />
          <div
            ref={panouRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titluId}
            tabIndex={-1}
            onKeyDown={laTabInPanou}
            className="fixed inset-x-0 bottom-0 md:inset-auto md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 z-50 w-full md:max-w-md max-h-[94vh] overflow-y-auto bg-surface motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-[60px] motion-safe:duration-300"
            style={{ borderRadius: "21px 21px 0 0", boxShadow: "rgba(0,0,0,0.5) 0px 4px 24px", border: `3px solid ${color}` }}
          >
            {/* Mobile handle */}
            <div className="md:hidden flex justify-center pt-3">
              <div className="w-10 h-1 rounded-full bg-border" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-border">
              <div className="flex-1 text-center">
                <h2 id={titluId} className="text-lg font-bold text-foreground tracking-tight">Finalizeaza comanda</h2>
              </div>
              <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-muted transition-colors shrink-0">
                <X size={17} className="text-muted-foreground" />
              </button>
            </div>

            {/* Pasul de intrare, cand magazinul cere cont. ⚠ INAINTEA `<form>`-ului, nu in
                el: are formularele lui (vezi `IntrareLaComanda`). */}
            <IntrareLaComanda cont={contLaComanda} color={color} />
            <form onSubmit={handleSubmit} className="px-5 pt-4 pb-6 space-y-4">

              {/* Quantity tiers OR simple product summary */}
              {hasTiers ? (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Alege cantitatea</p>
                  {tiers!.map((tier, i) => {
                    const selected = treapta.index === i;
                    const unitPrice = tier.price / tier.qty;
                    const baseTotal = product.price * tier.qty;
                    const savings = baseTotal - tier.price;
                    return (
                      <button key={i} type="button" onClick={() => setQuantity(tiers![i].qty)}
                        className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border-2 transition-all text-left"
                        style={{ borderColor: selected ? color : "var(--color-border)", background: selected ? `${color}12` : "var(--color-surface)" }}
                      >
                        {product.images[0] && (
                          <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-border flex-shrink-0 bg-muted/40">
                            <Image src={product.images[0]} alt="" fill sizes="48px" className="object-contain p-1" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-sm text-foreground">
                            {tier.qty} {tier.qty === 1 ? "bucata" : "bucati"}
                          </p>
                          {tier.badge ? (
                            <span className="inline-block mt-0.5 text-[var(--st-primary-contrast,#fff)] text-[10px] font-bold px-2 py-0.5 rounded"
                              style={{ backgroundColor: color }}>
                              {tier.badge}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">{formatPrice(unitPrice)} / buc</span>
                          )}
                          {savings > 0 && (
                            <p className="text-[10px] font-semibold mt-0.5" style={{ color }}>Economisesti {formatPrice(savings)}</p>
                          )}
                        </div>
                        <div className="text-right flex-shrink-0 mr-1">
                          <p className="font-bold text-base text-foreground">{formatPrice(tier.price)}</p>
                          {savings > 0 && (
                            <p className="text-xs text-muted-foreground line-through">{formatPrice(baseTotal)}</p>
                          )}
                        </div>
                        <div className="w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-all"
                          style={selected
                            ? { borderColor: color, backgroundColor: color }
                            : { borderColor: "var(--color-border)", backgroundColor: "var(--color-surface)" }}>
                          {selected && <Check size={10} className="text-[var(--st-primary-contrast,#fff)]" strokeWidth={3} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-3 p-3 rounded-xl border border-border bg-muted/40">
                  {product.images[0] && (
                    <div className="relative w-14 h-14 rounded-lg overflow-hidden border border-border shrink-0 bg-muted/40 flex-shrink-0">
                      <Image src={product.images[0]} alt={product.name} fill sizes="56px" className="object-contain p-1" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm text-foreground truncate">{product.name}</p>
                    <p className="text-sm font-bold mt-0.5" style={{ color }}>{formatPrice(product.price)}</p>
                  </div>
                  {/* In fluxul FBT cantitatea e fixa la 1 buc (setul afisat pe card); steperul apare doar in comanda simpla. */}
                  {fbtOffer ? (
                    /*
                      ⚠⚠ SE SPUNE CA S-A PIERDUT CANTITATEA DE PE PAGINA, nu se tace.
                      In fluxul „cumpara impreuna" ancora intra cu O bucata,
                      dinadins (vezi `setQuantity(fbtOffer ? 1 : cerute)`) — dar
                      pana azi butonul setului statea cu vreo 1200px mai jos decat
                      selectorul de cantitate, deci nimeni nu tinea minte ce pusese
                      acolo. De cand setul poate sta CHIAR LANGA el, tacerea devine
                      o minciuna vizibila.
                    */
                    <span className="shrink-0 text-right">
                      <span className="block text-xs font-semibold text-muted-foreground">1 buc</span>
                      {Math.max(1, Math.floor(Number(initialQuantity) || 1)) > 1 && (
                        <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">
                          setul merge cu o bucată
                        </span>
                      )}
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => setQuantity(q => Math.max(1, q - 1))}
                        className="w-7 h-7 rounded-lg border border-border flex items-center justify-center hover:bg-muted transition-colors">
                        <Minus size={12} />
                      </button>
                      <span className="w-5 text-center text-sm font-bold tabular-nums">{quantity}</span>
                      <button type="button" onClick={() => setQuantity(q => q + 1)}
                        className="w-7 h-7 rounded-lg border border-border flex items-center justify-center hover:bg-muted transition-colors">
                        <Plus size={12} />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {cart.length > 0 && (
                <div className="space-y-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Package size={12} /> Din cosul tau
                  </p>
                  {cart.map((ci, idx) => {
                    const key = cartLineKey(ci);
                    const economieSet = economiaFbtPeLinie(idx);
                    /* ⚠ Din cos, nu din linie: linia poate sa nu-si fi salvat poza. Vezi `lineImage`. */
                    const pozaLinie = cosMagazin?.lineImage(ci) ?? ci.imageUrl;
                    return (
                    <div key={key} className="flex items-center gap-2.5 p-3 rounded-xl border border-dashed border-border bg-muted/40">
                      <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-border shrink-0 bg-surface flex-shrink-0">
                        {pozaLinie ? (
                          <Image src={pozaLinie} alt={ci.name} fill sizes="48px" className="object-contain p-1" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center"><Package size={16} className="text-muted-foreground/40" /></div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm text-foreground truncate">{ci.name}</p>
                        {ci.variantTitle && <p className="text-xs text-muted-foreground truncate">{ci.variantTitle}</p>}
                        <p className="text-sm font-bold mt-0.5" style={{ color }}>{formatPrice(totalLinieCos(ci))}</p>
                        {ci.quantity > 1 && (
                          <p className="text-[11px] text-muted-foreground">{formatPrice(pretBucataCos(ci))} bucata</p>
                        )}
                        {/* Setul se da pe O bucata din linie, nu pe toata linia
                            (`aplicaBumpPeOBucata`). Spus pe fata, ca sa nu mai
                            existe cazul in care clientul avea 3 bucati, accepta
                            setul si pleca cu 1 fara ca ecranul sa zica nimic. */}
                        {economieSet > 0 ? (
                          <p className="text-[11px] font-semibold" style={{ color }}>
                            1 buc la pret de set: -{formatPrice(economieSet)}
                          </p>
                        ) : fbtOffer && esteCompanionFbt(ci) && (
                          /*
                           * Setul nu mai are ce sa reduca pe linia asta.
                           *
                           * `aplicaBumpPeOBucata` nu coboara niciodata pretul: cand
                           * linia din cos are deja o treapta de cantitate mai buna
                           * decat pretul de set, economia iese 0 — serverul face
                           * exact la fel, deci nu e nicio divergenta de bani. Dar
                           * clientul a apasat un buton pe care scria „Economisesti
                           * X" si trebuie sa afle de ce nu vede nimic, altfel setul
                           * pare pierdut.
                           */
                          <p className="text-[11px] text-muted-foreground">
                            Pretul pe care il ai deja pentru cantitatea asta e mai bun decat cel de set.
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" aria-label="Scade cantitatea" onClick={() => setCartQty(key, ci.quantity - 1)}
                          className="w-6 h-6 rounded-md border border-border flex items-center justify-center hover:bg-muted transition-colors">
                          <Minus size={11} />
                        </button>
                        <span className="w-5 text-center text-sm font-bold tabular-nums">{ci.quantity}</span>
                        <button type="button" aria-label="Creste cantitatea" onClick={() => setCartQty(key, ci.quantity + 1)}
                          className="w-6 h-6 rounded-md border border-border flex items-center justify-center hover:bg-muted transition-colors">
                          <Plus size={11} />
                        </button>
                      </div>
                      <button type="button" aria-label="Elimina produsul" onClick={() => removeCartLine(key)}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-red-500 transition-colors shrink-0">
                        <X size={14} />
                      </button>
                    </div>
                    );
                  })}
                </div>
              )}

              {/*
                ⚠ REZUMAT, nu al doilea formular.

                Campurile s-au completat pe pagina de produs, unde clientul vede si cum ii creste
                pretul. Cerute din nou aici, ar fi fost acelasi formular de doua ori — iar cele
                doua copii ar fi putut spune lucruri diferite.
              */}
              {hasCustomization && personalizare && (
                <div className="space-y-1.5 border border-border rounded-xl p-3.5 bg-muted/30">
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                    <Palette size={13} />
                    Personalizarea ta
                  </p>
                  {(personalizare.definitie?.fields ?? []).map((camp) => {
                    const v = personalizare.valori[camp.id];
                    const scris = Array.isArray(v)
                      ? `${v.length} ${v.length === 1 ? "fisier" : "fisiere"}`
                      : camp.type === "comutator"
                        ? (v === true ? "Da" : "Nu")
                        : camp.type === "butoane"
                          ? ((camp.optiuni ?? []).find((o) => o.id === v)?.eticheta ?? "")
                          : camp.type === "dimensiuni" && v && typeof v === "object"
                            ? `${(v as Record<string, unknown>).latime} x ${(v as Record<string, unknown>).inaltime} ${camp.unitate ?? "cm"}`
                            : String(v ?? "");
                    if (!scris) return null;
                    return (
                      <div key={camp.id} className="flex justify-between gap-3 text-sm">
                        <span className="text-muted-foreground shrink-0">{camp.label}</span>
                        <span className="text-foreground font-medium text-right break-words">{scris}</span>
                      </div>
                    );
                  })}
                  {personalizare.detalii.defalcare.map((d, i) => (
                    <div key={i} className="flex justify-between gap-3 text-xs text-muted-foreground pt-0.5">
                      <span>{d.detaliu ?? d.eticheta}</span>
                      <span className="tabular-nums">{formatPrice(d.suma)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/*
                Alegerea „persoana fizica / juridica" sta PRIMA, inaintea
                numelui. A stat o vreme dupa adresa, dar asa omul completa tot
                formularul si abia la sfarsit afla ca putea comanda pe firma.
                Intrebarea „cine esti" vine inaintea datelor, nu dupa ele.
              */}
              {companyEnabled && (
                <CompanyFields motor={companyBilling} color={color} errors={errors} fieldCls={inputCls} Wrap={IconInput} />
              )}

              {/* Customer fields */}
              <div>
                <label className="block text-sm font-semibold text-foreground mb-1">
                  Nume complet <span className="text-red-500">*</span>
                </label>
                <IconInput icon={User} error={!!errors.name}>
                  <input name="name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="Prenume Nume" className={inputCls} />
                </IconInput>
                {errors.name && <p className="text-xs text-red-500 mt-0.5">{errors.name}</p>}
              </div>

              <div>
                <label className="block text-sm font-semibold text-foreground mb-1">
                  Numar de telefon <span className="text-red-500">*</span>
                </label>
                <IconInput icon={Phone} error={!!errors.phone}>
                  <input name="phone" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    placeholder="07XXXXXXXX" type="tel" className={inputCls} />
                </IconInput>
                {errors.phone && <p className="text-xs text-red-500 mt-0.5">{errors.phone}</p>}
              </div>

              {(emailField.enabled || isIntl) && (
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    Email {(emailField.required || isIntl) ? <span className="text-red-500">*</span> : <span className="text-muted-foreground font-normal">(optional)</span>}
                  </label>
                  <IconInput icon={Mail} error={!!errors.email}>
                    <input name="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                      placeholder="adresa@email.com" type="email" className={inputCls} />
                  </IconInput>
                  {errors.email && <p className="text-xs text-red-500 mt-0.5">{errors.email}</p>}
                  {newsletterOffer && (
                    <label className="flex items-start gap-2 mt-2 cursor-pointer select-none">
                      <input type="checkbox" checked={newsletterOptIn} onChange={e => setNewsletterOptIn(e.target.checked)}
                        className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ accentColor: color }} />
                      <span className="text-xs text-muted-foreground">Vreau sa primesc oferte si noutati pe email.</span>
                    </label>
                  )}
                </div>
              )}

              {intlEnabled && (
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    Tara <span className="text-red-500">*</span>
                  </label>
                  <IconInput icon={MapPin}>
                    <select value={form.country} onChange={e => setForm(f => ({ ...f, country: e.target.value }))}
                      className={`${inputCls} bg-surface`}>
                      <option value="RO">Romania</option>
                      {EU_COUNTRIES.map(c => <option key={c.iso2} value={c.iso2}>{c.name}</option>)}
                    </select>
                  </IconInput>
                </div>
              )}

              {isIntl ? (
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    Cod postal <span className="text-red-500">*</span>
                  </label>
                  <IconInput icon={MapPin} error={!!errors.postCode}>
                    <input name="postCode" value={form.postCode} onChange={e => setForm(f => ({ ...f, postCode: e.target.value }))}
                      placeholder="Cod postal" className={inputCls} />
                  </IconInput>
                  {errors.postCode && <p className="text-xs text-red-500 mt-0.5">{errors.postCode}</p>}
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    Judet <span className="text-red-500">*</span>
                  </label>
                  <IconInput icon={MapPin} error={!!errors.county}>
                    <select name="county" value={form.county} onChange={e => schimbaJudetul(e.target.value)}
                      className={`${inputCls} bg-surface`}>
                      <option value="">Selecteaza judetul</option>
                      {JUDETE.map(j => <option key={j} value={j}>{j}</option>)}
                    </select>
                  </IconInput>
                  {errors.county && <p className="text-xs text-red-500 mt-0.5">{errors.county}</p>}
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-foreground mb-1">
                  {inBucuresti ? "Sector" : "Oras"} <span className="text-red-500">*</span>
                </label>
                <IconInput icon={MapPin} error={!!errors.city}>
                  {/* ⚠ In Bucuresti se ALEGE sectorul — vezi nota lunga din
                      `CheckoutForm.tsx`. Sameday nu stie orasul „Bucuresti". */}
                  {inBucuresti ? (
                    <select name="city" value={sectorAles} onChange={e => setForm(f => ({ ...f, city: e.target.value }))}
                      className={`${inputCls} bg-surface`}>
                      <option value="">Alege sectorul</option>
                      {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={`Sector ${n}`}>{`Sector ${n}`}</option>)}
                    </select>
                  ) : (
                    <input name="city" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))}
                      placeholder="Oras / Localitate" className={inputCls} />
                  )}
                </IconInput>
                {errors.city && <p className="text-xs text-red-500 mt-0.5">{errors.city}</p>}
              </div>

              <div>
                <label className="block text-sm font-semibold text-foreground mb-1">
                  Adresa <span className="text-red-500">*</span>
                </label>
                <IconInput icon={Home} error={!!errors.address}>
                  <input name="address" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                    placeholder="Strada, nr., bloc, ap." className={inputCls} />
                </IconInput>
                {errors.address && <p className="text-xs text-red-500 mt-0.5">{errors.address}</p>}
              </div>

              {/* Codul postal in Romania, cand magazinul il cere (vezi `CheckoutForm.tsx`). */}
              {!isIntl && campCodPostal.enabled && (
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    Cod postal {campCodPostal.required && <span className="text-red-500">*</span>}
                  </label>
                  <IconInput icon={MapPin} error={!!errors.postCode}>
                    <input name="postCode" value={form.postCode} onChange={e => setForm(f => ({ ...f, postCode: e.target.value }))}
                      inputMode="numeric" maxLength={7} autoComplete="postal-code" placeholder="6 cifre" className={inputCls} />
                  </IconInput>
                  {errors.postCode && <p className="text-xs text-red-500 mt-0.5">{errors.postCode}</p>}
                </div>
              )}

              {/* Courier selection */}
              {hasCouriers && (
                <CourierSelector
                  businessId={business.id}
                  county={form.county}
                  city={form.city}
                  color={color}
                  country={isIntl ? form.country : undefined}
                  postCode={isIntl ? form.postCode : undefined}
                  /* ⚠ Marfa SI extraoptiunile: serverul le confrunta pe amandoua. Vezi `rambursulDeCotat`. */
                  cod={paymentMethod === "cash_on_delivery" ? rambursulDeCotat(subtotal, extrasTotal) : 0}
                  cart={[
                    /*
                     * ⚠ Linia principala isi duce si personalizarea, fiindca de ea atarna cat
                     * valoreaza marfa: 910 lei de fototapet, nu 89 de catalog. Serverul o
                     * repretuieste din definitia lui (`subtotalMaximDinCatalog`); de aici pleaca
                     * doar ce a ales clientul.
                     *
                     * ⚠ Recotarea se declanseaza prin `subtotal`, care e deja in cheia memoului
                     * din `CourierSelector`. O personalizare care schimba plafonul schimba prin
                     * definitie si subtotalul, deci nu mai trebuie o a doua amprenta — iar una pe
                     * valorile brute ar fi recotat degeaba la fiecare poza incarcata.
                     */
                    { productId: product.id, quantity, personalizare: customizationPayload },
                    /*
                     * ⚠ SI AICI PERSONALIZAREA, din acelasi motiv ca pe linia comenzii: fara ea,
                     * plafonul de transport si valoarea declarata se socoteau pe pretul de CATALOG
                     * al liniei purtate — 89 de lei in loc de 910. Coletul ar fi plecat asigurat pe
                     * o suma mai mica, iar „livrare gratuita peste 200 lei" nu s-ar fi aprins.
                     */
                    ...cart.map((i) => ({ productId: i.productId, quantity: i.quantity, personalizare: i.customization })),
                    // Aceleasi linii ca in `allAdditional`: companionul din cos e
                    // numarat o data, cu toate bucatile lui. Pana acum coletul se
                    // cota pe 1 bucata acolo unde clientul comanda 3.
                    ...fbt.companioniNoi.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
                    ...liniiOferte.map((l) => ({ productId: l.product.id, quantity: l.bucati })),
                  ]}
                  subtotal={Math.max(0, discountedSubtotal)}
                  onSelect={setCourierSelection}
                />
              )}
              {errors.courier && <p data-eroare="courier" className="text-xs text-red-500 mt-0.5">{errors.courier}</p>}

              {/* Custom fields */}
              {customFields.map(field => (
                <div key={field.id}>
                  <label className="block text-sm font-semibold text-foreground mb-1">
                    {field.label || "Camp"} {field.required && <span className="text-red-500">*</span>}
                  </label>
                  {field.type === "text" && (
                    <IconInput icon={Package} error={!!errors[field.id]}>
                      <input name={field.id} value={customValues[field.id] ?? ""} placeholder={field.placeholder ?? ""}
                        onChange={e => setCustomValues(v => ({ ...v, [field.id]: e.target.value }))}
                        className={inputCls} />
                    </IconInput>
                  )}
                  {field.type === "textarea" && (
                    <textarea name={field.id} value={customValues[field.id] ?? ""} rows={3}
                      placeholder={field.placeholder ?? ""}
                      onChange={e => setCustomValues(v => ({ ...v, [field.id]: e.target.value }))}
                      className="w-full px-3 py-2.5 text-sm text-foreground bg-surface border border-border rounded-lg focus:outline-none focus:border-foreground/40 resize-none" />
                  )}
                  {field.type === "select" && (
                    <IconInput icon={Package} error={!!errors[field.id]}>
                      <select name={field.id} aria-label={field.label} value={customValues[field.id] ?? ""}
                        onChange={e => setCustomValues(v => ({ ...v, [field.id]: e.target.value }))}
                        className={`${inputCls} bg-surface`}>
                        <option value="">Selecteaza...</option>
                        {(field.options ?? "").split(",").map(opt => opt.trim()).filter(Boolean).map(opt => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </IconInput>
                  )}
                  {field.type === "checkbox" && (
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input name={field.id} type="checkbox" checked={customValues[field.id] === "da"}
                        onChange={e => setCustomValues(v => ({ ...v, [field.id]: e.target.checked ? "da" : "nu" }))}
                        className="w-4 h-4 rounded" style={{ accentColor: color }} />
                      <span className="text-sm text-foreground">{field.placeholder || field.label}</span>
                    </label>
                  )}
                  {errors[field.id] && <p className="text-xs text-red-500 mt-0.5">{errors[field.id]}</p>}
                </div>
              ))}

              {/* Order bumps — a real discounted product added with one tap */}
              <OferteDinFormular businessId={business.id} oferte={ofertePeEcran} color={color}
                acceptedIds={acceptedBumps} onToggle={toggleBump} onAlege={alegeCadoul} />

              {/* Extras */}
              {extras.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-foreground">Optiuni suplimentare</p>
                  {extras.map(extra => {
                    const checked = !!selectedExtras[extra.id];
                    return (
                      <button key={extra.id} type="button"
                        onClick={() => setSelectedExtras(s => ({ ...s, [extra.id]: !s[extra.id] }))}
                        className="w-full text-left rounded-xl border-2 border-dashed p-3.5 transition-all"
                        style={checked
                          ? { borderColor: color, backgroundColor: `${color}08` }
                          : { borderColor: "var(--color-border)", backgroundColor: "transparent" }}>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-5 h-5 rounded flex items-center justify-center border-2 flex-shrink-0 transition-colors"
                              style={checked ? { borderColor: color, backgroundColor: color } : { borderColor: "var(--color-border)" }}>
                              {checked && (
                                <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none">
                                  <path d="M2 6l3 3 5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-foreground leading-tight">{extra.label}</p>
                              {extra.description && (
                                <p className="text-xs text-muted-foreground mt-0.5">{extra.description}</p>
                              )}
                            </div>
                          </div>
                          <span className="text-sm font-bold flex-shrink-0" style={{ color }}>+{formatPrice(extra.price)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Discount code — collapsed behind a link until needed */}
              {!hiddenFields.includes("discount") && (appliedDiscount || showDiscountField ? <div>
                <label className="block text-sm font-semibold text-foreground mb-1">
                  Cod discount
                </label>
                {appliedDiscount ? (
                  /* Applied discount banner */
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border-2" style={{ borderColor: `${color}55`, backgroundColor: `${color}12` }}>
                    {appliedDiscount.type === "free_shipping"
                      ? <Truck size={15} className="flex-shrink-0" style={{ color }} />
                      : <BadgePercent size={15} className="flex-shrink-0" style={{ color }} />}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold font-mono" style={{ color }}>{appliedDiscount.code}</p>
                      <p className="text-xs text-muted-foreground">
                        {/* ⚠⚠ CE S-A APLICAT, nu ce scrie pe cupon — vezi geamanul din CheckoutForm. */}
                        {appliedDiscount.type === "percent" && `${appliedDiscount.value}% reducere`}
                        {appliedDiscount.type === "fixed" && `${formatPrice(appliedDiscount.value)} reducere`}
                        {appliedDiscount.type !== "free_shipping"
                          && appliedDiscount.baza > 0
                          && appliedDiscount.baza < subtotal
                          && ` · socotită pe ${formatPrice(appliedDiscount.baza)} din coș`}
                        {appliedDiscount.type === "free_shipping" && "Transport gratuit aplicat"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveDiscount}
                      className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0"
                    >
                      <X size={14} style={{ color }} />
                    </button>
                  </div>
                ) : (
                  /* Input + Apply button */
                  <div className="flex gap-2">
                    <div className="flex flex-1 overflow-hidden rounded-lg border border-border focus-within:border-foreground/40 transition-colors">
                      <span className="flex items-center justify-center w-10 shrink-0 bg-muted/40">
                        <Tag size={15} className="text-muted-foreground" />
                      </span>
                      <input
                        value={discountInput}
                        onChange={e => { setDiscountInput(e.target.value.toUpperCase()); setDiscountError(""); }}
                        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); handleApplyDiscount(); } }}
                        placeholder="COD DISCOUNT"
                        className="flex-1 px-3 py-2.5 text-sm text-foreground bg-surface placeholder:text-muted-foreground focus:outline-none font-mono tracking-widest"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyDiscount}
                      disabled={isValidating || !discountInput.trim()}
                      className="flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[var(--st-primary-contrast,#fff)] rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:ring-foreground/30"
                      style={{ backgroundColor: color }}
                    >
                      {isValidating
                        ? <Loader2 size={14} className="animate-spin" />
                        : <ChevronRight size={14} />}
                      Aplica
                    </button>
                  </div>
                )}
                {discountError && <p className="text-xs text-red-500 mt-1">{discountError}</p>}
              </div> : (
                <button type="button" onClick={() => setShowDiscountField(true)}
                  className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                  <Tag size={14} /> Ai un cod de reducere?
                </button>
              ))}

              {/* Order summary */}
              <div className="rounded-xl p-3 space-y-1.5 text-sm bg-muted/40 border border-border">
                <div className="flex justify-between text-muted-foreground">
                  <span>Produs ({quantity} buc)</span>
                  <span className="font-medium text-foreground">{formatPrice(productSubtotal)}</span>
                </div>
                {/* Cheia pe produs+varianta, nu pe produs: doua marimi ale
                    aceluiasi produs se ciocneau si React randa o singura linie. */}
                {cart.map((ci, idx) => (
                  <div key={cartLineKey(ci)} className="space-y-1.5">
                    <div className="flex justify-between text-muted-foreground">
                      <span className="truncate pr-2">{ci.name}{ci.quantity > 1 ? ` (${ci.quantity} buc)` : ""}</span>
                      <span className="font-medium text-foreground whitespace-nowrap">{formatPrice(Math.round(totalLinieCos(ci) * 100) / 100)}</span>
                    </div>
                    {/* Rand separat, nu un numar mai mic pe randul de sus: asa
                        coloana se aduna in continuare la totalul de pe buton si
                        se vede DE CE a scazut. */}
                    {economiaFbtPeLinie(idx) > 0 && (
                      <div className="flex justify-between" style={{ color }}>
                        <span className="truncate pr-2">Set: 1 buc {ci.name}</span>
                        <span className="font-semibold whitespace-nowrap">-{formatPrice(economiaFbtPeLinie(idx))}</span>
                      </div>
                    )}
                  </div>
                ))}
                {liniiOferte.map((l) => (
                  <div key={l.offerId} className="flex justify-between" style={{ color }}>
                    <span className="truncate pr-2">
                      + {l.bucati > 1 ? `${l.bucati} buc ` : ""}{l.product.name}
                    </span>
                    <span className="font-medium whitespace-nowrap">
                      {l.pret <= 0 ? "Gratuit" : formatPrice(Math.round(l.pret * l.bucati * 100) / 100)}
                    </span>
                  </div>
                ))}
                {/* Doar companionii care intra ca linie noua. Cei aflati deja in
                    cos si-au aratat randul lor mai sus, cu reducerea de set sub el. */}
                {fbt.companioniNoi.map((i) => (
                  <div key={i.product_id} className="flex justify-between" style={{ color }}>
                    <span className="truncate pr-2">+ {i.name}</span>
                    <span className="font-medium whitespace-nowrap">{formatPrice(Math.round(i.price * i.quantity * 100) / 100)}</span>
                  </div>
                ))}
                {extrasTotal > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Optiuni extra</span>
                    <span className="font-medium text-foreground">+{formatPrice(extrasTotal)}</span>
                  </div>
                )}
                {/* Un cupon de transport gratuit nu scade nimic din marfa, deci
                    valoarea randului e cuvantul, nu o cifra. Pana pe 2026-08-04
                    aici se scria „-{transportul implicit}" pe un rand separat,
                    desi `shipping` era deja 0 si totalul aduna +0: la un curier
                    cotat 24,99 si tarif implicit 20 coloana dadea 80, butonul
                    spunea 100, iar economia adevarata era 24,99 — trei numere
                    diferite. Aceeasi forma ca in `CheckoutSummary`, ca sertarul
                    si formularul sa nu mai spuna lucruri diferite despre acelasi
                    cupon. 4 cupoane `free_shipping` active in productie. */}
                {appliedDiscount && (discountAmount > 0 || isFreeShipping) && (
                  <div className="flex justify-between" style={{ color }}>
                    <span>Discount ({appliedDiscount.code})</span>
                    <span className="font-semibold">
                      {isFreeShipping && discountAmount === 0 ? "Transport gratuit" : `-${formatPrice(discountAmount)}`}
                    </span>
                  </div>
                )}
                {cardDiscountAmount > 0 && (
                  <div className="flex justify-between" style={{ color }}>
                    <span>Reducere plata cu cardul</span>
                    <span className="font-semibold">-{formatPrice(cardDiscountAmount)}</span>
                  </div>
                )}
                {codDiscountAmount > 0 && (
                  <div className="flex justify-between" style={{ color }}>
                    <span>Reducere plata ramburs</span>
                    <span className="font-semibold">-{formatPrice(codDiscountAmount)}</span>
                  </div>
                )}
                {/* Taxa se aduna, deci fara culoarea magazinului: aia e pentru
                    sumele in favoarea clientului. */}
                {codFeeAmount > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Taxa plata ramburs</span>
                    <span className="font-semibold">{formatPrice(codFeeAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted-foreground">
                  <span>Transport</span>
                  <span className={shipping === 0 && !liniiNevalidate ? "font-medium" : "font-medium text-foreground"} style={shipping === 0 && !liniiNevalidate ? { color } : undefined}>
                    {liniiNevalidate > 0 ? "..." : shipping === 0 ? "Gratuit" : formatPrice(shipping)}
                  </span>
                </div>
                {vatConfig.vat_enabled && vatConfig.show_vat_breakdown && vatAmount > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>TVA ({vatConfig.vat_rate}%){vatConfig.prices_include_vat ? " inclus" : ""}</span>
                    <span className="font-medium text-foreground">
                      {liniiNevalidate > 0 ? "..." : formatPrice(vatAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-base border-t border-border pt-2">
                  <span>Total</span>
                  <span style={{ color }}>{liniiNevalidate > 0 ? "..." : formatPrice(total)}</span>
                </div>
              </div>

              {/* Metoda de plata: aceeasi componenta ca pe pagina de finalizare. */}
              {availablePaymentMethods.length > 1 && (
                <AlegereMetodaPlata metode={availablePaymentMethods} aleasa={paymentMethod} onAlege={setPaymentMethod} color={color} />
              )}
              {motivTbi && <p className="text-xs text-muted-foreground">{motivTbi}</p>}

              {errors._ && <p className="text-sm text-red-500 text-center">{errors._}</p>}

              {/*
                ⚠ Pragul minim tace cat timp o linie purtata din cos are pretul nesigur: „mai adauga
                X lei" se socoteste din acelasi `subtotal` in care linia intra cu pretul ei de baza,
                deci ar cere o suma care nu e adevarata.
              */}
              {!liniiNevalidate && belowMinOrder && (
                <p className="text-sm text-center text-muted-foreground">
                  Comanda minima este <strong className="text-foreground">{formatPrice(minOrderAmount!)}</strong>. Mai adauga <strong className="text-foreground">{formatPrice(minOrderAmount! - subtotal)}</strong> pentru a comanda.
                </p>
              )}

              {/*
                ⚠ SI CAT TIMP UN PRET PURTAT DIN COS NU S-A VALIDAT. Totalul de deasupra il include
                cu pretul lui de baza, deci ar fi plauzibil si gresit.
              */}
              {liniiNevalidate > 0 && (
                <p role="status" className="text-sm text-center text-muted-foreground">
                  {cosMagazin?.pricingStare === "eroare"
                    ? <>Nu am putut verifica preturile produselor din cos. <button type="button" onClick={cosMagazin.reincearcaPreturile} className="underline font-medium text-foreground">Incearca din nou</button></>
                    : cosMagazin && cart.some((i) => cosMagazin.lineNeedsReview(i))
                      ? <>Un produs din cos are optiuni care nu mai sunt disponibile. Deschide cosul si alege din nou.</>
                      : <>Se verifica preturile produselor din cos...</>}
                </p>
              )}

              {/* Submit */}
              <button type="submit" disabled={isPending || belowMinOrder || liniiNevalidate > 0}
                className="w-full flex items-center justify-center gap-3 py-4 font-bold text-base text-[var(--st-primary-contrast,#fff)] rounded-xl transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:ring-foreground/30"
                style={{ backgroundColor: color, boxShadow: `0px 2px 12px ${color}55` }}>
                {/*
                  ⚠ SI ETICHETA POARTA TOTALUL. Stins cum e, butonul tot scria „Plata la livrare -
                  129 lei" pentru un cos care valoreaza 950: ultimul numar pe care il vede omul
                  inainte de plata n-are voie sa fie unul incomplet.
                */}
                {isPending
                  ? <><Loader2 size={18} className="animate-spin" />Se proceseaza...</>
                  : liniiNevalidate > 0
                    ? <>Se verifica preturile...</>
                  : belowMinOrder
                    ? <>Comanda minima {formatPrice(minOrderAmount!)}</>
                    : paymentMethod === "cash_on_delivery"
                      ? <><Banknote size={20} />Plata la livrare - {formatPrice(total)}</>
                      : <>{paymentMethod === "tbi" ? <CalendarClock size={20} /> : <CreditCard size={20} />}{paymentMethods.find((m) => m.type === paymentMethod)?.label ?? "Plateste"} - {formatPrice(total)}</>
                }
              </button>

              <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                <Lock size={12} className="shrink-0" />
                {paymentMethod === "cash_on_delivery"
                  ? "Platesti cash curierului la primire - fara card necesar"
                  : paymentMethod === "tbi"
                    ? "Completezi cererea de finantare pe site-ul tbi bank. Comanda se confirma dupa aprobare."
                    : "Plata securizata - vei fi redirectionat catre procesatorul de plati"}
              </p>
              {/* Notificarea armonizata privind garantia legala, inainte de plasarea comenzii (OUG 18/2026). */}
              <ButonGarantieLegala cuIconita className="mx-auto flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" />
            </form>
          </div>
        </>
      )}
    </>
  );
}
