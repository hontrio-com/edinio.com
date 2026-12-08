-- ═══════════════════════════════════════════════════════════════════════════
-- UniCredit eGenius (plata cu cardul prin UniCredit Bank, contul de comerciant al fiecarui magazin), 07.12.2026
--
-- Clientul alege „Card online (UniCredit eGenius)”, comanda se scrie neplatita, plata se porneste la banca
-- (`INITIATE_CHECKOUT`) si clientul plateste pe pagina bancii, deschisa de pagina-punte a Edinio. Starea se afla
-- intreband banca (`RETRIEVE ORDER`): la intoarcerea clientului, din cronul `egenius-reconciliere` si, cand magazinul
-- le are pornite, la notificarile bancii (care sunt numai un semnal). Rambursarea e in API si pleaca din caseta
-- platii, sub registrul de operatii externe; incasarea si eliberarea unei pre-autorizari se fac din portalul bancii.
-- Fisa: `docs/plati/EGENIUS.md`.
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste; schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY. `egenius_config` intra in ACELASI select cu ceilalti procesatori (checkoutul,
-- plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana lipseste: codul urcat inaintea
-- migratiei ar rupe checkoutul pe toate magazinele (incidentul din 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi, un tabel nou si doua functii noi. Codul vechi nu le atinge. O singura
-- constrangere se largeste: lista furnizorilor din registrul de operatii externe primeste `egenius`.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists egenius_config jsonb;

comment on column privat.store_settings.egenius_config is
  'UniCredit eGenius: {enabled, merchant_id (ID-ul de comerciant; cel de test incepe cu TEST), api_password (secret), '
  'operatie (PURCHASE | AUTHORIZE), operatii_ingaduite (ce a spus banca la verificare), notificari, secret_notificari '
  '(secret), legatura_verificata, versiune_acces (amprenta datelor de acces), acces_refuzat_la si acces_refuzat_mesaj '
  '(intrerupatorul: banca a refuzat datele de acces; scrise de egenius_noteaza_refuz)}. Eticheta din formularul de '
  'comanda sta in payment_methods. Vezi src/lib/egenius/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('egenius_config', 'api_password'),
  ('egenius_config', 'secret_notificari')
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
  if position('''egenius_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''egenius_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''egenius_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a MARCAT comanda platita (ca `payu_order_id` si `viva_order_code`)
-- ---------------------------------------------------------------------------
--
-- Id-ul randului din `egenius_plati` (acelasi cu `order.id` trimis bancii; TEXT, ca la ceilalti procesatori). Se scrie
-- odata cu `payment_status = 'paid'`, in aceeasi instructiune (`finalizeazaPlataComenzii`). Dupa el se recunoaste
-- „comanda e platita chiar prin plata asta” fata de „plata in plus”.

alter table public.orders
  add column if not exists egenius_order_id text;

comment on column public.orders.egenius_order_id is
  'UniCredit eGenius: id-ul platii (egenius_plati.id = order.id la banca) care a marcat comanda platita. Incercarile '
  'stau in egenius_plati.';

create index if not exists orders_egenius_order_id_idx
  on public.orders (egenius_order_id) where egenius_order_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Platile UniCredit eGenius, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la PayU, Viva, LibraPay, ING si tbi): clientul care reincearca, dublul clic, o
-- pagina lasata deschisa in alt tab. `id` e si `order.id` trimis bancii, si intra in adresele noastre
-- (`/api/egenius/plata/<id>`, `/api/egenius/intoarcere/<id>`, `/api/egenius/notificare/<id>`).
--
-- `merchant_id` + `mediu` spun cu ce cont de comerciant s-a pornit plata: numai cu el se poate intreba starea ei.
-- `mediu` vine din prefixul ID-ului (`TEST...` = test); gazda bancii e aceeasi.
-- `operatie` = felul tranzactiei cerut la pornire: PURCHASE (banii se iau) ori AUTHORIZE (banii se blocheaza).
-- `sesiune_id` = sesiunea de plata data de banca; cu ea deschide pagina-punte pagina bancii.
-- `indicator_succes` = `successIndicator` dat de banca la pornire; la o plata reusita banca il adauga la adresa de
-- intoarcere (`resultIndicator`). Se compara numai, nu dovedeste nimic: `succes_pagina_la` = cand a venit prima data
-- clientul cu el. Cat banca nu arata bani, randul acela nu se inchide si pe comanda nu porneste alta plata (o zi).
--
-- `stare`: creata | trimisa | in_curs | preautorizata | platita | respinsa | expirata | eroare. `platita` e finala si
-- inseamna „banii AU INTRAT”; ce s-a intors apoi se tine in `intors_bani`, nu in stare. `status_banca` = ultimul
-- `status` spus de banca (CAPTURED, AUTHORIZED, FAILED, ...), numai pentru afisare: banii se citesc din totaluri.
--
-- `incasat_bani` = cel mai MARE total luat vazut la banca (NULL = banca n-a aratat niciodata bani luati);
-- `autorizat_bani` = totalul autorizat la ultima citire.
-- `intors_bani`: 0 = nimic intors, din cate stim; NULL = s-au intors bani, se intorc chiar acum ori raspunsul bancii
-- se contrazice, si NU stim cat; altfel suma intoarsa. Orice valoare diferita de 0 opreste marcarea automata a
-- comenzii. `contestata` = banca a aratat o contestatie a platii (ramane pus).
--
-- `semnal` = ultimul lucru spus comerciantului despre legatura platii cu comanda (plata_dubla, comanda_anulata,
-- asteapta_incasarea, succes_fara_bani...). Aceeasi plata se intreaba de zeci de ori: fara memoria asta, acelasi
-- avertisment ar pleca la fiecare intrebare; cu ea pleaca o data, si din nou numai daca motivul se schimba.
--
-- `notificata_la` = semnul platii DE INTREBAT ACUM: a sosit o notificare de la banca, ori o rambursare pornita din
-- Edinio nu se vede inca in totalurile bancii, si nicio citire inceputa DUPA aceea n-a fost inca aplicata.
-- `interogata_la` = locul platii in randul cronului.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge dovada platii.

create table if not exists public.egenius_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  merchant_id text not null,
  operatie text not null,
  sesiune_id text,
  indicator_succes text,
  succes_pagina_la timestamp with time zone,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  status_banca text,
  valabila_pana timestamp with time zone,
  motiv text,
  cod_refuz text,
  incasat_bani bigint,
  autorizat_bani bigint,
  intors_bani bigint default 0,
  contestata boolean not null default false,
  semnal text,
  interogata_la timestamp with time zone,
  notificata_la timestamp with time zone,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint egenius_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint egenius_plati_operatie_check check (operatie = any (array['PURCHASE', 'AUTHORIZE']::text[])),
  constraint egenius_plati_suma_check check (suma_bani > 0),
  constraint egenius_plati_incasat_check check (incasat_bani is null or incasat_bani >= 0),
  constraint egenius_plati_autorizat_check check (autorizat_bani is null or autorizat_bani >= 0),
  constraint egenius_plati_intors_check check (intors_bani is null or intors_bani >= 0),
  constraint egenius_plati_stare_check check (stare = any (array[
    'creata', 'trimisa', 'in_curs', 'preautorizata', 'platita', 'respinsa', 'expirata', 'eroare'
  ]::text[])),
  constraint egenius_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.egenius_plati is
  'Platile UniCredit eGenius, cate una pe incercare. id e si order.id trimis bancii si intra in adresele de plata, de '
  'intoarcere si de notificare. istoric = starile aflate si de unde (stare, clipa, sursa, coduri), fara date personale '
  'si fara date de card. Vezi src/lib/egenius/ si docs/plati/EGENIUS.md.';
comment on column public.egenius_plati.stare is
  'creata (scrisa inaintea apelului) | trimisa (clientul are pagina de plata) | in_curs (ceva e in curs la banca) | '
  'preautorizata (bani blocati, de incasat din portalul bancii) | platita (banii au intrat; ce s-a intors sta in '
  'intors_bani) | respinsa | expirata (ramasa neplatita) | eroare (n-a pornit).';
comment on column public.egenius_plati.status_banca is
  'Ultimul status spus de banca despre comanda ei (CAPTURED, AUTHORIZED, FAILED, REFUNDED, ...). Numai pentru afisare: '
  'banii se citesc din totaluri (incasat_bani, autorizat_bani, intors_bani).';
comment on column public.egenius_plati.sesiune_id is
  'Sesiunea de plata data de banca la pornire. Nu se citeste din browser: o da numai pagina-punte.';
comment on column public.egenius_plati.indicator_succes is
  'successIndicator dat de banca la pornire. Nu se citeste din browser: se compara cu resultIndicator la intoarcere.';
comment on column public.egenius_plati.succes_pagina_la is
  'Cand a venit prima data clientul de la banca cu semnul reusitei. Nu marcheaza nimic: cat banca nu arata bani, '
  'randul nu se inchide si pe comanda nu porneste alta plata (cel mult o zi).';
comment on column public.egenius_plati.cod_refuz is
  'Codul bancii pentru ultimul refuz (DECLINED, INSUFFICIENT_FUNDS, ...) ori ANULATA_LA_BANCA; gol altfel.';
comment on column public.egenius_plati.incasat_bani is
  'Cel mai mare total luat (totalCapturedAmount) vazut la banca, in bani. NULL = banca n-a aratat niciodata bani luati.';
comment on column public.egenius_plati.autorizat_bani is
  'Totalul autorizat (totalAuthorizedAmount) la ultima citire, in bani.';
comment on column public.egenius_plati.intors_bani is
  'Cat stim ca s-a intors din plata, in bani: 0 = nimic; NULL = s-au intors bani ori se intorc chiar acum si nu stim '
  'cat. O suma stiuta nu scade; se afla intreband banca (si pentru rambursarile pornite din Edinio).';
comment on column public.egenius_plati.contestata is
  'Banca a aratat o contestatie a platii (chargeback). Ramane pus: plata nu mai marcheaza singura nicio comanda.';
comment on column public.egenius_plati.semnal is
  'Ultimul motiv spus comerciantului despre plata asta (plata_dubla, platita_altfel, comanda_anulata, comanda_stearsa, '
  'alta_metoda, suma_diferita, suma_banca_diferita, incasare_partiala, asteapta_incasarea, succes_fara_bani). Un motiv '
  'se spune o singura data.';
comment on column public.egenius_plati.notificata_la is
  'Semnul platii de intrebat acum: a sosit o notificare de la banca, ori o rambursare pornita din Edinio nu se vede '
  'inca in totalurile bancii, si nicio citire inceputa dupa aceea n-a fost inca aplicata. Cronul intreaba aceste '
  'plati la fiecare rulare.';
comment on column public.egenius_plati.interogata_la is
  'Locul platii in randul cronului (nu neaparat clipa ultimei intrebari): cronul il pune si in viitor, ca plata sa '
  'astepte pana la urmatoarea intrebare. Il scrie si il citeste numai cronul egenius-reconciliere.';

-- O singura plata IN PREGATIRE pe comanda. Randul „creata” traieste cat tine apelul de pornire la banca; doua porniri
-- sosite in aceeasi clipa (dublul clic, doua file) ar scrie fiecare cate unul si ar porni fiecare cate o sesiune de
-- plata. Cu indexul, a doua scriere cade (23505), iar pornirea ei se opreste (`pornestePlataEgenius`).
create unique index if not exists egenius_plati_in_pregatire_idx
  on public.egenius_plati (order_id) where stare = 'creata';
create index if not exists egenius_plati_order_idx
  on public.egenius_plati (order_id);
create index if not exists egenius_plati_business_idx
  on public.egenius_plati (business_id, created_at desc);
-- Cronul se uita la platile in care banca mai poate hotari ceva, la cele despre care a sosit o notificare si, mai
-- rar, la toate cele platite (paza banilor intorsi).
create index if not exists egenius_plati_deschise_idx
  on public.egenius_plati (updated_at)
  where stare = any (array['creata', 'trimisa', 'in_curs', 'preautorizata']::text[]);
create index if not exists egenius_plati_platite_idx
  on public.egenius_plati (interogata_la nulls first)
  where stare = 'platita';
create index if not exists egenius_plati_notificate_idx
  on public.egenius_plati (notificata_la)
  where notificata_la is not null;

drop trigger if exists set_egenius_plati_updated_at on public.egenius_plati;
create trigger set_egenius_plati_updated_at
  before update on public.egenius_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.egenius_plati enable row level security;
drop policy if exists owner_select_egenius_plati on public.egenius_plati;
create policy owner_select_egenius_plati on public.egenius_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.egenius_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Coloanele citite din browser se dau PE NUME. Un privilegiu pe tabel ar acoperi orice privilegiu pe coloana, deci
 * se ia intreg si se da inapoi pe coloane: sesiunea de plata (`sesiune_id`) si semnul reusitei (`indicator_succes`)
 * nu ajung in browser, iar o coloana adaugata candva nu ajunge nici ea singura.
 */
revoke all on table public.egenius_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, merchant_id, operatie, succes_pagina_la, suma_bani, moneda, stare,
  status_banca, valabila_pana, motiv, cod_refuz, incasat_bani, autorizat_bani, intors_bani, contestata, semnal,
  interogata_la, notificata_la, istoric, created_at, updated_at
) on table public.egenius_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot; scris aici ca migratia sa nu depinda de „default privileges”. */
grant select, insert, update, delete on table public.egenius_plati to service_role;

-- ---------------------------------------------------------------------------
-- 4. Datele de acces: intrerupatorul
-- ---------------------------------------------------------------------------
--
-- Dupa PRIMUL refuz al datelor de acces salvate (HTTP 401 la orice cerere), serverul nu mai cheama banca cu ele pana
-- cand banca primeste o parola scrisa de om (`acces_refuzat_la`, in `egenius_config`). Cazul de zi cu zi: comerciantul
-- genereaza alta parola API in portalul bancii si uita sa o scrie si in Edinio; cronul si fiecare client de la
-- checkout ar trimite parola veche la nesfarsit. Regulile intregi: `src/lib/egenius/config.ts`.
--
-- ⚠ FARA O SOCOTEALA A REFUZURILOR (la ING e una): ghidul bancii nu pomeneste nicio blocare a contului dupa mai multe
-- parole gresite, deci o parola scrisa de om in formular si refuzata nu numara nimic si nu opreste datele salvate.
--
-- ⚠ INTRERUPATORUL SE PUNE NUMAI PE ACELASI ID DE COMERCIANT SI PE ACEEASI VERSIUNE. `p_versiune` e `versiune_acces`
-- citita de server inaintea cererii: un refuz sosit tarziu, pentru date pe care comerciantul tocmai le-a inlocuit, nu
-- opreste datele noi.
--
-- ⚠ SCRIE NUMAI `egenius_config`, direct in tabelul privat, intr-o singura instructiune. Nu trece prin vedere:
-- declansatorul vederii rescrie TOATE coloanele randului din ce a citit, deci o scriere prin ea, facuta de cron, ar
-- putea sterge o setare salvata de comerciant in aceeasi clipa. Campurile atinse nu sunt secrete, deci parola si
-- secretul notificarilor (deja cifrate in coloana) raman neatinse.
--
-- ⚠ RASPUNSUL: `true` = chemarea asta a pus intrerupatorul (numai ea ii scrie comerciantului: o veste, nu cate una de
-- la fiecare plata intrebata); `false` = era deja pus, ori datele salvate sunt altele; NULL = argumente goale.

create or replace function public.egenius_noteaza_refuz(
  p_business_id uuid,
  p_merchant_id text,
  p_versiune text,
  p_mesaj text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_merchant text := btrim(coalesce(p_merchant_id, ''));
  v_randuri integer := 0;
begin
  if p_business_id is null or v_merchant = '' then
    return null;
  end if;

  update privat.store_settings s
     set egenius_config = s.egenius_config || jsonb_build_object(
           'acces_refuzat_la', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'acces_refuzat_mesaj', left(coalesce(p_mesaj, ''), 300),
           'legatura_verificata', false
         )
   where s.business_id = p_business_id
     and jsonb_typeof(s.egenius_config) = 'object'
     and coalesce(s.egenius_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')
     and btrim(coalesce(s.egenius_config ->> 'merchant_id', '')) = v_merchant
     and coalesce(s.egenius_config ->> 'acces_refuzat_la', '') = '';
  get diagnostics v_randuri = row_count;
  return v_randuri > 0;
end
$$;

comment on function public.egenius_noteaza_refuz(uuid, text, text, text) is
  'UniCredit eGenius: banca a refuzat datele de acces ale contului p_merchant_id. Pune intrerupatorul pe configurarea '
  'salvata daca e a aceluiasi ID de comerciant, are versiunea p_versiune si nu e deja oprita. Intoarce true cand '
  'chemarea asta l-a pus. Numai pentru server (service_role).';

-- BANCA A PRIMIT datele de acces: configurarea salvata, daca e a aceluiasi ID si a aceleiasi versiuni si nu e oprita,
-- se bifeaza verificata. Intrerupatorul NU se sterge de aici: il sterge numai salvarea care scrie date primite de
-- banca (`jsonb_merge_config`, cu `acces_refuzat_la` gol).

create or replace function public.egenius_noteaza_primire(
  p_business_id uuid,
  p_merchant_id text,
  p_versiune text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_merchant text := btrim(coalesce(p_merchant_id, ''));
  v_randuri integer;
begin
  if p_business_id is null or v_merchant = '' then
    return false;
  end if;

  update privat.store_settings s
     set egenius_config = s.egenius_config || jsonb_build_object('legatura_verificata', true)
   where s.business_id = p_business_id
     and jsonb_typeof(s.egenius_config) = 'object'
     and coalesce(s.egenius_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')
     and btrim(coalesce(s.egenius_config ->> 'merchant_id', '')) = v_merchant
     and coalesce(s.egenius_config ->> 'acces_refuzat_la', '') = ''
     and (s.egenius_config -> 'legatura_verificata') is distinct from 'true'::jsonb;
  get diagnostics v_randuri = row_count;
  return v_randuri > 0;
end
$$;

comment on function public.egenius_noteaza_primire(uuid, text, text) is
  'UniCredit eGenius: banca a primit datele de acces ale contului p_merchant_id. Bifeaza legatura_verificata pe '
  'configurarea salvata, daca e a aceluiasi ID de comerciant, are versiunea p_versiune si nu e oprita. Intoarce true '
  'cand a schimbat configurarea. Numai pentru server (service_role).';

/* Numai serverul. Rolurile din browser primesc drept de executie din oficiu pe functiile din `public`: se ia pe nume. */
revoke all on function public.egenius_noteaza_refuz(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.egenius_noteaza_refuz(uuid, text, text, text) to service_role;
revoke all on function public.egenius_noteaza_primire(uuid, text, text) from public, anon, authenticated;
grant execute on function public.egenius_noteaza_primire(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Registrul de operatii externe: eGenius (rambursarea din panou)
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
  if position('''egenius''' in v_def) = 0 then
    if position('''viva''::text' in v_def) = 0 then
      raise exception 'constrangerea furnizorilor din registru nu are forma asteptata (fara viva); nu s-a schimbat nimic';
    end if;
    alter table public.operatii_externe drop constraint operatii_externe_furnizor_check;
    execute 'alter table public.operatii_externe add constraint operatii_externe_furnizor_check '
      || replace(v_def, '''viva''::text', '''viva''::text, ''egenius''::text');
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
