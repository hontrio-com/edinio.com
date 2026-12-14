# OptinMonster

Integrarea OptinMonster (ferestre, bare, formulare în pagină, roți cu premii), scrisă și probată local pe
13-14.12.2026, la urmă și cu sesiunea proprietarului în panou. **Lansată pe 14.12.2026,** la cererea
proprietarului: migrația `migrations/2027-03-08-optinmonster.sql` e în producție (aplicată înaintea codului), iar
codul e pe `main`. Pagina din panou:
**Integrări > OptinMonster** (`/dashboard/features/optinmonster`).

## Sursele

- **Documentația lor** (`optinmonster.com/docs`), citită pagină cu pagină: `embed`, `spa`, `events`, `webhook`,
  `revenue-attribution`, `how-to-use-optinmonsters-javascript-variables-rule`,
  `how-to-use-smart-tags-in-optinmonster`, `optinmonster-dynamic-text-replacement-api`,
  `how-to-manually-add-an-after-post-or-inline-optin`, `how-to-use-optinmonster-with-cookie-consent-tools`,
  `gdpr-cookies`, `how-to-set-up-your-csp-for-optinmonster`, `how-to-add-edit-or-delete-a-website-in-optinmonster`.
- **Ce spune ea, pe scurt:**
  - **Scriptul:** `https://a.omappapi.com/app/js/api.min.js`, cu `data-user` și `data-account`. Aceleași două
    numere stau în codul de instalare la nivel de cont și în codul fiecărei campanii.
  - **Campaniile în pagină:** `<div id="om-{id}-holder"></div>`, acolo unde trebuie să apară.
  - **Site-urile cu navigare fără reîncărcare:** obiectul global `om<cont>_<utilizator>` are `reset()`.
  - **Webhookul:** se leagă pe FIECARE campanie, trimite JSON prin POST și nu știe să se autentifice.
  - **Vânzările:** `_omq.push(["sale", { value, currency, transaction_id }])`, pe pagina de după comandă.
  - **Planul:** Webhook, Revenue Attribution, regula „JavaScript Variable” și Smart Tags cer Pro sau mai mare.
  - **Verificarea instalării:** `?om-verify-site=true` în adresa site-ului.
  - **Cine e:** Retyp, LLC, cu servere în Statele Unite.

## Ce nu s-a putut măsura

- **Un cont OptinMonster adevărat.** Nu avem unul, deci nicio campanie reală n-a fost desenată în magazin. În
  probe, scriptul lor e înlocuit cu unul de probă, iar orice altă cerere spre gazdele lor e oprită.
- **Adresa din care scriptul își ia campaniile** (`api.omappapi.com`). O cerere de probă cu numere inventate a
  fost oprită de paza uneltei și nu s-a mai făcut pe altă cale.
- **Ce face OptinMonster cu un răspuns de eroare al webhookului** (reia sau nu) și cum arată proba de conexiune
  de la legare. Nu sunt scrise în documentație. Ruta răspunde corect în ambele feluri (vezi „Securitate”).
- **O campanie care cere numai telefonul.** Forma corpului e dedusă din cea documentată; abonatul se păstrează
  și fără email, cu telefonul.
- **Pagina din panou văzută de un membru al echipei** (manager, operator), în browser. Contul de probă e
  proprietarul magazinelor lui, iar crearea unui membru de probă în baza DEMO a fost oprită de paza uneltei și nu
  s-a făcut pe altă cale. Regula e păzită pe cod: poarta acțiunii, lista „funcție → permisiune” și scheletul
  comun al paginilor de integrări, care blochează formularul celui care doar vede. La lansare s-a măsurat și în
  bază, pe una goală ridicată din schema de referință, cu oameni de probă (vezi „Lansarea”); ecranul văzut de un
  membru rămâne neprobat.

## Ce face

- **Legarea contului, fără nicio cheie.** Comerciantul lipește codul de instalare; din el se citesc numai cele
  două numere (`citesteCodul`), nimic din ce lipește nu se execută. Numerele sunt publice: stau în pagina
  fiecărui vizitator.
