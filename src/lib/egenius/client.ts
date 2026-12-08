import { MERCHANT_ID_EGENIUS_VALID, adresaApiEgenius, areParolaInClarEgenius, type EgeniusConfig, type OperatieEgenius } from "./config";
import { PREFIX_RAMBURSARE_EGENIUS, type CorpInitiere, type CorpRambursare } from "./cerere";
import { textDinRaspuns } from "@/lib/plati/text-din-raspuns";
import {
  citesteComandaEgenius, citesteInitiereaEgenius, citesteOptiunileEgenius, citesteTranzactiaEgenius, eroareaEgenius,
  type ComandaEgenius, type EroareEgenius,
} from "./stari";

/**
 * Apelurile catre UniCredit eGenius (REST-JSON, „Mastercard Gateway” gazduit de banca). Numai pe server: parola API
 * pleaca in antetul fiecarei cereri.
 *
 * ═══ CE S-A MASURAT, SI CE NU (07.12.2026) ═══
 *
 * ⚠ Masurata e o singura cerere: starea portii (`GET .../version/100/information`, fara autentificare) a raspuns 200,
 * `OPERATING`. Fara un cont de test de la banca, tot restul vine din ghidul si din referinta ei (versiunea 100).
 * Lista cu ce ramane de masurat: `docs/plati/EGENIUS.md`, la „Ce nu stim”.
 *
 * ═══ FORMA APELURILOR (referinta, versiunea 100) ═══
 *
 *   pornirea platii     POST  <radacina>/session                             `INITIATE_CHECKOUT`
 *   intrebarea          GET   <radacina>/order/<id plata>                    „Retrieve Order”
 *   rambursarea         PUT   <radacina>/order/<id plata>/transaction/<id>   `REFUND`
 *   verificarea         POST  <radacina>/paymentOptionsInquiry               „Payment Options Inquiry”
 *
 * `<radacina>` = `https://egenius.unicredit.ro/api/rest/version/100/merchant/<ID>`. Autentificarea e HTTP Basic, cu
 * utilizatorul `merchant.<ID>` si parola API. Corpul e JSON, `Content-Type: application/json; charset=UTF-8` (ghidul:
 * fara `charset` poarta presupune ISO-8859-1).
 *
 * ═══ CUM SE JUDECA UN RASPUNS CARE NU E CEL ASTEPTAT ═══
 *
 * Eroarea portii are aceeasi forma peste tot: `result: "ERROR"` si `error.cause` (INVALID_REQUEST, REQUEST_REJECTED,
 * SERVER_BUSY, SERVER_FAILED), cu `error.explanation` (text pentru om: NU se analizeaza, numai se arata),
 * `error.field` si `error.validationType`.
 *
 *   HTTP 401                        datele de acces refuzate (asa raspunde autentificarea Basic). ⚠ NEMASURAT.
 *   INVALID_REQUEST                 poarta a primit cererea si a respins-o: REFUZ (nu al datelor de acces)
 *   REQUEST_REJECTED                respinsa „din motive de securitate”: REFUZ (nu al datelor de acces)
 *   SERVER_BUSY, SERVER_FAILED      „nu stim”: se reia mai tarziu
 *   orice altceva                   „nu stim”: fara raspuns, 5xx, o pagina HTML, un JSON cu alta forma
 *
 * ⚠ De la un status care nu e 2xx se citeste numai un REFUZ: niciodata o sesiune, o comanda ori o rambursare facuta.
 *
 * ⚠⚠ „COMANDA NEGASITA” (la intrebare). Cat timp clientul nu a incercat nicio plata, comanda nu exista la banca, iar
 * intrebarea e respinsa. Referinta nu spune cum. Aici: un `INVALID_REQUEST` la intrebarea despre o comanda (cu
 * `error.field` gol ori despre comanda) = `negasita`. De ce e destul: cererea are numai parametri de cale (ID-ul
 * comerciantului, cu forma verificata si primit cu o clipa inainte la pornirea platii, si id-ul platii, un UUID), deci
 * poarta nu are ce altceva sa respinga. Daca presupunerea e gresita (banca raspunde altfel la o comanda necunoscuta),
 * randurile neplatite ar ramane deschise si intrebate la nesfarsit: zgomotos, fara paguba de bani. E primul lucru de
 * masurat cu un cont de test.
 *
 * ═══ DATELE DE ACCES REFUZATE NU SE MAI TRIMIT ═══
 *
 * Un 401 la oricare cerere e socotit refuzul ID-ului si al parolei. Cine opreste apoi toate cererile catre banca pana
 * le scrie comerciantul din nou: `server.ts` (`acces_refuzat_la`). Ghidul nu spune daca poarta blocheaza un cont dupa
 * mai multe parole gresite; oprirea se face oricum de la PRIMUL refuz.
 */

