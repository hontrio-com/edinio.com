# Viva.com: evidenta integrarii (card online, Smart Checkout, contul fiecarui magazin)

**Stare la 05.12.2026: LANSATA** (construita si probata cap-coada pe mediul demo Viva, apoi urcata in aceeasi zi, la
cererea proprietarului). Migratia `migrations/2027-02-28-viva.sql` e in productie, codul pe `main`; pe baza DEMO e
aplicata la fel. S-a aplicat DUPA migratia PayU (`2027-02-26-payu.sql`): adauga furnizorul `viva` in registrul de
operatii pornind de la forma care il are deja pe `payu`, si se opreste singura daca n-o gaseste. ⚠ Notificarile REALE
ale Viva sunt inca NEPROBATE si niciun magazin n-a incasat bani reali prin ea: vezi „Lansarea”. Proba cu contul demo
al proprietarului: mai jos, la „Proba cap-coada”.

Clientul alege „Card online (Viva)”, comanda se scrie neplatita, iar el e trimis pe pagina Smart Checkout a Viva
(card, Apple Pay, Google Pay, ce are contul pornit). Starea platii se CITESTE din API-ul Viva, cu cheile magazinului,
pe trei drumuri: intoarcerea clientului, notificarile comerciantului si cronul `viva-reconciliere`. O plata incasata
marcheaza comanda platita prin aceeasi regula ca la ceilalti procesatori (`finalizeazaPlataComenzii`). Rambursarea se
porneste din pagina comenzii.

Codul: `src/lib/viva/` (pure: `config`, `cerere`, `stari`; server: `client`, `server`), `src/app/api/viva/start`,
`src/app/api/viva/intoarcere/[rezultat]`, `src/app/api/viva/notificare/[magazin]`,
`src/app/api/cron/viva-reconciliere`, `src/lib/actions/viva.actions.ts`, panoul `features/viva`
(`VivaConfigClient.tsx`), caseta din pagina comenzii (`components/dashboard/viva/VivaComandaPanel.tsx`).

---

## Ce varianta s-a ales

Viva are doua feluri de a lucra cu o platforma:

* **Programul ISV** (conturi conectate): comerciantul se inroleaza printr-un link, platforma creeaza platile in numele
  lui (`/checkout/v2/isv/orders`), isi poate lua un comision (`isvAmount`) si are o singura adresa de notificari
  pentru toti. Cere acord-cadru cu Viva, aprobare de la vanzari si chei de reseller emise la cerere.
* **Contul fiecarui magazin** („varianta B”): comerciantul isi deschide singur contul Viva si isi pune cheile in
  Edinio, ca la PayU.

Proprietarul a ales **varianta B** (05.12.2026). Urmarile ei, vizibile peste tot in cod: patru date de acces pe
magazin, o „sursa de plata” creata de Edinio in contul comerciantului, iar notificarile le porneste comerciantul in
contul lui (Viva nu le lasa create prin API decat platformelor ISV), deci sunt OPTIONALE. De aceea cronul e drumul
principal, nu rezerva.

## Sursele, citite cap la cap (05.12.2026)

* `https://developer.viva.com/` (se citeste doar din Chrome; cititorul web primeste timeout): Smart Checkout,
  „Create payment order”, „Retrieve transaction”, „Cancel payment order”, „Cancel transaction” (rambursare si
  anulare), „Payment sources”, „Webhooks” (cheia de verificare, evenimentele, reincercarile), „Test cards and
  environments”, codurile de raspuns (`eventId`), programul ISV (pentru alegerea variantei).
* Ce cere chiar documentatia lor despre notificari: „before updating a transaction's status on your system, you
  SHOULD always retrieve its details from Viva”. Notificarile nu sunt semnate.

## Masurat pe contul demo al proprietarului (05.12.2026)

1. **Tokenul**: `POST demo-accounts.vivapayments.com/connect/token`, Basic `client_id:client_secret`, formular
   `grant_type=client_credentials`. Raspuns `{access_token, expires_in: 3600, token_type: "Bearer", scope}`.
2. **Basic** (`merchant_id:api_key`): `GET /api/messages/config/token` da `{Key}` (40 de caractere, cheia cu care
   adresa noastra raspunde la verificarea notificarilor); `GET /api/wallets` arata portofelul in `CurrencyCode: "946"`
   (lei).
3. **Comanda de plata**: `POST /checkout/v2/orders` (Bearer) intoarce `{"orderCode":2707049885171471}`, un NUMAR de
   16 cifre in JSON. Unele depasesc `Number.MAX_SAFE_INTEGER`, deci codul se pune intre ghilimele INAINTE de
   `JSON.parse` (`jsonVivaSigur`) si se tine peste tot ca text.
