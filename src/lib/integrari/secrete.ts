/**
 * Campurile secrete ale integrarilor: mascare la citire, pastrare la salvare.
 *
 * PROBLEMA. Paginile de integrari din dashboard citeau configuratia intreaga si o
 * pasau unei Client Component, ca sa poata popula formularul. Adica parola de
 * curier, tokenul de facturare si cheia de plati coborau in browser, in clar, si
 * se citeau din Inspect Element sau din payload-ul RSC. Nu e o scurgere intre
 * chiriasi — sunt secretele PROPRIULUI comerciant — dar orice XSS pe dashboard,
 * orice extensie de browser si orice partajare de ecran le duce mai departe.
 *
 * TIPARUL, deja folosit in proiect pentru parola SMTP (vezi
 * `saveEmailConfig` din email-settings.actions.ts si comentariul din
 * settings/page.tsx: „send the config WITHOUT the password (write-only field)"):
 *   - la CITIRE, campul secret pleaca gol, insotit de un boolean „e completat";
 *   - la SALVARE, un camp gol inseamna „nu-l schimba", nu „sterge-l".
 *
 * ATENTIE, cea mai periculoasa greseala aici: mascarea si pastrarea trebuie sa
 * ajunga IMPREUNA. Mascat fara pastrare, prima salvare a comerciantului ii STERGE
 * credentiala — integrarea se opreste si nimeni nu intelege de ce.
 */

/*
 * CE NU INTRA AICI, desi arata a secret: `notice_config.webhook_secret`.
 * Nu e o credentiala catre un serviciu extern, ci partea secreta din URL-ul de
 * webhook pe care comerciantul TREBUIE sa-l citeasca si sa-l lipeasca in contul
 * lui de notice.ro. Mascat, formularul nu mai are ce afisa si integrarea devine
 * imposibil de configurat — iar expunerea ar fi oricum aceeasi, fiindca scopul
 * campului este chiar sa fie aratat proprietarului.
 *
 * CONSECINTA, din 2026-08-05: fiind singurul camp CRIPTAT care trebuie si CITIT
 * de om, e si singurul care nu suporta o citire cu clientul comerciantului —
 * acolo ar sosi `enc.v1.…` si pagina ar afisa un URL de webhook pe care
 * `/api/notice/webhook` (care cauta pe valoarea decriptata, cu service role) nu-l
 * mai potriveste cu niciun magazin. De aceea `notice_config` se citeste cu
 * `createAdminClient()` si abia apoi trece prin `mascheazaConfig`, atat in
 * features/notice/page.tsx cat si in `getNoticeConfig`.
 */

