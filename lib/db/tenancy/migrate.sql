-- Run as schema owner in one transaction after draining the legacy service.
-- The application never applies this migration on startup.
SELECT pg_advisory_xact_lock(73154022);

CREATE TABLE IF NOT EXISTS stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  name text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended'))
);
CREATE UNIQUE INDEX IF NOT EXISTS stores_one_primary ON stores(is_primary) WHERE is_primary;
CREATE TABLE IF NOT EXISTS store_domains (
  host text PRIMARY KEY CHECK (host = lower(host) AND host ~ '^[a-z0-9.-]+$'),
  store_id uuid NOT NULL REFERENCES stores(id),
  verified_at timestamptz
);
INSERT INTO stores(slug,name,is_primary) VALUES ('main','ShadowXSaaS',true)
  ON CONFLICT (slug) DO NOTHING;

DO $migration$
DECLARE
  main uuid;
  tab text;
  edge record;
  tables text[] := ARRAY[
    'users','admins','settings','payment_methods','coupons','order_messages',
    'categories','products','product_groups','providers','orders','deposits',
    'wallet_entries','user_favorites','shamcash_used_transaction_refs','verify_rate_limits',
    'auto_codes','banners','news','social_links','product_changes_log','product_page_config',
    'vip_memberships','notifications','activity_log','api_keys','identity_verifications',
    'tickets','ticket_messages','contact_messages'
  ];
BEGIN
  SELECT id INTO STRICT main FROM stores WHERE is_primary AND slug='main';
  PERFORM set_config('app.store_id',main::text,true);
  FOREACH tab IN ARRAY tables LOOP
    IF EXISTS (SELECT FROM pg_policy WHERE polrelid=tab::regclass AND polname<>'store_isolation') THEN
      RAISE EXCEPTION 'Review existing policies on % before migration',tab;
    END IF;
    -- A partial/manual conversion is not a safe basis for automatic attribution.
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid=tab::regclass AND attname='store_id' AND NOT attisdropped) THEN
      IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=tab::regclass AND polname='store_isolation') THEN
        RAISE EXCEPTION 'Unexpected store column on %',tab;
      END IF;
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY',tab);
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ADD COLUMN store_id uuid REFERENCES stores(id)',tab);
    EXECUTE format('UPDATE %I SET store_id=$1',tab) USING main;
    EXECUTE format($ddl$ALTER TABLE %I ALTER COLUMN store_id SET NOT NULL,
      ALTER COLUMN store_id SET DEFAULT NULLIF(current_setting('app.store_id',true),'')::uuid$ddl$,tab);
    IF tab='settings' THEN
      ALTER TABLE settings DROP CONSTRAINT settings_pkey, ADD PRIMARY KEY(store_id,key);
    ELSE
      EXECUTE format('ALTER TABLE %I ADD UNIQUE(store_id,id)',tab);
    END IF;
    EXECUTE format($policy$CREATE POLICY store_isolation ON %I
      USING (store_id=NULLIF(current_setting('app.store_id',true),'')::uuid)
      WITH CHECK (store_id=NULLIF(current_setting('app.store_id',true),'')::uuid)$policy$,tab);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY',tab);
  END LOOP;

  -- Scope business identifiers but preserve global payment references, order numbers and API keys.
  FOR edge IN SELECT * FROM (VALUES
    ('users','email'),('users','telegram_id'),('users','display_id'),
    ('admins','username'),('coupons','code'),('payment_methods','code'),('order_messages','event')
  ) e(child,col) LOOP
    FOR tab IN SELECT conname FROM pg_constraint c JOIN pg_attribute a
      ON a.attrelid=c.conrelid AND c.conkey=ARRAY[a.attnum]
      WHERE c.conrelid=edge.child::regclass AND c.contype='u' AND a.attname=edge.col
    LOOP
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',edge.child,tab);
    END LOOP;
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I(store_id,%I)',
      edge.child || '_store_' || edge.col,edge.child,edge.col);
  END LOOP;
  ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_event;
  CREATE UNIQUE INDEX IF NOT EXISTS wallet_store_event ON wallet_entries(store_id,kind,source_id,currency);

  FOR edge IN SELECT * FROM (VALUES
    ('users','referred_by','users'),('identity_verifications','reviewed_by','admins'),
    ('orders','user_id','users'),('orders','product_id','products'),
    ('products','category_id','categories'),('products','group_id','product_groups'),
    ('products','provider_id','providers'),('product_groups','category_id','categories'),
    ('deposits','user_id','users'),('wallet_entries','user_id','users'),
    ('user_favorites','user_id','users'),('user_favorites','product_id','products'),
    ('auto_codes','product_id','products'),('identity_verifications','user_id','users'),
    ('product_changes_log','product_id','products'),('product_changes_log','admin_id','admins'),
    ('shamcash_used_transaction_refs','user_id','users'),('shamcash_used_transaction_refs','deposit_id','deposits'),
    ('verify_rate_limits','user_id','users'),('verify_rate_limits','deposit_id','deposits'),
    ('tickets','user_id','users'),('ticket_messages','ticket_id','tickets'),
    ('notifications','target_user_id','users'),('contact_messages','user_id','users')
  ) e(child,col,parent_table) LOOP
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=edge.child::regclass AND conname='same_store_'||edge.col) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY(store_id,%I) REFERENCES %I(store_id,id)',
        edge.child,'same_store_'||edge.col,edge.col,edge.parent_table);
    END IF;
  END LOOP;