4. **Starea**: `GET /checkout/v2/transactions?orderCode=` (Bearer) da intr-un singur apel `stateId` al comenzii
   (0 deschisa, 1 expirata, 2 anulata, 3 platita) si tranzactiile ei, fiecare cu `statusId` (F reusita, E esuata,
   A in curs, X anulata de comerciant, R rambursata, M* contestatie). Sumele vin in LEI cu zecimale (109.5), nu in bani.
5. **Cardul refuzat lasa comanda deschisa** (`stateId` 0, tranzactie E, `eventId` 10006 pe adresa de intoarcere):
   clientul poate reincerca pe aceeasi pagina.
6. **Rambursarea e o tranzactie NOUA, negativa**: dupa anularea integrala din aceeasi zi, plata de +109,5 trece pe
   `X` (tip 5), apare una de -109,5 cu `F` (tip 7, „CardVoid”), iar comanda RAMANE `stateId` 3. De aceea „a incasat” se
   judeca dupa tranzactie, nu dupa starea comenzii.
7. ⚠⚠ **`DELETE /api/transactions/{id}?amount=` raspunde HTTP 200 si la REFUZ**: `{Success: false, StatusId: "E",
   ErrorCode: 452, ErrorText: "PaymentsInsufficientFundsForReversal"}`. Raspunsul se judeca dupa `Success`.
8. ⚠⚠ **Cheia lor de idempotenta REDA si refuzul**: aceeasi `idempotencyKey`, a doua oara, intoarce exact acelasi
   raspuns. Dupa un refuz, o noua incercare cere o cheie NOUA (`edn-<plata>-<n>`, numarul rezervat in istoric).
9. **Anularea integrala din aceeasi zi merge fara sold**; cea PARTIALA a cerut sold in portofel (452, repetat si la
   proba de dupa-amiaza). Rambursarile se platesc din soldul contului Viva.
10. **Inchiderea comenzii**: `DELETE /api/orders/{cod}` (Basic) da `{Success: true}` si trece comanda pe `stateId` 2;
    la fel raspunde si pe o comanda deja expirata ori anulata. Pe o pagina inchisa, Viva arata „Tranzacția a fost
    anulată”; o incercare de plata se opreste pe pagina LOR de esec (`/web2/fail`), fara intoarcere la magazin si fara
    tranzactie.
11. **Sursa de plata** (`POST /api/sources`, Basic): domeniul `localhost` e refuzat (400, cu ori fara port);
    `127.0.0.1:3010` si domeniile obisnuite trec (200, corp gol). Un cod deja folosit in cont raspunde 409.
12. **Intoarcerea**: Viva adauga `t` (tranzactia), `s` (codul comenzii), `lang`, `eventId`, `eci`
    (`.../succes?t=…&s=…&lang=ro-RO&eventId=0&eci=1`).
13. **API Key-ul nu e alfanumeric**: cel din contul de proba are semne si doar cateva caractere. La salvare se cere
    numai „fara spatii”.
14. Pagina de plata arata descrierea („Comanda 1369 - CASA LUMEN SRL”), suma in lei, emailul si numele precompletate,
    in romana (`requestLang: "ro-RO"`). Simulatorul 3-D Secure al mediului demo functioneaza.

**Ce NU s-a atins:** mediul real Viva (`www.vivapayments.com`, `api.vivapayments.com`). Nicio cerere.

---

## Fluxul

1. **Configurarea** (`salveazaConfigViva`): datele de acces se verifica LA SALVARE, la Viva (un token SI cheia
   notificarilor, adica ambele perechi de chei). Un refuz dovedit opreste salvarea; o retea cazuta nu (se salveaza si se
   spune). Apoi Edinio creeaza singur **sursa de plata** in contul comerciantului (cod de patru cifre, domeniul
   platformei, caile `api/viva/intoarcere/succes` si `.../esec`) si tine minte cheia notificarilor. Sursa se face din nou
   cand se schimba contul, mediul ori domeniul.
2. **Formularul** (comanda rapida `OrderModal.tsx` si cosul `checkout-core.ts`) arata Viva numai cand e gata
   (`vivaGata`): pornita, cu toate cele patru date SI cu sursa creata pentru contul si mediul de acum. Fara sursa, Viva
   ar intoarce clientul pe adresele sursei implicite a contului, nu pe ale noastre. Reducerea pentru plata cu cardul se
   aplica si la Viva.
