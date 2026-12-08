# LibraPay: evidenta integrarii (card online prin Libra Internet Bank, formular semnat, contul fiecarui magazin)

**Stare la 08.12.2026: LANSATA** (lansarea unica, la cererea proprietarului). Migratia
`migrations/2027-03-01-librapay.sql` e in productie (aplicata inaintea codului), codul pe `main`; pe baza DEMO e
aplicata la fel. ⚠ Niciun magazin n-a configurat-o si nicio plata n-a trecut inca printr-un cont LibraPay adevarat.

⚠⚠ **Nu avem cont LibraPay, nici macar de test.** Integrarea e scrisa dupa manualul oficial si probata cap-coada numai
pe un simulator scris de noi dupa acelasi manual (vezi „Proba cap-coada cu un simulator”). Singurul lucru verificat pe
date care vin chiar de la LibraPay e semnatura: exemplul din manual si un raspuns real din 2018. Tot ce e la „Ce nu
stim” se afla abia cu un cont de test. Inainte de bani reali: vezi „Lansarea” si „Inainte de primul magazin”.

Clientul alege „Card online (LibraPay)”, comanda se scrie neplatita, iar browserul lui trimite un formular semnat la
pagina de plata LibraPay (`pay_auth.php`). Ce s-a intamplat cu plata aflam NUMAI din doua mesaje semnate cu cheia
magazinului: intoarcerea clientului (`BACKREF`) si notificarea (IPN). LibraPay nu are, in documentatia publica, niciun
API de intrebat. O plata aprobata marcheaza comanda platita prin aceeasi regula ca la ceilalti procesatori
(`finalizeazaPlataComenzii`). Din Edinio nu pleaca nicio incasare si nicio rambursare: amandoua se fac in Internet
Banking, la LibraPay.

Codul: `src/lib/librapay/` (pure: `config`, `cerere`, `semnatura`, `serializare-php`, `formular`, `primire`, `stari`,
`panou`; server: `server`), `src/app/api/librapay/start`, `src/app/api/librapay/formular/[plata]`,
`src/app/api/librapay/intoarcere`, `src/app/api/librapay/notificare`, `src/app/api/cron/librapay-reconciliere`,
`src/lib/actions/librapay.actions.ts`, panoul `features/librapay` (`LibrapayConfigClient.tsx`), caseta din pagina
comenzii (`components/dashboard/librapay/LibrapayComandaPanel.tsx`), ghidul `cum-conectezi-librapay`.

---

## Care documentatie e cea buna

Proprietarul a gasit doua (05.12.2026):

* `https://www.librapay.ro/documente/LibraPay_implementation_documentation_EN.pdf`: **cea buna.** E manualul
  procesatorului de carduri: formularul semnat, intoarcerea, notificarea IPN, semnatura `P_SIGN`, cardurile de test.
* `https://apibanking.librabank.ro/devportal/`: **nu e pentru asta.** E portalul de API Banking al bancii (conturi,
  plati din cont, PSD2 pentru furnizori terti autorizati). Nu pomeneste LibraPay si nu e un procesator de carduri. Nu
  ajuta nici la citirea starii unei plati cu cardul.

## Sursele, citite cap la cap (05.12.2026), si cat se pot crede

1. **Manualul LibraPay** (PDF-ul de mai sus, oficial). Din el: pasii A-G ai integrarii, cele doua adrese
   (`https://merchant.librapay.ro/pay_auth.php` de test, `https://secure.librapay.ro/pay_auth.php` reala), campurile
   formularului, sirul semnat al cererii si al raspunsului, `ACTION` si `RC`, cardurile de test, IPN-ul „sent by POST
   repeatedly until the merchant's server responds with the message "1"”.
2. **Ghidul bancii pentru Internet Banking** (`https://www.librabank.ro/documente/web_banking/Manual_IBK_alte_operatiuni.pdf`,
   oficial), capitolul LibraPay: filele Dashboard, Comenzi, Configurari. De aici stim ca aprobarea e o pre-autorizare
   (vezi „Pre-autorizarea”).
3. **Intrebarile frecvente pentru comercianti** de pe `librapay.ro` (oficial): decontare T+1 (T+0 la cerere), IPN-ul „se
   poate seta din Sandbox LibraPay”, iar „IPN-ul nu se poate testa de catre comerciant”: il probeaza echipa de suport
   LibraPay.
4. **Ghidul MerchantPro** (`https://help.merchantpro.ro/article/430-configurarea-platii-prin-librapay`, o platforma
   care foloseste LibraPay, actualizat in februarie 2026): numele datelor asa cum le da banca (Nume merchant, Merchant
   Email, URL merchant, Merchant Key, ID Merchant, trimise intr-un PDF), campul IPN din fila Configurari a contului
   LibraPay, si faptul ca exista o functie de incasare apelabila („folosind API-ul procesatorului”), a carei confirmare
   vine pe adresa de notificare „in aproximativ 20 de minute”.
5. **Biblioteci neoficiale** (`boobo94/libra-pay`, `paytic/omnipay-librapay`, `BrTDevil/webrteu-librapay`). Folosite
   numai pentru trei lucruri pe care manualul nu le spune: cum intra in semnatura un camp GOL al raspunsului, numerele
   `TRTYPE` ale incasarii si anularii (21, 24, 25) si un raspuns real din 2018, cu sirul lui semnat, ca vector de
   proba. ⚠ Datele de acces publicate in asemenea pachete NU se folosesc.

## Ce NU are LibraPay, si ce urmeaza de aici

