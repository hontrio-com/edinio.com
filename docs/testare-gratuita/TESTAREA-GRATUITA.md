# Testarea gratuita de 15 zile (readusa pe 08.12.2026)

Cerut de el pe 08.12.2026: „Hai sa reactivam sistemul vechi de testare gratuita cu 15 zile”. Fusese scoasa pe
12.10.2026 (commiturile `1125a748`, `7d2a8b08`, `f6b763c1`): de atunci magazinul se crea numai dupa o plata
confirmata.

Stare: LANSATA pe 08.12.2026 (lansarea unica). Migratia `migrations/2027-03-06-testarea-gratuita.sql` e in productie,
aplicata dupa migratiile procesatorilor si inaintea codului; semnul s-a pus pe 167 de conturi din 213.

## Hotararile lui (08.12.2026)

| Intrebarea | Raspunsul lui | Ce inseamna |
| --- | --- | --- |
| Ce primeste magazinul | „Gratuit, cu 500 produse” | planul `free` 15 zile, cu limita de produse a planului Basic (500); „Creat cu Edinio” ramane in subsol, echipa se invita doar pe un plan platit |
| Cine o primeste | „Conturile fara magazin, o data” | si cei inscrisi dupa 12.10.2026 care s-au oprit la pasul de plan; nu cine a avut deja o testare, un plan, o plata sau un magazin; „Adaugă un magazin” ramane platit |
| Unde se ofera | „Peste tot, ca inainte” | site (antet, prima pagina, preturi, „Începe gratuit”, „15 zile gratuit, fără card”), pagina de plan, centrul de ajutor, e-mailuri, cele 2 articole de blog |

## Cum merge

1. Pagina de plan (`/onboarding/plan`) intreaba serverul ce-i poate oferi omului pe langa planuri
   (`ofertaPasuluiDePlan`, `src/lib/actions/testare.actions.ts`). Daca are dreptul la testare, sub planuri apare
   chenarul „Nu vrei să alegi un plan acum?” cu „Începe gratuit”.
   Chenarul sta SUB carduri, ca sa nu mute nimic cand apare (actiunile de server ruleaza una cate una, deci raspunsul
   vine dupa `trackOnboardingStep`).
2. „Începe gratuit” cheama `createBusiness` cu `testare: true` si fara sesiune Stripe.
3. `createBusiness` intreaba intai de plata (`abonamentulPentruMagazinNou`). O pana la Stripe (`indisponibil`) si o
   plata deja folosita ies inainte, ca pana acum. Fara plata, testarea se cere numai daca omul a cerut-o si numai
   pentru primul magazin; o cere bazei (`pornesteTestarea`, adica `porneste_testarea`). O eroare a bazei iese cu
   mesaj; un refuz iese cu „Perioada de testare gratuită a fost folosită deja pe acest cont…”, iar chenarul dispare.
4. `porneste_testarea(p_cont, 15)` hotaraste, intr-o tranzactie, cu randul contului blocat:
   - un cont cu magazin: refuz;
   - o testare care asteapta deja magazinul (crearea a cazut dupa pornire): o intoarce pe aceeasi;
   - orice alt rand in asteptare (o plata): refuz;
   - semnul `testarea_folosita_la`, un plan sau o data pe cont: refuz;
   - altfel pune semnul, oglinda pe cont (`free` + data) si randul care asteapta magazinul (`sursa = 'testare'`).
5. INSERT-ul magazinului: declansatorul `businesses_revendica_abonamentul` muta pe magazin cel mai bun rand care il
   asteapta. O plata sosita intre timp bate testarea.
6. `trial_start` pleaca din browser si de pe server, cu id-ul magazinului ca `event_id`, NUMAI daca magazinul a luat
   chiar randul testarii (`magazinulAreTestarea`). Ce a ales omul nu e ce a primit.

## Planul care asteapta deja magazinul (din planul aprobat)

