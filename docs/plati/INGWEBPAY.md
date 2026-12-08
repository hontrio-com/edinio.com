# ING WebPay: evidenta integrarii (card online prin ING Bank, pagina de plata a bancii, contul fiecarui magazin)

**Stare la 08.12.2026: LANSATA** (lansarea unica, la cererea proprietarului). Migratia
`migrations/2027-03-02-ingwebpay.sql` e in productie (aplicata inaintea codului), codul pe `main`. Ce probe
s-au facut si ce nu: vezi „Probele”, „Proba cap-coada cu un simulator” si „Proba mutatiilor”. Portile intregi au
trecut pe 07.12.2026 de doua ori, a doua oara dupa schimbarile aduse de proba UniCredit eGenius (ultimele randuri
din „Probele” si „Schimbat dupa runda finala”, in „Proba mutatiilor”).

⚠⚠ **Nu avem cont ING WebPay, iar mediul de test al bancii nu a raspuns.** Integrarea e scrisa dupa ghidul oficial,
public, al bancii. In ziua scrierii (06.12.2026, duminica) gazda de test `securepay-uat.ing.ro` raspundea 503 (Akamai),
la fel luni, 07.12.2026 (vezi „Masuratoarea pe mediul de test”), deci NIMIC din ce e aici nu e masurat pe serviciile
bancii. Tot ce e la „Ce nu stim” se afla abia cand mediul de test
raspunde ori cu un comerciant adevarat. Inainte de bani reali: vezi „Lansarea” si „Inainte de primul magazin”.

Clientul alege „Card online (ING WebPay)”, comanda se scrie neplatita, serverul inregistreaza plata la banca
(`register.do`) si il trimite pe pagina de plata ING. Ce s-a intamplat cu plata aflam NUMAI intreband banca
(`getOrderStatus.do`): la intoarcerea clientului, din cron, la o reincercare si din butonul „Verifică la ING” al
panoului. ING nu trimite nicio notificare. O plata incasata marcheaza comanda platita prin aceeasi regula ca la
ceilalti procesatori (`finalizeazaPlataComenzii`). Din Edinio nu pleaca nicio rambursare: banii se intorc numai din
consola ING, iar Edinio afla, tot intreband.

Codul: `src/lib/ingwebpay/` (pure: `config`, `cerere`, `stari`, `panou`; retea: `client`; server: `server`, `salvare`,
`din-panou`, `reconciliere` (trecerile cronului), `intoarcere` (unde merge clientul intors); `baza-de-proba` e numai
pentru probe), `src/app/api/ingwebpay/start`, `src/app/api/ingwebpay/intoarcere/[plata]`,
`src/app/api/cron/ingwebpay-reconciliere`, `src/lib/actions/ingwebpay.actions.ts`, panoul `features/ingwebpay`
(`IngwebpayConfigClient.tsx`), caseta din pagina comenzii (`components/dashboard/ingwebpay/IngwebpayComandaPanel.tsx`),
ghidul `cum-conectezi-ing-webpay`.

⚠ Rutele de cron si de intoarcere sunt numai PORTI (secretul, id-ul din cale, clientul de sistem, raspunsul). Ce
hotarasc sta in `reconciliere.ts` si in `intoarcere.ts`, module fara Next, ca sa poata fi RULATE in probe: ING nu
trimite notificari, deci cronul si intoarcerea sunt drumul pe care o plata ajunge pe comanda, nu o plasa.

---

## Care documentatie e cea buna

* „Anexa: Ghidul Serviciilor e-commerce ING” (PDF public pe `ing.ro`, la documente contractuale; 35 de pagini,
  modificat 02.12.2026): **cea buna.** Capitolul II e consola comerciantului, capitolul III e „Manualul Utilizatorului
  API”, capitolul IV are datele de test publicate de banca.
* `developer.ing.com` (marketplace-ul de API-uri): **nu e pentru asta.** ING WebPay nu e acolo. Acolo e RoPay (plati
  din cont in cont), alt produs, cu acces de partener.
* Pachete terte (Laravel, Omnipay): folosite numai ca indiciu ca platforma e din familia BPC / RBS, aceeasi cu BT
  iPay (`src/lib/ipay.ts`, `docs/plati/IPAY.md`). ⚠ Datele de acces publicate in asemenea pachete NU se folosesc.

⚠ **Datele de test ale bancii** (utilizatorul API de test, parola, cardul de test) sunt in capitolul IV al ghidului.
Proprietarul a ingaduit folosirea lor la probe (06.12.2026). Valorile NU se scriu nicaieri in depozit si nu se repeta
in discutii: se iau din ghid, se scriu in panou (unde se cripteaza) si atat. Ghidul insusi interzice schimbarea
parolelor de test.

## Ce spune ghidul, pe scurt

* Adrese: productie `https://securepay.ing.ro/mpi/rest/`, test `https://securepay-uat.ing.ro/mpi_uat/rest/`.
* Servicii folosite: `register.do` (inregistreaza plata; raspunde `orderId` si `formUrl`), `getOrderStatus.do` si
  `getOrderStatusExtended.do` (starea). Toate prin POST, ca formular, cu `userName` si `password` in corp.
* Servicii NEFOLOSITE: `registerPreAuth.do` (plata in doi pasi), `reverse.do` si `deposit.do` (cer drepturi in plus,
  date de banca pe formular). Un serviciu de rambursare („Refund”) NU exista in ghid: rambursarea se face din consola.
* `orderStatus`: 0 inregistrata si neplatita, 1 pre-autorizata, 2 autorizata (banii luati), 3 „anulata” (autorizarea
  intoarsa toata, „Reverse”), 4 „reversata” (bani rambursati, „Refund”), 5 autentificare 3-D Secure in curs,
  6 respinsa. ⚠ Traducerea din ghid insala: 3 e reversarea, 4 e rambursarea. Intelesul e luat potrivind tabelul cu
  butoanele consolei si cu platforma, nu din cuvinte. Starea 7 („rambursata partial”) nu e in ghidul ING, dar exista
  la BT iPay pe aceeasi platforma: daca vine, e citita ca 4.
* Nicio notificare de la banca la magazin. Starea se afla numai intreband.
* Pagina de plata ramane deschisa 10 minute, apoi „time out”.
* Utilizatorul API e separat pe moneda (cel de RON nu merge pe EUR) si separat pe mediu (test, productie). E altul
  decat utilizatorii de Administrare si de Raportare ai consolei. Parola vine pe e-mail, codul utilizatorului se afla
  la telefon de reprezentantul firmei.
* ⚠ **Dupa trei parole gresite la rand contul se blocheaza**, iar deblocarea o cere la telefon reprezentantul firmei.
  Parola se schimba la cel mult 90 de zile si nu se poate refolosi. Ghidul scrie asta despre consola; nu stim daca
  utilizatorul API se blocheaza la fel, deci ne purtam ca si cum da.
* Consola: „Reverse” (anulare) pana la inchiderea zilei, ora 22:00; „Refund” (returnare, si in parte) dupa aceea;
  „Complete” pentru o pre-autorizare, in cel mult 14 zile (7 la Maestro).
* ⚠ **Ghidul NU da un termen pentru „Refund”.** Cele 120 de zile din ghid sunt termenul in care clientul poate
  DISPUTA plata (refuz la plata), nu unul de rambursare. Pana pe 06.12.2026 textele noastre le dadeau drept termen de
  rambursare; au fost corectate, iar o proba tine ca niciun text pentru comerciant sa nu mai promita „120 de zile”.

