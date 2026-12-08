/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: ce arata pagina-punte se hotaraste aici, ca sa poata fi RULAT in probe,
 * cu baza din memorie si cu banca inlocuita la nivel de `fetch` (`punte.test.ts`). Ruta `/api/egenius/plata/<plata>` e
 * numai poarta: id-ul din cale, clientul de SISTEM si raspunsul.
 *
 * ═══ DE CE EXISTA O PAGINA-PUNTE ═══
 *
 * Banca nu da o adresa a paginii de plata. Clientul ajunge acolo prin biblioteca ei de JavaScript (referinta „Checkout
 * SDK”): `Checkout.configure({ session: { id } })`, apoi `Checkout.showPaymentPage()`. Pagina asta o incarca, ii da
 * sesiunea platii si porneste plata. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ═══ PAGINA SE HOTARASTE LA FIECARE DESCHIDERE, din starea de ACUM ═══
 *
 * E ultima poarta dinaintea paginii bancii si se poate redeschide oricand (din istoricul browserului, cu „inapoi”).
 * De aceea reia tot ce cere pornirea cand refoloseste o plata deschisa (`pornestePlataEgenius`): randul e inca deschis
 * si pagina lui mai traieste, pagina bancii n-a spus deja „reusit”, comanda e tot neplatita, neanulata, cu aceeasi
 * metoda si aceeasi suma, iar magazinul are tot datele cu care plata se poate intreba la banca. Altfel omul e trimis
 * la ruta de intoarcere, care INTREABA banca si hotaraste unde merge.
 *
 * ⚠ O PAGINA REDESCHISA INTREABA INTAI BANCA. Daca plata nu e proaspat pornita (mai veche de un minut) ori are ceva
 * in curs la banca, clientul poate sa fi fost deja pe pagina bancii: poate a platit si a inchis fereastra inainte sa
 * se intoarca. Se intreaba banca si se aplica raspunsul; pagina se mai deschide numai daca plata a ramas deschisa.
 * La prima deschidere (imediat dupa pornire) nu se intreaba nimic: nimeni n-a apucat sa plateasca.
 *
 * ⚠ CAND BANCA NU RASPUNDE la intrebarea asta, pagina se deschide totusi (aceeasi regula ca la refolosirea din
 * pornire): e ACEEASI sesiune, nu o plata noua. Un raspuns care se contrazice ori un refuz nu o deschid.
 *
 * ═══ CE FACE PAGINA IN BROWSER ═══
 *
 *   - isi defineste functiile INAINTEA scriptului bancii, care le cheama dupa nume (`data-error`, `data-cancel`,
 *     `data-timeout`): la oricare, omul e trimis la ruta noastra de intoarcere, cu un semnal care intra numai in
 *     istoric (semnalele din browser nu sunt dovada);
 *   - porneste plata singura NUMAI la o deschidere obisnuita. La intoarcerea cu „inapoi” de pe pagina bancii nu mai
 *     porneste singura (altfel omul ar fi impins la loc de fiecare data si n-ar mai putea iesi): ramane butonul;
 *   - la fel cand browserul o scoate din memoria lui la „inapoi” (fara sa o mai ceara serverului): butonul o
 *     reincarca, deci serverul hotaraste din nou;
 *   - daca adresa a venit cu un fragment (`#...`), nu noi l-am pus: banca a adus omul inapoi aici. Se asteapta putin
 *     functiile bibliotecii, apoi omul merge la ruta de intoarcere;
 *   - daca scriptul bancii nu se incarca ori pagina ei nu se deschide, raman un buton de reincercare si legatura
 *     inapoi la comanda.
 *
 * ⚠ FARA `data-complete`. Referinta il leaga de un alt fel de integrare, iar la noi intoarcerea o face `returnUrl`;
 * un atribut in plus cu urmari nemasurate nu se pune.
 *
 * Textele le citeste CUMPARATORUL: fara diacritice.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { EGENIUS_SCRIPT_PLATA, citesteConfigEgenius, egeniusPoateChema } from "./config";
import { SESIUNE_EGENIUS_VALIDA, inBani } from "./stari";
import {
  adresaIntoarcerii, adresaPuntii, configPotrivita, intreabaSiAplicaEgenius, paginaBanciiSePoateDeschide, succesulPaginiiTine,
  type RandPlata,
} from "./server";

