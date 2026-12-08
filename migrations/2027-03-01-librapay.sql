-- ═══════════════════════════════════════════════════════════════════════════
-- LibraPay (plata cu cardul prin Libra Internet Bank, contul de comerciant al fiecarui magazin), 05.12.2026
--
-- Clientul alege „Card online (LibraPay)”, comanda se scrie neplatita, iar browserul lui trimite un formular SEMNAT
-- la pagina de plata LibraPay. Raspunsul vine tot semnat, pe doua drumuri: intoarcerea clientului (BACKREF) si
-- notificarea IPN. LibraPay nu are niciun API de citit starea unei plati, deci comanda se marcheaza platita o singura
-- data, la prima aprobare verificata si proaspata. Fisa: `docs/plati/LIBRAPAY.md`.
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste; schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY. `librapay_config` intra in ACELASI select cu ceilalti procesatori (checkoutul,
-- plasarea comenzii, Setari). PostgREST respinge INTREAGA interogare cand o coloana lipseste: codul urcat inaintea
-- migratiei ar rupe checkoutul pe toate magazinele (incidentul din 03.09, cu Posta si Innoship).
--
-- Aditiva: o coloana pe setari, una pe comenzi si un tabel nou. Codul vechi nu le atinge. Fara nicio stergere si fara
-- nicio constrangere schimbata (LibraPay nu are operatii in registrul de operatii externe).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists librapay_config jsonb;

comment on column privat.store_settings.librapay_config is
  'LibraPay: {enabled, sandbox, merchant_name, merchant_url, merchant_email, merchant_id (15 cifre), terminal (8 cifre), '
  'merchant_key (secret, hexazecimal)}. Numele, adresa si e-mailul comerciantului intra in semnatura exact cum '
  'le-a dat banca. Eticheta din formularul de comanda sta in payment_methods. Vezi src/lib/librapay/config.ts.';

