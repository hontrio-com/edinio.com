import { Resend } from "resend";
import { ETICHETA_GARANTIE, NOTIFICARE_GARANTIE } from "@/lib/storefront/garantie-legala";
import { formatPrice, pluralRo } from "@/lib/utils/format";
import { escapeHtml as esc, escapeUrl } from "@/lib/utils/html-escape";
import { caleaDinEmail } from "@/lib/acces/alt-magazin";
import type { StoreEmailSender } from "@/lib/email/config";
import { storeEmailShell } from "@/lib/email/store-shell";
import { deliverStoreEmail } from "@/lib/email/deliver";
import { sendViaSmtp } from "@/lib/email/smtp";
import { logError } from "@/lib/error-logger";
import { renderTemplate } from "@/lib/email/templates";
import type { BillingCompany } from "@/lib/billing/company";
// Randurile de bani ale unei comenzi (Subtotal, extraoptiuni, reduceri, TVA) se
// construiesc INTR-UN SINGUR LOC, pentru amandoua emailurile. Vezi acolo de ce.
import { randuriDeBani, type BaniComanda } from "@/lib/email/order-totals";
import { numeleCategoriei, numelePrioritatii } from "@/lib/support/tichete";

/*
  ⚠ FUSUL SE SCRIE, NU SE PRESUPUNE.

  Emailurile pleaca de pe server, iar pe Vercel procesul ruleaza pe UTC (nu
  exista variabila `TZ` in proiect). Fara randul asta, ora scrisa in email era
  cu trei ore in urma fata de ceasul de pe perete, iar o cerere trimisa la
  01:00 noaptea aparea datata cu ziua dinainte.

  Conteaza cel mai mult la confirmarea de retragere din contract (OUG 18): acolo
  ora e o dovada pe suport durabil, nu o informatie de politete.
*/
const FUS_RO = "Europe/Bucharest";

let _resend: Resend | null = null;
function getResend(): Resend {
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY);
  return _resend;
}
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev";
const FROM = `Edinio.com <${FROM_EMAIL}>`;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://edinio.com";

/**
 * Adresa unei pagini din panou, gata de pus in `href`-ul unui e-mail.
 *
 * Cu `magazin`, legatura trece prin `/dashboard/alt-magazin` (etapa E5 din docs/magazine-si-roluri/PLAN.md): omul cu
 * mai multe magazine ajunge in magazinul despre care e mesajul, nu in cel in care se afla browserul lui. Fara el
 * (mesaje despre cont) ramane adresa simpla. Vezi `caleaDinEmail`.
 */
function legaturaPanou(cale: string, magazin?: string | null): string {
  return escapeUrl(`${SITE_URL}${caleaDinEmail(cale, magazin)}`);
}

/** Magazinul despre care e un e-mail de abonament: numele lui apare in text, iar butonul deschide panoul in el. */
export interface MagazinInEmail {
  id: string;
  nume: string;
}

export interface NotificationsConfig {
  notification_email: string;
  new_order: boolean;
}

export function parseNotificationsConfig(raw: Record<string, unknown>): NotificationsConfig {
  return {
    notification_email: typeof raw.notification_email === "string" ? raw.notification_email : "",
    new_order: raw.new_order !== false,
  };
}

/*
 * Regula de escapare in acest fisier, ca sa nu se mai piarda (2026-08-04).
 *
 * Fiecare `${...}` din sabloane e de UNA din trei feluri:
 *   1. text variabil (nume de client, de produs, de magazin, cod de reducere,
 *      continut de tichet) -> trece prin `esc`. Fara exceptii: pana acum
 *      `sendOrderConfirmationToCustomer` nu escapa NIMIC, iar `placeOrder` e
 *      export „use server" cu adresa de destinatie aleasa de apelant.
 *   2. fragment HTML compus tot aici (`itemsRows`, `discountRow`, `intro`,
 *      `bodyHtml`, `rows`, `heading`) -> NU se escapeaza, altfel clientul
 *      primeste marcaj brut pe ecran. Sunt vreo cincisprezece.
 *   3. numar deja formatat (`formatPrice`, `toLocaleString`, cantitati) -> nu
 *      poate contine caractere speciale, se lasa in pace.
 *
 * Adresele din `href` care CONTIN date variabile trec prin `escapeUrl`, nu prin
 * `esc`: acolo escaparea inchide iesirea din atribut, dar nu opreste
 * `javascript:`. Cele compuse doar din `SITE_URL` si text fix se lasa asa cum
 * sunt — n-au ce sa poarte.
 *
 * SUBIECTELE nu se escapeaza niciodata — sunt anteturi de email, nu HTML, si
 * un „&amp;" acolo se vede ca atare in casuta destinatarului.
 */

