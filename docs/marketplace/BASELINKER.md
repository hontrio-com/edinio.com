# BaseLinker

Cerută pe 04.12.2026, după Okazii.ro și Altex, „ca să terminăm cu secțiunea de Marketplace”. Construită pe aceeași ramură
locală (`integrari-okazii-altex`) și LANSATĂ tot pe 04.12.2026, după auditul final: migrația
`migrations/2027-02-24-baselinker.sql` e în producție, codul pe `main`. Fișierul spune ce s-a construit, pe ce surse,
ce s-a probat și ce rămâne de confirmat pe un cont adevărat.

## Ce este, pe scurt

BaseLinker (Base) e un administrator de comenzi peste mai multe canale. Pentru Edinio e un **hub**, ca easySales:
comenzile **vitrinei** pleacă acolo, unde se fac factura și AWB-ul; starea, AWB-ul și factura se întorc; stocul
produselor legate vine din catalogul lor. Comenzile de marketplace conectate direct în Edinio NU pleacă în BaseLinker
(le procesează marketplace-ul).

## Sursele

| Ce | Unde |
|---|---|
| API-ul | `https://api.baselinker.com/` („last updated 2026-12-02”), citit pe 04.12.2026: un singur capăt, `POST connector.php`, antetul `X-BLToken`, formular `method` + `parameters` (JSON). Limita: 100 de cereri pe minut. |
| Metodele folosite | `getInventories`, `getInventoryWarehouses`, `getOrderSources`, `getOrderStatusList`, `getInventoryProductsList` (cu variante), `getInventoryProductsStock`, `addOrder`, `getOrders`, `setOrderStatus`, `getOrderPackages`, `getInvoices`, `getJournalList`. |
| Pe viu | fără cont (nu ne-a fost dat token): orice eroare vine cu **HTTP 200** și `{"status":"ERROR","error_code":...}` (`ERROR_BAD_TOKEN`, `ERROR_UNKNOWN_METHOD`). Nicio scriere. |

## Ce face fiecare parte

| Parte | Unde |
|---|---|
| Clientul: verdictele `chei` / `refuz` / `trecătoare` citite din corp (nu din codul HTTP); limita de cereri recunoscută înaintea tokenului refuzat; socoteala locală a cotei (80 pe minut, rest pentru ecrane) | `lib/baselinker/client.ts` |
| Ștampila la plasare (în bază, `hub_baselinker_stampileaza`, după cea easySales): nu marketplace, nu easySales, nu fișiere de personalizare, numai cu trimiterea pornită și tokenul bun | migrația, §4 |
| Evidența trimiterii: `asteapta_plata` (online neîncasată) → `de_trimis` → `in_curs` → `trimisa` → `inchisa` (livrată sau anulată la ei); `eroare`, `preluata`, `anulata` | migrația, §3 și §4, `baselinker_marcheaza_comanda` |
| Comanda trimisă: prețuri brute, cota pe linie (`planulCotelor`), taxa de ramburs și reducerile ca linii proprii, transportul în `delivery_price` (la cote amestecate, împărțit pe cote, ca linii); garda sumelor (liniile trebuie să dea `orders.total`); eticheta `Edinio #nr (marca)` în `extra_field_1`; liniile legate cu `product_id`/`variant_id` și depozitul citit | `comanda-de-trimis.ts` |
| Trimiterea: revendicare cu compare-and-set; răspuns nesigur = comanda se CAUTĂ la ei (email, apoi sursa, apoi data) de două ori, pe zece minute, înainte de orice retrimitere; după 6 cicluri nesigure se oprește la om | `sync.ts`, `trimiteComenzile` |
| Oglinda: jurnalul lor (cel mult 3 pagini pe trecere, numai comenzile noastre) + recitirea la 30 de minute a celor deschise din ultimele 60 de zile; starea prin harta omului, care nu coboară; AWB-ul cu adresa de urmărire și curierul real; factura; comanda dispărută (două citiri goale) se oprește la om | `sync.ts`, `oglindaComenzilor`, `aplicaComandaCitita` |
| Stocul: disponibilul depozitului ales (stoc minus rezervări), minus ce s-a vândut în vitrină și n-a ajuns la ei; o creștere după o vânzare recentă așteaptă; siguranța de masă; oprit cât timp un marketplace vinde direct din Edinio | `stoc.ts`, `canale.ts`, `aplicaStoculDinBaseLinker` |
| Legarea: SKU, apoi EAN, numai potriviri unice; părintele cu variante nu e articol; legăturile de mână rămân; o dată pe zi și la cerere | `potrivire.ts`, `legaProdusele`, `legaDeManaBaseLinker` |
| Porțile din Edinio (factura, AWB-ul, loturile, facturarea automată, returul curierului, starea, editarea, ștergerea), pereche cu easySales | `orders/origin.ts`, `baselinker/paza.ts`, `huburi-pereche.test.ts` |
| Contul cumpărătorului: anularea refuzată (`procesata-extern`, comerciantul e anunțat); AWB-ul de la ei vizibil, cu curierul real | migrația §5 și §6, `cont/anulare.ts`, `cont/urmarire.ts` |
| Cronul (în trecerea comună de marketplace): comenzile în fiecare minut, oglinda la două, stocul la cinci, legarea la zece (doar unde e mai veche de o zi) | `src/app/api/cron/baselinker-sync/route.ts` |
| Panoul: Prezentare, Comenzi, Produse, Setări; panoul comenzii (Anulează în BaseLinker, Preia în Edinio, Retrimite, Trimite din nou) | `features/baselinker/page.tsx`, `components/dashboard/baselinker/` |

