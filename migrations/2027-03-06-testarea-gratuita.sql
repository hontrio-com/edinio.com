-- ═══════════════════════════════════════════════════════════════════════════
-- Testarea gratuita de 15 zile, readusa (08.12.2026)
--
-- Scoasa pe 12.10.2026 (commitul 1125a748), readusa la cererea proprietarului. Atunci se acorda pe CONT (plan `free`
-- + `plan_expires_at` pe `users_profile`). Din 01.12.2026 abonamentul e al MAGAZINULUI (`abonamente_magazin`), iar un
-- magazin fara abonament e inchis. Testarea se scrie deci ca un abonament care ASTEAPTA magazinul
-- (`cont_in_asteptare`), la fel ca o plata facuta inaintea lui: declansatorul `businesses_revendica_abonamentul` il
-- muta pe magazin chiar in tranzactia care il creeaza. Forma ramane cea veche (`free` + data de sfarsit), deci
-- bannerul, e-mailurile de testare si oprirea la termen o recunosc fara nicio schimbare.
-- Fisa: `docs/testare-gratuita/TESTAREA-GRATUITA.md`.
--
-- Trei lucruri:
--   1. `users_profile.testarea_folosita_la`: de cand contul nu mai poate porni o testare (a pornit una, ori avea deja
--      un magazin, un plan sau o plata cand s-a aplicat migratia). Ramane si dupa stergerea magazinului: altfel „sterg
--      si fac altul” ar da testari la nesfarsit. Browserul nu o vede si nu o scrie: tabelul da drepturi
--      `authenticated` numai pe coloanele numite, iar coloana noua nu primeste niciunul.
--   2. `abonamente_magazin.sursa` primeste `testare`.
--   3. `public.porneste_testarea(p_cont, p_zile)`: intr-o singura tranzactie verifica dreptul, pune semnul, scrie
--      randul in asteptare si oglinda pe cont. Numai `service_role` o poate chema (`createBusiness`, pe server).
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste (DUPA migratiile procesatorilor, 2027-03-01 ... 03-05); semnul s-a pus pe 167 de conturi din 213;
-- schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY. Codul vechi nu citeste nimic din ea: coloana noua n-o cere nicio interogare veche,
-- iar valoarea noua a lui `sursa` o scrie numai functia noua.
--
-- Aditiva: o coloana, o constrangere largita, o functie. Completarea semnului atinge conturile vechi o singura data.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. Semnul „a folosit testarea”
-- ---------------------------------------------------------------------------
alter table public.users_profile add column if not exists testarea_folosita_la timestamp with time zone;

comment on column public.users_profile.testarea_folosita_la is
  'De cand contul nu mai poate porni testarea gratuita: a pornit-o (porneste_testarea), ori avea deja un magazin, un plan sau o plata la aplicarea migratiei 2027-03-06. Scrisa numai de server; ramane si dupa stergerea magazinului.';

/*
 * Conturile care au avut deja o testare, un plan, o plata ori un magazin nu mai primesc una (hotararea proprietarului,
 * 08.12.2026: „Cine a avut deja o testare sau un magazin nu o mai primeste”). `plan_expires_at` plin = testare veche
 * (dinainte de 12.10.2026), plan pus ori platit, ori un magazin sters sau dat altuia (`aduce_planul_contului_la_zi`
 * lasa atunci pe cont `free` cu data de azi). `plan` NULL se socoteste `free`, ca in cod.
 *
 * ⚠ `stripe_customer_id` NU e semn de plata: clientul Stripe se face la deschiderea platii, nu la incasare. Cine a
 * ales un plan si a inchis pagina de plata n-a avut nici testare, nici magazin, deci o primeste.
 */
update public.users_profile p
   set testarea_folosita_la = now()
 where p.testarea_folosita_la is null
   and (p.plan_expires_at is not null
        or coalesce(p.plan, 'free') <> 'free'
        or exists (select 1 from public.businesses b where b.user_id = p.id)
        or exists (select 1 from public.abonamente_magazin a where a.cont_in_asteptare = p.id));