- **Scriptul în vitrină** (`src/components/storefront/optinmonster/`), numai când toate sunt adevărate:
  - **domeniul propriu** al magazinului, nu `www.edinio.com/<magazin>`;
  - **acordul pentru marketing** dat (sau bannerul de cookie-uri oprit de comerciant);
  - **magazinul pornit:** nici suspendat, nici oprit de abonament;
  - **nu e** previzualizarea din editor și nu e zona de cont a clientului.
  La o schimbare de pagină fără reîncărcare, campaniile se repornesc (`reset()`). La retragerea acordului,
  scriptul și locurile campaniilor ies din pagină.
- **Blocul „Campanie OptinMonster”**, pentru campaniile de tip Inline: în paginile proprii și în „Conținut
  liber” din „Editează magazinul”. Fără campanie afișată nu ocupă loc.
- **Date pentru regulile de afișare** („JavaScript Variable”): `edinio.pagina` (acasa, produs, catalog, brand,
  cos, comanda, multumire, cautare, politici, pagina), `edinio.cos_gol`, `edinio.cos_produse`,
  `edinio.cos_valoare` (lei întregi), `edinio.produs`.
- **Texte în campanie** (Smart Tags): `{{edinio_cos_produse}}`, `{{edinio_cos_valoare}}`, `{{edinio_produs}}`,
  `{{edinio_produs_pret}}`. Nu pleacă nicio dată despre vizitator.
- **Vânzările aduse de campanii:** pe pagina de mulțumire, valoarea și numărul comenzii pleacă la OptinMonster
  o singură dată, numai pentru comenzile confirmate ale magazinului (nu și cele de pe marketplace-uri) și numai
  cu acordul pentru marketing.
- **Abonații, în Edinio:** adresa `/api/optinmonster/webhook/<id magazin>/<secret>` se lipește în integrarea
  „Webhook” a campaniei. Fiecare abonat apare în **Mesaje**, cu sursa „OptinMonster · <campania>”. La cerere
  pleacă și la furnizorii de newsletter conectați (Mailchimp, Brevo, Klaviyo, theMarketer); implicit, numai cei
  care au bifat căsuța de acord din campanie. Primirea are comutatorul ei (`optinMonsterPrimeste`): merge și cu
  campaniile oprite, și fără domeniu propriu, de exemplu pentru campaniile arătate pe alt site.
- **Bannerul de cookie-uri** numește OptinMonster la Marketing, iar panoul dă textul de pus în politica de
  confidențialitate.
- **În rest:** cardul din Integrări, ghidul din centrul de ajutor, intrarea din biblioteca de integrări a
  site-ului.

## Probat (local, pe baza DEMO, 13-14.12.2026)

- **Probe automate:** 151 în 7 fișiere (`src/lib/optinmonster/*.test.ts`,
  `src/app/api/optinmonster/webhook/ruta.test.ts`): citirea codului lipit, forma configurării, datele paginii,
  rularea în browser pe un DOM de probă, citirea abonatului, primirea, ruta întreagă cu un PostgREST de probă,
  legăturile dintre fișiere.
- **Proba mutațiilor:** 44 de reguli stricate pe rând. Cele 17 din prima rundă (secretul necomparat, limita
  scoasă, scriptul pe adresa platformei, magazinul oprit lăsat să treacă, newsletterul fără pornire, secretul
  nedecriptat scris înapoi și altele), plus 27 pentru regulile aduse de proba cu sesiune: primirea legată iar
  de comutatorul campaniilor, adresa dată și celui care doar vede, recitirea scoasă, fiecare plafon scos ori
  mărit, starea goală recitită, duratele memoriei schimbate. Toate 44 au fost prinse. Una a scăpat la prima
  rulare (cât se ține minte o stare care nu primește) și a primit o probă cu ceasul oprit. Fișierele au revenit
  octet cu octet; ultimele patru au rulat în memorie, fără nicio scriere în depozit.
