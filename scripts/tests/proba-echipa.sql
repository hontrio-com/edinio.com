-- Proba pe baza a functiilor echipei (etapa E8 din docs/magazine-si-roluri/PLAN.md):
--   public.accepta_invitatia_in_echipa, public.muta_proprietatea_magazinului, public.aduce_planul_contului_la_zi
--   (migratia `migrations/2027-02-18-echipa-in-interfata.sql`, cu indreptarile din
--   `migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql`: blocul 2, la urmele de e-mail, si blocul 3),
-- si a migratiei `migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql` (blocul 4).
--
-- UNDE SE RULEAZA: numai pe baza de PROBA (ramura Supabase demo), din conectorul bazei, ca `postgres`. Foloseste
-- persoanele si magazinele de acolo (Casa Lumen, contul ei de proprietar, administratorul Andrei, omul fara magazin).
--
-- ⚠ NIMIC NU RAMANE SCRIS. Fiecare bloc se incheie MEREU cu o exceptie ridicata dinadins (`PRB01`), deci baza il
-- intoarce prin constructie. Raportul e chiar textul exceptiei: fiecare rand spune ce a iesit si ce se astepta.
-- ⚠ Blocurile 1-3 nu au nicio comanda de scoatere a randurilor: conectorul bazei cere confirmarea omului pentru ele.
-- Blocul 4 scoate doua conturi (asta probeaza), tot inauntrul blocului care se anuleaza: se ruleaza cu el de fata.
--
-- CUM SE CITESTE: fiecare rand are forma „<ce>: <ce a iesit> (asteptat <ce trebuia>)”. Un rand in care cele doua nu
-- se potrivesc e o cadere.

-- ---------------------------------------------------------------------------
-- 1. Acceptarea unei invitatii si mutarea proprietatii: toate drumurile
-- ---------------------------------------------------------------------------
do $$
declare
  r text := '';
  v jsonb;
  v_lumen uuid := 'de000000-0002-4000-8000-000000000001';
  v_proprietar uuid := 'de000000-0001-4000-8000-000000000001';
  v_om uuid := 'de000000-0001-4000-8000-000000000009';
  v_alt uuid := 'de000000-0001-4000-8000-000000000005';
  v_andrei uuid := 'de000000-0001-4000-8000-000000000002';
  v_operator uuid;
  v_suspendat uuid;
  v_email text; v_email_proprietar text; v_email_andrei text;
  v_n int; v_t text; v_b boolean; v_notif int;
