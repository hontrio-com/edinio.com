import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { timestampLibrapay } from "./cerere";
import { paginaFormularului } from "./formular";
import {
  CAMPURI_RASPUNS, semneaza, semneazaCererea, sirulRaspunsului, type CampuriRaspunsBrute, type NumeCampRaspuns,
} from "./semnatura";
import {
  FORMULAR_VALABIL_MS, HOTARARE_INTEPENITA_MS, NEVERIFICATA, adresaNotificariiLibrapay, declaraPlataAnulataLibrapay,
  expiraPlatileLibrapay, formularulPlatiiLibrapay, pornestePlataLibrapay, primesteMesajulLibrapay, reiaHotararileLibrapay,
  semnaleazaNotificariLipsaLibrapay, type RandPlata,
} from "./server";
import { FEREASTRA_PROASPETIMII_MS } from "./stari";

/*
 * ═══ REGULA DESPRE BANI A LIBRAPAY, CAP-COADA, PE O BAZA IN MEMORIE ═══
 *
 * Functiile ADEVARATE din `server.ts` (pornirea, formularul, mesajele, hotararea, cronul), cu baza de proba a
 * proiectului: scrierile chiar se intampla, filtrele chiar aleg randuri, iar verificarile tabelului (copiate din
 * migratie) chiar opresc o scriere. Mesajele LibraPay sunt semnate aici cu cheia din exemplul manualului, prin
 * functiile probate separat pe vectorul oficial si pe PHP (`semnatura.test.ts`). Se masoara STAREA de dupa: comanda,
 * plata, notificarile catre comerciant.
 *
 * ⚠ Fara chei Supabase in mediu: `logError` si `consumaLimita` isi fac singure clientul si cad tacut (asa sunt
 * scrise), deci proba nu poate scrie nimic intr-o baza adevarata. `consumaLimita` cazut raspunde „permis”, deci aici
 * nicio limita de „o data la X ore” nu opreste nimic: ce se numara e ce hotaraste codul fara ele.
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const ALT_MAGAZIN = "00000000-0000-4000-8000-0000000000b2";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000000c1";
/* Cheia din exemplul manualului LibraPay (publica): nu e cheia nimanui. */
const CHEIE = "00112233445566778899AABBCCDDEEFF";
const ALTA_CHEIE = "FFEEDDCCBBAA99887766554433221100";
const CFG_BRUT = {
  enabled: true, sandbox: true, merchant_name: "Casa Lumen SRL", merchant_url: "www.casalumen.ro",
  merchant_email: "plati@casalumen.ro", merchant_id: "000000012345678", terminal: "12345678", merchant_key: CHEIE,
};
const CONFIRMARE = `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`;
const FARA_COMANDA = `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=${encodeURIComponent(NEVERIFICATA)}`;

let baza: BazaInMemorie;
let tic = 0;

const STARI = ["creata", "autorizata", "respinsa", "expirata"];
const HOTARARI = ["in_lucru", "marcata", "de_marcat", "nelegata"];

function bazaNoua(): BazaInMemorie {
  const b = new BazaInMemorie();
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("librapay_plati", {
      implicite: (x) => ({
        id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
        moneda: "RON", stare: "creata", hotarare: null, hotarare_la: null, motiv: null, action: null, rc: null, mesaj: null,
        rrn: null, int_ref: null, aprobare: null, aprobat_bani: null, autorizata_la: null, timestamp_librapay: null,
        formular_la: null, intoarcere_la: null, ultima_notificare_la: null, incasata_la: null, incasat_bani: null,
        intors_la: null, intors_bani: 0, declarata_anulata_la: null, istoric: [],
        created_at: new Date().toISOString(), updated_at: new Date(Date.now() + ++tic).toISOString(),
      }),
      unice: [
        { nume: "librapay_plati_ordin_idx", coloane: ["ordin"] },
        /* Indexul din migratie: o singura plata nedeschisa pe comanda. */
        {
          nume: "librapay_plati_nedeschisa_idx", coloane: ["order_id"],
          unde: (r) => r.stare === "creata" && !r.formular_la && !r.intoarcere_la && !r.ultima_notificare_la,
        },
      ],
      /* Verificarile din `migrations/2027-03-01-librapay.sql`, copiate. */
      verifica: (r) => {
        if (!["test", "live"].includes(String(r.mediu))) return "librapay_plati_mediu_check";
        if (!/^[0-9]{8}$/.test(String(r.terminal))) return "librapay_plati_terminal_check";
        if (!/^[1-9][0-9]{9,14}$/.test(String(r.ordin))) return "librapay_plati_ordin_check";
        if (!(Number(r.suma_bani) > 0)) return "librapay_plati_suma_check";
        if (r.intors_bani !== null && !(Number(r.intors_bani) >= 0)) return "librapay_plati_intors_check";
        if (!STARI.includes(String(r.stare))) return "librapay_plati_stare_check";
        if (r.hotarare !== null && !HOTARARI.includes(String(r.hotarare))) return "librapay_plati_hotarare_check";
        if ((r.hotarare !== null) !== (r.stare === "autorizata")) return "librapay_plati_hotarare_stare_check";
        if (!Array.isArray(r.istoric)) return "librapay_plati_istoric_check";
        return null;
      },
      /* Declansatorul `set_updated_at`: fiecare scriere muta `updated_at` (pe el sta lacatul optimist). */
      inainteDeScriere: (nou, vechi) => { if (vechi) nou.updated_at = new Date(Date.now() + ++tic).toISOString(); },
    });
  return b;
}

function seminte(comanda: Partial<Rand> = {}, magazin: Partial<Rand> = {}, config: Partial<Rand> = {}): void {
  baza.from("businesses").insert({
    id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen",
    custom_domain: null, custom_domain_healthy: null, ...magazin,
  }).then(() => undefined);
  baza.from("store_settings").insert({ business_id: MAGAZIN, librapay_config: { ...CFG_BRUT, ...config } }).then(() => undefined);
  baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "librapay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    shipping_address: { county: "Cluj", city: "Cluj-Napoca", address: "Str. Memorandumului 12", postal_code: "400114" },
    billing_company: null, librapay_order: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

const comanda = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
const plati = () => baza.randuri("librapay_plati") as unknown as RandPlata[];
const notificari = () => baza.randuri("notifications");
const titluri = () => notificari().map((n) => String(n.title));
const proaspata = (p: RandPlata) => plati().find((x) => x.id === p.id)!;
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));
const acumMinus = (ms: number) => new Date(Date.now() - ms).toISOString();
const felurile = (p: RandPlata) => (proaspata(p).istoric as { fel: string }[]).map((x) => x.fel);

let urmatorulOrdin = 0;
/** O plata deja pornita, cum o lasa `pornestePlataLibrapay`. */
async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const ordin = `123${String(++urmatorulOrdin).padStart(9, "0")}`;
  const { data, error } = await baza.from("librapay_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", terminal: "12345678", ordin,
    descriere: `Comanda 0123 Casa Lumen ref ${ordin}`, backref: "https://www.edinio.com/api/librapay/intoarcere",
    suma_bani: 2413, ...extra,
  }).select("*").single();
  assert.equal(error, null, error?.message);
  return data as RandPlata;
}

type Campuri = Partial<Record<NumeCampRaspuns, string>>;
/** Un raspuns LibraPay semnat (implicit: plata aprobata, cu suma ceruta). */
function mesaj(p: Pick<RandPlata, "terminal" | "ordin" | "descriere">, peste: Campuri = {}, cheie = CHEIE): Map<string, Buffer | null> {
  const campuri: Record<NumeCampRaspuns, string> = {
    TERMINAL: p.terminal, TRTYPE: "0", ORDER: p.ordin, AMOUNT: "24.13", CURRENCY: "RON", DESC: p.descriere, ACTION: "0",
    RC: "00", MESSAGE: "Approved", RRN: "124941080275", INT_REF: "45169121996457I6", APPROVAL: "3PCK4Z",
    TIMESTAMP: timestampLibrapay(new Date()), NONCE: randomBytes(16).toString("hex"), ...peste,
  };
  const brute = Object.fromEntries(CAMPURI_RASPUNS.map((n) => [n, Buffer.from(campuri[n], "utf8")])) as CampuriRaspunsBrute;
  const m = new Map<string, Buffer | null>();
  for (const n of CAMPURI_RASPUNS) m.set(n, brute[n]);
  m.set("P_SIGN", Buffer.from(semneaza(sirulRaspunsului(brute, "kit"), cheie)!));
  return m;
}
const REFUZ: Campuri = { ACTION: "2", RC: "51", MESSAGE: "Insufficient funds", RRN: "", INT_REF: "", APPROVAL: "" };
/* Notificarea de „timp expirat”, ca in biblioteca Omnipay (campuri goale, suma 0.00). */
const TIMP_EXPIRAT: Campuri = { TRTYPE: "", AMOUNT: "0.00", ACTION: "", RC: "990", MESSAGE: "Transaction timeout", RRN: "", INT_REF: "", APPROVAL: "" };

const primeste = (m: Map<string, Buffer | null>, sursa: "intoarcere" | "notificare" = "notificare") =>
  primesteMesajulLibrapay(baza as never, m, sursa);
