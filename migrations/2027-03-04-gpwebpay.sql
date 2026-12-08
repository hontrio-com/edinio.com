-- ═══════════════════════════════════════════════════════════════════════════
-- BCR GP webpay (plata cu cardul prin BCR, pe poarta Global Payments, formular semnat cu RSA), 07.12.2026
--
-- Clientul alege „Card online (BCR)”, comanda se scrie neplatita, iar browserul lui trimite un formular semnat de noi
-- (cheia privata a magazinului) la poarta GP webpay, de pe pagina Edinio `/api/gpwebpay/plata/<id>`. Rezultatul vine
-- pe doua drumuri: intoarcerea clientului, semnata de GPE, si serviciul web al portii (SOAP), pe care il intrebam noi:
-- la intoarcere, din cronul `gpwebpay-reconciliere` si din caseta platii. Rambursarea integrala pleaca din caseta
-- platii, prin serviciul web, sub registrul de operatii externe. Fisa: `docs/plati/GPWEBPAY.md`.
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste; schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY. `gpwebpay_config` intra in ACELASI select cu ceilalti procesatori (checkoutul,
-- plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana lipseste: codul urcat inaintea
-- migratiei ar rupe checkoutul pe toate magazinele (incidentul din 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi, un sir de numere, un tabel nou si trei functii noi. Codul vechi nu le
-- atinge. O singura constrangere se largeste: lista furnizorilor din registrul de operatii externe primeste `gpwebpay`.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists gpwebpay_config jsonb;

comment on column privat.store_settings.gpwebpay_config is
  'BCR GP webpay: {enabled, sandbox, merchant_number, cheie_privata (secret, PEM), parola_cheii (secret), '
  'cheie_publica_gpe (certificatul GPE, public), serviciu_web ("" | da | nu: ce a aratat GPE despre serviciul web), '
  'legatura_verificata, versiune_chei (amprenta datelor de semnare), chei_refuzate_la si chei_refuzate_mesaj '
  '(intrerupatorul: GPE a respins semnatura ori numarul de comerciant; scrise de gpwebpay_noteaza_refuz)}. Eticheta '
  'din formularul de comanda sta in payment_methods. Vezi src/lib/gpwebpay/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('gpwebpay_config', 'cheie_privata'),
  ('gpwebpay_config', 'parola_cheii')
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
  if position('''gpwebpay_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''gpwebpay_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''gpwebpay_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a MARCAT comanda platita (ca `payu_order_id` si `egenius_order_id`)
-- ---------------------------------------------------------------------------
--
-- Id-ul randului din `gpwebpay_plati` (acelasi cu `MD` trimis bancii; TEXT, ca la ceilalti procesatori). Se scrie
-- odata cu `payment_status = 'paid'`, in aceeasi instructiune (`finalizeazaPlataComenzii`). Dupa el se recunoaste
-- „comanda e platita chiar prin plata asta” fata de „plata in plus”.

alter table public.orders
  add column if not exists gpwebpay_order_id text;

comment on column public.orders.gpwebpay_order_id is
  'BCR GP webpay: id-ul platii (gpwebpay_plati.id = MD trimis bancii) care a marcat comanda platita. Incercarile stau '
  'in gpwebpay_plati.';

create index if not exists orders_gpwebpay_order_id_idx
  on public.orders (gpwebpay_order_id) where gpwebpay_order_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Numarul platii la GPE (`ORDERNUMBER`)
-- ---------------------------------------------------------------------------
--
-- GPE cere un numar UNIC la fiecare cerere a comerciantului (cel mult 15 cifre); unul folosit deja e respins
-- (PRCODE 14). Il da baza: 500000000000000 + sirul de aici (1, 2, 3 ...), deci de la 500000000000001: 15 cifre, peste
-- orice marca de timp in milisecunde (13 cifre) ori numar mic folosit de alt program pe acelasi cont. Fara ciclu: la
-- capat, sirul se opreste (o eroare la pornire), nu reia numere folosite.
--
-- ⚠ DEPLASAREA STA IN EXPRESII (valoarea implicita a lui `gpwebpay_plati.numar` si `gpwebpay_numar_nou`), NU IN SIR.
-- Schema de referinta scrie sirurile FARA parametri (`create sequence if not exists ...;`, generatorul
-- `genereaza_schema_baseline`): un sir pornit de la 500000000000001 ar reporni de la 1 pe orice baza ridicata din ea
-- (CI, o baza noua), iar fiecare plata ar cadea pe `gpwebpay_plati_numar_check`. Expresiile trec neatinse in schema de
-- referinta, deci orice baza da aceleasi numere (masurat la repetitia pe baza goala).

create sequence if not exists public.gpwebpay_numar_seq
  as bigint
  start with 1
  minvalue 1
  maxvalue 499999999999999
  no cycle;

comment on sequence public.gpwebpay_numar_seq is
  'BCR GP webpay: numerele platilor la GPE (ORDERNUMBER) sunt 500000000000000 + valorile sirului: unice si '
  'crescatoare. Le iau gpwebpay_plati.numar si verificarea legaturii (gpwebpay_numar_nou). Vezi '
  'src/lib/gpwebpay/cerere.ts.';

-- ---------------------------------------------------------------------------
-- 4. Platile BCR GP webpay, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la PayU, Viva, LibraPay, ING si eGenius): clientul care reincearca, dublul clic,
-- o pagina lasata deschisa in alt tab. `id` e si `MD` trimis bancii, si intra in adresele noastre
-- (`/api/gpwebpay/plata/<id>`, `/api/gpwebpay/intoarcere/<id>`).
--
-- `numar` = `ORDERNUMBER` la GPE: dupa el se intreaba serviciul web si se cauta plata in portalul GP webpay.
-- `merchant_number` + `mediu` spun cu ce cont s-a pornit plata: numai cu el se poate intreba starea ei.
-- `versiune_chei` = amprenta datelor de semnare cu care s-a semnat formularul (scrisa cand se da formularul): un refuz
-- al semnaturii, adus de client, opreste numai datele cu care a fost semnata plata.
-- `trimisa_la` = cand a primit clientul formularul semnat (de atunci se socoteste viata paginii bancii); NULL = nu l-a
-- primit niciodata, deci GPE nu stie de plata.
-- `succes_semnat_la` = cand a adus prima data clientul un raspuns SEMNAT de GPE ca plata a reusit (PRCODE 0, SRCODE 0).
-- Cand serviciul web nu raspunde, raspunsul acela se aplica; cand raspunde altfel, nu se marcheaza nimic, dar randul
-- nu se inchide si pe comanda nu porneste alta plata (cel mult o zi), iar comerciantul afla.
-- `numar_contestat` = GPE a raspuns semnat, la pornire, ca numarul era deja folosit (PRCODE 14): banii aratati de
-- serviciul web pentru numarul acela pot fi ai altei plati, deci nu marcheaza singuri comanda.
--
-- `stare`: creata | trimisa | in_curs | preautorizata | platita | respinsa | expirata | eroare. `platita` e finala si
-- inseamna „banii AU INTRAT”; ce s-a intors apoi se tine in `intors_bani`, nu in stare. `status_banca` = ultimul
-- `status` spus de serviciul web (CAPTURED, UNPAID, PARTIAL_PAYMENT, ...), numai pentru afisare.
--
-- `intors_bani`: 0 = nimic intors, din cate stim; NULL = s-au intors (ori s-au incasat) bani numai in parte si NU stim
-- cat (PARTIAL_PAYMENT); `suma_bani` = intoarsa toata (REFUNDED, REVERSED). Serviciul web nu da sume, deci alte valori
-- nu apar. Orice valoare diferita de 0 opreste marcarea automata a comenzii.
--
-- `semnal` = ultimul lucru spus comerciantului despre legatura platii cu comanda (plata_dubla, comanda_anulata,
-- asteapta_incasarea, succes_fara_bani, fara_intoarcere, incasare_neconfirmata...). Aceeasi plata se intreaba de zeci
-- de ori: fara memoria asta, acelasi avertisment ar pleca la fiecare intrebare; cu ea pleaca o data, si din nou numai
-- daca motivul se schimba. `incasare_neconfirmata` = plata vazuta incasata, aratata apoi de serviciul web cu banii
-- doar blocati ori deloc luati: plata si comanda nu se ating, dar comerciantul afla o data, inainte sa trimita marfa.
--
-- `de_intrebat_la` = semnul platii DE INTREBAT ACUM: o rambursare pornita din Edinio nu se vede inca la serviciul web,
-- si nicio citire inceputa DUPA aceea n-a fost inca aplicata. `interogata_la` = locul platii in randul cronului.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge dovada platii.

create table if not exists public.gpwebpay_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  merchant_number text not null,
  numar bigint not null default (500000000000000 + nextval('public.gpwebpay_numar_seq')),
  versiune_chei text,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  status_banca text,
  motiv text,
  cod_refuz text,
  intors_bani bigint default 0,
  numar_contestat boolean not null default false,
  succes_semnat_la timestamp with time zone,
  trimisa_la timestamp with time zone,
  semnal text,
  interogata_la timestamp with time zone,
  de_intrebat_la timestamp with time zone,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint gpwebpay_plati_numar_key unique (numar),
  constraint gpwebpay_plati_numar_check check (numar between 500000000000001 and 999999999999999),
  constraint gpwebpay_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint gpwebpay_plati_merchant_check check (merchant_number ~ '^[A-Za-z0-9]{2,10}$'),
  constraint gpwebpay_plati_suma_check check (suma_bani > 0 and suma_bani <= 1000000000),
  constraint gpwebpay_plati_moneda_check check (moneda = 'RON'),
  constraint gpwebpay_plati_intors_check check (intors_bani is null or intors_bani >= 0),
  constraint gpwebpay_plati_stare_check check (stare = any (array[
    'creata', 'trimisa', 'in_curs', 'preautorizata', 'platita', 'respinsa', 'expirata', 'eroare'
  ]::text[])),
  constraint gpwebpay_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.gpwebpay_plati is
  'Platile BCR GP webpay, cate una pe incercare. id e si MD trimis bancii si intra in adresele formularului si ale '
  'intoarcerii; numar e ORDERNUMBER la GPE. istoric = starile aflate si de unde (stare, clipa, sursa, coduri), fara '
  'date personale si fara date de card. Vezi src/lib/gpwebpay/ si docs/plati/GPWEBPAY.md.';
comment on column public.gpwebpay_plati.numar is
  'ORDERNUMBER trimis la GPE: unic, 500000000000000 + sirul gpwebpay_numar_seq. Dupa el se intreaba serviciul web si '
  'se cauta plata in portalul GP webpay.';
comment on column public.gpwebpay_plati.stare is
  'creata (formularul inca nu s-a dat) | trimisa (clientul are formularul ori pagina bancii) | in_curs (3-D Secure ori '
  'autorizarea in curs) | preautorizata (bani blocati, de incasat din portal) | platita (banii au intrat; ce s-a intors '
  'sta in intors_bani) | respinsa | expirata (ramasa neplatita) | eroare (n-a pornit).';
comment on column public.gpwebpay_plati.status_banca is
  'Ultimul status spus de serviciul web (CAPTURED, UNPAID, PARTIAL_PAYMENT, REFUNDED, ...). Numai pentru afisare.';
comment on column public.gpwebpay_plati.versiune_chei is
  'Amprenta datelor de semnare cu care s-a semnat formularul platii (versiune_chei din configurare, in clipa aceea).';
comment on column public.gpwebpay_plati.trimisa_la is
  'Cand a primit clientul formularul semnat. NULL = nu l-a primit niciodata: GPE nu stie de plata.';
comment on column public.gpwebpay_plati.succes_semnat_la is
  'Cand a adus prima data clientul un raspuns semnat de GPE ca plata a reusit. Cat serviciul web nu arata bani, randul '
  'nu se inchide si pe comanda nu porneste alta plata (cel mult o zi); comerciantul afla dupa un sfert de ora.';
comment on column public.gpwebpay_plati.numar_contestat is
  'GPE a raspuns semnat ca numarul platii era deja folosit (PRCODE 14). Ramane pus: banii aratati pentru numarul '
  'acela nu marcheaza singuri comanda si nu se ramburseaza din Edinio.';
comment on column public.gpwebpay_plati.cod_refuz is
  'Codul ultimului refuz: GP_<PRCODE>_<SRCODE> (din raspunsul adus de client), UNPAID_<state> (din serviciul web) ori '
  'ANULATA_LA_BANCA; gol altfel.';
comment on column public.gpwebpay_plati.intors_bani is
  'Cat stim ca s-a intors din plata, in bani: 0 = nimic; NULL = in parte, nu stim cat (PARTIAL_PAYMENT); suma_bani = '
  'tot (REFUNDED, REVERSED). Se afla intreband serviciul web (si pentru rambursarile pornite din Edinio).';
comment on column public.gpwebpay_plati.semnal is
  'Ultimul motiv spus comerciantului despre plata asta (plata_dubla, platita_altfel, comanda_anulata, comanda_stearsa, '
  'alta_metoda, suma_diferita, plata_partiala, numar_contestat, asteapta_incasarea, succes_fara_bani, fara_intoarcere, '
  'incasare_neconfirmata). '
  'Un motiv se spune o singura data.';
comment on column public.gpwebpay_plati.de_intrebat_la is
  'Semnul platii de intrebat acum: o rambursare pornita din Edinio nu se vede inca la serviciul web, si nicio citire '
  'inceputa dupa aceea n-a fost inca aplicata. Cronul intreaba aceste plati la fiecare rulare.';
comment on column public.gpwebpay_plati.interogata_la is
  'Clipa ultimei citiri aplicate de la serviciul web; cronul o pune si in viitor, ca plata sa astepte pana la '
  'urmatoarea intrebare.';

-- O singura plata IN PREGATIRE pe comanda. Randul „creata” traieste pana cand browserul cere formularul; doua porniri
-- sosite in aceeasi clipa (dublul clic, doua file) ar scrie fiecare cate unul. Cu indexul, a doua scriere cade (23505),
-- iar pornirea ei se opreste (`pornestePlataGp`).
create unique index if not exists gpwebpay_plati_in_pregatire_idx
  on public.gpwebpay_plati (order_id) where stare = 'creata';
create index if not exists gpwebpay_plati_order_idx
  on public.gpwebpay_plati (order_id);
create index if not exists gpwebpay_plati_business_idx
  on public.gpwebpay_plati (business_id, created_at desc);
-- Cronul se uita la platile in care banca mai poate hotari ceva, la cele inchise de curand fara bani, la cele de
-- intrebat acum si, mai rar, la toate cele platite (paza banilor intorsi).
create index if not exists gpwebpay_plati_deschise_idx
  on public.gpwebpay_plati (updated_at)
  where stare = any (array['creata', 'trimisa', 'in_curs', 'preautorizata']::text[]);
create index if not exists gpwebpay_plati_inchise_idx
  on public.gpwebpay_plati (created_at)
  where stare = any (array['respinsa', 'expirata']::text[]);
create index if not exists gpwebpay_plati_platite_idx
  on public.gpwebpay_plati (interogata_la nulls first)
  where stare = 'platita';
create index if not exists gpwebpay_plati_de_intrebat_idx
  on public.gpwebpay_plati (de_intrebat_la)
  where de_intrebat_la is not null;

drop trigger if exists set_gpwebpay_plati_updated_at on public.gpwebpay_plati;
create trigger set_gpwebpay_plati_updated_at
  before update on public.gpwebpay_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.gpwebpay_plati enable row level security;
drop policy if exists owner_select_gpwebpay_plati on public.gpwebpay_plati;
create policy owner_select_gpwebpay_plati on public.gpwebpay_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.gpwebpay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Coloanele citite din browser se dau PE NUME. Un privilegiu pe tabel ar acoperi orice privilegiu pe coloana, deci
 * se ia intreg si se da inapoi pe coloane: o coloana adaugata candva nu ajunge singura in browser.
 */
revoke all on table public.gpwebpay_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, merchant_number, numar, versiune_chei, suma_bani, moneda, stare,
  status_banca, motiv, cod_refuz, intors_bani, numar_contestat, succes_semnat_la, trimisa_la, semnal, interogata_la,
  de_intrebat_la, istoric, created_at, updated_at
) on table public.gpwebpay_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot; scris aici ca migratia sa nu depinda de „default privileges”. */
grant select, insert, update, delete on table public.gpwebpay_plati to service_role;
/* Scrierea unei plati ia numarul din sir (valoarea implicita): rolul care scrie are nevoie de el. */
revoke all on sequence public.gpwebpay_numar_seq from public, anon, authenticated;
grant usage, select on sequence public.gpwebpay_numar_seq to service_role;

-- ---------------------------------------------------------------------------
-- 5. Un numar nou, pentru verificarea legaturii
-- ---------------------------------------------------------------------------
--
-- „Verifica legatura” intreaba serviciul web despre un numar pe care nu l-a folosit nimeni (din acelasi sir ca
-- platile): GPE raspunde semnat „plata negasita” (PRCODE 15) daca numarul de comerciant, cheile si serviciul web sunt
-- bune. Numarul nu se mai da niciunei plati.

create or replace function public.gpwebpay_numar_nou()
returns bigint
language sql
security definer
set search_path = ''
as $$
  select 500000000000000 + nextval('public.gpwebpay_numar_seq');
$$;

comment on function public.gpwebpay_numar_nou() is
  'BCR GP webpay: un ORDERNUMBER nou (500000000000000 + gpwebpay_numar_seq), nefolosit de nicio plata (pentru '
  'verificarea legaturii). Numai pentru server (service_role).';

-- ---------------------------------------------------------------------------
-- 6. Datele de semnare: intrerupatorul si ce a aratat GPE
-- ---------------------------------------------------------------------------
--
-- Dupa ce GPE respinge, SEMNAT, semnatura noastra (PRCODE 31) ori numarul de comerciant (PRCODE 11) pentru datele
-- salvate, serverul nu mai semneaza nimic cu ele pana cand comerciantul le scrie din nou (`chei_refuzate_la`, in
-- `gpwebpay_config`). Cazul de zi cu zi: comerciantul face alta cheie in portalul GP webpay si uita sa o puna si in
-- Edinio; fiecare client de la checkout ar ajunge pe o pagina de eroare a bancii. Regulile intregi:
-- `src/lib/gpwebpay/config.ts`.
--
-- ⚠ FARA O SOCOTEALA A REFUZURILOR: specificatia nu pomeneste nicio blocare a contului dupa semnaturi gresite.
--
-- ⚠ INTRERUPATORUL SE PUNE NUMAI PE ACELASI NUMAR DE COMERCIANT SI PE ACEEASI VERSIUNE. `p_versiune` e
-- `versiune_chei` cu care s-a semnat cererea respinsa: un refuz sosit tarziu, pentru date pe care comerciantul tocmai
-- le-a inlocuit, nu opreste datele noi.
--
-- ⚠ SCRIU NUMAI `gpwebpay_config`, direct in tabelul privat, intr-o singura instructiune. Nu trec prin vedere:
-- declansatorul vederii rescrie TOATE coloanele randului din ce a citit, deci o scriere prin ea, facuta de cron, ar
-- putea sterge o setare salvata de comerciant in aceeasi clipa. Campurile atinse nu sunt secrete, deci cheia si parola
-- (deja cifrate in coloana) raman neatinse.
--
-- ⚠ RASPUNSUL: `true` = chemarea asta a pus intrerupatorul (numai ea ii scrie comerciantului: o veste, nu cate una de
-- la fiecare plata); `false` = era deja pus, ori datele salvate sunt altele; NULL = argumente goale.

create or replace function public.gpwebpay_noteaza_refuz(
  p_business_id uuid,
  p_merchant_number text,
  p_versiune text,
  p_mesaj text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_merchant text := btrim(coalesce(p_merchant_number, ''));
  v_randuri integer := 0;
begin
  if p_business_id is null or v_merchant = '' then
    return null;
  end if;

  update privat.store_settings s
     set gpwebpay_config = s.gpwebpay_config || jsonb_build_object(
           'chei_refuzate_la', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'chei_refuzate_mesaj', left(coalesce(p_mesaj, ''), 300),
           'legatura_verificata', false
         )
   where s.business_id = p_business_id
     and jsonb_typeof(s.gpwebpay_config) = 'object'
     and coalesce(s.gpwebpay_config ->> 'versiune_chei', '') = coalesce(p_versiune, '')
     and btrim(coalesce(s.gpwebpay_config ->> 'merchant_number', '')) = v_merchant
     and coalesce(s.gpwebpay_config ->> 'chei_refuzate_la', '') = '';
  get diagnostics v_randuri = row_count;
  return v_randuri > 0;
end
$$;

comment on function public.gpwebpay_noteaza_refuz(uuid, text, text, text) is
  'BCR GP webpay: GPE a respins semnatura ori numarul de comerciant p_merchant_number. Pune intrerupatorul pe '
  'configurarea salvata daca e a aceluiasi numar de comerciant, are versiunea p_versiune si nu e deja oprita. Intoarce '
  'true cand chemarea asta l-a pus. Numai pentru server (service_role).';

-- CE A ARATAT GPE despre datele salvate, daca sunt ale aceluiasi numar de comerciant si ale aceleiasi versiuni si nu
-- sunt oprite: `p_verificata` = GPE a primit semnatura noastra (bifeaza `legatura_verificata`); `p_serviciu_web` =
-- 'da' (serviciul web a raspuns semnat), 'nu' (GPE a spus ca nu e ingaduit contului, PRCODE 25) ori '' (nu atinge).
-- Intrerupatorul NU se sterge de aici: il sterge numai salvarea care scrie date noi.

create or replace function public.gpwebpay_noteaza_primire(
  p_business_id uuid,
  p_merchant_number text,
  p_versiune text,
  p_serviciu_web text,
  p_verificata boolean
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_merchant text := btrim(coalesce(p_merchant_number, ''));
  v_serviciu text := coalesce(p_serviciu_web, '');
  v_patch jsonb := '{}'::jsonb;
  v_randuri integer;
begin
  if p_business_id is null or v_merchant = '' or v_serviciu not in ('', 'da', 'nu') then
    return false;
  end if;
  if p_verificata is true then
    v_patch := v_patch || jsonb_build_object('legatura_verificata', true);
  end if;
  if v_serviciu <> '' then
    v_patch := v_patch || jsonb_build_object('serviciu_web', v_serviciu);
  end if;
  if v_patch = '{}'::jsonb then
    return false;
  end if;

  update privat.store_settings s
     set gpwebpay_config = s.gpwebpay_config || v_patch
   where s.business_id = p_business_id
     and jsonb_typeof(s.gpwebpay_config) = 'object'
     and coalesce(s.gpwebpay_config ->> 'versiune_chei', '') = coalesce(p_versiune, '')
     and btrim(coalesce(s.gpwebpay_config ->> 'merchant_number', '')) = v_merchant
     and coalesce(s.gpwebpay_config ->> 'chei_refuzate_la', '') = ''
     and not (s.gpwebpay_config @> v_patch);
  get diagnostics v_randuri = row_count;
  return v_randuri > 0;
end
$$;

comment on function public.gpwebpay_noteaza_primire(uuid, text, text, text, boolean) is
  'BCR GP webpay: ce a aratat GPE despre datele salvate ale contului p_merchant_number (semnatura primita, serviciul '
  'web pornit ori nu). Scrie numai daca configurarea e a aceluiasi numar de comerciant, are versiunea p_versiune si nu '
  'e oprita. Intoarce true cand a schimbat configurarea. Numai pentru server (service_role).';

/* Numai serverul. Rolurile din browser primesc drept de executie din oficiu pe functiile din `public`: se ia pe nume. */
revoke all on function public.gpwebpay_numar_nou() from public, anon, authenticated;
grant execute on function public.gpwebpay_numar_nou() to service_role;
revoke all on function public.gpwebpay_noteaza_refuz(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.gpwebpay_noteaza_refuz(uuid, text, text, text) to service_role;
revoke all on function public.gpwebpay_noteaza_primire(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.gpwebpay_noteaza_primire(uuid, text, text, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Registrul de operatii externe: GP webpay (rambursarea din panou)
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
  if position('''gpwebpay''' in v_def) = 0 then
    if position('''viva''::text' in v_def) = 0 then
      raise exception 'constrangerea furnizorilor din registru nu are forma asteptata (fara viva); nu s-a schimbat nimic';
    end if;
    alter table public.operatii_externe drop constraint operatii_externe_furnizor_check;
    execute 'alter table public.operatii_externe add constraint operatii_externe_furnizor_check '
      || replace(v_def, '''viva''::text', '''viva''::text, ''gpwebpay''::text');
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
