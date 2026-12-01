-- Datele tinute pe CONT trec pe MAGAZIN (etapa E4 din docs/magazine-si-roluri/PLAN.md) - 30.11.2026.
--
-- APLICATA in productie pe 01.12.2026, la lansarea lucrarii, dupa `2027-02-15-abonament-pe-magazin.sql` si INAINTEA
-- codului (docs/magazine-si-roluri/REGISTRU.md, „Lansarea”). Pana atunci a stat in `docs/magazine-si-roluri/migratii/`.
--
-- Notificarile din clopotel, facturile abonamentului, e-mailurile automate si „comenzi vazute” erau ale contului.
-- Cu doua magazine pe un cont, notificarile si facturile unuia apareau si in celalalt. Aici primesc magazinul.
--
-- ADITIVA: trei coloane noi (toate pot ramane goale), un tabel nou, o functie de completare si o forma noua a functiei
-- care da magazinului nou abonamentul lui. Nu scoate nicio coloana si nicio regula. Codul vechi nu atinge coloanele
-- noi si nu e atins de ele.
--
-- Un singur lucru se STRANGE: din browser, pe `notifications` se mai poate scrie doar `is_read` (pana acum, toate
-- coloanele). Codul vechi scrie din browser tot numai `is_read`, deci merge la fel inainte si dupa.
--
-- ⚠ SE APLICA INAINTE DE DEPLOY: codul nou scrie `business_id` in cele trei tabele, iar PostgREST respinge INTREGUL
-- INSERT cand o coloana lipseste. Cu codul urcat inaintea migratiei, nicio notificare nu s-ar mai scrie.
--
-- ⚠ Unicitatea de pe `email_automations` (`user_id`, `email_key`) RAMANE. Un e-mail automat despre un magazin isi
-- poarta magazinul in cheie (`<cheie>#<magazin>`), deci al doilea magazin al aceluiasi om nu se ciocneste cu primul,
-- iar randurile de pana acum (cheia simpla) tin loc pentru orice magazin al omului. Vezi `api/cron/email-automations`.
--
-- Dupa migratie, o data: `select * from privat.pune_magazinul_pe_datele_contului();` (se poate rula de mai multe ori,
-- inainte sau dupa urcarea codului: un rand fara magazin inseamna „al contului” si se vede, ca pana acum, peste tot).
--
-- ⚠ Pe baza DEMO au ramas doi indecsi unici de prisos pe `email_automations` (`email_automations_cont_key`,
-- `email_automations_magazin_key`), dintr-o forma mai veche a acestui fisier. Sunt cuprinsi de unicitatea existenta,
-- nu schimba nimic si pleaca odata cu baza demo (scoaterea lor cere confirmarea omului in conector).

-- ---------------------------------------------------------------------------
-- Notificarile din clopotel
-- ---------------------------------------------------------------------------

alter table public.notifications add column if not exists business_id uuid;

comment on column public.notifications.business_id is
  'Magazinul despre care e notificarea. Gol = a contului (mesajele platformei catre toata lumea): se vede in orice '
  'magazin al omului.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_business_id_fkey') then
    alter table public.notifications add constraint notifications_business_id_fkey
      foreign key (business_id) references public.businesses(id) on delete cascade;
  end if;
end $$;

create index if not exists notifications_magazin_idx
  on public.notifications (user_id, business_id, created_at desc);

-- ⚠ Din browser se poate schimba DOAR `is_read`. Pana acum rolul logat avea UPDATE pe TOATE coloanele, iar regula
-- „Users can update own notifications” il lasa sa-si rescrie propriile notificari (titlu, mesaj, tip, data). Cat timp
-- le vedea doar el, nu conta. Cu `business_id` pe rand, si-ar fi putut muta o notificare, cu titlul si mesajul scrise
-- de el, in magazinul ALTCUIVA; cand notificarile se vor vedea dupa magazin (rolurile, etapa E6), ar fi aparut in
-- clopotelul oamenilor acelui magazin. Regula de randuri ramane cum era; se strange doar ce coloane se pot scrie.
-- Codul (si cel vechi, si cel nou) scrie din browser numai `is_read`: `markNotificationsRead`.
revoke update on table public.notifications from anon;
revoke update on table public.notifications from authenticated;
grant update (is_read) on table public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- Facturile platformei (abonament, domenii)
-- ---------------------------------------------------------------------------