const porneste = () => pornestePlataLibrapay(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
const cron = () => reiaHotararileLibrapay(baza as never, { limita: 50, termen: Date.now() + 60_000 });

beforeEach(() => {
  baza = bazaNoua();
});
afterEach(async () => {
  await asteaptaFundalul();
});

// ═════════════════════════════════════════════════════════════════════

describe("pornirea platii", () => {
  test("⚠ cu cheia NEDECRIPTATA (`enc.v1.…`) plata nu porneste si nu se scrie niciun rand: cu ea nu se poate semna", async () => {
    seminte({}, {}, { merchant_key: "enc.v1.kJ8xZ0Zb3mQ2c1dVb0tKc2xhZGpmbGFrc2pkZg==" });
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 400, mesaj: "Plata prin LibraPay nu este disponibila la acest magazin." });
    assert.equal(plati().length, 0);
  });

  test("✅ scrie plata „creata”, cu ORDER-ul, descrierea si adresa de intoarcere, si trimite la pagina formularului", async () => {
    seminte();
    const r = await porneste();
    const p = plati()[0];
    assert.deepEqual(r, { ok: true, adresa: `/api/librapay/formular/${p.id}` });
    assert.equal(plati().length, 1);
    assert.equal(p.stare, "creata");
    assert.equal(p.hotarare, null);
    assert.equal(p.suma_bani, 2413);
    assert.equal(p.moneda, "RON");
    assert.equal(p.mediu, "test");
    assert.equal(p.terminal, "12345678");
    /* ORDER: cifrele numarului de comanda (fara zeroul din fata) si noua cifre la intamplare. */
    assert.match(p.ordin, /^123[0-9]{9}$/);
    assert.equal(p.descriere, `Comanda 0123 Casa Lumen ref ${p.ordin}`);
    assert.ok(p.descriere.length <= 50);
    assert.equal(p.backref, "https://www.edinio.com/api/librapay/intoarcere");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("adresa de intoarcere: pe domeniul propriu cand raspunde si incape in 80 de caractere, altfel pe platforma", async () => {
    seminte({}, { custom_domain: "casalumen.ro", custom_domain_healthy: true });
    await porneste();
    assert.equal(plati()[0].backref, "https://casalumen.ro/api/librapay/intoarcere");

    baza = bazaNoua();
    seminte({}, { custom_domain: "casalumen.ro", custom_domain_healthy: false });
    await porneste();
    assert.equal(plati()[0].backref, "https://www.edinio.com/api/librapay/intoarcere");

    baza = bazaNoua();
    seminte({}, { custom_domain: `${"foarte-lung-".repeat(5)}magazin.ro`, custom_domain_healthy: true });
    await porneste();
    assert.equal(plati()[0].backref, "https://www.edinio.com/api/librapay/intoarcere");
    assert.ok(plati()[0].backref.length <= 80);
  });

  test("⚠⚠ DUBLUL CLIC: plata pornita adineauri se REFOLOSESTE (un singur ORDER)", async () => {
    seminte();
    const [a, b] = [await porneste(), await porneste()];
    assert.deepEqual(a, b);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ plata al carei FORMULAR a fost deja dat clientului NU se refoloseste: ORDER-ul ei a plecat la LibraPay, deci ORDER NOU", async () => {
    seminte();
    const a = await porneste();
    const prima = plati()[0];
    /* Browserul cere pagina formularului (care se trimite singura la LibraPay). */
    const pagina = await formularulPlatiiLibrapay(baza as never, prima.id);
    assert.equal(pagina.ok, true);
    assert.ok(proaspata(prima).formular_la, "deschiderea formularului nu s-a notat");
    /* Clientul se intoarce de pe pagina cardului si apasa din nou, in acelasi minut. */
    const b = await porneste();
    assert.equal(plati().length, 2);
    const noua = plati().find((x) => x.id !== prima.id)!;
    assert.notEqual(noua.ordin, prima.ordin);
    assert.notDeepEqual(b, a);
    assert.deepEqual(b, { ok: true, adresa: `/api/librapay/formular/${noua.id}` });
    /* Iar un dublu clic pe a doua incercare (formularul ei inca nedeschis) o refoloseste pe ea, nu face a treia. */
    assert.deepEqual(await porneste(), b);
    assert.equal(plati().length, 2);
  });

  test("o plata pornita acum doua minute nu se mai refoloseste: ORDER NOU (unul repetat e, la LibraPay, duplicat)", async () => {
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(120_000) });
    const r = await porneste();
    assert.equal(plati().length, 2);
    const noua = plati().find((x) => x.id !== veche.id)!;
    assert.notEqual(noua.ordin, veche.ordin);
    assert.deepEqual(r, { ok: true, adresa: `/api/librapay/formular/${noua.id}` });
  });

  test("⚠ plata abia pornita NU se refoloseste daca s-a schimbat totalul, terminalul ori mediul: formularul ei ar fi refuzat", async () => {
    seminte();
    await porneste();
    baza.schimba("orders", () => true, { total: 30 });
    await porneste();
    assert.deepEqual(plati().map((x) => x.suma_bani), [2413, 3000]);

    baza.schimba("store_settings", () => true, { librapay_config: { ...CFG_BRUT, terminal: "87654321", merchant_id: "000000087654321" } });
    await porneste();
    assert.deepEqual(plati().map((x) => x.terminal), ["12345678", "12345678", "87654321"]);

    baza.schimba("store_settings", () => true, { librapay_config: { ...CFG_BRUT, terminal: "87654321", merchant_id: "000000087654321", sandbox: false } });
    const r = await porneste();
    assert.deepEqual(plati().map((x) => x.mediu), ["test", "test", "test", "live"]);
    assert.deepEqual(r, { ok: true, adresa: `/api/librapay/formular/${plati()[3].id}` });
    /* Si, cu aceleasi date, a cincea pornire o refoloseste pe a patra. */
    assert.deepEqual(await porneste(), r);
    assert.equal(plati().length, 4);
    /* Fiecare plata nedeschisa pe alte date s-a inchis inainte de cea noua (o singura nedeschisa pe comanda). */
    assert.deepEqual(plati().map((x) => x.stare), ["expirata", "expirata", "expirata", "creata"]);
  });

  // ─── Porniri deodata (08.12.2026): o singura plata nedeschisa pe comanda ────
  const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
  const formular = (id: string) => ({ ok: true, adresa: `/api/librapay/formular/${id}` });
  /**
   * Baza vazuta de pornire, cu o alta pornire a aceleiasi comenzi care scrie prima, intre citirea si scrierea mea
   * (`concurenta` = randul ei), si, daca se cere, cu ceva stricat chiar inaintea scrierii mele.
   */
  const cuAltaPornire = (concurenta: Partial<RandPlata>, inainteDeScriere: () => void = () => undefined) => ({
    from: (t: string) => {
      const q = baza.from(t);
      if (t !== "librapay_plati") return q;
      const insertBun = q.insert.bind(q);
      q.insert = ((valori: Rand) => {
        const lant = {
          select: () => lant,
          single: async () => {
            await plataPornita(concurenta);
            inainteDeScriere();
            return insertBun(valori).select("*").single();
          },
        };
        return lant as never;
      }) as typeof q.insert;
      return q;
    },
  });

  test("⚠⚠ porniri sosite IN ACEEASI CLIPA: un singur ORDER, iar toate primesc formularul aceleiasi plati", async () => {
    seminte();
    const raspunsuri = await Promise.all([porneste(), porneste(), porneste()]);
    assert.equal(plati().length, 1, "doua porniri deodata au scris doua ORDER-uri");
    const [p] = plati();
    assert.deepEqual(raspunsuri, [formular(p.id), formular(p.id), formular(p.id)]);
    assert.equal(p.stare, "creata");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ alta pornire a scris prima o plata nedeschisa intre citirea si scrierea mea: a mea cade pe indexul unic si primesc formularul ei", async () => {
    seminte();
    const r = await pornestePlataLibrapay(cuAltaPornire({}) as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(plati().length, 1);
    assert.deepEqual(r, formular(plati()[0].id));
  });

  test("⚠ ...dar daca plata scrisa prima e pe ALTE date (alt total), nu i se da formularul: pornirea se opreste si nu scrie nimic", async () => {
    seminte();
    const r = await pornestePlataLibrapay(cuAltaPornire({ suma_bani: 9999 }) as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].suma_bani, 9999);
  });

  test("⚠ ...iar daca plata scrisa prima nu se poate citi (baza), pornirea se opreste: niciun formular", async () => {
    seminte();
    const r = await pornestePlataLibrapay(cuAltaPornire({}, () => baza.cade("librapay_plati", "select")) as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.deepEqual(r, { ok: false, status: 503, mesaj: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.equal(plati().length, 1);
  });

  test("⚠ o plata nedeschisa pe care n-o mai dam (pornita acum doua minute) se inchide ca „expirata” inainte de cea noua, iar legatura ei nu mai da formular", async () => {
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(120_000) });
    const r = await porneste();
    const noua = plati().find((x) => x.id !== veche.id)!;
    assert.deepEqual(r, formular(noua.id));
    assert.equal(noua.stare, "creata");
    assert.equal(proaspata(veche).stare, "expirata");
    assert.deepEqual(felurile(veche), ["inlocuita"]);
    /* Legatura veche, ramasa poate intr-o alta fila, nu mai da un formular (deci nici al doilea ORDER la LibraPay). */
    const pagina = await formularulPlatiiLibrapay(baza as never, veche.id);
    assert.equal(pagina.ok, false);
    assert.match(String(!pagina.ok && pagina.catre), /status=esuat/);
  });

  test("⚠ daca plata veche nedeschisa nu se lasa inchisa (baza cade), nu se scrie alta peste ea", async () => {
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(120_000) });
    baza.cade("librapay_plati", "update");
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(plati().length, 1);
    assert.equal(proaspata(veche).stare, "creata");
  });

  test("⚠ ...si nici nu se incearca scrierea: oprirea nu se sprijina doar pe indexul unic (fara el, migratia neaplicata, ar fi ramas doua plati nedeschise)", async () => {
    /* Gasit de proba mutatiilor din 08.12.2026: cu indexul, o scriere incercata cadea oricum, deci 409 iesea si fara regula. */
    seminte();
    await plataPornita({ created_at: acumMinus(120_000) });
    baza.cade("librapay_plati", "update");
    let scrieri = 0;
    const numarate = {
      from: (t: string) => {
        const q = baza.from(t);
        if (t !== "librapay_plati") return q;
        const insertBun = q.insert.bind(q);
        q.insert = ((valori: Rand) => { scrieri++; return insertBun(valori); }) as typeof q.insert;
        return q;
      },
    };
    const r = await pornestePlataLibrapay(numarate as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(scrieri, 0, "dupa o inlocuire picata s-a incercat scrierea unei plati noi");
  });

  test("⚠ alta pornire a scris prima, iar comanda are si o plata mai veche DESCHISA (formularul ei dat): primesc formularul celei scrise prima, nu un 409", async () => {
    /*
     * Gasit de proba mutatiilor din 08.12.2026: plata scrisa de cealalta pornire se citeste cu aceleasi patru conditii
     * ca indexul. Citita doar dupa comanda, putea iesi plata veche (nedeschisa nu e), iar clientul primea „se pregateste”.
     */
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(6 * 60_000), formular_la: acumMinus(5 * 60_000) });
    const r = await pornestePlataLibrapay(cuAltaPornire({}) as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(plati().length, 2);
    const scrisaPrima = plati().find((x) => x.id !== veche.id)!;
    assert.deepEqual(r, formular(scrisaPrima.id));
    assert.equal(proaspata(veche).stare, "creata");
  });

  test("⚠⚠ formularul platii vechi se deschide chiar in clipa inchiderii ei: plata veche ramane neatinsa (ORDER-ul ei a plecat), iar pornirea face ORDER nou", async () => {
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(120_000) });
    const cuFormularDeschis = {
      from: (t: string) => {
        const q = baza.from(t);
        if (t !== "librapay_plati") return q;
        const updateBun = q.update.bind(q);
        q.update = ((valori: Rand) => {
          /* Chiar inaintea inchiderii, browserul altei file cere pagina formularului platii vechi. */
          baza.schimba("librapay_plati", (x) => x.id === veche.id, { formular_la: new Date().toISOString() });
          return updateBun(valori);
        }) as typeof q.update;
        return q;
      },
    };
    const r = await pornestePlataLibrapay(cuFormularDeschis as never, { orderId: COMANDA, businessId: MAGAZIN });
    const noua = plati().find((x) => x.id !== veche.id)!;
    assert.deepEqual(r, formular(noua.id));
    assert.equal(proaspata(veche).stare, "creata");
    assert.deepEqual(felurile(veche), []);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ „expirata” e doar o eticheta: o aprobare sosita totusi pe plata inlocuita (formularul ei dat chiar atunci) plateste comanda", async () => {
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(120_000) });
    await porneste();
    assert.equal(proaspata(veche).stare, "expirata");
    await primeste(mesaj(veche), "notificare");
    assert.equal(proaspata(veche).stare, "autorizata");
    assert.equal(proaspata(veche).hotarare, "marcata");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().librapay_order, veche.ordin);
  });

  test("⚠ o plata despre care a venit deja o veste (duplicat) nu se refoloseste, oricat de noua", async () => {
    seminte();
    const p = await plataPornita();
    const r1 = await primeste(mesaj(p, { ACTION: "1", RC: "", MESSAGE: "Duplicate transaction" }), "intoarcere");
    assert.equal(r1.fel === "aplicat" && r1.mesaj, "duplicat");
    assert.equal(proaspata(p).stare, "creata");
    await porneste();
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ o plata APROBATA si neintoarsa opreste alta: clientul merge la confirmare, nu la o a doua plata", async () => {
    seminte();
    await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "veste_tarzie", aprobat_bani: 2413 });
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(plati().length, 1);
  });

  test("⚠ plata aprobata din care s-au intors TOTI banii nu mai tine comanda; cu suma nestiuta (NULL) inca o tine", async () => {
    seminte();
    const p = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "comanda_anulata", aprobat_bani: 2413, intors_bani: null });
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    baza.schimba("librapay_plati", (x) => x.id === p.id, { intors_bani: 2413 });
    const r = await porneste();
    assert.equal(plati().length, 2);
    assert.equal(r.ok && r.adresa.startsWith("/api/librapay/formular/"), true);
  });

  test("refuzurile de dinainte: comanda platita, anulata, cu alta metoda, LibraPay neconfigurat, total zero", async () => {
    for (const [extra, status, text] of [
      [{ payment_status: "paid" }, 400, /deja platita/], [{ payment_status: "refunded" }, 400, /deja platita/],
      [{ status: "cancelled" }, 400, /anulata/], [{ payment_method: "cash_on_delivery" }, 400, /LibraPay/],
      [{ total: 0 }, 400, /Totalul/],
    ] as const) {
      baza = bazaNoua();
      seminte(extra);
      const r = await porneste();
      assert.equal(!r.ok && r.status, status, JSON.stringify(extra));
      assert.match(!r.ok ? r.mesaj : "", text);
      assert.ok(!r.ok && !/[ăâîșț]/i.test(r.mesaj), "mesajul pentru client are diacritice");
      assert.equal(plati().length, 0);
    }
    for (const config of [{ enabled: false }, { merchant_key: "" }, { merchant_name: "" }, { terminal: "123" }]) {
      baza = bazaNoua();
      seminte({}, {}, config);
      const r = await porneste();
      assert.equal(!r.ok && r.status, 400, JSON.stringify(config));
      assert.equal(plati().length, 0);
    }
    baza = bazaNoua();
    seminte();
    const r = await pornestePlataLibrapay(baza as never, { orderId: COMANDA, businessId: ALT_MAGAZIN });
    assert.equal(!r.ok && r.status, 404, "comanda altui magazin nu se poate plati de aici");
  });

  test("⚠ ORDER-ul tras exista deja (indexul unic): se trage altul; baza cazuta: nimic nu pleaca", async () => {
    seminte();
    let prima = true;
    const cuCiocnire = {
      from: (t: string) => {
        const q = baza.from(t);
        if (t !== "librapay_plati") return q;
        const insertBun = q.insert.bind(q);
        q.insert = ((valori: Rand) => {
          if (!prima) return insertBun(valori);
          prima = false;
          const fals = { select: () => fals, single: async () => ({ data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } }) };
          return fals as never;
        }) as typeof q.insert;
        return q;
      },
    };
    const r = await pornestePlataLibrapay(cuCiocnire as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(r.ok, true);
    assert.equal(plati().length, 1);

    baza = bazaNoua();
    seminte();
    baza.cade("librapay_plati", "insert", "baza a cazut");
    const r2 = await porneste();
    assert.equal(!r2.ok && r2.status, 503);
    assert.equal(plati().length, 0);
  });
});

