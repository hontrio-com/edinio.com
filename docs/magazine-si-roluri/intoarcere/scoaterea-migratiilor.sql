-- DRUMUL DE INTOARCERE al celor patru migratii ale lucrarii „un cont, mai multe magazine + echipa si roluri”
-- (docs/magazine-si-roluri/PLAN.md, capitolul 10: „fiecare pas are drumul lui de intoarcere, scris si probat”).
--
-- ⚠⚠ NU SE RULEAZA LA LANSARE. E iesirea de ULTIMA instanta: scoate din baza tot ce au adaugat migratiile A4, A3, A2 si
-- A1 si o aduce la schema de dinaintea lor. Iesirile obisnuite sunt altele si NU sterg nimic:
--   - abonamentul (A1): variabila `ABONAMENT_DE_PE_CONT=1` in Vercel; citirile se intorc la cont;
--   - datele pe magazin (A2): se intoarce deploy-ul; coloanele noi raman, goale ori scrise, fara sa incurce codul vechi;
--   - rolurile (A3): FRANA DE URGENTA din registru (toate regulile `membri_*` puse pe „fals”), care inchide pe loc
--     accesul tuturor membrilor fara sa scoata nimic;
--   - echipa (A4): doar trei functii; codul vechi nu le cheama.
--
-- ⚠⚠ CE SE PIERDE, fara cale de intoarcere, odata rulat:
--   - A3: echipele (membrii, rolurile proprii, invitatiile) si jurnalul fiecarui magazin;
--   - A2: pe ce magazin era fiecare notificare, factura si urma de e-mail automat; cand si-a vazut fiecare om comenzile;
--   - A1: abonamentele PE MAGAZIN. Cele platite dupa lansare pentru al doilea magazin al unui cont exista DOAR aici
--     (pe cont se oglindeste numai abonamentul celui mai vechi magazin). Scoaterea lui A1 dupa ce cineva a platit asa
--     lasa un magazin platit fara plan. Inainte de ea: `select * from privat.compara_abonamentele();` trebuie sa fie gol.
--   De aceea, dupa lansare, sectiunile A2 si A1 se ruleaza numai impreuna cu el si numai dupa o copie a tabelelor.
--
-- CUM SE FOLOSESTE: sectiunile sunt in ordinea in care se ruleaza (invers fata de migratii). Te poti opri dupa oricare:
-- baza ramane intr-o stare prin care a mai trecut (cu A1-A3, cu A1-A2, cu A1, fara niciuna). Fiecare sectiune se poate
-- rula de mai multe ori. Dupa sectiunea A2 se ruleaza din nou fisierul migratiei A1 (se poate rula oricand): el pune la
-- loc versiunea lui a functiei `privat.revendica_abonamentul_in_asteptare`, pe care A2 a inlocuit-o.
--
-- PROBAT (30.11.2026) pe o baza ridicata din `migrations/000-schema-baseline.sql`, cu cele patru migratii rulate in
-- ordine: dupa fiecare sectiune, inventarul bazei (coloane, functii cu drepturile lor, declansatoare, indexuri,
-- constrangeri, reguli, drepturi pe tabele, secvente, vederi) e IDENTIC cu cel de dinaintea migratiei scoase, iar dupa
-- ultima, cu schema de referinta. Apoi migratiile au fost rulate din nou, cu acelasi rezultat ca prima oara.
-- Pe baza demo NU s-a rulat: acolo migratiile trebuie sa ramana, iar comenzile de stergere cer confirmarea lui.
--
-- INDREPTARILE DE DUPA LANSARE (`migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql`, 01.12.2026) nu au o
-- sectiune a lor: nu adauga nimic, doar inlocuiesc corpul a doua functii ale migratiei A4
-- (`aduce_planul_contului_la_zi` si `muta_proprietatea_magazinului`), pe care sectiunea A4 de mai jos le scoate oricum.
-- Ca sa revii DOAR la versiunile de dinaintea indreptarilor, rulezi din nou fisierul migratiei A4 (se poate rula
-- oricand). Si invers: daca fisierul A4 se ruleaza din nou din alt motiv, indreptarile se pun la loc dupa el.
-- Probat cu `repetitie-indreptari.mjs`, de langa acest fisier.
--
-- A DOUA MIGRATIE DE INDREPTARI (`migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql`, 01.12.2026) are
-- sectiunea ei, prima de mai jos (A6): nu adauga nimic, dar schimba trei legaturi si trei coloane pe tabele care
-- existau dinainte, deci intoarcerea ei nu vine de la sine odata cu celelalte. E SINGURA sectiune care se poate rula
-- si singura, fara celelalte: nu pierde nimic si nu atarna de A1-A4. ⚠ Dupa ea, stergerea contului unui om sterge din
-- nou din magazin fisierele, importurile si sursele de stoc scrise de el: de aceea se ruleaza numai daca si codul se
-- intoarce la cel de dinaintea lansarii (un singur om pe magazin).
-- Probata cu `repetitie-randurile-magazinului.mjs`, de langa acest fisier.

