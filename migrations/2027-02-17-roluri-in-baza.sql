-- Rolurile in baza (etapa E6 din docs/magazine-si-roluri/PLAN.md) - 30.11.2026.
--
-- APLICATA in productie pe 01.12.2026, la lansarea lucrarii, dupa `2027-02-16-date-pe-magazin.sql`
-- (docs/magazine-si-roluri/REGISTRU.md, „Lansarea”). Pana atunci a stat in `docs/magazine-si-roluri/migratii/`.
--
-- Un om poate lucra intr-un magazin care nu e al lui, printr-un ROL (o multime de permisiuni `modul.fapta`). Aici
-- apar: rolurile, membrii, invitatiile, jurnalul magazinului si regulile de acces pentru membri.
--
-- ⚠⚠ ADITIVA. REGULILE PROPRIETARULUI NU SE ATING. Planul spunea „se rescriu cele 83 de politici si se despart cele
-- 13 `ALL`”, si tot el numea asta schimbarea cea mai periculoasa din lucrare: o regula rescrisa gresit nu da eroare,
-- da o lista goala. Masurat pe baza (30.11.2026): toate cele 97 de reguli de proprietar spun acelasi lucru, „randul
-- e al unui magazin al meu”. Deci ele raman cum sunt, cuvant cu cuvant, iar pentru membri se ADAUGA reguli alaturate
-- (`membri_citesc`, `membri_adauga`, `membri_modifica`, `membri_sterg`), care spun „randul e al unui magazin in care
-- sunt membru activ, cu permisiunea asta”. Baza le aduna cu SAU. Acelasi acces la capat, fara nicio clipa in care
-- proprietarul sa poata pierde ceva. Cat timp `membri_magazin` e gol, regulile noi nu deschid nimic nimanui.
--
-- Se poate aplica inainte sau dupa cod: codul vechi nu stie de tabelele noi si nu e atins de regulile noi.
--
-- CE DESCHIDE BAZA UNUI MEMBRU (stratul gros; deosebirile fine le tine poarta de pe server):
--   - citirea, pe module: fiecare tabel al magazinului cu permisiunile lui (`src/lib/acces/permisiuni-baza.ts`);
--   - scrierea, numai acolo unde codul scrie azi cu drepturile omului logat (masurat pe arborele de sintaxa);
--   - magazinul, setarile si abonamentul lui: le citeste orice membru activ (le cere fiecare pagina a panoului).
--     Vederea `store_settings` NU decripteaza cheile integrarilor pentru un om logat, nici pentru proprietar;
--   - in setari, un membru schimba doar coloanele modulului lui: un declansator verifica fiecare coloana schimbata.
--
-- Bucata dintre marcajele „GENERAT” vine din cod (`npm run roluri-baza -- --scrie`) si nu se editeaza de mana.

-- ---------------------------------------------------------------------------
-- Rolurile
-- ---------------------------------------------------------------------------

create table if not exists public.roluri_magazin (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete cascade,
  cheie text,
  nume text not null,
  descriere text not null default '',
  permisiuni text[] not null default '{}',
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint roluri_magazin_sistem_sau_propriu check ((business_id is null) = (cheie is not null)),
  constraint roluri_magazin_nume_nevid check (btrim(nume) <> '')
);

comment on table public.roluri_magazin is
  'Rolurile: cele de sistem (fara magazin, cu `cheie`, comune tuturor) si cele proprii ale unui magazin. Lista de '
  'permisiuni vine din `src/lib/acces/permisiuni.ts`. Scrie DOAR serverul.';

create unique index if not exists roluri_magazin_cheie_key on public.roluri_magazin (cheie) where business_id is null;
create unique index if not exists roluri_magazin_nume_key
  on public.roluri_magazin (business_id, lower(btrim(nume))) where business_id is not null;

-- ---------------------------------------------------------------------------
-- Membrii
-- ---------------------------------------------------------------------------

create table if not exists public.membri_magazin (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rol_id uuid not null references public.roluri_magazin(id) on delete restrict,
  stare text not null default 'activ',
  invitat_de uuid references auth.users(id) on delete set null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  primary key (business_id, user_id),
  constraint membri_magazin_stare_cunoscuta check (stare in ('activ', 'suspendat'))
);

comment on table public.membri_magazin is
  'Cine lucreaza intr-un magazin care nu e al lui, si cu ce rol. PROPRIETARUL nu are rand aici: e '
  '`businesses.user_id`. Un rand `suspendat` nu deschide nimic. Scrie DOAR serverul.';

create index if not exists membri_magazin_om_idx on public.membri_magazin (user_id, business_id);
create index if not exists membri_magazin_rol_idx on public.membri_magazin (rol_id);
create index if not exists membri_magazin_invitat_de_idx on public.membri_magazin (invitat_de) where invitat_de is not null;

-- ---------------------------------------------------------------------------
-- Invitatiile
-- ---------------------------------------------------------------------------

create table if not exists public.invitatii_magazin (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  email text not null,
  rol_id uuid not null references public.roluri_magazin(id) on delete cascade,
  amprenta_jeton text not null,
  invitat_de uuid references auth.users(id) on delete set null,
  expira_la timestamp with time zone not null,
  acceptata_la timestamp with time zone,
  acceptata_de uuid references auth.users(id) on delete set null,
  revocata_la timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint invitatii_magazin_email_curat check (email = lower(btrim(email)) and email <> ''),
  constraint invitatii_magazin_o_singura_incheiere check (acceptata_la is null or revocata_la is null)
);

comment on table public.invitatii_magazin is
  'Invitatiile in echipa unui magazin. Se tine AMPRENTA jetonului din e-mail (sha256), nu jetonul: cine citeste '
  'tabelul nu poate accepta in locul celui invitat. Scrie DOAR serverul.';

create unique index if not exists invitatii_magazin_jeton_key on public.invitatii_magazin (amprenta_jeton);
-- O singura invitatie DESCHISA pe adresa, intr-un magazin: a doua o inlocuieste pe prima, nu sta langa ea.
create unique index if not exists invitatii_magazin_deschisa_key
  on public.invitatii_magazin (business_id, email) where acceptata_la is null and revocata_la is null;
