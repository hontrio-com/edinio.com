# Registrul lucrarii „un cont, mai multe magazine + echipa si roluri”

Tot ce productia NU are inca si tot ce s-a hotarat pe drum. Se scrie in clipa schimbarii, nu la final.
Planul: `PLAN.md`, in acelasi folder. Ramura: `magazine-si-roluri` (LOCALA, din `main` la `92f10bbb`).

## Starea pe etape

| Etapa | Ce | Stare | Comituri |
|---|---|---|---|
| E0 | Pregatire si plasa de siguranta | IN LUCRU (pornita 29.11.2026) | - |
| E1 | Poarta unica pe server | neinceputa | - |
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

## E. Masuratori (reperele de la pornire)

Se completeaza in E0: cifrele din productie, cifrele din baza demo, reperul probei „proprietarul de ieri”.

## Jurnalul etapelor

### E0. Pregatire si plasa de siguranta

- 29.11.2026: plan aprobat. Ramura `magazine-si-roluri` deschisa din `main` (`92f10bbb`, cu cele 2 comituri locale
  nepusate dedesubt). Prototipul de Pagini pus deoparte (vezi D). Registrul deschis.
- Urmeaza: remasurarea in productie (doar citire), compararea schemei demo cu productia, persoanele de proba in
  demo, proba „proprietarul de ieri” si reperul ei.
