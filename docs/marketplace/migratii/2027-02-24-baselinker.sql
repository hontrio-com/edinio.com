-- ═══════════════════════════════════════════════════════════════════════════
-- BASELINKER: CONFIGURAREA, LEGATURILE PRODUSELOR, COMENZILE TRIMISE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ MIGRATIE IN ASTEPTARE. Sta in `docs/marketplace/migratii/` pana la lansare, ca si cea pentru Okazii si Altex
-- (`2027-02-23-okazii-si-altex.sql`, care se aplica INAINTEA ei). Vezi `docs/marketplace/BASELINKER.md`.
--
-- BaseLinker e hubul de operatiuni al comerciantului (ca easySales): comenzile vitrinei pleaca acolo, unde se fac
-- AWB-ul si factura, iar starea, AWB-ul si factura se intorc; stocul produselor legate (dupa SKU sau EAN) urmeaza
-- catalogul BaseLinker.
--
-- ⚠ TOTUL E ADITIV: o coloana noua, doua tabele noi, doua declansatoare noi pe `orders` si doua functii existente
-- aduse la zi PESTE CORPUL DIN PRODUCTIE (harta coloanelor din setari si anularea din contul cumparatorului), cu
-- oprire daca forma nu e cea asteptata.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. CONFIGURAREA (tokenul se cripteaza in repaus)
-- ═══════════════════════════════════════════════════════════════════════════

alter table privat.store_settings
  add column if not exists baselinker_config jsonb default '{}'::jsonb not null;

comment on column privat.store_settings.baselinker_config is
  'Integrarea BaseLinker: tokenul API (criptat), catalogul, depozitul, sursa si starile comenzilor, harta starilor, comutatoarele, marcajele.';

insert into privat.campuri_secrete (coloana, cale) values
  ('baselinker_config', 'token')
on conflict do nothing;

select privat.reconstruieste_store_settings();
select privat.reconstruieste_store_settings_upd();

