/**
 * Un fragment citibil din raspunsul unei porti de plata (o pagina de eroare, un raspuns necitibil), pentru mesajul
 * catre comerciant si pentru jurnal: fara HTML, fara scripturi, cu entitatile HTML desfacute, scurt. Modul PUR.
 *
 * ⚠ ENTITATILE, MASURAT pe 07.12.2026 pe mediul de test ING WebPay: poarta Akamai din fata bancii a raspuns 503 cu o
 * pagina care scrie `Reference&#32;&#35;30&#46;dda0d517...`. Fara desfacere, comerciantul ar fi citit in caseta platii
 * si in pagina de configurare „Reference&#32;&#35;30&#46;...”; desfacut, ramane „Reference #30.dda0d517...”, adica
 * exact ce cere suportul bancii ca sa gaseasca cererea.
 *
 * ⚠ ORDINEA: etichetele se scot o data din HTML-ul primit, apoi entitatile se desfac, apoi etichetele se scot inca o
 * data (cele scrise cu entitati, `&lt;script&gt;`, abia acum sunt etichete), iar ce ramane din `<` si `>` se scoate la
 * urma. Asa nicio eticheta nu ajunge in mesaj, oriunde ar fi afisat. Entitatile se desfac o singura data: `&amp;#32;`
 * devine textul `&#32;`, nu un spatiu.
 */

const NUMITE: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

/** Caracterul unui cod; un cod de control, un surogat ori unul in afara Unicode devine spatiu. */
function caracter(cod: number): string {
  if (!Number.isInteger(cod) || cod < 0x20 || cod > 0x10ffff || (cod >= 0xd800 && cod <= 0xdfff)) return " ";
  return String.fromCodePoint(cod);
}

/** Entitatile HTML numerice (`&#46;`, `&#x2E;`) si cele numite uzuale (`&amp;`, `&lt;`...), desfacute o data. */
export function faraEntitatiHtml(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (intreg, zecimal?: string, hexa?: string, nume?: string) => {
    if (zecimal !== undefined) return caracter(Number(zecimal));
    if (hexa !== undefined) return caracter(parseInt(hexa, 16));
    return NUMITE[String(nume).toLowerCase()] ?? intreg;
  });
}

/** Scripturile si stilurile scoase cu tot cu continut, celelalte etichete facute spatii. */
function faraEtichete(text: string): string {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ");
}

/** Textul unui raspuns, pentru un mesaj: fara etichete, cu entitatile desfacute, cel mult `maxim` caractere. */
export function textDinRaspuns(corp: string, maxim = 300): string {
  return faraEtichete(faraEntitatiHtml(faraEtichete(String(corp ?? ""))))
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxim);
}
