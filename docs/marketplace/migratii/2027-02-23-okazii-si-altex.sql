-- ═══════════════════════════════════════════════════════════════════════════
-- OKAZII.RO SI ALTEX: CONFIGURAREA, EVIDENTA SI COADA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ MIGRATIE IN ASTEPTARE. Sta in `docs/marketplace/migratii/` pana la lansare: se aplica intai pe baza DEMO,
-- iar in productie numai la cererea proprietarului, INAINTEA codului care o foloseste (vezi
-- `docs/marketplace/OKAZII-ALTEX.md`, „Lansarea”). Dupa aplicarea in productie se muta in `migrations/` si se
-- regenereaza schema de referinta.
--
-- Doua marketplace-uri care nu seamana intre ele:
--
--   Okazii.ro : produsele pleaca printr-un FEED XML pe care il citesc ei de la o adresa a noastra (manualul lor de
--               import XML). Comenzile, AWB-ul, factura si livrarea prin Okazii merg prin API-ul v2
--               (`https://api.okazii.ro/v2`, cheie Bearer). Deci aici nu exista coada: exista o evidenta a
--               produselor alese si una a comenzilor.
--   Altex     : totul prin API-ul v2.0 (`https://marketplace.altex.ro/v2.0`, semnatura SHA-512): produs + oferta,
--               aprobare la ei, stoc, comenzi cu statusuri pe care le schimba VANZATORUL, factura, AWB, retururi.
--               Deci aici exista coada, cu acelasi tipar ca la celelalte marketplace-uri (generatie, revendicare,
--               asteptare crescatoare, abandon fara stergere).
--
-- ⚠ Totul e ADITIV: coloane noi, tabele noi, o functie adusa la zi (`revendica_din_coada`, lista permisa) si un
-- declansator nou pe `products`. Nimic din ce exista nu se scoate si nu isi schimba intelesul.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. CONFIGURAREA (cheile se cripteaza in repaus)
-- ═══════════════════════════════════════════════════════════════════════════

alter table privat.store_settings
  add column if not exists okazii_config jsonb default '{}'::jsonb not null;
alter table privat.store_settings
  add column if not exists altex_config jsonb default '{}'::jsonb not null;

comment on column privat.store_settings.okazii_config is
  'Integrarea Okazii.ro: cheia API (criptata), cheia feedului (criptata) si amprenta ei, setarile feedului, marcajele comenzilor.';
comment on column privat.store_settings.altex_config is
  'Integrarea Altex: cheia publica, cheia privata (criptata), cheia adresei de aprobari (criptata), harta categoriilor, setarile ofertelor, marcajele.';

/*
 * ⚠ AMPRENTELE NU SE CRIPTEAZA, dinadins: dupa ele se recunoaste cheia din adresa fara sa se decripteze nimic la
 * fiecare cerere, iar o amprenta (SHA-256) nu da nimanui cheia.
 */
insert into privat.campuri_secrete (coloana, cale) values
  ('okazii_config', 'api_key'),
  ('okazii_config', 'feed_token'),
  ('altex_config', 'private_key'),
  ('altex_config', 'callback_token')
on conflict do nothing;

select privat.reconstruieste_store_settings();
select privat.reconstruieste_store_settings_upd();

