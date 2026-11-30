-- Abonamentul pe MAGAZIN (etapa E3 din docs/magazine-si-roluri/PLAN.md) - 30.11.2026.
--
-- ⚠ IN ASTEPTARE: aplicata DOAR pe baza DEMO (`krycmubsiojipwslxrka`). In productie intra la lansarea lucrarii,
-- impreuna cu codul (vezi docs/magazine-si-roluri/REGISTRU.md, tabelul A). Pana atunci sta aici, nu in `migrations/`
-- (acolo intra numai ce e aplicat in productie).
--
-- ADITIVA: un tabel nou, un declansator pe `businesses` (dupa INSERT) si patru functii. Nu schimba nicio coloana si
-- nicio regula existenta. Codul vechi nu o atinge si nu e atins de ea: coloanele de abonament de pe `users_profile`
-- raman, iar codul nou le scrie in continuare (scriere dubla) pana la pasul de strangere.
--
-- Ordinea la lansare: (1) migratia asta, (2) codul, (3) `select * from privat.copiaza_abonamentele_de_pe_cont();`,
-- (4) `select * from privat.compara_abonamentele();` trebuie sa intoarca ZERO randuri, (5) citirile trec pe tabel
-- (se scoate `ABONAMENT_DE_PE_CONT` din mediul Vercel). Copierea se poate rula de mai multe ori: nu calca ce a scris
-- deja codul nou.
--
-- ⚠ Pe baza DEMO conectorul cere confirmarea omului pentru orice `drop` (si pentru `drop ... if exists`), iar
-- confirmarea expira in 10 minute. Acolo s-a aplicat fara randurile `drop`, care la prima aplicare nu au ce sterge.
-- In demo a ramas si un index mai vechi, `abonamente_magazin_asteptare_abonament_key` (unicitate doar intre randurile
-- care asteapta): e cuprins de cel de mai jos si pleaca odata cu baza demo.

-- ---------------------------------------------------------------------------
-- Tabelul
-- ---------------------------------------------------------------------------

