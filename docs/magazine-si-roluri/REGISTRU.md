# Registrul lucrarii „un cont, mai multe magazine + echipa si roluri”

Tot ce productia NU are inca si tot ce s-a hotarat pe drum. Se scrie in clipa schimbarii, nu la final.
Planul: `PLAN.md`, in acelasi folder. Ramura `magazine-si-roluri` a fost unita in `main` si urcata pe 01.12.2026
(`2f0bbabb`): **LUCRAREA E IN PRODUCTIE.** Ce s-a facut in ziua aceea: „Lansarea (01.12.2026)”, la sfarsitul jurnalului.

## Starea pe etape

| Etapa | Ce | Stare | Comituri |
|---|---|---|---|
| E0 | Pregatire si plasa de siguranta | GATA (29.11.2026) | `6b001b69`, `46e5626b` |
| E1 | Poarta unica pe server | GATA (29.11.2026) | `dcb06ddf` |
| E2 | Magazinul curent | GATA (30.11.2026), probata in browser | `6d77f47c` |
| E3 | Abonament pe magazin | GATA in cod, pe baza demo si in browser (30.11.2026). ⚠ Platile prin Stripe de TEST nu s-au putut rula: vezi jurnalul | `b4c58c5a` |
| E4 | Datele de pe cont, pe magazin | GATA in cod, pe baza demo si in browser (30.11.2026) | `c0f926f9` |
| E5 | „Adauga un magazin” + comutatorul | GATA in cod, pe baza demo si in browser (30.11.2026). ⚠ Plata celui de-al doilea magazin prin Stripe de TEST nu s-a putut rula (fara chei), iar stergerea unui magazin vine in E8: vezi jurnalul | `e4fbde72`, `93f5f6fc`, `5bd9c56e`, `4e9bca71`, `ffe6be37` |
| E6 | Rolurile in baza | GATA pe baza demo, cu toate probele (30.11.2026). ⚠ Regulile proprietarului NU s-au rescris, cum cerea planul: membrii au primit reguli alaturate (vezi D si jurnalul) | `6a047651` |
| E7 | Rolurile pe server | GATA in cod, pe baza demo si in browser (30.11.2026). 846 de functii, rute si pagini isi declara permisiunea; lista lor: `PERMISIUNI-PE-FUNCTII.md`. ⚠ Plata abonamentului de catre un administrator membru nu s-a putut rula (fara chei Stripe de test): vezi jurnalul | `66bd00c9` |
| E8 | Echipa in interfata | GATA in cod, pe baza demo si in browser (30.11.2026), in trei pasi: (1) echipa pe server, Setari > Echipa (membri, invitatii, roluri proprii, jurnal), pagina invitatiei, mutarea proprietatii si stergerea unui magazin, cadrul panoului dupa rol; (2) butoanele si formularele din pagini, dupa rol; (3) detaliile din jurnal, exportul de clienti prin poarta, stergerea unui cont cu echipa, echipa in Admin. ⚠ Ramane sa treaca EL prin fiecare rol in browser (asa cere planul) si sa stearga magazinul de proba de pe demo: vezi jurnalul | `bbad9d7f`, `74d96642`, `622965f9` |
| E9 | Verificarea finala si lansarea | VERIFICAREA FINALA FACUTA (30.11.2026): proba „proprietarul de ieri”, regulile rolurilor, lista de atac, planurile de executie, toate migratiile pe o baza goala ridicata din schema de referinta, drumul de intoarcere scris si probat, portile de dinaintea urcarii. ⚠ LANSAREA NU E FACUTA: se face cu el, dupa lista „Ziua lansarii” de mai jos | `4e218968` |
| Proba | Proba cap-coada in browser, pe demo | FACUTA (01.12.2026), la cererea lui: proprietar si membru pe fiecare rol, toate paginile, echipa, invitatia de la e-mail la panou, fila ramasa deschisa. Gasit si indreptat: citirile lasau urma in jurnal; cinci lucruri mici in ecranele echipei. ⚠ Intrarea suportului intr-un cont n-a putut fi probata: clicul a fost refuzat de paza sesiunii (vezi jurnalul) | `1464aebc` |

| Lansare | Migratiile in productie, codul pe `main`, verificarile de dupa | FACUTA (01.12.2026): A1-A4 aplicate si comparate obiect cu obiect cu repetitia, abonamentele copiate (zero diferente), simularea e-mailurilor 0, prima rulare adevarata a cronului lor cu un singur e-mail (cel asteptat), toate paginile panoului deschise in productie, CI verde. Fara `ABONAMENT_DE_PE_CONT` (vezi jurnalul). `MAGAZINE_MULTIPLE=toti` pus de el in aceeasi zi, la o jumatate de ora dupa lansare: „Adaugă un magazin” e deschis tuturor | `2f0bbabb` |
| Indreptari | Prima mutare de proprietate din productie si ce a scos la iveala | FACUTE (01.12.2026): doua magazine ale unui comerciant mutate din baza pe contul celui de-al treilea, la cuvantul proprietarului; patru gauri pe drumul unei mutari (webhookul de plati ii scria fostului proprietar, stergerea contului vechi anula abonamentul magazinului mutat, urma e-mailului ciocnit ramanea in urma, stergerea contului vechi stergea din magazin randurile scrise de el) si iesirea de urgenta, indreptate in cod si in migratiile A5 si A6, cu probe in suita, pe demo si pe o baza goala | vezi jurnalul |
| Verificare | Toate drumurile de bani, citite cap-coada si comparate cu productia, dupa lansare | FACUTA (01.12.2026, seara): opt defecte gasite si indreptate in cod, fara nicio migratie (factura celui de-al doilea magazin pe firma primului; magazin nou creat cu o plata facuta pentru altceva; stergerea contului care lasa in viata abonamente; stergerea din Admin fara anulare; firma la reincercarea facturii din Admin; un eveniment care atingea magazinele altui client Stripe; plata pe abonamentul vechi care nastea un rand platit; clientul impartit in starea „de pe cont”), cu probe si un banc de 27 de mutanti | vezi jurnalul |

**Cum se reia:** lucrarea e in productie, cu „Adaugă un magazin” deschis tuturor (`MAGAZINE_MULTIPLE=toti`, pus de el).
De urmarit: primul magazin deschis asa si prima plata prin Stripe. Ramane, la cuvantul lui: prima invitatie adevarata
(pasul 16 din lista de mai jos), strangerea (17), inchiderea bazei demo (18) si ce scrie la „Ce ramane, cu el” in
jurnalul E9 si la sfarsitul sectiunii „Lansarea (01.12.2026)”. Ce a urmat in aceeasi zi (prima mutare de proprietate,
indreptarile ei si ce e de urmarit la reinnoirile magazinelor mutate) e in ultima sectiune a jurnalului.

## Reguli date de proprietar pentru lucrarea asta (29.11.2026)

- „Ai acces la orice deci nu imi cere aprobare”: nu se cer aprobari pe drum.
- „fa totul pe local momentan si pe un branch separat”: nimic urcat, nimic aplicat in productie.
- „la final dupa ce e totul gata si totul testat din toate punctele de vedere, atunci il publicam”: o singura lansare.
- Productia se doar CITESTE, pentru masuratori (structura si numere, fara date de oameni).
- Fara agenti, direct in chat (regula lui veche).

## Ziua lansarii: pasii, in ordine, intr-o singura fereastra

**FACUTA pe 01.12.2026, pana la pasul 14.** Ce s-a urmat si unde s-a abatut de la lista scrie in „Lansarea
(01.12.2026)”, la sfarsitul jurnalului. Pasul 15 l-a facut el in aceeasi zi, direct cu `toti` (fara treapta „doar
contul lui”). Pasii 16-18 raman, la cuvantul lui.

Lista asta le leaga pe cele de pe etape (mai jos), care raman de citit pentru „de ce”. Totul se face cu el de fata.
Verificata la E9 (30.11.2026): fiecare interogare numita aici a fost rulata pe demo ori pe baza goala.

**Inainte de fereastra (pe demo si local):**

0. El trece prin fiecare rol in browser, pe demo, si sterge „Proba Magazin Nou” din Setari > Proprietate. Cu chei
   Stripe de TEST: scenariile de plata din jurnalul E3. Hotararile din tabelul D, citite si confirmate.
1. Ramura se aduce peste `main` de atunci. ⚠ `magazine-si-roluri` porneste din `main` LOCAL (`92f10bbb`), care are doua
   comituri neurcate din seria din 24.11 (`a1e63dcb`, `92f10bbb`): urcarea ramurii le urca si pe ele.
2. Porti, pe rand, cu serverul local oprit: `tsc`, toata suita, `lint:prag --check`, `build:ci`, `tipuri-db`,
   `roluri-baza`, `permisiuni-functii -- --check`, `foaie-vitrina`.
3. `bash scripts/schema-baseline.sh --check`. La 30.11.2026 arata o singura diferenta, fara legatura cu lucrarea:
   tabelul de rezerva `privat.esafe_20261126_variante_inainte` exista in productie si nu in fisier. Orice ALTA
   diferenta inseamna ca productia s-a schimbat de la repetitie: se regenereaza fisierul si se ruleaza din nou
   repetitia pe baza goala (`docs/magazine-si-roluri/intoarcere/repetitie-pe-baza-goala.mjs`; antetul spune cum).
4. `node --env-file=.env.local scripts/tests/coloane-cerute-exista.mjs` (productia). INAINTE de migratii trebuie sa
   arate lipsa exact cele 51 de coloane ale lucrarii: sase tabele (`abonamente_magazin`, `stare_membru`,
   `roluri_magazin`, `membri_magazin`, `invitatii_magazin`, `jurnal_magazin`) si `business_id` pe `notifications`,
   `invoices`, `email_automations`. Altceva lipsa = o migratie a altei lucrari neaplicata.

**In fereastra:**

5. Vercel (Production): `ABONAMENT_DE_PE_CONT=1`. Fara `MAGAZINE_MULTIPLE`.
6. Migratiile, pe productie, in ordine, fiecare fisier intreg (se pot rula de mai multe ori): A1, A2, A3, A4.
   - dupa A3: interogarea tiparita de `npm run roluri-amprente` da cele patru amprente din cod;
     `select count(*) from pg_policies where policyname in ('membri_citesc','membri_adauga','membri_modifica','membri_sterg');`
     da 120; `select count(*) from public.membri_magazin;` da zero;
   - dupa A4: `has_function_privilege('authenticated', ...)` da `false` pentru cele trei functii (pasul 2 de la E8);
     `select count(*) from public.businesses where lower(slug) = 'invitatie';` da zero.
7. Pasul 4 din nou: ZERO coloane lipsa. Abia acum se poate urca codul.
8. Fisierele migratiilor se muta in `migrations/`, `bash scripts/schema-baseline.sh` regenereaza schema de referinta,
   totul intr-un comit. (Proba `drumul-de-intoarcere.test.ts` si repetitia citesc migratiile din
   `docs/magazine-si-roluri/migratii/`: se muta si calea din ele, in acelasi comit.)
9. Unire in `main`, push, deploy. Platforma merge ca inainte: citeste planul de pe cont.
10. Imediat, inainte de ora fixa a cronului: `GET /api/cron/email-automations?simulare=1` (pasul 3 de la E4). Un
    numar mare = se intoarce deploy-ul.
11. `select * from privat.copiaza_abonamentele_de_pe_cont();` apoi `select * from privat.compara_abonamentele();`:
    ZERO randuri. Altfel nu se merge mai departe.
12. `select * from privat.pune_magazinul_pe_datele_contului();` apoi simularea de la pasul 10 inca o data.
13. Verificarile din tabelul C, toate etapele, si CI-ul verde.
14. Se scoate `ABONAMENT_DE_PE_CONT` si se reface deploy-ul: citirile trec pe magazin. Se urmaresc erorile si platile.

**Dupa fereastra, cand productia e linistita:**

15. `MAGAZINE_MULTIPLE=<contul lui>`, redeploy; isi deschide al doilea magazin. Apoi `MAGAZINE_MULTIPLE=toti`.
16. Prima invitatie adevarata in echipa (a lui), apoi anuntul catre comercianti.
17. Strangerea (coloanele de plan de pe cont, regulile vechi), dupa o perioada de liniste. Nu e scrisa inca.
18. Lista de inchidere a redesignului (stergerea bazei demo), daca nu mai e nevoie de ea.

**Daca ceva merge rau:** variabila `ABONAMENT_DE_PE_CONT=1` (abonamentul), intoarcerea deploy-ului (codul), frana de
urgenta de la E6 (inchide accesul tuturor membrilor, fara sa scoata nimic). Scoaterea migratiilor din baza e ultima
iesire, cu pierderile scrise in antetul ei: `docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql`.

### Abonamentul pe magazin (E3): pasii lui, in ordine

Trecerea e facuta ca sa nu existe nicio clipa in care un comerciant platitor e vazut ca neplatitor.

1. **Inainte de push:** in Vercel (Production) se pune `ABONAMENT_DE_PE_CONT=1`. Cu ea, codul nou CITESTE planul de pe
   cont, ca pana acum, dar SCRIE in amandoua locurile.
2. Migratia A1 (tabelul e gol si nu-l citeste nimeni).
3. Push si deploy. Platforma merge exact ca inainte.
4. `select * from privat.copiaza_abonamentele_de_pe_cont();` (se poate rula de mai multe ori).
5. `select * from privat.compara_abonamentele();` trebuie sa intoarca ZERO randuri. Daca intoarce ceva, NU se merge
   mai departe: randurile arata magazinul, campul si cele doua valori.
6. Se scoate `ABONAMENT_DE_PE_CONT` din Vercel si se reface deploy-ul: citirile trec pe magazin.
7. Daca apare orice problema dupa: variabila se pune la loc si platforma citeste iar de pe cont (coloanele de acolo
   raman scrise de webhook cat dureaza trecerea).
8. **Inainte de toate astea, o data, cu chei Stripe de TEST:** scenariile din lista de la jurnalul E3.

### Datele pe magazin (E4): pasii lui, in ordine

Trecerea e facuta ca ordinea sa nu conteze: un rand fara magazin inseamna „al contului” si se vede in orice magazin
al omului, ca pana acum. Singura regula tare e prima.

1. **Migratia A2 INAINTEA codului.** Codul nou scrie `business_id` in trei tabele, iar baza respinge tot randul cand
   coloana lipseste: cu codul urcat intai, nu s-ar mai scrie nicio notificare. Codul vechi merge neschimbat cu
   migratia aplicata (din browser scrie pe notificari doar `is_read`, adica exact cat ii mai lasa migratia).
2. Push si deploy (odata cu pasii E3).
3. **Imediat dupa deploy, inainte de rularea de la ora fixa: simularea cronului de e-mailuri**, pe productie, cu
   secretul de cron: `GET /api/cron/email-automations?simulare=1`. Nu scrie si nu trimite nimic; intoarce `wouldSend`
   si numarul pe fiecare e-mail. Trebuie sa fie de marimea unei ore obisnuite (cateva). Un numar mare inseamna ca urma
   veche nu e recunoscuta si ca la ora fixa ar pleca un val de e-mailuri catre comercianti: se intoarce deploy-ul, NU
   se asteapta rularea.
4. `select * from privat.pune_magazinul_pe_datele_contului();` Se poate rula de mai multe ori; a doua oara intoarce
   zero peste tot. Apoi simularea inca o data: acelasi numar.
5. Verificarile din tabelul C.
6. **Daca se intoarce codul la cel vechi DUPA ce cronul nou a apucat sa trimita:** e-mailurile lui au urma cu
   magazinul in cheie (`cheie#magazin`), pe care codul vechi nu o recunoaste, deci le-ar trimite inca o data. Inainte
   de a lasa cronul vechi sa ruleze, o data:

       insert into public.email_automations (user_id, email_key, business_id, sent_at)
       select user_id, split_part(email_key, '#', 1), business_id, sent_at
         from public.email_automations where email_key like '%#%'
       on conflict (user_id, email_key) do nothing;

### Mai multe magazine la vedere (E5): pasii lui, in ordine

E5 nu are migratie: se sprijina pe A1 si A2. Tot ce aduce la vedere sta in spatele unei variabile.

1. **La urcare, fara `MAGAZINE_MULTIPLE` in Vercel.** Nimeni nu vede „Adauga un magazin”, pagina
   `/dashboard/magazin-nou` trimite in panou, iar ruta de plata si `createBusiness` refuza un al doilea magazin
   („Contul tau are deja un magazin”, ca pana acum). Conturile care AU deja mai multe magazine (cel cu 30) primesc
   comutatorul din prima clipa: el nu e in spatele variabilei, fiindca fara el nu si-ar putea alege magazinul.
2. **Dupa ce productia e verificata:** `MAGAZINE_MULTIPLE=<id-ul contului lui>` si redeploy. Isi deschide de la zero
   al doilea magazin, cu plata din lista de la jurnalul E3 (punctul „magazin al doilea”), lucreaza in amandoua.
3. **Pentru toata lumea:** `MAGAZINE_MULTIPLE=toti`. Inapoi: se sterge variabila. Magazinele deja deschise raman si
   se aleg din comutator; se inchide doar adaugarea.

### Rolurile in baza (E6): pasii lui, in ordine

Migratia A3 doar ADAUGA: tabele, functii si reguli pentru membri. Regulile proprietarului nu sunt atinse, iar cat
timp tabelul de membri e gol, regulile noi nu deschid nimic nimanui. De aceea ordinea fata de cod nu conteaza.

1. Migratia A3, dupa A2. Fisierul se ruleaza intreg, o data (se poate si repeta: nu dubleaza nimic).
2. **Amprentele.** `npm run roluri-amprente` tipareste patru amprente socotite din cod si o interogare. Interogarea
   se ruleaza pe productie: cele patru valori trebuie sa fie cele tiparite (sunt si in proba `permisiuni.test.ts`).
   O valoare diferita = bucata generata n-a ajuns intreaga in baza; se ruleaza din nou (`npm run roluri-baza -- --sql`).
3. `select count(*) from pg_policies where policyname in ('membri_citesc','membri_adauga','membri_modifica','membri_sterg');`
   trebuie sa dea 120, iar `select count(*) from public.membri_magazin;` zero (nimeni n-a fost invitat inca).
4. Verificarile din tabelul C.

**Frana de urgenta** (probata pe demo, 30.11.2026: managerul trece de la 394 de comenzi la zero, proprietarul ramane
cu 394). Inchide pe loc accesul TUTUROR membrilor, fara sa scoata nimic si fara sa atinga vreun proprietar:

    do $$ declare p record; begin
      for p in select schemaname, tablename, lower(cmd) as comanda from pg_policies
                where policyname in ('membri_citesc', 'membri_adauga', 'membri_modifica', 'membri_sterg') loop
        perform privat.pune_regula_membri((quote_ident(p.schemaname) || '.' || quote_ident(p.tablename))::regclass, p.comanda, 'false');
      end loop; end $$;

Redeschiderea: bucata tiparita de `npm run roluri-baza -- --sql`, rulata din nou (pune la loc toate cele 120).

**Scoaterea de tot a migratiei** (⚠ NEPROBATA pe demo: comenzile de scoatere cer confirmarea lui in conectorul bazei;
de rulat impreuna la E9). In ordine: regulile `membri_*` de pe toate tabelele, declansatorul `paza_coloanelor_membri`
de pe `privat.store_settings`, randul adaugat in cele patru functii (`catalog_cauta`, `catalog_pagina`,
`catalog_randuri`, `cont_rupe_legaturile`: se sterge bucata cu `privat.magazinele_...`), apoi tabelele
`invitatii_magazin`, `membri_magazin`, `jurnal_magazin`, `roluri_magazin`, coloana `stare_membru.notificari_vazute_la`
si functiile din `privat` adaugate de fisier.

### Rolurile pe server (E7): pasii lui, in ordine

E7 e cod. Nu aduce nicio migratie noua si nicio variabila de mediu. A schimbat insa TREI reguli din bucata generata
a migratiei A3 (fisierul din depozit le are deja, deci productia le primeste odata cu A3):

- `order_number_format` din setari il schimba cine are `setari.magazin.editeaza` (era la `setari.vanzare.editeaza`;
  campul sta in Setari > General);
- un membru cu `produse.sterge` poate modifica produse in baza (stergerea unui produs sau a unei categorii le atinge
  pe cele legate de el);
- in biblioteca media adauga si cine editeaza produse, pagini, formulare, design sau setarile magazinului (fisierul
  urcat in timpul lucrului trebuie sa ajunga in biblioteca, altfel nu-l mai poate sterge nimeni).

1. Dupa A3: amprentele din baza (pasul 2 de la E6) trebuie sa fie cele de ACUM: permisiuni
   `f4ccf13b1b9f1a08a89013e89c239e02`, roluri `1c7f07d0db843afeb9d9ee9a469bc9eb`, reguli
   `e752f90819894240807e97b093fd350a`, coloane `652abbf6b8f8edf63cd45215783b5324` (ultimele doua s-au schimbat fata de E6).
2. `npm run permisiuni-functii` spune „la zi” (lista din depozit e cea din cod).
3. Jurnalul magazinului incepe sa se scrie singur abia cand un magazin are un om in echipa. Cat timp nimeni n-a fost
   invitat (pana la lansarea echipei, E8), in `jurnal_magazin` ajung doar faptele facute de suportul Edinio din contul
   unui comerciant (impersonare), marcate `ca_suport`.
4. Verificarile din tabelul C.

**Cat timp nu exista niciun membru, E7 nu schimba nimic din ce face un proprietar**: poarta il lasa cu aceeasi
singura citire ca inainte. Ce s-a schimbat si pentru el, ca drum de cod (acelasi rezultat): scrierile in `businesses`
din „Publică”, Setari > General, comutatoarele din Integrari, publicarea magazinului, legarea domeniului si datele
firmei de la plata se fac acum cu cheia de serviciu, dupa poarta, pe identificatorul magazinului (inainte: cu
drepturile lui, pazite de filtrul `user_id`).

### Echipa in interfata (E8): pasii ei, in ordine

1. Migratia A4, dupa A3: trei functii noi, chemate doar de server (`accepta_invitatia_in_echipa`,
   `muta_proprietatea_magazinului`, `aduce_planul_contului_la_zi`). Nu schimba nimic din ce exista, deci ordinea fata
   de cod nu conteaza; fara ea, acceptarea unei invitatii si mutarea proprietatii raspund „nu am putut”.
2. `select has_function_privilege('authenticated', 'public.accepta_invitatia_in_echipa(text, uuid, text)', 'execute');`
   trebuie sa dea `false` (la fel pentru celelalte doua): din browser nu se pot chema.
3. Adresa `/invitatie` e rezervata (`segmente-rezervate.ts`). Verificat pe 30.11.2026, in productie: niciun magazin cu
   slugul `invitatie`. De verificat din nou in ziua lansarii:
   `select count(*) from public.businesses where lower(slug) = 'invitatie';` (trebuie zero).
4. Tabelele care poarta `business_id` fara cheie straina spre magazin (randurile lor nu pleaca odata cu un magazin
   sters; codul le curata dupa lista `TABELE_FARA_CHEIE` din `lib/magazin/stergere.ts`). In productie, interogarea de
   mai jos trebuie sa intoarca doar tabelele din lista, plus `error_logs`, copiile `zz_backup_*`, `catalog_murdar` si
   cele din `privat` (ale conturilor de cumparator, care pleaca prin `cont_cumparator`):

       select n.nspname || '.' || c.relname
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attname = 'business_id' and not a.attisdropped
       where c.relkind = 'r' and n.nspname in ('public', 'privat')
         and not exists (select 1 from pg_constraint k where k.contype = 'f' and k.conrelid = c.oid
                         and k.confrelid = 'public.businesses'::regclass and a.attnum = any (k.conkey))
       order by 1;

5. Nicio variabila de mediu noua. E-mailul de invitatie pleaca prin acelasi serviciu ca restul e-mailurilor platformei.
6. Verificarile din tabelul C.

**Cat timp nimeni n-a invitat pe nimeni, E8 nu schimba nimic pentru un comerciant**, in afara de: patru sectiuni noi
in Setari (Membri, Roluri, Jurnal, Proprietate) si faptul ca la o invitare rolul trebuie ales. Doua lucruri din
pasul 3 ating si un comerciant fara echipa, fara sa-i schimbe ce vede:

- „Descarcă”, in lista de clienti, intreaba intai serverul (o cerere scurta) si abia apoi face fisierul;
- actiunile care isi scriu fapta cu detaliu (un pret schimbat, o stergere, un export, o rambursare, o plata de
  abonament pornita) fac una sau doua citiri in plus ca sa afle daca magazinul are echipa. Fara echipa, nu scriu nimic.

In panoul de Admin apar doua carduri noi: „Echipa”, pe pagina unui magazin, si „Lucrează în echipa altor magazine”, pe
pagina unui utilizator (acesta doar la conturile care lucreaza undeva).

## A. Migratii

| nr | fisier | ce face | demo | productie |
|---|---|---|---|---|
| A1 | `migrations/2027-02-15-abonament-pe-magazin.sql` | Tabelul `abonamente_magazin` (citeste doar proprietarul, din browser nu se scrie), declansatorul prin care magazinul nou isi ia abonamentul platit care il astepta, unicitatea „o plata, un magazin”, functiile de copiere si de comparatie. ADITIVA: nu atinge nimic din ce exista. | aplicata 30.11.2026 | aplicata 01.12.2026 |
| A2 | `migrations/2027-02-16-date-pe-magazin.sql` | `business_id` pe `notifications`, `invoices` si `email_automations` (toate pot ramane goale: gol = al contului); tabelul `stare_membru` (om, magazin: cand a vazut ultima oara comenzile noi; il citeste doar omul, scrie serverul); magazinul nou isi ia, odata cu abonamentul care il astepta, si facturile de abonament emise inaintea lui; functia de completare. ADITIVA, cu o singura strangere: din browser, pe `notifications` se mai poate scrie doar `is_read`. Se aplica INAINTEA codului. | aplicata 30.11.2026 (fara randurile `drop`) | aplicata 01.12.2026 |
| A3 | `migrations/2027-02-17-roluri-in-baza.sql` | Rolurile in baza: tabelele `roluri_magazin`, `membri_magazin`, `invitatii_magazin`, `jurnal_magazin` (nu se scriu din browser), functiile `privat.magazinele_membrului`, `magazinele_in_care_sunt_membru`, `magazinele_mele`, cele 5 roluri de sistem, 120 de reguli de acces pentru MEMBRI puse alaturi de cele ale proprietarului (care nu se ating), paza coloanelor din setari pentru scrierile membrilor, `stare_membru.notificari_vazute_la`, iar cele patru functii cu drepturi depline care isi verifica singure proprietarul primesc si membrii. ADITIVA. Bucata dintre marcajele „GENERAT” vine din cod (`npm run roluri-baza`). | aplicata 30.11.2026, intreaga (nu are nicio comanda de scoatere); amprentele din baza egale cu cele din cod | aplicata 01.12.2026 |

| A4 | `migrations/2027-02-18-echipa-in-interfata.sql` | Trei functii, chemate doar cu cheia de serviciu: acceptarea unei invitatii (verifica invitatia, face omul membru, o marcheaza folosita si scrie in jurnal, intr-o singura tranzactie), mutarea proprietatii (cei doi isi schimba locurile; notificarile, facturile, domeniile si urma e-mailurilor magazinului merg cu el) si aducerea la zi a coloanelor de plan de pe cont. ADITIVA: doar functii. | aplicata 30.11.2026 | aplicata 01.12.2026 |
| A5 | `migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql` | Indreptari dupa prima mutare de proprietate: inlocuieste corpul a doua functii ale lui A4, cu aceleasi nume, argumente si drepturi. `aduce_planul_contului_la_zi` scoate de pe contul ramas fara nimic clientul de plata care apare pe randul altcuiva; `muta_proprietatea_magazinului` lasa omului urmele e-mailurilor despre el si trece o urma ciocnita cu cheia pe magazin. NU ADAUGA NIMIC; codul vechi merge cu ea. | aplicata 01.12.2026 (amprenta corpurilor = fisierul) | aplicata 01.12.2026, 15:55 UTC (amprenta corpurilor = fisierul; drepturile, cele dinainte) |
| A6 | `migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql` | Indreptari, a doua: in `media_library`, `product_imports` si `stock_feed_sources` coloana autorului (`user_id`) devine optionala, iar legatura ei spre om devine `on delete set null`. Randul e al magazinului si ramane cand omul care l-a scris isi sterge contul (un membru al echipei, ori fostul proprietar dupa o mutare). NU ADAUGA NIMIC si nu atinge niciun rand; codul vechi merge cu ea. | aplicata 01.12.2026 (blocul 4 al probei echipei: toate randurile cum se asteptau) | aplicata 01.12.2026, 17:10 UTC (trei legaturi `on delete set null`, validate; numarul randurilor, cel dinainte) |

La lansare (01.12.2026) fisierele s-au mutat in `migrations/`, iar schema de referinta s-a regenerat in acelasi comit
(`2f0bbabb`).

**Drumul de intoarcere** al celor patru: `docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql` (patru
sectiuni, in ordine inversa; ce se pierde scrie in antet). Probat la E9 pe o baza ridicata din schema de referinta,
cu `repetitie-pe-baza-goala.mjs` de langa el. NU e un pas al lansarii. A5 nu are sectiune: nu adauga nimic, iar
drumul ei inapoi e fisierul lui A4 rulat din nou (probat cu `repetitie-indreptari.mjs`, tot acolo). A6 are
sectiunea ei, prima din fisier, singura care se poate rula si singura (probata cu
`repetitie-randurile-magazinului.mjs`): nu sterge nimic, iar randurile ramase fara autor il primesc pe proprietarul
magazinului.

Dupa migratie, o data: `select * from privat.copiaza_abonamentele_de_pe_cont();` (vezi pasii de mai sus), apoi
`select * from privat.pune_magazinul_pe_datele_contului();` (A2). Rulate amandoua pe 01.12.2026, inainte de urcare.

Ramase pe baza DEMO, de prisos si fara urmari (pleaca odata cu ea; scoaterea lor cere confirmarea omului in
conector): indexul `abonamente_magazin_asteptare_abonament_key` (A1, o forma mai veche) si indecsii
`email_automations_cont_key` si `email_automations_magazin_key` (A2, o forma mai veche).

## B. Variabile de mediu noi

| cheie | de ce | pusa in Vercel |
|---|---|---|
| `ABONAMENT_DE_PE_CONT` | Cu valoarea `1`, toate citirile de abonament se intorc la coloanele de pe cont, ca inainte de E3. Se pune INAINTE de push si se scoate dupa copiere si comparatie; se poate pune la loc oricand, ca iesire de urgenta. Fara ea (starea obisnuita): abonamentul se citeste de pe magazin. ⚠ Din 01.12.2026 planul contului acopera numai magazinul cel mai vechi al contului si magazinele fara rand propriu de abonament; un magazin platit separat isi citeste randul lui si cu variabila pusa (altfel un magazin Ultra de pe un cont al carui cel mai vechi magazin e Basic ar fi fost tratat ca Basic). | NU s-a pus (lansat 01.12.2026 fara ea: copierea s-a facut inaintea urcarii). Ramane iesirea de urgenta |
| `MAGAZINE_MULTIPLE` | Cine vede „Adauga un magazin” si are voie sa deschida inca un magazin. Lipsa sau goala: nimeni. Id-uri de cont despartite prin virgula: doar acele conturi. `toti`: oricine. Comutatorul de magazin NU depinde de ea (il vede oricine are deja doua magazine). | DA, `toti`, pusa de el pe 01.12.2026 (republicare incheiata la 13:46 UTC), la o jumatate de ora dupa lansare |

## C. Ce se verifica dupa push

