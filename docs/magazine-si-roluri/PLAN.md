# Un cont, mai multe magazine + Echipa si roluri: planul

Cerut pe 29.11.2026: „Hai sa facem varianta asta completa cu Un singur cont adevarat si in acelasi timp facem
complet si sistemul de Echipa si roluri. Vreau ca intai inainte sa te apuci de toate sa faci un PLAN COMPLET si
DETALIAT ca la carte ca sa nu gresim nimic si totul sa fie testat si perfect functional.”

Documentul asta e PLANUL. **APROBAT pe 29.11.2026** („Da, poti incepe sa faci totul complet ca la carte. Ai acces
la orice deci nu imi cere aprobare, fa totul pe local momentan si pe un branch separat iar la final dupa ce e
totul gata si totul testat din toate punctele de vedere, atunci il publicam.”). Ce se face efectiv se scrie, in
clipa in care se face, in `REGISTRU.md` din acelasi folder (ca la `editor-magazin/` si `suport-clienti/`).
Starea pe etape e tot acolo, sus.

Cuprins: 1. Pe scurt · 2. Deciziile tale · 3. Ce construim si ce nu · 4. Starea de azi, masurata ·
5. Modelul tinta · 6. Cele trei straturi · 7. Etapele · 8. Testarea · 9. Riscuri · 10. Lansarea in productie ·
11. Modul de lucru · 12. Anexe

---

## 1. Pe scurt

**Ce va putea face un comerciant la final:**

- cu UN cont Edinio (o adresa, o parola) are mai multe magazine; in coltul panoului are un comutator si
  „Adauga un magazin”, care deschide un magazin nou de la zero;
- fiecare magazin are abonamentul lui;
- in fiecare magazin poate invita oameni pe e-mail si le da un rol: Administrator, Manager, Agent de vanzari,
  Responsabil produse, Operator comenzi, sau un rol facut de el;
- un om invitat vede in panou doar ce ii permite rolul, iar restul ii este refuzat si de server, si de baza de
  date, nu doar ascuns din meniu;
- acelasi om poate lucra in mai multe magazine, cu roluri diferite, si sare intre ele din acelasi comutator.

**Cat de mare e:** 10 etape (E0-E9). Cele doua grele sunt abonamentul mutat de pe cont pe magazin (bani) si
rolurile (acces). E o lucrare de saptamani, pe multe sesiuni. Fiecare etapa se incheie cu ceva ce poti proba tu.

**Regula de aur a planului:** pana la ultima etapa, un comerciant de azi (un cont, un magazin, fara echipa) nu
trebuie sa observe NIMIC. Fiecare etapa se probeaza intai pe „proprietarul vede si poate exact ce putea ieri”.

**O corectie la ce ti-am spus in discutie:** am spus ca panoul presupune un singur magazin in vreo 250 de
locuri. Masurat mai fin, sunt 52. Celelalte 189 primesc deja magazinul de la pagina si doar ii verifica
proprietarul (capitolul 4.3). Deci „mai multe magazine” e mai aproape decat parea; greul ramane la abonament
si la roluri.

---

## 2. Deciziile tale (planul se schimba dupa ele)

Fiecare are recomandarea mea. Pana nu raspunzi, merg pe recomandare doar in plan, nu in cod.

| # | Decizia | Ce recomand | De ce conteaza |
|---|---|---|---|
| D1 | Specificatia ta de 111 puncte din 04.09.2026 nu mai e pe disc (transcrierea si scriptul auditului au disparut; a ramas rezumatul: 6 roluri + roluri proprii + trei straturi). O mai ai? | Daca o ai, trimite-o si refac capitolul 5.4 dupa ea. Daca nu, corectezi matricea propusa acolo. | Matricea de permisiuni e contractul intregii lucrari. |
| D2 | Permisiuni pe MODULE (comenzi, produse, clienti...) sau si pe INREGISTRARI (agentul vede doar comenzile lui)? | Prima versiune: pe module. Pe inregistrari, mai tarziu, daca o cere cineva. | Pe inregistrari dubleaza regulile din baza si probele. |
| D3 | Membrii echipei: nelimitat pe orice plan, sau limita pe plan (de pilda Basic 1, Premium 5, Ultra nelimitat)? | Limita pe plan, cu cifrele tale. | E motiv de upgrade si se pune usor acum, greu mai tarziu. |
| D4 | Al doilea magazin plateste abonament intreg? Vreo reducere pentru magazinele in plus? | Abonament intreg, separat. Reducerile se pot adauga ulterior din Stripe. | Hotaraste fluxul „Adauga un magazin”. |
| D5 | In Stripe: un client pe MAGAZIN (firme diferite, facturi diferite) sau unul pe CONT? | Pe magazin. Factura pleaca pe firma magazinului (CUI-ul e deja pe magazin). | Schimba legatura dintre abonament si Stripe. |
| D6 | Lansarea: o singura data la final, sau etapele care nu se vad (E1, E2) urcate mai devreme? | Etapele invizibile mai devreme, functiile vizibile la final, in spatele unui comutator pornit intai doar la contul tau. | O singura urcare uriasa e mai riscanta decat cateva mici care nu schimba nimic la vedere. |
| D7 | Baza de proba: pastram ramura Supabase demo (`krycmubsiojipwslxrka`, ~10 USD/luna) pana la capat? | Da. Fara ea nu se poate proba nimic din rolurile din baza. | Lista de inchidere a redesignului cere stergerea ei „la final”; finalul se muta dupa lucrarea asta. |
| D8 | Mutarea proprietatii unui magazin la alt om si stergerea unui magazin (fara stergerea contului): in prima versiune? | Da la amandoua. Fara ele, primul comerciant care se razgandeste ajunge la suport. | Doua fluxuri in plus, cu probe de bani si de acces. |
| D9 | Lucrarile locale in curs: cele 2 comituri nepusate (bara de jos, Setari) si variantele de Pagini. Le inchidem si le urcam INAINTE de a deschide ramura noua? | Da. Altfel ramura noua porneste peste lucruri neterminate. | Curatenia de pornire (E0). |
| D10 | Codul de intrare pe e-mail (al doilea factor): obligatoriu si pentru membri? | Da, la fel ca la proprietar. | Un membru cu parola furata are acces la comenzi si clienti. |
| D11 | E-mailurile de comanda noua si alertele: doar la adresa magazinului (ca azi) sau si la membri, dupa rol? | Prima versiune: ca azi. Pe membri, mai tarziu. | Tine lucrarea pe acces, nu pe notificari. |
| D12 | Ce poate face Administratorul cu abonamentul si cu echipa? | Vede si plateste abonamentul; invita si scoate membri, dar nu atinge proprietarul si nu sterge magazinul. | Linia dintre proprietar si administrator. |