// ═════════════════════════════════════════════════════════════════════

/** Campurile ascunse ale formularului, in ordinea din pagina. */
function campuriDinPagina(html: string): [string, string][] {
  const dezescapat = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map((m) => [dezescapat(m[1]), dezescapat(m[2])]);
}

describe("formularul semnat", () => {
  test("✅ cele zece campuri din manual, in ordine, semnate cu datele comerciantului; catre pagina de TEST", async () => {
    seminte();
    await porneste();
    const p = plati()[0];
    const r = await formularulPlatiiLibrapay(baza as never, p.id);
    assert.equal(r.ok, true);
    const html = r.ok ? r.html : "";
    assert.match(html, /<form id="PaymentForm" name="PaymentForm" method="post" action="https:\/\/merchant\.librapay\.ro\/pay_auth\.php"/);
    const campuri = campuriDinPagina(html);
    assert.deepEqual(campuri.map((c) => c[0]), ["AMOUNT", "CURRENCY", "ORDER", "DESC", "TERMINAL", "TIMESTAMP", "NONCE", "BACKREF", "DATA_CUSTOM", "P_SIGN"]);
    const v = Object.fromEntries(campuri);
    assert.equal(v.AMOUNT, "24.13");
    assert.equal(v.CURRENCY, "RON");
    assert.equal(v.ORDER, p.ordin);
    assert.equal(v.DESC, p.descriere);
    assert.equal(v.TERMINAL, "12345678");
    assert.equal(v.BACKREF, "https://www.edinio.com/api/librapay/intoarcere");
    assert.match(v.NONCE, /^[0-9a-f]{32}$/);
    assert.match(v.TIMESTAMP, /^[0-9]{14}$/);
    /* TIMESTAMP-ul e al deschiderii (GMT): LibraPay respinge o cerere mai veche de o ora. */
    assert.ok(Math.abs(Number(timestampLibrapay(new Date())) - Number(v.TIMESTAMP)) <= 5);
    /* Semnatura, refacuta aici din campurile paginii si din ce stie numai comerciantul (nume, URL, e-mail, ID). */
    assert.equal(v.P_SIGN, semneazaCererea({
      amount: v.AMOUNT, currency: v.CURRENCY, order: v.ORDER, desc: v.DESC, merchName: "Casa Lumen SRL", merchUrl: "www.casalumen.ro",
      merchant: "000000012345678", terminal: v.TERMINAL, email: "plati@casalumen.ro", trtype: "0", timestamp: v.TIMESTAMP, nonce: v.NONCE, backref: v.BACKREF,
    }, CHEIE));
    /* DATA_CUSTOM: tabloul PHP serializat, cu produsul unic si datele clientului. */
    const serializat = Buffer.from(v.DATA_CUSTOM, "base64").toString("utf8");
    assert.match(serializat, /^a:2:\{s:12:"ProductsData";a:1:\{i:0;a:6:\{s:8:"ItemName";s:12:"Comanda 0123";/);
    assert.match(serializat, /s:5:"Price";s:5:"24\.13";/);
    assert.match(serializat, /s:5:"Email";s:15:"ana@example\.com";s:4:"Name";s:7:"Ana Pop";s:5:"Phone";s:10:"0722123456";/);
    assert.match(serializat, /s:15:"ShippingAddress";s:22:"Str\. Memorandumului 12";/);
    /* Nimic secret in pagina: nici cheia, nici numele ori e-mailul comerciantului (intra doar in semnatura). */
    assert.ok(!html.includes(CHEIE));
    assert.ok(!html.includes("plati@casalumen.ro"));
    assert.ok(!html.includes("Casa Lumen SRL"));
    assert.ok(!/[ăâîșț]/i.test(html), "pagina pentru client are diacritice");
    assert.ok(proaspata(p).formular_la, "deschiderea formularului nu s-a notat");
    assert.deepEqual(felurile(p), ["pornita", "formular"]);
  });

  test("a doua deschidere: acelasi ORDER, alt NONCE; prima deschidere ramane cea notata", async () => {
    seminte();
    const p = await plataPornita();
    const r1 = await formularulPlatiiLibrapay(baza as never, p.id);
    const prima = proaspata(p).formular_la;
    const r2 = await formularulPlatiiLibrapay(baza as never, p.id);
    const [a, b] = [r1, r2].map((r) => Object.fromEntries(campuriDinPagina(r.ok ? r.html : "")));
    assert.equal(a.ORDER, b.ORDER);
    assert.notEqual(a.NONCE, b.NONCE);
    assert.notEqual(a.P_SIGN, b.P_SIGN);
    assert.equal(proaspata(p).formular_la, prima);
    assert.deepEqual(felurile(p), ["formular"]);
  });

  test("mediul real trimite la secure.librapay.ro; factura pe firma ajunge in DATA_CUSTOM", async () => {
    seminte({ billing_company: { cui: "RO12345678", company_name: "Lumen Trade SRL", address: "Bd. Eroilor 5", city: "Cluj-Napoca", county: "Cluj" } }, {}, { sandbox: false });
    const p = await plataPornita({ mediu: "live" });
    const r = await formularulPlatiiLibrapay(baza as never, p.id);
    const html = r.ok ? r.html : "";
    assert.match(html, /action="https:\/\/secure\.librapay\.ro\/pay_auth\.php"/);
    const serializat = Buffer.from(Object.fromEntries(campuriDinPagina(html)).DATA_CUSTOM, "base64").toString("utf8");
    assert.match(serializat, /s:9:"BillingID";s:10:"RO12345678";/);
    assert.match(serializat, /s:11:"BillingName";s:15:"Lumen Trade SRL";/);
  });

  test("⚠⚠ formularul NU se mai da cand comanda nu mai asteapta banii astia", async () => {
    const esec = (text: string) => `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=${encodeURIComponent(text)}&orderId=${COMANDA}`;
    const cazuri: [string, Partial<Rand>, Partial<RandPlata>, Partial<Rand>, string][] = [
      ["comanda platita intre timp", { payment_status: "paid" }, {}, {}, CONFIRMARE],
      ["comanda anulata", { status: "cancelled" }, {}, {}, CONFIRMARE],
      ["plata asta e deja aprobata", {}, { stare: "autorizata", hotarare: "marcata" }, {}, CONFIRMARE],
      ["plata refuzata", {}, { stare: "respinsa" }, {}, esec("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.")],
      ["legatura veche", {}, { created_at: acumMinus(FORMULAR_VALABIL_MS + 5_000) }, {}, esec("Legatura de plata a expirat. Poti incerca din nou.")],
      ["alta metoda de plata", { payment_method: "cash_on_delivery" }, {}, {}, esec("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.")],
      ["total schimbat", { total: 30 }, {}, {}, esec("Totalul comenzii s-a schimbat. Porneste plata din nou.")],
      ["alt terminal in configurare", {}, {}, { terminal: "87654321", merchant_id: "000000087654321" }, esec("Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.")],
      ["alt mediu", {}, {}, { sandbox: false }, esec("Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.")],
      ["LibraPay oprit", {}, {}, { enabled: false }, esec("Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.")],
      /* `librapayGata` o socoteste gata (asa o vad Setarile), dar cu ea nu se poate semna: formularul nu se da. */
      ["cheia nedecriptata", {}, {}, { merchant_key: "enc.v1.kJ8xZ0Zb3mQ2c1dVb0tKc2xhZGpmbGFrc2pkZg==" }, esec("Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.")],
    ];
    for (const [nume, comandaExtra, plataExtra, config, catre] of cazuri) {
      baza = bazaNoua();
      seminte(comandaExtra, {}, config);
      const p = await plataPornita(plataExtra);
      const r = await formularulPlatiiLibrapay(baza as never, p.id);
      assert.deepEqual(r, { ok: false, catre }, nume);
      assert.equal(proaspata(p).formular_la, null, nume);
    }
  });

  test("plata necunoscuta ori cu comanda stearsa: prima pagina, fara nimic despre vreo comanda", async () => {
    seminte();
    assert.deepEqual(await formularulPlatiiLibrapay(baza as never, "00000000-0000-4000-8000-00000000dead"), { ok: false, catre: null });
    const p = await plataPornita({ order_id: null });
    assert.deepEqual(await formularulPlatiiLibrapay(baza as never, p.id), { ok: false, catre: null });
  });

  test("pagina escapeaza orice valoare: o ghilimea nu rupe atributul si nu adauga campuri", () => {
    const html = paginaFormularului({
      actiune: "https://merchant.librapay.ro/pay_auth.php",
      campuri: [["DESC", 'Comanda "1" <b>&</b> \' /><input name="AMOUNT" value="0.01']],
      inapoi: 'https://x.ro/?a=1&b="2"',
    });
    assert.deepEqual(campuriDinPagina(html), [["DESC", 'Comanda "1" <b>&</b> \' /><input name="AMOUNT" value="0.01']]);
    assert.equal((html.match(/<input /g) ?? []).length, 1);
    assert.ok(html.includes('href="https://x.ro/?a=1&amp;b=&quot;2&quot;"'));
  });
});

// ═════════════════════════════════════════════════════════════════════

describe("aprobarea: comanda se marcheaza platita o singura data", () => {
  test("✅ intoarcerea clientului cu plata aprobata: comanda platita si confirmata, cu ORDER-ul pe ea", async () => {
    seminte();
    const p = await plataPornita();
    const r = await primeste(mesaj(p), "intoarcere");
    assert.deepEqual(r, { fel: "aplicat", mesaj: "aprobare", catre: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().librapay_order, p.ordin);
    const dupa = proaspata(p);
    assert.equal(dupa.stare, "autorizata");
    assert.equal(dupa.hotarare, "marcata");
    assert.equal(dupa.motiv, null);
    assert.equal(dupa.aprobat_bani, 2413);
    assert.equal(dupa.rrn, "124941080275");
    assert.equal(dupa.int_ref, "45169121996457I6");
    assert.equal(dupa.aprobare, "3PCK4Z");
    assert.equal(dupa.rc, "00");
    assert.ok(dupa.autorizata_la && dupa.intoarcere_la && dupa.hotarare_la);
    assert.equal(dupa.ultima_notificare_la, null);
    assert.equal(notificari().length, 0);
  });

  test("notificarea de dupa intoarcere (si repetarile ei): nimic nou, comanda nu se mai atinge", async () => {
    seminte();
    const p = await plataPornita();
    const m = mesaj(p);
    await primeste(m, "intoarcere");
    const scrieriComanda = () => baza.jurnal.filter((j) => j.tabel === "orders" && j.operatie === "update").length;
    const inainte = scrieriComanda();
    for (let i = 0; i < 3; i++) assert.deepEqual(await primeste(m, "notificare"), { fel: "aplicat", mesaj: "aprobare", catre: CONFIRMARE });
    /* Si o notificare cu alt NONCE (LibraPay isi poate reface mesajul), despre aceeasi tranzactie. */
    await primeste(mesaj(p), "notificare");
    assert.equal(scrieriComanda(), inainte, "comanda a fost scrisa din nou");
    assert.ok(proaspata(p).ultima_notificare_la);
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(notificari().length, 0);
    /* Istoricul nu creste cu fiecare repetare: un rand pe mesaj si pe canal. */
    assert.deepEqual(felurile(p), ["aprobare", "aprobare_repetata", "aprobare_repetata"]);
  });

  test("⚠⚠ INTOARCEREA SI NOTIFICAREA SOSITE DEODATA: o singura marcare, nicio alarma", async () => {
    for (let runda = 0; runda < 20; runda++) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const m = mesaj(p);
      const [a, b] = await Promise.all([primeste(m, "intoarcere"), primeste(m, "notificare")]);
      assert.equal(a.fel, "aplicat");
      assert.equal(b.fel, "aplicat");
      assert.equal(comanda().payment_status, "paid");
      assert.equal(proaspata(p).hotarare, "marcata");
      /*
       * O singura revendicare: cine a pierdut a recitit randul si s-a trecut ca „aprobare repetata”. (Fara lacatul de pe
       * `updated_at`, a doua scriere ar fi sters-o pe prima si istoricul ar avea un singur rand.)
       */
      assert.deepEqual(felurile(p), ["aprobare", "aprobare_repetata"]);
      assert.ok(proaspata(p).intoarcere_la && proaspata(p).ultima_notificare_la, "clipa unuia dintre canale s-a pierdut");
      assert.equal(notificari().length, 0);
    }
  });

  test("⚠⚠ SEMNATURA GRESITA: nimic nu se schimba, clientul nu afla id-ul comenzii, comerciantul afla", async () => {
    seminte();
    const p = await plataPornita();
    const inainte = JSON.stringify(proaspata(p));
    const r = await primeste(mesaj(p, {}, ALTA_CHEIE), "intoarcere");
    assert.deepEqual(r, { fel: "neverificat", motiv: "semnatura", catre: FARA_COMANDA });
    assert.ok(!String(r.catre).includes(COMANDA));
    assert.equal(JSON.stringify(proaspata(p)), inainte);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Răspunsurile LibraPay nu trec verificarea"]);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
  });

  test("⚠⚠ un camp schimbat dupa semnare (suma, ACTION, RC, ORDER-ul altei plati) nu trece", async () => {
    seminte();
    /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
    const p = await plataPornita({ formular_la: acumMinus(1000) });
    const alta = await plataPornita();
    for (const [camp, valoare] of [["AMOUNT", "0.01"], ["ACTION", "0"], ["RC", "00"], ["TRTYPE", "21"], ["ORDER", alta.ordin]] as const) {
      const m = mesaj(p, REFUZ);
      m.set(camp, Buffer.from(valoare));
      const r = await primeste(m, "intoarcere");
      assert.equal(r.fel, "neverificat", camp);
    }
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(proaspata(alta).stare, "creata");
  });

  test("fara cheie in configurare: raspunsul nu se poate verifica, nimic nu se schimba", async () => {
    seminte({}, {}, { merchant_key: "" });
    const p = await plataPornita();
    const r = await primeste(mesaj(p));
    assert.deepEqual(r, { fel: "neverificat", motiv: "cheie", catre: FARA_COMANDA });
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("LibraPay oprit in panou dupa pornirea platii: raspunsul tot se primeste (banii clientului sunt blocati)", async () => {
    seminte({}, {}, { enabled: false });
    const p = await plataPornita();
    await primeste(mesaj(p));
    assert.equal(comanda().payment_status, "paid");
  });

  test("ce nu e un mesaj LibraPay: camp semnat repetat, fara P_SIGN, ORDER cu litere; ORDER necunoscut", async () => {
    seminte();
    const p = await plataPornita();
    const repetat = mesaj(p);
    repetat.set("AMOUNT", null);
    assert.deepEqual(await primeste(repetat), { fel: "nu_e_mesaj", catre: null });
    const faraSemn = mesaj(p);
    faraSemn.delete("P_SIGN");
    assert.deepEqual(await primeste(faraSemn), { fel: "nu_e_mesaj", catre: null });
    assert.deepEqual(await primeste(mesaj({ ...p, ordin: "12ab34567890" })), { fel: "nu_e_mesaj", catre: null });
    assert.deepEqual(await primeste(mesaj({ ...p, ordin: "999000111222" })), { fel: "necunoscuta", ordin: "999000111222", catre: null });
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(notificari().length, 0);
  });

  test("⚠ semnat cu cheia magazinului, dar pentru ALT terminal: nu e despre plata asta, ignorat", async () => {
    seminte();
    const p = await plataPornita();
    const r = await primeste(mesaj({ ...p, terminal: "87654321" }), "intoarcere");
    assert.deepEqual(r, { fel: "strain", catre: FARA_COMANDA });
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ ALTA SUMA aprobata decat cea ceruta (semnata corect): comanda NU se marcheaza, comerciantul afla o data", async () => {
    seminte();
    const p = await plataPornita();
    const m = mesaj(p, { AMOUNT: "1.00" });
    await primeste(m, "intoarcere");
    await primeste(m, "notificare");
    await primeste(mesaj(p, { AMOUNT: "1.00" }), "notificare");
    await cron();
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).hotarare, "nelegata");
    assert.equal(proaspata(p).motiv, "alta_suma");
    assert.equal(proaspata(p).aprobat_bani, 100);
    assert.deepEqual(titluri(), ["LibraPay a aprobat altă sumă pentru comanda #0123"]);
    assert.match(String(notificari()[0].message), /a aprobat 1 lei .*am cerut 24,13 lei/);
  });

  test("⚠ suma necitibila ori alta moneda: „nu stiu” nu e „aceeasi suma”", async () => {
    for (const peste of [{ AMOUNT: "24,13" }, { AMOUNT: "" }, { CURRENCY: "EUR" }, { AMOUNT: "24.130" }] as Campuri[]) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      await primeste(mesaj(p, peste));
      assert.equal(comanda().payment_status, "unpaid", JSON.stringify(peste));
      assert.equal(proaspata(p).motiv, "alta_suma", JSON.stringify(peste));
      assert.equal(proaspata(p).aprobat_bani, null, JSON.stringify(peste));
    }
  });

  test("suma scrisa „24.1” ori „24” inseamna acelasi numar ca „24.10” / „24.00” (nu se respinge pe forma)", async () => {
    seminte({ total: 24.1 });
    const p = await plataPornita({ suma_bani: 2410 });
    await primeste(mesaj(p, { AMOUNT: "24.1" }));
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ VESTEA TARZIE NU MARCHEAZA: plata pornita acum patru ore, aprobata abia acum", async () => {
    seminte();
    const p = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 3600_000) });
    const r = await primeste(mesaj(p), "notificare");
    assert.equal(r.fel, "aplicat");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "autorizata");
    assert.equal(proaspata(p).hotarare, "nelegata");
    assert.equal(proaspata(p).motiv, "veste_tarzie");
    assert.deepEqual(titluri(), ["Confirmare LibraPay întârziată pentru comanda #0123"]);
    assert.match(String(notificari()[0].message), /a ajuns la 4 ore de la pornirea plății/);
  });

  test("la marginea ferestrei: cu un minut inainte se marcheaza, cu un minut dupa nu", async () => {
    seminte();
    const inauntru = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS - 60_000) });
    await primeste(mesaj(inauntru));
    assert.equal(comanda().payment_status, "paid");
    baza = bazaNoua();
    seminte();
    const afara = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000) });
    await primeste(mesaj(afara));
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("comanda cu alt total, cu alta metoda, stearsa: plata aprobata ramane nelegata, cu motivul ei", async () => {
    const cazuri: [Partial<Rand> | null, string, RegExp][] = [
      [{ total: 30 }, "total_schimbat", /a aprobat 24,13 lei .*totalul comenzii este acum 30 lei/],
      [{ payment_method: "cash_on_delivery" }, "alta_metoda", /metoda de plată a comenzii a fost schimbată/],
      [null, "comanda_stearsa", /a fost ștearsă din Edinio/],
    ];
    for (const [extra, motiv, text] of cazuri) {
      baza = bazaNoua();
      seminte(extra ?? {});
      const p = await plataPornita();
      if (extra === null) baza.sterge("orders", () => true);
      await primeste(mesaj(p));
      assert.equal(proaspata(p).hotarare, "nelegata", motiv);
      assert.equal(proaspata(p).motiv, motiv);
      assert.equal(notificari().length, 1, motiv);
      assert.match(String(notificari()[0].message), text);
      if (extra !== null) assert.equal(comanda().payment_status, "unpaid", motiv);
    }
  });

  /* Gasit la proba din 06.12.2026: omul era trimis sa marcheze comanda de mana fara sa i se spuna ca banii sunt doar blocati. */
  test("⚠⚠ PRE-AUTORIZARE: orice semnalare care trimite omul sa marcheze comanda de mana ii spune si sa INCASEZE banii", async () => {
    const cazuri: [string, () => Promise<void>][] = [
      ["alta_suma", async () => { seminte(); await primeste(mesaj(await plataPornita(), { AMOUNT: "1.00" })); }],
      ["total_schimbat", async () => { seminte({ total: 30 }); await primeste(mesaj(await plataPornita())); }],
      ["alta_metoda", async () => { seminte({ payment_method: "cash_on_delivery" }); await primeste(mesaj(await plataPornita())); }],
      ["comanda_anulata", async () => { seminte({ status: "cancelled" }); await primeste(mesaj(await plataPornita())); }],
      ["veste_tarzie", async () => { seminte(); await primeste(mesaj(await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000) }))); }],
      ["contradictoriu", async () => { seminte(); await primeste(mesaj(await plataPornita(), { ACTION: "0", RC: "51" }), "intoarcere"); }],
    ];
    for (const [nume, fa] of cazuri) {
      baza = bazaNoua();
      await fa();
      assert.equal(notificari().length, 1, nume);
      const spus = String(notificari()[0].message);
      assert.match(spus, /plătită de mână/, `${nume}: semnalarea nu mai trimite la marcarea de mana, deci cazul nu mai masoara nimic`);
      assert.match(spus, /încasează/, `${nume}: marcarea de mana fara incasare lasa banii sa se deblocheze`);
      assert.equal(comanda().payment_status, "unpaid", nume);
    }
  });

  test("plata a carei comanda a fost stearsa cu totul (order_id gol): nelegata, clientul nu primeste nimic despre comanda", async () => {
    seminte();
    const p = await plataPornita({ order_id: null });
    const r = await primeste(mesaj(p), "intoarcere");
    assert.deepEqual(r, { fel: "aplicat", mesaj: "aprobare", catre: FARA_COMANDA });
    assert.equal(proaspata(p).motiv, "comanda_stearsa");
  });

  test("⚠⚠ PLATA DUBLA, pe dos: prima aprobare ramane NELEGATA (veste tarzie), a doua plata plateste comanda: prima a devenit plata in plus si se spune, o data", async () => {
    seminte();
    /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
    const veche = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000), formular_la: acumMinus(FEREASTRA_PROASPETIMII_MS) });
    const noua = await plataPornita();
    await primeste(mesaj(veche, { RRN: "111111111111" }), "notificare");
    assert.equal(proaspata(veche).motiv, "veste_tarzie");
    assert.deepEqual(titluri(), ["Confirmare LibraPay întârziată pentru comanda #0123"]);
    /* Fila cealalta, deschisa dinainte, plateste comanda. */
    const m = mesaj(noua, { RRN: "222222222222" });
    await primeste(m, "intoarcere");
    await primeste(m, "notificare");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().librapay_order, noua.ordin);
    assert.equal(proaspata(noua).hotarare, "marcata");
    assert.equal(proaspata(veche).hotarare, "nelegata", "plata veche nu se rejudeca");
    assert.equal(proaspata(veche).motiv, "veste_tarzie", "motivul de la aprobare ramane scris");
    assert.deepEqual(titluri(), ["Confirmare LibraPay întârziată pentru comanda #0123", "Comanda #0123 a fost plătită de două ori prin LibraPay"]);
    const spus = String(notificari()[1].message);
    assert.ok(spus.includes(`plătită acum prin altă plată LibraPay (ORDER ${noua.ordin})`), spus);
    assert.match(spus, new RegExp(`ORDER ${veche.ordin}, RRN 111111111111`));
    assert.match(spus, /anulează plata în plus în Internet Banking, la LibraPay, apoi apasă „Am anulat plata la LibraPay”/);
    /* (Limita „o data pe plata ramasa” e a limitatorului durabil, care in probe raspunde „permis”: vezi capul fisierului.) */
  });

  test("...dar o plata nelegata cu banii INTORSI toti (ori declarata anulata) nu mai e in plus: a doua plata plateste comanda in liniste", async () => {
    seminte({ total: 30 });
    /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
    const veche = await plataPornita({ formular_la: acumMinus(1000) });
    const noua = await plataPornita();
    await primeste(mesaj(veche), "notificare");
    assert.equal(proaspata(veche).motiv, "total_schimbat");
    assert.equal((await declaraPlataAnulataLibrapay(baza as never, veche.id, MAGAZIN)).ok, true);
    baza.schimba("orders", () => true, { total: 24.13 });
    const inainte = titluri();
    await primeste(mesaj(noua, { RRN: "222222222222" }), "intoarcere");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), inainte);
  });

  test("⚠⚠ PLATA DUBLA, in doua file: a doua aprobare nu atinge comanda si se spune comerciantului", async () => {
    seminte();
    /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
    const prima = await plataPornita({ created_at: acumMinus(300_000), formular_la: acumMinus(290_000) });
    const aDoua = await plataPornita();
    await primeste(mesaj(prima), "intoarcere");
    const r = await primeste(mesaj(aDoua, { RRN: "224941080999" }), "intoarcere");
    assert.deepEqual(r, { fel: "aplicat", mesaj: "aprobare", catre: CONFIRMARE });
    assert.equal(comanda().librapay_order, prima.ordin);
    assert.equal(proaspata(prima).hotarare, "marcata");
    assert.equal(proaspata(aDoua).hotarare, "nelegata");
    assert.equal(proaspata(aDoua).motiv, "plata_in_plus");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin LibraPay"]);
    assert.match(String(notificari()[0].message), new RegExp(`ORDER ${aDoua.ordin}, RRN 224941080999`));
  });

  test("⚠⚠ PLATA DUBLA, cele doua aprobari DEODATA: una marcheaza, cealalta e „in plus”; niciodata amandoua, niciodata niciuna", async () => {
    for (let runda = 0; runda < 20; runda++) {
      baza = bazaNoua();
      seminte();
      /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
      const [a, b] = [await plataPornita({ formular_la: acumMinus(1000) }), await plataPornita()];
      await Promise.all([primeste(mesaj(a), "intoarcere"), primeste(mesaj(b), "notificare")]);
      assert.equal(comanda().payment_status, "paid");
      const hotarari = [proaspata(a), proaspata(b)].map((x) => `${x.hotarare}:${x.motiv ?? ""}`).sort();
      assert.deepEqual(hotarari, ["marcata:", "nelegata:plata_in_plus"]);
      const castigatoare = [a, b].find((x) => proaspata(x).hotarare === "marcata")!;
      assert.equal(comanda().librapay_order, castigatoare.ordin);
      assert.equal(notificari().length, 1);
    }
  });

  test("comanda platita intre timp prin altceva (marcata de mana): plata LibraPay e in plus", async () => {
    seminte({ payment_status: "paid", status: "confirmed" });
    const p = await plataPornita();
    await primeste(mesaj(p));
    assert.equal(proaspata(p).motiv, "plata_in_plus");
    assert.equal(comanda().librapay_order, null);
  });

  test("aprobare dupa un refuz pe acelasi ORDER (clientul a incercat alt card): se marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p, REFUZ), "intoarcere");
    assert.equal(proaspata(p).stare, "respinsa");
    await primeste(mesaj(p), "intoarcere");
    assert.equal(proaspata(p).stare, "autorizata");
    assert.equal(proaspata(p).rc, "00");
    assert.equal(comanda().payment_status, "paid");
  });

  test("aprobare pentru o plata trecuta „expirata” (timp expirat, apoi aprobata): proaspata se marcheaza, tarzie nu", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p, TIMP_EXPIRAT));
    assert.equal(proaspata(p).stare, "expirata");
    await primeste(mesaj(p));
    assert.equal(comanda().payment_status, "paid");

    baza = bazaNoua();
    seminte();
    const veche = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000) });
    assert.deepEqual(await expiraPlatileLibrapay(baza as never), { ok: true, expirate: 1 });
    await primeste(mesaj(veche));
    assert.equal(proaspata(veche).stare, "autorizata");
    assert.equal(proaspata(veche).motiv, "veste_tarzie");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ o a doua aprobare cu ALT RRN pe aceeasi plata: posibila blocare dubla, se spune o data", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    const altul = mesaj(p, { RRN: "999999999999" });
    await primeste(altul, "notificare");
    await primeste(altul, "notificare");
    assert.deepEqual(titluri(), ["LibraPay a aprobat de două ori plata comenzii #0123"]);
    assert.equal(proaspata(p).rrn, "124941080275", "referinta primei aprobari s-a pierdut");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═════════════════════════════════════════════════════════════════════

