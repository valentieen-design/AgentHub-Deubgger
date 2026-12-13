-- Commercial entitlements, tenant usage ledger and fair queue scheduling.
-- Plan limits are operational defaults, not prices. Billing remains provider-neutral.
CREATE TABLE plan_catalog (
  plan_code text PRIMARY KEY,
  display_name text NOT NULL,
  max_runs_per_month integer CHECK (max_runs_per_month IS NULL OR max_runs_per_month > 0),
  max_queued_jobs integer NOT NULL CHECK (max_queued_jobs > 0),
  max_concurrent_jobs integer NOT NULL CHECK (max_concurrent_jobs > 0),
  queue_weight integer NOT NULL CHECK (queue_weight BETWEEN 1 AND 100),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO plan_catalog (plan_code, display_name, max_runs_per_month, max_queued_jobs, max_concurrent_jobs, queue_weight)
VALUES ('starter','Starter',100,10,1,1),('growth','Growth',1000,50,3,2),('business','Business',10000,200,10,4),('enterprise','Enterprise',NULL,1000,50,8)
ON CONFLICT (plan_code) DO NOTHING;
CREATE TABLE tenant_plan_assignments (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 plan_code text NOT NULL REFERENCES plan_catalog(plan_code),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
 assigned_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tenant_usage_periods (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 period_start date NOT NULL,
 accepted_diagnostic_runs integer NOT NULL DEFAULT 0 CHECK (accepted_diagnostic_runs >= 0),
 PRIMARY KEY (tenant_id, period_start)
);
CREATE TABLE tenant_usage_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 period_start date NOT NULL, run_id uuid NOT NULL,
 event_type text NOT NULL CHECK (event_type IN ('diagnostic_run.accepted')),
 quantity integer NOT NULL DEFAULT 1 CHECK (quantity = 1),
 idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id,idempotency_key),
 FOREIGN KEY (tenant_id,period_start) REFERENCES tenant_usage_periods(tenant_id,period_start) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,run_id) REFERENCES diagnostic_runs(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX tenant_usage_events_period_idx ON tenant_usage_events(tenant_id,period_start,created_at DESC);
CREATE INDEX tenant_plan_active_idx ON tenant_plan_assignments(status,plan_code);
INSERT INTO tenant_plan_assignments(tenant_id,plan_code) SELECT id,'starter' FROM tenants ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.assign_default_tenant_plan()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 INSERT INTO tenant_plan_assignments(tenant_id,plan_code) VALUES(NEW.id,'starter') ON CONFLICT DO NOTHING;
 RETURN NEW;
END;
$$;
CREATE TRIGGER tenants_assign_default_plan AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION public.assign_default_tenant_plan();
ALTER TABLE tenant_plan_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_plan_assignments_isolation ON tenant_plan_assignments USING (tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK (tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_usage_periods_isolation ON tenant_usage_periods USING (tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK (tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY tenant_usage_events_isolation ON tenant_usage_events USING (tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK (tenant_id=current_setting('app.tenant_id',true)::uuid);

-- Serialize all queue admissions against the tenant plan row, including sandbox and patch jobs.
CREATE OR REPLACE FUNCTION public.enforce_tenant_queue_limit()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_limit integer;
DECLARE v_queued integer;
BEGIN
 IF NEW.status <> 'queued' THEN RETURN NEW; END IF;
 SELECT pc.max_queued_jobs INTO v_limit
 FROM tenant_plan_assignments tpa
 JOIN plan_catalog pc ON pc.plan_code=tpa.plan_code AND pc.active
 WHERE tpa.tenant_id=NEW.tenant_id AND tpa.status='active'
 FOR UPDATE OF tpa;
 IF NOT FOUND THEN RAISE EXCEPTION 'TENANT_PLAN_NOT_ACTIVE' USING ERRCODE='P0001'; END IF;
 SELECT count(*)::integer INTO v_queued FROM work_items
 WHERE tenant_id=NEW.tenant_id AND status='queued';
 IF v_queued >= v_limit THEN RAISE EXCEPTION 'TENANT_QUEUE_LIMIT_EXCEEDED' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER work_items_tenant_queue_limit BEFORE INSERT ON work_items
FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_queue_limit();


-- Claim one item using a tenant-row lock. The row lock serializes concurrent
-- claims for the same tenant, so the configured concurrency ceiling cannot
-- be exceeded by two workers racing at once.
CREATE OR REPLACE FUNCTION public.claim_fair_work_item(
  p_worker_id text,
  p_lease_seconds integer DEFAULT 120
) RETURNS TABLE(
  id uuid, tenant_id uuid, run_id uuid, kind text, payload jsonb,
  attempts integer, lease_token uuid
)
LANGUAGE plpgsql SET search_path = public, pg_temp AS $claim$
DECLARE
  v_tenant_id uuid;
  v_item work_items%ROWTYPE;
  v_lease_seconds integer := GREATEST(10, LEAST(COALESCE(p_lease_seconds,120),900));
BEGIN
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) = 0 OR length(p_worker_id) > 200 THEN
    RAISE EXCEPTION 'INVALID_WORKER_ID' USING ERRCODE = '22023';
  END IF;

  SELECT tpa.tenant_id INTO v_tenant_id
  FROM tenant_plan_assignments tpa
  JOIN plan_catalog pc ON pc.plan_code = tpa.plan_code AND pc.active
  WHERE tpa.status = 'active'
    AND EXISTS (
      SELECT 1 FROM work_items eligible
      WHERE eligible.tenant_id = tpa.tenant_id
        AND ((eligible.status = 'queued' AND eligible.available_at <= now())
          OR (eligible.status = 'leased' AND eligible.lease_expires_at < now()
              AND eligible.attempts < eligible.max_attempts))
    )
    AND (
      SELECT count(*) FROM work_items active
      WHERE active.tenant_id = tpa.tenant_id
        AND active.status = 'leased' AND active.lease_expires_at > now()
    ) < pc.max_concurrent_jobs
  ORDER BY (
    SELECT count(*)::numeric FROM work_items active
    WHERE active.tenant_id = tpa.tenant_id
      AND active.status = 'leased' AND active.lease_expires_at > now()
  ) / pc.queue_weight ASC,
  (
    SELECT min(eligible.available_at) FROM work_items eligible
    WHERE eligible.tenant_id = tpa.tenant_id
      AND ((eligible.status = 'queued' AND eligible.available_at <= now())
        OR (eligible.status = 'leased' AND eligible.lease_expires_at < now()
            AND eligible.attempts < eligible.max_attempts))
  ) ASC,
  tpa.tenant_id ASC
  LIMIT 1
  FOR UPDATE OF tpa SKIP LOCKED;

  IF NOT FOUND THEN RETURN; END IF;

  SELECT wi.* INTO v_item
  FROM work_items wi
  WHERE wi.tenant_id = v_tenant_id
    AND ((wi.status = 'queued' AND wi.available_at <= now())
      OR (wi.status = 'leased' AND wi.lease_expires_at < now()
          AND wi.attempts < wi.max_attempts))
  ORDER BY wi.available_at, wi.created_at
  LIMIT 1
  FOR UPDATE OF wi SKIP LOCKED;

  IF NOT FOUND THEN RETURN; END IF;

  UPDATE work_items wi
  SET status = 'leased',
      attempts = wi.attempts + 1,
      lease_owner = p_worker_id,
      lease_token = gen_random_uuid(),
      lease_expires_at = now() + (v_lease_seconds::text || ' seconds')::interval,
      updated_at = now()
  WHERE wi.id = v_item.id
  RETURNING wi.* INTO v_item;

  RETURN QUERY SELECT v_item.id, v_item.tenant_id, v_item.run_id, v_item.kind,
                      v_item.payload, v_item.attempts, v_item.lease_token;
END;
$claim$;
REVOKE ALL ON FUNCTION public.claim_fair_work_item(text,integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.reserve_diagnostic_run_usage(p_tenant_id uuid,p_run_id uuid)
RETURNS TABLE(allowed boolean,reason text,accepted_runs integer,run_limit integer,queued_jobs integer,queue_limit integer,period_start date)
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_plan plan_catalog%ROWTYPE;
DECLARE v_period date := date_trunc('month',now() AT TIME ZONE 'UTC')::date;
DECLARE v_accepted integer;
DECLARE v_queued integer;
BEGIN
 SELECT pc.* INTO v_plan FROM tenant_plan_assignments tpa
 JOIN plan_catalog pc ON pc.plan_code=tpa.plan_code
 WHERE tpa.tenant_id=p_tenant_id AND tpa.status='active' AND pc.active FOR UPDATE OF tpa;
 IF NOT FOUND THEN RETURN QUERY SELECT false,'PLAN_NOT_ACTIVE',0,NULL::integer,0,0,v_period; RETURN; END IF;
 INSERT INTO tenant_usage_periods(tenant_id,period_start) VALUES(p_tenant_id,v_period) ON CONFLICT DO NOTHING;
 SELECT accepted_diagnostic_runs INTO v_accepted FROM tenant_usage_periods
 WHERE tenant_id=p_tenant_id AND tenant_usage_periods.period_start=v_period FOR UPDATE;
 SELECT count(*)::integer INTO v_queued FROM work_items WHERE tenant_id=p_tenant_id AND status='queued';
 IF EXISTS(SELECT 1 FROM tenant_usage_events WHERE tenant_id=p_tenant_id AND idempotency_key='diagnostic_run:'||p_run_id::text) THEN
  RETURN QUERY SELECT true,'ALREADY_RESERVED',v_accepted,v_plan.max_runs_per_month,v_queued,v_plan.max_queued_jobs,v_period; RETURN;
 END IF;
 IF v_plan.max_runs_per_month IS NOT NULL AND v_accepted>=v_plan.max_runs_per_month THEN
  RETURN QUERY SELECT false,'MONTHLY_RUN_QUOTA_EXCEEDED',v_accepted,v_plan.max_runs_per_month,v_queued,v_plan.max_queued_jobs,v_period; RETURN;
 END IF;
 IF v_queued>=v_plan.max_queued_jobs THEN
  RETURN QUERY SELECT false,'TENANT_QUEUE_LIMIT_EXCEEDED',v_accepted,v_plan.max_runs_per_month,v_queued,v_plan.max_queued_jobs,v_period; RETURN;
 END IF;
 UPDATE tenant_usage_periods SET accepted_diagnostic_runs=accepted_diagnostic_runs+1
 WHERE tenant_id=p_tenant_id AND tenant_usage_periods.period_start=v_period RETURNING accepted_diagnostic_runs INTO v_accepted;
 INSERT INTO tenant_usage_events(tenant_id,period_start,run_id,event_type,idempotency_key)
 VALUES(p_tenant_id,v_period,p_run_id,'diagnostic_run.accepted','diagnostic_run:'||p_run_id::text);
 RETURN QUERY SELECT true,'RESERVED',v_accepted,v_plan.max_runs_per_month,v_queued,v_plan.max_queued_jobs,v_period;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_diagnostic_run_usage(uuid,uuid) FROM PUBLIC;