function baseTemplate(content: string): string {
  return `<!DOCTYPE html>
<html lang="ro">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Edinio</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
  <tr>
    <td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
        <!-- Logo / header -->
        <tr>
          <td align="center" style="padding-bottom:24px;">
            <a href="${SITE_URL}" style="text-decoration:none;">
              <img src="${SITE_URL}/logo.png" width="44" height="44" alt="Edinio" style="display:inline-block;width:44px;height:auto;border:0;" />
            </a>
          </td>
        </tr>
        <!-- Card -->
        <tr>
          <td style="background:#ffffff;border-radius:16px;padding:32px;border:1px solid #e4e4e7;">
            ${content}
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td align="center" style="padding-top:20px;">
            <p style="margin:0;font-size:12px;color:#a1a1aa;">
              Edinio &mdash; Platforma ta de e-commerce &middot;
              <a href="${SITE_URL}" style="color:#07c527;text-decoration:none;">edinio.com</a>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/**
 * Trimite un email care vine DIN PARTEA MAGAZINULUI.
 *
 * Invelisul cu marca magazinului era legat de SMTP, nu de magazin: cine nu-si
 * conectase server propriu de email isi trimitea clientii cu logo Edinio, subsol
 * Edinio si expeditor „Edinio.com". Adica exact comerciantii care n-aveau cum sa
 * repare asta. Acum conteaza doar sa existe un magazin.
 *
 * SMTP-ul rimane ce a fost mereu: alegerea DRUMULUI pe care pleaca mesajul, si
 * singurul fel in care adresa poate fi chiar a lor. Marca, insa, e a lor
 * oricum.
 *
 * Fara magazin (emailuri ale Edinio catre comerciant: bun venit, cod de
 * verificare, abonament) ramane invelisul Edinio, fiindca acolo chiar Edinio
 * scrie.
 */
async function sendStoreOrEdinio(sender: StoreEmailSender | undefined, to: string, subject: string, content: string): Promise<void> {
  // Curatarea sta AICI, nu la fiecare apelant, fiindca subiectele care trec pe
  // aici sunt compuse din text scris de cumparator (`customer_name`) sau de
  // comerciant (sablonul lui cu `{{nume_client}}`, randat de `renderTemplate`,
  // care nu curata nimic). Un singur punct acopera si valoarea implicita, si
  // suprascrierea din sablon.
  const subiect = subiectSigur(subject);
  if (sender) {
    await deliverStoreEmail(sender, { to, subject: subiect, html: storeEmailShell(sender.branding, content) });
    return;
  }
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({ from: FROM, to, subject: subiect, html: baseTemplate(content) });
}

export function buildAdminNotifyHtml(name: string, message: string): string {
  return baseTemplate(`
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Mesaj de la echipa Edinio</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${name ? `, ${esc(name)}` : ""},</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:16px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:14px;color:#18181b;line-height:1.6;white-space:pre-wrap;">${esc(message)}</p>
    </div>
    <p style="margin:0;font-size:13px;color:#71717a;">Daca ai intrebari, raspunde direct la acest email.</p>
  `);
}

export function baseTemplateForTest(from: string): string {
  return baseTemplate(`
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Email de test</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Notificarile Edinio functioneaza corect.</p>
    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:16px;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Configuratie activa</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#15803d;">Trimis de pe: <strong>${esc(from)}</strong></p>
    </div>
    <p style="margin:0;font-size:13px;color:#71717a;">Cand vine o comanda noua in magazinul tau vei primi un email similar cu detaliile comenzii.</p>
  `);
}

/*
 * Notificarea armonizata privind garantia legala, la finalul confirmarii de comanda
 * (28.09.2026). Ghidul Comisiei o cere si in emailul de confirmare, langa afisarea din
 * magazin; regulile sunt in `lib/storefront/garantie-legala.ts`. Imaginea e fisierul
 * oficial de pe domeniul platformei, iar linkul duce unde duce si codul QR din ea.
 */
function blocGarantieLegala(): string {
  const src = `${SITE_URL}${NOTIFICARE_GARANTIE.src}`;
  return `
    <div style="margin-top:28px;padding-top:20px;border-top:1px solid #e4e4e7;">
      <p style="margin:0 0 12px 0;font-size:13px;color:#71717a;">${ETICHETA_GARANTIE}</p>
      <a href="${NOTIFICARE_GARANTIE.url}" style="display:block;">
        <img src="${src}" width="560" alt="Notificarea UE privind garanția legală de conformitate" style="display:block;width:100%;max-width:560px;height:auto;border:0;" />
      </a>
      <p style="margin:12px 0 0 0;font-size:12px;color:#71717a;">Mai multe despre drepturile tale: <a href="${NOTIFICARE_GARANTIE.url}" style="color:#18181b;text-decoration:underline;">${NOTIFICARE_GARANTIE.urlAfisat}</a></p>
    </div>`;
}

export async function sendOrderConfirmationToCustomer(
  to: string,
  order: BaniComanda & {
    order_number: string;
    customer_name: string;
    business_name: string;
    payment_method?: string;
    store_url?: string;
    /**
     * Adresa zonei de cont (`https://<domeniul propriu>/cont`), numai cand magazinul
     * are conturile pornite si domeniul nu e masurat cazut. Vezi `adresaContului`.
     */
    cont_url?: string;
  },
  sender?: StoreEmailSender,
) {
  if (!process.env.RESEND_API_KEY) return;

  const itemsRows = order.items
    .map(
      (i) =>
        `<tr>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;border-bottom:1px solid #f4f4f5;">${esc(i.name)} <span style="color:#a1a1aa;">x${i.quantity}</span>${randPersonalizare(i)}</td>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;text-align:right;border-bottom:1px solid #f4f4f5;white-space:nowrap;">${formatPrice(i.price * i.quantity)}</td>
        </tr>`
    )
    .join("");

  /*
   * Randurile de bani, din `randuriDeBani` — aceeasi socoteala ca in emailul
   * comerciantului si ca in caseta din panou.
   *
   * „Subtotal" si „Optiuni extra" se sar: produsele sunt insirate mai sus unul
   * cate unul, extraoptiunile printre ele, deci suma lor e deja pe ecran. Randul
   * de TVA se ARATA acum si aici (pana pe 2026-08-03 lipsea cu totul): la
   * magazinele cu preturi fara TVA, produsele si transportul nu dadeau „Total de
   * plata" si nimic din email nu spunea de ce. Eticheta lui vine tot din
   * `totaluriComanda`, deci poarta cuvantul „inclus" cand cifra nu se aduna.
   */
  const totalsRows = randuriDeBani(order)
    .filter((r) => r.cheie !== "subtotal" && r.cheie !== "extras")
    .map((r) => {
      const col = r.verde ? "#16a34a" : "#71717a";
      return `<tr>
        <td style="padding-top:10px;font-size:14px;color:${col};">${esc(r.eticheta)}</td>
        <td style="padding-top:10px;font-size:14px;color:${col};text-align:right;white-space:nowrap;">${r.valoare}</td>
      </tr>`;
    })
    .join("");

  const paymentLabel = order.payment_method === "stripe"
    ? "Card online (Stripe)"
    : order.payment_method === "netopia"
      ? "Card online (Netopia)"
      : order.payment_method === "ipay"
        ? "Card bancar (BT iPay)"
        : order.payment_method === "klarna"
          ? "Klarna"
          : order.payment_method === "revolut"
            ? "Card online (Revolut)"
            : order.payment_method === "tbi"
              ? "Plata in rate prin tbi bank"
              : order.payment_method === "payu"
                ? "Card online (PayU)"
                : order.payment_method === "viva"
                  ? "Card online (Viva)"
                  : order.payment_method === "librapay"
                    ? "Card online (LibraPay)"
                    : order.payment_method === "ingwebpay"
                      ? "Card online (ING WebPay)"
                      : order.payment_method === "egenius"
                        ? "Card online (UniCredit eGenius)"
                        : order.payment_method === "gpwebpay"
                          ? "Card online (BCR GP webpay)"
                          : "ramburs la livrare";

  const { subject, intro, heading } = renderTemplate(sender, "order_confirmation", {
    subject: `Comanda ta ${order.order_number} a fost primita`,
    heading: "Comanda ta a fost plasata!",
    intro: `<p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Multumim, <strong>${esc(order.customer_name)}</strong>! Comanda ta la <strong>${esc(order.business_name)}</strong> a fost primita si va fi procesata in curand.</p>`,
  }, {
    // Variabilele de sablon pleaca NEESCAPATE: `renderTemplate` le inlocuieste
    // in textul comerciantului si escapeaza rezultatul. Escapate aici, ar iesi
    // „Jack&amp;amp;Jones".
    nume_client: order.customer_name,
    nume_magazin: order.business_name,
    numar_comanda: order.order_number,
    total: formatPrice(order.total),
  });
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${heading}</h2>
    ${intro}

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;box-sizing:border-box;overflow:hidden;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Comanda ${esc(order.order_number)}</p>
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
      <tr>
        <td colspan="2" style="font-size:13px;color:#a1a1aa;padding-bottom:8px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Produsele tale</td>
      </tr>
      ${itemsRows}
      ${totalsRows}
      <tr>
        <td style="padding-top:10px;font-size:16px;font-weight:700;color:#18181b;border-top:2px solid #e4e4e7;">Total de plata</td>
        <td style="padding-top:10px;font-size:16px;font-weight:700;color:#07c527;text-align:right;border-top:2px solid #e4e4e7;">${formatPrice(order.total)}</td>
      </tr>
    </table>

    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:14px 18px;margin-top:20px;">
      <p style="margin:0;font-size:13px;color:#71717a;">Metoda de plata: <strong>${paymentLabel}</strong></p>
      ${order.payment_method === "tbi"
        ? `<p style="margin:8px 0 0 0;font-size:13px;color:#71717a;line-height:1.6;">Comanda se confirma dupa ce tbi bank aproba cererea ta de finantare. Daca nu ai terminat cererea pe site-ul tbi bank, scrie-ne si te ajutam.</p>`
        : ""}
    </div>
    ${order.cont_url ? `<div style="border:1px solid #e4e4e7;border-radius:10px;padding:14px 18px;margin-top:16px;">
      <p style="margin:0;font-size:13px;color:#3f3f46;line-height:1.6;">Urmaresti comanda, livrarea si factura din <a href="${escapeUrl(order.cont_url)}" style="color:#18181b;font-weight:600;text-decoration:underline;">contul tau</a>. Intri cu adresa asta de email, iar daca nu ai inca un cont, il creezi in cateva secunde.</p>
    </div>` : ""}
    ${blocGarantieLegala()}
  `;

  await sendStoreOrEdinio(sender, to, subject, content);
}

export async function sendAbandonedCartRecovery(
  to: string,
  data: {
    storeName: string;
    recoverUrl: string;
    customerName?: string | null;
    items: { name: string; quantity: number; price: number; image_url?: string | null }[];
    total: number;
    /**
     * Ne putem lega de sumele de mai sus?
     *
     * ⚠ `false` cand o linie a cazut inapoi pe pretul de CATALOG fiindca definitia personalizarii
     * s-a schimbat dupa ce omul a pus produsul in cos: comerciantul a scos „Premium". Atunci
     * emailul ar promite 89 de lei pentru un fototapet care costa 910, iar dupa clic clientul
     * gaseste linia marcata „Necesita actualizare". Un mesaj SEMNAT DE MAGAZIN care cere mai putin
     * decat se poate onora e a doua fata a minciunii pe care o repara `pretEfectiv`.
     *
     * Nelegat, emailul isi pastreaza rostul (cheama omul inapoi in cos) dar nu mai scrie preturi.
     *
     * ⚠ Lipsa inseamna „sigur", ca apelantii vechi sa nu se schimbe in purtare fara sa vrea.
     */
    preturiSigure?: boolean;
    color?: string;
    message?: string;
    discountCode?: string | null;
    unsubscribeUrl?: string | null;
  },
  sender?: StoreEmailSender,
) {
  if (!process.env.RESEND_API_KEY) return;
  // `primary_color` vine din setarile magazinului si intra intr-un atribut
  // `style`. Masurat 2026-08-04: toate cele 127 de magazine au azi un hex valid,
  // deci escaparea nu schimba nimic pe ecran, doar inchide iesirea din atribut.
  const color = esc(data.color || "#07c527");
  const first = data.customerName?.trim().split(/\s+/)[0];

  /*
   * ⚠ FARA PRETURI cand nu ne putem lega de ele. Se pastreaza produsele si cantitatile, ca omul sa
   * recunoasca ce a lasat in cos; ce dispare e numarul pe care magazinul nu-l poate onora. Vezi
   * `preturiSigure`.
   */
  const preturiSigure = data.preturiSigure !== false;
  const itemsRows = data.items
    .map(
      (i) =>
        `<tr>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;border-bottom:1px solid #f4f4f5;">${esc(i.name)} <span style="color:#a1a1aa;">x${i.quantity}</span></td>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;text-align:right;border-bottom:1px solid #f4f4f5;white-space:nowrap;">${preturiSigure ? formatPrice(i.price * i.quantity) : ""}</td>
        </tr>`
    )
    .join("");

  const { subject, intro: tplIntro, heading, button } = renderTemplate(sender, "abandoned_cart", {
    subject: `${first ? `${first}, ai ` : "Ai "}uitat ceva in cos la ${data.storeName}`,
    heading: "Ti-au ramas produse in cos",
    intro: `<p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${first ? `, ${esc(first)}` : ""}! Ai lasat cateva produse in cosul tau la <strong>${esc(data.storeName)}</strong>. Le-am pastrat pentru tine &mdash; finalizeaza comanda inainte sa se epuizeze.</p>`,
    button: "Finalizeaza comanda",
  }, {
    nume_client: first ?? "",
    nume_magazin: data.storeName,
  });
  // Per-campaign message (recovery automation) takes priority over the template/default.
  //
  // Se escapeaza, ca si textul de sablon din `renderTemplate`: e acelasi text
  // scris de comerciant, si pana acum aceeasi valoare era escapata pe o cale si
  // nu si pe cealalta. Masurat 2026-08-04 in `store_settings.abandoned_cart_automation`,
  // de unde vine chiar campul asta: din 127 de magazine unul singur are
  // automatizarea pornita si NICIUN pas n-are text propriu, deci pe ecran nu se
  // schimba nimic.
  const intro = data.message?.trim()
    ? `<p style="margin:0 0 24px 0;font-size:14px;color:#3f3f46;line-height:1.6;white-space:pre-wrap;">${esc(data.message.trim())}</p>`
    : tplIntro;

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${heading}</h2>
    ${intro}
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      <tr><td colspan="2" style="font-size:13px;color:#a1a1aa;padding-bottom:8px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Cosul tau</td></tr>
      ${itemsRows}
      ${preturiSigure ? `
      <tr>
        <td style="padding-top:10px;font-size:16px;font-weight:700;color:#18181b;border-top:2px solid #e4e4e7;">Total</td>
        <td style="padding-top:10px;font-size:16px;font-weight:700;color:${color};text-align:right;border-top:2px solid #e4e4e7;">${formatPrice(data.total)}</td>
      </tr>` : `
      <tr>
        <td colspan="2" style="padding-top:10px;font-size:13px;color:#a1a1aa;border-top:2px solid #e4e4e7;">Unele optiuni alese nu mai sunt disponibile, asa ca pretul se recalculeaza in cos.</td>
      </tr>`}
    </table>
    ${data.discountCode ? `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;">
      <tr><td align="center" style="background:#f0fdf4;border:1px dashed #86efac;border-radius:10px;padding:14px;">
        <p style="margin:0 0 2px 0;font-size:12px;color:#16a34a;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Cod reducere</p>
        <p style="margin:0;font-size:22px;font-weight:800;color:#15803d;letter-spacing:1px;">${esc(data.discountCode)}</p>
        <p style="margin:4px 0 0 0;font-size:12px;color:#16a34a;">Se aplica automat la finalizare.</p>
      </td></tr>
    </table>` : ""}
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
      <tr><td align="center">
        <a href="${escapeUrl(data.recoverUrl)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 32px;border-radius:10px;">${button}</a>
      </td></tr>
    </table>
    ${data.unsubscribeUrl ? `
    <p style="margin:24px 0 0 0;font-size:11px;color:#a1a1aa;text-align:center;">
      Nu mai vrei aceste mesaje? <a href="${escapeUrl(data.unsubscribeUrl)}" style="color:#a1a1aa;">Dezaboneaza-te</a>
    </p>` : ""}
  `;

  await sendStoreOrEdinio(sender, to, subject, content);
}

export async function sendAccountWelcomeEmail(
  to: string,
  data: { name: string }
) {
  if (!process.env.RESEND_API_KEY) return;
  const dashboardUrl = `${SITE_URL}/onboarding/details`;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Bine ai venit pe Edinio${data.name ? `, ${esc(data.name)}` : ""}!</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Contul tau a fost creat cu succes. Esti la un pas de a-ti lansa magazinul online.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Ce urmeaza?</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#71717a;">Configureaza-ti magazinul in cateva minute - adauga produse, personalizeaza designul si esti online.</p>
    </div>

    <div style="text-align:center;">
      <a href="${dashboardUrl}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Configureaza magazinul
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to,
    subject: "Bine ai venit pe Edinio!",
    html: baseTemplate(content),
  });
}

// ── Invitatie in echipa unui magazin → omul invitat ─────────────────────────

/**
 * Invitatia in echipa unui magazin (etapa E8 din docs/magazine-si-roluri/PLAN.md). `cale` e adresa din aplicatie a
 * invitatiei, cu jetonul in ea: mesajul e singurul loc in care jetonul exista in clar.
 *
 * ⚠ Intoarce daca mesajul A PLECAT. Serviciul de trimitere nu arunca la un refuz: intoarce `{ error }`. Cel care
 * invita trebuie sa afle ca omul n-a primit nimic, altfel asteapta degeaba un raspuns.
 */
export async function sendTeamInvitationEmail(
  to: string,
  data: { magazin: string; rol: string; invitatDe: string; cale: string; zileValabila: number },
): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const legatura = escapeUrl(`${SITE_URL}${data.cale}`);
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Ai fost invitat in echipa magazinului ${esc(data.magazin)}</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">${data.invitatDe ? `${esc(data.invitatDe)} te-a invitat` : "Ai fost invitat"} sa lucrezi in magazinul <strong>${esc(data.magazin)}</strong>, pe Edinio.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Rolul tau: ${esc(data.rol)}</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#71717a;">Dupa ce accepti, vezi in panoul magazinului ce tine de rolul tau.</p>
    </div>

    <div style="text-align:center;margin-bottom:24px;">
      <a href="${legatura}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Accepta invitatia
      </a>
    </div>

    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.6;">Legatura e valabila ${data.zileValabila} zile si se poate folosi o singura data, cu un cont Edinio pe adresa aceasta de e-mail. Daca nu ai inca un cont, il faci din aceeasi pagina. Daca nu te asteptai la invitatie, ignora mesajul.</p>
  `;
  try {
    const { error } = await getResend().emails.send({
      from: FROM,
      to,
      subject: subiectSigur(`Invitatie in echipa magazinului ${data.magazin}`),
      html: baseTemplate(content),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function sendWelcomeEmail(
  to: string,
  data: { name: string; business_name: string; slug: string; /** Magazinul creat: butonul deschide panoul in el. */ business_id?: string }
) {
  if (!process.env.RESEND_API_KEY) return;
  const storeUrl = `${SITE_URL}/${data.slug}`;
  const dashboardUrl = legaturaPanou("/dashboard", data.business_id);
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Felicitari${data.name ? `, ${esc(data.name)}` : ""}!</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Magazinul tau <strong>${esc(data.business_name)}</strong> a fost creat cu succes pe Edinio.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Magazinul tau este online</p>
      <p style="margin:4px 0 0 0;font-size:13px;">
        <a href="${escapeUrl(storeUrl)}" style="color:#15803d;text-decoration:none;">${esc(storeUrl)}</a>
      </p>
    </div>

    <p style="margin:0 0 28px 0;font-size:14px;color:#71717a;">Urmatorul pas: adauga produse si configureaza-ti magazinul din panoul de control.</p>

    <div style="text-align:center;">
      <a href="${dashboardUrl}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Mergi la dashboard
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to,
    subject: subiectSigur(`Magazinul tau ${data.business_name} este live!`),
    html: baseTemplate(content),
  });
}

export async function sendMfaOtpEmail(to: string, otp: string) {
  if (!process.env.RESEND_API_KEY) return;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cod de verificare</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Foloseste codul de mai jos pentru a confirma autentificarea in contul tau Edinio.</p>
    <div style="text-align:center;margin:28px 0;padding:20px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;">
      <span style="font-size:40px;font-weight:800;letter-spacing:10px;color:#07c527;font-family:monospace;">${esc(otp)}</span>
    </div>
    <p style="margin:0;font-size:13px;color:#71717a;text-align:center;">Codul este valabil <strong>10 minute</strong>. Daca nu ai initiat tu aceasta autentificare, ignora acest email.</p>
  `;
  await getResend().emails.send({
    from: FROM,
    to,
    subject: `${otp}: Codul tau de verificare Edinio`,
    html: baseTemplate(content),
  });
}

