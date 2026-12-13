import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DiagnosticRunsController } from '../../apps/api/src/projects/diagnostic-runs.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId='11111111-1111-4111-8111-111111111111';
const projectId='22222222-2222-4222-8222-222222222222';
const runId='33333333-3333-4333-8333-333333333333';
const approvalId='44444444-4444-4444-8444-444444444444';
const connectionId='55555555-5555-4555-8555-555555555555';
const request={auth:{subject:'patch-user',tenantId}} as AuthenticatedRequest;
const body={approvalId,repositoryConnectionId:connectionId,files:[{path:'src/fix.ts',content:'export const safe = true;'}]};

function harness(options:{role?:string;runStatus?:string;approval?:boolean;connection?:boolean;queue?:boolean}={}) {
  const calls:Array<{sql:string;values:unknown[]}>=[];
  const client={query:async(sql:string,values:unknown[]=[]):Promise<{rows:any[];rowCount:number}>=>{
    calls.push({sql,values});
    if(sql.includes('FROM diagnostic_runs')) return {rows:options.runStatus==='missing'?[]:[{id:runId,source_revision:'a'.repeat(40),status:options.runStatus??'succeeded'}],rowCount:options.runStatus==='missing'?0:1};
    if(sql.includes('FROM repository_connections')) return {rows:options.connection===false?[]:[{id:connectionId,provider:'github',external_repo_id:'123456',credential_reference:'github-app-installation://789'}],rowCount:options.connection===false?0:1};
    if(sql.includes('SELECT id FROM governance_approvals')) return {rows:options.approval===false?[]:[{id:approvalId}],rowCount:options.approval===false?0:1};
    if(sql.includes('INSERT INTO work_items')) return {rows:options.queue===false?[]:[{id:'66666666-6666-4666-8666-666666666666'}],rowCount:options.queue===false?0:1};
    return {rows:[],rowCount:1};
  }};
  const database={withTenant:async(_principal:unknown,work:(client:typeof client,membership:{userId:string;role:string})=>Promise<unknown>)=>work(client,{userId:'actor-1',role:options.role??'engineer'})} as unknown as DatabaseService;
  return {controller:new DiagnosticRunsController(database),calls};
}

test('repository patch queue binds tenant, successful pinned run, GitHub installation and approval',async()=>{
  const {controller,calls}=harness();
  const preview=await controller.previewRepositoryPatch(request,projectId,runId,{repositoryConnectionId:connectionId,files:body.files}) as any;
  assert.match(preview.preview.patchDigest,/^[a-f0-9]{64}$/);
  assert.match(preview.preview.resourceId,/^run:/);
  const result=await controller.createRepositoryPatch(request,projectId,runId,body) as any;
  assert.equal(result.patch.patchDigest,preview.preview.patchDigest);
  assert.equal(calls.some(x=>x.sql.includes('INSERT INTO work_items')),true);
  assert.equal(result.patch.state,'queued');
  assert.match(result.patch.executionId,/^[0-9a-f-]{36}$/);
  assert.match(result.patch.patchDigest,/^[a-f0-9]{64}$/);
  assert.equal(result.patch.branchName,'agenthub/'+result.patch.executionId);
  const approval=calls.find(x=>x.sql.includes('SELECT id FROM governance_approvals'));
  assert.equal(approval?.values[1],approvalId);
  assert.equal(approval?.values[2],`run:${runId}:repo:123456:base:${'a'.repeat(40)}:patch:${result.patch.patchDigest}`);
  const queued=calls.find(x=>x.sql.includes('INSERT INTO work_items'));
  const payload=JSON.parse(String(queued?.values[2]));
  assert.equal(payload.executionId,result.patch.executionId);
  assert.equal(payload.repositoryId,'123456');
  assert.equal(payload.installationId,'789');
  assert.equal(payload.baseCommitSha,'a'.repeat(40));
  assert.equal(payload.patchDigest,result.patch.patchDigest);
  assert.ok(calls.some(x=>x.sql.includes('INSERT INTO repository_patch_executions')));
  assert.ok(calls.some(x=>x.sql.includes('repository.patch.requested')));
});

test('repository patch rejects unsafe paths before opening tenant transaction',async()=>{
  const {controller,calls}=harness();
  await assert.rejects(controller.createRepositoryPatch(request,projectId,runId,{...body,files:[{path:'../escape.ts',content:'x'}]}),/PATCH_FILE_PATH_OR_CONTENT_REJECTED/);
  assert.equal(calls.length,0);
});

test('repository patch requires approved grant and pinned successful run',async()=>{
  const noApproval=harness({approval:false});
  await assert.rejects(noApproval.controller.createRepositoryPatch(request,projectId,runId,body),(e:unknown)=>e instanceof ConflictException);
  assert.ok(!noApproval.calls.some(x=>x.sql.includes('INSERT INTO work_items')));
  const badRun=harness({runStatus:'running'});
  await assert.rejects(badRun.controller.createRepositoryPatch(request,projectId,runId,body),(e:unknown)=>e instanceof ConflictException);
  assert.equal(badRun.calls.length,1);
});

test('repository patch rejects non-engineers and duplicate queued work',async()=>{
  const viewer=harness({role:'viewer'});
  await assert.rejects(viewer.controller.createRepositoryPatch(request,projectId,runId,body),(e:unknown)=>e instanceof ForbiddenException);
  assert.equal(viewer.calls.length,0);
  const duplicate=harness({queue:false});
  await assert.rejects(duplicate.controller.createRepositoryPatch(request,projectId,runId,body),(e:unknown)=>e instanceof ConflictException);
});