describe("⚠⚠ o plata nelegata nu se mai judeca niciodata singura (LibraPay nu are un API de intrebat)", () => {
  test("anulata -> platita -> reactivata: aceeasi aprobare, repetata pe orice drum, NU marcheaza comanda", async () => {
    /* Comerciantul a anulat comanda cat clientul era pe pagina LibraPay; clientul a platit. */
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    const m = mesaj(p);
    const r = await primeste(m, "intoarcere");
    assert.deepEqual(r, { fel: "aplicat", mesaj: "aprobare", catre: CONFIRMARE });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).motiv, "comanda_anulata");
    assert.deepEqual(titluri(), ["Plată LibraPay primită pentru o comandă anulată (#0123)"]);

    /* Comerciantul anuleaza plata in Internet Banking (noi NU aflam), apoi reactiveaza comanda. */
    baza.schimba("orders", () => true, { status: "pending" });

    /* Inca in fereastra de prospetime, cu comanda din nou „buna”: regula pura, singura, ar marca. Serverul nu o mai cheama. */
    await primeste(m, "notificare");
    await primeste(m, "intoarcere");
    await primeste(mesaj(p), "notificare");
    await primeste(mesaj(p), "intoarcere");
    assert.deepEqual(await cron(), { ok: true, reluate: 0, nereusite: 0, sarite: 0 });
    assert.equal(comanda().payment_status, "unpaid", "o plata nelegata a marcat comanda la a doua judecata");
    assert.equal(comanda().librapay_order, null);
    assert.equal(proaspata(p).hotarare, "nelegata");
    assert.equal(notificari().length, 1, "alarma s-a repetat");
  });

  test("...iar clientul nu poate plati din nou pana comerciantul nu declara plata anulata; dupa, plata noua marcheaza comanda", async () => {
    seminte({ status: "cancelled" });
    const veche = await plataPornita();
    await primeste(mesaj(veche), "intoarcere");
    baza.schimba("orders", () => true, { status: "pending" });

    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(plati().length, 1);

    const d = await declaraPlataAnulataLibrapay(baza as never, veche.id, MAGAZIN);
    assert.equal(d.ok, true);
    assert.equal(proaspata(veche).intors_bani, 2413);
    assert.ok(proaspata(veche).declarata_anulata_la && proaspata(veche).intors_la);
    assert.equal(proaspata(veche).hotarare, "nelegata");
    assert.equal(comanda().payment_status, "unpaid", "declaratia nu atinge comanda");

    const r = await porneste();
    assert.equal(r.ok && r.adresa.startsWith("/api/librapay/formular/"), true);
    const noua = plati().find((x) => x.id !== veche.id)!;
    await primeste(mesaj(noua, { RRN: "324941080111" }), "intoarcere");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().librapay_order, noua.ordin);
    /* Plata veche, declarata anulata, nu mai poate marca nimic nici acum. */
    await primeste(mesaj(veche), "notificare");
    assert.equal(comanda().librapay_order, noua.ordin);
  });

  test("⚠ mesajul declaratiei spune ce urmeaza cu adevarat: nimic (comanda platita ori anulata), o alta plata care inca tine comanda, ori „clientul poate plati din nou”", async () => {
    const SCURT = "Am notat că plata a fost anulată la LibraPay.";
    /* Plata in plus pe o comanda platita: n-are cine sa mai plateasca. */
    seminte({ payment_status: "paid", status: "confirmed" });
    const inPlus = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "plata_in_plus", aprobat_bani: 2413 });
    assert.deepEqual(await declaraPlataAnulataLibrapay(baza as never, inPlus.id, MAGAZIN), { ok: true, mesaj: SCURT, schimbat: true });

    /* Comanda anulata: la fel. */
    baza = bazaNoua();
    seminte({ status: "cancelled" });
    const peAnulata = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "comanda_anulata", aprobat_bani: 2413 });
    assert.deepEqual(await declaraPlataAnulataLibrapay(baza as never, peAnulata.id, MAGAZIN), { ok: true, mesaj: SCURT, schimbat: true });

    /* Comanda neplatita, cu DOUA plati aprobate si nelegate: dupa prima declaratie, a doua inca tine comanda. */
    baza = bazaNoua();
    seminte();
    const a = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "veste_tarzie", aprobat_bani: 2413 });
    const b = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "total_schimbat", aprobat_bani: 2413 });
    const r1 = await declaraPlataAnulataLibrapay(baza as never, a.id, MAGAZIN);
    assert.equal(r1.ok && r1.mesaj, `${SCURT} Comanda mai are o plată LibraPay aprobată și neanulată: până o lămurești și pe aceea, clientul nu poate porni altă plată.`);
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE }, "a doua plata aprobata inca opreste pornirea");
    const r2 = await declaraPlataAnulataLibrapay(baza as never, b.id, MAGAZIN);
    assert.equal(r2.ok && r2.mesaj, `${SCURT} Clientul poate plăti din nou comanda.`);
    const r = await porneste();
    assert.equal(r.ok && r.adresa.startsWith("/api/librapay/formular/"), true, "dupa a doua declaratie plata chiar porneste");
  });

  test("declaratia: numai pentru o plata aprobata si nelegata, numai a magazinului ei", async () => {
    seminte();
    const creata = await plataPornita();
    const marcata = await plataPornita({ stare: "autorizata", hotarare: "marcata" });
    const inLucru = await plataPornita({ stare: "autorizata", hotarare: "in_lucru", hotarare_la: new Date().toISOString() });
    const nelegata = await plataPornita({ stare: "autorizata", hotarare: "nelegata", motiv: "plata_in_plus" });
    for (const p of [creata, marcata, inLucru]) {
      const r = await declaraPlataAnulataLibrapay(baza as never, p.id, MAGAZIN);
      assert.equal(r.ok, false, p.hotarare ?? p.stare);
      assert.equal(proaspata(p).intors_bani, 0);
      assert.equal(proaspata(p).declarata_anulata_la, null);
    }
    assert.deepEqual(await declaraPlataAnulataLibrapay(baza as never, nelegata.id, ALT_MAGAZIN), { ok: false, mesaj: "Plata nu a fost găsită." });
    assert.equal(proaspata(nelegata).intors_bani, 0);
    const prima = await declaraPlataAnulataLibrapay(baza as never, nelegata.id, MAGAZIN);
    assert.equal(prima.ok && prima.schimbat, true, "prima apasare chiar scrie declaratia");
    assert.equal(proaspata(nelegata).intors_bani, 2413);
    /* A doua apasare: nimic nou, si o spune (`schimbat: false`), ca urma din jurnal sa nu se scrie de doua ori. */
    const clipa = proaspata(nelegata).declarata_anulata_la;
    const aDoua = await declaraPlataAnulataLibrapay(baza as never, nelegata.id, MAGAZIN);
    assert.deepEqual(aDoua, { ok: true, mesaj: "Plata era deja trecută ca anulată.", schimbat: false });
    assert.equal(proaspata(nelegata).declarata_anulata_la, clipa);
    assert.equal(felurile(nelegata).filter((f) => f === "declarata_anulata").length, 1);
  });

  test("⚠⚠ ANULAREA ANUNTATA INAINTEA APROBARII opreste marcarea (mesaje sosite pe dos)", async () => {
    /* Anulare totala: plata nu mai are ce cere, deci nici alarma. */
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p, { TRTYPE: "24" }));
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(proaspata(p).intors_bani, 2413);
    await primeste(mesaj(p));
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).motiv, "bani_intorsi");
    assert.equal(notificari().length, 0);

    /* Anulare partiala: suma nestiuta (NULL). Nu marcheaza, dar se spune: o parte din bani a ramas. */
    baza = bazaNoua();
    seminte();
    const q = await plataPornita();
    await primeste(mesaj(q, { TRTYPE: "25", AMOUNT: "10.00" }));
    assert.equal(proaspata(q).intors_bani, null);
    await primeste(mesaj(q));
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(q).motiv, "bani_intorsi");
    assert.ok(titluri().includes("Plata LibraPay a comenzii #0123 are și o anulare"));
  });
});

