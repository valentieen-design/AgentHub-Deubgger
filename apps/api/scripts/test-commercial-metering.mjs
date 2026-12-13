import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL_REQUIRED');
const pool = new Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
try {
  await pool.query('INSERT INTO tenants(id,name) VALUES($1,$2)',[tenantId,'commercial-metering-integration']);
  const first = await pool.query('SELECT * FROM public.record_tenant_metered_usage($1,$2,$3,$4,$5,$6,$7::jsonb)',[tenantId,'model_input_tokens',1250,'model-gateway','request-001','model-request:001','{"model":"test"}']);
  assert.equal(first.rows[0].recorded,true);
  assert.equal(first.rows[0].reason,'RECORDED');
  assert.equal(Number(first.rows[0].total_quantity),1250);
  const replay = await pool.query('SELECT * FROM public.record_tenant_metered_usage($1,$2,$3,$4,$5,$6,$7::jsonb)',[tenantId,'model_input_tokens',1250,'model-gateway','request-001','model-request:001','{"model":"test"}']);
  assert.equal(replay.rows[0].recorded,false);
  assert.equal(replay.rows[0].reason,'DUPLICATE');
  assert.equal(Number(replay.rows[0].total_quantity),1250);
  const second = await pool.query("SELECT * FROM public.record_tenant_metered_usage($1,$2,$3,$4,$5,$6,'{}'::jsonb)",[tenantId,'sandbox_seconds',30,'runner','execution-001','sandbox:execution-001']);
  assert.equal(second.rows[0].recorded,true);
  const totals = await pool.query('SELECT meter_code,quantity FROM tenant_metered_usage_periods WHERE tenant_id=$1 ORDER BY meter_code',[tenantId]);
  assert.equal(totals.rows.length,2);
  assert.equal(Number(totals.rows.find(row=>row.meter_code==='model_input_tokens').quantity),1250);
  assert.equal(Number(totals.rows.find(row=>row.meter_code==='sandbox_seconds').quantity),30);
  await assert.rejects(pool.query("SELECT * FROM public.record_tenant_metered_usage($1,$2,$3,$4,$5,$6,'{}'::jsonb)",[tenantId,'compute_seconds',0,'worker','bad-event','compute:bad']),/INVALID_METERED_USAGE_EVENT/);
  const subscription = await pool.query('SELECT status,plan_code FROM tenant_subscriptions WHERE tenant_id=$1',[tenantId]);
  assert.equal(subscription.rows[0].status,'complimentary');
  assert.equal(subscription.rows[0].plan_code,'starter');
  process.stdout.write('Commercial lifecycle integration passed: default complimentary subscription, idempotent resource metering, atomic period totals and invalid quantity rejection.\\n');
} finally {
  await pool.query('DELETE FROM tenants WHERE id=$1',[tenantId]).catch(()=>undefined);
  await pool.end();
}