- **Webhookul, cu serverul local:** 10 cereri de refuz și de probă a conexiunii, apoi 7 trimiteri de abonați.
  Au rămas 6 rânduri în Mesaje: reluarea aceleiași trimiteri a fost recunoscută. Cu primirea oprită din panou:
  `200 {"ok":true,"pastrat":false}`. După schimbarea adresei, cea veche a mai mers cât ține memoria instanței,
  iar la 66 de secunde răspundea `404`.
- **Panoul, cu sesiunea proprietarului, în Chrome (14.12.2026):**
  - **Drumul întreg:** conectarea cu codul lipit, salvarea, pornirea primirii, adresa arătată, „Generează o
    adresă nouă”, primirea oprită și repornită, deconectarea (fereastra de confirmare, cu „Anulează” și cu
    confirmare). După fiecare apăsare s-au citit mesajul de pe ecran, starea din antet și rândul din bază.
  - **Magazin fără domeniu propriu:** avertismentul apare, comutatorul campaniilor e blocat, contul se leagă,
    primirea se pornește, iar abonatul trimis la adresa din panou se păstrează.
  - **Refuzul serverului:** pornirea campaniilor dintr-o filă rămasă deschisă după ce domeniul a fost scos e
    refuzată cu mesaj, iar în bază nu se schimbă nimic.
  - **Jurnalul magazinului:** salvarea, adresa nouă și deconectarea apar cu numele „OptinMonster”; deschiderea
    paginii nu lasă urmă.
  - **Curățenia:** ambele magazine de probă deconectate; cei 12 abonați de probă și cele 2 rânduri de limită
    șterse. Au rămas rândurile din jurnalul magazinului (218-229) și `updated_at` pe două rânduri de setări.
- **Trei defecte găsite de proba cu sesiune, reparate:**
  - **Primirea ținea de comutatorul campaniilor.** Cu campaniile oprite (ori fără domeniu propriu, unde nici nu
    se pot porni), panoul arăta adresa webhookului și bifa „Abonații ajung în Mesaje”, iar serverul răspundea
    `pastrat: false` și arunca abonatul. Acum primirea are regula ei (`optinMonsterPrimeste`), aceeași în
    server, în antetul paginii și în cardul din Integrări.
  - **Adresa webhookului pleca spre oricine putea deschide pagina.** Pagina se deschide cu `integrari.vede`,
    pe care o are și managerul; formularul îi era blocat, dar adresa, care ține loc de parolă, era în datele
    paginii. Acum o dă numai `adresaWebhookOptinMonster`, celui care administrează integrările. Găsit citind
    drumul rolurilor pe cod, fiindcă proba lor în browser n-a putut fi făcută.
  - **Adresa nouă răspundea `404` până la un minut.** Starea se ține minte pe magazin, deci instanța caldă
    compara adresa abia arătată de panou cu amprenta celei vechi. Acum un refuz dat din memorie se verifică
    întâi cu baza (`stareaPentruCheie`). Măsurat după reparație: adresa nouă `200` pe loc, cea veche `404`.
- **Vitrina, în Chromium:** 61 de verificări în șase scenarii.
  - **Magazin oprit de abonament (7):** nici scriptul, nici locul campaniei, nici vânzarea.
  - **Domeniul propriu, cu acord (33):** nimic înainte de acord; scriptul o singură dată, în `<head>`; datele
    paginii și ale coșului adevărat; o repornire la fiecare schimbare de pagină fără reîncărcare; totul scos la
    retragerea acordului.
  - **Adresa platformei (6):** nici scriptul, nici numerele contului în pagină.
  - **Blocul (5):** un singur loc pentru campania bună; un identificator ostil nu desenează nimic.
  - **Pagina de mulțumire (7):** exact o vânzare, netrimisă din nou la reîncărcare.
  - **Formular „Custom HTML” (3):** vezi mai jos.
- **Panoul, fără sesiune, printr-o pagină temporară ștearsă după probă:** patru stări la 1440 și la 375 px, fără
  depășire orizontală și fără erori; 20 de apăsări (codul lipit, câmpul greșit marcat, modificările nesalvate,
  copierile, confirmările). Orice scriere a fost refuzată de server cu „Neautorizat”.
