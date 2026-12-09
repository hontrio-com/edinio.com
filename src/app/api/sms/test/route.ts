import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSms } from "@/lib/smso";
import { trimiteSiLasaUrma } from "@/lib/smso-urma";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { consumaLimita, mesajLimita } from "@/lib/utils/limita-durabila";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): cerere scurta. */
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  /*
   * Ruta trimite un SMS REAL catre un numar ales de apelant, folosind o cheie
   * data tot de apelant. E necesar asa: utilizatorul isi testeaza integrarea
   * inainte de a o salva. Dar fara plafon devine o unealta de bombardare cu
   * SMS-uri (pe cheia lui, sau pe una furata) — cateva teste pe ora sunt
   * suficiente pentru scopul real.
   *
   * AMANDOUA cheile, nu doar una. Numai pe IP (cum era) doi comercianti din
   * acelasi birou sau din spatele aceluiasi NAT isi impart cosul de 3 si se
   * blocheaza reciproc, cu un mesaj care da vina pe cine nu trebuie. Numai pe
   * user.id ar fi si mai rau: inregistrarea e self-serve, deci zece conturi
   * gratuite = zece bugete noi. Bugetul de IP ramane, dar mai larg, cat sa
   * incapa cativa oameni reali pe aceeasi iesire. Tiparul e cel din
   * `api/admin/impersonate`.
   */
  if (!rateLimit(`sms-test:${user.id}`, 3, 60_000) || !rateLimit(`sms-test-ip:${clientIp(req)}`, 10, 60_000)) {
    return NextResponse.json({ error: "Prea multe incercari." }, { status: 429 });
  }
  const lim = await consumaLimita(`sms-test:${user.id}`, 5, 3600, 3600);
  if (!lim.permis) {
    return NextResponse.json(
      { error: mesajLimita(lim, "Ai trimis deja destule SMS-uri de test. Incearca peste o ora.") },
      { status: 429 },
    );
  }

  const { api_key, sender_id, phone, businessId } = await req.json() as {
    api_key?: string;
    sender_id?: string;
    phone?: string;
    businessId?: string;
  };

  /*
   * Cheia poate veni goala din doua motive foarte diferite: ori omul n-a
   * completat-o (si atunci refuzam), ori o are deja SALVATA si formularul o
   * primeste mascata (si atunci ar fi absurd sa-i cerem sa o retasteze doar ca
   * sa testeze). Cand lipseste, o citim din configuratia magazinului lui —
   * verificand intai ca e chiar al lui.
   */
  let cheie = api_key?.trim() ?? "";
  /*
   * ⚠ Magazinul se confirma SEPARAT de cheie, si asta e o schimbare din 17.09.2026.
   *
   * Pana azi proprietatea se verifica doar pe drumul in care cheia lipsea, fiindca doar acolo era
   * nevoie de ea ca sa citim configuratia. Dar SMS-ul de test e un SMS REAL, platit din creditul
   * comerciantului, si de azi lasa urma in jurnal ca toate celelalte cinci cai. Ca sa scriem randul
   * ne trebuie un `business_id` in care avem incredere, nu unul venit din browser.
   *
   * Ramane `null` cand omul testeaza cu o cheie tastata, inainte de a-si salva configuratia: acolo
   * nu exista inca magazin de legat, deci mesajul pleaca fara urma. E singurul caz ramas, si e
   * singurul in care nu avem ce scrie.
   */
  let magazinVerificat: string | null = null;
  if (businessId) {
    const { data: alLui } = await magazinulMeu(supabase, user.id, businessId, ["integrari.administreaza", "sms.trimite"]);
    if (alLui) magazinVerificat = businessId;
  }
  if (!cheie && businessId) {
    const { data: biz } = await magazinulMeu(supabase, user.id, businessId, ["integrari.administreaza", "sms.trimite"]);
    if (biz) {
      // Cheia pleaca spre SMSO, deci trebuie sa fie in CLAR: vederea
      // `store_settings` nu mai decripteaza pentru `authenticated`, iar cu
      // clientul utilizatorului aici ar ajunge sirul `enc.v1.…` si SMS-ul de
      // test ar esua cu „credentiale invalide". Service role ocoleste RLS —
      // verificarea de proprietate e chiar linia de deasupra.
      const { data: st } = await createAdminClient()
        .from("store_settings").select("smso_config").eq("business_id", businessId).single();
      cheie = ((st?.smso_config as { api_key?: string } | null)?.api_key ?? "").trim();
    }
  }
  if (!cheie) return NextResponse.json({ error: "Cheia API lipseste." }, { status: 400 });
  if (!sender_id?.trim()) return NextResponse.json({ error: "Sender ID lipseste." }, { status: 400 });
  if (!phone?.trim()) return NextResponse.json({ error: "Numarul de telefon lipseste." }, { status: 400 });

  const rawPhone = phone.trim();
  const normalizedPhone = rawPhone.startsWith("0")
    ? "+4" + rawPhone
    : rawPhone.startsWith("40")
    ? "+" + rawPhone
    : rawPhone;

  const corp = "Test SMS de la Edinio. Integrarea SMSO functioneaza corect!";
  /*
   * ⚠ `transactional` DINADINS, desi e un test: comerciantul isi trimite mesajul catre propriul
   * numar, iar daca acel numar e pe lista de dezabonati de la marketing, testul trebuie totusi sa
   * plece. Altfel omul ar vedea „integrarea nu merge" pentru un motiv care n-are legatura cu ea.
   */
  const result = magazinVerificat
    ? await trimiteSiLasaUrma(createAdminClient(), cheie, {
        businessId: magazinVerificat,
        phone: normalizedPhone,
        sender: sender_id.trim(),
        body: corp,
        type: "transactional",
        motiv: "test",
      })
    : await sendSms(cheie, {
        to: normalizedPhone,
        sender: sender_id.trim(),
        body: corp,
        type: "transactional",
        remove_special_chars: true,
      });

  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    responseToken: result.responseToken,
    transaction_cost: result.transaction_cost,
    to: phone.trim(),
  });
}
