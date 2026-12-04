-- ═══════════════════════════════════════════════════════════════════════════
-- GENERATORUL DE BASELINE: granturile pe coloana, fara bucla imbricata
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ═══ DE CE (04.12.2026) ═══
--
-- La lansarea Okazii, Altex si BaseLinker (zece tabele noi), `scripts/schema-baseline.sh` a cazut: generatorul a
-- depasit cele 120 de secunde ale lui (HTTP 500, 57014). Partea inceata era cea stiuta din 18.08: granturile pe
-- coloana. `information_schema.column_privileges` se filtra cu `not exists` peste `role_table_grants`, iar
-- planificatorul, care estimeaza UN rand in partea din afara (filtrele vederilor din catalog nu au statistici),
-- alegea o bucla imbricata: granturile TUTUROR tabelelor se recalculau pentru fiecare dintre cele ~22.000 de
-- drepturi pe coloana. Timpul creste cu patratul numarului de tabele; ziua in care a trecut de 120 s era doar o
-- chestiune de timp.
--
-- ═══ CE FACE ═══
--
-- Granturile pe tabele se strang O DATA, intr-un obiect jsonb (o subinterogare fara legatura cu randul, deci
-- evaluata o singura data), iar fiecare drept pe coloana se cauta in el dupa cheie. ACELASI REZULTAT: masurat in
-- productie, 120 de randuri cu aceeasi amprenta md5 ca sectiunea din baseline-ul de azi-noapte
-- (`dfd0124b7e8fe7e485f2957d8e303a6d`), in 0,3 secunde in loc de peste 120.
--
-- ⚠ PESTE CORPUL DIN PRODUCTIE, un singur fragment, cu oprire daca forma nu e cea asteptata. Restul generatorului
-- (si `statement_timeout`-ul lui) raman neatinse.

do $$
declare
  v_def text;
  v_vechi constant text := $vechi$     and not exists (select 1 from information_schema.role_table_grants g
                      where g.table_schema = cp.table_schema and g.table_name = cp.table_name
                        and g.grantee = cp.grantee and g.privilege_type = cp.privilege_type);$vechi$;
  v_nou constant text := $nou$     /*
      * Granturile pe tabele se strang O DATA, intr-un obiect jsonb, si fiecare drept pe coloana se cauta dupa
      * cheie (04.12.2026). Cu `not exists` peste `role_table_grants`, planificatorul alegea o bucla imbricata si
      * recalcula granturile tuturor tabelelor pentru fiecare drept pe coloana: peste 120 s, in loc de 0,3 s.
      * Vezi `migrations/2027-02-25-generatorul-schemei-granturi-pe-coloana.sql`.
      */
     and not ((select coalesce(jsonb_object_agg(k.cheie, true), '{}'::jsonb)
                 from (select distinct jsonb_build_array(g.table_schema, g.table_name, g.grantee, g.privilege_type)::text as cheie
                         from information_schema.role_table_grants g
                        where g.table_schema = any(c_scheme) and g.grantee in ('anon', 'authenticated', 'service_role')) k)
              ? jsonb_build_array(cp.table_schema, cp.table_name, cp.grantee, cp.privilege_type)::text);$nou$;
begin
  v_def := pg_get_functiondef('public.genereaza_schema_baseline()'::regprocedure);
  if position('jsonb_object_agg(k.cheie, true)' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_vechi, ''))) / length(v_vechi) <> 1 then
      raise exception 'genereaza_schema_baseline nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute replace(v_def, v_vechi, v_nou);
  end if;
end $$;
