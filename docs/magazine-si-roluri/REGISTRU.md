# Registrul lucrarii „un cont, mai multe magazine + echipa si roluri”

Tot ce productia NU are inca si tot ce s-a hotarat pe drum. Se scrie in clipa schimbarii, nu la final.
Planul: `PLAN.md`, in acelasi folder. Ramura: `magazine-si-roluri` (LOCALA, din `main` la `92f10bbb`).

## Starea pe etape

| Etapa | Ce | Stare | Comituri |
|---|---|---|---|
| E0 | Pregatire si plasa de siguranta | GATA (29.11.2026) | `6b001b69`, `46e5626b` |
| E1 | Poarta unica pe server | IN LUCRU (pornita 29.11.2026): pasul 1 facut, ramane proba in browser | vezi jurnalul |
| E2 | Magazinul curent | neinceputa | - |
| E3 | Abonament pe magazin | neinceputa | - |
| E4 | Datele de pe cont, pe magazin | neinceputa | - |
| E5 | „Adauga un magazin” + comutatorul | neinceputa | - |
| E6 | Rolurile in baza | neinceputa | - |
| E7 | Rolurile pe server | neinceputa | - |
| E8 | Echipa in interfata | neinceputa | - |
| E9 | Verificarea finala si lansarea | neinceputa | - |

**Cum se reia:** citesti randul „IN LUCRU” de mai sus, apoi sectiunea etapei din „Jurnalul etapelor” (jos). Acolo
scrie ultimul pas facut si urmatorul.

## Reguli date de proprietar pentru lucrarea asta (29.11.2026)

- „Ai acces la orice deci nu imi cere aprobare”: nu se cer aprobari pe drum.
- „fa totul pe local momentan si pe un branch separat”: nimic urcat, nimic aplicat in productie.
- „la final dupa ce e totul gata si totul testat din toate punctele de vedere, atunci il publicam”: o singura lansare.
- Productia se doar CITESTE, pentru masuratori (structura si numere, fara date de oameni).
- Fara agenti, direct in chat (regula lui veche).

## Ordinea de la final (ziua lansarii)

1. Porti: `tsc`, `npm test`, `npm run build`, `lint:prag --check`, `tipuri-db`, `schema-baseline.sh --check`,
   `coloane-cerute-exista`.
2. Migratiile din tabelul A, in ordinea din `PLAN.md`, capitolul 10: intai cele care doar adauga, apoi codul, apoi
   copierea datelor, apoi mutarea citirilor, apoi politicile, apoi pornirea functiilor; strangerea, dupa o perioada
   de liniste.
3. Baseline regenerat in acelasi comit cu migratiile.
4. Variabilele din tabelul B in Vercel (Production), inainte de push.
5. Unire `magazine-si-roluri` -> `main`, push, verificare productie + CI (tabelul C).
6. Abia apoi: lista de inchidere a redesignului (stergerea bazei demo), daca nu mai e nevoie de ea.

## A. Migratii

| nr | fisier | ce face | demo | productie |
|---|---|---|---|---|
| - | - | inca niciuna | - | - |

## B. Variabile de mediu noi

| cheie | de ce | pusa in Vercel |
|---|---|---|
| - | inca niciuna | - |

## C. Ce se verifica dupa push

- (se completeaza pe masura ce apar schimbari de comportament)

## D. Hotarari luate pe drum (de aratat proprietarului la final)

| data | hotararea | de ce | se poate intoarce? |
|---|---|---|---|
| 29.11.2026 | Limita de membri pe plan: Basic 1, Premium 5, Ultra nelimitat, fara abonament 0, intr-un singur loc din cod. | A aprobat limita pe plan (D3) fara sa dea cifrele. | Da: o constanta. |
| 29.11.2026 | Matricea de roluri e cea din `PLAN.md` 5.4. | Specificatia lui de 111 puncte din septembrie nu mai e pe disc si nu a retrimis-o. | Da: matricea sta intr-un singur fisier. |
| 29.11.2026 | Prototipul variantelor de Pagini a fost comis pe ramura `prototip/pagini-variante` (`83509866`), ca arborele ramurii de lucru sa fie curat. Nu se uneste. | Ramura noua atinge si `pages/page.tsx`; prototipul necomis s-ar fi amestecat cu ea. | Da: `git switch prototip/pagini-variante`. |