create table if not exists public.abonamente_magazin (
  id uuid not null default gen_random_uuid(),
  business_id uuid,
  cont_in_asteptare uuid,
  plan text not null default 'free',
  plan_interval text,
  plan_expires_at timestamp with time zone,
  payment_failed_at timestamp with time zone,
  stripe_customer_id text,
  stripe_subscription_id text,
  sursa text not null default 'copiat',
  nascut_in_asteptare boolean not null default false,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

comment on table public.abonamente_magazin is
  'Abonamentul Edinio, pe MAGAZIN. Un rand e fie al unui magazin (`business_id`), fie platit si IN ASTEPTAREA '
  'magazinului (`cont_in_asteptare`: plata din inscriere si din „Adauga un magazin” se face inainte ca magazinul sa '
  'existe). La crearea magazinului, declansatorul `businesses_revendica_abonamentul` muta randul in asteptare pe el. '
  'Scrie DOAR serverul (webhookul Stripe, rutele de admin). Vezi src/lib/abonament/.';
comment on column public.abonamente_magazin.cont_in_asteptare is
  'Contul care a platit, cat timp magazinul nu exista inca. Exact unul dintre `business_id` si `cont_in_asteptare` e completat.';
comment on column public.abonamente_magazin.stripe_subscription_id is
  'Abonamentul Stripe care tine randul la zi. Gol la randurile copiate de pe cont: se completeaza la prima plata reusita.';
comment on column public.abonamente_magazin.nascut_in_asteptare is
  'Randul a fost creat IN ASTEPTAREA unui magazin (plata facuta inainte ca magazinul sa existe). Ramane `true` si dupa '
  'ce magazinul l-a luat: pe el sta unicitatea „o plata = un magazin”. Il pune declansatorul, nu codul.';
comment on column public.abonamente_magazin.sursa is
  '`copiat` = adus de pe `users_profile` de `privat.copiaza_abonamentele_de_pe_cont` si nescris inca de codul nou '
  '(doar pe acestea le reimprospateaza o noua copiere); `stripe` = scris de webhook; `admin` = asezat din panoul de admin.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_pkey') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_pkey primary key (id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_business_id_key') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_business_id_key unique (business_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_business_id_fkey') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_business_id_fkey
      foreign key (business_id) references public.businesses(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_cont_in_asteptare_fkey') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_cont_in_asteptare_fkey
      foreign key (cont_in_asteptare) references auth.users(id) on delete cascade;
  end if;
  -- Un rand e al unui magazin SAU in asteptare, niciodata amandoua si niciodata niciuna.
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_al_cui_check') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_al_cui_check
      check ((business_id is null) <> (cont_in_asteptare is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_plan_check') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_plan_check
      check (plan = any (array['free'::text, 'basic'::text, 'premium'::text, 'ultra'::text]));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_plan_interval_check') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_plan_interval_check
      check (plan_interval is null or plan_interval = any (array['monthly'::text, 'annual'::text]));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'abonamente_magazin_sursa_check') then
    alter table public.abonamente_magazin add constraint abonamente_magazin_sursa_check
      check (sursa = any (array['copiat'::text, 'stripe'::text, 'admin'::text]));
  end if;
end $$;

create index if not exists abonamente_magazin_cont_in_asteptare_idx
  on public.abonamente_magazin (cont_in_asteptare) where cont_in_asteptare is not null;
create index if not exists abonamente_magazin_client_stripe_idx
  on public.abonamente_magazin (stripe_customer_id) where stripe_customer_id is not null;
create index if not exists abonamente_magazin_abonament_stripe_idx
  on public.abonamente_magazin (stripe_subscription_id) where stripe_subscription_id is not null;

-- ⚠ O PLATA FACUTA INAINTEA MAGAZINULUI = UN SINGUR RAND, PENTRU TOTDEAUNA (deci un singur magazin).
--
-- La prima plata Stripe trimite doua evenimente aproape deodata (`checkout.session.completed` si
-- `invoice.payment_succeeded`), iar `createBusiness` poate scrie si el randul, din sesiunea verificata. Fara unicitate
-- ar putea ramane doua randuri pentru aceeasi plata, adica doua magazine pe un singur abonament.
--
-- Unicitatea NU e „intre randurile care asteapta acum”: asa, dupa ce un magazin si-a luat randul, o a doua cerere
-- (trimisa deodata cu prima, cu aceeasi sesiune platita) ar fi putut scrie inca un rand in asteptare si ar fi creat al
-- doilea magazin pe aceeasi plata. De aceea randul tine minte ca S-A NASCUT in asteptare (`nascut_in_asteptare`), iar
-- unicitatea e intre TOATE randurile nascute asa. Al doilea INSERT cade pe 23505 si codul se uita ce e cu primul.
--
-- Randurile copiate de pe cont pentru un om cu mai multe magazine pe acelasi abonament NU sunt nascute in asteptare,
-- deci pot purta acelasi abonament Stripe.
create or replace function privat.abonament_nascut_in_asteptare()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
begin
  if tg_op = 'INSERT' then
    new.nascut_in_asteptare := (new.cont_in_asteptare is not null);
  else
    new.nascut_in_asteptare := old.nascut_in_asteptare;
  end if;
  return new;
end;
$function$;

revoke execute on function privat.abonament_nascut_in_asteptare() from public;
revoke execute on function privat.abonament_nascut_in_asteptare() from anon;
revoke execute on function privat.abonament_nascut_in_asteptare() from authenticated;

drop trigger if exists abonamente_magazin_nascut_in_asteptare on public.abonamente_magazin;
create trigger abonamente_magazin_nascut_in_asteptare before insert or update on public.abonamente_magazin
  for each row execute function privat.abonament_nascut_in_asteptare();

create unique index if not exists abonamente_magazin_o_plata_un_magazin_key
  on public.abonamente_magazin (stripe_subscription_id)
  where nascut_in_asteptare and stripe_subscription_id is not null;

drop trigger if exists set_abonamente_magazin_updated_at on public.abonamente_magazin;
create trigger set_abonamente_magazin_updated_at before update on public.abonamente_magazin
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Accesul: proprietarul CITESTE, nimeni din browser nu scrie
-- ---------------------------------------------------------------------------

alter table public.abonamente_magazin enable row level security;

-- ⚠ Pe Supabase un tabel nou din `public` primeste din oficiu TOATE drepturile pentru `anon` si `authenticated`
-- (`pg_default_acl`). Se iau pe nume, apoi se da inapoi doar citirea.
revoke all on table public.abonamente_magazin from public;
revoke all on table public.abonamente_magazin from anon;
revoke all on table public.abonamente_magazin from authenticated;
grant select on table public.abonamente_magazin to authenticated;
grant all on table public.abonamente_magazin to service_role;

-- Fara nicio regula de INSERT / UPDATE / DELETE: cu RLS pornit, lipsa regulii inseamna refuz. Planul nu se poate
-- scrie din browser (aceeasi paza pe care o da `blocheaza_escaladare_users_profile` pe coloanele de pe cont).
drop policy if exists proprietarul_isi_vede_abonamentul on public.abonamente_magazin;
create policy proprietarul_isi_vede_abonamentul on public.abonamente_magazin
  as permissive for select to authenticated
  using (
    cont_in_asteptare = auth.uid()
    or business_id in (select b.id from public.businesses b where b.user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- Revendicarea: magazinul nou ia abonamentul platit care il astepta
-- ---------------------------------------------------------------------------

-- ⚠ IN ACEEASI TRANZACTIE cu INSERT-ul magazinului. Facuta din cod, dupa INSERT, o revendicare cazuta ar fi lasat
-- un magazin proaspat platit fara abonament. Asa, ori exista amandoua, ori niciuna.
--
-- Ia randul CEL MAI BUN al contului: intai unul platit si neexpirat, apoi cel care expira cel mai tarziu.
-- `for update skip locked`: doua magazine create deodata nu pot lua acelasi rand; al doilea ramane fara abonament.
--
-- `security definer`: INSERT-ul il face omul (`authenticated`), care nu are voie sa scrie in `abonamente_magazin`.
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
  end if;
  return null;
end;
$function$;

revoke execute on function privat.revendica_abonamentul_in_asteptare() from public;
revoke execute on function privat.revendica_abonamentul_in_asteptare() from anon;
revoke execute on function privat.revendica_abonamentul_in_asteptare() from authenticated;

drop trigger if exists businesses_revendica_abonamentul on public.businesses;
create trigger businesses_revendica_abonamentul after insert on public.businesses
  for each row execute function privat.revendica_abonamentul_in_asteptare();

-- ---------------------------------------------------------------------------
-- Copierea de pe cont (trecerea)
-- ---------------------------------------------------------------------------

-- Fiecare magazin primeste abonamentul CONTULUI lui, asa cum il vede azi codul: un cont cu mai multe magazine le
-- acopera pe toate cu acelasi plan (asa merge si acum). Conturile FARA magazin care au ceva de pastrat (plan platit
-- sau client Stripe) primesc un rand in asteptare.
--
-- ⚠ SE POATE RULA DE MAI MULTE ORI. A doua oara reimprospateaza numai randurile `copiat` care au ramas in urma
-- contului (o plata sosita intre copiere si urcarea codului). Randurile scrise de codul nou (`stripe`, `admin`)
-- nu se ating: ele sunt deja mai noi decat contul.
create or replace function privat.copiaza_abonamentele_de_pe_cont()
returns table (magazine_noi integer, magazine_reimprospatate integer, asteptari_noi integer, asteptari_reimprospatate integer)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_noi integer;
  v_reimp integer;
  v_ast integer;
  v_ast_reimp integer;
begin
  insert into public.abonamente_magazin
    (business_id, plan, plan_interval, plan_expires_at, payment_failed_at, stripe_customer_id, sursa)
  select b.id, p.plan, p.plan_interval, p.plan_expires_at, p.payment_failed_at, p.stripe_customer_id, 'copiat'
    from public.businesses b
    join public.users_profile p on p.id = b.user_id
   where not exists (select 1 from public.abonamente_magazin a where a.business_id = b.id);
  get diagnostics v_noi = row_count;

  update public.abonamente_magazin a
     set plan = p.plan,
         plan_interval = p.plan_interval,
         plan_expires_at = p.plan_expires_at,
         payment_failed_at = p.payment_failed_at,
         stripe_customer_id = p.stripe_customer_id
    from public.businesses b
    join public.users_profile p on p.id = b.user_id
   where a.business_id = b.id
     and a.sursa = 'copiat'
     and (a.plan, a.plan_interval, a.plan_expires_at, a.payment_failed_at, a.stripe_customer_id)
         is distinct from
         (p.plan, p.plan_interval, p.plan_expires_at, p.payment_failed_at, p.stripe_customer_id);
  get diagnostics v_reimp = row_count;
  -- Randurile abia inserate sunt deja la zi, deci nu intra in numaratoarea de mai sus.

  insert into public.abonamente_magazin
    (cont_in_asteptare, plan, plan_interval, plan_expires_at, payment_failed_at, stripe_customer_id, sursa)
  select p.id, p.plan, p.plan_interval, p.plan_expires_at, p.payment_failed_at, p.stripe_customer_id, 'copiat'
    from public.users_profile p
   where (p.plan <> 'free' or p.stripe_customer_id is not null)
     and not exists (select 1 from public.businesses b where b.user_id = p.id)
     and not exists (select 1 from public.abonamente_magazin a where a.cont_in_asteptare = p.id);
  get diagnostics v_ast = row_count;

  update public.abonamente_magazin a
     set plan = p.plan,
         plan_interval = p.plan_interval,
         plan_expires_at = p.plan_expires_at,
         payment_failed_at = p.payment_failed_at,
         stripe_customer_id = p.stripe_customer_id
    from public.users_profile p
   where a.cont_in_asteptare = p.id
     and a.sursa = 'copiat'
     and (a.plan, a.plan_interval, a.plan_expires_at, a.payment_failed_at, a.stripe_customer_id)
         is distinct from
         (p.plan, p.plan_interval, p.plan_expires_at, p.payment_failed_at, p.stripe_customer_id);
  get diagnostics v_ast_reimp = row_count;

  return query select v_noi, v_reimp, v_ast, v_ast_reimp;
end;
$function$;

revoke execute on function privat.copiaza_abonamentele_de_pe_cont() from public;
revoke execute on function privat.copiaza_abonamentele_de_pe_cont() from anon;
revoke execute on function privat.copiaza_abonamentele_de_pe_cont() from authenticated;
grant execute on function privat.copiaza_abonamentele_de_pe_cont() to service_role;

-- ---------------------------------------------------------------------------
-- Comparatia: ce vede magazinul fata de ce vede contul lui
-- ---------------------------------------------------------------------------

-- Dupa copiere trebuie sa intoarca ZERO randuri: fiecare magazin vede exact planul pe care il vedea ieri pe cont.
-- Dupa lansare o diferenta nu mai e neaparat o greseala (un cont cu doua magazine platite separat), deci functia
-- spune si de unde vine randul (`sursa`).
create or replace function privat.compara_abonamentele()
returns table (magazin uuid, cont uuid, camp text, pe_cont text, pe_magazin text, sursa text)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
  with perechi as (
    select b.id as magazin, b.user_id as cont, a.sursa,
           p.plan as c_plan, a.plan as m_plan,
           p.plan_interval as c_interval, a.plan_interval as m_interval,
           p.plan_expires_at as c_expira, a.plan_expires_at as m_expira,
           p.payment_failed_at as c_neplata, a.payment_failed_at as m_neplata,
           p.stripe_customer_id as c_client, a.stripe_customer_id as m_client,
           (a.id is not null) as are_rand
      from public.businesses b
      join public.users_profile p on p.id = b.user_id
      left join public.abonamente_magazin a on a.business_id = b.id
  )
  select x.magazin, x.cont, 'rand'::text, 'are plan pe cont'::text, 'fara rand'::text, null::text from perechi x where not x.are_rand
  union all
  select x.magazin, x.cont, 'plan', x.c_plan, x.m_plan, x.sursa from perechi x where x.are_rand and x.c_plan is distinct from x.m_plan
  union all
  select x.magazin, x.cont, 'plan_interval', x.c_interval, x.m_interval, x.sursa from perechi x where x.are_rand and x.c_interval is distinct from x.m_interval
  union all
  select x.magazin, x.cont, 'plan_expires_at', x.c_expira::text, x.m_expira::text, x.sursa from perechi x where x.are_rand and x.c_expira is distinct from x.m_expira
  union all
  select x.magazin, x.cont, 'payment_failed_at', x.c_neplata::text, x.m_neplata::text, x.sursa from perechi x where x.are_rand and x.c_neplata is distinct from x.m_neplata
  union all
  select x.magazin, x.cont, 'stripe_customer_id', (x.c_client is not null)::text, (x.m_client is not null)::text, x.sursa from perechi x where x.are_rand and x.c_client is distinct from x.m_client;
$function$;

revoke execute on function privat.compara_abonamentele() from public;
revoke execute on function privat.compara_abonamentele() from anon;
revoke execute on function privat.compara_abonamentele() from authenticated;
grant execute on function privat.compara_abonamentele() to service_role;

notify pgrst, 'reload schema';