## Ce NU are ING WebPay, si ce urmeaza de aici

1. **Nicio notificare.** Cronul nu e o plasa, e DRUMUL: un client care plateste si inchide fereastra inainte de
   intoarcere ajunge pe comanda numai prin cron. De aceea o plata deschisa nu iese din rand fara un raspuns al bancii.
2. **Niciun apel de rambursare.** Pagina comenzii nu are buton de rambursare pentru ING. Banii intorsi din consola se
   afla intreband: fiecare plata incasata sta la rand 120 de zile (alegerea noastra, ca la ceilalti procesatori).
3. **Nicio semnatura.** Adresa cu care se intoarce clientul nu dovedeste nimic si nu se citeste: plata se gaseste
   dupa id-ul NOSTRU din cale, iar hotaraste numai raspunsul bancii la intrebarea pusa de server.
4. **Parola pleaca in fiecare cerere**, iar trei gresite la rand pot bloca utilizatorul. De aici toata sectiunea
   „Parola gresita nu se trimite de doua ori”.

## Fluxul

1. **Pornirea** (`POST /api/ingwebpay/start`, `pornestePlataIngwebpay`). Rafala pe IP (10 pe minut), apoi plafonul
   durabil pe comanda (8 pe ora), consumat abia dupa ce stim ca comanda exista. Garzi: comanda e a magazinului din
   cerere, are metoda ING, nu e platita, nu e anulata; configurarea e „gata” (pornita, cu utilizator si parola, cu
   datele de acces nerefuzate) si parola e in clar.
2. **Platile mai vechi ale comenzii.** O plata incasata ori pre-autorizata (afara de cea din care s-au intors toti
   banii) trimite clientul la confirmare. O plata „creata” in ultimul minut opreste cu 409 (dublu clic). Apoi fiecare
   plata inca deschisa (cel mult patru) se INTREABA la banca: platita ori pre-autorizata = la confirmare; 3-D Secure
   in curs = 409, o jumatate de ora; neplatita cu pagina inca vie pe aceeasi suma = pagina se refoloseste; fara
   raspuns = pagina vie se refoloseste, altfel 503, cel mult o zi de la pornirea ei; necunoscuta la banca si cu pagina
   moarta = se inchide. ⚠ Un refuz al datelor de acces opreste tot, pe loc.
3. **Plata noua.** Randul se scrie INAINTEA apelului (`creata`), cu id-ul care intra in adresa de intoarcere. Dupa
   `register.do`, legatura cu plata de la ING (`ing_order_id`) si pagina ei se scriu inainte ca omul sa fie trimis la
   plata; daca scrierea pica, pornirea e refuzata (fara legatura, plata n-ar mai putea fi intrebata niciodata).
   `formUrl` trebuie sa fie https, pe o gazda de sub `ing.ro` (`paginaDePlataEAIng`); altfel plata e „eroare”.
   ⚠⚠ **Doua porniri sosite in aceeasi clipa nu ajung amandoua la banca.** Refolosirea de la pasul 2 e o citire urmata
   de o scriere, deci doua cereri simultane (doua file, un buton apasat de doua ori in aceeasi clipa) ar citi amandoua
   „nicio plata deschisa” si ar inregistra fiecare cate o pagina de plata: un client cu doua pagini vii poate plati de
   doua ori (masurat pe simulator inainte de reparatie: trei porniri deodata, trei pagini). Le desparte BAZA:
   (a) indexul unic `ingwebpay_plati_in_pregatire_idx` ingaduie o singura plata `creata` pe comanda, deci a doua
   scriere cade (23505), iar pornirea ei raspunde 409 „Plata se pregateste”; (b) dupa scriere, platile comenzii se
   recitesc, iar una nestiuta la prima citire (o pornire care a apucat sa termine cat o asteptam noi pe banca) opreste
   pornirea inainte de `register.do`; (c) un rand `creata` mai vechi de un minut e al unei porniri moarte si se inchide
   inainte de scriere (altfel indexul ar tine comanda fara plata pana la cron); daca nu se lasa inchis, pornirea se
   opreste. Butonul „Incearca din nou” din vitrina are si el o paza care se ridica pe loc (`ref`), nu la redesenare.
4. **Vitrina** primeste `{ redirectUrl }` si navigheaza acolo. Niciun formular nu pleaca din browser spre ING, deci
   politica `form-action` nu are nevoie de gazdele bancii.
5. **Intoarcerea** (`GET` ori `POST /api/ingwebpay/intoarcere/<id-ul platii>`; hotararea e in
   `undeMergeClientulIntorsDeLaIng`, `lib/ingwebpay/intoarcere.ts`). Nu se citeste nimic din adresa ori din corp. Se
   intreaba banca si se aplica raspunsul; omul e redirectat mereu cu 303, fara cache: platita, pre-autorizata ori in
   3-D Secure = pagina de confirmare; respinsa, expirata ori inca neplatita = pagina de esec, cu „Incearca din nou”.
   O comanda deja platita merge la confirmare fara nicio intrebare la banca. Plata necunoscuta, magazin fara adresa
   ori comanda stearsa = pagina de inceput a platformei.
   ⚠ Cand BANCA nu spune nimic (nu raspunde, datele de acces s-au schimbat), omul merge tot pe pagina de confirmare
   (care arata comanda asa cum e in baza), nu pe cea de esec: unui om care poate tocmai a platit nu i se propune sa
   plateasca din nou.
   ⚠ Cand pica citirea NOASTRA a comenzii ori a setarilor (nu am ajuns sa intrebam banca), omul ajunge pe pagina de
   esec, cu „Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie
   magazinului.” Butonul de reincercare de acolo nu duce pe ascuns la o a doua plata: pornirea intreaba banca despre
   fiecare plata deschisa a comenzii inaintea uneia noi (pasul 3). De hotarat cu proprietarul daca ramane asa.
6. **Cronul** (`/api/cron/ingwebpay-reconciliere`, din zece in zece minute, la minutele 9, 19, ...; trecerile sunt
   in `reconciliazaIngwebpay`, `lib/ingwebpay/reconciliere.ts`). Patru treceri:
   1. platile deschise: la fiecare rulare in prima ora, apoi din ora in ora o zi, la sase ore trei zile, apoi zilnic,
      cel mult 15 zile; o pre-autorizare din ora in ora in prima zi, apoi la sase ore;
   2. platile inchise fara bani (expirate, respinse) se mai intreaba o zi (la o ora dupa inchidere, apoi la sase
      ore): durata paginii de plata e din ghid, nemasurata, iar `platita` bate si `expirata`, si `respinsa`;
   3. platile incasate ale caror comenzi au ramas neplatite (baza cazuta intre cele doua scrieri), 7 zile;
   4. paza banilor intorsi: toate platile incasate din ultimele 120 de zile, la 3 ore in primele doua zile, la 12 ore
      pana la 30 de zile, apoi zilnic. O intrebare picata nu inseamna „nimic intors”: se reia peste 20 de minute.
   Cel mult 40 de intrebari pe rulare la trecerile 1-3 (impartite 25 / 10 / 5) si 60 la paza. Dupa trei intrebari la
   rand fara raspuns PE UN MEDIU (testul si realul sunt gazde diferite ale bancii), platile acelui mediu raman pentru
   rularea urmatoare, iar celalalt mediu merge mai departe: gazda de test cazuta nu opreste intrebarile despre plati
   reale. Cand despre o plata deschisa nu s-a putut afla nimic de sase ore, comerciantul primeste o veste cu numerele
   comenzilor (cel mult o data pe zi).
   Ruta raspunde 200 cu socoteala rularii (`cercetate`, `intrebate`, `uitate`, `inchise`, `legate`, `pazite`,
   `intoarse`, `sarite`) ori 503 `citire esuata`, cu urma critica, cand randul platilor deschise, al celor inchise ori
   al celor nemarcate nu se poate citi. Citirea picata a randului de paza (trecerea 4) lasa numai un avertisment in
   jurnal si rularea raspunde tot 200: primele trei treceri si-au facut treaba. Functia are 120 de secunde, din care
   trecerile pornesc intrebari noi numai in primele 65: ultima intrebare pornita (doua apeluri, de cel mult 25 si 10
   secunde) are loc sa se termine.