/** Numele reale ale campurilor, luate din datele de productie si din tipuri. */
export const CAMPURI_SECRETE: Record<string, readonly string[]> = {
  cargus_config: ["password", "subscription_key"],
  colete_config: ["client_secret", "token"],
  /* Curiera: o singura cheie de API, trimisa in ANTET la fiecare cerere. Restul configurarii
     NU e secret: adresa de ridicare, serviciile si marimea etichetei trebuie sa se vada in
     formular, ca omul sa stie de unde pleaca marfa si ce plateste pe fiecare colet.
     ⚠ Numele `api_key` e IDENTIC in `CurieraConfig` si in `privat.campuri_secrete`. */
  curiera_config: ["api_key"],
  /* DHL Express (MyDHL API): autentificare HTTP `Basic`, deci parola pleaca la fiecare
     cerere. `username` NU intra aici, desi e prima jumatate a acreditarii: singur nu
     deschide nimic, iar comerciantul trebuie sa-l poata reciti ca sa stie CE CONT a
     legat. Acelasi rationament ca la `posta_config.username` si `pallex_config.username`.
     Nici `account_number` nu e credentiala — se tipareste pe fiecare factura DHL.
     ⚠ Si e cu atat mai important sa se vada: DHL are DOUA perechi de credentiale cu
     totul diferite, iar propria lor documentatie nu le distinge limpede. „API Key" si
     „API Secret" din aplicatia de pe developer.dhl.com sunt pentru API-urile unificate
     (urmarire, location finder); MyDHL API cere `username`/`password` date de
     consultantul DHL Express. Un comerciant care lipeste cheia de portal primeste 401
     fara nicio explicatie — de aia formularul le numeste „Utilizator MyDHL API" si
     „Parola MyDHL API", nu „cheie". */
  dhl_config: ["password"],
  /* e-packet: o singura cheie (`epk_live_…` / `epk_test_…`), trimisa ca `Bearer` la fiecare
     cerere. Restul NU e secret: adresa de ridicare, contul de ramburs si curierii alesi trebuie
     sa se vada in formular. ⚠ Numele `api_key` e IDENTIC in `EpacketConfig` si in
     `privat.campuri_secrete`. ⚠ IBAN-ul de ramburs nu e secret: e tiparit pe facturi. */
  epacket_config: ["api_key"],
  dpd_config: ["password"],
  /* easySales: secretul clientului API, website token-ul, tokenurile emise, secretul de semnare al
     webhook-urilor si (numai dupa D3) Personal Access Token-ul. `client_id` NU e secret: singur nu
     deschide nimic, iar omul trebuie sa vada ce client a legat.
     ⚠ Numele sunt IDENTICE in `EasySalesConfig` (lib/easysales/tipuri.ts) si in
     `privat.campuri_secrete` (migratia fundatiei); `secretele-sunt-aceleasi.test.ts` le compara. */
  easysales_config: ["client_secret", "website_token", "access_token", "refresh_token", "webhook_secret", "pat"],
  /* eMAG Marketplace: autentificare HTTP `Basic`, deci parola pleaca la fiecare
     cerere. `username` NU intra aici, desi e prima jumatate a acreditarii: singur
     nu deschide nimic, iar comerciantul trebuie sa-l poata reciti ca sa stie CE
     CONT a legat. Acelasi rationament ca la `dhl_config`, `posta_config` si
     `pallex_config`.
     ⚠ Numele campului trebuie sa fie IDENTIC aici, in `EmagConfig`
     (lib/emag/types.ts) si in `privat.campuri_secrete`. Nimic nu verifica
     potrivirea, iar o nepotrivire taie tot stratul de secrete in tacere. */
  emag_config: ["password"],
  /* eColet: un token de acces luat din panel.ecolet.ro si trimis ca Bearer la
     fiecare cerere. E singura credentiala — nu exista user si parola. */
  ecolet_config: ["api_token"],
  fan_courier_config: ["password"],
  /* Facturis Online: patru valori pleaca in CORPUL fiecarei cereri (cheia API, utilizatorul,
     parola, codul fiscal), dar numai doua sunt secrete. `username` si `cif` NU intra aici: singure
     nu deschid nimic, iar comerciantul trebuie sa le poata reciti ca sa stie CE CONT a legat —
     acelasi rationament ca la `dhl_config.username`.
     ⚠ Numele sunt IDENTICE in `FacturisConfig` (lib/facturis/config.ts) si in
     `privat.campuri_secrete` (migratia 2027-02-05); `facturis-legat-peste-tot.test.ts` le compara. */
  facturis_config: ["api_key", "password"],
  /* Factureaza.ro: cheia API (Basic, in antet). easybill: parola utilizatorului de tip API (numele
     ramane vizibil, ca omul sa stie ce cont a legat). SAGA: cheia de acces, care se ROTESTE la
     raspunsuri (`saga_roteste_cheia`). ⚠ Numele sunt identice in config.ts-ul fiecareia si in
     `privat.campuri_secrete` (migratia 2027-02-06); probele de legare le compara. */
  factureaza_config: ["api_key"],
  easybill_config: ["password"],
  saga_config: ["api_key"],
  /* theMarketer: cheia REST (`k`, cu ea se aboneaza, se dezaboneaza si se anonimizeaza contacte) si
     cheia NOASTRA din adresele de feed, coduri si webhookuri. `tracking_key` NU: e publica, sta in
     pagina fiecarui vizitator. Nici `customer_id`: singur nu deschide nimic, iar omul trebuie sa vada ce
     cont a legat. ⚠ Numele sunt identice in `TheMarketerConfig` (lib/themarketer/config.ts) si in
     `privat.campuri_secrete` (migratia 2027-02-07); `themarketer-legat.test.ts` le compara. */
  themarketer_config: ["rest_key", "cheie_feed"],
  /* Chatul de suport (Tidio, tawk.to, Intercom, Zendesk): cele trei secrete cu care se SEMNEAZA identitatea
     clientului cu cont. Identificatorii de widget din `conturi` NU intra aici: sunt publici, stau in pagina
     fiecarui vizitator. Nici `conturi.zendesk.kid`: pleaca in antetul fiecarui JWT.
     ⚠ Numele sunt IDENTICE in `SECRETE_SUPORT` (lib/suport/config.ts) si in `privat.campuri_secrete`
     (migratia 2027-02-10); `suport-legat.test.ts` le compara. */
  suport_config: ["tawkto_cheie_api", "intercom_secret", "zendesk_secret"],
  /* FedEx: DOUA credentiale in portalul lor („API Key" si „Secret Key"), dar numai
     una e secreta. `client_id` NU intra aici, desi ei il numesc cheie: singur nu
     deschide nimic (OAuth-ul lor cere si secretul), iar comerciantul trebuie sa-l
     poata reciti ca sa stie CE PROIECT din portalul FedEx a legat. Acelasi
     rationament ca la `oblio_config.client_id`. Nici `account_number` nu e
     credentiala — se tipareste pe fiecare factura FedEx pe care o primeste. */
  fedex_config: ["client_secret"],
  fgo_config: ["private_key"],
  gls_config: ["password"],
  /* ING WebPay: `password`, parola utilizatorului API. Utilizatorul, versiunea datelor de acces si intrerupatorul
     (`acces_refuzat_la`) NU sunt secrete: panoul le arata. ⚠ Numele e IDENTIC in `IngwebpayConfig` si in
     `privat.campuri_secrete`. */
  ingwebpay_config: ["password"],
  /* UniCredit eGenius: `api_password` (parola API, cu care se intreaba banca si se intorc banii) si `secret_notificari`
     (cu el se verifica notificarile bancii). ID-ul de comerciant, felul platii, versiunea datelor de acces si
     intrerupatorul (`acces_refuzat_la`) NU sunt secrete: panoul le arata. ⚠ Numele sunt IDENTICE in `EgeniusConfig`
     si in `privat.campuri_secrete` (migratia `migrations/2027-03-03-egenius.sql`). */
  egenius_config: ["api_password", "secret_notificari"],
  /* BCR GP webpay: `cheie_privata` (cheia magazinului, PEM criptat: cu ea se semneaza formularul platii, intrebarile si
     rambursarile) si `parola_cheii` (o deschide). Numarul de comerciant, mediul, cheia publica GPE (aceeasi pentru toti
     comerciantii), versiunea datelor de semnare si intrerupatorul (`chei_refuzate_la`) NU sunt secrete: panoul le
     arata. ⚠ Numele sunt IDENTICE in `GpwebpayConfig` si in `privat.campuri_secrete` (migratia
     `migrations/2027-03-04-gpwebpay.sql`). */
  gpwebpay_config: ["cheie_privata", "parola_cheii"],
  /* Innoship: o singura cheie de API, trimisa ca `X-Api-Key` la fiecare cerere.
     ⚠ `webhook_secret` NU intra aici, desi se cripteaza in repaus: e partea
     secreta din URL-ul pe care comerciantul trebuie sa-l copieze in portalul
     Innoship. Acelasi caz ca `notice_config.webhook_secret` — vezi nota de mai
     sus. Nici `external_client_location` nu e secret: e id-ul depozitului lui. */
  innoship_config: ["api_key"],
  ipay_config: ["password"],
  klarna_config: ["password", "authorization_token"],
  /* LibraPay: `merchant_key` (cheia cu care se semneaza cererea si se verifica raspunsul, in hexazecimal). Terminalul,
     ID-ul de comerciant, numele, URL-ul si e-mailul NU sunt secrete: intra in semnatura, dar omul trebuie sa le poata
     reciti. ⚠ Numele e IDENTIC in `LibrapayConfig` si in `privat.campuri_secrete`. */
  librapay_config: ["merchant_key"],
  netopia_config: ["api_key", "pos_signature"],
  notice_config: ["api_token"],
  oblio_config: ["client_secret"],
  /* Packeta: DOUA credentiale, si sunt lucruri diferite. `api_password` (32 hex)
     e primul argument al fiecarei metode din API-ul XML; `api_key` (16
     caractere) circula in CALEA adresei fluxurilor de puncte. Amandoua se
     mascheaza: niciuna nu trebuie citita vreodata de om. */
  packeta_config: ["api_password", "api_key"],
  /* Pall-Ex ClientPlus: autentificare HTTP Basic, deci parola pleaca la fiecare
     cerere. `username` NU e secret — e mailul cu care intra comerciantul in
     ClientPlus si trebuie sa se vada in formular, ca sa stie ce cont a legat. */
  pallex_config: ["password"],
  /* PayU: `client_secret` cere tokenul OAuth pentru orice apel, iar `second_key` semneaza notificarile (cine
     il are poate falsifica o plata). `pos_id` si `client_id` NU sunt secrete: omul trebuie sa le poata reciti.
     ⚠ Numele sunt IDENTICE in `PayuConfig` (lib/payu/config.ts) si in `privat.campuri_secrete`. */
  payu_config: ["client_secret", "second_key"],
  /* Posta Romana: autentificare HTTP Basic, deci parola pleaca la fiecare cerere.
     `username` NU e secret — e contul cu care intra comerciantul la Posta si
     trebuie sa se vada in formular, ca sa stie ce cont a legat. Nici
     `cod_trimitere` nu e: e un identificator de contract pe care omul il copiaza
     din contract si trebuie sa-l poata reciti ca sa-l verifice. */
  posta_config: ["password"],
  revolut_config: ["secret_key", "signing_secret", "token"],
  sameday_config: ["password"],
  /* Shipo: o singura credentiala. ⚠ Ea NU pleaca la fiecare cerere — se schimba o
     data pe ora, in antetul `auth-key` de la `/auth`, pe un token Bearer. Asta n-o
     face mai putin secreta: cine o are poate emite si anula expedieri pe contul
     comerciantului. `sender_address_id` NU intra aici — e adresa lui de ridicare,
     nu o credentiala, si trebuie sa se vada in formular ca sa stie de unde pleaca
     marfa. Acelasi caz cu `smartship_config.iban`. */
  shipo_config: ["api_key"],
  smartbill_config: ["token"],
  /* tbi bank (Fusion Pay): cheia de reseller valideaza codul in fiecare cerere, iar cheia de criptare
     cripteaza cererile si descifreaza vestile bancii. `reseller_code` nu e secret: omul trebuie sa-l
     poata reciti. ⚠ Numele sunt IDENTICE in `TbiConfig` (lib/tbi/config.ts) si in `privat.campuri_secrete`. */
  tbi_config: ["reseller_key", "cheie_criptare"],
  /* SmartShip: o singura credentiala, trimisa ca `X-API-KEY` la fiecare cerere.
     ⚠ `iban` NU intra aici, desi arata a date bancare: e IBAN-ul PROPRIU al
     comerciantului, pe care SmartShip vireaza rambursul, si el trebuie sa-l poata
     RECITI ca sa verifice ca banii ajung unde trebuie. Mascat, ar deveni imposibil
     de verificat — acelasi caz cu `posta_config.cod_trimitere`. Nici expeditorul
     nu e secret: e adresa lui de ridicare, si trebuie sa se vada in formular. */
  smartship_config: ["api_key"],
  smso_config: ["api_key"],
  /* Meta Conversions API al comerciantului: tokenul generat de el in Events Manager. `test_event_code` NU e
     secret (il citeste din Events Manager si trebuie sa-l vada in formular), iar starea ultimei trimiteri e
     pentru panou. Vezi `lib/actions/meta-capi.actions.ts`. */
  meta_capi_config: ["access_token"],
  tiktok_capi_config: ["access_token"],
  /* UPS: DOUA credentiale in portalul lor („Client ID” si „Client Secret”), dar numai
     una e secreta. `client_id` NU intra aici, desi la ei el pleaca chiar ca NUME DE
     UTILIZATOR intr-un antet `Authorization: Basic`: singur nu deschide nimic, iar
     comerciantul trebuie sa-l poata reciti ca sa stie CE APLICATIE din portalul UPS a
     legat. Acelasi rationament ca la `fedex_config.client_id`. Nici `account_number`
     („Shipper Number", sase caractere) nu e credentiala — el se tipareste pe fiecare
     eticheta si pe fiecare factura UPS pe care o primeste. */
  ups_config: ["client_secret"],
  /* Viva: `api_key` (Basic: rambursari, sursa de plata, cheia notificarilor) si `client_secret` (tokenul OAuth2 al
     platilor). `merchant_id` si `client_id` NU sunt secrete: omul trebuie sa le poata reciti. Sursa de plata si cheia
     notificarilor le scrie serverul. ⚠ Numele sunt IDENTICE in `VivaConfig` si in `privat.campuri_secrete`. */
  viva_config: ["api_key", "client_secret"],
  woot_config: ["public_key", "secret_key"],
};

