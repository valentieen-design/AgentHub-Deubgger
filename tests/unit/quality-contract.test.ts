import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTestDefinition} from '../../services/quality-engine/src/test-contract';
const base={id:'test-1',version:1,name:'Homepage smoke',modality:'browser' as const,environmentId:'local',createdAt:new Date().toISOString(),createdBy:'user-1'};
test('test contract accepts a valid browser journey',()=>{assert.deepEqual(validateTestDefinition({...base,steps:[{id:'s1',kind:'navigate',url:'https://example.com'}]}),[]);});
test('test contract rejects API-only step in browser test',()=>{assert.equal(validateTestDefinition({...base,steps:[{id:'s1',kind:'request',url:'https://example.com'}]}).some(i=>i.code==='modality_mismatch'),true);});
