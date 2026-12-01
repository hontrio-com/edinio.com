-- Echipa in interfata (etapa E8 din docs/magazine-si-roluri/PLAN.md) - 30.11.2026.
--
-- APLICATA in productie pe 01.12.2026, la lansarea lucrarii (docs/magazine-si-roluri/REGISTRU.md, „Lansarea”). Pana
-- atunci a stat in `docs/magazine-si-roluri/migratii/`.
--
-- Doua fapte care ating mai multe tabele si trebuie sa fie „totul sau nimic”: acceptarea unei invitatii in echipa si
-- mutarea proprietatii unui magazin. Codul le cheama cu cheia de serviciu, DUPA ce a verificat omul (sesiunea,
-- parola, jetonul din e-mail). Din browser nu se pot chema: dreptul de executie il are doar rolul de serviciu.
--
-- ADITIVA: doar functii noi. Nu schimba niciun tabel, nicio regula de acces si nicio functie existenta, deci codul
-- vechi nu e atins de ea. Se aplica DUPA A3 (`2027-02-17-roluri-in-baza.sql`): foloseste tabelele echipei.
-- Se poate rula de mai multe ori.
--
-- Scoaterea unui magazin cu totul NU e aici: o face codul (`src/lib/magazin/stergere.ts`), printr-o singura cerere
-- catre baza, care ia in cascada tot ce tine de magazin.

-- ---------------------------------------------------------------------------
-- Coloanele de plan de pe CONT, aduse la zi
-- ---------------------------------------------------------------------------

-- Cat dureaza trecerea (etapa E3), coloanele de plan de pe `users_profile` raman scrise, cu intelesul „abonamentul
-- celui mai VECHI magazin al contului”. Cand un magazin isi schimba proprietarul sau dispare, „cel mai vechi magazin”
-- al unui cont poate fi altul: functia de aici rescrie coloanele dupa aceeasi regula ca `oglindestePeCont` din cod.
--   - contul are magazine: abonamentul celui mai vechi (daca acela n-are niciun rand, coloanele raman cum sunt);
--   - contul nu are magazine, dar are o plata care isi asteapta magazinul: plata aceea;
--   - contul nu are nimic: „fara abonament” (plan gratuit cu data trecuta), ca sa nu ramana pe cont un plan platit
--     al unui magazin care nu mai e al lui.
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
      return;
    end if;
  end if;

  update public.users_profile u
     set plan = a.plan, plan_interval = a.plan_interval, plan_expires_at = a.plan_expires_at,
         payment_failed_at = a.payment_failed_at, stripe_customer_id = a.stripe_customer_id
   where u.id = p_cont;
end
$function$;