// ═════════════════════════════════════════════════════════════════════

describe("marcarea picata tehnic se reia, dar tot numai cat vestea e proaspata", () => {
  test("⚠⚠ baza cade la marcarea comenzii: plata ramane „de_marcat”, mesajul cere reluare; reluarea marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    /* Doua caderi la rand: prima livrare si prima repetare dau de baza cazuta. */
    baza.cade("orders", "update", "baza a cazut", 2);
    const m = mesaj(p);
    const r = await primeste(m, "notificare");
    assert.equal(r.fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "autorizata");
    assert.equal(proaspata(p).hotarare, "de_marcat");
    /* LibraPay repeta notificarea (n-a primit „1”); baza e tot cazuta: tot „de_marcat”, tot reluare ceruta. */
    assert.equal((await primeste(m, "notificare")).fel, "reincearca");
    assert.equal(proaspata(p).hotarare, "de_marcat");
    assert.equal(comanda().payment_status, "unpaid");
    /* A treia oara baza raspunde. */
    const r2 = await primeste(m, "notificare");
    assert.deepEqual(r2, { fel: "aplicat", mesaj: "aprobare", catre: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(notificari().length, 0);
  });

  test("...si o reia si cronul, fara niciun mesaj nou", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("orders", "update", "baza a cazut", 2);
    const r = await primeste(mesaj(p), "intoarcere");
    /* Clientul intors din plata nu vede „platita”: comanda inca nu e. Ajunge la pagina comenzii, care citeste starea din baza. */
    assert.equal(r.fel, "reincearca");
    assert.equal(r.catre, CONFIRMARE);
    assert.equal(proaspata(p).hotarare, "de_marcat");
    /* Prima rulare a cronului da tot de baza cazuta: o numara ca nereusita si o lasa de reluat. */
    assert.deepEqual(await cron(), { ok: true, reluate: 0, nereusite: 1, sarite: 0 });
    assert.equal(proaspata(p).hotarare, "de_marcat");
    assert.deepEqual(await cron(), { ok: true, reluate: 1, nereusite: 0, sarite: 0 });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).hotarare, "marcata");
  });

  test("baza cade la CITIREA comenzii: la fel, „de_marcat”, apoi reluata", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("orders", "select", "baza a cazut", 1);
    const r = await primeste(mesaj(p));
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).hotarare, "de_marcat");
    await cron();
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ „de_marcat” ramas dincolo de fereastra: NU se mai marcheaza singur; comerciantul afla si marcheaza de mana", async () => {
    seminte();
    const p = await plataPornita({
      created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 600_000), stare: "autorizata", hotarare: "de_marcat",
      hotarare_la: acumMinus(600_000), aprobat_bani: 2413, autorizata_la: acumMinus(FEREASTRA_PROASPETIMII_MS),
    });
    assert.deepEqual(await cron(), { ok: true, reluate: 1, nereusite: 0, sarite: 0 });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).hotarare, "nelegata");
    assert.equal(proaspata(p).motiv, "veste_tarzie");
    assert.deepEqual(titluri(), ["Confirmare LibraPay întârziată pentru comanda #0123"]);
    /* Si ramane asa. */
    assert.deepEqual(await cron(), { ok: true, reluate: 0, nereusite: 0, sarite: 0 });
    assert.equal(notificari().length, 1);
  });

  test("⚠ hotarare „in_lucru” INTEPENITA (proces mort): cronul o preia; una proaspata nu se atinge", async () => {
    seminte();
    const proaspataInLucru = await plataPornita({ stare: "autorizata", hotarare: "in_lucru", hotarare_la: new Date().toISOString(), aprobat_bani: 2413 });
    assert.deepEqual(await cron(), { ok: true, reluate: 0, nereusite: 0, sarite: 0 });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(proaspataInLucru).hotarare, "in_lucru");

    baza = bazaNoua();
    seminte();
    const moarta = await plataPornita({ stare: "autorizata", hotarare: "in_lucru", hotarare_la: acumMinus(HOTARARE_INTEPENITA_MS + 5_000), aprobat_bani: 2413 });
    assert.deepEqual(await cron(), { ok: true, reluate: 1, nereusite: 0, sarite: 0 });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().librapay_order, moarta.ordin);
    assert.equal(proaspata(moarta).hotarare, "marcata");
  });

  test("procesul a murit DUPA ce a marcat comanda, inainte sa scrie hotararea: reluarea vede „platita prin plata asta”, fara alarma", async () => {
    seminte({ payment_status: "paid", status: "confirmed" });
    const p = await plataPornita({ stare: "autorizata", hotarare: "in_lucru", hotarare_la: acumMinus(HOTARARE_INTEPENITA_MS + 5_000), aprobat_bani: 2413 });
    baza.schimba("orders", () => true, { librapay_order: p.ordin });
    const scrieri = () => baza.jurnal.filter((j) => j.tabel === "orders" && j.operatie === "update").length;
    const inainte = scrieri();
    await cron();
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(scrieri(), inainte, "comanda a fost scrisa din nou");
    assert.equal(notificari().length, 0);
  });

  test("⚠ un proces ramas in urma nu scrie peste hotararea celui care l-a preluat", async () => {
    /* Hotararea „in_lucru” a fost preluata (alt `hotarare_la`) chiar cand primul proces isi incheia treaba: incheierea lui nu gaseste randul. */
    seminte();
    const p = await plataPornita();
    const m = mesaj(p);
    const original = baza.from.bind(baza);
    let furat = false;
    baza.from = ((t: string) => {
      /* Dupa citirea comenzii (inaintea marcarii), altcineva „preia” hotararea si o incheie ca nelegata. */
      if (t === "orders" && !furat && plati().some((x) => x.hotarare === "in_lucru")) {
        furat = true;
        baza.schimba("librapay_plati", (x) => x.id === p.id, { hotarare: "nelegata", motiv: "veste_tarzie", hotarare_la: acumMinus(1) });
      }
      return original(t);
    }) as typeof baza.from;
    await primeste(m);
    assert.equal(proaspata(p).hotarare, "nelegata", "procesul ramas in urma a scris peste hotararea celuilalt");
    assert.equal(proaspata(p).motiv, "veste_tarzie");
  });

  test("⚠ ...nici cand celalalt e inca „in_lucru”: scrierea de incheiere cere revendicarea PROPRIE, nu doar starea", async () => {
    seminte();
    const p = await plataPornita();
    const original = baza.from.bind(baza);
    const revendicareaCeluilalt = acumMinus(-5_000);
    let preluat = false;
    baza.from = ((t: string) => {
      /* Inaintea citirii comenzii, altcineva preia hotararea (acelasi „in_lucru”, alta clipa de revendicare) si inca lucreaza. */
      if (t === "orders" && !preluat && plati().some((x) => x.hotarare === "in_lucru")) {
        preluat = true;
        baza.schimba("librapay_plati", (x) => x.id === p.id, { hotarare_la: revendicareaCeluilalt });
      }
      return original(t);
    }) as typeof baza.from;
    await primeste(mesaj(p));
    /* Comanda e platita (marcarea e idempotenta), dar randul platii a ramas al celui care l-a preluat: el il incheie. */
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).hotarare, "in_lucru", "procesul ramas in urma a incheiat hotararea altuia");
    assert.equal(proaspata(p).hotarare_la, revendicareaCeluilalt);
    /* Cel care a preluat-o (aici: cronul, dupa ce revendicarea se invecheste) o incheie fara sa mai atinga comanda. */
    baza.from = original as typeof baza.from;
    baza.schimba("librapay_plati", (x) => x.id === p.id, { hotarare_la: acumMinus(HOTARARE_INTEPENITA_MS + 5_000) });
    assert.deepEqual(await cron(), { ok: true, reluate: 1, nereusite: 0, sarite: 0 });
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(notificari().length, 0);
  });

  test("⚠ o anulare sosita CHIAR IN TIMPUL marcarii (plata nu era inca „marcata”, deci n-a avut cui spune): se spune la incheiere", async () => {
    seminte();
    const p = await plataPornita();
    const original = baza.from.bind(baza);
    let sosita = false;
    baza.from = ((t: string) => {
      /* Dupa revendicare, inaintea citirii comenzii: mesajul de anulare isi scrie suma intoarsa pe rand. */
      if (t === "orders" && !sosita && plati().some((x) => x.hotarare === "in_lucru")) {
        sosita = true;
        baza.schimba("librapay_plati", (x) => x.id === p.id, { intors_bani: 2413, intors_la: new Date().toISOString() });
      }
      return original(t);
    }) as typeof baza.from;
    await primeste(mesaj(p));
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Plata LibraPay a comenzii #0123 a fost anulată"]);
  });

  test("cronul se opreste la termen si spune cate au ramas", async () => {
    seminte();
    await plataPornita({ stare: "autorizata", hotarare: "de_marcat", hotarare_la: acumMinus(1000), aprobat_bani: 2413 });
    const r = await reiaHotararileLibrapay(baza as never, { limita: 50, termen: Date.now() - 1 });
    assert.deepEqual(r, { ok: true, reluate: 0, nereusite: 0, sarite: 1 });
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("o plasa de siguranta nu tace: citirea cazuta se intoarce ca eroare, nu ca „nimic de facut”", async () => {
    seminte();
    baza.cade("librapay_plati", "select", "baza a cazut");
    assert.deepEqual(await cron(), { ok: false, mesaj: "baza a cazut" });
    baza.cade("librapay_plati", "update", "baza a cazut");
    assert.deepEqual(await expiraPlatileLibrapay(baza as never), { ok: false, mesaj: "baza a cazut" });
  });
});