### Ce a raspuns (29.11.2026) si cum se citeste

A aprobat planul fara sa raspunda decizie cu decizie si a cerut sa nu-i mai cer aprobari pe drum. Deci:

| # | Cum ramane | De unde |
|---|---|---|
| D1 | Matricea din 5.4 (propunerea mea). O corecteaza el la verificarea de la final. | n-a trimis specificatia |
| D2 | Pe module. | recomandarea |
| D3 | Limita pe plan, cu cifre PUSE DE MINE intr-un singur loc din cod, usor de schimbat: Basic 1 membru, Premium 5, Ultra nelimitat, fara abonament 0. **De confirmat de el la final.** | recomandarea, fara cifrele lui |
| D4 | Abonament intreg pe fiecare magazin. | recomandarea |
| D5 | Client Stripe pe magazin. | recomandarea |
| D6 | **O SINGURA lansare, la final.** Nimic nu se urca si nu se aplica in productie pana atunci. | vorba lui („la final ... atunci il publicam”) |
| D7 | Baza demo ramane pana la capat. | recomandarea + „ai acces la orice” |
| D8 | Mutarea proprietatii si stergerea unui magazin intra in prima versiune. | recomandarea |
| D9 | Totul local, pe ramura `magazine-si-roluri`. Cele 2 comituri locale (bara de jos, Setari) raman nepusate si sunt sub ramura. Prototipul de Pagini e pus deoparte pe ramura `prototip/pagini-variante` (`83509866`) si isi asteapta alegerea. | vorba lui („pe local ... pe un branch separat”) |
| D10 | Cod de intrare obligatoriu si la membri. | recomandarea |
| D11 | E-mailurile catre membri: mai tarziu. | recomandarea |
| D12 | Cum e scris in tabel. | recomandarea |

---

## 3. Ce construim si ce nu

**Intra:**

1. Mai multe magazine pe un cont: comutator, „Adauga un magazin”, magazinul curent tinut minte.
2. Abonament pe magazin: plan, expirare, plata esuata, reactivare, limita de produse, facturi.
3. Echipa: invitatii pe e-mail, acceptare, suspendare, scoatere, lista membrilor.
4. Roluri: proprietar + 5 roluri de sistem + roluri proprii, cu permisiuni verificate in trei straturi.
5. Jurnalul magazinului: cine ce a facut (pentru proprietar si administrator).
6. Panoul de Admin al platformei, adus la zi: un cont cu mai multe magazine, plan pe magazin, membri.
7. Mutarea proprietatii si stergerea unui magazin (daca ramane D8).

**Nu intra (spus acum, ca sa nu apara pe drum):**

- rapoarte si comenzi ale tuturor magazinelor intr-un singur ecran;
- o singura factura pentru toate magazinele;
- permisiuni pe inregistrari (D2), notificari pe e-mail catre membri (D11);
- conturile CUMPARATORILOR din magazine: au sesiunea lor separata (`lib/cont`, 19 rute `api/cont`) si nu se ating;
- rolurile platformei (`user` / `admin`, redactorii de blog): raman cum sunt;
- autentificare cu Google sau SSO.

---

## 4. Starea de azi, masurata

Masurat pe 29.11.2026 in cod (`main` local, `92f10bbb`) si in schema din depozit
(`migrations/000-schema-baseline.sql`, adica productia la ultima regenerare). Productia NU a fost citita pentru
plan; se remasoara in E0, cu acordul tau.

### 4.1 Baza de date

