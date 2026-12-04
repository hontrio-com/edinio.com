import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { cheieOperatie, cuRegistru } from "@/lib/operatii/registru";
import { eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { creeazaAwbOkazii } from "./client";
import { numarLor } from "./comenzi";
import type { ContextOkazii } from "./sync";

/**
 * AWB-ul facut PRIN Okazii, cu contractul lor de curierat (livrarea prin Okazii, `gdlOption: enabled`).
 *
 * ⚠ TRECE PRIN `cuRegistru`: un AWB cerut de doua ori inseamna doua colete platite. Registrul tine cheia
 * `awb:okazii:<comanda>` si raspunde `deja` la a doua apasare, oricat de repede ar veni.
 *
 * ⚠ CE NU STIM DIN DOCUMENTATIA LOR, si cum ne aparam:
 *   - `commercialDiscount` e obligatoriu, fara descriere. Trimitem reducerea comerciala a comenzii (de obicei 0).
 *   - raspunsul are `code` si `shipment.awbCode`; daca lipseste numarul, AWB-ul se socoteste NEFACUT si NU se scrie
 *     nimic pe comanda (registrul il lasa `necunoscut`, ca un om sa se uite in contul Okazii inainte de a reincerca).
 */

type Db = SupabaseClient<Database>;

export interface ColetOkazii {
  greutateKg: number;
  latimeCm: number;
  lungimeCm: number;
  inaltimeCm: number;
}

export function coletValid(c: ColetOkazii): string | null {
  const g = Number(c.greutateKg);
  if (!Number.isFinite(g) || g <= 0 || g > 1000) return "Greutatea trebuie să fie între 0,01 și 1000 kg.";
  for (const [nume, v] of [["lățimea", c.latimeCm], ["lungimea", c.lungimeCm], ["înălțimea", c.inaltimeCm]] as const) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1 || n > 500) return `Dimensiunea (${nume}) trebuie să fie între 1 și 500 cm.`;
  }
  return null;
}

export type RezultatGdl =
  | { fel: "facut"; awb: string; cod: string }
  | { fel: "deja"; awb: string | null }
  | { fel: "esec"; mesaj: string };

export async function ceriAwbPrinOkazii(admin: Db, ctx: ContextOkazii, orderId: string, colet: ColetOkazii): Promise<RezultatGdl> {
  const gresit = coletValid(colet);
  if (gresit) return { fel: "esec", mesaj: gresit };

  const { data: rand, error } = await admin.from("okazii_comenzi")
    .select("id, okazii_order_id, gdl, gdl_awb, gdl_cod, rezumat")
    .eq("business_id", ctx.businessId).eq("order_id", orderId).maybeSingle();
  if (error) return { fel: "esec", mesaj: "Nu s-a putut citi comanda. Încearcă din nou." };
  const r = rand as { id: string; okazii_order_id: number; gdl: boolean; gdl_awb: string | null; gdl_cod: string | null; rezumat: unknown } | null;
  if (!r) return { fel: "esec", mesaj: "Comanda nu vine de la Okazii." };
  if (!r.gdl) return { fel: "esec", mesaj: "Comanda nu are livrarea prin Okazii; emite AWB-ul cu curierul tău." };
  if (r.gdl_awb) return { fel: "deja", awb: r.gdl_awb };

  const reducere = Math.abs(numarLor((r.rezumat as { commercialDiscount?: { amount?: unknown } } | null)?.commercialDiscount?.amount) ?? 0);
  const linii = ((r.rezumat as { linii?: { bidId?: number | null; stare?: string }[] } | null)?.linii ?? [])
    .filter((l) => l.stare !== "canceled" && l.stare !== "cancelled" && Number.isSafeInteger(Number(l.bidId)))
    .map((l) => Number(l.bidId));

  const rez = await cuRegistru(
    admin,
    { businessId: ctx.businessId, orderId, fel: "awb", furnizor: "okazii", cheie: cheieOperatie("awb", "okazii", orderId) },
    async () => {
      const rasp = await creeazaAwbOkazii(ctx.cheie, {
        orderid: r.okazii_order_id,
        weight: Math.round(colet.greutateKg * 100) / 100,
        width: Math.round(colet.latimeCm),
        length: Math.round(colet.lungimeCm),
        height: Math.round(colet.inaltimeCm),
        commercialDiscount: reducere,
        bids: linii.length ? linii : null,
      });
      if (!rasp.ok) {
        /* ⚠ Numai refuzul LIMPEDE (4xx de validare) se socoteste „nimic facut”; o pana poate sa fi creat AWB-ul. */
        if (rasp.verdict === "refuz" || rasp.verdict === "chei") throw eroareRefuz(rasp.mesaj);
        throw new Error(rasp.mesaj);
      }
      const cod = String(rasp.data?.code ?? "").trim();
      const awb = String(rasp.data?.shipment?.awbCode ?? "").trim();
      if (!cod || !awb) throw new Error("Okazii a confirmat cererea, dar fără număr de AWB. Verifică în contul Okazii înainte de a reîncerca.");
      return { referinta: awb, detalii: { cod, curier: rasp.data?.shipment?.courier ?? null }, valoare: { awb, cod } };
    },
    (e) => (verdictFurnizor(e) === "esuat" ? "esuat" : "necunoscut"),
  );

  if (rez.fel === "deja") return { fel: "deja", awb: rez.referinta ?? null };
  if (rez.fel !== "facut") return { fel: "esec", mesaj: rez.mesaj };

  const acum = new Date().toISOString();
  const { error: eScris } = await admin.from("okazii_comenzi").update({
    gdl_awb: rez.valoare.awb, gdl_cod: rez.valoare.cod, gdl_creat_la: acum, actualizat_la: acum,
  }).eq("id", r.id);
  if (eScris) {
    await logError({ action: "okazii/gdl", message: `AWB-ul Okazii s-a facut, dar nu s-a putut scrie: ${eScris.message}`, details: { orderId, awb: rez.valoare.awb }, businessId: ctx.businessId, severity: "critical" });
  }
  /* Numarul pe comanda, ca sa-l vada si restul aplicatiei (lista, notificarea), si comanda trece pe „expediata”. */
  await tranzitieComandaMarketplace(admin, {
    orderId, businessId: ctx.businessId, status: "shipped", sursa: "okazii",
    campuriSuplimentare: { tracking_number: rez.valoare.awb },
  });
  return { fel: "facut", awb: rez.valoare.awb, cod: rez.valoare.cod };
}
