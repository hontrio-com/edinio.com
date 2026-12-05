import { MONEDA_PAYU } from "./config";

/**
 * Cererea `POST /api/v2_1/orders` (OrderCreateRequest). Modul PUR.
 *
 * ═══ CE CERE PAYU (referinta API, „Create an Order”) ═══
 *
 * Obligatorii: `customerIp`, `merchantPosId`, `description`, `currencyCode`, `totalAmount` (in bani, ca
 * text) si `products` (cel putin unul: `name`, `unitPrice`, `quantity`). `extOrderId` e optional, dar unic
 * pe punctul de vanzare: fara el, o notificare n-ar avea dupa ce sa-si gaseasca plata la noi inainte sa
 * stim `orderId`-ul lor.
 *
 * ═══ HOTARARI ═══
 *
 * - ⚠ UN SINGUR PRODUS, „Comanda <numar>”, cu TOTALUL comenzii. Pagina PayU nu arata produsele (masurat
 *   pe mediul lor de test), iar o lista reconstruita din articole, transport, reduceri, reducerea de card
 *   si taxa de ramburs trebuie sa adune exact totalul: la Klarna tocmai invariantul asta a dat de lucru.
 *   Un rand cu totalul il respecta prin constructie. Suma platita e `totalAmount`, nu suma produselor.
 * - `buyer`: emailul, telefonul si numele ajuta 3-D Secure sa treaca fara provocare (documentatia le cere
 *   pentru 3DS 2). Se trimit numai daca arata a valori bune: un telefon stricat nu are voie sa opreasca plata.
 *   Limba paginii: `ro` (masurat: pagina de alegere apare in romana).
 * - `customerIp`: IP-ul clientului, daca e o adresa IPv4/IPv6 valida; altfel `127.0.0.1`, ca modulul lor de
 *   WooCommerce (PayU refuza `0.0.0.0` si valorile care nu sunt adrese).
 * - `validityTime` ramane implicit (24 de ore): masurat, legatura spre pagina de plata expira dupa 24 de ore.
 */

export type DateCerere = {
  posId: string;
  extOrderId: string;
  sumaBani: number;
  numarComanda: string;
  numeMagazin: string;
  notifyUrl: string;
  continueUrl: string;
  ip: string | null | undefined;
  client: { email?: string | null; telefon?: string | null; nume?: string | null };
};

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** IP-ul clientului, daca PayU il primeste; altfel `127.0.0.1`. */
export function ipPentruPayu(ip: string | null | undefined): string {
  const v = (ip ?? "").trim();
  if (IPV4.test(v) && v !== "0.0.0.0") return v;
  /* IPv6: grupuri hexazecimale cu `:`, eventual prescurtate (`::`). Fara zona (`%eth0`) si fara porturi. */
  if (v.includes(":") && /^[0-9a-fA-F:.]{2,45}$/.test(v) && !/:::/.test(v) && (v.match(/::/g) ?? []).length <= 1 && v !== "::") return v;
  return "127.0.0.1";
}

/** Numarul comenzii, curatat pentru `extOrderId` si descrieri: fara `#` si spatii, cel mult 40 de caractere. */
export function numarCurat(numar: string): string {
  return numar.replace(/[#\s]+/g, "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40) || "comanda";
}

/**
 * `extOrderId`: numarul comenzii (ca sa-l poata cauta omul in panoul PayU) si opt caractere din id-ul
 * platii. Unic in toata platforma, nu doar pe punct: un comerciant cu doua magazine poate folosi acelasi punct.
 */
export function extOrderIdPayu(numarComanda: string, idPlata: string): string {
  const sufix = idPlata.replace(/[^0-9a-f]/gi, "").slice(0, 8).toLowerCase();
  return `${numarCurat(numarComanda)}-${sufix}`;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** Telefonul, daca arata a numar: cifre, cel mult un `+` la inceput, 6-20 de cifre. */
export function telefonPentruPayu(t: string | null | undefined): string | null {
  const v = (t ?? "").replace(/[\s().-]/g, "");
  if (!/^\+?\d{6,20}$/.test(v)) return null;
  /* Numar romanesc fara prefix (07xxxxxxxx): PayU cere „+[prefix] [numar]”. */
  if (/^07\d{8}$/.test(v)) return `+40 ${v.slice(1)}`;
  if (/^40\d{9}$/.test(v)) return `+40 ${v.slice(2)}`;
  if (/^\+40\d{9}$/.test(v)) return `+40 ${v.slice(3)}`;
  return v;
}

/** Prenumele si numele, din „Nume complet” (primul cuvant e prenumele). */
export function numeleClientului(nume: string | null | undefined): { firstName?: string; lastName?: string } {
  const parti = (nume ?? "").trim().split(/\s+/).filter(Boolean);
  if (parti.length === 0) return {};
  if (parti.length === 1) return { firstName: parti[0].slice(0, 100) };
  return { firstName: parti[0].slice(0, 100), lastName: parti.slice(1).join(" ").slice(0, 100) };
}

export function corpulComenziiPayu(d: DateCerere): Record<string, unknown> {
  if (!Number.isSafeInteger(d.sumaBani) || d.sumaBani <= 0) throw new Error("Suma plății PayU trebuie să fie un număr întreg pozitiv de bani.");
  const numar = numarCurat(d.numarComanda);
  const magazin = d.numeMagazin.trim().slice(0, 200);
  const email = (d.client.email ?? "").trim();
  const telefon = telefonPentruPayu(d.client.telefon);

  const buyer: Record<string, string> = { language: "ro", ...numeleClientului(d.client.nume) };
  if (EMAIL.test(email) && email.length <= 255) buyer.email = email;
  if (telefon) buyer.phone = telefon;

  const titlu = `Comanda ${numar}`;
  return {
    notifyUrl: d.notifyUrl,
    continueUrl: d.continueUrl,
    customerIp: ipPentruPayu(d.ip),
    merchantPosId: d.posId,
    description: (magazin ? `${titlu} - ${magazin}` : titlu).slice(0, 4000),
    visibleDescription: titlu.slice(0, 80),
    currencyCode: MONEDA_PAYU,
    totalAmount: String(d.sumaBani),
    extOrderId: d.extOrderId,
    buyer,
    products: [{ name: titlu.slice(0, 255), unitPrice: String(d.sumaBani), quantity: "1" }],
  };
}
