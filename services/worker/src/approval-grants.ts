export type GovernedAction = 'repository_write' | 'propose_patch' | 'sandbox_execute';

export interface ApprovalGrantConsumption {
  tenantId: string;
  approvalId: string;
  action: GovernedAction;
  resourceId: string;
  executionId: string;
  executionDigest: string;
  workerId: string;
}

export interface ApprovalGrantQuery {
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * Atomically consumes an approved grant. The database function enforces
 * tenant/action/resource binding, expiry, distinct requester/approver and
 * single-use semantics. No direct approval-table access is needed by worker.
 */
export async function consumeApprovalGrant(
  database: ApprovalGrantQuery,
  input: ApprovalGrantConsumption
): Promise<boolean> {
  const result = await database.query<{ consumed: boolean }>(
    'SELECT public.consume_governance_approval($1, $2, $3, $4, $5, $6, $7) AS consumed',
    [
      input.tenantId,
      input.approvalId,
      input.action,
      input.resourceId,
      input.executionId,
      input.executionDigest,
      input.workerId
    ]
  );
  return result.rows[0]?.consumed === true;
}