Un cont caruia administratorul i-a pus un plan (ca maroxshop27, 08.12.2026) ori care a platit si a pierdut
intoarcerea de la Stripe (a inchis fila) are un plan platit care ii asteapta magazinul. Pana acum pagina de plan ii
arata doar planurile (o a doua plata), iar magazinul se crea cu o linie in Consola. Acum `ofertaPasuluiDePlan`
raspunde `plan`, iar pagina arata, in locul planurilor, ecranul „Planul tău te așteaptă” („Ai deja planul …, activ
până pe …”) cu „Creează magazinul”. Crearea merge fara sesiune Stripe si trece prin aceeasi poarta
(`abonamentulPentruMagazinNou`, ramura „din asteptare”); proba cere ca pagina si poarta sa raspunda la fel pe aceleasi
stari. `purchase` nu pleaca de aici: un plan pus de mana nu e o cumparare, iar unul platit l-a trimis webhookul.

Regula „este o testare” sta pe FORMA randului (`free` + data de sfarsit), nu pe `sursa`: asa arata si testarile de
dinainte de 12.10.2026, si una pusa de mana de un administrator.

## Ce vede omul

- Panoul: banda de sus („N zile rămase din testarea gratuită”, apoi „Perioada de testare gratuită a expirat”),
  cardul din meniul lateral si din meniul de pe telefon („Testare gratuită”, „Mai ai N zile…”), eticheta din antet.
- Setari: „Testare gratuită, până pe …” in rezumat; in Facturare, cardul „Testare gratuită” cu data de sfarsit.
- Produse si import: limita de 500, cu textele testarii (capul listei: „Testarea gratuită include 500 de produse.”).
- La termen magazinul se opreste; panoul trimite la `/reactivare` („Perioada de testare gratuită a expirat”), iar
  expedierile refuza cu mesajul testarii incheiate. Plata din Setari sau din reactivare scrie peste randul testarii
  al magazinului (`tintaAbonamentului`, dupa magazinul din metadate), cu `sursa = 'stripe'`.
- E-mailurile testarii (B5, B8, B9, B10) recunosc forma `free` + data; A3 spune „Testarea e gratuita 15 zile, fara
  card.”

## Unde sta in cod

| Ce | Unde |
| --- | --- |
| Regulile pure | `src/lib/abonament/forma.ts` (`eTestare`, `eTestareActiva`, `eTestareExpirata`), `src/lib/plans.ts` (`ZILE_TESTARE`, `ETICHETA_TESTARE`, `etichetaPlanului`), `src/lib/plan-limits.ts` (`LIMITA_IN_TESTARE`, `limitaDeProduse`) |
| Baza | `src/lib/abonament/testare.ts` (`pornesteTestarea`, `ofertaPasuluiDePlan`, `areDreptLaTestare`, `magazinulAreTestarea`) |
| Crearea magazinului | `src/lib/actions/business.actions.ts` (`createBusiness`) |
| Pagina de plan | `src/app/(onboarding)/onboarding/plan/page.tsx` |
| Migratia | `migrations/2027-03-06-testarea-gratuita.sql` (in productie din 08.12.2026) |

## Probe

- `src/lib/abonament/testare-gratuita.test.ts`: regulile, modulul pe baza de proba (copia functiei, in
  `src/lib/abonament/baza-de-proba.ts`), textele (15 zile, 500 de produse, nicio limita citita din planul singur).
  Inlocuieste proba din 12.10.2026 care cerea pe dos (`src/lib/website/fara-testare-gratuita.test.ts`, stearsa).
- `src/lib/edinio-marketing/acoperire-server.test.ts`: ordinea plata, testare, creare; cele cinci refuzuri;
  `trial_start` dupa randul magazinului; pagina de plan.
- Repetitia migratiei pe o baza goala (PGlite, 69 din 69) si mutatiile ei SQL (26 din 28 prinse; M08, doua porniri
  deodata, se probeaza pe DEMO; M28 e echivalent).
- Proba mutatiilor in cod: 47 din 47 prinse (regulile, modulul, crearea, pagina de plan, planul care asteapta) si 4 din
  4 pe probele adaugate la recitirea planului (plata in timpul testarii, oprirea la termen, limita de produse).

### Pe DEMO (08.12.2026)

- Migratia 2027-03-06 aplicata cu paza md5 si citita inapoi: constrangerea noua, functia `SECURITY DEFINER` cu
  amprenta fisierului, `EXECUTE` numai pentru `service_role`, semnul pus pe 12 din 15 conturi, conturile de proba fara.