1. **Niciun API de citit starea unei plati.** La PayU si Viva, inainte de orice marcare se intreaba „cat s-a intors din
   plata asta?”. Aici nu avem pe cine intreba. De aceea:
   * comanda se marcheaza platita O SINGURA DATA pe plata, la PRIMA aprobare verificata, si numai daca vestea e
     PROASPATA: plata a pornit de cel mult 3 ore, dupa ceasul NOSTRU. Atunci banii n-au avut cand sa se intoarca;
   * o plata aprobata si NELEGATA de comanda (comanda anulata, alt total, veste tarzie) nu se mai judeca niciodata
     singura. Altfel, o plata veche, anulata intre timp in Internet Banking, ar marca platita comanda de cum ea
     redevine potrivita (reactivata, total readus): marfa ar pleca fara bani. Hotaraste omul, din caseta platii;
   * cronul NU afla plati noi si NU afla bani intorsi. Reia doar ce a ramas neincheiat.
2. **Niciun apel de verificare a datelor de acces.** „LibraPay activ” in panou inseamna doar „avem tot ce cere
   semnatura”, nu „verificat la LibraPay”. O litera gresita se vede abia la prima plata, ca eroare pe pagina LibraPay.
3. **Mesajele de incasare si de anulare nu sunt in manual.** Numerele vin din bibliotecile neoficiale, iar daca
   LibraPay anunta ori nu operatiile facute in Internet Banking nu stim. De aceea ele doar SE TIN MINTE si OPRESC (o
   anulare opreste marcarea automata); nu muta niciodata singure o comanda.
4. **Incasarea si rambursarea din Edinio.** Exista o functie de incasare la LibraPay (sursa 4), dar nu e in manualul
   public. Varianta de acum nu o cheama: fara documentatia ei, un apel care misca bani nu se scrie pe ghicite.

## Pre-autorizarea (ghidul de Internet Banking)

* O plata aprobata ajunge la „Tranzactii spre aprobare”: suma e BLOCATA pe cardul clientului, nu incasata.
* Comerciantul o incaseaza cu „Incaseaza” (banii intra a doua zi), ori o anuleaza cu „Anuleaza” (total, ori incasare
  partiala). Din fila Configurari poate porni incasarea automata a comenzilor sub o suma aleasa de el.
* Neincasata, autorizarea „se va debloca automat dupa 30 de zile”: banii se intorc la client, iar comerciantul ramane
  cu o comanda trimisa si neincasata.
* O tranzactie incasata se mai poate anula 75 de zile. Banca avertizeaza ca multe anulari atrag o analiza de la Visa
  si Mastercard.

Urmarea in Edinio: comanda se marcheaza „platita” la aprobare (asa fac si kitul lor, si platformele care il
folosesc), iar pre-autorizarea se SPUNE peste tot unde omul hotaraste ceva despre bani: caseta platii din pagina
comenzii, semnalarile, pagina de configurare („O plată aprobată nu e încă încasată”) si ghidul din centrul de ajutor.

⚠⚠ **„Pastrezi plata” se spune impreuna cu „incaseaza banii”** (gasit la proba din 06.12.2026). O plata aprobata si
NELEGATA de comanda (alt total, veste tarzie, alta suma) pe care comerciantul o pastreaza isi marcheaza comanda de
mana. Nicaieri nu i se spunea ca banii ei sunt doar blocati: caseta zicea „daca pastrezi banii, marcheaza comanda
platita de mana”, iar dupa marcare, „nu mai e nimic de facut”. Dupa 30 de zile banii s-ar fi deblocat, cu marfa
trimisa. Acum fiecare indrumare si fiecare semnalare care trimite la marcarea de mana spune si incasarea (`PASTREAZA`
si `INDRUMARE` in `panou.ts`, `mesajNelegare` in `server.ts`), iar plata nelegata de pe o comanda marcata de mana cere
incasarea pana cand LibraPay o anunta (`incasata_la`). Doua probe tin regula: una pe indrumari, una pe semnalari.

⚠ Edinio NU aminteste de incasare dupa 20 ori 28 de zile: vezi „Ce ramane de facut”.

---

## Fluxul

1. **Configurarea** (`salveazaConfigLibrapay`, cere `integrari.administreaza`): Nume merchant, URL merchant, Merchant
   Email, ID Merchant (15 cifre; terminalul sunt ultimele 8, daca omul nu scrie altul), Merchant Key (hexazecimala) si
   mediul (test ori real).
   * ⚠ Primele trei se salveaza LITERA CU LITERA (se taie doar spatiile de la capete). Nu pleaca in formular: LibraPay
     isi reface sirul semnat cu valorile din evidenta LUI, deci un „www.” in plus inseamna alta semnatura.
   * Cheia sta criptata, panoul o primeste mascata, iar goala la salvare inseamna „pastreaz-o”.
   * Fara „Titlul afișat”: eticheta de la comanda se schimba numai din Setari, la Metode de plata (la ceilalti
     procesatori campul se salveaza si nu il citeste nimeni).
   * Panoul arata adresa de notificare de trecut la LibraPay, adresa de intoarcere a clientului (daca banca o cere) si
     daca a sosit vreodata o notificare.
2. **Formularul de comanda** (comanda rapida `OrderModal.tsx` si cosul `checkout-core.ts`) arata LibraPay numai cand e
   gata (`librapayGata`). Reducerea pentru plata cu cardul se aplica si aici.
   * ⚠ „Gata de oferit” nu e „gata de semnat” (gasit la proba din 06.12.2026). `store_settings` e o vedere care
     decripteaza secretele numai pentru server; citita cu clientul omului (Setari, la Metode de plata; lista de
     integrari), cheia vine `enc.v1.…`. O regula care cerea cheia hexazecimala ascundea LibraPay din Setari si o arata
     neconectata in lista, desi platile mergeau. `librapayGata` primeste acum si cheia nedecriptata, iar
     `librapayPoateSemna` (cheia in clar) pazeste pornirea platii si pagina formularului, unde chiar se semneaza.
