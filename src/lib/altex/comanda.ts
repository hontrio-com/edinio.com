import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { cheieOperatie, cuRegistru } from "@/lib/operatii/registru";
import { eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { MOTIV_TRANSFER_ALTEX_NECONFIRMAT } from "@/lib/orders/awb-propriu";
import { uploadToR2 } from "@/lib/r2";
import { semnaturaCheii } from "@/lib/utils/cheie-neghicibila";
import { comandaAltex, genereazaAwbAltex, schimbaStareaComenzii } from "./client";
import { patchAltexConfig } from "./config";
import { ingereazaComandaAltex } from "./ingest";
import { cotaTva } from "@/lib/pepita/pret";
import type { ContextAltex } from "./oferte";
import type { ComandaAltex } from "./types";
import { MOTIVE_ANULARE, campuriAwb, cerereAwbGresita, type CerereAwbAltex } from "./awb-cerere";

export { MOTIVE_ANULARE, campuriAwb, cerereAwbGresita, type CerereAwbAltex };

/**
 * Ce face omul din panoul „Altex” al unei comenzi: acceptarea, „Gata de expediere”, anularea (cu motiv) si AWB-ul
 * generat PRIN Altex (curierii lor, `forGenerateAwb`).
 *
 * ⚠ SCHIMBARILE DE STARE PLEACA INTAI LA ALTEX, si numai dupa raspunsul lor se reciteste comanda (care aduce starea la
 * noi prin acelasi drum ca cronul). Scrisa intai la noi, o anulare refuzata de ei ar fi eliberat stocul unei comenzi
 * pe care Altex o asteapta livrata.
 */

type Db = SupabaseClient<Database>;

export type RezultatActiune = { ok: true; mesaj: string } | { ok: false; mesaj: string };

async function evidenta(admin: Db, businessId: string, orderId: string) {
  const { data, error } = await admin.from("altex_comenzi").select("id, altex_order_id, status_la_ei, mod_livrare, awb_numar, awb_generat_prin_altex")
    .eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) return { eroare: "Nu s-a putut citi comanda. Încearcă din nou." } as const;
  if (!data) return { eroare: "Comanda nu vine de la Altex." } as const;
  return { rand: data as { id: string; altex_order_id: number; status_la_ei: number | null; mod_livrare: number | null; awb_numar: string | null; awb_generat_prin_altex: boolean } } as const;
}

/** Recitirea comenzii de la Altex, ca starea noua sa ajunga la noi pe drumul obisnuit. */
export async function recitesteComanda(admin: Db, ctx: ContextAltex, altexOrderId: number): Promise<boolean> {
  const d = await comandaAltex(ctx.chei, altexOrderId);
  if (!d.ok) {
    if (d.verdict === "chei") await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
    return false;
  }
  const c = { ...(d.data as ComandaAltex), order_id: Number((d.data as ComandaAltex)?.order_id ?? altexOrderId) };
  const r = await ingereazaComandaAltex(admin, { businessId: ctx.businessId, cotaTva: cotaTva(ctx.magazin) }, c);
  return r !== "esuata";
}

/** Tranzitiile pe care le poate cere omul: ce stare are voie sa aiba comanda la ei inainte. */
const DE_LA: Record<2 | 7 | 8, number[]> = {
  2: [1],
  8: [1, 2],
  7: [1, 2, 8],
};



export async function schimbaStareaLaAltex(
  admin: Db, ctx: ContextAltex, orderId: string, status: 2 | 7 | 8, motiv?: number,
): Promise<RezultatActiune> {
  const e = await evidenta(admin, ctx.businessId, orderId);
  if ("eroare" in e) return { ok: false, mesaj: e.eroare! };
  const rand = e.rand;
  if (status === 7 && (motiv == null || !(motiv in MOTIVE_ANULARE))) return { ok: false, mesaj: "Alege motivul anulării." };
  /* Starea de la ei, proaspata: lista poate fi ramas in urma cu cateva minute. */
  const d = await comandaAltex(ctx.chei, rand.altex_order_id);
  if (!d.ok) {
    if (d.verdict === "chei") await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
    return { ok: false, mesaj: `Altex nu a răspuns: ${d.mesaj}` };
  }
  const actuala = Number((d.data as ComandaAltex)?.status);
  if (actuala === status) {
    await recitesteComanda(admin, ctx, rand.altex_order_id);
    return { ok: true, mesaj: "Comanda era deja în starea asta la Altex." };
  }
  if (!DE_LA[status].includes(actuala)) {
    await recitesteComanda(admin, ctx, rand.altex_order_id);
    return { ok: false, mesaj: "Comanda nu mai e într-o stare din care se poate face asta la Altex. Am adus starea lor la zi." };
  }
  const r = await schimbaStareaComenzii(ctx.chei, rand.altex_order_id, status, status === 7 ? motiv : undefined);
  if (!r.ok) {
    if (r.verdict === "chei") await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
    return { ok: false, mesaj: `Altex a refuzat: ${r.mesaj}` };
  }
  await recitesteComanda(admin, ctx, rand.altex_order_id);
  return { ok: true, mesaj: status === 2 ? "Comanda a fost acceptată la Altex." : status === 8 ? "Comanda e „Gata de expediere” la Altex." : "Comanda a fost anulată la Altex." };
}

