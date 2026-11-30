"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseEmailConfig, smtpReady, type SmtpConfig, type EmailConfig, type EmailTemplateKind } from "@/lib/email/config";
import { sendViaSmtp, verifySmtp } from "@/lib/email/smtp";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("E-mailurile magazinului");

type ServerClient = Awaited<ReturnType<typeof createClient>>;

async function owns(cerinta: Cerinta, supabase: ServerClient, businessId: string, userId: string): Promise<boolean> {
  const { data } = await magazinulMeu(supabase, userId, businessId, cerinta);
  return !!data;
}

/*
 * Citirea se face cu SERVICE ROLE, nu cu clientul utilizatorului.
 *
 * `privat.decripteaza_config` iese pe prima linie pentru `anon`/`authenticated`,
 * deci pe clientul utilizatorului vederea intoarce `smtp.pass` ca sirul
 * `enc.v1.…`. Parola e write-only (formularul o trimite goala cand nu s-a
 * retastat), asa ca `pass: input.pass.trim() || prevPass` punea sirul cifrat pe
 * post de parola: `verifySmtp` cadea, si cu SMTP-ul propriu ACTIV comerciantul
 * nu mai putea salva nicio modificare, nici macar dezactivarea. Emailurile
 * catre clienti au continuat sa plece corect — `lib/email/sender.ts` citeste
 * deja cu service role; doar ecranul de Setari si butonul de test erau moarte.
 *
 * Service role ocoleste RLS, deci proprietatea magazinului TREBUIE dovedita
 * separat. Toti cei patru apelanti cheama `owns()` inainte.
 */
/*
 * ⚠ O CITIRE CAZUTA NU ARE VOIE SA ARATE CA O CONFIGURARE GOALA.
 *
 * Forma dinainte ignora `error`, iar apelantii scriu apoi INTREGUL obiect inapoi — deci
 * un gol inchipuit s-ar fi scris peste parola SMTP (`email_config.smtp.pass`, camp
 * secret inregistrat), si trimiterea de mailuri s-ar fi oprit fara nicio eroare.
 *
 * S-a intamplat la alta integrare: 24.08.2026, un magazin cu Trendyol si 1272 de
 * listari active a ramas cu `trendyol_config = {"reconcile_page": 20}`.
 *
 * ⚠ `maybeSingle`, nu `single`: un magazin fara rand e legitim, si acolo golul e chiar
 * raspunsul corect. Ce nu e legitim e sa nu poti citi si sa spui gol.
 */
async function loadConfig(businessId: string): Promise<EmailConfig> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("email_config").eq("business_id", businessId).maybeSingle();
  if (error) {
    throw new Error(`Configurarea de e-mail nu s-a putut citi: ${error.message}`);
  }
  return parseEmailConfig(data?.email_config);
}

async function saveConfig(supabase: ServerClient, businessId: string, config: EmailConfig): Promise<boolean> {
  const { data: existing } = await supabase.from("store_settings").select("id").eq("business_id", businessId).single();
  if (existing) {
    const { error } = await supabase.from("store_settings")
      .update({ email_config: config as never, updated_at: new Date().toISOString() }).eq("business_id", businessId);
    return !error;
  }
  const { error } = await supabase.from("store_settings").insert({ business_id: businessId, email_config: config as never });
  return !error;
}

export interface SmtpInput {
  enabled: boolean; host: string; port: number; secure: boolean;
  user: string; pass: string; from_email: string; from_name: string; reply_to?: string;
}

// The password is write-only: the UI sends it only when the merchant typed a new
// one; a blank pass keeps whatever is already stored.
export async function updateSmtpConfig(businessId: string, input: SmtpInput): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await owns("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  const prevPass = config.smtp?.pass ?? "";
  const smtp: SmtpConfig = {
    enabled: input.enabled,
    host: input.host.trim(),
    port: Number(input.port) || 465,
    secure: !!input.secure,
    user: input.user.trim(),
    pass: input.pass.trim() || prevPass,
    from_email: input.from_email.trim(),
    from_name: input.from_name.trim(),
    reply_to: input.reply_to?.trim() || undefined,
  };

  // Verify before enabling, so a broken sender is never saved as active.
  if (smtp.enabled) {
    if (!smtpReady(smtp)) return { error: "Completeaza toate campurile (server, port, utilizator, parola, email expeditor)." };
    const v = await verifySmtp(smtp);
    if (!v.ok) return { error: `Conexiunea SMTP a esuat: ${v.error}` };
  }

  const ok = await saveConfig(supabase, businessId, { ...config, smtp });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  return { success: true };
}

export async function sendTestEmail(businessId: string): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await owns("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const smtp = (await loadConfig(businessId)).smtp;
  if (!smtpReady(smtp)) return { error: "Configureaza si salveaza SMTP-ul mai intai." };

  const from = smtp.from_name ? `${smtp.from_name} <${smtp.from_email}>` : smtp.from_email;
  try {
    await sendViaSmtp(smtp, {
      from,
      to: smtp.from_email,
      subject: "Test — email configurat corect",
      html: `<div style="font-family:sans-serif;padding:24px;"><h2 style="margin:0 0 8px;">Functioneaza!</h2><p style="color:#52525b;">Emailul tau propriu este configurat corect. De acum, emailurile magazinului catre clienti pleaca de pe aceasta adresa.</p></div>`,
    });
    return { success: true };
  } catch (e) {
    return { error: `Trimiterea a esuat: ${(e as Error).message}` };
  }
}

export async function updateEmailTemplate(
  businessId: string,
  kind: EmailTemplateKind,
  override: { subject?: string; heading?: string; intro?: string; button?: string },
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await owns("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  const templates = { ...(config.templates ?? {}) };
  const subject = override.subject?.trim() || undefined;
  const heading = override.heading?.trim() || undefined;
  const intro = override.intro?.trim() || undefined;
  const button = override.button?.trim() || undefined;
  if (!subject && !heading && !intro && !button) delete templates[kind];
  else templates[kind] = { subject, heading, intro, button };

  const ok = await saveConfig(supabase, businessId, { ...config, templates });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  return { success: true };
}

// Email-level branding overrides (logo + accent color) shared by every email
// kind. Passing logo/color = null or "" clears that override (falls back to the
// store's own logo/color).
export async function updateEmailBranding(
  businessId: string,
  input: { logo?: string | null; color?: string },
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await owns("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  const branding = { ...(config.branding ?? {}) };
  if (input.logo !== undefined) branding.logo = input.logo?.trim() ? input.logo.trim() : undefined;
  if (input.color !== undefined) branding.color = input.color?.trim() ? input.color.trim() : undefined;
  const cleaned = branding.logo || branding.color ? branding : undefined;

  const ok = await saveConfig(supabase, businessId, { ...config, branding: cleaned });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  return { success: true };
}
