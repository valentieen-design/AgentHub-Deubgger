export interface BinaryArtifact { path:string; sha:string; size:number; base64:string }

type BinaryRecord={path:string;sha:string;format:string;architecture:string|null;bitness:number|null;endianness:string|null;version:string|null};
type Finding={path:string;code:string;severity:'warning';message:string};

function architecture(machine:number):string {
  const names:Record<number,string>={
    3:'x86',40:'ARM',62:'x86_64',183:'AArch64',243:'RISC-V',
    0x8664:'x86_64',0x14c:'x86',0xaa64:'AArch64',0x1c0:'ARM'
  };
  return names[machine]??`unknown-machine-${machine}`;
}

export function inspectBinaryFormats(files:BinaryArtifact[]) {
  const binaries:BinaryRecord[]=[];
  const findings:Finding[]=[];
  for(const file of files.slice(0,20)) {
    const bytes=Buffer.from(file.base64,'base64');
    if(bytes.length!==file.size || bytes.length<4) {
      findings.push({path:file.path,code:'BINARY_HEADER_TRUNCATED',severity:'warning',message:'Binary blob size or header is invalid.'});
      continue;
    }
    if(bytes.subarray(0,4).equals(Buffer.from([0x00,0x61,0x73,0x6d]))) {
      if(bytes.length<8) {
        findings.push({path:file.path,code:'BINARY_HEADER_TRUNCATED',severity:'warning',message:'WebAssembly header is truncated.'});
        continue;
      }
      binaries.push({path:file.path,sha:file.sha,format:'WebAssembly',architecture:null,bitness:null,endianness:'little',version:`0x${bytes.readUInt32LE(4).toString(16)}`});
      continue;
    }
    if(bytes.subarray(0,4).equals(Buffer.from([0x7f,0x45,0x4c,0x46]))) {
      if(bytes.length<20 || ![1,2].includes(bytes[4]!) || ![1,2].includes(bytes[5]!)) {
        findings.push({path:file.path,code:'ELF_HEADER_INVALID',severity:'warning',message:'ELF class, byte order or machine header is invalid or truncated.'});
        continue;
      }
      const little=bytes[5]===1;
      const machine=little?bytes.readUInt16LE(18):bytes.readUInt16BE(18);
      binaries.push({path:file.path,sha:file.sha,format:'ELF',architecture:architecture(machine),bitness:bytes[4]===2?64:32,endianness:little?'little':'big',version:null});
      continue;
    }
    if(bytes[0]===0x4d && bytes[1]===0x5a) {
      if(bytes.length<0x40) {
        findings.push({path:file.path,code:'PE_HEADER_TRUNCATED',severity:'warning',message:'DOS/PE header is truncated.'});
        continue;
      }
      const offset=bytes.readUInt32LE(0x3c);
      if(offset+26>bytes.length || bytes.toString('ascii',offset,offset+4)!=='PE\0\0') {
        findings.push({path:file.path,code:'PE_HEADER_INVALID',severity:'warning',message:'MZ signature is present but the PE header is invalid or truncated.'});
        continue;
      }
      const machine=bytes.readUInt16LE(offset+4);
      const optional=bytes.readUInt16LE(offset+24);
      binaries.push({path:file.path,sha:file.sha,format:'PE',architecture:architecture(machine),bitness:optional===0x20b?64:optional===0x10b?32:null,endianness:'little',version:null});
      continue;
    }
    const magic=bytes.readUInt32BE(0);
    const machO=new Map<number,{little:boolean;bitness:number}>([
      [0xfeedface,{little:false,bitness:32}],[0xcefaedfe,{little:true,bitness:32}],
      [0xfeedfacf,{little:false,bitness:64}],[0xcffaedfe,{little:true,bitness:64}]
    ]).get(magic);
    if(machO) {
      if(bytes.length<8) {
        findings.push({path:file.path,code:'MACHO_HEADER_TRUNCATED',severity:'warning',message:'Mach-O header is truncated.'});
        continue;
      }
      const cpu=machO.little?bytes.readUInt32LE(4):bytes.readUInt32BE(4);
      binaries.push({path:file.path,sha:file.sha,format:'Mach-O',architecture:architecture(cpu),bitness:machO.bitness,endianness:machO.little?'little':'big',version:null});
      continue;
    }
    findings.push({path:file.path,code:'BINARY_FORMAT_UNRECOGNIZED',severity:'warning',message:'The bounded binary artifact did not match a supported ELF, PE, Mach-O or WebAssembly header.'});
  }
  return {
    adapter:'binary-format-header-inspector',
    dimensionMappingVersion:'agenthub-12d-v1',
    dimension:'D8',
    check:'binary_object_format_and_architecture_metadata',
    outcome:files.length===0?'not_applicable':findings.length?'warning':'passed',
    filesAnalysed:files.length,
    binaries,
    findings,
    limitations:[
      'Experimental header parsing only; no disassembly, symbolication, relocation parsing, ABI compatibility analysis or instruction inspection.',
      'Only bounded ELF, PE, Mach-O and WebAssembly header metadata is recognised.',
      'No binary is executed and no dynamic loader or target runtime is invoked.',
      'Only up to 20 artifacts and 4 MiB are retrieved from the pinned GitHub revision.'
    ]
  };
}
