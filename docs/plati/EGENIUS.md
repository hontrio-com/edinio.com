# UniCredit eGenius: evidenta integrarii (card online prin UniCredit Bank, pagina bancii, contul fiecarui magazin)

**Stare la 08.12.2026: LANSATA** (lansarea unica, la cererea proprietarului). Probata pe baza in memorie (821 de
probe), cap-coada pe baza DEMO cu un simulator al bancii (in browser si cu cereri directe), prin proba mutatiilor si
prin cele cinci porti. Migratia `migrations/2027-03-03-egenius.sql` e in productie (aplicata inaintea codului),
codul pe `main`. Ce s-a probat si ce nu: vezi „Probele”, „Proba cap-coada cu un simulator” si „Proba mutatiilor”.

⚠⚠ **Nu avem cont eGenius, nici de test.** Integrarea e scrisa dupa ghidul public al bancii si dupa referinta API de
acolo (versiunea 100). Masurata e o singura cerere: starea portii (`GET .../api/rest/version/100/information`, fara
autentificare) a raspuns 200, `OPERATING`, pe 07.12.2026. Tot ce e la „Ce nu stim” se afla abia cu un cont de test
(ID-ul incepe cu `TEST`) ori cu un comerciant. Inainte de bani reali: vezi „Lansarea” si „Inainte de primul magazin”.

Clientul alege „Card online (UniCredit eGenius)”, comanda se scrie neplatita, serverul porneste plata la banca
(`INITIATE_CHECKOUT`) si il trimite pe pagina-punte a Edinio, care incarca biblioteca bancii si deschide pagina de
plata. Ce s-a intamplat cu plata aflam NUMAI intreband banca (`RETRIEVE_ORDER`): la intoarcerea clientului, din cron,
la o reincercare, la o notificare a bancii (optionala, numai un semnal) si din butonul „Verifică la bancă” al
panoului. O plata incasata marcheaza comanda platita prin aceeasi regula ca la ceilalti procesatori
(`finalizeazaPlataComenzii`). Rambursarea e in API (`REFUND`) si pleaca din pagina comenzii, sub registrul de operatii
externe; incasarea (Capture) si eliberarea (Void) unei pre-autorizari se fac numai din Merchant Administration.

Codul: `src/lib/egenius/` (pure: `config`, `cerere`, `stari`, `panou`, `cuvinte`; retea: `client`; server: `server`,
`salvare`, `din-panou`, `reconciliere` (trecerile cronului), `intoarcere` (unde merge clientul intors), `punte` (ce
arata pagina-punte), `notificare` (primirea notificarii); `baza-de-proba` si `lumea-de-proba` sunt numai pentru
probe), rutele `src/app/api/egenius/start`, `plata/[plata]` (pagina-punte), `intoarcere/[plata]`,
`notificare/[plata]`, cronul `src/app/api/cron/egenius-reconciliere`, `src/lib/actions/egenius.actions.ts`, panoul
`features/egenius` (`EgeniusConfigClient.tsx`), caseta din pagina comenzii
(`components/dashboard/egenius/EgeniusComandaPanel.tsx`), ghidul `cum-conectezi-unicredit-egenius`.

⚠ Rutele sunt numai PORTI (plafonul pe adresa, id-ul din cale, secretul cronului, clientul de sistem, raspunsul). Ce
hotarasc sta in module fara Next (`reconciliere.ts`, `intoarcere.ts`, `punte.ts`, `notificare.ts`), ca sa poata fi
RULATE in probe. Notificarea e optionala, deci cronul si intoarcerea sunt drumul pe care o plata ajunge pe comanda.

---

## Care documentatie e cea buna

* Ghidul de integrare al bancii, `https://egenius.unicredit.ro/api/documentation/` (in romana), si referinta API de
  acolo, versiunea 100: **cea buna.** E „Mastercard Gateway” gazduit de banca, cu integrarea „Hosted Checkout”.
  Ghidul cere comerciantilor noi versiunea 100. Paginile se citesc in browser (continutul nu e in HTML-ul brut).
* ⚠ „UniCredit ePOS” e ALT produs: credit in rate, ca tbi. Plata cu cardul e eGenius.
* Linkurile de plata (`checkoutMode: "PAYMENT_LINK"`) sunt descrise in ghid, dar referinta acestei porti nu le are
  (nici in cerere, nici in raspuns). Nu ne bizuim pe ele.

⚠ **Datele de test ale bancii** (cardurile de test, datele de expirare care aleg raspunsul) sunt pe pagina „Carduri de
testare” a ghidului. Valorile NU se scriu in depozit si nu se repeta in discutii; se citesc din pagina la proba.

## Ce spune ghidul, pe scurt

* O singura gazda, `https://egenius.unicredit.ro`, pentru conturile de test si pentru cele reale. Contul de test are
  ID-ul `TEST<id>` si parola lui API; cererile lui merg la simulatoarele portii.
* Radacina: `/api/rest/version/100/merchant/<ID>`. Autentificare HTTP Basic: utilizatorul `merchant.<ID>`, parola API
  (generata de comerciant in Merchant Administration). Corp JSON, `Content-Type: application/json; charset=UTF-8`.
* Operatiile folosite:
  - `POST /session`, `INITIATE_CHECKOUT`: raspunde `session.id` si `successIndicator`;
  - `GET /order/<id>`, „Retrieve Order” (`RETRIEVE_ORDER`): comanda de la banca si TOATE tranzactiile ei, cu trei
    totaluri date mereu (`totalAuthorizedAmount`, `totalCapturedAmount`, `totalRefundedAmount`);
  - `PUT /order/<id>/transaction/<id tranzactie>`, `REFUND`: suma si moneda; id-ul tranzactiei il alegem noi;
  - `POST /paymentOptionsInquiry`: fara efecte; spune ce feluri de tranzactie ingaduie contul
    (`supportedPaymentOperations`: `PURCHASE`, `AUTHORIZE`).
* Operatii NEFOLOSITE: `CAPTURE`, `VOID`, `UPDATE_AUTHORIZATION`. Pre-autorizarea se incaseaza ori se elibereaza din
  Merchant Administration. ⚠ O autorizare tine banii blocati „in general 5-8 zile” (dupa banca clientului).
* Pagina de plata NU are o adresa data de banca: o deschide biblioteca ei, `.../static/checkout/checkout.min.js`, cu
  `Checkout.configure({ session: { id } })` si `Checkout.showPaymentPage()`. Biblioteca schimba adresa paginii
  (`location`) si nu trimite formulare.
* La intoarcere banca adauga `resultIndicator` in adresa; „reusit” = acelasi cu `successIndicator`. Ghidul spune sa se
  ceara apoi starea comenzii si sa se verifice suma.
* `interaction.timeout`: 600-1800 de secunde, „best effort” (o autentificare 3-D Secure inceputa nu se intrerupe).
* Notificarile Webhook: optionale, pornite de comerciant in Merchant Administration; adresa se poate da pe plata
  (`order.notificationUrl`, numai https). Secretul (generat de poarta) vine in antetul `X-Notification-Secret`; mai
  vin `X-Notification-ID` si `X-Notification-Attempt`. Livrare reusita = 200 repede; altfel cel mult 20 de reluari in
  trei zile. ⚠ Chiar ghidul: notificarile NU sunt pentru sisteme critice ori reconciliere.
* Idempotenta: o cerere identica retrimisa (acelasi id de comanda si acelasi id de tranzactie) nu se executa a doua
  oara; poarta intoarce raspunsul de atunci. Spus de doua ori in ghid, nemasurat de noi.
