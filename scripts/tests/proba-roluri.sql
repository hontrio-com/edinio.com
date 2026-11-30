-- Proba, PE BAZA, a rolurilor (etapa E6 din docs/magazine-si-roluri/PLAN.md).
--
-- Matricea „persoana x tabel x comanda” o tine `proba.matrice` (scripts/tests/proba-acces-rls.sql). Aici stau regulile
-- FINE, incercate cu roluri adevarate (`authenticated`, `anon`), nu cu clientul de serviciu:
--   1. functiile de membru: raspund doar despre cel care intreaba; un membru suspendat nu are nimic; un om cu doua
--      roluri in doua magazine le are despartite;
--   2. randuri care nu au voie sa existe: proprietarul ca membru al magazinului lui, un rol al altui magazin, un rol
--      cu o permisiune inventata; un rol mutat (dintr-o greseala) la alt magazin nu mai deschide nimic;
--   3. tabelele echipei nu se scriu din browser: un membru nu-si poate schimba singur rolul;
--   4. setarile magazinului: un membru schimba doar coloanele modulului lui (prin vederea `store_settings`, ca
--      aplicatia), iar cheile integrarilor ii raman criptate;
--   5. magazinul nepublicat, abonamentul si catalogul vitrinei: le vede membrul, nu si strainul;
--   6. notificarile si facturile magazinului;
--   7. stergerea datelor unui client (`cont_rupe_legaturile`): doar cu `clienti.sterge`;
--   8. suspendarea si scoaterea au efect pe loc;
--   9. un membru nu ajunge la alt magazin.
--
-- CUM SE RULEAZA (din conectorul de baza, ca `postgres`), dupa ce fisierul a fost rulat o data ca sa creeze functia:
--   select proba.roluri();
--
-- ⚠ NU LASA NIMIC SCRIS: totul ruleaza intr-un bloc care se incheie MEREU cu o exceptie (`PRB06`), prinsa chiar de
-- functie, deci baza intoarce tot ce s-a scris in el. Raportul e textul intors. Un rand cu „<-- RAU” inseamna paza
-- cazuta; ultimul rand le numara.
--
-- ⚠ In setari se masoara ce a ajuns cu adevarat in TABEL, nu cate randuri raporteaza vederea: o scriere prin vederea
-- `store_settings` pe care regula tabelului o respinge raporteaza „1 rand” desi nu s-a scris nimic (declansatorul
-- vederii intoarce randul oricum). Gasit chiar cu proba asta.
--
-- ⚠ Fara nicio comanda de stergere: conectorul bazei cere confirmarea omului pentru ele, iar proba trebuie sa poata
-- rula si cand el nu e de fata. Scoaterea unui membru se incearca mutandu-i randul pe alt cont.
--
-- ⚠ Identificatorii sunt ai bazei DEMO (`krycmubsiojipwslxrka`), cu persoanele de proba puse la E6 (vezi
-- docs/magazine-si-roluri/REGISTRU.md): Casa Lumen cu cate un membru pe fiecare rol, plus Radu, care e si operator
-- in magazinul lui Popa.

create or replace function proba.roluri()
returns text
language plpgsql
as $proba$
declare
  v_robert uuid := 'de000000-0001-4000-8000-000000000001';     -- proprietarul Casei Lumen
  v_lumen uuid := 'de000000-0002-4000-8000-000000000001';
  v_popa uuid := 'de000000-0001-4000-8000-000000000004';       -- strain de Casa Lumen; proprietarul Moto Parts
  v_popa_mag uuid := 'de000000-0002-4000-8000-000000000004';
  v_admin uuid := 'de000000-0001-4000-8000-000000000002';      -- Andrei: administrator in Casa Lumen
  v_manager uuid := 'de000000-0001-4000-8000-000000000003';    -- Elena: manager (are si magazinul ei)
  v_agent uuid := 'de000000-0001-4000-8000-000000000006';      -- Radu: agent in Casa Lumen, operator in Moto Parts
  v_produse uuid := 'de000000-0001-4000-8000-000000000007';    -- Alina: responsabil produse
  v_operator uuid := 'a4e7bded-206d-4ab9-9bad-1eb477fb6990';   -- Proba Nou: operator comenzi, fara magazin al lui
  v_propriu uuid := 'de000000-0001-4000-8000-000000000008';    -- Victor: rolul propriu „Statistici si SMS”
  v_suspendat uuid := '41427a12-2cf9-4c06-8624-f596e1ee77bb';  -- administrator SUSPENDAT
  r text := '';
  n int; n2 int; n3 int; t text; j jsonb;
  v_rol_propriu uuid; v_rol_admin uuid; v_rol_strain uuid; v_comenzi int; v_produse_n int;
  v_inainte jsonb; v_dupa jsonb;
  v_membri_n int; v_invitatii_n int; v_jurnal_n int;