3. **`/api/librapay/start`** (`pornestePlataLibrapay`): 10 cereri pe minut de pe un IP, 8 pe ora pe o comanda (limita
   durabila, consumata dupa ce stim ca exista comanda). LibraPay nu are un apel de „creeaza plata”: se scrie doar randul
   `librapay_plati` („creata”), cu `ORDER`-ul lui, si se intoarce adresa paginii NOASTRE cu formularul
   (`/api/librapay/formular/<plata>`, relativa: clientul ramane pe gazda pe care e).
   * ⚠ `ORDER` e al PLATII, nu al comenzii: ultimele sase cifre ale numarului de comanda si noua cifre la intamplare,
     unic in toata platforma (index unic). Unul repetat ar fi, la LibraPay, o tranzactie duplicata.
   * Dublul clic: o plata pornita in ultimul minut, pe aceeasi suma, mediu si terminal, despre care n-a venit nicio
     veste si al carei formular NU a fost inca deschis, se refoloseste.
   * ⚠ Un `ORDER` al carui formular a fost dat unui browser nu se mai da a doua oara: formularul se trimite singur,
     deci `ORDER`-ul a plecat la LibraPay. Clientul care se intoarce de pe pagina cardului si apasa din nou in acelasi
     minut primeste un `ORDER` nou (nu stim ce face LibraPay cu unul repetat, vezi „Ce nu stim”).
   * ⚠⚠ Porniri sosite DEODATA (08.12.2026, reteta de la ING WebPay potrivita LibraPay). Refolosirea de mai sus e o
     citire urmata de o scriere: doua cereri sosite in aceeasi clipa (doua file, dublul clic) scriau fiecare cate o
     plata, deci doua formulare si doua plati posibile. Acum indexul unic `librapay_plati_nedeschisa_idx` ingaduie o
     singura plata NEDESCHISA pe comanda („creata”, fara formular dat, fara intoarcere, fara notificare; aceleasi
     patru conditii in migratie, in cod si in baza de proba). A doua scriere cade cu 23505 si primeste formularul
     platii scrise prima, daca aceea e pe aceleasi date si pornita in ultimul minut; altfel 409 „Plata se
     pregateste”, iar daca n-o poate citi, 503. Aici nu e niciun apel catre banca intre scriere si raspuns (formularul
     il trimite browserul), deci plata scrisa prima se poate da pe loc; la PayU si Viva a doua pornire se opreste.
   * O plata nedeschisa pe care n-o mai dam (pornita de mai bine de un minut, ori pe alta suma, alt terminal, alt
     mediu) se inchide ca „expirata” inainte de cea noua, altfel ar tine indexul. Scrierea e conditionata de randul
     citit (starea, cele trei campuri goale, `updated_at`): un formular deschis ori o veste sosita intre timp il lasa
     neatins. Legatura ei, ramasa poate intr-o alta fila, nu mai da formular. O inchidere picata opreste pornirea (409)
     inainte de orice scriere. „expirata” e doar o eticheta: o aprobare sosita totusi pe ea se judeca dupa regula
     banilor, ca oricare alta (regula „prea tarziu” se uita la varsta platii, nu la stare).
   * ⚠ O plata aprobata si neintoarsa opreste alta (banii sunt deja blocati): clientul merge la confirmare. Afara de
     plata din care s-au intors TOTI banii (anulare anuntata ori declarata): ea nu mai opreste nimic.
4. **Pagina formularului** (`formularulPlatiiLibrapay`, `formular.ts`): totul se verifica DIN NOU la deschidere (comanda
   neplatita si neanulata, aceeasi metoda, acelasi total, aceeasi configurare, plata inca „creata”, pornita de cel mult
   20 de minute). Abia apoi se face formularul, cu `TIMESTAMP` si `NONCE` ale clipei (LibraPay respinge o cerere mai
   veche de o ora). Pagina se trimite singura; la intoarcerea cu „inapoi” ramane butonul si legatura spre comanda. Nu se
   tine in cache si nu se indexeaza.
   * Zece campuri, in ordinea manualului: `AMOUNT`, `CURRENCY`, `ORDER`, `DESC`, `TERMINAL`, `TIMESTAMP`, `NONCE`,
     `BACKREF`, `DATA_CUSTOM`, `P_SIGN`. Fara `STRING` (vezi „Ce nu stim”).
   * `DESC`: „Comanda 1362 Casa Lumen ref 1362123456789”, cel mult 50 de caractere ASCII. `DATA_CUSTOM`: un singur
     produs, „Comanda <numar>”, cu totalul (suma platita e `AMOUNT`), si datele cumparatorului, fara diacritice.
   * ⚠ Pagina formularului are politica EI: `form-action https:` (o regula proprie in `next.config.ts`, pusa DUPA cea
     generala; restul politicii e neschimbat). Masurat in Chrome, cu simulatorul: `form-action` se aplica si
     REDIRECTARII cu care raspunde gazda la trimiterea formularului. Cu o lista de gazde, formularul pleca, dar o
     redirectare a lui `pay_auth.php` catre o gazda nelistata era oprita, tacut (clientul ramanea pe pagina noastra).
     Cum raspunde LibraPay nu se poate masura fara cont, deci pagina nu mai depinde de asta.
   * Cele doua gazde LibraPay raman si in politica generala (`form-action 'self' ... secure ... merchant`), ca plasa:
     daca o platforma ar trimite amandoua antetele in loc sa-l inlocuiasca pe primul, browserul ar aplica intersectia
     lor, iar formularul tot ar pleca.