export type ConfigMascat = Record<string, unknown> & {
  /** Pentru fiecare camp secret: exista deja o valoare salvata? */
  _completate?: Record<string, boolean>;
};

/**
 * Pregateste o configuratie pentru trimiterea catre browser: campurile secrete
 * pleaca goale, iar `_completate` spune formularului ce sa afiseze
 * („••••••• salvat" in loc de camp gol, ca omul sa nu creada ca s-a pierdut).
 *
 * MERGE SI PESTE VALORI CRIPTATE, verificat pentru migratia din 2026-08-05.
 * De atunci, o citire facuta cu clientul comerciantului primeste `enc.v1.…` in
 * loc de textul in clar. Raspunsul la „e configurat?" se ia mai jos din
 * `v.length > 0`, iar `enc.v1.…` e un sir NEGOL — deci interfata arata in
 * continuare „salvat" acolo unde exista o credentiala si camp gol acolo unde
 * nu exista. Daca vreodata cineva schimba testul asta intr-unul pe continut
 * (prefix, lungime, forma), paginile de integrari incep sa minta.
 */
export function mascheazaConfig(cheie: string, config: unknown): ConfigMascat | null {
  if (!config || typeof config !== "object") return null;
  const secrete = CAMPURI_SECRETE[cheie];
  if (!secrete) return config as ConfigMascat;

  const sursa = config as Record<string, unknown>;
  const iesire: Record<string, unknown> = { ...sursa };
  const completate: Record<string, boolean> = {};

  for (const camp of secrete) {
    const v = sursa[camp];
    completate[camp] = typeof v === "string" ? v.length > 0 : v != null;
    if (camp in sursa) iesire[camp] = "";
  }

  return { ...iesire, _completate: completate };
}

