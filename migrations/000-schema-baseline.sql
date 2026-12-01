-- GENERAT din productie de public.genereaza_schema_baseline().
-- NU se editeaza de mana: se regenereaza cu scripts/schema-baseline.sh
-- Vezi antetul din scriptul acela pentru DE CE exista fisierul.
--
-- Schemele aplicatiei: public + privat. Cele ale Supabase (auth, storage,
-- vault, realtime) le pune platforma la crearea proiectului.

set check_function_bodies = off;

create schema if not exists privat;

-- ── EXTENSII ──────────────────────────────────────────────
create extension if not exists fuzzystrmatch with schema extensions;
create extension if not exists pg_graphql with schema graphql;
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;
create extension if not exists unaccent with schema public;
create extension if not exists "uuid-ossp" with schema extensions;

-- ── TIPURI ────────────────────────────────────────────────
create type public.difficulty_level as enum ('incepator', 'intermediar', 'avansat');
create type public.pricing_type as enum ('gratuit', 'freemium', 'platit');

-- ── SECVENTE ──────────────────────────────────────────────
create sequence if not exists privat.cont_jurnal_id_seq;
create sequence if not exists public.easysales_id_seq;
create sequence if not exists public.emag_family_id_seq;
create sequence if not exists public.emag_offers_emag_id_seq;
create sequence if not exists public.email_marketing_coada_id_seq;
create sequence if not exists public.order_number_seq;
create sequence if not exists public.recenzii_produse_id_seq;
create sequence if not exists public.sms_campaign_destinatari_id_seq;
create sequence if not exists public.tbi_cereri_id_seq;

-- ── FUNCTII ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION privat.cheie_integrari()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'vault', 'pg_temp'
AS $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'integrari_enc_key' limit 1;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_awburile_comenzii(p_order uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select nullif(concat_ws(' ',
           o.curiera_awb_number, o.curiera_partener_awb, o.dpd_awb_number, o.fan_courier_awb_number,
           o.sameday_awb_number, o.cargus_awb_number, o.gls_awb_number, o.woot_awb_number,
           o.colete_awb_number, o.pallex_awb_number, o.ecolet_awb_number, o.posta_awb_number,
           o.innoship_awb_number, o.packeta_packet_id, o.packeta_external_tracking,
           o.smartship_awb_number, o.shipo_awb_number, o.fedex_awb_number, o.ups_awb_number,
           o.dhl_awb_number, o.epacket_awb_number), '')
    from public.orders o
   where o.id = p_order;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_defalcarea_liniei(p_linie jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(p_linie->'personalizare'->'defalcare') = 'array' then (
    select jsonb_agg(jsonb_build_object(
             'eticheta', nullif(btrim(d.parte->>'eticheta'), ''),
             'detaliu', nullif(btrim(d.parte->>'detaliu'), ''),
             'suma', case when jsonb_typeof(d.parte->'suma') = 'number' then d.parte->'suma' end
           ) order by d.ord)
      from jsonb_array_elements(p_linie->'personalizare'->'defalcare') with ordinality as d(parte, ord)
     where jsonb_typeof(d.parte) = 'object'
  ) end;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_documentul_comenzii(o anyelement)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when nullif(btrim(coalesce(o.smartbill_invoice_number, '')), '') is not null
     and not privat.cont_e_document_de_test(o.smartbill_invoice_url) then
      jsonb_build_object(
        'casa', 'smartbill',
        'serie', o.smartbill_invoice_series,
        'numar', o.smartbill_invoice_number,
        'stornata', nullif(btrim(coalesce(o.smartbill_storno_number, '')), '') is not null,
        'storno_serie', o.smartbill_storno_series,
        'storno_numar', o.smartbill_storno_number,
        /* SmartBill da PDF-ul stornarii prin acelasi /invoice/pdf, cu seria ei. */
        'storno_descarcabil', nullif(btrim(coalesce(o.smartbill_storno_number, '')), '') is not null,
        'emisa_la', (
          select (min(x.creat_la) at time zone 'UTC')::date
            from public.operatii_externe x
           where x.business_id = o.business_id and x.order_id = o.id
             and x.fel = 'factura' and x.furnizor = 'smartbill' and x.stare = 'reusit'
             and x.referinta_externa = o.smartbill_invoice_number
        )
      )
    when nullif(btrim(coalesce(o.oblio_invoice_number, '')), '') is not null
     and not privat.cont_e_document_de_test(o.oblio_invoice_link) then
      jsonb_build_object(
        'casa', 'oblio',
        'serie', o.oblio_invoice_series,
        'numar', o.oblio_invoice_number,
        'stornata', nullif(btrim(coalesce(o.oblio_storno_number, '')), '') is not null,
        'storno_serie', o.oblio_storno_series,
        'storno_numar', o.oblio_storno_number,
        /* Oblio da stornarea ca document cu link propriu; fara link, nu se poate aduce. */
        'storno_descarcabil', nullif(btrim(coalesce(o.oblio_storno_number, '')), '') is not null
                              and nullif(btrim(coalesce(o.oblio_storno_link, '')), '') is not null
                              and not privat.cont_e_document_de_test(o.oblio_storno_link),
        'emisa_la', (
          select (min(x.creat_la) at time zone 'UTC')::date
            from public.operatii_externe x
           where x.business_id = o.business_id and x.order_id = o.id
             and x.fel = 'factura' and x.furnizor = 'oblio' and x.stare = 'reusit'
             and x.referinta_externa = o.oblio_invoice_number
        )
      )
    when nullif(btrim(coalesce(o.fgo_invoice_number, '')), '') is not null
     and not privat.cont_e_document_de_test(o.fgo_invoice_link) then
      jsonb_build_object(
        'casa', 'fgo',
        'serie', o.fgo_invoice_series,
        'numar', o.fgo_invoice_number,
        'stornata', nullif(btrim(coalesce(o.fgo_storno_number, '')), '') is not null,
        'storno_serie', o.fgo_storno_series,
        'storno_numar', o.fgo_storno_number,
        /* fGO nu pastreaza niciun link pentru stornare. */
        'storno_descarcabil', false,
        'emisa_la', null
      )
    when nullif(btrim(coalesce(o.facturis_invoice_key, '')), '') is not null
     and nullif(btrim(coalesce(o.facturis_invoice_number, '')), '') is not null then
      jsonb_build_object(
        'casa', 'facturis',
        'serie', o.facturis_invoice_series,
        'numar', o.facturis_invoice_number,
        'stornata', nullif(btrim(coalesce(o.facturis_storno_key, '')), '') is not null,
        'storno_serie', o.facturis_storno_series,
        'storno_numar', o.facturis_storno_number,
        /* Facturis da PDF-ul stornarii prin acelasi FacturiHtml, dupa id-ul ei. */
        'storno_descarcabil', nullif(btrim(coalesce(o.facturis_storno_key, '')), '') is not null
                              and nullif(btrim(coalesce(o.facturis_storno_number, '')), '') is not null,
        'emisa_la', (
          select (min(x.creat_la) at time zone 'UTC')::date
            from public.operatii_externe x
           where x.business_id = o.business_id and x.order_id = o.id
             and x.fel = 'factura' and x.furnizor = 'facturis' and x.stare = 'reusit'
             and x.referinta_externa = o.facturis_invoice_key
        )
      )
    when nullif(btrim(coalesce(o.factureaza_invoice_key, '')), '') is not null
     and nullif(btrim(coalesce(o.factureaza_invoice_number, '')), '') is not null
     /* Cheia `test:<id>` = document din sandbox-ul lor: nu e fiscal, deci nu e documentul comenzii. */
     and o.factureaza_invoice_key not like 'test:%' then
      jsonb_build_object(
        'casa', 'factureaza',
        'serie', o.factureaza_invoice_series,
        'numar', o.factureaza_invoice_number,
        'stornata', nullif(btrim(coalesce(o.factureaza_storno_key, '')), '') is not null,
        'storno_serie', o.factureaza_storno_series,
        'storno_numar', o.factureaza_storno_number,
        /* Factureaza.ro: PDF-ul stornarii se cere prin API, dupa id-ul ei, ca al facturii. */
        'storno_descarcabil', nullif(btrim(coalesce(o.factureaza_storno_key, '')), '') is not null
                              and nullif(btrim(coalesce(o.factureaza_storno_number, '')), '') is not null,
        'emisa_la', (
          select (min(x.creat_la) at time zone 'UTC')::date
            from public.operatii_externe x
           where x.business_id = o.business_id and x.order_id = o.id
             and x.fel = 'factura' and x.furnizor = 'factureaza' and x.stare = 'reusit'
             and x.referinta_externa = o.factureaza_invoice_key
        )
      )
    when nullif(btrim(coalesce(o.easybill_invoice_key, '')), '') is not null
     and nullif(btrim(coalesce(o.easybill_invoice_number, '')), '') is not null then
      jsonb_build_object(
        'casa', 'easybill',
        'serie', o.easybill_invoice_series,
        'numar', o.easybill_invoice_number,
        'stornata', nullif(btrim(coalesce(o.easybill_storno_key, '')), '') is not null,
        'storno_serie', o.easybill_storno_series,
        'storno_numar', o.easybill_storno_number,
        /* easybill: PDF-ul stornarii se cere prin API, dupa id-ul ei, ca al facturii. */
        'storno_descarcabil', nullif(btrim(coalesce(o.easybill_storno_key, '')), '') is not null
                              and nullif(btrim(coalesce(o.easybill_storno_number, '')), '') is not null,
        'emisa_la', (
          select (min(x.creat_la) at time zone 'UTC')::date
            from public.operatii_externe x
           where x.business_id = o.business_id and x.order_id = o.id
             and x.fel = 'factura' and x.furnizor = 'easybill' and x.stare = 'reusit'
             and x.referinta_externa = o.easybill_invoice_key
        )
      )
    else null
  end;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_e_document_de_test(p_adresa text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from unnest(array['testuat.fgo.ro']) as g(gazda)
     where position(g.gazda in lower(coalesce(p_adresa, ''))) > 0
  );
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_goleste_profilul()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.sters_la is not null and old.sters_la is null then
    new.telefon := null;
    new.adresa := null;
    delete from privat.cont_poza p where p.cont_id = new.id and p.business_id = new.business_id;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION privat.cont_inceputul_zilei()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select date_trunc('day', now() at time zone 'Europe/Bucharest') at time zone 'Europe/Bucharest';
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_ip_ascuns(p inet)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p is null then null
    when family(p) = 4 then
      split_part(host(p), '.', 1) || '.' || split_part(host(p), '.', 2) || '.x.x'
    else
      host(network(set_masklen(p, 32))) || 'x'
  end;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_ip_sigur(p text)
 RETURNS inet
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p is null or btrim(p) = '' then
    return null;
  end if;
  return p::inet;
exception when others then
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION privat.cont_normalizeaza(p_fel text, p_valoare text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_fel
    when 'telefon' then nullif(public.normalize_phone(coalesce(p_valoare, '')), '')
    when 'email' then (
      select e from (select lower(btrim(coalesce(p_valoare, ''))) as e) t
       where
         /* Exact UN arond, si nimic inainte de el care sa poata desparti o lista. */
         t.e ~ '^[^@[:space:],;<>"\\]+@[^@[:space:],;<>"\\]+\.[a-z]{2,}$'
         /* ⚠ Plafon de lungime: indexul btree refuza cheile peste ~2700 de octeti,
            iar refuzul ar fi venit ca EROARE, nu ca raspuns, adica un raspuns
            deosebit de restul, adica un oracol. */
         and length(t.e) <= 254
    )
  end;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_personalizarea_liniei(p_linie jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(p_linie->'customization') = 'object' then (
    select jsonb_agg(jsonb_build_object(
             'eticheta', coalesce(nullif(btrim(e.intrare->>'label'), ''), 'Personalizare'),
             'valoare', case when f.fisier then null else f.text end,
             'fisiere', case when f.fisier then f.cate else null end
           ) order by e.ord)
      from jsonb_each(p_linie->'customization') with ordinality as e(cheie, intrare, ord)
      cross join lateral (
        select
          coalesce(e.intrare->>'type', '') in ('image', 'fisier')
            or jsonb_typeof(e.intrare->'value') = 'array'
            or coalesce(e.intrare->>'value', '') ~* '^(https?://|products/customizations/)' as fisier,
          case
            when jsonb_typeof(e.intrare->'value') = 'array' then jsonb_array_length(e.intrare->'value')
            when nullif(btrim(coalesce(e.intrare->>'value', '')), '') is null then 0
            else 1
          end as cate,
          case
            when jsonb_typeof(e.intrare->'value') in ('string', 'number', 'boolean')
              then nullif(btrim(e.intrare->>'value'), '')
          end as text
      ) f
     where jsonb_typeof(e.intrare) = 'object'
       and ((f.fisier and f.cate > 0) or (not f.fisier and f.text is not null))
  ) end;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_potrivire_destinatar(p_tipar text, p_nume text, p_telefon text, p_awburi text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select
    lower(public.fara_diacritice(coalesce(p_nume, ''))) like p_tipar
    or (length(v.cuvant) >= 4 and lower(coalesce(p_awburi, '')) like p_tipar)
    or (v.cuvant ~ '^[0-9+]+$' and length(v.cifre) >= 6 and t.forme like '%' || v.cifre || '%')
  from (select btrim(p_tipar, '%') as cuvant, regexp_replace(p_tipar, '[^0-9]', '', 'g') as cifre) v,
       (select d.c || ' 0' || d.n || ' 40' || d.n || ' 0040' || d.n as forme
          from (select x.c, regexp_replace(x.c, '^(0040|40|0)', '') as n
                  from (select regexp_replace(coalesce(p_telefon, ''), '[^0-9]', '', 'g') as c) x) d) t;
$function$
;

CREATE OR REPLACE FUNCTION privat.cont_reguli_sesiune()
 RETURNS TABLE(viata_absoluta interval, inactivitate interval, rotire_dupa interval, gratie_rotire interval)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select interval '30 days', interval '14 days', interval '24 hours', interval '30 seconds';
$function$
;

CREATE OR REPLACE FUNCTION privat.cripteaza(p_val text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'extensions', 'public', 'pg_temp'
AS $function$
begin
  if p_val is null or p_val = '' or p_val like 'enc.v1.%' then return p_val; end if;
  return 'enc.v1.' || encode(
    pgp_sym_encrypt(p_val, privat.cheie_integrari(),
                    'compress-algo=0, s2k-mode=0, cipher-algo=aes256'), 'base64');
end $function$
;

CREATE OR REPLACE FUNCTION privat.cripteaza_config(p_cfg jsonb, p_cai text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'extensions', 'public', 'pg_temp'
AS $function$
declare cale text; parti text[]; v text; r jsonb := p_cfg;
begin
  if p_cfg is null or jsonb_typeof(p_cfg) <> 'object' then return p_cfg; end if;
  foreach cale in array p_cai loop
    parti := string_to_array(cale, '.');
    if jsonb_typeof(r #> parti) = 'string' then
      v := r #>> parti;
      if v <> '' then r := jsonb_set(r, parti, to_jsonb(privat.cripteaza(v))); end if;
    end if;
  end loop;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION privat.cripteaza_rand(p_rand jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
declare m record; r jsonb := p_rand;
begin
  for m in select coloana, array_agg(cale) as cai from privat.campuri_secrete group by coloana loop
    if jsonb_typeof(r -> m.coloana) = 'object' then
      r := jsonb_set(r, array[m.coloana], privat.cripteaza_config(r -> m.coloana, m.cai));
    end if;
  end loop;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION privat.decripteaza(p_val text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'extensions', 'public', 'pg_temp'
AS $function$
begin
  if p_val is null or p_val not like 'enc.v1.%' then return p_val; end if;
  return pgp_sym_decrypt(decode(substring(p_val from 8), 'base64'), privat.cheie_integrari());
exception when others then
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION privat.decripteaza_config(p_cfg jsonb, p_cai text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'extensions', 'public', 'pg_temp'
AS $function$
declare cale text; parti text[]; v text; d text; r jsonb := p_cfg;
begin
  -- Vederea e `security_invoker`, deci functia ruleaza cu rolul apelantului:
  -- `anon`/`authenticated` cand cererea vine din browser SAU de pe server cu
  -- clientul utilizatorului, `service_role` prin `createAdminClient()`.
  -- Verificarea e pe rolurile de client, nu pe `= 'service_role'`, ca migratiile
  -- si consola SQL (rulate ca `postgres`) sa vada in continuare datele.
  if current_user in ('anon', 'authenticated') then return p_cfg; end if;

  if p_cfg is null or jsonb_typeof(p_cfg) <> 'object' then return p_cfg; end if;
  foreach cale in array p_cai loop
    parti := string_to_array(cale, '.');
    if jsonb_typeof(r #> parti) = 'string' then
      v := r #>> parti;
      if v like 'enc.v1.%' then
        d := privat.decripteaza(v);
        r := jsonb_set(r, parti, to_jsonb(coalesce(d, '')));
      end if;
    end if;
  end loop;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION privat.pazeste_secretele(vechi jsonb, nou jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
declare
  r          record;
  parti      text[];
  v_vechi    text;
  v_nou      text;
  conf_nou   jsonb;
  rezultat   jsonb := nou;
  salvate    text[] := '{}';
begin
  if vechi is null or nou is null then
    return nou;
  end if;

  for r in select coloana, cale from privat.campuri_secrete loop
    conf_nou := rezultat -> r.coloana;

    if conf_nou is null or conf_nou = '{}'::jsonb then
      continue;
    end if;

    parti := string_to_array(r.cale, '.');

    v_vechi := vechi -> r.coloana #>> parti;
    v_nou   := conf_nou #>> parti;

    if v_vechi is not null and v_vechi <> ''
       and (v_nou is null or v_nou = '')
    then
      rezultat := jsonb_set(rezultat, array[r.coloana] || parti, to_jsonb(v_vechi), true);
      salvate := salvate || (r.coloana || '.' || r.cale);
    end if;
  end loop;

  if array_length(salvate, 1) > 0 then
    raise warning 'paza secretelor: am pastrat % la o scriere care le-ar fi sters', salvate;
    begin
      insert into public.error_logs (action, message, details, business_id, severity)
      values (
        'store_settings/paza-secrete',
        'O scriere ar fi sters acreditari. Au fost pastrate; scriitorul trebuie reparat.',
        jsonb_build_object('campuri', to_jsonb(salvate)),
        (nou ->> 'business_id')::uuid,
        'critical'
      );
    exception when others then
      null;
    end;
  end if;

  return rezultat;
end
$function$
;

CREATE OR REPLACE FUNCTION privat.reconstruieste_store_settings()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
declare col record; lista text := ''; cai text;
begin
  for col in select column_name from information_schema.columns
             where table_schema='privat' and table_name='store_settings' order by ordinal_position loop
    select array_agg(cale)::text into cai from privat.campuri_secrete where coloana = col.column_name;
    lista := lista || case when lista='' then '' else ', ' end ||
      case when cai is null then quote_ident(col.column_name)
           else 'privat.decripteaza_config('||quote_ident(col.column_name)||', '||
                quote_literal(cai)||'::text[]) as '||quote_ident(col.column_name) end;
  end loop;
  execute 'create or replace view public.store_settings with (security_invoker = true) as select '
          || lista || ' from privat.store_settings';
  -- Valorile implicite NU se mostenesc: fara ele, un insert care nu numeste
  -- `currency` ar trimite NULL intr-o coloana NOT NULL.
  for col in select column_name, column_default from information_schema.columns
             where table_schema='privat' and table_name='store_settings' and column_default is not null loop
    execute format('alter view public.store_settings alter column %I set default %s',
                   col.column_name, col.column_default);
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION privat.reconstruieste_store_settings_upd()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
declare lista text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into lista
  from information_schema.columns where table_schema='privat' and table_name='store_settings';
  execute format($f$
    create or replace function privat.store_settings_upd() returns trigger
    language plpgsql set search_path = privat, public, pg_temp as $c$
    declare j jsonb;
    begin
      j := privat.cripteaza_rand(to_jsonb(new));
      update privat.store_settings s
         set (%s) = (select r.* from jsonb_populate_record(null::privat.store_settings, j) r)
       where s.id = old.id;
      return new;
    end $c$;
  $f$, lista);
end $function$
;

CREATE OR REPLACE FUNCTION privat.store_settings_del()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
begin
  delete from privat.store_settings where id = old.id;
  return old;
end $function$
;

CREATE OR REPLACE FUNCTION privat.store_settings_ins()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
declare j jsonb;
begin
  j := privat.cripteaza_rand(to_jsonb(new));
  insert into privat.store_settings
  select * from jsonb_populate_record(null::privat.store_settings, j);
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION privat.store_settings_upd()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'privat', 'public', 'pg_temp'
AS $function$
    declare j jsonb;
    begin
      j := privat.cripteaza_rand(to_jsonb(new));
      update privat.store_settings s
         set (id, business_id, currency, shipping_enabled, free_shipping_threshold, default_shipping_cost, shipping_zones, payment_methods, min_order_amount, store_policies, created_at, updated_at, page_content, order_number_format, order_counter, vat_enabled, vat_rate, prices_include_vat, show_vat_breakdown, notifications_config, smso_config, smartbill_config, stripe_config, netopia_config, woot_config, colete_config, oblio_config, fgo_config, cargus_config, dpd_config, fan_courier_config, sameday_config, marketing_config, ipay_config, abandoned_cart_enabled, abandoned_cart_automation, google_merchant_config, card_discount_config, cookie_banner_config, notice_config, google_analytics_config, mailchimp_config, brevo_config, klaviyo_config, returns_config, klarna_config, revolut_config, olx_config, aboutyou_config, trendyol_config, email_config, cod_discount_config, shipping_classes, shipping_rules, storefront_design, storefront_design_draft, storefront_design_pub_at, cod_fee_config, show_vat_label, gls_config, pallex_config, ecolet_config, facebook_feeds, posta_config, innoship_config, packeta_config, smartship_config, shipo_config, fedex_config, ups_config, dhl_config, emag_config, gpsr_config, pepita_config, meta_capi_config, tiktok_capi_config, cont_client_config, curiera_config, epacket_config, easysales_config, tbi_config, facturis_config, factureaza_config, easybill_config, saga_config, themarketer_config, suport_config) = (select r.* from jsonb_populate_record(null::privat.store_settings, j) r)
       where s.id = old.id;
      return new;
    end $function$
;

CREATE OR REPLACE FUNCTION privat.sursa_anonimizata(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then p
    else (p
           - 'ga_client_id' - 'ga_sesiuni' - 'fbp' - 'fbc' - 'fbclid' - 'gclid' - 'ttclid'
           - 'ttp' - 'msclkid' - 'mc_tc' - 'user_agent' - 'landing' - 'referrer'
           - 'utm_term' - 'utm_content' - 'ip' - 'client_ip'
           - 'consimtamant_citit' - 'consimtamant_analiza' - 'consimtamant_marketing')
      || jsonb_strip_nulls(jsonb_build_object(
           'gclid', case when nullif(p ->> 'gclid', '') is not null then 'anonimizat' end,
           'fbclid', case when nullif(p ->> 'fbclid', '') is not null then 'anonimizat' end,
           'ttclid', case when nullif(p ->> 'ttclid', '') is not null then 'anonimizat' end,
           'msclkid', case when nullif(p ->> 'msclkid', '') is not null then 'anonimizat' end,
           'referrer', substring(p ->> 'referrer' from '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]+')))
  end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_ceas_pentru_listare(p_business_id uuid, p_style_key text, p_listare_id uuid, p_dorit text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_gen integer;
begin
  perform 1 from public.aboutyou_ceas_stare
   where business_id = p_business_id and style_key = p_style_key
     for update;

  if not exists (
    select 1 from public.aboutyou_listings
     where id = p_listare_id and business_id = p_business_id and style_key = p_style_key
  ) then
    return null;
  end if;

  insert into public.aboutyou_ceas_stare (business_id, style_key, generatie, dorit)
  values (p_business_id, p_style_key, 1, p_dorit)
  on conflict (business_id, style_key)
  do update set generatie = public.aboutyou_ceas_stare.generatie + 1,
                dorit = p_dorit,
                actualizat_la = now()
  returning generatie into v_gen;

  update public.aboutyou_listings
     set status_generatie = v_gen, status_dorit = p_dorit
   where id = p_listare_id;

  return v_gen;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_ceas_pentru_reasertare(p_business_id uuid, p_style_key text, p_generatie_asteptata integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ceas integer;
  v_gen integer;
begin
  select generatie into v_ceas
    from public.aboutyou_ceas_stare
   where business_id = p_business_id and style_key = p_style_key
     for update;
  if not found then
    return null;
  end if;

  if p_generatie_asteptata is null or v_ceas <> p_generatie_asteptata then
    return null;
  end if;

  update public.aboutyou_ceas_stare
     set generatie = generatie + 1, dorit = 'inactive', actualizat_la = now()
   where business_id = p_business_id and style_key = p_style_key
  returning generatie into v_gen;

  return v_gen;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_ceas_urmator(p_business_id uuid, p_style_key text, p_dorit text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_gen integer;
begin
  insert into public.aboutyou_ceas_stare (business_id, style_key, generatie, dorit)
  values (p_business_id, p_style_key, 1, p_dorit)
  on conflict (business_id, style_key)
  do update set generatie = public.aboutyou_ceas_stare.generatie + 1,
                dorit = p_dorit,
                actualizat_la = now()
  returning generatie into v_gen;

  update public.aboutyou_listings
     set status_generatie = v_gen, status_dorit = p_dorit
   where business_id = p_business_id and style_key = p_style_key;

  return v_gen;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_elibereaza_anulari(p_business_id uuid, p_order_number text, p_linii jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rand public.aboutyou_orders%rowtype;
  v_deja jsonb;
  v_noi jsonb;
  v_produse jsonb;
  v_variante jsonb;
  v_deja_eliberat_tot boolean;
begin
  select * into v_rand
    from public.aboutyou_orders
   where business_id = p_business_id
     and aboutyou_order_number = p_order_number
   for update;

  if not found then
    return jsonb_build_object('stare', 'lipsa', 'eliberate', 0);
  end if;

  v_deja := coalesce(v_rand.anulate_eliberate, '[]'::jsonb);

  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_noi
    from jsonb_array_elements(coalesce(p_linii, '[]'::jsonb)) as l
   where not (v_deja @> to_jsonb(array[l->>'linie_cheie']));

  if jsonb_array_length(v_noi) = 0 then
    return jsonb_build_object('stare', 'deja', 'eliberate', 0);
  end if;

  -- Rezervarea intreaga a fost deja intoarsa pe raft de calea de comanda
  -- (elibereaza_stoc_comanda pune stoc_eliberat_la). Mai eliberam o data pe linie ar umfla
  -- stocul cu exact cantitatea anulata.
  v_deja_eliberat_tot := false;
  if v_rand.order_id is not null then
    select o.stoc_eliberat_la is not null into v_deja_eliberat_tot
      from public.orders o where o.id = v_rand.order_id;
  end if;

  if coalesce(v_deja_eliberat_tot, false) then
    update public.aboutyou_orders
       set anulate_eliberate = v_deja || (
             select coalesce(jsonb_agg(l->>'linie_cheie'), '[]'::jsonb)
               from jsonb_array_elements(v_noi) as l),
           updated_at = now()
     where id = v_rand.id;
    return jsonb_build_object('stare', 'acoperit-de-comanda', 'eliberate', 0,
                              'marcate', jsonb_array_length(v_noi));
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', q)), '[]'::jsonb)
    into v_produse
    from (
      select l->>'product_id' as pid, sum((l->>'quantity')::int) as q
        from jsonb_array_elements(v_noi) as l
       where l->>'product_id' is not null
       group by l->>'product_id'
    ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', pid, 'variant_title', vt, 'quantity', q)), '[]'::jsonb)
    into v_variante
    from (
      select l->>'product_id' as pid, l->>'variant_title' as vt, sum((l->>'quantity')::int) as q
        from jsonb_array_elements(v_noi) as l
       where l->>'product_id' is not null
         and coalesce(l->>'variant_title', '') <> ''
       group by l->>'product_id', l->>'variant_title'
    ) s;

  perform public.elibereaza_stoc_complet(
    case when jsonb_array_length(v_variante) > 0 then '[]'::jsonb else v_produse end,
    v_variante);

  update public.aboutyou_orders
     set anulate_eliberate = v_deja || (
           select coalesce(jsonb_agg(l->>'linie_cheie'), '[]'::jsonb)
             from jsonb_array_elements(v_noi) as l),
         updated_at = now()
   where id = v_rand.id;

  return jsonb_build_object('stare', 'eliberat', 'eliberate', jsonb_array_length(v_noi));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_generatie_noua(p_listing_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_gen integer;
begin
  update public.aboutyou_listings
     set generatie = generatie + 1, updated_at = now()
   where id = p_listing_id
  returning generatie into v_gen;
  return v_gen;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_incheie_scoaterea(p_business_id uuid, p_style_key text, p_generatie integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ceas integer;
  v_listing uuid;
  v_product uuid;
begin
  select generatie into v_ceas
    from public.aboutyou_ceas_stare
   where business_id = p_business_id and style_key = p_style_key
     for update;

  if not found then
    return 'fara-ceas';
  end if;

  if p_generatie is null or p_generatie <> v_ceas then
    return 'depasit';
  end if;

  select id, product_id into v_listing, v_product
    from public.aboutyou_listings
   where business_id = p_business_id and style_key = p_style_key
     for update;
  if not found then
    return 'lipsa';
  end if;

  insert into public.aboutyou_sku_istoric (business_id, sku, product_id, variant_title, scos_la)
  select v.business_id, v.sku, v.product_id, v.variant_title, now()
    from public.aboutyou_variants v
   where v.listing_id = v_listing
  on conflict (business_id, sku)
  do update set product_id = excluded.product_id,
                variant_title = excluded.variant_title,
                scos_la = excluded.scos_la;

  insert into public.aboutyou_listari_scoase
    (business_id, style_key, product_id, status_generatie, scos_la, reasertari)
  values (p_business_id, p_style_key, v_product, v_ceas, now(), 0)
  on conflict (business_id, style_key)
  do update set product_id = excluded.product_id,
                status_generatie = excluded.status_generatie,
                scos_la = excluded.scos_la,
                reasertari = 0;

  delete from public.aboutyou_listings where id = v_listing;
  return 'sters';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_marcheaza_aprobarea()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'UPDATE' then
    new.aprobat_odata := coalesce(old.aprobat_odata, false) or coalesce(new.aprobat_odata, false);
  end if;

  if tg_op = 'INSERT' then
    new.aprobat_odata := coalesce(new.aprobat_odata, false) or coalesce((
      select c.aprobat_odata from public.aboutyou_ceas_stare c
       where c.business_id = new.business_id and c.style_key = new.style_key
    ), false);
  end if;

  if new.status in ('active', 'published', 'pending_active', 'problem') then
    new.aprobat_odata := true;
  end if;

  if new.aprobat_odata then
    insert into public.aboutyou_ceas_stare (business_id, style_key, generatie, aprobat_odata)
    values (new.business_id, new.style_key, 0, true)
    on conflict (business_id, style_key) do update set aprobat_odata = true;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_marcheaza_listarea()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.product_id is null or new.remote_poate_exista is not true then
    return new;
  end if;
  insert into public.aboutyou_intentii (business_id, product_id, op)
  values (new.business_id, new.product_id, 'upsert')
  on conflict (business_id, product_id, op)
  do update set creat_la = now(), recuperari = 0, status = 'deschis', last_error = null;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_marcheaza_modificarea()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ops text[] := '{}';
  v_op text;
begin
  if not exists (
    select 1 from public.aboutyou_listings l
     where l.product_id = new.id and l.business_id = new.business_id
  ) then
    return new;
  end if;

  if new.name is distinct from old.name
     or new.description is distinct from old.description
     or new.images is distinct from old.images
     or new.category is distinct from old.category
     or new.sku is distinct from old.sku
     or new.weight_grams is distinct from old.weight_grams
     or new.page_sections is distinct from old.page_sections
     or new.is_active is distinct from old.is_active then
    v_ops := array_append(v_ops, 'upsert');
  end if;

  if new.stock_quantity is distinct from old.stock_quantity
     or new.track_inventory is distinct from old.track_inventory then
    v_ops := array_append(v_ops, 'stock');
  end if;

  if new.price is distinct from old.price
     or new.compare_at_price is distinct from old.compare_at_price then
    v_ops := array_append(v_ops, 'price');
  end if;

  foreach v_op in array v_ops loop
    insert into public.aboutyou_intentii (business_id, product_id, op)
    values (new.business_id, new.id, v_op)
    on conflict (business_id, product_id, op)
    do update set creat_la = now(), recuperari = 0, status = 'deschis', last_error = null;
  end loop;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_marcheaza_varianta()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.product_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.aboutyou_listings l
     where l.id = new.listing_id and l.remote_poate_exista
  ) then
    return new;
  end if;
  insert into public.aboutyou_intentii (business_id, product_id, op)
  values (new.business_id, new.product_id, 'upsert')
  on conflict (business_id, product_id, op)
  do update set creat_la = now(), recuperari = 0, status = 'deschis', last_error = null;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_repune_stoc_retur(p_business_id uuid, p_retur_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_r public.aboutyou_retururi%rowtype;
begin
  select * into v_r
    from public.aboutyou_retururi
   where id = p_retur_id and business_id = p_business_id
   for update;

  if not found then
    return jsonb_build_object('stare', 'lipsa', 'pus', 0);
  end if;

  if v_r.repus_in_stoc_la is not null then
    return jsonb_build_object('stare', 'deja', 'pus', 0);
  end if;

  if v_r.product_id is null then
    return jsonb_build_object('stare', 'fara-produs', 'pus', 0);
  end if;

  if coalesce(v_r.variant_title, '') <> '' then
    perform public.elibereaza_stoc_complet(
      '[]'::jsonb,
      jsonb_build_array(jsonb_build_object(
        'product_id', v_r.product_id, 'variant_title', v_r.variant_title, 'quantity', v_r.quantity)));
  else
    perform public.elibereaza_stoc_complet(
      jsonb_build_array(jsonb_build_object('product_id', v_r.product_id, 'quantity', v_r.quantity)),
      '[]'::jsonb);
  end if;

  update public.aboutyou_retururi
     set repus_in_stoc_la = now(), updated_at = now()
   where id = v_r.id;

  return jsonb_build_object('stare', 'pus', 'pus', v_r.quantity);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_salveaza_listarea(p_business_id uuid, p_style_key text, p_product_id uuid, p_campuri jsonb, p_randuri jsonb, p_listare_asteptata uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_status text;
  v_categorie integer;
  v_aprobat boolean;
  v_gen integer;
  v_nou boolean := false;
  v_chei text;
  v_straina text;
  v_skuri text[];
  v_variante jsonb;
  c_in_asteptare constant text[] := array['pending_approval', 'draft_pending'];
begin
  select id, status, category_id, aprobat_odata
    into v_id, v_status, v_categorie, v_aprobat
    from public.aboutyou_listings
   where business_id = p_business_id and style_key = p_style_key
     for update;

  if found then
    if p_listare_asteptata is null or v_id <> p_listare_asteptata then
      return jsonb_build_object('stare', 'depasit');
    end if;
  else
    if p_listare_asteptata is not null then
      return jsonb_build_object('stare', 'depasit');
    end if;

    v_gen := public.aboutyou_ceas_urmator(p_business_id, p_style_key, null);

    insert into public.aboutyou_listings
      (business_id, product_id, style_key, status, status_generatie)
    values (p_business_id, p_product_id, p_style_key, 'local', v_gen)
    on conflict (business_id, style_key) do nothing
    returning id, aprobat_odata into v_id, v_aprobat;

    if v_id is null then
      return jsonb_build_object('stare', 'depasit');
    end if;
    v_nou := true;
    v_status := 'local';
    v_categorie := null;
  end if;

  v_aprobat := coalesce(v_aprobat, false) or coalesce((
    select c.aprobat_odata from public.aboutyou_ceas_stare c
     where c.business_id = p_business_id and c.style_key = p_style_key
  ), false);

  if v_aprobat or v_status = any(c_in_asteptare) then
    if v_categorie is not null
       and (p_campuri->>'category_id') is not null
       and (p_campuri->>'category_id')::integer <> v_categorie then
      return jsonb_build_object('stare', 'categorie-blocata', 'asteptam', v_aprobat is not true);
    end if;

    select array_agg(distinct v.sku order by v.sku) into v_skuri
      from jsonb_array_elements(p_randuri) as r
      join public.aboutyou_variants v
        on v.listing_id = v_id and v.sku = r->>'sku'
     where v.size_id is not null
       and (v.size_id is distinct from (r->>'size_id')::integer
         or v.second_size_id is distinct from (r->>'second_size_id')::integer);
    if v_skuri is not null and array_length(v_skuri, 1) > 0 then
      return jsonb_build_object(
        'stare', 'marime-blocata', 'skuri', to_jsonb(v_skuri), 'asteptam', v_aprobat is not true);
    end if;
  end if;

  select string_agg(quote_ident(k), ', ') into v_chei
    from jsonb_object_keys(p_campuri) as k;
  if v_chei is null then
    return jsonb_build_object('stare', 'fara-campuri');
  end if;

  select k into v_straina
    from jsonb_object_keys(p_campuri) as k
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'aboutyou_listings'
        and c.column_name = k
   )
   limit 1;
  if v_straina is not null then
    raise exception 'camp necunoscut pe aboutyou_listings: %', v_straina;
  end if;

  execute format(
    'update public.aboutyou_listings set (%s) = '
    || '(select %s from jsonb_populate_record(null::public.aboutyou_listings, $1)) where id = $2',
    v_chei, v_chei)
  using p_campuri, v_id;

  v_variante := public.aboutyou_salveaza_variante(p_business_id, v_id, p_randuri);

  return jsonb_build_object(
    'stare', 'scris', 'listing_id', v_id, 'nou', v_nou, 'variante', v_variante);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aboutyou_salveaza_variante(p_business_id uuid, p_listing_id uuid, p_randuri jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_skuri text[];
  v_sterse integer;
  v_scrise integer;
begin
  if p_randuri is null or jsonb_array_length(p_randuri) = 0 then
    return jsonb_build_object('stare', 'nimic', 'scrise', 0);
  end if;

  perform 1 from public.aboutyou_listings
   where id = p_listing_id and business_id = p_business_id for update;
  if not found then
    return jsonb_build_object('stare', 'lipsa', 'scrise', 0);
  end if;

  select array_agg(r->>'sku') into v_skuri from jsonb_array_elements(p_randuri) as r;

  delete from public.aboutyou_variants
   where listing_id = p_listing_id and sku = any(v_skuri);
  get diagnostics v_sterse = row_count;

  insert into public.aboutyou_variants (
    listing_id, business_id, product_id, sku, ean, size_id, second_size_id,
    color_id, quantity, retail_price_eur, sale_price_eur, enabled, variant_title)
  select
    p_listing_id, p_business_id, (r->>'product_id')::uuid, r->>'sku', r->>'ean',
    (r->>'size_id')::int, (r->>'second_size_id')::int, (r->>'color_id')::int,
    (r->>'quantity')::int, (r->>'retail_price_eur')::numeric, (r->>'sale_price_eur')::numeric,
    coalesce((r->>'enabled')::boolean, true), r->>'variant_title'
  from jsonb_array_elements(p_randuri) as r;
  get diagnostics v_scrise = row_count;

  return jsonb_build_object('stare', 'scris', 'sterse', v_sterse, 'scrise', v_scrise);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.adauga_stoc_rezervat(p_order_id uuid, p_produse jsonb, p_variante jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rez jsonb;
begin
  select stoc_rezervat into v_rez from public.orders where id = p_order_id for update;
  if not found then return; end if;
  if v_rez is null then return; end if;

  update public.orders
     set stoc_rezervat = jsonb_build_object(
           'produse',  coalesce(v_rez->'produse',  '[]'::jsonb) || coalesce(p_produse,  '[]'::jsonb),
           'variante', coalesce(v_rez->'variante', '[]'::jsonb) || coalesce(p_variante, '[]'::jsonb))
   where id = p_order_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.agregeaza_analitice(p_zile integer DEFAULT 2)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_de_la date := (now() at time zone 'Europe/Bucharest')::date - greatest(coalesce(p_zile, 2), 1) + 1;
  v_scrise int;
begin
  delete from public.business_daily_stats where zi >= v_de_la;

  insert into public.business_daily_stats (business_id, zi, event_type, device, source, nr)
  select a.business_id,
         (a.created_at at time zone 'Europe/Bucharest')::date as zi,
         a.event_type,
         coalesce(a.device, ''),
         coalesce(a.source, ''),
         count(*)
    from public.site_analytics a
   where (a.created_at at time zone 'Europe/Bucharest')::date >= v_de_la
     and exists (select 1 from public.businesses b where b.id = a.business_id)
   group by 1, 2, 3, 4, 5;

  get diagnostics v_scrise = row_count;

  delete from public.analitice_zilnic where zi >= v_de_la;

  insert into public.analitice_zilnic (
    business_id, zi, vizitatori, sesiuni, afisari, sesiuni_cu_comanda,
    sesiuni_cu_produs, sesiuni_cu_cos, sesiuni_cu_checkout)
  select a.business_id,
         (a.created_at at time zone 'Europe/Bucharest')::date as zi,
         count(distinct a.visitor_id),
         count(distinct a.session_id),
         count(*) filter (where a.event_type = 'visit'),
         count(distinct a.session_id) filter (where a.event_type = 'purchase'),
         count(distinct a.session_id) filter (where a.event_type = 'product_view'),
         count(distinct a.session_id) filter (where a.event_type = 'add_to_cart'),
         count(distinct a.session_id) filter (where a.event_type = 'begin_checkout')
    from public.site_analytics a
   where (a.created_at at time zone 'Europe/Bucharest')::date >= v_de_la
     and a.session_id is not null
     and exists (select 1 from public.businesses b where b.id = a.business_id)
   group by 1, 2;

  delete from public.analitice_zilnic_sursa where zi >= v_de_la;

  insert into public.analitice_zilnic_sursa (business_id, zi, source, device, sesiuni, sesiuni_cu_comanda, vanzari)
  with prima as (
    select distinct on (a.business_id, a.session_id)
           a.business_id, a.session_id,
           (a.created_at at time zone 'Europe/Bucharest')::date as zi,
           coalesce(a.source, '') as source,
           coalesce(a.device, '') as device
      from public.site_analytics a
     where (a.created_at at time zone 'Europe/Bucharest')::date >= v_de_la
       and a.session_id is not null
       and exists (select 1 from public.businesses b where b.id = a.business_id)
     order by a.business_id, a.session_id, a.created_at
  ),
  cumparaturi as (
    select business_id, session_id, sum(coalesce(valoare, 0)) as valoare, count(*) as cate
      from public.site_analytics
     where event_type = 'purchase'
       and (created_at at time zone 'Europe/Bucharest')::date >= v_de_la
       and session_id is not null
     group by 1, 2
  )
  select p.business_id, p.zi, p.source, p.device,
         count(*),
         count(*) filter (where c.session_id is not null),
         round(coalesce(sum(c.valoare), 0), 2)
    from prima p
    left join cumparaturi c on c.business_id = p.business_id and c.session_id = p.session_id
   group by 1, 2, 3, 4;

  return v_scrise;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.ajusteaza_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_biz uuid; v_marcaj timestamptz; v_eliberat timestamptz; v_rez jsonb;
  v_cons_p jsonb := '[]'::jsonb; v_cons_v jsonb := '[]'::jsonb;
  v_elib_p jsonb := '[]'::jsonb; v_elib_v jsonb := '[]'::jsonb;
  v_luat jsonb; v_nou_p jsonb; v_nou_v jsonb; v_straine int;
begin
  if p_business_id is null then
    return jsonb_build_object('gasit', false, 'motiv', 'business_id lipsa');
  end if;

  select business_id, stoc_marketplace_la, stoc_eliberat_la, stoc_rezervat
    into v_biz, v_marcaj, v_eliberat, v_rez
    from public.orders where id = p_order_id for update;
  if not found then return jsonb_build_object('gasit', false); end if;
  if v_biz is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;

  select count(*) into v_straine from (
      select (e->>'product_id')::uuid as pid
        from jsonb_array_elements(coalesce(p_produse,'[]'::jsonb)) e where e->>'product_id' is not null
      union
      select (e->>'product_id')::uuid
        from jsonb_array_elements(coalesce(p_variante,'[]'::jsonb)) e where e->>'product_id' is not null
    ) t
   where not exists (select 1 from public.products p where p.id = t.pid and p.business_id = v_biz);
  if v_straine > 0 then
    return jsonb_build_object('gasit', false, 'motiv', 'produse din alt magazin', 'straine', v_straine);
  end if;

  if v_marcaj is null then return jsonb_build_object('gasit', true, 'neconsumat', true, 'schimbat', false); end if;
  if v_eliberat is not null then return jsonb_build_object('gasit', true, 'eliberat', true, 'schimbat', false); end if;

  with vechi as (
    select (e->>'product_id')::uuid as pid, sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as q
      from jsonb_array_elements(coalesce(v_rez->'produse','[]'::jsonb)) e where e->>'product_id' is not null group by 1
  ), nou as (
    select (e->>'product_id')::uuid as pid, sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as q
      from jsonb_array_elements(coalesce(p_produse,'[]'::jsonb)) e where e->>'product_id' is not null group by 1
  ), dif as (
    select coalesce(n.pid, v.pid) as pid, coalesce(n.q,0) - coalesce(v.q,0) as d
      from nou n full join vechi v on v.pid = n.pid
  )
  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', d)) filter (where d > 0), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', -d)) filter (where d < 0), '[]'::jsonb)
    into v_cons_p, v_elib_p from dif;

  with vechi as (
    select (e->>'product_id')::uuid as pid, e->>'variant_title' as titlu,
           sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as q
      from jsonb_array_elements(coalesce(v_rez->'variante','[]'::jsonb)) e
     where e->>'product_id' is not null and e->>'variant_title' is not null group by 1,2
  ), nou as (
    select (e->>'product_id')::uuid as pid, e->>'variant_title' as titlu,
           sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as q
      from jsonb_array_elements(coalesce(p_variante,'[]'::jsonb)) e
     where e->>'product_id' is not null and e->>'variant_title' is not null group by 1,2
  ), dif as (
    select coalesce(n.pid, v.pid) as pid, coalesce(n.titlu, v.titlu) as titlu,
           coalesce(n.q,0) - coalesce(v.q,0) as d
      from nou n full join vechi v on v.pid = n.pid and v.titlu = n.titlu
  )
  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'variant_title', titlu, 'quantity', d)) filter (where d > 0), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'variant_title', titlu, 'quantity', -d)) filter (where d < 0), '[]'::jsonb)
    into v_cons_v, v_elib_v from dif;

  if jsonb_array_length(v_cons_p) = 0 and jsonb_array_length(v_cons_v) = 0
     and jsonb_array_length(v_elib_p) = 0 and jsonb_array_length(v_elib_v) = 0 then
    return jsonb_build_object('gasit', true, 'schimbat', false);
  end if;

  perform public.elibereaza_stoc_complet(v_elib_p, v_elib_v);
  v_luat := public.consuma_stoc_marketplace(v_cons_p, v_cons_v);

  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', q)), '[]'::jsonb)
    into v_nou_p from (
      select pid, sum(q)::int as q from (
        select (e->>'product_id')::uuid as pid, coalesce((e->>'quantity')::int,0) as q
          from jsonb_array_elements(coalesce(v_rez->'produse','[]'::jsonb)) e where e->>'product_id' is not null
        union all
        select (e->>'product_id')::uuid, coalesce((e->>'quantity')::int,0)
          from jsonb_array_elements(coalesce(v_luat->'consumat'->'produse','[]'::jsonb)) e
        union all
        select (e->>'product_id')::uuid, -coalesce((e->>'quantity')::int,0) from jsonb_array_elements(v_elib_p) e
      ) t group by pid having sum(q) > 0
    ) u;

  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'variant_title', titlu, 'quantity', q)), '[]'::jsonb)
    into v_nou_v from (
      select pid, titlu, sum(q)::int as q from (
        select (e->>'product_id')::uuid as pid, e->>'variant_title' as titlu, coalesce((e->>'quantity')::int,0) as q
          from jsonb_array_elements(coalesce(v_rez->'variante','[]'::jsonb)) e
         where e->>'product_id' is not null and e->>'variant_title' is not null
        union all
        select (e->>'product_id')::uuid, e->>'variant_title', coalesce((e->>'quantity')::int,0)
          from jsonb_array_elements(coalesce(v_luat->'consumat'->'variante','[]'::jsonb)) e
        union all
        select (e->>'product_id')::uuid, e->>'variant_title', -coalesce((e->>'quantity')::int,0)
          from jsonb_array_elements(v_elib_v) e
      ) t group by pid, titlu having sum(q) > 0
    ) u;

  update public.orders
     set stoc_rezervat = jsonb_build_object('produse', v_nou_p, 'variante', v_nou_v), updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('gasit', true, 'schimbat', true,
    'consumat', coalesce(v_luat->'consumat','{}'::jsonb),
    'eliberat', jsonb_build_object('produse', v_elib_p, 'variante', v_elib_v),
    'lipsa', coalesce(v_luat->'lipsa','[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.analitice_sarea_zilei()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_zi date := (now() at time zone 'Europe/Bucharest')::date;
  v_sare text;
begin
  insert into public.analitice_sare (zi) values (v_zi)
  on conflict (zi) do nothing;

  select sare into v_sare from public.analitice_sare where zi = v_zi;

  delete from public.analitice_sare where zi < v_zi - 7;

  return v_sare;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aplica_praguri_oferta(p_business uuid, p_oferta uuid, p_scope text, p_produse uuid[] DEFAULT '{}'::uuid[], p_categorii text[] DEFAULT '{}'::text[], p_praguri jsonb DEFAULT '[]'::jsonb, p_activa boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
declare
  v_scrie   boolean := p_activa and jsonb_array_length(coalesce(p_praguri, '[]'::jsonb)) > 0;
  v_valoare jsonb := jsonb_build_object(
                       'enabled', true, 'mode', 'percent',
                       'praguri', p_praguri, 'dinOferta', p_oferta::text);
  v_scrise  int := 0;
  v_sarite  int := 0;
  v_retrase int := 0;
begin
  create temporary table if not exists _tinte (id uuid primary key) on commit drop;
  -- ⚠ `where true`: plasa `safeupdate` refuza orice delete fara where, si nu
  -- face deosebirea intre o tabela temporara si una adevarata.
  delete from _tinte where true;

  if v_scrie then
    insert into _tinte (id)
    select p.id from public.products p
     where p.business_id = p_business
       and (
         p_scope = 'all'
         or (p_scope = 'products'   and p.id = any(coalesce(p_produse, '{}')))
         or (p_scope = 'categories' and p.category = any(coalesce(p_categorii, '{}')))
       );
  end if;

  select count(*) into v_sarite
    from public.products p join _tinte t on t.id = p.id
   where coalesce((p.page_sections -> 'quantity_tiers' ->> 'enabled')::boolean, false)
     and p.page_sections -> 'quantity_tiers' ->> 'dinOferta' is null;

  with de_scris as (
    select p.id from public.products p join _tinte t on t.id = p.id
     where not (
       coalesce((p.page_sections -> 'quantity_tiers' ->> 'enabled')::boolean, false)
       and p.page_sections -> 'quantity_tiers' ->> 'dinOferta' is null
     )
       and coalesce(p.page_sections -> 'quantity_tiers', 'null'::jsonb) is distinct from v_valoare
  ), scrise as (
    update public.products p
       set page_sections = jsonb_set(coalesce(p.page_sections, '{}'::jsonb), '{quantity_tiers}', v_valoare, true),
           updated_at = now()
      from de_scris d
     where p.id = d.id and p.business_id = p_business
    returning 1
  )
  select count(*) into v_scrise from scrise;

  with retrase as (
    update public.products p
       set page_sections = p.page_sections - 'quantity_tiers',
           updated_at = now()
     where p.business_id = p_business
       and p.page_sections -> 'quantity_tiers' ->> 'dinOferta' = p_oferta::text
       and not exists (select 1 from _tinte t where t.id = p.id)
    returning 1
  )
  select count(*) into v_retrase from retrase;

  return jsonb_build_object('scrise', v_scrise, 'sarite', v_sarite, 'retrase', v_retrase);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.aplica_tranzitia_comenzii(p_order_id uuid, p_status text, p_payment_status text DEFAULT NULL::text, p_business_id uuid DEFAULT NULL::uuid, p_elibereaza_stoc boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c_intoarse constant text[] := array['refunded', 'cancelled'];
  v_status_vechi text;
  v_plata_veche  text;
  v_cupon        text;
  v_biz          uuid;
  v_plata_noua   text;
  v_status_schimbat boolean;
  v_plata_schimbata boolean;
  v_bana_restituita boolean;
  v_intoarce        boolean;
  v_reia            boolean;
  v_rez_cupon text := 'nimic';
  v_rez_stoc  text := 'nimic';
  v_negative  jsonb := '[]'::jsonb;
  v_bool      boolean;
  v_json      jsonb;
begin
  select status, payment_status, discount_code, business_id
    into v_status_vechi, v_plata_veche, v_cupon, v_biz
    from public.orders where id = p_order_id for update;

  if not found then return jsonb_build_object('gasit', false); end if;

  -- LIMITA DE MAGAZIN, verificata AICI si nu la apelant. Actiunile de server se pot chema cu
  -- orice argumente, printr-un POST direct. `null` = apelantul a verificat pe alt drum.
  if p_business_id is not null and v_biz is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;

  v_plata_noua := coalesce(p_payment_status, v_plata_veche);
  v_status_schimbat := p_status is distinct from v_status_vechi;
  v_plata_schimbata := v_plata_noua is distinct from v_plata_veche;
  v_bana_restituita := v_plata_noua = 'refunded' and v_plata_veche is distinct from 'refunded';
  v_intoarce := v_bana_restituita
                or (p_status = any(c_intoarse) and not (v_status_vechi = any(c_intoarse)));
  v_reia := not (p_status = any(c_intoarse));

  update public.orders
     set status = p_status, payment_status = v_plata_noua, updated_at = now()
   where id = p_order_id;

  if v_status_schimbat or v_bana_restituita then
    if v_cupon is not null then
      if v_intoarce then
        v_bool := public.release_order_discount(p_order_id);
        v_rez_cupon := case when v_bool then 'eliberat' else 'nimic' end;
      elsif v_reia then
        v_rez_cupon := coalesce(public.reclaim_order_discount(p_order_id), 'nimic');
      end if;
    end if;

    if v_intoarce then
      -- ⚠ AICI E TOATA REPARATIA. Un RETUR nu inseamna marfa vandabila inapoi pe raft: poate
      -- veni desfacuta, incompleta, sau se intoarce doar o parte din comanda. Iar `rma.ts`
      -- spune deja ca omul o pune inapoi de mana — pusa si automat de aici, s-ar fi dublat.
      if coalesce(p_elibereaza_stoc, true) then
        v_rez_stoc := coalesce(public.elibereaza_stoc_comanda(p_order_id), 'nimic');
      else
        v_rez_stoc := 'lasat-consumat';
      end if;
    elsif v_reia then
      v_json := public.revendica_stoc_comanda(p_order_id);
      v_rez_stoc := coalesce(v_json->>'fel', 'nimic');
      v_negative := coalesce(v_json->'negative', '[]'::jsonb);
    end if;
  end if;

  return jsonb_build_object(
    'gasit', true, 'status_vechi', v_status_vechi, 'plata_veche', v_plata_veche,
    'status_schimbat', v_status_schimbat, 'plata_schimbata', v_plata_schimbata,
    'vanzarea_se_intoarce', v_intoarce, 'cupon', v_rez_cupon,
    'stoc', v_rez_stoc, 'negative', v_negative);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blocheaza_domeniu_platforma()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare d text := lower(coalesce(new.custom_domain, ''));
begin
  if d = '' then return new; end if;
  if d in ('edinio.com','www.edinio.com','localhost')
     or d like '%.edinio.com'
     or d like '%.vercel.app' then
    raise exception 'Domeniul % apartine platformei si nu poate fi conectat.', d
      using errcode = '42501';
  end if;
  return new;
end; $function$
;

CREATE OR REPLACE FUNCTION public.blocheaza_escaladare_users_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user not in ('anon','authenticated') then return new; end if;
  if new.role is distinct from old.role
  or new.plan is distinct from old.plan
  or new.plan_interval is distinct from old.plan_interval
  or new.plan_expires_at is distinct from old.plan_expires_at
  or new.suspended_until is distinct from old.suspended_until
  or new.payment_failed_at is distinct from old.payment_failed_at
  or new.stripe_customer_id is distinct from old.stripe_customer_id
  or new.admin_notes is distinct from old.admin_notes
  or new.onboarding_completed is distinct from old.onboarding_completed
  or new.mfa_otp is distinct from old.mfa_otp
  or new.mfa_otp_expires_at is distinct from old.mfa_otp_expires_at
  or new.mfa_email_enabled is distinct from old.mfa_email_enabled
  or new.mfa_confirmat_la is distinct from old.mfa_confirmat_la
  or new.mfa_sesiuni_confirmate is distinct from old.mfa_sesiuni_confirmate
  or new.id is distinct from old.id then
    raise exception 'Camp privilegiat modificat din client (rol/plan/suspendare/facturare/MFA). Operatiune respinsa.'
      using errcode = '42501';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_actualizeaza_taxonomia(p_fel text, p_id uuid, p_rand jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
  v_slug_vechi text;
  v_slug_nou   text;
  v_vechi_cat  public.blog_categories%rowtype;
  v_vechi_aut  public.blog_authors%rowtype;
begin
  if p_fel = 'categorie' then
    select * into v_vechi_cat from public.blog_categories where id = p_id for update;
    if not found then
      raise exception 'rubrica % nu exista', p_id using errcode = 'no_data_found';
    end if;
    v_slug_vechi := v_vechi_cat.slug;

    update public.blog_categories c set
      name             = n.name,
      slug             = n.slug,
      description      = n.description,
      seo_title        = n.seo_title,
      seo_description  = n.seo_description,
      sort_order       = n.sort_order,
      -- ⚠ SE MISCA DOAR PENTRU CE VEDE CITITORUL.
      --
      -- Pagina rubricii arata numele, `description` ca lead, si `seo_title` /
      -- `seo_description` in metadate. `sort_order` NU se vede pe ea — e ordinea
      -- din liste — deci o reasezare nu e o schimbare a paginii si n-are voie sa
      -- spuna Google ca s-a schimbat.
      content_updated_at = case
        when (n.name, n.slug, n.description, n.seo_title, n.seo_description)
             is distinct from
             (v_vechi_cat.name, v_vechi_cat.slug, v_vechi_cat.description,
              v_vechi_cat.seo_title, v_vechi_cat.seo_description)
        then now()
        else c.content_updated_at
      end
    from jsonb_populate_record(
           (select q from public.blog_categories q where q.id = p_id), p_rand) n
    where c.id = p_id
    returning c.slug into v_slug_nou;

  elsif p_fel = 'autor' then
    select * into v_vechi_aut from public.blog_authors where id = p_id for update;
    if not found then
      raise exception 'autorul % nu exista', p_id using errcode = 'no_data_found';
    end if;
    v_slug_vechi := v_vechi_aut.slug;

    update public.blog_authors a set
      name        = n.name,
      slug        = n.slug,
      role_title  = n.role_title,
      bio         = n.bio,
      avatar_url  = n.avatar_url,
      sameas      = n.sameas,
      user_id     = n.user_id,
      -- ⚠ `user_id` LIPSESTE DINADINS DIN COMPARATIE. E legatura dintre autor si
      -- contul de pe platforma, folosita ca sa stim cine poate scrie in numele
      -- lui. Nu se vede nicaieri pe pagina publica, deci legarea sau dezlegarea
      -- unui cont nu e o schimbare pentru cititor.
      content_updated_at = case
        when (n.name, n.slug, n.role_title, n.bio, n.avatar_url, n.sameas)
             is distinct from
             (v_vechi_aut.name, v_vechi_aut.slug, v_vechi_aut.role_title,
              v_vechi_aut.bio, v_vechi_aut.avatar_url, v_vechi_aut.sameas)
        then now()
        else a.content_updated_at
      end
    from jsonb_populate_record(
           (select q from public.blog_authors q where q.id = p_id), p_rand) n
    where a.id = p_id
    returning a.slug into v_slug_nou;

  else
    raise exception 'fel necunoscut: %', p_fel;
  end if;

  -- Aceeasi grija de lanturi si bucle ca la articole.
  if v_slug_vechi is distinct from v_slug_nou then
    delete from public.blog_redirects where fel = p_fel and from_slug = v_slug_nou;
    update public.blog_redirects set to_slug = v_slug_nou
     where fel = p_fel and to_slug = v_slug_vechi and from_slug <> v_slug_nou;
    insert into public.blog_redirects (fel, from_slug, to_slug)
    values (p_fel, v_slug_vechi, v_slug_nou)
    on conflict (fel, from_slug) do update set to_slug = excluded.to_slug;
    delete from public.blog_redirects where fel = p_fel and from_slug = to_slug;
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_anuleaza_confirmare(p_email text, p_token_hash text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.blog_subscribers
     set token_hash = null, token_expires_at = null
   where email = lower(p_email)
     and confirmed_at is null
     and token_hash = p_token_hash
  returning true;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_articole_admin(p_de_la integer, p_cate integer, p_cauta text DEFAULT NULL::text, p_stare text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with filtrate as (
    select p.*
    from public.blog_posts p
    where (p_stare is null or p.status = p_stare)
      and (
        p_cauta is null or btrim(p_cauta) = ''
        or p.cauta like '%' || p_cauta || '%'
      )
  ),
  pagina as (
    select
      f.id, f.slug, f.title, f.status, f.published_at,
      f.is_featured, f.is_pinned, f.reading_minutes, f.updated_at,
      a.name as autor, c.name as categorie,
      coalesce(s.views, 0) as views
    from filtrate f
    left join public.blog_authors a    on a.id = f.author_id
    left join public.blog_categories c on c.id = f.category_id
    left join public.blog_post_stats s on s.post_id = f.id
    order by f.updated_at desc
    offset greatest(p_de_la, 0)
    limit greatest(p_cate, 1)
  )
  select jsonb_build_object(
    'randuri', coalesce((select jsonb_agg(to_jsonb(pagina)) from pagina), '[]'::jsonb),
    'total',   (select count(*) from filtrate)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.blog_articole_pentru_feed(p_cate integer)
 RETURNS TABLE(slug text, title text, excerpt text, published_at timestamp with time zone, content_updated_at timestamp with time zone, autor text, categorie text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.slug, p.title, p.excerpt, p.published_at, p.content_updated_at,
         a.name as autor, c.name as categorie
  from public.blog_posts p
  left join public.blog_authors a    on a.id = p.author_id
  left join public.blog_categories c on c.id = p.category_id
  where p.status = 'published'
    and p.published_at is not null
    and p.published_at <= now()
    and p.noindex is not true
    -- Originalul e in alta parte: nu-l sindicalizam cu permalinkul nostru.
    and (p.canonical_url is null or btrim(p.canonical_url, E' \t\n\r\f' || chr(11) || chr(160) || chr(65279)) = '')
  -- FARA is_pinned. Vezi nota de sus.
  order by p.published_at desc
  limit greatest(p_cate, 1);
$function$
;

CREATE OR REPLACE FUNCTION public.blog_categorii_folosite()
 RETURNS TABLE(slug text, name text, cate bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select c.slug, c.name, count(*) as cate
  from public.blog_categories c
  join public.blog_posts p on p.category_id = c.id
  where p.status = 'published'
    and p.published_at is not null
    and p.published_at <= now()
  group by c.slug, c.name, c.sort_order
  order by c.sort_order, c.name;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_cere_confirmare(p_email text, p_token_hash text, p_expira_la timestamp with time zone, p_sursa text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  insert into public.blog_subscribers (email, token_hash, token_expires_at, source)
  values (lower(p_email), p_token_hash, p_expira_la, p_sursa)
  on conflict (email) do update
    set token_hash       = excluded.token_hash,
        token_expires_at = excluded.token_expires_at,
        source           = excluded.source,
        -- Cine s-a dezabonat si se reinscrie trebuie sa confirme din nou.
        confirmed_at     = case when public.blog_subscribers.unsubscribed_at is not null
                                then null else public.blog_subscribers.confirmed_at end
    where
      -- Cine e deja abonat si activ nu primeste nimic.
      (public.blog_subscribers.confirmed_at is null
        or public.blog_subscribers.unsubscribed_at is not null)
      -- Si cat timp are un jeton viu, nu se emite al doilea.
      and (public.blog_subscribers.token_hash is null
        or public.blog_subscribers.token_expires_at is null
        or public.blog_subscribers.token_expires_at < now())
  returning true;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_confirma(p_token_hash text, p_ip text)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.blog_subscribers
     set confirmed_at     = now(),
         confirmed_ip     = p_ip,
         token_hash       = null,
         token_expires_at = null,
         unsubscribed_at  = null,
         unsub_token      = coalesce(unsub_token, encode(extensions.gen_random_bytes(24), 'hex'))
   where token_hash = p_token_hash
     and token_expires_at is not null
     and token_expires_at > now()
  returning email;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_continut_atins()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if (new.title            is distinct from old.title)
  or (new.slug             is distinct from old.slug)
  or (new.excerpt          is distinct from old.excerpt)
  or (new.answer_summary   is distinct from old.answer_summary)
  or (new.content_html     is distinct from old.content_html)
  or (new.cover_url        is distinct from old.cover_url)
  or (new.cover_alt        is distinct from old.cover_alt)
  or (new.og_image_url     is distinct from old.og_image_url)
  or (new.author_id        is distinct from old.author_id)
  or (new.category_id      is distinct from old.category_id)
  or (new.cta              is distinct from old.cta)
  or (new.faq              is distinct from old.faq)
  or (new.seo_title        is distinct from old.seo_title)
  or (new.seo_description  is distinct from old.seo_description)
  or (new.canonical_url    is distinct from old.canonical_url)
  then
    new.content_updated_at = now();
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_creeaza_articol(p_rand jsonb, p_etichete jsonb)
 RETURNS TABLE(id uuid, edit_version bigint)
 LANGUAGE plpgsql
AS $function$
declare
  v_id uuid;
begin
  insert into public.blog_posts (
    title, slug, excerpt, answer_summary, content_html,
    cover_url, cover_alt, og_image_url,
    author_id, category_id, status, published_at,
    is_featured, is_pinned, cta, faq,
    seo_title, seo_description, canonical_url, noindex, reading_minutes
  )
  select
    n.title, n.slug, n.excerpt, n.answer_summary,
    coalesce(n.content_html, ''),
    n.cover_url, n.cover_alt, n.og_image_url,
    n.author_id, n.category_id,
    coalesce(n.status, 'draft'),
    n.published_at,
    coalesce(n.is_featured, false),
    coalesce(n.is_pinned, false),
    n.cta,
    coalesce(n.faq, '[]'::jsonb),
    n.seo_title, n.seo_description, n.canonical_url,
    coalesce(n.noindex, false),
    n.reading_minutes
  from jsonb_populate_record(null::public.blog_posts, p_rand) n
  returning public.blog_posts.id into v_id;

  if p_etichete is not null then
    insert into public.blog_tags (slug, name)
    select e->>'slug', e->>'name'
    from jsonb_array_elements(p_etichete) e
    where coalesce(e->>'slug', '') <> ''
    on conflict (slug) do nothing;

    insert into public.blog_post_tags (post_id, tag_id)
    select v_id, t.id
    from public.blog_tags t
    where t.slug in (select e->>'slug' from jsonb_array_elements(p_etichete) e)
    on conflict do nothing;
  end if;

  return query select v_id, p.edit_version from public.blog_posts p where p.id = v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_creste_citirile(p_slug text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  insert into public.blog_post_stats (post_id, views)
  select p.id, 1
  from public.blog_posts p
  where p.slug = p_slug
    and p.status = 'published'
    and p.published_at is not null
    and p.published_at <= now()
  on conflict (post_id)
  do update set views = public.blog_post_stats.views + 1, updated_at = now();
$function$
;

CREATE OR REPLACE FUNCTION public.blog_curata_abonari_neconfirmate(p_zile integer DEFAULT 30)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
declare v_sterse integer;
begin
  if p_zile is null or p_zile < 1 then
    raise exception 'numarul de zile trebuie sa fie cel putin 1, am primit %', p_zile
      using errcode = 'P0400';
  end if;

  with plecate as (
    delete from public.blog_subscribers
     where confirmed_at is null
       and unsubscribed_at is null
       and created_at < now() - make_interval(days => p_zile)
       and (token_expires_at is null or token_expires_at < now())
    returning 1
  )
  select count(*) into v_sterse from plecate;

  return v_sterse;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_dezaboneaza(p_unsub_token text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.blog_subscribers
     set unsubscribed_at = coalesce(unsubscribed_at, now())
   where unsub_token = p_unsub_token
  returning true;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_etichete_admin(p_de_la integer DEFAULT 0, p_cate integer DEFAULT 100, p_cauta text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with filtrate as (
    select t.id, t.slug, t.name, count(pt.post_id) as cate
    from public.blog_tags t
    left join public.blog_post_tags pt on pt.tag_id = t.id
    where p_cauta is null or btrim(p_cauta) = ''
       or lower(public.fara_diacritice(t.name)) like '%' || p_cauta || '%'
       or t.slug like '%' || p_cauta || '%'
    group by t.id, t.slug, t.name
  ),
  pagina as (
    select * from filtrate
    order by name
    offset greatest(p_de_la, 0)
    limit greatest(p_cate, 1)
  )
  select jsonb_build_object(
    'randuri', coalesce((select jsonb_agg(to_jsonb(pagina)) from pagina), '[]'::jsonb),
    'total',   (select count(*) from filtrate)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.blog_etichete_folosite()
 RETURNS TABLE(slug text, name text, cate bigint, ultima timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select t.slug, t.name, count(*) as cate,
         max(greatest(p.published_at, p.content_updated_at)) as ultima
  from public.blog_tags t
  join public.blog_post_tags pt on pt.tag_id = t.id
  join public.blog_posts p      on p.id = pt.post_id
  where p.status = 'published'
    and p.published_at is not null
    and p.published_at <= now()
    and p.noindex is not true
    -- De aici isi ia sitemapul paginile de eticheta.
    and (p.canonical_url is null or btrim(p.canonical_url, E' \t\n\r\f' || chr(11) || chr(160) || chr(65279)) = '')
  group by t.slug, t.name
  order by t.name;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_muta_taxonomia(p_fel text, p_slug_vechi text, p_slug_nou text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
begin
  if p_slug_vechi is null or p_slug_nou is null or p_slug_vechi = p_slug_nou then
    return;
  end if;
  if p_fel not in ('categorie', 'autor') then
    raise exception 'fel necunoscut: %', p_fel;
  end if;

  -- Fara asta se face bucla la dus-intors.
  delete from public.blog_redirects where fel = p_fel and from_slug = p_slug_nou;

  -- Lanturile se strang: ce arata catre numele vechi arata acum direct catre cel nou.
  update public.blog_redirects set to_slug = p_slug_nou
   where fel = p_fel and to_slug = p_slug_vechi and from_slug <> p_slug_nou;

  insert into public.blog_redirects (fel, from_slug, to_slug)
  values (p_fel, p_slug_vechi, p_slug_nou)
  on conflict (fel, from_slug) do update set to_slug = excluded.to_slug;

  delete from public.blog_redirects where fel = p_fel and from_slug = to_slug;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_o_singura_vitrina()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  vizibil boolean;
begin
  -- ⚠ Iesirea de aici e si apararea impotriva buclei: `update`-ul de mai jos pune
  -- `is_featured = false`, deci la reintrare se opreste pe prima linie.
  if new.is_featured is not true then
    return new;
  end if;

  vizibil := new.status = 'published'
         and new.published_at is not null
         and new.published_at <= now();

  /*
    Un articol care nu se vede NU poate tine vitrina.

    Se stinge in tacere, nu se arunca: altfel „bifez vitrina si salvez ciorna" ar
    da eroare, iar omul n-ar sti ce sa faca cu ea. Explicatia i-o da actiunea de
    server, care refuza mai devreme si cu vorbe. Aici e ultima plasa — cea care
    tine chiar daca cineva vorbeste direct cu baza.
  */
  if not vizibil then
    new.is_featured := false;
    return new;
  end if;

  /*
    ⚠ SI `edit_version + 1` PE CEL COBORAT. Fara asta, coborarea e o schimbare
    pe care blocajul optimist n-o poate vedea — iar o fila deschisa peste
    articolul acela ar readuce vitrina la el, fara sa afle nimeni.

    `content_updated_at` NU se misca: vitrina nu e continut. Declansatorul de
    continut enumera coloanele pe nume si nu o cuprinde.
  */
  update public.blog_posts
     set is_featured = false,
         edit_version = edit_version + 1
   where is_featured and id <> new.id;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_restaureaza_versiune(p_articol uuid, p_versiune uuid, p_versiune_asteptata bigint, p_salvat_de uuid, p_minute integer, p_versiuni integer)
 RETURNS TABLE(title text, content_html text, reading_minutes integer, edit_version bigint)
 LANGUAGE plpgsql
AS $function$
declare
  acum   public.blog_posts%rowtype;
  veche  public.blog_post_revisions%rowtype;
begin
  -- ⚠ CERUTA, NU OPTIONALA — si asta e schimbarea din 31.08.2026.
  --
  -- Comentariul de aici spunea: „`null` sare peste ea — dar acum trebuie CERUT
  -- anume, nu e purtarea implicita a revenirii". Suna a chibzuinta, si era o
  -- gaura: actiunea de server trimitea `?? null`, deci orice cerere careia ii
  -- lipsea campul stingea blocajul cu totul. Din neatentie, nu din rea-vointa —
  -- ceea ce e tocmai mai probabil.
  if p_versiune_asteptata is null then
    raise exception 'versiunea asteptata e obligatorie: fara ea, revenirea ar trece peste o scriere mai noua'
      using errcode = 'P0400';
  end if;

  select * into acum from public.blog_posts where id = p_articol for update;
  if not found then
    raise exception 'articolul % nu exista', p_articol using errcode = 'no_data_found';
  end if;

  -- Aceeasi verificare ca la salvare.
  if acum.edit_version <> p_versiune_asteptata then
    raise exception
      'articolul a fost modificat intre timp (are versiunea %, tu ai plecat de la %)',
      acum.edit_version, p_versiune_asteptata
      using errcode = 'P0409';
  end if;

  -- ⚠ SI `post_id`, nu doar `id`: altfel se putea cere o revizie a ALTUI articol.
  select * into veche
  from public.blog_post_revisions
  where id = p_versiune and post_id = p_articol;

  if not found then
    raise exception 'versiunea % nu e a articolului %', p_versiune, p_articol
      using errcode = 'no_data_found';
  end if;

  -- Intai se pune deoparte ce e ACUM, apoi se scrie ce era. In aceeasi
  -- tranzactie, deci ordinea nu mai apara de nimic — dar ramane cea fireasca.
  insert into public.blog_post_revisions (post_id, title, content_html, saved_by)
  values (p_articol, acum.title, acum.content_html, p_salvat_de);

  update public.blog_posts p set
    title           = coalesce(veche.title, acum.title),
    content_html    = coalesce(veche.content_html, ''),
    reading_minutes = p_minute,
    edit_version    = acum.edit_version + 1
  where p.id = p_articol;

  delete from public.blog_post_revisions r
   where r.post_id = p_articol
     and r.id not in (
       select id from public.blog_post_revisions
       where post_id = p_articol
       order by created_at desc
       limit greatest(p_versiuni, 1)
     );

  return query
  select p.title, p.content_html, p.reading_minutes, p.edit_version
  from public.blog_posts p where p.id = p_articol;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_salveaza_articol(p_id uuid, p_rand jsonb, p_etichete jsonb, p_salvat_de uuid, p_versiuni integer, p_versiune_asteptata bigint, p_creeaza_versiune boolean DEFAULT true)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
declare
  vechi         public.blog_posts%rowtype;
  v_slug_nou    text;
  v_versiune    bigint;
  v_era_vizibil boolean;
  v_et_vechi    text[];
  v_et_noi      text[];
begin
  -- ⚠ CERUTA, NU OPTIONALA — schimbat pe 31.08.2026.
  --
  -- Semnatura avea `p_versiune_asteptata bigint default null`, iar verificarea de
  -- mai jos incepea cu `is not null and`. Adica: cine nu trimitea versiunea nu
  -- primea o eroare, ci scapa de blocajul optimist. Iar clientul chiar trimitea
  -- `intrare.edit_version ?? null`.
  --
  -- Se ridica AICI, nu doar in actiunea de server: functia e chemabila si direct.
  if p_versiune_asteptata is null then
    raise exception 'versiunea asteptata e obligatorie: fara ea, o scriere veche ar trece peste una noua'
      using errcode = 'P0400';
  end if;

  -- ⚠ `for update` tine randul pana la capatul tranzactiei. Doua salvari
  -- simultane se aseaza la rand, deci a doua vede versiunea scrisa de prima si
  -- poate sa o refuze — fara lacat s-ar strecura amandoua.
  select * into vechi from public.blog_posts where id = p_id for update;
  if not found then
    raise exception 'articolul % nu exista', p_id using errcode = 'no_data_found';
  end if;

  if vechi.edit_version <> p_versiune_asteptata then
    raise exception
      'articolul a fost modificat intre timp (are versiunea %, tu ai plecat de la %)',
      vechi.edit_version, p_versiune_asteptata
      using errcode = 'P0409';
  end if;

  -- Se hotaraste AICI, din randul blocat, nu din ce credea clientul.
  v_era_vizibil := vechi.status = 'published'
               and vechi.published_at is not null
               and vechi.published_at <= now();

  -- ⚠ Se porneste de la randul EXISTENT, nu de la unul gol: cheile lipsa din
  -- jsonb pastreaza ce era. Cu `jsonb_populate_record(null::blog_posts, ...)`
  -- orice camp netrimis ar fi devenit NULL.
  --
  -- De asta poate actiunea de server sa OMITA `is_featured` si `is_pinned` cand
  -- scrie un redactor: cheile lipsa lasa neatins ce a pus adminul.
  update public.blog_posts p set
    title            = n.title,
    slug             = n.slug,
    excerpt          = n.excerpt,
    answer_summary   = n.answer_summary,
    content_html     = n.content_html,
    cover_url        = n.cover_url,
    cover_alt        = n.cover_alt,
    og_image_url     = n.og_image_url,
    author_id        = n.author_id,
    category_id      = n.category_id,
    status           = n.status,
    published_at     = n.published_at,
    is_featured      = n.is_featured,
    is_pinned        = n.is_pinned,
    cta              = n.cta,
    faq              = n.faq,
    seo_title        = n.seo_title,
    seo_description  = n.seo_description,
    canonical_url    = n.canonical_url,
    noindex          = n.noindex,
    reading_minutes  = n.reading_minutes,
    edit_version     = vechi.edit_version + 1
  from jsonb_populate_record(vechi, p_rand) n
  where p.id = p_id
  returning p.slug, p.edit_version into v_slug_nou, v_versiune;

  -- ═══ Redirectarea ═══
  --
  -- Doar daca articolul ERA vizibil. Un slug schimbat pe o ciorna n-a fost
  -- niciodata nicaieri: o redirectare de la el ar fi o adresa inventata.
  if v_era_vizibil and vechi.slug is distinct from v_slug_nou then
    -- Fara asta se face bucla la dus-intors: `a → b`, apoi inapoi `b → a`.
    delete from public.blog_redirects
     where fel = 'articol' and from_slug = v_slug_nou;

    -- Lanturile se strang: ce arata catre slugul vechi arata acum direct catre cel nou.
    update public.blog_redirects set to_slug = v_slug_nou
     where fel = 'articol' and to_slug = vechi.slug and from_slug <> v_slug_nou;

    insert into public.blog_redirects (fel, from_slug, to_slug)
    values ('articol', vechi.slug, v_slug_nou)
    on conflict (fel, from_slug) do update set to_slug = excluded.to_slug;

    delete from public.blog_redirects
     where fel = 'articol' and from_slug = to_slug;
  end if;

  -- ═══ Etichetele ═══
  --
  -- ⚠ Slugul vine gata facut de sus, din `slugDin`. Rescris aici, ar fi a doua
  -- implementare a aceleiasi reguli, iar cele doua s-ar desparti tacut la prima
  -- diacritica tratata altfel.
  --
  -- `null` = „editorul n-a trimis etichete", deci nu se atinge nimic.
  -- `[]`   = „le-a scos pe toate".
  if p_etichete is not null then
    -- ⚠ SE CITESC INAINTE DE SCRIERE. Etichetele nu stau pe `blog_posts`, deci
    -- declansatorul care misca `content_updated_at` nu le vede niciodata. Dar ele
    -- apar sub articol si pe pagina etichetei: o eticheta schimbata CHIAR schimba
    -- ce vede cititorul, deci „Actualizat" trebuie sa spuna asta.
    select coalesce(array_agg(t.slug order by t.slug), array[]::text[])
      into v_et_vechi
      from public.blog_post_tags pt
      join public.blog_tags t on t.id = pt.tag_id
     where pt.post_id = p_id;

    select coalesce(array_agg(x order by x), array[]::text[])
      into v_et_noi
      from (select distinct e->>'slug' as x
              from jsonb_array_elements(p_etichete) e
             where coalesce(e->>'slug', '') <> '') s;

    insert into public.blog_tags (slug, name)
    select e->>'slug', e->>'name'
    from jsonb_array_elements(p_etichete) e
    where coalesce(e->>'slug', '') <> ''
    on conflict (slug) do nothing;

    delete from public.blog_post_tags where post_id = p_id;

    insert into public.blog_post_tags (post_id, tag_id)
    select p_id, t.id
    from public.blog_tags t
    where t.slug in (select e->>'slug' from jsonb_array_elements(p_etichete) e)
    on conflict do nothing;

    -- ⚠ SETURI SORTATE, nu ordinea in care au fost scrise. „SEO, Marketing" si
    -- „Marketing, SEO" sunt aceleasi etichete; mutarea datei pentru o reordonare
    -- ar fi tot o minciuna, doar in celalalt sens.
    if v_et_vechi is distinct from v_et_noi then
      update public.blog_posts set content_updated_at = now() where id = p_id;
    end if;
  end if;

  -- ═══ Versiunea de dinainte ═══
  --
  -- ⚠ NU LA FIECARE SALVARE. Salvarea automata bate la 30 de secunde; cu o
  -- revizie de fiecare data, cele 50 de sloturi se umplu in 25 de minute de scris
  -- si istoricul ajunge sa contina numai variante aproape identice din ultima
  -- jumatate de ora — adica exact ce nu cauta nimeni cand deschide istoricul.
  --
  -- Titlul si textul vin din randul BLOCAT, deci sunt cu adevarat cele de dinainte.
  if p_creeaza_versiune then
    insert into public.blog_post_revisions (post_id, title, content_html, saved_by)
    values (p_id, vechi.title, vechi.content_html, p_salvat_de);

    delete from public.blog_post_revisions r
     where r.post_id = p_id
       and r.id not in (
         select id from public.blog_post_revisions
         where post_id = p_id
         order by created_at desc
         limit greatest(p_versiuni, 1)
       );
  end if;

  return v_versiune;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_sterge_articol(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
declare v_slug text;
begin
  select slug into v_slug from public.blog_posts where id = p_id for update;
  if not found then return false; end if;

  -- ⚠ Si `fel`, nu doar slugul: o rubrica poate avea acelasi slug istoric, si
  -- n-are nicio legatura cu articolul care se sterge.
  delete from public.blog_redirects where fel = 'articol' and to_slug = v_slug;
  delete from public.blog_posts where id = p_id;
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_sterge_eticheta(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
declare v_articole uuid[];
begin
  select coalesce(array_agg(distinct pt.post_id), array[]::uuid[])
    into v_articole
    from public.blog_post_tags pt
   where pt.tag_id = p_id;

  -- Blocaj in ordine dupa `id`, ca doua stergeri deodata sa nu se incaiere.
  perform 1 from public.blog_posts p
   where p.id = any(v_articole)
   order by p.id
     for update;

  delete from public.blog_tags where id = p_id;
  if not found then return false; end if;

  -- ⚠ `content_updated_at` SE SCRIE AICI, ANUME. Declansatorul `blog_continut_atins`
  -- se uita numai la campuri de pe randul articolului si nu stie de etichete, deci
  -- n-ar porni. Iar eticheta chiar dispare de sub articol si de pe pagina ei.
  update public.blog_posts
     set edit_version       = edit_version + 1,
         content_updated_at = now()
   where id = any(v_articole);

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_sterge_taxonomia(p_fel text, p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
declare v_slug text;
begin
  if p_fel = 'categorie' then
    select slug into v_slug from public.blog_categories where id = p_id for update;
    if not found then return false; end if;

    perform 1 from public.blog_posts p where p.category_id = p_id order by p.id for update;
    update public.blog_posts
       set category_id  = null,
           edit_version = edit_version + 1
     where category_id = p_id;

    -- In amandoua sensurile: si redirectarile CATRE slugul care dispare, si cele
    -- DE LA el. Altfel ar ramane una care duce intr-un zid.
    delete from public.blog_redirects
     where fel = 'categorie' and (to_slug = v_slug or from_slug = v_slug);
    delete from public.blog_categories where id = p_id;

  elsif p_fel = 'autor' then
    select slug into v_slug from public.blog_authors where id = p_id for update;
    if not found then return false; end if;

    perform 1 from public.blog_posts p where p.author_id = p_id order by p.id for update;
    update public.blog_posts
       set author_id    = null,
           edit_version = edit_version + 1
     where author_id = p_id;

    delete from public.blog_redirects
     where fel = 'autor' and (to_slug = v_slug or from_slug = v_slug);
    delete from public.blog_authors where id = p_id;

  else
    raise exception 'fel necunoscut: %', p_fel;
  end if;

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.blog_subiectele_autorului(p_autor uuid)
 RETURNS TABLE(name text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select distinct c.name
  from public.blog_categories c
  join public.blog_posts p on p.category_id = c.id
  where p.author_id = p_autor
    and p.status = 'published'
    and p.published_at is not null
    and p.published_at <= now()
  order by c.name;
$function$
;

CREATE OR REPLACE FUNCTION public.brand_salveaza_detalii(p_business uuid, p_nume text, p_logo text, p_descriere text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into public.brands (business_id, name, logo_url, description)
  values (p_business, left(btrim(p_nume), 120), nullif(btrim(coalesce(p_logo, '')), ''), nullif(btrim(coalesce(p_descriere, '')), ''))
  on conflict (business_id, lower(name)) do update
    set logo_url = excluded.logo_url, description = excluded.description;
$function$
;

CREATE OR REPLACE FUNCTION public.canale_vanzare(p_business uuid)
 RETURNS TABLE(canal text, comenzi bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(o.order_source ->> 'marketplace', 'magazin') as canal,
         count(*)::bigint
    from public.orders o
   where o.business_id = p_business
     and o.status not in ('cancelled', 'refunded')
   group by 1
   order by 2 desc
$function$
;

CREATE OR REPLACE FUNCTION public.carduri_secundare(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date, p_canal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la)),
  toate as (
    select o.id, o.status, o.total, o.items,
           lower(nullif(btrim(coalesce(o.customer_email, '')), '')) as client,
           case when (o.created_at at time zone 'Europe/Bucharest')::date
                     between (select de_la from f) and (select pana_la from f)
                then 'acum' else 'inainte' end as fereastra
      from f, public.orders o
     where o.business_id = p_business
       and o.created_at >= ((least(f.de_la, f.de_la_ant))::timestamp at time zone 'Europe/Bucharest')
       and o.created_at <  (((f.pana_la + 1))::timestamp at time zone 'Europe/Bucharest')
       and ((o.created_at at time zone 'Europe/Bucharest')::date between f.de_la and f.pana_la
         or (o.created_at at time zone 'Europe/Bucharest')::date between f.de_la_ant and f.pana_la_ant)
       and (
         p_canal is null
         or (p_canal = 'magazin' and o.order_source ->> 'marketplace' is null)
         or (p_canal <> 'magazin' and o.order_source ->> 'marketplace' = p_canal)
       )
  ),
  prima as (
    select lower(btrim(o.customer_email)) as client,
           min((o.created_at at time zone 'Europe/Bucharest')::date) as intaia
      from public.orders o
     where o.business_id = p_business
       and o.status not in ('cancelled', 'refunded')
       and nullif(btrim(coalesce(o.customer_email, '')), '') is not null
     group by 1
  ),
  clienti as (
    select distinct t.fereastra, t.client,
           (select intaia from prima where prima.client = t.client) as intaia
      from toate t
     where t.status not in ('cancelled', 'refunded') and t.client is not null
  ),
  pe_fereastra as (
    select c.fereastra,
           count(*) filter (
             where c.intaia between
               (case when c.fereastra = 'acum' then (select de_la from f) else (select de_la_ant from f) end)
               and
               (case when c.fereastra = 'acum' then (select pana_la from f) else (select pana_la_ant from f) end)
           )::int as noi,
           count(*) filter (
             where c.intaia < (case when c.fereastra = 'acum' then (select de_la from f) else (select de_la_ant from f) end)
           )::int as recurenti
      from clienti c group by 1
  ),
  restul as (
    select t.fereastra,
           coalesce(sum((
             select coalesce(sum(coalesce((it ->> 'quantity')::numeric, 0)), 0)
               from jsonb_array_elements(coalesce(t.items, '[]'::jsonb)) it
           )) filter (where t.status not in ('cancelled', 'refunded')), 0) as bucati,
           count(*) filter (where t.status = 'cancelled')::int as anulate,
           count(*)::int as toate_nr
      from toate t group by 1
  ),
  imbinat as (
    select w.fereastra,
           coalesce(p.noi, 0) as clienti_noi,
           coalesce(p.recurenti, 0) as clienti_recurenti,
           coalesce(r.bucati, 0) as bucati,
           coalesce(r.anulate, 0) as anulate,
           coalesce(r.toate_nr, 0) as comenzi_toate
      from (values ('acum'), ('inainte')) w(fereastra)
      left join pe_fereastra p on p.fereastra = w.fereastra
      left join restul r on r.fereastra = w.fereastra
  )
  select jsonb_object_agg(fereastra, to_jsonb(imbinat) - 'fereastra') from imbinat
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_aplica_proiectii(p_randuri jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_afectate int;
begin
  update public.catalog_produs cp set
    price_min        = (r->>'price_min')::numeric,
    price_max        = (r->>'price_max')::numeric,
    has_range        = (r->>'has_range')::boolean,
    fara_oferta      = (r->>'fara_oferta')::boolean,
    optiuni          = case when jsonb_typeof(r->'optiuni') = 'null' then null else r->'optiuni' end,
    descriere_scurta = coalesce(r->>'descriere_scurta', ''),
    cauta_norm       = coalesce(r->>'cauta_norm', ''),
    fatete           = coalesce(
                         (select array_agg(x #>> '{}') from jsonb_array_elements(r->'fatete') x),
                         '{}'::text[]),
    coduri           = case when jsonb_typeof(r->'coduri') = 'array'
                            then coalesce(
                                   (select array_agg(x #>> '{}') from jsonb_array_elements(r->'coduri') x),
                                   '{}'::text[])
                            else cp.coduri end,
    proiectat_la     = (r->>'proiectat_la')::timestamptz
  from jsonb_array_elements(p_randuri) r
  where cp.product_id = (r->>'product_id')::uuid;

  get diagnostics v_afectate = row_count;
  return v_afectate;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_branduri(p_business uuid, p_fara_imagini boolean, p_fara_stoc_ascuns boolean)
 RETURNS TABLE(brand text, produse bigint, logo_url text, descriere text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with ascunse as (select public.categorii_ascunse(p_business) as a),
  vizibile as (
    select substr(t, 7) as b, count(*) as n
      from public.catalog_produs c
      cross join ascunse
      cross join lateral unnest(c.fatete) t
     where c.business_id = p_business
       and (not coalesce(p_fara_imagini, false) or c.are_imagine)
       and (not coalesce(p_fara_stoc_ascuns, false) or not c.fara_stoc)
       and (c.category is null or c.category <> all (ascunse.a))
       and left(t, 6) = 'brand' || chr(1)
     group by 1
  ),
  toate as (
    select b.brand from public.produse_branduri(p_business) b
  )
  select t.brand, coalesce(v.n, 0), l.logo_url, l.description
    from toate t
    left join vizibile v on v.b = regexp_replace(t.brand, '\s+', ' ', 'g')
    left join public.brands l on l.business_id = p_business and lower(l.name) = lower(t.brand)
   order by coalesce(v.n, 0) desc, lower(t.brand), t.brand;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_bucati_cod(p_cuvinte text[])
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct x), '{}'::text[])
    from (select array_to_string(p_cuvinte[i:j], '') as x
            from generate_subscripts(coalesce(p_cuvinte, '{}'::text[]), 1) i
           cross join lateral generate_series(i, least(cardinality(p_cuvinte), i + 7)) j) z
   where length(x) >= 3;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_candidati(p_business uuid, p_cuvinte text[], p_filtre jsonb)
 RETURNS TABLE(product_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp', 'extensions'
AS $function$
  with bucati as (select public.catalog_bucati_cod(p_cuvinte) as b),
  cerute as (
    select w, public.semnatura_cuvant(w) as semn,
           case when length(w) >= 7 then 2 when length(w) >= 4 then 1 else 0 end as buget
      from unnest(coalesce(p_cuvinte, '{}'::text[])) w
     where length(w) >= 1
       and not exists (select 1 from unnest(coalesce(p_cuvinte, '{}'::text[])) z where length(z) < 3)
  ),
  potrivite as (
    select distinct c.w as cerut, v.cuvant
      from cerute c
      join public.catalog_cuvant v
        on v.business_id = p_business
       and (
         v.cuvant like c.w || '%'
         or (length(c.w) >= 3 and v.cuvant like '%' || c.w || '%')
         or (c.buget > 0
             and extensions.levenshtein_less_equal(v.cuvant, c.w, c.buget) <= c.buget)
         or (c.buget > 0 and length(v.cuvant) > length(c.w) and exists (
              select 1 from generate_series(greatest(1, length(c.w) - 1), length(c.w) + c.buget) k
               where extensions.levenshtein_less_equal(left(v.cuvant, k), c.w, c.buget) <= c.buget
                  or public.semnatura_cuvant(left(v.cuvant, k)) = c.semn))
         or v.semnatura = c.semn
       )
  ),
  pe_cerut as (
    select distinct p.cerut, i.product_id
      from potrivite p
      join public.catalog_index_cuvant i
        on i.business_id = p_business and i.cuvant = p.cuvant
  ),
  gasite as (
    select g.product_id
      from pe_cerut g
     group by g.product_id
    having count(*) = (select count(*) from cerute)
    union
    select c.product_id
      from public.catalog_produs c, bucati
     where c.business_id = p_business
       and cardinality(bucati.b) > 0
       and (c.coduri && bucati.b
            or exists (select 1 from unnest(c.coduri) k, unnest(bucati.b) p
                        where p ~ '[0-9]' and k like p || '%'))
  ),
  filtru as (
    select coalesce((p_filtre->>'faraImagini')::boolean, false)     as fara_img,
           coalesce((p_filtre->>'faraStocAscuns')::boolean, false)  as fara_stoc_ascuns,
           case when jsonb_typeof(p_filtre->'categorii') = 'array'
                then (select array_agg(x #>> '{}') from jsonb_array_elements(p_filtre->'categorii') x)
                else null end                                      as categorii,
           public.categorii_ascunse(p_business)                     as ascunse,
           nullif(p_filtre->>'pretMin', '')::numeric               as pmin,
           nullif(p_filtre->>'pretMax', '')::numeric               as pmax,
           coalesce((p_filtre->>'reduceri')::boolean, false)        as reduceri,
           coalesce((p_filtre->>'stoc')::boolean, false)            as stoc,
           case when jsonb_typeof(p_filtre->'fatete') = 'array'
                then p_filtre->'fatete' else '[]'::jsonb end        as grupuri
  )
  select c.product_id
    from public.catalog_produs c
    join gasite g on g.product_id = c.product_id
   cross join filtru f
   where c.business_id = p_business
     and (not f.fara_img or c.are_imagine)
     and (not f.fara_stoc_ascuns or not c.fara_stoc)
     and (c.category is null or c.category <> all (f.ascunse))
     and (f.categorii is null or c.category = any (f.categorii))
     and (f.pmin is null or c.price_min >= f.pmin)
     and (f.pmax is null or c.price_min <= f.pmax)
     and (not f.reduceri or (c.compare_at_price is not null and c.compare_at_price > c.price_min))
     and (not f.stoc or not c.fara_stoc)
     and (
       jsonb_array_length(f.grupuri) = 0
       or not exists (
         select 1
           from jsonb_array_elements(f.grupuri) g2
          where jsonb_typeof(g2) = 'array'
            and not (c.fatete && (select array_agg(x #>> '{}') from jsonb_array_elements(g2) x))
       )
     )
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer DEFAULT 3000)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp', 'extensions'
AS $function$
declare
  v_plafon    int := least(greatest(coalesce(p_plafon, 3000), 1), 6000);
  v_vocabular int;
  v_nr        int;
  v_out       jsonb;
  v_bucati    text[] := public.catalog_bucati_cod(p_cuvinte);
begin
  if not exists (
    select 1 from public.businesses b
     where b.id = p_business and (b.is_published or b.user_id = auth.uid())
  ) then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', 0, 'prea_larg', false, 'cuvant_scurt', false);
  end if;

  select count(*) into v_vocabular from public.catalog_cuvant where business_id = p_business;
  if v_vocabular = 0 then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', 0, 'prea_larg', false, 'cuvant_scurt', false);
  end if;

  if exists (select 1 from unnest(coalesce(p_cuvinte, '{}'::text[])) w where length(w) < 3)
     and not exists (
       select 1 from public.catalog_produs c
        where c.business_id = p_business
          and cardinality(v_bucati) > 0
          and (c.coduri && v_bucati
               or exists (select 1 from unnest(c.coduri) k, unnest(v_bucati) p
                           where p ~ '[0-9]' and k like p || '%'))
     ) then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', v_vocabular,
                              'prea_larg', false, 'cuvant_scurt', true);
  end if;

  select count(*) into v_nr from public.catalog_candidati(p_business, p_cuvinte, p_filtre);
  if v_nr > v_plafon then
    return jsonb_build_object('randuri', '[]'::jsonb, 'vocabular', v_vocabular, 'prea_larg', true, 'cuvant_scurt', false);
  end if;

  select coalesce(
           jsonb_agg(to_jsonb(c) - 'business_id' - 'cauta_norm' - 'proiectat_la'),
           '[]'::jsonb)
    into v_out
    from public.catalog_produs c
    join public.catalog_candidati(p_business, p_cuvinte, p_filtre) k
      on k.product_id = c.product_id;

  return jsonb_build_object(
    'randuri', coalesce(v_out, '[]'::jsonb),
    'vocabular', v_vocabular,
    'prea_larg', false,
    'cuvant_scurt', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_fara_stoc(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with s as (
    select p.is_bundle, p.track_inventory, p.stock_quantity, p.business_id,
           p.page_sections->'bundle'->'items' as items
      from public.products p
     where p.id = p_id
  ),
  it as (
    select (e->>'product_id') as pid,
           greatest(1, floor(coalesce(
             case when btrim(coalesce(e->>'quantity','')) ~ '^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$'
                  then btrim(e->>'quantity')::numeric
             end, 1)))::int as qty
      from s, lateral jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) e
     where jsonb_typeof(e->'product_id') = 'string'
  )
  select case
    when not coalesce((select is_bundle from s), false)
      then coalesce((select track_inventory and stock_quantity = 0 from s), false)
    when (select count(*) from it) = 0
      then true
    else exists (
      select 1
        from it
        left join public.products c
               on c.id::text = it.pid
              and c.business_id = (select business_id from s)
       where c.id is null or not c.is_active
          or (c.track_inventory
              and floor(coalesce(c.stock_quantity, 0)::numeric / it.qty) < 1)
    )
  end
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_pagina(p_business uuid, p_filtre jsonb, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_lim        int := least(greatest(coalesce(p_limit, 20), 1), 96);
  v_off        int := greatest(coalesce(p_offset, 0), 0);
  v_sort       text := coalesce(p_filtre->>'sortare', '');
  v_categorii  text[] := case
    when jsonb_typeof(p_filtre->'categorii') = 'array'
      then (select array_agg(x #>> '{}') from jsonb_array_elements(p_filtre->'categorii') x)
    else null end;
  v_ascunse    text[] := public.categorii_ascunse(p_business);
  v_pmin       numeric := nullif(p_filtre->>'pretMin', '')::numeric;
  v_pmax       numeric := nullif(p_filtre->>'pretMax', '')::numeric;
  v_reduceri   boolean := coalesce((p_filtre->>'reduceri')::boolean, false);
  v_stoc       boolean := coalesce((p_filtre->>'stoc')::boolean, false);
  v_fara_img   boolean := coalesce((p_filtre->>'faraImagini')::boolean, false);
  v_fara_stoc  boolean := coalesce((p_filtre->>'faraStocAscuns')::boolean, false);
  v_grupuri    jsonb := case when jsonb_typeof(p_filtre->'fatete') = 'array'
                             then p_filtre->'fatete' else '[]'::jsonb end;
  v_samanta    bigint := coalesce(nullif(p_filtre->>'samanta', '')::bigint, 0);
  v_ordine     jsonb := case
    when jsonb_typeof(p_filtre->'ordine') = 'object' and p_filtre->'ordine' <> '{}'::jsonb
      then p_filtre->'ordine'
    else null end;
  v_baza       text := case
    when v_sort = 'manual' then coalesce(nullif(p_filtre->>'ordineRest', ''), 'newest')
    else v_sort end;
  v_out        jsonb;
begin
  if not exists (
    select 1 from public.businesses b
     where b.id = p_business and (b.is_published or b.user_id = auth.uid())
  ) then
    return jsonb_build_object('randuri', '[]'::jsonb, 'total', 0);
  end if;

  with vizibile as (
    select c.*
      from public.catalog_produs c
     where c.business_id = p_business
       and (not v_fara_img  or c.are_imagine)
       and (not v_fara_stoc or not c.fara_stoc)
       and (c.category is null or c.category <> all (v_ascunse))
  ),
  filtrate as (
    select v.*
      from vizibile v
     where (v_categorii is null or v.category = any(v_categorii))
       and (v_pmin is null or v.price_min >= v_pmin)
       and (v_pmax is null or v.price_min <= v_pmax)
       and (not v_reduceri or (v.compare_at_price is not null and v.compare_at_price > v.price_min))
       and (not v_stoc or not v.fara_stoc)
       and (
         jsonb_array_length(v_grupuri) = 0
         or not exists (
           select 1
             from jsonb_array_elements(v_grupuri) g
            where jsonb_typeof(g) = 'array'
              and not (v.fatete && (select array_agg(x #>> '{}') from jsonb_array_elements(g) x))
         )
       )
  ),
  pagina as (
    select f.*, count(*) over () as total_filtrate
      from filtrate f
     order by
       case when v_sort = 'manual' and v_ordine is not null
            then coalesce((v_ordine ->> f.product_id::text)::int, 2147483647) end asc nulls last,
       case when v_baza = 'price_asc'  then f.price_min end asc  nulls last,
       case when v_baza = 'price_desc' then f.price_min end desc nulls last,
       case when v_baza = 'name_asc'   then f.name collate public.ro_numeric end asc nulls last,
       case when v_baza = 'newest'     then f.creat end desc nulls last,
       case when v_baza = 'random'
            then (('x' || substr(f.product_id::text, 1, 8))::bit(32)::bigint # v_samanta) end asc nulls last,
       case when v_baza in ('price_asc','price_desc','name_asc','newest','random') then null
            else (case when f.is_featured then 0 else 1 end) end asc nulls last,
       case when v_baza in ('price_asc','price_desc','name_asc','newest','random') then null
            else f.sort_order end asc nulls last,
       f.product_id asc
     limit v_lim offset v_off
  )
  select jsonb_build_object(
    'total', coalesce((select max(total_filtrate) from pagina), 0),
    'randuri', coalesce(jsonb_agg(to_jsonb(p) - 'total_filtrate' - 'business_id' - 'cauta_norm' - 'proiectat_la'), '[]'::jsonb)
  ) into v_out
  from pagina p;

  return coalesce(v_out, jsonb_build_object('randuri', '[]'::jsonb, 'total', 0));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_randuri(p_business uuid, p_spec jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_fara_img  boolean := coalesce((p_spec->>'faraImagini')::boolean, false);
  v_fara_stoc boolean := coalesce((p_spec->>'faraStocAscuns')::boolean, false);
  v_featured  int     := coalesce((p_spec->>'featuredLimit')::int, 0);
  v_sectiuni  jsonb   := case when jsonb_typeof(p_spec->'sectiuni') = 'array'
                              then p_spec->'sectiuni' else '[]'::jsonb end;
  v_ascunse   text[]  := public.categorii_ascunse(p_business);
  v_out       jsonb   := '{}'::jsonb;
  v_randuri   jsonb;
  s           jsonb;
  v_mod       text;
  v_lim       int;
  v_ids       uuid[];
  v_cat       text[];
begin
  if not exists (
    select 1 from public.businesses b
     where b.id = p_business and (b.is_published or b.user_id = auth.uid())
  ) then
    return jsonb_build_object('featured', '[]'::jsonb, 'sectiuni', '{}'::jsonb);
  end if;

  if v_featured > 0 then
    select coalesce(jsonb_agg(to_jsonb(t) - 'business_id' - 'cauta_norm' - 'proiectat_la'), '[]'::jsonb)
      into v_randuri
      from (
        select c.* from public.catalog_produs c
         where c.business_id = p_business
           and c.is_featured
           and (not v_fara_img  or c.are_imagine)
           and (not v_fara_stoc or not c.fara_stoc)
           and (c.category is null or c.category <> all (v_ascunse))
         order by c.sort_order, c.product_id
         limit least(v_featured, 96)
      ) t;
    v_out := jsonb_set(v_out, '{featured}', v_randuri);
  else
    v_out := jsonb_set(v_out, '{featured}', '[]'::jsonb);
  end if;

  v_out := jsonb_set(v_out, '{sectiuni}', '{}'::jsonb);

  for s in select * from jsonb_array_elements(v_sectiuni) loop
    v_mod := s->>'mode';
    v_lim := least(greatest(coalesce((s->>'limit')::int, 8), 1), 24);

    if v_mod = 'selected' then
      v_ids := case when jsonb_typeof(s->'productIds') = 'array'
                    then (select array_agg((x #>> '{}')::uuid) from jsonb_array_elements(s->'productIds') x)
               end;
      select coalesce(jsonb_agg(to_jsonb(t) - 'business_id' - 'cauta_norm' - 'proiectat_la'), '[]'::jsonb)
        into v_randuri
        from (
          select c.* from public.catalog_produs c
           where c.business_id = p_business
             and v_ids is not null and c.product_id = any(v_ids)
             and (not v_fara_img  or c.are_imagine)
             and (not v_fara_stoc or not c.fara_stoc)
             and (c.category is null or c.category <> all (v_ascunse))
           order by array_position(v_ids, c.product_id)
           limit v_lim
        ) t;

    elsif v_mod = 'category' then
      v_cat := case when jsonb_typeof(s->'categorii') = 'array'
                    then (select array_agg(x #>> '{}') from jsonb_array_elements(s->'categorii') x)
               end;
      select coalesce(jsonb_agg(to_jsonb(t) - 'business_id' - 'cauta_norm' - 'proiectat_la'), '[]'::jsonb)
        into v_randuri
        from (
          select c.* from public.catalog_produs c
           where c.business_id = p_business
             and v_cat is not null and c.category = any(v_cat)
             and (not v_fara_img  or c.are_imagine)
             and (not v_fara_stoc or not c.fara_stoc)
             and (c.category is null or c.category <> all (v_ascunse))
           order by (case when c.is_featured then 0 else 1 end), c.sort_order, c.product_id
           limit v_lim
        ) t;

    else
      select coalesce(jsonb_agg(to_jsonb(t) - 'business_id' - 'cauta_norm' - 'proiectat_la'), '[]'::jsonb)
        into v_randuri
        from (
          select c.* from public.catalog_produs c
           where c.business_id = p_business
             and c.is_bundle
             and (not v_fara_img  or c.are_imagine)
             and (not v_fara_stoc or not c.fara_stoc)
             and (c.category is null or c.category <> all (v_ascunse))
           order by (case when c.is_featured then 0 else 1 end), c.sort_order, c.product_id
           limit v_lim
        ) t;
    end if;

    v_out := jsonb_set(v_out, array['sectiuni', s->>'id'], coalesce(v_randuri, '[]'::jsonb));
  end loop;

  return v_out;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_reface_cuvinte(p_business uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_nr int;
begin
  create temporary table if not exists _per (cuvant text, product_id uuid) on commit drop;
  -- `where true` NU e decor: rolul `service_role` ruleaza cu paza „safeupdate", care
  -- respinge orice DELETE fara WHERE. Un `delete from _per;` gol facea functia sa
  -- arunce „DELETE requires a WHERE clause" — deci reconstructia vocabularului
  -- esua TACUT ori de cate ori era chemata din cron, si mergea doar cand o
  -- rulam de mana din consola (unde rolul e altul, fara paza).
  delete from _per where true;
  insert into _per (cuvant, product_id)
  select distinct w, c.product_id
    from public.catalog_produs c
    cross join lateral regexp_split_to_table(
      regexp_replace(regexp_replace(c.cauta_norm, '([0-9])([a-z])', '\1 \2', 'g'),
                     '([a-z])([0-9])', '\1 \2', 'g'), '[^a-z0-9]+') w
   where c.business_id = p_business and length(w) >= 3;

  delete from public.catalog_cuvant
   where business_id = p_business and cuvant not in (select cuvant from _per);
  insert into public.catalog_cuvant (business_id, cuvant, cate)
  select p_business, cuvant, count(*) from _per group by cuvant
  on conflict (business_id, cuvant) do update set cate = excluded.cate;

  delete from public.catalog_index_cuvant i
   where i.business_id = p_business
     and not exists (select 1 from _per p where p.cuvant = i.cuvant and p.product_id = i.product_id);
  insert into public.catalog_index_cuvant (business_id, cuvant, product_id)
  select p_business, cuvant, product_id from _per on conflict do nothing;

  select count(distinct cuvant) into v_nr from _per;
  return v_nr;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_scrie_rezumat(p_randuri jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_afectate int;
begin
  insert into public.catalog_rezumat (
    business_id, fara_imagini, fara_stoc_ascuns, total, price_min, price_max,
    categorii, fatete, calculat_la)
  select (r->>'business_id')::uuid,
         (r->>'fara_imagini')::boolean,
         (r->>'fara_stoc_ascuns')::boolean,
         (r->>'total')::int,
         (r->>'price_min')::numeric,
         (r->>'price_max')::numeric,
         coalesce((select array_agg(x #>> '{}') from jsonb_array_elements(r->'categorii') x), '{}'::text[]),
         coalesce(r->'fatete', '{}'::jsonb),
         now()
    from jsonb_array_elements(p_randuri) r
  on conflict (business_id, fara_imagini, fara_stoc_ascuns) do update set
    total       = excluded.total,
    price_min   = excluded.price_min,
    price_max   = excluded.price_max,
    categorii   = excluded.categorii,
    fatete      = excluded.fatete,
    calculat_la = excluded.calculat_la;

  get diagnostics v_afectate = row_count;
  return v_afectate;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.catalog_verifica(p_esantion integer DEFAULT 300)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_lipsa int; v_in_plus int; v_stoc int; v_total int;
begin
  select count(*) into v_lipsa
    from (select p.id from public.products p
           where p.is_active
             and not exists (select 1 from public.catalog_produs c where c.product_id = p.id)
           limit p_esantion) t;

  select count(*) into v_in_plus
    from (select c.product_id from public.catalog_produs c
           where not exists (select 1 from public.products p
                              where p.id = c.product_id and p.is_active)
           limit p_esantion) t;

  select count(*) into v_stoc
    from (select c.product_id from public.catalog_produs c
           where c.proiectat_la is not null
             and not exists (select 1 from public.catalog_murdar m where m.product_id = c.product_id)
             and c.fara_stoc is distinct from public.catalog_fara_stoc(c.product_id)
           limit p_esantion) t;

  v_total := v_lipsa + v_in_plus + v_stoc;

  if v_total > 0 then
    insert into public.error_logs (severity, action, message, details)
    values ('error', 'catalog_verifica',
            format('Proiectia catalogului a divergat: %s lipsa, %s in plus, %s cu stoc gresit',
                   v_lipsa, v_in_plus, v_stoc),
            jsonb_build_object('lipsa', v_lipsa, 'in_plus', v_in_plus, 'stoc', v_stoc,
                               'esantion', p_esantion));
  end if;

  return v_total;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.categorii_ascunse(p_business uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with recursive ascunse as (
    select c.id, c.name
      from public.categories c
     where c.business_id = p_business
       and not c.is_active
    union
    select k.id, k.name
      from public.categories k
      join ascunse a on k.parent_id = a.id
     where k.business_id = p_business
  )
  select coalesce(array_agg(distinct a.name), '{}'::text[])
    from ascunse a
   where not exists (
     select 1
       from public.categories v
      where v.business_id = p_business
        and v.name = a.name
        and not exists (select 1 from ascunse b where b.id = v.id)
   );
$function$
;

CREATE OR REPLACE FUNCTION public.ceasul_bazei()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ select now() $function$
;

CREATE OR REPLACE FUNCTION public.claim_discount_use(p_discount_id uuid, p_customer_phone text, p_customer_email text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_key   text;
  v_lim   integer;
  v_prima boolean;
  v_biz   uuid;
  v_id    uuid;
begin
  select per_customer_limit, doar_prima_comanda, business_id
    into v_lim, v_prima, v_biz
  from public.discounts where id = p_discount_id;

  v_key := public.discount_customer_key(p_customer_phone, p_customer_email);

  if (v_lim is not null or v_prima) and v_key is null then
    return null;
  end if;

  if v_prima and exists (
    select 1 from public.orders o
    where o.business_id = v_biz
      and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = v_key
  ) then
    return null;
  end if;

  begin
    v_id := public.reserve_discount_for_customer(p_discount_id, v_key);
    if v_id is null then return null; end if;

    update public.discounts
    set uses_count = uses_count + 1, updated_at = now()
    where id = p_discount_id
      and (max_uses is null or uses_count < max_uses)
      and is_active
      and (starts_at is null or starts_at <= now())
      and (expires_at is null or expires_at >= now());

    if not found then
      raise exception 'campania refuza' using errcode = 'P0001';
    end if;

    return v_id;

  exception
    when sqlstate 'P0001' then
      return null;
  end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.comanda_incasata(p_status text, p_payment_status text, p_payment_method text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when p_status in ('cancelled', 'refunded') then false
    when p_payment_status = 'refunded' then false
    when p_payment_status = 'paid' then true
    when p_payment_method in ('cash_on_delivery', 'cod', 'ramburs')
      then p_status = 'delivered'
    else false
  end
$function$
;

CREATE OR REPLACE FUNCTION public.combinatie_aprinsa(p_combinatie jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select coalesce(nullif(p_combinatie ->> 'enabled', '') <> 'false', true)
$function$
;

CREATE OR REPLACE FUNCTION public.comenzi_pe_judet(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date, p_canal text DEFAULT NULL::text)
 RETURNS TABLE(judet text, comenzi integer, vanzari numeric, medie numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la))
  select coalesce(nullif(btrim(o.shipping_address ->> 'county'), ''), 'Necunoscut') as judet,
         count(*)::int,
         round(coalesce(sum(o.total), 0), 2),
         round(coalesce(sum(o.total), 0) / nullif(count(*), 0), 2)
    from public.orders o, f
   where o.business_id = p_business
     and o.status not in ('cancelled', 'refunded')
     and (o.created_at at time zone 'Europe/Bucharest')::date between f.de_la and f.pana_la
     and (
       p_canal is null
       or (p_canal = 'magazin' and o.order_source ->> 'marketplace' is null)
       or (p_canal <> 'magazin' and o.order_source ->> 'marketplace' = p_canal)
     )
   group by 1
   order by 2 desc
$function$
;

CREATE OR REPLACE FUNCTION public.consuma_limita(p_cheie text, p_limita integer, p_fereastra_sec integer, p_blocare_sec integer DEFAULT 0, p_cost integer DEFAULT 1)
 RETURNS TABLE(permis boolean, blocat_pana timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_acum timestamptz := clock_timestamp();
  v_start timestamptz; v_lovituri integer; v_blocat timestamptz;
  v_cost integer := greatest(1, coalesce(p_cost, 1));
begin
  insert into public.rate_limits (cheie, fereastra_start, lovituri)
  values (p_cheie, v_acum, 0) on conflict (cheie) do nothing;

  select r.fereastra_start, r.lovituri, r.blocat_pana
    into v_start, v_lovituri, v_blocat
  from public.rate_limits r where r.cheie = p_cheie for update;

  if v_blocat is not null and v_blocat > v_acum then
    return query select false, v_blocat; return;
  end if;

  if v_start < v_acum - make_interval(secs => p_fereastra_sec) then
    v_start := v_acum; v_lovituri := 0;
  end if;

  v_lovituri := v_lovituri + v_cost;
  v_blocat := null;
  if v_lovituri > p_limita and p_blocare_sec > 0 then
    v_blocat := v_acum + make_interval(secs => p_blocare_sec);
  end if;

  update public.rate_limits
     set fereastra_start = v_start, lovituri = v_lovituri,
         blocat_pana = v_blocat, actualizat_la = v_acum
   where cheie = p_cheie;

  return query select (v_lovituri <= p_limita), v_blocat;
end; $function$
;

CREATE OR REPLACE FUNCTION public.consuma_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_biz uuid;
  v_deja timestamptz;
  v_r jsonb;
begin
  /*
   * Consumul de stoc al unei comenzi de marketplace, INTR-O SINGURA TRANZACTIE cu
   * inregistrarea lui.
   *
   * ═══ CE REPARA ═══
   *
   * Erau trei pasi separati: insert comanda -> insert rand lateral -> consum stoc
   * -> scriere `stoc_rezervat`. Iar `isNew` se hotara dupa INSERAREA COMENZII
   * (unicitate pe `order_number`), nu dupa consum.
   *
   * Deci daca consumul pica — o eroare de doua secunde —, sincronizarea urmatoare
   * gasea comanda deja creata, punea `isNew = false` si SAREA blocul de stoc. Pe
   * vecie. Exact tiparul „s-a intamplat o data, apoi idempotenta impiedica
   * repararea".
   *
   * Acum marcajul e `stoc_marketplace_la`, pus in ACEEASI instructiune cu
   * scrierea consumului. Cat timp e NULL, consumul se reincearca la fiecare
   * sincronizare — deci greseala se repara singura. Odata pus, nu se mai repeta.
   *
   * Si `stoc_rezervat` primeste CE S-A CONSUMAT, nu ce s-a cerut: pe marketplace
   * se plafoneaza, deci cele doua chiar difera, iar anularea ar da inapoi mai mult
   * decat s-a luat.
   */
  select business_id, stoc_marketplace_la into v_biz, v_deja
    from public.orders where id = p_order_id for update;
  if not found then return jsonb_build_object('gasit', false); end if;
  if p_business_id is not null and v_biz is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;
  if v_deja is not null then
    return jsonb_build_object('gasit', true, 'deja', true);
  end if;

  v_r := public.consuma_stoc_marketplace(p_produse, p_variante);

  update public.orders
     set stoc_rezervat = v_r->'consumat',
         stoc_marketplace_la = now(),
         updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('gasit', true, 'deja', false, 'lipsa', coalesce(v_r->'lipsa','[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.consuma_stoc_marketplace(p_produse jsonb, p_variante jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r record; v_vechi int; v_luat int;
  v_lipsa jsonb := '[]'::jsonb; v_prod_consumat jsonb := '[]'::jsonb; v_v jsonb;
begin
  for r in
    select (e->>'product_id')::uuid as pid,
           sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as qty
      from jsonb_array_elements(coalesce(p_produse,'[]'::jsonb)) e
     where e->>'product_id' is not null group by 1
    having sum(greatest(0, coalesce((e->>'quantity')::int,0))) > 0 order by 1
  loop
    select stock_quantity into v_vechi from products
     where id = r.pid and track_inventory = true and stock_quantity is not null for update;
    if v_vechi is null then continue; end if;
    v_luat := least(r.qty, greatest(0, v_vechi));
    if v_vechi < r.qty then
      v_lipsa := v_lipsa || jsonb_build_object('product_id', r.pid, 'cerut', r.qty, 'disponibil', v_vechi);
    end if;
    if v_luat > 0 then
      v_prod_consumat := v_prod_consumat || jsonb_build_object('product_id', r.pid, 'quantity', v_luat);
    end if;
    update products set stock_quantity = greatest(0, stock_quantity - r.qty) where id = r.pid;
  end loop;

  v_v := public.scade_variante_raportat(coalesce(p_variante,'[]'::jsonb));
  return jsonb_build_object(
    'ok', true,
    'lipsa', v_lipsa || coalesce(v_v->'lipsa','[]'::jsonb),
    -- CE S-A LUAT CU ADEVARAT. Se scrie in `stoc_rezervat`, ca anularea sa nu dea
    -- inapoi mai mult decat s-a consumat: pe marketplace se plafoneaza, deci
    -- „cerut" si „luat" chiar difera.
    'consumat', jsonb_build_object('produse', v_prod_consumat, 'variante', coalesce(v_v->'consumat','[]'::jsonb)));
end; $function$
;

CREATE OR REPLACE FUNCTION public.cont_anuleaza_comanda(p_business uuid, p_cont uuid, p_order uuid)
 RETURNS TABLE(ok boolean, motiv text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_o record; v_rez jsonb;
begin
  if not exists (
    select 1 from privat.cont_comanda l
     where l.business_id = p_business and l.cont_id = p_cont
       and l.order_id = p_order and l.vedere = 'intreaga'
  ) then
    return query select false, 'negasita';
    return;
  end if;

  /* ⚠⚠ Blocata INAINTE de citire: altfel comerciantul sau un webhook de plata
     puteau muta comanda intre verificare si anulare, iar anularea castiga. */
  select o.status, o.payment_status, o.payment_method,
         coalesce(o.order_source ? 'marketplace', false) as mk,
         coalesce((o.order_source -> 'easysales' ->> 'stapan') = 'easysales', false) as es
    into v_o
    from public.orders o where o.id = p_order and o.business_id = p_business
     for update;

  if v_o.status is null then
    return query select false, 'negasita';
    return;
  end if;
  if v_o.mk then
    return query select false, 'marketplace';
    return;
  end if;
  /* easySales: comanda se proceseaza acolo (factura, AWB). Anularea o face comerciantul, din
     easySales sau cu butonul din Edinio, care anuleaza intai la ei. */
  if v_o.es then
    return query select false, 'procesata-extern';
    return;
  end if;
  if v_o.status <> 'pending' then
    return query select false, 'prea-tarziu';
    return;
  end if;
  /* ⚠⚠ Numai neplatita si cu plata care nu poate fi in curs: la card, banii pot
     intra chiar acum, iar o comanda anulata si platita e bani de intors de mana. */
  if coalesce(v_o.payment_status, 'unpaid') <> 'unpaid' then
    return query select false, 'platita';
    return;
  end if;
  if coalesce(v_o.payment_method, '') not in ('cash_on_delivery', 'ramburs', 'bank_transfer') then
    return query select false, 'plata-online';
    return;
  end if;

  v_rez := public.aplica_tranzitia_comenzii(p_order, 'cancelled', null, p_business, true);
  if coalesce((v_rez->>'gasit')::boolean, false) = false then
    return query select false, 'negasita';
    return;
  end if;

  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'anulare-comanda', jsonb_build_object('comanda', p_order));

  return query select true, 'anulata';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_buget_email_epuizat(p_business uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
           select count(*)
             from privat.cont_cod x
            where x.business_id = p_business and x.fel = 'email'
              and x.creat_la >= privat.cont_inceputul_zilei()
         ), 0)
         >= coalesce((
           select case
                    when (st.cont_client_config->>'buget_email_zilnic') ~ '^[0-9]{1,5}$'
                      then (st.cont_client_config->>'buget_email_zilnic')::integer
                  end
             from privat.store_settings st
            where st.business_id = p_business
         ), 300);
$function$
;

CREATE OR REPLACE FUNCTION public.cont_cate_conturi(p_business uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer
    from privat.cont_cumparator c
   where c.business_id = p_business and c.sters_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_cere_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid DEFAULT NULL::uuid, p_minute integer DEFAULT 10, p_ip text DEFAULT NULL::text, p_provocare_hash text DEFAULT NULL::text, p_parola_hash text DEFAULT NULL::text)
 RETURNS TABLE(ok boolean, motiv text, destinatie text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dest text; v_vii integer; v_cate integer; v_buget integer; v_azi integer;
  v_cont uuid := p_cont;
  v_existent boolean := false;
begin
  /* ⚠⚠ Intrarea numai cu cod e INCHISA: cu parole, ar fi ocolit parola. */
  if p_scop is null or p_scop not in ('adaugare-contact', 'inregistrare', 'resetare-parola', 'doi-pasi') then
    return query select false, 'scop-inchis', null::text;
    return;
  end if;
  if p_scop = 'adaugare-contact' and p_cont is null then
    return query select false, 'alt-cont', null::text;
    return;
  end if;
  if p_scop <> 'adaugare-contact' and (p_provocare_hash is null or p_fel <> 'email') then
    return query select false, 'fara-provocare', null::text;
    return;
  end if;
  if p_scop = 'inregistrare' and (p_parola_hash is null or p_parola_hash not like 'scrypt$%') then
    return query select false, 'fara-parola', null::text;
    return;
  end if;

  v_dest := privat.cont_normalizeaza(p_fel, p_destinatie_bruta);
  /* ⚠ Aceeasi forma ca `cont_cod_destinatie_are_forma`: altfel insertul ar fi
     aruncat, iar ruta ar fi raspuns 500 in loc de un refuz. */
  if v_dest is null
     or (p_fel = 'email' and (v_dest !~ '^[^@[:space:],;<>"\\]+@[^@[:space:],;<>"\\]+\.[a-z]{2,}$' or length(v_dest) > 254))
     or (p_fel = 'telefon' and length(v_dest) < 9) then
    return query select false, 'contact-nevalid', null::text;
    return;
  end if;

  /*
    ⚠⚠ PLAFOANELE SE NUMARA SI CODUL SE SCRIE SUB ACEEASI INCUIETOARE, pe
    destinatie. Fara ea, cereri trimise deodata treceau toate de numaratoare
    inainte ca vreuna sa scrie.
  */
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || p_fel || ':' || v_dest, 0));

  if exists (
    select 1 from privat.cont_contact_blocat x
     where x.business_id = p_business and x.fel = p_fel and x.valoare = v_dest
       and x.expira_la > now()
  ) then
    return query select false, 'blocat', v_dest;
    return;
  end if;

  /*
    ⚠ Resetarea: contul se cauta ACUM, dar lipsa lui nu iese inca; iese abia dupa
    plafoane, cu un rand-momeala, ca adresa fara cont sa arate din afara exact ca
    una cu cont (aceleasi plafoane, un cod „viu", aceleasi raspunsuri la verificare
    si la retrimitere).
    ⚠ Al doilea pas se trimite numai pe o adresa a CHIAR contului care a trecut
    de parola.
  */
  if p_scop = 'resetare-parola' then
    select k.cont_id into v_cont
      from privat.cont_contact k
      join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id
     where k.business_id = p_business and k.fel = p_fel and k.valoare = v_dest
       and c.sters_la is null;
  elsif p_scop = 'doi-pasi' then
    if p_cont is null or not exists (
      select 1 from privat.cont_contact k
        join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id
       where k.business_id = p_business and k.cont_id = p_cont
         and k.fel = p_fel and k.valoare = v_dest and c.sters_la is null
    ) then
      return query select false, 'alt-cont', v_dest;
      return;
    end if;
  elsif p_scop = 'inregistrare' then
    v_cont := null;
    v_existent := exists (
      select 1 from privat.cont_contact k
        join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id
       where k.business_id = p_business and k.fel = p_fel and k.valoare = v_dest and c.sters_la is null
    );
  end if;

  if p_ip is not null then
    select count(*) into v_cate
      from privat.cont_cod x
     where x.business_id = p_business and x.ip = p_ip
       and x.creat_la > now() - interval '1 hour';
    if v_cate >= 15 then
      return query select false, 'prea-multe-de-aici', v_dest;
      return;
    end if;
  end if;

  select count(*) into v_vii
    from privat.cont_cod x
   where x.business_id = p_business and x.fel = p_fel and x.destinatie = v_dest
     and x.scop = p_scop and x.folosit_la is null and x.expira_la > now();
  if v_vii >= 3 then
    return query select false, 'are-cod-viu', v_dest;
    return;
  end if;

  /*
    ⚠⚠ Codurile pasului doi se numara SEPARAT de cele cerute de oricine (cont nou,
    resetare): altfel un strain care cere coduri pe adresa omului i-ar fi blocat
    intrarea, desi pasul doi se deschide numai cu parola lui.
  */
  select count(*) into v_cate
    from privat.cont_cod x
   where x.business_id = p_business and x.fel = p_fel and x.destinatie = v_dest
     and ((x.scop = 'doi-pasi') = (p_scop = 'doi-pasi'))
     and x.creat_la > now() - interval '15 minutes';
  if v_cate >= 4 then
    return query select false, 'prea-multe', v_dest;
    return;
  end if;

  /* ⚠ Tot de aceea, plafonul zilnic al magazinului nu opreste pasul doi. */
  if p_scop <> 'doi-pasi' then
    /* ⚠ Garda de cifre: setarea se poate scrie direct din browser, iar un „abc" sau
       „300.5" ar fi aruncat aici 22P02 si ar fi oprit contul nou si resetarea. */
    select coalesce(case when (st.cont_client_config->>(case when p_fel = 'telefon' then 'buget_sms_zilnic' else 'buget_email_zilnic' end)) ~ '^[0-9]{1,5}$'
                         then (st.cont_client_config->>(case when p_fel = 'telefon' then 'buget_sms_zilnic' else 'buget_email_zilnic' end))::integer end,
                    case when p_fel = 'telefon' then 100 else 300 end)
      into v_buget
      from privat.store_settings st where st.business_id = p_business;

    select count(*) into v_azi
      from privat.cont_cod x
     where x.business_id = p_business and x.fel = p_fel
       and x.creat_la >= privat.cont_inceputul_zilei();
    if v_azi >= coalesce(v_buget, case when p_fel = 'telefon' then 100 else 300 end) then
      return query select false, 'buget-epuizat', v_dest;
      return;
    end if;
  end if;

  /* Resetare pe o adresa fara cont: un rand-momeala, cu un cod pe care nu-l poate
     potrivi nimic (nu e amprenta unui cod de sase cifre), si nimic nu pleaca. */
  if p_scop = 'resetare-parola' and v_cont is null then
    insert into privat.cont_cod (business_id, cont_id, scop, fel, destinatie, cod_hash, expira_la, ip, provocare_hash)
    values (p_business, null, p_scop, p_fel, v_dest, 'momeala:' || gen_random_uuid()::text,
            now() + make_interval(mins => greatest(1, least(60, p_minute))), p_ip, p_provocare_hash);
    return query select false, 'fara-cont', v_dest;
    return;
  end if;

  insert into privat.cont_cod (business_id, cont_id, scop, fel, destinatie, cod_hash, expira_la, ip, provocare_hash, parola_hash)
  values (p_business, v_cont, p_scop, p_fel, v_dest, p_cod_hash,
          now() + make_interval(mins => greatest(1, least(60, p_minute))), p_ip,
          p_provocare_hash, case when p_scop = 'inregistrare' then p_parola_hash end);

  /* Pentru textul emailului, nu pentru raspunsul rutei. */
  return query select true, case when v_existent then 'trimis-cont-existent' else 'trimis' end, v_dest;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_comanda_mea(p_business uuid, p_cont uuid, p_order uuid)
 RETURNS TABLE(order_id uuid, numar text, creata_la timestamp with time zone, stare text, incasata boolean, metoda_plata text, subtotal numeric, transport numeric, reducere numeric, taxa_ramburs numeric, total numeric, linii jsonb, livrare jsonb, firma jsonb, factura jsonb, curier text, awb text, urmarire text, vedere text, reducere_card numeric, reducere_ramburs numeric, cod_reducere text, tva numeric, cota_tva numeric, regim_tva boolean, stare_plata text, economie_oferte numeric, detalii text, awb_emis_la timestamp with time zone, curier_real text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    o.id, o.order_number, o.created_at, o.status,
    public.comanda_incasata(o.status, o.payment_status, o.payment_method),
    case when l.vedere = 'intreaga' then o.payment_method else null end,
    case when l.vedere = 'intreaga' then o.subtotal else null end,
    case when l.vedere = 'intreaga' then o.shipping_cost else null end,
    case when l.vedere = 'intreaga' then o.discount_amount else null end,
    case when l.vedere = 'intreaga' then o.cod_fee_amount else null end,
    o.total,
    (
      /*
        ⚠ Imaginea si legatura vin din catalogul de AZI, nu din clipa comenzii:
        produsul poate fi sters (27 de linii pe productie) sau dezactivat. Join-ul
        poarta si magazinul. `product_id` e text in jsonb si poate fi `extra_...`,
        deci se transforma in uuid numai cand chiar arata a uuid.
      */
      select coalesce(jsonb_agg(jsonb_build_object(
               'nume', t.li->>'name', 'cantitate', t.li->>'quantity',
               'pret', t.li->>'price', 'produs_id', t.li->>'product_id',
               'extra', coalesce(t.li->>'product_id', '') like 'extra\_%',
               'imagine', case when jsonb_typeof(p.images->0) = 'string' then p.images->>0 end,
               'slug', case when p.is_active then p.slug end,
               'personalizare', case when l.vedere = 'intreaga' then privat.cont_personalizarea_liniei(t.li) else null end,
               'defalcare', case when l.vedere = 'intreaga' then privat.cont_defalcarea_liniei(t.li) else null end
             ) order by t.ord), '[]'::jsonb)
        from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as t(li, ord)
        left join public.products p
          on p.business_id = o.business_id
         and p.id = case
                      when coalesce(t.li->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        then (t.li->>'product_id')::uuid
                    end
    ),
    case when l.vedere = 'intreaga' then jsonb_build_object(
      'nume', o.customer_name, 'telefon', o.customer_phone, 'email', o.customer_email,
      'adresa', o.shipping_address->>'address',
      'adresa_acasa', o.shipping_address->>'home_address',
      'oras', o.shipping_address->>'city', 'judet', o.shipping_address->>'county',
      /* ⚠ `postal_code` (checkout de azi) sau `postalCode` (mai vechi). NU `postcode`. */
      'cod_postal', coalesce(
        nullif(btrim(coalesce(o.shipping_address->>'postal_code', '')), ''),
        nullif(btrim(coalesce(o.shipping_address->>'postalCode', '')), '')
      ),
      'tara', o.shipping_address->>'country',
      'fel_livrare', o.shipping_address->>'delivery_type',
      /* ⚠ Ridicarea personala are `delivery_type = 'address'` si `courier = 'pickup'`:
         felul se hotaraste si dupa curierul ales, nu numai dupa `delivery_type`. */
      'curier_ales', o.shipping_address->>'courier',
      'eticheta_livrare', o.shipping_address->>'courier_label',
      'punct', o.shipping_address->>'locker_name',
      'punct_adresa', o.shipping_address->>'locker_address',
      'punct_oras', o.shipping_address->>'locker_city',
      'punct_judet', o.shipping_address->>'locker_county'
    ) else null::jsonb end,
    case when l.vedere = 'intreaga' then jsonb_build_object(
      'denumire', o.billing_company->>'company_name',
      'cui', o.billing_company->>'cui',
      'reg_com', o.billing_company->>'reg_com',
      'adresa', o.billing_company->>'address',
      'oras', o.billing_company->>'city',
      'judet', o.billing_company->>'county',
      'platitor_tva', case when jsonb_typeof(o.billing_company->'vat_payer') = 'boolean'
                           then o.billing_company->'vat_payer' end
    ) else null::jsonb end,
    case when l.vedere = 'intreaga' then privat.cont_documentul_comenzii(o) else null::jsonb end,
    case when l.vedere = 'intreaga' then awb.curier else null end,
    case when l.vedere = 'intreaga' then awb.awb else null end,
    case when l.vedere = 'intreaga' then awb.url else null end,
    l.vedere,
    case when l.vedere = 'intreaga' then o.card_discount_amount else null end,
    case when l.vedere = 'intreaga' then o.cod_discount_amount else null end,
    case when l.vedere = 'intreaga' then o.discount_code else null end,
    case when l.vedere = 'intreaga' then o.vat_amount else null end,
    case when l.vedere = 'intreaga' then o.vat_rate else null end,
    case when l.vedere = 'intreaga' then o.prices_include_vat else null end,
    /* ⚠ Starea BRUTA a platii, numai ca sa se poata spune „suma a fost returnata".
       Ecranul nu o citeste niciodata singura: la ramburs, o comanda livrata ramane
       `unpaid` si e totusi incasata (regula e `comanda_incasata`). */
    case when l.vedere = 'intreaga' then o.payment_status else null end,
    /* ⚠ INFORMATIV: reducerea din oferte e deja scazuta in pretul liniilor. */
    case when l.vedere = 'intreaga' then o.offer_discount_amount else null end,
    /* Campurile completate de om la checkout; JSON cheiat pe id-ul campului sau
       text simplu. Se parseaza in TypeScript, cu `try`: un cast gresit aici ar
       rupe toata citirea. */
    case when l.vedere = 'intreaga' then o.notes else null end,
    case when l.vedere = 'intreaga' then awb.emis_la else null end,
    case when l.vedere = 'intreaga' then awb.curier_real else null end
  from privat.cont_comanda l
  join public.orders o on o.id = l.order_id and o.business_id = l.business_id
  /* easySales: AWB-ul viu al comenzii procesate la ei (cel mai nou, neanulat), cu curierul REAL
     din harta pe `courier.id`. Numai cat comanda e a lor (`stapan`). */
  left join lateral (
    select x.awb_viu, x.awb_la, x.awb_curier
      from public.easysales_comenzi x
     where x.order_uuid = o.id and x.business_id = o.business_id
       and x.directie = 'iesire' and x.stapan = 'easysales'
     limit 1
  ) es on true
  left join lateral (
    select v.curier, v.awb, v.url, v.emis_la, v.curier_real
      from (values
        ('cargus', o.cargus_awb_number, null::text, o.cargus_awb_at, null::text),
        ('colete', o.colete_awb_number, null::text, o.colete_awb_at, null::text),
        -- Curiera e broker: cumparatorul primeste numarul PARTENERULUI (DPD), cu care il cauta
        -- curierul care chiar livreaza; fara el, numarul Curiera, ca pana acum.
        ('curiera',
          coalesce(nullif(btrim(o.curiera_partener_awb), ''), o.curiera_awb_number), null::text, o.curiera_awb_at,
          case when nullif(btrim(o.curiera_partener_awb), '') is not null then nullif(btrim(o.curiera_partener), '') end),
        ('dhl', o.dhl_awb_number, o.dhl_tracking_url, o.dhl_awb_at, null::text),
        ('dpd', o.dpd_awb_number, null::text, o.dpd_awb_at, null::text),
        ('easysales', es.awb_viu, null::text, es.awb_la, es.awb_curier),
        ('ecolet', o.ecolet_awb_number, null::text, o.ecolet_awb_at, null::text),
        /* Numele curierului de dedesubt, din codul LOR. Un cod nou iese null (fara legatura). */
        ('epacket', o.epacket_awb_number, null::text, o.epacket_awb_at,
          case o.epacket_curier
            when 'DPD' then 'DPD' when 'SDY' then 'Sameday' when 'CGS' then 'Cargus'
            when 'FCR' then 'FAN Courier' when 'DSC' then 'Dragon Star' when 'TCE' then 'TCE'
          end),
        ('fancourier', o.fan_courier_awb_number, null::text, o.fan_courier_awb_at, null::text),
        ('fedex', o.fedex_awb_number, o.fedex_tracking_url, o.fedex_awb_at, null::text),
        ('gls', o.gls_awb_number, null::text, o.gls_awb_at, null::text),
        ('innoship', o.innoship_awb_number, o.innoship_track_url, o.innoship_awb_at, o.innoship_courier_name),
        ('packeta', o.packeta_packet_id, null::text, o.packeta_awb_at, null::text),
        ('pallex', o.pallex_awb_number, null::text, o.pallex_awb_at, null::text),
        ('posta', o.posta_awb_number, null::text, o.posta_awb_at, null::text),
        ('sameday', o.sameday_awb_number, null::text, o.sameday_awb_at, null::text),
        ('shipo', o.shipo_awb_number, o.shipo_tracking_url, o.shipo_awb_at, o.shipo_courier_slug),
        ('smartship', o.smartship_awb_number, o.smartship_tracking_url, o.smartship_awb_at, o.smartship_courier_name),
        ('ups', o.ups_awb_number, o.ups_tracking_url, o.ups_awb_at, null::text),
        ('woot', o.woot_awb_number, null::text, o.woot_awb_at, nullif(btrim(split_part(replace(coalesce(o.woot_service_name, ''), chr(8212), chr(183)), chr(183), 1)), ''))
      ) as v(curier, awb, url, emis_la, curier_real)
     where v.awb is not null
     limit 1
  ) awb on true
  where l.business_id = p_business and l.cont_id = p_cont and l.order_id = p_order;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_comenzile_mele(p_business uuid, p_cont uuid, p_limita integer DEFAULT 20, p_decalaj integer DEFAULT 0, p_cautare text DEFAULT NULL::text, p_stare text DEFAULT NULL::text, p_de_la timestamp with time zone DEFAULT NULL::timestamp with time zone, p_pana_la timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(order_id uuid, numar text, creata_la timestamp with time zone, stare text, incasata boolean, total numeric, bucati bigint, vedere text, total_randuri bigint, miniaturi jsonb, produse integer, are_factura boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cautarea as (
    /* Cuvintele omului, curatate o data: fara diacritice si majuscule, fara „#” in
       fata, cu `%`, `_` si `\` scapate, cel mult opt. Lista goala = fara filtru. */
    select coalesce(array_agg('%' || replace(replace(replace(x.w, '\', '\\'), '%', '\%'), '_', '\_') || '%' order by x.n), '{}') as tipare
      from (
        select ltrim(w.w, '#') as w, w.n
          from regexp_split_to_table(lower(public.fara_diacritice(btrim(coalesce(p_cautare, '')))), '\s+')
               with ordinality as w(w, n)
      ) x
     where x.w <> '' and x.n <= 8
  )
  select
    o.id,
    o.order_number,
    o.created_at,
    o.status,
    public.comanda_incasata(o.status, o.payment_status, o.payment_method),
    o.total,
    m.bucati,
    l.vedere,
    count(*) over (),
    m.miniaturi,
    m.produse,
    case when l.vedere = 'intreaga' then privat.cont_documentul_comenzii(o) is not null else false end
  from privat.cont_comanda l
  join public.orders o
    on o.id = l.order_id
   and o.business_id = l.business_id
  cross join cautarea c
  /* AWB-urile comenzii, citite o data pe comanda, numai cand se cauta ceva si numai la
     vederea intreaga (vezi poarta vederii, in capul fisierului). */
  cross join lateral (
    select case when c.tipare <> '{}' and l.vedere = 'intreaga' then privat.cont_awburile_comenzii(o.id) end as awburi
  ) a
  cross join lateral (
    select
      coalesce(sum(
        case when x.li->>'quantity' ~ '^[0-9]+(\.[0-9]+)?$' then (x.li->>'quantity')::numeric else 0 end
      ) filter (where not x.extra), 0)::bigint as bucati,
      (count(*) filter (where not x.extra))::integer as produse,
      coalesce((
        select jsonb_agg(jsonb_build_object('nume', y.li->>'name', 'imagine', y.imagine) order by y.ord)
          from (
            select z.li, z.ord,
                   (select case when jsonb_typeof(p.images->0) = 'string' then p.images->>0 end
                      from public.products p
                     where p.business_id = o.business_id
                       and p.id = case
                                    when coalesce(z.li->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                      then (z.li->>'product_id')::uuid
                                  end) as imagine
              from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as z(li, ord)
             where not (coalesce(z.li->>'product_id', '') like 'extra\_%')
             order by z.ord
             limit 4
          ) y
      ), '[]'::jsonb) as miniaturi
    from (
      select t.li, coalesce(t.li->>'product_id', '') like 'extra\_%' as extra
        from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as t(li)
    ) x
  ) m
  where l.business_id = p_business
    and l.cont_id = p_cont
    /* <filtrele> aceleasi, litera cu litera, in lista si in raport */
    and (p_stare is null or o.status = p_stare)
    and (p_de_la is null or o.created_at >= p_de_la)
    and (p_pana_la is null or o.created_at <= p_pana_la)
    /* Niciun cuvant care sa nu se gaseasca: fiecare, in numarul comenzii SAU in numele
       unei linii (si al unei extraoptiuni: „cadou” gaseste comanda cu ambalaj cadou,
       ceea ce omul chiar cauta). Fara cuvinte, `not exists` pe lista goala trece tot. */
    and not exists (
      select 1
        from unnest(c.tipare) as t(tipar)
       where not (
         lower(public.fara_diacritice(coalesce(o.order_number, ''))) like t.tipar
         or exists (
           select 1
             from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as s(li)
            where lower(public.fara_diacritice(coalesce(s.li->>'name', ''))) like t.tipar
         )
         or (l.vedere = 'intreaga' and privat.cont_potrivire_destinatar(t.tipar, o.customer_name, o.customer_phone, a.awburi))
       )
    )
    /* </filtrele> */
  /* ⚠ Departajator pe `id`: fara el, doua comenzi din aceeasi secunda pot aparea
     pe doua pagini deodata si alta poate lipsi. */
  order by o.created_at desc, o.id desc
  limit greatest(1, least(100, coalesce(p_limita, 20)))
  offset greatest(0, coalesce(p_decalaj, 0));
$function$
;

CREATE OR REPLACE FUNCTION public.cont_contactele_mele(p_business uuid, p_cont uuid)
 RETURNS TABLE(fel text, valoare_bruta text, valoare text, verificat boolean, creat_la timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.fel, x.valoare_bruta, x.valoare, x.verificat_la is not null, x.creat_la
    from privat.cont_contact x
   where x.business_id = p_business and x.cont_id = p_cont
   order by x.creat_la;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_curatenie()
 RETURNS TABLE(sesiuni integer, coduri integer, jurnal integer, blocate integer, instiintari integer, dispozitive integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a integer; b integer; c integer; d integer; e integer; f integer;
begin
  /* ⚠ Si cele EXPIRATE de care nu s-a mai atins nimeni: nu se inchid singure,
     deci pana acum isi pastrau IP-ul pe veci. */
  delete from privat.cont_sesiune
   where (incheiata_la is not null and incheiata_la < now() - interval '30 days')
      or expira_la < now() - interval '30 days';
  get diagnostics a = row_count;
  delete from privat.cont_cod where expira_la < now() - interval '1 day';
  get diagnostics b = row_count;
  delete from privat.cont_jurnal where creat_la < now() - interval '12 months';
  get diagnostics c = row_count;
  delete from privat.cont_contact_blocat where expira_la < now();
  get diagnostics d = row_count;
  /* Si cele netrimise de o luna: o instiintare care n-a plecat atunci nu mai are rost. */
  delete from privat.cont_instiintare
   where (trimisa_la is not null and trimisa_la < now() - interval '30 days')
      or (trimisa_la is null and creata_la < now() - interval '30 days');
  get diagnostics e = row_count;
  delete from privat.cont_dispozitiv where expira_la < now();
  get diagnostics f = row_count;
  return query select a, b, c, d, e, f;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_dispozitiv_adauga(p_business uuid, p_cont uuid, p_jeton_hash text, p_zile integer DEFAULT 60)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (
    select 1 from privat.cont_cumparator c
     where c.id = p_cont and c.business_id = p_business and c.sters_la is null
  ) then
    return false;
  end if;
  insert into privat.cont_dispozitiv (cont_id, business_id, jeton_hash, expira_la)
  values (p_cont, p_business, p_jeton_hash, now() + make_interval(days => greatest(1, least(90, p_zile))));
  /* Cel mult zece pe cont: cele mai vechi ies. */
  delete from privat.cont_dispozitiv d
   where d.cont_id = p_cont and d.business_id = p_business
     and d.id not in (
       select x.id from privat.cont_dispozitiv x
        where x.cont_id = p_cont and x.business_id = p_business
        order by x.folosit_la desc
        limit 10
     );
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_dispozitiv_cunoscut(p_business uuid, p_cont uuid, p_jeton_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_jeton_hash is null then
    return false;
  end if;
  update privat.cont_dispozitiv d
     set folosit_la = now()
   where d.business_id = p_business and d.cont_id = p_cont
     and d.jeton_hash = p_jeton_hash and d.expira_la > now();
  return found;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_dupa_email(p_email text)
 RETURNS TABLE(id uuid, rol text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
  select u.id, coalesce(p.role, 'user')
  from auth.users u
  left join public.users_profile p on p.id = u.id
  where lower(u.email) = lower(p_email)
  limit 1;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_export(p_business uuid, p_cont uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'cont', (select jsonb_build_object('nume', c.nume, 'creat_la', c.creat_la,
                                       'are_parola', c.parola_hash is not null,
                                       'parola_schimbata_la', c.parola_schimbata_la,
                                       'telefon', c.telefon, 'adresa_de_livrare', c.adresa,
                                       'are_poza', exists (select 1 from privat.cont_poza p
                                                           where p.cont_id = c.id and p.business_id = c.business_id))
               from privat.cont_cumparator c where c.id = p_cont and c.business_id = p_business),
    'contacte', (select coalesce(jsonb_agg(jsonb_build_object(
        'fel', x.fel, 'valoare', x.valoare_bruta, 'verificat_la', x.verificat_la, 'creat_la', x.creat_la)), '[]'::jsonb)
      from privat.cont_contact x where x.business_id = p_business and x.cont_id = p_cont),
    'comenzi', (select coalesce(jsonb_agg(to_jsonb(d) order by d.creata_la desc), '[]'::jsonb)
      from privat.cont_comanda l
      cross join lateral public.cont_comanda_mea(p_business, p_cont, l.order_id) d
     where l.business_id = p_business and l.cont_id = p_cont),
    'retururi', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
      from public.cont_retururile_mele(p_business, p_cont) r),
    'preferinte', (select to_jsonb(p) from public.cont_preferinte(p_business, p_cont) p),
    'dispozitive_tinute_minte', (select coalesce(jsonb_agg(jsonb_build_object(
        'creat_la', d.creat_la, 'folosit_la', d.folosit_la, 'expira_la', d.expira_la) order by d.creat_la), '[]'::jsonb)
      from privat.cont_dispozitiv d where d.business_id = p_business and d.cont_id = p_cont),
    'jurnal', (select coalesce(jsonb_agg(jsonb_build_object(
        'fapta', j.fapta, 'detalii', j.detalii,
        'ip', case when j.fapta in ('parola-gresita', 'intrare-refuzata') then privat.cont_ip_ascuns(j.ip) else host(j.ip) end,
        'creat_la', j.creat_la) order by j.creat_la), '[]'::jsonb)
      from privat.cont_jurnal j where j.business_id = p_business and j.cont_id = p_cont)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.cont_facturile_mele(p_business uuid, p_cont uuid, p_limita integer DEFAULT 20, p_decalaj integer DEFAULT 0)
 RETURNS TABLE(order_id uuid, numar_comanda text, comanda_la timestamp with time zone, total_comanda numeric, stare_comanda text, document jsonb, firma_denumire text, firma_cui text, total_randuri bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    o.id,
    o.order_number,
    o.created_at,
    o.total,
    o.status,
    d.doc,
    nullif(btrim(coalesce(o.billing_company->>'company_name', '')), ''),
    nullif(btrim(coalesce(o.billing_company->>'cui', '')), ''),
    count(*) over ()
  from privat.cont_comanda l
  join public.orders o on o.id = l.order_id and o.business_id = l.business_id
  cross join lateral (select privat.cont_documentul_comenzii(o) as doc) d
  where l.business_id = p_business
    and l.cont_id = p_cont
    and l.vedere = 'intreaga'
    and not coalesce(o.order_source ? 'marketplace', false)
    and d.doc is not null
  order by o.created_at desc, o.id desc
  limit greatest(1, least(100, coalesce(p_limita, 20)))
  offset greatest(0, coalesce(p_decalaj, 0));
$function$
;

CREATE OR REPLACE FUNCTION public.cont_iesi_de_peste_tot(p_business uuid, p_cont uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update privat.cont_cumparator set epoca_sesiunii = epoca_sesiunii + 1
   where id = p_cont and business_id = p_business;
  /* ⚠ Si dispozitivele tinute minte: altfel pe ele se intra mai departe numai cu parola. */
  delete from privat.cont_dispozitiv d where d.cont_id = p_cont and d.business_id = p_business;
  insert into privat.cont_jurnal (business_id, cont_id, fapta)
  values (p_business, p_cont, 'iesire-de-peste-tot');
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_incercare_parola(p_business uuid, p_cont uuid, p_ip text DEFAULT NULL::text)
 RETURNS TABLE(id bigint, blocat boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_schimbata timestamptz; v_de_la timestamptz; v_cate integer; v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('parola:' || p_business::text || ':' || p_cont::text, 0));
  select c.parola_schimbata_la into v_schimbata
    from privat.cont_cumparator c
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null;
  select greatest(
           now() - interval '15 minutes',
           coalesce(v_schimbata, '-infinity'::timestamptz),
           coalesce((select max(j.creat_la) from privat.cont_jurnal j
                      where j.business_id = p_business and j.cont_id = p_cont and j.fapta = 'intrare'),
                    '-infinity'::timestamptz))
    into v_de_la;
  select count(*) into v_cate
    from privat.cont_jurnal j
   where j.business_id = p_business and j.cont_id = p_cont and j.fapta = 'parola-gresita'
     and j.creat_la > v_de_la;
  if v_cate >= 5 then
    return query select null::bigint, true;
    return;
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, ip)
  values (p_business, p_cont, 'parola-gresita', privat.cont_ip_sigur(p_ip))
  returning privat.cont_jurnal.id into v_id;
  return query select v_id, false;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_incercare_reusita(p_business uuid, p_id bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from privat.cont_jurnal j
   where j.id = p_id and j.business_id = p_business and j.fapta = 'parola-gresita';
$function$
;

CREATE OR REPLACE FUNCTION public.cont_intrare_cu_parola(p_business uuid, p_cont uuid, p_ip text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (
    select 1 from privat.cont_cumparator c
     where c.id = p_cont and c.business_id = p_business and c.sters_la is null
       and c.parola_hash is not null
  ) then
    return false;
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
  values (p_business, p_cont, 'intrare', jsonb_build_object('fel', 'email', 'prin', 'parola'), privat.cont_ip_sigur(p_ip));
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_intrare_esuata(p_business uuid, p_cont uuid DEFAULT NULL::uuid, p_ip text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  /* ⚠ Nu se scrie adresa incercata: poate fi a altcuiva. Numai contul (cand
     exista) si IP-ul, pentru plafoane. */
  insert into privat.cont_jurnal (business_id, cont_id, fapta, ip)
  values (p_business, p_cont, 'parola-gresita', privat.cont_ip_sigur(p_ip));
$function$
;

CREATE OR REPLACE FUNCTION public.cont_intrari_recente(p_business uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer
    from privat.cont_jurnal j
   where j.business_id = p_business
     and j.fapta = 'intrare'
     and j.creat_la > now() - interval '30 days';
$function$
;

CREATE OR REPLACE FUNCTION public.cont_leaga_comanda_plasata(p_business uuid, p_cont uuid, p_order uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_scrise integer;
begin
  if not exists (
    select 1 from public.orders o
     where o.id = p_order and o.business_id = p_business
       and not coalesce(o.order_source ? 'marketplace', false)
       and o.created_at > now() - interval '10 minutes'
  ) then
    return false;
  end if;

  if not exists (
    select 1 from privat.cont_cumparator c
     where c.id = p_cont and c.business_id = p_business and c.sters_la is null
  ) then
    return false;
  end if;

  insert into privat.cont_comanda (order_id, business_id, cont_id, temei, vedere)
  values (p_order, p_business, p_cont, 'plasata-in-cont', 'intreaga')
  on conflict (order_id) do nothing;
  get diagnostics v_scrise = row_count;

  if v_scrise > 0 then
    /* Numele contului, din comanda, numai daca e inca gol (ca la maturare). */
    update privat.cont_cumparator c
       set nume = coalesce((select btrim(o.customer_name) from public.orders o where o.id = p_order), '')
     where c.id = p_cont and c.business_id = p_business and btrim(c.nume) = '';

    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
    values (p_business, p_cont, 'comanda-plasata', jsonb_build_object('comanda', p_order));
  end if;

  return v_scrise > 0;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_maturare(p_business uuid, p_cont uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cate integer;
begin
  /* ⚠ Doua brate, fiecare pe indexul lui (`idx_orders_business_normphone`,
     `idx_orders_business_email`). Cu SAU intr-un singur brat, planificatorul
     parcurgea toate comenzile magazinului, la fiecare intrare. */
  with potrivite as (
    select o.id
      from privat.cont_contact c
      join public.orders o
        on o.business_id = p_business
       and public.normalize_phone(o.customer_phone) = c.valoare
     where c.business_id = p_business and c.cont_id = p_cont
       and c.verificat_la is not null and c.fel = 'telefon'
       and not coalesce(o.order_source ? 'marketplace', false)
    union
    select o.id
      from privat.cont_contact c
      join public.orders o
        on o.business_id = p_business
       and lower(btrim(o.customer_email)) = c.valoare
     where c.business_id = p_business and c.cont_id = p_cont
       and c.verificat_la is not null and c.fel = 'email'
       and not coalesce(o.order_source ? 'marketplace', false)
  ), scrise as (
    insert into privat.cont_comanda (order_id, business_id, cont_id, temei, vedere)
    select p.id, p_business, p_cont, 'contact-verificat', 'intreaga'
      from potrivite p
    on conflict (order_id) do nothing
    returning 1
  )
  select count(*) into v_cate from scrise;

  /* Numele, din comenzile OMULUI: una legata de mana poate fi a altcuiva. */
  update privat.cont_cumparator c
     set nume = coalesce((
           select btrim(o.customer_name)
             from privat.cont_comanda l
             join public.orders o on o.id = l.order_id
            where l.cont_id = p_cont and l.business_id = p_business
              and l.temei <> 'legat-de-comerciant'
            order by o.created_at desc
            limit 1
         ), '')
   where c.id = p_cont and c.business_id = p_business and btrim(c.nume) = '';

  return coalesce(v_cate, 0);
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_chei(p_business uuid, p_chei text[] DEFAULT NULL::text[])
 RETURNS TABLE(cheie text, cont_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_chei is not null then
    return query
    select distinct on (u.cheie) u.cheie, u.cont_id
      from (
        select public.order_customer_key(o.customer_phone, o.customer_email, o.id) as cheie,
               l.cont_id, 1 as rang, l.revendicat_la as cand
          from public.orders o
          join privat.cont_comanda l on l.order_id = o.id and l.business_id = o.business_id
          join privat.cont_cumparator c on c.id = l.cont_id and c.business_id = l.business_id and c.sters_la is null
         where o.business_id = p_business
           and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = any(p_chei)
           and l.temei <> 'legat-de-comerciant'
           and exists (select 1 from privat.cont_contact k
                        where k.business_id = l.business_id and k.cont_id = l.cont_id and k.verificat_la is not null
                          and ((k.fel = 'email' and k.valoare = lower(btrim(coalesce(o.customer_email, ''))))
                            or (k.fel = 'telefon' and k.valoare = public.normalize_phone(o.customer_phone))))
        union all
        select public.discount_customer_key(case when k.fel = 'telefon' then k.valoare end,
                                            case when k.fel = 'email' then k.valoare end),
               k.cont_id, 2, k.verificat_la
          from privat.cont_contact k
          join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id and c.sters_la is null
         where k.business_id = p_business and k.verificat_la is not null
           and public.discount_customer_key(case when k.fel = 'telefon' then k.valoare end,
                                            case when k.fel = 'email' then k.valoare end) = any(p_chei)
      ) u
     where u.cheie is not null
     order by u.cheie, u.rang, u.cand desc nulls last;
    return;
  end if;

  return query
  select distinct on (u.cheie) u.cheie, u.cont_id
    from (
      select public.order_customer_key(o.customer_phone, o.customer_email, o.id) as cheie,
             l.cont_id, 1 as rang, l.revendicat_la as cand
        from privat.cont_comanda l
        join public.orders o on o.id = l.order_id
        join privat.cont_cumparator c on c.id = l.cont_id and c.business_id = l.business_id and c.sters_la is null
       where l.business_id = p_business and l.temei <> 'legat-de-comerciant'
         and exists (select 1 from privat.cont_contact k
                      where k.business_id = l.business_id and k.cont_id = l.cont_id and k.verificat_la is not null
                        and ((k.fel = 'email' and k.valoare = lower(btrim(coalesce(o.customer_email, ''))))
                          or (k.fel = 'telefon' and k.valoare = public.normalize_phone(o.customer_phone))))
      union all
      select public.discount_customer_key(case when k.fel = 'telefon' then k.valoare end,
                                          case when k.fel = 'email' then k.valoare end),
             k.cont_id, 2, k.verificat_la
        from privat.cont_contact k
        join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id and c.sters_la is null
       where k.business_id = p_business and k.verificat_la is not null
    ) u
   where u.cheie is not null
   order by u.cheie, u.rang, u.cand desc nulls last;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_comanda_de_legat(p_business uuid, p_cont uuid, p_numar text)
 RETURNS TABLE(order_id uuid, numar text, creata_la timestamp with time zone, total numeric, stare text, nume_client text, email_client text, telefon_client text, marketplace boolean, legata_de uuid, se_potriveste boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with n as (select nullif(lower(ltrim(btrim(coalesce(p_numar, '')), '#')), '') as v)
  select o.id, o.order_number, o.created_at, o.total, o.status,
         o.customer_name, o.customer_email, o.customer_phone,
         coalesce(o.order_source ? 'marketplace', false),
         (select l.cont_id from privat.cont_comanda l where l.order_id = o.id),
         /* Numai contactele CONFIRMATE ale contului spun „e al lui". */
         exists (select 1 from privat.cont_contact k
                  where k.business_id = p_business and k.cont_id = p_cont and k.verificat_la is not null
                    and ((k.fel = 'email' and k.valoare = lower(btrim(coalesce(o.customer_email, ''))))
                      or (k.fel = 'telefon' and k.valoare = public.normalize_phone(o.customer_phone))))
    from public.orders o, n
   where n.v is not null and o.business_id = p_business
     and lower(o.order_number) in (n.v, '#' || n.v)
   order by o.created_at desc
   limit 1;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_conturile_comenzilor(p_business uuid, p_orders uuid[])
 RETURNS TABLE(order_id uuid, cont_id uuid, nume text, email text, temei text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select l.order_id, l.cont_id,
         nullif(btrim(c.nume), ''),
         (select k.valoare_bruta from privat.cont_contact k
           where k.business_id = l.business_id and k.cont_id = l.cont_id and k.fel = 'email'
           order by k.verificat_la nulls last, k.creat_la limit 1),
         l.temei
    from privat.cont_comanda l
    join privat.cont_cumparator c on c.id = l.cont_id and c.business_id = l.business_id and c.sters_la is null
   where l.business_id = p_business
     and l.order_id = any(coalesce(p_orders, '{}'::uuid[]));
$function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_dezleaga_comanda(p_business uuid, p_cont uuid, p_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_numar text;
begin
  delete from privat.cont_comanda l
   where l.order_id = p_order and l.business_id = p_business and l.cont_id = p_cont
     and l.temei = 'legat-de-comerciant';
  if not found then
    if exists (select 1 from privat.cont_comanda l
                where l.order_id = p_order and l.business_id = p_business and l.cont_id = p_cont) then
      return 'nu-e-legata-de-magazin';
    end if;
    return 'negasita';
  end if;
  select o.order_number into v_numar from public.orders o where o.id = p_order;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'comanda-dezlegata-de-magazin', jsonb_build_object('de', 'magazin', 'numar', v_numar));
  return 'dezlegata';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_fisa(p_business uuid, p_cont uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when c.id is null then null else jsonb_build_object(
    'cont', jsonb_build_object(
      'id', c.id,
      'nume', coalesce(
        nullif(btrim(c.nume), ''),
        (select nullif(btrim(o.customer_name), '')
           from privat.cont_comanda l join public.orders o on o.id = l.order_id
          where l.business_id = p_business and l.cont_id = c.id and l.temei <> 'legat-de-comerciant'
          order by o.created_at desc limit 1)),
      'creat_la', c.creat_la,
      'are_parola', c.parola_hash is not null,
      'parola_schimbata_la', c.parola_schimbata_la,
      'suspendat_la', c.suspendat_la,
      'motiv_suspendare', case when c.suspendat_la is null then null else (
        select j.detalii->>'motiv' from privat.cont_jurnal j
         where j.business_id = p_business and j.cont_id = c.id and j.fapta = 'suspendat-de-magazin'
         order by j.creat_la desc limit 1) end,
      'ultima_intrare', (select max(j.creat_la) from privat.cont_jurnal j
                          where j.business_id = p_business and j.cont_id = c.id and j.fapta = 'intrare')
    ),
    'contacte', (select coalesce(jsonb_agg(jsonb_build_object(
        'fel', k.fel, 'valoare', k.valoare_bruta, 'verificat_la', k.verificat_la, 'creat_la', k.creat_la)
        order by k.fel, k.verificat_la nulls last, k.creat_la), '[]'::jsonb)
      from privat.cont_contact k where k.business_id = p_business and k.cont_id = c.id),
    'comenzi', (select coalesce(jsonb_agg(x.rand order by x.cand desc), '[]'::jsonb) from (
        select o.created_at as cand, jsonb_build_object(
          'order_id', o.id, 'numar', o.order_number, 'creata_la', o.created_at, 'total', o.total,
          'stare', o.status, 'stare_plata', o.payment_status, 'nume_client', o.customer_name,
          'temei', l.temei, 'vedere', l.vedere, 'legata_la', l.revendicat_la) as rand
          from privat.cont_comanda l join public.orders o on o.id = l.order_id
         where l.business_id = p_business and l.cont_id = c.id
         order by o.created_at desc
         limit 200) x),
    'comenzi_total', (select count(*) from privat.cont_comanda l
                       where l.business_id = p_business and l.cont_id = c.id),
    'jurnal', (select coalesce(jsonb_agg(x.rand order by x.cand desc, x.id desc), '[]'::jsonb) from (
        select j.creat_la as cand, j.id, jsonb_build_object(
          'fapta', j.fapta, 'detalii', coalesce(j.detalii, '{}'::jsonb),
          'ip', privat.cont_ip_ascuns(j.ip), 'creat_la', j.creat_la) as rand
          from privat.cont_jurnal j
         where j.business_id = p_business and j.cont_id = c.id
         order by j.creat_la desc, j.id desc
         limit 100) x),
    'sesiuni_deschise', (select count(*) from privat.cont_sesiune s
       where s.business_id = p_business and s.cont_id = c.id and s.incheiata_la is null
         and s.epoca = c.epoca_sesiunii and s.expira_la > now() and s.inactiva_dupa > now()),
    'dispozitive', (select count(*) from privat.cont_dispozitiv d
       where d.business_id = p_business and d.cont_id = c.id and d.expira_la > now()),
    'parole_gresite_24h', (select count(*) from privat.cont_jurnal j
       where j.business_id = p_business and j.cont_id = c.id and j.fapta = 'parola-gresita'
         and j.creat_la > now() - interval '24 hours'),
    'preferinte', (select to_jsonb(p) from public.cont_preferinte(p_business, c.id) p)
  ) end
  from (select 1) unu
  left join privat.cont_cumparator c
    on c.id = p_cont and c.business_id = p_business and c.sters_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_iesire(p_business uuid, p_cont uuid)
 RETURNS TABLE(ok boolean, sesiuni bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_epoca integer; v_cate bigint;
begin
  select c.epoca_sesiunii into v_epoca
    from privat.cont_cumparator c
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null
   for update;
  if v_epoca is null then
    return query select false, 0::bigint;
    return;
  end if;
  select count(*) into v_cate
    from privat.cont_sesiune s
   where s.business_id = p_business and s.cont_id = p_cont and s.incheiata_la is null
     and s.epoca = v_epoca and s.expira_la > now() and s.inactiva_dupa > now();
  update privat.cont_cumparator c set epoca_sesiunii = c.epoca_sesiunii + 1
   where c.id = p_cont and c.business_id = p_business;
  delete from privat.cont_dispozitiv d where d.cont_id = p_cont and d.business_id = p_business;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'iesire-de-peste-tot', jsonb_build_object('de', 'magazin'));
  return query select true, v_cate;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_leaga_comanda(p_business uuid, p_cont uuid, p_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_o record; v_are uuid;
begin
  if not exists (select 1 from privat.cont_cumparator c
                  where c.id = p_cont and c.business_id = p_business and c.sters_la is null) then
    return 'cont-negasit';
  end if;
  select o.id, o.order_number, coalesce(o.order_source ? 'marketplace', false) as mk into v_o
    from public.orders o where o.id = p_order and o.business_id = p_business;
  if v_o.id is null then
    return 'negasita';
  end if;
  if v_o.mk then
    return 'marketplace';
  end if;
  select l.cont_id into v_are from privat.cont_comanda l where l.order_id = p_order;
  if v_are = p_cont then
    return 'deja-legata';
  end if;
  if v_are is not null then
    return 'legata-de-alt-cont';
  end if;
  insert into privat.cont_comanda (order_id, business_id, cont_id, temei, vedere)
  values (p_order, p_business, p_cont, 'legat-de-comerciant', 'intreaga')
  on conflict (order_id) do nothing;
  if not found then
    return 'legata-de-alt-cont';
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'comanda-legata-de-magazin', jsonb_build_object('de', 'magazin', 'numar', v_o.order_number));
  return 'legata';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_lista(p_business uuid, p_cautare text DEFAULT NULL::text, p_stare text DEFAULT 'toate'::text, p_ordine text DEFAULT 'noi'::text, p_limita integer DEFAULT 50, p_decalaj integer DEFAULT 0)
 RETURNS TABLE(cont_id uuid, nume text, email text, email_confirmat boolean, telefon text, creat_la timestamp with time zone, ultima_intrare timestamp with time zone, comenzi bigint, are_parola boolean, suspendat_la timestamp with time zone, primeste_email boolean, total_randuri bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cautare as (
    select
      case when nullif(btrim(coalesce(p_cautare, '')), '') is null then null
           else '%' || replace(replace(replace(lower(btrim(p_cautare)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      end as tipar,
      case when length(public.normalize_phone(coalesce(p_cautare, ''))) >= 3
           then '%' || public.normalize_phone(p_cautare) || '%'
      end as tipar_tel
  ),
  baza as (
    select
      c.id, c.nume as nume_cont, c.creat_la, c.parola_hash is not null as are_parola, c.suspendat_la,
      (select max(j.creat_la) from privat.cont_jurnal j
        where j.business_id = p_business and j.cont_id = c.id and j.fapta = 'intrare') as ultima_intrare,
      (select count(*) from privat.cont_comanda l
        where l.business_id = p_business and l.cont_id = c.id) as comenzi
    from privat.cont_cumparator c
   where c.business_id = p_business and c.sters_la is null
  ),
  filtrate as (
    select b.*
      from baza b, cautare q
     where (q.tipar is null
            or lower(coalesce(b.nume_cont, '')) like q.tipar escape '\'
            or exists (select 1 from privat.cont_contact k
                        where k.business_id = p_business and k.cont_id = b.id
                          and (k.valoare like q.tipar escape '\'
                               or (q.tipar_tel is not null and k.fel = 'telefon' and k.valoare like q.tipar_tel)))
            or exists (select 1 from privat.cont_comanda l join public.orders o on o.id = l.order_id
                        where l.business_id = p_business and l.cont_id = b.id
                          and (lower(o.order_number) like q.tipar escape '\'
                               or (l.temei <> 'legat-de-comerciant' and lower(coalesce(o.customer_name, '')) like q.tipar escape '\')
                               or (q.tipar_tel is not null
                                   and public.normalize_phone(o.customer_phone) like q.tipar_tel))))
       and case coalesce(p_stare, 'toate')
             when 'active' then b.suspendat_la is null
             when 'suspendate' then b.suspendat_la is not null
             when 'fara-comenzi' then b.comenzi = 0
             else true
           end
  ),
  pagina as (
    select f.*, count(*) over () as total_randuri
      from filtrate f
     order by
       case when p_ordine = 'activi' then f.ultima_intrare end desc nulls last,
       case when p_ordine = 'comenzi' then f.comenzi end desc nulls last,
       f.creat_la desc,
       f.id
     limit greatest(1, least(100, coalesce(p_limita, 50)))
    offset greatest(0, least(2000000, coalesce(p_decalaj, 0)))
  )
  select p.id,
         coalesce(
           nullif(btrim(p.nume_cont), ''),
           (select nullif(btrim(o.customer_name), '')
              from privat.cont_comanda l join public.orders o on o.id = l.order_id
             where l.business_id = p_business and l.cont_id = p.id and l.temei <> 'legat-de-comerciant'
             order by o.created_at desc limit 1)),
         (select k.valoare_bruta from privat.cont_contact k
           where k.business_id = p_business and k.cont_id = p.id and k.fel = 'email'
           order by k.verificat_la nulls last, k.creat_la limit 1),
         exists (select 1 from privat.cont_contact k
                  where k.business_id = p_business and k.cont_id = p.id and k.fel = 'email'
                    and k.verificat_la is not null),
         coalesce(
           (select k.valoare_bruta from privat.cont_contact k
             where k.business_id = p_business and k.cont_id = p.id and k.fel = 'telefon'
             order by k.verificat_la nulls last, k.creat_la limit 1),
           (select nullif(btrim(o.customer_phone), '')
              from privat.cont_comanda l join public.orders o on o.id = l.order_id
             where l.business_id = p_business and l.cont_id = p.id and l.temei <> 'legat-de-comerciant'
             order by o.created_at desc limit 1)),
         p.creat_la, p.ultima_intrare, p.comenzi, p.are_parola, p.suspendat_la,
         coalesce((select pr.primeste_email from public.cont_preferinte(p_business, p.id) pr), true),
         p.total_randuri
    from pagina p
   order by
     case when p_ordine = 'activi' then p.ultima_intrare end desc nulls last,
     case when p_ordine = 'comenzi' then p.comenzi end desc nulls last,
     p.creat_la desc,
     p.id;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_reactiveaza(p_business uuid, p_cont uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from privat.cont_cumparator c
                  where c.id = p_cont and c.business_id = p_business and c.sters_la is null) then
    return 'negasit';
  end if;
  /* ⚠ Epoca NU coboara: sesiunile de dinainte raman moarte, omul intra din nou. */
  update privat.cont_cumparator c
     set suspendat_la = null
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null and c.suspendat_la is not null;
  if not found then
    return 'nu-era-suspendat';
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'reactivat-de-magazin', jsonb_build_object('de', 'magazin'));
  return 'reactivat';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_sterge(p_business uuid, p_cont uuid)
 RETURNS TABLE(ok boolean, comenzi_ramase bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
  if not exists (select 1 from privat.cont_cumparator c
                  where c.id = p_cont and c.business_id = p_business and c.sters_la is null) then
    return query select false, 0::bigint;
    return;
  end if;
  /* ⚠ Aceeasi stergere ca atunci cand o cere omul din contul lui: un singur drum. */
  select * into r from public.cont_sterge(p_business, p_cont);
  update privat.cont_jurnal j
     set detalii = jsonb_build_object('de', 'magazin')
   where j.business_id = p_business and j.cont_id = p_cont and j.fapta = 'cont-sters';
  return query select r.ok, r.comenzi_ramase;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_sumar(p_business uuid)
 RETURNS TABLE(conturi bigint, activi_30_zile bigint, cu_comenzi bigint, suspendate bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    count(*),
    count(*) filter (where exists (
      select 1 from privat.cont_jurnal j
       where j.business_id = p_business and j.cont_id = c.id and j.fapta = 'intrare'
         and j.creat_la > now() - interval '30 days')),
    count(*) filter (where exists (
      select 1 from privat.cont_comanda l where l.business_id = p_business and l.cont_id = c.id)),
    count(*) filter (where c.suspendat_la is not null)
  from privat.cont_cumparator c
  where c.business_id = p_business and c.sters_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_panou_suspenda(p_business uuid, p_cont uuid, p_motiv text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from privat.cont_cumparator c
                  where c.id = p_cont and c.business_id = p_business and c.sters_la is null) then
    return 'negasit';
  end if;
  /* ⚠⚠ Epoca urca: toate sesiunile deschise cad la urmatoarea verificare. */
  update privat.cont_cumparator c
     set suspendat_la = now(), epoca_sesiunii = c.epoca_sesiunii + 1
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null and c.suspendat_la is null;
  if not found then
    return 'deja-suspendat';
  end if;
  delete from privat.cont_dispozitiv d where d.cont_id = p_cont and d.business_id = p_business;
  /* Si codurile inca vii: un pas doi inceput inainte nu mai are voie sa se incheie. */
  update privat.cont_cod x
     set folosit_la = now()
   where x.business_id = p_business and x.folosit_la is null
     and (x.cont_id = p_cont or exists (
           select 1 from privat.cont_contact k
            where k.business_id = p_business and k.cont_id = p_cont
              and k.fel = x.fel and k.valoare = x.destinatie));
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'suspendat-de-magazin',
          jsonb_strip_nulls(jsonb_build_object('de', 'magazin',
            'motiv', nullif(left(btrim(coalesce(p_motiv, '')), 200), ''))));
  return 'suspendat';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_parola_contului(p_business uuid, p_cont uuid)
 RETURNS TABLE(are_parola boolean, parola_hash text, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.parola_hash is not null,
         c.parola_hash,
         (select k.valoare_bruta from privat.cont_contact k
           where k.cont_id = c.id and k.business_id = c.business_id and k.fel = 'email'
           order by k.verificat_la nulls last, k.creat_la
           limit 1)
    from privat.cont_cumparator c
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_parola_pentru_intrare(p_business uuid, p_email text, p_ip text DEFAULT NULL::text)
 RETURNS TABLE(cont_id uuid, parola_hash text, blocat_ip boolean, blocat_cont boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dest text := privat.cont_normalizeaza('email', p_email);
  v_ip inet := privat.cont_ip_sigur(p_ip);
  v_cont uuid;
  v_hash text;
  v_schimbata timestamptz;
  v_de_la timestamptz;
  v_blocat_ip boolean := false;
  v_blocat_cont boolean := false;
  v_cate integer;
begin
  if v_ip is not null then
    select count(*) into v_cate
      from privat.cont_jurnal j
     where j.business_id = p_business and j.fapta = 'parola-gresita' and j.ip = v_ip
       and j.creat_la > now() - interval '15 minutes';
    if v_cate >= 20 then
      v_blocat_ip := true;
    end if;
  end if;

  if v_dest is not null then
    select c.id, c.parola_hash, c.parola_schimbata_la into v_cont, v_hash, v_schimbata
      from privat.cont_contact k
      join privat.cont_cumparator c on c.id = k.cont_id and c.business_id = k.business_id
     where k.business_id = p_business and k.fel = 'email' and k.valoare = v_dest
       and c.sters_la is null;
  end if;

  if v_cont is not null then
    /* Contorul porneste de la ultima intrare reusita sau schimbare a parolei. */
    select greatest(
             now() - interval '15 minutes',
             coalesce(v_schimbata, '-infinity'::timestamptz),
             coalesce((select max(j.creat_la) from privat.cont_jurnal j
                        where j.business_id = p_business and j.cont_id = v_cont and j.fapta = 'intrare'),
                      '-infinity'::timestamptz))
      into v_de_la;
    select count(*) into v_cate
      from privat.cont_jurnal j
     where j.business_id = p_business and j.cont_id = v_cont and j.fapta = 'parola-gresita'
       and j.creat_la > v_de_la;
    if v_cate >= 5 then
      v_blocat_cont := true;
    end if;
  end if;

  return query select v_cont, v_hash, v_blocat_ip, v_blocat_cont;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_poza(p_business uuid, p_cont uuid)
 RETURNS TABLE(imagine_b64 text, schimbata_la timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select encode(p.imagine, 'base64'), p.schimbata_la
    from privat.cont_poza p
    join privat.cont_cumparator c on c.id = p.cont_id and c.business_id = p.business_id and c.sters_la is null
   where p.cont_id = p_cont and p.business_id = p_business;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_poza_salveaza(p_business uuid, p_cont uuid, p_imagine_b64 text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_img bytea;
begin
  if not exists (select 1 from privat.cont_cumparator c
                  where c.id = p_cont and c.business_id = p_business and c.sters_la is null) then
    return 'negasit';
  end if;
  begin
    v_img := decode(coalesce(p_imagine_b64, ''), 'base64');
  exception when others then
    return 'nevalida';
  end;
  if octet_length(v_img) = 0 or octet_length(v_img) > 200000 then
    return 'nevalida';
  end if;
  insert into privat.cont_poza (cont_id, business_id, imagine, schimbata_la)
  values (p_cont, p_business, v_img, now())
  on conflict (cont_id) do update set imagine = excluded.imagine, schimbata_la = excluded.schimbata_la;
  insert into privat.cont_jurnal (business_id, cont_id, fapta)
  values (p_business, p_cont, 'poza-schimbata');
  return 'salvata';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_poza_sterge(p_business uuid, p_cont uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from privat.cont_poza p where p.cont_id = p_cont and p.business_id = p_business;
  if not found then
    return false;
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta)
  values (p_business, p_cont, 'poza-stearsa');
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_preferinte(p_business uuid, p_cont uuid)
 RETURNS TABLE(primeste_email boolean, primeste_sms boolean, are_email boolean, are_telefon boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with c as (
    select x.fel, x.valoare
      from privat.cont_contact x
     where x.business_id = p_business and x.cont_id = p_cont and x.verificat_la is not null
  )
  select
    not exists (
      select 1 from public.recovery_optout o
       where o.business_id = p_business
         and o.email is not null
         and lower(btrim(o.email)) in (select valoare from c where fel = 'email')
    ),
    /* ⚠ Comparatia trece prin `normalize_phone` pe AMANDOUA partile: randurile
       vechi din `sms_optout` pot fi scrise in alta forma decat cea normalizata,
       iar o potrivire pe sirul brut ar fi spus „primesti SMS-uri" unui om care
       raspunsese STOP. */
    not exists (
      select 1 from public.sms_optout o
       where o.business_id = p_business
         and public.normalize_phone(o.phone) in (select valoare from c where fel = 'telefon')
    ),
    exists (select 1 from c where fel = 'email'),
    exists (select 1 from c where fel = 'telefon');
$function$
;

CREATE OR REPLACE FUNCTION public.cont_preferinte_schimba(p_business uuid, p_cont uuid, p_canal text, p_vrea boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_canal = 'email' then
    if p_vrea then
      delete from public.recovery_optout o
       where o.business_id = p_business
         and o.email is not null
         and lower(btrim(o.email)) in (
           select x.valoare from privat.cont_contact x
            where x.business_id = p_business and x.cont_id = p_cont
              and x.fel = 'email' and x.verificat_la is not null
         );
    else
      insert into public.recovery_optout (business_id, email, motiv)
      select p_business, x.valoare, 'dezabonare'
        from privat.cont_contact x
       where x.business_id = p_business and x.cont_id = p_cont
         and x.fel = 'email' and x.verificat_la is not null
         and not exists (
           select 1 from public.recovery_optout o
            where o.business_id = p_business and lower(btrim(coalesce(o.email,''))) = x.valoare
         );
    end if;
  elsif p_canal = 'sms' then
    if p_vrea then
      delete from public.sms_optout o
       where o.business_id = p_business
         and public.normalize_phone(o.phone) in (
           select x.valoare from privat.cont_contact x
            where x.business_id = p_business and x.cont_id = p_cont
              and x.fel = 'telefon' and x.verificat_la is not null
         );
    else
      insert into public.sms_optout (business_id, phone, sursa)
      select p_business, x.valoare, 'cerere din cont'
        from privat.cont_contact x
       where x.business_id = p_business and x.cont_id = p_cont
         and x.fel = 'telefon' and x.verificat_la is not null
         and not exists (
           select 1 from public.sms_optout o
            where o.business_id = p_business and public.normalize_phone(o.phone) = x.valoare
         );
    end if;
  else
    raise exception 'canal necunoscut: %', p_canal;
  end if;

  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'preferinte', jsonb_build_object('canal', p_canal, 'vrea', p_vrea));
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_profil(p_business uuid, p_cont uuid)
 RETURNS TABLE(nume text, telefon text, adresa jsonb, poza_la timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.nume, c.telefon, c.adresa,
         (select p.schimbata_la from privat.cont_poza p where p.cont_id = c.id and p.business_id = c.business_id)
    from privat.cont_cumparator c
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_profil_salveaza(p_business uuid, p_cont uuid, p_nume text, p_telefon text, p_judet text, p_localitate text, p_adresa text, p_cod_postal text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_nume text := left(btrim(coalesce(p_nume, '')), 120);
  v_tel text := nullif(btrim(coalesce(p_telefon, '')), '');
  v_adresa jsonb;
begin
  if v_nume = '' then
    return 'nume-lipsa';
  end if;
  if v_tel is not null and (length(v_tel) > 20 or length(regexp_replace(v_tel, '[^0-9]', '', 'g')) not between 9 and 15) then
    return 'telefon-nevalid';
  end if;

  v_adresa := jsonb_strip_nulls(jsonb_build_object(
    'judet', nullif(left(btrim(coalesce(p_judet, '')), 60), ''),
    'localitate', nullif(left(btrim(coalesce(p_localitate, '')), 80), ''),
    'adresa', nullif(left(btrim(coalesce(p_adresa, '')), 200), ''),
    'cod_postal', nullif(left(btrim(coalesce(p_cod_postal, '')), 10), '')));
  if v_adresa = '{}'::jsonb then
    v_adresa := null;
  end if;

  update privat.cont_cumparator c
     set nume = v_nume, telefon = v_tel, adresa = v_adresa
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null;
  if not found then
    return 'negasit';
  end if;

  insert into privat.cont_jurnal (business_id, cont_id, fapta)
  values (p_business, p_cont, 'profil-schimbat');
  return 'salvat';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_raportul_comenzilor(p_business uuid, p_cont uuid, p_cautare text DEFAULT NULL::text, p_stare text DEFAULT NULL::text, p_de_la timestamp with time zone DEFAULT NULL::timestamp with time zone, p_pana_la timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limita integer DEFAULT 2000)
 RETURNS TABLE(numar text, creata_la timestamp with time zone, stare text, incasata boolean, total numeric, vedere text, destinatar text, telefon text, adresa_livrare jsonb, awburi text, produse text, bucati bigint, total_randuri bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cautarea as (
    select coalesce(array_agg('%' || replace(replace(replace(x.w, '\', '\\'), '%', '\%'), '_', '\_') || '%' order by x.n), '{}') as tipare
      from (
        select ltrim(w.w, '#') as w, w.n
          from regexp_split_to_table(lower(public.fara_diacritice(btrim(coalesce(p_cautare, '')))), '\s+')
               with ordinality as w(w, n)
      ) x
     where x.w <> '' and x.n <= 8
  )
  select
    o.order_number,
    o.created_at,
    o.status,
    public.comanda_incasata(o.status, o.payment_status, o.payment_method),
    o.total,
    l.vedere,
    case when l.vedere = 'intreaga' then o.customer_name end,
    case when l.vedere = 'intreaga' then o.customer_phone end,
    case when l.vedere = 'intreaga' then o.shipping_address end,
    a.awburi,
    m.produse,
    m.bucati,
    count(*) over ()
  from privat.cont_comanda l
  join public.orders o
    on o.id = l.order_id
   and o.business_id = l.business_id
  cross join cautarea c
  /* Aici AWB-urile se citesc mereu la vederea intreaga: sunt si coloana a raportului. */
  cross join lateral (
    select case when l.vedere = 'intreaga' then privat.cont_awburile_comenzii(o.id) end as awburi
  ) a
  cross join lateral (
    select
      coalesce(sum(
        case when x.li->>'quantity' ~ '^[0-9]+(\.[0-9]+)?$' then (x.li->>'quantity')::numeric else 0 end
      ), 0)::bigint as bucati,
      string_agg(
        coalesce(nullif(x.li->>'quantity', ''), '1') || ' x ' || coalesce(x.li->>'name', ''),
        '; ' order by x.ord
      ) as produse
    from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as x(li, ord)
    where not (coalesce(x.li->>'product_id', '') like 'extra\_%')
  ) m
  where l.business_id = p_business
    and l.cont_id = p_cont
    /* <filtrele> aceleasi, litera cu litera, in lista si in raport */
    and (p_stare is null or o.status = p_stare)
    and (p_de_la is null or o.created_at >= p_de_la)
    and (p_pana_la is null or o.created_at <= p_pana_la)
    /* Niciun cuvant care sa nu se gaseasca: fiecare, in numarul comenzii SAU in numele
       unei linii (si al unei extraoptiuni: „cadou” gaseste comanda cu ambalaj cadou,
       ceea ce omul chiar cauta). Fara cuvinte, `not exists` pe lista goala trece tot. */
    and not exists (
      select 1
        from unnest(c.tipare) as t(tipar)
       where not (
         lower(public.fara_diacritice(coalesce(o.order_number, ''))) like t.tipar
         or exists (
           select 1
             from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as s(li)
            where lower(public.fara_diacritice(coalesce(s.li->>'name', ''))) like t.tipar
         )
         or (l.vedere = 'intreaga' and privat.cont_potrivire_destinatar(t.tipar, o.customer_name, o.customer_phone, a.awburi))
       )
    )
    /* </filtrele> */
  order by o.created_at desc, o.id desc
  limit greatest(1, least(5000, coalesce(p_limita, 2000)));
$function$
;

CREATE OR REPLACE FUNCTION public.cont_retrimite_cod(p_business uuid, p_provocare_hash text, p_cod_hash text, p_minute integer DEFAULT 10, p_ip text DEFAULT NULL::text)
 RETURNS TABLE(ok boolean, motiv text, destinatie text, scop text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cod record;
  r record;
begin
  select * into v_cod
    from privat.cont_cod x
   where x.business_id = p_business and x.provocare_hash = p_provocare_hash
     and x.creat_la > now() - interval '30 minutes'
   order by x.creat_la desc
   limit 1;
  if v_cod.id is null then
    return query select false, 'fara-provocare', null::text, null::text;
    return;
  end if;
  /* O provocare dusa la capat nu mai primeste coduri. */
  if exists (
    select 1 from privat.cont_cod x
     where x.business_id = p_business and x.provocare_hash = p_provocare_hash
       and x.folosit_la is not null
  ) then
    return query select false, 'provocare-incheiata', null::text, v_cod.scop;
    return;
  end if;

  select * into r
    from public.cont_cere_cod(p_business, v_cod.scop, v_cod.fel, v_cod.destinatie, p_cod_hash,
                              v_cod.cont_id, p_minute, p_ip, p_provocare_hash, v_cod.parola_hash);
  return query select r.ok, r.motiv, r.destinatie, v_cod.scop;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_retururile_mele(p_business uuid, p_cont uuid)
 RETURNS TABLE(retur_id uuid, order_id uuid, numar_comanda text, creat_la timestamp with time zone, stare text, motiv text, fel_restituire text, iban_mascat text, bucati bigint, produse jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    r.id, r.order_id, r.order_number, r.created_at, r.status,
    r.reason, r.refund_method,
    /*
      ⚠⚠ IBAN-UL SE MASCHEAZA IN SQL, NU IN COMPONENTA. O mascare facuta la
      randare se ocoleste de a doua randare, de un export, de o proba scrisa
      grabit sau de urmatorul ecran care citeste aceeasi functie. Aici, valoarea
      intreaga nu iese niciodata din baza.
    */
    case
      when nullif(btrim(coalesce(r.refund_iban, '')), '') is null then null
      else repeat('*', greatest(0, length(btrim(r.refund_iban)) - 4)) || right(btrim(r.refund_iban), 4)
    end,
    coalesce((
      select sum(case when e.x->>'quantity' ~ '^[0-9]+(\.[0-9]+)?$' then (e.x->>'quantity')::numeric else 0 end)
        from jsonb_array_elements(case when jsonb_typeof(r.items) = 'array' then r.items else '[]'::jsonb end) as e(x)
    ), 0)::bigint,
    coalesce((
      select jsonb_agg(jsonb_build_object('nume', e.x->>'name', 'cantitate', e.x->>'quantity') order by e.ord)
        from jsonb_array_elements(case when jsonb_typeof(r.items) = 'array' then r.items else '[]'::jsonb end)
             with ordinality as e(x, ord)
    ), '[]'::jsonb)
  from public.return_requests r
  join privat.cont_comanda l
    on l.order_id = r.order_id
   and l.business_id = r.business_id
  where r.business_id = p_business
    and l.cont_id = p_cont
    and l.vedere = 'intreaga'
  order by r.created_at desc;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_rezumat(p_business uuid, p_cont uuid)
 RETURNS TABLE(comenzi bigint, in_curs bigint, facturi bigint, retururi bigint, poza_la timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    (select count(*)
       from privat.cont_comanda l
      where l.business_id = p_business and l.cont_id = p_cont),
    (select count(*)
       from privat.cont_comanda l
       join public.orders o on o.id = l.order_id and o.business_id = l.business_id
      where l.business_id = p_business and l.cont_id = p_cont
        and o.status in ('pending', 'confirmed', 'processing', 'shipped')),
    (select count(*)
       from privat.cont_comanda l
       join public.orders o on o.id = l.order_id and o.business_id = l.business_id
      where l.business_id = p_business and l.cont_id = p_cont
        and l.vedere = 'intreaga'
        and not coalesce(o.order_source ? 'marketplace', false)
        and privat.cont_documentul_comenzii(o) is not null),
    (select count(*)
       from public.return_requests r
       join privat.cont_comanda l on l.order_id = r.order_id and l.business_id = r.business_id
      where r.business_id = p_business and l.cont_id = p_cont and l.vedere = 'intreaga'),
    (select p.schimbata_la from privat.cont_poza p
      where p.cont_id = p_cont and p.business_id = p_business);
$function$
;

CREATE OR REPLACE FUNCTION public.cont_rupe_legaturile(bid uuid, p_keys text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_chei text[] := coalesce(p_keys, '{}');
  v_ids uuid[];
  v_tel_sigure text[];
  v_email_sigure text[];
  v_tel_comenzi text[];
  v_email_comenzi text[];
  v_conturi uuid[];
  v_n integer := 0;
begin
  if not (
    coalesce((select auth.role()), '') = 'service_role'
    or exists (select 1 from public.businesses b where b.id = bid and b.user_id = (select auth.uid()))
  ) then
    raise exception 'magazinul nu e al celui care cere anonimizarea' using errcode = '42501';
  end if;

  if array_length(v_chei, 1) is null then
    return 0;
  end if;

  /* Din chei: `email:x` e un email, `order:<id>` nu e un contact, restul e telefon. */
  select coalesce(array_agg(distinct k) filter (where k not like 'email:%' and k not like 'order:%' and k <> ''), '{}'),
         coalesce(array_agg(distinct substr(k, 7)) filter (where k like 'email:%'), '{}')
    into v_tel_sigure, v_email_sigure
    from unnest(v_chei) k;

  select array_cat(v_tel_sigure,
                   coalesce(array_agg(distinct public.normalize_phone(c.phone))
                              filter (where nullif(public.normalize_phone(c.phone), '') is not null), '{}')),
         array_cat(v_email_sigure,
                   coalesce(array_agg(distinct lower(btrim(c.email)))
                              filter (where nullif(btrim(c.email), '') is not null), '{}'))
    into v_tel_sigure, v_email_sigure
    from public.customers c
   where c.business_id = bid and c.key = any(v_chei);

  select array_agg(o.id),
         coalesce(array_agg(distinct public.normalize_phone(o.customer_phone))
                    filter (where nullif(public.normalize_phone(o.customer_phone), '') is not null), '{}'),
         coalesce(array_agg(distinct lower(btrim(o.customer_email)))
                    filter (where nullif(btrim(o.customer_email), '') is not null), '{}')
    into v_ids, v_tel_comenzi, v_email_comenzi
    from public.orders o
   where o.business_id = bid
     and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = any(v_chei);
  v_ids := coalesce(v_ids, '{}');

  select array_agg(distinct x.cont_id) into v_conturi
    from (
      select k.cont_id
        from privat.cont_contact k
       where k.business_id = bid
         and ((k.fel = 'telefon' and k.valoare = any(v_tel_sigure))
           or (k.fel = 'email' and k.valoare = any(v_email_sigure)))
      union
      select k.cont_id
        from privat.cont_contact k
       where k.business_id = bid
         and ((k.fel = 'telefon' and k.valoare = any(v_tel_comenzi))
           or (k.fel = 'email' and k.valoare = any(v_email_comenzi)))
         and not exists (
           select 1 from privat.cont_comanda l
            where l.business_id = bid and l.cont_id = k.cont_id and l.order_id <> all(v_ids))
    ) x;

  /* Celelalte conturi legate de comenzile anonimizate: numai legatura se desface. */
  delete from privat.cont_comanda l
   where l.business_id = bid and l.order_id = any(v_ids)
     and not (l.cont_id = any(coalesce(v_conturi, '{}')));

  if v_conturi is not null then
    delete from privat.cont_cod c
     where c.business_id = bid
       and (c.cont_id = any(v_conturi) or exists (
             select 1 from privat.cont_contact k
              where k.business_id = bid and k.cont_id = any(v_conturi)
                and k.fel = c.fel and k.valoare = c.destinatie));
    delete from privat.cont_contact k where k.business_id = bid and k.cont_id = any(v_conturi);
    delete from privat.cont_comanda l where l.business_id = bid and l.cont_id = any(v_conturi);
    delete from privat.cont_dispozitiv d where d.business_id = bid and d.cont_id = any(v_conturi);
    delete from privat.cont_sesiune s where s.business_id = bid and s.cont_id = any(v_conturi);
    delete from privat.cont_instiintare i where i.business_id = bid and i.cont_id = any(v_conturi);
    /* ⚠ Jurnalul lor poarta IP-uri; ramane un singur rand, fara IP, care spune ce s-a intamplat. */
    delete from privat.cont_jurnal j where j.business_id = bid and j.cont_id = any(v_conturi);

    update privat.cont_cumparator c
       set sters_la = coalesce(c.sters_la, now()), nume = '',
           parola_hash = null, parola_schimbata_la = null,
           epoca_sesiunii = c.epoca_sesiunii + 1
     where c.business_id = bid and c.id = any(v_conturi);
    get diagnostics v_n = row_count;

    insert into privat.cont_jurnal (business_id, cont_id, fapta)
    select bid, u, 'cont-anonimizat-de-magazin' from unnest(v_conturi) u;
  end if;

  /* Si ce nu e legat de niciun cont, pe contactele SIGURE ale omului: coduri
     cerute (o inregistrare neterminata), instiintari, contacte contestate. */
  delete from privat.cont_cod c
   where c.business_id = bid
     and ((c.fel = 'email' and c.destinatie = any(v_email_sigure))
       or (c.fel = 'telefon' and c.destinatie = any(v_tel_sigure)));
  delete from privat.cont_instiintare i
   where i.business_id = bid and (i.destinatie = any(v_email_sigure) or i.destinatie = any(v_tel_sigure));
  delete from privat.cont_contact_blocat b
   where b.business_id = bid
     and ((b.fel = 'email' and b.valoare = any(v_email_sigure))
       or (b.fel = 'telefon' and b.valoare = any(v_tel_sigure)));

  return v_n;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_schimba_parola(p_business uuid, p_cont uuid, p_parola_hash text, p_ip text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_parola_hash is null or p_parola_hash not like 'scrypt$%' then
    return false;
  end if;
  /* ⚠ Epoca urca: TOATE sesiunile cad, si cea curenta; ruta deschide alta. */
  update privat.cont_cumparator c
     set parola_hash = p_parola_hash, parola_schimbata_la = now(),
         epoca_sesiunii = c.epoca_sesiunii + 1
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null;
  if not found then
    return false;
  end if;
  delete from privat.cont_dispozitiv d where d.cont_id = p_cont and d.business_id = p_business;
  /* ⚠ Si codurile inca vii ale contului: un pas doi inceput cu parola veche nu mai
     are voie sa se incheie. */
  update privat.cont_cod c
     set folosit_la = now()
   where c.business_id = p_business and c.folosit_la is null
     and (c.cont_id = p_cont or exists (
           select 1 from privat.cont_contact k
            where k.business_id = p_business and k.cont_id = p_cont
              and k.fel = c.fel and k.valoare = c.destinatie));
  insert into privat.cont_jurnal (business_id, cont_id, fapta, ip)
  values (p_business, p_cont, 'parola-schimbata', privat.cont_ip_sigur(p_ip));
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_sesiune_creeaza(p_business uuid, p_cont uuid, p_jeton_hash text, p_ip inet DEFAULT NULL::inet)
 RETURNS TABLE(sesiune_id uuid, expira_la timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_epoca integer;
begin
  select * into r from privat.cont_reguli_sesiune();
  select c.epoca_sesiunii into v_epoca
    from privat.cont_cumparator c
   where c.id = p_cont and c.business_id = p_business and c.sters_la is null
     /* ⚠⚠ Un cont suspendat nu primeste sesiune, pe niciun drum. */
     and c.suspendat_la is null;
  if v_epoca is null then
    return;
  end if;
  return query
  insert into privat.cont_sesiune (cont_id, business_id, jeton_hash, epoca, inactiva_dupa, expira_la, ip)
  values (p_cont, p_business, p_jeton_hash, v_epoca, now() + r.inactivitate, now() + r.viata_absoluta, p_ip)
  returning privat.cont_sesiune.id, privat.cont_sesiune.expira_la;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_sesiune_incheie(p_business uuid, p_jeton_hash text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update privat.cont_sesiune
     set incheiata_la = now(), motiv_incheiere = 'iesire'
   where business_id = p_business and jeton_hash = p_jeton_hash and incheiata_la is null;
$function$
;

CREATE OR REPLACE FUNCTION public.cont_sesiune_roteste(p_business uuid, p_jeton_vechi text, p_jeton_nou text)
 RETURNS TABLE(sesiune_id uuid, expira_la timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  s record;
begin
  select * into r from privat.cont_reguli_sesiune();

  /* ⚠ Zavorul e pe randul vechi: doua file care roteau deodata nu pot naste doua sesiuni. */
  select * into s
    from privat.cont_sesiune x
   where x.business_id = p_business and x.jeton_hash = p_jeton_vechi
     and x.incheiata_la is null
   for update;

  if s.id is null then
    return;
  end if;

  update privat.cont_sesiune
     set incheiata_la = now(), motiv_incheiere = 'rotire'
   where id = s.id;

  /* ⚠ Marginea absoluta NU se misca la rotire. Altfel o sesiune rotita la
     nesfarsit ar fi trait la nesfarsit, si cele 30 de zile n-ar mai fi insemnat nimic. */
  return query
  insert into privat.cont_sesiune (cont_id, business_id, jeton_hash, epoca, inactiva_dupa, expira_la, ip)
  values (s.cont_id, s.business_id, p_jeton_nou, s.epoca,
          least(now() + r.inactivitate, s.expira_la), s.expira_la, s.ip)
  returning privat.cont_sesiune.id, privat.cont_sesiune.expira_la;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_sesiune_verifica(p_business uuid, p_jeton_hash text)
 RETURNS TABLE(cont_id uuid, nume text, trebuie_rotit boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; s record; c record; pornit boolean;
begin
  select * into r from privat.cont_reguli_sesiune();
  select * into s from privat.cont_sesiune x
   where x.business_id = p_business and x.jeton_hash = p_jeton_hash;
  if s.id is null then return; end if;

  if s.incheiata_la is not null then
    if s.motiv_incheiere = 'rotire' and s.incheiata_la > now() - r.gratie_rotire then
      /* ⚠ Gratia rotirii: cereri plecate deodata cu jetonul vechi raman in cont,
         cu aceleasi conditii ca sesiunea vie (cont viu, nesuspendat, aceeasi epoca). */
      select * into c from privat.cont_cumparator x
       where x.id = s.cont_id and x.business_id = s.business_id;
      if c.id is null or c.sters_la is not null or c.suspendat_la is not null
         or c.epoca_sesiunii <> s.epoca then
        return;
      end if;
      select (st.cont_client_config->'enabled') = 'true'::jsonb into pornit
        from privat.store_settings st where st.business_id = p_business;
      if pornit is not true then return; end if;
      return query select c.id, c.nume, false;
      return;
    end if;
    if s.motiv_incheiere = 'rotire' then
      update privat.cont_cumparator set epoca_sesiunii = epoca_sesiunii + 1
       where id = s.cont_id and business_id = s.business_id;
      update privat.cont_sesiune set motiv_incheiere = 'refolosire' where id = s.id;
      insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
      values (s.business_id, s.cont_id, 'jeton-refolosit', jsonb_build_object('sesiune', s.id));
    end if;
    return;
  end if;

  if s.expira_la <= now() then
    update privat.cont_sesiune set incheiata_la = now(), motiv_incheiere = 'expirare' where id = s.id;
    return;
  end if;
  if s.inactiva_dupa <= now() then
    update privat.cont_sesiune set incheiata_la = now(), motiv_incheiere = 'inactivitate' where id = s.id;
    return;
  end if;

  select * into c from privat.cont_cumparator x
   where x.id = s.cont_id and x.business_id = s.business_id;

  if c.id is null or c.sters_la is not null or c.epoca_sesiunii <> s.epoca then
    update privat.cont_sesiune
       set incheiata_la = now(),
           motiv_incheiere = case when c.sters_la is not null then 'stergere' else 'epoca' end
     where id = s.id;
    return;
  end if;

  select (st.cont_client_config->'enabled') = 'true'::jsonb into pornit
    from privat.store_settings st where st.business_id = p_business;
  if pornit is not true then return; end if;

  /* ⚠ Prelungirea se scrie cel mult o data pe ora: fiecare pagina de cont o
     scria, adica o scriere (si un rand mort) la fiecare clic. */
  if s.inactiva_dupa < least(now() + r.inactivitate, s.expira_la) - interval '1 hour' then
    update privat.cont_sesiune
       set inactiva_dupa = least(now() + r.inactivitate, s.expira_la)
     where id = s.id;
  end if;

  return query select c.id, c.nume, (s.creata_la < now() - r.rotire_dupa);
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_sterge(p_business uuid, p_cont uuid)
 RETURNS TABLE(ok boolean, comenzi_ramase bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_comenzi bigint;
begin
  select count(*) into v_comenzi
    from privat.cont_comanda l where l.business_id = p_business and l.cont_id = p_cont;

  /* ⚠ Codurile se sterg si dupa ADRESA, nu doar dupa cont: codurile de cont nou
     n-au cont (`cont_id` nul) si poarta emailul, IP-ul si amprenta parolei. */
  delete from privat.cont_cod c
   where c.business_id = p_business
     and (c.cont_id = p_cont or exists (
           select 1 from privat.cont_contact k
            where k.business_id = p_business and k.cont_id = p_cont
              and k.fel = c.fel and k.valoare = c.destinatie));
  /* Si blocajele temporare pe adresele contului: poarta adresa omului. */
  delete from privat.cont_contact_blocat b
   where b.business_id = p_business
     and exists (select 1 from privat.cont_contact k
                  where k.business_id = p_business and k.cont_id = p_cont
                    and k.fel = b.fel and k.valoare = b.valoare);
  delete from privat.cont_contact x where x.business_id = p_business and x.cont_id = p_cont;
  delete from privat.cont_comanda l where l.business_id = p_business and l.cont_id = p_cont;
  delete from privat.cont_dispozitiv d where d.business_id = p_business and d.cont_id = p_cont;
  /* ⚠ Sesiunile si jurnalul poarta IP-uri: se sterg acum, nu la curatenie. Ramane
     un singur rand, fara IP, care spune ce s-a intamplat. */
  delete from privat.cont_sesiune s where s.business_id = p_business and s.cont_id = p_cont;
  delete from privat.cont_instiintare i where i.business_id = p_business and i.cont_id = p_cont;
  delete from privat.cont_jurnal j where j.business_id = p_business and j.cont_id = p_cont;

  update privat.cont_cumparator c
     set sters_la = now(), nume = '', parola_hash = null, parola_schimbata_la = null,
         epoca_sesiunii = epoca_sesiunii + 1
   where c.id = p_cont and c.business_id = p_business;

  insert into privat.cont_jurnal (business_id, cont_id, fapta)
  values (p_business, p_cont, 'cont-sters');

  return query select true, v_comenzi;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_sterge_contact(p_business uuid, p_cont uuid, p_fel text, p_valoare text)
 RETURNS TABLE(ok boolean, motiv text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_dest text; v_ramase integer;
begin
  /* ⚠ Doua cereri deodata, pe doua adrese diferite, ar fi vazut fiecare „mai ramane
     una" si ar fi lasat contul fara nicio adresa. Randul contului se blocheaza intai. */
  perform 1 from privat.cont_cumparator c where c.id = p_cont and c.business_id = p_business for update;
  v_dest := privat.cont_normalizeaza(p_fel, p_valoare);
  if v_dest is null then
    return query select false, 'contact-nevalid';
    return;
  end if;

  /* ⚠ Intrarea, resetarea parolei si pasul doi merg NUMAI pe email: ultimul email
     confirmat nu se poate scoate, oricate telefoane ar mai avea contul. */
  select count(*) into v_ramase
    from privat.cont_contact x
   where x.business_id = p_business and x.cont_id = p_cont
     and x.fel = 'email' and x.verificat_la is not null
     and not (x.fel = p_fel and x.valoare = v_dest);

  if v_ramase = 0 then
    return query select false, 'ultimul-contact';
    return;
  end if;

  delete from privat.cont_contact x
   where x.business_id = p_business and x.cont_id = p_cont
     and x.fel = p_fel and x.valoare = v_dest;
  if not found then
    return query select false, 'negasit';
    return;
  end if;

  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'contact-scos', jsonb_build_object('fel', p_fel));

  return query select true, 'sters';
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_verifica_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid DEFAULT NULL::uuid)
 RETURNS TABLE(ok boolean, motiv text, cont_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dest text; v_cod record; v_contact record; v_incercari integer;
begin
  if p_scop is distinct from 'adaugare-contact' or p_cont is null then
    return query select false, 'scop-inchis', null::uuid;
    return;
  end if;

  v_dest := privat.cont_normalizeaza(p_fel, p_destinatie_bruta);
  if v_dest is null then
    return query select false, 'contact-nevalid', null::uuid;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || p_fel || ':' || v_dest, 0));

  /* ⚠ Numai codurile cerute de CHIAR contul asta: o ghicire straina nu le mai arde. */
  select coalesce(sum(x.incercari), 0) into v_incercari
    from privat.cont_cod x
   where x.business_id = p_business and x.scop = p_scop
     and x.fel = p_fel and x.destinatie = v_dest and x.cont_id = p_cont
     and x.folosit_la is null and x.expira_la > now();
  if v_incercari >= 5 then
    return query select false, 'prea-multe-incercari', null::uuid;
    return;
  end if;

  /* ⚠⚠ Si ZECE pe zi pe adresa, ca la celelalte coduri: altfel cererea si ghicirea
     reluate la nesfarsit ajungeau, in timp, la codul potrivit. Tot numai ale
     acestui cont: codul se potriveste doar cu contul care l-a cerut, deci ghicirile
     altui cont nu-l apropie de nimic, iar numarate aici l-ar fi tinut pe om afara
     o zi intreaga. */
  select coalesce(sum(x.incercari), 0) into v_incercari
    from privat.cont_cod x
   where x.business_id = p_business and x.scop = p_scop
     and x.fel = p_fel and x.destinatie = v_dest and x.cont_id = p_cont
     and x.creat_la > now() - interval '24 hours';
  if v_incercari >= 10 then
    return query select false, 'prea-multe-incercari', null::uuid;
    return;
  end if;

  select * into v_cod
    from privat.cont_cod x
   where x.business_id = p_business and x.scop = p_scop
     and x.fel = p_fel and x.destinatie = v_dest
     and x.folosit_la is null and x.expira_la > now()
     and x.cod_hash = p_cod_hash and x.cont_id = p_cont
   order by x.creat_la desc
   limit 1
   for update;

  if v_cod.id is null then
    update privat.cont_cod c
       set incercari = c.incercari + 1
     where c.id = (
       select x.id from privat.cont_cod x
        where x.business_id = p_business and x.scop = p_scop
          and x.fel = p_fel and x.destinatie = v_dest and x.cont_id = p_cont
          and x.folosit_la is null and x.expira_la > now()
        order by x.creat_la desc limit 1
     );
    if not found then
      return query select false, 'fara-cod', null::uuid;
      return;
    end if;
    return query select false, 'gresit', null::uuid;
    return;
  end if;

  update privat.cont_cod c
     set folosit_la = now()
   where c.business_id = p_business and c.scop = p_scop
     and c.fel = p_fel and c.destinatie = v_dest and c.folosit_la is null
     and c.cont_id = p_cont;

  /* ⚠⚠ Codul trebuie sa fi fost cerut de CHIAR contul asta. */
  if v_cod.cont_id is distinct from p_cont then
    return query select false, 'alt-cont', null::uuid;
    return;
  end if;

  select * into v_contact
    from privat.cont_contact x
   where x.business_id = p_business and x.fel = p_fel and x.valoare = v_dest;

  /* ⚠ Un contact care e deja al altcuiva NU se muta tacit. */
  if v_contact.id is not null and v_contact.cont_id <> p_cont then
    return query select false, 'contact-la-alt-cont', null::uuid;
    return;
  end if;

  if v_contact.id is null then
    insert into privat.cont_contact (cont_id, business_id, fel, valoare_bruta, valoare, verificat_la)
    values (p_cont, p_business, p_fel, p_destinatie_bruta, v_dest, now());
  else
    update privat.cont_contact set verificat_la = now(), valoare_bruta = p_destinatie_bruta
     where id = v_contact.id;
  end if;

  /*
    ⚠ Omul care a oprit emailurile din Preferinte vede tot „oprit" dupa ce adauga o
    adresa noua (preferinta se citeste peste TOATE adresele lui). Fara randul de mai
    jos, adresa noua ar fi primit totusi mesaje.
  */
  if p_fel = 'email' and exists (
    select 1 from public.recovery_optout o
      join privat.cont_contact k on lower(btrim(o.email)) = k.valoare
     where o.business_id = p_business and o.email is not null
       and k.business_id = p_business and k.cont_id = p_cont and k.fel = 'email'
       and k.verificat_la is not null and k.valoare <> v_dest
  ) and not exists (
    select 1 from public.recovery_optout o
     where o.business_id = p_business and lower(btrim(coalesce(o.email, ''))) = v_dest
  ) then
    insert into public.recovery_optout (business_id, email, motiv)
    values (p_business, v_dest, 'dezabonare');
  end if;

  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii)
  values (p_business, p_cont, 'contact-adaugat', jsonb_build_object('fel', p_fel));

  return query select true, 'adaugat', p_cont;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_verifica_provocare(p_business uuid, p_provocare_hash text, p_cod_hash text, p_parola_hash text DEFAULT NULL::text, p_ip text DEFAULT NULL::text)
 RETURNS TABLE(ok boolean, motiv text, cont_id uuid, scop text, cont_nou boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_meta record;
  v_incercari integer;
  v_zi integer;
  v_cod record;
  v_contact_id uuid;
  v_contact_cont uuid;
  v_cont uuid;
  v_ip inet := privat.cont_ip_sigur(p_ip);
begin
  if p_provocare_hash is null or p_cod_hash is null then
    return query select false, 'fara-cod', null::uuid, null::text, false;
    return;
  end if;

  select x.fel, x.destinatie, x.scop into v_meta
    from privat.cont_cod x
   where x.business_id = p_business and x.provocare_hash = p_provocare_hash
   order by x.creat_la desc
   limit 1;
  if v_meta.destinatie is null then
    return query select false, 'fara-cod', null::uuid, null::text, false;
    return;
  end if;

  /* ⚠⚠ Numaratoarea si scrierea sub ACEEASI incuietoare ca cererea codului: ghicirile
     trimise deodata nu mai trec toate de plafon inainte ca vreuna sa-l ridice. */
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || v_meta.fel || ':' || v_meta.destinatie, 0));

  /* Cinci incercari pe provocare, adunate peste toate codurile ei vii. */
  select coalesce(sum(x.incercari), 0) into v_incercari
    from privat.cont_cod x
   where x.business_id = p_business and x.provocare_hash = p_provocare_hash
     and x.folosit_la is null and x.expira_la > now();
  if v_incercari >= 5 then
    return query select false, 'prea-multe-incercari', null::uuid, null::text, false;
    return;
  end if;

  /*
    ⚠⚠ Si ZECE pe zi pe adresa, peste toate provocarile ei: altfel fiecare cont nou
    sau resetare cerute din nou aduceau cinci incercari proaspete, adica zeci de
    ghiciri pe ora pentru un cod care, la o adresa cu cont, schimba parola.
    Pasul doi se numara separat: el se deschide numai cu parola.
  */
  select coalesce(sum(x.incercari), 0) into v_zi
    from privat.cont_cod x
   where x.business_id = p_business and x.fel = v_meta.fel and x.destinatie = v_meta.destinatie
     and ((x.scop = 'doi-pasi') = (v_meta.scop = 'doi-pasi'))
     and x.creat_la > now() - interval '24 hours';
  if v_zi >= 10 then
    return query select false, 'prea-multe-incercari', null::uuid, null::text, false;
    return;
  end if;

  select * into v_cod
    from privat.cont_cod x
   where x.business_id = p_business and x.provocare_hash = p_provocare_hash
     and x.folosit_la is null and x.expira_la > now()
     and x.cod_hash = p_cod_hash
   order by x.creat_la desc
   limit 1
   for update;

  if v_cod.id is null then
    update privat.cont_cod c
       set incercari = c.incercari + 1
     where c.id = (
       select x.id from privat.cont_cod x
        where x.business_id = p_business and x.provocare_hash = p_provocare_hash
          and x.folosit_la is null and x.expira_la > now()
        order by x.creat_la desc limit 1
     );
    if not found then
      return query select false, 'fara-cod', null::uuid, null::text, false;
      return;
    end if;
    return query select false, 'gresit', null::uuid, null::text, false;
    return;
  end if;

  /* ⚠ Parola noua lipsa la resetare: codul NU se consuma, omul o poate trimite. */
  if v_cod.scop = 'resetare-parola' and (p_parola_hash is null or p_parola_hash not like 'scrypt$%') then
    return query select false, 'fara-parola', null::uuid, v_cod.scop, false;
    return;
  end if;

  update privat.cont_cod c
     set folosit_la = now()
   where c.business_id = p_business and c.provocare_hash = p_provocare_hash
     and c.folosit_la is null;

  -- ── al doilea pas al intrarii ──
  if v_cod.scop = 'doi-pasi' then
    select c.id into v_cont
      from privat.cont_cumparator c
     where c.id = v_cod.cont_id and c.business_id = p_business and c.sters_la is null
       /* ⚠ O parola schimbata DUPA ce a inceput provocarea o inchide. */
       and (c.parola_schimbata_la is null or c.parola_schimbata_la <= (
             select min(x.creat_la) from privat.cont_cod x
              where x.business_id = p_business and x.provocare_hash = p_provocare_hash));
    if v_cont is null then
      return query select false, 'fara-cod', null::uuid, v_cod.scop, false;
      return;
    end if;
    /* ⚠⚠ Contul suspendat de magazin: codul dovedeste adresa, dar nu deschide nimic. */
    if exists (select 1 from privat.cont_cumparator c
                where c.id = v_cont and c.business_id = p_business and c.suspendat_la is not null) then
      insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
      values (p_business, v_cont, 'intrare-refuzata', jsonb_build_object('motiv', 'suspendat', 'prin', 'doi-pasi'), v_ip);
      return query select false, 'suspendat', null::uuid, v_cod.scop, false;
      return;
    end if;
    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
    values (p_business, v_cont, 'intrare', jsonb_build_object('fel', 'email', 'prin', 'parola-si-cod'), v_ip);
    return query select true, 'intrat', v_cont, v_cod.scop, false;
    return;
  end if;

  select x.id, x.cont_id into v_contact_id, v_contact_cont
    from privat.cont_contact x
   where x.business_id = p_business and x.fel = v_cod.fel and x.valoare = v_cod.destinatie;

  /*
    ⚠ UN CONT STERS NU SE REINVIE: contactul se desprinde de el, iar omul primeste
    un cont nou, curat. Aceeasi regula ca la intrarea veche.
  */
  if v_contact_id is not null and exists (
    select 1 from privat.cont_cumparator c where c.id = v_contact_cont and c.sters_la is not null
  ) then
    delete from privat.cont_contact where id = v_contact_id;
    v_contact_id := null;
    v_contact_cont := null;
  end if;

  -- ── crearea contului ──
  if v_cod.scop = 'inregistrare' then
    if v_contact_id is not null then
      /*
        ⚠ Adresa are deja un cont viu. Codul dovedeste ca e a lui, deci parola
        aleasa acum devine parola contului: e o resetare, cu tot ce cere una
        (sesiunile vechi, dispozitivele de incredere si codurile inca vii cad).
      */
      v_cont := v_contact_cont;
      /* ⚠⚠ Contul suspendat de magazin: codul dovedeste adresa, dar nu deschide nimic. */
      if exists (select 1 from privat.cont_cumparator c
                  where c.id = v_cont and c.business_id = p_business and c.suspendat_la is not null) then
        insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
        values (p_business, v_cont, 'intrare-refuzata', jsonb_build_object('motiv', 'suspendat', 'prin', 'inregistrare'), v_ip);
        return query select false, 'suspendat', null::uuid, v_cod.scop, false;
        return;
      end if;
      update privat.cont_cumparator c
         set parola_hash = v_cod.parola_hash, parola_schimbata_la = now(),
             epoca_sesiunii = c.epoca_sesiunii + 1
       where c.id = v_cont and c.business_id = p_business;
      delete from privat.cont_dispozitiv d where d.cont_id = v_cont and d.business_id = p_business;
      update privat.cont_cod c
         set folosit_la = now()
       where c.business_id = p_business and c.folosit_la is null
         and (c.cont_id = v_cont or exists (
               select 1 from privat.cont_contact k
                where k.business_id = p_business and k.cont_id = v_cont
                  and k.fel = c.fel and k.valoare = c.destinatie));
      update privat.cont_contact set verificat_la = coalesce(verificat_la, now()) where id = v_contact_id;
      insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
      values (p_business, v_cont, 'parola-setata', jsonb_build_object('prin', 'inregistrare'), v_ip);
      insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
      values (p_business, v_cont, 'intrare', jsonb_build_object('fel', 'email', 'prin', 'inregistrare'), v_ip);
      return query select true, 'intrat', v_cont, v_cod.scop, false;
      return;
    end if;

    insert into privat.cont_cumparator (business_id, parola_hash, parola_schimbata_la)
    values (p_business, v_cod.parola_hash, now())
    returning id into v_cont;
    insert into privat.cont_contact (cont_id, business_id, fel, valoare_bruta, valoare, verificat_la)
    values (v_cont, p_business, v_cod.fel, v_cod.destinatie, v_cod.destinatie, now());
    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
    values (p_business, v_cont, 'cont-creat', jsonb_build_object('fel', v_cod.fel), v_ip);
    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
    values (p_business, v_cont, 'intrare', jsonb_build_object('fel', 'email', 'prin', 'inregistrare'), v_ip);
    return query select true, 'intrat', v_cont, v_cod.scop, true;
    return;
  end if;

  -- ── resetarea parolei ──
  if v_cod.scop = 'resetare-parola' then
    v_cont := v_cod.cont_id;
    if v_cont is null or v_contact_cont is distinct from v_cont or not exists (
      select 1 from privat.cont_cumparator c
       where c.id = v_cont and c.business_id = p_business and c.sters_la is null
    ) then
      return query select false, 'fara-cont', null::uuid, v_cod.scop, false;
      return;
    end if;
    /* ⚠⚠ Contul suspendat de magazin: codul dovedeste adresa, dar nu deschide nimic. */
    if exists (select 1 from privat.cont_cumparator c
                where c.id = v_cont and c.business_id = p_business and c.suspendat_la is not null) then
      insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
      values (p_business, v_cont, 'intrare-refuzata', jsonb_build_object('motiv', 'suspendat', 'prin', 'resetare'), v_ip);
      return query select false, 'suspendat', null::uuid, v_cod.scop, false;
      return;
    end if;
    update privat.cont_cumparator c
       set parola_hash = p_parola_hash, parola_schimbata_la = now(),
           epoca_sesiunii = c.epoca_sesiunii + 1
     where c.id = v_cont and c.business_id = p_business;
    delete from privat.cont_dispozitiv d where d.cont_id = v_cont and d.business_id = p_business;
    update privat.cont_cod c
       set folosit_la = now()
     where c.business_id = p_business and c.folosit_la is null
       and (c.cont_id = v_cont or exists (
             select 1 from privat.cont_contact k
              where k.business_id = p_business and k.cont_id = v_cont
                and k.fel = c.fel and k.valoare = c.destinatie));
    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
    values (p_business, v_cont, 'parola-resetata', '{}'::jsonb, v_ip);
    insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
    values (p_business, v_cont, 'intrare', jsonb_build_object('fel', 'email', 'prin', 'resetare'), v_ip);
    return query select true, 'intrat', v_cont, v_cod.scop, false;
    return;
  end if;

  return query select false, 'scop-gresit', null::uuid, v_cod.scop, false;
end $function$
;

CREATE OR REPLACE FUNCTION public.cont_verifica_suspendarea(p_business uuid, p_cont uuid, p_ip text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (
    select 1 from privat.cont_cumparator c
     where c.id = p_cont and c.business_id = p_business
       and c.sters_la is null and c.suspendat_la is not null
  ) then
    return false;
  end if;
  insert into privat.cont_jurnal (business_id, cont_id, fapta, detalii, ip)
  values (p_business, p_cont, 'intrare-refuzata', jsonb_build_object('motiv', 'suspendat', 'prin', 'parola'),
          privat.cont_ip_sigur(p_ip));
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cosuri_abandonate_grafic(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer DEFAULT 60, p_zile integer DEFAULT 7)
 RETURNS TABLE(ziua date, abandonate integer, valoare_abandonata numeric, recuperate integer, valoare_recuperata numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with zile as (
    select generate_series(
      (p_de_la at time zone 'Europe/Bucharest')::date,
      (least(p_pana, now()) at time zone 'Europe/Bucharest')::date,
      interval '1 day'
    )::date as ziua
  ),
  abandonate_r as (
    select (c.created_at at time zone 'Europe/Bucharest')::date as ziua,
           count(*)::integer as n, coalesce(sum(c.subtotal), 0)::numeric as v
    from public.abandoned_carts c
    where c.business_id = p_business
      and c.created_at >= p_de_la and c.created_at < p_pana
      and c.status = 'open'
      and c.last_activity_at < now() - make_interval(mins => p_minute)
    group by 1
  ),
  recuperate_r as (
    select (c.converted_at at time zone 'Europe/Bucharest')::date as ziua,
           count(*)::integer as n, coalesce(sum(c.subtotal), 0)::numeric as v
    from public.abandoned_carts c
    where c.business_id = p_business
      and c.converted_at >= p_de_la and c.converted_at < p_pana
      and c.status = 'converted'
      and exists (
        select 1 from public.recovery_sends s
        where s.cart_id = c.id and s.deschis_la is not null
          and c.converted_at >= s.deschis_la
          and c.converted_at <= s.deschis_la + make_interval(days => p_zile)
      )
    group by 1
  )
  select z.ziua,
         coalesce(a.n, 0)::integer, coalesce(a.v, 0)::numeric,
         coalesce(r.n, 0)::integer, coalesce(r.v, 0)::numeric
  from zile z
  left join abandonate_r a on a.ziua = z.ziua
  left join recuperate_r r on r.ziua = z.ziua
  order by z.ziua;
$function$
;

CREATE OR REPLACE FUNCTION public.cosuri_abandonate_palnie(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer DEFAULT 60, p_zile integer DEFAULT 7)
 RETURNS TABLE(salvate integer, neterminate integer, contactate integer, deschise integer, recuperate integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with f as (
    select c.* from public.abandoned_carts c
    where c.business_id = p_business
      and c.created_at >= p_de_la and c.created_at < p_pana
  ),
  ab as (
    select * from f
    where (status = 'open' and last_activity_at < now() - make_interval(mins => p_minute))
       or (status = 'converted' and converted_at - last_activity_at > make_interval(mins => p_minute))
  )
  select
    (select count(*) from f)::integer,
    (select count(*) from ab)::integer,
    (select count(*) from ab where
        exists (select 1 from public.recovery_sends s where s.cart_id = ab.id)
        or ab.recovery_email_sent_at is not null or ab.recovery_sms_sent_at is not null)::integer,
    (select count(*) from ab where
        exists (select 1 from public.recovery_sends s where s.cart_id = ab.id and s.deschis_la is not null))::integer,
    (select count(*) from ab where ab.status = 'converted' and exists (
        select 1 from public.recovery_sends s
        where s.cart_id = ab.id and s.deschis_la is not null
          and ab.converted_at >= s.deschis_la
          and ab.converted_at <= s.deschis_la + make_interval(days => p_zile)
      ))::integer;
$function$
;

CREATE OR REPLACE FUNCTION public.cosuri_abandonate_produse(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer DEFAULT 60, p_zile integer DEFAULT 7, p_limita integer DEFAULT 10)
 RETURNS TABLE(produs_id text, nume text, poza text, cosuri integer, cosuri_abandonate integer, bucati_abandonate numeric, valoare_abandonata numeric, recuperate integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with f as (
    select c.id, c.status, c.converted_at, c.last_activity_at, c.items
    from public.abandoned_carts c
    where c.business_id = p_business
      and c.created_at >= p_de_la and c.created_at < p_pana
  ),
  linii as (
    select
      f.id as cart_id,
      f.status,
      ((f.status = 'open' and f.last_activity_at < now() - make_interval(mins => p_minute))
       or (f.status = 'converted' and f.converted_at - f.last_activity_at > make_interval(mins => p_minute))) as e_abandonat,
      (f.status = 'converted' and exists (
        select 1 from public.recovery_sends s
        where s.cart_id = f.id and s.deschis_la is not null
          and f.converted_at >= s.deschis_la
          and f.converted_at <= s.deschis_la + make_interval(days => p_zile)
      )) as e_recuperat,
      coalesce(i->>'product_id', i->>'name') as produs_id,
      i->>'name' as nume,
      i->>'image_url' as poza,
      coalesce((i->>'quantity')::numeric, 0) as cantitate,
      coalesce((i->>'price')::numeric, 0) as pret
    from f, lateral jsonb_array_elements(
      case when jsonb_typeof(f.items) = 'array' then f.items else '[]'::jsonb end
    ) as i
    where coalesce(i->>'product_id', i->>'name') is not null
  ),
  pe_cos as (
    select produs_id,
           max(nume) as nume,
           max(poza) as poza,
           cart_id,
           bool_or(e_abandonat) as e_abandonat,
           bool_or(e_recuperat) as e_recuperat,
           sum(cantitate) as cantitate,
           sum(cantitate * pret) as valoare
    from linii group by produs_id, cart_id
  )
  select
    produs_id,
    max(nume),
    max(poza),
    count(*)::integer,
    count(*) filter (where e_abandonat)::integer,
    coalesce(sum(cantitate) filter (where e_abandonat), 0)::numeric,
    coalesce(sum(valoare) filter (where e_abandonat), 0)::numeric,
    count(*) filter (where e_recuperat)::integer
  from pe_cos
  group by produs_id
  order by coalesce(sum(valoare) filter (where e_abandonat), 0) desc
  limit p_limita;
$function$
;

CREATE OR REPLACE FUNCTION public.cosuri_abandonate_sumar(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer DEFAULT 60, p_zile integer DEFAULT 7)
 RETURNS TABLE(abandonate integer, valoare_abandonata numeric, valoare_medie numeric, convertite integer, rata_abandon integer, atribuite integer, valoare_atribuita numeric, asistate integer, valoare_asistata numeric, organice integer, valoare_organica numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with fereastra as (
    select
      c.id, c.subtotal, c.status, c.converted_at, c.last_activity_at,
      c.recovery_email_sent_at, c.recovery_sms_sent_at
    from public.abandoned_carts c
    where c.business_id = p_business
      and c.created_at >= p_de_la
      and c.created_at < p_pana
  ),
  abandonate_r as (select * from fereastra where status = 'open' and last_activity_at < now() - make_interval(mins => p_minute)),
  convertite_r as (select * from fereastra where status = 'converted'),
  atribuire as (
    select
      cv.id,
      cv.subtotal,
      exists (
        select 1 from public.recovery_sends s
        where s.cart_id = cv.id
          and s.deschis_la is not null
          and cv.converted_at >= s.deschis_la
          and cv.converted_at <= s.deschis_la + make_interval(days => p_zile)
      ) as prin_link,
      (
        exists (select 1 from public.recovery_sends s where s.cart_id = cv.id)
        or cv.recovery_email_sent_at is not null
        or cv.recovery_sms_sent_at is not null
      ) as a_primit
    from convertite_r cv
  )
  select
    (select count(*) from abandonate_r)::integer,
    coalesce((select sum(subtotal) from abandonate_r), 0)::numeric,
    coalesce((select avg(subtotal) from abandonate_r), 0)::numeric,
    (select count(*) from convertite_r)::integer,
    case
      when (select count(*) from abandonate_r) + (select count(*) from convertite_r) = 0 then 0
      else round(
        100.0 * (select count(*) from abandonate_r)
        / ((select count(*) from abandonate_r) + (select count(*) from convertite_r))
      )::integer
    end,
    (select count(*) from atribuire where prin_link)::integer,
    coalesce((select sum(subtotal) from atribuire where prin_link), 0)::numeric,
    (select count(*) from atribuire where not prin_link and a_primit)::integer,
    coalesce((select sum(subtotal) from atribuire where not prin_link and a_primit), 0)::numeric,
    (select count(*) from atribuire where not prin_link and not a_primit)::integer,
    coalesce((select sum(subtotal) from atribuire where not prin_link and not a_primit), 0)::numeric;
$function$
;

CREATE OR REPLACE FUNCTION public.curata_analitice_brute(p_pastreaza_zile integer DEFAULT 8, p_max integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_sterse int;
begin
  with vechi as (
    select a.id from public.site_analytics a
     where (a.created_at at time zone 'Europe/Bucharest')::date
           < (now() at time zone 'Europe/Bucharest')::date - greatest(coalesce(p_pastreaza_zile, 8), 3)
     limit greatest(coalesce(p_max, 5000), 1)
  )
  delete from public.site_analytics a using vechi v where a.id = v.id;
  get diagnostics v_sterse = row_count;
  return v_sterse;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.curata_limite()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with sterse as (
    delete from public.rate_limits
    where actualizat_la < now() - interval '24 hours'
      and (blocat_pana is null or blocat_pana < now())
    returning 1)
  select coalesce(count(*), 0)::integer from sterse;
$function$
;

CREATE OR REPLACE FUNCTION public.curata_ritm_extern()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare v_sterse int;
begin
  delete from privat.ritm_extern where actualizat_la < now() - interval '7 days';
  get diagnostics v_sterse = row_count;
  return v_sterse;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.customer_activity(bid uuid, cust_key text, page_limit integer DEFAULT 60)
 RETURNS TABLE(fel text, cand timestamp with time zone, titlu text, detaliu text, suma numeric, legatura_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with comenzi as (
    select
      'comanda'::text as fel,
      o.created_at as cand,
      o.order_number as titlu,
      o.status as detaliu,
      o.total as suma,
      o.id as legatura_id
    from public.orders o
    where o.business_id = bid
      and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = cust_key
  ),
  cosuri as (
    select
      'cos'::text,
      c.created_at,
      null::text,
      c.status,
      c.subtotal,
      c.id
    from public.abandoned_carts c
    where c.business_id = bid
      and (
        public.normalize_phone(c.phone) = cust_key
        or ('email:' || lower(trim(c.email))) = cust_key
      )
      and coalesce(nullif(public.normalize_phone(c.phone), ''), nullif(lower(trim(c.email)), '')) is not null
  ),
  mesaje as (
    select
      'sms'::text,
      s.created_at,
      s.trigger_key,
      case when s.success then coalesce(s.delivery_status, 'trimis') else coalesce(s.error, 'esuat') end,
      null::numeric,
      s.order_id
    from public.notice_sms_log s
    where s.business_id = bid
      and public.normalize_phone(s.phone) = cust_key
      and nullif(public.normalize_phone(s.phone), '') is not null
  ),
  recuperari as (
    select
      case when r.deschis_la is not null then 'recuperare-deschisa' else 'recuperare' end::text,
      coalesce(r.deschis_la, r.trimis_la),
      r.canal,
      r.sursa,
      null::numeric,
      r.cart_id
    from public.recovery_sends r
    join public.abandoned_carts c on c.id = r.cart_id
    where r.business_id = bid
      and (
        public.normalize_phone(c.phone) = cust_key
        or ('email:' || lower(trim(c.email))) = cust_key
      )
  )
  select * from (
    select * from comenzi
    union all select * from cosuri
    union all select * from mesaje
    union all select * from recuperari
  ) t
  order by t.cand desc
  limit page_limit
$function$
;

CREATE OR REPLACE FUNCTION public.customer_add_manual(bid uuid, p_name text, p_email text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_county text DEFAULT NULL::text, p_postcode text DEFAULT NULL::text)
 RETURNS TABLE(stare text, cheie text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_key   text;
begin
  v_key := coalesce(
    nullif(public.normalize_phone(v_phone), ''),
    case when v_email is not null then 'email:' || v_email else null end
  );

  if v_key is null then
    return query select 'fara-contact'::text, null::text;
    return;
  end if;

  if exists (select 1 from public.customers c
             where c.business_id = bid and c.key = v_key) then
    return query select 'exista'::text, v_key;
    return;
  end if;

  if exists (select 1 from public.orders o
             where o.business_id = bid
               and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = v_key) then
    return query select 'are-comenzi'::text, v_key;
    return;
  end if;

  insert into public.customers
    (business_id, name, email, phone, address, city, county, postcode, source)
  values
    (bid, coalesce(nullif(btrim(p_name), ''), 'Client'), v_email, v_phone,
     nullif(btrim(coalesce(p_address, '')), ''),
     nullif(btrim(coalesce(p_city, '')), ''),
     nullif(btrim(coalesce(p_county, '')), ''),
     nullif(btrim(coalesce(p_postcode, '')), ''),
     'manual');

  return query select 'adaugat'::text, v_key;
end
$function$
;

CREATE OR REPLACE FUNCTION public.customer_anonymize(bid uuid, p_keys text[])
 RETURNS TABLE(comenzi integer, contacte integer, cosuri integer, retururi integer, mesaje integer)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_comenzi integer := 0;
  v_contacte integer := 0;
  v_cosuri integer := 0;
  v_retururi integer := 0;
  v_mesaje integer := 0;
  v_chei text[] := coalesce(p_keys, '{}');
  v_ids uuid[];
  v_telefoane text[];
  v_emailuri text[];
begin
  if array_length(v_chei, 1) is null then
    return query select 0, 0, 0, 0, 0;
    return;
  end if;

  /*
    ⚠⚠ CONTUL INTAI, cat timp comenzile inca poarta emailul si telefonul dupa
    care se gasesc conturile. Dupa anonimizarea de mai jos n-ar mai fi fost nimic
    de potrivit. Cade la fel ca restul: in aceeasi tranzactie, totul sau nimic.
  */
  perform public.cont_rupe_legaturile(bid, v_chei);

  select array_agg(o.id),
         array_agg(distinct public.normalize_phone(o.customer_phone))
           filter (where nullif(public.normalize_phone(o.customer_phone), '') is not null),
         array_agg(distinct lower(btrim(o.customer_email)))
           filter (where nullif(btrim(o.customer_email), '') is not null)
    into v_ids, v_telefoane, v_emailuri
    from public.orders o
   where o.business_id = bid
     and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = any(v_chei);

  select array_cat(coalesce(v_telefoane, '{}'),
                   coalesce(array_agg(distinct public.normalize_phone(c.phone))
                              filter (where nullif(public.normalize_phone(c.phone), '') is not null), '{}')),
         array_cat(coalesce(v_emailuri, '{}'),
                   coalesce(array_agg(distinct lower(btrim(c.email)))
                              filter (where nullif(btrim(c.email), '') is not null), '{}'))
    into v_telefoane, v_emailuri
    from public.customers c
   where c.business_id = bid and c.key = any(v_chei);

  v_telefoane := coalesce(v_telefoane, '{}');
  v_emailuri := coalesce(v_emailuri, '{}');

  /* ⚠ Cosurile, pe AMBELE forme ale contactului, nu doar pe cheie. */
  with sterse as (
    update public.abandoned_carts c
    set customer_name = null, phone = null, email = null
    where c.business_id = bid
      and (
        public.normalize_phone(c.phone) = any(v_chei)
        or ('email:' || lower(trim(c.email))) = any(v_chei)
        or nullif(public.normalize_phone(c.phone), '') = any(v_telefoane)
        or lower(btrim(c.email)) = any(v_emailuri)
      )
      and coalesce(nullif(public.normalize_phone(c.phone), ''), nullif(lower(trim(c.email)), '')) is not null
    returning 1
  )
  select count(*)::integer into v_cosuri from sterse;

  /* ⚠ SMS-urile: telefonul SI textul (sabloanele pot purta numele, emailul si
     adresa), dupa telefon si dupa comanda. */
  with sterse as (
    update public.notice_sms_log s
    set phone = '', message = null
    where s.business_id = bid
      and (public.normalize_phone(s.phone) = any(v_telefoane)
        or s.order_id = any(coalesce(v_ids, '{}')))
    returning 1
  )
  select count(*)::integer into v_mesaje from sterse;

  /* Si raspunsurile primite de la om. */
  update public.notice_inbox n
     set from_number = null, body = null, raw = null
   where n.business_id = bid
     and (n.order_id = any(coalesce(v_ids, '{}'))
       or nullif(public.normalize_phone(n.from_number), '') = any(v_telefoane));

  /*
    ⚠ IBAN-ul si motivul se golesc NUMAI pe retururile INCHISE. Pe unul `nou` sau
    `aprobat`, comerciantul trebuie inca sa ramburseze, si fara IBAN n-ar avea
    unde. Numele si contactele pleaca pe toate, ca inainte.
  */
  if array_length(v_ids, 1) is not null then
    with sterse as (
      update public.return_requests r
      set customer_name = 'Client șters', customer_phone = null, customer_email = null,
          refund_iban = case when r.status in ('rambursat', 'respins') then null else r.refund_iban end,
          reason = case when r.status in ('rambursat', 'respins') then null else r.reason end
      where r.order_id = any(v_ids)
      returning 1
    )
    select count(*)::integer into v_retururi from sterse;
  end if;

  if array_length(v_ids, 1) is not null then
    /* ⚠ O adresa anonima PE CHEIE: anonimizat in masa, fiecare client ramane al lui,
       iar numarul de clienti nu scade. */
    with anonim as (
      select k, 'sters-' || gen_random_uuid()::text || '@anonim.invalid' as adresa
        from unnest(v_chei) k
    ),
    sterse as (
      update public.orders o
      set customer_name = 'Client șters',
          customer_phone = '',
          customer_email = coalesce(
            (select a.adresa from anonim a
              where a.k = public.order_customer_key(o.customer_phone, o.customer_email, o.id)),
            'sters-' || gen_random_uuid()::text || '@anonim.invalid'),
          shipping_address = case
            when o.shipping_address is null or jsonb_typeof(o.shipping_address) <> 'object' then o.shipping_address
            else coalesce(
              (select jsonb_object_agg(k, o.shipping_address -> k)
               from jsonb_object_keys(o.shipping_address) k
               where k in ('county', 'countyName')),
              '{}'::jsonb)
          end,
          notes = null,
          internal_notes = null,
          /*
            ⚠⚠ LISTA NEAGRA, COMPLETA: pleaca tot ce scrie checkout-ul si poate
            arata spre om (IP, agentul, cookie-urile pixelilor, sesiunile GA,
            `utm_term`/`utm_content`, adresa de intrare, acordurile). Raman banii,
            marketplace-urile si canalul la nivel de CAMPANIE (`utm_source`,
            `utm_medium`, `utm_campaign`, `mc_cid`). Identificatorii de clic devin
            `anonimizat`: raman un semn ca vizita a venit dintr-o reclama platita,
            fara sa mai poata fi legati de om. Referrer-ul ramane numai ca origine.
          */
          order_source = privat.sursa_anonimizata(o.order_source)
      where o.id = any(v_ids)
      returning 1
    )
    select count(*)::integer into v_comenzi from sterse;
  end if;

  with sterse as (
    delete from public.customers c
    where c.business_id = bid and c.key = any(v_chei)
    returning 1
  )
  select count(*)::integer into v_contacte from sterse;

  return query select v_comenzi, v_contacte, v_cosuri, v_retururi, v_mesaje;
end
$function$
;

CREATE OR REPLACE FUNCTION public.customer_delete_contact(bid uuid, p_key text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_cate integer;
begin
  delete from public.customers c
  where c.business_id = bid
    and c.key = p_key
    and not exists (
      select 1 from public.orders o
      where o.business_id = bid
        and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = c.key
    );

  get diagnostics v_cate = row_count;
  return v_cate;
end
$function$
;

CREATE OR REPLACE FUNCTION public.customer_filter_options(bid uuid)
 RETURNS TABLE(fel text, valoare text, cati bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with m as (select * from public.customers_merged(bid))
  select 'judet'::text, m.county, count(*)
  from m where nullif(trim(m.county), '') is not null
  group by m.county
  union all
  select 'canal'::text, m.canal, count(*)
  from m where m.canal is not null
  group by m.canal
  order by 1, 3 desc, 2
$function$
;

CREATE OR REPLACE FUNCTION public.customer_in_segment(seg text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, vip_lei numeric DEFAULT 10000)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case coalesce(seg, 'toti')
    when 'toti' then true
    when 'noi' then valid_order_count <= 1 and first_order_at >= now() - interval '30 days'
    when 'recurenti' then valid_order_count > 1
    when 'vip' then orders_value >= vip_lei
    when 'fara-comenzi' then order_count = 0
    when 'inactivi-30' then last_order_at is not null and last_order_at < now() - interval '30 days'
    when 'inactivi-90' then last_order_at is not null and last_order_at < now() - interval '90 days'
    when 'inactivi-180' then last_order_at is not null and last_order_at < now() - interval '180 days'
    when 'cu-retururi' then refunded_count > 0
    when 'cu-anulari' then cancelled_count > 0
    else true
  end
$function$
;

CREATE OR REPLACE FUNCTION public.customer_orders(bid uuid, cust_key text, page_limit integer DEFAULT 50, page_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, order_number text, total numeric, status text, payment_method text, payment_status text, created_at timestamp with time zone, item_count integer, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select o.id, o.order_number, o.total, o.status, o.payment_method, o.payment_status, o.created_at,
    (case when jsonb_typeof(o.items) = 'array' then
      coalesce((
        select sum(case when jsonb_typeof(el->'quantity') = 'number' and (el->>'quantity')::numeric > 0
                        then (el->>'quantity')::numeric else 1 end)
        from jsonb_array_elements(o.items) el
      ), 0)
    else 0 end)::int as item_count,
    count(*) over () as total_count
  from public.orders o
  where o.business_id = bid
    and (
      (cust_key not like 'email:%' and cust_key not like 'order:%'
        and public.normalize_phone(o.customer_phone) = cust_key)
      or (cust_key like 'email:%'
        and nullif(public.normalize_phone(o.customer_phone), '') is null
        and nullif(lower(trim(coalesce(o.customer_email, ''))), '') = substr(cust_key, 7))
      or (cust_key like 'order:%' and o.id::text = substr(cust_key, 7))
    )
  order by o.created_at desc
  limit page_limit offset page_offset
$function$
;

CREATE OR REPLACE FUNCTION public.customer_segment_counts(bid uuid, p_vip_lei numeric DEFAULT 10000)
 RETURNS TABLE(segment text, cati bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.seg, count(*) filter (
    where public.customer_in_segment(
      s.seg, m.order_count, m.valid_order_count, m.cancelled_count, m.refunded_count,
      m.orders_value, m.first_order_at, m.last_order_at, p_vip_lei)
  )
  from unnest(array[
    'toti', 'noi', 'recurenti', 'vip', 'fara-comenzi',
    'inactivi-30', 'inactivi-90', 'inactivi-180', 'cu-retururi', 'cu-anulari'
  ]) with ordinality as s(seg, rang)
  cross join public.customers_merged(bid) m
  group by s.seg, s.rang
  order by s.rang
$function$
;

CREATE OR REPLACE FUNCTION public.customer_segment_sizes(bid uuid)
 RETURNS TABLE(segment_id uuid, cati bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select m.segment_id, count(*)
  from public.customer_segment_members m
  join public.customer_segments s on s.id = m.segment_id
  where s.business_id = bid
  group by m.segment_id
$function$
;

CREATE OR REPLACE FUNCTION public.customers_aggregate(bid uuid, search text DEFAULT NULL::text, sort_key text DEFAULT 'recent'::text, page_limit integer DEFAULT 50, page_offset integer DEFAULT 0, p_segment text DEFAULT 'toti'::text, p_valoare_min numeric DEFAULT NULL::numeric, p_valoare_max numeric DEFAULT NULL::numeric, p_vip_lei numeric DEFAULT 10000, p_judet text DEFAULT NULL::text, p_canal text DEFAULT NULL::text, p_chei text[] DEFAULT NULL::text[])
 RETURNS TABLE(key text, name text, phone text, email text, city text, county text, address text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, collected_total numeric, aov numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, last_status text, source text, canal text, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with filtered as (
    select m.*,
      case when m.valid_order_count > 0
           then round(m.orders_value / m.valid_order_count, 2) else 0 end as aov
    from public.customers_merged(bid) m
    where (coalesce(search, '') = ''
       or m.name ilike '%' || search || '%' escape '\'
       or coalesce(m.email, '') ilike '%' || search || '%' escape '\'
       or (length(public.normalize_phone(search)) >= 3
           and public.normalize_phone(m.phone) like '%' || public.normalize_phone(search) || '%'))
      and public.customer_in_segment(
            coalesce(p_segment, 'toti'),
            m.order_count, m.valid_order_count, m.cancelled_count, m.refunded_count,
            m.orders_value, m.first_order_at, m.last_order_at,
            p_vip_lei)
      and (p_valoare_min is null or m.orders_value >= p_valoare_min)
      and (p_valoare_max is null or m.orders_value < p_valoare_max)
      and (p_judet is null or m.county = p_judet)
      and (p_canal is null or m.canal = p_canal)
      and (p_chei is null or m.key = any(p_chei))
  )
  select f.key, f.name, f.phone, f.email, f.city, f.county, f.address,
         f.order_count, f.valid_order_count, f.cancelled_count, f.refunded_count,
         f.orders_value, f.collected_total, f.aov,
         f.first_order_at, f.last_order_at, f.last_status,
         f.source, f.canal,
         count(*) over () as total_count
  from filtered f
  order by
    case when sort_key = 'spent' then f.orders_value end desc nulls last,
    case when sort_key = 'orders' then f.order_count end desc nulls last,
    case when sort_key = 'name' then f.name end asc nulls last,
    f.last_order_at desc nulls last
  limit page_limit offset page_offset
$function$
;

CREATE OR REPLACE FUNCTION public.customers_merged(bid uuid)
 RETURNS TABLE(key text, name text, phone text, email text, city text, county text, address text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, collected_total numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, last_status text, source text, canal text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with ord as (
    select
      public.order_customer_key(o.customer_phone, o.customer_email, o.id) as key,
      (array_agg(nullif(trim(o.customer_name), '') order by o.created_at desc)
        filter (where nullif(trim(o.customer_name), '') is not null))[1] as name,
      (array_agg(nullif(trim(o.customer_phone), '') order by o.created_at desc)
        filter (where nullif(trim(o.customer_phone), '') is not null))[1] as phone,
      (array_agg(nullif(lower(trim(o.customer_email)), '') order by o.created_at desc)
        filter (where nullif(lower(trim(o.customer_email)), '') is not null))[1] as email,
      (array_agg(nullif(trim(o.shipping_address->>'city'), '') order by o.created_at desc)
        filter (where nullif(trim(o.shipping_address->>'city'), '') is not null))[1] as city,
      (array_agg(nullif(trim(o.shipping_address->>'county'), '') order by o.created_at desc)
        filter (where nullif(trim(o.shipping_address->>'county'), '') is not null))[1] as county,
      (array_agg(nullif(trim(o.shipping_address->>'address'), '') order by o.created_at desc)
        filter (where nullif(trim(o.shipping_address->>'address'), '') is not null))[1] as address,
      (array_agg(coalesce(nullif(trim(o.order_source->>'marketplace'), ''), 'magazin')
        order by o.created_at desc))[1] as canal,
      count(*) as order_count,
      count(*) filter (where o.status not in ('cancelled', 'refunded')) as valid_order_count,
      count(*) filter (where o.status = 'cancelled') as cancelled_count,
      count(*) filter (where o.status = 'refunded') as refunded_count,
      round(coalesce(sum(o.total) filter (where o.status not in ('cancelled', 'refunded')), 0), 2) as orders_value,
      round(coalesce(sum(o.total) filter (
        where public.comanda_incasata(o.status, o.payment_status, o.payment_method)
      ), 0), 2) as collected_total,
      min(o.created_at) as first_order_at,
      max(o.created_at) as last_order_at,
      (array_agg(o.status order by o.created_at desc))[1] as last_status
    from public.orders o
    where o.business_id = bid
    group by 1
  ),
  imp as (
    select
      c.key,
      nullif(trim(c.name), '') as name,
      nullif(trim(c.phone), '') as phone,
      nullif(lower(trim(c.email)), '') as email,
      nullif(trim(c.city), '') as city,
      nullif(trim(c.county), '') as county,
      nullif(trim(c.address), '') as address,
      c.source
    from public.customers c
    where c.business_id = bid
  )
  select
    coalesce(o.key, i.key),
    coalesce(o.name, i.name, 'Client'),
    coalesce(o.phone, i.phone, ''),
    coalesce(o.email, i.email),
    coalesce(o.city, i.city),
    coalesce(o.county, i.county),
    coalesce(o.address, i.address),
    coalesce(o.order_count, 0),
    coalesce(o.valid_order_count, 0),
    coalesce(o.cancelled_count, 0),
    coalesce(o.refunded_count, 0),
    coalesce(o.orders_value, 0::numeric),
    coalesce(o.collected_total, 0::numeric),
    o.first_order_at, o.last_order_at, o.last_status,
    i.source,
    o.canal
  from ord o
  full outer join imp i on i.key = o.key
$function$
;

CREATE OR REPLACE FUNCTION public.customers_summary(bid uuid, p_de_la timestamp with time zone DEFAULT NULL::timestamp with time zone, p_pana timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(total_contacts bigint, buyers bigint, imported_contacts bigint, returning_customers bigint, return_rate integer, orders_value numeric, collected_total numeric, value_per_customer numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with ord as (
    select
      public.order_customer_key(o.customer_phone, o.customer_email, o.id) as key,
      count(*) filter (
        where o.status not in ('cancelled', 'refunded')
          and (p_de_la is null or o.created_at >= p_de_la)
          and (p_pana is null or o.created_at < p_pana)
      ) as valid_cnt,
      coalesce(sum(o.total) filter (
        where o.status not in ('cancelled', 'refunded')
          and (p_de_la is null or o.created_at >= p_de_la)
          and (p_pana is null or o.created_at < p_pana)
      ), 0) as value,
      coalesce(sum(o.total) filter (
        where public.comanda_incasata(o.status, o.payment_status, o.payment_method)
          and (p_de_la is null or o.created_at >= p_de_la)
          and (p_pana is null or o.created_at < p_pana)
      ), 0) as collected
    from public.orders o
    where o.business_id = bid
    group by 1
  ),
  toti as (
    select o.key, o.valid_cnt, o.value, o.collected, true as cumparator from ord o
    union all
    select c.key, 0::bigint, 0::numeric, 0::numeric, false
    from public.customers c
    where c.business_id = bid
      and not exists (select 1 from ord o2 where o2.key = c.key)
  )
  select
    count(*)::bigint,
    (count(*) filter (where cumparator and valid_cnt > 0))::bigint,
    (count(*) filter (where not cumparator))::bigint,
    (count(*) filter (where valid_cnt > 1))::bigint,
    case when count(*) filter (where cumparator and valid_cnt > 0) > 0
         then round(100.0 * count(*) filter (where valid_cnt > 1)
                    / count(*) filter (where cumparator and valid_cnt > 0))::integer
         else 0 end,
    round(coalesce(sum(value), 0), 2),
    round(coalesce(sum(collected), 0), 2),
    case when count(*) filter (where cumparator and valid_cnt > 0) > 0
         then round(coalesce(sum(value), 0) / count(*) filter (where cumparator and valid_cnt > 0), 2)
         else 0 end
  from toti
$function$
;

CREATE OR REPLACE FUNCTION public.decrement_stock(p_product_id uuid, p_quantity integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE products
  SET stock_quantity = GREATEST(0, stock_quantity - p_quantity)
  WHERE id = p_product_id
    AND track_inventory = true
    AND stock_quantity IS NOT NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.decrement_stock_batch(p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  item jsonb;
BEGIN
  FOR item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    UPDATE products
    SET stock_quantity = GREATEST(0, stock_quantity - (item->>'quantity')::int)
    WHERE id = (item->>'product_id')::uuid
      AND track_inventory = true
      AND stock_quantity IS NOT NULL;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.decrement_variant_stock_batch(p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  item    jsonb;
  v_pid   uuid;
  v_titlu text;
  v_cerut int;
  v_idx   int;
  v_stoc  int;
  v_tip   text;
  v_nou   int;
begin
  for item in select * from jsonb_array_elements(p_items)
  loop
    v_pid   := (item->>'product_id')::uuid;
    v_titlu := item->>'variant_title';
    v_cerut := greatest(0, coalesce((item->>'quantity')::int, 0));
    if v_pid is null or v_titlu is null or v_cerut = 0 then
      continue;
    end if;

    perform 1 from products where id = v_pid for update;

    v_idx := null;
    select t.idx,
           floor((t.c->>'stock_quantity')::numeric)::int,
           jsonb_typeof(t.c->'stock_quantity')
      into v_idx, v_stoc, v_tip
    from products p,
         lateral jsonb_array_elements(p.page_sections->'variants'->'combinations')
                 with ordinality as t(c, idx)
    where p.id = v_pid
      and t.c->>'title' = v_titlu
      and (t.c->>'enabled')::boolean is true
      and (t.c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
    order by t.idx
    limit 1;

    if v_idx is null then
      continue;
    end if;

    v_nou := greatest(0, v_stoc - v_cerut);

    update products p
    set page_sections = jsonb_set(
          p.page_sections,
          array['variants', 'combinations', (v_idx - 1)::text, 'stock_quantity'],
          case when v_tip = 'string' then to_jsonb(v_nou::text) else to_jsonb(v_nou) end
        )
    where p.id = v_pid;
  end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.discount_customer_key(customer_phone text, customer_email text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  select coalesce(
    nullif(public.normalize_phone(customer_phone), ''),
    case when nullif(lower(trim(coalesce(customer_email, ''))), '') is not null
         then 'email:' || lower(trim(customer_email)) end
  )
$function$
;

CREATE OR REPLACE FUNCTION public.discount_orders_fara_legatura(bid uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)
  from public.orders o
  where o.business_id = bid
    and nullif(btrim(o.discount_code), '') is not null
    and o.discount_id is null
$function$
;

CREATE OR REPLACE FUNCTION public.discount_state(p_is_active boolean, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_max_uses integer, p_uses_count integer)
 RETURNS text
 LANGUAGE sql
 STABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when not p_is_active then 'oprit'
    when p_expires_at is not null and p_expires_at < now() then 'expirat'
    when p_max_uses is not null and p_uses_count >= p_max_uses then 'epuizat'
    when p_starts_at is not null and p_starts_at > now() then 'programat'
    else 'activ'
  end
$function$
;

CREATE OR REPLACE FUNCTION public.discount_state_counts(bid uuid, search text DEFAULT NULL::text)
 RETURNS TABLE(stare text, cate bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with cautat as (
    select replace(replace(replace(coalesce(search, ''), '\', '\\'), '%', '\%'), '_', '\_') as q
  )
  select public.discount_state(d.is_active, d.starts_at, d.expires_at, d.max_uses, d.uses_count) as stare,
         count(*) as cate
  from public.discounts d cross join cautat c
  where d.business_id = bid and (c.q = '' or d.code ilike '%' || c.q || '%' escape '\')
    and (d.generat_de is null or c.q <> '')
  group by 1
$function$
;

CREATE OR REPLACE FUNCTION public.discount_stats(bid uuid)
 RETURNS TABLE(discount_id uuid, comenzi_total bigint, comenzi_valide bigint, comenzi_cazute bigint, bani_dati numeric, vanzari numeric, comenzi_cu_transport_oferit bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    d.id,
    count(o.id),
    count(o.id) filter (where o.status not in ('cancelled', 'refunded')),
    count(o.id) filter (where o.status in ('cancelled', 'refunded')),
    round(coalesce(sum(o.discount_amount) filter (
      where o.status not in ('cancelled', 'refunded')), 0), 2),
    round(coalesce(sum(o.total) filter (
      where o.status not in ('cancelled', 'refunded')), 0), 2),
    -- ⚠⚠ NUMAI la codurile de transport gratuit: numarata fara `d.type`, cifra
    -- prindea ORICE comanda cu transport zero (prag de magazin, ridicare
    -- personala) — masurat pe demo, 26 din 31 erau ale altor feluri de coduri.
    count(o.id) filter (
      where o.status not in ('cancelled', 'refunded')
        and d.type = 'free_shipping'
        and coalesce(o.shipping_cost, 0) = 0)
  from public.discounts d
  left join public.orders o
    on o.discount_id = d.id and o.business_id = d.business_id
  where d.business_id = bid
  group by d.id
$function$
;

CREATE OR REPLACE FUNCTION public.discount_totaluri(bid uuid)
 RETURNS TABLE(coduri bigint, coduri_folosibile bigint, comenzi bigint, bani_dati numeric, vanzari numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*) filter (where d.generat_de is null),
    count(*) filter (where d.generat_de is null and public.discount_state(d.is_active, d.starts_at, d.expires_at, d.max_uses, d.uses_count) = 'activ'),
    coalesce(sum(coalesce(s.comenzi_valide, 0)), 0),
    round(coalesce(sum(coalesce(s.bani_dati, 0)), 0), 2),
    round(coalesce(sum(coalesce(s.vanzari, 0)), 0), 2)
  from public.discounts d
  left join public.discount_stats(bid) s on s.discount_id = d.id
  where d.business_id = bid
$function$
;

CREATE OR REPLACE FUNCTION public.discounts_page(bid uuid, search text DEFAULT NULL::text, p_stare text DEFAULT 'toate'::text, sort_key text DEFAULT 'noi'::text, page_limit integer DEFAULT 25, page_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, code text, type text, value numeric, min_order_amount numeric, max_uses integer, uses_count integer, is_active boolean, starts_at timestamp with time zone, expires_at timestamp with time zone, per_customer_limit integer, doar_prima_comanda boolean, restrangere jsonb, created_at timestamp with time zone, updated_at timestamp with time zone, stare text, comenzi_total bigint, comenzi_valide bigint, comenzi_cazute bigint, bani_dati numeric, vanzari numeric, comenzi_cu_transport_oferit bigint, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with cautat as (
    -- ⚠ `%` si `_` sunt metacaractere in `like`: fara escapare, cine scrie `%`
    -- primeste toate codurile, iar cautarea minte tocmai cand pare ca merge.
    select replace(replace(replace(coalesce(search, ''), '\', '\\'), '%', '\%'), '_', '\_') as q
  ),
  randuri as (
    select d.*,
      public.discount_state(d.is_active, d.starts_at, d.expires_at, d.max_uses, d.uses_count) as stare,
      coalesce(s.comenzi_total, 0) as st_total,
      coalesce(s.comenzi_valide, 0) as st_valide,
      coalesce(s.comenzi_cazute, 0) as st_cazute,
      coalesce(s.bani_dati, 0) as st_bani,
      coalesce(s.vanzari, 0) as st_vanzari,
      coalesce(s.comenzi_cu_transport_oferit, 0) as st_transport
    from public.discounts d
    left join public.discount_stats(bid) s on s.discount_id = d.id
    cross join cautat c
    where d.business_id = bid
      and (c.q = '' or d.code ilike '%' || c.q || '%' escape '\')
      -- ⚠ Codurile generate de theMarketer (mii, unul pe om) numai la cautare. Vezi `generat_de`.
      and (d.generat_de is null or c.q <> '')
  ),
  filtrate as (
    select r.* from randuri r
    where coalesce(p_stare, 'toate') = 'toate' or r.stare = p_stare
  )
  select f.id, f.code, f.type, f.value, f.min_order_amount, f.max_uses, f.uses_count,
    f.is_active, f.starts_at, f.expires_at,
    f.per_customer_limit, f.doar_prima_comanda, f.restrangere,
    f.created_at, f.updated_at, f.stare,
    f.st_total, f.st_valide, f.st_cazute, f.st_bani, f.st_vanzari, f.st_transport,
    count(*) over () as total_count
  from filtrate f
  order by
    -- ⚠ Asezarea ROMANEASCA a casei, cu numere: „VARA2" inaintea lui „VARA10".
    case when sort_key = 'alfabetic' then f.code collate public.ro_numeric end asc nulls last,
    case when sort_key = 'folosite' then f.st_valide end desc nulls last,
    case when sort_key = 'costisitoare' then f.st_bani end desc nulls last,
    f.created_at desc
  limit greatest(1, least(coalesce(page_limit, 25), 100))
  offset greatest(0, coalesce(page_offset, 0))
$function$
;

CREATE OR REPLACE FUNCTION public.domeniu_pentru_proxy(p_domenii text[])
 RETURNS TABLE(slug text, custom_domain text, is_published boolean, nume text, logo_url text, culoare text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select b.slug, b.custom_domain, coalesce(b.is_published, false),
         coalesce(nullif(btrim(b.store_name), ''), b.business_name),
         b.logo_url, b.primary_color
    from public.businesses b
   where b.custom_domain = any (p_domenii[1:4])
     and b.custom_domain is not null;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_elibereaza_emiterea(p_business uuid, p_zavor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
begin
  if p_zavor is null then
    return;
  end if;
  update privat.store_settings
     set easysales_config = coalesce(easysales_config, '{}'::jsonb)
                              || jsonb_build_object('emitere_pana', null, 'emitere_id', null),
         updated_at = now()
   where business_id = p_business
     and coalesce(easysales_config ->> 'emitere_id', '') = p_zavor::text;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_fara_stoc(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then p
    when jsonb_typeof(p -> 'variants') = 'object' and jsonb_typeof(p -> 'variants' -> 'combinations') = 'array' then
      jsonb_set(p - 'stock_status' - 'low_stock_threshold', '{variants,combinations}',
        (select coalesce(jsonb_agg(case when jsonb_typeof(e.c) = 'object' then e.c - 'stock_quantity' else e.c end order by e.o), '[]'::jsonb)
           from jsonb_array_elements(p -> 'variants' -> 'combinations') with ordinality as e(c, o)))
    else p - 'stock_status' - 'low_stock_threshold'
  end
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_ia_emiterea(p_business uuid, p_versiune_vazuta bigint, p_lease_sec integer DEFAULT 30)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_id     uuid;
  v_cfg    jsonb;
  v_vers   bigint;
  v_pana   timestamptz;
  v_zavor  uuid;
begin
  select s.id, coalesce(s.easysales_config, '{}'::jsonb)
    into v_id, v_cfg
    from privat.store_settings s
   where s.business_id = p_business
   for update;
  if v_id is null then
    return null;
  end if;

  v_vers := case when coalesce(v_cfg ->> 'token_versiune', '') ~ '^\d{1,18}$'
                 then (v_cfg ->> 'token_versiune')::bigint else 0 end;
  if v_vers <> coalesce(p_versiune_vazuta, 0) then
    return null;
  end if;

  v_pana := case when coalesce(v_cfg ->> 'emitere_pana', '') ~ '^\d{4}-\d{2}-\d{2}'
                 then (v_cfg ->> 'emitere_pana')::timestamptz end;
  if v_pana is not null and v_pana > now() then
    return null;
  end if;

  v_zavor := gen_random_uuid();
  update privat.store_settings
     set easysales_config = coalesce(easysales_config, '{}'::jsonb) || jsonb_build_object(
           'emitere_pana', now() + make_interval(secs => greatest(5, least(coalesce(p_lease_sec, 30), 120))),
           'emitere_id', v_zavor,
           'emitere_incercata_la', now()),
         updated_at = now()
   where id = v_id;
  return v_zavor;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_marcheaza_categoria()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_b uuid;
begin
  if tg_op = 'DELETE' then
    v_b := old.business_id;
  else
    v_b := new.business_id;
  end if;
  if not exists (
    select 1 from privat.store_settings s
     where s.business_id = v_b
       and coalesce(s.easysales_config ->> 'catalog_activ', '') = 'true'
       and coalesce(s.easysales_config ->> 'connected', '') = 'true'
  ) then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.parent_id is not distinct from old.parent_id then
    return null;
  end if;
  begin
    perform public.easysales_pune_in_coada(v_b, 'categorie', '*', 5);
  exception when others then
    raise warning 'easysales_marcheaza_categoria: %', sqlerrm;
  end;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_marcheaza_comanda()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_st      jsonb;
  v_ramburs boolean;
  v_id      uuid;
  v_stare   text;
  v_anulata timestamptz;
begin
  v_st := case when jsonb_typeof(new.order_source) = 'object' then new.order_source -> 'easysales' end;
  if v_st is null or jsonb_typeof(v_st) <> 'object' or coalesce(v_st ->> 'stapan', '') <> 'easysales' then
    return null;
  end if;
  v_ramburs := coalesce(nullif(lower(btrim(new.payment_method)), ''), 'cash_on_delivery') in ('cash_on_delivery', 'ramburs');

  if tg_op = 'INSERT' then
    insert into public.easysales_comenzi (business_id, order_id, order_uuid, directie, es_order_id, stare)
    values (
      new.business_id, new.id, new.id, 'iesire', nextval('public.easysales_id_seq')::text,
      case
        when new.status = 'cancelled' then 'anulata_inainte'
        when not v_ramburs and coalesce(new.payment_status, '') <> 'paid' then 'asteapta_plata'
        else 'de_trimis'
      end
    )
    on conflict do nothing;
    if new.status <> 'cancelled' and (v_ramburs or new.payment_status = 'paid') then
      perform public.easysales_pune_in_coada(new.business_id, 'comanda_trimite', new.id::text, 1);
    end if;
    return null;
  end if;

  select x.id, x.stare, x.es_anulata_la into v_id, v_stare, v_anulata
    from public.easysales_comenzi x
   where x.order_uuid = new.id and x.directie = 'iesire';
  if v_id is null then
    return null;
  end if;

  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' and v_stare = 'asteapta_plata'
     and new.status <> 'cancelled' then
    update public.easysales_comenzi set stare = 'de_trimis' where id = v_id;
    perform public.easysales_pune_in_coada(new.business_id, 'comanda_trimite', new.id::text, 1);
  end if;

  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    if v_stare in ('asteapta_plata', 'de_trimis') then
      update public.easysales_comenzi set stare = 'anulata_inainte' where id = v_id;
    elsif v_stare in ('trimisa', 'necunoscuta') and v_anulata is null then
      perform public.easysales_pune_in_coada(new.business_id, 'comanda_anuleaza', new.id::text, 1);
    end if;
  end if;
  return null;
exception when others then
  raise warning 'easysales_marcheaza_comanda: %', sqlerrm;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_marcheaza_produsul()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_b   uuid;
  v_id  uuid;
  v_ops text[] := array[]::text[];
begin
  if tg_op = 'DELETE' then
    v_b := old.business_id;
    v_id := old.id;
  else
    v_b := new.business_id;
    v_id := new.id;
  end if;

  if not exists (
    select 1 from privat.store_settings s
     where s.business_id = v_b
       and coalesce(s.easysales_config ->> 'catalog_activ', '') = 'true'
       and coalesce(s.easysales_config ->> 'connected', '') = 'true'
  ) then
    return null;
  end if;

  begin
    if tg_op = 'DELETE' then
      v_ops := array['articol_sterge'];
    elsif tg_op = 'INSERT' then
      -- Primul Save poarta si pretul, si stocul [A: `sale_price`, `stock` obligatorii].
      v_ops := array['articol_continut'];
    else
      if new.price is distinct from old.price
         or new.compare_at_price is distinct from old.compare_at_price
         or public.easysales_variante_pe(new.page_sections, array['title', 'price', 'compare_at_price'])
            is distinct from public.easysales_variante_pe(old.page_sections, array['title', 'price', 'compare_at_price']) then
        v_ops := v_ops || 'articol_pret'::text;
      end if;
      if new.stock_quantity is distinct from old.stock_quantity
         or new.track_inventory is distinct from old.track_inventory
         or new.is_active is distinct from old.is_active
         or (new.page_sections -> 'stock_status') is distinct from (old.page_sections -> 'stock_status')
         or public.easysales_variante_pe(new.page_sections, array['title', 'stock_quantity'])
            is distinct from public.easysales_variante_pe(old.page_sections, array['title', 'stock_quantity']) then
        v_ops := v_ops || 'articol_stoc'::text;
      end if;
      if new.name is distinct from old.name
         or new.description is distinct from old.description
         or new.images is distinct from old.images
         or new.category is distinct from old.category
         or new.sku is distinct from old.sku
         or new.weight_grams is distinct from old.weight_grams
         or new.slug is distinct from old.slug
         or new.is_bundle is distinct from old.is_bundle
         or new.is_active is distinct from old.is_active
         or new.track_inventory is distinct from old.track_inventory
         or public.easysales_fara_stoc(new.page_sections) is distinct from public.easysales_fara_stoc(old.page_sections) then
        v_ops := v_ops || 'articol_continut'::text;
      end if;
    end if;

    if cardinality(v_ops) > 0 then
      insert into public.easysales_sync_queue as q (business_id, op, cheie, prioritate)
      select v_b, o.op, v_id::text,
             (case o.op when 'articol_stoc' then 3 when 'articol_pret' then 4 when 'articol_sterge' then 6 else 5 end)::smallint
        from unnest(v_ops) as o(op)
      on conflict (business_id, op, cheie) do update
         set abandonat_la = null,
             incercari = 0,
             pauze = 0,
             next_retry_at = null,
             ultima_eroare = null,
             prioritate = least(q.prioritate, excluded.prioritate);
    end if;
  exception when others then
    raise warning 'easysales_marcheaza_produsul (%): %', v_id, sqlerrm;
  end;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_plasa_legaturilor(p_business uuid, p_limita integer DEFAULT 50)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r         record;
  n         integer := 0;
  v_ramburs boolean;
begin
  for r in
    select o.id, o.business_id, o.status, o.payment_status, o.payment_method
      from public.orders o
     where o.business_id = p_business
       and o.created_at < now() - interval '5 minutes'
       and o.created_at > now() - interval '30 days'
       and jsonb_typeof(o.order_source -> 'easysales') = 'object'
       and coalesce(o.order_source -> 'easysales' ->> 'stapan', '') = 'easysales'
       and not exists (
         select 1 from public.easysales_comenzi x where x.order_uuid = o.id and x.directie = 'iesire'
       )
     order by o.created_at
     limit greatest(1, least(coalesce(p_limita, 50), 500))
  loop
    v_ramburs := coalesce(nullif(lower(btrim(r.payment_method)), ''), 'cash_on_delivery') in ('cash_on_delivery', 'ramburs');
    insert into public.easysales_comenzi (business_id, order_id, order_uuid, directie, es_order_id, stare)
    values (
      r.business_id, r.id, r.id, 'iesire', nextval('public.easysales_id_seq')::text,
      case
        when r.status in ('cancelled', 'refunded') then 'anulata_inainte'
        when not v_ramburs and coalesce(r.payment_status, '') <> 'paid' then 'asteapta_plata'
        else 'de_trimis'
      end
    )
    on conflict do nothing;
    if found then
      n := n + 1;
      if r.status not in ('cancelled', 'refunded') and (v_ramburs or r.payment_status = 'paid') then
        perform public.easysales_pune_in_coada(r.business_id, 'comanda_trimite', r.id::text, 1);
      end if;
    end if;
  end loop;
  return n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_pune_catalogul_in_coada(p_business uuid, p_ops text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_n integer := 0;
  v_k integer;
  v_op text;
begin
  if p_business is null then
    raise exception 'easysales_pune_catalogul_in_coada: magazinul e obligatoriu';
  end if;
  foreach v_op in array coalesce(p_ops, array[]::text[]) loop
    if v_op not in ('articol_continut', 'articol_pret', 'articol_stoc') then
      raise exception 'easysales_pune_catalogul_in_coada: operatie nepermisa %', v_op;
    end if;
    insert into public.easysales_sync_queue as q (business_id, op, cheie, prioritate)
    select p_business, v_op, p.id::text, 7::smallint
      from public.products p
     where p.business_id = p_business
    on conflict (business_id, op, cheie) do update
       set abandonat_la = null,
           incercari = 0,
           pauze = 0,
           next_retry_at = null,
           ultima_eroare = null,
           prioritate = least(q.prioritate, excluded.prioritate);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
  end loop;
  return v_n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_pune_in_coada(p_business uuid, p_op text, p_cheie text, p_prioritate integer DEFAULT 5)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_business is null or p_op is null or coalesce(p_cheie, '') = '' then
    raise exception 'easysales_pune_in_coada: magazin, operatie si cheie sunt obligatorii';
  end if;
  insert into public.easysales_sync_queue as q (business_id, op, cheie, prioritate)
  values (p_business, p_op, p_cheie, greatest(1, least(coalesce(p_prioritate, 5), 9))::smallint)
  on conflict (business_id, op, cheie) do update
     set abandonat_la = null,
         incercari = 0,
         pauze = 0,
         next_retry_at = null,
         ultima_eroare = null,
         prioritate = least(q.prioritate, excluded.prioritate);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_revendica_catalogul(p_business uuid, p_ops text[], p_limita integer DEFAULT 100, p_lease interval DEFAULT '00:05:00'::interval)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_business is null or p_ops is null or cardinality(p_ops) = 0 then
    return;
  end if;
  return query
    with alese as materialized (
      select c.id from public.easysales_sync_queue c
       where c.business_id = p_business
         and c.op = any (p_ops)
         and (c.revendicat_pana is null or c.revendicat_pana < now())
         and (c.next_retry_at is null or c.next_retry_at <= now())
         and c.abandonat_la is null
       order by c.prioritate, c.created_at
       limit greatest(1, least(coalesce(p_limita, 100), 500))
       for update skip locked)
    update public.easysales_sync_queue q
       set revendicat_pana = now() + p_lease
      from alese a
     where q.id = a.id
    returning to_jsonb(q.*);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_schimba_stapanul(p_business uuid, p_order uuid, p_stapan text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  n integer;
begin
  if p_stapan is null or p_stapan not in ('easysales', 'edinio') then
    raise exception 'easysales_schimba_stapanul: stapan invalid %', p_stapan;
  end if;
  update public.orders
     set order_source = jsonb_set(
           coalesce(order_source, '{}'::jsonb), '{easysales}',
           coalesce(order_source -> 'easysales', '{}'::jsonb)
             || jsonb_build_object('stapan', p_stapan, 'factura', p_stapan, 'awb', p_stapan),
           true)
   where id = p_order and business_id = p_business
     and jsonb_typeof(order_source -> 'easysales') = 'object';
  get diagnostics n = row_count;
  if n = 0 then
    return false;
  end if;
  update public.easysales_comenzi
     set stapan = p_stapan,
         stare = case when p_stapan = 'edinio' and stare in ('asteapta_plata', 'de_trimis', 'refuzata', 'respinsa_local', 'blocata_plafon', 'abandonata')
                      then 'preluata_edinio' else stare end
   where order_uuid = p_order and business_id = p_business and directie = 'iesire';
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_scrie_tokenul(p_business uuid, p_zavor uuid, p_patch jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_id   uuid;
  v_cfg  jsonb;
  v_vers bigint;
begin
  if p_zavor is null or p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    return false;
  end if;

  select s.id, coalesce(s.easysales_config, '{}'::jsonb)
    into v_id, v_cfg
    from privat.store_settings s
   where s.business_id = p_business
   for update;
  if v_id is null or coalesce(v_cfg ->> 'emitere_id', '') <> p_zavor::text then
    return false;
  end if;

  v_vers := case when coalesce(v_cfg ->> 'token_versiune', '') ~ '^\d{1,18}$'
                 then (v_cfg ->> 'token_versiune')::bigint else 0 end;

  -- ⚠ `jsonb_merge_config` ia si ea `for update` pe acelasi rand: in aceeasi tranzactie, lacatul
  -- e deja al nostru, deci nu asteapta.
  perform public.jsonb_merge_config(
    p_business, 'easysales_config',
    (p_patch - 'token_versiune' - 'emitere_pana' - 'emitere_id')
      || jsonb_build_object('token_versiune', v_vers + 1, 'emitere_pana', null, 'emitere_id', null)
  );
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_se_stampileaza(p_business uuid, p_order_source jsonb, p_shipping jsonb, p_items jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_cfg    jsonb;
  v_moneda text;
  v_sa     jsonb;
  v_curier text;
  v_fel    text;
  v_tara   text;
begin
  if jsonb_typeof(p_order_source -> 'marketplace') = 'string'
     and btrim(p_order_source ->> 'marketplace') <> '' then
    return false;
  end if;

  select s.easysales_config, s.currency into v_cfg, v_moneda
    from privat.store_settings s
   where s.business_id = p_business;
  if not found then
    return false;
  end if;
  if coalesce(v_cfg ->> 'connected', '') <> 'true' or coalesce(v_cfg ->> 'comenzi_active', '') <> 'true' then
    return false;
  end if;
  if upper(btrim(coalesce(v_moneda, 'RON'))) <> 'RON' then
    return false;
  end if;

  v_sa := case when jsonb_typeof(p_shipping) = 'object' then p_shipping else '{}'::jsonb end;
  v_curier := lower(btrim(coalesce(v_sa ->> 'courier', '')));
  v_fel := lower(btrim(coalesce(v_sa ->> 'delivery_type', '')));
  v_tara := upper(btrim(coalesce(v_sa ->> 'country', '')));
  if v_curier = '' or v_curier in ('pickup', 'own') then
    return false;
  end if;
  if v_fel = 'locker' then
    return false;
  end if;
  if v_tara not in ('', 'RO', 'ROU', 'ROMANIA', 'ROMÂNIA') then
    return false;
  end if;

  if exists (
    select 1
      from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) li(linie)
     cross join lateral jsonb_each(case when jsonb_typeof(li.linie -> 'customization') = 'object'
                                        then li.linie -> 'customization' else '{}'::jsonb end) e(cheie, intrare)
     where jsonb_typeof(e.intrare) = 'object'
       and (coalesce(e.intrare ->> 'type', '') in ('image', 'fisier')
            or jsonb_typeof(e.intrare -> 'value') = 'array'
            or coalesce(e.intrare ->> 'value', '') ~* '^(https?://|products/customizations/)')
  ) then
    return false;
  end if;
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_stampileaza_comanda()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
begin
  if new.order_source is not null and jsonb_typeof(new.order_source) = 'object' and new.order_source ? 'easysales' then
    new.order_source := new.order_source - 'easysales';
  end if;

  if public.easysales_se_stampileaza(new.business_id, new.order_source, new.shipping_address, new.items) then
    new.order_source := coalesce(case when jsonb_typeof(new.order_source) = 'object' then new.order_source end, '{}'::jsonb)
      || jsonb_build_object('easysales', jsonb_build_object(
           'stapan', 'easysales', 'factura', 'easysales', 'awb', 'easysales', 'v', 1));
  end if;
  return new;
exception when others then
  raise warning 'easysales_stampileaza_comanda: %', sqlerrm;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_stampileaza_existenta(p_business uuid, p_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  o         record;
  v_ramburs boolean;
begin
  select x.id, x.business_id, x.status, x.payment_status, x.payment_method, x.order_source, x.shipping_address, x.items
    into o
    from public.orders x
   where x.id = p_order and x.business_id = p_business
     for update;
  if not found then
    return 'negasita';
  end if;
  if o.status not in ('pending', 'confirmed', 'processing') then
    return 'stare';
  end if;
  if jsonb_typeof(o.order_source) = 'object' and o.order_source ? 'easysales' then
    return 'deja';
  end if;
  if not public.easysales_se_stampileaza(o.business_id, o.order_source, o.shipping_address, o.items) then
    return 'neeligibila';
  end if;

  update public.orders
     set order_source = jsonb_set(coalesce(case when jsonb_typeof(order_source) = 'object' then order_source end, '{}'::jsonb), '{easysales}',
           jsonb_build_object('stapan', 'easysales', 'factura', 'easysales', 'awb', 'easysales', 'v', 1), true)
   where id = o.id;

  v_ramburs := coalesce(nullif(lower(btrim(o.payment_method)), ''), 'cash_on_delivery') in ('cash_on_delivery', 'ramburs');
  insert into public.easysales_comenzi (business_id, order_id, order_uuid, directie, es_order_id, stare)
  values (
    o.business_id, o.id, o.id, 'iesire', nextval('public.easysales_id_seq')::text,
    case when not v_ramburs and coalesce(o.payment_status, '') <> 'paid' then 'asteapta_plata' else 'de_trimis' end
  )
  on conflict do nothing;
  if v_ramburs or o.payment_status = 'paid' then
    perform public.easysales_pune_in_coada(o.business_id, 'comanda_trimite', o.id::text, 1);
  end if;
  return 'stampilata';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.easysales_variante_pe(p jsonb, p_chei text[])
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(
           case when jsonb_typeof(e.c) = 'object'
                then (select coalesce(jsonb_object_agg(k.k, e.c -> k.k), '{}'::jsonb)
                        from unnest(p_chei) as k(k) where e.c ? k.k)
                else e.c end
           order by e.o), '[]'::jsonb)
    from jsonb_array_elements(
           case when jsonb_typeof(p) = 'object' and jsonb_typeof(p -> 'variants') = 'object'
                     and jsonb_typeof(p -> 'variants' -> 'combinations') = 'array'
                then p -> 'variants' -> 'combinations' else '[]'::jsonb end
         ) with ordinality as e(c, o)
$function$
;

CREATE OR REPLACE FUNCTION public.edinio_revendica_conversii(limita integer)
 RETURNS TABLE(id uuid, destinatie text, nume_eveniment text, event_id text, sarcina jsonb, incercari integer, next_retry_at timestamp with time zone, trimis_la timestamp with time zone, ultima_eroare text, abandonat_la timestamp with time zone, creat_la timestamp with time zone, vizitator text)
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.edinio_conversion_outbox o
     -- ⚠ ARENDA DE UN MINUT, nu o incuietoare: daca rularea moare la jumatate, randul se
     -- elibereaza singur. O incuietoare ar trebui desfacuta de cineva, iar cine moare nu desface.
     -- `ARENDA_MS` din `coada-conversii.ts` e chiar minutul asta, citit de acolo.
     set next_retry_at = now() + interval '1 minute'
   where o.id in (
     select c.id
       from public.edinio_conversion_outbox c
      where c.trimis_la is null
        and c.abandonat_la is null
        and c.next_retry_at <= now()
      order by c.next_retry_at asc
      limit greatest(1, least(limita, 500))
      -- ⚠ `skip locked` e mai tare decat serializarea scrierilor: a doua rulare SARE peste
      -- randurile incuiate, in loc sa astepte dupa ele.
      for update skip locked
   )
  returning
    o.id, o.destinatie, o.nume_eveniment, o.event_id, o.sarcina, o.incercari,
    o.next_retry_at, o.trimis_la, o.ultima_eroare, o.abandonat_la, o.creat_la, o.vizitator;
$function$
;

CREATE OR REPLACE FUNCTION public.editeaza_comanda_atomic(p_order_id uuid, p_business_id uuid, p_patch jsonb, p_produse jsonb, p_variante jsonb, p_status_asteptat text DEFAULT NULL::text, p_produse_minus jsonb DEFAULT '[]'::jsonb, p_variante_minus jsonb DEFAULT '[]'::jsonb, p_produse_necesar jsonb DEFAULT '[]'::jsonb, p_variante_necesar jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_biz      uuid;
  v_rez      jsonb;
  v_status   text;
  v_eliberat timestamptz;
  v_calc     jsonb;
  v_nou      jsonb;
  v_misca    boolean;
begin
  select business_id, stoc_rezervat, status, stoc_eliberat_la
    into v_biz, v_rez, v_status, v_eliberat
    from public.orders where id = p_order_id for update;
  if not found then return jsonb_build_object('gasit', false); end if;
  -- Limita de magazin, ca la celelalte: actiunile de server se pot chema cu orice
  -- argumente, printr-un POST direct.
  if p_business_id is not null and v_biz is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;

  /*
   * === STATUSUL SE VERIFICA SUB LACAT ===
   *
   * Comerciantul citeste comanda, ii vede statusul, rezerva stocul pentru liniile
   * noi - si abia apoi ajunge aici. Intre citire si scriere, altcineva (panoul,
   * un lot, un webhook de marketplace) poate ANULA comanda si elibera stocul ei.
   * Fara verificarea de aici, editarea se aplica peste o comanda deja anulata si
   * ii adauga stoc rezervat proaspat - pe care anularea, deja intamplata, nu-l mai
   * elibereaza niciodata.
   */
  if p_status_asteptat is not null and v_status is distinct from p_status_asteptat then
    return jsonb_build_object('gasit', false, 'motiv', 'status schimbat',
                              'status_curent', v_status, 'asteptat', p_status_asteptat);
  end if;

  v_misca := jsonb_array_length(coalesce(p_produse,        '[]'::jsonb)) > 0
          or jsonb_array_length(coalesce(p_variante,       '[]'::jsonb)) > 0
          or jsonb_array_length(coalesce(p_produse_minus,  '[]'::jsonb)) > 0
          or jsonb_array_length(coalesce(p_variante_minus, '[]'::jsonb)) > 0;

  /*
   * === STOCUL DEJA ELIBERAT NU SE MAI MISCA ===
   *
   * `stoc_eliberat_la` inseamna ca marfa comenzii s-a intors deja pe raft -
   * comanda e anulata, rambursata, sau doar cu `payment_status = 'refunded'`
   * (`aplica_tranzitia_comenzii` elibereaza si pe drumul asta, fara sa schimbe
   * statusul). Ultimul caz TRECE de garda din aplicatie, care se uita doar la
   * status.
   *
   * Peste o comanda in starea asta, o adaugare ar scadea stoc pe care anularea
   * l-a dat deja inapoi, iar o scoatere ar da inapoi bucati intoarse o data.
   * Datele clientului se pot corecta oricand; marfa, nu.
   */
  if v_eliberat is not null and v_misca then
    return jsonb_build_object('gasit', false, 'motiv', 'stoc eliberat');
  end if;

  /*
   * Comanda dinainte de coloana (`stoc_rezervat is null`) ramane NULL.
   *
   * Nu se stie ce a consumat, deci nu se poate nici da inapoi, nici scrie acum
   * doar liniile atinse: scrisa asa, ar arata ca si cum atat ar fi consumat, iar
   * `elibereaza_stoc_comanda` ar raporta „eliberat" dupa ce ar da inapoi o farama.
   * Apelantul afla din `stoc_cunoscut` si spune omului sa corecteze de mana.
   */
  if v_rez is null then
    v_nou  := null;
    v_calc := jsonb_build_object('produse', '[]'::jsonb, 'variante', '[]'::jsonb);
  else
    v_calc := public.scade_din_rezervat(v_rez, p_produse_minus, p_variante_minus,
                                        p_produse_necesar, p_variante_necesar);
    v_nou  := jsonb_build_object(
      'produse',  coalesce(v_calc->'rezervat'->'produse',  '[]'::jsonb) || coalesce(p_produse,  '[]'::jsonb),
      'variante', coalesce(v_calc->'rezervat'->'variante', '[]'::jsonb) || coalesce(p_variante, '[]'::jsonb));
  end if;

  update public.orders set
    customer_name    = coalesce(p_patch->>'customer_name', customer_name),
    customer_phone   = coalesce(p_patch->>'customer_phone', customer_phone),
    customer_email   = case when p_patch ? 'customer_email' then nullif(p_patch->>'customer_email','') else customer_email end,
    shipping_address = coalesce(p_patch->'shipping_address', shipping_address),
    items            = coalesce(p_patch->'items', items),
    subtotal         = coalesce((p_patch->>'subtotal')::numeric, subtotal),
    -- Reducerea de pe comanda.
    --
    -- ⚠ LIPSEA DIN LISTA fiindca pana pe 25.11.2026 editarea nu o schimba: cuponul ramanea cel
    -- convenit la plasare. De cand comerciantul poate da o reducere de mana din „Editeaza
    -- comanda” (si poate scadea TVA-ul printr-o reducere), ea se scrie in ACEEASI instructiune
    -- cu totalul: scrisa separat, o cadere intre cele doua ar lasa un total care nu se mai
    -- explica din randurile comenzii, iar facturarea ar refuza documentul.
    --
    -- ⚠ Se trimite NUMAI cand comerciantul chiar a schimbat-o; altfel `coalesce` pastreaza ce
    -- era. Pe comenzile de MARKETPLACE nu se trimite niciodata: banii lor sunt o fotografie.
    discount_amount  = coalesce((p_patch->>'discount_amount')::numeric, discount_amount),
    shipping_cost    = coalesce((p_patch->>'shipping_cost')::numeric, shipping_cost),
    cod_fee_amount   = coalesce((p_patch->>'cod_fee_amount')::numeric, cod_fee_amount),
    vat_amount       = coalesce((p_patch->>'vat_amount')::numeric, vat_amount),
    vat_rate         = coalesce((p_patch->>'vat_rate')::numeric, vat_rate),
    -- Regimul de pret al comenzii.
    --
    -- ⚠ LIPSEA DIN LISTA, iar aplicatia il trimitea in `p_patch`: o scriere care nu scria.
    -- Conteaza pe comanda din magazin plasata cand preturile erau FARA TVA si editata dupa
    -- ce comerciantul a trecut magazinul pe preturi CU TVA: totalul se resocoteste brut,
    -- iar semnul ar fi ramas „net”, si atunci facturarea refuza documentul.
    --
    -- ⚠ Pe comenzile de MARKETPLACE nu se trimite deloc, si atunci `coalesce` pastreaza ce
    -- era: banii lor sunt o fotografie. Vezi `updateOrderDetails`.
    prices_include_vat = coalesce((p_patch->>'prices_include_vat')::boolean, prices_include_vat),
    total            = coalesce((p_patch->>'total')::numeric, total),
    updated_at       = now(),
    stoc_rezervat    = v_nou
  where id = p_order_id;

  /*
   * Darea inapoi, in ACEEASI tranzactie cu scrierea de mai sus.
   *
   * Produsele intai, variantele dupa - ordinea impusa de declansatorul care pune
   * `stock_quantity` = suma combinatiilor. Vezi antetul lui
   * `2026-08-17-eliberare-stoc-comanda.sql`.
   */
  perform public.elibereaza_stoc_complet(v_calc->'produse', v_calc->'variante');

  return jsonb_build_object(
    'gasit', true,
    'stoc_cunoscut', v_rez is not null,
    'eliberat', jsonb_build_object('produse', v_calc->'produse', 'variante', v_calc->'variante'));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.elibereaza_stoc_batch(p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r record;
begin
  for r in
    select (i->>'product_id')::uuid as pid,
           sum(greatest(0, coalesce((i->>'quantity')::int, 0)))::int as qty
    from jsonb_array_elements(p_items) i
    where i->>'product_id' is not null
    group by 1
    having sum(greatest(0, coalesce((i->>'quantity')::int, 0))) > 0
    order by 1
  loop
    update products
    set stock_quantity = stock_quantity + r.qty
    where id = r.pid
      and track_inventory = true
      and stock_quantity is not null;
  end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.elibereaza_stoc_comanda(p_order_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rez jsonb;
  v_are boolean;
begin
  select stoc_rezervat is not null into v_are from public.orders where id = p_order_id;
  if v_are is null then return 'nimic'; end if;
  if not v_are then return 'necunoscut'; end if;

  update public.orders
     set stoc_eliberat_la = now()
   where id = p_order_id
     and stoc_eliberat_la is null
  returning stoc_rezervat into v_rez;

  if v_rez is null then return 'nimic'; end if;

  perform public.elibereaza_stoc_batch(coalesce(v_rez->'produse', '[]'::jsonb));
  perform public.restaureaza_variante_batch(coalesce(v_rez->'variante', '[]'::jsonb));

  return 'eliberat';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.elibereaza_stoc_complet(p_produse jsonb, p_variante jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform public.elibereaza_stoc_batch(coalesce(p_produse, '[]'::jsonb));
  perform public.restaureaza_variante_batch(coalesce(p_variante, '[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.emag_awburi_de_urmarit(p_business_id uuid, p_limita integer DEFAULT 10)
 RETURNS TABLE(id uuid, emag_id bigint, order_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select a.id, a.emag_id, a.order_id
    from public.emag_awb a
    join public.orders o on o.id = a.order_id
   where a.business_id = p_business_id
     and a.emag_id is not null
     and a.livrat_la is null
     -- ⚠ NUMAI AWB-UL DE TUR. `awb_type: 2` e ridicarea de la client.
     and coalesce(a.status->>'awb_type', '1') <> '2'
     and o.status in ('pending', 'confirmed', 'processing', 'shipped')
     -- ⚠ SI NU LA NESFARSIT: un AWB de acum trei luni nu mai ajunge „livrat".
     and a.created_at > now() - interval '60 days'
   order by a.verificat_la asc nulls first, a.created_at asc
   limit greatest(1, least(coalesce(p_limita, 10), 50));
$function$
;

CREATE OR REPLACE FUNCTION public.emag_comenzi_de_verificat_awb(p_business_id uuid, p_limita integer DEFAULT 10, p_de_la integer DEFAULT 0)
 RETURNS TABLE(id uuid, order_id uuid, emag_order_id bigint, order_type integer, awb_uploaded_number text, awb_uploaded_numbers text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select eo.id, eo.order_id, eo.emag_order_id, eo.order_type,
         eo.awb_uploaded_number, eo.awb_uploaded_numbers
    from public.emag_orders eo
    join public.orders o
      on o.id = eo.order_id and o.business_id = eo.business_id
   where eo.business_id = p_business_id
     and eo.order_id is not null
     and eo.order_status in (2, 3, 4)
     and (
       eo.awb_uploaded_at is null
       or o.updated_at > eo.awb_uploaded_at
     )
   order by o.updated_at asc
   offset greatest(0, p_de_la)
   limit greatest(1, least(coalesce(p_limita, 10), 100));
$function$
;

CREATE OR REPLACE FUNCTION public.emag_familie_noua()
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select nextval('public.emag_family_id_seq');
$function$
;

CREATE OR REPLACE FUNCTION public.emag_oferte_legate_stramb(p_business_id uuid, p_limita integer DEFAULT 200)
 RETURNS TABLE(id uuid, emag_id bigint, nume_emag text, nume_produs text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with n as (
    select o.id, o.emag_id, o.nume_emag, p.name as nume_produs,
           array(select w from unnest(string_to_array(
                   lower(regexp_replace(coalesce(o.nume_emag,''), '[^a-z0-9]+', ' ', 'gi')), ' ')) w
                  where length(w) >= 3) as a,
           array(select w from unnest(string_to_array(
                   lower(regexp_replace(coalesce(p.name,''), '[^a-z0-9]+', ' ', 'gi')), ' ')) w
                  where length(w) >= 3) as b
      from public.emag_offers o
      join public.products p on p.id = o.product_id
     where o.business_id = p_business_id
       and o.creat_de_edinio = false
       and o.auto_sync = true
       and coalesce(o.nume_emag, '') <> ''
       and coalesce(p.name, '') <> ''
  )
  select n.id, n.emag_id, n.nume_emag, n.nume_produs
    from n
   where cardinality(n.a) > 0 and cardinality(n.b) > 0 and not (n.a && n.b)
   order by n.emag_id
   limit greatest(1, least(coalesce(p_limita, 200), 1000));
$function$
;

CREATE OR REPLACE FUNCTION public.emag_produse_noi_nepublicate(p_business_id uuid, p_ore integer DEFAULT 24, p_limita integer DEFAULT 50, p_de_cand timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.id, p.created_at
    from public.products p
   -- ⚠ FARA „DE CAND", NIMIC. Marca se scrie la trecerea stins -> aprins a comutatorului
   -- „Publica automat". Lipsa ei nu se citeste ca „da": ar publica marfa in numele omului.
   where p_de_cand is not null
     and p.business_id = p_business_id
     and p.is_active
     -- ⚠ FEREASTRA E TOT ROSTUL: fara ea, un catalog vechi ar intra in publicare la prima
     -- aprindere a comutatorului. Pe 24.08.2026 o plasa care nu deosebea „n-a plecat
     -- niciodata" de „s-a pierdut o schimbare" a publicat singura 116 oferte.
     and p.created_at > now() - make_interval(hours => greatest(1, least(coalesce(p_ore, 24), 72)))
     -- ⚠ SI A DOUA TAIETURA: un produs facut INAINTE de aprindere n-a fost cerut de nimeni.
     and p.created_at > p_de_cand
     and not exists (
       select 1 from public.emag_offers e
        where e.business_id = p.business_id and e.product_id = p.id
     )
   order by p.created_at asc
   limit greatest(1, least(coalesce(p_limita, 50), 200));
$function$
;

CREATE OR REPLACE FUNCTION public.emag_ridica_sirurile(p_oferta bigint, p_familie bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_o bigint;
  v_f bigint;
begin
  select last_value into v_o from public.emag_offers_emag_id_seq;
  if p_oferta is not null and p_oferta >= v_o then
    perform setval('public.emag_offers_emag_id_seq', p_oferta + 1, false);
    v_o := p_oferta + 1;
  end if;

  select last_value into v_f from public.emag_family_id_seq;
  if p_familie is not null and p_familie >= v_f then
    perform setval('public.emag_family_id_seq', p_familie + 1, false);
    v_f := p_familie + 1;
  end if;

  return jsonb_build_object('oferta', v_o, 'familie', v_f);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.emag_stinge_propagarea(p_business_id uuid, p_ceruta_la text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_id     uuid;
  v_curent jsonb;
begin
  if p_business_id is null or coalesce(btrim(p_ceruta_la), '') = '' then
    return false;
  end if;

  select id, coalesce(emag_config, '{}'::jsonb)
    into v_id, v_curent
    from privat.store_settings
   where business_id = p_business_id
   for update;

  if v_id is null then
    return false;
  end if;

  if v_curent->>'propagare_ceruta_la' is distinct from p_ceruta_la then
    return false;
  end if;

  update privat.store_settings
     set emag_config = (v_curent - 'propagare_ceruta_la' - 'propagare_op')
                       || jsonb_build_object('propagare_facuta_la', p_ceruta_la),
         updated_at  = now()
   where id = v_id;

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.email_marketing_pune_la_coada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_feluri text[] := '{}';
  v_furnizori text[] := '{}';
  v_mc jsonb;
  v_br jsonb;
  v_kl jsonb;
  v_tm jsonb;
  v_mp text;
begin
  -- Cumparatorul unui marketplace nu e clientul comerciantului (aceeasi regula ca `clientDeMarketplace`:
  -- un sir nevid in `marketplace`).
  if jsonb_typeof(new.order_source -> 'marketplace') = 'string' then
    v_mp := regexp_replace(new.order_source ->> 'marketplace', '^\s+|\s+$', '', 'g');
    if v_mp <> '' then
      return new;
    end if;
  end if;

  if tg_op = 'INSERT' then
    v_feluri := array['creata'];
  else
    if new.payment_status is distinct from old.payment_status and new.payment_status = 'paid' then
      v_feluri := v_feluri || 'platita'::text;
    end if;
    if new.status is distinct from old.status then
      if new.status = 'shipped' then v_feluri := v_feluri || 'expediata'::text;
      elsif new.status = 'delivered' then v_feluri := v_feluri || 'livrata'::text;
      elsif new.status = 'cancelled' then v_feluri := v_feluri || 'anulata'::text;
      elsif new.status = 'refunded' then v_feluri := v_feluri || 'rambursata'::text;
      end if;
    end if;
    -- Rambursarea banilor fara schimbarea statusului (procesatorul a intors banii). Anularea castiga
    -- cand vin amandoua: e starea finala a comenzii.
    if new.payment_status is distinct from old.payment_status and new.payment_status = 'refunded'
       and not ('rambursata' = any (v_feluri)) and not ('anulata' = any (v_feluri)) then
      v_feluri := v_feluri || 'rambursata'::text;
    end if;
  end if;

  if cardinality(v_feluri) = 0 then
    return new;
  end if;

  select s.mailchimp_config, s.brevo_config, s.klaviyo_config, s.themarketer_config
    into v_mc, v_br, v_kl, v_tm
    from privat.store_settings s
   where s.business_id = new.business_id;
  if not found then
    return new;
  end if;

  if coalesce(v_mc ->> 'enabled', '') = 'true' and coalesce(v_mc ->> 'ecommerce_sync', '') = 'true' then
    v_furnizori := v_furnizori || 'mailchimp'::text;
  end if;
  if coalesce(v_br ->> 'enabled', '') = 'true' and coalesce(v_br ->> 'ecommerce_sync', '') = 'true' then
    v_furnizori := v_furnizori || 'brevo'::text;
  end if;
  if coalesce(v_kl ->> 'enabled', '') = 'true' and coalesce(v_kl ->> 'ecommerce_sync', '') = 'true' then
    v_furnizori := v_furnizori || 'klaviyo'::text;
  end if;
  if coalesce(v_tm ->> 'enabled', '') = 'true' and coalesce(v_tm ->> 'comenzi', 'true') = 'true' then
    v_furnizori := v_furnizori || 'themarketer'::text;
  end if;
  if cardinality(v_furnizori) = 0 then
    return new;
  end if;

  insert into public.email_marketing_coada (business_id, order_id, furnizor, fel)
  select new.business_id, new.id, f.furnizor, e.fel
    from unnest(v_furnizori) as f(furnizor)
   cross join unnest(v_feluri) as e(fel)
  on conflict (order_id, furnizor, fel) do nothing;

  return new;
exception when others then
  -- ⚠ O coada care cade nu are voie sa strice o comanda.
  raise warning 'email_marketing_pune_la_coada (comanda %): %', new.id, sqlerrm;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.email_marketing_revendica(limita integer)
 RETURNS TABLE(id bigint, business_id uuid, order_id uuid, furnizor text, fel text, incercari integer)
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.email_marketing_coada o
     set next_retry_at = now() + interval '5 minutes'
   where o.id in (
     select c.id
       from public.email_marketing_coada c
      where c.trimis_la is null
        and c.abandonat_la is null
        and c.next_retry_at <= now()
        and not exists (
          select 1
            from public.email_marketing_coada p
           where p.order_id = c.order_id
             and p.furnizor = c.furnizor
             and p.id < c.id
             and p.trimis_la is null
             and p.abandonat_la is null
        )
      order by c.id asc
      limit greatest(1, least(limita, 200))
      for update skip locked
   )
  returning o.id, o.business_id, o.order_id, o.furnizor, o.fel, o.incercari;
$function$
;

CREATE OR REPLACE FUNCTION public.fara_diacritice(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO 'public', 'pg_temp'
AS $function$ select unaccent('public.unaccent', t) $function$
;

CREATE OR REPLACE FUNCTION public.fereastra_vanzari(p_fel text DEFAULT '7z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date)
 RETURNS TABLE(de_la date, pana_la date, de_la_ant date, pana_la_ant date, granulatie text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  azi date := (now() at time zone 'Europe/Bucharest')::date;
  s date; e date; sa date; ea date; zile integer; g text;
begin
  case coalesce(p_fel, '7z')
    when 'azi'  then s := azi;      e := azi;
    when 'ieri' then s := azi - 1;  e := azi - 1;
    when '30z'  then s := azi - 29; e := azi;
    when '90z'  then s := azi - 89; e := azi;
    when 'luna' then s := date_trunc('month', azi)::date; e := azi;
    when 'an'   then s := date_trunc('year',  azi)::date; e := azi;
    when 'custom' then
      s := coalesce(p_de_la, azi - 6);
      e := coalesce(p_pana_la, azi);
      if e < s then
        declare t date := s; begin s := e; e := t; end;
      end if;
      if e - s > 730 then s := e - 730; end if;
      if e > azi then e := azi; end if;
      if s > e then s := e; end if;
    else s := azi - 6; e := azi;
  end case;

  zile := (e - s) + 1;

  if coalesce(p_fel, '7z') = 'luna' then
    sa := (s - interval '1 month')::date;
    ea := (e - interval '1 month')::date;
  elsif coalesce(p_fel, '7z') = 'an' then
    sa := (s - interval '1 year')::date;
    ea := (e - interval '1 year')::date;
  else
    ea := s - 1;
    sa := ea - (zile - 1);
  end if;

  g := case when zile <= 92 then 'zi' when zile <= 400 then 'saptamana' else 'luna' end;

  return query select s, e, sa, ea, g;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.genereaza_schema_baseline()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
declare
  c_scheme constant text[] := array['public', 'privat'];
  o text := '';
  p text;
begin
  o := o || E'-- GENERAT din productie de public.genereaza_schema_baseline().\n'
         || E'-- NU se editeaza de mana: se regenereaza cu scripts/schema-baseline.sh\n'
         || E'-- Vezi antetul din scriptul acela pentru DE CE exista fisierul.\n'
         || E'--\n-- Schemele aplicatiei: public + privat. Cele ale Supabase (auth, storage,\n'
         || E'-- vault, realtime) le pune platforma la crearea proiectului.\n\n'
         || E'set check_function_bodies = off;\n\n'
         || E'create schema if not exists privat;\n\n';

  select coalesce(string_agg(format('create extension if not exists %I with schema %I;', e.extname, n.nspname), E'\n' order by e.extname), '')
    into p from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql';
  o := o || E'-- ── EXTENSII ──────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('create type %I.%I as enum (%s);', n.nspname, t.typname, vals), E'\n' order by n.nspname, t.typname), '')
    into p from pg_type t join pg_namespace n on n.oid = t.typnamespace
    cross join lateral (select string_agg(quote_literal(e.enumlabel), ', ' order by e.enumsortorder) as vals from pg_enum e where e.enumtypid = t.oid) v
   where n.nspname = any(c_scheme) and t.typtype = 'e';
  o := o || E'-- ── TIPURI ────────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('create sequence if not exists %I.%I;', schemaname, sequencename), E'\n' order by schemaname, sequencename), '')
    into p from pg_sequences where schemaname = any(c_scheme);
  o := o || E'-- ── SECVENTE ──────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(pg_get_functiondef(pr.oid) || ';', E'\n\n' order by n.nspname, pr.proname, pr.oid), '')
    into p from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
   where n.nspname = any(c_scheme) and pr.prokind in ('f', 'p');
  o := o || E'-- ── FUNCTII ───────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(ddl, E'\n\n' order by schema, tabela), '') into p
  from (
    select n.nspname as schema, c.relname as tabela,
           format('create table if not exists %I.%I (%s%s);', n.nspname, c.relname, E'\n  ', cols) as ddl
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join lateral (
        select string_agg(
                 format('%I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                        case
                          /*
                           * COLOANELE GENERATE, nu `default`.
                           *
                           * `pg_attrdef` tine si expresia unei coloane generate, iar
                           * forma dintai o scria ca `default <expresie>`. Doua urmari,
                           * amandoua rele: pe o baza goala nici nu se aplica (un
                           * `default` nu poate citi alta coloana), iar daca s-ar fi
                           * aplicat ar fi iesit o coloana OBISNUITA cu valoare
                           * initiala — care nu se recalculeaza niciodata.
                           * `customers.key` e cheia de dedublare a clientilor: ca
                           * `default`, n-ar mai urmari schimbarea telefonului sau a
                           * emailului. Gasit de proba de restaurare pe baza goala.
                           */
                          when a.attgenerated = 's'
                            then ' generated always as (' || pg_get_expr(ad.adbin, ad.adrelid) || ') stored'
                          when a.attidentity <> '' then ' generated ' ||
                             case a.attidentity when 'a' then 'always' else 'by default' end || ' as identity'
                          when ad.adbin is not null then ' default ' || pg_get_expr(ad.adbin, ad.adrelid)
                          else '' end,
                        case when a.attnotnull then ' not null' else '' end),
                 E',\n  ' order by a.attnum) as cols
          from pg_attribute a
          left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
         where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) k
     where n.nspname = any(c_scheme) and c.relkind = 'r'
  ) t;
  o := o || E'-- ── TABELE ────────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('alter table %I.%I add constraint %I %s;', n.nspname, r.relname, c.conname, pg_get_constraintdef(c.oid)), E'\n'
           order by case c.contype when 'p' then 0 when 'u' then 1 when 'c' then 2 else 3 end, n.nspname, r.relname, c.conname), '')
    into p from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace
   where n.nspname = any(c_scheme) and r.relkind = 'r';
  o := o || E'-- ── CONSTRANGERI ──────────────────────────────────────────\n' || p || E'\n\n';


  /*
   * ⚠ SINGURELE RANDURI DE DATE DIN TOT BASELINE-UL — SI NU SUNT DATE.
   *
   * `privat.campuri_secrete` spune CE COLOANE se cripteaza si pe ce cale din JSON.
   * E citita de `reconstruieste_store_settings()` si de perechea ei `_upd`, care
   * COMPUN vederea publica si declansatorul ei.
   *
   * Vederea din baseline are deja decriptarea coapta in definitie, deci o baza refacuta
   * din el decripteaza corect DE LA INCEPUT. Capcana e a doua zi: `campuri_secrete` ar fi
   * GOALA, iar prima chemare a lui `reconstruieste_store_settings()` — adica prima
   * migratie care adauga o integrare — ar reconstrui vederea FARA nicio decriptare.
   *
   * Si rezultatul n-ar fi o eroare, ci cel mai rau lucru cu putinta: aplicatia ar citi
   * `enc.v1.…` drept credentiala si l-ar trimite asa la toti furnizorii. Exact clasa de
   * defecte din 15.08.2026, cand 21 de citiri ramasesera neconvertite si GA, GMC, OLX,
   * SMSO, Notice, Trendyol si SMTP trimiteau sirul criptat pe post de cheie.
   *
   * Deci randurile astea nu sunt CONTINUT, sunt INTELESUL schemei — un fel de enumerare
   * tinuta intr-un tabel. Restul tabelelor raman in afara, si nu din ezitare: comenzile,
   * magazinele si jurnalele sunt date ale clientilor, iar `catalog_*_murdar` sunt cozi de
   * invalidare (business_id + marcat_la), adevarate doar in clipa in care au fost scrise.
   *
   * ⚠ Se emite DUPA constrangeri, ca sa existe cheia primara pe care se sprijina
   * `on conflict do nothing` — altfel o a doua aplicare ar cadea pe duplicat.
   */
  select coalesce(string_agg(
           format('insert into privat.campuri_secrete (coloana, cale) values (%L, %L) on conflict do nothing;', coloana, cale),
           E'\n' order by coloana, cale), '')
    into p from privat.campuri_secrete;
  o := o || E'-- ── CAMPURI CRIPTATE ──────────────────────────────────────\n'
         || E'-- Randuri, nu date: fara ele, prima reconstruire a vederii o lasa FARA decriptare.\n'
         || p || E'\n\n';

  select coalesce(string_agg(pg_get_indexdef(i.indexrelid) || ';', E'\n' order by n.nspname, ic.relname), '')
    into p from pg_index i join pg_class ic on ic.oid = i.indexrelid
    join pg_class tc on tc.oid = i.indrelid join pg_namespace n on n.oid = tc.relnamespace
   where n.nspname = any(c_scheme) and not exists (select 1 from pg_constraint c where c.conindid = i.indexrelid);
  o := o || E'-- ── INDEXURI ──────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('create or replace view %I.%I%s as%s%s', schemaname, viewname,
           case when viewname = 'store_settings' then ' with (security_invoker = true)' else '' end, E'\n', definition), E'\n\n' order by schemaname, viewname), '')
    into p from pg_views where schemaname = any(c_scheme);
  o := o || E'-- ── VEDERI ────────────────────────────────────────────────\n-- ATENTIE: `security_invoker` pe store_settings NU e optional.\n' || p || E'\n\n';

  select coalesce(string_agg(pg_get_triggerdef(t.oid) || ';', E'\n' order by n.nspname, c.relname, t.tgname), '')
    into p from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = any(c_scheme) and not t.tgisinternal;
  o := o || E'-- ── DECLANSATOARE ─────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('alter table %I.%I enable row level security;', n.nspname, c.relname), E'\n' order by n.nspname, c.relname), '')
    into p from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = any(c_scheme) and c.relkind = 'r' and c.relrowsecurity;
  o := o || E'-- ── RLS ───────────────────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('create policy %I on %I.%I as %s for %s to %s%s%s;',
           pol.policyname, pol.schemaname, pol.tablename, pol.permissive, pol.cmd, array_to_string(pol.roles, ', '),
           case when pol.qual is null then '' else ' using (' || pol.qual || ')' end,
           case when pol.with_check is null then '' else ' with check (' || pol.with_check || ')' end),
           E'\n' order by pol.schemaname, pol.tablename, pol.policyname), '')
    into p from pg_policies pol where pol.schemaname = any(c_scheme);
  o := o || p || E'\n\n';

  select coalesce(string_agg(format('grant usage on schema %I to %I;', nspname, r), E'\n' order by nspname, r), '')
    into p from pg_namespace n cross join lateral (select unnest(array['anon','authenticated','service_role']) as r) g
   where n.nspname = any(c_scheme) and has_schema_privilege(g.r, n.oid, 'USAGE');
  o := o || E'-- ── ACCES LA SCHEME ───────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('grant %s on table %I.%I to %I;', privilege_type, table_schema, table_name, grantee),
           E'\n' order by table_schema, table_name, grantee, privilege_type), '')
    into p from information_schema.role_table_grants
   where table_schema = any(c_scheme) and grantee in ('anon', 'authenticated', 'service_role');
  o := o || E'-- ── GRANTURI PE TABELE ────────────────────────────────────\n' || p || E'\n\n';

  select coalesce(string_agg(format('grant %s (%I) on table %I.%I to %I;', privilege_type, column_name, table_schema, table_name, grantee),
           E'\n' order by table_schema, table_name, column_name, grantee, privilege_type), '')
    into p from information_schema.column_privileges cp
   where cp.table_schema = any(c_scheme) and cp.grantee in ('anon', 'authenticated', 'service_role')
     and not exists (select 1 from information_schema.role_table_grants g
                      where g.table_schema = cp.table_schema and g.table_name = cp.table_name
                        and g.grantee = cp.grantee and g.privilege_type = cp.privilege_type);
  o := o || E'-- ── GRANTURI PE COLOANA (RLS verifica RANDURI, nu COLOANE) ─\n' || p || E'\n\n';

  select coalesce(string_agg(format('grant execute on function %I.%I(%s) to %I;',
           n.nspname, pr.proname, pg_get_function_identity_arguments(pr.oid), a.grantee), E'\n' order by n.nspname, pr.proname, pg_get_function_identity_arguments(pr.oid), a.grantee), '')
    into p from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
    cross join lateral aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
    cross join lateral (select pg_get_userbyid(x.grantee) as grantee) a
   where n.nspname = any(c_scheme) and x.privilege_type = 'EXECUTE'
     and a.grantee in ('anon', 'authenticated', 'service_role');
  o := o || E'-- ── GRANTURI PE FUNCTII ───────────────────────────────────\n' || p || E'\n\n'
;

  /*
   * ⚠ REVOCARILE DE LA PUBLIC. Fara ele, restore-ul redeschide tot (25.08.2026).
   *
   * Postgres da EXECUTE lui PUBLIC din oficiu la ORICE functie nou creata. Generatorul
   * serializa doar granturile catre anon, authenticated si service_role, deci pe o baza
   * NOUA — refacuta din prelude + baseline — fiecare functie redevenea publica.
   *
   * Masurat pe productia de azi: 64 de functii SECURITY DEFINER ar fi fost executabile
   * de oricine dupa un restore. Productia era reparata; refacerea ei nu.
   *
   * ⚠ Se emite revoke NUMAI pentru functiile care in productie chiar NU au PUBLIC. Cele
   * 37 care il au — is_admin, chemata din politicile RLS, si celelalte — raman cum sunt.
   * Baseline-ul reproduce realitatea, nu o politica inventata de generator.
   */
  select coalesce(string_agg(format('revoke execute on function %I.%I(%s) from public;',
           n2.nspname, pr.proname, pg_get_function_identity_arguments(pr.oid)),
           E'\n' order by n2.nspname, pr.proname, pg_get_function_identity_arguments(pr.oid)), '')
    into p from pg_proc pr join pg_namespace n2 on n2.oid = pr.pronamespace
   where n2.nspname = any(c_scheme)
     and pr.prokind = 'f'
     and not exists (
       select 1 from aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
        where x.privilege_type = 'EXECUTE' and x.grantee = 0
     );

  o := o || E'-- ── REVOCARI DE LA PUBLIC ─────────────────────────────────\n'
         || E'-- Postgres da EXECUTE lui PUBLIC din oficiu la orice functie noua.\n'
         || E'-- Fara randurile astea, un restore redeschide tot ce s-a inchis.\n'
         || p || E'\n\n';

  o := o || E'notify pgrst, ''reload schema'';\n';
  return o;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.users_profile (id, full_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'avatar_url'
  );
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_support_message_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.support_tickets
  SET
    updated_at = now(),
    has_unread_reply = CASE WHEN NEW.sender_type = 'agent' THEN true ELSE has_unread_reply END,
    status = CASE
      WHEN NEW.sender_type = 'agent' AND status = 'open' THEN 'in_progress'
      WHEN NEW.sender_type = 'user' AND status = 'resolved' THEN 'open'
      ELSE status
    END
  WHERE id = NEW.ticket_id;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.ia_jeton_extern(p_cheie text, p_limita integer, p_fereastra_ms integer DEFAULT 1000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_acum     bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_fer      bigint;
  v_folosite int;
  v_pauza    timestamptz;
begin
  if coalesce(btrim(p_cheie), '') = '' then
    raise exception 'cheie de ritm lipsa';
  end if;
  if p_limita is null or p_limita < 1 then
    raise exception 'limita de ritm invalida: %', p_limita;
  end if;
  if p_fereastra_ms is null or p_fereastra_ms < 1 then
    raise exception 'fereastra de ritm invalida: %', p_fereastra_ms;
  end if;

  -- ⚠ PAUZA SE VERIFICA INTAI, si NU consuma jeton: cat timp furnizorul ne-a spus sa tacem,
  -- o cerere in plus nu e doar inutila, ci se si numara la ei ca cerere respinsa.
  select pauza_pana into v_pauza from privat.ritm_extern where cheie = p_cheie;
  if v_pauza is not null and v_pauza > now() then
    return jsonb_build_object(
      'ok', false,
      'asteapta_ms', greatest(1, (extract(epoch from (v_pauza - now())) * 1000)::int),
      'folosite', 0, 'limita', p_limita, 'pauza', true);
  end if;

  insert into privat.ritm_extern (cheie, fereastra_ms, folosite, actualizat_la)
  values (p_cheie, v_acum, 1, now())
  on conflict (cheie) do update
    set fereastra_ms = case
          when v_acum - privat.ritm_extern.fereastra_ms >= p_fereastra_ms then v_acum
          else privat.ritm_extern.fereastra_ms end,
        folosite = case
          when v_acum - privat.ritm_extern.fereastra_ms >= p_fereastra_ms then 1
          else privat.ritm_extern.folosite + 1 end,
        actualizat_la = now()
  returning fereastra_ms, folosite into v_fer, v_folosite;

  if v_folosite <= p_limita then
    return jsonb_build_object(
      'ok', true, 'asteapta_ms', 0, 'folosite', v_folosite, 'limita', p_limita);
  end if;

  return jsonb_build_object(
    'ok', false,
    'asteapta_ms', greatest(1, (v_fer + p_fereastra_ms - v_acum))::int,
    'folosite', v_folosite,
    'limita', p_limita);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.inceput_fereastra_ro(p_zile integer, p_deplasare integer DEFAULT 0)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select ((((now() at time zone 'Europe/Bucharest')::date
            - (greatest(coalesce(p_zile, 30), 1) * (coalesce(p_deplasare, 0) + 1) - 1))::timestamp)
          at time zone 'Europe/Bucharest')
$function$
;

CREATE OR REPLACE FUNCTION public.incheie_operatie_externa(p_id uuid, p_business_id uuid, p_stare text, p_referinta_externa text DEFAULT NULL::text, p_detalii jsonb DEFAULT NULL::jsonb, p_eroare text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ex public.operatii_externe%rowtype;
begin
  if p_stare not in ('reusit', 'esuat', 'necunoscut') then
    return jsonb_build_object('gasit', false, 'motiv', 'stare nevalida');
  end if;

  update public.operatii_externe o
     set stare             = p_stare,
         referinta_externa = coalesce(p_referinta_externa, o.referinta_externa),
         detalii           = coalesce(p_detalii, o.detalii),
         ultima_eroare     = case when p_stare = 'reusit' then null
                                  else coalesce(p_eroare, o.ultima_eroare) end,
         actualizat_la     = now()
   where o.id = p_id
     and o.business_id is not distinct from p_business_id
     and o.stare in ('in_curs', 'necunoscut')
  returning o.* into v_ex;

  if found then
    return jsonb_build_object('gasit', true, 'stare', v_ex.stare,
                              'referinta_externa', v_ex.referinta_externa);
  end if;

  select * into v_ex from public.operatii_externe where id = p_id;
  if not found then
    return jsonb_build_object('gasit', false);
  end if;
  if v_ex.business_id is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;
  return jsonb_build_object('gasit', true, 'deja', true, 'stare', v_ex.stare,
                            'referinta_externa', v_ex.referinta_externa);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.increment_offer_stats(p_offer_id uuid, p_impressions integer DEFAULT 0, p_conversions integer DEFAULT 0, p_revenue numeric DEFAULT 0)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.offers
     set impressions   = impressions   + coalesce(p_impressions, 0),
         conversions   = conversions   + coalesce(p_conversions, 0),
         revenue_added = revenue_added + coalesce(p_revenue, 0)
   where id = p_offer_id;
$function$
;

CREATE OR REPLACE FUNCTION public.increment_referral_balance(p_user_id uuid, p_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.referral_balance (user_id, total_earned, available_balance)
  values (p_user_id, p_amount, p_amount)
  on conflict (user_id) do update set
    total_earned = referral_balance.total_earned + p_amount,
    available_balance = referral_balance.available_balance + p_amount,
    updated_at = now();
end;
$function$
;

CREATE OR REPLACE FUNCTION public.increment_tool_views(tool_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.tools SET views = COALESCE(views, 0) + 1 WHERE id = tool_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users_profile
    WHERE id = auth.uid() AND role = 'admin'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_blog_editor()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.users_profile
    where id = auth.uid() and role in ('admin', 'editor')
  );
$function$
;

CREATE OR REPLACE FUNCTION public.jsonb_merge_config(p_business_id uuid, p_column text, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_id      uuid;
  v_curent  jsonb;
  v_nou     jsonb;
  v_cai     text[];
  v_cale    text;
  v_parti   text[];
  v_vechi   text;
  v_nou_val text;
begin
  if p_column is null or p_column !~ '^[a-z][a-z0-9_]*_config$' then
    raise exception 'coloana de configurare invalida: %', p_column;
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'peticul trebuie sa fie un obiect jsonb';
  end if;
  if p_business_id is null then
    raise exception 'business_id lipsa';
  end if;

  execute format(
    'select id, coalesce(%I, ''{}''::jsonb) from privat.store_settings where business_id = $1 for update',
    p_column
  ) into v_id, v_curent using p_business_id;

  if v_id is null then
    return;
  end if;

  v_nou := v_curent || p_patch;

  select array_agg(cale) into v_cai from privat.campuri_secrete where coloana = p_column;

  if v_cai is not null then
    foreach v_cale in array v_cai loop
      v_parti := string_to_array(v_cale, '.');

      -- STERGERE CERUTA ANUME. `jsonb_typeof` intoarce 'null' DOAR pentru un JSON null chiar
      -- prezent in petic; pentru o cale care lipseste intoarce SQL NULL, deci nu intra aici.
      if jsonb_typeof(p_patch #> v_parti) = 'null' then
        v_nou := v_nou #- v_parti;
        continue;
      end if;

      v_vechi   := v_curent #>> v_parti;
      v_nou_val := v_nou    #>> v_parti;
      -- Sirul gol inseamna "ecranul mi-a trimis parola nemodificata": se pastreaza ce era.
      if coalesce(v_nou_val, '') = '' and coalesce(v_vechi, '') <> '' then
        v_nou := jsonb_set(v_nou, v_parti, to_jsonb(v_vechi), true);
      end if;
    end loop;
    v_nou := privat.cripteaza_config(v_nou, v_cai);
  end if;

  execute format(
    'update privat.store_settings set %I = $1, updated_at = now() where id = $2',
    p_column
  ) using v_nou, v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.marcheaza_operatie_anulata(p_business_id uuid, p_cheie text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ex public.operatii_externe%rowtype;
begin
  if coalesce(btrim(p_cheie), '') = '' then
    return jsonb_build_object('gasit', false, 'motiv', 'argumente lipsa');
  end if;

  update public.operatii_externe o
     set stare         = 'anulat',
         actualizat_la = now()
   where o.business_id is not distinct from p_business_id
     and o.cheie       = p_cheie
     and o.stare in ('reusit', 'necunoscut')
  returning o.* into v_ex;

  if not found then
    return jsonb_build_object('gasit', false);
  end if;

  return jsonb_build_object('gasit', true, 'referinta_externa', v_ex.referinta_externa);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_payout_complete(p_user_id uuid, p_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.referral_balance
  set
    total_paid_out = total_paid_out + p_amount,
    updated_at = now()
  where user_id = p_user_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.next_order_number(p_business_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_next integer;
BEGIN
  UPDATE store_settings
  SET order_counter = order_counter + 1
  WHERE business_id = p_business_id
  RETURNING order_counter INTO v_next;

  -- If no store_settings row exists, return 1
  IF v_next IS NULL THEN
    v_next := 1;
  END IF;

  RETURN v_next;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.normalize_phone(raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  select regexp_replace(s2, '^0+', '')
  from (
    select case
      when s like '0040%' then substr(s, 5)
      when s like '40%' and length(s) > 9 then substr(s, 3)
      else s
    end as s2
    from (select regexp_replace(coalesce(raw, ''), '\D', '', 'g') as s) t1
  ) t2
$function$
;

CREATE OR REPLACE FUNCTION public.numar_produse_si_comenzi()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'produse', coalesce((
      select jsonb_object_agg(t.business_id::text, t.n)
        from (select p.business_id, count(*) as n from public.products p group by p.business_id) t
    ), '{}'::jsonb),
    'comenzi', coalesce((
      select jsonb_object_agg(t.business_id::text, t.n)
        from (select o.business_id, count(*) as n from public.orders o group by o.business_id) t
    ), '{}'::jsonb)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.numar_produse_sub_prag(p_business uuid, p_prag integer DEFAULT 5)
 RETURNS TABLE(sub_prag integer, epuizate integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with aprinse as (
    select p.stock_quantity,
           coalesce(
             (select jsonb_agg(jsonb_build_object('stoc', public.stoc_combinatie(c)))
                from jsonb_array_elements(coalesce(p.page_sections -> 'variants' -> 'combinations', '[]'::jsonb)) c
               where public.combinatie_aprinsa(c) and nullif(c ->> 'id', '') is not null),
             '[]'::jsonb) as combos
      from public.products p
     where p.business_id = p_business and p.is_active and p.track_inventory
  ),
  clasificate as (
    select ((jsonb_array_length(a.combos) = 0 and coalesce(a.stock_quantity, 0) <= p_prag)
             or exists (select 1 from jsonb_array_elements(a.combos) v where (v ->> 'stoc')::numeric <= p_prag)) as e_sub_prag,
           ((jsonb_array_length(a.combos) = 0 and coalesce(a.stock_quantity, 0) <= 0)
             or (jsonb_array_length(a.combos) > 0
                 and not exists (select 1 from jsonb_array_elements(a.combos) v where (v ->> 'stoc')::numeric > 0))) as e_epuizat
      from aprinse a
  )
  select count(*) filter (where e_sub_prag)::integer,
         count(*) filter (where e_sub_prag and e_epuizat)::integer
    from clasificate
$function$
;

CREATE OR REPLACE FUNCTION public.numara_ofertele_emag(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with etichetate as (
    select case
      /* 1. Respinsă. Prima, fiindcă restul nu mai contează. */
      when o.validation_status in (5, 6, 8, 10, 12) then 'Respins de eMAG'
      /* 2. Încă în validare la ei. Nu e nimic de făcut. */
      when o.validation_status in (1, 2, 4) then 'În validare la eMAG'
      /* 2b. Ciornă la ei: fișa e incompletă și nu pleacă la validare. */
      when o.validation_status = 0 then 'Ciornă la eMAG'
      /* 3. Aprobată, dar oprită sau scoasă LA EI. Se repornește din panoul lor. */
      when o.status_la_ei = 2 then 'Scoasă din vânzare la eMAG'
      when o.status_la_ei = 0 then 'Oprită la eMAG'
      /* 4. Prețul iese din intervalul lor. */
      when o.offer_validation_status is not null and o.offer_validation_status <> 1
        then 'Preț neacceptat de eMAG'
      /* 5. Fără stoc la ei. Ultimul, fiindcă e cel mai ușor de reparat. */
      when o.stoc_la_ei is not null and o.stoc_la_ei <= 0 then 'Fără stoc la eMAG'
      /* ⚠ Necitit NU înseamnă „în regulă": un rând nevăzut n-are voie să arate verde. */
      when o.status_la_ei is null or o.stoc_la_ei is null then 'Încă necitit de la eMAG'
      /* ⚠ O stare pe care n-o știm NU e „în regulă". */
      when o.validation_status is not null and o.validation_status not in (3, 9, 11, 12)
        then 'Stare necunoscută la eMAG'
      else 'Se vinde pe eMAG'
    end as eticheta
    from public.emag_offers o
    where o.business_id = p_business_id
  )
  select coalesce(jsonb_object_agg(eticheta, cate), '{}'::jsonb)
  from (select eticheta, count(*) as cate from etichetate group by 1) t;
$function$
;

CREATE OR REPLACE FUNCTION public.oferte_de_anuntat_fara_stoc(plafon integer DEFAULT 500)
 RETURNS TABLE(offer_id uuid, business_id uuid, user_id uuid, nume text, cerute integer, ramase integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select o.id, o.business_id, b.user_id, o.name, s.cerute, s.ramase
  from public.offers o
  join public.businesses b on b.id = o.business_id
  join lateral public.offer_stoc(o.business_id) s on s.offer_id = o.id
  where public.offer_state(o.is_active, o.starts_at, o.ends_at) = 'activ'
    and s.cerute > 0 and s.ramase = 0
    and o.fara_stoc_anuntat_la is null
  order by o.updated_at desc
  limit greatest(1, least(coalesce(plafon, 500), 5000))
$function$
;

CREATE OR REPLACE FUNCTION public.offer_state(p_is_active boolean, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when not p_is_active then 'oprit'
    when p_ends_at is not null and p_ends_at < now() then 'expirat'
    when p_starts_at is not null and p_starts_at > now() then 'programat'
    else 'activ'
  end
$function$
;

CREATE OR REPLACE FUNCTION public.offer_state_counts(bid uuid, search text DEFAULT NULL::text)
 RETURNS TABLE(stare text, cate bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with cautat as (
    select replace(replace(replace(coalesce(search, ''), '\', '\\'), '%', '\%'), '_', '\_') as q
  )
  select
    public.offer_state(o.is_active, o.starts_at, o.ends_at) as stare,
    count(*) as cate
  from public.offers o
  cross join cautat c
  where o.business_id = bid
    and (c.q = '' or o.name ilike '%' || c.q || '%' escape '\'
                  or o.type ilike '%' || c.q || '%' escape '\')
  group by 1
$function$
;

CREATE OR REPLACE FUNCTION public.offer_stoc(bid uuid)
 RETURNS TABLE(offer_id uuid, cerute integer, ramase integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with baza as (
    select
      o.id,
      o.type,
      coalesce((o.config->>'autoByCategory')::boolean, false) as automat,
      coalesce(o.config->'productIds', '[]'::jsonb) as ids,
      coalesce(o.config->'cantitati', '{}'::jsonb) as cant,
      case when o.type = 'bogo'
        then greatest(1, coalesce((o.config->>'primestiBucati')::integer, 1))
        else 1
      end as bucati_oferite
    from public.offers o
    where o.business_id = bid
      and o.type in ('frequently_bought', 'cross_sell', 'order_bump', 'upgrade', 'bogo', 'gift')
  ),
  linii as (
    select
      b.id as offer_id,
      e.pid,
      greatest(1, coalesce((b.cant->>e.pid)::integer, b.bucati_oferite)) as cerute
    from baza b
    cross join lateral jsonb_array_elements_text(b.ids) as e(pid)
    where not b.automat
      and e.pid ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  )
  select
    l.offer_id,
    count(*)::integer,
    count(*) filter (
      where p.id is not null
        and p.is_active
        and not p.is_bundle
        and (not p.track_inventory or p.stock_quantity is null or p.stock_quantity >= l.cerute)
    )::integer
  from linii l
  left join public.products p on p.id = l.pid::uuid and p.business_id = bid
  group by l.offer_id
$function$
;

CREATE OR REPLACE FUNCTION public.offer_totaluri(bid uuid)
 RETURNS TABLE(oferte bigint, oferte_active bigint, afisari bigint, acceptari bigint, venit numeric, comenzi_cazute bigint, bani_dati_cazuti numeric, oferte_ciuntite bigint, oferte_moarte bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    (select count(*) from public.offers o where o.business_id = bid),
    (select count(*) from public.offers o where o.business_id = bid
       and public.offer_state(o.is_active, o.starts_at, o.ends_at) = 'activ'),
    (select coalesce(sum(o.impressions), 0) from public.offers o where o.business_id = bid),
    (select coalesce(sum(o.conversions), 0) from public.offers o where o.business_id = bid),
    (select round(coalesce(sum(o.revenue_added), 0), 2) from public.offers o where o.business_id = bid),
    (select count(*) from public.orders r where r.business_id = bid
       and coalesce(r.offer_discount_amount, 0) > 0 and r.status in ('cancelled','refunded')),
    (select round(coalesce(sum(r.offer_discount_amount), 0), 2) from public.orders r
       where r.business_id = bid and coalesce(r.offer_discount_amount, 0) > 0
         and r.status in ('cancelled','refunded')),
    (select count(*) from public.offers o join public.offer_stoc(bid) s on s.offer_id = o.id
       where o.business_id = bid
         and public.offer_state(o.is_active, o.starts_at, o.ends_at) = 'activ'
         and s.ramase > 0 and s.ramase < s.cerute),
    (select count(*) from public.offers o join public.offer_stoc(bid) s on s.offer_id = o.id
       where o.business_id = bid
         and public.offer_state(o.is_active, o.starts_at, o.ends_at) = 'activ'
         and s.cerute > 0 and s.ramase = 0)
$function$
;

CREATE OR REPLACE FUNCTION public.offers_page(bid uuid, search text DEFAULT NULL::text, p_stare text DEFAULT 'toate'::text, sort_key text DEFAULT 'noi'::text, page_limit integer DEFAULT 25, page_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, type text, name text, is_active boolean, priority integer, trigger jsonb, config jsonb, display jsonb, starts_at timestamp with time zone, ends_at timestamp with time zone, impressions bigint, conversions bigint, revenue_added numeric, created_at timestamp with time zone, updated_at timestamp with time zone, stare text, produse_cerute integer, produse_ramase integer, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with cautat as (
    select replace(replace(replace(coalesce(search, ''), '\', '\\'), '%', '\%'), '_', '\_') as q
  ),
  randuri as (
    select o.*, public.offer_state(o.is_active, o.starts_at, o.ends_at) as st,
      s.cerute as st_cerute, s.ramase as st_ramase
    from public.offers o
    cross join cautat c
    left join public.offer_stoc(bid) s on s.offer_id = o.id
    where o.business_id = bid
      and (c.q = '' or o.name ilike '%' || c.q || '%' escape '\'
                    or o.type ilike '%' || c.q || '%' escape '\')
  ),
  filtrate as (
    select r.* from randuri r
    where coalesce(p_stare, 'toate') = 'toate' or r.st = p_stare
  )
  select f.id, f.type, f.name, f.is_active, f.priority,
    f.trigger, f.config, f.display, f.starts_at, f.ends_at,
    f.impressions, f.conversions, f.revenue_added, f.created_at, f.updated_at,
    f.st, f.st_cerute, f.st_ramase, count(*) over ()
  from filtrate f
  order by
    case when sort_key = 'alfabetic' then f.name collate public.ro_numeric end asc nulls last,
    case when sort_key = 'vazute' then f.impressions end desc nulls last,
    case when sort_key = 'acceptate' then f.conversions end desc nulls last,
    case when sort_key = 'venit' then f.revenue_added end desc nulls last,
    f.created_at desc
  limit greatest(1, least(coalesce(page_limit, 25), 100))
  offset greatest(0, coalesce(page_offset, 0))
$function$
;

CREATE OR REPLACE FUNCTION public.olx_roteste_tokenul(p_business_id uuid, p_vazut timestamp with time zone, p_patch jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_acum timestamptz;
begin
  select (olx_config->>'token_updated_at')::timestamptz into v_acum
    from privat.store_settings
   where business_id = p_business_id
     for update;

  if not found then
    return false;
  end if;

  if v_acum is distinct from p_vazut then
    return false;
  end if;

  perform public.jsonb_merge_config(p_business_id, 'olx_config', p_patch);
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.olx_seteaza_categoria(p_business_id uuid, p_categorie text, p_intrare jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_id     uuid;
  v_config jsonb;
  v_harta  jsonb;
begin
  if p_business_id is null then
    raise exception 'business_id lipsa';
  end if;
  if coalesce(btrim(p_categorie), '') = '' then
    raise exception 'numele categoriei lipseste';
  end if;
  if p_intrare is not null and jsonb_typeof(p_intrare) <> 'object' then
    raise exception 'intrarea trebuie sa fie un obiect jsonb';
  end if;

  select id, coalesce(olx_config, '{}'::jsonb)
    into v_id, v_config
    from privat.store_settings
   where business_id = p_business_id
     for update;

  if v_id is null then
    return;
  end if;

  if jsonb_typeof(v_config) <> 'object' then
    v_config := '{}'::jsonb;
  end if;

  v_harta := coalesce(v_config -> 'category_map', '{}'::jsonb);
  if jsonb_typeof(v_harta) <> 'object' then
    v_harta := '{}'::jsonb;
  end if;

  if p_intrare is null then
    v_harta := v_harta - p_categorie;
  else
    v_harta := v_harta || jsonb_build_object(p_categorie, p_intrare);
  end if;

  update privat.store_settings
     set olx_config = jsonb_set(v_config, '{category_map}', v_harta, true),
         updated_at = now()
   where id = v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.order_customer_key(customer_phone text, customer_email text, order_id uuid)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  select coalesce(
    public.discount_customer_key(customer_phone, customer_email),
    'order:' || order_id::text
  )
$function$
;

CREATE OR REPLACE FUNCTION public.orders_county_counts(bid uuid)
 RETURNS TABLE(county text, cnt bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select nullif(trim(o.shipping_address->>'county'), '') as county,
         count(*)::bigint as cnt
  from public.orders o
  where o.business_id = bid
    and o.status not in ('cancelled', 'refunded')
    and nullif(trim(o.shipping_address->>'county'), '') is not null
  group by 1
$function$
;

CREATE OR REPLACE FUNCTION public.orders_daily_revenue(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(day date, revenue numeric, order_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (o.created_at at time zone 'UTC')::date as day,
         round(coalesce(sum(o.total), 0), 2) as revenue,
         count(*)::bigint as order_count
  from public.orders o
  where o.business_id = bid
    and o.status not in ('cancelled', 'refunded')
    and o.created_at >= t_from
    and (t_to is null or o.created_at < t_to)
  group by 1
  order by 1
$function$
;

CREATE OR REPLACE FUNCTION public.orders_revenue_sum(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select round(coalesce(sum(o.total), 0), 2)
  from public.orders o
  where o.business_id = bid
    and o.status not in ('cancelled', 'refunded')
    and o.created_at >= t_from
    and (t_to is null or o.created_at < t_to)
$function$
;

CREATE OR REPLACE FUNCTION public.orders_status_counts(bid uuid)
 RETURNS TABLE(status text, cnt bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select o.status, count(*)::bigint as cnt
  from public.orders o
  where o.business_id = bid
  group by o.status
$function$
;

CREATE OR REPLACE FUNCTION public.orders_venit_zilnic(bid uuid, p_zile integer, p_deplasare integer DEFAULT 0)
 RETURNS TABLE(day date, revenue numeric, order_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select * from public.orders_daily_revenue(
    bid,
    public.inceput_fereastra_ro(p_zile, coalesce(p_deplasare, 0)),
    case when coalesce(p_deplasare, 0) = 0 then null
         else public.inceput_fereastra_ro(p_zile, coalesce(p_deplasare, 0) - 1) end
  )
$function$
;

CREATE OR REPLACE FUNCTION public.palnia_panou(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date)
 RETURNS TABLE(sesiuni integer, cu_produs integer, cu_cos integer, cu_checkout integer, cu_comanda integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la))
  select coalesce(sum(z.sesiuni), 0)::int,
         coalesce(sum(z.sesiuni_cu_produs), 0)::int,
         coalesce(sum(z.sesiuni_cu_cos), 0)::int,
         coalesce(sum(z.sesiuni_cu_checkout), 0)::int,
         coalesce(sum(z.sesiuni_cu_comanda), 0)::int
    from public.analitice_zilnic z, f
   where z.business_id = p_business
     and z.zi between f.de_la and f.pana_la
$function$
;

CREATE OR REPLACE FUNCTION public.panou_carduri(p_business uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (
    select
      (now() at time zone 'Europe/Bucharest')                as acum_ro,
      (now() at time zone 'Europe/Bucharest')::date          as azi,
      ((now() at time zone 'Europe/Bucharest')::date - 1)    as ieri,
      date_trunc('month', (now() at time zone 'Europe/Bucharest'))::date as luna_de_la,
      (date_trunc('month', (now() at time zone 'Europe/Bucharest')) - interval '1 month')::date as luna_ant_de_la
  ),
  g as (
    select f.*,
           least(
             (f.luna_ant_de_la + (f.azi - f.luna_de_la))::date,
             (f.luna_de_la - 1)
           ) as luna_ant_pana_la
      from f
  ),
  c as (
    select
      count(*) filter (where zi_ro = g.azi)                                          as comenzi_azi,
      count(*) filter (where zi_ro = g.ieri and ora_ro <= g.acum_ro::time)           as comenzi_ieri,
      count(*) filter (where zi_ro between g.luna_de_la and g.azi)                   as comenzi_luna,
      coalesce(sum(o.total) filter (where zi_ro between g.luna_de_la and g.azi), 0)  as vanzari_luna,
      count(*) filter (where zi_ro between g.luna_ant_de_la and g.luna_ant_pana_la)  as comenzi_luna_ant,
      coalesce(sum(o.total) filter (where zi_ro between g.luna_ant_de_la and g.luna_ant_pana_la), 0) as vanzari_luna_ant
      from g
      left join lateral (
        select o.total,
               (o.created_at at time zone 'Europe/Bucharest')::date as zi_ro,
               (o.created_at at time zone 'Europe/Bucharest')::time as ora_ro
          from public.orders o
         where o.business_id = p_business
           and o.status not in ('cancelled', 'refunded')
           and o.created_at >= ((g.luna_ant_de_la)::timestamp at time zone 'Europe/Bucharest')
      ) o on true
     group by g.azi, g.ieri, g.luna_de_la, g.luna_ant_de_la, g.luna_ant_pana_la, g.acum_ro
  ),
  v as (
    select
      (select coalesce(sum(s.nr), 0) from public.business_daily_stats s, g
        where s.business_id = p_business and s.event_type = 'visit'
          and s.zi >= g.luna_de_la and s.zi < g.azi)
      + (select count(*) from public.site_analytics a, g
          where a.business_id = p_business and a.event_type = 'visit'
            and (a.created_at at time zone 'Europe/Bucharest')::date = g.azi) as vizite_luna,
      (select coalesce(sum(s.nr), 0) from public.business_daily_stats s, g
        where s.business_id = p_business and s.event_type = 'visit'
          and s.zi >= g.luna_ant_de_la and s.zi <= g.luna_ant_pana_la)        as vizite_luna_ant
  )
  select jsonb_build_object(
    'azi', jsonb_build_object(
      'comenzi', (select comenzi_azi from c)),
    'ieri_pana_acum', jsonb_build_object(
      'comenzi', (select comenzi_ieri from c),
      'ora', to_char((select acum_ro from g), 'HH24:MI')),
    'luna', jsonb_build_object(
      'vanzari', round((select vanzari_luna from c), 2),
      'comenzi', (select comenzi_luna from c),
      'vizite',  (select vizite_luna from v),
      'de_la',   (select luna_de_la from g),
      'pana_la', (select azi from g)),
    'luna_trecuta', jsonb_build_object(
      'vanzari', round((select vanzari_luna_ant from c), 2),
      'comenzi', (select comenzi_luna_ant from c),
      'vizite',  (select vizite_luna_ant from v),
      'de_la',   (select luna_ant_de_la from g),
      'pana_la', (select luna_ant_pana_la from g))
  )
$function$
;

CREATE OR REPLACE FUNCTION public.pepita_stampileaza_listarea()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  new.actualizat_la := now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.posta_aloca_cod(p_business_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_numar bigint;
  v_prefix text;
  v_cifre smallint;
begin
  update public.posta_plaja
     set urmator = urmator + 1,
         updated_at = now()
   where business_id = p_business_id
     and urmator <= pana_la
  returning urmator - 1, prefix, cifre
    into v_numar, v_prefix, v_cifre;

  if v_numar is null then
    return null;
  end if;

  return v_prefix || lpad(v_numar::text, v_cifre, '0');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.proba_stoc()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '30s'
AS $function$
declare
  v_biz uuid; v_pid uuid; v_oid uuid;
  v_r jsonb; v_v int; v_prod int;
  v_pasi jsonb := '[]'::jsonb;
  v_ok boolean := true;
begin
  /*
   * PROBA CICLULUI DE STOC, pe date SINTETICE, intr-o tranzactie care se ANULEAZA.
   *
   * Tot ce se scrie mai jos — produs, comanda, scaderi — dispare la iesire:
   * blocul `exception` din plpgsql e o subtranzactie, iar `raise` la final o
   * intoarce. Verdictul supravietuieste fiindca il purtam in mesajul exceptiei.
   *
   * De ce sintetic si nu pe marfa adevarata: proba scade si pune inapoi stoc. Pe
   * un produs real, o rulare intrerupta la mijloc ar lasa stocul gresit — adica
   * santinela ar deveni ea cauza defectului pe care il cauta.
   *
   * ⚠ DOUA marimi, nu una, si asta e tot rostul.
   *
   * Prima forma a probei avea o singura marime, si a picat imediat: cu o singura
   * combinatie, `products.stock_quantity` (care e SUMA) ajunge la zero odata cu
   * ea, deci refuza verificarea de PRODUS si nu se mai ajunge la cea de varianta.
   * Adica proba trecea printr-un drum pe care defectul N-A EXISTAT NICIODATA.
   *
   * Cu doua marimi — una de 1 bucata, alta de 5 — produsul are „stoc" 6 si trece
   * senin, iar singurul lucru care mai poate refuza a doua bucata de PROBA e
   * verificarea pe combinatie. Exact cursa din 18.08.
   */
  begin
    select id into v_biz from businesses where is_published order by created_at limit 1;
    if v_biz is null then
      return jsonb_build_object('ok', false, 'motiv', 'niciun magazin publicat');
    end if;

    insert into products (business_id, name, slug, price, is_active, track_inventory,
                          stock_quantity, page_sections)
    values (v_biz, 'ZZ proba santinela', 'zz-proba-santinela-' || gen_random_uuid()::text,
            10, false, true, 6,
            jsonb_build_object('variants', jsonb_build_object(
              'enabled', true, 'combinations', jsonb_build_array(
                jsonb_build_object('title', 'PROBA',  'enabled', true, 'stock_quantity', 1),
                jsonb_build_object('title', 'PROBA2', 'enabled', true, 'stock_quantity', 5)))))
    returning id into v_pid;

    select stock_quantity into v_prod from products where id = v_pid;
    if v_prod <> 6 then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'stocul produsului = suma marimilor', 'ok', false,
                  'detaliu', format('produsul are %s in loc de 6 — declansatorul de insumare nu si-a facut treaba', v_prod));
    else
      v_pasi := v_pasi || jsonb_build_object('pas', 'stocul produsului = suma marimilor', 'ok', true);
    end if;

    -- ── 1. singura bucata din PROBA se poate lua ──────────────────────────────
    v_r := public.revendica_stoc_complet(
             jsonb_build_array(jsonb_build_object('product_id', v_pid, 'quantity', 1)),
             jsonb_build_array(jsonb_build_object('product_id', v_pid, 'variant_title', 'PROBA', 'quantity', 1)));
    select floor((c->>'stock_quantity')::numeric)::int into v_v
      from products p, lateral jsonb_array_elements(p.page_sections->'variants'->'combinations') c
     where p.id = v_pid and c->>'title' = 'PROBA' limit 1;
    if (v_r->>'ok')::boolean is not true or v_v <> 0 then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'revendicare', 'ok', false,
                  'detaliu', format('raspuns %s, marimea a ramas %s in loc de 0', v_r::text, v_v));
    else
      v_pasi := v_pasi || jsonb_build_object('pas', 'revendicare', 'ok', true);
    end if;

    -- ── 2. A DOUA bucata TREBUIE refuzata, si PE MARIME ───────────────────────
    -- Produsul mai are 5 (din PROBA2), deci verificarea de produs trece. Daca aici
    -- vine `ok:true`, cursa de supravanzare e din nou deschisa.
    v_r := public.revendica_stoc_complet(
             jsonb_build_array(jsonb_build_object('product_id', v_pid, 'quantity', 1)),
             jsonb_build_array(jsonb_build_object('product_id', v_pid, 'variant_title', 'PROBA', 'quantity', 1)));
    if (v_r->>'ok')::boolean is not false then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'a doua bucata din marimea epuizata e REFUZATA', 'ok', false,
                  'detaliu', format('SUPRAVANZARE: a trecut, raspuns %s', v_r::text));
    elsif v_r->>'varianta' is distinct from 'PROBA' then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'a doua bucata din marimea epuizata e REFUZATA', 'ok', false,
                  'detaliu', format('refuzat, dar fara numele marimii: %s', v_r::text));
    else
      v_pasi := v_pasi || jsonb_build_object('pas', 'a doua bucata din marimea epuizata e REFUZATA', 'ok', true);
    end if;

    -- ── 3. anularea comenzii pune marfa inapoi ────────────────────────────────
    insert into orders (business_id, customer_name, customer_phone, order_number, items,
                        shipping_address, subtotal, total, status, stoc_rezervat)
    values (v_biz, 'Proba Santinela', '0700000000', 'ZZ-' || substr(gen_random_uuid()::text, 1, 8),
            '[]'::jsonb, '{}'::jsonb, 10, 10, 'pending',
            jsonb_build_object(
              'produse',  jsonb_build_array(jsonb_build_object('product_id', v_pid, 'quantity', 1)),
              'variante', jsonb_build_array(jsonb_build_object('product_id', v_pid, 'variant_title', 'PROBA', 'quantity', 1))))
    returning id into v_oid;

    v_r := public.aplica_tranzitia_comenzii(v_oid, 'cancelled', null, v_biz);
    select floor((c->>'stock_quantity')::numeric)::int into v_v
      from products p, lateral jsonb_array_elements(p.page_sections->'variants'->'combinations') c
     where p.id = v_pid and c->>'title' = 'PROBA' limit 1;
    if v_r->>'stoc' <> 'eliberat' or v_v <> 1 then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'anularea pune MARIMEA inapoi', 'ok', false,
                  'detaliu', format('stoc=%s, marimea a ramas %s in loc de 1', v_r->>'stoc', v_v));
    else
      v_pasi := v_pasi || jsonb_build_object('pas', 'anularea pune MARIMEA inapoi', 'ok', true);
    end if;

    -- ── 4. reactivarea o ia inapoi ────────────────────────────────────────────
    v_r := public.aplica_tranzitia_comenzii(v_oid, 'confirmed', null, v_biz);
    select floor((c->>'stock_quantity')::numeric)::int into v_v
      from products p, lateral jsonb_array_elements(p.page_sections->'variants'->'combinations') c
     where p.id = v_pid and c->>'title' = 'PROBA' limit 1;
    if v_v <> 0 then
      v_ok := false;
      v_pasi := v_pasi || jsonb_build_object('pas', 'reactivarea scade la loc', 'ok', false,
                  'detaliu', format('marimea a ramas %s in loc de 0', v_v));
    else
      v_pasi := v_pasi || jsonb_build_object('pas', 'reactivarea scade la loc', 'ok', true);
    end if;

    raise exception 'PROBA_GATA:%', jsonb_build_object('ok', v_ok, 'pasi', v_pasi)::text;

  exception when others then
    if sqlerrm like 'PROBA_GATA:%' then
      return substr(sqlerrm, 12)::jsonb;
    end if;
    return jsonb_build_object('ok', false, 'motiv', format('[%s] %s', sqlstate, sqlerrm), 'pasi', v_pasi);
  end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.produse_branduri(p_business uuid)
 RETURNS TABLE(brand text, produse bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with numarate as (
    select x.b, count(*) as n
      from (select nullif(btrim(p.page_sections -> 'google' ->> 'brand'), '') as b
              from public.products p
             where p.business_id = p_business) x
     where x.b is not null
     group by x.b
  )
  select u.brand, u.produse
    from (select n.b as brand, n.n as produse from numarate n
          union all
          select l.name, 0::bigint
            from public.brands l
           where l.business_id = p_business
             and not exists (select 1 from numarate n where lower(n.b) = lower(l.name))) u
   order by lower(u.brand), u.brand;
$function$
;

CREATE OR REPLACE FUNCTION public.produse_nesincronizate_emag(p_business_id uuid, p_rabdare interval DEFAULT '00:10:00'::interval, p_limita integer DEFAULT 50, p_amprente jsonb DEFAULT NULL::jsonb)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select distinct p.id
    from public.products p
    join public.emag_offers o
      on o.product_id = p.id
     and o.business_id = p.business_id
   where p.business_id = p_business_id
     and o.auto_sync = true
     and o.last_synced_at is not null
     and p.updated_at < now() - p_rabdare
     and (
       case
         when p_amprente is null then p.updated_at > o.last_synced_at
         when not (p_amprente ? p.id::text) then false
         when o.amprenta_continut is null then false
         else o.amprenta_continut is distinct from (p_amprente ->> p.id::text)
       end
     )
     and not exists (
       select 1 from public.emag_sync_queue q
        where q.business_id = p_business_id and q.product_id = p.id)
   order by p.id
   limit greatest(1, least(coalesce(p_limita, 50), 500));
$function$
;

CREATE OR REPLACE FUNCTION public.produse_redenumeste_brandul(p_business uuid, p_vechi text, p_nou text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_vechi text := btrim(coalesce(p_vechi, ''));
  v_nou   text := nullif(left(btrim(coalesce(p_nou, '')), 120), '');
  v_vechi_folosit boolean;
begin
  return query
    select * from public.produse_seteaza_brandul(
      p_business,
      array(select p.id from public.products p
             where p.business_id = p_business
               and nullif(btrim(p.page_sections -> 'google' ->> 'brand'), '') = v_vechi),
      v_nou);

  v_vechi_folosit := exists (
    select 1 from public.products p
     where p.business_id = p_business
       and lower(nullif(btrim(p.page_sections -> 'google' ->> 'brand'), '')) = lower(v_vechi));

  if v_nou is not null then
    if exists (select 1 from public.brands l where l.business_id = p_business and lower(l.name) = lower(v_nou)) then
      update public.brands l set name = v_nou
       where l.business_id = p_business and lower(l.name) = lower(v_nou) and l.name <> v_nou;
    elsif not v_vechi_folosit
      and exists (select 1 from public.brands l where l.business_id = p_business and lower(l.name) = lower(v_vechi)) then
      update public.brands l set name = v_nou
       where l.business_id = p_business and lower(l.name) = lower(v_vechi);
    else
      insert into public.brands (business_id, name) values (p_business, v_nou)
        on conflict (business_id, lower(name)) do nothing;
    end if;
  end if;

  delete from public.brands l
   where l.business_id = p_business
     and lower(l.name) = lower(v_vechi)
     and lower(l.name) <> lower(coalesce(v_nou, ''))
     and not v_vechi_folosit;
end $function$
;

CREATE OR REPLACE FUNCTION public.produse_seteaza_brandul(p_business uuid, p_ids uuid[], p_brand text)
 RETURNS SETOF uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  update public.products p
     set page_sections =
           case
             when nullif(btrim(coalesce(p_brand, '')), '') is null then
               case when jsonb_typeof(p.page_sections -> 'google') = 'object'
                    then jsonb_set(p.page_sections, '{google}', (p.page_sections -> 'google') - 'brand')
                    else p.page_sections end
             else
               coalesce(p.page_sections, '{}'::jsonb)
               || jsonb_build_object('google',
                    coalesce(case when jsonb_typeof(p.page_sections -> 'google') = 'object'
                                  then p.page_sections -> 'google' end, '{}'::jsonb)
                    || jsonb_build_object('brand', left(btrim(p_brand), 120)))
           end,
         updated_at = now()
   where p.business_id = p_business and p.id = any(p_ids)
  returning p.id;
$function$
;

CREATE OR REPLACE FUNCTION public.produse_sub_prag(p_business uuid, p_prag integer DEFAULT 5)
 RETURNS TABLE(id uuid, nume text, imagine text, stoc integer, variante jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with aprinse as (
    select p.id, p.name, p.images, p.stock_quantity,
           coalesce(
             (select jsonb_agg(
                       jsonb_build_object(
                         'id',   c ->> 'id',
                         'sku',  nullif(c ->> 'sku', ''),
                         'stoc', public.stoc_combinatie(c),
                         'eticheta', coalesce(nullif(c ->> 'label', ''), nullif(c ->> 'title', ''),
                                              nullif(c ->> 'name', ''), c ->> 'id'))
                       order by public.stoc_combinatie(c))
                from jsonb_array_elements(coalesce(p.page_sections -> 'variants' -> 'combinations', '[]'::jsonb)) c
               where public.combinatie_aprinsa(c) and nullif(c ->> 'id', '') is not null),
             '[]'::jsonb) as combos
      from public.products p
     where p.business_id = p_business and p.is_active and p.track_inventory
  )
  select a.id, a.name,
         (case when jsonb_typeof(a.images) = 'array' then a.images ->> 0 end),
         coalesce(a.stock_quantity, 0), a.combos
    from aprinse a
   where (jsonb_array_length(a.combos) = 0 and coalesce(a.stock_quantity, 0) <= p_prag)
      or exists (select 1 from jsonb_array_elements(a.combos) v where (v ->> 'stoc')::numeric <= p_prag)
   order by coalesce(a.stock_quantity, 0), a.name
   limit 200
$function$
;

CREATE OR REPLACE FUNCTION public.produse_vandute(bid uuid, categorii text[], exclude_ids uuid[] DEFAULT '{}'::uuid[], p_limit integer DEFAULT 4, zile integer DEFAULT 90)
 RETURNS TABLE(product_id uuid, bucati bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p.id, sum(greatest(0, coalesce((l.item->>'quantity')::integer, 0)))::bigint as bucati
  from public.orders o
  cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as l(item)
  join public.products p on p.id::text = (l.item->>'product_id') and p.business_id = bid
  where o.business_id = bid
    and o.created_at >= now() - make_interval(days => greatest(1, least(coalesce(zile, 90), 730)))
    and o.status not in ('cancelled', 'refunded')
    and p.is_active and not p.is_bundle
    and p.category = any (categorii)
    and not (p.id = any (coalesce(exclude_ids, '{}')))
  group by p.id
  order by bucati desc, p.id
  limit greatest(1, least(coalesce(p_limit, 4), 24))
$function$
;

CREATE OR REPLACE FUNCTION public.pune_pauza_ritm_extern(p_cheie text, p_ms integer)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_pana timestamptz;
begin
  if coalesce(btrim(p_cheie), '') = '' then
    raise exception 'cheie de ritm lipsa';
  end if;
  -- ⚠ Plafon de cinci minute: un `Retry-After` urias sau stalcit n-are voie sa opreasca un
  -- magazin pe ore intregi.
  v_pana := now() + make_interval(secs => least(greatest(coalesce(p_ms, 0), 1000), 300000) / 1000.0);

  insert into privat.ritm_extern (cheie, fereastra_ms, folosite, actualizat_la, pauza_pana)
  values (p_cheie, (extract(epoch from clock_timestamp()) * 1000)::bigint, 0, now(), v_pana)
  on conflict (cheie) do update
    set pauza_pana = greatest(coalesce(privat.ritm_extern.pauza_pana, v_pana), v_pana),
        actualizat_la = now()
  returning pauza_pana into v_pana;

  return v_pana;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reclaim_order_discount(p_order_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_discount_id uuid;
  v_phone       text;
  v_email       text;
  v_key         text;
  v_lim         integer;
  v_use_id      uuid;
begin
  select o.discount_id, o.customer_phone, o.customer_email
    into v_discount_id, v_phone, v_email
  from public.orders o
  where o.id = p_order_id
    and o.discount_id is not null
    and o.discount_released_at is not null
  for update;

  if v_discount_id is null then
    return 'nimic';
  end if;

  select per_customer_limit into v_lim from public.discounts where id = v_discount_id;
  v_key := public.discount_customer_key(v_phone, v_email);

  begin
    if v_lim is not null and v_key is null then
      return 'plin';
    end if;

    v_use_id := public.reserve_discount_for_customer(v_discount_id, v_key);
    if v_use_id is null then
      return 'plin';
    end if;

    update public.discounts
    set uses_count = uses_count + 1, updated_at = now()
    where id = v_discount_id
      and (max_uses is null or uses_count < max_uses);

    if not found then
      raise exception 'campania e plina' using errcode = 'P0001';
    end if;

    update public.orders
    set discount_released_at = null,
        discount_use_id = v_use_id
    where id = p_order_id;

    return 'reluat';

  exception
    when sqlstate 'P0001' then
      return 'plin';
  end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.redactorii_blogului()
 RETURNS TABLE(id uuid, full_name text, email text, role text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
  select p.id, p.full_name, u.email::text, p.role
  from public.users_profile p
  join auth.users u on u.id = p.id
  where p.role in ('admin', 'editor')
  order by p.role, p.full_name;
$function$
;

CREATE OR REPLACE FUNCTION public.release_discount_claim(p_use_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_discount_id uuid;
begin
  if p_use_id is null then return false; end if;

  delete from public.discount_customer_uses
  where id = p_use_id
  returning discount_id into v_discount_id;

  if v_discount_id is null then return false; end if;

  update public.discounts
  set uses_count = greatest(uses_count - 1, 0), updated_at = now()
  where id = v_discount_id;

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.release_order_discount(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_discount_id uuid;
  v_use_id      uuid;
begin
  update public.orders
  set discount_released_at = now()
  where id = p_order_id
    and discount_id is not null
    and discount_released_at is null
  returning discount_id, discount_use_id into v_discount_id, v_use_id;

  if v_discount_id is null then
    return false;
  end if;

  if v_use_id is not null then
    perform public.release_discount_claim(v_use_id);
    update public.orders set discount_use_id = null where id = p_order_id;
  else
    update public.discounts
    set uses_count = greatest(uses_count - 1, 0), updated_at = now()
    where id = v_discount_id;
  end if;

  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.repretuieste_pachetele_cu(p_component_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_suma    numeric;
  v_lipsa   integer;
  v_pret    numeric;
  v_procent numeric;
  v_valoare numeric;
begin
  for r in
    select b.id, b.business_id,
           b.page_sections->'bundle' as cfg,
           b.page_sections->'bundle'->>'pricing_mode' as mod
    from public.products b
    where b.is_bundle
      and b.page_sections->'bundle'->'items' @> jsonb_build_array(jsonb_build_object('product_id', p_component_id::text))
  loop
    if coalesce(r.mod, 'fixed') = 'fixed' then
      continue;
    end if;

    v_procent := coalesce((r.cfg->>'discount_percent')::numeric, 0);
    v_valoare := coalesce((r.cfg->>'discount_amount')::numeric, 0);

    select coalesce(sum(round(c.price, 2) * greatest(coalesce((it->>'quantity')::numeric, 1), 1)), 0),
           count(*) filter (where c.id is null)
      into v_suma, v_lipsa
      from jsonb_array_elements(r.cfg->'items') it
      left join public.products c on c.id = (it->>'product_id')::uuid;

    if v_lipsa > 0 or v_suma <= 0 then
      continue;
    end if;

    if r.mod = 'discount_percent' then
      v_pret := round(v_suma * (1 - least(greatest(v_procent, 0), 100) / 100), 2);
    else
      v_pret := round(greatest(v_suma - greatest(v_valoare, 0), 0), 2);
    end if;

    update public.products
    set price = v_pret, compare_at_price = round(v_suma, 2), updated_at = now()
    where id = r.id
      and (price is distinct from v_pret or compare_at_price is distinct from round(v_suma, 2));

    -- Pretul schimbat in baza trebuie sa ajunga si in feeduri, altfel Google
    -- ramane pe cel vechi: exact divergenta pagina-vs-feed pe care o inchide
    -- constatarea 19. Cronul citeste strict din coada, deci pachetul se pune aici.
    -- `where found` — doar cand chiar s-a scris ceva.
    if found then
      insert into public.gmc_sync_queue (business_id, product_id, offer_id, op)
      values (r.business_id, r.id, r.id, 'upsert')
      on conflict (business_id, offer_id, op) do nothing;
    end if;
  end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reserve_discount_for_customer(p_discount_id uuid, p_customer_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  for i in 1..5 loop
    begin
      insert into public.discount_customer_uses (discount_id, business_id, customer_key, ordinal)
      select p_discount_id, d.business_id, p_customer_key,
             1 + coalesce((
               select max(u.ordinal) from public.discount_customer_uses u
               where u.discount_id = p_discount_id
                 and u.customer_key is not distinct from p_customer_key
             ), 0)
      from public.discounts d
      where d.id = p_discount_id
        and (
          coalesce(d.per_customer_limit, case when d.doar_prima_comanda then 1 end) is null
          or p_customer_key is null
          or (
            select count(*) from public.discount_customer_uses u
            where u.discount_id = p_discount_id and u.customer_key = p_customer_key
          ) < coalesce(d.per_customer_limit, case when d.doar_prima_comanda then 1 end)
        )
      returning id into v_id;

      return v_id;

    exception
      when unique_violation then
        v_id := null;
        continue;
    end;
  end loop;

  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reserve_payout_balance(p_user_id uuid, p_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.referral_balance
  set
    available_balance = available_balance - p_amount,
    updated_at = now()
  where user_id = p_user_id
    and available_balance >= p_amount;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reseteaza_limita(p_cheie text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  delete from public.rate_limits where cheie = p_cheie;
$function$
;

CREATE OR REPLACE FUNCTION public.restaureaza_variante_batch(p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r      record;
  v_idx  int;
  v_stoc int;
  v_tip  text;
begin
  for r in
    select (i->>'product_id')::uuid as pid,
           i->>'variant_title'      as titlu,
           greatest(0, coalesce((i->>'quantity')::int, 0)) as cerut
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
     where i->>'product_id' is not null
       and i->>'variant_title' is not null
     order by 1, 2
  loop
    if r.cerut <= 0 then continue; end if;
    perform 1 from products where id = r.pid for update;
    v_idx := null;
    select t.idx,
           floor((t.c->>'stock_quantity')::numeric)::int,
           jsonb_typeof(t.c->'stock_quantity')
      into v_idx, v_stoc, v_tip
    from products p,
         lateral jsonb_array_elements(p.page_sections->'variants'->'combinations')
                 with ordinality as t(c, idx)
    where p.id = r.pid
      and t.c->>'title' = r.titlu
      and (t.c->>'enabled')::boolean is true
      and (t.c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
    order by t.idx
    limit 1;
    if v_idx is null then continue; end if;
    update products p
    set page_sections = jsonb_set(
          p.page_sections,
          array['variants', 'combinations', (v_idx - 1)::text, 'stock_quantity'],
          case when v_tip = 'string' then to_jsonb((v_stoc + r.cerut)::text)
               else to_jsonb(v_stoc + r.cerut) end
        )
    where p.id = r.pid;
  end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.revendica_din_coada(p_coada text, p_limita integer DEFAULT 50, p_lease interval DEFAULT '00:05:00'::interval)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_permise constant text[] := array[
    'gmc_sync_queue', 'olx_sync_queue', 'trendyol_sync_queue', 'aboutyou_sync_queue',
    'emag_sync_queue', 'easysales_sync_queue'];
begin
  /*
   * Ia randuri din coada SI LE INCUIE, ca doua rulari sa nu apuce aceleasi.
   *
   * `for update skip locked` face ca al doilea lucrator sa treaca peste ce e
   * incuiat, in loc sa astepte. `revendicat_pana` e a doua plasa: daca un
   * lucrator moare la mijloc, lacatul dispare odata cu tranzactia, dar marcajul
   * tine randul deoparte cinci minute.
   *
   * Numele tabelei se compune dinamic, deci trece printr-o lista PERMISA.
   *
   * ATENTIE: `as materialized` nu e decor. Cu subinterogarea inline in
   * `where id in (...)`, planificatorul o poate re-evalua in semi-join si LIMIT
   * isi pierde intelesul.
   *
   * === TREI CLAUZE NOI (2026-09-25), TOATE NEUTRE PENTRU CELELALTE PATRU COZI ===
   *
   * next_retry_at - asteptarea crescatoare dupa un refuz. Nullabil fara implicit,
   *   deci pentru gmc/olx/trendyol/aboutyou filtrul e mereu adevarat.
   * abandonat_la  - elementul s-a oprit definitiv, dar NU s-a sters. Idem.
   * prioritate    - not null default 5. Peste o coloana constanta,
   *   order by prioritate, created_at da EXACT aceeasi ordine ca inainte.
   *
   * ATENTIE: parantezele din jurul primei conditii sunt OBLIGATORII. Fara ele, and
   * leaga mai strans decat or, si orice rand nerevendicat ar fi trecut peste
   * asteptare si peste abandon.
   */
  if not (p_coada = any(v_permise)) then
    raise exception 'coada necunoscuta: %', p_coada;
  end if;

  return query execute format($f$
    with alese as materialized (
      select c.id from public.%I c
       where (c.revendicat_pana is null or c.revendicat_pana < now())
         and (c.next_retry_at is null or c.next_retry_at <= now())
         and c.abandonat_la is null
       order by c.prioritate, c.created_at
       limit $2
       for update skip locked)
    update public.%I q
       set revendicat_pana = now() + $1
      from alese a
     where q.id = a.id
    returning to_jsonb(q.*)
  $f$, p_coada, p_coada) using p_lease, p_limita;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.revendica_stoc_batch(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_cerute jsonb;
  r        record;
  v_track  boolean;
  v_stoc   int;
  v_nume   text;
begin
  select coalesce(jsonb_agg(jsonb_build_object('pid', pid, 'qty', qty) order by pid), '[]'::jsonb)
    into v_cerute
  from (
    select (i->>'product_id')::uuid as pid,
           sum(greatest(0, coalesce((i->>'quantity')::int, 0)))::int as qty
    from jsonb_array_elements(p_items) i
    where i->>'product_id' is not null
    group by 1
  ) t
  where qty > 0;

  for r in select (e->>'pid')::uuid as pid, (e->>'qty')::int as qty
           from jsonb_array_elements(v_cerute) e
  loop
    select p.track_inventory, p.stock_quantity, p.name
      into v_track, v_stoc, v_nume
    from products p
    where p.id = r.pid
    for update;

    if not found or v_track is not true or v_stoc is null then
      continue;
    end if;

    if v_stoc < r.qty then
      return jsonb_build_object(
        'ok', false, 'produs', r.pid, 'nume', v_nume, 'disponibil', greatest(0, v_stoc)
      );
    end if;
  end loop;

  for r in select (e->>'pid')::uuid as pid, (e->>'qty')::int as qty
           from jsonb_array_elements(v_cerute) e
  loop
    update products
    set stock_quantity = stock_quantity - r.qty
    where id = r.pid
      and track_inventory = true
      and stock_quantity is not null;
  end loop;

  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.revendica_stoc_comanda(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_rez jsonb; r record; v_negative jsonb := '[]'::jsonb; v_nou int; v_v jsonb;
begin
  update public.orders set stoc_eliberat_la = null
   where id = p_order_id and stoc_eliberat_la is not null and stoc_rezervat is not null
  returning stoc_rezervat into v_rez;
  if v_rez is null then return jsonb_build_object('fel','nimic'); end if;

  for r in
    select (e->>'product_id')::uuid as pid,
           sum(greatest(0, coalesce((e->>'quantity')::int,0)))::int as qty
      from jsonb_array_elements(coalesce(v_rez->'produse','[]'::jsonb)) e
     where e->>'product_id' is not null group by 1
    having sum(greatest(0, coalesce((e->>'quantity')::int,0))) > 0 order by 1
  loop
    update products set stock_quantity = stock_quantity - r.qty
     where id = r.pid and track_inventory = true and stock_quantity is not null
    returning stock_quantity into v_nou;
    if v_nou is not null and v_nou < 0 then
      v_negative := v_negative || jsonb_build_object('product_id', r.pid, 'stoc', v_nou);
    end if;
  end loop;

  v_v := public.scade_variante_raportat(coalesce(v_rez->'variante','[]'::jsonb));
  if jsonb_array_length(coalesce(v_v->'lipsa','[]'::jsonb)) > 0 then
    v_negative := v_negative || (v_v->'lipsa');
  end if;
  return jsonb_build_object('fel','revendicat','negative', v_negative);
end; $function$
;

CREATE OR REPLACE FUNCTION public.revendica_stoc_complet(p_produse jsonb, p_variante jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_prod  jsonb;
  v_var   jsonb;
  r       record;
  v_track boolean;
  v_stoc  int;
  v_nume  text;
  v_idx   int;
  v_tip   text;
begin
  select coalesce(jsonb_agg(jsonb_build_object('pid', pid, 'qty', qty) order by pid), '[]'::jsonb)
    into v_prod
  from (
    select (i->>'product_id')::uuid as pid,
           sum(greatest(0, coalesce((i->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_produse, '[]'::jsonb)) i
     where i->>'product_id' is not null
     group by 1
  ) t
  where qty > 0;

  select coalesce(jsonb_agg(jsonb_build_object('pid', pid, 'titlu', titlu, 'qty', qty)
                            order by pid, titlu), '[]'::jsonb)
    into v_var
  from (
    select (i->>'product_id')::uuid as pid,
           i->>'variant_title'      as titlu,
           sum(greatest(0, coalesce((i->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_variante, '[]'::jsonb)) i
     where i->>'product_id' is not null
       and i->>'variant_title' is not null
     group by 1, 2
  ) t
  where qty > 0;

  for r in
    select pid from (
      select (e->>'pid')::uuid as pid from jsonb_array_elements(v_prod) e
      union
      select (e->>'pid')::uuid as pid from jsonb_array_elements(v_var) e
    ) t order by pid
  loop
    perform 1 from products where id = r.pid for update;
  end loop;

  for r in select (e->>'pid')::uuid as pid, (e->>'qty')::int as qty
             from jsonb_array_elements(v_prod) e
  loop
    select p.track_inventory, p.stock_quantity, p.name
      into v_track, v_stoc, v_nume
      from products p where p.id = r.pid;

    if not found or v_track is not true or v_stoc is null then continue; end if;

    if v_stoc < r.qty then
      return jsonb_build_object(
        'ok', false, 'produs', r.pid, 'nume', v_nume, 'disponibil', greatest(0, v_stoc));
    end if;
  end loop;

  for r in select (e->>'pid')::uuid as pid, e->>'titlu' as titlu, (e->>'qty')::int as qty
             from jsonb_array_elements(v_var) e
  loop
    v_idx := null;
    select t.idx, floor((t.c->>'stock_quantity')::numeric)::int, p.name
      into v_idx, v_stoc, v_nume
      from products p,
           lateral jsonb_array_elements(p.page_sections->'variants'->'combinations')
                   with ordinality as t(c, idx)
     where p.id = r.pid
       and t.c->>'title' = r.titlu
       and (t.c->>'enabled')::boolean is true
       and (t.c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
     order by t.idx
     limit 1;

    if v_idx is null then continue; end if;

    if v_stoc < r.qty then
      return jsonb_build_object(
        'ok', false, 'produs', r.pid, 'nume', v_nume,
        'varianta', r.titlu, 'disponibil', greatest(0, v_stoc));
    end if;
  end loop;

  for r in select (e->>'pid')::uuid as pid, (e->>'qty')::int as qty
             from jsonb_array_elements(v_prod) e
  loop
    update products
       set stock_quantity = stock_quantity - r.qty
     where id = r.pid and track_inventory = true and stock_quantity is not null;
  end loop;

  for r in select (e->>'pid')::uuid as pid, e->>'titlu' as titlu, (e->>'qty')::int as qty
             from jsonb_array_elements(v_var) e
  loop
    v_idx := null;
    select t.idx,
           floor((t.c->>'stock_quantity')::numeric)::int,
           jsonb_typeof(t.c->'stock_quantity')
      into v_idx, v_stoc, v_tip
      from products p,
           lateral jsonb_array_elements(p.page_sections->'variants'->'combinations')
                   with ordinality as t(c, idx)
     where p.id = r.pid
       and t.c->>'title' = r.titlu
       and (t.c->>'enabled')::boolean is true
       and (t.c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
     order by t.idx
     limit 1;
    if v_idx is null then continue; end if;

    update products p
       set page_sections = jsonb_set(
             p.page_sections,
             array['variants', 'combinations', (v_idx - 1)::text, 'stock_quantity'],
             case when v_tip = 'string' then to_jsonb((v_stoc - r.qty)::text)
                  else to_jsonb(v_stoc - r.qty) end)
     where p.id = r.pid;
  end loop;

  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.rezerva_operatie_externa(p_business_id uuid, p_order_id uuid, p_fel text, p_furnizor text, p_cheie text, p_tinta text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_biz    uuid;
  v_numar  text;
  v_id     uuid;
  v_ex     public.operatii_externe%rowtype;
  v_tinta  text := nullif(btrim(coalesce(p_tinta, '')), '');
  v_nul constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if coalesce(btrim(p_cheie), '') = '' then
    return jsonb_build_object('rezervat', false, 'motiv', 'fara cheie');
  end if;

  if p_business_id is null and p_order_id is not null then
    return jsonb_build_object('rezervat', false, 'motiv', 'comanda fara magazin');
  end if;

  if p_order_id is not null then
    select o.business_id, o.order_number into v_biz, v_numar
      from public.orders o
     where o.id = p_order_id;

    if not found then
      return jsonb_build_object('rezervat', false, 'motiv', 'comanda negasita');
    end if;
    if v_biz is distinct from p_business_id then
      return jsonb_build_object('rezervat', false, 'motiv', 'alt magazin');
    end if;
  end if;

  insert into public.operatii_externe
    (business_id, order_id, order_number, fel, furnizor, cheie, incercari, tinta_idempotenta)
  values
    (p_business_id, p_order_id, v_numar, p_fel, p_furnizor, p_cheie, 1, v_tinta)
  on conflict do nothing
  returning id into v_id;

  if v_id is not null then
    return jsonb_build_object('rezervat', true, 'id', v_id);
  end if;

  update public.operatii_externe o
     set incercari     = o.incercari + 1,
         actualizat_la = now()
   where coalesce(o.business_id, v_nul) = coalesce(p_business_id, v_nul)
     and o.cheie = p_cheie
     and o.stare in ('in_curs', 'reusit', 'necunoscut')
  returning o.* into v_ex;

  if found then
    return jsonb_build_object(
      'rezervat',          false,
      'motiv',             v_ex.stare,
      'id',                v_ex.id,
      'referinta_externa', v_ex.referinta_externa,
      'detalii',           v_ex.detalii,
      'incercari',         v_ex.incercari,
      'ultima_eroare',     v_ex.ultima_eroare,
      'creat_la',          v_ex.creat_la
    );
  end if;

  -- ⚠ ALT CURIER TINE DEJA COMANDA ASTA.
  --
  -- Se ajunge aici cand insertul a fost respins de `operatii_externe_awb_viu_pe_comanda_idx`
  -- iar cheia noastra nu exista: adica randul blocant e al ALTUI furnizor. Acelasi furnizor
  -- ar fi fost prins mai sus, pe cheie, fiindca `cheieOperatie` e determinista.
  --
  -- ⚠ Ramura e ingradita la `fel = 'awb'` si sare peste cheile de retur, ca sa nu schimbe
  -- nimic pentru facturi, plati, ridicari sau pentru AWB-ul de retur.
  if p_fel = 'awb' and p_order_id is not null and p_cheie not like 'retur:%' then
    select * into v_ex
      from public.operatii_externe o
     where o.order_id = p_order_id
       and o.fel = 'awb'
       and o.cheie not like 'retur:%'
       and o.stare in ('in_curs', 'reusit', 'necunoscut')
     limit 1;

    if found then
      return jsonb_build_object(
        'rezervat',          false,
        'motiv',             'alt_curier',
        'id',                v_ex.id,
        'stare',             v_ex.stare,
        'furnizor',          v_ex.furnizor,
        'referinta_externa', v_ex.referinta_externa,
        'creat_la',          v_ex.creat_la,
        'ultima_eroare',     v_ex.ultima_eroare
      );
    end if;
  end if;

  if v_tinta is not null then
    select * into v_ex
      from public.operatii_externe o
     where coalesce(o.business_id, v_nul) = coalesce(p_business_id, v_nul)
       and o.furnizor = p_furnizor
       and o.fel = p_fel
       and o.tinta_idempotenta = v_tinta
       and o.stare in ('in_curs', 'necunoscut')
     limit 1;

    if found then
      return jsonb_build_object(
        'rezervat',      false,
        'motiv',         'alta_intentie',
        'id',            v_ex.id,
        'stare',         v_ex.stare,
        'creat_la',      v_ex.creat_la,
        'ultima_eroare', v_ex.ultima_eroare
      );
    end if;
  end if;

  return jsonb_build_object('rezervat', false, 'motiv', 'cursa');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.saga_elibereaza_apelul(p_business_id uuid, p_detinator uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from privat.saga_apel_in_curs
   where business_id = p_business_id
     and detinator = p_detinator;
$function$
;

CREATE OR REPLACE FUNCTION public.saga_ocupa_apelul(p_business_id uuid, p_detinator uuid, p_secunde integer DEFAULT 120)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ocupat boolean;
begin
  if p_business_id is null or p_detinator is null then
    return false;
  end if;
  insert into privat.saga_apel_in_curs as a (business_id, detinator, pana_la)
  values (p_business_id, p_detinator,
          now() + make_interval(secs => greatest(10, least(coalesce(p_secunde, 120), 600))))
  on conflict (business_id) do update
     set detinator = excluded.detinator,
         pana_la   = excluded.pana_la
   where a.pana_la < now()
      or a.detinator = excluded.detinator
  returning true into v_ocupat;
  return coalesce(v_ocupat, false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.saga_roteste_cheia(p_business_id uuid, p_cheie_veche text, p_cheie_noua text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n integer;
begin
  if coalesce(p_cheie_noua, '') = '' or coalesce(p_cheie_veche, '') = '' then
    return false;
  end if;
  update privat.store_settings s
     set saga_config = jsonb_set(s.saga_config, '{api_key}', to_jsonb(privat.cripteaza(p_cheie_noua)))
   where s.business_id = p_business_id
     and jsonb_typeof(s.saga_config) = 'object'
     and privat.decripteaza(s.saga_config ->> 'api_key') = p_cheie_veche;
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.scade_din_rezervat(p_rez jsonb, p_produse_minus jsonb, p_variante_minus jsonb, p_produse_necesar jsonb DEFAULT '[]'::jsonb, p_variante_necesar jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with rez_p as (
    select e->>'product_id' as pid,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_rez->'produse', '[]'::jsonb)) e
     where e->>'product_id' is not null
     group by 1
  ),
  min_p as (
    select e->>'product_id' as pid,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_produse_minus, '[]'::jsonb)) e
     where e->>'product_id' is not null
     group by 1
  ),
  nec_p as (
    select e->>'product_id' as pid,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_produse_necesar, '[]'::jsonb)) e
     where e->>'product_id' is not null
     group by 1
  ),
  calc_p as (
    -- Se poate elibera cel mult ce prisoseste peste ce mai datoreaza comanda.
    select r.pid,
           least(coalesce(m.qty, 0), greatest(0, r.qty - coalesce(n.qty, 0)))         as eliberat,
           r.qty - least(coalesce(m.qty, 0), greatest(0, r.qty - coalesce(n.qty, 0))) as ramas
      from rez_p r
      left join min_p m on m.pid = r.pid
      left join nec_p n on n.pid = r.pid
  ),
  rez_v as (
    select e->>'product_id' as pid, e->>'variant_title' as titlu,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_rez->'variante', '[]'::jsonb)) e
     where e->>'product_id' is not null and e->>'variant_title' is not null
     group by 1, 2
  ),
  min_v as (
    select e->>'product_id' as pid, e->>'variant_title' as titlu,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_variante_minus, '[]'::jsonb)) e
     where e->>'product_id' is not null and e->>'variant_title' is not null
     group by 1, 2
  ),
  nec_v as (
    select e->>'product_id' as pid, e->>'variant_title' as titlu,
           sum(greatest(0, coalesce((e->>'quantity')::int, 0)))::int as qty
      from jsonb_array_elements(coalesce(p_variante_necesar, '[]'::jsonb)) e
     where e->>'product_id' is not null and e->>'variant_title' is not null
     group by 1, 2
  ),
  calc_v as (
    select r.pid, r.titlu,
           least(coalesce(m.qty, 0), greatest(0, r.qty - coalesce(n.qty, 0)))         as eliberat,
           r.qty - least(coalesce(m.qty, 0), greatest(0, r.qty - coalesce(n.qty, 0))) as ramas
      from rez_v r
      left join min_v m on m.pid = r.pid and m.titlu = r.titlu
      left join nec_v n on n.pid = r.pid and n.titlu = r.titlu
  )
  select jsonb_build_object(
    'rezervat', jsonb_build_object(
      'produse', coalesce((select jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', ramas) order by pid)
                             from calc_p where ramas > 0), '[]'::jsonb),
      'variante', coalesce((select jsonb_agg(jsonb_build_object('product_id', pid, 'variant_title', titlu, 'quantity', ramas) order by pid, titlu)
                             from calc_v where ramas > 0), '[]'::jsonb)),
    'produse', coalesce((select jsonb_agg(jsonb_build_object('product_id', pid, 'quantity', eliberat) order by pid)
                           from calc_p where eliberat > 0), '[]'::jsonb),
    'variante', coalesce((select jsonb_agg(jsonb_build_object('product_id', pid, 'variant_title', titlu, 'quantity', eliberat) order by pid, titlu)
                           from calc_v where eliberat > 0), '[]'::jsonb));
$function$
;

CREATE OR REPLACE FUNCTION public.scade_variante_raportat(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r record; v_idx int; v_stoc int; v_tip text; v_luat int;
  v_lipsa jsonb := '[]'::jsonb; v_consumat jsonb := '[]'::jsonb;
begin
  for r in
    select (i->>'product_id')::uuid as pid, i->>'variant_title' as titlu,
           greatest(0, coalesce((i->>'quantity')::int, 0)) as cerut
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
     where i->>'product_id' is not null and i->>'variant_title' is not null
     order by 1, 2
  loop
    if r.cerut <= 0 then continue; end if;
    perform 1 from products where id = r.pid for update;
    v_idx := null;
    select t.idx, floor((t.c->>'stock_quantity')::numeric)::int, jsonb_typeof(t.c->'stock_quantity')
      into v_idx, v_stoc, v_tip
      from products p, lateral jsonb_array_elements(p.page_sections->'variants'->'combinations')
                              with ordinality as t(c, idx)
     where p.id = r.pid and t.c->>'title' = r.titlu
       and (t.c->>'enabled')::boolean is true
       and (t.c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
     order by t.idx limit 1;
    if v_idx is null then continue; end if;

    -- Cat s-a luat CU ADEVARAT: la plafonare, mai putin decat s-a cerut.
    v_luat := least(r.cerut, greatest(0, v_stoc));
    if v_stoc < r.cerut then
      v_lipsa := v_lipsa || jsonb_build_object(
        'product_id', r.pid, 'variant_title', r.titlu, 'cerut', r.cerut, 'disponibil', v_stoc);
    end if;
    if v_luat > 0 then
      v_consumat := v_consumat || jsonb_build_object(
        'product_id', r.pid, 'variant_title', r.titlu, 'quantity', v_luat);
    end if;

    update products p
       set page_sections = jsonb_set(p.page_sections,
             array['variants','combinations',(v_idx - 1)::text,'stock_quantity'],
             case when v_tip = 'string' then to_jsonb(greatest(0, v_stoc - r.cerut)::text)
                  else to_jsonb(greatest(0, v_stoc - r.cerut)) end)
     where p.id = r.pid;
  end loop;
  return jsonb_build_object('lipsa', v_lipsa, 'consumat', v_consumat);
end; $function$
;

CREATE OR REPLACE FUNCTION public.scrie_variante_daca_neschimbat(p_business uuid, p_product uuid, p_asteptat jsonb, p_nou jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_curent jsonb;
begin
  select page_sections into v_curent
    from products
   where id = p_product and business_id = p_business
     for update;

  if not found then return 'lipsa'; end if;
  if v_curent is distinct from p_asteptat then return 'schimbat'; end if;

  update products set page_sections = p_nou
   where id = p_product and business_id = p_business;

  return 'scris';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.semnatura_cuvant(w text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  select string_agg(c, '' order by c) from regexp_split_to_table(w, '') c
$function$
;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.site_analytics_breakdown(bid uuid, t_from timestamp with time zone)
 RETURNS TABLE(event_type text, device text, source text, cnt bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select a.event_type, a.device, a.source, count(*)::bigint as cnt
  from public.site_analytics a
  where a.business_id = bid
    and a.created_at >= t_from
  group by 1, 2, 3
$function$
;

CREATE OR REPLACE FUNCTION public.site_analytics_breakdown_zile(bid uuid, p_zile integer)
 RETURNS TABLE(event_type text, device text, source text, cnt bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with fereastra as (
    select ((now() at time zone 'Europe/Bucharest')::date
            - (greatest(coalesce(p_zile, 30), 1) - 1)) as de_la,
           (now() at time zone 'Europe/Bucharest')::date as azi
  ),
  toate as (
    select s.event_type, s.device, s.source, s.nr::bigint as cnt
      from public.business_daily_stats s, fereastra f
     where s.business_id = bid and s.zi >= f.de_la and s.zi < f.azi
    union all
    select a.event_type, coalesce(a.device, ''), coalesce(a.source, ''), 1::bigint
      from public.site_analytics a, fereastra f
     where a.business_id = bid
       and (a.created_at at time zone 'Europe/Bucharest')::date = f.azi
  )
  select t.event_type, t.device, t.source, sum(t.cnt)::bigint
    from toate t
   group by 1, 2, 3
$function$
;

CREATE OR REPLACE FUNCTION public.sms_audienta_rezumat(p_business uuid, p_filtre jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with a as (select * from sms_audienta_toti(p_business, p_filtre))
  select jsonb_build_object(
    'primesc', (select count(*) from a where valid and not dezabonat),
    'dezabonati', (select count(*) from a where valid and dezabonat),
    'invalide', (select count(*) from a where not valid),
    'exemple', coalesce((
      select jsonb_agg(jsonb_build_object('prenume', e.prenume, 'telefon', e.telefon, 'comenzi', e.comenzi))
      from (select * from a where valid and not dezabonat order by ultima desc nulls last limit 5) e
    ), '[]'::jsonb)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.sms_audienta_toti(p_business uuid, p_filtre jsonb)
 RETURNS TABLE(telefon text, prenume text, comenzi integer, ultima timestamp with time zone, valid boolean, dezabonat boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with directe as (
    select o.*
    from orders o
    where o.business_id = p_business
      and not coalesce(o.order_source ? 'marketplace', false)
      and o.shipping_address->>'source' is null
      and coalesce(btrim(o.customer_phone), '') <> ''
  ),
  potrivite as (
    select normalize_phone(d.customer_phone) as tel, d.customer_name, d.created_at
    from directe d
    where (p_filtre->>'date_from' is null or d.created_at >= (p_filtre->>'date_from')::date)
      and (p_filtre->>'date_to' is null or d.created_at < (p_filtre->>'date_to')::date + 1)
      and (p_filtre->>'min_amount' is null or d.total >= (p_filtre->>'min_amount')::numeric)
      and (case
            when jsonb_array_length(coalesce(p_filtre->'order_statuses', '[]'::jsonb)) > 0
              then d.status in (select jsonb_array_elements_text(p_filtre->'order_statuses'))
            else d.status not in ('cancelled', 'refunded')
          end)
      and (jsonb_array_length(coalesce(p_filtre->'counties', '[]'::jsonb)) = 0
           or d.shipping_address->>'county' in (select jsonb_array_elements_text(p_filtre->'counties')))
      and (coalesce(p_filtre->>'categorie', '') = '' or exists (
            select 1
            from jsonb_array_elements(case when jsonb_typeof(d.items) = 'array' then d.items else '[]'::jsonb end) it
            join products p on p.id::text = it->>'product_id' and p.business_id = p_business
            where p.category = p_filtre->>'categorie'))
  ),
  ultima_oricare as (
    select normalize_phone(d.customer_phone) as tel, max(d.created_at) as ultima
    from directe d
    where d.status not in ('cancelled', 'refunded')
    group by 1
  ),
  pe_om as (
    select p.tel, count(*)::integer as comenzi,
           (array_agg(p.customer_name order by p.created_at desc))[1] as nume
    from potrivite p
    group by p.tel
  )
  select po.tel,
         nullif(split_part(btrim(coalesce(po.nume, '')), ' ', 1), ''),
         po.comenzi,
         u.ultima,
         po.tel ~ '^7[0-9]{8}$',
         exists (select 1 from sms_optout x where x.business_id = p_business and normalize_phone(x.phone) = po.tel)
  from pe_om po
  left join ultima_oricare u on u.tel = po.tel
  where (p_filtre->>'min_comenzi' is null or po.comenzi >= (p_filtre->>'min_comenzi')::integer)
    and (p_filtre->>'inactivi_zile' is null
         or coalesce(u.ultima, 'epoch'::timestamptz) < now() - make_interval(days => (p_filtre->>'inactivi_zile')::integer))
$function$
;

CREATE OR REPLACE FUNCTION public.sms_campanie_inchide_intrerupte(p_campaign uuid)
 RETURNS integer
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with u as (
    update sms_campaign_destinatari
    set stare = 'necunoscut', eroare = 'Trimitere întreruptă: nu știm dacă mesajul a plecat, deci nu îl retrimitem.'
    where campaign_id = p_campaign and stare = 'in_lucru' and luat_la < now() - interval '10 minutes'
    returning 1
  )
  select count(*)::integer from u
$function$
;

CREATE OR REPLACE FUNCTION public.sms_campanie_stare(p_campaign uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'de_trimis', count(*) filter (where d.stare = 'de_trimis'),
    'in_lucru', count(*) filter (where d.stare = 'in_lucru'),
    'trimis', count(*) filter (where d.stare = 'trimis'),
    'esuat', count(*) filter (where d.stare = 'esuat'),
    'sarit', count(*) filter (where d.stare = 'sarit'),
    'necunoscut', count(*) filter (where d.stare = 'necunoscut'),
    'livrate', (select count(*) from notice_sms_log l where l.campaign_id = p_campaign and l.delivery_status = 'delivered'),
    'nelivrate', (select count(*) from notice_sms_log l where l.campaign_id = p_campaign and l.delivery_status = 'failed' and l.success),
    'cost_eurocenti', (select coalesce(sum(l.cost_eurocenti), 0) from notice_sms_log l where l.campaign_id = p_campaign)
  )
  from sms_campaign_destinatari d
  where d.campaign_id = p_campaign
$function$
;

CREATE OR REPLACE FUNCTION public.sms_ia_lot(p_campaign uuid, p_n integer)
 RETURNS TABLE(id bigint, telefon text, prenume text)
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update sms_campaign_destinatari d
  set stare = 'in_lucru', luat_la = now()
  where d.id in (
    select x.id from sms_campaign_destinatari x
    where x.campaign_id = p_campaign and x.stare = 'de_trimis'
    order by x.id
    limit greatest(1, least(coalesce(p_n, 25), 200))
    for update skip locked
  )
  returning d.id, d.telefon, d.prenume
$function$
;

CREATE OR REPLACE FUNCTION public.sms_pregateste_campanie(p_campaign uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_biz uuid;
  v_filtre jsonb;
  v_n integer;
  v_sariti integer;
begin
  select c.business_id, coalesce(c.filters, '{}'::jsonb) into v_biz, v_filtre
  from sms_campaigns c where c.id = p_campaign;
  if v_biz is null then raise exception 'campanie inexistenta: %', p_campaign; end if;

  insert into sms_campaign_destinatari (campaign_id, business_id, telefon, prenume)
  select p_campaign, v_biz, t.telefon, t.prenume
  from sms_audienta_toti(v_biz, v_filtre) t
  where t.valid and not t.dezabonat
  on conflict (campaign_id, telefon) do nothing;
  get diagnostics v_n = row_count;

  select count(*) into v_sariti from sms_audienta_toti(v_biz, v_filtre) t where t.valid and t.dezabonat;

  update sms_campaigns
  set recipient_count = v_n, sariti = v_sariti, actualizata_la = now()
  where id = p_campaign;
  return v_n;
end
$function$
;

CREATE OR REPLACE FUNCTION public.sms_statistici(p_business uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'luna_trimise', (select count(*) from notice_sms_log l where l.business_id = p_business and l.provider = 'smso' and l.success
                      and l.trigger_key = 'campanie' and l.created_at >= date_trunc('month', now() at time zone 'Europe/Bucharest') at time zone 'Europe/Bucharest'),
    'luna_cost_eurocenti', (select coalesce(sum(l.cost_eurocenti), 0) from notice_sms_log l where l.business_id = p_business and l.provider = 'smso'
                      and l.trigger_key = 'campanie' and l.created_at >= date_trunc('month', now() at time zone 'Europe/Bucharest') at time zone 'Europe/Bucharest'),
    'livrate_30', (select count(*) from notice_sms_log l where l.business_id = p_business and l.provider = 'smso' and l.trigger_key = 'campanie'
                      and l.delivery_status = 'delivered' and l.created_at >= now() - interval '30 days'),
    'nelivrate_30', (select count(*) from notice_sms_log l where l.business_id = p_business and l.provider = 'smso' and l.trigger_key = 'campanie'
                      and l.success and l.delivery_status = 'failed' and l.created_at >= now() - interval '30 days'),
    'dezabonati', (select count(*) from sms_optout x where x.business_id = p_business)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.sterge_comanda(p_order_id uuid, p_business_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_cupon text; v_biz uuid; v_stoc text := 'nimic'; v_bool boolean;
begin
  select discount_code, business_id into v_cupon, v_biz
    from public.orders where id = p_order_id for update;
  if not found then return jsonb_build_object('gasit', false); end if;
  if p_business_id is not null and v_biz is distinct from p_business_id then
    return jsonb_build_object('gasit', false, 'motiv', 'alt magazin');
  end if;

  if v_cupon is not null then v_bool := public.release_order_discount(p_order_id); end if;
  v_stoc := coalesce(public.elibereaza_stoc_comanda(p_order_id), 'nimic');
  delete from public.orders where id = p_order_id;
  return jsonb_build_object('gasit', true, 'stoc', v_stoc);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.stoc_combinatie(p_combinatie jsonb)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select case when p_combinatie ->> 'stock_quantity' ~ '^-?[0-9]+(\.[0-9]+)?$'
                then (p_combinatie ->> 'stock_quantity')::numeric else 0 end
$function$
;

CREATE OR REPLACE FUNCTION public.sync_product_stock_from_variants()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_active   int;
  v_cu_numar int;
  v_suma     int;
begin
  if tg_op = 'UPDATE'
     and new.page_sections->'variants' is not distinct from old.page_sections->'variants' then
    return new;
  end if;

  if coalesce((new.page_sections->'variants'->>'enabled')::boolean, false) is not true
     or jsonb_typeof(new.page_sections->'variants'->'combinations') <> 'array' then
    return new;
  end if;

  select count(*) filter (where (c->>'enabled')::boolean is true),
         count(*) filter (where (c->>'enabled')::boolean is true
                            and (c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'),
         coalesce(sum(case when (c->>'enabled')::boolean is true
                            and (c->>'stock_quantity') ~ '^\s*\d+(\.\d+)?\s*$'
                           then floor((c->>'stock_quantity')::numeric)::int end), 0)
    into v_active, v_cu_numar, v_suma
  from jsonb_array_elements(new.page_sections->'variants'->'combinations') as c;

  if v_active = 0 or v_cu_numar <> v_active then
    return new;
  end if;

  new.stock_quantity := v_suma;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.themarketer_dezaboneaza(p_business uuid, p_emailuri text[], p_motiv text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_scrise integer;
begin
  if p_motiv not in ('dezabonare', 'email_respins', 'reclamatie_spam') then
    raise exception 'motiv necunoscut: %', p_motiv;
  end if;
  if cardinality(coalesce(p_emailuri, '{}')) > 5000 then
    raise exception 'prea multe adrese intr-un apel: %', cardinality(p_emailuri);
  end if;

  insert into public.recovery_optout (business_id, email, motiv)
  select distinct on (lower(btrim(e))) p_business, lower(btrim(e)), p_motiv
    from unnest(p_emailuri) as u(e)
   where e is not null
     and btrim(e) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     and length(btrim(e)) <= 254
  on conflict (business_id, lower(email)) do nothing;

  get diagnostics v_scrise = row_count;
  return v_scrise;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.themarketer_emailurile_clientilor(bid uuid, p_keys text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct x.e), '{}')
    from (
      select lower(btrim(o.customer_email)) as e
        from public.orders o
       where o.business_id = bid
         and nullif(btrim(o.customer_email), '') is not null
         and coalesce(nullif(btrim(o.order_source ->> 'marketplace'), ''), '') = ''
         and public.order_customer_key(o.customer_phone, o.customer_email, o.id) = any(coalesce(p_keys, '{}'))
      union
      select lower(btrim(c.email))
        from public.customers c
       where c.business_id = bid
         and c.key = any(coalesce(p_keys, '{}'))
         and nullif(btrim(c.email), '') is not null
    ) x;
$function$
;

CREATE OR REPLACE FUNCTION public.touch_customers()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.touch_stock_feed_sources()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trafic_panou(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la)),
  azi as (select (now() at time zone 'Europe/Bucharest')::date as zi),
  strans as (
    select z.zi, z.vizitatori, z.sesiuni, z.afisari, z.sesiuni_cu_comanda
      from public.analitice_zilnic z, azi
     where z.business_id = p_business and z.zi < azi.zi
  ),
  bruta as (
    select azi.zi,
           count(distinct a.visitor_id)::int as vizitatori,
           count(distinct a.session_id)::int as sesiuni,
           count(*) filter (where a.event_type = 'visit')::int as afisari,
           count(distinct a.session_id) filter (where a.event_type = 'purchase')::int as sesiuni_cu_comanda
      from azi
      left join public.site_analytics a
        on a.business_id = p_business
       and a.session_id is not null
       and (a.created_at at time zone 'Europe/Bucharest')::date = azi.zi
     group by azi.zi
  ),
  toate as (
    select * from strans
    union all
    select * from bruta where sesiuni > 0
  ),
  acum as (
    select coalesce(sum(vizitatori), 0)::int as vizitatori,
           coalesce(sum(sesiuni), 0)::int as sesiuni,
           coalesce(sum(afisari), 0)::int as afisari,
           coalesce(sum(sesiuni_cu_comanda), 0)::int as sesiuni_cu_comanda
      from toate, f where zi between f.de_la and f.pana_la
  ),
  inainte as (
    select coalesce(sum(vizitatori), 0)::int as vizitatori,
           coalesce(sum(sesiuni), 0)::int as sesiuni,
           coalesce(sum(afisari), 0)::int as afisari,
           coalesce(sum(sesiuni_cu_comanda), 0)::int as sesiuni_cu_comanda
      from toate, f where zi between f.de_la_ant and f.pana_la_ant
  )
  select jsonb_build_object(
    'interval', jsonb_build_object('de_la', (select de_la from f), 'pana_la', (select pana_la from f)),
    'interval_anterior', jsonb_build_object('de_la', (select de_la_ant from f), 'pana_la', (select pana_la_ant from f)),
    'total', (select to_jsonb(acum) from acum),
    'total_anterior', (select to_jsonb(inainte) from inainte),
    'serie', (select coalesce(jsonb_agg(jsonb_build_object(
                       'bucata', t.zi, 'sesiuni', t.sesiuni, 'vizitatori', t.vizitatori,
                       'afisari', t.afisari, 'sesiuni_cu_comanda', t.sesiuni_cu_comanda)
                     order by t.zi), '[]'::jsonb)
                from toate t, f where t.zi between f.de_la and f.pana_la)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.trafic_pe_sursa(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date)
 RETURNS TABLE(sursa text, dispozitiv text, sesiuni integer, sesiuni_cu_comanda integer, vanzari numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la))
  select coalesce(nullif(s.source, ''), 'direct') as sursa,
         coalesce(nullif(s.device, ''), 'necunoscut') as dispozitiv,
         sum(s.sesiuni)::int,
         sum(s.sesiuni_cu_comanda)::int,
         round(sum(s.vanzari), 2)
    from public.analitice_zilnic_sursa s, f
   where s.business_id = p_business
     and s.zi between f.de_la and f.pana_la
   group by 1, 2
   order by 3 desc
$function$
;

CREATE OR REPLACE FUNCTION public.trendyol_comenzi_de_facturat(p_business_id uuid, p_limita integer DEFAULT 10, p_de_la integer DEFAULT 0)
 RETURNS TABLE(order_id uuid, shipment_package_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select t.order_id, t.shipment_package_id
    from public.trendyol_orders t
    join public.orders o on o.id = t.order_id and o.business_id = t.business_id
   where t.business_id = p_business_id
     and t.order_id is not null
     and t.invoice_uploaded_at is null
     -- Numai cele care CHIAR au factura emisa. Fara filtrul asta, comenzile fara factura
     -- ocupau fereastra la nesfarsit si o factura emisa mai tarziu nu mai ajungea niciodata.
     and (
       (o.smartbill_invoice_number is not null and o.smartbill_invoice_url is not null)
       or (o.oblio_invoice_number is not null and o.oblio_invoice_link is not null)
       or (o.fgo_invoice_number is not null and o.fgo_invoice_link is not null)
       -- Facturis n-are link: PDF-ul se cere prin API, dupa cheie. Numarul trebuie sa fie citit.
       or (o.facturis_invoice_key is not null and o.facturis_invoice_number is not null)
       -- La fel Factureaza.ro si easybill. ⚠ Documentul din sandbox-ul Factureaza.ro (cheia `test:`)
       -- RAMANE in lista, dinadins: garda din cod (`facturaDeTest`) il opreste cu un mesaj in jurnal,
       -- ca la fGO. Scos de aici, comanda ar fi asteptat in tacere, fara ca omul sa afle de ce.
       or (o.factureaza_invoice_key is not null and o.factureaza_invoice_number is not null)
       or (o.easybill_invoice_key is not null and o.easybill_invoice_number is not null)
     )
     -- Nu se factureaza in lei o comanda care n-a fost in lei.
     and coalesce(o.order_source->>'currency', 'RON') = 'RON'
   order by t.order_id
   offset greatest(0, p_de_la)
   limit greatest(1, least(coalesce(p_limita, 10), 100));
$function$
;

CREATE OR REPLACE FUNCTION public.trendyol_magazine_cu_loturi_deschise()
 RETURNS TABLE(business_id uuid, cate bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select b.business_id, count(*) as cate
    from public.trendyol_batches b
   where b.status in ('pending', 'processing', 'retry')
   group by b.business_id
   order by b.business_id;
$function$
;

CREATE OR REPLACE FUNCTION public.trendyol_magazine_de_reconciliat()
 RETURNS TABLE(business_id uuid, cate bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select l.business_id, count(*) as cate
    from public.trendyol_listings l
   where l.status in ('pending', 'created', 'approved', 'active', 'rejected')
   group by l.business_id
   order by l.business_id;
$function$
;

CREATE OR REPLACE FUNCTION public.trendyol_repune_stoc_retur(p_business_id uuid, p_claim_item_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_linie public.trendyol_claim_items%rowtype;
  v_listing_id uuid;
  v_variant_title text;
  v_product_id uuid;
begin
  select * into v_linie
    from public.trendyol_claim_items
   where business_id = p_business_id
     and claim_item_id = p_claim_item_id
   for update;

  if not found then
    return jsonb_build_object('stare', 'lipsa', 'pus', 0);
  end if;

  if v_linie.repus_in_stoc_la is not null then
    return jsonb_build_object('stare', 'deja', 'pus', 0);
  end if;

  if v_linie.claim_item_status is null then
    return jsonb_build_object('stare', 'status-necunoscut', 'pus', 0);
  end if;

  if v_linie.claim_item_status = 'Created' then
    return jsonb_build_object('stare', 'marfa-n-a-ajuns', 'pus', 0);
  end if;

  if v_linie.claim_item_status <> 'Accepted' then
    return jsonb_build_object(
      'stare',
      case
        when v_linie.decizie = 'accepted' then 'asteapta-confirmarea'
        when v_linie.claim_item_status in ('Rejected', 'Cancelled') then 'retur-incheiat-altfel'
        else 'retur-nehotarat'
      end,
      'pus', 0);
  end if;

  if coalesce(v_linie.barcode, '') = '' then
    return jsonb_build_object('stare', 'fara-cod', 'pus', 0);
  end if;

  select v.listing_id, v.variant_title into v_listing_id, v_variant_title
    from public.trendyol_variants v
   where v.business_id = p_business_id
     and v.barcode = v_linie.barcode
   limit 1;

  if v_listing_id is null then
    return jsonb_build_object('stare', 'cod-nelegat', 'pus', 0);
  end if;

  select l.product_id into v_product_id
    from public.trendyol_listings l
   where l.id = v_listing_id;

  if v_product_id is null then
    return jsonb_build_object('stare', 'fara-produs', 'pus', 0);
  end if;

  if coalesce(v_variant_title, '') <> '' then
    perform public.elibereaza_stoc_complet(
      '[]'::jsonb,
      jsonb_build_array(jsonb_build_object(
        'product_id', v_product_id, 'variant_title', v_variant_title, 'quantity', v_linie.quantity)));
  else
    perform public.elibereaza_stoc_complet(
      jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', v_linie.quantity)),
      '[]'::jsonb);
  end if;

  update public.trendyol_claim_items
     set repus_in_stoc_la = now(), updated_at = now()
   where id = v_linie.id;

  return jsonb_build_object('stare', 'pus', 'pus', v_linie.quantity);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_catalog_cuvinte_murdar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'UPDATE' and new.cauta_norm is not distinct from old.cauta_norm then
    return new;
  end if;
  insert into public.catalog_cuvinte_murdar (business_id, marcat_la)
  select b.id, now() from public.businesses b
   where b.id = coalesce(new.business_id, old.business_id)
  on conflict (business_id) do update set marcat_la = now();
  return coalesce(new, old);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_catalog_proiectie()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_doar_stoc boolean := false;
begin
  v_id := coalesce(new.id, old.id);

  if (tg_op = 'DELETE') or not coalesce(new.is_active, false) then
    delete from public.catalog_produs where product_id = v_id;
    delete from public.catalog_murdar where product_id = v_id;
    update public.catalog_produs cp
       set fara_stoc = public.catalog_fara_stoc(cp.product_id)
     where cp.is_bundle
       and exists (
         select 1 from public.products b
          where b.id = cp.product_id
            and b.page_sections->'bundle'->'items'
                @> jsonb_build_array(jsonb_build_object('product_id', v_id::text)));
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    v_doar_stoc :=
      coalesce(old.is_active, false)
      and new.name             is not distinct from old.name
      and new.description  is not distinct from old.description
      and new.category     is not distinct from old.category
      and new.tags         is not distinct from old.tags
      and new.price        is not distinct from old.price
      and new.page_sections is not distinct from old.page_sections
      and new.images       is not distinct from old.images
      and new.slug         is not distinct from old.slug
      and new.sku          is not distinct from old.sku;
  end if;

  insert into public.catalog_produs as cp (
    product_id, business_id, name, slug, category, prima_imagine,
    price, compare_at_price, is_featured, is_bundle, track_inventory, stock_quantity,
    sort_order, creat, are_imagine, fara_stoc, price_min, price_max, proiectat_la)
  values (
    new.id, new.business_id, new.name, new.slug, new.category,
    nullif(new.images->>0, ''),
    new.price, new.compare_at_price,
    coalesce(new.is_featured, false), coalesce(new.is_bundle, false),
    coalesce(new.track_inventory, false), new.stock_quantity,
    coalesce(new.sort_order, 0), new.created_at,
    coalesce(jsonb_array_length(coalesce(new.images, '[]'::jsonb)), 0) > 0,
    public.catalog_fara_stoc(new.id),
    new.price, new.price, null)
  on conflict (product_id) do update set
    business_id      = excluded.business_id,
    name             = excluded.name,
    slug             = excluded.slug,
    category         = excluded.category,
    prima_imagine    = excluded.prima_imagine,
    price            = excluded.price,
    compare_at_price = excluded.compare_at_price,
    is_featured      = excluded.is_featured,
    is_bundle        = excluded.is_bundle,
    track_inventory  = excluded.track_inventory,
    stock_quantity   = excluded.stock_quantity,
    sort_order       = excluded.sort_order,
    creat            = excluded.creat,
    are_imagine      = excluded.are_imagine,
    fara_stoc        = excluded.fara_stoc,
    proiectat_la     = cp.proiectat_la;

  if tg_op <> 'INSERT' and not coalesce(new.is_bundle, false) then
    update public.catalog_produs cp
       set fara_stoc = public.catalog_fara_stoc(cp.product_id)
     where cp.business_id = new.business_id
       and cp.is_bundle
       and exists (
         select 1 from public.products b
          where b.id = cp.product_id
            and b.page_sections->'bundle'->'items'
                @> jsonb_build_array(jsonb_build_object('product_id', new.id::text)));
  end if;

  if tg_op = 'INSERT' or not v_doar_stoc then
    insert into public.catalog_murdar (product_id, business_id)
    values (new.id, new.business_id)
    on conflict (product_id) do update set marcat_la = now();
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_catalog_rezumat_murdar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  insert into public.catalog_rezumat_murdar (business_id, marcat_la)
  select b.id, now() from public.businesses b
   where b.id = coalesce(new.business_id, old.business_id)
  on conflict (business_id) do update set marcat_la = now();
  return coalesce(new, old);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_categorii_rezumat_murdar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  insert into public.catalog_rezumat_murdar (business_id, marcat_la)
  select b.id, now() from public.businesses b
   where b.id = coalesce(new.business_id, old.business_id)
  on conflict (business_id) do update set marcat_la = now();
  return coalesce(new, old);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_generatia_cozii()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  new.generation := old.generation + 1;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.trg_repretuieste_pachetele()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.repretuieste_pachetele_cu(new.id);
  return new;
end; $function$
;

CREATE OR REPLACE FUNCTION public.unaccent(regdictionary, text)
 RETURNS text
 LANGUAGE c
 STABLE PARALLEL SAFE STRICT
AS '$libdir/unaccent', $function$unaccent_dict$function$
;

CREATE OR REPLACE FUNCTION public.unaccent(text)
 RETURNS text
 LANGUAGE c
 STABLE PARALLEL SAFE STRICT
AS '$libdir/unaccent', $function$unaccent_dict$function$
;

CREATE OR REPLACE FUNCTION public.unaccent_init(internal)
 RETURNS internal
 LANGUAGE c
 PARALLEL SAFE
AS '$libdir/unaccent', $function$unaccent_init$function$
;

CREATE OR REPLACE FUNCTION public.unaccent_lexize(internal, internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 PARALLEL SAFE
AS '$libdir/unaccent', $function$unaccent_lexize$function$
;

CREATE OR REPLACE FUNCTION public.update_domain_orders_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_support_ticket_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_tool_avg_rating()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE tools
  SET
    avg_rating = (SELECT COALESCE(AVG(rating), 0) FROM tool_ratings WHERE tool_id = COALESCE(NEW.tool_id, OLD.tool_id)),
    rating_count = (SELECT COUNT(*) FROM tool_ratings WHERE tool_id = COALESCE(NEW.tool_id, OLD.tool_id))
  WHERE id = COALESCE(NEW.tool_id, OLD.tool_id);
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.vanzari_detaliu(p_business uuid, p_fel text DEFAULT '30z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date, p_canal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la)),
  toate as (
    select o.id, o.status, o.total, o.subtotal, o.shipping_cost, o.vat_amount,
           o.items,
           coalesce(o.discount_amount, 0) + coalesce(o.card_discount_amount, 0)
             + coalesce(o.cod_discount_amount, 0) + coalesce(o.offer_discount_amount, 0) as reduceri,
           coalesce(o.cod_fee_amount, 0) as taxa_ramburs,
           coalesce(o.order_source ->> 'marketplace', 'magazin') as canal
      from f, public.orders o
     where o.business_id = p_business
       and o.created_at >= ((f.de_la)::timestamp at time zone 'Europe/Bucharest')
       and o.created_at <  (((f.pana_la + 1))::timestamp at time zone 'Europe/Bucharest')
       and (
         p_canal is null
         or (p_canal = 'magazin' and o.order_source ->> 'marketplace' is null)
         or (p_canal <> 'magazin' and o.order_source ->> 'marketplace' = p_canal)
       )
  ),
  bune as (select * from toate where status not in ('cancelled', 'refunded')),
  linii as (
    select b.id,
           it ->> 'product_id' as product_id,
           coalesce(nullif(p.name, ''), nullif(it ->> 'name', ''), 'Produs sters') as nume,
           coalesce(nullif(p.category, ''), 'Fara categorie') as categorie,
           coalesce((it ->> 'quantity')::numeric, 0) as bucati,
           coalesce((it ->> 'price')::numeric, 0) * coalesce((it ->> 'quantity')::numeric, 0) as valoare
      from bune b
      cross join lateral jsonb_array_elements(coalesce(b.items, '[]'::jsonb)) it
      left join public.products p
        on p.business_id = p_business
       and p.id::text = (it ->> 'product_id')
  )
  select jsonb_build_object(
    'sumar', (
      select jsonb_build_object(
        'comenzi',      (select count(*) from bune),
        'vanzari',      round(coalesce((select sum(total) from bune), 0), 2),
        'produse',      round(coalesce((select sum(subtotal) from bune), 0), 2),
        'transport',    round(coalesce((select sum(shipping_cost) from bune), 0), 2),
        'reduceri',     round(coalesce((select sum(reduceri) from bune), 0), 2),
        'taxa_ramburs', round(coalesce((select sum(taxa_ramburs) from bune), 0), 2),
        'tva',          round(coalesce((select sum(vat_amount) from bune), 0), 2),
        'bucati',       coalesce((select sum(bucati) from linii), 0),
        'anulate',      (select count(*) from toate where status = 'cancelled'),
        'rambursate',   (select count(*) from toate where status = 'refunded'),
        'pierdute',     round(coalesce((select sum(total) from toate where status in ('cancelled', 'refunded')), 0), 2)
      )
    ),
    'produse', (
      select coalesce(jsonb_agg(x order by x.vanzari desc), '[]'::jsonb) from (
        select product_id, nume,
               sum(bucati)::numeric as bucati,
               round(sum(valoare), 2) as vanzari,
               count(distinct id)::int as comenzi
          from linii group by 1, 2 order by 4 desc limit 15
      ) x
    ),
    'categorii', (
      select coalesce(jsonb_agg(x order by x.vanzari desc), '[]'::jsonb) from (
        select categorie,
               sum(bucati)::numeric as bucati,
               round(sum(valoare), 2) as vanzari,
               count(distinct id)::int as comenzi
          from linii group by 1 order by 3 desc limit 15
      ) x
    ),
    'canale', (
      select coalesce(jsonb_agg(x order by x.vanzari desc), '[]'::jsonb) from (
        select canal, count(*)::int as comenzi, round(sum(total), 2) as vanzari
          from bune group by 1
      ) x
    ),
    'statusuri', (
      select coalesce(jsonb_agg(x order by x.comenzi desc), '[]'::jsonb) from (
        select status, count(*)::int as comenzi, round(sum(total), 2) as vanzari
          from toate group by 1
      ) x
    )
  )
$function$
;

CREATE OR REPLACE FUNCTION public.vanzari_panou(p_business uuid, p_fel text DEFAULT '7z'::text, p_de_la date DEFAULT NULL::date, p_pana_la date DEFAULT NULL::date, p_canal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f0 as (select * from public.fereastra_vanzari(p_fel, p_de_la, p_pana_la)),
  f as (
    select de_la, pana_la, de_la_ant, pana_la_ant, granulatie,
           case granulatie when 'zi' then 'day' when 'saptamana' then 'week' else 'month' end as gpg,
           case granulatie when 'zi' then interval '1 day'
                           when 'saptamana' then interval '1 week'
                           else interval '1 month' end as pas
      from f0
  ),
  comenzi as (
    select
      case when (o.created_at at time zone 'Europe/Bucharest')::date >= f.de_la then 'acum' else 'inainte' end as fereastra,
      date_trunc(f.gpg, (o.created_at at time zone 'Europe/Bucharest'))::date as bucata,
      o.total
      from f
      join public.orders o on o.business_id = p_business
       and o.status not in ('cancelled', 'refunded')
       and o.created_at >= ((least(f.de_la, f.de_la_ant))::timestamp at time zone 'Europe/Bucharest')
       and o.created_at <  (((f.pana_la + 1))::timestamp at time zone 'Europe/Bucharest')
       and (
         p_canal is null
         or (p_canal = 'magazin' and o.order_source ->> 'marketplace' is null)
         or (p_canal <> 'magazin' and o.order_source ->> 'marketplace' = p_canal)
       )
       and ((o.created_at at time zone 'Europe/Bucharest')::date between f.de_la and f.pana_la
         or (o.created_at at time zone 'Europe/Bucharest')::date between f.de_la_ant and f.pana_la_ant)
  ),
  adunate as (
    select fereastra, bucata, round(coalesce(sum(total), 0), 2) as vanzari, count(*)::int as nr
      from comenzi group by 1, 2
  ),
  bucati_acum as (
    select generate_series(
             date_trunc((select gpg from f), (select de_la from f)::timestamp),
             (select pana_la from f)::timestamp,
             (select pas from f))::date as bucata
  ),
  bucati_inainte as (
    select generate_series(
             date_trunc((select gpg from f), (select de_la_ant from f)::timestamp),
             (select pana_la_ant from f)::timestamp,
             (select pas from f))::date as bucata
  )
  select jsonb_build_object(
    'granulatie', (select granulatie from f),
    'interval', jsonb_build_object('de_la', (select de_la from f), 'pana_la', (select pana_la from f)),
    'interval_anterior', jsonb_build_object('de_la', (select de_la_ant from f), 'pana_la', (select pana_la_ant from f)),
    'serie', (select coalesce(jsonb_agg(jsonb_build_object(
                       'bucata', b.bucata,
                       'vanzari', coalesce(a.vanzari, 0),
                       'comenzi', coalesce(a.nr, 0)) order by b.bucata), '[]'::jsonb)
                from bucati_acum b
                left join adunate a on a.bucata = b.bucata and a.fereastra = 'acum'),
    'serie_anterioara', (select coalesce(jsonb_agg(jsonb_build_object(
                       'bucata', b.bucata,
                       'vanzari', coalesce(a.vanzari, 0),
                       'comenzi', coalesce(a.nr, 0)) order by b.bucata), '[]'::jsonb)
                from bucati_inainte b
                left join adunate a on a.bucata = b.bucata and a.fereastra = 'inainte'),
    'total', (select jsonb_build_object('vanzari', coalesce(sum(vanzari), 0), 'comenzi', coalesce(sum(nr), 0))
                from adunate where fereastra = 'acum'),
    'total_anterior', (select jsonb_build_object('vanzari', coalesce(sum(vanzari), 0), 'comenzi', coalesce(sum(nr), 0))
                from adunate where fereastra = 'inainte')
  )
$function$
;

CREATE OR REPLACE FUNCTION public.vezi_ritm_extern(p_cheie text, p_fereastra_ms integer DEFAULT 1000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'privat', 'pg_temp'
AS $function$
declare
  v_acum bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_fer  bigint;
  v_fol  int;
begin
  select fereastra_ms, folosite into v_fer, v_fol
    from privat.ritm_extern where cheie = p_cheie;

  if v_fer is null or v_acum - v_fer >= p_fereastra_ms then
    return jsonb_build_object('folosite', 0, 'fereastra_ms', v_acum);
  end if;
  return jsonb_build_object('folosite', v_fol, 'fereastra_ms', v_fer);
end;
$function$
;

-- ── TABELE ────────────────────────────────────────────────
create table if not exists privat.campuri_secrete (
  coloana text not null,
  cale text not null);

create table if not exists privat.cont_cod (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  cont_id uuid,
  scop text not null,
  fel text not null,
  destinatie text not null,
  cod_hash text not null,
  incercari integer default 0 not null,
  expira_la timestamp with time zone not null,
  folosit_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  ip text,
  provocare_hash text,
  parola_hash text);

create table if not exists privat.cont_comanda (
  order_id uuid not null,
  business_id uuid not null,
  cont_id uuid not null,
  temei text not null,
  vedere text default 'redusa'::text not null,
  revendicat_la timestamp with time zone default now() not null);

create table if not exists privat.cont_contact (
  id uuid default gen_random_uuid() not null,
  cont_id uuid not null,
  business_id uuid not null,
  fel text not null,
  valoare_bruta text not null,
  valoare text not null,
  verificat_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null);

create table if not exists privat.cont_contact_blocat (
  business_id uuid not null,
  fel text not null,
  valoare text not null,
  motiv text not null,
  expira_la timestamp with time zone default (now() + '1 year'::interval) not null,
  creat_la timestamp with time zone default now() not null);

create table if not exists privat.cont_cumparator (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  nume text default ''::text not null,
  epoca_sesiunii integer default 1 not null,
  sters_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  parola_hash text,
  parola_schimbata_la timestamp with time zone,
  suspendat_la timestamp with time zone,
  telefon text,
  adresa jsonb);

create table if not exists privat.cont_dispozitiv (
  id uuid default gen_random_uuid() not null,
  cont_id uuid not null,
  business_id uuid not null,
  jeton_hash text not null,
  creat_la timestamp with time zone default now() not null,
  folosit_la timestamp with time zone default now() not null,
  expira_la timestamp with time zone not null);

create table if not exists privat.cont_instiintare (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  cont_id uuid,
  canal text not null,
  destinatie text not null,
  sablon text not null,
  date jsonb default '{}'::jsonb not null,
  incercari integer default 0 not null,
  trimisa_la timestamp with time zone,
  ultima_eroare text,
  creata_la timestamp with time zone default now() not null);

create table if not exists privat.cont_jurnal (
  id bigint generated always as identity not null,
  business_id uuid not null,
  cont_id uuid,
  fapta text not null,
  detalii jsonb default '{}'::jsonb not null,
  ip inet,
  creat_la timestamp with time zone default now() not null);

create table if not exists privat.cont_poza (
  cont_id uuid not null,
  business_id uuid not null,
  imagine bytea not null,
  schimbata_la timestamp with time zone default now() not null);

create table if not exists privat.cont_sesiune (
  id uuid default gen_random_uuid() not null,
  cont_id uuid not null,
  business_id uuid not null,
  jeton_hash text not null,
  epoca integer not null,
  creata_la timestamp with time zone default now() not null,
  inactiva_dupa timestamp with time zone not null,
  expira_la timestamp with time zone not null,
  incheiata_la timestamp with time zone,
  motiv_incheiere text,
  ip inet);

create table if not exists privat.esafe_20261123_categorii_inainte (
  business_id uuid,
  luata_la timestamp with time zone,
  produse jsonb,
  categorii jsonb,
  harta_gmc jsonb);

create table if not exists privat.esafe_20261123_trepte_inainte (
  id uuid,
  slug text,
  quantity_tiers jsonb,
  updated_at timestamp with time zone);

create table if not exists privat.esafe_20261126_variante_inainte (
  id uuid,
  sku text,
  variants jsonb,
  stock_quantity integer,
  updated_at timestamp with time zone,
  copiat_la timestamp with time zone);

create table if not exists privat.ritm_extern (
  cheie text not null,
  fereastra_ms bigint not null,
  folosite integer default 0 not null,
  actualizat_la timestamp with time zone default now() not null,
  pauza_pana timestamp with time zone);

create table if not exists privat.saga_apel_in_curs (
  business_id uuid not null,
  detinator uuid not null,
  pana_la timestamp with time zone not null);

create table if not exists privat.store_settings (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  currency text default 'RON'::text not null,
  shipping_enabled boolean default true not null,
  free_shipping_threshold numeric(10,2),
  default_shipping_cost numeric(10,2) default 20 not null,
  shipping_zones jsonb default '[]'::jsonb not null,
  payment_methods jsonb default '[{"type": "cash_on_delivery", "label": "Ramburs la curier", "enabled": true}]'::jsonb not null,
  min_order_amount numeric(10,2),
  store_policies jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  page_content jsonb default '{}'::jsonb not null,
  order_number_format text default 'sequential'::text not null,
  order_counter integer default 0 not null,
  vat_enabled boolean default false not null,
  vat_rate numeric(5,2) default 19 not null,
  prices_include_vat boolean default true not null,
  show_vat_breakdown boolean default true not null,
  notifications_config jsonb default '{}'::jsonb not null,
  smso_config jsonb,
  smartbill_config jsonb,
  stripe_config jsonb,
  netopia_config jsonb,
  woot_config jsonb,
  colete_config jsonb,
  oblio_config jsonb,
  fgo_config jsonb,
  cargus_config jsonb,
  dpd_config jsonb,
  fan_courier_config jsonb,
  sameday_config jsonb,
  marketing_config jsonb,
  ipay_config jsonb,
  abandoned_cart_enabled boolean default false not null,
  abandoned_cart_automation jsonb default '{}'::jsonb not null,
  google_merchant_config jsonb default '{}'::jsonb not null,
  card_discount_config jsonb default '{}'::jsonb not null,
  cookie_banner_config jsonb,
  notice_config jsonb,
  google_analytics_config jsonb default '{}'::jsonb not null,
  mailchimp_config jsonb,
  brevo_config jsonb,
  klaviyo_config jsonb,
  returns_config jsonb default '{}'::jsonb not null,
  klarna_config jsonb,
  revolut_config jsonb,
  olx_config jsonb default '{}'::jsonb not null,
  aboutyou_config jsonb default '{}'::jsonb not null,
  trendyol_config jsonb default '{}'::jsonb not null,
  email_config jsonb default '{}'::jsonb not null,
  cod_discount_config jsonb default '{}'::jsonb not null,
  shipping_classes jsonb default '[]'::jsonb not null,
  shipping_rules jsonb default '[]'::jsonb not null,
  storefront_design jsonb default '{}'::jsonb not null,
  storefront_design_draft jsonb,
  storefront_design_pub_at timestamp with time zone,
  cod_fee_config jsonb,
  show_vat_label boolean default true not null,
  gls_config jsonb,
  pallex_config jsonb,
  ecolet_config jsonb,
  facebook_feeds jsonb,
  posta_config jsonb,
  innoship_config jsonb,
  packeta_config jsonb,
  smartship_config jsonb,
  shipo_config jsonb,
  fedex_config jsonb,
  ups_config jsonb,
  dhl_config jsonb,
  emag_config jsonb default '{}'::jsonb not null,
  gpsr_config jsonb default '{}'::jsonb not null,
  pepita_config jsonb default '{}'::jsonb not null,
  meta_capi_config jsonb,
  tiktok_capi_config jsonb,
  cont_client_config jsonb default '{}'::jsonb not null,
  curiera_config jsonb,
  epacket_config jsonb,
  easysales_config jsonb default '{}'::jsonb not null,
  tbi_config jsonb,
  facturis_config jsonb,
  factureaza_config jsonb,
  easybill_config jsonb,
  saga_config jsonb,
  themarketer_config jsonb,
  suport_config jsonb);

create table if not exists privat.suporti_numar_20261117_speckless_inainte (
  id uuid,
  business_id uuid,
  name text,
  slug text,
  external_id text,
  description text,
  tags jsonb,
  page_sections jsonb,
  updated_at timestamp with time zone,
  copiat_la timestamp with time zone);

create table if not exists privat.vetdepo_20261114_emag_offers (
  id uuid,
  business_id uuid,
  product_id uuid,
  emag_id bigint,
  variant_title text,
  family_id bigint,
  family_type_id integer,
  part_number text,
  part_number_key text,
  ean text,
  category_id integer,
  brand text,
  status text,
  validation_status integer,
  offer_validation_status integer,
  translation_validation_status integer,
  doc_errors jsonb,
  issues jsonb,
  error text,
  ownership integer,
  number_of_offers integer,
  buy_button_rank integer,
  best_offer_sale_price numeric(12,4),
  auto_sync boolean,
  creat_de_edinio boolean,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  deriva jsonb,
  nume_emag text,
  raspuns_brut jsonb,
  imagini_la_ei integer,
  status_la_ei integer,
  stoc_la_ei integer,
  amprenta_continut text);

create table if not exists privat.vetdepo_20261114_emag_sync_queue (
  id uuid,
  business_id uuid,
  product_id uuid,
  offer_id text,
  op text,
  attempts integer,
  last_error text,
  created_at timestamp with time zone,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint,
  pauze integer,
  generation bigint);

create table if not exists privat.vetdepo_20261114_trendyol_listings (
  id uuid,
  business_id uuid,
  product_id uuid,
  product_main_id text,
  status text,
  brand_id integer,
  category_id integer,
  attributes jsonb,
  dimensional_weight numeric(10,2),
  cargo_company_id integer,
  rejection_reasons jsonb,
  issues jsonb,
  error text,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  inventory_retries integer,
  auto_inventory boolean,
  ty_content_id bigint,
  creat_de_edinio boolean,
  sgr_units integer,
  country_of_origin text,
  arhivat_la timestamp with time zone,
  sters_cerut_la timestamp with time zone,
  sters_eroare text);

create table if not exists privat.vetdepo_20261114_trendyol_sync_queue (
  id uuid,
  business_id uuid,
  product_id uuid,
  offer_id text,
  op text,
  attempts integer,
  last_error text,
  created_at timestamp with time zone,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint,
  generation bigint);

create table if not exists privat.vetdepo_20261114_trendyol_variants (
  id uuid,
  listing_id uuid,
  business_id uuid,
  product_id uuid,
  barcode text,
  stock_code text,
  attributes jsonb,
  quantity integer,
  list_price numeric(12,2),
  sale_price numeric(12,2),
  vat_rate numeric(5,2),
  ty_status text,
  enabled boolean,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  variant_title text,
  exista_la_ei boolean);

create table if not exists privat.vetdepo_20261115_emag_offers (
  id uuid,
  business_id uuid,
  product_id uuid,
  emag_id bigint,
  variant_title text,
  family_id bigint,
  family_type_id integer,
  part_number text,
  part_number_key text,
  ean text,
  category_id integer,
  brand text,
  status text,
  validation_status integer,
  offer_validation_status integer,
  translation_validation_status integer,
  doc_errors jsonb,
  issues jsonb,
  error text,
  ownership integer,
  number_of_offers integer,
  buy_button_rank integer,
  best_offer_sale_price numeric(12,4),
  auto_sync boolean,
  creat_de_edinio boolean,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  deriva jsonb,
  nume_emag text,
  raspuns_brut jsonb,
  imagini_la_ei integer,
  status_la_ei integer,
  stoc_la_ei integer,
  amprenta_continut text);

create table if not exists privat.vetdepo_20261115_emag_sync_queue (
  id uuid,
  business_id uuid,
  product_id uuid,
  offer_id text,
  op text,
  attempts integer,
  last_error text,
  created_at timestamp with time zone,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint,
  pauze integer,
  generation bigint);

create table if not exists privat.vetdepo_20261115_produse_inainte (
  id uuid,
  sku text,
  slug text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  description text,
  updated_at timestamp with time zone,
  copiat_la timestamp with time zone);

create table if not exists privat.vetdepo_20261123_preturi_inainte (
  id uuid,
  slug text,
  sku text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  is_bundle boolean,
  updated_at timestamp with time zone);

create table if not exists privat.vetdepo_20261123_trepte_inainte (
  id uuid,
  slug text,
  quantity_tiers jsonb,
  updated_at timestamp with time zone);

create table if not exists privat.zz_repere_perf_20260804 (
  masurat_la timestamp with time zone default now(),
  eticheta text,
  apeluri bigint,
  ms_total bigint);

create table if not exists public.abandoned_carts (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  session_id text not null,
  source text default 'cart'::text not null,
  customer_name text,
  email text,
  phone text,
  items jsonb default '[]'::jsonb not null,
  item_count integer default 0 not null,
  subtotal numeric default 0 not null,
  status text default 'open'::text not null,
  order_id uuid,
  converted_at timestamp with time zone,
  recovery_email_sent_at timestamp with time zone,
  recovery_sms_sent_at timestamp with time zone,
  recovery_count integer default 0 not null,
  last_activity_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  automation_step integer default 0 not null,
  last_recovery_at timestamp with time zone,
  ignorat_la timestamp with time zone);

create table if not exists public.aboutyou_batches (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  batch_request_id text,
  kind text not null,
  status text default 'pending'::text not null,
  attempts integer default 0 not null,
  related_ids jsonb default '[]'::jsonb not null,
  result_summary jsonb,
  submitted_at timestamp with time zone default now() not null,
  polled_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  poll_errors integer default 0 not null,
  next_poll_at timestamp with time zone,
  tranzient_de_la timestamp with time zone,
  alarma_scrisa_la timestamp with time zone,
  intent_id uuid,
  trimis_la timestamp with time zone,
  generatie integer,
  citit_la timestamp with time zone,
  transe integer);

create table if not exists public.aboutyou_bulk_jobs (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  op text not null,
  dupa uuid,
  status_filtru text,
  doar_trimise boolean default false not null,
  puse integer default 0 not null,
  status text default 'deschis'::text not null,
  last_error text,
  creat_la timestamp with time zone default now() not null,
  atins_la timestamp with time zone default now() not null,
  terminat_la timestamp with time zone);

create table if not exists public.aboutyou_ceas_stare (
  business_id uuid not null,
  style_key text not null,
  generatie integer default 0 not null,
  dorit text,
  actualizat_la timestamp with time zone default now() not null,
  aprobat_odata boolean default false not null);

create table if not exists public.aboutyou_intentii (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid not null,
  creat_la timestamp with time zone default now() not null,
  recuperari integer default 0 not null,
  op text default 'upsert'::text not null,
  status text default 'deschis'::text not null,
  last_error text);

create table if not exists public.aboutyou_listari_scoase (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  style_key text not null,
  product_id uuid,
  status_generatie integer default 0 not null,
  scos_la timestamp with time zone default now() not null,
  reasertari integer default 0 not null);

create table if not exists public.aboutyou_listings (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  style_key text not null,
  status text default 'draft'::text not null,
  ay_master_id text,
  brand_id integer,
  category_id integer,
  color_id integer,
  material_composition jsonb default '[]'::jsonb not null,
  country_of_origin text,
  hs_code text,
  size_option_name text,
  rejection_reasons jsonb default '[]'::jsonb not null,
  issues jsonb default '[]'::jsonb not null,
  error text,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  attributes jsonb default '[]'::jsonb not null,
  stare_dinainte text,
  generatie integer default 0 not null,
  remote_poate_exista boolean default false not null,
  catalog_confirmat_la timestamp with time zone,
  stoc_confirmat_la timestamp with time zone,
  pret_confirmat_la timestamp with time zone,
  status_dorit text,
  status_generatie integer default 0 not null,
  aprobat_odata boolean default false not null);

create table if not exists public.aboutyou_orders (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  aboutyou_order_number text not null,
  shop_country text,
  fulfillment_type text,
  status text default 'open'::text not null,
  items jsonb default '[]'::jsonb not null,
  last_synced_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  anulate_eliberate jsonb default '[]'::jsonb not null,
  reintrebat_la timestamp with time zone,
  raw jsonb);

create table if not exists public.aboutyou_retururi (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  aboutyou_order_number text not null,
  order_id uuid,
  sku text not null,
  product_id uuid,
  variant_title text,
  nume_produs text,
  quantity integer default 1 not null,
  repus_in_stoc_la timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  linie_cheie text not null);

create table if not exists public.aboutyou_sku_istoric (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  sku text not null,
  product_id uuid,
  variant_title text,
  scos_la timestamp with time zone default now() not null);

create table if not exists public.aboutyou_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  op text default 'upsert'::text not null,
  attempts integer default 0 not null,
  last_error text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  generation bigint default 1 not null);

create table if not exists public.aboutyou_variants (
  id uuid default gen_random_uuid() not null,
  listing_id uuid not null,
  business_id uuid not null,
  product_id uuid,
  sku text not null,
  ean text,
  size_id integer,
  second_size_id integer,
  color_id integer,
  quantity integer,
  retail_price_eur numeric(12,2),
  sale_price_eur numeric(12,2),
  ay_status text,
  enabled boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  variant_title text);

create table if not exists public.aboutyou_veghe (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  style_key text not null,
  product_id uuid,
  motiv text not null,
  pornita_la timestamp with time zone default now() not null,
  pana_la timestamp with time zone not null,
  urmatoarea_verificare timestamp with time zone default now() not null,
  verificari integer default 0 not null,
  curate_la_rand integer default 0 not null,
  reasertari integer default 0 not null,
  ultima_deriva_la timestamp with time zone,
  alarma_scrisa_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  incident text,
  necesita_om boolean default false not null,
  straine jsonb default '[]'::jsonb not null);

create table if not exists public.aboutyou_webhook_inbox (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  event_id text not null,
  event_name text,
  payload jsonb not null,
  primit_la timestamp with time zone default now() not null,
  prelucrat_la timestamp with time zone,
  incercari integer default 0 not null,
  last_error text,
  urmatoarea_incercare timestamp with time zone);

create table if not exists public.admin_audit_log (
  id uuid default gen_random_uuid() not null,
  admin_id uuid,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb default '{}'::jsonb,
  created_at timestamp with time zone default now() not null);

create table if not exists public.analitice_sare (
  zi date not null,
  sare text default encode(extensions.gen_random_bytes(32), 'hex'::text) not null,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.analitice_zilnic (
  business_id uuid not null,
  zi date not null,
  vizitatori integer default 0 not null,
  sesiuni integer default 0 not null,
  afisari integer default 0 not null,
  sesiuni_cu_comanda integer default 0 not null,
  sesiuni_cu_produs integer default 0 not null,
  sesiuni_cu_cos integer default 0 not null,
  sesiuni_cu_checkout integer default 0 not null);

create table if not exists public.analitice_zilnic_sursa (
  business_id uuid not null,
  zi date not null,
  source text default ''::text not null,
  device text default ''::text not null,
  sesiuni integer default 0 not null,
  sesiuni_cu_comanda integer default 0 not null,
  vanzari numeric default 0 not null);

create table if not exists public.announcements (
  id uuid default gen_random_uuid() not null,
  title text not null,
  excerpt text,
  blocks jsonb default '[]'::jsonb not null,
  cover_url text,
  is_published boolean default false not null,
  is_pinned boolean default false not null,
  published_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  created_by uuid);

create table if not exists public.blog_authors (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  slug text not null,
  name text not null,
  role_title text,
  bio text,
  avatar_url text,
  sameas text[] default '{}'::text[] not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  content_updated_at timestamp with time zone default now() not null);

create table if not exists public.blog_categories (
  id uuid default gen_random_uuid() not null,
  slug text not null,
  name text not null,
  description text,
  seo_title text,
  seo_description text,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  content_updated_at timestamp with time zone default now() not null);

create table if not exists public.blog_post_revisions (
  id uuid default gen_random_uuid() not null,
  post_id uuid not null,
  title text,
  content_html text,
  saved_by uuid,
  created_at timestamp with time zone default now() not null);

create table if not exists public.blog_post_stats (
  post_id uuid not null,
  views bigint default 0 not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.blog_post_tags (
  post_id uuid not null,
  tag_id uuid not null);

create table if not exists public.blog_posts (
  id uuid default gen_random_uuid() not null,
  slug text not null,
  title text not null,
  excerpt text,
  answer_summary text,
  content_html text default ''::text not null,
  cover_url text,
  cover_alt text,
  og_image_url text,
  author_id uuid,
  category_id uuid,
  status text default 'draft'::text not null,
  published_at timestamp with time zone,
  is_featured boolean default false not null,
  faq jsonb default '[]'::jsonb not null,
  seo_title text,
  seo_description text,
  canonical_url text,
  noindex boolean default false not null,
  reading_minutes integer,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  cauta text generated always as (lower(fara_diacritice(((((((COALESCE(title, ''::text) || ' '::text) || COALESCE(excerpt, ''::text)) || ' '::text) || COALESCE(answer_summary, ''::text)) || ' '::text) || regexp_replace(COALESCE(content_html, ''::text), '<[^>]+>'::text, ' '::text, 'g'::text))))) stored,
  is_pinned boolean default false not null,
  cta jsonb,
  edit_version bigint default 1 not null,
  content_updated_at timestamp with time zone default now() not null);

create table if not exists public.blog_redirects (
  id uuid default gen_random_uuid() not null,
  from_slug text not null,
  to_slug text not null,
  created_at timestamp with time zone default now() not null,
  fel text default 'articol'::text not null);

create table if not exists public.blog_subscribers (
  id uuid default gen_random_uuid() not null,
  email text not null,
  source text,
  confirmed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  confirmed_ip text,
  unsubscribed_at timestamp with time zone,
  token_hash text,
  token_expires_at timestamp with time zone,
  unsub_token text);

create table if not exists public.blog_tags (
  id uuid default gen_random_uuid() not null,
  slug text not null,
  name text not null,
  created_at timestamp with time zone default now() not null);

create table if not exists public.brands (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  created_at timestamp with time zone default now() not null,
  logo_url text,
  description text);

create table if not exists public.brevo_suppressions (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  email text not null,
  reason text,
  created_at timestamp with time zone default now() not null);

create table if not exists public.business_daily_stats (
  business_id uuid not null,
  zi date not null,
  event_type text not null,
  device text default ''::text not null,
  source text default ''::text not null,
  nr integer not null);

create table if not exists public.businesses (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  type text default 'ministore'::text not null,
  slug text not null,
  niche_id text,
  business_name text not null,
  tagline text,
  description text,
  phone text,
  whatsapp text,
  email text,
  website text,
  address text,
  city text,
  county text,
  lat numeric(10,8),
  lng numeric(11,8),
  logo_url text,
  cover_url text,
  primary_color text default '#07c527'::text not null,
  is_published boolean default false not null,
  custom_domain text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  social jsonb default '{}'::jsonb not null,
  gallery jsonb default '[]'::jsonb not null,
  features jsonb default '{}'::jsonb not null,
  suspended_until timestamp with time zone,
  cui text,
  store_name text,
  store_address text,
  store_city text,
  store_county text,
  reg_com text,
  custom_domain_healthy boolean,
  custom_domain_checked_at timestamp with time zone);

create table if not exists public.catalog_cuvant (
  business_id uuid not null,
  cuvant text not null,
  cate integer default 0 not null,
  semnatura text generated always as (semnatura_cuvant(cuvant)) stored);

create table if not exists public.catalog_cuvinte_murdar (
  business_id uuid not null,
  marcat_la timestamp with time zone default now() not null);

create table if not exists public.catalog_index_cuvant (
  business_id uuid not null,
  cuvant text not null,
  product_id uuid not null);

create table if not exists public.catalog_murdar (
  product_id uuid not null,
  business_id uuid not null,
  marcat_la timestamp with time zone default now() not null);

create table if not exists public.catalog_produs (
  product_id uuid not null,
  business_id uuid not null,
  name text not null,
  slug text,
  category text,
  prima_imagine text,
  price numeric not null,
  compare_at_price numeric,
  is_featured boolean default false not null,
  is_bundle boolean default false not null,
  track_inventory boolean default false not null,
  stock_quantity integer,
  sort_order integer default 0 not null,
  creat timestamp with time zone not null,
  are_imagine boolean default false not null,
  fara_stoc boolean default false not null,
  price_min numeric not null,
  price_max numeric not null,
  has_range boolean default false not null,
  fara_oferta boolean default false not null,
  optiuni jsonb,
  descriere_scurta text default ''::text not null,
  cauta_norm text default ''::text not null,
  fatete text[] default '{}'::text[] not null,
  proiectat_la timestamp with time zone,
  coduri text[] default '{}'::text[] not null);

create table if not exists public.catalog_rezumat (
  business_id uuid not null,
  fara_imagini boolean not null,
  fara_stoc_ascuns boolean not null,
  total integer not null,
  price_min numeric not null,
  price_max numeric not null,
  categorii text[] default '{}'::text[] not null,
  fatete jsonb default '{}'::jsonb not null,
  calculat_la timestamp with time zone default now() not null);

create table if not exists public.catalog_rezumat_murdar (
  business_id uuid not null,
  marcat_la timestamp with time zone default now() not null);

create table if not exists public.categories (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  parent_id uuid,
  name text not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  image_url text,
  is_active boolean default true not null,
  seo_description text);

create table if not exists public.courier_settlements (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  courier text not null,
  awb_number text not null,
  awb_date date,
  transfer_date date not null,
  transaction_date date,
  amount_collected numeric(10,2) not null,
  content text,
  return_awb_number text,
  reimbursement_awb_number text,
  recipient_name text,
  recipient_locality text,
  order_id uuid,
  raw jsonb,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.custom_pages (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  slug text not null,
  title text not null,
  blocks jsonb default '[]'::jsonb not null,
  page_css text,
  seo jsonb default '{}'::jsonb not null,
  is_published boolean default false not null,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.customer_imports (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  fisier text,
  adaugati integer default 0 not null,
  completati integer default 0 not null,
  sarite integer default 0 not null,
  creat_la timestamp with time zone default now() not null,
  creat_de uuid);

create table if not exists public.customer_segment_members (
  segment_id uuid not null,
  cheie text not null);

create table if not exists public.customer_segments (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  nume text not null,
  criterii jsonb default '{}'::jsonb not null,
  creat_la timestamp with time zone default now() not null,
  creat_de uuid,
  fel text default 'criterii'::text not null);

create table if not exists public.customers (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text default ''::text not null,
  email text,
  phone text,
  address text,
  city text,
  county text,
  postcode text,
  source text default 'import'::text not null,
  external_id text,
  key text generated always as (COALESCE(NULLIF(normalize_phone(phone), ''::text),
CASE
    WHEN (NULLIF(lower(TRIM(BOTH FROM COALESCE(email, ''::text))), ''::text) IS NOT NULL) THEN ('email:'::text || lower(TRIM(BOTH FROM email)))
    ELSE NULL::text
END)) stored not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.dhl_etichete (
  order_id uuid not null,
  business_id uuid not null,
  awb_number text not null,
  format text not null,
  continut text not null,
  luna_ridicare text,
  factura text,
  document_transport text,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.discount_customer_uses (
  id uuid default gen_random_uuid() not null,
  discount_id uuid not null,
  business_id uuid not null,
  customer_key text,
  ordinal integer not null,
  created_at timestamp with time zone default now() not null);

create table if not exists public.discounts (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  code text not null,
  type text not null,
  value numeric default 0 not null,
  min_order_amount numeric,
  max_uses integer,
  uses_count integer default 0 not null,
  is_active boolean default true not null,
  expires_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  starts_at timestamp with time zone,
  per_customer_limit integer,
  doar_prima_comanda boolean default false not null,
  restrangere jsonb default '{"fel": "tot", "produse": [], "categorii": []}'::jsonb not null,
  generat_de text);

create table if not exists public.domain_orders (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  user_id uuid not null,
  domain text not null,
  tld text not null,
  period integer default 1 not null,
  price_per_year numeric(10,2) default 0 not null,
  total_price numeric(10,2) default 0 not null,
  status text default 'pending'::text not null,
  contact_info jsonb default '{}'::jsonb not null,
  admin_notes text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  stripe_session_id text);

create table if not exists public.domains (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  user_id uuid not null,
  domain text not null,
  status text default 'active'::text not null,
  expiry_date date,
  auto_renew boolean default true not null,
  source text default 'purchased'::text not null,
  created_at timestamp with time zone default now() not null);

create table if not exists public.easysales_caracteristici (
  id bigint default nextval('easysales_id_seq'::regclass) not null,
  business_id uuid not null,
  cheie_normalizata text not null,
  nume text not null,
  es_characteristic_id text,
  stare text default 'de_trimis'::text not null,
  motiv text,
  trimis_la timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.easysales_categorii (
  id bigint default nextval('easysales_id_seq'::regclass) not null,
  business_id uuid not null,
  category_id uuid,
  cheie text not null,
  nume_edinio text,
  nume_trimis text,
  es_category_id text,
  stare text default 'de_trimis'::text not null,
  motiv text,
  trimis_la timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.easysales_comenzi (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  order_uuid uuid,
  directie text default 'iesire'::text not null,
  es_order_id text not null,
  es_internal_id text,
  es_display_id text,
  stapan text default 'easysales'::text not null,
  stare text default 'de_trimis'::text not null,
  motiv text,
  incercari integer default 0 not null,
  next_retry_at timestamp with time zone,
  es_status_cod integer,
  es_status_text text,
  es_custom_status jsonb,
  es_livrare_cod integer,
  es_updated_at timestamp with time zone,
  es_anulata_la timestamp with time zone,
  awb jsonb,
  awb_viu text,
  awb_la timestamp with time zone,
  awb_curier text,
  facturi jsonb,
  erori jsonb,
  cancel_request text,
  canal text,
  efect text,
  raspuns_brut jsonb,
  trimisa_la timestamp with time zone,
  citita_la timestamp with time zone,
  ultima_veste_la timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  linii jsonb);

create table if not exists public.easysales_joburi (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  fel text not null,
  stare text default 'in_lucru'::text not null,
  pagina integer default 0 not null,
  ultima_pagina integer,
  total integer,
  contoare jsonb default '{}'::jsonb not null,
  eroare text,
  revendicat_pana timestamp with time zone,
  pornit_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  terminat_la timestamp with time zone);

create table if not exists public.easysales_produse (
  id bigint default nextval('easysales_id_seq'::regclass) not null,
  business_id uuid not null,
  product_id uuid,
  product_uuid uuid not null,
  identitate text default ''::text not null,
  parinte_id bigint,
  sku_trimis text,
  sku_generat boolean default false not null,
  es_product_id text,
  stare text default 'nou'::text not null,
  motiv text,
  trimis_la timestamp with time zone,
  confirmat_la timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  amprenta text,
  pret_trimis numeric(12,2),
  pret_vechi_trimis numeric(12,2),
  stoc_trimis integer,
  verificat_la timestamp with time zone,
  lipsa_la timestamp with time zone,
  retrimis_la timestamp with time zone,
  arhivare_blocata_de_la timestamp with time zone,
  arhivat_la timestamp with time zone,
  stoc_la_ei integer,
  stoc_la_ei_la timestamp with time zone,
  deriva_la timestamp with time zone);

create table if not exists public.easysales_request_log (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  corelatie text,
  metoda text not null,
  cale text not null,
  status integer default 0 not null,
  verdict text not null,
  durata_ms integer,
  rata_ramasa integer,
  cod text,
  mesaj text,
  created_at timestamp with time zone default now() not null);

create table if not exists public.easysales_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  op text not null,
  cheie text not null,
  incercari integer default 0 not null,
  pauze integer default 0 not null,
  ultima_eroare text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  generation bigint default 1 not null);

create table if not exists public.easysales_webhook_inbox (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  slug text,
  amprenta text not null,
  corp jsonb,
  semnatura_ok boolean,
  semnatura_varianta text,
  motiv text,
  primit_la timestamp with time zone default now() not null,
  prelucrat_la timestamp with time zone,
  incercari integer default 0 not null,
  urmatoarea_incercare timestamp with time zone,
  eroare text);

create table if not exists public.edinio_consimtamant_retras (
  vizitator text not null,
  retras_la timestamp with time zone default now() not null,
  sursa text default 'browser'::text not null);

create table if not exists public.edinio_conversion_outbox (
  id uuid default gen_random_uuid() not null,
  destinatie text not null,
  nume_eveniment text not null,
  event_id text not null,
  sarcina jsonb not null,
  incercari integer default 0 not null,
  next_retry_at timestamp with time zone default now() not null,
  trimis_la timestamp with time zone,
  ultima_eroare text,
  abandonat_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null,
  vizitator text);

create table if not exists public.emag_awb (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  emag_id bigint,
  awb_number text,
  courier_account_id integer,
  cash_on_delivery numeric(12,2),
  status jsonb,
  created_at timestamp with time zone default now() not null,
  verificat_la timestamp with time zone,
  livrat_la timestamp with time zone,
  raspuns_urmarire jsonb);

create table if not exists public.emag_nomenclatoare (
  business_id uuid not null,
  tara text not null,
  fel text not null,
  cheie text default ''::text not null,
  cont text,
  date jsonb not null,
  cate integer default 0 not null,
  trunchiat boolean default false not null,
  adus_la timestamp with time zone default now() not null);

create table if not exists public.emag_offers (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  emag_id bigint generated by default as identity not null,
  variant_title text,
  family_id bigint,
  family_type_id integer,
  part_number text,
  part_number_key text,
  ean text,
  category_id integer,
  brand text,
  status text default 'draft'::text not null,
  validation_status integer,
  offer_validation_status integer,
  translation_validation_status integer,
  doc_errors jsonb default '[]'::jsonb not null,
  issues jsonb default '[]'::jsonb not null,
  error text,
  ownership integer,
  number_of_offers integer,
  buy_button_rank integer,
  best_offer_sale_price numeric(12,4),
  auto_sync boolean default true not null,
  creat_de_edinio boolean default false not null,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  deriva jsonb,
  nume_emag text,
  raspuns_brut jsonb,
  imagini_la_ei integer,
  status_la_ei integer,
  stoc_la_ei integer,
  amprenta_continut text);

create table if not exists public.emag_orders (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  emag_order_id bigint not null,
  order_status integer,
  order_type integer,
  payment_mode_id integer,
  is_complete integer,
  acknowledged_at timestamp with time zone,
  lines jsonb default '[]'::jsonb not null,
  vouchers jsonb default '[]'::jsonb not null,
  raw jsonb,
  last_modified timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  invoice_uploaded_at timestamp with time zone,
  invoice_number text,
  awb_uploaded_at timestamp with time zone,
  awb_uploaded_number text,
  awb_uploaded_numbers text[] default '{}'::text[] not null,
  ingest_error text,
  ingest_failed_at timestamp with time zone);

create table if not exists public.emag_request_log (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  corelatie text,
  metoda text not null,
  cale text not null,
  status integer default 0 not null,
  verdict text not null,
  durata_ms integer,
  emag_ids bigint[],
  mesaje jsonb default '[]'::jsonb not null,
  eroare text,
  created_at timestamp with time zone default now() not null);

create table if not exists public.emag_rma (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  emag_rma_id bigint not null,
  emag_order_id bigint,
  request_status integer,
  return_type integer,
  return_reason integer,
  products jsonb default '[]'::jsonb not null,
  awbs jsonb default '[]'::jsonb not null,
  raw jsonb,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.emag_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  op text default 'oferta'::text not null,
  attempts integer default 0 not null,
  last_error text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  pauze integer default 0 not null,
  generation bigint default 1 not null);

create table if not exists public.email_automations (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  email_key text not null,
  sent_at timestamp with time zone default now() not null);

create table if not exists public.email_marketing_coada (
  id bigint generated always as identity not null,
  business_id uuid not null,
  order_id uuid not null,
  furnizor text not null,
  fel text not null,
  incercari integer default 0 not null,
  next_retry_at timestamp with time zone default now() not null,
  trimis_la timestamp with time zone,
  abandonat_la timestamp with time zone,
  ultima_eroare text,
  rezultat text,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.error_logs (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now() not null,
  action text not null,
  message text not null,
  details jsonb default '{}'::jsonb,
  user_id uuid,
  user_email text,
  business_id uuid,
  severity text default 'error'::text not null);

create table if not exists public.fedex_etichete (
  order_id uuid not null,
  business_id uuid not null,
  awb_number text not null,
  format text not null,
  stoc text,
  continut text not null,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.forms (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  fields jsonb default '[]'::jsonb not null,
  submit_label text default 'Trimite'::text not null,
  success_message text default 'Multumim! Mesajul a fost trimis.'::text not null,
  email_enabled boolean default false not null,
  email_to text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  mailchimp_enabled boolean default false not null,
  brevo_enabled boolean,
  klaviyo_enabled boolean,
  themarketer_enabled boolean default false not null);

create table if not exists public.ga4_comenzi_raportate (
  order_id uuid not null,
  business_id uuid not null,
  cumparare_la timestamp with time zone,
  rambursare_la timestamp with time zone,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.gmc_products (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid not null,
  offer_id text not null,
  status text default 'pending'::text not null,
  destinations jsonb default '[]'::jsonb not null,
  issues jsonb default '[]'::jsonb not null,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  error text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.gmc_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  op text default 'upsert'::text not null,
  attempts integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  generation bigint default 1 not null);

create table if not exists public.hontrio_coduri (
  amprenta text not null,
  business_id uuid not null,
  aprobat_de uuid,
  redirect_uri text not null,
  code_challenge text not null,
  creat_la timestamp with time zone default now() not null,
  expira_la timestamp with time zone not null,
  folosit_la timestamp with time zone,
  conexiune_id uuid);

create table if not exists public.hontrio_conexiuni (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  amprenta text not null,
  aprobat_de uuid,
  creat_la timestamp with time zone default now() not null,
  revocat_la timestamp with time zone,
  motiv_revocare text,
  ultima_folosire timestamp with time zone);

create table if not exists public.indexnow_trimise (
  url text not null,
  lastmod timestamp with time zone,
  trimis_la timestamp with time zone default now() not null,
  cod integer,
  ultima_eroare text);

create table if not exists public.intentii_publicare (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid not null,
  marketplace text not null,
  sursa text default 'auto_publish'::text not null,
  cerut_la timestamp with time zone default now() not null,
  rezolvat_la timestamp with time zone,
  incercari integer default 0 not null,
  ultima_eroare text,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.invoices (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plan text not null,
  amount numeric(10,2) not null,
  currency text default 'RON'::text not null,
  smartbill_series text,
  smartbill_number text,
  stripe_invoice_id text,
  status text default 'issued'::text not null,
  created_at timestamp with time zone default now() not null,
  smartbill_error text);

create table if not exists public.mailchimp_suppressions (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  email text not null,
  reason text,
  created_at timestamp with time zone default now() not null);

create table if not exists public.media_library (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  user_id uuid not null,
  url text not null,
  r2_key text not null,
  type text default 'image'::text not null,
  mime_type text,
  file_name text,
  size_bytes bigint,
  width integer,
  height integer,
  duration_seconds numeric,
  folder text,
  alt_text text,
  title text,
  caption text,
  description text,
  tags text[] default '{}'::text[] not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.meta_comenzi_raportate (
  order_id uuid not null,
  business_id uuid not null,
  trimisa_la timestamp with time zone default now() not null);

create table if not exists public.netopia_stari (
  order_id uuid not null,
  cod text not null,
  ntp_id text,
  schimbata_la timestamp with time zone default now() not null);

create table if not exists public.notice_inbox (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  channel text default 'sms'::text not null,
  from_number text,
  body text,
  order_id uuid,
  raw jsonb,
  received_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null,
  provider_id text);

create table if not exists public.notice_sms_log (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  trigger_key text not null,
  phone text,
  template_id text,
  message text,
  success boolean default false not null,
  error text,
  created_at timestamp with time zone default now() not null,
  channel text default 'sms'::text not null,
  provider_id text,
  delivery_status text,
  delivered_at timestamp with time zone,
  provider text default 'notice'::text not null,
  campaign_id uuid,
  cost_eurocenti numeric(10,2),
  verificat_la timestamp with time zone);

create table if not exists public.notifications (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  message text not null,
  type text default 'broadcast'::text not null,
  is_read boolean default false not null,
  created_at timestamp with time zone default now() not null);

create table if not exists public.offers (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  type text not null,
  name text not null,
  is_active boolean default true not null,
  priority integer default 0 not null,
  trigger jsonb default '{}'::jsonb not null,
  config jsonb default '{}'::jsonb not null,
  display jsonb default '{}'::jsonb not null,
  starts_at timestamp with time zone,
  ends_at timestamp with time zone,
  impressions bigint default 0 not null,
  conversions bigint default 0 not null,
  revenue_added numeric default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  fara_stoc_anuntat_la timestamp with time zone);

create table if not exists public.olx_adverts (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  olx_advert_id bigint,
  status text default 'new'::text not null,
  olx_url text,
  valid_to timestamp with time zone,
  issues jsonb default '[]'::jsonb not null,
  error text,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  sters_de_om_la timestamp with time zone,
  dezactivat_de text,
  ultima_prelungire_la timestamp with time zone,
  conflict_la timestamp with time zone,
  conflict_iduri jsonb,
  moderation_cod text,
  moderation_text text,
  moderation_la timestamp with time zone,
  stat_vizualizari integer,
  stat_telefon integer,
  stat_urmaritori integer,
  stat_la timestamp with time zone);

create table if not exists public.olx_statistici_zilnice (
  business_id uuid not null,
  olx_advert_id bigint not null,
  zi date not null,
  vizualizari integer,
  telefon integer,
  urmaritori integer,
  actualizat_la timestamp with time zone default now() not null);

create table if not exists public.olx_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  op text default 'upsert'::text not null,
  attempts integer default 0 not null,
  last_error text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  generation bigint default 1 not null);

create table if not exists public.operatii_externe (
  id uuid default gen_random_uuid() not null,
  business_id uuid,
  order_id uuid,
  order_number text,
  fel text not null,
  furnizor text not null,
  cheie text not null,
  stare text default 'in_curs'::text not null,
  referinta_externa text,
  detalii jsonb,
  incercari integer default 0 not null,
  ultima_eroare text,
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null,
  tinta_idempotenta text);

create table if not exists public.orders (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_number text not null,
  customer_name text not null,
  customer_email text,
  customer_phone text not null,
  shipping_address jsonb not null,
  items jsonb not null,
  subtotal numeric(10,2) not null,
  shipping_cost numeric(10,2) default 0 not null,
  total numeric(10,2) not null,
  status text default 'pending'::text not null,
  payment_method text default 'cod'::text not null,
  payment_status text default 'unpaid'::text not null,
  notes text,
  internal_notes text,
  tracking_number text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  discount_code text,
  discount_amount numeric default 0 not null,
  vat_amount numeric(10,2) default 0 not null,
  vat_rate numeric(5,2) default 0 not null,
  smartbill_invoice_number text,
  smartbill_invoice_series text,
  smartbill_estimate_number text,
  smartbill_estimate_series text,
  smartbill_storno_number text,
  smartbill_storno_series text,
  stripe_session_id text,
  woot_order_id text,
  woot_awb_number text,
  woot_service_name text,
  colete_unique_id text,
  colete_awb_number text,
  colete_service_name text,
  colete_order_id text,
  oblio_invoice_number text,
  oblio_invoice_series text,
  oblio_proforma_number text,
  oblio_proforma_series text,
  oblio_storno_number text,
  oblio_storno_series text,
  fgo_invoice_number text,
  fgo_invoice_series text,
  fgo_invoice_link text,
  fgo_storno_number text,
  fgo_storno_series text,
  cargus_awb_number text,
  cargus_service_name text,
  dpd_shipment_id bigint,
  dpd_awb_number text,
  fan_courier_awb_number text,
  sameday_awb_number text,
  ipay_order_id text,
  card_discount_amount numeric default 0 not null,
  smartbill_invoice_url text,
  smartbill_estimate_url text,
  oblio_invoice_link text,
  oblio_proforma_link text,
  oblio_storno_link text,
  offer_discount_amount numeric default 0 not null,
  klarna_order_id text,
  revolut_order_id text,
  order_source jsonb,
  cod_discount_amount numeric default 0 not null,
  billing_company jsonb,
  cod_fee_amount numeric default 0 not null,
  discount_id uuid,
  discount_released_at timestamp with time zone,
  klarna_session_id text,
  stoc_rezervat jsonb,
  stoc_eliberat_la timestamp with time zone,
  stoc_marketplace_la timestamp with time zone,
  ipay_order_number text,
  netopia_ntp_id text,
  gls_awb_number text,
  gls_status_code text,
  gls_status_checked_at timestamp with time zone,
  gls_awb_at timestamp with time zone,
  pallex_awb_number text,
  pallex_consignment_id bigint,
  pallex_bordereau_id bigint,
  pallex_awb_at timestamp with time zone,
  pallex_status_id text,
  pallex_status_checked_at timestamp with time zone,
  ecolet_order_to_send_id bigint,
  ecolet_order_id bigint,
  ecolet_awb_number text,
  ecolet_send_state text,
  ecolet_send_error text,
  ecolet_service_slug text,
  ecolet_service_name text,
  ecolet_awb_at timestamp with time zone,
  ecolet_status_code text,
  ecolet_status_checked_at timestamp with time zone,
  gls_evenimente_semnalate jsonb,
  posta_awb_number text,
  posta_awb_at timestamp with time zone,
  posta_borderou_id bigint,
  posta_oficiu_id text,
  posta_status_code text,
  posta_status_checked_at timestamp with time zone,
  innoship_awb_number text,
  innoship_order_id bigint,
  innoship_courier_id integer,
  innoship_courier_name text,
  innoship_service_id integer,
  innoship_option_id text,
  innoship_service_name text,
  innoship_awb_at timestamp with time zone,
  innoship_status_code text,
  innoship_cod_status_code text,
  innoship_status_checked_at timestamp with time zone,
  innoship_track_url text,
  packeta_packet_id text,
  packeta_barcode text,
  packeta_address_id text,
  packeta_pickup_point text,
  packeta_courier_number text,
  packeta_external_tracking text,
  packeta_awb_at timestamp with time zone,
  packeta_status_code integer,
  packeta_status_checked_at timestamp with time zone,
  smartship_awb_number text,
  smartship_courier_id integer,
  smartship_courier_name text,
  smartship_own_contract boolean,
  smartship_cost numeric(10,2),
  smartship_tracking_url text,
  smartship_awb_at timestamp with time zone,
  smartship_status_code integer,
  smartship_status_checked_at timestamp with time zone,
  smartship_pickup_code text,
  smartship_offer_ref text,
  smartship_offer_status text,
  shipo_awb_number text,
  shipo_expedition_id integer,
  shipo_rate_id integer,
  shipo_courier_slug text,
  shipo_courier_name text,
  shipo_cost numeric(10,2),
  shipo_tracking_url text,
  shipo_awb_at timestamp with time zone,
  shipo_status_code text,
  shipo_status_checked_at timestamp with time zone,
  shipo_point_id integer,
  shipo_point_name text,
  fedex_awb_number text,
  fedex_status_code text,
  fedex_status_checked_at timestamp with time zone,
  fedex_awb_at timestamp with time zone,
  fedex_service_type text,
  fedex_service_name text,
  fedex_cost numeric(10,2),
  fedex_currency text,
  fedex_tracking_url text,
  fedex_reference text,
  ups_awb_number text,
  ups_status_type text,
  ups_status_code text,
  ups_status_checked_at timestamp with time zone,
  ups_awb_at timestamp with time zone,
  ups_service_code text,
  ups_service_name text,
  ups_cost numeric(10,2),
  ups_currency text,
  ups_tracking_url text,
  ups_reference text,
  dhl_awb_number text,
  dhl_status_code text,
  dhl_status_checked_at timestamp with time zone,
  dhl_awb_at timestamp with time zone,
  dhl_product_code text,
  dhl_local_product_code text,
  dhl_product_name text,
  dhl_cost numeric(10,2),
  dhl_currency text,
  dhl_tracking_url text,
  dhl_reference text,
  dhl_dispatch_confirmation text,
  sameday_awb_at timestamp with time zone,
  sameday_awb_cost numeric,
  sameday_locker_charge_code text,
  sameday_status_id integer,
  sameday_status_label text,
  sameday_status_checked_at timestamp with time zone,
  sameday_return_awb_number text,
  sameday_return_awb_at timestamp with time zone,
  prices_include_vat boolean,
  fan_courier_awb_client_id bigint,
  fan_courier_cost numeric,
  fan_courier_vat numeric,
  fan_courier_awb_at timestamp with time zone,
  fan_courier_status_code text,
  fan_courier_status_checked_at timestamp with time zone,
  woot_awb_at timestamp with time zone,
  woot_status_id integer,
  woot_status_label text,
  woot_status_checked_at timestamp with time zone,
  woot_cod_status_id integer,
  woot_cod_value numeric,
  woot_cod_updated_at timestamp with time zone,
  dpd_awb_at timestamp with time zone,
  dpd_status_code integer,
  dpd_status_label text,
  dpd_status_checked_at timestamp with time zone,
  sameday_return_status_id integer,
  sameday_return_status_label text,
  sameday_return_status_checked_at timestamp with time zone,
  sameday_return_incheiat_la timestamp with time zone,
  cargus_awb_at timestamp with time zone,
  cargus_status text,
  cargus_status_at timestamp with time zone,
  cargus_status_checked_at timestamp with time zone,
  cargus_confirmat_la timestamp with time zone,
  cargus_confirmat_de text,
  colete_awb_at timestamp with time zone,
  colete_status_code integer,
  colete_status_label text,
  colete_status_at timestamp with time zone,
  colete_status_checked_at timestamp with time zone,
  posta_evenimente_semnalate jsonb,
  discount_use_id uuid,
  discount_base jsonb,
  curiera_awb_number text,
  curiera_awb_at timestamp with time zone,
  curiera_reference text,
  curiera_status_code text,
  curiera_status_label text,
  curiera_status_at timestamp with time zone,
  curiera_status_checked_at timestamp with time zone,
  curiera_evenimente_semnalate jsonb,
  curiera_partener text,
  curiera_partener_awb text,
  epacket_awb_number text,
  epacket_awb_at timestamp with time zone,
  epacket_reference text,
  epacket_curier text,
  epacket_tip_livrare text,
  epacket_test boolean,
  epacket_status_code text,
  epacket_status_label text,
  epacket_status_at timestamp with time zone,
  epacket_status_checked_at timestamp with time zone,
  facturis_invoice_key text,
  facturis_invoice_series text,
  facturis_invoice_number text,
  facturis_storno_key text,
  facturis_storno_series text,
  facturis_storno_number text,
  factureaza_invoice_key text,
  factureaza_invoice_series text,
  factureaza_invoice_number text,
  factureaza_storno_key text,
  factureaza_storno_series text,
  factureaza_storno_number text,
  easybill_invoice_key text,
  easybill_invoice_series text,
  easybill_invoice_number text,
  easybill_storno_key text,
  easybill_storno_series text,
  easybill_storno_number text,
  curiera_servicii_extra text[]);

create table if not exists public.page_form_submissions (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  page_id uuid,
  block_id text,
  data jsonb default '{}'::jsonb not null,
  is_read boolean default false not null,
  created_at timestamp with time zone default now() not null,
  form_id uuid);

create table if not exists public.pepita_articole (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  combinatie text default ''::text not null,
  articol_id text not null,
  creat_la timestamp with time zone default now() not null,
  pret_vitrina_trimis numeric,
  pret_taiat_trimis numeric);

create table if not exists public.pepita_chei (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  fel text not null,
  amprenta text not null,
  creat_la timestamp with time zone default now() not null,
  revocat_la timestamp with time zone,
  ultima_folosire timestamp with time zone);

create table if not exists public.pepita_comenzi (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  external_order_id text not null,
  origine text,
  stare text default 'carantina'::text not null,
  motiv text,
  rezumat jsonb default '{}'::jsonb not null,
  primit_la timestamp with time zone default now() not null,
  prelucrat_la timestamp with time zone,
  incercari integer default 0 not null,
  ultima_eroare text,
  eticheta_stare text,
  eticheta_la timestamp with time zone,
  eticheta_sha256 text);

create table if not exists public.pepita_listari (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid not null,
  inclus boolean default true not null,
  safety_stock integer,
  pret_override numeric(10,2),
  creat_la timestamp with time zone default now() not null,
  actualizat_la timestamp with time zone default now() not null);

create table if not exists public.platform_settings (
  key text not null,
  value jsonb default '{}'::jsonb not null,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid);

create table if not exists public.posta_plaja (
  business_id uuid not null,
  prefix text default ''::text not null,
  de_la bigint not null,
  pana_la bigint not null,
  urmator bigint not null,
  cifre smallint default 11 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.product_import_rows (
  id uuid default gen_random_uuid() not null,
  import_id uuid not null,
  business_id uuid not null,
  row_index integer not null,
  parsed jsonb,
  external_id text,
  status text default 'pending'::text not null,
  images_done boolean default false not null,
  product_id uuid,
  error text);

create table if not exists public.product_imports (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  user_id uuid not null,
  source text not null,
  status text default 'uploaded'::text not null,
  file_url text,
  file_name text,
  mapping jsonb default '{}'::jsonb not null,
  options jsonb default '{}'::jsonb not null,
  totals jsonb default '{}'::jsonb not null,
  error text,
  error_report_url text,
  created_at timestamp with time zone default now() not null,
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.products (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  description text,
  price numeric(10,2) not null,
  compare_at_price numeric(10,2),
  sku text,
  stock_quantity integer,
  track_inventory boolean default false not null,
  images jsonb default '[]'::jsonb not null,
  category text,
  tags jsonb default '[]'::jsonb not null,
  is_active boolean default true not null,
  is_featured boolean default false not null,
  weight_grams integer,
  sort_order integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  page_sections jsonb default '{}'::jsonb not null,
  slug text,
  source text,
  external_id text,
  is_bundle boolean default false not null,
  shipping_class text,
  import_row_id uuid);

create table if not exists public.rate_limits (
  cheie text not null,
  fereastra_start timestamp with time zone default now() not null,
  lovituri integer default 0 not null,
  blocat_pana timestamp with time zone,
  actualizat_la timestamp with time zone default now() not null);

create table if not exists public.recenzii_produse (
  id bigint generated always as identity not null,
  business_id uuid not null,
  product_id uuid not null,
  sursa text default 'themarketer'::text not null,
  id_extern text not null,
  autor text default ''::text not null,
  email text,
  nota smallint not null,
  text text default ''::text not null,
  media jsonb default '[]'::jsonb not null,
  data_recenzie timestamp with time zone,
  ascunsa boolean default false not null,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.recovery_optout (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  email text,
  created_at timestamp with time zone default now() not null,
  phone text,
  motiv text default 'dezabonare'::text not null);

create table if not exists public.recovery_sends (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  cart_id uuid not null,
  canal text not null,
  sursa text not null,
  cheie text not null,
  pas integer,
  trimis_la timestamp with time zone default now() not null,
  confirmat boolean default false not null,
  deschis_la timestamp with time zone,
  comanda_id uuid);

create table if not exists public.return_requests (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  order_number text not null,
  customer_name text,
  customer_email text,
  customer_phone text,
  items jsonb default '[]'::jsonb not null,
  reason text,
  refund_method text,
  refund_iban text,
  status text default 'nou'::text not null,
  is_read boolean default false not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.saga_exporturi (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  cheie text not null,
  casa text not null,
  tip text not null,
  serie text default ''::text not null,
  numar text not null,
  data_document date,
  total numeric(12,2),
  stare text not null,
  cod_http integer,
  import_automat boolean default false not null,
  sursa text not null,
  fisier text,
  mesaj text,
  raport text,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.site_analytics (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  event_type text not null,
  device text,
  source text,
  referrer text,
  country text,
  metadata jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  session_id text,
  visitor_id text,
  path text,
  product_id uuid,
  valoare numeric);

create table if not exists public.sms_campaign_destinatari (
  id bigint generated always as identity not null,
  campaign_id uuid not null,
  business_id uuid not null,
  telefon text not null,
  prenume text,
  stare text default 'de_trimis'::text not null,
  luat_la timestamp with time zone,
  trimis_la timestamp with time zone,
  eroare text);

create table if not exists public.sms_campaigns (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  message text not null,
  recipient_count integer default 0 not null,
  sent_count integer default 0 not null,
  failed_count integer default 0 not null,
  status text default 'sent'::text not null,
  filters jsonb,
  created_at timestamp with time zone default now() not null,
  cheie text,
  segmente integer,
  cost_estimat_eurocenti numeric(12,2),
  motiv_oprire text,
  sariti integer default 0 not null,
  actualizata_la timestamp with time zone default now() not null,
  finalizata_la timestamp with time zone);

create table if not exists public.sms_optout (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  phone text not null,
  sursa text not null,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.sms_templates (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  name text not null,
  message text not null,
  created_at timestamp with time zone default now() not null);

create table if not exists public.stock_feed_sources (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  user_id uuid not null,
  name text default ''::text not null,
  url text not null,
  mapping jsonb default '{}'::jsonb not null,
  options jsonb default '{}'::jsonb not null,
  enabled boolean default true not null,
  frequency text default 'daily'::text not null,
  run_hour smallint default 4 not null,
  last_run_at timestamp with time zone,
  last_status text,
  last_error text,
  last_totals jsonb,
  last_import_id uuid,
  consecutive_failures integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null);

create table if not exists public.storefront_design_versions (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  design jsonb not null,
  continut jsonb not null,
  origine text default 'publicare'::text not null,
  publicat_de uuid,
  created_at timestamp with time zone default now() not null);

create table if not exists public.stripe_events (
  event_id text not null,
  type text,
  created_at timestamp with time zone default now() not null);

create table if not exists public.support_messages (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now() not null,
  ticket_id uuid not null,
  sender_type text not null,
  content text not null,
  attachments jsonb default '[]'::jsonb not null);

create table if not exists public.support_tickets (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  user_id uuid not null,
  business_id uuid,
  subject text not null,
  category text default 'other'::text not null,
  priority text default 'normal'::text not null,
  status text default 'open'::text not null,
  has_unread_reply boolean default false not null);

create table if not exists public.tbi_cereri (
  id bigint generated always as identity not null,
  business_id uuid not null,
  order_id uuid,
  order_number text not null,
  jeton_hash text not null,
  mediu text not null,
  suma numeric(12,2) not null,
  stare text default 'creata'::text not null,
  motiv text,
  adresa_cerere text,
  ultima_veste_la timestamp with time zone,
  anulare_ceruta_la timestamp with time zone,
  istoric jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  tbi_order_id bigint,
  tbi_token text,
  contract text,
  jetoane_rambursare text[] default '{}'::text[] not null,
  interogata_la timestamp with time zone);

create table if not exists public.themarketer_chei (
  amprenta text not null,
  business_id uuid not null,
  creat_la timestamp with time zone default now() not null,
  revocat_la timestamp with time zone);

create table if not exists public.themarketer_stare (
  business_id uuid not null,
  citit_produse_la timestamp with time zone,
  citit_categorii_la timestamp with time zone,
  citit_branduri_la timestamp with time zone,
  citit_comenzi_la timestamp with time zone,
  ultim_cod_la timestamp with time zone,
  ultim_webhook_la timestamp with time zone,
  recenzii_sincronizat_la timestamp with time zone,
  recenzii_de_la bigint,
  dezabonari_sincronizat_la timestamp with time zone,
  dezabonari_de_la date,
  ultima_eroare text,
  ultima_eroare_la timestamp with time zone);

create table if not exists public.tiktok_comenzi_raportate (
  order_id uuid not null,
  business_id uuid not null,
  trimisa_la timestamp with time zone default now() not null);

create table if not exists public.trendyol_batches (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  batch_request_id text not null,
  kind text not null,
  status text default 'pending'::text not null,
  attempts integer default 0 not null,
  related_ids jsonb default '[]'::jsonb not null,
  result_summary jsonb,
  submitted_at timestamp with time zone default now() not null,
  polled_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  poll_errors integer default 0 not null,
  next_poll_at timestamp with time zone);

create table if not exists public.trendyol_claim_items (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  claim_row_id uuid not null,
  claim_item_id text not null,
  barcode text,
  product_name text,
  quantity integer default 1 not null,
  reason text,
  customer_note text,
  decizie text,
  decis_la timestamp with time zone,
  repus_in_stoc_la timestamp with time zone,
  raw jsonb,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  claim_item_status text,
  order_line_id text,
  hotarare_ceruta_la timestamp with time zone);

create table if not exists public.trendyol_claims (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  claim_id text not null,
  order_number text,
  shipment_package_id bigint,
  claim_status text,
  raw jsonb,
  claim_date timestamp with time zone,
  last_modified timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  storefront text,
  dont_ship_back boolean,
  colet_respins jsonb,
  reintrebat_la timestamp with time zone,
  colet_inlocuire jsonb);

create table if not exists public.trendyol_listings (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  product_main_id text not null,
  status text default 'draft'::text not null,
  brand_id integer,
  category_id integer,
  attributes jsonb default '[]'::jsonb not null,
  dimensional_weight numeric(10,2),
  cargo_company_id integer,
  rejection_reasons jsonb default '[]'::jsonb not null,
  issues jsonb default '[]'::jsonb not null,
  error text,
  last_synced_at timestamp with time zone,
  last_status_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  inventory_retries integer default 0 not null,
  auto_inventory boolean default true not null,
  ty_content_id bigint,
  creat_de_edinio boolean default false not null,
  sgr_units integer,
  country_of_origin text,
  arhivat_la timestamp with time zone,
  sters_cerut_la timestamp with time zone,
  sters_eroare text);

create table if not exists public.trendyol_orders (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  order_id uuid,
  shipment_package_id text not null,
  order_number text,
  status text default 'Created'::text not null,
  currency text,
  cargo_tracking_number text,
  lines jsonb default '[]'::jsonb not null,
  last_synced_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  last_modified_date bigint,
  invoice_uploaded_at timestamp with time zone,
  invoice_number text,
  invoice_error text);

create table if not exists public.trendyol_sync_queue (
  id uuid default gen_random_uuid() not null,
  business_id uuid not null,
  product_id uuid,
  offer_id text not null,
  op text default 'upsert'::text not null,
  attempts integer default 0 not null,
  last_error text,
  created_at timestamp with time zone default now() not null,
  revendicat_pana timestamp with time zone,
  next_retry_at timestamp with time zone,
  abandonat_la timestamp with time zone,
  prioritate smallint default 5 not null,
  generation bigint default 1 not null);

create table if not exists public.trendyol_variants (
  id uuid default gen_random_uuid() not null,
  listing_id uuid not null,
  business_id uuid not null,
  product_id uuid,
  barcode text not null,
  stock_code text,
  attributes jsonb default '[]'::jsonb not null,
  quantity integer,
  list_price numeric(12,2),
  sale_price numeric(12,2),
  vat_rate numeric(5,2),
  ty_status text,
  enabled boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  variant_title text,
  exista_la_ei boolean default false not null);

create table if not exists public.ups_etichete (
  order_id uuid not null,
  business_id uuid not null,
  awb_number text not null,
  format text not null,
  continut text not null,
  semnatura text,
  document_ramburs text,
  creat_la timestamp with time zone default now() not null);

create table if not exists public.users_profile (
  id uuid not null,
  full_name text default ''::text not null,
  avatar_url text,
  plan text default 'free'::text not null,
  plan_expires_at timestamp with time zone,
  onboarding_completed boolean default false not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  stripe_customer_id text,
  mfa_email_enabled boolean default false not null,
  mfa_otp text,
  mfa_otp_expires_at timestamp with time zone,
  role text default 'user'::text not null,
  suspended_until timestamp with time zone,
  admin_notes text,
  onboarding_step text default 'registered'::text not null,
  announcements_seen_at timestamp with time zone,
  orders_seen_at timestamp with time zone,
  plan_interval text,
  payment_failed_at timestamp with time zone,
  mfa_confirmat_la timestamp with time zone,
  mfa_sesiuni_confirmate jsonb default '[]'::jsonb not null);

create table if not exists public.zz_backup_anunturi_stinse_20260920 (
  id uuid,
  title text,
  is_published boolean,
  published_at timestamp with time zone,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_categorii_okxi_20260812 (
  id uuid,
  category text,
  is_active boolean,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_emag_autosync_20260826 (
  id uuid,
  business_id uuid,
  emag_id bigint,
  auto_sync boolean,
  error text,
  nume_emag text,
  nume_produs text,
  facut_la timestamp with time zone);

create table if not exists public.zz_backup_esafe_page_sections_20260920 (
  id uuid,
  page_sections jsonb,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_facebook_feeds_20260814 (
  business_id uuid,
  facebook_feeds jsonb,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_feed_vetdepo_20260920 (
  id uuid,
  business_id uuid,
  user_id uuid,
  name text,
  url text,
  mapping jsonb,
  options jsonb,
  enabled boolean,
  frequency text,
  run_hour smallint,
  last_run_at timestamp with time zone,
  last_status text,
  last_error text,
  last_totals jsonb,
  last_import_id uuid,
  consecutive_failures integer,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_preturi_bricosmart_20260804 (
  id uuid,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  page_sections jsonb,
  luat_la timestamp with time zone);

create table if not exists public.zz_backup_preturi_parfumuri_insula_20260812 (
  id uuid,
  name text,
  category text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  page_sections jsonb,
  salvat_la timestamp with time zone);

create table if not exists public.zz_backup_preturi_vetdepo_20260819 (
  id uuid,
  sku text,
  name text,
  category text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  updated_at timestamp with time zone,
  luat_la timestamp with time zone);

create table if not exists public.zz_backup_preturi_vetdepo_20260825 (
  id uuid,
  business_id uuid,
  name text,
  pret_vechi numeric(10,2),
  atins_la timestamp with time zone,
  copiat_la timestamp with time zone);

create table if not exists public.zz_backup_preturi_vetdepo_categorii_20260903 (
  id uuid,
  name text,
  category text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  updated_at timestamp with time zone,
  factor numeric,
  pct integer);

create table if not exists public.zz_backup_preturi_vetdepo_hrana_caini_20260903 (
  id uuid,
  name text,
  category text,
  price numeric(10,2),
  compare_at_price numeric(10,2),
  updated_at timestamp with time zone);

-- ── CONSTRANGERI ──────────────────────────────────────────
alter table privat.campuri_secrete add constraint campuri_secrete_pkey PRIMARY KEY (coloana, cale);
alter table privat.cont_cod add constraint cont_cod_pkey PRIMARY KEY (id);
alter table privat.cont_comanda add constraint cont_comanda_pkey PRIMARY KEY (order_id);
alter table privat.cont_contact add constraint cont_contact_pkey PRIMARY KEY (id);
alter table privat.cont_contact_blocat add constraint cont_contact_blocat_pkey PRIMARY KEY (business_id, fel, valoare);
alter table privat.cont_cumparator add constraint cont_cumparator_pkey PRIMARY KEY (id);
alter table privat.cont_dispozitiv add constraint cont_dispozitiv_pkey PRIMARY KEY (id);
alter table privat.cont_instiintare add constraint cont_instiintare_pkey PRIMARY KEY (id);
alter table privat.cont_jurnal add constraint cont_jurnal_pkey PRIMARY KEY (id);
alter table privat.cont_poza add constraint cont_poza_pkey PRIMARY KEY (cont_id);
alter table privat.cont_sesiune add constraint cont_sesiune_pkey PRIMARY KEY (id);
alter table privat.ritm_extern add constraint ritm_extern_pkey PRIMARY KEY (cheie);
alter table privat.saga_apel_in_curs add constraint saga_apel_in_curs_pkey PRIMARY KEY (business_id);
alter table privat.store_settings add constraint store_settings_pkey PRIMARY KEY (id);
alter table public.abandoned_carts add constraint abandoned_carts_pkey PRIMARY KEY (id);
alter table public.aboutyou_batches add constraint aboutyou_batches_pkey PRIMARY KEY (id);
alter table public.aboutyou_bulk_jobs add constraint aboutyou_bulk_jobs_pkey PRIMARY KEY (id);
alter table public.aboutyou_ceas_stare add constraint aboutyou_ceas_stare_pkey PRIMARY KEY (business_id, style_key);
alter table public.aboutyou_intentii add constraint aboutyou_intentii_pkey PRIMARY KEY (id);
alter table public.aboutyou_listari_scoase add constraint aboutyou_listari_scoase_pkey PRIMARY KEY (id);
alter table public.aboutyou_listings add constraint aboutyou_listings_pkey PRIMARY KEY (id);
alter table public.aboutyou_orders add constraint aboutyou_orders_pkey PRIMARY KEY (id);
alter table public.aboutyou_retururi add constraint aboutyou_retururi_pkey PRIMARY KEY (id);
alter table public.aboutyou_sku_istoric add constraint aboutyou_sku_istoric_pkey PRIMARY KEY (id);
alter table public.aboutyou_sync_queue add constraint aboutyou_sync_queue_pkey PRIMARY KEY (id);
alter table public.aboutyou_variants add constraint aboutyou_variants_pkey PRIMARY KEY (id);
alter table public.aboutyou_veghe add constraint aboutyou_veghe_pkey PRIMARY KEY (id);
alter table public.aboutyou_webhook_inbox add constraint aboutyou_webhook_inbox_pkey PRIMARY KEY (id);
alter table public.admin_audit_log add constraint admin_audit_log_pkey PRIMARY KEY (id);
alter table public.analitice_sare add constraint analitice_sare_pkey PRIMARY KEY (zi);
alter table public.analitice_zilnic add constraint analitice_zilnic_pkey PRIMARY KEY (business_id, zi);
alter table public.analitice_zilnic_sursa add constraint analitice_zilnic_sursa_pkey PRIMARY KEY (business_id, zi, source, device);
alter table public.announcements add constraint announcements_pkey PRIMARY KEY (id);
alter table public.blog_authors add constraint blog_authors_pkey PRIMARY KEY (id);
alter table public.blog_categories add constraint blog_categories_pkey PRIMARY KEY (id);
alter table public.blog_post_revisions add constraint blog_post_revisions_pkey PRIMARY KEY (id);
alter table public.blog_post_stats add constraint blog_post_stats_pkey PRIMARY KEY (post_id);
alter table public.blog_post_tags add constraint blog_post_tags_pkey PRIMARY KEY (post_id, tag_id);
alter table public.blog_posts add constraint blog_posts_pkey PRIMARY KEY (id);
alter table public.blog_redirects add constraint blog_redirects_pkey PRIMARY KEY (id);
alter table public.blog_subscribers add constraint blog_subscribers_pkey PRIMARY KEY (id);
alter table public.blog_tags add constraint blog_tags_pkey PRIMARY KEY (id);
alter table public.brands add constraint brands_pkey PRIMARY KEY (id);
alter table public.brevo_suppressions add constraint brevo_suppressions_pkey PRIMARY KEY (id);
alter table public.business_daily_stats add constraint business_daily_stats_pkey PRIMARY KEY (business_id, zi, event_type, device, source);
alter table public.businesses add constraint businesses_pkey PRIMARY KEY (id);
alter table public.catalog_cuvant add constraint catalog_cuvant_pkey PRIMARY KEY (business_id, cuvant);
alter table public.catalog_cuvinte_murdar add constraint catalog_cuvinte_murdar_pkey PRIMARY KEY (business_id);
alter table public.catalog_index_cuvant add constraint catalog_index_cuvant_pkey PRIMARY KEY (business_id, cuvant, product_id);
alter table public.catalog_murdar add constraint catalog_murdar_pkey PRIMARY KEY (product_id);
alter table public.catalog_produs add constraint catalog_produs_pkey PRIMARY KEY (product_id);
alter table public.catalog_rezumat add constraint catalog_rezumat_pkey PRIMARY KEY (business_id, fara_imagini, fara_stoc_ascuns);
alter table public.catalog_rezumat_murdar add constraint catalog_rezumat_murdar_pkey PRIMARY KEY (business_id);
alter table public.categories add constraint categories_pkey PRIMARY KEY (id);
alter table public.courier_settlements add constraint courier_settlements_pkey PRIMARY KEY (id);
alter table public.custom_pages add constraint custom_pages_pkey PRIMARY KEY (id);
alter table public.customer_imports add constraint customer_imports_pkey PRIMARY KEY (id);
alter table public.customer_segment_members add constraint customer_segment_members_pkey PRIMARY KEY (segment_id, cheie);
alter table public.customer_segments add constraint customer_segments_pkey PRIMARY KEY (id);
alter table public.customers add constraint customers_pkey PRIMARY KEY (id);
alter table public.dhl_etichete add constraint dhl_etichete_pkey PRIMARY KEY (order_id);
alter table public.discount_customer_uses add constraint discount_customer_uses_pkey PRIMARY KEY (id);
alter table public.discounts add constraint discounts_pkey PRIMARY KEY (id);
alter table public.domain_orders add constraint domain_orders_pkey PRIMARY KEY (id);
alter table public.domains add constraint domains_pkey PRIMARY KEY (id);
alter table public.easysales_caracteristici add constraint easysales_caracteristici_pkey PRIMARY KEY (id);
alter table public.easysales_categorii add constraint easysales_categorii_pkey PRIMARY KEY (id);
alter table public.easysales_comenzi add constraint easysales_comenzi_pkey PRIMARY KEY (id);
alter table public.easysales_joburi add constraint easysales_joburi_pkey PRIMARY KEY (id);
alter table public.easysales_produse add constraint easysales_produse_pkey PRIMARY KEY (id);
alter table public.easysales_request_log add constraint easysales_request_log_pkey PRIMARY KEY (id);
alter table public.easysales_sync_queue add constraint easysales_sync_queue_pkey PRIMARY KEY (id);
alter table public.easysales_webhook_inbox add constraint easysales_webhook_inbox_pkey PRIMARY KEY (id);
alter table public.edinio_consimtamant_retras add constraint edinio_consimtamant_retras_pkey PRIMARY KEY (vizitator);
alter table public.edinio_conversion_outbox add constraint edinio_conversion_outbox_pkey PRIMARY KEY (id);
alter table public.emag_awb add constraint emag_awb_pkey PRIMARY KEY (id);
alter table public.emag_nomenclatoare add constraint emag_nomenclatoare_pkey PRIMARY KEY (business_id, tara, fel, cheie);
alter table public.emag_offers add constraint emag_offers_pkey PRIMARY KEY (id);
alter table public.emag_orders add constraint emag_orders_pkey PRIMARY KEY (id);
alter table public.emag_request_log add constraint emag_request_log_pkey PRIMARY KEY (id);
alter table public.emag_rma add constraint emag_rma_pkey PRIMARY KEY (id);
alter table public.emag_sync_queue add constraint emag_sync_queue_pkey PRIMARY KEY (id);
alter table public.email_automations add constraint email_automations_pkey PRIMARY KEY (id);
alter table public.email_marketing_coada add constraint email_marketing_coada_pkey PRIMARY KEY (id);
alter table public.error_logs add constraint error_logs_pkey PRIMARY KEY (id);
alter table public.fedex_etichete add constraint fedex_etichete_pkey PRIMARY KEY (order_id);
alter table public.forms add constraint forms_pkey PRIMARY KEY (id);
alter table public.ga4_comenzi_raportate add constraint ga4_comenzi_raportate_pkey PRIMARY KEY (order_id);
alter table public.gmc_products add constraint gmc_products_pkey PRIMARY KEY (id);
alter table public.gmc_sync_queue add constraint gmc_sync_queue_pkey PRIMARY KEY (id);
alter table public.hontrio_coduri add constraint hontrio_coduri_pkey PRIMARY KEY (amprenta);
alter table public.hontrio_conexiuni add constraint hontrio_conexiuni_pkey PRIMARY KEY (id);
alter table public.indexnow_trimise add constraint indexnow_trimise_pkey PRIMARY KEY (url);
alter table public.intentii_publicare add constraint intentii_publicare_pkey PRIMARY KEY (id);
alter table public.invoices add constraint invoices_pkey PRIMARY KEY (id);
alter table public.mailchimp_suppressions add constraint mailchimp_suppressions_pkey PRIMARY KEY (id);
alter table public.media_library add constraint media_library_pkey PRIMARY KEY (id);
alter table public.meta_comenzi_raportate add constraint meta_comenzi_raportate_pkey PRIMARY KEY (order_id);
alter table public.netopia_stari add constraint netopia_stari_pkey PRIMARY KEY (order_id);
alter table public.notice_inbox add constraint notice_inbox_pkey PRIMARY KEY (id);
alter table public.notice_sms_log add constraint notice_sms_log_pkey PRIMARY KEY (id);
alter table public.notifications add constraint notifications_pkey PRIMARY KEY (id);
alter table public.offers add constraint offers_pkey PRIMARY KEY (id);
alter table public.olx_adverts add constraint olx_adverts_pkey PRIMARY KEY (id);
alter table public.olx_statistici_zilnice add constraint olx_statistici_zilnice_pkey PRIMARY KEY (business_id, olx_advert_id, zi);
alter table public.olx_sync_queue add constraint olx_sync_queue_pkey PRIMARY KEY (id);
alter table public.operatii_externe add constraint operatii_externe_pkey PRIMARY KEY (id);
alter table public.orders add constraint orders_pkey PRIMARY KEY (id);
alter table public.page_form_submissions add constraint page_form_submissions_pkey PRIMARY KEY (id);
alter table public.pepita_articole add constraint pepita_articole_pkey PRIMARY KEY (id);
alter table public.pepita_chei add constraint pepita_chei_pkey PRIMARY KEY (id);
alter table public.pepita_comenzi add constraint pepita_comenzi_pkey PRIMARY KEY (id);
alter table public.pepita_listari add constraint pepita_listari_pkey PRIMARY KEY (id);
alter table public.platform_settings add constraint platform_settings_pkey PRIMARY KEY (key);
alter table public.posta_plaja add constraint posta_plaja_pkey PRIMARY KEY (business_id);
alter table public.product_import_rows add constraint product_import_rows_pkey PRIMARY KEY (id);
alter table public.product_imports add constraint product_imports_pkey PRIMARY KEY (id);
alter table public.products add constraint products_pkey PRIMARY KEY (id);
alter table public.rate_limits add constraint rate_limits_pkey PRIMARY KEY (cheie);
alter table public.recenzii_produse add constraint recenzii_produse_pkey PRIMARY KEY (id);
alter table public.recovery_optout add constraint recovery_optout_pkey PRIMARY KEY (id);
alter table public.recovery_sends add constraint recovery_sends_pkey PRIMARY KEY (id);
alter table public.return_requests add constraint return_requests_pkey PRIMARY KEY (id);
alter table public.saga_exporturi add constraint saga_exporturi_pkey PRIMARY KEY (id);
alter table public.site_analytics add constraint site_analytics_pkey PRIMARY KEY (id);
alter table public.sms_campaign_destinatari add constraint sms_campaign_destinatari_pkey PRIMARY KEY (id);
alter table public.sms_campaigns add constraint sms_campaigns_pkey PRIMARY KEY (id);
alter table public.sms_optout add constraint sms_optout_pkey PRIMARY KEY (id);
alter table public.sms_templates add constraint sms_templates_pkey PRIMARY KEY (id);
alter table public.stock_feed_sources add constraint stock_feed_sources_pkey PRIMARY KEY (id);
alter table public.storefront_design_versions add constraint storefront_design_versions_pkey PRIMARY KEY (id);
alter table public.stripe_events add constraint stripe_events_pkey PRIMARY KEY (event_id);
alter table public.support_messages add constraint support_messages_pkey PRIMARY KEY (id);
alter table public.support_tickets add constraint support_tickets_pkey PRIMARY KEY (id);
alter table public.tbi_cereri add constraint tbi_cereri_pkey PRIMARY KEY (id);
alter table public.themarketer_chei add constraint themarketer_chei_pkey PRIMARY KEY (amprenta);
alter table public.themarketer_stare add constraint themarketer_stare_pkey PRIMARY KEY (business_id);
alter table public.tiktok_comenzi_raportate add constraint tiktok_comenzi_raportate_pkey PRIMARY KEY (order_id);
alter table public.trendyol_batches add constraint trendyol_batches_pkey PRIMARY KEY (id);
alter table public.trendyol_claim_items add constraint trendyol_claim_items_pkey PRIMARY KEY (id);
alter table public.trendyol_claims add constraint trendyol_claims_pkey PRIMARY KEY (id);
alter table public.trendyol_listings add constraint trendyol_listings_pkey PRIMARY KEY (id);
alter table public.trendyol_orders add constraint trendyol_orders_pkey PRIMARY KEY (id);
alter table public.trendyol_sync_queue add constraint trendyol_sync_queue_pkey PRIMARY KEY (id);
alter table public.trendyol_variants add constraint trendyol_variants_pkey PRIMARY KEY (id);
alter table public.ups_etichete add constraint ups_etichete_pkey PRIMARY KEY (order_id);
alter table public.users_profile add constraint users_profile_pkey PRIMARY KEY (id);
alter table privat.cont_cumparator add constraint cont_cumparator_id_business_id_key UNIQUE (id, business_id);
alter table privat.cont_dispozitiv add constraint cont_dispozitiv_jeton_hash_key UNIQUE (jeton_hash);
alter table privat.cont_sesiune add constraint cont_sesiune_jeton_hash_key UNIQUE (jeton_hash);
alter table privat.store_settings add constraint store_settings_business_id_key UNIQUE (business_id);
alter table public.aboutyou_listari_scoase add constraint aboutyou_listari_scoase_business_id_style_key_key UNIQUE (business_id, style_key);
alter table public.aboutyou_listings add constraint aboutyou_listings_business_id_style_key_key UNIQUE (business_id, style_key);
alter table public.aboutyou_orders add constraint aboutyou_orders_business_id_aboutyou_order_number_key UNIQUE (business_id, aboutyou_order_number);
alter table public.aboutyou_retururi add constraint aboutyou_retururi_linie_key UNIQUE (business_id, aboutyou_order_number, linie_cheie);
alter table public.aboutyou_sku_istoric add constraint aboutyou_sku_istoric_business_id_sku_key UNIQUE (business_id, sku);
alter table public.aboutyou_sync_queue add constraint aboutyou_sync_queue_business_id_offer_id_op_key UNIQUE (business_id, offer_id, op);
alter table public.aboutyou_variants add constraint aboutyou_variants_business_id_sku_key UNIQUE (business_id, sku);
alter table public.aboutyou_veghe add constraint aboutyou_veghe_business_id_style_key_key UNIQUE (business_id, style_key);
alter table public.aboutyou_webhook_inbox add constraint aboutyou_webhook_inbox_business_id_event_id_key UNIQUE (business_id, event_id);
alter table public.blog_authors add constraint blog_authors_slug_key UNIQUE (slug);
alter table public.blog_categories add constraint blog_categories_slug_key UNIQUE (slug);
alter table public.blog_posts add constraint blog_posts_slug_key UNIQUE (slug);
alter table public.blog_subscribers add constraint blog_subscribers_email_key UNIQUE (email);
alter table public.blog_tags add constraint blog_tags_slug_key UNIQUE (slug);
alter table public.brevo_suppressions add constraint brevo_suppressions_business_id_email_key UNIQUE (business_id, email);
alter table public.businesses add constraint businesses_custom_domain_key UNIQUE (custom_domain);
alter table public.businesses add constraint businesses_slug_key UNIQUE (slug);
alter table public.categories add constraint categories_business_id_parent_id_name_key UNIQUE (business_id, parent_id, name);
alter table public.courier_settlements add constraint courier_settlements_business_id_courier_awb_number_transfer_key UNIQUE (business_id, courier, awb_number, transfer_date);
alter table public.custom_pages add constraint custom_pages_business_id_slug_key UNIQUE (business_id, slug);
alter table public.customers add constraint customers_business_key_unique UNIQUE (business_id, key);
alter table public.discount_customer_uses add constraint discount_customer_uses_discount_id_customer_key_ordinal_key UNIQUE (discount_id, customer_key, ordinal);
alter table public.discounts add constraint discounts_business_id_code_key UNIQUE (business_id, code);
alter table public.easysales_caracteristici add constraint easysales_caracteristici_cheie UNIQUE (business_id, cheie_normalizata);
alter table public.easysales_categorii add constraint easysales_categorii_cheie UNIQUE (business_id, cheie);
alter table public.easysales_comenzi add constraint easysales_comenzi_cheie UNIQUE (business_id, directie, es_order_id);
alter table public.easysales_produse add constraint easysales_produse_cheie UNIQUE (business_id, product_uuid, identitate);
alter table public.easysales_sync_queue add constraint easysales_sync_queue_cheie UNIQUE (business_id, op, cheie);
alter table public.emag_awb add constraint emag_awb_business_emag_key UNIQUE (business_id, emag_id);
alter table public.emag_offers add constraint emag_offers_business_emag_key UNIQUE (business_id, emag_id);
alter table public.emag_orders add constraint emag_orders_business_order_key UNIQUE (business_id, emag_order_id);
alter table public.emag_rma add constraint emag_rma_business_rma_key UNIQUE (business_id, emag_rma_id);
alter table public.emag_sync_queue add constraint emag_sync_queue_business_offer_op_key UNIQUE (business_id, offer_id, op);
alter table public.email_automations add constraint email_automations_user_id_email_key_key UNIQUE (user_id, email_key);
alter table public.email_marketing_coada add constraint email_marketing_coada_order_id_furnizor_fel_key UNIQUE (order_id, furnizor, fel);
alter table public.intentii_publicare add constraint intentii_publicare_business_id_product_id_marketplace_key UNIQUE (business_id, product_id, marketplace);
alter table public.invoices add constraint invoices_stripe_invoice_id_key UNIQUE (stripe_invoice_id);
alter table public.mailchimp_suppressions add constraint mailchimp_suppressions_business_id_email_key UNIQUE (business_id, email);
alter table public.olx_adverts add constraint olx_adverts_business_id_offer_id_key UNIQUE (business_id, offer_id);
alter table public.olx_sync_queue add constraint olx_sync_queue_business_id_offer_id_op_key UNIQUE (business_id, offer_id, op);
alter table public.orders add constraint orders_order_number_business_unique UNIQUE (business_id, order_number);
alter table public.pepita_articole add constraint pepita_articole_business_id_articol_id_key UNIQUE (business_id, articol_id);
alter table public.pepita_articole add constraint pepita_articole_business_id_product_id_combinatie_key UNIQUE (business_id, product_id, combinatie);
alter table public.pepita_comenzi add constraint pepita_comenzi_business_id_external_order_id_key UNIQUE (business_id, external_order_id);
alter table public.pepita_listari add constraint pepita_listari_business_id_product_id_key UNIQUE (business_id, product_id);
alter table public.recenzii_produse add constraint recenzii_produse_business_id_sursa_id_extern_key UNIQUE (business_id, sursa, id_extern);
alter table public.sms_campaign_destinatari add constraint sms_campaign_destinatari_campaign_id_telefon_key UNIQUE (campaign_id, telefon);
alter table public.sms_optout add constraint sms_optout_business_id_phone_key UNIQUE (business_id, phone);
alter table public.tbi_cereri add constraint tbi_cereri_jeton_unic UNIQUE (jeton_hash);
alter table public.trendyol_batches add constraint trendyol_batches_business_id_batch_request_id_key UNIQUE (business_id, batch_request_id);
alter table public.trendyol_claim_items add constraint trendyol_claim_items_business_id_claim_item_id_key UNIQUE (business_id, claim_item_id);
alter table public.trendyol_claims add constraint trendyol_claims_business_id_claim_id_key UNIQUE (business_id, claim_id);
alter table public.trendyol_listings add constraint trendyol_listings_business_id_product_main_id_key UNIQUE (business_id, product_main_id);
alter table public.trendyol_orders add constraint trendyol_orders_business_id_shipment_package_id_key UNIQUE (business_id, shipment_package_id);
alter table public.trendyol_sync_queue add constraint trendyol_sync_queue_business_id_offer_id_op_key UNIQUE (business_id, offer_id, op);
alter table public.trendyol_variants add constraint trendyol_variants_business_id_barcode_key UNIQUE (business_id, barcode);
alter table privat.cont_cod add constraint cont_cod_destinatie_are_forma CHECK ((((fel = 'telefon'::text) AND (length(destinatie) >= 9)) OR ((fel = 'email'::text) AND (destinatie ~ '^[^@[:space:],;<>"\\]+@[^@[:space:],;<>"\\]+\.[a-z]{2,}$'::text) AND (length(destinatie) <= 254))));
alter table privat.cont_cod add constraint cont_cod_fel_check CHECK ((fel = ANY (ARRAY['email'::text, 'telefon'::text])));
alter table privat.cont_cod add constraint cont_cod_parola_forma CHECK (((parola_hash IS NULL) OR ((scop = 'inregistrare'::text) AND (parola_hash ~~ 'scrypt$%'::text))));
alter table privat.cont_cod add constraint cont_cod_scop_check CHECK ((scop = ANY (ARRAY['intrare'::text, 'adaugare-contact'::text, 'inregistrare'::text, 'resetare-parola'::text, 'doi-pasi'::text])));
alter table privat.cont_comanda add constraint cont_comanda_temei_check CHECK ((temei = ANY (ARRAY['jeton-email'::text, 'contact-verificat'::text, 'numar-plus-contact'::text, 'legat-de-comerciant'::text, 'plasata-in-cont'::text])));
alter table privat.cont_comanda add constraint cont_comanda_vedere_check CHECK ((vedere = ANY (ARRAY['redusa'::text, 'intreaga'::text])));
alter table privat.cont_contact add constraint cont_contact_email_are_arond CHECK (((fel <> 'email'::text) OR (POSITION(('@'::text) IN (valoare)) > 1)));
alter table privat.cont_contact add constraint cont_contact_fel_check CHECK ((fel = ANY (ARRAY['email'::text, 'telefon'::text])));
alter table privat.cont_contact add constraint cont_contact_telefon_are_cifre CHECK (((fel <> 'telefon'::text) OR (length(valoare) >= 9)));
alter table privat.cont_contact_blocat add constraint cont_contact_blocat_fel_check CHECK ((fel = ANY (ARRAY['email'::text, 'telefon'::text])));
alter table privat.cont_contact_blocat add constraint cont_contact_blocat_motiv_check CHECK ((motiv = 'contestat'::text));
alter table privat.cont_cumparator add constraint cont_cumparator_adresa_forma CHECK (((adresa IS NULL) OR ((jsonb_typeof(adresa) = 'object'::text) AND (length((adresa)::text) <= 600))));
alter table privat.cont_cumparator add constraint cont_cumparator_nume_lungime CHECK ((length(nume) <= 120));
alter table privat.cont_cumparator add constraint cont_cumparator_parola_forma CHECK (((parola_hash IS NULL) OR (parola_hash ~~ 'scrypt$%'::text)));
alter table privat.cont_cumparator add constraint cont_cumparator_telefon_forma CHECK (((telefon IS NULL) OR ((length(telefon) <= 20) AND ((length(regexp_replace(telefon, '[^0-9]'::text, ''::text, 'g'::text)) >= 9) AND (length(regexp_replace(telefon, '[^0-9]'::text, ''::text, 'g'::text)) <= 15)))));
alter table privat.cont_instiintare add constraint cont_instiintare_canal_check CHECK ((canal = ANY (ARRAY['email'::text, 'sms'::text])));
alter table privat.cont_poza add constraint cont_poza_imagine_check CHECK (((octet_length(imagine) >= 1) AND (octet_length(imagine) <= 200000)));
alter table privat.cont_sesiune add constraint cont_sesiune_motiv_incheiere_check CHECK ((motiv_incheiere = ANY (ARRAY['iesire'::text, 'rotire'::text, 'refolosire'::text, 'epoca'::text, 'expirare'::text, 'inactivitate'::text, 'stingere'::text, 'stergere'::text])));
alter table public.aboutyou_batches add constraint aboutyou_batches_kind_check CHECK ((kind = ANY (ARRAY['product'::text, 'stock'::text, 'stock_removal'::text, 'price'::text, 'status'::text, 'removal'::text, 'ship'::text, 'cancel'::text, 'return'::text])));
alter table public.aboutyou_bulk_jobs add constraint aboutyou_bulk_jobs_op_check CHECK ((op = ANY (ARRAY['upsert'::text, 'price'::text, 'publish'::text])));
alter table public.aboutyou_bulk_jobs add constraint aboutyou_bulk_jobs_status_check CHECK ((status = ANY (ARRAY['deschis'::text, 'gata'::text, 'oprit'::text])));
alter table public.aboutyou_intentii add constraint aboutyou_intentii_op_check CHECK ((op = ANY (ARRAY['upsert'::text, 'stock'::text, 'price'::text])));
alter table public.aboutyou_intentii add constraint aboutyou_intentii_status_check CHECK ((status = ANY (ARRAY['deschis'::text, 'abandonat'::text])));
alter table public.aboutyou_sync_queue add constraint aboutyou_sync_queue_op_check CHECK ((op = ANY (ARRAY['upsert'::text, 'delete'::text, 'publish'::text, 'stock'::text, 'price'::text, 'ship'::text, 'status'::text])));
alter table public.blog_authors add constraint blog_authors_slug_form CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text));
alter table public.blog_categories add constraint blog_categories_slug_form CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text));
alter table public.blog_posts add constraint blog_posts_cta_is_object CHECK (((cta IS NULL) OR (jsonb_typeof(cta) = 'object'::text)));
alter table public.blog_posts add constraint blog_posts_faq_is_list CHECK ((jsonb_typeof(faq) = 'array'::text));
alter table public.blog_posts add constraint blog_posts_published_has_date CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)));
alter table public.blog_posts add constraint blog_posts_slug_form CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text));
alter table public.blog_posts add constraint blog_posts_status_known CHECK ((status = ANY (ARRAY['draft'::text, 'review'::text, 'published'::text, 'archived'::text])));
alter table public.blog_redirects add constraint blog_redirects_fel_check CHECK ((fel = ANY (ARRAY['articol'::text, 'categorie'::text, 'autor'::text])));
alter table public.blog_redirects add constraint blog_redirects_not_circular CHECK ((from_slug <> to_slug));
alter table public.blog_tags add constraint blog_tags_slug_form CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text));
alter table public.brands add constraint brands_descriere_lungime CHECK (((description IS NULL) OR (char_length(description) <= 5000)));
alter table public.brands add constraint brands_logo_https CHECK (((logo_url IS NULL) OR ((logo_url ~ '^https://'::text) AND (char_length(logo_url) <= 1000))));
alter table public.brands add constraint brands_name_curat CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 120))));
alter table public.businesses add constraint businesses_primary_color_hex CHECK ((primary_color ~ '^#[0-9A-Fa-f]{6}$'::text));
alter table public.businesses add constraint businesses_slug_format CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'::text));
alter table public.businesses add constraint businesses_type_check CHECK ((type = ANY (ARRAY['minisite'::text, 'ministore'::text])));
alter table public.categories add constraint categories_seo_description_lungime CHECK ((char_length(seo_description) <= 1000));
alter table public.custom_pages add constraint custom_pages_blocks_marime CHECK ((octet_length((blocks)::text) <= 1000000));
alter table public.customer_segments add constraint customer_segments_fel_check CHECK ((fel = ANY (ARRAY['criterii'::text, 'lista'::text])));
alter table public.discounts add constraint discounts_generat_de_check CHECK (((generat_de IS NULL) OR (generat_de = 'themarketer'::text)));
alter table public.discounts add constraint discounts_per_customer_limit_pozitiv CHECK (((per_customer_limit IS NULL) OR (per_customer_limit >= 1)));
alter table public.discounts add constraint discounts_type_check CHECK ((type = ANY (ARRAY['percent'::text, 'fixed'::text, 'free_shipping'::text])));
alter table public.domain_orders add constraint domain_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'cancelled'::text, 'refunded'::text])));
alter table public.easysales_caracteristici add constraint easysales_caracteristici_stare_check CHECK ((stare = ANY (ARRAY['de_trimis'::text, 'trimis'::text, 'respins'::text])));
alter table public.easysales_categorii add constraint easysales_categorii_stare_check CHECK ((stare = ANY (ARRAY['de_trimis'::text, 'trimis'::text, 'respins'::text, 'scoasa'::text])));
alter table public.easysales_comenzi add constraint easysales_comenzi_directie_check CHECK ((directie = ANY (ARRAY['iesire'::text, 'intrare'::text])));
alter table public.easysales_comenzi add constraint easysales_comenzi_efect_check CHECK (((efect IS NULL) OR (efect = ANY (ARRAY['umbra'::text, 'aplicat'::text]))));
alter table public.easysales_comenzi add constraint easysales_comenzi_stapan_check CHECK ((stapan = ANY (ARRAY['easysales'::text, 'edinio'::text])));
alter table public.easysales_comenzi add constraint easysales_comenzi_stare_check CHECK ((stare = ANY (ARRAY['asteapta_plata'::text, 'de_trimis'::text, 'trimisa'::text, 'necunoscuta'::text, 'refuzata'::text, 'respinsa_local'::text, 'blocata_plafon'::text, 'abandonata'::text, 'anulata_inainte'::text, 'preluata_edinio'::text, 'conflict'::text, 'externa'::text, 'consumata'::text, 'neconsumata'::text])));
alter table public.easysales_joburi add constraint easysales_joburi_fel_check CHECK ((fel = ANY (ARRAY['incarcare'::text, 'verificare'::text])));
alter table public.easysales_joburi add constraint easysales_joburi_stare_check CHECK ((stare = ANY (ARRAY['in_lucru'::text, 'gata'::text, 'oprit'::text, 'esuat'::text])));
alter table public.easysales_produse add constraint easysales_produse_stare_check CHECK ((stare = ANY (ARRAY['nou'::text, 'de_trimis'::text, 'trimis'::text, 'confirmat'::text, 'blocat'::text, 'respins'::text, 'disparut'::text, 'exclus'::text, 'arhivat'::text])));
alter table public.easysales_sync_queue add constraint easysales_sync_queue_op_check CHECK ((op = ANY (ARRAY['comanda_trimite'::text, 'comanda_anuleaza'::text, 'comanda_citeste'::text, 'extern_citeste'::text, 'articol_continut'::text, 'articol_pret'::text, 'articol_stoc'::text, 'articol_sterge'::text, 'categorie'::text, 'caracteristica'::text])));
alter table public.edinio_conversion_outbox add constraint edinio_conversion_outbox_destinatie_check CHECK ((destinatie = ANY (ARRAY['meta'::text, 'tiktok'::text])));
alter table public.emag_sync_queue add constraint emag_sync_queue_op_check CHECK ((op = ANY (ARRAY['oferta'::text, 'pret'::text, 'stoc'::text, 'retragere'::text, 'masuratori'::text])));
alter table public.email_marketing_coada add constraint email_marketing_coada_fel_check CHECK ((fel = ANY (ARRAY['creata'::text, 'platita'::text, 'expediata'::text, 'livrata'::text, 'anulata'::text, 'rambursata'::text])));
alter table public.email_marketing_coada add constraint email_marketing_coada_furnizor_check CHECK ((furnizor = ANY (ARRAY['mailchimp'::text, 'brevo'::text, 'klaviyo'::text, 'themarketer'::text])));
alter table public.error_logs add constraint error_logs_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'error'::text, 'critical'::text])));
alter table public.hontrio_conexiuni add constraint hontrio_conexiuni_motiv_revocare_check CHECK ((motiv_revocare = ANY (ARRAY['comerciant'::text, 'hontrio'::text, 'inlocuita'::text, 'cod_refolosit'::text])));
alter table public.hontrio_conexiuni add constraint hontrio_conexiuni_revocare_cu_motiv CHECK (((revocat_la IS NULL) = (motiv_revocare IS NULL)));
alter table public.intentii_publicare add constraint intentii_publicare_marketplace_check CHECK ((marketplace = ANY (ARRAY['trendyol'::text, 'emag'::text, 'aboutyou'::text])));
alter table public.intentii_publicare add constraint intentii_publicare_sursa_check CHECK ((sursa = ANY (ARRAY['auto_publish'::text, 'import'::text, 'manual'::text])));
alter table public.olx_adverts add constraint olx_adverts_dezactivat_de_check CHECK (((dezactivat_de IS NULL) OR (dezactivat_de = ANY (ARRAY['om'::text, 'stoc'::text, 'produs-inactiv'::text, 'inainte-de-stergere'::text]))));
alter table public.olx_sync_queue add constraint olx_sync_queue_op_check CHECK ((op = ANY (ARRAY['upsert'::text, 'delete'::text, 'deactivate'::text, 'activate'::text])));
alter table public.operatii_externe add constraint operatii_externe_fel_check CHECK ((fel = ANY (ARRAY['awb'::text, 'anulare_awb'::text, 'ridicare'::text, 'factura'::text, 'proforma'::text, 'storno'::text, 'anulare_document'::text, 'plata'::text, 'incasare'::text, 'rambursare'::text, 'publicare'::text, 'retragere'::text, 'expediere'::text, 'export'::text, 'proba'::text])));
alter table public.operatii_externe add constraint operatii_externe_furnizor_check CHECK ((furnizor = ANY (ARRAY['cargus'::text, 'sameday'::text, 'fancourier'::text, 'dpd'::text, 'woot'::text, 'colete'::text, 'gls'::text, 'pallex'::text, 'ecolet'::text, 'posta'::text, 'innoship'::text, 'packeta'::text, 'smartship'::text, 'shipo'::text, 'fedex'::text, 'ups'::text, 'dhl'::text, 'curiera'::text, 'epacket'::text, 'smartbill'::text, 'oblio'::text, 'fgo'::text, 'facturis'::text, 'factureaza'::text, 'easybill'::text, 'saga'::text, 'stripe'::text, 'netopia'::text, 'ipay'::text, 'klarna'::text, 'revolut'::text, 'trendyol'::text, 'aboutyou'::text, 'olx'::text, 'gmc'::text, 'emag'::text, 'proba'::text])));
alter table public.operatii_externe add constraint operatii_externe_stare_check CHECK ((stare = ANY (ARRAY['in_curs'::text, 'reusit'::text, 'esuat'::text, 'necunoscut'::text, 'anulat'::text])));
alter table public.orders add constraint orders_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'paid'::text, 'refunded'::text])));
alter table public.orders add constraint orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text, 'delivered'::text, 'cancelled'::text, 'refunded'::text])));
alter table public.pepita_chei add constraint pepita_chei_fel_check CHECK ((fel = ANY (ARRAY['feed'::text, 'comenzi'::text])));
alter table public.pepita_comenzi add constraint pepita_comenzi_eticheta_stare_check CHECK (((eticheta_stare IS NULL) OR (eticheta_stare = ANY (ARRAY['lipsa'::text, 'salvata'::text, 'nevalida'::text, 'depozit-cazut'::text]))));
alter table public.pepita_comenzi add constraint pepita_comenzi_stare_check CHECK ((stare = ANY (ARRAY['importata'::text, 'carantina'::text, 'respinsa'::text])));
alter table public.pepita_listari add constraint pepita_listari_pret_override_check CHECK (((pret_override IS NULL) OR (pret_override > (0)::numeric)));
alter table public.pepita_listari add constraint pepita_listari_safety_stock_check CHECK (((safety_stock IS NULL) OR (safety_stock >= 0)));
alter table public.posta_plaja add constraint posta_plaja_cifre_check CHECK (((cifre >= 1) AND (cifre <= 28)));
alter table public.posta_plaja add constraint posta_plaja_interval_check CHECK ((de_la <= pana_la));
alter table public.posta_plaja add constraint posta_plaja_urmator_check CHECK ((urmator >= de_la));
alter table public.recenzii_produse add constraint recenzii_produse_id_extern_check CHECK (((length(id_extern) >= 1) AND (length(id_extern) <= 100)));
alter table public.recenzii_produse add constraint recenzii_produse_nota_check CHECK (((nota >= 0) AND (nota <= 10)));
alter table public.recenzii_produse add constraint recenzii_produse_sursa_check CHECK ((sursa = 'themarketer'::text));
alter table public.recovery_optout add constraint recovery_optout_are_un_contact CHECK (((email IS NOT NULL) OR (phone IS NOT NULL)));
alter table public.recovery_sends add constraint recovery_sends_canal_check CHECK ((canal = ANY (ARRAY['email'::text, 'sms'::text])));
alter table public.recovery_sends add constraint recovery_sends_sursa_check CHECK ((sursa = ANY (ARRAY['manual'::text, 'automatizare'::text])));
alter table public.saga_exporturi add constraint saga_exporturi_casa_check CHECK ((casa = ANY (ARRAY['smartbill'::text, 'oblio'::text, 'fgo'::text, 'facturis'::text, 'factureaza'::text, 'easybill'::text])));
alter table public.saga_exporturi add constraint saga_exporturi_cheie_check CHECK (((char_length(cheie) >= 1) AND (char_length(cheie) <= 200)));
alter table public.saga_exporturi add constraint saga_exporturi_fisier_check CHECK (((fisier IS NULL) OR (char_length(fisier) <= 200)));
alter table public.saga_exporturi add constraint saga_exporturi_mesaj_check CHECK (((mesaj IS NULL) OR (char_length(mesaj) <= 1000)));
alter table public.saga_exporturi add constraint saga_exporturi_raport_check CHECK (((raport IS NULL) OR (char_length(raport) <= 4000)));
alter table public.saga_exporturi add constraint saga_exporturi_stare_check CHECK ((stare = ANY (ARRAY['importat'::text, 'incarcat'::text, 'avertismente'::text, 'respins'::text, 'refuzat'::text, 'necunoscut'::text, 'nepregatit'::text])));
alter table public.saga_exporturi add constraint saga_exporturi_sursa_check CHECK ((sursa = ANY (ARRAY['manual'::text, 'lot'::text, 'automat'::text])));
alter table public.saga_exporturi add constraint saga_exporturi_tip_check CHECK ((tip = ANY (ARRAY['factura'::text, 'storno'::text])));
alter table public.site_analytics add constraint site_analytics_device_check CHECK ((device = ANY (ARRAY['mobile'::text, 'tablet'::text, 'desktop'::text])));
alter table public.sms_campaign_destinatari add constraint sms_campaign_destinatari_stare_check CHECK ((stare = ANY (ARRAY['de_trimis'::text, 'in_lucru'::text, 'trimis'::text, 'esuat'::text, 'sarit'::text, 'necunoscut'::text])));
alter table public.sms_campaigns add constraint sms_campaigns_status_check CHECK ((status = ANY (ARRAY['in_curs'::text, 'sent'::text, 'partial'::text, 'failed'::text, 'oprita'::text])));
alter table public.stock_feed_sources add constraint stock_feed_sources_frequency_check CHECK ((frequency = ANY (ARRAY['hourly'::text, 'daily'::text])));
alter table public.stock_feed_sources add constraint stock_feed_sources_last_status_check CHECK ((last_status = ANY (ARRAY['ok'::text, 'error'::text])));
alter table public.stock_feed_sources add constraint stock_feed_sources_run_hour_check CHECK (((run_hour >= 0) AND (run_hour <= 23)));
alter table public.storefront_design_versions add constraint storefront_design_versions_origine_check CHECK ((origine = ANY (ARRAY['publicare'::text, 'inainte'::text, 'tema'::text, 'ciorna'::text])));
alter table public.support_messages add constraint support_messages_sender_type_check CHECK ((sender_type = ANY (ARRAY['user'::text, 'agent'::text])));
alter table public.support_tickets add constraint support_tickets_category_check CHECK ((category = ANY (ARRAY['store_design'::text, 'products'::text, 'orders'::text, 'customers'::text, 'payments'::text, 'integrations'::text, 'account'::text, 'technical'::text, 'billing'::text, 'feature'::text, 'other'::text])));
alter table public.support_tickets add constraint support_tickets_priority_check CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])));
alter table public.support_tickets add constraint support_tickets_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'resolved'::text, 'closed'::text])));
alter table public.tbi_cereri add constraint tbi_cereri_istoric_check CHECK ((jsonb_typeof(istoric) = 'array'::text));
alter table public.tbi_cereri add constraint tbi_cereri_mediu_check CHECK ((mediu = ANY (ARRAY['test'::text, 'live'::text])));
alter table public.tbi_cereri add constraint tbi_cereri_stare_check CHECK ((stare = ANY (ARRAY['creata'::text, 'trimisa'::text, 'in_analiza'::text, 'aprobata'::text, 'respinsa'::text, 'anulata'::text, 'eroare'::text])));
alter table public.tbi_cereri add constraint tbi_cereri_suma_check CHECK ((suma > (0)::numeric));
alter table public.themarketer_chei add constraint themarketer_chei_amprenta_check CHECK ((amprenta ~ '^[0-9a-f]{64}$'::text));
alter table public.trendyol_batches add constraint trendyol_batches_kind_check CHECK ((kind = ANY (ARRAY['product'::text, 'inventory'::text, 'archive'::text, 'update'::text, 'delete'::text, 'dezarhivare'::text, 'livrare'::text])));
alter table public.trendyol_listings add constraint trendyol_listings_origin_chk CHECK (((country_of_origin IS NULL) OR (country_of_origin ~ '^[A-Z]{2}$'::text)));
alter table public.trendyol_sync_queue add constraint trendyol_sync_queue_op_check CHECK ((op = ANY (ARRAY['upsert'::text, 'delete'::text, 'inventory'::text, 'livrare'::text])));
alter table public.users_profile add constraint users_profile_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'basic'::text, 'premium'::text, 'ultra'::text])));
alter table public.users_profile add constraint users_profile_plan_interval_check CHECK (((plan_interval IS NULL) OR (plan_interval = ANY (ARRAY['monthly'::text, 'annual'::text]))));
alter table public.users_profile add constraint users_profile_role_check CHECK ((role = ANY (ARRAY['user'::text, 'admin'::text, 'moderator'::text, 'editor'::text])));
alter table privat.cont_cod add constraint cont_cod_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.cont_cod add constraint cont_cod_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_comanda add constraint cont_comanda_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_comanda add constraint cont_comanda_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table privat.cont_contact add constraint cont_contact_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_contact_blocat add constraint cont_contact_blocat_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.cont_cumparator add constraint cont_cumparator_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.cont_dispozitiv add constraint cont_dispozitiv_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_instiintare add constraint cont_instiintare_business_fk FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.cont_instiintare add constraint cont_instiintare_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_jurnal add constraint cont_jurnal_business_fk FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.cont_jurnal add constraint cont_jurnal_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_poza add constraint cont_poza_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.cont_sesiune add constraint cont_sesiune_cont_id_business_id_fkey FOREIGN KEY (cont_id, business_id) REFERENCES privat.cont_cumparator(id, business_id) ON DELETE CASCADE;
alter table privat.saga_apel_in_curs add constraint saga_apel_in_curs_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table privat.store_settings add constraint store_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.abandoned_carts add constraint abandoned_carts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.abandoned_carts add constraint abandoned_carts_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.aboutyou_batches add constraint aboutyou_batches_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_listings add constraint aboutyou_listings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_listings add constraint aboutyou_listings_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.aboutyou_orders add constraint aboutyou_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_orders add constraint aboutyou_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.aboutyou_retururi add constraint aboutyou_retururi_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_retururi add constraint aboutyou_retururi_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.aboutyou_retururi add constraint aboutyou_retururi_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.aboutyou_sync_queue add constraint aboutyou_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_sync_queue add constraint aboutyou_sync_queue_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.aboutyou_variants add constraint aboutyou_variants_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.aboutyou_variants add constraint aboutyou_variants_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES aboutyou_listings(id) ON DELETE CASCADE;
alter table public.aboutyou_variants add constraint aboutyou_variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.admin_audit_log add constraint admin_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.announcements add constraint announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.blog_authors add constraint blog_authors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.blog_post_revisions add constraint blog_post_revisions_post_id_fkey FOREIGN KEY (post_id) REFERENCES blog_posts(id) ON DELETE CASCADE;
alter table public.blog_post_revisions add constraint blog_post_revisions_saved_by_fkey FOREIGN KEY (saved_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.blog_post_stats add constraint blog_post_stats_post_id_fkey FOREIGN KEY (post_id) REFERENCES blog_posts(id) ON DELETE CASCADE;
alter table public.blog_post_tags add constraint blog_post_tags_post_id_fkey FOREIGN KEY (post_id) REFERENCES blog_posts(id) ON DELETE CASCADE;
alter table public.blog_post_tags add constraint blog_post_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES blog_tags(id) ON DELETE CASCADE;
alter table public.blog_posts add constraint blog_posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES blog_authors(id) ON DELETE SET NULL;
alter table public.blog_posts add constraint blog_posts_category_id_fkey FOREIGN KEY (category_id) REFERENCES blog_categories(id) ON DELETE SET NULL;
alter table public.brands add constraint brands_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.brevo_suppressions add constraint brevo_suppressions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.business_daily_stats add constraint business_daily_stats_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.businesses add constraint businesses_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.catalog_cuvant add constraint catalog_cuvant_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.catalog_cuvinte_murdar add constraint catalog_cuvinte_murdar_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.catalog_index_cuvant add constraint catalog_index_cuvant_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.catalog_index_cuvant add constraint catalog_index_cuvant_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.catalog_murdar add constraint catalog_murdar_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.catalog_produs add constraint catalog_produs_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.catalog_produs add constraint catalog_produs_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.catalog_rezumat add constraint catalog_rezumat_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.catalog_rezumat_murdar add constraint catalog_rezumat_murdar_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.categories add constraint categories_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.categories add constraint categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE CASCADE;
alter table public.courier_settlements add constraint courier_settlements_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.courier_settlements add constraint courier_settlements_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.custom_pages add constraint custom_pages_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.customer_imports add constraint customer_imports_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.customer_imports add constraint customer_imports_creat_de_fkey FOREIGN KEY (creat_de) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.customer_segment_members add constraint customer_segment_members_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES customer_segments(id) ON DELETE CASCADE;
alter table public.customer_segments add constraint customer_segments_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.customer_segments add constraint customer_segments_creat_de_fkey FOREIGN KEY (creat_de) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.customers add constraint customers_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.dhl_etichete add constraint dhl_etichete_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.dhl_etichete add constraint dhl_etichete_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.discount_customer_uses add constraint discount_customer_uses_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.discount_customer_uses add constraint discount_customer_uses_discount_id_fkey FOREIGN KEY (discount_id) REFERENCES discounts(id) ON DELETE CASCADE;
alter table public.discounts add constraint discounts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.domain_orders add constraint domain_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.domain_orders add constraint domain_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.domains add constraint domains_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.domains add constraint domains_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.easysales_caracteristici add constraint easysales_caracteristici_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_categorii add constraint easysales_categorii_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_categorii add constraint easysales_categorii_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;
alter table public.easysales_comenzi add constraint easysales_comenzi_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_comenzi add constraint easysales_comenzi_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.easysales_joburi add constraint easysales_joburi_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_produse add constraint easysales_produse_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_produse add constraint easysales_produse_parinte_id_fkey FOREIGN KEY (parinte_id) REFERENCES easysales_produse(id) ON DELETE SET NULL;
alter table public.easysales_produse add constraint easysales_produse_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.easysales_request_log add constraint easysales_request_log_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_sync_queue add constraint easysales_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.easysales_webhook_inbox add constraint easysales_webhook_inbox_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_awb add constraint emag_awb_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_awb add constraint emag_awb_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.emag_nomenclatoare add constraint emag_nomenclatoare_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_offers add constraint emag_offers_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_offers add constraint emag_offers_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.emag_orders add constraint emag_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_orders add constraint emag_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.emag_request_log add constraint emag_request_log_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_rma add constraint emag_rma_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_rma add constraint emag_rma_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.emag_sync_queue add constraint emag_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.emag_sync_queue add constraint emag_sync_queue_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.email_automations add constraint email_automations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.email_marketing_coada add constraint email_marketing_coada_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.email_marketing_coada add constraint email_marketing_coada_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.error_logs add constraint error_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.fedex_etichete add constraint fedex_etichete_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.fedex_etichete add constraint fedex_etichete_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.forms add constraint forms_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.ga4_comenzi_raportate add constraint ga4_comenzi_raportate_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.ga4_comenzi_raportate add constraint ga4_comenzi_raportate_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.gmc_products add constraint gmc_products_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.gmc_products add constraint gmc_products_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.gmc_sync_queue add constraint gmc_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.gmc_sync_queue add constraint gmc_sync_queue_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.hontrio_coduri add constraint hontrio_coduri_aprobat_de_fkey FOREIGN KEY (aprobat_de) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.hontrio_coduri add constraint hontrio_coduri_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.hontrio_coduri add constraint hontrio_coduri_conexiune_id_fkey FOREIGN KEY (conexiune_id) REFERENCES hontrio_conexiuni(id) ON DELETE SET NULL;
alter table public.hontrio_conexiuni add constraint hontrio_conexiuni_aprobat_de_fkey FOREIGN KEY (aprobat_de) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.hontrio_conexiuni add constraint hontrio_conexiuni_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.intentii_publicare add constraint intentii_publicare_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.intentii_publicare add constraint intentii_publicare_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.invoices add constraint invoices_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.mailchimp_suppressions add constraint mailchimp_suppressions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.media_library add constraint media_library_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.media_library add constraint media_library_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.meta_comenzi_raportate add constraint meta_comenzi_raportate_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.meta_comenzi_raportate add constraint meta_comenzi_raportate_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.netopia_stari add constraint netopia_stari_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.notice_inbox add constraint notice_inbox_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.notice_inbox add constraint notice_inbox_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.notice_sms_log add constraint notice_sms_log_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.notice_sms_log add constraint notice_sms_log_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES sms_campaigns(id) ON DELETE SET NULL;
alter table public.notice_sms_log add constraint notice_sms_log_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.notifications add constraint notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.offers add constraint offers_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.olx_adverts add constraint olx_adverts_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.olx_adverts add constraint olx_adverts_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.olx_statistici_zilnice add constraint olx_statistici_zilnice_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.olx_sync_queue add constraint olx_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.olx_sync_queue add constraint olx_sync_queue_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.operatii_externe add constraint operatii_externe_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.operatii_externe add constraint operatii_externe_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.orders add constraint orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.orders add constraint orders_discount_id_fkey FOREIGN KEY (discount_id) REFERENCES discounts(id) ON DELETE SET NULL;
alter table public.orders add constraint orders_discount_use_id_fkey FOREIGN KEY (discount_use_id) REFERENCES discount_customer_uses(id) ON DELETE SET NULL;
alter table public.page_form_submissions add constraint page_form_submissions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.page_form_submissions add constraint page_form_submissions_form_id_fkey FOREIGN KEY (form_id) REFERENCES forms(id) ON DELETE SET NULL;
alter table public.page_form_submissions add constraint page_form_submissions_page_id_fkey FOREIGN KEY (page_id) REFERENCES custom_pages(id) ON DELETE SET NULL;
alter table public.pepita_articole add constraint pepita_articole_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.pepita_articole add constraint pepita_articole_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.pepita_chei add constraint pepita_chei_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.pepita_comenzi add constraint pepita_comenzi_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.pepita_comenzi add constraint pepita_comenzi_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.pepita_listari add constraint pepita_listari_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.pepita_listari add constraint pepita_listari_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.platform_settings add constraint platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.posta_plaja add constraint posta_plaja_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.product_import_rows add constraint product_import_rows_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.product_import_rows add constraint product_import_rows_import_id_fkey FOREIGN KEY (import_id) REFERENCES product_imports(id) ON DELETE CASCADE;
alter table public.product_import_rows add constraint product_import_rows_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.product_imports add constraint product_imports_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.product_imports add constraint product_imports_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.products add constraint products_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.recenzii_produse add constraint recenzii_produse_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.recenzii_produse add constraint recenzii_produse_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
alter table public.recovery_optout add constraint recovery_optout_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.recovery_sends add constraint recovery_sends_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.recovery_sends add constraint recovery_sends_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES abandoned_carts(id) ON DELETE CASCADE;
alter table public.recovery_sends add constraint recovery_sends_comanda_id_fkey FOREIGN KEY (comanda_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.return_requests add constraint return_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.return_requests add constraint return_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.saga_exporturi add constraint saga_exporturi_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.saga_exporturi add constraint saga_exporturi_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.site_analytics add constraint site_analytics_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.sms_campaign_destinatari add constraint sms_campaign_destinatari_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.sms_campaign_destinatari add constraint sms_campaign_destinatari_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES sms_campaigns(id) ON DELETE CASCADE;
alter table public.sms_campaigns add constraint sms_campaigns_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.sms_optout add constraint sms_optout_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.sms_templates add constraint sms_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.stock_feed_sources add constraint stock_feed_sources_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.stock_feed_sources add constraint stock_feed_sources_last_import_id_fkey FOREIGN KEY (last_import_id) REFERENCES product_imports(id) ON DELETE SET NULL;
alter table public.stock_feed_sources add constraint stock_feed_sources_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.storefront_design_versions add constraint storefront_design_versions_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.storefront_design_versions add constraint storefront_design_versions_publicat_de_fkey FOREIGN KEY (publicat_de) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.support_messages add constraint support_messages_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
alter table public.support_tickets add constraint support_tickets_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE SET NULL;
alter table public.support_tickets add constraint support_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.tbi_cereri add constraint tbi_cereri_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.tbi_cereri add constraint tbi_cereri_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.themarketer_chei add constraint themarketer_chei_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.themarketer_stare add constraint themarketer_stare_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.tiktok_comenzi_raportate add constraint tiktok_comenzi_raportate_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.tiktok_comenzi_raportate add constraint tiktok_comenzi_raportate_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.trendyol_batches add constraint trendyol_batches_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_claim_items add constraint trendyol_claim_items_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_claim_items add constraint trendyol_claim_items_claim_row_id_fkey FOREIGN KEY (claim_row_id) REFERENCES trendyol_claims(id) ON DELETE CASCADE;
alter table public.trendyol_claims add constraint trendyol_claims_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_claims add constraint trendyol_claims_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.trendyol_listings add constraint trendyol_listings_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_listings add constraint trendyol_listings_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.trendyol_orders add constraint trendyol_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_orders add constraint trendyol_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.trendyol_sync_queue add constraint trendyol_sync_queue_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_sync_queue add constraint trendyol_sync_queue_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.trendyol_variants add constraint trendyol_variants_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.trendyol_variants add constraint trendyol_variants_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES trendyol_listings(id) ON DELETE CASCADE;
alter table public.trendyol_variants add constraint trendyol_variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public.ups_etichete add constraint ups_etichete_business_id_fkey FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public.ups_etichete add constraint ups_etichete_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.users_profile add constraint users_profile_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ── CAMPURI CRIPTATE ──────────────────────────────────────
-- Randuri, nu date: fara ele, prima reconstruire a vederii o lasa FARA decriptare.
insert into privat.campuri_secrete (coloana, cale) values ('aboutyou_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('aboutyou_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('brevo_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('brevo_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('cargus_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('cargus_config', 'subscription_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('colete_config', 'client_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('colete_config', 'token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('curiera_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('dhl_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('dpd_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easybill_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'access_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'client_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'pat') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'refresh_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('easysales_config', 'website_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('ecolet_config', 'api_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('emag_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('email_config', 'smtp.pass') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('epacket_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('factureaza_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('facturis_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('facturis_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('fan_courier_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('fedex_config', 'client_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('fgo_config', 'private_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('gls_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('google_analytics_config', 'api_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('google_analytics_config', 'refresh_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('google_merchant_config', 'refresh_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('innoship_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('innoship_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('ipay_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('klarna_config', 'authorization_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('klarna_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('klaviyo_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('mailchimp_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('mailchimp_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('meta_capi_config', 'access_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('netopia_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('netopia_config', 'pos_signature') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('notice_config', 'api_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('notice_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('oblio_config', 'client_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('olx_config', 'access_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('olx_config', 'refresh_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('packeta_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('packeta_config', 'api_password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('pallex_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('pepita_config', 'feed_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('pepita_config', 'order_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('posta_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('revolut_config', 'secret_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('revolut_config', 'signing_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('revolut_config', 'token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('saga_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('sameday_config', 'password') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('shipo_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('smartbill_config', 'token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('smartship_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('smso_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('suport_config', 'intercom_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('suport_config', 'tawkto_cheie_api') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('suport_config', 'zendesk_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('tbi_config', 'cheie_criptare') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('tbi_config', 'reseller_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('themarketer_config', 'cheie_feed') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('themarketer_config', 'rest_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('tiktok_capi_config', 'access_token') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('trendyol_config', 'api_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('trendyol_config', 'api_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('trendyol_config', 'webhook_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('ups_config', 'client_secret') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('woot_config', 'public_key') on conflict do nothing;
insert into privat.campuri_secrete (coloana, cale) values ('woot_config', 'secret_key') on conflict do nothing;

-- ── INDEXURI ──────────────────────────────────────────────
CREATE INDEX idx_cont_cod_cautare ON privat.cont_cod USING btree (business_id, fel, destinatie, creat_la DESC);
CREATE INDEX idx_cont_cod_cont ON privat.cont_cod USING btree (cont_id, business_id);
CREATE INDEX idx_cont_cod_curatenie ON privat.cont_cod USING btree (expira_la);
CREATE INDEX idx_cont_cod_ip ON privat.cont_cod USING btree (business_id, ip, creat_la DESC);
CREATE INDEX idx_cont_cod_provocare ON privat.cont_cod USING btree (business_id, provocare_hash, creat_la DESC) WHERE (provocare_hash IS NOT NULL);
CREATE INDEX idx_cont_comanda_cont ON privat.cont_comanda USING btree (cont_id, business_id, revendicat_la DESC);
CREATE INDEX idx_cont_comanda_magazin ON privat.cont_comanda USING btree (business_id);
CREATE INDEX idx_cont_contact_blocat_curatenie ON privat.cont_contact_blocat USING btree (expira_la);
CREATE INDEX idx_cont_contact_cont ON privat.cont_contact USING btree (cont_id, business_id);
CREATE INDEX idx_cont_cumparator_magazin ON privat.cont_cumparator USING btree (business_id, creat_la DESC);
CREATE INDEX idx_cont_dispozitiv_cont ON privat.cont_dispozitiv USING btree (cont_id, business_id, folosit_la DESC);
CREATE INDEX idx_cont_dispozitiv_curatenie ON privat.cont_dispozitiv USING btree (expira_la);
CREATE INDEX idx_cont_instiintare_cont ON privat.cont_instiintare USING btree (cont_id, business_id);
CREATE INDEX idx_cont_instiintare_de_trimis ON privat.cont_instiintare USING btree (creata_la) WHERE (trimisa_la IS NULL);
CREATE INDEX idx_cont_instiintare_magazin ON privat.cont_instiintare USING btree (business_id);
CREATE INDEX idx_cont_jurnal_cont ON privat.cont_jurnal USING btree (cont_id, business_id, creat_la DESC);
CREATE INDEX idx_cont_jurnal_curatenie ON privat.cont_jurnal USING btree (creat_la);
CREATE INDEX idx_cont_jurnal_magazin ON privat.cont_jurnal USING btree (business_id, creat_la DESC);
CREATE INDEX idx_cont_sesiune_cont ON privat.cont_sesiune USING btree (cont_id, business_id);
CREATE INDEX idx_cont_sesiune_curatenie ON privat.cont_sesiune USING btree (expira_la);
CREATE INDEX ritm_extern_actualizat_idx ON privat.ritm_extern USING btree (actualizat_la);
CREATE UNIQUE INDEX uq_cont_contact ON privat.cont_contact USING btree (business_id, fel, valoare);
CREATE INDEX abandoned_carts_business_email_idx ON public.abandoned_carts USING btree (business_id, email);
CREATE INDEX abandoned_carts_business_phone_idx ON public.abandoned_carts USING btree (business_id, phone);
CREATE UNIQUE INDEX abandoned_carts_business_session_uidx ON public.abandoned_carts USING btree (business_id, session_id);
CREATE INDEX abandoned_carts_business_status_activity_idx ON public.abandoned_carts USING btree (business_id, status, last_activity_at DESC);
CREATE INDEX abandoned_carts_neignorate_idx ON public.abandoned_carts USING btree (business_id, status, last_activity_at DESC) WHERE (ignorat_la IS NULL);
CREATE INDEX abandoned_carts_order_id_idx ON public.abandoned_carts USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX aboutyou_batches_deschise_idx ON public.aboutyou_batches USING btree (business_id, submitted_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text, 'retry'::text]));
CREATE INDEX aboutyou_batches_generatie_idx ON public.aboutyou_batches USING btree (business_id, kind, generatie) WHERE (generatie IS NOT NULL);
CREATE UNIQUE INDEX aboutyou_batches_intent_uidx ON public.aboutyou_batches USING btree (business_id, intent_id) WHERE (intent_id IS NOT NULL);
CREATE INDEX aboutyou_batches_intentii_idx ON public.aboutyou_batches USING btree (business_id, submitted_at) WHERE (status = 'intentie'::text);
CREATE INDEX aboutyou_batches_request_idx ON public.aboutyou_batches USING btree (business_id, batch_request_id);
CREATE INDEX aboutyou_bulk_jobs_deschise_idx ON public.aboutyou_bulk_jobs USING btree (atins_la) WHERE (status = 'deschis'::text);
CREATE UNIQUE INDEX aboutyou_bulk_jobs_unic_deschis_idx ON public.aboutyou_bulk_jobs USING btree (business_id, op) WHERE (status = 'deschis'::text);
CREATE INDEX aboutyou_inbox_de_reluat_idx ON public.aboutyou_webhook_inbox USING btree (business_id, primit_la) WHERE (prelucrat_la IS NULL);
CREATE INDEX aboutyou_intentii_deschise_idx ON public.aboutyou_intentii USING btree (business_id, creat_la) WHERE (status = 'deschis'::text);
CREATE UNIQUE INDEX aboutyou_intentii_unic_idx ON public.aboutyou_intentii USING btree (business_id, product_id, op);
CREATE INDEX aboutyou_listari_scoase_cautare_idx ON public.aboutyou_listari_scoase USING btree (business_id, style_key);
CREATE INDEX aboutyou_orders_order_id_idx ON public.aboutyou_orders USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX aboutyou_orders_reintrebat_idx ON public.aboutyou_orders USING btree (business_id, reintrebat_la NULLS FIRST);
CREATE INDEX aboutyou_retururi_de_rezolvat_idx ON public.aboutyou_retururi USING btree (business_id, created_at DESC) WHERE (repus_in_stoc_la IS NULL);
CREATE INDEX aboutyou_retururi_order_id_idx ON public.aboutyou_retururi USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX aboutyou_retururi_product_id_idx ON public.aboutyou_retururi USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX aboutyou_sku_istoric_cautare_idx ON public.aboutyou_sku_istoric USING btree (business_id, sku);
CREATE INDEX aboutyou_sync_queue_ordine_idx ON public.aboutyou_sync_queue USING btree (prioritate, created_at);
CREATE INDEX aboutyou_veghe_magazin_idx ON public.aboutyou_veghe USING btree (business_id);
CREATE INDEX aboutyou_veghe_scadente_idx ON public.aboutyou_veghe USING btree (urmatoarea_verificare);
CREATE INDEX aboutyou_webhook_inbox_neprelucrate_idx ON public.aboutyou_webhook_inbox USING btree (business_id, primit_la) WHERE (prelucrat_la IS NULL);
CREATE INDEX announcements_feed_idx ON public.announcements USING btree (is_published, is_pinned DESC, published_at DESC);
CREATE INDEX bds_biz_zi ON public.business_daily_stats USING btree (business_id, zi DESC);
CREATE UNIQUE INDEX blog_authors_un_cont ON public.blog_authors USING btree (user_id) WHERE (user_id IS NOT NULL);
CREATE INDEX blog_post_revisions_post_idx ON public.blog_post_revisions USING btree (post_id, created_at DESC);
CREATE INDEX blog_post_tags_tag_idx ON public.blog_post_tags USING btree (tag_id);
CREATE INDEX blog_posts_author_idx ON public.blog_posts USING btree (author_id);
CREATE INDEX blog_posts_category_idx ON public.blog_posts USING btree (category_id);
CREATE INDEX blog_posts_cauta_idx ON public.blog_posts USING gin (cauta extensions.gin_trgm_ops);
CREATE UNIQUE INDEX blog_posts_o_singura_vitrina ON public.blog_posts USING btree ((true)) WHERE is_featured;
CREATE INDEX blog_posts_ordine_publica_idx ON public.blog_posts USING btree (is_pinned DESC, published_at DESC NULLS LAST) WHERE (status = 'published'::text);
CREATE INDEX blog_posts_public_order_idx ON public.blog_posts USING btree (status, published_at DESC NULLS LAST);
CREATE UNIQUE INDEX blog_redirects_fel_from ON public.blog_redirects USING btree (fel, from_slug);
CREATE INDEX blog_subscribers_confirmed_idx ON public.blog_subscribers USING btree (confirmed_at) WHERE (confirmed_at IS NOT NULL);
CREATE INDEX blog_subscribers_token_hash ON public.blog_subscribers USING btree (token_hash) WHERE (token_hash IS NOT NULL);
CREATE UNIQUE INDEX blog_subscribers_unsub_token ON public.blog_subscribers USING btree (unsub_token) WHERE (unsub_token IS NOT NULL);
CREATE UNIQUE INDEX brands_business_nume_key ON public.brands USING btree (business_id, lower(name));
CREATE INDEX brevo_suppressions_business_email_idx ON public.brevo_suppressions USING btree (business_id, email);
CREATE INDEX catalog_index_cuvant_product_id_idx ON public.catalog_index_cuvant USING btree (product_id);
CREATE INDEX categories_business_id_idx ON public.categories USING btree (business_id);
CREATE INDEX categories_parent_id_idx ON public.categories USING btree (parent_id);
CREATE INDEX cm_biz ON public.catalog_murdar USING btree (business_id, marcat_la);
CREATE INDEX coada_conversii_de_trimis ON public.edinio_conversion_outbox USING btree (next_retry_at) WHERE ((trimis_la IS NULL) AND (abandonat_la IS NULL));
CREATE INDEX coada_conversii_dupa_vizitator ON public.edinio_conversion_outbox USING btree (vizitator) WHERE ((vizitator IS NOT NULL) AND (trimis_la IS NULL) AND (abandonat_la IS NULL));
CREATE UNIQUE INDEX coada_conversii_unic ON public.edinio_conversion_outbox USING btree (destinatie, nume_eveniment, event_id);
CREATE INDEX courier_settlements_awb_idx ON public.courier_settlements USING btree (business_id, awb_number);
CREATE INDEX courier_settlements_biz_idx ON public.courier_settlements USING btree (business_id, transfer_date DESC);
CREATE INDEX courier_settlements_order_idx ON public.courier_settlements USING btree (order_id);
CREATE INDEX cp_cat ON public.catalog_produs USING btree (business_id, category);
CREATE INDEX cp_creat ON public.catalog_produs USING btree (business_id, creat DESC, product_id);
CREATE INDEX cp_fat ON public.catalog_produs USING gin (fatete);
CREATE INDEX cp_ord ON public.catalog_produs USING btree (business_id, is_featured DESC, sort_order, product_id);
CREATE INDEX cp_pret ON public.catalog_produs USING btree (business_id, price_min, product_id);
CREATE INDEX cp_trgm ON public.catalog_produs USING gin (cauta_norm extensions.gin_trgm_ops);
CREATE INDEX custom_pages_business_published_idx ON public.custom_pages USING btree (business_id, is_published);
CREATE INDEX customer_imports_business_idx ON public.customer_imports USING btree (business_id, creat_la DESC);
CREATE INDEX customer_imports_creat_de_idx ON public.customer_imports USING btree (creat_de);
CREATE INDEX customer_segment_members_segment_idx ON public.customer_segment_members USING btree (segment_id);
CREATE INDEX customer_segments_business_idx ON public.customer_segments USING btree (business_id, creat_la DESC);
CREATE INDEX customer_segments_creat_de_idx ON public.customer_segments USING btree (creat_de);
CREATE UNIQUE INDEX customer_segments_nume_uidx ON public.customer_segments USING btree (business_id, lower(btrim(regexp_replace(nume, '\s+'::text, ' '::text, 'g'::text))));
CREATE INDEX cw_semn ON public.catalog_cuvant USING btree (business_id, semnatura);
CREATE INDEX cw_trgm ON public.catalog_cuvant USING gin (cuvant extensions.gin_trgm_ops);
CREATE INDEX dhl_etichete_business_idx ON public.dhl_etichete USING btree (business_id, creat_la DESC);
CREATE INDEX dhl_etichete_order_id_idx ON public.dhl_etichete USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX discounts_generate_idx ON public.discounts USING btree (business_id, created_at DESC) WHERE (generat_de IS NOT NULL);
CREATE UNIQUE INDEX domain_orders_stripe_session_id_key ON public.domain_orders USING btree (stripe_session_id) WHERE (stripe_session_id IS NOT NULL);
CREATE UNIQUE INDEX domains_business_domain_key ON public.domains USING btree (business_id, domain);
CREATE INDEX easysales_categorii_categorie_idx ON public.easysales_categorii USING btree (category_id);
CREATE INDEX easysales_comenzi_display_idx ON public.easysales_comenzi USING btree (business_id, es_display_id) WHERE (es_display_id IS NOT NULL);
CREATE UNIQUE INDEX easysales_comenzi_iesire_idx ON public.easysales_comenzi USING btree (order_uuid) WHERE (directie = 'iesire'::text);
CREATE UNIQUE INDEX easysales_comenzi_internal_idx ON public.easysales_comenzi USING btree (business_id, es_internal_id) WHERE (es_internal_id IS NOT NULL);
CREATE INDEX easysales_comenzi_order_idx ON public.easysales_comenzi USING btree (order_id);
CREATE INDEX easysales_comenzi_stare_idx ON public.easysales_comenzi USING btree (business_id, stare);
CREATE INDEX easysales_joburi_magazin_idx ON public.easysales_joburi USING btree (business_id, pornit_la DESC);
CREATE UNIQUE INDEX easysales_joburi_unul_viu ON public.easysales_joburi USING btree (business_id, fel) WHERE (stare = 'in_lucru'::text);
CREATE INDEX easysales_produse_parinte_idx ON public.easysales_produse USING btree (parinte_id);
CREATE INDEX easysales_produse_produs_idx ON public.easysales_produse USING btree (product_id);
CREATE UNIQUE INDEX easysales_produse_sku_idx ON public.easysales_produse USING btree (business_id, lower(sku_trimis)) WHERE (sku_trimis IS NOT NULL);
CREATE INDEX easysales_produse_stare_idx ON public.easysales_produse USING btree (business_id, stare);
CREATE INDEX easysales_request_log_biz_idx ON public.easysales_request_log USING btree (business_id, created_at DESC);
CREATE INDEX easysales_request_log_probleme_idx ON public.easysales_request_log USING btree (business_id, created_at DESC) WHERE (verdict <> 'reusit'::text);
CREATE INDEX easysales_request_log_varsta_idx ON public.easysales_request_log USING btree (created_at);
CREATE INDEX easysales_sync_queue_ordine_idx ON public.easysales_sync_queue USING btree (prioritate, created_at);
CREATE INDEX easysales_sync_queue_revendicat_idx ON public.easysales_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX easysales_webhook_inbox_biz_idx ON public.easysales_webhook_inbox USING btree (business_id, primit_la DESC);
CREATE INDEX easysales_webhook_inbox_de_prelucrat_idx ON public.easysales_webhook_inbox USING btree (primit_la) WHERE (prelucrat_la IS NULL);
CREATE INDEX emag_awb_de_urmarit_idx ON public.emag_awb USING btree (business_id, verificat_la NULLS FIRST) WHERE (livrat_la IS NULL);
CREATE INDEX emag_awb_order_id_idx ON public.emag_awb USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX emag_awb_order_idx ON public.emag_awb USING btree (order_id);
CREATE INDEX emag_nomenclatoare_business_idx ON public.emag_nomenclatoare USING btree (business_id);
CREATE INDEX emag_offers_business_status_idx ON public.emag_offers USING btree (business_id, status);
CREATE INDEX emag_offers_deriva_idx ON public.emag_offers USING btree (business_id) WHERE (deriva IS NOT NULL);
CREATE INDEX emag_offers_pnk_idx ON public.emag_offers USING btree (business_id, part_number_key) WHERE (part_number_key IS NOT NULL);
CREATE INDEX emag_offers_product_idx ON public.emag_offers USING btree (product_id);
CREATE UNIQUE INDEX emag_offers_produs_varianta_uidx ON public.emag_offers USING btree (business_id, product_id, COALESCE(variant_title, ''::text)) WHERE (product_id IS NOT NULL);
CREATE INDEX emag_offers_reconciliere_idx ON public.emag_offers USING btree (business_id, last_status_at NULLS FIRST);
CREATE INDEX emag_orders_awb_de_verificat_idx ON public.emag_orders USING btree (business_id, awb_uploaded_at) WHERE ((order_id IS NOT NULL) AND (order_status = ANY (ARRAY[2, 3, 4])));
CREATE INDEX emag_orders_business_status_idx ON public.emag_orders USING btree (business_id, order_status);
CREATE INDEX emag_orders_factura_de_urcat_idx ON public.emag_orders USING btree (business_id, created_at) WHERE (invoice_uploaded_at IS NULL);
CREATE INDEX emag_orders_order_id_idx ON public.emag_orders USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX emag_orders_order_idx ON public.emag_orders USING btree (order_id);
CREATE INDEX emag_orders_parcate_idx ON public.emag_orders USING btree (business_id, ingest_failed_at) WHERE (order_id IS NULL);
CREATE INDEX emag_request_log_biz_idx ON public.emag_request_log USING btree (business_id, created_at DESC);
CREATE INDEX emag_request_log_fir_idx ON public.emag_request_log USING btree (corelatie) WHERE (corelatie IS NOT NULL);
CREATE INDEX emag_request_log_iduri_idx ON public.emag_request_log USING gin (emag_ids);
CREATE INDEX emag_request_log_probleme_idx ON public.emag_request_log USING btree (business_id, created_at DESC) WHERE (verdict <> 'reusit'::text);
CREATE INDEX emag_request_log_varsta_idx ON public.emag_request_log USING btree (created_at);
CREATE INDEX emag_rma_business_status_idx ON public.emag_rma USING btree (business_id, request_status);
CREATE INDEX emag_rma_order_id_idx ON public.emag_rma USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX emag_sync_queue_created_idx ON public.emag_sync_queue USING btree (created_at);
CREATE INDEX emag_sync_queue_ordine_idx ON public.emag_sync_queue USING btree (prioritate, created_at);
CREATE INDEX emag_sync_queue_product_idx ON public.emag_sync_queue USING btree (product_id);
CREATE INDEX emag_sync_queue_revendicat_idx ON public.emag_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX email_marketing_coada_comanda_idx ON public.email_marketing_coada USING btree (order_id, furnizor, id);
CREATE INDEX email_marketing_coada_scadente_idx ON public.email_marketing_coada USING btree (next_retry_at) WHERE ((trimis_la IS NULL) AND (abandonat_la IS NULL));
CREATE INDEX fedex_etichete_business_idx ON public.fedex_etichete USING btree (business_id, creat_la DESC);
CREATE INDEX fedex_etichete_order_id_idx ON public.fedex_etichete USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX forms_business_idx ON public.forms USING btree (business_id);
CREATE INDEX ga4_comenzi_raportate_business_idx ON public.ga4_comenzi_raportate USING btree (business_id);
CREATE UNIQUE INDEX gmc_products_business_offer_uidx ON public.gmc_products USING btree (business_id, offer_id);
CREATE INDEX gmc_products_business_product_idx ON public.gmc_products USING btree (business_id, product_id);
CREATE INDEX gmc_products_business_status_idx ON public.gmc_products USING btree (business_id, status);
CREATE INDEX gmc_products_product_id_idx ON public.gmc_products USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX gmc_sync_queue_created_idx ON public.gmc_sync_queue USING btree (created_at);
CREATE UNIQUE INDEX gmc_sync_queue_dedupe_uidx ON public.gmc_sync_queue USING btree (business_id, offer_id, op);
CREATE INDEX gmc_sync_queue_ordine_idx ON public.gmc_sync_queue USING btree (prioritate, created_at);
CREATE INDEX gmc_sync_queue_product_id_idx ON public.gmc_sync_queue USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX hontrio_coduri_expira_idx ON public.hontrio_coduri USING btree (expira_la);
CREATE INDEX hontrio_conexiuni_active_idx ON public.hontrio_conexiuni USING btree (business_id) WHERE (revocat_la IS NULL);
CREATE UNIQUE INDEX hontrio_conexiuni_amprenta_idx ON public.hontrio_conexiuni USING btree (amprenta);
CREATE INDEX idx_aboutyou_batches_open ON public.aboutyou_batches USING btree (status, submitted_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text, 'retry'::text]));
CREATE INDEX idx_aboutyou_listings_business_status ON public.aboutyou_listings USING btree (business_id, status);
CREATE INDEX idx_aboutyou_listings_product ON public.aboutyou_listings USING btree (product_id);
CREATE INDEX idx_aboutyou_listings_stale_status ON public.aboutyou_listings USING btree (last_status_at NULLS FIRST);
CREATE INDEX idx_aboutyou_orders_business_status ON public.aboutyou_orders USING btree (business_id, status);
CREATE INDEX idx_aboutyou_orders_items_gin ON public.aboutyou_orders USING gin (items jsonb_path_ops);
CREATE INDEX idx_aboutyou_orders_order ON public.aboutyou_orders USING btree (order_id);
CREATE INDEX idx_aboutyou_queue_created ON public.aboutyou_sync_queue USING btree (created_at);
CREATE INDEX idx_aboutyou_queue_revendicat ON public.aboutyou_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX idx_aboutyou_sync_queue_product ON public.aboutyou_sync_queue USING btree (product_id);
CREATE INDEX idx_aboutyou_variants_business_sku ON public.aboutyou_variants USING btree (business_id, sku);
CREATE INDEX idx_aboutyou_variants_listing ON public.aboutyou_variants USING btree (listing_id);
CREATE INDEX idx_aboutyou_variants_product ON public.aboutyou_variants USING btree (product_id);
CREATE INDEX idx_analytics_created_at ON public.site_analytics USING btree (created_at);
CREATE INDEX idx_audit_log_admin_id ON public.admin_audit_log USING btree (admin_id);
CREATE INDEX idx_audit_log_created_at ON public.admin_audit_log USING btree (created_at DESC);
CREATE INDEX idx_audit_log_target ON public.admin_audit_log USING btree (target_type, target_id);
CREATE INDEX idx_businesses_type ON public.businesses USING btree (type);
CREATE INDEX idx_businesses_user_id ON public.businesses USING btree (user_id);
CREATE INDEX idx_discount_customer_uses_cod_om ON public.discount_customer_uses USING btree (discount_id, customer_key);
CREATE INDEX idx_discounts_business_created ON public.discounts USING btree (business_id, created_at DESC);
CREATE INDEX idx_domain_orders_business_id ON public.domain_orders USING btree (business_id);
CREATE INDEX idx_domain_orders_status ON public.domain_orders USING btree (status);
CREATE INDEX idx_domain_orders_user_id ON public.domain_orders USING btree (user_id);
CREATE INDEX idx_domains_business_id ON public.domains USING btree (business_id);
CREATE INDEX idx_domains_user_id ON public.domains USING btree (user_id);
CREATE INDEX idx_email_automations_user ON public.email_automations USING btree (user_id);
CREATE INDEX idx_error_logs_action ON public.error_logs USING btree (action);
CREATE INDEX idx_error_logs_created_at ON public.error_logs USING btree (created_at DESC);
CREATE INDEX idx_error_logs_severity ON public.error_logs USING btree (severity);
CREATE INDEX idx_gmc_queue_revendicat ON public.gmc_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX idx_invoices_user_id ON public.invoices USING btree (user_id);
CREATE INDEX idx_notifications_user_id ON public.notifications USING btree (user_id);
CREATE INDEX idx_notifications_user_unread ON public.notifications USING btree (user_id, is_read) WHERE (is_read = false);
CREATE INDEX idx_offers_business_created ON public.offers USING btree (business_id, created_at DESC);
CREATE INDEX idx_olx_adverts_business_status ON public.olx_adverts USING btree (business_id, status);
CREATE INDEX idx_olx_adverts_stale_status ON public.olx_adverts USING btree (last_status_at NULLS FIRST);
CREATE INDEX idx_olx_adverts_valid_to ON public.olx_adverts USING btree (valid_to);
CREATE INDEX idx_olx_queue_created ON public.olx_sync_queue USING btree (created_at);
CREATE INDEX idx_olx_queue_revendicat ON public.olx_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX idx_orders_business_created ON public.orders USING btree (business_id, created_at DESC);
CREATE INDEX idx_orders_business_created_status ON public.orders USING btree (business_id, created_at DESC) WHERE (status <> ALL (ARRAY['cancelled'::text, 'refunded'::text]));
CREATE INDEX idx_orders_business_customer_key ON public.orders USING btree (business_id, order_customer_key(customer_phone, customer_email, id));
CREATE INDEX idx_orders_business_email ON public.orders USING btree (business_id, lower(btrim(customer_email)));
CREATE INDEX idx_orders_business_id ON public.orders USING btree (business_id);
CREATE INDEX idx_orders_business_normphone ON public.orders USING btree (business_id, normalize_phone(customer_phone));
CREATE INDEX idx_orders_business_status ON public.orders USING btree (business_id, status);
CREATE INDEX idx_orders_status ON public.orders USING btree (status);
CREATE INDEX idx_orders_trgm_company_name ON public.orders USING gin (((billing_company ->> 'company_name'::text)) extensions.gin_trgm_ops);
CREATE INDEX idx_orders_trgm_cui ON public.orders USING gin (((billing_company ->> 'cui'::text)) extensions.gin_trgm_ops);
CREATE INDEX idx_orders_trgm_customer_name ON public.orders USING gin (customer_name extensions.gin_trgm_ops);
CREATE INDEX idx_orders_trgm_customer_phone ON public.orders USING gin (customer_phone extensions.gin_trgm_ops);
CREATE INDEX idx_orders_trgm_order_number ON public.orders USING gin (order_number extensions.gin_trgm_ops);
CREATE INDEX idx_products_business_active ON public.products USING btree (business_id, is_active) INCLUDE (is_featured, sort_order);
CREATE INDEX idx_products_business_id ON public.products USING btree (business_id);
CREATE INDEX idx_products_trgm_category ON public.products USING gin (category extensions.gin_trgm_ops);
CREATE INDEX idx_products_trgm_name ON public.products USING gin (name extensions.gin_trgm_ops);
CREATE INDEX idx_products_trgm_sku ON public.products USING gin (sku extensions.gin_trgm_ops);
CREATE INDEX idx_site_analytics_business_created ON public.site_analytics USING btree (business_id, created_at DESC);
CREATE INDEX idx_sms_campaigns_business_id ON public.sms_campaigns USING btree (business_id);
CREATE INDEX idx_sms_templates_business_id ON public.sms_templates USING btree (business_id);
CREATE INDEX idx_support_tickets_user_unread ON public.support_tickets USING btree (user_id, has_unread_reply) WHERE (has_unread_reply = true);
CREATE INDEX idx_trendyol_batches_open ON public.trendyol_batches USING btree (status, submitted_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text, 'retry'::text]));
CREATE INDEX idx_trendyol_listings_business_status ON public.trendyol_listings USING btree (business_id, status);
CREATE INDEX idx_trendyol_listings_product ON public.trendyol_listings USING btree (product_id);
CREATE INDEX idx_trendyol_listings_stale_status ON public.trendyol_listings USING btree (last_status_at NULLS FIRST);
CREATE INDEX idx_trendyol_orders_business_status ON public.trendyol_orders USING btree (business_id, status);
CREATE INDEX idx_trendyol_orders_order ON public.trendyol_orders USING btree (order_id);
CREATE INDEX idx_trendyol_queue_created ON public.trendyol_sync_queue USING btree (created_at);
CREATE INDEX idx_trendyol_queue_product ON public.trendyol_sync_queue USING btree (product_id);
CREATE INDEX idx_trendyol_queue_revendicat ON public.trendyol_sync_queue USING btree (revendicat_pana, created_at);
CREATE INDEX idx_trendyol_variants_business_barcode ON public.trendyol_variants USING btree (business_id, barcode);
CREATE INDEX idx_trendyol_variants_listing ON public.trendyol_variants USING btree (listing_id);
CREATE INDEX idx_trendyol_variants_product ON public.trendyol_variants USING btree (product_id);
CREATE INDEX indexnow_trimise_lastmod_idx ON public.indexnow_trimise USING btree (lastmod);
CREATE INDEX intentii_publicare_nerezolvate_idx ON public.intentii_publicare USING btree (marketplace, business_id, cerut_la) WHERE (rezolvat_la IS NULL);
CREATE INDEX intentii_publicare_product_id_idx ON public.intentii_publicare USING btree (product_id);
CREATE INDEX mailchimp_suppressions_business_email_idx ON public.mailchimp_suppressions USING btree (business_id, email);
CREATE INDEX media_library_business_created_idx ON public.media_library USING btree (business_id, created_at DESC);
CREATE UNIQUE INDEX media_library_business_key_uidx ON public.media_library USING btree (business_id, r2_key);
CREATE INDEX media_library_business_type_idx ON public.media_library USING btree (business_id, type);
CREATE INDEX meta_comenzi_raportate_business_idx ON public.meta_comenzi_raportate USING btree (business_id);
CREATE INDEX notice_inbox_business_idx ON public.notice_inbox USING btree (business_id, received_at DESC);
CREATE UNIQUE INDEX notice_inbox_furnizor_unic_idx ON public.notice_inbox USING btree (business_id, provider_id);
CREATE INDEX notice_inbox_order_id_idx ON public.notice_inbox USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX notice_sms_log_business_created_idx ON public.notice_sms_log USING btree (business_id, created_at DESC);
CREATE INDEX notice_sms_log_campaign ON public.notice_sms_log USING btree (campaign_id) WHERE (campaign_id IS NOT NULL);
CREATE INDEX notice_sms_log_livrare_idx ON public.notice_sms_log USING btree (business_id, provider, provider_id);
CREATE INDEX notice_sms_log_order_id_idx ON public.notice_sms_log USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX notice_sms_log_provider_id_idx ON public.notice_sms_log USING btree (provider_id) WHERE (provider_id IS NOT NULL);
CREATE INDEX notice_sms_log_smso_de_verificat ON public.notice_sms_log USING btree (verificat_la NULLS FIRST, created_at) WHERE ((provider = 'smso'::text) AND (delivery_status = 'sent'::text) AND (provider_id IS NOT NULL));
CREATE INDEX offers_business_active_idx ON public.offers USING btree (business_id, is_active);
CREATE INDEX offers_business_type_idx ON public.offers USING btree (business_id, type);
CREATE INDEX olx_adverts_conflict_idx ON public.olx_adverts USING btree (business_id) WHERE (conflict_la IS NOT NULL);
CREATE INDEX olx_adverts_product_id_idx ON public.olx_adverts USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX olx_adverts_stat_la_idx ON public.olx_adverts USING btree (business_id, stat_la NULLS FIRST) WHERE (olx_advert_id IS NOT NULL);
CREATE INDEX olx_statistici_zilnice_zi_idx ON public.olx_statistici_zilnice USING btree (business_id, zi DESC);
CREATE INDEX olx_sync_queue_ordine_idx ON public.olx_sync_queue USING btree (prioritate, created_at);
CREATE INDEX olx_sync_queue_product_id_idx ON public.olx_sync_queue USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX operatii_externe_atarnate_idx ON public.operatii_externe USING btree (creat_la) WHERE (stare = ANY (ARRAY['in_curs'::text, 'necunoscut'::text]));
CREATE UNIQUE INDEX operatii_externe_awb_viu_pe_comanda_idx ON public.operatii_externe USING btree (order_id) WHERE ((fel = 'awb'::text) AND (order_id IS NOT NULL) AND (cheie !~~ 'retur:%'::text) AND (stare = ANY (ARRAY['in_curs'::text, 'reusit'::text, 'necunoscut'::text])));
CREATE UNIQUE INDEX operatii_externe_cheie_activa_idx ON public.operatii_externe USING btree (COALESCE(business_id, '00000000-0000-0000-0000-000000000000'::uuid), cheie) WHERE (stare = ANY (ARRAY['in_curs'::text, 'reusit'::text, 'necunoscut'::text]));
CREATE INDEX operatii_externe_documente_emise_idx ON public.operatii_externe USING btree (business_id, creat_la DESC) WHERE ((fel = ANY (ARRAY['factura'::text, 'storno'::text])) AND (stare = 'reusit'::text));
CREATE INDEX operatii_externe_order_id_idx ON public.operatii_externe USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX operatii_externe_order_idx ON public.operatii_externe USING btree (order_id, creat_la DESC);
CREATE UNIQUE INDEX operatii_externe_tinta_deschisa_idx ON public.operatii_externe USING btree (COALESCE(business_id, '00000000-0000-0000-0000-000000000000'::uuid), furnizor, fel, tinta_idempotenta) WHERE ((tinta_idempotenta IS NOT NULL) AND (stare = ANY (ARRAY['in_curs'::text, 'necunoscut'::text])));
CREATE INDEX orders_cargus_urmarire_idx ON public.orders USING btree (cargus_status_checked_at NULLS FIRST) WHERE ((cargus_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_colete_urmarire_idx ON public.orders USING btree (colete_status_checked_at NULLS FIRST) WHERE ((colete_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_cupon_neplatit_idx ON public.orders USING btree (payment_status, status, created_at) WHERE (discount_code IS NOT NULL);
CREATE INDEX orders_curiera_urmarire_idx ON public.orders USING btree (curiera_status_checked_at NULLS FIRST) WHERE ((curiera_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_dhl_urmarire_idx ON public.orders USING btree (dhl_status_checked_at NULLS FIRST) WHERE ((dhl_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_dpd_urmarire_idx ON public.orders USING btree (dpd_status_checked_at NULLS FIRST) WHERE ((dpd_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_ecolet_emitere_idx ON public.orders USING btree (ecolet_status_checked_at NULLS FIRST) WHERE ((ecolet_order_to_send_id IS NOT NULL) AND (ecolet_awb_number IS NULL));
CREATE INDEX orders_ecolet_urmarire_idx ON public.orders USING btree (ecolet_status_checked_at NULLS FIRST) WHERE ((ecolet_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_epacket_urmarire_idx ON public.orders USING btree (epacket_status_checked_at NULLS FIRST) WHERE ((epacket_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_fan_courier_urmarire_idx ON public.orders USING btree (fan_courier_status_checked_at NULLS FIRST) WHERE ((fan_courier_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_fedex_urmarire_idx ON public.orders USING btree (fedex_status_checked_at NULLS FIRST) WHERE ((fedex_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_gls_urmarire_idx ON public.orders USING btree (gls_status_checked_at NULLS FIRST) WHERE ((gls_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_innoship_urmarire_idx ON public.orders USING btree (innoship_status_checked_at NULLS FIRST) WHERE ((innoship_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_packeta_urmarire_idx ON public.orders USING btree (packeta_status_checked_at NULLS FIRST) WHERE ((packeta_packet_id IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_pallex_urmarire_idx ON public.orders USING btree (pallex_status_checked_at NULLS FIRST) WHERE ((pallex_consignment_id IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_posta_urmarire_idx ON public.orders USING btree (posta_status_checked_at NULLS FIRST) WHERE ((posta_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_sameday_de_urmarit_idx ON public.orders USING btree (sameday_status_checked_at NULLS FIRST) WHERE (sameday_awb_number IS NOT NULL);
CREATE INDEX orders_sameday_retur_urmarire_idx ON public.orders USING btree (sameday_return_status_checked_at NULLS FIRST) WHERE ((sameday_return_awb_number IS NOT NULL) AND (sameday_return_incheiat_la IS NULL));
CREATE INDEX orders_shipo_urmarire_idx ON public.orders USING btree (shipo_status_checked_at NULLS FIRST) WHERE ((shipo_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_smartship_urmarire_idx ON public.orders USING btree (smartship_status_checked_at NULLS FIRST) WHERE ((smartship_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_ups_urmarire_idx ON public.orders USING btree (ups_status_checked_at NULLS FIRST) WHERE ((ups_awb_number IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX orders_woot_cod_idx ON public.orders USING btree (business_id, woot_cod_status_id) WHERE (woot_cod_status_id IS NOT NULL);
CREATE INDEX orders_woot_urmarire_idx ON public.orders USING btree (woot_status_checked_at NULLS FIRST) WHERE ((woot_order_id IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text])));
CREATE INDEX page_form_submissions_business_idx ON public.page_form_submissions USING btree (business_id, created_at DESC);
CREATE INDEX pepita_articole_produs_idx ON public.pepita_articole USING btree (product_id);
CREATE INDEX pepita_chei_active_idx ON public.pepita_chei USING btree (business_id, fel) WHERE (revocat_la IS NULL);
CREATE UNIQUE INDEX pepita_chei_amprenta_idx ON public.pepita_chei USING btree (amprenta);
CREATE INDEX pepita_comenzi_carantina_idx ON public.pepita_comenzi USING btree (business_id, primit_la DESC) WHERE (stare <> 'importata'::text);
CREATE INDEX pepita_comenzi_comanda_idx ON public.pepita_comenzi USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX pepita_comenzi_eticheta_pierduta_idx ON public.pepita_comenzi USING btree (business_id, eticheta_la DESC) WHERE (eticheta_stare = ANY (ARRAY['depozit-cazut'::text, 'nevalida'::text]));
CREATE INDEX pepita_comenzi_recente_idx ON public.pepita_comenzi USING btree (business_id, primit_la DESC);
CREATE INDEX pepita_listari_incluse_idx ON public.pepita_listari USING btree (business_id, product_id) WHERE inclus;
CREATE INDEX pepita_listari_produs_idx ON public.pepita_listari USING btree (product_id);
CREATE INDEX product_import_rows_cursor_idx ON public.product_import_rows USING btree (import_id, status, row_index);
CREATE INDEX product_import_rows_images_idx ON public.product_import_rows USING btree (import_id, row_index) WHERE (images_done = false);
CREATE INDEX product_import_rows_product_id_idx ON public.product_import_rows USING btree (product_id) WHERE (product_id IS NOT NULL);
CREATE INDEX product_imports_active_idx ON public.product_imports USING btree (status) WHERE (status = ANY (ARRAY['importing'::text, 'rehosting_images'::text]));
CREATE INDEX product_imports_business_idx ON public.product_imports USING btree (business_id, created_at DESC);
CREATE INDEX products_business_is_bundle_idx ON public.products USING btree (business_id) WHERE is_bundle;
CREATE UNIQUE INDEX products_business_slug_unique ON public.products USING btree (business_id, slug) WHERE (slug IS NOT NULL);
CREATE UNIQUE INDEX products_import_row_uidx ON public.products USING btree (import_row_id) WHERE (import_row_id IS NOT NULL);
CREATE UNIQUE INDEX products_source_external_uidx ON public.products USING btree (business_id, source, external_id) WHERE ((source IS NOT NULL) AND (external_id IS NOT NULL));
CREATE INDEX rate_limits_curatare_idx ON public.rate_limits USING btree (actualizat_la);
CREATE INDEX recenzii_produse_magazin_idx ON public.recenzii_produse USING btree (business_id, creat_la DESC);
CREATE INDEX recenzii_produse_vizibile_idx ON public.recenzii_produse USING btree (product_id, data_recenzie DESC) WHERE (ascunsa = false);
CREATE UNIQUE INDEX recovery_optout_business_email_uidx ON public.recovery_optout USING btree (business_id, lower(email));
CREATE UNIQUE INDEX recovery_optout_business_phone_uidx ON public.recovery_optout USING btree (business_id, phone) WHERE (phone IS NOT NULL);
CREATE INDEX recovery_sends_business_trimis_idx ON public.recovery_sends USING btree (business_id, trimis_la DESC);
CREATE UNIQUE INDEX recovery_sends_cheie_uidx ON public.recovery_sends USING btree (cart_id, canal, cheie);
CREATE INDEX recovery_sends_comanda_idx ON public.recovery_sends USING btree (comanda_id);
CREATE INDEX recovery_sends_deschise_idx ON public.recovery_sends USING btree (cart_id, deschis_la DESC) WHERE (deschis_la IS NOT NULL);
CREATE INDEX return_requests_business_created_idx ON public.return_requests USING btree (business_id, created_at DESC);
CREATE INDEX return_requests_business_unread_idx ON public.return_requests USING btree (business_id, is_read);
CREATE INDEX return_requests_order_id_idx ON public.return_requests USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX return_requests_order_idx ON public.return_requests USING btree (order_id);
CREATE INDEX saga_exporturi_cheie_idx ON public.saga_exporturi USING btree (business_id, cheie, creat_la DESC);
CREATE INDEX saga_exporturi_comanda_idx ON public.saga_exporturi USING btree (business_id, order_id, creat_la DESC);
CREATE INDEX saga_exporturi_creat_la_idx ON public.saga_exporturi USING btree (creat_la);
CREATE INDEX saga_exporturi_de_golit_idx ON public.saga_exporturi USING btree (id) WHERE ((order_id IS NULL) AND ((raport IS NOT NULL) OR (mesaj IS NOT NULL)));
CREATE INDEX saga_exporturi_magazin_idx ON public.saga_exporturi USING btree (business_id, creat_la DESC);
CREATE INDEX saga_exporturi_order_idx ON public.saga_exporturi USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX site_analytics_sesiune ON public.site_analytics USING btree (business_id, session_id) WHERE (session_id IS NOT NULL);
CREATE INDEX site_analytics_vizitator ON public.site_analytics USING btree (business_id, visitor_id, created_at DESC) WHERE (visitor_id IS NOT NULL);
CREATE INDEX sms_campaign_destinatari_lot ON public.sms_campaign_destinatari USING btree (campaign_id, stare, id);
CREATE UNIQUE INDEX sms_campaigns_cheie_unica ON public.sms_campaigns USING btree (business_id, cheie) WHERE (cheie IS NOT NULL);
CREATE INDEX sms_optout_cautare_idx ON public.sms_optout USING btree (business_id, phone);
CREATE INDEX stock_feed_sources_business_idx ON public.stock_feed_sources USING btree (business_id);
CREATE INDEX stock_feed_sources_due_idx ON public.stock_feed_sources USING btree (enabled, last_run_at NULLS FIRST);
CREATE INDEX storefront_design_versions_business_idx ON public.storefront_design_versions USING btree (business_id, created_at DESC);
CREATE INDEX stripe_events_created_at_idx ON public.stripe_events USING btree (created_at);
CREATE INDEX support_messages_ticket_id_idx ON public.support_messages USING btree (ticket_id);
CREATE INDEX support_tickets_business_id_idx ON public.support_tickets USING btree (business_id);
CREATE INDEX support_tickets_status_idx ON public.support_tickets USING btree (status);
CREATE INDEX support_tickets_user_id_idx ON public.support_tickets USING btree (user_id);
CREATE INDEX tbi_cereri_business_idx ON public.tbi_cereri USING btree (business_id, created_at DESC);
CREATE INDEX tbi_cereri_deschise_idx ON public.tbi_cereri USING btree (updated_at) WHERE (stare = ANY (ARRAY['creata'::text, 'trimisa'::text, 'in_analiza'::text]));
CREATE INDEX tbi_cereri_jetoane_rambursare_idx ON public.tbi_cereri USING gin (jetoane_rambursare);
CREATE INDEX tbi_cereri_order_idx ON public.tbi_cereri USING btree (order_id);
CREATE INDEX themarketer_chei_magazin_idx ON public.themarketer_chei USING btree (business_id) WHERE (revocat_la IS NULL);
CREATE INDEX tiktok_comenzi_raportate_business_idx ON public.tiktok_comenzi_raportate USING btree (business_id);
CREATE INDEX trendyol_batches_de_intrebat_idx ON public.trendyol_batches USING btree (business_id, submitted_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text, 'retry'::text]));
CREATE INDEX trendyol_claim_items_claim_idx ON public.trendyol_claim_items USING btree (claim_row_id);
CREATE INDEX trendyol_claims_biz_idx ON public.trendyol_claims USING btree (business_id, claim_date DESC);
CREATE INDEX trendyol_claims_de_hotarat_idx ON public.trendyol_claims USING btree (business_id, claim_date DESC) WHERE ((claim_status IS NULL) OR (claim_status = 'WaitingInAction'::text));
CREATE INDEX trendyol_claims_order_id_idx ON public.trendyol_claims USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX trendyol_claims_reintrebat_idx ON public.trendyol_claims USING btree (business_id, claim_status, reintrebat_la NULLS FIRST);
CREATE INDEX trendyol_listings_de_sters_idx ON public.trendyol_listings USING btree (business_id, arhivat_la) WHERE (status = 'removing'::text);
CREATE INDEX trendyol_orders_fara_factura_idx ON public.trendyol_orders USING btree (business_id, updated_at) WHERE (invoice_uploaded_at IS NULL);
CREATE INDEX trendyol_orders_order_id_idx ON public.trendyol_orders USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX trendyol_sync_queue_ordine_idx ON public.trendyol_sync_queue USING btree (prioritate, created_at);
CREATE INDEX ups_etichete_business_idx ON public.ups_etichete USING btree (business_id, creat_la DESC);
CREATE INDEX ups_etichete_order_id_idx ON public.ups_etichete USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX users_profile_role_idx ON public.users_profile USING btree (role);

-- ── VEDERI ────────────────────────────────────────────────
-- ATENTIE: `security_invoker` pe store_settings NU e optional.
create or replace view public.store_settings with (security_invoker = true) as
 SELECT id,
    business_id,
    currency,
    shipping_enabled,
    free_shipping_threshold,
    default_shipping_cost,
    shipping_zones,
    payment_methods,
    min_order_amount,
    store_policies,
    created_at,
    updated_at,
    page_content,
    order_number_format,
    order_counter,
    vat_enabled,
    vat_rate,
    prices_include_vat,
    show_vat_breakdown,
    notifications_config,
    privat.decripteaza_config(smso_config, '{api_key}'::text[]) AS smso_config,
    privat.decripteaza_config(smartbill_config, '{token}'::text[]) AS smartbill_config,
    stripe_config,
    privat.decripteaza_config(netopia_config, '{api_key,pos_signature}'::text[]) AS netopia_config,
    privat.decripteaza_config(woot_config, '{public_key,secret_key}'::text[]) AS woot_config,
    privat.decripteaza_config(colete_config, '{client_secret,token}'::text[]) AS colete_config,
    privat.decripteaza_config(oblio_config, '{client_secret}'::text[]) AS oblio_config,
    privat.decripteaza_config(fgo_config, '{private_key}'::text[]) AS fgo_config,
    privat.decripteaza_config(cargus_config, '{password,subscription_key}'::text[]) AS cargus_config,
    privat.decripteaza_config(dpd_config, '{password}'::text[]) AS dpd_config,
    privat.decripteaza_config(fan_courier_config, '{password}'::text[]) AS fan_courier_config,
    privat.decripteaza_config(sameday_config, '{password}'::text[]) AS sameday_config,
    marketing_config,
    privat.decripteaza_config(ipay_config, '{password}'::text[]) AS ipay_config,
    abandoned_cart_enabled,
    abandoned_cart_automation,
    privat.decripteaza_config(google_merchant_config, '{refresh_token}'::text[]) AS google_merchant_config,
    card_discount_config,
    cookie_banner_config,
    privat.decripteaza_config(notice_config, '{api_token,webhook_secret}'::text[]) AS notice_config,
    privat.decripteaza_config(google_analytics_config, '{refresh_token,api_secret}'::text[]) AS google_analytics_config,
    privat.decripteaza_config(mailchimp_config, '{api_key,webhook_secret}'::text[]) AS mailchimp_config,
    privat.decripteaza_config(brevo_config, '{api_key,webhook_secret}'::text[]) AS brevo_config,
    privat.decripteaza_config(klaviyo_config, '{api_key}'::text[]) AS klaviyo_config,
    returns_config,
    privat.decripteaza_config(klarna_config, '{password,authorization_token}'::text[]) AS klarna_config,
    privat.decripteaza_config(revolut_config, '{secret_key,signing_secret,token}'::text[]) AS revolut_config,
    privat.decripteaza_config(olx_config, '{access_token,refresh_token}'::text[]) AS olx_config,
    privat.decripteaza_config(aboutyou_config, '{api_key,webhook_secret}'::text[]) AS aboutyou_config,
    privat.decripteaza_config(trendyol_config, '{api_key,api_secret,webhook_secret}'::text[]) AS trendyol_config,
    privat.decripteaza_config(email_config, '{smtp.pass}'::text[]) AS email_config,
    cod_discount_config,
    shipping_classes,
    shipping_rules,
    storefront_design,
    storefront_design_draft,
    storefront_design_pub_at,
    cod_fee_config,
    show_vat_label,
    privat.decripteaza_config(gls_config, '{password}'::text[]) AS gls_config,
    privat.decripteaza_config(pallex_config, '{password}'::text[]) AS pallex_config,
    privat.decripteaza_config(ecolet_config, '{api_token}'::text[]) AS ecolet_config,
    facebook_feeds,
    privat.decripteaza_config(posta_config, '{password}'::text[]) AS posta_config,
    privat.decripteaza_config(innoship_config, '{api_key,webhook_secret}'::text[]) AS innoship_config,
    privat.decripteaza_config(packeta_config, '{api_password,api_key}'::text[]) AS packeta_config,
    privat.decripteaza_config(smartship_config, '{api_key}'::text[]) AS smartship_config,
    privat.decripteaza_config(shipo_config, '{api_key}'::text[]) AS shipo_config,
    privat.decripteaza_config(fedex_config, '{client_secret}'::text[]) AS fedex_config,
    privat.decripteaza_config(ups_config, '{client_secret}'::text[]) AS ups_config,
    privat.decripteaza_config(dhl_config, '{password}'::text[]) AS dhl_config,
    privat.decripteaza_config(emag_config, '{password}'::text[]) AS emag_config,
    gpsr_config,
    privat.decripteaza_config(pepita_config, '{feed_token,order_key}'::text[]) AS pepita_config,
    privat.decripteaza_config(meta_capi_config, '{access_token}'::text[]) AS meta_capi_config,
    privat.decripteaza_config(tiktok_capi_config, '{access_token}'::text[]) AS tiktok_capi_config,
    cont_client_config,
    privat.decripteaza_config(curiera_config, '{api_key}'::text[]) AS curiera_config,
    privat.decripteaza_config(epacket_config, '{api_key}'::text[]) AS epacket_config,
    privat.decripteaza_config(easysales_config, '{client_secret,website_token,access_token,refresh_token,webhook_secret,pat}'::text[]) AS easysales_config,
    privat.decripteaza_config(tbi_config, '{reseller_key,cheie_criptare}'::text[]) AS tbi_config,
    privat.decripteaza_config(facturis_config, '{api_key,password}'::text[]) AS facturis_config,
    privat.decripteaza_config(factureaza_config, '{api_key}'::text[]) AS factureaza_config,
    privat.decripteaza_config(easybill_config, '{password}'::text[]) AS easybill_config,
    privat.decripteaza_config(saga_config, '{api_key}'::text[]) AS saga_config,
    privat.decripteaza_config(themarketer_config, '{rest_key,cheie_feed}'::text[]) AS themarketer_config,
    privat.decripteaza_config(suport_config, '{tawkto_cheie_api,intercom_secret,zendesk_secret}'::text[]) AS suport_config
   FROM privat.store_settings;

-- ── DECLANSATOARE ─────────────────────────────────────────
CREATE TRIGGER cont_goleste_profilul BEFORE UPDATE OF sters_la ON privat.cont_cumparator FOR EACH ROW EXECUTE FUNCTION privat.cont_goleste_profilul();
CREATE TRIGGER set_store_settings_updated_at BEFORE UPDATE ON privat.store_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER aboutyou_marcheaza_listarea AFTER UPDATE OF brand_id, category_id, color_id, attributes, material_composition, country_of_origin, hs_code ON public.aboutyou_listings FOR EACH ROW WHEN ((old.* IS DISTINCT FROM new.*)) EXECUTE FUNCTION aboutyou_marcheaza_listarea();
CREATE TRIGGER trg_aboutyou_marcheaza_aprobarea BEFORE INSERT OR UPDATE ON public.aboutyou_listings FOR EACH ROW EXECUTE FUNCTION aboutyou_marcheaza_aprobarea();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.aboutyou_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER aboutyou_marcheaza_varianta AFTER INSERT OR UPDATE OF sku, ean, size_id, second_size_id, color_id, quantity, retail_price_eur, sale_price_eur, enabled ON public.aboutyou_variants FOR EACH ROW EXECUTE FUNCTION aboutyou_marcheaza_varianta();
CREATE TRIGGER blog_authors_touch BEFORE UPDATE ON public.blog_authors FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER blog_categories_touch BEFORE UPDATE ON public.blog_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER blog_posts_continut BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION blog_continut_atins();
CREATE TRIGGER blog_posts_o_singura_vitrina BEFORE INSERT OR UPDATE OF is_featured, status, published_at ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION blog_o_singura_vitrina();
CREATE TRIGGER blog_posts_touch BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER businesses_blocheaza_domeniu_platforma BEFORE INSERT OR UPDATE OF custom_domain ON public.businesses FOR EACH ROW EXECUTE FUNCTION blocheaza_domeniu_platforma();
CREATE TRIGGER set_businesses_updated_at BEFORE UPDATE ON public.businesses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER catalog_produs_cuvinte AFTER INSERT OR DELETE OR UPDATE ON public.catalog_produs FOR EACH ROW EXECUTE FUNCTION trg_catalog_cuvinte_murdar();
CREATE TRIGGER catalog_produs_rezumat AFTER INSERT OR DELETE OR UPDATE ON public.catalog_produs FOR EACH ROW EXECUTE FUNCTION trg_catalog_rezumat_murdar();
CREATE TRIGGER categorii_rezumat_murdar AFTER INSERT OR DELETE OR UPDATE ON public.categories FOR EACH ROW EXECUTE FUNCTION trg_categorii_rezumat_murdar();
CREATE TRIGGER easysales_marcheaza_categoria AFTER INSERT OR DELETE OR UPDATE OF name, parent_id ON public.categories FOR EACH ROW EXECUTE FUNCTION easysales_marcheaza_categoria();
CREATE TRIGGER customers_touch BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION touch_customers();
CREATE TRIGGER set_domain_orders_updated_at BEFORE UPDATE ON public.domain_orders FOR EACH ROW EXECUTE FUNCTION update_domain_orders_updated_at();
CREATE TRIGGER set_easysales_comenzi_updated_at BEFORE UPDATE ON public.easysales_comenzi FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_easysales_produse_updated_at BEFORE UPDATE ON public.easysales_produse FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.easysales_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER set_emag_offers_updated_at BEFORE UPDATE ON public.emag_offers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_emag_orders_updated_at BEFORE UPDATE ON public.emag_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_emag_rma_updated_at BEFORE UPDATE ON public.emag_rma FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.emag_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.gmc_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.olx_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER easysales_marcheaza_comanda AFTER INSERT OR UPDATE OF status, payment_status ON public.orders FOR EACH ROW EXECUTE FUNCTION easysales_marcheaza_comanda();
CREATE TRIGGER easysales_stampileaza_comanda BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION easysales_stampileaza_comanda();
CREATE TRIGGER email_marketing_la_creare AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION email_marketing_pune_la_coada();
CREATE TRIGGER email_marketing_la_schimbare AFTER UPDATE OF status, payment_status ON public.orders FOR EACH ROW EXECUTE FUNCTION email_marketing_pune_la_coada();
CREATE TRIGGER set_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER pepita_listari_stampileaza_clipa BEFORE UPDATE ON public.pepita_listari FOR EACH ROW WHEN ((old.* IS DISTINCT FROM new.*)) EXECUTE FUNCTION pepita_stampileaza_listarea();
CREATE TRIGGER aboutyou_marcheaza_modificarea AFTER UPDATE OF name, description, price, compare_at_price, images, category, sku, weight_grams, page_sections, is_active, track_inventory, stock_quantity ON public.products FOR EACH ROW WHEN ((old.* IS DISTINCT FROM new.*)) EXECUTE FUNCTION aboutyou_marcheaza_modificarea();
CREATE TRIGGER easysales_marcheaza_produsul AFTER INSERT OR DELETE OR UPDATE OF name, description, price, compare_at_price, images, category, sku, weight_grams, page_sections, is_active, track_inventory, stock_quantity, slug, is_bundle ON public.products FOR EACH ROW EXECUTE FUNCTION easysales_marcheaza_produsul();
CREATE TRIGGER products_catalog_proiectie AFTER INSERT OR DELETE OR UPDATE OF name, slug, description, price, compare_at_price, images, category, tags, is_featured, is_active, is_bundle, track_inventory, stock_quantity, sort_order, page_sections, sku ON public.products FOR EACH ROW EXECUTE FUNCTION trg_catalog_proiectie();
CREATE TRIGGER products_repretuieste_pachetele AFTER UPDATE OF price ON public.products FOR EACH ROW WHEN (((NOT COALESCE(new.is_bundle, false)) AND (new.price IS DISTINCT FROM old.price))) EXECUTE FUNCTION trg_repretuieste_pachetele();
CREATE TRIGGER products_sync_variant_stock BEFORE INSERT OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION sync_product_stock_from_variants();
CREATE TRIGGER set_products_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER stock_feed_sources_touch BEFORE UPDATE ON public.stock_feed_sources FOR EACH ROW EXECUTE FUNCTION touch_stock_feed_sources();
CREATE TRIGGER store_settings_del INSTEAD OF DELETE ON public.store_settings FOR EACH ROW EXECUTE FUNCTION privat.store_settings_del();
CREATE TRIGGER store_settings_ins INSTEAD OF INSERT ON public.store_settings FOR EACH ROW EXECUTE FUNCTION privat.store_settings_ins();
CREATE TRIGGER store_settings_upd INSTEAD OF UPDATE ON public.store_settings FOR EACH ROW EXECUTE FUNCTION privat.store_settings_upd();
CREATE TRIGGER support_messages_after_insert AFTER INSERT ON public.support_messages FOR EACH ROW EXECUTE FUNCTION handle_support_message_insert();
CREATE TRIGGER support_tickets_updated_at BEFORE UPDATE ON public.support_tickets FOR EACH ROW EXECUTE FUNCTION update_support_ticket_updated_at();
CREATE TRIGGER set_tbi_cereri_updated_at BEFORE UPDATE ON public.tbi_cereri FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_generatie BEFORE UPDATE ON public.trendyol_sync_queue FOR EACH ROW EXECUTE FUNCTION trg_generatia_cozii();
CREATE TRIGGER set_users_profile_updated_at BEFORE UPDATE ON public.users_profile FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER users_profile_blocheaza_escaladare BEFORE UPDATE ON public.users_profile FOR EACH ROW EXECUTE FUNCTION blocheaza_escaladare_users_profile();

-- ── RLS ───────────────────────────────────────────────────
alter table privat.esafe_20261123_categorii_inainte enable row level security;
alter table privat.esafe_20261126_variante_inainte enable row level security;
alter table privat.saga_apel_in_curs enable row level security;
alter table privat.store_settings enable row level security;
alter table public.abandoned_carts enable row level security;
alter table public.aboutyou_batches enable row level security;
alter table public.aboutyou_bulk_jobs enable row level security;
alter table public.aboutyou_ceas_stare enable row level security;
alter table public.aboutyou_intentii enable row level security;
alter table public.aboutyou_listari_scoase enable row level security;
alter table public.aboutyou_listings enable row level security;
alter table public.aboutyou_orders enable row level security;
alter table public.aboutyou_retururi enable row level security;
alter table public.aboutyou_sku_istoric enable row level security;
alter table public.aboutyou_sync_queue enable row level security;
alter table public.aboutyou_variants enable row level security;
alter table public.aboutyou_veghe enable row level security;
alter table public.aboutyou_webhook_inbox enable row level security;
alter table public.admin_audit_log enable row level security;
alter table public.analitice_sare enable row level security;
alter table public.analitice_zilnic enable row level security;
alter table public.analitice_zilnic_sursa enable row level security;
alter table public.announcements enable row level security;
alter table public.blog_authors enable row level security;
alter table public.blog_categories enable row level security;
alter table public.blog_post_revisions enable row level security;
alter table public.blog_post_stats enable row level security;
alter table public.blog_post_tags enable row level security;
alter table public.blog_posts enable row level security;
alter table public.blog_redirects enable row level security;
alter table public.blog_subscribers enable row level security;
alter table public.blog_tags enable row level security;
alter table public.brands enable row level security;
alter table public.brevo_suppressions enable row level security;
alter table public.business_daily_stats enable row level security;
alter table public.businesses enable row level security;
alter table public.catalog_cuvant enable row level security;
alter table public.catalog_cuvinte_murdar enable row level security;
alter table public.catalog_index_cuvant enable row level security;
alter table public.catalog_murdar enable row level security;
alter table public.catalog_produs enable row level security;
alter table public.catalog_rezumat enable row level security;
alter table public.catalog_rezumat_murdar enable row level security;
alter table public.categories enable row level security;
alter table public.courier_settlements enable row level security;
alter table public.custom_pages enable row level security;
alter table public.customer_imports enable row level security;
alter table public.customer_segment_members enable row level security;
alter table public.customer_segments enable row level security;
alter table public.customers enable row level security;
alter table public.dhl_etichete enable row level security;
alter table public.discount_customer_uses enable row level security;
alter table public.discounts enable row level security;
alter table public.domain_orders enable row level security;
alter table public.domains enable row level security;
alter table public.easysales_caracteristici enable row level security;
alter table public.easysales_categorii enable row level security;
alter table public.easysales_comenzi enable row level security;
alter table public.easysales_joburi enable row level security;
alter table public.easysales_produse enable row level security;
alter table public.easysales_request_log enable row level security;
alter table public.easysales_sync_queue enable row level security;
alter table public.easysales_webhook_inbox enable row level security;
alter table public.edinio_consimtamant_retras enable row level security;
alter table public.edinio_conversion_outbox enable row level security;
alter table public.emag_awb enable row level security;
alter table public.emag_nomenclatoare enable row level security;
alter table public.emag_offers enable row level security;
alter table public.emag_orders enable row level security;
alter table public.emag_request_log enable row level security;
alter table public.emag_rma enable row level security;
alter table public.emag_sync_queue enable row level security;
alter table public.email_automations enable row level security;
alter table public.email_marketing_coada enable row level security;
alter table public.error_logs enable row level security;
alter table public.fedex_etichete enable row level security;
alter table public.forms enable row level security;
alter table public.ga4_comenzi_raportate enable row level security;
alter table public.gmc_products enable row level security;
alter table public.gmc_sync_queue enable row level security;
alter table public.hontrio_coduri enable row level security;
alter table public.hontrio_conexiuni enable row level security;
alter table public.indexnow_trimise enable row level security;
alter table public.intentii_publicare enable row level security;
alter table public.invoices enable row level security;
alter table public.mailchimp_suppressions enable row level security;
alter table public.media_library enable row level security;
alter table public.meta_comenzi_raportate enable row level security;
alter table public.netopia_stari enable row level security;
alter table public.notice_inbox enable row level security;
alter table public.notice_sms_log enable row level security;
alter table public.notifications enable row level security;
alter table public.offers enable row level security;
alter table public.olx_adverts enable row level security;
alter table public.olx_statistici_zilnice enable row level security;
alter table public.olx_sync_queue enable row level security;
alter table public.operatii_externe enable row level security;
alter table public.orders enable row level security;
alter table public.page_form_submissions enable row level security;
alter table public.pepita_articole enable row level security;
alter table public.pepita_chei enable row level security;
alter table public.pepita_comenzi enable row level security;
alter table public.pepita_listari enable row level security;
alter table public.platform_settings enable row level security;
alter table public.posta_plaja enable row level security;
alter table public.product_import_rows enable row level security;
alter table public.product_imports enable row level security;
alter table public.products enable row level security;
alter table public.rate_limits enable row level security;
alter table public.recenzii_produse enable row level security;
alter table public.recovery_optout enable row level security;
alter table public.recovery_sends enable row level security;
alter table public.return_requests enable row level security;
alter table public.saga_exporturi enable row level security;
alter table public.site_analytics enable row level security;
alter table public.sms_campaign_destinatari enable row level security;
alter table public.sms_campaigns enable row level security;
alter table public.sms_optout enable row level security;
alter table public.sms_templates enable row level security;
alter table public.stock_feed_sources enable row level security;
alter table public.storefront_design_versions enable row level security;
alter table public.stripe_events enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_tickets enable row level security;
alter table public.tbi_cereri enable row level security;
alter table public.themarketer_chei enable row level security;
alter table public.themarketer_stare enable row level security;
alter table public.tiktok_comenzi_raportate enable row level security;
alter table public.trendyol_batches enable row level security;
alter table public.trendyol_claim_items enable row level security;
alter table public.trendyol_claims enable row level security;
alter table public.trendyol_listings enable row level security;
alter table public.trendyol_orders enable row level security;
alter table public.trendyol_sync_queue enable row level security;
alter table public.trendyol_variants enable row level security;
alter table public.ups_etichete enable row level security;
alter table public.users_profile enable row level security;
alter table public.zz_backup_anunturi_stinse_20260920 enable row level security;
alter table public.zz_backup_categorii_okxi_20260812 enable row level security;
alter table public.zz_backup_emag_autosync_20260826 enable row level security;
alter table public.zz_backup_esafe_page_sections_20260920 enable row level security;
alter table public.zz_backup_facebook_feeds_20260814 enable row level security;
alter table public.zz_backup_feed_vetdepo_20260920 enable row level security;
alter table public.zz_backup_preturi_bricosmart_20260804 enable row level security;
alter table public.zz_backup_preturi_parfumuri_insula_20260812 enable row level security;
alter table public.zz_backup_preturi_vetdepo_20260819 enable row level security;
alter table public.zz_backup_preturi_vetdepo_20260825 enable row level security;
alter table public.zz_backup_preturi_vetdepo_categorii_20260903 enable row level security;
alter table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 enable row level security;

create policy "Owners can manage store settings" on privat.store_settings as PERMISSIVE for ALL to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = store_settings.business_id) AND (b.user_id = auth.uid())))));
create policy owner_delete_abandoned_carts on public.abandoned_carts as PERMISSIVE for DELETE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_abandoned_carts on public.abandoned_carts as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_update_abandoned_carts on public.abandoned_carts as PERMISSIVE for UPDATE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_aboutyou_batches on public.aboutyou_batches as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_bulk_jobs on public.aboutyou_bulk_jobs as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_ceas_stare on public.aboutyou_ceas_stare as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_intentii on public.aboutyou_intentii as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_listari_scoase on public.aboutyou_listari_scoase as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_listings on public.aboutyou_listings as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_orders on public.aboutyou_orders as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_retururi on public.aboutyou_retururi as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_sku_istoric on public.aboutyou_sku_istoric as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_sync_queue on public.aboutyou_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_variants on public.aboutyou_variants as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_veghe on public.aboutyou_veghe as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_aboutyou_webhook_inbox on public.aboutyou_webhook_inbox as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Proprietarii isi vad sesiunile stranse" on public.analitice_zilnic as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = analitice_zilnic.business_id) AND (b.user_id = auth.uid())))));
create policy "Proprietarii isi vad sursele stranse" on public.analitice_zilnic_sursa as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = analitice_zilnic_sursa.business_id) AND (b.user_id = auth.uid())))));
create policy "Admins manage announcements" on public.announcements as PERMISSIVE for ALL to authenticated using (is_admin()) with check (is_admin());
create policy "Read published announcements" on public.announcements as PERMISSIVE for SELECT to authenticated using (((is_published = true) OR is_admin()));
create policy blog_authors_public_read on public.blog_authors as PERMISSIVE for SELECT to anon, authenticated using ((EXISTS ( SELECT 1
   FROM blog_posts p
  WHERE ((p.author_id = blog_authors.id) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now())))));
create policy blog_categories_public_read on public.blog_categories as PERMISSIVE for SELECT to anon, authenticated using ((EXISTS ( SELECT 1
   FROM blog_posts p
  WHERE ((p.category_id = blog_categories.id) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now())))));
create policy blog_post_tags_public_read on public.blog_post_tags as PERMISSIVE for SELECT to anon, authenticated using ((EXISTS ( SELECT 1
   FROM blog_posts p
  WHERE ((p.id = blog_post_tags.post_id) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now())))));
create policy blog_posts_public_read on public.blog_posts as PERMISSIVE for SELECT to anon, authenticated using (((status = 'published'::text) AND (published_at IS NOT NULL) AND (published_at <= now())));
create policy blog_redirects_public_read on public.blog_redirects as PERMISSIVE for SELECT to anon, authenticated using ((((fel = 'articol'::text) AND (EXISTS ( SELECT 1
   FROM blog_posts p
  WHERE ((p.slug = blog_redirects.to_slug) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now()))))) OR ((fel = 'categorie'::text) AND (EXISTS ( SELECT 1
   FROM (blog_categories c
     JOIN blog_posts p ON ((p.category_id = c.id)))
  WHERE ((c.slug = blog_redirects.to_slug) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now()))))) OR ((fel = 'autor'::text) AND (EXISTS ( SELECT 1
   FROM (blog_authors a
     JOIN blog_posts p ON ((p.author_id = a.id)))
  WHERE ((a.slug = blog_redirects.to_slug) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now())))))));
create policy blog_tags_public_read on public.blog_tags as PERMISSIVE for SELECT to anon, authenticated using ((EXISTS ( SELECT 1
   FROM (blog_post_tags pt
     JOIN blog_posts p ON ((p.id = pt.post_id)))
  WHERE ((pt.tag_id = blog_tags.id) AND (p.status = 'published'::text) AND (p.published_at IS NOT NULL) AND (p.published_at <= now())))));
create policy "Owners manage own brands" on public.brands as PERMISSIVE for ALL to authenticated using ((business_id IN ( SELECT b.id
   FROM businesses b
  WHERE (b.user_id = ( SELECT auth.uid() AS uid))))) with check ((business_id IN ( SELECT b.id
   FROM businesses b
  WHERE (b.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Owners read own brevo suppressions" on public.brevo_suppressions as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = brevo_suppressions.business_id) AND (b.user_id = auth.uid())))));
create policy "Proprietarii isi vad statisticile stranse" on public.business_daily_stats as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = business_daily_stats.business_id) AND (b.user_id = auth.uid())))));
create policy "Owners can manage own businesses" on public.businesses as PERMISSIVE for ALL to public using ((auth.uid() = user_id));
create policy "Public can view published businesses" on public.businesses as PERMISSIVE for SELECT to public using ((is_published = true));
create policy "Public read categories of published businesses" on public.categories as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = categories.business_id) AND (b.is_published = true)))));
create policy "Users manage own categories" on public.categories as PERMISSIVE for ALL to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_courier_settlements on public.courier_settlements as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Admins can manage all pages" on public.custom_pages as PERMISSIVE for ALL to public using (is_admin()) with check (is_admin());
create policy "Owners can manage own pages" on public.custom_pages as PERMISSIVE for ALL to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = custom_pages.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = custom_pages.business_id) AND (b.user_id = auth.uid())))));
create policy "Public can view published pages of published businesses" on public.custom_pages as PERMISSIVE for SELECT to public using (((is_published = true) AND (EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = custom_pages.business_id) AND (b.is_published = true))))));
create policy owner_select_customer_imports on public.customer_imports as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_all_customer_segment_members on public.customer_segment_members as PERMISSIVE for ALL to public using ((segment_id IN ( SELECT s.id
   FROM (customer_segments s
     JOIN businesses b ON ((b.id = s.business_id)))
  WHERE (b.user_id = auth.uid())))) with check ((segment_id IN ( SELECT s.id
   FROM (customer_segments s
     JOIN businesses b ON ((b.id = s.business_id)))
  WHERE (b.user_id = auth.uid()))));
create policy owner_all_customer_segments on public.customer_segments as PERMISSIVE for ALL to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid())))) with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy customers_delete_own on public.customers as PERMISSIVE for DELETE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy customers_insert_own on public.customers as PERMISSIVE for INSERT to public with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy customers_select_own on public.customers as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy customers_update_own on public.customers as PERMISSIVE for UPDATE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy discount_customer_uses_ale_magazinului on public.discount_customer_uses as PERMISSIVE for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = discount_customer_uses.business_id) AND (b.user_id = ( SELECT auth.uid() AS uid))))));
create policy discounts_owner_all on public.discounts as PERMISSIVE for ALL to authenticated using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid())))) with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Users can view own domain orders" on public.domain_orders as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy "Users manage own domains" on public.domains as PERMISSIVE for ALL to public using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
create policy owner_select_easysales_caracteristici on public.easysales_caracteristici as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_categorii on public.easysales_categorii as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_comenzi on public.easysales_comenzi as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_joburi on public.easysales_joburi as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_produse on public.easysales_produse as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_request_log on public.easysales_request_log as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_sync_queue on public.easysales_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_easysales_webhook_inbox on public.easysales_webhook_inbox as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_awb on public.emag_awb as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_nomenclatoare on public.emag_nomenclatoare as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_emag_offers on public.emag_offers as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_orders on public.emag_orders as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_request_log on public.emag_request_log as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_rma on public.emag_rma as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_emag_sync_queue on public.emag_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Admins can read error logs" on public.error_logs as PERMISSIVE for SELECT to public using (is_admin());
create policy "Admins manage all forms" on public.forms as PERMISSIVE for ALL to public using (is_admin()) with check (is_admin());
create policy "Owners manage own forms" on public.forms as PERMISSIVE for ALL to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = forms.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = forms.business_id) AND (b.user_id = auth.uid())))));
create policy owner_select_gmc_products on public.gmc_products as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_gmc_sync_queue on public.gmc_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_intentii_publicare on public.intentii_publicare as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Users can view own invoices" on public.invoices as PERMISSIVE for SELECT to authenticated using ((auth.uid() = user_id));
create policy "Owners read own mailchimp suppressions" on public.mailchimp_suppressions as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = mailchimp_suppressions.business_id) AND (b.user_id = auth.uid())))));
create policy owner_all_media_library on public.media_library as PERMISSIVE for ALL to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid())))) with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owner manages notice_inbox" on public.notice_inbox as PERMISSIVE for ALL to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owner reads notice_sms_log" on public.notice_sms_log as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Users can read own notifications" on public.notifications as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy "Users can update own notifications" on public.notifications as PERMISSIVE for UPDATE to public using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
create policy owner_delete_offers on public.offers as PERMISSIVE for DELETE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_insert_offers on public.offers as PERMISSIVE for INSERT to public with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_offers on public.offers as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_update_offers on public.offers as PERMISSIVE for UPDATE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_olx_adverts on public.olx_adverts as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_olx_statistici on public.olx_statistici_zilnice as PERMISSIVE for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = olx_statistici_zilnice.business_id) AND (b.user_id = auth.uid())))));
create policy owner_select_olx_sync_queue on public.olx_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owners can view and update orders" on public.orders as PERMISSIVE for ALL to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = orders.business_id) AND (b.user_id = auth.uid())))));
create policy "Admins manage all submissions" on public.page_form_submissions as PERMISSIVE for ALL to public using (is_admin()) with check (is_admin());
create policy "Owners can read own submissions" on public.page_form_submissions as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = page_form_submissions.business_id) AND (b.user_id = auth.uid())))));
create policy "Owners can update own submissions" on public.page_form_submissions as PERMISSIVE for UPDATE to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = page_form_submissions.business_id) AND (b.user_id = auth.uid())))));
create policy owner_select_pepita_articole on public.pepita_articole as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_pepita_comenzi on public.pepita_comenzi as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_pepita_listari on public.pepita_listari as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Owners read own import rows" on public.product_import_rows as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owners read own imports" on public.product_imports as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owners can manage products" on public.products as PERMISSIVE for ALL to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = products.business_id) AND (b.user_id = auth.uid())))));
create policy "Public can view active products of published businesses" on public.products as PERMISSIVE for SELECT to public using (((is_active = true) AND (EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = products.business_id) AND (b.is_published = true))))));
create policy owner_select_recovery_optout on public.recovery_optout as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_recovery_sends on public.recovery_sends as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_delete_return_requests on public.return_requests as PERMISSIVE for DELETE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_return_requests on public.return_requests as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_update_return_requests on public.return_requests as PERMISSIVE for UPDATE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy owner_select_saga_exporturi on public.saga_exporturi as PERMISSIVE for SELECT to authenticated using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Owners can view own analytics" on public.site_analytics as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = site_analytics.business_id) AND (b.user_id = auth.uid())))));
create policy "Owner reads sms_campaign_destinatari" on public.sms_campaign_destinatari as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owner reads sms_campaigns" on public.sms_campaigns as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owner reads sms_optout" on public.sms_optout as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy "Owners manage sms_templates" on public.sms_templates as PERMISSIVE for ALL to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid())))) with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy stock_feed_sources_delete_own on public.stock_feed_sources as PERMISSIVE for DELETE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy stock_feed_sources_insert_own on public.stock_feed_sources as PERMISSIVE for INSERT to public with check ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy stock_feed_sources_select_own on public.stock_feed_sources as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy stock_feed_sources_update_own on public.stock_feed_sources as PERMISSIVE for UPDATE to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = auth.uid()))));
create policy admins_delete_messages on public.support_messages as PERMISSIVE for DELETE to public using (is_admin());
create policy users_insert_ticket_messages on public.support_messages as PERMISSIVE for INSERT to public with check (((sender_type = 'user'::text) AND (EXISTS ( SELECT 1
   FROM support_tickets t
  WHERE ((t.id = support_messages.ticket_id) AND (t.user_id = auth.uid()) AND (t.status <> 'closed'::text))))));
create policy users_select_ticket_messages on public.support_messages as PERMISSIVE for SELECT to public using ((EXISTS ( SELECT 1
   FROM support_tickets t
  WHERE ((t.id = support_messages.ticket_id) AND (t.user_id = auth.uid())))));
create policy admins_delete_tickets on public.support_tickets as PERMISSIVE for DELETE to public using (is_admin());
create policy users_insert_tickets on public.support_tickets as PERMISSIVE for INSERT to public with check ((auth.uid() = user_id));
create policy users_select_own_tickets on public.support_tickets as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy users_update_own_tickets on public.support_tickets as PERMISSIVE for UPDATE to public using ((auth.uid() = user_id));
create policy owner_select_tbi_cereri on public.tbi_cereri as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_batches on public.trendyol_batches as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_claim_items on public.trendyol_claim_items as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_claims on public.trendyol_claims as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_listings on public.trendyol_listings as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_orders on public.trendyol_orders as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_sync_queue on public.trendyol_sync_queue as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy owner_select_trendyol_variants on public.trendyol_variants as PERMISSIVE for SELECT to public using ((business_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.user_id = ( SELECT auth.uid() AS uid)))));
create policy "Users can update own profile" on public.users_profile as PERMISSIVE for UPDATE to authenticated using ((auth.uid() = id)) with check ((auth.uid() = id));
create policy "Users can view own profile" on public.users_profile as PERMISSIVE for SELECT to public using ((auth.uid() = id));
create policy admins_read_all_profiles on public.users_profile as PERMISSIVE for SELECT to public using ((is_admin() OR (auth.uid() = id)));

-- ── ACCES LA SCHEME ───────────────────────────────────────
grant usage on schema privat to anon;
grant usage on schema privat to authenticated;
grant usage on schema privat to service_role;
grant usage on schema public to anon;
grant usage on schema public to authenticated;
grant usage on schema public to service_role;

-- ── GRANTURI PE TABELE ────────────────────────────────────
grant DELETE on table privat.cont_cod to service_role;
grant INSERT on table privat.cont_cod to service_role;
grant SELECT on table privat.cont_cod to service_role;
grant UPDATE on table privat.cont_cod to service_role;
grant DELETE on table privat.cont_comanda to service_role;
grant INSERT on table privat.cont_comanda to service_role;
grant SELECT on table privat.cont_comanda to service_role;
grant UPDATE on table privat.cont_comanda to service_role;
grant DELETE on table privat.cont_contact to service_role;
grant INSERT on table privat.cont_contact to service_role;
grant SELECT on table privat.cont_contact to service_role;
grant UPDATE on table privat.cont_contact to service_role;
grant DELETE on table privat.cont_contact_blocat to service_role;
grant INSERT on table privat.cont_contact_blocat to service_role;
grant SELECT on table privat.cont_contact_blocat to service_role;
grant UPDATE on table privat.cont_contact_blocat to service_role;
grant DELETE on table privat.cont_cumparator to service_role;
grant INSERT on table privat.cont_cumparator to service_role;
grant SELECT on table privat.cont_cumparator to service_role;
grant UPDATE on table privat.cont_cumparator to service_role;
grant DELETE on table privat.cont_dispozitiv to service_role;
grant INSERT on table privat.cont_dispozitiv to service_role;
grant SELECT on table privat.cont_dispozitiv to service_role;
grant UPDATE on table privat.cont_dispozitiv to service_role;
grant DELETE on table privat.cont_instiintare to service_role;
grant INSERT on table privat.cont_instiintare to service_role;
grant SELECT on table privat.cont_instiintare to service_role;
grant UPDATE on table privat.cont_instiintare to service_role;
grant DELETE on table privat.cont_jurnal to service_role;
grant INSERT on table privat.cont_jurnal to service_role;
grant SELECT on table privat.cont_jurnal to service_role;
grant UPDATE on table privat.cont_jurnal to service_role;
grant DELETE on table privat.cont_poza to service_role;
grant INSERT on table privat.cont_poza to service_role;
grant SELECT on table privat.cont_poza to service_role;
grant UPDATE on table privat.cont_poza to service_role;
grant DELETE on table privat.cont_sesiune to service_role;
grant INSERT on table privat.cont_sesiune to service_role;
grant SELECT on table privat.cont_sesiune to service_role;
grant UPDATE on table privat.cont_sesiune to service_role;
grant DELETE on table privat.store_settings to anon;
grant INSERT on table privat.store_settings to anon;
grant REFERENCES on table privat.store_settings to anon;
grant SELECT on table privat.store_settings to anon;
grant TRIGGER on table privat.store_settings to anon;
grant TRUNCATE on table privat.store_settings to anon;
grant UPDATE on table privat.store_settings to anon;
grant DELETE on table privat.store_settings to authenticated;
grant INSERT on table privat.store_settings to authenticated;
grant REFERENCES on table privat.store_settings to authenticated;
grant SELECT on table privat.store_settings to authenticated;
grant TRIGGER on table privat.store_settings to authenticated;
grant TRUNCATE on table privat.store_settings to authenticated;
grant UPDATE on table privat.store_settings to authenticated;
grant DELETE on table privat.store_settings to service_role;
grant INSERT on table privat.store_settings to service_role;
grant REFERENCES on table privat.store_settings to service_role;
grant SELECT on table privat.store_settings to service_role;
grant TRIGGER on table privat.store_settings to service_role;
grant TRUNCATE on table privat.store_settings to service_role;
grant UPDATE on table privat.store_settings to service_role;
grant DELETE on table public.abandoned_carts to anon;
grant INSERT on table public.abandoned_carts to anon;
grant REFERENCES on table public.abandoned_carts to anon;
grant TRIGGER on table public.abandoned_carts to anon;
grant TRUNCATE on table public.abandoned_carts to anon;
grant UPDATE on table public.abandoned_carts to anon;
grant DELETE on table public.abandoned_carts to authenticated;
grant INSERT on table public.abandoned_carts to authenticated;
grant REFERENCES on table public.abandoned_carts to authenticated;
grant SELECT on table public.abandoned_carts to authenticated;
grant TRIGGER on table public.abandoned_carts to authenticated;
grant TRUNCATE on table public.abandoned_carts to authenticated;
grant UPDATE on table public.abandoned_carts to authenticated;
grant DELETE on table public.abandoned_carts to service_role;
grant INSERT on table public.abandoned_carts to service_role;
grant REFERENCES on table public.abandoned_carts to service_role;
grant SELECT on table public.abandoned_carts to service_role;
grant TRIGGER on table public.abandoned_carts to service_role;
grant TRUNCATE on table public.abandoned_carts to service_role;
grant UPDATE on table public.abandoned_carts to service_role;
grant DELETE on table public.aboutyou_batches to anon;
grant INSERT on table public.aboutyou_batches to anon;
grant REFERENCES on table public.aboutyou_batches to anon;
grant SELECT on table public.aboutyou_batches to anon;
grant TRIGGER on table public.aboutyou_batches to anon;
grant TRUNCATE on table public.aboutyou_batches to anon;
grant UPDATE on table public.aboutyou_batches to anon;
grant DELETE on table public.aboutyou_batches to authenticated;
grant INSERT on table public.aboutyou_batches to authenticated;
grant REFERENCES on table public.aboutyou_batches to authenticated;
grant SELECT on table public.aboutyou_batches to authenticated;
grant TRIGGER on table public.aboutyou_batches to authenticated;
grant TRUNCATE on table public.aboutyou_batches to authenticated;
grant UPDATE on table public.aboutyou_batches to authenticated;
grant DELETE on table public.aboutyou_batches to service_role;
grant INSERT on table public.aboutyou_batches to service_role;
grant REFERENCES on table public.aboutyou_batches to service_role;
grant SELECT on table public.aboutyou_batches to service_role;
grant TRIGGER on table public.aboutyou_batches to service_role;
grant TRUNCATE on table public.aboutyou_batches to service_role;
grant UPDATE on table public.aboutyou_batches to service_role;
grant DELETE on table public.aboutyou_bulk_jobs to anon;
grant INSERT on table public.aboutyou_bulk_jobs to anon;
grant REFERENCES on table public.aboutyou_bulk_jobs to anon;
grant SELECT on table public.aboutyou_bulk_jobs to anon;
grant TRIGGER on table public.aboutyou_bulk_jobs to anon;
grant TRUNCATE on table public.aboutyou_bulk_jobs to anon;
grant UPDATE on table public.aboutyou_bulk_jobs to anon;
grant DELETE on table public.aboutyou_bulk_jobs to authenticated;
grant INSERT on table public.aboutyou_bulk_jobs to authenticated;
grant REFERENCES on table public.aboutyou_bulk_jobs to authenticated;
grant SELECT on table public.aboutyou_bulk_jobs to authenticated;
grant TRIGGER on table public.aboutyou_bulk_jobs to authenticated;
grant TRUNCATE on table public.aboutyou_bulk_jobs to authenticated;
grant UPDATE on table public.aboutyou_bulk_jobs to authenticated;
grant DELETE on table public.aboutyou_bulk_jobs to service_role;
grant INSERT on table public.aboutyou_bulk_jobs to service_role;
grant REFERENCES on table public.aboutyou_bulk_jobs to service_role;
grant SELECT on table public.aboutyou_bulk_jobs to service_role;
grant TRIGGER on table public.aboutyou_bulk_jobs to service_role;
grant TRUNCATE on table public.aboutyou_bulk_jobs to service_role;
grant UPDATE on table public.aboutyou_bulk_jobs to service_role;
grant DELETE on table public.aboutyou_ceas_stare to anon;
grant INSERT on table public.aboutyou_ceas_stare to anon;
grant REFERENCES on table public.aboutyou_ceas_stare to anon;
grant SELECT on table public.aboutyou_ceas_stare to anon;
grant TRIGGER on table public.aboutyou_ceas_stare to anon;
grant TRUNCATE on table public.aboutyou_ceas_stare to anon;
grant UPDATE on table public.aboutyou_ceas_stare to anon;
grant DELETE on table public.aboutyou_ceas_stare to authenticated;
grant INSERT on table public.aboutyou_ceas_stare to authenticated;
grant REFERENCES on table public.aboutyou_ceas_stare to authenticated;
grant SELECT on table public.aboutyou_ceas_stare to authenticated;
grant TRIGGER on table public.aboutyou_ceas_stare to authenticated;
grant TRUNCATE on table public.aboutyou_ceas_stare to authenticated;
grant UPDATE on table public.aboutyou_ceas_stare to authenticated;
grant DELETE on table public.aboutyou_ceas_stare to service_role;
grant INSERT on table public.aboutyou_ceas_stare to service_role;
grant REFERENCES on table public.aboutyou_ceas_stare to service_role;
grant SELECT on table public.aboutyou_ceas_stare to service_role;
grant TRIGGER on table public.aboutyou_ceas_stare to service_role;
grant TRUNCATE on table public.aboutyou_ceas_stare to service_role;
grant UPDATE on table public.aboutyou_ceas_stare to service_role;
grant DELETE on table public.aboutyou_intentii to anon;
grant INSERT on table public.aboutyou_intentii to anon;
grant REFERENCES on table public.aboutyou_intentii to anon;
grant SELECT on table public.aboutyou_intentii to anon;
grant TRIGGER on table public.aboutyou_intentii to anon;
grant TRUNCATE on table public.aboutyou_intentii to anon;
grant UPDATE on table public.aboutyou_intentii to anon;
grant DELETE on table public.aboutyou_intentii to authenticated;
grant INSERT on table public.aboutyou_intentii to authenticated;
grant REFERENCES on table public.aboutyou_intentii to authenticated;
grant SELECT on table public.aboutyou_intentii to authenticated;
grant TRIGGER on table public.aboutyou_intentii to authenticated;
grant TRUNCATE on table public.aboutyou_intentii to authenticated;
grant UPDATE on table public.aboutyou_intentii to authenticated;
grant DELETE on table public.aboutyou_intentii to service_role;
grant INSERT on table public.aboutyou_intentii to service_role;
grant REFERENCES on table public.aboutyou_intentii to service_role;
grant SELECT on table public.aboutyou_intentii to service_role;
grant TRIGGER on table public.aboutyou_intentii to service_role;
grant TRUNCATE on table public.aboutyou_intentii to service_role;
grant UPDATE on table public.aboutyou_intentii to service_role;
grant DELETE on table public.aboutyou_listari_scoase to anon;
grant INSERT on table public.aboutyou_listari_scoase to anon;
grant REFERENCES on table public.aboutyou_listari_scoase to anon;
grant SELECT on table public.aboutyou_listari_scoase to anon;
grant TRIGGER on table public.aboutyou_listari_scoase to anon;
grant TRUNCATE on table public.aboutyou_listari_scoase to anon;
grant UPDATE on table public.aboutyou_listari_scoase to anon;
grant DELETE on table public.aboutyou_listari_scoase to authenticated;
grant INSERT on table public.aboutyou_listari_scoase to authenticated;
grant REFERENCES on table public.aboutyou_listari_scoase to authenticated;
grant SELECT on table public.aboutyou_listari_scoase to authenticated;
grant TRIGGER on table public.aboutyou_listari_scoase to authenticated;
grant TRUNCATE on table public.aboutyou_listari_scoase to authenticated;
grant UPDATE on table public.aboutyou_listari_scoase to authenticated;
grant DELETE on table public.aboutyou_listari_scoase to service_role;
grant INSERT on table public.aboutyou_listari_scoase to service_role;
grant REFERENCES on table public.aboutyou_listari_scoase to service_role;
grant SELECT on table public.aboutyou_listari_scoase to service_role;
grant TRIGGER on table public.aboutyou_listari_scoase to service_role;
grant TRUNCATE on table public.aboutyou_listari_scoase to service_role;
grant UPDATE on table public.aboutyou_listari_scoase to service_role;
grant DELETE on table public.aboutyou_listings to anon;
grant INSERT on table public.aboutyou_listings to anon;
grant REFERENCES on table public.aboutyou_listings to anon;
grant SELECT on table public.aboutyou_listings to anon;
grant TRIGGER on table public.aboutyou_listings to anon;
grant TRUNCATE on table public.aboutyou_listings to anon;
grant UPDATE on table public.aboutyou_listings to anon;
grant DELETE on table public.aboutyou_listings to authenticated;
grant INSERT on table public.aboutyou_listings to authenticated;
grant REFERENCES on table public.aboutyou_listings to authenticated;
grant SELECT on table public.aboutyou_listings to authenticated;
grant TRIGGER on table public.aboutyou_listings to authenticated;
grant TRUNCATE on table public.aboutyou_listings to authenticated;
grant UPDATE on table public.aboutyou_listings to authenticated;
grant DELETE on table public.aboutyou_listings to service_role;
grant INSERT on table public.aboutyou_listings to service_role;
grant REFERENCES on table public.aboutyou_listings to service_role;
grant SELECT on table public.aboutyou_listings to service_role;
grant TRIGGER on table public.aboutyou_listings to service_role;
grant TRUNCATE on table public.aboutyou_listings to service_role;
grant UPDATE on table public.aboutyou_listings to service_role;
grant DELETE on table public.aboutyou_orders to anon;
grant INSERT on table public.aboutyou_orders to anon;
grant REFERENCES on table public.aboutyou_orders to anon;
grant SELECT on table public.aboutyou_orders to anon;
grant TRIGGER on table public.aboutyou_orders to anon;
grant TRUNCATE on table public.aboutyou_orders to anon;
grant UPDATE on table public.aboutyou_orders to anon;
grant DELETE on table public.aboutyou_orders to authenticated;
grant INSERT on table public.aboutyou_orders to authenticated;
grant REFERENCES on table public.aboutyou_orders to authenticated;
grant SELECT on table public.aboutyou_orders to authenticated;
grant TRIGGER on table public.aboutyou_orders to authenticated;
grant TRUNCATE on table public.aboutyou_orders to authenticated;
grant UPDATE on table public.aboutyou_orders to authenticated;
grant DELETE on table public.aboutyou_orders to service_role;
grant INSERT on table public.aboutyou_orders to service_role;
grant REFERENCES on table public.aboutyou_orders to service_role;
grant SELECT on table public.aboutyou_orders to service_role;
grant TRIGGER on table public.aboutyou_orders to service_role;
grant TRUNCATE on table public.aboutyou_orders to service_role;
grant UPDATE on table public.aboutyou_orders to service_role;
grant DELETE on table public.aboutyou_retururi to anon;
grant INSERT on table public.aboutyou_retururi to anon;
grant REFERENCES on table public.aboutyou_retururi to anon;
grant SELECT on table public.aboutyou_retururi to anon;
grant TRIGGER on table public.aboutyou_retururi to anon;
grant TRUNCATE on table public.aboutyou_retururi to anon;
grant UPDATE on table public.aboutyou_retururi to anon;
grant DELETE on table public.aboutyou_retururi to authenticated;
grant INSERT on table public.aboutyou_retururi to authenticated;
grant REFERENCES on table public.aboutyou_retururi to authenticated;
grant SELECT on table public.aboutyou_retururi to authenticated;
grant TRIGGER on table public.aboutyou_retururi to authenticated;
grant TRUNCATE on table public.aboutyou_retururi to authenticated;
grant UPDATE on table public.aboutyou_retururi to authenticated;
grant DELETE on table public.aboutyou_retururi to service_role;
grant INSERT on table public.aboutyou_retururi to service_role;
grant REFERENCES on table public.aboutyou_retururi to service_role;
grant SELECT on table public.aboutyou_retururi to service_role;
grant TRIGGER on table public.aboutyou_retururi to service_role;
grant TRUNCATE on table public.aboutyou_retururi to service_role;
grant UPDATE on table public.aboutyou_retururi to service_role;
grant DELETE on table public.aboutyou_sku_istoric to anon;
grant INSERT on table public.aboutyou_sku_istoric to anon;
grant REFERENCES on table public.aboutyou_sku_istoric to anon;
grant SELECT on table public.aboutyou_sku_istoric to anon;
grant TRIGGER on table public.aboutyou_sku_istoric to anon;
grant TRUNCATE on table public.aboutyou_sku_istoric to anon;
grant UPDATE on table public.aboutyou_sku_istoric to anon;
grant DELETE on table public.aboutyou_sku_istoric to authenticated;
grant INSERT on table public.aboutyou_sku_istoric to authenticated;
grant REFERENCES on table public.aboutyou_sku_istoric to authenticated;
grant SELECT on table public.aboutyou_sku_istoric to authenticated;
grant TRIGGER on table public.aboutyou_sku_istoric to authenticated;
grant TRUNCATE on table public.aboutyou_sku_istoric to authenticated;
grant UPDATE on table public.aboutyou_sku_istoric to authenticated;
grant DELETE on table public.aboutyou_sku_istoric to service_role;
grant INSERT on table public.aboutyou_sku_istoric to service_role;
grant REFERENCES on table public.aboutyou_sku_istoric to service_role;
grant SELECT on table public.aboutyou_sku_istoric to service_role;
grant TRIGGER on table public.aboutyou_sku_istoric to service_role;
grant TRUNCATE on table public.aboutyou_sku_istoric to service_role;
grant UPDATE on table public.aboutyou_sku_istoric to service_role;
grant DELETE on table public.aboutyou_sync_queue to anon;
grant INSERT on table public.aboutyou_sync_queue to anon;
grant REFERENCES on table public.aboutyou_sync_queue to anon;
grant SELECT on table public.aboutyou_sync_queue to anon;
grant TRIGGER on table public.aboutyou_sync_queue to anon;
grant TRUNCATE on table public.aboutyou_sync_queue to anon;
grant UPDATE on table public.aboutyou_sync_queue to anon;
grant DELETE on table public.aboutyou_sync_queue to authenticated;
grant INSERT on table public.aboutyou_sync_queue to authenticated;
grant REFERENCES on table public.aboutyou_sync_queue to authenticated;
grant SELECT on table public.aboutyou_sync_queue to authenticated;
grant TRIGGER on table public.aboutyou_sync_queue to authenticated;
grant TRUNCATE on table public.aboutyou_sync_queue to authenticated;
grant UPDATE on table public.aboutyou_sync_queue to authenticated;
grant DELETE on table public.aboutyou_sync_queue to service_role;
grant INSERT on table public.aboutyou_sync_queue to service_role;
grant REFERENCES on table public.aboutyou_sync_queue to service_role;
grant SELECT on table public.aboutyou_sync_queue to service_role;
grant TRIGGER on table public.aboutyou_sync_queue to service_role;
grant TRUNCATE on table public.aboutyou_sync_queue to service_role;
grant UPDATE on table public.aboutyou_sync_queue to service_role;
grant DELETE on table public.aboutyou_variants to anon;
grant INSERT on table public.aboutyou_variants to anon;
grant REFERENCES on table public.aboutyou_variants to anon;
grant SELECT on table public.aboutyou_variants to anon;
grant TRIGGER on table public.aboutyou_variants to anon;
grant TRUNCATE on table public.aboutyou_variants to anon;
grant UPDATE on table public.aboutyou_variants to anon;
grant DELETE on table public.aboutyou_variants to authenticated;
grant INSERT on table public.aboutyou_variants to authenticated;
grant REFERENCES on table public.aboutyou_variants to authenticated;
grant SELECT on table public.aboutyou_variants to authenticated;
grant TRIGGER on table public.aboutyou_variants to authenticated;
grant TRUNCATE on table public.aboutyou_variants to authenticated;
grant UPDATE on table public.aboutyou_variants to authenticated;
grant DELETE on table public.aboutyou_variants to service_role;
grant INSERT on table public.aboutyou_variants to service_role;
grant REFERENCES on table public.aboutyou_variants to service_role;
grant SELECT on table public.aboutyou_variants to service_role;
grant TRIGGER on table public.aboutyou_variants to service_role;
grant TRUNCATE on table public.aboutyou_variants to service_role;
grant UPDATE on table public.aboutyou_variants to service_role;
grant DELETE on table public.aboutyou_veghe to anon;
grant INSERT on table public.aboutyou_veghe to anon;
grant REFERENCES on table public.aboutyou_veghe to anon;
grant SELECT on table public.aboutyou_veghe to anon;
grant TRIGGER on table public.aboutyou_veghe to anon;
grant TRUNCATE on table public.aboutyou_veghe to anon;
grant UPDATE on table public.aboutyou_veghe to anon;
grant DELETE on table public.aboutyou_veghe to authenticated;
grant INSERT on table public.aboutyou_veghe to authenticated;
grant REFERENCES on table public.aboutyou_veghe to authenticated;
grant SELECT on table public.aboutyou_veghe to authenticated;
grant TRIGGER on table public.aboutyou_veghe to authenticated;
grant TRUNCATE on table public.aboutyou_veghe to authenticated;
grant UPDATE on table public.aboutyou_veghe to authenticated;
grant DELETE on table public.aboutyou_veghe to service_role;
grant INSERT on table public.aboutyou_veghe to service_role;
grant REFERENCES on table public.aboutyou_veghe to service_role;
grant SELECT on table public.aboutyou_veghe to service_role;
grant TRIGGER on table public.aboutyou_veghe to service_role;
grant TRUNCATE on table public.aboutyou_veghe to service_role;
grant UPDATE on table public.aboutyou_veghe to service_role;
grant DELETE on table public.aboutyou_webhook_inbox to anon;
grant INSERT on table public.aboutyou_webhook_inbox to anon;
grant REFERENCES on table public.aboutyou_webhook_inbox to anon;
grant SELECT on table public.aboutyou_webhook_inbox to anon;
grant TRIGGER on table public.aboutyou_webhook_inbox to anon;
grant TRUNCATE on table public.aboutyou_webhook_inbox to anon;
grant UPDATE on table public.aboutyou_webhook_inbox to anon;
grant DELETE on table public.aboutyou_webhook_inbox to authenticated;
grant INSERT on table public.aboutyou_webhook_inbox to authenticated;
grant REFERENCES on table public.aboutyou_webhook_inbox to authenticated;
grant SELECT on table public.aboutyou_webhook_inbox to authenticated;
grant TRIGGER on table public.aboutyou_webhook_inbox to authenticated;
grant TRUNCATE on table public.aboutyou_webhook_inbox to authenticated;
grant UPDATE on table public.aboutyou_webhook_inbox to authenticated;
grant DELETE on table public.aboutyou_webhook_inbox to service_role;
grant INSERT on table public.aboutyou_webhook_inbox to service_role;
grant REFERENCES on table public.aboutyou_webhook_inbox to service_role;
grant SELECT on table public.aboutyou_webhook_inbox to service_role;
grant TRIGGER on table public.aboutyou_webhook_inbox to service_role;
grant TRUNCATE on table public.aboutyou_webhook_inbox to service_role;
grant UPDATE on table public.aboutyou_webhook_inbox to service_role;
grant DELETE on table public.admin_audit_log to anon;
grant INSERT on table public.admin_audit_log to anon;
grant REFERENCES on table public.admin_audit_log to anon;
grant TRIGGER on table public.admin_audit_log to anon;
grant TRUNCATE on table public.admin_audit_log to anon;
grant UPDATE on table public.admin_audit_log to anon;
grant DELETE on table public.admin_audit_log to authenticated;
grant INSERT on table public.admin_audit_log to authenticated;
grant REFERENCES on table public.admin_audit_log to authenticated;
grant SELECT on table public.admin_audit_log to authenticated;
grant TRIGGER on table public.admin_audit_log to authenticated;
grant TRUNCATE on table public.admin_audit_log to authenticated;
grant UPDATE on table public.admin_audit_log to authenticated;
grant DELETE on table public.admin_audit_log to service_role;
grant INSERT on table public.admin_audit_log to service_role;
grant REFERENCES on table public.admin_audit_log to service_role;
grant SELECT on table public.admin_audit_log to service_role;
grant TRIGGER on table public.admin_audit_log to service_role;
grant TRUNCATE on table public.admin_audit_log to service_role;
grant UPDATE on table public.admin_audit_log to service_role;
grant DELETE on table public.analitice_sare to anon;
grant INSERT on table public.analitice_sare to anon;
grant REFERENCES on table public.analitice_sare to anon;
grant SELECT on table public.analitice_sare to anon;
grant TRIGGER on table public.analitice_sare to anon;
grant TRUNCATE on table public.analitice_sare to anon;
grant UPDATE on table public.analitice_sare to anon;
grant DELETE on table public.analitice_sare to authenticated;
grant INSERT on table public.analitice_sare to authenticated;
grant REFERENCES on table public.analitice_sare to authenticated;
grant SELECT on table public.analitice_sare to authenticated;
grant TRIGGER on table public.analitice_sare to authenticated;
grant TRUNCATE on table public.analitice_sare to authenticated;
grant UPDATE on table public.analitice_sare to authenticated;
grant DELETE on table public.analitice_sare to service_role;
grant INSERT on table public.analitice_sare to service_role;
grant REFERENCES on table public.analitice_sare to service_role;
grant SELECT on table public.analitice_sare to service_role;
grant TRIGGER on table public.analitice_sare to service_role;
grant TRUNCATE on table public.analitice_sare to service_role;
grant UPDATE on table public.analitice_sare to service_role;
grant DELETE on table public.analitice_zilnic to anon;
grant INSERT on table public.analitice_zilnic to anon;
grant REFERENCES on table public.analitice_zilnic to anon;
grant SELECT on table public.analitice_zilnic to anon;
grant TRIGGER on table public.analitice_zilnic to anon;
grant TRUNCATE on table public.analitice_zilnic to anon;
grant UPDATE on table public.analitice_zilnic to anon;
grant DELETE on table public.analitice_zilnic to authenticated;
grant INSERT on table public.analitice_zilnic to authenticated;
grant REFERENCES on table public.analitice_zilnic to authenticated;
grant SELECT on table public.analitice_zilnic to authenticated;
grant TRIGGER on table public.analitice_zilnic to authenticated;
grant TRUNCATE on table public.analitice_zilnic to authenticated;
grant UPDATE on table public.analitice_zilnic to authenticated;
grant DELETE on table public.analitice_zilnic to service_role;
grant INSERT on table public.analitice_zilnic to service_role;
grant REFERENCES on table public.analitice_zilnic to service_role;
grant SELECT on table public.analitice_zilnic to service_role;
grant TRIGGER on table public.analitice_zilnic to service_role;
grant TRUNCATE on table public.analitice_zilnic to service_role;
grant UPDATE on table public.analitice_zilnic to service_role;
grant DELETE on table public.analitice_zilnic_sursa to anon;
grant INSERT on table public.analitice_zilnic_sursa to anon;
grant REFERENCES on table public.analitice_zilnic_sursa to anon;
grant SELECT on table public.analitice_zilnic_sursa to anon;
grant TRIGGER on table public.analitice_zilnic_sursa to anon;
grant TRUNCATE on table public.analitice_zilnic_sursa to anon;
grant UPDATE on table public.analitice_zilnic_sursa to anon;
grant DELETE on table public.analitice_zilnic_sursa to authenticated;
grant INSERT on table public.analitice_zilnic_sursa to authenticated;
grant REFERENCES on table public.analitice_zilnic_sursa to authenticated;
grant SELECT on table public.analitice_zilnic_sursa to authenticated;
grant TRIGGER on table public.analitice_zilnic_sursa to authenticated;
grant TRUNCATE on table public.analitice_zilnic_sursa to authenticated;
grant UPDATE on table public.analitice_zilnic_sursa to authenticated;
grant DELETE on table public.analitice_zilnic_sursa to service_role;
grant INSERT on table public.analitice_zilnic_sursa to service_role;
grant REFERENCES on table public.analitice_zilnic_sursa to service_role;
grant SELECT on table public.analitice_zilnic_sursa to service_role;
grant TRIGGER on table public.analitice_zilnic_sursa to service_role;
grant TRUNCATE on table public.analitice_zilnic_sursa to service_role;
grant UPDATE on table public.analitice_zilnic_sursa to service_role;
grant DELETE on table public.announcements to anon;
grant INSERT on table public.announcements to anon;
grant REFERENCES on table public.announcements to anon;
grant SELECT on table public.announcements to anon;
grant TRIGGER on table public.announcements to anon;
grant TRUNCATE on table public.announcements to anon;
grant UPDATE on table public.announcements to anon;
grant DELETE on table public.announcements to authenticated;
grant INSERT on table public.announcements to authenticated;
grant REFERENCES on table public.announcements to authenticated;
grant SELECT on table public.announcements to authenticated;
grant TRIGGER on table public.announcements to authenticated;
grant TRUNCATE on table public.announcements to authenticated;
grant UPDATE on table public.announcements to authenticated;
grant DELETE on table public.announcements to service_role;
grant INSERT on table public.announcements to service_role;
grant REFERENCES on table public.announcements to service_role;
grant SELECT on table public.announcements to service_role;
grant TRIGGER on table public.announcements to service_role;
grant TRUNCATE on table public.announcements to service_role;
grant UPDATE on table public.announcements to service_role;
grant DELETE on table public.blog_authors to service_role;
grant INSERT on table public.blog_authors to service_role;
grant REFERENCES on table public.blog_authors to service_role;
grant SELECT on table public.blog_authors to service_role;
grant TRIGGER on table public.blog_authors to service_role;
grant TRUNCATE on table public.blog_authors to service_role;
grant UPDATE on table public.blog_authors to service_role;
grant SELECT on table public.blog_categories to anon;
grant SELECT on table public.blog_categories to authenticated;
grant DELETE on table public.blog_categories to service_role;
grant INSERT on table public.blog_categories to service_role;
grant REFERENCES on table public.blog_categories to service_role;
grant SELECT on table public.blog_categories to service_role;
grant TRIGGER on table public.blog_categories to service_role;
grant TRUNCATE on table public.blog_categories to service_role;
grant UPDATE on table public.blog_categories to service_role;
grant DELETE on table public.blog_post_revisions to service_role;
grant INSERT on table public.blog_post_revisions to service_role;
grant REFERENCES on table public.blog_post_revisions to service_role;
grant SELECT on table public.blog_post_revisions to service_role;
grant TRIGGER on table public.blog_post_revisions to service_role;
grant TRUNCATE on table public.blog_post_revisions to service_role;
grant UPDATE on table public.blog_post_revisions to service_role;
grant DELETE on table public.blog_post_stats to service_role;
grant INSERT on table public.blog_post_stats to service_role;
grant REFERENCES on table public.blog_post_stats to service_role;
grant SELECT on table public.blog_post_stats to service_role;
grant TRIGGER on table public.blog_post_stats to service_role;
grant TRUNCATE on table public.blog_post_stats to service_role;
grant UPDATE on table public.blog_post_stats to service_role;
grant SELECT on table public.blog_post_tags to anon;
grant SELECT on table public.blog_post_tags to authenticated;
grant DELETE on table public.blog_post_tags to service_role;
grant INSERT on table public.blog_post_tags to service_role;
grant REFERENCES on table public.blog_post_tags to service_role;
grant SELECT on table public.blog_post_tags to service_role;
grant TRIGGER on table public.blog_post_tags to service_role;
grant TRUNCATE on table public.blog_post_tags to service_role;
grant UPDATE on table public.blog_post_tags to service_role;
grant SELECT on table public.blog_posts to anon;
grant SELECT on table public.blog_posts to authenticated;
grant DELETE on table public.blog_posts to service_role;
grant INSERT on table public.blog_posts to service_role;
grant REFERENCES on table public.blog_posts to service_role;
grant SELECT on table public.blog_posts to service_role;
grant TRIGGER on table public.blog_posts to service_role;
grant TRUNCATE on table public.blog_posts to service_role;
grant UPDATE on table public.blog_posts to service_role;
grant SELECT on table public.blog_redirects to anon;
grant SELECT on table public.blog_redirects to authenticated;
grant DELETE on table public.blog_redirects to service_role;
grant INSERT on table public.blog_redirects to service_role;
grant REFERENCES on table public.blog_redirects to service_role;
grant SELECT on table public.blog_redirects to service_role;
grant TRIGGER on table public.blog_redirects to service_role;
grant TRUNCATE on table public.blog_redirects to service_role;
grant UPDATE on table public.blog_redirects to service_role;
grant DELETE on table public.blog_subscribers to service_role;
grant INSERT on table public.blog_subscribers to service_role;
grant REFERENCES on table public.blog_subscribers to service_role;
grant SELECT on table public.blog_subscribers to service_role;
grant TRIGGER on table public.blog_subscribers to service_role;
grant TRUNCATE on table public.blog_subscribers to service_role;
grant UPDATE on table public.blog_subscribers to service_role;
grant SELECT on table public.blog_tags to anon;
grant SELECT on table public.blog_tags to authenticated;
grant DELETE on table public.blog_tags to service_role;
grant INSERT on table public.blog_tags to service_role;
grant REFERENCES on table public.blog_tags to service_role;
grant SELECT on table public.blog_tags to service_role;
grant TRIGGER on table public.blog_tags to service_role;
grant TRUNCATE on table public.blog_tags to service_role;
grant UPDATE on table public.blog_tags to service_role;
grant DELETE on table public.brands to authenticated;
grant INSERT on table public.brands to authenticated;
grant SELECT on table public.brands to authenticated;
grant UPDATE on table public.brands to authenticated;
grant DELETE on table public.brands to service_role;
grant INSERT on table public.brands to service_role;
grant REFERENCES on table public.brands to service_role;
grant SELECT on table public.brands to service_role;
grant TRIGGER on table public.brands to service_role;
grant TRUNCATE on table public.brands to service_role;
grant UPDATE on table public.brands to service_role;
grant DELETE on table public.brevo_suppressions to anon;
grant INSERT on table public.brevo_suppressions to anon;
grant REFERENCES on table public.brevo_suppressions to anon;
grant SELECT on table public.brevo_suppressions to anon;
grant TRIGGER on table public.brevo_suppressions to anon;
grant TRUNCATE on table public.brevo_suppressions to anon;
grant UPDATE on table public.brevo_suppressions to anon;
grant DELETE on table public.brevo_suppressions to authenticated;
grant INSERT on table public.brevo_suppressions to authenticated;
grant REFERENCES on table public.brevo_suppressions to authenticated;
grant SELECT on table public.brevo_suppressions to authenticated;
grant TRIGGER on table public.brevo_suppressions to authenticated;
grant TRUNCATE on table public.brevo_suppressions to authenticated;
grant UPDATE on table public.brevo_suppressions to authenticated;
grant DELETE on table public.brevo_suppressions to service_role;
grant INSERT on table public.brevo_suppressions to service_role;
grant REFERENCES on table public.brevo_suppressions to service_role;
grant SELECT on table public.brevo_suppressions to service_role;
grant TRIGGER on table public.brevo_suppressions to service_role;
grant TRUNCATE on table public.brevo_suppressions to service_role;
grant UPDATE on table public.brevo_suppressions to service_role;
grant DELETE on table public.business_daily_stats to anon;
grant INSERT on table public.business_daily_stats to anon;
grant REFERENCES on table public.business_daily_stats to anon;
grant SELECT on table public.business_daily_stats to anon;
grant TRIGGER on table public.business_daily_stats to anon;
grant TRUNCATE on table public.business_daily_stats to anon;
grant UPDATE on table public.business_daily_stats to anon;
grant DELETE on table public.business_daily_stats to authenticated;
grant INSERT on table public.business_daily_stats to authenticated;
grant REFERENCES on table public.business_daily_stats to authenticated;
grant SELECT on table public.business_daily_stats to authenticated;
grant TRIGGER on table public.business_daily_stats to authenticated;
grant TRUNCATE on table public.business_daily_stats to authenticated;
grant UPDATE on table public.business_daily_stats to authenticated;
grant DELETE on table public.business_daily_stats to service_role;
grant INSERT on table public.business_daily_stats to service_role;
grant REFERENCES on table public.business_daily_stats to service_role;
grant SELECT on table public.business_daily_stats to service_role;
grant TRIGGER on table public.business_daily_stats to service_role;
grant TRUNCATE on table public.business_daily_stats to service_role;
grant UPDATE on table public.business_daily_stats to service_role;
grant DELETE on table public.businesses to anon;
grant INSERT on table public.businesses to anon;
grant REFERENCES on table public.businesses to anon;
grant TRIGGER on table public.businesses to anon;
grant TRUNCATE on table public.businesses to anon;
grant DELETE on table public.businesses to authenticated;
grant INSERT on table public.businesses to authenticated;
grant REFERENCES on table public.businesses to authenticated;
grant SELECT on table public.businesses to authenticated;
grant TRIGGER on table public.businesses to authenticated;
grant TRUNCATE on table public.businesses to authenticated;
grant DELETE on table public.businesses to service_role;
grant INSERT on table public.businesses to service_role;
grant REFERENCES on table public.businesses to service_role;
grant SELECT on table public.businesses to service_role;
grant TRIGGER on table public.businesses to service_role;
grant TRUNCATE on table public.businesses to service_role;
grant UPDATE on table public.businesses to service_role;
grant DELETE on table public.catalog_cuvant to anon;
grant INSERT on table public.catalog_cuvant to anon;
grant REFERENCES on table public.catalog_cuvant to anon;
grant SELECT on table public.catalog_cuvant to anon;
grant TRIGGER on table public.catalog_cuvant to anon;
grant TRUNCATE on table public.catalog_cuvant to anon;
grant UPDATE on table public.catalog_cuvant to anon;
grant DELETE on table public.catalog_cuvant to authenticated;
grant INSERT on table public.catalog_cuvant to authenticated;
grant REFERENCES on table public.catalog_cuvant to authenticated;
grant SELECT on table public.catalog_cuvant to authenticated;
grant TRIGGER on table public.catalog_cuvant to authenticated;
grant TRUNCATE on table public.catalog_cuvant to authenticated;
grant UPDATE on table public.catalog_cuvant to authenticated;
grant DELETE on table public.catalog_cuvant to service_role;
grant INSERT on table public.catalog_cuvant to service_role;
grant REFERENCES on table public.catalog_cuvant to service_role;
grant SELECT on table public.catalog_cuvant to service_role;
grant TRIGGER on table public.catalog_cuvant to service_role;
grant TRUNCATE on table public.catalog_cuvant to service_role;
grant UPDATE on table public.catalog_cuvant to service_role;
grant DELETE on table public.catalog_cuvinte_murdar to anon;
grant INSERT on table public.catalog_cuvinte_murdar to anon;
grant REFERENCES on table public.catalog_cuvinte_murdar to anon;
grant SELECT on table public.catalog_cuvinte_murdar to anon;
grant TRIGGER on table public.catalog_cuvinte_murdar to anon;
grant TRUNCATE on table public.catalog_cuvinte_murdar to anon;
grant UPDATE on table public.catalog_cuvinte_murdar to anon;
grant DELETE on table public.catalog_cuvinte_murdar to authenticated;
grant INSERT on table public.catalog_cuvinte_murdar to authenticated;
grant REFERENCES on table public.catalog_cuvinte_murdar to authenticated;
grant SELECT on table public.catalog_cuvinte_murdar to authenticated;
grant TRIGGER on table public.catalog_cuvinte_murdar to authenticated;
grant TRUNCATE on table public.catalog_cuvinte_murdar to authenticated;
grant UPDATE on table public.catalog_cuvinte_murdar to authenticated;
grant DELETE on table public.catalog_cuvinte_murdar to service_role;
grant INSERT on table public.catalog_cuvinte_murdar to service_role;
grant REFERENCES on table public.catalog_cuvinte_murdar to service_role;
grant SELECT on table public.catalog_cuvinte_murdar to service_role;
grant TRIGGER on table public.catalog_cuvinte_murdar to service_role;
grant TRUNCATE on table public.catalog_cuvinte_murdar to service_role;
grant UPDATE on table public.catalog_cuvinte_murdar to service_role;
grant DELETE on table public.catalog_index_cuvant to anon;
grant INSERT on table public.catalog_index_cuvant to anon;
grant REFERENCES on table public.catalog_index_cuvant to anon;
grant SELECT on table public.catalog_index_cuvant to anon;
grant TRIGGER on table public.catalog_index_cuvant to anon;
grant TRUNCATE on table public.catalog_index_cuvant to anon;
grant UPDATE on table public.catalog_index_cuvant to anon;
grant DELETE on table public.catalog_index_cuvant to authenticated;
grant INSERT on table public.catalog_index_cuvant to authenticated;
grant REFERENCES on table public.catalog_index_cuvant to authenticated;
grant SELECT on table public.catalog_index_cuvant to authenticated;
grant TRIGGER on table public.catalog_index_cuvant to authenticated;
grant TRUNCATE on table public.catalog_index_cuvant to authenticated;
grant UPDATE on table public.catalog_index_cuvant to authenticated;
grant DELETE on table public.catalog_index_cuvant to service_role;
grant INSERT on table public.catalog_index_cuvant to service_role;
grant REFERENCES on table public.catalog_index_cuvant to service_role;
grant SELECT on table public.catalog_index_cuvant to service_role;
grant TRIGGER on table public.catalog_index_cuvant to service_role;
grant TRUNCATE on table public.catalog_index_cuvant to service_role;
grant UPDATE on table public.catalog_index_cuvant to service_role;
grant DELETE on table public.catalog_murdar to anon;
grant INSERT on table public.catalog_murdar to anon;
grant REFERENCES on table public.catalog_murdar to anon;
grant SELECT on table public.catalog_murdar to anon;
grant TRIGGER on table public.catalog_murdar to anon;
grant TRUNCATE on table public.catalog_murdar to anon;
grant UPDATE on table public.catalog_murdar to anon;
grant DELETE on table public.catalog_murdar to authenticated;
grant INSERT on table public.catalog_murdar to authenticated;
grant REFERENCES on table public.catalog_murdar to authenticated;
grant SELECT on table public.catalog_murdar to authenticated;
grant TRIGGER on table public.catalog_murdar to authenticated;
grant TRUNCATE on table public.catalog_murdar to authenticated;
grant UPDATE on table public.catalog_murdar to authenticated;
grant DELETE on table public.catalog_murdar to service_role;
grant INSERT on table public.catalog_murdar to service_role;
grant REFERENCES on table public.catalog_murdar to service_role;
grant SELECT on table public.catalog_murdar to service_role;
grant TRIGGER on table public.catalog_murdar to service_role;
grant TRUNCATE on table public.catalog_murdar to service_role;
grant UPDATE on table public.catalog_murdar to service_role;
grant DELETE on table public.catalog_produs to anon;
grant INSERT on table public.catalog_produs to anon;
grant REFERENCES on table public.catalog_produs to anon;
grant SELECT on table public.catalog_produs to anon;
grant TRIGGER on table public.catalog_produs to anon;
grant TRUNCATE on table public.catalog_produs to anon;
grant UPDATE on table public.catalog_produs to anon;
grant DELETE on table public.catalog_produs to authenticated;
grant INSERT on table public.catalog_produs to authenticated;
grant REFERENCES on table public.catalog_produs to authenticated;
grant SELECT on table public.catalog_produs to authenticated;
grant TRIGGER on table public.catalog_produs to authenticated;
grant TRUNCATE on table public.catalog_produs to authenticated;
grant UPDATE on table public.catalog_produs to authenticated;
grant DELETE on table public.catalog_produs to service_role;
grant INSERT on table public.catalog_produs to service_role;
grant REFERENCES on table public.catalog_produs to service_role;
grant SELECT on table public.catalog_produs to service_role;
grant TRIGGER on table public.catalog_produs to service_role;
grant TRUNCATE on table public.catalog_produs to service_role;
grant UPDATE on table public.catalog_produs to service_role;
grant DELETE on table public.catalog_rezumat to anon;
grant INSERT on table public.catalog_rezumat to anon;
grant REFERENCES on table public.catalog_rezumat to anon;
grant SELECT on table public.catalog_rezumat to anon;
grant TRIGGER on table public.catalog_rezumat to anon;
grant TRUNCATE on table public.catalog_rezumat to anon;
grant UPDATE on table public.catalog_rezumat to anon;
grant DELETE on table public.catalog_rezumat to authenticated;
grant INSERT on table public.catalog_rezumat to authenticated;
grant REFERENCES on table public.catalog_rezumat to authenticated;
grant SELECT on table public.catalog_rezumat to authenticated;
grant TRIGGER on table public.catalog_rezumat to authenticated;
grant TRUNCATE on table public.catalog_rezumat to authenticated;
grant UPDATE on table public.catalog_rezumat to authenticated;
grant DELETE on table public.catalog_rezumat to service_role;
grant INSERT on table public.catalog_rezumat to service_role;
grant REFERENCES on table public.catalog_rezumat to service_role;
grant SELECT on table public.catalog_rezumat to service_role;
grant TRIGGER on table public.catalog_rezumat to service_role;
grant TRUNCATE on table public.catalog_rezumat to service_role;
grant UPDATE on table public.catalog_rezumat to service_role;
grant DELETE on table public.catalog_rezumat_murdar to anon;
grant INSERT on table public.catalog_rezumat_murdar to anon;
grant REFERENCES on table public.catalog_rezumat_murdar to anon;
grant SELECT on table public.catalog_rezumat_murdar to anon;
grant TRIGGER on table public.catalog_rezumat_murdar to anon;
grant TRUNCATE on table public.catalog_rezumat_murdar to anon;
grant UPDATE on table public.catalog_rezumat_murdar to anon;
grant DELETE on table public.catalog_rezumat_murdar to authenticated;
grant INSERT on table public.catalog_rezumat_murdar to authenticated;
grant REFERENCES on table public.catalog_rezumat_murdar to authenticated;
grant SELECT on table public.catalog_rezumat_murdar to authenticated;
grant TRIGGER on table public.catalog_rezumat_murdar to authenticated;
grant TRUNCATE on table public.catalog_rezumat_murdar to authenticated;
grant UPDATE on table public.catalog_rezumat_murdar to authenticated;
grant DELETE on table public.catalog_rezumat_murdar to service_role;
grant INSERT on table public.catalog_rezumat_murdar to service_role;
grant REFERENCES on table public.catalog_rezumat_murdar to service_role;
grant SELECT on table public.catalog_rezumat_murdar to service_role;
grant TRIGGER on table public.catalog_rezumat_murdar to service_role;
grant TRUNCATE on table public.catalog_rezumat_murdar to service_role;
grant UPDATE on table public.catalog_rezumat_murdar to service_role;
grant DELETE on table public.categories to anon;
grant INSERT on table public.categories to anon;
grant REFERENCES on table public.categories to anon;
grant SELECT on table public.categories to anon;
grant TRIGGER on table public.categories to anon;
grant TRUNCATE on table public.categories to anon;
grant UPDATE on table public.categories to anon;
grant DELETE on table public.categories to authenticated;
grant INSERT on table public.categories to authenticated;
grant REFERENCES on table public.categories to authenticated;
grant SELECT on table public.categories to authenticated;
grant TRIGGER on table public.categories to authenticated;
grant TRUNCATE on table public.categories to authenticated;
grant UPDATE on table public.categories to authenticated;
grant DELETE on table public.categories to service_role;
grant INSERT on table public.categories to service_role;
grant REFERENCES on table public.categories to service_role;
grant SELECT on table public.categories to service_role;
grant TRIGGER on table public.categories to service_role;
grant TRUNCATE on table public.categories to service_role;
grant UPDATE on table public.categories to service_role;
grant DELETE on table public.courier_settlements to anon;
grant INSERT on table public.courier_settlements to anon;
grant REFERENCES on table public.courier_settlements to anon;
grant SELECT on table public.courier_settlements to anon;
grant TRIGGER on table public.courier_settlements to anon;
grant TRUNCATE on table public.courier_settlements to anon;
grant UPDATE on table public.courier_settlements to anon;
grant DELETE on table public.courier_settlements to authenticated;
grant INSERT on table public.courier_settlements to authenticated;
grant REFERENCES on table public.courier_settlements to authenticated;
grant SELECT on table public.courier_settlements to authenticated;
grant TRIGGER on table public.courier_settlements to authenticated;
grant TRUNCATE on table public.courier_settlements to authenticated;
grant UPDATE on table public.courier_settlements to authenticated;
grant DELETE on table public.courier_settlements to service_role;
grant INSERT on table public.courier_settlements to service_role;
grant REFERENCES on table public.courier_settlements to service_role;
grant SELECT on table public.courier_settlements to service_role;
grant TRIGGER on table public.courier_settlements to service_role;
grant TRUNCATE on table public.courier_settlements to service_role;
grant UPDATE on table public.courier_settlements to service_role;
grant DELETE on table public.custom_pages to anon;
grant INSERT on table public.custom_pages to anon;
grant REFERENCES on table public.custom_pages to anon;
grant SELECT on table public.custom_pages to anon;
grant TRIGGER on table public.custom_pages to anon;
grant TRUNCATE on table public.custom_pages to anon;
grant UPDATE on table public.custom_pages to anon;
grant DELETE on table public.custom_pages to authenticated;
grant INSERT on table public.custom_pages to authenticated;
grant REFERENCES on table public.custom_pages to authenticated;
grant SELECT on table public.custom_pages to authenticated;
grant TRIGGER on table public.custom_pages to authenticated;
grant TRUNCATE on table public.custom_pages to authenticated;
grant UPDATE on table public.custom_pages to authenticated;
grant DELETE on table public.custom_pages to service_role;
grant INSERT on table public.custom_pages to service_role;
grant REFERENCES on table public.custom_pages to service_role;
grant SELECT on table public.custom_pages to service_role;
grant TRIGGER on table public.custom_pages to service_role;
grant TRUNCATE on table public.custom_pages to service_role;
grant UPDATE on table public.custom_pages to service_role;
grant DELETE on table public.customer_imports to authenticated;
grant INSERT on table public.customer_imports to authenticated;
grant REFERENCES on table public.customer_imports to authenticated;
grant SELECT on table public.customer_imports to authenticated;
grant TRIGGER on table public.customer_imports to authenticated;
grant TRUNCATE on table public.customer_imports to authenticated;
grant UPDATE on table public.customer_imports to authenticated;
grant DELETE on table public.customer_imports to service_role;
grant INSERT on table public.customer_imports to service_role;
grant REFERENCES on table public.customer_imports to service_role;
grant SELECT on table public.customer_imports to service_role;
grant TRIGGER on table public.customer_imports to service_role;
grant TRUNCATE on table public.customer_imports to service_role;
grant UPDATE on table public.customer_imports to service_role;
grant DELETE on table public.customer_segment_members to authenticated;
grant INSERT on table public.customer_segment_members to authenticated;
grant REFERENCES on table public.customer_segment_members to authenticated;
grant SELECT on table public.customer_segment_members to authenticated;
grant TRIGGER on table public.customer_segment_members to authenticated;
grant TRUNCATE on table public.customer_segment_members to authenticated;
grant UPDATE on table public.customer_segment_members to authenticated;
grant DELETE on table public.customer_segment_members to service_role;
grant INSERT on table public.customer_segment_members to service_role;
grant REFERENCES on table public.customer_segment_members to service_role;
grant SELECT on table public.customer_segment_members to service_role;
grant TRIGGER on table public.customer_segment_members to service_role;
grant TRUNCATE on table public.customer_segment_members to service_role;
grant UPDATE on table public.customer_segment_members to service_role;
grant DELETE on table public.customer_segments to authenticated;
grant INSERT on table public.customer_segments to authenticated;
grant REFERENCES on table public.customer_segments to authenticated;
grant SELECT on table public.customer_segments to authenticated;
grant TRIGGER on table public.customer_segments to authenticated;
grant TRUNCATE on table public.customer_segments to authenticated;
grant UPDATE on table public.customer_segments to authenticated;
grant DELETE on table public.customer_segments to service_role;
grant INSERT on table public.customer_segments to service_role;
grant REFERENCES on table public.customer_segments to service_role;
grant SELECT on table public.customer_segments to service_role;
grant TRIGGER on table public.customer_segments to service_role;
grant TRUNCATE on table public.customer_segments to service_role;
grant UPDATE on table public.customer_segments to service_role;
grant DELETE on table public.customers to anon;
grant INSERT on table public.customers to anon;
grant REFERENCES on table public.customers to anon;
grant SELECT on table public.customers to anon;
grant TRIGGER on table public.customers to anon;
grant TRUNCATE on table public.customers to anon;
grant UPDATE on table public.customers to anon;
grant DELETE on table public.customers to authenticated;
grant INSERT on table public.customers to authenticated;
grant REFERENCES on table public.customers to authenticated;
grant SELECT on table public.customers to authenticated;
grant TRIGGER on table public.customers to authenticated;
grant TRUNCATE on table public.customers to authenticated;
grant UPDATE on table public.customers to authenticated;
grant DELETE on table public.customers to service_role;
grant INSERT on table public.customers to service_role;
grant REFERENCES on table public.customers to service_role;
grant SELECT on table public.customers to service_role;
grant TRIGGER on table public.customers to service_role;
grant TRUNCATE on table public.customers to service_role;
grant UPDATE on table public.customers to service_role;
grant DELETE on table public.dhl_etichete to service_role;
grant INSERT on table public.dhl_etichete to service_role;
grant REFERENCES on table public.dhl_etichete to service_role;
grant SELECT on table public.dhl_etichete to service_role;
grant TRIGGER on table public.dhl_etichete to service_role;
grant TRUNCATE on table public.dhl_etichete to service_role;
grant UPDATE on table public.dhl_etichete to service_role;
grant SELECT on table public.discount_customer_uses to authenticated;
grant DELETE on table public.discount_customer_uses to service_role;
grant INSERT on table public.discount_customer_uses to service_role;
grant REFERENCES on table public.discount_customer_uses to service_role;
grant SELECT on table public.discount_customer_uses to service_role;
grant TRIGGER on table public.discount_customer_uses to service_role;
grant TRUNCATE on table public.discount_customer_uses to service_role;
grant UPDATE on table public.discount_customer_uses to service_role;
grant DELETE on table public.discounts to anon;
grant INSERT on table public.discounts to anon;
grant REFERENCES on table public.discounts to anon;
grant SELECT on table public.discounts to anon;
grant TRIGGER on table public.discounts to anon;
grant TRUNCATE on table public.discounts to anon;
grant UPDATE on table public.discounts to anon;
grant DELETE on table public.discounts to authenticated;
grant INSERT on table public.discounts to authenticated;
grant REFERENCES on table public.discounts to authenticated;
grant SELECT on table public.discounts to authenticated;
grant TRIGGER on table public.discounts to authenticated;
grant TRUNCATE on table public.discounts to authenticated;
grant UPDATE on table public.discounts to authenticated;
grant DELETE on table public.discounts to service_role;
grant INSERT on table public.discounts to service_role;
grant REFERENCES on table public.discounts to service_role;
grant SELECT on table public.discounts to service_role;
grant TRIGGER on table public.discounts to service_role;
grant TRUNCATE on table public.discounts to service_role;
grant UPDATE on table public.discounts to service_role;
grant DELETE on table public.domain_orders to anon;
grant REFERENCES on table public.domain_orders to anon;
grant TRIGGER on table public.domain_orders to anon;
grant TRUNCATE on table public.domain_orders to anon;
grant UPDATE on table public.domain_orders to anon;
grant DELETE on table public.domain_orders to authenticated;
grant REFERENCES on table public.domain_orders to authenticated;
grant SELECT on table public.domain_orders to authenticated;
grant TRIGGER on table public.domain_orders to authenticated;
grant TRUNCATE on table public.domain_orders to authenticated;
grant UPDATE on table public.domain_orders to authenticated;
grant DELETE on table public.domain_orders to service_role;
grant INSERT on table public.domain_orders to service_role;
grant REFERENCES on table public.domain_orders to service_role;
grant SELECT on table public.domain_orders to service_role;
grant TRIGGER on table public.domain_orders to service_role;
grant TRUNCATE on table public.domain_orders to service_role;
grant UPDATE on table public.domain_orders to service_role;
grant DELETE on table public.domains to anon;
grant INSERT on table public.domains to anon;
grant REFERENCES on table public.domains to anon;
grant TRIGGER on table public.domains to anon;
grant TRUNCATE on table public.domains to anon;
grant UPDATE on table public.domains to anon;
grant DELETE on table public.domains to authenticated;
grant INSERT on table public.domains to authenticated;
grant REFERENCES on table public.domains to authenticated;
grant SELECT on table public.domains to authenticated;
grant TRIGGER on table public.domains to authenticated;
grant TRUNCATE on table public.domains to authenticated;
grant UPDATE on table public.domains to authenticated;
grant DELETE on table public.domains to service_role;
grant INSERT on table public.domains to service_role;
grant REFERENCES on table public.domains to service_role;
grant SELECT on table public.domains to service_role;
grant TRIGGER on table public.domains to service_role;
grant TRUNCATE on table public.domains to service_role;
grant UPDATE on table public.domains to service_role;
grant SELECT on table public.easysales_caracteristici to anon;
grant SELECT on table public.easysales_caracteristici to authenticated;
grant DELETE on table public.easysales_caracteristici to service_role;
grant INSERT on table public.easysales_caracteristici to service_role;
grant REFERENCES on table public.easysales_caracteristici to service_role;
grant SELECT on table public.easysales_caracteristici to service_role;
grant TRIGGER on table public.easysales_caracteristici to service_role;
grant TRUNCATE on table public.easysales_caracteristici to service_role;
grant UPDATE on table public.easysales_caracteristici to service_role;
grant SELECT on table public.easysales_categorii to anon;
grant SELECT on table public.easysales_categorii to authenticated;
grant DELETE on table public.easysales_categorii to service_role;
grant INSERT on table public.easysales_categorii to service_role;
grant REFERENCES on table public.easysales_categorii to service_role;
grant SELECT on table public.easysales_categorii to service_role;
grant TRIGGER on table public.easysales_categorii to service_role;
grant TRUNCATE on table public.easysales_categorii to service_role;
grant UPDATE on table public.easysales_categorii to service_role;
grant SELECT on table public.easysales_comenzi to anon;
grant SELECT on table public.easysales_comenzi to authenticated;
grant DELETE on table public.easysales_comenzi to service_role;
grant INSERT on table public.easysales_comenzi to service_role;
grant REFERENCES on table public.easysales_comenzi to service_role;
grant SELECT on table public.easysales_comenzi to service_role;
grant TRIGGER on table public.easysales_comenzi to service_role;
grant TRUNCATE on table public.easysales_comenzi to service_role;
grant UPDATE on table public.easysales_comenzi to service_role;
grant SELECT on table public.easysales_joburi to anon;
grant SELECT on table public.easysales_joburi to authenticated;
grant DELETE on table public.easysales_joburi to service_role;
grant INSERT on table public.easysales_joburi to service_role;
grant REFERENCES on table public.easysales_joburi to service_role;
grant SELECT on table public.easysales_joburi to service_role;
grant TRIGGER on table public.easysales_joburi to service_role;
grant TRUNCATE on table public.easysales_joburi to service_role;
grant UPDATE on table public.easysales_joburi to service_role;
grant SELECT on table public.easysales_produse to anon;
grant SELECT on table public.easysales_produse to authenticated;
grant DELETE on table public.easysales_produse to service_role;
grant INSERT on table public.easysales_produse to service_role;
grant REFERENCES on table public.easysales_produse to service_role;
grant SELECT on table public.easysales_produse to service_role;
grant TRIGGER on table public.easysales_produse to service_role;
grant TRUNCATE on table public.easysales_produse to service_role;
grant UPDATE on table public.easysales_produse to service_role;
grant SELECT on table public.easysales_request_log to anon;
grant SELECT on table public.easysales_request_log to authenticated;
grant DELETE on table public.easysales_request_log to service_role;
grant INSERT on table public.easysales_request_log to service_role;
grant REFERENCES on table public.easysales_request_log to service_role;
grant SELECT on table public.easysales_request_log to service_role;
grant TRIGGER on table public.easysales_request_log to service_role;
grant TRUNCATE on table public.easysales_request_log to service_role;
grant UPDATE on table public.easysales_request_log to service_role;
grant SELECT on table public.easysales_sync_queue to anon;
grant SELECT on table public.easysales_sync_queue to authenticated;
grant DELETE on table public.easysales_sync_queue to service_role;
grant INSERT on table public.easysales_sync_queue to service_role;
grant REFERENCES on table public.easysales_sync_queue to service_role;
grant SELECT on table public.easysales_sync_queue to service_role;
grant TRIGGER on table public.easysales_sync_queue to service_role;
grant TRUNCATE on table public.easysales_sync_queue to service_role;
grant UPDATE on table public.easysales_sync_queue to service_role;
grant SELECT on table public.easysales_webhook_inbox to anon;
grant SELECT on table public.easysales_webhook_inbox to authenticated;
grant DELETE on table public.easysales_webhook_inbox to service_role;
grant INSERT on table public.easysales_webhook_inbox to service_role;
grant REFERENCES on table public.easysales_webhook_inbox to service_role;
grant SELECT on table public.easysales_webhook_inbox to service_role;
grant TRIGGER on table public.easysales_webhook_inbox to service_role;
grant TRUNCATE on table public.easysales_webhook_inbox to service_role;
grant UPDATE on table public.easysales_webhook_inbox to service_role;
grant DELETE on table public.edinio_consimtamant_retras to service_role;
grant INSERT on table public.edinio_consimtamant_retras to service_role;
grant REFERENCES on table public.edinio_consimtamant_retras to service_role;
grant SELECT on table public.edinio_consimtamant_retras to service_role;
grant TRIGGER on table public.edinio_consimtamant_retras to service_role;
grant TRUNCATE on table public.edinio_consimtamant_retras to service_role;
grant UPDATE on table public.edinio_consimtamant_retras to service_role;
grant DELETE on table public.edinio_conversion_outbox to service_role;
grant INSERT on table public.edinio_conversion_outbox to service_role;
grant REFERENCES on table public.edinio_conversion_outbox to service_role;
grant SELECT on table public.edinio_conversion_outbox to service_role;
grant TRIGGER on table public.edinio_conversion_outbox to service_role;
grant TRUNCATE on table public.edinio_conversion_outbox to service_role;
grant UPDATE on table public.edinio_conversion_outbox to service_role;
grant DELETE on table public.emag_awb to anon;
grant INSERT on table public.emag_awb to anon;
grant REFERENCES on table public.emag_awb to anon;
grant SELECT on table public.emag_awb to anon;
grant TRIGGER on table public.emag_awb to anon;
grant TRUNCATE on table public.emag_awb to anon;
grant UPDATE on table public.emag_awb to anon;
grant DELETE on table public.emag_awb to authenticated;
grant INSERT on table public.emag_awb to authenticated;
grant REFERENCES on table public.emag_awb to authenticated;
grant SELECT on table public.emag_awb to authenticated;
grant TRIGGER on table public.emag_awb to authenticated;
grant TRUNCATE on table public.emag_awb to authenticated;
grant UPDATE on table public.emag_awb to authenticated;
grant DELETE on table public.emag_awb to service_role;
grant INSERT on table public.emag_awb to service_role;
grant REFERENCES on table public.emag_awb to service_role;
grant SELECT on table public.emag_awb to service_role;
grant TRIGGER on table public.emag_awb to service_role;
grant TRUNCATE on table public.emag_awb to service_role;
grant UPDATE on table public.emag_awb to service_role;
grant DELETE on table public.emag_nomenclatoare to anon;
grant INSERT on table public.emag_nomenclatoare to anon;
grant REFERENCES on table public.emag_nomenclatoare to anon;
grant SELECT on table public.emag_nomenclatoare to anon;
grant TRIGGER on table public.emag_nomenclatoare to anon;
grant TRUNCATE on table public.emag_nomenclatoare to anon;
grant UPDATE on table public.emag_nomenclatoare to anon;
grant DELETE on table public.emag_nomenclatoare to authenticated;
grant INSERT on table public.emag_nomenclatoare to authenticated;
grant REFERENCES on table public.emag_nomenclatoare to authenticated;
grant SELECT on table public.emag_nomenclatoare to authenticated;
grant TRIGGER on table public.emag_nomenclatoare to authenticated;
grant TRUNCATE on table public.emag_nomenclatoare to authenticated;
grant UPDATE on table public.emag_nomenclatoare to authenticated;
grant DELETE on table public.emag_nomenclatoare to service_role;
grant INSERT on table public.emag_nomenclatoare to service_role;
grant REFERENCES on table public.emag_nomenclatoare to service_role;
grant SELECT on table public.emag_nomenclatoare to service_role;
grant TRIGGER on table public.emag_nomenclatoare to service_role;
grant TRUNCATE on table public.emag_nomenclatoare to service_role;
grant UPDATE on table public.emag_nomenclatoare to service_role;
grant DELETE on table public.emag_offers to anon;
grant INSERT on table public.emag_offers to anon;
grant REFERENCES on table public.emag_offers to anon;
grant SELECT on table public.emag_offers to anon;
grant TRIGGER on table public.emag_offers to anon;
grant TRUNCATE on table public.emag_offers to anon;
grant UPDATE on table public.emag_offers to anon;
grant DELETE on table public.emag_offers to authenticated;
grant INSERT on table public.emag_offers to authenticated;
grant REFERENCES on table public.emag_offers to authenticated;
grant SELECT on table public.emag_offers to authenticated;
grant TRIGGER on table public.emag_offers to authenticated;
grant TRUNCATE on table public.emag_offers to authenticated;
grant UPDATE on table public.emag_offers to authenticated;
grant DELETE on table public.emag_offers to service_role;
grant INSERT on table public.emag_offers to service_role;
grant REFERENCES on table public.emag_offers to service_role;
grant SELECT on table public.emag_offers to service_role;
grant TRIGGER on table public.emag_offers to service_role;
grant TRUNCATE on table public.emag_offers to service_role;
grant UPDATE on table public.emag_offers to service_role;
grant DELETE on table public.emag_orders to anon;
grant INSERT on table public.emag_orders to anon;
grant REFERENCES on table public.emag_orders to anon;
grant SELECT on table public.emag_orders to anon;
grant TRIGGER on table public.emag_orders to anon;
grant TRUNCATE on table public.emag_orders to anon;
grant UPDATE on table public.emag_orders to anon;
grant DELETE on table public.emag_orders to authenticated;
grant INSERT on table public.emag_orders to authenticated;
grant REFERENCES on table public.emag_orders to authenticated;
grant SELECT on table public.emag_orders to authenticated;
grant TRIGGER on table public.emag_orders to authenticated;
grant TRUNCATE on table public.emag_orders to authenticated;
grant UPDATE on table public.emag_orders to authenticated;
grant DELETE on table public.emag_orders to service_role;
grant INSERT on table public.emag_orders to service_role;
grant REFERENCES on table public.emag_orders to service_role;
grant SELECT on table public.emag_orders to service_role;
grant TRIGGER on table public.emag_orders to service_role;
grant TRUNCATE on table public.emag_orders to service_role;
grant UPDATE on table public.emag_orders to service_role;
grant SELECT on table public.emag_request_log to anon;
grant SELECT on table public.emag_request_log to authenticated;
grant DELETE on table public.emag_request_log to service_role;
grant INSERT on table public.emag_request_log to service_role;
grant REFERENCES on table public.emag_request_log to service_role;
grant SELECT on table public.emag_request_log to service_role;
grant TRIGGER on table public.emag_request_log to service_role;
grant TRUNCATE on table public.emag_request_log to service_role;
grant UPDATE on table public.emag_request_log to service_role;
grant DELETE on table public.emag_rma to anon;
grant INSERT on table public.emag_rma to anon;
grant REFERENCES on table public.emag_rma to anon;
grant SELECT on table public.emag_rma to anon;
grant TRIGGER on table public.emag_rma to anon;
grant TRUNCATE on table public.emag_rma to anon;
grant UPDATE on table public.emag_rma to anon;
grant DELETE on table public.emag_rma to authenticated;
grant INSERT on table public.emag_rma to authenticated;
grant REFERENCES on table public.emag_rma to authenticated;
grant SELECT on table public.emag_rma to authenticated;
grant TRIGGER on table public.emag_rma to authenticated;
grant TRUNCATE on table public.emag_rma to authenticated;
grant UPDATE on table public.emag_rma to authenticated;
grant DELETE on table public.emag_rma to service_role;
grant INSERT on table public.emag_rma to service_role;
grant REFERENCES on table public.emag_rma to service_role;
grant SELECT on table public.emag_rma to service_role;
grant TRIGGER on table public.emag_rma to service_role;
grant TRUNCATE on table public.emag_rma to service_role;
grant UPDATE on table public.emag_rma to service_role;
grant DELETE on table public.emag_sync_queue to anon;
grant INSERT on table public.emag_sync_queue to anon;
grant REFERENCES on table public.emag_sync_queue to anon;
grant SELECT on table public.emag_sync_queue to anon;
grant TRIGGER on table public.emag_sync_queue to anon;
grant TRUNCATE on table public.emag_sync_queue to anon;
grant UPDATE on table public.emag_sync_queue to anon;
grant DELETE on table public.emag_sync_queue to authenticated;
grant INSERT on table public.emag_sync_queue to authenticated;
grant REFERENCES on table public.emag_sync_queue to authenticated;
grant SELECT on table public.emag_sync_queue to authenticated;
grant TRIGGER on table public.emag_sync_queue to authenticated;
grant TRUNCATE on table public.emag_sync_queue to authenticated;
grant UPDATE on table public.emag_sync_queue to authenticated;
grant DELETE on table public.emag_sync_queue to service_role;
grant INSERT on table public.emag_sync_queue to service_role;
grant REFERENCES on table public.emag_sync_queue to service_role;
grant SELECT on table public.emag_sync_queue to service_role;
grant TRIGGER on table public.emag_sync_queue to service_role;
grant TRUNCATE on table public.emag_sync_queue to service_role;
grant UPDATE on table public.emag_sync_queue to service_role;
grant DELETE on table public.email_automations to anon;
grant INSERT on table public.email_automations to anon;
grant REFERENCES on table public.email_automations to anon;
grant TRIGGER on table public.email_automations to anon;
grant TRUNCATE on table public.email_automations to anon;
grant UPDATE on table public.email_automations to anon;
grant DELETE on table public.email_automations to authenticated;
grant INSERT on table public.email_automations to authenticated;
grant REFERENCES on table public.email_automations to authenticated;
grant SELECT on table public.email_automations to authenticated;
grant TRIGGER on table public.email_automations to authenticated;
grant TRUNCATE on table public.email_automations to authenticated;
grant UPDATE on table public.email_automations to authenticated;
grant DELETE on table public.email_automations to service_role;
grant INSERT on table public.email_automations to service_role;
grant REFERENCES on table public.email_automations to service_role;
grant SELECT on table public.email_automations to service_role;
grant TRIGGER on table public.email_automations to service_role;
grant TRUNCATE on table public.email_automations to service_role;
grant UPDATE on table public.email_automations to service_role;
grant DELETE on table public.email_marketing_coada to anon;
grant INSERT on table public.email_marketing_coada to anon;
grant REFERENCES on table public.email_marketing_coada to anon;
grant SELECT on table public.email_marketing_coada to anon;
grant TRIGGER on table public.email_marketing_coada to anon;
grant TRUNCATE on table public.email_marketing_coada to anon;
grant UPDATE on table public.email_marketing_coada to anon;
grant DELETE on table public.email_marketing_coada to authenticated;
grant INSERT on table public.email_marketing_coada to authenticated;
grant REFERENCES on table public.email_marketing_coada to authenticated;
grant SELECT on table public.email_marketing_coada to authenticated;
grant TRIGGER on table public.email_marketing_coada to authenticated;
grant TRUNCATE on table public.email_marketing_coada to authenticated;
grant UPDATE on table public.email_marketing_coada to authenticated;
grant DELETE on table public.email_marketing_coada to service_role;
grant INSERT on table public.email_marketing_coada to service_role;
grant REFERENCES on table public.email_marketing_coada to service_role;
grant SELECT on table public.email_marketing_coada to service_role;
grant TRIGGER on table public.email_marketing_coada to service_role;
grant TRUNCATE on table public.email_marketing_coada to service_role;
grant UPDATE on table public.email_marketing_coada to service_role;
grant DELETE on table public.error_logs to anon;
grant REFERENCES on table public.error_logs to anon;
grant SELECT on table public.error_logs to anon;
grant TRIGGER on table public.error_logs to anon;
grant TRUNCATE on table public.error_logs to anon;
grant UPDATE on table public.error_logs to anon;
grant DELETE on table public.error_logs to authenticated;
grant REFERENCES on table public.error_logs to authenticated;
grant SELECT on table public.error_logs to authenticated;
grant TRIGGER on table public.error_logs to authenticated;
grant TRUNCATE on table public.error_logs to authenticated;
grant UPDATE on table public.error_logs to authenticated;
grant DELETE on table public.error_logs to service_role;
grant INSERT on table public.error_logs to service_role;
grant REFERENCES on table public.error_logs to service_role;
grant SELECT on table public.error_logs to service_role;
grant TRIGGER on table public.error_logs to service_role;
grant TRUNCATE on table public.error_logs to service_role;
grant UPDATE on table public.error_logs to service_role;
grant DELETE on table public.fedex_etichete to service_role;
grant INSERT on table public.fedex_etichete to service_role;
grant REFERENCES on table public.fedex_etichete to service_role;
grant SELECT on table public.fedex_etichete to service_role;
grant TRIGGER on table public.fedex_etichete to service_role;
grant TRUNCATE on table public.fedex_etichete to service_role;
grant UPDATE on table public.fedex_etichete to service_role;
grant DELETE on table public.forms to anon;
grant INSERT on table public.forms to anon;
grant REFERENCES on table public.forms to anon;
grant SELECT on table public.forms to anon;
grant TRIGGER on table public.forms to anon;
grant TRUNCATE on table public.forms to anon;
grant UPDATE on table public.forms to anon;
grant DELETE on table public.forms to authenticated;
grant INSERT on table public.forms to authenticated;
grant REFERENCES on table public.forms to authenticated;
grant SELECT on table public.forms to authenticated;
grant TRIGGER on table public.forms to authenticated;
grant TRUNCATE on table public.forms to authenticated;
grant UPDATE on table public.forms to authenticated;
grant DELETE on table public.forms to service_role;
grant INSERT on table public.forms to service_role;
grant REFERENCES on table public.forms to service_role;
grant SELECT on table public.forms to service_role;
grant TRIGGER on table public.forms to service_role;
grant TRUNCATE on table public.forms to service_role;
grant UPDATE on table public.forms to service_role;
grant DELETE on table public.ga4_comenzi_raportate to anon;
grant INSERT on table public.ga4_comenzi_raportate to anon;
grant REFERENCES on table public.ga4_comenzi_raportate to anon;
grant SELECT on table public.ga4_comenzi_raportate to anon;
grant TRIGGER on table public.ga4_comenzi_raportate to anon;
grant TRUNCATE on table public.ga4_comenzi_raportate to anon;
grant UPDATE on table public.ga4_comenzi_raportate to anon;
grant DELETE on table public.ga4_comenzi_raportate to authenticated;
grant INSERT on table public.ga4_comenzi_raportate to authenticated;
grant REFERENCES on table public.ga4_comenzi_raportate to authenticated;
grant SELECT on table public.ga4_comenzi_raportate to authenticated;
grant TRIGGER on table public.ga4_comenzi_raportate to authenticated;
grant TRUNCATE on table public.ga4_comenzi_raportate to authenticated;
grant UPDATE on table public.ga4_comenzi_raportate to authenticated;
grant DELETE on table public.ga4_comenzi_raportate to service_role;
grant INSERT on table public.ga4_comenzi_raportate to service_role;
grant REFERENCES on table public.ga4_comenzi_raportate to service_role;
grant SELECT on table public.ga4_comenzi_raportate to service_role;
grant TRIGGER on table public.ga4_comenzi_raportate to service_role;
grant TRUNCATE on table public.ga4_comenzi_raportate to service_role;
grant UPDATE on table public.ga4_comenzi_raportate to service_role;
grant DELETE on table public.gmc_products to anon;
grant INSERT on table public.gmc_products to anon;
grant REFERENCES on table public.gmc_products to anon;
grant TRIGGER on table public.gmc_products to anon;
grant TRUNCATE on table public.gmc_products to anon;
grant UPDATE on table public.gmc_products to anon;
grant DELETE on table public.gmc_products to authenticated;
grant INSERT on table public.gmc_products to authenticated;
grant REFERENCES on table public.gmc_products to authenticated;
grant SELECT on table public.gmc_products to authenticated;
grant TRIGGER on table public.gmc_products to authenticated;
grant TRUNCATE on table public.gmc_products to authenticated;
grant UPDATE on table public.gmc_products to authenticated;
grant DELETE on table public.gmc_products to service_role;
grant INSERT on table public.gmc_products to service_role;
grant REFERENCES on table public.gmc_products to service_role;
grant SELECT on table public.gmc_products to service_role;
grant TRIGGER on table public.gmc_products to service_role;
grant TRUNCATE on table public.gmc_products to service_role;
grant UPDATE on table public.gmc_products to service_role;
grant DELETE on table public.gmc_sync_queue to anon;
grant INSERT on table public.gmc_sync_queue to anon;
grant REFERENCES on table public.gmc_sync_queue to anon;
grant TRIGGER on table public.gmc_sync_queue to anon;
grant TRUNCATE on table public.gmc_sync_queue to anon;
grant UPDATE on table public.gmc_sync_queue to anon;
grant DELETE on table public.gmc_sync_queue to authenticated;
grant INSERT on table public.gmc_sync_queue to authenticated;
grant REFERENCES on table public.gmc_sync_queue to authenticated;
grant SELECT on table public.gmc_sync_queue to authenticated;
grant TRIGGER on table public.gmc_sync_queue to authenticated;
grant TRUNCATE on table public.gmc_sync_queue to authenticated;
grant UPDATE on table public.gmc_sync_queue to authenticated;
grant DELETE on table public.gmc_sync_queue to service_role;
grant INSERT on table public.gmc_sync_queue to service_role;
grant REFERENCES on table public.gmc_sync_queue to service_role;
grant SELECT on table public.gmc_sync_queue to service_role;
grant TRIGGER on table public.gmc_sync_queue to service_role;
grant TRUNCATE on table public.gmc_sync_queue to service_role;
grant UPDATE on table public.gmc_sync_queue to service_role;
grant DELETE on table public.hontrio_coduri to anon;
grant INSERT on table public.hontrio_coduri to anon;
grant REFERENCES on table public.hontrio_coduri to anon;
grant SELECT on table public.hontrio_coduri to anon;
grant TRIGGER on table public.hontrio_coduri to anon;
grant TRUNCATE on table public.hontrio_coduri to anon;
grant UPDATE on table public.hontrio_coduri to anon;
grant DELETE on table public.hontrio_coduri to authenticated;
grant INSERT on table public.hontrio_coduri to authenticated;
grant REFERENCES on table public.hontrio_coduri to authenticated;
grant SELECT on table public.hontrio_coduri to authenticated;
grant TRIGGER on table public.hontrio_coduri to authenticated;
grant TRUNCATE on table public.hontrio_coduri to authenticated;
grant UPDATE on table public.hontrio_coduri to authenticated;
grant DELETE on table public.hontrio_coduri to service_role;
grant INSERT on table public.hontrio_coduri to service_role;
grant REFERENCES on table public.hontrio_coduri to service_role;
grant SELECT on table public.hontrio_coduri to service_role;
grant TRIGGER on table public.hontrio_coduri to service_role;
grant TRUNCATE on table public.hontrio_coduri to service_role;
grant UPDATE on table public.hontrio_coduri to service_role;
grant DELETE on table public.hontrio_conexiuni to anon;
grant INSERT on table public.hontrio_conexiuni to anon;
grant REFERENCES on table public.hontrio_conexiuni to anon;
grant SELECT on table public.hontrio_conexiuni to anon;
grant TRIGGER on table public.hontrio_conexiuni to anon;
grant TRUNCATE on table public.hontrio_conexiuni to anon;
grant UPDATE on table public.hontrio_conexiuni to anon;
grant DELETE on table public.hontrio_conexiuni to authenticated;
grant INSERT on table public.hontrio_conexiuni to authenticated;
grant REFERENCES on table public.hontrio_conexiuni to authenticated;
grant SELECT on table public.hontrio_conexiuni to authenticated;
grant TRIGGER on table public.hontrio_conexiuni to authenticated;
grant TRUNCATE on table public.hontrio_conexiuni to authenticated;
grant UPDATE on table public.hontrio_conexiuni to authenticated;
grant DELETE on table public.hontrio_conexiuni to service_role;
grant INSERT on table public.hontrio_conexiuni to service_role;
grant REFERENCES on table public.hontrio_conexiuni to service_role;
grant SELECT on table public.hontrio_conexiuni to service_role;
grant TRIGGER on table public.hontrio_conexiuni to service_role;
grant TRUNCATE on table public.hontrio_conexiuni to service_role;
grant UPDATE on table public.hontrio_conexiuni to service_role;
grant DELETE on table public.indexnow_trimise to service_role;
grant INSERT on table public.indexnow_trimise to service_role;
grant REFERENCES on table public.indexnow_trimise to service_role;
grant SELECT on table public.indexnow_trimise to service_role;
grant TRIGGER on table public.indexnow_trimise to service_role;
grant TRUNCATE on table public.indexnow_trimise to service_role;
grant UPDATE on table public.indexnow_trimise to service_role;
grant DELETE on table public.intentii_publicare to anon;
grant INSERT on table public.intentii_publicare to anon;
grant REFERENCES on table public.intentii_publicare to anon;
grant SELECT on table public.intentii_publicare to anon;
grant TRIGGER on table public.intentii_publicare to anon;
grant TRUNCATE on table public.intentii_publicare to anon;
grant UPDATE on table public.intentii_publicare to anon;
grant DELETE on table public.intentii_publicare to authenticated;
grant INSERT on table public.intentii_publicare to authenticated;
grant REFERENCES on table public.intentii_publicare to authenticated;
grant SELECT on table public.intentii_publicare to authenticated;
grant TRIGGER on table public.intentii_publicare to authenticated;
grant TRUNCATE on table public.intentii_publicare to authenticated;
grant UPDATE on table public.intentii_publicare to authenticated;
grant DELETE on table public.intentii_publicare to service_role;
grant INSERT on table public.intentii_publicare to service_role;
grant REFERENCES on table public.intentii_publicare to service_role;
grant SELECT on table public.intentii_publicare to service_role;
grant TRIGGER on table public.intentii_publicare to service_role;
grant TRUNCATE on table public.intentii_publicare to service_role;
grant UPDATE on table public.intentii_publicare to service_role;
grant DELETE on table public.invoices to anon;
grant INSERT on table public.invoices to anon;
grant REFERENCES on table public.invoices to anon;
grant TRIGGER on table public.invoices to anon;
grant TRUNCATE on table public.invoices to anon;
grant UPDATE on table public.invoices to anon;
grant DELETE on table public.invoices to authenticated;
grant INSERT on table public.invoices to authenticated;
grant REFERENCES on table public.invoices to authenticated;
grant SELECT on table public.invoices to authenticated;
grant TRIGGER on table public.invoices to authenticated;
grant TRUNCATE on table public.invoices to authenticated;
grant UPDATE on table public.invoices to authenticated;
grant DELETE on table public.invoices to service_role;
grant INSERT on table public.invoices to service_role;
grant REFERENCES on table public.invoices to service_role;
grant SELECT on table public.invoices to service_role;
grant TRIGGER on table public.invoices to service_role;
grant TRUNCATE on table public.invoices to service_role;
grant UPDATE on table public.invoices to service_role;
grant DELETE on table public.mailchimp_suppressions to anon;
grant INSERT on table public.mailchimp_suppressions to anon;
grant REFERENCES on table public.mailchimp_suppressions to anon;
grant SELECT on table public.mailchimp_suppressions to anon;
grant TRIGGER on table public.mailchimp_suppressions to anon;
grant TRUNCATE on table public.mailchimp_suppressions to anon;
grant UPDATE on table public.mailchimp_suppressions to anon;
grant DELETE on table public.mailchimp_suppressions to authenticated;
grant INSERT on table public.mailchimp_suppressions to authenticated;
grant REFERENCES on table public.mailchimp_suppressions to authenticated;
grant SELECT on table public.mailchimp_suppressions to authenticated;
grant TRIGGER on table public.mailchimp_suppressions to authenticated;
grant TRUNCATE on table public.mailchimp_suppressions to authenticated;
grant UPDATE on table public.mailchimp_suppressions to authenticated;
grant DELETE on table public.mailchimp_suppressions to service_role;
grant INSERT on table public.mailchimp_suppressions to service_role;
grant REFERENCES on table public.mailchimp_suppressions to service_role;
grant SELECT on table public.mailchimp_suppressions to service_role;
grant TRIGGER on table public.mailchimp_suppressions to service_role;
grant TRUNCATE on table public.mailchimp_suppressions to service_role;
grant UPDATE on table public.mailchimp_suppressions to service_role;
grant DELETE on table public.media_library to anon;
grant INSERT on table public.media_library to anon;
grant REFERENCES on table public.media_library to anon;
grant TRIGGER on table public.media_library to anon;
grant TRUNCATE on table public.media_library to anon;
grant UPDATE on table public.media_library to anon;
grant DELETE on table public.media_library to authenticated;
grant INSERT on table public.media_library to authenticated;
grant REFERENCES on table public.media_library to authenticated;
grant SELECT on table public.media_library to authenticated;
grant TRIGGER on table public.media_library to authenticated;
grant TRUNCATE on table public.media_library to authenticated;
grant UPDATE on table public.media_library to authenticated;
grant DELETE on table public.media_library to service_role;
grant INSERT on table public.media_library to service_role;
grant REFERENCES on table public.media_library to service_role;
grant SELECT on table public.media_library to service_role;
grant TRIGGER on table public.media_library to service_role;
grant TRUNCATE on table public.media_library to service_role;
grant UPDATE on table public.media_library to service_role;
grant DELETE on table public.meta_comenzi_raportate to anon;
grant INSERT on table public.meta_comenzi_raportate to anon;
grant REFERENCES on table public.meta_comenzi_raportate to anon;
grant SELECT on table public.meta_comenzi_raportate to anon;
grant TRIGGER on table public.meta_comenzi_raportate to anon;
grant TRUNCATE on table public.meta_comenzi_raportate to anon;
grant UPDATE on table public.meta_comenzi_raportate to anon;
grant DELETE on table public.meta_comenzi_raportate to authenticated;
grant INSERT on table public.meta_comenzi_raportate to authenticated;
grant REFERENCES on table public.meta_comenzi_raportate to authenticated;
grant SELECT on table public.meta_comenzi_raportate to authenticated;
grant TRIGGER on table public.meta_comenzi_raportate to authenticated;
grant TRUNCATE on table public.meta_comenzi_raportate to authenticated;
grant UPDATE on table public.meta_comenzi_raportate to authenticated;
grant DELETE on table public.meta_comenzi_raportate to service_role;
grant INSERT on table public.meta_comenzi_raportate to service_role;
grant REFERENCES on table public.meta_comenzi_raportate to service_role;
grant SELECT on table public.meta_comenzi_raportate to service_role;
grant TRIGGER on table public.meta_comenzi_raportate to service_role;
grant TRUNCATE on table public.meta_comenzi_raportate to service_role;
grant UPDATE on table public.meta_comenzi_raportate to service_role;
grant DELETE on table public.netopia_stari to service_role;
grant INSERT on table public.netopia_stari to service_role;
grant REFERENCES on table public.netopia_stari to service_role;
grant SELECT on table public.netopia_stari to service_role;
grant TRIGGER on table public.netopia_stari to service_role;
grant TRUNCATE on table public.netopia_stari to service_role;
grant UPDATE on table public.netopia_stari to service_role;
grant DELETE on table public.notice_inbox to anon;
grant INSERT on table public.notice_inbox to anon;
grant REFERENCES on table public.notice_inbox to anon;
grant SELECT on table public.notice_inbox to anon;
grant TRIGGER on table public.notice_inbox to anon;
grant TRUNCATE on table public.notice_inbox to anon;
grant UPDATE on table public.notice_inbox to anon;
grant DELETE on table public.notice_inbox to authenticated;
grant INSERT on table public.notice_inbox to authenticated;
grant REFERENCES on table public.notice_inbox to authenticated;
grant SELECT on table public.notice_inbox to authenticated;
grant TRIGGER on table public.notice_inbox to authenticated;
grant TRUNCATE on table public.notice_inbox to authenticated;
grant UPDATE on table public.notice_inbox to authenticated;
grant DELETE on table public.notice_inbox to service_role;
grant INSERT on table public.notice_inbox to service_role;
grant REFERENCES on table public.notice_inbox to service_role;
grant SELECT on table public.notice_inbox to service_role;
grant TRIGGER on table public.notice_inbox to service_role;
grant TRUNCATE on table public.notice_inbox to service_role;
grant UPDATE on table public.notice_inbox to service_role;
grant DELETE on table public.notice_sms_log to anon;
grant INSERT on table public.notice_sms_log to anon;
grant REFERENCES on table public.notice_sms_log to anon;
grant SELECT on table public.notice_sms_log to anon;
grant TRIGGER on table public.notice_sms_log to anon;
grant TRUNCATE on table public.notice_sms_log to anon;
grant UPDATE on table public.notice_sms_log to anon;
grant DELETE on table public.notice_sms_log to authenticated;
grant INSERT on table public.notice_sms_log to authenticated;
grant REFERENCES on table public.notice_sms_log to authenticated;
grant SELECT on table public.notice_sms_log to authenticated;
grant TRIGGER on table public.notice_sms_log to authenticated;
grant TRUNCATE on table public.notice_sms_log to authenticated;
grant UPDATE on table public.notice_sms_log to authenticated;
grant DELETE on table public.notice_sms_log to service_role;
grant INSERT on table public.notice_sms_log to service_role;
grant REFERENCES on table public.notice_sms_log to service_role;
grant SELECT on table public.notice_sms_log to service_role;
grant TRIGGER on table public.notice_sms_log to service_role;
grant TRUNCATE on table public.notice_sms_log to service_role;
grant UPDATE on table public.notice_sms_log to service_role;
grant DELETE on table public.notifications to anon;
grant INSERT on table public.notifications to anon;
grant REFERENCES on table public.notifications to anon;
grant TRIGGER on table public.notifications to anon;
grant TRUNCATE on table public.notifications to anon;
grant UPDATE on table public.notifications to anon;
grant DELETE on table public.notifications to authenticated;
grant INSERT on table public.notifications to authenticated;
grant REFERENCES on table public.notifications to authenticated;
grant SELECT on table public.notifications to authenticated;
grant TRIGGER on table public.notifications to authenticated;
grant TRUNCATE on table public.notifications to authenticated;
grant UPDATE on table public.notifications to authenticated;
grant DELETE on table public.notifications to service_role;
grant INSERT on table public.notifications to service_role;
grant REFERENCES on table public.notifications to service_role;
grant SELECT on table public.notifications to service_role;
grant TRIGGER on table public.notifications to service_role;
grant TRUNCATE on table public.notifications to service_role;
grant UPDATE on table public.notifications to service_role;
grant DELETE on table public.offers to anon;
grant INSERT on table public.offers to anon;
grant REFERENCES on table public.offers to anon;
grant TRIGGER on table public.offers to anon;
grant TRUNCATE on table public.offers to anon;
grant UPDATE on table public.offers to anon;
grant DELETE on table public.offers to authenticated;
grant INSERT on table public.offers to authenticated;
grant REFERENCES on table public.offers to authenticated;
grant SELECT on table public.offers to authenticated;
grant TRIGGER on table public.offers to authenticated;
grant TRUNCATE on table public.offers to authenticated;
grant UPDATE on table public.offers to authenticated;
grant DELETE on table public.offers to service_role;
grant INSERT on table public.offers to service_role;
grant REFERENCES on table public.offers to service_role;
grant SELECT on table public.offers to service_role;
grant TRIGGER on table public.offers to service_role;
grant TRUNCATE on table public.offers to service_role;
grant UPDATE on table public.offers to service_role;
grant DELETE on table public.olx_adverts to anon;
grant INSERT on table public.olx_adverts to anon;
grant REFERENCES on table public.olx_adverts to anon;
grant SELECT on table public.olx_adverts to anon;
grant TRIGGER on table public.olx_adverts to anon;
grant TRUNCATE on table public.olx_adverts to anon;
grant UPDATE on table public.olx_adverts to anon;
grant DELETE on table public.olx_adverts to authenticated;
grant INSERT on table public.olx_adverts to authenticated;
grant REFERENCES on table public.olx_adverts to authenticated;
grant SELECT on table public.olx_adverts to authenticated;
grant TRIGGER on table public.olx_adverts to authenticated;
grant TRUNCATE on table public.olx_adverts to authenticated;
grant UPDATE on table public.olx_adverts to authenticated;
grant DELETE on table public.olx_adverts to service_role;
grant INSERT on table public.olx_adverts to service_role;
grant REFERENCES on table public.olx_adverts to service_role;
grant SELECT on table public.olx_adverts to service_role;
grant TRIGGER on table public.olx_adverts to service_role;
grant TRUNCATE on table public.olx_adverts to service_role;
grant UPDATE on table public.olx_adverts to service_role;
grant DELETE on table public.olx_statistici_zilnice to anon;
grant INSERT on table public.olx_statistici_zilnice to anon;
grant REFERENCES on table public.olx_statistici_zilnice to anon;
grant SELECT on table public.olx_statistici_zilnice to anon;
grant TRIGGER on table public.olx_statistici_zilnice to anon;
grant TRUNCATE on table public.olx_statistici_zilnice to anon;
grant UPDATE on table public.olx_statistici_zilnice to anon;
grant DELETE on table public.olx_statistici_zilnice to authenticated;
grant INSERT on table public.olx_statistici_zilnice to authenticated;
grant REFERENCES on table public.olx_statistici_zilnice to authenticated;
grant SELECT on table public.olx_statistici_zilnice to authenticated;
grant TRIGGER on table public.olx_statistici_zilnice to authenticated;
grant TRUNCATE on table public.olx_statistici_zilnice to authenticated;
grant UPDATE on table public.olx_statistici_zilnice to authenticated;
grant DELETE on table public.olx_statistici_zilnice to service_role;
grant INSERT on table public.olx_statistici_zilnice to service_role;
grant REFERENCES on table public.olx_statistici_zilnice to service_role;
grant SELECT on table public.olx_statistici_zilnice to service_role;
grant TRIGGER on table public.olx_statistici_zilnice to service_role;
grant TRUNCATE on table public.olx_statistici_zilnice to service_role;
grant UPDATE on table public.olx_statistici_zilnice to service_role;
grant DELETE on table public.olx_sync_queue to anon;
grant INSERT on table public.olx_sync_queue to anon;
grant REFERENCES on table public.olx_sync_queue to anon;
grant SELECT on table public.olx_sync_queue to anon;
grant TRIGGER on table public.olx_sync_queue to anon;
grant TRUNCATE on table public.olx_sync_queue to anon;
grant UPDATE on table public.olx_sync_queue to anon;
grant DELETE on table public.olx_sync_queue to authenticated;
grant INSERT on table public.olx_sync_queue to authenticated;
grant REFERENCES on table public.olx_sync_queue to authenticated;
grant SELECT on table public.olx_sync_queue to authenticated;
grant TRIGGER on table public.olx_sync_queue to authenticated;
grant TRUNCATE on table public.olx_sync_queue to authenticated;
grant UPDATE on table public.olx_sync_queue to authenticated;
grant DELETE on table public.olx_sync_queue to service_role;
grant INSERT on table public.olx_sync_queue to service_role;
grant REFERENCES on table public.olx_sync_queue to service_role;
grant SELECT on table public.olx_sync_queue to service_role;
grant TRIGGER on table public.olx_sync_queue to service_role;
grant TRUNCATE on table public.olx_sync_queue to service_role;
grant UPDATE on table public.olx_sync_queue to service_role;
grant DELETE on table public.operatii_externe to service_role;
grant INSERT on table public.operatii_externe to service_role;
grant REFERENCES on table public.operatii_externe to service_role;
grant SELECT on table public.operatii_externe to service_role;
grant TRIGGER on table public.operatii_externe to service_role;
grant TRUNCATE on table public.operatii_externe to service_role;
grant UPDATE on table public.operatii_externe to service_role;
grant DELETE on table public.orders to anon;
grant INSERT on table public.orders to anon;
grant REFERENCES on table public.orders to anon;
grant TRIGGER on table public.orders to anon;
grant TRUNCATE on table public.orders to anon;
grant UPDATE on table public.orders to anon;
grant DELETE on table public.orders to authenticated;
grant INSERT on table public.orders to authenticated;
grant REFERENCES on table public.orders to authenticated;
grant SELECT on table public.orders to authenticated;
grant TRIGGER on table public.orders to authenticated;
grant TRUNCATE on table public.orders to authenticated;
grant UPDATE on table public.orders to authenticated;
grant DELETE on table public.orders to service_role;
grant INSERT on table public.orders to service_role;
grant REFERENCES on table public.orders to service_role;
grant SELECT on table public.orders to service_role;
grant TRIGGER on table public.orders to service_role;
grant TRUNCATE on table public.orders to service_role;
grant UPDATE on table public.orders to service_role;
grant DELETE on table public.page_form_submissions to anon;
grant INSERT on table public.page_form_submissions to anon;
grant REFERENCES on table public.page_form_submissions to anon;
grant TRIGGER on table public.page_form_submissions to anon;
grant TRUNCATE on table public.page_form_submissions to anon;
grant UPDATE on table public.page_form_submissions to anon;
grant DELETE on table public.page_form_submissions to authenticated;
grant INSERT on table public.page_form_submissions to authenticated;
grant REFERENCES on table public.page_form_submissions to authenticated;
grant SELECT on table public.page_form_submissions to authenticated;
grant TRIGGER on table public.page_form_submissions to authenticated;
grant TRUNCATE on table public.page_form_submissions to authenticated;
grant UPDATE on table public.page_form_submissions to authenticated;
grant DELETE on table public.page_form_submissions to service_role;
grant INSERT on table public.page_form_submissions to service_role;
grant REFERENCES on table public.page_form_submissions to service_role;
grant SELECT on table public.page_form_submissions to service_role;
grant TRIGGER on table public.page_form_submissions to service_role;
grant TRUNCATE on table public.page_form_submissions to service_role;
grant UPDATE on table public.page_form_submissions to service_role;
grant DELETE on table public.pepita_articole to anon;
grant INSERT on table public.pepita_articole to anon;
grant REFERENCES on table public.pepita_articole to anon;
grant SELECT on table public.pepita_articole to anon;
grant TRIGGER on table public.pepita_articole to anon;
grant TRUNCATE on table public.pepita_articole to anon;
grant UPDATE on table public.pepita_articole to anon;
grant DELETE on table public.pepita_articole to authenticated;
grant INSERT on table public.pepita_articole to authenticated;
grant REFERENCES on table public.pepita_articole to authenticated;
grant SELECT on table public.pepita_articole to authenticated;
grant TRIGGER on table public.pepita_articole to authenticated;
grant TRUNCATE on table public.pepita_articole to authenticated;
grant UPDATE on table public.pepita_articole to authenticated;
grant DELETE on table public.pepita_articole to service_role;
grant INSERT on table public.pepita_articole to service_role;
grant REFERENCES on table public.pepita_articole to service_role;
grant SELECT on table public.pepita_articole to service_role;
grant TRIGGER on table public.pepita_articole to service_role;
grant TRUNCATE on table public.pepita_articole to service_role;
grant UPDATE on table public.pepita_articole to service_role;
grant DELETE on table public.pepita_chei to anon;
grant INSERT on table public.pepita_chei to anon;
grant REFERENCES on table public.pepita_chei to anon;
grant SELECT on table public.pepita_chei to anon;
grant TRIGGER on table public.pepita_chei to anon;
grant TRUNCATE on table public.pepita_chei to anon;
grant UPDATE on table public.pepita_chei to anon;
grant DELETE on table public.pepita_chei to authenticated;
grant INSERT on table public.pepita_chei to authenticated;
grant REFERENCES on table public.pepita_chei to authenticated;
grant SELECT on table public.pepita_chei to authenticated;
grant TRIGGER on table public.pepita_chei to authenticated;
grant TRUNCATE on table public.pepita_chei to authenticated;
grant UPDATE on table public.pepita_chei to authenticated;
grant DELETE on table public.pepita_chei to service_role;
grant INSERT on table public.pepita_chei to service_role;
grant REFERENCES on table public.pepita_chei to service_role;
grant SELECT on table public.pepita_chei to service_role;
grant TRIGGER on table public.pepita_chei to service_role;
grant TRUNCATE on table public.pepita_chei to service_role;
grant UPDATE on table public.pepita_chei to service_role;
grant DELETE on table public.pepita_comenzi to anon;
grant INSERT on table public.pepita_comenzi to anon;
grant REFERENCES on table public.pepita_comenzi to anon;
grant SELECT on table public.pepita_comenzi to anon;
grant TRIGGER on table public.pepita_comenzi to anon;
grant TRUNCATE on table public.pepita_comenzi to anon;
grant UPDATE on table public.pepita_comenzi to anon;
grant DELETE on table public.pepita_comenzi to authenticated;
grant INSERT on table public.pepita_comenzi to authenticated;
grant REFERENCES on table public.pepita_comenzi to authenticated;
grant SELECT on table public.pepita_comenzi to authenticated;
grant TRIGGER on table public.pepita_comenzi to authenticated;
grant TRUNCATE on table public.pepita_comenzi to authenticated;
grant UPDATE on table public.pepita_comenzi to authenticated;
grant DELETE on table public.pepita_comenzi to service_role;
grant INSERT on table public.pepita_comenzi to service_role;
grant REFERENCES on table public.pepita_comenzi to service_role;
grant SELECT on table public.pepita_comenzi to service_role;
grant TRIGGER on table public.pepita_comenzi to service_role;
grant TRUNCATE on table public.pepita_comenzi to service_role;
grant UPDATE on table public.pepita_comenzi to service_role;
grant DELETE on table public.pepita_listari to anon;
grant INSERT on table public.pepita_listari to anon;
grant REFERENCES on table public.pepita_listari to anon;
grant SELECT on table public.pepita_listari to anon;
grant TRIGGER on table public.pepita_listari to anon;
grant TRUNCATE on table public.pepita_listari to anon;
grant UPDATE on table public.pepita_listari to anon;
grant DELETE on table public.pepita_listari to authenticated;
grant INSERT on table public.pepita_listari to authenticated;
grant REFERENCES on table public.pepita_listari to authenticated;
grant SELECT on table public.pepita_listari to authenticated;
grant TRIGGER on table public.pepita_listari to authenticated;
grant TRUNCATE on table public.pepita_listari to authenticated;
grant UPDATE on table public.pepita_listari to authenticated;
grant DELETE on table public.pepita_listari to service_role;
grant INSERT on table public.pepita_listari to service_role;
grant REFERENCES on table public.pepita_listari to service_role;
grant SELECT on table public.pepita_listari to service_role;
grant TRIGGER on table public.pepita_listari to service_role;
grant TRUNCATE on table public.pepita_listari to service_role;
grant UPDATE on table public.pepita_listari to service_role;
grant DELETE on table public.platform_settings to service_role;
grant INSERT on table public.platform_settings to service_role;
grant REFERENCES on table public.platform_settings to service_role;
grant SELECT on table public.platform_settings to service_role;
grant TRIGGER on table public.platform_settings to service_role;
grant TRUNCATE on table public.platform_settings to service_role;
grant UPDATE on table public.platform_settings to service_role;
grant DELETE on table public.posta_plaja to anon;
grant INSERT on table public.posta_plaja to anon;
grant REFERENCES on table public.posta_plaja to anon;
grant SELECT on table public.posta_plaja to anon;
grant TRIGGER on table public.posta_plaja to anon;
grant TRUNCATE on table public.posta_plaja to anon;
grant UPDATE on table public.posta_plaja to anon;
grant DELETE on table public.posta_plaja to authenticated;
grant INSERT on table public.posta_plaja to authenticated;
grant REFERENCES on table public.posta_plaja to authenticated;
grant SELECT on table public.posta_plaja to authenticated;
grant TRIGGER on table public.posta_plaja to authenticated;
grant TRUNCATE on table public.posta_plaja to authenticated;
grant UPDATE on table public.posta_plaja to authenticated;
grant DELETE on table public.posta_plaja to service_role;
grant INSERT on table public.posta_plaja to service_role;
grant REFERENCES on table public.posta_plaja to service_role;
grant SELECT on table public.posta_plaja to service_role;
grant TRIGGER on table public.posta_plaja to service_role;
grant TRUNCATE on table public.posta_plaja to service_role;
grant UPDATE on table public.posta_plaja to service_role;
grant DELETE on table public.product_import_rows to anon;
grant INSERT on table public.product_import_rows to anon;
grant REFERENCES on table public.product_import_rows to anon;
grant TRIGGER on table public.product_import_rows to anon;
grant TRUNCATE on table public.product_import_rows to anon;
grant UPDATE on table public.product_import_rows to anon;
grant DELETE on table public.product_import_rows to authenticated;
grant INSERT on table public.product_import_rows to authenticated;
grant REFERENCES on table public.product_import_rows to authenticated;
grant SELECT on table public.product_import_rows to authenticated;
grant TRIGGER on table public.product_import_rows to authenticated;
grant TRUNCATE on table public.product_import_rows to authenticated;
grant UPDATE on table public.product_import_rows to authenticated;
grant DELETE on table public.product_import_rows to service_role;
grant INSERT on table public.product_import_rows to service_role;
grant REFERENCES on table public.product_import_rows to service_role;
grant SELECT on table public.product_import_rows to service_role;
grant TRIGGER on table public.product_import_rows to service_role;
grant TRUNCATE on table public.product_import_rows to service_role;
grant UPDATE on table public.product_import_rows to service_role;
grant DELETE on table public.product_imports to anon;
grant INSERT on table public.product_imports to anon;
grant REFERENCES on table public.product_imports to anon;
grant TRIGGER on table public.product_imports to anon;
grant TRUNCATE on table public.product_imports to anon;
grant UPDATE on table public.product_imports to anon;
grant DELETE on table public.product_imports to authenticated;
grant INSERT on table public.product_imports to authenticated;
grant REFERENCES on table public.product_imports to authenticated;
grant SELECT on table public.product_imports to authenticated;
grant TRIGGER on table public.product_imports to authenticated;
grant TRUNCATE on table public.product_imports to authenticated;
grant UPDATE on table public.product_imports to authenticated;
grant DELETE on table public.product_imports to service_role;
grant INSERT on table public.product_imports to service_role;
grant REFERENCES on table public.product_imports to service_role;
grant SELECT on table public.product_imports to service_role;
grant TRIGGER on table public.product_imports to service_role;
grant TRUNCATE on table public.product_imports to service_role;
grant UPDATE on table public.product_imports to service_role;
grant DELETE on table public.products to anon;
grant INSERT on table public.products to anon;
grant REFERENCES on table public.products to anon;
grant SELECT on table public.products to anon;
grant TRIGGER on table public.products to anon;
grant TRUNCATE on table public.products to anon;
grant UPDATE on table public.products to anon;
grant DELETE on table public.products to authenticated;
grant INSERT on table public.products to authenticated;
grant REFERENCES on table public.products to authenticated;
grant SELECT on table public.products to authenticated;
grant TRIGGER on table public.products to authenticated;
grant TRUNCATE on table public.products to authenticated;
grant UPDATE on table public.products to authenticated;
grant DELETE on table public.products to service_role;
grant INSERT on table public.products to service_role;
grant REFERENCES on table public.products to service_role;
grant SELECT on table public.products to service_role;
grant TRIGGER on table public.products to service_role;
grant TRUNCATE on table public.products to service_role;
grant UPDATE on table public.products to service_role;
grant DELETE on table public.rate_limits to service_role;
grant INSERT on table public.rate_limits to service_role;
grant REFERENCES on table public.rate_limits to service_role;
grant SELECT on table public.rate_limits to service_role;
grant TRIGGER on table public.rate_limits to service_role;
grant TRUNCATE on table public.rate_limits to service_role;
grant UPDATE on table public.rate_limits to service_role;
grant DELETE on table public.recenzii_produse to service_role;
grant INSERT on table public.recenzii_produse to service_role;
grant REFERENCES on table public.recenzii_produse to service_role;
grant SELECT on table public.recenzii_produse to service_role;
grant TRIGGER on table public.recenzii_produse to service_role;
grant TRUNCATE on table public.recenzii_produse to service_role;
grant UPDATE on table public.recenzii_produse to service_role;
grant DELETE on table public.recovery_optout to anon;
grant INSERT on table public.recovery_optout to anon;
grant REFERENCES on table public.recovery_optout to anon;
grant TRIGGER on table public.recovery_optout to anon;
grant TRUNCATE on table public.recovery_optout to anon;
grant UPDATE on table public.recovery_optout to anon;
grant DELETE on table public.recovery_optout to authenticated;
grant INSERT on table public.recovery_optout to authenticated;
grant REFERENCES on table public.recovery_optout to authenticated;
grant SELECT on table public.recovery_optout to authenticated;
grant TRIGGER on table public.recovery_optout to authenticated;
grant TRUNCATE on table public.recovery_optout to authenticated;
grant UPDATE on table public.recovery_optout to authenticated;
grant DELETE on table public.recovery_optout to service_role;
grant INSERT on table public.recovery_optout to service_role;
grant REFERENCES on table public.recovery_optout to service_role;
grant SELECT on table public.recovery_optout to service_role;
grant TRIGGER on table public.recovery_optout to service_role;
grant TRUNCATE on table public.recovery_optout to service_role;
grant UPDATE on table public.recovery_optout to service_role;
grant DELETE on table public.recovery_sends to anon;
grant INSERT on table public.recovery_sends to anon;
grant REFERENCES on table public.recovery_sends to anon;
grant TRIGGER on table public.recovery_sends to anon;
grant TRUNCATE on table public.recovery_sends to anon;
grant UPDATE on table public.recovery_sends to anon;
grant DELETE on table public.recovery_sends to authenticated;
grant INSERT on table public.recovery_sends to authenticated;
grant REFERENCES on table public.recovery_sends to authenticated;
grant SELECT on table public.recovery_sends to authenticated;
grant TRIGGER on table public.recovery_sends to authenticated;
grant TRUNCATE on table public.recovery_sends to authenticated;
grant UPDATE on table public.recovery_sends to authenticated;
grant DELETE on table public.recovery_sends to service_role;
grant INSERT on table public.recovery_sends to service_role;
grant REFERENCES on table public.recovery_sends to service_role;
grant SELECT on table public.recovery_sends to service_role;
grant TRIGGER on table public.recovery_sends to service_role;
grant TRUNCATE on table public.recovery_sends to service_role;
grant UPDATE on table public.recovery_sends to service_role;
grant DELETE on table public.return_requests to anon;
grant INSERT on table public.return_requests to anon;
grant REFERENCES on table public.return_requests to anon;
grant SELECT on table public.return_requests to anon;
grant TRIGGER on table public.return_requests to anon;
grant TRUNCATE on table public.return_requests to anon;
grant UPDATE on table public.return_requests to anon;
grant DELETE on table public.return_requests to authenticated;
grant INSERT on table public.return_requests to authenticated;
grant REFERENCES on table public.return_requests to authenticated;
grant SELECT on table public.return_requests to authenticated;
grant TRIGGER on table public.return_requests to authenticated;
grant TRUNCATE on table public.return_requests to authenticated;
grant UPDATE on table public.return_requests to authenticated;
grant DELETE on table public.return_requests to service_role;
grant INSERT on table public.return_requests to service_role;
grant REFERENCES on table public.return_requests to service_role;
grant SELECT on table public.return_requests to service_role;
grant TRIGGER on table public.return_requests to service_role;
grant TRUNCATE on table public.return_requests to service_role;
grant UPDATE on table public.return_requests to service_role;
grant SELECT on table public.saga_exporturi to authenticated;
grant DELETE on table public.saga_exporturi to service_role;
grant INSERT on table public.saga_exporturi to service_role;
grant REFERENCES on table public.saga_exporturi to service_role;
grant SELECT on table public.saga_exporturi to service_role;
grant TRIGGER on table public.saga_exporturi to service_role;
grant TRUNCATE on table public.saga_exporturi to service_role;
grant UPDATE on table public.saga_exporturi to service_role;
grant DELETE on table public.site_analytics to anon;
grant REFERENCES on table public.site_analytics to anon;
grant SELECT on table public.site_analytics to anon;
grant TRIGGER on table public.site_analytics to anon;
grant TRUNCATE on table public.site_analytics to anon;
grant UPDATE on table public.site_analytics to anon;
grant DELETE on table public.site_analytics to authenticated;
grant REFERENCES on table public.site_analytics to authenticated;
grant SELECT on table public.site_analytics to authenticated;
grant TRIGGER on table public.site_analytics to authenticated;
grant TRUNCATE on table public.site_analytics to authenticated;
grant UPDATE on table public.site_analytics to authenticated;
grant DELETE on table public.site_analytics to service_role;
grant INSERT on table public.site_analytics to service_role;
grant REFERENCES on table public.site_analytics to service_role;
grant SELECT on table public.site_analytics to service_role;
grant TRIGGER on table public.site_analytics to service_role;
grant TRUNCATE on table public.site_analytics to service_role;
grant UPDATE on table public.site_analytics to service_role;
grant SELECT on table public.sms_campaign_destinatari to authenticated;
grant DELETE on table public.sms_campaign_destinatari to service_role;
grant INSERT on table public.sms_campaign_destinatari to service_role;
grant REFERENCES on table public.sms_campaign_destinatari to service_role;
grant SELECT on table public.sms_campaign_destinatari to service_role;
grant TRIGGER on table public.sms_campaign_destinatari to service_role;
grant TRUNCATE on table public.sms_campaign_destinatari to service_role;
grant UPDATE on table public.sms_campaign_destinatari to service_role;
grant DELETE on table public.sms_campaigns to anon;
grant INSERT on table public.sms_campaigns to anon;
grant REFERENCES on table public.sms_campaigns to anon;
grant TRIGGER on table public.sms_campaigns to anon;
grant TRUNCATE on table public.sms_campaigns to anon;
grant UPDATE on table public.sms_campaigns to anon;
grant DELETE on table public.sms_campaigns to authenticated;
grant INSERT on table public.sms_campaigns to authenticated;
grant REFERENCES on table public.sms_campaigns to authenticated;
grant SELECT on table public.sms_campaigns to authenticated;
grant TRIGGER on table public.sms_campaigns to authenticated;
grant TRUNCATE on table public.sms_campaigns to authenticated;
grant UPDATE on table public.sms_campaigns to authenticated;
grant DELETE on table public.sms_campaigns to service_role;
grant INSERT on table public.sms_campaigns to service_role;
grant REFERENCES on table public.sms_campaigns to service_role;
grant SELECT on table public.sms_campaigns to service_role;
grant TRIGGER on table public.sms_campaigns to service_role;
grant TRUNCATE on table public.sms_campaigns to service_role;
grant UPDATE on table public.sms_campaigns to service_role;
grant DELETE on table public.sms_optout to anon;
grant INSERT on table public.sms_optout to anon;
grant REFERENCES on table public.sms_optout to anon;
grant SELECT on table public.sms_optout to anon;
grant TRIGGER on table public.sms_optout to anon;
grant TRUNCATE on table public.sms_optout to anon;
grant UPDATE on table public.sms_optout to anon;
grant DELETE on table public.sms_optout to authenticated;
grant INSERT on table public.sms_optout to authenticated;
grant REFERENCES on table public.sms_optout to authenticated;
grant SELECT on table public.sms_optout to authenticated;
grant TRIGGER on table public.sms_optout to authenticated;
grant TRUNCATE on table public.sms_optout to authenticated;
grant UPDATE on table public.sms_optout to authenticated;
grant DELETE on table public.sms_optout to service_role;
grant INSERT on table public.sms_optout to service_role;
grant REFERENCES on table public.sms_optout to service_role;
grant SELECT on table public.sms_optout to service_role;
grant TRIGGER on table public.sms_optout to service_role;
grant TRUNCATE on table public.sms_optout to service_role;
grant UPDATE on table public.sms_optout to service_role;
grant DELETE on table public.sms_templates to anon;
grant INSERT on table public.sms_templates to anon;
grant REFERENCES on table public.sms_templates to anon;
grant TRIGGER on table public.sms_templates to anon;
grant TRUNCATE on table public.sms_templates to anon;
grant UPDATE on table public.sms_templates to anon;
grant DELETE on table public.sms_templates to authenticated;
grant INSERT on table public.sms_templates to authenticated;
grant REFERENCES on table public.sms_templates to authenticated;
grant SELECT on table public.sms_templates to authenticated;
grant TRIGGER on table public.sms_templates to authenticated;
grant TRUNCATE on table public.sms_templates to authenticated;
grant UPDATE on table public.sms_templates to authenticated;
grant DELETE on table public.sms_templates to service_role;
grant INSERT on table public.sms_templates to service_role;
grant REFERENCES on table public.sms_templates to service_role;
grant SELECT on table public.sms_templates to service_role;
grant TRIGGER on table public.sms_templates to service_role;
grant TRUNCATE on table public.sms_templates to service_role;
grant UPDATE on table public.sms_templates to service_role;
grant DELETE on table public.stock_feed_sources to anon;
grant INSERT on table public.stock_feed_sources to anon;
grant REFERENCES on table public.stock_feed_sources to anon;
grant TRIGGER on table public.stock_feed_sources to anon;
grant TRUNCATE on table public.stock_feed_sources to anon;
grant UPDATE on table public.stock_feed_sources to anon;
grant DELETE on table public.stock_feed_sources to authenticated;
grant INSERT on table public.stock_feed_sources to authenticated;
grant REFERENCES on table public.stock_feed_sources to authenticated;
grant SELECT on table public.stock_feed_sources to authenticated;
grant TRIGGER on table public.stock_feed_sources to authenticated;
grant TRUNCATE on table public.stock_feed_sources to authenticated;
grant UPDATE on table public.stock_feed_sources to authenticated;
grant DELETE on table public.stock_feed_sources to service_role;
grant INSERT on table public.stock_feed_sources to service_role;
grant REFERENCES on table public.stock_feed_sources to service_role;
grant SELECT on table public.stock_feed_sources to service_role;
grant TRIGGER on table public.stock_feed_sources to service_role;
grant TRUNCATE on table public.stock_feed_sources to service_role;
grant UPDATE on table public.stock_feed_sources to service_role;
grant DELETE on table public.store_settings to anon;
grant INSERT on table public.store_settings to anon;
grant REFERENCES on table public.store_settings to anon;
grant SELECT on table public.store_settings to anon;
grant TRIGGER on table public.store_settings to anon;
grant TRUNCATE on table public.store_settings to anon;
grant UPDATE on table public.store_settings to anon;
grant DELETE on table public.store_settings to authenticated;
grant INSERT on table public.store_settings to authenticated;
grant REFERENCES on table public.store_settings to authenticated;
grant SELECT on table public.store_settings to authenticated;
grant TRIGGER on table public.store_settings to authenticated;
grant TRUNCATE on table public.store_settings to authenticated;
grant UPDATE on table public.store_settings to authenticated;
grant DELETE on table public.store_settings to service_role;
grant INSERT on table public.store_settings to service_role;
grant REFERENCES on table public.store_settings to service_role;
grant SELECT on table public.store_settings to service_role;
grant TRIGGER on table public.store_settings to service_role;
grant TRUNCATE on table public.store_settings to service_role;
grant UPDATE on table public.store_settings to service_role;
grant DELETE on table public.storefront_design_versions to service_role;
grant INSERT on table public.storefront_design_versions to service_role;
grant REFERENCES on table public.storefront_design_versions to service_role;
grant SELECT on table public.storefront_design_versions to service_role;
grant TRIGGER on table public.storefront_design_versions to service_role;
grant TRUNCATE on table public.storefront_design_versions to service_role;
grant UPDATE on table public.storefront_design_versions to service_role;
grant DELETE on table public.stripe_events to anon;
grant INSERT on table public.stripe_events to anon;
grant REFERENCES on table public.stripe_events to anon;
grant SELECT on table public.stripe_events to anon;
grant TRIGGER on table public.stripe_events to anon;
grant TRUNCATE on table public.stripe_events to anon;
grant UPDATE on table public.stripe_events to anon;
grant DELETE on table public.stripe_events to authenticated;
grant INSERT on table public.stripe_events to authenticated;
grant REFERENCES on table public.stripe_events to authenticated;
grant SELECT on table public.stripe_events to authenticated;
grant TRIGGER on table public.stripe_events to authenticated;
grant TRUNCATE on table public.stripe_events to authenticated;
grant UPDATE on table public.stripe_events to authenticated;
grant DELETE on table public.stripe_events to service_role;
grant INSERT on table public.stripe_events to service_role;
grant REFERENCES on table public.stripe_events to service_role;
grant SELECT on table public.stripe_events to service_role;
grant TRIGGER on table public.stripe_events to service_role;
grant TRUNCATE on table public.stripe_events to service_role;
grant UPDATE on table public.stripe_events to service_role;
grant DELETE on table public.support_messages to anon;
grant INSERT on table public.support_messages to anon;
grant REFERENCES on table public.support_messages to anon;
grant TRIGGER on table public.support_messages to anon;
grant TRUNCATE on table public.support_messages to anon;
grant UPDATE on table public.support_messages to anon;
grant DELETE on table public.support_messages to authenticated;
grant INSERT on table public.support_messages to authenticated;
grant REFERENCES on table public.support_messages to authenticated;
grant SELECT on table public.support_messages to authenticated;
grant TRIGGER on table public.support_messages to authenticated;
grant TRUNCATE on table public.support_messages to authenticated;
grant UPDATE on table public.support_messages to authenticated;
grant DELETE on table public.support_messages to service_role;
grant INSERT on table public.support_messages to service_role;
grant REFERENCES on table public.support_messages to service_role;
grant SELECT on table public.support_messages to service_role;
grant TRIGGER on table public.support_messages to service_role;
grant TRUNCATE on table public.support_messages to service_role;
grant UPDATE on table public.support_messages to service_role;
grant DELETE on table public.support_tickets to anon;
grant INSERT on table public.support_tickets to anon;
grant REFERENCES on table public.support_tickets to anon;
grant TRIGGER on table public.support_tickets to anon;
grant TRUNCATE on table public.support_tickets to anon;
grant UPDATE on table public.support_tickets to anon;
grant DELETE on table public.support_tickets to authenticated;
grant INSERT on table public.support_tickets to authenticated;
grant REFERENCES on table public.support_tickets to authenticated;
grant SELECT on table public.support_tickets to authenticated;
grant TRIGGER on table public.support_tickets to authenticated;
grant TRUNCATE on table public.support_tickets to authenticated;
grant UPDATE on table public.support_tickets to authenticated;
grant DELETE on table public.support_tickets to service_role;
grant INSERT on table public.support_tickets to service_role;
grant REFERENCES on table public.support_tickets to service_role;
grant SELECT on table public.support_tickets to service_role;
grant TRIGGER on table public.support_tickets to service_role;
grant TRUNCATE on table public.support_tickets to service_role;
grant UPDATE on table public.support_tickets to service_role;
grant DELETE on table public.tbi_cereri to service_role;
grant INSERT on table public.tbi_cereri to service_role;
grant REFERENCES on table public.tbi_cereri to service_role;
grant SELECT on table public.tbi_cereri to service_role;
grant TRIGGER on table public.tbi_cereri to service_role;
grant TRUNCATE on table public.tbi_cereri to service_role;
grant UPDATE on table public.tbi_cereri to service_role;
grant DELETE on table public.themarketer_chei to service_role;
grant INSERT on table public.themarketer_chei to service_role;
grant REFERENCES on table public.themarketer_chei to service_role;
grant SELECT on table public.themarketer_chei to service_role;
grant TRIGGER on table public.themarketer_chei to service_role;
grant TRUNCATE on table public.themarketer_chei to service_role;
grant UPDATE on table public.themarketer_chei to service_role;
grant DELETE on table public.themarketer_stare to service_role;
grant INSERT on table public.themarketer_stare to service_role;
grant REFERENCES on table public.themarketer_stare to service_role;
grant SELECT on table public.themarketer_stare to service_role;
grant TRIGGER on table public.themarketer_stare to service_role;
grant TRUNCATE on table public.themarketer_stare to service_role;
grant UPDATE on table public.themarketer_stare to service_role;
grant DELETE on table public.tiktok_comenzi_raportate to anon;
grant INSERT on table public.tiktok_comenzi_raportate to anon;
grant REFERENCES on table public.tiktok_comenzi_raportate to anon;
grant SELECT on table public.tiktok_comenzi_raportate to anon;
grant TRIGGER on table public.tiktok_comenzi_raportate to anon;
grant TRUNCATE on table public.tiktok_comenzi_raportate to anon;
grant UPDATE on table public.tiktok_comenzi_raportate to anon;
grant DELETE on table public.tiktok_comenzi_raportate to authenticated;
grant INSERT on table public.tiktok_comenzi_raportate to authenticated;
grant REFERENCES on table public.tiktok_comenzi_raportate to authenticated;
grant SELECT on table public.tiktok_comenzi_raportate to authenticated;
grant TRIGGER on table public.tiktok_comenzi_raportate to authenticated;
grant TRUNCATE on table public.tiktok_comenzi_raportate to authenticated;
grant UPDATE on table public.tiktok_comenzi_raportate to authenticated;
grant DELETE on table public.tiktok_comenzi_raportate to service_role;
grant INSERT on table public.tiktok_comenzi_raportate to service_role;
grant REFERENCES on table public.tiktok_comenzi_raportate to service_role;
grant SELECT on table public.tiktok_comenzi_raportate to service_role;
grant TRIGGER on table public.tiktok_comenzi_raportate to service_role;
grant TRUNCATE on table public.tiktok_comenzi_raportate to service_role;
grant UPDATE on table public.tiktok_comenzi_raportate to service_role;
grant DELETE on table public.trendyol_batches to anon;
grant INSERT on table public.trendyol_batches to anon;
grant REFERENCES on table public.trendyol_batches to anon;
grant SELECT on table public.trendyol_batches to anon;
grant TRIGGER on table public.trendyol_batches to anon;
grant TRUNCATE on table public.trendyol_batches to anon;
grant UPDATE on table public.trendyol_batches to anon;
grant DELETE on table public.trendyol_batches to authenticated;
grant INSERT on table public.trendyol_batches to authenticated;
grant REFERENCES on table public.trendyol_batches to authenticated;
grant SELECT on table public.trendyol_batches to authenticated;
grant TRIGGER on table public.trendyol_batches to authenticated;
grant TRUNCATE on table public.trendyol_batches to authenticated;
grant UPDATE on table public.trendyol_batches to authenticated;
grant DELETE on table public.trendyol_batches to service_role;
grant INSERT on table public.trendyol_batches to service_role;
grant REFERENCES on table public.trendyol_batches to service_role;
grant SELECT on table public.trendyol_batches to service_role;
grant TRIGGER on table public.trendyol_batches to service_role;
grant TRUNCATE on table public.trendyol_batches to service_role;
grant UPDATE on table public.trendyol_batches to service_role;
grant DELETE on table public.trendyol_claim_items to anon;
grant INSERT on table public.trendyol_claim_items to anon;
grant REFERENCES on table public.trendyol_claim_items to anon;
grant SELECT on table public.trendyol_claim_items to anon;
grant TRIGGER on table public.trendyol_claim_items to anon;
grant TRUNCATE on table public.trendyol_claim_items to anon;
grant UPDATE on table public.trendyol_claim_items to anon;
grant DELETE on table public.trendyol_claim_items to authenticated;
grant INSERT on table public.trendyol_claim_items to authenticated;
grant REFERENCES on table public.trendyol_claim_items to authenticated;
grant SELECT on table public.trendyol_claim_items to authenticated;
grant TRIGGER on table public.trendyol_claim_items to authenticated;
grant TRUNCATE on table public.trendyol_claim_items to authenticated;
grant UPDATE on table public.trendyol_claim_items to authenticated;
grant DELETE on table public.trendyol_claim_items to service_role;
grant INSERT on table public.trendyol_claim_items to service_role;
grant REFERENCES on table public.trendyol_claim_items to service_role;
grant SELECT on table public.trendyol_claim_items to service_role;
grant TRIGGER on table public.trendyol_claim_items to service_role;
grant TRUNCATE on table public.trendyol_claim_items to service_role;
grant UPDATE on table public.trendyol_claim_items to service_role;
grant DELETE on table public.trendyol_claims to anon;
grant INSERT on table public.trendyol_claims to anon;
grant REFERENCES on table public.trendyol_claims to anon;
grant SELECT on table public.trendyol_claims to anon;
grant TRIGGER on table public.trendyol_claims to anon;
grant TRUNCATE on table public.trendyol_claims to anon;
grant UPDATE on table public.trendyol_claims to anon;
grant DELETE on table public.trendyol_claims to authenticated;
grant INSERT on table public.trendyol_claims to authenticated;
grant REFERENCES on table public.trendyol_claims to authenticated;
grant SELECT on table public.trendyol_claims to authenticated;
grant TRIGGER on table public.trendyol_claims to authenticated;
grant TRUNCATE on table public.trendyol_claims to authenticated;
grant UPDATE on table public.trendyol_claims to authenticated;
grant DELETE on table public.trendyol_claims to service_role;
grant INSERT on table public.trendyol_claims to service_role;
grant REFERENCES on table public.trendyol_claims to service_role;
grant SELECT on table public.trendyol_claims to service_role;
grant TRIGGER on table public.trendyol_claims to service_role;
grant TRUNCATE on table public.trendyol_claims to service_role;
grant UPDATE on table public.trendyol_claims to service_role;
grant DELETE on table public.trendyol_listings to anon;
grant INSERT on table public.trendyol_listings to anon;
grant REFERENCES on table public.trendyol_listings to anon;
grant SELECT on table public.trendyol_listings to anon;
grant TRIGGER on table public.trendyol_listings to anon;
grant TRUNCATE on table public.trendyol_listings to anon;
grant UPDATE on table public.trendyol_listings to anon;
grant DELETE on table public.trendyol_listings to authenticated;
grant INSERT on table public.trendyol_listings to authenticated;
grant REFERENCES on table public.trendyol_listings to authenticated;
grant SELECT on table public.trendyol_listings to authenticated;
grant TRIGGER on table public.trendyol_listings to authenticated;
grant TRUNCATE on table public.trendyol_listings to authenticated;
grant UPDATE on table public.trendyol_listings to authenticated;
grant DELETE on table public.trendyol_listings to service_role;
grant INSERT on table public.trendyol_listings to service_role;
grant REFERENCES on table public.trendyol_listings to service_role;
grant SELECT on table public.trendyol_listings to service_role;
grant TRIGGER on table public.trendyol_listings to service_role;
grant TRUNCATE on table public.trendyol_listings to service_role;
grant UPDATE on table public.trendyol_listings to service_role;
grant DELETE on table public.trendyol_orders to anon;
grant INSERT on table public.trendyol_orders to anon;
grant REFERENCES on table public.trendyol_orders to anon;
grant SELECT on table public.trendyol_orders to anon;
grant TRIGGER on table public.trendyol_orders to anon;
grant TRUNCATE on table public.trendyol_orders to anon;
grant UPDATE on table public.trendyol_orders to anon;
grant DELETE on table public.trendyol_orders to authenticated;
grant INSERT on table public.trendyol_orders to authenticated;
grant REFERENCES on table public.trendyol_orders to authenticated;
grant SELECT on table public.trendyol_orders to authenticated;
grant TRIGGER on table public.trendyol_orders to authenticated;
grant TRUNCATE on table public.trendyol_orders to authenticated;
grant UPDATE on table public.trendyol_orders to authenticated;
grant DELETE on table public.trendyol_orders to service_role;
grant INSERT on table public.trendyol_orders to service_role;
grant REFERENCES on table public.trendyol_orders to service_role;
grant SELECT on table public.trendyol_orders to service_role;
grant TRIGGER on table public.trendyol_orders to service_role;
grant TRUNCATE on table public.trendyol_orders to service_role;
grant UPDATE on table public.trendyol_orders to service_role;
grant DELETE on table public.trendyol_sync_queue to anon;
grant INSERT on table public.trendyol_sync_queue to anon;
grant REFERENCES on table public.trendyol_sync_queue to anon;
grant SELECT on table public.trendyol_sync_queue to anon;
grant TRIGGER on table public.trendyol_sync_queue to anon;
grant TRUNCATE on table public.trendyol_sync_queue to anon;
grant UPDATE on table public.trendyol_sync_queue to anon;
grant DELETE on table public.trendyol_sync_queue to authenticated;
grant INSERT on table public.trendyol_sync_queue to authenticated;
grant REFERENCES on table public.trendyol_sync_queue to authenticated;
grant SELECT on table public.trendyol_sync_queue to authenticated;
grant TRIGGER on table public.trendyol_sync_queue to authenticated;
grant TRUNCATE on table public.trendyol_sync_queue to authenticated;
grant UPDATE on table public.trendyol_sync_queue to authenticated;
grant DELETE on table public.trendyol_sync_queue to service_role;
grant INSERT on table public.trendyol_sync_queue to service_role;
grant REFERENCES on table public.trendyol_sync_queue to service_role;
grant SELECT on table public.trendyol_sync_queue to service_role;
grant TRIGGER on table public.trendyol_sync_queue to service_role;
grant TRUNCATE on table public.trendyol_sync_queue to service_role;
grant UPDATE on table public.trendyol_sync_queue to service_role;
grant DELETE on table public.trendyol_variants to anon;
grant INSERT on table public.trendyol_variants to anon;
grant REFERENCES on table public.trendyol_variants to anon;
grant SELECT on table public.trendyol_variants to anon;
grant TRIGGER on table public.trendyol_variants to anon;
grant TRUNCATE on table public.trendyol_variants to anon;
grant UPDATE on table public.trendyol_variants to anon;
grant DELETE on table public.trendyol_variants to authenticated;
grant INSERT on table public.trendyol_variants to authenticated;
grant REFERENCES on table public.trendyol_variants to authenticated;
grant SELECT on table public.trendyol_variants to authenticated;
grant TRIGGER on table public.trendyol_variants to authenticated;
grant TRUNCATE on table public.trendyol_variants to authenticated;
grant UPDATE on table public.trendyol_variants to authenticated;
grant DELETE on table public.trendyol_variants to service_role;
grant INSERT on table public.trendyol_variants to service_role;
grant REFERENCES on table public.trendyol_variants to service_role;
grant SELECT on table public.trendyol_variants to service_role;
grant TRIGGER on table public.trendyol_variants to service_role;
grant TRUNCATE on table public.trendyol_variants to service_role;
grant UPDATE on table public.trendyol_variants to service_role;
grant DELETE on table public.ups_etichete to service_role;
grant INSERT on table public.ups_etichete to service_role;
grant REFERENCES on table public.ups_etichete to service_role;
grant SELECT on table public.ups_etichete to service_role;
grant TRIGGER on table public.ups_etichete to service_role;
grant TRUNCATE on table public.ups_etichete to service_role;
grant UPDATE on table public.ups_etichete to service_role;
grant DELETE on table public.users_profile to anon;
grant REFERENCES on table public.users_profile to anon;
grant TRIGGER on table public.users_profile to anon;
grant TRUNCATE on table public.users_profile to anon;
grant DELETE on table public.users_profile to authenticated;
grant INSERT on table public.users_profile to authenticated;
grant REFERENCES on table public.users_profile to authenticated;
grant TRIGGER on table public.users_profile to authenticated;
grant TRUNCATE on table public.users_profile to authenticated;
grant DELETE on table public.users_profile to service_role;
grant INSERT on table public.users_profile to service_role;
grant REFERENCES on table public.users_profile to service_role;
grant SELECT on table public.users_profile to service_role;
grant TRIGGER on table public.users_profile to service_role;
grant TRUNCATE on table public.users_profile to service_role;
grant UPDATE on table public.users_profile to service_role;
grant DELETE on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant INSERT on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant REFERENCES on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant SELECT on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant TRIGGER on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant TRUNCATE on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant UPDATE on table public.zz_backup_anunturi_stinse_20260920 to service_role;
grant DELETE on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant INSERT on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant REFERENCES on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant SELECT on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant TRIGGER on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant TRUNCATE on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant UPDATE on table public.zz_backup_categorii_okxi_20260812 to service_role;
grant DELETE on table public.zz_backup_emag_autosync_20260826 to service_role;
grant INSERT on table public.zz_backup_emag_autosync_20260826 to service_role;
grant REFERENCES on table public.zz_backup_emag_autosync_20260826 to service_role;
grant SELECT on table public.zz_backup_emag_autosync_20260826 to service_role;
grant TRIGGER on table public.zz_backup_emag_autosync_20260826 to service_role;
grant TRUNCATE on table public.zz_backup_emag_autosync_20260826 to service_role;
grant UPDATE on table public.zz_backup_emag_autosync_20260826 to service_role;
grant DELETE on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant INSERT on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant REFERENCES on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant SELECT on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant TRIGGER on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant TRUNCATE on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant UPDATE on table public.zz_backup_esafe_page_sections_20260920 to service_role;
grant DELETE on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant INSERT on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant REFERENCES on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant SELECT on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant TRIGGER on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant TRUNCATE on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant UPDATE on table public.zz_backup_facebook_feeds_20260814 to service_role;
grant DELETE on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant INSERT on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant REFERENCES on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant SELECT on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant TRIGGER on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant TRUNCATE on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant UPDATE on table public.zz_backup_feed_vetdepo_20260920 to service_role;
grant DELETE on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant INSERT on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant REFERENCES on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant SELECT on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant TRIGGER on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant UPDATE on table public.zz_backup_preturi_bricosmart_20260804 to service_role;
grant DELETE on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant INSERT on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant REFERENCES on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant SELECT on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant TRIGGER on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant UPDATE on table public.zz_backup_preturi_parfumuri_insula_20260812 to service_role;
grant DELETE on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant INSERT on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant REFERENCES on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant SELECT on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant TRIGGER on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant UPDATE on table public.zz_backup_preturi_vetdepo_20260819 to service_role;
grant DELETE on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant INSERT on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant REFERENCES on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant SELECT on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant TRIGGER on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant UPDATE on table public.zz_backup_preturi_vetdepo_20260825 to service_role;
grant DELETE on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant INSERT on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant REFERENCES on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant SELECT on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant TRIGGER on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant UPDATE on table public.zz_backup_preturi_vetdepo_categorii_20260903 to service_role;
grant DELETE on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant INSERT on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant REFERENCES on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant SELECT on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant TRIGGER on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant TRUNCATE on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;
grant UPDATE on table public.zz_backup_preturi_vetdepo_hrana_caini_20260903 to service_role;

-- ── GRANTURI PE COLOANA (RLS verifica RANDURI, nu COLOANE) ─
grant SELECT (avatar_url) on table public.blog_authors to anon;
grant SELECT (avatar_url) on table public.blog_authors to authenticated;
grant SELECT (bio) on table public.blog_authors to anon;
grant SELECT (bio) on table public.blog_authors to authenticated;
grant SELECT (content_updated_at) on table public.blog_authors to anon;
grant SELECT (content_updated_at) on table public.blog_authors to authenticated;
grant SELECT (created_at) on table public.blog_authors to anon;
grant SELECT (created_at) on table public.blog_authors to authenticated;
grant SELECT (id) on table public.blog_authors to anon;
grant SELECT (id) on table public.blog_authors to authenticated;
grant SELECT (name) on table public.blog_authors to anon;
grant SELECT (name) on table public.blog_authors to authenticated;
grant SELECT (role_title) on table public.blog_authors to anon;
grant SELECT (role_title) on table public.blog_authors to authenticated;
grant SELECT (sameas) on table public.blog_authors to anon;
grant SELECT (sameas) on table public.blog_authors to authenticated;
grant SELECT (slug) on table public.blog_authors to anon;
grant SELECT (slug) on table public.blog_authors to authenticated;
grant SELECT (updated_at) on table public.blog_authors to anon;
grant SELECT (updated_at) on table public.blog_authors to authenticated;
grant SELECT (address) on table public.businesses to anon;
grant UPDATE (address) on table public.businesses to authenticated;
grant SELECT (business_name) on table public.businesses to anon;
grant UPDATE (business_name) on table public.businesses to authenticated;
grant SELECT (city) on table public.businesses to anon;
grant UPDATE (city) on table public.businesses to authenticated;
grant SELECT (county) on table public.businesses to anon;
grant UPDATE (county) on table public.businesses to authenticated;
grant SELECT (cover_url) on table public.businesses to anon;
grant UPDATE (cover_url) on table public.businesses to authenticated;
grant SELECT (cui) on table public.businesses to anon;
grant UPDATE (cui) on table public.businesses to authenticated;
grant SELECT (custom_domain) on table public.businesses to anon;
grant SELECT (custom_domain_checked_at) on table public.businesses to anon;
grant SELECT (custom_domain_healthy) on table public.businesses to anon;
grant SELECT (description) on table public.businesses to anon;
grant UPDATE (description) on table public.businesses to authenticated;
grant SELECT (email) on table public.businesses to anon;
grant UPDATE (email) on table public.businesses to authenticated;
grant SELECT (features) on table public.businesses to anon;
grant UPDATE (features) on table public.businesses to authenticated;
grant SELECT (gallery) on table public.businesses to anon;
grant UPDATE (gallery) on table public.businesses to authenticated;
grant SELECT (id) on table public.businesses to anon;
grant SELECT (is_published) on table public.businesses to anon;
grant UPDATE (is_published) on table public.businesses to authenticated;
grant UPDATE (lat) on table public.businesses to authenticated;
grant UPDATE (lng) on table public.businesses to authenticated;
grant SELECT (logo_url) on table public.businesses to anon;
grant UPDATE (logo_url) on table public.businesses to authenticated;
grant UPDATE (niche_id) on table public.businesses to authenticated;
grant SELECT (phone) on table public.businesses to anon;
grant UPDATE (phone) on table public.businesses to authenticated;
grant SELECT (primary_color) on table public.businesses to anon;
grant UPDATE (primary_color) on table public.businesses to authenticated;
grant SELECT (reg_com) on table public.businesses to anon;
grant UPDATE (reg_com) on table public.businesses to authenticated;
grant SELECT (slug) on table public.businesses to anon;
grant SELECT (social) on table public.businesses to anon;
grant UPDATE (social) on table public.businesses to authenticated;
grant SELECT (store_address) on table public.businesses to anon;
grant UPDATE (store_address) on table public.businesses to authenticated;
grant SELECT (store_city) on table public.businesses to anon;
grant UPDATE (store_city) on table public.businesses to authenticated;
grant SELECT (store_county) on table public.businesses to anon;
grant UPDATE (store_county) on table public.businesses to authenticated;
grant SELECT (store_name) on table public.businesses to anon;
grant UPDATE (store_name) on table public.businesses to authenticated;
grant SELECT (suspended_until) on table public.businesses to anon;
grant SELECT (tagline) on table public.businesses to anon;
grant UPDATE (tagline) on table public.businesses to authenticated;
grant SELECT (type) on table public.businesses to anon;
grant SELECT (updated_at) on table public.businesses to anon;
grant UPDATE (updated_at) on table public.businesses to authenticated;
grant SELECT (user_id) on table public.businesses to anon;
grant SELECT (website) on table public.businesses to anon;
grant UPDATE (website) on table public.businesses to authenticated;
grant SELECT (whatsapp) on table public.businesses to anon;
grant UPDATE (whatsapp) on table public.businesses to authenticated;
grant SELECT (adresa_cerere) on table public.tbi_cereri to authenticated;
grant SELECT (anulare_ceruta_la) on table public.tbi_cereri to authenticated;
grant SELECT (business_id) on table public.tbi_cereri to authenticated;
grant SELECT (contract) on table public.tbi_cereri to authenticated;
grant SELECT (created_at) on table public.tbi_cereri to authenticated;
grant SELECT (id) on table public.tbi_cereri to authenticated;
grant SELECT (interogata_la) on table public.tbi_cereri to authenticated;
grant SELECT (istoric) on table public.tbi_cereri to authenticated;
grant SELECT (mediu) on table public.tbi_cereri to authenticated;
grant SELECT (motiv) on table public.tbi_cereri to authenticated;
grant SELECT (order_id) on table public.tbi_cereri to authenticated;
grant SELECT (order_number) on table public.tbi_cereri to authenticated;
grant SELECT (stare) on table public.tbi_cereri to authenticated;
grant SELECT (suma) on table public.tbi_cereri to authenticated;
grant SELECT (tbi_order_id) on table public.tbi_cereri to authenticated;
grant SELECT (ultima_veste_la) on table public.tbi_cereri to authenticated;
grant SELECT (updated_at) on table public.tbi_cereri to authenticated;
grant SELECT (announcements_seen_at) on table public.users_profile to authenticated;
grant UPDATE (announcements_seen_at) on table public.users_profile to authenticated;
grant SELECT (avatar_url) on table public.users_profile to authenticated;
grant UPDATE (avatar_url) on table public.users_profile to authenticated;
grant SELECT (created_at) on table public.users_profile to authenticated;
grant SELECT (full_name) on table public.users_profile to authenticated;
grant UPDATE (full_name) on table public.users_profile to authenticated;
grant SELECT (id) on table public.users_profile to authenticated;
grant SELECT (mfa_email_enabled) on table public.users_profile to authenticated;
grant SELECT (onboarding_completed) on table public.users_profile to authenticated;
grant SELECT (onboarding_step) on table public.users_profile to authenticated;
grant UPDATE (onboarding_step) on table public.users_profile to authenticated;
grant SELECT (orders_seen_at) on table public.users_profile to authenticated;
grant UPDATE (orders_seen_at) on table public.users_profile to authenticated;
grant SELECT (payment_failed_at) on table public.users_profile to authenticated;
grant SELECT (plan) on table public.users_profile to authenticated;
grant SELECT (plan_expires_at) on table public.users_profile to authenticated;
grant SELECT (plan_interval) on table public.users_profile to authenticated;
grant SELECT (role) on table public.users_profile to authenticated;
grant SELECT (stripe_customer_id) on table public.users_profile to authenticated;
grant SELECT (suspended_until) on table public.users_profile to authenticated;
grant SELECT (updated_at) on table public.users_profile to authenticated;
grant UPDATE (updated_at) on table public.users_profile to authenticated;

-- ── GRANTURI PE FUNCTII ───────────────────────────────────
grant execute on function privat.cheie_integrari() to service_role;
grant execute on function privat.cripteaza(p_val text) to service_role;
grant execute on function privat.cripteaza_config(p_cfg jsonb, p_cai text[]) to anon;
grant execute on function privat.cripteaza_config(p_cfg jsonb, p_cai text[]) to authenticated;
grant execute on function privat.cripteaza_config(p_cfg jsonb, p_cai text[]) to service_role;
grant execute on function privat.cripteaza_rand(p_rand jsonb) to anon;
grant execute on function privat.cripteaza_rand(p_rand jsonb) to authenticated;
grant execute on function privat.cripteaza_rand(p_rand jsonb) to service_role;
grant execute on function privat.decripteaza(p_val text) to service_role;
grant execute on function privat.decripteaza_config(p_cfg jsonb, p_cai text[]) to anon;
grant execute on function privat.decripteaza_config(p_cfg jsonb, p_cai text[]) to authenticated;
grant execute on function privat.decripteaza_config(p_cfg jsonb, p_cai text[]) to service_role;
grant execute on function privat.pazeste_secretele(vechi jsonb, nou jsonb) to service_role;
grant execute on function privat.sursa_anonimizata(p jsonb) to authenticated;
grant execute on function privat.sursa_anonimizata(p jsonb) to service_role;
grant execute on function public.aboutyou_ceas_pentru_listare(p_business_id uuid, p_style_key text, p_listare_id uuid, p_dorit text) to service_role;
grant execute on function public.aboutyou_ceas_pentru_reasertare(p_business_id uuid, p_style_key text, p_generatie_asteptata integer) to service_role;
grant execute on function public.aboutyou_ceas_urmator(p_business_id uuid, p_style_key text, p_dorit text) to service_role;
grant execute on function public.aboutyou_elibereaza_anulari(p_business_id uuid, p_order_number text, p_linii jsonb) to service_role;
grant execute on function public.aboutyou_generatie_noua(p_listing_id uuid) to service_role;
grant execute on function public.aboutyou_incheie_scoaterea(p_business_id uuid, p_style_key text, p_generatie integer) to service_role;
grant execute on function public.aboutyou_marcheaza_aprobarea() to service_role;
grant execute on function public.aboutyou_marcheaza_listarea() to service_role;
grant execute on function public.aboutyou_marcheaza_modificarea() to service_role;
grant execute on function public.aboutyou_marcheaza_varianta() to service_role;
grant execute on function public.aboutyou_repune_stoc_retur(p_business_id uuid, p_retur_id uuid) to service_role;
grant execute on function public.aboutyou_salveaza_listarea(p_business_id uuid, p_style_key text, p_product_id uuid, p_campuri jsonb, p_randuri jsonb, p_listare_asteptata uuid) to service_role;
grant execute on function public.aboutyou_salveaza_variante(p_business_id uuid, p_listing_id uuid, p_randuri jsonb) to service_role;
grant execute on function public.adauga_stoc_rezervat(p_order_id uuid, p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.agregeaza_analitice(p_zile integer) to service_role;
grant execute on function public.ajusteaza_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.analitice_sarea_zilei() to service_role;
grant execute on function public.aplica_praguri_oferta(p_business uuid, p_oferta uuid, p_scope text, p_produse uuid[], p_categorii text[], p_praguri jsonb, p_activa boolean) to authenticated;
grant execute on function public.aplica_praguri_oferta(p_business uuid, p_oferta uuid, p_scope text, p_produse uuid[], p_categorii text[], p_praguri jsonb, p_activa boolean) to service_role;
grant execute on function public.aplica_tranzitia_comenzii(p_order_id uuid, p_status text, p_payment_status text, p_business_id uuid, p_elibereaza_stoc boolean) to service_role;
grant execute on function public.blocheaza_domeniu_platforma() to anon;
grant execute on function public.blocheaza_domeniu_platforma() to authenticated;
grant execute on function public.blocheaza_domeniu_platforma() to service_role;
grant execute on function public.blocheaza_escaladare_users_profile() to anon;
grant execute on function public.blocheaza_escaladare_users_profile() to authenticated;
grant execute on function public.blocheaza_escaladare_users_profile() to service_role;
grant execute on function public.blog_actualizeaza_taxonomia(p_fel text, p_id uuid, p_rand jsonb) to service_role;
grant execute on function public.blog_anuleaza_confirmare(p_email text, p_token_hash text) to service_role;
grant execute on function public.blog_articole_admin(p_de_la integer, p_cate integer, p_cauta text, p_stare text) to service_role;
grant execute on function public.blog_articole_pentru_feed(p_cate integer) to anon;
grant execute on function public.blog_articole_pentru_feed(p_cate integer) to authenticated;
grant execute on function public.blog_articole_pentru_feed(p_cate integer) to service_role;
grant execute on function public.blog_categorii_folosite() to anon;
grant execute on function public.blog_categorii_folosite() to authenticated;
grant execute on function public.blog_categorii_folosite() to service_role;
grant execute on function public.blog_cere_confirmare(p_email text, p_token_hash text, p_expira_la timestamp with time zone, p_sursa text) to service_role;
grant execute on function public.blog_confirma(p_token_hash text, p_ip text) to service_role;
grant execute on function public.blog_continut_atins() to service_role;
grant execute on function public.blog_creeaza_articol(p_rand jsonb, p_etichete jsonb) to service_role;
grant execute on function public.blog_creste_citirile(p_slug text) to service_role;
grant execute on function public.blog_curata_abonari_neconfirmate(p_zile integer) to service_role;
grant execute on function public.blog_dezaboneaza(p_unsub_token text) to service_role;
grant execute on function public.blog_etichete_admin(p_de_la integer, p_cate integer, p_cauta text) to service_role;
grant execute on function public.blog_etichete_folosite() to anon;
grant execute on function public.blog_etichete_folosite() to authenticated;
grant execute on function public.blog_etichete_folosite() to service_role;
grant execute on function public.blog_muta_taxonomia(p_fel text, p_slug_vechi text, p_slug_nou text) to service_role;
grant execute on function public.blog_o_singura_vitrina() to service_role;
grant execute on function public.blog_restaureaza_versiune(p_articol uuid, p_versiune uuid, p_versiune_asteptata bigint, p_salvat_de uuid, p_minute integer, p_versiuni integer) to service_role;
grant execute on function public.blog_salveaza_articol(p_id uuid, p_rand jsonb, p_etichete jsonb, p_salvat_de uuid, p_versiuni integer, p_versiune_asteptata bigint, p_creeaza_versiune boolean) to service_role;
grant execute on function public.blog_sterge_articol(p_id uuid) to service_role;
grant execute on function public.blog_sterge_eticheta(p_id uuid) to service_role;
grant execute on function public.blog_sterge_taxonomia(p_fel text, p_id uuid) to service_role;
grant execute on function public.blog_subiectele_autorului(p_autor uuid) to anon;
grant execute on function public.blog_subiectele_autorului(p_autor uuid) to authenticated;
grant execute on function public.blog_subiectele_autorului(p_autor uuid) to service_role;
grant execute on function public.brand_salveaza_detalii(p_business uuid, p_nume text, p_logo text, p_descriere text) to authenticated;
grant execute on function public.brand_salveaza_detalii(p_business uuid, p_nume text, p_logo text, p_descriere text) to service_role;
grant execute on function public.canale_vanzare(p_business uuid) to authenticated;
grant execute on function public.canale_vanzare(p_business uuid) to service_role;
grant execute on function public.carduri_secundare(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to authenticated;
grant execute on function public.carduri_secundare(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to service_role;
grant execute on function public.catalog_aplica_proiectii(p_randuri jsonb) to service_role;
grant execute on function public.catalog_branduri(p_business uuid, p_fara_imagini boolean, p_fara_stoc_ascuns boolean) to service_role;
grant execute on function public.catalog_bucati_cod(p_cuvinte text[]) to service_role;
grant execute on function public.catalog_candidati(p_business uuid, p_cuvinte text[], p_filtre jsonb) to service_role;
grant execute on function public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer) to anon;
grant execute on function public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer) to authenticated;
grant execute on function public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer) to service_role;
grant execute on function public.catalog_fara_stoc(p_id uuid) to service_role;
grant execute on function public.catalog_pagina(p_business uuid, p_filtre jsonb, p_limit integer, p_offset integer) to anon;
grant execute on function public.catalog_pagina(p_business uuid, p_filtre jsonb, p_limit integer, p_offset integer) to authenticated;
grant execute on function public.catalog_pagina(p_business uuid, p_filtre jsonb, p_limit integer, p_offset integer) to service_role;
grant execute on function public.catalog_randuri(p_business uuid, p_spec jsonb) to anon;
grant execute on function public.catalog_randuri(p_business uuid, p_spec jsonb) to authenticated;
grant execute on function public.catalog_randuri(p_business uuid, p_spec jsonb) to service_role;
grant execute on function public.catalog_reface_cuvinte(p_business uuid) to service_role;
grant execute on function public.catalog_scrie_rezumat(p_randuri jsonb) to service_role;
grant execute on function public.catalog_verifica(p_esantion integer) to service_role;
grant execute on function public.categorii_ascunse(p_business uuid) to service_role;
grant execute on function public.ceasul_bazei() to service_role;
grant execute on function public.claim_discount_use(p_discount_id uuid, p_customer_phone text, p_customer_email text) to service_role;
grant execute on function public.comanda_incasata(p_status text, p_payment_status text, p_payment_method text) to anon;
grant execute on function public.comanda_incasata(p_status text, p_payment_status text, p_payment_method text) to authenticated;
grant execute on function public.comanda_incasata(p_status text, p_payment_status text, p_payment_method text) to service_role;
grant execute on function public.combinatie_aprinsa(p_combinatie jsonb) to authenticated;
grant execute on function public.combinatie_aprinsa(p_combinatie jsonb) to service_role;
grant execute on function public.comenzi_pe_judet(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to authenticated;
grant execute on function public.comenzi_pe_judet(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to service_role;
grant execute on function public.consuma_limita(p_cheie text, p_limita integer, p_fereastra_sec integer, p_blocare_sec integer, p_cost integer) to service_role;
grant execute on function public.consuma_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.consuma_stoc_marketplace(p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.cont_anuleaza_comanda(p_business uuid, p_cont uuid, p_order uuid) to service_role;
grant execute on function public.cont_buget_email_epuizat(p_business uuid) to service_role;
grant execute on function public.cont_cate_conturi(p_business uuid) to service_role;
grant execute on function public.cont_cere_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid, p_minute integer, p_ip text, p_provocare_hash text, p_parola_hash text) to service_role;
grant execute on function public.cont_comanda_mea(p_business uuid, p_cont uuid, p_order uuid) to service_role;
grant execute on function public.cont_comenzile_mele(p_business uuid, p_cont uuid, p_limita integer, p_decalaj integer, p_cautare text, p_stare text, p_de_la timestamp with time zone, p_pana_la timestamp with time zone) to service_role;
grant execute on function public.cont_contactele_mele(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_curatenie() to service_role;
grant execute on function public.cont_dispozitiv_adauga(p_business uuid, p_cont uuid, p_jeton_hash text, p_zile integer) to service_role;
grant execute on function public.cont_dispozitiv_cunoscut(p_business uuid, p_cont uuid, p_jeton_hash text) to service_role;
grant execute on function public.cont_dupa_email(p_email text) to service_role;
grant execute on function public.cont_export(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_facturile_mele(p_business uuid, p_cont uuid, p_limita integer, p_decalaj integer) to service_role;
grant execute on function public.cont_iesi_de_peste_tot(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_incercare_parola(p_business uuid, p_cont uuid, p_ip text) to service_role;
grant execute on function public.cont_incercare_reusita(p_business uuid, p_id bigint) to service_role;
grant execute on function public.cont_intrare_cu_parola(p_business uuid, p_cont uuid, p_ip text) to service_role;
grant execute on function public.cont_intrare_esuata(p_business uuid, p_cont uuid, p_ip text) to service_role;
grant execute on function public.cont_intrari_recente(p_business uuid) to service_role;
grant execute on function public.cont_leaga_comanda_plasata(p_business uuid, p_cont uuid, p_order uuid) to service_role;
grant execute on function public.cont_maturare(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_panou_chei(p_business uuid, p_chei text[]) to service_role;
grant execute on function public.cont_panou_comanda_de_legat(p_business uuid, p_cont uuid, p_numar text) to service_role;
grant execute on function public.cont_panou_conturile_comenzilor(p_business uuid, p_orders uuid[]) to service_role;
grant execute on function public.cont_panou_dezleaga_comanda(p_business uuid, p_cont uuid, p_order uuid) to service_role;
grant execute on function public.cont_panou_fisa(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_panou_iesire(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_panou_leaga_comanda(p_business uuid, p_cont uuid, p_order uuid) to service_role;
grant execute on function public.cont_panou_lista(p_business uuid, p_cautare text, p_stare text, p_ordine text, p_limita integer, p_decalaj integer) to service_role;
grant execute on function public.cont_panou_reactiveaza(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_panou_sterge(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_panou_sumar(p_business uuid) to service_role;
grant execute on function public.cont_panou_suspenda(p_business uuid, p_cont uuid, p_motiv text) to service_role;
grant execute on function public.cont_parola_contului(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_parola_pentru_intrare(p_business uuid, p_email text, p_ip text) to service_role;
grant execute on function public.cont_poza(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_poza_salveaza(p_business uuid, p_cont uuid, p_imagine_b64 text) to service_role;
grant execute on function public.cont_poza_sterge(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_preferinte(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_preferinte_schimba(p_business uuid, p_cont uuid, p_canal text, p_vrea boolean) to service_role;
grant execute on function public.cont_profil(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_profil_salveaza(p_business uuid, p_cont uuid, p_nume text, p_telefon text, p_judet text, p_localitate text, p_adresa text, p_cod_postal text) to service_role;
grant execute on function public.cont_raportul_comenzilor(p_business uuid, p_cont uuid, p_cautare text, p_stare text, p_de_la timestamp with time zone, p_pana_la timestamp with time zone, p_limita integer) to service_role;
grant execute on function public.cont_retrimite_cod(p_business uuid, p_provocare_hash text, p_cod_hash text, p_minute integer, p_ip text) to service_role;
grant execute on function public.cont_retururile_mele(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_rezumat(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_rupe_legaturile(bid uuid, p_keys text[]) to authenticated;
grant execute on function public.cont_rupe_legaturile(bid uuid, p_keys text[]) to service_role;
grant execute on function public.cont_schimba_parola(p_business uuid, p_cont uuid, p_parola_hash text, p_ip text) to service_role;
grant execute on function public.cont_sesiune_creeaza(p_business uuid, p_cont uuid, p_jeton_hash text, p_ip inet) to service_role;
grant execute on function public.cont_sesiune_incheie(p_business uuid, p_jeton_hash text) to service_role;
grant execute on function public.cont_sesiune_roteste(p_business uuid, p_jeton_vechi text, p_jeton_nou text) to service_role;
grant execute on function public.cont_sesiune_verifica(p_business uuid, p_jeton_hash text) to service_role;
grant execute on function public.cont_sterge(p_business uuid, p_cont uuid) to service_role;
grant execute on function public.cont_sterge_contact(p_business uuid, p_cont uuid, p_fel text, p_valoare text) to service_role;
grant execute on function public.cont_verifica_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid) to service_role;
grant execute on function public.cont_verifica_provocare(p_business uuid, p_provocare_hash text, p_cod_hash text, p_parola_hash text, p_ip text) to service_role;
grant execute on function public.cont_verifica_suspendarea(p_business uuid, p_cont uuid, p_ip text) to service_role;
grant execute on function public.cosuri_abandonate_grafic(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to authenticated;
grant execute on function public.cosuri_abandonate_grafic(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to service_role;
grant execute on function public.cosuri_abandonate_palnie(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to authenticated;
grant execute on function public.cosuri_abandonate_palnie(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to service_role;
grant execute on function public.cosuri_abandonate_produse(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer, p_limita integer) to authenticated;
grant execute on function public.cosuri_abandonate_produse(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer, p_limita integer) to service_role;
grant execute on function public.cosuri_abandonate_sumar(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to authenticated;
grant execute on function public.cosuri_abandonate_sumar(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) to service_role;
grant execute on function public.curata_analitice_brute(p_pastreaza_zile integer, p_max integer) to service_role;
grant execute on function public.curata_limite() to service_role;
grant execute on function public.curata_ritm_extern() to service_role;
grant execute on function public.customer_activity(bid uuid, cust_key text, page_limit integer) to authenticated;
grant execute on function public.customer_activity(bid uuid, cust_key text, page_limit integer) to service_role;
grant execute on function public.customer_add_manual(bid uuid, p_name text, p_email text, p_phone text, p_address text, p_city text, p_county text, p_postcode text) to authenticated;
grant execute on function public.customer_add_manual(bid uuid, p_name text, p_email text, p_phone text, p_address text, p_city text, p_county text, p_postcode text) to service_role;
grant execute on function public.customer_anonymize(bid uuid, p_keys text[]) to authenticated;
grant execute on function public.customer_anonymize(bid uuid, p_keys text[]) to service_role;
grant execute on function public.customer_delete_contact(bid uuid, p_key text) to authenticated;
grant execute on function public.customer_delete_contact(bid uuid, p_key text) to service_role;
grant execute on function public.customer_filter_options(bid uuid) to authenticated;
grant execute on function public.customer_filter_options(bid uuid) to service_role;
grant execute on function public.customer_in_segment(seg text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, vip_lei numeric) to authenticated;
grant execute on function public.customer_in_segment(seg text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, vip_lei numeric) to service_role;
grant execute on function public.customer_orders(bid uuid, cust_key text, page_limit integer, page_offset integer) to authenticated;
grant execute on function public.customer_orders(bid uuid, cust_key text, page_limit integer, page_offset integer) to service_role;
grant execute on function public.customer_segment_counts(bid uuid, p_vip_lei numeric) to authenticated;
grant execute on function public.customer_segment_counts(bid uuid, p_vip_lei numeric) to service_role;
grant execute on function public.customer_segment_sizes(bid uuid) to authenticated;
grant execute on function public.customer_segment_sizes(bid uuid) to service_role;
grant execute on function public.customers_aggregate(bid uuid, search text, sort_key text, page_limit integer, page_offset integer, p_segment text, p_valoare_min numeric, p_valoare_max numeric, p_vip_lei numeric, p_judet text, p_canal text, p_chei text[]) to authenticated;
grant execute on function public.customers_aggregate(bid uuid, search text, sort_key text, page_limit integer, page_offset integer, p_segment text, p_valoare_min numeric, p_valoare_max numeric, p_vip_lei numeric, p_judet text, p_canal text, p_chei text[]) to service_role;
grant execute on function public.customers_merged(bid uuid) to authenticated;
grant execute on function public.customers_merged(bid uuid) to service_role;
grant execute on function public.customers_summary(bid uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone) to authenticated;
grant execute on function public.customers_summary(bid uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone) to service_role;
grant execute on function public.decrement_stock(p_product_id uuid, p_quantity integer) to service_role;
grant execute on function public.decrement_stock_batch(p_items jsonb) to service_role;
grant execute on function public.decrement_variant_stock_batch(p_items jsonb) to service_role;
grant execute on function public.discount_customer_key(customer_phone text, customer_email text) to anon;
grant execute on function public.discount_customer_key(customer_phone text, customer_email text) to authenticated;
grant execute on function public.discount_customer_key(customer_phone text, customer_email text) to service_role;
grant execute on function public.discount_orders_fara_legatura(bid uuid) to authenticated;
grant execute on function public.discount_orders_fara_legatura(bid uuid) to service_role;
grant execute on function public.discount_state(p_is_active boolean, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_max_uses integer, p_uses_count integer) to anon;
grant execute on function public.discount_state(p_is_active boolean, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_max_uses integer, p_uses_count integer) to authenticated;
grant execute on function public.discount_state(p_is_active boolean, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_max_uses integer, p_uses_count integer) to service_role;
grant execute on function public.discount_state_counts(bid uuid, search text) to authenticated;
grant execute on function public.discount_state_counts(bid uuid, search text) to service_role;
grant execute on function public.discount_stats(bid uuid) to authenticated;
grant execute on function public.discount_stats(bid uuid) to service_role;
grant execute on function public.discount_totaluri(bid uuid) to authenticated;
grant execute on function public.discount_totaluri(bid uuid) to service_role;
grant execute on function public.discounts_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) to authenticated;
grant execute on function public.discounts_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) to service_role;
grant execute on function public.domeniu_pentru_proxy(p_domenii text[]) to anon;
grant execute on function public.domeniu_pentru_proxy(p_domenii text[]) to authenticated;
grant execute on function public.domeniu_pentru_proxy(p_domenii text[]) to service_role;
grant execute on function public.easysales_elibereaza_emiterea(p_business uuid, p_zavor uuid) to service_role;
grant execute on function public.easysales_fara_stoc(p jsonb) to service_role;
grant execute on function public.easysales_ia_emiterea(p_business uuid, p_versiune_vazuta bigint, p_lease_sec integer) to service_role;
grant execute on function public.easysales_marcheaza_categoria() to service_role;
grant execute on function public.easysales_marcheaza_comanda() to service_role;
grant execute on function public.easysales_marcheaza_produsul() to service_role;
grant execute on function public.easysales_plasa_legaturilor(p_business uuid, p_limita integer) to service_role;
grant execute on function public.easysales_pune_catalogul_in_coada(p_business uuid, p_ops text[]) to service_role;
grant execute on function public.easysales_pune_in_coada(p_business uuid, p_op text, p_cheie text, p_prioritate integer) to service_role;
grant execute on function public.easysales_revendica_catalogul(p_business uuid, p_ops text[], p_limita integer, p_lease interval) to service_role;
grant execute on function public.easysales_schimba_stapanul(p_business uuid, p_order uuid, p_stapan text) to service_role;
grant execute on function public.easysales_scrie_tokenul(p_business uuid, p_zavor uuid, p_patch jsonb) to service_role;
grant execute on function public.easysales_se_stampileaza(p_business uuid, p_order_source jsonb, p_shipping jsonb, p_items jsonb) to service_role;
grant execute on function public.easysales_stampileaza_comanda() to service_role;
grant execute on function public.easysales_stampileaza_existenta(p_business uuid, p_order uuid) to service_role;
grant execute on function public.easysales_variante_pe(p jsonb, p_chei text[]) to service_role;
grant execute on function public.edinio_revendica_conversii(limita integer) to service_role;
grant execute on function public.editeaza_comanda_atomic(p_order_id uuid, p_business_id uuid, p_patch jsonb, p_produse jsonb, p_variante jsonb, p_status_asteptat text, p_produse_minus jsonb, p_variante_minus jsonb, p_produse_necesar jsonb, p_variante_necesar jsonb) to service_role;
grant execute on function public.elibereaza_stoc_batch(p_items jsonb) to service_role;
grant execute on function public.elibereaza_stoc_comanda(p_order_id uuid) to service_role;
grant execute on function public.elibereaza_stoc_complet(p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.emag_awburi_de_urmarit(p_business_id uuid, p_limita integer) to service_role;
grant execute on function public.emag_comenzi_de_verificat_awb(p_business_id uuid, p_limita integer, p_de_la integer) to service_role;
grant execute on function public.emag_familie_noua() to service_role;
grant execute on function public.emag_oferte_legate_stramb(p_business_id uuid, p_limita integer) to service_role;
grant execute on function public.emag_produse_noi_nepublicate(p_business_id uuid, p_ore integer, p_limita integer, p_de_cand timestamp with time zone) to service_role;
grant execute on function public.emag_ridica_sirurile(p_oferta bigint, p_familie bigint) to service_role;
grant execute on function public.emag_stinge_propagarea(p_business_id uuid, p_ceruta_la text) to service_role;
grant execute on function public.email_marketing_pune_la_coada() to service_role;
grant execute on function public.email_marketing_revendica(limita integer) to service_role;
grant execute on function public.fara_diacritice(t text) to authenticated;
grant execute on function public.fara_diacritice(t text) to service_role;
grant execute on function public.fereastra_vanzari(p_fel text, p_de_la date, p_pana_la date) to authenticated;
grant execute on function public.fereastra_vanzari(p_fel text, p_de_la date, p_pana_la date) to service_role;
grant execute on function public.genereaza_schema_baseline() to service_role;
grant execute on function public.handle_new_user() to service_role;
grant execute on function public.handle_support_message_insert() to service_role;
grant execute on function public.handle_updated_at() to anon;
grant execute on function public.handle_updated_at() to authenticated;
grant execute on function public.handle_updated_at() to service_role;
grant execute on function public.ia_jeton_extern(p_cheie text, p_limita integer, p_fereastra_ms integer) to service_role;
grant execute on function public.inceput_fereastra_ro(p_zile integer, p_deplasare integer) to anon;
grant execute on function public.inceput_fereastra_ro(p_zile integer, p_deplasare integer) to authenticated;
grant execute on function public.inceput_fereastra_ro(p_zile integer, p_deplasare integer) to service_role;
grant execute on function public.incheie_operatie_externa(p_id uuid, p_business_id uuid, p_stare text, p_referinta_externa text, p_detalii jsonb, p_eroare text) to service_role;
grant execute on function public.increment_offer_stats(p_offer_id uuid, p_impressions integer, p_conversions integer, p_revenue numeric) to service_role;
grant execute on function public.increment_referral_balance(p_user_id uuid, p_amount integer) to service_role;
grant execute on function public.increment_tool_views(tool_id uuid) to service_role;
grant execute on function public.is_admin() to anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_admin() to service_role;
grant execute on function public.is_blog_editor() to service_role;
grant execute on function public.jsonb_merge_config(p_business_id uuid, p_column text, p_patch jsonb) to service_role;
grant execute on function public.marcheaza_operatie_anulata(p_business_id uuid, p_cheie text) to service_role;
grant execute on function public.mark_payout_complete(p_user_id uuid, p_amount integer) to service_role;
grant execute on function public.next_order_number(p_business_id uuid) to service_role;
grant execute on function public.normalize_phone(raw text) to anon;
grant execute on function public.normalize_phone(raw text) to authenticated;
grant execute on function public.normalize_phone(raw text) to service_role;
grant execute on function public.numar_produse_si_comenzi() to service_role;
grant execute on function public.numar_produse_sub_prag(p_business uuid, p_prag integer) to authenticated;
grant execute on function public.numar_produse_sub_prag(p_business uuid, p_prag integer) to service_role;
grant execute on function public.numara_ofertele_emag(p_business_id uuid) to service_role;
grant execute on function public.oferte_de_anuntat_fara_stoc(plafon integer) to service_role;
grant execute on function public.offer_state(p_is_active boolean, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone) to anon;
grant execute on function public.offer_state(p_is_active boolean, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone) to authenticated;
grant execute on function public.offer_state(p_is_active boolean, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone) to service_role;
grant execute on function public.offer_state_counts(bid uuid, search text) to authenticated;
grant execute on function public.offer_state_counts(bid uuid, search text) to service_role;
grant execute on function public.offer_stoc(bid uuid) to authenticated;
grant execute on function public.offer_stoc(bid uuid) to service_role;
grant execute on function public.offer_totaluri(bid uuid) to authenticated;
grant execute on function public.offer_totaluri(bid uuid) to service_role;
grant execute on function public.offers_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) to authenticated;
grant execute on function public.offers_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) to service_role;
grant execute on function public.olx_roteste_tokenul(p_business_id uuid, p_vazut timestamp with time zone, p_patch jsonb) to service_role;
grant execute on function public.olx_seteaza_categoria(p_business_id uuid, p_categorie text, p_intrare jsonb) to service_role;
grant execute on function public.order_customer_key(customer_phone text, customer_email text, order_id uuid) to anon;
grant execute on function public.order_customer_key(customer_phone text, customer_email text, order_id uuid) to authenticated;
grant execute on function public.order_customer_key(customer_phone text, customer_email text, order_id uuid) to service_role;
grant execute on function public.orders_county_counts(bid uuid) to anon;
grant execute on function public.orders_county_counts(bid uuid) to authenticated;
grant execute on function public.orders_county_counts(bid uuid) to service_role;
grant execute on function public.orders_daily_revenue(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to anon;
grant execute on function public.orders_daily_revenue(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to authenticated;
grant execute on function public.orders_daily_revenue(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to service_role;
grant execute on function public.orders_revenue_sum(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to anon;
grant execute on function public.orders_revenue_sum(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to authenticated;
grant execute on function public.orders_revenue_sum(bid uuid, t_from timestamp with time zone, t_to timestamp with time zone) to service_role;
grant execute on function public.orders_status_counts(bid uuid) to anon;
grant execute on function public.orders_status_counts(bid uuid) to authenticated;
grant execute on function public.orders_status_counts(bid uuid) to service_role;
grant execute on function public.orders_venit_zilnic(bid uuid, p_zile integer, p_deplasare integer) to anon;
grant execute on function public.orders_venit_zilnic(bid uuid, p_zile integer, p_deplasare integer) to authenticated;
grant execute on function public.orders_venit_zilnic(bid uuid, p_zile integer, p_deplasare integer) to service_role;
grant execute on function public.palnia_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to authenticated;
grant execute on function public.palnia_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to service_role;
grant execute on function public.panou_carduri(p_business uuid) to authenticated;
grant execute on function public.panou_carduri(p_business uuid) to service_role;
grant execute on function public.pepita_stampileaza_listarea() to service_role;
grant execute on function public.posta_aloca_cod(p_business_id uuid) to service_role;
grant execute on function public.proba_stoc() to service_role;
grant execute on function public.produse_branduri(p_business uuid) to authenticated;
grant execute on function public.produse_branduri(p_business uuid) to service_role;
grant execute on function public.produse_nesincronizate_emag(p_business_id uuid, p_rabdare interval, p_limita integer, p_amprente jsonb) to service_role;
grant execute on function public.produse_redenumeste_brandul(p_business uuid, p_vechi text, p_nou text) to authenticated;
grant execute on function public.produse_redenumeste_brandul(p_business uuid, p_vechi text, p_nou text) to service_role;
grant execute on function public.produse_seteaza_brandul(p_business uuid, p_ids uuid[], p_brand text) to authenticated;
grant execute on function public.produse_seteaza_brandul(p_business uuid, p_ids uuid[], p_brand text) to service_role;
grant execute on function public.produse_sub_prag(p_business uuid, p_prag integer) to authenticated;
grant execute on function public.produse_sub_prag(p_business uuid, p_prag integer) to service_role;
grant execute on function public.produse_vandute(bid uuid, categorii text[], exclude_ids uuid[], p_limit integer, zile integer) to authenticated;
grant execute on function public.produse_vandute(bid uuid, categorii text[], exclude_ids uuid[], p_limit integer, zile integer) to service_role;
grant execute on function public.pune_pauza_ritm_extern(p_cheie text, p_ms integer) to service_role;
grant execute on function public.reclaim_order_discount(p_order_id uuid) to service_role;
grant execute on function public.redactorii_blogului() to service_role;
grant execute on function public.release_discount_claim(p_use_id uuid) to service_role;
grant execute on function public.release_order_discount(p_order_id uuid) to service_role;
grant execute on function public.repretuieste_pachetele_cu(p_component_id uuid) to service_role;
grant execute on function public.reserve_discount_for_customer(p_discount_id uuid, p_customer_key text) to service_role;
grant execute on function public.reserve_payout_balance(p_user_id uuid, p_amount integer) to service_role;
grant execute on function public.reseteaza_limita(p_cheie text) to service_role;
grant execute on function public.restaureaza_variante_batch(p_items jsonb) to service_role;
grant execute on function public.revendica_din_coada(p_coada text, p_limita integer, p_lease interval) to service_role;
grant execute on function public.revendica_stoc_batch(p_items jsonb) to service_role;
grant execute on function public.revendica_stoc_comanda(p_order_id uuid) to service_role;
grant execute on function public.revendica_stoc_complet(p_produse jsonb, p_variante jsonb) to service_role;
grant execute on function public.rezerva_operatie_externa(p_business_id uuid, p_order_id uuid, p_fel text, p_furnizor text, p_cheie text, p_tinta text) to service_role;
grant execute on function public.saga_elibereaza_apelul(p_business_id uuid, p_detinator uuid) to service_role;
grant execute on function public.saga_ocupa_apelul(p_business_id uuid, p_detinator uuid, p_secunde integer) to service_role;
grant execute on function public.saga_roteste_cheia(p_business_id uuid, p_cheie_veche text, p_cheie_noua text) to service_role;
grant execute on function public.scade_din_rezervat(p_rez jsonb, p_produse_minus jsonb, p_variante_minus jsonb, p_produse_necesar jsonb, p_variante_necesar jsonb) to service_role;
grant execute on function public.scade_variante_raportat(p_items jsonb) to service_role;
grant execute on function public.scrie_variante_daca_neschimbat(p_business uuid, p_product uuid, p_asteptat jsonb, p_nou jsonb) to service_role;
grant execute on function public.semnatura_cuvant(w text) to anon;
grant execute on function public.semnatura_cuvant(w text) to authenticated;
grant execute on function public.semnatura_cuvant(w text) to service_role;
grant execute on function public.set_updated_at() to anon;
grant execute on function public.set_updated_at() to authenticated;
grant execute on function public.set_updated_at() to service_role;
grant execute on function public.site_analytics_breakdown(bid uuid, t_from timestamp with time zone) to anon;
grant execute on function public.site_analytics_breakdown(bid uuid, t_from timestamp with time zone) to authenticated;
grant execute on function public.site_analytics_breakdown(bid uuid, t_from timestamp with time zone) to service_role;
grant execute on function public.site_analytics_breakdown_zile(bid uuid, p_zile integer) to anon;
grant execute on function public.site_analytics_breakdown_zile(bid uuid, p_zile integer) to authenticated;
grant execute on function public.site_analytics_breakdown_zile(bid uuid, p_zile integer) to service_role;
grant execute on function public.sms_audienta_rezumat(p_business uuid, p_filtre jsonb) to service_role;
grant execute on function public.sms_audienta_toti(p_business uuid, p_filtre jsonb) to service_role;
grant execute on function public.sms_campanie_inchide_intrerupte(p_campaign uuid) to service_role;
grant execute on function public.sms_campanie_stare(p_campaign uuid) to service_role;
grant execute on function public.sms_ia_lot(p_campaign uuid, p_n integer) to service_role;
grant execute on function public.sms_pregateste_campanie(p_campaign uuid) to service_role;
grant execute on function public.sms_statistici(p_business uuid) to service_role;
grant execute on function public.sterge_comanda(p_order_id uuid, p_business_id uuid) to service_role;
grant execute on function public.stoc_combinatie(p_combinatie jsonb) to authenticated;
grant execute on function public.stoc_combinatie(p_combinatie jsonb) to service_role;
grant execute on function public.sync_product_stock_from_variants() to anon;
grant execute on function public.sync_product_stock_from_variants() to authenticated;
grant execute on function public.sync_product_stock_from_variants() to service_role;
grant execute on function public.themarketer_dezaboneaza(p_business uuid, p_emailuri text[], p_motiv text) to service_role;
grant execute on function public.themarketer_emailurile_clientilor(bid uuid, p_keys text[]) to service_role;
grant execute on function public.touch_customers() to anon;
grant execute on function public.touch_customers() to authenticated;
grant execute on function public.touch_customers() to service_role;
grant execute on function public.touch_stock_feed_sources() to anon;
grant execute on function public.touch_stock_feed_sources() to authenticated;
grant execute on function public.touch_stock_feed_sources() to service_role;
grant execute on function public.trafic_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to authenticated;
grant execute on function public.trafic_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to service_role;
grant execute on function public.trafic_pe_sursa(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to authenticated;
grant execute on function public.trafic_pe_sursa(p_business uuid, p_fel text, p_de_la date, p_pana_la date) to service_role;
grant execute on function public.trendyol_comenzi_de_facturat(p_business_id uuid, p_limita integer, p_de_la integer) to service_role;
grant execute on function public.trendyol_magazine_cu_loturi_deschise() to service_role;
grant execute on function public.trendyol_magazine_de_reconciliat() to service_role;
grant execute on function public.trendyol_repune_stoc_retur(p_business_id uuid, p_claim_item_id text) to service_role;
grant execute on function public.trg_catalog_cuvinte_murdar() to service_role;
grant execute on function public.trg_catalog_proiectie() to service_role;
grant execute on function public.trg_catalog_rezumat_murdar() to service_role;
grant execute on function public.trg_categorii_rezumat_murdar() to service_role;
grant execute on function public.trg_generatia_cozii() to service_role;
grant execute on function public.trg_repretuieste_pachetele() to service_role;
grant execute on function public.unaccent(regdictionary, text) to anon;
grant execute on function public.unaccent(regdictionary, text) to authenticated;
grant execute on function public.unaccent(regdictionary, text) to service_role;
grant execute on function public.unaccent(text) to anon;
grant execute on function public.unaccent(text) to authenticated;
grant execute on function public.unaccent(text) to service_role;
grant execute on function public.unaccent_init(internal) to anon;
grant execute on function public.unaccent_init(internal) to authenticated;
grant execute on function public.unaccent_init(internal) to service_role;
grant execute on function public.unaccent_lexize(internal, internal, internal, internal) to anon;
grant execute on function public.unaccent_lexize(internal, internal, internal, internal) to authenticated;
grant execute on function public.unaccent_lexize(internal, internal, internal, internal) to service_role;
grant execute on function public.update_domain_orders_updated_at() to anon;
grant execute on function public.update_domain_orders_updated_at() to authenticated;
grant execute on function public.update_domain_orders_updated_at() to service_role;
grant execute on function public.update_support_ticket_updated_at() to service_role;
grant execute on function public.update_tool_avg_rating() to anon;
grant execute on function public.update_tool_avg_rating() to authenticated;
grant execute on function public.update_tool_avg_rating() to service_role;
grant execute on function public.update_updated_at_column() to anon;
grant execute on function public.update_updated_at_column() to authenticated;
grant execute on function public.update_updated_at_column() to service_role;
grant execute on function public.vanzari_detaliu(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to authenticated;
grant execute on function public.vanzari_detaliu(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to service_role;
grant execute on function public.vanzari_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to authenticated;
grant execute on function public.vanzari_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) to service_role;
grant execute on function public.vezi_ritm_extern(p_cheie text, p_fereastra_ms integer) to service_role;

-- ── REVOCARI DE LA PUBLIC ─────────────────────────────────
-- Postgres da EXECUTE lui PUBLIC din oficiu la orice functie noua.
-- Fara randurile astea, un restore redeschide tot ce s-a inchis.
revoke execute on function privat.cheie_integrari() from public;
revoke execute on function privat.cont_awburile_comenzii(p_order uuid) from public;
revoke execute on function privat.cont_defalcarea_liniei(p_linie jsonb) from public;
revoke execute on function privat.cont_documentul_comenzii(o anyelement) from public;
revoke execute on function privat.cont_e_document_de_test(p_adresa text) from public;
revoke execute on function privat.cont_goleste_profilul() from public;
revoke execute on function privat.cont_inceputul_zilei() from public;
revoke execute on function privat.cont_ip_ascuns(p inet) from public;
revoke execute on function privat.cont_ip_sigur(p text) from public;
revoke execute on function privat.cont_normalizeaza(p_fel text, p_valoare text) from public;
revoke execute on function privat.cont_personalizarea_liniei(p_linie jsonb) from public;
revoke execute on function privat.cont_potrivire_destinatar(p_tipar text, p_nume text, p_telefon text, p_awburi text) from public;
revoke execute on function privat.cont_reguli_sesiune() from public;
revoke execute on function privat.cripteaza(p_val text) from public;
revoke execute on function privat.cripteaza_rand(p_rand jsonb) from public;
revoke execute on function privat.decripteaza(p_val text) from public;
revoke execute on function privat.pazeste_secretele(vechi jsonb, nou jsonb) from public;
revoke execute on function privat.sursa_anonimizata(p jsonb) from public;
revoke execute on function public.aboutyou_ceas_pentru_listare(p_business_id uuid, p_style_key text, p_listare_id uuid, p_dorit text) from public;
revoke execute on function public.aboutyou_ceas_pentru_reasertare(p_business_id uuid, p_style_key text, p_generatie_asteptata integer) from public;
revoke execute on function public.aboutyou_ceas_urmator(p_business_id uuid, p_style_key text, p_dorit text) from public;
revoke execute on function public.aboutyou_elibereaza_anulari(p_business_id uuid, p_order_number text, p_linii jsonb) from public;
revoke execute on function public.aboutyou_generatie_noua(p_listing_id uuid) from public;
revoke execute on function public.aboutyou_incheie_scoaterea(p_business_id uuid, p_style_key text, p_generatie integer) from public;
revoke execute on function public.aboutyou_marcheaza_aprobarea() from public;
revoke execute on function public.aboutyou_marcheaza_listarea() from public;
revoke execute on function public.aboutyou_marcheaza_modificarea() from public;
revoke execute on function public.aboutyou_marcheaza_varianta() from public;
revoke execute on function public.aboutyou_repune_stoc_retur(p_business_id uuid, p_retur_id uuid) from public;
revoke execute on function public.aboutyou_salveaza_listarea(p_business_id uuid, p_style_key text, p_product_id uuid, p_campuri jsonb, p_randuri jsonb, p_listare_asteptata uuid) from public;
revoke execute on function public.aboutyou_salveaza_variante(p_business_id uuid, p_listing_id uuid, p_randuri jsonb) from public;
revoke execute on function public.adauga_stoc_rezervat(p_order_id uuid, p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.agregeaza_analitice(p_zile integer) from public;
revoke execute on function public.ajusteaza_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.analitice_sarea_zilei() from public;
revoke execute on function public.aplica_praguri_oferta(p_business uuid, p_oferta uuid, p_scope text, p_produse uuid[], p_categorii text[], p_praguri jsonb, p_activa boolean) from public;
revoke execute on function public.aplica_tranzitia_comenzii(p_order_id uuid, p_status text, p_payment_status text, p_business_id uuid, p_elibereaza_stoc boolean) from public;
revoke execute on function public.blocheaza_escaladare_users_profile() from public;
revoke execute on function public.blog_actualizeaza_taxonomia(p_fel text, p_id uuid, p_rand jsonb) from public;
revoke execute on function public.blog_anuleaza_confirmare(p_email text, p_token_hash text) from public;
revoke execute on function public.blog_articole_admin(p_de_la integer, p_cate integer, p_cauta text, p_stare text) from public;
revoke execute on function public.blog_cere_confirmare(p_email text, p_token_hash text, p_expira_la timestamp with time zone, p_sursa text) from public;
revoke execute on function public.blog_confirma(p_token_hash text, p_ip text) from public;
revoke execute on function public.blog_continut_atins() from public;
revoke execute on function public.blog_creeaza_articol(p_rand jsonb, p_etichete jsonb) from public;
revoke execute on function public.blog_creste_citirile(p_slug text) from public;
revoke execute on function public.blog_curata_abonari_neconfirmate(p_zile integer) from public;
revoke execute on function public.blog_dezaboneaza(p_unsub_token text) from public;
revoke execute on function public.blog_etichete_admin(p_de_la integer, p_cate integer, p_cauta text) from public;
revoke execute on function public.blog_muta_taxonomia(p_fel text, p_slug_vechi text, p_slug_nou text) from public;
revoke execute on function public.blog_o_singura_vitrina() from public;
revoke execute on function public.blog_restaureaza_versiune(p_articol uuid, p_versiune uuid, p_versiune_asteptata bigint, p_salvat_de uuid, p_minute integer, p_versiuni integer) from public;
revoke execute on function public.blog_salveaza_articol(p_id uuid, p_rand jsonb, p_etichete jsonb, p_salvat_de uuid, p_versiuni integer, p_versiune_asteptata bigint, p_creeaza_versiune boolean) from public;
revoke execute on function public.blog_sterge_articol(p_id uuid) from public;
revoke execute on function public.blog_sterge_eticheta(p_id uuid) from public;
revoke execute on function public.blog_sterge_taxonomia(p_fel text, p_id uuid) from public;
revoke execute on function public.brand_salveaza_detalii(p_business uuid, p_nume text, p_logo text, p_descriere text) from public;
revoke execute on function public.canale_vanzare(p_business uuid) from public;
revoke execute on function public.carduri_secundare(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) from public;
revoke execute on function public.catalog_aplica_proiectii(p_randuri jsonb) from public;
revoke execute on function public.catalog_branduri(p_business uuid, p_fara_imagini boolean, p_fara_stoc_ascuns boolean) from public;
revoke execute on function public.catalog_bucati_cod(p_cuvinte text[]) from public;
revoke execute on function public.catalog_candidati(p_business uuid, p_cuvinte text[], p_filtre jsonb) from public;
revoke execute on function public.catalog_cauta(p_business uuid, p_cuvinte text[], p_filtre jsonb, p_plafon integer) from public;
revoke execute on function public.catalog_fara_stoc(p_id uuid) from public;
revoke execute on function public.catalog_pagina(p_business uuid, p_filtre jsonb, p_limit integer, p_offset integer) from public;
revoke execute on function public.catalog_randuri(p_business uuid, p_spec jsonb) from public;
revoke execute on function public.catalog_reface_cuvinte(p_business uuid) from public;
revoke execute on function public.catalog_scrie_rezumat(p_randuri jsonb) from public;
revoke execute on function public.catalog_verifica(p_esantion integer) from public;
revoke execute on function public.categorii_ascunse(p_business uuid) from public;
revoke execute on function public.ceasul_bazei() from public;
revoke execute on function public.claim_discount_use(p_discount_id uuid, p_customer_phone text, p_customer_email text) from public;
revoke execute on function public.combinatie_aprinsa(p_combinatie jsonb) from public;
revoke execute on function public.comenzi_pe_judet(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) from public;
revoke execute on function public.consuma_limita(p_cheie text, p_limita integer, p_fereastra_sec integer, p_blocare_sec integer, p_cost integer) from public;
revoke execute on function public.consuma_stoc_comanda_marketplace(p_order_id uuid, p_business_id uuid, p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.consuma_stoc_marketplace(p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.cont_anuleaza_comanda(p_business uuid, p_cont uuid, p_order uuid) from public;
revoke execute on function public.cont_buget_email_epuizat(p_business uuid) from public;
revoke execute on function public.cont_cate_conturi(p_business uuid) from public;
revoke execute on function public.cont_cere_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid, p_minute integer, p_ip text, p_provocare_hash text, p_parola_hash text) from public;
revoke execute on function public.cont_comanda_mea(p_business uuid, p_cont uuid, p_order uuid) from public;
revoke execute on function public.cont_comenzile_mele(p_business uuid, p_cont uuid, p_limita integer, p_decalaj integer, p_cautare text, p_stare text, p_de_la timestamp with time zone, p_pana_la timestamp with time zone) from public;
revoke execute on function public.cont_contactele_mele(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_curatenie() from public;
revoke execute on function public.cont_dispozitiv_adauga(p_business uuid, p_cont uuid, p_jeton_hash text, p_zile integer) from public;
revoke execute on function public.cont_dispozitiv_cunoscut(p_business uuid, p_cont uuid, p_jeton_hash text) from public;
revoke execute on function public.cont_dupa_email(p_email text) from public;
revoke execute on function public.cont_export(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_facturile_mele(p_business uuid, p_cont uuid, p_limita integer, p_decalaj integer) from public;
revoke execute on function public.cont_iesi_de_peste_tot(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_incercare_parola(p_business uuid, p_cont uuid, p_ip text) from public;
revoke execute on function public.cont_incercare_reusita(p_business uuid, p_id bigint) from public;
revoke execute on function public.cont_intrare_cu_parola(p_business uuid, p_cont uuid, p_ip text) from public;
revoke execute on function public.cont_intrare_esuata(p_business uuid, p_cont uuid, p_ip text) from public;
revoke execute on function public.cont_intrari_recente(p_business uuid) from public;
revoke execute on function public.cont_leaga_comanda_plasata(p_business uuid, p_cont uuid, p_order uuid) from public;
revoke execute on function public.cont_maturare(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_panou_chei(p_business uuid, p_chei text[]) from public;
revoke execute on function public.cont_panou_comanda_de_legat(p_business uuid, p_cont uuid, p_numar text) from public;
revoke execute on function public.cont_panou_conturile_comenzilor(p_business uuid, p_orders uuid[]) from public;
revoke execute on function public.cont_panou_dezleaga_comanda(p_business uuid, p_cont uuid, p_order uuid) from public;
revoke execute on function public.cont_panou_fisa(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_panou_iesire(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_panou_leaga_comanda(p_business uuid, p_cont uuid, p_order uuid) from public;
revoke execute on function public.cont_panou_lista(p_business uuid, p_cautare text, p_stare text, p_ordine text, p_limita integer, p_decalaj integer) from public;
revoke execute on function public.cont_panou_reactiveaza(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_panou_sterge(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_panou_sumar(p_business uuid) from public;
revoke execute on function public.cont_panou_suspenda(p_business uuid, p_cont uuid, p_motiv text) from public;
revoke execute on function public.cont_parola_contului(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_parola_pentru_intrare(p_business uuid, p_email text, p_ip text) from public;
revoke execute on function public.cont_poza(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_poza_salveaza(p_business uuid, p_cont uuid, p_imagine_b64 text) from public;
revoke execute on function public.cont_poza_sterge(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_preferinte(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_preferinte_schimba(p_business uuid, p_cont uuid, p_canal text, p_vrea boolean) from public;
revoke execute on function public.cont_profil(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_profil_salveaza(p_business uuid, p_cont uuid, p_nume text, p_telefon text, p_judet text, p_localitate text, p_adresa text, p_cod_postal text) from public;
revoke execute on function public.cont_raportul_comenzilor(p_business uuid, p_cont uuid, p_cautare text, p_stare text, p_de_la timestamp with time zone, p_pana_la timestamp with time zone, p_limita integer) from public;
revoke execute on function public.cont_retrimite_cod(p_business uuid, p_provocare_hash text, p_cod_hash text, p_minute integer, p_ip text) from public;
revoke execute on function public.cont_retururile_mele(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_rezumat(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_rupe_legaturile(bid uuid, p_keys text[]) from public;
revoke execute on function public.cont_schimba_parola(p_business uuid, p_cont uuid, p_parola_hash text, p_ip text) from public;
revoke execute on function public.cont_sesiune_creeaza(p_business uuid, p_cont uuid, p_jeton_hash text, p_ip inet) from public;
revoke execute on function public.cont_sesiune_incheie(p_business uuid, p_jeton_hash text) from public;
revoke execute on function public.cont_sesiune_roteste(p_business uuid, p_jeton_vechi text, p_jeton_nou text) from public;
revoke execute on function public.cont_sesiune_verifica(p_business uuid, p_jeton_hash text) from public;
revoke execute on function public.cont_sterge(p_business uuid, p_cont uuid) from public;
revoke execute on function public.cont_sterge_contact(p_business uuid, p_cont uuid, p_fel text, p_valoare text) from public;
revoke execute on function public.cont_verifica_cod(p_business uuid, p_scop text, p_fel text, p_destinatie_bruta text, p_cod_hash text, p_cont uuid) from public;
revoke execute on function public.cont_verifica_provocare(p_business uuid, p_provocare_hash text, p_cod_hash text, p_parola_hash text, p_ip text) from public;
revoke execute on function public.cont_verifica_suspendarea(p_business uuid, p_cont uuid, p_ip text) from public;
revoke execute on function public.cosuri_abandonate_grafic(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) from public;
revoke execute on function public.cosuri_abandonate_palnie(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) from public;
revoke execute on function public.cosuri_abandonate_produse(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer, p_limita integer) from public;
revoke execute on function public.cosuri_abandonate_sumar(p_business uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone, p_minute integer, p_zile integer) from public;
revoke execute on function public.curata_analitice_brute(p_pastreaza_zile integer, p_max integer) from public;
revoke execute on function public.curata_limite() from public;
revoke execute on function public.curata_ritm_extern() from public;
revoke execute on function public.customer_activity(bid uuid, cust_key text, page_limit integer) from public;
revoke execute on function public.customer_add_manual(bid uuid, p_name text, p_email text, p_phone text, p_address text, p_city text, p_county text, p_postcode text) from public;
revoke execute on function public.customer_anonymize(bid uuid, p_keys text[]) from public;
revoke execute on function public.customer_delete_contact(bid uuid, p_key text) from public;
revoke execute on function public.customer_filter_options(bid uuid) from public;
revoke execute on function public.customer_in_segment(seg text, order_count bigint, valid_order_count bigint, cancelled_count bigint, refunded_count bigint, orders_value numeric, first_order_at timestamp with time zone, last_order_at timestamp with time zone, vip_lei numeric) from public;
revoke execute on function public.customer_orders(bid uuid, cust_key text, page_limit integer, page_offset integer) from public;
revoke execute on function public.customer_segment_counts(bid uuid, p_vip_lei numeric) from public;
revoke execute on function public.customer_segment_sizes(bid uuid) from public;
revoke execute on function public.customers_aggregate(bid uuid, search text, sort_key text, page_limit integer, page_offset integer, p_segment text, p_valoare_min numeric, p_valoare_max numeric, p_vip_lei numeric, p_judet text, p_canal text, p_chei text[]) from public;
revoke execute on function public.customers_merged(bid uuid) from public;
revoke execute on function public.customers_summary(bid uuid, p_de_la timestamp with time zone, p_pana timestamp with time zone) from public;
revoke execute on function public.decrement_stock(p_product_id uuid, p_quantity integer) from public;
revoke execute on function public.decrement_stock_batch(p_items jsonb) from public;
revoke execute on function public.decrement_variant_stock_batch(p_items jsonb) from public;
revoke execute on function public.discount_orders_fara_legatura(bid uuid) from public;
revoke execute on function public.discount_state(p_is_active boolean, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_max_uses integer, p_uses_count integer) from public;
revoke execute on function public.discount_state_counts(bid uuid, search text) from public;
revoke execute on function public.discount_stats(bid uuid) from public;
revoke execute on function public.discount_totaluri(bid uuid) from public;
revoke execute on function public.discounts_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) from public;
revoke execute on function public.domeniu_pentru_proxy(p_domenii text[]) from public;
revoke execute on function public.easysales_elibereaza_emiterea(p_business uuid, p_zavor uuid) from public;
revoke execute on function public.easysales_fara_stoc(p jsonb) from public;
revoke execute on function public.easysales_ia_emiterea(p_business uuid, p_versiune_vazuta bigint, p_lease_sec integer) from public;
revoke execute on function public.easysales_marcheaza_categoria() from public;
revoke execute on function public.easysales_marcheaza_comanda() from public;
revoke execute on function public.easysales_marcheaza_produsul() from public;
revoke execute on function public.easysales_plasa_legaturilor(p_business uuid, p_limita integer) from public;
revoke execute on function public.easysales_pune_catalogul_in_coada(p_business uuid, p_ops text[]) from public;
revoke execute on function public.easysales_pune_in_coada(p_business uuid, p_op text, p_cheie text, p_prioritate integer) from public;
revoke execute on function public.easysales_revendica_catalogul(p_business uuid, p_ops text[], p_limita integer, p_lease interval) from public;
revoke execute on function public.easysales_schimba_stapanul(p_business uuid, p_order uuid, p_stapan text) from public;
revoke execute on function public.easysales_scrie_tokenul(p_business uuid, p_zavor uuid, p_patch jsonb) from public;
revoke execute on function public.easysales_se_stampileaza(p_business uuid, p_order_source jsonb, p_shipping jsonb, p_items jsonb) from public;
revoke execute on function public.easysales_stampileaza_comanda() from public;
revoke execute on function public.easysales_stampileaza_existenta(p_business uuid, p_order uuid) from public;
revoke execute on function public.easysales_variante_pe(p jsonb, p_chei text[]) from public;
revoke execute on function public.edinio_revendica_conversii(limita integer) from public;
revoke execute on function public.editeaza_comanda_atomic(p_order_id uuid, p_business_id uuid, p_patch jsonb, p_produse jsonb, p_variante jsonb, p_status_asteptat text, p_produse_minus jsonb, p_variante_minus jsonb, p_produse_necesar jsonb, p_variante_necesar jsonb) from public;
revoke execute on function public.elibereaza_stoc_batch(p_items jsonb) from public;
revoke execute on function public.elibereaza_stoc_comanda(p_order_id uuid) from public;
revoke execute on function public.elibereaza_stoc_complet(p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.emag_awburi_de_urmarit(p_business_id uuid, p_limita integer) from public;
revoke execute on function public.emag_comenzi_de_verificat_awb(p_business_id uuid, p_limita integer, p_de_la integer) from public;
revoke execute on function public.emag_familie_noua() from public;
revoke execute on function public.emag_oferte_legate_stramb(p_business_id uuid, p_limita integer) from public;
revoke execute on function public.emag_produse_noi_nepublicate(p_business_id uuid, p_ore integer, p_limita integer, p_de_cand timestamp with time zone) from public;
revoke execute on function public.emag_ridica_sirurile(p_oferta bigint, p_familie bigint) from public;
revoke execute on function public.emag_stinge_propagarea(p_business_id uuid, p_ceruta_la text) from public;
revoke execute on function public.email_marketing_pune_la_coada() from public;
revoke execute on function public.email_marketing_revendica(limita integer) from public;
revoke execute on function public.fara_diacritice(t text) from public;
revoke execute on function public.fereastra_vanzari(p_fel text, p_de_la date, p_pana_la date) from public;
revoke execute on function public.genereaza_schema_baseline() from public;
revoke execute on function public.handle_new_user() from public;
revoke execute on function public.handle_support_message_insert() from public;
revoke execute on function public.ia_jeton_extern(p_cheie text, p_limita integer, p_fereastra_ms integer) from public;
revoke execute on function public.incheie_operatie_externa(p_id uuid, p_business_id uuid, p_stare text, p_referinta_externa text, p_detalii jsonb, p_eroare text) from public;
revoke execute on function public.increment_offer_stats(p_offer_id uuid, p_impressions integer, p_conversions integer, p_revenue numeric) from public;
revoke execute on function public.increment_referral_balance(p_user_id uuid, p_amount integer) from public;
revoke execute on function public.increment_tool_views(tool_id uuid) from public;
revoke execute on function public.is_blog_editor() from public;
revoke execute on function public.jsonb_merge_config(p_business_id uuid, p_column text, p_patch jsonb) from public;
revoke execute on function public.marcheaza_operatie_anulata(p_business_id uuid, p_cheie text) from public;
revoke execute on function public.mark_payout_complete(p_user_id uuid, p_amount integer) from public;
revoke execute on function public.next_order_number(p_business_id uuid) from public;
revoke execute on function public.numar_produse_si_comenzi() from public;
revoke execute on function public.numar_produse_sub_prag(p_business uuid, p_prag integer) from public;
revoke execute on function public.numara_ofertele_emag(p_business_id uuid) from public;
revoke execute on function public.oferte_de_anuntat_fara_stoc(plafon integer) from public;
revoke execute on function public.offer_state(p_is_active boolean, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone) from public;
revoke execute on function public.offer_state_counts(bid uuid, search text) from public;
revoke execute on function public.offer_stoc(bid uuid) from public;
revoke execute on function public.offer_totaluri(bid uuid) from public;
revoke execute on function public.offers_page(bid uuid, search text, p_stare text, sort_key text, page_limit integer, page_offset integer) from public;
revoke execute on function public.olx_roteste_tokenul(p_business_id uuid, p_vazut timestamp with time zone, p_patch jsonb) from public;
revoke execute on function public.olx_seteaza_categoria(p_business_id uuid, p_categorie text, p_intrare jsonb) from public;
revoke execute on function public.palnia_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) from public;
revoke execute on function public.panou_carduri(p_business uuid) from public;
revoke execute on function public.pepita_stampileaza_listarea() from public;
revoke execute on function public.posta_aloca_cod(p_business_id uuid) from public;
revoke execute on function public.proba_stoc() from public;
revoke execute on function public.produse_branduri(p_business uuid) from public;
revoke execute on function public.produse_nesincronizate_emag(p_business_id uuid, p_rabdare interval, p_limita integer, p_amprente jsonb) from public;
revoke execute on function public.produse_redenumeste_brandul(p_business uuid, p_vechi text, p_nou text) from public;
revoke execute on function public.produse_seteaza_brandul(p_business uuid, p_ids uuid[], p_brand text) from public;
revoke execute on function public.produse_sub_prag(p_business uuid, p_prag integer) from public;
revoke execute on function public.produse_vandute(bid uuid, categorii text[], exclude_ids uuid[], p_limit integer, zile integer) from public;
revoke execute on function public.pune_pauza_ritm_extern(p_cheie text, p_ms integer) from public;
revoke execute on function public.reclaim_order_discount(p_order_id uuid) from public;
revoke execute on function public.redactorii_blogului() from public;
revoke execute on function public.release_discount_claim(p_use_id uuid) from public;
revoke execute on function public.release_order_discount(p_order_id uuid) from public;
revoke execute on function public.repretuieste_pachetele_cu(p_component_id uuid) from public;
revoke execute on function public.reserve_discount_for_customer(p_discount_id uuid, p_customer_key text) from public;
revoke execute on function public.reserve_payout_balance(p_user_id uuid, p_amount integer) from public;
revoke execute on function public.reseteaza_limita(p_cheie text) from public;
revoke execute on function public.restaureaza_variante_batch(p_items jsonb) from public;
revoke execute on function public.revendica_din_coada(p_coada text, p_limita integer, p_lease interval) from public;
revoke execute on function public.revendica_stoc_batch(p_items jsonb) from public;
revoke execute on function public.revendica_stoc_comanda(p_order_id uuid) from public;
revoke execute on function public.revendica_stoc_complet(p_produse jsonb, p_variante jsonb) from public;
revoke execute on function public.rezerva_operatie_externa(p_business_id uuid, p_order_id uuid, p_fel text, p_furnizor text, p_cheie text, p_tinta text) from public;
revoke execute on function public.saga_elibereaza_apelul(p_business_id uuid, p_detinator uuid) from public;
revoke execute on function public.saga_ocupa_apelul(p_business_id uuid, p_detinator uuid, p_secunde integer) from public;
revoke execute on function public.saga_roteste_cheia(p_business_id uuid, p_cheie_veche text, p_cheie_noua text) from public;
revoke execute on function public.scade_din_rezervat(p_rez jsonb, p_produse_minus jsonb, p_variante_minus jsonb, p_produse_necesar jsonb, p_variante_necesar jsonb) from public;
revoke execute on function public.scade_variante_raportat(p_items jsonb) from public;
revoke execute on function public.scrie_variante_daca_neschimbat(p_business uuid, p_product uuid, p_asteptat jsonb, p_nou jsonb) from public;
revoke execute on function public.sms_audienta_rezumat(p_business uuid, p_filtre jsonb) from public;
revoke execute on function public.sms_audienta_toti(p_business uuid, p_filtre jsonb) from public;
revoke execute on function public.sms_campanie_inchide_intrerupte(p_campaign uuid) from public;
revoke execute on function public.sms_campanie_stare(p_campaign uuid) from public;
revoke execute on function public.sms_ia_lot(p_campaign uuid, p_n integer) from public;
revoke execute on function public.sms_pregateste_campanie(p_campaign uuid) from public;
revoke execute on function public.sms_statistici(p_business uuid) from public;
revoke execute on function public.sterge_comanda(p_order_id uuid, p_business_id uuid) from public;
revoke execute on function public.stoc_combinatie(p_combinatie jsonb) from public;
revoke execute on function public.themarketer_dezaboneaza(p_business uuid, p_emailuri text[], p_motiv text) from public;
revoke execute on function public.themarketer_emailurile_clientilor(bid uuid, p_keys text[]) from public;
revoke execute on function public.trafic_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date) from public;
revoke execute on function public.trafic_pe_sursa(p_business uuid, p_fel text, p_de_la date, p_pana_la date) from public;
revoke execute on function public.trendyol_comenzi_de_facturat(p_business_id uuid, p_limita integer, p_de_la integer) from public;
revoke execute on function public.trendyol_magazine_cu_loturi_deschise() from public;
revoke execute on function public.trendyol_magazine_de_reconciliat() from public;
revoke execute on function public.trendyol_repune_stoc_retur(p_business_id uuid, p_claim_item_id text) from public;
revoke execute on function public.trg_catalog_cuvinte_murdar() from public;
revoke execute on function public.trg_catalog_proiectie() from public;
revoke execute on function public.trg_catalog_rezumat_murdar() from public;
revoke execute on function public.trg_categorii_rezumat_murdar() from public;
revoke execute on function public.trg_generatia_cozii() from public;
revoke execute on function public.trg_repretuieste_pachetele() from public;
revoke execute on function public.update_support_ticket_updated_at() from public;
revoke execute on function public.vanzari_detaliu(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) from public;
revoke execute on function public.vanzari_panou(p_business uuid, p_fel text, p_de_la date, p_pana_la date, p_canal text) from public;
revoke execute on function public.vezi_ritm_extern(p_cheie text, p_fereastra_ms integer) from public;

notify pgrst, 'reload schema';