3. **`/api/viva/start`** (`pornestePlataViva`): 10 cereri pe minut de pe un IP, 8 pe ora pe o comanda (limita
   durabila, consumata dupa ce stim ca exista comanda). Randul `viva_plati` („creata”) se scrie INAINTEA apelului.
   Cererea: suma in bani, `currencyCode: "946"` pus pe fata, `sourceCode`, descrierea, cumparatorul, limba, tara,
   `paymentTimeout` 1800 s. Reusita: „trimisa”, cu codul comenzii Viva si valabilitate 30 de minute; daca scrierea asta
   cade, raspunsul e 503, clientul NU e trimis la Viva, iar comanda Viva ramasa se anuleaza.
   * O plata deschisa, pe acelasi mediu, cont si suma, cu mai mult de 3 minute ramase, se reverifica la Viva si se
     REFOLOSESTE: dublul clic, intoarcerea din pagina lor si „Incearca din nou” nu fac a doua plata.
   * Alta „creata” in ultimele 60 s (o pornire in zbor): 409 „Plata se pregateste”.
   * ⚠⚠ Doua porniri sosite DEODATA nu ajung amandoua la Viva (08.12.2026, lansat): vezi „Reparatiile din
     08.12.2026”, mai jos.
   * Plata deja incasata: clientul merge la confirmare (ori 409). ⚠ Afara de plata din care s-au intors TOTI banii:
     ea nu mai opreste o plata noua (clientul caruia comerciantul i-a intors banii poate plati din nou comanda).
   * ⚠ O pagina INLOCUITA (alta suma dupa o editare a comenzii, ori prea aproape de expirare) se INCHIDE la Viva, o
     singura data (`anulare_ceruta_la`): altfel ar ramane platibila intr-o alta fila.
   * Datele de acces respinse ori un cont fara lei: plata „eroare”, mesaj pentru cumparator fara diacritice, iar
     comerciantul afla (o data la 6 ore).
4. **Intoarcerea** (`/api/viva/intoarcere/<succes|esec>`): adresa nu e dovada. Se citeste starea la Viva dupa codul
   comenzii, se aplica, apoi clientul ajunge pe confirmarea magazinului, reusita sau esuata (cu motivul refuzului dupa
   `eventId`, fara diacritice). O comanda deja platita sare peste citire numai daca si plata ASTA e deja scrisa
   platita; altfel se citeste (asa se afla pe loc plata dubla), iar omul vede oricum confirmarea.
5. **Notificarile** (`/api/viva/notificare/<magazin>`, o adresa pe magazin, pusa de comerciant in contul lui la
   Settings > API Access > Webhooks, pentru 1796 plata reusita, 1798 plata refuzata, 1797 rambursare ori anulare):
   * GET: verificarea adresei, raspunde `{"Key": "<cheia contului>"}`; nu scrie nimic.
   * POST: 240 pe minut de pe un IP, corp de cel mult 256 KB. ⚠⚠ Din corp NU se crede nimic: se iau doar codul
     comenzii ori tranzactia, ca sa stim CE sa intrebam; starea si suma se citesc din API. O notificare falsa costa o
     citire, nu o plata.
   * Raspunsuri: 200 aplicata, repetata ori nu e a noastra; 400 necitibila; 404 magazin necunoscut ori fara Viva; 503
     baza ori Viva n-au raspuns (Viva reia din ora in ora, de 24 de ori).
6. **Cronul `viva-reconciliere`** (minutele 6, 16, 26, … 56), patru treceri:
   * inchide la Viva platile deschise ale comenzilor anulate, rambursate ori sterse (o data; daca nu reuseste,
     comerciantul afla);
   * intreaba Viva de platile deschise: la fiecare rulare in primele doua ore (cu 4 minute de liniste dupa ultima
     atingere), apoi la 3 ore, cel mult 15 zile; o „creata” fara raspuns mai veche de 2 ore trece pe „eroare”;
   * reia platile incasate ale comenzilor ramase neplatite (7 zile de la pornirea platii, la 15 minute in prima zi,
     apoi la 3 ore); candidatele se aleg in baza (`orders!inner` cu filtre); o plata intoarsa toata nu se mai
     intreaba (nu mai poate incasa comanda);
   * paza banilor intorsi: TOATE platile incasate din ultimele 120 de zile, pe rand dupa `interogata_la` (cea mai de
     demult intrebata intai), 60 pe rulare, cel mult o data la 3 ore pe plata, incepand la 30 de minute de la pornire.
     O plata intoarsa toata IESE DIN RAND de tot, fara apel la Viva (nu mai are ce afla; altfel ar ocupa un loc la
     fiecare trei ore, 120 de zile); una care nu se poate intreba (magazin deconectat, alt cont) ori la care Viva n-a
     raspuns trece la coada, ca sa nu blocheze capul randului. `interogata_la` e deci LOCUL DIN RAND (poate fi si in
     viitor), nu doar „cand am intrebat ultima oara”; il citesc numai cronurile.