* ⚠ Orice camp trimis procesatorului de carduri e restrans la ISO-8859-1: numele magazinului si descrierea pleaca fara
  diacritice.
* Versiuni: v100 primeste schimbari compatibile fara versiune noua (campuri noi, operatii noi). O valoare noua intr-o
  lista din raspuns NU vine in v100. Codul trateaza oricum orice valoare necunoscuta drept „nu stim”.

## Ce e altfel decat la ING WebPay, si ce urmeaza de aici

1. **Pagina-punte.** Banca nu da adresa paginii de plata, deci clientul trece printr-o pagina a noastra
   (`/api/egenius/plata/<id-ul platii>`) care incarca biblioteca bancii. E ultima poarta dinaintea paginii bancii si
   se poate redeschide oricand (istoricul browserului, „inapoi”), deci se hotaraste din nou la fiecare deschidere.
2. **Notificarile exista, dar sunt numai un semnal.** Din notificare nu se crede nimic si corpul ei nu se citeste:
   pune semnul ca plata e de intrebat, apoi se intreaba banca. Fara notificari totul merge la fel, mai incet.
3. **Rambursarea e in API.** Pleaca din panou, sub registru, dupa ce banca spune cat a ramas de intors.
4. **Felul tranzactiei se alege din ce ingaduie contul.** `PURCHASE` (incasare directa, implicita) ori `AUTHORIZE`
   (pre-autorizare). Banca spune ce ingaduie la verificarea legaturii; un fel neingaduit nu se salveaza.
5. **Fara socoteala refuzurilor si fara confirmare la verificare.** La ING trei parole gresite blocheaza utilizatorul;
   ghidul eGenius nu spune asa ceva. Intrerupatorul opreste oricum orice cerere automata de la primul refuz.
6. **Un singur mediu pe gazda.** Testul si realul sunt pe aceeasi gazda, deci tacerile bancii se numara o data pe
   rulare (la ING, pe mediu).
7. **Contestatia (chargeback) se vede** in raspunsul bancii (`chargeback`, starile `DISPUTED`,
   `CHARGEBACK_PROCESSED`): se spune o data, prin regula comuna, si opreste marcarea automata si rambursarea din panou.

## Fluxul

1. **Pornirea** (`POST /api/egenius/start`, `pornestePlataEgenius`). Rafala pe IP (10 pe minut), apoi plafonul durabil
   pe comanda (8 pe ora), consumat abia dupa ce stim ca comanda exista. Garzi: comanda e a magazinului din cerere, are
   metoda eGenius, nu e platita, nu e anulata; configurarea e „gata” (pornita, cu ID si parola, cu datele de acces
   nerefuzate) si parola e in clar; totalul e un numar intreg pozitiv de bani.
2. **Platile mai vechi ale comenzii.** O plata incasata ori pre-autorizata (afara de cea din care s-au intors toti
   banii) trimite clientul la confirmare. O plata „creata” in ultimul minut opreste cu 409 (dublu clic). Apoi fiecare
   plata inca deschisa (cel mult patru, cele mai noi intai) se INTREABA la banca: platita ori pre-autorizata = la
   confirmare; ceva in curs la banca = 409, cel mult o ora de la pornirea ei; neplatita cu pagina inca vie, pe aceeasi
   suma si cu acelasi fel de tranzactie = pagina se refoloseste (aceeasi sesiune); fara raspuns = pagina vie se
   refoloseste, altfel 503, cel mult o zi de la pornirea ei. ⚠ Un refuz al datelor de acces opreste tot, pe loc.
   ⚠ Cat pagina bancii i-a spus clientului „reusit” iar banii nu se vad (o zi), nu se porneste alta plata (409).
3. **Plata noua.** Adresa de intoarcere a platformei se judeca INAINTE de orice scriere (una gresita opreste toate
   platile: 503, urma critica; `http` pe masina proprie e ingaduit numai in `next dev`). Randul se scrie INAINTEA
   apelului (`creata`); id-ul lui e `order.id` la banca si intra in adresele de intoarcere si de notificare, deci plata
   se poate intreba oricand, chiar daca raspunsul pornirii se pierde. Dupa `INITIATE_CHECKOUT`, sesiunea si
   `successIndicator` se scriu inainte ca omul sa fie trimis mai departe; daca scrierea pica, pornirea e refuzata.
   ⚠⚠ **Doua porniri sosite in aceeasi clipa nu ajung amandoua la banca** (lectia de la ING WebPay, 06.12.2026): (a)
   indexul unic `egenius_plati_in_pregatire_idx` ingaduie o singura plata `creata` pe comanda, deci a doua scriere cade
   (23505) si pornirea ei raspunde 409 „Plata se pregateste”; (b) dupa scriere, platile comenzii se recitesc, iar una
   nestiuta la prima citire opreste pornirea inainte de banca; (c) un rand `creata` mai vechi de un minut e al unei
   porniri moarte si se inchide inainte de scriere; daca nu se lasa inchis, pornirea se opreste.
4. **Cererea de pornire** (`corpulInitieriiEgenius`): felul tranzactiei, suma in lei (sir zecimal), `order.id` = id-ul
   platii noastre, `order.reference` = numarul comenzii, `order.description` „Comanda <numar> - <magazin>” (ASCII),
   `interaction.merchant.name` (ASCII, 1-40), `returnUrl` = `cancelUrl` = `timeoutUrl` = ruta noastra de intoarcere,
   `interaction.timeout` 1800, `displayControl` cu adresa de facturare si e-mailul ascunse. Fara date personale ale
   cumparatorului si fara `interaction.locale` (pagina ia limba browserului). `order.notificationUrl` pleaca numai
   cand magazinul are secretul notificarilor salvat, si numai pe https.
5. **Vitrina** primeste `{ redirectUrl }` = adresa paginii-punte si navigheaza acolo.
6. **Pagina-punte** (`GET /api/egenius/plata/<id>`, hotararea in `ceArataPunteaEgenius`). La fiecare deschidere se
   reia tot ce cere refolosirea din pornire: randul e deschis si pagina lui mai traieste, pagina bancii n-a spus deja
   „reusit”, comanda e tot neplatita, neanulata, cu aceeasi metoda si aceeasi suma, iar magazinul are datele cu care
   plata se poate intreba. Altfel omul merge la ruta de intoarcere, care intreaba banca. ⚠ O pagina redeschisa (plata
   mai veche de un minut ori cu ceva in curs) INTREABA intai banca: poate clientul a platit si a inchis fereastra. In
   browser: functiile pentru `data-error`, `data-cancel` si `data-timeout` sunt definite inaintea scriptului bancii si
   duc omul la ruta de intoarcere, cu un semnal care intra numai in istoric. Fara `data-complete`. La „inapoi” de pe
   pagina bancii nu se mai porneste singura (ramane butonul). Daca scriptul nu se incarca: buton de reincercare si
   legatura inapoi la comanda. Pagina e `no-store`, `noindex`, fara diacritice si fara niciun formular.