| Ce | Cat |
|---|---|
| Tabele | 173 (145 in `public`, 28 in `privat`) |
| Tabele din `public` cu `business_id` | 111 |
| RLS | pornit pe toate tabelele din `public`; 48 dintre ele n-au nicio politica (se ajunge la ele doar cu cheia de serviciu) |
| Politici | 128, niciuna restrictiva |
| Politici „doar proprietarul” | **96, pe 82 de tabele**, in doua forme: `business_id IN (SELECT ... businesses ... user_id = auth.uid())` (81) si `EXISTS (...)` (15) |
| Din cele 96, pe comanda | 69 `SELECT`, **13 `ALL`**, 6 `UPDATE`, 5 `DELETE`, 3 `INSERT` |
| Celelalte politici | 14 „contul propriu”, 8 „administrator al platformei”, 10 publice cu conditie |
| Functii | 317, din care 187 `SECURITY DEFINER` |
| Functii pe care le poate chema direct un utilizator logat | 88: 81 ruleaza cu drepturile lui (deci le pazeste RLS), 7 cu drepturi depline; niciuna din cele 7 nu primeste un magazin fara sa verifice cine intreaba |

Cele 13 politici `ALL` (citire si scriere in aceeasi regula): `privat.store_settings`, `brands`, `categories`,
`custom_pages`, `customer_segment_members`, `customer_segments`, `discounts`, `forms`, `media_library`,
`notice_inbox`, `orders`, `products`, `sms_templates`.

**Ce spun cifrele:** din 96 de reguli de proprietar, 69 sunt doar de citire. Deci aproape toate SCRIERILE sunt
pazite de codul de pe server, nu de baza. La roluri, stratul de server e cel care hotaraste pentru scrieri, iar
RLS hotaraste pentru citiri.

### 4.2 Codul

| Ce | Cat |
|---|---|
| Fisiere cu `"use server"` | 114, cu ~800 de functii exportate (fiecare e o usa spre server) |
| Rute API | 205 (55 cronuri, 19 conturi de cumparator, 18 admin, 12 Stripe, restul integrari si publice) |
| Pagini ale panoului | 95 (58 sub Integrari) |
| Folosiri ale cheii de serviciu (`createAdminClient`, ocoleste RLS) | **756, in 298 de fisiere** (88 fisiere de actiuni, 88 biblioteci, 48 rute API, 37 pagini) |
| Cod de browser care vorbeste direct cu baza | 10 componente; doar 3 ating tabele; timpul real e folosit doar la tichetele de suport |
| Ajutor central „magazinul meu + am voie?” | NU exista: fiecare actiune isi face singura verificarea (249 de `auth.getUser()` in fisierele de actiuni) |
| Probe | 1.003 fisiere, 13.039 de probe |

### 4.3 „Magazinul acestui cont”: cele 252 de citiri

| Forma | Cate | Ce inseamna |
|---|---|---|
| dupa `id` SI dupa `user_id` | **189** (151 in actiuni, 30 in rute API) | primesc magazinul de la pagina si verifica doar ca e al contului. Merg cu mai multe magazine. La roluri trebuie schimbate: „al contului” devine „am voie in el”. |
| doar dupa `user_id`, un rand | **52**, in 52 de fisiere (38 pagini, 10 actiuni, 3 rute, 1 biblioteca) | presupun un magazin pe cont. Cele mai multe au `limit(1)`, deci cu doua magazine nu crapa, ci aleg TACUT unul (cel mai nou). |
| lista magazinelor contului | 11 | panoul ia azi `allBusinesses[0]` |

### 4.4 Ce sta pe CONT si ar trebui sa stea pe MAGAZIN

- **Abonamentul.** `users_profile` tine `plan`, `plan_interval`, `plan_expires_at`, `payment_failed_at`,
  `stripe_customer_id`, `suspended_until`. In Stripe, abonamentul poarta `metadata.user_id` si
  `client_reference_id = user.id`. Planul e citit in ~45 de fisiere (7 pagini de admin, 7 fisiere de actiuni,
  6 rute de admin, 6 biblioteci, 6 alte pagini, 5 pagini de panou, 4 rute Stripe, 4 cronuri) si scris de:
  webhookul Stripe, rutele de admin (`plan`, `bulk`, `suspend`), `createBusiness`.
- **Limita de produse:** `numaraProduseleContului` numara pe cont (17 folosiri ale limitei).
- **Fara `business_id`:** `notifications` (26 de folosiri in 22 de fisiere), `invoices` (23 in 9),
  `email_automations` (2 in 1), `orders_seen_at` (clopotelul de comenzi noi), `onboarding_completed`.
- **Planuri:** `free`, `basic`, `premium`, `ultra` (`src/lib/plans.ts`).

### 4.5 Ce exista deja si ajuta

- Regulile de acces din baza sunt scrise pe „magazinele mele”, deci merg cu mai multe magazine fara schimbare.
- Pe `businesses` nu exista unicitate pe `user_id`: baza primeste al doilea magazin.
- Meniul panoului are o singura sursa (`src/lib/navigatie-panou.ts`, cu proba care nu-l lasa sa divearga).
- Garda de administrator al platformei cere doua surse independente de rol: acelasi tipar se foloseste la roluri.
- Intrarea in contul altcuiva pentru suport (`/api/admin/impersonate`) e deja intarita si jurnalizata.
- Ramura veche `echipa-si-roluri` e la `c1892116` (04.09), cu 768 de comituri in urma si nimic al ei: se
  inlocuieste cu una noua din `main`.

