/**
 * Raspunsul GP webpay adus de browserul clientului la `URL` (HTTP API 5.2): citit, verificat si legat de plata.
 * Modul PUR. Fisa: `docs/plati/GPWEBPAY.md`, hotararile 1-4.
 *
 * ═══ CANALUL E NESIGUR ═══
 *
 * Raspunsul trece prin browser: oricine poate scrie in adresa `PRCODE=0`. Se crede NUMAI daca `DIGEST` si `DIGEST1`
 * se verifica amandoua cu cheia publica a GPE salvata de magazin, iar numarul platii si `MD` sunt ale platii din
 * adresa. Altfel nu se aplica nimic (se intreaba serviciul web, cand se poate).
 *
 * ═══ SIRUL VERIFICAT SE FACE DUPA NUME, IN ORDINEA DIN SPECIFICATIE ═══
 *
 *   OPERATION | ORDERNUMBER | MERORDERNUM | MD | PRCODE | SRCODE | RESULTTEXT | ADDINFO | TOKEN | EXPIRY | ACSRES |
 *   ACCODE | PANPATTERN | DAYTOCAPTURE | TOKENREGSTATUS | ACRC | RRN | PAR | TRACEID
 *
 * Campurile primite intra in ordinea asta (cele lipsa se sar, cele goale intra goale), NICIODATA in ordinea sosirii:
 * in ordinea sosirii, cine scrie adresa ar putea muta valorile intre nume pastrand sirul semnat (`SRCODE=50&PRCODE=0`
 * in loc de `PRCODE=50&SRCODE=0` da acelasi sir si alt rezultat). Exemplul din anexa despre semnare o arata: acolo
 * `ACCODE` vine inaintea lui `ACSRES` in adresa si dupa el in sirul verificat.
 *
 * ⚠ NICIO VALOARE NU ARE VOIE SA POARTE `|`: altfel o valoare s-ar putea despica in doua campuri vecine fara sa schimbe
 * sirul. Un raspuns cu `|` intr-un camp cunoscut e neverificat. Un nume repetat, la fel.
 *
 * ⚠ UN CAMP NECUNOSCUT NU INTRA IN SIR. Daca GPE l-a semnat (un camp adaugat de ei mai tarziu), verificarea pica si se
 * intreaba serviciul web; numele lui ramane in urma platii, ca sa se poata adauga. Unul pus de altcineva nu strica
 * nimic: nu se citeste.
 *
 * ═══ OCTETI, NU TEXT ═══
 *
 * `RESULTTEXT` e „in Windows Central European (cp1250)” cand vine prin adresa; prin formular (POST) banca promite
 * UTF-8. Ce semneaza GPE sunt octetii trimisi, deci valorile se desfac din adresa ori din corp ca OCTETI. Daca
 * verificarea pica si o valoare are octeti in afara ASCII, se mai incearca O data, cu valorile acelea trecute in
 * cealalta codare (browserul poate sa fi recodat un formular): doar GPE poate semna oricare dintre forme.
 *
 * ⚠ PRIN ADRESA, DIACRITICELE IN WINDOWS-1250 NU AJUNG INTREGI. Next reface interogarea cererii ca UTF-8 inainte de
 * proxy (`stripInternalSearchParams`) si de ruta (`normalizeCdnUrl`): un octet care nu e UTF-8 devine U+FFFD
 * (`%EF%BF%BD`). Un `RESULTTEXT` cu diacritice venit prin GET nu mai poarta octetii semnati de GPE, deci nu se poate
 * verifica: motivul e atunci `MOTIV_TEXT_STRICAT_PE_DRUM_GP`, nu cel al semnaturii (fara alarma de certificat), iar
 * starea o spune serviciul web. Prin formular (POST) octetii ajung neatinsi, iar „reusit”-ul (`OK`) e ASCII. Masurat
 * pe 07.12.2026, pe ruta pornita (proba pe DEMO, #PGP01 si #PGP06).
 */

import type { KeyObject } from "node:crypto";
import { SEPARATOR_GP, semnaturaSeVerificaGp, sirulDeSemnatGp } from "./semnatura";
import { areNonAsciiGp, dinCp1250Gp, inCp1250Gp, textDinOctetiGp, utf8ValidGp } from "./codari";
import { MOTIV_TEXT_STRICAT_PE_DRUM_GP } from "./stari";