7. **Rambursarea** din pagina comenzii (`rambourseazaPrinViva`, cere `comenzi.anuleaza`): se citeste INTAI la Viva ce
   s-a intors deja si se trimite doar restul; daca nu ramane nimic, nu se trimite nimic. Sub registrul de operatii
   externe (furnizor `viva`), cu cheia de idempotenta rezervata in istoric inaintea apelului. E sincrona: starea
   comenzii se aplica imediat, prin aceeasi regula ca o rambursare facuta din contul Viva (`verificaRambursarileViva`,
   `baniiSAuIntors`). Butonul e separat de selectorul de stare al comenzii.

## Reparatiile din 08.12.2026 (LANSATE pe 08.12.2026, la lansarea unica)

Cerute de proprietar dupa raportul ING. Au plecat la productie impreuna cu procesatorii noi.

**1. Pornirile sosite deodata.** Refolosirea platii deschise era o citire urmata de o scriere: doua cereri sosite in
aceeasi clipa (dublul clic pe „Incearca din nou”, doua file) citeau amandoua „nicio plata deschisa” si deschideau
fiecare cate o comanda de plata la Viva, adica doua pagini de plata vii pe aceeasi comanda. Citit din cod, nu masurat
(la ING s-a masurat pe simulator, 06.12.2026). Reteta e cea de la ING WebPay:

* indexul unic partial `viva_plati_in_pregatire_idx` (`order_id`, unde `stare = 'creata'`): a doua scriere cade cu
  23505, iar pornirea ei raspunde 409 „Plata se pregateste. Reincearca in cateva secunde.”;
* dupa scriere, platile comenzii se RECITESC (cele mai noi `lista.length + 1`). Una nestiuta e a unei porniri care a
  terminat intre citirea si scrierea mea (cat am intrebat Viva de plata veche): ea are deja pagina ei, deci randul meu
  se inchide („eroare”, cu motiv) si raspunsul e 409. O recitire picata inchide randul si raspunde 503;
* un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere, conditionat pe stare
  (altfel indexul ar tine comanda fara plata pana la cron). Daca nu se lasa inchis (baza a cazut, ori pornirea aceea
  tocmai a primit raspunsul Viva), pornirea se opreste cu 409. Cronul inchide la fel randurile uitate (2 ore), cu
  acelasi motiv (`MOTIV_PORNIRE_NEINCHEIATA`).

O pornire lenta al carei rand s-a inchis intre timp nu mai poate scrie „trimisa”: raspunde 503, clientul nu e trimis la
Viva, iar comanda Viva ramasa se anuleaza (ca la orice scriere picata dupa creare).

**Migratia** `migrations/2027-03-05-pornirile-deodata.sql` (indexurile PayU si Viva, aditiva) s-a aplicat INAINTE de
deploy, pe 08.12.2026, dupa ce interogarea din fisier n-a gasit nicio comanda cu doua plati „creata” (nu era
inca nicio plata Viva).
Antetul ei spune ce face codul vechi in fereastra dintre migratie si deploy.

**2. `enc.v1.` la salvare.** Un secret care incepe cu marcajul `enc.v1.` nu s-ar cifra in baza (`privat.cripteaza` il
socoteste deja cifrat): ar sta acolo in clar si s-ar citi gol, deci Viva ar refuza fiecare plata. Formele lui Viva il
lasau sa treaca (API Key-ul are semne, se cere doar „fara spatii”), asa ca `greseliConfigViva` il refuza anume, la API
Key si la Client Secret, numai la inceputul valorii; textul incepe cu numele campului, ca salvarea sa-l lege de el.

**3. Textul raspunsului.** O pagina de eroare a unei porti din fata Viva poate scrie cu entitati HTML
(`Reference&#32;&#35;30...`, masurat la ING pe 07.12.2026). Fragmentul din mesajul comerciantului trece acum prin
`plati/text-din-raspuns.ts` (comun cu ING, eGenius, PayU si tbi): fara HTML, cu entitatile desfacute.

**Probele:** 7 porniri pe baza in memorie cu indexul declarat (pornirea in zbor; trei deodata = o singura comanda la
Viva si doua 409; o pornire terminata intre citire si scriere; recitirea picata; randul mort inchis; inchiderea picata;
pornirea „moarta” care nu era moarta), recensamantul (indexul in migratie, in cod si in baza de proba, ordinea pasilor,
cronul), marcajul `enc.v1.` si pagina portii cu entitati. **Proba mutatiilor** (08.12.2026): 20 de reguli stricate pe
rand. Una a scapat la prima trecere: lipsea proba pornirii in zbor (PayU o avea), adaugata; acum toate 20 sunt prinse,
intre ele indexul scos din baza de proba (deci proba „in aceeasi clipa” chiar intercaleaza pornirile).

## Regulile banilor (`hotarasteBaniiViva`, pura, probata)

