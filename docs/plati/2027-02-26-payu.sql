-- ═══════════════════════════════════════════════════════════════════════════
-- PayU (platforma GPO Europe, „Single Platform”), 05.12.2026
--
-- Clientul alege „Card online (PayU)”, comanda se scrie neplatita, iar el e trimis pe pagina PayU.
-- PayU ne anunta fiecare schimbare de stare (notificari semnate cu „second key”); COMPLETED marcheaza
-- comanda platita, prin aceeasi regula ca la ceilalti procesatori. Fisa: `docs/plati/PAYU.md`.
--
-- ⚠ MIGRATIE IN ASTEPTARE: sta in `docs/plati/` pana se aplica in productie (vezi
-- `scripts/verifica-tipuri-db.mjs`, `IN_ASTEPTARE`). La lansare: aplicata in productie, mutata in
-- `migrations/`, schema de referinta regenerata, scoasa din `IN_ASTEPTARE`.
--
-- ⚠ SE APLICA INAINTE DE DEPLOY. `payu_config` intra in ACELASI select cu ceilalti procesatori
-- (checkoutul, plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana
-- lipseste: codul urcat inaintea migratiei ar rupe checkoutul pe toate magazinele (incidentul din
-- 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi, un tabel nou si un furnizor nou in registru.
-- Codul vechi nu le atinge.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists payu_config jsonb;

comment on column privat.store_settings.payu_config is
  'PayU (GPO Europe REST API): {enabled, sandbox, pos_id, client_id, client_secret (secret), '
  'second_key (secret), title}. client_id gol = acelasi cu pos_id. second_key semneaza notificarile. '
  'Vezi src/lib/payu/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('payu_config', 'client_secret'),
  ('payu_config', 'second_key')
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
  if position('''payu_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''payu_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''payu_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a INCASAT comanda (ca `revolut_order_id`, `klarna_order_id`)
-- ---------------------------------------------------------------------------
--
-- Se scrie odata cu `payment_status = 'paid'`, in aceeasi instructiune (`finalizeazaPlataComenzii`).
-- Rambursarea din panou si paza rambursarilor din cron pleaca de la ea. Celelalte incercari ale
-- aceleiasi comenzi stau in `payu_plati`.

alter table public.orders
  add column if not exists payu_order_id text;

comment on column public.orders.payu_order_id is
  'PayU: orderId-ul (al LOR) platii care a incasat comanda. Incercarile stau in payu_plati.';

create index if not exists orders_payu_order_id_idx
  on public.orders (payu_order_id) where payu_order_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Platile PayU, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la tbi). O comanda poate avea mai multe plati: clientul care
-- reincearca, dublul clic, o plata lasata deschisa intr-un alt tab. Notificarea unei plati VECHI
-- trebuie sa-si gaseasca tot comanda, iar cronul trebuie sa le poata intreba pe toate.
--
-- `id` intra in adresele trimise la PayU (`notifyUrl`, `continueUrl`). Notificarea se crede numai
-- daca e semnata cu „second key”-ul magazinului SI daca poarta chiar `ext_order_id`-ul platii de pe
-- adresa (si, odata stiut, `payu_order_id`-ul ei).
--
-- `ext_order_id` (al NOSTRU) e unic in toata platforma, nu doar pe punctul de vanzare: PayU il cere
-- unic pe punct, iar un comerciant cu doua magazine poate folosi acelasi punct.
--
-- `adresa_plata` = pagina PayU a platii (redirectUri). Se refoloseste cat e valabila, ca dublul clic
-- sa nu faca o a doua plata. Nu se citeste din browser (privilegiu pe coloane mai jos).
--
-- `rambursat_bani` = suma rambursarilor FINALIZATE vazute ultima data. Paza rambursarilor striga
-- numai cand creste: o rambursare partiala nu se spune la fiecare rulare a cronului.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge
-- dovada ca exista o plata (lectia registrului de operatii externe).

create table if not exists public.payu_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  pos_id text not null,
  ext_order_id text not null,
  payu_order_id text,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  status_payu text,
  adresa_plata text,
  valabila_pana timestamp with time zone,
  motiv text,
  ultima_notificare_la timestamp with time zone,
  interogata_la timestamp with time zone,
  captura_ceruta_la timestamp with time zone,
  anulare_ceruta_la timestamp with time zone,
  rambursat_bani bigint not null default 0,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint payu_plati_ext_unic unique (ext_order_id),
  constraint payu_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint payu_plati_suma_check check (suma_bani > 0),
  constraint payu_plati_rambursat_check check (rambursat_bani >= 0),
  constraint payu_plati_stare_check check (stare = any (array[
    'creata', 'trimisa', 'in_curs', 'asteapta_confirmare', 'platita', 'anulata', 'eroare'
  ]::text[])),
  constraint payu_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.payu_plati is
  'Platile PayU, cate una pe incercare. id intra in notifyUrl/continueUrl. ext_order_id = extOrderId '
  'trimis la PayU, payu_order_id = orderId-ul lor. istoric = starile primite si operatiile (stare, '
  'clipa, sursa), fara date personale. Vezi src/lib/payu/ si docs/plati/PAYU.md.';
comment on column public.payu_plati.stare is
  'creata (scrisa inaintea apelului) | trimisa (NEW: clientul are pagina de plata) | in_curs (PENDING) | '
  'asteapta_confirmare (WAITING_FOR_CONFIRMATION: autorizata, de capturat) | platita (COMPLETED) | '
  'anulata (CANCELED) | eroare (n-a plecat, sau PayU a refuzat crearea).';
comment on column public.payu_plati.status_payu is
  'Ultimul status brut spus de PayU (NEW, PENDING, WAITING_FOR_CONFIRMATION, COMPLETED, CANCELED...).';
comment on column public.payu_plati.adresa_plata is
  'Pagina PayU a platii (redirectUri). Nu se citeste din browser.';
comment on column public.payu_plati.rambursat_bani is
  'Suma rambursarilor FINALIZATE vazute ultima data, in bani. Paza rambursarilor striga doar cand creste.';

create unique index if not exists payu_plati_payu_order_idx
  on public.payu_plati (payu_order_id) where payu_order_id is not null;
create index if not exists payu_plati_order_idx
  on public.payu_plati (order_id);
create index if not exists payu_plati_business_idx
  on public.payu_plati (business_id, created_at desc);
-- Cronul se uita numai la platile in care PayU mai poate hotari ceva.
create index if not exists payu_plati_deschise_idx
  on public.payu_plati (updated_at)
  where stare = any (array['creata', 'trimisa', 'in_curs', 'asteapta_confirmare']::text[]);

drop trigger if exists set_payu_plati_updated_at on public.payu_plati;
create trigger set_payu_plati_updated_at
  before update on public.payu_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.payu_plati enable row level security;
drop policy if exists owner_select_payu_plati on public.payu_plati;
create policy owner_select_payu_plati on public.payu_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.payu_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Pagina de plata nu se citeste din browser. Un privilegiu pe tabel ar acoperi orice privilegiu pe
 * coloana, deci se ia intreg si se da inapoi pe coloane.
 */
revoke all on table public.payu_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, pos_id, ext_order_id, payu_order_id, suma_bani, moneda,
  stare, status_payu, valabila_pana, motiv, ultima_notificare_la, interogata_la, captura_ceruta_la,
  anulare_ceruta_la, rambursat_bani, istoric, created_at, updated_at
) on table public.payu_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot. Pe Supabase dreptul vine si din „default privileges”;
   scris aici ca migratia sa nu depinda de ele: fara el, nicio plata n-ar putea fi scrisa. */
grant select, insert, update, delete on table public.payu_plati to service_role;

-- ---------------------------------------------------------------------------
-- 4. Registrul de operatii externe: PayU (rambursarea din panou)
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
  if position('''payu''' in v_def) = 0 then
    if position('''revolut''::text' in v_def) = 0 then
      raise exception 'constrangerea furnizorilor din registru nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    alter table public.operatii_externe drop constraint operatii_externe_furnizor_check;
    execute 'alter table public.operatii_externe add constraint operatii_externe_furnizor_check '
      || replace(v_def, '''revolut''::text', '''revolut''::text, ''payu''::text');
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
