import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { adresaPublica } from "@/lib/adresa-publica";
import { OptinMonsterClient, type FormularOptinMonster } from "@/components/dashboard/OptinMonsterClient";
import { OPTINMONSTER_GOL, caleaWebhookului, secretWebhookValid, type OptinMonsterConfig } from "@/lib/optinmonster/config";
import { citesteOptinMonsterDinBaza } from "@/lib/optinmonster/server";
import { datePanouOptinMonster } from "@/lib/optinmonster/panou";
import { integrariPentruPagini } from "@/lib/pages/integrari-pagini";

export const metadata = { title: "OptinMonster" };

/*
 * Pagina OptinMonster.
 *
 * ⚠ Configurarea se citeste cu cheia de serviciu (magazinul e al omului: `getCachedBusinessWithSettings`
 * il cauta dupa cont si drept), fiindca adresa webhookului cere secretul in clar. Spre browser pleaca numai
 * ce are omul de vazut: cele doua numere publice, comutatoarele si adresa webhookului gata scrisa. Secretul
 * nu pleaca separat si nu se intoarce niciodata de la browser: il scrie numai serverul.
 *
 * ⚠ O citire cazuta se SPUNE (`eroareCitire`): pagina nu arata „neconectat” peste o configurare pe care
 * n-a putut-o citi, iar salvarea ar refuza oricum (actiunea citeste din nou si nu scrie peste o citire cazuta).
 */
export default async function OptinMonsterPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  let config: OptinMonsterConfig | null = null;
  let eroareCitire = false;
  try {
    config = await citesteOptinMonsterDinBaza(business.id);
  } catch {
    eroareCitire = true;
  }

  const [date, { data: biz }, integrari] = await Promise.all([
    datePanouOptinMonster(business.id),
    createAdminClient().from("businesses").select("custom_domain").eq("id", business.id).maybeSingle(),
    integrariPentruPagini(business.id).catch(() => null),
  ]);
  /* `custom_domain` e pastrat canonic (fara `www`: proxy-ul muta `www.` pe el). */
  const domeniu = ((biz as { custom_domain?: string | null } | null)?.custom_domain ?? "").trim().toLowerCase() || null;

  const c = config ?? OPTINMONSTER_GOL;
  const initial: FormularOptinMonster = {
    cont: c.cont,
    utilizator: c.utilizator,
    activ: c.activ,
    venituri: c.venituri,
    abonati: { ...c.abonati },
  };
  const adresaWebhook = secretWebhookValid(c.webhook_secret)
    ? `${adresaPublica()}${caleaWebhookului(business.id, c.webhook_secret)}`
    : null;
  const n = integrari?.newsletter;
  const furnizoriNewsletter = n
    ? [n.mailchimp && "Mailchimp", n.brevo && "Brevo", n.klaviyo && "Klaviyo", n.themarketer && "theMarketer"].filter((x): x is string => !!x)
    : [];

  return (
    <OptinMonsterClient
      businessId={business.id}
      initial={initial}
      adresaWebhook={adresaWebhook}
      domeniu={domeniu}
      date={date}
      furnizoriNewsletter={furnizoriNewsletter}
      eroareCitire={eroareCitire}
    />
  );
}
