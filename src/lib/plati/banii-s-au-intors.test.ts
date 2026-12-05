import { strict as assert } from "node:assert";
import { beforeEach, describe, test } from "node:test";
import { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import { baniiSAuIntors, type ComandaAtinsa } from "./banii-s-au-intors";

/*
 * ═══ ⚠⚠ O VESTE CARE NU SCRIE NIMIC PE COMANDA SE SPUNE O SINGURA DATA (05.12.2026) ═══
 *
 * Cronurile Klarna (la 5 minute), Revolut si iPay (la 15) cheama regula pe fiecare comanda platita, 120 de zile.
 * O rambursare partiala (si o contestatie) nu scrie nimic pe comanda, deci pana azi comerciantul o primea la FIECARE
 * rulare. Proba cheama regula ca un cron: de mai multe ori, cu aceleasi date.
 *
 * ⚠ Fara chei Supabase in mediu: `logError` isi face singur clientul si cade tacut (asa e scris).
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const COMANDA: ComandaAtinsa = {
  id: "00000000-0000-4000-8000-0000000000c1", business_id: "00000000-0000-4000-8000-0000000000b1",
  order_number: "#0042", status: "delivered", payment_status: "paid", total: 504.01,
};
const DE = { actiune: "klarna-reconcile", furnizor: "Klarna" };

let baza: BazaInMemorie;
/** Contorul durabil, ca functia din baza: o cheie, o fereastra, de cate ori. */
let contoare: Map<string, number>;

beforeEach(async () => {
  contoare = new Map();
  baza = new BazaInMemorie();
  baza.tabel("businesses")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .functie("consuma_limita", (a) => {
      const cheie = String(a.p_cheie);
      const n = (contoare.get(cheie) ?? 0) + 1;
      contoare.set(cheie, n);
      return [{ permis: n <= Number(a.p_limita), blocat_pana: null }];
    })
    .functie("aplica_tranzitia_comenzii", () => ({ gasit: true }));
  /* ⚠ Scrierea porneste abia la `await`: fara el, magazinul n-ar exista si regula n-ar avea cui sa scrie. */
  await baza.from("businesses").insert({ id: COMANDA.business_id, user_id: "00000000-0000-4000-8000-0000000000a1" });
});

const notificari = () => baza.randuri("notifications");
const cron = (ce: Parameters<typeof baniiSAuIntors>[2], comanda: ComandaAtinsa = COMANDA) =>
  baniiSAuIntors(baza as never, comanda, ce, DE);

describe("⚠⚠ rambursarea partiala si contestatia se spun O SINGURA DATA", () => {
  test("aceeasi rambursare partiala, recitita de cron de trei ori: un singur anunt (si comanda nu se atinge)", async () => {
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(await cron({ intors: 20000, incasat: 50401, moneda: "ron" }), { fel: "partial" });
    }
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /Rambursare partiala la comanda #0042/);
  });

  test("⚠ o suma NOUA (inca o rambursare partiala) e o veste noua: se spune", async () => {
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" });
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" });
    await cron({ intors: 30000, incasat: 50401, moneda: "ron" });
    await cron({ intors: 30000, incasat: 50401, moneda: "ron" });
    assert.equal(notificari().length, 2);
    assert.match(String(notificari()[1].message), /300\.00 RON din 504\.01 RON/);
  });

  test("memoria e pe comanda: aceeasi suma la ALTA comanda se spune", async () => {
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" });
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" }, { ...COMANDA, id: "00000000-0000-4000-8000-0000000000c2", order_number: "#0043" });
    assert.equal(notificari().length, 2);
  });

  test("contestatia recitita de cron: un singur anunt; alta contestatie (alta referinta) e alta veste", async () => {
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(await cron({ intors: 50401, incasat: 50401, moneda: "ron", contestatie: true, referinta: "dp_1" }), { fel: "contestata" });
    }
    assert.equal(notificari().length, 1);
    await cron({ intors: 50401, incasat: 50401, moneda: "ron", contestatie: true, referinta: "dp_2" });
    assert.equal(notificari().length, 2);
  });

  test("⚠ baza nu raspunde la memorie: vestea SE SPUNE (una in plus e mai buna decat una pierduta)", async () => {
    baza.cadeFunctia("consuma_limita", "baza a cazut", 5);
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" });
    await cron({ intors: 20000, incasat: 50401, moneda: "ron" });
    assert.equal(notificari().length, 2);
  });

  test("rambursarea INTEGRALA ramane cum era: se scrie pe comanda si se spune o data (garda ei e starea comenzii)", async () => {
    assert.deepEqual(await cron({ intors: 50401, incasat: 50401, moneda: "ron" }), { fel: "integral" });
    assert.equal(notificari().length, 1);
    /* Cronul de dupa citeste comanda deja `refunded`: nimic de spus. */
    assert.deepEqual(await cron({ intors: 50401, incasat: 50401, moneda: "ron" }, { ...COMANDA, payment_status: "refunded" }), { fel: "nimic" });
    assert.equal(notificari().length, 1);
  });
});