- **Două defecte găsite de proba din browser, reparate:**
  - **Scriptul peste ecranul „magazin indisponibil”.** Regula privea numai suspendarea, nu și abonamentul
    expirat. Acum paginile întreabă prin `optinMonsterPeCerere`, iar scriptul din layout stă sub
    `DoarLaMagazinPornit`, o componentă de server care citește abonamentul în paralel cu pagina (fără o citire
    în plus în fața fiecărei pagini).
  - **O repornire a campaniilor imediat după încărcare, în dezvoltare.** React rulează acolo efectele de două
    ori la montare. Acum se compară calea, nu „prima rulare”.

## Ce NU face, și de ce

- **Nu merge pe adresa platformei** (`www.edinio.com/<magazin>`). O campanie poate purta JavaScript scris de
  comerciant, iar acolo ar rula pe aceeași origine cu panoul și cu celelalte magazine. Salvarea refuză pornirea
  fără domeniu propriu.
- **Nu cere cheia API.** Ar da acces la tot contul și nu e nevoie de ea: campaniile le alege scriptul lor.
- **Formularele „Custom HTML” care trimit datele direct către alt site sunt blocate.** Măsurat: `form-action`
  din politica platformei oprește trimiterea, iar abonatul se pierde. Politica NU a fost lărgită: ar fi
  deschis toate magazinele către orice gazdă. Scris în panou și în ghid; calea bună e un formular OptinMonster
  cu o integrare de-a lor sau cu webhookul.
- **Nu șterge cookie-urile OptinMonster la retragerea acordului.** Scriptul iese din pagină și nu se mai
  încarcă; cookie-urile lor expiră singure.
- **Blocarea conținutului (Content Locking)** nu e susținută în bloc.
- **Webhookul nu verifică abonamentul magazinului,** la fel ca toate celelalte adrese chemate din afară.
- **Restul politicii de securitate nu a fost atins:** `script-src`, `connect-src`, `img-src`, `style-src`,
  `font-src` și `frame-src` lasă deja orice gazdă `https:`.

## Securitate

- **Secretul webhookului:** îl face numai serverul și stă criptat (`privat.campuri_secrete`). E în ADRESĂ,
  fiindcă OptinMonster nu are altă autentificare, deci apare în jurnalele de cereri. Se schimbă din panou
  („Generează o adresă nouă”): cea nouă merge pe loc, cea veche se oprește în cel mult un minut.
- **Cine vede adresa:** numai proprietarul magazinului și cine administrează integrările. Adresa e o
  capabilitate (cine o are poate scrie abonați în Mesaje), deci o dă o funcție cu poarta ei,
  `adresaWebhookOptinMonster`, nu pagina. Cine doar vede integrările află că primirea e pornită, fără adresă.
- **Ce se ține minte pe instanță:** starea webhookului, un minut pentru un magazin care primește și zece
  secunde pentru unul care nu primește ori n-are secret. Un „da” se dă din memorie. **Un refuz dat din memorie
  se verifică întâi cu baza,** de cel mult 6 ori pe minut pentru un magazin și de 60 de ori pe minut pe
  instanță; peste plafon răspunde memoria. Starea goală (magazin necunoscut, fără configurare, fără secret) nu
  se recitește, ca id-urile trimise la întâmplare să nu consume plafonul. Urmarea: adresa nouă și primirea
  repornită se văd pe loc; adresa veche, primirea oprită și deconectarea, în cel mult un minut pe instanțele
  calde (măsurat: doi abonați păstrați la 0 și la 8 secunde după oprire, refuzați de la 16 secunde).
- **Răspunsurile rutei:**
  - `404` identic pentru adresă stricată, magazin necunoscut sau secret greșit (comparat în timp constant);
  - `200` cu secretul bun: probă de conexiune, primire oprită, trimitere repetată sau abonat păstrat;
  - `413` peste 256 KB; `429` peste 240 de trimiteri pe minut sau 3000 pe zi;
  - `503` cu `Retry-After` când abonatul nu s-a putut păstra, ca formularul să nu mintă vizitatorul.