7. **Panoul**: caseta „Plăți ING WebPay” din pagina comenzii arata fiecare incercare, ce a spus banca si ce e de
   facut. „Verifică la ING” pune ACEEASI intrebare ca cronul si aplica raspunsul (cere `comenzi.editeaza`, fiindca
   poate marca o comanda platita; cel mult 60 pe ora pe magazin).

## Regulile banilor (`hotarasteBanii`, pura, probata)

Se aplica numai cand banca spune „autorizata” (banii luati) ori „pre-autorizata”, si se reiau la FIECARE intrebare
despre o plata intrata (o marcare picata se repara singura; ce i s-a spus omului se tine minte in `semnal`).

1. Suma se verifica de doua ori: ce spune ING fata de ce am cerut noi (suma si moneda 946), apoi ce am cerut fata de
   totalul comenzii de ACUM.
2. Plata dubla: comanda poarta deja id-ul ALTEI plati ING. Comanda nu se atinge, comerciantul afla ce plata sa
   intoarca. ⚠ „Dubla” numai cand se stie: o comanda marcata platita de mana (fara nicio plata ING legata) primeste
   alta veste, „daca ai marcat-o pentru plata asta, nu mai e nimic de facut”, fiindca tocmai asta ii spunem omului sa
   faca atunci cand banca tace.
3. Comanda anulata ori stearsa nu se marcheaza platita. Alta metoda de plata intre timp: la fel.
4. ⚠⚠ Banii intorsi nu mai incaseaza o comanda: orice ban intors (ori „nu stim cat”) opreste marcarea automata.
5. Incasarea necitita nu se ghiceste: „autorizata” fara suma incasata = comerciantul hotaraste, cu consola in fata.
6. Pre-autorizarea nu e plata: comanda ramane neplatita, comerciantul afla ca are de incasat („Complete”) ori de
   eliberat („Reverse”) din consola. Edinio porneste platile intr-un singur pas, deci in mod obisnuit nu apare.
7. Banii intorsi ai platii care A INCASAT comanda trec prin regula comuna (`lib/plati/banii-s-au-intors.ts`): toti
   intorsi = comanda „rambursata”; o parte = comerciantul afla, comanda ramane platita. Banii intorsi ai unei plati
   in plus ori nelegate nu misca niciodata comanda.
8. Un card refuzat nu anuleaza comanda. O plata nu se marcheaza din alta parte: `finalizeazaPlataComenzii` apare o
   singura data in tot modulul, in `faEfectul`.
9. Randul platii se scrie inaintea efectelor, cu starea si `updated_at` citite in `WHERE`; starea nu merge inapoi
   (`treceLaIng`); un raspuns despre alta plata (alt id, alt numar) nu atinge nimic.

## ⚠⚠ Parola gresita nu se trimite de doua ori

Cazul de zi cu zi: comerciantul isi schimba parola la ING (banca o cere la cel mult 90 de zile) si uita sa o scrie si
in Edinio. Fara oprire, cronul si fiecare client de la checkout ar trimite parola veche pana la blocarea
utilizatorului. Regulile, in ordinea in care apara:

1. **Intrerupatorul** (`acces_refuzat_la`, in `ingwebpay_config`). Dupa PRIMUL refuz al datelor salvate (la o plata
   pornita, la o intrebare, la „Verifică legătura”, ori al unei parole scrise in formular pentru ACELASI utilizator)
   nimic nu mai pleaca la ING cu ele: metoda dispare de la comanda (`ingwebpayGata`), orice intrebare e sarita
   (`piedicaIntrebariiIng`, singura regula, citita si de caseta platii), iar comerciantul afla o data. Il pune functia
   bazei `ingwebpay_noteaza_refuz`, numai pe acelasi cont si pe aceeasi versiune a datelor (un refuz sosit tarziu nu
   opreste date tocmai inlocuite). Il ridica numai o parola scrisa de om si primita de ING.
2. **O singura cerere pe verificare.** Salvarea trimite datele la banca numai cand omul a scris o parola (ori a
   schimbat utilizatorul ori mediul, caz in care parola se cere din nou); o salvare care schimba doar comutatoarele nu
   trimite nimic. Deschiderea paginii nu trimite nimic. „Verifică legătura” intreaba numai cu datele salvate si nu
   apare cand sunt refuzate.
3. **Socoteala** (`ingwebpay_refuzuri`: magazin, mediu, utilizator cu litere mici). Fiecare verificare neprimita de
   banca se numara, durabil; una primita sterge socoteala. De la doua in sus, urmatoarea verificare ceruta de om
   pleaca numai cu confirmarea lui (dialog al paginii, cu textul serverului). Nu limitatorul obisnuit: contoarele lui
   se sterg dupa 24 de ore, iar banca nu uita. Cel mult 6 verificari pe ora pe magazin.
4. **Clasificarea e precauta** (`client.ts`). Un refuz se judeca dintr-o singura cerere, la `register.do` ori la
   `getOrderStatus.do`; dupa el nu mai urmeaza nimic in aceeasi intrebare. Serviciul extins se cheama numai dupa ce
   cel simplu a dat o stare cu aceleasi date, iar refuzul LUI nu e socotit al datelor de acces. Un refuz nelamurit SE
   socoteste al datelor de acces: greseala inversa (o parola respinsa luata drept altceva) s-ar repeta pana la blocare.
5. **Date neverificate se salveaza numai pentru un cont fara refuzuri.** Daca banca nu raspunde la verificare, datele
   scrise se salveaza neverificate si prima plata le incearca; daca insa contul are deja verificari neprimite, nu se
   salveaza nimic.
6. **O parola scrisa gresit pentru acelasi utilizator opreste si datele salvate** (regula c): omul a scris alta parola
   de regula fiindca a schimbat-o la banca, deci cea salvata nu mai e buna, iar banca numara parolele gresite pe
   utilizator, oricine le-ar trimite.

Proba `ingwebpay-legat-peste-tot.test.ts` NUMARA drumurile spre banca: `inregistreazaPlataIng` o data si
`intreabaStareaLaIng` de doua ori in `server.ts`, `verificaDateleDeAccesIng` de doua ori in `salvare.ts`, si nicaieri
altundeva. Un drum nou cade proba, pana trece si el prin intrerupator si prin socoteala.

## Deconectarea

Sterge configurarea cu totul (si parola). ⚠ La ING taie singurul drum pe care se afla o plata: fara datele de acces,
o plata in drum nu mai ajunge niciodata pe comanda, iar banii intorsi din consola nu mai sunt aflati. De aceea, cu
plati in drum (aceleasi stari si aceeasi fereastra in care mai intreaba cronul), deconectarea cere o confirmare care
spune cate sunt; daca nu se pot numara, nu se sterge nimic. Socoteala refuzurilor ramane: e despre utilizatorul de la
banca, nu despre configurare.