/*
 * Cine are voie sa schimbe cele doua coloane din browser: ca la celelalte integrari, `integrari.administreaza`.
 * Ecranele noastre scriu oricum prin server, dupa poarta; regula de aici tine harta din baza la zi cu codul. La
 * lansare, `npm run roluri-baza -- --sql` reface functia din cod, cu aceleasi doua randuri.
 */
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('privat.setari_permisiunile_coloanei(text)'::regprocedure);
  if position('''okazii_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''altex_config'' then array[''integrari.administreaza'']\n'
        || E'    when ''okazii_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''okazii_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. OKAZII: PRODUSELE ALESE PENTRU FEED
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ RANDUL EXISTA DOAR CAND SE ABATE DE LA REGULA. Modul din configurare („toate produsele active” sau „doar cele
-- alese”) da regula, iar tabela tine exceptiile si suprascrierile, ca la Pepita.

create table if not exists public.okazii_listari (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  inclus boolean not null default true,
  safety_stock integer check (safety_stock is null or safety_stock >= 0),
  pret_override numeric(10,2) check (pret_override is null or pret_override > 0),
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, product_id)
);

comment on table public.okazii_listari is
  'Abaterile de la regula generala a feedului Okazii: ce produs intra sau iese, cu pretul si stocul de siguranta proprii.';

create index if not exists okazii_listari_incluse_idx on public.okazii_listari (business_id, product_id) where inclus;
create index if not exists okazii_listari_produs_idx on public.okazii_listari (product_id);

alter table public.okazii_listari enable row level security;
drop policy if exists owner_select_okazii_listari on public.okazii_listari;
create policy owner_select_okazii_listari on public.okazii_listari
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. OKAZII: COMENZILE CITITE PRIN API
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ CHEIA UNICA (magazin, id Okazii) E IDEMPOTENTA: o comanda recitita la fiecare trecere nu face a doua comanda.
-- Iar consumul de stoc atarna de `orders.stoc_marketplace_la`, ca la celelalte marketplace-uri.
--
-- ⚠ `rezumat` NU are date personale (nume, telefon, adresa, email): ele stau pe comanda, unde le cere treaba, si se
-- sterg cu ea. `raw` (cu tot cu ele) se pastreaza NUMAI cat comanda e parcata, ca sa se poata relua din el.

create table if not exists public.okazii_comenzi (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  okazii_order_id bigint not null,
  stare text not null default 'importata' check (stare in ('importata', 'carantina', 'parcata')),
  motiv text,
  rezumat jsonb not null default '{}'::jsonb,
  actualizat_la_ei timestamp with time zone,
  gdl boolean not null default false,
  raw jsonb,
  ingest_eroare text,
  -- AWB-ul curierului propriu, trimis la ei (`PUT /order_awbs/{id}`).
  awb_trimis text,
  awb_curier text,
  awb_trimis_la timestamp with time zone,
  awb_eroare text,
  awb_incercari integer not null default 0,
  -- Factura, urcata la ei (`POST /export_order_invoices/{id}`).
  factura_trimisa text,
  factura_trimisa_la timestamp with time zone,
  factura_eroare text,
  factura_incercari integer not null default 0,
  -- AWB-ul facut prin Okazii (livrarea prin Okazii, `POST /order_awb_gdls`).
  gdl_cod text,
  gdl_awb text,
  gdl_creat_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, okazii_order_id)
);

comment on table public.okazii_comenzi is
  'Comenzile Okazii citite prin API. Cheia unica (magazin, id Okazii) e idempotenta; `rezumat` e fara date personale.';

create index if not exists okazii_comenzi_recente_idx on public.okazii_comenzi (business_id, creat_la desc);
create index if not exists okazii_comenzi_comanda_idx on public.okazii_comenzi (order_id) where order_id is not null;
create index if not exists okazii_comenzi_problema_idx on public.okazii_comenzi (business_id, creat_la desc) where stare <> 'importata';

alter table public.okazii_comenzi enable row level security;
drop policy if exists owner_select_okazii_comenzi on public.okazii_comenzi;
create policy owner_select_okazii_comenzi on public.okazii_comenzi
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. ALTEX: PRODUSELE ALESE, CU CATEGORIA SI ATRIBUTELE LOR
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Un rand = comerciantul a cerut ca produsul sa plece pe Altex. Categoria si setul de atribute se iau din harta
-- categoriilor (din `altex_config`), iar aici stau numai alegerile facute pe produs.

create table if not exists public.altex_produse (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  inclus boolean not null default true,
  categorie_id integer,
  set_atribute_id integer,
  -- Valorile alese de om, pe codul atributului Altex: id-ul valorii, lista de id-uri sau textul.
  atribute jsonb not null default '{}'::jsonb,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, product_id)
);

comment on table public.altex_produse is
  'Produsele alese pentru Altex, cu categoria, setul de atribute si valorile alese pe produs.';

create index if not exists altex_produse_incluse_idx on public.altex_produse (business_id, product_id) where inclus;
create index if not exists altex_produse_produs_idx on public.altex_produse (product_id);

alter table public.altex_produse enable row level security;
drop policy if exists owner_select_altex_produse on public.altex_produse;
create policy owner_select_altex_produse on public.altex_produse
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. ALTEX: OFERTELE (cate una pe produs simplu sau pe combinatie)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ `product_id` E `on delete set null`, nu `cascade`: oferta a plecat deja la ei si trebuie RETRASA cand produsul
-- se sterge la noi. Stearsa odata cu produsul, ar fi ramas activa la Altex, cu stocul vechi, si ar fi primit comenzi
-- pentru marfa care nu mai exista. Declansatorul de mai jos o marcheaza `de_retras` inainte de stergere.

create table if not exists public.altex_oferte (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  -- Titlul combinatiei, sau '' la produsul simplu.
  combinatie text not null default '',
  -- `seller_product_code`, unic pe magazin (max 50 la ei).
  cod_vanzator text not null check (char_length(cod_vanzator) between 1 and 50),
  altex_product_id text,
  altex_offer_id bigint,
  ean text,
  stare text not null default 'ciorna'
    check (stare in ('ciorna', 'trimis', 'in_aprobare', 'aprobat', 'respins', 'eroare', 'retras')),
  aprobare integer,
  motive_respingere jsonb not null default '[]'::jsonb,
  eroare text,
  status_oferta integer,
  pret_trimis numeric(12,2),
  stoc_trimis integer,
  amprenta_continut text,
  amprenta_oferta text,
  de_retras boolean not null default false,
  ultima_trimitere timestamp with time zone,
  ultima_citire timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, cod_vanzator)
);

comment on table public.altex_oferte is
  'Ofertele Altex: legatura dintre un produs (sau o combinatie) si produsul/oferta de la ei, cu starea aprobarii.';

create index if not exists altex_oferte_produs_idx on public.altex_oferte (product_id);
create index if not exists altex_oferte_stare_idx on public.altex_oferte (business_id, stare);
create index if not exists altex_oferte_oferta_idx on public.altex_oferte (business_id, altex_offer_id) where altex_offer_id is not null;
create index if not exists altex_oferte_produs_altex_idx on public.altex_oferte (business_id, altex_product_id) where altex_product_id is not null;
create index if not exists altex_oferte_de_retras_idx on public.altex_oferte (business_id) where de_retras;

alter table public.altex_oferte enable row level security;
drop policy if exists owner_select_altex_oferte on public.altex_oferte;
create policy owner_select_altex_oferte on public.altex_oferte
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. ALTEX: COADA (acelasi tipar ca celelalte cozi de marketplace)
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.altex_sync_queue (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  offer_id text not null,
  op text not null default 'oferta' check (op in ('publicare', 'oferta', 'stoc', 'continut', 'retragere')),
  attempts integer not null default 0,
  pauze integer not null default 0,
  last_error text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint not null default 5,
  generation bigint not null default 1,
  unique (business_id, offer_id, op)
);

comment on table public.altex_sync_queue is
  'Coada Altex: ce a schimbat comerciantul si inca n-a plecat. Revendicare cu termen, generatie, asteptare crescatoare.';

create index if not exists altex_sync_queue_created_idx on public.altex_sync_queue (created_at);
create index if not exists altex_sync_queue_ordine_idx on public.altex_sync_queue (prioritate, created_at);
create index if not exists altex_sync_queue_product_idx on public.altex_sync_queue (product_id);
create index if not exists altex_sync_queue_revendicat_idx on public.altex_sync_queue (revendicat_pana, created_at);

drop trigger if exists trg_generatie on public.altex_sync_queue;
create trigger trg_generatie before update on public.altex_sync_queue
  for each row execute function public.trg_generatia_cozii();

alter table public.altex_sync_queue enable row level security;
drop policy if exists owner_select_altex_sync_queue on public.altex_sync_queue;
create policy owner_select_altex_sync_queue on public.altex_sync_queue
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

/* ⚠ Coada noua intra in lista permisa a revendicarii; restul functiei ramane identic. */
create or replace function public.revendica_din_coada(p_coada text, p_limita integer default 50, p_lease interval default '00:05:00'::interval)
 returns setof jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_permise constant text[] := array[
    'gmc_sync_queue', 'olx_sync_queue', 'trendyol_sync_queue', 'aboutyou_sync_queue',
    'emag_sync_queue', 'easysales_sync_queue', 'altex_sync_queue'];
begin
  /*
   * Ia randuri din coada SI LE INCUIE, ca doua rulari sa nu apuce aceleasi.
   *
   * `for update skip locked` face ca al doilea lucrator sa treaca peste ce e
   * incuiat, in loc sa astepte. `revendicat_pana` e a doua plasa: daca un
   * lucrator moare la mijloc, lacatul dispare odata cu tranzactia, dar marcajul
   * tine randul deoparte cinci minute.
   *
   * Numele tabelei se compune dinamic, deci trece printr-o lista PERMISA.
   *
   * ATENTIE: `as materialized` nu e decor. Cu subinterogarea inline in
   * `where id in (...)`, planificatorul o poate re-evalua in semi-join si LIMIT
   * isi pierde intelesul.
   *
   * ATENTIE: parantezele din jurul primei conditii sunt OBLIGATORII. Fara ele, and
   * leaga mai strans decat or, si orice rand nerevendicat ar fi trecut peste
   * asteptare si peste abandon.
   */
  if not (p_coada = any(v_permise)) then
    raise exception 'coada necunoscuta: %', p_coada;
  end if;

  return query execute format($f$
    with alese as materialized (
      select c.id from public.%I c
       where (c.revendicat_pana is null or c.revendicat_pana < now())
         and (c.next_retry_at is null or c.next_retry_at <= now())
         and c.abandonat_la is null
       order by c.prioritate, c.created_at
       limit $2
       for update skip locked)
    update public.%I q
       set revendicat_pana = now() + $1
      from alese a
     where q.id = a.id
    returning to_jsonb(q.*)
  $f$, p_coada, p_coada) using p_lease, p_limita;
end;
$function$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. ALTEX: ORICE SCHIMBARE A UNUI PRODUS ALES PLEACA IN COADA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ DECLANSATOR, NU CHEMARI DIN COD. Stocul se schimba din cel putin noua locuri (checkout, panou, importuri,
-- feeduri de stoc, retururi, comenzile celorlalte marketplace-uri). O chemare uitata intr-unul ar fi lasat la Altex
-- un stoc vechi, deci vanzari de marfa care nu mai e. Ca la easySales, declansatorul le prinde pe toate.
--
-- ⚠ E IEFTIN PENTRU PRODUSELE CARE NU SUNT PE ALTEX: o singura cautare pe index (`altex_produse_produs_idx`) si
-- iese. Numai produsele alese ajung la citirea configurarii si la coada.
--
-- ⚠ NU CADE NICIODATA SCRIEREA PRODUSULUI. O eroare aici se spune ca avertisment si atat: o salvare de produs
-- refuzata din cauza cozii Altex ar fi o paguba mai mare decat o miscare de stoc intarziata, pe care oricum o prinde
-- reconcilierea.

create or replace function public.altex_marcheaza_produsul()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_b   uuid;
  v_id  uuid;
  v_ops text[] := array[]::text[];
begin
  if tg_op = 'DELETE' then
    v_b := old.business_id;
    v_id := old.id;
  else
    v_b := new.business_id;
    v_id := new.id;
  end if;

  /*
   * ⚠⚠ LA STERGERE SE INTOARCE MEREU `old`. Declansatorul de stergere e `before`, iar acolo un `null` intors
   * ANULEAZA stergerea, fara nicio eroare: produsul ar ramane in catalog desi omul a apasat „Sterge”. Deci ramura de
   * stergere e prima si nu iese niciodata altfel. Proba: `altex/declansator.test.ts`.
   */
  if tg_op = 'DELETE' then
    begin
      /* Inainte ca legatura sa devina `null`: ofertele produsului se marcheaza de retras. */
      update public.altex_oferte set de_retras = true, actualizat_la = now()
       where product_id = v_id and business_id = v_b;
    exception when others then
      raise warning 'altex_marcheaza_produsul (stergere %): %', v_id, sqlerrm;
    end;
    return old;
  end if;

  if not exists (select 1 from public.altex_produse ap where ap.product_id = v_id and ap.business_id = v_b) then
    return null;
  end if;

  begin

    if not exists (
      select 1 from privat.store_settings s
       where s.business_id = v_b
         and coalesce(s.altex_config ->> 'connected', '') = 'true'
    ) then
      return null;
    end if;

    if new.stock_quantity is distinct from old.stock_quantity
       or new.track_inventory is distinct from old.track_inventory
       or new.is_active is distinct from old.is_active
       or public.easysales_variante_pe(new.page_sections, array['title', 'stock_quantity'])
          is distinct from public.easysales_variante_pe(old.page_sections, array['title', 'stock_quantity']) then
      v_ops := v_ops || 'stoc'::text;
    end if;
    if new.price is distinct from old.price
       or new.compare_at_price is distinct from old.compare_at_price
       or new.is_active is distinct from old.is_active
       or public.easysales_variante_pe(new.page_sections, array['title', 'price', 'compare_at_price'])
          is distinct from public.easysales_variante_pe(old.page_sections, array['title', 'price', 'compare_at_price']) then
      v_ops := v_ops || 'oferta'::text;
    end if;
    if new.name is distinct from old.name
       or new.description is distinct from old.description
       or new.images is distinct from old.images
       or (new.page_sections -> 'google') is distinct from (old.page_sections -> 'google')
       or (new.page_sections -> 'specifications') is distinct from (old.page_sections -> 'specifications') then
      v_ops := v_ops || 'continut'::text;
    end if;

    if cardinality(v_ops) > 0 then
      insert into public.altex_sync_queue as q (business_id, product_id, offer_id, op, prioritate)
      select v_b, v_id, v_id::text, o.op,
             (case o.op when 'stoc' then 3 when 'oferta' then 4 else 5 end)::smallint
        from unnest(v_ops) as o(op)
      on conflict (business_id, offer_id, op) do update
         set abandonat_la = null,
             attempts = 0,
             pauze = 0,
             next_retry_at = null,
             last_error = null,
             product_id = excluded.product_id,
             created_at = now();
    end if;
  exception when others then
    raise warning 'altex_marcheaza_produsul (%): %', v_id, sqlerrm;
  end;
  return null;
end;
$function$;

revoke execute on function public.altex_marcheaza_produsul() from public;
revoke execute on function public.altex_marcheaza_produsul() from anon;
revoke execute on function public.altex_marcheaza_produsul() from authenticated;
grant execute on function public.altex_marcheaza_produsul() to service_role;

/*
 * ⚠ DOUA DECLANSATOARE, fiindca stergerea cere `before`: dupa stergere, legatura ofertei spre produs e deja `null`
 * (`on delete set null`) si n-ar mai sti nimeni ce oferta trebuie retrasa.
 */
drop trigger if exists altex_marcheaza_produsul on public.products;
create trigger altex_marcheaza_produsul
  after update of name, description, price, compare_at_price, images, page_sections, is_active, track_inventory, stock_quantity
  on public.products for each row execute function public.altex_marcheaza_produsul();

drop trigger if exists altex_retrage_la_stergere on public.products;
create trigger altex_retrage_la_stergere
  before delete on public.products for each row execute function public.altex_marcheaza_produsul();

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. ALTEX: COMENZILE
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.altex_comenzi (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  altex_order_id bigint not null,
  cod_comanda text,
  status_la_ei integer,
  mod_plata integer,
  mod_livrare integer,
  -- Liniile lor, fara date personale: id-ul liniei, produsul, codul, cantitatea, starea, preturile, oferta.
  linii jsonb not null default '[]'::jsonb,
  facturi jsonb,
  awburi jsonb,
  stare text not null default 'importata' check (stare in ('importata', 'carantina', 'parcata')),
  motiv text,
  raw jsonb,
  ingest_eroare text,
  data_comenzii timestamp with time zone,
  ultima_citire timestamp with time zone,
  factura_urcata_la timestamp with time zone,
  factura_numar text,
  factura_eroare text,
  factura_incercari integer not null default 0,
  awb_urcat_la timestamp with time zone,
  awb_numar text,
  awb_eroare text,
  awb_incercari integer not null default 0,
  awb_generat_prin_altex boolean not null default false,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, altex_order_id)
);

comment on table public.altex_comenzi is
  'Comenzile Altex citite prin API. Cheia unica (magazin, id Altex) e idempotenta; liniile sunt fara date personale.';

create index if not exists altex_comenzi_recente_idx on public.altex_comenzi (business_id, creat_la desc);
create index if not exists altex_comenzi_comanda_idx on public.altex_comenzi (order_id) where order_id is not null;
create index if not exists altex_comenzi_problema_idx on public.altex_comenzi (business_id, creat_la desc) where stare <> 'importata';

alter table public.altex_comenzi enable row level security;
drop policy if exists owner_select_altex_comenzi on public.altex_comenzi;
create policy owner_select_altex_comenzi on public.altex_comenzi
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. ALTEX: RETURURILE (RMA)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ AICI STAU SI DATELE BANCARE ALE CLIENTULUI (IBAN, titular): le da Altex fiindca rambursarea o face vanzatorul.
-- De aceea citirea e doar pentru cine vede retururile, iar stergerea contului de client le sterge cu tot cu comanda.

create table if not exists public.altex_retururi (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  altex_rma_id bigint not null,
  altex_order_id bigint,
  status_la_ei integer,
  linii jsonb not null default '[]'::jsonb,
  client jsonb not null default '{}'::jsonb,
  creat_la_ei timestamp with time zone,
  factura_urcata_la timestamp with time zone,
  awb_numar text,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  unique (business_id, altex_rma_id)
);

comment on table public.altex_retururi is
  'Retururile Altex (RMA). `client` poarta datele pentru rambursare date de Altex (inclusiv IBAN).';

create index if not exists altex_retururi_recente_idx on public.altex_retururi (business_id, creat_la desc);
create index if not exists altex_retururi_comanda_idx on public.altex_retururi (order_id) where order_id is not null;

alter table public.altex_retururi enable row level security;
drop policy if exists owner_select_altex_retururi on public.altex_retururi;
create policy owner_select_altex_retururi on public.altex_retururi
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 10. ALTEX: NOMENCLATOARELE (categorii, seturi, atribute, curieri, locatii), tinute minte
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ PE MAGAZIN, nu globale: accesul la categorii e pe vanzator („403 No access on category”), deci ce vede un cont
-- nu e neaparat ce vede altul.

create table if not exists public.altex_nomenclator (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  fel text not null check (fel in ('categorii', 'seturi', 'atribute', 'curieri', 'locatii', 'regiuni')),
  cheie text not null default '',
  date jsonb not null default '[]'::jsonb,
  citit_la timestamp with time zone default now() not null,
  unique (business_id, fel, cheie)
);

comment on table public.altex_nomenclator is
  'Nomenclatoarele Altex citite pentru un magazin, ca panoul sa nu le ceara la fiecare deschidere.';

alter table public.altex_nomenclator enable row level security;
drop policy if exists owner_select_altex_nomenclator on public.altex_nomenclator;
create policy owner_select_altex_nomenclator on public.altex_nomenclator
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 11. REGISTRUL OPERATIILOR EXTERNE: AWB-ul facut prin Okazii si prin Altex trece prin el
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ Un AWB cerut de doua ori inseamna doua colete platite. `cuRegistru` tine cheia si raspunde `deja` la a doua
-- cerere, dar numai pentru furnizorii din lista de mai jos (`FurnizorOperatie` in cod, aceeasi lista).

alter table public.operatii_externe drop constraint if exists operatii_externe_furnizor_check;
alter table public.operatii_externe add constraint operatii_externe_furnizor_check CHECK ((furnizor = ANY (ARRAY[
  'cargus'::text, 'sameday'::text, 'fancourier'::text, 'dpd'::text, 'woot'::text, 'colete'::text, 'gls'::text,
  'pallex'::text, 'ecolet'::text, 'posta'::text, 'innoship'::text, 'packeta'::text, 'smartship'::text, 'shipo'::text,
  'fedex'::text, 'ups'::text, 'dhl'::text, 'curiera'::text, 'epacket'::text, 'smartbill'::text, 'oblio'::text,
  'fgo'::text, 'facturis'::text, 'factureaza'::text, 'easybill'::text, 'saga'::text, 'stripe'::text, 'netopia'::text,
  'ipay'::text, 'klarna'::text, 'revolut'::text, 'trendyol'::text, 'aboutyou'::text, 'olx'::text, 'gmc'::text,
  'emag'::text, 'okazii'::text, 'altex'::text, 'proba'::text])));

-- ═══════════════════════════════════════════════════════════════════════════
-- 12. COMENZILE CU AWB SAU FACTURA DE TRIMIS (o singura interogare, nu o plimbare prin toate comenzile)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ COLOANELE DE AWB sunt aceleasi ca in `emag/awb-propriu.ts` (`COLOANE_AWB`): orice curier propriu emis din
-- Edinio. Randul iese din lista cand AWB-ul s-a trimis, iar comanda modificata dupa trimitere intra din nou, ca un
-- AWB refacut (detasat si emis din nou) sa plece si el; codul compara numarul si nu retrimite acelasi.

create or replace function public.okazii_comenzi_cu_awb_de_trimis(p_business_id uuid, p_limita integer default 20)
 returns table (id uuid, order_id uuid, okazii_order_id bigint, awb_trimis text)
 language sql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select oc.id, oc.order_id, oc.okazii_order_id, oc.awb_trimis
    from public.okazii_comenzi oc
    join public.orders o on o.id = oc.order_id
   where oc.business_id = p_business_id
     and o.business_id = p_business_id
     and oc.gdl = false
     and oc.awb_incercari < 5
     and o.status not in ('cancelled', 'refunded')
     and coalesce(
           nullif(btrim(o.fan_courier_awb_number), ''), nullif(btrim(o.sameday_awb_number), ''),
           nullif(btrim(o.cargus_awb_number), ''), nullif(btrim(o.dpd_awb_number), ''),
           nullif(btrim(o.gls_awb_number), ''), nullif(btrim(o.dhl_awb_number), ''),
           nullif(btrim(o.fedex_awb_number), ''), nullif(btrim(o.ups_awb_number), ''),
           nullif(btrim(o.posta_awb_number), ''), nullif(btrim(o.pallex_awb_number), ''),
           nullif(btrim(o.ecolet_awb_number), ''), nullif(btrim(o.packeta_courier_number), ''),
           nullif(btrim(o.colete_awb_number), ''), nullif(btrim(o.woot_awb_number), ''),
           nullif(btrim(o.shipo_awb_number), ''), nullif(btrim(o.smartship_awb_number), ''),
           nullif(btrim(o.innoship_awb_number), ''), nullif(btrim(o.curiera_awb_number), ''),
           nullif(btrim(o.epacket_awb_number), ''), nullif(btrim(o.tracking_number), '')) is not null
     and (oc.awb_trimis is null or oc.awb_trimis_la is null or o.updated_at > oc.awb_trimis_la)
   order by oc.actualizat_la
   limit greatest(1, least(p_limita, 100));
$function$;

create or replace function public.okazii_comenzi_cu_factura_de_trimis(p_business_id uuid, p_limita integer default 20)
 returns table (id uuid, order_id uuid, okazii_order_id bigint, factura_trimisa text)
 language sql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select oc.id, oc.order_id, oc.okazii_order_id, oc.factura_trimisa
    from public.okazii_comenzi oc
    join public.orders o on o.id = oc.order_id
   where oc.business_id = p_business_id
     and o.business_id = p_business_id
     and oc.factura_incercari < 5
     and oc.factura_trimisa is null
     and (nullif(btrim(o.smartbill_invoice_number), '') is not null
          or nullif(btrim(o.oblio_invoice_number), '') is not null
          or nullif(btrim(o.fgo_invoice_number), '') is not null
          or nullif(btrim(o.facturis_invoice_number), '') is not null
          or nullif(btrim(o.factureaza_invoice_number), '') is not null
          or nullif(btrim(o.easybill_invoice_number), '') is not null)
   order by oc.actualizat_la
   limit greatest(1, least(p_limita, 100));
$function$;

create or replace function public.altex_comenzi_cu_awb_de_trimis(p_business_id uuid, p_limita integer default 20)
 returns table (id uuid, order_id uuid, altex_order_id bigint, awb_numar text)
 language sql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select ac.id, ac.order_id, ac.altex_order_id, ac.awb_numar
    from public.altex_comenzi ac
    join public.orders o on o.id = ac.order_id
   where ac.business_id = p_business_id
     and o.business_id = p_business_id
     and ac.awb_generat_prin_altex = false
     and ac.awb_incercari < 5
     and coalesce(ac.mod_livrare, 5) <> 4
     and o.status not in ('cancelled', 'refunded')
     and coalesce(
           nullif(btrim(o.fan_courier_awb_number), ''), nullif(btrim(o.sameday_awb_number), ''),
           nullif(btrim(o.cargus_awb_number), ''), nullif(btrim(o.dpd_awb_number), ''),
           nullif(btrim(o.gls_awb_number), ''), nullif(btrim(o.dhl_awb_number), ''),
           nullif(btrim(o.fedex_awb_number), ''), nullif(btrim(o.ups_awb_number), ''),
           nullif(btrim(o.posta_awb_number), ''), nullif(btrim(o.pallex_awb_number), ''),
           nullif(btrim(o.ecolet_awb_number), ''), nullif(btrim(o.packeta_courier_number), ''),
           nullif(btrim(o.colete_awb_number), ''), nullif(btrim(o.woot_awb_number), ''),
           nullif(btrim(o.shipo_awb_number), ''), nullif(btrim(o.smartship_awb_number), ''),
           nullif(btrim(o.innoship_awb_number), ''), nullif(btrim(o.curiera_awb_number), ''),
           nullif(btrim(o.epacket_awb_number), ''), nullif(btrim(o.tracking_number), '')) is not null
     and (ac.awb_numar is null or ac.awb_urcat_la is null or o.updated_at > ac.awb_urcat_la)
   order by ac.actualizat_la
   limit greatest(1, least(p_limita, 100));
$function$;

create or replace function public.altex_comenzi_cu_factura_de_trimis(p_business_id uuid, p_limita integer default 20)
 returns table (id uuid, order_id uuid, altex_order_id bigint, factura_numar text)
 language sql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select ac.id, ac.order_id, ac.altex_order_id, ac.factura_numar
    from public.altex_comenzi ac
    join public.orders o on o.id = ac.order_id
   where ac.business_id = p_business_id
     and o.business_id = p_business_id
     and ac.factura_incercari < 5
     and ac.factura_urcata_la is null
     and (nullif(btrim(o.smartbill_invoice_number), '') is not null
          or nullif(btrim(o.oblio_invoice_number), '') is not null
          or nullif(btrim(o.fgo_invoice_number), '') is not null
          or nullif(btrim(o.facturis_invoice_number), '') is not null
          or nullif(btrim(o.factureaza_invoice_number), '') is not null
          or nullif(btrim(o.easybill_invoice_number), '') is not null)
   order by ac.actualizat_la
   limit greatest(1, least(p_limita, 100));
$function$;

revoke execute on function public.okazii_comenzi_cu_awb_de_trimis(uuid, integer) from public, anon, authenticated;
revoke execute on function public.okazii_comenzi_cu_factura_de_trimis(uuid, integer) from public, anon, authenticated;
revoke execute on function public.altex_comenzi_cu_awb_de_trimis(uuid, integer) from public, anon, authenticated;
revoke execute on function public.altex_comenzi_cu_factura_de_trimis(uuid, integer) from public, anon, authenticated;
grant execute on function public.okazii_comenzi_cu_awb_de_trimis(uuid, integer) to service_role;
grant execute on function public.okazii_comenzi_cu_factura_de_trimis(uuid, integer) to service_role;
grant execute on function public.altex_comenzi_cu_awb_de_trimis(uuid, integer) to service_role;
grant execute on function public.altex_comenzi_cu_factura_de_trimis(uuid, integer) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 13. REGULILE MEMBRILOR (aceleasi pe care le scrie generatorul din `permisiuni-baza.ts` la lansare)
-- ═══════════════════════════════════════════════════════════════════════════

select privat.pune_regula_membri('public.okazii_listari', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.okazii_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.altex_produse', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.altex_oferte', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.altex_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.altex_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.altex_retururi', 'select', $r$business_id in (select privat.magazinele_membrului(array['retururi.vede']))$r$);
select privat.pune_regula_membri('public.altex_nomenclator', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);

commit;

notify pgrst, 'reload schema';
