import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  COMANDA, MAGAZIN, MERCHANT, MIN, STRAINA,
  cfgInBaza, cfgProaspat, comanda, eroareInternaLaGpe, eroareLaGpe, inchideLumea, istoric, lume, lumeNoua, neasteptat, peste,
  plataTrimisa, proaspata, schimbaCfg, schimbaPlata, seminte, stareLaGpe, taceGpe, titluri, urme,
  type ApelGp,
} from "./lumea-de-proba";
import type { GpwebpayConfig } from "./config";
import { RAMBURSARI_MAXIME_GP, messageIdRambursariiGp } from "./client";
import {
  cheieRambursariiGp, intreabaSiAplicaGp, numarulRambursariiGp, rambursariNeincheiateGp, ramburseazaPlataGp, type RandPlata,
} from "./server";

/*
 * ═══ RAMBURSAREA PORNITA DIN PANOU LA BCR GP WEBPAY, CAP-COADA ═══
 *
 * `ramburseazaPlataGp` cea ADEVARATA, sub registrul adevarat (`cuRegistru`), pe baza de proba si cu un GPE de proba
 * care TINE MINTE: o rambursare executata schimba starea aratata la intrebarea urmatoare, iar un `messageId` primit o
 * data e refuzat a doua oara cu PRCODE 80, ca la GPE (WS API, `processRefund`). Se masoara cererile plecate (cate, pe
 * ce suma, sub ce `messageId`), randul din registru, urma din istoricul platii, comanda si vestile catre comerciant.
 *
 * ⚠ Raspunsurile au forma din WS API v1.19; nimic de aici nu a fost masurat pe un cont GP webpay.
 */

type Gpe = {
  state: string;
  status: string;
  subStatus: string | undefined;
  /** `messageId`-urile primite la `processRefund` (executate ori refuzate): a doua oara, PRCODE 80. */
  primite: string[];
  /** Sumele intoarse cu adevarat, in bani. */
  intoarse: number[];
  /** Ce face GPE la o cerere de rambursare; implicit o executa pe loc. */
  laRambursare: (a: ApelGp, g: Gpe) => Response | Promise<Response>;
  /** Ce raspunde la intrebare; implicit starea lui de acum. */
  laIntrebare: ((a: ApelGp, g: Gpe) => Response | Promise<Response>) | null;
};

const stareaLui = (g: Gpe) => stareLaGpe(g.state, g.status, g.subStatus);

/** GPE executa rambursarea pe loc (toata suma): plata apare `REFUNDED`. Acelasi `messageId` a doua oara: PRCODE 80. */
function executa(a: ApelGp, g: Gpe): Response | Promise<Response> {
  if (g.primite.includes(a.messageId)) return eroareLaGpe(80, 0, "Duplicate MessageId")(a);
  g.primite.push(a.messageId);
  g.intoarse.push(Number(a.suma));
  Object.assign(g, { state: "11", status: "REFUNDED", subStatus: "PENDING_REFUND_SETTLEMENT" });
  return stareaLui(g)(a);
}
/** GPE primeste cererea si o refuza, semnat: nimic intors, dar `messageId`-ul e folosit. */
const refuza = (prcode: number, srcode = 0) => (a: ApelGp, g: Gpe): Response | Promise<Response> => {
  g.primite.push(a.messageId);
  return eroareLaGpe(prcode, srcode)(a);
};

/** Un GPE care tine minte plata `p`; raspunde numai despre ea. */
function gpePlatii(p: Pick<RandPlata, "numar">, x: Partial<Gpe> = {}): Gpe {
  const g: Gpe = {
    state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT", primite: [], intoarse: [], laRambursare: executa, laIntrebare: null,
    ...x,
  };
  lume.peGpe = (a) => {
    if (a.numar !== String(p.numar)) return neasteptat(a);
    if (a.operatie === "getPaymentStatus") return g.laIntrebare ? g.laIntrebare(a, g) : stareaLui(g)(a);
    if (a.operatie === "processRefund") return g.laRambursare(a, g);
    return neasteptat(a);
  };
  return g;
}

let CFG: GpwebpayConfig;
const ramburseaza = (p: RandPlata, aComenzii = true, cfg: GpwebpayConfig = CFG) => ramburseazaPlataGp(lume.baza as never, cfg, p, aComenzii);
const intreaba = (p: RandPlata, sursa: "cron" | "panou" = "cron") => intreabaSiAplicaGp(lume.baza as never, CFG, p, sursa);
const cereri = () => lume.apeluri.filter((a) => a.operatie === "processRefund");
const registru = () => lume.baza.randuri("operatii_externe");
const urmaRambursarii = (p: Pick<RandPlata, "id">) =>
  istoric(p).filter((i) => String(i.fel).startsWith("rambursare")).map((i) => [i.fel, i.id, i.cod ?? null]);
const idul = (p: Pick<RandPlata, "id">, n = 1) => messageIdRambursariiGp(p.id, n)!;
const referinta = (p: Pick<RandPlata, "numar">) => `în portalul GP webpay o găsești după numărul comenzii (Order number) ${p.numar}`;
const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const NESTIUTA = (p: Pick<RandPlata, "numar">) =>
  `GP webpay nu a răspuns la timp. Nu știm dacă rambursarea a ajuns la bancă. Verifică plata înainte să încerci din nou: ${referinta(p)}.`;
const BLOCATA_NESTIUTA = "Rambursarea a fost trimisa catre BCR GP webpay, dar raspunsul nu a ajuns, deci nu stim daca s-a facut. "
  + "Verifica in contul BCR GP webpay inainte de a incerca din nou: daca exista deja, o a doua incercare ar produce un duplicat. "
  + "Daca nu exista, deblocheaza operatia din pagina comenzii.";
const BLOCATA_IN_LUCRU = "Rambursarea pentru aceasta comanda este deja in lucru la BCR GP webpay. Nu trimitem a doua oara ca sa nu se creeze un duplicat. "
  + "Daca a ramas asa, verifica in contul BCR GP webpay si deblocheaza operatia din pagina comenzii.";
const CHEI_REFUZATE = "GP webpay a respins cheile salvate. Scrie-le din nou în Integrări > BCR GP webpay, apoi încearcă iar. Rambursarea nu a plecat.";
const TITLU_OPRITE = "BCR GP webpay: plățile sunt oprite până scrii din nou cheile";
const TITLU_RAMBURSATA = "Comanda #0123 a fost rambursata";

const html = (corp: string, status = 503) => new Response(corp, { status, headers: { "Content-Type": "text/html" } });

