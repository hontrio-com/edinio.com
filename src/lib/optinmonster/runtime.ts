/**
 * OptinMonster in pagina magazinului: incarcarea scriptului lor, datele pentru reguli si texte, repornirea
 * la schimbarea paginii si oprirea.
 *
 * ═══ CE E DOCUMENTAT SI CE NU ═══
 *
 * Documentat (optinmonster.com/docs, citit pe 12.12.2026):
 *   - codul de instalare: un `<script>` cu `data-user` si `data-account`, pus in `<head>`;
 *   - obiectul global `om<cont>_<utilizator>` si `reset()` pe el, pentru site-urile care schimba pagina
 *     fara reincarcare („single page applications”, cu exemplu pentru Next.js);
 *   - evenimentele pe `document`: `om.Dtr.init` (cu `Dtr.setCustomVariable`, pentru Smart Tags) si
 *     `om.Campaign.startShow`;
 *   - scoaterea unei campanii: la `om.Campaign.startShow`, se scoate din pagina `#om-<id>-holder`;
 *   - locul unei campanii inline: `<div id="om-<id>-holder"></div>`.
 *
 * Nedocumentat, citit in scriptul lor (13.12.2026) si folosit numai daca exista; altfel se merge pe calea
 * documentata:
 *   - `window.om<id campanie>` si `window._omapp.campaigns`, cu `reset()`, `holder` si `primary` pe fiecare
 *     campanie: reporneste O campanie. Il chemam cand locul unei campanii inline apare in pagina dupa ce
 *     campaniile au pornit deja; fara el, se face `reset()` general;
 *   - la un test A/B, scriptul lor REDENUMESTE locul: din `om-<campania de baza>-holder` in
 *     `om-<varianta>-holder`. De aceea locul unui bloc se cauta dupa invelisul lui, nu dupa id.
 *
 * ⚠ SCRIPTUL NU SE POATE SCOATE DIN PAGINA odata incarcat. „Oprit” inseamna: nicio campanie noua nu mai
 * apare (locul ei se scoate la `startShow`, calea documentata) si ce era pe ecran dispare.
 *
 * ⚠ NUMERELE CONTULUI ajung in atributele scriptului si in numele unei variabile globale: se primesc numai
 * cifre (`idValid`), a doua oara aici, desi serverul le-a verificat deja.
 *
 * Numai in browser. Fara `server-only` si fara importuri de server.
 */

import { SCRIPT_OPTINMONSTER, campanieValida, idValid, numeleGlobal } from "./config";
import {
  NUME_REGULI, cosulDinStocare, felulPaginii, produsulDinPagina, valoriPentruReguli, valoriPentruTexte,
  type PrefixePagini, type StarePagina,
} from "./date-pagina";
import { ATRIBUT_INLINE, SEMNAL_LOC } from "./semnale";

export type OptiuniOptinMonster = {
  cont: string;
  utilizator: string;
  slug: string;
  prefixe: PrefixePagini;
};

type ObiectOM = { reset?: () => void };
type DtrOM = { setCustomVariable?: (cheie: string, valoare: string) => void };
type CampanieOM = { id?: unknown; primary?: unknown; reset?: () => void; holder?: unknown; Dtr?: DtrOM | null };
type FereastraOM = Window & Record<string, unknown> & { edinio?: Record<string, unknown> };

const ID_SCRIPT = "edinio-optinmonster";
/** Cat se asteapta dupa schimbarea paginii pana la `reset()`: continutul paginii noi sa fie deja in DOM. */
const PAUZA_RESET_MS = 120;
/** Cat se asteapta dupa aparitia unui loc de campanie: o repornire generala pornita in acelasi timp il prinde ea. */
const PAUZA_LOC_MS = PAUZA_RESET_MS + 80;

let optiuni: OptiuniOptinMonster | null = null;
let permis = false;
let ascultatoriPusi = false;
let datePublicate = false;
let ceasReset: ReturnType<typeof setTimeout> | null = null;
/** Cand s-a facut ultima repornire generala (`performance.now()`), ca un loc aparut inaintea ei sa nu mai ceara una. */
let resetLa = -1;

function fereastra(): FereastraOM {
  return window as unknown as FereastraOM;
}

