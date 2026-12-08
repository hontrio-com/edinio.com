# PayU: evidenta integrarii (card online, platforma GPO Europe)

**Stare la 05.12.2026: LANSATA** (construita si probata cap-coada pe mediul de test PayU, apoi urcata in aceeasi zi, la
cererea proprietarului). Migratia `migrations/2027-02-26-payu.sql` e in productie, codul pe `main`; pe baza DEMO e
aplicata la fel. ⚠ Niciun magazin n-a incasat inca bani reali prin ea: inaintea primului, plata reala mica de la
„Lansarea”. Proba cu punctul de test al proprietarului, in lei: mai jos, la „Proba cap-coada”.

Clientul alege „Card online (PayU)”, comanda se scrie neplatita, iar el e trimis pe pagina securizata PayU (card,
BLIK/transfer, ce are punctul pornit). PayU ne anunta fiecare schimbare de stare prin notificari semnate cu „second
key”; o plata COMPLETED marcheaza comanda platita prin aceeasi regula ca la ceilalti procesatori
(`finalizeazaPlataComenzii`). Rambursarea se porneste din pagina comenzii.

Codul: `src/lib/payu/` (pure: `config`, `cerere`, `stari`, `semnatura`; server: `client`, `server`),
`src/app/api/payu/start`, `src/app/api/payu/notificare/[plata]`, `src/app/api/payu/intoarcere/[plata]`,
`src/app/api/cron/payu-reconciliere`, `src/lib/actions/payu.actions.ts`, panoul `features/payu`
(`PayuConfigClient.tsx`), caseta din pagina comenzii (`components/dashboard/payu/PayuComandaPanel.tsx`).

---

## Care documentatie e cea buna

Proprietarul a gasit doua: `https://developers.payu.com/europe/api/` si `https://secure.payu.ro/docs/`.

**Buna e `developers.payu.com/europe`**: API-ul REST al platformei unice PayU GPO Europe („Single Platform”):
OAuth2 `client_credentials`, `POST /api/v2_1/orders`, notificari semnate. `secure.payu.ro/docs` descrie API-ul v4 al
platformei vechi GECAD (fostul PayU Romania: `POST /v4/payments/authorize`, semnatura HMAC). Ghidul lor „GECAD
Reintegration Tips” (pe `developers.payu.com/europe`) spune cum se muta de pe v4 pe `/api/v2_1/orders`, iar o plata
GECAD trebuie chiar IMPORTATA in platforma unica inainte sa poata fi rambursata. O integrare noua pe v4 s-ar fi
construit pe platforma care se inchide.

## Sursele, citite cap la cap (04-05.12.2026)

* Referinta OpenAPI de pe `developers.payu.com/europe/api` (fisierul YAML intreg).
* Paginile: `payment-flows` (autorizare si comanda, captura si anulare, ciclul de viata, rambursari, citirea
  tranzactiei), `testing` si `testing/sandbox`, `integration-overview` (API-uri, referinte, acceptarea platii),
  `set-up-account` (inregistrare, panoul de administrare), `payment-methods`, rate pe card, RoPay, Open Banking RO,
  intrebarile frecvente, jurnalul schimbarilor, conformitatea paginii de plata.
* Ghidurile de reintegrare GECAD si HUB, pentru alegerea platformei.

## Masurat pe mediul lor de test (04.12.2026, ~22:27 UTC)

1. Datele de test PUBLICE in lei (si in leva) din documentatie: OAuth raspunde 401
   `{"error":"invalid_client","error_description":"Bad client credentials"}`. Merge doar punctul public in zloti
   (300746). Deci proba in lei cere un punct de test al nostru.
2. O cerere cu un token inactiv: 401 cu `codeLiteral: INVALID_OR_MISSING_ACCESS_TOKEN`. Clientul cere atunci un
   token nou si reia O SINGURA data.
3. Comanda pe punctul in zloti: **HTTP 302 cu corp JSON**
   `{"status":{"statusCode":"SUCCESS"},"redirectUri":"…","orderId":"…","extOrderId":"…"}` si `Location` = aceeasi
   adresa. De aceea cererea se face cu `redirect: "manual"` si se citeste corpul: urmata, redirectarea ar fi adus
   pagina HTML de plata.