- **Abonamentul (E3):** `privat.compara_abonamentele()` intoarce zero randuri (⚠ valabil pana la primul cont cu
  magazine platite separat, 01.12.2026: de atunci intoarce si randurile lor, cum e scrisa; oglinda de pe cont se
  verifica cu interogarea din ultima sectiune a jurnalului); un cont platitor isi deschide panoul si
  vede in Setari acelasi plan si aceeasi data ca inainte; un cont cu testarea expirata ajunge tot la pagina de
  reactivare; vitrina unui magazin platit se deschide, a unuia expirat arata „momentan indisponibil”; in `/admin`,
  cifrele pe planuri sunt cele de dinainte. Prima reinnoire Stripe de dupa lansare: randul magazinului are data noua
  si `stripe_subscription_id` completat, iar contul are aceeasi data (scrierea dubla).
- **Datele pe magazin (E4):** simularea cronului de e-mailuri intoarce un numar mic (pasul 3 de mai sus), inainte si
  dupa completare; dupa prima rulare adevarata, `sent` e de marimea obisnuita, randurile noi din `email_automations`
  au `business_id`, iar in jurnalul de erori nu apare „marcajul de trimitere nu s-a putut scrie”. Un comerciant cu un
  singur magazin isi vede in clopotel aceleasi notificari si acelasi numar de necitite ca inainte, iar in Setari,
  la Facturare, aceleasi facturi. „Marcheaza ca citite” merge (scrie `is_read`, singura coloana ramasa de scris din
  browser). Dupa prima expediere returnata sau primul retur: notificarea noua are `business_id`.
- **Mai multe magazine (E5):** fara `MAGAZINE_MULTIPLE`, un cont cu un singur magazin vede in capul meniului acelasi
  card ca inainte (fara sageata, fara lista), iar `/dashboard/magazin-nou` il trimite in panou. Contul cu 30 de
  magazine are lista, isi alege un magazin si ramane in el dupa reincarcare (cookie-ul `edinio_magazin`). Categoriile,
  importurile, biblioteca media si exportul de produse merg (isi primesc acum magazinul de la pagina). Butonul „Vezi
  comanda” din e-mailul de comanda noua deschide comanda. Primul e-mail automat de dupa lansare are butonul prin
  `/dashboard/alt-magazin?magazin=...` si, la un cont cu un singur magazin, ajunge direct la pagina lui, fara niciun
  ecran intre. In `/admin`, la Facturi, sub numele omului apare magazinul, iar exportul CSV are coloana „Magazin” la
  sfarsit; pe pagina unui utilizator, o schimbare de rol nu atinge planurile magazinelor lui.
- **Rolurile in baza (E6):** cele patru amprente din baza sunt cele din cod (pasul 2 de mai sus); 120 de reguli
  `membri_*`; `membri_magazin` gol. Un comerciant isi deschide panoul si vede exact ce vedea: comenzile, produsele,
  setarile (regulile lui nu s-au atins). Salveaza ceva in Setari si intr-o integrare: merge (paza coloanelor il lasa
  pe proprietar sa scrie orice). Vitrina unui magazin publicat se deschide, iar cea a unuia nepublicat tot nu se vede
  din afara. Lista de comenzi a celui mai mare magazin se deschide la fel de repede (regula noua se socoteste o data
  pe interogare).
- **Rolurile pe server (E7):** un comerciant face, in magazinul lui, cate una din fiecare: schimba starea unei comenzi,
  emite un AWB si o factura, salveaza un produs, un discount, o setare din Setari > General si una dintr-o integrare,
  apasa „Publică” in editor. Toate merg, iar niciuna nu raspunde „Magazin negasit” sau „Acces interzis” (asa arata un
  refuz al portii). Paginile se deschid toate din meniu, iar meniul e intreg. In jurnalul de erori nu apar erori noi
  de la `magazinulMeu`. `select count(*) from public.jurnal_magazin;` ramane zero (nimeni n-are echipa inca).
- **Echipa in interfata (E8):** un comerciant deschide Setari si vede aceleasi sectiuni ca inainte, plus Membri,
  Roluri, Jurnal si Proprietate; fiecare sectiune veche se deschide si se salveaza (corpul lor e acum intr-un invelis
  care le blocheaza doar pentru cine n-are voie). Pe telefon, bara de jos e cea de pana acum (patru file si butonul
  rotund). Panoul principal are lista de pornire si butonul de publicare ca inainte. Intrarea in cont cu parola, cu
  cod si cu Google duce tot in panou (sau la pasii de deschidere, la un cont nou). Prima invitatie adevarata:
  e-mailul ajunge, legatura deschide pagina invitatiei, iar dupa acceptare omul e in panoul magazinului, cu meniul
  rolului lui; in Setari > Echipa > Jurnal apar invitatia trimisa si cea acceptata.
- **Butoanele, jurnalul si Admin (E8, pasii 2 si 3):** un comerciant fara echipa vede toate butoanele de pana acum, in
  fiecare pagina (comenzi, produse, clienti, discounturi, oferte, retururi, integrari, editor); niciun formular nu
  apare blocat si nicio nota „Poți doar să vezi”. Clienti: bifezi doi clienti, „Descarcă” aduce fisierul. Un produs
  isi schimba pretul si se salveaza; o integrare isi salveaza setarile (fisierele integrarilor isi iau acum poarta
  printr-o functie noua: daca una n-ar porni, pagina integrarii ar raspunde cu eroare la orice apasare). In Admin,
  pagina unui magazin are cardul „Echipa” („Doar proprietarul lucrează în magazin.”) si se deschide la fel de repede.
  `select count(*) from public.jurnal_magazin;` ramane zero cat timp nimeni n-are echipa si suportul nu preia conturi;
  dupa prima preluare a unui cont de catre suport apare cate un rand `suport.intrare` in fiecare magazin al contului.

## D. Hotarari luate pe drum (de aratat proprietarului la final)

| data | hotararea | de ce | se poate intoarce? |
|---|---|---|---|
| 29.11.2026 | Limita de membri pe plan: Basic 1, Premium 5, Ultra nelimitat, fara abonament 0, intr-un singur loc din cod. | A aprobat limita pe plan (D3) fara sa dea cifrele. | Da: o constanta. |
| 29.11.2026 | Matricea de roluri e cea din `PLAN.md` 5.4. | Specificatia lui de 111 puncte din septembrie nu mai e pe disc si nu a retrimis-o. | Da: matricea sta intr-un singur fisier. |
| 29.11.2026 | Prototipul variantelor de Pagini a fost comis pe ramura `prototip/pagini-variante` (`83509866`), ca arborele ramurii de lucru sa fie curat. Nu se uneste. | Ramura noua atinge si `pages/page.tsx`; prototipul necomis s-ar fi amestecat cu ea. | Da: `git switch prototip/pagini-variante`. |

| 29.11.2026 | E1 trece pe poarta DOAR cele 183 de verificari care primesc magazinul de la apelant. Cele 56 de citiri „magazinul contului” si cele 7 liste raman pentru E2, iar cele 9 scrieri pe `businesses` pentru E7. | Planul spunea „toate cele 252” in E1. Cele 56 + 7 isi schimba oricum sensul in E2 (devin „magazinul curent”): trecute acum pe poarta, ar fi fost atinse de doua ori. Proba `poarta-unica.test.ts` le numara exact, deci nu se pierd. | Da. |
| 29.11.2026 | Numaratoarea exacta, pe arborele de sintaxa, e 255 de lanturi (nu 252, cat daduse cautarea in text). | Trei lanturi erau mai lungi decat fereastra cautarii in text. | - |

| 30.11.2026 | Fara magazin ales, „magazinul curent” e cel mai NOU al contului. | Asa arata cadrul panoului si pana acum (`allBusinesses[0]`, cele mai noi primele). Din 56 de citiri, 13 luau cel mai nou, 20 cel mai vechi, 19 pe oricare: nu exista o regula de pastrat, asa ca am ales-o pe cea vizibila. | Da: un singur loc, `magazinulCurentCu`. |
| 30.11.2026 | Cele 8 actiuni care isi aflau singure magazinul (categorii, importuri, feeduri de stoc, media, Hontrio) il iau acum din „magazinul curent”, adica din cookie, nu de la pagina. | Asa erau scrise: fara magazin in argumente. Cu doua file pe doua magazine, o astfel de actiune lucreaza in magazinul ales ULTIMA oara, nu in cel al filei. **Reparat in E5 (`e4fbde72`): pagina le trimite magazinul, vezi randul din 30.11 de mai jos.** | - |
| 30.11.2026 | In baza DEMO, contul de admin a primit un al doilea magazin, „Casa Lumen Outlet” (`de000000-0002-4000-8000-0000000000a1`, nepublicat, 3 produse copiate, creat „acum 400 de zile” ca sa nu devina el cel implicit). | Fara un cont cu doua magazine in care pot intra din browser, „magazinul curent” nu se poate proba. Ramane pentru probele din E3-E5. | Da: se sterge magazinul. |