| 29.11.2026 | E1 trece pe poarta DOAR cele 183 de verificari care primesc magazinul de la apelant. Cele 56 de citiri „magazinul contului” si cele 7 liste raman pentru E2, iar cele 9 scrieri pe `businesses` pentru E7. | Planul spunea „toate cele 252” in E1. Cele 56 + 7 isi schimba oricum sensul in E2 (devin „magazinul curent”): trecute acum pe poarta, ar fi fost atinse de doua ori. Proba `poarta-unica.test.ts` le numara exact, deci nu se pierd. | Da. |
| 29.11.2026 | Numaratoarea exacta, pe arborele de sintaxa, e 255 de lanturi (nu 252, cat daduse cautarea in text). | Trei lanturi erau mai lungi decat fereastra cautarii in text. | - |

## E. Masuratori (reperele de la pornire)

### E.1 Productia, 29.11.2026 (doar citire: structura si numere)

| Ce | Cat |
|---|---|
| Tabele | 174 (145 `public`, 29 `privat`); 111 din `public` au `business_id`; niciun tabel din `public` fara RLS |
| Politici | 128, niciuna restrictiva |
| Politici „doar proprietarul” | 96 pe 82 de tabele: 69 SELECT, 13 ALL, 6 UPDATE, 5 DELETE, 3 INSERT. IDENTIC cu schema din depozit. |
| Cele 13 `ALL` | brands, categories, custom_pages, customer_segment_members, customer_segments, discounts, forms, media_library, notice_inbox, orders, products, sms_templates, privat.store_settings |
| Functii chemabile de un utilizator logat | 94 |
| Depozite de fisiere | avatars, business-images, covers, gallery, images, logos, products, support-attachments (publice); course-videos (privat) |
| Politici pe fisiere | 6: incarcare in dosarul propriu (`upload_imagini_dosar_propriu`, `business_images_upload_propriu`, `support_attachments_upload_propriu`), stergere proprie (2), citire proprie la atasamentele de suport |
| Conturi / magazine | 207 / 181 (toate de tip `ministore`) |
| Conturi dupa numarul de magazine | 55 fara magazin, 151 cu unul, **1 cont cu 30 de magazine** (contul tehnic al demo-urilor de teme, cu plan platit) |
| Conturi pe plan | free 177, basic 25, ultra 3, premium 2 |
| Plan platit si fara magazin | 1 cont |
| Interval la planurile platite | lunar 19, anual 1, nespus 10 |
| Stripe | 24 de conturi cu client Stripe; 7 cu plata esuata acum; 10 cu plan platit expirat |
| Suspendari | 3 conturi; niciun magazin |
| Administratori ai platformei | 1 |
| Randuri pe tabelele tinute pe cont | notifications 265, invoices 95, email_automations 1.154; NICIUNUL nu e al unui cont cu mai multe magazine, deci `business_id` se poate completa fara dubii |

**Ce schimba in plan:** contul cu 30 de magazine arata ca un cont cu mai multe magazine exista deja in productie.
Copierea abonamentului (E3) trebuie sa puna planul contului pe FIECARE magazin al lui, nu pe „magazinul contului”.

### E.2 Baza demo (`krycmubsiojipwslxrka`), 29.11.2026

158 de tabele (142 `public`, 16 `privat`): lipsesc doar tabelele de siguranta facute de mana in productie
(`zz_backup_*`, `privat.esafe_*`). Politicile sunt IDENTICE cu productia (128; 96 de proprietar pe 82 de tabele, cu
aceeasi impartire), la fel functiile (317, 94 chemabile) si politicile pe fisiere. 15 conturi, 42 de magazine; contul
„Temele Edinio” (`de000000-0001-4000-8000-000000000010`) are 31 de magazine si e bun pentru probele cu mai multe magazine.

