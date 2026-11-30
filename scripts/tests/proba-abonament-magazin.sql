-- Proba, PE BAZA, a abonamentului pe magazin (etapa E3 din docs/magazine-si-roluri/PLAN.md).
--
-- Ce verifica, cu roluri adevarate (`authenticated`, `anon`), nu cu clientul de serviciu:
--   1-3. proprietarul isi CITESTE doar randul lui; din browser nu se poate scrie, sterge sau porni copierea;
--        anonimul nu citeste nimic;
--   4.   magazinul nou, creat din browser, ia randul PLATIT care astepta (nu pe cel expirat);
--   5.   o plata facuta inaintea magazinului = un singur rand, si dupa ce magazinul l-a luat;
--   6.   un rand e al unui magazin SAU in asteptare; un magazin are cel mult un rand; planul e dintre cele patru;
--   7.   recopierea de pe cont reimprospateaza numai randurile `copiat`, nu si pe cele scrise de codul nou;
--   8.   stergerea magazinului ia si abonamentul lui.
--
-- ⚠ NU LASA NIMIC SCRIS: totul ruleaza intr-un bloc care se incheie MEREU cu o exceptie (`PRB03`), deci tranzactia
-- se intoarce. Raportul e chiar textul exceptiei. Un rand cu „RAU” inseamna paza cazuta.
--
-- ⚠ Identificatorii sunt ai bazei DEMO (`krycmubsiojipwslxrka`): contul lui Popa cu magazinul lui, contul Ioanei
-- (fara magazin) si magazinul Casa Lumen. Pe alta baza se schimba cele patru valori de sus.

do $proba$
declare
  v_popa uuid := 'de000000-0001-4000-8000-000000000004';
  v_popa_mag uuid := 'de000000-0002-4000-8000-000000000004';
  v_ioana uuid := 'de000000-0001-4000-8000-000000000009';
  v_lumen uuid := 'de000000-0002-4000-8000-000000000001';
  r text := '';
  n int; t text; v_nou uuid; v_r1 uuid; v_r2 uuid;