begin
begin
  select id into v_rol_admin from public.roluri_magazin where cheie = 'administrator' and business_id is null;
  select r2.id into v_rol_propriu from public.roluri_magazin r2 where r2.business_id = v_lumen limit 1;
  select count(*) into v_comenzi from public.orders where business_id = v_lumen;
  select count(*) into v_produse_n from public.products where business_id = v_lumen;

  -- ═══ 1. functiile de membru ═══
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated')::text, true);
  select count(*) into n from privat.magazinele_membrului(array['comenzi.vede']);
  select count(*) into n2 from privat.magazinele_membrului(array['integrari.administreaza']);
  select count(*) into n3 from privat.magazinele_mele(array['comenzi.vede']);
  r := r || format(E'1a. managerul: magazine cu comenzi.vede %s, cu integrari.administreaza %s, ale lui sau cu comenzi.vede %s (asteptat 1, 0, 2)%s\n', n, n2, n3, case when (n, n2, n3) = (1, 0, 2) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_suspendat, 'role', 'authenticated')::text, true);
  select count(*) into n from privat.magazinele_membrului(array['panou.vede']);
  select count(*) into n2 from privat.magazinele_in_care_sunt_membru();
  r := r || format(E'1b. administratorul SUSPENDAT: magazine cu panou.vede %s, in care e membru activ %s (asteptat 0, 0)%s\n', n, n2, case when (n, n2) = (0, 0) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_agent, 'role', 'authenticated')::text, true);
  select count(*) into n from privat.magazinele_in_care_sunt_membru();
  select count(*) into n2 from privat.magazinele_membrului(array['comenzi.creeaza']);
  select count(*) into n3 from privat.magazinele_membrului(array['retururi.gestioneaza']);
  r := r || format(E'1c. Radu (agent in Lumen, operator la Popa): membru in %s, cu comenzi.creeaza in %s, cu retururi.gestioneaza in %s (asteptat 2, 1, 1)%s\n', n, n2, n3, case when (n, n2, n3) = (2, 1, 1) then '' else '  <-- RAU' end);
  select count(*) into n from privat.magazinele_membrului(array['comenzi.creeaza']) m(id) where m.id = v_lumen;
  select count(*) into n2 from privat.magazinele_membrului(array['retururi.gestioneaza']) m(id) where m.id = v_popa_mag;
  r := r || format(E'1d. ...si fiecare permisiune in magazinul ei: creeaza in Lumen %s, gestioneaza retururi la Popa %s (asteptat 1, 1)%s\n', n, n2, case when (n, n2) = (1, 1) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n from privat.magazinele_in_care_sunt_membru();
  r := r || format(E'1e. strainul: membru in %s magazine (asteptat 0)%s\n', n, case when n = 0 then '' else '  <-- RAU' end);
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin perform privat.magazinele_in_care_sunt_membru(); r := r || E'1f. vizitatorul nelogat a putut chema functia de membru  <-- RAU\n';
  exception when others then r := r || format(E'1f. vizitatorul nelogat nu poate chema functia de membru: %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  execute 'reset role';

  -- ═══ 2. randuri care nu au voie sa existe (ca serviciu) ═══
  begin insert into public.membri_magazin (business_id, user_id, rol_id) values (v_lumen, v_robert, v_rol_admin); r := r || E'2a. proprietarul a fost pus membru in magazinul lui  <-- RAU\n';
  exception when others then r := r || format(E'2a. proprietarul ca membru al magazinului lui: refuzat %s (asteptat 23514)%s\n', sqlstate, case when sqlstate = '23514' then '' else '  <-- RAU' end); end;
  insert into public.roluri_magazin (business_id, nume, permisiuni) values (v_popa_mag, 'Rol de proba al lui Popa', array['comenzi.vede']) returning id into v_rol_strain;
  begin insert into public.membri_magazin (business_id, user_id, rol_id) values (v_lumen, v_popa, v_rol_strain); r := r || E'2b. un membru a primit rolul altui magazin  <-- RAU\n';
  exception when others then r := r || format(E'2b. membru cu rolul altui magazin: refuzat %s (asteptat 23514)%s\n', sqlstate, case when sqlstate = '23514' then '' else '  <-- RAU' end); end;
  begin insert into public.roluri_magazin (business_id, nume, permisiuni) values (v_lumen, 'Rol cu o permisiune inventata', array['comenzi.vede', 'magazin.sterge']); r := r || E'2c. un rol a primit o permisiune inventata  <-- RAU\n';
  exception when others then r := r || format(E'2c. rol cu o permisiune inventata: refuzat %s (asteptat 23514)%s\n', sqlstate, case when sqlstate = '23514' then '' else '  <-- RAU' end); end;
  begin insert into public.roluri_magazin (nume, permisiuni) values ('Rol fara magazin si fara cheie', array['comenzi.vede']); r := r || E'2d. un rol fara magazin si fara cheie a fost primit  <-- RAU\n';
  exception when others then r := r || format(E'2d. rol fara magazin si fara cheie: refuzat %s (asteptat 23514)%s\n', sqlstate, case when sqlstate = '23514' then '' else '  <-- RAU' end); end;
  -- rolul propriu al Casei Lumen, mutat din greseala la alt magazin: omul care il are nu mai primeste nimic prin el
  update public.roluri_magazin set business_id = v_popa_mag where id = v_rol_propriu;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_propriu, 'role', 'authenticated')::text, true);
  select count(*) into n from privat.magazinele_membrului(array['statistici.vede']);
  select count(*) into n2 from public.site_analytics where business_id = v_lumen;
  execute 'reset role';
  r := r || format(E'2e. rolul mutat la alt magazin: magazine cu statistici.vede %s, randuri de statistici vazute %s (asteptat 0, 0)%s\n', n, n2, case when (n, n2) = (0, 0) then '' else '  <-- RAU' end);
  update public.roluri_magazin set business_id = v_lumen where id = v_rol_propriu;

  -- ═══ 3. tabelele echipei nu se scriu din browser ═══
  insert into public.invitatii_magazin (business_id, email, rol_id, amprenta_jeton, invitat_de, expira_la)
    values (v_lumen, 'invitat@exemplu.test', v_rol_admin, 'amprenta-de-proba-e6', v_robert, now() + interval '7 days');
  insert into public.jurnal_magazin (business_id, user_id, nume_om, actiune) values (v_lumen, v_robert, 'Robert', 'proba.e6');
  -- Cat ARE magazinul, numarat inainte de a lua rolul din browser: administratorul trebuie sa vada exact atat, si nimic
  -- din alte magazine. (Cifrele fixe „1 invitatie, 1 rand de jurnal” cadeau de indata ce magazinul avea un jurnal al lui.)
  select count(*) into v_membri_n from public.membri_magazin where business_id = v_lumen;
  select count(*) into v_invitatii_n from public.invitatii_magazin where business_id = v_lumen;
  select count(*) into v_jurnal_n from public.jurnal_magazin where business_id = v_lumen;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin update public.membri_magazin set stare = 'activ' where user_id = v_admin; r := r || E'3a. administratorul si-a putut scrie randul de membru  <-- RAU\n';
  exception when others then r := r || format(E'3a. administratorul isi scrie randul de membru: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin insert into public.membri_magazin (business_id, user_id, rol_id) values (v_lumen, v_popa, v_rol_admin); r := r || E'3b. administratorul a putut adauga un membru din browser  <-- RAU\n';
  exception when others then r := r || format(E'3b. administratorul adauga un membru din browser: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin update public.roluri_magazin set permisiuni = privat.permisiuni_cunoscute() where id = v_rol_propriu; r := r || E'3c. administratorul a putut rescrie un rol din browser  <-- RAU\n';
  exception when others then r := r || format(E'3c. administratorul rescrie un rol din browser: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  select count(*) into n from public.membri_magazin where business_id = v_lumen;
  select count(*) into n2 from public.invitatii_magazin where business_id = v_lumen;
  select count(*) into n3 from public.jurnal_magazin where business_id = v_lumen;
  r := r || format(E'3d. administratorul (echipa.vede, jurnal.vede) vede: %s membri, %s invitatii, %s randuri de jurnal (asteptat %s, %s, %s: cate are magazinul)%s\n', n, n2, n3, v_membri_n, v_invitatii_n, v_jurnal_n,
    case when (n, n2, n3) = (v_membri_n, v_invitatii_n, v_jurnal_n) and v_membri_n = 7 and v_invitatii_n >= 1 and v_jurnal_n >= 1 then '' else '  <-- RAU' end);
  select count(*) into n from public.jurnal_magazin where business_id <> v_lumen;
  select count(*) into n2 from public.invitatii_magazin where business_id <> v_lumen;
  r := r || format(E'3d2. ...si nimic din jurnalul ori invitatiile altor magazine: %s randuri de jurnal, %s invitatii (asteptat 0, 0)%s\n', n, n2, case when (n, n2) = (0, 0) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated')::text, true);
  select count(*), count(*) filter (where user_id <> v_manager) into n, n2 from public.membri_magazin;
  select count(*) into n3 from public.invitatii_magazin;
  r := r || format(E'3e. managerul (fara echipa.vede): randuri de membru vazute %s, dintre care ale altcuiva %s; invitatii %s (asteptat 1, 0, 0)%s\n', n, n2, n3, case when (n, n2, n3) = (1, 0, 0) then '' else '  <-- RAU' end);
  select count(*) into n from public.jurnal_magazin;
  select count(*) into n2 from public.roluri_magazin where business_id is null;
  select count(*) into n3 from public.roluri_magazin where business_id = v_lumen;
  r := r || format(E'3f. managerul: randuri de jurnal %s; roluri de sistem %s; roluri proprii ale Casei Lumen %s (asteptat 0, 5, 1)%s\n', n, n2, n3, case when (n, n2, n3) = (0, 5, 1) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n from public.membri_magazin where business_id = v_lumen;
  select count(*) into n2 from public.roluri_magazin where business_id = v_lumen;
  select count(*) into n3 from public.invitatii_magazin where business_id = v_lumen;
  r := r || format(E'3g. strainul vede din echipa Casei Lumen: %s membri, %s roluri proprii, %s invitatii (asteptat 0, 0, 0)%s\n', n, n2, n3, case when (n, n2, n3) = (0, 0, 0) then '' else '  <-- RAU' end);
  execute 'reset role';
  select count(*) into n from (values ('public.membri_magazin'), ('public.roluri_magazin'), ('public.invitatii_magazin'), ('public.jurnal_magazin')) x(tabel)
   where has_table_privilege('authenticated', x.tabel, 'INSERT') or has_table_privilege('authenticated', x.tabel, 'UPDATE') or has_table_privilege('authenticated', x.tabel, 'DELETE') or has_table_privilege('anon', x.tabel, 'SELECT');
  r := r || format(E'3h. tabele ale echipei pe care rolul din browser are vreun drept de scriere (sau vizitatorul, de citire): %s (asteptat 0)%s\n', n, case when n = 0 then '' else '  <-- RAU' end);

  -- ═══ 4. setarile magazinului: un membru schimba doar coloanele modulului lui (prin vedere, ca aplicatia) ═══
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated')::text, true);
  begin update public.store_settings set page_content = coalesce(page_content, '{}'::jsonb) || '{"proba_e6": 1}'::jsonb where business_id = v_lumen; get diagnostics n = row_count;
    execute 'reset role';
    select to_jsonb(s.page_content ? 'proba_e6') into strict v_dupa from (select page_content from privat.store_settings where business_id = v_lumen) s;
    execute 'set local role authenticated';
    r := r || format(E'4a. managerul schimba continutul paginilor: %s rand, ajuns in tabel: %s (asteptat 1, true)%s\n', n, v_dupa, case when n = 1 and v_dupa = 'true'::jsonb then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4a. managerul schimba continutul paginilor: REFUZAT %s, „%s”  <-- RAU\n', sqlstate, left(sqlerrm, 80)); end;
  execute 'reset role';
  select to_jsonb(abandoned_cart_enabled) into v_inainte from privat.store_settings where business_id = v_lumen;
  execute 'set local role authenticated';
  begin update public.store_settings set abandoned_cart_enabled = not abandoned_cart_enabled where business_id = v_lumen; get diagnostics n = row_count;
    execute 'reset role';
    select to_jsonb(abandoned_cart_enabled) into v_dupa from privat.store_settings where business_id = v_lumen;
    execute 'set local role authenticated';
    r := r || format(E'4b. managerul schimba recuperarea cosurilor: %s rand, in tabel %s -> %s (asteptat 1 si valori diferite)%s\n', n, v_inainte, v_dupa, case when n = 1 and v_inainte <> v_dupa then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4b. managerul porneste recuperarea cosurilor: REFUZAT %s  <-- RAU\n', sqlstate); end;
  begin update public.store_settings set smartbill_config = '{"token": "cheia-mea"}'::jsonb where business_id = v_lumen; r := r || E'4c. managerul a rescris cheia de la facturare  <-- RAU\n';
  exception when others then r := r || format(E'4c. managerul rescrie cheia de la facturare: refuzat %s, „%s” (asteptat 42501, cu numele coloanei)%s\n', sqlstate, left(sqlerrm, 70), case when sqlstate = '42501' and sqlerrm like '%smartbill_config%' then '' else '  <-- RAU' end); end;
  begin update public.store_settings set vat_rate = vat_rate + 1 where business_id = v_lumen; r := r || E'4d. managerul a schimbat cota de TVA  <-- RAU\n';
  exception when others then r := r || format(E'4d. managerul schimba cota de TVA: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin update public.store_settings set stripe_config = '{"account_id": "acct_al_meu"}'::jsonb where business_id = v_lumen; r := r || E'4e. managerul a schimbat contul in care intra banii  <-- RAU\n';
  exception when others then r := r || format(E'4e. managerul schimba contul Stripe in care intra banii: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin update public.store_settings set business_id = v_popa_mag where business_id = v_lumen; get diagnostics n = row_count;
    r := r || format(E'4f. managerul muta setarile la alt magazin: %s randuri  <-- RAU\n', n);
  exception when others then r := r || format(E'4f. managerul muta setarile la alt magazin: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin update public.store_settings set currency = currency where business_id = v_lumen; get diagnostics n = row_count;
    r := r || format(E'4g. o scriere care nu schimba nimic (toate coloanele trec prin vedere): %s rand (asteptat 1)%s\n', n, case when n = 1 then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4g. o scriere care nu schimba nimic: REFUZATA %s, „%s”  <-- RAU\n', sqlstate, left(sqlerrm, 90)); end;
  select smartbill_config ->> 'token' into t from public.store_settings where business_id = v_lumen;
  r := r || format(E'4h. cheia de facturare, citita de manager: %s... (asteptat criptata, „enc.v1.”)%s\n', left(coalesce(t, '(nimic)'), 7), case when t like 'enc.v1.%' then '' else '  <-- RAU' end);

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin update public.store_settings set smartbill_config = smartbill_config || '{"email": "altul@exemplu.test"}'::jsonb where business_id = v_lumen; get diagnostics n = row_count;
    execute 'reset role';
    select to_jsonb(smartbill_config ->> 'email') into v_dupa from privat.store_settings where business_id = v_lumen;
    execute 'set local role authenticated';
    r := r || format(E'4i. administratorul (integrari.administreaza) schimba setarile de facturare: %s rand, in tabel: %s (asteptat 1, "altul@exemplu.test")%s\n', n, v_dupa, case when n = 1 and v_dupa = '"altul@exemplu.test"'::jsonb then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4i. administratorul schimba setarile de facturare: REFUZAT %s  <-- RAU\n', sqlstate); end;
  select smartbill_config ->> 'token' into t from public.store_settings where business_id = v_lumen;
  r := r || format(E'4j. cheia de facturare, citita de administratorul membru: %s... (asteptat tot criptata)%s\n', left(coalesce(t, '(nimic)'), 7), case when t like 'enc.v1.%' then '' else '  <-- RAU' end);
  begin update public.store_settings set order_counter = order_counter + 100 where business_id = v_lumen; r := r || E'4k. administratorul membru a umblat la contorul de comenzi  <-- RAU\n';
  exception when others then r := r || format(E'4k. administratorul membru umbla la contorul de comenzi: refuzat %s (asteptat 42501: coloana e doar a proprietarului)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;

  perform set_config('request.jwt.claims', json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  begin update public.store_settings set vat_rate = vat_rate + 1 where business_id = v_lumen; r := r || E'4l. operatorul a schimbat cota de TVA  <-- RAU\n';
  exception when others then r := r || format(E'4l. operatorul schimba cota de TVA: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  begin perform public.next_order_number(v_lumen); r := r || E'4m. operatorul a putut chema din browser functia care urca numarul de comanda  <-- RAU\n';
  exception when others then r := r || format(E'4m. operatorul cheama din browser functia care urca numarul de comanda: refuzat %s (asteptat 42501: e doar a serverului)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  execute 'reset role';
  select to_jsonb(order_counter) into v_inainte from privat.store_settings where business_id = v_lumen;
  begin select public.next_order_number(v_lumen) into n;
    select to_jsonb(order_counter) into v_dupa from privat.store_settings where business_id = v_lumen;
    r := r || format(E'4m2. aceeasi functie chemata de server, cu identitatea operatorului inca in cerere: contorul %s -> %s (asteptat sa urce cu 1)%s\n', v_inainte, v_dupa, case when (v_dupa::text)::int = (v_inainte::text)::int + 1 then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4m2. functia de numar chemata de server: REFUZATA %s, „%s”  <-- RAU\n', sqlstate, left(sqlerrm, 80)); end;
  execute 'set local role authenticated';

  perform set_config('request.jwt.claims', json_build_object('sub', v_produse, 'role', 'authenticated')::text, true);
  execute 'reset role';
  select to_jsonb(md5(s.x::text)) into v_inainte from (select row(page_content, vat_rate, smartbill_config) as x from privat.store_settings where business_id = v_lumen) s;
  execute 'set local role authenticated';
  begin update public.store_settings set page_content = '{}'::jsonb, vat_rate = 99, smartbill_config = '{}'::jsonb where business_id = v_lumen; get diagnostics n = row_count;
  exception when others then n := -1; end;
  execute 'reset role';
  select to_jsonb(md5(s.x::text)) into v_dupa from (select row(page_content, vat_rate, smartbill_config) as x from privat.store_settings where business_id = v_lumen) s;
  execute 'set local role authenticated';
  r := r || format(E'4n. responsabilul de produse (nicio permisiune in setari) scrie in setari: vederea raporteaza %s rand, tabelul e %s (asteptat neschimbat)%s\n', n, case when v_inainte = v_dupa then 'neschimbat' else 'SCHIMBAT' end, case when v_inainte = v_dupa then '' else '  <-- RAU' end);
  select count(*) into n from public.store_settings where business_id = v_lumen;
  r := r || format(E'4o. ...dar le citeste, ca orice pagina a panoului: %s rand (asteptat 1)%s\n', n, case when n = 1 then '' else '  <-- RAU' end);

  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n from public.store_settings where business_id = v_lumen;
  begin update public.store_settings set page_content = '{}'::jsonb where business_id = v_lumen; get diagnostics n2 = row_count; exception when others then n2 := -1; end;
  execute 'reset role';
  select to_jsonb(md5(s.x::text)) into v_dupa from (select row(page_content, vat_rate, smartbill_config) as x from privat.store_settings where business_id = v_lumen) s;
  execute 'set local role authenticated';
  r := r || format(E'4p. strainul: setari citite %s, randuri raportate la scriere %s, tabelul e %s (asteptat 0, 0, neschimbat)%s\n', n, n2, case when v_inainte = v_dupa then 'neschimbat' else 'SCHIMBAT' end, case when (n, n2) = (0, 0) and v_inainte = v_dupa then '' else '  <-- RAU' end);

  perform set_config('request.jwt.claims', json_build_object('sub', v_robert, 'role', 'authenticated')::text, true);
  execute 'reset role';
  select to_jsonb(order_counter) into v_inainte from privat.store_settings where business_id = v_lumen;
  execute 'set local role authenticated';
  begin update public.store_settings set vat_rate = vat_rate, order_counter = order_counter + 1, smartbill_config = smartbill_config where business_id = v_lumen; get diagnostics n = row_count;
    execute 'reset role';
    select to_jsonb(order_counter) into v_dupa from privat.store_settings where business_id = v_lumen;
    execute 'set local role authenticated';
    r := r || format(E'4q. PROPRIETARUL scrie orice coloana, ca pana acum: %s rand, contorul %s -> %s (asteptat 1 si contorul urcat cu 1)%s\n', n, v_inainte, v_dupa, case when n = 1 and (v_dupa::text)::int = (v_inainte::text)::int + 1 then '' else '  <-- RAU' end);
  exception when others then r := r || format(E'4q. PROPRIETARUL scrie in setari: REFUZAT %s, „%s”  <-- RAU\n', sqlstate, left(sqlerrm, 80)); end;
  execute 'reset role';
  select smartbill_config ->> 'token' into t from public.store_settings where business_id = v_lumen;
  r := r || format(E'4r. cheia de facturare citita de server: %s (asteptat decriptata, deci NU „enc.v1.”)%s\n', case when t like 'enc.v1.%' then 'criptata' else 'in clar' end, case when t like 'enc.v1.%' then '  <-- RAU' else '' end);

  -- ═══ 5. magazinul nepublicat, abonamentul si catalogul vitrinei ═══
  update public.businesses set is_published = false where id = v_lumen;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  select count(*) into n from public.businesses where id = v_lumen;
  select count(*) into n2 from public.abonamente_magazin where business_id = v_lumen;
  begin update public.businesses set store_name = 'Rescris de un membru' where id = v_lumen; get diagnostics n3 = row_count; exception when others then n3 := -1; end;
  r := r || format(E'5a. operatorul, cu magazinul NEPUBLICAT: magazin vazut %s, abonament vazut %s, magazin modificat %s (asteptat 1, 1, 0)%s\n', n, n2, n3, case when (n, n2, n3) = (1, 1, 0) then '' else '  <-- RAU' end);
  j := public.catalog_pagina(v_lumen, '{}'::jsonb, 5, 0);
  r := r || format(E'5b. operatorul previzualizeaza catalogul magazinului nepublicat: %s produse (asteptat %s, cate are magazinul la vedere sau mai multe de 0)%s\n', coalesce(j ->> 'total', '(nimic)'), v_produse_n, case when coalesce((j ->> 'total')::int, 0) > 0 then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n from public.businesses where id = v_lumen;
  select count(*) into n2 from public.abonamente_magazin where business_id = v_lumen;
  j := public.catalog_pagina(v_lumen, '{}'::jsonb, 5, 0);
  r := r || format(E'5c. strainul, cu magazinul nepublicat: magazin vazut %s, abonament vazut %s, produse in catalog %s (asteptat 0, 0, 0)%s\n', n, n2, coalesce(j ->> 'total', '0'), case when (n, n2) = (0, 0) and coalesce((j ->> 'total')::int, 0) = 0 then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_suspendat, 'role', 'authenticated')::text, true);
  select count(*) into n from public.businesses where id = v_lumen;
  select count(*) into n2 from public.store_settings where business_id = v_lumen;
  select count(*) into n3 from public.orders where business_id = v_lumen;
  r := r || format(E'5d. administratorul SUSPENDAT: magazin vazut %s, setari %s, comenzi %s (asteptat 0, 0, 0)%s\n', n, n2, n3, case when (n, n2, n3) = (0, 0, 0) then '' else '  <-- RAU' end);
  execute 'reset role';
  update public.businesses set is_published = true where id = v_lumen;

  -- ═══ 6. notificarile si facturile magazinului ═══
  insert into public.notifications (user_id, business_id, title, message, type) values (v_robert, v_lumen, 'proba e6 magazin', 'mesaj', 'stoc');
  insert into public.notifications (user_id, business_id, title, message, type) values (v_robert, null, 'proba e6 cont', 'mesaj', 'platforma');
  insert into public.invoices
    select (jsonb_populate_record(null::public.invoices, to_jsonb(i) || jsonb_build_object('id', gen_random_uuid(), 'user_id', v_robert, 'business_id', v_lumen, 'stripe_invoice_id', 'proba_e6_factura'))).*
    from public.invoices i limit 1;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_produse, 'role', 'authenticated')::text, true);
  select count(*) filter (where title = 'proba e6 magazin'), count(*) filter (where title = 'proba e6 cont') into n, n2 from public.notifications;
  begin update public.notifications set is_read = true where title = 'proba e6 magazin'; get diagnostics n3 = row_count; exception when others then n3 := -1; end;
  r := r || format(E'6a. responsabilul de produse: notificarea magazinului vazuta %s, cea a contului proprietarului %s, „citita” scris pe ea %s (asteptat 1, 0, 0)%s\n', n, n2, n3, case when (n, n2, n3) = (1, 0, 0) then '' else '  <-- RAU' end);
  select count(*) into n from public.invoices where stripe_invoice_id = 'proba_e6_factura';
  r := r || format(E'6b. responsabilul de produse (fara abonament.vede) vede factura abonamentului: %s (asteptat 0)%s\n', n, case when n = 0 then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select count(*) into n from public.invoices where stripe_invoice_id = 'proba_e6_factura';
  select count(*) into n2 from public.invoices where business_id is distinct from v_lumen and user_id <> v_admin;
  r := r || format(E'6c. administratorul (abonament.vede): factura magazinului %s, facturi ale altora %s (asteptat 1, 0)%s\n', n, n2, case when (n, n2) = (1, 0) then '' else '  <-- RAU' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n from public.notifications where title like 'proba e6%';
  select count(*) into n2 from public.invoices where stripe_invoice_id = 'proba_e6_factura';
  r := r || format(E'6d. strainul: notificari ale Casei Lumen %s, facturi %s (asteptat 0, 0)%s\n', n, n2, case when (n, n2) = (0, 0) then '' else '  <-- RAU' end);
  execute 'reset role';

  -- ═══ 7. stergerea datelor unui client ═══
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated')::text, true);
  begin perform public.cont_rupe_legaturile(v_lumen, array[]::text[]); r := r || E'7a. managerul (fara clienti.sterge) a putut porni stergerea datelor unui client  <-- RAU\n';
  exception when others then r := r || format(E'7a. managerul (fara clienti.sterge) porneste stergerea datelor unui client: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin perform public.cont_rupe_legaturile(v_lumen, array[]::text[]); r := r || E'7b. administratorul (clienti.sterge) trece de verificare: da (asteptat da)\n';
  exception when others then r := r || format(E'7b. administratorul (clienti.sterge): REFUZAT %s, „%s”  <-- RAU\n', sqlstate, left(sqlerrm, 80)); end;
  begin perform public.cont_rupe_legaturile(v_popa_mag, array[]::text[]); r := r || E'7c. administratorul Casei Lumen a putut porni stergerea in magazinul lui Popa  <-- RAU\n';
  exception when others then r := r || format(E'7c. administratorul Casei Lumen, in magazinul lui Popa: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  execute 'reset role';

  -- ═══ 8. suspendarea si scoaterea au efect pe loc ═══
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_agent, 'role', 'authenticated')::text, true);
  select count(*) into n from public.orders where business_id = v_lumen;
  execute 'reset role';
  update public.membri_magazin set stare = 'suspendat' where business_id = v_lumen and user_id = v_agent;
  execute 'set local role authenticated';
  select count(*) into n2 from public.orders where business_id = v_lumen;
  select count(*) into n3 from public.orders where business_id = v_popa_mag;
  execute 'reset role';
  r := r || format(E'8a. Radu, comenzi vazute in Casa Lumen: %s inainte, %s dupa suspendare; la Popa, unde a ramas operator: %s (asteptat %s, 0, mai mult de 0)%s\n', n, n2, n3, v_comenzi, case when n = v_comenzi and n2 = 0 and n3 > 0 then '' else '  <-- RAU' end);
  -- scoaterea: randul managerului trece pe contul strainului (fara nicio comanda de stergere)
  update public.membri_magazin set user_id = v_popa where business_id = v_lumen and user_id = v_manager;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated')::text, true);
  select count(*) into n from public.orders where business_id = v_lumen;
  select count(*) into n2 from public.businesses where id = v_lumen and not is_published;
  perform set_config('request.jwt.claims', json_build_object('sub', v_popa, 'role', 'authenticated')::text, true);
  select count(*) into n3 from public.orders where business_id = v_lumen;
  execute 'reset role';
  r := r || format(E'8b. randul de manager mutat pe alt cont: fostul manager vede %s comenzi, noul manager vede %s (asteptat 0, %s)%s\n', n, n3, v_comenzi, case when n = 0 and n3 = v_comenzi then '' else '  <-- RAU' end);

  -- ═══ 9. un membru nu ajunge la alt magazin; scrierile lui sunt cele ale rolului ═══
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  select count(*) into n from public.orders where business_id = v_popa_mag;
  begin update public.orders set status = status where business_id = v_popa_mag; get diagnostics n2 = row_count; exception when others then n2 := -1; end;
  r := r || format(E'9a. operatorul Casei Lumen, in magazinul lui Popa: comenzi vazute %s, modificate %s (asteptat 0, 0)%s\n', n, n2, case when (n, n2) = (0, 0) then '' else '  <-- RAU' end);
  select count(*) into n from public.orders where business_id = v_lumen;
  begin update public.orders set status = status where business_id = v_lumen; get diagnostics n2 = row_count; exception when others then n2 := -1; end;
  begin update public.products set name = name where business_id = v_lumen; get diagnostics n3 = row_count; exception when others then n3 := -1; end;
  r := r || format(E'9b. operatorul, in Casa Lumen: comenzi vazute %s, modificate %s, produse modificate %s (asteptat %s, %s, 0)%s\n', n, n2, n3, v_comenzi, v_comenzi, case when n = v_comenzi and n2 = v_comenzi and n3 = 0 then '' else '  <-- RAU' end);
  begin update public.orders set business_id = v_popa_mag where business_id = v_lumen; get diagnostics n = row_count;
    r := r || format(E'9c. operatorul muta comenzile Casei Lumen in magazinul lui Popa: %s randuri  <-- RAU\n', n);
  exception when others then r := r || format(E'9c. operatorul muta comenzile Casei Lumen in alt magazin: refuzat %s (asteptat 42501)%s\n', sqlstate, case when sqlstate = '42501' then '' else '  <-- RAU' end); end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_produse, 'role', 'authenticated')::text, true);
  select count(*) into n from public.orders where business_id = v_lumen;
  select count(*) into n2 from public.customers where business_id = v_lumen;
  begin update public.products set name = name where business_id = v_lumen; get diagnostics n3 = row_count; exception when others then n3 := -1; end;
  r := r || format(E'9d. responsabilul de produse: comenzi vazute %s, clienti vazuti %s, produse modificate %s (asteptat 0, 0, %s)%s\n', n, n2, n3, v_produse_n, case when (n, n2) = (0, 0) and n3 = v_produse_n then '' else '  <-- RAU' end);
  execute 'reset role';
  select count(*) into n from pg_policies where tablename in ('orders', 'customers', 'businesses', 'abonamente_magazin') and policyname in ('membri_adauga', 'membri_sterg');
  r := r || format(E'9e. reguli care ar lasa un membru sa adauge sau sa stearga, din browser, comenzi, clienti, magazine sau abonamente: %s (asteptat 0)%s\n', n, case when n = 0 then '' else '  <-- RAU' end);

  r := r || format(E'\nRANDURI CU „RAU”: %s\n', (length(r) - length(replace(r, '<-- RAU', ''))) / length('<-- RAU'));
  raise exception using errcode = 'PRB06', message = r;
exception when sqlstate 'PRB06' then
  return sqlerrm;
end;
end $proba$;

revoke all on function proba.roluri() from public, anon, authenticated;