5. **Intoarcerea** (`/api/librapay/intoarcere`, GET ori POST) si **notificarea** (`/api/librapay/notificare`, POST)
   trec prin ACELASI drum, `primesteMesajulLibrapay`:
   * dovezile, in ordine: `ORDER` e al unei plati de la noi; `P_SIGN` se potriveste cu cheia magazinului platii (pana
     aici nu se scrie nimic); `TERMINAL`-ul semnat e al platii;
   * se citesc OCTETII primiti, nu un text decodat (`primire.ts`): semnatura se face peste octeti;
   * aprobare = `TRTYPE` 0 SI `ACTION` 0 SI `RC` 00, toate trei. Un mesaj aprobat dupa un camp si respins dupa altul
     nu marcheaza si nu respinge: se spune comerciantului;
   * intoarcerea raspunde mereu cu o redirectare 303 spre pagina magazinului (reusita, esuata cu motivul fara
     diacritice, ori „Nu am putut verifica plata”). Cine nu a dovedit prin semnatura ca vine de la LibraPay nu afla
     id-ul comenzii;
   * notificarea raspunde „1” numai cand o repetare n-ar schimba nimic (aplicata, alt terminal, `ORDER` necunoscut);
     400 pentru ce nu e un mesaj, 401 pentru semnatura gresita, 503 cand baza n-a raspuns (LibraPay repeta). Niciun
     alt raspuns nu poarta cifra 1.
6. **Cronul `librapay-reconciliere`** (minutele 8, 18, … 58), trei treceri: reia hotararile neincheiate (marcarea
   picata tehnic, un proces mort), prin aceeasi regula; trece pe „expirata” platile fara nicio veste dupa 3 ore (doar o
   eticheta); spune comerciantului, o data pe saptamana, cand platile lui se confirma numai la intoarcerea clientului
   (adresa de notificare lipseste la LibraPay).
7. **Caseta din pagina comenzii** (`plataPentruPanou`): fiecare incercare, ce a spus LibraPay si ce are omul de facut.
   Singurul buton, „Am anulat plata la LibraPay”, e o DECLARATIE pentru o plata nelegata: nu muta bani si nu atinge
   comanda; tine minte ca banii s-au intors, ca plata sa nu mai ceara nimic si clientul sa poata plati din nou. Cere
   `comenzi.anuleaza` si lasa urma in jurnal (`comenzi.plata_declarata_anulata`), o singura data.
   * „Plata in plus” e un FAPT citit de pe comanda, nu o banuiala: hotarat la aprobare (comanda era deja platita), ori
     comanda a fost platita apoi prin ALTA plata LibraPay (`orders.librapay_order` e al alteia). In al doilea caz plata
     nelegata e in plus oricare i-a fost motivul. O comanda marcata platita de mana ramane pe ramura ei.
   * Ce striga deasupra casetei hotaraste `avertismenteLibrapay` (pura, probata), care NUMARA platile si tine cont de
     starea comenzii: o plata nelegata pe o comanda neplatita, la singular; doua ori mai multe, „clientul a platit de N
     ori, cel mult una poate fi a comenzii”; pe o comanda marcata de mana, o singura plata nu mai striga (isi are
     eticheta si indrumarea de incasare), mai multe striga; platile in plus se spun primele.
   * Mesajul de dupa declarare spune ce urmeaza cu adevarat (`urmareaDeclararii`): nimic in plus pe o comanda platita
     ori anulata; ca mai e o plata aprobata care tine comanda, cat timp e una; „clientul poate plati din nou” abia cand
     nu o mai tine niciuna.

## ⚠ Un terminal, un singur site

Adresa de notificare e UNA pentru toata platforma (`<aplicatie>/api/librapay/notificare`): plata se gaseste dupa
`ORDER`, iar mesajul se verifica cu cheia magazinului ei. LibraPay tine o singura adresa de notificare pe terminal,
deci un terminal folosit si de alt site (alta platforma, un magazin vechi) isi poate trimite notificarile numai intr-un
loc. Mesajele altui site ajunse la noi primesc „1” (`ORDER` necunoscut) si se scriu in jurnal, fara nicio urmare.

## Semnatura (`semnatura.ts`)

Campurile se pun cap la cap in ordinea manualului, fiecare cu LUNGIMEA lui in fata; un camp NULL e o liniuta; cheia
hexazecimala se face binara; HMAC-SHA1, cu majuscule.

* Cererea: `AMOUNT`, `CURRENCY`, `ORDER`, `DESC`, `MERCH_NAME`, `MERCH_URL`, `MERCHANT`, `TERMINAL`, `EMAIL`, `TRTYPE`,
  `COUNTRY` (NULL), `MERCH_GMT` (NULL), `TIMESTAMP`, `NONCE`, `BACKREF`.
* Raspunsul: `TERMINAL`, `TRTYPE`, `ORDER`, `AMOUNT`, `CURRENCY`, `DESC`, `ACTION`, `RC`, `MESSAGE`, `RRN`, `INT_REF`,
  `APPROVAL`, `TIMESTAMP`, `NONCE`.
* ⚠ Lungimea e in OCTETI (kitul lor e PHP, iar `strlen` numara octeti).
* ⚠ Un camp GOL al raspunsului: manualul nu spune cum intra in sir. Se incearca pe rand cele trei purtari stiute
  (`kit`, `liniuta`, `lungime`). La o plata aprobata nu exista campuri goale, deci nu e nimic de ales acolo.
* Probata pe exemplul din manual si pe raspunsul real din 2018.

## Regulile banilor (`hotarasteBanii`, pura, probata)

