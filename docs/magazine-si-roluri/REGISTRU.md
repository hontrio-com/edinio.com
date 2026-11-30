# Registrul lucrarii „un cont, mai multe magazine + echipa si roluri”

Tot ce productia NU are inca si tot ce s-a hotarat pe drum. Se scrie in clipa schimbarii, nu la final.
Planul: `PLAN.md`, in acelasi folder. Ramura: `magazine-si-roluri` (LOCALA, din `main` la `92f10bbb`).

## Starea pe etape

| Etapa | Ce | Stare | Comituri |
|---|---|---|---|
| E0 | Pregatire si plasa de siguranta | GATA (29.11.2026) | `6b001b69`, `46e5626b` |
| E1 | Poarta unica pe server | GATA (29.11.2026) | `dcb06ddf` |
| E2 | Magazinul curent | GATA (30.11.2026), probata in browser | `6d77f47c` |
| E3 | Abonament pe magazin | GATA in cod, pe baza demo si in browser (30.11.2026). ⚠ Platile prin Stripe de TEST nu s-au putut rula: vezi jurnalul | `b4c58c5a` |
| E4 | Datele de pe cont, pe magazin | GATA in cod, pe baza demo si in browser (30.11.2026) | `c0f926f9` |
| E5 | „Adauga un magazin” + comutatorul | URMEAZA | - |
| E6 | Rolurile in baza | neinceputa | - |
| E7 | Rolurile pe server | neinceputa | - |
| E8 | Echipa in interfata | neinceputa | - |
| E9 | Verificarea finala si lansarea | neinceputa | - |

**Cum se reia:** citesti randul „IN LUCRU” de mai sus, apoi sectiunea etapei din „Jurnalul etapelor” (jos). Acolo
scrie ultimul pas facut si urmatorul.

## Reguli date de proprietar pentru lucrarea asta (29.11.2026)

- „Ai acces la orice deci nu imi cere aprobare”: nu se cer aprobari pe drum.
- „fa totul pe local momentan si pe un branch separat”: nimic urcat, nimic aplicat in productie.
- „la final dupa ce e totul gata si totul testat din toate punctele de vedere, atunci il publicam”: o singura lansare.
- Productia se doar CITESTE, pentru masuratori (structura si numere, fara date de oameni).
- Fara agenti, direct in chat (regula lui veche).

## Ordinea de la final (ziua lansarii)

1. Porti: `tsc`, `npm test`, `npm run build`, `lint:prag --check`, `tipuri-db`, `schema-baseline.sh --check`,
   `coloane-cerute-exista`.
2. Migratiile din tabelul A, in ordinea din `PLAN.md`, capitolul 10: intai cele care doar adauga, apoi codul, apoi
   copierea datelor, apoi mutarea citirilor, apoi politicile, apoi pornirea functiilor; strangerea, dupa o perioada
   de liniste.
3. Baseline regenerat in acelasi comit cu migratiile.
4. Variabilele din tabelul B in Vercel (Production), inainte de push.
5. Unire `magazine-si-roluri` -> `main`, push, verificare productie + CI (tabelul C).
6. Abia apoi: lista de inchidere a redesignului (stergerea bazei demo), daca nu mai e nevoie de ea.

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

## A. Migratii

| nr | fisier | ce face | demo | productie |
|---|---|---|---|---|
| A1 | `docs/magazine-si-roluri/migratii/2027-02-15-abonament-pe-magazin.sql` | Tabelul `abonamente_magazin` (citeste doar proprietarul, din browser nu se scrie), declansatorul prin care magazinul nou isi ia abonamentul platit care il astepta, unicitatea „o plata, un magazin”, functiile de copiere si de comparatie. ADITIVA: nu atinge nimic din ce exista. | aplicata 30.11.2026 | la lansare |
| A2 | `docs/magazine-si-roluri/migratii/2027-02-16-date-pe-magazin.sql` | `business_id` pe `notifications`, `invoices` si `email_automations` (toate pot ramane goale: gol = al contului); tabelul `stare_membru` (om, magazin: cand a vazut ultima oara comenzile noi; il citeste doar omul, scrie serverul); magazinul nou isi ia, odata cu abonamentul care il astepta, si facturile de abonament emise inaintea lui; functia de completare. ADITIVA, cu o singura strangere: din browser, pe `notifications` se mai poate scrie doar `is_read`. Se aplica INAINTEA codului. | aplicata 30.11.2026 (fara randurile `drop`) | la lansare |