4. Comanda in lei pe punctul in zloti: 400 `ERROR_INCONSISTENT_CURRENCIES` („Order and pos currencies are
   inconsistent”). In cod: refuz cu motivul `moneda`; plata se opreste, iar comerciantul afla ca punctul nu e in lei.
5. La proba in browser (05.12, mai jos): date FALSE pe mediul de test, 401 `invalid_client`, tratat cap-coada.

**Ce NU s-a atins:** mediul real PayU (`secure.payu.com`). Nicio cerere, nici cu date publice.

---

## Fluxul

1. **Formularul** (comanda rapida `OrderModal.tsx` si cosul `checkout-core.ts`) arata PayU numai cand e gata:
   pornit, cu POS ID, `client_secret` SI `second_key` (`payuGata`). Fara cheia notificarilor, o plata a unui client
   care inchide fila ar ajunge la comanda doar prin cron, deci nu e „gata”. Reducerea pentru plata cu cardul se aplica
   si la PayU (`CARD_DISCOUNT_METHODS`).
2. **`/api/payu/start`** (`pornestePlataPayu`): 10 cereri pe minut de pe un IP, 8 pe ora pe o comanda (limita
   durabila). Comanda trebuie sa fie pe PayU, neplatita, neanulata. Randul `payu_plati` („creata”, cu id-ul nostru
   si `extOrderId` = `<numar>-<8 hex>`) se scrie INAINTEA apelului. Cererea: suma in BANI, ca text, in RON, o singura
   linie „Comanda N” cu totalul, cumparatorul, IP-ul, `notifyUrl` = `/api/payu/notificare/<id plata>`,
   `continueUrl` = `/api/payu/intoarcere/<id plata>`. Reusita: „trimisa”, cu `payu_order_id`, pagina de plata si
   valabilitate 24 h; daca scrierea asta cade, raspunsul e 503 si clientul NU e trimis la PayU (ar fi fost o plata
   pe care n-o puteam lega).
   * O plata deschisa (trimisa/in curs), pe acelasi mediu, punct si suma, cu mai mult de 10 minute ramase, se
     reverifica la PayU si se REFOLOSESTE: dublul clic nu face a doua plata.
   * Alta „creata” in ultimele 60 s (o pornire in zbor): 409 „Plata se pregateste”.
   * ⚠⚠ Doua porniri sosite DEODATA nu ajung amandoua la PayU (08.12.2026, lansat): vezi „Reparatiile din
     08.12.2026”, mai jos.
   * Plata deja facuta (platita sau autorizata): 409, cu trimitere la confirmare. ⚠ Afara de plata din care s-au
     intors TOTI banii (rambursari finalizate cat toata suma): ea nu mai opreste o plata noua.
3. **Intoarcerea** (`/api/payu/intoarcere/<id>`): nu se crede parametrul `error` singur; se citeste starea la PayU,
   se aplica, apoi clientul ajunge pe confirmarea magazinului, reusita sau esuata.
4. **Notificarile** (`/api/payu/notificare/<id plata>`): 240 pe minut de pe un IP, corp de cel mult 256 KB.
   Semnatura `OpenPayu-Signature` (`signature = hash(corp + second_key)`, MD5 ori SHA-256/384/512, dupa antet),
   comparata in timp constant pe OCTETII primiti. Fara cheie ori cu semnatura gresita: 401, iar comerciantul afla
   (o data la 6 ore). Apoi lacatul: `extOrderId` SI `orderId` din notificare trebuie sa fie ale platii din adresa;
   altfel 400 si jurnal `critical`. O eroare a noastra raspunde 503, deci PayU reincearca (pana la 72 h, dupa
   documentatie).