/** Notify a merchant about a new submission from a custom-page contact form. */
export async function sendPageFormEmail(
  to: string,
  data: { storeName: string; pageTitle: string; pageUrl?: string; fields: { label: string; value: string }[]; replyTo?: string },
  /**
   * Drumul (26.09.2026): prin SMTP-ul magazinului cand il are, ca celelalte emailuri
   * ale lui, altfel de pe Edinio. `faraRezervaEdinio`: adresa nu e a comerciantului
   * (vezi `destinatarFormular`), deci daca SMTP-ul pica NU se cade pe Edinio.
   */
  cale?: { sender?: StoreEmailSender; faraRezervaEdinio?: boolean },
) {
  const rows = data.fields
    .map(
      (f) => `
    <div style="margin:0 0 12px 0;">
      <p style="margin:0;font-size:12px;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">${esc(f.label)}</p>
      <p style="margin:2px 0 0 0;font-size:14px;color:#18181b;white-space:pre-wrap;">${esc(f.value) || "-"}</p>
    </div>`,
    )
    .join("");
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Mesaj nou de pe ${esc(data.storeName)}</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Trimis din formularul paginii "${esc(data.pageTitle)}".</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:18px;">${rows}</div>
    ${data.pageUrl ? `<p style="margin:18px 0 0 0;font-size:13px;"><a href="${escapeUrl(data.pageUrl)}" style="color:#15803d;text-decoration:none;">Vezi pagina</a></p>` : ""}
  `;
  const subiect = `Mesaj nou de pe ${subiectSigur(data.storeName)}`;
  const smtp = cale?.sender?.smtp;
  if (smtp && cale?.sender) {
    try {
      await sendViaSmtp(smtp, {
        from: smtp.from_name ? `${smtp.from_name} <${smtp.from_email}>` : smtp.from_email,
        to, subject: subiect, html: storeEmailShell(cale.sender.branding, content),
        // „Raspunde” merge la omul care a completat formularul, nu la adresa de raspuns a magazinului.
        replyTo: data.replyTo || smtp.reply_to || undefined,
      });
      return;
    } catch (e) {
      logError({ action: "email.formular.smtp", message: (e as Error).message, severity: "warning" });
      if (cale.faraRezervaEdinio) return;
    }
  } else if (cale?.faraRezervaEdinio) {
    return;
  }
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({
    from: FROM,
    to,
    subject: subiect,
    html: baseTemplate(content),
    ...(data.replyTo ? { replyTo: data.replyTo } : {}),
  });
}

const SUPPORT_ADMIN_EMAIL = process.env.SUPPORT_ADMIN_EMAIL ?? "support@edinio.com";

/**
 * Unde ajung mesajele din formularul de pe `/contact`.
 *
 * NU e `SUPPORT_ADMIN_EMAIL`: acela e coada de tichete a clientilor care au deja
 * cont. Aici scriu oameni care inca nu sunt clienti, si adresa e chiar cea
 * afisata public pe site.
 */
const CONTACT_ADMIN_EMAIL = process.env.CONTACT_ADMIN_EMAIL ?? "contact@edinio.com";

export interface MesajDeContact {
  nume: string;
  email: string;
  telefon: string;
  mesaj: string;
}

/**
 * Mesajul din formularul public, catre noi.
 *
 * ⚠ `replyTo` e adresa OMULUI, nu a noastra. Fara el, „Raspunde" din clientul de
 * mail deschide un raspuns catre Edinio — adica noi catre noi — si abia dupa
 * aceea observi ca trebuie sa copiezi adresa de mana din corpul mesajului.
 * Cu el, tot fluxul de raspuns e o singura apasare.
 */
export function buildContactAdminHtml(data: MesajDeContact): string {
  const rand = (eticheta: string, valoare: string, href?: string) => `
    <tr>
      <td style="padding:12px 16px;border-bottom:1px solid #f4f4f5;">
        <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">${esc(eticheta)}</span>
        <p style="margin:3px 0 0 0;font-size:15px;color:#18181b;font-weight:500;">${
          href ? `<a href="${esc(href)}" style="color:#18181b;text-decoration:none;">${esc(valoare)}</a>` : esc(valoare) || "-"
        }</p>
      </td>
    </tr>`;

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Mesaj nou de pe edinio.com</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Trimis din formularul de pe pagina de contact.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
      ${rand("Nume complet", data.nume)}
      ${rand("Email", data.email, `mailto:${data.email}`)}
      ${rand("Telefon", data.telefon, `tel:${data.telefon.replace(/[\s.\-()]/g, "")}`)}
    </table>
    <p style="margin:24px 0 8px 0;font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Mesaj</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:16px 18px;">
      <p style="margin:0;font-size:14px;color:#18181b;line-height:1.65;white-space:pre-wrap;">${esc(data.mesaj)}</p>
    </div>
    <div style="text-align:center;margin-top:24px;">
      <a href="mailto:${esc(data.email)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Raspunde clientului
      </a>
    </div>
  `;
  return baseTemplate(content);
}

export async function sendContactMessageToAdmin(data: MesajDeContact): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({
    from: FROM,
    to: CONTACT_ADMIN_EMAIL,
    replyTo: data.email,
    subject: `[Contact] ${data.nume || data.email}`,
    html: buildContactAdminHtml(data),
  });
}

/**
 * Confirmarea catre omul care a scris.
 *
 * ⚠ Ii dam INAPOI mesajul lui. Nu e umplutura: cine trimite un formular nu are
 * nicio dovada ca a plecat ceva, iar peste doua zile nu mai stie nici ce a
 * scris, nici daca a apasat. Copia e chitanta.
 *
 * NU promite un termen de raspuns. Programul e o afirmatie pe care o putem
 * sustine; „raspundem in 24 de ore" e una pe care n-a confirmat-o nimeni.
 */
export function buildContactConfirmationHtml(data: MesajDeContact & { program: string }): string {
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Am primit mesajul tau</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;line-height:1.6;">
      Buna${data.nume ? `, ${esc(data.nume.split(" ")[0])}` : ""}! Multumim ca ne-ai scris.
      Iti raspundem in programul de asistenta: <strong style="color:#18181b;">${esc(data.program)}</strong>.
    </p>
    <p style="margin:0 0 8px 0;font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Ce ne-ai trimis</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:16px 18px;">
      <p style="margin:0;font-size:14px;color:#18181b;line-height:1.65;white-space:pre-wrap;">${esc(data.mesaj)}</p>
    </div>
    <p style="margin:24px 0 0 0;font-size:13px;color:#71717a;line-height:1.6;">
      Daca vrei sa adaugi ceva, raspunde direct la acest email.
      Ne gasesti si la telefon, la <a href="tel:+40750456809" style="color:#15803d;text-decoration:none;">0750 456 809</a>.
    </p>
  `;
  return baseTemplate(content);
}

export async function sendContactConfirmationToCustomer(
  data: MesajDeContact & { program: string },
): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({
    from: FROM,
    to: data.email,
    /* Raspunsul lui vine la noi, nu la adresa de expediere. */
    replyTo: CONTACT_ADMIN_EMAIL,
    subject: "Am primit mesajul tau - Edinio",
    html: buildContactConfirmationHtml(data),
  });
}

export interface CerereDeMigrare {
  nume: string;
  email: string;
  telefon: string;
  platforma: string;
  produse: string;
  /** Poate fi gol: e singurul câmp neobligatoriu din formular. */
  mentiuni: string;
}

/**
 * Cererea de migrare, către noi.
 *
 * ⚠ MERGE LA `CONTACT_ADMIN_EMAIL`, nu la `SUPPORT_ADMIN_EMAIL`. Cel de-al doilea
 * e coada de tichete a clienților care AU deja cont; aici scrie cineva care încă
 * nu e client. Varianta dinainte (de pe pagina de campanie, ștearsă) trimitea la
 * suport, adică o cerere de vânzare ateriza în coada de asistență tehnică.
 *
 * ⚠ `replyTo` e adresa OMULUI, nu a noastră. Fără el, „Răspunde" din clientul de
 * mail deschide un răspuns către Edinio — noi către noi.
 */
export function buildMigrationLeadHtml(data: CerereDeMigrare): string {
  const rand = (eticheta: string, valoare: string, href?: string) => `
    <tr>
      <td style="padding:12px 16px;border-bottom:1px solid #f4f4f5;">
        <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">${esc(eticheta)}</span>
        <p style="margin:3px 0 0 0;font-size:15px;color:#18181b;font-weight:500;">${
          href ? `<a href="${esc(href)}" style="color:#18181b;text-decoration:none;">${esc(valoare)}</a>` : esc(valoare) || "-"
        }</p>
      </td>
    </tr>`;

  /* Mențiunile lipsesc de tot când n-a scris nimic — un chenar gol cu titlu
     deasupra se citește ca o rubrică pe care am uitat s-o completăm noi. */
  const mentiuni = data.mentiuni
    ? `
    <p style="margin:24px 0 8px 0;font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Alte mentiuni</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:16px 18px;">
      <p style="margin:0;font-size:14px;color:#18181b;line-height:1.65;white-space:pre-wrap;">${esc(data.mentiuni)}</p>
    </div>`
    : "";

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cerere noua de migrare</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Trimisa din formularul de pe pagina de migrare.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
      ${rand("Nume complet", data.nume)}
      ${rand("Telefon", data.telefon, `tel:${data.telefon.replace(/[\s.\-()]/g, "")}`)}
      ${rand("Email", data.email, `mailto:${data.email}`)}
      ${rand("Platforma actuala", data.platforma)}
      ${rand("Numar aproximativ de produse", data.produse)}
    </table>
    ${mentiuni}
    <div style="text-align:center;margin-top:24px;">
      <a href="tel:${esc(data.telefon.replace(/[\s.\-()]/g, ""))}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Suna clientul
      </a>
    </div>
  `;
  return baseTemplate(content);
}

export async function sendMigrationLeadToAdmin(data: CerereDeMigrare): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({
    from: FROM,
    to: CONTACT_ADMIN_EMAIL,
    replyTo: data.email,
    subject: `[Migrare] ${data.nume} - ${data.platforma} (${data.produse} produse)`,
    html: buildMigrationLeadHtml(data),
  });
}

/**
 * Confirmarea către omul care a cerut migrarea.
 *
 * ⚠ Îi dăm ÎNAPOI ce a completat, ca la formularul de contact: cine trimite un
 * formular n-are nicio dovadă că a plecat ceva.
 *
 * NU promite un termen. „Te sunăm în 24 de ore" e o afirmație pe care n-a
 * confirmat-o nimeni; „ne uităm peste magazin și te căutăm" e ce chiar facem.
 */