7. **Intoarcerea** (`GET` ori `POST /api/egenius/intoarcere/<id>`; hotararea in `undeMergeClientulIntorsDeLaEgenius`).
   Din adresa se citesc pe nume numai `resultIndicator` (pus de banca), `semnal` si `cauza` (puse de pagina-punte);
   nimic din ele nu e dovada. Ce a spus PAGINA se tine minte inaintea oricarei alte citiri (`succes_pagina_la`, cand
   `resultIndicator` e acelasi cu `successIndicator`, comparat in timp constant) si se foloseste numai in directia
   prudenta. Apoi se intreaba banca si se aplica raspunsul; omul e redirectat mereu cu 303, fara cache: platita,
   pre-autorizata ori in curs = pagina de confirmare; nimic platit si nimic in curs = randul se inchide pe loc (omul a
   plecat de pe pagina bancii) si omul ajunge pe pagina de esec, cu „Incearca din nou”. O comanda deja platita merge
   la confirmare fara nicio intrebare. Plata necunoscuta, magazin fara adresa ori comanda stearsa = pagina de inceput.
   ⚠ Cand BANCA nu spune nimic (nu raspunde, datele de acces s-au schimbat, raspuns neinteles) ori pagina a spus
   „reusit”, omul merge pe pagina de confirmare, nu pe cea de esec: unui om care poate tocmai a platit nu i se propune
   sa plateasca din nou. Cand pica citirea NOASTRA a comenzii ori a setarilor: pagina de esec, cu „Nu am putut
   verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.”
8. **Notificarea** (`POST /api/egenius/notificare/<id>`; hotararea in `notificare.ts`). Primita numai cu secretul
   notificarilor salvat ACUM de magazin, pentru ACELASI ID de comerciant ca al platii, comparat in timp constant.
   Fara secret salvat, cu alt ID, cu un secret nepotrivit ori pentru o plata necunoscuta: 401, acelasi raspuns (nu se
   afla daca plata exista). Corpul nu se citeste. Se scrie semnul (`notificata_la`), se raspunde 200, iar intrebarea
   la banca vine DUPA raspuns (`after`): banca asteapta doua secunde, o intrebare poate tine 25. Semnul nescris = 503
   (banca o trimite din nou). Daca intrebarea de dupa nu afla nimic, cronul intreaba plata la rularea urmatoare.
9. **Cronul** (`/api/cron/egenius-reconciliere`, din zece in zece minute, la minutele 1, 11, ...; trecerile sunt in
   `reconciliazaEgenius`). Sase treceri:
   1. platile cu semnul „de intrebat acum” (notificare, ori o rambursare din panou care nu se vede inca la banca): la
      fiecare rulare in prima ora a semnului, apoi din ora in ora o zi, apoi la sase ore, cel mult trei zile;
   2. platile deschise: la fiecare rulare cat pagina bancii mai poate fi folosita (75 de minute de la pornire), apoi
      din ora in ora o zi, la sase ore trei zile, apoi zilnic, cel mult 15 zile; o pre-autorizare din ora in ora in
      prima zi, apoi la sase ore. O plata deschisa NU iese din rand fara un raspuns al bancii;
   3. platile incasate ale caror comenzi au ramas neplatite (baza cazuta intre cele doua scrieri), 16 zile;
   4. platile despre care nu stim cat s-a intors (`intors_bani` NULL): la fiecare rulare in prima ora, din ora in ora
      o zi, la sase ore o saptamana, apoi raman pe seama pazei;
   5. platile inchise fara bani (expirate, respinse) se mai intreaba 26 de ore de la pornire: pagina poate fi inca
      deschisa la client, iar `platita` bate orice stare;
   6. paza banilor intorsi: toate platile incasate din ultimele 120 de zile, la 3 ore in primele doua zile, la 12 ore
      pana la 30 de zile, apoi zilnic. O intrebare picata nu inseamna „nimic intors”: se reia peste 20 de minute.
   Cel mult 50 de intrebari pe rulare la trecerile 1-5 (impartite 10 / 20 / 10 / 5 / 5, ce ramane liber se da in
   ordine) si 60 la paza. Un rand „creata” fara raspunsul bancii, mai vechi de doua ore, se inchide `eroare` (clientul
   n-a primit pagina). Dupa trei intrebari la rand fara raspuns, restul raman pentru rularea urmatoare (o singura
   socoteala: testul si realul sunt pe aceeasi gazda). Cand despre o plata deschisa nu s-a putut afla nimic de sase
   ore, comerciantul primeste o veste cu numerele comenzilor (cel mult o data pe zi). Ruta raspunde 200 cu socoteala
   rularii (`cercetate`, `intrebate`, `uitate`, `inchise`, `legate`, `pazite`, `intoarse`, `sarite`) ori 503
   `citire esuata`, cu urma critica, cand vreuna dintre citiri pica (si cea a pazei). Functia are 120 de secunde, din
   care trecerile pornesc intrebari noi numai in primele 80.
10. **Panoul**: caseta „Plăți UniCredit eGenius” din pagina comenzii arata fiecare incercare (cu Order ID, dupa care se
    cauta plata in Merchant Administration), ce a spus banca si ce e de facut. „Verifică la bancă” pune ACEEASI
    intrebare ca cronul si aplica raspunsul (cere `comenzi.editeaza`; cel mult 60 pe ora pe magazin).
11. **Rambursarea** (`ramburseazaPlataEgenius`). Plata care a platit comanda se rambureaza din caseta „Plată”
    („Rambursează banii prin UniCredit eGenius”); o plata in plus ori nelegata de comanda, din caseta platilor
    („Rambursează plata în plus” ori „Rambursează plata”). Amandoua cer `comenzi.anuleaza` si o confirmare pe pagina.
    Ordinea: poarta (`piedicaIntrebariiEgenius`), intrebarea la banca si aplicarea raspunsului, apoi: contestata = nu;
    „nu stim cat s-a intors” (o rambursare ori o anulare inca in curs) = nu; nimic ramas = nu; altfel `REFUND` pe tot
    ce a ramas, sub registru (`cuRegistru`). Id-ul tranzactiei e `edn-r-<n>`: cel mai mare numar al nostru din lista
    BANCII, plus unu, deci aceeasi cerere reluata pleaca sub acelasi id (idempotenta bancii, plus registrul). Starea
    comenzii nu se scrie de aici: dupa cerere se intreaba banca din nou si se aplica raspunsul, prin aceeasi regula ca
    o rambursare facuta din Merchant Administration. O rambursare partiala se face numai din Merchant Administration.

## Regulile banilor (`hotarasteBaniiEgenius`, pura, probata)

⚠⚠ Banii se citesc din TOTALURI (luat, blocat, intors), nu din `status` si nu din coduri. `status`, `result` si
codurile hotarasc numai daca MAI ASTEPTAM (ceva e in curs) ori INCHIDEM randul fara bani. Orice lucru neinteles ori
care se contrazice (o tranzactie reusita care poate lua bani, cu totaluri zero si fara nicio anulare) e `nelamurit`:
nimic nu se inchide, nimic nu se marcheaza, se intreaba din nou. Regulile se aplica numai cand banca spune ca plata
a intrat (`platita`) ori ca e pre-autorizata, si se reiau la FIECARE intrebare despre o plata intrata.

1. Suma se verifica de trei ori: ce spune banca despre comanda ei (moneda, suma) fata de ce am cerut; cat a CONFIRMAT
   banca (luat, ori blocat) fata de ce am cerut; ce am cerut fata de totalul comenzii de ACUM.
2. Plata dubla: comanda poarta deja id-ul ALTEI plati eGenius. Comanda nu se atinge, comerciantul afla ce plata sa
   intoarca. ⚠ „Dubla” numai cand se stie: o comanda marcata platita fara nicio plata eGenius legata primeste alta
   veste (`platita_altfel`).