Dupa ce Viva arata plata incasata, garzile, in ordinea asta:

1. Suma ori moneda spusa de Viva difera de ce am cerut: NICIODATA platita; se spune („suma_viva_diferita”).
2. Comanda stearsa: se spune.
3. Comanda deja platita: prin ACEEASI plata = nimic (veste repetata); prin alta = PLATA DUBLA: se spune, cu codul
   platii de rambursat, iar comerciantul o ramburseaza din caseta comenzii („Rambursează plata în plus”). Edinio nu
   ramburseaza singur.
4. Comanda anulata: NU se marcheaza platita (ar porni facturarea si ar aparea ca vanzare); se spune.
5. Alta metoda de plata intre timp: se spune.
6. Totalul comenzii schimbat dupa pornirea platii: se spune; comanda nu se inchide cu suma veche.
7. ⚠⚠ **Banii intorsi nu mai incaseaza o comanda** (decizia `bani_intorsi`): daca din plata s-a intors ceva (anulare,
   rambursare, contestatie deschisa ori pierduta), comanda NU se marcheaza singura platita. O hotaraste omul.
8. Altfel: comanda se marcheaza platita (`finalizeazaPlataComenzii`, cu `viva_order_code`).

Fara captura: plata Viva se incaseaza deodata. Regula se reia la fiecare citire „platita” (daca marcarea comenzii a
picat, cronul o reia), dar omului i se spune numai la PRIMA trecere.

**De ce punctul 7** (05.12.2026, gasit la recitirea cronului, nu de vreo proba). La Viva o plata ramane „incasata” si
dupa ce banii s-au intors: plata trece pe `X`, apare o tranzactie negativa, iar comanda Viva ramane `stateId` 3. Cum
regula se reia la fiecare citire, o plata NELEGATA de comanda (comanda anulata, alt total, alta metoda), rambursata
intre timp de comerciant, marca mai tarziu comanda PLATITA, de cum comanda redevenea potrivita (reactivata, total
readus): marfa pleca fara bani. Acum:

* cat s-a intors se ia din ACEEASI citire a Viva (tranzactiile negative), din ce stim deja (`rambursat_bani`) si din
  contestatii, la FIECARE aplicare, si la prima veste (o plata vazuta prima oara gata anulata nu marcheaza nimic);
* o valoare necitibila opreste si ea marcarea (`!== 0`, nu `> 0`): „nu stim” nu e „nimic intors”;
* plata intoarsa TOATA nu mai striga nici „plata dubla”, „comanda anulata” ori „comanda stearsa” (comerciantul a
  rezolvat-o); cea intoarsa DOAR IN PARTE striga in continuare (mai are de rambursat);
* comanda incasata chiar prin plata asta ramane „deja platita” la vestile repetate (rambursarea ei o trece pe
  „rambursata” pe drumul banilor intorsi, nu aici).

Starile (`treceLaViva`): „platita” e finala si castiga; „anulata” nu se redeschide; restul doar inainteaza. O
tranzactie incasata bate starea comenzii Viva. O forma necunoscuta se scrie in jurnal si nu se aplica.

Banii intorsi (`verificaRambursarileViva`): se striga numai cand suma intoarsa CRESTE (`rambursat_bani`, scriere
conditionata), deci o rambursare partiala nu se anunta la fiecare rulare. Banii intorsi ai unei plati in plus ori
nelegate nu fac comanda „rambursata”. Contestatia deschisa se spune o data; cea pierduta se numara ca bani intorsi
integral.

## Securitatea

* `api_key` si `client_secret` stau CRIPTATE in `viva_config` (`privat.campuri_secrete`); panoul le primeste mascate
  („salvat”), campurile sunt `type=password` cu `autocomplete=new-password`. Goale la salvare = „nu le schimba”.
* Tokenul OAuth se tine in memoria instantei, pe cheia comuna (mediul si `client_id` in clar, secretul doar prin
  hash).
* Notificarile nu sunt semnate, deci nu misca nimic singure: orice stare se citeste din API cu cheile magazinului,
  iar plata se cauta in magazinul din adresa SI dupa codul comenzii. Alt cont Viva decat al magazinului se ignora.
* Adresa de verificare (GET) e publica: doar citeste cheia, nu rescrie setari.
* `viva_plati`: citire pentru proprietar si pentru membrii cu `integrari.vede` ori `comenzi.vede`; anon nimic;
  browserul nu scrie nimic; pagina de plata (`adresa_plata`) nu se citeste din browser (drept pe coloane).
* Rutele Viva (start, intoarcere, notificare) sunt in afara portii MFA si a portii de roluri, cu motivul scris
  (`exceptii-poarta.ts`): le cheama cumparatorul si Viva.

