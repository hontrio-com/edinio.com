-- Fatetele PAGINII, nu ale magazinului: cate produse mai lasa fiecare valoare de filtru in contextul
-- in care se afla vizitatorul.
--
-- ═══ DE CE (04.12.2026) ═══
--
-- Raportat de proprietarul unui magazin mare: pe pagina unei categorii cu 17 produse, filtrul
-- „Varianta” oferea „1.5 m (2)”; bifat, pagina raspundea „Niciun produs gasit”. Cele doua produse
-- cu „1.5 m” stateau in alta categorie.
--
-- Pe palierul server, bara de filtre se desena din `catalog_rezumat`: fatetele si numaratorile
-- INTREGULUI magazin, aceleasi pe orice categorie, pe orice brand, la orice cautare si dupa orice
-- bifa. `catalog_pagina` filtra corect; bara doar promitea produse pe care pagina nu le avea.
--
-- ═══ CE FACE ═══
--
-- `catalog_fatete(p_business, p_filtre)` primeste EXACT obiectul de filtre al lui `catalog_pagina`
-- (`categorii`, `pretMin`, `pretMax`, `reduceri`, `stoc`, `faraImagini`, `faraStocAscuns`, `fatete`)
-- si intoarce un obiect `jeton -> cate produse`, numai pentru jetoanele din VOCABULARUL magazinului:
-- `catalog_rezumat.fatete->'jetoane'`, adica valorile pe care `facets.ts` le-a hotarat filtre (cel
-- putin doua produse in tot magazinul, intr-o fateta cu cel putin doua valori). Pragurile raman
-- acolo; aici doar se numara.
--
-- Numaratoarea unei fatete tine seama de tot contextul, MAI PUTIN de bifele din ea insasi: inauntrul
-- unei fatete valorile se aduna (SAU), deci cu „Negru” bifat, „Rosu” mai poate fi bifat si el si
-- trebuie sa-si arate numarul. Un produs caruia ii lipseste un singur grup bifat conteaza numai la
-- jetoanele acelui grup; unul caruia ii lipsesc doua nu conteaza nicaieri. Aceeasi socoteala o face
-- in Node `numaraJetoaneInContext` (`src/lib/storefront/catalog/facets.ts`), pentru cautare si pentru
-- magazinele care isi filtreaza catalogul in browser.
--
-- Conditiile de vizibilitate si de filtrare sunt cele din `catalog_pagina`, rand cu rand: alta regula
-- aici ar fi insemnat din nou o bara care numara altceva decat arata grila.
--
-- ═══ CE NU FACE ═══
--
-- * Nu cauta: cu `?q=`, numaratoarea se face in Node, pe produsele gasite de motorul de acolo.
-- * Nu hotaraste ce se ARATA (cele mai frecvente patruzeci de valori de pe pagina, fateta cu o
--   singura valoare cade): asta e `fateteInContext`, tot in `facets.ts`.
-- * Nu e precalculata: citeste produsele magazinului la fiecare cerere. Masurat pe productie, pe
--   magazinul cel mai mare (3.941 de produse, 506 jetoane in vocabular), in cazul cel mai greu (fara
--   categorie, doua grupuri bifate, 2.250 de produse de numarat): 68 ms. Pagina o cheama in paralel
--   cu `catalog_pagina`, deci nu asteapta in plus. La un catalog de zeci de ori mai mare, leacul e
--   un rezumat pe categorie, nu functia asta.
--
-- ⚠ DOUA FORME MAI SIMPLE AU FOST MASURATE SI ARUNCATE, pe acelasi caz:
--   - vocabularul ca tabela, legat cu `join`: 270 ms. Planificatorul nu stie cate randuri iese din
--     `unnest` si din `jsonb_array_elements_text`, alege o bucla si reciteste vocabularul pentru
--     fiecare produs (1,1 milioane de randuri vizitate). La fel cu `in (select ...)`: 297 ms;
--   - `count(distinct ...)`: sorteaza zeci de mii de siruri dupa regulile limbii. De aia perechile
--     (produs, jeton) se despart cu `select distinct` (pe hash) si apoi se numara.
--   Vocabularul sta ca OBIECT jsonb si se intreaba cu `jsonb_exists`: cheile unui obiect sunt sortate,
--   deci e o cautare binara, iar planul nu mai are ce alege gresit.
--
-- ═══ DREPTURI ═══
--
-- Numai a serverului (`service_role`), ca `catalog_branduri`: nu e `security definer`, iar `anon` si
-- `authenticated` nu o pot chema. Vitrina o cheama cu cheia de serviciu, dupa ce a hotarat ea daca
-- magazinul se vede.
--
-- ═══ COMPATIBILITATE ═══
--
-- Functie NOUA, pe care codul aflat in productie nu o cheama: se poate aplica inaintea lui. Codul nou,
-- fara functie, ramane pe fatetele magazinului (ca pana acum) si scrie eroarea in jurnal.
--
-- ═══ DUPA URCAREA CODULUI ═══
--
-- Tot de la 04.12.2026 vocabularul scris de `rezumaRanduri` poarta TOATE valorile cu cel putin doua
-- produse, nu doar primele patruzeci ale fiecarei fatete (plafonul acela taie acum numai ce se arata).
-- Rezumatele vechi au vocabularul scurt pana la urmatoarea lor refacere; functia merge pe amandoua.
-- Ca magazinele cu fatete lungi sa-l primeasca imediat, se marcheaza in coada:
--
--     insert into public.catalog_rezumat_murdar (business_id, marcat_la)
--     select distinct r.business_id, now() from public.catalog_rezumat r
--     on conflict (business_id) do update set marcat_la = now();
--
-- (cronul reface 25 de magazine pe minut). Nu e in migratie: are rost abia cu codul nou in productie.

