-- Cautarea dupa codul EXACT gaseste si produsele ascunse fiindca n-au stoc.
--
-- ═══ DE CE (10.12.2026) ═══
--
-- Raportat de proprietarul eSAFE: „multe produse nu le gaseste in bara de search dupa cod”. Magazinul
-- are pornit „Ascunde produsele fara stoc” (`page_content.hide_out_of_stock_products`), iar
-- `catalog_candidati` scotea produsul fara stoc si cand codul cautat era chiar al lui: 614 produse, cu
-- 3.575 de coduri de marimi, nu se gaseau deloc (masurat live: 0 din 6). Pentru cine cauta, „niciun
-- rezultat” la un cod scris corect arata a cautare stricata, nu a produs epuizat.
--
-- ═══ CE SE SCHIMBA ═══
--
-- Un produs ascuns pentru stoc trece de filtrul de vizibilitate cand unul dintre codurile lui
-- (`catalog_produs.coduri`) e EGAL cu o bucata a cautarii (`catalog_bucati_cod`, aceleasi bucati ca la
-- ramura pe coduri din `gasite`). Inceputul de cod NU ajunge: „C49” nu scoate la vedere tot ce e ascuns
-- si incepe asa. Produsul apare cu „Stoc epuizat”, pe card si in panoul de sub caseta de cautare.
--
-- Raman neschimbate: listele (catalog, categorii, pagina principala; `catalog_pagina` nu se atinge),
-- categoriile stinse, „Ascunde produsele fara imagini” si bifa „doar in stoc” a vizitatorului (`f.stoc`),
-- care e mai tare: cine o bifeaza nu vrea produse fara stoc. Atinge magazinele cu comutatorul pornit
-- (6 la 10.12.2026).
--
-- Pe palierul client aceeasi regula o aplica browserul: `ascunseGasiteDupaCod` si `cautaCuAscunsele` din
-- `src/lib/storefront/catalog/doc-cautare.ts`. Cele doua trebuie sa spuna acelasi lucru.
--
-- Compatibila cu codul aflat in productie: semnatura, drepturile si forma raspunsului raman. Pe palierul
-- server codul nu mai filtreaza dupa baza (`ordoneazaSiFeliaza`), deci schimbarea se vede de cum se
-- aplica migratia, si inaintea deploy-ului.
--
-- Corpul e cel din 2027-02-21, cu un singur rand schimbat (filtrul de stoc ascuns) si comentariul lui.