---

## 5. Modelul tinta

### 5.1 Notiunile

| Notiune | Ce e |
|---|---|
| **Cont** | un om: adresa, parola, cod de intrare. Poate avea zero, unul sau mai multe magazine si poate fi membru in altele. |
| **Magazin** | ce e azi `businesses`. Are un singur **proprietar** (`businesses.user_id`, ca azi). |
| **Membru** | un cont cu acces intr-un magazin care nu e al lui, printr-un rol. |
| **Rol** | o multime de permisiuni. 5 roluri de sistem + roluri proprii ale magazinului. |
| **Permisiune** | o cheie de forma `modul.fapta`, de pilda `comenzi.vede`, `produse.sterge`. |
| **Magazinul curent** | magazinul in care lucrezi acum in acest browser. |

Proprietarul ramane in `businesses.user_id`. NU primeste rand de membru: asa exista o singura sursa pentru
„al cui e magazinul”, iar cele 96 de politici de azi raman adevarate pentru el fara nicio schimbare de sens.

### 5.2 Tabele noi (propunere)

| Tabel | Ce tine | Cine scrie |
|---|---|---|
| `membri_magazin` | `business_id`, `user_id`, `rol_id`, stare (activ / suspendat), cine l-a invitat, cand. Unic pe (magazin, cont). | doar serverul |
| `roluri_magazin` | rolurile: cele 5 de sistem (comune tuturor) si cele proprii (ale unui magazin), cu lista de permisiuni | doar serverul |
| `invitatii_magazin` | adresa invitata, rolul, amprenta jetonului (nu jetonul), expirarea (7 zile), acceptata / revocata | doar serverul |
| `abonamente_magazin` | pe magazin: plan, interval, expirare, plata esuata, clientul si abonamentul din Stripe | doar serverul (webhook, admin) |
| `jurnal_magazin` | cine, in ce magazin, ce a facut, asupra carui lucru, cand, de la ce adresa | doar serverul |
| `stare_membru` | pe (cont, magazin): cand a vazut ultima oara comenzile (clopotelul), ultimul magazin folosit | doar serverul |

Abonamentul NU se pune pe `businesses`: tabelul acela are o regula publica de citire (magazinele publicate), iar
planul si identificatorii Stripe n-au ce cauta la vedere.

Coloane noi: `business_id` pe `notifications`, `invoices`, `email_automations`.

### 5.3 Magazinul curent

- Se tine intr-un cookie pe care JavaScript nu il poate citi; contine doar identificatorul magazinului.
- La fiecare cerere serverul verifica: esti proprietar sau membru activ in el? Daca nu, cade pe ultimul folosit,
  apoi pe primul al tau, apoi pe primul in care esti membru. Daca n-ai niciunul: ecranul „Adauga un magazin”.
- PAGINILE isi iau magazinul din cookie (cele 52 de citiri). ACTIUNILE primesc magazinul de la pagina, ca azi
  (cele 189), si il verifica. Urmarea buna: doua file deschise pe doua magazine nu se incurca la salvare.
- Varianta cu magazinul in adresa (`/dashboard/<magazin>/...`), ca la Shopify, e mai curata dar muta toate cele
  95 de pagini: respinsa pentru acum.

### 5.4 Rolurile si permisiunile (PROPUNERE, vezi D1)

Modulele, luate din meniul panoului si din Setari:

| Modul | Fapte |
|---|---|
| `panou` | vede |
| `comenzi` | vede, creeaza, editeaza, anuleaza, awb, facturi, exporta |
| `retururi` | vede, gestioneaza |
| `decontari` | vede |
| `clienti` | vede, editeaza, exporta, sterge |
| `produse` (cu categorii, branduri, pachete) | vede, editeaza, sterge, import, stoc |
| `discounturi`, `oferte` | vede, editeaza |
| `statistici` | vede |
| `cosuri` | vede, recupereaza |
| `sms` | vede, trimite |
| `integrari` | vede, administreaza (chei si conectari) |
| `design` (editor, teme) | editeaza |
| `media` | vede, incarca, sterge |
| `pagini`, `formulare` | editeaza; `mesaje`: vede, raspunde |
| `setari.magazin`, `setari.vanzare`, `setari.clienti`, `setari.legal` | vede, editeaza |
| `abonament` | vede, administreaza |
| `echipa` | vede, administreaza |
| `jurnal` | vede |
| `suport` | vede, scrie |

Doar proprietarul, in afara oricarui rol: sterge magazinul, muta proprietatea, schimba rolul unui administrator.

Rolurile de sistem (v = vede, e = tot ce tine de modul, - = nimic):