alter table public.invoices add column if not exists business_id uuid;

comment on column public.invoices.business_id is
  'Magazinul pentru care s-a platit. Gol = factura emisa inainte ca magazinul sa existe (plata din inscriere); o '
  'completeaza declansatorul care da magazinului nou abonamentul lui.';

do $$
begin
  -- `set null`, nu `cascade`: factura e un document al platformei si ramane a contului si dupa stergerea magazinului.
  if not exists (select 1 from pg_constraint where conname = 'invoices_business_id_fkey') then
    alter table public.invoices add constraint invoices_business_id_fkey
      foreign key (business_id) references public.businesses(id) on delete set null;
  end if;
end $$;

create index if not exists invoices_magazin_idx on public.invoices (business_id) where business_id is not null;

-- ---------------------------------------------------------------------------
-- E-mailurile automate (urma „s-a trimis deja”)
-- ---------------------------------------------------------------------------

alter table public.email_automations add column if not exists business_id uuid;

comment on column public.email_automations.business_id is
  'Magazinul despre care a fost e-mailul. Gol = e-mail al contului (pasii de inscriere, inainte sa existe un magazin).';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'email_automations_business_id_fkey') then
    alter table public.email_automations add constraint email_automations_business_id_fkey
      foreign key (business_id) references public.businesses(id) on delete cascade;
  end if;
end $$;

create index if not exists email_automations_magazin_idx
  on public.email_automations (business_id) where business_id is not null;

-- ---------------------------------------------------------------------------
-- Starea unui om intr-un magazin
-- ---------------------------------------------------------------------------