La o plata APROBATA, in ordinea asta:

1. Suma ori moneda aprobata difera de cea ceruta, ori nu se poate citi: NICIODATA platita; se spune.
2. Comanda stearsa: se spune.
3. Comanda deja platita: prin ACEEASI plata = nimic; prin altceva = PLATA IN PLUS (banii sunt blocati a doua oara): se
   spune, comanda nu se atinge.
4. Banii intorsi TOTI: plata nu mai marcheaza si nu mai cere nimic. Tacut.
5. Comanda anulata: NU se marcheaza platita (ar porni facturarea si ar aparea ca vanzare); se spune.
6. Alta metoda de plata intre timp: se spune.
7. Totalul comenzii schimbat dupa pornirea platii: se spune; comanda nu se inchide cu suma veche.
8. ⚠⚠ Orice ban intors opreste marcarea: `!== 0`, nu `> 0`. „Nu stim cat” (`null`) opreste si el.
9. ⚠⚠ Vestea tarzie (peste 3 ore de la pornirea platii, dupa ceasul nostru) NU marcheaza: comerciantul e anuntat sa
   verifice plata in Internet Banking si sa marcheze comanda de mana.
10. Altfel: comanda se marcheaza platita, cu `librapay_order`.

⚠ **Platile ramase in plus** (`spunePlatileRamaseInPlus`, gasit la proba din 06.12.2026). Cand o plata marcheaza
comanda platita, orice ALTA plata aprobata si nelegata a aceleiasi comenzi (veste tarzie, alt total) a devenit plata
in plus: clientul a platit de doua ori, din doua pagini de plata. Comerciantul primeste o semnalare pentru fiecare, o
singura data (limita durabila `librapay-in-plus:<plata>`, 30 de zile), iar caseta o arata „Plată în plus”. O plata cu
toti banii intorsi (anulare anuntata ori declarata) nu se mai semnaleaza. Regula nu muta bani si nu atinge comanda.

Cum se tine „o singura data pe plata”: prima aprobare se revendica intr-o SINGURA scriere conditionata (starea si
`updated_at` citite), deci intoarcerea clientului si notificarea, sosite deodata, nu pot hotari amandoua. Hotararea
(`hotarare`) e `in_lucru`, apoi `marcata` ori `nelegata` (finale, nu se mai judeca niciodata), ori `de_marcat` (marcarea
a picat tehnic: se reia la urmatorul mesaj ori la cron, tot numai cat vestea e proaspata).

⚠ LibraPay NU foloseste regula comuna `baniiSAuIntors` (`src/lib/plati/banii-s-au-intors.ts`): o anulare anuntata
nu trece singura comanda pe „rambursata”, fiindca mesajele ei nu sunt in manual. Comerciantul afla si hotaraste.

Starile platii (`treceLaLibrapay`): `creata`, `autorizata` (finala, bate orice), `respinsa` (clientul poate incerca alt
card pe acelasi `ORDER`, deci o aprobare o inlocuieste), `expirata` (a noastra: nicio veste in 3 ore).

## Securitatea

* `merchant_key` sta CRIPTATA in `librapay_config` (`privat.campuri_secrete`); panoul o primeste mascata, campul e
  `type=password` cu `autocomplete=new-password`. Nu apare in pagina formularului: din ea pleaca numai semnatura.
* Semnatura e SINGURA dovada a unui mesaj, deci cheia e singurul secret. De aceea aprobarea marcheaza o singura data
  si numai proaspata: o cheie scapata nu poate marca platite comenzi vechi.
* Un raspuns care nu trece verificarea nu schimba nimic si se spune comerciantului (o data la sase ore): cauza
  obisnuita e cheia gresita ori alt mediu.
* `librapay_plati`: citire pentru proprietar si pentru membrii cu `integrari.vede` ori `comenzi.vede`; anon nimic;
  browserul nu scrie nimic; adresa de intoarcere (`backref`) nu se citeste din browser (drept pe coloane).
* Rutele LibraPay (start, formular, intoarcere, notificare) sunt in afara portii MFA si a portii de roluri, cu motivul
  scris (`exceptii-poarta.ts`): le cheama cumparatorul si LibraPay.
* Jurnalul notificarilor necitibile tine numai NUMELE campurilor, niciodata valorile.

## Probele

* Unitatile LibraPay: semnatura (exemplul manualului, raspunsul din 2018, cele trei purtari ale campurilor goale,
  octeti straini), cererea si configurarea, serializarea PHP, starile si regula banilor, citirea cererilor HTTP,
  serverul cap-coada pe baza in memorie (pornire, refolosire, formular, cele doua canale deodata, fiecare motiv de
  nelegare, vestea tarzie, anulari, declaratia cu mesajele ei, platile ramase in plus, cheia nedecriptata, cronul),
  caseta comenzii cu avertismentele ei, regula „pastrezi = incasezi” (pe indrumari si pe semnalari), recensamantul
  legaturilor (`librapay-legat-peste-tot.test.ts`).
* Recensamintele comune: LibraPay e in lista procesatorilor, in poarta MFA, in paza banilor intorsi din cron (cu forma
  ei declarata: fara citire, numai vestile LibraPay), in lista platilor care se pot reincerca, in jurnalul
  integrarilor, in catalogul de pe site si in ghiduri.
* Probele au fost la randul lor probate prin mutatii (06.12.2026): 148 de reguli stricate pe rand in cod (regula
  banilor, semnatura, cererea, serverul, caseta si avertismentele ei, indrumarile de incasare, mesajul declaratiei,
  politica paginii formularului), iar fiecare a picat cel putin o proba. Uneltele au fost de lucru, nu sunt in depozit.
  ⚠ O singura regula nu se poate proba prin purtare: „plata ramasa in plus se spune o singura data”. Limitatorul durabil
  nu are baza in probe si raspunde mereu „permis”, deci randul ei il tine de mana recensamantul.
