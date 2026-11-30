-- Proba de acces pe baza de date: „ce vede si ce poate schimba persoana X in fiecare tabel”.
--
-- De ce exista. Lucrarea „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md) rescrie
-- politicile RLS. O politica gresita nu da eroare: da o lista goala sau, mai rau, una prea plina. Singurul mod de a
-- sti ca proprietarul vede si poate azi exact ce vedea si putea ieri e sa masori INAINTE, sa masori DUPA si sa
-- compari. Asta face fisierul de fata.
--
-- UNDE SE INSTALEAZA: numai in baza de PROBA (ramura Supabase demo). Nu e migratie si nu ajunge in productie:
-- sta in schema `proba`, pe care lista de inchidere a lucrarii o sterge.
--
-- CUM SE FOLOSESTE (din conectorul de baza, ca `postgres`):
--   select proba.acces('reper-e0', 'proprietar', 'authenticated', '<id cont>', '<id magazin>');
--   ... schimbari de schema ...
--   select proba.acces('dupa-pasul-x', 'proprietar', 'authenticated', '<id cont>', '<id magazin>');
--   select * from proba.diferente('reper-e0', 'dupa-pasul-x');      -- zero randuri = nimic schimbat
--
-- CE MASOARA, pe fiecare tabel din `public` si `privat` care are RLS si cel putin o politica, CU DREPTURILE
-- persoanei (rolul `authenticated` sau `anon`, cu identitatea pusa in `request.jwt.claims`):
--   vede          cate randuri vede in tot tabelul            (-1 = nu are drept de citire deloc)
--   vede_magazin  cate randuri vede din magazinul dat         (doar la tabelele cu `business_id`)
--   modifica      cate randuri atinge o modificare care nu schimba nimic, sau E<cod> daca e refuzata
--   sterge        cate randuri ar sterge, sau E<cod>
--   adauga        `trece` daca un rand copiat din magazin trece de regula de acces (chiar daca apoi se loveste de
--                 unicitate), `rls` daca regula il refuza, `fara-sablon` daca magazinul n-are niciun rand acolo,
--                 E<cod> pentru alt refuz
--
-- ⚠ NIMIC NU RAMANE SCRIS. Fiecare modificare, stergere si adaugare sta intr-un bloc care se incheie MEREU cu o
-- exceptie ridicata dinadins (`PRB01`), deci baza o intoarce prin constructie: nu exista drum pe care blocul sa se
-- termine fara ea. Raman scrise doar rezultatele, in `proba.rulari`.

create schema if not exists proba;
revoke all on schema proba from public;
revoke all on schema proba from anon, authenticated;

create table if not exists proba.rulari (
  rulare        text not null,
  persona       text not null,
  tabel         text not null,
  vede          bigint,
  vede_magazin  bigint,
  modifica      text,
  sterge        text,
  adauga        text,
  masurat_la    timestamptz not null default now(),
  primary key (rulare, persona, tabel)
);
alter table proba.rulari enable row level security;

create or replace function proba.acces(
  p_rulare text, p_persona text, p_rol text, p_user uuid, p_business uuid
) returns integer
language plpgsql
set search_path = ''
as $proba$
declare
  t record;
  v_identitate text;
  v_are_magazin boolean;
  v_conditie text;
  v_coloana text;
  v_coloane text;
  v_sablon jsonb;
  v_vede bigint;
  v_vede_magazin bigint;
  v_modifica text;
  v_sterge text;
  v_adauga text;
  v_n bigint;
  v_cate integer := 0;
