# Reincercarea platii dupa un esec (05.12.2026)

## Ce s-a schimbat

Pagina de plata esuata (`/[slug]/confirm?status=esuat`) avea doar „Inapoi la magazin”: cumparatorul refuzat isi
refacea toata comanda, iar cea veche ramanea neplatita in panou. Acum are si **„Incearca din nou”**
(`src/components/storefront/ReincearcaPlata.tsx`), care cheama ACEEASI ruta de pornire ca formularul
(`RUTA_PORNIRE_PLATA`), pentru ACEEASI comanda.

Butonul apare numai daca, citit din baza (nu din adresa): comanda exista, e `unpaid`, nu e anulata ori rambursata,
iar metoda ei e una dintre `stripe`, `ipay`, `klarna`, `revolut`, `payu`, `viva`, `librapay`, `ingwebpay`, `egenius`,
`gpwebpay`. O comanda platita intre timp (webhook sosit dupa intoarcere) nu mai arata deloc pagina de esec, ci
confirmarea.

- **Netopia** nu e in lista: nu trimite niciodata pe `?status=esuat`.
- **tbi** nu e in lista, dinadins: e o cerere de CREDIT, iar un buton de un clic dupa un refuz al bancii ar fi
  insemnat cereri repetate pe numele omului.

## ⚠⚠ De ce a fost nevoie de garzi in rutele de pornire

La iPay, Revolut si Klarna fiecare pornire SUPRASCRIA referinta pe care intoarcerea si cronul o urmaresc
(`ipay_order_id`, `revolut_order_id`, `klarna_session_id`). O incercare noua langa una inca platibila (pagina veche
deschisa in alt tab, 3DS in curs, o comanda deja plasata la Klarna) putea aduce bani pe care nu-i mai cauta nimeni,
ori o a doua plata. Drumul exista si inainte (formularul retrimis), dar butonul l-ar fi facut obisnuit.

Regula, la fiecare procesator: **o incercare noua se porneste numai dupa ce cea veche nu mai poate aduce bani**; un
„nu stim” (citire cazuta, stare necunoscuta) inseamna „nu acum” (503, de reluat), niciodata „porneste”.