## Securitatea

* Parola e secret (`CAMPURI_SECRETE.ingwebpay_config = ["password"]`): criptata in baza, mascata spre browser, scrisa
  o data. Campul din panou e `type="password"`, `autoComplete="new-password"`.
* `ingwebpay_plati`: scrie numai serverul; echipa magazinului citeste pe coloane date pe nume, fara `adresa_plata`
  (pagina de plata e doar a clientului) si fara `utilizator`. `ingwebpay_refuzuri` si cele doua functii sunt numai
  ale serverului (`service_role`); functiile sunt `security definer` cu `search_path` gol si scriu direct in
  `privat.store_settings` (nu prin vedere, care rescrie toate coloanele randului).
* Fisierul „use server” (`ingwebpay.actions.ts`) e numai poarta: cinci actiuni, fiecare isi verifica omul. Salvarea,
  verificarea legaturii si deconectarea cer `integrari.administreaza`; caseta cere dreptul de a vedea comenzi;
  „Verifică la ING” cere `comenzi.editeaza` pe magazinul COMENZII. Id-ul platii venit din browser se cauta numai
  printre platile acelei comenzi.
* Cererile spre banca: POST, fara redirectari urmate, cu limita de timp (25 s; 10 s la serviciul extins). Niciun antet
  cu numele platformei ori al omului.
* Rutele publice (`start`, `intoarcere`) sunt in lista portii MFA si in `exceptii-poarta.ts`. Nu exista ruta de
  notificare: banca nu are ce trimite, deci ar fi un capat public pe care nu-l cheama nimeni cinstit.

## Unde e legat (lista pe care o tine proba de recensamant)

Modelul metodelor (`payment-methods.ts`: tip, eticheta, „gata”, ruta de pornire, reducerea de card); secretul
(`integrari/secrete.ts`); selecturile de configurare (`order.actions.ts` in doua locuri, `store.actions.ts`,
`settings/page.tsx`, `pages/integrari-pagini.ts`); vitrina (`AlegereMetodaPlata.tsx` sigla, `confirm/page.tsx`
reincercarea); panoul (`features/page.tsx`, `features/ingwebpay/page.tsx`, `IngwebpayConfigClient.tsx`,
`IntegrationHeader.tsx`, `SettingsClient.tsx`, `setari-rezumate.ts`, `setari-sectiuni.ts`, `ghiduri-integrari.ts`,
`OrderDetailClient.tsx`, `IngwebpayComandaPanel.tsx`); hartile despre bani (`billing/incasare.ts`, `cont/plata.ts`,
`orders/vanzare-confirmata.ts`, `email.ts`, `notice-notify.ts`, `baselinker/comanda-de-trimis.ts`,
`easysales/mapare-comanda.ts`); portile (`auth/poarta-mfa.ts`, `acces/exceptii-poarta.ts`,
`acces/permisiuni-pe-functii.json`, `echipa/etichete-jurnal.ts`); cronul (`vercel.json`, paza din
`revolut-banii-si-semnatura.test.ts`); site-ul (`website/integrari-catalog.ts`, `website/logos.ts`, ghidul din
`website/ajutor-categorii/plati-si-facturare.ts`); baza (migratia, `types/database.types.ts` scris de mana pana la
lansare, `scripts/verifica-tipuri-db.mjs`); documentele (`docs/README.md`, `REINCERCAREA-PLATII.md`, fisa asta).

## Probele

* `stari.test.ts`, `cerere-si-config.test.ts`, `client.test.ts`, `panou.test.ts`: regulile pure si clientul, cu
  raspunsuri facute dupa ghid (fiecare stare, fiecare cod de eroare documentat, fiecare „nu stim”).
* `server.test.ts`, `salvare.test.ts`, `din-panou.test.ts`: pornirea, aplicarea starii, banii intorsi, intrerupatorul,
  socoteala, salvarea si caseta, pe o baza in memorie (`baza-de-proba.ts`) si cu banca inlocuita de o functie.
* `reconciliere.test.ts` (54 de probe) si `intoarcere.test.ts` (25): cronul si intoarcerea RULATE, nu doar citite, pe
  baza in memorie comuna (`lib/probe/baza-in-memorie.ts`, cu proba ei) si cu ING inlocuit la nivel de `fetch`: cine
  se intreaba si cand, ce se inchide si ce nu, plafoanele pe rulare, socoteala tacerilor pe mediu, bugetul de timp,
  vestea „nu am putut verifica”, unde merge omul in fiecare caz.
* `src/app/api/ingwebpay/portile-rutelor.test.ts` (19): manuitoarele celor trei rute, chemate direct. Fara cheia de
  serviciu in mediu, o cerere care trece de poarta cade la `createAdminClient()`, deci se vede cinstit cine a trecut
  (secretul cronului, forma id-urilor, plafonul pe adresa). „Dincolo de poarta” baza e inlocuita la nivel de `fetch`
  (o gazda `.invalid`): se vad cererile ADEVARATE spre PostgREST (cele patru citiri ale cronului, cu filtrele lor),
  raspunsurile 200, 503 si 404 si urmele critice.
* In `salvare.test.ts`, cu aceeasi tehnica: parola nu ajunge in jurnalul de erori (urmele numesc campurile, nu
  valorile), iar spre baza nu pleaca altceva decat urma. `client.test.ts` verifica si limita de timp a fiecarei
  cereri (25 de secunde; 10 la intrebarea de detalii).
* `ingwebpay-legat-peste-tot.test.ts`: recensamantul (rute, secret, migratie, un singur loc de marcare, drumurile
  spre banca numarate, cron, panou, texte; rutele raman numai porti, iar modulele raman fara Next).
* In afara modulului: `payment-methods.test.ts`, `plati/incercare-noua-de-plata.test.ts` (platile deschise se intreaba
  inaintea uneia noi), `revolut-banii-si-semnatura.test.ts` (paza banilor intorsi), `permisiuni-pe-functii.test.ts`,
  `website/integrari-catalog.test.ts`, `api/cron/bugetul-cronurilor-nu-poate-fi-zero.test.ts`.
* Proba mutatiilor: sectiunea cu acelasi nume, mai jos.
* Pagina de eroare ADEVARATA a portii Akamai (masurata pe 07.12.2026, vezi „Masuratoarea pe mediul de test”) e in
  `client.test.ts`, la verificare, intrebare si inregistrare (si cu 401): „nu stim”, o singura cerere, iar mesajul
  se citeste, cu referinta portii. Textul vine din `plati/text-din-raspuns.ts` (comun cu UniCredit eGenius), cu
  probele lui (`text-din-raspuns.test.ts`) si 17 mutatii, toate prinse (una scapa intai: desfacerea facuta de doua
  ori; a primit o proba).
* ⚠ Actiunile din panou (`ingwebpay.actions.ts`) raman pazite numai de recensamant: fisierul e „use server”, cu
  cookie-uri. Ce hotarasc ele sta in `salvare.ts` si in `din-panou.ts`, care sunt rulate.
* **Portile** (07.12.2026, cu tot codul ING WebPay si LibraPay in copia de lucru): `npx tsc --noEmit` fara erori;
  `npm test` 14.937 de probe, niciuna cazuta, doua sarite (vechi, ale migratiei 74); `lint:prag` („Lintul nu a
  crescut”); `build:ci` reusit, cu cele trei rute si pagina din panou in lista; `tipuri-db` („Deriva nu a crescut”,
  cu `orders.ingwebpay_order_id` in asteptare). Probele ING singure: 563 (cele zece fisiere ale modulului, proba
  portilor si proba bazei in memorie).
