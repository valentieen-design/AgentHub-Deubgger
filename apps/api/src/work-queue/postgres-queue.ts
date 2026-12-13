import type { PoolClient } from 'pg';

export interface ClaimedWorkItem {
  id: string;
  tenant_id: string;
  run_id: string;
  kind: 'diagnostic_run';
  payload: Record<string, unknown>;
  attempts: number;
  lease_token: string;
}

export async function enqueueDiagnosticRun(
  client: PoolClient,
  input: { tenantId: string; runId: string; sourceRevision: string; repositoryConnectionId?: string },
): Promise<void> {
  await client.query(
    "INSERT INTO work_items (tenant_id, run_id, kind, payload) VALUES ($1, $2, 'diagnostic_run', $3::jsonb) ON CONFLICT (tenant_id, run_id, kind) DO NOTHING",
    [input.tenantId, input.runId, JSON.stringify({ sourceRevision: input.sourceRevision, repositoryConnectionId: input.repositoryConnectionId })],
  );
}

/** Claim is atomic across competing workers. Expired leases are eligible for reclaim. */
export async function claimWorkItem(
  client: PoolClient,
  input: { workerId: string; leaseSeconds?: number },
): Promise<ClaimedWorkItem | null> {
  const leaseSeconds = Math.max(10, Math.min(input.leaseSeconds ?? 60, 900));
  const result = await client.query<ClaimedWorkItem>(
    `WITH exhausted AS (
       UPDATE work_items SET status = 'dead_letter', lease_owner = NULL,
         lease_token = NULL, lease_expires_at = NULL,
         last_error_code = COALESCE(last_error_code, 'LEASE_EXPIRED_MAX_ATTEMPTS'), updated_at = now()
       WHERE status = 'leased' AND lease_expires_at < now() AND attempts >= max_attempts
       RETURNING id
     ), candidate AS (
       SELECT id FROM work_items
       WHERE (status = 'queued' AND available_at <= now())
          OR (status = 'leased' AND lease_expires_at < now() AND attempts < max_attempts)
       ORDER BY available_at, created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE work_items AS item
     SET status = 'leased', attempts = item.attempts + 1,
         lease_owner = $1, lease_token = gen_random_uuid(),
         lease_expires_at = now() + ($2::text || ' seconds')::interval,
         updated_at = now()
     FROM candidate
     WHERE item.id = candidate.id
     RETURNING item.id, item.tenant_id, item.run_id, item.kind, item.payload,
               item.attempts, item.lease_token`,
    [input.workerId, leaseSeconds],
  );
  return result.rows[0] ?? null;
}

export async function completeWorkItem(
  client: PoolClient,
  input: { id: string; leaseToken: string },
): Promise<boolean> {
  const result = await client.query(
    `UPDATE work_items SET status = 'completed', lease_owner = NULL,
       lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid AND lease_expires_at > now()`,
    [input.id, input.leaseToken],
  );
  return result.rowCount === 1;
}

export async function retryWorkItem(
  client: PoolClient,
  input: { id: string; leaseToken: string; errorCode: string; retryDelaySeconds?: number },
): Promise<'requeued' | 'dead_letter' | 'lease_lost'> {
  const delay = Math.max(1, Math.min(input.retryDelaySeconds ?? 30, 3600));
  const result = await client.query<{ status: 'requeued' | 'dead_letter' }>(
    `UPDATE work_items
     SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'queued' END,
         available_at = now() + ($3::text || ' seconds')::interval,
         lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
         last_error_code = $4, updated_at = now()
     WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid
       AND lease_expires_at > now()
     RETURNING status`,
    [input.id, input.leaseToken, delay, input.errorCode.slice(0, 100)],
  );
  return result.rows[0]?.status ?? 'lease_lost';
}

/** Extend only a currently valid lease. A stale worker cannot resurrect an expired claim. */
export async function extendWorkItemLease(
  client: PoolClient,
  input: { id: string; leaseToken: string; leaseSeconds?: number },
): Promise<boolean> {
  const leaseSeconds = Math.max(10, Math.min(input.leaseSeconds ?? 60, 900));
  const result = await client.query(
    `UPDATE work_items SET lease_expires_at = now() + ($3::text || ' seconds')::interval,
       updated_at = now()
     WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid
       AND lease_expires_at > now()`,
    [input.id, input.leaseToken, leaseSeconds],
  );
  return result.rowCount === 1;
}

export async function cancelQueuedWorkForRun(
  client: PoolClient,
  input: { tenantId: string; runId: string },
): Promise<number> {
  const result = await client.query(
    `UPDATE work_items SET status = 'cancelled', lease_owner = NULL,
       lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE tenant_id = $1 AND run_id = $2 AND status IN ('queued','leased')`,
    [input.tenantId, input.runId],
  );
  return result.rowCount ?? 0;
}