/**
 * Reface configuratia inainte de scriere: orice camp secret venit GOL isi
 * pastreaza valoarea salvata. Scoate si `_completate`, care e doar pentru
 * interfata si n-are ce cauta in baza.
 *
 * `configVeche` se citeste de apelant, ca sa nu introducem aici inca un drum
 * spre baza.
 *
 * ATENTIE, din 2026-08-05: `configVeche` trebuie citita cu `createAdminClient()`,
 * dupa ce apelantul a dovedit proprietatea. Pe clientul comerciantului campurile
 * secrete sosesc `enc.v1.…`, iar functia asta le-ar „pastra" ca atare.
 *
 * IN BAZA nu se pierde nimic: `privat.cripteaza` sare peste orice sir care incepe
 * deja cu `enc.v1.`, deci rescrierea pune inapoi exact acelasi text cifrat (vezi
 * 2026-08-04-criptare-credentiale.sql: „recriptarea aceleiasi valori nu o strica").
 * Se strica tot ce FOLOSESTE rezultatul, si se strica in tacere:
 *   - configuratia intoarsa formularului (apelantii fac `setConfig(res.config)`),
 *     deci comerciantul vede `enc.v1.…` in loc de valoarea lui;
 *   - apelul catre furnizor facut imediat dupa salvare, cu textul cifrat pe post
 *     de parola — furnizorul raspunde „credentiale invalide";
 *   - orice valoare INREGISTRATA la furnizor din configul imbinat (URL-uri de
 *     webhook cu secretul in ele): raman inregistrate cu textul cifrat, iar
 *     cautarea inversa se face pe valoarea decriptata si nu mai potriveste nimic.
 */