END $migration$;

-- Platform identities are provisioned separately and never granted to the store service.
CREATE TABLE IF NOT EXISTS platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS store_memberships (
  store_id uuid NOT NULL DEFAULT NULLIF(current_setting('app.store_id',true),'')::uuid REFERENCES stores(id),
  admin_id integer NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','staff')),
  permissions jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(permissions)='object'),
  active boolean NOT NULL DEFAULT false,
  PRIMARY KEY(store_id,admin_id),
  FOREIGN KEY(store_id,admin_id) REFERENCES admins(store_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_store_owner ON store_memberships(store_id)
  WHERE role='owner' AND active;
CREATE TABLE IF NOT EXISTS store_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL DEFAULT NULLIF(current_setting('app.store_id',true),'')::uuid REFERENCES stores(id),
  user_id integer,
  admin_id integer,
  expires_at timestamptz NOT NULL,
  CHECK (num_nonnulls(user_id,admin_id)=1),
  FOREIGN KEY(store_id,user_id) REFERENCES users(store_id,id) ON DELETE CASCADE,
  FOREIGN KEY(store_id,admin_id) REFERENCES store_memberships(store_id,admin_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS session_customer ON store_sessions(store_id,user_id);
CREATE INDEX IF NOT EXISTS session_admin ON store_sessions(store_id,admin_id);
CREATE INDEX IF NOT EXISTS session_expiry ON store_sessions(expires_at);

DO $identity$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['store_memberships','store_sessions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY',tab);
    EXECUTE format('DROP POLICY IF EXISTS store_isolation ON %I',tab);
    EXECUTE format($policy$CREATE POLICY store_isolation ON %I
      USING (store_id=NULLIF(current_setting('app.store_id',true),'')::uuid)
      WITH CHECK (store_id=NULLIF(current_setting('app.store_id',true),'')::uuid)$policy$,tab);
  END LOOP;
END $identity$;

CREATE OR REPLACE FUNCTION revoke_store_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='users' THEN
    DELETE FROM store_sessions WHERE store_id=OLD.store_id AND user_id=OLD.id;
  ELSIF TG_TABLE_NAME='admins' THEN
    DELETE FROM store_sessions WHERE store_id=OLD.store_id AND admin_id=OLD.id;
  ELSE
    DELETE FROM store_sessions WHERE store_id=OLD.store_id AND admin_id=OLD.admin_id;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER revoke_customer_sessions AFTER UPDATE OF banned,password_hash ON users
  FOR EACH ROW WHEN (OLD.banned IS DISTINCT FROM NEW.banned OR OLD.password_hash IS DISTINCT FROM NEW.password_hash)
  EXECUTE FUNCTION revoke_store_sessions();
CREATE OR REPLACE TRIGGER revoke_admin_sessions AFTER UPDATE OF active,password,two_factor_secret ON admins
  FOR EACH ROW EXECUTE FUNCTION revoke_store_sessions();
CREATE OR REPLACE TRIGGER revoke_membership_sessions AFTER UPDATE OF active,role ON store_memberships
  FOR EACH ROW EXECUTE FUNCTION revoke_store_sessions();

-- Manual transfer references are unique per store and payment method.
CREATE UNIQUE INDEX IF NOT EXISTS tenant_manual_reference
  ON deposits(store_id,method,transaction_id)
  WHERE approved_via='tenant_manual';

ALTER TABLE platform_admins ADD COLUMN IF NOT EXISTS session_version uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE IF NOT EXISTS platform_sessions (
  digest text PRIMARY KEY,
  session_version uuid NOT NULL,
  admin_id uuid NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE OR REPLACE FUNCTION revoke_platform_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.session_version := gen_random_uuid();
  DELETE FROM platform_sessions WHERE admin_id=OLD.id;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER platform_access_changed BEFORE UPDATE OF active,password_hash ON platform_admins
  FOR EACH ROW EXECUTE FUNCTION revoke_platform_sessions();

CREATE TABLE IF NOT EXISTS platform_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid NOT NULL REFERENCES platform_admins(id),
  action text NOT NULL,
  store_id uuid REFERENCES stores(id),
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS rental_plans (
  code text PRIMARY KEY,
  title text NOT NULL,
  price numeric(12,2) NOT NULL CHECK(price>0),
  days integer NOT NULL CHECK(days BETWEEN 1 AND 3660),
  grace integer NOT NULL CHECK(grace BETWEEN 0 AND 90),
  features text NOT NULL,
  revision integer NOT NULL DEFAULT 1
);
-- NULL preserves pre-billing stores until first enrollment.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS plan_code text REFERENCES rental_plans(code),
  ADD COLUMN IF NOT EXISTS paid_until timestamptz,
  ADD COLUMN IF NOT EXISTS access_until timestamptz;

CREATE TABLE IF NOT EXISTS rental_receipts (
  reference text PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES stores(id),
  actor uuid NOT NULL REFERENCES platform_admins(id),
  plan_code text NOT NULL REFERENCES rental_plans(code),
  terms jsonb NOT NULL,
  amount numeric(12,2) NOT NULL CHECK(amount>0),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at>starts_at)
);
CREATE INDEX IF NOT EXISTS rental_recent ON rental_receipts(received_at DESC);

ALTER TABLE store_domains
  ADD COLUMN IF NOT EXISTS challenge text,
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false CHECK (NOT is_primary OR verified_at IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_primary_domain ON store_domains(store_id) WHERE is_primary;
ALTER TABLE platform_audit ADD COLUMN IF NOT EXISTS domain_host text;
ALTER TABLE platform_audit ADD COLUMN IF NOT EXISTS target_admin_id integer;

ALTER TABLE rental_plans ADD COLUMN IF NOT EXISTS limits jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(limits)='object');
ALTER TABLE store_domains ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS receipt_period ON rental_receipts(store_id,starts_at DESC);
CREATE TABLE IF NOT EXISTS rental_counts (
  store_id uuid REFERENCES stores(id),
  resource text NOT NULL,
  used bigint NOT NULL CHECK(used>=0),
  PRIMARY KEY(store_id,resource)
);
-- Snapshot terms take effect at the start of the paid period, including early renewals.
CREATE OR REPLACE VIEW rental_usage AS
SELECT s.id AS store_id,
  CASE WHEN s.is_primary THEN '{}'::jsonb
       WHEN s.access_until IS NOT NULL AND s.paid_until IS NULL THEN '{"products":0,"providers":0,"staff":0,"domains":0}'::jsonb
       ELSE coalesce((SELECT terms->'limits' FROM rental_receipts
         WHERE store_id=s.id AND starts_at<=now() ORDER BY starts_at DESC LIMIT 1),'{}'::jsonb)
  END AS limits,
  coalesce((SELECT jsonb_object_agg(resource,used) FROM rental_counts WHERE store_id=s.id),'{}'::jsonb) AS usage
FROM stores s;

-- Reconcile existing rows during the offline migration, including FORCE RLS tables.
DO $backfill$
DECLARE sid uuid;
BEGIN
  FOR sid IN SELECT id FROM stores LOOP
    PERFORM set_config('app.store_id',sid::text,true);
    INSERT INTO rental_counts(store_id,resource,used) VALUES
      (sid,'products',(SELECT count(*) FROM products WHERE store_id=sid)),
      (sid,'providers',(SELECT count(*) FROM providers WHERE store_id=sid)),
      (sid,'staff',(SELECT count(*) FROM store_memberships WHERE store_id=sid AND active AND role='staff')),
      (sid,'domains',(SELECT count(*) FROM store_domains WHERE store_id=sid AND NOT managed))
    ON CONFLICT(store_id,resource) DO UPDATE SET used=excluded.used;
  END LOOP;
END $backfill$;

CREATE OR REPLACE FUNCTION maintain_rental_count() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  sid uuid := coalesce(NEW.store_id,OLD.store_id);
  kind text := TG_ARGV[0];
  was boolean := TG_OP<>'INSERT';
  present boolean := TG_OP<>'DELETE';
  quantity bigint;
  maximum integer;
BEGIN
  IF TG_OP='UPDATE' AND NEW.store_id<>OLD.store_id THEN
    RAISE EXCEPTION 'Cannot transfer tenant resources';
  END IF;
  IF kind='staff' THEN
    was := was AND OLD.role='staff' AND OLD.active;
    present := present AND NEW.role='staff' AND NEW.active;
  ELSIF kind='domains' THEN
    was := was AND NOT OLD.managed;
    present := present AND NOT NEW.managed;
  END IF;
  IF was=present THEN RETURN NULL; END IF;
  IF was THEN
    UPDATE rental_counts SET used=used-1 WHERE store_id=sid AND resource=kind;
    RETURN NULL;
  END IF;
  -- Serialize writers on a single counter. A rejected addition rolls back its counter too.
  INSERT INTO rental_counts(store_id,resource,used) VALUES(sid,kind,1)
  ON CONFLICT(store_id,resource) DO UPDATE SET used=rental_counts.used+1 RETURNING used INTO quantity;
  SELECT (limits->>kind)::integer INTO maximum FROM rental_usage WHERE store_id=sid;
  IF quantity>maximum THEN
    RAISE EXCEPTION 'Rental limit exceeded' USING ERRCODE='P7401',DETAIL=kind;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION maintain_rental_count() FROM PUBLIC;
DO $secure$
BEGIN
  EXECUTE format('ALTER FUNCTION maintain_rental_count() SET search_path=pg_catalog,%I,pg_temp',current_schema());
END $secure$;
CREATE OR REPLACE TRIGGER rental_product AFTER INSERT OR DELETE OR UPDATE OF store_id ON products
  FOR EACH ROW EXECUTE FUNCTION maintain_rental_count('products');
CREATE OR REPLACE TRIGGER rental_provider AFTER INSERT OR DELETE OR UPDATE OF store_id ON providers
  FOR EACH ROW EXECUTE FUNCTION maintain_rental_count('providers');
CREATE OR REPLACE TRIGGER rental_staff AFTER INSERT OR DELETE OR UPDATE OF store_id,active,role ON store_memberships
  FOR EACH ROW EXECUTE FUNCTION maintain_rental_count('staff');
CREATE OR REPLACE TRIGGER rental_domain AFTER INSERT OR DELETE OR UPDATE OF store_id,managed ON store_domains
  FOR EACH ROW EXECUTE FUNCTION maintain_rental_count('domains');

CREATE OR REPLACE VIEW store_capabilities WITH (security_barrier=true) AS
SELECT coalesce((limits->>'buy')::boolean,true) AS buy,
       coalesce((limits->>'deposit')::boolean,true) AS deposit
FROM rental_usage WHERE store_id=nullif(current_setting('app.store_id',true),'')::uuid;