* **Portile, a doua oara** (07.12.2026, dupa schimbarile de la „Schimbat dupa runda finala”, cu codul UniCredit
  eGenius adaugat in copia de lucru): `npx tsc --noEmit` fara erori; `npm test` 15.763 de probe, niciuna cazuta,
  doua sarite (aceleasi); `lint:prag` („Lintul nu a crescut”); `build:ci` reusit; `tipuri-db` („Deriva nu a
  crescut”, cu `orders.ingwebpay_order_id`, `orders.egenius_order_id` si `orders.librapay_order` in asteptare).
  Dupa ele s-a mai schimbat numai proba „platile nu se pot citi”: `tsc`, `lint:prag` si probele ING au trecut din
  nou. Probele ING singure: 566.
* **Portile, a treia oara** (07.12.2026, dupa masuratoarea pe mediul de test si `plati/text-din-raspuns.ts`, serverul
  local oprit, una dupa alta): `npx tsc --noEmit` fara erori; `npm test` 15.773 de probe, niciuna cazuta, doua sarite
  (aceleasi); `lint:prag` („Lintul nu a crescut”); `build:ci` reusit, cu rutele ING WebPay, UniCredit eGenius si
  LibraPay in lista; `tipuri-db` („Deriva nu a crescut”, aceleasi trei coloane in asteptare). Probele ING singure:
  568.

⚠ Probele pe baza in memorie nu dovedesc migratia, nici purtarea in browser. Pentru ele: sectiunea urmatoare.

## Proba cap-coada cu un simulator

Facuta pe 06.12.2026, pe baza DEMO (magazinul „Casa Lumen”), cu serverul local (`next dev`) si cu un simulator al
bancii scris de noi dupa ghid. Simulatorul, parolele lui de proba si jurnalele stau in afara depozitului (dosarul de
lucru al sesiunii) si nu se urca.

⚠ Ce NU este proba asta: o plata printr-un cont ING. Un simulator dovedeste ca doua parti scrise dupa ACELASI ghid se
inteleg si ca regulile noastre despre bani se tin cap-coada, in browser si in baza; nu dovedeste ca banca se poarta ca
ghidul. Gazda de test a bancii raspundea 503 in ziua probei.

**Cum a fost facuta.** Simulatorul (un proces local) raspunde la `register.do`, `getOrderStatus.do` si
`getOrderStatusExtended.do` cu formele din ghid, pe caile mediului de test si ale celui real. Tine conturi cu parola,
numara parolele gresite si blocheaza la a treia; are o pagina de plata cu butoane pentru fiecare deznodamant (platita,
respinsa, parasita, 3-D Secure in curs, pre-autorizata), o „consola” (Refund, Reverse, incasarea unei pre-autorizari)
si moduri de defect pe fiecare serviciu (acces refuzat, 401, 403, 503, tacere, raspuns stricat, eroare de sistem).
Scrie in jurnal fiecare cerere, cu „observatii” cand cererea nu e ca in ghid: toate cererile noastre au avut
observatiile goale. Serverul local a pornit cu un `fetch` intors spre simulator, incarcat din afara depozitului: in
codul de productie nu exista nicio portita de proba, iar spre ING nu a plecat niciun octet (browserul nu a fost lasat
sa navigheze la adresa paginii de plata; plata s-a „facut” din pagina simulatorului). Singura schimbare de cod legata
de rularea locala e ingaduinta unei adrese de intoarcere `http` pe masina proprie, numai in `next dev` (mai jos, 2).

**Repetitia migratiei** pe o baza goala (PGlite, schema de referinta in 19 sectiuni): 145 de verificari, toate bune.
Migratia ruleaza intreaga si a doua oara fara sa schimbe nimic; nu scoate nimic; schimba exact trei obiecte (harta
coloanelor, declansatorul vederii, vederea setarilor); adauga cele doua tabele, cele doua functii ale
intrerupatorului, zece indexuri, un declansator si doua reguli; merge si alaturi de migratia LibraPay, in oricare
ordine; schema de referinta viitoare reface aceeasi baza. Constrangerile si indexurile unice au fost incercate una
cate una (si cel „in pregatire”: a doua plata `creata` pe aceeasi comanda cade cu 23505, cu numele indexului in
mesaj; dupa inchiderea primei, comanda poate primi alta). Pe DEMO migratia e aplicata bucata cu bucata, iar amprentele
celor 15 feluri de obiecte sunt identice cu ale repetitiei.

**Ce s-a dovedit** (fiecare rezultat verificat si in baza demo si in jurnalul simulatorului), pe 46 de comenzi de
proba si 59 de plati:

* Pagina de configurare: validarile din browser si de pe server (utilizator, parola), fara sa ajunga la banca;
  verificarile refuzate se numara, a treia cere confirmarea din dialog, un cont blocat refuza si parola buna; parola
  buna salveaza (criptata, legatura verificata), iar „Verifică legătura” sterge socoteala; o salvare numai de
  comutatoare nu trimite nimic; cu banca la 503 ori tacuta nu se salveaza nimic pe un cont cu refuzuri, iar pe unul
  curat se salveaza neverificat, cu banner; 6 verificari pe ora; schimbarea utilizatorului ori a mediului cere parola;
  mediul real, cap-coada, pe caile de productie ale simulatorului; deconectarea, cu dialogul simplu si cu cel pentru
  plati in drum.
* Cererea de inregistrare: suma in bani, moneda 946, descrierea „Comanda <numar> - <magazin>”, `orderBundle {}`,
  `jsonParams {"FORCE_3DS2":"true"}`, fara `orderNumber` si fara e-mail cand numarul il da banca; cu „Îl dă magazinul”
  si e-mailul pornit pleaca un `orderNumber` unic pe plata si adresa clientului.
* Plata dusa la capat din fiecare formular: comanda rapida si cosul, pe desktop si la 375 px. O singura marcare, cu
  `ingwebpay_order_id`; intoarcerile repetate, umblate ori prin POST nu mai intreaba banca; id necunoscut = acasa.
* Refuzul si reincercarea: card respins = „Plata nu a reusit”, iar „Incearca din nou” porneste o plata noua; pagina
  parasita = reincercarea refoloseste ACEEASI pagina (dupa o intrebare la banca); 3-D Secure in curs = confirmare, iar
  o pornire noua primeste 409.
* Fara intoarcere (fereastra inchisa): cronul marcheaza comanda. Expirarea: in marja de cinci minute cronul intreaba
  fara sa inchida; apoi „expirata”, ori „respinsa” cu codul bancii; o plata expirata gasita platita mai tarziu
  (trecerea 2) marcheaza comanda; a doua pagina platita pe aceeasi comanda = `plata_dubla`, spusa o data.
* Pre-autorizarea, cu intoarcere si fara: incasata din consola = comanda platita o data; eliberata = plata intoarsa,
  comanda neplatita, clientul poate plati din nou.
* Banii intorsi din consola: in parte (cu starea 7 si cu starea 2 si `depositAmount` micsorat), de doua ori, integral
  (Refund si Reverse). Sumele, vestile si comanda „Rambursată”; a doua rulare a cronului nu mai intreaba nimic.
* Nepotrivirile: alta suma, alta moneda, raspuns despre alta plata, `depositAmount` lipsa; comanda schimbata dupa
  pornire (anulata, total schimbat, alta metoda, platita de mana). De fiecare data comanda neatinsa, semnalul si
  vestea potrivite si raspunsul potrivit la o pornire noua.