export function buildMigrationConfirmationHtml(data: CerereDeMigrare): string {
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Am primit cererea ta de migrare</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;line-height:1.6;">
      Buna${data.nume ? `, ${esc(data.nume.split(" ")[0])}` : ""}! Ne uitam peste magazinul tau de pe
      <strong style="color:#18181b;">${esc(data.platforma)}</strong> si te cautam la telefon ca sa stabilim
      cum si cand facem mutarea.
    </p>
    <p style="margin:0 0 8px 0;font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Ce ne-ai trimis</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:12px 16px;border-bottom:1px solid #f4f4f5;">
          <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Platforma actuala</span>
          <p style="margin:3px 0 0 0;font-size:15px;color:#18181b;font-weight:500;">${esc(data.platforma)}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 16px;">
          <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;">Numar aproximativ de produse</span>
          <p style="margin:3px 0 0 0;font-size:15px;color:#18181b;font-weight:500;">${esc(data.produse)}</p>
        </td>
      </tr>
    </table>
    <p style="margin:24px 0 0 0;font-size:13px;color:#71717a;line-height:1.6;">
      Daca vrei sa adaugi ceva, raspunde direct la acest email.
      Ne gasesti si la telefon, la <a href="tel:+40750456809" style="color:#15803d;text-decoration:none;">0750 456 809</a>.
    </p>
  `;
  return baseTemplate(content);
}

export async function sendMigrationConfirmationToCustomer(data: CerereDeMigrare): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  await getResend().emails.send({
    from: FROM,
    to: data.email,
    /* Răspunsul lui vine la noi, nu la adresa de expediere. */
    replyTo: CONTACT_ADMIN_EMAIL,
    subject: "Am primit cererea ta de migrare - Edinio",
    html: buildMigrationConfirmationHtml(data),
  });
}

/*
 * ⚠ `sendMigrationLeadToAdmin` A FOST READUSA PE 30.08.2026, CU PLAFOANELE CERUTE.
 *
 * Fusese stearsa pe 05.08 odata cu pagina /migrare, iar nota de atunci spunea:
 * „nu o readuce fara sa aduci si plafoanele", fiindca singurul ei apelant era o
 * actiune de server PUBLICA, fara autentificare si fara nicio limita, care
 * trimitea email pe cheia Resend a platformei. Nota mai spunea ca nu era
 * exploatabila doar fiindca modulul ramasese orfan, si ca s-ar rupe la loc, in
 * tacere, „in ziua in care cineva refacea pagina".
 *
 * Ziua aceea a venit: ramura de site a refacut /migrare ca pagina de site, cu
 * formular viu. Nu s-a rupt la loc fiindca `migration.actions.ts` a fost rescrisa
 * odata cu ea: plafon de rata pe IP in PRIMA linie (3 la 60s), validare, si
 * reCAPTCHA — aceeasi croiala ca formularul de contact.
 *
 * Deci previziunea din nota veche s-a adeverit intocmai, iar conditia pe care o
 * punea e indeplinita. Nu scoate plafonul din actiune fara sa stergi si asta.
 */

/**
 * O problema de domeniu, asa cum o produce cronul de reconciliere.
 *
 * `alNostru` e campul care schimba TOT, si lipsa lui e jumatate din incidentul
 * esafe.ro (10.08.2026). Doua situatii care arata identic din afara cer raspunsuri
 * opuse de la comerciant:
 *   - domeniul e deja indreptat catre noi si NOI n-am terminat configurarea:
 *     el nu are ce sa faca, si orice instructiune de DNS trimisa lui e o pista
 *     falsa care il tine si mai mult cazut;
 *   - DNS-ul lui nu raspunde deloc (registrar expirat, zona stearsa): acolo noi
 *     nu putem intra, si doar el poate repara.
 *
 * `problem` e diagnosticul tehnic si ajunge NUMAI la suport. Catre comerciant
 * pleaca `pasi`, in cuvintele lui.
 */
export type DomeniuStricat = {
  /** Numele magazinului, pentru cine citeste alerta la suport. */
  store: string;
  /** Slugul: adresa de rezerva de pe edinio.com, care merge si cu domeniul mort. */
  slug: string | null;
  domain: string;
  /** Diagnosticul tehnic. Pentru suport, nu pentru comerciant. */
  problem: string;
  /** Ce are de facut comerciantul, pe intelesul lui. Poate fi gol. */
  pasi: string[];
  /** `true` cand domeniul e delegat catre noi, deci reparatia e a NOASTRA. */
  alNostru: boolean;
  /** Magazinul domeniului: butonul din e-mailul catre proprietar deschide setarile ACESTUI magazin. */
  businessId?: string | null;
  /** Adresa proprietarului magazinului, cand o stim. */
  ownerEmail?: string | null;
  /**
   * Adresa proprietarului e chiar pe domeniul cazut, deci alerta NU are cum sa
   * ajunga la el: cu nameserverele mute pica si MX-ul. Suportul trebuie sa stie
   * ca trebuie sunat, nu doar scris.
   */
  ownerEmailPeDomeniu?: boolean;
};

/** Un domeniu despre care nu am putut afla nimic. Nici sanatos, nici stricat. */
export type DomeniuNeverificat = { domain: string; motiv: string };

/**
 * Alerta catre SUPORT pentru domenii custom care nu functioneaza.
 *
 * Se cheama DOAR din cronul orar (`/api/cron/domains-reconcile`), deci nu are
 * suprafata publica si nu-i trebuie plafon — spre deosebire de
 * `sendMigrationLeadToAdmin` de mai sus. Continutul e compus integral aici din
 * date interne; nimic din el nu vine dintr-un formular.
 *
 * Franarea (un email la 12 ore, per destinatar) sta la apelant, fiindca acolo e
 * baza de date in care se tine marcajul.
 */
export async function sendBrokenDomainsToAdmin(
  items: DomeniuStricat[],
  neverificate: DomeniuNeverificat[] = [],
) {
  if (!process.env.RESEND_API_KEY) return;
  if (items.length === 0 && neverificate.length === 0) return;

  const rows = items
    .map(
      (it) => `
    <tr>
      <td style="padding:12px 16px;border-bottom:1px solid #f4f4f5;">
        <p style="margin:0;font-size:15px;color:#18181b;font-weight:600;">${esc(it.domain)}</p>
        <p style="margin:2px 0 0 0;font-size:13px;color:#71717a;">${esc(it.store)}</p>
        <p style="margin:6px 0 0 0;font-size:13px;color:${it.alNostru ? "#dc2626" : "#b45309"};">
          <strong>${it.alNostru ? "AL NOSTRU" : "de reparat la client"}</strong> &mdash; ${esc(it.problem)}
        </p>
        <p style="margin:6px 0 0 0;font-size:12px;color:#71717a;">
          ${it.ownerEmail
            ? `Proprietar: ${esc(it.ownerEmail)}`
            : "PROPRIETARUL NU POATE FI ANUNTAT: magazinul nu are nicio adresa de email."}
          ${it.ownerEmailPeDomeniu
            ? ` &mdash; <strong style="color:#dc2626;">adresa e pe domeniul cazut, deci emailul NU ajunge. Suna-l.</strong>`
            : ""}
        </p>
      </td>
    </tr>`,
    )
    .join("");

  /*
   * Sectiunea asta exista fiindca lipsa ei a tinut esafe.ro cazut ore intregi:
   * un domeniu despre care nu se putea citi nimic cadea in „asteptam clientul",
   * o categorie care prin proiectare nu alerteaza pe nimeni. „Nu stiu" nu mai are
   * voie sa fie tacut.
   */
  const bloculNeverificat = neverificate.length
    ? `
    <p style="margin:24px 0 8px 0;font-size:13px;font-weight:600;color:#a16207;">
      ${neverificate.length} ${neverificate.length === 1 ? "domeniu pe care NU l-am putut verifica" : "domenii pe care NU le-am putut verifica"}
    </p>
    <p style="margin:0 0 10px 0;font-size:12px;color:#71717a;">Nu sunt declarate nici sanatoase, nici stricate. Daca revin la fiecare rulare, citirea e stricata, nu domeniul.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fffbeb;border:1px solid #fde68a;border-radius:12px;overflow:hidden;">
      ${neverificate
        .map(
          (n) => `
      <tr>
        <td style="padding:10px 16px;border-bottom:1px solid #fef3c7;">
          <p style="margin:0;font-size:14px;color:#18181b;font-weight:600;">${esc(n.domain)}</p>
          <p style="margin:2px 0 0 0;font-size:12px;color:#92400e;">${esc(n.motiv)}</p>
        </td>
      </tr>`,
        )
        .join("")}
    </table>`
    : "";

  const titlu =
    items.length === 0
      ? "Domenii neverificate"
      : items.length === 1
        ? "Un domeniu nu functioneaza"
        : `${items.length} domenii nu functioneaza`;

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${titlu}</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Reconcilierea automata face doar reparatii care adauga. Ce e marcat „AL NOSTRU" inseamna ca domeniul e deja indreptat catre Vercel si asteapta o interventie de la noi, iar pana atunci e cazut complet, si site, si email.</p>
    ${rows
      ? `<table width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">${rows}</table>`
      : ""}
    ${bloculNeverificat}
  `;

  const subiect = items.length
    ? `[Domenii] ${items.length} ${items.length === 1 ? "domeniu cazut" : "domenii cazute"}`
    : `[Domenii] ${neverificate.length} neverificate`;

  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: subiect,
    html: baseTemplate(content),
  });
}

/**
 * Aceeasi problema, spusa PROPRIETARULUI magazinului.
 *
 * Pana pe 10.08.2026 alerta pleca exclusiv catre `SUPPORT_ADMIN_EMAIL`, adica in
 * aceeasi cutie cu tichetele si cu notificarile de utilizator nou — iar omul al
 * carui magazin era cazut nu afla niciodata. eSafe a stat inaccesibil o zi
 * intreaga fara ca proprietarul sa primeasca un rand.
 *
 * Aici nu intra niciun diagnostic tehnic: comerciantul primeste doar ce inseamna
 * pentru el (magazinul e inchis pe domeniul lui), ce are de facut, si adresa de
 * rezerva pe care poate trimite clientii chiar acum.
 */
export async function sendBrokenDomainToOwner(to: string, items: DomeniuStricat[]) {
  if (!process.env.RESEND_API_KEY || items.length === 0) return;

  const blocuri = items
    .map((it) => {
      const rezerva = it.slug ? `${SITE_URL}/${it.slug}` : SITE_URL;
      const pasi = it.pasi.length
        ? `<ol style="margin:12px 0 0 0;padding-left:20px;font-size:14px;color:#3f3f46;line-height:1.7;">${it.pasi
            .map((p) => `<li style="margin-bottom:4px;">${esc(p)}</li>`)
            .join("")}</ol>`
        : "";
      return `
      <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:18px;margin-bottom:16px;">
        <p style="margin:0;font-size:15px;font-weight:700;color:#18181b;">${esc(it.domain)}</p>
        <p style="margin:8px 0 0 0;font-size:14px;color:#3f3f46;line-height:1.6;">
          ${
            it.alNostru
              ? "Ai facut deja tot ce tinea de tine: domeniul este indreptat catre noi. Configurarea de la noi nu este insa gata, si pana o terminam domeniul nu raspunde. Ne ocupam."
              : "Domeniul nu raspunde deloc, asa ca nici magazinul si nici emailul de pe el nu functioneaza. Ce trebuie schimbat este la firma de la care ai domeniul, iar acolo nu putem intra noi in locul tau."
          }
        </p>
        ${pasi}
        <p style="margin:14px 0 0 0;font-size:13px;color:#71717a;">
          Pana se rezolva, magazinul tau este deschis si functioneaza la adresa
          <a href="${escapeUrl(rezerva)}" style="color:#15803d;text-decoration:none;font-weight:600;">${esc(rezerva)}</a>.
          Poti trimite clientii acolo fara nicio grija.
        </p>
      </div>`;
    })
    .join("");

  const unul = items.length === 1;
  /* Butonul deschide setarile magazinului cu domeniul stricat; cu domenii din mai multe magazine, ramane adresa simpla. */
  const magazine = [...new Set(items.map((it) => it.businessId ?? null))];
  const magazinulLor = magazine.length === 1 ? magazine[0] : null;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${unul ? "Domeniul tau nu functioneaza" : "Domeniile tale nu functioneaza"}</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Verificam din ora in ora domeniile conectate la Edinio. La ${unul ? "domeniul tau" : "domeniile tale"} am gasit o problema si vrem sa afli de la noi, nu de la un client care nu a putut intra in magazin.</p>
    ${blocuri}
    <div style="text-align:center;margin-top:24px;">
      <a href="${legaturaPanou("/dashboard/settings", magazinulLor)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Deschide setarile de domeniu
      </a>
    </div>
    <p style="margin:20px 0 0 0;font-size:13px;color:#71717a;">Daca ceva nu iti este clar, raspunde la acest email si te ajutam noi.</p>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: subiectSigur(unul ? `Domeniul ${items[0].domain} nu functioneaza` : `${items.length} domenii ale magazinului tau nu functioneaza`),
    html: baseTemplate(content),
  });
}

/**
 * Subiect curatat pentru antetul `Subject:`.
 *
 * `data.subject` e scris integral de utilizator si intra direct in antet.
 * Aceeasi clasa pe care proiectul a tratat-o deja la `fromLine`: un CR sau LF
 * strecurat acolo inseamna injectie de anteturi de email. Taiem si lungimea, ca
 * un subiect de 10.000 de caractere sa nu ajunga in antet.
 *
 * Cat valoreaza, exact: injectia propriu-zisa e INCHISA de ambele transporturi —
 * nodemailer inlocuieste CR/LF cu spatiu inainte de a scrie antetul, iar Resend
 * primeste subiectul ca sir intr-un JSON si compune MIME-ul la el. Garda asta e
 * deci igiena si consecventa (un subiect ramane un subiect, de o linie si de
 * lungime rezonabila), nu bariera care opreste un atac. Pana pe 05.08.2026 era
 * chemata doar pe doua din caile de suport, desi restul primeau la fel de mult
 * text de la utilizator; acum trece prin ea tot ce contine text strain.
 */
function subiectSigur(brut: string): string {
  return (brut ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
}

export async function sendNewSupportTicketToAdmin(data: {
  ticketId: string;
  subject: string;
  category: string;
  priority: string;
  userEmail: string;
  businessName: string | null;
  content: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  const priorityColor: Record<string, string> = {
    low: "#71717a", normal: "#3b82f6", high: "#f97316", urgent: "#ef4444",
  };
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Tichet nou de suport</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Un client a deschis un tichet nou care necesita atentia ta.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
      <tr>
        <td style="padding:10px 14px;background:#f4f4f5;border-radius:8px 8px 0 0;border-bottom:1px solid #e4e4e7;">
          <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.5px;">Subiect</span>
          <p style="margin:2px 0 0 0;font-size:15px;font-weight:600;color:#18181b;">${esc(data.subject)}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 14px;background:#f4f4f5;border-radius:0 0 8px 8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Categorie</span>
                <p style="margin:2px 0 0 0;font-size:13px;color:#3f3f46;">${esc(numeleCategoriei(data.category))}</p>
              </td>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Prioritate</span>
                <p style="margin:2px 0 0 0;font-size:13px;font-weight:600;color:${priorityColor[data.priority] ?? "#3f3f46"};">${esc(numelePrioritatii(data.priority))}</p>
              </td>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Client</span>
                <p style="margin:2px 0 0 0;font-size:13px;color:#3f3f46;">${esc(data.userEmail)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
    ${data.businessName ? `<p style="margin:0 0 16px 0;font-size:13px;color:#71717a;">Magazin: <strong>${esc(data.businessName)}</strong></p>` : ""}
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:16px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#3f3f46;white-space:pre-wrap;">${esc(data.content)}</p>
    </div>
    <div style="text-align:center;">
      <a href="${escapeUrl(`${SITE_URL}/dashboard/suport/${data.ticketId}`)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Vezi tichetul
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: `[Suport] ${subiectSigur(data.subject)} - ${data.userEmail}`,
    html: baseTemplate(content),
  });
}

export async function sendSupportReplyToAdmin(data: {
  ticketId: string;
  subject: string;
  userEmail: string;
  content: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  const emailContent = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Raspuns nou la tichet</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;"><strong>${esc(data.userEmail)}</strong> a raspuns la tichetul <em>${esc(data.subject)}</em>.</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:16px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#3f3f46;white-space:pre-wrap;">${esc(data.content)}</p>
    </div>
    <div style="text-align:center;">
      <a href="${escapeUrl(`${SITE_URL}/dashboard/suport/${data.ticketId}`)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Raspunde
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: `[Suport] RE: ${subiectSigur(data.subject)} - ${data.userEmail}`,
    html: baseTemplate(emailContent),
  });
}

export async function sendAgentReplyToUser(data: {
  to: string;
  ticketId: string;
  subject: string;
  content: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  const ticketUrl = `${SITE_URL}/dashboard/suport/${data.ticketId}`;
  const emailContent = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Raspuns la tichetul tau</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Echipa Edinio a raspuns la tichetul tau: <strong>${esc(data.subject)}</strong>.</p>
    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:16px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#15803d;white-space:pre-wrap;">${esc(data.content)}</p>
    </div>
    <div style="text-align:center;">
      <a href="${escapeUrl(ticketUrl)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Raspunde sau vezi conversatia
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: data.to,
    subject: `Raspuns la tichetul tau: ${subiectSigur(data.subject)}`,
    html: baseTemplate(emailContent),
  });
}

export async function sendDomainOrderToAdmin(data: {
  orderId: string;
  domain: string;
  tld: string;
  period: number;
  totalPrice: number;
  customerName: string;
  customerEmail: string;
  businessName: string;
  entityType?: "pf" | "pj";
  cnp?: string;
  cui?: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  // Fragment HTML (are `&middot;`), deci se escapeaza doar CUI-ul si CNP-ul din el.
  const registrantLine = data.entityType === "pj"
    ? `Persoana juridica${data.cui ? ` &middot; CUI ${esc(data.cui)}` : ""}`
    : `Persoana fizica${data.cnp ? ` &middot; CNP ${esc(data.cnp)}` : ""}`;
  const adminUrl = `${SITE_URL}/admin/domenii`;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Comanda noua de domeniu</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Un client a comandat un domeniu care trebuie inregistrat manual.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:18px;font-weight:700;color:#16a34a;font-family:monospace;">${esc(data.domain)}</p>
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:10px 14px;background:#f4f4f5;border-radius:8px 8px 0 0;border-bottom:1px solid #e4e4e7;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="width:50%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Titular</span>
                <p style="margin:2px 0 0 0;font-size:14px;font-weight:600;color:#18181b;">${esc(data.customerName)}</p>
                <p style="margin:2px 0 0 0;font-size:13px;color:#71717a;">${esc(data.customerEmail)}</p>
                <p style="margin:2px 0 0 0;font-size:12px;color:#71717a;">${registrantLine}</p>
              </td>
              <td style="width:50%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Magazin</span>
                <p style="margin:2px 0 0 0;font-size:14px;font-weight:600;color:#18181b;">${esc(data.businessName)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 14px;background:#f4f4f5;border-radius:0 0 8px 8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Extensie</span>
                <p style="margin:2px 0 0 0;font-size:13px;color:#3f3f46;">${esc(data.tld)}</p>
              </td>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Perioada</span>
                <p style="margin:2px 0 0 0;font-size:13px;color:#3f3f46;">${data.period} ${data.period === 1 ? "an" : "ani"}</p>
              </td>
              <td style="width:33%;vertical-align:top;">
                <span style="font-size:11px;font-weight:600;color:#a1a1aa;text-transform:uppercase;">Total</span>
                <p style="margin:2px 0 0 0;font-size:13px;font-weight:700;color:#07c527;">${data.totalPrice} lei</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <div style="text-align:center;">
      <a href="${adminUrl}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Gestioneaza comanda
      </a>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: subiectSigur(`[Domeniu] Comanda noua: ${data.domain} - ${data.customerName}`),
    html: baseTemplate(content),
  });
}

export async function sendAdminNewUserNotification(data: {
  name: string;
  email: string;
  createdAt: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  const date = new Date(data.createdAt).toLocaleString("ro-RO", { timeZone: FUS_RO, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cont nou creat</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;">Un utilizator nou s-a inregistrat pe Edinio.</p>
    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:16px;">
      <p style="margin:0;font-size:14px;color:#18181b;"><strong>${esc(data.name)}</strong></p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#71717a;">${esc(data.email)}</p>
      <p style="margin:4px 0 0 0;font-size:12px;color:#a1a1aa;">${date}</p>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: `[Edinio] Cont nou: ${subiectSigur(data.name)} (${data.email})`,
    html: baseTemplate(content),
  });
}

export async function sendAdminNewStoreNotification(data: {
  ownerName: string;
  ownerEmail: string;
  businessName: string;
  slug: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Magazin nou creat</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;">Un utilizator si-a creat magazinul pe Edinio.</p>
    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:16px;">
      <p style="margin:0;font-size:14px;color:#18181b;"><strong>${esc(data.businessName)}</strong></p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#71717a;">${esc(data.ownerName)} (${esc(data.ownerEmail)})</p>
      <p style="margin:6px 0 0 0;font-size:13px;">
        <a href="${escapeUrl(`${SITE_URL}/${data.slug}`)}" style="color:#07c527;text-decoration:none;font-weight:600;">edinio.com/${esc(data.slug)}</a>
      </p>
    </div>
  `;
  await getResend().emails.send({
    from: FROM,
    to: SUPPORT_ADMIN_EMAIL,
    subject: `[Edinio] Magazin nou: ${subiectSigur(data.businessName)} (${data.ownerEmail})`,
    html: baseTemplate(content),
  });
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash_on_delivery: "Ramburs la curier",
  stripe: "Card online (Stripe)",
  netopia: "Card online (Netopia)",
  ipay: "Card bancar (BT iPay)",
  klarna: "Klarna",
  revolut: "Card online (Revolut)",
  tbi: "Plata in rate (tbi bank)",
  payu: "Card online (PayU)",
  viva: "Card online (Viva)",
  librapay: "Card online (LibraPay)",
  ingwebpay: "Card online (ING WebPay)",
  egenius: "Card online (UniCredit eGenius)",
  gpwebpay: "Card online (BCR GP webpay)",
};