revoke all on function public.aduce_planul_contului_la_zi(uuid) from public;
revoke all on function public.aduce_planul_contului_la_zi(uuid) from anon, authenticated;
grant execute on function public.aduce_planul_contului_la_zi(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Acceptarea unei invitatii
-- ---------------------------------------------------------------------------

-- Intr-o singura tranzactie, cu randul invitatiei tinut blocat: verifica invitatia, face omul membru, o marcheaza
-- folosita si scrie in jurnal. Doua cereri cu acelasi jeton nu pot face doi membri: a doua asteapta dupa prima si o
-- gaseste folosita.
--
-- `p_amprenta` e sha256 al jetonului din e-mail (jetonul nu ajunge in baza). `p_email` e adresa CONTULUI care
-- accepta, citita de server din sesiune: invitatia e legata de adresa la care a fost trimisa.
--
-- Raspunsul are mereu `stare`:
--   acceptata    omul e acum membru (sau era deja, din ACEASTA invitatie: a doua apasare nu e o eroare)
--   deja_membru  omul era deja in echipa; invitatia s-a consumat, rolul lui nu s-a schimbat
--   negasita, revocata, folosita (de alt cont), expirata, alta_adresa, proprietar
create or replace function public.accepta_invitatia_in_echipa(p_amprenta text, p_cont uuid, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  i public.invitatii_magazin%rowtype;
  v_proprietar uuid;
  v_rol text;
  v_nume text;
begin
  if p_amprenta is null or p_cont is null then
    return jsonb_build_object('stare', 'negasita');
  end if;

  select * into i from public.invitatii_magazin where amprenta_jeton = p_amprenta for update;
  if not found then return jsonb_build_object('stare', 'negasita'); end if;
  if i.revocata_la is not null then return jsonb_build_object('stare', 'revocata'); end if;
  if i.acceptata_la is not null then
    if i.acceptata_de = p_cont then
      return jsonb_build_object('stare', 'acceptata', 'magazin', i.business_id);
    end if;
    return jsonb_build_object('stare', 'folosita');
  end if;
  if i.expira_la <= now() then return jsonb_build_object('stare', 'expirata'); end if;
  if lower(btrim(coalesce(p_email, ''))) <> i.email then
    return jsonb_build_object('stare', 'alta_adresa');
  end if;

  select b.user_id into v_proprietar from public.businesses b where b.id = i.business_id;
  if not found then return jsonb_build_object('stare', 'negasita'); end if;
  if v_proprietar = p_cont then return jsonb_build_object('stare', 'proprietar', 'magazin', i.business_id); end if;

  if exists (select 1 from public.membri_magazin m where m.business_id = i.business_id and m.user_id = p_cont) then
    update public.invitatii_magazin set acceptata_la = now(), acceptata_de = p_cont where id = i.id;
    return jsonb_build_object('stare', 'deja_membru', 'magazin', i.business_id);
  end if;

  insert into public.membri_magazin (business_id, user_id, rol_id, stare, invitat_de)
  values (i.business_id, p_cont, i.rol_id, 'activ', i.invitat_de);

  update public.invitatii_magazin set acceptata_la = now(), acceptata_de = p_cont where id = i.id;

  -- Un om primit intr-o echipa nu trece prin pasii de deschidere a unui magazin: fara semnul acesta, intrarea in cont
  -- l-ar trimite acolo in loc de panoul in care a fost invitat.
  update public.users_profile u set onboarding_completed = true where u.id = p_cont and not u.onboarding_completed;

  select coalesce(r.cheie, r.nume) into v_rol from public.roluri_magazin r where r.id = i.rol_id;
  select coalesce(u.full_name, '') into v_nume from public.users_profile u where u.id = p_cont;
  insert into public.jurnal_magazin (business_id, user_id, nume_om, actiune, tinta_tip, tinta_id, detalii)
  values (i.business_id, p_cont, coalesce(v_nume, ''), 'echipa.invitatie_acceptata', 'membru', p_cont::text,
          jsonb_build_object('rol', v_rol, 'email', i.email));

  return jsonb_build_object('stare', 'acceptata', 'magazin', i.business_id);
end
$function$;

revoke all on function public.accepta_invitatia_in_echipa(text, uuid, text) from public;
revoke all on function public.accepta_invitatia_in_echipa(text, uuid, text) from anon, authenticated;
grant execute on function public.accepta_invitatia_in_echipa(text, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Mutarea proprietatii
-- ---------------------------------------------------------------------------

-- Magazinul trece de la proprietarul lui la un membru ACTIV al echipei. Fostul proprietar ramane in echipa, ca
-- Administrator (noul proprietar il poate scoate). Abonamentul, clientul de plata si cardul salvat sunt ale
-- magazinului si raman ale lui.
--
-- Se muta odata cu magazinul randurile scrise „pe numele proprietarului” si citite dupa cont: notificarile
-- magazinului, facturile abonamentului lui, domeniile lui si urma e-mailurilor automate despre el. Tichetele de
-- suport raman ale omului care le-a scris.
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
  -- Urma e-mailurilor: unica pe (cont, cheie). Un rand care s-ar ciocni cu unul al noului proprietar ramane pe loc.
  update public.email_automations e set user_id = p_catre
   where e.business_id = p_magazin and e.user_id = p_de_la
     and not exists (
       select 1 from public.email_automations x where x.user_id = p_catre and x.email_key = e.email_key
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

revoke all on function public.muta_proprietatea_magazinului(uuid, uuid, uuid) from public;
revoke all on function public.muta_proprietatea_magazinului(uuid, uuid, uuid) from anon, authenticated;
grant execute on function public.muta_proprietatea_magazinului(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
