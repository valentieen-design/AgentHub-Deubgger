import ts from 'typescript';
import path from 'node:path';

export interface SemanticSourceFile { path: string; sha: string; content: string }

const IGNORED_ENVIRONMENT_DIAGNOSTICS = new Set([2307, 2688, 7016, 2580, 2503, 2584]);

export function inspectTypeScriptSemantics(files: SemanticSourceFile[]) {
  const supported = files.filter(file => /\.(?:ts|tsx|js|jsx)$/i.test(file.path));
  const virtualRoot = '/agenthub-virtual';
  const virtualFiles = new Map<string,string>();
  const originalPaths = new Map<string,string>();
  for (const file of supported) {
    const normalized = path.posix.normalize(file.path.replace(/\\/g,'/'));
    if (normalized.startsWith('../') || normalized === '..' || normalized.startsWith('/')) continue;
    const absolute = path.posix.resolve(virtualRoot, normalized);
    virtualFiles.set(absolute,file.content);
    originalPaths.set(absolute,file.path);
  }
  const rootNames = [...virtualFiles.keys()];
  const options: ts.CompilerOptions = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    allowJs: true,
    checkJs: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    types: [],
    allowSyntheticDefaultImports: true
  };
  const host = ts.createCompilerHost(options,true);
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.fileExists = fileName => virtualFiles.has(path.posix.resolve(fileName)) || originalFileExists(fileName);
  host.readFile = fileName => virtualFiles.get(path.posix.resolve(fileName)) ?? originalReadFile(fileName);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
    const normalized = path.posix.resolve(fileName);
    const source = virtualFiles.get(normalized);
    if (source !== undefined) {
      const lower = normalized.toLowerCase();
      const kind = lower.endsWith('.tsx') ? ts.ScriptKind.TSX
        : lower.endsWith('.jsx') ? ts.ScriptKind.JSX
        : lower.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
      return ts.createSourceFile(fileName,source,languageVersion,true,kind);
    }
    return originalGetSourceFile(fileName,languageVersion,onError,shouldCreateNewSourceFile);
  };
  const program = ts.createProgram({ rootNames, options, host });
  const findings: Array<{ path:string; code:number; message:string; line:number; column:number }> = [];
  for (const source of program.getSourceFiles()) {
    const originalPath = originalPaths.get(path.posix.resolve(source.fileName));
    if (!originalPath) continue;
    for (const diagnostic of program.getSemanticDiagnostics(source)) {
      if (IGNORED_ENVIRONMENT_DIAGNOSTICS.has(diagnostic.code)) continue;
      const position = diagnostic.start ?? 0;
      const location = source.getLineAndCharacterOfPosition(position);
      findings.push({
        path: originalPath,
        code: diagnostic.code,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText,' ').slice(0,500),
        line: location.line + 1,
        column: location.character + 1
      });
      if (findings.length >= 500) break;
    }
    if (findings.length >= 500) break;
  }
  const evidence = {
    adapter:'typescript-semantic-typecheck',
    dimensionMappingVersion:'agenthub-12d-v1',
    dimension:'D3',
    check:'typescript_semantics_and_type_compatibility',
    outcome:supported.length===0?'not_applicable':findings.length?'failed':'passed',
    filesAnalysed:rootNames.length,
    findings,
    limitations:[
      'Experimental TypeScript compiler semantic checks over bounded in-memory source files; no project build or code execution.',
      'Project tsconfig, external package declarations, generated types and full dependency graph are not loaded.',
      'Missing external module/type declaration diagnostics are excluded to avoid treating absent retrieval as a source defect.',
      'Only TypeScript/JavaScript files downloaded from the pinned revision within repository adapter limits are analysed.'
    ]
  };
  return evidence;
}
