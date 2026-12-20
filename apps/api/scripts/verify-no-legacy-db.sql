-- Verification: any database identifier or stored value that still carries the previous brand spelling. Expected: 0 rows.
-- psql "$DATABASE_URL" -f scripts/verify-no-legacy-db.sql
WITH ids AS (
  SELECT 'relation' AS kind, relname::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
  UNION ALL SELECT 'column', c.relname || '.' || a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'default', c.relname || '.' || a.attname || ' = ' || pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_class c ON c.oid = d.adrelid JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum WHERE c.relnamespace = 'public'::regnamespace
  UNION ALL SELECT 'constraint', conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'type', typname::text FROM pg_type WHERE typnamespace = 'public'::regnamespace
  UNION ALL SELECT 'enum label', t.typname || '.' || e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
  UNION ALL SELECT 'function', proname::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  UNION ALL SELECT 'trigger', tgname::text FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'schema', nspname::text FROM pg_namespace
  UNION ALL SELECT 'index definition', indexdef FROM pg_indexes WHERE schemaname = 'public'
), data AS (
  SELECT 'value' AS kind, c.table_name || '.' || c.column_name AS name,
         (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I WHERE %I::text ~* %L', c.table_schema, c.table_name, c.column_name, 'kiorex'), false, true, '')))[1]::text::int AS hits
  FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
  WHERE c.table_schema = 'public' AND c.table_name <> '_prisma_migrations'
)
SELECT kind, name, NULL::int AS hits FROM ids WHERE name ~* 'kiorex'
UNION ALL SELECT kind, name, hits FROM data WHERE hits > 0;
