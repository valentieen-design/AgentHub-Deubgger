import test from 'node:test';
import assert from 'node:assert/strict';
import {transitionRun,type RunRecord} from '../../services/orchestrator/src/run-machine';
const base:RunRecord={id:'run-1',tenantId:'tenant-1',status:'queued',attempt:1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',revision:'a'.repeat(40)};
test('run follows an allowed transition',()=>{assert.equal(transitionRun(base,'planning').status,'planning');});
test('run rejects skipping verification',()=>{assert.throws(()=>transitionRun(base,'succeeded'),/Invalid run transition/);});