export async function sendNewOrderEmail(
  to: string,
  order: BaniComanda & {
    order_number: string;
    customer_name: string;
    customer_phone: string;
    customer_email?: string | null;
    payment_method?: string;
    business_name: string;
    order_id: string;
    address?: string | null;
    city?: string | null;
    county?: string | null;
    courier_label?: string | null;
    delivery_type?: string | null;
    locker_name?: string | null;
    custom_fields?: Record<string, string> | null;
    billing_company?: BillingCompany | null;
  },
  sender?: StoreEmailSender,
) {
  if (!process.env.RESEND_API_KEY) return;

  const sectionLabel = (t: string) =>
    `<tr><td colspan="2" style="font-size:13px;color:#a1a1aa;padding:18px 0 8px 0;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;border-top:1px solid #f4f4f5;">${t}</td></tr>`;
  const infoRow = (label: string, value: string) =>
    `<tr><td style="padding:3px 0;font-size:14px;color:#71717a;width:140px;vertical-align:top;">${label}</td><td style="padding:3px 0;font-size:14px;color:#18181b;font-weight:500;vertical-align:top;">${value}</td></tr>`;
  const totalRow = (label: string, value: string, opts: { bold?: boolean; color?: string; border?: boolean } = {}) => {
    const fs = opts.bold ? "16px" : "14px";
    const fw = opts.bold ? "font-weight:700;" : "";
    const col = opts.color ?? "#71717a";
    const bd = opts.border ? "border-top:2px solid #e4e4e7;" : "";
    return `<tr><td style="padding-top:10px;font-size:${fs};${fw}color:${col};${bd}">${label}</td><td style="padding-top:10px;font-size:${fs};${fw}color:${col};text-align:right;${bd}white-space:nowrap;">${value}</td></tr>`;
  };

  const itemsRows = order.items
    .map(
      (i) =>
        `<tr>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;border-bottom:1px solid #f4f4f5;">${esc(i.name)} <span style="color:#a1a1aa;">x${i.quantity}</span>${randPersonalizare(i)}</td>
          <td style="padding:8px 0;font-size:14px;color:#3f3f46;text-align:right;border-bottom:1px solid #f4f4f5;white-space:nowrap;">${formatPrice(i.price * i.quantity)}</td>
        </tr>`
    )
    .join("");

  /*
   * Randurile de bani, din `randuriDeBani`. Aici se pastreaza si „Subtotal", si
   * randul de extraoptiuni care lipsea: `orders.subtotal` NU le contine, desi
   * `itemsRows` de deasupra le insira ca produse. Randul de mai jos e singurul
   * loc din email in care cei 5 lei ai „Comenzii cu Prioritate" de pe #0073 intra
   * in coloana.
   *
   * Nota „din care TVA" de la coada tabelului a plecat: era mereu dedesubtul
   * Totalului, deci nu spunea nimic la magazinele cu preturi FARA TVA, unde suma
   * chiar se adauga. Acum e un rand ca oricare altul, iar eticheta lui spune
   * „inclus" cand nu se aduna.
   */
  const totalsRows = randuriDeBani(order)
    .map((r) => totalRow(esc(r.eticheta), r.valoare, r.verde ? { color: "#16a34a" } : {}))
    .join("");

  const addrParts = [order.address, order.city, order.county]
    .map((x) => (x ? String(x).trim() : ""))
    .filter(Boolean)
    .map(esc)
    .join(", ");
  const deliveryRows = [
    addrParts ? infoRow("Adresa", addrParts) : "",
    order.courier_label ? infoRow("Curier", esc(order.courier_label)) : "",
    order.locker_name ? infoRow("Punct ridicare", esc(order.locker_name)) : "",
  ].join("");

  const pmLabel = order.payment_method
    ? PAYMENT_METHOD_LABELS[order.payment_method] ?? esc(order.payment_method)
    : "-";
  const pmStatus = order.payment_method === "cash_on_delivery"
    ? "Se incaseaza la livrare"
    : order.payment_method === "tbi"
      ? "In asteptarea aprobarii finantarii tbi bank"
      : "In asteptarea confirmarii platii";

  // Comanda pe firma: comerciantul trebuie sa vada datele de facturare inca din
  // notificare, ca sa nu deschida panoul doar ca sa afle daca emite pe persoana
  // fizica sau pe firma. Numele de mai sus ramane persoana de contact.
  const firma = order.billing_company ?? null;
  const customerRows = [
    infoRow("Nume", esc(order.customer_name)),
    infoRow("Telefon", esc(order.customer_phone)),
    order.customer_email ? infoRow("Email", esc(order.customer_email)) : "",
    firma ? infoRow("Firma", esc(firma.company_name)) : "",
    firma
      ? infoRow(
          "CUI",
          esc(firma.vat_payer ? `RO${firma.cui}` : firma.cui) +
            // Fara confirmare, denumirea si statutul de TVA sunt cele scrise de
            // client. Se spune AICI, in notificare, nu doar in panou: emailul e
            // ce citeste comerciantul inainte sa emita factura.
            (firma.verified ? "" : ' <span style="color:#b45309;">(date neconfirmate la ANAF)</span>') +
            (firma.inactive ? ' <span style="color:#b45309;">(firma inactiva fiscal)</span>' : "")
        )
      : "",
    firma && firma.reg_com ? infoRow("Reg. com.", esc(firma.reg_com)) : "",
    firma && (firma.address || firma.city || firma.county)
      ? infoRow("Sediu", esc([firma.address, firma.city, firma.county].filter(Boolean).join(", ")))
      : "",
  ].join("");

  const customRows = order.custom_fields && Object.keys(order.custom_fields).length
    ? Object.entries(order.custom_fields).map(([k, v]) => infoRow(esc(k), esc(v))).join("")
    : "";

  const dashboardUrl = `${SITE_URL}/dashboard/orders/${order.order_id}`;

  const { subject, intro, heading } = renderTemplate(sender, "new_order", {
    subject: `Comanda noua ${order.order_number} - ${order.customer_name}`,
    heading: "Comanda noua!",
    intro: `<p style="margin:0 0 20px 0;font-size:14px;color:#71717a;">Ai primit o comanda noua la magazinul <strong>${esc(order.business_name)}</strong>.</p>`,
  }, {
    nume_magazin: order.business_name,
    numar_comanda: order.order_number,
    nume_client: order.customer_name,
    total: formatPrice(order.total),
  });
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${heading}</h2>
    ${intro}

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:8px;box-sizing:border-box;overflow:hidden;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Comanda ${esc(order.order_number)}</p>
    </div>

    <table width="100%" cellpadding="0" cellspacing="0">
      ${sectionLabel("Client")}
      ${customerRows}
      ${deliveryRows ? sectionLabel("Livrare") + deliveryRows : ""}
      ${sectionLabel("Plata")}
      ${infoRow("Metoda", pmLabel)}
      ${infoRow("Status", pmStatus)}
      ${customRows ? sectionLabel("Detalii suplimentare") + customRows : ""}
    </table>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
      <tr>
        <td colspan="2" style="font-size:13px;color:#a1a1aa;padding-bottom:8px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Produse</td>
      </tr>
      ${itemsRows}
      ${totalsRows}
      ${totalRow("Total", formatPrice(order.total), { bold: true, color: "#07c527", border: true })}
    </table>

    <div style="text-align:center;margin-top:28px;">
      <a href="${escapeUrl(dashboardUrl)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Vezi comanda in dashboard
      </a>
    </div>
  `;

  await sendStoreOrEdinio(sender, to, subject, content);
}

// ── Order status change → Customer ──────────────────────────────────────────

const STATUS_CONFIG: Record<string, { label: string; subject: string; color: string; bgColor: string; borderColor: string; message: string }> = {
  confirmed: {
    label: "Confirmata",
    subject: "Comanda ta a fost confirmata",
    color: "#2563eb",
    bgColor: "#eff6ff",
    borderColor: "#bfdbfe",
    message: "Comanda ta a fost confirmata si este in curs de pregatire. Te vom notifica cand va fi expediata.",
  },
  shipped: {
    label: "Expediata",
    subject: "Comanda ta a fost expediata",
    color: "#9333ea",
    bgColor: "#faf5ff",
    borderColor: "#e9d5ff",
    message: "Comanda ta a fost expediata si este in drum spre tine.",
  },
  delivered: {
    label: "Livrata",
    subject: "Comanda ta a fost livrata",
    color: "#16a34a",
    bgColor: "#f0fdf4",
    borderColor: "#bbf7d0",
    message: "Comanda ta a fost livrata cu succes. Multumim ca ai cumparat de la noi!",
  },
  cancelled: {
    label: "Anulata",
    subject: "Comanda ta a fost anulata",
    color: "#dc2626",
    bgColor: "#fef2f2",
    borderColor: "#fecaca",
    message: "Comanda ta a fost anulata. Daca ai intrebari, te rugam sa ne contactezi.",
  },
};

export async function sendOrderStatusToCustomer(
  to: string,
  order: {
    order_number: string;
    customer_name: string;
    total: number;
    status: string;
    business_name: string;
    awb?: string | null;
    store_url?: string;
  },
  sender?: StoreEmailSender,
) {
  if (!process.env.RESEND_API_KEY) return;

  const cfg = STATUS_CONFIG[order.status];
  if (!cfg) return;

  const awbSection = order.status === "shipped" && order.awb
    ? `<div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:14px 18px;margin-top:16px;">
        <p style="margin:0;font-size:13px;color:#71717a;">Numar AWB: <strong style="color:#18181b;font-family:monospace;">${esc(order.awb)}</strong></p>
      </div>`
    : "";

  const { subject, intro } = renderTemplate(sender, "order_status", {
    subject: `${cfg.subject} - ${order.order_number}`,
    intro: `<p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna, <strong>${esc(order.customer_name)}</strong>! Iti trimitem un update despre comanda ta la <strong>${esc(order.business_name)}</strong>.</p>`,
  }, {
    nume_client: order.customer_name,
    nume_magazin: order.business_name,
    numar_comanda: order.order_number,
    status: cfg.label,
  });
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${cfg.subject}</h2>
    ${intro}

    <div style="background:${cfg.bgColor};border:1px solid ${cfg.borderColor};border-radius:10px;padding:14px 18px;margin-bottom:16px;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <p style="margin:0;font-size:13px;color:${cfg.color};font-weight:600;">Comanda ${esc(order.order_number)}</p>
            <p style="margin:4px 0 0 0;font-size:13px;color:${cfg.color};">Status: <strong>${cfg.label}</strong></p>
          </td>
          <td style="text-align:right;vertical-align:top;">
            <p style="margin:0;font-size:15px;font-weight:700;color:${cfg.color};">${formatPrice(order.total)}</p>
          </td>
        </tr>
      </table>
    </div>

    <p style="margin:0;font-size:14px;color:#71717a;line-height:1.6;">${cfg.message}</p>
    ${awbSection}
  `;

  await sendStoreOrEdinio(sender, to, subject, content);
}

