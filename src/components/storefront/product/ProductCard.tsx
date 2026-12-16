"use client";

import { useState } from "react";
import Image from "next/image";
import { Check, Layers, Package, Settings2, ShoppingCart } from "lucide-react";
import { formatPrice, formatPriceRange } from "@/lib/utils/format";
import { parseVariants } from "@/lib/storefront/variants";
import { cerePersonalizarea } from "@/lib/customization/definitie";
import { gtagEvent } from "@/lib/marketing";
import type { StorefrontProduct } from "@/lib/storefront/product.types";
import { usePermalinkuri } from "@/components/storefront/PermalinkuriMagazin";
import { hrefProdus } from "@/lib/storefront/permalinkuri";

/**
 * Cardul de produs al magazinului, varianta classic.
 *
 * Extras din `MiniStoreRenderer` fara schimbari de comportament. Este cardul
 * folosit de toate cele trei randuri ale paginii (Recomandate, randurile custom
 * si grila principala). Paginile custom au inca propriul card,
 * `components/pages/blocks/PageProductCard.tsx`; cele doua se unifica in faza
 * de unificare a header-ului si footer-ului.
 */
export interface ProductCardProps {
  product: StorefrontProduct;
  color: string;
  basePath: string;
  onAddToCart: () => void;
  isAdded: boolean;
  newBadgeDays: number;
  outOfStock?: boolean;
  showCategoryBadge?: boolean;
  /**
   * Cardul e in primul ecran, deci imaginea lui se incarca nerabdator.
   *
   * NU inseamna „preincarca". Pana in Next 16 asta se scria `priority`, care
   * insereaza un `<link rel=preload>` in `<head>`; documentatia lui il si
   * depreciaza acum in favoarea lui `preload`, tocmai ca sa se vada ce face.
   * Pentru carduri e gresit din doua motive scrise chiar acolo: preincarcarea e
   * pentru UN element LCP, nu pentru patru candidati care depind de latimea
   * ecranului (pe telefon se vad doua din patru), iar in `<head>` acele cereri
   * pleaca inaintea bannerului si ii iau banda.
   *
   * Ce ramane e `loading="eager"` plus `fetchPriority="high"` — exact ce
   * recomanda documentatia in locul preincarcarii: browserul le cere de indata
   * ce parseaza eticheta, adica oricum devreme pentru primul rand, dar dupa ce
   * a vazut bannerul.
   */
  priority?: boolean;
  priceLowestOnly?: boolean;
}

/**
 * Ultima treapta e in pixeli, nu in vw: grila si caruselul stau intr-un
 * container `max-w-6xl`, deci cardul nu trece de circa 268 px oricat de lat ar
 * fi ecranul. Cu `25vw`, un monitor de 2560 px cerea candidatul de 640w pentru
 * fiecare dintre cele 20 de carduri ale paginii.
 */
const SIZES_IMAGINE = "(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 280px";

/**
 * Ce socoteste cardul despre produs: adresa, imaginea, insignele, pretul si eticheta butonului. Comun variantelor de
 * card (clasica si cea a temei Jupiter, etapa 16.3), ca doua carduri sa nu ajunga sa spuna lucruri diferite despre
 * acelasi produs.
 */
