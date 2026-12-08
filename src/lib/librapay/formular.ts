/**
 * Pagina care trimite formularul semnat la LibraPay. Modul PUR (numai text).
 *
 * LibraPay nu da o adresa de plata: cere un formular trimis prin POST din browserul clientului (manualul, capitolul
 * II). Pagina asta e formularul din manual, cu campurile ascunse, care se trimite singur.
 *
 * Campurile sunt cele zece din formularul manualului, in ordinea lui. (Bibliotecile neoficiale mai trimit si
 * `STRING`, sirul semnat; manualul nu il cere, deci nu pleaca: ar purta in pagina numele, adresa si e-mailul
 * comerciantului fara niciun folos.)
 *
 * ⚠ FIECARE VALOARE SE ESCAPEAZA, desi toate sunt facute de noi din caractere cuminti (cifre, ASCII, base64): o
 * ghilimea scapata vreodata intr-o valoare ar rupe atributul si ar schimba ce se trimite.
 *
 * ⚠ LA INTOARCEREA CU „INAPOI” NU SE MAI TRIMITE SINGUR. Altfel, clientul care apasa „inapoi” pe pagina LibraPay ar fi
 * impins la loc de fiecare data si n-ar mai putea iesi. Atunci ramane butonul si legatura spre comanda.
 *
 * Textele le citeste CUMPARATORUL: fara diacritice.
 */

const ESCAPARI: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text sigur intr-un atribut HTML ori intre etichete. */
export function escapeazaHtml(v: string): string {
  return v.replace(/[&<>"']/g, (ch) => ESCAPARI[ch]);
}

export type DatePagina = {
  /** Adresa `pay_auth.php` (test ori real). */
  actiune: string;
  /** Campurile, in ordinea in care se trimit. */
  campuri: readonly (readonly [string, string])[];
  /** Unde merge clientul daca se razgandeste (pagina comenzii). */
  inapoi: string | null;
};

export function paginaFormularului(p: DatePagina): string {
  const ascunse = p.campuri
    .map(([nume, valoare]) => `<input type="hidden" name="${escapeazaHtml(nume)}" value="${escapeazaHtml(valoare)}">`)
    .join("\n      ");
  const inapoi = p.inapoi ? `\n      <p class="inapoi"><a href="${escapeazaHtml(p.inapoi)}">Inapoi la comanda</a></p>` : "";
  return `<!doctype html>
<html lang="ro">
  <head>
    <meta charset="utf-8">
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
      button { width: 100%; padding: 14px 16px; border: 0; border-radius: 12px; background: #1f2933; color: #fff;
        font-size: 15px; font-weight: 600; cursor: pointer; }
      .inapoi { margin: 16px 0 0; }
      .inapoi a { color: #52606d; }
    </style>
  </head>
  <body>
    <main>
      <h1>Plata cu cardul</h1>
      <p>Te trimitem catre pagina securizata LibraPay. Daca nu se intampla nimic in cateva secunde, apasa butonul.</p>
      <form id="PaymentForm" name="PaymentForm" method="post" action="${escapeazaHtml(p.actiune)}" accept-charset="UTF-8">
      ${ascunse}
      <button type="submit">Continua catre plata</button>
      </form>${inapoi}
    </main>
    <script>
      (function () {
        var nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
        if (nav && nav.type === "back_forward") return;
        document.getElementById("PaymentForm").submit();
      })();
    </script>
  </body>
</html>
`;
}
