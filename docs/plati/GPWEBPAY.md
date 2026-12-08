# BCR GP webpay: evidenta integrarii (card online prin BCR, poarta Global Payments, formular semnat cu RSA)

**Stare la 08.12.2026: LANSAT** (lansarea unica, la cererea proprietarului, alaturi de LibraPay, ING WebPay si
UniCredit eGenius). Probat cap-coada pe un simulator, in browser, pe DEMO (07.12.2026), si prin proba mutatiilor
(08.12.2026); cele cinci porti au trecut. Migratia `migrations/2027-03-04-gpwebpay.sql` e in productie (aplicata
inaintea codului), codul pe `main`.

⚠⚠ **Nu avem cont GP webpay, nici macar de test.** Integrarea e scrisa dupa specificatiile oficiale ale Global Payments
Europe (GPE) si probata numai pe un GPE de proba (in probe) si pe un simulator (in browser), scrise de noi dupa aceleasi
specificatii, ca la LibraPay si UniCredit eGenius. Tot ce e la „Ce nu stim” se afla abia cu un cont de test.

Clientul alege „Card online (BCR)”, comanda se scrie neplatita, iar browserul lui primeste de la noi o pagina care
trimite singura un formular SEMNAT cu cheia RSA a magazinului (`CREATE_ORDER`) la poarta GPE. Rezultatul vine pe doua
drumuri, amandoua semnate de GPE: raspunsul adus de browser la intoarcere si serviciul web al portii (SOAP,
`getPaymentStatus`), pe care il intrebam noi. O plata incasata marcheaza comanda platita prin aceeasi regula ca la
ceilalti procesatori (`finalizeazaPlataComenzii`). Rambursarea integrala pleaca din pagina comenzii (`processRefund`),
sub registrul operatiilor externe; cea partiala, din portalul GP webpay.

---

## Care documentatie e cea buna

BCR nu are documentatie proprie de integrare: acceptarea cardurilor online a BCR e la Global Payments s.r.o. (in
serviciul web, „furnizorul” `0870`, „Global Payments s.r.o. - RO”). Specificatiile sunt pe `www.gpwebpay.cz`, la
Downloads, publice (descarcate pe 06.12.2026, cu voia proprietarului):

* `GP_webpay_HTTP_API_v1.19_EN.pdf` (51 de pagini, actualizat 14.4.2025): formularul semnat, raspunsul, codurile
  PRCODE/SRCODE, starile platii, campul ADDINFO.
* `GP_webpay_WS_API_v1.19_EN.pdf` (107 pagini): serviciul web (SOAP): `echo`, `getPaymentStatus`, `getPaymentDetail`,
  `processRefund`, `processCapture`, anularile, erorile, lista starilor, furnizorii.
