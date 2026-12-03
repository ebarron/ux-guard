import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { resolveExistingRepositoryPath } from './config.mjs';
import { ConfigError } from './yaml.mjs';

export const DEBT_RULES = [
  'inline-style',
  'px-literal',
  'raw-button',
  'icon-library',
  'hard-coded-color',
];

const PX = /(?<![\w.-])\d+(?:\.\d+)?px\b/g;
const HEX = /(?:^|[\s,(:])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?)\(/g;

export function listSourceFiles(root, config) {
  const { roots, extensions, exclude } = config.patterns;
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      throw new ConfigError(`pattern root ${relative(root, dir) || '.'} could not be read from the working tree`);
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!extensions.some((extension) => entry.name.endsWith(extension))) continue;
      if (exclude.some((suffix) => entry.name.endsWith(suffix))) continue;
      files.push(relative(root, full).split(sep).join('/'));
    }
  };
  for (const scanRoot of roots) {
    walk(resolveExistingRepositoryPath(root, scanRoot, `pattern root ${scanRoot}`, true));
  }
  if (files.length === 0) throw new ConfigError('pattern scan found no source files');
  return files.sort();
}

// scanSource returns control-prop values and debt counts for one file.
export function scanSource(ts, fileName, text, config) {
  const { components, icons } = config.patterns;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const controls = [];
  const componentUsages = [];
  const occurrences = [];
  const debt = Object.fromEntries(DEBT_RULES.map((rule) => [rule, 0]));
  const localComponents = new Map();
  const localCallAdapters = new Map();
  const location = (node, offset = 0) => {
    const point = source.getLineAndCharacterOfPosition(
      Math.min(node.getEnd(), node.getStart(source) + offset),
    );
    return {
      file: fileName,
      line: point.line + 1,
      column: point.character + 1,
    };
  };
  const recordDebt = (rule, node, offset = 0) => {
    debt[rule] += 1;
    occurrences.push({ rule, ...location(node, offset) });
  };

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const moduleName = statement.moduleSpecifier.text;
    if (isIconModule(moduleName, icons) && !icons.allowed.includes(moduleName)) {
      recordDebt('icon-library', statement);
    }
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    if (
      moduleName === components.module ||
      (components.modules ?? []).includes(moduleName)
    ) {
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (components.names.includes(imported)) {
          localComponents.set(element.name.text, imported);
        }
      }
    }
    for (const adapter of components.adapters ?? []) {
      if (adapter.module !== moduleName) continue;
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        const canonical = adapter.names?.[imported];
        if (canonical) localComponents.set(element.name.text, canonical);
      }
    }
    for (const adapter of components.callAdapters ?? []) {
      if (adapter.module !== moduleName) continue;
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (imported === adapter.imported) {
          localCallAdapters.set(element.name.text, adapter);
        }
      }
    }
  }
  if (components.themeTokens?.fontFamily === true) {
    for (const match of text.matchAll(
      /(?:fontFamily|font-family)\s*:\s*(['"`])([^'"`\r\n]+)\1/g,
    )) {
      const start = match.index ?? 0;
      const point = source.getLineAndCharacterOfPosition(start);
      const fileLocation = {
        file: fileName,
        line: point.line + 1,
        column: point.character + 1,
      };
      componentUsages.push({
        component: 'ThemeFontToken',
        props: { token: match[2].trim() },
        evidence: {
          props: {},
          text: [match[2].trim()],
        },
        occurrence: {
          id:
            `component:ThemeFontToken:${fileName}:` +
            `${fileLocation.line}:${fileLocation.column}`,
          conditionalMemberships: 1,
        },
        ...fileLocation,
      });
    }
  }

  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (tag === 'button') recordDebt('raw-button', node);
      const component =
        localComponents.get(tag) ??
        components.native?.[tag.toLowerCase()] ??
        null;
      const observedProps = {};
      const evidenceProps = {};
      const matcherProps = new Set([
        ...(components.props ?? []),
        ...(components.reviewProps ?? []),
      ]);
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const name = attribute.name.getText(source);
        if (name === 'style' && attribute.initializer && ts.isJsxExpression(attribute.initializer)) {
          recordDebt('inline-style', attribute);
        }
        if (component && matcherProps.has(name)) {
          const values = attributeValues(ts, attribute);
          observedProps[name] = values;
          if (components.props.includes(name)) {
            for (const value of values) {
              controls.push({ key: `${component}.${name}`, value });
            }
          }
        }
        if (component && (components.evidenceProps ?? []).includes(name)) {
          evidenceProps[name] = evidenceAttributeValues(ts, attribute);
        }
      }
      if (component) {
        const combinations = cartesianProps(observedProps);
        const point = location(node);
        const occurrenceId =
          `component:${component}:${point.file}:${point.line}:${point.column}`;
        for (const props of combinations.length ? combinations : [{}]) {
          componentUsages.push({
            component,
            props,
            evidence: {
              props: Object.fromEntries(
                Object.entries(evidenceProps)
                  .sort(([left], [right]) => left.localeCompare(right))
                  .map(([name, values]) => [
                    name,
                    [...new Set(values)].sort(),
                  ]),
              ),
              text: jsxTextEvidence(ts, node),
            },
            occurrence: {
              id: occurrenceId,
              conditionalMemberships: combinations.length,
            },
            ...point,
          });
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression)
    ) {
      const adapter = localCallAdapters.get(node.expression.expression.text);
      if (adapter && node.expression.name.text === adapter.member) {
        const point = location(node);
        componentUsages.push({
          component: adapter.component,
          props: {},
          evidence: {
            props: {},
            text: node.arguments.flatMap((argument) =>
              evidenceExpressionValues(ts, argument),
            ),
          },
          occurrence: {
            id:
              `component:${adapter.component}:${point.file}:` +
              `${point.line}:${point.column}`,
            conditionalMemberships: 0,
          },
          ...point,
        });
      }
    }
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && !isFragmentLink(ts, node)) {
      countText(node.text, (rule, offset) => recordDebt(rule, node, offset));
    } else if (ts.isTemplateExpression(node)) {
      countText(node.head.text, (rule, offset) => recordDebt(rule, node.head, offset));
      for (const span of node.templateSpans) {
        countText(span.literal.text, (rule, offset) =>
          recordDebt(rule, span.literal, offset),
        );
      }
    } else if (ts.isJsxText(node)) {
      countText(node.text, (rule, offset) => recordDebt(rule, node, offset));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { controls, componentUsages, occurrences, debt };
}

