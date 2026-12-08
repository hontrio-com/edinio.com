import { adresaApiIngwebpay, paginaDePlataEAIng, type IngwebpayConfig } from "./config";
import { corpulIntrebariiIng } from "./cerere";
import { cereDetaliiIng, citesteInregistrareaIng, citesteStareaIng, imbinaCitirileIng, type StareIng } from "./stari";
import { textDinRaspuns } from "@/lib/plati/text-din-raspuns";

/**
 * Apelurile catre ING WebPay (REST, platforma BPC / RBS). Numai pe server: ghidul bancii interzice chemarea
 * serviciilor din browser, iar parola utilizatorului API pleaca in fiecare cerere.
 *
 * ═══ CE S-A MASURAT, SI CE NU (06.12.2026, 07.12.2026) ═══
 *
 * ⚠ NIMIC pe serviciile bancii. `securepay-uat.ing.ro` raspundea 503 (Akamai, originea de negasit) in ziua scrierii, o
 * duminica, si la fel luni, 07.12.2026, la `getOrderStatus.do` cu utilizatorul de test din ghid (`server-timing`:
 * `origin; dur=0`, poarta n-a primit nimic de la serverul bancii). Masurata e numai pagina de eroare a portii: e in
 * probe, iar mesajul ei se citeste (`textDinRaspuns`). Tot ce e aici vine din ghidul ING (capitolul III) si din ce
 * stim despre aceeasi platforma de la BT iPay.
 * Lista cu ce ramane de masurat: `docs/plati/INGWEBPAY.md`, la „Ce nu stim”.
 *
 * ═══ FORMA APELURILOR (ghidul, 3.6) ═══
 *
 * - `POST <baza>/register.do`, formular. Raspuns JSON: `{orderId, formUrl}` ori `{errorCode, errorMessage}`.
 * - `POST <baza>/getOrderStatus.do` si `.../getOrderStatusExtended.do`, formular (`userName`, `password`,
 *   `orderId`, `language`). Aceiasi parametri, raspunsuri diferite: numai cel simplu promite `depositAmount` (cat e
 *   incasat acum), numai cel extins poarta codul de raspuns al autorizarii (`actionCode`) si ecoul id-ului.
 *   ⚠ SE INTREABA INTAI SERVICIUL SIMPLU, mereu: are tot ce cere regula despre bani. Cel extins e un adaos, cerut
 *   numai cand are ce adauga, si de la el nu se trage NICIO concluzie despre datele de acces (vezi mai jos).
 * - Autentificarea e in corpul cererii (`userName` + `password`), cum cere ghidul. ⚠ De aceea totul pleaca prin
 *   POST: o parola intr-o adresa ajunge in jurnale.
 * - Platforma raspunde 200 si la erori; eroarea e in `errorCode`. Un alt status HTTP (503 de la Akamai, 403 de la
 *   un filtru) NU dovedeste nimic despre plata: de la el nu se citeste niciodata o stare ori o plata inregistrata.
 *   ⚠ Se citeste insa un REFUZ: un corp JSON cu `errorCode` e raspunsul platformei, orice status ar purta, iar un
 *   401 fara un asemenea corp e tot un refuz. Altfel o parola respinsa cu alt status decat 200 ar trece drept
 *   „nu stim” si s-ar trimite din nou la fiecare incercare.
 *
 * ═══ ⚠⚠ PAROLA GRESITA NU SE TRIMITE DE DOUA ORI ═══
 *
 * Ghidul bancii (2.3.2): dupa TREI parole gresite la rand contul se blocheaza, iar deblocarea o cere la telefon
 * reprezentantul firmei. Scrie asta despre consola; nu am masurat daca e la fel pentru utilizatorul API, deci ne
 * purtam ca si cum ar fi. De aici doua reguli:
 *
 *   1. Un refuz de acces se judeca dintr-O SINGURA cerere, la un serviciu de care integrarea nu se poate lipsi
 *      (`register.do`, `getOrderStatus.do`). Dupa el nu se mai face nicio alta cerere in aceeasi intrebare.
 *   2. Serviciul extins se cheama numai DUPA ce cel simplu a dat O STARE cu aceleasi date de acces, cu o clipa
 *      inainte. Un „Access denied” venit de la el nu poate fi deci o parola gresita (poate fi un serviciu nedeschis
 *      pentru comerciant) si nu e tratat ca refuz de acces. ⚠ Cand serviciul simplu NU a dat o stare (fara raspuns,
 *      raspuns necitibil), cel extins nu se mai intreaba: ar fi o cerere al carei refuz nu l-am putea judeca, deci
 *      o parola gresita trimisa fara ca nimeni sa o numere.
 *   3. ⚠ UN REFUZ NELAMURIT SE SOCOTESTE AL DATELOR DE ACCES. Cuvintele bancii pentru o parola gresita nu sunt
 *      masurate (vezi mai sus), deci nu ne putem bizui pe o lista de mesaje: daca mesajul nu spune limpede ca e vorba
 *      de ALTCEVA (id-ul platii, limba, suma, numarul comenzii...), refuzul opreste cererile catre ING. Greseala
 *      inversa ar fi mai scumpa: un refuz al parolei luat drept altceva s-ar repeta la fiecare client si la fiecare
 *      rulare a cronului, pana la blocarea utilizatorului.
 *
 * Cine opreste apoi toate cererile catre ING pana corecteaza comerciantul datele: `server.ts` (`acces_refuzat_la`).
 */