* **Porniri deodata (08.12.2026):** 10 probe noi pe baza in memorie cu indexul declarat (trei porniri deodata = un
  singur `ORDER` si acelasi formular pentru toate; alta pornire a scris prima, pe aceleasi date ori pe altele, ori
  necitibila; plata nedeschisa veche inlocuita si legatura ei refuzata; inlocuirea picata, fara nicio scriere dupa ea;
  formularul deschis chiar in clipa inlocuirii; o aprobare sosita pe plata inlocuita; o plata veche DESCHISA pe aceeasi
  comanda), plus recensamantul. Sase probe vechi puneau doua plati nedeschise pe aceeasi comanda, ceea ce indexul nu
  mai ingaduie: prima lor plata are acum formularul dat (asa se ajunge, in realitate, la doua plati). **Proba
  mutatiilor**: 15 reguli; doua au scapat la prima trecere (inlocuirea picata, pe care o oprea oricum indexul;
  citirea platii scrise prima fara cele patru conditii), cu probe adaugate pentru fiecare; acum toate 15 sunt prinse.
  Conditia `updated_at` a inlocuirii o tine numai recensamantul: in purtare o acopera celelalte conditii (niciun alt
  scriitor nu atinge o plata nedeschisa fara sa-i schimbe starea ori unul din cele trei campuri).

## Proba cap-coada cu un simulator

Facuta pe 05-06.12.2026, pe baza DEMO (magazinul „Casa Lumen”), cu serverul local si cu un simulator scris de noi in
PHP dupa manual. Simulatorul si cheile lui stau in afara depozitului (dosarul de lucru al sesiunii) si nu se urca.

⚠ Ce NU este proba asta: o plata printr-un cont LibraPay. Simulatorul dovedeste ca doua parti scrise dupa ACELASI
manual se inteleg (cererea noastra, citita independent in PHP; raspunsurile lui, citite de noi) si ca regulile noastre
despre bani se tin cap-coada, in browser si in baza. Nu dovedeste ca LibraPay se poarta ca manualul.

**Cum a fost facuta.** Simulatorul are doua procese locale: „poarta” (primeste formularul, il judeca dupa manual, arata
o pagina cu butoane pentru fiecare raspuns si trimite intoarcerea si notificarea, semnate) si un intermediar care ia
pagina NOASTRA de formular si ii schimba doar adresa de trimitere. Pagina adevarata a formularului nu a fost deschisa
niciodata in browser (s-ar fi trimis singura la LibraPay, cu un terminal inventat): a fost citita numai cu `curl`.
Niciun octet nu a plecat spre LibraPay. In codul de productie nu exista nicio portita de proba.

**Repetitia migratiei** pe o baza goala (PGlite, schema de referinta in 19 sectiuni): 77 de verificari, toate bune.
Migratia ruleaza intreaga si a doua oara fara sa schimbe nimic; adauga 111 obiecte, toate cu numele lucrarii, si
schimba exact trei (harta coloanelor, declansatorul vederii, vederea setarilor); cele 92 de coloane de dinainte isi
pastreaza permisiunile; secretele PayU si Viva raman cu acelasi text criptat; cheia LibraPay sta criptata in tabel,
serverul o citeste in clar, browserul proprietarului o primeste criptata; `authenticated` citeste din `librapay_plati`
toate coloanele afara de `backref` si nu scrie nimic; 17 constrangeri incercate una cate una. Aplicata apoi pe DEMO in
patru pasi, cu amprentele obiectelor identice cu ale repetitiei.

**Ce s-a dovedit** (fiecare rezultat verificat si in baza demo), pe 10 comenzi de proba si 25 de plati:

* Configurarea: erorile de forma, cheia salvata criptata si aratata mascata, „Configurare 4 din 4”, cifrele din
  „Ultimele 30 de zile” egale cu baza, „Ultima notificare LibraPay”, cardul „Activ” din lista de integrari.
* Cererea: fiecare formular a fost gasit VALID de citirea independenta din PHP: exact cele zece campuri, in ordinea
  manualului, `TIMESTAMP` la 0-1 secunde de GMT, `DATA_CUSTOM` octet cu octet ca `serialize()` din PHP, suma
  produselor egala cu `AMOUNT`, `P_SIGN` potrivit. Din ambele formulare de comanda (comanda rapida si cosul).
* Aprobarea pe fiecare drum: numai la intoarcerea clientului, numai prin notificare, notificarea intai si apoi
  intoarcerea. De fiecare data o singura marcare, cu `librapay_order`.
* Refuzurile, cu cele trei purtari ale campurilor goale: fonduri insuficiente, timp expirat (RC 990), eroare
  (ACTION 3), tranzactie duplicata, raspuns contradictoriu. Cardul refuzat nu anuleaza comanda; „Incearca din nou”
  porneste un `ORDER` nou.
* Notificarea, in 16 forme: repetari („1”, fara urmari), semnatura stricata, cheia altui comerciant, suma umblata
  (401, o singura semnalare), corpuri care nu sunt mesaje (400), `multipart`, GET, `P_SIGN` cu litere mici, `STRING`
  alaturi. Terminal strain ori `ORDER` necunoscut: nimic atins, iar cumparatorul nu afla id-ul comenzii.
* Fiecare motiv de nelegare, pe viu: alta suma, total schimbat, alta metoda, comanda anulata, comanda stearsa, bani
  intorsi, veste tarzie, plata in plus. Comanda neatinsa, semnalarea potrivita, caseta cu indrumarea ei.