export function useDateCardProdus({
  product,
  basePath,
  newBadgeDays,
  outOfStock,
  priceLowestOnly = false,
}: Pick<ProductCardProps, "product" | "basePath" | "newBadgeDays" | "outOfStock" | "priceLowestOnly">) {
  const { produs: prefixProdus } = usePermalinkuri();
  const images = Array.isArray(product.images) ? product.images : [];
  const imageUrl = images[0] ? String(images[0]) : null;
  // Momentul se fixeaza la montare, printr-un initializator lene: `Date.now()`
  // apelat direct in randare e impur si poate da rezultate diferite intre
  // randari ale aceluiasi card.
  const [reper] = useState(() => Date.now());
  const isNew = newBadgeDays > 0 && reper - new Date(product.created_at).getTime() < newBadgeDays * 86400000;
  // Produs variabil cu preturi diferite -> afiseaza interval („De la X ... Y") sau doar minimul.
  // Calculat pe SERVER: payload-ul slim arunca combinatiile, deci o derivare
  // locala ar raspunde „niciun pret de vanzare" pentru fiecare produs variabil.
  const priceRange = product.price_range;
  const showPriceRange = priceRange.hasRange && !priceLowestOnly;
  // Reducerea se raporteaza la pretul AFISAT, nu la cel de baza: pe un produs
  // variabil cu baza 175 si toate marimile 203, cardul scria „203 lei" taiat cu
  // „200 lei" si o insigna de -12% care nu exista.
  const hasDiscount = !priceRange.hasRange && product.compare_at_price && Number(product.compare_at_price) > priceRange.min;
  const discountPct = hasDiscount
    ? Math.round((1 - priceRange.min / Number(product.compare_at_price)) * 100)
    : 0;
  // `faraOferta` NU intra aici: randatorul trimite mereu `outOfStock`, deci ramura
  // n-ar rula niciodata, iar mutata in `isProductOutOfStock` ar stinge cele 12
  // produse demonstrative din catalogul de design-uri (au `variants.enabled` fara
  // nicio combinatie). Steagul e citit acolo unde chiar conteaza: datele
  // structurate.
  // Rezerva era a SAPTEA formulare a intrebarii, si nu stia de pachete. Acum
  // cade pe steagul venit de la server, care le stie.
  const isOutOfStock = outOfStock ?? product.fara_stoc;
  // Produs variabil: cardul deschide selectorul de optiuni in loc sa adauge direct.
  const isVariable = parseVariants(product.page_sections) !== null;
  /*
   * ⚠ Produs PERSONALIZABIL: apasarea duce la pagina produsului (vezi `MiniStoreRenderer`),
   * deci butonul n-are voie sa promita cosul. Steagul vine din payload-ul slim, care pe
   * suprafetele de catalog e tot ce are cardul.
   */
  const cerePersonalizare = cerePersonalizarea(product.page_sections);
  /*
   * ⚠ „De la X" cand pretul e o PODEA, nu pretul.
   *
   * Un fototapet cu `includePretulProdusului` stins nu se vinde niciodata la pretul de catalog:
   * cel mai ieftin posibil e 0,7 m² x 69 = 48,30 lei, iar cel scump trece de 900. Scris fara „de
   * la", numarul e corect ca cifra si mincinos ca promisiune.
   */
  const dePornire = priceRange.dePornire === true && !showPriceRange;
  /* „/ m²” cand numarul e pretul unui metru patrat (vezi `pretulEstePeMetruPatrat`). */
  const peM2 = priceRange.peM2 === true && !showPriceRange;

  const fireSelect = () => gtagEvent("select_item", { items: [{ item_id: product.id, item_name: product.name, price: priceRange.min, quantity: 1 }] });
  // Slug-ul poate lipsi (coloana e nullable, iar importurile o lasa goala). Ruta
  // de produs rezolva si UUID-uri, deci pe id-ul produsului linkul ramane valid
  // in loc sa duca la /product/null.
  const productHref = hrefProdus(basePath, product.slug ?? product.id, prefixProdus);

  return { imageUrl, isNew, priceRange, showPriceRange, hasDiscount, discountPct, isOutOfStock, isVariable, cerePersonalizare, dePornire, peM2, fireSelect, productHref };
}

