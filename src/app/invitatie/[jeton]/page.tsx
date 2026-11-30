import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sesiuneCurentaNeconfirmata } from "@/lib/auth/cere-mfa";
import { citesteInvitatia } from "@/lib/echipa/invitatie";
import { Logo } from "@/components/ui/Logo";
import { InvitatieClient, type StareaPaginii } from "./InvitatieClient";

/*
 * PAGINA UNEI INVITATII IN ECHIPA (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.6).
 *
 * O deschide omul din e-mail. Pagina spune in ce magazin si cu ce rol e invitat si il duce pe drumul lui:
 *  - logat cu adresa la care a venit invitatia: accepta dintr-o apasare;
 *  - logat cu alta adresa: i se spune pe ce adresa e invitatia si poate iesi din cont;
 *  - nelogat: intra in cont (browserul tine minte invitatia si il aduce inapoi) sau isi face unul pe loc.
 *
 * ⚠ Pagina NU accepta nimic singura, doar pentru ca a fost deschisa: programele de e-mail deschid legaturile ca sa
 * le verifice, iar o invitatie se foloseste o singura data. Acceptarea e o apasare a omului.
 * ⚠ Ce se arata aici stie oricum cine tine jetonul: numele magazinului si rolul sunt scrise si in e-mail.
 */
export default async function PaginaInvitatie({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  /* Cu al doilea factor neconfirmat, actiunile de server sunt oprite: omul isi termina intai intrarea. */
  if (user && (await sesiuneCurentaNeconfirmata(user.id))) redirect("/login/mfa");

  const invitatie = await citesteInvitatia(createAdminClient(), jeton);

  let stare: StareaPaginii;
  if (!invitatie) {
    stare = { fel: "inchisa", motiv: "negasita" };
  } else if (invitatie.stare === "folosita" && user && invitatie.acceptataDe === user.id) {
    /* A folosit-o chiar el: nu e o eroare, doar il ducem in magazin. */
    stare = { fel: "a-mea", magazin: invitatie.magazin, magazinId: invitatie.magazinId };
  } else if (invitatie.stare !== "deschisa") {
    stare = { fel: "inchisa", motiv: invitatie.stare };
  } else {
    const comune = { jeton, magazin: invitatie.magazin, rol: invitatie.rol, invitatDe: invitatie.invitatDe, email: invitatie.email };
    if (!user) stare = { fel: "nelogat", ...comune };
    else if ((user.email ?? "").trim().toLowerCase() === invitatie.email) stare = { fel: "de-acceptat", ...comune };
    else stare = { fel: "alt-cont", ...comune, contulMeu: user.email ?? "" };
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-8 sm:py-14">
      <div className="mb-6 flex justify-center sm:mb-8">
        <Logo size="lg" inaltime={40} eager />
      </div>
      <InvitatieClient stare={stare} />
    </main>
  );
}
