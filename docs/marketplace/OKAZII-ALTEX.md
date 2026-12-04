# Okazii.ro și Altex

Cerute pe 04.12.2026: două integrări de marketplace „complete și perfecte”. Construite pe ramura locală
`integrari-okazii-altex`; migrația stă în `docs/marketplace/migratii/2027-02-23-okazii-si-altex.sql` până la lansare
(aplicată numai pe baza DEMO `krycmubsiojipwslxrka`). Fișierul de față spune ce s-a construit, pe ce surse, ce s-a
probat și ce rămâne de confirmat.

## Sursele

| Ce | Unde |
|---|---|
| Okazii, API v2 | `https://api.okazii.ro/v2/docs?ui=re_doc` (Swagger, citit pe 04.12.2026): numai comenzi, AWB, facturi, livrarea prin Okazii (GDL), adresa de ridicare. Produsele NU sunt în API. |
| Okazii, produsele | „Manual de utilizare a sistemului Import XML” (noiembrie 2019) și șablonul XLS 2026: feed XML `<OKAZII><SETTINGS/><AUCTION/>…</OKAZII>`, citit de ei la intervalul ales în cont. |
| Okazii, pe viu | cheia de probă dată de proprietar: autentificarea `Bearer` merge, lista vie de curieri are 16 intrări (are și `ups`, specificația nu); `GET /export_orders` răspunde gol (contul n-are comenzi). Numai citiri. |
| Altex, API v2.0 | `https://marketplace.altex.ro/api_doc/v2.0` (Swagger 2.0, blocul `swagger-data`): produs + ofertă, stoc, comenzi, factură, AWB extern și generat, retururi (RMA), nomenclatoare, apelul de aprobare. |
| Altex, pe viu | fără chei (nu ne-au fost date): `401 {"message":["Access Denied."],"status":"error","data":[]}` la orice cerere nesemnată, `404 No route found` la o cale necunoscută. Nicio scriere. |
| Altex, semnătura | refăcută EXACT ca exemplul lor PHP și verificată cu PHP 8.4: 16 vectori JSON (`semnatura.test.ts`) și 7 vectori de formular și GET, reconstituiți ca `$_POST`/`$_GET` (`semnatura-formular.test.ts`). |
| Altex, ghidul easySales | `support.easy-sales.com` „Altex Marketplace Setup”: cele două stări (listare și ofertă), refuzul pentru EAN existent („This EAN is already exists on marketplace”), categoriile date pe vânzător, AWB-ul la comenzile Altex. |

## Okazii.ro: ce face fiecare parte

| Parte | Unde |
|---|---|
| Feedul XML, în flux, cu cheie pe magazin (amprentă sha-256, comparată în timp constant); feedul gol NU pleacă (503), fluxul rupt rămâne XML neînchis | `src/app/api/okazii/feed/[magazin]/[cheie]/route.ts`, `lib/okazii/feed.ts`, `xml.ts` |
| Articolele: variantele aplatizate, `UNIQUEID` ≤ 50 (`<32 hex>-<16 hex>`), titlu ≤ 80 tăiat pe cuvânt, GTIN de 13 cifre, prețul tăiat ca `PRICE` + `DISCOUNT_PRICE`, fără stoc = lipsește din feed | `lib/okazii/articole.ts` |
| Comenzile: citite după `updated_from` (pe zi, cu o zi de suprapunere), starea din liniile active, linia anulată iese din bani și din stoc | `lib/okazii/comenzi.ts`, `ingest.ts`, `sync.ts` |
| AWB-ul curierului propriu pleacă la ei (`PUT /order_awbs`), cu curierul din lista lor vie | `sync.ts`, `curieri.ts` |
| Factura emisă pleacă la ei ca PDF; întâi se întreabă dacă e deja acolo | `sync.ts` |
| Livrarea prin Okazii (GDL): AWB-ul prin contractul lor, sub `cuRegistru` (un singur foc); eticheta adusă de la ei la cerere, nepăstrată | `gdl.ts`, `src/app/api/okazii/eticheta/route.ts` |
| Panoul: Prezentare, Produse (cu verificarea întregului catalog), Comenzi, Feed, Setări (+ adresa de ridicare) | `features/okazii/page.tsx`, `OkaziiClient.tsx`, `OkaziiComandaPanel.tsx` |

## Altex: ce face fiecare parte

