"use server";

import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, clientIpFromHeaders } from "@/lib/utils/rate-limit";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { CacheScurt } from "@/lib/utils/cache-scurt";
import { logError } from "@/lib/error-logger";
import { estimateSamedayCost, getSamedayLockers, getSamedayLockerServiceId, getSamedayPudoServiceId, puncteOohSameday, type SamedayConfig, type SamedayLocker } from "@/lib/sameday/client";
import { coletImplicit, estimateFanCourierCost, FAN_MAX_COD, FANBOX_MAX_WEIGHT_KG, getFanCourierPickupPoints, incapeInFanbox, incapeInPayPoint, optiuneaPunctuluiFan, PAYPOINT_MAX_WEIGHT_KG, rezumaProgram, serviciulPunctuluiFan, type FanCourierConfig, type FanCourierPickupPoint, type TarifFan, type TipPunctFan } from "@/lib/fancourier";
import { getWootToken, getPrices as fetchWootPrices, fetchCounties as fetchWootCounties, fetchCities as fetchWootCities, type WootConfig, type WootPriceResult } from "@/lib/woot";
import { calculateDpdIntlPrice, calculateDpdDomesticPrice, getDpdOffices, type DpdConfig } from "@/lib/dpd";
import { calculateCargusPrice, getCargusPudoPoints, type CargusConfig } from "@/lib/cargus";
import { getCOToken, getPrices as fetchCOPrices, type COConfig } from "@/lib/colete";
import { type GlsConfig } from "@/lib/gls/client";
import { catalogServicii as catalogEcolet, coteaza as coteazaEcolet, type EcoletConfig } from "@/lib/ecolet/client";
import { corpExpediere as corpEcolet } from "@/lib/ecolet/expediere";
import { etichetaOferta as etichetaEcolet, ofertePosibile as oferteEcolet } from "@/lib/ecolet/preturi";
import { rezolvaLocalitatea as rezolvaLocalitateEcolet } from "@/lib/ecolet/cautare";
import { puncteGls } from "@/lib/gls/puncte";
import { FARA_API_DE_TARIF, pragulRambursului, rezervaEDeIncredere, valoareaDeclarataLaCurier } from "@/lib/shipping/optiuni-de-rezerva";
import { cheiaLockerelor } from "@/lib/shipping/cheia-lockerelor";
import { postaGata, unitatiLivrare, type PostaConfig } from "@/lib/posta/client";
import { packetaGata, type PacketaConfig } from "@/lib/packeta/client";
import { puncteRomania } from "@/lib/packeta/puncte-flux";
import { puncteBune } from "@/lib/packeta/puncte";
import { normalizeazaUnitati } from "@/lib/posta/unitati";
import { coteaza as coteazaInnoship, innoshipGata, puncteFixe, type InnoshipConfig } from "@/lib/innoship/client";
import { corpComanda as corpInnoship } from "@/lib/innoship/expediere";
import { etichetaOferta as etichetaInnoship, ofertePosibile as oferteInnoship, termenLivrare as termenInnoship } from "@/lib/innoship/preturi";
import { normalizeazaPuncte } from "@/lib/innoship/puncte";
import { coteaza as coteazaSmartship, lockereEasybox, lockereFanbox, smartshipGata, type SmartshipConfig } from "@/lib/smartship/client";
import { corpCotare as corpSmartship, lipsuriConfigurare as lipsuriConfigurareSmartship, lipsuriExpediere as lipsuriSmartship } from "@/lib/smartship/expediere";
import { rezolvaLocalitatea as rezolvaLocalitateSmartship } from "@/lib/smartship/geo";
import { normalizeazaLockere } from "@/lib/smartship/lockere";
import { etichetaOferta as etichetaSmartship, ofertePosibile as oferteSmartship, termenLivrare as termenSmartship } from "@/lib/smartship/preturi";
import {
  cautaOrase as cautaOraseShipo, coordPentruPuncte, puncte as puncteShipo,
  servicii as serviciiShipo, shipoGata, tarife as tarifeShipo, type ShipoConfig,
} from "@/lib/shipo/client";
import {
  corpTarife as corpShipo, lipsuriConfigurare as lipsuriConfigurareShipo,
  lipsuriExpediere as lipsuriShipo,
} from "@/lib/shipo/expediere";
import { localitateShipo, orasulPotrivit } from "@/lib/shipo/localitati";
import { etichetaOferta as etichetaShipo, ofertePosibile as oferteShipo } from "@/lib/shipo/preturi";
/* ⚠ Alias: `normalizeazaPuncte` e deja luat de Innoship, mai sus. Doua importuri
   cu acelasi nume ar fi o eroare de compilare — dar unul dintre ele redenumit
   GRESIT ar normaliza punctele Shipo cu cititorul Innoship, tacut. */
import {
  MAX_PUNCTE, normalizeazaPuncte as normalizeazaPuncteShipo, RAZA_IMPLICITA_KM,
} from "@/lib/shipo/puncte";
import { fedexGata, tarife as tarifeFedex, type FedexConfig } from "@/lib/fedex/client";
import {
  corpTarife as corpFedex, lipsuriConfigurare as lipsuriConfigurareFedex,
  lipsuriExpediere as lipsuriFedex,
} from "@/lib/fedex/expediere";
import { etichetaOferta as etichetaFedex, ofertePosibile as oferteFedex } from "@/lib/fedex/preturi";
import { puncte as puncteUps, tarife as tarifeUps, upsGata, type UpsConfig } from "@/lib/ups/client";
import {
  AVERTISMENT_ACEEASI_LOCALITATE, corpTarife as corpUps, eAceeasiLocalitate,
  lipsuriConfigurare as lipsuriConfigurareUps, lipsuriExpediere as lipsuriUps, orasUps,
} from "@/lib/ups/expediere";
import { etichetaOferta as etichetaUps, ofertePosibile as oferteUps } from "@/lib/ups/preturi";
/*
 * ⚠ DHL importa MAI PUTIN decat UPS, si cele doua lipsuri sunt hotarari, nu scapari.
 *
 * Nu se importa `puncte`: DHL are `GET /servicepoints`, dar livrarea LA punct trece prin
 * `onDemandDelivery`, care cere `buyerDetails` si un `servicePointId` pe care ei il dau
 * doar prin „contact your local DHL Express Account Manager". Deci nu se poate emite ce
 * s-ar putea afisa. Vezi ramura de mai jos si pagina de configurare.
 *
 * Si nu se importa nimic de ramburs: DHL Express nu-l vinde din Romania. Vezi ramura.
 */
import { dhlGata, tarife as tarifeDhl, type DhlConfig } from "@/lib/dhl/client";
import {
  corpTarife as corpDhl, lipsesteCodulPostal as lipsesteCodulPostalDhl,
  lipsuriConfigurare as lipsuriConfigurareDhl, lipsuriExpediere as lipsuriDhl,
} from "@/lib/dhl/expediere";
import { etichetaOferta as etichetaDhl, ofertePosibile as oferteDhl } from "@/lib/dhl/preturi";
/* ⚠ Curiera NU importa nimic de tarif, dinadins: pretul vine din zona. Vezi ramura si
   `FARA_API_DE_TARIF`. Normalizatorul poarta sufixul, ca sa nu se ciocneasca cu `normalizeazaPuncte`. */
import { curieraGata, puncteCuriera, type CurieraConfig } from "@/lib/curiera/client";
import { normalizeazaPuncteCuriera } from "@/lib/curiera/puncte";
/* ⚠ e-packet NU importa nimic de tarif, dinadins: pretul vine din zona (`FARA_API_DE_TARIF`). */
import { curierPuncte, epacketGata, type EpacketConfig } from "@/lib/epacket/client";
import { kgMaximPunct, puncteDeCheckout } from "@/lib/epacket/puncte";
import { localitatiPentruOras, numeleLocalitatii } from "@/lib/epacket/localitati";
import { cautaLocalitati, idPunctCheckout, puncteDinLocalitate } from "@/lib/epacket/nomenclator";
import { NUME_CURIER_EPACKET } from "@/lib/epacket/client";
import { judetDupaCodAuto } from "@/lib/ro/judete";
import { ziuaInRomania } from "@/lib/utils/zile-lucratoare";
import { euCountryByIso2 } from "@/lib/eu-countries";
import { aplicaPretulLaPunct, applyShippingRules, aratiSamedayPoint, parseShippingRules, type ShippingCartContext } from "@/lib/shipping/rules";
import { CURIERI_CU_LOCKERE } from "@/lib/shipping/curieri-cu-puncte";
import { semneazaOptiuni } from "@/lib/shipping/quote-token";
import { semneazaPunctul } from "@/lib/shipping/punctul-ales-e-semnat";
import { reteaSameday, reteaSmartship, reteauaPunctului, serviciulShipo, tipPunctFanCuImplicit } from "@/lib/shipping/reteaua-punctului";
import { punctulPoateIncasa } from "@/lib/shipping/plata-in-punct-cargus";
import { potrivesteJudetulWoot, potrivesteLocalitateaWoot } from "@/lib/shipping/localitatea-woot";
import { contextulCosului , subtotalMaximDinCatalog } from "@/lib/shipping/cart-weight";
import { GREUTATE_REZERVA_KG } from "@/lib/shipping/awb-weight";
import { orasulSePotriveste } from "@/lib/shipping/orasul-punctului";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";
import { citire } from "@/lib/acces/cerinte";

/**
 * Potrivirea orasului unui punct cu ce a scris cumparatorul. Regula sta in
 * `orasulSePotriveste` (fisier pur, probat pe perechi reale: diacritice, sectoare, si
 * cratima fata de spatiu, „Piatra Neamț" fata de „Piatra-Neamt").
 */
function cityMatches(lockerCity: string, needle: string): boolean {
  return orasulSePotriveste(lockerCity, needle);
}

/**
 * Depasirea plafonului PE MAGAZIN nu mai opreste cumparatorul (vezi
 * `getShippingOptions`), deci trebuie sa lase macar o urma: altfel comerciantul
 * ar putea sta o zi intreaga pe tarife fixe fara sa afle niciodata de ce.
 *
 * Cel mult o alerta pe ora pe magazin — contorul durabil folosit pe dos, ca
 * `error_logs` sa nu se umple exact in timpul abuzului pe care il semnaleaza.
 */
