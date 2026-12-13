-- Provider-neutral commercial lifecycle and resource metering.
-- No payment provider is enabled and no invoice is charged by this schema.
CREATE TABLE tenant_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES plan_catalog(plan_code),
  status text NOT NULL DEFAULT 'complimentary'
    CHECK (status IN ('trialing','active','past_due','paused','cancelled','incomplete','complimentary')),
  billing_provider text,
  provider_customer_id text,
  provider_subscription_id text,
  billing_email text,
  currency char(3),
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  grace_ends_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (current_period_end IS NULL OR current_period_start IS NULL OR current_period_end > current_period_start),
  CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CHECK ((billing_provider IS NULL) = (provider_customer_id IS NULL)),
  CHECK ((billing_provider IS NULL) = (provider_subscription_id IS NULL))
);
CREATE UNIQUE INDEX tenant_subscriptions_provider_subscription_uidx
  ON tenant_subscriptions(billing_provider,provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;
CREATE INDEX tenant_subscriptions_status_idx ON tenant_subscriptions(status,updated_at DESC);
INSERT INTO tenant_subscriptions(tenant_id,plan_code,status)
SELECT tenant_id,plan_code,'complimentary' FROM tenant_plan_assignments
ON CONFLICT(tenant_id) DO NOTHING;

-- Keep the scheduler entitlement aligned with the subscription lifecycle.
CREATE OR REPLACE FUNCTION public.sync_subscription_entitlement()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $sync$
BEGIN
  INSERT INTO tenant_plan_assignments(tenant_id,plan_code,status,assigned_at,updated_at)
  VALUES(NEW.tenant_id,NEW.plan_code,CASE WHEN NEW.status IN ('trialing','active','complimentary') THEN 'active' ELSE 'suspended' END,now(),now())
  ON CONFLICT(tenant_id) DO UPDATE SET plan_code=EXCLUDED.plan_code,status=EXCLUDED.status,updated_at=now();
  RETURN NEW;
END;
$sync$;
CREATE TRIGGER tenant_subscription_sync_entitlement
AFTER INSERT OR UPDATE OF plan_code,status ON tenant_subscriptions
FOR EACH ROW EXECUTE FUNCTION public.sync_subscription_entitlement();

CREATE OR REPLACE FUNCTION public.create_default_tenant_subscription()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $default_subscription$
BEGIN
  INSERT INTO tenant_subscriptions(tenant_id,plan_code,status)
  VALUES(NEW.id,'starter','complimentary') ON CONFLICT(tenant_id) DO NOTHING;
  RETURN NEW;
END;
$default_subscription$;
CREATE TRIGGER tenants_create_default_subscription
AFTER INSERT ON tenants FOR EACH ROW
EXECUTE FUNCTION public.create_default_tenant_subscription();

CREATE TABLE tenant_subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES tenant_subscriptions(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  previous_status text,
  next_status text,
  actor_type text NOT NULL CHECK (actor_type IN ('system','operator','provider')),
  actor_reference text,
  idempotency_key text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX tenant_subscription_events_history_idx
  ON tenant_subscription_events(tenant_id,created_at DESC);

-- Provider webhook inbox. Signature verification belongs at the adapter boundary;
-- provider event IDs are unique so retries cannot apply the same transition twice.
CREATE TABLE billing_provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processing_status text NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received','processing','processed','ignored','failed')),
  processing_error text,
  UNIQUE(provider,provider_event_id)
);
CREATE INDEX billing_provider_events_pending_idx
  ON billing_provider_events(received_at) WHERE processing_status IN ('received','failed');
ALTER TABLE billing_provider_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE tenant_metered_usage_periods (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  meter_code text NOT NULL CHECK (meter_code IN (
    'model_input_tokens','model_output_tokens','compute_seconds',
    'sandbox_seconds','storage_byte_hours','egress_bytes','api_requests'
  )),
  quantity numeric(30,6) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,period_start,meter_code)
);
CREATE TABLE tenant_metered_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  meter_code text NOT NULL CHECK (meter_code IN (
    'model_input_tokens','model_output_tokens','compute_seconds',
    'sandbox_seconds','storage_byte_hours','egress_bytes','api_requests'
  )),
  quantity numeric(30,6) NOT NULL CHECK (quantity > 0),
  source text NOT NULL,
  source_reference text NOT NULL,
  idempotency_key text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX tenant_metered_usage_events_period_idx
  ON tenant_metered_usage_events(tenant_id,period_start,meter_code,created_at DESC);

