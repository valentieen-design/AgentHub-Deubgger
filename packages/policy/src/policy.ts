export type AutonomyLevel = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
export type ActionClass = 'read' | 'sandbox_execute' | 'propose_patch' | 'repository_write' | 'production_deploy' | 'secret_read' | 'cross_tenant_access';

export interface ApprovalGrant {
  id: string;
  tenantId: string;
  approverId: string;
  action: ActionClass;
  resourceId: string;
  expiresAt: string;
}

export interface PolicyContext {
  tenantId: string;
  actorId: string;
  resourceTenantId: string;
  resourceId?: string;
  action: ActionClass;
  autonomy: AutonomyLevel;
  approval?: ApprovalGrant;
  policyVersion: string;
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
  requiresApproval: boolean;
  policyVersion: string;
}

const autonomyActions: Record<AutonomyLevel, readonly ActionClass[]> = {
  A0: ['read'],
  A1: ['read'],
  A2: ['read', 'sandbox_execute'],
  A3: ['read', 'sandbox_execute', 'propose_patch'],
  // A4 does not bypass approval, tenant boundaries, or deployment restrictions.
  A4: ['read', 'sandbox_execute', 'propose_patch'],
};

function validApproval(context: PolicyContext): boolean {
  const approval = context.approval;
  if (!approval || !context.resourceId) return false;
  const expiry = Date.parse(approval.expiresAt);
  return Boolean(
    approval.id &&
    approval.tenantId === context.tenantId &&
    approval.approverId &&
    approval.approverId !== context.actorId &&
    approval.action === context.action &&
    approval.resourceId === context.resourceId &&
    Number.isFinite(expiry) &&
    expiry > Date.now()
  );
}

export function evaluatePolicy(context: PolicyContext): PolicyDecision {
  const deny = (reason: string, requiresApproval = false): PolicyDecision => ({
    allowed: false, reason, requiresApproval, policyVersion: context.policyVersion
  });
  if (!context.tenantId || !context.actorId || !context.resourceTenantId || !context.policyVersion) {
    return deny('Missing identity, tenant scope or policy version.');
  }
  if (context.tenantId !== context.resourceTenantId) return deny('Cross-tenant access is denied.');
  if (context.action === 'cross_tenant_access') return deny('Cross-tenant access is never permitted.');
  if (context.action === 'production_deploy') return deny('Production deployment is disabled in the foundation release.');
  if (context.action === 'secret_read') return deny('Agents cannot read raw secrets; use scoped secret references.');
  if (context.action === 'repository_write') {
    if (!validApproval(context)) return deny('A valid, unexpired, resource-scoped approval from another principal is required.', true);
    return { allowed: true, reason: 'Repository write is covered by a valid scoped approval.', requiresApproval: false, policyVersion: context.policyVersion };
  }
  if (!autonomyActions[context.autonomy].includes(context.action)) {
    return deny(`Action is outside the ${context.autonomy} autonomy boundary.`);
  }
  return { allowed: true, reason: 'Action is within the configured tenant and autonomy boundary.', requiresApproval: false, policyVersion: context.policyVersion };
}
