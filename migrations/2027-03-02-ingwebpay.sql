-- ═══════════════════════════════════════════════════════════════════════════
-- ING WebPay (plata cu cardul prin ING Bank, contul de comerciant al fiecarui magazin), 06.12.2026
--
-- Clientul alege „Card online (ING WebPay)”, comanda se scrie neplatita, plata se inregistreaza la ING (`register.do`)
-- si clientul plateste pe pagina bancii. ING NU trimite nicio notificare: starea se afla numai intreband
-- (`getOrderStatus.do`, apoi `getOrderStatusExtended.do`), la intoarcerea clientului si din cronul `ingwebpay-reconciliere`.
-- Rambursarea nu e in API: se face din consola ING, iar Edinio doar afla, intreband. Fisa: `docs/plati/INGWEBPAY.md`.
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste; schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY. `ingwebpay_config` intra in ACELASI select cu ceilalti procesatori (checkoutul,
-- plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana lipseste: codul urcat inaintea
-- migratiei ar rupe checkoutul pe toate magazinele (incidentul din 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi, doua tabele noi si doua functii noi. Codul vechi nu le atinge. Fara
-- nicio stergere si fara nicio constrangere schimbata (ING WebPay nu are operatii in registrul de operatii externe:
-- Edinio nu misca bani la ING, doar inregistreaza plata si intreaba).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists ingwebpay_config jsonb;

comment on column privat.store_settings.ingwebpay_config is
  'ING WebPay: {enabled, sandbox, username (utilizatorul API), password (secret), numar_comanda (ing | magazin: cine '
  'da orderNumber), trimite_email, legatura_verificata, versiune_acces (amprenta datelor de acces), acces_refuzat_la '
  'si acces_refuzat_mesaj (intrerupatorul: ING a refuzat datele de acces; scrise de ingwebpay_noteaza_refuz)}. '
  'Eticheta din formularul de comanda sta in payment_methods. Vezi src/lib/ingwebpay/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('ingwebpay_config', 'password')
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
  if position('''ingwebpay_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''ingwebpay_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''ingwebpay_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a MARCAT comanda platita (ca `payu_order_id` si `viva_order_code`)
-- ---------------------------------------------------------------------------
--
-- `orderId`-ul ING al platii (un UUID la ei; TEXT la noi). Se scrie odata cu `payment_status = 'paid'`, in aceeasi
-- instructiune (`finalizeazaPlataComenzii`). Dupa el se recunoaste „comanda e platita chiar prin plata asta” fata de
-- „plata in plus”.

alter table public.orders
  add column if not exists ingwebpay_order_id text;

comment on column public.orders.ingwebpay_order_id is
  'ING WebPay: orderId-ul platii care a marcat comanda platita. Incercarile stau in ingwebpay_plati.';

create index if not exists orders_ingwebpay_order_id_idx
  on public.orders (ingwebpay_order_id) where ingwebpay_order_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Platile ING WebPay, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la PayU, Viva, LibraPay si tbi): clientul care reincearca, dublul clic, o pagina
-- lasata deschisa in alt tab. `id` intra in adresa de intoarcere (`/api/ingwebpay/intoarcere/<id>`); dupa el isi
-- gaseste plata clientul care se intoarce de la banca.
--
-- `utilizator` + `mediu` spun cu ce cont ING s-a pornit plata: numai cu el se poate intreba starea ei.
-- `numar_trimis` = `orderNumber` trimis de noi (numai cand magazinul e setat sa-l dea el); `numar_ing` = numarul sub
-- care apare plata la ING (dupa el o cauta comerciantul in consola), aflat la prima intrebare.
-- `ing_order_id` = `orderId` dat de ING la inregistrare; cu el se intreaba starea.
--
-- `stare`: creata | trimisa | in_curs | preautorizata | platita | respinsa | expirata | eroare. `platita` e finala si
-- inseamna „banii AU INTRAT”; ce s-a intors apoi se tine in `intors_bani`, nu in stare (o plata reversata ori
-- rambursata ramane „platita”, cu banii intorsi). `status_ing` = ultimul `orderStatus` spus de ING (0-7).
--
-- `intors_bani`: 0 = nimic intors, din cate stim; NULL = s-au intors bani ori raspunsul bancii se contrazice, si NU
-- stim cat; altfel suma intoarsa. Orice valoare diferita de 0 opreste marcarea automata a comenzii.
-- `depus_bani` = cat era incasat la ultima intrebare (NULL = ING n-a spus).
--
-- `semnal` = ultimul lucru spus comerciantului despre legatura platii cu comanda (plata_dubla, comanda_anulata,
-- asteapta_incasarea...). ING nu trimite notificari, deci aceeasi plata se intreaba de zeci de ori: fara memoria
-- asta, acelasi avertisment ar pleca la fiecare intrebare; cu ea pleaca o data, si din nou numai daca motivul se schimba.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge dovada platii.

create table if not exists public.ingwebpay_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  utilizator text not null,
  numar_trimis text,
  ing_order_id text,
  numar_ing text,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  status_ing smallint,
  action_code integer,
  action_code_descriere text,
  adresa_plata text,
  valabila_pana timestamp with time zone,
  motiv text,
  depus_bani bigint,
  intors_bani bigint default 0,
  semnal text,
  interogata_la timestamp with time zone,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint ingwebpay_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint ingwebpay_plati_suma_check check (suma_bani > 0),
  constraint ingwebpay_plati_depus_check check (depus_bani is null or depus_bani >= 0),
  constraint ingwebpay_plati_intors_check check (intors_bani is null or intors_bani >= 0),
  constraint ingwebpay_plati_status_check check (status_ing is null or (status_ing >= 0 and status_ing <= 7)),
  constraint ingwebpay_plati_stare_check check (stare = any (array[
    'creata', 'trimisa', 'in_curs', 'preautorizata', 'platita', 'respinsa', 'expirata', 'eroare'
  ]::text[])),
  constraint ingwebpay_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.ingwebpay_plati is
  'Platile ING WebPay, cate una pe incercare. id intra in adresa de intoarcere. ing_order_id = orderId-ul dat de ING. '
  'istoric = starile aflate si de unde (stare, clipa, sursa, coduri), fara date personale si fara date de card. '
  'Vezi src/lib/ingwebpay/ si docs/plati/INGWEBPAY.md.';
comment on column public.ingwebpay_plati.stare is
  'creata (scrisa inaintea apelului) | trimisa (0: clientul are pagina de plata) | in_curs (5: 3-D Secure) | '
  'preautorizata (1: bani blocati, de incasat din consola ING) | platita (2, 3, 4, 7: banii au intrat; ce s-a intors '
  'sta in intors_bani) | respinsa (6) | expirata (ramasa neplatita) | eroare (n-a pornit).';
comment on column public.ingwebpay_plati.status_ing is
  'Ultimul orderStatus spus de ING: 0 inregistrata, 1 pre-autorizata, 2 autorizata (incasata), 3 autorizare anulata '
  '(Reverse), 4 rambursata (Refund), 5 3-D Secure in curs, 6 respinsa, 7 rambursata partial (nedocumentata la ING).';
comment on column public.ingwebpay_plati.adresa_plata is
  'Pagina ING a platii (formUrl). Nu se citeste din browser.';
comment on column public.ingwebpay_plati.utilizator is
  'Utilizatorul API cu care s-a pornit plata. Nu se citeste din browser.';
comment on column public.ingwebpay_plati.intors_bani is
  'Cat stim ca s-a intors din plata, in bani: 0 = nimic; NULL = s-au intors bani si nu stim cat (ori raspunsul ING '
  'se contrazice). Creste numai; se afla intreband ING (rambursarea se face din consola lor).';
comment on column public.ingwebpay_plati.depus_bani is
  'Suma incasata la ultima intrebare (depositAmount), in bani. NULL = ING n-a spus-o.';
comment on column public.ingwebpay_plati.semnal is
  'Ultimul motiv spus comerciantului despre plata asta (plata_dubla, platita_altfel, comanda_anulata, comanda_stearsa, '
  'alta_metoda, suma_diferita, suma_ing_diferita, incasare_necitita, asteapta_incasarea). Un motiv se spune o singura data.';
comment on column public.ingwebpay_plati.interogata_la is
  'Locul platii in randul cronului (nu neaparat clipa ultimei intrebari): cronul il pune si in viitor, ca plata sa '
  'astepte pana la urmatoarea intrebare. Il scrie si il citeste numai cronul ingwebpay-reconciliere.';

create unique index if not exists ingwebpay_plati_ing_order_idx
  on public.ingwebpay_plati (ing_order_id) where ing_order_id is not null;
create unique index if not exists ingwebpay_plati_numar_trimis_idx
  on public.ingwebpay_plati (business_id, mediu, numar_trimis) where numar_trimis is not null;
-- O singura plata IN PREGATIRE pe comanda. Randul „creata” traieste cat tine apelul de inregistrare la banca; doua
-- porniri sosite in aceeasi clipa (dublul clic, doua file) ar scrie fiecare cate unul si ar inregistra fiecare cate o
-- pagina de plata. Cu indexul, a doua scriere cade (23505), iar pornirea ei se opreste (`pornestePlataIngwebpay`).
create unique index if not exists ingwebpay_plati_in_pregatire_idx
  on public.ingwebpay_plati (order_id) where stare = 'creata';
create index if not exists ingwebpay_plati_order_idx
  on public.ingwebpay_plati (order_id);
create index if not exists ingwebpay_plati_business_idx
  on public.ingwebpay_plati (business_id, created_at desc);
-- Cronul se uita la platile in care ING mai poate hotari ceva si, mai rar, la toate cele platite (paza banilor intorsi).
create index if not exists ingwebpay_plati_deschise_idx
  on public.ingwebpay_plati (updated_at)
  where stare = any (array['creata', 'trimisa', 'in_curs', 'preautorizata']::text[]);
create index if not exists ingwebpay_plati_platite_idx
  on public.ingwebpay_plati (interogata_la nulls first)
  where stare = 'platita';

drop trigger if exists set_ingwebpay_plati_updated_at on public.ingwebpay_plati;
create trigger set_ingwebpay_plati_updated_at
  before update on public.ingwebpay_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.ingwebpay_plati enable row level security;
drop policy if exists owner_select_ingwebpay_plati on public.ingwebpay_plati;
create policy owner_select_ingwebpay_plati on public.ingwebpay_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.ingwebpay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Coloanele citite din browser se dau PE NUME. Un privilegiu pe tabel ar acoperi orice privilegiu pe coloana, deci
 * se ia intreg si se da inapoi pe coloane: pagina de plata (`adresa_plata`) si utilizatorul API (`utilizator`) nu
 * ajung in browser, iar o coloana adaugata candva nu ajunge nici ea singura.
 */
revoke all on table public.ingwebpay_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, numar_trimis, ing_order_id, numar_ing, suma_bani, moneda, stare,
  status_ing, action_code, action_code_descriere, valabila_pana, motiv, depus_bani, intors_bani, semnal,
  interogata_la, istoric, created_at, updated_at
) on table public.ingwebpay_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot; scris aici ca migratia sa nu depinda de „default privileges”. */
grant select, insert, update, delete on table public.ingwebpay_plati to service_role;

-- ---------------------------------------------------------------------------
-- 4. Datele de acces: intrerupatorul si socoteala refuzurilor
-- ---------------------------------------------------------------------------
--
-- Ghidul ING: dupa trei parole gresite la rand contul se blocheaza, iar deblocarea o cere la telefon reprezentantul
-- firmei. Cazul de zi cu zi: comerciantul isi schimba parola la ING (o cere banca, la cel mult 90 de zile) si uita sa
-- o scrie si in Edinio; cronul (din zece in zece minute) si fiecare client de la checkout ar trimite parola veche pana
-- la blocare. De aici doua lucruri tinute in baza (regulile intregi: `src/lib/ingwebpay/config.ts`, „Parola gresita
-- nu se trimite de doua ori”):
--
--   INTRERUPATORUL   in `ingwebpay_config` (`acces_refuzat_la`): dupa PRIMUL refuz al datelor salvate, serverul nu
--                    mai cheama ING cu ele pana cand ING primeste o parola scrisa de om.
--   SOCOTEALA        in `ingwebpay_refuzuri`: cate verificari LA RAND nu a primit ING pentru un cont (magazin, mediu,
--                    utilizator). De la a doua in sus, urmatoarea verificare pornita de om cere confirmarea lui.
--
-- ⚠ DE CE UN TABEL, SI NU LIMITATORUL (`rate_limits`): contoarele lui se sterg dupa 24 de ore fara miscare
-- (`curata_limite`), iar numaratoarea bancii nu uita. Doua parole gresite azi si una peste trei zile sunt tot trei
-- la rand. Si de ce nu in `ingwebpay_config`: socoteala trebuie sa existe si pentru un cont care nu a fost salvat
-- niciodata (prima conectare, cand se incurca cel mai usor utilizatorii si parolele) si sa ramana dupa deconectare.

create table if not exists public.ingwebpay_refuzuri (
  business_id uuid not null references public.businesses(id) on delete cascade,
  mediu text not null,
  utilizator text not null,
  refuzuri integer not null default 0,
  ultimul_la timestamp with time zone not null default now(),
  constraint ingwebpay_refuzuri_pkey primary key (business_id, mediu, utilizator),
  constraint ingwebpay_refuzuri_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint ingwebpay_refuzuri_numar_check check (refuzuri >= 0)
);

comment on table public.ingwebpay_refuzuri is
  'ING WebPay: cate verificari la rand nu a primit ING pentru un cont (magazin, mediu, utilizatorul API cu litere '
  'mici). Randul se sterge cand ING primeste datele. Scris numai de ingwebpay_noteaza_refuz si '
  'ingwebpay_noteaza_primire. Vezi src/lib/ingwebpay/config.ts.';

-- Numai serverul: nicio regula pentru rolurile din browser si niciun drept dat lor.
alter table public.ingwebpay_refuzuri enable row level security;
revoke all on table public.ingwebpay_refuzuri from anon, authenticated;
grant select, insert, update, delete on table public.ingwebpay_refuzuri to service_role;

-- ING NU A PRIMIT datele de acces ale unui cont: socoteala creste cu unu si, daca refuzul e dovedit (`p_opreste`),
-- se pune intrerupatorul pe configurarea salvata.
--
-- ⚠ INTRERUPATORUL SE PUNE NUMAI PE ACELASI CONT SI PE ACEEASI VERSIUNE. `p_versiune` e `versiune_acces` citita de
-- server inaintea cererii: un refuz sosit tarziu, pentru date pe care comerciantul tocmai le-a inlocuit, nu opreste
-- datele noi. Contul (mediu + utilizator) se compara si el: o parola refuzata pentru ALT utilizator decat cel salvat
-- nu spune nimic despre datele salvate.
--
-- ⚠ SCRIE NUMAI `ingwebpay_config`, direct in tabelul privat, intr-o singura instructiune. Nu trece prin vedere:
-- declansatorul vederii rescrie TOATE coloanele randului din ce a citit, deci o scriere prin ea, facuta de cron, ar
-- putea sterge o setare salvata de comerciant in aceeasi clipa. Campurile atinse nu sunt secrete, deci parola (deja
-- cifrata in coloana) ramane neatinsa.
--
-- ⚠ RASPUNSUL: `refuzuri` = socoteala de acum; `oprit_acum` = chemarea asta a pus intrerupatorul (numai ea ii scrie
-- comerciantului: o veste, nu cate una de la fiecare plata intrebata).

create or replace function public.ingwebpay_noteaza_refuz(
  p_business_id uuid,
  p_mediu text,
  p_utilizator text,
  p_versiune text,
  p_opreste boolean,
  p_mesaj text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_utilizator text := lower(btrim(coalesce(p_utilizator, '')));
  v_refuzuri integer;
  v_randuri integer := 0;
begin
  if p_business_id is null or p_mediu is null or p_mediu not in ('test', 'live') or v_utilizator = '' then
    return null;
  end if;

  insert into public.ingwebpay_refuzuri as r (business_id, mediu, utilizator, refuzuri, ultimul_la)
  values (p_business_id, p_mediu, v_utilizator, 1, clock_timestamp())
  on conflict (business_id, mediu, utilizator)
  do update set refuzuri = r.refuzuri + 1, ultimul_la = clock_timestamp()
  returning r.refuzuri into v_refuzuri;

  if coalesce(p_opreste, false) then
    update privat.store_settings s
       set ingwebpay_config = s.ingwebpay_config || jsonb_build_object(
             'acces_refuzat_la', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'acces_refuzat_mesaj', left(coalesce(p_mesaj, ''), 300),
             'legatura_verificata', false
           )
     where s.business_id = p_business_id
       and jsonb_typeof(s.ingwebpay_config) = 'object'
       and coalesce(s.ingwebpay_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')
       and lower(btrim(coalesce(s.ingwebpay_config ->> 'username', ''))) = v_utilizator
       and (case when (s.ingwebpay_config -> 'sandbox') = 'false'::jsonb then 'live' else 'test' end) = p_mediu
       and coalesce(s.ingwebpay_config ->> 'acces_refuzat_la', '') = '';
    get diagnostics v_randuri = row_count;
  end if;

  return jsonb_build_object('refuzuri', v_refuzuri, 'oprit_acum', v_randuri > 0);
end
$$;

comment on function public.ingwebpay_noteaza_refuz(uuid, text, text, text, boolean, text) is
  'ING WebPay: ING nu a primit datele de acces ale contului (p_mediu, p_utilizator). Creste socoteala din '
  'ingwebpay_refuzuri si, cu p_opreste, pune intrerupatorul pe configurarea salvata daca e a aceluiasi cont si are '
  'versiunea p_versiune. Intoarce {refuzuri, oprit_acum}. Numai pentru server (service_role).';

-- ING A PRIMIT datele de acces ale unui cont: socoteala lui se sterge, iar configurarea salvata, daca e a aceluiasi
-- cont si a aceleiasi versiuni si nu e oprita, se bifeaza verificata. Intrerupatorul NU se sterge de aici: il sterge
-- numai salvarea care scrie datele primite de ING (`jsonb_merge_config`, cu `acces_refuzat_la` gol).

create or replace function public.ingwebpay_noteaza_primire(
  p_business_id uuid,
  p_mediu text,
  p_utilizator text,
  p_versiune text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_utilizator text := lower(btrim(coalesce(p_utilizator, '')));
  v_randuri integer;
begin
  if p_business_id is null or p_mediu is null or p_mediu not in ('test', 'live') or v_utilizator = '' then
    return false;
  end if;

  delete from public.ingwebpay_refuzuri r
   where r.business_id = p_business_id and r.mediu = p_mediu and r.utilizator = v_utilizator;

  update privat.store_settings s
     set ingwebpay_config = s.ingwebpay_config || jsonb_build_object('legatura_verificata', true)
   where s.business_id = p_business_id
     and jsonb_typeof(s.ingwebpay_config) = 'object'
     and coalesce(s.ingwebpay_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')
     and lower(btrim(coalesce(s.ingwebpay_config ->> 'username', ''))) = v_utilizator
     and (case when (s.ingwebpay_config -> 'sandbox') = 'false'::jsonb then 'live' else 'test' end) = p_mediu
     and coalesce(s.ingwebpay_config ->> 'acces_refuzat_la', '') = ''
     and (s.ingwebpay_config -> 'legatura_verificata') is distinct from 'true'::jsonb;
  get diagnostics v_randuri = row_count;
  return v_randuri > 0;
end
$$;

comment on function public.ingwebpay_noteaza_primire(uuid, text, text, text) is
  'ING WebPay: ING a primit datele de acces ale contului (p_mediu, p_utilizator). Sterge socoteala refuzurilor lui '
  'si bifeaza legatura_verificata pe configurarea salvata, daca e a aceluiasi cont, are versiunea p_versiune si nu e '
  'oprita. Intoarce true cand a schimbat configurarea. Numai pentru server (service_role).';

/* Numai serverul. Rolurile din browser primesc drept de executie din oficiu pe functiile din `public`: se ia pe nume. */
revoke all on function public.ingwebpay_noteaza_refuz(uuid, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.ingwebpay_noteaza_refuz(uuid, text, text, text, boolean, text) to service_role;
revoke all on function public.ingwebpay_noteaza_primire(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ingwebpay_noteaza_primire(uuid, text, text, text) to service_role;

commit;

notify pgrst, 'reload schema';
