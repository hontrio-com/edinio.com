-- Randurile magazinului nu pleaca odata cu omul care le-a scris (indreptari dupa lansarea lucrarii „magazine si
-- roluri”) - 01.12.2026.
--
-- Trei tabele tin randurile unui MAGAZIN si pe numele omului care le-a scris, cu `user_id` obligatoriu si
-- `on delete cascade` spre `auth.users`:
--   - `media_library`       cine a incarcat fisierul in biblioteca media;
--   - `product_imports`     cine a pornit importul (odata cu el pleaca si `product_import_rows`);
--   - `stock_feed_sources`  cine a configurat sursa de stoc.
-- Cat timp un magazin avea un singur om, acela era proprietarul, iar stergerea contului lui stergea oricum magazinul.
-- De la lansare nu mai e asa:
--   - dupa o MUTARE DE PROPRIETATE randurile raman pe numele fostului proprietar. Daca el isi sterge contul (mesajul
--     de la stergerea contului chiar asta il indeamna: „muta proprietatea, apoi sterge contul”), magazinul ramane fara
--     biblioteca media, fara istoricul importurilor si fara sursele de stoc. Gasit la prima mutare din productie:
--     297 de fisiere si 8 importuri ale celor doua magazine mutate stateau pe conturile vechi;
--   - un MEMBRU al echipei care incarca fisiere ori importa produse le scrie pe numele lui; contul lui sters le-ar lua
--     din magazin.
-- Nicio regula a bazei nu citeste coloana, iar codul nu hotaraste nimic dupa ea: spune doar cine a scris randul.
--
-- CE FACE: coloana devine optionala, iar legatura spre om devine `on delete set null`. Randul e al magazinului si
-- pleaca numai odata cu el (prin `business_id`); cand omul care l-a scris dispare, randul ramane, fara autor.
--
-- NU ADAUGA NIMIC (niciun tabel, nicio coloana, nicio functie, nicio regula): schimba trei legaturi si trei coloane.
-- Codul care ruleaza scrie mereu autorul si nu citeste coloana ca sa hotarasca ceva, deci se poate aplica inainte ori
-- dupa urcarea codului. Se poate rula de mai multe ori: a doua oara nu mai gaseste nimic de schimbat.
--
-- Tabelele raman incuiate doar cat dureaza schimbarea (cel mai mare are cateva zeci de mii de randuri). Daca un alt
-- lucru le tine ocupate, migratia renunta dupa 5 secunde fara sa fi schimbat nimic si se ruleaza din nou.
--
-- Intoarcerea: sectiunea „SCOATEREA A6” din `docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql`.

set local lock_timeout = '5s';

alter table public.media_library alter column user_id drop not null;
alter table public.product_imports alter column user_id drop not null;
alter table public.stock_feed_sources alter column user_id drop not null;

do $$
begin
  -- media_library: cine a incarcat fisierul
  if exists (select 1 from pg_constraint where conname = 'media_library_user_id_fkey'
              and conrelid = 'public.media_library'::regclass and confdeltype <> 'n') then
    alter table public.media_library drop constraint media_library_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'media_library_user_id_fkey'
                  and conrelid = 'public.media_library'::regclass) then
    alter table public.media_library add constraint media_library_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete set null;
  end if;

  -- product_imports: cine a pornit importul
  if exists (select 1 from pg_constraint where conname = 'product_imports_user_id_fkey'
              and conrelid = 'public.product_imports'::regclass and confdeltype <> 'n') then
    alter table public.product_imports drop constraint product_imports_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'product_imports_user_id_fkey'
                  and conrelid = 'public.product_imports'::regclass) then
    alter table public.product_imports add constraint product_imports_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete set null;
  end if;

  -- stock_feed_sources: cine a configurat sursa de stoc
  if exists (select 1 from pg_constraint where conname = 'stock_feed_sources_user_id_fkey'
              and conrelid = 'public.stock_feed_sources'::regclass and confdeltype <> 'n') then
    alter table public.stock_feed_sources drop constraint stock_feed_sources_user_id_fkey;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stock_feed_sources_user_id_fkey'
                  and conrelid = 'public.stock_feed_sources'::regclass) then
    alter table public.stock_feed_sources add constraint stock_feed_sources_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete set null;
  end if;
end $$;

notify pgrst, 'reload schema';