CREATE OR REPLACE FUNCTION public.record_tenant_metered_usage(
  p_tenant_id uuid,
  p_meter_code text,
  p_quantity numeric,
  p_source text,
  p_source_reference text,
  p_idempotency_key text,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE(recorded boolean, reason text, period_start date, total_quantity numeric)
LANGUAGE plpgsql SET search_path = public, pg_temp AS $meter$
DECLARE
  v_period date := date_trunc('month',now() AT TIME ZONE 'UTC')::date;
  v_total numeric(30,6);
BEGIN
  IF p_tenant_id IS NULL OR p_quantity IS NULL OR p_quantity <= 0
     OR p_meter_code IS NULL OR p_meter_code NOT IN ('model_input_tokens','model_output_tokens','compute_seconds',
       'sandbox_seconds','storage_byte_hours','egress_bytes','api_requests')
     OR p_source IS NULL OR length(trim(p_source))=0 OR length(p_source)>100
     OR p_source_reference IS NULL OR length(trim(p_source_reference))=0 OR length(p_source_reference)>300
     OR p_idempotency_key IS NULL OR length(trim(p_idempotency_key))=0 OR length(p_idempotency_key)>300 THEN
    RAISE EXCEPTION 'INVALID_METERED_USAGE_EVENT' USING ERRCODE='22023';
  END IF;

  INSERT INTO tenant_metered_usage_events(
    tenant_id,period_start,meter_code,quantity,source,source_reference,idempotency_key,metadata
  ) VALUES (
    p_tenant_id,v_period,p_meter_code,p_quantity,p_source,p_source_reference,p_idempotency_key,
    COALESCE(p_metadata,'{}'::jsonb)
  ) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING;

  IF NOT FOUND THEN
    SELECT usage_period.quantity INTO v_total FROM tenant_metered_usage_periods AS usage_period
    WHERE usage_period.tenant_id=p_tenant_id AND usage_period.period_start=v_period AND usage_period.meter_code=p_meter_code;
    RETURN QUERY SELECT false,'DUPLICATE',v_period,COALESCE(v_total,0);
    RETURN;
  END IF;

  INSERT INTO tenant_metered_usage_periods(tenant_id,period_start,meter_code,quantity)
  VALUES(p_tenant_id,v_period,p_meter_code,p_quantity)
  ON CONFLICT ON CONSTRAINT tenant_metered_usage_periods_pkey DO UPDATE
    SET quantity=tenant_metered_usage_periods.quantity+EXCLUDED.quantity,updated_at=now()
  RETURNING tenant_metered_usage_periods.quantity INTO v_total;

  RETURN QUERY SELECT true,'RECORDED',v_period,v_total;
END;
$meter$;
REVOKE ALL ON FUNCTION public.record_tenant_metered_usage(uuid,text,numeric,text,text,text,jsonb) FROM PUBLIC;

CREATE TABLE tenant_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES tenant_subscriptions(id) ON DELETE SET NULL,
  invoice_number text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','open','paid','void','uncollectible')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  amount_paid_minor bigint NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
  period_start date,
  period_end date,
  issued_at timestamptz,
  due_at timestamptz,
  paid_at timestamptz,
  provider_invoice_id text,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,invoice_number),
  CHECK (total_minor = subtotal_minor + tax_minor),
  CHECK (amount_paid_minor <= total_minor),
  CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start)
);
CREATE INDEX tenant_invoices_history_idx ON tenant_invoices(tenant_id,created_at DESC);
CREATE UNIQUE INDEX tenant_invoices_provider_uidx
  ON tenant_invoices(provider_invoice_id) WHERE provider_invoice_id IS NOT NULL;

ALTER TABLE tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_metered_usage_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_metered_usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_subscriptions_isolation ON tenant_subscriptions
  USING(tenant_id=current_setting('app.tenant_id',true)::uuid)
  WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_subscription_events_isolation ON tenant_subscription_events
  USING(tenant_id=current_setting('app.tenant_id',true)::uuid)
  WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_metered_usage_periods_isolation ON tenant_metered_usage_periods
  USING(tenant_id=current_setting('app.tenant_id',true)::uuid)
  WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_metered_usage_events_isolation ON tenant_metered_usage_events
  USING(tenant_id=current_setting('app.tenant_id',true)::uuid)
  WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_invoices_isolation ON tenant_invoices
  USING(tenant_id=current_setting('app.tenant_id',true)::uuid)
  WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