create table if not exists public.stare_membru (
  user_id uuid not null,
  business_id uuid not null,
  comenzi_vazute_la timestamp with time zone,
  folosit_la timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

comment on table public.stare_membru is
  'Ce tine de UN om intr-UN magazin: cand a vazut ultima oara comenzile noi (clopotelul) si cand a lucrat ultima oara '
  'in magazin. Pana la E4 „comenzi vazute” statea pe cont (`users_profile.orders_seen_at`), deci era acelasi pentru '
  'toate magazinele. Scrie DOAR serverul.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'stare_membru_pkey') then
    alter table public.stare_membru add constraint stare_membru_pkey primary key (user_id, business_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stare_membru_user_id_fkey') then
    alter table public.stare_membru add constraint stare_membru_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stare_membru_business_id_fkey') then
    alter table public.stare_membru add constraint stare_membru_business_id_fkey
      foreign key (business_id) references public.businesses(id) on delete cascade;
  end if;
end $$;

create index if not exists stare_membru_magazin_idx on public.stare_membru (business_id);

drop trigger if exists set_stare_membru_updated_at on public.stare_membru;
create trigger set_stare_membru_updated_at before update on public.stare_membru
  for each row execute function set_updated_at();

alter table public.stare_membru enable row level security;

revoke all on table public.stare_membru from public;
revoke all on table public.stare_membru from anon;
revoke all on table public.stare_membru from authenticated;
grant select on table public.stare_membru to authenticated;
grant all on table public.stare_membru to service_role;

-- Omul isi citeste randurile lui. Fara reguli de scriere: scrie serverul, dupa ce a verificat ca omul are voie in magazin.
drop policy if exists omul_isi_vede_starea on public.stare_membru;
create policy omul_isi_vede_starea on public.stare_membru
  as permissive for select to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Magazinul nou isi ia abonamentul SI facturile lui
-- ---------------------------------------------------------------------------

-- Forma din `2027-02-15-abonament-pe-magazin.sql`, plus facturile: prima factura a unui abonament platit inaintea
-- magazinului (inscrierea, „Adauga un magazin”) se emite cand magazinul inca nu exista, deci fara magazin. Cand
-- magazinul isi ia abonamentul, isi ia si facturile acelea: ale contului, de abonament, inca fara magazin. Altfel
-- prima factura a celui de-al doilea magazin ar aparea la toate magazinele omului.
create or replace function privat.revendica_abonamentul_in_asteptare()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_rand uuid;
begin
  select a.id into v_rand
    from public.abonamente_magazin a
   where a.cont_in_asteptare = new.user_id
     and a.business_id is null
   order by (a.plan <> 'free' and a.plan_expires_at is not null and a.plan_expires_at > now()) desc,
            a.plan_expires_at desc nulls last,
            a.created_at
   limit 1
     for update skip locked;

  if v_rand is not null then
    update public.abonamente_magazin
       set business_id = new.id,
           cont_in_asteptare = null
     where id = v_rand;

    update public.invoices
       set business_id = new.id
     where user_id = new.user_id
       and business_id is null
       and plan <> 'domain';
  end if;
  return null;
end;
$function$;

revoke execute on function privat.revendica_abonamentul_in_asteptare() from public;
revoke execute on function privat.revendica_abonamentul_in_asteptare() from anon;
revoke execute on function privat.revendica_abonamentul_in_asteptare() from authenticated;

-- ---------------------------------------------------------------------------
-- Completarea: datele de pana acum primesc magazinul
-- ---------------------------------------------------------------------------

-- Pentru un om cu UN SINGUR magazin, tot ce are e al acelui magazin: se completeaza. Pentru un om cu mai multe
-- magazine nu se poate sti al carui e fiecare rand: raman fara magazin, adica „ale contului”, vizibile in toate
-- magazinele lui, ca pana acum. (In productie, la 29.11.2026, niciun rand din cele trei tabele nu era al unui cont cu
-- mai multe magazine.)
--
--  - mesajele platformei (`broadcast`) raman fara magazin: sunt ale contului;
--  - e-mailurile automate trimise INAINTE sa existe magazinul (pasii de inscriere) raman ale contului;
--  - „comenzi vazute” se copiaza pe fiecare magazin al omului, ca la lansare clopotelul sa nu se aprinda la toata lumea.
--
-- ⚠ SE POATE RULA DE MAI MULTE ORI: completeaza doar ce e inca gol.
create or replace function privat.pune_magazinul_pe_datele_contului()
returns table (notificari integer, facturi integer, emailuri integer, stari integer)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_notificari integer;
  v_facturi integer;
  v_emailuri integer;
  v_stari integer;
begin
  with unul as (
    select b.user_id, (array_agg(b.id))[1] as business_id, min(b.created_at) as creat
      from public.businesses b group by b.user_id having count(*) = 1
  )
  update public.notifications n set business_id = u.business_id
    from unul u
   where n.user_id = u.user_id and n.business_id is null and n.type <> 'broadcast';
  get diagnostics v_notificari = row_count;

  with unul as (
    select b.user_id, (array_agg(b.id))[1] as business_id
      from public.businesses b group by b.user_id having count(*) = 1
  )
  update public.invoices i set business_id = u.business_id
    from unul u
   where i.user_id = u.user_id and i.business_id is null;
  get diagnostics v_facturi = row_count;

  with unul as (
    select b.user_id, (array_agg(b.id))[1] as business_id, min(b.created_at) as creat
      from public.businesses b group by b.user_id having count(*) = 1
  )
  update public.email_automations e set business_id = u.business_id
    from unul u
   where e.user_id = u.user_id and e.business_id is null and e.sent_at >= u.creat;
  get diagnostics v_emailuri = row_count;

  insert into public.stare_membru (user_id, business_id, comenzi_vazute_la)
  select b.user_id, b.id, p.orders_seen_at
    from public.businesses b
    join public.users_profile p on p.id = b.user_id
   where p.orders_seen_at is not null
  on conflict (user_id, business_id) do nothing;
  get diagnostics v_stari = row_count;

  return query select v_notificari, v_facturi, v_emailuri, v_stari;
end;
$function$;

revoke execute on function privat.pune_magazinul_pe_datele_contului() from public;
revoke execute on function privat.pune_magazinul_pe_datele_contului() from anon;
revoke execute on function privat.pune_magazinul_pe_datele_contului() from authenticated;
grant execute on function privat.pune_magazinul_pe_datele_contului() to service_role;

notify pgrst, 'reload schema';