// ── Custom message from merchant → Customer ─────────────────────────────────

export async function sendCustomerMessage(
  to: string,
  data: { subject: string; message: string; businessName: string; orderNumber: string },
  sender?: StoreEmailSender,
): Promise<{ success: true } | { error: string }> {
  if (!process.env.RESEND_API_KEY) return { error: "Serviciul de email nu este configurat." };

  const bodyHtml = esc(data.message).replace(/\n/g, "<br />");
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${esc(data.subject)}</h2>
    <p style="margin:0 0 20px 0;font-size:12px;color:#a1a1aa;">Mesaj de la <strong>${esc(data.businessName)}</strong> · Comanda ${esc(data.orderNumber)}</p>
    <p style="margin:0;font-size:14px;color:#3f3f46;line-height:1.7;">${bodyHtml}</p>
  `;

  try {
    await sendStoreOrEdinio(sender, to, data.subject, content);
    return { success: true };
  } catch {
    return { error: "Trimiterea emailului a esuat. Incearca din nou." };
  }
}

// ── Codurile contului de cumparator → Cumparator ────────────────────────────

/** De ce pleaca un cod. Aceleasi valori ca `privat.cont_cod.scop`. */
export type ScopCodCont = "inregistrare" | "doi-pasi" | "resetare-parola" | "adaugare-contact";

/**
 * Textul emailului. ⚠ `inregistrare-existent` e un cont nou cerut pe o adresa care
 * ARE deja cont: acolo codul nu creeaza nimic, SCHIMBA parola contului existent,
 * iar emailul trebuie sa spuna asta limpede (altfel omul ar fi dat codul cuiva
 * care i-l cere „ca sa-si faca un cont").
 */
export type SablonCod = ScopCodCont | "inregistrare-existent";

const TEXTE_COD: Record<SablonCod, { subiect: string; titlu: string; text: (magazin: string) => string; nota: string }> = {
  inregistrare: {
    subiect: "Confirma-ti contul",
    titlu: "Confirma-ti adresa de email",
    text: (m) => `Ca sa-ti creezi contul pe ${m}, introdu codul de mai jos pe pagina magazinului.`,
    nota: "Daca nu ai cerut tu un cont, nu trebuie sa faci nimic: fara cod nu se creeaza nimic.",
  },
  "inregistrare-existent": {
    subiect: "Parola noua pentru contul tau",
    titlu: "Ai deja un cont cu adresa asta",
    text: (m) => `Cineva a cerut un cont nou pe ${m} cu adresa ta, dar ai deja unul. Codul de mai jos seteaza o parola noua pentru contul tau existent si te scoate de pe celelalte dispozitive.`,
    nota: "Daca nu ai cerut tu, nu da codul nimanui si nu trebuie sa faci nimic: parola ramane cea veche.",
  },
  "doi-pasi": {
    subiect: "Codul tau de autentificare",
    titlu: "Codul tau de autentificare",
    text: (m) => `S-a introdus parola corecta pentru contul tau de pe ${m}. Daca esti tu, introdu codul de mai jos ca sa intri in cont.`,
    nota: "Daca nu ai fost tu, schimba-ti parola, pentru ca altcineva o cunoaste. Fara acest cod nu poate intra.",
  },
  "resetare-parola": {
    subiect: "Resetarea parolei",
    titlu: "Seteaza o parola noua",
    text: (m) => `Ai cerut o parola noua pentru contul tau de pe ${m}. Introdu codul de mai jos, impreuna cu parola noua.`,
    nota: "Daca nu ai cerut tu, nu trebuie sa faci nimic: parola ramane cea veche.",
  },
  "adaugare-contact": {
    subiect: "Confirma adresa noua",
    titlu: "Confirma adresa noua",
    text: (m) => `Ai adaugat adresa asta in contul tau de pe ${m}. Introdu codul ca s-o confirmi.`,
    nota: "Daca nu ai cerut tu, nu trebuie sa faci nimic: adresa nu se adauga fara cod.",
  },
};

/**
 * Codul de sase cifre al contului de cumparator: confirmarea contului nou, al
 * doilea pas la intrare, resetarea parolei, adresa noua.
 *
 * ⚠ Pleaca cu marca MAGAZINULUI, prin `sendStoreOrEdinio`, deci si prin SMTP-ul
 * lui daca il are. Asa trece si prin `storeEmailShell`, adica prin logoul servit
 * ca PNG (WebP iese negru in Gmail) si cu `width`/`height` ca atribute (Outlook
 * pe Windows nu stie `max-height`).
 *
 * ⚠ Codul NU se escapeaza si nici nu are de ce: sunt sase cifre generate de noi.
 * Numele magazinului DA, e text care vine din baza.
 */
export async function sendCodCont(
  to: string,
  data: { cod: string; minute: number; numeMagazin: string; scop: SablonCod },
  sender?: StoreEmailSender,
): Promise<{ success: true } | { error: string }> {
  if (!process.env.RESEND_API_KEY) return { error: "Serviciul de email nu este configurat." };

  const t = TEXTE_COD[data.scop];
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">${t.titlu}</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;line-height:1.6;">${esc(t.text(data.numeMagazin))}</p>

    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:18px;text-align:center;margin-bottom:16px;">
      <p style="margin:0;font-size:32px;font-weight:700;letter-spacing:8px;color:#18181b;">${data.cod}</p>
    </div>

    <p style="margin:0 0 8px 0;font-size:13px;color:#71717a;line-height:1.6;">Codul e valabil ${pluralRo(data.minute, "minut", "minute")} si se poate folosi o singura data.</p>
    <p style="margin:0;font-size:13px;color:#a1a1aa;line-height:1.6;">${t.nota}</p>
  `;

  try {
    await sendStoreOrEdinio(sender, to, `${t.subiect}: ${data.cod}`, content);
    return { success: true };
  } catch {
    return { error: "Trimiterea emailului a esuat. Incearca din nou." };
  }
}

/**
 * Instiintarea ca parola contului s-a schimbat (din cont, prin resetare, sau prin
 * crearea unui cont pe o adresa care avea deja unul).
 *
 * ⚠ Singura cale prin care omul afla ca altcineva i-a schimbat parola. Nu poarta
 * niciun link care sa schimbe ceva: il trimite pe pagina magazinului, unde poate
 * cere o parola noua.
 */
