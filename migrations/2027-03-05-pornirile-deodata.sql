-- ═══════════════════════════════════════════════════════════════════════════
-- PayU si Viva: o singura plata IN PREGATIRE pe comanda (porniri sosite deodata), 08.12.2026
--
-- Doua cereri de pornire sosite in aceeasi clipa pe aceeasi comanda (dublul clic pe „Incearca din nou”, doua file)
-- citeau amandoua „nicio plata deschisa” si deschideau fiecare cate o comanda de plata la procesator: doua pagini de
-- plata vii, deci un client care putea plati de doua ori. Gasit la ING WebPay (06.12.2026), unde s-a reparat de la
-- inceput; PayU si Viva aveau aceeasi forma. Reteta e cea de la ING: un index unic partial (o singura plata „creata”
-- pe comanda; a doua scriere cade cu 23505 si pornirea ei raspunde „se pregateste”), plus, in cod, recitirea platilor
-- dupa scriere si inchiderea randurilor ramase de la porniri moarte (`pornestePlataPayu`, `pornestePlataViva`).
-- Fisele: `docs/plati/PAYU.md`, `docs/plati/VIVA.md`.
--
-- Aplicata in productie pe 08.12.2026, la cererea proprietarului (lansarea unica: LibraPay, ING WebPay, UniCredit
-- eGenius, BCR GP webpay, pornirile deodata si testarea gratuita, in ordinea asta), INAINTEA codului care o
-- foloseste; schema de referinta s-a regenerat in acelasi comit.
--
-- ⚠ S-A APLICAT INAINTE DE DEPLOY, ca celelalte. Nicio coloana noua, deci nicio citire nu se rupe in oricare ordine; in
-- minutele dintre migratie si deploy, codul vechi ar raspunde 503 („Nu am putut pregati plata”) la a doua pornire
-- sosita deodata, in loc sa deschida a doua plata, si n-ar inchide singur un rand „creata” ramas de la o pornire
-- moarta (cronul il inchide dupa doua ore).
--
-- ⚠ INAINTE DE APLICARE, in productie: nicio comanda cu doua plati „creata” (indexul n-ar putea fi facut, iar
-- migratia ar cadea intreaga). Cronurile inchid randurile „creata” uitate dupa doua ore, deci o dublura poate fi doar
-- de azi. Interogarea de verificare sta in capul fiecarei sectiuni. Verificat pe 08.12.2026, chiar inainte: nicio
-- dublura (in productie nu era inca nicio plata PayU sau Viva).
--
-- Aditiva: doua indexuri noi, nicio coloana, nicio constrangere schimbata. Tabelele sunt mici (o plata pe incercare),
-- deci `create unique index` (fara `concurrently`, care nu merge intr-o tranzactie) tine blocajul o clipa.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- 1. PayU (`pornestePlataPayu`, src/lib/payu/server.ts)
-- ---------------------------------------------------------------------------
-- Verificare: select order_id, count(*) from public.payu_plati where stare = 'creata' group by 1 having count(*) > 1;

create unique index if not exists payu_plati_in_pregatire_idx
  on public.payu_plati (order_id) where stare = 'creata';

-- ---------------------------------------------------------------------------
-- 2. Viva (`pornestePlataViva`, src/lib/viva/server.ts)
-- ---------------------------------------------------------------------------
-- Verificare: select order_id, count(*) from public.viva_plati where stare = 'creata' group by 1 having count(*) > 1;

create unique index if not exists viva_plati_in_pregatire_idx
  on public.viva_plati (order_id) where stare = 'creata';

commit;