// ═════════════════════════════════════════════════════════════════════

describe("celelalte mesaje nu marcheaza si nu schimba nicio comanda", () => {
  test("✅ REFUZ (fonduri insuficiente): plata „respinsa”, comanda NEATINSA (nu se anuleaza), clientul poate reincerca", async () => {
    seminte();
    const p = await plataPornita();
    const r = await primeste(mesaj(p, REFUZ), "intoarcere");
    assert.equal(r.fel === "aplicat" && r.mesaj, "refuz");
    const catre = new URL(String(r.catre));
    assert.equal(catre.searchParams.get("status"), "esuat");
    assert.equal(catre.searchParams.get("orderId"), COMANDA);
    assert.match(String(catre.searchParams.get("motiv")), /fonduri insuficiente/);
    assert.ok(!/[ăâîșț]/i.test(String(catre.searchParams.get("motiv"))));
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(proaspata(p).hotarare, null);
    assert.equal(proaspata(p).rc, "51");
    assert.equal(proaspata(p).mesaj, "Insufficient funds");
    assert.equal(comanda().status, "pending");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 0);
    /* Reincercarea porneste o plata NOUA (alt ORDER). */
    await porneste();
    assert.equal(plati().length, 2);
  });

  test("notificarea de „timp expirat” (campuri goale, suma 0.00): plata „expirata”, mesaj potrivit pentru client", async () => {
    seminte();
    const p = await plataPornita();
    const r = await primeste(mesaj(p, TIMP_EXPIRAT), "intoarcere");
    assert.equal(r.fel === "aplicat" && r.mesaj, "refuz");
    assert.match(decodeURIComponent(String(r.catre)), /Timpul pentru plata a expirat/);
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).rc, "990");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ un refuz sosit DUPA aprobare nu da plata inapoi si nu atinge comanda", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    const r = await primeste(mesaj(p, REFUZ), "intoarcere");
    assert.deepEqual(r, { fel: "aplicat", mesaj: "refuz", catre: CONFIRMARE });
    assert.equal(proaspata(p).stare, "autorizata");
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(proaspata(p).rc, "00");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ RASPUNS CONTRADICTORIU (ACTION 0 cu RC 51, ori ACTION 2 cu RC 00): nu marcheaza, nu respinge, se spune", async () => {
    for (const peste of [{ ACTION: "0", RC: "51" }, { ACTION: "2", RC: "00" }, { ACTION: "3", RC: "00" }, { TRTYPE: "", ACTION: "0", RC: "00" }] as Campuri[]) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const r = await primeste(mesaj(p, peste), "intoarcere");
      assert.deepEqual(r, { fel: "aplicat", mesaj: "contradictoriu", catre: FARA_COMANDA }, JSON.stringify(peste));
      assert.equal(proaspata(p).stare, "creata");
      assert.equal(comanda().payment_status, "unpaid");
      assert.deepEqual(titluri(), ["Răspuns LibraPay neclar pentru comanda #0123"]);
      assert.match(String(notificari()[0].message), /dacă a fost aprobată, încasează banii acolo și marchează comanda plătită de mână/);
    }
  });

  /* Gasit la proba cu simulatorul (06.12.2026): pe o plata deja aprobata, semnalarea trimitea omul sa marcheze de mana o comanda platita. */
  test("un raspuns contradictoriu pe o plata DEJA APROBATA: comanda ramane platita, iar semnalarea nu cere marcarea de mana", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    const r = await primeste(mesaj(p, { ACTION: "0", RC: "51" }), "notificare");
    assert.equal(r.fel === "aplicat" && r.mesaj, "contradictoriu");
    assert.equal(proaspata(p).stare, "autorizata");
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(proaspata(p).rc, "00");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Răspuns LibraPay neclar pentru comanda #0123"]);
    const text = String(notificari()[0].message);
    assert.match(text, /pe care o aprobase deja/);
    assert.match(text, /că plata este în continuare aprobată/);
    assert.doesNotMatch(text, /marchează comanda/);
  });

  test("DUPLICAT (ACTION 1): nimic despre bani; pe o plata deja aprobata clientul vede confirmarea", async () => {
    seminte();
    const p = await plataPornita();
    const r = await primeste(mesaj(p, { ACTION: "1", RC: "00" }), "intoarcere");
    assert.equal(r.fel === "aplicat" && r.mesaj, "duplicat");
    assert.match(decodeURIComponent(String(r.catre)), /a mai fost trimisa o data/);
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(comanda().payment_status, "unpaid");
    await primeste(mesaj(p), "notificare");
    const r2 = await primeste(mesaj(p, { ACTION: "1", RC: "00" }), "intoarcere");
    assert.deepEqual(r2, { fel: "aplicat", mesaj: "duplicat", catre: CONFIRMARE });
    assert.equal(notificari().length, 0);
  });

  test("INCASAREA (TRTYPE 21): se tine minte pe plata aprobata; pe una neconfirmata se spune, comanda nu se marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    await primeste(mesaj(p, { TRTYPE: "21" }));
    assert.ok(proaspata(p).incasata_la);
    assert.equal(proaspata(p).incasat_bani, 2413);
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(notificari().length, 0);

    baza = bazaNoua();
    seminte();
    const q = await plataPornita();
    const m = mesaj(q, { TRTYPE: "21" });
    await primeste(m);
    await primeste(m);
    assert.equal(proaspata(q).stare, "creata", "o incasare a facut plata „aprobata”");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["LibraPay anunță încasarea unei plăți neconfirmate (#0123)"]);
  });

  test("⚠⚠ ANULAREA TOTALA (TRTYPE 24) a platii care a platit comanda: se spune o data, comanda NU se atinge", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    const m = mesaj(p, { TRTYPE: "24" });
    await primeste(m, "notificare");
    await primeste(m, "notificare");
    await primeste(m, "intoarcere");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.ok(proaspata(p).intors_la);
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(comanda().payment_status, "paid", "o anulare anuntata a schimbat singura comanda");
    assert.equal(comanda().status, "confirmed");
    assert.deepEqual(titluri(), ["Plata LibraPay a comenzii #0123 a fost anulată"]);
  });

  test("ANULAREA PARTIALA (TRTYPE 25): suma devine „nestiuta” (NULL), nu suma din mesaj; se spune", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    await primeste(mesaj(p, { TRTYPE: "25", AMOUNT: "10.00" }));
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Din plata LibraPay a comenzii #0123 s-a întors o parte"]);
    /* O anulare totala de dupa o lamureste. */
    await primeste(mesaj(p, { TRTYPE: "24" }));
    assert.equal(proaspata(p).intors_bani, 2413);
  });

  test("anularea totala a unei plati NELEGATE: vestea buna se spune, iar clientul poate plati din nou", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    assert.equal(proaspata(p).motiv, "total_schimbat");
    baza.schimba("orders", () => true, { total: 24.13 });
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    await primeste(mesaj(p, { TRTYPE: "24" }));
    assert.deepEqual(titluri(), ["Suma plătită prin LibraPay diferă de comanda #0123", "Plata LibraPay nelegată de comanda #0123 a fost anulată"]);
    const r = await porneste();
    assert.equal(r.ok && r.adresa.startsWith("/api/librapay/formular/"), true);
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ o A DOUA veste de anulare (mesaj NOU, cu alta semnatura) pe o plata deja intoarsa toata: doar in istoric, nu se mai spune", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    /* Trei mesaje diferite (alt TIMESTAMP si alt NONCE la fiecare): „o data pe mesaj” nu le-ar opri. */
    await primeste(mesaj(p, { TRTYPE: "24" }));
    await primeste(mesaj(p, { TRTYPE: "24" }));
    await primeste(mesaj(p, { TRTYPE: "25", AMOUNT: "5.00" }), "intoarcere");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.deepEqual(felurile(p).slice(-3), ["anulare_totala", "anulare_totala", "anulare_partiala"]);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Plata LibraPay a comenzii #0123 a fost anulată"]);
  });

  test("o plata nelegata DECLARATA anulata de comerciant, apoi anularea vine si de la LibraPay: nu se mai spune nimic", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    assert.equal(proaspata(p).motiv, "total_schimbat");
    const inainte = titluri();
    assert.equal((await declaraPlataAnulataLibrapay(baza as never, p.id, MAGAZIN)).ok, true);
    await primeste(mesaj(p, { TRTYPE: "24" }));
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(felurile(p).at(-1), "anulare_totala");
    assert.deepEqual(titluri(), inainte);
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("operatie ESUATA (TRTYPE 24 cu RC 96) si TRTYPE necunoscut: doar in istoric", async () => {
    seminte();
    const p = await plataPornita();
    await primeste(mesaj(p), "intoarcere");
    await primeste(mesaj(p, { TRTYPE: "24", ACTION: "3", RC: "96" }));
    await primeste(mesaj(p, { TRTYPE: "34" }));
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(proaspata(p).hotarare, "marcata");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(felurile(p), ["aprobare", "operatie_esuata", "necunoscut"]);
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ ACELASI MESAJ PE AMBELE CANALE, DEODATA: se tine minte de doua ori (un rand pe canal), se spune O DATA", async () => {
    for (let runda = 0; runda < 15; runda++) {
      /* Un raspuns contradictoriu, pe o plata inca deschisa. */
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const m = mesaj(p, { ACTION: "0", RC: "51" });
      await Promise.all([primeste(m, "intoarcere"), primeste(m, "notificare")]);
      assert.deepEqual(felurile(p), ["contradictoriu", "contradictoriu"], "o scriere a sters-o pe cealalta");
      assert.ok(proaspata(p).intoarcere_la && proaspata(p).ultima_notificare_la);
      assert.equal(notificari().length, 1, "acelasi mesaj a strigat de doua ori");

      /* O anulare totala, pe plata care a platit comanda. */
      baza = bazaNoua();
      seminte();
      const q = await plataPornita();
      await primeste(mesaj(q), "intoarcere");
      const anulare = mesaj(q, { TRTYPE: "24" });
      await Promise.all([primeste(anulare, "notificare"), primeste(anulare, "intoarcere"), primeste(anulare, "notificare")]);
      assert.deepEqual(titluri(), ["Plata LibraPay a comenzii #0123 a fost anulată"]);
      assert.equal(proaspata(q).intors_bani, 2413);
      assert.equal(comanda().payment_status, "paid");
    }
  });

  test("⚠ refuzul si aprobarea aceleiasi plati, DEODATA (doua incercari de card): aprobarea castiga in orice ordine", async () => {
    for (let runda = 0; runda < 15; runda++) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const perechi = [primeste(mesaj(p, REFUZ), "notificare"), primeste(mesaj(p), "intoarcere")];
      await Promise.all(runda % 2 ? perechi : perechi.reverse());
      assert.equal(proaspata(p).stare, "autorizata");
      assert.equal(proaspata(p).hotarare, "marcata");
      assert.equal(proaspata(p).rc, "00", "refuzul a scris peste aprobare");
      assert.equal(comanda().payment_status, "paid");
      assert.equal(felurile(p).length, 2, "un mesaj s-a pierdut din istoric");
    }
  });

  test("istoricul nu poarta date personale si nu creste la nesfarsit", async () => {
    seminte();
    const p = await plataPornita();
    for (let i = 0; i < 80; i++) await primeste(mesaj(p, { ...REFUZ, RC: String(50 + (i % 9)) }), "intoarcere");
    const istoric = proaspata(p).istoric as Record<string, unknown>[];
    assert.equal(istoric.length, 60);
    const text = JSON.stringify(istoric);
    for (const interzis of ["Ana", "ana@example.com", "0722123456", "Memorandumului", CHEIE]) assert.ok(!text.includes(interzis), interzis);
  });

  test("baza cade la scrierea unui mesaj: se cere reluare, nimic pe jumatate", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("librapay_plati", "update", "baza a cazut");
    const r = await primeste(mesaj(p, REFUZ), "notificare");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "creata");
    baza.cade("librapay_plati", "select", "baza a cazut");
    assert.equal((await primeste(mesaj(p, REFUZ), "notificare")).fel, "reincearca");
    baza.cade("store_settings", "select", "baza a cazut");
    assert.equal((await primeste(mesaj(p), "notificare")).fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
    /* Baza cazuta chiar la revendicarea aprobarii: nimic aprobat pe jumatate. */
    baza.cade("librapay_plati", "update", "baza a cazut");
    assert.equal((await primeste(mesaj(p), "notificare")).fel, "reincearca");
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(proaspata(p).hotarare, null);
  });
});