begin
  select id into v_operator from public.roluri_magazin where business_id is null and cheie = 'operator-comenzi';
  select email into v_email from auth.users where id = v_om;
  select email into v_email_proprietar from auth.users where id = v_proprietar;
  select email into v_email_andrei from auth.users where id = v_andrei;
  select user_id into v_suspendat from public.membri_magazin where business_id = v_lumen and stare = 'suspendat' limit 1;
  select onboarding_completed into v_b from public.users_profile where id = v_om;
  r := r || format(E'0. omul de proba are pasii de deschidere incheiati: %s\n', v_b);

  insert into public.invitatii_magazin (business_id, email, rol_id, amprenta_jeton, invitat_de, expira_la) values
    (v_lumen, lower(v_email), v_operator, 'amprenta-buna', v_proprietar, now() + interval '7 days'),
    (v_lumen, 'expirata@proba.test', v_operator, 'amprenta-expirata', v_proprietar, now() - interval '1 minute'),
    (v_lumen, lower(v_email_proprietar), v_operator, 'amprenta-proprietar', v_proprietar, now() + interval '7 days'),
    (v_lumen, lower(v_email_andrei), v_operator, 'amprenta-andrei', v_proprietar, now() + interval '7 days');
  insert into public.invitatii_magazin (business_id, email, rol_id, amprenta_jeton, invitat_de, expira_la, revocata_la) values
    (v_lumen, 'revocata@proba.test', v_operator, 'amprenta-revocata', v_proprietar, now() + interval '7 days', now());

  r := r || format(E'1a. jeton necunoscut: %s (asteptat negasita)\n', public.accepta_invitatia_in_echipa('nu-exista', v_om, v_email) ->> 'stare');
  r := r || format(E'1b. invitatie expirata: %s (asteptat expirata)\n', public.accepta_invitatia_in_echipa('amprenta-expirata', v_om, v_email) ->> 'stare');
  r := r || format(E'1c. invitatie revocata: %s (asteptat revocata)\n', public.accepta_invitatia_in_echipa('amprenta-revocata', v_om, v_email) ->> 'stare');
  r := r || format(E'1d. alta adresa: %s (asteptat alta_adresa)\n', public.accepta_invitatia_in_echipa('amprenta-buna', v_om, 'alta@adresa.test') ->> 'stare');
  select count(*) into v_n from public.membri_magazin where business_id = v_lumen and user_id = v_om;
  r := r || format(E'1e. dupa refuzuri, randuri de membru ale omului: %s (asteptat 0)\n', v_n);

  v := public.accepta_invitatia_in_echipa('amprenta-buna', v_om, upper(v_email));
  r := r || format(E'2a. acceptare (adresa cu litere mari): %s, magazin potrivit %s (asteptat acceptata, true)\n', v ->> 'stare', (v ->> 'magazin')::uuid = v_lumen);
  select m.stare || ' / ' || ro.cheie || ' / invitat de proprietar ' || (m.invitat_de = v_proprietar) into v_t from public.membri_magazin m join public.roluri_magazin ro on ro.id = m.rol_id where m.business_id = v_lumen and m.user_id = v_om;
  r := r || format(E'2b. randul de membru: %s (asteptat activ / operator-comenzi / invitat de proprietar true)\n', v_t);
  select (acceptata_la is not null and acceptata_de = v_om) into v_b from public.invitatii_magazin where amprenta_jeton = 'amprenta-buna';
  r := r || format(E'2c. invitatia e marcata folosita de el: %s (asteptat true)\n', v_b);
  select onboarding_completed into v_b from public.users_profile where id = v_om;
  r := r || format(E'2d. pasii de deschidere socotiti incheiati: %s (asteptat true)\n', v_b);
  select count(*) into v_n from public.jurnal_magazin where business_id = v_lumen and user_id = v_om and actiune = 'echipa.invitatie_acceptata' and detalii ->> 'rol' = 'operator-comenzi';
  r := r || format(E'2e. randuri in jurnal: %s (asteptat 1)\n', v_n);
  r := r || format(E'2f. a doua apasare a aceluiasi om: %s (asteptat acceptata)\n', public.accepta_invitatia_in_echipa('amprenta-buna', v_om, v_email) ->> 'stare');
  select count(*) into v_n from public.membri_magazin where business_id = v_lumen and user_id = v_om;
  r := r || format(E'2g. ...si tot un singur rand de membru: %s (asteptat 1)\n', v_n);
  r := r || format(E'2h. alt cont, acelasi jeton: %s (asteptat folosita)\n', public.accepta_invitatia_in_echipa('amprenta-buna', v_alt, v_email) ->> 'stare');
  r := r || format(E'2i. proprietarul isi accepta propria invitatie: %s (asteptat proprietar)\n', public.accepta_invitatia_in_echipa('amprenta-proprietar', v_proprietar, v_email_proprietar) ->> 'stare');
  r := r || format(E'2j. un om care e deja in echipa: %s (asteptat deja_membru)\n', public.accepta_invitatia_in_echipa('amprenta-andrei', v_andrei, v_email_andrei) ->> 'stare');
  select ro.cheie into v_t from public.membri_magazin m join public.roluri_magazin ro on ro.id = m.rol_id where m.business_id = v_lumen and m.user_id = v_andrei;
  r := r || format(E'2k. ...iar rolul lui a ramas: %s (asteptat administrator)\n', v_t);

  select count(*) into v_notif from public.notifications where business_id = v_lumen and user_id = v_proprietar;
  r := r || format(E'3a. muta un strain: %s (asteptat nu_e_proprietar)\n', public.muta_proprietatea_magazinului(v_lumen, v_alt, v_andrei) ->> 'stare');
  r := r || format(E'3b. catre el insusi: %s (asteptat acelasi_om)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_proprietar) ->> 'stare');
  r := r || format(E'3c. catre un membru suspendat: %s (asteptat nu_e_membru_activ)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_suspendat) ->> 'stare');
  r := r || format(E'3d. catre un om din afara echipei: %s (asteptat nu_e_membru_activ)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_alt) ->> 'stare');
  select (user_id = v_proprietar) into v_b from public.businesses where id = v_lumen;
  r := r || format(E'3e. dupa refuzuri, magazinul e tot al proprietarului: %s (asteptat true)\n', v_b);

  r := r || format(E'4a. mutarea catre administratorul activ: %s (asteptat mutata)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_andrei) ->> 'stare');
  select (user_id = v_andrei) into v_b from public.businesses where id = v_lumen;
  r := r || format(E'4b. magazinul e al noului proprietar: %s (asteptat true)\n', v_b);
  select count(*) into v_n from public.membri_magazin where business_id = v_lumen and user_id = v_andrei;
  r := r || format(E'4c. randuri de membru ale noului proprietar: %s (asteptat 0)\n', v_n);
  select m.stare || ' / ' || ro.cheie into v_t from public.membri_magazin m join public.roluri_magazin ro on ro.id = m.rol_id where m.business_id = v_lumen and m.user_id = v_proprietar;
  r := r || format(E'4d. fostul proprietar in echipa: %s (asteptat activ / administrator)\n', v_t);
  select count(*) into v_n from public.jurnal_magazin where business_id = v_lumen and actiune = 'magazin.proprietate_mutata' and user_id = v_proprietar and tinta_id = v_andrei::text;
  r := r || format(E'4g. randuri in jurnal: %s (asteptat 1)\n', v_n);
  select (u.plan = a.plan and u.plan_expires_at is not distinct from a.plan_expires_at) into v_b from public.users_profile u, public.abonamente_magazin a where u.id = v_andrei and a.business_id = v_lumen;
  r := r || format(E'4h. planul de pe contul noului proprietar e al magazinului primit: %s (asteptat true)\n', v_b);
  select (u.plan = a.plan and u.plan_expires_at is not distinct from a.plan_expires_at) into v_b
    from public.users_profile u, public.abonamente_magazin a
   where u.id = v_proprietar and a.business_id = (select b.id from public.businesses b where b.user_id = v_proprietar order by b.created_at, b.id limit 1);
  r := r || format(E'4i. planul de pe contul fostului proprietar e al celui mai vechi magazin ramas: %s (asteptat true)\n', v_b);
  select count(*) into v_n from public.membri_magazin m join public.businesses b on b.id = m.business_id and b.user_id = m.user_id;
  r := r || format(E'4j. proprietari care sunt si membri ai propriului magazin: %s (asteptat 0)\n', v_n);
  r := r || format(E'4k. fostul proprietar muta inapoi fara sa mai fie proprietar: %s (asteptat nu_e_proprietar)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_andrei) ->> 'stare');
  -- Drumul de intoarcere al unei mutari: fostul proprietar a ramas membru activ, deci noul proprietar i-l poate da inapoi.
  r := r || format(E'4l. noul proprietar i-l da inapoi: %s (asteptat mutata)\n', public.muta_proprietatea_magazinului(v_lumen, v_andrei, v_proprietar) ->> 'stare');
  select (user_id = v_proprietar) into v_b from public.businesses where id = v_lumen;
  r := r || format(E'4m. magazinul e iar al lui: %s (asteptat true)\n', v_b);

  r := r || format(E'5. drept de chemare: om logat %s / %s / %s, vizitator %s, server %s (asteptat false x4, true)\n',
    has_function_privilege('authenticated', 'public.accepta_invitatia_in_echipa(text, uuid, text)', 'execute'),
    has_function_privilege('authenticated', 'public.muta_proprietatea_magazinului(uuid, uuid, uuid)', 'execute'),
    has_function_privilege('authenticated', 'public.aduce_planul_contului_la_zi(uuid)', 'execute'),
    has_function_privilege('anon', 'public.accepta_invitatia_in_echipa(text, uuid, text)', 'execute'),
    has_function_privilege('service_role', 'public.muta_proprietatea_magazinului(uuid, uuid, uuid)', 'execute'));

  raise exception E'PROBA ECHIPA (totul se anuleaza):\n%', r using errcode = 'PRB01';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Mutarea proprietatii: randurile scrise „pe numele proprietarului” merg cu magazinul, restul raman
-- ---------------------------------------------------------------------------
-- In baza de proba magazinul nu are notificari, facturi sau domenii ale lui, deci blocul 1 ar trece „pe gol” pe
-- partea asta. Aici se pun randuri de proba: ale magazinului mutat, ale altui magazin al aceluiasi om si ale contului.
do $$
declare
  r text := '';
  v_lumen uuid := 'de000000-0002-4000-8000-000000000001';
  v_outlet uuid := 'de000000-0002-4000-8000-0000000000a1';
  v_proprietar uuid := 'de000000-0001-4000-8000-000000000001';
  v_andrei uuid := 'de000000-0001-4000-8000-000000000002';
  v_n int; v_m int;
begin
  insert into public.notifications (user_id, title, message, business_id) values
    (v_proprietar, 'proba lumen', 'x', v_lumen), (v_proprietar, 'proba outlet', 'x', v_outlet), (v_proprietar, 'proba cont', 'x', null);
  insert into public.invoices (user_id, plan, amount, business_id) values
    (v_proprietar, 'premium', 1, v_lumen), (v_proprietar, 'basic', 1, v_outlet), (v_proprietar, 'basic', 1, null);
  insert into public.domains (business_id, user_id, domain) values (v_lumen, v_proprietar, 'proba-lumen.test'), (v_outlet, v_proprietar, 'proba-outlet.test');
  insert into public.domain_orders (business_id, user_id, domain, tld) values (v_lumen, v_proprietar, 'proba-lumen', 'test');
  -- Urme de e-mail: doua despre magazin (una cu cheia pe magazin, una cu cheia simpla care se ciocneste cu a noului
  -- proprietar), una despre celalalt magazin, doua despre OM (prefixele `inactive_` si `onboarding_`, cu magazinul pe
  -- rand, cum le-a lasat completarea din etapa E4) si urma de dinainte a noului proprietar.
  insert into public.email_automations (user_id, email_key, business_id) values
    (v_proprietar, 'proba_a#' || v_lumen, v_lumen), (v_proprietar, 'proba_ciocnire', v_lumen), (v_proprietar, 'proba_outlet#' || v_outlet, v_outlet),
    (v_proprietar, 'inactive_proba', v_lumen), (v_proprietar, 'onboarding_proba', v_lumen),
    (v_andrei, 'proba_ciocnire', null);

  r := r || format(E'mutarea: %s (asteptat mutata)\n', public.muta_proprietatea_magazinului(v_lumen, v_proprietar, v_andrei) ->> 'stare');

  select count(*) filter (where user_id = v_andrei and title = 'proba lumen'), count(*) filter (where user_id = v_proprietar and title in ('proba outlet', 'proba cont')) into v_n, v_m from public.notifications where title like 'proba %';
  r := r || format(E'notificari: a magazinului mutat la noul proprietar %s (asteptat 1), ale celuilalt magazin si ale contului ramase %s (asteptat 2)\n', v_n, v_m);
  select count(*) filter (where user_id = v_andrei and business_id = v_lumen), count(*) filter (where user_id = v_proprietar and business_id is distinct from v_lumen) into v_n, v_m from public.invoices where amount = 1 and created_at > now() - interval '1 minute';
  r := r || format(E'facturi: mutata %s (asteptat 1), ramase %s (asteptat 2)\n', v_n, v_m);
  select count(*) filter (where user_id = v_andrei), count(*) filter (where user_id = v_proprietar) into v_n, v_m from public.domains where domain like 'proba-%.test';
  r := r || format(E'domenii: mutat %s (asteptat 1), ramas %s (asteptat 1)\n', v_n, v_m);
  select count(*) into v_n from public.domain_orders where domain = 'proba-lumen' and user_id = v_andrei;
  r := r || format(E'comenzi de domeniu mutate: %s (asteptat 1)\n', v_n);
  -- Urma e-mailurilor despre MAGAZIN trece la noul proprietar; cea a carei cheie se ciocneste trece cu cheia pe magazin
  -- (pana la migratia `2027-02-19-mutarea-proprietatii-pana-la-capat.sql` ramanea pe fostul proprietar, iar cronul i-ar
  -- fi trimis noului proprietar acelasi e-mail inca o data).
  select count(*) filter (where user_id = v_andrei and email_key = 'proba_a#' || v_lumen),
         count(*) filter (where user_id = v_andrei and email_key = 'proba_ciocnire#' || v_lumen and business_id = v_lumen)
    into v_n, v_m from public.email_automations where email_key like 'proba_%';
  r := r || format(E'urma e-mailurilor despre magazin: mutata %s (asteptat 1), cea ciocnita trecuta cu cheia pe magazin %s (asteptat 1)\n', v_n, v_m);
  select count(*) filter (where user_id = v_proprietar and business_id = v_lumen), count(*) filter (where user_id = v_andrei and email_key = 'proba_ciocnire' and business_id is null)
    into v_n, v_m from public.email_automations where email_key like 'proba_%' or email_key like 'inactive_proba' or email_key like 'onboarding_proba';
  r := r || format(E'...pe fostul proprietar n-a ramas nimic al magazinului: %s (asteptat 0); urma de dinainte a noului proprietar e neatinsa: %s (asteptat 1)\n', v_n, v_m);
  select count(*) into v_n from public.email_automations where email_key like 'proba_outlet#%' and user_id = v_proprietar;
  r := r || format(E'urma celuilalt magazin, neatinsa: %s (asteptat 1)\n', v_n);
  -- Urma e-mailurilor despre OM ramane a omului care le-a primit si se desprinde de magazinul dat.
  select count(*) filter (where user_id = v_proprietar and business_id is null), count(*) filter (where user_id = v_andrei)
    into v_n, v_m from public.email_automations where email_key in ('inactive_proba', 'onboarding_proba');
  r := r || format(E'urma e-mailurilor despre om: ramase fostului proprietar, fara magazin %s (asteptat 2), plecate la noul proprietar %s (asteptat 0)\n', v_n, v_m);

  raise exception E'PROBA MUTARE (totul se anuleaza):\n%', r using errcode = 'PRB01';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Clientul de plata de pe contul fostului proprietar (migratia `2027-02-19-mutarea-proprietatii-pana-la-capat.sql`)
-- ---------------------------------------------------------------------------
-- Coloana veche `users_profile.stripe_customer_id` tine minte clientul de plata al magazinului pe care contul il avea.
-- Dupa mutare abonamentul acelui client il plateste proprietarul nou, deci clientul nu mai are ce cauta pe contul vechi:
-- stergerea contului opreste abonamentele tuturor clientilor contului. Un client care nu apare pe niciun rand ramane.
-- Doua magazine cu un singur magazin pe cont: al lui Popa (are un membru activ, Radu) si al Elenei (i se pune unul).
do $$
declare
  r text := '';
  v_popa_magazin uuid := 'de000000-0002-4000-8000-000000000004';
  v_popa uuid := 'de000000-0001-4000-8000-000000000004';
  v_radu uuid := 'de000000-0001-4000-8000-000000000006';
  v_elena_magazin uuid := 'de000000-0002-4000-8000-000000000003';
  v_elena uuid := 'de000000-0001-4000-8000-000000000003';
  v_andrei uuid := 'de000000-0001-4000-8000-000000000002';
  v_rol uuid;
  v_t text; v_n int;
begin
  select id into v_rol from public.roluri_magazin where business_id is null and cheie = 'administrator';
  select count(*) into v_n from public.businesses where user_id in (v_popa, v_elena);
  r := r || format('0. cele doua conturi au cate un singur magazin: %s (asteptat 2)', v_n) || chr(10);

  -- a. clientul e si pe cont, si pe randul magazinului (un abonament de dinaintea randurilor pe magazin, copiat la trecere)
  update public.users_profile set stripe_customer_id = 'cus_proba_popa' where id = v_popa;
  update public.abonamente_magazin set stripe_customer_id = 'cus_proba_popa' where business_id = v_popa_magazin;
  r := r || format('a1. mutarea: %s (asteptat mutata)', public.muta_proprietatea_magazinului(v_popa_magazin, v_popa, v_radu) ->> 'stare') || chr(10);
  select coalesce(stripe_customer_id, '(gol)') || ' / ' || plan into v_t from public.users_profile where id = v_popa;
  r := r || format('a2. contul fostului proprietar: clientul si planul %s (asteptat (gol) / free)', v_t) || chr(10);
  select stripe_customer_id into v_t from public.abonamente_magazin where business_id = v_popa_magazin;
  r := r || format('a3. clientul a ramas pe randul magazinului: %s (asteptat cus_proba_popa)', v_t) || chr(10);
  select count(*) into v_n from public.users_profile where stripe_customer_id = 'cus_proba_popa' and id <> v_radu;
  r := r || format('a4. alte conturi care mai tin clientul magazinului: %s (asteptat 0)', v_n) || chr(10);

  -- b. clientul de pe cont NU apare pe niciun rand: ramane al omului (stergerea contului trebuie sa-l poata opri)
  insert into public.membri_magazin (business_id, user_id, rol_id, stare, invitat_de) values (v_elena_magazin, v_andrei, v_rol, 'activ', v_elena);
  update public.users_profile set stripe_customer_id = 'cus_doar_pe_cont' where id = v_elena;
  update public.abonamente_magazin set stripe_customer_id = 'cus_al_magazinului' where business_id = v_elena_magazin;
  r := r || format('b1. mutarea: %s (asteptat mutata)', public.muta_proprietatea_magazinului(v_elena_magazin, v_elena, v_andrei) ->> 'stare') || chr(10);
  select coalesce(stripe_customer_id, '(gol)') || ' / ' || plan into v_t from public.users_profile where id = v_elena;
  r := r || format('b2. contul fostului proprietar: clientul si planul %s (asteptat cus_doar_pe_cont / free)', v_t) || chr(10);

  -- c. chemata din nou pe un cont fara nimic, functia nu mai schimba nimic (se poate repeta)
  perform public.aduce_planul_contului_la_zi(v_popa);
  perform public.aduce_planul_contului_la_zi(v_elena);
  select string_agg(coalesce(stripe_customer_id, '(gol)'), ' / ' order by id) into v_t from public.users_profile where id in (v_popa, v_elena);
  r := r || format('c. dupa inca o chemare: %s (asteptat cus_doar_pe_cont / (gol))', v_t) || chr(10);

  raise exception 'PROBA CLIENT DE PLATA (totul se anuleaza): %', chr(10) || r using errcode = 'PRB01';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Randurile magazinului nu pleaca odata cu omul care le-a scris
-- ---------------------------------------------------------------------------
-- Migratia `migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql`. Biblioteca media, importurile si sursele
-- de stoc tin si numele celui care a scris randul. Cand omul acela isi sterge contul, randul ramane in magazin, fara
-- autor. Doua povesti: un MEMBRU al echipei (omul fara magazin, pus in echipa lui Popa) si un FOST PROPRIETAR dupa o
-- mutare (Elena, care ii preda magazinul lui Andrei). Inaintea migratiei, randurile d1-d4 ies 0: pleaca odata cu omul.
-- ⚠ Singurul bloc care scoate ceva (doua conturi), tot inauntrul blocului care se anuleaza: conectorul bazei cere
-- confirmarea omului pentru el.
do $$
declare
  r text := '';
  v_popa_magazin uuid := 'de000000-0002-4000-8000-000000000004';
  v_popa uuid := 'de000000-0001-4000-8000-000000000004';
  v_om uuid := 'de000000-0001-4000-8000-000000000009';
  v_elena_magazin uuid := 'de000000-0002-4000-8000-000000000003';
  v_elena uuid := 'de000000-0001-4000-8000-000000000003';
  v_andrei uuid := 'de000000-0001-4000-8000-000000000002';
  v_import_om uuid := gen_random_uuid();
  v_import_elena uuid := gen_random_uuid();
  v_rol uuid;
  v_t text; v_n int;
begin
  select id into v_rol from public.roluri_magazin where business_id is null and cheie = 'administrator';

  -- 0. de la ce se porneste; daca nu e asa, blocul se opreste inainte de orice scriere
  select count(*) into v_n from public.businesses where user_id = v_om;
  r := r || format('0a. magazine ale omului fara magazin: %s (asteptat 0)', v_n) || chr(10);
  if v_n <> 0 then raise exception 'PROBA RANDURILE MAGAZINULUI (oprita, nimic scris): omul de proba are magazine' using errcode = 'PRB01'; end if;
  select count(*) into v_n from public.businesses where user_id = v_elena;
  r := r || format('0b. magazine ale Elenei: %s (asteptat 1)', v_n) || chr(10);
  if v_n <> 1 then raise exception 'PROBA RANDURILE MAGAZINULUI (oprita, nimic scris): Elena nu are un singur magazin' using errcode = 'PRB01'; end if;
  select string_agg(c.conrelid::regclass::text || ':' || c.confdeltype::text, ', ' order by c.conrelid::regclass::text) into v_t
    from pg_constraint c
   where c.conname in ('media_library_user_id_fkey', 'product_imports_user_id_fkey', 'stock_feed_sources_user_id_fkey');
  r := r || format('0c. legaturile spre om: %s (asteptat media_library:n, product_imports:n, stock_feed_sources:n)', v_t) || chr(10);

  -- a. omul intra in echipa lui Popa si scrie in magazinul lui: un fisier, un import cu un rand, o sursa de stoc
  insert into public.membri_magazin (business_id, user_id, rol_id, stare, invitat_de) values (v_popa_magazin, v_om, v_rol, 'activ', v_popa);
  insert into public.media_library (business_id, user_id, url, r2_key)
  values (v_popa_magazin, v_om, 'https://proba.invalid/membru.jpg', 'proba-randuri/membru.jpg');
  insert into public.product_imports (id, business_id, user_id, source) values (v_import_om, v_popa_magazin, v_om, 'proba');
  insert into public.product_import_rows (import_id, business_id, row_index) values (v_import_om, v_popa_magazin, 1);
  insert into public.stock_feed_sources (business_id, user_id, url) values (v_popa_magazin, v_om, 'https://proba.invalid/membru.csv');

  -- b. Elena scrie in magazinul ei, apoi il preda lui Andrei
  insert into public.media_library (business_id, user_id, url, r2_key)
  values (v_elena_magazin, v_elena, 'https://proba.invalid/elena.jpg', 'proba-randuri/elena.jpg');
  insert into public.product_imports (id, business_id, user_id, source) values (v_import_elena, v_elena_magazin, v_elena, 'proba');
  insert into public.product_import_rows (import_id, business_id, row_index) values (v_import_elena, v_elena_magazin, 1);
  insert into public.stock_feed_sources (business_id, user_id, url) values (v_elena_magazin, v_elena, 'https://proba.invalid/elena.csv');
  insert into public.membri_magazin (business_id, user_id, rol_id, stare, invitat_de) values (v_elena_magazin, v_andrei, v_rol, 'activ', v_elena);
  r := r || format('b1. mutarea magazinului Elenei la Andrei: %s (asteptat mutata)', public.muta_proprietatea_magazinului(v_elena_magazin, v_elena, v_andrei) ->> 'stare') || chr(10);
  select (select count(*) from public.media_library where r2_key = 'proba-randuri/elena.jpg' and user_id = v_elena)
       + (select count(*) from public.product_imports where id = v_import_elena and user_id = v_elena)
       + (select count(*) from public.stock_feed_sources where url = 'https://proba.invalid/elena.csv' and user_id = v_elena) into v_n;
  r := r || format('b2. dupa mutare, randurile scrise de Elena poarta tot numele ei: %s (asteptat 3)', v_n) || chr(10);
  select count(*) into v_n from public.businesses where user_id = v_elena;
  r := r || format('b3. magazine ramase Elenei: %s (asteptat 0)', v_n) || chr(10);

  -- c. cei doi isi sterg conturile
  delete from auth.users where id in (v_om, v_elena);
  select count(*) into v_n from auth.users where id in (v_om, v_elena);
  r := r || format('c1. conturile celor doi mai exista: %s (asteptat 0)', v_n) || chr(10);
  select count(*) into v_n from public.membri_magazin where user_id in (v_om, v_elena);
  r := r || format('c2. locurile lor in echipe (ale omului, pleaca odata cu el): %s (asteptat 0)', v_n) || chr(10);

  -- d. randurile magazinelor au ramas, fara autor
  select count(*) into v_n from public.media_library where r2_key in ('proba-randuri/membru.jpg', 'proba-randuri/elena.jpg') and user_id is null;
  r := r || format('d1. fisierele din biblioteca media, ramase fara autor: %s (asteptat 2)', v_n) || chr(10);
  select count(*) into v_n from public.product_imports where id in (v_import_om, v_import_elena) and user_id is null;
  r := r || format('d2. importurile, ramase fara autor: %s (asteptat 2)', v_n) || chr(10);
  select count(*) into v_n from public.product_import_rows where import_id in (v_import_om, v_import_elena);
  r := r || format('d3. randurile importurilor: %s (asteptat 2)', v_n) || chr(10);
  select count(*) into v_n from public.stock_feed_sources where url in ('https://proba.invalid/membru.csv', 'https://proba.invalid/elena.csv') and user_id is null;
  r := r || format('d4. sursele de stoc, ramase fara autor: %s (asteptat 2)', v_n) || chr(10);

  -- e. magazinele sunt la locul lor, cu proprietarii lor de acum
  select count(*) into v_n from public.businesses
   where (id = v_popa_magazin and user_id = v_popa) or (id = v_elena_magazin and user_id = v_andrei);
  r := r || format('e. magazinele, cu proprietarii lor de acum: %s (asteptat 2)', v_n) || chr(10);

  raise exception 'PROBA RANDURILE MAGAZINULUI (totul se anuleaza): %', chr(10) || r using errcode = 'PRB01';
end $$;