type Admin = SupabaseClient<Database>;

const ACTIUNE = "egenius/punte";

/** O plata mai veche de atat nu e „proaspat pornita”: clientul poate sa fi fost deja pe pagina bancii. */
export const PUNTE_INTREABA_DUPA_MS = 60_000;

/** Cel mult atat are `resultIndicator` (acelasi plafon ca la compararea lui, `indicatorulSePotriveste`). */
const INDICATOR_MAXIM = 128;

const ESCAPARI: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text sigur intr-un atribut HTML ori intre etichete. */
function escapeazaHtml(v: string): string {
  return v.replace(/[&<>"']/g, (ch) => ESCAPARI[ch]);
}

/** Un sir pus intr-un script din pagina: literal JavaScript, fara nicio paranteza unghiulara (nu poate inchide eticheta). */
function literalInScript(v: string): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

const STIL = `
      html, body { height: 100%; margin: 0; }
      body { display: flex; align-items: center; justify-content: center; background: #f6f7f9; color: #1f2933;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
      main { width: 100%; max-width: 380px; margin: 24px; padding: 32px 24px; background: #fff; border: 1px solid #e3e6ea;
        border-radius: 16px; text-align: center; box-sizing: border-box; }
      h1 { margin: 0 0 8px; font-size: 20px; }
      p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #52606d; }
      button, .buton { display: block; width: 100%; padding: 14px 16px; border: 0; border-radius: 12px; background: #1f2933;
        color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; text-decoration: none; box-sizing: border-box; }
      button[hidden] { display: none; }
      .inapoi { margin: 16px 0 0; }
      .inapoi a { color: #52606d; }`;

const CAP = `<meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <meta name="referrer" content="strict-origin-when-cross-origin">
    <title>Plata cu cardul</title>`;

export type DatePunte = {
  /** Sesiunea platii la banca (`session.id`). Trebuie sa aiba forma `SESIUNE_EGENIUS_VALIDA`. */
  sesiune: string;
  /** Ruta noastra de intoarcere a platii, fara parametri. */
  intoarcere: string;
};

/**
 * Pagina-punte. Arunca la o sesiune cu alta forma decat cea asteptata: sirul intra intr-un script din pagina, deci nu
 * se pune niciodata unul neverificat (cine cheama verifica intai si trimite omul la intoarcere).
 */
export function paginaPuntiiEgenius(p: DatePunte): string {
  if (!SESIUNE_EGENIUS_VALIDA.test(p.sesiune)) throw new Error("Sesiunea platii nu are forma asteptata.");
  const renuntare = `${p.intoarcere}?semnal=renuntare`;
  return `<!doctype html>
<html lang="ro">
  <head>
    ${CAP}
    <style>${STIL}
    </style>
  </head>
  <body>
    <main>
      <h1>Plata cu cardul</h1>
      <p id="mesaj">Te trimitem catre pagina securizata de plata a UniCredit Bank.</p>
      <button type="button" id="continua" hidden>Continua catre plata</button>
      <noscript><p>Plata cu cardul are nevoie de JavaScript. Porneste-l in browser si reincarca pagina.</p></noscript>
      <p class="inapoi"><a href="${escapeazaHtml(renuntare)}">Inapoi la comanda</a></p>
    </main>
    <script>
      (function () {
        var INTOARCERE = ${literalInScript(p.intoarcere)};
        var SESIUNE = ${literalInScript(p.sesiune)};
        var NEINCARCATA = "Pagina de plata a bancii nu s-a putut incarca. Verifica legatura la internet si incearca din nou.";
        var mesaj = document.getElementById("mesaj");
        var buton = document.getElementById("continua");
        var nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
        var revenit = !!(nav && nav.type === "back_forward");
        var adusInapoi = window.location.hash.length > 1;
        var incarcat = false;
        var pornit = false;
        var plecat = false;

        function inapoi(semnal, cauza) {
          if (plecat) return;
          plecat = true;
          var adresa = INTOARCERE;
          if (semnal) {
            adresa += "?semnal=" + semnal;
            if (typeof cauza === "string" && /^[A-Z_]{1,40}$/.test(cauza)) adresa += "&cauza=" + cauza;
          }
          window.location.replace(adresa);
        }
        function arata(text, peButon) {
          mesaj.textContent = text;
          buton.textContent = peButon;
          buton.hidden = false;
        }
        function porneste() {
          if (pornit || plecat) return;
          if (!incarcat || !window.Checkout) { arata(NEINCARCATA, "Incearca din nou"); return; }
          pornit = true;
          try {
            window.Checkout.configure({ session: { id: SESIUNE } });
            window.Checkout.showPaymentPage();
          } catch (e) {
            inapoi("eroare", "");
          }
        }

        window.egeniusEroare = function (eroare) { inapoi("eroare", eroare ? eroare.cause : ""); };
        window.egeniusRenuntare = function () { inapoi("renuntare", ""); };
        window.egeniusTimp = function () { inapoi("timp", ""); };
        window.egeniusIncarcat = function () {
          incarcat = true;
          if (adusInapoi) { window.setTimeout(function () { inapoi("", ""); }, 1500); return; }
          if (revenit) { arata("Apasa butonul ca sa mergi din nou pe pagina de plata a bancii.", "Continua catre plata"); return; }
          porneste();
        };
        window.egeniusNeincarcat = function () {
          if (adusInapoi) { inapoi("", ""); return; }
          arata(NEINCARCATA, "Incearca din nou");
        };

        buton.addEventListener("click", function () {
          if (incarcat && !pornit) { porneste(); return; }
          window.location.reload();
        });
        window.addEventListener("pageshow", function (e) {
          if (e.persisted && !plecat) arata("Apasa butonul ca sa mergi din nou pe pagina de plata a bancii.", "Continua catre plata");
        });
        window.setTimeout(function () {
          if (plecat) return;
          if (!incarcat) { arata(NEINCARCATA, "Incearca din nou"); return; }
          if (pornit) arata("Pagina bancii se deschide mai greu decat de obicei. Daca nu apare, apasa butonul.", "Incearca din nou");
        }, 15000);
      })();
    </script>
    <script src="${escapeazaHtml(EGENIUS_SCRIPT_PLATA)}" data-error="egeniusEroare" data-cancel="egeniusRenuntare" data-timeout="egeniusTimp" onload="egeniusIncarcat()" onerror="egeniusNeincarcat()"></script>
  </body>
</html>
`;
}

/** Pagina aratata cand baza nu raspunde: omul poate reincarca. Fara scriptul bancii si fara nicio afirmatie despre plata. */
export function paginaPuntiiIndisponibile(punte: string): string {
  return `<!doctype html>
<html lang="ro">
  <head>
    ${CAP}
    <style>${STIL}
    </style>
  </head>
  <body>
    <main>
      <h1>Plata cu cardul</h1>
      <p>Nu am putut pregati pagina de plata. Incearca din nou peste cateva momente.</p>
      <a class="buton" href="${escapeazaHtml(punte)}">Incearca din nou</a>
    </main>
  </body>
</html>
`;
}

/**
 * Ruta de intoarcere, cu `resultIndicator` daca cererea l-a adus. Pagina-punte n-are niciodata parametri de la noi:
 * o cerere care ii aduce e a cuiva intors de la banca pe alt drum decat cel asteptat, deci merge la intoarcere, unde
 * indicatorul se compara numai (nu dovedeste nimic).
 */
export function adresaIntoarceriiDinPunte(idPlata: string, indicator: string | null): string {
  const adresa = adresaIntoarcerii(idPlata);
  if (!indicator || indicator.length > INDICATOR_MAXIM) return adresa;
  return `${adresa}?resultIndicator=${encodeURIComponent(indicator)}`;
}

export type RaspunsPunte =
  /** Pagina-punte, cu scriptul bancii si sesiunea platii. */
  | { fel: "pagina"; html: string }
  /** Omul merge la ruta noastra de intoarcere a platii, care intreaba banca si hotaraste. */
  | { fel: "intoarcere"; adresa: string }
  /** Baza n-a raspuns: o pagina cu „incearca din nou” (raspuns 503). */
  | { fel: "indisponibila"; html: string }
  /** Plata nu exista: acasa. */
  | { fel: "acasa" };

/** Randul platii mai ingaduie deschiderea paginii bancii? (Starea, comanda, viata paginii si sesiunea, „reusit”-ul paginii.) */
function randulSeDeschide(plata: RandPlata, acum: number): plata is RandPlata & { order_id: string; sesiune_id: string } {
  return (plata.stare === "trimisa" || plata.stare === "in_curs")
    && !!plata.order_id
    && paginaBanciiSePoateDeschide(plata, acum)
    && !succesulPaginiiTine(plata, acum);
}

/**
 * Ce primeste clientul care deschide pagina-punte a unei plati (vezi capul fisierului).
 *
 * `cuParametri` = cererea a venit cu un sir de interogare; `indicator` = `resultIndicator` din el, daca are.
 */
export async function ceArataPunteaEgenius(
  admin: Admin,
  idPlata: string,
  cerere: { cuParametri: boolean; indicator: string | null },
  acum = Date.now(),
): Promise<RaspunsPunte> {
  if (cerere.cuParametri) return { fel: "intoarcere", adresa: adresaIntoarceriiDinPunte(idPlata, cerere.indicator) };

  const indisponibila = (): RaspunsPunte => ({ fel: "indisponibila", html: paginaPuntiiIndisponibile(adresaPuntii(idPlata)) });
  const { data: rand, error: eP } = await admin.from("egenius_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP) {
    await logError({ action: ACTIUNE, message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "error" });
    return indisponibila();
  }
  if (!rand) return { fel: "acasa" };
  const plata = rand as RandPlata;
  const inapoi: RaspunsPunte = { fel: "intoarcere", adresa: adresaIntoarcerii(plata.id) };
  if (!randulSeDeschide(plata, acum)) return inapoi;
  const sesiune = plata.sesiune_id;
  if (!SESIUNE_EGENIUS_VALIDA.test(sesiune)) {
    await logError({ action: ACTIUNE, message: "sesiunea pastrata pe plata nu are forma asteptata; pagina de plata nu se deschide", details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return inapoi;
  }

  const [{ data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("orders").select("id, total, status, payment_status, payment_method").eq("id", plata.order_id).maybeSingle(),
    admin.from("store_settings").select("egenius_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  if (eO || eS) {
    await logError({ action: ACTIUNE, message: `citire picata: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return indisponibila();
  }
  /* Comanda de ACUM mai cere plata asta? Aceleasi conditii ca la pornire. */
  if (!order) return inapoi;
  if (order.payment_status === "paid" || order.payment_status === "refunded") return inapoi;
  if (order.status === "cancelled" || order.status === "refunded") return inapoi;
  if (order.payment_method !== "egenius") return inapoi;
  if (inBani(order.total) !== Number(plata.suma_bani)) return inapoi;
  /* Magazinul de ACUM mai poate afla soarta platii? O plata facuta pe o pagina pe care n-o putem intreba ramane neconfirmata. */
  const raw = st?.egenius_config ?? null;
  if (!egeniusPoateChema(raw)) return inapoi;
  const cfg = citesteConfigEgenius(raw);
  if (!configPotrivita(cfg, plata) || plata.operatie !== cfg.operatie) return inapoi;

  if (plata.stare === "in_curs" || acum - Date.parse(plata.created_at) > PUNTE_INTREABA_DUPA_MS) {
    const r = await intreabaSiAplicaEgenius(admin, cfg, plata, "pornire");
    if (r.fel === "aplicata") {
      if (r.stare !== "trimisa" && r.stare !== "in_curs") return inapoi;
    } else if (r.fel === "reincearca") {
      /*
       * Banca ori baza n-au raspuns, ori randul a aflat altceva cat asteptam (alt cititor a scris intre timp): se
       * judeca randul de ACUM. Daca e tot deschis, pagina se deschide (aceeasi sesiune, vezi capul fisierului).
       */
      const { data: proaspat, error: eR } = await admin.from("egenius_plati").select("*").eq("id", plata.id).maybeSingle();
      if (eR) {
        await logError({ action: ACTIUNE, message: `plata nu s-a putut reciti: ${eR.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
        return indisponibila();
      }
      if (!proaspat || !randulSeDeschide(proaspat as RandPlata, acum)) return inapoi;
    } else {
      /* Un raspuns care se contrazice (bani posibili), un refuz, ori o plata care nu se mai poate intreba. */
      return inapoi;
    }
  }
  return { fel: "pagina", html: paginaPuntiiEgenius({ sesiune, intoarcere: adresaIntoarcerii(plata.id) }) };
}