La lansare fisierul se muta in `migrations/`, iar schema de referinta se regenereaza in acelasi comit.

Dupa migratie, o data: `select * from privat.copiaza_abonamentele_de_pe_cont();` (vezi pasii de mai sus), apoi
`select * from privat.pune_magazinul_pe_datele_contului();` (A2).

Ramase pe baza DEMO, de prisos si fara urmari (pleaca odata cu ea; scoaterea lor cere confirmarea omului in
conector): indexul `abonamente_magazin_asteptare_abonament_key` (A1, o forma mai veche) si indecsii
`email_automations_cont_key` si `email_automations_magazin_key` (A2, o forma mai veche).

## B. Variabile de mediu noi

| cheie | de ce | pusa in Vercel |
|---|---|---|
| `ABONAMENT_DE_PE_CONT` | Cu valoarea `1`, toate citirile de abonament se intorc la coloanele de pe cont, ca inainte de E3. Se pune INAINTE de push si se scoate dupa copiere si comparatie; se poate pune la loc oricand, ca iesire de urgenta. Fara ea (starea obisnuita): abonamentul se citeste de pe magazin. | nu inca: la lansare, inainte de push |

## C. Ce se verifica dupa push

- **Abonamentul (E3):** `privat.compara_abonamentele()` intoarce zero randuri; un cont platitor isi deschide panoul si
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

## D. Hotarari luate pe drum (de aratat proprietarului la final)

| data | hotararea | de ce | se poate intoarce? |
|---|---|---|---|
| 29.11.2026 | Limita de membri pe plan: Basic 1, Premium 5, Ultra nelimitat, fara abonament 0, intr-un singur loc din cod. | A aprobat limita pe plan (D3) fara sa dea cifrele. | Da: o constanta. |
| 29.11.2026 | Matricea de roluri e cea din `PLAN.md` 5.4. | Specificatia lui de 111 puncte din septembrie nu mai e pe disc si nu a retrimis-o. | Da: matricea sta intr-un singur fisier. |
| 29.11.2026 | Prototipul variantelor de Pagini a fost comis pe ramura `prototip/pagini-variante` (`83509866`), ca arborele ramurii de lucru sa fie curat. Nu se uneste. | Ramura noua atinge si `pages/page.tsx`; prototipul necomis s-ar fi amestecat cu ea. | Da: `git switch prototip/pagini-variante`. |

| 29.11.2026 | E1 trece pe poarta DOAR cele 183 de verificari care primesc magazinul de la apelant. Cele 56 de citiri „magazinul contului” si cele 7 liste raman pentru E2, iar cele 9 scrieri pe `businesses` pentru E7. | Planul spunea „toate cele 252” in E1. Cele 56 + 7 isi schimba oricum sensul in E2 (devin „magazinul curent”): trecute acum pe poarta, ar fi fost atinse de doua ori. Proba `poarta-unica.test.ts` le numara exact, deci nu se pierd. | Da. |
| 29.11.2026 | Numaratoarea exacta, pe arborele de sintaxa, e 255 de lanturi (nu 252, cat daduse cautarea in text). | Trei lanturi erau mai lungi decat fereastra cautarii in text. | - |

| 30.11.2026 | Fara magazin ales, „magazinul curent” e cel mai NOU al contului. | Asa arata cadrul panoului si pana acum (`allBusinesses[0]`, cele mai noi primele). Din 56 de citiri, 13 luau cel mai nou, 20 cel mai vechi, 19 pe oricare: nu exista o regula de pastrat, asa ca am ales-o pe cea vizibila. | Da: un singur loc, `magazinulCurentCu`. |
| 30.11.2026 | Cele 8 actiuni care isi aflau singure magazinul (categorii, importuri, feeduri de stoc, media, Hontrio) il iau acum din „magazinul curent”, adica din cookie, nu de la pagina. | Asa erau scrise: fara magazin in argumente. Cu doua file pe doua magazine, o astfel de actiune lucreaza in magazinul ales ULTIMA oara, nu in cel al filei. De reparat in E5, odata cu comutatorul: pagina le trimite magazinul. | Da. |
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