insert into privat.campuri_secrete (coloana, cale) values
  ('librapay_config', 'merchant_key')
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
  if position('''librapay_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''librapay_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''librapay_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Plata care a MARCAT comanda platita (ca `payu_order_id` si `viva_order_code`)
-- ---------------------------------------------------------------------------
--
-- `ORDER`-ul LibraPay al platii (10-15 cifre, TEXT: nu se face aritmetica pe el). Se scrie odata cu
-- `payment_status = 'paid'`, in aceeasi instructiune (`finalizeazaPlataComenzii`). Dupa el se recunoaste „comanda e
-- platita chiar prin plata asta” fata de „plata in plus”.

alter table public.orders
  add column if not exists librapay_order text;

comment on column public.orders.librapay_order is
  'LibraPay: ORDER-ul platii care a marcat comanda platita. Incercarile stau in librapay_plati.';

create index if not exists orders_librapay_order_idx
  on public.orders (librapay_order) where librapay_order is not null;

-- ---------------------------------------------------------------------------
-- 3. Platile LibraPay, cate una pe INCERCARE
-- ---------------------------------------------------------------------------
--
-- ⚠ TABEL, NU COLOANE PE `orders` (ca la PayU, Viva si tbi): clientul care reincearca, dublul clic, o pagina lasata
-- deschisa in alt tab. Raspunsul LibraPay isi gaseste plata dupa `ordin` (campul ORDER), unic in toata platforma.
--
-- `ordin` = ORDER-ul trimis la LibraPay; unul NOU la fiecare incercare (un ORDER repetat e, la ei, o tranzactie
-- duplicata). `descriere` = DESC si `backref` = BACKREF, asa cum au plecat: amandoua intra in semnatura cererii, iar
-- formularul se reface din rand. `terminal` + `mediu` spun cu ce cont s-a pornit plata.
--
-- `stare`: creata | autorizata | respinsa | expirata. `autorizata` e finala; ce se intampla apoi cu banii se tine in
-- coloane (`incasata_la`, `intors_la`), nu in stare.
--
-- ⚠ `hotarare` = ce s-a hotarat despre COMANDA la o plata aprobata, si se hotaraste O SINGURA DATA:
--     in_lucru   aprobarea a fost primita, comanda se marcheaza chiar acum (cine a pus valoarea face si treaba)
--     marcata    comanda a fost marcata platita prin plata asta
--     de_marcat  marcarea a picat tehnic; se reia cat vestea e proaspata (cronul `librapay-reconciliere`)
--     nelegata   comanda NU s-a atins (`motiv` spune de ce); nu se mai judeca automat niciodata, omul hotaraste
-- LibraPay nu are un API pe care sa-l intrebam „cat s-a intors din plata asta?”, deci o plata nelegata, judecata din
-- nou peste o zi, ar putea marca platita o comanda ai carei bani s-au intors deja.
--
-- `intors_bani`: 0 = nicio anulare vazuta; NULL = o anulare vazuta, suma nestiuta; altfel suma intoarsa. Orice
-- valoare diferita de 0 opreste marcarea automata.
--
-- `order_id` cu `on delete set null`, plus copia lui `order_number`: stergerea comenzii nu sterge dovada platii.

create table if not exists public.librapay_plati (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  order_number text not null,
  mediu text not null,
  terminal text not null,
  ordin text not null,
  descriere text not null,
  backref text not null,
  suma_bani bigint not null,
  moneda text not null default 'RON',
  stare text not null default 'creata',
  hotarare text,
  hotarare_la timestamp with time zone,
  motiv text,
  action text,
  rc text,
  mesaj text,
  rrn text,
  int_ref text,
  aprobare text,
  aprobat_bani bigint,
  autorizata_la timestamp with time zone,
  timestamp_librapay text,
  formular_la timestamp with time zone,
  intoarcere_la timestamp with time zone,
  ultima_notificare_la timestamp with time zone,
  incasata_la timestamp with time zone,
  incasat_bani bigint,
  intors_la timestamp with time zone,
  intors_bani bigint default 0,
  declarata_anulata_la timestamp with time zone,
  istoric jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint librapay_plati_mediu_check check (mediu = any (array['test', 'live']::text[])),
  constraint librapay_plati_terminal_check check (terminal ~ '^[0-9]{8}$'),
  constraint librapay_plati_ordin_check check (ordin ~ '^[1-9][0-9]{9,14}$'),
  constraint librapay_plati_suma_check check (suma_bani > 0),
  constraint librapay_plati_intors_check check (intors_bani is null or intors_bani >= 0),
  constraint librapay_plati_stare_check check (stare = any (array[
    'creata', 'autorizata', 'respinsa', 'expirata'
  ]::text[])),
  constraint librapay_plati_hotarare_check check (hotarare is null or hotarare = any (array[
    'in_lucru', 'marcata', 'de_marcat', 'nelegata'
  ]::text[])),
  /* O hotarare exista numai pentru o plata aprobata, si orice plata aprobata are una. */
  constraint librapay_plati_hotarare_stare_check check ((hotarare is not null) = (stare = 'autorizata')),
  constraint librapay_plati_istoric_check check (jsonb_typeof(istoric) = 'array')
);

comment on table public.librapay_plati is
  'Platile LibraPay, cate una pe incercare. ordin = campul ORDER trimis la LibraPay (unic). istoric = mesajele primite '
  'si operatiile (fel, clipa, sursa, coduri), fara date personale. Vezi src/lib/librapay/ si docs/plati/LIBRAPAY.md.';
comment on column public.librapay_plati.stare is
  'creata (clientul are ori urmeaza sa aiba pagina LibraPay) | autorizata (LibraPay a aprobat plata: banii sunt '
  'blocati pe card; finala) | respinsa (refuzata; o aprobare de dupa o inlocuieste) | expirata (nicio veste in cateva '
  'ore, ori inlocuita de o pornire noua inainte sa-i fi fost deschis formularul; o aprobare de dupa o inlocuieste).';
comment on column public.librapay_plati.hotarare is
  'Ce s-a hotarat despre comanda la o plata aprobata, o singura data: in_lucru | marcata | de_marcat | nelegata. '
  'O plata nelegata nu se mai judeca automat (LibraPay nu are API de intrebat cat s-a intors).';
comment on column public.librapay_plati.motiv is
  'De ce plata aprobata nu a marcat comanda (hotarare = nelegata): alta_suma, comanda_stearsa, plata_in_plus, '
  'comanda_anulata, alta_metoda, total_schimbat, bani_intorsi, veste_tarzie.';
comment on column public.librapay_plati.intors_bani is
  'Cat stim ca s-a intors din plata, in bani: 0 = nicio anulare vazuta; NULL = o anulare vazuta, suma nestiuta. '
  'Vine din mesajele LibraPay de anulare ori din declaratia comerciantului (declarata_anulata_la).';
comment on column public.librapay_plati.aprobat_bani is
  'Suma aprobata de LibraPay, in bani, in moneda platii. NULL = suma din raspuns nu s-a putut citi ori era in alta '
  'moneda; NULL nu e niciodata „aceeasi suma”, deci o asemenea plata nu marcheaza comanda.';
comment on column public.librapay_plati.timestamp_librapay is
  'TIMESTAMP-ul aprobarii, asa cum l-a trimis LibraPay (ceasul lor). Numai de aratat: nicio regula nu se sprijina pe el.';

create unique index if not exists librapay_plati_ordin_idx
  on public.librapay_plati (ordin);
create index if not exists librapay_plati_order_idx
  on public.librapay_plati (order_id);
create index if not exists librapay_plati_business_idx
  on public.librapay_plati (business_id, created_at desc);
-- Cronul se uita numai la platile fara veste si la hotararile neincheiate.
create index if not exists librapay_plati_deschise_idx
  on public.librapay_plati (created_at)
  where stare = 'creata';
-- O singura plata NEDESCHISA pe comanda (`nedeschisa` in src/lib/librapay/server.ts): „creata”, fara formular dat unui
-- browser, fara intoarcere si fara notificare, deci cu ORDER-ul inca neplecat la LibraPay. Doua porniri sosite in
-- aceeasi clipa (doua file, dublul clic) ar scrie fiecare cate una, deci doua formulare si doua plati posibile. Cu
-- indexul, a doua scriere cade (23505) si primeste formularul celei scrise prima (`pornestePlataLibrapay`).
create unique index if not exists librapay_plati_nedeschisa_idx
  on public.librapay_plati (order_id)
  where stare = 'creata' and formular_la is null and intoarcere_la is null and ultima_notificare_la is null;
create index if not exists librapay_plati_de_hotarat_idx
  on public.librapay_plati (hotarare_la)
  where hotarare = any (array['in_lucru', 'de_marcat']::text[]);

drop trigger if exists set_librapay_plati_updated_at on public.librapay_plati;
create trigger set_librapay_plati_updated_at
  before update on public.librapay_plati
  for each row execute function public.set_updated_at();

-- Comerciantul (si echipa lui) isi vede platile; scrie numai serverul (service role).
alter table public.librapay_plati enable row level security;
drop policy if exists owner_select_librapay_plati on public.librapay_plati;
create policy owner_select_librapay_plati on public.librapay_plati
  for select using (
    business_id in (select businesses.id from public.businesses where businesses.user_id = (select auth.uid()))
  );
select privat.pune_regula_membri('public.librapay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);

/*
 * ⚠ Coloanele citite din browser se dau PE NUME. Un privilegiu pe tabel ar acoperi orice privilegiu pe coloana, deci
 * se ia intreg si se da inapoi pe coloane: o coloana adaugata candva nu ajunge singura in browser.
 */
revoke all on table public.librapay_plati from anon, authenticated;
grant select (
  id, business_id, order_id, order_number, mediu, terminal, ordin, descriere, suma_bani, moneda, stare, hotarare,
  hotarare_la, motiv, action, rc, mesaj, rrn, int_ref, aprobare, aprobat_bani, autorizata_la, timestamp_librapay,
  formular_la, intoarcere_la, ultima_notificare_la, incasata_la, incasat_bani, intors_la, intors_bani,
  declarata_anulata_la, istoric, created_at, updated_at
) on table public.librapay_plati to authenticated;
/* Serverul (cheia de serviciu) scrie si citeste tot; scris aici ca migratia sa nu depinda de „default privileges”. */
grant select, insert, update, delete on table public.librapay_plati to service_role;

commit;

notify pgrst, 'reload schema';
