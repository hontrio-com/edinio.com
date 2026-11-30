import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Clientul de SERVICIU al modulului de abonament.
 *
 * Citirile din starea „de pe cont” (`ABONAMENT_DE_PE_CONT=1`) se fac cu clientul de serviciu, oricare ar fi clientul
 * primit de la cine cheama: planul sta pe randul PROPRIETARULUI, iar cel care intreaba poate fi altcineva (un membru
 * al echipei, vizitatorul anonim al vitrinei, un cron). Vezi `./magazin.ts`.
 *
 * ⚠ `puneClientulDeServiciuDeProba` exista NUMAI pentru probe: fara el, ramura „de pe cont” n-ar putea rula decat
 * cu o baza adevarata si cu cheia de serviciu, adica n-ar rula in nicio proba, tocmai la iesirea de urgenta.
 * `un-singur-cititor.test.ts` nu lasa niciun fisier al aplicatiei sa-l cheme.
 */

type ClientBaza = SupabaseClient<Database>;

let deProba: ClientBaza | null = null;

export function clientulDeServiciu(): ClientBaza {
  return deProba ?? createAdminClient();
}

/** DOAR PENTRU PROBE. `null` pune la loc clientul adevarat. */
export function puneClientulDeServiciuDeProba(client: ClientBaza | null): void {
  deProba = client;
}
