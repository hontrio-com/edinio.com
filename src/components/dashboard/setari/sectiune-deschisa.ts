"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { esteSectiune, type IdSectiuneSetari } from "@/lib/dashboard/setari-sectiuni";

/*
  Sectiunea deschisa in pagina de Setari, tinuta ca STARE LOCALA, cu adresa drept oglinda.

  ⚠ De ce nu direct din `useSearchParams`: Next duce schimbarea adresei printr-o tranzitie, iar tranzitiile se tin
  una pe alta. Cat timp o salvare e pe drum, adresa noua n-ar ajunge in pagina, deci apasarea pe alta sectiune ar
  parea ca nu face nimic. Starea locala raspunde pe loc; adresa (`?sectiune=livrare`) e doar oglinda ei, ca
  „Inapoi” din browser sa mearga si ca o sectiune sa se poata trimite cuiva.
*/

function sectiuneaDinAdresa(): IdSectiuneSetari | null {
  const p = new URLSearchParams(window.location.search).get("sectiune");
  return esteSectiune(p) ? p : null;
}

function scrieSectiuneaInAdresa(id: IdSectiuneSetari | null, inLoc = false) {
  const p = new URLSearchParams(window.location.search);
  if (id) p.set("sectiune", id);
  else p.delete("sectiune");
  const coada = p.toString();
  /* Fara `#…`: un `#abonament` ramas in adresa ar minti dupa ce omul a trecut la alta sectiune. */
  const adresa = `${window.location.pathname}${coada ? `?${coada}` : ""}`;
  if (inLoc) window.history.replaceState(null, "", adresa);
  else window.history.pushState(null, "", adresa);
}

/**
 * `null` = nicio sectiune deschisa (pe telefon se vede cuprinsul; pe ecran lat, „General”).
 *
 * `SettingsClient` isi tine si el sectiunea (`activa`): din ea porneste pagina (`?sectiune=…`, intoarcerea de la
 * o plata) si tot el o schimba cand adresa are un `#abonament`. Aici se tine evidenta lui „nimic deschis”, se
 * urmeaza schimbarile lui si se oglindeste totul in adresa.
 */
export function useSectiuneDeschisa({ activa, alege }: { activa: IdSectiuneSetari; alege: (id: IdSectiuneSetari) => void }) {
  const cerutaInAdresa = esteSectiune(useSearchParams().get("sectiune"));
  /* „General” fara nimic cerut in adresa e doar valoarea de pornire a lui `SettingsClient`, nu o alegere. */
  const [deschisa, setDeschisa] = useState<IdSectiuneSetari | null>(() => (activa === "general" && !cerutaInAdresa ? null : activa));

  /* Ce asteapta cadrul sa fie `activa`. Orice altceva inseamna ca `SettingsClient` a schimbat-o singur (un
     `#abonament` in adresa), si atunci il urmam. Ajustare in timpul randarii, nu intr-un efect. */
  const [asteptata, setAsteptata] = useState(activa);
  if (activa !== asteptata) {
    setAsteptata(activa);
    setDeschisa(activa);
  }

  /* Adresa oglindeste starea: la intrare si dupa o schimbare venita din `SettingsClient` se indreapta pe loc. */
  useEffect(() => {
    if (sectiuneaDinAdresa() !== deschisa) scrieSectiuneaInAdresa(deschisa, true);
  }, [deschisa]);

  useEffect(() => {
    const laInapoi = () => {
      const s = sectiuneaDinAdresa();
      setDeschisa(s);
      setAsteptata(s ?? "general");
      alege(s ?? "general");
    };
    window.addEventListener("popstate", laInapoi);
    return () => window.removeEventListener("popstate", laInapoi);
  }, [alege]);

  const deschide = useCallback((id: IdSectiuneSetari) => {
    setDeschisa(id);
    setAsteptata(id);
    alege(id);
    scrieSectiuneaInAdresa(id);
  }, [alege]);

  const inchide = useCallback(() => {
    setDeschisa(null);
    setAsteptata("general");
    alege("general");
    scrieSectiuneaInAdresa(null);
  }, [alege]);

  return { deschisa, deschide, inchide };
}
