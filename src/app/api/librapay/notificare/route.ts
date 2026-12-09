import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { logError } from "@/lib/error-logger";
import { campuriDinCerere } from "@/lib/librapay/primire";
import { primesteMesajulLibrapay } from "@/lib/librapay/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Notificarile LibraPay („IPN”). Manualul (capitolul III): raspunsul platii, identic cu cel de la intoarcerea
 * clientului, „is sent by POST repeatedly until the merchant's server responds with the message "1"”. Adresa o pune
 * COMERCIANTUL (Internet Banking, la LibraPay > Configurari, ori prin echipa LibraPay) si e una singura pentru toata
 * platforma: plata se gaseste dupa `ORDER`. Fisa: `docs/plati/LIBRAPAY.md`.
 *
 * ═══ CUM SE DOVEDESTE O NOTIFICARE ═══
 *
 * Ca la intoarcere (`primesteMesajulLibrapay`): `ORDER` trebuie sa fie al unei plati de la noi, `P_SIGN` sa se
 * verifice cu cheia magazinului ei, iar `TERMINAL`-ul semnat sa fie al platii. Pana la semnatura nu se scrie nimic.
 *
 * ═══ CE RASPUNDE ═══
 *
 *   „1” (200)   mesajul e aplicat (ori repeta ce stiam); la fel pentru un `ORDER` care nu e al niciunei plati de la
 *               noi si pentru un mesaj semnat pentru alt terminal: nu sunt ale noastre, o repetare n-ar schimba nimic;
 *   400         nu e un mesaj LibraPay (campuri lipsa ori repetate). Forma cererii se tine minte, fara valori;
 *   401         semnatura nu se verifica (ori cheia lipseste). ⚠ FARA „1”: LibraPay reia notificarea, deci daca omul
 *               isi repara cheia intre timp, plata ajunge la comanda;
 *   503         baza n-a raspuns ori comanda nu s-a putut marca: o repetare are sens.
 *
 * ⚠ NIMIC DIN CE NU E „1” NU POARTA CIFRA 1 IN CORP: nu stim cum compara LibraPay raspunsul.
 *
 * ⚠ SE PRIMESTE SI PRIN GET, cu campurile in adresa. Manualul spune POST; daca ar veni altfel, un 405 ar pierde in
 * tacere toate notificarile. Semnatura e aceeasi dovada pe orice drum.
 */

export const dynamic = "force-dynamic";

const ANTETE = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" };
const text = (corp: string, status: number) => new NextResponse(corp, { status, headers: ANTETE });
/** Raspunsul cerut de manual: exact „1”. */
const PRIMIT = () => text("1", 200);

async function primeste(request: NextRequest): Promise<NextResponse> {
  if (!rateLimit(`librapay-notificare:${clientIp(request)}`, 240, 60_000)) return text("prea multe cereri", 429);

  const { campuri, forma } = await campuriDinCerere(request);
  const r = campuri
    ? await primesteMesajulLibrapay(createAdminClient(), campuri, "notificare")
    : ({ fel: "nu_e_mesaj", catre: null } as const);

  switch (r.fel) {
    case "aplicat":
    case "strain":
      return PRIMIT();
    case "necunoscuta":
      /* Alt site pe acelasi terminal ori o incercare: se vede in jurnal (de cel mult 20 de ori pe ora), fara alarma. */
      if ((await consumaLimita("librapay-necunoscuta", 20, 3600)).permis) {
        await logError({ action: "librapay/notificare", message: "notificare LibraPay pentru un ORDER care nu e al niciunei plati de la noi", details: { ordin: r.ordin }, severity: "warning" });
      }
      return PRIMIT();
    case "nu_e_mesaj":
      /*
       * ⚠ FORMA SE TINE MINTE (numele campurilor, tipul corpului; niciodata valorile). Manualul nu spune cum arata
       * POST-ul; daca prima notificare adevarata vine altfel decat o asteptam, de aici se afla cum.
       */
      if ((await consumaLimita("librapay-forma", 10, 3600)).permis) {
        await logError({ action: "librapay/notificare", message: "cerere care nu e un mesaj LibraPay (campuri lipsa, repetate ori corp necitibil)", details: { forma }, severity: "warning" });
      }
      return text("nu e un mesaj LibraPay", 400);
    case "neverificat":
      return text("neverificat", 401);
    case "reincearca":
      return text("reincearca", 503);
  }
}

export async function POST(request: NextRequest) {
  return primeste(request);
}

export async function GET(request: NextRequest) {
  /* Adresa deschisa in browser (omul verifica daca exista): un text, nu „1” si nu o eroare in jurnal. */
  if (request.nextUrl.search.length <= 1) return text("Adresa de notificare LibraPay a platformei. Mesajele LibraPay ajung aici prin POST.", 200);
  return primeste(request);
}