create index if not exists invitatii_magazin_rol_idx on public.invitatii_magazin (rol_id);
create index if not exists invitatii_magazin_invitat_de_idx on public.invitatii_magazin (invitat_de) where invitat_de is not null;
create index if not exists invitatii_magazin_acceptata_de_idx on public.invitatii_magazin (acceptata_de) where acceptata_de is not null;

-- ---------------------------------------------------------------------------
-- Jurnalul magazinului
-- ---------------------------------------------------------------------------

create table if not exists public.jurnal_magazin (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid,
  nume_om text not null default '',
  ca_suport boolean not null default false,
  actiune text not null,
  tinta_tip text,
  tinta_id text,
  detalii jsonb,
  adresa_ip text,
  created_at timestamp with time zone not null default now()
);

comment on table public.jurnal_magazin is
  'Cine, in ce magazin, ce a facut si asupra carui lucru. `user_id` fara cheie straina si cu numele alaturi: randul '
  'ramane de citit si dupa ce contul omului a fost sters. `ca_suport` = intrarea suportului Edinio in cont. Scrie '
  'DOAR serverul, din poarta.';

create index if not exists jurnal_magazin_magazin_idx on public.jurnal_magazin (business_id, created_at desc);
create index if not exists jurnal_magazin_om_idx
  on public.jurnal_magazin (business_id, user_id, created_at desc) where user_id is not null;

-- ---------------------------------------------------------------------------
-- Clopotelul unui membru
-- ---------------------------------------------------------------------------

-- Notificarile unui magazin sunt scrise pe numele proprietarului si au un singur semn „citita”. Un membru nu-l
-- poate folosi (ar stinge notificarea si pentru ceilalti), asa ca isi tine singur clipa pana la care le-a vazut.
alter table public.stare_membru add column if not exists notificari_vazute_la timestamp with time zone;

comment on column public.stare_membru.notificari_vazute_la is
  'Pana la ce clipa a vazut omul notificarile acestui magazin. Pentru membri tine loc de `notifications.is_read`, '
  'care e unul singur pe notificare.';

-- ---------------------------------------------------------------------------
-- „In ce magazine sunt membru”
-- ---------------------------------------------------------------------------