* Formele raspunsului: chei cu litere mici, raspunsul extins in forma platformei, intoarcerea prin POST.
* Banca stricata. La pornire (503, text fara sens, JSON rupt, eroare de sistem, tacere de 25 s): 502 cu mesajul de
  reincercare si plata „eroare” cu un motiv citibil. La intoarcere (aceleasi cinci): omul ajunge pe pagina de
  confirmare, pleaca o singura intrebare, plata ramane deschisa, iar cronul marcheaza apoi comanda. Serviciul extins
  stricat cu cel simplu bun: comanda platita, fara intrerupator. Cronul cu banca la 503: trei intrebari si se opreste.
* Intrerupatorul: pus de o pornire, de intoarcerea unui client (o singura intrebare refuzata) si de „Verifică
  legătura”. Metoda dispare din formular, cronul si pornirea nu mai trimit nimic, cardul arata „Oprită”, caseta
  comenzii explica; il ridica parola buna, dupa care cronul lamureste platile ramase.
* Nepotrivirea despre numarul comenzii (codurile 4 si 5): 502 pentru client, o veste pentru comerciant la fiecare
  motiv, fara intrerupator.
* Plafoanele: 8 porniri pe ora pe comanda, 10 pe minut pe adresa, 60 de verificari pe ora din caseta.
* Caseta comenzii: „Verifică la ING” pe o plata deschisa platita intre timp, pe una deja platita, dupa o rambursare
  in parte si dupa una integrala; textele fiecarei piedici (deconectat, alte date, acces refuzat).
* Setari > Metode de plata: redenumirea si oprirea metodei se vad in vitrina. Cardul din lista de integrari.
* E-mailurile: pleaca numai cele doua de la plasarea comenzii; marcarea platii nu trimite e-mail (ca la ceilalti).
* Latimea de telefon (375 px): alegerea metodei in ambele formulare (sigla 89 pe 22), pagina de esec, pagina de
  confirmare, fara depasire orizontala.
* Porniri simultane, dupa reparatie: cinci deodata = o singura inregistrare la banca si patru raspunsuri 409; trei
  deodata peste un rand `creata` mort = randul inchis, o singura inregistrare; din pagina, trei apasari in aceeasi
  clipa pe „Incearca din nou” = o singura cerere.

**Ce a reparat proba** (nimic din lista asta nu se vedea in probele pe baza in memorie):

1. O parola cu un spatiu in ea, prea scurta ori prea lunga pleca la banca si consuma una dintre cele trei incercari.
   Forma din ghid (8-30 de caractere, fara spatii) se verifica inainte, cu un mesaj care spune ca nimic nu a plecat.
2. O adresa de intoarcere gresita (a platformei, nu a comenzii) iesea ca „totalul nu poate fi platit”. Acum se judeca
   inainte de a scrie ceva si raspunde 503, cu urma critica; `http` pe masina proprie e ingaduit numai in `next dev`.
3. O plata „expirata” gasita apoi platita ramanea cu motivul expirarii.
4. Raspunsul cronului nu numara platile pazite (`pazite`).
5. „Verifică legătura” nu arata niciun raspuns cand starea salvata se schimba (cardul se monteaza din nou): rezultatul
   se spune acum si printr-un toast.
6. Confirmarea deconectarii nu acorda numarul (o plata, mai multe).
7. Unui magazin deconectat caseta comenzii ii spunea „alte date de acces decat cele salvate”. Piedica `deconectat`
   are acum textele ei, cu indemnul de a reconecta contul cu care a pornit plata.
8. A doua veste de configurare (alt motiv), la un minut dupa prima, era inghitita de plafonul comun de sase ore:
   plafonul e acum pe motiv.
9. Cronul numara tacerile bancii la un loc pentru amandoua mediile: gazda de test cazuta putea opri, in rularea
   aceea, intrebarile despre plati reale.
10. Comerciantul vedea „(TimeoutError)” in caseta si in pagina de configurare, iar bucatile de diagnostic din mesaje
    erau fara diacritice.
11. ⚠⚠ Porniri simultane: trei cereri deodata pe aceeasi comanda inregistrau trei pagini de plata la banca. Vezi
    „Fluxul”, pasul 3: indexul „in pregatire”, recitirea de dupa scriere, inchiderea randului mort.
12. Butonul „Incearca din nou” (comun tuturor procesatorilor) trimitea doua cereri la doua apasari sosite in aceeasi
    clipa: paza lui era starea, care se schimba abia la redesenare.

**Ce nu a putut dovedi**: tot ce e la „Ce nu stim”. In plus, simulatorul raspunde pe loc (intarzierile bancii nu sunt
masurate), iar purtarea pe Vercel (cronul din zece in zece minute, limita de timp a functiilor) se vede abia dupa
urcare.

**Proba vie a rutelor subtiri** (07.12.2026, dupa ce trecerile cronului au fost mutate in `reconciliere.ts` si
hotararea de la intoarcere in `intoarcere.ts`): pe DEMO, cu serverul local si cu magazinul DECONECTAT, deci fara nicio
cerere spre banca ori spre simulator. Cronul raspunde 401 fara secret si cu unul gresit, iar cu secretul 200, cu
`cercetate 4`, `intrebate 0`, `sarite 27`: cele patru citiri au mers pe PostgREST-ul adevarat, iar locul din rand
(`interogata_la`) s-a scris, la platile intoarse toate si in viitor. Intoarcerea duce pe pagina de confirmare o plata
platita (prin GET si prin POST) si una care nu se poate verifica (cu urma ei de eroare), iar un id necunoscut ori
stricat acasa; pornirea fara date raspunde 400. Jurnalul serverului: nicio eroare. ⚠ Ce NU dovedeste: drumul cu banca
prin rutele subtiri de dupa mutare; pe acela il tin probele rulate (`reconciliere.test.ts`, `intoarcere.test.ts`) si
proba cap-coada de mai sus, facuta inaintea mutarii, pe aceeasi logica.

**Ramase pe DEMO, de curatat impreuna cu proprietarul**: intrarile de migratie `ingwebpay_*` si obiectele lor (cu
indexul „in pregatire”); comenzile de proba #1386-#1389 si `#PING01`-`#PING42`, cu cele 59 de plati, vestile si urmele
lor (patru plati au ramas „trimisa”; cateva randuri au fost invechite din SQL pentru cron); randurile de plafon
(`pay-start:*`, `ingwebpay-*`). Configurarea ING WebPay a magazinului Casa Lumen a fost DECONECTATA la sfarsitul
probei (purta un utilizator al simulatorului: fara simulator, o plata pornita de acolo ar fi trimis date nascocite la
gazda de test a bancii).

## Proba mutatiilor

Fiecare regula despre bani, despre parola si despre porti a fost stricata pe rand, cu cate o schimbare mica in cod (o
garda scoasa, o comparatie intoarsa, o constanta schimbata), iar probele au fost rulate de fiecare data. „Prinsa” =
cel putin o proba a cazut. „Scapata” = nu a cazut nimic, deci regula aceea nu o pazea nicio proba. Uneltele si
loturile stau in afara depozitului (dosarul de lucru al sesiunii); dupa fiecare mutatie fisierul se pune la loc.