| Modul | Administrator | Manager | Agent de vanzari | Responsabil produse | Operator comenzi |
|---|---|---|---|---|---|
| panou | v | v | v | v | v |
| comenzi | e | e | vede, creeaza, editeaza, awb, facturi | - | vede, editeaza, awb, facturi |
| retururi | e | e | v | - | e |
| decontari | v | v | - | - | - |
| clienti | e | fara stergere | vede, editeaza | - | v |
| produse | e | e | v | e | v |
| discounturi, oferte | e | e | v | oferte: e | - |
| statistici | v | v | - | - | - |
| cosuri | e | e | e | - | - |
| sms | e | e | - | - | - |
| integrari | e | v | - | - | - |
| design | e | - | - | - | - |
| media | e | e | - | e | - |
| pagini, formulare, mesaje | e | e | mesaje | - | - |
| setari (toate patru) | e | vanzare: v | - | - | - |
| abonament | vede, plateste (D12) | - | - | - | - |
| echipa | e, fara proprietar (D12) | - | - | - | - |
| jurnal | v | - | - | - | - |
| suport | e | e | e | e | e |

Rolurile proprii: proprietarul sau administratorul bifeaza fapte din lista de mai sus.

**O singura sursa.** Lista de permisiuni si matricea stau intr-un singur fisier. Din el se genereaza regulile din
baza, verificarile de pe server, meniul si probele. Nu se scrie aceeasi regula de mana in trei locuri.

### 5.5 Abonamentul pe magazin

- Fiecare magazin are randul lui in `abonamente_magazin`. Planul, limita de produse, blocarea la neplata si pagina
  de reactivare se judeca pe magazin. Un magazin neplatit nu le blocheaza pe celelalte; comutatorul merge si de pe
  pagina de reactivare.
- Stripe: la plata noua, sesiunea si abonamentul poarta `business_id` (si `user_id`, pentru compatibilitate).
  Webhookul afla magazinul in ordinea: `business_id` din metadate, apoi abonamentul cunoscut, apoi, pentru cele
  vechi, contul cu un singur magazin. Abonamentele existente NU se ating in Stripe la trecere.
- Trecerea: (1) se adauga tabelul, (2) codul scrie in ambele locuri, (3) se copiaza planul fiecarui cont pe
  magazinul lui, (4) citirile trec pe tabelul nou, cu un comutator de intoarcere, (5) dupa o perioada de liniste
  se scot coloanele vechi de pe cont.
- Cazuri de masurat in productie la E0, inainte de orice: conturi cu plan platit si fara magazin (plata din
  onboarding se face INAINTE de crearea magazinului), conturi care au deja mai multe magazine, planuri cu pret
  special, creditul de upgrade aflat in asteptare.
- Suspendarea pusa de platforma pe CONT (abuz) ramane pe cont. Cea pe magazin exista deja (`businesses.suspended_until`).

### 5.6 Echipa: cum decurge

1. Proprietarul (sau administratorul) scrie adresa si alege rolul.
2. Omul primeste un e-mail cu o legatura valabila 7 zile, de folosit o singura data, legata de adresa lui.
3. Daca are cont Edinio, se logheaza si accepta. Daca nu, isi face cont (parola, cod de intrare), fara pasii de
   deschidere a unui magazin si fara plan.
4. Ajunge in panoul magazinului, cu meniul rolului lui.
5. Scoaterea sau suspendarea are efect pe loc: permisiunile se citesc din baza la fiecare cerere, nu se tin in
   sesiune, deci nu exista „acces ramas” pana la relogare.

Un cont poate fi doar membru, fara niciun magazin al lui si fara abonament.

### 5.7 Jurnalul magazinului

Se scrie automat, din poarta de pe server, la fiecare fapta care schimba ceva: cine, ce actiune, asupra carui
lucru. Pentru faptele sensibile (pret, stergere, export de clienti, chei de integrari, echipa, abonament) se
scrie si detaliul. Intrarea suportului Edinio in cont apare marcata ca atare.

---

## 6. Cele trei straturi

### 6.1 Baza de date (RLS)

- O functie, `privat.magazinele_mele(permisiune)`, intoarce magazinele in care cel care intreaba e proprietar SAU
  membru activ cu permisiunea ceruta. Toate politicile de proprietar se rescriu pe ea:
  `business_id IN (SELECT privat.magazinele_mele('comenzi.vede'))`.
- Cele 83 de politici care nu sunt `ALL` se rescriu mecanic, cu cate o permisiune pe tabel (tabelul apartine unui
  modul; tabela de corespondenta se genereaza si o revad rand cu rand).
- Cele 13 politici `ALL` se despart in patru (citire, adaugare, modificare, stergere), fiecare cu permisiunea ei.
  E schimbarea cea mai periculoasa din toata lucrarea: poate taia TACUT accesul proprietarului. Se face tabel cu
  tabel, cu proba „inainte si dupa” (capitolul 8.2).
- Pentru membri, baza deschide doar CITIREA pe module si scrierea numai acolo unde codul scrie azi cu drepturile
  utilizatorului. Restul scrierilor raman pe server, sub poarta.
- `businesses`: membrii primesc citire; modificarea ramane a proprietarului la nivel de baza, iar membrii cu
  `setari.*` scriu prin server.
