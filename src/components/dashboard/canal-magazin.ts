"use client";

/*
 * Vestea „in browserul asta s-a schimbat magazinul”, intre filele panoului
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Magazinul ales sta intr-un cookie al browserului, deci toate filele il impart. Cand omul trece in alt magazin
 * intr-o fila, celelalte arata inca magazinul vechi. Fila care schimba anunta aici, iar celelalte intreaba omul ce
 * vrea sa faca (`VegheMagazin`).
 *
 * ⚠ UN SINGUR canal pe fila, impartit de cine anunta si de cine asculta: un `BroadcastChannel` nu-si primeste
 * propriile mesaje, dar doua canale cu acelasi nume din aceeasi fila si le-ar trimite unul altuia, iar fila care a
 * schimbat magazinul s-ar fi intrebat singura.
 */

const NUME = "edinio-magazin";

let canal: BroadcastChannel | null | undefined;

function canalul(): BroadcastChannel | null {
  if (canal !== undefined) return canal;
  try {
    canal = typeof BroadcastChannel === "function" ? new BroadcastChannel(NUME) : null;
  } catch {
    canal = null;
  }
  return canal;
}

/**
 * Deschide panoul de la capat, cu o incarcare INTREAGA (nu o navigare de client): dupa schimbarea magazinului, nimic
 * din ce era pe ecran (liste, formulare incepute, cadrul cu numele magazinului) nu are voie sa ramana.
 */
export function deschidePanoulDeLaCapat(): void {
  window.location.assign(new URL("/dashboard", window.location.origin));
}

/** Spune celorlalte file ca browserul lucreaza acum in magazinul `magazin`. */
export function anuntaMagazinulAles(magazin: string): void {
  try {
    canalul()?.postMessage({ magazin });
  } catch {
    /* Fara canal, celelalte file afla cand redevin vizibile (intreaba serverul). */
  }
}

/** Asculta schimbarile facute in ALTE file. Intoarce functia de oprire. */
export function ascultaMagazinulAles(laSchimbare: (magazin: string) => void): () => void {
  const c = canalul();
  if (!c) return () => {};
  const primeste = (e: MessageEvent) => {
    const magazin = (e.data as { magazin?: unknown } | null)?.magazin;
    if (typeof magazin === "string" && magazin) laSchimbare(magazin);
  };
  c.addEventListener("message", primeste);
  return () => c.removeEventListener("message", primeste);
}
