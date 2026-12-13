-- ═══════════════════════════════════════════════════════════════════════════
-- OptinMonster in magazin (ferestre, bare si formulare de abonare), 13.12.2026
--
-- Comerciantul isi leaga contul OptinMonster lipind codul de instalare la nivel de cont; scriptul lor se
-- incarca in vitrina numai pe domeniul propriu al magazinului si numai dupa acordul pentru marketing.
-- Abonatii adunati de campanii pot veni la noi printr-un webhook, in „Mesaje”. Fisa: `docs/marketing/OPTINMONSTER.md`.
--
-- NEAPLICATA in productie. Sta in `docs/marketing/`, trecuta in `IN_ASTEPTARE` din
-- `scripts/verifica-tipuri-db.mjs`, pana la lansare; atunci se muta in `migrations/`, iar schema de
-- referinta se regenereaza in acelasi commit.
--
-- ⚠ SE APLICA INAINTE DE DEPLOY. `optinmonster_config` intra in selectul antetului vitrinei
-- (`incarcaAntetMagazin`, caile `om_*`). PostgREST respinge INTREAGA interogare cand o coloana lipseste: cu
-- codul urcat inaintea migratiei, antetul ar cadea la fiecare vizita pe citirea de rezerva (fara chat,
-- fara theMarketer si fara setarile conturilor) si ar scrie cate un rand in `error_logs`.
--
-- Aditiva: o coloana de configurare, un camp criptat si un rand in harta coloanelor din setari. Codul vechi
-- nu o atinge. Se poate rula de doua ori.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ---------------------------------------------------------------------------
-- Configurarea, pe TABELUL privat (vederea se regenereaza din el)
-- ---------------------------------------------------------------------------

alter table privat.store_settings
  add column if not exists optinmonster_config jsonb;

comment on column privat.store_settings.optinmonster_config is
  'OptinMonster in magazin: {activ, cont (Account ID), utilizator (User ID), venituri (valoarea comenzii pleaca '
  'la OptinMonster pe pagina de multumire), abonati{activ, newsletter, cere_acord}, webhook_secret (criptat; sta in '
  'adresa webhookului de abonati)}. `cont` si `utilizator` sunt PUBLICE (stau in pagina vizitatorului). Scriptul se '
  'incarca numai pe domeniul propriu al magazinului. Vezi src/lib/optinmonster/config.ts.';

-- ⚠ Acelasi nume ca in `SECRETE_OPTINMONSTER` (src/lib/optinmonster/config.ts). Sta la PRIMUL NIVEL al obiectului:
-- criptarea lucreaza pe campuri de la primul nivel. NU e in `CAMPURI_SECRETE` (src/lib/integrari/secrete.ts):
-- comerciantul trebuie sa citeasca adresa webhookului, ca la `notice_config.webhook_secret`.
insert into privat.campuri_secrete (coloana, cale) values
  ('optinmonster_config', 'webhook_secret')
on conflict do nothing;

-- ⚠ OBLIGATORIU dupa orice modificare de coloane sau de campuri secrete.
select privat.reconstruieste_store_settings();
select privat.reconstruieste_store_settings_upd();

/* Cine schimba coloana din browser: ca la celelalte integrari, `integrari.administreaza`. */
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('privat.setari_permisiunile_coloanei(text)'::regprocedure);
  if position('''optinmonster_config''' in v_def) = 0 then
    v_def := replace(
      v_def,
      E'    else ''{}''::text[]',
      E'    when ''optinmonster_config'' then array[''integrari.administreaza'']\n'
        || E'    else ''{}''::text[]'
    );
    if position('''optinmonster_config''' in v_def) = 0 then
      raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';
    end if;
    execute v_def;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