* **Runda 1** (06.12.2026): 285 de mutatii, 19 scapate, niciun fisier ramas stricat. Scapatele aratau acelasi lucru:
  cronul, intoarcerea si portile rutelor erau pazite numai de recensamant (text), nu de probe rulate. De aici:
  trecerile cronului mutate in `reconciliere.ts` si hotararea de la intoarcere in `intoarcere.ts`, cu probele lor;
  proba portilor; limita de timp a fiecarei cereri; urma de eroare fara parola; vestea „nu am putut verifica” cu
  plafonul ei; „respinsa” care nu se mai intoarce in „expirata”; plata necunoscuta la banca, inchisa abia dupa ce
  pagina ei a murit; banii deja blocati pe card la o reincercare.
* **Runda 2** (07.12.2026), dupa reparatii, pe loturile atinse: cele 11 scapate care nu erau echivalente dovedite, apoi
  lotul rutelor (82 de mutatii: cronul, intoarcerea, pornirea) si lotul bazei de proba (16). Scapa numai cele trei
  de mai jos.
* **Runda finala** (07.12.2026, noaptea, dupa ce au trecut toate portile; codul s-a schimbat apoi, vezi mai jos): toate
  cele opt loturi, 328 de mutatii: 325 prinse, 3 scapate (cele trei echivalente de mai jos), niciuna stricata, niciun
  fisier ramas stricat (cele 25 de fisiere atinse au fost comparate octet cu octet cu copiile de dinainte). Pe loturi
  (mutatii / scapate): starile si regula banilor 54 / 0; serverul 30 / 0 si 37 / 1 (V50); configurarea 51 / 0;
  clientul bancii 25 / 0; panoul 33 / 1 (P02); rutele, cronul si intoarcerea 82 / 1 (R13); baza de proba 16 / 0.
* **Trei mutatii scapa si acum, cu buna stiinta: sunt echivalente** (codul stricat se poarta la fel, fiindca garda
  scoasa e dublata de alta):
  - V50, „o citire intarziata socoteste banii”: pentru o citire care nu spune „platita”, suma intoarsa iese oricum
    zero, iar celelalte folosiri ale banilor sunt pazite de `laZi`;
  - P02, „plata intoarsa toata mai e aratata in plus” (caseta din panou): e a doua garda, dupa una care opreste
    acelasi caz;
  - R13, „nemarcatele: a doua paza scoasa” (cron): garda din cod e dublata de filtrul `intors_bani = 0` al citirii.
* **Schimbat dupa runda finala, la proba UniCredit eGenius (07.12.2026)**:
  - pornirea (`start/route.ts`): un corp JSON care nu e obiect (`null`, un numar, un sir) facea ruta sa arunce
    (500); acum raspunde 400 (`corp?.`), cu proba in `portile-rutelor.test.ts` si doua mutatii (G001, G002), prinse;
  - ghidul public (easybill) numeste si ING WebPay printre procesatorii de card; proba „orice text care enumera
    procesatorii de card” din recensamant le tine pe toate (mutatia de mana I1, prinsa);
  - caseta din panou spune „clientul poate plăti comanda din nou” numai cand pornirea chiar ar primi comanda
    (`comandaSePoatePlati`: comanda exista, are aleasa plata prin ING WebPay si nu e platita, anulata ori
    rambursata). Gasit in proba din Chrome pe eGenius (o comanda anulata, apoi rambursata, primea indemnul). Sase
    mutatii de mana (IN1-IN6), prinse;
  - proba „platile nu se pot citi” (cronul) pica acum, pe rand, fiecare dintre cele trei citiri de la inceput.
    Inainte arma `baza.cade(...)`, care pica mereu prima citire EXECUTATA (cele trei sunt intr-un `Promise.all`),
    deci o citire a doua ori a treia scoasa din socoteala nu facea nicio proba sa cada: din trei mutatii de mana
    (C1-C3, cate o citire scoasa), doua scapau. Acum toate trei sunt prinse.
* **Runda finala, a doua** (07.12.2026, dupa schimbarile de mai sus, pe aceleasi opt loturi): 328 de mutatii, 325
  prinse, 3 scapate (aceleasi trei echivalente: V50, P02, R13), niciuna stricata, niciun fisier ramas stricat (cele
  25 de fisiere atinse, comparate octet cu octet cu copiile). Pe loturi: starile 54 / 0; serverul 30 / 0 si 37 / 1
  (V50); configurarea 51 / 0; clientul 25 / 0; panoul 33 / 1 (P02); rutele, cronul si intoarcerea 82 / 1 (R13); baza
  de proba 16 / 0. Mutatiile de mana de mai sus (I1, IN1-IN6, C1-C3), rulate din nou dupa porti: toate prinse;
  G001 si G002 sunt in runda eGenius (lotul pornirii ING), prinse.

⚠ Ce NU dovedeste proba mutatiilor: ca regulile sunt cele bune, nici ca banca se poarta ca ghidul. Dovedeste numai
ca regulile scrise sunt pazite de probe.

## Masuratoarea pe mediul de test (07.12.2026, luni)

Cu utilizatorul API de test din ghid (capitolul IV; datele nu se scriu nicaieri), printr-o unealta care foloseste
CHIAR clientul Edinio si care opreste orice cerere dupa primul refuz al datelor de acces (utilizatorul e comun, iar
trei parole gresite il blocheaza). Inainte de orice cerere, unealta verifica forma utilizatorului si a parolei
citite din ghid, ca o citire gresita sa nu plece la banca.

* O singura cerere: „Verifica legatura” (`getOrderStatus.do` cu un UUID nou), la 15:23 UTC. Raspuns: HTTP 503,
  `text/html`, pagina de eroare a portii Akamai („An error occurred while processing your request”, referinta
  `#30.dda0d517.1796656986.e925da3`), iar `server-timing` spune `origin; dur=0`: poarta n-a primit nimic de la
  serverul bancii. Ca duminica. Nu s-a mai trimis nimic.
* Fara date de acces: radacina gazdei si calea `mpi_uat/` raspund 403, iar pagina consolei raspunde 403 cu o
  verificare anti-robot pentru browser (nu se ocoleste, iar in consola oricum nu intram noi). Ghidul nu cere nicaieri
  lista de adrese IP a serverului.