export async function sendParolaSchimbata(
  to: string,
  data: { numeMagazin: string; adresaCont: string | null },
  sender?: StoreEmailSender,
): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  const legatura = data.adresaCont
    ? `<a href="${escapeUrl(data.adresaCont)}" style="color:#18181b;font-weight:600;text-decoration:underline;">pagina de intrare</a>`
    : "pagina de intrare a magazinului";
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Parola ta a fost schimbata</h2>
    <p style="margin:0 0 16px 0;font-size:14px;color:#71717a;line-height:1.6;">Parola contului tau de pe ${esc(data.numeMagazin)} tocmai a fost schimbata, iar celelalte dispozitive au fost scoase din cont.</p>
    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.6;">Daca n-ai fost tu, intra pe ${legatura} si foloseste „Ai uitat parola?” ca sa-ti setezi alta.</p>
  `;
  await sendStoreOrEdinio(sender, to, "Parola contului tau a fost schimbata", content);
}

// ── Subscription activated → User ───────────────────────────────────────────

export async function sendSubscriptionActivatedEmail(
  to: string,
  data: { name: string; plan: string; expiresAt: string; magazin?: MagazinInEmail | null }
) {
  if (!process.env.RESEND_API_KEY) return;

  const formattedDate = new Date(data.expiresAt).toLocaleDateString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric",
  });

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Abonamentul tau este activ!</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Felicitari${data.name ? `, ${esc(data.name)}` : ""}! Plata a fost procesata cu succes.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Plan ${esc(data.plan)}${data.magazin ? ` &middot; ${esc(data.magazin.nume)}` : ""}</p>
            <p style="margin:4px 0 0 0;font-size:13px;color:#15803d;">Activ pana la: <strong>${formattedDate}</strong></p>
          </td>
        </tr>
      </table>
    </div>

    <p style="margin:0 0 28px 0;font-size:14px;color:#71717a;">Acum ai acces la toate functionalitatile incluse in planul tau. Succes cu vanzarile!</p>

    <div style="text-align:center;">
      <a href="${legaturaPanou("/dashboard", data.magazin?.id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Mergi la dashboard
      </a>
    </div>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: `Abonamentul ${data.plan} a fost activat`,
    html: baseTemplate(content),
  });
}

// ── Payment recovered → User ────────────────────────────────────────────────
// Trimis cand o plata esuata reuseste (reincercare Stripe sau plata manuala a
// facturii restante). Confirma reactivarea abonamentului.

export async function sendPaymentRecoveredEmail(
  to: string,
  data: { name: string; plan: string; expiresAt: string; magazin?: MagazinInEmail | null }
) {
  if (!process.env.RESEND_API_KEY) return;

  const formattedDate = new Date(data.expiresAt).toLocaleDateString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric",
  });

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Plata a reusit. Abonamentul este activ din nou!</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${data.name ? `, ${esc(data.name)}` : ""}. Am procesat cu succes plata pentru abonamentul tau <strong>${esc(data.plan)}</strong>. Iti multumim!</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Plan ${esc(data.plan)}${data.magazin ? ` &middot; ${esc(data.magazin.nume)}` : ""}</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#15803d;">Activ pana la: <strong>${formattedDate}</strong></p>
    </div>

    <p style="margin:0 0 28px 0;font-size:14px;color:#71717a;">Magazinul tau ramane activ si vizibil pentru clienti. Nu mai ai nimic de facut.</p>

    <div style="text-align:center;">
      <a href="${legaturaPanou("/dashboard", data.magazin?.id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Mergi la dashboard
      </a>
    </div>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: `Plata pentru abonamentul ${data.plan} a reusit`,
    html: baseTemplate(content),
  });
}

// ── Payment failed → User ───────────────────────────────────────────────────

export async function sendPaymentFailedEmail(
  to: string,
  data: { name: string; plan: string; magazin?: MagazinInEmail | null }
) {
  if (!process.env.RESEND_API_KEY) return;

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Plata nu a putut fi procesata</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${data.name ? `, ${esc(data.name)}` : ""}. Am incercat sa procesam plata pentru abonamentul tau <strong>${esc(data.plan)}</strong>${data.magazin ? `, al magazinului <strong>${esc(data.magazin.nume)}</strong>` : ""}, dar aceasta nu a reusit.</p>

    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#dc2626;font-weight:600;">Plata esuata</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#b91c1c;">Te rugam sa actualizezi metoda de plata pentru a evita suspendarea magazinului.</p>
    </div>

    <p style="margin:0 0 28px 0;font-size:14px;color:#71717a;">Stripe va reincerca automat plata in urmatoarele zile. Daca problema persista, actualizeaza datele cardului din setari.</p>

    <div style="text-align:center;">
      <a href="${legaturaPanou("/dashboard/settings", data.magazin?.id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Actualizeaza metoda de plata
      </a>
    </div>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: "Plata pentru abonamentul Edinio nu a reusit",
    html: baseTemplate(content),
  });
}

// ── Store suspended → User ──────────────────────────────────────────────────

export async function sendStoreSuspendedEmail(
  to: string,
  data: { name: string; graceUntil: string; magazin?: MagazinInEmail | null }
) {
  if (!process.env.RESEND_API_KEY) return;

  const formattedDate = new Date(data.graceUntil).toLocaleDateString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric",
  });

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Magazinul tau va fi suspendat</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${data.name ? `, ${esc(data.name)}` : ""}. ${data.magazin ? `Abonamentul Edinio al magazinului <strong>${esc(data.magazin.nume)}</strong>` : "Abonamentul tau Edinio"} a fost anulat din cauza unei plati esuate.</p>

    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:14px 18px;margin-bottom:24px;">
      <p style="margin:0;font-size:13px;color:#dc2626;font-weight:600;">Perioada de gratie: pana la ${formattedDate}</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#b91c1c;">Dupa aceasta data, magazinul tau nu va mai fi vizibil pentru clienti.</p>
    </div>

    <p style="margin:0 0 28px 0;font-size:14px;color:#71717a;">Pentru a reactiva magazinul, reaboneaza-te din panoul de control. Toate datele tale (produse, comenzi, setari) sunt pastrate.</p>

    <div style="text-align:center;">
      <a href="${legaturaPanou("/dashboard/settings", data.magazin?.id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Reaboneaza-te acum
      </a>
    </div>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: "Magazinul tau Edinio va fi suspendat",
    html: baseTemplate(content),
  });
}

// ── Retragere din contract (OUG 18/2026) ────────────────────────────────────
// Confirmarea catre client este ceruta de lege pe "suport durabil" (email cu
// timestamp). Emailul catre comerciant il anunta despre noua cerere de retur.

const REFUND_METHOD_LABELS: Record<string, string> = {
  iban: "Transfer bancar (IBAN)",
  card: "Pe cardul folosit la plata",
  original: "Aceeasi metoda de plata",
};

function returnItemsRows(items: { name: string; quantity: number }[]): string {
  return items
    .map(
      (i) =>
        `<tr><td style="padding:8px 0;font-size:14px;color:#3f3f46;border-bottom:1px solid #f4f4f5;">${esc(i.name)} <span style="color:#a1a1aa;">x${i.quantity}</span></td></tr>`,
    )
    .join("");
}

/** Durable-medium confirmation of a withdrawal request, sent to the customer. */
/**
 * Confirmarea de retragere catre CLIENT, ceruta de lege pe suport durabil.
 *
 * Mergea direct la Resend, cu invelisul si expeditorul Edinio, si nici macar nu
 * primea magazinul: era singurul email de client care ramanea Edinio chiar si la
 * comerciantii cu SMTP propriu. Acum trece pe acelasi drum ca restul.
 */
export async function sendReturnConfirmationToCustomer(
  to: string,
  data: {
    order_number: string;
    customer_name?: string | null;
    business_name: string;
    items: { name: string; quantity: number }[];
    reason?: string | null;
    receivedAt: string;
  },
  sender?: StoreEmailSender,
) {
  const first = data.customer_name?.trim().split(/\s+/)[0];
  const when = new Date(data.receivedAt).toLocaleString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cererea ta de retragere a fost inregistrata</h2>
    <p style="margin:0 0 24px 0;font-size:14px;color:#71717a;">Buna${first ? `, ${esc(first)}` : ""}! Am primit cererea ta de retragere din contract pentru comanda <strong>${esc(data.order_number)}</strong> la <strong>${esc(data.business_name)}</strong>. Acest email confirma primirea cererii pe suport durabil, conform legii.</p>

    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px 18px;margin-bottom:24px;box-sizing:border-box;overflow:hidden;">
      <p style="margin:0;font-size:13px;color:#16a34a;font-weight:600;">Comanda ${esc(data.order_number)}</p>
      <p style="margin:4px 0 0 0;font-size:13px;color:#15803d;">Inregistrata la: <strong>${when}</strong></p>
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
      <tr><td style="font-size:13px;color:#a1a1aa;padding-bottom:8px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Produse pentru retur</td></tr>
      ${returnItemsRows(data.items)}
    </table>
    ${data.reason && data.reason.trim() ? `<div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:14px 18px;margin-bottom:20px;"><p style="margin:0;font-size:13px;color:#71717a;">Motiv (optional): <span style="color:#18181b;">${esc(data.reason)}</span></p></div>` : ""}

    <p style="margin:0;font-size:14px;color:#71717a;line-height:1.6;">Vom analiza cererea si te vom contacta cu pasii urmatori (instructiuni de returnare si rambursare). Ai la dispozitie 14 zile de la primirea produsului pentru a-l returna. Rambursarea se face in maximum 14 zile de la primirea cererii.</p>
  `;

  await sendStoreOrEdinio(sender, to, `Cerere de retragere inregistrata - ${data.order_number}`, content);
}

/** Notify the merchant about a new withdrawal (return) request. */
export async function sendReturnRequestToMerchant(
  to: string,
  data: {
    order_number: string;
    customer_name?: string | null;
    customer_email?: string | null;
    customer_phone?: string | null;
    business_name: string;
    /** Magazinul cererii: butonul deschide retururile ACESTUI magazin. */
    business_id?: string;
    items: { name: string; quantity: number }[];
    reason?: string | null;
    refund_method?: string | null;
    refund_iban?: string | null;
    receivedAt: string;
  }
) {
  if (!process.env.RESEND_API_KEY) return;
  const infoRow = (label: string, value: string) =>
    `<tr><td style="padding:3px 0;font-size:14px;color:#71717a;width:140px;vertical-align:top;">${label}</td><td style="padding:3px 0;font-size:14px;color:#18181b;font-weight:500;vertical-align:top;">${value}</td></tr>`;
  const when = new Date(data.receivedAt).toLocaleString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const refundLabel = data.refund_method ? REFUND_METHOD_LABELS[data.refund_method] ?? esc(data.refund_method) : "";

  const detailRows = [
    infoRow("Comanda", esc(data.order_number)),
    infoRow("Client", esc(data.customer_name) || "-"),
    data.customer_email ? infoRow("Email", esc(data.customer_email)) : "",
    data.customer_phone ? infoRow("Telefon", esc(data.customer_phone)) : "",
    infoRow("Data cererii", when),
    refundLabel ? infoRow("Rambursare", refundLabel) : "",
    data.refund_iban ? infoRow("IBAN", esc(data.refund_iban)) : "",
  ].join("");

  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cerere de retragere (retur)</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;">Un client si-a exercitat dreptul de retragere din contract la <strong>${esc(data.business_name)}</strong>. Trebuie sa procesezi returul si rambursarea in termenul legal.</p>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      ${detailRows}
    </table>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;">
      <tr><td style="font-size:13px;color:#a1a1aa;padding:14px 0 8px 0;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;border-top:1px solid #f4f4f5;">Produse returnate</td></tr>
      ${returnItemsRows(data.items)}
    </table>
    ${data.reason && data.reason.trim() ? `<div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;padding:14px 18px;margin-top:16px;"><p style="margin:0;font-size:13px;color:#71717a;">Motiv: <span style="color:#18181b;">${esc(data.reason)}</span></p></div>` : ""}

    <div style="text-align:center;margin-top:28px;">
      <a href="${legaturaPanou("/dashboard/returns", data.business_id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Vezi cererile de retur
      </a>
    </div>
  `;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: subiectSigur(`Cerere de retur ${data.order_number} - ${data.customer_name ?? ""}`),
    html: baseTemplate(content),
  });
}


// ── Cerere de stergere a datelor, din contul de cumparator → Comerciant ─────

/**
 * Omul si-a sters contul si a cerut ca magazinul sa-i stearga si datele din
 * comenzi (art. 17 GDPR).
 *
 * ⚠⚠ ANONIMIZAREA NU SE FACE AUTOMAT, si dinadins: comenzile sunt ale
 * comerciantului (facturi, retururi deschise, colete pe drum), iar el hotaraste
 * ce trebuie pastrat si pentru cat. Emailul ii spune exact ce sa caute si unde e
 * butonul, plus termenul legal de raspuns.
 */
export async function sendCerereDeStergere(
  to: string,
  data: { business_name: string; business_id?: string; emailuri: string[]; telefoane: string[]; comenzi: number; numere: { numar: string; id: string }[]; primitaLa: string },
): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const cand = new Date(data.primitaLa).toLocaleString("ro-RO", {
    timeZone: FUS_RO, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const rand = (eticheta: string, valoare: string) =>
    `<tr><td style="padding:3px 0;font-size:14px;color:#71717a;width:140px;vertical-align:top;">${eticheta}</td><td style="padding:3px 0;font-size:14px;color:#18181b;font-weight:500;vertical-align:top;">${valoare}</td></tr>`;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Cerere de stergere a datelor</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;line-height:1.6;">Un client si-a sters contul de pe <strong>${esc(data.business_name)}</strong> si a cerut sa-i fie sterse si datele din comenzi (art. 17 din GDPR). Ai la dispozitie o luna ca sa raspunzi.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      ${data.emailuri.length ? rand("Email", data.emailuri.map((x) => esc(x)).join("<br>")) : ""}
      ${data.telefoane.length ? rand("Telefon", data.telefoane.map((x) => esc(x)).join("<br>")) : ""}
      ${rand("Comenzi legate", String(data.comenzi))}
      ${data.numere.length ? rand("Comenzile", data.numere.map((x) => `<a href="${SITE_URL}/dashboard/orders/${encodeURIComponent(x.id)}" style="color:#07c527;">${esc(x.numar)}</a>`).join(", ") + (data.comenzi > data.numere.length ? ` si inca ${data.comenzi - data.numere.length}` : "")) : ""}
      ${rand("Primita la", cand)}
    </table>
    <p style="margin:16px 0 0 0;font-size:13px;color:#71717a;line-height:1.6;">In panou: <strong>Clienti</strong>, cauta dupa emailul sau telefonul de mai sus, deschide clientul, fila <strong>Date</strong>, apoi <strong>Sterge datele clientului</strong>. O comanda facuta cu alt email sau alt telefon o deschizi din legatura de mai sus si cauti in Clienti dupa telefonul de pe ea. Comenzile raman (pentru facturi si evidenta contabila), fara numele, contactele si adresa clientului; contul lui e deja sters.</p>
    <div style="text-align:center;margin-top:28px;">
      <a href="${legaturaPanou("/dashboard/customers", data.business_id)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Deschide clientii
      </a>
    </div>
  `;
  try {
    await getResend().emails.send({
      from: FROM,
      to,
      subject: subiectSigur(`Cerere de stergere a datelor - ${data.business_name}`),
      html: baseTemplate(content),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Comerciantul afla ca un client si-a anulat singur comanda, din contul lui.
 *
 * ⚠ Fara emailul asta, o comanda anulata de client in contul lui se vedea numai in
 * panou, iar comerciantul putea s-o pregateasca si s-o expedieze.
 */
export async function sendComandaAnulataDeClient(
  to: string,
  data: { business_name: string; order_number: string; customer_name: string; total: number; link: string },
): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const content = `
    <h2 style="margin:0 0 4px 0;font-size:20px;font-weight:700;color:#18181b;">Comanda ${esc(data.order_number)} a fost anulata de client</h2>
    <p style="margin:0 0 20px 0;font-size:14px;color:#71717a;line-height:1.6;"><strong>${esc(data.customer_name)}</strong> si-a anulat comanda din contul lui de pe <strong>${esc(data.business_name)}</strong>, inainte sa intre in lucru. Stocul a fost pus la loc. Nu o mai pregati si nu o expedia.</p>
    <p style="margin:0 0 4px 0;font-size:14px;color:#18181b;">Total: <strong>${formatPrice(data.total)}</strong></p>
    <div style="text-align:center;margin-top:28px;">
      <a href="${escapeUrl(data.link)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:13px 32px;border-radius:10px;text-decoration:none;">
        Vezi comanda
      </a>
    </div>
  `;
  try {
    await getResend().emails.send({
      from: FROM,
      to,
      subject: subiectSigur(`Comanda ${data.order_number} anulata de client - ${data.business_name}`),
      html: baseTemplate(content),
    });
    return true;
  } catch {
    return false;
  }
}

// ── Noutatile blogului ───────────────────────────────────────────────────────

/**
 * Emailul prin care omul isi confirma abonarea la noutatile blogului.
 *
 * ⚠ FARA CONFIRMARE, ORICINE POATE ABONA PE ORICINE. Cineva scrie adresa altuia
 * in caseta de pe site, iar acela incepe sa primeasca emailuri pe care nu le-a
 * cerut. In afara de a fi gresit, e si ilegal: consimtamantul trebuie sa fie al
 * persoanei si trebuie sa se poata dovedi. Apasarea legaturii de aici E dovada,
 * si de aceea se pastreaza si ora, si adresa IP de la care s-a apasat.
 *
 * ⚠ ARUNCA daca nu poate trimite. Spre deosebire de emailurile de curtoazie de
 * mai sus, care se sting in tacere, asta E lucrarea: fara el nu exista abonare.
 * Cine il cheama trebuie sa afle daca n-a plecat, ca sa nu spuna omului „ti-am
 * trimis" cand n-a trimis nimeni nimic.
 */
export async function sendBlogSubscribeConfirmation(email: string, adresaConfirmare: string): Promise<void> {
  const content = `
    <h2 style="margin:0 0 8px 0;font-size:20px;font-weight:700;color:#18181b;">Mai e un pas</h2>
    <p style="margin:0 0 20px 0;font-size:15px;color:#3f3f46;line-height:1.65;">
      Cineva (sperăm că tu) a cerut să primească noutățile de pe blogul Edinio la adresa aceasta.
      Apasă butonul ca să confirmi. Dacă nu ai cerut tu, ignoră mesajul: fără apăsare nu se întâmplă nimic.
    </p>
    <div style="text-align:center;margin:28px 0;">
      <a href="${escapeUrl(adresaConfirmare)}" style="display:inline-block;background:#07c527;color:#ffffff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Confirm abonarea
      </a>
    </div>
    <p style="margin:0;font-size:12px;color:#a1a1aa;line-height:1.6;">
      Trimitem rar, doar când apare ceva care merită citit. Te poți dezabona din orice email.
    </p>
  `;
  await getResend().emails.send({
    from: FROM,
    to: email,
    subject: "Confirmă abonarea la blogul Edinio",
    html: baseTemplate(content),
  });
}

/**
 * Ce a personalizat clientul, scris sub numele produsului in emailurile de comanda.
 *
 * ⚠ FARA EL EMAILUL MINTE PRIN OMISIUNE. Atelierul primeste „Fototapet personalizat x1 —
 * 1.234,00 lei" si atat: nici dimensiunile, nici textul scris de client, nici fisierul
 * incarcat, desi toate trei sunt scrise in comanda. Ca sa afle ce are de tiparit trebuie sa
 * deschida panoul. Iar cand baza nu se incaseaza, cifra din email nu se poate impaca cu nimic
 * din magazin: 1.234 lei pe un produs care afiseaza „de la 89".
 *
 * ⚠ SE CITESTE DEFENSIV, si asta nu e prudenta de forma. `orders.items` e jsonb vechi de luni
 * si editabil din panou, deci forma de azi nu e o promisiune. Un email care ARUNCA la randare
 * nu se mai trimite deloc, si atunci comanda ramane nestiuta — mai rau decat un email fara
 * detalii. Orice intrare fara eticheta sau fara valoare se SARE, nu opreste randul.
 *
 * ⚠ TOT CE IESE TRECE PRIN `esc`. Etichetele vin din definitia produsului, dar valorile sunt
 * siruri scrise de un strain prin formularul PUBLIC de comanda, si ajung intr-un HTML deschis
 * in casuta comerciantului.
 *
 * ⚠ LA FISIERE NU IESE NIMIC IN AFARA DE NUMARUL LOR — nici imagine, nici legatura. Clientii de
 * mail blocheaza imaginile din oficiu, deci o poza incarcata ar fi ajuns oricum un dreptunghi gol;
 * iar o adresa scrisa aici ramane in casute ani de zile si nu mai poate fi luata inapoi.
 * Comerciantul le deschide din panou, prin ruta care cere sesiune si proprietatea comenzii;
 * cumparatorul nu are panou, si de ce nu i se da nimic in loc e scris la fisiere, mai jos.
 */
export function randPersonalizare(linie: unknown): string {
  if (!linie || typeof linie !== "object") return "";
  const brut = (linie as { customization?: unknown }).customization;
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return "";

  const bucati: string[] = [];
  for (const intrare of Object.values(brut as Record<string, unknown>)) {
    if (!intrare || typeof intrare !== "object" || Array.isArray(intrare)) continue;
    const camp = intrare as { label?: unknown; value?: unknown };
    const eticheta = typeof camp.label === "string" ? camp.label.trim() : "";
    if (!eticheta) continue;

    /*
     * ⚠ „Fisiere" se hotaraste dupa FORMA valorii, nu dupa `type`: si `type` sta in acelasi
     * jsonb editabil, deci nu e o marturie mai buna decat valoarea insasi. La campurile de
     * imagine valoarea E un tablou de adrese (vezi `caText` din `customization/comanda.ts`).
     */
    if (Array.isArray(camp.value)) {
      const adrese = camp.value.filter((a): a is string => typeof a === "string" && a.trim() !== "");
      if (adrese.length === 0) continue;
      /*
       * ⚠ EMAILUL NU MAI POARTA ADRESA FISIERULUI, si asta era jumatatea cea mai scumpa.
       *
       * Un email trece prin serverele a doi furnizori si ramane in casute ani de zile. Adresa
       * pozei de familie a unui cumparator, pusa acolo, nu mai poate fi luata inapoi — si nimic
       * n-o expira vreodata. Pana acum se scriau legaturi numerotate catre depozitul public.
       *
       * Se scrie doar CATE fisiere sunt.
       *
       * ⚠ SI NU COSTA LA FEL PE CEI DOI CITITORI, fiindca ajutorul asta e chemat din AMANDOUA
       * emailurile de comanda, nu din unul:
       *   * `sendNewOrderEmail` (COMERCIANTUL) pierde doar un drum. Fisierele se deschid din
       *     panou, prin ruta cu sesiune si proprietatea comenzii, iar butonul „Vezi comanda in
       *     dashboard” e chiar dedesubt, in acelasi email.
       *   * `sendOrderConfirmationToCustomer` (CUMPARATORUL) nu are panou, si emailul lui n-are
       *     niciun buton catre comanda. El ramane doar cu cifra; inainte avea o legatura
       *     numerotata pe care putea da clic.
       *
       * ⚠ SI TOTUSI NU I SE PUNE NIMIC IN LOC, dinadins — nu din scapare:
       *   * Nu adresa, si nici o legatura semnata scurta. Tocmai ele nu mai au voie sa plece:
       *     casuta cumparatorului e la fel de neexpirabila ca a atelierului, si trece prin
       *     aceiasi doi furnizori. Ar da inapoi exact ce s-a scos.
       *   * Nu numele fisierului. Cheia e `<uuid>-<semnatura>.<ext>`: numele trimis de browser
       *     nu se scrie NICIODATA pe disc (vezi `customization/adresa.ts`), deci tot ce s-ar
       *     putea tipari cinstit e „Fisierul 2.jpg” — o pozitie si o terminatie, nu un raspuns
       *     la „care poza a plecat?”.
       *
       * ⚠ CE RAMANE DECI NEREZOLVAT, ca sa nu para inchis: omul care a incarcat doua poze si vrea
       * sa le vada inainte de tipar nu are din email nicio cale, si scrie magazinului. Raspunsul
       * adevarat ar fi o galeata privata cu adrese care EXPIRA si o ruta care lasa inauntru un om
       * FARA cont — alta piesa, de infrastructura, nu un rand aici.
       *
       * ⚠ Nici pentru comenzile vechi, care poarta inca adrese intregi: castigul e tocmai ca
       * adresa sa nu mai plece nicaieri.
       */
      const cuvant = adrese.length === 1 ? "fisier incarcat" : "fisiere incarcate";
      bucati.push(`${esc(eticheta)}: ${adrese.length} ${cuvant}`);
      continue;
    }

    const text = typeof camp.value === "string"
      ? camp.value.trim()
      : typeof camp.value === "number" || typeof camp.value === "boolean"
        ? String(camp.value)
        : "";
    if (!text) continue;
    /*
     * Randurile scrise de client raman randuri: `<br>` se pune DUPA escapare, deci nu poate
     * veni din ce a trimis el. Un textarea turtit intr-un singur rand ar fi tiparit altceva
     * decat a cerut omul.
     */
    bucati.push(`${esc(eticheta)}: ${esc(text).replace(/\r?\n/g, "<br>")}`);
  }

  if (bucati.length === 0) return "";
  return `<br><span style="font-size:12px;color:#71717a;line-height:1.6;">${bucati.join(" · ")}</span>`;
}
