-- Un cuvant sub trei litere nu mai scoate din cautare produsele gasite pe CUVINTE.
--
-- ═══ DE CE (02.12.2026) ═══
--
-- Raportat de proprietarul unui magazin mare: doua produse se numesc „PW3 Jacheta de iarna” si au
-- codurile T400 si T160; cautate dupa cod apareau, cautate dupa nume, pe palierul server, deloc.
--
-- Vocabularul (`catalog_cuvant`) incepe de la trei litere, deci un cuvant mai scurt („pw”, „3”,
-- „de”) nu se poate cauta in el. Pana la 05.11.2026 o astfel de cautare intorcea `cuvant_scurt` si
-- pagina cadea pe calea veche (tot catalogul in browser): incet, dar intreg. Migratia 2027-01-31 a
-- adaugat codurile si a lasat cautarea sa continue cand un cod se potriveste, doar ca ramura pe
-- cuvinte ramanea OPRITA: candidatii erau numai produsele gasite dupa cod. Cum „pw3” e inceputul a
-- 65 de coduri din magazinul acela (PW32, PW364...), la „PW3 Jacheta de iarna” ramaneau doar ele,
-- iar produsele cu acelasi nume si alt cod (T400, T160) nu mai ajungeau la motorul din Node. Masurat:
-- 65 de candidati, niciunul dintre cele doua. Defectul e al migratiei 2027-01-31.
--
-- ═══ CE SE SCHIMBA ═══
--
-- 1. Cuvintele LUNGI (trei litere si peste) aleg candidatii prin vocabular si cand langa ele sunt
--    cuvinte scurte. Pe cele scurte le verifica motorul din Node (`product-search.ts`), pe randurile
--    intoarse, exact ca in browser: baza doar ALEGE candidatii, iar un set mai larg e voie.
--    Urmare: „jacheta de iarna”, „bocanci s3”, „manusi 10” nu mai cad pe calea veche (cinci megaocteti
--    de catalog trimisi in browser) si isi primesc panoul de sub caseta de cautare.
--
-- 2. O cautare facuta NUMAI din cuvinte scurte („pw3”, „s3”, „bo”) citeste textul produselor
--    (`cauta_norm`): un cuvant scurt potriveste un cuvant al produsului care INCEPE cu el, adica
--    regula motorului pentru cuvintele fara buget de greseli. Tiparul tine seama ca motorul despica
--    textul la granita dintre litere si cifre: un cuvant din litere incepe dupa orice nu e litera, unul
--    din cifre dupa orice nu e cifra.
--    ⚠ E o citire a tuturor produselor magazinului, nu a unui index: in jur de 30 ms la 3.941 de
--    produse, masurat pe productie. La un catalog de zeci de ori mai mare, leacul e vocabularul cu
--    cuvinte scurte, nu tiparul.
--
-- 3. Cheia `lipite` din `p_filtre` (o trimite doar codul nou): cuvintele scrise lipit, facute numai
--    din bucati scurte: „s3” e [["s","3"]]. Motorul le cere bucatile ALATURI (`grupuriAncorate`), iar
--    fara indiciu baza n-are cum sti ca au fost scrise lipit: „s3” ar aduce 1.884 de candidati in
--    loc de 258. Regula e aceeasi ca in Node la bucati scurte: cele dinainte intregi, ultima ca
--    inceput de cuvant. Fara cheie (codul vechi) raman candidatii largi, deci e compatibila.
--
-- 4. O cautare numai din cuvinte scurte raspunde doar pana la 600 de candidati; peste, `prea_larg`,
--    adica purtarea de pana acum pentru ele (calea veche, fara panou). Fara plafonul asta, primele
--    doua litere ale oricarui cuvant („ma”) ar fi cerut jumatate de catalog la fiecare pauza din scris.
--
-- 5. Un cuvant lung scris de doua ori („vesta vesta”) nu mai goleste rezultatul: cuvintele cerute
--    se numarau cu dubluri, iar cele gasite fara, deci numaratoarea nu iesea niciodata egala.
--
-- `cuvant_scurt` ramane in raspuns, mereu fals: codul aflat in productie il citeste.
-- Compatibila cu codul vechi: semnaturile si drepturile raman, iar raspunsul are aceeasi forma.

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
     and (not f.fara_stoc_ascuns or not c.fara_stoc)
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

create or replace function public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer default 3000)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp', 'extensions'
as $function$
declare
  v_plafon    int := least(greatest(coalesce(p_plafon, 3000), 1), 6000);
  v_vocabular int;
  v_nr        int;
  v_out       jsonb;
begin
  if not exists (
    select 1 from public.businesses b
     where b.id = p_business and (b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))
  ) then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', 0, 'prea_larg', false, 'cuvant_scurt', false);
  end if;

  select count(*) into v_vocabular from public.catalog_cuvant where business_id = p_business;
  if v_vocabular = 0 then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', 0, 'prea_larg', false, 'cuvant_scurt', false);
  end if;

  -- ⚠ Numai cuvinte scurte: raspunsul vine din citirea textului, nu din vocabular, deci se da doar
  -- cand e ingust. Peste 600 de candidati ramane purtarea de pana acum (calea veche). Vezi capul.
  if not exists (select 1 from unnest(coalesce(p_cuvinte, '{}'::text[])) w where length(w) >= 3) then
    v_plafon := least(v_plafon, 600);
  end if;

  select count(*) into v_nr from public.catalog_candidati(p_business, p_cuvinte, p_filtre);
  if v_nr > v_plafon then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', v_vocabular, 'prea_larg', true, 'cuvant_scurt', false);
  end if;

  select coalesce(
           jsonb_agg(to_jsonb(c) - 'business_id' - 'cauta_norm' - 'proiectat_la'),
           '[]'::jsonb)
    into v_out
    from public.catalog_produs c
    join public.catalog_candidati(p_business, p_cuvinte, p_filtre) k
      on k.product_id = c.product_id;

  return jsonb_build_object(
    'randuri', coalesce(v_out, '[]'::jsonb),
    'vocabular', v_vocabular,
    'prea_larg', false,
    'cuvant_scurt', false);
end;
$function$;

notify pgrst, 'reload schema';
