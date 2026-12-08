import type { CookieBannerConfig } from "@/lib/cookie-consent";
import type { PaymentMethodEntry, PaymentMethodType } from "@/lib/payment-methods";
import { ETICHETA_TESTARE, PLAN_LABELS } from "@/lib/plans";
import { eTestareActiva } from "@/lib/abonament/forma";
import { TIPURI_POLITICI, politicaAreText } from "@/lib/storefront/policy-index";
import { formatPrice } from "@/lib/utils/format";
import type { IdSectiuneSetari } from "./setari-sectiuni";

/*
  Starea SALVATA a fiecarei sectiuni din Setari, intr-un rand: „TVA 21%, inclus în prețuri”. Se arata in lista
  sectiunilor, ca omul sa vada cum e pus magazinul fara sa deschida fiecare sectiune.

  Se socoteste pe SERVER (`settings/page.tsx`), din aceleasi date din care pagina isi umple formularele, deci
  spune ce e in baza, nu ce e scris intr-un camp nesalvat. Ramane la zi singur: fiecare salvare din Setari
  reimprospateaza pagina (`revalidatePath("/dashboard/settings")`), deci pagina primeste rezumatele noi.
  ⚠ O actiune noua care salveaza ceva aratat aici trebuie sa reimprospateze si ea pagina, altfel randul minte
  pana la reincarcare (asa era verificarea in doi pasi pana la 26.11.2026).

  ⚠ Fiecare rand spune numai ce se poate citi sigur din date. Unde n-avem ce spune fara sa ghicim (Facturare la
  un cont fara abonament), sectiunea ramane fara rezumat.
*/

export type RezumateSetari = Partial<Record<IdSectiuneSetari, string>>;

export interface DatePentruRezumate {
  numeCont: string | null;
  plan: string | null;
  planAnual: boolean;
  /** `plan_expires_at`: la un abonament platit, ziua urmatoarei plati (asa o arata si sectiunea Facturare). */
  urmatoareaPlata: string | null;
  /** Plata abonamentului a cazut (`payment_failed_at`). */
  plataRestanta: boolean;
  verificareInDoiPasi: boolean;
  /** Numele produsului unic, cand magazinul e „One Product Store”; altfel `null`. */
  produsUnic: string | null;
  unSingurProdus: boolean;
  domeniu: string | null;
  seo: { title?: string; description?: string };
  permalinkuri: { produs: string; magazin: string; brand: string };
  livrare: { pornita: boolean; gratuitDeLa: number | null };
  tva: { platitor: boolean; cota: number; inclus: boolean };
  plati: readonly PaymentMethodEntry[];
  smtp: { pornit: boolean; dePe: string };
  notificari: { comenziNoi: boolean; adresa: string };
  politici: Record<string, unknown>;
  banner: CookieBannerConfig;
  conturi: { pornite: boolean; obligatorii: boolean } | null;
  /** Echipa magazinului, pentru cine o vede: oamenii (fara proprietar), invitatiile care asteapta, rolurile proprii. */
  echipa?: { oameni: number; invitatii: number; roluriProprii: number } | null;
}

/* Numele scurte ale platilor: patru procesatori de card sunt, pentru cine citeste, tot „card”. */
const PLATA_PE_SCURT: Record<PaymentMethodType, string> = {
  cash_on_delivery: "ramburs",
  netopia: "card",
  stripe: "card",
  ipay: "card",
  revolut: "card",
  payu: "card",
  viva: "card",
  librapay: "card",
  ingwebpay: "card",
  egenius: "card",
  gpwebpay: "card",
  klarna: "Klarna",
  tbi: "rate tbi",
};

const POZITIE_BANNER: Record<CookieBannerConfig["position"], string> = {
  "bottom-bar": "bară jos",
  "bottom-left": "card stânga-jos",
  "bottom-right": "card dreapta-jos",
  center: "fereastră centrată",
};