function stocare(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Starea paginii, citita in clipa asta. */
function stareaPaginii(): StarePagina {
  const o = optiuni;
  return {
    fel: felulPaginii(window.location.pathname, o?.prefixe),
    cos: o ? cosulDinStocare(o.slug, stocare()) : { produse: 0, valoare: 0 },
    produs: produsulDinPagina(document),
  };
}

/**
 * `window.edinio.<nume>`, pentru regula „JavaScript Variable”. Fiecare valoare e un getter: OptinMonster o
 * citeste cand verifica regula, deci cosul e cel de ACUM, nu cel de la incarcarea paginii.
 */
function publicaDatele(): void {
  if (datePublicate) return;
  datePublicate = true;
  const w = fereastra();
  const tinta = (w.edinio && typeof w.edinio === "object" ? w.edinio : {}) as Record<string, unknown>;
  for (const nume of NUME_REGULI) {
    try {
      Object.defineProperty(tinta, nume, {
        configurable: true,
        enumerable: true,
        get: () => valoriPentruReguli(stareaPaginii())[nume] ?? "",
      });
    } catch {
      /* o proprietate deja inghetata de altcineva: ramane cum e */
    }
  }
  w.edinio = tinta;
}

function puneVariabilele(dtr: DtrOM | null | undefined): void {
  if (!dtr || typeof dtr.setCustomVariable !== "function") return;
  const valori = valoriPentruTexte(stareaPaginii());
  for (const [cheie, valoare] of Object.entries(valori)) {
    try {
      dtr.setCustomVariable(cheie, valoare);
    } catch {
      /* o versiune a scriptului care nu mai primeste variabile: campania apare fara ele */
    }
  }
}

function loculCampaniei(id: unknown): HTMLElement | null {
  return campanieValida(id) ? document.getElementById(`om-${id}-holder`) : null;
}

/**
 * Locurile campaniilor din blocurile paginii, puse la loc dupa o oprire. Invelisul blocului ramane in pagina
 * (e al lui React) si poarta identificatorul campaniei; locul dinauntru e al nostru si al scriptului lor.
 */
function refaLocurile(): void {
  for (const invelis of Array.from(document.querySelectorAll(`[${ATRIBUT_INLINE}]`))) {
    const id = invelis.getAttribute(ATRIBUT_INLINE);
    /* Un invelis care mai are ceva inauntru isi are locul (poate redenumit de un test A/B): ramane cum e. */
    if (!campanieValida(id) || invelis.firstElementChild || document.getElementById(`om-${id}-holder`)) continue;
    const loc = document.createElement("div");
    loc.id = `om-${id}-holder`;
    invelis.replaceChildren(loc);
  }
}

function laDtr(e: Event): void {
  if (!permis) return;
  puneVariabilele((e as CustomEvent<{ Dtr?: DtrOM }>).detail?.Dtr);
}

function laStartShow(e: Event): void {
  const campanie = (e as CustomEvent<{ Campaign?: CampanieOM }>).detail?.Campaign;
  if (!permis) {
    /* Calea documentata de a nu arata o campanie: locul ei iese din pagina inainte sa fie desenata. */
    loculCampaniei(campanie?.id)?.remove();
    return;
  }
  /* Valorile din texte, aduse la zi chiar inainte de desenare: cosul s-a putut schimba de la pornire. */
  puneVariabilele(campanie?.Dtr);
}

function laLoc(e: Event): void {
  const id = (e as CustomEvent<unknown>).detail;
  if (typeof id === "string") loculCampanieiAAparut(id);
}

function puneAscultatorii(): void {
  if (ascultatoriPusi) return;
  ascultatoriPusi = true;
  document.addEventListener("om.Dtr.init", laDtr);
  document.addEventListener("om.Campaign.startShow", laStartShow);
  window.addEventListener(SEMNAL_LOC, laLoc);
}

function obiectul(): ObiectOM | null {
  if (!optiuni) return null;
  const o = fereastra()[numeleGlobal(optiuni.cont, optiuni.utilizator)];
  return o && typeof o === "object" ? (o as ObiectOM) : null;
}

function incarcaScriptul(): void {
  const o = optiuni;
  if (!o || !permis || document.getElementById(ID_SCRIPT)) return;
  /* Exact codul lor de instalare: un script in `<head>`, cu numerele in `data-user` si `data-account`. */
  const s = document.createElement("script");
  s.id = ID_SCRIPT;
  s.type = "text/javascript";
  s.src = SCRIPT_OPTINMONSTER;
  s.async = true;
  s.dataset.user = o.utilizator;
  s.dataset.account = o.cont;
  document.head.appendChild(s);
}

/** Dupa ce pagina s-a incarcat si browserul are timp: ferestrele pot astepta, prima afisare a paginii nu. */
function candELiber(lucru: () => void): void {
  const pornit = () => {
    const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === "function") w.requestIdleCallback(lucru, { timeout: 3000 });
    else setTimeout(lucru, 800);
  };
  if (document.readyState === "complete") pornit();
  else window.addEventListener("load", pornit, { once: true });
}

/**
 * Porneste OptinMonster pe pagina: publica datele, pune ascultatorii si incarca scriptul cand browserul e
 * liber. Se poate chema de mai multe ori; scriptul se incarca o singura data pe document.
 */
export function pornesteOptinMonster(o: OptiuniOptinMonster): void {
  if (typeof window === "undefined") return;
  if (!idValid(o.cont) || !idValid(o.utilizator)) return;
  const eraOprit = !permis;
  optiuni = o;
  permis = true;
  publicaDatele();
  puneAscultatorii();
  if (document.getElementById(ID_SCRIPT)) {
    /* Repornit in acelasi document (acord dat din nou): locurile se pun la loc, campaniile se reiau. */
    if (eraOprit) {
      refaLocurile();
      paginaSchimbata();
    }
    return;
  }
  candELiber(incarcaScriptul);
}