// `href="#add"` is a fragment link, not the color #add.
function isFragmentLink(ts, node) {
  return ts.isJsxAttribute(node.parent) && node.parent.name.getText() === 'href';
}

function isIconModule(moduleName, icons) {
  return icons.modules.some((prefix) => moduleName === prefix || moduleName.startsWith(`${prefix}/`));
}

function countText(text, record) {
  for (const match of text.matchAll(PX)) {
    record('px-literal', match.index ?? 0);
  }
  for (const expression of [HEX, COLOR_FUNCTION]) {
    for (const match of text.matchAll(expression)) {
      record('hard-coded-color', match.index ?? 0);
    }
  }
}

// A conditional whose branches are literals contributes each literal, so
// `{active ? 'filled' : 'light'}` reads as filled and light.
function attributeValues(ts, attribute) {
  const init = attribute.initializer;
  if (!init) return ['true'];
  if (ts.isStringLiteral(init)) return [init.text];
  if (ts.isJsxExpression(init) && init.expression) return expressionValues(ts, init.expression);
  return ['dynamic'];
}

function evidenceAttributeValues(ts, attribute) {
  const init = attribute.initializer;
  if (!init) return ['true'];
  if (ts.isStringLiteral(init)) return [init.text];
  if (ts.isJsxExpression(init) && init.expression) {
    return evidenceExpressionValues(ts, init.expression);
  }
  return ['dynamic'];
}

