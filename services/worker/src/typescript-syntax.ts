import ts from 'typescript';

export interface SourceTextFile {
  path: string;
  sha: string;
  content: string;
}

export function inspectTypeScriptSyntax(files: SourceTextFile[]) {
  const supported = files.filter((file) => /\.(ts|tsx|js|jsx)$/i.test(file.path));
  const findings: Array<{
    path: string;
    code: number;
    message: string;
    line: number;
    column: number;
  }> = [];

  for (const file of supported) {
    const lower = file.path.toLowerCase();
    const scriptKind = lower.endsWith('.tsx') ? ts.ScriptKind.TSX
      : lower.endsWith('.jsx') ? ts.ScriptKind.JSX
      : lower.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
    const source = ts.createSourceFile(
      file.path,
      file.content,
      ts.ScriptTarget.Latest,
      true,
      scriptKind
    );
    const parseDiagnostics = (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
    for (const diagnostic of parseDiagnostics) {
      const position = diagnostic.start ?? 0;
      const location = source.getLineAndCharacterOfPosition(position);
      findings.push({
        path: file.path,
        code: diagnostic.code,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
        line: location.line + 1,
        column: location.character + 1
      });
      if (findings.length >= 500) break;
    }
    if (findings.length >= 500) break;
  }

  const outcome = supported.length === 0 ? 'not_applicable'
    : findings.length === 0 ? 'passed' : 'failed';
  const evidence = {
    adapter: 'typescript-parser',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D2',
    check: 'typescript_javascript_syntax',
    outcome,
    filesAnalysed: supported.length,
    findings,
    limitations: [
      'Parser diagnostics only; no type checking, semantic analysis, linting or execution.',
      'Only downloaded TypeScript and JavaScript source files within the GitHub adapter limits are analysed.',
      'A clean parse is not proof that the application builds or behaves correctly.'
    ]
  };
  return evidence;
}