/** Baza lumii, cu `inainte(argumente)` rulat chiar inaintea fiecarei chemari a functiei `nume`. */
function inainteaFunctiei(nume: string, inainte: (a: Rand) => void): typeof lume.baza {
  return new Proxy(lume.baza, {
    get(tinta, cheie) {
      if (cheie === "rpc") return (n: string, a: Rand = {}) => { if (n === nume) inainte(a); return tinta.rpc(n, a); };
      const v: unknown = Reflect.get(tinta, cheie, tinta);
      return typeof v === "function" ? v.bind(tinta) : v;
    },
  });
}

/** Baza lumii, cu `inainte()` rulat chiar inaintea celei de-a `aCata` interogari pe plati de DUPA cererea de rambursare. */
function dupaCerere(aCata: number, inainte: () => void): typeof lume.baza {
  let vazute = 0;
  return new Proxy(lume.baza, {
    get(tinta, cheie) {
      if (cheie === "from") {
        return (t: string) => {
          if (t === "gpwebpay_plati" && cereri().length > 0 && ++vazute === aCata) inainte();
          return tinta.from(t);
        };
      }
      const v: unknown = Reflect.get(tinta, cheie, tinta);
      return typeof v === "function" ? v.bind(tinta) : v;
    },
  });
}

/** O plata facuta si legata de comanda: comanda e platita prin ea. */
async function plataIncasata(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const p = await plataTrimisa(extra);
  lume.peGpe = stareLaGpe("8", "CAPTURED");
  const r = await intreaba(p);
  assert.equal(r.fel, "aplicata");
  assert.equal(comanda().payment_status, "paid");
  lume.apeluri = [];
  return proaspata(p);
}