function evidenceExpressionValues(ts, expression) {
  while (ts.isParenthesizedExpression(expression)) {
    expression = expression.expression;
  }
  if (
    ts.isStringLiteralLike(expression) ||
    ts.isNumericLiteral(expression)
  ) {
    return [expression.text];
  }
  if (ts.isIdentifier(expression)) return [`identifier:${expression.text}`];
  if (ts.isConditionalExpression(expression)) {
    return [
      ...evidenceExpressionValues(ts, expression.whenTrue),
      ...evidenceExpressionValues(ts, expression.whenFalse),
    ];
  }
  return ['dynamic'];
}

function jsxTextEvidence(ts, node) {
  if (!ts.isJsxOpeningElement(node) || !ts.isJsxElement(node.parent)) {
    return [];
  }
  const values = [];
  const collect = (child) => {
    if (ts.isJsxText(child)) {
      const text = child.text.replace(/\s+/g, ' ').trim();
      if (text) values.push(text);
      return;
    }
    if (ts.isJsxExpression(child)) {
      if (child.expression) {
        values.push(...evidenceExpressionValues(ts, child.expression));
      }
      return;
    }
    if (ts.isJsxElement(child)) {
      for (const nested of child.children) collect(nested);
    }
  };
  for (const child of node.parent.children) collect(child);
  return [...new Set(values)].sort();
}

function expressionValues(ts, expression) {
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  if (ts.isStringLiteralLike(expression) || ts.isNumericLiteral(expression)) return [expression.text];
  if (ts.isConditionalExpression(expression)) {
    return [...expressionValues(ts, expression.whenTrue), ...expressionValues(ts, expression.whenFalse)];
  }
  return ['dynamic'];
}

function cartesianProps(props) {
  const entries = Object.entries(props).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return entries.reduce(
    (combinations, [name, values]) =>
      combinations.flatMap((combination) =>
        [...new Set(values)].sort().map((value) => ({
          ...combination,
          [name]: value,
        })),
      ),
    [{}],
  );
}

export function scanFiles(ts, root, config, files) {
  const entries = files.map((file) => {
    let text;
    try {
      text = readFileSync(
        resolveExistingRepositoryPath(root, file, `pattern source ${file}`),
        'utf8',
      );
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(
        `pattern source ${file} could not be read from the working tree`,
      );
    }
    return { file, text };
  });
  return scanEntries(ts, config, entries);
}

export function scanEntries(ts, config, entries) {
  const inventory = Object.create(null);
  const debt = Object.fromEntries(DEBT_RULES.map((rule) => [rule, Object.create(null)]));
  const files = [];
  const componentUsages = [];
  const occurrences = [];
  for (const { file, text } of entries) {
    files.push(file);
    const result = scanSource(ts, file, text, config);
    for (const { key, value } of result.controls) {
      inventory[key] ??= Object.create(null);
      inventory[key][value] = (inventory[key][value] ?? 0) + 1;
    }
    componentUsages.push(...result.componentUsages);
    occurrences.push(...result.occurrences);
    for (const rule of DEBT_RULES) {
      if (result.debt[rule] > 0) debt[rule][file] = result.debt[rule];
    }
  }
  return {
    files: files.sort(),
    inventory,
    debt,
    componentUsages: componentUsages.sort(compareLocation),
    occurrences: occurrences.sort(compareLocation),
  };
}

function compareLocation(left, right) {
  return (
    left.file.localeCompare(right.file) ||
    left.line - right.line ||
    left.column - right.column
  );
}

export function baselineFromScan(scan) {
  const controlValues = {};
  for (const key of Object.keys(scan.inventory).sort()) {
    controlValues[key] = Object.keys(scan.inventory[key]).sort();
  }
  const debt = {};
  for (const rule of DEBT_RULES) {
    debt[rule] = Object.fromEntries(Object.entries(scan.debt[rule]).sort(([a], [b]) => a.localeCompare(b)));
  }
  return { version: 1, controlValues, debt };
}