begin
  if p_rol not in ('authenticated', 'anon') then
    raise exception 'rol necunoscut: %', p_rol;
  end if;
  if p_rol = 'authenticated' and p_user is null then
    raise exception 'pentru rolul authenticated trebuie dat contul';
  end if;

  v_identitate := case
    when p_rol = 'anon' then json_build_object('role', 'anon')::text
    else json_build_object('sub', p_user, 'role', 'authenticated', 'aud', 'authenticated')::text
  end;

  delete from proba.rulari where rulare = p_rulare and persona = p_persona;

  for t in
    select n.nspname as schema_, c.relname as tabel, c.oid
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'privat')
      and c.relkind = 'r'
      and c.relrowsecurity
      and exists (select 1 from pg_catalog.pg_policy p where p.polrelid = c.oid)
    order by 1, 2
  loop
    v_are_magazin := exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = t.oid and a.attname = 'business_id' and not a.attisdropped
    );
    v_conditie := case when v_are_magazin then format(' where business_id = %L', p_business) else '' end;

    -- Coloana pusa pe ea insasi la modificarea care nu schimba nimic, si lista de coloane care se pot scrie.
    select quote_ident(a.attname) into v_coloana
    from pg_catalog.pg_attribute a
    where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    order by case when a.attname = 'business_id' then 0 else 1 end, a.attnum
    limit 1;

    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_coloane
    from pg_catalog.pg_attribute a
    where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
      and a.attgenerated = '' and a.attidentity <> 'a';

    -- Sablonul pentru adaugare se ia CU DREPTURI DEPLINE: un rand adevarat al magazinului (sau, la tabelele fara
    -- `business_id`, primul rand). Altfel o persoana care nu vede nimic n-ar avea ce incerca sa adauge.
    execute format('select to_jsonb(x) from %I.%I x%s limit 1', t.schema_, t.tabel, v_conditie) into v_sablon;

    v_vede := null; v_vede_magazin := null; v_modifica := null; v_sterge := null; v_adauga := null;

    -- De aici, cu drepturile persoanei.
    perform set_config('request.jwt.claims', v_identitate, true);
    perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    perform set_config('request.jwt.claim.role', p_rol, true);
    execute format('set local role %I', p_rol);

    begin
      execute format('select count(*) from %I.%I', t.schema_, t.tabel) into v_vede;
      if v_are_magazin then
        execute format('select count(*) from %I.%I%s', t.schema_, t.tabel, v_conditie) into v_vede_magazin;
      end if;
    exception when others then
      v_vede := -1;
    end;

    begin
      execute format('update %I.%I set %s = %s%s', t.schema_, t.tabel, v_coloana, v_coloana, v_conditie);
      get diagnostics v_n = row_count;
      raise exception using errcode = 'PRB01', message = v_n::text;
    exception
      when sqlstate 'PRB01' then v_modifica := sqlerrm;
      when others then v_modifica := 'E' || sqlstate;
    end;

    begin
      execute format('delete from %I.%I%s', t.schema_, t.tabel, v_conditie);
      get diagnostics v_n = row_count;
      raise exception using errcode = 'PRB01', message = v_n::text;
    exception
      when sqlstate 'PRB01' then v_sterge := sqlerrm;
      when others then v_sterge := 'E' || sqlstate;
    end;

    if v_sablon is null then
      v_adauga := 'fara-sablon';
    else
      begin
        execute format(
          'insert into %I.%I (%s) select %s from jsonb_populate_record(null::%I.%I, $1)',
          t.schema_, t.tabel, v_coloane, v_coloane, t.schema_, t.tabel
        ) using v_sablon;
        raise exception using errcode = 'PRB01', message = 'trece';
      exception
        when sqlstate 'PRB01' then v_adauga := 'trece';
        when insufficient_privilege then
          v_adauga := case when sqlerrm ilike '%row-level security%' then 'rls' else 'E42501' end;
        when unique_violation or foreign_key_violation or not_null_violation or check_violation or exclusion_violation then
          v_adauga := 'trece';
        when others then v_adauga := 'E' || sqlstate;
      end;
    end if;

    reset role;

    insert into proba.rulari (rulare, persona, tabel, vede, vede_magazin, modifica, sterge, adauga)
    values (p_rulare, p_persona, t.schema_ || '.' || t.tabel, v_vede, v_vede_magazin, v_modifica, v_sterge, v_adauga);
    v_cate := v_cate + 1;
  end loop;

  return v_cate;
end
$proba$;

-- Ce difera intre doua rulari: tabele aparute sau disparute, si orice cifra sau verdict schimbat.
create or replace function proba.diferente(p_inainte text, p_dupa text)
returns table (persona text, tabel text, ce text, inainte text, dupa text)
language sql
set search_path = ''
as $dif$
  with a as (select * from proba.rulari where rulare = p_inainte),
       b as (select * from proba.rulari where rulare = p_dupa),
       perechi as (
         select coalesce(a.persona, b.persona) as persona, coalesce(a.tabel, b.tabel) as tabel,
                to_jsonb(a) - 'rulare' - 'masurat_la' as ja, to_jsonb(b) - 'rulare' - 'masurat_la' as jb
         from a full join b on a.persona = b.persona and a.tabel = b.tabel
       )
  select p.persona, p.tabel, k.cheie,
         coalesce(p.ja ->> k.cheie, case when p.ja is null then '(tabel absent)' else '(nul)' end),
         coalesce(p.jb ->> k.cheie, case when p.jb is null then '(tabel absent)' else '(nul)' end)
  from perechi p
  cross join (values ('vede'), ('vede_magazin'), ('modifica'), ('sterge'), ('adauga')) as k(cheie)
  where (p.ja ->> k.cheie) is distinct from (p.jb ->> k.cheie)
  order by 1, 2, 3
$dif$;