* Clientul Edinio a judecat raspunsul corect: „nu stim”, fara sa-l ia drept refuz al parolei si fara sa-l numere
  ca verificare neprimita. Gasit: mesajul catre comerciant purta entitatile HTML ale paginii („Reference&#32;&#35;30
  &#46;...”). Reparat (`plati/text-din-raspuns.ts`, vezi „Probele”); acum se citeste „Reference #30.dda0d517...”.
* Concluzie: mediul de test ING nu poate fi masurat de aici. De intrebat ING (adresa de suport tehnic din ghid)
  daca mediul de test functioneaza si daca cere ceva in plus. Pana atunci lista de mai jos ramane deschisa.

## Ce nu stim (se afla numai cu mediul de test al bancii ori cu un comerciant)

1. Ce stare are o plata dupa o rambursare partiala (2, 4 ori 7) si daca raspunsul extins poarta detaliile ei.
2. Daca `depositAmount` vine mereu si scade dupa o rambursare. Regula nu marcheaza pe nevazute: fara el, plata e
   „incasare necitita” si hotaraste comerciantul.
3. Codul, mesajul si statusul HTTP exacte pentru date de acces gresite si pentru un `orderId` necunoscut.
4. Daca trei parole gresite blocheaza si utilizatorul API (ghidul o spune despre consola) si daca o parola expirata
   raspunde altfel („trebuie schimbata”).
5. Daca serviciul extins e deschis pentru orice comerciant.
6. Daca utilizatorul de test comun asteapta numarul comenzii de la magazin ori il da banca.
7. Daca `formUrl` se poate refolosi in cele 10 minute, cum arata o sesiune expirata si cat tine sesiunea de fapt.
8. Daca starea 6 („respinsa”) e definitiva ori pagina mai lasa o incercare (de aceea trecerea 2 a cronului).
9. Cum intoarce banca omul in magazin: GET ori POST (ruta le primeste pe amandoua, cu 303).
10. Daca numele utilizatorului API e sensibil la litere mari si mici (socoteala il tine cu litere mici, poarta il
    compara exact; ghidul spune ca in consola campurile sunt sensibile).
11. Daca ING cere lista de adrese IP ale serverului.
12. Refuzul la plata (chargeback) nu e urmarit: ghidul nu arata cum se vede in raspunsul despre stare.

## Limite stiute (ramase asa, cu buna stiinta)

* O rambursare facuta din consola dupa cele 120 de zile de paza nu mai e aflata.
* O scriere prin vederea `store_settings` rescrie toate coloanele randului din ce a citit; de aceea intrerupatorul se
  scrie direct in tabelul privat, intr-o singura instructiune.
* O parola scrisa gresit pentru acelasi utilizator opreste platile chiar daca cea salvata mai era buna. Se vede, se
  repara pe loc, iar pagina spune: scrie o parola noua numai dupa ce ai schimbat-o la ING.
* Un refuz nelamurit al bancii la inregistrare opreste platile pe nedrept. Se vede (veste, pagina), se repara scriind
  datele din nou.
* Dupa deconectare, platile in drum si banii intorsi nu mai sunt aflati (de aici confirmarea).
* Cand limita de timp e depasita la o verificare, nu stim daca banca a judecat parola: se numara, dar nu opreste.
* O scriere prin vederea `store_settings` pornita cu o clipa inaintea intrerupatorului poate pune la loc configurarea
  veche, fara el; urmatorul refuz il pune din nou (cel mult o cerere refuzata in plus).
* Cu banca tacuta, clientul intors din pagina de plata asteapta cele 25 de secunde ale limitei de timp inainte sa
  ajunga pe pagina de confirmare.
* Pagina de confirmare a unei comenzi cu plata inca deschisa spune „Comanda plasata!” si „Total de plata”, fara sa
  arate ca plata nu s-a incheiat (pagina e comuna tuturor procesatorilor).
* Cursa pornirilor simultane, inchisa intai la ING WebPay, s-a inchis pe 08.12.2026 si la PayU, Viva si LibraPay
  (indexul pe plata in pregatire, recitirea dupa scriere), lansata odata cu ING WebPay.
* Vestile comune despre banii intorsi (`plati/banii-s-au-intors.ts`) sunt scrise fara diacritice, la toti procesatorii.
* Clientul bazei (postgrest-js 2.106) reincearca singur citirile cazute (503, 520, cadere de retea) de trei ori, cu
  pauze de 1, 2 si 4 secunde: o citire picata poate tine 7 secunde. E purtarea intregii platforme, nu a ING. Cu baza
  clatinata SI banca tacuta, intoarcerea se apropie de limita ei de 60 de secunde; ce nu apuca ea face cronul.
* Cronul raspunde 200 si cand randul de paza (trecerea 4) nu s-a putut citi: ramane numai avertismentul din jurnal.

## Inainte de primul magazin (pasii comerciantului, din ghid)

1. Contract ING WebPay si aprobarea site-ului de catre banca (ghidul cere pe site termenii, politica de returnare,
   datele firmei, siglele cardurilor). Datele de productie vin dupa aprobare.
2. Utilizatorul API pentru RON si parola lui, scrise in Integrari > ING WebPay, pe mediul potrivit.
3. Daca banca i-a configurat contul ca numarul comenzii sa vina de la magazin, alege „Îl dă magazinul”.
4. O plata de proba mica, dusa la capat, apoi intoarsa din consola: comanda trebuie sa treaca singura pe „Rambursată”.

## Lansarea (facuta pe 08.12.2026, lansarea unica)

Pasii 1 si 2, facuti; 3-5 raman pentru dupa urcare si pentru primul comerciant.

1. ⚠ Migratia **SE APLICA INAINTE DE DEPLOY**: `ingwebpay_config` e in aceleasi selecturi ca ceilalti procesatori
   (checkout, plasarea comenzii, Setari), iar o coloana lipsa rupe toata interogarea. Cu paza md5 si lista din
   `lansare-cu-migratie-lista-si-paza` (memoria).
2. Migratia se muta in `migrations/`, coloanele intra in schema de referinta si in `permisiuni-baza.ts`, fisierul iese
   din `IN_ASTEPTARE` (`scripts/verifica-tipuri-db.mjs`), tipurile se regenereaza, iar proba „migratia asteapta” din
   recensamant si randul in asteptare din `permisiuni-pe-functii.test.ts` se intorc pe dos (ca la PayU si Viva).
3. Dupa deploy: prima rulare a cronului raspunde 200; cardul ING WebPay apare in Integrari; pagina se deschide.
4. Se reverifica `securepay-uat.ing.ro` (pe 07.12.2026, o zi lucratoare, tot 503: vezi „Masuratoarea pe mediul de
   test”). Daca raspunde, se masoara lista „Ce nu stim” cu datele de test ale bancii. ⚠ Niciodata mai mult de o
   cerere cu date pe care banca le-a refuzat.
5. Inainte de bani reali: o plata reala mica la primul comerciant, cu el alaturi, apoi intoarsa din consola.

## Ce ramane de facut

* Masuratorile de la „Ce nu stim”, cand mediul de test al bancii raspunde (pe 07.12.2026, luni, tot 503; de
  intrebat ING daca mediul de test functioneaza).
* Curatarea bazei DEMO, impreuna cu proprietarul (vezi „Ramase pe DEMO”).
* Propuneri venite din proba UniCredit eGenius, de hotarat cu proprietarul (privesc cat de repede afla Edinio, nu
  regulile despre bani):
  - pauza unei plati deschise in prima ora: 7 minute in loc de 9. Pauza se socoteste de la scrierea randului, care
    vine DUPA intrebare; intr-o rulare inceata (banca raspunde greu) randul e scris la peste un minut de la pornire,
    iar rularea urmatoare, peste zece minute, l-ar gasi „abia intrebat”: o plata facuta pe pagina bancii ar ajunge
    pe comanda in douazeci de minute, nu in zece;
  - o plata incasata a carei intrebare a picat la trecerea 3 sa treaca in randul de paza peste 20 de minute, ca dupa
    o intrebare picata a pazei. Acum se socoteste „intrebata”, iar paza o reia abia la cadenta ei (3 ore);
  - raspunsul intarziat al bancii (cercetat pe 07.12.2026, citind codul): banii sunt paziti. Un raspuns despre alta
    stare decat cea la care s-a ajuns nu atinge banii (`laZi`), suma intoarsa nu scade niciodata
    (`intorsDupaCitire`), iar hotararea despre comanda se ia pe randul de dupa scriere. Raman doua urme de afisare,
    pana la intrebarea urmatoare: statusul ING din caseta poate da inapoi (de pilda din „Refunded” in „Deposited”),
    iar „nu stim cat s-a intors” poate fi inlocuit de suma dintr-un raspuns mai vechi. Propunere: paza de la eGenius
    (`raspunsulPoateFiMaiVechi`), care nu aplica deloc un raspuns ce poate fi mai vechi decat randul.