## Probele

* 125 de probe Viva: clientul (19, cu `fetch` simulat pe raspunsurile masurate), serverul cap-coada pe baza in memorie
  (47: pornire, refolosire, pagina inlocuita, porniri deodata, regulile banilor, rambursari, plata dubla, idempotenta
  dupa refuz, banii intorsi care nu mai incaseaza o comanda, plata noua dupa una intoarsa toata), starile si
  configurarea (30), recensamantul legaturilor (29). Cele adaugate pe 08.12.2026: vezi „Reparatiile din 08.12.2026”.
* Recensamintele comune: Viva e in paza banilor intorsi din cron, in regula unica a banilor, in lista actiunilor de
  rambursare separate de selectorul de stare, in lista platilor care se pot reincerca, in poarta MFA.
  ⚠ Recensamantul pazei din cron (`revolut-banii-si-semnatura.test.ts`) avea o lista scrisa de mana, in care Viva nu
  fusese trecuta: nu cadea la un procesator nou. Acum lista e `PAYMENT_PROCESSOR_TYPES`, cu forma pazei declarata
  pe fiecare (prin comenzile platite; prin toate platile incasate, la PayU si Viva; tbi: doar vestile bancii).
* Probe adaugate dupa masuratorile de pe demo: caseta comenzii („Închidere cerută la Viva”, „Rambursată integral”),
  ecranul comenzii anulate pe pagina de confirmare, intoarcerea unei comenzi deja platite, forma cronului (paza pe
  rand, fara cap de rand blocat; candidatele nemarcate alese in baza), siglele metodelor de plata pe disc.

## Proba cap-coada pe mediul demo Viva (05.12.2026, contul demo al proprietarului, in lei)

Server local legat de baza demo, magazinul „Casa Lumen”, carduri de test publicate de Viva. Comenzile #1369-#1375
(clientul „Proba Viva …”, `proba-viva@edinio-demo.test`).

* **Panoul**: Merchant ID gresit ca forma = refuzat local, fara sa fie intrebata Viva; Client Secret gresit = refuzat
  real de Viva, salvarea oprita, nimic scris in baza; datele bune = „Verifică legătura” buna pe ambele perechi de chei,
  salvare cu secretele criptate (`enc.v1`) si mascate, sursa de plata 8127 creata de Edinio in contul demo.
* **#1369**, comanda rapida, card bun: pagina Viva arata „Comanda 1369 - CASA LUMEN SRL”, 109,50 lei (90 lei produse,
  minus 4,50 reducerea de card, plus 24 transport); clientul se intoarce singur, comanda = platita si confirmata.
  Apoi rambursarea din pagina comenzii: 109,50 lei intorsi, comanda „rambursata”, registrul `reusit`.
* **#1370**, din COS (al doilea formular), card refuzat: clientul ajunge pe „Plata nu a reusit”, cu motivul fara
  diacritice; „Incearca din nou” redeschide ACEEASI pagina Viva (acelasi cod), fara o a doua plata; platita apoi cu
  cardul cu provocare 3-D Secure (simulatorul lor merge). Mai tarziu: plata anulata integral DIRECT la Viva (ca din
  contul comerciantului), iar cronul a vazut-o: comanda „rambursata”, comerciantul anuntat o data.
* **Refuzurile de la pornire**: comanda deja platita, magazin gresit, cerere stricata.
* **#1371**, comanda editata dupa pornirea platii (110,50 fata de 109,50): plata noua pe suma noua, pagina veche
  INCHISA la Viva („Tranzacția a fost anulată”); platita pe pagina noua; cronul a trecut pagina veche pe „anulata”.
  Mai tarziu, comanda readusa de mana pe „neplatita” (ca dupa o baza cazuta): cronul a regasit plata si a marcat-o din
  nou platita (`reluate: 1`), fara alarme.
* **#1372**, plata abandonata: comanda Viva a expirat, cronul a trecut plata pe „anulata”; comanda ramane neplatita.
* **#1373**, comanda anulata de comerciant cu pagina Viva deschisa: cronul inchide pagina (`inchise: 1`, la Viva
  `stateId` 2), Viva refuza plata pe pagina ei, apoi plata trece pe „anulata”.