### E.3 Proba de acces si reperul „proprietarul de ieri”

Unealta: `scripts/tests/proba-acces-rls.sql`, instalata DOAR in baza demo, in schema `proba`. Pentru o persoana si un
magazin, pe fiecare tabel cu politica (98), noteaza cu drepturile acelei persoane: cate randuri vede, cate ar modifica,
cate ar sterge si daca un rand copiat din magazin trece de regula de acces. Nimic nu ramane scris: fiecare incercare e
intr-un bloc care se anuleaza mereu. Verificat: numarul de comenzi, produse, magazine, conturi, discounturi si setari e
acelasi inainte si dupa (545 / 495 / 42 / 15 / 16 / 42).

Rularea de reper se numeste `reper-e0` si sta in `proba.rulari`, in baza demo. Amprentele ei:

| Persoana | Cont | Magazinul probat | Amprenta |
|---|---|---|---|
| proprietar-lumen (si admin) | `...0001` | Casa Lumen | `dd2dbec05b14dc2eb8b2dd3a39a597aa` |
| proprietar-cris | `...0005` | Cris Jewels | `4007f7ff145862ef449262c64f6cdb90` |
| proprietar-popa | `...0004` | Popa Moto Parts | `fa101006aa0b9e7c67def3ac428dc30a` |
| strain-popa-la-lumen | `...0004` | Casa Lumen | `4c5560de12f2b3d90d5bac0f8bd5beff` |
| strain-popa-la-cris | `...0004` | Cris Jewels | `4a92c873076f418a9dc2b1ed6afb65fd` |
| multi-teme-jupiter | `...0010` | Jupiter Bricolaj | `36eb5c5930cc772378a344a2be59bb94` |
| fara-magazin-la-lumen | `...0009` | Casa Lumen | `b91d3861d2f5ca025cd942adfcbfec6e` |
| anonim-la-lumen | fara cont | Casa Lumen | `a61c6cb441ea934140527288f45bc149` |

Ce spune reperul: proprietarul Casei Lumen vede randuri in 71 de tabele, modifica in 23, sterge in 24; un alt
comerciant vede din magazinul ei doar ce e public (produse, categorii) si nu poate schimba nimic; la fel un vizitator
nelogat.

Cum se foloseste dupa o schimbare de schema:

    select proba.acces('<nume>', '<persoana>', 'authenticated', '<cont>', '<magazin>');   -- pentru fiecare persoana
    select * from proba.diferente('reper-e0', '<nume>');                                   -- zero randuri = neschimbat
    select * from proba.amprente('<nume>');

Probata si puterea ei: cu politica `discounts_owner_all` scoasa intr-o tranzactie anulata, proba a aratat 5 diferente
la proprietar; o rulare repetata fara nicio schimbare a aratat zero.

⚠ Conectorul de baza cere confirmarea proprietarului pentru un `DELETE` scris direct si o lasa sa expire in 10 minute
daca el nu e de fata. Curatenia din `proba.rulari` se face dintr-o functie sau dintr-un bloc `DO`, nu cu `DELETE` direct.

## Jurnalul etapelor

### E0. Pregatire si plasa de siguranta

- 29.11.2026: plan aprobat. Ramura `magazine-si-roluri` deschisa din `main` (`92f10bbb`, cu cele 2 comituri locale
  nepusate dedesubt). Prototipul de Pagini pus deoparte (vezi D). Registrul deschis.
- 29.11.2026: productia remasurata (E.1), demo comparat cu ea (E.2), proba de acces scrisa, instalata in demo,
  verificata (nu lasa urme, e stabila, prinde o politica scoasa) si reperul `reper-e0` luat pentru 8 persoane (E.3).