* `GP_webpay_Private_key_management_EN.pdf` (v1.3): cheile si semnatura (RSA 2048, SHA-1, PKCS#1 v1.5), cu exemple
  de siruri semnate pentru formular, raspuns si serviciul web.

⚠ Documentele poarta o clauza de confidentialitate a GPE: se folosesc numai pentru integrare (scopul lor) si NU se
republica. Fisa asta pastreaza numai ce trebuie pentru cod (nume de campuri, ordinea lor, regulile), nu textul lor, iar
probele nu folosesc valorile din exemplele lor (cheile de proba se fac la rulare: `chei-de-proba.ts`).

## Ce spun specificatiile, pe scurt

1. **Pornirea**: browserul clientului trimite (GET ori POST, se recomanda POST) campurile la
   `https://3dsecure.gpwebpay.com/pgw/order.do` (testul: `https://test.3dsecure.gpwebpay.com/pgw/order.do`).
   Campurile noastre, in ordinea din specificatie: `MERCHANTNUMBER`, `OPERATION=CREATE_ORDER`, `ORDERNUMBER` (numar,
   cel mult 15 cifre, UNIC la fiecare cerere a comerciantului), `AMOUNT` (in bani), `CURRENCY=946`, `DEPOSITFLAG=1`
   (incasare imediata), `URL` (intoarcerea; adrese cu parametri pot fi blocate), `MD` (al nostru, intors neschimbat),
   apoi `DIGEST`.
2. **Semnatura (`DIGEST`)**: valorile campurilor trimise, unite cu `|`, in ordinea din specificatie (un camp optional
   netrimis se sare; unul trimis gol intra gol), semnate RSA cu SHA-1 (PKCS#1 v1.5) cu cheia privata a magazinului,
   in base64. Cheia publica a magazinului o tine GPE (se inregistreaza in portalul GP webpay, cand se face cheia).
3. **Raspunsul** se intoarce prin browserul clientului (redirectare GET ori formular POST, comerciantul trebuie sa le
   primeasca pe amandoua) la `URL`: `OPERATION`, `ORDERNUMBER`, `MERORDERNUM`, `MD`, `PRCODE`, `SRCODE`, `RESULTTEXT`
   si alte campuri optionale, plus `DIGEST` (semnatura GPE peste campurile primite, in ordinea din specificatie) si
   `DIGEST1` (acelasi sir plus `|` si numarul comerciantului, care nu se trimite). Se verifica cu cheia PUBLICA a GPE
   (certificat descarcat din portal; alta pentru test si alta pentru real). Comerciantul lucreaza numai cu campurile
   primite. `PRCODE=0` si `SRCODE=0` = plata reusita.
4. **Raspunsul poate sa nu ajunga** (browser inchis). Specificatia: daca nu vine in circa 15 minute, se intreaba
   serviciul web (`getPaymentStatus` ori `getPaymentDetail`).
5. **Serviciul web** (`https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService`; testul pe `test.3dsecure...`), SOAP:
   fiecare cerere are `messageId` (16-256 caractere, unic pe operatie), `provider` (`0870`), `merchantNumber`,
   `paymentNumber` (= `ORDERNUMBER`) si `signature` (acelasi algoritm, peste valori unite cu `|`); fiecare raspuns e
   semnat de GPE (`messageId|state|status|subStatus`). Erorile vin ca SOAP Fault (HTTP 500) cu `primaryReturnCode`,
   `secondaryReturnCode` si semnatura.
6. **Starile platii**: `state` numeric (1 REQUESTED ... 8 DEPOSITED_BATCH_CLOSED, 11/12 CREDITED, 13 DECLINED, 20
   CANCELLED ...) si `status` (PENDING_AUTHORIZATION, UNPAID, PENDING_CAPTURE, CAPTURED, PARTIAL_PAYMENT, REFUNDED,
   REVERSED ...). CAPTURED = exista incasarea INTREAGA. Serviciul web NU da sume.
7. **Rambursarea**: `processRefund` cu suma, de mai multe ori pana la suma platii; peste ea banca refuza (`PRCODE=18`).
   Plata se inchide automat dupa 13 luni la Global Payments s.r.o. (dupa aceea nu se mai rambureaza).
8. **Datele PSD2** (numele si e-mailul ori telefonul detinatorului, in `ADDINFO`): cerute de schemele de card, dar
   neimpuse tehnic; fara ele pot aparea mai multe autentificari 3-D Secure.

## Hotararile (si de ce)

1. **Un singur adevar despre bani pe fiecare drum, verificat criptografic.** Intoarcerea clientului vine printr-un
   canal NESIGUR (browserul): se crede numai daca `DIGEST` SI `DIGEST1` se verifica cu certificatul GPE salvat de
   magazin, pentru numarul de comerciant si mediul platii, iar `ORDERNUMBER` si `MD` sunt ale platii din adresa.
   Raspunsurile serviciului web vin pe TLS de la gazda GPE si au si ele semnatura: se verifica si ele (o semnatura care
   nu se verifica = raspuns necunoscut, nu se aplica, iar comerciantul afla).
2. **Sirul verificat se face DUPA NUME, in ordinea din specificatie, niciodata in ordinea sosirii.** In ordinea
   sosirii, cine controleaza adresa ar putea muta valorile intre nume pastrand sirul semnat (de pilda `PRCODE=50` si
   `SRCODE=0` schimbate intre ele ar da `PRCODE=0`). Un nume repetat face raspunsul neverificat. Un camp pe care nu-l
   stim face verificarea sa pice: atunci se intreaba serviciul web, iar numele campului ramane in urma.
3. **Semnatura se verifica pe OCTETI.** `RESULTTEXT` poate veni in Windows-1250; valorile se iau din adresa ori din
   corp ca octeti (decodarea procentelor, `+` = spatiu), nu ca text UTF-8, deci semnatura se verifica orice codare ar
   avea. In `DIGEST` si `DIGEST1` (base64) un spatiu e un `+` necodat. ⚠ Afara de un caz, masurat pe 07.12.2026 („Ce
   au gasit probele”): prin adresa (GET), Next reface interogarea ca UTF-8 inainte de ruta, deci diacriticele in
   Windows-1250 ajung U+FFFD si raspunsul nu se mai poate verifica. Are motivul lui (`MOTIV_TEXT_STRICAT_PE_DRUM_GP`,
   fara alarma de certificat), iar starea o spune serviciul web. Prin POST, octetii ajung neatinsi.
4. **Intoarcerea: intai serviciul web, apoi raspunsul semnat.** Daca serviciul web raspunde (semnat), starea lui se
   aplica. Daca nu poate raspunde (nu e pornit, cheile respinse, tace), se aplica raspunsul semnat adus de client (e
   chiar mecanismul principal din specificatie). Un raspuns semnat contrazis de serviciul web nu marcheaza nimic.
5. **Serviciul web poate lipsi pentru un magazin** („Serviciul web: pornit ori nu”).
6. **Numarul platii (`ORDERNUMBER`)** vine din baza: 500000000000000 + sirul `gpwebpay_numar_seq` (1, 2, 3 ...), deci
   de la 500000000000001, 15 cifre, fara ciclu: unic, crescator, fara ciocnire cu numerele mici ori cu marcile de timp
   folosite de alte programe pe acelasi cont. ⚠ Deplasarea sta in expresii (valoarea implicita a coloanei `numar` si
   `gpwebpay_numar_nou`), nu in sir: schema de referinta scrie sirurile fara parametri, deci un sir pornit de la
   500000000000001 ar reporni de la 1 pe o baza ridicata din ea si fiecare plata ar cadea pe `numar_check`. Un PRCODE
   14 semnat (numar deja folosit) face numarul CONTESTAT (`numar_contestat`): starea data de serviciul web pentru
   numarul acela poate fi a altei plati, deci banii ei nu marcheaza singuri comanda (regula 7 a banilor).
7. **Pagina formularului se da o singura data** (`/api/gpwebpay/plata/<id>`, revendicata atomic in baza); o
   redeschidere duce la ruta de intoarcere, care intreaba banca. GPE nu primeste de doua ori acelasi numar.
8. **Fara date ale cumparatorului la banca in prima versiune** (fara `EMAIL`, `ADDINFO`, `DESCRIPTION`, `LANG`,
   `MERORDERNUM`). `ADDINFO` cere un XML a carui schema NU e in documentele publice, iar un XML gresit ar opri TOATE
   platile; `LANG` cu un cod nesprijinit la fel. Se adauga dupa prima masuratoare cu un cont de test.
9. **Incasare imediata (`DEPOSITFLAG=1`).** Pre-autorizarea nu se porneste din Edinio; daca banca spune totusi
   PENDING_CAPTURE, comerciantul afla ca are de incasat ori de eliberat din portal (ca la ING si eGenius).
10. **Rambursarea din Edinio e numai integrala** si numai cand banca spune `CAPTURED` (nimic intors pana atunci). O
    plata cu bani deja intorsi in parte (`PARTIAL_PAYMENT`) se rambureaza din portal: starea nu spune cat a ramas.
11. **Intrerupatorul cheilor** („Intrerupatorul cheilor”). Fara socoteala refuzurilor: GPE nu blocheaza conturi pentru
    semnaturi gresite, iar un refuz semnat e dovada.

## Fluxul

1. **Pornirea** (`/api/gpwebpay/start`, `pornestePlataGp`). Plafonul pe adresa (10 pe minut) si forma id-urilor se
   judeca inaintea bazei; comanda se cauta in magazinul din cerere; apoi plafonul durabil pe comanda (8 pe ora). Nu
   porneste nimic pentru o comanda platita, anulata, cu alta metoda ori cu o suma in afara marginilor, nici cand
   configurarea nu e gata (`gpwebpayGata`) ori nu se poate semna (cheile se deschid pe server). Platile deja pornite ale
   comenzii se judeca INAINTEA uneia noi:
   * una platita (din care nu s-au intors toti banii) ori pre-autorizata: clientul merge la confirmare;
   * un formular cerut de cel mult un minut (dublul clic): „Plata se pregateste”;
   * cele deschise se intreaba la serviciul web (cel mult patru, cele mai noi); un refuz al cheilor opreste pornirea;
     fara raspuns, o plata deschisa de mai putin de o zi opreste pornirea (503), una in 3-D Secure de mai putin de o ora
     la fel (409);
   * un „reusit” semnat de GPE fara bani vazuti opreste orice plata noua, pe toate drumurile (`REUSITA_IN_VERIFICARE`).

   Apoi: adresa de intoarcere a platformei se judeca (una gresita opreste toate platile, inaintea oricarei scrieri);
   randurile „creata” moarte ale comenzii se inchid `eroare`; randul nou se scrie „creata” (numarul il da baza); doua
   porniri sosite deodata le desparte indexul unic `gpwebpay_plati_in_pregatire_idx`, iar pornirea reciteste platile
   comenzii inainte sa dea adresa. Clientul primeste adresa paginii NOASTRE: `/api/gpwebpay/plata/<id>`.
2. **Pagina formularului** (`/api/gpwebpay/plata/<id>`, `formularulPlatiiGp`): se da O SINGURA DATA, in cel mult zece
   minute de la pornire. Totul se verifica din nou (comanda platita, anulata ori schimbata intre timp, alta
   configurare); formularul se SEMNEAZA, apoi randul se revendica „creata” -> „trimisa” (cu `versiune_chei`), apoi
   pagina il trimite singura (POST) la `order.do`. O a doua deschidere (reincarcarea, „inapoi” de pe pagina bancii, a
   doua fila) merge la ruta de intoarcere. Pagina: fara cache, `noindex`, un singur formular si un singur script,
   nimic adus din afara, iar la „inapoi” din cache-ul browserului merge la intoarcere. Daca baza nu raspunde inainte sa
   stim unde e magazinul: pagina 503 cu „Incearca din nou” spre aceeasi adresa (nimic nu s-a scris, deci redeschiderea
   e aceeasi plata).
3. **Poarta GPE**: cardul, 3-D Secure, apoi intoarcerea clientului la `URL` (GET ori POST) cu raspunsul semnat.
4. **Intoarcerea** (`/api/gpwebpay/intoarcere/<id>`, `undeMergeClientulIntorsDeLaGp`): octetii raspunsului (dupa `?` ori
   corpul, cel mult 64 KB) se verifica si se TIN MINTE inaintea oricarei hotarari (`succes_semnat_la` pentru 0/0,
   `numar_contestat` pentru PRCODE 14, altfel numai urma in istoric). Apoi se intreaba serviciul web (cel mult 12
   intoarceri pe ora pentru o plata; peste plafon, un raspuns semnat se aplica fara intrebare). Clientul merge pe pagina
   de confirmare (platita, pre-autorizata, in curs, „reusit” semnat, ori nu stim) ori pe cea de esec, cu butonul de
   reincercare (respinsa, expirata, nepornita). Cand nu se poate afla nimic, pagina de CONFIRMARE: unui om care poate
   tocmai a platit nu i se propune sa plateasca din nou.
5. **Cronul** (`/api/cron/gpwebpay-reconciliere`, la minutele 3, 13, ..., 53): „Cronul”.
6. **Caseta platii** din pagina comenzii: „Caseta platii si rambursarea”.

## Starile noastre si cum le citim

    creata          randul e scris, formularul semnat inca nu s-a dat clientului
    trimisa         clientul are formularul ori pagina bancii (state 1, cat pagina e a clientului)
    in_curs         3-D Secure (state 2) ori autorizarea plecata la banca clientului (state 3)
    preautorizata   PENDING_CAPTURE (state 4): bani BLOCATI
    platita         CAPTURED (state 7, 8): bani intrati, nimic intors
                    PARTIAL_PAYMENT (state 7, 8, 11, 12): in parte, NU STIM CAT (opreste marcarea automata)
                    REFUNDED (state 11, 12), ori REVERSED pe un rand vazut platit: intoarsa TOATA
    respinsa        UNPAID cu state 6, 13, 14 (motivul `UNPAID_<state>`); REVERSED pe o blocare (`ANULATA_LA_BANCA`,
                    eticheta „Anulată la bancă”); raspunsul semnat 28, 30, 32, 37-40, 46, 83, 85, 300
    expirata        UNPAID cu state 20, 21; state 1 ori 2 dupa intoarcere ori dupa timp; raspunsul semnat 50 ori 35;
                    fara serviciu web, pagina moarta fara intoarcere (`MOTIV_FARA_INTOARCERE`)
    eroare          n-a pornit: formularul respins (raspunsul semnat 1-6, 11, 25, 27, 31, 82, iar serviciul web spune
                    PRCODE 15, „negasita”), ori randul „creata” al carui formular nu s-a cerut

`status` se citeste si cu numele intreg, si cu prescurtarea din tabel (`CA`, `PP` ...), dar numai impreuna cu un
`state` care i se potriveste: o pereche nepotrivita (ori necunoscuta) e „nelamurit” si nu misca nimic. La fel o citire
fara bani pe un rand vazut platit ori blocat (fara anulare): banca nu „pierde” bani incasati; se intreaba din nou.

Raspunsul semnat adus de client cu orice alt cod (14, 20, 26, 1000, ori 0 cu SRCODE nenul) e „nestiut”: se intreaba
serviciul web, iar raspunsul singur nu inchide nimic. Un „formular respins” semnat se intreaba INTAI la serviciul web:
clientul poate trimite din nou, modificat, formularul unei plati deja facute.

O stare nu se intoarce: `platita` e finala si bate orice; `preautorizata` iese numai spre `platita` ori (anulata)
`respinsa`; `respinsa` si `expirata` sunt finale fata de starile deschise (`treceLaGp`). Un rand fara bani se inchide
numai cu dreptul citirii: cat GPE a semnat „reusit” (o zi) nimic; dupa viata paginii (15 minute din specificatie plus 15
de margine) tot ce nu e autorizare in curs; la intoarcerea clientului ce nu mai e in curs la banca.

## Regulile banilor (`hotarasteBaniiGp`, pura, probata)

Numai pentru `platita` si `preautorizata`:

1. Suma e ce am SEMNAT noi la pornire (`AMOUNT`), fata de totalul comenzii ACUM. Banca nu poate schimba suma semnata.
2. Plata dubla: comanda deja platita printr-o ALTA plata GP webpay (`plata_dubla`); fara plata GP pe comanda,
   `platita_altfel`.
3. Comanda anulata nu se marcheaza platita (`comanda_anulata`); stearsa: `comanda_stearsa`.
4. Alta metoda de plata intre timp: `alta_metoda`. Alt total: `suma_diferita`.
5. Banii intorsi nu mai incaseaza o comanda: orice ban intors (ori „nu stim cat”) opreste marcarea automata; intoarsa
   TOATA, plata nu mai cere nimic.
6. Plata partiala (`PARTIAL_PAYMENT`) nu inchide comanda: `plata_partiala`.
7. Numarul contestat (PRCODE 14 la pornire): `numar_contestat`, inaintea oricarei alte reguli.
8. Pre-autorizarea nu e plata: `asteapta_incasarea`.

Altfel: `marcheaza_platita` (un singur loc, `faEfectul`, dupa regula, cu id-ul platii noastre). Randul platii se scrie
INAINTEA efectelor, cu starea si `updated_at` citite in `WHERE`; un semnal (`semnal`) se revendica pe rand si abia apoi
se spune comerciantului (o singura data). Banii intorsi ai platii care a incasat comanda trec prin regula comuna
(`baniiSAuIntors`); ai unei plati in plus nu muta comanda.

## ⚠⚠ Intrerupatorul cheilor (`chei_refuzate_la`)

Un PRCODE 31 (semnatura noastra respinsa) ori PRCODE 11 (comerciant necunoscut), semnat de GPE, pentru datele de
semnare de acum, OPRESTE tot: metoda dispare de la comanda (`gpwebpayGata`), nimic nu se mai semneaza cu ele (formular,
intrebari, rambursari, verificari), iar comerciantul afla („plățile sunt oprite până scrii din nou cheile”). Il sterge
numai o salvare care schimba datele de semnare si trece verificarea.

⚠⚠ **Il pune NUMAI un raspuns la o cerere a serverului**: intrebarea serviciului web (`aplicaRaspunsulServiciuluiGp`),
rambursarea (`ramburseazaPlataGp`) si „Verifică legătura” (`verificaLegaturaSalvataGp`). NICIODATA raspunsul adus de
client: clientul poate trimite la GPE formularul modificat (alta suma), iar GPE raspunde semnat „semnatura gresita”
(PRCODE 31) chiar pentru plata noastra. Daca asta ar opri platile, orice client ar putea opri platile unui magazin.
Raspunsul adus de client inchide cel mult plata lui (`inchideNepornitaGp`), dupa ce serviciul web spune ca nu o cunoaste
(PRCODE 15) ori nu poate fi intrebat.

Refuzul se noteaza numai pe versiunea datelor cu care s-a semnat (`versiune_chei`, schimbata de server la fiecare
scriere a numarului, a cheilor ori a mediului): un raspuns intarziat pentru cheile vechi nu opreste cheile noi. Scrierea
e o functie a bazei (`gpwebpay_noteaza_refuz`): acelasi cont, aceeasi versiune, numai daca nu e deja pus, in tabelul
privat. Configurarea din mana apelantului se marcheaza pe loc, deci si restul rularii (cronul) se opreste.

## Serviciul web: pornit ori nu (`serviciu_web`)

Specificatia spune ca functiile le porneste acquirerul. `serviciu_web` il pune serverul, din raspunsurile GPE: `""` =
nestiut, `da` = GPE a raspuns semnat la o intrebare, `nu` = PRCODE 25 (operatia nu e ingaduita contului).

Fara serviciu web (`nu`), platile merg, dar:

* starea unei plati se afla NUMAI din raspunsul semnat adus de client;
* cronul nu are pe cine intreba: duce la capat un „reusit” semnat ramas neaplicat, inchide `expirata` plata a carei
  pagina a murit fara intoarcere (`MOTIV_FARA_INTOARCERE`, cu indrumarea spre portal: poate fi platita!) si ii spune
  comerciantului, adunat (cel mult o data la sase ore), ce are de cautat in portal;
* paza banilor intorsi nu lucreaza: o rambursare facuta din portal nu ajunge pe comanda (caseta platii o spune);
* rambursarea si „Verifică la bancă” nu pleaca din Edinio (butoanele nu apar, iar textul spune de ce).

Cand banca porneste serviciul, „Verifică legătura” il afla.

## Salvarea configurarii si „Verifică legătura”

Campurile: „Numărul de comerciant”, „Cheia privată a magazinului” (fisierul `gpwebpay-pvk.key`, PEM criptat), „Parola
cheii private”, „Certificatul GP webpay” (`gpe.signing_test` ori `gpe.signing_prod`, din portal) si mediul (test ori
real). Cheia si parola nu se intorc niciodata in panou: goale inseamna „pastreaza-le”. Campurile n-au `maxLength`
(browserul ar taia pe tacute o cheie lipita); lungimea o judeca serverul, in cuvinte.

* Cheile se DESCHID pe server inaintea oricarei cereri: o cheie care nu se deschide cu parola, una sub 2048 de biti ori
  peste 4096, ori cheia publica a magazinului pusa in locul certificatului GPE nu pleaca nicaieri.
* O verificare pleaca numai cand se schimba ceva din ce vede GPE (cheia ori parola scrise acum, alt numar, alt mediu,
  alt certificat); numai comutatorul nu trimite nimic. Cu datele refuzate, numai certificatul schimbat nu le retrimite.
* Verificarea e O SINGURA cerere (`getPaymentStatus` pe un numar de plata nou, din `gpwebpay_numar_seq`), sub un plafon
  de sase pe ora pe magazin. Urmarea:
  * PRCODE 15 („negasita”, semnat): datele sunt primite; se scriu verificate, cu `serviciu_web` `da`, versiune noua,
    intrerupatorul sters;
  * PRCODE 25: se scriu NEverificate, cu `serviciu_web` `nu`;
  * PRCODE 31 ori 11: nu se scrie nimic (cele salvate raman cum erau: un refuz la salvare spune ceva numai despre datele
    scrise acum);
  * un raspuns care nu se verifica cu certificatul dat: nu se scrie nimic (de regula e certificatul celuilalt mediu, iar
    nicio plata n-ar mai putea fi confirmata);
  * nelamurit (tacere, raspuns neinteles): se scriu NEverificate; prima plata le incearca, iar un refuz pune
    intrerupatorul.
* Scrierea e un petic imbinat in baza (`jsonb_merge_config`), recitit dupa scriere: comutatorul nu poate sterge un
  intrerupator pus de cron cu o clipa inainte.
* „Verifică legătura” trimite datele SALVATE; cu datele refuzate ori cu o cheie care nu se poate citi nu trimite nimic.
  Un refuz aici pune intrerupatorul. Rezultatul se spune si printr-un toast (pagina se reface cand starea se schimba).
* Oprirea metodei merge mereu: comutatorul pus pe „oprit” nu cere nicio cheie.

## Caseta platii si rambursarea

Caseta „Plăți BCR GP webpay” din pagina comenzii arata fiecare plata (cu numarul ei la banca, „Order number”, dupa
care omul o cauta in portal), ce are omul de facut si butoanele. Regula e una singura (`panou.ts`, pura), aceeasi cu a
serverului (`hotarasteBaniiGp`), deci caseta nu poate spune altceva decat face cronul.

* „Verifică la bancă” (cere `comenzi.editeaza`): intreaba serviciul web prin aceeasi poarta ca a cronului
  (`piedicaIntrebariiGp`), plafon 60 pe ora pe magazin. Nu apare pentru o plata nepornita ori intoarsa toata, ori cand
  banca nu poate fi intrebata (textul spune de ce).
* Rambursarea (cere `comenzi.anuleaza`) e numai a TOATEI plati si numai cand serviciul web spune `CAPTURED` (incasata
  intreaga, nimic intors): intai se intreaba si se aplica raspunsul (o rambursare facuta intre timp din portal ajunge
  pe comanda), apoi cererea (`processRefund`) pleaca din registru (`rambursare:gpwebpay:<plata>:<messageId>`). Cererea
  se tine minte in istoric INAINTEA apelului, pe randul neschimbat (doua apasari deodata nu trec amandoua).
  `messageId` = `ednR<n>x<id-ul platii>`, acelasi pentru aceeasi incercare: GPE nu executa de doua ori unul primit
  (PRCODE 80, care NU e refuz: nu stim daca banii au plecat). Unul nou numai dupa un refuz dovedit (18, 20, 15, 25,
  1-6, 11, 31), cel mult 99. Starea comenzii nu se scrie de aici: dupa cerere se intreaba din nou serviciul web, pe
  regula comuna. O rambursare care nu se vede inca la serviciul web pune semnul „de intrebat acum” (cronul o urmareste
  cel mult trei zile), iar caseta nu mai ofera alta pana se lamureste.
* Plata care a platit comanda se rambureaza din caseta „Plată” a comenzii, ca la ceilalti procesatori (fara id: „a
  comenzii” se afla din comanda, nu din buton). Din caseta GP: numai platile in plus ori nelegate („Rambursează plata în
  plus”). In jurnalul magazinului intra numai banii care au plecat acum, cu suma in lei.
* Nu se rambureaza din Edinio: o plata pre-autorizata (se elibereaza din portal), una intoarsa in parte
  (`PARTIAL_PAYMENT`), una cu numarul contestat (PRCODE 14: caseta nu spune niciodata „intoarce-o”, ci „verifica in
  portal”), una cu o rambursare ramasa fara raspuns, ori fara serviciu web.
* Pre-autorizarea (desi cerem `DEPOSITFLAG=1`): incasarea si eliberarea din portalul GP webpay („Deposit”, anularea
  autorizarii; numele din portal sunt NEVERIFICATE).

## Deconectarea

Sterge configurarea (`gpwebpay_config` = null, legat de magazin). Cu plati in drum (starile deschise din ultimele 15
zile, aceleasi pe care le mai intreaba cronul) cere confirmare intr-un dialog al paginii, cu numarul lor; daca nu se pot
numara, nu se sterge nimic. Platile ramase nu se mai pot intreba (`deconectat`): se lamuresc din portal.

## Securitatea

* Cheia privata si parola: cifrate in baza (`CAMPURI_SECRETE.gpwebpay_config`, vederea `store_settings`), scrise din
  panou, niciodata citite inapoi (masca); deschise numai pe server. Cine are cheia poate porni plati si rambursari in
  numele magazinului.
* Certificatul GPE nu e secret (acelasi pentru toti comerciantii, pe mediu).
* `config.ts` se importa si din BROWSER (formularul de comanda): fara `node:` si fara `semnatura.ts`. Foaia surselor
  vitrinei (`vitrina-surse.css`) il numeste: un import nou intr-un modul al vitrinei cere
  `node scripts/foaie-vitrina.mjs --scrie`.
* Rutele publice sunt trei (`start`, `plata`, `intoarcere`), scutite de poarta MFA ca rute de furnizor, toate cu
  plafon si cu forma id-ului judecate inaintea bazei. Plafoane: `pay-start` 10 pe minut pe adresa si 8 pe ora pe
  comanda; pagina formularului 30 pe minut pe adresa; intoarcerea 60 pe minut pe adresa si 12 pe ora pe plata;
  „Verifică la bancă” 60 pe ora pe magazin; verificarile cheilor 6 pe ora pe magazin; vestile adunate: „nu raspunde” o
  data pe zi, „fara intoarcere” o data la sase ore.
* Tabelul `gpwebpay_plati`: RLS, scrie numai serverul, coloanele date browserului pe nume (niciuna secreta), citit de
  membrii magazinului. Cele trei functii (`gpwebpay_numar_nou`, `gpwebpay_noteaza_refuz`, `gpwebpay_noteaza_primire`)
  sunt numai ale serverului, `security definer` cu `search_path` gol.
* Urmele de eroare numesc campurile ori mediul, niciodata valorile (peticul salvarii poarta cheia).
* Pagina formularului are politica ei de securitate: `form-action https:` (regula proprie din `next.config.ts`, dupa cea
  generala, ca la LibraPay: Chrome aplica `form-action` si redirectarii cu care raspunde poarta). Cele doua gazde GPE
  raman si in politica generala, ca plasa.
* Clientul serviciului web: doua operatii (`getPaymentStatus`, `processRefund`), o singura cerere, fara redirectari
  urmate, 25 de secunde, raspuns marginit; antetele numai ale plicului SOAP (nimic care sa numeasca platforma).
* Nicio gazda din mediu (variabile, `localhost`): simulatorul nu are o usa in codul de productie.

## Cronul

`/api/cron/gpwebpay-reconciliere`, la minutele 3, 13, ..., 53 (`vercel.json`), cu secretul de cron, 120 de secunde (din
care 80 de lucru). Sase treceri, ca la eGenius:

1. platile cu semnul „de intrebat acum” (o rambursare pornita din panou, nevazuta inca la serviciul web);
2. platile deschise, pana se afla ce s-a intamplat cu ele: la fiecare rulare cat pagina mai poate fi folosita, apoi
   din ora in ora o zi, la sase ore trei zile, apoi zilnic, cel mult 15 zile; o plata „creata” mai veche de o jumatate
   de ora (formularul necerut) se inchide `eroare`; fara serviciu web, „Serviciul web: pornit ori nu”;
3. platile incasate cu comanda nemarcata (baza cazuta intre stare si comanda): regula se reia;
4. „nu stim cat s-a intors” (PARTIAL_PAYMENT ori o rambursare in curs);
5. plasa: platile inchise fara bani se mai intreaba o zi de la pornire;
6. paza banilor intorsi: TOATE platile incasate din ultimele 120 de zile, la rand (si cele in plus ori nelegate). O
   rambursare facuta din portal se afla numai asa.

⚠ O plata NU iese din starile deschise fara un raspuns de la banca (ori, fara serviciu web, fara moartea paginii). Daca
serviciul web nu raspunde, plata ramane la rand, iar dupa sase ore comerciantul afla (o data pe zi). Dupa trei intrebari
la rand fara raspuns, restul raman pentru rularea urmatoare, socotite PE MEDIU (gazda de test si cea reala sunt altele).
Cronul scrie el insusi numai locul din rand (`interogata_la`); orice alta scriere trece prin regulile din `server.ts`.
O citire picata a platilor e eroare critica si raspuns 503.

## Unde e legat (lista pe care o tine proba de recensamant)

`src/lib/gpwebpay/gpwebpay-legat-peste-tot.test.ts` cade la prima uitare:

* `lib/payment-methods.ts`: tipul, eticheta „Card online (BCR)”, ruta de pornire, `processorReadiness`, reducerea de
  card; `lib/orders/vanzare-confirmata.ts` (`PLATI_ONLINE`); `lib/billing/incasare.ts` („Card”);
  `lib/easysales/mapare-comanda.ts` (platita online);
* textele care enumera procesatorii de card (Setari, facturare, ghidul public): cel putin opt, toate cu „BCR GP webpay”;
* `lib/actions/order.actions.ts` (`gpwebpay_config` in ambele selecturi), `settings/page.tsx`, `store.actions.ts`,
  `lib/pages/integrari-pagini.ts`, `SettingsClient.tsx`, `lib/dashboard/setari-sectiuni.ts` (cautarea);
* pagina Integrari (cardul, legatura, `gpwebpayGata`), siglele `public/integrations/bcr.webp` si `bcr-mic.webp` (cea
  mica la comanda, `h-7`), ghidul `cum-conectezi-bcr-gp-webpay` (`GHIDURI_INTEGRARI`), pagina de confirmare
  (`PROCESATORI_CU_REINCERCARE`);
* `lib/auth/poarta-mfa.ts` si `lib/acces/exceptii-poarta.ts` (cele trei rute), `lib/integrari/secrete.ts`,
  `lib/operatii/registru.ts` (furnizorul), `next.config.ts` (politicile), `vercel.json` (cronul),
  `app/vitrina-surse.css`, `scripts/verifica-tipuri-db.mjs` (`IN_ASTEPTARE`), `types/database.types.ts`;
* pagina de configurare, panoul, caseta comenzii si `OrderDetailClient.tsx` (rambursarea platii comenzii);
* `docs/README.md` (fisa asta) si `docs/plati/REINCERCAREA-PLATII.md`.

## Probele

    node --import ./scripts/tests/register.mjs --test \
      src/lib/gpwebpay/*.test.ts src/app/api/gpwebpay/portile-rutelor.test.ts

| fisier | probe | ce tine |
| --- | --- | --- |
| `semnatura.test.ts` | 22 | cheile (deschiderea, marimea, felul), semnarea si verificarea pe octeti |
| `formular.test.ts` | 7 | pagina formularului: trimiterea singura, „inapoi” din pagina bancii, valorile escapate |
| `cerere-si-soap.test.ts` | 34 | formularul (ordinea, campurile), plicul SOAP si citirea lui marginita |
| `raspuns.test.ts` | 34 | raspunsul adus de client: dupa nume, nume repetate, octeti, `DIGEST1` |
| `config.test.ts` | 32 | forma configurarii, „gata”, poarta intrebarii, textele campurilor |
| `client.test.ts` | 24 | serviciul web: semnaturi, Fault-uri, tacere, redirectari, `messageId` |
| `stari.test.ts` | 38 | citirea starilor, regula banilor, erorile, tacerile |
| `server.pornire.test.ts` | 57 | pornirea si pagina formularului (o singura data, porniri deodata, 503) |
| `server.stare.test.ts` | 136 | aplicarea citirilor si a raspunsului semnat, semnalele, intrerupatorul |
| `server.rambursare.test.ts` | 47 | rambursarea: ordinea, registrul, `messageId`, PRCODE 80, refuzurile |
| `intoarcere.test.ts` | 57 | intoarcerea cap-coada, cu baza din memorie si GPE de proba |
| `reconciliere.test.ts` | 101 | cele sase treceri, fara serviciu web, tacerile pe mediu |
| `salvare.test.ts` | 65 | planul salvarii, verificarea, urmarile, peticul |
| `panou.test.ts` | 54 | caseta: etichete, indrumari, cand apar butoanele |
| `din-panou.test.ts` | 43 | actiunile casetei: piedicile, rambursarea platii comenzii, deconectarea |
| `portile-rutelor.test.ts` | 29 | cele trei rute rulate: plafoane, forma id-ului, antete, 503 |
| `gpwebpay-legat-peste-tot.test.ts` | 61 | recensamantul (lista de mai sus si ordinea pasilor) |

Total: 841. GPE-ul de proba (`gpe-de-proba.ts`, `lumea-de-proba.ts`) semneaza cu chei facute la rulare; baza din
memorie (`baza-de-proba.ts`) are indexul „in pregatire” din migratie.

## Proba cap-coada cu un simulator

**Facuta pe 07.12.2026**, pe baza DEMO (nu pe productie), cu serverul local (`next dev`) si cu un simulator GPE scris
de noi dupa specificatii, tinut in afara depozitului (in dosarul de lucru al sesiunii). In codul de productie nu exista
nicio portita de proba. Spre GP webpay n-a plecat niciun octet: cele 136 de cereri ale serverului spre gazda de test
GPE au fost intoarse toate spre simulator; inainte de pornire, paza a oprit trei cereri de proba (serviciul web real,
alta gazda GP webpay, `order.do` de test); in jurnalul intermediarului (tot ce a cerut browserul) nu apare nicio gazda
GP webpay.

Cum e facuta (aceleasi piese ca la UniCredit eGenius):

* Serverul local asculta numai pe `127.0.0.2:3010`. Un preload CommonJS inlocuieste `fetch`: gazda de test GPE merge
  la simulator (`127.0.0.1:8941`), orice alta gazda GP webpay e oprita, fiecare cerere intra in jurnal.
* Browserul umbla numai prin `localhost:3011`, un intermediar care rescrie in pagina formularului numai `action` si
  `form-action` (din CSP) spre simulator: 34 de pagini rescrise, cate una pe plata. O pagina care ar mai pomeni gazda
  GPE nu ajunge la browser.
* Simulatorul are perechea lui de chei „GPE” si cheia magazinului, facute pentru proba (ale nimanui). Tine platile ca
  poarta: `order.do` (verifica semnatura formularului si numarul deja folosit), pagina cardului cu butoane (platit;
  refuzat de banca, de 3-D Secure ori de antifrauda; lasat in 3-D Secure ori in autorizare; fereastra inchisa;
  „inapoi” fara raspuns), intoarcerea prin GET ori POST, cu `RESULTTEXT` in Windows-1250 ori UTF-8, cu `MD` intreg
  ori numai cu id-ul, cu un camp necunoscut in plus ori cu semnatura stricata. Raspunde la `getPaymentStatus` si
  `processRefund` si are o consola pentru ce face comerciantul in portal (incasare, eliberare, anulare automata a
  blocarii, rambursare partiala ori totala) si pentru purtarea portii (serviciul web cu 503, rambursarea refuzata
  pana la inchiderea lotului zilei, alta cheie a magazinului asteptata, un numar de plata folosit de alt program).
* Migratia s-a aplicat pe DEMO in opt bucati, dupa repetitia pe o baza goala (PGlite): cele 17 amprente ale
  obiectelor sunt aceleasi ca la repetitie; inventarul bazei: 6.775 -> 6.879 de obiecte, 104 adaugate (toate GP
  webpay), 0 scoase, 4 schimbate (constrangerea registrului, `setari_permisiunile_coloanei`, `store_settings_upd`,
  vederea `store_settings`).
* Cronul s-a rulat de mana, cu secretul local, numai ca parte a probei.

Ce s-a probat (dupa fiecare: baza, caseta din pagina comenzii si vestile, citite):

1. Comanda din vitrina pana la plata (#1391): formularul, pagina cardului din simulator, „Comanda plasata!”, comanda
   platita; apoi rambursarea din pagina comenzii: intai refuzata semnat de poarta (simulatorul refuza rambursarea pana
   la inchiderea lotului zilei, una din formele posibile: „Ce nu stim”), fara niciun ban intors, apoi aplicata:
   comanda „Rambursată”.
2. Refuzuri pe pagina bancii: de banca emitenta, de 3-D Secure, de antifrauda (#PGP01-#PGP03); renuntarea (#PGP04),
   intoarcerea fara plata (#PGP05, #PGP12), fereastra inchisa pana la moartea paginii (#PGP11): pagina de esec cu
   reincercare, randul inchis cu motivul lui; dupa un refuz, reincercarea plateste (#PGP07).
3. Plata facuta fara intoarcere (#PGP08) ori terminata tarziu in 3-D Secure (#PGP09, inchisa intre timp `expirata`):
   cronul a marcat comenzile platite (banii bat orice); refuzata tarziu in autorizare (#PGP10, prima plata): cronul a
   inchis-o `respinsa`.
4. Pre-autorizari (banca blocheaza banii in loc sa-i incaseze): incasata din portal (#PGP13) = comanda platita (apoi
   rambursata din caseta); eliberata (#PGP14) ori anulata automat (#PGP15) = „Anulată la bancă”, comanda neplatita,
   comerciantul afla.
5. Raspunsul semnat in toate formele lui (#PGP22-#PGP26): `MD` numai cu id-ul, un camp necunoscut in plus, semnatura
   stricata (nu se aplica; starea o spune serviciul web), `RESULTTEXT` in UTF-8 ori Windows-1250, semnat intr-o codare
   si trimis in cealalta.
6. Serviciul web cazut (503) la intoarcere (#PGP19, #PGP28): clientul ajunge pe confirmare, comanda se marcheaza din
   raspunsul semnat.
7. Plata dubla (#PGP16, doua plati ale aceleiasi comenzi): comanda ramane platita o data, plata in plus e semnalata si
   rambursata din caseta. Trei porniri deodata (#PGP17): una trece, doua primesc 409 (plata se pregateste deja).
8. Comanda anulata (#PGP17) ori cu suma schimbata (#PGP18) in timpul platii: nu se marcheaza platita, comerciantul
   afla, rambursarea din caseta merge. La #PGP18 poarta a aplicat rambursarea, dar a raspuns 503: operatia a ramas
   nelamurita (nimic marcat), iar cronul a gasit-o `REFUNDED`, a marcat-o si a lamurit operatia din registru.
9. Numarul platii folosit deja de alt program pe acelasi cont (#PGP20, PRCODE 14): plata „cu numar contestat”,
   comanda NU se marcheaza, comerciantul verifica in portal.
10. Formularul trimis a doua oara (#PGP21, ca la „inapoi” ori la reincarcare; poarta raspunde PRCODE 20): pagina de
    esec pentru a doua trimitere, apoi plata de pe prima pagina a cardului = comanda platita.
11. Rambursari din portal: partiala (#PGP22: comanda ramane platita, caseta „in parte, nu stim cat”), totala (#PGP23:
    aflata la apasarea pe rambursare din caseta, care intreaba intai banca: nimic trimis, comanda „Rambursată”).
12. Rambursarea aplicata de poarta fara niciun raspuns (#PGP27): dupa 25 de secunde, „nu stim daca s-a facut” (nimic
    marcat); a doua apasare a fost oprita de registru (o rambursare nelamurita nu se retrimite); verificarea la banca
    a gasit-o `REFUNDED`: comanda „Rambursată”, operatia lamurita. Una refuzata semnat (#1391, PRCODE 20) nu marcheaza
    nimic si se poate reincerca. Toate cele 7 operatii din registru s-au incheiat (6 reusite, 1 esuata).
13. Plafonul intoarcerilor (#PGP30): dupa doua intoarceri, alte 12 incarcari ale paginii de intoarcere in aceeasi ora
    au pus numai 10 intrebari la serviciul web (plafonul: 12 pe ora pentru o plata); peste el, nicio intrebare.
14. Cheile refuzate (simulatorul astepta alta cheie a magazinului): pornirea refuza (400), cronul nu mai trimite nimic
    (0 cereri spre poarta); dupa cheia buna, plata merge din nou cap-coada (#PGP10, plata a doua).
15. Deconectarea: cronul nu mai intreaba nimic, iar o rambursare din caseta nu mai trimite nimic spre poarta.

La sfarsit, configurarea GP webpay a magazinului de proba a fost DECONECTATA din panou (purta un numar de comerciant
si chei de proba: fara simulator, o plata pornita de acolo ar fi trimis date nascocite la gazda GPE).

⚠ Ce NU e proba asta: o plata printr-un cont GP webpay. Un simulator dovedeste ca doua parti scrise dupa ACEEASI
specificatie se inteleg si ca regulile noastre despre bani se tin cap-coada, in browser si in baza; nu dovedeste ca
GPE se poarta ca specificatia.

## Ce au gasit probele (reparat)

* Proba in browser (07.12.2026):
  - ⚠⚠ `RESULTTEXT` cu diacritice in Windows-1250, venit prin adresa (GET; #PGP01, #PGP06): Next reface interogarea
    cererii ca UTF-8 inainte de proxy si de ruta, deci octetii ne-UTF-8 devin U+FFFD si raspunsul semnat nu se mai
    poate verifica. Aplicatia il socotea semnatura gresita: alarma de certificat (falsa) si, in caseta, „nu se
    verifică cu certificatul”. Acum are motivul lui (`MOTIV_TEXT_STRICAT_PE_DRUM_GP`), fara alarma, cu textul lui in
    caseta; starea o spune serviciul web. Prin POST octetii ajung neatinsi, iar „reusit”-ul (`OK`) e ASCII.
  - ⚠⚠ Un „reusit” semnat adus din nou (pagina de intoarcere reincarcata, ori cu serviciul web cazut) marca platita o
    plata pre-autorizata, cu banii doar blocati (#PGP29). Acum un raspuns semnat nu misca o pre-autorizare; numai
    serviciul web o duce mai departe (#PGP30: ramasa pre-autorizata, apoi incasata din portal = platita).
  - O plata marcata platita din raspunsul semnat cu serviciul web cazut, pe care banca o arata apoi doar blocata ori
    neluata (#PGP28), lasa numai o urma critica pentru noi; acum comerciantul afla, o data, inainte sa trimita marfa.
  - Caseta operatiilor externe ramase in asteptare (comuna tuturor furnizorilor) arata id-ul furnizorului (`gpwebpay`,
    `fancourier`) in locul numelui; acum numele vine de pe server (`numeFurnizor`, ca in mesajele registrului).
  - Avertismentul „1 Issue” din `next dev`, la sfarsit, nu e al aplicatiei: hidratare stricata de o extensie din
    Chrome (atributul `cz-shortcut-listen` pe `<body>`).
* Proba mutatiilor (08.12.2026):
  - ⚠⚠ Un „reusit” semnat ramas neaplicat pe o plata inchisa fara vorba bancii (`status_banca` gol: inchisa la moartea
    paginii fara intoarcere, ori de un refuz semnat) nu era aplicat de cron. Intoarcerea il aplica peste orice stare
    (banii bat orice), dar daca scrierea ei picase (baza), comanda ramanea neplatita pe magazinele fara serviciu web,
    ori cu el cazut, ori cu cheile refuzate. Acum cronul il aplica si acolo; nu si peste o plata inchisa de serviciul
    web (doua raspunsuri ale bancii care se bat cap in cap), o pre-autorizare, una platita ori una nepornita.
  - Un raspuns al serviciului web rupt pe drum (citirea corpului cazuta) se spunea „mult mai lung decât unul
    adevărat”; acum „s-a rupt în timpul răspunsului” (`RETEA`). In ambele cazuri raspunsul nu se citeste.
  - ⚠ O parola GRESITA a cheii private trece uneori de umplutura (masurat pe Node 24: cam una din 150 la cheile PKCS#8
    cu AES, cam una din 500 la cele PKCS#1 cu 3DES); OpenSSL nu mai spune atunci „bad decrypt”, ci ca nu poate citi
    cheia. Panoul spunea „Nu recunosc cheia privată” (fisierul gresit) unui om care gresise doar parola. Acum, la o
    cheie criptata care nu se poate citi, se spun amandoua („ori nu e lipit tot fișierul, ori parola nu e a ei”); la
    o cheie pastrata (deschisa cand a fost salvata) se spune parola. Aceeasi pricina facea sa pice, la intamplare,
    probele cu chei facute la rulare si o parola gresita: 7 mutatii pareau prinse numai de ele. Reluate in runda 3,
    pe chei de proba alese sa nu treaca de umplutura cu nicio parola gresita din probe: trei nu le prindea de fapt
    nimic (au primit probe; „Proba mutatiilor”).
  - ⚠ Citita cu clientul omului (checkoutul, panoul), parola e CIFRATA: `enc.v1.` si base64 rupt pe randuri de 76 de
    semne (masurat pe DEMO: 108 semne pentru o parola de 18, 606 pentru una de 128 de semne de trei octeti). Cititorul
    configurarii o primea numai pana la 600 de semne: o parola foarte lunga, cu diacritice ori semne ca `€` si `„`,
    parea lipsa, iar metoda disparea din checkout. Acum pana la 1024. Probele foloseau o forma cifrata scurta, fara
    randuri, care trecea si ca parola in clar; acum au forma adevarata.
  - O cheie ori o parola SCRISA in panou care incepe cu `enc.v1.` nu s-ar fi cifrat in baza (`privat.cripteaza` o
    socoteste deja cifrata): ar fi ramas acolo in clar si s-ar fi citit goala. Forma o refuza acum.
  - ⚠ Proba si codul aveau acelasi oracol: GPE-ul de proba semna raspunsul cu ordinea campurilor luata din codul de
    productie, deci o ordine gresita in cod ar fi fost „semnata” la fel si de GPE-ul de proba. Acum ordinea din
    specificatie e scrisa de mana in proba.
  - Pagina formularului (trimiterea automata, „inapoi” din pagina bancii, escaparea valorilor) nu avea nicio proba;
    acum are (`formular.test.ts`).
  - Cand nota intoarcerii clientului pierdea cursa cu alta scriere a platii si n-avea nimic de marcat, codul dadea
    mai departe randul citit inainte, iar hotararile de dupa se luau pe el: cu setarile necitite, un „reusit” semnat
    tinut minte intre timp de alta intoarcere ducea clientul la „plata nu s-a putut verifica”, nu la confirmare. Acum
    merge mai departe randul proaspat (runda finala, „Proba mutatiilor”).
  - Doua nume pe care nu le folosea nimeni, sterse: `cheiRefuzateGp`; `LUNI_RAMBURSARE_GP` (termenul de 13 luni al
    rambursarilor il tine GPE; ramane scris in `reconciliere.ts`).
  - Scapatele care aratau probe lipsa (nu greseli de cod) au primit probe noi, intre ele: gardele concurentei (doi
    cititori deodata, revendicarile semnalelor, banii intorsi dati inapoi), textele vestilor catre comerciant,
    pauzele fiecarei treceri a cronului si numaratoarea tacerilor, o scriere picata a locului din rand; la client,
    timpul maxim (25 de secunde), mesajele caderilor, o declaratie „cp1250”, SRCODE-ul pastrat; la cititorul XML, o
    entitate fara `;` „inchisa” de textul de dupa ea, o bara in `subStatus` care muta granitele campurilor semnate
    (`status` lipsa si `subStatus` „CAPTURED|...”: acelasi sir semnat), un camp dublu, lipsa ori cu elemente in el
    (codul ar fi ARUNCAT in loc sa refuze), o valoare cu diacritice semnata de altcineva (a doua incercare, in
    Windows-1250, n-o primeste), caracterele de control din textul unui Fault (ajung in jurnal si in panou). In runda
    2: la intoarcere, configurarea schimbata dupa pornire (alt comerciant ori alt mediu: raspunsul nu se crede),
    certificatul salvat care nu se citeste (fara alarma de semnatura), plafonul trecut (un raspuns SEMNAT se tine
    minte, unul nesemnat nu lasa urma), cheile respinse (fara a doua veste); la raspuns, AMANDOUA semnaturile cerute
    (`DIGEST` si `DIGEST1`) si caracterele de control din `RESULTTEXT`; la salvare, numarul de comerciant curatat de
    spatii si parola NU (spatiile pot fi ale ei), un comutator stricat din formular (= oprita), un numar nou nepotrivit
    dat de baza (nimic la banca), o scriere care nu se regaseste la recitire (nesalvata); pagina formularului, intreaga;
    la caseta platii, o stare necunoscuta, banii intorsi socotiti numai la o plata intrata, fiecare avertisment pe
    cazurile lui si codurile din istoric numai in forma lor intreaga; la actiunile panoului, ramurile de esec (o
    deconectare, o verificare ori o rambursare nereusita nu se mai pot spune reusite fara sa cada recensamantul).

## Proba mutatiilor

Fiecare regula despre bani, despre chei si despre porti se strica pe rand, cu cate o schimbare mica in cod (o garda
scoasa, o comparatie intoarsa, o constanta schimbata), iar probele se ruleaza de fiecare data. La GP webpay fiecare
mutatie ruleaza TOATE probele procesatorului (cele 17 fisiere de mai sus si sapte recensaminte comune: 24 de
fisiere; rundele 1 si 2 au rulat pe 23, fiindca `formular.test.ts` s-a scris din scapatele rundei 2), nu numai pe ale
modulului ei. „Prinsa” = cel putin o proba a cazut. „Scapata” = nu a cazut nimic. Uneltele
si loturile stau in afara depozitului; dupa fiecare mutatie fisierul se pune la loc si se compara octet cu octet cu
copia de dinainte.

* **Runda 1** (08.12.2026), modulele cu regulile banilor; scapatele au primit probe noi (ori s-au dovedit
  echivalente), apoi s-au rulat din nou:
  - starile (`stari.ts`, 129): 114 prinse; din 15 scapate, 14 prinse dupa probe noi, 1 echivalenta;
  - serverul (`server.ts`, 425, in patru loturi): 265 prinse (trei numai la intamplare: mai jos); din 160 scapate,
    152 prinse dupa probe noi,
    8 echivalente;
  - cronul (`reconciliere.ts`, 126): 91 prinse si una iesita „stricata” (R063: stergerea unui `if` lasa un `else` fara
    pereche; rescrisa, prinsa); din 34 scapate, 28 prinse dupa probe noi si dupa reparatia cronului („Ce au gasit
    probele”), 6 echivalente;
  - clientul serviciului web (`client.ts`, 48): 33 prinse; din 15 scapate, 10 prinse dupa probe noi si dupa
    reparatia clientului, 5 echivalente;
  - plicul SOAP si cititorul XML (`soap.ts`, 71): 52 prinse; cele 19 scapate, prinse toate dupa probe noi.
* **Runda 2** (08.12.2026), celelalte module, pe codul de dupa reparatii; scapatele au primit probe noi (ori s-au
  dovedit echivalente), apoi s-au rulat din nou (runda 3):
  - raspunsul adus de client (`raspuns.ts`, 45): 38 prinse; cele 7 scapate, prinse dupa probe noi (intre ele, ordinea
    campurilor scrisa de mana dupa specificatie, nu luata din cod: „Ce au gasit probele”);
  - semnatura si cheile (`semnatura.ts`, 27): 23 prinse; cele 4 scapate, prinse dupa probe noi;
  - cererea si codarile (`cerere.ts`, 31; `codari.ts`, 6): 33 prinse; cele 4 scapate, prinse dupa probe noi;
  - pagina formularului (`formular.ts`, 13): una prinsa; cele 12 scapate, prinse de `formular.test.ts`, scris atunci;
  - intoarcerea clientului (`intoarcere.ts`, 41): 27 prinse; cele 14 scapate, prinse dupa probe noi;
  - configurarea (`config.ts`, 71): 56 prinse; din 15 scapate, 12 prinse dupa probe noi si dupa reparatiile
    cititorului, una echivalenta si doua pe cod sters (doua nume pe care nu le folosea nimeni);
  - salvarea (`salvare.ts`, 77): 67 prinse; din 10 scapate, 8 prinse dupa probe noi, 2 echivalente;
  - caseta platii (`panou.ts`, 146): 122 prinse; din 24 scapate, 20 prinse dupa probe noi, 4 echivalente;
  - actiunile panoului (`gpwebpay.actions.ts`, 31): 28 prinse; cele 3 scapate (ramurile de esec: o deconectare, o
    verificare ori o rambursare nereusita spusa reusita), prinse dupa recensamant;
  - cuvintele (`cuvinte.ts`, 1), actiunile casetei (`din-panou.ts`, 50) si cele patru rute (31): toate prinse;
  - scapatele rundei 1, reluate cu probele lor noi (server 11, cron 34, client 13, SOAP 19): toate prinse.
* **Prinse numai la intamplare, reluate**: V146, V151, V180, V281, V343, V405 (serverul) si Q035 (raspunsul) cadeau
  numai pe proba care pica la intamplare (parola gresita trecuta de umplutura, „Ce au gasit probele”). Pe probele
  facute deterministe (runda 3), patru prinse; trei scapate, deci nepazite: V180 (formular respins semnat, iar
  randul a aflat altceva de la banca intre citire si scriere: raspunsul, poate mai vechi, nu se aplica), V281
  (numarul contestat tinut minte si cand randul se misca intre timp), V405 (vestea „nu am putut verifica” fara
  comenzi repetate ori goale). Au primit probe noi si s-au rulat din nou (runda 4): prinse toate trei.
* **Mutatiile reparatiilor**: cronul care aplica „reusit”-ul semnat ramas pe o plata inchisa fara vorba bancii
  (F01-F05), raspunsul serviciului web rupt pe drum (G01-G03), textul stricat pe drum de server (E01-E04), parola
  gresita trecuta de umplutura (Z01-Z09), parola cifrata lunga si `enc.v1.` scris de mana (Y01-Y03): toate 24
  prinse.
* **Echivalente** (codul stricat se poarta la fel; nicio proba nu le poate deosebi):
  - S008: `expirata` si `respinsa` au acelasi rang, iar `>=` lasa locul celei noi: regula generala da acelasi
    rezultat ca ramura scrisa anume;
  - V113: cheia deschisa e RSA de 2048-4096 biti, deci semnarea formularului nu cade si nu da un sir gol;
  - V147, V148, V164: cu `inainte = platita`, citirea da numai `platita` ori „nelamurit” (care iese mai sus), deci
    „platita” inseamna si „la zi”; `intors_bani` si semnalul incasarii neconfirmate se scriu numai pe o plata platita;
  - V203: singurul apelant al lui `spuneIncasareNeconfirmata` o cheama numai pentru o plata `platita`;
  - V315: `treceLaGp` da mereu ori starea veche ori pe cea noua; cand starea se schimba, e chiar cea semnata;
  - V367: `istoric` e mereu o lista (constrangerea `gpwebpay_plati_istoric_check`);
  - V377: scrierea are loc numai cand randul tocmai a fost scris de altcineva; aceeasi valoare scrisa din nou nu
    schimba nimic citit;
  - R049, R051, R052, R053, R056, R082: filtrele interogarii cronului (numar necontestat, nimic intors, metoda,
    starea comenzii si a platii ei, suma intoarsa nestiuta), repetate in cod dupa citire: baza le aplica deja;
  - C012: Node are ICU intreg, deci decodarea Windows-1250 nu intoarce niciodata `null`;
  - C014, C015: aceleasi verificari ale numarului de comerciant si ale numarului platii le face si `sirulIntrebariiGp`;
  - C017: suma e data mereu; si 0, si `NaN` sunt refuzate;
  - C044: id-ul facut de noi are mereu forma ceruta;
  - N025: un sir JSON nu are campuri cu nume: o lista citita ca obiect da aceleasi valori implicite ca `{}`;
  - L006: tot ce scrie salvarea e deja in forma cititorului, deci peticul scris si cel recitit sunt la fel;
  - L049: `String(null)` nu trece de forma numarului, deci garda lui `null` repeta ce face forma;
  - A022: „reusit semnat” se citeste numai dupa ramura „reusit fara bani”, deci conditia scoasa nu mai conteaza;
  - A024, A027: suma de rambursat e 0 la o plata neintrata ori intoarsa toata, deci butonul e oprit oricum;
  - A076: o pre-autorizare de incasat n-are motiv, deci motivul aratat iese gol si fara conditia scoasa;
  - A016 (judecata in runda finala): „in plus” vine numai din „plata dubla”: comanda platita poarta id-ul ALTEI
    plati, iar banii nu s-au intors toti, deci plata nu e a comenzii si nu e intoarsa toata: conditia scoasa e mereu
    adevarata acolo.
* **Socotite intai echivalente, apoi prinse**: V228 si V259 (comanda recitita dupa ce a fost marcata rambursata):
  hotararea e aceeasi pe comanda veche si pe cea recitita, dar o recitire picata da „reincearca”; proba noua o tine.
* **Runda finala** (08.12.2026, dupa porti): toate cele 1391 de mutatii (cele 24 de loturi intregi, oricare le
  fusese verdictul, cu mutatiile reparatiilor si cu cele rescrise pe randurile schimbate de reparatii), fiecare pe
  toate cele 24 de fisiere de probe: 1362 prinse si 29 scapate, nimic stricat ori blocat. Dintre scapate, 27 sunt
  echivalentele judecate inainte (mai sus). Pe celelalte doua le „prindea”, in rundele 1 si 2, numai cate o proba
  care pica la intamplare, si nu fusesera reluate in runda 3:
  - A016: echivalenta, judecata acum (mai sus);
  - V374: o greseala, reparata („Ce au gasit probele”): cand nota intoarcerii pierdea cursa cu alta scriere si n-avea
    nimic de marcat, codul dadea mai departe randul citit inainte. Doua probe noi; apoi mutatiile notei si cele ale
    intoarcerii, reluate pe codul reparat (runda 5: 59, intre ele T01, randul vechi pus la loc): prinse toate, afara
    de V377 (echivalenta). Cele cinci porti, din nou, pe codul reparat.

⚠ Ce NU dovedeste proba mutatiilor: ca regulile sunt cele bune, nici ca banca se poarta ca specificatia. Dovedeste
numai ca regulile scrise sunt pazite de probe.

## Ce nu stim (se afla numai cu un cont de test ori cu un comerciant)

* daca numarul de comerciant si cheile sunt aceleasi pentru test si real ori altele (le scriem pe mediu, iar o plata
  ramane a mediului ei: o alta configurare nu o mai intreaba);
* cat traieste pagina de plata (specificatia spune doar „circa 15 minute”; socotim 15 minute plus 15 de margine);
* numele din portal („Deposit”, anularea autorizarii, „Order number”): NEVERIFICATE, scrise dupa specificatie;
* in ce ordine judeca serviciul web o intrebare (comerciantul, semnatura, functia pornita, existenta platii): luam
  PRCODE 15 („negasita”, semnat) drept dovada ca restul a trecut;
* daca serviciul web cere `SOAPAction` (trimitem `""`, ca in SOAP 1.1);
* cum vine `RESULTTEXT` (Windows-1250 ori UTF-8, cu ori fara diacritice) si daca GPE intoarce prin GET ori prin POST
  (le primim pe amandoua; prin GET, diacriticele in Windows-1250 nu se pot verifica: „Limite stiute”);
* cum raspunde `order.do` la trimiterea formularului (redirectare ori pagina): de aceea `form-action https:`;
* daca `processRefund` merge inainte de inchiderea zilei ori cere alta operatie;
* ce coduri de limba primeste pagina (`LANG`) si schema `ADDINFO` (datele PSD2);
* daca serviciul web e pornit din oficiu pentru comerciantii BCR.

## Limite stiute (ramase asa, cu buna stiinta)

* Fara serviciu web: fara paza banilor intorsi, fara rambursare si fara „Verifică la bancă” din Edinio; o plata a carei
  pagina moare fara intoarcere se inchide `expirata` cu indrumarea spre portal.
* Rambursarea partiala: numai din portal; apoi caseta spune „in parte, nu stim cat” (PARTIAL_PAYMENT).
* Pre-autorizarea: incasarea si eliberarea numai din portal.
* Un raspuns intors prin adresa (GET) cu diacritice in Windows-1250 in `RESULTTEXT` nu se poate verifica (Next
  reface adresa ca UTF-8): fara alarma, starea o spune serviciul web; fara el, plata ramane deschisa pana o inchide
  cronul. „Reusit”-ul (`OK`) e ASCII, deci nu-l atinge. Prin POST nu se intampla.
* Numarul contestat (PRCODE 14): banii aratati pot fi ai altei vanzari; comerciantul verifica in portal.
* Fara date ale cumparatorului la banca (`ADDINFO`): pot aparea mai multe autentificari 3-D Secure.
* Un „reusit” semnat fara bani la serviciul web tine pagina de confirmare si opreste o plata noua o zi; dupa un sfert
  de ora comerciantul afla (`succes_fara_bani`).

## Inainte de primul magazin (pasii comerciantului, din ghid)

1. Contractul cu BCR pentru plata cu cardul online: numarul de comerciant si accesul in portalul GP webpay.
2. In portal: cheia privata (fisierul `gpwebpay-pvk.key`, cu parola aleasa atunci) si certificatul GP webpay al
   mediului (`gpe.signing_test` ori `gpe.signing_prod`).
3. Cerut bancii: serviciul web GP webpay pornit pentru cont (altfel: „Limite stiute”).
4. In Edinio: Integrari > BCR GP webpay, intai in mediul de test, apoi „Verifică legătura”.
5. Setari > Metode de plata: „Card online (BCR)”.

## Lansarea (facuta pe 08.12.2026, lansarea unica)

Pasii 1-3, facuti; pasul 4 ramane pentru primul magazin.

1. Migratia `migrations/2027-03-04-gpwebpay.sql` pe productie, INAINTE de deploy (S-A APLICAT INAINTE DE DEPLOY):
   `gpwebpay_config` intra in aceleasi `select`-uri ca ceilalti procesatori, iar o coloana lipsa rupe toata
   interogarea. Dupa LibraPay, ING WebPay si eGenius (ordinea fisierelor); constrangerea registrului se schimba numai
   daca are forma stiuta (cu `viva`). Paza si lista: memoria lansarilor cu migratie.
2. Fisierul se muta in `migrations/` si iese din `IN_ASTEPTARE`; tipurile se regenereaza (`npm run tipuri-db`); harta
   bazei (`permisiuni-baza.ts`) primeste coloanele; proba „migratia ASTEAPTA” din recensamant se intoarce pe dos.
3. Nicio variabila noua in Vercel (cheile sunt ale fiecarui magazin). Cronul e in `vercel.json`.
4. Primul magazin: intai mediul de test (`test.3dsecure.gpwebpay.com`), apoi o plata reala mica, rambursata, inainte de
   bani reali. Ce se masoara atunci: „Ce nu stim”.

## Ramase pe DEMO (de curatat impreuna cu proprietarul, nu singur)

* 31 de comenzi de proba ale magazinului de proba (#1391 si #PGP01-#PGP30), cu adrese nascocite, si cele 34 de plati
  GP webpay ale lor (11 `respinsa`, 4 `expirata`, 19 `platita`); 7 operatii GP webpay in registrul operatiilor
  externe.
* Migratia GP webpay (tabelul `gpwebpay_plati`, sirul, functiile, coloanele din setari si din comenzi), aplicata pe
  DEMO.
* Configurarea GP webpay a magazinului de proba: DECONECTATA (nimic ramas acolo).

## Ce ramane de facut

* curatenia de pe DEMO, impreuna cu proprietarul („Ramase pe DEMO”);
* cu primul cont de test GP webpay: masuratorile din „Ce nu stim”, apoi o plata reala mica, rambursata, inainte de
  bani reali.