- **Limitele se numără după ce secretul s-a potrivit,** ca nimeni să nu poată umple limita unui magazin.
- **Ce se păstrează:** câmpurile completate, campania și pagina. **Adresa IP nu se păstrează.** Textul intră ca
  text, nu ca HTML.
- **Ce ajunge în browser:** numai cele două numere publice și comutatoarele, citite prin căi JSON (`om_*`).
- **Identificatorul campaniei** din bloc trece printr-o formă strictă (`campanieValida`) înainte să devină `id`.

## Lansarea (făcută pe 14.12.2026)

Pașii 1-3, făcuți; pasul 4 rămâne pentru primul magazin.

1. **Migrația s-a aplicat ÎNAINTEA codului** (14.12.2026, 15:59 UTC), la cuvântul proprietarului.
   `optinmonster_config` intră în selectul antetului vitrinei; o coloană lipsă rupe toată interogarea, iar
   antetul ar fi căzut la fiecare vizită pe citirea de rezervă.
   - **Înainte:** schema din Git egală cu producția; repetiție pe o bază goală ridicată din schema de referință
     (28 de verificări: fișierul și textul trimis dau același inventar, a doua rulare nu schimbă nimic, secretul
     face drumul dus-întors prin vedere); trimiterea într-un bloc care se execută numai dacă textul ajuns în
     bază are amprenta fișierului (o literă schimbată e refuzată, fără urme).
   - **După:** 27 din 28 de amprente ale obiectelor lucrării sunt aceleași în producție, pe DEMO și pe baza
     goală (coloana, comentariul, câmpul criptat, harta coloanelor, scrierea prin vedere, drepturile). A 28-a,
     textul brut al vederii, diferă numai prin ordinea căilor secrete ale unor coloane vechi, o deosebire
     cunoscută și fără efect; cu căile ordonate e aceeași pe toate trei. Toate cele 550 de coloane cerute de
     cod există în PostgREST.
2. **În același commit cu mutarea ei în `migrations/`:**
   - scoasă din `IN_ASTEPTARE` (`scripts/verifica-tipuri-db.mjs`);
   - `optinmonster_config: CHEI` adăugat în `COLOANE_SETARI` (`src/lib/acces/permisiuni-baza.ts`) și bucata
     generată a rolurilor adusă la zi (`npm run roluri-baza -- --scrie`). Cele patru amprente ale rolurilor sunt
     aceleași în cod, în producție și pe DEMO (`coloane`: `8145ab932f80671abe7a006278d287a2`, 97 de coloane);
     pe bază nu a mai fost nimic de rulat, fiindcă harta o peticise chiar migrația;
   - scoase cele trei rânduri temporare din `SCRIERI_REVAZUTE` (`src/lib/acces/permisiuni-pe-functii.test.ts`);
   - schema de referință regenerată (șapte rânduri adăugate, trei scoase, toate ale coloanei noi).
3. **Cine poate scrie configurarea, măsurat în bază.** Pe o bază goală ridicată din schema de după lansare, cu
   bucata generată a rolurilor și cu oameni de probă (26 de verificări): proprietarul și un membru cu rolul
   Administrator scriu; un membru care doar vede integrările (Manager) e refuzat cu 42501 și numele coloanei,
   la fel ca la o integrare veche; un membru suspendat și un om din afara magazinului nu ating nimic. Cu rolul
   omului, vederea întoarce secretul criptat, niciodată în clar: adresa webhookului o dă numai serverul, prin
   acțiunea cu poarta ei. Rămâne neprobat ecranul din browser al unui membru (vezi „Ce nu s-a putut măsura”).
4. **De făcut de comerciant:** lipește codul de instalare, adaugă domeniul magazinului la Websites în
   OptinMonster și verifică instalarea cu butonul din panou. Primul magazin conectat merită urmărit: e prima
   campanie adevărată desenată în vitrină.