-- ═══ SCOATEREA A6 (randurile magazinului nu pleaca cu omul: trei legaturi, trei coloane) ═══

-- Un rand ramas intre timp fara autor (omul care l-a scris si-a sters contul) il primeste pe proprietarul de ACUM al
-- magazinului: altfel coloana n-ar putea redeveni obligatorie. Nimic nu se sterge.
update public.media_library m set user_id = b.user_id from public.businesses b where b.id = m.business_id and m.user_id is null;
update public.product_imports i set user_id = b.user_id from public.businesses b where b.id = i.business_id and i.user_id is null;
update public.stock_feed_sources s set user_id = b.user_id from public.businesses b where b.id = s.business_id and s.user_id is null;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'media_library_user_id_fkey'
              and conrelid = 'public.media_library'::regclass and confdeltype <> 'c') then
    alter table public.media_library drop constraint media_library_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'media_library_user_id_fkey'
                  and conrelid = 'public.media_library'::regclass) then
    alter table public.media_library add constraint media_library_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;

  if exists (select 1 from pg_constraint where conname = 'product_imports_user_id_fkey'
              and conrelid = 'public.product_imports'::regclass and confdeltype <> 'c') then
    alter table public.product_imports drop constraint product_imports_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'product_imports_user_id_fkey'
                  and conrelid = 'public.product_imports'::regclass) then
    alter table public.product_imports add constraint product_imports_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;

  if exists (select 1 from pg_constraint where conname = 'stock_feed_sources_user_id_fkey'
              and conrelid = 'public.stock_feed_sources'::regclass and confdeltype <> 'c') then
    alter table public.stock_feed_sources drop constraint stock_feed_sources_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stock_feed_sources_user_id_fkey'
                  and conrelid = 'public.stock_feed_sources'::regclass) then
    alter table public.stock_feed_sources add constraint stock_feed_sources_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;
end $$;

alter table public.media_library alter column user_id set not null;
alter table public.product_imports alter column user_id set not null;
alter table public.stock_feed_sources alter column user_id set not null;

notify pgrst, 'reload schema';

-- ═══ SCOATEREA A4 (echipa in interfata: trei functii) ═══

drop function if exists public.accepta_invitatia_in_echipa(text, uuid, text);
drop function if exists public.muta_proprietatea_magazinului(uuid, uuid, uuid);
drop function if exists public.aduce_planul_contului_la_zi(uuid);

notify pgrst, 'reload schema';

-- ═══ SCOATEREA A3 (rolurile in baza) ═══

-- 1. Cele patru functii cu drepturi depline isi pierd randul pentru membri. Ca la punerea lui: se schimba doar randul
--    acela din corpul de ACUM al functiei; daca nu apare exact o data, sectiunea se opreste fara sa fi schimbat nimic.
do $$
declare
  f record;
  v_def text;