| Procesator | Ce face pornirea cand comanda a mai avut o incercare |
| --- | --- |
| Stripe | refoloseste sesiunea deschisa pe aceeasi suma (era deja asa); **nou:** sesiunea `complete` opreste cu 409 (pana azi se cadea pe `sessions.create`) |
| PayU | refoloseste plata deschisa; o plata incasata trimite la confirmare (era deja asa, de la integrare), afara de cea din care s-au intors TOTI banii: aceea nu mai opreste o plata noua |
| Viva | refoloseste pagina deschisa pe aceeasi suma, reverificata la Viva; o pagina inlocuita (alta suma, prea aproape de expirare) se inchide la Viva; o plata incasata trimite la confirmare, afara de cea intoarsa toata (`VIVA.md`) |
| LibraPay | nu are un API de intrebat, deci nu exista „citeste starea paginii vechi”: o plata abia pornita (ultimul minut, aceeasi suma, nicio veste) se refoloseste; o plata APROBATA si neintoarsa trimite la confirmare (banii sunt deja blocati pe card), afara de cea intoarsa toata; altfel fiecare incercare isi face un `ORDER` nou. O pagina LibraPay lasata deschisa in alta fila poate aduce o a doua aprobare: ea nu se atinge de comanda si ajunge la comerciant ca plata in plus (`LIBRAPAY.md`) |
| ING WebPay | banca nu trimite notificari, deci inaintea unei plati noi se INTREABA la banca fiecare plata inca deschisa a comenzii (cel mult patru): platita ori pre-autorizata trimite la confirmare (afara de cea intoarsa toata); in verificare 3-D Secure opreste cu 409 (o jumatate de ora); fara raspuns, pagina inca vie pe aceeasi suma se refoloseste, altfel pornirea e oprita cu 503 (cel mult o zi de la pornirea platii vechi); respinsa, expirata ori necunoscuta la banca nu opreste nimic. ⚠ Un refuz al datelor de acces opreste TOT (nici alta intrebare, nici inregistrarea): dupa trei parole gresite la rand banca blocheaza utilizatorul (`INGWEBPAY.md`) |
| UniCredit eGenius | notificarile bancii sunt optionale si numai un semnal, deci inaintea unei plati noi se INTREABA la banca fiecare plata inca deschisa a comenzii (cel mult patru): platita ori pre-autorizata trimite la confirmare (afara de cea intoarsa toata); ceva in curs la banca (3-D Secure) opreste cu 409 (o ora de la pornire); fara raspuns, sesiunea inca vie pe aceeasi suma si cu acelasi fel de plata se refoloseste (prin pagina-punte), altfel pornirea e oprita cu 503 (cel mult o zi). ⚠ Cat timp pagina bancii i-a spus clientului „reusit” si banii nu se vad (cel mult o zi), nicio plata noua (409). Un refuz al datelor de acces opreste TOT (`EGENIUS.md`) |
| BCR GP webpay | inaintea unei plati noi se INTREABA serviciul web despre fiecare plata inca deschisa a comenzii (cel mult patru) si despre cele inchise fara bani pe care GP webpay le-a semnat „reusit” in ultima zi: platita ori pre-autorizata trimite la confirmare (afara de cea intoarsa toata); o autorizare in curs (3-D Secure) opreste cu 409 (o ora de la pornire); fara raspuns, pornirea e oprita cu 503 (cel mult o zi). Fara serviciu web nu se poate intreba nimic: o plata inca deschisa (clientul n-a adus raspunsul) opreste cu 503 pana o inchide cronul, dupa moartea paginii. O plata doar trimisa (pagina neinceputa), respinsa ori neterminata nu opreste. ⚠ Cat timp GP webpay a semnat „reusit” si banii nu se vad (cel mult o zi), nicio plata noua (409). Un refuz al cheilor opreste TOT (`GPWEBPAY.md`) |
| iPay | **nou** (`incercareNouaIpay`, `src/lib/ipay.ts`): intreaba banca de ultima incercare; porneste doar dupa 6 (refuzata), 3 (anulata) ori 0 cu pagina expirata (peste 30 de minute de la inregistrare, dupa campul `date`); 2 = „deja facuta”, 1 si 5 = „in curs”, 4 si 7 = „rambursata” |
| Revolut | **nou** (`incercareNouaRevolut`, `src/lib/revolut.ts`): `pending` pe aceeasi suma = REFOLOSESTE pagina veche; `cancelled`/`failed` ori 404 dovedit = una noua; `processing`/`authorised`/`completed` = refuz |
| Klarna | **nou:** `klarna_order_id` scris (comanda exista la Klarna: antifrauda in curs, captura cazuta ori incasare nemarcata) opreste cu 409. O sesiune doar autorizata nu misca bani: intoarcerea si callbackul refuza sesiunea straina |

## Probe

- `src/lib/plati/incercare-noua-de-plata.test.ts`: fiecare stare documentata si fiecare „nu stim”, la iPay si Revolut;
  plus legatura: garda e chemata in ruta, INAINTEA crearii platii (iPay, Revolut, Klarna, Stripe), iar lista de
  procesatori a paginii e exact cea de mai sus.
- In browser, pe demo (Casa Lumen): pagina pentru o comanda neplatita arata butonul; pentru una platita, confirmarea;
  pentru una anulata, esecul fara buton; refuzul rutei apare sub buton, iar butonul se reactiveaza. La 375 px incape.
  La comanda #1367 (plata PayU incasata pe alta suma) butonul a dus la confirmare, nu la a doua plata.

## Ce NU s-a probat pe trafic adevarat

iPay, Revolut si Klarna n-au niciun magazin pornit si nici credentiale de test la noi (vezi `IPAY.md`, `REVOLUT.md`,
`KLARNA.md`): gardele lor sunt probate cu raspunsurile din documentatie, nu cu o plata dusa la capat.