// ═════════════════════════════════════════════════════════════════════

describe("cronul: platile uitate si notificarile care nu vin", () => {
  test("platile „creata” mai vechi decat fereastra devin „expirata”; restul raman", async () => {
    seminte();
    /* Formularul primei a fost dat browserului: doua plati nedeschise nu pot sta pe aceeasi comanda (indexul unic). */
    const veche = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000), formular_la: acumMinus(FEREASTRA_PROASPETIMII_MS) });
    const noua = await plataPornita();
    const respinsa = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000), stare: "respinsa" });
    const aprobata = await plataPornita({ created_at: acumMinus(FEREASTRA_PROASPETIMII_MS + 60_000), stare: "autorizata", hotarare: "marcata" });
    assert.deepEqual(await expiraPlatileLibrapay(baza as never), { ok: true, expirate: 1 });
    assert.equal(proaspata(veche).stare, "expirata");
    assert.equal(proaspata(noua).stare, "creata");
    assert.equal(proaspata(respinsa).stare, "respinsa");
    assert.equal(proaspata(aprobata).stare, "autorizata");
  });

  test("⚠ plati confirmate numai la intoarcerea clientului, fara notificare dupa doua ore: comerciantul afla adresa de pus", async () => {
    seminte();
    await plataPornita({ stare: "autorizata", hotarare: "marcata", autorizata_la: acumMinus(3 * 3600_000), intoarcere_la: acumMinus(3 * 3600_000) });
    assert.deepEqual(await semnaleazaNotificariLipsaLibrapay(baza as never), { ok: true, semnalate: 1 });
    assert.deepEqual(titluri(), ["Notificările LibraPay nu ajung la Edinio"]);
    assert.ok(String(notificari()[0].message).includes(adresaNotificariiLibrapay()));
    assert.equal(adresaNotificariiLibrapay(), "https://www.edinio.com/api/librapay/notificare");
  });

  test("...dar nu cand plata e prea noua, cand a venit notificarea, ori cand magazinul a primit notificari saptamana asta", async () => {
    seminte();
    await plataPornita({ stare: "autorizata", hotarare: "marcata", autorizata_la: acumMinus(30 * 60_000), intoarcere_la: acumMinus(30 * 60_000) });
    await plataPornita({ stare: "autorizata", hotarare: "marcata", autorizata_la: acumMinus(3 * 3600_000), intoarcere_la: acumMinus(3 * 3600_000), ultima_notificare_la: acumMinus(2.5 * 3600_000) });
    await plataPornita({ stare: "autorizata", hotarare: "marcata", autorizata_la: acumMinus(3 * 3600_000), ultima_notificare_la: acumMinus(3 * 3600_000) });
    assert.deepEqual(await semnaleazaNotificariLipsaLibrapay(baza as never), { ok: true, semnalate: 0 });

    /* O plata fara notificare, dar alta a aceluiasi magazin a primit una ieri: adresa e pusa. */
    await plataPornita({ stare: "autorizata", hotarare: "marcata", autorizata_la: acumMinus(5 * 3600_000), intoarcere_la: acumMinus(5 * 3600_000) });
    assert.deepEqual(await semnaleazaNotificariLipsaLibrapay(baza as never), { ok: true, semnalate: 0 });
    assert.equal(notificari().length, 0);
  });
});