export { textDinOctetiGp };

/** Ordinea campurilor raspunsului in sirul semnat (HTTP API 5.2). */
export const ORDINEA_RASPUNSULUI_GP = [
  "OPERATION", "ORDERNUMBER", "MERORDERNUM", "MD", "PRCODE", "SRCODE", "RESULTTEXT", "ADDINFO", "TOKEN", "EXPIRY",
  "ACSRES", "ACCODE", "PANPATTERN", "DAYTOCAPTURE", "TOKENREGSTATUS", "ACRC", "RRN", "PAR", "TRACEID",
] as const;

const CUNOSCUTE = new Set<string>([...ORDINEA_RASPUNSULUI_GP, "DIGEST", "DIGEST1"]);
const OBLIGATORII = ["OPERATION", "ORDERNUMBER", "PRCODE", "SRCODE", "DIGEST", "DIGEST1"] as const;

/** Cat primim: adresa ori corpul unui formular. Un raspuns fara ADDINFO are sub 4 KB. */
export const OCTETI_MAXIMI_RASPUNS_GP = 64 * 1024;
const CAMPURI_MAXIME = 80;
const NUME_BUN = /^[A-Za-z0-9_]{1,40}$/;

/* ─── Desfacerea in octeti ───────────────────────────────────────────────── */

function cifraHex(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x37;
  if (b >= 0x61 && b <= 0x66) return b - 0x57;
  return -1;
}

/** `+` = spatiu, `%XX` = octetul XX; un `%` fara doua cifre hexazecimale ramane `%` (ca parserul din WHATWG). */
function desfaOcteti(bucata: Uint8Array): Buffer {
  const out: number[] = [];
  for (let i = 0; i < bucata.length; i++) {
    const b = bucata[i];
    if (b === 0x2b) {
      out.push(0x20);
    } else if (b === 0x25 && i + 2 < bucata.length && cifraHex(bucata[i + 1]) >= 0 && cifraHex(bucata[i + 2]) >= 0) {
      out.push(cifraHex(bucata[i + 1]) * 16 + cifraHex(bucata[i + 2]));
      i += 2;
    } else {
      out.push(b);
    }
  }
  return Buffer.from(out);
}

/** Motivul unui raspuns a carui semnatura nu se verifica (cheia publica GPE salvata e alta ori raspunsul e modificat). */
export const MOTIV_SEMNATURA_NEVERIFICATA_GP = "semnatura GP webpay nu se verifica (DIGEST ori DIGEST1)";

/** U+FFFD scris in UTF-8: ce pune Next in locul unui octet care nu e UTF-8 (vezi „OCTETI, NU TEXT”). */
const SEMN_INLOCUIT = Buffer.from([0xef, 0xbf, 0xbd]);

export type CampuriPrimiteGp = { ok: true; campuri: [string, Buffer][] } | { ok: false; motiv: string };

/**
 * Desface un sir `application/x-www-form-urlencoded` (partea de dupa `?` ori corpul unui formular) in perechi nume -
 * octeti, in ordinea sosirii. Numele se pastreaza ca atare (GPE le scrie cu litere mari); unul cu alte semne decat
 * litere, cifre si `_` se sare (nu poate fi al GPE).
 */
export function desfaCampurileGp(octeti: Uint8Array): CampuriPrimiteGp {
  if (octeti.length > OCTETI_MAXIMI_RASPUNS_GP) return { ok: false, motiv: "raspunsul e prea lung" };
  const campuri: [string, Buffer][] = [];
  let start = 0;
  for (let i = 0; i <= octeti.length; i++) {
    if (i < octeti.length && octeti[i] !== 0x26) continue;
    const bucata = octeti.subarray(start, i);
    start = i + 1;
    if (bucata.length === 0) continue;
    const egal = bucata.indexOf(0x3d);
    const nume = desfaOcteti(egal < 0 ? bucata : bucata.subarray(0, egal)).toString("latin1");
    const valoare = desfaOcteti(egal < 0 ? new Uint8Array(0) : bucata.subarray(egal + 1));
    if (!NUME_BUN.test(nume)) continue;
    campuri.push([nume, valoare]);
    if (campuri.length > CAMPURI_MAXIME) return { ok: false, motiv: "raspunsul are prea multe campuri" };
  }
  return { ok: true, campuri };
}