* **#1374**, comanda anulata, dar clientul plateste pe pagina inca deschisa: comanda RAMANE anulata si neplatita, plata
  ramane „Încasată, nelegată de comandă”, comerciantul afla („Plată Viva primită pentru o comandă anulată (#1374)”),
  iar rambursarea din caseta a intors banii (la Viva: plata pe `X`, -109,5 cu `F`).
  ⚠ Apoi, proba regulii „banii intorsi nu mai incaseaza o comanda”, cu datele reale de la Viva: comanda REACTIVATA
  de mana (neanulata, neplatita, acelasi total). Intoarcerea clientului redata si cronul au lasat-o NEPLATITA, fara
  alarme (inainte de reparatie, plata rambursata ar fi marcat-o platita). `/api/viva/start` a dat o pagina NOUA
  (inainte trimitea la confirmare, ca „plata deja facuta”); platita cu cardul de test, comanda a devenit platita prin
  plata NOUA, iar caseta arata „A încasat comanda” la cea noua si „Rambursată integral” la cea veche. Cronul: liniste;
  platile intoarse toate au iesit din randul de paza (`interogata_la` la peste 120 de zile).
* **#1375**, PLATA DUBLA (pagina veche lasata deschisa la Viva, ca dupa o inchidere care n-a ajuns): amandoua
  platite. Plata noua a marcat comanda; pentru cea veche, cronul a spus „Comanda #1375 a fost plătită de două ori prin
  Viva”, comanda neatinsa. Caseta: „Plată în plus”, rambursata numai ea (la Viva: -109,5 pe plata veche, cea noua
  neatinsa), comanda ramasa platita. Banii intorsi ai platii in plus au fost vazuti si de cron.
* **Notificari reconstruite** (12 feluri, pe platile reale): 1796, 1797, 1798 = 200, starea recitita de la Viva, fara
  efect dublu; alt `MerchantId` = 200, ignorata; cod necunoscut = 200; magazin fara Viva ori adresa stricata = 404;
  corp gol, ne-JSON, fara eveniment ori fara cod = 400; suma falsificata in corp = 200, nimic schimbat. Verificarea
  adresei (GET) = `{"Key"}` de 40 de caractere.
* **375 px**: panoul de configurare, caseta comenzii, pagina de esec si alegerea metodei, fara depasire.

**Reparate la proba**:

* titlul greselii de forma din panou („Viva nu recunoaște datele” cand Viva nici nu fusese intrebata);
* caseta comenzii scria „Clientul are pagina de plată” si dupa ce Edinio ceruse inchiderea ei (acum „Închidere cerută
  la Viva”, pana vine starea citita);
* pagina de confirmare felicita si o comanda ANULATA (acum „Comanda a fost anulata”, fara confetti si fara pixeli de
  vanzare; pentru toti procesatorii);
* o plata intoarsa integral cerea mai departe rambursare in caseta (acum „Rambursată integral”; la fel la PayU);
* ⚠ intoarcerea unei comenzi deja platite sarea peste citirea platii de pe care venea clientul: plata dubla se afla
  abia de la cron (acum se citeste pe loc);
* ⚠ paza rambursarilor din cron privea doar cele mai noi 300 de comenzi platite de pe toata platforma, iar o plata in
  plus ori nelegata nu era pazita deloc (acum toate platile incasate, pe rand); platile nemarcate se alegeau dintr-o
  lista taiata la 200 a tuturor platilor incasate (acum candidatele se aleg in baza);
* sigla din alegerea metodei: fisierul cu slogan iesea de 57 px latime (acum sigla fara slogan, 99 px, ca Klarna si
  Revolut);
* ⚠⚠ **o plata rambursata putea marca mai tarziu comanda platita** (regulile banilor, punctul 7), la Viva si la PayU;
  reprodus intai cu probe care cadeau (8 la Viva, 6 la PayU), apoi reparat in regula pura si in server, si probat pe
  demo cu date reale (#1374);
* o plata intoarsa toata oprea pornirea unei plati noi pentru aceeasi comanda (clientul era trimis la confirmare);
* o plata intoarsa toata ramanea in randul de paza al cronului 120 de zile (acum iese din rand).

**Ce n-a putut fi probat aici**:

* **Notificarile REALE de la Viva** (drumul Viva -> Edinio): cer o adresa publica, iar serverul de proba e local. Ruta
  e probata cu corpuri reconstruite dupa forma din documentatie si cu starea citita real de la Viva. Ramane de facut o
  data pe un mediu cu adresa publica.
* **Rambursarea partiala**: contul demo n-are sold (452). Codul e probat pe baza in memorie.
* **Rambursarea din alta zi** (nu anulare): s-a masurat doar anularea din aceeasi zi.
* **Metodele asincrone** (starea „in curs”) si **contestatiile**: cardurile de test nu le produc. Probate in memorie.
* **Mediul real Viva**: neatins.

## Lansarea (facuta pe 05.12.2026, impreuna cu PayU)

1. Migratia PayU (`2027-02-26-payu.sql`) intai, apoi generatorul schemei de referinta, apoi migratia Viva, in
   productie, INAINTE de deploy (`viva_config` intra in acelasi select cu ceilalti procesatori; o coloana lipsa rupe
   checkoutul tuturor). Fiecare a plecat intr-un bloc de paza care ii compara amprenta (md5) cu a fisierului: baza a
   rulat numai textul din Git, octet cu octet. Inainte, cele trei repetate in ordinea asta pe o baza goala.
2. Verificata acolo: `viva_config` pe tabel si pe vedere, `orders.viva_order_code`, tabelul `viva_plati` cu RLS si
   doua reguli (proprietar si membri), browserul citeste numai coloanele date (fara `adresa_plata`), 2 campuri
   criptate, `viva` in registrul operatiilor externe, coloana deschisa membrilor cu `integrari.administreaza`.
   Obiectele lucrarii au aceleasi amprente in productie, pe demo si pe baza goala refacuta din fisiere.
3. Fisierul mutat in `migrations/` si scos din `IN_ASTEPTARE`; schema de referinta refacuta din productie.
4. `permisiuni-baza.ts`: `viva_config` in `COLOANE_SETARI` si `viva_plati: { citeste: COMENZI_DIN_AFARA }`; bucata
   generata a rolurilor refacuta, amprentele rolurilor egale in cod, in productie si pe demo.
5. Cele doua randuri Viva din `SCRIERI_REVAZUTE` (`permisiuni-pe-functii.test.ts`) scoase.
6. Suita intreaga si portile, pe rand, apoi codul pe `main`.

⚠ RAMAS, inainte de bani reali: un cont Viva REAL (al lui ori al unui magazin), o plata reala mica, cu notificarile
pornite in contul Viva (asa se probeaza si drumul lor), rambursata apoi din pagina comenzii.

## Ce ramane de stiut

* **Pe demo**: migratia aplicata; Casa Lumen are configurat contul DEMO al proprietarului (mediul Demo). In contul
  demo Viva au ramas trei surse de plata facute la proba: 1451 si 5277 (explorarea de dimineata) si 8127 (cea creata
  de panou, folosita). Comenzile de proba #1369-#1375, platile lor, notificarile si randurile din `error_logs` ale
  probei. De sters cu el. Cateva randuri au fost atinse de mana la proba, ca sa se poata reda situatii care altfel
  cer ore de asteptare ori o pana: #1370 (plata anulata direct la Viva), #1371 (comanda readusa pe „neplatita”, apoi
  remarcata de cron), #1374 (comanda reactivata; acum platita prin a doua plata, prima fiind rambursata), #1375 (clipa
  pornirii platii vechi mutata) si `interogata_la` la cateva plati.
* **Fara notificari, totul vine prin cron**: o plata a unui client care inchide fila se confirma in cel mult ~10
  minute; o comanda anulata are pagina inchisa in cel mult ~10 minute (pagina expira oricum la 30 de minute de la
  pornire). Panoul recomanda pornirea notificarilor. De propus: inchiderea paginii Viva chiar in clipa anularii
  comenzii, nu la rularea urmatoare a cronului.
* **Ritmul pazei scade cu volumul**: 60 de plati pe rulare, 6 rulari pe ora. Pana la ~1.000 de plati incasate in 120 de
  zile, fiecare e intrebata la 3 ore; la 6.000, cam o data la 17 ore. Acoperirea ramane intreaga.
* **PayU a primit aceeasi forma a cronului** (05.12.2026: paza pe rand prin toate platile incasate, candidatele
  nemarcate alese in baza, nimic in capul randului). La procesatorii MAI VECHI paza rambursarilor din cron e in
  continuare taiata: iPay si Stripe privesc cele mai noi 120 de comenzi platite, Klarna si Revolut 120 de comenzi
  fara nicio ordine, Netopia 100 din ultimele 7 zile. Acolo notificarile sunt mereu pornite, deci cronul e doar
  rezerva; de hotarat cu el daca se aduce si acolo forma de la Viva. Tot la ei, regula „banii intorsi nu mai incaseaza
  o comanda” NU exista (n-am umblat la procesatorii in productie).
* Gasite pe drum, DINAINTE, nereparate:
  * in comanda rapida, rezumatul si butonul arata tariful FIX de transport cat timp cotatia curierului se
    (re)calculeaza: la inceput (~6 s) si la fiecare schimbare a metodei de plata ori a cantitatii (~1 s). Exemplu masurat:
    butonul arata 105,49 lei, apoi 109,50. Nu se poate plasa comanda in fereastra aceea (trimiterea e oprita), deci suma
    platita e mereu cea afisata la trimitere; mesajul primit atunci, „Selecteaza o metoda de livrare”, nu spune insa ca
    doar se calculeaza;
  * mesajul comun de rambursare catre comerciant („Comanda #1370 a fost rambursata … 109.50 RON”) n-are diacritice si
    scrie suma altfel decat restul panoului („109,50 lei”).