3. Comanda anulata ori stearsa nu se marcheaza platita. Alta metoda de plata intre timp: la fel.
4. ⚠⚠ Banii intorsi nu mai incaseaza o comanda: orice ban intors, „nu stim cat” ori o contestatie opresc marcarea
   automata.
5. Incasarea partiala nu inchide comanda (o pre-autorizare incasata in parte din portal): hotaraste comerciantul.
6. Pre-autorizarea nu e plata: comanda ramane neplatita, comerciantul afla ca are de incasat (Capture) ori de eliberat
   (Void) din Merchant Administration; cand incaseaza, intrebarea urmatoare gaseste banii luati si regula se reia.
7. Banii intorsi ai platii care A INCASAT comanda trec prin regula comuna (`lib/plati/banii-s-au-intors.ts`): toti
   intorsi = comanda „rambursata”; o parte = comerciantul afla, comanda ramane platita. Banii intorsi ai unei plati in
   plus ori nelegate nu misca niciodata comanda. Contestatia trece prin aceeasi regula, cu `contestatie: true`: se
   spune o data, iar comanda nu se atinge (se poate castiga).
8. O plata nu se marcheaza din alta parte: `finalizeazaPlataComenzii` apare o singura data in tot modulul, in
   `faEfectul`, cu `egenius_order_id`.
9. Randul platii se scrie inaintea efectelor, cu starea si `updated_at` citite in `WHERE`; starea nu merge inapoi
   (`treceLaEgenius`; `platita` bate orice); un raspuns despre alta plata nu atinge nimic. Un refuz al cardului nu
   inchide randul cat pagina e la client: dupa un card refuzat se poate incerca altul pe aceeasi pagina.

## ⚠⚠ Datele de acces refuzate nu se mai trimit

Cazul de zi cu zi: comerciantul genereaza alta parola API in Merchant Administration si uita sa o scrie si in Edinio.

1. **Intrerupatorul** (`acces_refuzat_la`, in `egenius_config`). Dupa PRIMUL refuz al datelor salvate (un 401: la o
   plata pornita, la o intrebare, la „Verifică legătura”) nimic nu mai pleaca la banca cu ele: metoda dispare de la
   comanda (`egeniusGata`), orice intrebare e sarita (`piedicaIntrebariiEgenius`, singura regula, citita si de caseta
   platii), iar comerciantul afla o data. Il pune functia bazei `egenius_noteaza_refuz`, numai pe acelasi ID si pe
   aceeasi versiune a datelor (un refuz sosit tarziu nu opreste date tocmai inlocuite). Il ridica numai o parola
   scrisa de om si primita de banca.
2. **O verificare pleaca numai la cererea omului.** Salvarea trimite datele la banca numai cand omul a scris o parola;
   o salvare care schimba doar comutatoarele nu trimite nimic. Deschiderea paginii nu trimite nimic. „Verifică
   legătura” intreaba numai cu datele salvate si nu apare cand sunt refuzate. Cel mult 6 verificari pe ora pe magazin.
3. **Verificarea e `paymentOptionsInquiry`**, fara efecte: dovedeste datele si spune ce feluri de tranzactie ingaduie
   contul. Un fel ales si neingaduit nu se salveaza.
4. **O parola refuzata la salvare nu opreste datele salvate**: nu spune nimic despre parola de dinainte (la ING le
   oprea, fiindca ING blocheaza utilizatorul dupa trei parole gresite).
5. **Date neverificate se salveaza** cand banca nu raspunde la verificare: prima plata le incearca, iar un refuz pune
   intrerupatorul.
6. **Clasificarea e precauta** (`client.ts`). Numai un 401 e socotit refuzul datelor de acces. `INVALID_REQUEST` si
   `REQUEST_REJECTED` sunt refuzuri ale cererii; `SERVER_BUSY`, `SERVER_FAILED` si orice alt raspuns (5xx, HTML, alt
   JSON, tacere) = „nu stim”. De la un status care nu e 2xx se citeste numai un refuz, niciodata o plata facuta.

Proba `egenius-legat-peste-tot.test.ts` NUMARA drumurile spre banca: `initiazaPlataEgenius` o data,
`intreabaComandaEgenius` de doua ori si `ramburseazaLaEgenius` o data in `server.ts`, `verificaDateleDeAccesEgenius`
de doua ori in `salvare.ts`, si nicaieri altundeva. Un drum nou cade proba, pana trece si el prin intrerupator.

## Deconectarea

Sterge configurarea cu totul (ID, parola API, secretul notificarilor). ⚠ Taie drumul pe care se afla o plata: o plata
in drum nu mai ajunge pe comanda, banii intorsi din Merchant Administration nu mai sunt aflati, iar rambursarea din
panou nu mai merge. De aceea, cu plati in drum (aceleasi stari si aceeasi fereastra in care mai intreaba cronul),
deconectarea cere o confirmare care spune cate sunt; daca nu se pot numara, nu se sterge nimic.

## Securitatea

* Parola API si secretul notificarilor sunt secrete (`CAMPURI_SECRETE.egenius_config`): criptate in baza, mascate
  spre browser, scrise o data. Campurile din panou sunt `type="password"`, `autoComplete="new-password"`, fara
  `maxLength` (un text lipit prea lung nu se taie pe tacute; lungimea o judeca serverul).
* `egenius_plati`: scrie numai serverul; echipa magazinului citeste pe coloane date pe nume, fara `sesiune_id` (cu ea
  pagina de plata se poate deschide) si fara `indicator_succes`. Cele doua functii ale intrerupatorului sunt numai
  ale serverului (`service_role`), `security definer` cu `search_path` gol, si scriu direct in
  `privat.store_settings` (nu prin vedere, care rescrie toate coloanele randului).
* Fisierul „use server” (`egenius.actions.ts`) e numai poarta: sase actiuni, fiecare isi verifica omul. Salvarea,
  verificarea legaturii si deconectarea cer `integrari.administreaza`; lista platilor cere dreptul de a vedea comenzi;
  „Verifică la bancă” cere `comenzi.editeaza`, iar rambursarea `comenzi.anuleaza`, pe magazinul COMENZII. Id-ul platii
  venit din browser se cauta numai printre platile acelei comenzi a acelui magazin.
* Cererile spre banca: o singura functie cu `fetch`, fara redirectari urmate, cu limita de timp de 25 de secunde.
  Niciun antet cu numele platformei ori al omului. Urmele de eroare numesc campurile, nu valorile.
* Rutele publice (`start`, `plata`, `intoarcere`, `notificare`) sunt in lista portii MFA si in `exceptii-poarta.ts`.
  Plafoane pe adresa: pornirea 10 pe minut, pagina-punte 30, intoarcerea 60, notificarea 240.
* Pagina-punte incarca numai scriptul bancii, de pe gazda ei (`script-src` din politica generala ingaduie `https:`).
  Nu trimite formulare, deci `form-action` nu are nevoie de gazda bancii.

## Unde e legat (lista pe care o tine proba de recensamant)

