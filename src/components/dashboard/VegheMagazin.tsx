"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { alegeMagazinul, magazinulAcestuiBrowser, tineMinteMagazinul } from "@/lib/actions/magazin-curent.actions";
import { anuntaMagazinulAles, ascultaMagazinulAles, deschidePanoulDeLaCapat } from "./canal-magazin";

/*
 * VEGHEA MAGAZINULUI: fila afla cand browserul a trecut pe alt magazin
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md). Se monteaza doar la conturile cu mai multe magazine.
 *
 * ⚠ DE CE E NEVOIE. Magazinul ales sta intr-un cookie, deci toate filele browserului il impart, iar cadrul panoului
 * nu se reface la navigare. Cand omul trece in alt magazin intr-o fila, celelalte raman cu numele, meniul si paginile
 * magazinului vechi, iar prima pagina deschisa din ele ar veni din magazinul nou, sub numele celui vechi. Faptele
 * (salvari, stergeri) ajung oricum in magazinul paginii care le porneste, fiindca actiunile isi primesc magazinul de
 * la pagina. Ce ramane de inchis e NEDUMERIREA: fila spune ce s-a intamplat si cere o alegere.
 *
 * Fila afla in doua feluri: pe loc, prin vestea trimisa de fila care a schimbat (`canal-magazin`), si cand redevine
 * vizibila, intreband serverul (pentru filele adormite de browser, care n-au primit vestea).
 *
 * ⚠ Fereastra nu se inchide cu Escape sau cu o apasare alaturi: o inchidere tacuta ar lasa fila pe magazinul vechi
 * fara ca omul sa fi ales asta.
 */

/** Cel mult o intrebare la server la atatea milisecunde (o fila care clipeste intre ferestre nu bate serverul). */
const PAUZA_INTREBARE = 3_000;

export function VegheMagazin({ curent, magazine, faraAlegere }: {
  /** Magazinul in care a fost randat cadrul acestei file. */
  curent: string;
  /** Magazinele omului, pentru nume. */
  magazine: { id: string; nume: string }[];
  /** Browserul n-are inca o alegere buna (calculator nou, cookie sters): se tine minte ultimul magazin folosit. */
  faraAlegere: boolean;
}) {
  const router = useRouter();
  const [altul, setAltul] = useState<string | null>(null);
  const [inLucru, setInLucru] = useState(false);
  const ultimaIntrebare = useRef(0);
  const tinutMinte = useRef(false);

  /* Pe un browser fara alegere: tine minte ultimul magazin folosit; daca nu e cel de pe ecran, reincarca in el. */
  useEffect(() => {
    if (!faraAlegere || tinutMinte.current) return;
    tinutMinte.current = true;
    tineMinteMagazinul(curent)
      .then((r) => { if (r.magazin && r.magazin !== curent) window.location.reload(); })
      .catch(() => { /* ramane pe magazinul aratat; se reincearca la urmatoarea intrare */ });
  }, [faraAlegere, curent]);

  /* Vestea de la alta fila. */
  useEffect(() => ascultaMagazinulAles((magazin) => setAltul(magazin === curent ? null : magazin)), [curent]);

  /* Cand fila redevine vizibila (sau e scoasa din memoria browserului): ce magazin are browserul acum? */
  useEffect(() => {
    let viu = true;
    const intreaba = () => {
      if (document.visibilityState !== "visible") return;
      const acum = Date.now();
      if (acum - ultimaIntrebare.current < PAUZA_INTREBARE) return;
      ultimaIntrebare.current = acum;
      magazinulAcestuiBrowser()
        .then((r) => { if (viu && r.magazin) setAltul(r.magazin === curent ? null : r.magazin); })
        .catch(() => { /* fara raspuns nu se schimba nimic pe ecran */ });
    };
    document.addEventListener("visibilitychange", intreaba);
    window.addEventListener("pageshow", intreaba);
    return () => {
      viu = false;
      document.removeEventListener("visibilitychange", intreaba);
      window.removeEventListener("pageshow", intreaba);
    };
  }, [curent]);

  if (!altul) return null;

  const nume = (id: string) => magazine.find((m) => m.id === id)?.nume;
  const numeNou = nume(altul);
  const numeVechi = nume(curent) ?? "magazinul acesta";

  async function ramane() {
    if (inLucru) return;
    setInLucru(true);
    let raspuns: Awaited<ReturnType<typeof alegeMagazinul>>;
    try {
      raspuns = await alegeMagazinul(curent);
    } catch {
      raspuns = { error: "Nu am putut păstra magazinul. Verifică conexiunea și încearcă din nou." };
    }
    setInLucru(false);
    if ("error" in raspuns) { toast.error(raspuns.error); return; }
    anuntaMagazinulAles(raspuns.magazin);
    setAltul(null);
    /* Cadrul si pagina se recitesc de pe server, pe magazinul pastrat; ce a scris omul in formulare ramane. */
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={() => { /* se inchide numai printr-o alegere */ }}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Ai trecut în alt magazin</DialogTitle>
          <DialogDescription>
            În altă filă lucrezi acum în {numeNou ? <strong className="font-semibold text-foreground">{numeNou}</strong> : "alt magazin"}.
            {" "}Fila aceasta arată încă <strong className="font-semibold text-foreground">{numeVechi}</strong>. Alege unde continui aici.
          </DialogDescription>
        </DialogHeader>
        {/*
          Butoanele stau unul sub altul, pe toata latimea, la orice marime de ecran: numele a doua magazine nu incap
          mereu pe un rand, iar pe telefon doua butoane inguste alaturi ar fi taiat textul.
        */}
        <div className="-mx-4 -mb-4 grid gap-2 rounded-b-xl border-t bg-muted/50 p-4">
          <Button type="button" className="h-auto min-h-9 w-full whitespace-normal py-2" disabled={inLucru} onClick={deschidePanoulDeLaCapat}>
            {numeNou ? `Continuă în ${numeNou}` : "Continuă în celălalt magazin"}
          </Button>
          <Button type="button" variant="outline" className="h-auto min-h-9 w-full whitespace-normal py-2" disabled={inLucru} onClick={ramane}>
            Rămâi în {numeVechi}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
