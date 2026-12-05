-- ═══════════════════════════════════════════════════════════════════════════
-- GENERATORUL DE BASELINE: colatiile si valorile implicite ale vederilor
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ═══ DE CE (05.12.2026) ═══
--
-- `migrations/000-schema-baseline.sql` promite ca o baza goala plus fisierul acela reface Edinio. Doua lucruri din
-- productie nu intrau in el, fiindca generatorul nu le citea deloc:
--
--   1. COLATIA `public.ro_numeric` (ordinea alfabetica romaneasca, cu numerele in ordinea lor). O numesc
--      `catalog_pagina` si inca doua functii (`collate public.ro_numeric`), dar o crease doar migratia veche
--      `2026-08-11-catalog-pagina.sql`. Pe o baza refacuta, `catalog_pagina` cadea la PRIMA cerere (gasit pe 04.12,
--      la repetitia pe o baza goala), iar catalogul cadea de fiecare data pe calea veche.
--   2. VALORILE IMPLICITE ale vederii `public.store_settings` (40 de coloane, masurat pe demo). Nu se mostenesc din
--      tabel si `pg_views` nu le arata; in productie le pune `privat.reconstruieste_store_settings()`. Fara ele, un
--      insert prin vedere care nu numeste `currency` trimite NULL declansatorului.
--
-- Jobul de restaurare din CI nu le vedea: aplica schema, nu cheama functiile si nu scrie prin vedere.
--
-- ═══ CE FACE ═══
--
-- Doua sectiuni NOI in iesirea generatorului: COLATII (dupa extensii, inaintea functiilor si a tabelelor) si VALORI
-- IMPLICITE PE VEDERI (imediat dupa vederi). Restul iesirii ramane octet cu octet acelasi.
--
-- ⚠ PESTE CORPUL DIN PRODUCTIE, ca `2027-02-25-generatorul-schemei-granturi-pe-coloana.sql`: se lipeste dupa doua
-- randuri-ancora, cu oprire daca vreunul nu apare exact o data, si fara nimic de facut daca peticul e deja pus.
--
-- APLICATA IN PRODUCTIE pe 05.12.2026, la cererea proprietarului (intre migratia PayU si cea Viva). In acelasi comit:
--   1. baseline-ul s-a regenerat (`bash scripts/schema-baseline.sh`), altfel `--check` din CI ar fi vazut deriva;
--   2. fisierul asta s-a mutat din `docs/schema/` in `migrations/` (probele din
--      `src/lib/supabase/baza-se-poate-reface.test.ts` trec singure pe ramura de dupa lansare si cer golul ZERO);
--   3. `.github/workflows/ci.yml`, jobul de restaurare: `asteptate=19`; COLATII e fisierul 02, deci pasul 1 ia
--      00..04, FUNCTII e 05, TABELE 06, CONSTRANGERI 07, CAMPURI CRIPTATE 08, INDEXURI 09, pasul VEDERI ia 10 SI
--      11 (valorile implicite, dupa vedere), DECLANSATOARE 12, RLS 13, pasul 10 ia 14..16, granturile pe functii 17,
--      revocarile 18. Proba citeste `asteptate` din ci.yml si cade pe masina daca pasii raman in urma.
--
-- ⚠ Corpul de mai jos e cel aplicat si NU se mai atinge: comentariile lipite in functie numesc `docs/schema/`, locul
-- in care a asteptat fisierul (asa au ajuns in productie si in baseline).
--
-- Probat pe demo (05.12.2026), unde generatorul era octet cu octet cel din productie (md5 e795e5f8...): iesirea
-- veche reconstituita din cea noua are aceeasi amprenta (89d71db7...), adica peticul doar ADAUGA cele doua
-- sectiuni; cele 40 de `alter view` generate se aplica pe vederea reala, iar colatia refacuta din instructiunea
-- generata ordoneaza identic cu cea din baza („Produs 9, 10, 100”, „Ață” dupa „ac”).