Modelul metodelor (`payment-methods.ts`: tip, eticheta, „gata”, ruta de pornire, reducerea de card); secretul
(`integrari/secrete.ts`); selecturile de configurare (`order.actions.ts` in doua locuri, `store.actions.ts`,
`settings/page.tsx`, `pages/integrari-pagini.ts`); vitrina (`AlegereMetodaPlata.tsx` sigla, `confirm/page.tsx`
reincercarea); panoul (`features/page.tsx`, `features/egenius/page.tsx`, `EgeniusConfigClient.tsx`,
`IntegrationHeader.tsx`, `SettingsClient.tsx`, `setari-rezumate.ts`, `setari-sectiuni.ts`, `ghiduri-integrari.ts`,
`OrderDetailClient.tsx`, `EgeniusComandaPanel.tsx`); hartile despre bani (`billing/incasare.ts`, `cont/plata.ts`,
`orders/vanzare-confirmata.ts`, `email.ts`, `notice-notify.ts`, `baselinker/comanda-de-trimis.ts`,
`easysales/mapare-comanda.ts`); registrul (`operatii/registru.ts`); portile (`auth/poarta-mfa.ts`,
`acces/exceptii-poarta.ts`, `acces/permisiuni-pe-functii.json`, `echipa/etichete-jurnal.ts`); cronul (`vercel.json`,
paza din `revolut-banii-si-semnatura.test.ts`); site-ul (`website/integrari-catalog.ts`, `website/logos.ts`, ghidul
din `website/ajutor-categorii/plati-si-facturare.ts`); baza (migratia, `types/database.types.ts` scris de mana pana la
lansare, `scripts/verifica-tipuri-db.mjs`); documentele (`docs/README.md`, `REINCERCAREA-PLATII.md`, fisa asta).

⚠ Selectul Setarilor (`settings/page.tsx`) n-a avut `egenius_config` pana la scrierea probei de recensamant
(07.12.2026): la Metode de plata, UniCredit eGenius ar fi aparut „neconfigurat”. Reparat, iar proba il tine.

⚠ Textele care enumera procesatorii de card (Setari, easybill, Factureaza.ro, Facturis, ghidul public; noua randuri)
nu numeau UniCredit eGenius pana la proba din browser (07.12.2026); ghidul public nu numea nici ING WebPay, iar
textul reducerii de card numea numai Netopia, Stripe si BT iPay. Reparat; proba „orice text care enumera
procesatorii de card” din recensamant le tine pe toate.

## Probele

* `stari.test.ts` (82), `cerere-si-config.test.ts` (65), `client.test.ts` (41), `panou.test.ts` (66): regulile pure
  si clientul, cu raspunsuri facute dupa referinta (fiecare stare, fiecare cod, fiecare „nu stim”, contradictiile).
* `server.pornire.test.ts` (69), `server.stare.test.ts` (115), `server.rambursare.test.ts` (52), `salvare.test.ts`
  (42), `din-panou.test.ts` (38): pornirea, aplicarea starii, banii intorsi, contestatia, intrerupatorul, rambursarea
  sub registru, salvarea si caseta, pe o baza in memorie (`baza-de-proba.ts`, `lumea-de-proba.ts`) si cu banca
  inlocuita la nivel de `fetch`.
* `reconciliere.test.ts` (100), `intoarcere.test.ts` (17), `punte.test.ts` (34), `notificare.test.ts` (11): cronul,
  intoarcerea, pagina-punte si notificarea RULATE, nu doar citite: cine se intreaba si cand, ce se inchide si ce nu,
  plafoanele pe rulare, tacerile bancii, bugetul de timp, unde merge omul in fiecare caz, ce arata pagina.
* `src/app/api/egenius/portile-rutelor.test.ts` (32): manuitoarele celor cinci rute, chemate direct (plafoanele pe
  adresa, forma id-urilor, secretul cronului, antetele notificarii, raspunsurile).
* `egenius-legat-peste-tot.test.ts` (58): recensamantul (rute, secrete, migratie, un singur loc de marcare, drumurile
  spre banca numarate, cronul, pagina-punte, panoul, textele si orice text care enumera procesatorii de card; rutele
  raman numai porti, modulele raman fara Next).
* In afara modulului: `payment-methods.test.ts`, `plati/incercare-noua-de-plata.test.ts`,
  `revolut-banii-si-semnatura.test.ts`, `permisiuni-pe-functii.test.ts`, `citirile-nu-lasa-urma.test.ts`,
  `integrarile-in-jurnal.test.ts`, `website/integrari-catalog.test.ts`.
* ⚠ Actiunile din panou (`egenius.actions.ts`) raman pazite numai de recensamant: fisierul e „use server”, cu
  cookie-uri. Ce hotarasc ele sta in `salvare.ts` si in `din-panou.ts`, care sunt rulate.
* Probele eGenius singure, pe 07.12.2026 (dupa probele din browser): 821, toate trecute.
* **Portile** (07.12.2026, cu tot codul eGenius, ING WebPay si LibraPay in copia de lucru, serverul local oprit, una
  dupa alta): `npx tsc --noEmit` fara erori; `npm test` 15.763 de probe, niciuna cazuta, doua sarite (vechi, ale
  migratiei 74); `lint:prag` („Lintul nu a crescut”); `build:ci` reusit, cu cele patru rute, cronul si pagina din
  panou in lista; `tipuri-db` („Deriva nu a crescut”, cu `orders.egenius_order_id` in asteptare).
* **Portile, a doua oara** (07.12.2026, dupa `plati/text-din-raspuns.ts`, la fel, una dupa alta): `tsc` fara erori;
  `npm test` 15.773 de probe, niciuna cazuta, doua sarite; `lint:prag` („Lintul nu a crescut”); `build:ci` reusit;
  `tipuri-db` („Deriva nu a crescut”).

⚠ Probele pe baza in memorie nu dovedesc migratia, nici purtarea in browser. Pentru ele: sectiunea urmatoare.

## Proba cap-coada cu un simulator

**Facuta pe 07.12.2026**, pe baza DEMO (nu pe productie), cu serverul local (`next dev`) si cu un simulator al bancii
scris de noi dupa referinta, tinut in afara depozitului (in dosarul de lucru al sesiunii). In codul de productie nu
exista nicio portita de proba. Spre UniCredit n-a plecat niciun octet: jurnalul pazei de retea are numai cereri
intoarse spre simulator (103) si o singura cerere oprita, a probei pazei dinaintea pornirii; in browser, nicio cerere
spre gazda bancii.

Cum e facuta (de refolosit la urmatorul procesator cu pagina-punte):

* Serverul local asculta numai pe `127.0.0.2:3010`. Un preload CommonJS (`NODE_OPTIONS=--require=...`) inlocuieste
  `fetch`: cererile spre `egenius.unicredit.ro` merg la simulator (`127.0.0.1:8941`), orice alta gazda a bancii e
  oprita, si fiecare cerere intra in jurnal. ⚠ Varianta ESM (`--import`) a facut `next dev` sa raspunda 404 la rute:
  numai `--require`.
* Browserul umbla numai prin `localhost:3011`, un intermediar care pastreaza antetul `Host` si rescrie in pagina-punte
  numai adresa scriptului bancii (si `script-src`) spre simulator; fiecare rescriere intra in jurnal, iar o pagina care
  ar mai pomeni gazda bancii nu ajunge la browser. Pagina-punte nemodificata nu s-a deschis niciodata.
* Simulatorul tine comenzile, sesiunile si tranzactiile ca banca (totaluri, coduri, stari) si raspunde la
  `INITIATE_CHECKOUT`, `RETRIEVE_ORDER`, `REFUND` si `paymentOptionsInquiry`. Are o pagina de plata cu butoane (platit,
  refuzat, renunt, expirat, autentificare inceputa ori picata) si o consola pentru ce face comerciantul in Merchant
  Administration (Capture, Void, rambursare totala ori partiala, contestatie, o rambursare `PENDING` incheiata ori
  respinsa mai tarziu) si pentru purtarea bancii (tacere, 503, raspuns neinteles; la rambursare: aplicata fara
  raspuns, refuzata, `PENDING`, peste suma). Trimite notificari cu secretul bun ori cu unul gresit.