/**
 * Forma cealalta a valorilor cu octeti in afara ASCII: UTF-8 valid -> Windows-1250; altfel Windows-1250 -> UTF-8.
 * `null` daca nu are ce schimba ori nu se poate (un caracter fara loc in Windows-1250).
 */
function cealaltaCodare(valori: Buffer[]): Buffer[] | null {
  if (!valori.some(areNonAsciiGp)) return null;
  const out: Buffer[] = [];
  for (const v of valori) {
    if (!areNonAsciiGp(v)) {
      out.push(v);
      continue;
    }
    const caUtf8 = utf8ValidGp(v);
    const dinCp = caUtf8 === null ? dinCp1250Gp(v) : null;
    const alta = caUtf8 !== null ? inCp1250Gp(caUtf8) : dinCp !== null ? Buffer.from(dinCp, "utf8") : null;
    if (!alta) return null;
    out.push(alta);
  }
  return out;
}

/* ─── Verificarea ─────────────────────────────────────────────────────────── */

export type AsteptatGp = {
  /** Id-ul platii din adresa (`MD` trimis). */
  idPlata: string;
  /** Numarul platii la GPE (`ORDERNUMBER` trimis). */
  numar: string;
  /** Numarul de comerciant cu care a pornit plata: intra in sirul lui `DIGEST1`. */
  merchantNumber: string;
};

export type VerdictIntoarcereGp =
  /** Adresa n-a adus niciun camp: clientul a venit fara raspunsul bancii (ori l-a pierdut). */
  | { fel: "fara_date" }
  /**
   * Semnat de GPE si al platii din adresa. `text` = `RESULTTEXT`, pentru om; `mdSufix` = ce a adaugat banca dupa `#`
   * in `MD` (de pilda `ID=...`); `necunoscute` = nume primite pe care nu le stim (nu intra in sir).
   */
  | { fel: "verificat"; prcode: number; srcode: number; text: string; mdSufix: string; necunoscute: string[]; codare: "octeti" | "recodat" }
  /**
   * NU se crede. `prcode`/`srcode` sunt ce SCRIE in adresa, numai pentru urma platii: nu se aplica niciodata.
   */
  | { fel: "neverificat"; motiv: string; prcode: string; srcode: string; necunoscute: string[] }
  /** Semnat de GPE, dar pentru ALTA plata ori alta operatie: nu se aplica. */
  | { fel: "nelegat"; motiv: string; necunoscute: string[] };

const latin1 = (b: Buffer | undefined): string => (b ? b.toString("latin1") : "");
const COD_BUN = /^[0-9]{1,6}$/;
const scurt = (s: string, max = 40): string => s.replace(/[^\x20-\x7E]/g, "?").slice(0, max);

/**
 * Verifica raspunsul adus de browser pentru plata asteptata. Nu arunca.
 *
 * Pasii, in ordine: campuri lipsa ori repetate, `|` intr-o valoare, `DIGEST` si `DIGEST1` (amandoua), apoi legatura:
 * `OPERATION=CREATE_ORDER`, numarul platii, `MERORDERNUM` (lipsa ori acelasi numar), `MD` (id-ul platii, poate cu
 * `#...` adaugat de banca), coduri numerice.
 */
