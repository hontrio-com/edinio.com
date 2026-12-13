# Documentatia proiectului: unde sta fiecare lucru

Tot ce e scris despre Edinio, in afara codului, sta aici, pe domenii. Radacina depozitului tine doar ce
trebuie sa stea acolo (configurari, `README.md`, `AGENTS.md`, `CLAUDE.md`).

Ordonat pe 18.09.2026: documentele care stateau in radacina s-au mutat in folderele de mai jos, cu istoria
Git pastrata (`git mv`).

---

## Integrari (evidenta fiecarei treceri de audit: ce spune documentatia lor, ce s-a masurat, ce s-a reparat)

| Folder | Ce contine |
| --- | --- |
| `curieri/` | Cei 19 curieri, cate un fisier: CARGUS, COLETE-ONLINE, CURIERA, DHL, DPD, ECOLET, EPACKET (+ `EPACKET-openapi.json`, specificatia lor), FAN, FEDEX, GLS, INNOSHIP, PACKETA, PALLEX, POSTA, SAMEDAY, SHIPO, SMARTSHIP, UPS, WOOT |
| `facturare/` | SmartBill, Oblio, fGO |
| `plati/` | Netopia, Stripe, Revolut, Klarna, iPay, tbi bank (plata in rate), PayU (`PAYU.md`) si Viva.com (`VIVA.md`), lansate pe 05.12.2026 (migratiile lor, `2027-02-26-payu.sql` si `2027-02-28-viva.sql`, sunt in productie si in `migrations/`); LibraPay (`LIBRAPAY.md`; probata numai pe un simulator, fara cont LibraPay), ING WebPay (`INGWEBPAY.md`; scrisa dupa ghidul public al bancii, fara cont ING), UniCredit eGenius (`EGENIUS.md`; scrisa dupa ghidul si referinta publice ale bancii, fara cont eGenius) si BCR GP webpay (`GPWEBPAY.md`; scrisa dupa manualele GP webpay, fara cont BCR, probata pe un simulator al nostru), lansate pe 08.12.2026 la lansarea unica, impreuna cu reparatiile din 08.12.2026 la PayU si Viva (pornirile sosite deodata, `enc.v1.` la salvare, textul raspunsului): migratiile lor, `2027-03-01-librapay.sql` ... `2027-03-05-pornirile-deodata.sql`, sunt in productie si in `migrations/`; `REINCERCAREA-PLATII.md`: butonul „Incearca din nou” de pe pagina de esec si garzile din rutele de pornire (05.12.2026) |
| `marketing/` | Integrarile de marketing ale COMERCIANTILOR: Facebook (Meta Pixel, CAPI, catalog), TikTok, Google Ads, Google Analytics, Google Merchant, email marketing (Mailchimp, Brevo, Klaviyo), SMS (notice.ro, SMSO), Compari.ro (feedul de produse, `COMPARI.md`), theMarketer (`THEMARKETER.md`), OptinMonster (ferestre si formulare de abonare din contul comerciantului, `OPTINMONSTER.md`; nelansat la 14.12.2026, migratia e in asteptare) |
| `pepita/` | Integrarea Pepita (`PEPITA-INTEGRARE.md`) si documentatia lor oficiala pastrata local (PDF + text). `README.md` spune care versiune e cea buna |
| `marketplace/` | easySales: planul (`EASYSALES-PLAN.md`, fiecare afirmatie cu sursa ei), documentul integrarii (`EASYSALES.md`) si schema derivata a colectiei lor (`easysales-api-schema-2026-10-12.json`, fara exemple; o proba cere amprenta) |

## Marketingul platformei

| Fisier | Ce contine |
| --- | --- |
| `edinio-marketing/EDINIO_MARKETING_ANALYTICS_SETUP.md` | GA4 si reclamele ale lui Edinio insusi (nu ale magazinelor): evenimentele si conversiile de bifat in GA4. ⚠ Il citeste o proba (`src/lib/edinio-marketing/document-configurare.test.ts`): numarul de evenimente din el trebuie sa se potriveasca cu codul |

## Audituri mai vechi (rapoarte intregi)

