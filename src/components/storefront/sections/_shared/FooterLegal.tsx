"use client";

import { CompanyIdentity } from "@/components/ministore/CompanyIdentity";
import { NetopiaBadge } from "@/components/ministore/NetopiaBadge";
import { EdinioCredit } from "@/components/ministore/EdinioCredit";
import { POLICY_LINKS } from "@/lib/storefront/policy-links";
import { citesteInsigneFooter } from "@/lib/storefront/footer-badges";
import { cdnImage } from "@/lib/cdn-image";
import { menuItemHref } from "@/lib/pages/menu";
import { useStoreChrome } from "@/components/storefront/StorefrontProvider";
import { ButonSetariCookie } from "./ButonSetariCookie";
import { ButonGarantieLegala } from "@/components/storefront/GarantieLegala";
import { raportContrast } from "@/lib/storefront/design/css-vars";

/**
 * Blocul legal obligatoriu din footer. NU e optional si nu are setare de ascundere.
 *
 * Contine tot ce legea si procesatorii de plati cer sa fie public:
 *  - datele de identificare ale firmei (CUI, Reg. Com., sedii)
 *  - functia de retragere din contract, ceruta de OUG 18/2026
 *  - cele sase pagini de politici
 *  - insigna ANPC SAL, cu legatura catre platforma SAL (Ordinul ANPC 449/2022, art. 2)
 *  - insigna Netopia, obligatorie cand plata cu cardul e activa
 *
 * Fiecare varianta de footer trebuie sa compuna aceasta componenta. Motivul e
 * simplu: cu zece variante de design, e doar o chestiune de timp pana cand una
 * ar uita o cerinta legala, iar comerciantul ar afla din amenda.
 */
/**
 * Culorile blocului, dupa fundalul footerului care il compune.
 *
 * Sirurile sunt scrise intregi, nu compuse: varianta inchisa da acelasi marcaj
 * ca inainte, cu doua exceptii asumate — titlurile de coloana si randul de
 * copyright, amandoua urcate de la un contrast sub pragul AA. Aceleasi doua
 * valori sunt duplicate in `CompanyIdentity` si `NetopiaBadge`, care compun
 * acelasi rand; se schimba impreuna, altfel footerul arata cu jumatate din
 * titluri stinse.
 */
const TON = {
  inchis: {
    // Alb 30% pe #0A0A0A da 2,6:1, sub pragul AA de 4,5:1 la 10px; 50% da 5,3:1.
    titlu: "text-[10px] font-semibold text-white/50 uppercase tracking-widest mb-3",
    // Etapa 25.16: tinta de cel putin 24 px inaltime (WCAG 2.5.8); pana atunci linkul era cat randul de text, 21 px.
    link: "inline-flex min-h-6 items-center text-[13px] text-white/50 hover:text-white transition-colors",
    linkTare: "inline-flex min-h-6 items-center text-[13px] text-white/70 hover:text-white transition-colors font-medium",
    // Alb 25% pe #0A0A0A da 2,1:1, sub pragul AA de 4,5:1 cerut la 11px; 50% il
    // urca la 5,3:1 si il aliniaza cu linkurile din acelasi bloc.
    copyright: "text-[11px] text-white/50",
  },
  deschis: {
    titlu: "text-[10px] font-semibold text-[var(--st-muted)] uppercase tracking-widest mb-3",
    link: "inline-flex min-h-6 items-center text-[13px] text-[var(--st-muted)] hover:text-[var(--st-text)] transition-colors",
    linkTare: "inline-flex min-h-6 items-center text-[13px] text-[var(--st-text)] hover:opacity-70 transition-opacity font-medium",
    copyright: "text-[11px] text-[var(--st-muted)]",
  },
} as const;

export type TonFooter = keyof typeof TON;

/**
 * Insignele proprii ale magazinului: autorizatii, certificari, sigle de
 * autoritate.
 *
 * Sta langa ANPC fiindca raspunde la aceeasi intrebare a cumparatorului — cine
 * garanteaza ca magazinul asta are voie sa vanda ce vinde — si INAINTEA
 * Netopiei, care raspunde la alta („cum se plateste"). Locul mai conteaza si
 * practic: randul se infasoara, iar o insigna de conformitate n-are ce cauta pe
 * al doilea rand la un magazin cu multe pagini in subsol.
 *
 * Toate verificarile sunt facute deja in `citesteInsigneFooter`; aici nu se mai
 * pune nicio intrebare despre date.
 */
