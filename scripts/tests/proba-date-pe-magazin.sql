-- Proba, PE BAZA, a datelor trecute de pe cont pe magazin (etapa E4 din docs/magazine-si-roluri/PLAN.md).
--
-- Ce verifica, cu roluri adevarate (`authenticated`, `anon`), nu cu clientul de serviciu:
--   1-3. `stare_membru`: omul isi CITESTE doar randurile lui; din browser nu se poate scrie si nu se poate porni
--        completarea; anonimul nu citeste nimic;
--   4.   notificarile: din browser se poate schimba DOAR `is_read`, nu si magazinul, titlul sau mesajul;
--   5.   magazinul nou isi ia, odata cu abonamentul care il astepta, si facturile de abonament fara magazin (nu si pe
--        cele de domeniu); un magazin creat fara abonament in asteptare nu ia nimic;
--   6.   completarea: omul cu UN magazin primeste magazinul pe randurile lui; cel cu doua, nu; mesajele platformei si
--        e-mailurile trimise inaintea magazinului raman ale contului; a doua rulare nu mai schimba nimic;
--   7.   urma e-mailurilor: aceeasi cheie pe acelasi magazin nu se scrie de doua ori; pe magazine diferite, da;
--   8.   ce se intampla cu randurile la stergerea magazinului (din definitia legaturilor, fara nicio stergere).
--
-- ⚠ NU LASA NIMIC SCRIS: totul ruleaza intr-un bloc care se incheie MEREU cu o exceptie (`PRB04`), deci tranzactia
-- se intoarce. Raportul e chiar textul exceptiei. Un rand cu „RAU” inseamna paza cazuta.
--
-- ⚠ Fara nicio comanda de stergere: conectorul bazei cere confirmarea omului pentru ele, iar proba trebuie sa poata
-- rula si cand el nu e de fata. Dreptul de stergere se citeste din privilegii, nu se incearca.
--
-- ⚠ Identificatorii sunt ai bazei DEMO (`krycmubsiojipwslxrka`): contul cu doua magazine (Casa Lumen si Outlet),
-- contul lui Popa cu magazinul lui si contul Ioanei (fara magazin). Pe alta baza se schimba valorile de sus.

do $proba$
declare
  v_robert uuid := 'de000000-0001-4000-8000-000000000001';
  v_lumen uuid := 'de000000-0002-4000-8000-000000000001';
  v_outlet uuid := 'de000000-0002-4000-8000-0000000000a1';
  v_popa uuid := 'de000000-0001-4000-8000-000000000004';
  v_popa_mag uuid := 'de000000-0002-4000-8000-000000000004';
  v_ioana uuid := 'de000000-0001-4000-8000-000000000009';
  r text := '';
  n int; n2 int; t text; v_nou uuid; v_nou2 uuid; v_rand uuid; v_notif uuid;
  c record;