- `privat.store_settings` (cheile integrarilor, criptate): citire doar cu `integrari.administreaza` sau `setari.*`.
- Cele 48 de tabele fara politici, cele 14 politici de cont, cele 8 de admin si cele 10 publice nu se ating.
- Dupa fiecare migratie: drepturile lui `anon` verificate, `NOTIFY pgrst`, tipurile regenerate, baseline-ul refacut.

### 6.2 Serverul

- **O singura poarta**, `cereAcces(permisiune, magazin?)`. Intoarce omul, magazinul, rolul si permisiunile, sau
  refuza. Inlocuieste toate cele 252 de verificari scrise de mana.
- Fiecare functie exportata dintr-un fisier `"use server"` si fiecare ruta a panoului isi DECLARA permisiunea,
  chemand poarta. O proba statica citeste toate fisierele si pica daca o functie n-o cheama si nu e pe lista
  scurta a exceptiilor (publice, webhookuri, cronuri), fiecare cu motivul scris.
- Cheia de serviciu (756 de folosiri) ramane, dar cu regula: se foloseste numai DUPA poarta si numai cu magazinul
  intors de poarta. Fiecare fisier de actiuni trece printr-o lista de verificare, iar o proba incearca, pentru
  actiunile care primesc un identificator (comanda, produs, client), un identificator din ALT magazin.
- Paginile: fiecare pagina a panoului cere permisiunea de vedere a modulului ei; fara ea, omul e dus la prima
  pagina la care are voie, nu la o eroare.

### 6.3 Interfata

- Meniul se filtreaza dupa permisiuni, din aceeasi sursa (`MENIU_PANOU`).
- Butoanele de fapte pe care nu le poti face nu apar. E doar confort: adevarul e pe server si in baza.
- Setari → Echipa: membri, invitatii, roluri proprii, jurnal.
- Comutatorul de magazin in cardul din coltul panoului, vizibil si pe telefon.

---

## 7. Etapele

Fiecare etapa are: ce face, ce se vede, cum se probeaza, cand e gata. Ordinea e si ordinea dependentelor.

| Etapa | Ce | Se vede ceva? | Marime |
|---|---|---|---|
| E0 | Pregatire si plasa de siguranta | nu | mica |
| E1 | Poarta unica pe server, fara schimbare de comportament | nu | mare (lata, mecanica) |
| E2 | Magazinul curent | nu | medie |
| E3 | Abonament pe magazin | nu (daca iese bine) | **foarte mare, cu bani** |
| E4 | Notificari, facturi, automatizari, clopotel: pe magazin | nu | medie |
| E5 | „Adauga un magazin” + comutatorul | da, intai doar la tine | medie |
| E6 | Rolurile in baza | nu | **foarte mare, cu acces** |
| E7 | Rolurile pe server | nu | mare |
| E8 | Echipa in interfata: invitatii, roluri, jurnal, meniu | da, intai doar la tine | mare |
| E9 | Verificarea finala si lansarea | da, la toti | medie |

### E0. Pregatire si plasa de siguranta

- Se inchid lucrarile locale in curs (D9). Ramura noua `magazine-si-roluri` din `main`. `REGISTRU.md` deschis.
- Remasurare in PRODUCTIE, doar citire, cu acordul tau: cifrele din capitolul 4, plus cazurile din 5.5 si
  regulile pe depozitele de fisiere (nu sunt in schema din depozit).
- In baza demo: persoanele de proba (capitolul 8.1), create dintr-un script care se poate rula din nou.
- **Proba „proprietarul de ieri”:** un script care, logat ca proprietar al unui magazin demo, incearca pe fiecare
  tabel cu politica citirea, adaugarea, modificarea si stergerea, si scrie ce a mers. Rezultatul de azi se
  pastreaza ca reper. Fara el nu se atinge nicio politica.
- Gata cand: reperul exista, persoanele exista, cifrele de productie sunt in registru.

### E1. Poarta unica pe server

- Se scrie `cereAcces`, care deocamdata stie un singur lucru: „esti proprietarul”. Aceeasi regula ca azi.
- Se trec pe ea toate cele 252 de citiri, fisier cu fisier. Comportamentul ramane identic.
- Proba statica „nicio verificare de mana in afara portii” si proba „fiecare actiune cheama poarta”.
- Gata cand: toate portile de calitate trec, proba „proprietarul de ieri” da acelasi rezultat, iar o trecere prin
  toate cele 95 de pagini pe demo nu arata nicio diferenta.

### E2. Magazinul curent

- Cookie-ul, alegerea de rezerva, cele 52 de citiri trecute pe „magazinul curent”.
- Pe demo: un cont cu DOUA magazine. Se trece prin toate paginile in fiecare magazin si se verifica, prin cifre,
  ca fiecare pagina arata datele magazinului ales, nu ale celuilalt.
- Gata cand: nicio pagina nu mai alege tacut „cel mai nou magazin”; conturile cu un magazin nu vad nicio diferenta.

### E3. Abonament pe magazin

- Tabelul nou, scrierea dubla, copierea, mutarea citirilor (~45 de fisiere), limita de produse pe magazin,
  reactivarea pe magazin, Stripe cu `business_id`, rutele de admin.