| Parte | Unde |
|---|---|
| Clientul semnat (SHA-512, ziua UTC `ddmm`), verdictele `chei` / `refuz` / `trecătoare`, plicul `{message, status, data}` | `lib/altex/client.ts`, `semnatura.ts` |
| Nomenclatoarele (categorii, seturi, atribute, curieri, locații) ținute minte PE MAGAZIN (categoriile sunt date pe vânzător) | `nomenclator.ts`, tabela `altex_nomenclator` |
| Maparea: fiecare variantă e un produs Altex cu EAN-ul ei; codul vânzătorului e identitatea articolului (aceeași ca la Okazii); atributele din alegeri, marcă și specificații; la liste nu se ghicește | `mapare.ts` |
| Coada: declanșatorul `altex_marcheaza_produsul` pune stocul (3), oferta (4) și conținutul (5) la orice scriere a unui produs ales; ștergerea marchează oferta „de retras” fără să oprească ștergerea | migrația, `coada.ts`, `oferte.ts` |
| Crearea IDEMPOTENTĂ: întâi se caută oferta după codul nostru (`product_codes[]`); EAN existent la Altex = oferta pe produsul lor | `oferte.ts` |
| Comenzile: lista pe dată (3 zile la fiecare trecere, toată fereastra o dată pe oră), detaliile numai pentru cele noi / schimbate / în carantină / deschise necitite de 3 ore; acceptarea automată numai când totul e legat și e stoc | `sync.ts`, `ingest.ts`, `comenzi.ts` |
| Banii: preț cu TVA pe linie, cota pe linie; la curierul Altex (4) transportul îl facturează ei; cardul cadou e plată, nu reducere (`order_source.deja_achitat`, citit de `rambursDeIncasat`) | `comenzi.ts`, `src/lib/orders/ramburs.ts` |
| AWB-ul propriu (PDF-ul etichetei, altfel pagina informativă) și factura (număr întreg, liniile active), sub `cuRegistru` | `sync.ts` |
| Acceptă / Gata de expediere / Anulează cu motiv, AWB generat prin Altex (eticheta păstrată privat în R2, cheie semnată) | `comanda.ts`, `awb-cerere.ts`, `AltexComandaPanel.tsx` |
| Retururile (RMA), cu datele de rambursare, vizibile numai cu `retururi.vede` | `sync.ts`, `getRetururiAltex` |
| Apelul de aprobare: cheie în adresă, conținutul NU se crede, doar pornește recitirea autentificată | `aprobare.ts`, `src/app/api/altex/aprobare/[magazin]/[cheie]/route.ts` |
| Panoul: Prezentare, Produse (cu fișa Altex a produsului), Categorii, Comenzi, Retururi, Setări | `features/altex/page.tsx`, `AltexClient.tsx` |

## Hotărâri care ating banii sau stocul

- **Starea nu coboară** (`marketplace/stare-fara-intoarcere.ts`), la amândouă: la ei nu există „expediată” în același
  sens, iar recitirea ar fi coborât comanda.
- **Prețul pe Altex pleacă CU TVA**, ca `catalog_price` din comenzile lor („tva included”) și ca pe altex.ro; cota în
  `vat`. Fără promoții: `price` = `selling_price` = prețul de vânzare (promoțiile lor cer date de cel mult 30 de zile).
- **Stocul neurmărit pleacă 100** pe Altex (`STOC_NELIMITAT`, ca la Trendyol); pe Okazii, plafonul din setări.
- **Plata la Okazii și Altex o confirmă comerciantul** (`plataSeSchimbaDeAici`): avansul Okazii și transferul Altex
  intră „neplătite”, iar AWB-ul propriu așteaptă confirmarea. Starea rămâne a lor (blocată de aici, ca la eMAG).
- **Pachetele (produse compuse) nu pleacă pe Altex**: stocul lor atârnă de componente, iar Altex cere EAN propriu.

## De confirmat cu Altex (marketplace@altex.ro), înainte de primul magazin

1. Prețul ofertei se trimite cu TVA? (Am presupus DA, din comenzile lor și din ghidul easySales „Default Tax Rate”.)
2. `max_products_on_order` (în parametrii specificației) sau `maxProductsOnOrder` (în exemplele lor)? Trimitem primul,
   și numai când e setat.
3. Câmpurile obligatorii la `awb/generate` (lista lor e lungă și amestecă `formData` cu un corp JSON).
4. Voucherul de pe linie: îl suportă vânzătorul sau Altex? (Îl scădem din total și o spunem pe comandă.)
5. `delivery_address` față de `shipping_address`: care e locul livrării? (Folosim `delivery_*`, și le arătăm pe
   amândouă când diferă.)
6. Numărul AWB-ului extern e „integer” la ei: AWB-urile cu litere (unele DHL) vor fi refuzate cu mesajul lor.
7. Forma corpului apelului de aprobare (JSON sau formular): ruta le citește pe amândouă.

## Pașii lansării (în ordinea asta)

1. Migrația pe PRODUCȚIE (`docs/marketplace/migratii/2027-02-23-okazii-si-altex.sql`). Apare confirmarea Supabase.
2. Fișierul se mută în `migrations/` (același nume), iar referința de schemă se reface: `bash scripts/schema-baseline.sh`.
3. Probele pe schema de referință cad în ziua lansării (memoria): în `src/lib/acces/permisiuni-baza.ts` intră cele opt
   tabele (`okazii_listari` și `altex_produse`, `altex_oferte` cu `LISTARI`; `okazii_comenzi`, `altex_comenzi` cu
   `COMENZI_DIN_AFARA`; `altex_sync_queue`, `altex_nomenclator` cu `INTEGRARI`; `altex_retururi` cu `retururi.vede`)
   și coloanele `okazii_config: CHEI, altex_config: CHEI`; numerele din `permisiuni.test.ts` cresc cu 8 (82 → 90,
   81 → 89). Generatorul (`scripts/roluri-in-baza.mjs`) trebuie să dea exact regulile `membri_citesc` deja puse de
   migrație, iar amprentele (`roluri-amprente.ts`) se refac. Apoi suita ÎNTREAGĂ.
4. Porțile, pe rând, cu serverul local oprit: `tsc`, `npm test`, `build:ci`, `lint:prag --check`, `tipuri-db --check`,
   `schema-baseline --check`.
5. `git push`. Întrerupătoarele: `OKAZII_LIVE` și `ALTEX_LIVE` (implicit pornite); `=false` oprește cronul și
   conectările noi.

## Întoarcerea

Codul se scoate cu un revert al comitelor ramurii. Migrația e aditivă (coloane noi, tabele noi, declanșatorul pe
`products`, două funcții cu lista albă lărgită); de scos, în ordine: declanșatoarele `altex_marcheaza_produsul` și
`altex_retrage_la_stergere`, funcțiile noi, tabelele noi, coloanele `okazii_config`/`altex_config` din vedere și din
`privat.store_settings`, iar listele albe (`revendica_din_coada`, `operatii_externe_furnizor_check`) la forma de
dinainte.