const TIMP_MAXIM_MS = 25_000;
/** Cat se asteapta raspunsul extins: e un adaos, iar clientul intors de la banca asteapta dupa amandoua. */
const TIMP_DETALII_MS = 10_000;

export type CredentialeIng = Pick<IngwebpayConfig, "sandbox" | "username" | "password">;

export type EsecIng = {
  /** `refuz` = ING a raspuns ca nu (dovedit); `necunoscut` = retea, timp depasit, raspuns necitibil: poate s-a facut. */
  fel: "refuz" | "necunoscut";
  /** Statusul HTTP; 0 = n-a venit niciun raspuns. */
  status: number;
  /** `errorCode`-ul ING, ori `RETEA` / `HTTP_503` / `FORMA` / `NEPOTRIVIRE`. */
  cod: string;
  mesaj: string;
};

type Serviciu = "register.do" | "getOrderStatus.do" | "getOrderStatusExtended.do";

type Raspuns = { status: number; corp: string; json: unknown };

/**
 * Un fragment citibil din raspuns, pentru mesaj si jurnal: scurt, fara HTML, cu entitatile desfacute (pagina Akamai
 * masurata pe 07.12.2026 le scrie: `Reference&#32;&#35;30...`). Raspunsul nu poarta datele de acces.
 */
function fragment(corp: string): string {
  return textDinRaspuns(corp);
}