- Proba statica: nimeni nu mai citeste planul de pe cont in afara unui singur ajutor.
- Probe cu bani, in modul de test al Stripe, cu ceasul de test: abonament nou, reinnoire, plata esuata si
  recuperata, anulare, upgrade si downgrade cu credit, anual, pret special, magazin al doilea, plata din
  onboarding inainte de crearea magazinului.
- Gata cand: toate scenariile de bani trec, iar pentru fiecare cont din demo planul vazut pe magazin e egal cu cel
  vazut ieri pe cont (comparatie automata, cont cu cont).

### E4. Datele de pe cont, pe magazin

- `business_id` pe notificari, facturi, automatizari; clopotelul pe (cont, magazin). Copiere, apoi mutarea citirilor.
- Gata cand: cu doua magazine, notificarile si facturile unuia nu apar in celalalt; numerele se potrivesc cu baza.

### E5. Mai multe magazine, la vedere

- „Adauga un magazin”: datele magazinului, planul si plata, crearea, saltul in el. Comutatorul. Admin adus la zi.
- In spatele unui comutator de functie pornit doar la contul tau.
- Probat in browser la 320, 390 si 1280, cu magazin platit, neplatit si suspendat.
- Gata cand: poti deschide de la zero al doilea magazin, il platesti in test, lucrezi in amandoua si le stergi.

### E6. Rolurile in baza

- Tabelele de membri, roluri, invitatii, jurnal. Functia `magazinele_mele`. Rescrierea celor 83 de politici, apoi
  despartirea celor 13 `ALL`, una cate una. Functiile cu drepturi depline, depozitele de fisiere, timpul real.
- Gata cand: proba „proprietarul de ieri” e identica dupa FIECARE migratie, iar matricea din 8.2 trece pentru toate
  persoanele, pe toate tabelele.

### E7. Rolurile pe server

- Fiecare din cele ~800 de functii si fiecare ruta a panoului primeste permisiunea ei. Lista se genereaza, o revad
  functie cu functie, iar tu vezi rezumatul pe module.
- Gata cand: pentru fiecare rol si fiecare functie, proba automata confirma „are voie” sau „e refuzat” exact cum
  spune matricea, iar incercarile cu identificatori din alt magazin sunt toate refuzate.

### E8. Echipa in interfata

- Setari → Echipa, invitatiile si e-mailul lor, acceptarea, rolurile proprii, jurnalul, meniul filtrat, paginile
  pazite, butoanele ascunse. Mutarea proprietatii si stergerea magazinului (D8).
- Gata cand: treci tu, in browser, prin fiecare rol: inviti, accepti, lucrezi, esti refuzat unde trebuie, scoti omul.

### E9. Verificarea finala si lansarea

- Capitolele 8.6-8.8 intregi, apoi capitolul 10.

---

## 8. Testarea

### 8.1 Persoanele de proba (in baza demo)

Proprietarul A · proprietarul B · cate un membru pe fiecare din cele 5 roluri, in magazinul A · un membru cu rol
propriu · un om membru si in A, si in B, cu roluri diferite · un cont cu doua magazine · un membru suspendat ·
un membru scos · un strain logat · un vizitator nelogat · administratorul platformei.

### 8.2 Baza: matricea persoana × tabel × comanda

Pentru fiecare persoana, fiecare tabel cu politica si fiecare comanda, proba incearca fapta cu drepturile acelei
persoane, intr-o tranzactie care se anuleaza la final, si compara cu ce spune matricea. Asteptarile se genereaza
din fisierul unic de permisiuni, nu se scriu de mana.

### 8.3 Serverul

- Proba statica: fiecare actiune si fiecare ruta declara o permisiune.
- Proba de refuz: fiecare functie, chemata de o persoana fara permisiune, refuza.
- Proba „alt magazin”: identificatori din B, trimisi de un membru al lui A, sunt refuzati.
- Pe demo, cu sesiuni adevarate: fluxurile principale pe fiecare rol (comanda, AWB, factura, produs, discount, export).

### 8.4 Interfata

Meniul, paginile si butoanele vazute de fiecare rol, verificate in browser la 320, 390 si 1280, cu numere reale.

### 8.5 Regula „proprietarul de ieri”

Dupa fiecare etapa si dupa fiecare migratie din E6: proba din E0 trebuie sa dea exact rezultatul de reper.

### 8.6 Banii

Scenariile din E3, rulate din nou la final, pe toata lucrarea.

### 8.7 Incercari de ocolire (lista de atac)

Un membru isi schimba singur rolul · un membru se face proprietar · un membru scos, cu fila ramasa deschisa ·
invitatie folosita a doua oara, expirata, sau cu alta adresa · cookie-ul magazinului schimbat de mana cu un magazin
strain · actiune chemata direct, fara pagina · functie a bazei chemata direct cu alt magazin · membru care cere
cheile integrarilor · membru care exporta clientii fara drept · administrator care incearca sa scoata proprietarul ·
doua file pe doua magazine, salvare in cea veche · intrarea suportului Edinio intr-un cont cu mai multe magazine.

### 8.8 Viteza si repetitia trecerii