* Migratia s-a aplicat pe DEMO in cinci bucati (`egenius_1_setari` ... `egenius_5_registru`), dupa repetitia pe o baza
  goala (PGlite). Cele 15 amprente ale obiectelor (coloane, constrangeri, declansatoare, drepturi, functii, indexuri,
  reguli RLS, registrul, secretele) sunt aceleasi ca la repetitie. Inventarul bazei: 9553 -> 9644 de obiecte, 91
  adaugate (toate eGenius), 0 scoase, 4 schimbate (constrangerea registrului, `setari_permisiunile_coloanei`,
  `store_settings_upd`, vederea `store_settings`). `egenius_plati` da echipei SELECT pe 25 de coloane, fara
  `sesiune_id` si fara `indicator_succes`; `anon` nu are nimic.
* Paginile la 375 px s-au probat intr-un cadru (`iframe`) de 375 px: fereastra browserului nu se ingusteaza sub
  latimea ei minima.

Ce s-a probat (dupa fiecare: baza, caseta din pagina comenzii si vestile, citite):

1. Comanda din vitrina pana la plata (#1390): pagina-punte rescrisa, pagina simulatorului, „Comanda plasata!”,
   comanda platita; apoi „Verifică la bancă” si rambursarea din pagina comenzii: `REFUND` `edn-r-1`, comanda
   „Rambursată”, vestea catre comerciant si urma in jurnalul magazinului.
2. Card refuzat pe pagina, apoi platit pe aceeasi pagina; refuzat si intors in magazin = pagina de esec, iar
   „Incearca din nou” porneste o plata noua, care se plateste.
3. Renuntare pe pagina bancii = randul se inchide (`expirata`); reincercarea porneste alta sesiune.
4. Fereastra inchisa dupa plata: comanda se marcheaza din notificare (secretul bun); secret gresit ori plata
   necunoscuta = 401, acelasi raspuns.
5. Autentificare inceputa (`in_curs`, nimic inchis), autentificare picata (`respinsa`), pagina expirata.
6. Semnalele paginii-punte: fragmentul de eroare si renuntarea duc la intoarcere si la pagina de esec, cu reincercare.
7. Banca tacuta ori cu 503: la pornire = „Plata online nu poate fi pornita acum…” si randul `eroare` (la tacere, dupa
   26 de secunde); la intoarcere = pagina de confirmare neutra, nu cea de esec, iar cronul a marcat apoi comenzile
   platite.
8. Rambursari din Merchant Administration: partiala (comanda ramane platita, vestea spune cat), apoi restul (comanda
   „Rambursată”, o singura veste desi banca a trimis notificarea de doua ori).
9. Pre-autorizare: plata `preautorizata`, comanda neplatita, vestea „ai de incasat”, clientul vede „Comanda
   plasata!” fara reincercare; incasata (Capture) + notificare = comanda platita; eliberata (Void) = „Anulată la
   bancă”, comanda neplatita; incasata in parte = comanda NU se marcheaza, vestea „încasată doar în parte”.
10. Rambursarea din panou cand banca: o refuza (nu s-a intors nimic, mesajul o spune); o aplica si nu raspunde
    (panoul spune „nu stim”, al doilea clic e sigur si o lamureste); raspunde `PENDING`, apoi o incheie (comanda
    „Rambursată”) ori o respinge (comanda ramane platita, vestea explica; cererea din nou pleaca sub `edn-r-2`).
11. Deconectarea cu plati in drum: o plata facuta dupa deconectare ajunge pe confirmarea neutra, notificarea primeste
    401, o pornire noua 400, cronul nu intreaba nimic, pagina comenzii spune ca Edinio nu mai poate verifica plata;
    dupa reconectare, „Verifică la bancă” a marcat comanda platita.
12. Plata dubla oprita: o plata deschisa se refoloseste, iar una deja platita la banca e gasita la a doua pornire.
13. Comanda anulata in timpul platii: nu se marcheaza platita, comerciantul afla, rambursarea din caseta merge, starea
    comenzii nu se atinge.
14. Comanda modificata din panou in timpul platii (83,69 -> 52,49 lei, apoi platita suma veche): comanda NU se
    marcheaza platita, vestea „Suma plătită prin UniCredit eGenius diferă de comanda …”, caseta arata plata
    „nelegată de comandă”, cu motivul si cu butonul de rambursare.
15. Paginile panoului la 375 px.

La sfarsit, configurarea eGenius a magazinului de proba a fost DECONECTATA din panou (purta un ID si o parola
nascocite: fara simulator, o plata pornita de acolo ar fi trimis date nascocite la gazda bancii).

⚠ Ce NU e proba asta: o plata printr-un cont eGenius. Un simulator dovedeste ca doua parti scrise dupa ACEEASI
referinta se inteleg si ca regulile noastre despre bani se tin cap-coada, in browser si in baza; nu dovedeste ca
banca se poarta ca referinta.

## Ce au gasit probele (reparat)

* Recensamantul: selectul Setarilor nu citea `egenius_config` (vezi „Unde e legat”).
* Harta permisiunilor nu recunostea cerinta lui `comandaOmului` (era al doilea parametru); acum e primul.
* Proba mutatiilor: scapatele care aratau probe lipsa (nu greseli de cod) au primit probe noi, intre ele rotunjirea
  sumei in bani (o schimbare nepazita ar fi facut din 19,99 lei 1998 de bani), banii unei incasari partiale intorsi pe
  o comanda stearsa, anulata ori platita altfel, sumele cu prea multe zecimale, o adresa `http` ascunsa intr-una
  `https`, o parola ori un secret lung taiat, cele doua ramuri care dau inapoi contestatia, caseta si actiunile
  panoului. ⚠ Forma ADEVARATA a unui secret cifrat (masurata pe DEMO cu o valoare si o cheie nascocite): base64-ul se
  rupe pe randuri de 76 de caractere, deci are MEREU un rand nou. Probele foloseau o forma fara rand nou, care ascundea
  o mutatie; acum folosesc forma reala.
* Mesajul dintr-o pagina de eroare a unei porti din fata bancii purta entitatile HTML ale paginii (masurat la ING
  WebPay pe 07.12.2026: „Reference&#32;&#35;30&#46;...”). Acum textul vine din `plati/text-din-raspuns.ts`, comun cu
  ING WebPay: entitatile desfacute o data, fara etichete, nici cele scrise cu entitati. Probe cu pagina masurata
  (`client.test.ts`: pornirea, intrebarea, rambursarea) si 17 mutatii, toate prinse. PayU, TBI si Viva (in
  productie) au inca vechiul fragment: de hotarat cu proprietarul.
* O pornire cu corpul JSON `null` facea ruta sa arunce (500): reparat la eGenius si la ING WebPay, cu probe si
  mutatii. PayU, TBI, Viva, iPay, Klarna, Netopia si Revolut (in productie) il au inca: de hotarat cu proprietarul.
* Probele din browser:
  - textele care enumera procesatorii de card nu numeau UniCredit eGenius (vezi „Unde e legat”);
  - o pre-autorizare eliberata din portal aparea „Respinsă”; acum „Anulată la bancă”;
  - dupa o rambursare `PENDING` respinsa de banca, mesajul de dupa „Verifică la bancă” nu spunea nimic despre ea; acum
    spune ca nu s-a intors niciun ban si ca banii sunt tot la comerciant;
  - „clientul poate plăti comanda din nou” aparea si pe comenzi anulate, rambursate, sterse ori cu alta metoda, pe care
    pornirea le refuza; acum numai cand pornirea ar primi comanda (la fel la ING WebPay).

## Proba mutatiilor

Fiecare regula despre bani, despre datele de acces si despre porti se strica pe rand, cu cate o schimbare mica in cod
(o garda scoasa, o comparatie intoarsa, o constanta schimbata), iar probele se ruleaza de fiecare data. „Prinsa” =
cel putin o proba a cazut. „Scapata” = nu a cazut nimic. Uneltele si loturile stau in afara depozitului; dupa
fiecare mutatie fisierul se pune la loc si se compara octet cu octet cu copia de dinainte.

* **Runda 1** (07.12.2026), lot cu lot, fiecare cu probele modulului lui; scapatele au primit probe noi (ori s-au
  dovedit echivalente), apoi s-au rulat din nou:
  - serverul (`server.ts`, 259): 216 prinse; din 43 scapate, 40 prinse dupa probe noi, 3 echivalente;
  - cronul (`reconciliere.ts`, 274): 236 prinse; cele 38 scapate, prinse toate dupa probe noi; apoi cele cinci loturi
    din nou (273, fara trei dubluri): toate prinse;
  - pagina-punte, intoarcerea, notificarea, rutele si salvarea (197) si pornirea ING cu corpul `null` (2): 196 prinse;
    2 prinse dupa probe noi, 1 echivalenta;
  - modulele pure (`stari`, `cerere`, `client`, `config`; 527): 492 prinse si una iesita „stricata” (K046, judecata de
    mana: prinsa); din 34 scapate, 27 prinse dupa probe noi (4 le prindea deja suita intreaga), 7 echivalente;
  - panoul (`panou.ts`, 116): 106 prinse; 7 prinse dupa probe noi, 3 echivalente; plus 3 mutatii noi pe doua ramuri
    gasite nepazite in server (contestatia data inapoi cand pica marcarea „rambursata” ori recitirea comenzii), prinse;
  - caseta din pagina comenzii (`din-panou.ts`, 50): 45 prinse; 4 prinse dupa probe noi, 1 echivalenta;
  - actiunile panoului (`egenius.actions.ts`, 24, pazite numai de recensamant): 13 prinse; cele 11 scapate, prinse
    dupa probe noi in recensamant.
* **Mutatii de mana** pe reparatiile gasite in browser: enumerarile procesatorilor (3), eticheta „Anulată la bancă”
  (7), mesajul de dupa o rambursare respinsa (5), „poate plăti din nou” la eGenius si la ING WebPay (12): toate prinse.
* **Echivalente** (codul stricat se poarta la fel; nicio proba nu le poate deosebi):
  - V217, V242: vestea contestatiei nu poate intoarce esec (ramura contestatiei din regula comuna nu cade);
  - V289: cu `inainte.stare = "platita"`, citirea spune oricum „platita”;
  - U008: pagina-punte cu un „?” gol in adresa: nicio cerere reala nu deosebeste cele doua forme (masurat);
  - S028: `expirata` si `respinsa` au acelasi rang, iar starile deschise unul mai mic;
  - S330: o suma lipsa de la banca opreste deja prin comparatia cu suma ceruta;
  - Q013: descrierea are cel mult 111 caractere, deci taierea la 127 nu se atinge;
  - K044: toti cei patru apelanti ai lui `trimite` pun ei `necunoscut`;
  - K050: un raspuns cu status sub 200 nu se poate construi;
  - K116: `deAcces` vine numai cu codul `HTTP_401`;
  - G102: un ID gol e refuzat inainte, de `gresealaConfigEgenius`;
  - PA049: randurile `eroare` n-au niciodata `sesiune_id`;
  - PA074: baza primeste numai `mediu` `test` ori `live` (constrangere);
  - PA085: `rambursare_lamurita` se scrie numai cu rezultatul `SUCCESS` ori `FAILURE`;
  - DP011: id-urile vin din randurile noastre (Postgres le scrie cu litere mici), iar filtrele pe magazin si comanda
    raman.
* **Runda finala** (07.12.2026, dupa porti, pe codul de acum): toate cele 30 de loturi, 1.445 de mutatii. 1.424
  prinse; K046 iesita „stricata” (trei probe numite au cazut, iar semnul de stricare vine dintr-un `SyntaxError`
  aruncat de `JSON.parse` in proba), deci prinsa, ca in runda 1; 19 scapate fata de probele lotului lor; V299
  „blocata” (mai jos). Niciun fisier ramas stricat: cele 19 fisiere atinse, comparate octet cu octet cu copiile.
  - Pe parti (mutatii / scapate): serverul 254 / 3; cronul 273 / 0; pagina-punte 72 / 0; intoarcerea 24 / 0;
    notificarea 19 / 0; rutele 31 / 1; pornirea ING 2 / 0; salvarea 51 / 0; starile 252 / 5; cererea 65 / 1;
    clientul 103 / 4; configurarea 107 / 1; panoul 115 / 3; caseta 50 / 1; actiunile 24 / 0; trei mutatii rescrise
    pe codul nou (F280, F281, F060) 3 / 0.
  - Din cele 19 scapate: cele 15 echivalente de mai sus, plus K137, S005, S160 si S161, care scapa numai fata de
    probele modulului lor (lotul ruleaza `client.test.ts`, respectiv `stari.test.ts`). Rulate apoi pe toate probele
    eGenius (16 fisiere, 845 de probe), sunt prinse toate patru, de probe numite (4, 3, 1 si 6 cazute), ca in runda 1.
  - V299 („registrul nu mai opreste nimic”: cheia rambursarii facuta noua la fiecare apasare): probele serverului nu
    s-au terminat in cinci minute, deci mutatia e vazuta (suita nu trece). A doua rulare, ca sa se vada care proba
    nu se termina, a umplut memoria calculatorului (un proces de proba trecuse de 3 GB si crestea) si a fost oprita
    de sistem; fisierul s-a pus la loc din copie (comparat octet cu octet), iar procesele ramase au fost oprite.
    Fara mutatie, aceleasi probe trec. De unde vine cresterea nu se stie inca: in codul eGenius, in registrul comun
    si in lumea de proba nu e nicio bucla `while`, `do` ori `for (;;)`, iar in server, client, registru si lumea de
    proba nicio functie nu se cheama singura. Ramane de aflat, cu memoria plafonata (vezi „Ce ramane de facut”).
* **Mutatiile de mana**, din nou dupa porti: enumerarile procesatorilor (3), eticheta „Anulată la bancă” (7), mesajul
  de dupa o rambursare respinsa (5), „poate plăti din nou” la eGenius si la ING WebPay (12), citirile de la inceput
  ale cronului ING (3): toate 30 prinse.

⚠ Ce NU dovedeste proba mutatiilor: ca regulile sunt cele bune, nici ca banca se poarta ca referinta. Dovedeste numai
ca regulile scrise sunt pazite de probe.

## Ce nu stim (se afla numai cu un cont de test ori cu un comerciant)

1. ⚠⚠ Cum raspunde `RETRIEVE_ORDER` pentru o comanda la care clientul n-a incercat nicio plata. Citim un
   `INVALID_REQUEST` drept „comanda negasita”. Daca e gresit, randurile neplatite raman deschise si intrebate pana la
   15 zile (zgomotos, fara paguba de bani). Primul lucru de masurat.
2. Codul si forma raspunsului la date de acces gresite (presupus 401, cum raspunde autentificarea Basic).
3. Daca poarta blocheaza contul dupa mai multe parole gresite (ghidul nu spune).
4. Forma minima primita de `paymentOptionsInquiry` si daca `supportedPaymentOperations` vine mereu.
5. Daca `order.notificationUrl` merge numai cu notificarile pornite in portal (referinta spune ca trebuie pornite) si
   daca Merchant Administration cere si o adresa globala.
6. Idempotenta rambursarii retrimise cu acelasi id de tranzactie (ghidul o spune; registrul e a doua paza).
7. De cand numara banca cele 30 de minute ale paginii (de la pornire ori de la deschidere) si daca o sesiune la care
   s-a renuntat mai primeste o plata (de aceea randul inchis se mai intreaba o zi).
8. Cum se vad in raspuns o rambursare partiala, o anulare (Void), o contestatie si `EXCESSIVELY_REFUNDED`.
9. Ce face biblioteca bancii cu o sesiune expirata (`data-error` ori `data-timeout`) si adresa exacta a paginii de
   plata (nu ne bizuim pe ea).
10. Daca lipsa `interaction.locale` lasa pagina in romana pentru un browser in romana.
11. Daca cererile autentificate sunt primite pe versiunea 100 (starea portii pe v100 a raspuns).
12. Daca banca cere lista de adrese IP ale serverului.
13. Daca linkurile de plata se pot porni la UniCredit (ar simplifica fluxul).

## Limite stiute (ramase asa, cu buna stiinta)

* O rambursare facuta din Merchant Administration dupa cele 120 de zile de paza nu mai e aflata.
* Dupa deconectare, platile in drum si banii intorsi nu mai sunt aflati (de aici confirmarea).
* Capture, Void si rambursarea partiala nu se fac din Edinio, ci din Merchant Administration (Edinio afla singur ce
  s-a facut acolo).
* O scriere prin vederea `store_settings` pornita cu o clipa inaintea intrerupatorului poate pune la loc configurarea
  veche, fara el; urmatorul refuz il pune din nou (cel mult o cerere refuzata in plus).
* Cu banca tacuta, clientul intors din pagina de plata asteapta cele 25 de secunde ale limitei de timp inainte sa
  ajunga pe pagina de confirmare.
* Pagina de confirmare a unei comenzi cu plata inca deschisa spune „Comanda plasata!” si „Total de plata”, fara sa
  arate ca plata nu s-a incheiat (pagina e comuna tuturor procesatorilor).
* ⚠ Cursa pornirilor simultane e inchisa la ING WebPay si la eGenius. PayU si Viva (in productie) si LibraPay (in
  asteptare) au aceeasi forma de cod fara index pe plata in pregatire. De hotarat cu proprietarul.
* Vestile comune despre banii intorsi (`plati/banii-s-au-intors.ts`) sunt scrise fara diacritice, la toti procesatorii.
* O rambursare raspunsa `PENDING` si respinsa apoi de banca ramane „reusit” in registrul operatiilor externe (cererea a
  fost primita). Adevarul despre bani il dau totalurile bancii: caseta, mesajul de dupa „Verifică la bancă” si vestea
  spun ca nu s-a intors nimic, iar rambursarea se poate cere din nou (sub urmatorul `edn-r-<n>`).
* Dialogurile de anulare si de modificare a comenzii nu pomenesc o plata cu cardul aflata in drum. O plata facuta dupa
  aceea nu se leaga de comanda: vestea si caseta spun de ce, cu butonul de rambursare (probat in browser). Propunere
  pentru proprietar: un rand de avertisment in cele doua dialoguri.
* Clientul bazei (postgrest-js) reincearca singur citirile cazute, cu pauze: o citire picata poate tine cateva
  secunde. E purtarea intregii platforme.

## Inainte de primul magazin (pasii comerciantului, din ghid)

1. Contract eGenius cu UniCredit Bank. Banca da contul de test (ID cu `TEST`) si, dupa aprobare, contul real.
2. Parola API generata in Merchant Administration pentru fiecare ID, scrisa in Integrari > UniCredit eGenius.
3. Optional: notificarile Webhook pornite in Merchant Administration si secretul lor scris in Edinio.
4. O plata de proba cu ID-ul de test si un card de test din ghid, dusa la capat, apoi rambursata din pagina comenzii:
   comanda trebuie sa treaca singura pe „Rambursată”.
5. La trecerea pe ID-ul real: alta parola API (si alt secret al notificarilor). Ghidul cere apoi cateva plati reale
   de proba, cu un card real.

## Lansarea (facuta pe 08.12.2026, lansarea unica)

Pasii 1 si 2, facuti; 3-5 raman pentru dupa urcare si pentru primul comerciant.

1. ⚠ Migratia **SE APLICA INAINTE DE DEPLOY**: `egenius_config` e in aceleasi selecturi ca ceilalti procesatori
   (checkout, plasarea comenzii, Setari), iar o coloana lipsa rupe toata interogarea. Cu paza md5 si lista din
   `lansare-cu-migratie-lista-si-paza` (memoria).
2. Migratia se muta in `migrations/`, coloanele intra in schema de referinta si in `permisiuni-baza.ts`, fisierul iese
   din `IN_ASTEPTARE` (`scripts/verifica-tipuri-db.mjs`), tipurile se regenereaza, iar proba „migratia asteapta” din
   recensamant si randul in asteptare din `permisiuni-pe-functii.test.ts` se intorc pe dos (ca la PayU si Viva).
3. Dupa deploy: prima rulare a cronului raspunde 200; cardul UniCredit eGenius apare in Integrari; pagina se deschide;
   ruta notificarii raspunde 401 fara secret.
4. Cu un cont de test de la banca: masuratorile de la „Ce nu stim”, incepand cu „comanda negasita” si cu 401.
5. Inainte de bani reali: o plata reala mica la primul comerciant, cu el alaturi, apoi intoarsa din panou.

## Ramase pe DEMO (de curatat impreuna cu proprietarul, nu singur)

* Comenzile de proba #1390 si #PEGN01-#PEGN24 ale magazinului de proba, cu cele 26 de plati din `egenius_plati`, cele
  8 randuri ale lor din `operatii_externe`, vestile, intrarile din jurnalul magazinului, urmele de eroare si randurile
  de plafon. Trei plati au ramas „in drum” (deschise ori pre-autorizate).
* Intrarile de migratie `egenius_1_setari` ... `egenius_5_registru` si obiectele lor: raman (au intrat si in productie
  pe 08.12.2026, dintr-un singur fisier) si pleaca
  odata cu baza DEMO.
* Configurarea eGenius a magazinului: DECONECTATA la sfarsitul probei (vezi mai sus).

## Ce ramane de facut

* Masuratorile de la „Ce nu stim”, cu un cont de test.
* Curatarea bazei DEMO, impreuna cu proprietarul (vezi „Ramase pe DEMO”).
* V299 (proba mutatiilor): de aflat, cu memoria fiecarui proces de proba plafonata (`--max-old-space-size`), care
  proba a serverului nu se termina si de ce. Daca vine din codul de productie (o asteptare ori o reincercare fara
  capat), se repara; daca vine din lumea de proba, proba se face sa cada repede, nu sa se blocheze.
* De hotarat cu proprietarul: avertismentul din dialogurile de anulare si de modificare a comenzii; paza corpului
  `null` la pornirea procesatorilor din productie; inchiderea cursei pornirilor simultane la PayU, Viva si LibraPay.