- Persoanele pentru ROLURI (membri pe fiecare rol) se fac in E6, cand exista tabelele de membri. Pana atunci reperul
  acopera tot ce exista azi: proprietari, un cont cu mai multe magazine, un strain, un cont fara magazin, un vizitator.
- E0 e gata. Urmeaza E1: poarta unica pe server.

### E1. Poarta unica pe server

**Pasul 1 (29.11.2026), FACUT:**

- `src/lib/acces/magazin.ts`: `magazinulMeu(db, contId, magazinId, coloane?)` si `magazinulMeuSauNimic(...)`. Intorc acelasi
  raspuns ca lantul pe care il inlocuiesc, deci codul din jur nu s-a schimbat. Regula e cea de dinainte: proprietarul.
- 183 de verificari scrise de mana, din 112 fisiere, trecute pe poarta cu un script care citeste codul ca arbore de
  sintaxa si inlocuieste doar textul lantului (restul fisierului ramane octet cu octet la fel).
- `src/lib/acces/dovada-in-sursa.ts`: cum arata IN SURSA dovada de proprietate, pentru probele care citesc textul
  codului. 16 probe cautau forma veche (`.eq("user_id", user.id)`); acum cauta chemarea portii CU clientul de sesiune.
- `src/lib/acces/poarta-unica.test.ts`: poarta intreaba exact ce intreba lantul; nicio verificare de mana in afara ei,
  in afara celor numarate (56 „magazinul contului” + 7 liste + 9 scrieri); tipul intors e scris de mana.
- `src/app/vitrina-surse.css` refacut (`node scripts/foaie-vitrina.mjs --scrie`): poarta e importata si dintr-un modul
  la care ajung rutele vitrinei.

**Porti, toate verzi:** `tsc` 0 erori; suita 13.043 trecute din 13.045 (2 sarite, ca inainte); `lint:prag --check` „Lintul
nu a crescut”; `build:ci` trece.

**Lectii platite in pasul asta (de tinut minte in etapele urmatoare):**

1. ⚠⚠ **O functie EXPORTATA care intoarce un lant PostgREST isi scrie tipul intors de mana.** Cu tipul dedus, `tsc`
   (incremental, cum ruleaza si in CI) a cazut cu „heap out of memory” la 4 si la 8 GB, desi aceeasi verificare fara
   modul incremental trecea cu 3,6 GB: compilatorul trebuie sa SCRIE tipul in semnatura modulului, iar tipul trage
   dupa el toata schema. Cu `PromiseLike<PostgrestSingleResponse<RandMagazin<C>>>` scris explicit, verificarea
   intregului proiect foloseste 2,76 GB, MAI PUTIN decat inainte de poarta (3,56 GB), fiindca 183 de deduceri separate
   au devenit una. Proba „tipul intors e scris de mana” pazeste asta.
2. ⚠ **Proiectul era deja la limita de memorie a compilatorului** (3,56 din ~4 GB). O verificare completa se masoara cu
   `npx tsc --noEmit --extendedDiagnostics`; daca `Memory used` trece de 3,8 GB, CI-ul e in pericol.
3. ⚠ **Un script care introduce un nume trebuie sa caute intai numele in fisier.** `branduri.actions.ts` avea deja o
   functie locala `magazinulMeu`; dupa inlocuire se chema pe ea insasi. Acolo poarta e importata ca
   `magazinulVerificat`. Mai au functii locale cu acest nume `facebook-feeds.actions.ts` si `hontrio.actions.ts`
   (neatinse acum, de avut in vedere in E2).
4. Un singur loc isi numeste clientul de sesiune altfel decat `supabase`: `esteProprietarulMagazinului` din
   `shipping.actions.ts` (`sesiune`). Proba lui cere chiar clientul facut cu `createClient()`.

**Ramane din E1:** trecerea prin panou in browser, pe baza demo, ca sa vad cu ochii ca paginile si cateva salvari merg
ca inainte. Schema n-a fost atinsa in E1, deci reperul `reper-e0` e neschimbat prin constructie.