export function ProductCard({
  product,
  color,
  basePath,
  onAddToCart,
  isAdded,
  newBadgeDays,
  outOfStock,
  showCategoryBadge = true,
  priority = false,
  priceLowestOnly = false,
}: ProductCardProps) {
  const { imageUrl, isNew, priceRange, showPriceRange, hasDiscount, discountPct, isOutOfStock, isVariable, cerePersonalizare, dePornire, peM2, fireSelect, productHref } =
    useDateCardProdus({ product, basePath, newBadgeDays, outOfStock, priceLowestOnly });

  return (
    <div className="group bg-surface border border-border rounded-2xl overflow-hidden hover:shadow-xl hover:-translate-y-0.5 transition-all duration-300 flex flex-col">
      <a href={productHref} className="block" onClick={fireSelect}>
        <div className="relative aspect-square bg-muted/40 overflow-hidden">
          {imageUrl ? (
            <Image
              src={imageUrl}
              alt={product.name}
              fill
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              sizes={SIZES_IMAGINE}
              className="object-contain p-2 group-hover:scale-[1.04] transition-transform duration-500 ease-out"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Package className="h-10 w-10 text-muted-foreground/40" />
            </div>
          )}

          {/* Top badges */}
          <div className="absolute top-2.5 left-2.5 flex flex-col gap-1.5">
            {product.is_bundle && (
              <span className="bg-foreground text-background text-[11px] font-bold px-2 py-0.5 rounded-lg shadow-sm inline-flex items-center gap-1">
                <Layers className="h-3 w-3" /> Pachet
              </span>
            )}
            {hasDiscount && (
              <span className="bg-red-600 text-white text-[11px] font-bold px-2 py-0.5 rounded-lg shadow-sm">
                -{discountPct}%
              </span>
            )}
            {product.is_featured && !hasDiscount && (
              <span className="text-[var(--st-primary-contrast,#fff)] text-[11px] font-bold px-2 py-0.5 rounded-lg shadow-sm"
                style={{ backgroundColor: color }}>
                Popular
              </span>
            )}
            {isNew && !hasDiscount && !product.is_featured && (
              <span className="text-[var(--st-primary-contrast,#fff)] text-[11px] font-bold px-2 py-0.5 rounded-lg shadow-sm" style={{ backgroundColor: color }}>
                Nou
              </span>
            )}
          </div>

          {/* Category chip bottom */}
          {showCategoryBadge && product.category && (
            <div className="absolute bottom-2 left-2">
              <span className="bg-black/55 backdrop-blur-sm text-white text-[10px] font-medium px-2.5 py-0.5 rounded-full">
                {product.category}
              </span>
            </div>
          )}

          {isOutOfStock && (
            <div className="absolute inset-0 bg-surface/75 backdrop-blur-[2px] flex items-center justify-center">
              <span className="text-xs font-semibold text-muted-foreground bg-surface border border-border px-3 py-1.5 rounded-full shadow-sm">
                Stoc epuizat
              </span>
            </div>
          )}
        </div>
      </a>

      <div className="p-3 sm:p-4 flex flex-col flex-1">
        <a href={productHref} className="flex-1" onClick={fireSelect}>
          <h3 className="font-semibold text-foreground text-sm leading-snug mb-1.5 line-clamp-2 hover:opacity-70 transition-opacity">
            {product.name}
          </h3>
          <div className="flex items-baseline gap-2 mb-3">
            <span className="font-bold text-lg" style={{ color }}>
              {showPriceRange
                ? formatPriceRange(priceRange.min, priceRange.max)
                : dePornire
                  ? `de la ${formatPrice(priceRange.min)}`
                  : formatPrice(priceRange.min)}
            </span>
            {peM2 && <span className="-ml-1 text-sm font-semibold text-muted-foreground">/ m²</span>}
            {hasDiscount && (
              <span className="text-sm text-muted-foreground line-through">{formatPrice(Number(product.compare_at_price))}</span>
            )}
          </div>
        </a>
        <button
          type="button"
          onClick={onAddToCart}
          disabled={isOutOfStock}
          className="w-full py-2.5 text-sm font-bold text-[var(--st-primary-contrast,#fff)] rounded-xl transition-all active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:ring-foreground/30"
          style={{
            backgroundColor: color,
            boxShadow: isAdded ? `0 0 0 3px ${color}33` : `0 2px 8px ${color}40`,
          }}
        >
        {/*
          ⚠ BUTONUL SPUNE CE FACE, si asta a fost gasit de auditul proprietarului.
          Un produs personalizabil nu e „variabil", deci cadea pe ramura din urma si promitea
          „Adauga in cos" — dar apasarea duce la pagina produsului. Clientul citeste „butonul e
          stricat" sau „am dat gresit click", nu „produsul asta trebuie configurat intai" — mai
          ales ca in cosul aceluiasi magazin `CartRecommendations` arata corect o sageata.

          ⚠ Eticheta se socoteste din ACELASI predicat ca hotararea din handler, dar hotararea
          ramane in handler: doua porti pe acelasi drum pot diverge, si atunci butonul ar minti in
          sens invers.
        */}
          {isAdded ? (
            <>
              <Check className="h-4 w-4" strokeWidth={3} />
              Adaugat!
            </>
          ) : isVariable ? (
            <>
              <ShoppingCart className="h-4 w-4" />
              Alege optiunile
            </>
          ) : cerePersonalizare ? (
            <>
              <Settings2 className="h-4 w-4" />
              Personalizeaza
            </>
          ) : (
            <>
              <ShoppingCart className="h-4 w-4" />
              Adauga in cos
            </>
          )}
        </button>
      </div>
    </div>
  );
}
