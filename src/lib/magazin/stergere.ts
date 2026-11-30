import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { abonamenteleDeAnulatLaStergere } from "@/lib/abonament/client-stripe";

/*
 * STERGEREA UNUI MAGAZIN, fara stergerea contului (etapa E8 din docs/magazine-si-roluri/PLAN.md, hotararea D8).
 *
 * Doar proprietarul, dupa ce si-a confirmat hotararea (actiunea din `lib/actions/proprietate.actions.ts` verifica
 * omul; aici e fapta). Pasii, in ordinea asta:
 *
 *   1. MARIMEA. Magazinul pleaca intr-o SINGURA cerere catre baza, care ia in cascada tot ce tine de el (112 chei
 *      straine cu stergere in cascada): totul sau nimic. Cererile catre baza au o limita de 8 secunde; masurat pe
 *      baza de proba, un magazin cu 88 de produse si 394 de comenzi pleaca in 0,2 secunde. Un magazin foarte mare ar
 *      depasi limita, asa ca e refuzat AICI, inainte sa se fi atins ceva (il sterge suportul).
 *   2. ABONAMENTUL de plata se anuleaza. Inaintea stergerii: dupa ea n-ar mai exista de unde afla ce de anulat, iar
 *      omul ar ramane taxat pentru un magazin care nu mai e. Un abonament impartit cu ALT magazin (conturile vechi,
 *      cu mai multe magazine pe o singura plata) nu se atinge: celalalt magazin traieste din el.
 *   3. DOMENIUL propriu se scoate din rutare, daca nu-l mai foloseste alt magazin.
 *   4. MAGAZINUL se sterge. Dupa el, randurile din cele cateva tabele care ii poarta identificatorul fara cheie
 *      straina (`TABELE_FARA_CHEIE`), care altfel ar ramane orfane.
 *
 * ⚠ Daca un pas cade, cei dinaintea lui raman facuti si mesajul o spune: un abonament anulat nu se poate „dezanula”.
 * De aceea pasii care pot cadea din vina altcuiva (plata, gazduirea) vin inaintea celui care nu se mai poate intoarce.
 * ⚠ Fisierele din depozite (poze de produs, logo) NU se sterg: aceeasi poza poate fi folosita de alt magazin al
 * omului. Raman facturile abonamentului si tichetele de suport: sunt ale contului.
 */

type ClientBaza = SupabaseClient<Database>;

/** Ce trebuie sa stie face serviciul de plati. In probe se da unul fals. */
export interface PlatiMagazin {
  /** Abonamentele ACTIVE ale unui client de plata. */
  activeAleClientului(clientId: string): Promise<string[]>;
  anuleaza(abonamentId: string): Promise<void>;
}

export interface Unelte {
  admin: ClientBaza;
  /** `null` = serviciul de plati nu e configurat aici (nicio cheie). */
  plati: PlatiMagazin | null;
  /** Scoate un domeniu din rutarea gazduirii. */
  scoateDomeniul: (domeniu: string) => Promise<{ success: boolean; error?: string }>;
}

export type RezultatStergere =
  | { ok: true; abonamenteAnulate: number; domeniuScos: string | null }
  | { ok: false; mesaj: string; pas: "marime" | "plata" | "domeniu" | "baza" };

/**
 * Tabelele care poarta `business_id` FARA cheie straina spre magazin: randurile lor nu pleaca odata cu el.
 * Lista e cea masurata pe baza (30.11.2026): tabelele cu coloana `business_id` si fara cheie spre `businesses`, mai
 * putin jurnalul de erori al platformei si copiile de siguranta, care raman dinadins. La lansare se masoara din nou
 * pe productie (interogarea e in registrul lucrarii).
 */
export const TABELE_FARA_CHEIE = [
  "aboutyou_bulk_jobs", "aboutyou_ceas_stare", "aboutyou_intentii", "aboutyou_listari_scoase",
  "aboutyou_sku_istoric", "aboutyou_veghe", "aboutyou_webhook_inbox",
] as const;

/**
 * Peste atatea produse si comenzi la un loc, stergerea nu se mai incearca din panou. Masuratoarea: ~480 de produse si
 * comenzi in 0,2 secunde; limita unei cereri e de 8 secunde. Pragul lasa o rezerva de cateva ori, fiindca un magazin
 * mare are si mai multe randuri in jurul fiecarei comenzi (linii, stari, statistici).
 */
export const PREA_MARE_DE_LA = 6000;

const MESAJ_PREA_MARE =
  "Magazinul are prea multe produse și comenzi ca să fie șters de aici. Scrie-ne din Suport și îl ștergem noi, cu tot cu abonament.";

/**
 * `magazin` e randul trecut prin POARTA cu cerinta „doar proprietarul” (actiunea il citeste asa): aici nu se mai
 * intreaba al cui e. Stergerea insasi poarta totusi proprietarul in filtru: daca magazinul si-a schimbat proprietarul
 * intre poarta si stergere, nu se sterge nimic.
 */