begin
  for f in
    select * from (values
      ('public.catalog_cauta(uuid, text[], jsonb, integer)',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))',
       '(b.is_published or b.user_id = auth.uid())'),
      ('public.catalog_pagina(uuid, jsonb, integer, integer)',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))',
       '(b.is_published or b.user_id = auth.uid())'),
      ('public.catalog_randuri(uuid, jsonb)',
       '(b.is_published or b.user_id = auth.uid() or b.id in (select privat.magazinele_in_care_sunt_membru()))',
       '(b.is_published or b.user_id = auth.uid())'),
      ('public.cont_rupe_legaturile(uuid, text[])',
       E'\n    ' || 'or bid in (select privat.magazinele_membrului(array[''clienti.sterge'']))',
       '')
    ) as x(functie, cu_membri, fara_membri)
  loop
    v_def := pg_get_functiondef(f.functie::regprocedure);
    if position(f.cu_membri in v_def) = 0 then
      continue; -- deja fara randul membrilor
    end if;
    if (length(v_def) - length(replace(v_def, f.cu_membri, ''))) / length(f.cu_membri) <> 1 then
      raise exception 'randul membrilor nu apare o singura data in %', f.functie;
    end if;
    execute replace(v_def, f.cu_membri, f.fara_membri);
  end loop;
end $$;

-- 2. Regulile membrilor, de pe toate tabelele (120). Ale proprietarului nu se ating: au alte nume.
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname from pg_policies
     where policyname in ('membri_citesc', 'membri_adauga', 'membri_modifica', 'membri_sterg')
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;

-- 3. Paza coloanelor din setari, pentru scrierile membrilor.
drop trigger if exists paza_coloanelor_membri on privat.store_settings;

-- 4. Tabelele echipei, cu regulile, declansatoarele si indexurile lor. Intai cele care arata spre roluri.
drop table if exists public.invitatii_magazin;
drop table if exists public.membri_magazin;
drop table if exists public.jurnal_magazin;
drop table if exists public.roluri_magazin;

-- 5. Coloana clopotelului pentru membri. (Tabelul `stare_membru` e al migratiei A2.)
alter table if exists public.stare_membru drop column if exists notificari_vazute_la;

-- 6. Functiile adaugate, dupa ce nimic nu le mai foloseste.
drop function if exists privat.magazinele_membrului(text[]);
drop function if exists privat.magazinele_in_care_sunt_membru();
drop function if exists privat.magazinele_mele(text[]);
drop function if exists privat.membru_valid();
drop function if exists privat.rol_cu_permisiuni_cunoscute();
drop function if exists privat.setari_pazeste_coloanele();
drop function if exists privat.setari_permisiunile_coloanei(text);
drop function if exists privat.permisiuni_cunoscute();
drop function if exists privat.pune_regula_membri(regclass, text, text);
drop function if exists privat.pune_regula(regclass, text, text, text);

notify pgrst, 'reload schema';

-- ═══ SCOATEREA A2 (datele pe magazin) ═══

-- ⚠ Redeschide ce a inchis migratia: din browser, omul isi poate rescrie iar ORICE coloana a propriilor notificari,
-- nu doar `is_read`. Asa era inainte de ea.
revoke update (is_read) on table public.notifications from authenticated;
grant update on table public.notifications to anon;
grant update on table public.notifications to authenticated;

drop function if exists privat.pune_magazinul_pe_datele_contului();
drop table if exists public.stare_membru;

-- Coloanele pleaca impreuna cu indexurile si cu cheile lor straine.
alter table public.notifications drop column if exists business_id;
alter table public.invoices drop column if exists business_id;
alter table public.email_automations drop column if exists business_id;

notify pgrst, 'reload schema';

-- ⚠ DUPA sectiunea asta: se ruleaza din nou fisierul migratiei A1 (`2027-02-15-abonament-pe-magazin.sql`), ca functia
-- `privat.revendica_abonamentul_in_asteptare` sa revina la versiunea lui (cea de aici mai scrie si in `invoices.business_id`,
-- care tocmai a disparut: un magazin nou creat cu ea ar cadea la inserare).

-- ═══ SCOATEREA A1 (abonamentul pe magazin) ═══

-- ⚠⚠ Vezi antetul: dupa lansare, abonamentele platite pentru al doilea magazin al unui cont exista DOAR in tabelul asta.
drop trigger if exists businesses_revendica_abonamentul on public.businesses;
drop table if exists public.abonamente_magazin;
drop function if exists privat.revendica_abonamentul_in_asteptare();
drop function if exists privat.abonament_nascut_in_asteptare();
drop function if exists privat.copiaza_abonamentele_de_pe_cont();
drop function if exists privat.compara_abonamentele();

notify pgrst, 'reload schema';