5. **Cronul `payu-reconciliere`** (minutele 2, 12, 22, … 52), patru treceri, in forma cronului Viva (05.12.2026):
   * inchide la PayU platile deschise (NEW/PENDING) ale comenzilor anulate, rambursate ori sterse;
   * o plata „creata” fara id PayU mai veche de 2 ore trece pe „eroare” (raspunsul de la pornire n-a ajuns);
   * intreaba PayU de platile deschise fara vesti: la 15 minute in prima zi, apoi la 3 ore, cel mult 15 zile;
   * reia platile incasate ale comenzilor ramase neplatite: 7 zile de la PORNIREA platii (nu de la ultima atingere,
     care nu se mai termina: fiecare scriere muta `updated_at`), candidatele alese IN BAZA (`orders!inner` cu
     filtre), nu dintr-o lista taiata la 200 a tuturor platilor incasate; o plata intoarsa toata nu se mai intreaba;
   * paza banilor intorsi: TOATE platile incasate din ultimele 120 de zile, pe rand dupa `interogata_la` (cea mai de
     demult intrebata intai), 60 pe rulare, cel mult o data la 3 ore pe plata, incepand la 30 de minute de la pornire.
     Asa se vad si banii intorsi ai unei plati IN PLUS ori NELEGATE de comanda, iar o comanda nu iese din paza cand
     platforma are mai mult de 300 de comenzi platite. O plata intoarsa toata iese din rand de tot.
   * ⚠ Nimic nu ramane in capul randului: o plata care nu se poate intreba (magazin deconectat, alt punct de vanzare,
     de pilda dupa trecerea de la test la real) ori la care PayU n-a raspuns isi noteaza clipa si isi lasa locul.
     Altfel 60 de asemenea plati ar opri plasa pentru toate magazinele.
6. **Rambursarea** din pagina comenzii (`rambourseazaPrinPayu`, cere `comenzi.anuleaza`): se citesc INTAI
   rambursarile existente la PayU si se ramburseaza doar restul (suma minus rambursarile neanulate);
   `extRefundId` = `edn-r-<8>-<n>` (PayU e idempotent pe el), prin registrul de operatii externe (furnizor `payu`).
   Starea comenzii se schimba abia cand PayU confirma (FINALIZED), prin notificare ori cron, cu `baniiSAuIntors`.

## Reparatiile din 08.12.2026 (LANSATE pe 08.12.2026, la lansarea unica)

Cerute de proprietar dupa raportul ING. Au plecat la productie impreuna cu procesatorii noi.

**1. Pornirile sosite deodata.** Refolosirea platii deschise era o citire urmata de o scriere: doua cereri sosite in
aceeasi clipa (dublul clic pe „Incearca din nou”, doua file) citeau amandoua „nicio plata deschisa” si deschideau
fiecare cate o comanda la PayU, adica doua pagini de plata vii pe aceeasi comanda. Citit din cod, nu masurat (la ING
s-a masurat pe simulator, 06.12.2026). Reteta e cea de la ING WebPay:

* indexul unic partial `payu_plati_in_pregatire_idx` (`order_id`, unde `stare = 'creata'`): a doua scriere cade cu
  23505, iar pornirea ei raspunde 409 „Plata se pregateste. Reincearca in cateva secunde.”;
* dupa scriere, platile comenzii se RECITESC (cele mai noi `lista.length + 1`). Una nestiuta e a unei porniri care a
  terminat intre citirea si scrierea mea (cat am intrebat PayU de plata veche): ea are deja pagina ei, deci randul meu
  se inchide („eroare”, cu motiv) si raspunsul e 409. O recitire picata inchide randul si raspunde 503;
* un rand „creata” mai vechi de un minut e al unei porniri moarte: se inchide inainte de scriere, conditionat pe stare
  (altfel indexul ar tine comanda fara plata pana la cron). Daca nu se lasa inchis (baza a cazut, ori pornirea aceea
  tocmai a primit raspunsul PayU), pornirea se opreste cu 409. Cronul inchide la fel randurile uitate (2 ore), cu
  acelasi motiv (`MOTIV_PORNIRE_NEINCHEIATA`).

