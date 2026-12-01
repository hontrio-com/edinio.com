"use server";
import { enqueueAboutYouShip } from "@/lib/aboutyou/queue";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { secretDinConfig } from "@/lib/integrari/secret-server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { cheieOperatie, cuRegistru, marcheazaAnulata } from "@/lib/operatii/registru";
import { verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import {
  createSamedayAwb,
  deleteSamedayAwb,
  loadSamedayAccount,
  type SamedayConfig,
  type SamedayAwbInput,
  type SamedayPickupPoint,
  type SamedayService,
  getSamedayServices,
} from "@/lib/sameday/client";
import { poartaAwbPropriu } from "@/lib/orders/poarta-awb";
import { stradaDestinatarului, type AdresaLivrare } from "@/lib/orders/adresa";
import { eComandaDePunct } from "@/lib/orders/punctul-altui-curier";
import { adresaDupaEmitereSameday, type LockerAles } from "@/lib/sameday/punctul-de-pe-awb";
import { destinatarulLaPunct } from "@/lib/shipping/punctul-de-pe-comanda";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";
import { citire } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("Sameday");

/** Reexportata ca fereastra sa n-o caute in doua locuri. Tipurile nu devin usi chemabile. */
export type { LockerAles };

// ─── Config actions ───────────────────────────────────────────────────────────

export async function saveSamedayConfig(
  businessId: string,
  config: SamedayConfig,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza");
  if (!biz) return { error: "Business negasit" };

  // Campurile secrete venite GOALE isi pastreaza valoarea salvata: formularul le
  // primeste mascate (vezi lib/integrari/secrete.ts), deci o salvare obisnuita
  // nu trebuie sa le stearga. Fara asta, mascarea ar distruge integrarea.
  // Citirea se face cu SERVICE ROLE. De aici valoarea nu pleaca spre curier — se
  // scrie doar la loc, si `privat.cripteaza` e idempotenta, deci randul din baza ar
  // ramane corect si citit cifrat. Se citeste totusi decriptat fiindca asta e
  // contractul lui `pastreazaSecretele` (secrete.ts): altfel `configFinal` tine
  // `enc.v1.…`, si primul care adauga dupa salvare un apel catre curier sau un
  // `return { config }` rupe integrarea in tacere. Proprietatea e dovedita mai sus.
  const { data: vechi } = await createAdminClient()
    .from("store_settings").select("sameday_config").eq("business_id", businessId).maybeSingle();
  const configFinal = pastreazaSecretele("sameday_config", config, vechi?.sameday_config);

  const { error } = await supabase.from("store_settings").update({
    sameday_config: configFinal as unknown as import("@/types/database.types").Json,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

export async function disconnectSameday(
  businessId: string,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza");
  if (!biz) return { error: "Business negasit" };

  const { error } = await supabase.from("store_settings").update({
    sameday_config: null,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

export async function loadSamedayAccountAction(
  businessId: string,
  username: string,
  password: string,
  sandbox: boolean,
): Promise<{
  pickupPoints: SamedayPickupPoint[];
  services: SamedayService[];
} | { error: string }> {
  /*
   * ⚠ POARTA PROPRIE, nu doar cea imprumutata de la `secretDinConfig`.
   *
   * Actiunea nu avea `getUser` al ei: toata autorizarea venea din `secretDinConfig`,
   * care intoarce SIRUL GOL la orice esec, iar apelantul traducea golul intr-un singur
   * mesaj, despre parola. Cu sesiunea expirata peste noapte, omul primea „Completeaza
   * parola Sameday" oricat de corect ar fi completat-o, si nimic nu-i spunea sa se
   * autentifice din nou. Fara lista de puncte nu putea nici salva, deci ramanea in bucla.
   *
   * ⚠ USERNAME-UL RAMANE CEL DIN FORMULAR, dinadins, si asta a fost masurat, nu presupus:
   * `SamedayConfigClient.tsx:59` cheama conectarea INAINTE de salvare, iar campul de
   * username e chiar locul in care comerciantul isi muta magazinul pe alt cont Sameday.
   * Luat din configul salvat, cu parola veche inca in baza, butonul ar fi reconectat
   * TACUT contul vechi si i-ar fi aratat punctele lui de ridicare.
   *
   * Scurgerea intre magazine se inchide in `sameday/client.ts`, unde cheia de cache
   * contine acum si parola hasuita: un username strain cu parola gresita nu mai
   * nimereste intrarea nimanui, ajunge la Sameday, si Sameday il refuza.
   */
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sesiunea a expirat. Autentifica-te din nou." };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, citire("integrari.administreaza"));
  if (!biz) return { error: "Business negasit" };

  try {
    const parola = await secretDinConfig(businessId, "sameday_config", "password", password);
    if (!parola) return { error: "Completeaza parola Sameday." };
    return await loadSamedayAccount(username.trim(), parola, sandbox);
  } catch (e) {
    console.error("[sameday] loadSamedayAccountAction error:", e);
    return { error: (e as Error).message ?? "Eroare necunoscuta" };
  }
}

// ─── AWB actions ──────────────────────────────────────────────────────────────

async function getConfigAndOrder(cerinta: Cerinta, businessId: string, orderId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" as const };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
  if (!biz) return { error: "Acces interzis" as const };

  // Configul se citeste cu service role: vederea public.store_settings nu mai
  // decripteaza pentru `authenticated`, deci pe clientul utilizatorului parola ar
  // veni `enc.v1.…` si Sameday ar respinge orice AWB. Service role OCOLESTE
  // RLS — de aceea proprietatea magazinului se verifica mai sus.
  const admin = createAdminClient();
  const [{ data: settings }, { data: order }] = await Promise.all([
    admin.from("store_settings")
      .select("sameday_config")
      .eq("business_id", businessId).single(),
    supabase.from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single(),
  ]);

  if (!order) return { error: "Comanda negasita" as const };

  const config = settings?.sameday_config as SamedayConfig | null;
  if (!config?.enabled || !config.username || !config.password) {
    return { error: "Sameday nu este configurat complet" as const };
  }

  return { supabase, config, order };
}

export async function createSamedayAwbAction(
  businessId: string,
  orderId: string,
  input: SamedayAwbInput & {
    lockerAles?: LockerAles | null;
    /**
     * Starea comutatorului „livrare in easybox", asa cum a lasat-o comerciantul.
     *
     * ⚠ Exista fiindca `lockerAles: null` NU deosebea „a stins comutatorul" de „nu l-a atins".
     * Lipsa campului inseamna purtarea de dinainte, ca sa nu se schimbe nimic pentru un browser
     * cu pagina deschisa dinainte de desfasurare.
     */
    laEasybox?: boolean;
  },
): Promise<
  | { awbNumber: string; awbCost: number | null; lockerReturnChargeCode: string | null }
  | { error: string }
> {
  const ctx = await getConfigAndOrder("comenzi.awb", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };

  /* ⚠ POARTA E PRIMA, INAINTE de orice apel la curier: un refuz de dupa emitere ar fi un
     colet deja platit si o eticheta deja tiparita. Vezi `src/lib/orders/poarta-awb.ts`. */
  const refuzAwb = await poartaAwbPropriu(businessId, orderId, "sameday");
  if (refuzAwb) return { error: refuzAwb };

  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & { sameday_awb_number?: string | null };
  if (orderData.sameday_awb_number) return { error: "AWB Sameday a fost deja creat" };

  /*
   * ═══ EASYBOX: ALEGEREA CUMPARATORULUI, SAU A COMERCIANTULUI ═══
   *
   * Pana acum lockerul se citea DOAR din comanda, adica din ce alesese cumparatorul la
   * checkout. Daca omul alesese livrare la adresa, comerciantul nu mai avea nicio cale sa
   * mute coletul intr-un easybox — desi Sameday ingaduie.
   *
   * ⚠ ALEGEREA COMERCIANTULUI BATE COMANDA, si asa trebuie: el o face mai tarziu, stiind
   * ceva ce cumparatorul nu stia (coletul nu incape la adresa, clientul a sunat si a cerut
   * altfel). Dar nu se face de la sine: `lockerAles` vine numai daca a apasat anume.
   *
   * ⚠ Un id de locker DPD sau Cargus nu are voie sa ajunga intr-un AWB Sameday, de-aia
   * lockerul din comanda se ia in seama doar cand `courier === "sameday"`.
   */
  const shipping = (order.shipping_address ?? {}) as {
    courier?: string;
    delivery_type?: string;
    /* Ale CUMPARATORULUI, pentru cand punctul n-are localitate. Vezi `destinatarulLaPunct`. */
    city?: string;
    county?: string;
    locker_id?: string;
    locker_name?: string;
    locker_address?: string;
    locker_city?: string;
    locker_county?: string;
    /** ⚠ Din ce nomenclator vine `locker_id`: dulap (lipsa) sau punct PUDO (`pudo`). */
    sameday_point_net?: string;
  };

  const destinatarPunct = destinatarulLaPunct(
    { oras: shipping.locker_city, judet: shipping.locker_county },
    { oras: shipping.city, judet: shipping.county },
  );

  const lockerDinComanda =
    shipping.courier === "sameday" && shipping.delivery_type === "locker" && shipping.locker_id
      ? {
          id: Number(shipping.locker_id),
          name: shipping.locker_name,
          address: shipping.locker_address,
          /*
           * ⚠⚠ Cand punctul n-are localitate, se pastreaza a CUMPARATORULUI.
           *
           * Campurile astea INLOCUIESC destinatarul de pe AWB. Un `locker_county` gol stergea
           * judetul bun al omului si punea un sir gol — iar la Sameday judetul chiar intra in
           * adresa, deci nu exista norocul de la DPD (unde `pickupOfficeId` hotaraste singur).
           * Masurat: singura comanda cu punct care a primit vreodata un AWB avea judetul gol.
           */
          city: destinatarPunct.oras,
          county: destinatarPunct.judet,
          /*
           * ⚠ RETEAUA VINE DE PE COMANDA, unde a ajuns din PLANUL SEMNAT al cotatiei, nu din
           * cererea browserului. Vezi `shipping/reteaua-punctului.ts`.
           *
           * ⚠ Lipsa inseamna `easybox`, purtarea de pana la 15.09.2026: comenzile de dinainte
           * nu poarta campul, iar tratate altfel ar pleca deodata pe alt serviciu.
           */
          retea: shipping.sameday_point_net === "pudo" ? ("pudo" as const) : ("easybox" as const),
        }
      : null;

  /*
   * ═══ ⚠ COMUTATORUL STINS CHIAR STINGE EASYBOX-UL (15.09.2026) ═══
   *
   * Pana azi randul era `input.lockerAles ?? lockerDinComanda`, iar fereastra trimite `null` si
   * cand comerciantul a STINS comutatorul, si cand nu l-a atins deloc. Cele doua nu se deosebeau,
   * deci serverul cadea inapoi pe lockerul cumparatorului si coletul pleca TOT in dulap. Butonul
   * arata ca se poate muta coletul acasa, si nu se putea: controlul mintea.
   *
   * ⚠ `laEasybox` LIPSA inseamna purtarea de pana azi, nu „stins". Un browser cu pagina deschisa
   * dinainte de desfasurare nu trimite campul; tratat ca „stins", fiecare AWB emis din el ar fi
   * plecat brusc acasa in loc de dulap, adica exact defectul, pe dos si mai scump.
   */
  const vreaEasybox = input.laEasybox ?? (input.lockerAles ? true : !!lockerDinComanda);
  const locker = vreaEasybox ? (input.lockerAles ?? lockerDinComanda) : null;
  const areLocker = !!locker && Number.isFinite(locker.id) && locker.id > 0;

  /*
   * ⚠ La livrarea in easybox, destinatarul de pe AWB e LOCKERUL, nu casa omului — la fel ca
   * in modulul lor oficial. Iar e-mailul ramane al CUMPARATORULUI: acolo primeste codul cu
   * care deschide dulapul.
   */
  const enriched: SamedayAwbInput = areLocker
    ? {
        ...input,
        lockerId: locker!.id,
        /* ⚠ Si RETEAUA din care a venit punctul: pe ea atarna si serviciul, si campul de pe
           AWB. Pierduta aici, un punct PUDO ar pleca pe serviciul de dulap. */
        retea: locker!.retea ?? "easybox",
        recipientCity: locker!.city || input.recipientCity,
        recipientCounty: locker!.county || input.recipientCounty,
        recipientAddress:
          [locker!.address, locker!.name].filter(Boolean).join(" - ") || input.recipientAddress,
        recipientEmail: input.recipientEmail ?? (order.customer_email ?? undefined),
      }
    : { ...input, lockerId: undefined, recipientEmail: input.recipientEmail ?? (order.customer_email ?? undefined) };

  const r = await cuRegistru(
    createAdminClient(),
    { businessId, orderId, fel: "awb", furnizor: "sameday", cheie: cheieOperatie("awb", "sameday", orderId) },
    async () => {
      const creat = await createSamedayAwb(config, enriched);
      /* ⚠ Referinta din registru ramane NUMARUL, nu obiectul: pe ramura `deja` ea se adopta
         si se scrie inapoi pe comanda, iar acolo se asteapta un sir. */
      return { referinta: creat.awbNumber, valoare: creat };
    },
    verdictFurnizor,
    /*
     * ⚠ NU SE DA `legaturaVie`, si nu din uitare.
     *
     * Aici statea `async () => !!orderData.<coloana>` — dar `orderData` se
     * citeste INAINTE, iar mai sus exista un `return` care opreste totul daca
     * numarul exista deja. Deci in clipa apelului predicatul era garantat fals:
     * literalmente `async () => false`.
     *
     * Iar `false` pe ramura `deja` inseamna „elibereaza slotul si REIA", adica
     * inca un apel la curier. Si `deja` apare exact in cazul pentru care exista
     * registrul: AWB creat, scrierea pe comanda pierduta. Adica paza se
     * transforma tocmai acolo in AL DOILEA COLET REAL, FACTURAT.
     *
     * Fara callback, `deja` ADOPTA referinta din registru si o scrie inapoi pe
     * comanda — ce face codul de mai jos oricum.
     *
     * ⚠ Schimbul, pe fata: cazul prost devine o comanda care poarta un AWB
     * anulat (vizibil, si deja strigat in `/admin/logs` de `marcheazaAnulata`
     * cand eliberarea pica), in loc de un colet platit de doua ori.
     */
  );

  if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };

  const creat = r.fel === "facut" ? r.valoare : null;
  const awbNumber = creat?.awbNumber ?? (r.referinta ?? "");

  /*
   * ⚠ SE SCRIE TOT CE NE-AU DAT, nu doar numarul.
   *
   * `awbCost` e costul adevarat al transportului si nu se afla din nicio alta parte —
   * estimarea de la checkout e o estimare. Iar `lockerReturnChargeCode` ei il dau O SINGURA
   * DATA, aici: nesalvat, cumparatorul nu-si mai poate preda niciodata returul in easybox.
   *
   * ⚠ `sameday_awb_at` e marcajul dupa care umbla cronul de urmarire. Fara el, comanda n-ar
   * fi privita niciodata — vezi migratia `2026-10-18-sameday-complet.sql`.
   */
  const petic: Record<string, unknown> = {
    sameday_awb_number: awbNumber,
    sameday_awb_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (creat?.awbCost != null) petic.sameday_awb_cost = creat.awbCost;
  if (creat?.lockerReturnChargeCode) petic.sameday_locker_charge_code = creat.lockerReturnChargeCode;

  /*
   * ═══ ⚠ SI UNDE A PLECAT CU ADEVARAT COLETUL (15.09.2026) ═══
   *
   * Comerciantul poate muta coletul in amandoua directiile, iar pana azi alegerea lui nu se scria
   * nicaieri inapoi. Comanda ramanea cu ce alesese cumparatorul, deci panoul, emailurile catre
   * cumparator si orice sincronizare aratau ALT dulap decat cel in care chiar a ajuns coletul.
   *
   * Se scrie DOAR cand chiar s-a schimbat ceva: daca omul n-a atins nimic, lockerul de pe comanda
   * si cel folosit sunt acelasi, si atunci nu se atinge adresa degeaba.
   */
  const punctSchimbat = areLocker
    ? String(locker!.id) !== (shipping.locker_id ?? "")
      || (shipping.courier !== "sameday" || shipping.delivery_type !== "locker")
    : !!lockerDinComanda;

  if (punctSchimbat) {
    /*
     * ⚠ CITIRE PROASPATA, nu instantaneul de la inceputul actiunii.
     *
     * `shipping_address` e o coloana JSON, deci scrierea inlocuieste INTREG obiectul: cu
     * instantaneul vechi as fi sters o editare de adresa facuta intre timp de comerciant, in alta
     * fila. Recitit chiar inainte, fereastra se ingusteaza la un drum dus-intors.
     *
     * ⚠ Ce ramane, pe fata: nu e o tranzactie. O editare petrecuta CHIAR in fereastra asta s-ar
     * pierde pe cheile punctului. Am ales sa nu cer o migratie pentru atat: masurat in productie,
     * exista UN singur AWB Sameday in toata viata platformei, si sase comenzi la punct prin
     * checkoutul nostru. O tranzactie adevarata cere o functie in baza, si aia se face cand drumul
     * asta chiar poarta trafic.
     */
    const { data: proaspat } = await supabase
      .from("orders").select("shipping_address")
      .eq("id", orderId).eq("business_id", businessId).maybeSingle();
    const adresaAcum = (proaspat?.shipping_address ?? order.shipping_address ?? {}) as Record<string, unknown>;
    petic.shipping_address = adresaDupaEmitereSameday(adresaAcum, areLocker ? locker! : null);
  }

  /*
   * ⚠ `business_id` NU E UN FILTRU DE PRISOS, E AUTORIZARE.
   *
   * Aceeasi propozitie e scrisa deasupra scriitorului din cronul de urmarire, iar stergerea
   * de mai jos il are de mult. Cele doua scrieri de AWB erau singurele din fisier fara el:
   * proprietatea e dovedita in `getConfigAndOrder`, deci filtrul nu schimba nimic azi, dar
   * el e a DOUA incuietoare, cea care tine daca RLS se slabeste vreodata pe `orders`. S-a
   * mai slabit o data.
   */
  const { error: eScriere, data: randuri } = await supabase.from("orders")
    .update(petic as never).eq("id", orderId).eq("business_id", businessId).select("id");

  // AWB-ul exista. O eroare acum l-ar trimite pe om sa apese din nou; registrul
  // l-a inregistrat, deci a doua apasare il adopta si reface scrierea.
  if (eScriere || !randuri || randuri.length === 0) {
    await logError({
      action: "sameday.createAwb",
      message: `AWB Sameday creat (${awbNumber}), dar comanda NU s-a actualizat: ${eScriere?.message ?? "niciun rand modificat"}`,
      details: { orderId, businessId, code: eScriere?.code },
      businessId,
      severity: "critical",
    });
  } else {
    dupaRaspuns(() => enqueueAboutYouShip(businessId, orderId), "enqueueAboutYouShip", businessId);
  }

  return {
    awbNumber,
    awbCost: creat?.awbCost ?? null,
    /* ⚠ Se intoarce ca sa fie ARATAT pe loc: e singura data cand ei il dau. */
    lockerReturnChargeCode: creat?.lockerReturnChargeCode ?? null,
  };
}

/**
 * Ce servicii si ce extraoptiuni are CHIAR contul magazinului.
 *
 * ⚠ EXISTA CA FEREASTRA DE AWB SA NU OFERE CE NU SE POATE. Codurile sunt comune
 * (`PDO`, `SWAP`, `OPCG`, `RDOC`, `TBC`), dar activarea lor se face la Sameday, pe cont, si
 * nu prin API. O bifa care n-are corespondent ar fi fost sarita tacut la emitere, iar omul ar
 * fi crezut ca a cerut ceva ce nu s-a cerut niciodata.
 *
 * ⚠ Si numarul lor nu e cel din documentatie: masurat pe un cont real, 22 de servicii, nu 8.
 */
export async function optiuniSamedayAction(
  businessId: string,
): Promise<{ servicii: SamedayService[] } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, citire("comenzi.awb"));
  if (!biz) return { error: "Acces interzis" };

  const { data: settings } = await createAdminClient()
    .from("store_settings").select("sameday_config").eq("business_id", businessId).maybeSingle();
  const config = settings?.sameday_config as SamedayConfig | null;
  if (!config?.enabled || !config.username || !config.password) {
    return { error: "Sameday nu este configurat complet" };
  }

  try {
    return { servicii: await getSamedayServices(config) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * AWB de retur: coletul pleaca INAPOI, de la cumparator la magazin.
 *
 * ═══ ⚠ DE CE ERA IMPOSIBIL PANA AZI ═══
 *
 * Ambele servicii de retur cer ridicare de la TERT: cumparatorul preda, magazinul primeste.
 * Noi trimiteam `thirdPartyPickup=0` scris fix, in ambele locuri din care se emitea. Deci
 * serviciile nu erau nefolosite, erau de NEATINS.
 *
 * ═══ CELE DOUA FELURI ═══
 *
 *   `acasa`  — curierul trece pe la cumparator si ridica (serviciul `RS`).
 *   `locker` — cumparatorul duce coletul la un easybox (serviciul `LR`). Atunci ei intorc un
 *              COD DE INCARCARE, si trebuie o data-limita pana la care omul poate incarca;
 *              trecuta, ei anuleaza singuri.
 *
 * ⚠ SERVICIILE SE CAUTA DUPA COD, nu dupa id-urile 10 si 24 din documentatie: masurat pe un
 * cont real, acolo sunt 22 de servicii, iar numerotarea nu e garantata pe orice contract.
 */
export async function createSamedayReturnAwbAction(
  businessId: string,
  orderId: string,
  input: {
    fel: "acasa" | "locker";
    weightKg: number;
    packageType: 0 | 1 | 2;
    observation?: string;
    /** Numai la `locker`: easybox-ul in care preda cumparatorul. */
    lockerId?: number;
    /** Numai la `locker`: pana cand poate incarca. ⚠ Trecuta, ei anuleaza singuri. */
    eligibilityDate?: string;
  },
): Promise<
  | { awbNumber: string; lockerReturnChargeCode: string | null }
  | { error: string }
> {
  const ctx = await getConfigAndOrder("comenzi.awb", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & { sameday_return_awb_number?: string | null };
  if (orderData.sameday_return_awb_number) return { error: "AWB de retur a fost deja creat" };

  /*
   * ⚠ ACEEASI PAZA CA PE DRUMUL DUS, si pana azi nu era. `!input.lockerId` refuza doar lipsa si
   * zeroul: un numar NEGATIV, unul fractionar sau `Infinity` treceau si plecau asa catre Sameday,
   * care le respinge cu un cod pe care comerciantul nu-l poate lega de nimic. Drumul dus cere de
   * mult `Number.isFinite(id) && id > 0`; returul cerea mai putin, fara niciun motiv.
   */
  if (input.fel === "locker" && !(Number.isFinite(input.lockerId) && (input.lockerId ?? 0) > 0)) {
    return { error: "Alege easybox-ul in care preda cumparatorul" };
  }

  /*
   * ⚠ DESTINATARUL E MAGAZINUL, si adresa lui se ia din PUNCTUL DE RIDICARE configurat, nu
   * din datele firmei: acolo chiar ajung coletele, si tot de acolo pleaca. Doua adrese
   * diferite ar fi insemnat un retur trimis unde nu-l asteapta nimeni.
   */
  const cont = await loadSamedayAccount(config.username, config.password, config.sandbox);
  if ("error" in cont) return { error: `Contul Sameday nu s-a putut citi: ${cont.error}` };

  const punct = cont.pickupPoints.find((p) => p.id === config.pickup_point_id);
  if (!punct) return { error: "Punctul de ridicare configurat nu mai exista in contul Sameday" };

  const cod = input.fel === "locker" ? "LR" : "RS";
  const serviciu = cont.services.find((s) => s.code.toUpperCase() === cod);
  if (!serviciu) {
    return {
      error: input.fel === "locker"
        ? "Contul tau Sameday nu are serviciul Locker Retur. Cere-l departamentului comercial Sameday."
        : "Contul tau Sameday nu are serviciul Retur Standard. Cere-l departamentului comercial Sameday.",
    };
  }

  const adr = (order.shipping_address ?? {}) as Record<string, unknown>;
  /*
   * ⚠ La o comanda livrata in PUNCT, adresa de pe comanda e a punctului (`punctul-altui-curier.ts`).
   * La returul standard curierul vine la client: cu adresa punctului, ar fi mers la dulap. Atunci
   * se ia strada de acasa; fara ea, returul standard se opreste, iar returul prin locker (clientul
   * duce singur coletul) merge mai departe.
   */
  const acasa = eComandaDePunct(adr) ? String(adr.home_address ?? "").trim() : null;
  if (acasa === "" && input.fel !== "locker") {
    return {
      error: "Comanda a fost livrata la un punct de ridicare si nu are adresa de acasa a clientului, "
        + "deci curierul n-ar avea de unde ridica returul. Alege returul prin locker, sau afla adresa de la client.",
    };
  }
  const strada = acasa
    || [stradaDestinatarului(adr as AdresaLivrare), String(adr.street_no ?? "").trim()].filter(Boolean).join(" nr. ");

  const r = await cuRegistru(
    createAdminClient(),
    {
      /*
       * ⚠ `fel: "awb"`, fiindca un retur CHIAR e un AWB. Un fel nou ar fi cerut si o migratie
       * pe `operatii_externe_fel_check`, o constrangere impartita de toti furnizorii — o
       * schimbare mare pentru o deosebire care incape in cheie.
       *
       * ⚠ Dar CHEIA e alta, si aia conteaza: registrul se pazeste pe cheie. Cu aceeasi cheie
       * ca AWB-ul de tur, emiterea returului ar fi intors „deja" si ar fi adoptat numarul
       * coletului dus — adica returul n-ar fi plecat niciodata, dar ar fi parut ca a plecat.
       */
      businessId, orderId, fel: "awb", furnizor: "sameday",
      cheie: `retur:${cheieOperatie("awb", "sameday", orderId)}`,
    },
    async () => {
      const creat = await createSamedayAwb(config, {
        /* Destinatarul: magazinul. */
        recipientName: punct.alias || "Magazin",
        recipientPhone: order.customer_phone ?? "",
        recipientCounty: punct.address.county.name,
        recipientCity: punct.address.city.name,
        recipientAddress: punct.address.street,
        recipientPostalCode: "",
        /* Tertul: cumparatorul, cel de la care se ridica. */
        tert: {
          name: order.customer_name,
          phoneNumber: order.customer_phone ?? "",
          email: order.customer_email ?? undefined,
          personType: 0,
          county: String(adr.county ?? ""),
          city: String(adr.city ?? ""),
          address: strada,
          postalCode: String(adr.postal_code ?? ""),
        },
        serviceId: serviciu.id,
        packageType: input.packageType,
        packageNumber: 1,
        weightKg: input.weightKg,
        /* ⚠ Un retur NU se incaseaza si nu se asigura: marfa se intoarce, nu se vinde. */
        cashOnDelivery: 0,
        insuredValue: 0,
        observation: input.observation ?? "",
        clientInternalReference: `RET-${order.order_number}`,
        ...(input.fel === "locker"
          ? { lockerRetur: input.lockerId, eligibilityDate: input.eligibilityDate }
          : {}),
      });
      return { referinta: creat.awbNumber, valoare: creat };
    },
    verdictFurnizor,
  );

  if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };
  const creat = r.fel === "facut" ? r.valoare : null;
  const awbNumber = creat?.awbNumber ?? (r.referinta ?? "");

  const petic: Record<string, unknown> = {
    sameday_return_awb_number: awbNumber,
    sameday_return_awb_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  /* ⚠ Codul de incarcare: ei il dau O SINGURA DATA, aici. Nesalvat, cumparatorul nu-si mai
     poate preda coletul niciodata. */
  if (creat?.lockerReturnChargeCode) petic.sameday_locker_charge_code = creat.lockerReturnChargeCode;

  /* ⚠ `business_id` e AUTORIZARE, nu podoaba: vezi nota de la AWB-ul de tur. */
  const { error: eScriere } = await supabase.from("orders")
    .update(petic as never).eq("id", orderId).eq("business_id", businessId);

  if (eScriere) {
    await logError({
      action: "sameday.createReturnAwb",
      message: `AWB de retur creat (${awbNumber}), dar comanda NU s-a actualizat: ${eScriere.message}`,
      details: { orderId, businessId },
      businessId,
      severity: "critical",
    });
  }

  return { awbNumber, lockerReturnChargeCode: creat?.lockerReturnChargeCode ?? null };
}

export async function deleteSamedayAwbAction(
  businessId: string,
  orderId: string,
): Promise<{ success: true } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.awb", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & { sameday_awb_number?: string | null };
  if (!orderData.sameday_awb_number) return { error: "Nu exista AWB Sameday pentru aceasta comanda" };

  try {
    await deleteSamedayAwb(config, orderData.sameday_awb_number);

    const { data: randuri, error: eScriere } = await supabase.from("orders").update({
      sameday_awb_number: null,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    /*
     * Scrierea locala se VERIFICA, dar esecul ei NU devine eroare catre om.
     *
     * AWB-ul e deja ANULAT la curier. Un „Eroare la actualizare" l-ar trimite pe
     * comerciant sa apese din nou, iar a doua anulare cade la curier cu „AWB
     * inexistent" si arata ca un sistem stricat. Deci se raporteaza succes si se
     * striga in `/admin/logs`: acolo ramane singura dovada ca o comanda mai poarta
     * un numar de transport care nu mai exista.
     *
     * `.eq("business_id")` nu e decorativ: fara el, zero randuri ar putea insemna
     * si „alta comanda", nu doar „scriere pierduta", si alarma ar fi ambigua.
     */
    if (eScriere || !randuri || randuri.length === 0) {
      await logError({
        action: "sameday.deleteAwb",
        message: `AWB Sameday ${orderData.sameday_awb_number} a fost anulat la curier, dar comanda NU s-a actualizat: ${eScriere?.message ?? "niciun rand modificat"}`,
        details: { orderId, businessId, awb: orderData.sameday_awb_number, code: eScriere?.code },
        businessId, severity: "critical",
      });
    }

    // Fara eliberare, emiterea urmatoare ar adopta chiar AWB-ul sters.
    const eliberat = await marcheazaAnulata(createAdminClient(), businessId, cheieOperatie("awb", "sameday", orderId));
    if (!eliberat) {
      await logError({
        action: "sameday.deleteAwb",
        message: "AWB Sameday sters, dar slotul din registru NU s-a eliberat. Urmatoarea emitere pe aceasta comanda va fi refuzata.",
        details: { orderId, businessId, awb: orderData.sameday_awb_number },
        businessId,
        severity: "critical",
      });
    }

    return { success: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