function InsigneProprii({ ton }: { ton: TonFooter }) {
  const { pageContent } = useStoreChrome();
  const { insigne, titlu } = citesteInsigneFooter(pageContent);
  if (insigne.length === 0) return null;
  const t = TON[ton];

  return (
    <div className="shrink-0">
      {titlu ? (
        <p className={t.titlu}>{titlu}</p>
      ) : (
        // Fara titlu, imaginile ar urca cu un rand fata de blocurile vecine, care
        // au unul: randul e aliniat la varf. Locul titlului ramane gol, ca
        // magazinul care a ales „doar imaginea" sa nu-si vada subsolul strambat.
        <p className={t.titlu} aria-hidden="true">&nbsp;</p>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        {insigne.map((b) => {
          const img = (
            // Nu `next/image`: proportiile insignelor sunt necunoscute si foarte
            // diferite (ANSVSA aproape patrata, ANPC de 2,5 ori mai lata decat
            // inalta), iar aici se fixeaza INALTIMEA si se lasa latimea din
            // proportie. Acelasi tipar ca bannerele de hero, prin `cdnImage`
            // pentru redimensionare la margine.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cdnImage(b.image, b.maxWidth * 2)}
              alt={b.alt}
              style={{ height: b.height, maxWidth: b.maxWidth }}
              className="w-auto object-contain rounded-md"
            />
          );
          return b.href ? (
            <a key={b.id} href={b.href} target="_blank" rel="noopener noreferrer"
              className="hover:opacity-80 transition-opacity" title={b.alt}>
              {img}
            </a>
          ) : (
            <span key={b.id}>{img}</span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Insigna ANPC SAL, obligatorie in subsolul oricarui magazin.
 *
 * ⚠ 16.12.2026: SAL duce la platforma SAL (https://reclamatiisal.anpc.ro), cum cere art. 2 alin. (2) din Ordinul ANPC
 * 449/2022, in forma modificata prin Ordinul ANPC 270/2026. Vechea adresa (anpc.ro/ce-este-sal) dadea 404. Insigna SOL
 * a iesit: platforma europeana ODR s-a inchis la 20.07.2025 (Regulamentul UE 2024/3228), iar ordinul a scos-o din anexa.
 *
 * Fisierul e AVIF, dar cu rezerva WebP (19.11.2026, auditul temelor): AVIF lipseste din Edge pana la versiunea 121 si
 * din WebKit-ul fara codec (proba pe WebKit o arata rupta pe fiecare pagina), iar o insigna ceruta de lege nu are voie
 * sa depinda de asta. Browserul care stie AVIF il ia pe el (3-6 KB); restul primesc WebP-ul.
 * `height` e cel adevarat (500 x 124 la 98 px latime), ca locul pozei sa fie rezervat corect inainte sa soseasca.
 */
function InsignaAnpc({ fisier, alt }: { fisier: "anpc-sal"; alt: string }) {
  return (
    <picture>
      <source srcSet={`/${fisier}.avif`} type="image/avif" />
      <img src={`/${fisier}.webp`} alt={alt} width={98} height={24} loading="lazy" decoding="async" className="rounded-md" />
    </picture>
  );
}

export function FooterLegal({ ton = "inchis", cuPagini = true }: {
  ton?: TonFooter;
  /** Stins cand varianta isi arata deja paginile in coloanele ei. */
  cuPagini?: boolean;
} = {}) {
  const { business, basePath, categoriiRoot, menu } = useStoreChrome();
  const t = TON[ton];
  // Paginile proprii ale magazinului. Erau in footerul paginilor custom, dar nu
  // si in cel al paginii de magazin; acum apar peste tot, ca navigarea din
  // subsol sa fie aceeasi indiferent unde te afli.
  const pagini = menu.filter((m) => m.type === "page" || m.type === "link");

  return (
    // `flex-wrap` scoate insignele pe randul urmator cand nu mai incap, in loc
    // sa lase randul sa depaseasca; `min-w-0` pe coloanele de linkuri le lasa sa
    // se stranga odata cu identitatea firmei, altfel ele stau la min-content si
    // datele firmei sunt singurele strivite.
    <div className="py-6 sm:py-8 flex flex-wrap flex-col sm:flex-row sm:items-start gap-8 sm:gap-16">
      {/* Date de identificare firma — obligatoriu legal + procesatori de plati (Netopia) */}
      <CompanyIdentity business={business} ton={ton} />

      {cuPagini && pagini.length > 0 && (
        <div className="flex-1 min-w-0">
          <p className={t.titlu}>Pagini</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">
            {pagini.map((it) => (
              <a key={it.id} href={menuItemHref(it, basePath, categoriiRoot)}
                className={t.link}>
                {it.label}
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0">
        <p className={t.titlu}>Informatii legale</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          {/* Functia de retragere din contract — obligatorie conform OUG 18/2026 */}
          <a href={`${basePath}/retur`}
            className={t.linkTare}>
            Retrage-te din contract
          </a>
          {/* Notificarea armonizata privind garantia legala, obligatorie din 27.09.2026 (OUG 18/2026). */}
          <ButonGarantieLegala className={`${t.linkTare} text-left`} eticheta="Garanția legală" />
          {POLICY_LINKS.map(({ slug, label }) => (
            <a key={slug} href={`${basePath}/politici/${slug}`}
              className={t.link}>
              {label}
            </a>
          ))}
          {/* Retragerea consimtamantului trebuie sa fie la fel de usoara ca
              acordarea lui. Butonul plutea peste magazin; acum sta aici, langa
              politici, si deschide acelasi panou. Se randeaza doar cand exista
              banner de cookie-uri — altfel n-ar avea ce deschide. */}
          <ButonSetariCookie className={t.link} />
        </div>
      </div>

      <div className="shrink-0">
        <p className={t.titlu}>Protectia consumatorilor</p>
        <div className="flex items-center gap-3">
          <a href="https://reclamatiisal.anpc.ro" target="_blank" rel="noopener noreferrer"
            className="hover:opacity-80 transition-opacity" title="SAL - Solutionarea Alternativa a Litigiilor">
            <InsignaAnpc fisier="anpc-sal" alt="ANPC SAL - Solutionarea Alternativa a Litigiilor" />
          </a>
        </div>
      </div>

      {/* Autorizatiile proprii ale magazinului (ANSVSA, ISO, ...), cand le are. */}
      <InsigneProprii ton={ton} />

      {/* Plata securizata (Netopia) — badge obligatoriu cand plata cu cardul e activa */}
      <NetopiaBadge businessId={business.id} ton={ton} />
    </div>
  );
}

/**
 * Randul de subsol: drepturile de autor ale magazinului si creditul Edinio.
 * Creditul se poate ascunde doar pe planurile platite (`hide_edinio_badge`),
 * decizie luata inauntrul lui `EdinioCredit` — nu e o setare de design.
 */
export function FooterCredit({ ton = "inchis", text, culoareEdinio }: {
  ton?: TonFooter;
  /** Textul de langa „©” (etapa 11, reglajul subsolului); lipsa = numele magazinului. */
  text?: string;
  /** Culoarea cuvantului „Edinio”, cand cea a magazinului nu se citeste pe fundalul subsolului; lipsa = a magazinului. */
  culoareEdinio?: string;
} = {}) {
  const { business, color, design } = useStoreChrome();
  const t = TON[ton];
  /*
   * Culoarea magazinului pe un subsol de aceeasi culoare nu se vede: tema Vega are negrul si ca principala, si ca fond
   * al subsolului (1,00:1, gasit la proba), iar rosul temei Alnilam pe subsolul ei gri-inchis da 3,6:1. Textul e de
   * 11 px, deci sub 4,5:1 cuvantul ia textul subsolului.
   */
  const fondSubsol = ton === "inchis" ? (design?.style?.colors?.footerBg ?? "#0A0A0A") : design?.style?.colors?.background;
  const rezerva = ton === "inchis" ? "var(--st-footer-text)" : "var(--st-text)";
  const contrastEdinio = raportContrast(color, fondSubsol);
  const culoare = culoareEdinio ?? (contrastEdinio !== null && contrastEdinio < 4.5 ? rezerva : color);

  return (
    <div className="pt-5 flex items-center justify-between gap-3">
      <p className={t.copyright}>
        &copy; {new Date().getFullYear()} {text ?? business.store_name ?? business.business_name}
      </p>
      <EdinioCredit businessId={business.id} color={culoare} className={t.copyright} />
    </div>
  );
}