O pornire lenta al carei rand s-a inchis intre timp nu mai poate scrie „trimisa”: raspunde 503, iar comanda deschisa
la PayU (NEW) expira singura in 24 h; clientul nu i-a primit pagina.

**Migratia** `migrations/2027-03-05-pornirile-deodata.sql` (indexurile PayU si Viva, aditiva) s-a aplicat INAINTE de
deploy, pe 08.12.2026, dupa ce interogarea din fisier n-a gasit nicio comanda cu doua plati „creata” (nu era
inca nicio plata PayU).
Antetul ei spune ce face codul vechi in fereastra dintre migratie si deploy.

**2. `enc.v1.` la salvare.** Un secret care incepe cu marcajul `enc.v1.` nu s-ar cifra in baza (`privat.cripteaza` il
socoteste deja cifrat): ar sta acolo in clar si s-ar citi gol. La PayU il opreste deja forma cheii (numai litere si
cifre, `CHEIE_VALIDA`); o proba tine regula pe loc.

**3. Textul raspunsului.** O pagina de eroare a unei porti din fata PayU poate scrie cu entitati HTML
(`Reference&#32;&#35;30...`, masurat la ING pe 07.12.2026). Fragmentul din mesajul comerciantului trece acum prin
`plati/text-din-raspuns.ts` (comun cu ING, eGenius, Viva si tbi): fara HTML, cu entitatile desfacute.

**Probele:** 6 porniri pe baza in memorie cu indexul declarat (trei deodata = o singura comanda la PayU si doua 409; o
pornire terminata intre citire si scriere; recitirea picata; randul mort inchis; inchiderea picata; pornirea „moarta”
care nu era moarta), recensamantul (indexul in migratie, in cod si in baza de proba, ordinea pasilor, cronul), marcajul
`enc.v1.` si pagina portii cu entitati. **Proba mutatiilor** (08.12.2026): 17 reguli stricate pe rand, toate prinse,
intre ele indexul scos din baza de proba (deci proba „in aceeasi clipa” chiar intercaleaza pornirile).

## Regulile banilor (`hotarasteBanii`, pura, probata)

Garzile, in ordinea asta:

1. Suma ori moneda spusa de PayU difera de ce am cerut: NICIODATA platita; se spune („suma_payu_diferita”).
2. Comanda stearsa: incasata = se spune; doar autorizata = se anuleaza la PayU.
3. Comanda deja platita ori rambursata: acelasi id PayU = nimic (notificare repetata); alt id = PLATA DUBLA:
   incasata = se spune, iar comerciantul o ramburseaza din caseta comenzii („Rambursează plata în plus”);
   autorizata = se anuleaza la PayU. Edinio nu ramburseaza singur.
4. Comanda anulata/rambursata: incasata = se spune; autorizata = se anuleaza la PayU.
5. Alta metoda de plata intre timp: se spune, nimic nu se misca (nici captura).
6. Totalul comenzii schimbat dupa pornirea platii: se spune; nici marcata, nici capturata.
7. ⚠⚠ **Banii intorsi nu mai incaseaza o comanda** (decizia `bani_intorsi`, 05.12.2026): daca din plata incasata
   s-a intors ceva, comanda NU se marcheaza singura platita. O hotaraste omul.
8. Altfel: COMPLETED = platita (`finalizeazaPlataComenzii`, cu `payu_order_id`); WAITING_FOR_CONFIRMATION (punct
   fara „auto-receive”) = se captureaza, altfel PayU o anuleaza singura.

**De ce punctul 7.** Plata PayU ramane COMPLETED si dupa rambursare (rambursarea e un obiect separat), iar regula se
reia la fiecare veste COMPLETED (ca sa repare o marcare picata). Deci o plata NELEGATA de comanda (comanda anulata,
alt total, alta metoda), rambursata intre timp de comerciant, marca mai tarziu comanda PLATITA, de cum comanda
redevenea potrivita (reactivata, total readus). La fel prima veste sosita TARZIU (notificarea reluata de PayU dupa o
pana a noastra, cronul dupa notificari pierdute, clientul care redeschide adresa de intoarcere), cand comerciantul,
care vedea banii in panoul PayU si comanda „neplatita” la el, apucase sa ramburseze. Acum:

