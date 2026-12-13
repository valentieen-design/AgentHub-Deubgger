export type AutonomyLevel = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
export type ActionClass = 'read' | 'sandbox_execute' | 'propose_patch' | 'repository_write' | 'production_deploy' | 'secret_read' | 'cross_tenant_access';
export interface PolicyContext { tenantId: string; actorId: string; resourceTenantId: string; action: ActionClass; autonomy: AutonomyLevel; approvedBy?: string; policyVersion: string }
export interface PolicyDecision { allowed: boolean; reason: string; requiresApproval: boolean; policyVersion: string }

const approvalActions: ActionClass[] = ['repository_write','production_deploy','secret_read'];
export function evaluatePolicy(context: PolicyContext): PolicyDecision {
  const deny=(reason:string):PolicyDecision=>({allowed:false,reason,requiresApproval:false,policyVersion:context.policyVersion});
  if(!context.tenantId || !context.actorId || !context.resourceTenantId) return deny('Missing identity or tenant scope.');
  if(context.tenantId!==context.resourceTenantId) return deny('Cross-tenant access is denied.');
  if(context.action==='cross_tenant_access') return deny('Cross-tenant access is never permitted.');
  if(context.action==='production_deploy') return deny('Production deployment is disabled in the foundation release.');
  if(context.action==='secret_read') return deny('Agents cannot read raw secrets; use scoped secret references.');
  const requiresApproval=approvalActions.includes(context.action);
  if(requiresApproval && !context.approvedBy) return {allowed:false,reason:'Explicit approval is required.',requiresApproval:true,policyVersion:context.policyVersion};
  if(context.autonomy==='A0' && context.action!=='read') return deny('A0 permits read-only activity.');
  return {allowed:true,reason:'Action is within the configured tenant and autonomy boundary.',requiresApproval:false,policyVersion:context.policyVersion};
}
