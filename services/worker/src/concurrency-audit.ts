import ts from 'typescript';

export interface ConcurrencySourceFile { path:string; sha:string; content:string }

export function inspectConcurrencyPatterns(files:ConcurrencySourceFile[]) {
  const supported=files.filter(file=>/\.(?:ts|tsx|js|jsx)$/i.test(file.path));
  const findings:Array<{path:string;line:number;column:number;code:string;severity:'warning';message:string}>=[];
  for(const file of supported) {
    const source=ts.createSourceFile(file.path,file.content,ts.ScriptTarget.Latest,true,
      file.path.toLowerCase().endsWith('.tsx')?ts.ScriptKind.TSX:
      file.path.toLowerCase().endsWith('.jsx')?ts.ScriptKind.JSX:
      file.path.toLowerCase().endsWith('.js')?ts.ScriptKind.JS:ts.ScriptKind.TS);
    const report=(node:ts.Node,code:string,message:string)=>{
      const point=source.getLineAndCharacterOfPosition(node.getStart(source));
      findings.push({path:file.path,line:point.line+1,column:point.character+1,code,severity:'warning',message});
    };
    const visit=(node:ts.Node):void=>{
      if(ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ['forEach','map'].includes(node.expression.name.text)
        && node.arguments.length>0) {
        const callback=node.arguments[0]!;
        if((ts.isArrowFunction(callback)||ts.isFunctionExpression(callback)) && callback.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword)) {
          report(node,'ASYNC_CALLBACK_NOT_JOINED','An async callback is passed to a synchronous array iterator; returned promises are not awaited by forEach/map.');
        }
      }
      if(ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ['on','addListener','once'].includes(node.expression.name.text)
        && node.arguments.length>1) {
        const callback=node.arguments[node.arguments.length-1]!;
        if((ts.isArrowFunction(callback)||ts.isFunctionExpression(callback)) && callback.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword)) {
          report(node,'ASYNC_EVENT_HANDLER_UNOBSERVED','An async event listener may reject without the emitter observing or awaiting its promise.');
        }
      }
      if(ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
        const call=node.expression;
        const name=ts.isIdentifier(call.expression)?call.expression.text.toLowerCase():
          ts.isPropertyAccessExpression(call.expression)?call.expression.name.text.toLowerCase():'';
        const knownAsync=new Set(['fetch','writefile','writefilesync','readfile','readfilesync','query','execute','publish','send','save','commit']);
        const parent=node.parent;
        const inAsync=(()=>{let current:ts.Node|null=node;while(current){if((ts.isFunctionDeclaration(current)||ts.isMethodDeclaration(current)||ts.isArrowFunction(current)||ts.isFunctionExpression(current))&&current.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword))return true;current=current.parent;}return false;})();
        if(inAsync && knownAsync.has(name)) {
          report(call,'UNAWAITED_ASYNC_OPERATION','A known asynchronous operation is used as a bare expression inside an async function; verify rejection handling and ordering.');
        }
      }
      node.forEachChild(visit);
    };
    visit(source);
    if(findings.length>=500) break;
  }
  return {
    adapter:'static-concurrency-ordering-audit',
    dimensionMappingVersion:'agenthub-12d-v1',
    dimension:'D6',
    check:'async_ordering_and_unobserved_promises',
    outcome:supported.length===0?'not_applicable':findings.length?'warning':'passed',
    filesAnalysed:supported.length,
    findings:findings.slice(0,500),
    limitations:[
      'Static AST heuristics only; no thread/lock graph, scheduler observation, race detector, distributed trace or fault injection.',
      'Known asynchronous API names are heuristic and may produce false positives or miss custom promise-returning functions.',
      'The audit does not prove deadlock freedom, linearizability or consistency.',
      'Only bounded TypeScript/JavaScript source files from the pinned revision are inspected.'
    ]
  };
}