* ce stim deja (`rambursat_bani`, rambursarile FINALIZATE vazute de paza) opreste marcarea fara niciun apel;
* ⚠ **inainte de ORICE marcare se intreaba PayU de rambursari** (`GET /orders/{id}/refunds`), si la prima veste, nu
  doar la reluare: orice rambursare neanulata, fie si inca IN CURS, opreste marcarea. Costa un apel la fiecare comanda
  platita, o data (vestile repetate sunt „deja platita”, fara apel). PayU nu raspunde ori lista are alta forma: nu se
  marcheaza acum, se reia (notificarea primeste 503, iar cronul intreaba si el);
* o valoare necitibila opreste si ea marcarea (`!== 0`, nu `> 0`);
* plata intoarsa TOATA nu mai striga nici „plata dubla”, „comanda anulata” ori „comanda stearsa”; cea intoarsa doar
  in parte striga in continuare (mai e de rambursat). Platile doar AUTORIZATE nu sunt atinse de regula asta.

Starile (`treceLaPayu`): „platita” e finala si castiga; „anulata” e finala, in afara de „platita”; restul urca doar.
Un status necunoscut se scrie in jurnal si nu se aplica.

## Securitatea

* `client_secret` si `second_key` stau CRIPTATE in `payu_config` (`privat.campuri_secrete`); panoul le primeste
  mascate („salvat”), campurile sunt `type=password` cu `autocomplete=new-password`.
* Tokenul OAuth se tine in memorie pe cheia comuna (`cheie-token.ts`): mediul si client_id in clar, secretul doar
  prin hash. Un secret gresit nu primeste niciodata tokenul altcuiva.
* `payu_plati`: regula de citire pentru proprietar si pentru membrii cu `integrari.vede` ori `comenzi.vede`; anon
  nimic; browserul nu scrie nimic; pagina de plata (`adresa_plata`) nu se citeste din browser (drept pe coloane);
  serverul are dreptul scris explicit, nu doar din setarile implicite ale Supabase.
* Rutele PayU (start, intoarcere, notificare) sunt in afara portii MFA si a portii de roluri, cu motivul scris
  (`exceptii-poarta.ts`): le cheama cumparatorul si PayU.

## Probele

* 177 de probe PayU: semnatura (16, vectori socotiti cu `md5sum`/`sha256sum`), starile si regulile banilor (28),
  cererea si configurarea (16), clientul (21, cu `fetch` simulat, pe raspunsurile masurate), serverul cap-coada pe
  baza in memorie (66), recensamantul legaturilor (30, cu forma cronului si cu „inainte de orice marcare se intreaba
  de rambursari”). Cele adaugate pe 08.12.2026: vezi „Reparatiile din 08.12.2026”.
* Recensamintele comune: PayU e in paza rambursarilor, in regula unica a banilor, in lista actiunilor de rambursare
  separate de selectorul de stare, in cache-urile de token pe cheia comuna. Recensamantul pazei din cron cerea
  „comenzile platite”; dupa forma noua a cronului cere, la PayU si Viva, trecerea prin platile incasate, iar lista
  lui e acum `PAYMENT_PROCESSOR_TYPES` (un procesator nou fara paza declarata pica proba).
* **Repetitia migratiei pe o baza goala** (PGlite, schema de referinta ca in CI, cu drepturile implicite ale
  Supabase si o cheie de criptare de proba): ruleaza, e idempotenta, nu scoate nimic, schimba doar vederea
  setarilor, harta coloanelor, declansatorul vederii si registrul; secretele ies criptate in tabel si decriptate
  doar pentru server; membrul cu `integrari.administreaza` salveaza, cel fara primeste 42501 (nu tacere);
  constrangerile, declansatorul, `on delete set null` si registrul (toti furnizorii vechi, plus `payu`).