export function pastreazaSecretele(
  cheie: string,
  configNoua: unknown,
  configVeche: unknown,
): Record<string, unknown> {
  const noua = { ...(configNoua as Record<string, unknown> ?? {}) };
  delete noua._completate;

  const secrete = CAMPURI_SECRETE[cheie];
  if (!secrete) return noua;

  const veche = (configVeche ?? {}) as Record<string, unknown>;
  for (const camp of secrete) {
    const primit = noua[camp];
    const eGol = primit === undefined || primit === null || (typeof primit === "string" && primit.trim() === "");
    if (eGol && veche[camp] !== undefined) noua[camp] = veche[camp];
  }
  return noua;
}

/**
 * Formularul stie ca un secret EXISTA, chiar daca nu-l primeste.
 *
 * `mascheazaConfig` trimite campul gol plus harta `_completate`. Fara helperul
 * asta, componentele vedeau doar campul gol si isi declansau propriile validari
 * („Tokenul API este obligatoriu"), deci un comerciant cu integrarea deja
 * configurata NU mai putea salva nicio modificare — nici macar un comutator.
 *
 * Regula peste tot: un camp secret e acceptabil gol DACA e deja salvat.
 *   if (!valoare.trim() && !secretulEsteSalvat(initialConfig, "token")) { eroare }
 */
export function secretulEsteSalvat(config: unknown, camp: string): boolean {
  if (!config || typeof config !== "object") return false;
  const harta = (config as ConfigMascat)._completate;
  return harta?.[camp] === true;
}

/** Text pentru campul de formular: arata ca exista o valoare, fara sa o dezvaluie. */
/* Scurt, ca sa incapa si in campurile puse pe doua coloane (paginile de integrari refacute, 15.11.2026). */
export const PLACEHOLDER_SECRET_SALVAT = "••••••••  (salvat)";