* Operatiile din Internet Banking, asa cum le-am presupus (`TRTYPE` 21, 24, 25): incasare, anulare, anulare
  partiala, operatie esuata, tip necunoscut.
* Pornirea: dublul clic refoloseste plata; un formular deja dat nu se mai da; 8 porniri pe ora pe comanda si 10 pe
  minut pe IP opresc cu mesajul lor; formularul mai vechi de 20 de minute trimite la „Legatura de plata a expirat”.
* Cronul: 401 fara secret, 405 la POST; reia o hotarare intepenita, expira platile fara veste, trece vestea tarzie pe
  nelegata, semnaleaza o data pe saptamana notificarile lipsa.
* Caseta si declaratia: „Am anulat plata la LibraPay” cu dialogul ei, urma din istoric si efectul (clientul poate
  plati din nou); patru plati in plus pe o comanda; doua plati nelegate pe o comanda neplatita; comanda marcata de mana.
* Politica paginii formularului, masurata in Chrome (controlul negativ e blocat, cele trei feluri de raspuns ale portii
  trec) si citita cu `curl` pe pagina adevarata: un singur antet, `form-action https:`, `no-store`, `noindex`.
* Latimea de telefon (375 px): alegerea metodei, pagina de esec, caseta comenzii, pagina de configurare.

**Ce a reparat proba** (nimic din lista asta nu se vedea in probele pe baza in memorie):

1. Chrome aplica `form-action` si redirectarii cu care raspunde gazda: pagina formularului are politica ei.
2. Un raspuns contradictoriu pe o plata DEJA aprobata trimitea omul sa marcheze de mana o comanda platita.
3. Trei semnalari au fost completate (care plata, unde se gaseste, ce e de facut); o anulare repetata striga de
   fiecare data.
4. O plata nelegata, ramasa pe o comanda platita apoi prin ALTA plata, aparea „marcata de mana, nimic de facut”, desi
   banii clientului erau blocati de doua ori, si nimeni nu era anuntat. Acum e „Plată în plus” si se semnaleaza.
5. Un `ORDER` al carui formular fusese dat se dadea din nou in acelasi minut.
6. ⚠ LibraPay lipsea din Setari, la Metode de plata, si aparea neconectata in lista de integrari: regula „gata” cerea
   cheia hexazecimala, iar clientul omului o primeste criptata.
7. Mesajul de dupa declarare spunea mereu „clientul poate plati din nou”, si pe o comanda platita.
8. Cu doua plati nelegate caseta spunea „o plata”, iar pe o comanda marcata de mana, „comanda nu a fost marcata”.
9. ⚠⚠ Plata nelegata pastrata de comerciant nu purta nicaieri indemnul de a incasa banii (vezi „Pre-autorizarea”).
10. Un text din pagina de configurare trimitea „in dreapta” la o caseta care pe telefon e dedesubt.

**Ce nu a putut dovedi**: tot ce e la „Ce nu stim”. In plus, simulatorul raspunde pe loc (intarzierile reale ale
notificarii nu sunt masurate), iar purtarea antetelor pe Vercel se vede abia dupa urcare (vezi „Lansarea”).

**Ramase pe DEMO, de curatat impreuna cu proprietarul**: cele patru intrari de migratie `librapay_*` si obiectele lor;
configurarea de proba a magazinului Casa Lumen (pornita, mod test, terminal inventat); comenzile de proba #1376-#1385
cu platile si semnalarile lor (cateva randuri au fost aranjate din SQL pentru cron, cu referinte inventate).

---

## Ce nu stim (se afla numai cu un cont de test LibraPay)

In ordinea in care merita incercate:

1. **`STRING`.** Bibliotecile neoficiale trimit si campul `STRING` (sirul semnat, in clar); manualul nu il cere si
   formularul lui nu il are, deci nu il trimitem. ⚠ Daca LibraPay respinge prima plata de test cu o eroare de
   semnatura desi datele sunt bune, primul lucru de incercat e adaugarea lui `STRING`.
2. **Codarea numelui de comerciant** cu diacritice in sirul semnat (noi semnam octetii UTF-8).
3. **`BACKREF` si adresa din evidenta lor**: daca LibraPay verifica gazda de intoarcere (ori `Referer`) fata de „URL
   merchant”. Magazinele cu domeniu propriu se intorc pe domeniul lor, celelalte pe adresa platformei.
4. **Cum raspunde `pay_auth.php`**: cu pagina cardului ori cu o redirectare, si catre ce gazda. Nu mai poate opri
   plata (pagina formularului are `form-action https:`, vezi „Fluxul”), dar merita notat la prima plata de test.
   ⚠ De verificat dupa urcare ca pagina formularului poarta UN SINGUR antet `Content-Security-Policy` (vezi „La
   lansare”): cu doua, ar conta din nou lista de gazde din politica generala.
5. **Notificarile**: in cat timp vin, cat de des se repeta, cu ce `Content-Type` (citim ambele forme pe care le trimite
   PHP), daca se uita numai la corpul „1”, daca poarta aceeasi semnatura ca intoarcerea.
6. **Operatiile din Internet Banking**: daca incasarea, anularea si incasarea partiala trimit notificari, cu ce
   `TRTYPE` si cu ce inteles al lui `AMOUNT`.
7. **`ORDER` repetat** (noi nu il retrimitem: singura cale ramasa e butonul paginii formularului, la intoarcerea cu
   „inapoi” in browserele care pastreaza pagina) si cat ramane platibila pagina lor (refolosirea de un minut si
   formularul de 20 de minute sunt alese prudent, nu masurate).