function jsonDin(textCorp: string): unknown {
  const t = textCorp.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

/**
 * Ce spunem cand cererea n-a primit niciun raspuns.
 *
 * ⚠ MESAJUL AJUNGE LA COMERCIANT: e motivul platii din caseta comenzii („Nepornită”) si rezultatul salvarii din pagina
 * de configurare. Numele tehnic al erorii („TimeoutError”) nu-i spune nimic (gasit la proba in browser, 06.12.2026).
 * Cele doua feluri cunoscute au cate o propozitie a lor, deci din mesaj se vede tot care a fost: timpul depasit
 * (`AbortSignal.timeout`) ori legatura care nu s-a facut (`fetch` arunca `TypeError`: DNS, conexiune, TLS). Numai un
 * nume neasteptat ramane scris, pentru diagnostic.
 */
function mesajFaraRaspuns(e: unknown): string {
  const nume = e instanceof Error ? e.name : "";
  if (nume === "TimeoutError" || nume === "AbortError") return "ING WebPay nu a răspuns la timp.";
  if (nume === "TypeError") return "Legătura cu ING WebPay nu s-a putut face.";
  return `Legătura cu ING WebPay nu s-a putut face (${nume || "eroare necunoscută"}).`;
}

/** O cerere catre ING. Nu arunca: fara raspuns (retea, timp depasit) intoarce un esec „necunoscut” cu status 0. */
async function trimite(c: CredentialeIng, serviciu: Serviciu, campuri: Record<string, string>, timpMaxim = TIMP_MAXIM_MS): Promise<Raspuns | EsecIng> {
  let r: Response;
  try {
    r = await fetch(`${adresaApiIngwebpay(c.sandbox)}/${serviciu}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(campuri),
      /* Un raspuns care ne trimite in alta parte nu e un raspuns al serviciului; nu-l urmam cu parola in corp. */
      redirect: "manual",
      signal: AbortSignal.timeout(timpMaxim),
    });
  } catch (e) {
    return { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: mesajFaraRaspuns(e) };
  }
  const corp = await r.text().catch(() => "");
  return { status: r.status, corp, json: jsonDin(corp) };
}

function esteEsec(x: Raspuns | EsecIng): x is EsecIng {
  return "fel" in x;
}

/** Mesajul bancii, intre ghilimele, cand exista. */
const spus = (mesaj: string) => (mesaj ? ` „${mesaj}”` : "");

/** Mesajul vorbeste despre datele de acces (utilizator, parola, comerciant necunoscut ori inactiv)? */
const DESPRE_ACCES = /access denied|acces|password|parol|merchant|comerciant|utilizator|user|inactiv/i;
/** Mesajul numeste parola ori spune „Access denied”: e despre datele de acces, orice ar mai pomeni. */
const DESPRE_PAROLA = /access denied|password|parol/i;
/** Mesajul vorbeste despre `orderNumber`? */
const DESPRE_NUMAR = /order\s*number|num[aă]rul\s+comenzii/i;
/** Mesajul vorbeste despre parametrii unei INTREBARI care nu sunt date de acces: id-ul platii si limba. */
const DESPRE_INTREBARE = /order\s*-?\s*id|md\s*-?\s*order|language|limb/i;
/**
 * Mesajul vorbeste despre datele PLATII trimise la inregistrare (suma, moneda, limba, adresa de intoarcere,
 * descrierea, e-mailul, parametrii in plus): un refuz al cererii noastre, nu al datelor de acces.
 */
const DESPRE_PLATA = /sum[aă]|amount|currency|valut|moned|language|limb|url|descri|e-?mail|json|order\s*-?\s*id|expir|page\s*view|timeout/i;

/* ─── Inregistrarea platii (pornirea) ─────────────────────────────────────── */

/**
 * De ce a refuzat ING inregistrarea (ghidul, 3.6.1.3 si 3.6.1.4):
 *
 *   duplicat       1: „o comanda cu acelasi numar a fost deja procesata / inregistrata”
 *   moneda         3: valuta necunoscuta ori gresita (utilizatorul API e pentru alta moneda)
 *   numar_lipsa    4 cu `orderNumber`: banca asteapta numarul comenzii de la magazin, iar noi nu l-am trimis
 *   numar_gresit   5 cu `orderNumber`: banca nu primeste numarul trimis (de regula il da ea)
 *   credentiale    despre utilizator, parola ori comerciant (necunoscut, inactiv, parola gresita)
 *   date           despre datele platii trimise de noi (suma, limba, adresa de intoarcere, e-mailul...)
 *   nelamurit      orice alt refuz, si unul fara mesaj. ⚠ Se poarta ca `credentiale` (opreste cererile catre ING):
 *                  vezi regula 3 din antet.
 */
export type MotivRefuzInregistrare = "duplicat" | "moneda" | "numar_lipsa" | "numar_gresit" | "credentiale" | "date" | "nelamurit";

/** Refuzul inregistrarii dupa care nu se mai trimite nimic la ING cu aceleasi date de acces. */
export function refuzulOpresteAccesulIng(motiv: MotivRefuzInregistrare): boolean {
  return motiv === "credentiale" || motiv === "nelamurit";
}

export type RezultatInregistrare =
  | { fel: "creata"; orderId: string; formUrl: string }
  /** Plata exista la ING (avem `orderId`), dar pagina de plata lipseste ori nu e a bancii: clientul nu se trimite. */
  | { fel: "fara_pagina"; orderId: string; mesaj: string }
  | (EsecIng & { fel: "refuz"; motiv: MotivRefuzInregistrare })
  | (EsecIng & { fel: "necunoscut" });

export function motivulRefuzuluiIng(cod: number, mesaj: string): MotivRefuzInregistrare {
  if (cod === 1) return "duplicat";
  if (cod === 3) return "moneda";
  if (DESPRE_NUMAR.test(mesaj)) return cod === 4 ? "numar_lipsa" : "numar_gresit";
  /* Datele de acces se cauta INAINTEA datelor platii: „Parametrul password este eronat” e despre parola. */
  if (DESPRE_ACCES.test(mesaj)) return "credentiale";
  if (DESPRE_PLATA.test(mesaj)) return "date";
  return "nelamurit";
}

/**
 * `register.do`. `campuri` vine din `corpulInregistrariiIng` (cu utilizatorul si parola in el).
 *
 * ⚠ Codul 7 („eroare de sistem”) e „nu stim”, nu refuz: nu spune ca datele sunt gresite. Fara `orderId` nu exista
 * insa nimic de platit, deci o incercare noua nu poate dubla banii.
 */
export async function inregistreazaPlataIng(c: CredentialeIng, campuri: Record<string, string>): Promise<RezultatInregistrare> {
  const r = await trimite(c, "register.do", campuri);
  if (esteEsec(r)) return { ...r, fel: "necunoscut" };
  const citit = citesteInregistrareaIng(r.json);
  if (r.status !== 200) {
    /* ⚠ De la alt status decat 200 se citeste numai un REFUZ (vezi antetul); o plata „inregistrata” nu. */
    if (citit.fel === "eroare" && citit.cod !== 7) {
      return {
        fel: "refuz", status: r.status, cod: String(citit.cod), motiv: motivulRefuzuluiIng(citit.cod, citit.mesaj),
        mesaj: `ING WebPay a refuzat înregistrarea plății (HTTP ${r.status}, cod ${citit.cod}${spus(citit.mesaj)}).`,
      };
    }
    if (r.status === 401) {
      return {
        fel: "refuz", status: 401, cod: "HTTP_401", motiv: "nelamurit",
        mesaj: `ING WebPay a refuzat înregistrarea plății (HTTP 401${spus(fragment(r.corp).slice(0, 120))}).`,
      };
    }
    return {
      fel: "necunoscut", status: r.status, cod: `HTTP_${r.status}`,
      mesaj: `ING WebPay a răspuns neașteptat la înregistrarea plății: ${fragment(r.corp) || `HTTP ${r.status}`}`,
    };
  }
  if (citit.fel === "necitibil") {
    return {
      fel: "necunoscut", status: r.status, cod: "FORMA",
      mesaj: `Răspunsul ING WebPay la înregistrarea plății nu are forma așteptată (${citit.mesaj}): ${fragment(r.corp)}`,
    };
  }
  if (citit.fel === "eroare") {
    const cod = String(citit.cod);
    if (citit.cod === 7) {
      return { fel: "necunoscut", status: r.status, cod, mesaj: `ING WebPay a răspuns cu o eroare de sistem la înregistrarea plății (cod 7${spus(citit.mesaj)}).` };
    }
    return {
      fel: "refuz", status: r.status, cod, motiv: motivulRefuzuluiIng(citit.cod, citit.mesaj),
      mesaj: `ING WebPay a refuzat înregistrarea plății (cod ${cod}${spus(citit.mesaj)}).`,
    };
  }
  if (!paginaDePlataEAIng(citit.formUrl)) {
    return {
      fel: "fara_pagina", orderId: citit.orderId,
      mesaj: `ING WebPay a înregistrat plata (${citit.orderId}), dar adresa paginii de plată nu este una a băncii.`,
    };
  }
  return { fel: "creata", orderId: citit.orderId, formUrl: citit.formUrl };
}

/* ─── Intrebarea despre stare ─────────────────────────────────────────────── */

export type RezultatStare =
  | { fel: "stare"; stare: StareIng }
  /** ING nu stie de plata asta (codul 6). */
  | { fel: "negasita"; mesaj: string }
  /**
   * Intrebarea a fost refuzata (codul 5, un cod nedocumentat ori un 401). `deAcces` = refuzul se socoteste al datelor
   * de acces (`refuzDeAccesIng`): dupa el nu se mai trimite nimic la ING cu aceleasi date.
   */
  | (EsecIng & { fel: "refuz"; deAcces: boolean })
  | (EsecIng & { fel: "necunoscut" });

/** Un refuz al intrebarii, cu mesajul bancii pastrat si separat (dupa el se judeca daca e vorba de datele de acces). */
type RefuzIntrebare = EsecIng & { fel: "refuz"; spusDeIng: string };

/** O intrebare, la unul dintre cele doua servicii. */
async function cereStarea(
  c: CredentialeIng,
  serviciu: "getOrderStatus.do" | "getOrderStatusExtended.do",
  ingOrderId: string,
  timpMaxim = TIMP_MAXIM_MS,
): Promise<Exclude<RezultatStare, { fel: "refuz" }> | RefuzIntrebare> {
  const r = await trimite(c, serviciu, corpulIntrebariiIng({ utilizator: c.username, parola: c.password, ingOrderId }), timpMaxim);
  if (esteEsec(r)) return { ...r, fel: "necunoscut" };
  const citit = citesteStareaIng(r.json);
  if (citit.fel === "refuz") {
    return {
      fel: "refuz", status: r.status, cod: String(citit.cod), spusDeIng: citit.mesaj,
      mesaj: `ING WebPay a refuzat întrebarea despre plată (${r.status === 200 ? "" : `HTTP ${r.status}, `}cod ${citit.cod}${spus(citit.mesaj)}).`,
    };
  }
  if (r.status !== 200) {
    /* ⚠ De la alt status decat 200 se citeste numai un REFUZ (vezi antetul): nici o stare, nici „plata necunoscuta”. */
    if (r.status === 401) {
      return {
        fel: "refuz", status: 401, cod: "HTTP_401", spusDeIng: "",
        mesaj: `ING WebPay a refuzat întrebarea despre plată (HTTP 401${spus(fragment(r.corp).slice(0, 120))}).`,
      };
    }
    return {
      fel: "necunoscut", status: r.status, cod: `HTTP_${r.status}`,
      mesaj: `ING WebPay a răspuns neașteptat la întrebarea despre plată: ${fragment(r.corp) || `HTTP ${r.status}`}`,
    };
  }
  if (citit.fel === "stare" || citit.fel === "negasita") return citit;
  return {
    fel: "necunoscut", status: r.status, cod: "FORMA",
    mesaj: `Răspunsul ING WebPay la întrebarea despre plată nu are forma așteptată (${citit.mesaj}): ${fragment(r.corp)}`,
  };
}

/** Refuzul, fara campul de lucru `spusDeIng`, dar cu ce s-a inteles din el. */
function refuz(r: RefuzIntrebare): EsecIng & { fel: "refuz"; deAcces: boolean } {
  return { fel: "refuz", status: r.status, cod: r.cod, mesaj: r.mesaj, deAcces: refuzDeAccesIng(r.spusDeIng) };
}

/**
 * Un refuz al intrebarii (codul 5, un cod nedocumentat, un 401) se socoteste al datelor de acces?
 *
 *   mesajul numeste parola ori spune „Access denied”         da
 *   mesajul e despre id-ul platii ori despre limba           nu (ghidul: „Parametrul OrderId este eronat”)
 *   orice altceva, si un refuz FARA mesaj                    DA
 *
 * ⚠ ULTIMUL RAND E O ALEGERE, NU O MASURATOARE (regula 3 din antet). Intrebarea poarta patru lucruri: utilizatorul,
 * parola, id-ul platii si limba. Id-ul e dat chiar de ING, iar limba e fixa, deci un refuz care nu le numeste nu are
 * ce altceva sa refuze decat datele de acces. Daca presupunerea e gresita, urmarea e o oprire pe care comerciantul o
 * vede si o ridica scriind parola; daca am presupune invers si am gresi, parola gresita ar pleca la fiecare
 * intrebare, pana la blocarea utilizatorului.
 */
export function refuzDeAccesIng(spusDeIng: string): boolean {
  if (DESPRE_PAROLA.test(spusDeIng)) return true;
  return !DESPRE_INTREBARE.test(spusDeIng);
}

/**
 * Starea unei plati la ING, cu tot ce cere regula despre bani.
 *
 * ═══ DOUA INTREBARI, IN ORDINEA ASTA, SI DE CE ═══
 *
 * 1. `getOrderStatus.do`, MEREU: starea, suma, moneda, numarul comenzii si `depositAmount` (cat e incasat ACUM; fara
 *    el nu se poate sti daca din plata s-au intors bani, iar regula nu marcheaza pe nevazute). E serviciul de care
 *    integrarea nu se poate lipsi, deci numai refuzul LUI spune ceva despre datele de acces.
 * 2. `getOrderStatusExtended.do`, ori de cate ori plata a iesit din asteptare (`cereDetaliiIng`: orice stare in afara
 *    de 0 si 5): ecoul id-ului intrebat, motivul refuzului, sumele platformei. E un adaos: daca lipseste (serviciu
 *    nedeschis pentru comerciant, raspuns necitibil, timp depasit), ramane raspunsul simplu, intreg.
 *
 * ⚠ Cele doua raspunsuri trebuie sa vorbeasca despre ACEEASI stare si aceiasi bani. Daca plata s-a schimbat intre
 * ele (o rambursare facuta chiar atunci), nu se imbina nimic: e „nu stim”, iar intrebarea se reia.
 *
 * ⚠ FARA O STARE DE LA SERVICIUL SIMPLU NU SE MAI INTREABA NIMIC (fara raspuns, raspuns necitibil, eroare de
 * sistem): e „nu stim”, iar intrebarea se reia mai tarziu. Serviciul extins ar fi atunci o a doua cerere cu aceleasi
 * date de acces, al carei refuz nu l-am putea judeca (regula 2 din antet).
 */
export async function intreabaStareaLaIng(c: CredentialeIng, ingOrderId: string): Promise<RezultatStare> {
  const simpla = await cereStarea(c, "getOrderStatus.do", ingOrderId);
  if (simpla.fel === "negasita") return simpla;
  /* ⚠ Dupa un refuz nu se mai intreaba nimic: daca e parola gresita, a doua cerere ar fi al doilea pas spre blocare. */
  if (simpla.fel === "refuz") return refuz(simpla);
  /* ⚠ Nici dupa „nu stim”: cel extins se intreaba numai cand cel simplu tocmai a dat o stare cu aceleasi date. */
  if (simpla.fel === "necunoscut") return simpla;
  if (!cereDetaliiIng(simpla.stare.status)) return simpla;

  const extinsa = await cereStarea(c, "getOrderStatusExtended.do", ingOrderId, TIMP_DETALII_MS);
  /* Fara detalii (refuz, raspuns necitibil, timp depasit, „negasita”) ramane raspunsul simplu: are tot ce cere regula. */
  if (extinsa.fel !== "stare") return simpla;
  const imbinate = imbinaCitirileIng(extinsa.stare, simpla.stare);
  if (!imbinate.ok) {
    return { fel: "necunoscut", status: 200, cod: "NEPOTRIVIRE", mesaj: `Cele două răspunsuri ING WebPay despre plată nu se potrivesc: ${imbinate.mesaj}.` };
  }
  return { fel: "stare", stare: imbinate.stare };
}

/* ─── Verificarea datelor de acces ────────────────────────────────────────── */

export type RezultatVerificare =
  | { fel: "buna" }
  /** ING a refuzat intrebarea, iar refuzul se socoteste al datelor de acces (`refuzDeAccesIng`). */
  | { fel: "credentiale"; mesaj: string }
  /**
   * Nu stim. `faraRaspuns` = n-a venit NICIUN raspuns al bancii (retea, timp depasit la noi ori la poarta ei, 504):
   * cererea poate a ajuns la banca si a fost judecata, deci se numara ca o verificare neprimita. Un raspuns necitibil
   * (un 503 de la poarta bancii) nu se numara.
   */
  | { fel: "necunoscut"; mesaj: string; faraRaspuns: boolean };

/**
 * „Verifica legatura”: o intrebare despre o plata care nu exista (un UUID nou). Nu atinge nimic la ING.
 *
 *   codul 6 („OrderId neinregistrat”)   ING a primit utilizatorul si parola si a cautat plata: datele sunt bune
 *   un refuz despre id-ul platii        nu stim (banca nu spune daca a primit datele de acces)
 *   orice alt refuz                     datele de acces sunt socotite refuzate (`refuzDeAccesIng`)
 *   orice altceva                       nu stim (nu se afirma nimic)
 *
 * ⚠ O SINGURA CERERE, MEREU, la serviciul simplu (acelasi care se intreaba la fiecare plata). Orice ar raspunde,
 * nu e urmata de alta: o verificare trimite parola la banca o data.
 *
 * ⚠ NEMASURAT pe mediul bancii (vezi antetul). Ghidul da codul 5 drept „valoare eronata a unui parametru”, iar
 * mesajele lui pentru date de acces gresite sunt „Parametrul password este eronat”, „Numele comerciantului nu este
 * cunoscut”, „Codul de utilizator este inactiv”; platforma mai spune si „Access denied”. Un cod 5 cu ALT mesaj (ori
 * fara mesaj) e socotit tot refuz al datelor de acces: aceeasi regula ca la intrebarile despre plati, ca salvarea sa
 * nu primeasca date pe care apoi fiecare plata le-ar gasi refuzate. Daca mediul bancii raspunde altfel decat ghidul
 * la o plata necunoscuta, urmarea e o salvare refuzata cu mesajul bancii in fata, nu o parola trimisa pe nevazute.
 */
export async function verificaDateleDeAccesIng(c: CredentialeIng): Promise<RezultatVerificare> {
  const id = crypto.randomUUID();
  const r = await cereStarea(c, "getOrderStatus.do", id);
  if (r.fel === "negasita") return { fel: "buna" };
  if (r.fel === "refuz") {
    if (refuzDeAccesIng(r.spusDeIng)) {
      return { fel: "credentiale", mesaj: `ING WebPay a refuzat utilizatorul API și parola pentru mediul ales (cod ${r.cod}${spus(r.spusDeIng)}).` };
    }
    return { fel: "necunoscut", mesaj: r.mesaj, faraRaspuns: false };
  }
  if (r.fel === "stare") return { fel: "necunoscut", mesaj: "ING WebPay a răspuns neașteptat la întrebarea de verificare.", faraRaspuns: false };
  return { fel: "necunoscut", mesaj: r.mesaj, faraRaspuns: r.status === 0 || r.status === 504 };
}