create or replace function public.catalog_fatete(p_business uuid, p_filtre jsonb)
returns jsonb
language sql
stable
set search_path to ''
as $$
  with f as materialized (
    select
      case when jsonb_typeof(p_filtre->'categorii') = 'array'
           then (select array_agg(x #>> '{}') from jsonb_array_elements(p_filtre->'categorii') x)
      end as categorii,
      public.categorii_ascunse(p_business) as ascunse,
      nullif(p_filtre->>'pretMin', '')::numeric as pmin,
      nullif(p_filtre->>'pretMax', '')::numeric as pmax,
      coalesce((p_filtre->>'reduceri')::boolean, false) as reduceri,
      coalesce((p_filtre->>'stoc')::boolean, false) as stoc,
      coalesce((p_filtre->>'faraImagini')::boolean, false) as fara_img,
      coalesce((p_filtre->>'faraStocAscuns')::boolean, false) as fara_stoc
  ),
  -- Grupurile bifate: SAU inauntru, SI intre ele, ca in `catalog_pagina`. Un grup gol nu e un grup.
  grupuri as materialized (
    select g.ord::int as idx,
           array(select x #>> '{}' from jsonb_array_elements(g.val) x) as jetoane
      from jsonb_array_elements(
             case when jsonb_typeof(p_filtre->'fatete') = 'array' then p_filtre->'fatete' else '[]'::jsonb end
           ) with ordinality g(val, ord)
     where jsonb_typeof(g.val) = 'array' and jsonb_array_length(g.val) > 0
  ),
  -- Vocabularul magazinului, pentru aceleasi comutatoare, ca OBIECT (vezi antetul: cautare binara).
  vocabular as materialized (
    select coalesce(jsonb_object_agg(x.j, true), '{}'::jsonb) as o
      from public.catalog_rezumat r
      cross join f
      cross join lateral jsonb_array_elements_text(
             case when jsonb_typeof(r.fatete->'jetoane') = 'array' then r.fatete->'jetoane' else '[]'::jsonb end
           ) x(j)
     where r.business_id = p_business
       and r.fara_imagini = f.fara_img
       and r.fara_stoc_ascuns = f.fara_stoc
  ),
  -- Produsele din context, fiecare cu grupurile bifate pe care NU le are. Cele carora le lipsesc doua
  -- sau mai multe nu mai ajung nicaieri, deci pleaca de aici.
  baza as materialized (
    select c.product_id, c.fatete, p.picate
      from public.catalog_produs c
      cross join f
      cross join lateral (
        select array_agg(g.idx) as picate from grupuri g where not (c.fatete && g.jetoane)
      ) p
     where c.business_id = p_business
       and (not f.fara_img  or c.are_imagine)
       and (not f.fara_stoc or not c.fara_stoc)
       and (c.category is null or c.category <> all (f.ascunse))
       and (f.categorii is null or c.category = any(f.categorii))
       and (f.pmin is null or c.price_min >= f.pmin)
       and (f.pmax is null or c.price_min <= f.pmax)
       and (not f.reduceri or (c.compare_at_price is not null and c.compare_at_price > c.price_min))
       and (not f.stoc or not c.fara_stoc)
       and (p.picate is null or cardinality(p.picate) = 1)
  ),
  -- Produsul caruia ii lipseste un singur grup conteaza numai la jetoanele fatetei acelui grup: cheia
  -- ei e partea dinaintea separatorului (caracterul 1) din jetoanele grupului.
  cu_prefix as materialized (
    select b.product_id, b.fatete,
           case when b.picate is null then null
                else (select split_part(g.jetoane[1], chr(1), 1) || chr(1) from grupuri g where g.idx = b.picate[1])
           end as prefix
      from baza b
  ),
  -- Aceeasi pereche scrisa de doua ori la un produs se numara o data.
  perechi as (
    select distinct b.product_id, t.j
      from cu_prefix b
      cross join lateral unnest(b.fatete) t(j)
     where (b.prefix is null or starts_with(t.j, b.prefix))
       and jsonb_exists((select v.o from vocabular v), t.j)
  ),
  numarate as (
    select p.j, count(*) as cate from perechi p group by p.j
  )
  select coalesce((select jsonb_object_agg(n.j, n.cate) from numarate n), '{}'::jsonb);
$$;

revoke all on function public.catalog_fatete(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.catalog_fatete(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