-- Amprenta unei rulari, pe persoana: un singur sir care se schimba daca se schimba orice cifra. Se scrie in registru.
create or replace function proba.amprente(p_rulare text)
returns table (persona text, tabele bigint, amprenta text)
language sql
set search_path = ''
as $amp$
  select r.persona, count(*),
         md5(string_agg(concat_ws('|', r.tabel, r.vede, r.vede_magazin, r.modifica, r.sterge, r.adauga), E'\n' order by r.tabel))
  from proba.rulari r
  where r.rulare = p_rulare
  group by r.persona
  order by r.persona
$amp$;

revoke all on function proba.acces(text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function proba.diferente(text, text) from public, anon, authenticated;
revoke all on function proba.amprente(text) from public, anon, authenticated;
revoke all on proba.rulari from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- MATRICEA ROLURILOR (etapa E6): persoana x tabel x comanda, fata de ce spune regula pentru membri
-- ---------------------------------------------------------------------------
--
-- Dupa ce fiecare persoana a fost masurata cu `proba.acces`, matricea compara un MEMBRU cu doua repere din aceeasi
-- rulare: PROPRIETARUL magazinului si un STRAIN logat. Regula: unde rolul are voie, membrul vede si poate exact cat
-- proprietarul; unde nu are, exact cat strainul. Orice alt rezultat e un rand intors de functie.
--
-- „Are voie” se citeste din regulile pentru membri (`membri_citesc`, `membri_adauga`, `membri_modifica`,
-- `membri_sterg`) si din permisiunile rolului. Ca regulile din baza sunt chiar cele din cod se verifica separat, cu
-- amprentele din `scripts/roluri-amprente.mjs`.
--
-- ⚠ Modificarea si stergerea cer si citirea: o regula de modificare fara cea de citire nu atinge niciun rand.
-- ⚠ Se compara doar tabelele cu `business_id` (masurile pe magazin). Tabelele echipei (`membri_magazin`,
-- `roluri_magazin`) apar mereu ca diferente: acolo regula e alta dinadins (fiecare isi vede randul lui); le tine
-- `proba.roluri()`.
--
--   select * from proba.matrice('<rulare>', '<persoana proprietar>', '<persoana strain>', '<persoana membru>',
--                               (select permisiuni from public.roluri_magazin where cheie = 'manager'), true);

create or replace view proba.reguli_membri as
select p.schemaname || '.' || p.tablename as tabel,
       lower(p.cmd) as comanda,
       case when coalesce(p.qual, p.with_check) like '%magazinele_in_care_sunt_membru%' then null
            else (select array_agg(distinct m[1]) from regexp_matches(coalesce(p.qual, p.with_check), '''([a-z.]+)''::text', 'g') m)
       end as permisiuni
from pg_catalog.pg_policies p
where p.policyname in ('membri_citesc', 'membri_adauga', 'membri_modifica', 'membri_sterg');

create or replace function proba.matrice(
  p_rulare text, p_proprietar text, p_strain text, p_membru text, p_permisiuni text[], p_activ boolean default true
) returns table (tabel text, masura text, asteptat text, gasit text)
language sql
set search_path = ''
as $m$
  with deschis as (
    select r.tabel, r.comanda, (p_activ and (r.permisiuni is null or r.permisiuni && p_permisiuni)) as da
    from proba.reguli_membri r
  )
  select m.tabel, k.masura, case when k.voie then k.al_proprietarului else k.al_strainului end, k.gasit
  from proba.rulari m
  join proba.rulari o on o.rulare = p_rulare and o.persona = p_proprietar and o.tabel = m.tabel
  join proba.rulari s on s.rulare = p_rulare and s.persona = p_strain and s.tabel = m.tabel
  cross join lateral (
    select coalesce((select d.da from deschis d where d.tabel = m.tabel and d.comanda = 'select'), false) as citeste
  ) c
  cross join lateral (values
    ('vede_magazin', c.citeste, m.vede_magazin::text, o.vede_magazin::text, s.vede_magazin::text),
    ('modifica', c.citeste and coalesce((select d.da from deschis d where d.tabel = m.tabel and d.comanda = 'update'), false), m.modifica, o.modifica, s.modifica),
    ('sterge', c.citeste and coalesce((select d.da from deschis d where d.tabel = m.tabel and d.comanda = 'delete'), false), m.sterge, o.sterge, s.sterge),
    ('adauga', coalesce((select d.da from deschis d where d.tabel = m.tabel and d.comanda = 'insert'), false), m.adauga, o.adauga, s.adauga)
  ) k(masura, voie, gasit, al_proprietarului, al_strainului)
  where m.rulare = p_rulare and m.persona = p_membru
    and o.vede_magazin is not null
    and k.gasit is distinct from (case when k.voie then k.al_proprietarului else k.al_strainului end)
  order by 1, 2
$m$;

revoke all on function proba.matrice(text, text, text, text, text[], boolean) from public, anon, authenticated;
revoke all on proba.reguli_membri from public, anon, authenticated;