- M08, doua porniri deodata. Prin conector chemarile ies una dupa alta (conectorul le asaza la rand): a doua a primit
  testarea primei, aceeasi data, un rand. Deodata cu adevarat, prin aplicatie: o tranzactie tinuta deschisa 10 s in
  conector a pornit testarea contului si a tinut lacatul, iar „Începe gratuit” s-a apasat in mijloc. Jurnalul bazei:
  a doua cerere a asteptat 3,75 s lacatul randului din `users_profile`, apoi a primit testarea primei (aceeasi data,
  acelasi rand), iar magazinul a luat acel rand. Un singur rand de abonament pe cont.
- In browser, cu „Conectare ca utilizator” pe un cont de proba fara magazin: pasii de deschidere; cutia testarii la
  375 px (fara depasire); magazinul creat cu testarea; banda „15 zile rămase din testarea gratuită”, cardul din meniu,
  „Plan activ: Testare gratuită” in Setari; un al 11-lea produs (planul gratuit se oprea la 10); `trial_start` cerut
  de server (nepus la coada: browserul n-a acordat marketing, cum trebuie); vitrina publicata. Cu data mutata in
  trecut: panoul trimite la reactivare, iar vitrina arata vizitatorilor „Magazinul este momentan indisponibil”
  (proprietarul o vede in continuare, dinadins).
- Gasite si reparate la proba, fiecare cu proba ei (prinde codul vechi): capul listei de produse scria „Fără
  abonament, magazinul poate avea 500 de produse”; subtitlul reactivarii repeta randul „Datele tale … sunt pastrate
  integral” de dedesubt. Portile dupa reparatii: tsc, `npm test` (16.669, 0 cazute), lint, `build:ci`, `tipuri-db`.
- Observat, fara legatura cu testarea: contul de proba era membru activ in alt magazin cu pasii de deschidere
  neincheiati (stare facuta de mana pe DEMO; acceptarea invitatiei ii incheie). Dupa creare, panoul a deschis
  magazinul ales mai demult in browser, nu pe cel nou.

## Ce NU s-a readus

- Setarea „Zile trial implicit” si alegerea testarii din panoul de administrare: nu le mai citea nimic.
- Fraza „pana la 10 produse in planul gratuit” din e-mailul pentru magazinele fara produse: pleca si celor care
  platesc, iar limita testarii e acum 500.
- Randul Cartum din comparatii: numai dupa ce se reverifica testarea lor.

## Lansarea (facuta pe 08.12.2026, impreuna cu procesatorii)

1. Migratiile, in ordine, INAINTE de deploy: 2027-03-01 ... 2027-03-05, apoi 2027-03-06 (aceasta). FACUT pe
   08.12.2026, fiecare in blocul ei de paza (md5); semnul s-a pus pe 167 de conturi din 213, intr-o singura clipa.
2. Cele 2 articole de blog: indemnul „Începe gratuit” (`4d101c21…`) si „Testează gratuit 15 zile” (`233fa17c…`).
3. Inainte: proba pe DEMO (migratia, M08 cu doua chemari deodata, pagina de plan la 375 px cu un cont de proba).
   FACUTA pe 08.12.2026, vezi „Pe DEMO”.
4. maroxshop27 (cerut de el pe 08.12.2026: „planul asta de testare gratuita incepand de azi”): DUPA migratia 03-06 in
   productie (inainte, `sursa = 'testare'` nu e voie). Se citeste intai starea; randul lui Basic pus de mana care
   asteapta magazinul devine testarea: `plan = 'free'`, `plan_interval = null`, `sursa = 'testare'`, aceeasi data de
   sfarsit (23.12.2026, adica 15 zile de pe 08.12); oglinda din cont la fel; semnul il pune deja migratia. Pe pasul de
   plan vede apoi cutia testarii, iar „Începe gratuit” ii da magazinul cu acelasi termen. Propozitie in chat si
   confirmarea Supabase inainte de scriere.
5. DEMO de curatat cu el: magazinul de proba `proba-testare-0812` (publicat, testarea mutata in trecut, 11 produse),
   randul de testare in asteptare al contului `41427a12` (de la M08 prin conector), semnele celor doua conturi.