* **Proba in browser pe DEMO (05.12)**, magazinul „Casa Lumen”: validarea formei (POS ID cu litere), refuzul real
  al mediului de test pe date false (mesaj sub camp si toast), secretele mascate dupa salvare, comanda rapida cu
  PayU (reducerea de card aplicata), refuzul la pornirea platii: mesaj pentru cumparator fara diacritice,
  notificarea comerciantului, randul `eroare` cu motivul, caseta din pagina comenzii; deconectarea; latimea de
  375 px (panoul, pagina comenzii, alegerea metodei) fara depasire.
  * Reparate pe loc: bifa „Legătura cu PayU verificată” se aprindea pe „configurat si pornit”; acum vine dintr-o
    salvare in care PayU chiar a dat token (`legatura_verificata`, pusa de server). Mesajele pentru comerciant
    aveau diacriticele lipsa (panoul le cere). Caseta comenzii arata acum si MOTIVUL unei plati nepornite. Sigla din
    alegerea metodei crescuta de la 18 la 32 px (e aproape patrata; la 18 px iesea de 36 px latime).

## Proba cap-coada pe mediul de test PayU (05.12.2026, punctul de test al proprietarului, in lei)

Server local legat de baza demo, magazinul „Casa Lumen”, carduri de test publicate de PayU. Pentru notificarile
reale: un tunel ssh temporar (localhost.run), cu acordul lui, inchis dupa proba.

* **Panoul**: „Verifică legătura” cu datele reale = bune; salvarea le verifica la PayU, le cripteaza si bifeaza
  „Legătura cu PayU verificată” (din `legatura_verificata`).
* **#1360**, card aprobat (4444…): pagina PayU arata „Comanda 1360”, 76,95 RON; clientul se intoarce singur,
  `intoarcere` citeste COMPLETED de la PayU, comanda = platita si confirmata. Notificarile reconstruite din plata
  reala si semnate ca PayU: NEW = 200; COMPLETED dupa plata = 200, de doua ori, fara efect dublu.
* **#1361**, card aprobat, cu notificarile REALE prin tunel: PENDING, apoi COMPLETED, amandoua 200 (forma si semnatura
  lor trec), comanda marcata platita de notificare, dupa confirmarea la API. Rambursarea din pagina comenzii:
  `5001655733` la PayU (`edn-r-…`), registrul `reusit`, jurnalul magazinului; a doua apasare = „O rambursare pentru
  această plată e deja în curs la PayU”, nicio a doua rambursare.
* **#1362**, card refuzat (5000…): PayU „Eroare la autorizare”; notificari reale PENDING, CANCELED; clientul pe
  pagina „Plata nu a reusit”; comanda neplatita.
* **#1363, #1364**, carduri cu provocare 3-D Secure (cel european si cel romanesc): PayU trimite clientul pe
  `gecad-simulator-sandbox-merchants.cloud.dev.payudc.net`, care NU exista in DNS-ul public (NXDOMAIN). Defect al
  sandbox-ului PayU; plata ramane PENDING. Varianta fara provocare (4444…) merge.