/* ═══════════════════════════════════════════════════════════════════════════
   AWB-UL PRIN ALTEX
   ═══════════════════════════════════════════════════════════════════════════ */

export function cheiaPdfAwbAltex(businessId: string, orderId: string, awb: string): string {
  const curat = awb.replace(/[^A-Za-z0-9._-]/g, "");
  return `awb-altex/${businessId}/${orderId}-${curat}-${semnaturaCheii(`awb-altex:${businessId}:${orderId}:${curat}`)}.pdf`;
}

export type RezultatAwbAltex =
  | { fel: "facut"; awb: string; url: string | null }
  | { fel: "deja"; awb: string | null; url: string | null }
  | { fel: "esec"; mesaj: string };

/**
 * ⚠ TRECE PRIN `cuRegistru`: un AWB cerut de doua ori inseamna doua colete platite. Cheia `awb:altex:<comanda>`
 * raspunde `deja` la a doua apasare. Un raspuns fara numar de AWB se socoteste NEFACUT si nu scrie nimic pe comanda
 * (registrul il lasa „necunoscut”, ca un om sa se uite in contul Altex inainte de a reincerca).
 */
export async function genereazaAwbPrinAltex(admin: Db, ctx: ContextAltex, orderId: string, cerere: CerereAwbAltex): Promise<RezultatAwbAltex> {
  const gresit = cerereAwbGresita(cerere);
  if (gresit) return { fel: "esec", mesaj: gresit };
  const e = await evidenta(admin, ctx.businessId, orderId);
  if ("eroare" in e) return { fel: "esec", mesaj: e.eroare! };
  const rand = e.rand;
  if (rand.awb_generat_prin_altex && rand.awb_numar) return { fel: "deja", awb: rand.awb_numar, url: null };
  const { data: o } = await admin.from("orders").select("status, payment_status, order_source").eq("id", orderId).eq("business_id", ctx.businessId).maybeSingle();
  const comanda = o as { status?: string; payment_status?: string; order_source?: { altex_transfer?: unknown } | null } | null;
  const st = comanda?.status;
  if (st === "cancelled" || st === "refunded") return { fel: "esec", mesaj: "Comanda e anulată sau restituită: nu i se mai face AWB." };
  /* ⚠ Transferul neconfirmat: aceeasi regula ca la AWB-ul propriu (`deCeNuSePoateAwbPropriu`). */
  if (comanda?.order_source?.altex_transfer === true && comanda.payment_status !== "paid") {
    return { fel: "esec", mesaj: MOTIV_TRANSFER_ALTEX_NECONFIRMAT };
  }

  const rez = await cuRegistru(
    admin,
    { businessId: ctx.businessId, orderId, fel: "awb", furnizor: "altex", cheie: cheieOperatie("awb", "altex", orderId) },
    async () => {
      const r = await genereazaAwbAltex(ctx.chei, rand.altex_order_id, campuriAwb(cerere));
      if (!r.ok) {
        if (r.verdict === "refuz" || r.verdict === "chei") throw eroareRefuz(r.mesaj);
        throw new Error(r.mesaj);
      }
      const awb = String(r.data?.awb_number ?? "").trim();
      if (!awb) throw new Error("Altex a confirmat cererea, dar fără număr de AWB. Verifică în contul Altex înainte de a reîncerca.");
      let url: string | null = null;
      const doc = typeof r.data?.document === "string" ? r.data.document : "";
      if (doc) {
        try {
          const octeti = Buffer.from(doc, "base64");
          if (octeti.subarray(0, 4).toString("latin1") === "%PDF") {
            /* ⚠ Documentul poarta numele si adresa cumparatorului: cheie semnata, nepublicata nicaieri. */
            url = await uploadToR2(octeti, cheiaPdfAwbAltex(ctx.businessId, orderId, awb), "application/pdf", "private, no-store");
          }
        } catch (err) {
          await logError({ action: "altex/awb", message: `eticheta AWB nu s-a putut pastra: ${(err as Error).message}`, details: { orderId, awb }, businessId: ctx.businessId, severity: "warning" });
        }
      }
      return { referinta: awb, detalii: { url, curier: cerere.curierId }, valoare: { awb, url } };
    },
    (err) => (verdictFurnizor(err) === "esuat" ? "esuat" : "necunoscut"),
  );

  if (rez.fel === "deja") {
    const url = (rez.detalii as { url?: string | null } | null)?.url ?? null;
    return { fel: "deja", awb: rez.referinta ?? null, url };
  }
  if (rez.fel !== "facut") return { fel: "esec", mesaj: rez.mesaj };

  const acum = new Date().toISOString();
  const { error: eScris } = await admin.from("altex_comenzi").update({
    awb_numar: rez.valoare.awb, awb_generat_prin_altex: true, awb_urcat_la: acum, awb_eroare: null, actualizat_la: acum,
  }).eq("id", rand.id);
  if (eScris) {
    await logError({ action: "altex/awb", message: `AWB-ul Altex s-a facut, dar nu s-a putut scrie: ${eScris.message}`, details: { orderId, awb: rez.valoare.awb }, businessId: ctx.businessId, severity: "critical" });
  }
  await tranzitieComandaMarketplace(admin, {
    orderId, businessId: ctx.businessId, status: "shipped", sursa: "altex",
    campuriSuplimentare: { tracking_number: rez.valoare.awb },
  });
  return { fel: "facut", awb: rez.valoare.awb, url: rez.valoare.url };
}