-- ---------------------------------------------------------------------------
-- 2. Sursa `testare`
-- ---------------------------------------------------------------------------
alter table public.abonamente_magazin drop constraint abonamente_magazin_sursa_check;
alter table public.abonamente_magazin add constraint abonamente_magazin_sursa_check
  check (sursa = any (array['copiat'::text, 'stripe'::text, 'admin'::text, 'testare'::text]));

-- ---------------------------------------------------------------------------
-- 3. Pornirea testarii
-- ---------------------------------------------------------------------------
/*
 * Intoarce data de sfarsit a testarii care ASTEAPTA acum magazinul contului, sau NULL daca testarea nu i se cuvine.
 *
 *  - Un cont cu magazin nu porneste nimic: testarea e a PRIMULUI magazin, iar „Adaugă un magazin” se plateste.
 *  - O testare care asteapta deja (pornita de o cerere de mai devreme, a carei creare de magazin a cazut, de exemplu pe
 *    o adresa luata): aceeasi, nu inca una.
 *  - Dreptul: niciun alt abonament in asteptare, semnul gol, iar pe cont nimic platit ori pus de mana.
 *  - Semnul se pune CONDITIONAT, in aceeasi instructiune cu oglinda pe cont: doua cereri sosite deodata se ordoneaza pe
 *    randul contului, iar a doua nu mai gaseste semnul gol. Ea citeste apoi testarea scrisa de prima (instructiune noua,
 *    deci vede ce s-a comis) si o intoarce pe aceeasi.
 *  - Oglinda pe cont (`plan`, `plan_expires_at`, `plan_interval`): aceleasi valori ca randul, ca la orice abonament al
 *    unui cont fara magazin (`oglindestePeCont`); de pe ea citeste codul in starea „de pe cont” (iesirea de urgenta).
 */
create or replace function public.porneste_testarea(p_cont uuid, p_zile integer)
 returns timestamp with time zone
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_pana timestamptz;
begin
  if p_cont is null then
    raise exception 'porneste_testarea: contul lipseste' using errcode = '22004';
  end if;
  if p_zile is null or p_zile < 1 or p_zile > 30 then
    raise exception 'porneste_testarea: % zile, in afara marginilor (1-30)', p_zile using errcode = '22023';
  end if;

  if exists (select 1 from public.businesses b where b.user_id = p_cont) then
    return null;
  end if;

  select a.plan_expires_at into v_pana
    from public.abonamente_magazin a
   where a.cont_in_asteptare = p_cont
     and a.business_id is null
     and a.sursa = 'testare'
     and a.plan_expires_at > now()
   order by a.plan_expires_at desc
   limit 1;
  if v_pana is not null then
    return v_pana;
  end if;

  if exists (select 1 from public.abonamente_magazin a where a.cont_in_asteptare = p_cont) then
    return null;
  end if;

  v_pana := now() + make_interval(days => p_zile);

  update public.users_profile
     set testarea_folosita_la = now(),
         plan = 'free',
         plan_expires_at = v_pana,
         plan_interval = null
   where id = p_cont
     and testarea_folosita_la is null
     and coalesce(plan, 'free') = 'free'
     and plan_expires_at is null;

  if not found then
    select a.plan_expires_at into v_pana
      from public.abonamente_magazin a
     where a.cont_in_asteptare = p_cont
       and a.business_id is null
       and a.sursa = 'testare'
       and a.plan_expires_at > now()
     order by a.plan_expires_at desc
     limit 1;
    return v_pana;
  end if;

  insert into public.abonamente_magazin (cont_in_asteptare, plan, plan_interval, plan_expires_at, sursa)
  values (p_cont, 'free', null, v_pana, 'testare');

  return v_pana;
end;
$function$;

revoke all on function public.porneste_testarea(uuid, integer) from public;
revoke all on function public.porneste_testarea(uuid, integer) from anon;
revoke all on function public.porneste_testarea(uuid, integer) from authenticated;
grant execute on function public.porneste_testarea(uuid, integer) to service_role;

commit;