| 30.11.2026 | **Plata se face INAINTEA magazinului si la al doilea magazin**, ca la inscriere. Plata lasa un abonament „in asteptare” pe cont, iar magazinul nou il ia la creare. | Regula lui din 12.10.2026 („fara plata, fara magazin”) ramane intreaga, iar drumul e cel deja probat al inscrierii. Varianta cealalta (magazin creat intai, platit dupa) ar fi lasat magazine neplatite si adrese ocupate degeaba. | Da, dar atinge fluxul din E5. |
| 30.11.2026 | **Fiecare magazin nou consuma o plata.** Pana acum un cont cu plan platit putea crea oricate magazine pe el (asa a aparut contul cu 30). Acum o plata creeaza UN magazin, pazit in baza. | Altfel „abonament pe magazin” (D4) n-ar insemna nimic. Magazinele care exista deja isi pastreaza planul contului lor. | Nu fara a renunta la D4. |
| 30.11.2026 | **Un magazin fara niciun abonament e INCHIS** (panoul trimite la reactivare, vitrina arata „indisponibil”). | In forma veche, „plan gratuit fara data” insemna activ pe veci; un magazin creat pe langa plata ar fi lucrat gratis. Dupa copiere toate magazinele de azi au abonament, deci nu se inchide nimeni. | Da: o regula, in `motivInactivMagazin`. |
| 30.11.2026 | **Butonul de plan din Admin, de pe pagina unui utilizator, schimba planul TUTUROR magazinelor lui**; cel de pe pagina unui magazin, doar pe al aceluia. | Butonul a insemnat mereu „planul contului”, care acoperea toate magazinele. | Da. |
| 30.11.2026 | **Coloanele de plan de pe cont raman scrise** cat dureaza trecerea, cu intelesul „abonamentul celui mai VECHI magazin al contului”. Plata celui de-al doilea magazin nu le calca. | De pe ele citeste codul cu `ABONAMENT_DE_PE_CONT=1` si tot ele sunt plasa daca se intoarce urcarea. Se scot la strangere. | - |
| 30.11.2026 | **In Admin, „abonamente platite” se numara pe client Stripe** (si, pentru planurile asezate de mana, pe cont), nu pe randuri si nu pe conturi. | Contul cu 30 de magazine are 30 de randuri si plateste cel mult o data; un om cu doua abonamente plateste de doua ori. Pentru conturile cu un singur magazin iese numarul de pana acum. | Da: `abonamentelePlatitoare`. |
| 30.11.2026 | **La schimbarea planului, un rand urmeaza abonamentul Stripe VIU cel mai NOU.** O plata intarziata a abonamentului vechi nu mai poate calca planul nou. | E incidentul din 24.07 (planul Ultra al unui client rescris pe Premium), inchis acum prin constructie, nu doar pentru facturile de 0 lei. | - |
| 30.11.2026 | **Factura fiscala a abonamentului iese pe firma MAGAZINULUI platit**, nu pe „magazinul contului”. | Cu doua magazine pot fi doua firme. Cu un singur magazin e acelasi lucru. | Da. |
| 30.11.2026 | **O notificare, o factura sau un e-mail FARA magazin e „al contului” si se vede in orice magazin al omului.** Asa raman mesajele platformei catre toata lumea si tot ce s-a scris inainte de E4 la un om cu mai multe magazine. | Nu se poate sti al carui magazin a fost un rand vechi al unui om cu doua magazine. In productie, la 29.11.2026, niciun rand nu era al unui asemenea cont. | - |
| 30.11.2026 | **E-mailurile automate despre un magazin se trimit o data pe MAGAZIN** (sfaturi, „nu ai produse”, „nu ai comenzi”, expirarea probei, reactivarea, magazin oprit, prima comanda, pragurile de comenzi). **„N-ai mai intrat de 7 / 14 zile” si pasii de inscriere raman o data pe CONT.** | Primele sunt despre un magazin, deci al doilea magazin trebuie sa le primeasca pe ale lui. Ultimele sunt despre om: un om cu doua magazine nu trebuie sa primeasca doua e-mailuri ca n-a mai intrat. | Da: un argument la fiecare trimitere. |
| 30.11.2026 | **Un rand vechi din urma e-mailurilor tine loc pentru ORICE magazin al omului daca n-are magazin**, si doar pentru magazinul lui daca a fost completat. | Mai bine un e-mail de bun-venit lipsa la al doilea magazin al unui om care are deja unul decat un val de e-mailuri repetate la lansare. | - |
| 30.11.2026 | **Urma e-mailurilor pe magazin sta in CHEIE (`cheie#magazin`), iar unicitatea veche (om, cheie) ramane.** | Migratia ramane doar de adaugat, codul vechi merge cu ea, iar intoarcerea la codul vechi cere o singura comanda (vezi pasii E4). Varianta cu unicitate noua (om, cheie, magazin) cerea scoaterea celei vechi si lasa codul vechi fara paza in fereastra dintre migratie si deploy. | Da. |
| 30.11.2026 | **Din browser, pe o notificare se mai poate scrie doar `is_read`.** Pana acum rolul logat avea UPDATE pe toate coloanele si o regula care il lasa sa-si rescrie propriile notificari. | Gasit pe drum: cu `business_id` pe rand, un om si-ar fi putut muta o notificare, cu titlul si mesajul lui, in magazinul altcuiva; cand notificarile se vor vedea dupa magazin (E6), ar fi aparut in clopotelul acelui magazin. Codul scria din browser oricum doar `is_read`. La fel e si in productie azi (citit, neschimbat). | Da: un `grant`. |
| 30.11.2026 | **„Comenzi vazute” (clopotelul) e pe (om, magazin), in tabelul nou `stare_membru`.** Acelasi tabel va tine si „ultimul magazin in care a lucrat” (E5), iar cu rolurile (E6) fiecare membru are randul lui. | Semnul unic de pe cont facea ca „marcheaza ca citite” intr-un magazin sa stinga comenzile noi si in celalalt. | - |
| 30.11.2026 | **Magazinul nou isi ia, odata cu abonamentul care il astepta, TOATE facturile de abonament fara magazin ale contului.** | Prima factura a unui abonament platit inaintea magazinului se emite cand magazinul inca nu exista. Caz-limita stiut: doua plati facute inaintea a doua magazine, fara ca vreunul sa fie creat; primul magazin creat le ia pe amandoua (documentul fiscal nu e atins, doar lista din Setari). | Da. |
| 30.11.2026 | **Miezul cronului de e-mailuri automate a iesit din ruta** (`lib/emailuri-automate/rulare.ts`) si a primit un mod de simulare (`?simulare=1`). | Cronul adevarat trimite si isi scrie urma, deci nu se poate rula pe o baza cu oameni doar ca sa vezi ce face. Mutat, acelasi cod ruleaza in probe cu un expeditor fals; simularea e plasa din ziua lansarii. Mutarea e mecanica (corpul neschimbat, sapte inlocuiri numarate). | - |
| 30.11.2026 | **Un e-mail automat REFUZAT de serviciul de trimitere nu mai e socotit trimis** (`sendAutomationEmail` citeste raspunsul). | Gasit pe drum: biblioteca de trimitere nu arunca la un refuz (cheie gresita, prea multe cereri, adresa respinsa), intoarce eroarea. Functia nu o citea, deci numarul raportat de cron numara incercarile, nu plecarile. Urma e scrisa inainte, deci e-mailul refuzat ramane pierdut, nu repetat. | Da. |
| 30.11.2026 | Scenariile cu bani sunt probe automate pe o baza in memorie (`src/lib/probe/baza-in-memorie.ts`), nu rulari in Stripe. | Masina de lucru nu are chei Stripe, nici de test (cheia e doar in Vercel). | Se adauga rularea in Stripe de test, cu el, inainte de lansare. |
| 30.11.2026 | **Actiunile si rutele panoului isi primesc magazinul de la PAGINA, nu din cookie** (40 de actiuni din 9 fisiere, incarcarea de fisiere, 6 rute). | Cookie-ul e al browserului, nu al filei: cu doua file pe doua magazine, o actiune care si-ar lua magazinul din cookie ar scrie in magazinul ales ULTIMA oara, nu in cel de pe ecran. O proba statica tine regula: niciun fisier „use server” si nicio ruta nu citeste cookie-ul, in afara de cel care il scrie. | Nu fara a redeschide gaura. |
| 30.11.2026 | **Un browser lucreaza intr-UN magazin o data.** Cand alegi alt magazin intr-o fila, celelalte file ale panoului arata o fereastra care nu se poate ocoli: „Continua in X” (reincarca) sau „Ramai in Y” (pune magazinul la loc). | Cookie-ul e unul pe browser. Varianta cu magazinul in adresa (`/dashboard/m/<id>/...`) cerea rescrierea tuturor legaturilor din panou. Cu fereastra, nicio fila nu ramane sa arate un magazin in timp ce cadrul ei tine de altul. | Da, cu o lucrare separata (magazinul in adresa). De aratat lui. |
| 30.11.2026 | Schimbarea magazinului duce la `/dashboard`, cu incarcare intreaga. | Pagina pe care erai (o comanda, un produs) tine de magazinul vechi si n-are pereche in cel nou; incarcarea intreaga reface tot cadrul (meniu, clopotel, plan). | Da. |
| 30.11.2026 | Cookie-ul `edinio_magazin` e HttpOnly, de un an, scris doar de actiunea de alegere. „Ultimul magazin folosit” se tine si in baza (`stare_membru.folosit_la`): pe alt calculator, panoul se deschide in magazinul in care ai lucrat ultima oara. In impersonare nu se noteaza „ultimul folosit” al omului si nu se poate adauga un magazin. | Altfel, pe un browser nou, ai fi ajuns mereu in magazinul cel mai nou. | Da. |
| 30.11.2026 | **Variabila `MAGAZINE_MULTIPLE` inchide doar ADAUGAREA.** Comutatorul apare oricui are deja doua magazine. | Contul cu 30 de magazine exista de dinainte si, fara comutator, ar fi ramas in cel mai nou. | Da. |
| 30.11.2026 | **„Adauga un magazin” are doi pasi (datele, apoi planul si plata) si NU are pasul de tema** de la inscriere. Magazinul nou porneste cu tema implicita si se schimba din „Teme”. Datele scrise se tin in browser, pe cont, cat dureaza plata. | Planul cere „datele magazinului, planul si plata, crearea, saltul in el”. Pasul de tema e al inscrierii, cu masuratoarea ei; in panou nu se masoara nimic. | Da: se poate adauga un pas. De aratat lui. |
| 30.11.2026 | **O comanda sau un formular deschise dupa adresa din ALT magazin al omului trec browserul in magazinul lor** (`/dashboard/alt-magazin`, `DoarInMagazinul`). Celelalte pagini cu identificator in adresa (produs, pachet, oferta, fisa de client) raspund „negasit” in alt magazin, ca si pana acum. | Linkul „Vezi comanda” din e-mail deschidea comanda magazinului B sub numele, meniul si clopotelul magazinului A. Trecerea primeste doar un magazin al omului si doar o pagina a panoului acestui site. | Da. |
| 30.11.2026 | **Legaturile din e-mailurile despre un magazin trec prin `/dashboard/alt-magazin`**, iar cele patru e-mailuri de abonament (activat, plata recuperata, plata esuata, magazin suspendat) spun si numele magazinului: „Plan Basic · Nume”, „al magazinului Nume”. | „Reactiveaza magazinul” deschidea abonamentul magazinului in care se afla browserul, adica, la un om cu doua, al celui platit. ⚠ Bucata de text in plus o vad toti comerciantii, si cei cu un singur magazin. De aratat lui. | Da: fara `magazin`, e-mailul e cel de dinainte, cuvant cu cuvant. |
| 30.11.2026 | **Pagina unui utilizator din Admin trimite doar ce s-a schimbat** (planul sau rolul), spune ca planul aratat e cel mai bun dintre magazinele omului si arata planul fiecarui magazin. | Trimitea mereu amandoua, iar planul de pe pagina se scrie pe TOATE magazinele: o schimbare de rol ridica pe tacute, fara plata, magazinele cu plan mai mic. Capcana a aparut odata cu planurile diferite pe magazine. | - |
| 30.11.2026 | In exportul CSV al facturilor din Admin, coloana noua „Magazin” e ULTIMA. | Cine citea fisierul dupa pozitia coloanelor le gaseste pe cele vechi la locul lor. | Da. |
| 30.11.2026 | In baza DEMO, contul de admin a primit un al treilea magazin, „Proba Magazin Nou” (`64d450dc-6133-4bca-953c-b3d724467aeb`, Basic), creat prin pagina „Adauga un magazin” dintr-un abonament in asteptare pus de mana, cum l-ar fi lasat webhookul. Ramane pana la E8. | Pe el se probeaza stergerea unui magazin (D8), prin drumul aplicatiei. | Se sterge in E8. |
| 30.11.2026 | ⚠⚠ **Regulile proprietarului din baza NU s-au rescris. Membrii au primit reguli ALATURATE.** Planul (6.1, E6) cerea rescrierea celor 83 de politici pe o functie comuna si despartirea celor 13 `ALL` in cate patru. | Planul insusi numea asta schimbarea cea mai periculoasa: o regula rescrisa gresit nu da eroare, da o lista goala. Masurat pe baza: toate cele 97 de reguli de proprietar spun acelasi lucru („randul e al unui magazin al meu”), deci nu era nimic de despartit ca sa incapa membrii. Asa: regulile lui raman cuvant cu cuvant, membrii au 120 de reguli noi (`membri_citesc`, `membri_adauga`, `membri_modifica`, `membri_sterg`), iar baza le aduna cu SAU. Accesul de la capat e cel din plan. Proba „proprietarul de ieri” da zero diferente prin constructie, migratia nu are nicio comanda de scoatere, iar frana de urgenta inchide doar membrii. Costul: inca o functie mica socotita o data pe interogare. De aratat lui. | Da: unificarea pe o singura functie se poate face oricand dupa, ca lucrare de curatenie. |
| 30.11.2026 | **Magazinul, setarile si abonamentul lui le citeste ORICE membru activ**, indiferent de rol. Planul spunea „setarile: citire doar cu `integrari.administreaza` sau `setari.*`”. | Le cere fiecare pagina a panoului: 106 fisiere citesc setarile, iar cadrul citeste abonamentul la fiecare pagina (fara el, un membru ar fi trimis la reactivarea unui magazin platit). Vederea de setari NU decripteaza cheile integrarilor pentru un om logat, nici macar pentru proprietar: le intoarce criptate. Randul de abonament poarta si identificatorii Stripe ai magazinului; nu sunt secrete, dar un membru curios ii poate citi chemand baza direct. De aratat lui. | Da, cu mutarea acestor citiri pe server (multa munca in E7). |
| 30.11.2026 | **In setari, un membru schimba doar coloanele modulului lui.** Un declansator pe tabelul de setari verifica fiecare coloana schimbata de un membru; o coloana neimpartita (asa porneste orice coloana noua) o schimba doar proprietarul. Cele 87 de coloane sunt impartite in `src/lib/acces/permisiuni-baza.ts`. | Setarile sunt UN rand in care stau si cheile integrarilor, si continutul paginilor, si TVA-ul. O regula pe rand i-ar fi lasat unui om cu voie doar la pagini sa rescrie, chemand baza direct, cheia de la facturare sau contul in care intra banii. `page_content` tine de multe module (meniu, sectiuni, campuri de checkout, adrese de pagini): il schimba oricine are voie la unul dintre ele; nu contine secrete. | Da. |
| 30.11.2026 | **Scrierea e deschisa membrilor in baza doar pe 15 tabele**: cele in care codul scrie azi cu drepturile omului logat (comenzi: doar modificare; produse, categorii, branduri, discounturi, oferte, pagini, formulare, mesaje, media, sabloane SMS, segmente, cosuri, retururi). Comenzile si clientii nu se adauga si nu se sterg din browser de catre un membru; magazinul insusi il modifica in baza doar proprietarul. | Planul: „scrierea numai acolo unde codul scrie azi cu drepturile utilizatorului; restul raman pe server, sub poarta”. Masurat pe arborele de sintaxa: 2.635 de lanturi `.from(tabel)`, 1.884 cu cheia de serviciu. Urmarea pentru E7: actiunile care scriu in `businesses` cu drepturile omului trebuie, pentru un membru cu `setari.*`, sa scrie prin server. | Da: un rand in `permisiuni-baza.ts`. |
| 30.11.2026 | **Tabela „tabel -> permisiune”** (81 de tabele ale magazinului): tabelele integrarilor se citesc cu `integrari.vede`; listarile de pe marketplace-uri si cu `produse.vede`, iar comenzile, retururile si AWB-urile venite din marketplace-uri si cu `comenzi.vede`; statisticile doar cu `statistici.vede`; formularele se citesc si cu `mesaje.vede`; paginile si cu `design.editeaza`. | E „tabela de corespondenta” din plan, facuta din ce citeste fiecare zona a panoului. E stratul gros: deosebirile fine le tine poarta de pe server. De revazut de el, rand cu rand, in `src/lib/acces/permisiuni-baza.ts`. | Da: se schimba un rand si se ruleaza din nou bucata generata. |
| 30.11.2026 | **Notificarile magazinului le vad membrii cu `panou.vede`** (nu si pe cele ale contului proprietarului), iar fiecare membru isi tine singur clipa pana la care le-a vazut (`stare_membru.notificari_vazute_la`). **Facturile abonamentului** le vad doar cei cu `abonament.vede`. | Notificarea are un singur semn „citita”: un membru care l-ar bifa ar stinge-o si pentru ceilalti. | Da. |
| 30.11.2026 | **Echipa in baza:** fiecare om isi vede randul LUI de membru; lista echipei si invitatiile se vad cu `echipa.vede`, jurnalul cu `jurnal.vede`; rolurile proprii ale unui magazin le vad membrii lui activi. Proprietarul nu poate fi pus membru in magazinul lui, iar un rol trebuie sa fie de sistem sau al aceluiasi magazin (declansator, plus aceeasi conditie in functia de membru). | Un om suspendat trebuie sa poata afla ca e suspendat; un rol al altui magazin poate purta alte permisiuni decat crede cel care il da. | Da. |
| 30.11.2026 | Cele patru functii cu drepturi depline care isi verifica singure proprietarul (`catalog_cauta`, `catalog_pagina`, `catalog_randuri`, `cont_rupe_legaturile`) primesc si membrii prin schimbarea UNUI rand din corpul lor de acum, nu prin rescrierea corpului din memorie. | O functie schimbata intre timp in productie nu e calcata; daca randul nu se gaseste, migratia se opreste. | - |
| 30.11.2026 | In baza DEMO stau persoanele de proba ale rolurilor: in Casa Lumen, cate un membru pe fiecare rol de sistem (Andrei Munteanu administrator, Elena Dumitrescu manager, Radu Marinescu agent, Alina Georgescu responsabil produse, „Proba Nou” operator), Victor Stanciu cu rolul propriu „Statistici si SMS”, un cont „Proba Onboarding” ca administrator SUSPENDAT; Radu e si operator in magazinul lui Popa. | Fara ele, matricea rolurilor nu are pe cine masura. Raman pentru E7 si E8. Conturile folosite ca repere (`...0001`, `...0004`, `...0005`, `...0009`, `...0010`) nu sunt membri nicaieri, ca reperul sa ramana stabil. | Pleaca odata cu baza demo. |
| 30.11.2026 | **Fiecare functie isi scrie permisiunea in cod, la chemarea portii** (`magazinulMeu(supabase, user.id, magazin, "comenzi.editeaza")`), nu intr-un tabel separat. Lista „functie -> permisiune” se scoate din cod (`npm run permisiuni-functii`), sta in depozit (`permisiuni-pe-functii.json`) si are un rezumat de citit (`PERMISIUNI-PE-FUNCTII.md`). Planul vorbea de o singura functie, `cereAcces(permisiune, magazin)`. | Cele 4 functii ale portii existau deja si intorc raspunsul bazei, pe care se sprijina tot codul din jurul lor. Cerinta e un argument OBLIGATORIU: o chemare fara ea nu se compileaza. O proba cade cand lista scrisa nu mai e cea din cod, deci o permisiune schimbata se vede intr-un rand. | Da. |
| 30.11.2026 | **Pe marketplace-uri sunt trei feluri de fapte.** Conectarea, cheile, setarile si legaturile cu contul lor: `integrari.administreaza`. Listarile (publicare, retragere, maparea categoriilor, sincronizarea unui produs): cine administreaza integrarile SAU cine editeaza produse. Comenzile, AWB-urile si retururile venite de acolo: permisiunile de comenzi si de retururi. | Altfel managerul („conduce vanzarea de zi cu zi, nu schimba integrarile”) n-ar fi putut publica un produs pe eMAG, emite un AWB eMAG sau rezolva un retur Trendyol. | Da: liste in `cerinte.ts`. |
| 30.11.2026 | **Banii inapoi la client (rambursarea prin Netopia, iPay, Klarna, Revolut, tbi) si stergerea unei comenzi cer `comenzi.anuleaza`.** Trecerea unei comenzi in „Anulata” sau „Rambursata” la fel; orice alta schimbare de stare cere `comenzi.editeaza`. Eticheta permisiunii a devenit „Anuleaza si sterge comenzi, ramburseaza plati”. | Nu exista o permisiune separata de rambursare. Agentul si operatorul nu o au; managerul si administratorul da. | Da (o permisiune noua, daca o vrea). |
| 30.11.2026 | **„Testeaza conexiunea” si „incarca datele contului” cer `integrari.administreaza`**, si cand folosesc cheia deja salvata. Un om care doar vede integrarile nu le poate porni. | Trimit catre furnizor credentiale tastate sau cheia salvata a magazinului. | Da. |
| 30.11.2026 | **Facturarea automata trece cu ORICE fapta pe comanda** (editare, anulare, AWB, factura), nu doar cu `comenzi.facturi`. La fGO, Oblio, Factureaza.ro si Facturis emiterea a iesit din actiunea butonului intr-o functie interna care primeste cerinta. | E automatizarea magazinului, nu hotararea omului care a schimbat starea. Cu regula veche, o stare schimbata de un om fara `comenzi.facturi` ar fi lasat comanda nefacturata, in tacere. | Da. |
| 30.11.2026 | **In `businesses` un membru scrie doar prin server**: poarta, apoi cheia de serviciu, pe identificatorul magazinului verificat (`updateBusiness`, „Publică”, Setari > General, legarea si dezlegarea domeniului, datele firmei la plata). La `updateBusiness` fiecare coloana isi cere permisiunea ei (comutatoarele din Integrari: `integrari.administreaza`; infatisarea si publicarea: setari sau design; restul: `setari.magazin.editeaza`). La fel cheile din `page_content` scrise prin `updatePageContent`. | Baza lasa doar proprietarul sa scrie acolo. Cu drepturile unui membru, scrierea n-ar fi schimbat niciun rand si n-ar fi spus nimic. | - |
| 30.11.2026 | **Datele demo ale unei teme (aplicarea cu date demo, „Pune la loc”, „Sterge datele demo”) cer, pe langa `design.editeaza`, si `produse.editeaza` si `produse.sterge`.** Se intreaba inainte de orice schimbare. | Datele demo sunt produse si categorii adevarate din catalog. | Da. |
| 30.11.2026 | **Jurnalul magazinului scrie singur, din poarta**: faptele membrilor (mereu), faptele facute de suportul Edinio din contul omului (mereu, marcate) si faptele proprietarului doar intr-un magazin care are echipa. Aceeasi fapta a aceluiasi om se scrie o data la 30 de secunde. Randul spune omul, rolul si permisiunea folosita („Editeaza comenzi”), nu si asupra carui lucru: detaliul pentru faptele sensibile se scrie in E8, odata cu pagina jurnalului. | Planul (5.7) cerea „la fiecare fapta”. Pentru un comerciant fara echipa jurnalul n-ar spune nimic nou si ar creste cu fiecare apasare a fiecarui magazin. | Da: un rand in `jurnal.ts`. |
| 30.11.2026 | **Pagina de Setari se deschide oricarui om din echipa** (are si setarile CONTULUI lui: nume, parola, securitate). Datele magazinului le primeste doar cine are una dintre vederile de setari; altfel sectiunile magazinului raman goale. | Setarile contului sunt ale fiecaruia. Ascunderea sectiunilor pe care omul nu le poate deschide vine in E8. | Da. |
| 30.11.2026 | **Paginile „editeaza” (produs, pachet, oferta) se deschid cu vederea modulului**, iar salvarea cere editarea. Paginile „adauga” cer editarea. | Agentul si operatorul trebuie sa poata citi fisa unui produs. Butoanele pe care nu le pot folosi se ascund in E8. | Da. |
| 30.11.2026 | **Meniul panoului se face dupa rol** (bara laterala si sertarul de pe telefon): fiecare intrare isi spune cerinta, aceeasi cu a paginii ei (o proba le compara). Bara de jos de pe telefon, butonul „Adauga”, legatura „Setari” si cardurile din panoul principal nu sunt inca filtrate: E8. | Fara el, un membru vedea legaturi care il intorceau in panou. | - |
| 30.11.2026 | **Un membru intr-un magazin INACTIV** (abonament expirat) vede o pagina care ii spune ca magazinul trebuie reactivat de proprietar sau de un administrator, cu lista celorlalte magazine in care lucreaza. Administratorul membru vede pagina de plata. | Pagina veche citea doar magazinele proprii: pe un membru l-ar fi plimbat la nesfarsit intre panou si reactivare. | - |
| 30.11.2026 | **Un om primit intr-o echipa nu e trimis la pasii de deschidere a unui magazin** (cadrul panoului il lasa daca e membru undeva). Stratul de intrare (`middleware.ts`) inca il trimite acolo daca n-are niciun magazin al lui: se rezolva in E8, la acceptarea invitatiei. | Altfel n-ar ajunge niciodata in panoul in care a fost invitat. | - |
| 30.11.2026 | **Orice om logat poate urca un fisier (cu limita de rata); in biblioteca unui magazin fisierul intra prin poarta**, cu `media.incarca` sau cu permisiunea de a edita produse, pagini, formulare, design ori setarile magazinului. | Un om care editeaza produse trebuie sa le poata pune poze. | Da. |
| 30.11.2026 | **`comenzi.creeaza` nu e ceruta de nicio functie.** Panoul nu are adaugare de comenzi de mana; permisiunea ramane in matrice pentru cand va avea. | Gasit la revederea listei. | - |
| 30.11.2026 | In baza DEMO, contul de admin (`...0001`, persoana de reper) are un rand de membru SUSPENDAT in magazinul lui Popa (`...0004`), ca Operator comenzi. E singurul cont cu o sesiune adevarata in browser, deci cu el s-au probat rolurile; rolul si starea s-au schimbat din baza. Tot din proba au ramas 4 randuri in jurnalul acelui magazin. | Nu se intra in contul nimanui si nu se fabrica sesiuni. Randul se scoate prin aplicatie in E8 („scoti omul”); stergerea directa cere confirmarea lui in conector. | - |
| 30.11.2026 | **Regulile dintre oamenii unei echipe** (`lib/echipa/reguli.ts`): rolul de Administrator il da si il ia doar proprietarul (la invitare, la schimbarea rolului, la suspendare si la scoatere); nimeni nu da un rol cu drepturi pe care nu le are si nu schimba un om mai puternic decat el; nimeni nu-si schimba singur rolul ori starea (poate doar sa plece). | Planul (D12) spunea doar „administratorul nu atinge proprietarul”. Fara regula „nu poti da ce nu ai”, un om cu un rol propriu care are doar echipa si-ar fi facut singur un rol cu tot. | Da. |
| 30.11.2026 | **Locurile din echipa**: se numara membrii (activi si suspendati) si invitatiile care asteapta; una expirata nu tine locul. Dupa trecerea pe un plan mai mic, oamenii in plus raman, dar nu se mai poate invita nimeni pana nu se elibereaza un loc. | Un om suspendat poate fi reactivat oricand, deci isi tine locul. Sa scoti singur oameni la schimbarea planului ar fi o fapta pe care n-a cerut-o nimeni. | Da. |
| 30.11.2026 | **Invitatia**: 7 zile, un jeton de 256 de biti tinut in baza doar ca amprenta, o singura invitatie deschisa pe adresa intr-un magazin (a doua o retrage pe prima), retrimiterea da jeton NOU. Se accepta doar din contul cu adresa la care a plecat. Un magazin trimite cel mult 30 de invitatii pe ora. | Cine citeste tabelul nu poate accepta in locul altcuiva; legatura dintr-un e-mail vechi nu mai deschide nimic dupa retrimitere. Limita: platforma nu e un serviciu de trimis e-mailuri. | Da. |
| 30.11.2026 | **Omul fara cont isi face contul chiar pe pagina invitatiei**, pe adresa la care a primit-o (n-o poate schimba), fara pasii de deschidere a unui magazin si fara plan. Nu primeste e-mailul de bun-venit al comerciantilor si nu e numarat ca inscriere in masurarea de marketing. | Jetonul din e-mail e chiar dovada ca adresa e a lui. Un om din echipa nu e un comerciant nou. | Da. |
| 30.11.2026 | **Pagina invitatiei nu incarca niciun script strain** (nici masurare, nici pixeli) si nu-si trimite adresa mai departe (`referrer: no-referrer`). De aceea nu sta in grupul paginilor de intrare in cont. | Adresa ei poarta jetonul. | - |
| 30.11.2026 | **Un om primit intr-o echipa are pasii de deschidere a unui magazin socotiti incheiati** (ii pune baza, la acceptare). Asa, intrarea in cont il duce in panou, iar e-mailurile „termina-ti magazinul” nu-i mai pleaca. Daca ramane fara niciun magazin (scos, suspendat, ori si-a sters singurul magazin), panoul ii arata un ecran al lui, cu „Deschide un magazin”. | Starea asta era o bucla intre panou si pasii de deschidere (se putea ajunge in ea si inainte, dupa stergerea unui magazin din Admin). | Da. |
| 30.11.2026 | **Un om care e doar membru isi poate deschide PRIMUL magazin din „Adaugă un magazin”**, fara sa fie numit in `MAGAZINE_MULTIPLE`. | Pentru el nu e „inca un magazin”. Plata si crearea il lasau deja sa treaca; doar pagina si butonul il opreau. | Da. |
| 30.11.2026 | **Mutarea proprietatii se face pe loc, catre un om ACTIV din echipa, fara acceptul lui.** Fostul proprietar ramane in echipa, ca Administrator. Abonamentul si cardul salvat raman ale magazinului: urmatoarea plata se ia de pe acelasi card, pana il schimba noul proprietar (i se spune in clar inainte). Notificarile, facturile abonamentului, domeniile si urma e-mailurilor automate ale magazinului trec pe noul proprietar; tichetele de suport raman ale omului care le-a scris. | Omul e deja in echipa, ales de proprietar. O acceptare ar fi cerut un tabel nou si o stare „in asteptare”. | Da (un pas de acceptare, daca il vrea). |
| 30.11.2026 | **Mutarea proprietatii si stergerea magazinului cer numele magazinului scris de mana si parola contului** (un cont intrat doar cu Google nu are parola: la el raman numele scris si sesiunea confirmata), cel mult 5 incercari la un sfert de ora, si nu se pot face dintr-un cont preluat de suportul Edinio. | Sunt singurele doua fapte din panou care nu se mai pot intoarce. Stergerea contului cere deja parola. | Da. |
| 30.11.2026 | **Stergerea unui magazin**: abonamentul de plata se anuleaza pe loc INAINTEA stergerii (unul impartit cu alt magazin nu se atinge), domeniul propriu se scoate din rutare daca nu-l mai foloseste alt magazin, apoi magazinul pleaca intr-o singura cerere, cu tot ce tine de el. „Nu stiu” (abonament necitit, serviciu de plati cazut) opreste stergerea. **Fisierele din depozite nu se sterg** (o poza poate fi folosita si de alt magazin al omului). **Un magazin cu peste 6.000 de produse si comenzi la un loc e refuzat din panou** si trimis la suport. | Cererile catre baza au o limita de 8 secunde; masurat, ~480 de produse si comenzi pleaca in 0,2 secunde. Varianta fara limita (o functie in baza, cu 120 de secunde) contine o comanda de stergere, iar conectorul bazei cere pentru ea confirmarea lui: de hotarat impreuna la E9. | Da. |
| 30.11.2026 | **La invitare rolul se ALEGE** (lista nu vine cu un rol pus). | Primul din lista e Administrator: o invitatie trimisa din graba ar fi dat tot. Vazut in browser. | Da. |
| 30.11.2026 | **Setarile se deschid oricui din echipa; sectiunile se aleg dupa rol**, iar una pe care omul o vede fara s-o poata schimba (managerul, la Livrare) se arata blocata, cu o nota. Cerinta de salvare a fiecarei sectiuni e chiar permisiunea ceruta de server (o proba le compara). „Email” (expeditorul si sabloanele) tine de integrari, „Notificări” de setarile magazinului: asa le cere serverul din E7. | - | Da. |
| 30.11.2026 | **Pe telefon, un om din echipa are in bara de jos filele pe care le poate deschide** (locurile libere se umplu cu ce mai poate deschide, apoi cu Suport si Setari). Fara nimic de adaugat (agentul, operatorul), bara e dreapta, fara butonul rotund. Bara proprietarului e neschimbata. | Un buton rotund care nu deschide nimic ar fi un buton mort in mijlocul ecranului. | Da. |
| 30.11.2026 | **Panoul principal**: lista de pornire, oferta de ajutor si butonul de publicare sunt ale proprietarului (publicarea: si ale cui are setarile magazinului sau designul). Cifrele de vanzari le vede cine vede comenzile; cutia cu rata de conversie, cine vede statisticile. „Promovează-ți magazinul”, „Scapă de Stoc”: proprietarul si cine administreaza integrarile. | Un om fara voie ar fi vazut cutii cu zero, care nu sunt adevarate. | Da. |
| 30.11.2026 | **Fiecare fapta a echipei scrie in jurnal un rand cu detaliu** (cine, catre cine, din ce rol in ce rol), iar randul general al portii pentru aceeasi apasare nu se mai scrie. | Doua randuri despre acelasi lucru ar fi ingreunat cititul. | - |
| 30.11.2026 | **Ce nu poate face un om se arata in doua feluri**: butoanele din liste se ASCUND (sterge, exporta, emite), iar un formular pe care il poate doar vedea se arata BLOCAT, cu nota „Poți doar să vezi” (produsul, pentru agentul de vanzari; Livrare, pentru manager). | Un buton care raspunde „nu ai voie” e un buton mort; un formular ascuns l-ar lasa pe om fara informatia pe care are voie s-o vada. | Da. |
| 30.11.2026 | **Pagina unei integrari e blocata TOATA pentru cine nu administreaza integrarile**, inclusiv faptele de listare de pe easySales si Google Merchant si conturile ori setarile eMAG, Trendyol si About You. E mai strict decat serverul, care lasa unele dintre ele si cu `produse.editeaza`. | Paginile acelea amesteca chei, setari si listari; despartirea lor buton cu buton ar fi cerut rescrierea a 11 componente. Niciun rol de sistem nu pierde nimic: cele care vad integrarile fara sa le administreze (managerul) nu aveau oricum voie la listari. | Da. |
| 30.11.2026 | **14 fapte raman la vedere pentru un rol PROPRIU care le-ar vedea fara sa le poata face** (11 componente de listare pe marketplace-uri, cosurile abandonate si automatizarile lor, campaniile SMS): lista e in `lib/acces/butoane-dupa-rol.ts`, cu motivul fiecareia, iar o proba cade daca un rol de SISTEM ajunge la vreuna. | Un rol propriu cu „vede” fara „face” pe modulele acelea e o alegere a proprietarului; serverul refuza oricum fapta. | Da: se ascund si ele. |
| 30.11.2026 | **Editorul, pentru un om care are doar paginile (managerul)**: isi poate edita paginile proprii; designul il vede blocat, cu nota; fila „Setări” a editorului cere designul, setarile magazinului si setarile de vanzare la un loc; ciorna de design e doar de citit (nu poate publica, renunta ori umbla la istoric). | Fila „Setări” scrie in toate trei; o ciorna schimbata de cine n-are designul ar fi publicata apoi de altcineva, fara sa stie. | Da. |
| 30.11.2026 | **Deschiderea unei pagini nu se scrie in jurnal**, chiar daca pagina cere o permisiune de fapta (editorul, „Produs nou”). | Vazut in browser: jurnalul scria „Adaugă și editează pagini” cand managerul doar deschidea editorul, si chiar la preincarcarea paginii de catre o legatura din meniu. | - |
| 30.11.2026 | **Un rol propriu care are doar `setari.magazin.editeaza` nu ajunge la datele magazinului** (nume, contact, retele): ele stau in editor, in fila „Setări”, care cere si designul, si setarile de vanzare. Cardul „Datele magazinului” din Setari > General se arata doar cui le are pe toate trei. | Datele magazinului s-au mutat in editor la lansarea editorului unic (11.11.2026). Niciun rol de sistem nu e in situatia asta. | Da: o pagina separata pentru ele. |
| 30.11.2026 | **Jurnalul scrie un rand cu DETALIU** pentru: pretul unui produs (de la cat la cat) si preturile schimbate in masa; stergerea unui produs, a mai multora, a unei comenzi, a unei categorii, a unui brand, a unor fisiere si a datelor unor clienti; exportul de comenzi si de clienti; plata unui abonament pornita, pagina de plati deschisa, plata reincercata, plata unui domeniu. **In plus fata de lista din plan: rambursarile** (comanda, suma, procesatorul). Randul general al portii pentru aceeasi apasare nu se mai scrie. | Planul (5.7) numea „pret, stergere, export de clienti, chei de integrari, echipa, abonament”. O rambursare e bani care pleaca din magazin: fara suma si comanda, randul „Anulează și șterge comenzi, rambursează plăți” n-ar fi spus nimic. | Da. |
| 30.11.2026 | **Fapta cu detaliu a PROPRIETARULUI se scrie numai intr-un magazin cu echipa** (ori cand o face suportul din contul lui), ca si randul portii. Faptele echipei (invitatii, roluri) se scriu mereu. | Altfel fiecare pret schimbat de fiecare comerciant ar fi lasat un rand pe care nu-l citeste nimeni. | Da: un rand in `jurnal.ts`. |
| 30.11.2026 | **La datele clientilor, jurnalul tine CATI, niciodata cine** („A șters datele unor clienți, 3 clienți”). | Numele tocmai a fost sters din comenzi la cererea omului; n-are voie sa ramana scris in jurnal. | - |
| 30.11.2026 | **Integrarile: randul din jurnal spune LA CE integrare s-a umblat, nu si ce anume s-a schimbat acolo** („Conectează integrări și le schimbă cheile, Netopia”). Numele vine din cod: fisierul de actiuni al fiecarei integrari isi ia poarta cu numele ei (`poartaIntegrarii`, 60 de fisiere, 53 de nume). Toate faptele trecute prin fisierul acela ii poarta numele, deci si un AWB („Emite și anulează AWB-uri, Sameday”). Doua integrari atinse in aceeasi jumatate de minut sunt doua randuri. | Planul cerea detaliu la „chei de integrari”. Un rand „s-au schimbat cheile”, scris dupa reusita, ar fi cerut cate o scriere de mana in ~115 functii cu forme diferite. Numele luat din adresa paginii ar fi fost mai ieftin, dar il scrie browserul: un om din echipa si-ar fi putut ascunde schimbarea cheilor de plata sub alt nume. | Da: randuri „a conectat” / „a deconectat”, functie cu functie. |
| 30.11.2026 | **Ce face omul in pagina de plati (Stripe) nu ajunge in jurnalul magazinului**: schimbarea planului ori anularea se vad in Setari > Abonament si in facturi. Jurnalul spune cine a deschis pagina de plati si cand. Nici planul schimbat de suport din Admin nu se scrie in jurnalul magazinului (e in jurnalul de admin). | Schimbarea o aduce Stripe, fara om. Un rand „de sistem” s-ar scrie din `scrieAbonament`, care e cod de bani probat doar cu un serviciu fals (fara chei Stripe de test aici). De hotarat cu el, odata cu rularea scenariilor de plata. | Da. |
| 30.11.2026 | **Exportul de clienti trece prin poarta**: fisierul se compune tot in browser, din clientii deja incarcati, dar butonul intreaba intai serverul, care verifica `clienti.exporta` si lasa urma (cine, cati). Pana acum permisiunea nu era ceruta nicaieri pe server. | ⚠ Nu e o paza de date: cine VEDE clientii ii poate copia si de pe ecran. E paza butonului si urma faptei. | Da. |
| 30.11.2026 | **Un cont nu se sterge cat timp vreun magazin al lui are oameni in echipa** (activi ori suspendati). Mesajul spune in ce magazin si ce e de facut: muta proprietatea, scoate oamenii ori sterge magazinul. Invitatiile care asteapta nu opresc stergerea. Un cont care e doar membru se sterge fara nicio intrebare in plus (locurile lui din echipe pleaca odata cu el; randurile lui din jurnal raman, cu numele). Se verifica dupa parola si inaintea anularii abonamentelor; „nu stiu” opreste stergerea. | Riscul din plan („stergerea unui cont care are magazine si membri: date orfane”). Masurat pe legaturile tabelelor: nu raman date orfane, dar oamenii din echipa s-ar fi trezit fara magazin, fara niciun cuvant. | Da. |
| 30.11.2026 | **Magazinul de proba de pe demo („Proba Magazin Nou”) NU a fost sters.** Din interfata, stergerea cere parola contului, pe care nu o introduc; un script cu cheia de serviciu ar fi ocolit confirmarea pe care conectorul bazei i-o cere LUI la orice stergere. | Il sterge el, din Setari > Proprietate, pe demo: e si proba stergerii unui magazin pana la capat, care altfel lipseste. | - |
| 30.11.2026 | **Textele noi din panoul de Admin sunt cu diacritice**, desi vecinele lor din aceleasi pagini sunt fara. | Regula lui pentru panou. Paginile de Admin au ramas amestecate; nu le-am rescris. | Da. |
| 30.11.2026 | **Drumul de intoarcere al migratiilor e probat pe o baza goala ridicata din schema de referinta, nu pe demo** (planul spunea „probat pe demo”). Baza e un Postgres care ruleaza in memoria unui proces (PGlite 0.6.1, adica Postgres 19; productia e 17.6), instalat intr-un dosar temporar, in afara proiectului. | Pe demo, comenzile de scoatere cer confirmarea lui in conector, iar migratiile trebuie sa ramana acolo pentru probe. Masina de lucru nu are PostgreSQL ori Docker. Baza goala are si un castig: e schema PRODUCTIEI, nu a demo-ului, care difera de ea in cateva locuri. | - |
| 30.11.2026 | **Poarta `coloane-cerute-exista` verifica acum si tabelele lucrarii** (sase tabele noi si `business_id` pe trei vechi). | Lista ei de tabele e inchisa si nu le cuprindea: inaintea urcarii ar fi spus „OK” fara sa le fi intrebat, adica exact cazul pentru care exista (cod urcat inaintea migratiei). | - |
| 01.12.2026 | **Citirile nu lasa urma in jurnalul magazinului.** O functie care doar intreaba (o lista, o previzualizare, o cautare, un pret), dar cere o permisiune de fapta, isi inveleste cerinta in `citire(...)`: poarta verifica la fel, urma lipseste. Insemnate: 85 de functii si cititorul cheii salvate a unei integrari. | In browser, simpla deschidere a paginii de teme scria „Editează designul și temele”, iar a paginilor SMSO si Oblio, „Conectează integrări și le schimbă cheile”, fara numele integrarii. Planul (5.7) cere in jurnal ce SCHIMBA ceva. | Da: se scoate `citire(...)` de la functia respectiva si din lista din `citirile-nu-lasa-urma.test.ts`. |
| 01.12.2026 | **„Testează conexiunea”, diagnosticele si incarcarea datelor unui cont de la furnizor nu se scriu in jurnal**, nici preturile, punctele de ridicare si optiunile cerute de fereastra de AWB. Raman fapte, cu urma: trimiterile de proba care costa ori ajung la un om (SMS, e-mail, apel), validarea unui borderou (nu se poate intoarce), verificarile care rescriu starea unui AWB ori a unei oferte, capetele conectarilor (Google, OLX, Stripe). | Folosesc cheile, nu le schimba. Altfel randul „Conectează integrări și le schimbă cheile” aparea fara sa se fi schimbat nimic, iar „Emite și anulează AWB-uri” la simpla deschidere a ferestrei. ⚠ Urmarea: jurnalul nu mai spune ca un om a APASAT „Testează conexiunea”. | Da, functie cu functie. |
| 01.12.2026 | **Fereastra de stergere a unui rol pe care il are cineva nu mai ofera stergerea**: spune cati oameni il au si ce e de facut („Dă-i întâi alt rol, din Membri”), cu un singur buton, „Am înțeles”. | Butonul „Șterge rolul” ducea de fiecare data la refuzul serverului. | Da. |
| 01.12.2026 | **Intrarea din Admin in contul unui om de proba („Conectare ca utilizator”) NU s-a facut**, desi el a cerut proba „de la cap la coada”. Clicul a fost refuzat de paza sesiunii in care lucrez („acces neautorizat”). N-am cautat alt drum (cererea facuta direct din pagina ar fi fost o ocolire). | Intrarea in contul altcuiva, fie si de proba, cere vorba lui anume. | Se face cand o cere el; pasii sunt in jurnalul probei. |
| 01.12.2026 | **Un membru al unui magazin cu abonamentul expirat nu poate pleca din echipa lui** (pagina „Magazinul ... este inactiv” n-are „Pleacă din echipă”; magazinul ii ramane in lista). Lasat asa. | Nu strica nimic: omul vede ce e de facut si trece in celelalte magazine. Un buton nou pe pagina de reactivare e o functie in plus, de hotarat cu el. | Da. |
| 01.12.2026 | **Prima mutare de proprietate s-a facut din baza, nu din ecran**, la cuvantul lui („Muta tu tot.”), pentru doua magazine ale aceluiasi comerciant. Fostele conturi au ramas Administrator in magazinul lor (asa face functia); nu le-am scos din echipa. | El a cerut-o; comerciantul isi dovedise deja firma (acelasi CUI si acelasi nume pe toate trei conturile). Scoase din echipa, oamenii care intra cu ele ar fi ramas pe dinafara fara niciun cuvant. | Da (noul proprietar le poate da inapoi ori ii poate scoate din echipa). |
| 01.12.2026 | **Omul unui eveniment de plata e proprietarul de ACUM al magazinului platit**, nu contul din metadatele abonamentului: pe numele lui se scriu factura, e-mailul si notificarea de plata esuata si e-mailul de plata recuperata. Cu mai multe magazine ale unor oameni diferiti pe acelasi abonament, ori fara magazin, ramane contul din eveniment. | Dupa o mutare de proprietate (ori cand plateste un administrator din echipa) contul din metadate nu mai e cel care raspunde de magazin, iar factura scrisa pe numele lui nu apare la proprietar. | Da. |
| 01.12.2026 | **Stergerea contului se opreste cand clientii de plata ai omului nu se pot citi** („Nu am putut verifica abonamentele tale, deci contul nu a fost șters.”). Pana acum o lista care putea fi incompleta doar se scria in jurnalul serverului. | Aceeasi regula ca la echipe, cu doua randuri mai sus in aceeasi functie: „nu stiu” opreste o fapta care nu se mai poate intoarce. | Da. |
| 01.12.2026 | **Clientul de plata de pe coloana veche a contului nu mai e socotit al omului daca apare pe randul unui magazin strain**, iar la mutarea proprietatii se scoate de pe contul ramas fara nimic. Unul care nu apare pe niciun rand ramane al omului. | Altfel fostul proprietar si-ar fi sters contul si ar fi anulat abonamentul unui magazin care nu mai e al lui. | Da (migratia A4 rulata din nou). |
| 01.12.2026 | **La mutarea proprietatii, urmele e-mailurilor despre OM (inscriere, inactivitate) raman ale omului; cele despre magazin trec, iar una a carei cheie se ciocneste trece cu cheia pe magazin.** Pana acum treceau toate, iar cea ciocnita ramanea pe fostul proprietar. | Urma ramasa in urma ii aducea noului proprietar acelasi e-mail inca o data; urma despre om, mutata, ii lua un e-mail pe care nu-l primise. | Da (migratia A4 rulata din nou). |
| 01.12.2026 | **Iesirea de urgenta `ABONAMENT_DE_PE_CONT=1` acopera doar ce descrie contul**: magazinul cel mai vechi al contului si magazinele fara rand propriu; un magazin platit separat isi citeste randul. Daca randurile nu se pot citi, planul contului le acopera pe toate. | Dupa prima mutare, contul cu trei magazine poarta planul celui mai vechi (Basic); citite de pe el, un magazin Ultra si unul Premium ar fi fost tratate ca Basic. | Da. |
| 01.12.2026 | **Randurile scrise de un om intr-un magazin raman ale magazinului cand omul isi sterge contul** (biblioteca media, importurile, sursele de stoc): coloana autorului a devenit optionala, cu `on delete set null` (migratia A6). Randurile magazinelor deja mutate NU s-au trecut pe numele noului proprietar: coloana spune cine a scris randul, nu al cui e. | Pana acum stergerea contului unui membru ori a fostului proprietar ar fi sters din magazin fisierele, importurile si sursele de stoc scrise de el. Schimbarea e in baza, deci tine oricine ar sterge contul si pe orice drum. | Da (sectiunea A6 din fisierul de intoarcere). |
| 01.12.2026 | **Plata unui domeniu se scrie pe numele proprietarului de ACUM al magazinului** (comanda, domeniul, factura), nu al celui care a platit. Lista „Domeniile tale” o vede in continuare numai proprietarul. | Plata o poate deschide un membru cu voie la abonament; scrise pe numele lui, proprietarul nu si-ar fi vazut domeniul, mutarea proprietatii nu l-ar fi luat, iar contul membrului, sters, l-ar fi sters. | Da. O regula de citire pentru membri (sa vada si ei domeniile magazinului) ramane de hotarat. |
| 01.12.2026 | **Vestea „Un feed de stoc a fost oprit” merge la proprietarul de ACUM al magazinului**, nu la cel care a configurat sursa. | Dupa o mutare de proprietate acela e fostul proprietar, iar cand a configurat-o un membru, proprietarul nu afla ca stocurile nu se mai aduc la zi. | Da. |
| 01.12.2026 | **`privat.compara_abonamentele()` a ramas cum era**, desi din ziua asta intoarce randuri si pentru starea corecta (magazine platite separat de planul contului). | Asa e scrisa (de aceea are coloana `sursa`) si asa raspunde la intrebarea de dinaintea scoaterii lui A1: ce abonamente exista doar pe magazin. Oglinda de pe cont se verifica cu interogarea din jurnal. | - |
| 01.12.2026 | **O plata confirmata creeaza un magazin numai daca a fost facuta pentru un magazin nou si abonamentul ei e in viata si la zi**; randul scris din sesiune poarta data pana la care a platit Stripe. O sesiune fara semnul „magazin nou” merge doar pe plata care asteapta deja in tabel. | Identificatorul sesiunii vine din browser, iar Stripe arata „platita” orice sesiune platita candva: cea a magazinului existent ori una veche dadeau inca un magazin, neplatit. | Da. |
| 01.12.2026 | **Factura unei plati facute pentru un magazin care inca nu exista iese pe firma data la plata**, nu pe firma altui magazin al contului. | Al doilea magazin poate fi al altei firme; o factura fiscala gresita se storneaza. | Da. |
| 01.12.2026 | **Stergerea unui cont (de catre om ori din Admin) anuleaza tot ce l-ar mai putea taxa si se OPRESTE daca o anulare cade**; din Admin trece si prin poarta echipelor (un cont cu magazine care au oameni in echipa nu se sterge). Pana acum: numai abonamentele „active”, cu esecul inghitit; din Admin, nimic. | Un abonament ramas viu dupa stergerea contului taxeaza omul fara cont din care sa-l opreasca. Stripe cazut o clipa inseamna o stergere amanata cateva minute, nu una pierduta. | Da. |
| 01.12.2026 | **Un eveniment Stripe nu atinge un magazin care poarta alt client Stripe**, nici cand nu-si gaseste randul (ultimul pas al regulii „al cui e evenimentul”). O plata fara tinta se striga (`abonament.plataFaraTinta`). | La un cont cu mai multe magazine platite separat, anularea abonamentului unui magazin sters le punea pe celelalte in gratie. | Da. |
| 01.12.2026 | **O plata incasata pe abonamentul vechi al unui magazin (inlocuit la schimbarea planului) nu se scrie si nu naste un rand in asteptare; se striga** (`abonament.plataPeAbonamentInlocuit`). Daca abonamentul nou a murit intre timp, cel vechi preia randul. Cand Stripe nu spune, ramane o plata noua. | E semnul unei taxari duble: de anulat in Stripe si de returnat, nu de transformat intr-un magazin in plus. | Da. |

## E. Masuratori (reperele de la pornire)

### E.1 Productia, 29.11.2026 (doar citire: structura si numere)

| Ce | Cat |
|---|---|
| Tabele | 174 (145 `public`, 29 `privat`); 111 din `public` au `business_id`; niciun tabel din `public` fara RLS |
| Politici | 128, niciuna restrictiva |
| Politici „doar proprietarul” | 96 pe 82 de tabele: 69 SELECT, 13 ALL, 6 UPDATE, 5 DELETE, 3 INSERT. IDENTIC cu schema din depozit. |
| Cele 13 `ALL` | brands, categories, custom_pages, customer_segment_members, customer_segments, discounts, forms, media_library, notice_inbox, orders, products, sms_templates, privat.store_settings |
| Functii chemabile de un utilizator logat | 94 |
| Depozite de fisiere | avatars, business-images, covers, gallery, images, logos, products, support-attachments (publice); course-videos (privat) |
| Politici pe fisiere | 6: incarcare in dosarul propriu (`upload_imagini_dosar_propriu`, `business_images_upload_propriu`, `support_attachments_upload_propriu`), stergere proprie (2), citire proprie la atasamentele de suport |
| Conturi / magazine | 207 / 181 (toate de tip `ministore`) |
| Conturi dupa numarul de magazine | 55 fara magazin, 151 cu unul, **1 cont cu 30 de magazine** (contul tehnic al demo-urilor de teme, cu plan platit) |
| Conturi pe plan | free 177, basic 25, ultra 3, premium 2 |
| Plan platit si fara magazin | 1 cont |
| Interval la planurile platite | lunar 19, anual 1, nespus 10 |
| Stripe | 24 de conturi cu client Stripe; 7 cu plata esuata acum; 10 cu plan platit expirat |
| Suspendari | 3 conturi; niciun magazin |
| Administratori ai platformei | 1 |
| Randuri pe tabelele tinute pe cont | notifications 265, invoices 95, email_automations 1.154; NICIUNUL nu e al unui cont cu mai multe magazine, deci `business_id` se poate completa fara dubii |

**Ce schimba in plan:** contul cu 30 de magazine arata ca un cont cu mai multe magazine exista deja in productie.
Copierea abonamentului (E3) trebuie sa puna planul contului pe FIECARE magazin al lui, nu pe „magazinul contului”.

**Remasurat pe 30.11.2026, pentru E3 (tot doar citire):**