beforeEach(() => {
  lumeNoua();
  seminte();
  CFG = cfgProaspat();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarea din panou: calea buna", () => {
  test("✅ toti banii: intreaba GPE, trimite `processRefund` pe suma intreaga sub `ednR1x…`, intreaba din nou, iar comanda devine rambursata", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p);
    const r = await ramburseaza(p);
    assert.deepEqual(r, { ok: true, sumaBani: 2413, deja: false, mesaj: "Am întors 24,13 lei prin BCR GP webpay. Comanda se marchează rambursată." });
    assert.deepEqual(lume.apeluri.map((a) => a.operatie), ["getPaymentStatus", "processRefund", "getPaymentStatus"]);
    const [c] = cereri();
    assert.equal(c.messageId, idul(p));
    assert.equal(c.suma, "2413");
    assert.equal(c.numar, String(p.numar));
    assert.equal(c.merchantNumber, MERCHANT);
    assert.equal(c.adresa, "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService");
    assert.deepEqual(g.intoarse, [2413]);
    const reg = registru();
    assert.equal(reg.length, 1);
    assert.equal(reg[0].stare, "reusit");
    assert.equal(reg[0].fel, "rambursare");
    assert.equal(reg[0].furnizor, "gpwebpay");
    assert.equal(reg[0].referinta_externa, idul(p));
    assert.equal(reg[0].cheie, cheieRambursariiGp(p.id, idul(p)));
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare", idul(p), "REFUNDED"]]);
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).de_intrebat_la, null);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), [TITLU_RAMBURSATA]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
  });

  test("cererea se tine minte in istoric INAINTE sa plece la GPE", async () => {
    const p = await plataIncasata();
    gpePlatii(p, {
      laRambursare: (a, g) => {
        const ultima = istoric(p).at(-1)!;
        assert.equal(ultima.fel, "rambursare_ceruta");
        assert.equal(ultima.id, a.messageId);
        assert.equal(ultima.suma_bani, 2413);
        assert.equal(registru()[0].stare, "in_curs");
        return executa(a, g);
      },
    });
    assert.equal((await ramburseaza(p)).ok, true);
  });

  test("⚠ banii s-au intors deja toti (din portal): nicio cerere; comanda se marcheaza din raspunsul GPE", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { state: "11", status: "REFUNDED", subStatus: "SENT_TO_SETTLEMENT" });
    assert.deepEqual(await ramburseaza(p), { ok: true, sumaBani: 0, deja: true, mesaj: "Banii acestei plăți au fost deja întorși. Comanda se marchează rambursată." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), [TITLU_RAMBURSATA]);
  });

  test("⚠ plata anulata la GPE (REVERSED) peste una incasata: intoarsa toata, nicio cerere", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { state: "5", status: "REVERSED", subStatus: undefined });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.deja, true);
    assert.equal(cereri().length, 0);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ plata IN PLUS (comanda incasata prin alta plata): banii se intorc, starea comenzii nu se atinge, iar mesajul o spune", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", status: "confirmed", gpwebpay_order_id: ALTA_PLATA });
    const p = await plataTrimisa({ stare: "platita", status_banca: "CAPTURED" });
    const g = gpePlatii(p);
    const r = await ramburseaza(p, false);
    assert.deepEqual(r, {
      ok: true, sumaBani: 2413, deja: false, mesaj: "Am întors 24,13 lei prin BCR GP webpay. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.",
    });
    assert.deepEqual(g.intoarse, [2413]);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().gpwebpay_order_id, ALTA_PLATA);
    assert.equal(titluri().at(-1), "Plata în plus a comenzii #0123 a fost întoarsă");
  });

  test("GPE primeste rambursarea, dar intrebarea de dupa o arata inca incasata: omul afla ca s-a primit; plata e pusa la intrebat curand", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, {
      laRambursare: (a, x) => { x.primite.push(a.messageId); return stareLaGpe("8", "CAPTURED", "PENDING_REFUND_SETTLEMENT")(a); },
    });
    const r = await ramburseaza(p);
    assert.deepEqual(r, {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Banca a primit rambursarea de 24,13 lei. Comanda se marchează rambursată când GP webpay arată plata întoarsă (la următoarea verificare).",
    });
    assert.ok(proaspata(p).de_intrebat_la, "plata nu e pusa la intrebat curand");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(registru()[0].stare, "reusit");
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare", idul(p), "CAPTURED"]]);

    /* GPE o arata apoi intoarsa: cronul o aplica. */
    Object.assign(g, { state: "11", status: "REFUNDED" });
    await intreaba(proaspata(p));
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(proaspata(p).de_intrebat_la, null);
  });

  test("⚠ a doua apasare dupa o rambursare primita de GPE, dar inca nevazuta la intrebare: nimic trimis a doua oara", async () => {
    /* Gasita la proba mutatiilor (08.12.2026): calea „deja trimisa” a registrului nu era probata. */
    const p = await plataIncasata();
    gpePlatii(p, {
      laRambursare: (a, x) => { x.primite.push(a.messageId); return stareLaGpe("8", "CAPTURED", "PENDING_REFUND_SETTLEMENT")(a); },
    });
    assert.equal((await ramburseaza(p)).ok, true);
    assert.deepEqual(await ramburseaza(proaspata(p)), {
      ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la bancă pentru această plată.",
    });
    assert.equal(cereri().length, 1, "a doua cerere de rambursare a plecat la GPE");
    assert.deepEqual(registru().map((x) => x.stare), ["reusit"]);
    assert.deepEqual(urmaRambursarii(p).slice(2), [["rambursare_ceruta", idul(p), null], ["rambursare_oprita", idul(p), "deja_trimisa"]]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.equal(comanda().payment_status, "paid");
  });

  test("GPE primeste rambursarea, dar intrebarea de dupa nu raspunde: omul afla ca s-a primit; plata e pusa la intrebat curand", async () => {
    const p = await plataIncasata();
    let intrebari = 0;
    gpePlatii(p, { laIntrebare: (a, g) => (++intrebari === 1 ? stareaLui(g)(a) : taceGpe()(a)) });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.mesaj, "Banca a primit rambursarea de 24,13 lei. Comanda se marchează rambursată când GP webpay arată plata întoarsă (la următoarea verificare).");
    assert.ok(proaspata(p).de_intrebat_la);
    assert.equal(comanda().payment_status, "paid");
  });

  test("plata in plus, rambursare inca nevazuta la intrebare: mesajul spune ca starea comenzii nu se schimba", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", status: "confirmed", gpwebpay_order_id: ALTA_PLATA });
    const p = await plataTrimisa({ stare: "platita", status_banca: "CAPTURED" });
    gpePlatii(p, { laRambursare: (a, x) => { x.primite.push(a.messageId); return stareaLui(x)(a); } });
    const r = await ramburseaza(p, false);
    assert.equal(r.ok && r.mesaj, "Banca a primit rambursarea de 24,13 lei. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarea din panou: ce o opreste inainte de orice cerere", () => {
  test("plata fara comanda, nepornita la GPE, pre-autorizata ori neincasata: nicio cerere, cu motivul pe intelesul omului", async () => {
    const cazuri: [Partial<RandPlata>, string][] = [
      [{ order_id: null, stare: "platita" }, "Plata nu e legată de o comandă din Edinio, deci rambursarea se face din portalul GP webpay."],
      [{ stare: "creata", trimisa_la: null }, "Clientul nu a primit pagina de plată, deci nu s-au luat bani pentru plata aceasta."],
      [{ stare: "preautorizata" }, "Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează din portalul GP webpay (anularea autorizării)."],
      [{ stare: "trimisa" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
      [{ stare: "expirata" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
    ];
    for (const [extra, mesaj] of cazuri) {
      const p = await plataTrimisa(extra);
      assert.deepEqual(await ramburseaza(p), { ok: false, mesaj }, JSON.stringify(extra));
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ numarul platii contestat la pornire (PRCODE 14): nicio rambursare peste banii aratati pentru el", async () => {
    const p = await plataTrimisa({ stare: "platita", numar_contestat: true });
    assert.deepEqual(await ramburseaza(p), {
      ok: false,
      mesaj: "La pornire, GP webpay a spus că numărul acestei plăți fusese deja folosit, deci banii arătați pentru el pot fi ai altei plăți. "
        + `Verifică plata și, dacă e a acestei comenzi, rambursează-o din portal: ${referinta(p)}.`,
    });
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ magazin deconectat, alt numar de comerciant ori mediu, chei refuzate, fara serviciu web, cheie necitita: nicio cerere", async () => {
    const p = await plataIncasata();
    const cazuri: [GpwebpayConfig, string][] = [
      [cfgProaspat({ merchant_number: "" }), "BCR GP webpay nu mai e conectat la acest magazin. Rambursează plata din portalul GP webpay."],
      [cfgProaspat({ merchant_number: "1111111111" }), "Plata a fost făcută cu alt număr de comerciant ori în alt mediu decât cele configurate acum. Rambursează-o din portalul GP webpay."],
      [cfgProaspat({ sandbox: false }), "Plata a fost făcută cu alt număr de comerciant ori în alt mediu decât cele configurate acum. Rambursează-o din portalul GP webpay."],
      [cfgProaspat({ chei_refuzate_la: peste(-MIN) }), "GP webpay a respins cheile salvate. Scrie-le din nou în Integrări > BCR GP webpay, apoi încearcă iar."],
      [cfgProaspat({ serviciu_web: "nu" }), "Serviciul web GP webpay nu e pornit pentru contul tău, deci rambursarea nu poate pleca din Edinio. Rambursează plata din portalul GP webpay."],
      [cfgProaspat({ cheie_privata: "enc.v1.AAAA" }), "Cheia privată salvată nu se poate citi. Scrie-o din nou în Integrări > BCR GP webpay, apoi încearcă iar."],
    ];
    for (const [cfg, mesaj] of cazuri) assert.deepEqual(await ramburseaza(p, true, cfg), { ok: false, mesaj });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), []);
  });

  test("cheia care nu se deschide cu parola salvata: nicio cerere; comerciantul afla", async () => {
    const p = await plataIncasata();
    const r = await ramburseaza(p, true, cfgProaspat({ parola_cheii: "alta-parola-decat-a-cheii" }));
    assert.deepEqual(r, { ok: false, mesaj: "Cheia privată salvată nu se poate citi. Scrie-o din nou în Integrări > BCR GP webpay, apoi încearcă iar." });
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(titluri(), ["BCR GP webpay: cheile salvate nu se pot folosi"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarea din panou: intai se intreaba GPE, iar fara un raspuns limpede nu pleaca nimic", () => {
  test("⚠⚠ GPE respinge cheile (31) la intrebare: nicio rambursare, platile se opresc, comerciantul afla ca rambursarea NU a plecat", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { laIntrebare: (a) => eroareLaGpe(31)(a) });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: CHEI_REFUZATE });
    assert.equal(cereri().length, 0);
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(comanda().payment_status, "paid");
  });

  test("GPE spune ca serviciul web nu e pornit (25): nicio rambursare; se tine minte", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { laIntrebare: (a) => eroareLaGpe(25)(a) });
    assert.deepEqual(await ramburseaza(p), {
      ok: false, mesaj: "Serviciul web GP webpay nu e pornit pentru contul tău, deci rambursarea nu poate pleca din Edinio. Rambursează plata din portalul GP webpay.",
    });
    assert.equal(cereri().length, 0);
    assert.equal(cfgInBaza().serviciu_web, "nu");
  });

  test("⚠ GPE spune ca nu cunoaste o plata incasata (15): nimic trimis, urma critica", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { laIntrebare: (a) => eroareLaGpe(15)(a) });
    assert.deepEqual(await ramburseaza(p), {
      ok: false, mesaj: `GP webpay a răspuns că nu cunoaște plata aceasta, deși o arătase încasată. Nu am trimis nimic. Verifică plata: ${referinta(p)}.`,
    });
    assert.equal(cereri().length, 0);
    assert.equal(proaspata(p).stare, "platita");
    assert.ok(urme("critical").some((u) => u.message === "GP webpay nu mai cunoaste o plata incasata"));
  });

  test("⚠ GPE tace, da eroarea generala, o eroare tehnica ori un raspuns semnat de altcineva: nimic trimis", async () => {
    const cazuri: [(a: ApelGp) => Response | Promise<Response>, string][] = [
      [taceGpe(), "Nu am putut afla de la GP webpay starea plății (GP webpay nu a răspuns la timp). Nu am trimis nimic. Încearcă din nou peste câteva minute."],
      [eroareLaGpe(1000, 0, "Technical problem"), "Nu am putut afla de la GP webpay starea plății (PRCODE 1000). Nu am trimis nimic. Încearcă din nou peste câteva minute."],
      [eroareInternaLaGpe(), ""],
      [stareLaGpe("8", "CAPTURED", undefined, { gpe: STRAINA.privata }), ""],
    ];
    for (const [raspuns, mesaj] of cazuri) {
      lumeNoua();
      seminte();
      CFG = cfgProaspat();
      const p = await plataIncasata();
      gpePlatii(p, { laIntrebare: (a) => raspuns(a) });
      const r = await ramburseaza(p);
      assert.equal(r.ok, false);
      if (mesaj) assert.equal(r.mesaj, mesaj);
      else assert.match(r.mesaj, /^Nu am putut afla de la GP webpay starea plății \(.+\)\. Nu am trimis nimic\. Încearcă din nou peste câteva minute\.$/);
      assert.ok(!r.mesaj.includes(".)"), `punct inainte de paranteza: ${r.mesaj}`);
      assert.equal(cereri().length, 0);
      assert.equal(registru().length, 0);
      assert.deepEqual(urmaRambursarii(p), []);
    }
  });

  test("mesajul clientului GPE pus intre paranteze pierde punctele si spatiul de la capat", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). Textul paginii se taie la 300 de semne si poate ramane cu un spatiu la capat. */
    const lung = "A".repeat(299);
    const cazuri: [string, string][] = [
      ["<h1>Service temporarily unavailable...</h1>", "GP webpay a răspuns neașteptat: Service temporarily unavailable"],
      [`<p>${lung} B</p>`, `GP webpay a răspuns neașteptat: ${lung}`],
    ];
    for (const [corp, inParanteze] of cazuri) {
      lumeNoua();
      seminte();
      CFG = cfgProaspat();
      const p = await plataIncasata();
      gpePlatii(p, { laIntrebare: () => html(corp) });
      assert.deepEqual(await ramburseaza(p), {
        ok: false, mesaj: `Nu am putut afla de la GP webpay starea plății (${inParanteze}). Nu am trimis nimic. Încearcă din nou peste câteva minute.`,
      });
      assert.equal(cereri().length, 0);
    }
  });

  test("⚠ GPE arata plata incasata ori rambursata doar in parte (PARTIAL_PAYMENT): nimic trimis, omul e trimis in portal", async () => {
    const p = await plataIncasata();
    gpePlatii(p, { state: "11", status: "PARTIAL_PAYMENT", subStatus: "PENDING_REFUND_SETTLEMENT" });
    assert.deepEqual(await ramburseaza(p), {
      ok: false,
      mesaj: "GP webpay arată plata încasată ori rambursată doar în parte, fără să spună cât a rămas, deci nu trimitem o rambursare din Edinio. "
        + `Rambursează restul din portal: ${referinta(p)}.`,
    });
    assert.equal(cereri().length, 0);
    assert.equal(proaspata(p).intors_bani, null);
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 e încasată ori rambursată doar în parte"]);
  });

  test("o intrebare reusita la rambursare tine minte ca serviciul web merge, chiar daca rambursarea nu pleaca", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await plataIncasata();
    schimbaCfg({ serviciu_web: "", legatura_verificata: false });
    CFG = cfgInBaza();
    gpePlatii(p, { state: "11", status: "PARTIAL_PAYMENT", subStatus: "PENDING_REFUND_SETTLEMENT" });
    assert.equal((await ramburseaza(p)).ok, false);
    assert.equal(cereri().length, 0);
    assert.deepEqual([cfgInBaza().serviciu_web, cfgInBaza().legatura_verificata], ["da", true]);
  });

  test("⚠ o stare care nu se potriveste cu o plata incasata (blocata ori neplatita): nelamurita, nimic trimis", async () => {
    for (const [state, status] of [["4", "PENDING_CAPTURE"], ["20", "UNPAID"], ["1", "PENDING_AUTHORIZATION"]]) {
      lumeNoua();
      seminte();
      CFG = cfgProaspat();
      const p = await plataIncasata();
      gpePlatii(p, { state, status, subStatus: undefined });
      const r = await ramburseaza(p);
      assert.equal(r.ok, false);
      assert.match(r.mesaj, /^Răspunsul GP webpay despre plată nu se poate citi limpede \([^]+\), deci nu am trimis nicio rambursare\. Verifică plata: în portalul GP webpay/);
      assert.ok(!/\.\), deci/.test(r.mesaj), "punct dublu in mesaj");
      assert.equal(cereri().length, 0);
      assert.equal(proaspata(p).stare, "platita");
      assert.equal(comanda().payment_status, "paid");
    }
  });

  test("dupa „in parte”, GPE o arata iar intreaga (o rambursare anulata la GPE): pleaca toata suma", async () => {
    const p = await plataIncasata();
    await schimbaPlata(p, { intors_bani: null });
    const g = gpePlatii(p);
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.deepEqual(g.intoarse, [2413]);
  });

  test("⚠ plata se schimba intre citirea ei si tinerea de minte a cererii (cronul): nu pleaca nimic", async () => {
    const p = await plataIncasata();
    gpePlatii(p);
    const adevarata = lume.baza;
    /* Chiar inaintea scrierii care tine minte cererea, altcineva atinge randul. */
    const cuMiscare = new Proxy(adevarata, {
      get(tinta, cheie) {
        if (cheie === "from") {
          return (tabel: string) => {
            const q = tinta.from(tabel);
            if (tabel !== "gpwebpay_plati") return q;
            const scrie = q.update.bind(q);
            q.update = ((valori: Rand) => {
              const ist = Array.isArray(valori.istoric) ? (valori.istoric as Rand[]) : [];
              if (ist.at(-1)?.fel === "rambursare_ceruta") {
                tinta.executa(tinta.from("gpwebpay_plati").update({ de_intrebat_la: new Date().toISOString() }).eq("id", p.id));
              }
              return scrie(valori);
            }) as typeof q.update;
            return q;
          };
        }
        const v = Reflect.get(tinta, cheie, tinta) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(tinta) : v;
      },
    });
    const r = await ramburseazaPlataGp(cuMiscare as never, CFG, p, true);
    assert.deepEqual(r, { ok: false, mesaj: "Plata s-a schimbat chiar acum (o altă verificare ori o altă rambursare). Nu am trimis nimic. Încearcă din nou peste câteva secunde." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), []);
  });

  test("prea multe rambursari pornite din Edinio pe aceeasi plata: nu se mai face un `messageId`, omul e trimis in portal", async () => {
    const p = await plataIncasata();
    const multe = Array.from({ length: 99 }, (_, i) => [
      { la: peste(-MIN), fel: "rambursare_ceruta", id: idul(p, i + 1) },
      { la: peste(-MIN), fel: "rambursare_refuzata", id: idul(p, i + 1), cod: "GP_18_0" },
    ]).flat();
    await schimbaPlata(p, { istoric: [...(p.istoric as unknown[]), ...multe] as never });
    gpePlatii(p);
    assert.deepEqual(await ramburseaza(proaspata(p)), {
      ok: false, mesaj: "Plata are deja prea multe rambursări pornite din Edinio. Rambursează-o din portalul GP webpay.",
    });
    assert.equal(cereri().length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarea din panou: ce raspunde GPE la cerere", () => {
  test("⚠ GPE refuza rambursarea, semnat (18): banii n-au plecat, registrul nu blocheaza, urmatoarea incercare ia `messageId`-ul urmator", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: refuza(18) });
    assert.deepEqual(await ramburseaza(p), {
      ok: false,
      mesaj: "GP webpay a refuzat rambursarea: rambursările ar depăși suma încasată (PRCODE 18, SRCODE 0). Banii nu au plecat. Încearcă din nou ori rambursează din portalul GP webpay.",
    });
    assert.equal(registru()[0].stare, "esuat");
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare_refuzata", idul(p), "GP_18_0"]]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);
    assert.equal(cfgInBaza().chei_refuzate_la, "");

    g.laRambursare = executa;
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.messageId), [idul(p, 1), idul(p, 2)]);
    assert.deepEqual(registru().map((x) => x.stare), ["esuat", "reusit"]);
    assert.deepEqual(g.intoarse, [2413]);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠⚠ GPE respinge cheile la cerere (31): banii n-au plecat, registrul nu blocheaza, platile se opresc si comerciantul afla", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: refuza(31) });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: CHEI_REFUZATE });
    assert.equal(registru()[0].stare, "esuat");
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.deepEqual(g.intoarse, []);
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ GPE nu cunoaste numarul de comerciant la cerere (11): ca la cheile respinse, banii n-au plecat, platile se opresc si comerciantul afla", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: refuza(11) });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: CHEI_REFUZATE });
    assert.equal(registru()[0].stare, "esuat");
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.deepEqual(g.intoarse, []);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare_refuzata", idul(p), "GP_11_0"]]);
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ raspunsul la cerere NU AJUNGE: „nu stim”; a doua apasare e OPRITA de registru, fara a doua cerere", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: (a) => taceGpe()(a) });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: NESTIUTA(p) });
    assert.equal(cereri().length, 1);
    const reg = registru();
    assert.equal(reg.length, 1);
    assert.equal(reg[0].stare, "necunoscut");
    assert.equal(reg[0].referinta_externa, idul(p));
    assert.equal(reg[0].ultima_eroare, NESTIUTA(p));
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare_nesigura", idul(p), "RETEA"]]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)]);
    assert.ok(proaspata(p).de_intrebat_la, "plata nu e pusa la intrebat curand");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);

    /* A doua apasare: GPE nu arata nimic intors, deci `messageId`-ul e acelasi, iar registrul opreste. */
    g.laRambursare = executa;
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: BLOCATA_NESTIUTA });
    assert.equal(cereri().length, 1, "a doua cerere de rambursare a plecat la GPE");
    assert.deepEqual(g.intoarse, []);
    assert.equal(registru().length, 1);
    assert.deepEqual(urmaRambursarii(p).slice(2), [["rambursare_ceruta", idul(p), null], ["rambursare_oprita", idul(p), "registru_blocat"]]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)], "cererea oprita nu schimba soarta celei ramase fara raspuns");
  });

  test("la fel eroarea generala, un raspuns semnat de altcineva, o pagina HTML, 80, 26 ori 1000 la cerere: „nu stim”, registrul blocheaza", async () => {
    /*
     * ⚠ Textul intreg, de la cap la coada (07.12.2026). Mesajul clientului vine uneori FARA punct („GP webpay a răspuns
     * neașteptat: HTTP 502”), iar pe DEMO omul a citit „...: HTTP 503 Nu știm dacă...”, cu referinta in paranteze
     * in paranteze. Acum `propozitie` incheie mesajul, iar referinta sta la capat, dupa doua puncte.
     */
    const NU_STIM = String.raw`Nu știm dacă rambursarea a ajuns la bancă\. Verifică plata înainte să încerci din nou: `
      + String.raw`în portalul GP webpay o găsești după numărul comenzii \(Order number\) \d+\.$`;
    const S_A_FACUT = String.raw`Nu știm dacă rambursarea s-a făcut\. Verifică plata înainte să încerci din nou: `
      + String.raw`în portalul GP webpay o găsești după numărul comenzii \(Order number\) \d+\.$`;
    const html503 = () => new Response("<html><body><h1>Service Unavailable</h1></body></html>", { status: 503, headers: { "Content-Type": "text/html" } });
    const cazuri: [(a: ApelGp) => Response | Promise<Response>, RegExp][] = [
      [eroareInternaLaGpe(), new RegExp(String.raw`^GP webpay a răspuns cu o eroare generală[^]*\. ` + NU_STIM)],
      [stareLaGpe("11", "REFUNDED", undefined, { gpe: STRAINA.privata }), new RegExp(String.raw`^Semnătura răspunsului GP webpay nu se verifică[^]*\. ` + NU_STIM)],
      [html503, new RegExp(String.raw`^GP webpay a răspuns neașteptat: Service Unavailable\. ` + NU_STIM)],
      [() => new Response("", { status: 502 }), new RegExp(String.raw`^GP webpay a răspuns neașteptat: HTTP 502\. ` + NU_STIM)],
      [eroareLaGpe(80), new RegExp(String.raw`^GP webpay a răspuns: messageId deja folosit \(PRCODE 80, SRCODE 0\)\. ` + S_A_FACUT)],
      [eroareLaGpe(26), new RegExp(String.raw`^GP webpay a răspuns: problemă tehnică la centrul de autorizare \(PRCODE 26, SRCODE 0\)\. ` + S_A_FACUT)],
      [eroareLaGpe(1000), new RegExp(String.raw`^GP webpay a răspuns: problemă tehnică \(PRCODE 1000, SRCODE 0\)\. ` + S_A_FACUT)],
    ];
    for (const [raspuns, mesaj] of cazuri) {
      lumeNoua();
      seminte();
      CFG = cfgProaspat();
      const p = await plataIncasata();
      gpePlatii(p, { laRambursare: (a) => raspuns(a) });
      const r = await ramburseaza(p);
      assert.equal(r.ok, false);
      assert.match(r.mesaj, mesaj);
      assert.equal(registru()[0].stare, "necunoscut");
      assert.equal(urmaRambursarii(p)[1][0], "rambursare_nesigura");
      assert.ok(proaspata(p).de_intrebat_la);
      assert.equal(cfgInBaza().chei_refuzate_la, "");
    }
  });

  test("mesajul clientului GPE se incheie ca o propozitie: semnul de la capat ramane, iar spatiul ramas de la taiere nu lasa „ .”", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const lung = "A".repeat(299);
    const cazuri: [string, string][] = [
      ["<h1>Service Unavailable!</h1>", "GP webpay a răspuns neașteptat: Service Unavailable!"],
      ["<p>Is the service down?</p>", "GP webpay a răspuns neașteptat: Is the service down?"],
      [`<p>${lung} B</p>`, `GP webpay a răspuns neașteptat: ${lung}.`],
    ];
    for (const [corp, inceput] of cazuri) {
      lumeNoua();
      seminte();
      CFG = cfgProaspat();
      const p = await plataIncasata();
      gpePlatii(p, { laRambursare: () => html(corp) });
      assert.deepEqual(await ramburseaza(p), {
        ok: false, mesaj: `${inceput} Nu știm dacă rambursarea a ajuns la bancă. Verifică plata înainte să încerci din nou: ${referinta(p)}.`,
      });
    }
  });

  test("✅ raspunsul pierdut, dar rambursarea AJUNSESE: prima citire de dupa o gaseste, marcheaza comanda si inchide singura randul de registru", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: (a, x) => { executa(a, x); return taceGpe()(a); } });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: NESTIUTA(p) });
    assert.deepEqual(g.intoarse, [2413]);
    assert.equal(registru()[0].stare, "necunoscut");
    assert.equal(comanda().payment_status, "paid");

    /* Cronul intreaba plata la rularea urmatoare (semnul pus de rambursare). */
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.intors, "tot");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), [TITLU_RAMBURSATA]);
    const reg = registru()[0];
    assert.equal(reg.stare, "reusit");
    assert.equal(reg.referinta_externa, idul(p));
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", idul(p), null]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.equal(proaspata(p).de_intrebat_la, null);

    /* O noua apasare nu mai trimite nimic: banii sunt intorsi. */
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.deja, true);
    assert.equal(cereri().length, 1);
    /* Iar citirile urmatoare nu mai ating registrul si nu mai lungesc istoricul. */
    const lungime = istoric(p).length;
    await intreaba(proaspata(p));
    assert.equal(istoric(p).length, lungime);
  });

  test("⚠ raspunsul pierdut si rambursarea NU ajunsese: randul ramane blocat; dupa ce omul il deblocheaza, reluarea pleaca sub ACELASI `messageId`", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: (a) => taceGpe()(a) });
    assert.equal((await ramburseaza(p)).ok, false);
    /* Oricate citiri: GPE arata plata incasata intreaga, deci nu se trage nicio concluzie. */
    await intreaba(proaspata(p));
    await intreaba(proaspata(p));
    assert.equal(registru()[0].stare, "necunoscut");
    assert.deepEqual(titluri(), []);

    /* Comerciantul verifica in portal si deblocheaza operatia din pagina comenzii. */
    await lume.baza.rpc("incheie_operatie_externa", { p_id: registru()[0].id, p_business_id: MAGAZIN, p_stare: "esuat", p_eroare: "deblocat de comerciant: nu exista la banca" });
    g.laRambursare = executa;
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.messageId), [idul(p), idul(p)]);
    assert.deepEqual(g.intoarse, [2413]);
    assert.deepEqual(registru().map((x) => x.stare), ["esuat", "reusit"]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
  });

  test("⚠ CE NU STIM: GPE primise cererea pierduta, dar n-o executase; reluarea sub acelasi `messageId` primeste 80, deci banii nu pleaca de doua ori, iar omul e trimis in portal", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p, { laRambursare: (a, x) => { x.primite.push(a.messageId); return taceGpe()(a); } });
    assert.equal((await ramburseaza(p)).ok, false);
    await lume.baza.rpc("incheie_operatie_externa", { p_id: registru()[0].id, p_business_id: MAGAZIN, p_stare: "esuat", p_eroare: "deblocat de comerciant" });
    g.laRambursare = executa;
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok, false);
    assert.match(r.mesaj, /messageId deja folosit \(PRCODE 80, SRCODE 0\)\. Nu știm dacă rambursarea s-a făcut/);
    assert.deepEqual(g.intoarse, []);
    assert.deepEqual(registru().map((x) => x.stare), ["esuat", "necunoscut"]);
  });

  test("registrul nu raspunde la rezervare: cererea NU pleaca la GPE, iar urma ei se inchide", async () => {
    const p = await plataIncasata();
    gpePlatii(p);
    lume.baza.cadeFunctia("rezerva_operatie_externa");
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: "Nu am putut porni operatia in siguranta. Incearca din nou peste un minut." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare_oprita", idul(p), "registru_cazut"]]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.ok(lume.jurnal.some((j) => j.action === "cuRegistru.rezerva" && j.severity === "critical"));
    /* Reluarea merge. */
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.equal(cereri().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarea din panou: doua deodata", () => {
  test("⚠⚠ doua apasari sosite in aceeasi clipa: o singura rambursare pleaca la GPE", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p);
    const rezultate = await Promise.all([ramburseaza(p), ramburseaza(p)]);
    assert.equal(cereri().length, 1, "doua rambursari au plecat la GPE");
    assert.deepEqual(g.intoarse, [2413]);
    assert.equal(rezultate.filter((r) => r.ok && !r.deja).length, 1);
    assert.equal(registru().filter((x) => x.stare === "reusit").length, 1);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), [TITLU_RAMBURSATA]);
  });

  test("⚠⚠ cinci apasari deodata: tot una singura", async () => {
    const p = await plataIncasata();
    const g = gpePlatii(p);
    await Promise.all([ramburseaza(p), ramburseaza(p), ramburseaza(p), ramburseaza(p), ramburseaza(p)]);
    assert.equal(cereri().length, 1);
    assert.deepEqual(g.intoarse, [2413]);
  });

  test("⚠⚠ a doua apasare soseste CAT PRIMA ASTEAPTA GPE: trece de randul platii, dar o opreste registrul, fara a doua cerere", async () => {
    const p = await plataIncasata();
    let aDoua: Awaited<ReturnType<typeof ramburseaza>> | null = null;
    const g = gpePlatii(p, {
      laRambursare: async (a, x) => {
        /* GPE n-a executat inca nimic: a doua apasare vede aceeasi stare si alege acelasi `messageId`. */
        if (!aDoua) aDoua = await ramburseaza(proaspata(p));
        return executa(a, x);
      },
    });
    const prima = await ramburseaza(p);
    assert.deepEqual(aDoua, { ok: false, mesaj: BLOCATA_IN_LUCRU });
    assert.equal(prima.ok && prima.sumaBani, 2413);
    assert.equal(cereri().length, 1, "a doua rambursare a plecat la GPE");
    assert.deepEqual(g.intoarse, [2413]);
    assert.equal(registru().length, 1);
    assert.equal(registru()[0].stare, "reusit");
    /* Urma primei rambursari nu s-a pierdut, desi randul s-a miscat sub ea. */
    assert.deepEqual(urmaRambursarii(p), [
      ["rambursare_ceruta", idul(p), null],
      ["rambursare_ceruta", idul(p), null], ["rambursare_oprita", idul(p), "registru_blocat"],
      ["rambursare", idul(p), "REFUNDED"],
    ]);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ o citire a cronului sosita CAT cererea e in zbor nu atinge randul de registru al apelului: nicio alarma falsa", async () => {
    const p = await plataIncasata();
    gpePlatii(p, {
      laRambursare: async (a, x) => {
        const r = executa(a, x);
        /* GPE a executat deja; cronul intreaba inaintea raspunsului la cerere. */
        const citire = await intreaba(proaspata(p));
        assert.equal(citire.fel === "aplicata" && citire.intors, "tot");
        assert.equal(registru()[0].stare, "in_curs", "citirea a inchis randul de registru al unui apel inca in zbor");
        return r;
      },
    });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.equal(registru()[0].stare, "reusit");
    assert.ok(!lume.jurnal.some((j) => j.action.startsWith("cuRegistru")), "registrul a scris o alarma");
    assert.deepEqual(urme(), []);
    assert.deepEqual(titluri(), [TITLU_RAMBURSATA]);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", idul(p), null], ["rambursare", idul(p), "REFUNDED"]]);
  });

  test("o cerere de intrebare curand scrisa intre rambursare si intrebarea de dupa: intrebarea porneste de la randul recitit si o stinge", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await plataIncasata();
    gpePlatii(p);
    const baza = dupaCerere(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ de_intrebat_la: peste(-MIN) }).eq("id", p.id));
    });
    const r = await ramburseazaPlataGp(baza as never, CFG, p, true);
    assert.equal(r.ok && r.mesaj, "Am întors 24,13 lei prin BCR GP webpay. Comanda se marchează rambursată.");
    assert.equal(proaspata(p).de_intrebat_la, null);
    assert.equal(comanda().payment_status, "refunded");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("rambursarile ramase fara raspuns se lamuresc la o citire de mai tarziu", () => {
  /** O plata cu o rambursare ceruta din panou a carei soarta nu e scrisa nicaieri (apelul s-a intrerupt). */
  async function cuCerereIntrerupta(varstaRegistru: number): Promise<RandPlata> {
    const p = await plataIncasata();
    await schimbaPlata(p, { istoric: [...(p.istoric as unknown[]), { la: peste(-varstaRegistru), fel: "rambursare_ceruta", id: idul(p), suma_bani: 2413 }] as never });
    lume.baza.executa(lume.baza.from("operatii_externe").insert({
      business_id: MAGAZIN, order_id: COMANDA, fel: "rambursare", furnizor: "gpwebpay", cheie: cheieRambursariiGp(p.id, idul(p)),
      stare: "in_curs", creat_la: peste(-varstaRegistru),
    }));
    return proaspata(p);
  }
  const cuRambursareaExecutata = (p: RandPlata) => gpePlatii(p, { state: "11", status: "REFUNDED", subStatus: "SENT_TO_SETTLEMENT" });

  test("⚠ apelul s-a intrerupt dupa ce cererea a plecat (rand de registru ramas „in lucru” de zece minute): citirea il inchide dupa ce arata GPE", async () => {
    const p = await cuCerereIntrerupta(10 * MIN);
    cuRambursareaExecutata(p);
    await intreaba(p);
    assert.equal(registru()[0].stare, "reusit");
    assert.equal(registru()[0].referinta_externa, idul(p));
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", idul(p), null]);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ un rand de registru „in lucru” de mai putin de trei minute e al unui apel inca in zbor: nu se atinge, iar soarta ramane de aflat", async () => {
    const p = await cuCerereIntrerupta(1 * MIN);
    cuRambursareaExecutata(p);
    await intreaba(p);
    assert.equal(registru()[0].stare, "in_curs");
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)]);
    /* Banii intorsi se aplica oricum: regula despre bani nu atarna de registru. */
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ cat GPE arata plata incasata intreaga, nimic nu se inchide pe ghicite", async () => {
    const p = await cuCerereIntrerupta(10 * MIN);
    gpePlatii(p);
    await intreaba(p);
    assert.equal(registru()[0].stare, "in_curs");
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)]);
  });

  test("registrul nu raspunde la citire ori la incheiere: se scrie o urma si se reia la citirea urmatoare", async () => {
    const p = await cuCerereIntrerupta(10 * MIN);
    cuRambursareaExecutata(p);
    lume.baza.cade("operatii_externe", "select");
    await intreaba(p);
    assert.equal(registru()[0].stare, "in_curs");
    assert.equal(urme("error").length, 1);
    assert.match(urme("error")[0].message, /^registrul nu s-a putut citi pentru rambursarea ednR1x/);

    lume.baza.cadeFunctia("incheie_operatie_externa");
    await intreaba(proaspata(p));
    assert.equal(registru()[0].stare, "in_curs");
    assert.equal(urme("error").length, 2);
    assert.match(urme("error")[1].message, /randul ei de registru nu s-a putut incheia/);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)]);

    await intreaba(proaspata(p));
    assert.equal(registru()[0].stare, "reusit");
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
  });

  test("⚠ randul de registru negasit la incheiere (sters intre timp): soarta nu se scrie pe ghicite; se scrie la citirea urmatoare", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await cuCerereIntrerupta(10 * MIN);
    cuRambursareaExecutata(p);
    const baza = inainteaFunctiei("incheie_operatie_externa", (a) => lume.baza.sterge("operatii_externe", (r) => r.id === a.p_id));
    await intreabaSiAplicaGp(baza as never, CFG, p, "cron");
    assert.deepEqual(registru(), []);
    assert.equal(urme("error").length, 1);
    assert.match(urme("error")[0].message, /randul ei de registru nu s-a putut incheia/);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), [idul(p)]);
    assert.equal(comanda().payment_status, "refunded");

    await intreaba(proaspata(p));
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", idul(p), null]);
  });

  test("⚠ lamurirea atinge NUMAI randul de registru al rambursarii ei: alte operatii ramase fara raspuns raman cum erau", async () => {
    const p = await cuCerereIntrerupta(10 * MIN);
    const demult = peste(-10 * MIN);
    for (const rand of [
      { business_id: MAGAZIN, order_id: COMANDA, fel: "awb", furnizor: "sameday", cheie: "awb:sameday:altceva", stare: "necunoscut", creat_la: demult },
      { business_id: MAGAZIN, order_id: COMANDA, fel: "rambursare", furnizor: "gpwebpay", cheie: cheieRambursariiGp(p.id, idul(p, 2)), stare: "necunoscut", creat_la: demult },
      { business_id: "alt-magazin", order_id: null, fel: "rambursare", furnizor: "gpwebpay", cheie: cheieRambursariiGp(p.id, idul(p)), stare: "necunoscut", creat_la: demult },
    ]) lume.baza.executa(lume.baza.from("operatii_externe").insert(rand));
    cuRambursareaExecutata(p);
    await intreaba(p);
    assert.deepEqual(registru().map((x) => x.stare), ["reusit", "necunoscut", "necunoscut", "necunoscut"]);
    assert.deepEqual(urme(), []);
    assert.deepEqual(rambursariNeincheiateGp(proaspata(p).istoric), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("soarta fiecarei rambursari si numarul urmatoarei", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  const m = (n: number) => messageIdRambursariiGp(ID, n)!;
  const i = (fel: string, id: unknown = m(1)) => ({ la: "x", fel, id });

  test("`rambursariNeincheiateGp`: hotaraste ultima intrare a fiecarui id; o cerere oprita lasa soarta de dinainte", () => {
    assert.deepEqual(rambursariNeincheiateGp([]), []);
    assert.deepEqual(rambursariNeincheiateGp(null), []);
    assert.deepEqual(rambursariNeincheiateGp("text" as never), []);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta")] as never), [m(1)]);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare_nesigura")] as never), [m(1)]);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare")] as never), []);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare_refuzata")] as never), []);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare_nesigura"), i("rambursare_lamurita")] as never), []);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare"), i("rambursare_ceruta"), i("rambursare_oprita")] as never), []);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare_nesigura"), i("rambursare_ceruta"), i("rambursare_oprita")] as never), [m(1)]);
    assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta"), i("rambursare_oprita")] as never), []);
    /* Fiecare id cu soarta lui; numai id-urile puse de noi; alte feluri de intrari nu se socotesc. */
    assert.deepEqual(
      rambursariNeincheiateGp([
        i("rambursare_ceruta", m(1)), i("rambursare", m(1)), i("rambursare_ceruta", m(2)), i("rambursare_ceruta", "portal-1"),
        i("rambursare_ceruta", 7), i("cron", m(3)), null, "x", [1], { fel: "rambursare_ceruta" },
      ] as never),
      [m(2)],
    );
    /* Numai `ednR<1..99>x<32 de cifre hexa>`, intreg (gasite la proba mutatiilor, 08.12.2026). */
    for (const id of [
      m(1).replace("ednR1x", "ednR0x"), m(1).replace("ednR1x", "ednR01x"), m(1).replace("ednR1x", "ednR100x"), `${m(1)}0`, `${m(1)}-x`,
    ]) {
      assert.deepEqual(rambursariNeincheiateGp([i("rambursare_ceruta", id)] as never), [], id);
    }
  });

  test("`numarulRambursariiGp`: unul nou NUMAI dupa un refuz dovedit; o cerere fara soarta se reia sub acelasi numar", () => {
    assert.equal(numarulRambursariiGp([]), 1);
    assert.equal(numarulRambursariiGp(null), 1);
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta")] as never), 1);
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta"), i("rambursare_nesigura")] as never), 1);
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta"), i("rambursare")] as never), 1);
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta"), i("rambursare_refuzata")] as never), 2);
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta"), i("rambursare_refuzata"), i("rambursare_ceruta", m(2)), i("rambursare_nesigura", m(2))] as never), 2);
    /* O cerere OPRITA de registru dupa un refuz lasa soarta de dinainte: tot refuz, deci numarul urmator. */
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta"), i("rambursare_refuzata"), i("rambursare_ceruta", m(2)), i("rambursare_oprita", m(2))] as never), 2);
    /* Id-urile straine nu se numara. */
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta", "ednR7xnu-e-al-nostru"), i("rambursare_refuzata", "portal")] as never), 1);
    const toate = Array.from({ length: 99 }, (_, k) => [i("rambursare_ceruta", m(k + 1)), i("rambursare_refuzata", m(k + 1))]).flat();
    assert.equal(numarulRambursariiGp(toate as never), null);
    /* Pana la plafon inclusiv, un numar; un id strain cu numar mare nu urca numaratoarea (gasite la proba mutatiilor, 08.12.2026). */
    const panaLaUltima = toate.slice(0, 2 * (RAMBURSARI_MAXIME_GP - 1));
    assert.equal(numarulRambursariiGp(panaLaUltima as never), RAMBURSARI_MAXIME_GP);
    assert.equal(numarulRambursariiGp([...panaLaUltima, i("rambursare_ceruta", m(RAMBURSARI_MAXIME_GP))] as never), RAMBURSARI_MAXIME_GP);
    const mare = m(1).replace("ednR1x", "ednR100x");
    assert.equal(numarulRambursariiGp([i("rambursare_ceruta", mare), i("rambursare_refuzata", mare)] as never), 1);
  });
});
