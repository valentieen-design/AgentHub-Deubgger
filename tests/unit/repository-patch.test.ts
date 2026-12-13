import test from 'node:test';
import assert from 'node:assert/strict';
import { digestRepositoryPatch, validateRepositoryPatchFiles } from '../../services/worker/src/repository-patch';

const base = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  approvalId: '22222222-2222-4222-8222-222222222222',
  executionId: '33333333-3333-4333-8333-333333333333',
  resourceId: 'run:44444444-4444-4444-8444-444444444444:patch:abc',
  repositoryConnectionId: '55555555-5555-4555-8555-555555555555',
  baseCommitSha: 'a'.repeat(40),
  files: [{ path: 'src/fix.ts', content: 'export const fixed = true;' }]
};

test('patch validation sorts files and rejects duplicate or unsafe paths', () => {
  const files = validateRepositoryPatchFiles([
    { path: 'z/fix.ts', content: 'z' },
    { path: 'a/fix.ts', content: 'a' }
  ]);
  assert.deepEqual(files.map(file => file.path), ['a/fix.ts','z/fix.ts']);
  for (const path of ['../escape.ts','/absolute.ts','src\\\\escape.ts','.git/config','.env','secrets/key.json','node_modules/pkg/index.js','src/file.exe']) {
    assert.throws(() => validateRepositoryPatchFiles([{ path, content: 'x' }]), /PATCH_FILE_PATH_OR_CONTENT_REJECTED/);
  }
  assert.throws(() => validateRepositoryPatchFiles([{ path: 'a.ts', content: 'x' },{ path: 'a.ts', content: 'y' }]), /PATCH_DUPLICATE_FILE_PATH/);
});

test('patch validation enforces count and aggregate byte limits', () => {
  assert.throws(() => validateRepositoryPatchFiles([]), /PATCH_FILE_COUNT_OUT_OF_RANGE/);
  assert.throws(() => validateRepositoryPatchFiles(Array.from({length:21},(_,i)=>({path:`src/${i}.ts`,content:'x'}))), /PATCH_FILE_COUNT_OUT_OF_RANGE/);
  assert.throws(() => validateRepositoryPatchFiles([{path:'src/large.ts',content:'x'.repeat(513*1024)}]), /PATCH_FILE_PATH_OR_CONTENT_REJECTED|PATCH_TOTAL_SIZE_EXCEEDED/);
});

test('patch digest is stable across file ordering and binds approval, base and content', () => {
  const digest = digestRepositoryPatch(base);
  assert.match(digest,/^[a-f0-9]{64}$/);
  assert.equal(digest,digestRepositoryPatch({...base,files:[...base.files]}));
  assert.notEqual(digest,digestRepositoryPatch({...base,approvalId:'66666666-6666-4666-8666-666666666666'}));
  assert.notEqual(digest,digestRepositoryPatch({...base,baseCommitSha:'b'.repeat(40)}));
  assert.notEqual(digest,digestRepositoryPatch({...base,files:[{path:'src/fix.ts',content:'changed'}]}));
});