| Ce | Cat |
|---|---|
| Conturi cu client Stripe | 24 (20 Basic, 2 Premium, 2 Ultra), TOATE cu un singur magazin |
| Client Stripe folosit de doua conturi | niciunul |
| Contul cu 30 de magazine | Ultra, cu data in viitor, FARA client Stripe (plan asezat de mana): nu are niciun abonament Stripe de mostenit |
| Plata restanta acum | 7 conturi Basic, toate cu magazin |
| Plan platit fara data de expirare | 2 (unul cu magazin, unul fara): raman cum sunt, „activ fara termen” |
| Plan platit si fara magazin | 1 (Basic, fara data): primeste un rand „in asteptare”, dar fara data nu poate crea un magazin, ca si azi |
| Plan gratuit fara data | 42 de conturi, toate FARA magazin: niciun magazin nu e „gratuit pe veci” |
| Magazine cu `suspended_until` | 5, toate cu gratia trecuta |

Urmarea: cazul „un client Stripe impartit de mai multe magazine” NU exista in productie. Codul il trateaza (pe demo
exista), dar la lansare fiecare client Stripe ajunge pe exact un magazin.

**Recitit pe 30.11.2026, pentru E4 (tot doar citire):**

| Ce | Cat |
|---|---|
| Functii ale bazei care ating `notifications`, `invoices`, `email_automations` sau `orders_seen_at` | niciuna: toate scrierile vin din cod |
| Drepturi pe `notifications` | identice cu demo-ul de dinainte de A2: rolul logat are UPDATE pe tot tabelul; regulile sunt „Users can read own notifications” si „Users can update own notifications” |
| `invoices`, `email_automations` | RLS pornit; `invoices` are doar regula de citire a proprietarului, `email_automations` nu are nicio regula (din browser nu se vede si nu se scrie) |

### E.2 Baza demo (`krycmubsiojipwslxrka`), 29.11.2026

158 de tabele (142 `public`, 16 `privat`): lipsesc doar tabelele de siguranta facute de mana in productie
(`zz_backup_*`, `privat.esafe_*`). Politicile sunt IDENTICE cu productia (128; 96 de proprietar pe 82 de tabele, cu
aceeasi impartire), la fel functiile (317, 94 chemabile) si politicile pe fisiere. 15 conturi, 42 de magazine; contul
„Temele Edinio” (`de000000-0001-4000-8000-000000000010`) are 31 de magazine si e bun pentru probele cu mai multe magazine.

La 30.11.2026, dupa E5: 44 de magazine si 44 de abonamente, niciunul in asteptare. Cele doua in plus sunt ale contului
de admin, puse pentru probe: „Casa Lumen Outlet” (E2) si „Proba Magazin Nou” (E5, vezi tabelul D).

La 30.11.2026, dupa E6 (numarat in baza): 164 de tabele (148 `public`, 16 `privat`), cu cele patru ale rolurilor; 254
de reguli de acces (130 + 120 pentru membri + 4 pe tabelele noi); 8 randuri de membru si 6 roluri (5 de sistem si unul
propriu), cu persoanele din tabelul D.

La 30.11.2026, dupa E7: aceleasi tabele si reguli (trei reguli de membri au alt cuprins, vezi pasii E7). Ramase din
proba in browser, toate in magazinul lui Popa (`...0004`): un rand de membru suspendat al contului de admin (9 randuri
de membru in total), un rand `stare_membru` al lui, 4 randuri in `jurnal_magazin`, un rand in `emag_sync_queue` (pus de
salvarea unui produs) si 2 randuri in `error_logs` (e-mailurile de schimbare de stare catre client, oprite dinadins:
serverul local trimite catre o adresa moarta). Comanda #1024 si produsul „Bujie iridium” au aceleasi valori ca
inainte, mai putin `updated_at` (un declansator il pune la clipa scrierii, deci nu se poate pune la loc).

La 30.11.2026, dupa pasul 1 al E8: migratia A4 aplicata (trei functii). Ramase din proba in browser:
- in „Proba Magazin Nou” (magazinul de proba al contului de admin, care se sterge la sfarsitul etapei): un rol propriu
  „Casier”, o invitatie retrasa si 8 randuri de jurnal;
- in „Magazin Proba Onboarding” (`c7c73888-...`, al unui cont care NU e persoana de reper): doua invitatii folosite
  si 4 randuri de jurnal (contul de admin a intrat de doua ori in echipa lui, ca Operator comenzi, si a plecat).
Niciun rand de membru in plus: 9, ca dupa E7. Contul de admin are rolul de platforma la loc.

La 30.11.2026, dupa pasii 2 si 3 ai E8 (nicio migratie noua): tot 9 randuri de membru; 22 de randuri in
`jurnal_magazin` (8 in „Proba Magazin Nou”, 4 in magazinul lui Popa, 4 in „Magazin Proba Onboarding”, 4 in Casa Lumen,
2 in „Cris Jewels”). Cele din Casa Lumen sunt proba pasului 3: un export de clienti, pretul unui produs schimbat si
pus la loc (89,99 lei, ca inainte) si o salvare in pagina Google Ads (eticheta de conversie schimbata si pusa la loc).
Cele doua din „Cris Jewels” sunt din proba pasului 2 (unul e randul „pagini.editeaza” scris la deschiderea editorului,
dinaintea indreptarii). Contul de admin are rolul de platforma la loc si niciun rand de membru in afara celui
suspendat din magazinul lui Popa.

La 30.11.2026, dupa E9 (nicio migratie noua): in schema `proba`, rularea `e9-final` (10 persoane, 104 tabele) si
functia `proba.roluri()` adusa la zi (57 de verificari; identica cu `scripts/tests/proba-roluri.sql`).
`privat.copiaza_abonamentele_de_pe_cont()` a fost rescrisa din fisierul migratiei A1 (acelasi corp, plus un rand de
comentariu pe care demo nu-l avea). Din trecerea pe latime de telefon: un rand `echipa.a_plecat` in jurnalul
magazinului „Cris Jewels” (3 randuri acolo, 23 in tot tabelul). Nimic altceva scris.

La 01.12.2026, dupa proba cap-coada in browser (nicio migratie): 9 randuri de membru si 7 roluri, ca inainte; rolul de
platforma al contului de admin la loc; persoanele din Casa Lumen cu rolurile si starile de dinainte. In plus:
- 5 invitatii (8 in total): una retrasa in Casa Lumen, trei retrase in „Proba Magazin Nou”, una folosita in „Cris Jewels”;
- 37 de randuri in `jurnal_magazin` (60 in total: Casa Lumen 20, „Cris Jewels” 18, „Proba Magazin Nou” 14, Popa 4,
  „Magazin Proba Onboarding” 4);
- comanda #1040 din „Cris Jewels”, produsul „Inel din argint 925 cu zirconiu” (189 lei), stocul bratarii tenis (2) si
  codurile de reducere atinse au valorile de dinainte, mai putin `updated_at`.
Randul de membru suspendat al contului de admin din magazinul lui Popa a RAMAS: magazinul are abonamentul expirat, deci
din aplicatie nu se poate pleca din echipa lui (vezi D).

⚠ **De sters cu el, la sfarsit** (stergerile cer confirmarea lui in conectorul bazei, ori parola lui in interfata):
magazinul „Proba Magazin Nou” (`64d450dc-...`, din Setari > Proprietate: e si proba stergerii pana la capat), randul
de membru suspendat al contului de admin din magazinul lui Popa, randurile de proba din `jurnal_magazin`,
`stare_membru`, `emag_sync_queue` si `error_logs`, invitatiile folosite din „Magazin Proba Onboarding”.

### E.3 Proba de acces si reperul „proprietarul de ieri”

Unealta: `scripts/tests/proba-acces-rls.sql`, instalata DOAR in baza demo, in schema `proba`. Pentru o persoana si un
magazin, pe fiecare tabel cu politica (98), noteaza cu drepturile acelei persoane: cate randuri vede, cate ar modifica,
cate ar sterge si daca un rand copiat din magazin trece de regula de acces. Nimic nu ramane scris: fiecare incercare e
intr-un bloc care se anuleaza mereu. Verificat: numarul de comenzi, produse, magazine, conturi, discounturi si setari e
acelasi inainte si dupa (545 / 495 / 42 / 15 / 16 / 42).

Rularea de reper se numeste `reper-e0` si sta in `proba.rulari`, in baza demo. Amprentele ei:

| Persoana | Cont | Magazinul probat | Amprenta |
|---|---|---|---|
| proprietar-lumen (si admin) | `...0001` | Casa Lumen | `dd2dbec05b14dc2eb8b2dd3a39a597aa` |
| proprietar-cris | `...0005` | Cris Jewels | `4007f7ff145862ef449262c64f6cdb90` |
| proprietar-popa | `...0004` | Popa Moto Parts | `fa101006aa0b9e7c67def3ac428dc30a` |
| strain-popa-la-lumen | `...0004` | Casa Lumen | `4c5560de12f2b3d90d5bac0f8bd5beff` |
| strain-popa-la-cris | `...0004` | Cris Jewels | `4a92c873076f418a9dc2b1ed6afb65fd` |
| multi-teme-jupiter | `...0010` | Jupiter Bricolaj | `36eb5c5930cc772378a344a2be59bb94` |
| fara-magazin-la-lumen | `...0009` | Casa Lumen | `b91d3861d2f5ca025cd942adfcbfec6e` |
| anonim-la-lumen | fara cont | Casa Lumen | `a61c6cb441ea934140527288f45bc149` |

Ce spune reperul: proprietarul Casei Lumen vede randuri in 71 de tabele, modifica in 23, sterge in 24; un alt
comerciant vede din magazinul ei doar ce e public (produse, categorii) si nu poate schimba nimic; la fel un vizitator
nelogat.

Cum se foloseste dupa o schimbare de schema:

    select proba.acces('<nume>', '<persoana>', 'authenticated', '<cont>', '<magazin>');   -- pentru fiecare persoana
    select * from proba.diferente('reper-e0', '<nume>');                                   -- zero randuri = neschimbat
    select * from proba.amprente('<nume>');

Probata si puterea ei: cu politica `discounts_owner_all` scoasa intr-o tranzactie anulata, proba a aratat 5 diferente
la proprietar; o rulare repetata fara nicio schimbare a aratat zero.

⚠ Conectorul de baza cere confirmarea proprietarului pentru un `DELETE` scris direct si o lasa sa expire in 10 minute
daca el nu e de fata. Curatenia din `proba.rulari` se face dintr-o functie sau dintr-un bloc `DO`, nu cu `DELETE` direct.

**Reperul de dupa E6 e `reper-e6`** (10 persoane, 104 tabele cu cele patru noi). Fata de masuratoarea de dinaintea
migratiei rolurilor (`inainte-a3`): ZERO diferente pe cele 100 de tabele existente, pentru toate persoanele.
Amprentele lui:

| Persoana | Amprenta |
|---|---|
| proprietar-lumen (si admin) | `72fb023f82f0535fedfed12f12072eb1` |
| proprietar-lumen-la-outlet | `09732e91cff25788b8ac68bc2d58aea3` |
| proprietar-cris | `b736989054ee20d50111a514234b7197` |
| proprietar-popa | `93570e683f5dd84efb903fa429eaa52a` |
| multi-teme-jupiter | `160b7a22d7a5080c4c77c2129e89f915` |
| strain-popa-la-lumen | `dbfbf78597eaf39ef139b0e092a54b3e` |
| strain-popa-la-cris | `0c69cebf22fd59bd50dd56d60daf4a49` |
| strain-popa-la-outlet | `38384f7c8ee2fdc7a589459056519a72` |
| fara-magazin-la-lumen | `7e7632d9a8d0cffadb7b93b96ea72d3b` |
| anonim-la-lumen | `88f01edaf2ce5ba24cc4d22475563400` |

**Reperul de dupa E7 e `reper-e7`** (aceleasi 10 persoane, 104 tabele). Fata de `reper-e6`: 23 de diferente, TOATE in
cele cinci tabele in care proba din browser a lasat randuri (`membri_magazin`, `stare_membru`, `jurnal_magazin`,
`emag_sync_queue`, `error_logs`) si numai la persoanele care le vad (contul de admin si proprietarul Popa). Pe
celelalte 99 de tabele: ZERO diferente, pentru toate persoanele. Patru persoane au amprenta neschimbata.

| Persoana | Amprenta |
|---|---|
| proprietar-lumen (si admin) | `29ea239253af0ce9a41c046662b8658e` |
| proprietar-lumen-la-outlet | `7a6fd6fa8a97d12137c065fcfd699bb2` |
| proprietar-cris | `b736989054ee20d50111a514234b7197` (neschimbata) |
| proprietar-popa | `8b10bd6dfaf75db8c4921b5759e2db30` |
| multi-teme-jupiter | `160b7a22d7a5080c4c77c2129e89f915` (neschimbata) |
| strain-popa-la-lumen | `a9d1345cd2b6d7a028d5a89a6fd1e628` |
| strain-popa-la-cris | `a04eea2c6a7a0135e9c7fa944712296e` |
| strain-popa-la-outlet | `2a42b4e86702f99f55851cba10da2a9c` |
| fara-magazin-la-lumen | `7e7632d9a8d0cffadb7b93b96ea72d3b` (neschimbata) |
| anonim-la-lumen | `88f01edaf2ce5ba24cc4d22475563400` (neschimbata) |

`proba.roluri()` (56 de verificari, numarate in raspunsul ei) a ramas curata dupa cele trei reguli schimbate.

**Rularea de la E9 e `e9-final`** (aceleasi 10 persoane, 104 tabele), facuta dupa toata etapa E8. Fata de `reper-e7`:
24 de diferente, TOATE in sase tabele in care probele din browser ale etapei E8 au lasat randuri (`error_logs`,
`gmc_sync_queue`, `olx_sync_queue`, `invitatii_magazin`, `jurnal_magazin`, `roluri_magazin`) si numai la persoanele
care le vad. Pe celelalte 98 de tabele: ZERO diferente, pentru toate persoanele. In jurnal nu poate adauga nimeni din
browser, nici proprietarul (`E42501` la toate cele 10 persoane).

⚠ Persoana de reper a contului de admin se numeste in `proba.rulari` „proprietar-lumen (si admin)”, cu paranteza.
O rulare noua facuta cu numele scurt arata 1.018 diferente care nu exista (fiecare tabel „lipseste” intr-o parte).
Numele se iau cu `select distinct persona from proba.rulari where rulare = 'reper-e7';`.

Uneltele rolurilor, tot in schema `proba` a bazei demo: `proba.matrice(...)` (persoana x tabel x comanda, in
`scripts/tests/proba-acces-rls.sql`) si `proba.roluri()` (regulile fine, in `scripts/tests/proba-roluri.sql`). Rularile
matricei: `matrice-e6` (Casa Lumen, 9 persoane) si `matrice-e6-popa` (magazinul lui Popa, 4 persoane).

## Jurnalul etapelor

### E0. Pregatire si plasa de siguranta

- 29.11.2026: plan aprobat. Ramura `magazine-si-roluri` deschisa din `main` (`92f10bbb`, cu cele 2 comituri locale
  nepusate dedesubt). Prototipul de Pagini pus deoparte (vezi D). Registrul deschis.
- 29.11.2026: productia remasurata (E.1), demo comparat cu ea (E.2), proba de acces scrisa, instalata in demo,
  verificata (nu lasa urme, e stabila, prinde o politica scoasa) si reperul `reper-e0` luat pentru 8 persoane (E.3).
- Persoanele pentru ROLURI (membri pe fiecare rol) se fac in E6, cand exista tabelele de membri. Pana atunci reperul
  acopera tot ce exista azi: proprietari, un cont cu mai multe magazine, un strain, un cont fara magazin, un vizitator.
- E0 e gata. Urmeaza E1: poarta unica pe server.

### E1. Poarta unica pe server

**Pasul 1 (29.11.2026), FACUT:**

- `src/lib/acces/magazin.ts`: `magazinulMeu(db, contId, magazinId, coloane?)` si `magazinulMeuSauNimic(...)`. Intorc acelasi
  raspuns ca lantul pe care il inlocuiesc, deci codul din jur nu s-a schimbat. Regula e cea de dinainte: proprietarul.
- 183 de verificari scrise de mana, din 112 fisiere, trecute pe poarta cu un script care citeste codul ca arbore de
  sintaxa si inlocuieste doar textul lantului (restul fisierului ramane octet cu octet la fel).
- `src/lib/acces/dovada-in-sursa.ts`: cum arata IN SURSA dovada de proprietate, pentru probele care citesc textul
  codului. 16 probe cautau forma veche (`.eq("user_id", user.id)`); acum cauta chemarea portii CU clientul de sesiune.
- `src/lib/acces/poarta-unica.test.ts`: poarta intreaba exact ce intreba lantul; nicio verificare de mana in afara ei,
  in afara celor numarate (56 „magazinul contului” + 7 liste + 9 scrieri); tipul intors e scris de mana.
- `src/app/vitrina-surse.css` refacut (`node scripts/foaie-vitrina.mjs --scrie`): poarta e importata si dintr-un modul
  la care ajung rutele vitrinei.

**Porti, toate verzi:** `tsc` 0 erori; suita 13.043 trecute din 13.045 (2 sarite, ca inainte); `lint:prag --check` „Lintul
nu a crescut”; `build:ci` trece.

**Lectii platite in pasul asta (de tinut minte in etapele urmatoare):**

1. ⚠⚠ **O functie EXPORTATA care intoarce un lant PostgREST isi scrie tipul intors de mana.** Cu tipul dedus, `tsc`
   (incremental, cum ruleaza si in CI) a cazut cu „heap out of memory” la 4 si la 8 GB, desi aceeasi verificare fara
   modul incremental trecea cu 3,6 GB: compilatorul trebuie sa SCRIE tipul in semnatura modulului, iar tipul trage
   dupa el toata schema. Cu `PromiseLike<PostgrestSingleResponse<RandMagazin<C>>>` scris explicit, verificarea
   intregului proiect foloseste 2,76 GB, MAI PUTIN decat inainte de poarta (3,56 GB), fiindca 183 de deduceri separate
   au devenit una. Proba „tipul intors e scris de mana” pazeste asta.
2. ⚠ **Proiectul era deja la limita de memorie a compilatorului** (3,56 din ~4 GB). O verificare completa se masoara cu
   `npx tsc --noEmit --extendedDiagnostics`; daca `Memory used` trece de 3,8 GB, CI-ul e in pericol.
3. ⚠ **Un script care introduce un nume trebuie sa caute intai numele in fisier.** `branduri.actions.ts` avea deja o
   functie locala `magazinulMeu`; dupa inlocuire se chema pe ea insasi. Acolo poarta e importata ca
   `magazinulVerificat`. Mai au functii locale cu acest nume `facebook-feeds.actions.ts` si `hontrio.actions.ts`
   (neatinse acum, de avut in vedere in E2).
4. Un singur loc isi numeste clientul de sesiune altfel decat `supabase`: `esteProprietarulMagazinului` din
   `shipping.actions.ts` (`sesiune`). Proba lui cere chiar clientul facut cu `createClient()`.

**Proba in browser** s-a facut odata cu E2 (vezi mai jos): o salvare prin poarta, ca proprietar, a mers si a ajuns in
magazinul paginii din care a plecat. E1 e GATA.

### E2. Magazinul curent

**Facut (30.11.2026), `6d77f47c`:**

- `src/lib/acces/magazin-curent.ts`: `magazinulCurent` (magazinul ALES in acest browser, cookie-ul `edinio_magazin`, daca
  e al contului; altfel cel mai nou), `magazinulContului` si `magazineleContului` (fara cookie: webhook, Admin, liste),
  `curentulDinLista` (cadrul panoului). Cookie-ul nu dovedeste nimic: alegerea se cere mereu impreuna cu contul logat.
- 54 de citiri trecute cu scriptul pe arborele de sintaxa + 7 locuri de mana (cadrul panoului, suport, reactivare,
  pagina unui utilizator si factura din Admin, webhookul Stripe, conectarea Stripe).
- Cadrul panoului: clopotelul de comenzi noi si numarul de retururi sunt ale magazinului curent, nu ale tuturor.
- Ramase scrise de mana, numarate exact de `poarta-unica.test.ts`: 2 liste (limita de produse pe cont, pentru E3;
  „are contul vreun magazin?” din middleware, pentru E8) si 9 scrieri (5 ale proprietarului, pentru E7; 4 pe toate
  magazinele unui cont, la plata si la neplata, pentru E3).

**Porti, toate verzi:** `tsc` 0 erori; suita 13.054 trecute din 13.056; `lint:prag --check`; `build:ci`.

**Proba in browser, pe baza demo, cu contul de admin care are acum doua magazine:**

| Ce am incercat | Ce a iesit |
|---|---|
| Fara cookie | Casa Lumen, ca inainte (Produse si Comenzi) |
| Cookie = magazinul Outlet | 15 pagini arata DOAR Outlet (panou, produse, comenzi, clienti, discounturi, statistici, pagini, setari, cosuri, oferte, teme, retururi, categorii, integrari); pagina de suport arata ambele magazine, cum trebuie, fiindca acolo e lista lor. Lista de produse are exact cele 3 produse ale lui Outlet (Casa Lumen are 88). |
| Cookie = magazinul ALTCUIVA (Cris Jewels) | Casa Lumen; nicio urma a magazinului strain |
| Cookie = valoare stricata (incercare de injectare, cale de fisier) | Casa Lumen |
| Doua file: pagina deschisa pe Casa Lumen, apoi cookie-ul mutat pe Outlet, apoi bifa „In meniu” in pagina veche | Salvarea a ajuns in Casa Lumen (meniul a trecut de la 7 la 8 intrari), Outlet neatins. Dupa salvare pagina s-a reimprospatat pe magazinul ales intre timp. Pus la loc: continutul Casei Lumen are aceeasi amprenta ca la inceput. |

**Ce NU am probat in browser:** contul demo „Temele Edinio” (31 de magazine, fara rol de admin). In el se intra doar
prin impersonarea din Admin, care inlocuieste sesiunea din browser; il probez in E5, cu comutatorul.

**Reperul probei de acces, refacut dupa adaugarea magazinului de proba: `reper-e2`.** Fata de `reper-e0` sunt exact 4
diferente, toate la proprietarul Casei Lumen si toate urmele magazinului nou (vede 2 randuri de setari in loc de 1, 39
de magazine in loc de 38, 475 de produse in loc de 472 si poate sterge 2 magazine in loc de 1). Celelalte 7 persoane au
aceleasi amprente. De aici inainte comparatiile se fac cu `reper-e2`:

| Persoana | Magazinul probat | Amprenta `reper-e2` |
|---|---|---|
| proprietar-lumen (si admin) | Casa Lumen | `03184745d9e628f44bb00ba57fdf0c5f` |
| proprietar-lumen-la-outlet | Casa Lumen Outlet | `e5d40c81512ce432357f67e65c11ee11` |
| strain-popa-la-outlet | Casa Lumen Outlet | `b18ccebb9558d154e049d6ad4cc98b05` |
| celelalte 7 | - | neschimbate fata de `reper-e0` |

**Lectii:**

1. ⚠⚠ **Serverul local se porneste ca proces separat, cu fereastra ascunsa**, nu ca sarcina de fundal a uneltei:
   `Start-Process cmd.exe -ArgumentList "/c","npx next dev -p 3010 > <jurnal> 2>&1" -WorkingDirectory <depozit>
   -WindowStyle Hidden`. Pornit ca sarcina de fundal, Turbopack cade la prima pagina („Failed to write app endpoint”,
   `0xc0000142`): procesul lui de stiluri nu are consola. Se opreste dupa PID-ul de pe port.
2. ⚠ **Modul `--webpack` nu poate compila pagina Comenzi**: `CargusAwbModal` (cod de browser) importa `lib/cargus.ts`,
   care trage `node:crypto` prin `integrari/cheie-token.ts`. Turbopack trece peste asta; webpack nu. E o datorie veche,
   neatinsa de lucrarea asta.
3. O proba care citeste textul codului si cauta forma veche a verificarii cade la fiecare trecere pe poarta. Forma
   noua sta intr-un singur loc, `src/lib/acces/dovada-in-sursa.ts`.

### E3. Abonamentul pe magazin

**Facut (30.11.2026), `b4c58c5a`:**

- **Baza** (migratia A1, aplicata doar pe demo): tabelul `abonamente_magazin`. Un rand e al unui magazin, sau platit si
  „in asteptarea” unui magazin (plata din inscriere se face inainte ca magazinul sa existe). La crearea magazinului,
  un declansator ii da, in aceeasi tranzactie, randul platit care il astepta. O plata facuta inaintea magazinului are
  un singur rand, si dupa ce magazinul l-a luat: o plata nu creeaza doua magazine.
- **Codul:** `src/lib/abonament/` e singurul loc care citeste si scrie abonamentul. Au trecut pe el 39 de fisiere care
  citeau planul de pe cont si 4 care il scriau: cadrul panoului, reactivarea, Setarile, limitele de produse, functiile
  pe plan, vitrina (sase copii ale aceleiasi reguli au devenit una), cronurile, paginile de admin, webhookul Stripe.
- **Webhookul Stripe** a ramas cu semnatura, e-mailurile, factura fiscala si conversiile. Ce face fiecare eveniment cu
  abonamentul sta in `lib/abonament/evenimente-stripe.ts`, unde se poate proba fara Stripe.
- **Plata** trimite la Stripe magazinul pentru care se plateste (`business_id` in metadate) sau semnul „magazin nou”.
  Clientul Stripe e al magazinului; al doilea magazin primeste client nou.
- Limita de produse se numara pe magazin (planul e al lui).

**Ce NU s-a schimbat pentru cine are un singur magazin:** nimic. Planul, data, banda de plata restanta, gratia si
limita sunt cele de pe cont, copiate.

**Porti, toate verzi:** `tsc` 0 erori; suita 13.161 trecute din 13.163 (2 sarite, ca inainte); `lint:prag --check`;
`build:ci`; `tipuri-db --check`.

**Probe:**

| Ce | Unde | Rezultat |
|---|---|---|
| 24 de scenarii cu bani, cap-coada | `src/lib/abonament/scenarii-bani.test.ts` | trec |
| Regulile luate una cate una (95 de probe in modul) | `src/lib/abonament/*.test.ts`, `src/lib/probe/` | trec |
| Nimeni in afara modulului nu citeste si nu scrie planul | `un-singur-cititor.test.ts` | trece |
| Regulile bazei, cu roluri adevarate | `scripts/tests/proba-abonament-magazin.sql`, pe demo | trec toate cele 8 grupe |
| Copierea de pe cont pe demo | 43 de magazine | zero diferente fata de cont; a doua rulare nu schimba nimic |
| Proba de acces (`reper-e3` fata de `reper-e2`) | demo | 49 de diferente, TOATE pe tabelul nou; niciun alt tabel schimbat pentru nimeni |

**Proba in browser, pe demo, cu contul care are doua magazine:**

| Ce am incercat | Ce a iesit |
|---|---|
| Din Admin, pagina magazinului Outlet: plan schimbat pe Basic | Doar Outlet a trecut pe Basic; Casa Lumen a ramas Ultra; jurnalul de admin tine magazinul |
| Setari si Produse, pe fiecare magazin | Outlet: „Plan Basic”, 3 / 500 produse. Casa Lumen: „Plan Ultra”, nelimitat |
| Outlet fara niciun abonament | Panoul lui trimite la reactivare („Magazinul tău nu are un abonament activ”); Casa Lumen lucreaza mai departe |
| Plata de pe pagina de reactivare | Cererea pleaca cu magazinul Outlet (local raspunde „Plan invalid”: nu exista preturi Stripe) |
| Outlet cu plan gratuit expirat / cu plan platit expirat de 60 de zile | Reactivare, cu textul potrivit fiecaruia |
| Casa Lumen cu plata restanta | Banda „Plata abonamentului a esuat” apare doar la ea, fara sa o blocheze |
| Casa Lumen fara abonament, vazuta de un vizitator | „Magazinul este momentan indisponibil” (si cosul trimite inapoi); proprietarul isi vede magazinul |
| `ABONAMENT_DE_PE_CONT=1` | Outlet arata planul contului (Ultra), desi randul lui spune Basic: comutatorul merge |
| Paginile de admin (prima pagina, statistici, utilizatori, magazine) | Se deschid, fara erori in jurnalul serverului |

Pentru proba blocarii, contului demo de admin i s-a scos temporar rolul (administratorii platformei sunt exceptati de
la blocare). La final baza demo a fost pusa la loc: rolul, cele doua randuri, zero diferente fata de cont.

**⚠⚠ CE NU S-A PUTUT PROBA: platile prin Stripe.** Planul cerea scenariile cu bani in modul de test al Stripe, cu
ceasul de test. Masina de lucru nu are nicio cheie Stripe (in `.env.local` sunt goale; cheia e doar in Vercel), iar
eu nu fac conturi si chei in numele lui. Regulile noastre sunt probate cap-coada cu un Stripe fals; ce ramane neprobat
e legatura cu Stripe adevarat: forma evenimentelor si a metadatelor asa cum le trimite el.

**De facut cu el, inainte de lansare, cu chei de TEST** (cheia secreta de test, cele sase preturi de test, secretul
webhookului de test, puse intr-un mediu de previzualizare sau in `.env.development.local`):

1. Abonament nou la inscriere: plata, apoi crearea magazinului. Magazinul are planul platit; in baza e UN rand.
2. Reinnoire (ceasul de test, +1 luna): data se muta pe magazin si pe cont.
3. Plata esuata (cardul de test care refuza), apoi recuperata: banda apare si dispare.
4. Anulare: gratie de 15 zile pe magazin; dupa ea, panoul si vitrina se inchid; plata din nou le redeschide.
5. Schimbare de plan in sus si in jos: abonamentul vechi e anulat la Stripe, creditul apare pe prima reinnoire.
6. Plata anuala.
7. Pret special (cupon + `plan` in metadatele abonamentului): planul se scrie la urmatoarea plata.
8. Al doilea magazin (dupa E5): client Stripe nou; neplata unuia nu-l atinge pe celalalt.
9. Factura fiscala de proba iese pe firma magazinului platit.

**De rezolvat in etapele urmatoare (stiute, nu uitate):**

- Pagina de reactivare nu are inca de unde schimba magazinul: cu doua magazine si cel curent neplatit, omul vede doar
  reactivarea. Comutatorul vine in E5 si trebuie sa fie si pe pagina asta.
- Notificarea si e-mailul de plata esuata, facturile si e-mailurile automate sunt inca pe cont (E4).
- La mutarea proprietatii unui magazin (E8), abonamentul merge cu magazinul (e legat de el), dar metadatele din
  Stripe pastreaza contul vechi: de adus la zi acolo.
- La stergerea unui magazin (E8), abonamentul lui Stripe trebuie anulat inainte.

**Lectii:**

1. ⚠⚠ **Conectorul bazei cere confirmarea omului pentru orice `drop`** (si `drop ... if exists`), iar confirmarea
   expira in 10 minute cand el nu e de fata. Uneori o cere si pentru un bloc care contine `delete`. Pe demo, o migratie
   noua se aplica fara randurile `drop` (la prima aplicare n-au ce sterge), prin unealta de migratii; fisierul din
   depozit le pastreaza. `revoke` si `grant` trec.
2. ⚠⚠ **O baza de proba cu identificatori scurti minte.** Webhookul ignora un `business_id` care nu arata a UUID. Cu
   magazine numite „magazin-1”, scenariile mergeau fara s-o stie pe drumul abonamentelor vechi si treceau din
   intamplare. Un singur scenariu a picat si a aratat-o. Baza de proba da acum identificatori in forma adevarata.
3. ⚠ **Probele ruleaza cu Node care doar scoate tipurile**: proprietatile declarate in parametrii constructorului
   (`constructor(private x)`) nu merg. Campurile se declara pe rand.
4. ⚠ **Scripturile Python lipite in comanda isi pierd barele inverse** si uneori strica ghilimelele. Se scriu in fisier
   si se ruleaza de acolo. La fisierele cu terminatii CRLF se lucreaza pe octeti.