const cuMajuscula = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** Ziua scrisa ca in sectiunea Facturare („12 decembrie 2026”), dupa ceasul Romaniei, oriunde ar rula serverul. */
function ziua(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("ro-RO", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Bucharest" });
}

export function rezumateSetari(d: DatePentruRezumate, acum: number = Date.now()): RezumateSetari {
  const platite = [...new Set(d.plati.filter((p) => p.enabled).map((p) => PLATA_PE_SCURT[p.type]))];
  /* Cate pagini de politici se arata in magazin. O politica fara text propriu NU e goala: o umple modelul generat;
     doar cea stinsa din sectiune dispare. Aceeasi regula ca in vitrina si in sitemap (`politicaAreText`). */
  const afisate = TIPURI_POLITICI.filter((p) => politicaAreText(d.politici, p.cheie)).length;
  const eAbonat = d.plan !== null && d.plan !== "free" && d.plan !== "trial";
  const ziuaPlatii = eAbonat && d.urmatoareaPlata ? ziua(d.urmatoareaPlata) : null;
  const facturare = !eAbonat ? null : d.plataRestanta ? "Plată restantă" : ziuaPlatii ? `Următoarea plată: ${ziuaPlatii}` : null;
  /* Testarea gratuita (readusa pe 08.12.2026) e tot `free`, cu data de sfarsit: se spune pe nume, cu ziua in care se
     incheie. N-are rezumat de facturare: nu s-a platit nimic. */
  const sfarsitTestare = !eAbonat && d.plan !== null && d.urmatoareaPlata
    && eTestareActiva({ plan: d.plan, plan_expires_at: d.urmatoareaPlata }, acum) ? ziua(d.urmatoareaPlata) : null;

  return {
    general: d.numeCont?.trim() || "Nume necompletat",
    plan: eAbonat
      ? `${PLAN_LABELS[d.plan as string] ?? d.plan}, plată ${d.planAnual ? "anuală" : "lunară"}`
      : sfarsitTestare ? `${ETICHETA_TESTARE}, până pe ${sfarsitTestare}` : "Fără abonament",
    ...(facturare ? { facturare } : {}),
    securitate: d.verificareInDoiPasi ? "Verificare în doi pași pornită" : "Verificare în doi pași oprită",
    "tip-magazin": d.unSingurProdus ? (d.produsUnic ? `Un singur produs: ${d.produsUnic}` : "Un singur produs") : "Magazin cu catalog",
    domeniu: d.domeniu?.trim() || "Fără domeniu propriu",
    seo: `Titlu ${d.seo.title?.trim() ? "propriu" : "automat"}, descriere ${d.seo.description?.trim() ? "proprie" : "automată"}`,
    permalinkuri: `/${d.permalinkuri.produs}, /${d.permalinkuri.magazin}, /${d.permalinkuri.brand}`,
    livrare: d.livrare.pornita
      ? `Pornită${d.livrare.gratuitDeLa && d.livrare.gratuitDeLa > 0 ? `, gratuită de la ${formatPrice(d.livrare.gratuitDeLa)}` : ""}`
      : "Oprită",
    taxe: d.tva.platitor ? `TVA ${d.tva.cota}%, ${d.tva.inclus ? "inclus în prețuri" : "adăugat la prețuri"}` : "Neplătitor de TVA",
    plati: platite.length > 0 ? cuMajuscula(platite.join(", ")) : "Nicio metodă pornită",
    email: d.smtp.pornit ? (d.smtp.dePe.trim() ? `De pe ${d.smtp.dePe.trim()}` : "SMTP propriu") : "Trimise prin Edinio",
    /* Doar adresa: „unde primesti vestea unei comenzi noi” o spune deja lamurirea sectiunii, iar randul e ingust. */
    notificari: d.notificari.comenziNoi ? (d.notificari.adresa.trim() || "Pornite") : "Oprite",
    ...(d.conturi ? { "conturi-clienti": d.conturi.pornite ? (d.conturi.obligatorii ? "Pornite, cerute la comandă" : "Pornite") : "Oprite" } : {}),
    ...(d.echipa
      ? {
          echipa: [
            d.echipa.oameni === 0 ? "Lucrezi singur" : d.echipa.oameni === 1 ? "Un om în echipă" : `${d.echipa.oameni} oameni în echipă`,
            ...(d.echipa.invitatii > 0 ? [d.echipa.invitatii === 1 ? "o invitație așteaptă" : `${d.echipa.invitatii} invitații așteaptă`] : []),
          ].join(", "),
          roluri: d.echipa.roluriProprii === 0 ? "Rolurile Edinio" : d.echipa.roluriProprii === 1 ? "Un rol propriu" : `${d.echipa.roluriProprii} roluri proprii`,
        }
      : {}),
    politici: `${afisate} din ${TIPURI_POLITICI.length} afișate`,
    cookies: d.banner.enabled ? `Pornit, ${POZITIE_BANNER[d.banner.position]}` : "Oprit",
  };
}