begin
  -- 1. proprietarul isi vede doar randul lui
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*), string_agg(business_id::text, ',') into n, t from public.abonamente_magazin;
  r := r || format(E'1. Popa vede %s rand(uri): %s (al lui: %s)\n', n, t, (t = v_popa_mag::text));
  -- 2. nu poate scrie
  begin update public.abonamente_magazin set plan = 'ultra' where business_id = v_popa_mag; get diagnostics n = row_count; r := r || format(E'2a. UPDATE din browser: %s randuri schimbate (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'2a. UPDATE din browser refuzat: %s\n', sqlstate); end;
  begin insert into public.abonamente_magazin (cont_in_asteptare, plan, plan_expires_at) values (v_popa, 'ultra', now() + interval '10 years'); r := r || E'2b. INSERT din browser A TRECUT (RAU)\n';
  exception when others then r := r || format(E'2b. INSERT din browser refuzat: %s\n', sqlstate); end;
  begin delete from public.abonamente_magazin where business_id = v_popa_mag; get diagnostics n = row_count; r := r || format(E'2c. DELETE din browser: %s randuri sterse (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'2c. DELETE din browser refuzat: %s\n', sqlstate); end;
  begin perform privat.copiaza_abonamentele_de_pe_cont(); r := r || E'2d. copierea chemata din browser A TRECUT (RAU)\n';
  exception when others then r := r || format(E'2d. copierea chemata din browser refuzata: %s\n', sqlstate); end;
  execute 'reset role';

  -- 3. anonimul nu citeste
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin select count(*) into n from public.abonamente_magazin; r := r || format(E'3. anonim: citeste %s randuri (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'3. anonim refuzat: %s\n', sqlstate); end;
  execute 'reset role';

  -- 4. revendicarea: Ioana (fara magazin) are doua randuri in asteptare, unul expirat si unul platit
  insert into public.abonamente_magazin (cont_in_asteptare, plan, plan_expires_at, stripe_subscription_id, sursa) values (v_ioana, 'ultra', now() - interval '3 days', 'sub_proba_expirat', 'stripe') returning id into v_r1;
  insert into public.abonamente_magazin (cont_in_asteptare, plan, plan_expires_at, stripe_subscription_id, sursa) values (v_ioana, 'basic', now() + interval '20 days', 'sub_proba_platit', 'stripe') returning id into v_r2;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_ioana, 'role', 'authenticated')::text, true);
  select count(*) into n from public.abonamente_magazin;
  r := r || format(E'4a. Ioana isi vede randurile in asteptare: %s (asteptat 2)\n', n);
  insert into public.businesses (user_id, type, slug, business_name, phone, primary_color) values (v_ioana, 'ministore', 'proba-revendicare-e3', 'Proba revendicare', '0700000000', '#112233') returning id into v_nou;
  select count(*) into n from public.abonamente_magazin where business_id = v_nou and id = v_r2 and cont_in_asteptare is null;
  r := r || format(E'4b. magazinul creat din browser a luat randul PLATIT: %s (asteptat 1)\n', n);
  select count(*) into n from public.abonamente_magazin where cont_in_asteptare = v_ioana and id = v_r1;
  r := r || format(E'4c. randul expirat a ramas in asteptare: %s (asteptat 1)\n', n);
  execute 'reset role';

  -- 5. o plata = un rand in asteptare
  begin insert into public.abonamente_magazin (cont_in_asteptare, plan, stripe_subscription_id) values (v_popa, 'basic', 'sub_proba_expirat'); r := r || E'5. al doilea rand in asteptare pe aceeasi plata A TRECUT (RAU)\n';
  exception when unique_violation then r := r || E'5. al doilea rand in asteptare pe aceeasi plata: refuzat (23505)\n'; end;

  -- 5b. ⚠ si DUPA ce magazinul si-a luat randul: aceeasi plata nu mai poate naste inca un rand in asteptare
  begin insert into public.abonamente_magazin (cont_in_asteptare, plan, stripe_subscription_id) values (v_ioana, 'basic', 'sub_proba_platit'); r := r || E'5b. inca un rand in asteptare pe o plata care a creat deja un magazin A TRECUT (RAU)\n';
  exception when unique_violation then r := r || E'5b. inca un rand in asteptare pe o plata care a creat deja un magazin: refuzat (23505)\n'; end;
  -- 5c. semnul „nascut in asteptare” il pune baza si nu se poate sterge din cod
  update public.abonamente_magazin set nascut_in_asteptare = false where id = v_r2;
  select count(*) into n from public.abonamente_magazin where id = v_r2 and nascut_in_asteptare;
  r := r || format(E'5c. semnul „nascut in asteptare” ramane dupa o incercare de a-l sterge: %s (asteptat 1)\n', n);

  -- 6. un rand e al unui magazin SAU in asteptare
  begin insert into public.abonamente_magazin (plan) values ('basic'); r := r || E'6a. rand al nimanui A TRECUT (RAU)\n';
  exception when check_violation then r := r || E'6a. rand al nimanui: refuzat\n'; end;
  begin insert into public.abonamente_magazin (business_id, cont_in_asteptare, plan) values (v_nou, v_popa, 'basic'); r := r || E'6b. rand al amandurora A TRECUT (RAU)\n';
  exception when check_violation then r := r || E'6b. rand al amandurora: refuzat (check)\n'; when unique_violation then r := r || E'6b. rand al amandurora: refuzat (unic)\n'; end;
  begin insert into public.abonamente_magazin (business_id, plan) values (v_lumen, 'basic'); r := r || E'6c. al doilea rand pe acelasi magazin A TRECUT (RAU)\n';
  exception when unique_violation then r := r || E'6c. al doilea rand pe acelasi magazin: refuzat\n'; end;
  begin insert into public.abonamente_magazin (cont_in_asteptare, plan) values (v_popa, 'gold'); r := r || E'6d. plan inventat A TRECUT (RAU)\n';
  exception when check_violation then r := r || E'6d. plan inventat: refuzat\n'; end;

  -- 7. recopierea: doar randurile `copiat` se reimprospateaza
  update public.users_profile set plan = 'premium', plan_expires_at = now() + interval '40 days' where id = v_popa;
  select magazine_reimprospatate into n from privat.copiaza_abonamentele_de_pe_cont();
  select plan into t from public.abonamente_magazin where business_id = v_popa_mag;
  r := r || format(E'7a. cont schimbat, rand `copiat`: reimprospatate %s, planul magazinului acum %s (asteptat 1, premium)\n', n, t);
  update public.abonamente_magazin set sursa = 'stripe', plan = 'ultra' where business_id = v_popa_mag;
  update public.users_profile set plan = 'basic' where id = v_popa;
  select magazine_reimprospatate into n from privat.copiaza_abonamentele_de_pe_cont();
  select plan into t from public.abonamente_magazin where business_id = v_popa_mag;
  r := r || format(E'7b. rand scris de codul nou (`stripe`): reimprospatate %s, planul magazinului ramane %s (asteptat 0, ultra)\n', n, t);
  select count(*) into n from privat.compara_abonamentele() where magazin = v_popa_mag;
  r := r || format(E'7c. comparatia arata diferenta: %s rand(uri) (asteptat cel putin 1)\n', n);

  -- 8. stergerea magazinului ia si abonamentul
  delete from public.businesses where id = v_nou;
  select count(*) into n from public.abonamente_magazin where id = v_r2;
  r := r || format(E'8. dupa stergerea magazinului, randul lui: %s (asteptat 0)\n', n);

  raise exception E'PRB03 nimic nu ramane scris\n%', r;
end
$proba$;