5. Regula „fara liniuta lunga” se calca usor cand schimbi un rand vechi care o are deja: randul devine al tau. Se
   cauta pe randurile adaugate (`git diff -U0`), nu pe tot fisierul.
6. O unicitate „intre randurile care asteapta acum” nu ajunge cand randul isi schimba starea: dupa ce magazinul si-a
   luat randul, o a doua cerere putea scrie altul. Unicitatea trebuie pusa pe ce NU se schimba (felul in care s-a
   nascut randul).

### E4. Datele de pe cont, pe magazin

**Facut (30.11.2026), `c0f926f9`:**

- **Baza** (migratia A2, aplicata doar pe demo): `business_id` pe `notifications`, `invoices` si `email_automations`;
  tabelul `stare_membru`; magazinul nou isi ia si facturile abonamentului care il astepta; functia de completare.
  Completarea pe demo: 2 notificari, 24 de facturi, 20 de urme de e-mail si 9 stari; a doua rulare, zero.
- **Notificarile:** cele 20 de locuri care scriu o notificare isi numesc magazinul (11 cronuri de urmarire a coletelor,
  ofertele fara stoc, retururile, cererile de stergere a contului de client, easySales, feedul de stoc, Innoship,
  semnalarile de comenzi, plata esuata din webhook). Mesajele platformei spun pe fata ca sunt ale contului.
- **Clopotelul** arata notificarile magazinului in care esti, plus cele ale contului. „Marcheaza ca citite” scrie
  semnul de comenzi vazute pe (om, magazin).
- **Facturile** platformei isi poarta magazinul (abonament, domeniu, copia de la reemiterea din Admin), iar lista din
  Setari le arata pe ale magazinului curent, plus cele ale contului.
- **E-mailurile automate:** cronul trece prin fiecare magazin al omului, cu urma pe magazin. Miezul lui sta in
  `lib/emailuri-automate/rulare.ts`, iar regula urmei in `lib/emailuri-automate/urma.ts`.

**Ce NU s-a schimbat pentru cine are un singur magazin:** nimic din ce vede. Aceleasi notificari, aceleasi facturi,
aceleasi e-mailuri, o singura data.

**Porti, toate verzi:** `tsc` 0 erori; suita 13.199 trecute din 13.201 (2 sarite, ca inainte); `lint:prag --check`
(51 de erori, ca inainte; un avertisment mai putin); `build:ci`; `tipuri-db --check`.

**Probe:**

| Ce | Unde | Rezultat |
|---|---|---|
| Cronul de e-mailuri rulat cap-coada, 17 scenarii (doua magazine, randuri vechi cu si fara magazin, e-mailurile de cont, prima comanda, pragurile, magazin oprit, marcaj cazut, doua rulari deodata, citiri cazute, simulare) | `src/lib/emailuri-automate/rulare.test.ts` | trec |
| Regula urmei, 9 probe | `src/lib/emailuri-automate/urma.test.ts` | trec |
| Notificari, facturi, „comenzi vazute”: 8 probe, intre care una statica (orice notificare scrisa isi numeste magazinul) | `src/lib/notificari/ale-magazinului.test.ts` | trec |
| 8 mutatii (regula stricata pe rand: randul vechi nu mai tine loc, inactivitatea pe magazin, doar primul magazin, trimite inainte de a revendica, prima comanda pe cont, citirea cazuta nu mai opreste, filtrul primeste orice, o notificare fara magazin) | `scratchpad`, nepastrat | toate prinse de probe |
| Regulile bazei, cu roluri adevarate, 29 de randuri | `scripts/tests/proba-date-pe-magazin.sql`, pe demo | trec toate |
| Proba de acces (`reper-e4` fata de `reper-e3`), 10 persoane | demo | 95 de diferente, toate pe cele trei tabele atinse; niciun alt tabel schimbat pentru nimeni |
| Cronul ADEVARAT, pe serverul local cu baza demo, in modul de simulare | `GET /api/cron/email-automations?simulare=1` | 15 conturi, 25 de e-mailuri de trimis; o socoteala independenta, scrisa in SQL direct pe baza, da aceleasi 25, cheie cu cheie (9 chei) |
| Trimiterea: un raspuns de refuz al serviciului (401, 429, 422, 502) nu e o trimitere | `src/lib/emailuri-automate/trimitere.test.ts` | trece; cu functia veche, cade |

Cele 95 de diferente, pe intelesul lor: 49 sunt tabelul nou `stare_membru` (fiecare isi vede doar randurile lui,
nimeni nu scrie din browser). 29 sunt pe `notifications` si 17 pe `invoices`: cu `business_id` pe ele, proba le
intreaba altfel (numara si randurile magazinului, cauta un rand al magazinului ca sablon de adaugare, iar incercarea de
stergere a vizitatorului nelogat cade acum la citirea coloanei), iar la `notifications` modificarea e refuzata, fiindca
proba incearca sa scrie chiar `business_id`: e strangerea facuta cu buna stiinta (12 randuri modificabile inainte,
refuz acum).

**Proba in browser, pe demo, cu contul care are doua magazine** (o notificare si o factura date, pentru proba,
fiecarui magazin; puse la loc la final):

| Ce am incercat | Ce a iesit |
|---|---|
| Clopotelul in Casa Lumen | 9, cat spune baza (4 notificari necitite + 5 comenzi noi); arata „Stoc epuizat” (al ei), nu si returul Outlet-ului |
| Clopotelul in Outlet | 4; arata „Cerere de retur” (al lui), nu si „Stoc epuizat” |
| „Marcheaza ca citite” in Outlet | Outlet: 0. Semnul de comenzi vazute s-a scris doar pe Outlet; al Casei Lumen si cel de pe cont au ramas neatinse |
| Clopotelul in Casa Lumen, dupa | 6: notificarea ei necitita + cele 5 comenzi noi. Inainte de E4 ar fi aratat 1 |
| Setari, Facturare, in Casa Lumen | FC 0612 (a ei) si FC 0301 (a contului); fara FC 0306 |
| Setari, Facturare, in Outlet | FC 0306 (a lui) si FC 0301 (a contului); fara FC 0612 |
| Jurnalul serverului si consola | fara erori |

**Ce NU s-a rulat:** o rulare adevarata (care trimite si scrie urma) a cronului de e-mailuri. Mediul local are, in
locul cheii de trimitere, intrerupatorul `dezactivat-pe-demo`, deci o asemenea rulare n-ar fi trimis nimic, dar ar fi
scris urma pentru 25 de e-mailuri care n-au plecat. Scrierea urmei e probata pe baza (proba E4, grupa 7), iar
trimiterea e functia de pana acum.

**⚠ Corectie la ce am spus pe drum:** am scris ca „mediul local are cheia de trimitere” dupa ce verificasem doar ca
variabila are o valoare. Valoarea era intrerupatorul de demo. Mutarea miezului si simularea raman bune din motivul
adevarat: un cron care trimite nu se probeaza ruland-l pe oameni.

**Gasit pe drum, in afara lucrarii (NEREPARAT, de hotarat cu el):** biblioteca de trimitere a e-mailurilor nu arunca
la un refuz, intoarce eroarea. Din 29 de locuri care trimit e-mailuri, 26 nu citeau raspunsul: un e-mail refuzat e
socotit trimis. Am reparat doar `sendAutomationEmail` (e pe drumul cronului de aici). Raman cele 25 din
`src/lib/email.ts` (bun-venit, plata esuata si recuperata, comenzi catre comerciant si altele): acolo un refuz nu lasa
nicio urma, nici in jurnal.

**De rezolvat in etapele urmatoare (stiute, nu uitate):**

- Paginile de facturi din Admin nu arata inca magazinul facturii (E5, „Admin adus la zi”).
- Cu rolurile (E6), notificarile unui magazin trebuie vazute si de membrii lui care au voie, nu doar de cel pe numele
  caruia s-au scris; regula de citire a tabelului se rescrie atunci. Strangerea de azi (doar `is_read` din browser)
  e conditia ca rescrierea sa fie sigura.
- `users_profile.orders_seen_at` nu mai e scrisa; ramane citita ca rezerva cand un om n-are inca rand in
  `stare_membru`. Se scoate la strangere.
- `stare_membru.folosit_la` exista, dar nu e scrisa inca: o scrie comutatorul (E5).

**Lectii:**

1. ⚠⚠ **O coloana noua pe un tabel cu UPDATE deschis mosteneste dreptul de scriere.** `notifications` avea UPDATE pe
   toate coloanele pentru rolul logat si o regula „isi schimba propriile randuri”. `business_id` adaugat acolo era,
   din prima clipa, de scris din browser. Inainte de a adauga o coloana care spune AL CUI e un rand, se citesc
   drepturile pe coloane ale tabelului, nu doar regulile pe randuri.
2. ⚠⚠ **Un cron care trimite mesaje nu se probeaza ruland-l pe oameni.** Se scoate miezul din ruta, cu expeditorul
   primit din afara, si se ruleaza in probe. Acelasi miez primeste un mod de simulare, care se poate rula pe datele
   adevarate si se poate verifica cu o socoteala independenta in SQL (aici: 25 din 25).
3. ⚠ **Proba de acces isi schimba intrebarile cand un tabel primeste `business_id`**, deci diferentele de pe acel
   tabel nu sunt toate schimbari de acces. Se citesc pe feluri (`ce`, inainte, dupa), nu se numara.
4. ⚠ **Numele persoanelor din proba de acces trebuie luate din rularea de reper**, nu din tabelul scris in registru:
   cu un nume diferit, comparatia arata 2.000 de „diferente” care sunt de fapt doua persoane diferite.
5. O proba scrisa pentru codul propriu care trece din prima nu dovedeste nimic pana nu e stricat codul: cele 8
   mutatii au luat cinci minute si au aratat ca fiecare regula e chiar tinuta de o proba.
6. ⚠⚠ **„Variabila are o valoare” nu inseamna „e cheia”.** Am tras o concluzie despre mediul local din faptul ca
   `RESEND_API_KEY` nu era goala; era intrerupatorul `dezactivat-pe-demo`. O valoare de mediu se compara cu ce ar
   trebui sa fie (forma cheii, valoarea intrerupatorului), fara s-o afisezi.
7. ⚠⚠ **Biblioteca de e-mail (resend 6) nu arunca la un refuz.** `await emails.send(...)` intr-un `try` nu prinde
   nimic: raspunsul are `error`. Citit in sursa bibliotecii si probat cu un raspuns de retea fals.

### E5. Mai multe magazine, la vedere

**Facut (30.11.2026), in cinci pasi:**

1. **Magazinul vine de la pagina (`e4fbde72`).** Cele 40 de actiuni care isi aflau singure magazinul (categorii,
   Compari, importul de clienti, feedurile Facebook, Hontrio, importul de produse, media, sursele si feedurile de stoc)
   il primesc acum ca prim argument, de la pagina care le cheama, si il trec prin poarta. La fel incarcarea de fisiere
   (`/api/upload`, cu `MagazinCurentProvider` pentru componentele adanci) si 6 rute (exportul de produse, portalul si
   reincercarea de plata Stripe, legarea si dezlegarea Stripe Connect, plata). La rute, un magazin nenumit inseamna,
   la un cont cu un singur magazin, acel magazin; cu doua, cererea e refuzata (`magazinulNumit`).
2. **Comutatorul (`93f5f6fc`).** Cardul din capul meniului devine lista magazinelor omului, cu bifa pe cel curent,
   cu „Inactiv” si „Plata restanta” unde e cazul, cu cautare de la 8 magazine in sus si cu „Adauga un magazin” cand
   are voie. Alegerea scrie cookie-ul, noteaza „ultimul folosit” si reincarca panoul. Celelalte file sunt anuntate
   (canal intre file, plus o verificare la intoarcerea in fila). Pagina de reactivare numeste magazinul si ofera
   celelalte magazine ale omului.
3. **„Adauga un magazin” si trecerea (`5bd9c56e`).** Pagina `/dashboard/magazin-nou`: datele, planul si plata,
   crearea, saltul. Plata inaintea magazinului, ca la inscriere; trei stari (nimic platit, intoarcerea de la plata,
   un abonament platit care isi asteapta magazinul). Aceeasi poarta pe pagina, in `createBusiness` si in ruta de
   plata. Pagina `/dashboard/alt-magazin` si `DoarInMagazinul`: comanda si formularul deschise din alt magazin al
   omului trec browserul in magazinul lor.
4. **Adminul (`4e9bca71`).** Planul fiecarui magazin pe pagina unui utilizator, magazinul fiecarei facturi (lista,
   cautare, export CSV) si reparatia capcanei de la salvare (vezi „Gasit pe drum”).
5. **E-mailurile (`ffe6be37`).** Legaturile din e-mailurile despre un magazin (12 sabloane automate, patru de
   abonament, bun venit, retur, cererea de stergere, domeniul stricat) deschid panoul in acel magazin.

**Ce NU s-a schimbat pentru cine are un singur magazin:** acelasi card in capul meniului, fara lista; aceleasi pagini
si aceleasi actiuni. Vede in plus doar numele magazinului in cele patru e-mailuri de abonament.

**Porti, toate verzi, dupa fiecare pas:** `tsc` 0 erori; suita 13.269 trecute din 13.271 (2 sarite, ca inainte; cu 70
de probe mai mult decat cifra din jurnalul E4); `lint:prag --check` (51 de erori, ca inainte); `build:ci`; `tipuri-db --check`. Baza nu s-a
schimbat in E5, deci proba de acces nu s-a rerulat (`reper-e4` ramane reperul).

**Probe:**

| Ce | Unde | Rezultat |
|---|---|---|
| Niciun fisier „use server” si nicio ruta nu citeste cookie-ul magazinului; `magazinulNumit` pe cele cinci raspunsuri | `src/lib/acces/magazinul-vine-de-la-pagina.test.ts` | trec |
| Alegerea magazinului, „ultimul folosit”, lista comutatorului, variabila de functie | `src/lib/acces/alegere.test.ts`, `src/lib/magazine-multiple/lista.test.ts` | trec |
| „Adauga un magazin”: planurile fata de inscriere si de `PLAN_PRICES`, ciorna pe cont, portile de pe server, plata si crearea | `src/lib/magazine-multiple/magazin-nou.test.ts` (11) | trec |
| Trecerea in alt magazin: calea de intoarcere (22 de cai rele), pagina, paza, recensamantul paginilor care deschid un lucru din orice magazin | `src/lib/acces/alt-magazin.test.ts` (7) | trec |
| Adminul: ce pleaca la salvare, eticheta de plan pe cele trei stari, lista si exportul de facturi | `src/lib/abonament/admin-la-zi.test.ts` (7) | trec; 6 mutatii, toate prinse |
| E-mailurile: fiecare sablon cu si fara magazin, cele opt din `lib/email.ts` trimise de-adevaratelea cu un raspuns de retea fals, locurile care le trimit, recensamantul legaturilor simple ramase | `src/lib/emailuri-automate/legaturi-in-magazin.test.ts` (9), plus doua randuri in `rulare.test.ts` | trec; 12 mutatii, toate prinse |

**Proba in browser, pe demo** (contul cu trei magazine; la 320, 390 si pe birou, cu cadre de 320 si 390 px puse in
pagina, fiindca fereastra nu se ingusteaza din unealta):

| Ce am incercat | Ce a iesit |
|---|---|
| Categorie adaugata si stearsa, alegatorul de media, editorul de descriere, Compari, catalogul Facebook, biblioteca media | merg, in magazinul de pe ecran |
| Exportul de produse | numit: 200; nenumit, cu doua magazine: 400; magazin strain: 404 |
| Schimbarea magazinului din lista | cookie HttpOnly scris, `folosit_la` scris, panoul reincarcat in magazinul ales |
| Doua file, magazin schimbat intr-una | cealalta arata fereastra; „Ramai” pune magazinul la loc, „Continua” reincarca. Si cu canalul dintre file oprit, la intoarcerea in fila |
| Etichetele din lista | „Inactiv” la un magazin inchis (vazut si cu o suspendare trecuta), „Plata restanta” |
| Magazin in perioada de gratie | banda „se suspenda in 5 zile” apare doar in el, nu si in celelalte |
| Magazin suspendat, ca un comerciant obisnuit (rolul de admin scos pentru proba si pus la loc) | panoul trimite la reactivare; pagina numeste magazinul si ofera „Intra in ...” pentru celelalte doua; din ea, in alt magazin, panoul merge |
| „Adauga un magazin”, cu variabila pe `toti` | cei doi pasi; cererea de plata poarta `magazin_nou` si intoarcerea la pagina (raspunsul local: „Plan invalid.”, fara preturi Stripe); plata anulata; cu un abonament platit in asteptare, magazinul s-a creat, abonamentul a trecut pe el, browserul a sarit in el |
| Aceleasi, cu variabila scoasa | pagina trimite in panou, randul „Adauga un magazin” lipseste, plata pentru un magazin nou: 403 |
| Comanda din alt magazin, dupa adresa | browserul trece in magazinul ei si o deschide sub numele bun |
| Legatura de e-mail catre abonamentul altui magazin | trece in el si deschide sectiunea Plan; a doua oara, direct. Magazin strain: refuzat, fara trecere. Cale de intoarcere din afara site-ului: inlocuita cu panoul |
| Admin, pagina unui cont cu 30 de magazine Ultra si unul Basic | rolul schimbat din pagina in ambele sensuri: pleaca doar `role`, planurile raman 30 + 1 in baza |
| Admin, forma VECHE a cererii, trimisa de mana | magazinul Basic devine Ultra: capcana, aratata (si, totodata, readucerea datelor demo la loc) |
| Admin, facturi | 27 de randuri, 25 cu magazin, 6 magazine, ca in SQL; cautarea dupa magazin; exportul cu 12 coloane |

**Ce NU s-a rulat:**

- **Plata celui de-al doilea magazin prin Stripe de test.** Masina de lucru nu are chei Stripe, nici de test. S-a
  vazut cererea de plata (corpul ei) si crearea din abonamentul care astepta; nu si drumul prin Stripe. E in lista de
  la jurnalul E3 (punctul „magazin al doilea”), de rulat cu el.
- **Stergerea unui magazin.** Planul o pune in E8 (D8). „Proba Magazin Nou” ramane pe demo pentru ea.
- **Fixarea magazinului la o intrare fara cookie** (`tineMinteMagazinul`): cookie-ul e HttpOnly, deci nu se poate
  sterge din pagina, iar o iesire din cont ar fi inchis sesiunea de proba, in care nu pot reintra. E tinuta de probe
  automate (`alegere.test.ts`).

**Gasit pe drum:**

- ⚠ **Capcana din Admin (reparata).** Pagina unui utilizator trimitea la orice salvare si planul, si rolul. Cat timp
  un cont avea un singur magazin, planul retrimis nu schimba nimic. Cu magazine pe planuri diferite, o schimbare de
  rol le-ar fi ridicat pe toate la cel mai bun, fara plata.
- **Pagina unui utilizator din Admin iesea din ecran la 320 px** (adresa de e-mail lunga) si, cu eticheta noua de
  plan, randul unui magazin nu mai lasa loc numelui la 390 px. Reparate amandoua.
- **Intrarea in cont nu tine minte pagina ceruta** (de dinainte, in afara lucrarii, NEREPARAT): un om nelogat care
  apasa pe un buton din e-mail ajunge, dupa parola si cod, in panou, nu la pagina din e-mail. Cu mai multe magazine
  ajunge in ultimul folosit. De hotarat cu el daca se face.
- Cele 25 de trimiteri din `src/lib/email.ts` care nu citesc raspunsul serviciului raman cum erau (vezi jurnalul E4).

**De rezolvat in etapele urmatoare (stiute, nu uitate):**

- Poarta e inca „proprietarul magazinului”. Comutatorul, trecerea si actiunile trec toate prin ea, deci cu rolurile
  (E6, E7) un membru va vedea in lista magazinele in care are un rol, fara alta lucrare aici.
- Stergerea unui magazin si mutarea proprietatii (E8). Dupa stergere, un cont poate ramane fara niciun magazin:
  panoul trebuie sa-l trimita la „Adauga un magazin”, nu la inscriere.
- Notificarile unui magazin pentru membrii lui (E6), `users_profile.orders_seen_at` de scos la strangere (din E4).

**Lectii:**

1. ⚠⚠ **Cookie-ul e al browserului, nu al filei.** Orice lucru de pe server care isi afla magazinul din cookie
   scrie in magazinul ales ULTIMA oara, nu in cel de pe ecran. Magazinul se da de la pagina, ca argument, si regula
   se tine cu o proba statica, nu cu atentia.
2. ⚠⚠ **Un buton care retrimite si campurile neschimbate devine o scriere cand intelesul campului se schimba.**
   „Planul contului” a devenit „cel mai bun plan dintre magazine”, iar pagina il trimitea inapoi la fiecare salvare.
   La o schimbare de model se cauta toate locurile care TRIMIT valoarea afisata, nu doar cele care o citesc.
3. ⚠⚠ **O legatura simpla dintr-un mesaj devine ambigua cand un cont are mai multe magazine.** Mesajul stie despre
   ce magazin e; legatura trebuie sa-l poarte. O singura pagina de trecere, care primeste doar un magazin al omului
   si doar o pagina a panoului, tine loc de magazin in toate adresele.
4. ⚠ **O adresa de intoarcere venita din afara se primeste doar dintr-o lista inchisa** (aici: incepe cu
   `/dashboard`, fara gazda, fara bara inversa, fara caractere de control, fara trecerea insasi). Altfel pagina e o
   redirectare deschisa gazduita pe domeniul platformei.
5. ⚠ **`&` intr-un `href` de e-mail se scrie `&amp;`.** O adresa cu doi parametri pusa netrecuta prin escapare e
   marcaj gresit, iar unele programe de e-mail o taie la primul `&`.
6. ⚠ **O mutatie „scapata” se citeste inainte de a trage concluzia.** Una din 12 nu schimba nimic in e-mail (un
   parametru adaugat si nefolosit): proba n-avea ce prinde. Rescrisa ca o greseala adevarata, a fost prinsa.
7. ⚠ **Un script de schimbare in mai multe fisiere scrie totul la SFARSIT.** Unul s-a oprit la propria verificare
   (numara si o aparitie din ajutorul adaugat de el) dupa ce scrisese primul fisier; a doua rulare cadea pe „exista
   deja”. Cu scrierea la sfarsit, o inlocuire cazuta nu lasa nimic pe jumatate.
8. `vitrina-surse.css` se regenereaza (`node scripts/foaie-vitrina.mjs --scrie`) cand un fisier importat si de
   vitrina primeste un import nou, chiar daca fisierul nou n-are nicio clasa. Proba `foi-de-stil` o cere.
9. Pagina de reactivare ii scoate pe admini din ea. Ca s-o vezi ca un comerciant pe demo, se scoate rolul de admin
   al contului de proba, se priveste si se pune la loc, cu o citire la final.

### E6. Rolurile in baza

**Facut (30.11.2026), `6a047651`:**

- **Sursa unica.** `src/lib/acces/permisiuni.ts`: 25 de module, 54 de permisiuni `modul.fapta`, cele 5 roluri de
  sistem cu matricea din plan (5.4), limita de membri pe plan. `src/lib/acces/permisiuni-baza.ts`: ce deschide baza
  unui membru pe fiecare din cele 81 de tabele ale magazinului, tabelele de cadru si impartirea celor 87 de coloane
  din setari. Din ele se genereaza bucata din migratie (`src/lib/acces/roluri-sql.ts`, `npm run roluri-baza`).
- **Masuratoarea de dinainte.** Regulile de azi, din baza: 97 „doar proprietarul” (70 de citire, 13 `ALL`, 6 de
  modificare, 5 de stergere, 3 de adaugare), toate de aceeasi forma. Citirile si scrierile din cod, pe arborele de
  sintaxa: 2.635 de lanturi `.from(tabel)`; 1.884 cu cheia de serviciu, 670 cu drepturile omului logat, 5 din
  browser, 76 cu clientul primit de la cine cheama. Functii cu drepturi depline chemabile de un om logat: 7, dintre
  care 4 isi verifica singure proprietarul. Timp real: doar tichetele de suport, care sunt ale contului. Fisierele:
  incarcarile trec prin server si se pun sub identificatorul celui care incarca, deci regulile lor nu se ating.
- **Migratia A3**, aditiva, aplicata intreaga pe demo: cele patru tabele, functiile de membru, 120 de reguli pentru
  membri, paza coloanelor din setari, cele patru functii cu drepturi depline, rolurile de sistem.
- **Tipurile bazei** au cele patru tabele noi si coloana `stare_membru.notificari_vazute_la`.

**Ce NU s-a schimbat pentru un proprietar:** nimic. Regulile lui sunt cele de ieri, cuvant cu cuvant.

**Porti, toate verzi:** `tsc` 0 erori; suita 13.283 trecute din 13.285 (2 sarite, ca inainte); `lint:prag --check`;
`build:ci`; `tipuri-db --check`; `npm run roluri-baza` (migratia e la zi cu sursa).

**Probe:**

| Ce | Unde | Rezultat |
|---|---|---|
| Sursa si migratia: permisiunile, matricea scrisa a doua oara rand cu rand, fiecare tabel cu regula de proprietar are rand pentru membri (citit din schema de referinta), niciun membru nu primeste o scriere pe care proprietarul n-o are, cele 87 de coloane din setari impartite, bucata generata la zi, asteptarile pe roluri, migratia fara nicio comanda de scoatere, nicio functie cu drepturi depline deschisa tuturor, amprentele bazei | `src/lib/acces/permisiuni.test.ts` (14) | trec |
| Ce s-a aplicat pe demo e ce spune codul: patru amprente (permisiuni, roluri, reguli, coloane) | `npm run roluri-amprente` + interogarea ei, pe demo | toate patru egale |
| „Proprietarul de ieri”: 10 persoane, inainte si dupa migratie | `proba.acces`, `proba.diferente('inainte-a3', 'dupa-a3')` | zero diferente pe cele 100 de tabele existente; apar doar cele 4 noi, pe care nimeni nu le poate scrie din browser |
| Matricea persoana x tabel x comanda, Casa Lumen: administrator, manager, agent, responsabil produse, operator, rol propriu, membru suspendat | `proba.matrice`, rularea `matrice-e6` | zero abateri pe tabelele magazinului: fiecare vede si poate exact cat proprietarul unde are voie si exact cat un strain unde nu are. Vad ca proprietarul: 70, 69, 35, 20, 29, 14 si 1 tabel |
| Un om cu roluri diferite in doua magazine; managerul unui magazin, in altul | `matrice-e6-popa` | rolurile nu trec dintr-un magazin in altul; in magazinul strain e un strain |
| Regulile fine, cu roluri adevarate: functiile de membru, randuri care nu au voie sa existe, tabelele echipei, paza coloanelor din setari (masurata in TABEL), magazin nepublicat si catalog, notificari si facturi, stergerea datelor unui client, suspendare si scoatere pe loc, alt magazin | `select proba.roluri();` (56 de verificari) | toate bune; nimic nu ramane scris |
| 9 greseli puse dinadins in baza, pe rand, in tranzactii anulate (suspendatul nu mai e oprit, permisiunea nu mai conteaza, paza coloanelor oprita, rolul altui magazin deschide, tabelul membrilor primeste drept de scriere, catalogul doar pentru proprietar, membrii nu-si mai vad magazinul, stergerea datelor pentru orice membru, o regula de adaugare pe comenzi) | pe demo | toate prinse (intre 1 si 15 verificari cazute fiecare); baza neatinsa dupa |
| Frana de urgenta | pe demo, intr-un bloc anulat | 120 de reguli inchise: managerul 394 -> 0 comenzi, proprietarul 394 |
| Planul listei de comenzi a proprietarului (cele mai noi 50) | `explain analyze`, pe demo | acelasi index (`idx_orders_business_created`); regula membrilor e un subplan socotit o data; 2,3 ms |

**Ce NU s-a facut sau nu s-a putut proba:**

- **Scoaterea de tot a migratiei** nu s-a rulat pe demo: comenzile de scoatere cer confirmarea lui in conector. E
  scrisa mai sus si se ruleaza cu el la E9. Frana de urgenta (fara nicio scoatere) e probata.
- **Viteza pe un tabel mare.** Demo are 394 de comenzi in cel mai mare magazin. Planul arata ca indexul se foloseste
  la fel si ca regula noua nu se socoteste pe rand; o masuratoare pe 100.000 de randuri se face la E9.
- **Aplicarea tuturor migratiilor pe o baza goala** (plan, 8.8): la E9.
- **Poarta de pe server nu stie inca de membri.** Baza ii lasa, dar aplicatia intreaba tot „e magazinul tau?”. E
  etapa E7.

**Gasit pe drum:**

- ⚠ **O scriere refuzata prin vederea de setari raporteaza „1 rand”.** Vederea `store_settings` scrie in tabel
  printr-un declansator care intoarce randul oricum: cand regula tabelului respinge scrierea (un membru fara nicio
  permisiune in setari), nu se scrie nimic, dar cel care a cerut vede „1 rand modificat”, fara eroare. Pentru
  proprietar nu se intampla (regula lui trece mereu). Urmarea pentru E7: poarta de pe server trebuie sa refuze
  INAINTE, altfel un membru ar vedea „Salvat” fara sa se fi salvat nimic. Cand paza coloanelor refuza (un membru cu
  alta permisiune de setari), eroarea e adevarata si poarta numele coloanei.
- `next_order_number` (functia care urca numarul de comanda) nu poate fi chemata de un om logat, ci doar de server.
  E bine asa; proba o tine.
- Dosarul `scripts/` e ignorat de git in afara de ce e enumerat: cele doua unelte noi au trebuit trecute in
  `.gitignore`, altfel ar fi existat doar pe masina asta (capcana e descrisa chiar in fisier).

**De rezolvat in etapele urmatoare (stiute, nu uitate):**

- E7: poarta `cereAcces(permisiune, magazin)`; cadrul panoului si comutatorul sa stie de magazinele in care omul e
  membru; actiunile care scriu in `businesses` cu drepturile omului, prin server pentru membri; stergerea unui fisier
  incarcat de altcineva; clopotelul membrilor pe `notificari_vazute_la`; jurnalul scris din poarta.
- E8: limita de membri pe plan la invitare (Basic 1, Premium 5, Ultra fara limita: cifrele mele, de confirmat de el);
  la mutarea proprietatii, noul proprietar nu poate ramane si membru (baza refuza randul, fluxul trebuie sa-l scoata
  inainte); editorul de roluri sa arate ce permisiuni merg impreuna (o permisiune de scriere fara cea de vedere a
  aceluiasi modul nu atinge nimic in baza).
- Tabela „tabel -> permisiune” si impartirea coloanelor din setari, de revazut de el.

**Lectii:**

1. ⚠⚠ **Inainte de a rescrie o suta de reguli, se citesc.** Toate cele 97 spuneau acelasi lucru. Nu era nimic de
   despartit: se putea adauga langa. Drumul din plan, luat fara masuratoare, ar fi atins fiecare regula a fiecarui
   proprietar ca sa obtina acelasi acces.
2. ⚠⚠ **„Cate randuri a modificat” nu e „s-a scris”, cand scrierea trece printr-o vedere cu declansator.** Paza se
   masoara citind tabelul dupa, cu drepturi depline. Prima forma a probei numara randurile raportate si ar fi luat
   drept gaura o scriere care nu s-a facut.
3. ⚠⚠ **Ce se ruleaza de mana pe o baza se verifica dupa, cu o amprenta socotita din doua parti.** 120 de reguli si
   5 roluri au ajuns in baza prin copiere. Patru amprente (cod si baza) spun ca au ajuns intregi; fara ele, o litera
   gresita intr-o permisiune ar fi fost o regula care nu deschide nimic, in tacere.
4. ⚠ **Un declansator care trebuie sa stie cine scrie direct se uita la `current_user` si ramane fara drepturi
   depline.** Intr-o functie cu drepturi depline, `current_user` e proprietarul functiei; identitatea din cerere
   (`auth.uid()`) ramane a omului si cand scrie serverul sau o functie de incredere in numele lui.
