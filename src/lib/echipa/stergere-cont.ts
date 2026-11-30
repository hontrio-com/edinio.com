import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { magazineleContului } from "@/lib/acces/magazin-curent";
import { pluralRo } from "@/lib/utils/format";

/*
 * STERGEREA UNUI CONT CARE ARE MAGAZINE SI ECHIPA (docs/magazine-si-roluri/PLAN.md, tabelul de riscuri: „stergerea
 * unui cont care are magazine si membri: date orfane; flux scris si probat in E8”).
 *
 * Ce se intampla in baza la stergerea unui cont, masurat pe legaturile tabelelor:
 *   - magazinele LUI pleaca odata cu el, cu tot ce tine de ele (produse, comenzi, echipa, roluri, invitatii, jurnal);
 *   - locurile lui din ALTE echipe pleaca si ele (`membri_magazin.user_id`, in cascada);
 *   - invitatiile trimise ori acceptate de el raman, fara numele lui (`invitat_de`, `acceptata_de` devin goale);
 *   - randurile lui din jurnalul altor magazine RAMAN, cu numele scris alaturi (`jurnal_magazin.user_id` nu are
 *     cheie straina, tocmai pentru asta).
 * Deci nu raman date orfane. Ramane insa o fapta pe care n-o cere nimeni: oamenii care lucreaza intr-un magazin al
 * lui s-ar trezi fara magazin, fara niciun cuvant.
 *
 * ⚠ REGULA: un cont nu se sterge cat timp vreun magazin al lui are oameni in echipa (activi ori suspendati).
 * Proprietarul hotaraste intai: muta proprietatea catre unul dintre ei, ii scoate din echipa, ori sterge magazinul.
 * Invitatiile care inca asteapta nu opresc stergerea: omul invitat n-a intrat in magazin, iar legatura lui nu se va
 * mai deschide.
 *
 * Un cont care e doar MEMBRU (fara magazin al lui) se sterge fara nicio intrebare in plus.
 */

/** Un magazin al contului, cu cati oameni are in echipa. */
export interface MagazinCuEchipa {
  nume: string;
  membri: number;
}

/**
 * Magazinele contului si cati oameni lucreaza in fiecare. `null` = nu s-au putut citi: „nu stiu” opreste stergerea.
 * Se cheama cu cheia de serviciu (randurile de membru ale altor oameni nu se vad cu drepturile proprietarului pe
 * toate drumurile).
 */
export async function echipeleMagazinelorContului(admin: SupabaseClient<Database>, contId: string): Promise<MagazinCuEchipa[] | null> {
  /* Magazinele al caror PROPRIETAR e contul: cele in care e doar membru nu pleaca odata cu el. */
  const { data: magazine, error } = await magazineleContului(admin, contId, "id, store_name, business_name");
  if (error) return null;
  const randuri = magazine ?? [];
  if (randuri.length === 0) return [];
  const { data: membri, error: eMembri } = await admin.from("membri_magazin").select("business_id").in("business_id", randuri.map((m) => m.id));
  if (eMembri) return null;
  const cati = new Map<string, number>();
  for (const m of (membri ?? []) as { business_id: string }[]) cati.set(m.business_id, (cati.get(m.business_id) ?? 0) + 1);
  return randuri.map((m) => ({
    nume: (m.store_name ?? "").trim() || (m.business_name ?? "").trim() || "Magazinul tău",
    membri: cati.get(m.id) ?? 0,
  }));
}

/**
 * De ce NU se poate sterge contul acum, pe intelesul omului; `null` cand nimic nu-l opreste. Text pentru panou: cu
 * diacritice.
 */
export function ceOpresteStergereaContului(magazine: readonly MagazinCuEchipa[]): string | null {
  const cuEchipa = magazine.filter((m) => m.membri > 0);
  if (cuEchipa.length === 0) return null;
  const ceFaci = "Înainte să ștergi contul, mută proprietatea către unul dintre ei (Setări, Proprietate), scoate-i din echipă sau șterge magazinul.";
  if (cuEchipa.length === 1) {
    const m = cuEchipa[0];
    return `Magazinul „${m.nume}” are ${pluralRo(m.membri, "om", "oameni")} în echipă, care ar rămâne fără el. ${ceFaci}`;
  }
  const nume = cuEchipa.map((m) => `„${m.nume}”`);
  const lista = `${nume.slice(0, -1).join(", ")} și ${nume[nume.length - 1]}`;
  return `Magazinele ${lista} au oameni în echipă, care ar rămâne fără ele. ${ceFaci}`;
}