begin
  -- pregatire (ca serviciu): cate o stare pentru Popa si pentru Robert, o notificare a lui Robert
  insert into public.stare_membru (user_id, business_id, comenzi_vazute_la) values (v_popa, v_popa_mag, now())
    on conflict (user_id, business_id) do update set comenzi_vazute_la = excluded.comenzi_vazute_la;
  insert into public.stare_membru (user_id, business_id, comenzi_vazute_la) values (v_robert, v_lumen, now())
    on conflict (user_id, business_id) do update set comenzi_vazute_la = excluded.comenzi_vazute_la;
  insert into public.notifications (user_id, business_id, title, message, type) values (v_robert, v_lumen, 'proba e4', 'mesaj', 'stoc') returning id into v_notif;

  -- 1. omul isi vede doar starile lui
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_robert, 'role', 'authenticated')::text, true);
  select count(*), count(*) filter (where user_id <> v_robert) into n, n2 from public.stare_membru;
  r := r || format(E'1. Robert vede %s stari, dintre care ale altcuiva: %s (asteptat: cel putin 1 si 0)\n', n, n2);

  -- 2. din browser nu se scrie
  begin insert into public.stare_membru (user_id, business_id, comenzi_vazute_la) values (v_robert, v_popa_mag, now()); r := r || E'2a. INSERT din browser A TRECUT (RAU)\n';
  exception when others then r := r || format(E'2a. INSERT din browser refuzat: %s\n', sqlstate); end;
  begin update public.stare_membru set comenzi_vazute_la = now() - interval '9 years' where user_id = v_robert; get diagnostics n = row_count; r := r || format(E'2b. UPDATE din browser: %s randuri schimbate (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'2b. UPDATE din browser refuzat: %s\n', sqlstate); end;
  begin perform privat.pune_magazinul_pe_datele_contului(); r := r || E'2d. completarea chemata din browser A TRECUT (RAU)\n';
  exception when others then r := r || format(E'2d. completarea chemata din browser refuzata: %s\n', sqlstate); end;

  -- 4. notificarile: din browser doar `is_read`
  begin update public.notifications set is_read = true where id = v_notif; get diagnostics n = row_count; r := r || format(E'4a. marcarea ca citita din browser: %s rand (asteptat 1)\n', n);
  exception when others then r := r || format(E'4a. marcarea ca citita din browser REFUZATA: %s (RAU)\n', sqlstate); end;
  begin update public.notifications set business_id = v_popa_mag where id = v_notif; get diagnostics n = row_count; r := r || format(E'4b. mutarea notificarii in magazinul altcuiva: %s randuri (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'4b. mutarea notificarii in magazinul altcuiva refuzata: %s\n', sqlstate); end;
  begin update public.notifications set title = 'rescris', message = 'rescris' where id = v_notif; get diagnostics n = row_count; r := r || format(E'4c. rescrierea titlului si a mesajului: %s randuri (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'4c. rescrierea titlului si a mesajului refuzata: %s\n', sqlstate); end;
  begin insert into public.notifications (user_id, business_id, title, message, type) values (v_robert, v_lumen, 'din browser', 'x', 'stoc'); r := r || E'4d. INSERT de notificare din browser A TRECUT (RAU)\n';
  exception when others then r := r || format(E'4d. INSERT de notificare din browser refuzat: %s\n', sqlstate); end;
  select count(*) into n from public.notifications where user_id <> v_robert;
  r := r || format(E'4e. notificari ale altcuiva vazute de Robert: %s (asteptat 0)\n', n);
  select count(*) into n from public.invoices where user_id <> v_robert;
  r := r || format(E'4f. facturi ale altcuiva vazute de Robert: %s (asteptat 0)\n', n);
  begin update public.invoices set business_id = v_outlet where user_id = v_robert; get diagnostics n = row_count; r := r || format(E'4g. mutarea unei facturi din browser: %s randuri (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'4g. mutarea unei facturi din browser refuzata: %s\n', sqlstate); end;
  begin select count(*) into n from public.email_automations; r := r || format(E'4h. urma e-mailurilor citita din browser: %s randuri (asteptat 0)\n', n);
  exception when others then r := r || format(E'4h. urma e-mailurilor citita din browser refuzata: %s\n', sqlstate); end;
  execute 'reset role';
  r := r || format(E'2c. dreptul de DELETE al rolului din browser pe stare_membru: %s (asteptat f)\n', has_table_privilege('authenticated', 'public.stare_membru', 'DELETE'));
  r := r || format(E'4i. dreptul de UPDATE pe coloane la notificari (browser): is_read=%s, business_id=%s, title=%s (asteptat t, f, f)\n',
    has_column_privilege('authenticated', 'public.notifications', 'is_read', 'UPDATE'),
    has_column_privilege('authenticated', 'public.notifications', 'business_id', 'UPDATE'),
    has_column_privilege('authenticated', 'public.notifications', 'title', 'UPDATE'));

  -- 3. anonimul nu citeste
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin select count(*) into n from public.stare_membru; r := r || format(E'3. anonim: citeste %s stari (RAU daca > 0)\n', n);
  exception when others then r := r || format(E'3. anonim refuzat: %s\n', sqlstate); end;
  execute 'reset role';

  -- 5. magazinul nou isi ia abonamentul si facturile lui
  insert into public.abonamente_magazin (cont_in_asteptare, plan, plan_expires_at, stripe_subscription_id, sursa)
    values (v_ioana, 'basic', now() + interval '20 days', 'sub_proba_e4', 'stripe') returning id into v_rand;
  insert into public.invoices (user_id, plan, amount, status, stripe_invoice_id) values (v_ioana, 'basic', 99, 'paid', 'in_proba_e4_abonament');
  insert into public.invoices (user_id, plan, amount, status, stripe_invoice_id) values (v_ioana, 'domain', 60, 'paid', 'in_proba_e4_domeniu');
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_ioana, 'role', 'authenticated')::text, true);
  insert into public.businesses (user_id, type, slug, business_name, phone, primary_color) values (v_ioana, 'ministore', 'proba-facturi-e4', 'Proba facturi', '0700000000', '#112233') returning id into v_nou;
  execute 'reset role';
  select count(*) into n from public.abonamente_magazin where id = v_rand and business_id = v_nou;
  r := r || format(E'5a. magazinul nou si-a luat abonamentul: %s (asteptat 1)\n', n);
  select count(*) into n from public.invoices where stripe_invoice_id = 'in_proba_e4_abonament' and business_id = v_nou;
  r := r || format(E'5b. factura abonamentului a primit magazinul: %s (asteptat 1)\n', n);
  select count(*) into n from public.invoices where stripe_invoice_id = 'in_proba_e4_domeniu' and business_id is null;
  r := r || format(E'5c. factura de domeniu a ramas fara magazin: %s (asteptat 1)\n', n);
  -- un al doilea magazin, fara abonament care sa-l astepte, nu ia nicio factura
  insert into public.invoices (user_id, plan, amount, status, stripe_invoice_id) values (v_ioana, 'basic', 99, 'paid', 'in_proba_e4_ulterioara');
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_ioana, 'role', 'authenticated')::text, true);
  insert into public.businesses (user_id, type, slug, business_name, phone, primary_color) values (v_ioana, 'ministore', 'proba-facturi-e4-doi', 'Proba facturi doi', '0700000000', '#112233') returning id into v_nou2;
  execute 'reset role';
  select count(*) into n from public.invoices where stripe_invoice_id = 'in_proba_e4_ulterioara' and business_id is null;
  r := r || format(E'5d. magazinul fara abonament in asteptare n-a luat factura straina: %s (asteptat 1)\n', n);

  -- 6. completarea
  insert into public.notifications (user_id, title, message, type) values
    (v_popa, 'proba e4 completare', 'x', 'stoc'), (v_popa, 'proba e4 anunt', 'x', 'broadcast'), (v_robert, 'proba e4 completare', 'x', 'stoc');
  insert into public.invoices (user_id, plan, amount, status, stripe_invoice_id) values
    (v_popa, 'basic', 99, 'paid', 'in_proba_e4_popa'), (v_robert, 'ultra', 499, 'paid', 'in_proba_e4_robert');
  insert into public.email_automations (user_id, email_key, sent_at) values
    (v_popa, 'proba_e4_dupa_magazin', now()),
    (v_popa, 'proba_e4_inainte_de_magazin', (select created_at - interval '1 day' from public.businesses where id = v_popa_mag)),
    (v_robert, 'proba_e4_doua_magazine', now());
  perform privat.pune_magazinul_pe_datele_contului();
  select count(*) into n from public.notifications where user_id = v_popa and title = 'proba e4 completare' and business_id = v_popa_mag;
  select count(*) into n2 from public.notifications where user_id = v_popa and title = 'proba e4 anunt' and business_id is null;
  r := r || format(E'6a. notificarea omului cu un magazin a primit magazinul: %s; mesajul platformei a ramas al contului: %s (asteptat 1 si 1)\n', n, n2);
  select count(*) into n from public.notifications where user_id = v_robert and title = 'proba e4 completare' and business_id is null;
  r := r || format(E'6b. notificarea omului cu doua magazine a ramas a contului: %s (asteptat 1)\n', n);
  select count(*) into n from public.invoices where stripe_invoice_id = 'in_proba_e4_popa' and business_id = v_popa_mag;
  select count(*) into n2 from public.invoices where stripe_invoice_id = 'in_proba_e4_robert' and business_id is null;
  r := r || format(E'6c. factura omului cu un magazin a primit magazinul: %s; a celui cu doua a ramas a contului: %s (asteptat 1 si 1)\n', n, n2);
  select count(*) into n from public.email_automations where user_id = v_popa and email_key = 'proba_e4_dupa_magazin' and business_id = v_popa_mag;
  select count(*) into n2 from public.email_automations where user_id = v_popa and email_key = 'proba_e4_inainte_de_magazin' and business_id is null;
  r := r || format(E'6d. e-mailul de dupa magazin a primit magazinul: %s; cel dinaintea magazinului a ramas al contului: %s (asteptat 1 si 1)\n', n, n2);
  select count(*) into n from public.email_automations where user_id = v_robert and email_key = 'proba_e4_doua_magazine' and business_id is null;
  r := r || format(E'6e. e-mailul omului cu doua magazine a ramas al contului: %s (asteptat 1)\n', n);
  select * into c from privat.pune_magazinul_pe_datele_contului();
  r := r || format(E'6f. a doua rulare a completarii: notificari %s, facturi %s, e-mailuri %s, stari %s (asteptat 0, 0, 0, 0)\n', c.notificari, c.facturi, c.emailuri, c.stari);
  select count(*) into n from public.stare_membru s join public.users_profile p on p.id = s.user_id where p.orders_seen_at is not null;
  select count(*) into n2 from public.businesses b join public.users_profile p on p.id = b.user_id where p.orders_seen_at is not null;
  r := r || format(E'6g. stari pentru magazinele oamenilor care si-au vazut comenzile: %s din %s (asteptat egale)\n', n, n2);

  -- 7. urma e-mailurilor
  insert into public.email_automations (user_id, business_id, email_key) values (v_robert, v_lumen, 'proba_e4_cheie#' || v_lumen);
  begin insert into public.email_automations (user_id, business_id, email_key) values (v_robert, v_outlet, 'proba_e4_cheie#' || v_outlet); r := r || E'7a. aceeasi cheie pe al doilea magazin: scrisa\n';
  exception when others then r := r || format(E'7a. aceeasi cheie pe al doilea magazin REFUZATA: %s (RAU)\n', sqlstate); end;
  begin insert into public.email_automations (user_id, business_id, email_key) values (v_robert, v_lumen, 'proba_e4_cheie#' || v_lumen); r := r || E'7b. aceeasi cheie pe acelasi magazin, a doua oara: A TRECUT (RAU)\n';
  exception when unique_violation then r := r || E'7b. aceeasi cheie pe acelasi magazin, a doua oara: refuzata (23505)\n'; end;
  begin insert into public.email_automations (user_id, email_key) values (v_robert, 'proba_e4_doua_magazine'); r := r || E'7c. aceeasi cheie de cont, a doua oara: A TRECUT (RAU)\n';
  exception when unique_violation then r := r || E'7c. aceeasi cheie de cont, a doua oara: refuzata (23505)\n'; end;

  -- 8. legaturile cu magazinul si cu omul (c = se sterg odata cu el, n = raman fara magazin)
  select string_agg(conname::text || '=' || confdeltype::text, ', ' order by conname) into t from pg_constraint
   where conname in ('notifications_business_id_fkey', 'invoices_business_id_fkey', 'email_automations_business_id_fkey',
                     'stare_membru_business_id_fkey', 'stare_membru_user_id_fkey');
  r := r || format(E'8. legaturi: %s\n   (asteptat: email_automations=c, invoices=n, notifications=c, stare_membru_business=c, stare_membru_user=c)\n', t);

  raise exception E'PRB04 nimic nu ramane scris\n%', r;
end $proba$;
