import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRepair} from '../../services/debugger/src/repair-gate';
const evidence={reproductionPassed:true,unitTestsPassed:true,integrationTestsPassed:true,securityChecksPassed:true,independentVerifier:true,patchHash:'a'.repeat(40),sourceRevision:'b'.repeat(40),limitations:[]};
test('repair gate accepts complete independent evidence',()=>{assert.equal(evaluateRepair(evidence).accepted,true);});
test('repair gate blocks missing independent verification',()=>{const result=evaluateRepair({...evidence,independentVerifier:false});assert.equal(result.accepted,false);assert.ok(result.blockers.length>0);});