5. ⚠ **Persoanele de reper nu se refolosesc ca persoane de proba.** Un cont folosit ca „strain” in reper si facut apoi
   membru schimba reperul. Membrii de proba sunt alte conturi.
6. ⚠ **Ordinea din JavaScript nu e ordinea din baza.** `localeCompare` aseaza altfel cratimele, iar sortarea dupa
   randul intreg aseaza `storefront_design_draft` inaintea lui `storefront_design`. Amprentele se construiesc cu
   aceeasi ordine in ambele parti: a octetilor, pe aceeasi cheie.
7. **Cifrele dintr-o proba se numara, nu se ghicesc.** Am scris „61 de permisiuni” si „12 reguli de stergere”;
   erau 54 si 11. Proba a cazut pe ghicitul meu, nu pe cod.
8. Conectorul bazei lasa sa treaca o regula `for delete` (nu sterge nimic); cere confirmare doar pentru comenzile
   care scot sau sterg. O migratie scrisa fara ele se aplica intreaga pe demo, deci demo si productia primesc
   acelasi fisier.
9. Un script cu bare inverse nu se scrie printr-un bloc de text al terminalului: barele se pierd pe drum (a treia
   oara in lucrarea asta). Se scrie cu unealta de fisiere.

### E7. Rolurile pe server

**Ce s-a facut (30.11.2026):**

1. **Poarta cere si CE vrei sa faci.** Cele patru functii (`magazinulMeu`, `magazinulMeuSauNimic`, `magazinulNumit`,
   `magazinulCurent`) au un argument obligatoriu, `cerinta`: o permisiune, oricare dintr-o lista, „orice om din echipa”
   sau „doar proprietarul” (`src/lib/acces/cerinte.ts`, modul fara importuri de server). Proprietarul trece cu aceeasi
   singura citire ca inainte. Un membru costa trei citiri: e proprietar? apoi randul lui de membru (cu rolul) si
   magazinul, deodata. Un rand suspendat, un rol al altui magazin si o baza care nu raspunde nu deschid nimic.
2. **Fiecare functie si-a primit permisiunea.** Am scos din cod toate cele 802 functii exportate din fisierele „use
   server” si cele 212 metode de ruta, am generat o propunere dupa fisier si dupa verb, am revazut-o functie cu functie
   (cu locul din care e chemata fiecare si cu comentariul ei) si am corectat 261. Un codemod pe arborele de sintaxa a
   pus cerinta la chemarile portii si a dus-o prin ajutatoarele din fisier (primul lor parametru) pana la locurile
   care le cheama; a atins 211 fisiere. Numarat in arborele de acum, dupa corecturile de mana: 285 de chemari ale
   portii in 181 de fisiere si 119 ajutatoare care primesc cerinta, chemate din 656 de locuri. Compilatorul a gasit
   apoi zero chemari ramase fara cerinta.
3. **Ce nu trecea deloc prin poarta.** 20 de functii si 2 rute de magazin se bazau doar pe regulile bazei (stergerea
   unui cos, clientii, segmentele, comenzile unui discount, mesajele, starea unui import, retururile, campaniile de
   SMS, campurile aditionale ale comenzii, cautarea din panou, raportul unui import, factura abonamentului). Trec acum
   prin poarta, la fel ca `updateBusiness` (se sprijinea pe filtrul `user_id` al propriei scrieri) si, pentru membri,
   `markNotificationsRead`. Lista lor iese din compararea arborelui cu cel de dinaintea etapei
   (`e7-nou-prin-poarta.cjs`, in dosarul de lucru al sesiunii). Restul (85 de actiuni, 175 de rute, 6 pagini) sunt exceptii cu motivul scris in
   `exceptii-poarta.ts`: vitrina, contul omului, panoul platformei, cronurile, webhookurile, contul cumparatorului.
   Unde paza lor se poate citi din sursa (administratorul platformei, secretul cronului, omul logat), proba cere si
   dovada ei.
4. **Cadrul panoului stie de membri**: lista magazinelor in care LUCREAZA omul, calitatea lui in cel curent, meniul
   dupa rol, notificarile magazinului cu semnul „vazut” al fiecarui membru, pagina de magazin inactiv pentru un membru.
5. **Jurnalul** se scrie din poarta (`jurnal.ts`), dupa ce raspunsul a plecat.

**Probele (toate trec):**

- `poarta-roluri.test.ts` (19): poarta adevarata pe o baza in memorie. Matricea 5 roluri x 54 de permisiuni (270 de
  raspunsuri, cu asteptarea luata direct din lista rolului), proprietarul, strainul, omul din alt magazin, membrul cu
  identificatorul altui magazin, suspendatul, rolul altui magazin, rolul propriu, o permisiune scoasa din rol, „nu
  stiu”, jurnalul.
- `permisiuni-pe-functii.test.ts` (15): nicio functie fara poarta si fara exceptie; exceptiile au dovada si nu tin
  randuri moarte; nicio actiune nu-si primeste cerinta de la browser; lista din depozit e cea din cod; ROL x FUNCTIE
  (5 roluri x 846 de functii, cu poarta adevarata chemata pentru fiecare cerinta diferita); 33 de fluxuri spuse de
  mana (comanda, AWB, factura, rambursare, retur, produs, import, listare, discount, oferta, client, design, setari,
  abonament, SMS); meniul si paginile cer acelasi lucru; o pagina refuzata il intoarce pe om; poarta si baza spun
  acelasi lucru la scrierile facute cu drepturile omului.
- Probele portii de pana acum, aduse la semnatura noua (6 fisiere din `src/lib/acces`), si 27 de fisiere de probe
  din restul codului care tintuiau textul chemarilor: spun acum si CE permisiune se cere.
- 21 de mutatii (un membru suspendat trece, un rol al altui magazin deschide, o lista cere toate permisiunile,
  randul de membru citit fara contul omului, o actiune fara poarta, o cerinta primita de la browser, un cron fara
  secret, meniul nefiltrat, scrierea in `businesses` iar cu drepturile omului ...): toate prinse.
- Portile: `tsc` 0 erori; suita 13.329 de probe, 13.327 trecute, 2 sarite; lintul nu a crescut; `build:ci` a trecut;
  deriva tipurilor nu a crescut; `roluri-baza` si `permisiuni-functii` la zi.
- Pe baza demo: amprentele din cod = cele din baza; `proba.roluri()` curata; reperul `reper-e7` (vezi E.3).

**In browser, cu o sesiune adevarata** (contul de admin de pe demo, facut membru in magazinul lui Popa; rolul schimbat
din baza intre pasi):

- Operator comenzi: meniul are Panou, Comenzi (Toate comenzile, Retururi), Clienti, Produse. Comenzile si produsele se
  deschid; discounturile, integrarile, pagina Stripe si editorul il intorc in panou. Schimba starea unei comenzi
  (trece, apare in jurnal cu numele, rolul si fapta); incearca s-o anuleze (refuzat, comanda neschimbata in baza);
  incearca sa salveze un produs (refuzat, produsul neschimbat).
- Responsabil produse: aceeasi salvare, din aceeasi fila, trece dupa schimbarea rolului (permisiunile se citesc la
  fiecare cerere). Comenzile il intorc in panou, iar panoul nu arata nicio comanda.
- Manager: vede integrarile si pagina unui curier, cu secretele mascate (nicio valoare criptata in pagina); cererea
  care are nevoie de secret e refuzata.
- Suspendat: fila ramasa deschisa e refuzata la prima apasare; panoul revine in magazinul lui; magazinul dispare din
  comutator.
- Magazin inactiv: ca operator vede pagina „magazinul e inactiv” (verificata si la 320 si 390 px: fara depasire,
  butoane de 44 px); ca administrator vede pagina de plata.
- Proprietarul, in magazinul lui: panoul, meniul intreg, comenzile, integrarile (54 de carduri), o pagina de curier
  si Setarile arata si merg ca inainte.

**Gasite pe drum si reparate:**

- ⚠⚠ **Doua pagini se deschideau si fara voie.** Lista de integrari si pagina Stripe nu intrebau deloc daca au primit
  magazinul: se desenau goale de date pentru un om fara `integrari.vede`. S-au vazut doar in browser. Proba noua
  („o pagina refuzata il intoarce pe om”) le-ar fi prins.
- ⚠⚠ **Ajutatorul de secrete lasa doar administratorul de integrari, dar il chemau si faptele de zi cu zi.**
  Rambursarile si cautarea de localitati la emiterea unui AWB isi luau secretul prin `secretDinConfig`. Un manager ar
  fi fost refuzat cu „completeaza cheia”. Ajutatorul primeste acum cerinta celui care il cheama.
- ⚠⚠ **Facturarea automata chema actiunea butonului**, deci cerea `comenzi.facturi` de la omul care schimbase starea
  (patru case din sase).
- ⚠⚠ **Scrierile cu cheia de serviciu legate de `user_id`** (legarea si dezlegarea domeniului): pentru un membru cu
  voie la setari n-ar fi schimbat niciun rand si ar fi raspuns „salvat”.
- Verificarea starii WhatsApp si maparea categoriilor Google scriu in coloana cu cheile integrarii: cer acum
  `integrari.administreaza` (cu `integrari.vede`, respectiv cu voie la produse, baza ar fi refuzat scrierea).
- Trei reguli din baza nu se potriveau cu poarta (vezi pasii E7).

**Sweep „identificatori din alt magazin”** (scriptul `e7-alt-magazin.cjs`, in dosarul de lucru al sesiunii): 24 de
scrieri si 17 citiri facute cu cheia de serviciu aleg randul doar dupa identificator, fara magazin in acelasi lant.
Citite una cate una: fiecare vine dupa ce randul a fost citit si legat de magazinul trecut prin poarta
(`job.business_id !== businessId`, sau poarta chemata chiar cu `business_id`-ul randului). Cele patru de la pornirea
platilor din vitrina nu tin de panou. Nicio gaura gasita.

**Ce NU s-a putut proba aici:**

- Plata abonamentului de catre un administrator membru (pagina de plata i se arata; ruta cere
  `abonament.administreaza`). Fara chei Stripe de test nu s-a rulat. De verificat cu el: pe ce client Stripe si pe ce
  adresa de e-mail pleaca factura cand plateste alt om decat proprietarul.
- Celelalte roluri in browser pas cu pas (agentul, rolul propriu): sunt acoperite de probele automate si de matricea
  de pe baza; in browser s-au trecut patru stari.

**De rezolvat in E8 (stiute, nu uitate):**

- Panoul principal al unui membru fara voie la comenzi arata lista de pornire „Primeste prima comanda” (numara zero
  comenzi) si cardurile de vanzari goale; bara de jos de pe telefon, butonul „Adauga”, legatura „Setari” si sectiunile
  din Setari nu sunt filtrate; comutatorul scrie „Magazinele tale” si peste cele in care omul e doar membru.
- Mesajele unui refuz sunt cele vechi („Magazin negasit”, „Acces interzis”, „Completeaza parola”): corecte ca refuz,
  nepotrivite ca text pentru un membru. Se rezolva odata cu ascunderea butoanelor.
- Stratul de intrare (`middleware.ts`) trimite la deschiderea unui magazin un cont fara magazin propriu: la
  acceptarea invitatiei.
- Jurnalul: detaliul faptelor sensibile (pret, stergere, export, chei, echipa, abonament), intrarea suportului Edinio
  intr-un cont (un rand la pornirea impersonarii), pagina lui.
- Editorul de roluri: o fapta bifata o trage dupa ea pe „vede” a aceluiasi modul (altfel nu atinge nimic in baza).
- Scoaterea randului de membru al contului de admin din magazinul lui Popa, prin aplicatie.
- De revazut de el: lista din `PERMISIUNI-PE-FUNCTII.md` (in special marketplace-urile si ce inseamna
  `comenzi.anuleaza`).

**Lectii:**

1. ⚠⚠ **O pagina care nu intreaba daca a primit magazinul se deseneaza si cand nu l-a primit.** Poarta refuza corect
   si nimeni nu se uita la raspuns. Nu s-a vazut in nicio proba pe text; s-a vazut cu un om adevarat in browser.
2. ⚠⚠ **Un ajutator comun poarta permisiunea celui care l-a scris prima oara.** `secretDinConfig` a fost facut
   pentru formularul integrarii, apoi l-au luat si rambursarile. Cand un ajutator ajunge chemat din doua feluri de
   fapte, permisiunea trebuie sa vina de la cel care cheama.
3. ⚠⚠ **O automatizare nu cere voie de la omul care a apasat altceva.** Facturarea automata e a magazinului. Daca
   trece prin actiunea unui buton, mosteneste permisiunea butonului.
4. ⚠⚠ **Un filtru `user_id` pe o scriere cu cheia de serviciu e o paza de proprietar ascunsa.** Trece de poarta,
   scrie zero randuri si raspunde „salvat”. Dupa poarta, scrierea se leaga de magazinul verificat.
5. ⚠ **Poarta si baza se compara mecanic.** O functie deschisa membrilor care scrie cu drepturile omului intr-un loc
   inchis in baza nu da nicio eroare la modificare si la stergere. Proba care pune cele doua fata in fata a gasit
   sase nepotriviri pe care citirea listei nu le aratase.
6. ⚠ **O persoana de reper facuta membru schimba reperul** (lectia 5 de la E6, repetata cu buna stiinta: e singurul
   cont cu sesiune). Diferentele s-au numarat, s-au explicat rand cu rand si reperul s-a refacut.
7. **`updated_at` nu se poate pune la loc**: un declansator il rescrie la orice modificare. Datele de proba se
   aleg stiind ca urma asta ramane.
8. Un script cu ghilimele si accente nu se trimite printr-un bloc de text al terminalului (a patra oara): se scrie cu
   unealta de fisiere si se ruleaza. Iar un script care tipareste diacritice pe Windows cere `PYTHONIOENCODING=utf-8`.

### E8. Echipa in interfata

**Pasul 1, facut (30.11.2026):**

1. **Baza (migratia A4).** Acceptarea unei invitatii si mutarea proprietatii sunt functii ale bazei: o singura
   tranzactie, cu randul tinut blocat. Probate pe demo cu doua blocuri care se anuleaza singure
   (`scripts/tests/proba-echipa.sql`): 39 + 7 rezultate, toate cele asteptate (jeton necunoscut, invitatie expirata,
   retrasa, alta adresa, a doua apasare, alt cont cu acelasi jeton, proprietarul, omul deja in echipa; mutarea catre
   un strain, un suspendat, el insusi; randurile care merg cu magazinul si cele care raman).
2. **Serverul.** `lib/echipa/` (regulile dintre oameni, faptele, invitatia, datele echipei, textele jurnalului),
   `lib/magazin/stergere.ts`, patru fisiere de actiuni (`echipa`, `invitatie`, `proprietate`, `cont-fara-magazin`).
   Faptele primesc un context deja trecut prin poarta si se probeaza pe o baza in memorie.
3. **Interfata.** Setari > Echipa (Membri, Roluri, Jurnal) si Setari > Magazin > Proprietate; pagina invitatiei
   (`/invitatie/<jeton>`); ecranul omului fara niciun magazin; sectiunile din Setari, bara de jos, butonul „Adaugă” si
   panoul principal dupa rol.
4. **Intrarea in cont.** Omul cu o invitatie deschisa in browser se intoarce la ea dupa parola, dupa cod, dupa Google
   si dupa inregistrarea obisnuita (un cookie de o ora, pus de stratul de intrare cand se deschide pagina invitatiei).

**Probele (toate trec):** `reguli` (9), `fapte` (23, cu lista de atac din plan), `invitatie` (11), `in-aplicatie` (14),
`cadru-dupa-rol` (5), `stergere` (12), plus probele vechi aduse la zi. Portile: `tsc` 0 erori; suita 13.406, fara
nicio cadere; lint, `build:ci`, tipuri, `roluri-baza`, `permisiuni-functii` (859 de functii, rute si pagini).

**In browser, pe demo, cu sesiunea adevarata:**

- proprietar, in magazinul de proba: invitatie trimisa (e-mailul e oprit dinadins: apare avertismentul si „Retrimite”),
  retrimisa, retrasa; locurile de pe plan (Basic: 1) inchid butonul de invitare; rol propriu creat (fapta bifata si-a
  bifat vederea); un om pus in echipa din baza: rol schimbat, suspendat, reactivat, scos; jurnalul le arata pe toate,
  cu detaliu si fara randuri dublate;
- pagina invitatiei: omul invitat, logat (accepta dintr-o apasare); nelogat (formularul de cont si „Intră în cont”,
  citite din raspunsul serverului); jeton necunoscut si jeton stricat; niciun script strain;
- dupa acceptare: panoul magazinului, ca Operator comenzi (meniul lui, fara lista de pornire, fara butonul de
  publicare, fara „Adaugă”); Setari cu doar „General” si „Securitate”; „Pleacă din echipă” il intoarce in magazinul lui;
- pe telefon (320 si 390 px): bara dreapta a operatorului, patru file de 64 px, nicio depasire.

**Gasite pe drum:**

- ⚠⚠ **Starea „cont fara niciun magazin” era o bucla** (panou -> pasii de deschidere -> panou). Nu tinea doar de
  echipa: orice cont cu magazinul sters ajungea in ea.
- ⚠⚠ **Lista de roluri de la invitare venea cu „Administrator” ales.** Vazut in browser, nu in probe.
- ⚠ Conectorul bazei cere confirmarea omului si pentru o functie care doar CONTINE o comanda de stergere. Migratia a
  fost rescrisa fara niciuna (la mutarea proprietatii, randul de membru al noului proprietar devine randul fostului
  proprietar), iar stergerea unui magazin o face codul, printr-o cerere obisnuita catre baza.
- ⚠ `auth/callback/route.ts` are terminatii de rand amestecate. Un script care rescrie fisierul intreg face 22 de
  randuri vechi sa para schimbate. Refacut pornind de la octetii vechi, cu doar cele 7 randuri noi.

**Ce NU s-a putut proba aici:**

- e-mailul de invitatie ajuns intr-o casuta adevarata (trimiterea e oprita pe masina de lucru);
- mutarea proprietatii si stergerea unui magazin din browser, pana la capat: cer parola contului, pe care nu o
  introduc. Sunt probate pe baza (functia) si pe baza in memorie (fapta), iar ecranele pana la confirmare, in browser;
- anularea unui abonament adevarat la stergere (fara chei de plata locale): probata cu un serviciu de plati fals.

**Pasul 2, facut (30.11.2026, `74d96642`): butoanele si formularele din pagini, dupa rol.**

1. **Inventarul.** 114 componente ale panoului cheama fapte pe care un rol care vede pagina nu le poate face. Pentru
   fiecare fapta de server importata de o componenta la care se ajunge din panou, fiecare drum de import de la o
   pagina pana la componenta trebuie sa treaca printr-o intrebare despre rol. Regula e o proba
   (`butoane-dupa-rol.test.ts`), nu o lista facuta o data: o fapta noua pusa pe un buton fara intrebare o face sa cada.
2. **Doua unelte.** `useAreVoie` / `areVoie` ascund butoanele din liste; `DoarCitireFara` arata un formular blocat, cu
   nota „Poți doar să vezi”. Blocarea e un `<fieldset disabled>` plus un context (`ZonaBlocata`), fiindca
   comutatoarele si editorul de text nu sunt campuri adevarate de formular si un fieldset singur nu le opreste.
   Neblocata, zona nu pune niciun element in pagina: pentru proprietar, pagina e aceeasi ca inainte.
3. **Unde.** Comenzi (lista veche si asezarile noi, pagina comenzii, panourile de marketplace, tbi, easySales),
   clienti (bara de selectie, conturi, segmente, import), produse (lista, formularul, pachete, stoc, categorii,
   branduri, import), discounturi, oferte, retururi, integrari (scheletul `PaginaIntegrare` si cele scrise de mana),
   editorul magazinului, biblioteca media, temele, mesajele din formulare.
4. **Jurnalul:** deschiderea unei pagini nu mai lasa urma (vezi D).

Probele pasului 2: `butoane-dupa-rol` (4), `cadru-dupa-rol` (5), `poarta-roluri` (20), `permisiuni-pe-functii` (16),
plus sase probe vechi care tineau textul componentelor, aduse la forma noua. Portile: `tsc` 0 erori; suita 13.412,
fara nicio cadere; lint (51 de erori, ca inainte), `build:ci`, tipuri, `roluri-baza`, `permisiuni-functii`.

In browser, pe demo, cu sesiunea adevarata (rolul schimbat din baza si pus la loc):

- agent de vanzari: lista de comenzi, meniul unei comenzi, bara de selectie, pagina comenzii (fara anulare, fara
  export), lista de produse si formularul produsului blocat, categorii, branduri, pachete, bara clientilor (fara
  „Descarcă” si fara „Șterge datele”), discounturi, oferte, retururi;
- operator de comenzi: clientii doar de vazut, retururile de gestionat, fara export;
- manager: pagina fGO blocata, cu nota; Setari > Livrare doar de citit (23 de comutatoare, niciunul viu); editorul
  blocat, cu nota; pagina eMAG cu nota; sertarul unui client fara „Șterge”;
- proprietar, in Casa Lumen: nicio zona blocata, toate butoanele (pagina e neschimbata).

**Pasul 3, facut (30.11.2026, `622965f9`): detaliile din jurnal, exportul de clienti, contul cu echipa, Admin.**

1. **Jurnalul cu detaliu** (vezi D pentru lista faptelor). Trei piese:
   - `lib/echipa/detalii-jurnal.ts` compune detaliul (pur, probat: un pret neschimbat nu lasa niciun rand);
   - `noteazaFaptaCuDetaliu` (`lib/acces/jurnal.ts`) il scrie, din actiune, dupa ce fapta a reusit. Rolul omului se
     citeste din baza, fiindca actiunile vechi trec de poarta fara sa afle in ce calitate lucreaza el;
   - randul cu detaliu tine minte fapta (om, magazin, permisiune), iar randul general al portii pentru aceeasi
     apasare, amanat pana dupa raspuns, o gaseste si tace.
2. **Integrarile.** `poartaIntegrarii("Netopia")` da aceleasi functii ale portii, cu numele integrarii pus in randul
   de jurnal. 60 de fisiere (53 de actiuni si 7 rute) isi iau poarta asa; doar randul de import s-a schimbat in ele,
   chemarile au ramas cum erau. Analizatorul care scoate „functie -> permisiune” din cod o recunoaste (lista a ramas
   la 860). `integrarile-in-jurnal.test.ts` tine tabelul „fisier -> nume” si cade daca un fisier NOU care cere
   `integrari.administreaza` nu intra nici in tabel, nici in lista exceptiilor cu motiv.
3. **Suportul Edinio.** Ruta de preluare a unui cont scrie un rand `suport.intrare` in fiecare magazin in care
   lucreaza contul (al lui, ori ca membru activ). Ce face suportul dupa aceea se scria deja, rand cu rand, marcat.
4. **Scriitorii jurnalului isi primesc baza din afara** (`scrieRandulPortii`, `scrieFaptaDinModul`,
   `scrieIntrareaSuportului`): regulile lor sunt probate pe o baza in memorie (`jurnal-reguli.test.ts`, 8 probe),
   nu doar pe textul codului.
5. **Exportul de clienti** trece prin poarta (`noteazaExportulDeClienti`).
6. **Stergerea unui cont cu echipa** (`lib/echipa/stergere-cont.ts`, chemata din `deleteAccount`).
7. **Admin:** `lib/echipa/pentru-admin.ts` (doar citiri) si cele doua carduri. O citire cazuta se spune pe ecran
   („nu a putut fi citită”), nu se deseneaza ca o echipa goala.

Probele pasului 3: `detalii-jurnal` (10), `jurnal-reguli` (8), `integrarile-in-jurnal` (4), `stergere-cont` (5),
`pentru-admin` (5), una noua in `poarta-roluri` (21). Portile: `tsc` 0 erori; suita 13.445 (13.443 trec, 2 sarite,
nicio cadere); lint (ca inainte), `build:ci`, tipuri, `roluri-baza`, `permisiuni-functii` (860).

In browser, pe demo, ca proprietar al magazinului Casa Lumen (care are 7 oameni in echipa):

| Ce s-a facut | Ce a aparut |
|---|---|
| Clienti: un client bifat, „Descarcă” | Fisierul `clienti-2026-11-30.csv` s-a cerut abia dupa raspunsul serverului; in jurnal, „A exportat clienți, 1 client” |
| Un produs: pretul din 89,99 in 91,99, apoi inapoi | Doua randuri „A schimbat prețul unui produs”, cu numele produsului si „de la 89,99 lei la 91,99 lei”; niciun rand general alaturi |
| Google Ads: eticheta de conversie schimbata si pusa la loc (doua salvari in 30 de secunde) | UN rand „Conectează integrări și le schimbă cheile”, cu numele integrarii |
| Setari > Echipa > Jurnal | Cele patru randuri, cu omul, rolul si ora; filtrul „Partea de magazin” le alege pe module (Integrări, Produse, Clienți; Abonament: „Nimic în jurnal pentru alegerea asta.”) |
| Admin, pagina magazinului | „Echipa (7)”: nume, adresa, rol, „Suspendat” la cel suspendat (ultimul), legatura spre contul fiecaruia; un magazin fara echipa: „Doar proprietarul lucrează în magazin.” |
| Admin, pagina unui om care lucreaza in doua echipe | „Lucrează în echipa altor magazine (2)”, cu rolul din fiecare; la un om fara echipe, cardul lipseste |
| Aceleasi, la 371 px | Jurnalul si cele doua carduri: nicio depasire in lateral |

**Gasite pe drum (pasii 2 si 3):**

- ⚠⚠ **Un comutator nu e un camp de formular.** Intr-o sectiune pusa intr-un `<fieldset disabled>`, comutatoarele
  ramaneau vii (sunt `<span>`-uri), iar editorul de text la fel (`contenteditable`). Vazut in browser, nu in probe.
- ⚠⚠ **Proba de acoperire nu e proba de purtare.** Proba statica trecea, iar agentul de vanzari vedea „Export” in
  lista de comenzi: lista e desenata de asezarile noi, care isi iau butoanele prin context. Ce vede fiecare rol s-a
  verificat in browser, rol cu rol.
- ⚠⚠ **Un script cu bare inverse nu se scrie printr-un heredoc.** Shellul pierde un rand de escapare: `\b` a ajuns in
  fisier ca un caracter de control, intr-o expresie dintr-o proba. Scripturile se scriu cu unealta de scriere, iar
  inaintea fiecarui comit se cauta caractere de control in fisierele schimbate.
- ⚠ **Bara de file din pagina de Admin a unui magazin impingea toata pagina in lateral pe telefon** (`w-fit` fara
  `max-w-full`). Veche; gasita masurand cardul nou la 371 px.
- ⚠ Cardul nou de echipa, pus intre „Detalii business” si „Domenii”, lasa un gol langa primul si il impingea pe al
  doilea singur pe un rand. Vazut in browser; mutat dupa „Domenii”.
- ⚠ O proba veche tinea inceputul listei de coloane citite la stergerea unei comenzi, alta tinea capatul rutei de
  preluare a unui cont. Randurile noi de jurnal s-au pus astfel incat ce pazeau ele sa ramana pazit.
- `FeaturesClient.tsx` nu mai e folosit de nicio pagina (cod mort, lasat cum era).

**Ce NU s-a putut proba aici (pasii 2 si 3):**

- randurile de jurnal pentru rambursari, pentru platile de abonament si pentru stergerile de categorie, brand si
  fisiere: in browser n-au fost facute (nu exista procesatori de plata ori chei Stripe pe masina de lucru). Sunt
  probate pe baza in memorie (scriitorul) si pe textul actiunilor (locul si ordinea);
- refuzul stergerii unui cont cu echipa, in browser: vine dupa parola, pe care nu o introduc. Probat pe baza in
  memorie si pe ordinea pasilor din `deleteAccount`;
- intrarea suportului intr-un cont, in browser: preluarea unui cont se face doar cu acordul lui. Probata pe baza in
  memorie;
- trecerea LUI prin fiecare rol, cum cere planul („treci tu, in browser, prin fiecare rol: inviti, accepti, lucrezi,
  esti refuzat unde trebuie, scoti omul”).

**De facut cu el, inaintea lansarii (pe langa E9):**

1. Trece prin fiecare rol pe demo si sterge „Proba Magazin Nou” din Setari > Proprietate (vezi E.2).
2. Hotararile din tabelul D de la E8, in special: cele 14 fapte lasate la vedere pentru roluri proprii, pagina unei
   integrari blocata toata, randurile de jurnal ale abonamentului (ce vine de la Stripe nu se scrie), limita de
   membri pe plan (cifrele lui).
3. Cu chei Stripe de TEST: scenariile de plata din jurnalul E3, plus plata pornita si pagina de plati deschisa de un
   administrator membru (acum lasa si urma in jurnal).

### E9. Verificarea finala (fara lansare)

Planul cere la E9 capitolele 8.6-8.8 intregi, apoi capitolul 10 (lansarea). Aici e tot ce s-a putut face fara el;
lansarea e lista „Ziua lansarii”, de sus.

**1. Regula „proprietarul de ieri” (8.5).** Rularea `e9-final` fata de `reper-e7`: 24 de diferente, toate urme de
proba, in sase tabele; 98 de tabele fara nicio diferenta, la toate cele 10 persoane (vezi E.3).

**2. Regulile fine ale rolurilor, pe baza.** `select proba.roluri();`: 57 de verificari, niciuna rea. Cele patru
amprente cod-baza se potrivesc pe demo; 120 de reguli pentru membri.

**3. Proba de refuz (8.3).** `refuzul-opreste.test.ts`: pe arborele de sintaxa, niciuna dintre cele 276 de chemari
ale portii din afara dosarului ei nu-si arunca raspunsul si niciun raspuns pus intr-o variabila nu ramane necitit.
Cercetat in plus, cu un script: toate cele 268 de raspunsuri puse in variabile sunt si verificate (intr-o conditie,
cu `!`, `?.`, intoarse ori date altei functii); niciunul nu e folosit direct, fara intrebare.

**4. Lista de atac (8.7).** Unde e dovada fiecarei incercari:

| Incercarea | Ce o opreste | Dovada |
|---|---|---|
| Un membru isi schimba singur rolul | tabelele echipei nu se scriu din browser; fapta de schimbare a rolului il refuza pe cel care se schimba pe sine | pe baza: `proba.roluri()` 3a, 3c (42501); in memorie: `reguli.test.ts`, `fapte.test.ts` |
| Un membru se face proprietar | `businesses` se scrie doar prin server; mutarea proprietatii cere „doar proprietarul”, numele scris si parola | pe baza: 5a, 9e; `proba-echipa.sql` (mutarea catre un strain, un suspendat, el insusi); `in-aplicatie.test.ts` |
| Un membru scos, cu fila ramasa deschisa | permisiunile se citesc din baza la fiecare cerere | pe baza: 8a, 8b (394 de comenzi vazute, apoi zero); `poarta-roluri.test.ts` („o permisiune scoasa din rol se pierde la urmatoarea cerere”); in browser, la pasul 1 al E8 |
| Invitatie folosita a doua oara, expirata, cu alta adresa | functia bazei verifica invitatia si o marcheaza folosita in aceeasi tranzactie | pe baza: `proba-echipa.sql` (39 de rezultate); `invitatie.test.ts` |
| Cookie-ul magazinului schimbat de mana cu un magazin strain | magazinul din cookie trece prin poarta, ca oricare altul | `magazin-curent.test.ts`; in browser, la E2 |
| Actiune chemata direct, fara pagina | fiecare functie isi cheama poarta, iar refuzul o opreste | `permisiuni-pe-functii.test.ts` (860 de functii, rol x functie), `refuzul-opreste.test.ts`; in browser, la E7 (anulare refuzata, comanda neschimbata) |
| Functie a bazei chemata direct cu alt magazin | 90 din cele 100 de functii chemabile de un om logat ruleaza cu drepturile lui (le pazesc regulile de acces); din cele 10 cu drepturi depline, 4 primesc un magazin si isi verifica singure omul | pe baza: 5b, 5c (catalogul unui magazin nepublicat), 7a-7c (`cont_rupe_legaturile`: managerul refuzat, administratorul altui magazin refuzat); matricea `proba.matrice` |
| Membru care cere cheile integrarilor | cheile se citesc criptate cu drepturile omului; in clar le citeste doar serverul, dupa poarta, cu `integrari.administreaza` | pe baza: 4h, 4j (`enc.v1.`), 4c (managerul nu rescrie cheia de facturare); `credentiale-nu-pleaca-in-browser.test.ts` |
| Membru care exporta clientii fara drept | butonul e ascuns, iar exportul intreaba intai serverul (`clienti.exporta`); exportul de comenzi cere `comenzi.exporta` | `detalii-jurnal.test.ts`, `butoane-dupa-rol.test.ts`; in browser, la pasii 2 si 3 ai E8. ⚠ Cine VEDE clientii ii poate copia de pe ecran (vezi D) |
| Administrator care incearca sa scoata proprietarul | proprietarul nu e un rand de membru; nimeni nu atinge un om mai puternic decat el | pe baza: 2a (23514); `reguli.test.ts` |
| Doua file pe doua magazine, salvare in cea veche | actiunile isi primesc magazinul de la pagina, nu din cookie | `magazinul-vine-de-la-pagina.test.ts`; in browser, la E5 |
| Intrarea suportului intr-un cont cu mai multe magazine | fiecare magazin al contului primeste randul lui in jurnal; faptele suportului sunt marcate | in memorie: `jurnal-reguli.test.ts`. ⚠ In browser nu s-a facut: preluarea unui cont cere acordul lui |