- Planurile de executie ale interogarilor mari (lista de comenzi, de produse la 100.000, rapoartele) inainte si
  dupa rescrierea politicilor: fara incetiniri care se simt.
- Toate migratiile aplicate, in ordine, pe o baza goala refacuta din baseline si pe baza demo, cu drumul de
  intoarcere probat pentru fiecare.

### 8.9 Portile de calitate, la fiecare etapa

`tsc`, toata suita, `lint:prag --check`, `build:ci`, `tipuri-db`, `schema-baseline.sh --check`,
`coloane-cerute-exista`. Pe rand, cu serverul local oprit.

---

## 9. Riscuri

| Risc | Cum se vede | Plasa |
|---|---|---|
| Despartirea unei politici `ALL` taie accesul proprietarului | tacut: o lista goala, nu o eroare | proba „proprietarul de ieri” dupa fiecare migratie; un tabel pe rand |
| O actiune ramasa fara poarta, cu cheia de serviciu | un membru face ce nu are voie | proba statica + proba de refuz pe toate functiile + lista de verificare pe fisier |
| Abonamentul mutat gresit | magazin blocat pe nedrept sau deschis fara plata | scriere dubla, comparatie cont cu cont, comutator de intoarcere, scenariile de bani |
| Migratia aplicata fara cod, sau codul fara migratie | panoul rupt la toti | lansarea pe pasi (capitolul 10), registrul, regula „migratia si codul impreuna” |
| Politicile noi incetinesc listele mari | pagini lente | functia chemata o data pe interogare, indecsi pe membri, masurare inainte si dupa |
| Drepturi pe coloane si memoria PostgREST | „coloana nu exista” sau acces mai larg decat credem | `NOTIFY pgrst`, verificarea drepturilor lui `anon` dupa fiecare migratie |
| Ramura traieste saptamani, iar `main` merge inainte | conflicte mari la unire | `main` adus in ramura des; etapele invizibile urcate devreme (D6) |
| Doua file pe doua magazine | salvare in magazinul gresit | actiunile primesc magazinul de la pagina, nu din cookie; proba dedicata |
| Stergerea unui cont care are magazine si membri | date orfane | flux scris si probat in E8 |
| Lucrarea se intinde si se pierde firul | etape pe jumatate | `PLAN.md` + `REGISTRU.md` la zi dupa fiecare pas; fiecare etapa are „gata cand” |

---

## 10. Lansarea in productie (largire, mutare, strangere)

1. **Largire:** migratiile care doar adauga (tabele, coloane, functii). Merg cu codul vechi.
2. **Cod:** codul nou, care scrie in ambele locuri si citeste din cel nou cu intoarcere la cel vechi. Functiile
   vizibile, oprite.
3. **Copiere:** planul pe magazine, `business_id` pe notificari, facturi, automatizari. Comparatie automata.
4. **Mutarea citirilor**, cu comutator. Se urmaresc erorile si platile cateva zile.
5. **Politicile rescrise:** pentru proprietari sunt identice ca sens, deci codul le tolereaza din prima clipa.
6. **Pornirea functiilor:** intai la contul tau, apoi la toti.
7. **Strangere**, dupa o perioada de liniste: se scot coloanele si regulile vechi.

Fiecare pas are drumul lui de intoarcere, scris si probat pe demo inainte. S-a ales o singura lansare la final
(D6): ordinea ramane aceeasi, facuta intr-o singura fereastra, cu pasii 1-7 unul dupa altul.

---

## 11. Modul de lucru

- Ramura `magazine-si-roluri`, comit local pe fiecare pas, push doar la vorba ta, la final.
- Baza demo pentru tot ce inseamna schema si probe. In productie nu se aplica si nu se scrie nimic pana la lansare;
  de acolo se CITESTE doar ce trebuie masurat (structura si numere, fara date de oameni).
- Direct in chat, fara agenti, cum e regula ta.
- Fara aprobari cerute pe drum (ceruta de tine pe 29.11.2026). Hotararile pe care le iau singur se scriu in
  `REGISTRU.md`, la „Hotarari luate pe drum”, ca sa le vezi toate la final.
- Dupa fiecare etapa: ce s-a facut, ce am probat si ce nu, unde te uiti tu, ce urmeaza.
- Singurele lucruri la care ma opresc: ceva care ar atinge productia sau bani adevarati inainte de lansare.

---

## 12. Anexe

### 12.1 Ce nu am masurat inca (se face in E0)

- Productia: numarul real de tabele si politici azi, conturile cu mai multe magazine, conturile cu plan si fara
  magazin, planurile speciale.
- Regulile pe depozitele de fisiere (`products`, `gallery`, `logos`, `covers`): nu sunt in schema din depozit.
- Impartirea celor ~800 de functii pe module: se genereaza in E7.
- Cate dintre cele 756 de folosiri ale cheii de serviciu sunt in drumuri la care ajunge un membru.

### 12.2 De unde vin cifrele

Scripturile de masurare (schema, citirile magazinului, functiile chemabile) au rulat pe `main` local `92f10bbb`
si pe `migrations/000-schema-baseline.sql`. Se rescriu si se ruleaza din nou la E0, ca cifrele sa fie cele din
ziua pornirii.
