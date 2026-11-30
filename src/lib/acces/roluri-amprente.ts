import { createHash } from "node:crypto";

import { PERMISIUNI, ROLURI_DE_SISTEM } from "./permisiuni";
import { COLOANE_SETARI, COLOANE_SETARI_DE_SISTEM, COLOANE_SETARI_DOAR_PROPRIETAR } from "./permisiuni-baza";
import { reguliMembri } from "./roluri-sql";

/*
 * AMPRENTELE ROLURILOR: baza spune ce spune codul? (etapa E6 din docs/magazine-si-roluri/PLAN.md)
 *
 * Bucata generata a migratiei rolurilor se ruleaza pe o baza de mana. Intrebarea de dupa e daca a ajuns acolo
 * intreaga: toate rolurile de sistem, toate regulile pentru membri, toata harta coloanelor din setari. Aici se
 * socotesc patru amprente din COD, iar `INTEROGARE_AMPRENTE` le socoteste pe aceleasi din BAZA. Patru potriviri =
 * baza e la zi cu sursa.
 *
 * Doar pentru scripturi si probe (foloseste `node:crypto`).
 */

const md5 = (text: string) => createHash("md5").update(text, "utf8").digest("hex");
/** Ordinea octetilor, ca `collate "C"` din interogare (nu ordinea limbii, care ar aseza altfel cratimele). */
const dupaOcteti = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface AmprenteRoluri {
  permisiuni: string;
  roluri: string;
  reguli: string;
  coloane: string;
}

/* Aceeasi forma canonica se construieste si in interogare: randuri sortate, despartite de un rand nou. */
export function amprenteRoluri(): AmprenteRoluri {
  return {
    permisiuni: md5(PERMISIUNI.join(",")),
    roluri: md5(
      [...ROLURI_DE_SISTEM]
        .sort((a, b) => dupaOcteti(a.cheie, b.cheie))
        .map((r) => `${r.cheie}|${r.nume}|${r.descriere}|${r.permisiuni.join(",")}`)
        .join("\n"),
    ),
    reguli: md5(
      reguliMembri()
        .map((r) => `${r.tabel}|${r.comanda}|${r.permisiuni === null ? "*" : [...r.permisiuni].sort(dupaOcteti).join(",")}`)
        .sort(dupaOcteti)
        .join("\n"),
    ),
    /* Sortate dupa NUMELE coloanei, ca in interogare: dupa randul intreg, `storefront_design_draft` ar trece inaintea lui `storefront_design`. */
    coloane: md5(
      [
        ...Object.entries(COLOANE_SETARI).map(([c, p]) => [c, p.join(",")] as const),
        ...COLOANE_SETARI_DE_SISTEM.map((c) => [c, "SISTEM"] as const),
        ...COLOANE_SETARI_DOAR_PROPRIETAR.map((c) => [c, "PROPRIETAR"] as const),
      ]
        .sort((a, b) => dupaOcteti(a[0], b[0]))
        .map(([c, p]) => `${c}|${p}`)
        .join("\n"),
    ),
  };
}

/** Interogarea care socoteste aceleasi patru amprente din baza. Se ruleaza de cine are baza la indemana. */
export const INTEROGARE_AMPRENTE = `
select
  md5(array_to_string(privat.permisiuni_cunoscute(), ',')) as permisiuni,
  (select md5(string_agg(cheie || '|' || nume || '|' || descriere || '|' || array_to_string(permisiuni, ','), E'\\n' order by cheie collate "C"))
     from public.roluri_magazin where business_id is null) as roluri,
  (select md5(string_agg(rand, E'\\n' order by rand collate "C")) from (
     select schemaname || '.' || tablename || '|' || lower(cmd) || '|' ||
            case when coalesce(qual, with_check) like '%magazinele_in_care_sunt_membru%' then '*'
                 else (select string_agg(p, ',' order by p collate "C") from (select distinct m[1] as p from regexp_matches(coalesce(qual, with_check), '''([a-z.]+)''::text', 'g') m) x) end as rand
       from pg_policies
      where policyname = case lower(cmd) when 'select' then 'membri_citesc' when 'insert' then 'membri_adauga' when 'update' then 'membri_modifica' when 'delete' then 'membri_sterg' end
        and roles::text = '{authenticated}'
        and (cmd <> 'UPDATE' or qual = with_check)
   ) r) as reguli,
  (select md5(string_agg(a.attname || '|' || case when privat.setari_permisiunile_coloanei(a.attname) is null then 'SISTEM'
                                                  when cardinality(privat.setari_permisiunile_coloanei(a.attname)) = 0 then 'PROPRIETAR'
                                                  else array_to_string(privat.setari_permisiunile_coloanei(a.attname), ',') end,
                         E'\\n' order by a.attname collate "C"))
     from pg_attribute a where a.attrelid = 'privat.store_settings'::regclass and a.attnum > 0 and not a.attisdropped) as coloane;
`.trim();