* **#1364** anulata din panou: cronul cere anularea la PayU, care o accepta si pe o plata PENDING (masurat: CANCELED).
* **#1365**, dublul clic real: doua reporniri = aceeasi pagina, o singura incercare. Apoi PLATA DUBLA (incercarea A
  expirata la noi, B noua, platite amandoua): B a marcat comanda; pentru A, notificarea si intoarcerea au plecat spre
  o adresa moarta (tunelul gratuit isi schimbase adresa), iar CRONUL a gasit-o COMPLETED: comanda neatinsa,
  comerciantul a aflat („Comanda #1365 a fost plătită de două ori prin PayU”), caseta a aratat „Plată în plus”, iar
  rambursarea ei a plecat numai pentru A (`edn-r-35f3de22-1`, cheie de registru proprie), B fara nicio rambursare.
* **#1364**: dupa anulare, cronul a citit CANCELED de la PayU si a pus plata pe `anulata`.
* **#1366**, din COS (al doilea formular): acelasi drum, platita si confirmata.
* **#1367**, comanda editata dupa pornirea platii (80 lei fata de 76,95 platiti): NU s-a marcat platita, comerciantul a
  aflat („Suma plătită prin PayU diferă de comanda #1367…”).
* **Notificari falsificate** pe plata reala: semnatura gresita sau lipsa = 401 (comerciantul afla o data la 6 ore);
  alt `extOrderId` ori adresa altei plati = 400; corp prea mare = 400; o COMPLETED semnata CU cheia buna, cand PayU
  spune NEW = 503, banii nu se misca (confirmarea la API, adaugata la proba).

**A doua proba, in aceeasi zi dupa-amiaza** (dupa regula banilor intorsi si forma noua a cronului; fara tunel, deci
prin intoarcerea clientului si prin cron):

* **Rambursarile FINALIZATE, vazute in sfarsit**: PayU a finalizat intre timp rambursarile de test, iar cronul le-a
  gasit: #1361 (integrala) = comanda „rambursata”, comerciantul anuntat o data; #1360 (10 lei din 76,95) = „Rambursare
  partiala”, o data, comanda ramasa platita. A doua rulare: liniste.
* **#1367**, totalul readus la suma platita: cronul a reluat plata, a intrebat PayU de rambursari (niciuna) si a marcat
  comanda platita (`reluate: 1`).
* **#1365**, plata in plus rambursata din panou: paza veche n-o intreba deloc (privea doar plata de pe comanda); paza
  pe rand a gasit-o („Plata în plus a comenzii #1365 a fost rambursată”), iar caseta arata „Rambursată integral”.
* ⚠ **Prima veste sosita tarziu, cu banii deja intorsi** (redata pe #1365: comanda readusa de mana pe „neplatita”,
  plata rambursata readusa pe „trimisa”, cu `rambursat_bani` 0, ca si cum nicio veste n-ar fi ajuns): intoarcerea
  clientului a citit COMPLETED, a intrebat PayU de rambursari, a gasit-o pe cea reala si NU a marcat comanda. Cronul a
  marcat-o apoi prin plata buna, iar rambursarea celeilalte a fost notata din nou.
* **#1360**, comanda readusa de mana pe „neplatita”, cu plata rambursata in parte: nici cronul, nici intoarcerea n-au
  marcat-o; fara alarme. Readusa apoi pe „platita” (starea ei adevarata).
* **#1362**, plata NOUA, proaspata (card de test, pagina PayU): prima veste a fost intoarcerea clientului; citirea
  rambursarilor pe o plata abia incasata raspunde 200 cu lista goala, comanda = platita si confirmata.

**Reparate la proba**: confirmarea la API a vestilor care misca bani (`confirmaVesteaLaPayu`, cu `extOrderId`
verificat si pe plata citita); caseta comenzii numea „plată în plus” si singura plata a unei comenzi editate (acum
„Încasată, nelegată de comandă”, cu explicatie); mesajul rambursarii promitea „comanda se marchează rambursată” si
la plata in plus (acum: „Starea comenzii nu se schimbă”); cronul reintreba la FIECARE rulare, sapte zile, plata
incasata a unei comenzi ramase neplatite (acum cu pauza, ca platile deschise); sumele din mesaje („76,95 lei”);
⚠⚠ o plata rambursata putea marca mai tarziu comanda platita (regulile banilor, punctul 7), inclusiv la prima veste
sosita tarziu; o plata intoarsa toata oprea pornirea unei plati noi; paza rambursarilor privea doar cele mai noi 300
de comenzi platite si numai plata de pe comanda; platile nemarcate se alegeau dintr-o lista taiata la 200; o plata
care nu se putea intreba ramanea in capul listei.

**Ce n-a putut fi probat aici**: provocarea 3-D Secure (simulatorul PayU inaccesibil); captura unei plati autorizate
(punctul are incasarea automata pornita; codul e probat pe baza in memorie); notificarile REALE dupa schimbarile de
dupa-amiaza (fara tunel: drumul lor e acelasi cod ca intoarcerea si cronul, probat dimineata prin tunel si acum pe
baza in memorie).

## Lansarea (facuta pe 05.12.2026, impreuna cu Viva)

1. Migratia in productie, INAINTEA codului. Ordinea: PayU, generatorul schemei de referinta
   (`2027-02-27-generatorul-schemei-vederi-si-colatii.sql`), Viva. Fiecare a plecat intr-un bloc de paza care ii
   compara amprenta (md5) cu a fisierului: baza a rulat numai textul din Git, octet cu octet. Inainte, cele trei
   repetate in ordinea asta pe o baza goala, de doua ori (fisierele brute si chiar textele trimise), cu acelasi inventar.
2. Verificata acolo: `payu_config` pe tabel si pe vedere, `orders.payu_order_id`, tabelul `payu_plati` cu RLS si doua
   reguli (proprietar si membri), browserul citeste numai coloanele date (fara `adresa_plata`), 2 campuri criptate,
   `payu` in registrul operatiilor externe, coloana deschisa membrilor cu `integrari.administreaza`. Obiectele lucrarii
   au aceleasi amprente in productie, pe demo si pe baza goala refacuta din fisiere (9 feluri din 9).
3. Fisierul mutat in `migrations/` si scos din `IN_ASTEPTARE`; schema de referinta refacuta din productie.
4. `permisiuni-baza.ts`: `payu_config` in `COLOANE_SETARI` si `payu_plati: { citeste: COMENZI_DIN_AFARA }`. Bucata
   generata a rolurilor refacuta; pe baza n-a mai fost nimic de rulat (harta coloanelor si regula membrilor le pune
   chiar migratia). Amprentele rolurilor, socotite pe productie si pe demo, egale cu cele din cod.
5. Cele doua randuri PayU din `SCRIERI_REVAZUTE` (`permisiuni-pe-functii.test.ts`) scoase.
6. Suita intreaga si portile, pe rand, apoi codul pe `main`.

⚠ RAMAS, inainte de bani reali: o plata reala mica, de catre proprietar, pe mediul real (Real in panou), rambursata
apoi din pagina comenzii.

## Ce ramane de stiut

* **Pe demo**: migratia intreaga; Casa Lumen are configurat punctul de TEST al proprietarului (mediul Test).
  Comenzile de proba #1359-#1367 (clientul „Proba PayU”, `proba-payu@edinio-demo.test`), platile lor PayU,
  notificarile (cateva dublate de proba de dupa-amiaza) si randurile din `error_logs` ale probei, cosurile
  abandonate. De sters cu el. Atinse de mana la a doua proba: #1367 (totalul readus la 76,95, apoi marcata de cron),
  #1365 (readusa pe „neplatita”, remarcata de cron prin plata buna), #1360 (readusa pe „neplatita”, apoi inapoi pe
  „platita”), #1362 (platita printr-o plata noua).
* **Intoarcerea clientului pe o comanda DEJA platita** nu mai citeste plata de pe care vine omul (ruta trimite direct
  la confirmare). O plata dubla se afla deci de la notificare (obligatorie la PayU, vine in cateva secunde) ori de la
  cron, nu chiar la intoarcere. La Viva, unde notificarile sunt optionale, intoarcerea citeste; aici a ramas asa.
* **La procesatorii mai vechi** (iPay, Stripe, Klarna, Revolut, Netopia) paza rambursarilor din cron e in continuare
  taiata la cele mai noi 100-120 de comenzi platite, iar regula „banii intorsi nu mai incaseaza o comanda” nu exista.
  N-am umblat la ei; de hotarat cu el.
* Gasite pe drum, DINAINTE, si REPARATE in aceeasi zi, la cererea lui (urcate odata cu PayU): vestea rambursarii
  partiale repetata la fiecare rulare la Klarna, Revolut si iPay (acum o data); transportul scris altfel decat cel
  aratat (cauza reala: codul postal intra in amprenta semnaturii cotatiei); campul obligatoriu necompletat din comanda
  rapida, care oprea trimiterea fara sa duca privirea la el; valorile implicite ale vederii `store_settings` care
  lipseau din schema de referinta (migratia generatorului, in productie si in `migrations/` din 05.12).
