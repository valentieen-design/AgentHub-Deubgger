import ts from 'typescript';

export interface FlowSourceFile { path:string; sha:string; content:string }

type Finding = { path:string; line:number; column:number; code:string; severity:'warning'; message:string };

function isUntrustedSource(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node)) return false;
  const name=node.name.text.toLowerCase();
  if (!['body','query','params'].includes(name)) return false;
  let expression: ts.Expression=node.expression;
  while (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) expression=expression.expression;
  return ts.isIdentifier(expression) && ['req','request','ctx','context'].includes(expression.text.toLowerCase());
}

function containsTainted(node: ts.Node, tainted: Set<string>): boolean {
  if (isUntrustedSource(node)) return true;
  if (ts.isIdentifier(node) && tainted.has(node.text)) return true;
  let found=false;
  node.forEachChild(child=>{ if (!found && containsTainted(child,tainted)) found=true; });
  return found;
}

function sinkKind(node: ts.CallExpression): string | null {
  const expression=node.expression;
  if (ts.isIdentifier(expression)) {
    const name=expression.text.toLowerCase();
    if (name==='eval' || name==='function') return 'UNTRUSTED_INPUT_TO_DYNAMIC_CODE';
    if (['exec','execsync','execfile','execfilesync','spawn','spawnsync'].includes(name)) return 'UNTRUSTED_INPUT_TO_COMMAND';
  }
  if (ts.isPropertyAccessExpression(expression)) {
    const name=expression.name.text.toLowerCase();
    if (['exec','execsync','execfile','execfilesync','spawn','spawnsync'].includes(name)) return 'UNTRUSTED_INPUT_TO_COMMAND';
    if (['query','execute','raw'].includes(name)) return 'UNTRUSTED_INPUT_TO_SQL';
    if (name==='write' && expression.expression.getText().toLowerCase().includes('document')) return 'UNTRUSTED_INPUT_TO_DOM';
  }
  return null;
}

export function inspectControlDataFlow(files: FlowSourceFile[]) {
  const supported=files.filter(file=>/\.(?:ts|tsx|js|jsx)$/i.test(file.path));
  const findings:Finding[]=[];
  for (const file of supported) {
    const source=ts.createSourceFile(file.path,file.content,ts.ScriptTarget.Latest,true,
      file.path.toLowerCase().endsWith('.tsx')?ts.ScriptKind.TSX:
      file.path.toLowerCase().endsWith('.jsx')?ts.ScriptKind.JSX:
      file.path.toLowerCase().endsWith('.js')?ts.ScriptKind.JS:ts.ScriptKind.TS);
    const tainted=new Set<string>();
    const report=(node:ts.Node,code:string,message:string)=>{
      const position=source.getLineAndCharacterOfPosition(node.getStart(source));
      findings.push({path:file.path,line:position.line+1,column:position.character+1,code,severity:'warning',message});
    };
    const visit=(node:ts.Node):void=>{
      if(ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        if(containsTainted(node.initializer,tainted)) tainted.add(node.name.text);
      } else if(ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(node.left)) {
        if(containsTainted(node.right,tainted)) tainted.add(node.left.text);
        else tainted.delete(node.left.text);
      }
      if(ts.isCallExpression(node)) {
        const sink=sinkKind(node);
        if(sink && node.arguments.some(argument=>containsTainted(argument,tainted))) {
          const messages:Record<string,string>={
            UNTRUSTED_INPUT_TO_DYNAMIC_CODE:'Request-derived input reaches a dynamic code evaluation sink.',
            UNTRUSTED_INPUT_TO_COMMAND:'Request-derived input reaches a process execution sink.',
            UNTRUSTED_INPUT_TO_SQL:'Request-derived input reaches a query/execute sink; use parameterized queries.',
            UNTRUSTED_INPUT_TO_DOM:'Request-derived input reaches a document output sink; review contextual escaping.'
          };
          report(node,sink,messages[sink]!);
        }
      }
      if(ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.EqualsToken
        && ts.isPropertyAccessExpression(node.left) && node.left.name.text==='innerHTML'
        && containsTainted(node.right,tainted)) {
        report(node,'UNTRUSTED_INPUT_TO_DOM','Request-derived input is assigned to innerHTML without a proven sanitization step.');
      }
      node.forEachChild(visit);
    };
    visit(source);
    if(findings.length>=500) break;
  }
  return {
    adapter:'intra-file-source-to-sink-dataflow',
    dimensionMappingVersion:'agenthub-12d-v1',
    dimension:'D4',
    check:'request_input_to_sensitive_sink',
    outcome:supported.length===0?'not_applicable':findings.length?'warning':'passed',
    filesAnalysed:supported.length,
    findings:findings.slice(0,500),
    limitations:[
      'Experimental intra-file AST taint heuristic; no full control-flow graph, call graph, interprocedural propagation or symbolic execution.',
      'Sanitizer and parameterized-query recognition is incomplete; findings require human review and false positives/negatives are possible.',
      'Only bounded TypeScript/JavaScript source files from the pinned revision are inspected.',
      'A clean result does not prove the absence of injection or data-flow vulnerabilities.'
    ]
  };
}
