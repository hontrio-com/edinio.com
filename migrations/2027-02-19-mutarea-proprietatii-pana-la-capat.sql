-- Mutarea proprietatii unui magazin, pana la capat (indreptari dupa lansarea lucrarii „magazine si roluri”) - 01.12.2026.
--
-- In ziua lansarii s-a facut prima mutare de proprietate din productie: doua magazine ale unui comerciant au trecut pe
-- contul celui de-al treilea magazin al lui. Facand-o, au iesit doua lucruri pe care functiile din migratia
-- `2027-02-18-echipa-in-interfata.sql` le lasau in urma. Aici sunt indreptate amandoua. (A treia indreptare a zilei e in
-- cod: webhookul de plati ii scrie proprietarului de ACUM al magazinului, nu contului din metadatele abonamentului.)
--
--   1. CLIENTUL DE PLATA RAMAS PE CONTUL VECHI. Coloana veche `users_profile.stripe_customer_id` tine minte clientul
--      de plata al magazinului pe care contul il avea. Dupa mutare contul fostului proprietar ramanea cu el, desi
--      abonamentul acelui client il plateste de acum proprietarul nou. Stergerea contului opreste abonamentele tuturor
--      clientilor contului: fostul proprietar si-ar fi sters contul si ar fi anulat abonamentul unui magazin care nu
--      mai e al lui. (Mesajul de la stergerea contului chiar indeamna: „muta proprietatea, apoi sterge contul”.)
--
--   2. URMA E-MAILURILOR AUTOMATE. Unicitatea e pe (cont, cheie). Un rand al magazinului mutat cu aceeasi cheie simpla
--      ca un rand al noului proprietar (pentru alt magazin al lui) ramanea pe fostul proprietar. Cronul nu-l mai gasea
--      si i-ar fi trimis noului proprietar acelasi e-mail inca o data („primele 10 comenzi”, la un magazin cu 387).
--      Invers, urmele e-mailurilor despre OM (pasii de inscriere, „n-ai mai intrat de N zile”) plecau cu magazinul,
--      desi sunt ale celui care le-a primit: noul proprietar pierdea un e-mail pe care nu-l primise niciodata.
--
-- NU ADAUGA NIMIC: doar inlocuieste doua functii ale migratiei de mai sus, cu aceleasi nume, argumente si drepturi
-- (`create or replace` pastreaza drepturile: le cheama doar rolul de serviciu). Codul care ruleaza le cheama la fel si
-- citeste acelasi raspuns, deci se poate aplica inainte ori dupa urcarea codului. Se poate rula de mai multe ori.
--
-- Intoarcerea la versiunile de dinainte: se ruleaza din nou fisierul `2027-02-18-echipa-in-interfata.sql`.

-- ---------------------------------------------------------------------------
-- Coloanele de plan de pe CONT, aduse la zi
-- ---------------------------------------------------------------------------