## Hotărâri care ating banii sau stocul

- **Un singur hub.** easySales și BaseLinker se exclud la conectare, în ambele sensuri.
- **Plata online pleacă după încasare** (`asteapta_plata`), ca la easySales: o automatizare de-a lor ar fi emis AWB pe
  bani lipsă. Rambursul pleacă imediat.
- **Reducerile ca linii negative**, cu rezervă: documentația nu spune dacă `addOrder` primește prețuri negative. Un
  refuz pe o asemenea comandă o retrimite o dată cu reducerile topite în prețuri (proporțional, pe cote), iar
  magazinul ține minte forma care merge (`reduceri_in_preturi`).
- **Stocul vine din BaseLinker NUMAI fără marketplace-uri conectate direct în Edinio**: vânzările lor nu ajung acolo,
  iar citirea următoare le-ar fi „înviat”. Marketplace-urile se conectează în BaseLinker.
- **Comenzile trimise scad stocul din depozitul citit** (`warehouse_id` intern pe liniile legate).
- **Anularea la ei pune marfa înapoi numai dacă n-a plecat**; o comandă plătită online anulată acolo cere rambursarea de
  mână (anunț în clopoțel).
- **Un cont BaseLinker poate servi mai multe magazine Edinio** (de aceea NU e în `cont-marketplace-unic`): comenzile ies
  din Edinio, nu intră, deci nu se dublează; eticheta poartă marca magazinului.

## Probat

- 25 de probe pe logica pură (`baselinker.test.ts`) și 4 probe de pază (`huburi-pereche.test.ts`); suita întreagă verde.
- Pe DEMO: ștampila (ramburs, card, anulare înainte de plecare, comandă trimisă care nu coboară, marketplace
  neștampilat, ștampilă falsă scoasă), anularea din cont, „Preia în Edinio” (stare greșită refuzată), „Trimite din nou”
  (`deja`, comandă anulată), AWB-ul în `cont_comanda_mea`.

## De confirmat pe un cont adevărat (nu am avut token)

1. `addOrder` primește linii cu preț negativ? (Rezerva acoperă un „nu”.)
2. Codul de eroare la depășirea cotei (am presupus un mesaj cu „limit”/„blocked until”).
3. Jurnalul (`getJournalList`) trebuie pornit în setările API ale contului; fără el, starea vine la 30 de minute.
4. Setările contului: stocul scade sau se rezervă pentru comenzile din sursa aleasă; cota TVA a transportului după
   produse (la o singură cotă, transportul pleacă în `delivery_price`, fără cotă).

## Lansarea (făcută pe 04.12.2026, după Okazii și Altex)

1. Migrația în producție, verificată acolo: 2 tabele cu RLS și 4 reguli, browserul doar citește, declanșatorii
   `hub_baselinker_*` pe `orders` după cei easySales, anularea din cont și AWB-ul din `cont_comanda_mea` peticite,
   tokenul criptat, `baselinker_preia_in_edinio` închisă pentru browser, 0 comenzi ștampilate (nimic conectat încă).
   Pe DEMO, constrângerea de stare (`inchisa`) cere încă un `drop constraint`: se aplică odată cu curățarea bazei demo.
2. Fișierul în `migrations/`, schema de referință refăcută, `permisiuni-baza.ts` (tabelele `baselinker_legaturi` cu
   listările, `baselinker_comenzi` cu comenzile din afară, coloana `baselinker_config` cu cheile), suita și porțile.
3. Push; CI și producția verificate.

## Întoarcerea

`BASELINKER_LIVE=false` în Vercel oprește cronul și conectările noi. Deconectarea din panou întoarce în Edinio
comenzile netrimise. Declanșatorii (`hub_baselinker_*`) nu ștampilează nimic fără un cont conectat cu trimiterea pornită.