**5. Banii (8.6).** Cele 24 de scenarii din `scenarii-bani.test.ts` trec pe toata lucrarea (sunt in suita). Platile
prin Stripe de TEST raman de rulat cu el: lista e in jurnalul E3.

**6. Viteza (8.8).** Planurile de executie, cu rolul unui om logat:

- lista de comenzi a Casei Lumen (demo, dupa lucrare): pe indexul `idx_orders_business_created`, 2,1 ms pentru
  proprietar si 1,6 ms pentru un manager membru. Regula membrilor e un subplan socotit O DATA pe interogare (1,1-1,3
  ms la rece), nu pe fiecare rand; pentru un membru, subplanul proprietarului nici nu mai e rulat;
- o interogare care se bazeaza doar pe regulile de acces (fara filtru pe magazin): in productie AZI si pe demo dupa
  lucrare planul are aceeasi forma (filtru cu subplan socotit o data). Lucrarea adauga un subplan, nu schimba forma.
- ⚠ Catalogul de 100.000 de produse nu s-a putut masura cu regulile noi: demo n-are unul, iar in productie regulile
  inca nu exista. Se masoara dupa migratia A3, in fereastra de lansare (lista de produse a celui mai mare magazin).

**7. Toate migratiile pe o baza goala (8.8).** `repetitie-pe-baza-goala.mjs`, 24 de verificari, toate trecute:

- schema de referinta se ridica intreaga (173 de tabele, 317 functii, 128 de reguli: cifrele masurate la E0);
- A1, A2, A3 si A4 trec in ordine, fisiere INTREGI, si a doua rulare a fiecareia nu schimba nimic. Sunt primele
  rulari ale randurilor `drop ... if exists` din A1 si A2, pe care demo nu le-a rulat niciodata;
- migratiile adauga 314 obiecte si schimba 5 (cele patru functii si drepturile pe `notifications`); nu scot nimic
  in afara de dreptul de a rescrie din browser coloanele notificarilor;
- amprentele rolurilor din baza sunt cele din cod; 120 de reguli, 5 roluri de sistem; functiile echipei nu se pot
  chema din browser.

Legat de asta, citit din bazele adevarate (doar structura):

- **demo fata de fisiere:** din cele 319 obiecte adaugate ori schimbate, toate sunt identice pe demo, in afara de:
  35 de randuri de catalog `..._not_null` (Postgres 18+ le tine, 17 nu; nulitatea e in amprenta coloanei) si
  `cont_rupe_legaturile`, care pe demo n-are cinci randuri de comentariu pe care productia le are. O a doua
  diferenta, un comentariu din `copiaza_abonamentele_de_pe_cont`, a fost stearsa aducand functia de pe demo la
  litera fisierului;
- **productia de azi fata de schema de referinta:** identice (toate cele 317 functii cu drepturile lor, 128 de
  reguli, 50 de declansatoare, 531 de constrangeri, drepturile pe 173 de tabele), in afara de tabelul de rezerva
  `privat.esafe_20261126_variante_inainte`. `schema-baseline.sh --check` spune acelasi lucru;
- **reperele din productie:** randul pe care migratia rolurilor il schimba in cele patru functii apare exact o data
  in fiecare, in productia de azi.

**8. Drumul de intoarcere (capitolul 10).** `intoarcere/scoaterea-migratiilor.sql`, probat de aceeasi repetitie:
dupa scoaterea fiecarei migratii, inventarul bazei (5.462 de obiecte la schema de referinta: coloane, functii cu
drepturile lor, declansatoare, indexuri, constrangeri, reguli, drepturi pe tabele si pe coloane, secvente, vederi) e
identic cu cel de dinaintea ei; fiecare sectiune se poate repeta; dupa intoarcere, migratiile merg din nou, cu
acelasi rezultat; la fel o intoarcere oprita la jumatate (A4 si A3). Proba `drumul-de-intoarcere.test.ts` tine
fisierul legat de migratii: un tabel, o functie, un declansator ori o coloana adaugate fara scoaterea lor o fac sa cada.

**9. Portile de dinaintea urcarii (8.9).** `coloane-cerute-exista`: pe demo, toate tabelele lucrarii intregi (lipsesc
doar doua coloane Pepita, pe care demo nu le are si productia le are); pe productie, azi, exact cele 51 de coloane pe
care le aduc migratiile. `schema-baseline.sh --check`: vezi punctul 7.

**10. Interfata pe latime de telefon (8.4).** Pasul 2 al E8 fusese vazut doar pe ecran lat. Acum, pe demo, cu
sesiunea adevarata facuta membru in „Cris Jewels” (rolul pus din baza, scos la sfarsit prin „Pleacă din echipă”),
intr-un cadru de 375 px si, pentru pagina comenzii, de 320 px:

| Rolul | Pagina | Ce s-a vazut |
|---|---|---|
| Manager | Setari > Livrare | nota „Poți doar să vezi aceste setări”, sectiunea blocata, comutatoarele stinse |
| Manager | integrarea fGO, pagina eMAG | nota integrarii, campurile si „Testează conexiunea” stinse |
| Manager | editorul magazinului | nota cu „alege una din lista de sus”, lista de sectiuni blocata, fara „Publică” |
| Agent de vanzari | formularul unui produs | nota „Poți doar să vezi produsul”; niciun camp viu, niciun buton de salvare ori de stergere, editoarele de text needitabile, „Categorie nouă” oprita |
| Agent de vanzari | lista de produse | bara de jos dreapta (fara butonul rotund); in loc de creion, un ochi („Vezi produsul”) |
| Agent de vanzari | lista de comenzi, pagina unei comenzi (320 px) | fara export, fara stergere si fara rambursare; factura si AWB-ul la locul lor |
| Agent de vanzari | clienti, cu un client bifat | doar „Fă un segment”: fara „Descarcă”, fara „Șterge datele” |

Nicio pagina nu iese din ecran in lateral (latimea documentului nu depaseste niciodata cadrul). Dupa trecere, in baza:
9 randuri de membru, ca inainte; rolul de platforma al contului de admin la loc; in jurnalul magazinului a aparut
doar plecarea din echipa. Deschiderea editorului ca Manager NU a mai lasat urma (indreptarea din pasul 2, vazuta acum).

Portile de cod, la sfarsitul etapei: `tsc` 0 erori; suita 13.455, fara nicio cadere; lint (ca inainte), `build:ci`,
tipuri, `roluri-baza`, `permisiuni-functii` (860).

**Gasite la E9:**

- ⚠⚠ **Poarta `coloane-cerute-exista` nu stia de niciun tabel al lucrarii.** Lista ei e inchisa; rulata inaintea
  urcarii, ar fi spus „OK”. E poarta facuta tocmai pentru „cod urcat inaintea migratiei”, iar codul nou cere
  tabelele acestea la fiecare pagina a panoului. In plus raporta cinci lipsuri care nu existau: o constanta locala
  numita `coloane` (citirea rolurilor, E8) era luata drept lista de coloane a oricarui `.select(coloane)`, deci si a
  celui din poarta, pe `businesses`.
- ⚠ **O proba cu cifre fixe da alarma falsa dupa prima folosire adevarata.** `proba.roluri()` astepta „1 rand de
  jurnal” in Casa Lumen; dupa proba din browser a pasului 3 erau 5 si verificarea 3d iesea „RAU”, fara nicio paza
  cazuta. Acum numara fata de ce are magazinul si verifica separat ca nu se vede nimic din alte magazine.
- ⚠ **Baza demo nu e productia nici in afara lucrarii** (o functie fara comentarii, doua coloane lipsa). De aceea
  repetitia peste schema productiei arata altceva decat proba pe demo: ca migratia rolurilor isi gaseste randul si
  in functiile de ACOLO.
- ⚠ **Productia are un tabel pe care schema de referinta nu-l are** (rezerva eSAFE din 26.11). Urmatoarea urcare ar
  cadea la poarta de schema din CI pana se regenereaza fisierul; la lansare se regenereaza oricum.
- ⚠ Repetitia ruleaza pe Postgres 19, productia e pe 17.6. Toate comenzile au rulat si pe demo (17.6), in afara de
  randurile `drop ... if exists` din A1 si A2, care sunt sintaxa veche.
- ⚠ **Un creion care nu editeaza.** In listele de produse, oferte si pachete, legatura spre formular avea un creion si
  spunea „Editează” si pentru cine poate doar sa vada (formularul lui e blocat). Vazut pe telefon, ca agent de
  vanzari. Pentru cine n-are voie sa editeze, legatura e acum un ochi si spune „Vezi”.

**Ce NU s-a putut face aici:**

- platile prin Stripe de test (nicio cheie pe masina de lucru);
- viteza pe un catalog de 100.000 de produse cu regulile noi (vezi punctul 6);
- drumul de intoarcere pe o baza adevarata (pe demo, comenzile de scoatere cer confirmarea lui);
- trecerea lui prin fiecare rol, in browser.

**Ce ramane, CU EL:**

1. Pe demo: trecerea prin fiecare rol e FACUTA (01.12.2026, vezi „Proba cap-coada in browser”, mai jos). Raman ale lui:
   stergerea magazinului „Proba Magazin Nou” din Setari > Proprietate (cere parola lui), intrarea suportului intr-un
   cont de proba (cere vorba lui anume) si curatenia din E.2.
2. Cu chei Stripe de TEST: scenariile din jurnalul E3, plata celui de-al doilea magazin, plata facuta de un
   administrator membru.
3. Hotararile din tabelul D, mai ales: limita de membri pe plan (Basic 1, Premium 5, Ultra nelimitat: cifrele mele),
   regulile proprietarului nerescrise (membrii au reguli alaturate), cele 14 fapte lasate la vedere pentru roluri
   proprii, pagina unei integrari blocata toata, ce vine de la Stripe nu se scrie in jurnal, exportul de clienti.
4. Daca vrea stergerea din panou si pentru magazinele foarte mari: functia din baza cu limita de 120 de secunde
   (contine o comanda de stergere, deci se aplica doar cu confirmarea lui).
5. Ziua lansarii, dupa lista de sus.
6. In afara lucrarii, de hotarat tot cu el: cele 25 de trimiteri din `src/lib/email.ts` care nu citesc raspunsul
   serviciului de e-mail; intrarea in cont care nu tine minte pagina ceruta dintr-un e-mail.

### Proba cap-coada in browser (01.12.2026)

Ceruta de el dupa raportul E9: „poti intra la mine in Chrome si poti testa tu tot de la cap la coada”. Facuta in
Chrome-ul lui, intr-o fila a mea, pe serverul local legat de baza demo, cu singura sesiune care exista acolo (contul de
admin de pe demo). Nicio parola introdusa, niciun cont facut, nimic citit ori scris in productie.

**Cum s-a lucrat.**

- **E-mailurile.** Serverul local a pornit cu `RESEND_BASE_URL` indreptat spre un receptor de pe aceeasi masina, care
  scrie fiecare mesaj intr-un fisier. Nimic nu pleaca afara, iar legatura din e-mailul de invitatie se poate lua si
  deschide. 7 mesaje prinse (6 invitatii, o confirmare de comanda).
- **Paginile.** Lista paginilor panoului, cu cerinta fiecareia, se ia din `permisiuni-pe-functii.json`. Pagina din
  browser le cere pe toate cu sesiunea adevarata si compara ce s-a intamplat (deschisa, intoarsa, negasita) cu ce
  trebuia, dupa permisiunile rolului. In plus, o plimbare adevarata (cadru in pagina, cu scripturile fiecarei pagini
  pornite) prin toate paginile, ca proprietar si ca Administrator membru, cu jurnalul citit dupa ea.
- **Rolurile.** Contul de admin a fost facut membru in „Cris Jewels” (rand pus din baza, rolul schimbat din baza intre
  treceri, rolul de platforma pe `user`), ca la E7 si E9. La sfarsit a plecat din echipa din aplicatie.
- **Fila ramasa deschisa.** Cu ecranul unui rol incarcat, rolul se coboara din baza si se apasa butonul.

**Rezultate.**

| Ce | Ce s-a vazut |
|---|---|
| Proprietar, Casa Lumen, toate paginile | 89 din 89 deschise, nicio eroare, inainte si dupa indreptari |
| Echipa, ca proprietar | invitatie trimisa (e-mail prins: subiectul, cine a invitat, rolul, legatura), retrimisa (alt jeton, legatura veche moare), retrasa (legatura spune „retrasă”); rol schimbat si pus la loc; om suspendat si reactivat; rol propriu creat, schimbat (o fapta bifata bifeaza singura vederea modulului) si sters; rolul pe care il are un om: refuzat de server |
| Pagina invitatiei | cu alt cont: spune pe ce adresa a fost trimisa si in ce cont esti; nelogat: intrare in cont ori cont nou; jeton inventat ori prea scurt: „nu este valabilă” |
| Limita de pe plan (Basic, un loc) | „1 din 1”, butonul de invitare oprit, cu explicatie; din fila veche, a doua invitatie e refuzata de SERVER |
| Comutatorul | magazinele lui si cele in care lucreaza; magazinul in care e suspendat nu apare; meniul si clopotelul difera pe magazin |
| „Adaugă un magazin” | pasul 1 (nume, adresa libera, telefon) si pasul 2 (planurile) arata bine; plata nepornita, vezi mai jos |
| Admin | cardul echipei pe pagina magazinului; „Lucrează în echipa altor magazine” pe pagina omului |
| Cele 5 roluri si un rol propriu, 86 de pagini fiecare | paginile deschise sunt exact cele asteptate din cod: Administrator 85 (a 86-a, SMS, intoarce la Setari fiindca magazinul n-are SMS-ul pornit), Manager 84, Agent de vanzari 16, Responsabil produse 14, Operator comenzi 12, rolul propriu 11. Pagina de autorizare Hontrio se deschide oricui, cu explicatia „conectarea o face proprietarul sau un administrator” |
| Fapta permisa, pe rol | Operator: starea comenzii, cu e-mailul catre client prins local; Responsabil produse: pretul, cu randul „de la 189,00 lei la 190,00 lei” in jurnal; Manager: comutatorul unui cod de reducere; Administrator membru: rol propriu creat (lista de roluri de dat nu are „Administrator”); rolul propriu cu `produse.stoc`: stocul, din fereastra de stoc scazut (formularul produsului ii ramane blocat) |
| Fila ramasa deschisa, pe rol | starea comenzii, salvarea produsului, comutatorul codului, invitatia, stocul: toate refuzate de server, datele neschimbate (citite din baza dupa fiecare) |
| Suspendat | fapta din fila veche refuzata; la urmatoarea pagina panoul trece in alt magazin al lui; comanda magazinului e „negasita”; magazinul dispare din comutator |
| Invitatia, de la e-mail la panou | trimisa din interfata de un Administrator membru, e-mail prins, legatura DIN E-MAIL deschisa de contul invitat, acceptata: ajunge in panou cu meniul rolului (Agent de vanzari), iar Setarile ii arata doar „General” si „Securitate”. A doua folosire: „Faci deja parte din echipa” (logat), „a fost deja folosită” (nelogat). ⚠ Adresa invitatiei a fost schimbata din baza pe a contului meu, fiindca nu am un al doilea om |
| Membru intr-un magazin cu abonamentul expirat | pagina „Magazinul ... este inactiv ... trebuie reactivat de proprietar sau de un administrator”, cu butoane spre celelalte magazine |
| Telefon (375 si 320 px), ecranele echipei | nicio depasire in lateral; fereastra de confirmare incape (333 px) |
| Proba rolurilor pe baza, dupa toate | `select proba.roluri();`: 57 de verificari, niciuna rea |

**Gasite si indreptate** (`1464aebc`):

1. ⚠⚠ **Simpla deschidere a unei pagini scria o „fapta” in jurnal.** Pagina de teme lasa „Editează designul și
   temele”, paginile SMSO si Oblio lasau „Conectează integrări și le schimbă cheile”, fara numele integrarii. Pricina:
   poarta scrie orice trecere cu o permisiune de fapta, iar unele citiri cer tocmai o asemenea permisiune. Acum citirea
   isi inveleste cerinta in `citire(...)` (`src/lib/acces/cerinte.ts`). Insemnate 85 de functii si `secretDinConfig`;
   lista si regula sunt in `citirile-nu-lasa-urma.test.ts`. Dupa indreptare: aceleasi trei pagini deschise, nimic in
   jurnal; trecerea prin toate cele 89 de pagini, nimic in jurnal; o fapta adevarata (comutatorul unui cod) se scrie.
   ⚠ Probele de pana atunci nu o prinsesera: pazeau ca fapta se scrie si ca deschiderea PAGINII nu se scrie, nu si ca
   o citire chemata de pagina nu se scrie. S-a vazut doar citind jurnalul dupa o plimbare adevarata prin pagini.
2. Lista de oameni isi schimba ordinea dupa o apasare (omul caruia tocmai i s-a schimbat rolul sarea la coada). Ordinea
   se hotaraste acum in cod: dupa clipa intrarii, apoi dupa cont.
3. Titlul ferestrelor de confirmare intra sub butonul de inchidere cand purta un nume ori o adresa.
4. Fereastra de stergere a unui rol folosit oferea „Șterge rolul”, care ducea la un refuz. Vezi D.
5. Textul refuzului: unui om, „Dă-i alt rol”; mai multora, „Dă-le”.
6. Dupa un refuz al serverului lista ramanea cea veche („0 din 1 locuri” langa „nu mai sunt locuri”): se reimprospateaza.

Portile dupa indreptari: `tsc` 0 erori; suita 13.463 (13.461 trec, niciuna cazuta, 2 sarite); lint neschimbat;
`build:ci`; tipuri; `roluri-baza`; lista permisiunilor pe functii NESCHIMBATA (cerintele sunt aceleasi, doar urma lipseste).

**Gasite si lasate, de hotarat cu el:**

- un membru al unui magazin cu abonamentul expirat nu poate pleca din echipa lui (vezi D);
- refuzul primit dintr-o fila ramasa deschisa spune „Magazin negasit” ori „Comanda negasita” (raspunsul general al
  portii), nu „nu mai ai dreptul”. La echipa mesajul e limpede: „Nu ai voie să schimbi echipa acestui magazin.”;
- butonul de inchidere al tuturor ferestrelor are, pentru cititoarele de ecran, numele „Close” (componenta comuna, de
  dinaintea lucrarii);
- ⚠ pe masina de lucru, legatura din e-mailuri iese fara gazda (`/invitatie/...`): `.env.local` are
  `NEXT_PUBLIC_SITE_URL` gol (39 din cele 58 de chei sunt goale acolo), iar codul cade pe `https://edinio.com` doar
  cand variabila LIPSESTE, nu si cand e goala. In productie toate e-mailurile cu legaturi merg, deci variabila are
  valoare; de tinut minte daca se schimba vreodata.

**Ce NU s-a putut face:**

- **intrarea suportului in contul unui om** („Conectare ca utilizator”, din Admin): clicul a fost refuzat de paza
  sesiunii in care lucrez, chiar pe un cont de proba de pe demo. Nu l-am ocolit. Raman neprobate in browser: randul
  „Suportul Edinio a intrat în cont” in jurnalul fiecarui magazin al omului, faptele marcate ca ale suportului si
  acceptarea unei invitatii de catre ALT om decat cel care a trimis-o. Pasii, cand o cere el: din Proba Magazin Nou se
  invita `elena.dumitrescu@exemplu.test` ca Operator comenzi, se intra in contul ei din Admin, se deschide legatura din
  e-mail, se accepta, se pleaca din echipa, „Ieși din impersonare”. ⚠ Dupa iesire, pe localhost el ramane deconectat;
- **ce cere o parola**: contul nou facut din pagina invitatiei, stergerea magazinului, mutarea proprietatii, refuzul
  stergerii unui cont cu echipa;
- **platile**: apasarea unui plan din „Adaugă un magazin” ar fi trimis date la Stripe cu o cheie nevalida, deci n-am
  apasat-o. Scenariile de plata raman cu chei de test, puse de el in `.env.development.local`.

### Lansarea (01.12.2026)

**Ce a cerut el, cu vorbele lui:** „Da push la absolut tot, inclusiv la ce facusem noi inainte de a ne apuca dee
asta.”, apoi, la intrebarea cu variante despre lucrarea asta, „Lansează acum (Recomandat)” (i s-a spus in intrebare ca
platile prin Stripe adevarat n-au fost probate cu versiunea noua). Pentru simularea e-mailurilor, tot la o intrebare cu
variante: „Da, rulează simularea (Recomandat)”.

**Inainte de fereastra:** cele doua comituri mai vechi de pe `main` (bara de jos de pe telefon, pagina noua de Setari)
si schema de referinta cu tabelul de rezerva eSAFE din 26.11 au fost urcate separat (`f868e175..ffe46b32`), cu portile
lor. `main` a fost adus in ramura (`753033da`). Pe productie, codului ramurii ii lipseau exact cele 51 de coloane ale
lucrarii.

**Ordinea urmata, cu ce s-a masurat la fiecare pas** (toate scrierile in productie prin conectorul Supabase, confirmate
de el in fereastra conectorului):

1. **Tratarea evenimentelor Stripe, recitita fata de cea live.** Aceleasi patru evenimente, aceleasi campuri citite din
   Stripe. Randul platit se gaseste in ordinea: magazinul din metadate, abonamentul cunoscut, plata pentru un magazin
   nou, CLIENTUL Stripe (copiat de pe cont, deci abonamentele de azi isi gasesc randul), contul. Scrie pe magazin si
   oglindeste pe cont. Nimic care sa opreasca lansarea.
2. **Starea de pornire:** 181 de magazine, 152 de conturi cu magazin (unul singur cu mai multe: 30), 30 de conturi cu
   plan platit, niciun tabel al lucrarii, niciun magazin cu adresa `invitatie`, nicio interogare lunga.
3. **A1** (`abonament_pe_magazin` in istoricul Supabase). Fiecare migratie a primit in fata `set local lock_timeout =
   '8s'`, ca o blocare sa opreasca migratia, nu magazinele. Dupa: 13 coloane, RLS pornit, o regula (doar citire).
4. **A2** (`date_pe_magazin`). Inainte: codul live scrie din sesiunea omului, pe notificari, doar `is_read`
   (`markNotificationsRead`), deci strangerea nu-l atinge; tabelele au 270, 95 si 1.156 de randuri. Dupa: omul logat
   mai are UPDATE doar pe `is_read`.
5. **A3**, in doua bucati: `roluri_in_baza_1_tabele_si_functii` (tabele, functii, rolurile de sistem; nu atinge
   tabelele de dinainte) si `roluri_in_baza_2_reguli_pentru_membri` (cele 120 de reguli, declansatoarele, cele patru
   functii completate). Saltul de rand scris in fisier ca sir cu bara inversa a fost trimis ca `chr(10)`: aceeasi
   valoare, fara bara inversa pe drum. Dupa: cele patru amprente sunt cele din cod, 120 de reguli `membri_*`, niciun
   membru, drepturile functiilor de catalog pastrate.
6. **Planul de executie, inainte si dupa A3**, ca proprietar logat, pe cel mai mare tabel (`product_import_rows`, 7,2
   milioane de randuri): aceeasi cautare pe index dupa import; regula membrilor apare ca al doilea filtru (`hashed
   SubPlan`), socotit o data pe interogare; 21 ms inainte, 14 ms dupa; aceleasi 6.176 de randuri. Regulile de azi ale
   proprietarului erau deja filtre, nu conditii de index, deci felul cautarii nu s-a schimbat.
7. **A4** (`echipa_in_interfata`): trei functii, chemate doar de rolul de serviciu.
8. **Comparatia cu repetitia pe baza goala.** Inventarul productiei (4.303 obiecte) fata de ce au construit fisierele
   la repetitie: 60 de coloane, 18 functii (corp si drepturi), 9 declansatoare, 27 de indecsi, 33 de constrangeri, 126
   de reguli si drepturile pe 6 tabele sunt identice; la fel cele 4 functii schimbate si drepturile pe `notifications`.
   Singurele „lipsuri” sunt cele 35 de randuri `_not_null`, care exista doar in Postgres 18+ (motorul repetitiei).
9. **Copierea abonamentelor, INAINTE de urcare** (in plus fata de lista): 181 de magazine si o plata in asteptare;
   `privat.compara_abonamentele()` intoarce zero randuri; pe planuri, magazinele arata ca si conturile lor (123 fara
   abonament, 24 Basic, 2 Premium, 32 Ultra; 47 platite si neexpirate in ambele socoteli).
10. **Simularea e-mailurilor automate.** Cronul ruleaza din ora in ora, iar secretul de cron nu e pe masina lui, deci
    pasul „`?simulare=1` pe productie” nu se putea face. In loc: acelasi miez (`ruleazaEmailurileAutomate`, cu
    `doarSimuleaza`), rulat local cu codul nou pe datele productiei, printr-un client care refuza orice cerere ce nu e
    citire si cu un expeditor care arunca daca e chemat. 208 conturi, **0 e-mailuri**, si inainte, si dupa completare.
11. **`privat.pune_magazinul_pe_datele_contului()`, tot inainte de urcare:** 270 de notificari, 95 de facturi, 978 de
    urme de e-mail, 4 stari (exact cifrele previzualizarii). 12 urme de dinaintea magazinului si cele ale conturilor
    fara magazin au ramas ale contului.
12. **Coloanele cerute de cod:** 531 din 531 exista in productie.
13. **Depozitul:** migratiile mutate in `migrations/`, schema de referinta regenerata (181 de tabele, 256 de reguli,
    335 de functii), intr-un singur comit (`2f0bbabb`). Trei probe citeau schema de referinta ca pe „baza dinaintea
    lucrarii” si au cazut la prima rulare; aduse la zi fara sa fie slabite (vezi mai jos). Porti pe arborele final:
    `tsc` 0; 13.464 de probe, 13.462 trec, 0 cad, 2 sarite; lint neschimbat; `build:ci` 0; tipurile bazei fara
    fantome si fara migratii in asteptare; rolurile din baza la zi; lista permisiunilor pe functii la zi (860).
14. **Urcarea:** `main` avansat direct la ramura si urcat (`ffe46b32..2f0bbabb`), la 13:17 UTC. Chiar inainte: zero
    diferente de abonament, toate magazinele cu randul lor, 4 erori in jurnal in ultima ora (13 in ora dinainte).

**Abateri de la lista „Ziua lansarii”, si de ce:**

- **fara intrerupatorul `ABONAMENT_DE_PE_CONT`.** Lista cerea variabila pusa in Vercel inainte de urcare. Copierea si
  comparatia s-au facut inainte de urcare, deci tabelul era plin si egal cu conturile din prima clipa, iar citirea din
  tabel e chiar drumul probat cap-coada in browser pe demo (citirea „de pe cont” are doar probe de cod). Variabila
  ramane iesirea de urgenta: pusa in Vercel si urmata de o republicare, intoarce citirile la cont;
- **simularea e-mailurilor**, facuta local, nu prin ruta (vezi 10);
- **completarea datelor inaintea codului**, nu dupa: migratia spune ca se poate in ambele feluri, iar asa clopotelul
  si facturile aveau magazinul din prima clipa a codului nou.

**Probele aduse la zi** (schema de referinta cuprinde de azi si lucrarea):

- `permisiuni.test.ts`: regulile proprietarului se citesc fara cele ale lucrarii (`reguliDeDinainte`); proba noua
  „schema de referinta poarta regulile membrilor exact cum le scrie codul” (120 de reguli, doar pentru omul logat,
  aceeasi conditie la citire si la scriere, aceleasi permisiuni pe fiecare tabel). Cum schema de referinta e tinuta
  egala cu productia de jobul din CI, proba tine de acum loc de interogarea de amprente rulata de mana;
- `granturi-rpc.test.ts`: cele trei functii de membru (`privat.magazinele_*`) sunt `security definer` si deschise
  omului logat fiindca le cheama regulile de acces. Au lista lor cu motive (`DOAR_OMULUI_LOGAT`); pentru PUBLIC si
  pentru vizitatorul nelogat proba le cere inchise;
- `drumul-de-intoarcere.test.ts`, `verifica-tipuri-db.mjs`, `roluri-in-baza.mjs` si repetitia citesc migratiile din
  `migrations/`.

**Dupa publicare** (Vercel a incheiat publicarea la 13:20 UTC; semnalul de pe comit: „Deployment has completed”):

- **vitrinele, din afara, fara cont**, fotografiate inainte si dupa: trei magazine platite se deschid, doua cu planul
  expirat arata tot „momentan indisponibil”, doua nepublicate raspund la fel; aceleasi coduri si acelasi fel de pagina
  (marimile difera cu cativa octeti, cat identificatorul constructiei);
- **simularea e-mailurilor, a treia oara, pe versiunea publicata:** 208 conturi, 0 e-mailuri;
- **baza:** `privat.compara_abonamentele()` zero randuri; toate cele 181 de magazine au randul lor; 0 membri, 0
  invitatii, 0 randuri in jurnalul magazinelor; nicio eroare noua in jurnalul de erori de la urcare;
- **panoul din productie, cu sesiunea lui din Chrome, doar in citire** (contul de admin, un magazin, plan gratuit
  expirat din 08.06.2026; banda „Perioada de testare a expirat” e starea contului, la fel pe cont si pe magazin):
  toate cele 89 de pagini ale panoului raspund, 83 se deschid direct si 6 sunt redirectarile de proiect
  (`/alt-magazin` fara magazin ales, `/editor/design`, `/editor/sectiuni`, `/store`, `/sms` fara furnizor de SMS si
  `/magazin-nou`, care trimitea in panou cat timp `MAGAZINE_MULTIPLE` lipsea); niciun „Acces interzis”, nicio eroare.
  Setarile au sectiunile noi: Membri („lucrezi singur”, cu nota ca planul nu include o echipa), Roluri (cele cinci
  roluri Edinio), Jurnal (gol), Proprietate; Plan si Facturare arata starea contului. Cardul magazinului din capul
  meniului e fara lista (un singur magazin);
- **Admin:** toate cele 21 de pagini se deschid; pe prima pagina, cifrele pe planuri sunt cele de dinainte (25 Basic,
  2 Premium, 3 Ultra, 178 fara abonament: aceleasi 30 de conturi platitoare);
