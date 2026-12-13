import ts from 'typescript';

export interface ResourceSourceFile { path:string; sha:string; content:string }

type ResourceKind='interval'|'listener'|'worker'|'websocket'|'stream';
const acquisitionNames:Record<ResourceKind,string[]> = {
  interval:['setInterval'],
  listener:['addEventListener'],
  worker:['Worker'],
  websocket:['WebSocket'],
  stream:['createReadStream','createWriteStream']
};
const cleanupNames:Record<ResourceKind,string[]> = {
  interval:['clearInterval'],
  listener:['removeEventListener'],
  worker:['terminate'],
  websocket:['close'],
  stream:['close','destroy']
};

export function inspectResourceLifecycle(files:ResourceSourceFile[]) {
  const supported=files.filter(file=>/\.(?:ts|tsx|js|jsx)$/i.test(file.path));
  const findings:Array<{path:string;line:number;column:number;code:string;severity:'warning';message:string}>=[];
  for(const file of supported) {
    const source=ts.createSourceFile(file.path,file.content,ts.ScriptTarget.Latest,true,
      file.path.toLowerCase().endsWith('.tsx')?ts.ScriptKind.TSX:
      file.path.toLowerCase().endsWith('.jsx')?ts.ScriptKind.JSX:
      file.path.toLowerCase().endsWith('.js')?ts.ScriptKind.JS:ts.ScriptKind.TS);
    const acquisitions:Record<ResourceKind,ts.Node[]>={interval:[],listener:[],worker:[],websocket:[],stream:[]};
    const cleanupCounts:Record<ResourceKind,number>={interval:0,listener:0,worker:0,websocket:0,stream:0};
    const visit=(node:ts.Node):void=>{
      if(ts.isCallExpression(node)) {
        const name=ts.isIdentifier(node.expression)?node.expression.text:
          ts.isPropertyAccessExpression(node.expression)?node.expression.name.text:'';
        for(const kind of Object.keys(acquisitionNames) as ResourceKind[]) {
          if(acquisitionNames[kind].includes(name)) acquisitions[kind].push(node);
          if(cleanupNames[kind].includes(name)) cleanupCounts[kind]++;
        }
      }
      if(ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
        const name=node.expression.text;
        if(name==='Worker') acquisitions.worker.push(node);
        if(name==='WebSocket') acquisitions.websocket.push(node);
      }
      node.forEachChild(visit);
    };
    visit(source);
    const messages:Record<ResourceKind,string>={
      interval:'setInterval is used without a matching clearInterval call in this file.',
      listener:'addEventListener is used without a matching removeEventListener call in this file.',
      worker:'A Worker is created without a matching terminate call in this file.',
      websocket:'A WebSocket is created without a matching close call in this file.',
      stream:'A stream is created without a matching close or destroy call in this file.'
    };
    for(const kind of Object.keys(acquisitions) as ResourceKind[]) {
      if(acquisitions[kind].length>cleanupCounts[kind]) {
        const node=acquisitions[kind][0]!;
        const point=source.getLineAndCharacterOfPosition(node.getStart(source));
        findings.push({
          path:file.path,line:point.line+1,column:point.character+1,
          code:`RESOURCE_CLEANUP_MISSING_${kind.toUpperCase()}`,severity:'warning',message:messages[kind]
        });
      }
    }
  }
  return {
    adapter:'static-resource-lifecycle-audit',
    dimensionMappingVersion:'agenthub-12d-v1',
    dimension:'D7',
    check:'timer_listener_worker_socket_stream_lifecycle',
    outcome:supported.length===0?'not_applicable':findings.length?'warning':'passed',
    filesAnalysed:supported.length,
    findings:findings.slice(0,500),
    limitations:[
      'Static same-file acquisition/cleanup counting only; it does not prove object reachability, heap retention, memory corruption or resource exhaustion.',
      'Cleanup may occur in another module, callback, finally block or framework lifecycle hook and may not be recognised.',
      'No heap profiler, sanitizer, CPU/GPU telemetry, I/O profiler or runtime instrumentation is performed.',
      'Only bounded TypeScript/JavaScript source files from the pinned revision are inspected.'
    ]
  };
}