do $$
declare
  v_def text;
  v_ancora_extensii constant text := $a$  o := o || E'-- ── EXTENSII ──────────────────────────────────────────────\n' || p || E'\n\n';$a$;
  v_colatii constant text := $a$

  /*
   * ⚠ COLATIILE din schemele aplicatiei (05.12.2026). `public.ro_numeric` (ordinea alfabetica romaneasca, cu numerele
   * in ordinea lor) o numesc `catalog_pagina` si inca doua functii, dar o crease doar o migratie veche, iar generatorul
   * nu scotea colatii: pe o baza refacuta din baseline, `catalog_pagina` cadea la PRIMA cerere (`get_collation_oid`).
   * Se emit inaintea functiilor si a tabelelor, ca orice `collate` sa gaseasca ce numeste.
   * Vezi `docs/schema/2027-02-27-generatorul-schemei-vederi-si-colatii.sql`.
   */
  select coalesce(string_agg(format('create collation if not exists %I.%I (%s);', n.nspname, co.collname,
           case co.collprovider
             when 'i' then format('provider = icu, locale = %L', co.colllocale)
                           || case when co.collicurules is null then '' else format(', rules = %L', co.collicurules) end
             when 'b' then format('provider = builtin, locale = %L', co.colllocale)
             else format('provider = libc, lc_collate = %L, lc_ctype = %L', co.collcollate, co.collctype)
           end || case when co.collisdeterministic then '' else ', deterministic = false' end),
           E'\n' order by n.nspname, co.collname), '')
    into p from pg_collation co join pg_namespace n on n.oid = co.collnamespace
   where n.nspname = any(c_scheme);
  o := o || E'-- ── COLATII ───────────────────────────────────────────────\n' || p || E'\n\n';$a$;
  v_ancora_vederi constant text := $a$  o := o || E'-- ── VEDERI ────────────────────────────────────────────────\n-- ATENTIE: `security_invoker` pe store_settings NU e optional.\n' || p || E'\n\n';$a$;
  v_implicite constant text := $a$

  /*
   * ⚠ VALORILE IMPLICITE ALE VEDERILOR (05.12.2026). Nu se mostenesc din tabel si `pg_views` nu le arata: in productie
   * le pune `privat.reconstruieste_store_settings()` (`alter view ... set default`). Fara ele, pe o baza refacuta din
   * baseline, un insert prin `public.store_settings` care nu numeste `currency` (si inca 39 de coloane) trimitea NULL
   * declansatorului, adica in coloane NOT NULL ori peste valorile implicite ale tabelului.
   * Vezi `docs/schema/2027-02-27-generatorul-schemei-vederi-si-colatii.sql`.
   */
  select coalesce(string_agg(format('alter view %I.%I alter column %I set default %s;', n.nspname, c.relname, a.attname,
           pg_get_expr(ad.adbin, ad.adrelid)), E'\n' order by n.nspname, c.relname, a.attnum), '')
    into p from pg_attrdef ad join pg_class c on c.oid = ad.adrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
   where n.nspname = any(c_scheme) and c.relkind = 'v' and not a.attisdropped;
  o := o || E'-- ── VALORI IMPLICITE PE VEDERI ────────────────────────────\n' || p || E'\n\n';$a$;
begin
  v_def := pg_get_functiondef('public.genereaza_schema_baseline()'::regprocedure);
  if position('VALORI IMPLICITE PE VEDERI' in v_def) > 0 then
    raise notice 'genereaza_schema_baseline are deja sectiunile noi; nu s-a schimbat nimic';
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_ancora_extensii, ''))) / length(v_ancora_extensii) <> 1
     or (length(v_def) - length(replace(v_def, v_ancora_vederi, ''))) / length(v_ancora_vederi) <> 1 then
    raise exception 'genereaza_schema_baseline nu are forma asteptata; nu s-a schimbat nimic';
  end if;
  execute replace(replace(v_def, v_ancora_extensii, v_ancora_extensii || v_colatii),
                  v_ancora_vederi, v_ancora_vederi || v_implicite);
end $$;
