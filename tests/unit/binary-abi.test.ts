import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectBinaryFormats } from '../../services/worker/src/binary-abi';

function artifact(path:string,bytes:Buffer) {
  return {path,sha:'a'.repeat(40),size:bytes.length,base64:bytes.toString('base64')};
}

test('D8 identifies bounded WebAssembly and ELF architecture metadata', () => {
  const wasm=Buffer.from([0x00,0x61,0x73,0x6d,0x01,0x00,0x00,0x00]);
  const elf=Buffer.alloc(20);
  elf.set([0x7f,0x45,0x4c,0x46,2,1],0);
  elf.writeUInt16LE(62,18);
  const result=inspectBinaryFormats([artifact('module.wasm',wasm),artifact('app.elf',elf)]);
  assert.equal(result.dimension,'D8');
  assert.equal(result.outcome,'passed');
  assert.equal(result.binaries[0]?.format,'WebAssembly');
  assert.equal(result.binaries[1]?.format,'ELF');
  assert.equal(result.binaries[1]?.architecture,'x86_64');
  assert.equal(result.binaries[1]?.bitness,64);
});

test('D8 identifies PE machine and optional-header bitness', () => {
  const pe=Buffer.alloc(0x40+26);
  pe.write('MZ',0,'ascii');
  pe.writeUInt32LE(0x40,0x3c);
  pe.write('PE\0\0',0x40,'binary');
  pe.writeUInt16LE(0x8664,0x44);
  pe.writeUInt16LE(0x20b,0x40+24);
  const result=inspectBinaryFormats([artifact('app.exe',pe)]);
  assert.equal(result.outcome,'passed');
  assert.equal(result.binaries[0]?.format,'PE');
  assert.equal(result.binaries[0]?.architecture,'x86_64');
  assert.equal(result.binaries[0]?.bitness,64);
});

test('D8 warns on unsupported formats and reports not applicable when no binaries exist', () => {
  const result=inspectBinaryFormats([artifact('archive.bin',Buffer.from('not a supported executable format'))]);
  assert.equal(result.outcome,'warning');
  assert.ok(result.findings.some(item=>item.code==='BINARY_FORMAT_UNRECOGNIZED'));
  assert.equal(inspectBinaryFormats([]).outcome,'not_applicable');
});
