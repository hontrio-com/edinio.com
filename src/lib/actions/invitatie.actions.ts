"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIpFromHeaders } from "@/lib/utils/rate-limit";
import { consumaLimita, mesajLimita } from "@/lib/utils/limita-durabila";
import { COOKIE_INVITATIE } from "@/lib/echipa/invitatie-in-asteptare";
import { acceptaInvitatia, citesteInvitatia, mesajulRefuzului } from "@/lib/echipa/invitatie";

/*
 * ACCEPTAREA UNEI INVITATII IN ECHIPA (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.6).
 *
 * Doua drumuri, de pe pagina invitatiei (`/invitatie/<jeton>`):
 *  - omul are cont: e logat si apasa „Accepta” (`acceptaInvitatiaMea`);
 *  - omul nu are cont: si-l face pe loc, cu adresa la care a primit invitatia, si e primit in echipa in aceeasi
 *    miscare (`inregistreazaInvitatul`). Nu trece prin pasii de deschidere a unui magazin si nu alege un plan.
 *
 * ⚠ Niciuna nu trece prin poarta magazinului: omul nu e INCA in echipa. Paza lor e alta: jetonul din e-mail (256 de
 * biti, tinut in baza doar ca amprenta), adresa contului (trebuie sa fie cea la care a plecat invitatia) si faptul ca
 * o invitatie se foloseste o singura data. Toate trei le verifica baza, intr-o singura tranzactie.
 *
 * Magazinul in care intra omul il alege apoi pagina, prin `alegeMagazinul` (singura actiune care scrie cookie-ul
 * magazinului): aici se intoarce doar identificatorul lui.
 */

type Raspuns = { magazin: string } | { error: string };

async function ipApelant(): Promise<string> {
  return clientIpFromHeaders(await headers());
}

/** Invitatia a fost folosita: browserul nu mai are de ce s-o tina minte. */
async function uitaInvitatia(): Promise<void> {
  (await cookies()).delete(COOKIE_INVITATIE);
}

/** Omul logat accepta invitatia cu jetonul dat. */
export async function acceptaInvitatiaMea(jeton: string): Promise<Raspuns> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Intră în cont ca să accepți invitația." };

  /* Zece incercari pe ora pe cont: un jeton nu se ghiceste, dar nici nu se incearca la nesfarsit. */
  const lim = await consumaLimita(`invitatie:accepta:${user.id}`, 10, 3600, 3600);
  if (!lim.permis) return { error: mesajLimita(lim, "Prea multe încercări. Încearcă mai târziu.") };

  const rezultat = await acceptaInvitatia(createAdminClient(), jeton, { id: user.id, email: user.email });
  if (rezultat.stare !== "acceptata" && rezultat.stare !== "deja_membru") return { error: mesajulRefuzului(rezultat.stare) };

  await uitaInvitatia();
  revalidatePath("/", "layout");
  return { magazin: rezultat.magazinId };
}

/* Aceleasi reguli ca la inregistrarea obisnuita (`lib/validations/auth.ts`): numele si parola. Adresa NU se cere: e a invitatiei. */
const forma = z.object({
  nume: z.string().trim().min(2, "Numele trebuie să aibă cel puțin 2 caractere.").max(80, "Numele este prea lung."),
  parola: z
    .string()
    .min(8, "Parola trebuie să aibă cel puțin 8 caractere.")
    .max(200, "Parola este prea lungă.")
    .regex(/[A-Z]/, "Parola trebuie să conțină cel puțin o literă mare.")
    .regex(/[0-9]/, "Parola trebuie să conțină cel puțin un număr."),
});

/**
 * Omul invitat isi face cont pe adresa la care a primit invitatia si intra in echipa.
 *
 * ⚠ Adresa contului vine din INVITATIE, nu din formular: cine tine jetonul isi poate face cont doar pe adresa la care
 * a fost trimis. Asa, jetonul din e-mail e chiar dovada ca adresa e a lui.
 * ⚠ Raspunsul la o adresa care are deja cont nu spune asta altfel decat ar spune-o pagina de inregistrare: trimite
 * omul sa intre in cont.
 */
export async function inregistreazaInvitatul(jeton: string, date: { nume: string; parola: string }): Promise<Raspuns> {
  const ip = await ipApelant();
  if (!rateLimit(`invitatie:cont:${ip}`, 5, 60_000)) return { error: "Prea multe încercări. Încearcă din nou peste un minut." };
  const lim = await consumaLimita(`invitatie:cont:ip:${ip}`, 5, 3600, 3600);
  if (!lim.permis) return { error: mesajLimita(lim, "Prea multe încercări de la această adresă. Încearcă mai târziu.") };

  const citit = forma.safeParse(date);
  if (!citit.success) return { error: citit.error.issues[0]?.message ?? "Verifică datele și încearcă din nou." };

  const admin = createAdminClient();
  const invitatie = await citesteInvitatia(admin, jeton);
  if (!invitatie) return { error: mesajulRefuzului("negasita") };
  if (invitatie.stare !== "deschisa") return { error: mesajulRefuzului(invitatie.stare) };

  const supabase = await createClient();
  const { data: cont, error } = await supabase.auth.signUp({
    email: invitatie.email,
    password: citit.data.parola,
    options: { data: { full_name: citit.data.nume } },
  });
  /* Fara sesiune = contul nu s-a pornit aici (adresa are deja cont, ori serviciul cere confirmarea adresei). */
  if (error || !cont.user || !cont.session) {
    return { error: "Nu am putut crea contul. Dacă ai deja un cont cu adresa aceasta, intră în cont și deschide din nou invitația." };
  }

  const rezultat = await acceptaInvitatia(admin, jeton, { id: cont.user.id, email: invitatie.email });
  if (rezultat.stare !== "acceptata" && rezultat.stare !== "deja_membru") {
    /* Contul exista si e logat; invitatia n-a mai putut fi folosita (retrasa chiar acum, de pilda). */
    return { error: `Contul tău a fost creat, dar invitația nu a putut fi folosită. ${mesajulRefuzului(rezultat.stare)}` };
  }

  await uitaInvitatia();
  revalidatePath("/", "layout");
  return { magazin: rezultat.magazinId };
}
