/**
 * Pagina care trimite formularul semnat la GP webpay. Modul PUR (numai text). Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * GP webpay nu da o adresa de plata: browserul clientului trimite campurile semnate la `order.do` (HTTP API 2,
 * „se recomanda POST”). Pagina asta e formularul, cu campurile ascunse, care se trimite singur.
 *
 * ⚠ SE TRIMITE SINGURA NUMAI LA PRIMA DESCHIDERE. Serverul o da o singura data (randul platii se revendica in baza);
 * o redeschidere ajunge la ruta de intoarcere. In browser, doua cazuri ar arata pagina din nou fara server:
 *
 *   „inapoi” de pe pagina bancii       navigarea are felul `back_forward`
 *   pagina scoasa din cache-ul de       evenimentul `pageshow` cu `persisted`
 *   navigare (bfcache)
 *
 * In amandoua, pagina NU retrimite formularul (banca nu primeste a doua oara acelasi numar de plata: raspunde cu
 * eroare), ci duce clientul la ruta de intoarcere, care intreaba banca ce s-a intamplat. Asa clientul care apasa
 * „inapoi” nu e impins la loc pe pagina bancii si afla starea platii.
 *
 * ⚠ FORMULARUL PLEACA O SINGURA DATA din pagina asta: trimiterea automata si un clic pe buton (ori doua clicuri) ar
 * trimite acelasi numar de doua ori. A doua trimitere se opreste in browser; GPE ar respinge-o oricum (numar folosit).
 *
 * ⚠ FIECARE VALOARE SE ESCAPEAZA, desi toate sunt facute de noi din caractere cuminti (cifre, ASCII, base64): o
 * ghilimea scapata vreodata intr-o valoare ar rupe atributul si ar schimba ce se trimite.
 *
 * Textele le citeste CUMPARATORUL: fara diacritice.
 */

const ESCAPARI: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text sigur intr-un atribut HTML ori intre etichete. */
export function escapeazaHtmlGp(v: string): string {
  return v.replace(/[&<>"']/g, (ch) => ESCAPARI[ch]);
}

export type DatePaginaGp = {
  /** Adresa `order.do` (test ori real). */
  actiune: string;
  /** Campurile, in ordinea in care se trimit, cu `DIGEST` la coada. */
  campuri: readonly (readonly [string, string])[];
  /** Ruta de intoarcere a platii: unde merge clientul care revine pe pagina asta. */
  intoarcere: string;
};

/** Capul comun al paginilor de aici, cu stilul lor. */
const CAP = `<meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <meta name="referrer" content="strict-origin-when-cross-origin">
    <title>Plata cu cardul</title>
    <style>
      html, body { height: 100%; margin: 0; }
      body { display: flex; align-items: center; justify-content: center; background: #f6f7f9; color: #1f2933;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
      main { width: 100%; max-width: 380px; margin: 24px; padding: 32px 24px; background: #fff; border: 1px solid #e3e6ea;
        border-radius: 16px; text-align: center; box-sizing: border-box; }
      h1 { margin: 0 0 8px; font-size: 20px; }
      p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #52606d; }
      button, .buton { display: block; width: 100%; padding: 14px 16px; border: 0; border-radius: 12px; background: #1f2933;
        color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; text-decoration: none; box-sizing: border-box; }
    </style>`;

export function paginaFormularuluiGp(p: DatePaginaGp): string {
  const ascunse = p.campuri
    .map(([nume, valoare]) => `<input type="hidden" name="${escapeazaHtmlGp(nume)}" value="${escapeazaHtmlGp(valoare)}">`)
    .join("\n        ");
  return `<!doctype html>
<html lang="ro">
  <head>
    ${CAP}
  </head>
  <body>
    <main>
      <h1>Plata cu cardul</h1>
      <p>Te trimitem catre pagina securizata de plata a bancii. Daca nu se intampla nimic in cateva secunde, apasa butonul.</p>
      <form id="PaymentForm" method="post" action="${escapeazaHtmlGp(p.actiune)}" accept-charset="UTF-8" data-intoarcere="${escapeazaHtmlGp(p.intoarcere)}">
        ${ascunse}
        <button type="submit">Continua catre plata</button>
      </form>
    </main>
    <script>
      (function () {
        var f = document.getElementById("PaymentForm");
        var inapoi = f.getAttribute("data-intoarcere");
        var trimis = false;
        var laIntoarcere = function () { window.location.replace(inapoi); };
        window.addEventListener("pageshow", function (e) { if (e.persisted) laIntoarcere(); });
        f.addEventListener("submit", function (e) { if (trimis) { e.preventDefault(); return; } trimis = true; });
        var nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
        if (nav && nav.type === "back_forward") { laIntoarcere(); return; }
        trimis = true;
        f.submit();
      })();
    </script>
  </body>
</html>
`;
}

/**
 * Pagina aratata cand baza nu raspunde la deschiderea formularului (randul platii ori magazinul nu s-au putut citi):
 * omul o poate redeschide. Fara formular si fara nicio afirmatie despre plata. Nimic nu s-a scris, deci redeschiderea
 * e aceeasi plata, iar formularul se da tot o singura data.
 */
export function paginaFormularuluiIndisponibila(adresaFormularului: string): string {
  return `<!doctype html>
<html lang="ro">
  <head>
    ${CAP}
  </head>
  <body>
    <main>
      <h1>Plata cu cardul</h1>
      <p>Nu am putut pregati pagina de plata. Incearca din nou peste cateva momente.</p>
      <a class="buton" href="${escapeazaHtmlGp(adresaFormularului)}">Incearca din nou</a>
    </main>
  </body>
</html>
`;
}
