import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluatePolicy} from '../../packages/policy/src/policy';
const base={tenantId:'t1',actorId:'u1',resourceTenantId:'t1',autonomy:'A2' as const,policyVersion:'1'};
test('policy denies cross-tenant requests',()=>{assert.equal(evaluatePolicy({...base,resourceTenantId:'t2',action:'read'}).allowed,false);});
test('repository writes require approval',()=>{const d=evaluatePolicy({...base,action:'repository_write'});assert.equal(d.allowed,false);assert.equal(d.requiresApproval,true);});
test('production deployment remains disabled',()=>{assert.equal(evaluatePolicy({...base,action:'production_deploy',approvedBy:'owner'}).allowed,false);});
