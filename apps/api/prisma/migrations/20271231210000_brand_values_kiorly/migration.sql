-- Brand rename at database level (founder, 20 Dec 2026): every table, column, index, constraint, sequence, enum type and label, function
-- and trigger that carries the previous brand spelling takes the Kiorly spelling; stored text values and JSON keys follow.
-- Idempotent: a second run finds nothing to rename. Run in the coordinated cutover window (renames are not rolling-deploy safe).

-- 1. Check constraints that quote labels: remember, drop, re-add after the rename and the value backfill.
CREATE TEMP TABLE kx_chk AS
  SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def
  FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace AND pg_get_constraintdef(oid) ~* 'kiorex';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM kx_chk LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.rel, r.conname); END LOOP;
END $$;

-- 2. Identifier rename, one generic pass.
CREATE FUNCTION pg_temp.kx_n(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT replace(replace(replace(t, 'Kiorex', 'Kiorly'), 'KIOREX', 'KIORLY'), 'kiorex', 'kiorly') $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname ~* 'kiorex' AND c.relkind IN ('r', 'p', 'v') LOOP
    EXECUTE format('ALTER %s %I RENAME TO %I', CASE r.relkind WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END, r.relname, pg_temp.kx_n(r.relname));
  END LOOP;
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname ~* 'kiorex' AND c.relkind IN ('i', 'I', 'S') LOOP
    EXECUTE format('ALTER %s %I RENAME TO %I', CASE r.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'INDEX' END, r.relname, pg_temp.kx_n(r.relname));
  END LOOP;
  FOR r IN SELECT c.relname, a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') AND a.attnum > 0 AND NOT a.attisdropped AND a.attname ~* 'kiorex' LOOP
    EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', r.relname, r.attname, pg_temp.kx_n(r.attname));
  END LOOP;
  FOR r IN SELECT c.relname, k.conname FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE k.connamespace = 'public'::regnamespace AND k.conname ~* 'kiorex' LOOP
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.relname, r.conname, pg_temp.kx_n(r.conname));
  END LOOP;
  FOR r IN SELECT t.typname FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e' AND t.typname ~* 'kiorex' LOOP
    EXECUTE format('ALTER TYPE %I RENAME TO %I', r.typname, pg_temp.kx_n(r.typname));
  END LOOP;
  FOR r IN SELECT t.typname, e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typnamespace = 'public'::regnamespace AND e.enumlabel ~* 'kiorex' LOOP
    EXECUTE format('ALTER TYPE %I RENAME VALUE %L TO %L', r.typname, r.enumlabel, pg_temp.kx_n(r.enumlabel));
  END LOOP;
  FOR r IN SELECT c.relname, g.tgname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT g.tgisinternal AND g.tgname ~* 'kiorex' LOOP
    EXECUTE format('ALTER TRIGGER %I ON %I RENAME TO %I', r.tgname, r.relname, pg_temp.kx_n(r.tgname));
  END LOOP;
  FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~* 'kiorex' LOOP
    EXECUTE format('ALTER FUNCTION %I(%s) RENAME TO %I', r.proname, r.args, pg_temp.kx_n(r.proname));
  END LOOP;
END $$;

-- 3. Stored values and JSON keys.
CREATE FUNCTION pg_temp.kx_json_keys(j jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE r jsonb; k text; v jsonb;
BEGIN
  IF jsonb_typeof(j) = 'object' THEN
    r := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(j) LOOP r := r || jsonb_build_object(pg_temp.kx_n(k), pg_temp.kx_json_keys(v)); END LOOP;
    RETURN r;
  ELSIF jsonb_typeof(j) = 'array' THEN
    SELECT COALESCE(jsonb_agg(pg_temp.kx_json_keys(e)), '[]'::jsonb) INTO r FROM jsonb_array_elements(j) AS e;
    RETURN r;
  END IF;
  RETURN j;
END $$;
UPDATE "OutboxEvent" SET "target" = pg_temp.kx_n("target") WHERE "target" ~* 'kiorex';
ALTER TABLE "OutboxEvent" ALTER COLUMN "target" SET DEFAULT 'KIORLY';
UPDATE "PayLink" SET "route" = pg_temp.kx_n("route") WHERE "route" ~* 'kiorex';
UPDATE "StaffUser" SET "dismissedCards" = (SELECT COALESCE(jsonb_agg(CASE WHEN jsonb_typeof(e) = 'string' THEN to_jsonb(pg_temp.kx_n(e #>> '{}')) ELSE e END), '[]'::jsonb) FROM jsonb_array_elements("dismissedCards") e) WHERE "dismissedCards"::text ~* 'kiorex';
UPDATE provider_settings SET settings = pg_temp.kx_json_keys(settings) WHERE settings::text ~* 'kiorex';

-- 4. Re-add the dropped check constraints with the Kiorly spelling.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM kx_chk LOOP EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', pg_temp.kx_n(r.rel), pg_temp.kx_n(r.conname), pg_temp.kx_n(r.def)); END LOOP;
END $$;
