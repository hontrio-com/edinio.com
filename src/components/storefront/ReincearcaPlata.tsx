"use client";

import { useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

/**
 * „Incearca din nou” pe pagina de plata esuata (05.12.2026).
 *
 * Pana azi pagina avea doar „Inapoi la magazin”: cumparatorul refuzat trebuia sa refaca toata comanda, iar
 * cea veche ramanea neplatita in panou. Butonul cheama ACEEASI ruta de pornire ca formularul de comanda,
 * cu aceeasi comanda. Ruta hotaraste daca se poate: refuza comanda platita sau anulata si, la fiecare
 * procesator, o incercare noua cat timp cea veche mai poate aduce bani (vezi `incercareNouaIpay`,
 * `incercareNouaRevolut`, Stripe si PayU refolosesc pagina deschisa). Mesajul ei se arata asa cum vine.
 */
export function ReincearcaPlata({ ruta, orderId, businessId, color }: {
  ruta: string;
  orderId: string;
  businessId: string;
  color: string;
}) {
  const [seLucreaza, setSeLucreaza] = useState(false);
  const [eroare, setEroare] = useState<string | null>(null);
  /*
   * ⚠ PAZA E UN `ref`, NU STAREA. Doua apasari sosite in aceeasi clipa (inainte ca React sa redeseneze butonul oprit)
   * vad amandoua `seLucreaza === false` si porneau doua plati deodata: doua cereri catre ruta de pornire, deci, la un
   * procesator care nu le desparte in baza, doua pagini de plata pentru aceeasi comanda (gasit la proba ING WebPay in
   * browser, 06.12.2026). Ref-ul se schimba pe loc; starea ramane doar pentru infatisarea butonului.
   */
  const inLucru = useRef(false);

  async function reincearca() {
    if (inLucru.current) return;
    inLucru.current = true;
    setSeLucreaza(true);
    setEroare(null);
    try {
      const res = await fetch(ruta, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, businessId }),
      });
      let data: { url?: string; redirectUrl?: string; error?: string } = {};
      try { data = await res.json(); } catch { /* raspuns fara JSON: mesajul general de mai jos */ }
      const adresa = data.url ?? data.redirectUrl;
      if (res.ok && adresa) {
        /* Butonul ramane oprit: pagina pleaca, iar un al doilea clic n-are ce porni. */
        window.location.href = adresa;
        return;
      }
      setEroare(data.error ?? "Nu am putut porni plata. Te rugam incearca din nou peste cateva momente.");
    } catch {
      setEroare("Nu am putut porni plata. Verifica conexiunea la internet si incearca din nou.");
    }
    inLucru.current = false;
    setSeLucreaza(false);
  }

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={reincearca}
        disabled={seLucreaza}
        className="flex items-center justify-center gap-2 w-full py-3.5 text-sm font-semibold text-white rounded-xl transition-all hover:opacity-90 disabled:opacity-60"
        style={{ backgroundColor: color }}
      >
        <RotateCcw className={`h-4 w-4 ${seLucreaza ? "animate-spin" : ""}`} />
        {seLucreaza ? "Se pregateste plata..." : "Incearca din nou"}
      </button>
      {eroare && (
        <p role="alert" className="mt-3 text-sm text-red-500 text-center leading-relaxed">{eroare}</p>
      )}
    </div>
  );
}