- **CI pe `2f0bbabb`:** toate cele patru joburi verzi: „schema se aplica pe o baza goala” (schema noua, cu lucrarea in
  ea, se ridica pe un Postgres 17 curat), „schema din Git = productie”, „tipurile DB nu raman in urma schemei” si
  „tipuri · teste · build”.

**Ce NU s-a facut in productie, dinadins** (ar fi fost scrieri in contul lui ori al altcuiva): nicio salvare din
panou (o setare, un produs, „Marchează ca citite”), nicio invitatie, nicio plata. Ce le acopera: aceleasi fapte facute
in browser pe demo cu acelasi cod si aceleasi migratii, plus, in productie, drepturile citite din baza (omul logat are
UPDATE doar pe `is_read` la notificari; proprietarul trece de paza coloanelor din setari).

**„Adaugă un magazin”, deschis tuturor in aceeasi zi.** I-am recomandat treapta din lista (intai doar contul lui, cu o
plata de proba, apoi `toti`). A hotarat altfel, cu vorbele lui: „Vreau sa pun din prima pentru toti pentru ca ma anunta
ei daca e sa fie cecva probleme”. A pus `MAGAZINE_MULTIPLE=toti` in Vercel (Production) si a republicat; publicarea s-a
incheiat la 13:46 UTC. Verificat dupa, cu sesiunea lui, doar in citire: `/dashboard/magazin-nou` se deschide la pasul 1
din 2 (datele magazinului, apoi planul), iar lista din capul meniului are „Adaugă un magazin”. N-am completat nimic.
Dupa republicare: vitrinele din afara la fel, zero diferente de abonament, nicio eroare legata de lansare. ⚠ Plata
celui de-al doilea magazin prin Stripe adevarat ramane NEPROBATA: primul comerciant care o face e proba ei.

**Prima rulare adevarata a cronului de e-mailuri pe versiunea noua: 14:00 UTC, dupa republicare.** Citita la 14:08 UTC
din baza si din jurnalul de cereri al Supabase (jurnalul de rulare din Vercel n-a putut fi citit: conectorul lui nu era
autentificat in sesiune):

- rularea a mers pana la capat, in jumatate de secunda (14:00:20), cu cele opt cereri ale miezului raspunse bine:
  urmele (doua pagini), conturile, magazinele, `abonamente_magazin` (tabelul nou, deci codul nou),
  `numar_produse_si_comenzi`, O singura scriere in `email_automations`, apoi comenzile din ultimele doua ore, care sunt
  ultima citire a rularii;
- **un singur e-mail revendicat:** `onboarding_stuck_24h`, al contului (cheia simpla, fara magazin), pentru un om
  inscris pe 30.11 la 13:51 UTC, oprit la alegerea planului, fara magazin. La simularea de la 13:20 avea 23,5 ore de
  la inscriere, deci simularea l-a socotit corect cu zero; la 14:00 trecuse de 24. E singura lui urma;
- nicio urma noua nu repeta una veche (acelasi om, aceeasi cheie fara coada de magazin, acelasi magazin ori niciunul);
- pentru masura, urmele din ultimele 14 zile: 7 pe 18.11, 1 pe 23.11, 2 pe 29.11, 2 pe 01.12 (cea de la 11:00 UTC pe
  codul vechi, cea de la 14:00 pe cel nou). Deci un e-mail intr-o rulare e in ritmul obisnuit, nu un val;
- jurnalul de erori: nimic de la 14:00, nimic despre e-mailuri de la urcare, niciun `abonament.plataFaraTinta`.

⚠ Ce NU se vede din baza: daca furnizorul de e-mail a si primit mesajul. Urma se scrie INAINTEA trimiterii, iar un
refuz ajunge doar in jurnalul de rulare din Vercel.

Tot la 14:08 UTC: `privat.compara_abonamentele()` zero randuri; 181 de magazine, toate cu randul lor (182 de randuri,
toate `sursa = 'copiat'`, unul in asteptare pe cont); niciun magazin nou de la publicare, deci nimeni n-a folosit inca
„Adaugă un magazin”; 0 membri, 0 invitatii, 0 randuri in jurnalul magazinelor.

**Ce ramane, la cuvantul lui:**

1. de urmarit primul magazin deschis cu „Adaugă un magazin”: randul lui din `abonamente_magazin` (`nascut_in_asteptare`,
   `sursa = 'stripe'`, `stripe_subscription_id`), factura cu magazinul pe ea, cardul lui in lista din capul meniului;
   in jurnalul de erori sa nu apara `abonament.plataFaraTinta`. O plata fara magazin nu se pierde: randul platit
   asteapta pe cont, iar pagina cere doar datele magazinului;
2. prima invitatie adevarata intr-o echipa (pasul 16). Echipa e deschisa de la lansare magazinelor cu plan (Basic 1
   om, Premium 5, Ultra fara limita), deci un comerciant poate invita pe cineva chiar de azi;
3. de urmarit, fara sa fie de facut ceva: prima plata ori reinnoire Stripe de dupa lansare (randul magazinului trece pe
   `sursa = 'stripe'` si primeste `stripe_subscription_id`, contul are aceeasi data; in jurnalul de erori nu apare
   `abonament.plataFaraTinta`). Cea mai apropiata expirare de abonament: 02.12.2026, 17:37 UTC. 32 din cele 47 de
   randuri platite n-au client Stripe (planuri puse din Admin);
4. iesirile de urgenta, in ordinea in care dor mai putin: `ABONAMENT_DE_PE_CONT=1` in Vercel si o republicare
   (citirile de plan se intorc la cont); intoarcerea publicarii din Vercel la cea de dinainte (schema noua ramane, codul
   vechi merge cu ea; ⚠ daca intre timp cronul nou a trimis e-mailuri, INTAI se ruleaza instructiunea din lista E4
   care aduce urmele cu `#` la cheia veche, altfel codul vechi le-ar trimite inca o data); frana regulilor membrilor
   (`privat.pune_regula_membri` cu `false`); abia la urma `intoarcere/scoaterea-migratiilor.sql`;
5. ramase de la proba din browser: intrarea suportului intr-un cont (neprobata), ce cere parola, scenariile Stripe cu
   chei de test, hotararile din tabelul D (limitele de membri pe plan, citirile fara urma in jurnal, membrul unui
   magazin inactiv care nu poate pleca din echipa), strangerea (pasul 17) si inchiderea bazei demo (pasul 18).

### Dupa lansare: prima mutare de proprietate si indreptarile ei (01.12.2026)

**De unde a pornit.** In ziua lansarii, un comerciant cu trei magazine pe trei conturi (aceeasi firma, acelasi CUI,
acelasi nume de proprietar) a intrebat daca le poate aduna intr-un singur cont. Se poate, prin „Mută proprietatea”:
magazinul isi invita in echipa contul principal, acela accepta, apoi proprietarul muta din Setari > Proprietate.
Citind codul ca sa-i scriu pasii, au iesit doua lucruri neduse pana la capat; al treilea a iesit facand mutarea, iar
al patrulea verificand daca fostele conturi se pot inchide. Proprietarul platformei a cerut intai mutarea facuta de
mine („Muta tu tot.”, cu magazinul care ramane principal si cele doua de adus pe contul lui), apoi: „Pai rezolva tot
ce mai e de rezolvat, te rog. Vreau sa fie totul ca la carte”.

**Mutarea, din baza (15:08 si 15:09 UTC), prin conector, cu confirmarile lui.** A fost prima mutare de proprietate din
productie; apasarea finala din ecran nu fusese probata nici pe demo (cere parola contului). Inainte: cele trei
magazine citite din productie (firma, proprietar, abonament, client de plata, echipa, randurile scrise pe numele
proprietarului). Apoi cate un bloc `do` pe magazin, „totul sau nimic”, incepand cu cel mai linistit:

1. garzi: magazinul si proprietarul lui sunt cei cititi, tinta e tot proprietarul magazinului principal, echipa e
   goala, rolul de Administrator e cel citit; orice abatere opreste blocul fara nicio scriere;
2. contul tinta primeste un rand de membru Administrator (functia muta numai catre un membru activ);
3. `public.muta_proprietatea_magazinului(...)` = `mutata`;
4. urmele de e-mail ramase pe contul vechi (vezi gaura 3) trec pe contul tinta cu cheia pe magazin;
5. clientul de plata se scoate de pe coloana contului vechi (vezi gaura 2);
6. verificari in acelasi bloc: proprietarul nou, un singur rand in echipa (fostul proprietar, Administrator activ),
   niciun rand al magazinului ramas pe contul vechi.

Dupa: contul principal are trei magazine, fiecare cu abonamentul, clientul de plata si data lui, neatinse; 12 facturi
de abonament, 53 de notificari si urmele de e-mail au trecut pe el; fostele conturi sunt Administrator in magazinul
lor, fara magazine proprii, cu planul contului „fara abonament”; vitrinele raspund ca inainte; nicio eroare in jurnal.
La 15:09:56 proprietarul platformei a intrat din Admin in contul principal: trei randuri „Suportul Edinio a intrat în
cont” in jurnalul magazinelor, cate unul pe magazin. E prima dovada din productie ca intrarea suportului lasa urma.

**Ce a scos la iveala (patru gauri pe drumul unei mutari de proprietate):**

1. **Webhookul de plati ii scria contului din metadatele abonamentului.** Abonamentul Stripe poarta contul care a
   deschis plata, adica fostul proprietar (ori, cand plateste un administrator din echipa, un membru). Planul se
   prelungea corect (magazinul se gaseste dupa clientul Stripe), dar factura fiscala, e-mailul si notificarea de plata
   esuata si e-mailul de plata recuperata mergeau la contul acela. Factura noua nici nu aparea la proprietar: lista
   din Setari se citeste cu drepturile omului, dupa `user_id`. Jurnalul E3 il avea la „de rezolvat in etapele
   urmatoare” („metadatele din Stripe pastreaza contul vechi”); la E8 s-a facut numai pentru abonamentul anulat.
2. **Stergerea contului vechi anula abonamentul magazinului mutat.** `aduce_planul_contului_la_zi` lasa pe coloana
   contului ramas fara magazine clientul de plata al magazinului dat, iar stergerea contului opreste abonamentele
   tuturor clientilor contului. Mesajul de la stergerea contului chiar indeamna: „mută proprietatea ..., apoi” sterge.
3. **Urma e-mailului care se ciocneste ramanea in urma.** Functia muta urmele de e-mail numai daca noul proprietar
   n-avea aceeasi cheie. Randurile de dinainte de E4 au cheia simpla, deci `milestone_10` al magazinului mutat se
   ciocnea cu `milestone_10` al magazinului pe care tinta il avea deja. Cronul de la ora urmatoare nu l-ar mai fi
   gasit si i-ar fi trimis contului principal „primele 10 comenzi” pentru un magazin cu 387. (Proba de pe baza a
   echipei chiar cerea ca randul ciocnit sa ramana pe loc: pazea purtarea gresita.) Invers, urmele e-mailurilor despre
   OM (inscriere, inactivitate) plecau cu magazinul, luandu-i noului proprietar un e-mail pe care nu-l primise.
4. **Stergerea contului vechi stergea din magazin randurile scrise de el.** `media_library`, `product_imports` si
   `stock_feed_sources` tineau randul magazinului si pe numele celui care l-a scris, cu `user_id` obligatoriu si
   `on delete cascade` spre `auth.users`. Mutarea proprietatii nu le atinge, deci 297 de fisiere din biblioteca media
   si 8 importuri ale celor doua magazine mutate stateau pe conturile vechi: la stergerea contului, baza le-ar fi
   luat din magazin (fisierele din stocare raman, dar biblioteca, cu textele ei alternative, nu). La fel, de la
   lansarea echipelor, pentru orice membru care incarca fisiere, importa produse ori configureaza o sursa de stoc.
   Gasit numarand in productie ce mai atarna de fostele conturi, inainte de a-i scrie comerciantului ca le poate
   inchide.

Tot atunci: **iesirea de urgenta `ABONAMENT_DE_PE_CONT=1` nu mai era sigura.** Coloanele de pe cont il oglindesc pe
cel mai vechi magazin al contului; dupa mutare, contul principal poarta planul Basic al celui mai vechi dintre cele
trei. Cu variabila pusa, toate trei ar fi fost citite ca Basic (unul e Ultra, cu aproape 4.000 de produse), iar
produsele s-ar fi numarat peste toate trei fata de limita Basic.

Si doua locuri, gasite pe acelasi fir, in care un rand al magazinului se scria pe numele cui nu trebuia:

- **plata unui domeniu** o poate deschide un membru cu voie la abonament, iar comanda, domeniul si factura se scriau
  pe numele lui. `domain_orders` si `domains` se citesc cu drepturile omului, dupa `user_id`, si se muta odata cu
  proprietatea: proprietarul nu si-ar fi vazut domeniul in „Domeniile tale”, iar contul membrului, sters, l-ar fi
  luat cu el. In productie nu exista inca niciun asemenea rand;
- **vestea „Un feed de stoc a fost oprit”** mergea la cel care a configurat sursa, nu la cel care raspunde de magazin.

**Ce s-a schimbat.**

- `src/lib/abonament/evenimente-stripe.ts`, `omulEvenimentului`: omul unui eveniment de plata e proprietarul de ACUM
  al magazinelor lui, cand au toate acelasi proprietar; altfel (niciun magazin, proprietari diferiti, citire cazuta)
  contul din eveniment. Ruta webhookului il foloseste la plata reusita (factura, recuperarea), la plata esuata
  (e-mailul, notificarea) si la plata unui domeniu (comanda si factura). Anularea abonamentului anunta deja
  proprietarii de acum.
- `src/lib/abonament/client-stripe.ts`, `clientiiStripeAiContului`: clientul de pe coloana contului se ia in seama
  numai daca nu apare pe randul unui magazin strain ori al platii in asteptare a altui cont. `deleteAccount`: daca
  lista clientilor nu se poate citi, stergerea se OPRESTE (pana acum doar scria in jurnalul serverului).
- `src/lib/abonament/magazin.ts`, starea „de pe cont”: planul contului acopera magazinul lui cel mai vechi si
  magazinele fara rand propriu; un magazin platit separat isi citeste randul (`acoperireaConturilor`, o singura
  citire pentru oricate conturi). Daca randurile nu se pot citi, planul contului le acopera pe toate, ca inainte de
  E3. Starea obisnuita (fara variabila) e neatinsa.
- `src/lib/import/stock-feed/sources.ts`, `destinatarulVestii`: notificarea de feed oprit se scrie proprietarului de
  acum al magazinului; daca magazinul nu se poate citi, autorului sursei; fara niciunul, nu se scrie si se spune in
  jurnalul de erori de ce. Tipurile (`database.types.ts`, `StockFeedSource`, randul de import) spun ca autorul poate
  lipsi.
- Migratia A5, `migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql`: inlocuieste corpul a doua functii ale
  lui A4, cu aceleasi nume, argumente si drepturi. `aduce_planul_contului_la_zi` scoate de pe contul ramas fara nimic
  clientul de plata care apare pe randul altcuiva. `muta_proprietatea_magazinului`: urmele e-mailurilor despre om
  (cheile `onboarding_*` si `inactive_*`) raman ale omului si se desprind de magazin; cele despre magazin trec, iar
  una ciocnita trece cu cheia pe magazin (`cheie#magazin`).
- Migratia A6, `migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql`: in cele trei tabele de la gaura
  4, coloana autorului devine optionala, iar legatura ei spre om devine `on delete set null`. Randul e al magazinului
  si pleaca numai odata cu el; cand omul care l-a scris dispare, ramane fara autor. Nu adauga nimic, nu muta si nu
  sterge niciun rand; codul scrie autorul in continuare.

**Probe.**

- `omul-evenimentului.test.ts` (8): regula, scenariul „magazin mutat, abonament vechi” la plata reusita si la plata
  esuata, ruta citita (in cele doua ramuri nimic despre om nu se mai ia dupa contul din metadate) si plata unui
  domeniu (comanda si factura pe numele proprietarului; cu magazinul necitit, pe platitor);
- `magazin.test.ts` (+6): un cont cu trei magazine platite separat, de pe cont (fiecare cu planul lui, produsele
  numarate pe magazin, lista de admin); magazinul fara rand propriu; tabelul abonamentelor cazut; clientii Stripe ai
  contului dupa o mutare; „nu stiu al cui e clientul” se declara;
- `stergere-cont.test.ts` (+1): `deleteAccount` se opreste inaintea oricarei anulari cand lista e incompleta;
- `urma-la-mutarea-proprietatii.test.ts` (7): cum citeste codul un rand trecut cu cheia pe magazin; care e-mailuri
  sunt despre om (din constructorii lor si din trimiterile cronului) fata de prefixele din functia bazei; forma
  functiilor din migratie; nicio bara inversa in fisier (trece prin conector);
- `randurile-magazinului-raman.test.ts` (5): citeste SCHEMA DE REFERINTA si cere ca niciun tabel al magazinului sa
  nu-si piarda randurile la stergerea unui om, in afara celor noua numite, fiecare cu motivul lui (ale omului, ori
  scrise pe numele proprietarului si mutate odata cu proprietatea); forma migratiei A6; tipurile. Pana la aplicarea
  in productie si regenerarea schemei de referinta, primele doua probe au cazut, aratand exact cele trei tabele;
- `vestea-opririi.test.ts` (4): destinatarul vestii in toate cazurile si locul in care e folosit;
- `drumul-de-intoarcere.test.ts` (+2): A5 nu adauga nimic si inlocuieste doar functii pe care fisierul de intoarcere
  le scoate deja, cu acelasi antet; sectiunea A6 desface exact ce schimba migratia, fara sa stearga nimic;
- un banc de mutanti, rulat de mana: 24 de reguli stricate pe rand in cod, in migratii, in schema de referinta, in
  fisierul de intoarcere si in tipuri; toate au fost prinse de proba lor. La prima rulare doi au scapat: o proba care
  nu deosebea „primul proprietar gasit” de „contul din eveniment” (indreptata) si o ramura de prisos in cod (scoasa);
- pe baza demo, cu functiile si legaturile noi: `scripts/tests/proba-echipa.sql`, blocul 1 (toate drumurile
  acceptarii si ale mutarii, plus datul inapoi: 4l, 4m), blocul 2 (randurile care merg cu magazinul; la urmele de
  e-mail asteptarile sunt cele noi), blocul 3, nou (clientul de plata de pe contul fostului proprietar: scos cand e
  pe randul magazinului dat, pastrat cand nu apare pe niciun rand) si blocul 4, nou (un membru si un fost proprietar
  isi sterg conturile: fisierele, importurile cu randurile lor si sursele de stoc raman in magazine, fara autor).
  Toate randurile, cum se asteptau;
- pe o baza goala ridicata din schema de referinta: `intoarcere/repetitie-indreptari.mjs` (A5: fisierul intreg, de
  doua ori; inventarul difera prin exact cele doua functii; corpurile din baza au amprenta textului din fisier;
  migratia A4 rulata din nou le aduce la schema de dinainte, iar indreptarile se pun la loc) si
  `intoarcere/repetitie-randurile-magazinului.mjs` (A6: proba de control, in care inaintea migratiei randurile
  DISPAR odata cu autorul; inventarul difera prin exact trei legaturi si trei coloane; dupa migratie randurile raman;
  sectiunea A6 a fisierului de intoarcere readuce inventarul identic si le da randurilor fara autor proprietarul
  magazinului; migratia se pune la loc). ⚠ PGlite ruleaza un PostgreSQL mai nou decat productia (17.6): de aceea
  blocul 4 de pe demo, care e pe 17.6, conteaza ca a doua dovada, nu ca o repetare.

**In productie (01.12.2026, cu confirmarile proprietarului in fereastra conectorului).**

- 15:55 UTC, A5: corpurile celor doua functii au amprenta textului din fisier, drepturile sunt cele dinainte (le
  cheama doar rolul de serviciu), nu a aparut nicio a doua functie cu acelasi nume;
- 15:56 UTC, doua corecturi de date la mutarile facute de mana, intr-un bloc cu garzi: cele trei urme de e-mail
  despre om (inactivitate) s-au intors la fostele conturi, cu cheia simpla si fara magazin (mutarea de mana le
  trecuse si pe ele); cele doua randuri „A mutat proprietatea magazinului” din jurnalul magazinelor au primit
  lamurirea „făcută de suportul Edinio, la cererea proprietarului” (functia le scrie pe numele fostului proprietar);
- 16:00 UTC, prima rulare a cronului de e-mailuri de dupa mutare: nicio urma noua (1.158 inainte si dupa), nimic
  trimis vreunuia dintre cele trei conturi;
- 17:10 UTC, A6 (intai pe demo, cu blocul 4 al probei): cele trei legaturi sunt `on delete set null` si validate,
  coloanele optionale; numarul randurilor e cel dinainte (30.510 fisiere, 3.518 importuri, 2 surse de stoc), niciun
  rand fara autor; magazinele mutate isi au cele 297 de fisiere si 8 importuri;
- schema de referinta regenerata dupa fiecare (functiile lui A5, apoi cele trei coloane si trei legaturi ale lui A6),
  egala cu productia. Prima regenerare a primit o data un raspuns gol si n-a scris nimic; reluata, a mers.

**Ce a ramas cum era, dinadins, si limitele stiute.**

- `privat.compara_abonamentele()` compara FIECARE magazin cu planul contului lui. Din ziua asta intoarce randuri si
  pentru starea corecta (magazinele platite separat de planul contului): asa e scrisa (comentariul ei din A1 o spune,
  de aceea are coloana `sursa`) si asa trebuie sa ramana pentru intrebarea „ce se pierde daca scot A1”. Nu mai e un
  semn de sanatate. Oglinda de pe cont se verifica asa (trebuie sa iasa gol):
  `select c.* from privat.compara_abonamentele() c where c.magazin = (select b.id from public.businesses b where
  b.user_id = c.cont order by b.created_at, b.id limit 1);`
- In Admin, trei conturi platitoare au devenit unul si doua fara abonament (un plan pe cont: cel mai bun dintre
  magazinele lui). Venitul se socoteste din facturi si nu se schimba.
- Fisierele incarcate stau in stocare sub dosarul celui care le-a incarcat, iar stergerea din stocare e ingaduita
  numai in dosarul propriu ori in cel al magazinului (paza impotriva unui rand care arata spre fisierul altui
  magazin). Dupa o mutare, noul proprietar poate scoate din biblioteca un fisier incarcat de cel vechi, dar fisierul
  ramane in stocare. E risipa de spatiu, nu pierdere; paza nu a fost atinsa.
- „Domeniile tale” si comenzile de domenii se citesc numai de proprietar (regula bazei e pe `user_id`). Un membru cu
  voie la abonament poate plati un domeniu, dar lista o vede proprietarul. O regula de citire pentru membri ar fi o
  schimbare la A3; n-am facut-o.
- Randurile celor doua magazine mutate au ramas pe numele fostelor conturi (cine le-a incarcat): nu s-au mutat.
  Cand conturile acelea se sterg, randurile raman in magazin, fara autor.

**Hotarari luate singur** (trecute si in tabelul D): mutarea facuta din baza, nu din ecran, cu fostele conturi lasate
Administrator; omul unui eveniment de plata, inclusiv la plata unui domeniu; oprirea stergerii contului la „nu stiu”;
ce acopera planul contului in starea de urgenta; urmele e-mailurilor despre om raman ale omului; randurile scrise de
un om raman ale magazinului; vestea de feed oprit merge la proprietar.

**De urmarit.** Reinnoirile magazinelor mutate (14.12 si 24.12.2026): planul se prelungeste pe randul magazinului,
factura apare la proprietarul de acum, oglinda de pe contul lui poarta data celui mai vechi magazin. Primul cont
sters dintre cele vechi: randurile magazinului raman, fara autor (interogarea de numarare e in proba, blocul 4).

### Dupa lansare: verificarea completa a drumurilor de bani (01.12.2026, seara)

**De unde a pornit.** Dupa indreptarile de mai sus, proprietarul platformei a cerut: „mai fa o verificare completa la
toata functia asta cu multistore ca sa ne asiguram ca nu mai avem probleme pe viitor, trebuie sa fim foarte precauti
de acum sa nu se incurce platile, abonamentele, facturile”. Facuta de o singura mana, fara agenti, pe trei planuri:
codul citit cap-coada pe fiecare drum al banilor, datele din productie (doar citite) si probele.

**Ce s-a citit.** Regulile abonamentului (`src/lib/abonament/*`), ruta de plata, webhookul intreg, portalul de plati
si reincercarea platii, crearea magazinului dupa plata (`createBusiness`, `magazin-nou.ts`, verdictul platii),
stergerea magazinului, stergerea contului, mutarea proprietatii, cronul de reconciliere cu Stripe, rutele de Admin
(planul unui om, planuri in masa, stergerea unui cont, facturile), lista de facturi si descarcarea lor, declansatorul
din baza prin care magazinul nou isi ia plata, si cele 26 de locuri care cer planul unui magazin (toate il cer pentru
magazinul in care se lucreaza).

**Ce spun datele din productie (18:00 UTC, numai citite).** 181 de magazine, fiecare cu un singur rand de abonament;
un rand in asteptare (pus de mana, fara data); niciun client Stripe pe doua randuri, niciun abonament Stripe pe doua
randuri; 47 de planuri platite active (24 cu client Stripe, restul puse de mana); 5 magazine in gratie trecuta, toate
cu planul expirat de mult; 4 in reincercarile Stripe dupa o plata esuata; niciun magazin suspendat cu planul la zi.
95 de facturi: toate cu magazin, toate pe numele proprietarului magazinului, niciuna dublata, niciuna cu eroare de
facturare. Oglinda de pe cont, fara diferente. ⚠ De la lansare n-a sosit NICIUN eveniment Stripe (toate randurile au
inca `sursa = 'copiat'` si niciunul nu e legat de un abonament): prima reinnoire (02.12.2026, 17:37 UTC, un cont cu un
singur magazin) e prima proba adevarata a webhookului nou. Doua conturi au mai multe magazine: unul cu 30 (planuri
puse de mana, fara Stripe) si cel adunat azi (trei magazine, trei clienti Stripe).

**Ce s-a gasit si s-a indreptat (opt defecte; primele sapte dovedite intai cu o proba care cadea).**

1. **Factura celui de-al doilea magazin iesea pe firma primului.** La „Adaugă un magazin” omul plateste inainte ca
   magazinul sa existe si da la plata CUI-ul firmei lui. Webhookul, neavand magazin, lua firma celui mai nou magazin
   al contului. Cat un cont avea un singur magazin nu se putea intampla (fara magazin = inscrierea). Acum firma se
   alege cu `sursaFirmeiFacturii`: magazinul platit; la plata unui magazin nou, firma data la plata; abia apoi contul.
2. **Un magazin nou se putea crea cu o plata facuta pentru altceva.** `createBusiness` intreaba Stripe daca sesiunea
   trimisa de browser e platita si a omului, iar daca randul platii nu exista in tabel, il scria din sesiune, cu data
   „de azi intr-o luna”. Trecea si sesiunea cu care omul si-a platit magazinul existent (niciunul din cele 181 de
   randuri nu e inca legat de abonamentul lui), si una veche, si cea a unui magazin sters intre timp (la fiecare
   trimitere, inca o luna). Abonamentul ramanea legat de magazinul nou, deci reinnoirile celui adevarat s-ar fi scris
   pe cel fals. Acum verdictul platii poarta trei lucruri citite de la Stripe (`pentruMagazinNou`, `abonamentViu`,
   `platitPanaLa`; sesiunea se cere cu abonamentul desfacut), iar randul se scrie din sesiune numai pentru o plata
   facuta pentru un magazin nou, cu abonamentul in viata si la zi, cu data pana la care a platit Stripe.
3. **Stergerea contului lasa in viata abonamentele cu plata restanta.** `deleteAccount` anula numai abonamentele cu
   starea „active” si inghitea esecul fiecarei anulari. Un abonament in reincercari (erau patru in productie) ori unul
   a carui anulare cadea ramanea viu: omul era taxat pentru un cont sters, fara cont din care sa opreasca plata.
4. **Stergerea unui cont din Admin nu anula nimic** si nu se uita la echipele magazinelor: abonamentele Stripe
   ramaneau vii, iar fiecare plata ajungea la un webhook care nu mai avea pe cine s-o scrie.
   Pentru 3 si 4, o singura regula (`lib/abonament/plati-stripe.ts`), aceeasi ca la stergerea unui magazin: se
   anuleaza tot ce nu e incheiat, iar un esec opreste stergerea. Din Admin se trece si prin poarta echipelor.
5. **„Reincearca SmartBill” din Admin** lua firma de la cel mai nou magazin al contului, nu de la magazinul facturii.
6. **Un eveniment fara rand atingea magazinele platite de alt client.** Ultimul pas al regulii „al cui e evenimentul”
   (abonamente vechi, fara urma in tabel) lua toate magazinele nelegate ale contului. Randurile copiate la lansare
   raman nelegate pana la prima lor plata, deci la un cont cu mai multe magazine platite separat (cel adunat azi)
   stergerea unui magazin ar fi pus celelalte in gratie, iar o plata ratacita le-ar fi scris planul ei. Acum un rand
   care poarta alt client Stripe nu se atinge.
7. **O plata pe abonamentul vechi al unui magazin nastea un rand platit „in asteptarea unui magazin”.** Orice
   abonament deschis la inscriere poarta pe veci semnul „magazin nou”; dupa schimbarea planului nu mai e legat de
   nimic. Daca anularea lui cadea, plata urmatoare (omul plateste de doua ori) isi facea un rand nou, cu care se
   putea deschide inca un magazin, fara nicio alarma. Acum `laFacturaPlatita` il recunoaste dupa clientul Stripe si
   varsta: abonamentul de pe rand e viu, plata se sare si magazinul se intoarce in `sarite`; a murit, cel vechi
   preia randul. Ruta striga doua semne de taxare dubla, pana acum mute: `abonament.plataPeAbonamentInlocuit` si
   `abonament.anulareaVechiuluiEsuata`.
8. **In starea „de pe cont”, plata pentru inca un magazin refolosea clientul Stripe al primului** (gasit citind, fara
   proba dinainte). Clientul impartit ar fi facut ca stergerea primului magazin sa nu-i mai anuleze abonamentul.

**Probe.** Scenariile de bani (`scenarii-bani.test.ts`, de la 24 la 35): plata pentru un magazin existent, sesiunea
unui abonament mort, data din Stripe, sesiunea fara semn, cele trei margini ale platii pe abonamentul vechi, contul
cu trei magazine platite separat (anulare, plata, plata esuata), alarmele rutei. `plati-stripe.test.ts` (6, nou):
regula anularii si cele trei locuri care o folosesc. `firma-abonament.test.ts` (+3), `verdict-plata.test.ts` (+2),
`magazin.test.ts` (+1). Un al doilea banc de mutanti, rulat de mana: 27 de reguli stricate pe rand, toate prinse.

**Ce a ramas cum era, spus proprietarului.**

- Planul unui magazin vine din metadatele abonamentului Stripe, nu din pretul lui: daca portalul de plati ar lasa
  omul sa-si schimbe singur planul, pretul s-ar schimba si planul nu. De verificat in setarile portalului Stripe.
- Cu doua plati care asteapta un magazin, magazinul nou o ia pe cea care expira cel mai tarziu, iar declansatorul din
  baza ii trece toate facturile fara magazin ale contului. Rar; nu pierde bani.
- O a doua plata pentru un magazin nou, facuta inainte de a-l crea pe primul, o inlocuieste pe prima (acelasi client,
  abonamentul dintai e anulat). Pagina arata pasul de creare cat exista o plata care asteapta.
- In Admin, planul de pe pagina unui om se scrie pe toate magazinele lui (pagina o spune); cel de pe pagina unui
  magazin, numai pe acela.
- Un plan pus de mana, cu data, nu inchide vitrina cand data trece (nu are client Stripe de intrebat); panoul se
  inchide dupa 45 de zile.
- E-mailul „abonament activat” merge la cel care a platit, nu la proprietar.
- Scenariile cu chei de test Stripe (hotarate inca din E3) nu s-au rulat: Stripe e fals in probe.
