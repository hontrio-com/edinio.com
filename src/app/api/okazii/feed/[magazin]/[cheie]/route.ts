import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { clientIpFromHeaders, rateLimit } from "@/lib/utils/rate-limit";
import { patchOkaziiConfig } from "@/lib/okazii/config";
import { PLAFON_OCTETI, pregatesteFeedul, scrieFeedulOkazii, type BucataFeed } from "@/lib/okazii/feed";

/**
 * Feedul de produse Okazii: `/api/okazii/feed/<magazin>/<cheie>.xml`.
 *
 * ⚠ IN FLUX: Vercel refuza corpurile peste 4,5 MB, iar un catalog mare trece de prag.
 *
 * ═══ ⚠ TREI RASPUNSURI CARE NU SUNT UN FEED, SI DE CE ═══
 *
 *   404  integrarea oprita, magazin necunoscut, cheie gresita (nedeosebite din afara, dinadins);
 *   503  baza n-a raspuns, SAU feedul n-ar avea niciun produs;
 *   429  prea multe cereri pe aceeasi cheie.
 *
 * ⚠ FEEDUL GOL NU PLEACA. Okazii le cere comerciantilor optiunea „Elimina din Okazii produsele care nu apar in
 * feed”; cu ea, un `<OKAZII>` fara niciun produs ar sterge TOT catalogul de la ei, fara recuperare. Un catalog
 * golit de o pana, de un filtru gresit sau de stocuri puse pe zero dintr-un import stricat nu trebuie sa ajunga
 * acolo. Antetul se tine deci in memorie pana la primul articol; daca nu vine niciunul, raspunsul e 503, iar la ei
 * ramane ce era. Cine chiar vrea sa scoata tot de pe Okazii o face din contul Okazii.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function text(corp: string, status: number, extra?: Record<string, string>): Response {
  return new Response(corp, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function anteturiFeed(): HeadersInit {
  return {
    "content-type": "application/xml; charset=utf-8",
    "cache-control": "no-store, private",
    "x-robots-tag": "noindex, nofollow",
  };
}

async function raspunde(req: Request, magazin: string, cheieBruta: string): Promise<Response> {
  const cheie = cheieBruta.endsWith(".xml") ? cheieBruta.slice(0, -4) : cheieBruta;
  /* ⚠ Pe magazin SI pe inceputul cheii: o rafala de chei inventate pentru acelasi magazin nu poate consuma tura
     cererilor bune, care vin cu cheia adevarata. */
  if (!rateLimit(`okazii:feed:${magazin.slice(0, 36)}:${cheie.slice(0, 24)}`, 30, 60_000)) {
    return text("prea multe cereri", 429, { "retry-after": "60" });
  }
  /* Si pe adresa: o rafala de chei mereu altele nu trece de limita de mai sus, dar trece prin aceeasi adresa. */
  if (!rateLimit(`okazii:feed:ip:${clientIpFromHeaders(req.headers)}`, 120, 60_000)) {
    return text("prea multe cereri", 429, { "retry-after": "60" });
  }

  const admin = createAdminClient();
  let pre: Awaited<ReturnType<typeof pregatesteFeedul>>;
  try {
    pre = await pregatesteFeedul(admin, magazin, cheie);
  } catch (e) {
    await logError({
      action: "okazii/feed",
      message: `pregatirea feedului a cazut: ${e instanceof Error ? e.message : String(e)}`,
      businessId: /^[0-9a-f-]{36}$/i.test(magazin) ? magazin : undefined,
      severity: "critical",
    });
    return text("temporar indisponibil", 503, { "retry-after": "300" });
  }
  if (!pre) return text("Not found", 404);
  if (req.method === "HEAD") return new Response(null, { status: 200, headers: anteturiFeed() });

  const generator = scrieFeedulOkazii(admin, magazin, pre);
  const encoder = new TextEncoder();

  /* ⚠ Antetul se tine pana la primul articol: vezi nota de sus despre feedul gol. */
  const tinute: string[] = [];
  let primul: BucataFeed | null = null;
  try {
    for (;;) {
      const pas = await generator.next();
      if (pas.done) break;
      if (pas.value.fel === "articol") { primul = pas.value; break; }
      if (pas.value.fel === "incheiere") break;
      tinute.push(pas.value.text);
    }
  } catch (e) {
    await logError({
      action: "okazii/feed",
      message: `feedul a cazut inainte de primul produs: ${e instanceof Error ? e.message : String(e)}`,
      businessId: magazin, severity: "critical",
    });
    return text("temporar indisponibil", 503, { "retry-after": "300" });
  }
  if (!primul) {
    await logError({
      action: "okazii/feed",
      message: "feedul n-ar avea niciun produs; s-a raspuns 503 ca sa nu se stearga catalogul de la Okazii",
      businessId: magazin, severity: "warning",
    });
    await patchOkaziiConfig(admin, magazin, { feed_citit_la: new Date().toISOString(), feed_articole: 0 });
    return text("feedul nu are niciun produs eligibil", 503, { "retry-after": "3600" });
  }

  let articole = 1;
  let octeti = 0;
  const coada: string[] = [...tinute, primul.text];
  let terminat = false;

  const flux = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (coada.length > 0) {
          const bucata = encoder.encode(coada.shift()!);
          octeti += bucata.byteLength;
          controller.enqueue(bucata);
          return;
        }
        if (terminat) { controller.close(); return; }
        const pas = await generator.next();
        if (pas.done) {
          terminat = true;
          controller.close();
          await patchOkaziiConfig(admin, magazin, { feed_citit_la: new Date().toISOString(), feed_articole: articole });
          return;
        }
        if (pas.value.fel === "articol") articole++;
        const bucata = encoder.encode(pas.value.text);
        octeti += bucata.byteLength;
        /* ⚠ Peste plafonul lor fluxul se RUPE (XML neinchis, respins intreg), nu se taie catalogul. */
        if (octeti > PLAFON_OCTETI) {
          throw new Error(`feedul a trecut de ${Math.round(PLAFON_OCTETI / 1024 / 1024)} MB (${articole} produse); se rupe ca sa fie respins intreg`);
        }
        controller.enqueue(bucata);
      } catch (e) {
        await logError({
          action: "okazii/feed",
          message: `feedul s-a rupt la mijloc: ${e instanceof Error ? e.message : String(e)}`,
          details: { articole }, businessId: magazin, severity: "critical",
        });
        controller.error(e);
      }
    },
    cancel() {
      void generator.return(undefined as never);
    },
  });
  return new Response(flux, { status: 200, headers: anteturiFeed() });
}

export async function GET(req: Request, ctx: { params: Promise<{ magazin: string; cheie: string }> }) {
  const { magazin, cheie } = await ctx.params;
  return raspunde(req, magazin, cheie);
}

export async function HEAD(req: Request, ctx: { params: Promise<{ magazin: string; cheie: string }> }) {
  const { magazin, cheie } = await ctx.params;
  return raspunde(req, magazin, cheie);
}