/* Cine schimba coloana din browser: ca la celelalte integrari, `integrari.administreaza`. */
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('privat.setari_permisiunile_coloanei(text)'::regprocedure);
  if position('''baselinker_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''baselinker_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''baselinker_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. LEGATURILE: un produs (sau o combinatie) Edinio = un produs (sau o varianta) din catalogul BaseLinker
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ IDENTITATEA COMBINATIEI e cea stabila (`uid`-ul ei sau amprenta titlului), ca la Okazii si Pepita: o varianta
-- redenumita ramane legata. `combinatie` (titlul) e doar pentru ecran si pentru scrierea stocului.

create table if not exists public.baselinker_legaturi (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  identitate text not null default '',
  combinatie text not null default '',
  bl_product_id bigint not null,
  -- 0 = produs fara variante la ei.
  bl_variant_id bigint not null default 0,
  sku text,
  ean text,
  legat_prin text not null default 'sku' check (legat_prin in ('sku', 'ean', 'manual')),
  -- Ultimul disponibil citit la ei si ultimul stoc scris in Edinio din el.
  stoc_bl integer,
  stoc_aplicat integer,
  citit_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, product_id, identitate)
);

comment on table public.baselinker_legaturi is
  'Legatura dintre un produs (sau o combinatie) Edinio si produsul (sau varianta) din catalogul BaseLinker, dupa SKU sau EAN.';

create index if not exists baselinker_legaturi_bl_idx on public.baselinker_legaturi (business_id, bl_product_id, bl_variant_id);
create index if not exists baselinker_legaturi_produs_idx on public.baselinker_legaturi (product_id);
-- Citirea tuturor legaturilor unui magazin, pe pagini (`id > ultimul`), la fiecare trecere a stocului.
create index if not exists baselinker_legaturi_pagini_idx on public.baselinker_legaturi (business_id, id);

alter table public.baselinker_legaturi enable row level security;
drop policy if exists owner_select_baselinker_legaturi on public.baselinker_legaturi;
create policy owner_select_baselinker_legaturi on public.baselinker_legaturi
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. COMENZILE TRIMISE IN BASELINKER
-- ═══════════════════════════════════════════════════════════════════════════
--
--   asteapta_plata  plata online/transfer neincasata: nu pleaca (o automatizare de-a lor ar emite AWB pe bani lipsa);
--   de_trimis       gata de plecare; in_curs: cererea a plecat si raspunsul nu e sigur (se cauta comanda inainte de
--                   a o retrimite); trimisa: are `bl_order_id`; eroare: refuzata, cu motivul scris;
--   inchisa         trimisa, ajunsa la ei intr-o stare finala (livrata sau anulata): iese din recitirea periodica, ca
--                   sa nu ardem cota de 100 de cereri pe minut pe comenzi terminate (jurnalul o mai prinde, daca se schimba);
--   preluata        omul a luat-o inapoi in Edinio; anulata: anulata in Edinio inainte sa plece.

create table if not exists public.baselinker_comenzi (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  bl_order_id bigint,
  stare text not null default 'de_trimis'
    check (stare in ('asteapta_plata', 'de_trimis', 'in_curs', 'trimisa', 'inchisa', 'eroare', 'preluata', 'anulata')),
  incercari integer not null default 0,
  cautari integer not null default 0,
  eroare text,
  in_curs_la timestamp with time zone,
  trimisa_la timestamp with time zone,
  status_bl integer,
  awb text,
  curier text,
  tracking_url text,
  factura_nr text,
  factura_id bigint,
  ultima_citire timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, order_id)
);

comment on table public.baselinker_comenzi is
  'Comenzile vitrinei trimise in BaseLinker: starea trimiterii, comanda de la ei, starea, AWB-ul si factura citite inapoi.';

create unique index if not exists baselinker_comenzi_bl_idx on public.baselinker_comenzi (business_id, bl_order_id) where bl_order_id is not null;
create index if not exists baselinker_comenzi_de_lucru_idx on public.baselinker_comenzi (business_id, creat_la) where stare in ('de_trimis', 'in_curs');
create index if not exists baselinker_comenzi_deschise_idx on public.baselinker_comenzi (business_id, ultima_citire) where stare = 'trimisa';
create index if not exists baselinker_comenzi_comanda_idx on public.baselinker_comenzi (order_id) where order_id is not null;
-- Starile pe magazin: ce n-a ajuns la ei (stocul, la cinci minute), cele trimise de curand, numaratorile din panou.
create index if not exists baselinker_comenzi_stare_idx on public.baselinker_comenzi (business_id, stare, trimisa_la);

alter table public.baselinker_comenzi enable row level security;
drop policy if exists owner_select_baselinker_comenzi on public.baselinker_comenzi;
create policy owner_select_baselinker_comenzi on public.baselinker_comenzi
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. STAMPILA LA PLASARE: comanda vitrinei se proceseaza in BaseLinker
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ LA INSERARE, IN BAZA, ca la easySales: din clipa in care comanda exista, portile Edinio (AWB-ul si factura
-- proprii, starea din selector) stiu ca nu e a lor. Pusa din cod, dupa inserare, o automatizare grabita (facturarea
-- automata la plata) ar fi apucat sa emita un al doilea document.
--
-- ⚠ NUMELE DECLANSATORULUI E ALES DINADINS („hub_...”, dupa „easysales_...” in ordinea alfabetica, cea in care
-- Postgres le porneste): stampila easySales e deja pusa cand se uita acesta, deci o comanda nu ajunge in doua huburi.

create or replace function public.baselinker_se_stampileaza(p_business uuid, p_order_source jsonb, p_items jsonb)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public', 'privat', 'pg_temp'
as $function$
declare
  v_cfg jsonb;
begin
  if jsonb_typeof(p_order_source) = 'object' then
    if jsonb_typeof(p_order_source -> 'marketplace') = 'string' and btrim(p_order_source ->> 'marketplace') <> '' then
      return false;
    end if;
    if p_order_source ? 'easysales' then
      return false;
    end if;
  end if;

  select s.baselinker_config into v_cfg from privat.store_settings s where s.business_id = p_business;
  if not found then
    return false;
  end if;
  if coalesce(v_cfg ->> 'connected', '') <> 'true' or coalesce(v_cfg ->> 'comenzi_active', '') <> 'true'
     or coalesce(v_cfg ->> 'needs_reconnect', '') = 'true' then
    return false;
  end if;

  /* Fisierele de personalizare raman in Edinio: operatorul din BaseLinker nu le-ar avea. */
  if exists (
    select 1
      from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) li(linie)
     cross join lateral jsonb_each(case when jsonb_typeof(li.linie -> 'customization') = 'object'
                                        then li.linie -> 'customization' else '{}'::jsonb end) e(cheie, intrare)
     where jsonb_typeof(e.intrare) = 'object'
       and (coalesce(e.intrare ->> 'type', '') in ('image', 'fisier')
            or jsonb_typeof(e.intrare -> 'value') = 'array'
            or coalesce(e.intrare ->> 'value', '') ~* '^(https?://|products/customizations/)')
  ) then
    return false;
  end if;
  return true;
end;
$function$;

create or replace function public.baselinker_stampileaza_comanda()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'privat', 'pg_temp'
as $function$
begin
  /* O cheie venita din afara (vitrina, import) nu se crede: stampila o pune numai baza. */
  if new.order_source is not null and jsonb_typeof(new.order_source) = 'object' and new.order_source ? 'baselinker' then
    new.order_source := new.order_source - 'baselinker';
  end if;
  if public.baselinker_se_stampileaza(new.business_id, new.order_source, new.items) then
    new.order_source := coalesce(case when jsonb_typeof(new.order_source) = 'object' then new.order_source end, '{}'::jsonb)
      || jsonb_build_object('baselinker', jsonb_build_object('stapan', 'baselinker', 'v', 1));
  end if;
  return new;
exception when others then
  raise warning 'baselinker_stampileaza_comanda: %', sqlerrm;
  return new;
end;
$function$;

/*
 * Evidenta trimiterii, tinuta la zi cu comanda: plata incasata o elibereaza, anularea INAINTE de plecare o opreste.
 * ⚠ NU COBOARA niciodata o comanda deja trimisa: dupa plecare, starea vine din BaseLinker.
 */
create or replace function public.baselinker_marcheaza_comanda()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_ramburs boolean;
begin
  if coalesce(new.order_source -> 'baselinker' ->> 'stapan', '') <> 'baselinker' then
    return null;
  end if;
  v_ramburs := coalesce(nullif(lower(btrim(new.payment_method)), ''), 'cash_on_delivery') in ('cash_on_delivery', 'ramburs');

  if tg_op = 'INSERT' then
    insert into public.baselinker_comenzi (business_id, order_id, stare)
    values (new.business_id, new.id,
            case when not v_ramburs and coalesce(new.payment_status, '') <> 'paid' then 'asteapta_plata' else 'de_trimis' end)
    on conflict (business_id, order_id) do nothing;
    return null;
  end if;

  /* Anulata inainte de plecare (si refuzata, dar netrimisa niciodata): nu mai pleaca. */
  if new.status in ('cancelled', 'refunded') then
    update public.baselinker_comenzi set stare = 'anulata', actualizat_la = now()
     where business_id = new.business_id and order_id = new.id
       and (stare in ('asteapta_plata', 'de_trimis') or (stare = 'eroare' and bl_order_id is null));
  elsif coalesce(new.payment_status, '') = 'paid' and coalesce(old.payment_status, '') <> 'paid' then
    update public.baselinker_comenzi set stare = 'de_trimis', actualizat_la = now()
     where business_id = new.business_id and order_id = new.id and stare = 'asteapta_plata';
  end if;
  return null;
exception when others then
  raise warning 'baselinker_marcheaza_comanda (%): %', new.id, sqlerrm;
  return null;
end;
$function$;

revoke execute on function public.baselinker_se_stampileaza(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.baselinker_stampileaza_comanda() from public, anon, authenticated;
revoke execute on function public.baselinker_marcheaza_comanda() from public, anon, authenticated;
grant execute on function public.baselinker_se_stampileaza(uuid, jsonb, jsonb) to service_role;
grant execute on function public.baselinker_stampileaza_comanda() to service_role;
grant execute on function public.baselinker_marcheaza_comanda() to service_role;

drop trigger if exists hub_baselinker_stampileaza on public.orders;
create trigger hub_baselinker_stampileaza before insert on public.orders
  for each row execute function public.baselinker_stampileaza_comanda();

drop trigger if exists hub_baselinker_marcheaza on public.orders;
create trigger hub_baselinker_marcheaza after insert or update of status, payment_status on public.orders
  for each row execute function public.baselinker_marcheaza_comanda();

-- ═══════════════════════════════════════════════════════════════════════════
-- 4b. STAPANUL COMENZII, SCHIMBAT DE OM
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ INTR-O SINGURA TRANZACTIE, cu randurile incuiate: stampila de pe comanda si evidenta trimiterii se schimba
-- impreuna. Scrise separat din cod, o cadere intre ele ar fi lasat o comanda „a Edinio” care tot pleca in BaseLinker,
-- sau una „a lor” pe care n-o mai trimitea nimeni.

/*
 * „Preia in Edinio”: stampila devine `stapan: edinio`, evidenta `preluata`. Numai din starile date de apelant
 * (compare-and-set): hotararea luata pe o stare nu se aplica peste alta, schimbata intre timp de cron.
 */
create or replace function public.baselinker_preia_in_edinio(p_business uuid, p_order uuid, p_stari text[])
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_stare text;
begin
  select b.stare into v_stare
    from public.baselinker_comenzi b
   where b.business_id = p_business and b.order_id = p_order
     for update;
  if not found then
    return 'negasita';
  end if;
  if not (v_stare = any (coalesce(p_stari, '{}'::text[]))) then
    return 'stare';
  end if;
  update public.orders
     set order_source = jsonb_set(order_source, '{baselinker,stapan}', '"edinio"'::jsonb, true)
   where id = p_order and business_id = p_business
     and jsonb_typeof(order_source -> 'baselinker') = 'object';
  if not found then
    return 'negasita';
  end if;
  update public.baselinker_comenzi set stare = 'preluata', in_curs_la = null, actualizat_la = now()
   where business_id = p_business and order_id = p_order;
  return 'preluata';
end;
$function$;

/*
 * „Trimite in BaseLinker” o comanda existenta: una plasata inainte de pornirea trimiterii, sau una preluata in Edinio
 * si trimisa inapoi. Aceleasi conditii ca la plasare (`baselinker_se_stampileaza`), plus: comanda e inca deschisa.
 * ⚠ Factura si AWB-ul din Edinio le verifica apelantul (stau in zeci de coloane); aici, numai ce tine de stampila.
 */
create or replace function public.baselinker_stampileaza_existenta(p_business uuid, p_order uuid)
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'privat', 'pg_temp'
as $function$
declare
  v_o record;
  v_sursa jsonb;
  v_stare text;
begin
  select o.status, o.payment_status, o.payment_method, o.order_source, o.items into v_o
    from public.orders o
   where o.id = p_order and o.business_id = p_business
     for update;
  if not found then
    return 'negasita';
  end if;
  if coalesce(v_o.status, '') not in ('pending', 'confirmed', 'processing') then
    return 'inchisa';
  end if;
  v_sursa := case when jsonb_typeof(v_o.order_source) = 'object' then v_o.order_source else '{}'::jsonb end;
  if jsonb_typeof(v_sursa -> 'baselinker') = 'object' and coalesce(v_sursa -> 'baselinker' ->> 'stapan', '') = 'baselinker' then
    return 'deja';
  end if;
  /* Conditiile de la plasare se judeca fara stampila veche (o comanda preluata are inca cheia `baselinker`). */
  if not public.baselinker_se_stampileaza(p_business, v_sursa - 'baselinker', v_o.items) then
    return 'refuzata';
  end if;
  v_stare := case
    when coalesce(nullif(lower(btrim(v_o.payment_method)), ''), 'cash_on_delivery') not in ('cash_on_delivery', 'ramburs')
         and coalesce(v_o.payment_status, '') <> 'paid' then 'asteapta_plata'
    else 'de_trimis' end;
  update public.orders
     set order_source = v_sursa || jsonb_build_object('baselinker', jsonb_build_object('stapan', 'baselinker', 'v', 1))
   where id = p_order and business_id = p_business;
  insert into public.baselinker_comenzi (business_id, order_id, stare)
  values (p_business, p_order, v_stare)
  on conflict (business_id, order_id) do update
     set stare = excluded.stare, bl_order_id = null, eroare = null, incercari = 0, cautari = 0, in_curs_la = null,
         trimisa_la = null, status_bl = null, awb = null, curier = null, tracking_url = null, factura_nr = null,
         factura_id = null, ultima_citire = null, actualizat_la = now();
  return 'stampilata';
end;
$function$;

revoke execute on function public.baselinker_preia_in_edinio(uuid, uuid, text[]) from public, anon, authenticated;
revoke execute on function public.baselinker_stampileaza_existenta(uuid, uuid) from public, anon, authenticated;
grant execute on function public.baselinker_preia_in_edinio(uuid, uuid, text[]) to service_role;
grant execute on function public.baselinker_stampileaza_existenta(uuid, uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. ANULAREA DIN CONTUL CUMPARATORULUI: comanda procesata in BaseLinker nu se anuleaza de acolo
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ PESTE CORPUL DIN PRODUCTIE, un singur rand: aceeasi regula ca la easySales („procesata-extern”). Anularea o face
-- comerciantul, cu butonul din Edinio, care anuleaza intai la ei.

do $$
declare
  v_def text;
  v_vechi constant text := 'coalesce((o.order_source -> ''easysales'' ->> ''stapan'') = ''easysales'', false) as es';
  v_nou constant text := '(coalesce((o.order_source -> ''easysales'' ->> ''stapan'') = ''easysales'', false)'
    || ' or coalesce((o.order_source -> ''baselinker'' ->> ''stapan'') = ''baselinker'', false)) as es';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'cont_anuleaza_comanda';
  if v_def is null then
    raise exception 'cont_anuleaza_comanda lipseste; nu s-a schimbat nimic';
  end if;
  if position('''baselinker''' in v_def) = 0 then
    if position(v_vechi in v_def) = 0 then
      raise exception 'cont_anuleaza_comanda nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute replace(v_def, v_vechi, v_nou);
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. CONTUL CUMPARATORULUI: AWB-ul comenzii procesate in BaseLinker
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ PESTE CORPUL DIN PRODUCTIE, ca la easySales: inca un rand in lista AWB-urilor din `cont_comanda_mea`, citit din
-- `baselinker_comenzi` cat comanda e trimisa (sau inchisa) la ei. Curierul real e numele modulului lor
-- (`delivery_package_module` / `courier_other_name`), tradus in cod (`curierulReal`). Adresa lor de urmarire NU se da
-- cumparatorului (nu e dovedita publica), la fel ca la easySales. Campurile raman sub poarta vederii (`case when
-- l.vedere = 'intreaga'`): se schimba doar lista din care se alege AWB-ul.

do $$
declare
  v_def text;
  v_join_vechi constant text := ') es on true';
  v_join_nou constant text := ') es on true
  /* BaseLinker: AWB-ul citit de la ei, cat comanda e trimisa (sau inchisa) acolo. */
  left join lateral (
    select b.awb, b.curier, b.actualizat_la
      from public.baselinker_comenzi b
     where b.order_id = o.id and b.business_id = o.business_id
       and b.stare in (''trimisa'', ''inchisa'') and b.awb is not null
     limit 1
  ) bl on true';
  v_rand_vechi constant text := '(''easysales'', es.awb_viu, null::text, es.awb_la, es.awb_curier),';
  v_rand_nou constant text := '(''easysales'', es.awb_viu, null::text, es.awb_la, es.awb_curier),
        (''baselinker'', bl.awb, null::text, bl.actualizat_la, bl.curier),';
begin
  v_def := pg_get_functiondef('public.cont_comanda_mea(uuid, uuid, uuid)'::regprocedure);
  if position('baselinker_comenzi' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_join_vechi, ''))) / length(v_join_vechi) <> 1
       or (length(v_def) - length(replace(v_def, v_rand_vechi, ''))) / length(v_rand_vechi) <> 1 then
      raise exception 'cont_comanda_mea nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute replace(replace(v_def, v_join_vechi, v_join_nou), v_rand_vechi, v_rand_nou);
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. REGULILE MEMBRILOR
-- ═══════════════════════════════════════════════════════════════════════════

select privat.pune_regula_membri('public.baselinker_legaturi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.baselinker_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. DREPTURILE PE TABELE: numai serverul scrie (ca la Okazii si Altex, ca la easySales)
-- ═══════════════════════════════════════════════════════════════════════════

revoke all on table public.baselinker_legaturi, public.baselinker_comenzi from anon, authenticated;
grant select on table public.baselinker_legaturi, public.baselinker_comenzi to authenticated;

commit;

notify pgrst, 'reload schema';
