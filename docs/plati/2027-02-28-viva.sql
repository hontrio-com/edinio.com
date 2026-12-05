-- ═══════════════════════════════════════════════════════════════════════════
-- Viva.com (Smart Checkout, contul de comerciant al fiecarui magazin), 05.12.2026
--
-- Clientul alege „Card online (Viva)”, comanda se scrie neplatita, iar el e trimis pe pagina Viva. Starea platii
-- se CITESTE din API-ul Viva (intoarcerea clientului, notificarile comerciantului, cronul `viva-reconciliere`); plata
-- incasata marcheaza comanda platita prin aceeasi regula ca la ceilalti procesatori. Fisa: `docs/plati/VIVA.md`.
--
-- ⚠ MIGRATIE IN ASTEPTARE: sta in `docs/plati/` pana se aplica in productie (vezi
-- `scripts/verifica-tipuri-db.mjs`, `IN_ASTEPTARE`). La lansare: aplicata in productie, mutata in
-- `migrations/`, schema de referinta regenerata, scoasa din `IN_ASTEPTARE`.
--
-- ⚠ SE APLICA INAINTE DE DEPLOY. `viva_config` intra in ACELASI select cu ceilalti procesatori (checkoutul,
-- plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana lipseste: codul urcat inaintea
-- migratiei ar rupe checkoutul pe toate magazinele (incidentul din 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi, un tabel nou si un furnizor nou in registru. Codul vechi nu le atinge.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists viva_config jsonb;

comment on column privat.store_settings.viva_config is
  'Viva.com (Smart Checkout): {enabled, sandbox, merchant_id, api_key (secret), client_id, client_secret (secret), '
  'title, legatura_verificata, cod_sursa, domeniu_sursa, sursa_pentru, cheie_notificari}. Sursa de plata si cheia '
  'notificarilor le scrie serverul la salvare. Vezi src/lib/viva/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('viva_config', 'api_key'),
  ('viva_config', 'client_secret')
on conflict do nothing;

-- ⚠ OBLIGATORIU dupa orice modificare de coloane sau de campuri secrete.
select privat.reconstruieste_store_settings();
select privat.reconstruieste_store_settings_upd();

/* Cine schimba coloana din browser: ca la ceilalti procesatori, `integrari.administreaza`. */
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('privat.setari_permisiunile_coloanei(text)'::regprocedure);
  if position('''viva_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''viva_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''viva_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a INCASAT comanda (ca `payu_order_id`)
-- ---------------------------------------------------------------------------
--
-- Codul comenzii de plata Viva (16 cifre, TEXT: unele depasesc 2^53). Se scrie odata cu `payment_status = 'paid'`,
-- in aceeasi instructiune (`finalizeazaPlataComenzii`). Rambursarea din panou si paza rambursarilor pleaca de la el.

alter table public.orders
  add column if not exists viva_order_code text;

comment on column public.orders.viva_order_code is
  'Viva: codul comenzii de plata (orderCode, 16 cifre) care a incasat comanda. Incercarile stau in viva_plati.';

create index if not exists orders_viva_order_code_idx
  on public.orders (viva_order_code) where viva_order_code is not null;

-- ---------------------------------------------------------------------------
-- 3. Platile Viva, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la PayU si tbi): clientul care reincearca, dublul clic, o pagina lasata
-- deschisa in alt tab. Notificarea ori cronul trebuie sa gaseasca orice incercare dupa codul ei.
--
-- `order_code` = codul comenzii de plata Viva, unic (cand e stiut). `transaction_id` = tranzactia care a incasat
-- (de ea are nevoie rambursarea). `merchant_id` + `mediu` spun cu ce cont s-a facut plata: alte chei = nu se intreaba.
-- `cod_sursa` = sursa de plata creata de Edinio (rambursarea o numeste).
--
-- `adresa_plata` = pagina Smart Checkout; se refoloseste cat traieste (30 de minute), ca dublul clic sa nu faca a
-- doua plata. Nu se citeste din browser (privilegiu pe coloane mai jos).
--
-- `rambursat_bani` = banii intorsi vazuti ultima data (anulari, rambursari). Se striga numai cand creste.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge dovada platii.

create table if not exists public.viva_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  merchant_id text not null,
  cod_sursa text not null,
  order_code text,
  transaction_id text,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  stare_viva text,
  adresa_plata text,
  valabila_pana timestamp with time zone,
  motiv text,
  ultima_notificare_la timestamp with time zone,
  interogata_la timestamp with time zone,
  anulare_ceruta_la timestamp with time zone,
  rambursat_bani bigint not null default 0,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint viva_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint viva_plati_suma_check check (suma_bani >= 30),
  constraint viva_plati_rambursat_check check (rambursat_bani >= 0),
  constraint viva_plati_cod_check check (order_code is null or order_code ~ '^[0-9]{6,20}$'),
  constraint viva_plati_stare_check check (stare = any (array[
    'creata', 'trimisa', 'in_curs', 'platita', 'anulata', 'eroare'
  ]::text[])),
  constraint viva_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.viva_plati is
  'Platile Viva, cate una pe incercare. order_code = orderCode-ul comenzii de plata Viva, transaction_id = '
  'tranzactia care a incasat. istoric = starile citite si operatiile (stare, clipa, sursa), fara date personale. '
  'Vezi src/lib/viva/ si docs/plati/VIVA.md.';
comment on column public.viva_plati.stare is
  'creata (scrisa inaintea apelului) | trimisa (comanda Viva deschisa: clientul are pagina) | in_curs (tranzactie A) | '
  'platita (incasata) | anulata (comanda Viva anulata ori expirata, fara incasare) | eroare (n-a pornit).';
comment on column public.viva_plati.stare_viva is
  'Ultima stare bruta citita de la Viva: stateId-ul comenzii si statusId-ul incasarii (ex. „3/F”, „0/E”).';
comment on column public.viva_plati.adresa_plata is
  'Pagina Smart Checkout a platii. Nu se citeste din browser.';
comment on column public.viva_plati.rambursat_bani is
  'Banii intorsi vazuti ultima data, in bani (tranzactiile negative reusite). Paza striga doar cand creste.';

create unique index if not exists viva_plati_order_code_idx
  on public.viva_plati (order_code) where order_code is not null;
create index if not exists viva_plati_order_idx
  on public.viva_plati (order_id);
create index if not exists viva_plati_business_idx
  on public.viva_plati (business_id, created_at desc);
-- Cronul se uita numai la platile in care Viva mai poate hotari ceva.
create index if not exists viva_plati_deschise_idx
  on public.viva_plati (updated_at)
  where stare = any (array['creata', 'trimisa', 'in_curs']::text[]);

drop trigger if exists set_viva_plati_updated_at on public.viva_plati;
create trigger set_viva_plati_updated_at
  before update on public.viva_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.viva_plati enable row level security;
drop policy if exists owner_select_viva_plati on public.viva_plati;
create policy owner_select_viva_plati on public.viva_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.viva_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Pagina de plata nu se citeste din browser. Un privilegiu pe tabel ar acoperi orice privilegiu pe coloana, deci
 * se ia intreg si se da inapoi pe coloane.
 */
revoke all on table public.viva_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, merchant_id, cod_sursa, order_code, transaction_id, suma_bani,
  moneda, stare, stare_viva, valabila_pana, motiv, ultima_notificare_la, interogata_la, anulare_ceruta_la,
  rambursat_bani, istoric, created_at, updated_at
) on table public.viva_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot; scris aici ca migratia sa nu depinda de „default privileges”. */
grant select, insert, update, delete on table public.viva_plati to service_role;

-- ---------------------------------------------------------------------------
-- 4. Registrul de operatii externe: Viva (rambursarea din panou)
-- ---------------------------------------------------------------------------

do $$
declare
  v_def text;
begin
  select pg_get_constraintdef(c.oid) into v_def
  from pg_constraint c
  where c.conrelid = 'public.operatii_externe'::regclass and c.conname = 'operatii_externe_furnizor_check';
  if v_def is null then
    raise exception 'constrangerea furnizorilor din registru lipseste; nu s-a schimbat nimic';
  end if;
  if position('''viva''' in v_def) = 0 then
    if position('''payu''::text' in v_def) = 0 then
      raise exception 'constrangerea furnizorilor din registru nu are forma asteptata (fara payu); nu s-a schimbat nimic';
    end if;
    alter table public.operatii_externe drop constraint operatii_externe_furnizor_check;
    execute 'alter table public.operatii_externe add constraint operatii_externe_furnizor_check '
      || replace(v_def, '''payu''::text', '''payu''::text, ''viva''::text');
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