export function verificaIntoarcereaGp(primite: readonly (readonly [string, Buffer])[], asteptat: AsteptatGp, cheiePublicaGpe: KeyObject): VerdictIntoarcereGp {
  if (primite.length === 0) return { fel: "fara_date" };
  const dupaNume = new Map<string, Buffer[]>();
  const necunoscute: string[] = [];
  for (const [nume, valoare] of primite) {
    if (!CUNOSCUTE.has(nume)) {
      if (!necunoscute.includes(nume) && necunoscute.length < 20) necunoscute.push(nume);
      continue;
    }
    const lista = dupaNume.get(nume) ?? [];
    lista.push(valoare);
    dupaNume.set(nume, lista);
  }
  const prcodeScris = scurt(latin1(dupaNume.get("PRCODE")?.[0]), 10);
  const srcodeScris = scurt(latin1(dupaNume.get("SRCODE")?.[0]), 10);
  const neverificat = (motiv: string): VerdictIntoarcereGp => ({ fel: "neverificat", motiv, prcode: prcodeScris, srcode: srcodeScris, necunoscute });

  if (dupaNume.size === 0) return neverificat("niciun camp al raspunsului GP webpay");
  for (const [nume, lista] of dupaNume) if (lista.length > 1) return neverificat(`campul ${nume} apare de mai multe ori`);
  for (const nume of OBLIGATORII) if (!dupaNume.has(nume)) return neverificat(`lipseste campul ${nume}`);
  for (const nume of ORDINEA_RASPUNSULUI_GP) {
    if (dupaNume.get(nume)?.[0].includes(0x7c)) return neverificat(`campul ${nume} contine separatorul „${SEPARATOR_GP}”`);
  }

  /* Base64 venit printr-o adresa: un `+` necodat a devenit spatiu la desfacere. */
  const digest = latin1(dupaNume.get("DIGEST")?.[0]).replace(/ /g, "+");
  const digest1 = latin1(dupaNume.get("DIGEST1")?.[0]).replace(/ /g, "+");
  const prezente = ORDINEA_RASPUNSULUI_GP.filter((n) => dupaNume.has(n));
  const valori = prezente.map((n) => dupaNume.get(n)![0]);
  const comerciant = Buffer.from(asteptat.merchantNumber, "latin1");

  const seVerifica = (v: Buffer[]): boolean =>
    semnaturaSeVerificaGp(sirulDeSemnatGp(v), digest, cheiePublicaGpe)
    && semnaturaSeVerificaGp(sirulDeSemnatGp([...v, comerciant]), digest1, cheiePublicaGpe);

  let codare: "octeti" | "recodat" = "octeti";
  if (!seVerifica(valori)) {
    const alta = cealaltaCodare(valori);
    if (!alta || !seVerifica(alta)) {
      /* Un text stricat pe drum de server nu se mai poate verifica, dar nu e vina certificatului (fara alarma). */
      const stricat = dupaNume.get("RESULTTEXT")?.[0].includes(SEMN_INLOCUIT) === true;
      return neverificat(stricat ? MOTIV_TEXT_STRICAT_PE_DRUM_GP : MOTIV_SEMNATURA_NEVERIFICATA_GP);
    }
    codare = "recodat";
  }

  /* Semnat de GPE. Acum: e al platii noastre? */
  const nelegat = (motiv: string): VerdictIntoarcereGp => ({ fel: "nelegat", motiv, necunoscute });
  const operatie = latin1(dupaNume.get("OPERATION")?.[0]);
  if (operatie !== "CREATE_ORDER") return nelegat(`operatia e ${scurt(operatie) || "goala"}, nu CREATE_ORDER`);
  if (latin1(dupaNume.get("ORDERNUMBER")?.[0]) !== asteptat.numar) return nelegat("numarul platii nu e al platii din adresa");
  const merorder = dupaNume.get("MERORDERNUM");
  if (merorder && latin1(merorder[0]) !== asteptat.numar) return nelegat("MERORDERNUM nu e numarul platii");
  const md = dupaNume.get("MD");
  if (!md) return nelegat("lipseste MD");
  const mdText = latin1(md[0]);
  if (mdText !== asteptat.idPlata && !mdText.startsWith(`${asteptat.idPlata}#`)) return nelegat("MD nu e id-ul platii din adresa");
  const prcode = latin1(dupaNume.get("PRCODE")?.[0]);
  const srcode = latin1(dupaNume.get("SRCODE")?.[0]);
  if (!COD_BUN.test(prcode) || !COD_BUN.test(srcode)) return nelegat("PRCODE ori SRCODE nu sunt numere");

  const textBrut = dupaNume.get("RESULTTEXT")?.[0];
  const text = textBrut ? textDinOctetiGp(textBrut).replace(/[\x00-\x1F\x7F]/g, " ").trim().slice(0, 255) : "";
  return {
    fel: "verificat",
    prcode: Number(prcode),
    srcode: Number(srcode),
    text,
    mdSufix: mdText.length > asteptat.idPlata.length ? scurt(mdText.slice(asteptat.idPlata.length + 1), 100) : "",
    necunoscute,
    codare,
  };
}
