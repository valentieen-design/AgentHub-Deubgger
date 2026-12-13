import ts from 'typescript';
import { createHash } from 'node:crypto';

export interface AccessibilitySource { path: string; sha: string; content: string }

export function inspectAccessibilitySemantics(files: AccessibilitySource[]) {
  const findings: Array<{ path: string; line: number; code: string; message: string }> = [];
  let filesScanned = 0;
  for (const file of files) {
    if (!/\.(tsx|jsx)$/i.test(file.path)) continue;
    filesScanned += 1;
    const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
    const labelTargets = new Set<string>();
    const elements: ts.JsxOpeningLikeElement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        elements.push(node);
        const tag = node.tagName.getText(source).toLowerCase();
        if (tag === 'label') {
          const htmlFor = node.attributes.properties.find((attribute): attribute is ts.JsxAttribute =>
            ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'htmlFor');
          if (htmlFor?.initializer && ts.isStringLiteral(htmlFor.initializer)) labelTargets.add(htmlFor.initializer.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);

    for (const element of elements) {
      const tag = element.tagName.getText(source).toLowerCase();
      const attrs = element.attributes.properties;
      const has = (name: string) => attrs.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === name);
      const value = (name: string) => {
        const attr = attrs.find((attribute): attribute is ts.JsxAttribute =>
          ts.isJsxAttribute(attribute) && attribute.name.getText(source) === name);
        return attr?.initializer && ts.isStringLiteral(attr.initializer) ? attr.initializer.text : null;
      };
      const line = source.getLineAndCharacterOfPosition(element.getStart(source)).line + 1;

      if (tag === 'img' && !has('alt')) {
        findings.push({ path: file.path, line, code: 'IMAGE_ALT_MISSING', message: 'Provide an alt attribute; use empty alt only for decorative images.' });
      }
      if (['input', 'select', 'textarea'].includes(tag) && value('type') !== 'hidden') {
        const id = value('id');
        const hasName = has('aria-label') || has('aria-labelledby') || has('title') || (id !== null && labelTargets.has(id));
        if (!hasName) findings.push({ path: file.path, line, code: 'FORM_CONTROL_NAME_MISSING', message: 'Provide an accessible name with a label, aria-label or aria-labelledby.' });
      }
      if ((tag === 'button' || tag === 'a') && ts.isJsxSelfClosingElement(element) && !has('aria-label') && !has('title')) {
        findings.push({ path: file.path, line, code: 'EMPTY_INTERACTIVE_ELEMENT', message: 'Empty interactive elements need an accessible name.' });
      }
      if (has('onClick') && !['button', 'a', 'input', 'select', 'textarea'].includes(tag) && !has('role')) {
        findings.push({ path: file.path, line, code: 'CLICK_TARGET_WITHOUT_ROLE', message: 'Non-native click targets should expose an appropriate interactive role and keyboard behavior.' });
      }
    }
  }

  const evidence = {
    adapter: 'typescript-jsx-accessibility-audit',
    dimensionMappingVersion: 'cross-cutting-v1',
    dimension: 'CROSS_CUTTING_ACCESSIBILITY',
    check: 'jsx_accessible_names_and_interaction_semantics',
    outcome: findings.length ? 'warning' : filesScanned ? 'passed' : 'not_applicable',
    filesScanned,
    findingCount: findings.length,
    findings,
    limitations: [
      'AST-based JSX heuristic; it does not calculate the complete accessibility tree or rendered accessible names.',
      'Cross-file labels, component abstractions, runtime-generated content and custom widgets may not be resolved.',
      'No browser, assistive technology or automated axe-core execution is performed.',
      'Only bounded TSX/JSX files retrieved from the pinned commit are inspected.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