| Fisier | Ce contine |
| --- | --- |
| `audituri/AUDIT-CURIERI-REGISTRU.md` | Registrul auditului de curieri. ⚠ A ramas in urma valului 3: citeste intai memoria `audit-curieri-2026-09-14` |
| `audituri/AUDIT-CURIERI-RASPUNS-2026-09-15.md` | Raspunsul la re-auditul curierilor (sectiunea 6 e pomenita din `curieri/WOOT.md`) |
| `audituri/AUDIT-DOMENII-2026-08-10.md` | Domeniile proprii pe Vercel: 27 de constatari |
| `audituri/PIXELS_TRACKING_AUDIT.md` | Pixelii si urmarirea, auditul din 07.2026 (Faza 0 + 1) |
| `audituri/PRODUCTION_AUDIT_REPORT.md` | Raportul de productie initial |

## Lucrari in curs

| Folder | Ce contine |
| --- | --- |
| `magazine-si-roluri/` | Un cont cu mai multe magazine + Echipa si roluri (cerut 29.11.2026): `PLAN.md` (masuratorile, modelul, deciziile, etapele E0-E9, testarea, lansarea; APROBAT 29.11.2026) si `REGISTRU.md` (starea pe etape, migratiile, hotararile luate pe drum, cum se reia). Ramura LOCALA `magazine-si-roluri`; o singura lansare, la final. |
| `testare-gratuita/` | Testarea gratuita de 15 zile, readusa pe 08.12.2026 (scoasa pe 12.10.2026): `TESTAREA-GRATUITA.md` (hotararile lui, cum merge, ce vede omul, probele, lansarea) si migratia `2027-03-06-testarea-gratuita.sql` (lansata pe 08.12.2026, in productie si in `migrations/`) |
| `editor-magazin/` | Editorul unic al magazinului (din 24.10.2026, ramura LOCALA `editor-magazin`): `PLAN.md` (deciziile, etapele, starea si cum se reia) si `REGISTRU.md` (tot ce productia nu are inca si ce se verifica dupa push) |
| `suport-clienti/` | Chatul din magazin (Tidio, tawk.to, Intercom, Zendesk): `PLAN.md` (planul aprobat pe 22.11.2026, cu ce a ieșit altfel la scriere) și `SUPORT-CLIENTI.md` (ce s-a construit, ce spune documentația lor, ce s-a măsurat, ce a rămas). Livrat pe 24.11.2026, cu migrația `2027-02-10-suport-clienti.sql` aplicată în producție înaintea codului |

## Centrul de ajutor

| Fisier | Ce contine |
| --- | --- |
| `ajutor/CAPTURI-AJUTOR.md` | Cum se fac si se leaga capturile de ecran ale ghidurilor |
| `ajutor/CAPTURI-AJUTOR.csv`, `ajutor/CAPTURI-AJUTOR-LISTA.md` | Lista de lucru a capturilor inca lipsa. Le rescrie `npm run capturi -- --lista` (`scripts/leaga-capturi.mjs`) |

## Securitate

| Fisier | Ce contine |
| --- | --- |
| `securitate/security-hardening-2026-06-22.sql` | Scriptul de intarire din iunie 2026, aplicat atunci de mana. ⚠ Un comentariu din el („store_settings KEPT anon SELECT”) e INVECHIT. Istoric, nu migratie |

## Schema

| Fisier | Ce contine |
| --- | --- |
| `../migrations/2027-02-27-generatorul-schemei-vederi-si-colatii.sql` | A asteptat aici, in `schema/`, pana la lansarea din 05.12.2026; acum e in productie si in `migrations/`. Generatorul baseline-ului scoate si colatiile (`public.ro_numeric`, fara de care `catalog_pagina` cadea pe o baza refacuta) si valorile implicite ale vederii `store_settings`; baseline-ul s-a regenerat, iar pasii din `ci.yml` s-au renumerotat (antetul fisierului spune exact cum) |

---

## In alta parte

* `../migrations/`: schema bazei. **`migrations/CITESTE-INTAI.md`** explica cum se aplica si cum se reface
  baza; `000-schema-baseline.sql` e schema intreaga, regenerata din productie.
* `../scripts/`: uneltele (poarta de lint, baseline-ul schemei, tipurile bazei, capturile).
* **In afara depozitului**, in `C:\Users\iorda\Desktop\EDINIOV2\arhiva\`: rapoartele de audit cu detalii de
  securitate si datele brute ale unor magazine, care NU au ce cauta in Git. Indexul lor:
  `arhiva/CITESTE-INTAI.md`.