create or replace function public.catalog_candidati(p_business uuid, p_cuvinte text[], p_filtre jsonb)
 returns table(product_id uuid)
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp', 'extensions'
as $function$
  with bucati as (select public.catalog_bucati_cod(p_cuvinte) as b),
  -- Cuvintele LUNGI: singurele pe care le are vocabularul.
  cerute as (
    select d.w, public.semnatura_cuvant(d.w) as semn,
           case when length(d.w) >= 7 then 2 when length(d.w) >= 4 then 1 else 0 end as buget
      from (select distinct w from unnest(coalesce(p_cuvinte, '{}'::text[])) w where length(w) >= 3) d
  ),
  -- Cuvintele SCURTE, cu tiparul „un cuvant al produsului incepe asa”. Un cuvant care nu e doar din
  -- litere ori doar din cifre nu poate veni din motor: ramane fara tipar si nu potriveste nimic.
  scurte as materialized (
    select d.w,
           case when d.w ~ '^[a-z]{1,2}$' then '(^|[^a-z])' || d.w
                when d.w ~ '^[0-9]{1,2}$' then '(^|[^0-9])' || d.w end as tipar
      from (select distinct w from unnest(coalesce(p_cuvinte, '{}'::text[])) w
             where length(w) between 1 and 2 limit 12) d
  ),
  -- Cuvintele scrise lipit, numai din bucati scurte: bucatile una dupa alta, despartite cel mult de
  -- semne. Un grup cu o bucata nevalida se lasa deoparte (candidatii raman mai largi, ceea ce e voie).
  -- ⚠ `materialized`: fara el, planificatorul reface gruparea asta pentru FIECARE produs citit.
  lipite as materialized (
    select g.tipar
      from (
        select case when bool_and(p.x ~ '^[a-z]{1,2}$' or p.x ~ '^[0-9]{1,2}$')
                    then case when min(p.x) filter (where p.n = 1) ~ '^[0-9]' then '(^|[^0-9])' else '(^|[^a-z])' end
                         || string_agg(p.x, '[^a-z0-9]*' order by p.n)
               end as tipar
          from jsonb_array_elements(
                 case when jsonb_typeof(p_filtre->'lipite') = 'array' then p_filtre->'lipite' else '[]'::jsonb end
               ) with ordinality gr(grup, ng)
         cross join lateral jsonb_array_elements_text(
                 case when jsonb_typeof(gr.grup) = 'array' then gr.grup else '[]'::jsonb end
               ) with ordinality p(x, n)
         where gr.ng <= 8
         group by gr.ng
        having count(*) between 2 and 8
      ) g
     where g.tipar is not null
  ),
  potrivite as (
    select distinct c.w as cerut, v.cuvant
      from cerute c
      join public.catalog_cuvant v
        on v.business_id = p_business
       and (
         v.cuvant like c.w || '%'
         or (length(c.w) >= 3 and v.cuvant like '%' || c.w || '%')
         or (c.buget > 0
             and extensions.levenshtein_less_equal(v.cuvant, c.w, c.buget) <= c.buget)
         or (c.buget > 0 and length(v.cuvant) > length(c.w) and exists (
              select 1 from generate_series(greatest(1, length(c.w) - 1), length(c.w) + c.buget) k
               where extensions.levenshtein_less_equal(left(v.cuvant, k), c.w, c.buget) <= c.buget
                  or public.semnatura_cuvant(left(v.cuvant, k)) = c.semn))
         or v.semnatura = c.semn
       )
  ),
  pe_cerut as (
    select distinct p.cerut, i.product_id
      from potrivite p
      join public.catalog_index_cuvant i
        on i.business_id = p_business and i.cuvant = p.cuvant
  ),
  gasite as (
    -- Produsele care au TOATE cuvintele lungi. Cele scurte de langa ele le verifica motorul din Node.
    select g.product_id
      from pe_cerut g
     group by g.product_id
    having count(*) = (select count(*) from cerute)
    union
    -- Numai cuvinte scurte: vocabularul nu le are, deci se citeste textul produselor.
    select c.product_id
      from public.catalog_produs c
     where c.business_id = p_business
       and not exists (select 1 from cerute)
       and exists (select 1 from scurte)
       and not exists (select 1 from scurte s where s.tipar is null or c.cauta_norm !~ s.tipar)
       and not exists (select 1 from lipite l where c.cauta_norm !~ l.tipar)
    union
    -- Produsele gasite dupa COD, si cand e scris langa alte cuvinte. Vezi 2027-01-31.
    select c.product_id
      from public.catalog_produs c, bucati
     where c.business_id = p_business
       and cardinality(bucati.b) > 0
       and (c.coduri && bucati.b
            or exists (select 1 from unnest(c.coduri) k, unnest(bucati.b) p
                        where p ~ '[0-9]' and k like p || '%'))
  ),
  filtru as (
    select coalesce((p_filtre->>'faraImagini')::boolean, false)     as fara_img,
           coalesce((p_filtre->>'faraStocAscuns')::boolean, false)  as fara_stoc_ascuns,
           case when jsonb_typeof(p_filtre->'categorii') = 'array'
                then (select array_agg(x #>> '{}') from jsonb_array_elements(p_filtre->'categorii') x)
                else null end                                      as categorii,
           public.categorii_ascunse(p_business)                     as ascunse,
           nullif(p_filtre->>'pretMin', '')::numeric               as pmin,
           nullif(p_filtre->>'pretMax', '')::numeric               as pmax,
           coalesce((p_filtre->>'reduceri')::boolean, false)        as reduceri,
           coalesce((p_filtre->>'stoc')::boolean, false)            as stoc,
           case when jsonb_typeof(p_filtre->'fatete') = 'array'
                then p_filtre->'fatete' else '[]'::jsonb end        as grupuri
  )
  select c.product_id
    from public.catalog_produs c
    join gasite g on g.product_id = c.product_id
   cross join filtru f
   where c.business_id = p_business
     and (not f.fara_img or c.are_imagine)
     -- Ascuns pentru stoc, dar cu un cod EGAL cu o bucata a cautarii: se arata, cu „Stoc epuizat”. Vezi 2027-03-07.
     and (not f.fara_stoc_ascuns or not c.fara_stoc or (c.coduri && (select b from bucati)))
     and (c.category is null or c.category <> all (f.ascunse))
     and (f.categorii is null or c.category = any (f.categorii))
     and (f.pmin is null or c.price_min >= f.pmin)
     and (f.pmax is null or c.price_min <= f.pmax)
     and (not f.reduceri or (c.compare_at_price is not null and c.compare_at_price > c.price_min))
     and (not f.stoc or not c.fara_stoc)
     and (
       jsonb_array_length(f.grupuri) = 0
       or not exists (
         select 1
           from jsonb_array_elements(f.grupuri) g2
          where jsonb_typeof(g2) = 'array'
            and not (c.fatete && (select array_agg(x #>> '{}') from jsonb_array_elements(g2) x))
       )
     )
$function$;

notify pgrst, 'reload schema';
