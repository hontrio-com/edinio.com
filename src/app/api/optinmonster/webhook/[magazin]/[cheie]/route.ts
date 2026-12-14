import { NextResponse } from "next/server";
import { clientPentruIntrari } from "@/lib/supabase/admin";
import { cuLoc, jurnalRar } from "@/lib/intrari/locuri";
import { rateLimit } from "@/lib/utils/rate-limit";
import { secretWebhookValid } from "@/lib/optinmonster/config";
import { citesteAbonatul } from "@/lib/optinmonster/abonat";
import { asazaAbonatul, stareaPentruCheie, type StareWebhook } from "@/lib/optinmonster/primire";

/**
 * WEBHOOKUL OPTINMONSTER: abonatii adunati de campanii ajung in „Mesaje” si, la cerere, la furnizorii de
 * newsletter conectati.
 *
 * Adresa: `/api/optinmonster/webhook/<id magazin>/<secret>`. OptinMonster nu stie sa se autentifice („At this
 * time we do not support Authentication for Webhook”), deci secretul sta in adresa, iar comerciantul o lipeste
 * in integrarea „Webhook” a campaniei. Magazinul vine in adresa ca sa se citeasca UN rand, dupa cheia lui.
 *
 * ═══ CE RASPUNDE, SI DE CE ═══
 *
 * OptinMonster cheama adresa in timp ce vizitatorul asteapta raspunsul formularului. Un raspuns care poarta
 * `om_error_message` ii arata vizitatorului acel text in locul mesajului lor de eroare (documentatia lor,
 * „Is there a way to provide a custom error message from my Webhook?”). Textele sunt fara diacritice, ca
 * tot ce se vede in vitrina.
 *
 *   404  adresa stricata, magazin necunoscut, secret gresit. Fara detalii si fara sa atinga corpul cererii.
 *   200  secret bun si nimic de reprosat vizitatorului:
 *          - cerere fara abonat (proba conexiunii facuta de ei la legare, corp gol): `{ ok: true }`;
 *          - primirea oprita din panou, cu integrarea ramasa in OptinMonster: abonatul nu se pastreaza;
 *          - aceeasi trimitere venita a doua oara;
 *          - abonat pastrat.
 *   413  corp peste 256 KB.
 *   429  prea multe trimiteri pentru magazin (pe minut, pe instanta; sau pe zi, in baza).
 *   503  nu l-am putut pastra (baza cazuta sau prea lenta, locurile instantei pline), cu `Retry-After`.
 *
 * ⚠ DE CE 503 SI NU „MEREU 200”: aici un 200 la o cadere l-ar fi mintit pe vizitator si ar fi pierdut tacut
 * abonatul. Cu 503, formularul ii spune ca n-a mers si il lasa sa incerce din nou. Ce face OptinMonster cu
 * un raspuns de eroare (reia sau nu) nu e scris in documentatia lor; o reluare e recunoscuta dupa campanie,
 * adresa si momentul trimiterii, deci nu dubleaza mesajul.
 *
 * ⚠ LIMITELE SE NUMARA DUPA CE SECRETUL S-A POTRIVIT. Id-ul magazinului nu e un secret; numarate inainte,
 * oricine ar fi putut umple limita unui magazin si i-ar fi oprit abonarile adevarate.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CORP = 256 * 1024;
/** Trimiteri pe minut pentru un magazin, pe instanta. Plafonul pe zi sta in baza (`ABONATI_PE_ZI`). */
const PE_MINUT = 240;

type Parametri = { params: Promise<{ magazin: string; cheie: string }> };

function raspuns(status: number, corp: Record<string, unknown>, antete: Record<string, string> = {}): NextResponse {
  return NextResponse.json(corp, { status, headers: { "cache-control": "no-store", ...antete } });
}

const negasit = () => raspuns(404, { error: "negasit" });

/** Un refuz pe care il vede vizitatorul, in formularul campaniei. */
function refuzVazut(status: number, text: string, antete: Record<string, string> = {}): NextResponse {
  return raspuns(status, { error: text, om_error_message: text }, antete);
}

const NU_ACUM = "Nu am putut inregistra datele. Te rugam sa incerci din nou.";
const PREA_MULTE = "Prea multe inscrieri in acest moment. Te rugam sa incerci din nou peste cateva minute.";
const ocupat = () => refuzVazut(503, NU_ACUM, { "retry-after": "30" });

/**
 * Poarta comuna: forma adresei, un loc pe instanta, apoi secretul. `lucru` porneste numai cu secretul potrivit.
 *
 * ⚠ Starea se cere cu cheia cererii (`stareaPentruCheie`): un refuz dat din memorie se verifica intai cu baza,
 * ca adresa abia schimbata din panou sa mearga pe loc, nu dupa un minut.
 */
async function cuSecretulPotrivit(
  { params }: Parametri,
  lucru: (magazin: string, stare: StareWebhook) => Promise<NextResponse>,
): Promise<Response> {
  const { magazin, cheie } = await params;
  if (!UUID.test(magazin) || !secretWebhookValid(cheie)) return negasit();
  const idMagazin = magazin.toLowerCase();

  return cuLoc("optinmonster-webhook", 20, async () => {
    let stare: StareWebhook | null;
    try {
      stare = await stareaPentruCheie(clientPentruIntrari(), idMagazin, cheie);
    } catch (e) {
      jurnalRar("optinmonster-webhook:citire", "[optinmonster/webhook] configurarea nu s-a putut citi; raspuns 503", e instanceof Error ? e.message : e);
      return ocupat();
    }
    if (!stare) return negasit();
    return lucru(idMagazin, stare);
  }, { plin: ocupat });
}

async function citesteCorpul(req: Request): Promise<{ preaMare: true } | { preaMare: false; corp: unknown }> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_CORP) return { preaMare: true };
  let text = "";
  try {
    text = await req.text();
  } catch {
    return { preaMare: false, corp: null };
  }
  if (text.length > MAX_CORP) return { preaMare: true };
  try {
    return { preaMare: false, corp: JSON.parse(text) as unknown };
  } catch {
    return { preaMare: false, corp: null };
  }
}

export async function POST(req: Request, ctx: Parametri) {
  return cuSecretulPotrivit(ctx, async (magazin, stare) => {
    if (!rateLimit(`optinmonster-webhook:${magazin}`, PE_MINUT, 60_000)) return refuzVazut(429, PREA_MULTE, { "retry-after": "60" });

    const citit = await citesteCorpul(req);
    if (citit.preaMare) return refuzVazut(413, "Datele trimise sunt prea mari.");

    const abonat = citesteAbonatul(citit.corp);
    if (!abonat) return raspuns(200, { ok: true });
    if (!stare.primeste) return raspuns(200, { ok: true, pastrat: false });

    const rezultat = await asazaAbonatul(clientPentruIntrari(), magazin, abonat, stare.abonati);
    if (rezultat === "limita") return refuzVazut(429, PREA_MULTE, { "retry-after": "3600" });
    if (rezultat === "eroare") return ocupat();
    return raspuns(200, { ok: true, pastrat: true });
  });
}

/** Unii furnizori verifica adresa cu un GET inainte de a o salva: cu secretul bun, raspunsul e 200. */
export async function GET(_req: Request, ctx: Parametri) {
  return cuSecretulPotrivit(ctx, async () => raspuns(200, { ok: true }));
}