-- Magazinele in care cel care intreaba e membru ACTIV si rolul lui are cel putin una dintre permisiunile cerute.
-- ⚠ Rolul trebuie sa fie de sistem sau al ACELUI magazin: un rand legat (dintr-o greseala de scriere) de rolul altui
-- magazin nu deschide nimic.
create or replace function privat.magazinele_membrului(p_permisiuni text[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select m.business_id
    from public.membri_magazin m
    join public.roluri_magazin r on r.id = m.rol_id
   where m.user_id = (select auth.uid())
     and m.stare = 'activ'
     and (r.business_id is null or r.business_id = m.business_id)
     and r.permisiuni && p_permisiuni
$function$;

-- Magazinele in care cel care intreaba e membru activ, cu orice rol.
create or replace function privat.magazinele_in_care_sunt_membru()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select m.business_id
    from public.membri_magazin m
   where m.user_id = (select auth.uid())
     and m.stare = 'activ'
$function$;

-- Magazinele in care cel care intreaba e PROPRIETAR, sau membru activ cu una dintre permisiunile cerute.
create or replace function privat.magazinele_mele(p_permisiuni text[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select b.id from public.businesses b where b.user_id = (select auth.uid())
  union
  select privat.magazinele_membrului(p_permisiuni)
$function$;

-- Functiile raspund doar despre cel care intreaba (`auth.uid()`), deci nu spun nimic despre altcineva. Le cheama
-- regulile de acces ale omului logat; un vizitator nelogat n-are ce cauta la ele.
revoke execute on function privat.magazinele_membrului(text[]) from public;
revoke execute on function privat.magazinele_membrului(text[]) from anon;
grant execute on function privat.magazinele_membrului(text[]) to authenticated, service_role;
revoke execute on function privat.magazinele_in_care_sunt_membru() from public;
revoke execute on function privat.magazinele_in_care_sunt_membru() from anon;
grant execute on function privat.magazinele_in_care_sunt_membru() to authenticated, service_role;
revoke execute on function privat.magazinele_mele(text[]) from public;
revoke execute on function privat.magazinele_mele(text[]) from anon;
grant execute on function privat.magazinele_mele(text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Unealta care pune o regula de acces (sau o aduce la zi, daca exista)
-- ---------------------------------------------------------------------------

-- `create policy` nu se poate repeta. Unealta o creeaza prima oara si ii schimba expresia dupa aceea, deci migratia
-- se poate rula de mai multe ori, iar o schimbare a matricei de roluri e doar o rulare noua a bucatii generate.
create or replace function privat.pune_regula(p_tabel regclass, p_nume text, p_comanda text, p_expresie text)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  v_comanda text := lower(p_comanda);
  v_conditii text;
begin
  if v_comanda not in ('select', 'insert', 'update', 'delete') then
    raise exception 'comanda necunoscuta pentru o regula de acces: %', p_comanda;
  end if;
  v_conditii := case v_comanda
    when 'insert' then format('with check (%s)', p_expresie)
    when 'update' then format('using (%s) with check (%s)', p_expresie, p_expresie)
    else format('using (%s)', p_expresie)
  end;
  if exists (select 1 from pg_catalog.pg_policy p where p.polrelid = p_tabel and p.polname = p_nume) then
    execute format('alter policy %I on %s %s', p_nume, p_tabel, v_conditii);
  else
    execute format('create policy %I on %s as permissive for %s to authenticated %s', p_nume, p_tabel, v_comanda, v_conditii);
  end if;
end
$function$;

-- Regula pentru MEMBRI a unui tabel, cu numele dupa comanda.
create or replace function privat.pune_regula_membri(p_tabel regclass, p_comanda text, p_expresie text)
returns void
language plpgsql
set search_path = ''
as $function$
begin
  perform privat.pune_regula(p_tabel, case lower(p_comanda)
    when 'select' then 'membri_citesc'
    when 'insert' then 'membri_adauga'
    when 'update' then 'membri_modifica'
    when 'delete' then 'membri_sterg'
  end, p_comanda, p_expresie);
end
$function$;

revoke execute on function privat.pune_regula(regclass, text, text, text) from public;
revoke execute on function privat.pune_regula(regclass, text, text, text) from anon;
revoke execute on function privat.pune_regula(regclass, text, text, text) from authenticated;
revoke execute on function privat.pune_regula_membri(regclass, text, text) from public;
revoke execute on function privat.pune_regula_membri(regclass, text, text) from anon;
revoke execute on function privat.pune_regula_membri(regclass, text, text) from authenticated;

-- ---------------------------------------------------------------------------
-- Tabelele noi: cine le citeste. Nimeni nu le scrie din browser.
-- ---------------------------------------------------------------------------

alter table public.roluri_magazin enable row level security;
alter table public.membri_magazin enable row level security;
alter table public.invitatii_magazin enable row level security;
alter table public.jurnal_magazin enable row level security;

revoke all on table public.roluri_magazin from public;
revoke all on table public.roluri_magazin from anon;
revoke all on table public.roluri_magazin from authenticated;
grant select on table public.roluri_magazin to authenticated;
grant all on table public.roluri_magazin to service_role;

revoke all on table public.membri_magazin from public;
revoke all on table public.membri_magazin from anon;
revoke all on table public.membri_magazin from authenticated;
grant select on table public.membri_magazin to authenticated;
grant all on table public.membri_magazin to service_role;

revoke all on table public.invitatii_magazin from public;
revoke all on table public.invitatii_magazin from anon;
revoke all on table public.invitatii_magazin from authenticated;
grant select on table public.invitatii_magazin to authenticated;
grant all on table public.invitatii_magazin to service_role;

revoke all on table public.jurnal_magazin from public;
revoke all on table public.jurnal_magazin from anon;
revoke all on table public.jurnal_magazin from authenticated;
grant select on table public.jurnal_magazin to authenticated;
grant all on table public.jurnal_magazin to service_role;

-- Rolurile de sistem le citeste orice om logat. Pe cele proprii ale unui magazin: proprietarul si membrii lui activi
-- (un om isi poate citi rolul, ca meniul lui sa se poata construi).
select privat.pune_regula('public.roluri_magazin', 'rolurile_se_citesc', 'select', $r$
  business_id is null
  or business_id in (select b.id from public.businesses b where b.user_id = (select auth.uid()))
  or business_id in (select privat.magazinele_in_care_sunt_membru())
$r$);

-- Echipa unui magazin o vad proprietarul si cei cu `echipa.vede`. Fiecare om isi vede randurile LUI, in orice magazin.
select privat.pune_regula('public.membri_magazin', 'echipa_se_citeste', 'select', $r$
  user_id = (select auth.uid())
  or business_id in (select privat.magazinele_mele(array['echipa.vede']))
$r$);

select privat.pune_regula('public.invitatii_magazin', 'invitatiile_se_citesc', 'select', $r$
  business_id in (select privat.magazinele_mele(array['echipa.vede']))
$r$);

select privat.pune_regula('public.jurnal_magazin', 'jurnalul_se_citeste', 'select', $r$
  business_id in (select privat.magazinele_mele(array['jurnal.vede']))
$r$);

-- ---------------------------------------------------------------------------
-- Randuri care nu au voie sa existe
-- ---------------------------------------------------------------------------

-- Un membru: nu e proprietarul magazinului (proprietarul are tot, fara rol) si rolul lui e de sistem sau al
-- ACELUI magazin (rolul propriu al altui magazin poate purta alte permisiuni decat crede cel care il da).
create or replace function privat.membru_valid()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_proprietar uuid;
  v_magazin_rol uuid;
begin
  select b.user_id into v_proprietar from public.businesses b where b.id = new.business_id;
  if v_proprietar = new.user_id then
    raise exception 'proprietarul magazinului nu poate fi si membru al lui' using errcode = '23514';
  end if;
  select r.business_id into v_magazin_rol from public.roluri_magazin r where r.id = new.rol_id;
  if v_magazin_rol is not null and v_magazin_rol <> new.business_id then
    raise exception 'rolul e al altui magazin' using errcode = '23514';
  end if;
  return new;
end
$function$;

-- Un rol poarta doar permisiuni care exista (lista vine din cod, prin `privat.permisiuni_cunoscute`).
create or replace function privat.rol_cu_permisiuni_cunoscute()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if not (new.permisiuni <@ privat.permisiuni_cunoscute()) then
    raise exception 'rolul poarta o permisiune necunoscuta' using errcode = '23514';
  end if;
  return new;
end
$function$;

revoke execute on function privat.membru_valid() from public;
revoke execute on function privat.membru_valid() from anon;
revoke execute on function privat.membru_valid() from authenticated;
revoke execute on function privat.rol_cu_permisiuni_cunoscute() from public;
revoke execute on function privat.rol_cu_permisiuni_cunoscute() from anon;
revoke execute on function privat.rol_cu_permisiuni_cunoscute() from authenticated;

-- ---------------------------------------------------------------------------
-- Setarile magazinului: un membru schimba doar coloanele modulului lui
-- ---------------------------------------------------------------------------

-- `store_settings` e UN rand in care stau si cheile integrarilor, si continutul paginilor, si TVA-ul. Regula pe rand
-- („are vreo permisiune care scrie in setari”) i-ar fi lasat unui om cu voie doar la pagini sa rescrie, chemand baza
-- direct, cheia de la facturare. Declansatorul verifica FIECARE coloana schimbata.
--
-- ⚠ Judeca doar scrierile facute DIRECT cu drepturile omului logat (`current_user`, ca `privat.decripteaza_config`).
-- Serverul (cheia de serviciu), functiile cu drepturi depline (`next_order_number` urca contorul de comenzi) si baza
-- insasi scriu ca pana acum. Proprietarul scrie orice, ca pana acum.
-- ⚠ Ramane SECURITY INVOKER: intr-o functie cu drepturi depline `current_user` ar fi proprietarul functiei.
create or replace function privat.setari_pazeste_coloanele()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_coloana text;
  v_cerute text[];
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if exists (select 1 from public.businesses b where b.id = old.business_id and b.user_id = (select auth.uid())) then
    return new;
  end if;
  for v_coloana in
    select n.key
      from jsonb_each(to_jsonb(new)) n
     where n.value is distinct from (to_jsonb(old) -> n.key)
  loop
    v_cerute := privat.setari_permisiunile_coloanei(v_coloana);
    if v_cerute is null then
      continue;
    end if;
    if not exists (select 1 from privat.magazinele_membrului(v_cerute) m(id) where m.id = old.business_id) then
      raise exception 'rolul tau nu are voie sa schimbe „%” din setarile magazinului', v_coloana using errcode = '42501';
    end if;
  end loop;
  return new;
end
$function$;

-- O cheama declansatorul, cu drepturile omului logat.
revoke execute on function privat.setari_pazeste_coloanele() from public;
revoke execute on function privat.setari_pazeste_coloanele() from anon;
grant execute on function privat.setari_pazeste_coloanele() to authenticated, service_role;

-- >>> GENERAT din src/lib/acces/permisiuni.ts si permisiuni-baza.ts (`npm run roluri-baza -- --scrie`). NU se editeaza de mana.

-- Toate permisiunile care exista. Un rol nu poate purta alta cheie (declansatorul `rol_cu_permisiuni_cunoscute`).
create or replace function privat.permisiuni_cunoscute()
returns text[]
language sql
immutable
set search_path = ''
as $g$
  select array['panou.vede', 'comenzi.vede', 'comenzi.creeaza', 'comenzi.editeaza', 'comenzi.anuleaza', 'comenzi.awb', 'comenzi.facturi', 'comenzi.exporta', 'retururi.vede', 'retururi.gestioneaza', 'decontari.vede', 'clienti.vede', 'clienti.editeaza', 'clienti.exporta', 'clienti.sterge', 'produse.vede', 'produse.editeaza', 'produse.sterge', 'produse.import', 'produse.stoc', 'discounturi.vede', 'discounturi.editeaza', 'oferte.vede', 'oferte.editeaza', 'statistici.vede', 'cosuri.vede', 'cosuri.recupereaza', 'sms.vede', 'sms.trimite', 'integrari.vede', 'integrari.administreaza', 'design.editeaza', 'media.vede', 'media.incarca', 'media.sterge', 'pagini.editeaza', 'formulare.editeaza', 'mesaje.vede', 'mesaje.raspunde', 'setari.magazin.vede', 'setari.magazin.editeaza', 'setari.vanzare.vede', 'setari.vanzare.editeaza', 'setari.clienti.vede', 'setari.clienti.editeaza', 'setari.legal.vede', 'setari.legal.editeaza', 'abonament.vede', 'abonament.administreaza', 'echipa.vede', 'echipa.administreaza', 'jurnal.vede', 'suport.vede', 'suport.scrie']::text[]
$g$;

-- Ce permisiuni lasa un MEMBRU sa schimbe o coloana din setarile magazinului (oricare dintre ele).
-- `null` = coloana se schimba singura, nu cere nimic. Vector gol = doar proprietarul (asa porneste orice coloana noua).
create or replace function privat.setari_permisiunile_coloanei(p_coloana text)
returns text[]
language sql
immutable
set search_path = ''
as $g$
  select case p_coloana
    when 'updated_at' then null::text[]
    when 'abandoned_cart_automation' then array['cosuri.recupereaza']
    when 'abandoned_cart_enabled' then array['cosuri.recupereaza']
    when 'aboutyou_config' then array['integrari.administreaza']
    when 'altex_config' then array['integrari.administreaza']
    when 'baselinker_config' then array['integrari.administreaza']
    when 'brevo_config' then array['integrari.administreaza']
    when 'card_discount_config' then array['setari.vanzare.editeaza']
    when 'cargus_config' then array['integrari.administreaza']
    when 'cod_discount_config' then array['setari.vanzare.editeaza']
    when 'cod_fee_config' then array['setari.vanzare.editeaza']
    when 'colete_config' then array['integrari.administreaza']
    when 'cont_client_config' then array['setari.clienti.editeaza']
    when 'cookie_banner_config' then array['setari.legal.editeaza']
    when 'curiera_config' then array['integrari.administreaza']
    when 'currency' then array['setari.vanzare.editeaza']
    when 'default_shipping_cost' then array['setari.vanzare.editeaza']
    when 'dhl_config' then array['integrari.administreaza']
    when 'dpd_config' then array['integrari.administreaza']
    when 'easybill_config' then array['integrari.administreaza']
    when 'easysales_config' then array['integrari.administreaza']
    when 'ecolet_config' then array['integrari.administreaza']
    when 'egenius_config' then array['integrari.administreaza']
    when 'emag_config' then array['integrari.administreaza']
    when 'email_config' then array['integrari.administreaza']
    when 'epacket_config' then array['integrari.administreaza']
    when 'facebook_feeds' then array['integrari.administreaza']
    when 'factureaza_config' then array['integrari.administreaza']
    when 'facturis_config' then array['integrari.administreaza']
    when 'fan_courier_config' then array['integrari.administreaza']
    when 'fedex_config' then array['integrari.administreaza']
    when 'fgo_config' then array['integrari.administreaza']
    when 'free_shipping_threshold' then array['setari.vanzare.editeaza']
    when 'gls_config' then array['integrari.administreaza']
    when 'google_analytics_config' then array['integrari.administreaza']
    when 'google_merchant_config' then array['integrari.administreaza']
    when 'gpsr_config' then array['setari.legal.editeaza']
    when 'gpwebpay_config' then array['integrari.administreaza']
    when 'ingwebpay_config' then array['integrari.administreaza']
    when 'innoship_config' then array['integrari.administreaza']
    when 'ipay_config' then array['integrari.administreaza']
    when 'klarna_config' then array['integrari.administreaza']
    when 'klaviyo_config' then array['integrari.administreaza']
    when 'librapay_config' then array['integrari.administreaza']
    when 'mailchimp_config' then array['integrari.administreaza']
    when 'marketing_config' then array['integrari.administreaza']
    when 'meta_capi_config' then array['integrari.administreaza']
    when 'min_order_amount' then array['setari.vanzare.editeaza']
    when 'netopia_config' then array['integrari.administreaza']
    when 'notice_config' then array['integrari.administreaza']
    when 'notifications_config' then array['setari.magazin.editeaza']
    when 'oblio_config' then array['integrari.administreaza']
    when 'okazii_config' then array['integrari.administreaza']
    when 'olx_config' then array['integrari.administreaza']
    when 'optinmonster_config' then array['integrari.administreaza']
    when 'order_number_format' then array['setari.magazin.editeaza']
    when 'packeta_config' then array['integrari.administreaza']
    when 'page_content' then array['design.editeaza', 'pagini.editeaza', 'setari.magazin.editeaza', 'setari.vanzare.editeaza', 'setari.legal.editeaza', 'setari.clienti.editeaza', 'comenzi.editeaza', 'comenzi.exporta', 'integrari.administreaza']
    when 'pallex_config' then array['integrari.administreaza']
    when 'payment_methods' then array['setari.vanzare.editeaza']
    when 'payu_config' then array['integrari.administreaza']
    when 'pepita_config' then array['integrari.administreaza']
    when 'posta_config' then array['integrari.administreaza']
    when 'prices_include_vat' then array['setari.vanzare.editeaza']
    when 'returns_config' then array['setari.vanzare.editeaza']
    when 'revolut_config' then array['integrari.administreaza']
    when 'saga_config' then array['integrari.administreaza']
    when 'sameday_config' then array['integrari.administreaza']
    when 'shipo_config' then array['integrari.administreaza']
    when 'shipping_classes' then array['setari.vanzare.editeaza']
    when 'shipping_enabled' then array['setari.vanzare.editeaza']
    when 'shipping_rules' then array['setari.vanzare.editeaza']
    when 'shipping_zones' then array['setari.vanzare.editeaza']
    when 'show_vat_breakdown' then array['setari.vanzare.editeaza']
    when 'show_vat_label' then array['setari.vanzare.editeaza']
    when 'smartbill_config' then array['integrari.administreaza']
    when 'smartship_config' then array['integrari.administreaza']
    when 'smso_config' then array['integrari.administreaza']
    when 'store_policies' then array['setari.legal.editeaza']
    when 'storefront_design' then array['design.editeaza']
    when 'storefront_design_draft' then array['design.editeaza']
    when 'storefront_design_pub_at' then array['design.editeaza']
    when 'stripe_config' then array['integrari.administreaza']
    when 'suport_config' then array['integrari.administreaza']
    when 'tbi_config' then array['integrari.administreaza']
    when 'themarketer_config' then array['integrari.administreaza']
    when 'tiktok_capi_config' then array['integrari.administreaza']
    when 'trendyol_config' then array['integrari.administreaza']
    when 'ups_config' then array['integrari.administreaza']
    when 'vat_enabled' then array['setari.vanzare.editeaza']
    when 'vat_rate' then array['setari.vanzare.editeaza']
    when 'viva_config' then array['integrari.administreaza']
    when 'woot_config' then array['integrari.administreaza']
    else '{}'::text[]
  end
$g$;

-- Rolurile de sistem, comune tuturor magazinelor (fara magazin, cu cheie). Rularea repetata le aduce la zi.
insert into public.roluri_magazin (cheie, nume, descriere, permisiuni) values
  ('administrator', 'Administrator', 'Face tot ce face proprietarul, mai puțin ștergerea magazinului și mutarea proprietății.',
   array['panou.vede', 'comenzi.vede', 'comenzi.creeaza', 'comenzi.editeaza', 'comenzi.anuleaza', 'comenzi.awb', 'comenzi.facturi', 'comenzi.exporta', 'retururi.vede', 'retururi.gestioneaza', 'decontari.vede', 'clienti.vede', 'clienti.editeaza', 'clienti.exporta', 'clienti.sterge', 'produse.vede', 'produse.editeaza', 'produse.sterge', 'produse.import', 'produse.stoc', 'discounturi.vede', 'discounturi.editeaza', 'oferte.vede', 'oferte.editeaza', 'statistici.vede', 'cosuri.vede', 'cosuri.recupereaza', 'sms.vede', 'sms.trimite', 'integrari.vede', 'integrari.administreaza', 'design.editeaza', 'media.vede', 'media.incarca', 'media.sterge', 'pagini.editeaza', 'formulare.editeaza', 'mesaje.vede', 'mesaje.raspunde', 'setari.magazin.vede', 'setari.magazin.editeaza', 'setari.vanzare.vede', 'setari.vanzare.editeaza', 'setari.clienti.vede', 'setari.clienti.editeaza', 'setari.legal.vede', 'setari.legal.editeaza', 'abonament.vede', 'abonament.administreaza', 'echipa.vede', 'echipa.administreaza', 'jurnal.vede', 'suport.vede', 'suport.scrie']),
  ('manager', 'Manager', 'Conduce vânzarea de zi cu zi: comenzi, produse, clienți, promoții și conținut. Nu schimbă integrările, designul, abonamentul sau echipa.',
   array['panou.vede', 'comenzi.vede', 'comenzi.creeaza', 'comenzi.editeaza', 'comenzi.anuleaza', 'comenzi.awb', 'comenzi.facturi', 'comenzi.exporta', 'retururi.vede', 'retururi.gestioneaza', 'decontari.vede', 'clienti.vede', 'clienti.editeaza', 'clienti.exporta', 'produse.vede', 'produse.editeaza', 'produse.sterge', 'produse.import', 'produse.stoc', 'discounturi.vede', 'discounturi.editeaza', 'oferte.vede', 'oferte.editeaza', 'statistici.vede', 'cosuri.vede', 'cosuri.recupereaza', 'sms.vede', 'sms.trimite', 'integrari.vede', 'media.vede', 'media.incarca', 'media.sterge', 'pagini.editeaza', 'formulare.editeaza', 'mesaje.vede', 'mesaje.raspunde', 'setari.vanzare.vede', 'suport.vede', 'suport.scrie']),
  ('agent-vanzari', 'Agent de vânzări', 'Lucrează cu comenzile și cu clienții: preia comenzi, emite AWB-uri și facturi, recuperează coșuri, răspunde la mesaje.',
   array['panou.vede', 'comenzi.vede', 'comenzi.creeaza', 'comenzi.editeaza', 'comenzi.awb', 'comenzi.facturi', 'retururi.vede', 'clienti.vede', 'clienti.editeaza', 'produse.vede', 'discounturi.vede', 'oferte.vede', 'cosuri.vede', 'cosuri.recupereaza', 'mesaje.vede', 'mesaje.raspunde', 'suport.vede', 'suport.scrie']),
  ('responsabil-produse', 'Responsabil produse', 'Ține catalogul: produse, categorii, stoc, oferte și fișierele lor. Nu vede comenzile și clienții.',
   array['panou.vede', 'produse.vede', 'produse.editeaza', 'produse.sterge', 'produse.import', 'produse.stoc', 'oferte.vede', 'oferte.editeaza', 'media.vede', 'media.incarca', 'media.sterge', 'suport.vede', 'suport.scrie']),
  ('operator-comenzi', 'Operator comenzi', 'Pregătește și expediază comenzile: stări, AWB-uri, facturi și retururi.',
   array['panou.vede', 'comenzi.vede', 'comenzi.editeaza', 'comenzi.awb', 'comenzi.facturi', 'retururi.vede', 'retururi.gestioneaza', 'clienti.vede', 'produse.vede', 'suport.vede', 'suport.scrie'])
on conflict (cheie) where business_id is null
do update set nume = excluded.nume, descriere = excluded.descriere, permisiuni = excluded.permisiuni;

-- Regulile pentru MEMBRI, alaturi de cele ale proprietarului (care nu se ating). Rularea repetata le aduce la zi.
select privat.pune_regula_membri('public.businesses', 'select', $r$id in (select privat.magazinele_in_care_sunt_membru())$r$);
select privat.pune_regula_membri('privat.store_settings', 'select', $r$business_id in (select privat.magazinele_in_care_sunt_membru())$r$);
select privat.pune_regula_membri('public.abonamente_magazin', 'select', $r$business_id in (select privat.magazinele_in_care_sunt_membru())$r$);
select privat.pune_regula_membri('privat.store_settings', 'update', $r$business_id in (select privat.magazinele_membrului(array['comenzi.editeaza', 'comenzi.exporta', 'cosuri.recupereaza', 'design.editeaza', 'integrari.administreaza', 'pagini.editeaza', 'setari.clienti.editeaza', 'setari.legal.editeaza', 'setari.magazin.editeaza', 'setari.vanzare.editeaza']))$r$);
select privat.pune_regula_membri('public.notifications', 'select', $r$business_id in (select privat.magazinele_membrului(array['panou.vede']))$r$);
select privat.pune_regula_membri('public.invoices', 'select', $r$business_id in (select privat.magazinele_membrului(array['abonament.vede']))$r$);
select privat.pune_regula_membri('public.orders', 'select', $r$business_id in (select privat.magazinele_membrului(array['comenzi.vede']))$r$);
select privat.pune_regula_membri('public.orders', 'update', $r$business_id in (select privat.magazinele_membrului(array['comenzi.editeaza', 'comenzi.anuleaza', 'comenzi.awb', 'comenzi.facturi']))$r$);
select privat.pune_regula_membri('public.return_requests', 'select', $r$business_id in (select privat.magazinele_membrului(array['retururi.vede']))$r$);
select privat.pune_regula_membri('public.return_requests', 'update', $r$business_id in (select privat.magazinele_membrului(array['retururi.gestioneaza']))$r$);
select privat.pune_regula_membri('public.return_requests', 'delete', $r$business_id in (select privat.magazinele_membrului(array['retururi.gestioneaza']))$r$);
select privat.pune_regula_membri('public.courier_settlements', 'select', $r$business_id in (select privat.magazinele_membrului(array['decontari.vede']))$r$);
select privat.pune_regula_membri('public.tbi_cereri', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.payu_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.viva_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.librapay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.ingwebpay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.egenius_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.gpwebpay_plati', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.saga_exporturi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.products', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.vede']))$r$);
select privat.pune_regula_membri('public.products', 'insert', $r$business_id in (select privat.magazinele_membrului(array['produse.editeaza', 'produse.import']))$r$);
select privat.pune_regula_membri('public.products', 'update', $r$business_id in (select privat.magazinele_membrului(array['produse.editeaza', 'produse.stoc', 'produse.import', 'produse.sterge']))$r$);
select privat.pune_regula_membri('public.products', 'delete', $r$business_id in (select privat.magazinele_membrului(array['produse.sterge']))$r$);
select privat.pune_regula_membri('public.categories', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.vede']))$r$);
select privat.pune_regula_membri('public.categories', 'insert', $r$business_id in (select privat.magazinele_membrului(array['produse.editeaza']))$r$);
select privat.pune_regula_membri('public.categories', 'update', $r$business_id in (select privat.magazinele_membrului(array['produse.editeaza']))$r$);
select privat.pune_regula_membri('public.categories', 'delete', $r$business_id in (select privat.magazinele_membrului(array['produse.sterge']))$r$);
select privat.pune_regula_membri('public.brands', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.vede']))$r$);
select privat.pune_regula_membri('public.brands', 'insert', $r$business_id in (select privat.magazinele_membrului(array['produse.editeaza']))$r$);
select privat.pune_regula_membri('public.product_imports', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.import']))$r$);
select privat.pune_regula_membri('public.product_import_rows', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.import']))$r$);
select privat.pune_regula_membri('public.stock_feed_sources', 'select', $r$business_id in (select privat.magazinele_membrului(array['produse.stoc']))$r$);
select privat.pune_regula_membri('public.customers', 'select', $r$business_id in (select privat.magazinele_membrului(array['clienti.vede']))$r$);
select privat.pune_regula_membri('public.customer_segments', 'select', $r$business_id in (select privat.magazinele_membrului(array['clienti.vede']))$r$);
select privat.pune_regula_membri('public.customer_segments', 'insert', $r$business_id in (select privat.magazinele_membrului(array['clienti.editeaza']))$r$);
select privat.pune_regula_membri('public.customer_segments', 'delete', $r$business_id in (select privat.magazinele_membrului(array['clienti.editeaza']))$r$);
select privat.pune_regula_membri('public.customer_segment_members', 'select', $r$segment_id in (select p.id from public.customer_segments p where p.business_id in (select privat.magazinele_membrului(array['clienti.vede'])))$r$);
select privat.pune_regula_membri('public.customer_segment_members', 'insert', $r$segment_id in (select p.id from public.customer_segments p where p.business_id in (select privat.magazinele_membrului(array['clienti.editeaza'])))$r$);
select privat.pune_regula_membri('public.customer_imports', 'select', $r$business_id in (select privat.magazinele_membrului(array['clienti.vede']))$r$);
select privat.pune_regula_membri('public.discounts', 'select', $r$business_id in (select privat.magazinele_membrului(array['discounturi.vede']))$r$);
select privat.pune_regula_membri('public.discounts', 'insert', $r$business_id in (select privat.magazinele_membrului(array['discounturi.editeaza']))$r$);
select privat.pune_regula_membri('public.discounts', 'update', $r$business_id in (select privat.magazinele_membrului(array['discounturi.editeaza']))$r$);
select privat.pune_regula_membri('public.discounts', 'delete', $r$business_id in (select privat.magazinele_membrului(array['discounturi.editeaza']))$r$);
select privat.pune_regula_membri('public.discount_customer_uses', 'select', $r$business_id in (select privat.magazinele_membrului(array['discounturi.vede']))$r$);
select privat.pune_regula_membri('public.offers', 'select', $r$business_id in (select privat.magazinele_membrului(array['oferte.vede']))$r$);
select privat.pune_regula_membri('public.offers', 'insert', $r$business_id in (select privat.magazinele_membrului(array['oferte.editeaza']))$r$);
select privat.pune_regula_membri('public.offers', 'update', $r$business_id in (select privat.magazinele_membrului(array['oferte.editeaza']))$r$);
select privat.pune_regula_membri('public.offers', 'delete', $r$business_id in (select privat.magazinele_membrului(array['oferte.editeaza']))$r$);
select privat.pune_regula_membri('public.abandoned_carts', 'select', $r$business_id in (select privat.magazinele_membrului(array['cosuri.vede']))$r$);
select privat.pune_regula_membri('public.abandoned_carts', 'update', $r$business_id in (select privat.magazinele_membrului(array['cosuri.recupereaza']))$r$);
select privat.pune_regula_membri('public.abandoned_carts', 'delete', $r$business_id in (select privat.magazinele_membrului(array['cosuri.recupereaza']))$r$);
select privat.pune_regula_membri('public.recovery_sends', 'select', $r$business_id in (select privat.magazinele_membrului(array['cosuri.vede']))$r$);
select privat.pune_regula_membri('public.recovery_optout', 'select', $r$business_id in (select privat.magazinele_membrului(array['cosuri.vede']))$r$);
select privat.pune_regula_membri('public.sms_campaigns', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.sms_campaign_destinatari', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.sms_templates', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.sms_templates', 'insert', $r$business_id in (select privat.magazinele_membrului(array['sms.trimite']))$r$);
select privat.pune_regula_membri('public.sms_templates', 'delete', $r$business_id in (select privat.magazinele_membrului(array['sms.trimite']))$r$);
select privat.pune_regula_membri('public.sms_optout', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.notice_sms_log', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.notice_inbox', 'select', $r$business_id in (select privat.magazinele_membrului(array['sms.vede']))$r$);
select privat.pune_regula_membri('public.site_analytics', 'select', $r$business_id in (select privat.magazinele_membrului(array['statistici.vede']))$r$);
select privat.pune_regula_membri('public.analitice_zilnic', 'select', $r$business_id in (select privat.magazinele_membrului(array['statistici.vede']))$r$);
select privat.pune_regula_membri('public.analitice_zilnic_sursa', 'select', $r$business_id in (select privat.magazinele_membrului(array['statistici.vede']))$r$);
select privat.pune_regula_membri('public.business_daily_stats', 'select', $r$business_id in (select privat.magazinele_membrului(array['statistici.vede']))$r$);
select privat.pune_regula_membri('public.media_library', 'select', $r$business_id in (select privat.magazinele_membrului(array['media.vede']))$r$);
select privat.pune_regula_membri('public.media_library', 'insert', $r$business_id in (select privat.magazinele_membrului(array['media.incarca', 'produse.editeaza', 'design.editeaza', 'pagini.editeaza', 'formulare.editeaza', 'setari.magazin.editeaza']))$r$);
select privat.pune_regula_membri('public.media_library', 'update', $r$business_id in (select privat.magazinele_membrului(array['media.incarca']))$r$);
select privat.pune_regula_membri('public.media_library', 'delete', $r$business_id in (select privat.magazinele_membrului(array['media.sterge']))$r$);
select privat.pune_regula_membri('public.custom_pages', 'select', $r$business_id in (select privat.magazinele_membrului(array['pagini.editeaza', 'design.editeaza']))$r$);
select privat.pune_regula_membri('public.custom_pages', 'insert', $r$business_id in (select privat.magazinele_membrului(array['pagini.editeaza']))$r$);
select privat.pune_regula_membri('public.custom_pages', 'update', $r$business_id in (select privat.magazinele_membrului(array['pagini.editeaza']))$r$);
select privat.pune_regula_membri('public.custom_pages', 'delete', $r$business_id in (select privat.magazinele_membrului(array['pagini.editeaza']))$r$);
select privat.pune_regula_membri('public.forms', 'select', $r$business_id in (select privat.magazinele_membrului(array['formulare.editeaza', 'pagini.editeaza', 'design.editeaza', 'mesaje.vede']))$r$);
select privat.pune_regula_membri('public.forms', 'insert', $r$business_id in (select privat.magazinele_membrului(array['formulare.editeaza']))$r$);
select privat.pune_regula_membri('public.forms', 'update', $r$business_id in (select privat.magazinele_membrului(array['formulare.editeaza']))$r$);
select privat.pune_regula_membri('public.forms', 'delete', $r$business_id in (select privat.magazinele_membrului(array['formulare.editeaza']))$r$);
select privat.pune_regula_membri('public.page_form_submissions', 'select', $r$business_id in (select privat.magazinele_membrului(array['mesaje.vede']))$r$);
select privat.pune_regula_membri('public.page_form_submissions', 'update', $r$business_id in (select privat.magazinele_membrului(array['mesaje.raspunde']))$r$);
select privat.pune_regula_membri('public.brevo_suppressions', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.mailchimp_suppressions', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.intentii_publicare', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_listings', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_variants', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_orders', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_retururi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_batches', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_bulk_jobs', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_ceas_stare', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_intentii', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_listari_scoase', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_sku_istoric', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_veghe', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.aboutyou_webhook_inbox', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_produse', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.easysales_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.easysales_caracteristici', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_categorii', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_joburi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_request_log', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.easysales_webhook_inbox', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.baselinker_legaturi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.baselinker_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.altex_produse', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.altex_oferte', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.altex_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.altex_retururi', 'select', $r$business_id in (select privat.magazinele_membrului(array['retururi.vede']))$r$);
select privat.pune_regula_membri('public.altex_nomenclator', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.altex_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.emag_offers', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.emag_orders', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.emag_awb', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.emag_rma', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.emag_nomenclatoare', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.emag_request_log', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.emag_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.gmc_products', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.gmc_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.okazii_listari', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.okazii_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.olx_adverts', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.olx_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.olx_statistici_zilnice', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.pepita_listari', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.pepita_articole', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.pepita_comenzi', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_listings', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_variants', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'produse.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_orders', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_claims', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_claim_items', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede', 'comenzi.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_batches', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);
select privat.pune_regula_membri('public.trendyol_sync_queue', 'select', $r$business_id in (select privat.magazinele_membrului(array['integrari.vede']))$r$);

-- <<< GENERAT

revoke execute on function privat.permisiuni_cunoscute() from public;
revoke execute on function privat.permisiuni_cunoscute() from anon;
grant execute on function privat.permisiuni_cunoscute() to authenticated, service_role;
revoke execute on function privat.setari_permisiunile_coloanei(text) from public;
revoke execute on function privat.setari_permisiunile_coloanei(text) from anon;
grant execute on function privat.setari_permisiunile_coloanei(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Declansatoarele (dupa bucata generata: functiile pe care le cheama trebuie sa existe)
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'set_roluri_magazin_updated_at') then
    create trigger set_roluri_magazin_updated_at before update on public.roluri_magazin
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'set_membri_magazin_updated_at') then
    create trigger set_membri_magazin_updated_at before update on public.membri_magazin
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'membri_magazin_valid') then
    create trigger membri_magazin_valid before insert or update on public.membri_magazin
      for each row execute function privat.membru_valid();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'roluri_magazin_permisiuni_cunoscute') then
    create trigger roluri_magazin_permisiuni_cunoscute before insert or update on public.roluri_magazin
      for each row execute function privat.rol_cu_permisiuni_cunoscute();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'paza_coloanelor_membri') then
    create trigger paza_coloanelor_membri before update on privat.store_settings
      for each row execute function privat.setari_pazeste_coloanele();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Functiile cu drepturi depline care isi verifica singure proprietarul
-- ---------------------------------------------------------------------------

-- Patru functii ruleaza cu drepturi depline si intreaba ele „e magazinul tau?”. Primesc si membrii:
--   - `catalog_cauta`, `catalog_pagina`, `catalog_randuri` (catalogul vitrinei): un magazin NEPUBLICAT il vede
--     proprietarul, ca sa-si previzualizeze vitrina. Il vad acum si membrii lui activi;
--   - `cont_rupe_legaturile` (stergerea datelor unui client): si membrii cu `clienti.sterge`.
-- Se schimba doar randul de verificare din corpul de ACUM al fiecarei functii, nu se rescrie corpul din memorie: o
-- functie schimbata intre timp in productie nu e calcata. Daca randul nu se gaseste, migratia se opreste.
do $$
declare
  f record;
  v_def text;
  v_vechi text;
  v_nou text;
begin
  for f in
    select * from (values
      ('public.catalog_cauta(uuid, text[], jsonb, integer)',
       '(b.is_published or b.user_id = auth.uid())',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))'),
      ('public.catalog_pagina(uuid, jsonb, integer, integer)',
       '(b.is_published or b.user_id = auth.uid())',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))'),
      ('public.catalog_randuri(uuid, jsonb)',
       '(b.is_published or b.user_id = auth.uid())',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))'),
      ('public.cont_rupe_legaturile(uuid, text[])',
       'or exists (select 1 from public.businesses b where b.id = bid and b.user_id = (select auth.uid()))',
       'or exists (select 1 from public.businesses b where b.id = bid and b.user_id = (select auth.uid()))' || E'\n    '
         || 'or bid in (select privat.magazinele_membrului(array[''clienti.sterge'']))')
    ) as x(functie, vechi, nou)
  loop
    v_def := pg_get_functiondef(f.functie::regprocedure);
    v_vechi := f.vechi;
    v_nou := f.nou;
    if position(v_nou in v_def) > 0 then
      continue; -- deja la zi
    end if;
    if (length(v_def) - length(replace(v_def, v_vechi, ''))) / length(v_vechi) <> 1 then
      raise exception 'randul de verificare nu apare o singura data in %', f.functie;
    end if;
    execute replace(v_def, v_vechi, v_nou);
  end loop;
end $$;

notify pgrst, 'reload schema';