-- Aceeasi regula ca in migratia de dinainte:
--   - contul are magazine: abonamentul celui mai vechi (daca acela n-are niciun rand, coloanele raman cum sunt);
--   - contul nu are magazine, dar are o plata care isi asteapta magazinul: plata aceea;
--   - contul nu are nimic: „fara abonament” (plan gratuit cu data trecuta).
-- NOU, in ultimul caz: daca pe coloana contului a ramas clientul de plata al unui abonament care e acum al altcuiva
-- (apare pe randul unui magazin ori al unei plati in asteptare, iar contul acesta nu mai are nici magazine, nici plati
-- in asteptare), clientul se scoate de pe cont. Un client care nu mai apare pe niciun rand ramane: e un abonament de
-- dinaintea randurilor pe magazin, iar stergerea contului trebuie sa-l poata opri.
create or replace function public.aduce_planul_contului_la_zi(p_cont uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_magazin uuid;
  a record;
begin
  if p_cont is null then return; end if;

  select b.id into v_magazin
    from public.businesses b
   where b.user_id = p_cont
   order by b.created_at asc, b.id asc
   limit 1;

  if v_magazin is not null then
    select m.plan, m.plan_interval, m.plan_expires_at, m.payment_failed_at, m.stripe_customer_id into a
      from public.abonamente_magazin m
     where m.business_id = v_magazin;
    if not found then return; end if;
  else
    select m.plan, m.plan_interval, m.plan_expires_at, m.payment_failed_at, m.stripe_customer_id into a
      from public.abonamente_magazin m
     where m.cont_in_asteptare = p_cont and m.business_id is null
     order by m.created_at desc
     limit 1;
    if not found then
      update public.users_profile u
         set plan = 'free', plan_interval = null, plan_expires_at = now(), payment_failed_at = null
       where u.id = p_cont
         and (u.plan is distinct from 'free' or u.plan_expires_at is null or u.plan_expires_at > now()
              or u.payment_failed_at is not null);
      update public.users_profile u
         set stripe_customer_id = null
       where u.id = p_cont
         and u.stripe_customer_id is not null
         and exists (select 1 from public.abonamente_magazin m where m.stripe_customer_id = u.stripe_customer_id);
      return;
    end if;
  end if;

  update public.users_profile u
     set plan = a.plan, plan_interval = a.plan_interval, plan_expires_at = a.plan_expires_at,
         payment_failed_at = a.payment_failed_at, stripe_customer_id = a.stripe_customer_id
   where u.id = p_cont;
end
$function$;

-- ---------------------------------------------------------------------------
-- Mutarea proprietatii
-- ---------------------------------------------------------------------------

-- Magazinul trece de la proprietarul lui la un membru ACTIV al echipei. Fostul proprietar ramane in echipa, ca
-- Administrator (noul proprietar il poate scoate). Abonamentul, clientul de plata si cardul salvat sunt ale
-- magazinului si raman ale lui.
--
-- Se muta odata cu magazinul randurile scrise „pe numele proprietarului” si citite dupa cont: notificarile
-- magazinului, facturile abonamentului lui, domeniile lui si urma e-mailurilor automate DESPRE EL. Tichetele de
-- suport raman ale omului care le-a scris.
--
-- Urma e-mailurilor automate, pe feluri (NOU fata de migratia de dinainte):
--   - e-mailurile despre OM (cheile `onboarding_*` si `inactive_*`, cele pe care cronul le trimite fara magazin) raman
--     ale omului care le-a primit, chiar daca randul lor poarta magazinul (l-au primit la completarea din etapa E4);
--   - e-mailurile despre MAGAZIN trec la noul proprietar. Unul a carui cheie simpla s-ar ciocni cu un rand al noului
--     proprietar trece cu cheia pe magazin (`cheie#magazin`), forma in care codul scrie urmele de la etapa E4 incoace
--     si pe care o citeste la fel (`src/lib/emailuri-automate/urma.ts`).
-- Lista prefixelor e tinuta la zi de proba `src/lib/emailuri-automate/urma-la-mutarea-proprietatii.test.ts`.
--
-- Raspunsul are mereu `stare`: mutata, nu_e_proprietar, acelasi_om, nu_e_membru_activ, fara_rol_de_administrator.
create or replace function public.muta_proprietatea_magazinului(p_magazin uuid, p_de_la uuid, p_catre uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_proprietar uuid;
  v_administrator uuid;
  v_nume_vechi text;
  v_nume_nou text;
begin
  if p_magazin is null or p_de_la is null or p_catre is null then
    return jsonb_build_object('stare', 'nu_e_proprietar');
  end if;
  if p_de_la = p_catre then return jsonb_build_object('stare', 'acelasi_om'); end if;

  select b.user_id into v_proprietar from public.businesses b where b.id = p_magazin for update;
  if not found or v_proprietar <> p_de_la then return jsonb_build_object('stare', 'nu_e_proprietar'); end if;

  if not exists (
    select 1 from public.membri_magazin m
     where m.business_id = p_magazin and m.user_id = p_catre and m.stare = 'activ'
  ) then
    return jsonb_build_object('stare', 'nu_e_membru_activ');
  end if;

  select r.id into v_administrator from public.roluri_magazin r where r.business_id is null and r.cheie = 'administrator';
  if not found then return jsonb_build_object('stare', 'fara_rol_de_administrator'); end if;

  -- Cei doi isi schimba locurile. Intai magazinul isi schimba proprietarul; apoi randul de membru al NOULUI
  -- proprietar devine randul FOSTULUI proprietar, cu rolul de Administrator. Ordinea conteaza: declansatorul echipei
  -- refuza un rand de membru al proprietarului, deci randul nu poate purta numele fostului proprietar cat timp
  -- magazinul e inca al lui.
  update public.businesses b set user_id = p_catre where b.id = p_magazin;
  update public.membri_magazin m
     set user_id = p_de_la, rol_id = v_administrator, stare = 'activ', invitat_de = p_catre, created_at = now()
   where m.business_id = p_magazin and m.user_id = p_catre;

  update public.notifications n set user_id = p_catre where n.business_id = p_magazin and n.user_id = p_de_la;
  update public.invoices f set user_id = p_catre where f.business_id = p_magazin and f.user_id = p_de_la;
  update public.domains d set user_id = p_catre where d.business_id = p_magazin and d.user_id = p_de_la;
  update public.domain_orders o set user_id = p_catre where o.business_id = p_magazin and o.user_id = p_de_la;

  -- Urmele e-mailurilor despre OM raman ale lui si nu mai atarna de un magazin care nu mai e al lui.
  update public.email_automations e set business_id = null
   where e.business_id = p_magazin and e.user_id = p_de_la
     and (starts_with(e.email_key, 'onboarding_') or starts_with(e.email_key, 'inactive_'));
  -- Urma e-mailurilor despre magazin: intai randurile care nu se ciocnesc cu nimic...
  update public.email_automations e set user_id = p_catre
   where e.business_id = p_magazin and e.user_id = p_de_la
     and not starts_with(e.email_key, 'onboarding_') and not starts_with(e.email_key, 'inactive_')
     and not exists (
       select 1 from public.email_automations x where x.user_id = p_catre and x.email_key = e.email_key
     );
  -- ...apoi cele ramase din pricina unicitatii, cu cheia pe magazin.
  update public.email_automations e
     set user_id = p_catre, email_key = e.email_key || '#' || p_magazin::text
   where e.business_id = p_magazin and e.user_id = p_de_la
     and not starts_with(e.email_key, 'onboarding_') and not starts_with(e.email_key, 'inactive_')
     and position('#' in e.email_key) = 0
     and not exists (
       select 1 from public.email_automations x
        where x.user_id = p_catre and x.email_key = e.email_key || '#' || p_magazin::text
     );

  update public.users_profile u set onboarding_completed = true where u.id = p_catre and not u.onboarding_completed;

  perform public.aduce_planul_contului_la_zi(p_de_la);
  perform public.aduce_planul_contului_la_zi(p_catre);

  select coalesce(u.full_name, '') into v_nume_vechi from public.users_profile u where u.id = p_de_la;
  select coalesce(u.full_name, '') into v_nume_nou from public.users_profile u where u.id = p_catre;
  insert into public.jurnal_magazin (business_id, user_id, nume_om, actiune, tinta_tip, tinta_id, detalii)
  values (p_magazin, p_de_la, coalesce(v_nume_vechi, ''), 'magazin.proprietate_mutata', 'membru', p_catre::text,
          jsonb_build_object('rol', 'proprietar', 'catre', coalesce(v_nume_nou, '')));

  return jsonb_build_object('stare', 'mutata');
end
$function$;

notify pgrst, 'reload schema';