async function alertaPlafonMagazin(actiune: string, businessId: string, mesaj: string): Promise<void> {
  if (!(await consumaLimita(`alerta:${actiune}:${businessId}`, 1, 3600)).permis) return;
  await logError({
    action: actiune,
    message: mesaj,
    details: { businessId },
    businessId,
    severity: "warning",
  });
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type ShippingOption = {
  courier: string;        // "sameday" | "fan-courier" | "cargus" | "dpd" | "colete" | "woot" | "curiera" | "own" | "pickup"
  courierLabel: string;   // Display name
  deliveryType: "address" | "locker";
  price: number;
  estimatedDays?: string;
  /**
   * Curierul asta nu poate incasa rambursul cosului de fata.
   *
   * ⚠ E DOAR PENTRU AFISARE, si de aceea nu e legat de semnatura cotatiei: poarta
   * adevarata sta la emitere (`createFanCourierAwb` refuza peste `FAN_MAX_COD`), iar
   * un steag venit din browser n-ar avea ce apara. Rostul lui e ca omul sa afle
   * INAINTE sa plateasca, nu dupa, cand comanda nu mai poate fi expediata cu
   * curierul promis.
   */
  rambursIndisponibil?: true;
  // Woot is a broker — each option is a specific courier offer; carry its ids so
  // the customer's choice flows through to AWB creation.
  wootServiceId?: number;
  wootCourierName?: string;
  wootServiceName?: string;
  // Colete Online is a broker too — same mechanism.
  coleteServiceId?: number;
  coleteServiceName?: string;
  /*
   * ⚠ eColet e tot broker, dar cheia serviciului lui e un SLUG (sir:
   * „dpd_standard"), nu un id numeric ca la ceilalti doi. Nu se poate refolosi
   * niciunul dintre campurile de mai sus: `Number("dpd_standard")` da `NaN`, iar
   * alegerea clientului s-ar pierde tacut intre checkout si emitere.
   */
  ecoletServiceSlug?: string;
  ecoletCourierName?: string;
  ecoletServiceName?: string;
  /*
   * ⚠ La Innoship cheia unei oferte are TREI parti, nu una: care curier real,
   * ce fel de livrare si care varianta a serviciului. Pastrat doar curierul,
   * reemiterea dupa corectarea adresei ar pleca pe alt serviciu si alt pret.
   * Si `serviceId` nu e decor: 1 = domiciliu, 3 = locker, 4 = PUDO.
   */
  innoshipCourierId?: number;
  innoshipServiceId?: number;
  innoshipOptionId?: string;
  innoshipCourierName?: string;
  innoshipServiceName?: string;
  /*
   * ⚠ La SmartShip cheia unei oferte are DOUA parti, si a doua nu e evidenta.
   *
   * Cu `show_byoc: 1` acelasi curier apare de DOUA ori — o data pe contractul
   * comerciantului, o data pe cel SmartShip, la preturi diferite. Pastrat doar
   * `courierId`, cele doua s-ar prabusi una peste alta si cumparatorul ar alege
   * una si ar primi alta. Vezi `lib/smartship/preturi.ts`.
   */
  smartshipCourierId?: number;
  smartshipCourierName?: string;
  smartshipOwnContract?: boolean;
  /**
   * ⚠ Care retea de lockere: easybox (Sameday) sau FANbox (FAN Courier).
   *
   * Sunt nomenclatoare DIFERITE, cu id-uri din spatii diferite, si se emit cu
   * curieri diferiti. Amestecate intr-o singura lista, un id de FANbox trimis ca
   * easybox ar cadea cu 806 sau — mai rau — ar nimeri alt locker.
   */
  smartshipLockerNet?: "easybox" | "fanbox";
  /**
   * ⚠ CARE RETEA DE PUNCTE FAN: FANbox, PayPoint sau oficiu.
   *
   * Cele trei vin toate sub `courier: "fan-courier"` SI sub acelasi `deliveryType:
   * "locker"`, deci fara campul asta nu se pot deosebi nici in cheia optiunii, nici la
   * cererea listei de puncte, nici la emitere. Si nu sunt schimbabile intre ele: alt
   * serviciu, alta optiune si alte limite (30 kg la FANbox, 10 la PayPoint).
   */
  fanPointType?: TipPunctFan;
  /**
   * ⚠ CARE RETEA DE PUNCTE SAMEDAY: easybox sau punct PUDO (Sameday Point).
   *
   * Aceeasi forma ca la FAN, si din acelasi motiv: amandoua vin sub `courier: "sameday"` SI sub
   * acelasi `deliveryType: "locker"`, deci fara campul asta nu se pot deosebi nici in cheia
   * optiunii, nici la cererea listei de puncte, nici la emitere. Nomenclatoarele sunt diferite
   * (7.021 de dulapuri fata de 6.706 puncte, masurat pe contul de productie), campul de pe AWB e
   * altul (`lockerLastMile` fata de `oohLastMile`), si serviciul e altul (`LN` fata de `PP`).
   *
   * ⚠ SE PUNE DOAR PE OPTIUNEA PUDO. Lasat gol pe cea de easybox, amprenta ei ramane identica
   * cu ce se semna inainte de 15.09.2026, deci cotatiile deja emise nu cad. Vezi nota din
   * `amprentaPlanului`.
   */
  samedayPointNet?: "pudo";
  /**
   * ⚠ CHEIA unei oferte Shipo, si singura parte a ei.
   *
   * La Shipo acelasi curier apare de mai multe ori — la adresa, in locker, in
   * punct PUDO — si fiecare are `rate_id`-ul lui, la alt pret. `rate_id` E
   * identitatea serviciului si tot el se trimite la emitere, deci o cheie facuta
   * din numele curierului ar prabusi doua sau trei oferte una peste alta:
   * cumparatorul ar alege una si ar primi alta. Vezi `lib/shipo/preturi.ts`.
   */
  shipoRateId?: number;
  shipoCourierSlug?: string;
  shipoCourierName?: string;
  /**
   * ⚠ CHEIA unei oferte FedEx, si e de ajuns singura.
   *
   * FedEx e un TRANSPORTATOR, nu un broker: `rateReplyDetails[]` are cate o intrare
   * pe serviciu si acelasi `serviceType` nu apare de doua ori. Deci nu exista aici
   * problema de la SmartShip (acelasi curier pe doua contracte) sau de la Shipo
   * (acelasi curier cu trei feluri de livrare). Pierdut insa, reemiterea ar pleca pe
   * serviciul implicit — alt pret si alt termen decat cel ales de cumparator.
   */
  fedexServiceType?: string;
  fedexServiceName?: string;
  /**
   * ⚠ CHEIA unei oferte UPS, si e de ajuns singura.
   *
   * UPS e un TRANSPORTATOR, nu un broker: `RatedShipment[]` are cate o intrare pe
   * serviciu si acelasi cod nu apare de doua ori. Pierdut insa, reemiterea ar pleca pe
   * implicitul LOR — care, verbatim din ghidul lor romanesc, e „UPS Express", cel mai
   * scump produs, si nu produce nicio eroare.
   *
   * ⚠ Si se pastreaza LITERAL: `Rating.yaml` declara `minLength: 3` pentru codul de
   * serviciu, `Shipping.yaml` declara `2`, iar exemplele lor trimit si `'11'` si `'011'`
   * pentru acelasi lucru. Daca cele doua forme sunt echivalente nu e documentat nicaieri.
   */
  upsServiceCode?: string;
  upsServiceName?: string;
  /**
   * ⚠ CHEIA unei oferte DHL, si e singura de pe lista care are DOUA parti obligatorii.
   *
   * La ei nu se numesc servicii, se numesc PRODUSE, iar `productCode` e in `required` pe
   * `POST /shipments`. Aici e deosebirea de UPS, si costa altfel: UPS fara cod de serviciu
   * factureaza TACIT cel mai scump produs, DHL REFUZA cererea. Deci codul nu e o
   * imbunatatire a fidelitatii, e conditia ca AWB-ul sa existe.
   *
   * ⚠ Iar `localProductCode` trebuie sa calatoreasca ODATA cu el, si nu se compune
   * niciodata de noi: e codul cu care contul comerciantului are tariful (`localProductCode`
   * din chiar oferta lor). Pierdut pe drum, emiterea pleaca pe produsul global si pretul
   * facturat se poate departa de cel aratat cumparatorului, fara ca nimic sa cada.
   */
  dhlProductCode?: string;
  dhlProductName?: string;
  dhlLocalProductCode?: string;
  /** Semnatura pretului, verificata la plasarea comenzii. Vezi `quote-token.ts`. */
  token?: string;
};

/**
 * O optiune care a trecut PRIN semnare.
 *
 * `getShippingOptions` intoarce numai asa ceva, si asta e o garantie de
 * compilare, nu o conventie: ramura internationala iesea din functie inainte de
 * pasul de semnare si pleca fara token, iar comanda cadea apoi pe tariful
 * implicit intern — 18 lei in loc de 95,84 pentru Germania. Cu `token`
 * obligatoriu pe tipul de retur, un `return` nou fara semnatura nu mai trece de
 * `tsc`, deci defectul nu se mai poate reintroduce in tacere.
 *
 * `token` ramane optional pe `ShippingOption` fiindca acolo calatoreste mai
 * departe prin componente si prin comanda, unde poate lipsi legitim.
 */
export type ShippingOptionSemnata = ShippingOption & { token: string };

export type LockerItem = {
  id: string;
  name: string;
  address: string;
  city: string;
  county: string;
  /**
   * ⚠ Codul postal al punctului, cand curierul il da.
   *
   * La livrarea in punct adresa de livrare E a punctului, iar `ZipCode` e camp
   * REQUIRED la GLS — pe care comenzile romanesti nu-l primesc din checkout.
   * Deci acolo unde il stim, il ducem pana pe comanda. Optional: ceilalti curieri
   * nu-l expun, si nici nu-l cer.
   */
  postCode?: string;
  lat: number;
  lng: number;
  /**
   * ⚠ Programul punctului, in cuvinte, cand curierul il da SI se poate spune fara ghiceala.
   *
   * Azi il trimite doar FAN (`schedule`, sapte intervale). Vezi `rezumaProgram`: cand zilele
   * au intervale diferite se intoarce `null`, fiindca nu se stie care indice e care zi, iar un
   * orar gresit trimite omul la un punct inchis.
   */
  program?: string;
};

// ─── Courier labels ─────────────────────────────────────────────────────────

const COURIER_LABELS: Record<string, string> = {
  "fan-courier": "FAN Courier",
  sameday: "Sameday Courier",
  dpd: "DPD",
  cargus: "Cargus",
  woot: "Woot",
  colete: "Colete Online",
  gls: "GLS",
  pallex: "Pall-Ex",
  ecolet: "eColet",
  /* Numele firmei, cu diacritice: e marca lor, nu un text de-al nostru. */
  posta: "Poșta Română",
  innoship: "Innoship",
  packeta: "Packeta",
  smartship: "SmartShip",
  shipo: "Shipo.ro",
  fedex: "FedEx",
  ups: "UPS",
  /* Numele comercial complet: „DHL" singur inseamna si DHL Parcel, si DHL eCommerce,
     care sunt alte retele, cu alte conturi si alte API-uri. */
  dhl: "DHL Express",
  curiera: "Curiera",
  epacket: "e-packet",
  own: "Curier propriu",
  pickup: "Ridicare personala",
};

/**
 * Curierii care NU au API de tarif: pretul lor vine INTOTDEAUNA din
 * `shipping_zones`, oricum ar fi bifat `auto_price`.
 *
 * ⚠ GLS e aici pentru ca MyGLS chiar nu coteaza preturi — nu exista metoda. Fara
 * randul asta ar fi intrat in doua capcane deodata:
 *
 *   1. `atingeApiPlatit` l-ar fi numarat drept curier cu API si ar fi consumat
 *      degeaba plafoanele durabile (60/IP, 600/magazin la 10 minute). Cand alea
 *      se epuizeaza, TOTI curierii magazinului trec pe pret fix — deci un curier
 *      care nu cheama pe nimeni ar fi stricat cotatiile celorlalti.
 *   2. `flatCourierIds` nu l-ar fi cuprins, si o regula de transport cu actiunea
 *      „pret fix" scrisa de comerciant pentru GLS ar fi fost ignorata TACUT.
 *
 * ⚠ Posta Romana e aici din acelasi motiv, si e cel mai limpede dintre toate:
 * API-ul lor are SAPTE metode (borderou, AWB, detalii, trace, ultimul status, si
 * doua nomenclatoare) si NICIUNA nu coteaza. Tariful vine din contractul postal.
 */
/*
 * ⚠ `FARA_API_DE_TARIF` s-a mutat in `@/lib/shipping/optiuni-de-rezerva`, impreuna cu regula
 * care o foloseste. Aici e „use server": fiecare export devine o actiune apelabila din
 * browser, deci o regula scoasa in fisierul asta doar ca sa poata fi probata ar fi o usa
 * noua. Lista si motivul pentru fiecare curier din ea sunt acolo.
 */

/** Merchant's custom checkout label (shipping_zones[id].label) or the branded default. */
function addrLabel(custom: string | undefined, fallback: string): string {
  return (custom ?? "").trim() || fallback;
}
/** Locker variant of the label: custom name + "(locker)" suffix, or the branded default. */
function lockerLabel(custom: string | undefined, fallback: string): string {
  const c = (custom ?? "").trim();
  return c ? `${c} (locker)` : fallback;
}

/**
 * Omul care cere cotarea detine chiar magazinul asta?
 *
 * ⚠ NU E EXPORTATA, si nici nu are voie sa fie: fisierul e `"use server"`, unde fiecare export
 * devine o usa chemabila din browser.
 *
 * ⚠ SE CITESTE CU CLIENTUL DE SESIUNE, nu cu cel de serviciu: tocmai RLS-ul si `user_id` sunt
 * dovada. Cu `createAdminClient` interogarea ar raspunde „da" pentru oricine.
 *
 * ⚠ Tiparul asta e scris pe loc in zeci de actiuni (`cargus.actions.ts` il are de patru ori,
 * `operatii.actions.ts` il numeste `detineMagazinul`, `aboutyou-retururi.actions.ts` il numeste
 * `guard`). Un ajutor comun pentru toate ar fi o lucrare de sine statatoare; aici se urmeaza
 * idiomul casei, si se scrie ca e repetat, ca urmatorul sa stie ce mosteneste.
 */
async function esteProprietarulMagazinului(cerinta: Cerinta, businessId: string): Promise<boolean> {
  const sesiune = await createClient();
  const { data: { user } } = await sesiune.auth.getUser();
  if (!user) return false;
  const { data } = await magazinulMeuSauNimic(sesiune, user.id, businessId, cerinta);
  return !!data;
}

// ─── Get shipping options ────────────────────────────────────────────────────

export async function getShippingOptions(
  businessId: string,
  destination: {
    county: string;
    city: string;
    /*
     * `weightKg` NU mai exista aici, si asta e intentionat.
     *
     * Era un numar de la browser din care iesea un pret care pleaca SEMNAT: se
     * cerea o cotatie pentru un kilogram si se comandau apoi cincisprezece la
     * acelasi pret. Greutatea se calculeaza acum exclusiv din cosul incarcat din
     * baza (`cartWeightKg`), pe amandoua drumurile — si intern, si international.
     * Scos din semnatura, nu doar ignorat: asa compilatorul enumera apelantii.
     */
    cod?: number;
    country?: string;  // EU ISO alpha-2 for international; absent or "RO" = domestic
    postCode?: string;
    /*
     * Liniile cosului: din ele ies greutatea, clasele si categoriile pe care se
     * coteaza.
     *
     * Datele fiecarui produs (greutate, clasa, categorie) se citesc din baza,
     * deci sunt autoritare. CARE produse sunt in cos NU e verificat nicaieri:
     * lista vine de la browser, iar pretul care iese pleaca semnat. Se poate cere
     * o cotatie cu un cos usor si se poate comanda apoi altceva; amprenta nu
     * leaga liniile (vezi `quote-token.ts`).
     *
     * Masurat 2026-08-03, cat costa asta azi: din cele 3 magazine care coteaza
     * live, doua (okxi, yulmis-sound) n-au NICIUN produs cu greutate completata,
     * deci acolo greutatea e mereu rezerva de 1 kg si o lista mincinoasa nu misca
     * nimic. Ramane tonel-beauty, cu 253 de produse cantarite si maximum 1 kg
     * bucata. Nelegat inca fiindca la comanda ar trebui reconstruit acelasi numar
     * din liniile finale (cu pachete desfacute si oferte acordate server-side),
     * iar o nepotrivire cinstita cade pe `max(suma ceruta, tarif implicit)` —
     * adica exact +18 pana la +45 de lei peste 0,00 pe „Ridicare personala", la 5
     * magazine publicate.
     */
    /* ⚠ `personalizare` sunt VALORILE, nu un pret — vezi `subtotalMaximDinCatalog`. */
    cart?: { productId: string; quantity: number; personalizare?: unknown }[];
    /** Valoarea marfii dupa promotii, de la client. Vezi avertismentul de la `ctx.subtotal`. */
    subtotal?: number;
    /**
     * Id-ul unei comenzi EXISTENTE, cand cotarea se face pentru ea („Recoteaza transportul").
     *
     * ⚠ NU E UN PRET, E O DOVADA. Plafonul din `subtotalMaximDinCatalog` recalculeaza
     * personalizarea din definitia de azi, pornind de la valorile brute — pe care o comanda deja
     * plasata nu le mai are (instantaneul ei pastreaza textele, nu valorile). Deci un fototapet de
     * 910 lei cadea inapoi pe cei 89 din catalog, iar coletul pleca asigurat la 89.
     *
     * Sumele le citeste SERVERUL din `orders.items`, si numai dintr-o comanda a magazinului cerut.
     */
    comanda?: string;
  },
): Promise<ShippingOptionSemnata[]> {
  /*
   * LIMITARE. Actiunea e publica (cumparatorul e anonim, deci ID-ul ei e in
   * bundle-ul fiecarui magazin) si fiecare apel poate declansa cereri catre
   * API-urile PLATITE ale curierilor, cu credentialele COMERCIANTULUI. Fara
   * plafon, o bucla de curl consuma cota lui la Sameday/FAN/DPD/Cargus/Woot si
   * ii poate opri livrarile reale. Plafon si pe IP, si pe magazin.
   */
  const ip = clientIpFromHeaders(await headers());
  if (!rateLimit(`shipQuote:${ip}`, 20, 60_000)) return [];

  // Service role: anonymous customers trigger this; courier secrets are read
  // server-side only and never returned to the client (only computed prices are).
  const supabase = createAdminClient();
  const { data: settings, error: eSettings } = await supabase
    .from("store_settings")
    .select("sameday_config, fan_courier_config, woot_config, dpd_config, cargus_config, colete_config, gls_config, pallex_config, ecolet_config, posta_config, innoship_config, packeta_config, smartship_config, shipo_config, fedex_config, ups_config, dhl_config, curiera_config, epacket_config, default_shipping_cost, shipping_zones, shipping_rules, vat_enabled, prices_include_vat, shipping_enabled")
    .eq("business_id", businessId)
    .single();

  /*
   * ⚠ CITIREA ASTA CADE PESTE CHECKOUT-UL INTREGII PLATFORME.
   *
   * `settings` lipsa inseamna zero optiuni de livrare, iar zero optiuni inseamna
   * un checkout in care nu se poate comanda. Pana acum `error` nu se citea deloc,
   * deci o coloana ceruta si inexistenta — o migratie neaplicata inaintea unui
   * deploy — ar fi oprit vanzarea in TOATE magazinele, in tacere deplina: nicio
   * eroare, nicio urma, doar o lista goala.
   *
   * Nu schimba ce se intoarce (tot lista goala, n-avem ce oferi fara zone), dar
   * de acum se aude.
   */
  if (eSettings) {
    await logError({
      action: "getShippingOptions.setari",
      message: `Setarile de livrare nu s-au putut citi, checkout-ul ramane FARA nicio optiune: ${eSettings.message}`,
      details: { businessId, code: eSettings.code },
      businessId,
      severity: "critical",
    });
  }

  if (!settings) return [];

  /*
   * ═══ ⚠ LIVRAREA STINSA INSEAMNA FARA CURIERI (14.09.2026) ═══
   *
   * Comutatorul „Livrare activata" din Setari se salva si se reincarca in formular, dar nu-l citea
   * NIMENI: nici cotarea asta, nici configul public, nici vreunul din cele doua checkout-uri.
   * Comerciantul il stingea, ecranul ii confirma ca e stins, si livrarea mergea mai departe.
   *
   * Hotararea proprietarului: stins inseamna chiar ce promite eticheta lui de pe ecran.
   *
   * ⚠ `=== true`, nu pe incredere. Coloana e `not null default true` in baza (masurat), deci
   * niciun magazin din cele existente nu se atinge; dar `updateShippingConfig` e „use server" si
   * tipul ei nu exista la rulare, deci in camp poate ajunge orice printr-o chemare directa.
   */
  if (settings.shipping_enabled !== true) return [];

  const zones = (settings.shipping_zones ?? {}) as Record<string, { enabled: boolean; price: number; auto_price?: boolean; label?: string; locker_price?: number; pudo?: boolean }>;
  const enabledZones = Object.entries(zones).filter(([, z]) => z.enabled);

  // No courier enabled in shipping_zones — nothing to show
  if (enabledZones.length === 0) return [];

  // Ridicate deasupra plafoanelor: de destinatie depinde CARE apel platit poate
  // pleca, deci si daca e ceva de plafonat. Vezi comentariul de mai jos.
  const iso2 = destination.country?.toUpperCase();
  const esteIntl = !!iso2 && iso2 !== "RO";

  /*
   * Plafoanele DURABILE se consuma abia AICI, si depasirea lor nu mai refuza.
   *
   * Doua lucruri erau gresite. (1) Se consumau INAINTE de citirea setarilor,
   * deci taiau si magazinele care ofera numai zone manuale — „Ridicare
   * personala", tarif fix — desi acelea nu ating niciun API platit si n-au deci
   * nicio cota de aparat. (2) La depasire se raspundea cu lista GOALA, iar
   * contorul pe magazin e COMUN tuturor cumparatorilor: ~10 IP-uri il goleau in
   * cateva secunde, si de acolo inainte cumparatorul REAL nu mai primea nicio
   * metoda de livrare si nu mai putea trimite comanda — fara niciun mesaj,
   * fiindca selectorul isi ascunde sectiunea cand lista e goala. Adica exact
   * capcana consemnata in `page.actions.ts`: plafonul pe magazin intors impotriva
   * comerciantului.
   *
   * Plafonul NU se sterge — el apara bani reali (cota de cotatii a
   * comerciantului la Sameday/FAN/DPD/Cargus/Woot). Peste el se raspunde cu
   * tarifele FIXE din `shipping_zones`, exact ca atunci cand API-ul curierului
   * cade, si nu mai pleaca niciun apel platit. Checkout-ul ramane functional,
   * atacatorul nu mai obtine nimic.
   */
  /*
   * ATENTIE la ramura internationala: ea NU se uita deloc la `auto_price`.
   * Cotatia DPD intl de mai jos pleaca ori de cate ori zona `dpd` e activa si
   * configurarea e completa, chiar daca pe zona comerciantul a pus „Pret fix".
   * Daca s-ar numara aici dupa aceeasi regula ca internul, un magazin cu DPD pe
   * tarif fix (si fara alt curier cu API) ar iesi cu `atingeApiPlatit === false`
   * — deci fara NICIUN plafon durabil — si totusi ar chema API-ul DPD la fiecare
   * cerere. Poarta se pune pe apelul care chiar pleaca, nu pe steagul din zona.
   */
  const atingeApiPlatit = esteIntl
    ? !!zones["dpd"]?.enabled
    : enabledZones.some(
        ([courierId, z]) => !FARA_API_DE_TARIF.has(courierId) && z.auto_price !== false,
      );
  let doarTarifeFixe = false;
  if (atingeApiPlatit) {
    const [limIp, limBiz] = await Promise.all([
      consumaLimita(`ship:ip:${ip}`, 60, 600),
      consumaLimita(`ship:biz:${businessId}`, 600, 600),
    ]);
    doarTarifeFixe = !limIp.permis || !limBiz.permis;
    if (!limBiz.permis) {
      await alertaPlafonMagazin(
        "getShippingOptions.plafonMagazin",
        businessId,
        "Plafonul de cotatii pe magazin e epuizat; se raspunde cu tarifele fixe din shipping_zones",
      );
    }
  }

  // Cart-derived shipping context (weight/classes/categories/quantity). Loaded once,
  // authoritative from the DB. Feeds both the domestic weight (below) and the rules
  // engine. When no cart is passed (legacy callers) everything stays as before.
  const rules = parseShippingRules(settings.shipping_rules);
  /*
   * Produsele cosului se incarca ori de cate ori exista un cos.
   *
   * Se incarcau doar cand magazinul avea reguli de transport sau DPD pe
   * kilograme — si in productie NICIUN magazin din 127 n-are vreuna dintre ele.
   * Deci `cartWeightKg` ramanea zero pe toate comenzile interne, iar cotatia
   * pleca pe rezerva de un kilogram: un cos de zece kilograme cerea curierului
   * tariful unuia singur, si comerciantul platea diferenta. Cantitatea nu atingea
   * deloc pretul livrarii.
   *
   * O interogare pe id-urile din cos, nu mai mult. Inainte greutatea venea
   * dintr-o harta cu TOT catalogul, trimisa in pagina de cos la fiecare afisare
   * — zeci de mii de randuri in HTML pentru un cos de doua linii.
   */
  /*
   * Regimul in care se cere TOT lotul de preturi de mai jos.
   *
   * `cod` e o suma trimisa de browser care intra direct in cererea catre curier
   * si din care iese comisionul de ramburs. Calculat o singura data aici si dus
   * in amprenta, ca pretul semnat sa spuna si in ce regim a fost cotat. Vezi
   * `QuoteOption.ramburs` pentru ce acopera si ce nu.
   */
  const esteRamburs = (Number(destination.cod) || 0) > 0;
  let cos = contextulCosului([], []);
  // Ridicat in afara blocului: pretul din catalog e nevoie si mai jos, ca sa
  // plafoneze subtotalul declarat de client in regulile de transport.
  let produseCotate: { id: string; shipping_class: string | null; category: string | null; weight_grams: number | null; price: number | null; page_sections: unknown }[] = [];
  if (destination.cart && destination.cart.length > 0) {
    const { data: cartProducts, error: eroareCos } = await supabase
      .from("products")
      .select("id, shipping_class, category, weight_grams, price, page_sections")
      .eq("business_id", businessId)
      .in("id", [...new Set(destination.cart.map((c) => c.productId))]);
    // O interogare cazuta inseamna greutate zero, adica tariful unui kilogram
    // pentru un colet de zece — tacut. Fiecare esec de curier de mai jos se
    // jurnalizeaza; asta se jurnaliza pana acum nicaieri.
    if (eroareCos) console.error("[shipping] cart weight lookup failed:", eroareCos.message);
    produseCotate = cartProducts ?? [];
    cos = contextulCosului(destination.cart, produseCotate);
  }
  const cartWeightKg = cos.weightKg;
  /*
   * ⚠ GREUTATEA CARE INTRA IN SEMNATURA, si care se compara la comanda.
   *
   * E cea BRUTA, nu `weight` de mai jos: rezerva de un kilogram e o alegere de cotare (un cos fara
   * greutati completate tot trebuie cotat cumva), pe cand aici trebuie sa stea numarul care se
   * poate reconstrui EXACT din liniile finale ale comenzii. Semnata rezerva, un magazin fara
   * greutati ar fi avut mereu 1000 de grame semnate si zero comandate, deci poarta n-ar fi aparat
   * nimic si ar fi parut ca apara.
   *
   * ⚠ SE SEMNEAZA IN GRAME, intregi: kilogramele cu trei zecimale se compara prost, iar catalogul
   * tine oricum grame.
   */
  const grameCotate = Math.round(cartWeightKg * 1000);

  // Greutatea cu care se cere pretul curierilor interni. Un kilogram ramane
  // rezerva pentru cosurile ale caror produse n-au greutate completata.
  // Reparatia NU e teoretica: 1408 produse active de pe 14 magazine sunt
  // cantarite, iar la magazinul care coteaza live prin Cargus si DPD sapte din
  // opt comenzi trecute ar fi primit alt pret decat cel de la un kilogram.
  const weight = cartWeightKg > 0 ? cartWeightKg : GREUTATE_REZERVA_KG;

  /*
   * ⚠ VALOAREA MARFII, PLAFONATA — ridicata aici fiindca de ea are nevoie si COTAREA,
   * nu doar regulile de transport.
   *
   * CE ERA GRESIT: suma asta se calcula abia jos, in `ctx`-ul regulilor (`if
   * (rules.length > 0)`), deci `buildDhlOptions` compunea `DateExpediere` fara
   * `valoareComanda`. Urmarea: ramura din `corpTarife` care trimite
   * `monetaryAmount[declaredValue]` nu se atingea NICIODATA din checkout, desi
   * comentariul ei spune limpede „valoarea declarata intra in cotare fiindca ea trage
   * suprataxele de valoare si asigurarea". La emitere, `corpExpediere` trimite si
   * valoarea, si serviciul de asigurare `II` (cand comerciantul l-a pornit), iar DHL
   * factureaza dupa catalogul lor romanesc „55.00 LEI or 1% of insured value, if
   * higher". CE SE RUPEA: pretul aratat cumparatorului in checkout — si scris apoi in
   * `dhl_cost` — era mai mic cu cel putin 55 de lei pe colet decat cel facturat.
   * Magazinul vindea transport in pierdere, tacut, pe fiecare comanda. Cele doua
   * corpuri pleaca dinadins din acelasi `DateExpediere` ca sa nu se poata departa;
   * campul lipsa le departa oricum.
   *
   * ⚠ E VALOAREA MARFII, NU TOTALUL COMENZII, si asta e hotararea. Transportul nu are
   * voie sa intre in suma din care iese pretul transportului: ar fi circular — pretul
   * cotat ar umfla suprataxa de valoare, care ar umfla pretul cotat. `destination.subtotal`
   * e chiar „goods value after promo" pe care il trimite `CourierSelector`
   * (`Math.max(0, goodsTotal - discountAmount)` din checkout, fara livrare), deci e
   * exact ce trebuie declarat: ce s-ar plati daca se pierde coletul.
   *
   * ⚠ Plafonarea ramane cea dinainte (`min(cerut, maxim din catalog)`) si acum conteaza
   * mai mult: suma vine de la browser, iar de azi ea nu mai misca doar regulile de
   * transport, ci si ce cerem curierului. Umflata, ar fi cumparat asigurare mai scumpa
   * pe banii comerciantului.
   *
   * ⚠ Fara linii de cos declarate plafonul e ZERO, deci nu se declara nicio valoare si
   * cotarea ramane exact cea de pana acum. Nu e o reparatie completa — la emitere
   * valoarea se ia din `order.total`, deci un asemenea apel ar cota tot sub factura —
   * dar in checkout nu se intampla: si `CheckoutForm`, si `OrderModal` trimit `cart`
   * odata cu `subtotal`. Ramane deschis doar pentru apelantii care ar trimite unul fara
   * celalalt, si acolo nu exista nimic care sa sustina suma.
   */
  /*
   * ⚠ CE S-A INCASAT DEJA PE COMANDA, cand se recoteaza una existenta. Vezi `comanda` din semnatura
   * si nota lunga din `subtotalMaximDinCatalog`: fara ea, o comanda personalizata isi pierde
   * valoarea la recotare — si la reguli, si la asigurare.
   */
  /*
   * ═══ ⚠ `comanda` CERE DOVADA DE PROPRIETAR, RESTUL COTARII NU ═══
   *
   * Cotarea e publica si anonima dinadins: cumparatorul trebuie sa vada preturile. Dar ramura de
   * mai jos face altceva decat toate celelalte: citeste `orders.items` cu ROL DE SERVICIU, adica
   * ocolind RLS, pentru un id de comanda venit de la apelant. Filtrul pe `business_id` opreste
   * traversarea intre magazine, dar nu si citirea unei comenzi a ACELUIASI magazin.
   *
   * ⚠ CE SE PUTEA AFLA, exact: pentru un produs pe care atacatorul il numeste in `cart` si care
   * mai exista in catalog, pretul unitar cel mai mare din acea comanda, si doar cand el DEPASESTE
   * plafonul din catalog (`Math.max(dinCatalog, dovedit)` ascunde restul). Nu nume, nu adresa, nu
   * totaluri. Se citeste indirect, prin pretul cotat si prin steagul de ramburs peste plafonul FAN.
   *
   * ⚠ SI DE CE E GRATUITA PENTRU CUMPARATORI. Masurat: `getShippingOptions` are DOI apelanti.
   * `CourierSelector` (randat de amandoua checkouturile) NU trimite `comanda` deloc; singurul care
   * il trimite e `OrderEditModal`, din panou, unde exista sesiune. Deci poarta asta nu atinge
   * niciun drum de cumparator.
   *
   * ⚠ SI NICI ADMINII NU PATIMESC: pagina comenzii isi rezolva magazinul cu `user_id = user.id` si
   * face `notFound()` altfel, fara exceptie de admin. Un administrator nici nu poate deschide
   * comanda altui comerciant, deci fluxul acela nu exista.
   */
  const potCitiComanda = destination.comanda ? await esteProprietarulMagazinului(citire("comenzi.editeaza"), businessId) : false;
  if (destination.comanda && !potCitiComanda) {
    /*
     * ⚠ NU SE OPRESTE COTAREA, SI NU SE TACE.
     *
     * O lista goala aici ar fi chiar capcana scrisa de doua ori in fisierul asta: selectorul isi
     * ascunde sectiunea cand lista e goala, deci cumparatorul ar ramane fara nicio metoda de
     * livrare si fara niciun mesaj. Se sare doar peste istoric, exact ca atunci cand `comanda` nu
     * e trimis deloc, si ramane o urma in jurnal.
     */
    await logError({
      action: "getShippingOptions.comandaFaraDrept",
      message: "Cotare cu `comanda` de la cineva care nu detine magazinul; istoricul comenzii NU se citeste.",
      details: { businessId, comanda: destination.comanda },
      businessId,
      severity: "warning",
    });
  }

  let istoric: Map<string, number> | undefined;
  if (destination.comanda && potCitiComanda) {
    const { data: veche } = await supabase
      .from("orders")
      .select("items")
      .eq("id", destination.comanda)
      .eq("business_id", businessId)
      .maybeSingle();
    const linii = Array.isArray(veche?.items) ? veche.items : [];
    istoric = new Map();
    for (const l of linii as { product_id?: unknown; price?: unknown }[]) {
      const id = typeof l?.product_id === "string" ? l.product_id : null;
      const pret = Number(l?.price);
      if (!id || !Number.isFinite(pret) || pret <= 0) continue;
      /* Aceeasi comanda poate avea doua linii ale aceluiasi produs; conteaza cea mai scumpa. */
      istoric.set(id, Math.max(istoric.get(id) ?? 0, pret));
    }
  }

  /*
   * ⚠ DOUA MARIMI, FIINDCA CELE DOUA SIGURANTE MERG IN DIRECTII OPUSE (14.09.2026).
   *
   * Pana azi exista una singura, si servea trei consumatori cu nevoi care se bat cap in cap:
   *
   *   * VALOAREA DECLARATA la curier (asigurarea, `valoareComanda` la DHL) si REGULILE de
   *     transport: acolo pericolul e UMFLAREA, deci plafonul din catalog e corect si ramane;
   *   * PODEAUA SUMEI DE RAMBURS: acolo pericolul e COBORAREA, si un plafon nu apara nimic.
   *
   * `min(ce zice browserul, ce sustine catalogul)` dat drept podea se lasa coborat de chiar
   * numarul din browser: `subtotal: 0.01` il duce la un ban. Iar plafonul din catalog se
   * socoteste din `destination.cart`, tot de la client, deci `cart` omis il duce la ZERO.
   *
   * ⚠ SI DE ACEEA DESPARTIREA ASTA NU E, SINGURA, O REPARATIE. Podeaua din catalog ramane
   * socotita din liniile declarate de client. Ce inchide gaura e semnarea sumei in token si
   * confruntarea ei, la comanda, cu marfa adevarata pe care serverul o stie abia atunci. Vezi
   * `signShippingQuote` si nota despre ramburs din `quote-token.ts`.
   */
  const podeaDinCatalog = subtotalMaximDinCatalog(destination.cart, produseCotate, istoric);
  const valoareMarfii = Math.min(
    Math.max(0, Number(destination.subtotal) || 0),
    podeaDinCatalog,
  );

  /*
   * ⚠ SUMA RAMBURSULUI PRIMESTE UN PRAG PUS DE SERVER (14.09.2026).
   *
   * `destination.cod` vine de la browser si intra DIRECT in cererea catre curier: din ea iese
   * comisionul de ramburs, deci ea misca un pret care pleaca apoi semnat. De aici incolo suma
   * din browser nu mai are voie sa fie citita de nicio ramura de curier; toate primesc
   * `rambursDeCotat`.
   *
   * Regula, masuratoarea si motivul pentru care e un PRAG si nu o inlocuire stau la
   * `pragulRambursului`. Nu se repeta aici: aici e "use server", deci o regula scoasa in
   * fisierul asta doar ca sa poata fi probata ar fi o usa noua catre browser.
   */
  const rambursDeCotat = pragulRambursului(destination.cod, podeaDinCatalog, esteRamburs);

  /*
   * ⚠ VALOAREA DECLARATA CURIERULUI ARE PODEA, NU PLAFON, si e chiar pe DOS fata de randul de
   * mai sus al lui `valoareMarfii`.
   *
   * La regulile de transport pericolul e UMFLAREA, deci acolo plafonul din catalog ramane. La
   * valoarea declarata la DHL pericolul e COBORAREA: din ea iese tariful (asigurarea lor e „55
   * lei sau 1% din valoarea asigurata, care e mai mare"), iar `subtotal: 0.01` scotea un tarif
   * mai mic, care pleca SEMNAT. La emitere insa pleaca valoarea adevarata, si DHL factureaza
   * dupa ea. Vezi `valoareaDeclarataLaCurier`.
   */
  const valoareDeclarata = valoareaDeclarataLaCurier(destination.subtotal, podeaDinCatalog);

  /*
   * ⚠ SUMA PLEACA SI SEMNATA, in bani, ca la comanda sa se poata confrunta cu marfa adevarata.
   *
   * In bani intregi, nu in lei cu virgula mobila: acelasi motiv ca la pretul din amprenta.
   */
  const rambursCotatBani = Math.max(0, Math.round(rambursDeCotat * 100));

  /*
   * ⚠ `let`, nu `const`: lista se REASEAZA o data, la filtrul de rezerve de dinaintea
   * semnarii (vezi „o rezerva la 0 lei nu pleaca semnata", mai jos).
   *
   * Reasezarea e sigura tocmai aici: `.then()`/`.catch()`-urile curierilor lenti mai pot
   * face `options.push` DUPA plafonul de timp, dar ele scriu atunci in vechiul tablou, pe
   * care nu-l mai citeste nimeni. Comportarea aia e deja descrisa la plafon si nu se schimba.
   */
  let options: ShippingOption[] = [];

  /*
   * ═══ ⚠ CURIERII CARE AU IESIT DINADINS DIN LISTA (14.09.2026) ═══
   *
   * FedEx, UPS si DHL fac `continue` pe comenzile cu ramburs, fiecare cu motivul lui scris pe larg
   * mai jos. Toti trei spun acelasi lucru: o optiune la tarif fix ar fi ALEASA de cumparator
   * (tariful fix e adesea cel mai mic din lista), comanda s-ar bloca in checkout ca „livrata prin
   * X", iar comerciantul ar afla abia la EMITERE ca AWB-ul nu se poate face deloc.
   *
   * ⚠ Dar bucla de rezerva de la plafonul de 25 de secunde parcurge `enabledZones` ORB si ii pune
   * inapoi, la pretul zonei, SEMNATI. Adica exact paguba de care se ferea autorul, produsa de
   * propria lui plasa de siguranta. Un `continue` nu lasa nicio urma in urma lui, deci iesirea
   * trebuie RETINUTA in clipa in care se intampla.
   */
  const iesitiDinLista = new Set<string>();

  // International (EU): only DPD international applies. Short-circuit here so the
  // domestic courier loop below stays completely unchanged for RO orders.
  if (esteIntl) {
    /*
     * Internationalul NU are tarif fix de rezerva, deci aici degradarea de mai
     * sus nu se aplica: pretul iese EXCLUSIV din apelul DPD si pleaca semnat, iar
     * a semna pretul zonei interne (18 lei) pentru un colet in Germania cotat
     * 95,84 il costa pe comerciant mai mult decat refuzul. Peste plafon se
     * raspunde tot cu lista goala.
     */
    if (doarTarifeFixe) return [];
    const eu = euCountryByIso2(iso2);
    const dpdCfg = settings.dpd_config as DpdConfig | null;
    const ready = !!(
      eu && destination.postCode && zones["dpd"]?.enabled &&
      dpdCfg?.enabled && dpdCfg.international_enabled && dpdCfg.username && dpdCfg.password && dpdCfg.client_id
    );
    if (!ready) return [];
    /*
     * Greutatea NU se ia de la client aici.
     *
     * Pretul international iese EXCLUSIV din ea, iar optiunea pleaca acum
     * semnata, deci pretul semnat ar fi fost pretul unei greutati declarate de
     * browser: se cerea o cotatie pentru un kilogram, se primea tokenul de
     * 95,84 lei si se comandau apoi cincisprezece kilograme la acelasi pret.
     * Amprenta leaga destinatia si suma, nu si datele din care a iesit suma.
     *
     * Cand exista un cos, greutatea vine din baza (`cartWeightKg`, incarcat mai
     * sus tocmai pentru asta). Asta repara si subestimarea sistematica: modalul
     * trimitea doar greutatea produsului principal, iar pagina de checkout o
     * uita pe cea a bump-urilor, desi amandoua le treceau in comanda.
     */
    // Fara comutator: internationalul cotea deja pe greutatea reala, fiindca
    // poarta veche incarca cosul ori de cate ori destinatia era straina. Pus
    // inapoi in fata lui, singurul magazin cu livrare in UE — care are 253 de
    // produse cantarite si a expediat un colet de 7,8 kg — ar fi cotat 1 kg.
    const greutateIntl = cartWeightKg > 0 ? cartWeightKg : 1;
    try {
      const quote = await calculateDpdIntlPrice(dpdCfg!, {
        countryId: eu!.dpdCountryId,
        postCode: destination.postCode!,
        weightKg: greutateIntl,
      });
      if (!quote) return [];
      /* ⚠ Regimul de TVA al magazinului, ca la intern (`tvaPeDeasupra` de mai jos se declara
         abia dupa iesirea asta). Pe regim net, fara net credibil nu se ofera optiunea. */
      const peNet = !!settings.vat_enabled && settings.prices_include_vat === false;
      const pretIntl = peNet ? quote.priceNoVat : quote.price;
      if (pretIntl == null) return [];
      // Semnata prin ACELASI ajutor ca optiunile interne: ramura asta iese din
      // functie inainte de pasul de la final, si tocmai de aceea pleca fara
      // token. Cu `semneazaOptiuni` in amandoua iesirile, o optiune nesemnata
      // nu mai poate scapa dintr-un `return` nou.
      /* ⚠ Si aici suma semnata, ca la iesirea de la final: ramura asta a mai plecat o data fara
         token deloc, deci e chiar locul unde o scapare se repeta cel mai usor. */
      return semneazaOptiuni(businessId, destination, esteRamburs, grameCotate, [{
        courier: "dpd",
        courierLabel: `DPD International (${eu!.name})`,
        deliveryType: "address" as const,
        price: pretIntl,
        estimatedDays: "3-6 zile",
      }], rambursCotatBani);
    } catch {
      return [];
    }
  }

  const promises: Promise<void>[] = [];
  /*
   * ⚠ Se declara AICI, nu in ramura FAN: patru din cele sase optiuni FAN se imping din
   * `.then()`/`.catch()`, deci nu exista in lista cand ramura se incheie. Marcarea se
   * face dupa `Promise.all`, unde sunt toate.
   */
  let fanRambursPestePlafon = false;

  /*
   * ═══ ⚠ REGIMUL DE TVA E AL MAGAZINULUI, NU AL CURIERULUI (13.09.2026) ═══
   *
   * Steagul asta statea in ramura FAN, si de aceea DOAR FAN il respecta. Ceilalti impingeau
   * pretul intors de furnizor asa cum vine, iar pe un magazin cu preturi FARA TVA
   * (`vat_enabled` adevarat SI `prices_include_vat` fals) transportul intra in `vatBase` si
   * `computeVat` ii mai adauga o data cota peste una deja inclusa. La FAN erau 31,17 facuti
   * 37,09; la ceilalti se intampla si azi.
   *
   * ⚠ CINE INTOARCE PRET CU TVA, masurat pe 13.09.2026, cu documentatia furnizorului acolo
   * unde exista: Cargus (`GrandTotal`), DPD intern (`price.total`), Woot (`final_total`),
   * Colete (`price.total`), eColet (`prices_gross`), Innoship (`rateTotalAmount`),
   * SmartShip (`cost`). Nedeterminabil static, fiindca atarna de contract: Shipo, UPS, DHL,
   * FedEx. Acolo nu se atinge nimic, si asta e scris in dreptul fiecaruia.
   *
   * ⚠ NETUL NU SE DEDUCE NICIODATA DIN BRUT. Cota magazinului nu e neaparat cota
   * curierului, iar comisionul de ramburs, inclus in cotatie, poate avea alt regim. Lipsa
   * netului se trateaza ca la FAN: se arunca, si `.catch`-ul ramurii cade pe tariful fix al
   * zonei. Un net inventat ar fi tot o suma gresita, doar tacuta.
   *
   * ⚠ `zone.price` NU se atinge nicaieri: e numarul scris de comerciant in Setari, deci e
   * deja in regimul magazinului.
   */
  const tvaPeDeasupra = !!settings.vat_enabled && settings.prices_include_vat === false;

  for (const [courierId, zone] of enabledZones) {
    // `doarTarifeFixe` trece fiecare curier pe ramura de pret manual de mai jos,
    // adica exact drumul pe care merg deja magazinele fara API configurat. Nu
    // exista o a doua implementare a rezervei, deci nu se poate desincroniza.
    const useAutoPrice = !doarTarifeFixe && zone.auto_price !== false; // default true

    if (courierId === "sameday") {
      const samedayConfig = settings.sameday_config as SamedayConfig | null;
      const hasApi = !!(samedayConfig?.enabled && samedayConfig.username && samedayConfig.pickup_point_id);

      if (hasApi && useAutoPrice) {
        // Home delivery and easybox run on different Sameday services (the
        // merchant's configured one vs LN LockerNextDay), so quote each.
        promises.push(
          estimateSamedayCost(samedayConfig!, {
            recipientCounty: destination.county,
            recipientCity: destination.city,
            weightKg: weight,
            cashOnDelivery: rambursDeCotat,
          })
            .then((r) => {
              const price = Math.round(r.amount * 100) / 100;
              const days = r.time <= 24 ? "1 zi lucratoare" : `${Math.ceil(r.time / 24)} zile lucratoare`;
              options.push({
                courier: "sameday",
                courierLabel: addrLabel(zone.label, "Livrare prin Sameday"),
                deliveryType: "address",
                price,
                estimatedDays: days,
              });
            })
            .catch((err) => {
              console.error("[shipping] Sameday estimate failed:", err.message);
              // Fallback to flat price
              options.push({
                courier: "sameday",
                courierLabel: addrLabel(zone.label, "Livrare prin Sameday"),
                deliveryType: "address",
                price: zone.price,
              });
            }),
        );
        /*
         * ═══ ⚠ EASYBOX-UL SE OFERA DOAR DACA CONTUL CHIAR IL ARE (15.09.2026) ═══
         *
         * Pana azi optiunea „Sameday EasyBox" se punea in lista neconditionat, iar daca
         * cotarea pica se cadea pe tariful fix al zonei. Deci un cont FARA serviciu de dulap
         * ii arata cumparatorului o livrare in easybox pe care comerciantul n-o poate emite:
         * omul alegea, platea, si abia la fereastra de AWB se afla ca nu se poate. De azi
         * emiterea chiar refuza in cazul asta, deci lista TREBUIE sa nu mai promita.
         *
         * ⚠ VERIFICAREA STA IN LANT, NU INAINTEA LUI. Scrisa ca `await` in bucla, ar fi
         * intarziat cotarea TUTUROR curierilor cu un drum dus-intors la Sameday, o data pe
         * proces. Asa, ramane paralela cu restul.
         *
         * ⚠ Si nu costa o cerere in plus: `getSamedayLockerServiceId` se tine minte pe
         * proces, iar cotarea la dulap il chema oricum, doar mai tarziu.
         */
        promises.push(
          getSamedayLockerServiceId(samedayConfig!)
            .catch(() => null)
            .then((idEasybox) => {
              /* Contul nu are dulapuri: nu se pune NIMIC in lista, nici macar tariful fix. */
              if (idEasybox === null) return undefined;
              return estimateSamedayCost(samedayConfig!, {
                recipientCounty: destination.county,
                recipientCity: destination.city,
                weightKg: weight,
                cashOnDelivery: rambursDeCotat,
                useLockerService: true,
              })
                .then((r) => {
                  const price = Math.round(r.amount * 100) / 100;
                  const days = r.time <= 24 ? "1 zi lucratoare" : `${Math.ceil(r.time / 24)} zile lucratoare`;
                  options.push({
                    courier: "sameday",
                    courierLabel: lockerLabel(zone.label, "Sameday EasyBox (locker)"),
                    deliveryType: "locker",
                    price,
                    estimatedDays: days,
                  });
                })
                .catch((err) => {
                  /* Contul ARE dulapuri, dar cotarea a picat: aici tariful fix e cinstit. */
                  console.error("[shipping] Sameday easybox estimate failed:", err.message);
                  options.push({
                    courier: "sameday",
                    courierLabel: lockerLabel(zone.label, "Sameday EasyBox (locker)"),
                    deliveryType: "locker",
                    price: zone.price,
                  });
                });
            }),
        );

        /*
         * ═══ A DOUA RETEA DE PUNCTE: PUDO (Sameday Point) ═══
         *
         * Tejghele in magazine partenere, nu dulapuri: alt nomenclator (6.706 puncte fata de
         * 7.021 lockere, masurat pe contul de productie), alt camp pe AWB (`oohLastMile`) si ALT
         * SERVICIU (`PP`), cerut separat la Sameday pe contract.
         *
         * ⚠ Aceeasi paza ca la easybox, si din acelasi motiv: nu se ofera ce emiterea refuza.
         *
         * ⚠ SI POARTA `samedayPointNet`, care intra in planul SEMNAT. Fara el, cineva putea lua
         * tokenul optiunii de easybox si plasa comanda cu un punct PUDO semnat cinstit; reteaua
         * fisei nu s-ar fi confruntat cu nimic, iar diferenta de tarif ar fi platit-o
         * comerciantul. ⚠ Optiunea de easybox NU poarta campul, si asta nu e o scapare: lasat
         * gol acolo, amprenta ei ramane identica cu ce se semna ieri. Vezi `amprentaPlanului`.
         */
        /* ⚠ Si numai cand comerciantul nu l-a scos din Setari > Livrare (`pudo: false`, 25.10.2026):
           unii vor doar easybox, fiindca la punctele din magazine coletul sta altfel. */
        if (aratiSamedayPoint(zone)) promises.push(
          getSamedayPudoServiceId(samedayConfig!)
            .catch(() => null)
            .then((idPudo) => {
              if (idPudo === null) return undefined;
              return estimateSamedayCost(samedayConfig!, {
                recipientCounty: destination.county,
                recipientCity: destination.city,
                weightKg: weight,
                cashOnDelivery: rambursDeCotat,
                retea: "pudo",
                useLockerService: true,
              })
                .then((r) => {
                  const price = Math.round(r.amount * 100) / 100;
                  const days = r.time <= 24 ? "1 zi lucratoare" : `${Math.ceil(r.time / 24)} zile lucratoare`;
                  options.push({
                    courier: "sameday",
                    courierLabel: lockerLabel(zone.label, "Sameday Point (ridicare din magazin)"),
                    deliveryType: "locker",
                    price,
                    estimatedDays: days,
                    samedayPointNet: "pudo",
                  });
                })
                .catch((err) => {
                  console.error("[shipping] Sameday PUDO estimate failed:", err.message);
                  options.push({
                    courier: "sameday",
                    courierLabel: lockerLabel(zone.label, "Sameday Point (ridicare din magazin)"),
                    deliveryType: "locker",
                    price: zone.price,
                    samedayPointNet: "pudo",
                  });
                });
            }),
        );
      } else {
        // Manual price or no API config
        options.push({
          courier: "sameday",
          courierLabel: addrLabel(zone.label, "Livrare prin Sameday"),
          deliveryType: "address",
          price: zone.price,
        });
        // Offer locker option only if API is configured (lockers need API)
        if (hasApi) {
          options.push({
            courier: "sameday",
            courierLabel: lockerLabel(zone.label, "Sameday EasyBox (locker)"),
            deliveryType: "locker",
            price: zone.price,
          });
        }
      }
    } else if (courierId === "fan-courier") {
      const fanConfig = settings.fan_courier_config as FanCourierConfig | null;
      const hasApi = !!(fanConfig?.enabled && fanConfig.username && fanConfig.client_id);
      /*
       * ⚠ ACELASI PRAG CA LA CEILALTI, si numele ramane `codAmount` dinadins: el e folosit in
       * sase locuri din ramura FAN si e fixat de doua probe. Schimbata doar SURSA, niciunul din
       * ele nu se misca.
       *
       * ⚠ Si nu schimba nimic pentru un cumparator cinstit. La FAN pretul comuta pe un boolean
       * (`codAmount > 0`), iar pragul nu poate face un numar pozitiv sa devina zero. Singurul loc
       * unde valoarea chiar conteaza e `fanRambursPestePlafon`, si acolo devine mai adevarata:
       * cine subdeclara ca sa para sub plafonul de 10.000 nu mai pacaleste afisarea.
       */
      const codAmount = rambursDeCotat;
      /*
       * ⚠ PLAFONUL DE RAMBURS NU SCOATE OPTIUNEA DIN LISTA. Se SPUNE, nu se ascunde.
       *
       * `info.cod` are maximum 10.000 la FAN (pag. 12), iar `createFanCourierAwb`
       * refuza peste. Pus insa ca POARTA pe optiune, inchidea amandoua ramurile de mai
       * jos deodata, si atunci pe un magazin care are FAN ca singura zona activa
       * `options` iesea GOL: `getShippingOptions` intoarce `[]`, `CourierSelector`
       * intoarce `null`, iar sectiunea de livrare DISPARE din pagina, fara niciun mesaj.
       * Cumparatorul nu mai putea trimite comanda deloc, si nu avea de unde sa afle de ce.
       *
       * ⚠ E chiar capcana consemnata mai sus, la plafonul durabil: „la depasire se
       * raspundea cu lista GOALA ... cumparatorul REAL nu mai primea nicio metoda de
       * livrare". Acolo s-a reparat prin cadere pe tarifele fixe; aici reintrase pe alt drum.
       *
       * ⚠ SI NU SE FILTREAZA METODELE DE PLATA, desi ar parea leacul evident: masurat pe
       * productie, toate cele TREI magazine cu FAN au rambursul ca SINGURA metoda, deci
       * scoaterea lui le-ar lasa cu zero metode, adica exact aceeasi fundatura mutata.
       */
      fanRambursPestePlafon = hasApi && codAmount > FAN_MAX_COD;

      /*
       * ⚠ TARIFUL FAN VINE CU TVA. Pretul optiunii trebuie sa fie in ACELASI
       * regim ca preturile magazinului, fiindca pleaca mai departe in `vatBase`.
       *
       * Raspunsul FAN e explicit (pag. 31): `costNoVAT: 26.19` + `vat: 4.98` =
       * `total: 31.17`. Codul lua doar `total`. Intr-un magazin care afiseaza
       * preturi FARA TVA, transportul intra apoi in baza de TVA si `computeVat`
       * mai adauga o cota peste una deja platita: cumparatorul platea 37,09 in
       * loc de 31,17, la fiecare comanda, si nu se vedea nicaieri.
       *
       * Magazinele cu preturi CU TVA nu erau atinse (`vatAddOn` e 0 acolo), deci
       * regula e strict pe regim, nu peste tot.
       *
       * Cand magazinul e pe regim NET si FAN nu trimite `costNoVAT`, nu se
       * deduce nimic: se arunca, si abia atunci rezerva pe pretul fix al zonei
       * isi face treaba. Un net inventat ar fi tot o suma gresita, doar tacuta.
       */
      /*
       * ⚠ ACELEASI DATE LA COTARE SI LA EMITERE.
       *
       * Cotarea cerea pretul pentru un colet fara dimensiuni si fara optiuni,
       * iar AWB-ul pleca apoi cu dimensiunile coletului si cu V (FANbox) sau X
       * (ePOD). Amandoua intra in tarif, dimensiunile prin greutatea volumetrica,
       * optiunile prin `optionsCost`, deci clientul vedea un pret si curierul
       * factura altul. Acum se trimit de aici, din aceeasi configurare din care
       * le ia si emiterea.
       */
      const coletul = coletImplicit(fanConfig ?? ({} as FanCourierConfig));
      const dimensiuni = coletul
        ? { lengthCm: coletul.length, widthCm: coletul.width, heightCm: coletul.height }
        : {};

      /*
       * ⚠ FANBOX SE OFERA DOAR PENTRU UN COLET CARE CHIAR INCAPE.
       *
       * Pana azi se verifica doar greutatea, iar comparatia cu compartimentul traia numai
       * la emitere. De cand dimensiunile sunt obligatorii, comerciantul isi seteaza cutia
       * obisnuita in Setari; daca aceea e 60x40x40, cotarea impingea mai departe optiunea
       * „FANbox (locker)", clientul o alegea si PLATEA, iar emiterea o refuza apoi cu
       * „coletul depaseste compartimentul". Comanda platita, curierul promis imposibil.
       *
       * ⚠ Aceeasi comparatie ca la emitere, chemata din acelasi loc (`incapeInFanbox`):
       * doua copii ale unei reguli de gabarit se despart la prima corectura.
       *
       * ⚠ Cand magazinul NU are colet configurat, optiunea ramane ca pana acum: nu stim
       * cutia, deci n-avem ce masura, si nu se inventeaza un refuz.
       *
       * ⚠ Se calculeaza AICI, sub `coletul`, nu sus langa `hasApi`: altfel ar citi o
       * variabila nedeclarata inca. Se foloseste abia in cele doua ramuri de mai jos.
       */
      const fanboxAllowed = hasApi
        && weight <= FANBOX_MAX_WEIGHT_KG
        && (!coletul || incapeInFanbox(coletul));

      /*
       * ⚠ PAYPOINT ARE LIMITE PROPRII, MAI STRANSE: 10 kg si 60x90x60 cm (pag. 28).
       *
       * Nu se imprumuta de la FANbox. Un colet de 20 kg trece de FANbox si NU trece pe
       * aici, iar oferit totusi, cumparatorul ar alege PayPoint, ar PLATI, si abia
       * emiterea l-ar refuza. Aceeasi lectie ca la compartimentul FANbox, cu aceleasi
       * functii chemate din acelasi loc, ca sa nu existe doua reguli de gabarit.
       */
      const paypointAllowed = hasApi
        && weight <= PAYPOINT_MAX_WEIGHT_KG
        && (!coletul || incapeInPayPoint(coletul));

      /*
       * ⚠ OFICIUL FAN N-ARE LIMITE PROPRII, si asta nu e o scapare.
       *
       * Documentatia (pag. 29) ii da serviciul Standard/Cont Colector, adica exact cel de
       * la domiciliu, si nicio restrictie de gabarit sau greutate. Singura deosebire e
       * optiunea `D`, care muta destinatia. Deci orice colet care poate pleca acasa poate
       * pleca si la oficiu.
       */
      const reteleDePuncte: TipPunctFan[] = hasApi
        ? [
            ...(fanboxAllowed ? (["fanbox"] as const) : []),
            ...(paypointAllowed ? (["paypoint"] as const) : []),
            "office" as const,
          ]
        : [];

      /** Numele implicit al optiunii, cand comerciantul n-a pus unul al lui pe zona. */
      const ETICHETA_RETEA: Record<TipPunctFan, string> = {
        fanbox: "FAN Courier FANbox (locker)",
        paypoint: "FAN Courier PayPoint",
        office: "Ridicare din oficiu FAN Courier",
      };
      /*
       * ⚠ Sufixul urmeaza RETEAUA, nu cuvantul „locker".
       *
       * `lockerLabel` adauga mereu „(locker)" peste eticheta comerciantului, si pentru un
       * PayPoint sau un ghiseu aia e pur si simplu neadevarat: omul ar cauta un dulap.
       * Aceeasi hotarare ca substantivele din `CourierSelector`.
       */
      const SUFIX_RETEA: Record<TipPunctFan, string> = {
        fanbox: "locker",
        paypoint: "PayPoint",
        office: "oficiu FAN",
      };
      const optiunePunctFan = (tip: TipPunctFan, price: number): ShippingOption => {
        const custom = (zone.label ?? "").trim();
        return {
          courier: "fan-courier",
          courierLabel: custom ? `${custom} (${SUFIX_RETEA[tip]})` : ETICHETA_RETEA[tip],
          deliveryType: "locker",
          price,
          /* ⚠ Fara asta, cele trei optiuni au aceeasi cheie in `CourierSelector` si se
             prabusesc una peste alta: cumparatorul ar vedea una singura. */
          fanPointType: tip,
        };
      };

      /* ⚠ `tvaPeDeasupra` s-a mutat deasupra buclei: acum il folosesc sapte curieri, nu doar
         FAN. Vezi nota de acolo. */
      const pretFan = (t: TarifFan): number => {
        if (!tvaPeDeasupra) return Math.round(t.total * 100) / 100;
        if (t.costNoVAT === null) {
          throw new Error("FAN Courier tariff: lipseste `costNoVAT`, iar magazinul adauga TVA peste preturi");
        }
        return Math.round(t.costNoVAT * 100) / 100;
      };

      if (hasApi && useAutoPrice) {
        // Address and FANbox are different FAN services with different tariffs,
        // so each option gets its own estimate (COD maps to the Cont Colector
        // variant of each — that is also what the AWB will be created with).
        promises.push(
          estimateFanCourierCost(fanConfig!, {
            recipientCounty: destination.county,
            recipientLocality: destination.city,
            weightKg: weight,
            service: codAmount > 0 ? "Cont Colector" : "Standard",
            ...dimensiuni,
            options: fanConfig?.epod ? ["X"] : [],
          })
            .then((r) => {
              options.push({
                courier: "fan-courier",
                courierLabel: addrLabel(zone.label, "Livrare prin FAN Courier"),
                deliveryType: "address",
                price: pretFan(r),
              });
            })
            .catch((err) => {
              console.error("[shipping] FanCourier estimate failed:", err.message);
              options.push({
                courier: "fan-courier",
                courierLabel: addrLabel(zone.label, "Livrare prin FAN Courier"),
                deliveryType: "address",
                price: zone.price,
              });
            }),
        );
        /*
         * ⚠ CELE TREI RETELE PE ACELASI DRUM, NU TREI BLOCURI COPIATE.
         *
         * Fiecare e un SERVICIU DIFERIT la FAN, cu tarif propriu, deci fiecare isi cere
         * propria cotatie: FANbox (27/28), CollectPoint pentru PayPoint (19/20) si
         * Standard cu optiunea `D` pentru oficiu.
         *
         * ⚠ Serviciul si optiunea vin din `serviciulPunctuluiFan` si `optiuneaPunctuluiFan`,
         * ACELEASI functii pe care le cheama si emiterea. Scrise de mana si aici, si acolo,
         * s-ar desparti la prima corectura, iar atunci pretul aratat si coletul emis ar fi
         * ale unor servicii diferite. E chiar lectia inchisa mai sus la dimensiuni.
         */
        for (const tip of reteleDePuncte) {
          promises.push(
            estimateFanCourierCost(fanConfig!, {
              recipientCounty: destination.county,
              recipientLocality: destination.city,
              weightKg: weight,
              service: serviciulPunctuluiFan(tip, codAmount > 0),
              ...dimensiuni,
              /* ⚠ Optiunea e OBLIGATORIE si la cotare, nu doar la emitere: are cost propriu
                 (`optionsCost`, pag. 31), deci fara ea cele doua cereri pornesc diferit. */
              options: [optiuneaPunctuluiFan(tip)],
            })
              .then((r) => {
                options.push(optiunePunctFan(tip, pretFan(r)));
              })
              .catch((err) => {
                console.error(`[shipping] FanCourier ${tip} estimate failed:`, err.message);
                options.push(optiunePunctFan(tip, zone.price));
              }),
          );
        }
      } else {
        /*
         * ⚠ REZERVA PE TARIFUL ZONEI E NECONDITIONATA, ca inainte de plafon.
         *
         * Aici ajung si magazinele fara cotare automata, si cele cu integrarea stinsa,
         * si cosurile peste plafonul de ramburs. Niciunul nu are voie sa ramana fara
         * nicio optiune: peste plafon optiunea pleaca marcata `rambursIndisponibil`,
         * iar cumparatorul citeste de ce, in loc sa vada sectiunea disparuta.
         */
        options.push({
          courier: "fan-courier",
          courierLabel: addrLabel(zone.label, "Livrare prin FAN Courier"),
          deliveryType: "address",
          price: zone.price,
        });
        /* Aceleasi trei retele, pe tariful fix al zonei. Lista trebuie sa arate la fel
           indiferent daca cotarea automata e pornita sau nu. */
        for (const tip of reteleDePuncte) {
          options.push(optiunePunctFan(tip, zone.price));
        }
      }
    } else if (courierId === "pickup") {
      options.push({
        courier: "pickup",
        courierLabel: zone.label || "Ridicare personala",
        deliveryType: "address",
        price: 0,
      });
    } else if (courierId === "woot") {
      const wootConfig = settings.woot_config as WootConfig | null;
      const hasApi = !!(wootConfig?.enabled && wootConfig.public_key && wootConfig.secret_key && wootConfig.sender?.city_id);
      const flat = (): ShippingOption => ({
        courier: "woot",
        courierLabel: zone.label || COURIER_LABELS.woot,
        deliveryType: "address",
        price: zone.price,
      });

      if (hasApi && useAutoPrice) {
        // Woot is a broker: fetch the live courier offers so the customer picks one.
        promises.push(
          buildWootOptions(wootConfig!, destination, weight, rambursDeCotat, zone.label, tvaPeDeasupra)
            .then((wootOpts) => {
              if (wootOpts.length > 0) options.push(...wootOpts);
              else options.push(flat()); // locality not matched / no offers
            })
            .catch((err) => {
              console.error("[shipping] Woot estimate failed:", err.message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }
    } else if (courierId === "dpd") {
      const dpdCfg = settings.dpd_config as DpdConfig | null;
      const hasApi = !!(dpdCfg?.enabled && dpdCfg.username && dpdCfg.client_id);
      const pushBoth = (price: number, pretPunct: number = price) => {
        options.push({
          courier: "dpd",
          courierLabel: addrLabel(zone.label, "Livrare prin DPD"),
          deliveryType: "address",
          price,
        });
        if (hasApi) {
          options.push({
            courier: "dpd",
            courierLabel: lockerLabel(zone.label, "DPD punct de ridicare (locker)"),
            deliveryType: "locker",
            price: pretPunct,
          });
        }
      };

      if (hasApi && useAutoPrice) {
        // Live quote with the COD premium baked in when the order is ramburs.
        /*
         * ⚠ La adresa AWB-ul poate purta OBPD, la punct de ridicare niciodata (`obpdPentru`).
         * Cand OBPD chiar se aplica, punctul se coteaza separat; altfel e acelasi pret si o
         * singura cerere.
         */
        const cuObpd = !!(dpdCfg!.open_before_delivery && rambursDeCotat > 0);
        const cotatie = (laPunct: boolean) => calculateDpdDomesticPrice(dpdCfg!, {
          city: destination.city,
          county: destination.county,
          weightKg: weight,
          cod: rambursDeCotat,
          declaredValue: valoareDeclarata,
          laPunct,
        });
        promises.push(
          Promise.all([cotatie(false), cuObpd ? cotatie(true) : null])
            .then(([q, qPunct]) => {
              /* ⚠ Pe regim net se cere `priceNoVat`; lipsa lui inseamna „nu stim netul", si
                 atunci se cade pe tariful fix al zonei, care e deja in regimul magazinului. */
              const alege = (x: typeof q) => (x ? (tvaPeDeasupra ? x.priceNoVat : x.price) : null);
              const cotat = alege(q) ?? zone.price;
              pushBoth(cotat, cuObpd ? (alege(qPunct) ?? cotat) : cotat);
            })
            .catch((err) => {
              console.error("[shipping] DPD estimate failed:", err.message);
              pushBoth(zone.price);
            }),
        );
      } else {
        pushBoth(zone.price);
      }
    } else if (courierId === "cargus") {
      const cargusCfg = settings.cargus_config as CargusConfig | null;
      const hasApi = !!(cargusCfg?.enabled && cargusCfg.username && cargusCfg.subscription_key && cargusCfg.location_id);
      const laAdresa = (price: number): void => {
        options.push({
          courier: "cargus",
          courierLabel: addrLabel(zone.label, "Livrare prin Cargus"),
          deliveryType: "address",
          price,
        });
      };
      const laPunct = (price: number): void => {
        options.push({
          courier: "cargus",
          courierLabel: lockerLabel(zone.label, "Cargus Ship & Go (punct)"),
          deliveryType: "locker",
          price,
        });
      };

      if (hasApi && useAutoPrice) {
        /* ⚠ Pe regim net se cere `priceNoVat` (`Subtotal`, verificat cu `Tax`); lipsa lui
           inseamna „nu stim netul", deci tariful fix al zonei. */
        const dinCota = (q: { price: number; priceNoVat: number | null } | null) =>
          (q ? (tvaPeDeasupra ? q.priceNoVat : q.price) : null) ?? zone.price;

        // Live quote with the COD fee baked in when the order is ramburs.
        promises.push(
          calculateCargusPrice(cargusCfg!, {
            county: destination.county,
            city: destination.city,
            weightKg: weight,
            cod: rambursDeCotat,
          })
            .then((q) => laAdresa(dinCota(q)))
            .catch((err) => {
              console.error("[shipping] Cargus estimate failed:", err.message);
              laAdresa(zone.price);
            }),
        );

        /*
         * ═══ ⚠ SHIP & GO SE COTEAZA PE SERVICIUL LUI, NU PE AL LIVRARII LA ADRESA ═══
         *
         * Pana azi amandoua optiunile primeau ACELASI pret, cotat pe serviciul ales dupa
         * greutate (34/35/50). Dar livrarea in punct pleaca pe serviciul 38, care are tariful
         * LUI: aceeasi comanda cota 34 si emitea 38. Deci cumparatorul platea un transport,
         * iar comerciantului i se factura altul, si diferenta o ducea el.
         *
         * ⚠ E a doua cerere catre ei pe cotare, si asta se plateste. Dar alternativa nu e
         * „o cerere mai putin", ci „un pret care nu e al expedierii", si aia costa mai mult.
         */
        promises.push(
          calculateCargusPrice(cargusCfg!, {
            county: destination.county,
            city: destination.city,
            weightKg: weight,
            cod: rambursDeCotat,
            pudo: true,
          })
            .then((q) => laPunct(dinCota(q)))
            .catch((err) => {
              console.error("[shipping] Cargus Ship & Go estimate failed:", err.message);
              laPunct(zone.price);
            }),
        );
      } else {
        laAdresa(zone.price);
        /* Fara API nu se pot alege puncte, deci nici oferi. */
        if (hasApi) laPunct(zone.price);
      }
    } else if (courierId === "colete") {
      const coConfig = settings.colete_config as COConfig | null;
      const hasApi = !!(coConfig?.enabled && coConfig.client_id && coConfig.client_secret && coConfig.sender?.city);
      const flat = (): ShippingOption => ({
        courier: "colete",
        courierLabel: zone.label || COURIER_LABELS.colete,
        deliveryType: "address",
        price: zone.price,
      });

      if (hasApi && useAutoPrice) {
        // Colete Online is a broker: fetch the live courier offers so the customer picks one.
        promises.push(
          buildColeteOptions(coConfig!, destination, weight, rambursDeCotat, zone.label, tvaPeDeasupra)
            .then((coOpts) => {
              if (coOpts.length > 0) options.push(...coOpts);
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] Colete Online estimate failed:", err.message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }
    } else if (courierId === "ecolet") {
      const ecoletCfg = settings.ecolet_config as EcoletConfig | null;
      /*
       * ⚠ `hasApi` cere si `expeditor.locality_id`: fara el corpul cererii e
       * incomplet, `reload-form` respinge TOT lotul, ramura cade pe `flat()` prin
       * `catch` — iar comerciantul vede un pret si crede ca „merge". Aceeasi
       * capcana ca la Woot, unde conditia cere `sender.city_id`.
       */
      const hasApi = !!(
        ecoletCfg?.enabled && ecoletCfg.api_token && Number(ecoletCfg.expeditor?.locality_id) > 0
      );
      const flat = (): ShippingOption => ({
        courier: "ecolet",
        courierLabel: zone.label || COURIER_LABELS.ecolet,
        deliveryType: "address",
        price: zone.price,
      });

      if (hasApi && useAutoPrice) {
        /* Broker: se aduc ofertele vii, ca sa aleaga cumparatorul. */
        promises.push(
          buildEcoletOptions(ecoletCfg!, destination, weight, rambursDeCotat, zone.label, tvaPeDeasupra)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              else options.push(flat()); // localitate nepotrivita / zero oferte
            })
            .catch((err) => {
              console.error("[shipping] eColet estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }
    } else if (courierId === "gls") {
      /*
       * ⚠ GLS NU COTEAZA. MyGLS n-are metoda de tarif, deci pretul e cel din
       * `shipping_zones` si nu se cheama nimeni — de aia ramura asta e SINCRONA,
       * fara nimic impins in `promises`.
       *
       * ⚠ Si nu face `return`: optiunile trebuie doar impinse in `options`, ca sa
       * ajunga la semnarea unica de la sfarsitul functiei. O ramura care iese
       * singura a mai plecat o data fara simbol, iar comenzile au cazut atunci pe
       * transportul implicit in loc de cel cotat.
       */
      options.push({
        courier: "gls",
        courierLabel: addrLabel(zone.label, "Livrare prin GLS"),
        deliveryType: "address",
        price: zone.price,
      });

      /*
       * Livrarea la punct se ofera doar daca GLS e chiar conectat.
       *
       * Lista de puncte vine dintr-un fisier public, deci s-ar putea arata si
       * fara datele de acces — dar atunci comerciantul n-ar avea cu ce emite
       * AWB-ul, iar `parcelShopId` ales de client n-ar avea unde sa ajunga.
       * Aceeasi regula de „configurat" ca in panoul comenzii.
       */
      const glsCfg = settings.gls_config as GlsConfig | null;
      if (glsCfg?.enabled && glsCfg.username && glsCfg.client_number) {
        options.push({
          courier: "gls",
          courierLabel: lockerLabel(zone.label, "GLS ParcelShop (punct)"),
          deliveryType: "locker",
          price: zone.price,
        });
      }
    } else if (courierId === "pallex") {
      /*
       * ⚠ PALL-EX NU COTEAZA, si nici n-ar avea cum.
       *
       * API-ul ClientPlus (OpenAPI 1.0.5) n-are nicio metoda de tarif: cele noua
       * endpointuri sunt partide, borderouri, documente si statusuri. Pretul vine
       * dintr-un contract negociat pe volum, nu dintr-o grila publica — de aia
       * ramura asta e SINCRONA, fara nimic impins in `promises`, si de aia
       * `pallex` e in `FARA_API_DE_TARIF`.
       *
       * ⚠ Si nu face `return`: optiunile trebuie doar impinse in `options`, ca sa
       * ajunga la semnarea unica de la sfarsitul functiei. O ramura care iese
       * singura a mai plecat o data fara simbol, iar comenzile au cazut atunci pe
       * transportul implicit in loc de cel cotat.
       *
       * ⚠ NUMAI livrare la adresa. Pall-Ex duce paleti, nu colete: nu are lockere,
       * nu are puncte de ridicare, si de aceea nu apare in `CURIERI_CU_LOCKERE`.
       */
      options.push({
        courier: "pallex",
        courierLabel: addrLabel(zone.label, "Livrare paletizata Pall-Ex"),
        deliveryType: "address",
        price: zone.price,
      });
    } else if (courierId === "posta") {
      /*
       * ⚠ POSTA NU COTEAZA, si nici n-ar avea de unde.
       *
       * API-ul lor are sapte metode si niciuna nu e de tarif: preturile postale
       * vin din contract. De aia ramura asta e SINCRONA, fara nimic impins in
       * `promises`, si de aia `posta` e in `FARA_API_DE_TARIF`.
       *
       * ⚠ Si nu face `return`: optiunile trebuie doar impinse in `options`, ca sa
       * ajunga la semnarea unica de la sfarsitul functiei. O ramura care iese
       * singura a mai plecat o data fara simbol, iar comenzile au cazut atunci pe
       * transportul implicit in loc de cel cotat.
       */
      options.push({
        courier: "posta",
        courierLabel: addrLabel(zone.label, "Livrare prin Poșta Română"),
        deliveryType: "address",
        price: zone.price,
      });

      /*
       * ⚠ POST-RESTANT: livrarea la oficiu, de unde o ridica destinatarul.
       *
       * E primul transportator la care „ridicarea dintr-un punct" nu e o retea de
       * lockere, ci un SERVICIU al AWB-ului (`postRestant` + `idOficiuPR`). Pentru
       * checkout arata la fel, deci merge pe acelasi drum ca lockerele: alegerea
       * ajunge in `shipping_address.locker_id` si de acolo in `idOficiuPR`.
       *
       * Se ofera doar daca Posta e chiar conectata SI comerciantul a pornit-o:
       * lista de oficii se cere cu credentialele lui, iar fara ele n-ar avea nici
       * ce arata, nici cu ce emite AWB-ul mai tarziu.
       */
      const postaCfg = settings.posta_config as PostaConfig | null;
      if (postaGata(postaCfg) && postaCfg.post_restant) {
        options.push({
          courier: "posta",
          courierLabel: lockerLabel(zone.label, "Ridicare de la oficiu poștal"),
          deliveryType: "locker",
          price: zone.price,
        });
      }
    } else if (courierId === "packeta") {
      /*
       * ⚠ PACKETA NU COTEAZA, si nici n-ar avea cum.
       *
       * Lista lor de metode e completa (24) si n-are niciuna de tarif: preturile
       * vin din contract. De aia ramura e SINCRONA, fara nimic in `promises`, si
       * de aia `packeta` e in `FARA_API_DE_TARIF`.
       *
       * ⚠ Si nu face `return`: optiunile se impling doar in `options`, ca sa ajunga
       * la semnarea unica de la sfarsitul functiei.
       */
      const packetaCfg = settings.packeta_config as PacketaConfig | null;

      /*
       * ⚠ LIVRAREA LA ADRESA se ofera doar daca exista macar un curier ALES de
       * comerciant.
       *
       * La Packeta livrarea la adresa nu e un serviciu al ei, ci revanzarea unui
       * curier local (in Romania: Cargus, FAN, DPD, Sameday), iar `addressId`
       * trebuie sa fie id-ul ACELUI curier. Fara unul ales in panou n-am avea ce
       * pune acolo, deci optiunea ar fi o promisiune pe care emiterea n-o poate
       * tine.
       */
      if (packetaGata(packetaCfg) && (packetaCfg.curieri_permisi ?? []).length > 0) {
        options.push({
          courier: "packeta",
          courierLabel: addrLabel(zone.label, "Livrare la adresa prin Packeta"),
          deliveryType: "address",
          price: zone.price,
        });
      }

      /*
       * ⚠ PUNCTELE sunt esenta serviciului Packeta, nu un caz marginal — de aia
       * apare in `CURIERI_CU_LOCKERE`.
       *
       * Punctul ales ajunge in `shipping_address.locker_id` si de acolo direct in
       * `addressId` la emitere: la Packeta un punct, un automat si un curier sunt
       * toate id-uri din ACELASI spatiu.
       */
      if (packetaGata(packetaCfg) && (packetaCfg.foloseste_puncte !== false || packetaCfg.foloseste_automate !== false)) {
        options.push({
          courier: "packeta",
          courierLabel: lockerLabel(zone.label, "Ridicare din punct Packeta"),
          deliveryType: "locker",
          price: zone.price,
        });
      }
    } else if (courierId === "innoship") {
      /*
       * ⚠ INNOSHIP E BROKER, SI COTEAZA CU ADEVARAT.
       *
       * `POST /api/Price` intoarce cate o oferta pentru fiecare curier al
       * contului, cu pret, TVA si termen — deci ramura asta e ASINCRONA, ca la
       * Woot, Colete si eColet, si intra in `promises`.
       *
       * ⚠ Si primeste EXACT acelasi corp ca emiterea. Un al doilea constructor
       * ar fi insemnat ca pretul cotat si cel facturat se pot departa fara ca
       * nimic sa se planga — vezi `corpComanda` din lib/innoship/expediere.ts.
       */
      const innoCfg = settings.innoship_config as InnoshipConfig | null;
      const flat = (): ShippingOption => ({
        courier: "innoship",
        courierLabel: zone.label || COURIER_LABELS.innoship,
        deliveryType: "address",
        price: zone.price,
      });

      if (innoshipGata(innoCfg) && useAutoPrice) {
        promises.push(
          buildInnoshipOptions(innoCfg, destination, weight, rambursDeCotat, zone.label, tvaPeDeasupra)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita, nu defect: cade pe
                 tariful fix, ca la ceilalti brokeri. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] Innoship estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }

      /*
       * ⚠ Lockerele si PUDO se ofera separat, la tarif fix.
       *
       * Nu se coteaza live: pretul unui locker depinde de PUNCTUL ales, iar
       * punctul se alege DUPA ce cumparatorul a ales optiunea. O cotare facuta
       * inainte ar fi pe alt serviciu (`serviceId` 3 sau 4, nu 1) si deci pe alt
       * pret decat cel incasat.
       */
      if (innoshipGata(innoCfg)) {
        options.push({
          courier: "innoship",
          courierLabel: lockerLabel(zone.label, "Ridicare din locker sau punct"),
          deliveryType: "locker",
          price: zone.price,
        });
      }
    } else if (courierId === "smartship") {
      /*
       * ⚠ SMARTSHIP E BROKER SI COTEAZA CU ADEVARAT.
       *
       * `POST /cost` intoarce cate o linie pentru fiecare curier care poate duce
       * coletul, cu pret CU TVA si data estimata de livrare — deci ramura asta e
       * ASINCRONA, ca la Woot, Colete, eColet si Innoship.
       *
       * ⚠ Si primeste EXACT aceleasi trei obiecte ca emiterea. Un al doilea
       * constructor ar fi insemnat ca pretul cotat si cel facturat se pot departa
       * fara ca nimic sa se planga — vezi `corpCotare`/`corpEmitere`.
       */
      const ssCfg = settings.smartship_config as SmartshipConfig | null;
      const flat = (): ShippingOption => ({
        courier: "smartship",
        courierLabel: zone.label || COURIER_LABELS.smartship,
        deliveryType: "address",
        price: zone.price,
      });

      if (smartshipGata(ssCfg) && useAutoPrice) {
        promises.push(
          buildSmartshipOptions(ssCfg, destination, weight, rambursDeCotat, zone.label, businessId, tvaPeDeasupra)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita sau localitate
                 nerecunoscuta, nu defect: cade pe tariful fix, ca la ceilalti brokeri. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] SmartShip estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }

      /*
       * ⚠ LOCKERELE NU SE POT COTA LIVE, si nu din lene.
       *
       * Documentatia lor e limpede: „Fara locker_id, easybox nu apare la estimare
       * si nu se poate emite", iar `curier_preferat: 12` fara locker cade cu 612.
       * Lockerul se alege insa DUPA ce cumparatorul alege optiunea — deci in clipa
       * cotarii nu exista ce trimite.
       *
       * Aceeasi hotarare ca la Innoship, si acelasi pret platit: pretul lockerului
       * e cel fix din `shipping_zones`. Alternativa ar fi fost sa cotam cu un
       * locker ales de noi si sa incasam apoi altul — adica un pret care nu
       * corespunde expedierii.
       */
      if (smartshipGata(ssCfg) && ssCfg.foloseste_easybox) {
        options.push({
          courier: "smartship",
          courierLabel: lockerLabel(zone.label, "Sameday Easybox prin SmartShip"),
          deliveryType: "locker",
          price: zone.price,
          smartshipCourierId: 12,
          smartshipLockerNet: "easybox",
        });
      }

      /*
       * ⚠ FANbox merge NUMAI pe contract propriu: documentatia il leaga de
       * `courier_id: 3` (FanCourier) IMPREUNA cu `use_own_contract: 1`. Oferit
       * fara contract propriu, ar fi o optiune pe care emiterea n-o poate onora.
       */
      if (smartshipGata(ssCfg) && ssCfg.foloseste_fanbox && ssCfg.contract_propriu) {
        options.push({
          courier: "smartship",
          courierLabel: lockerLabel(zone.label, "FAN Courier FANbox prin SmartShip"),
          deliveryType: "locker",
          price: zone.price,
          smartshipCourierId: 3,
          smartshipOwnContract: true,
          smartshipLockerNet: "fanbox",
        });
      }
    } else if (courierId === "shipo") {
      /*
       * ⚠ SHIPO E BROKER SI COTEAZA CU ADEVARAT — INCLUSIV LOCKERELE.
       *
       * Asta e deosebirea fata de SmartShip si Innoship, unde punctele de ridicare
       * nu se pot cota si primesc tariful fix: la Shipo un serviciu de locker are
       * `rate_id`-ul lui si apare in `POST /rates` cu pret, ca oricare altul.
       * Punctul se alege abia dupa aceea, din `/points?rate_id=`, iar pretul NU
       * depinde de care punct — deci cotarea e cinstita.
       *
       * Prin urmare ramura de aici produce si optiunile la adresa, si pe cele in
       * locker, dintr-un singur apel. Nu exista un al doilea bloc, ca la SmartShip.
       */
      const shCfg = settings.shipo_config as ShipoConfig | null;
      const flat = (): ShippingOption => ({
        courier: "shipo",
        courierLabel: zone.label || COURIER_LABELS.shipo,
        deliveryType: "address",
        price: zone.price,
      });

      if (shipoGata(shCfg) && useAutoPrice) {
        promises.push(
          buildShipoOptions(shCfg, destination, weight, rambursDeCotat, zone.label, businessId)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita, nu defect: cade pe
                 tariful fix, ca la ceilalti brokeri. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] Shipo estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }
    } else if (courierId === "fedex") {
      /*
       * ⚠ SINGURA RAMURA CARE POATE SA NU PRODUCA NIMIC — SI E INTENTIONAT.
       *
       * FedEx nu are ramburs: retras de ei la 31.07.2023 peste tot in afara de
       * FedEx Ground in/spre Canada. La toti ceilalti treisprezece curieri, cand
       * cotarea nu iese, se cade pe tariful fix — aici NU se poate: o optiune FedEx
       * la tarif fix pe o comanda cu plata la livrare ar fi aleasa de cumparator, ar
       * bloca comanda in checkout ca „livrata prin FedEx", iar comerciantul ar
       * descoperi abia la emitere ca AWB-ul nu se poate face DELOC. Marfa n-ar pleca
       * si nimeni n-ar sti de ce.
       *
       * Deci pe ramburs FedEx dispare din lista, curat. Restul curierilor raman.
       *
       * ⚠ Si se RETINE ca a iesit, altfel bucla de rezerva de la plafonul de timp il pune inapoi
       * la tarif fix, adica exact optiunea descrisa mai sus.
       */
      if (esteRamburs) { iesitiDinLista.add(courierId); continue; }

      const fxCfg = settings.fedex_config as FedexConfig | null;
      const flat = (): ShippingOption => ({
        courier: "fedex",
        courierLabel: zone.label || COURIER_LABELS.fedex,
        deliveryType: "address",
        price: zone.price,
      });

      if (fedexGata(fxCfg) && useAutoPrice) {
        promises.push(
          buildFedexOptions(fxCfg, destination, weight, valoareDeclarata, zone.label, businessId, tvaPeDeasupra)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita, nu defect: cade pe
                 tariful fix, ca la ceilalti. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] FedEx estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }
    } else if (courierId === "ups") {
      const upsCfg = settings.ups_config as UpsConfig | null;

      /*
       * ⚠ UPS ARE RAMBURS — spre deosebire de FedEx. Dar cu o conditie pe care API-ul
       * nu o poate verifica: contul trebuie sa fie de tip „Daily Pickup" sau „Drop
       * Shipping" (verbatim din schema lor). Tipul contului nu se poate citi de
       * nicaieri, deci comerciantul are un comutator, iar proba de conexiune il si
       * verifica printr-o cotare cu ramburs.
       *
       * Cand comerciantul l-a stins, UPS DISPARE din checkout pe comenzile cu plata la
       * livrare — nu cade pe tariful fix. Acelasi rationament ca la FedEx: o optiune la
       * tarif fix ar fi aleasa de cumparator si ar bloca o comanda pe care comerciantul
       * n-o poate expedia deloc.
       */
      /* ⚠ Se retine iesirea, ca bucla de rezerva sa nu-l puna inapoi la tarif fix. */
      if (esteRamburs && upsCfg?.ramburs_activ === false) { iesitiDinLista.add(courierId); continue; }

      const flat = (): ShippingOption => ({
        courier: "ups",
        courierLabel: zone.label || COURIER_LABELS.ups,
        deliveryType: "address",
        price: zone.price,
      });

      if (upsGata(upsCfg) && useAutoPrice) {
        promises.push(
          buildUpsOptions(upsCfg, destination, weight, rambursDeCotat, zone.label, businessId)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita, nu defect: cade pe
                 tariful fix, ca la ceilalti. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] UPS estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }

      /*
       * ⚠ PUNCTELE UPS ACCESS POINT NU SE COTEAZA SEPARAT, si asta e o hotarare.
       *
       * S-ar putea: `Rating` accepta `ShipmentIndicationType` + `AlternateDeliveryAddress`.
       * Dar ca sa coteze corect ai nevoie de ADRESA punctului, iar punctul se alege abia
       * dupa ce cumparatorul vede pretul — deci ordinea e inversa. Iar `AlternateDeliveryAddress`
       * din `Rating` **nu are `UPSAccessPointID`** (cautat: campul exista doar in `Shipping`),
       * deci nici macar nu se poate cota un punct anume.
       *
       * Alternativa ar fi fost sa cotam cu adresa cumparatorului si sa aratam acel pret
       * pentru livrarea in punct — adica un pret care poate sa nu fie al serviciului
       * livrat. Se ofera deci la tariful fix din `shipping_zones`, ca la SmartShip si
       * Innoship, si scrie de ce in pagina de configurare.
       */
      if (upsGata(upsCfg) && upsCfg.puncte_activate) {
        options.push({
          courier: "ups",
          courierLabel: lockerLabel(zone.label, "UPS Access Point"),
          deliveryType: "locker",
          price: zone.price,
        });
      }
    } else if (courierId === "dhl") {
      /*
       * ⚠⚠ A DOUA RAMURA DIN FISIER CARE POATE SA NU PRODUCA NIMIC, dupa FedEx — si aici
       * motivul e mai apasat.
       *
       * DHL EXPRESS NU VINDE RAMBURS DIN ROMANIA. Patru dovezi, toate cautate anume, toate
       * negative: `KB` („Cash On Delivery") exista in nomenclatorul lor GLOBAL de servicii,
       * dar (1) nu apare in catalogul comercial DHL Express Romania — 24 de servicii
       * enumerate, „cash" si „ramburs" zero aparitii; (2) nu apare in ghidul lor de tarife
       * 2026, nici in editia romaneasca, nici in cea engleza; (3) nu l-a intors sonda lor de
       * capabilitate pe niciuna dintre cele sase rute cu origine RO; (4) nu apare pe paginile
       * de tara ale celor 40 de piete verificate. Trimis totusi, nu cade la cotare — cade la
       * EMITERE, cu `7008`, adica dupa ce cumparatorul a comandat si a asteptat.
       *
       * De aceea nu exista `ramburs_activ` in configurarea DHL, asa cum exista la UPS: n-ar
       * fi un comutator, ar fi o capcana cu doua pozitii gresite.
       *
       * ⚠ SI DE ACEEA NU SE CADE PE TARIFUL FIX. O optiune DHL la tarif fix pe o comanda cu
       * plata la livrare ar fi ALEASA de cumparator (tariful fix e adesea cel mai mic din
       * lista), comanda s-ar bloca in checkout ca „livrata prin DHL", iar comerciantul ar afla
       * abia la emitere ca AWB-ul nu se poate face DELOC. Si n-ar avea nici cum sa repare din
       * mers: DHL e singurul curier din cei saisprezece care NU are anulare de expediere.
       *
       * Deci pe ramburs DHL dispare din lista, curat. Ceilalti curieri raman.
       *
       * ⚠ Si se RETINE ca a iesit, ca bucla de rezerva sa nu-l puna inapoi la tarif fix. La DHL
       * asta cantareste mai greu decat oriunde: e singurul curier din cei saisprezece care nu are
       * anulare de expediere, deci greseala nu se poate repara din mers.
       */
      if (esteRamburs) { iesitiDinLista.add(courierId); continue; }

      const dhlCfg = settings.dhl_config as DhlConfig | null;

      const flat = (): ShippingOption => ({
        courier: "dhl",
        courierLabel: zone.label || COURIER_LABELS.dhl,
        deliveryType: "address",
        price: zone.price,
      });

      if (dhlGata(dhlCfg) && useAutoPrice) {
        promises.push(
          buildDhlOptions(dhlCfg, destination, weight, valoareDeclarata, zone.label, businessId)
            .then((opts) => {
              if (opts.length > 0) options.push(...opts);
              /* Zero oferte inseamna destinatie neacoperita sau adresa fara cod postal, nu
                 defect: cade pe tariful fix, ca la ceilalti. */
              else options.push(flat());
            })
            .catch((err) => {
              console.error("[shipping] DHL estimate failed:", (err as Error).message);
              options.push(flat());
            }),
        );
      } else {
        options.push(flat());
      }

      /*
       * ⚠ AICI NU URMEAZA NICIO OPTIUNE DE LIVRARE IN PUNCT, spre deosebire de UPS, si nu
       * s-a uitat nimeni: DHL n-are ramura nici in `getLockers`, nici in `CURIERI_CU_LOCKERE`.
       *
       * `GET /servicepoints` chiar exista si ar putea umple o harta. Dar livrarea LA punct se
       * cere prin `onDemandDelivery`, care vrea `buyerDetails` si un `servicePointId` pe care
       * DHL il da doar dupa „contact your local DHL Express Account Manager" — deci am fi
       * aratat cumparatorului puncte pe care emiterea nu le poate folosi, iar acoperirea lor
       * pentru Romania nu se poate verifica din niciun document public. O optiune care se
       * alege si nu se poate livra costa o comanda; una care lipseste nu costa nimic.
       *
       * Scrie asta si in pagina de configurare a DHL, ca omul sa nu caute comutatorul.
       */
    } else if (courierId === "curiera") {
      /*
       * ⚠ CURIERA NU COTEAZA LIVE, desi are `get_price` (29.09.2026).
       *
       * Pe contul de test raspunde 0 lei la ORICE cerere, si goala, si cu un oras inventat, deci
       * nici tariful, nici regimul lui de TVA nu se pot dovedi. Pretul e cel din zona, ramura e
       * SINCRONA, fara nimic in `promises`, si `curiera` sta in `FARA_API_DE_TARIF`, ca la GLS si
       * Posta. Fara ramura asta, `else`-ul generic de mai jos ar fi dat doar livrarea la adresa,
       * fara punct, si nimic nu s-ar fi plans.
       *
       * ⚠ Si nu face `return` sau `continue`: optiunile ajung la semnarea unica de la sfarsit.
       */
      /*
       * ⚠ Fara Curiera GATA (cheie + adresa de ridicare) nu se vinde nimic, nici la adresa. Zona
       * poate ramane pornita dupa „Deconecteaza", iar Setari o arata atunci stinsa si blocata:
       * vanduta mai departe, cumparatorul ar plati un transport pentru care nu se poate emite
       * niciun AWB, desi ecranul si articolul de ajutor spun ca metoda nu apare in checkout.
       * Iesirea se RETINE (`iesitiDinLista`), altfel plasa de la plafonul de 25 s o pune inapoi.
       */
      const curieraCfg = settings.curiera_config as CurieraConfig | null;
      if (!curieraGata(curieraCfg)) {
        iesitiDinLista.add(courierId);
      } else {
        options.push({
          courier: "curiera",
          courierLabel: addrLabel(zone.label, "Livrare prin Curiera"),
          deliveryType: "address",
          price: zone.price,
        });

        /*
         * Punctul se ofera doar cu lockerele pornite de comerciant. O singura retea (FANbox, pudo si
         * oficii, id-uri unice intre ele), deci nimic in plan.
         *
         * ⚠ Si NU peste greutatea unui FANbox (`FANBOX_MAX_WEIGHT_KG`, aceleasi dulapuri ca la FAN):
         * Curiera nu refuza la emitere un colet care nu incape (nu valideaza nimic, masurat), deci
         * clientul ar alege dulapul, ar plati, iar coletul n-ar intra fizic. Limitele pudo si ale
         * oficiilor lor nu sunt publicate, asa ca pragul e al celui mai mic dintre ele pe care il stim.
         */
        if (curieraCfg.lockere && weight <= FANBOX_MAX_WEIGHT_KG) {
          options.push({
            courier: "curiera",
            /* ⚠ Numele pus de comerciant primeste „(locker sau punct)", nu „(locker)": lista are si
               pudo si oficii, iar eticheta ajunge in cotatia semnata, in email si pe factura. */
            courierLabel: (zone.label ?? "").trim()
              ? `${(zone.label ?? "").trim()} (locker sau punct)`
              : "Curiera: locker sau punct de ridicare",
            deliveryType: "locker",
            price: zone.price,
          });
        }
      }
    } else if (courierId === "epacket") {
      /*
       * ⚠ E-PACKET NU COTEAZA LIVE, desi are `POST /quotes` (07.10.2026): tariful lor e costul
       * comerciantului din credit, nu pretul de vitrina, iar cheia de test coteaza absurd. Pretul e
       * cel din zona, ramura e SINCRONA, si `epacket` sta in `FARA_API_DE_TARIF`.
       *
       * ⚠ Fara e-packet GATA (cheie + adresa de ridicare intreaga) nu se vinde nimic: fiecare AWB
       * ar fi refuzat. Iesirea se RETINE (`iesitiDinLista`), altfel plasa de la 25 s o pune inapoi.
       * ⚠ Si nu face `return` sau `continue`: optiunile ajung la semnarea unica de la sfarsit.
       */
      const epCfg = settings.epacket_config as EpacketConfig | null;
      if (!epacketGata(epCfg)) {
        iesitiDinLista.add(courierId);
      } else {
        options.push({
          courier: "epacket",
          courierLabel: addrLabel(zone.label, "Livrare prin e-packet"),
          deliveryType: "address",
          price: zone.price,
        });
        /*
         * Lockerul se ofera doar pornit de comerciant si numai sub limita retelei lui (Sameday 20 kg,
         * DPD si Cargus 15, FANbox 30; din tabelul lor). Reteaua sta in id-ul punctului
         * (`idPunctCheckout`), deci nimic in plan.
         */
        const reteaEp = curierPuncte(epCfg);
        if (epCfg.lockere && weight <= kgMaximPunct(reteaEp)) {
          options.push({
            courier: "epacket",
            courierLabel: lockerLabel(zone.label, `Locker ${NUME_CURIER_EPACKET[reteaEp]} prin e-packet`),
            deliveryType: "locker",
            price: zone.price,
          });
        }
      }
    } else {
      // Generic courier (own) — flat price
      options.push({
        courier: courierId,
        courierLabel: zone.label || COURIER_LABELS[courierId] || courierId,
        deliveryType: "address",
        price: zone.price,
      });
    }
  }

  /*
   * ═══ ⚠ PLAFON DE ANSAMBLU PE COTATIE (13.09.2026) ═══
   *
   * Fiecare cerere are de azi termenul ei (`AbortSignal.timeout`), dar asta NU margineste
   * asteptarea totala: curierii se cheama in paralel, iar `Promise.all` asteapta MEREU
   * ramura cea mai lenta. Iar ramura cea mai lenta nu e o singura cerere, ci un LANT:
   * tokenul, apoi nomenclatorul, apoi tariful. Masurat pe cel mai rau caz: ~80 de secunde
   * in care cumparatorul se uita la o rotita pe ecranul de livrare.
   *
   * ⚠ SI DE CE NU IESE NICIODATA DEVREME SINGUR: fiecare `promises.push(...)` isi are
   * propriul `.catch`, deci nicio respingere nu poate scurta `Promise.all`.
   *
   * Dupa plafon se arata CE A VENIT, iar curierii care n-au apucat sa raspunda intra cu
   * tariful fix al zonei, exact ce fac deja cand cad. Cumparatorul vede lista intreaga;
   * ce difera e ca unele preturi sunt cele din Setari, nu cele vii. O lista completa cu
   * doua preturi de rezerva bate o rotita de un minut si jumatate.
   *
   * ⚠ Promisiunile ramase NU se anuleaza si nu se asteapta: daca apuca sa se aseze mai
   * tarziu, `options.push` din `.then()` cade intr-o lista pe care n-o mai citeste nimeni.
   * E fara urmare, fiindca lista de iesire se compune mai jos, dupa plafon.
   */
  const TERMEN_COTATIE_MS = 25_000;
  let cotatieExpirata = false;
  {
    let ceas: ReturnType<typeof setTimeout> | undefined;
    const plafon = new Promise<void>((gata) => {
      ceas = setTimeout(() => { cotatieExpirata = true; gata(); }, TERMEN_COTATIE_MS);
    });
    await Promise.race([Promise.all(promises), plafon]);
    if (ceas) clearTimeout(ceas);
  }

  if (cotatieExpirata) {
    /*
     * ⚠ Cine n-a pus NIMIC in lista intra cu tariful zonei. Se recunoaste dupa `courier`,
     * nu dupa promisiune: promisiunile sunt `Promise<void>` si nu poarta niciun nume, iar
     * un curier care a apucat sa raspunda are deja cel putin o optiune aici.
     */
    const intarziati: string[] = [];
    for (const [courierId, zone] of enabledZones) {
      if (options.some((o) => o.courier === courierId)) continue;
      /*
       * ⚠ CINE A IESIT DINADINS NU SE PUNE INAPOI.
       *
       * Fara randul asta, FedEx, UPS si DHL reapar aici la pretul zonei pe comenzile cu ramburs,
       * si pleaca SEMNATI: cumparatorul alege cea mai ieftina optiune, comanda intra, si AWB-ul nu
       * se poate face deloc. Motivele stau scrise in fiecare ramura in parte.
       */
      if (iesitiDinLista.has(courierId)) continue;
      intarziati.push(courierId);
      options.push({
        courier: courierId,
        courierLabel: zone.label || COURIER_LABELS[courierId] || courierId,
        deliveryType: "address",
        price: zone.price,
      });
    }
    if (intarziati.length > 0) {
      console.error(
        `[shipping] cotatia a depasit ${TERMEN_COTATIE_MS} ms; pe tarif fix: ${intarziati.join(", ")}`,
      );
    }
  }

  /*
   * ⚠ ABIA ACUM sunt in lista si optiunile cotate asincron. Marcate la fiecare
   * `options.push`, cele patru din `.then()`/`.catch()` ar fi cerut sase locuri diferite,
   * adica sase sanse ca urmatorul curier asincron sa fie uitat.
   */
  if (fanRambursPestePlafon) {
    for (const o of options) if (o.courier === "fan-courier") o.rambursIndisponibil = true;
  }

  /*
   * ═══ ⚠ O REZERVA LA 0 LEI NU PLEACA SEMNATA (13.09.2026) ═══
   *
   * Filtrul sta AICI, intr-un singur loc, fiindca rezervele se nasc in douazeci si opt:
   * fiecare dintre cei noua curieri are propriul `flat()`, chemat pe trei drumuri (zero
   * oferte, eroare, si neconfigurat), plus plafonul de timp de mai sus. Pus in fiecare, s-ar
   * fi dezbinat la primul curier nou; pus dupa semnare, ar fi fost prea tarziu.
   *
   * ⚠ CE TAIE, MASURAT: `okxi` (VetDepo, 142 de comenzi, activa azi) are zona Sameday
   * pornita pe tarif VIU cu `price: 0`. Cand Sameday nu raspunde, pleca semnat un „Sameday,
   * 0,00 lei", iar la comanda `verificaCotatia` il gasea valid, fiindca noi il semnasem.
   * Rezerva `max(suma, tarif implicit)` nu se aprinde pe o semnatura care bate.
   *
   * ⚠ CE NU TAIE: tarifele de rezerva REALE (17, 18, 20 la celelalte magazine) si preturile
   * curierilor fara API de tarif, unde `price` E pretul, nu o rezerva. Vezi
   * `optiuni-de-rezerva.ts` pentru de ce nu se taie toate rezervele.
   */
  /*
   * ═══ PRETUL FIX LA PUNCT (25.10.2026) ═══
   *
   * `locker_price` din zona curierului inlocuieste, la optiunile la punct, cotatia sau tariful
   * zonei. AICI, inaintea filtrului de rezerve la 0 lei si a regulilor: e pret de baza, deci
   * regulile se aplica peste el, iar o cotatie picata nu mai duce punctul la zero. Fara
   * `locker_price`, optiunile ies neatinse. Vezi `aplicaPretulLaPunct`.
   */
  options = aplicaPretulLaPunct(options, zones);

  const zonaCurierului = new Map(enabledZones);
  const taiate: string[] = [];
  options = options.filter((o) => {
    const z = o.courier ? zonaCurierului.get(o.courier) : undefined;
    const coteazaLive = !doarTarifeFixe && z?.auto_price !== false;
    if (rezervaEDeIncredere(o.courier ?? "", o.price, coteazaLive)) return true;
    taiate.push(o.courier ?? "?");
    return false;
  });
  if (taiate.length > 0) {
    /*
     * ⚠ SE STRIGA, nu se taie in tacere. Un curier care dispare din checkout fara nicio urma
     * arata comerciantului ca o integrare care „nu merge"; randul asta ii spune de ce si ii
     * arata ca tariful lui de rezerva e zero.
     */
    console.error(
      `[shipping] rezerva la 0 lei taiata pentru ${taiate.join(", ")} (magazin ${businessId}): `
      + "curierul cota live si n-a raspuns, iar tariful de rezerva din Setari e 0.",
    );
  }

  if (options.length === 0) return [];

  // Conditional shipping rules: post-process the base options (surcharge/free/hide on
  // any courier; flat price only on fixed-price couriers — own/pickup or "Pret fix").
  // No-op when the store has no rules, so output is byte-identical to before.
  let finalOptions = options;
  if (rules.length > 0) {
    const flatCourierIds = new Set<string>();
    for (const [courierId, zone] of enabledZones) {
      if (FARA_API_DE_TARIF.has(courierId) || zone.auto_price === false) {
        flatCourierIds.add(courierId);
      }
    }
    const ctx: ShippingCartContext = {
      /*
       * ATENTIE: valoarea asta RAMANE un numar trimis de browser, si pretul care
       * iese din ea pleaca SEMNAT. Nu e reparata aici, doar ingradita.
       *
       * Ce se inchide: `getShippingOptions(biz, { county:"Cluj", subtotal:5000,
       * cart:[] })` nu mai poate scoate livrare gratuita semnata pentru o comanda
       * de 50 de lei — fara linii declarate nu exista nimic care sa sustina suma,
       * deci suma e zero. Ce RAMANE deschis: cine declara cosul cinstit si umfla
       * doar suma trece in continuare.
       *
       * Inchiderea adevarata inseamna repretuirea cosului din baza chiar aici, si
       * n-am facut-o intr-un singur commit. Nu e urgenta masurata: 0 din 127 de
       * magazine au reguli de transport (2026-08-03), deci ramura asta nu se
       * executa azi la nimeni.
       */
      /*
       * PLAFONAT cu ce sustine catalogul. Valoarea vine tot de la browser (e
       * singura care stie reducerile si preturile de varianta), dar nu mai poate
       * fi UMFLATA: `min(cerut, maxim din catalog)`. Inflatia era atacul —
       * livrare gratuita semnata pentru un cos ieftin. Reducerile doar coboara
       * suma, deci trec neatinse.
       */
      /* Calculul s-a mutat sus, in `valoareMarfii`: aceeasi suma o cere si cotarea DHL,
         iar doua copii ale plafonarii s-ar fi departat la prima schimbare. Valoarea e
         neschimbata. */
      subtotal: valoareMarfii,
      weightKg: cos.weightKg,
      quantity: cos.quantity,
      classIds: cos.classIds,
      categories: cos.categories,
      productIds: cos.productIds,
      county: destination.county,
    };
    finalOptions = applyShippingRules(options, rules, ctx, flatCourierIds);
    if (finalOptions.length === 0) return [];
  }

  // Fiecare optiune pleaca semnata. Tokenul se intoarce cu comanda si e singurul
  // fel in care serverul poate sti ca pretul livrarii chiar a fost cotat de el.
  // Vezi `quote-token.ts`.
  const semnate = semneazaOptiuni(businessId, destination, esteRamburs, grameCotate, finalOptions, rambursCotatBani);

  // Sort: address first, then lockers, by price
  return semnate.sort((a, b) => {
    if (a.deliveryType !== b.deliveryType) return a.deliveryType === "address" ? -1 : 1;
    return a.price - b.price;
  });
}

// ─── Woot live courier offers ────────────────────────────────────────────────

/*
 * ⚠ `matchByName` A PLECAT DE AICI, in `@/lib/shipping/localitatea-woot`, fiindca fereastra de
 * AWB avea propria copie a aceleiasi reguli si amandoua cadeau pe capitala, fiecare altfel.
 *
 * Ce facea el si nu mai face nimeni: ultima incercare plia „Sector X" in „Bucuresti" si cauta
 * o localitate cu numele asta. La Woot regula aia era MOARTA prin constructie, fiindca judetul
 * capitalei are exact sase localitati si toate se cheama „Sectorul N": niciuna „Bucuresti".
 * Deci pentru toata capitala cotatia live nu pornea, si se cadea tacut pe tariful fix al zonei.
 *
 * Si incluziunea lui de subsir nu s-a mutat ca atare: acolo era ingaduita oricarui judet, iar
 * intre cele 42 exista perechea `mures ⊂ maramures`. Vezi fisierul nou.
 */

/**
 * Resolve the destination locality to Woot ids and fetch the live courier offers.
 * Returns one ShippingOption per courier; [] if the locality can't be matched
 * (caller falls back to the flat price). Contact/phone are placeholders — the
 * quote depends only on locality, weight and COD.
 */
/**
 * Ofertele eColet pentru o destinatie.
 *
 * ⚠ Intoarce `[]` — nu arunca — cand localitatea nu se potriveste sau cand eColet
 * n-are niciun serviciu pentru comanda asta. Apelantul cade atunci pe tariful fix
 * din `shipping_zones`: un cumparator nu are voie sa ramana fara nicio optiune de
 * livrare pentru ca noi n-am recunoscut un oras.
 *
 * ⚠ Datele destinatarului sunt substituenti (nume, telefon): cotarea depinde doar
 * de localitate, greutate si ramburs. La fel ca la Woot.
 */
async function buildEcoletOptions(
  config: EcoletConfig,
  /* ⚠ `cod` scos din tip, ca la Woot si Colete. Vezi nota de la `buildWootOptions`. */
  destination: { county: string; city: string; postCode?: string },
  weightKg: number,
  /** Rambursul cu pragul serverului sub el. Vezi `pragulRambursului`. */
  rambursCotat: number,
  customLabel?: string,
  /* ⚠ Regimul MAGAZINULUI. Vezi nota de deasupra buclei de curieri. */
  tvaPeDeasupra = false,
): Promise<ShippingOption[]> {
  /*
   * ⚠ „Sector 3" NU exista in nomenclatorul eColet: acolo numele localitatii e
   * „Bucuresti", iar sectorul sta separat, in `municipality`. Trimis ca atare, nu
   * s-ar potrivi niciodata, iar TOATE comenzile din capitala — cea mai mare piata
   * din tara — ar cadea tacut pe tariful fix.
   *
   * `despartaLocalitateaDeCod` stie deja regula asta (o foloseste GLS pentru
   * punctele lui de ridicare) si intoarce judetul capitalei pentru orice forma cu
   * „Bucuresti"; aici ne trebuie doar numele curatat de sector.
   */
  const orasCautat = /sector\s*\d/i.test(destination.city) ? "Bucuresti" : destination.city;
  const localitate = await rezolvaLocalitateEcolet(config, orasCautat, destination.county);
  if (!localitate) return [];

  const e = config.expeditor ?? {};
  const corp = corpEcolet({
    expeditor: {
      nume: e.name ?? "",
      strada: e.street_name ?? "",
      numar: e.street_number ?? "",
      oras: e.locality ?? "",
      judet: e.county ?? "",
      localityId: Number(e.locality_id) || 0,
      codPostal: e.postal_code ?? "",
      telefon: e.phone ?? "",
      email: e.email ?? "",
      persoanaContact: e.contact_person ?? null,
    },
    destinatar: {
      nume: "Client",
      strada: destination.city,
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      localityId: localitate.id,
      /* Codul postal principal al localitatii: la cotare conteaza doar zona. */
      codPostal: destination.postCode || localitate.postal_code || "",
      telefon: "0700000000",
      email: "",
    },
    greutateKg: weightKg,
    ramburs: rambursCotat > 0 ? rambursCotat : undefined,
    servicii: {
      deschidereLaLivrare: config.deschidere_la_livrare,
      livrareSambata: config.livrare_sambata,
      smsNotificare: config.sms_notificare,
    },
  });

  const [raspuns, catalog] = await Promise.all([coteazaEcolet(config, corp), catalogEcolet(config)]);

  const cereRamburs = rambursCotat > 0;

  /* ⚠ Al patrulea argument e regimul magazinului: se citeste `prices_net` in loc de
     `prices_gross`, iar sluggurile fara net pica la acelasi filtru ca cele fara pret. */
  return oferteEcolet(raspuns, catalog, config.servicii_permise, tvaPeDeasupra)
    /*
     * ⚠ La un broker, rambursul e insusirea SERVICIULUI, nu a platformei — si se
     * poate inchide chiar si pentru o suma prea mare pe un serviciu care altfel il
     * accepta. Aratata la o comanda cu plata la livrare, o oferta fara incasare
     * inseamna ca cumparatorul alege si plateste un transport pe care emiterea il
     * refuza apoi: aceeasi comanda, doua verdicte diferite.
     */
    .filter((o) => !cereRamburs || o.acceptaRamburs)
    .map((o): ShippingOption => ({
    courier: "ecolet",
    /* Cumparatorul vede CURIERUL REAL, nu numele brokerului. */
    courierLabel: addrLabel(customLabel, etichetaEcolet(o)),
    deliveryType: "address",
    price: o.pret,
    ecoletServiceSlug: o.slug,
    ecoletCourierName: o.numeCurier,
    ecoletServiceName: o.numeServiciu,
  }));
}

/**
 * Pretul unei oferte Woot, in REGIMUL MAGAZINULUI. `null` = oferta nu se arata.
 *
 * ⚠ Woot intoarce SASE numere: tripleta de baza (`price`/`tax`/`total`) si cea finala
 * (`final_price`/`final_tax`/`final_total`), care e cea de DUPA cupoane si datorii. In
 * checkout se foloseste cea finala, deci si netul trebuie luat tot de acolo.
 *
 * ⚠ SI SE VERIFICA, nu se ia pe cuvant: `final_price + final_tax` trebuie sa dea
 * `final_total`, cu o toleranta de un ban. Cupoanele si datoriile se aplica peste tripleta,
 * iar daca cele trei nu se mai leaga intre ele nu stim ce inseamna fiecare pe comanda asta.
 * Un net nesigur e mai rau decat lipsa lui: oferta se arunca, si daca raman zero oferte
 * apelantul cade pe tariful fix al zonei.
 */
function pretWoot(p: WootPriceResult, tvaPeDeasupra: boolean): number | null {
  const brut = Number(p.final_total);
  if (!Number.isFinite(brut) || brut <= 0) return null;
  if (!tvaPeDeasupra) return Math.round(brut * 100) / 100;

  const net = Number(p.final_price);
  const tva = Number(p.final_tax);
  const credibil =
    Number.isFinite(net) && net > 0 && net <= brut
    && (!Number.isFinite(tva) || Math.abs(net + tva - brut) <= 0.01);
  return credibil ? Math.round(net * 100) / 100 : null;
}

async function buildWootOptions(
  config: WootConfig,
  /*
   * ⚠ `cod` NU MAI E AICI, si e acelasi motiv pentru care nu mai e nici `weightKg` in
   * `getShippingOptions`: era un numar de la browser din care iese comisionul de ramburs, iar
   * pretul care rezulta pleaca SEMNAT. Scos din TIP, nu doar ignorat, asa `tsc` enumera
   * apelantii si niciunul nu poate ajunge din nou la el pe furis.
   */
  destination: { county: string; city: string },
  weightKg: number,
  /** Rambursul cu pragul serverului sub el. Vezi `rambursDeCotat` in `getShippingOptions`. */
  rambursCotat: number,
  customLabel?: string,
  /* ⚠ Regimul MAGAZINULUI. Vezi nota de deasupra buclei de curieri. */
  tvaPeDeasupra = false,
): Promise<ShippingOption[]> {
  const counties = await fetchWootCounties();
  const county = potrivesteJudetulWoot(counties, destination.county);
  if (!county) return [];
  const cities = await fetchWootCities(county.id);
  /* ⚠ Fara linia de adresa: la cotare ea nici nu ajunge pana aici (vezi tipul lui
     `destination`), iar sectorul scris in oras e de ajuns pentru toate formele masurate. */
  const city = potrivesteLocalitateaWoot(cities, destination.city);
  if (!city) return [];

  const token = await getWootToken(config.public_key, config.secret_key);
  const prices = await fetchWootPrices(token, {
    sender: { ...config.sender },
    receiver: {
      company: 0,
      contact: "Client",
      phone: "+40700000000", // Woot documents international format
      country_id: 189,
      city_id: city.id,
      address: destination.city,
    },
    parcels: [{ type: "package", weight: weightKg, length: 30, width: 20, height: 10, content: "Comanda" }],
    repayment: rambursCotat > 0 ? rambursCotat : undefined,
  });

  return prices
    .filter((p) => p.errors.length === 0)
    // Delivery-to-location services (easybox/points brokered by Woot) need a
    // location the customer picks — the storefront has no picker for them yet,
    // so only door-delivery offers are shown.
    .filter((p) => !p.service_delivery || p.service_delivery === "door")
    .flatMap((p): ShippingOption[] => {
      const pret = pretWoot(p, tvaPeDeasupra);
      /* Fara pret credibil in regimul magazinului, oferta nu se arata deloc. */
      if (pret === null) return [];
      return [{
        courier: "woot",
        courierLabel: addrLabel(customLabel, p.courier_name),
        deliveryType: "address",
        price: pret,
        wootServiceId: p.service_id,
        wootCourierName: p.courier_name,
        wootServiceName: p.service_name,
      }];
    })
    .sort((a, b) => a.price - b.price);
}

// ─── Innoship live courier offers ────────────────────────────────────────────

/**
 * Ofertele Innoship pentru o destinatie.
 *
 * ⚠ Intoarce `[]` — nu arunca — cand nu iese nicio oferta. Apelantul cade atunci
 * pe tariful fix din `shipping_zones`: un cumparator n-are voie sa ramana fara
 * nicio optiune de livrare fiindca un broker n-a acoperit o localitate.
 *
 * ⚠ Datele destinatarului sunt SUBSTITUENTI (nume, telefon): cotarea depinde doar
 * de destinatie, greutate si ramburs. La fel ca la Woot si eColet. Numele real
 * n-are ce cauta intr-o cerere facuta pentru un vizitator anonim.
 */
async function buildInnoshipOptions(
  config: InnoshipConfig,
  destination: { county: string; city: string; postCode?: string },
  weightKg: number,
  cod: number,
  labelCustom?: string,
  /* ⚠ Regimul MAGAZINULUI. Vezi nota de deasupra buclei de curieri. */
  tvaPeDeasupra = false,
): Promise<ShippingOption[]> {
  const corp = corpInnoship(
    {
      destinatar: {
        nume: "Client",
        persoanaContact: "Client",
        strada: "Strada",
        oras: destination.city,
        judet: destination.county,
        codPostal: destination.postCode ?? null,
        /* Numar de forma valida, ca sa treaca validarea lor de camp obligatoriu. */
        telefon: "0700000000",
      },
      greutateKg: weightKg,
      ramburs: cod,
      felLivrare: "domiciliu",
      ziuaExpedierii: ziuaInRomania(),
    },
    config,
  );

  const rates = await coteazaInnoship(config, corp);
  /* ⚠ Al treilea argument e regimul magazinului: `ofertePosibile` alege `rateAmount` in loc
     de `rateTotalAmount` si arunca ofertele fara net, fara sa deduca nimic. */
  return oferteInnoship(rates, config, tvaPeDeasupra).map((o) => ({
    courier: "innoship",
    /* Eticheta comerciantului, cand exista, ramane deasupra numelui curierului:
       unii isi vand livrarea sub marca proprie. */
    courierLabel: labelCustom ? `${labelCustom} · ${etichetaInnoship({ carrier: o.courier, service: o.serviciu })}` : etichetaInnoship({ carrier: o.courier, service: o.serviciu }),
    deliveryType: "address" as const,
    price: o.pret,
    estimatedDays: termenInnoship(o),
    innoshipCourierId: o.courierId,
    innoshipServiceId: o.serviceId,
    innoshipOptionId: o.optionId ?? undefined,
    innoshipCourierName: o.courier || undefined,
    innoshipServiceName: o.serviciu || undefined,
  }));
}

// ─── SmartShip live courier offers ───────────────────────────────────────────

/**
 * Ofertele SmartShip pentru o destinatie.
 *
 * ⚠ Intoarce `[]` — nu arunca — cand localitatea nu se potriveste sau cand niciun
 * curier nu poate duce coletul. Apelantul cade atunci pe tariful fix din
 * `shipping_zones`: un cumparator n-are voie sa ramana fara nicio optiune de
 * livrare fiindca noi n-am recunoscut un oras.
 *
 * ⚠ Datele destinatarului sunt SUBSTITUENTI (nume, telefon): cotarea depinde doar
 * de destinatie, greutate si ramburs. Numele are DOUA cuvinte dinadins — e chiar
 * regula lor de validare, si un „Client" singur ar cadea cu 999 pentru fiecare
 * cumparator al magazinului.
 */
async function buildSmartshipOptions(
  config: SmartshipConfig,
  destination: { county: string; city: string; postCode?: string },
  weightKg: number,
  cod: number,
  labelCustom: string | undefined,
  businessId: string,
  /* ⚠ Regimul MAGAZINULUI. Vezi nota de deasupra buclei de curieri. */
  tvaPeDeasupra = false,
): Promise<ShippingOption[]> {
  const loc = await rezolvaLocalitateSmartship(config, destination.city, destination.county);
  if (!loc) return [];

  const date = {
    destinatar: {
      nume: "Client Nou",
      strada: "Strada Principala",
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      codPostal: destination.postCode ?? null,
      telefon: "0700000000",
      cityId: loc.cityId,
      sector: loc.sector,
    },
    greutateKg: weightKg,
    ramburs: cod,
    felLivrare: "domiciliu" as const,
    numarColete: 1,
  };

  /*
   * ⚠ Verificarea locala e obligatorie AICI, nu doar la emitere — dar CU cele
   * doua cauze despartite.
   *
   * Configurarea gresita e a MAGAZINULUI si opreste cotarea pentru toata lumea:
   * cazul care doare e o comanda cu ramburs si un IBAN lipsa sau gresit, fiindca
   * SmartShip il valideaza la fiecare cerere — `/cost` raspunde 201, cotarea se
   * pierde in `catch`, si toate comenzile cu plata la livrare primesc tariful fix,
   * tacut. Acolo comerciantul TREBUIE alertat.
   *
   * O adresa incompleta e insa a UNUI cumparator (tipic: „Bucuresti" fara sector).
   * Acolo nu e nimic de reparat in magazin, iar o alerta l-ar invata pe om sa nu
   * se mai uite la alerte. Se cade tacut pe tariful fix, ca la orice localitate
   * nerecunoscuta.
   */
  const lipsuriConfig = lipsuriConfigurareSmartship(config, cod > 0);
  if (lipsuriConfig.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.smartshipConfig",
      businessId,
      `SmartShip nu poate cota: ${lipsuriConfig.join("; ")}. Pana la reparare, livrarea prin SmartShip se ofera la tariful fix.`,
    );
    return [];
  }
  if (lipsuriSmartship(date, config).length > 0) return [];

  const r = await coteazaSmartship(config, corpSmartship(date, config));

  return oferteSmartship(r.costs, config).flatMap((o): ShippingOption[] => {
    /*
     * ⚠ `pretFaraTva` e DEJA calculat si normalizat in `smartship/preturi.ts:135`, doar ca
     * pana azi nu-l citea nimeni: `cost` e cu TVA, `cost_fara_tva` e netul lor. Cand netul
     * lipseste campul e `null`, si atunci oferta se arunca in loc sa cada tacut pe brut.
     */
    if (tvaPeDeasupra && o.pretFaraTva === null) return [];
    return [{
      courier: "smartship",
      /* Eticheta comerciantului, cand exista, ramane deasupra numelui curierului:
         unii isi vand livrarea sub marca proprie. */
      courierLabel: labelCustom ? `${labelCustom} · ${etichetaSmartship(o)}` : etichetaSmartship(o),
      deliveryType: "address",
      price: tvaPeDeasupra ? o.pretFaraTva! : o.pret,
      estimatedDays: termenSmartship(o),
      smartshipCourierId: o.courierId,
      smartshipCourierName: o.numeCurier || undefined,
      smartshipOwnContract: o.contractPropriu,
    }];
  });
}

/**
 * Ofertele FedEx pentru checkout.
 *
 * ⚠ Foloseste ACELASI constructor de corp ca emiterea (`corpTarife` alimenteaza
 * cotarea, `corpExpediere` emiterea, si amandoua pleaca din aceleasi
 * `DateExpediere`). Un al doilea constructor ar fi insemnat ca pretul cotat si cel
 * facturat se pot departa fara ca nimic sa se planga.
 *
 * ⚠ NU primeste `cod`: ramura din `getShippingOptions` nu ajunge aici cand comanda
 * are ramburs. Parametrul ar fi fost o minciuna comoda — l-am fi trecut mai departe
 * si cineva ar fi crezut candva ca FedEx il poate onora.
 *
 * ⚠ SI POATE INTOARCE GOL DIN CAUZA VALUTEI. Daca contul coteaza in EUR sau USD,
 * `ofertePosibile` arunca toate ofertele — 12 euro scrisi ca 12 lei ar subfactura
 * transportul de cinci ori. Comerciantul e alertat, o singura data, cu ce e de facut.
 */
async function buildFedexOptions(
  config: FedexConfig,
  destination: { county: string; city: string; postCode?: string },
  weightKg: number,
  /**
   * Valoarea MARFII, cu podeaua din catalog (`valoareDeclarata` din apelant).
   *
   * ⚠⚠ Fara ea, cotarea si emiterea trimiteau doua corpuri diferite: `corpExpediere` punea
   * `totalDeclaredValue` cand comerciantul are asigurarea pornita, iar `corpTarife` nu, deci
   * pretul aratat cumparatorului nu continea suprataxa de valoare, iar factura FedEx o
   * continea. Exact defectul reparat la DHL pe 14.09; aici statea a doua copie.
   *
   * ⚠ Podea, nu plafon: la valoarea declarata pericolul e COBORAREA (un `subtotal: 0.01` din
   * browser ar scoate un tarif mai mic, care pleaca SEMNAT). Vezi `valoareaDeclarataLaCurier`.
   */
  valoareMarfa: number,
  labelCustom: string | undefined,
  businessId: string,
  /** Magazinul afiseaza preturi FARA TVA, deci si pretul transportului trebuie sa fie net. */
  tvaPeDeasupra: boolean,
): Promise<ShippingOption[]> {
  const date = {
    destinatar: {
      nume: "Client Nou",
      strada: "Strada Principala",
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      codPostal: destination.postCode ?? null,
      telefon: "0700000000",
      email: "client@exemplu.ro",
    },
    greutateKg: weightKg,
    valoareComanda: valoareMarfa,
  };

  /*
   * ⚠ Cele doua cauze de esec sunt DESPARTITE, si nu din eleganta.
   *
   * Configurarea gresita e a MAGAZINULUI si opreste cotarea pentru toata lumea —
   * acolo comerciantul TREBUIE alertat, altfel toti cumparatorii primesc tacut
   * tariful fix in loc de cel real.
   *
   * O adresa incompleta e insa a UNUI cumparator (tipic: cod postal lipsa). Acolo nu
   * e nimic de reparat in magazin, iar o alerta l-ar invata pe om sa nu se mai uite
   * la alerte. Se cade tacut pe tariful fix.
   */
  const lipsuriConfig = lipsuriConfigurareFedex(config);
  if (lipsuriConfig.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.fedexConfig",
      businessId,
      `FedEx nu poate cota: ${lipsuriConfig.join("; ")}. Pana la reparare, livrarea prin FedEx se ofera la tariful fix.`,
    );
    return [];
  }
  /*
   * ⚠ CODUL POSTAL LIPSA NU E VINA CUMPARATORULUI — E O LIPSA A CHECKOUT-ULUI.
   *
   * Pe comenzile interne formularul nici nu arata campul de cod postal (il randeaza
   * DOAR pentru livrari internationale), deci `destination.postCode` e mereu gol in
   * Romania. Iar FedEx il cere: Romania e tara „postal-aware" la ei, cu sablonul
   * `NNNNNN`, si fara el `POST /rate/v1/rates/quotes` raspunde
   * `POSTALCODE.ZIPCODE.REQUIRED`.
   *
   * Prima varianta a functiei trata asta ca pe o adresa incompleta oarecare si cadea
   * TACUT pe tariful fix — adica FedEx n-ar fi cotat niciodata in checkout, iar
   * comerciantul ar fi vazut „conexiunea merge" in configurare si un pret fix in
   * magazin, la nesfarsit, fara nicio urma care sa lege cele doua. Exact clasa
   * „integrare care nu face nimic".
   *
   * ⚠ HOTARARE DE PRODUS, 16.08.2026, luata de client: checkout-ul NU se schimba.
   *
   * Varianta „adauga un camp de cod postal si pe comenzile interne" ar fi facut FedEx
   * sa coteze real in magazin, dar ar fi schimbat formularul de comanda pentru TOTI
   * cumparatorii TUTUROR celor 127 de magazine — pentru un curier pe care il
   * foloseste o mana dintre ele. Nu merita.
   *
   * Deci starea de fata e cea DORITA, nu o scapare: in checkout FedEx apare cu
   * tariful fix din `shipping_zones`, iar cotarea reala si emiterea se fac din pagina
   * comenzii, unde comerciantul poate completa codul postal (OrderEditModal). E fix
   * cum lucreaza GLS azi. Daca vreodata se schimba hotararea, locul de reparat e
   * `CheckoutForm.tsx` + `OrderModal.tsx` (campul si `postCode={...}` catre
   * `CourierSelector`), nu garda de aici.
   *
   * Alerta ramane, si tot ea e jumatatea care conteaza: se ridica o data (e plafonata
   * pe magazin) si spune limpede de ce pretul e fix. Si se iese INAINTE de apel —
   * fara cod postal cererea ar fi refuzata oricum, iar apelul consuma din cota
   * zilnica a contului.
   */
  const lipsuriComanda = lipsuriFedex(config, date).comanda;
  if (lipsuriComanda.length > 0) {
    if (!(destination.postCode ?? "").trim()) {
      await alertaPlafonMagazin(
        "getShippingOptions.fedexCodPostal",
        businessId,
        "FedEx cere codul postal al destinatarului (Romania e tara „postal-aware” la ei), iar checkout-ul "
        + "nu il colecteaza la livrarile interne. Pana atunci FedEx apare in checkout la tariful fix din "
        + "Setari → Livrare, iar AWB-ul se emite din pagina comenzii, dupa ce completezi codul postal.",
      );
    }
    return [];
  }

  const { detalii } = await tarifeFedex(config, corpFedex(config, date));
  const r = oferteFedex(detalii, config, { greutateKg: weightKg });

  /*
   * ⚠ Valuta refuzata e o problema de CONT, nu de adresa — deci se alerteaza.
   *
   * Fara semnalul asta, comerciantul ar vedea „conexiunea merge" in configurare si
   * tariful fix in checkout, la nesfarsit, fara nicio urma care sa lege cele doua.
   */
  if (r.oferte.length === 0 && r.valuteRefuzate.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.fedexValuta",
      businessId,
      `Contul FedEx coteaza in ${r.valuteRefuzate.join(", ")}, iar magazinul lucreaza in lei. `
      + "Nu convertim noi sumele — cere-i reprezentantului FedEx tarife in RON. "
      + "Pana atunci, livrarea prin FedEx se ofera la tariful fix.",
    );
    return [];
  }

  /*
   * ⚠⚠ PRETUL TREBUIE SA FIE IN REGIMUL MAGAZINULUI, ca la ceilalti sapte curieri.
   *
   * `o.pret` e `totalNetCharge`, asa cum vine de la ei. Pe un magazin cu preturi AFISATE FARA
   * TVA, `computeVat` adauga cota peste pretul livrarii — iar daca acela include deja TVA-ul
   * FedEx, cumparatorul il plateste de DOUA ori. Exact defectul reparat la Cargus, unde randul
   * e `tvaPeDeasupra ? q.priceNoVat : q.price`.
   *
   * ⚠ Se coboara la net DOAR cand verdictul e limpede „include” si netul chiar exista.
   * `verdictTva` are trei valori tocmai fiindca raspunsul lor nu e intotdeauna lamurit: pe
   * „exclude” pretul e deja net, iar pe „necunoscut” nu se ghiceste — se lasa brutul, care
   * greseste in favoarea cumparatorului, nu a comerciantului.
   */
  const inRegimulMagazinului = (o: (typeof r.oferte)[number]): number =>
    (tvaPeDeasupra && o.verdictTva === "include" && typeof o.pretFaraTva === "number"
      ? o.pretFaraTva
      : o.pret);

  return r.oferte.map((o): ShippingOption => ({
    courier: "fedex",
    /* Eticheta comerciantului, cand exista, ramane deasupra numelui serviciului:
       unii isi vand livrarea sub marca proprie. */
    courierLabel: labelCustom ? `${labelCustom} · ${etichetaFedex(o)}` : etichetaFedex(o),
    deliveryType: "address",
    price: inRegimulMagazinului(o),
    estimatedDays: o.tranzit ?? undefined,
    fedexServiceType: o.serviceType,
    fedexServiceName: o.serviceName,
  }));
}

/**
 * Ofertele UPS pentru checkout.
 *
 * ⚠ Foloseste ACELASI constructor de corp ca emiterea (`corpTarife` alimenteaza cotarea,
 * `corpExpediere` emiterea, si amandoua pleaca din aceleasi `DateExpediere`). Un al
 * doilea constructor ar fi insemnat ca pretul cotat si cel facturat se pot departa fara
 * ca nimic sa se planga.
 *
 * ⚠ SI PRIMESTE `cod`, spre deosebire de FedEx. Rambursul UPS exista, si intra chiar in
 * cotare (`ShipmentServiceOptions.COD`) — deci pretul aratat cumparatorului il include.
 * Un `cod` netrimis ar fi cotat mai ieftin decat se factureaza.
 *
 * ⚠ SI POATE INTOARCE GOL DIN CAUZA VALUTEI. UPS **nu are niciun camp prin care sa ceri
 * valuta raspunsului** — cautat in tot `Rating.yaml`. Daca contul coteaza in EUR,
 * `ofertePosibile` arunca toate ofertele; 12 euro scrisi ca 12 lei ar subfactura
 * transportul de cinci ori. Comerciantul e alertat, o singura data, cu ce e de facut.
 */
async function buildUpsOptions(
  config: UpsConfig,
  destination: { county: string; city: string; postCode?: string; country?: string },
  weightKg: number,
  cod: number,
  labelCustom: string | undefined,
  businessId: string,
): Promise<ShippingOption[]> {
  const date = {
    destinatar: {
      nume: "Client Nou",
      strada: "Strada Principala",
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      codPostal: destination.postCode ?? null,
      telefon: "0700000000",
      email: "client@exemplu.ro",
      tara: destination.country || "RO",
    },
    greutateKg: weightKg,
    ...(cod > 0 ? { ramburs: cod } : {}),
  };

  /*
   * ⚠ Cele doua cauze de esec sunt DESPARTITE, si nu din eleganta.
   *
   * Configurarea gresita e a MAGAZINULUI si opreste cotarea pentru toata lumea — acolo
   * comerciantul TREBUIE alertat, altfel toti cumparatorii primesc tacut tariful fix in
   * loc de cel real.
   *
   * O adresa incompleta e insa a UNUI cumparator. Acolo nu e nimic de reparat in
   * magazin, iar o alerta l-ar invata pe om sa nu se mai uite la alerte.
   */
  const lipsuriConfig = lipsuriConfigurareUps(config);
  if (lipsuriConfig.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.upsConfig",
      businessId,
      `UPS nu poate cota: ${lipsuriConfig.join("; ")}. Pana la reparare, livrarea prin UPS se ofera la tariful fix.`,
    );
    return [];
  }
  if (lipsuriUps(config, date).comanda.length > 0) return [];

  /*
   * ⚠ „Aceeasi localitate" se verifica INAINTE de apel, si e specific romanesc.
   *
   * Ghidul lor de servicii postale, nota 2: „UPS nu presteaza servicii postale in
   * aceeasi localitate pe teritoriul Romaniei." Nu blocam nimic — autoritatea e cotarea
   * lor — dar daca ea vine goala pe o ruta din acelasi oras, atunci stim de ce, si o
   * spunem in loc sa lasam comerciantul sa caute o zi.
   */
  const aceeasiLocalitate = eAceeasiLocalitate(config, date.destinatar);

  const { oferte, alerte } = await tarifeUps(config, corpUps(config, date));
  const r = oferteUps(oferte, config, {
    greutateKg: weightKg,
    taraExpeditor: config.expeditor?.tara ?? "RO",
    taraDestinatar: date.destinatar.tara,
  }, alerte);

  if (r.oferte.length === 0) {
    if (r.valuteRefuzate.length > 0) {
      await alertaPlafonMagazin(
        "getShippingOptions.upsValuta",
        businessId,
        `Contul UPS coteaza in ${r.valuteRefuzate.join(", ")}, iar magazinul lucreaza in lei. `
        + "UPS nu are niciun camp prin care sa ceri valuta raspunsului, si nu convertim noi sumele — "
        + "cere-i reprezentantului UPS tarife in RON. Pana atunci, livrarea prin UPS se ofera la tariful fix.",
      );
    } else if (aceeasiLocalitate) {
      await alertaPlafonMagazin(
        "getShippingOptions.upsAceeasiLocalitate",
        businessId,
        `${AVERTISMENT_ACEEASI_LOCALITATE} Comenzile din orasul tau primesc tariful fix din Setari → Livrare.`,
      );
    } else if (!(destination.postCode ?? "").trim()) {
      /*
       * ⚠ Codul postal e „optional" in schema lor pentru Romania — dar e singurul semnal
       * de zonare ramas, fiindca `StateProvinceCode` nu se trimite (UPS n-are nomenclator
       * de judete romanesti, iar cotarea cere fix doua caractere).
       *
       * Spre deosebire de FedEx, aici NU se iese inainte de apel: la ei codul postal e
       * documentat obligatoriu pentru Romania, la UPS nu. Se incearca deci cotarea, si
       * abia daca ea vine goala se spune de ce ar putea fi.
       */
      await alertaPlafonMagazin(
        "getShippingOptions.upsCodPostal",
        businessId,
        "UPS n-a intors niciun tarif, iar comenzile interne nu au cod postal — formularul il cere doar la "
        + "livrarile in strainatate. Pana atunci UPS apare in checkout la tariful fix din Setari → Livrare, "
        + "iar AWB-ul se emite din pagina comenzii, dupa ce completezi codul postal.",
      );
    }
    return [];
  }

  /*
   * ⚠ „Doar pret de lista" e o problema de BANI, nu o curiozitate.
   *
   * Fara `NegotiatedRateCharges`, pretul intors e cel public — mai mare decat cel pe
   * care il plateste comerciantul. Cauza e mai des decat s-ar crede chiar lipsa lui
   * `ShipFrom.StateProvinceCode`, pe care UPS il cere pentru tarifele negociate si pe
   * care Romania nu-l are. Se spune, o data.
   */
  if (r.doarPretDeLista) {
    await alertaPlafonMagazin(
      "getShippingOptions.upsListaDePreturi",
      businessId,
      "UPS a cotat la preturile de LISTA, nu la tarifele contractului tau. Verifica in portalul UPS ca "
      + "aplicatia si numarul de cont sunt legate de acelasi contract; daca UPS ti-a dat un cod de judet "
      + "de doua caractere, pune-l in configurare la „Judet”.",
    );
  }

  return r.oferte.map((o): ShippingOption => ({
    courier: "ups",
    /* Eticheta comerciantului, cand exista, ramane deasupra numelui serviciului:
       unii isi vand livrarea sub marca proprie. */
    courierLabel: labelCustom ? `${labelCustom} · ${etichetaUps(o)}` : etichetaUps(o),
    deliveryType: "address",
    price: o.pret,
    estimatedDays: o.tranzit ?? undefined,
    upsServiceCode: o.serviceCode,
    upsServiceName: o.serviceName,
  }));
}

/**
 * Termenul de livrare, in cuvinte.
 *
 * ⚠ DHL da tranzitul ca NUMAR (`deliveryCapabilities.totalTransitDays`), spre deosebire de
 * UPS si FedEx, care il dau deja ca text — deci trebuie formulat aici. Formularea e
 * identica cu cea din `etichetaOferta` (`lib/dhl/preturi.ts`), care nu isi exporta ajutorul
 * privat; daca se schimba acolo, se schimba si aici, altfel acelasi rand din checkout ar
 * arata doua forme, una in eticheta si alta sub ea.
 */
function zileDhl(tranzit: number | null): string | undefined {
  if (tranzit === null || !(tranzit > 0)) return undefined;
  return tranzit === 1 ? "o zi lucratoare" : `${tranzit} zile lucratoare`;
}

/**
 * Ofertele DHL Express pentru checkout.
 *
 * ⚠ Foloseste ACELASI constructor de corp ca emiterea (`corpTarife` alimenteaza cotarea,
 * `corpExpediere` emiterea, si amandoua pleaca din aceleasi `DateExpediere`). Un al doilea
 * constructor ar fi insemnat ca pretul cotat si cel facturat se pot departa fara ca nimic
 * sa se planga.
 *
 * ⚠ NU PRIMESTE `cod`, spre deosebire de UPS, si nu fiindca s-ar fi uitat: ramura de
 * deasupra iese cu `continue` pe orice comanda cu plata la livrare, fiindca DHL Express nu
 * vinde ramburs din Romania. Un parametru de ramburs aici ar fi sugerat ca exista drum.
 *
 * ⚠ SI DUCE MAI DEPARTE DOUA CODURI, nu unul. `productCode` e in `required` la emitere —
 * fara el DHL refuza cererea, spre deosebire de UPS, care fara cod de serviciu factureaza
 * tacit cel mai scump produs. Iar `localProductCode` e cel pe care sta tariful contului si
 * nu se poate compune: se copiaza literal din cotare si calatoreste odata cu primul.
 */
async function buildDhlOptions(
  config: DhlConfig,
  destination: { county: string; city: string; postCode?: string; country?: string },
  weightKg: number,
  /**
   * Valoarea MARFII, plafonata cu ce sustine catalogul (`valoareMarfii` din apelant).
   * Fara ea, cotarea si emiterea trimiteau doua corpuri diferite — vezi comentariul de
   * la `valoareComanda` din obiectul de mai jos.
   */
  valoareMarfa: number,
  labelCustom: string | undefined,
  businessId: string,
): Promise<ShippingOption[]> {
  const date = {
    destinatar: {
      nume: "Client Nou",
      strada: "Strada Principala",
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      codPostal: destination.postCode ?? null,
      /* ⚠ Telefonul de proba NU e decor: la DHL `phone` e in `required` pe
         `contactInformation`, si intern, nu doar pe expedierile externe. Fara el cotarea
         cade cu 422 si DHL ar disparea din checkout pe toate magazinele. */
      telefon: "0700000000",
      email: "client@exemplu.ro",
      tara: destination.country || "RO",
    },
    greutateKg: weightKg,
    /*
     * ⚠ VALOAREA DECLARATA, SI LIPSEA — pretul cotat iesea mai mic decat cel facturat.
     *
     * Obiectul asta n-o purta deloc, deci ramura din `corpTarife` care trimite
     * `monetaryAmount[{ typeCode: "declaredValue" }]` nu se atingea niciodata din
     * checkout, desi comentariul ei spune „valoarea declarata intra in cotare fiindca ea
     * trage suprataxele de valoare si asigurarea". Emiterea (`corpExpediere`) o trimite
     * insa mereu, si odata cu ea serviciul `II` cand comerciantul are asigurarea pornita
     * — pe care DHL il tarifeaza, in propriul lor catalog romanesc, cu „55.00 LEI or 1%
     * of insured value, if higher". CE SE RUPEA: cumparatorul vedea in checkout un pret
     * cu cel putin 55 de lei pe colet sub cel care ajunge pe factura DHL, iar magazinul
     * livra in pierdere pe FIECARE comanda, fara nimic in interfata care sa lege cele
     * doua sume. Cotarea si emiterea pleaca dinadins din acelasi `DateExpediere` tocmai
     * ca sa nu se poata departa.
     *
     * ⚠ E marfa, nu totalul: transportul nu intra in suma pe care o declaram, altfel
     * pretul cotat s-ar hrani din el insusi. Vezi `valoareMarfii` in `getShippingOptions`
     * pentru sursa si pentru plafonare.
     */
    valoareComanda: valoareMarfa,
  };

  /*
   * ⚠ Cele doua cauze de esec sunt DESPARTITE, si nu din eleganta.
   *
   * Configurarea gresita e a MAGAZINULUI si opreste cotarea pentru toata lumea — acolo
   * comerciantul TREBUIE alertat, altfel toti cumparatorii primesc tacut tariful fix in loc
   * de cel real.
   *
   * O adresa incompleta e insa a UNUI cumparator. Acolo nu e nimic de reparat in magazin,
   * iar o alerta l-ar invata pe om sa nu se mai uite la alerte. Singura exceptie e codul
   * postal, mai jos, si are motivul ei.
   */
  const lipsuriConfig = lipsuriConfigurareDhl(config);
  if (lipsuriConfig.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.dhlConfig",
      businessId,
      `DHL nu poate cota: ${lipsuriConfig.join("; ")}. Pana la reparare, livrarea prin DHL se ofera la tariful fix.`,
    );
    return [];
  }

  /*
   * ⚠⚠ CODUL POSTAL, SI E LECTIA FEDEX REPETATA — a doua oara la fel, deci nu e intamplare.
   *
   * DHL cere codul postal al destinatarului si il VERIFICA: nomenclatorul lor
   * `countryPostalcodeFormat` da pentru Romania randul `999999 | 6 | RO | ROMANIA`, iar un
   * cod care nu iese pe format cade cu `420506 Postcode not found`. Checkout-ul Edinio nu-l
   * colecteaza la comenzile interne — formularul randeaza campul DOAR pentru livrarile in
   * strainatate (vezi si memoria `cod-postal-lipsa-in-checkout`) — deci pe comenzile
   * romanesti iesim de aici de fiecare data, si asta e starea NORMALA, nu o scapare.
   *
   * Fara alerta, comerciantul ar vedea „conexiunea merge" in configurarea DHL si un tarif
   * fix in magazin, la nesfarsit, fara nimic care sa lege cele doua — adica exact clasa
   * „integrare care nu face nimic". Se ridica o data pe ora pe magazin si spune ce e de
   * facut si ce merge totusi.
   *
   * ⚠ SI SE IESE INAINTE DE APEL, ca la FedEx si spre deosebire de UPS: la DHL codul postal
   * romanesc e documentat obligatoriu, deci cererea ar fi refuzata oricum si ar consuma
   * degeaba din cota contului. `lipsesteCodulPostal` deosebeste cazul asta de restul
   * lipsurilor tocmai ca alerta sa nu plece si pentru o adresa fara telefon sau fara strada,
   * care chiar sunt ale cumparatorului.
   */
  const l = lipsuriDhl(config, date);
  if (l.comanda.length > 0) {
    if (lipsesteCodulPostalDhl(l)) {
      await alertaPlafonMagazin(
        "getShippingOptions.dhlCodPostal",
        businessId,
        "DHL cere codul postal al destinatarului — sase cifre pentru Romania, si il verifica pe format — "
        + "iar checkout-ul nu il colecteaza la livrarile interne. Pana atunci DHL apare in checkout la "
        + "tariful fix din Setari → Livrare, iar AWB-ul se emite din pagina comenzii, dupa ce completezi "
        + "codul postal.",
      );
    }
    return [];
  }

  const { oferte, avertismente } = await tarifeDhl(config, corpDhl(config, date));
  const r = oferteDhl(oferte, config, {
    greutateKg: weightKg,
    taraExpeditor: config.expeditor?.tara ?? "RO",
    taraDestinatar: date.destinatar.tara,
  }, avertismente);

  if (r.oferte.length === 0) {
    /*
     * ⚠ Valuta refuzata e o problema de CONT, nu de adresa — deci se alerteaza.
     *
     * Un cont DHL care nu factureaza in lei nu se repara din cod si nu se repara cu un curs:
     * 452 de euro scrisi ca 452 de lei ar subfactura transportul de cinci ori. Se rezolva la
     * reprezentantul DHL, iar comerciantul trebuie sa afle ca acolo e drumul.
     */
    if (r.valuteRefuzate.length > 0) {
      await alertaPlafonMagazin(
        "getShippingOptions.dhlValuta",
        businessId,
        `Contul DHL coteaza in ${r.valuteRefuzate.join(", ")}, iar magazinul lucreaza in lei. `
        + "Nu convertim noi sumele — cere-i reprezentantului DHL Express tarife in RON. "
        + "Pana atunci, livrarea prin DHL se ofera la tariful fix.",
      );
    } else {
      /*
       * ⚠ ZERO PRODUSE VINE PE UN HTTP 200, nu pe o eroare, si de aia trebuie spus.
       *
       * Codurile lor `996`/`1001` („The requested product(s) not available based on your
       * search criteria") si `1004` („Product not available between this origin and
       * destination") sosesc toate cu 200 si cu `products: []`. Fara semnalul asta, cotarea
       * „reuseste" de fiecare data si nu se vede nicaieri de ce checkout-ul arata tarif fix.
       *
       * Avertismentele LOR intra in mesaj cand exista: seria `410501`-`410515`
       * („Pickup/Delivery PL fallback rule applied") inseamna ca DHL a ales singur o
       * locatie fiindca adresa noastra era ambigua, si e singura explicatie pe care o da
       * cineva.
       */
      await alertaPlafonMagazin(
        "getShippingOptions.dhlFaraProduse",
        businessId,
        "DHL n-a intors niciun produs pentru destinatia asta"
        + (r.alerte.length > 0 ? `: ${r.alerte.join("; ")}` : " (raspuns 200 cu lista goala)")
        + ". Verifica la reprezentantul DHL ce produse iti da contul pe ruta asta, si ce ai bifat la "
        + "„Produse permise” in configurare. Pana atunci, livrarea prin DHL se ofera la tariful fix.",
      );
    }
    return [];
  }

  /*
   * ⚠ „Cere acord prealabil" e o insusire a PRODUSULUI, nu un raspuns despre contul asta —
   * deci nu poate fi o poarta, dar nici nu poate fi tacuta.
   *
   * DHL le marcheaza cu `isCustomerAgreement: true`, adica „the product only can be offered
   * to customers with prior agreement". Daca acordul lipseste, cotarea trece si EMITEREA
   * cade, cu `8003` („Account not allowed for this service") sau `8036` — adica pierderea e
   * o comanda blocata pe un curier fara anulare de expediere. Merita spus inainte, nu dupa.
   */
  if (r.cerContract.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.dhlAcordPrealabil",
      businessId,
      `DHL a intors produse care cer acord prealabil pe contul tau: ${r.cerContract.join(", ")}. `
      + "Ele se coteaza si se arata in checkout, dar daca acordul lipseste, AWB-ul cade la emitere cu "
      + "8003 sau 8036. Intreaba-ti reprezentantul DHL daca le ai in contract; daca nu, scoate-le din "
      + "„Produse permise” in configurare.",
    );
  }

  return r.oferte.map((o): ShippingOption => ({
    courier: "dhl",
    /* Eticheta comerciantului, cand exista, ramane deasupra numelui produsului:
       unii isi vand livrarea sub marca proprie. */
    courierLabel: labelCustom ? `${labelCustom} · ${etichetaDhl(o)}` : etichetaDhl(o),
    deliveryType: "address",
    price: o.pret,
    estimatedDays: zileDhl(o.tranzit),
    dhlProductCode: o.productCode,
    dhlProductName: o.productName,
    /* ⚠ `null` devine `undefined`, nu sirul „null": campul e optional pe `ShippingOption` si
       calatoreste pana in `shipping_address`, unde un „null" scris ca text ar fi trimis mai
       departe la emitere drept cod local valid. */
    dhlLocalProductCode: o.localProductCode ?? undefined,
  }));
}

/**
 * Ofertele Shipo pentru checkout.
 *
 * ⚠ Foloseste ACELASI constructor de corp ca emiterea (`corpTarife` alimenteaza
 * cotarea, `corpExpediere` emiterea, si amandoua pleaca din aceleasi
 * `DateExpediere`). Un al doilea constructor ar fi insemnat ca pretul cotat si
 * cel facturat se pot departa fara ca nimic sa se planga.
 *
 * ⚠ Se citesc DOUA liste, nu una: tarifele si serviciile. Tipul adresei
 * (`recipient_address_type`) sta doar in a doua, iar fara el n-am sti care oferta
 * e la locker — si un serviciu de locker oferit ca livrare la domiciliu ar cadea
 * la emitere, dupa ce clientul a platit. Vezi `ofertePosibile`.
 */
async function buildShipoOptions(
  config: ShipoConfig,
  destination: { county: string; city: string; postCode?: string },
  weightKg: number,
  cod: number,
  labelCustom: string | undefined,
  businessId: string,
): Promise<ShippingOption[]> {
  const date = {
    destinatar: {
      nume: "Client Nou",
      strada: "Strada Principala",
      numar: "1",
      oras: destination.city,
      judet: destination.county,
      codPostal: destination.postCode ?? null,
      telefon: "0700000000",
      email: "client@exemplu.ro",
    },
    greutateKg: weightKg,
    ramburs: cod,
    felLivrare: "domiciliu" as const,
    numarColete: 1,
  };

  /*
   * ⚠ Cele doua cauze de esec sunt DESPARTITE, si nu din eleganta.
   *
   * Configurarea gresita e a MAGAZINULUI si opreste cotarea pentru toata lumea —
   * acolo comerciantul TREBUIE alertat, altfel toti cumparatorii primesc tacut
   * tariful fix in loc de cel real.
   *
   * O adresa incompleta e insa a UNUI cumparator (tipic: „Bucuresti" fara sector).
   * Acolo nu e nimic de reparat in magazin, iar o alerta l-ar invata pe om sa nu
   * se mai uite la alerte. Se cade tacut pe tariful fix.
   */
  const lipsuriConfig = lipsuriConfigurareShipo(config);
  if (lipsuriConfig.length > 0) {
    await alertaPlafonMagazin(
      "getShippingOptions.shipoConfig",
      businessId,
      `Shipo nu poate cota: ${lipsuriConfig.join("; ")}. Pana la reparare, livrarea prin Shipo se ofera la tariful fix.`,
    );
    return [];
  }
  /* La cotare nu stim inca serviciul, deci se verifica doar ce e comun: adresa. */
  if (lipsuriShipo(date, { recipient_address_type: "address" }).length > 0) return [];

  const [t, s] = await Promise.all([
    tarifeShipo(config, corpShipo(config, date)),
    serviciiShipo(config),
  ]);

  return oferteShipo(t, s, config, { cuRamburs: cod > 0 }).map((o): ShippingOption => ({
    courier: "shipo",
    /* Eticheta comerciantului, cand exista, ramane deasupra numelui curierului:
       unii isi vand livrarea sub marca proprie. */
    courierLabel: labelCustom ? `${labelCustom} · ${etichetaShipo(o)}` : etichetaShipo(o),
    deliveryType: o.laPunct ? "locker" : "address",
    price: o.pret,
    shipoRateId: o.rateId,
    shipoCourierSlug: o.courierSlug || undefined,
    shipoCourierName: o.numeCurier || undefined,
  }));
}

// ─── Colete Online live courier offers ───────────────────────────────────────

/**
 * Fetch the live Colete Online offers (one per courier service). County/city go
 * as plain names — the CO nomenclature keeps diacritics and the priceMinimal
 * validation strategy accepts a locality-only address. [] on no offers (caller
 * falls back to the flat price). The repayment routing (cash vs bank account)
 * mirrors the merchant's config so the COD fee matches the final AWB price.
 */
async function buildColeteOptions(
  config: COConfig,
  /* ⚠ `cod` scos din tip, ca la Woot si din acelasi motiv. Vezi nota de la `buildWootOptions`. */
  destination: { county: string; city: string },
  weightKg: number,
  /** Rambursul cu pragul serverului sub el. Vezi `rambursDeCotat` in `getShippingOptions`. */
  rambursCotat: number,
  customLabel?: string,
  /* ⚠ Regimul MAGAZINULUI. Vezi nota de deasupra buclei de curieri. */
  tvaPeDeasupra = false,
): Promise<ShippingOption[]> {
  const token = await getCOToken(config.client_id, config.client_secret);
  const result = await fetchCOPrices(
    token,
    config.sandbox ?? false,
    config.sender,
    {
      name: "Client",
      phone: "0700000000",
      county: destination.county,
      city: destination.city,
      postal_code: "",
      street: destination.city,
      street_number: "",
    },
    [{ type: "package", weight: weightKg, length: 30, width: 20, height: 10, content: "Comanda" }],
    rambursCotat > 0 ? rambursCotat : 0,
    {
      repaymentType: config.repayment_type ?? "cash",
      repaymentIban: config.repayment_iban,
      repaymentHolder: config.repayment_holder,
    },
  );

  return (result.list ?? [])
    .filter((item) => item?.service?.id && item?.price?.total > 0)
    .flatMap((item): ShippingOption[] => {
      /*
       * ⚠ `price.noVat` e declarat NEOPTIONAL in tipul nostru (`colete.ts:69`), dar tipul e
       * scris de mana, fara nicio garda la rulare, si nu exista in depozit niciun raspuns
       * real care sa fixeze relatia `total` / `noVat`. Deci pe regim net se verifica la
       * rulare, iar necredibil inseamna „nu stim": oferta se arunca, si daca raman zero
       * apelantul cade pe tariful fix al zonei. La FAN campul e chiar `number | null`
       * tocmai fiindca uneori lipseste.
       */
      const brut = Math.round(item.price.total * 100) / 100;
      let pret = brut;
      if (tvaPeDeasupra) {
        const net = Number(item.price?.noVat);
        if (!Number.isFinite(net) || net <= 0 || net > item.price.total) return [];
        pret = Math.round(net * 100) / 100;
      }
      return [{
        courier: "colete",
        courierLabel: addrLabel(customLabel, item.service.courierName),
        deliveryType: "address",
        price: pret,
        coleteServiceId: item.service.id,
        coleteServiceName: `${item.service.courierName} — ${item.service.name}`,
      }];
    })
    .sort((a, b) => a.price - b.price);
}

// ─── Get lockers ─────────────────────────────────────────────────────────────

/*
 * Lista de lockere e IDENTICA pentru toti cumparatorii unui magazin si se schimba
 * rar, deci se tine cateva minute in memoria instantei. Doua castiguri, amandoua
 * legate de acelasi defect: apelul platit se face o data la zece minute in loc de
 * o data pe cumparator (deci plafonul de mai jos aproape nu mai e atins de trafic
 * cinstit), iar cand plafonul E totusi epuizat mai exista ceva de livrat in loc de
 * lista goala.
 *
 * Per instanta, ca orice `CacheScurt`: cel mai rau caz e ca doua instante fac
 * fiecare cate un apel. Numarul de intrari e mic dinadins — o intrare poate tine
 * cateva mii de lockere si sunt cateva magazine calde pe instanta.
 */
const CACHE_LOCKERE = new CacheScurt<LockerItem[]>(10 * 60_000, 40);

/**
 * Setarile de curier ale magazinului, cat ii trebuie listei de lockere.
 *
 * ⚠ NU E EXPORTATA, si nici nu are voie sa fie: fisierul e `"use server"`, unde
 * fiecare export devine o usa chemabila din browser. Randul asta citeste credentiale.
 */
async function citesteSetarileLockerelor(businessId: string) {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("store_settings")
    .select("sameday_config, fan_courier_config, dpd_config, cargus_config, gls_config, posta_config, innoship_config, packeta_config, smartship_config, shipo_config, ups_config, curiera_config, epacket_config")
    .eq("business_id", businessId)
    .single();
  return data;
}

type SetariLockere = NonNullable<Awaited<ReturnType<typeof citesteSetarileLockerelor>>>;

/*
 * ⚠ DE CE UN AL DOILEA CACHE, SI NU O CITIRE DIRECTA.
 *
 * Amprenta configului intra in cheia listei de lockere, deci setarile trebuie citite
 * INAINTE de cache. Citite direct, fiecare cerere ar fi ajuns in baza, si tocmai pe
 * drumul unde azi un raspuns din cache nu costa nimic: plafonul durabil sta MAI JOS
 * dinadins, ca sa nu-l consume cumparatorii cinstiti, deci n-ar fi oprit pe nimeni.
 * Adica o amplificare fara plafon pe baza noastra, platita ca sa reparam altceva.
 *
 * Asa, baza e atinsa cel mult o data la treizeci de secunde pe magazin si pe instanta.
 * Acelasi tipar si acelasi pret ca la `motivContInactiv` (`subscription-server.ts:55`),
 * care sta pe drumul fiecarui AWB.
 *
 * ⚠ COMPROMISUL, pe fata: un cont de curier tocmai schimbat se vede in cel mult
 * treizeci de secunde, nu pe loc. Fata de cele zece minute de lista veche pe care le
 * repara, e un schimb bun.
 */
const CACHE_SETARI_LOCKERE = new CacheScurt<SetariLockere | null>(30_000, 200);

/** Filtrarea pe oras se face DUPA cache: cache-ul tine lista intreaga a magazinului. */
function filtreazaOras(lockere: LockerItem[], city?: string): LockerItem[] {
  return city ? lockere.filter((l) => cityMatches(l.city, city)) : lockere;
}

/** Singurii curieri care au ramuri mai jos. Orice altceva iesea oricum cu []. */
// `CURIERI_CU_LOCKERE` sta in `@/lib/shipping/curieri-cu-puncte`: o citeste si panoul de livrare.

/**
 * Un punct de ridicare, cu fisa lui semnata de server.
 *
 * Acelasi tipar ca `ShippingOptionSemnata` de mai sus, si din acelasi motiv: ce serveste serverul
 * poarta dovada ca el l-a servit.
 */
export type PunctSemnat = LockerItem & { token: string };

/**
 * Lista de puncte de ridicare, fiecare SEMNAT.
 *
 * ═══ ⚠ DE CE E UN INVELIS SUBTIRE, SI NU SE SEMNEAZA IN RAMURI ═══
 *
 * Fiindca `puncteleDeLaCurier` are PATRUZECI SI SASE de puncte de iesire, din care PAISPREZECE pot
 * duce puncte: treisprezece ramuri de curier plus iesirea din cache, care nu apartine niciunei ramuri
 * si care serveste marea majoritate a cererilor. Numarate una cate una, nu estimate (recensamant
 * refacut pe 07.10.2026, la intrarea e-packet: 52 de `return` in corp, din care 6 in functiile
 * interioare de cache; inainte erau 43 si 13, iar la Curiera 40 si 12).
 *
 * ⚠ Cablata ramura cu ramura, ar fi fost paisprezece copii ale aceleiasi chemari, iar prima iesire
 * noua scrisa de altcineva ar fi plecat NESEMNATA. Exact defectul consemnat mai sus la cotatii,
 * pentru care s-a scris `semneazaOptiuni`, si care acolo chiar se intamplase o data.
 *
 * ⚠ SI DE CE NU IN `filtreazaOras`, care pare palnia. Fiindca nu e: steagul `filtreaza` il sare la
 * UPS, la Shipo si la e-packet, deci ar fi ratat patru din cele paisprezece drumuri. Si nu oricare, ci
 * tocmai curierii la care punctul bucurestean isi scrie orasul cum vrea, adica singurii la care
 * verificarea de la comanda n-ar avea nici macar potrivirea de oras drept plasa de rezerva.
 *
 * ⚠ SI DE CE NU INAUNTRUL LUI `iaSau`. Acolo tokenul ar intra in `CACHE_LOCKERE` si ar fi servit
 * imbatranit vreme de zece minute, iar intelesul cache-ului s-ar fi schimbat pe tacute. Semnat la
 * iesire, cache-ul ramane o lista curata si fiecare cumparator primeste un token proaspat.
 *
 * ⚠ SI DE CE AICI, IN AFARA TUTUROR LUI `try`. `secret()` ARUNCA fara cheie, dinadins. Pusa
 * inauntrul unei ramuri, aruncarea ar fi fost inghitita de `catch`-ul de acolo (sunt paisprezece, numarate) si
 * s-ar fi facut `return []`, adica un raspuns care arata exact ca „magazinul asta n-are puncte".
 *
 * ⚠ SI CE NU SE SCHIMBA, ca sa nu promita randul de mai sus mai mult decat face: CUMPARATORUL vede
 * „nu sunt puncte" in amandoua cazurile, fiindca `CourierSelector` incheie cererea cu
 * `.catch(() => setLockers([]))`. Deosebirea e la celalalt capat si tot acolo conteaza: din invelis
 * aruncarea iese din actiunea de server si e jurnalizata ca esec, iar in panoul comerciantului
 * `SamedayAwbModal` o arata ca „nu am putut citi lista". Inghitita de un `catch` de ramura, ar fi
 * ramas un `console.error` si o lista goala care nu se deosebeste de un magazin neconfigurat, deci
 * nimeni n-ar fi cautat cheia lipsa.
 */
export async function getLockers(
  businessId: string,
  courier: string,
  city?: string,
  codAmount?: number,
  retea?: string,
): Promise<PunctSemnat[]> {
  const puncte = await puncteleDeLaCurier(businessId, courier, city, codAmount, retea);
  /*
   * ⚠ Lista goala iese INAINTE de `secret()`. Altfel un magazin fara niciun curier configurat ar
   * fi cerut cheia de semnare ca sa nu semneze nimic, si ar fi cazut zgomotos pe drumul cel mai
   * nevinovat din toate.
   */
  if (puncte.length === 0) return [];
  /*
   * ⚠ RETEAUA E HOTARATA DE SERVER, prin regula tinuta intr-un singur loc. Al cincilea argument
   * poarta patru lucruri diferite dupa curier, iar la UPS poarta chiar JUDETUL cumparatorului:
   * semnat asa cum vine, fiecare comanda UPS la punct ar fi cazut la verificare. Vezi
   * `reteaua-punctului.ts`, unde e scris si de ce regula nu poate trai in fisierul asta.
   */
  const ident = { businessId, curier: courier, retea: reteauaPunctului(courier, retea) };
  return puncte.map((p) => ({ ...p, token: semneazaPunctul(ident, p) }));
}

async function puncteleDeLaCurier(
  businessId: string,
  courier: string,
  city?: string,
  /** COD amount of the order — Cargus Ship & Go points individually accept or refuse ramburs. */
  codAmount?: number,
  /**
   * ⚠ Reteaua de lockere, cand curierul are mai multe.
   *
   * Doar SmartShip are: easybox (Sameday) si FANbox (FAN Courier) sunt
   * nomenclatoare DIFERITE, cu id-uri din spatii diferite, iar la emitere se
   * folosesc curieri diferiti. Amestecate intr-o singura lista, cumparatorul ar
   * putea alege un FANbox care pleaca apoi ca easybox — si ar nimeri alt punct,
   * sau ar cadea cu 806.
   *
   * Valoarea vine din optiunea aleasa (`ShippingOption.smartshipLockerNet`), deci
   * de la client — de aia intra si in cheia de cache si e ingustata mai jos la
   * cele doua valori cunoscute.
   */
  retea?: string,
): Promise<LockerItem[]> {
  // Aceeasi expunere ca la cotatii: apel public → API platit de curier, pe
  // credentialele comerciantului. Vezi comentariul din getShippingOptions.
  const ip = clientIpFromHeaders(await headers());
  if (!rateLimit(`lockers:${ip}`, 10, 60_000)) return [];

  /*
   * `cod` intra in cheia de cache fiindca la Cargus punctele care nu accepta
   * ramburs se scot INAINTE de cache: steagul `serviceCod` nu supravietuieste in
   * `LockerItem`, deci o comanda cu ramburs si una fara nu pot imparti aceeasi
   * lista.
   */
  /*
   * ⚠ `retea` se ingusteaza AICI, inainte de orice folosire: vine de la client si
   * intra si in cheia de cache. Nefiltrata, cineva ar putea umple cache-ul cu
   * chei inventate — acelasi rationament ca la plafonul din `CacheScurt`.
   */
  /*
   * ⚠ INGUSTAREA STA IN `reteaua-punctului.ts`, NU AICI, de pe 15.09.2026. Aceeasi regula o cere si
   * plasarea comenzii, cand verifica semnatura punctului. Scrisa in doua locuri, cele doua copii
   * s-ar fi despartit la prima corectura, si despartirea lor nu arata ca o eroare: arata ca fiecare
   * comanda cinstita la punct cade cu motivul „semnatura".
   */
  const reteaLockere = reteaSmartship(retea);
  /*
   * ⚠ La Shipo, `retea` poarta altceva: `rate_id`-ul serviciului ales.
   *
   * Punctele lor NU se cer pe curier, ci pe SERVICIU — curierul si tipul punctului
   * (locker sau PUDO) sunt deduse de ei din `rate_id`. Doua servicii ale aceluiasi
   * curier pot da liste diferite, deci discriminantul de cache trebuie sa fie
   * serviciul, nu reteaua.
   *
   * Se ingusteaza la cifre din acelasi motiv ca `reteaLockere`: valoarea vine de
   * la client si intra in cheia de cache.
   */
  const rateIdShipo = serviciulShipo(retea);
  /*
   * ⚠ La FAN, `retea` poarta TIPUL PUNCTULUI: `fanbox`, `paypoint` sau `office`.
   *
   * Sunt trei nomenclatoare diferite, cerute prin acelasi endpoint cu alt `type=`. Se
   * ingusteaza aici, ca `reteaLockere` si `rateIdShipo`, si din acelasi motiv: valoarea
   * vine de la client si intra in cheia de cache.
   *
   * ⚠ Lipsa inseamna `fanbox`, nu „nicio retea": pana pe 13.09.2026 aia era singura
   * oferita, iar optiunile vechi din browserul unui cumparator nu poarta inca tipul.
   */
  const tipPunctCerut = tipPunctFanCuImplicit(retea);
  /*
   * ⚠ La Sameday, `retea` poarta nomenclatorul cerut: `easybox` sau `pudo`.
   *
   * Se ingusteaza AICI, ca `reteaLockere` si `rateIdShipo`, si din acelasi motiv: valoarea vine de
   * la client si intra si in cheia de cache. Lipsa inseamna `easybox`, purtarea de pana acum.
   */
  const reteaSamedayCeruta = reteaSameday(retea);
  const discriminant =
    courier === "smartship" ? `:${reteaLockere}`
    /*
     * ⚠ FARA ASTA, CELE TREI RETELE FAN AR IMPARTI O SINGURA INTRARE DE CACHE.
     *
     * Primul cumparator care deschide lista de FANbox-uri ar umple cache-ul, iar
     * urmatorul, care a ales PayPoint, ar primi tot dulapurile: ar alege un punct
     * care nu e in reteaua lui, si emiterea l-ar refuza. Acelasi rationament ca la
     * Shipo si UPS mai jos.
     */
    : courier === "fan-courier" ? `:${tipPunctCerut}`
    /*
     * ⚠ La Shipo intra SI localitatea, fiindca lista din cache e a UNUI oras si
     * nimic n-o mai taie la iesire (vezi `filtreaza`). Fara ea, primul cumparator
     * din Cluj ar umple cache-ul si urmatorul, din Iasi, ar primi lockerele clujene.
     * Se normalizeaza prin `localitateShipo`, ca „Sector 3" si „Bucuresti" sa
     * imparta aceeasi intrare in loc sa faca sase.
     */
    : courier === "shipo" ? `:${rateIdShipo}:${localitateShipo(city ?? "", null).toLowerCase()}`
    /*
     * ⚠ La UPS intra tot localitatea, si din ACELASI motiv ca la Shipo: `Locator`
     * cauta punctele PE ORAS, deci lista din cache e a unui singur oras, si nimic
     * n-o mai taie la iesire (vezi `filtreaza`). Fara ea, primul cumparator din Cluj
     * ar umple cache-ul si urmatorul, din Iasi, ar primi punctele clujene.
     * Se normalizeaza prin `orasUps`, ca „Sector 3" si „Bucuresti" sa imparta
     * aceeasi intrare in loc sa faca sase.
     */
    : courier === "ups" ? `:${orasUps(city ?? "", retea ?? null).toLowerCase()}`
    /*
     * ⚠ ACELASI MOTIV CA LA FAN: Sameday are DOUA nomenclatoare sub acelasi `deliveryType`.
     *
     * Primul cumparator care deschide lista de easybox-uri ar umple cache-ul, iar urmatorul, care
     * a ales un punct Sameday, ar primi tot dulapurile: ar alege un punct care nu e in reteaua
     * lui, si emiterea l-ar refuza.
     */
    : courier === "sameday" ? `:${reteaSamedayCeruta}`
    /*
     * ⚠ La e-packet intra LOCALITATEA, ca la Shipo si UPS: punctele se cer pe localitatea lor, deci
     * lista din cache e a unui singur oras, si nimic n-o mai taie la iesire. Reteaua NU intra aici:
     * e in configurare, deci in amprenta din `cheiaLockerelor`.
     */
    : courier === "epacket" ? `:${(city ?? "").trim().toLowerCase()}`
    : "";

  /*
   * Cache-ul se consulta INAINTE de plafon, si asta e jumatate din reparatie: un
   * raspuns care nu costa niciun apel platit n-are ce buget sa consume. Altfel
   * cumparatorii cinstiti epuizau chiar ei contorul care apara apelul, iar apoi
   * ramaneau fara niciun locker de ales — tacut, fiindca lista goala nu produce
   * niciun mesaj in interfata.
   */
  /*
   * ⚠ La Shipo NU se mai filtreaza dupa oras, nici aici, nici la iesirea de mai jos.
   *
   * Filtrarea compara orasul comenzii („Bucuresti") cu cel al punctului — iar
   * punctele lor bucurestene spun „Sectorul 4". Deci `filtreazaOras` le-ar taia pe
   * TOATE, exact dupa ce cautarea dupa coordonate le-a gasit corect.
   *
   * Si trebuie sa fie aceeasi hotarare in AMANDOUA locurile: filtrat doar la cache
   * hit, prima cerere ar fi intors lista intreaga si a doua o lista goala — adica
   * un defect care apare abia la al doilea cumparator, si numai in Bucuresti.
   */
  /*
   * ⚠ UPS e in aceeasi tabara cu Shipo, si tot pentru localitati: punctele lor
   * bucurestene isi scriu orasul cum vor („Sector 4", un nume de cartier), iar
   * `filtreazaOras` le-ar taia pe TOATE exact dupa ce `Locator` le-a gasit corect.
   *
   * ⚠ Si trebuie sa fie aceeasi hotarare in AMANDOUA locurile — la cache miss si la
   * cache hit. Filtrat doar la hit, prima cerere ar intoarce lista intreaga si a doua
   * o lista goala: un defect care apare abia la al doilea cumparator.
   */
  /* ⚠ e-packet tot asa: orasul punctului e localitatea LOR („Sectorul 3 (Bucuresti)"). */
  const filtreaza = courier !== "shipo" && courier !== "ups" && courier !== "epacket";

  /*
   * ⚠ CURIERUL NECUNOSCUT SE REFUZA INAINTEA ORICAREI CITIRI, si de azi chiar
   * inaintea cache-ului: `courier` vine de la client si e liber, deci un nume
   * inventat nu trebuie sa coste nici macar interogarea de setari de mai jos.
   */
  if (!CURIERI_CU_LOCKERE.has(courier)) return [];

  /*
   * ⚠ SETARILE SE CITESC INAINTEA CACHE-ULUI, FIINDCA CHEIA LUI LE CUPRINDE.
   *
   * Pana azi cheia era `magazin:curier:ramburs` plus discriminantul de retea, si
   * nimic din config. Comerciantul care isi schimba contul de curier (parola rotita,
   * alt contract, alta retea) primea zece minute lista veche, adusa cu creditele
   * contului vechi, si n-avea nicio cale s-o grabeasca: `CacheScurt` e PER INSTANTA,
   * deci o stergere la salvare ar fi golit o singura instanta din cate sunt calde.
   *
   * De aceea leacul sta in CHEIE, nu in stergere: cu amprenta configului in ea,
   * contul nou citeste de la alta cheie, iar intrarea veche se stinge singura.
   */
  const settings = await CACHE_SETARI_LOCKERE.iaSau(businessId, () => citesteSetarileLockerelor(businessId));
  if (!settings) return [];

  const cheieCache = cheiaLockerelor({
    businessId,
    curier: courier,
    esteRamburs: !!(codAmount && codAmount > 0),
    discriminant,
    config: settings,
  });

  const dinCache = CACHE_LOCKERE.get(cheieCache);
  if (dinCache) return filtreaza ? filtreazaOras(dinCache, city) : dinCache;

  const [limIp, limBiz] = await Promise.all([
    consumaLimita(`lockers:ip:${ip}`, 30, 600),
    consumaLimita(`lockers:biz:${businessId}`, 300, 600),
  ]);
  if (!limIp.permis || !limBiz.permis) {
    // Cache-ul e verificat mai sus, deci aici chiar nu exista ce livra. Ramane un
    // esec, dar unul in care cumparatorul are in continuare optiunile de livrare
    // la adresa — spre deosebire de cotatii, unde lista goala inseamna fundatura.
    if (!limBiz.permis) {
      await alertaPlafonMagazin(
        "getLockers.plafonMagazin",
        businessId,
        "Plafonul de lockere pe magazin e epuizat; lista de lockere nu mai poate fi reimprospatata",
      );
    }
    return [];
  }

  if (courier === "ups") {
    /*
     * ⚠ PUNCTELE UPS SE CAUTA DUPA ORAS, NU DUPA COORDONATE.
     *
     * `Locator` accepta si geocod, dar noi n-avem coordonatele cumparatorului in
     * checkout — avem orasul si judetul din formular. Iar `PostcodePrimaryLow` e
     * documentat „Required **if the user does not submit the City, State/Province
     * address combination**", deci orasul + judetul sunt de ajuns.
     *
     * ⚠ Si adresa are ALTA GRAMATICA in Locator decat in restul API-ului:
     * `PoliticalDivision2` = orasul, `PoliticalDivision1` = judetul. Traducerea se face
     * intr-un singur loc, in `puncte()`.
     */
    const config = settings.ups_config as UpsConfig | null;
    if (!upsGata(config) || !config.puncte_activate) return [];

    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => (await puncteUps(config, {
          /*
           * ⚠ ORASUL NORMALIZAT, nu cel brut din formular.
           *
           * Din 15.08.2026 checkout-ul cere „Sector 1"…„Sector 6" in Bucuresti, iar UPS
           * nu stie ce e un sector: cautat `sector` in toate cele cincisprezece fisiere
           * OpenAPI ale lor — ZERO potriviri. Trimis brut, `Locator` ar fi cautat un
           * oras inexistent si ar fi intors lista goala **in cel mai mare oras al tarii**.
           *
           * ⚠ Si cheia de cache foloseste tot `orasUps`, deci netrecut prin el aici,
           * raspunsul gol al unui cumparator din „Sector 3" ar fi fost servit si
           * urmatorului care scrie corect „Bucuresti".
           */
          oras: orasUps(city ?? "", retea ?? null),
          /* ⚠ Al cincilea parametru poarta JUDETUL la UPS — vezi `CourierSelector`. */
          judet: (retea ?? "").trim(),
          tara: "RO",
        })).map((p) => ({
          /* ⚠ `PublicAccessPointID`, nu `LocationID`: despre al doilea documentatia lor
             spune verbatim „Do not expose the Location ID". */
          id: p.id,
          name: p.nume,
          address: p.adresa,
          city: p.oras,
          county: p.judet,
          postCode: p.codPostal,
          lat: p.lat,
          lng: p.lng,
        })),
        (v) => v.length === 0,
        60_000,
      );
      /*
       * ⚠ NU se filtreaza dupa oras, aceeasi hotarare ca la Shipo: punctele lor
       * bucurestene isi scriu orasul cum vor (sector, cartier), iar un filtru pe nume
       * le-ar taia pe toate exact dupa ce cautarea le-a gasit corect.
       */
      return toate;
    } catch (e) {
      console.error("[shipping] UPS access points failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "sameday") {
    const config = settings.sameday_config as SamedayConfig | null;
    if (!config?.enabled) return [];
    try {
      // TTL scurt la lista goala: un raspuns gol e de obicei o configurare
      // tocmai reparata, nu adevarul despre magazin.
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => {
          /*
           * ⚠ DOUA RETELE, DOUA NOMENCLATOARE, si nu se suprapun: 7.021 de dulapuri fata de
           * 6.706 puncte PUDO, masurat pe contul de productie. Id-urile vin din spatii diferite,
           * iar AWB-ul le cere pe campuri si pe servicii diferite. Vezi `sameday/ultima-mila.ts`.
           */
          const brute = reteaSamedayCeruta === "pudo"
            ? await puncteOohSameday(config)
            : await getSamedayLockers(config);
          return brute.map((l) => ({
            id: String(l.lockerId),
            name: l.name,
            address: l.address,
            city: l.city,
            county: l.county,
            lat: l.lat,
            lng: l.lng,
          }));
        },
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Sameday lockers failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "fan-courier") {
    const config = settings.fan_courier_config as FanCourierConfig | null;
    if (!config?.enabled) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          (await getFanCourierPickupPoints(config.username, config.password, tipPunctCerut)).map((p) => ({
            id: p.id,
            name: p.name,
            address: `${p.address.street} ${p.address.streetNo}, ${p.address.locality}`,
            city: p.address.locality,
            county: p.address.county,
            lat: Number(p.latitude),
            lng: Number(p.longitude),
            /* ⚠ FAN chiar trimite programul, iar pana azi il aruncam. `?? undefined` fiindca
               `rezumaProgram` intoarce `null` cand n-ar putea fi spus fara ghiceala. */
            program: rezumaProgram(p.schedule) ?? undefined,
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error(`[shipping] FanCourier pickup points (${tipPunctCerut}) failed:`, (e as Error).message);
      return [];
    }
  }

  if (courier === "dpd") {
    const config = settings.dpd_config as DpdConfig | null;
    if (!config?.enabled) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          (await getDpdOffices(config, { cuRamburs: !!(codAmount && codAmount > 0) })).map((o) => ({
            id: String(o.id),
            name: o.name,
            address: o.address,
            city: o.city,
            county: "",
            lat: 0,
            lng: 0,
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] DPD pickup points failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "cargus") {
    const config = settings.cargus_config as CargusConfig | null;
    if (!config?.enabled) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => {
          const points = await getCargusPudoPoints(config);
          /*
           * ⚠ DOUA INTREBARI, NU UNA. Pana azi se cerea doar `ServiceCOD`, adica „punctul
           * primeste ramburs". Dar documentatia lor mai da un camp, `PaymentType`, si el
           * hotaraste ce se poate plati LA GHISEU: un punct poate primi ramburs NUMAI PE
           * CARD. Trecea filtrul, iar coletul pleca acolo cu `CashRepayment`, adica un
           * cumparator cu banii in mana si nicio cale sa-i dea. Vezi
           * `shipping/plata-in-punct-cargus.ts`.
           *
           * Filtrat INAINTE de cache, de aici si `cod` in cheia de cache.
           */
          const formaRambursului = config.repayment_type === "bank" ? "bank" : "cash";
          const acceptate = points.filter(
            (p) => punctulPoateIncasa(p, codAmount ?? 0, formaRambursului),
          );
          return acceptate.map((p) => ({
            id: String(p.id),
            name: p.name,
            address: [p.address, p.city].filter(Boolean).join(", "),
            city: p.city,
            county: p.county,
            lat: p.lat,
            lng: p.lng,
          }));
        },
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Cargus Ship & Go points failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "gls") {
    const config = settings.gls_config as GlsConfig | null;
    if (!config?.enabled) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          (await puncteGls(config.tara ?? "RO")).map((p) => ({
            /*
             * ⚠ `id` ramane SIR, neatins.
             *
             * Ceilalti curieri fac `Number(locker_id)` la emiterea AWB-ului,
             * fiindca la ei punctul chiar are id numeric. La GLS e alfanumeric
             * (`RO011857-PARCELSH01`) si intra ca atare in `PSDParameter
             * .StringValue`. Copiat mecanic dupa ei, `Number(...)` ar da `NaN` si
             * punctul s-ar pierde tacut — coletul ar pleca la domiciliu.
             */
            id: p.id,
            name: p.name,
            address: [p.address, p.city].filter(Boolean).join(", "),
            city: p.city,
            county: p.county,
            postCode: p.codPostal,
            lat: p.lat,
            lng: p.lng,
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] GLS pickup points failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "posta") {
    /*
     * ⚠ AICI „PUNCTUL" E UN OFICIU POSTAL, nu un locker.
     *
     * Nomenclatorul `GET /api/unitati-livrare` da unitatile in care se poate
     * livra post-restant, iar id-ul ales ajunge in `idOficiuPR` la emiterea
     * AWB-ului. Documentatia numeste UN SINGUR camp din rand (`id`) — restul le
     * cauta `normalizeazaUnitati` prin mai multe nume cu putinta.
     *
     * ⚠ `id` ramane SIR, ca la GLS: exemplul lor il trimite ca sir („31793"), iar
     * un `Number(...)` copiat mecanic de la ceilalti l-ar putea pierde.
     */
    const config = settings.posta_config as PostaConfig | null;
    if (!postaGata(config) || !config.post_restant) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          normalizeazaUnitati(await unitatiLivrare(config)).map((p) => ({
            id: p.id,
            name: p.name,
            address: [p.address, p.city].filter(Boolean).join(", "),
            city: p.city,
            county: p.county,
            postCode: p.postCode,
            lat: p.lat,
            lng: p.lng,
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Posta unitati-livrare failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "packeta") {
    /*
     * ⚠ PUNCTELE PACKETA: doua fluxuri, MONDIALE, filtrate pe tara la noi.
     *
     * `branch.json` (magazine) si `box.json` (automate Z-BOX) nu au niciun
     * parametru de tara — acopera toate tarile in care lucreaza Packeta. Filtrarea
     * se face in `normalizeazaPuncte`, INAINTE ca lista sa ajunga in cache; fara
     * ea un magazin romanesc ar tine in memorie punctele din toata Europa, iar
     * cumparatorul ar putea alege un punct din Cehia.
     *
     * ⚠ `id` ramane SIR: merge direct in `addressId` la emitere, unde un punct, un
     * automat si un curier sunt id-uri din ACELASI spatiu. Un `Number(...)` copiat
     * mecanic de la ceilalti l-ar putea pierde.
     *
     * ⚠ Punctele care nu accepta ramburs se scot INAINTE de cache, ca la Cargus:
     * steagul nu supravietuieste in `LockerItem`, deci o comanda cu ramburs si una
     * fara nu pot imparti aceeasi lista. De aia `cod` e deja in cheia de cache.
     */
    const config = settings.packeta_config as PacketaConfig | null;
    if (!packetaGata(config)) return [];
    try {
      /*
       * ⚠ Se filtreaza DUPA RAMBURS, nu si dupa greutate — desi `puncteBune`
       * stie s-o faca si punctele isi declara `maxKg`.
       *
       * Motivul e cache-ul. `cod` are doua valori (da/nu), deci incape in cheie.
       * Greutatea e continua: pusa in cheie, aproape fiecare comanda si-ar avea
       * propria intrare, cache-ul s-ar goli de rost si le-am descarca fluxul
       * mondial la fiecare cumparator. Iar filtrata DUPA cache n-ar avea din ce:
       * `maxKg` nu supravietuieste in `LockerItem`.
       *
       * Ce se pierde: cineva poate alege un punct prea mic pentru coletul lui.
       * Ce prinde asta: `packetAttributesValid()` la emitere, care raspunde
       * INAINTE sa se creeze ceva si spune chiar numele campului gresit. La un
       * furnizor fara anulare, garda aia e oricum obligatorie — aici doar nu o
       * dublam cu un pret pe care il platesc toti cumparatorii.
       */
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          puncteBune(await puncteRomania(config), 0, codAmount ?? 0)
            .map((p) => ({
              id: p.id,
              name: p.nume,
              address: [p.strada, p.oras].filter(Boolean).join(", "),
              city: p.oras,
              /* ⚠ Fluxul nu da judetul. Gol, nu ghicit din oras: o potrivire
                 gresita ar aseza punctul in alt judet pe eticheta. */
              county: "",
              postCode: p.codPostal,
              lat: p.lat ?? 0,
              lng: p.lng ?? 0,
            })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Packeta pickup points failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "innoship") {
    /*
     * ⚠ Innoship e singurul care poate FILTRA punctele pe server, si asta
     * schimba costul: `FixedLocations` primeste `LocalityName`, deci nu mai
     * aducem cateva mii de randuri ca sa taiem noi.
     *
     * ⚠ `id` ramane SIR: e chiar `fixedLocationId`, valoarea pe care comanda o
     * asteapta inapoi. Un `Number(...)` copiat de la ceilalti l-ar putea pierde.
     */
    const config = settings.innoship_config as InnoshipConfig | null;
    if (!innoshipGata(config)) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          normalizeazaPuncte(await puncteFixe(config, { countryCode: "RO", localityName: city || undefined })).map((p) => ({
            id: p.id,
            name: p.name,
            address: [p.address, p.city].filter(Boolean).join(", "),
            city: p.city,
            county: p.county,
            postCode: p.postCode,
            lat: p.lat,
            lng: p.lng,
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Innoship FixedLocations failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "smartship") {
    /*
     * ⚠ DOUA RETELE, SI NU SE AMESTECA.
     *
     * `easybox` (Sameday) si `fanbox` (FAN Courier) au nomenclatoare separate,
     * cu id-uri din spatii diferite, si se emit cu curieri diferiti (12 sau 2 pe
     * contract propriu, respectiv 3 + contract propriu). Puse in aceeasi lista,
     * cumparatorul ar alege un punct dintr-o retea si coletul ar pleca in
     * cealalta.
     *
     * ⚠ Fluxurile sunt pe TOATA tara si n-au niciun parametru de filtrare:
     * filtrarea pe oras se face dupa cache, ca la ceilalti.
     *
     * ⚠ Si forma randului NU e documentata — sunt singurele doua endpointuri din
     * tot API-ul lor fara exemplu de raspuns. `normalizeazaLockere` o citeste
     * tolerant; butonul Diagnostic din panou arata cheile reale.
     */
    const config = settings.smartship_config as SmartshipConfig | null;
    if (!smartshipGata(config)) return [];
    /* FANbox merge numai pe contract propriu — o cerere fara el ar fi degeaba. */
    if (reteaLockere === "fanbox" && !config.contract_propriu) return [];

    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => {
          const brute = reteaLockere === "fanbox"
            ? await lockereFanbox(config)
            : await lockereEasybox(config);
          return normalizeazaLockere(brute).map((p) => ({
            /*
             * ⚠ `id` ramane sir aici (asa il cere `LockerItem`), dar e MEREU un
             * intreg: `content.locker_id` e „integer" la ei, iar
             * `normalizeazaLockere` a aruncat deja tot ce nu e intreg pozitiv.
             * Pe dos fata de GLS, Posta si Packeta, unde id-ul e alfanumeric.
             */
            id: p.id,
            name: p.nume,
            address: [p.adresa, p.oras].filter(Boolean).join(", "),
            city: p.oras,
            county: p.judet,
            postCode: p.codPostal,
            lat: p.lat,
            lng: p.lng,
          }));
        },
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] SmartShip lockere failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "shipo") {
    /*
     * ⚠ PUNCTELE SE CER PE SERVICIU, NU PE CURIER.
     *
     * `GET /points` primeste `rate_id`, iar curierul si tipul punctului (locker
     * sau PUDO) sunt deduse de ei din el. Deci fara serviciul ales nu exista
     * intrebare de pus — si nu se poate ghici unul, fiindca doua servicii ale
     * aceluiasi curier dau liste diferite.
     */
    const config = settings.shipo_config as ShipoConfig | null;
    if (!shipoGata(config) || rateIdShipo <= 0) return [];

    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => {
          /*
           * ⚠ CAUTAREA DUPA COORDONATE E PRIMA, SI E SINGURA CARE MERGE IN BUCURESTI.
           *
           * Punctele lor au `city: "Sectorul 4"`, iar noi avem din comanda
           * „Bucuresti” — un filtru `city=Bucuresti` n-ar potrivi niciun rand, si
           * cumparatorul ar citi „nu sunt lockere in localitatea ta” intr-un oras
           * plin de lockere.
           *
           * ⚠ Si tot aici se face RASUCIREA coordonatelor: `/city` da
           * `[lng, lat]`, `/points` cere `lat,lng`. Vezi `coordPentruPuncte`.
           */
          const localitate = localitateShipo(city ?? "", null);
          let coord: string | null = null;
          if (localitate) {
            try {
              const orase = await cautaOraseShipo(config, localitate);
              /* ⚠ NU primul rand: omonimele din alte judete ar trimite cautarea in
                 cealalta parte a tarii, si raspunsul ar arata perfect valid. */
              coord = coordPentruPuncte(orasulPotrivit(orase, city, null)?.coord);
            } catch {
              /* Nomenclatorul de orase nu e obligatoriu — se cade pe filtrul de nume. */
            }
          }

          const filtru = coord
            ? { rate_id: rateIdShipo, coord, radius: RAZA_IMPLICITA_KM, max_results: MAX_PUNCTE }
            : localitate === "Bucuresti"
              /* Judetul lor e „Bucuresti” chiar si pentru sectoare. */
              ? { rate_id: rateIdShipo, county: "Bucuresti", max_results: MAX_PUNCTE }
              : { rate_id: rateIdShipo, city: localitate || undefined, max_results: MAX_PUNCTE };

          return normalizeazaPuncteShipo(await puncteShipo(config, filtru)).map((p) => ({
            id: p.id,
            name: p.nume,
            address: p.adresa,
            city: p.oras,
            county: p.judet,
            postCode: p.codPostal,
            lat: p.lat,
            lng: p.lng,
          }));
        },
        (v) => v.length === 0,
        60_000,
      );
      /* Vezi `filtreaza` de mai sus: la Shipo lista pleaca nefiltrata, si la fel
         pleaca si cea din cache. */
      return toate;
    } catch (e) {
      console.error("[shipping] Shipo puncte failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "curiera") {
    /*
     * ⚠ O SINGURA LISTA, TOATA TARA (peste 4.200 de puncte, ~2,2 MB): FANbox, pudo si oficii, cu
     * id-uri ale LOR (nu ale FAN), unice intre tipuri. Normalizata INAINTE de cache (`can_pickup`,
     * trim, coordonate), filtrata pe oras DUPA, ca la GLS si Posta: orasul lor e „Bucuresti", pe
     * care `cityMatches` il potriveste si cu „Sector 3" din formular.
     *
     * ⚠ `id` ramane SIR NEATINS („16478"): e chiar `to_delivery_location` la emitere. Nu `Number(...)`.
     * `postCode` si `program` doar cand exista (16 puncte fara cod postal, masurat pe 29.09.2026):
     * aceeasi forma ca fisa semnata, care arunca oricum sirul gol inainte de comanda.
     */
    const config = settings.curiera_config as CurieraConfig | null;
    if (!curieraGata(config) || !config.lockere) return [];
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () =>
          normalizeazaPuncteCuriera(await puncteCuriera(config)).map((p) => ({
            id: p.id,
            name: p.nume,
            address: [p.adresa, p.oras].filter(Boolean).join(", "),
            city: p.oras,
            county: p.judet,
            ...(p.codPostal ? { postCode: p.codPostal } : {}),
            lat: p.lat,
            lng: p.lng,
            ...(p.program ? { program: p.program } : {}),
          })),
        (v) => v.length === 0,
        60_000,
      );
      return filtreazaOras(toate, city);
    } catch (e) {
      console.error("[shipping] Curiera puncte failed:", (e as Error).message);
      return [];
    }
  }

  if (courier === "epacket") {
    /*
     * ⚠ Punctele e-packet se cer pe LOCALITATEA LOR (`locality_id`), iar aici avem doar orasul:
     * `localitatiPentruOras` da sectorul, sau toate sase in capitala, sau localitatile cu exact acel
     * nume (judetul fiecarui punct se vede in lista). Cache-ul e pe oras (vezi `discriminant`).
     *
     * ⚠ Id-ul punctului poarta RETEAUA (`SDY:79`), ca un AWB emis dupa o schimbare a retelei in
     * configurare sa plece tot in reteaua aleasa de cumparator.
     */
    const config = settings.epacket_config as EpacketConfig | null;
    if (!epacketGata(config) || !config.lockere || !(city ?? "").trim()) return [];
    const reteaEp = curierPuncte(config);
    try {
      const toate = await CACHE_LOCKERE.iaSau(
        cheieCache,
        async () => {
          const localitati = await localitatiPentruOras(city, (q, j) => cautaLocalitati(config, q, j));
          const liste = await Promise.all(localitati.map(async (l) => {
            const puncte = await puncteDinLocalitate(config, reteaEp, l.id);
            return puncteDeCheckout(reteaEp, puncte, { nume: numeleLocalitatii(l), judet: judetDupaCodAuto(l.judet) ?? l.judet })
              .map((p) => ({ ...p, id: idPunctCheckout(reteaEp, p.id) }));
          }));
          return liste.flat();
        },
        (v) => v.length === 0,
        60_000,
      );
      return toate;
    } catch (e) {
      console.error("[shipping] e-packet puncte failed:", (e as Error).message);
      return [];
    }
  }

  return [];
}