const TIMP_MAXIM_MS = 25_000;

export type CredentialeEgenius = Pick<EgeniusConfig, "merchant_id" | "api_password">;

export type EsecEgenius = {
  /** `refuz` = banca a raspuns ca nu (dovedit); `necunoscut` = retea, timp depasit, raspuns necitibil: poate s-a facut. */
  fel: "refuz" | "necunoscut";
  /** Statusul HTTP; 0 = n-a venit niciun raspuns (ori cererea nici n-a plecat). */
  status: number;
  /** `error.cause` al bancii, ori `RETEA` / `DATE` / `HTTP_401` / `HTTP_503` / `FORMA` / `STRAIN`. */
  cod: string;
  mesaj: string;
};

type Raspuns = { status: number; corp: string; json: unknown };

/**
 * Un fragment citibil din raspuns, pentru mesaj si jurnal: scurt, fara HTML, cu entitatile desfacute (o pagina de
 * eroare a unei porti din fata bancii le poate scrie: masurat la ING WebPay, 07.12.2026). Raspunsul nu poarta datele
 * de acces.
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
 * ⚠ MESAJUL AJUNGE LA COMERCIANT (motivul platii din caseta comenzii, rezultatul salvarii din pagina de configurare):
 * numele tehnic al erorii nu-i spune nimic. Timpul depasit si legatura nefacuta au cate o propozitie a lor; numai un
 * nume neasteptat ramane scris, pentru diagnostic.
 */
function mesajFaraRaspuns(e: unknown): string {
  const nume = e instanceof Error ? e.name : "";
  if (nume === "TimeoutError" || nume === "AbortError") return "UniCredit eGenius nu a răspuns la timp.";
  if (nume === "TypeError") return "Legătura cu UniCredit eGenius nu s-a putut face.";
  return `Legătura cu UniCredit eGenius nu s-a putut face (${nume || "eroare necunoscută"}).`;
}

/** Antetul de autentificare: utilizatorul e `merchant.<ID>`, parola e parola API. */
function autentificare(c: CredentialeEgenius): string {
  return `Basic ${Buffer.from(`merchant.${c.merchant_id}:${c.api_password}`, "utf8").toString("base64")}`;
}

/**
 * O cerere catre banca. Nu arunca: fara raspuns (retea, timp depasit) intoarce un esec „necunoscut” cu status 0.
 *
 * ⚠ DATE DE ACCES CU FORMA GRESITA NU PLEACA. Cine cheama a verificat deja (`egeniusPoateChema`); aici e a doua
 * paza: un ID care ar strica adresa ori o parola ramasa cifrata (`enc.v1.…`) nu ajung niciodata la banca.
 */