8. **Campurile goale** ale unui refuz: care dintre cele trei purtari e cea reala (le primim pe toate).
9. **`TIMESTAMP`-ul raspunsului** e GMT? (Nicio regula despre bani nu se sprijina pe el.)
10. **Mediul de test**: restrictia de IP priveste browserul cumparatorului (el trimite formularul), deci in mod test
    platesc numai adresele date bancii; cheia de test e alta decat cea reala?
11. Ce vede cumparatorul pe pagina LibraPay la o semnatura gresita, si daca `DATA_CUSTOM` e validat camp cu camp.

## Inainte de primul magazin (pasii manualului, ai comerciantului)

* Comerciantul semneaza cu banca si primeste kitul cu datele lui (pasul D). Pentru mediul de test da bancii adresele
  IP de pe care probeaza („due to the existent IP restrictions”).
* Trece adresa de notificare la LibraPay (fila Configurari, campul IPN, ori prin echipa de suport). Proba IPN-ului o
  face echipa LibraPay, nu comerciantul.
* Probele cer „all response scenarios”, cu cardurile de test din manual.
* Inainte de mediul real: confirma adresa de e-mail pentru alerte si persoana cu acces la LibraPay in Internet Banking
  (pasul F); trecerea pe real dureaza cel putin doua zile (pasul G), iar proba finala e un produs de 1 leu platit cu un
  card real.

## Lansarea (facuta pe 08.12.2026, lansarea unica)

Pasii de mai jos, facuti in ordinea lor; pasul 8 se citeste dupa urcare.

⚠ Migratia SE APLICA INAINTE DE DEPLOY: `librapay_config` intra in acelasi select cu ceilalti procesatori, iar o
coloana lipsa rupe checkoutul tuturor.

1. Migratia repetata pe o baza goala, apoi aplicata in productie in blocul de paza care ii compara amprenta (md5) cu a
   fisierului.
2. Verificat acolo: `librapay_config` pe tabel si pe vedere, `orders.librapay_order`, tabelul `librapay_plati` cu RLS
   si regulile lui, indexul `librapay_plati_nedeschisa_idx` (adaugat in fisier pe 08.12.2026: o baza pe care migratia
   a fost aplicata inainte nu-l are), privilegiul pe coloane fara `backref`, campul criptat, coloana deschisa membrilor
   cu `integrari.administreaza`.
3. Fisierul mutat in `migrations/` (cu antetul de aplicare) si scos din `IN_ASTEPTARE`
   (`scripts/verifica-tipuri-db.mjs`); schema de referinta refacuta din productie.
4. `permisiuni-baza.ts`: `librapay_config` in `COLOANE_SETARI` si `librapay_plati: { citeste: COMENZI_DIN_AFARA }`;
   bucata generata a rolurilor refacuta (`npm run roluri-baza -- --scrie`); numerele din `permisiuni.test.ts`.
5. Cele doua randuri LibraPay din `SCRIERI_REVAZUTE` (`permisiuni-pe-functii.test.ts`) scoase.
6. Proba „migratia ASTEAPTA” din `librapay-legat-peste-tot.test.ts` intoarsa pe dos, ca la PayU si Viva.
7. Suita intreaga si portile, pe rand, apoi codul pe `main`.
8. Dupa urcare, antetele paginii formularului, citite pe productie (un id necunoscut ajunge: raspunsul e o
   redirectare 303, dar antetele sunt ale regulii): `curl -s -o /dev/null -D - https://www.edinio.com/api/librapay/formular/00000000-0000-4000-8000-000000000000`
   trebuie sa arate un singur `Content-Security-Policy`, cu `form-action https:`. Ce s-a verificat local (06.12.2026):
   pe serverul de dezvoltare, la nivel de HTTP, asa e (si pe pagina cu formular, 200, si pe redirectare); in rezultatul
   build-ului (`.next/routes-manifest.json`) regula paginii sta dupa cea generala, cu aceeasi politica afara de
   `form-action`. ⚠ Un server local de productie (`next start`) NU a fost pornit: mediul lui (`.env.local`) arata spre
   baza de productie.

⚠ Dupa urcare, cardul din Integrari si catalogul de pe site arata LibraPay ca disponibila, desi nicio plata n-a
trecut inca printr-un cont LibraPay adevarat. Primul magazin se porneste impreuna cu proprietarul: mediul de test
intai, apoi plata reala de 1 leu, incasata si anulata din Internet Banking, cu notificarile urmarite in caseta platii.

## Ce ramane de facut

* **Amintirea de incasare.** Edinio nu spune comerciantului ca o plata aprobata se apropie de cele 30 de zile. Se
  poate scrie abia dupa ce vedem o notificare reala de incasare (altfel am striga si pentru platile deja incasate).
* **Incasarea si anularea din Edinio**, cand avem documentatia functiei lor (kitul oficial). Atunci intra sub
  registrul de operatii externe, cu cheie de idempotenta, ca rambursarile PayU si Viva.
* **Numele**: cardul din Integrari si catalogul de pe site scriu „Libra Pay” (cum erau), textele noi scriu „LibraPay”
  (cum scrie banca). De ales una cu proprietarul.
* **Marunte, vazute la proba si lasate asa** (sunt comune cu ceilalti procesatori, deci se hotarasc o data pentru
  toti): textul reducerii pentru plata cu cardul, din Setari, numeste numai „Netopia, Stripe sau BT iPay”, desi
  reducerea se aplica oricarui procesator de card; butonul declaratiei nu e pe toata latimea pe telefon; ruta de pornire
  raspunde in engleza la un corp stricat (cumparatorul nu ajunge acolo in mersul obisnuit); la PayU si Viva caseta spune
  „o plată nelegată” si cand sunt doua.