export function validateBaseline(baseline) {
  if (!isRecord(baseline) || baseline.version !== 1 || !isRecord(baseline.controlValues) || !isRecord(baseline.debt)) {
    throw new ConfigError('pattern baseline is malformed');
  }
  for (const rule of DEBT_RULES) {
    const counts = baseline.debt[rule];
    if (!isRecord(counts)) throw new ConfigError(`pattern baseline lacks ${rule}`);
    for (const [file, count] of Object.entries(counts)) {
      if (!Number.isInteger(count) || count < 1) {
        throw new ConfigError(`pattern baseline has an invalid ${rule} count for ${file}`);
      }
    }
  }
  for (const [key, values] of Object.entries(baseline.controlValues)) {
    if (
      !Array.isArray(values) ||
      values.some((value) => typeof value !== 'string') ||
      new Set(values).size !== values.length
    ) {
      throw new ConfigError(`pattern baseline has invalid values for ${key}`);
    }
  }
  return baseline;
}

export function compare(scan, baseline) {
  const findings = [];
  const stale = [];
  for (const [key, counts] of Object.entries(scan.inventory).sort(([a], [b]) => a.localeCompare(b))) {
    const known = new Set(Object.hasOwn(baseline.controlValues, key) ? baseline.controlValues[key] : []);
    for (const [value, count] of Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))) {
      if (!known.has(value)) {
        findings.push({ rule: 'new-control-value', key, value, count, message: `${key}=${value} is a new control value` });
      }
    }
  }
  for (const [key, values] of Object.entries(baseline.controlValues).sort(([a], [b]) => a.localeCompare(b))) {
    for (const value of values) {
      if (!scan.inventory[key]?.[value]) stale.push({ rule: 'unused-control-value', key, value });
    }
  }
  for (const rule of DEBT_RULES) {
    const current = scan.debt[rule];
    const allowed = baseline.debt[rule];
    for (const [file, count] of Object.entries(current).sort(([a], [b]) => a.localeCompare(b))) {
      const limit = Object.hasOwn(allowed, file) ? allowed[file] : 0;
      if (count > limit) {
        findings.push({ rule, file, count, limit, message: `${file}: ${rule} grew from ${limit} to ${count}` });
      }
    }
    for (const [file, limit] of Object.entries(allowed).sort(([a], [b]) => a.localeCompare(b))) {
      const count = current[file] ?? 0;
      if (count < limit) stale.push({ rule, file, count, limit });
    }
  }
  return { findings, stale };
}

export function compareOperationalScan(floor, candidate) {
  const result = compare(candidate, baselineFromScan(floor));
  return {
    findings: result.findings,
    improvements: result.stale,
    knownDebt: DEBT_RULES.map((rule) => ({
      rule,
      count: Object.values(candidate.debt[rule]).reduce(
        (total, count) => total + count,
        0,
      ),
      files: Object.keys(candidate.debt[rule]).length,
    })).filter(({ count }) => count > 0),
  };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function renderComparison(scan, result) {
  const lines = [`Pattern scan: ${scan.files.length} files`];
  for (const [key, counts] of Object.entries(scan.inventory).sort(([a], [b]) => a.localeCompare(b))) {
    const summary = Object.entries(counts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => `${value} ${count}`)
      .join(', ');
    lines.push(`  ${key}: ${summary}`);
  }
  for (const rule of DEBT_RULES) {
    const total = Object.values(scan.debt[rule]).reduce((sum, count) => sum + count, 0);
    lines.push(`  ${rule}: ${total} in ${Object.keys(scan.debt[rule]).length} files`);
  }
  lines.push(`Findings: ${result.findings.length}`);
  for (const finding of result.findings) lines.push(`  - ${finding.rule}: ${finding.message}`);
  lines.push(`Stale baseline entries: ${result.stale.length}`);
  return `${lines.join('\n')}\n`;
}