async function trimite(c: CredentialeEgenius, metoda: "GET" | "POST" | "PUT", cale: string, corp?: unknown): Promise<Raspuns | EsecEgenius> {
  if (!MERCHANT_ID_EGENIUS_VALID.test(c.merchant_id) || !areParolaInClarEgenius(c)) {
    return { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Datele de acces UniCredit eGenius salvate nu au forma așteptată; nu am trimis nimic la bancă." };
  }
  const antete: Record<string, string> = { Accept: "application/json", Authorization: autentificare(c) };
  if (corp !== undefined) antete["Content-Type"] = "application/json; charset=UTF-8";
  let r: Response;
  try {
    r = await fetch(`${adresaApiEgenius(c.merchant_id)}${cale}`, {
      method: metoda,
      headers: antete,
      body: corp === undefined ? undefined : JSON.stringify(corp),
      /* Un raspuns care ne trimite in alta parte nu e un raspuns al portii; nu-l urmam cu parola in antet. */
      redirect: "manual",
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
    });
  } catch (e) {
    return { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: mesajFaraRaspuns(e) };
  }
  const textCorp = await r.text().catch(() => "");
  return { status: r.status, corp: textCorp, json: jsonDin(textCorp) };
}

function esteEsec(x: Raspuns | EsecEgenius): x is EsecEgenius {
  return "fel" in x;
}

const reusit = (status: number): boolean => status >= 200 && status < 300;

/** Textul bancii, curatat pentru afisare: fara caractere de control, pe un rand, scurt. */
function curat(text: string, max: number): string {
  let fara = "";
  for (const litera of text) {
    const cod = litera.codePointAt(0) ?? 0;
    fara += cod < 0x20 || cod === 0x7f ? " " : litera;
  }
  return fara.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Ce a spus banca intr-o eroare, pe scurt: cauza, campul respins si explicatia ei (text pentru om). */
function spusDeBanca(e: EroareEgenius): string {
  const bucati = [e.cauza || "eroare fără cauză"];
  if (e.camp) bucati.push(`câmpul „${curat(e.camp, 60)}”${e.tipValidare ? ` (${curat(e.tipValidare, 20)})` : ""}`);
  const explicatie = curat(e.explicatie, 200);
  return `${bucati.join(", ")}${explicatie ? `: „${explicatie}”` : ""}`;
}

/**
 * Raspunsul care NU e cel asteptat, judecat la fel pentru toate operatiile (tabelul din antet). `ce` = operatia, in
 * cuvintele comerciantului („pornirea plății”).
 */
function judecaEsecul(r: Raspuns, ce: string): (EsecEgenius & { fel: "refuz"; deAcces: boolean; camp: string }) | (EsecEgenius & { fel: "necunoscut" }) {
  if (r.status === 401) {
    return {
      fel: "refuz", deAcces: true, camp: "", status: 401, cod: "HTTP_401",
      mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).",
    };
  }
  const eroare = eroareaEgenius(r.json);
  if (eroare && (eroare.cauza === "INVALID_REQUEST" || eroare.cauza === "REQUEST_REJECTED")) {
    return {
      fel: "refuz", deAcces: false, camp: eroare.camp, status: r.status, cod: eroare.cauza,
      mesaj: `UniCredit eGenius a refuzat ${ce} (${reusit(r.status) ? "" : `HTTP ${r.status}, `}${spusDeBanca(eroare)}).`,
    };
  }
  if (eroare) {
    return {
      fel: "necunoscut", status: r.status, cod: eroare.cauza || "EROARE",
      mesaj: `UniCredit eGenius nu a putut răspunde la ${ce} (${reusit(r.status) ? "" : `HTTP ${r.status}, `}${spusDeBanca(eroare)}).`,
    };
  }
  if (!reusit(r.status)) {
    return {
      fel: "necunoscut", status: r.status, cod: `HTTP_${r.status}`,
      mesaj: `UniCredit eGenius a răspuns neașteptat la ${ce}: ${fragment(r.corp) || `HTTP ${r.status}`}`,
    };
  }
  return {
    fel: "necunoscut", status: r.status, cod: "FORMA",
    mesaj: `Răspunsul UniCredit eGenius la ${ce} nu are forma așteptată: ${fragment(r.corp) || "răspuns gol"}`,
  };
}

/* ─── Pornirea platii ─────────────────────────────────────────────────────── */

/**
 * De ce a refuzat banca pornirea platii:
 *
 *   credentiale   ID-ul si parola API (HTTP 401)
 *   operatie      felul tranzactiei (`interaction.operation`): contul nu ingaduie incasarea directa ori pre-autorizarea
 *   moneda        moneda (`order.currency`): contul nu e deschis pentru lei
 *   notificare    adresa de notificare (`order.notificationUrl`). Referinta: adresa din cerere merge numai cu
 *                 notificarile pornite in portalul bancii. ⚠ NEMASURAT ce face poarta cu ea cand nu sunt pornite (o
 *                 ignora ori respinge cererea); daca o respinge, comerciantul trebuie sa afle CE are de schimbat
 *   date          alt camp al cererii noastre, ori un refuz fara camp numit
 *   respinsa      respinsa de poarta „din motive de securitate” (`REQUEST_REJECTED`)
 */
export type MotivRefuzInitiere = "credentiale" | "operatie" | "moneda" | "notificare" | "date" | "respinsa";

/** Refuzul pornirii dupa care nu se mai trimite nimic la banca cu aceleasi date de acces. */
export function refuzulOpresteAccesulEgenius(motiv: MotivRefuzInitiere): motiv is "credentiale" {
  return motiv === "credentiale";
}

export type RezultatInitiere =
  | { fel: "creata"; sessionId: string; indicator: string | null }
  | (EsecEgenius & { fel: "refuz"; motiv: MotivRefuzInitiere })
  | (EsecEgenius & { fel: "necunoscut" });

/** Motivul unui refuz al pornirii, din campul numit de banca (numele campului e din referinta, nu text liber). */
export function motivulRefuzuluiEgenius(cod: string, camp: string): MotivRefuzInitiere {
  if (cod === "REQUEST_REJECTED") return "respinsa";
  if (/(^|\.)operation$/i.test(camp)) return "operatie";
  if (/(^|\.)currency$/i.test(camp)) return "moneda";
  if (/(^|\.)notificationUrl$/i.test(camp)) return "notificare";
  return "date";
}

/**
 * `INITIATE_CHECKOUT`. `corp` vine din `corpulInitieriiEgenius`.
 *
 * ⚠ Fara o sesiune cu forma asteptata nu exista pornire. Un raspuns pierdut e fara urmari: o sesiune pe care n-o
 * deschide nimeni nu ia bani, iar incercarea urmatoare a clientului porneste alta plata, cu alt id.
 */
export async function initiazaPlataEgenius(c: CredentialeEgenius, corp: CorpInitiere): Promise<RezultatInitiere> {
  const r = await trimite(c, "POST", "/session", corp);
  if (esteEsec(r)) return { ...r, fel: "necunoscut" };
  if (reusit(r.status)) {
    const citit = citesteInitiereaEgenius(r.json);
    if (citit.fel === "creata") return citit;
    if (citit.fel === "necitibil") {
      return {
        fel: "necunoscut", status: r.status, cod: "FORMA",
        mesaj: `Răspunsul UniCredit eGenius la pornirea plății nu are forma așteptată (${citit.mesaj}): ${fragment(r.corp) || "răspuns gol"}`,
      };
    }
  }
  const esec = judecaEsecul(r, "pornirea plății");
  if (esec.fel === "necunoscut") return esec;
  return {
    fel: "refuz", status: esec.status, cod: esec.cod, mesaj: esec.mesaj,
    motiv: esec.deAcces ? "credentiale" : motivulRefuzuluiEgenius(esec.cod, esec.camp),
  };
}

/* ─── Intrebarea despre comanda ───────────────────────────────────────────── */

export type RezultatComanda =
  | { fel: "comanda"; comanda: ComandaEgenius }
  /** Banca nu cunoaste comanda: clientul nu a incercat nicio plata pe pagina ei (vezi antetul). */
  | { fel: "negasita"; mesaj: string }
  /** Intrebarea a fost refuzata. `deAcces` = refuzul e al ID-ului si al parolei: dupa el nu se mai trimite nimic. */
  | (EsecEgenius & { fel: "refuz"; deAcces: boolean })
  | (EsecEgenius & { fel: "necunoscut" });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `error.field` vorbeste despre comanda (`orderId`, `order.id`) ori lipseste? Atunci refuzul e „comanda negasita”. */
const campulEDespreComanda = (camp: string): boolean => camp === "" || /order/i.test(camp);

/**
 * „Retrieve Order”: comanda de la banca, cu totalurile si cu toate tranzactiile ei. `idPlata` = id-ul randului
 * nostru, trimis bancii ca `order.id` la pornire.
 *
 * ⚠ RASPUNSUL TREBUIE SA FIE DESPRE PLATA INTREBATA: `id` si `merchant` din raspuns se compara cu ce am intrebat. Un
 * raspuns despre altceva e „nu stim” (`STRAIN`), nu o comanda.
 */
export async function intreabaComandaEgenius(c: CredentialeEgenius, idPlata: string): Promise<RezultatComanda> {
  if (!UUID.test(idPlata)) {
    return { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Id-ul plății nu are forma așteptată; nu am trimis nimic la bancă." };
  }
  const r = await trimite(c, "GET", `/order/${encodeURIComponent(idPlata)}`);
  if (esteEsec(r)) return { ...r, fel: "necunoscut" };
  if (reusit(r.status)) {
    const citit = citesteComandaEgenius(r.json);
    if (citit.fel === "comanda") {
      if (citit.comanda.id !== idPlata || citit.comanda.comerciant !== c.merchant_id) {
        return { fel: "necunoscut", status: r.status, cod: "STRAIN", mesaj: "UniCredit eGenius a răspuns despre altă plată ori alt comerciant decât cele întrebate." };
      }
      return citit;
    }
    if (citit.fel === "necitibil") {
      return {
        fel: "necunoscut", status: r.status, cod: "FORMA",
        mesaj: `Răspunsul UniCredit eGenius la întrebarea despre plată nu are forma așteptată (${citit.mesaj}): ${fragment(r.corp) || "răspuns gol"}`,
      };
    }
  }
  const esec = judecaEsecul(r, "întrebarea despre plată");
  if (esec.fel === "necunoscut") return esec;
  if (!esec.deAcces && esec.cod === "INVALID_REQUEST" && campulEDespreComanda(esec.camp)) {
    return { fel: "negasita", mesaj: esec.mesaj };
  }
  return { fel: "refuz", status: esec.status, cod: esec.cod, mesaj: esec.mesaj, deAcces: esec.deAcces };
}

/* ─── Rambursarea ─────────────────────────────────────────────────────────── */

export type RezultatRambursare =
  /**
   * Banca a primit cererea si spune ce a facut cu ea: `rezultat` (SUCCESS, FAILURE, PENDING, UNKNOWN), codul ei si
   * totalul intors al comenzii. ⚠ Nu e dovada banilor: dupa ORICE rambursare se intreaba comanda din nou.
   */
  | { fel: "tranzactie"; rezultat: string; cod: string; rambursatBani: number | null }
  | (EsecEgenius & { fel: "refuz"; deAcces: boolean })
  | (EsecEgenius & { fel: "necunoscut" });

const ID_RAMBURSARE = new RegExp(`^${PREFIX_RAMBURSARE_EGENIUS}[1-9][0-9]{0,3}$`);

/**
 * `REFUND` pe plata `idPlata`, sub id-ul de tranzactie `idTranzactie` (ales de noi: `idTranzactieiDeRambursare`).
 *
 * ⚠ ACEEASI CERERE, RETRIMISA SUB ACELASI ID, NU INTOARCE BANII DE DOUA ORI (ghidul: „tranzactia bancara nu se repeta
 * si nu se transfera fonduri duplicate”). De aceea un raspuns pierdut („nu stim”) se poate relua, dar numai dupa ce
 * banca a fost intrebata din nou ce stie despre comanda.
 */
export async function ramburseazaLaEgenius(c: CredentialeEgenius, idPlata: string, idTranzactie: string, corp: CorpRambursare): Promise<RezultatRambursare> {
  if (!UUID.test(idPlata) || !ID_RAMBURSARE.test(idTranzactie)) {
    return { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Id-ul plății ori al rambursării nu are forma așteptată; nu am trimis nimic la bancă." };
  }
  const r = await trimite(c, "PUT", `/order/${encodeURIComponent(idPlata)}/transaction/${encodeURIComponent(idTranzactie)}`, corp);
  if (esteEsec(r)) return { ...r, fel: "necunoscut" };
  if (reusit(r.status)) {
    const citit = citesteTranzactiaEgenius(r.json);
    if (citit.fel === "tranzactie") return citit;
    if (citit.fel === "necitibil") {
      return {
        fel: "necunoscut", status: r.status, cod: "FORMA",
        mesaj: `Răspunsul UniCredit eGenius la rambursare nu are forma așteptată (${citit.mesaj}): ${fragment(r.corp) || "răspuns gol"}`,
      };
    }
  }
  const esec = judecaEsecul(r, "rambursarea");
  if (esec.fel === "necunoscut") return esec;
  return { fel: "refuz", status: esec.status, cod: esec.cod, mesaj: esec.mesaj, deAcces: esec.deAcces };
}

/* ─── Verificarea datelor de acces ────────────────────────────────────────── */

export type RezultatVerificare =
  /** Banca a primit ID-ul si parola. `operatii` = felurile de tranzactie ingaduite contului; `null` = nu le-a spus. */
  | { fel: "buna"; operatii: OperatieEgenius[] | null }
  | { fel: "credentiale"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string };

/**
 * „Verifica legatura”: intrebarea „Payment Options Inquiry”. Nu atinge nimic la banca (nu porneste nicio plata).
 *
 *   raspuns reusit (2xx, `result: SUCCESS`)   banca a primit ID-ul si parola; spune si ce feluri de tranzactie ingaduie
 *   HTTP 401                                  ID-ul si parola sunt refuzate
 *   orice altceva                             nu stim (nu se afirma nimic)
 *
 * ⚠ O SINGURA CERERE, orice ar raspunde banca.
 *
 * ⚠ CORPUL E `{}`. Referinta da toate campurile cererii ca optionale si nu pomeneste `apiOperation` (operatia e in
 * cale). NEMASURAT: daca poarta respinge corpul gol, verificarea iese „nu stim”, datele se salveaza neverificate si
 * le incearca prima plata.
 */
export async function verificaDateleDeAccesEgenius(c: CredentialeEgenius): Promise<RezultatVerificare> {
  const r = await trimite(c, "POST", "/paymentOptionsInquiry", {});
  if (esteEsec(r)) return { fel: "necunoscut", mesaj: r.mesaj };
  if (reusit(r.status)) {
    const citit = citesteOptiunileEgenius(r.json);
    if (citit.fel === "optiuni") {
      if (citit.comerciant && citit.comerciant !== c.merchant_id) {
        return { fel: "necunoscut", mesaj: "UniCredit eGenius a răspuns despre alt comerciant decât cel întrebat." };
      }
      return { fel: "buna", operatii: citit.operatii };
    }
    if (citit.fel === "necitibil") {
      return { fel: "necunoscut", mesaj: `Răspunsul UniCredit eGenius la verificarea legăturii nu are forma așteptată (${citit.mesaj}).` };
    }
  }
  const esec = judecaEsecul(r, "verificarea legăturii");
  if (esec.fel === "refuz" && esec.deAcces) {
    return { fel: "credentiale", mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401). Verifică-le în Merchant Administration." };
  }
  return { fel: "necunoscut", mesaj: esec.mesaj };
}