export async function stergeMagazinul(
  unelte: Unelte,
  magazin: { id: string; custom_domain: string | null },
  proprietarId: string,
): Promise<RezultatStergere> {
  const { admin } = unelte;

  // 1. marimea
  const [produse, comenzi] = await Promise.all([
    admin.from("products").select("id", { count: "exact", head: true }).eq("business_id", magazin.id),
    admin.from("orders").select("id", { count: "exact", head: true }).eq("business_id", magazin.id),
  ]);
  if (produse.error || comenzi.error) return { ok: false, pas: "marime", mesaj: "Nu am putut măsura magazinul. Încearcă din nou." };
  if ((produse.count ?? 0) + (comenzi.count ?? 0) > PREA_MARE_DE_LA) return { ok: false, pas: "marime", mesaj: MESAJ_PREA_MARE };

  // 2. abonamentul de plata
  const plati = unelte.plati;
  const deAnulat = await abonamenteleDeAnulatLaStergere(admin, magazin.id, plati ? (clientId) => plati.activeAleClientului(clientId) : null);
  if (deAnulat === null || (deAnulat.length > 0 && !unelte.plati)) {
    return { ok: false, pas: "plata", mesaj: "Nu am putut verifica abonamentul magazinului, deci nu am șters nimic. Încearcă din nou peste câteva minute." };
  }
  let anulate = 0;
  for (const abonament of deAnulat) {
    try {
      await (unelte.plati as PlatiMagazin).anuleaza(abonament);
      anulate++;
    } catch {
      return {
        ok: false, pas: "plata",
        mesaj: anulate > 0
          ? "O parte din abonament a fost anulată, dar nu tot. Magazinul NU a fost șters. Scrie-ne din Suport, ca să ducem noi ștergerea la capăt."
          : "Abonamentul magazinului nu a putut fi anulat, deci nu am șters nimic. Încearcă din nou peste câteva minute.",
      };
    }
  }
  const sufix = anulate > 0 ? " Abonamentul a fost deja anulat." : "";

  // 3. domeniul propriu (aceeasi regula ca la deconectarea lui din Setari: nu se scoate daca il foloseste alt magazin)
  let domeniuScos: string | null = null;
  if (magazin.custom_domain) {
    const { data: altele, error: eAltele } = await admin
      .from("businesses").select("id").eq("custom_domain", magazin.custom_domain).neq("id", magazin.id).limit(1);
    if (eAltele) {
      return { ok: false, pas: "domeniu", mesaj: `Nu am putut verifica domeniul ${magazin.custom_domain}. Magazinul NU a fost șters.${sufix} Încearcă din nou.` };
    }
    if ((altele ?? []).length === 0) {
      const scos = await unelte.scoateDomeniul(magazin.custom_domain).catch(() => ({ success: false as const }));
      if (!scos.success) {
        return { ok: false, pas: "domeniu", mesaj: `Domeniul ${magazin.custom_domain} nu a putut fi scos din rutare. Magazinul NU a fost șters.${sufix} Încearcă din nou peste câteva minute.` };
      }
      domeniuScos = magazin.custom_domain;
    }
  }

  // 4. magazinul, intr-o singura cerere (cascada din baza ia restul)
  const { data: sters, error: eStergere } = await admin
    .from("businesses").delete().eq("id", magazin.id).eq("user_id", proprietarId).select("id");
  if (eStergere || (sters ?? []).length !== 1) {
    /* 57014: cererea a depasit limita de timp a bazei si s-a anulat cu totul. */
    const preaMare = eStergere?.code === "57014";
    return {
      ok: false, pas: "baza",
      mesaj: `${preaMare ? "Magazinul e prea mare ca să fie șters de aici." : "Magazinul NU a fost șters."}${sufix}${domeniuScos ? ` Domeniul ${domeniuScos} a fost scos din rutare.` : ""} Scrie-ne din Suport, ca să ducem noi ștergerea la capăt.`,
    };
  }

  /* Randurile fara cheie straina si coloanele de plan de pe cont: curatenie. Cazute, nu strica nimic si nu intorc magazinul. */
  await Promise.all(TABELE_FARA_CHEIE.map((tabel) => admin.from(tabel).delete().eq("business_id", magazin.id).then(() => null, () => null)));
  await admin.rpc("aduce_planul_contului_la_zi", { p_cont: proprietarId }).then(() => null, () => null);

  return { ok: true, abonamenteAnulate: anulate, domeniuScos };
}

// ───────────────────────────── mutarea proprietatii ─────────────────────────────

export type RezultatMutare =
  | { ok: true }
  | { ok: false; mesaj: string };

/**
 * Muta proprietatea magazinului catre un om ACTIV din echipa lui. O face baza, intr-o singura tranzactie
 * (`muta_proprietatea_magazinului`, din migratia etapei E8): cei doi isi schimba locurile, iar fostul proprietar
 * ramane in echipa ca Administrator.
 */
export async function mutaProprietatea(admin: ClientBaza, magazinId: string, deLa: string, catre: string): Promise<RezultatMutare> {
  const { data, error } = await admin.rpc("muta_proprietatea_magazinului", { p_magazin: magazinId, p_de_la: deLa, p_catre: catre });
  const stare = !error && data && typeof data === "object" && !Array.isArray(data) ? (data as { stare?: unknown }).stare : null;
  switch (stare) {
    case "mutata": return { ok: true };
    case "nu_e_membru_activ": return { ok: false, mesaj: "Proprietatea se poate muta doar către un om din echipă care are acces acum (nu suspendat)." };
    case "acelasi_om": return { ok: false, mesaj: "Ești deja proprietarul magazinului." };
    case "nu_e_proprietar": return { ok: false, mesaj: "Doar proprietarul magazinului îi poate muta proprietatea." };
    default: return { ok: false, mesaj: "Nu am putut muta proprietatea. Încearcă din nou." };
  }
}