/**
 * Opreste OptinMonster pe documentul asta: nicio campanie noua nu mai apare, iar ce era pe ecran dispare.
 * Chemat cand vizitatorul isi retrage acordul sau intra in zona de cont fara reincarcare.
 */
export function opresteOptinMonster(): void {
  if (typeof window === "undefined") return;
  permis = false;
  if (ceasReset) {
    clearTimeout(ceasReset);
    ceasReset = null;
  }
  if (!document.getElementById(ID_SCRIPT)) return;
  for (const loc of Array.from(document.querySelectorAll('[id^="om-"][id$="-holder"]'))) loc.remove();
  /* Clasele puse de o fereastra deschisa: fara ele pagina ramanea blocata la derulare sub o fereastra scoasa. */
  document.documentElement.classList.remove("om-position-popup");
  document.body.classList.remove("om-effect-overlay");
  /* Continutul ascuns de o campanie cu blocare („content lock”) se vede din nou. */
  for (const el of Array.from(document.querySelectorAll(".om-content-lock"))) el.classList.remove("om-content-lock");
}

/**
 * Pagina s-a schimbat fara reincarcare: campaniile se reiau pentru adresa noua (`reset()`, documentat
 * pentru site-urile de tip SPA). Mai multe chemari apropiate fac o singura repornire.
 */
export function paginaSchimbata(): void {
  if (typeof window === "undefined" || !permis) return;
  if (ceasReset) clearTimeout(ceasReset);
  ceasReset = setTimeout(() => {
    ceasReset = null;
    if (!permis) return;
    const om = obiectul();
    if (!om || typeof om.reset !== "function") return;
    resetLa = performance.now();
    try {
      om.reset();
    } catch {
      /* scriptul lor a aruncat la repornire: pagina merge mai departe fara campanii */
    }
  }, PAUZA_RESET_MS);
}

/**
 * Campania care deseneaza in locul cu acest identificator. `null` = scriptul lor nu are o asemenea campanie
 * pe pagina (oprita, nepublicata pe domeniul asta, inca pe drum); `undefined` = nu se poate afla.
 */
function campaniaLocului(id: string): CampanieOM | null | undefined {
  const w = fereastra();
  const directa = w[`om${id}`];
  if (directa && typeof directa === "object") return directa as CampanieOM;
  const toate = (w._omapp as { campaigns?: unknown } | undefined)?.campaigns;
  if (!toate || typeof toate !== "object") return undefined;
  for (const c of Object.values(toate as Record<string, unknown>)) {
    if (!c || typeof c !== "object") continue;
    const campanie = c as CampanieOM;
    /* La un test A/B, campania servita e o varianta: locul poarta identificatorul celei de baza (`primary`). */
    if (campanie.id === id || campanie.primary === id) return campanie;
  }
  return null;
}

/**
 * Locul unei campanii inline a aparut in pagina (un bloc „Campanie OptinMonster” s-a montat).
 *
 * La prima incarcare nu e nimic de facut: scriptul lor gaseste singur locul cand porneste. La schimbarea
 * paginii, repornirea generala il prinde si ea. Ramane cazul in care locul apare TARZIU, dupa repornire (o
 * parte a paginii venita mai incet): atunci se reporneste numai campania aceea, iar daca scriptul nu o da
 * pe nume, se face o repornire generala.
 */
export function loculCampanieiAAparut(id: string): void {
  if (typeof window === "undefined" || !permis || !campanieValida(id)) return;
  const aparutLa = performance.now();
  setTimeout(() => {
    if (!permis || ceasReset || resetLa >= aparutLa) return;
    if (!obiectul()) return;
    const loc = document.querySelector(`[${ATRIBUT_INLINE}="${id}"]`)?.firstElementChild ?? null;
    /* Fara loc, cu ceva desenat in el, sau deja luat de o varianta (redenumit): nu e nimic de reluat. */
    if (!loc || loc.childElementCount > 0 || loc.id !== `om-${id}-holder`) return;
    const campanie = campaniaLocului(id);
    if (campanie === null) return;
    if (campanie && campanie.holder === loc) return;
    if (campanie && typeof campanie.reset === "function") {
      try {
        campanie.reset();
      } catch {
        /* fara campania asta, restul paginii merge */
      }
      return;
    }
    paginaSchimbata();
  }, PAUZA_LOC_MS);
}

/** Pentru probe: starea modulului, de la capat. */
export function uitaOptinMonster(): void {
  if (ascultatoriPusi && typeof document !== "undefined") {
    document.removeEventListener("om.Dtr.init", laDtr);
    document.removeEventListener("om.Campaign.startShow", laStartShow);
    window.removeEventListener(SEMNAL_LOC, laLoc);
  }
  optiuni = null;
  permis = false;
  ascultatoriPusi = false;
  datePublicate = false;
  if (ceasReset) clearTimeout(ceasReset);
  ceasReset = null;
  resetLa = -1;
}
