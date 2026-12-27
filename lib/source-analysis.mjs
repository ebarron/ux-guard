import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { parse, parseFragment } from 'parse5';
import { resolveExistingRepositoryPath } from './config.mjs';
import {
  evaluateDeprecationAndDebt,
  policyRuleAppliesToFile,
  resolveContractException,
  validateComponentContracts,
} from './component-contracts.mjs';
import { ConfigError } from './yaml.mjs';

export const SOURCE_ANALYSIS_VERSION = 1;

const DEFAULT_EXTENSIONS = Object.freeze(['.tsx', '.jsx', '.ts', '.js', '.mjs', '.html', '.htm']);
const DEFAULT_EXCLUDE = Object.freeze(['.test.tsx', '.test.jsx', '.test.ts', '.test.js', '.test.mjs', '.spec.tsx', '.spec.jsx', '.spec.ts', '.spec.js', '.spec.mjs', '.d.ts']);
const NATIVE_CONTROL_TAGS = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary']);
const HANDLER_PROPS = new Set(['onClick', 'onPress']);
const HTML_TAG_HINT = /<(?:button|a|nav|header|section|dialog|form|table|tr|span|div|input|select|template)\b/i;
const BUTTON_STYLE_CLASS = /(?:^|[-_])(?:btn|button|filled)(?:$|[-_])|^solid$/i;
const CHEVRON_COMPONENT = /(?:Chevron|Arrow|Caret|Angle)Right|^(?:Icon)?Chevron(?:Icon)?$/;
const CHEVRON_TEXT = /[›→»]/;
const CHEVRON_CLASS = /chevron(?![-_]?(?:down|up|left))|nav-arrow|caret-right/i;
const NAVIGATION_INTENTS = new Set(['navigation', 'return-navigation', 'forward-navigation']);
const OPERATION_INTENTS = new Set([
  'dialog-launch',
  'confirmation',
  'submission',
  'destructive-operation',
  'operation',
  'page-management',
  'record-action',
]);
const DECLARED_ONLY_INTENTS = new Set([
  'confirmation',
  'in-form-utility',
  'filtering',
  'page-management',
  'record-action',
  'operation',
]);
const DYNAMIC = '__DYNAMIC__';
const UNRESOLVED = Object.freeze({ resolved: false, values: Object.freeze(['dynamic']) });
const MAX_RESOLUTION_DEPTH = 5;
const MAX_HTML_DEPTH = 32;
const MAX_HTML_NODES = 256;
const MAX_HTML_LENGTH = 128 * 1024;

export function listAnalysisFiles(root, {
  roots = ['.'],
  extensions = DEFAULT_EXTENSIONS,
  exclude = DEFAULT_EXCLUDE,
} = {}) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      throw new ConfigError(`source analysis root ${relative(root, dir) || '.'} could not be read`);
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!extensions.some((ext) => entry.name.endsWith(ext))) continue;
      if (exclude.some((suffix) => entry.name.endsWith(suffix))) continue;
      files.push(relative(root, full).split(sep).join('/'));
    }
  };
  for (const scanRoot of roots) {
    walk(resolveExistingRepositoryPath(root, scanRoot, `source root ${scanRoot}`, true));
  }
  return [...new Set(files)].sort();
}

export function analyzeProjectSources(ts, root, options = {}) {
  const files = options.files ?? listAnalysisFiles(root, options);
  const controls = [];
  const wrappers = [];
  const imports = [];
  const fileSummaries = [];
  const unresolvedMarkup = [];

  for (const file of files) {
    const full = resolveExistingRepositoryPath(root, file, `source file ${file}`);
    const text = readFileSync(full, 'utf8');
    const result = analyzeSourceFile(ts, file, text, options);
    controls.push(...result.controls);
    wrappers.push(...result.wrappers);
    imports.push(...result.imports);
    unresolvedMarkup.push(...result.unresolvedMarkup);
    fileSummaries.push({
      file,
      kind: result.kind,
      controlCount: result.controls.length,
    });
  }

  return {
    version: SOURCE_ANALYSIS_VERSION,
    files,
    fileSummaries,
    controls: controls.sort(compareControl),
    unresolvedMarkup,
    wrappers,
    imports,
  };
}

export function analyzeSourceFile(ts, fileName, text, options = {}) {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.html' || ext === '.htm') {
    return {
      file: fileName,
      kind: 'html',
      controls: analyzeHtmlText(ts, fileName, text, 'html'),
      unresolvedMarkup: [],
      wrappers: [],
      imports: [],
    };
  }
  return analyzeTsJsSource(ts, fileName, text, options);
}

function analyzeTsJsSource(ts, fileName, text) {
  const ext = extname(fileName).toLowerCase();
  const scriptKind =
    { '.tsx': ts.ScriptKind.TSX, '.jsx': ts.ScriptKind.JSX, '.ts': ts.ScriptKind.TS }[ext] ?? ts.ScriptKind.JS;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind);
  const ctx = { ts, source, fileName, lookup: createScopeLookup(ts, fileName), wrappersByFunction: new Map() };

  const imports = [];
  for (const stmt of source.statements) {
    if (ts.isImportDeclaration(stmt)) imports.push(...importEntries(ts, fileName, stmt));
  }

  const wrappers = [];
  const definitionRoots = new Map();
  const indexWrappers = (node) => {
    let name = null;
    let fn = null;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      name = node.name.text;
      fn = asFunction(ts, node.initializer);
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      name = node.name.text;
      fn = node;
    }
    const wrapper = fn ? resolveWrapper(ctx, name, fn) : null;
    if (wrapper) {
      const { root, handler, ...publicFields } = wrapper;
      wrappers.push(publicFields);
      definitionRoots.set(root, name);
    }
    ts.forEachChild(node, indexWrappers);
  };
  indexWrappers(source);

  const controls = [];
  const markup = { sinks: [], uses: [], declarations: [] };
  const visit = (node, contextStack) => {
    indexGeneratedMarkup(ts, node, markup);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const contexts = detectJsxNodeContexts(ctx, node, opening, contextStack);
      const control = extractJsxControl(ctx, node, opening, contexts, definitionRoots.get(node) ?? null);
      if (control) controls.push(control);
      // Attributes can hold render props and slots that contain controls too.
      visit(opening.attributes, contexts);
      if (ts.isJsxElement(node)) for (const child of node.children) visit(child, contexts);
      return;
    }

    // Track `.map(...)` iteration context for repeated records/rows
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'map'
    ) {
      const targetText = node.expression.expression.getText(source).toLowerCase();
      const isRecordList =
        !contextStack.includes('nav-group') &&
        /\b(?:row|record|item|event|entry|entrie|user|member|task|order)s?\b/.test(targetText);
      visit(node.expression, contextStack);
      for (const arg of node.arguments) {
        visit(arg, isRecordList ? [...new Set([...contextStack, 'record'])] : contextStack);
      }
      return;
    }

    ts.forEachChild(node, (child) => visit(child, contextStack));
  };
  visit(source, []);
  const generated = analyzeGeneratedMarkup(ctx, markup);
  controls.push(...generated.controls);
  if (generated.controls.length) controls.sort(compareControl);

  return {
    file: fileName,
    kind: ext === '.tsx' || ext === '.jsx' ? 'jsx' : 'js',
    controls,
    unresolvedMarkup: generated.unresolved,
    wrappers,
    imports,
  };
}

function importEntries(ts, file, stmt) {
  const clause = stmt.importClause;
  if (!clause || !ts.isStringLiteral(stmt.moduleSpecifier)) return [];
  const module = stmt.moduleSpecifier.text;
  const entries = [];
  if (clause.name) entries.push({ file, local: clause.name.text, imported: 'default', module });
  if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
    entries.push({ file, local: clause.namedBindings.name.text, imported: '*', module });
  } else if (clause.namedBindings) {
    for (const element of clause.namedBindings.elements) {
      entries.push({
        file,
        local: element.name.text,
        imported: (element.propertyName ?? element.name).text,
        module,
      });
    }
  }
  return entries;
}

// Resolves an identifier to its nearest lexical declaration. Only `const` and
// function declarations expose a value; parameters, let/var, and destructured
// names are opaque so a shadowed or reassigned name is never guessed.
function createScopeLookup(ts, fileName) {
  const tables = new Map();
  const declare = (table, name, value) => {
    if (ts.isIdentifier(name)) {
      table.set(name.text, value);
      return;
    }
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue;
      declare(table, element.name, value.kind === 'param' ? { kind: 'param', initializer: element.initializer } : { kind: 'opaque' });
    }
  };
  const declareList = (table, list) => {
    const isConst = Boolean(list.flags & ts.NodeFlags.Const);
    for (const d of list.declarations) {
      declare(table, d.name, { kind: isConst && d.initializer ? 'const' : 'opaque', initializer: d.initializer });
    }
  };
  const tableOf = (scope) => {
    if (tables.has(scope)) return tables.get(scope);
    const table = new Map();
    if (ts.isFunctionLike(scope)) {
      for (const param of scope.parameters) declare(table, param.name, { kind: 'param', initializer: param.initializer });
      if (ts.isFunctionExpression(scope) && scope.name) declare(table, scope.name, { kind: 'opaque' });
    }
    if (ts.isClassExpression(scope) && scope.name) declare(table, scope.name, { kind: 'opaque' });
    // A nested block's `var` still shadows outer names throughout its
    // function/script. Index it there too; never take its initializer as proof.
    const isVarScope = (node) => ts.isFunctionLike(node) || ts.isSourceFile(node) ||
      ts.isModuleBlock(node) || ts.isClassStaticBlockDeclaration(node);
    if (isVarScope(scope)) {
      const collectVar = (node) => {
        if (isVarScope(node) || ts.isClassLike(node)) return;
        if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.BlockScoped)) declareList(table, node);
        ts.forEachChild(node, collectVar);
      };
      ts.forEachChild(scope, collectVar);
    }
    if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) && scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
      declareList(table, scope.initializer);
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration) declare(table, scope.variableDeclaration.name, { kind: 'opaque' });
    const statements = ts.isCaseBlock(scope) ? scope.clauses.flatMap((clause) => [...clause.statements]) : scope.statements;
    for (const stmt of statements ?? []) {
      if (ts.isVariableStatement(stmt)) declareList(table, stmt.declarationList);
      else if (ts.isFunctionDeclaration(stmt) && stmt.name) table.set(stmt.name.text, { kind: 'function', node: stmt });
      else if ((ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt) || ts.isModuleDeclaration(stmt) ||
        ts.isImportEqualsDeclaration(stmt)) && stmt.name && ts.isIdentifier(stmt.name)) declare(table, stmt.name, { kind: 'opaque' });
      else if (ts.isImportDeclaration(stmt)) {
        for (const entry of importEntries(ts, fileName, stmt)) table.set(entry.local, { kind: 'import', entry });
      }
    }
    tables.set(scope, table);
    return table;
  };
  return (node, name) => {
    for (let scope = node.parent; scope; scope = scope.parent) {
      const found = tableOf(scope).get(name);
      if (found) return found;
    }
    return null;
  };
}

function unwrap(ts, node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function calleeName(ts, call) {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null;
}

// Unwraps functions passed through React's identity-preserving helpers.
function asFunction(ts, expr) {
  const node = unwrap(ts, expr);
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
  if (ts.isCallExpression(node) && node.arguments[0] && /^(?:useCallback|forwardRef|memo)$/.test(calleeName(ts, node) ?? '')) {
    return asFunction(ts, node.arguments[0]);
  }
  return null;
}

function functionFromDeclaration(ts, declaration) {
  if (declaration?.kind === 'function') return declaration.node;
  return declaration?.kind === 'const' ? asFunction(ts, declaration.initializer) : null;
}

// A wrapper is a local component that forwards its caller's props or children
// to exactly one underlying component. Screens that merely render something
// are not wrappers.
function resolveWrapper(ctx, name, fn) {
  const { ts, source, wrappersByFunction } = ctx;
  if (!/^[A-Z]/.test(name)) return null;
  if (wrappersByFunction.has(fn)) return wrappersByFunction.get(fn);
  wrappersByFunction.set(fn, null);

  const returned = [];
  const collectReturns = (node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) returned.push(unwrap(ts, node.expression));
    ts.forEachChild(node, collectReturns);
  };
  if (fn.body && ts.isBlock(fn.body)) ts.forEachChild(fn.body, collectReturns);
  else if (fn.body) returned.push(unwrap(ts, fn.body));
  const root = returned[0];
  if (returned.length !== 1 || !(ts.isJsxElement(root) || ts.isJsxSelfClosingElement(root))) return null;

  const opening = ts.isJsxElement(root) ? root.openingElement : root;
  const paramOf = (expr) => {
    const node = unwrap(ts, expr);
    const base = ts.isPropertyAccessExpression(node) ? node.expression : node;
    const found = ts.isIdentifier(base) ? ctx.lookup(root, base.text) : null;
    return found?.kind === 'param' ? found : null;
  };
  let forwards = ts.isJsxElement(root) && root.children.some(
    (child) => ts.isJsxExpression(child) && child.expression && /(?:^|\.)children$/.test(child.expression.getText(source)) && paramOf(child.expression),
  );
  const defaultProps = {};
  const fixedProps = {};
  let handler = null;
  let sawSpread = false;
  for (const attr of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attr)) {
      if (paramOf(attr.expression)) {
        forwards = true;
        sawSpread = true;
      }
      continue;
    }
    if (!ts.isJsxAttribute(attr)) continue;
    const propName = attr.name.getText(source);
    const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : null;
    const param = expr ? paramOf(expr) : null;
    if (HANDLER_PROPS.has(propName)) {
      const isForwarded = param && expr.getText(source).endsWith(propName);
      if (isForwarded) forwards = true;
      else if (expr) handler = expr;
      continue;
    }
    if (propName === 'style') continue;
    // A prop forwarded under its own name contributes only its default.
    if (param && !param.initializer && expr.getText(source).endsWith(propName)) continue;
    const value = param?.initializer
      ? resolveExpression(ctx, param.initializer)
      : param
        ? { values: ['dynamic'] }
        : resolveAttribute(ctx, attr);
    (sawSpread && !param ? fixedProps : defaultProps)[propName] = value.values;
  }
  if (!forwards) return null;

  const target = resolveTag(ctx, root, opening);
  const inner = target.wrapper;
  const wrapper = {
    file: ctx.fileName,
    name,
    underlyingComponent: target.component,
    underlyingModule: target.module,
    isNativeUnderlying: target.isNative,
    underlyingElement: target.isNative ? target.element : null,
    defaultProps: { ...inner?.defaultProps, ...defaultProps },
    fixedProps: { ...fixedProps, ...inner?.fixedProps },
    handler: handler ?? inner?.handler ?? null,
    root,
  };
  wrappersByFunction.set(fn, wrapper);
  return wrapper;
}

function resolveTag(ctx, node, opening) {
  const { ts, source } = ctx;
  const tag = opening.tagName.getText(source);
  if (/^[a-z][^.]*$/.test(tag)) {
    return { tag, component: tag, module: null, wrapper: null, isNative: true, element: tag };
  }
  const [base, ...members] = tag.split('.');
  const declaration = ctx.lookup(node, base);
  const entry = declaration?.kind === 'import' ? declaration.entry : null;
  const fn = members.length ? null : functionFromDeclaration(ts, declaration);
  const wrapper = fn ? resolveWrapper(ctx, tag, fn) : null;
  if (wrapper) {
    return {
      tag,
      component: wrapper.underlyingComponent,
      module: wrapper.underlyingModule,
      wrapper,
      isNative: wrapper.isNativeUnderlying,
      element: wrapper.underlyingElement,
    };
  }
  // A default export has no stable exported name, so its local name is used.
  const component =
    entry?.imported === '*' ? members.join('.') : members.length || !entry || entry.imported === 'default' ? tag : entry.imported;
  return { tag, component, module: entry?.module ?? null, wrapper: null, isNative: false, element: null };
}

function extractJsxControl(ctx, node, opening, contexts, wrapperDefinition) {
  const { ts, source, fileName } = ctx;
  const target = resolveTag(ctx, node, opening);
  const { tag, wrapper, isNative, component } = target;
  const isNativeTag = /^[a-z][^.]*$/.test(tag);

  const propValues = { ...wrapper?.defaultProps };
  const classes = [];
  const styleValues = {};
  let hasSpread = false;
  let hasDynamicClass = false;
  let hasDynamicStyle = false;
  let hasSlotChevron = false;
  let handler = wrapper?.handler ?? null;

  const addClasses = (values) => {
    for (const value of values) classes.push(...String(value).split(/\s+/).filter(Boolean));
  };
  for (const name of ['className', 'class']) {
    if (propValues[name]) addClasses(propValues[name].filter((value) => value !== 'dynamic'));
    if (propValues[name]?.includes('dynamic')) hasDynamicClass = true;
  }
  const applyStyle = (expr) => {
    const style = resolveObject(ctx, expr);
    if (!style.complete) hasDynamicStyle = true;
    for (const [key, value] of Object.entries(style.props)) {
      styleValues[key] = value.length === 1 ? value[0] : 'dynamic';
    }
  };

  for (const attr of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attr)) {
      const spread = resolveObject(ctx, attr.expression);
      if (!spread.complete) hasSpread = true;
      Object.assign(propValues, spread.props);
      for (const name of ['className', 'class']) {
        if (spread.props[name]?.includes('dynamic')) hasDynamicClass = true;
        else if (spread.props[name]) addClasses(spread.props[name]);
      }
      continue;
    }
    if (!ts.isJsxAttribute(attr)) continue;
    const name = attr.name.getText(source);
    const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : null;
    if (HANDLER_PROPS.has(name)) {
      if (expr) handler = expr;
      propValues[name] = ['[handler]'];
      continue;
    }
    if (name === 'style') {
      if (expr) applyStyle(expr);
      else hasDynamicStyle = true;
      continue;
    }
    if (name === 'className' || name === 'class') {
      const result = resolveClassName(ctx, attr, expr);
      addClasses(result.classes);
      if (result.dynamic) hasDynamicClass = true;
      propValues[name] = result.dynamic ? ['dynamic'] : [result.classes.join(' ')];
      continue;
    }
    if (expr && /section|icon|adornment|suffix/i.test(name) && !/left|start|leading|before/i.test(name)) {
      if (containsChevronJsx(ts, source, expr)) hasSlotChevron = true;
    }
    propValues[name] = resolveAttribute(ctx, attr).values;
  }
  Object.assign(propValues, wrapper?.fixedProps);

  const isDynamic = (name) => propValues[name]?.includes('dynamic') ?? false;
  const explicitContract = firstString(propValues['data-ux-contract']);
  const explicitIntent = firstString(propValues['data-ux-intent']);
  const explicitRole = firstString(propValues.role);
  if (
    isNativeTag &&
    !NATIVE_CONTROL_TAGS.has(tag) &&
    !['data-ux-contract', 'data-ux-intent', 'role'].some((name) => propValues[name]) &&
    !handler
  ) {
    return null;
  }

  const children = inspectJsxChildren(ctx, node);
  const accessibleName =
    ['aria-label', 'aria-labelledby', 'label', 'title', 'alt']
      .filter((name) => propValues[name])
      .map((name) =>
        name === 'aria-labelledby' || isDynamic(name) ? '[dynamic]' : firstString(propValues[name]),
      )
      .find(Boolean) ?? (children.name || null);

  const handlerAnalysis = analyzeHandler(ctx, handler);
  const { intents, unknownHandler, intentEvidence } = classifyIntents({
    tag,
    component,
    propValues,
    explicitIntent,
    explicitRole,
    contexts,
    handlerAnalysis,
    hasHandler: Boolean(handler),
  });

  let renderedElement = target.element;
  const polymorphic = propValues.as ?? propValues.component;
  if (polymorphic) {
    // `as={Link}` or a runtime value leaves the rendered element unknown.
    const element = firstString(polymorphic);
    renderedElement = element && polymorphic.length === 1 && /^[a-z]/.test(element) ? element : null;
  } else if (!isNative) {
    const hasDestination = Boolean(propValues.href || propValues.to);
    if (/(?:Link|Anchor)$/.test(component)) renderedElement = hasDestination ? 'a' : null;
    else if (/(?:Button|ActionIcon)$/.test(component) && !/Radio|Toggle/.test(component)) {
      // Many Button components render an anchor when given a destination.
      renderedElement = hasDestination ? null : 'button';
    } else if (/(?:Badge|Tag|Pill)$/.test(component)) renderedElement = 'span';
    else if (/(?:SegmentedControl|RadioGroup)$/.test(component)) renderedElement = 'div';
  }

  const variantValues = isDynamic('variant') ? [] : (propValues.variant ?? []).map(String);
  const interactive =
    Boolean(handler) ||
    Boolean(propValues.href || propValues.to) ||
    ['button', 'a', 'input', 'select', 'textarea'].includes(isNativeTag ? tag : target.element) ||
    explicitRole === 'button' ||
    explicitRole === 'link' ||
    (propValues.tabIndex !== undefined && Number(firstString(propValues.tabIndex)) >= 0);

  const point = source.getLineAndCharacterOfPosition(opening.getStart(source));
  const line = point.line + 1;
  const column = point.character + 1;
  return {
    id: firstString(propValues['data-ux-id']) ?? `${fileName}:${line}:${column}:${component}`,
    sourceKind: 'jsx',
    file: fileName,
    line,
    column,
    tagName: tag,
    component,
    importedModule: target.module,
    wrapperName: wrapper?.name ?? null,
    wrapperDefinition,
    isNative,
    renderedElement,
    role: explicitRole ?? (isDynamic('role') ? null : inferImplicitRole(renderedElement, propValues)),
    accessibleName,
    text: children.text,
    variant: variantValues.length > 1 ? variantValues : (variantValues[0] ?? null),
    props: Object.fromEntries(
      Object.entries(propValues).map(([key, values]) => [key, values.length === 1 ? values[0] : values]),
    ),
    propValues,
    dynamicProps: Object.keys(propValues).filter(isDynamic).sort(),
    hasSpread,
    classes: [...new Set(classes)].sort(),
    hasDynamicClass,
    styleOverrides: Object.keys(styleValues).sort(),
    styleValues,
    hasDynamicStyle,
    explicitContract,
    explicitIntent,
    inferredIntents: [...new Set(intents)].sort(),
    intentEvidence,
    unknownHandler,
    interactive,
    hasNavChevron:
      children.hasChevron ||
      hasSlotChevron ||
      firstString(propValues['data-ux-adornment']) === 'nav-chevron' ||
      classes.some((c) => CHEVRON_CLASS.test(c)),
    contexts: [...contexts].sort(),
    recordId: firstString(propValues['data-ux-record']) ?? null,
  };
}

// Parse only complete, known HTML. A dynamic assembly is evidence about the
// sink, not a basis for inferring individual controls or their ancestors.
function analyzeHtmlText(ts, fileName, htmlText, sourceKind, locationOf = null, uniqueFallback = (id) => id) {
  const parseHtml = /<html\b|<!doctype\b/i.test(htmlText) ? parse : parseFragment;
  const rootNode = parseHtml(htmlText, { sourceCodeLocationInfo: true });
  const controls = [];

  const walk = (node, contextStack, currentRecordId) => {
    let contexts = contextStack;
    let recordId = currentRecordId;

    if (node.tagName) {
      const tag = node.tagName.toLowerCase();
      const raw = Object.fromEntries((node.attrs ?? []).map((a) => [a.name.toLowerCase(), a.value]));
      const attr = (name) => raw[name] ?? null;
      const classes = (raw.class ?? '').split(/\s+/).filter(Boolean);
      const role = attr('role') || null;
      const record = raw['data-ux-record'] ?? raw['data-record-id'];

      contexts = structuralContexts(contextStack, {
        tag,
        explicit: attr('data-ux-context'),
        classes,
        role,
        label: attr('aria-label'),
        isRecord:
          record !== undefined ||
          (tag === 'tr' && !['thead', 'tfoot'].includes(node.parentNode?.tagName)),
      });
      if (record) recordId = record;

      const onclick = raw.onclick;
      const dataAction = attr('data-action');
      const isInteresting =
        NATIVE_CONTROL_TAGS.has(tag) ||
        ['data-ux-contract', 'data-ux-intent', 'role', 'onclick', 'data-action'].some((name) => raw[name]);
      if (isInteresting) {
        const propValues = Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, [value]]));
        const variant = raw['data-ux-variant'] ?? raw['data-variant'];
        if (variant !== undefined) propValues.variant = [variant];
        const text = extractHtmlText(node);
        const name =
          (raw['aria-labelledby'] && '[dynamic]') ||
          (raw['aria-label'] || raw.title || raw.alt || text) ||
          null;
        const explicitIntent = attr('data-ux-intent') || null;
        const handlerAnalysis = analyzeInlineHandler(ts, onclick);
        const { intents, unknownHandler, intentEvidence } = classifyIntents({
          tag,
          component: tag,
          propValues,
          explicitIntent,
          explicitRole: role,
          contexts,
          handlerAnalysis,
          hasHandler: Boolean(onclick),
        });
        if (dataAction === 'open-dialog' || dataAction === 'navigate') {
          intents.push(dataAction === 'navigate' ? 'navigation' : 'dialog-launch');
          intentEvidence.push(`data-action=${dataAction}`);
        }
        const style = parseInlineCssString(raw.style ?? '');
        const location = node.sourceCodeLocation;
        const { line, column } = locationOf && location ? locationOf(location.startOffset)
          : { line: location?.startLine ?? 1, column: location?.startCol ?? 1 };
        const tabIndex = attr('tabindex');

        controls.push({
          id: attr('data-ux-id') || attr('id') || uniqueFallback(`${fileName}:${line}:${column}:${tag}`),
          sourceKind,
          file: fileName,
          line,
          column,
          tagName: tag,
          component: attr('data-ux-component') ?? tag,
          importedModule: null,
          wrapperName: null,
          wrapperDefinition: null,
          isNative: !raw['data-ux-component'],
          renderedElement: tag,
          role: role ?? (raw.role ? null : inferImplicitRole(tag, propValues)),
          accessibleName: name,
          text,
          variant: propValues.variant && propValues.variant[0] !== 'dynamic' ? propValues.variant[0] : null,
          props: Object.fromEntries(Object.entries(propValues).map(([key, [value]]) => [key, value])),
          propValues,
          dynamicProps: [],
          hasSpread: false,
          classes: [...new Set(classes)].sort(),
          hasDynamicClass: false,
          styleOverrides: Object.keys(style).sort(),
          styleValues: style,
          hasDynamicStyle: false,
          explicitContract: attr('data-ux-contract') || null,
          explicitIntent,
          inferredIntents: [...new Set(intents)].sort(),
          intentEvidence,
          unknownHandler: unknownHandler && intents.length === 0,
          interactive:
            Boolean(onclick) ||
            Boolean(raw.href) ||
            ['button', 'a', 'input', 'select', 'textarea'].includes(tag) ||
            role === 'button' ||
            role === 'link' ||
            (tabIndex !== null && Number(tabIndex) >= 0),
          hasNavChevron:
            CHEVRON_TEXT.test(text) ||
            attr('data-ux-adornment') === 'nav-chevron' ||
            classes.some((c) => CHEVRON_CLASS.test(c)) ||
            htmlHasChevronChild(node),
          contexts: [...contexts].sort(),
          recordId,
        });
      }
    }

    for (const child of (node.content ?? node).childNodes ?? []) walk(child, contexts, recordId);
  };

  walk(rootNode, [], null);
  return controls;
}

// Shared by JSX and HTML so both sources agree with the browser collector.
function structuralContexts(outer, { tag, explicit, classes, role, label, isRecord }) {
  const added = (explicit ?? '').split(/\s+/).filter(Boolean);
  const isDialog = ['dialog', 'Dialog', 'Modal'].includes(tag) || role === 'dialog' || role === 'alertdialog' || added.includes('dialog');
  // A dialog is its own surface regardless of where it is mounted.
  const base = isDialog ? [] : outer;
  const lower = tag.toLowerCase();
  const nested = ['dialog', 'record', 'card'].some((name) => base.includes(name));

  if (isDialog) added.push('dialog');
  if ((lower === 'header' && !nested) || classes.includes('page-header')) added.push('page-header');
  if (classes.includes('section-header')) added.push('section-header');
  if (isRecord || classes.includes('record')) added.push('record');
  if (tag === 'tr' && isRecord) added.push('row');
  if (lower === 'table') added.push('table');
  if (tag === 'article' || tag === 'Card' || classes.includes('card')) added.push('card');
  if (lower === 'form') added.push('form');
  if (role === 'toolbar' || classes.includes('toolbar')) added.push('toolbar');
  if (lower === 'nav' || role === 'navigation') {
    added.push('nav-group');
    if (/\b(?:return|back|breadcrumbs?)\b/i.test(label ?? '') || classes.includes('return-nav')) {
      added.push('return-nav');
    } else if (classes.includes('forward-nav')) added.push('forward-nav');
  }
  if (tag === 'main') added.push('main');
  if (tag === 'aside') added.push('sidebar');
  if (tag === 'footer') added.push('footer');
  return [...new Set([...base, ...added])];
}

function detectJsxNodeContexts(ctx, node, opening, outer) {
  const { ts, source } = ctx;
  const tag = opening.tagName.getText(source);
  const attrs = new Map();
  for (const attr of opening.attributes.properties) {
    if (ts.isJsxAttribute(attr)) attrs.set(attr.name.getText(source), firstString(resolveAttribute(ctx, attr).values));
  }
  const parentTag = node.parent && ts.isJsxElement(node.parent) ? node.parent.openingElement.tagName.getText(source) : null;
  const contexts = structuralContexts(outer, {
    tag,
    explicit: attrs.get('data-ux-context'),
    classes: (attrs.get('className') ?? attrs.get('class') ?? '').split(/\s+/),
    role: attrs.get('role') ?? null,
    label: attrs.get('aria-label'),
    isRecord: attrs.has('data-ux-record') || (tag === 'tr' && parentTag !== 'thead' && parentTag !== 'tfoot'),
  });

  // A small container that directly holds a heading acts as its header. One
  // that also holds the page content does not.
  if (ts.isJsxElement(node) && tag !== 'main' && !contexts.includes('dialog') && !containsContentRegion(ts, source, node)) {
    for (const child of node.children) {
      if (!ts.isJsxElement(child) && !ts.isJsxSelfClosingElement(child)) continue;
      const childTag = (ts.isJsxElement(child) ? child.openingElement : child).tagName.getText(source);
      if (childTag === 'h1') contexts.push('page-header');
      else if (childTag === 'h2' || childTag === 'h3') contexts.push('section-header');
    }
  }
  return [...new Set(contexts)];
}

function containsContentRegion(ts, source, root) {
  let found = false;
  const walk = (node) => {
    if (found) return;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      if (node !== root && /^(?:table|Table|ul|ol|main|article|form|section)$/.test(opening.tagName.getText(source))) {
        found = true;
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(root);
  return found;
}

function classifyIntents({
  tag,
  component,
  propValues,
  explicitIntent,
  explicitRole,
  contexts,
  handlerAnalysis,
  hasHandler,
}) {
  const intents = [];
  const intentEvidence = [];
  const add = (intent, evidence) => {
    intents.push(intent);
    intentEvidence.push(evidence);
  };

  if (explicitIntent) add(explicitIntent, `data-ux-intent=${explicitIntent}`);
  const destination = propValues.href ?? propValues.to;
  const isPlaceholder = destination?.every((value) => value === '' || value === '#' || /^\s*javascript:/i.test(value));
  if (destination && !isPlaceholder) add('navigation', propValues.href ? 'prop:href' : 'prop:to');
  if (firstString(propValues['aria-haspopup']) === 'dialog') add('dialog-launch', 'aria-haspopup=dialog');
  if (firstString(propValues.type) === 'submit') add('submission', 'type=submit');
  if (propValues['aria-expanded'] !== undefined) add('disclosure', 'aria-expanded');
  if (explicitRole === 'status') add('status-indicator', 'role=status');
  else if (/Badge$/.test(component) && !hasHandler && !destination) add('status-indicator', `component:${component}`);
  if (
    ['radiogroup', 'radio', 'tablist', 'tab', 'listbox'].includes(explicitRole) ||
    tag === 'select' ||
    /(?:SegmentedControl|RadioGroup|Select)$/.test(component)
  ) {
    add('selection', 'selection-control');
  }
  for (const intent of handlerAnalysis.intents) add(intent, `handler:${intent}`);

  // Being inside a nav gives navigation a direction; it does not make a menu
  // button a destination.
  if (intents.includes('navigation')) {
    if (contexts.includes('return-nav')) add('return-navigation', 'context:return-nav');
    if (contexts.includes('forward-nav')) add('forward-navigation', 'context:forward-nav');
  }
  return {
    intents,
    unknownHandler: hasHandler && handlerAnalysis.unknown && intents.length === 0,
    intentEvidence,
  };
}

function intentFromName(name) {
  if (name === 'navigate') return 'navigation';
  if (/^(?:open|show|launch)\w*(?:Dialog|Modal|Drawer)$/.test(name) || name === 'showModal') return 'dialog-launch';
  if (/^(?:requestSubmit|submitForm|handleSubmit)$/.test(name)) return 'submission';
  if (
    /^(?:delete|remove|destroy|revoke)[A-Z]\w*$/.test(name) &&
    !/^(?:remove|delete)(?:\w*Listeners?|Attribute|Child|Property|Class|Item|Query\w*)$/.test(name)
  ) {
    return 'destructive-operation';
  }
  if (/^toggle[A-Z]/.test(name) || /^set\w*Expanded$/.test(name)) return 'disclosure';
  return null;
}

// Classifies the calls a handler makes. Strings and comments are never
// evidence, and local helper functions are followed to a bounded depth.
function analyzeHandler(ctx, expr) {
  if (!expr) return { intents: [], unknown: false };
  const { ts, source } = ctx;
  const intents = new Set();
  let unknown = false;
  const visited = new Set();

  const inspectCallable = (node, name, depth) => {
    const fn = ts.isIdentifier(node) ? functionFromDeclaration(ts, ctx.lookup(node, name)) : null;
    if (fn && depth < MAX_RESOLUTION_DEPTH) {
      if (visited.has(fn)) return;
      visited.add(fn);
      const before = intents.size;
      inspectBody(fn.body, depth + 1);
      if (intents.size > before) return;
    }
    const intent = intentFromName(name);
    if (intent) intents.add(intent);
    else unknown = true;
  };

  const inspectCall = (call, depth) => {
    const callee = unwrap(ts, call.expression);
    const name = calleeName(ts, call);
    if (!name) {
      unknown = true;
      return;
    }
    if (/^set\w*(?:Dialog|Modal|Drawer|Confirm)(?:Open|Visible|Shown)?$/.test(name)) {
      const argument = call.arguments[0] ? unwrap(ts, call.arguments[0]).getText(source) : 'undefined';
      if (!['false', 'null', 'undefined'].includes(argument)) intents.add('dialog-launch');
      else unknown = true;
      return;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const receiver = callee.expression.getText(source);
      if (
        (/(?:router|history|navigation)$/i.test(receiver) && /^(?:push|replace|navigate)$/.test(name)) ||
        (/(?:^|\.)location$/.test(receiver) && /^(?:assign|replace)$/.test(name))
      ) {
        intents.add('navigation');
        return;
      }
      if (name === 'submit' && call.arguments.length === 0) {
        intents.add('submission');
        return;
      }
      if (['preventDefault', 'stopPropagation'].includes(name)) return;
    }
    inspectCallable(callee, name, depth);
  };

  const inspectBody = (node, depth) => {
    if (!node) return;
    if (ts.isCallExpression(node)) inspectCall(node, depth);
    else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      /^(?:(?:window|document|self|globalThis)\.)?location(?:\.href)?$/.test(node.left.getText(source))
    ) {
      intents.add('navigation');
    }
    ts.forEachChild(node, (child) => inspectBody(child, depth));
  };

  const inspectHandler = (value) => {
    const node = unwrap(ts, value);
    const fn = asFunction(ts, node);
    if (fn) inspectBody(fn.body, 0);
    else if (ts.isIdentifier(node)) {
      if (node.text !== 'undefined') inspectCallable(node, node.text, 0);
    } else if (ts.isPropertyAccessExpression(node)) inspectCallable(node, node.name.text, 0);
    else if (ts.isConditionalExpression(node)) {
      inspectHandler(node.whenTrue);
      inspectHandler(node.whenFalse);
    } else if (ts.isCallExpression(node)) inspectCall(node, 0);
    else if (node.kind !== ts.SyntaxKind.NullKeyword) unknown = true;
  };
  inspectHandler(expr);
  return { intents: [...intents], unknown: unknown || intents.size === 0 };
}

function analyzeInlineHandler(ts, onclick) {
  if (!onclick) return { intents: [], unknown: false };
  const source = ts.createSourceFile('onclick.js', `() => {${onclick}\n}`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const statement = source.statements[0];
  if (!statement || !ts.isExpressionStatement(statement)) return { intents: [], unknown: true };
  return analyzeHandler({ ts, source, lookup: createScopeLookup(ts, 'onclick.js') }, statement.expression);
}

function inspectJsxChildren(ctx, node) {
  const { ts, source } = ctx;
  if (!ts.isJsxElement(node)) return { text: '', name: '', hasChevron: false };
  const nameParts = [];
  let hasChevron = false;
  const addText = (value) => {
    const cleaned = value.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    nameParts.push(cleaned);
    if (CHEVRON_TEXT.test(cleaned)) hasChevron = true;
  };
  const walk = (child) => {
    if (ts.isJsxText(child)) addText(child.text);
    else if (ts.isJsxExpression(child)) {
      if (!child.expression) return;
      const value = resolveExpression(ctx, child.expression);
      if (value.resolved && value.values.length === 1) addText(value.values[0]);
      else nameParts.push('[dynamic]');
    } else if (ts.isJsxFragment(child)) child.children.forEach(walk);
    else if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
      if (isChevronJsx(ts, source, child)) hasChevron = true;
      if (ts.isJsxElement(child)) child.children.forEach(walk);
      // An icon or child component may supply its own accessible name.
      else if (/^(?:[A-Z]|img$)/.test(child.tagName.getText(source)) && !isChevronJsx(ts, source, child)) {
        nameParts.push('[dynamic]');
      }
    }
  };
  node.children.forEach(walk);
  return {
    text: nameParts.filter((part) => part !== '[dynamic]').join(' '),
    name: nameParts.join(' '),
    hasChevron,
  };
}

function isChevronJsx(ts, source, node) {
  const opening = ts.isJsxElement(node) ? node.openingElement : node;
  return (
    CHEVRON_COMPONENT.test(opening.tagName.getText(source)) ||
    opening.attributes.properties.some(
      (attr) =>
        ts.isJsxAttribute(attr) &&
        attr.initializer &&
        ts.isStringLiteral(attr.initializer) &&
        (attr.initializer.text === 'nav-chevron' ||
          (/^class(?:Name)?$/.test(attr.name.getText(source)) && CHEVRON_CLASS.test(attr.initializer.text))),
    )
  );
}

function containsChevronJsx(ts, source, root) {
  let found = false;
  const walk = (node) => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && isChevronJsx(ts, source, node)) found = true;
    if (!found) ts.forEachChild(node, walk);
  };
  walk(root);
  return found;
}

function resolveAttribute(ctx, attr) {
  const { ts } = ctx;
  if (!attr.initializer) return { resolved: true, values: ['true'] };
  if (ts.isStringLiteral(attr.initializer)) return { resolved: true, values: [attr.initializer.text] };
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    return resolveExpression(ctx, attr.initializer.expression);
  }
  return UNRESOLVED;
}

function resolveExpression(ctx, expr, depth = 0) {
  const { ts } = ctx;
  const node = unwrap(ts, expr);
  if (depth > MAX_RESOLUTION_DEPTH) return UNRESOLVED;
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return { resolved: true, values: [node.text] };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { resolved: true, values: ['true'] };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { resolved: true, values: ['false'] };
  if (ts.isIdentifier(node)) {
    const declaration = ctx.lookup(node, node.text);
    return declaration?.kind === 'const' ? resolveExpression(ctx, declaration.initializer, depth + 1) : UNRESOLVED;
  }
  if (ts.isPropertyAccessExpression(node)) {
    const object = resolveObject(ctx, node.expression, depth + 1);
    const values = Object.hasOwn(object.props, node.name.text) ? object.props[node.name.text] : null;
    return object.complete && values && !values.includes('dynamic') ? { resolved: true, values } : UNRESOLVED;
  }
  if (ts.isConditionalExpression(node)) {
    const branches = [node.whenTrue, node.whenFalse].map((branch) => resolveExpression(ctx, branch, depth + 1));
    if (branches.every((branch) => branch.resolved)) {
      return { resolved: true, values: [...new Set(branches.flatMap((branch) => branch.values))] };
    }
  }
  return UNRESOLVED;
}

function resolveObject(ctx, expr, depth = 0) {
  const { ts } = ctx;
  const node = unwrap(ts, expr);
  if (depth > MAX_RESOLUTION_DEPTH) return { complete: false, props: {} };
  if (ts.isIdentifier(node)) {
    const declaration = ctx.lookup(node, node.text);
    if (declaration?.kind === 'const') return resolveObject(ctx, declaration.initializer, depth + 1);
  }
  if (!ts.isObjectLiteralExpression(node)) return { complete: false, props: {} };
  const props = {};
  let complete = true;
  for (const prop of node.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const spread = resolveObject(ctx, prop.expression, depth + 1);
      Object.assign(props, spread.props);
      complete &&= spread.complete;
    } else if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      props[prop.name.text] = resolveExpression(ctx, prop.initializer, depth + 1).values;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      props[prop.name.text] = resolveExpression(ctx, prop.name, depth + 1).values;
    } else complete = false;
  }
  return { complete, props };
}

// Keeps classes that are certain even when the rest of the expression is not.
function resolveClassName(ctx, attr, expr) {
  const { ts } = ctx;
  const split = (values) => values.flatMap((value) => value.split(/\s+/).filter(Boolean));
  const whole = resolveAttribute(ctx, attr);
  if (whole.resolved) return { classes: split(whole.values), dynamic: false };
  const node = expr ? unwrap(ts, expr) : null;
  if (node && ts.isTemplateExpression(node)) {
    // A token touching an interpolation is not a complete class name.
    const text = node.head.text + node.templateSpans.map((span) => DYNAMIC + span.literal.text).join('');
    return { classes: split([text]).filter((c) => !c.includes(DYNAMIC)), dynamic: true };
  }
  if (node && ts.isCallExpression(node) && /^(?:cn|cx|clsx|classNames|classnames)$/.test(calleeName(ts, node) ?? '')) {
    const parts = node.arguments.map((arg) => resolveExpression(ctx, arg));
    return {
      classes: split(parts.filter((part) => part.resolved).flatMap((part) => part.values)),
      dynamic: parts.some((part) => !part.resolved),
    };
  }
  return { classes: [], dynamic: true };
}

function indexGeneratedMarkup(ts, node, { sinks, uses, declarations }) {
  const memberName = (expr) => {
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    if (ts.isElementAccessExpression(expr) && expr.argumentExpression && ts.isStringLiteralLike(expr.argumentExpression)) {
      return expr.argumentExpression.text;
    }
    return ts.isIdentifier(expr) ? expr.text : null;
  };
  const sink = (name, value) => sinks.push({ name, value, anchor: node });
  if (
    ts.isBinaryExpression(node) &&
    [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind) &&
    (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) &&
    ['innerHTML', 'outerHTML'].includes(memberName(node.left))
  ) {
    sink(memberName(node.left), node.right);
  } else if (ts.isCallExpression(node) && memberName(node.expression) === 'insertAdjacentHTML') {
    sink('insertAdjacentHTML', node.arguments[1]);
  } else if (ts.isPropertyAssignment(node) &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === '__html'
  ) {
    sink('__html', node.initializer);
  } else if (ts.isShorthandPropertyAssignment(node) && node.name.text === '__html') {
    sink('__html', node.name);
  }

  const returned = ts.isReturnStatement(node) ? node.expression
    : ts.isArrowFunction(node) && !ts.isBlock(node.body) ? node.body : null;
  const isPlus = (expr) => ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken;
  const isTemplate = (expr) => ts.isNoSubstitutionTemplateLiteral(expr) || ts.isTemplateExpression(expr);
  if (returned) {
    const expr = unwrap(ts, returned);
    if (isTemplate(expr) || isPlus(expr) || ts.isStringLiteral(expr) || ts.isIdentifier(expr) ||
      ts.isTaggedTemplateExpression(expr) || ts.isConditionalExpression(expr)) {
      uses.push({ name: 'returned HTML', value: returned, anchor: returned });
    }
  }
  if (ts.isTaggedTemplateExpression(node) && /html/i.test(node.tag.getText())) {
    uses.push({ name: 'tagged HTML template', value: node, anchor: node, taggedHtml: true });
  }
  if (ts.isVariableDeclaration(node) && node.initializer && (node.parent.flags & ts.NodeFlags.Const)) {
    const expr = unwrap(ts, node.initializer);
    if (isTemplate(expr) || isPlus(expr)) {
      declarations.push({ name: 'HTML initializer', value: node.initializer, anchor: node.initializer });
    }
  }
}

function analyzeGeneratedMarkup(ctx, { sinks, uses, declarations }) {
  const controls = [];
  const unresolved = [];
  const claimed = new Set();
  const fallbackCounts = new Map();
  const uniqueFallback = (id) => {
    const count = (fallbackCounts.get(id) ?? 0) + 1;
    fallbackCounts.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  };
  const inspect = ({ name, value, anchor, taggedHtml }, explicit) => {
    // Explicit uses take priority. Neither a source literal nor a template
    // fragment inside an opaque assembly should become an extra control.
    if (!explicit) {
      for (let node = value; node; node = node.parent) if (claimed.has(node)) return;
    }
    const { hints, initializers } = traceMarkupInputs(ctx, value);
    const result = staticMarkupValue(ctx, value);
    const html = typeof result?.value === 'string' ? result.value : null;
    if (!explicit && !taggedHtml && !hints && !HTML_TAG_HINT.test(html ?? '')) return;
    if (value) claimed.add(value);
    for (const initializer of initializers) claimed.add(initializer);
    if (!result) {
      const { line, column } = sourcePoint(ctx.source, (value ?? anchor).getStart(ctx.source));
      unresolved.push({ file: ctx.fileName, line, column, sink: name });
    } else if (html !== null && (explicit || HTML_TAG_HINT.test(html))) {
      controls.push(...analyzeHtmlText(
        ctx.ts, ctx.fileName, html, 'js-wireframe', markupLocation(ctx, result.parts), uniqueFallback,
      ));
    }
  };
  for (const sink of sinks) inspect(sink, true);
  for (const use of uses) inspect(use, false);
  for (const declaration of declarations.reverse()) inspect(declaration, false);
  unresolved.sort((a, b) => a.line - b.line || a.column - b.column);
  return { controls, unresolved };
}

function traceMarkupInputs({ ts, lookup }, value) {
  const seen = new Set();
  const initializers = new Set();
  const pending = value ? [value] : [];
  let hints = false;
  while (pending.length && seen.size < MAX_HTML_NODES) {
    const node = pending.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) hints ||= HTML_TAG_HINT.test(node.text);
    if (ts.isIdentifier(node) && (node === value || ts.isInExpressionContext(node)) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
      const initializer = lookup(node, node.text)?.initializer;
      if (initializer) {
        initializers.add(initializer);
        pending.push(initializer);
      }
    }
    ts.forEachChild(node, (child) => { pending.push(child); });
  }
  return { hints, initializers };
}

// Evaluate only immutable, local primitive values. Do not reuse the JSX prop
// resolver: its stringified values cannot distinguish JS addition from string
// concatenation, and its conditional alternatives aren't a single HTML output.
function staticMarkupValue({ ts, source, lookup }, value) {
  let budget = MAX_HTML_NODES;
  const string = (node) => node.isUnterminated || node.text.length > MAX_HTML_LENGTH ? null
    : { value: node.text, node, parts: [{ text: node.text, node, literal: true }] };
  const partsOf = (entry) => entry.parts ?? [{ text: String(entry.value), node: entry.node }];
  const concatenate = (left, right, node) => {
    const a = String(left.value);
    const b = String(right.value);
    return a.length + b.length > MAX_HTML_LENGTH ? null
      : { value: a + b, node, parts: [...partsOf(left), ...partsOf(right)] };
  };
  const resolve = (expr, depth) => {
    if (!expr || depth > MAX_HTML_DEPTH || --budget < 0) return null;
    const node = unwrap(ts, expr);
    if (ts.isStringLiteralLike(node)) return string(node);
    if (ts.isNumericLiteral(node)) return { value: Number(node.text), node };
    if (ts.isBigIntLiteral(node)) {
      if (node.text.length > MAX_HTML_LENGTH) return null;
      try {
        return { value: BigInt(node.text.slice(0, -1)), node };
      } catch {
        return null;
      }
    }
    if (node.kind === ts.SyntaxKind.NullKeyword) return { value: null, node };
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
      return { value: node.kind === ts.SyntaxKind.TrueKeyword, node };
    }
    if (ts.isIdentifier(node)) {
      const declaration = lookup(node, node.text);
      if (declaration?.kind === 'const' && declaration.initializer.end <= node.getStart(source)) {
        return resolve(declaration.initializer, depth + 1);
      }
    }
    if (ts.isTemplateExpression(node)) {
      let out = string(node.head);
      for (const span of node.templateSpans) {
        const inserted = resolve(span.expression, depth + 1);
        const tail = string(span.literal);
        if (!out || !inserted || !tail) return null;
        out = concatenate(out, inserted, node);
        if (!out) return null;
        out = concatenate(out, tail, node);
      }
      return out;
    }
    if (ts.isPrefixUnaryExpression(node) &&
      (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken)) {
      const operand = resolve(node.operand, depth + 1);
      if (!operand) return null;
      if (node.operator === ts.SyntaxKind.MinusToken) return { value: -operand.value, node };
      return typeof operand.value === 'bigint' ? null : { value: +operand.value, node };
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = resolve(node.left, depth + 1);
      const right = resolve(node.right, depth + 1);
      if (!left || !right) return null;
      if (typeof left.value === 'string' || typeof right.value === 'string') return concatenate(left, right, node);
      if (typeof left.value === 'bigint' || typeof right.value === 'bigint') {
        return typeof left.value === 'bigint' && typeof right.value === 'bigint'
          ? { value: left.value + right.value, node } : null;
      }
      return { value: Number(left.value) + Number(right.value), node };
    }
    return null;
  };
  return resolve(value, 0);
}

function markupLocation({ source, ts }, parts) {
  let next = 0;
  const segments = parts.filter(({ text }) => text.length).map((part) => {
    const offset = next;
    next += part.text.length;
    return { ...part, offset };
  });
  return (offset) => {
    const part = segments.findLast((segment) => segment.offset <= offset);
    const position = part.node.getStart(source);
    if (!part.literal) return sourcePoint(source, position);
    part.rawOffsets ??= literalSourceOffsets(ts, source, part.node, position + 1);
    return sourcePoint(source, position + 1 + part.rawOffsets(offset - part.offset));
  };
}

function sourcePoint(source, position) {
  const { line, character } = source.getLineAndCharacterOfPosition(position);
  return { line: line + 1, column: character + 1 };
}

// The TS scanner supplies cooked values. Map their characters back to the
// authored spelling, so `\n`, escaped tags, and multiline literals do not
// create apparent lines that never existed in the JS file.
function literalSourceOffsets(ts, source, node, start) {
  const end = node.end - (node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? 2 : 1);
  const raw = source.text.slice(start, end);
  if (raw === node.text) return (offset) => offset;
  const offsets = [];
  for (let index = 0; index < raw.length;) {
    const position = index;
    const char = raw[index++];
    if (char === '\r' && raw[index] === '\n') index++;
    if (char === '\\') {
      const escaped = raw[index++];
      if (escaped === '\r' && raw[index] === '\n') index++;
      if (/^[\r\n\u2028\u2029]$/.test(escaped)) continue;
      if (escaped === 'u' && raw[index] === '{') {
        const close = raw.indexOf('}', index);
        if (close === -1) return () => 0;
        if (parseInt(raw.slice(index + 1, close), 16) > 0xffff) offsets.push(position);
        index = close + 1;
      } else if (escaped === 'u' || escaped === 'x') {
        index += escaped === 'u' ? 4 : 2;
      } else if (/^[0-7]$/.test(escaped)) {
        if (/^[0-7]$/.test(raw[index])) index++;
        if (index === position + 3 && /^[0-3]$/.test(escaped) && /^[0-7]$/.test(raw[index])) index++;
      }
    }
    offsets.push(position);
  }
  return offsets.length === node.text.length ? (offset) => offsets[offset] ?? 0 : () => 0;
}

function parseInlineCssString(styleText) {
  const values = {};
  for (const decl of styleText.split(';')) {
    const idx = decl.indexOf(':');
    const rawKey = decl.slice(0, idx).trim().toLowerCase();
    if (idx === -1) continue;
    const value = decl.slice(idx + 1).trim();
    if (!rawKey || !value) continue;
    const camel = rawKey.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    values[camel] = value;
  }
  return values;
}

export function evaluateSourceContracts(contracts, analysis, { debt = null, asOf } = {}) {
  validateComponentContracts(contracts);
  const rawFindings = [];
  const unresolved = [];
  const exempt = [];
  const compliant = [];
  const matchedContractIds = new Set();
  const matchedRuleIds = new Set();
  const deprecatedUsageCounts = new Map();
  const controls = analysis.controls ?? [];

  const contractsById = new Map(contracts.components.map((c) => [c.id, c]));
  const activeComponents = contracts.components.filter((c) => c.status !== 'proposed');
  const activeRules = (contracts.rules ?? []).filter((r) => r.status !== 'proposed' && r.status !== 'retired');

  const report = (subject, control, { code, message }, extra = {}) =>
    recordFinding({ subject, control, code, message, asOf, rawFindings, exempt, extra });
  const reportUnresolved = (subject, control, { code, reason, message }) =>
    unresolved.push({
      status: 'unresolved',
      certainty: 'unresolved',
      severity: subject?.severity ?? 'medium',
      enforcement: subject?.enforcement ?? 'advisory',
      ...(subject?.kind ? { ruleId: subject.id } : { contractId: subject?.id ?? null }),
      code,
      file: control.file,
      line: control.line,
      column: control.column,
      controlId: control.id,
      component: control.component,
      reason,
      message: `${control.file}:${control.line}: ${message}`,
    });

  for (const site of analysis.unresolvedMarkup ?? []) {
    reportUnresolved(null, { ...site, id: null, component: null }, {
      code: 'unresolved-generated-html',
      reason: 'html-not-static',
      message: `${site.sink} contains HTML that cannot be resolved statically; no controls inferred from this expression`,
    });
  }

  for (const control of controls) {
    if (control.explicitContract) {
      const bound = contractsById.get(control.explicitContract);
      if (!bound) {
        rawFindings.push({
          status: 'violation',
          certainty: 'proven',
          severity: 'high',
          enforcement: contracts.policies?.defaultEnforcement ?? 'enforced',
          contractId: control.explicitContract,
          code: 'unknown-contract-binding',
          file: control.file,
          line: control.line,
          column: control.column,
          controlId: control.id,
          component: control.component,
          message: `${control.file}:${control.line}: control declares unknown contract "${control.explicitContract}"`,
        });
        continue;
      }
      if (bound.status === 'proposed') {
        reportUnresolved({ ...bound, enforcement: 'advisory' }, control, {
          code: 'contract-not-approved',
          reason: 'contract-is-proposed',
          message: `${control.component} binds proposed contract "${bound.id}"; approve it before it can be enforced`,
        });
        continue;
      }
    } else if (control.dynamicProps?.includes('data-ux-contract')) {
      reportUnresolved(null, control, {
        code: 'unresolved-contract-binding',
        reason: 'dynamic-contract-binding',
        message: `${control.component} binds a contract that cannot be statically resolved`,
      });
      continue;
    }

    const candidates = matchComponentContracts(activeComponents, control);
    if (candidates.length === 0) continue;
    const results = candidates.map(({ contract, view }) => ({
      contract,
      view,
      ...evaluateControl(contract, view),
    }));

    if (results.length > 1) {
      const isClean = (result) => result.issues.length === 0 && result.unsure.length === 0;
      // Without a binding, only a defect under every candidate is proven.
      const shared = results[0].issues.filter((issue) =>
        results.every((result) => result.issues.some((other) => other.code === issue.code)),
      );
      const candidateContracts = results.map((result) => result.contract.id);
      if (shared.length) {
        for (const issue of shared) report(results[0].contract, control, issue, { candidateContracts });
      } else if (!results.every(isClean) && !control.wrapperDefinition) {
        reportUnresolved(results[0].contract, control, {
          code: 'ambiguous-contract-binding',
          reason: 'multiple-candidate-contracts',
          message: `${control.component} could be governed by [${candidateContracts.join(', ')}]; add data-ux-contract to select one`,
        });
      } else if (!control.wrapperDefinition) {
        compliant.push({ ...compliantEntry(results[0].contract, control), candidateContracts });
      }
      continue;
    }

    const [{ contract, issues, unsure }] = results;
    if (contract.status === 'deprecated' || contract.status === 'retired') {
      matchedContractIds.add(contract.id);
      deprecatedUsageCounts.set(contract.id, (deprecatedUsageCounts.get(contract.id) ?? 0) + 1);
    } else if (!control.wrapperDefinition) matchedContractIds.add(contract.id);
    for (const issue of issues) report(contract, control, issue);
    for (const item of unsure) reportUnresolved(contract, control, item);
    if (!issues.length && !unsure.length && contract.status !== 'deprecated' && !control.wrapperDefinition) {
      compliant.push(compliantEntry(contract, control));
    }
  }

  evaluateStaticPolicyRules(activeRules, controls, { report, reportUnresolved, matchedRuleIds });

  const debtResult = evaluateDeprecationAndDebt(contracts, rawFindings, debt, asOf);
  return {
    version: SOURCE_ANALYSIS_VERSION,
    filesScanned: analysis.files?.length ?? 0,
    controlsAnalyzed: controls.length,
    findings: debtResult.findings,
    newRegressions: debtResult.newRegressions,
    inheritedDebt: debtResult.inheritedDebt,
    expiredDebt: debtResult.expiredDebt,
    // Debt recorded against a route belongs to browser evidence.
    staleDebt: debtResult.staleDebt.filter((entry) => !entry.location.startsWith('/')),
    unresolved,
    exempt,
    compliant,
    matchedContracts: [...matchedContractIds].sort(),
    unmatchedContracts: activeComponents
      .filter((c) => c.status !== 'retired' && !matchedContractIds.has(c.id))
      .map((c) => c.id)
      .sort(),
    matchedRules: [...matchedRuleIds].sort(),
    retirementReady: contracts.components
      .filter((c) => c.status === 'deprecated' && !deprecatedUsageCounts.has(c.id))
      .map((c) => ({
        contractId: c.id,
        component: c.component,
        remainingUsages: 0,
        replacementContractId: c.deprecationPolicy?.replacementContractId ?? null,
      })),
  };
}

function compliantEntry(contract, control) {
  return {
    contractId: contract.id,
    controlId: control.id,
    file: control.file,
    line: control.line,
    component: control.component,
  };
}

// Returns proven issues and unresolved checks for one contract. Absence of
// evidence is never reported as either a violation or a pass.
function evaluateControl(contract, control) {
  const issues = [];
  const unsure = [];
  const at = `${control.file}:${control.line}: ${control.component} ("${contract.id}")`;
  const issue = (code, message) => issues.push({ code, message: `${at} ${message}` });
  const unknown = (code, reason, message) =>
    unsure.push({ code, reason, message: `${control.component} ("${contract.id}") ${message}` });
  const isDynamic = (name) => control.dynamicProps?.includes(name);
  // The caller supplies whatever a wrapper definition leaves out.
  const isDefinition = Boolean(control.wrapperDefinition);

  if (contract.status === 'deprecated' || contract.status === 'retired') {
    const policy = contract.deprecationPolicy ?? {};
    if (
      contract.status === 'retired' ||
      (policy.disallowNewUsages !== false && !(policy.allowedLegacyFiles ?? []).includes(control.file))
    ) {
      issue(
        contract.status === 'retired' ? 'retired-component-usage' : 'deprecated-component-new-usage',
        `uses a ${contract.status} contract${policy.replacementContractId ? ` (use ${policy.replacementContractId})` : ''}`,
      );
    }
    return { issues, unsure };
  }

  // 1. Variant
  const constrainsVariant = contract.approvedVariants?.length || contract.prohibitedVariants?.length;
  if (constrainsVariant && isDynamic('variant')) {
    if (!isDefinition) unknown('unresolved-dynamic-variant', 'dynamic-variant', 'uses a dynamic variant that cannot be statically verified');
  } else if (constrainsVariant && control.variant !== null) {
    for (const variant of [control.variant].flat()) {
      const prohibited = matchVariant(contract.prohibitedVariants, variant, control);
      const approved = matchVariant(contract.approvedVariants, variant, control);
      if (prohibited === 'match') issue('prohibited-variant', `uses prohibited variant "${variant}"`);
      else if (prohibited === 'unknown' || (contract.approvedVariants?.length && approved === 'unknown')) {
        unknown('unresolved-dynamic-variant', 'dynamic-variant-props', `variant "${variant}" depends on dynamic props`);
      } else if (contract.approvedVariants?.length && approved === 'none') {
        issue('unapproved-variant', `uses unapproved variant "${variant}" (approved: ${formatVariantList(contract.approvedVariants)})`);
      }
    }
  }

  // 2. Intent
  const observedIntents = new Set(control.inferredIntents);
  if (observedIntents.has('forward-navigation') || observedIntents.has('return-navigation')) observedIntents.add('navigation');
  for (const intent of observedIntents) {
    if (contract.prohibitedIntents?.includes(intent)) {
      issue('prohibited-intent', `has prohibited intent "${intent}" (evidence: ${control.intentEvidence.join(', ') || 'static'})`);
    }
  }
  if (contract.intents?.length && !contract.intents.some((intent) => observedIntents.has(intent)) && !isDefinition) {
    const expected = contract.intents.join(', ');
    const navigates = observedIntents.has('navigation');
    // Source can prove that a control navigates or opens a dialog, but not
    // that it is, say, page management; only a declared intent can.
    const couldStillMatch =
      !control.explicitIntent &&
      (navigates
        ? contract.intents.some((intent) => intent.endsWith('-navigation'))
        : contract.intents.some((intent) => DECLARED_ONLY_INTENTS.has(intent)));
    if (control.unknownHandler) {
      unknown('unresolved-handler-intent', 'unknown-handler', `handler could not be statically resolved to verify intent (${expected})`);
    } else if (observedIntents.size === 0 || couldStillMatch) {
      unknown('unresolved-intent', 'no-intent-evidence', `provides no static evidence of its intent (${expected})`);
    } else {
      issue('intent-mismatch', `inferred intent [${control.inferredIntents.join(', ')}] does not match expected [${expected}]`);
    }
  }

  // 3. Usage context
  for (const context of control.contexts) {
    if (contract.prohibitedContexts?.includes(context)) issue('prohibited-context', `is used in prohibited context "${context}"`);
  }
  if (contract.allowedContexts?.length && !control.contexts.some((context) => contract.allowedContexts.includes(context)) && !isDefinition) {
    const allowed = contract.allowedContexts.join(', ');
    if (control.contexts.length) issue('disallowed-context', `found in context [${control.contexts.join(', ')}], allowed: [${allowed}]`);
    else unknown('unresolved-usage-context', 'no-context-evidence', `has no structural context in this file, allowed: [${allowed}]`);
  }

  // 4. Semantics
  const sem = contract.expectedSemantics ?? {};
  if (sem.elements?.length) {
    if (control.renderedElement === null) {
      if (!isDefinition) unknown('unresolved-rendered-element', 'unknown-rendered-element', `may not render one of [${sem.elements.join(', ')}]`);
    } else if (!sem.elements.includes(control.renderedElement)) {
      issue('wrong-semantic-element', `renders <${control.renderedElement}> instead of expected [${sem.elements.join(', ')}]`);
    }
  }
  if (sem.roles?.length && control.role && !sem.roles.includes(control.role)) {
    issue('wrong-semantic-role', `has role "${control.role}" instead of expected [${sem.roles.join(', ')}]`);
  }
  if (sem.interactive === false && control.interactive) issue('noninteractive-made-interactive', 'must be noninteractive');
  if (sem.requireAccessibleName === true && !control.accessibleName && !isDefinition) {
    // A <label> elsewhere may name a form field.
    if (control.hasSpread || ['input', 'select', 'textarea'].includes(control.renderedElement)) {
      unknown('unresolved-accessible-name', 'name-not-in-source', 'has no accessible name in this element');
    } else issue('missing-accessible-name', 'is missing an accessible name');
  }

  // 5. Props, style overrides, and classes
  const props = contract.props ?? {};
  for (const [name, requirement] of Object.entries(props.required ?? {})) {
    const observed = control.propValues[name];
    const allowed = requirement === true ? null : [requirement].flat().map(String);
    if (!observed) {
      if (isDefinition) continue;
      if (control.hasSpread) unknown('unresolved-required-prop', 'spread-props', `may receive required prop "${name}" from a spread`);
      else issue('missing-required-prop', `is missing required prop "${name}"`);
    } else if (allowed && isDynamic(name)) {
      unknown('unresolved-required-prop', 'dynamic-prop', `prop "${name}" must be one of [${allowed.join(', ')}] but is dynamic`);
    } else if (allowed && !observed.every((value) => allowed.includes(String(value)))) {
      issue('invalid-required-prop-value', `prop "${name}" must be one of [${allowed.join(', ')}]`);
    }
  }
  for (const [name, disallowed] of Object.entries(props.prohibited ?? {})) {
    const observed = control.propValues[name];
    if (!observed || disallowed === false) continue;
    const values = [disallowed].flat().map(String);
    if (disallowed === true || observed.some((value) => values.includes(String(value)))) {
      issue('prohibited-prop', `uses prohibited prop "${name}"`);
    } else if (isDynamic(name)) {
      unknown('unresolved-prohibited-prop', 'dynamic-prop', `prop "${name}" is dynamic and may be one of [${values.join(', ')}]`);
    }
  }
  if (props.prohibitedStyleOverrides?.length) {
    if (control.hasDynamicStyle) unknown('unresolved-style-override', 'dynamic-style-override', 'has a dynamic style object that cannot be statically verified');
    for (const name of control.styleOverrides) {
      if (props.prohibitedStyleOverrides.includes(name)) issue('prohibited-style-override', `uses prohibited style override "${name}"`);
    }
  }
  if (props.prohibitedClasses?.length) {
    if (control.hasDynamicClass) unknown('unresolved-class-override', 'dynamic-class-override', 'has a dynamic className that cannot be statically verified');
    for (const name of control.classes) {
      if (props.prohibitedClasses.includes(name)) issue('prohibited-class', `uses prohibited class "${name}"`);
    }
  }

  // 6. Visual treatment visible in source
  const vt = contract.visualTreatment ?? {};
  if (vt.disallowNavigationChevron && control.hasNavChevron) issue('prohibited-nav-chevron', 'must not include a navigation chevron');
  if (
    (vt.disallowFilledBackground && hasInlineFill(control.styleValues)) ||
    (vt.disallowButtonBorder && hasInlineBorder(control.styleValues)) ||
    ((vt.disallowFilledBackground || vt.disallowButtonBorder) && control.classes.some((c) => BUTTON_STYLE_CLASS.test(c)))
  ) {
    issue('button-styled-quiet-link', 'appears button-styled via class or inline style');
  }
  return { issues, unsure };
}

function hasInlineFill({ background, backgroundColor }) {
  return [background, backgroundColor].some(
    (value) => value && value !== 'dynamic' && !/^(?:none|transparent|inherit|initial|unset|0)$|,\s*0(?:\.0+)?%?\s*\)$/i.test(value.trim()),
  );
}

function hasInlineBorder({ border }) {
  return Boolean(border) && border !== 'dynamic' && !/^(?:none|0(?:px)?)\b|\btransparent\b|^(?:inherit|initial|unset)$/i.test(border.trim());
}

function evaluateStaticPolicyRules(rules, allControls, { report, reportUnresolved, matchedRuleIds }) {
  for (const rule of rules) {
    const controls = allControls.filter((control) => policyRuleAppliesToFile(rule, control.file));
    const nameOf = (control) => `"${control.accessibleName ?? control.component}"`;
    const issue = (control, code, message) =>
      report(rule, control, { code, message: `${control.file}:${control.line}: ${message}` });
    const matching = (predicate) => {
      const found = controls.filter(predicate);
      if (found.length) matchedRuleIds.add(rule.id);
      return found;
    };
    const hasIntent = (control, intents) => control.inferredIntents.some((intent) => intents.has(intent));

    if (rule.kind === 'nav-uses-links') {
      for (const control of matching((c) => hasIntent(c, NAVIGATION_INTENTS))) {
        if (control.role === 'link') continue;
        if (control.renderedElement === null) {
          reportUnresolved(rule, control, {
            code: 'unresolved-rendered-element',
            reason: 'unknown-rendered-element',
            message: `navigation control ${nameOf(control)} may not render a native link`,
          });
        } else if (control.renderedElement !== 'a') {
          issue(control, 'nav-must-use-link', `navigation control ${nameOf(control)} renders <${control.renderedElement}> instead of a native link`);
        } else if (!control.propValues.href && !control.propValues.to && !control.hasSpread) {
          issue(control, 'nav-must-use-link', `navigation control ${nameOf(control)} is an <a> without href, not a native link`);
        }
      }
    } else if (rule.kind === 'ops-use-buttons') {
      for (const control of matching((c) => hasIntent(c, OPERATION_INTENTS))) {
        if (control.role === 'button') continue;
        if (control.renderedElement === 'a' || control.role === 'link') {
          issue(control, 'operation-must-use-button', `operation ${nameOf(control)} uses a link instead of a button`);
        } else if (['div', 'span'].includes(control.renderedElement) && !control.role && !control.hasSpread) {
          issue(control, 'operation-must-use-button', `operation ${nameOf(control)} renders <${control.renderedElement}> instead of a button`);
        }
      }
    } else if (rule.kind === 'no-native-bypass') {
      const elements = new Set(rule.params?.elements ?? ['button', 'a']);
      const allowedKinds = new Set(rule.params?.allowInSourceKinds ?? ['html', 'js-wireframe']);
      for (const control of matching((c) => c.isNative && !allowedKinds.has(c.sourceKind) && elements.has(c.tagName))) {
        const buttonStyled =
          control.tagName === 'a' &&
          (control.classes.some((c) => BUTTON_STYLE_CLASS.test(c)) ||
            hasInlineFill(control.styleValues) ||
            hasInlineBorder(control.styleValues));
        if (buttonStyled) issue(control, 'button-styled-anchor-bypass', 'native <a> styled as a button bypasses registered components');
        else if (rule.params?.disallowAllNative !== false) {
          issue(control, 'native-control-bypass', `native <${control.tagName}> bypasses registered components`);
        }
      }
    } else if (rule.kind === 'status-badge-noninteractive') {
      for (const control of matching((c) => c.inferredIntents.includes('status-indicator') || c.role === 'status')) {
        if (control.interactive) issue(control, 'interactive-status-badge', `status indicator ${nameOf(control)} must be noninteractive`);
      }
    } else if (rule.kind === 'selection-control-over-toggle-buttons') {
      for (const control of matching((c) => c.inferredIntents.includes('selection'))) {
        if (control.renderedElement === 'button' && (!control.role || control.role === 'button')) {
          issue(control, 'alternating-button-for-selection', `persistent choice ${nameOf(control)} uses a plain action button instead of a selection control`);
        }
      }
    } else if (rule.kind === 'no-redundant-page-row-action') {
      const inRow = (c) => c.contexts.includes('record') || c.contexts.includes('row');
      const comparable = controls.filter(
        (c) => c.interactive && c.renderedElement !== 'a' && c.role !== 'link' && !c.accessibleName?.includes('[dynamic]'),
      );
      for (const fileControls of Map.groupBy(comparable, (c) => c.file).values()) {
        const pageControls = fileControls.filter((c) => c.contexts.includes('page-header') && !inRow(c));
        const rowLabels = new Set(fileControls.filter(inRow).map((c) => normalizeActionLabel(c.accessibleName)).filter(Boolean));
        if (!pageControls.length || !rowLabels.size) continue;
        matchedRuleIds.add(rule.id);
        for (const control of pageControls) {
          if (rowLabels.has(normalizeActionLabel(control.accessibleName))) {
            issue(control, 'redundant-page-row-action', `page-header action ${nameOf(control)} duplicates an action already scoped to individual rows`);
          }
        }
      }
    }
  }
}

// Returns every contract that could govern a control, paired with the control
// as that contract sees it. More than one result means the source does not say.
function matchComponentContracts(contracts, control) {
  if (control.explicitContract) {
    return contracts.filter((c) => c.id === control.explicitContract).map((contract) => ({ contract, view: control }));
  }

  let candidates = contracts.flatMap((contract) => {
    if (contract.component === control.component || (control.wrapperName && contract.component === control.wrapperName)) {
      return [{ contract, view: control, byWrapper: contract.component === control.wrapperName }];
    }
    for (const alias of contract.aliases ?? []) {
      const { name, module, defaultProps } = typeof alias === 'string' ? { name: alias } : alias;
      if (name !== control.component && name !== control.wrapperName) continue;
      if (module && module !== control.importedModule) continue;
      return [{ contract, view: withDefaultProps(control, defaultProps), byWrapper: name === control.wrapperName }];
    }
    const isEquivalent =
      control.isNative &&
      contract.equivalents?.some(
        (eq) =>
          eq.elements?.includes(control.tagName) &&
          (!eq.classes?.length || eq.classes.some((c) => control.classes.includes(c))) &&
          equivalentMatchesSourceKind(eq.framework, control.sourceKind),
      );
    return isEquivalent && control.inferredIntents.some((i) => contract.intents?.includes(i))
      ? [{ contract, view: control }]
      : [];
  });

  // matchProps is a predicate: a contradicted prop rules the contract out.
  const propMatch = ({ contract, view }) =>
    Object.entries(contract.binding?.matchProps ?? {}).reduce((state, [name, expected]) => {
      const observed = view.propValues[name];
      if (state === 'none' || !observed) return observed ? state : 'none';
      if (view.dynamicProps?.includes(name)) return 'possible';
      return observed.length === 1 && String(observed[0]) === String(expected) ? state : 'none';
    }, 'match');
  candidates = candidates.filter((candidate) => propMatch(candidate) !== 'none');

  const narrow = (predicate) => {
    if (candidates.length < 2) return;
    const kept = candidates.filter(predicate);
    if (kept.length) candidates = kept;
  };
  narrow((candidate) => candidate.byWrapper);
  narrow((candidate) => candidate.contract.binding?.matchProps && propMatch(candidate) === 'match');
  narrow(({ contract }) => control.inferredIntents.some((i) => contract.intents?.includes(i)));
  narrow(({ contract }) => control.contexts.some((context) => contract.allowedContexts?.includes(context)));
  narrow(
    ({ contract, view }) =>
      view.variant !== null &&
      contract.approvedVariants?.length &&
      [view.variant].flat().every((variant) => matchVariant(contract.approvedVariants, variant, view) === 'match'),
  );
  return candidates;
}

function withDefaultProps(control, defaultProps) {
  const missing = Object.entries(defaultProps ?? {}).filter(([name]) => !control.propValues[name]);
  if (!missing.length) return control;
  const added = Object.fromEntries(missing.map(([name, value]) => [name, [String(value)]]));
  return {
    ...control,
    propValues: { ...control.propValues, ...added },
    props: { ...control.props, ...Object.fromEntries(missing.map(([name, value]) => [name, String(value)])) },
    variant: added.variant?.[0] ?? control.variant,
  };
}

function recordFinding({ subject, control, code, message, asOf, rawFindings, exempt, extra }) {
  const identity = subject.kind ? { ruleId: subject.id } : { contractId: subject.id };
  const exception = resolveContractException(
    subject.exceptions,
    { file: control.file, controlId: control.id, code },
    asOf,
  );
  if (exception?.active) {
    exempt.push({
      status: 'exempt',
      ...identity,
      code,
      file: control.file,
      line: control.line,
      controlId: control.id,
      exception: exception.exception,
      message,
    });
    return;
  }
  rawFindings.push({
    status: 'violation',
    certainty: 'proven',
    severity: subject.severity ?? 'medium',
    enforcement: subject.enforcement,
    ...identity,
    code,
    file: control.file,
    line: control.line,
    column: control.column,
    controlId: control.id,
    component: control.component,
    ...extra,
    ...(exception?.expired ? { expiredException: exception.exception } : {}),
    message,
  });
}

function matchVariant(list, variant, control) {
  let result = 'none';
  for (const item of list ?? []) {
    if (typeof item === 'string') {
      if (item === variant) return 'match';
      continue;
    }
    const states = Object.entries(item).map(([name, expected]) => {
      if (name === 'variant') return String(expected) === variant ? 'match' : 'none';
      if (control.dynamicProps?.includes(name) || (!control.propValues[name] && control.hasSpread)) return 'unknown';
      return String(control.props[name]) === String(expected) ? 'match' : 'none';
    });
    if (states.every((state) => state === 'match')) return 'match';
    if (!states.includes('none')) result = 'unknown';
  }
  return result;
}

function formatVariantList(list) {
  return list
    .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
    .join(', ');
}

function extractHtmlText(node) {
  const parts = [];
  const walk = (n) => {
    if (n.nodeName === '#text' && typeof n.value === 'string') {
      const cleaned = n.value.replace(/\s+/g, ' ').trim();
      if (cleaned) parts.push(cleaned);
      return;
    }
    for (const child of n.childNodes ?? []) walk(child);
  };
  walk(node);
  return parts.join(' ').trim();
}

function htmlHasChevronChild(node) {
  return (node.childNodes ?? []).some((child) => {
    const attr = (name) => child.attrs?.find((a) => a.name === name)?.value ?? '';
    return (
      child.tagName &&
      (CHEVRON_CLASS.test(attr('class')) || attr('data-ux-adornment') === 'nav-chevron' || htmlHasChevronChild(child))
    );
  });
}

function inferImplicitRole(element, propValues) {
  if (element === 'button') return 'button';
  if (element === 'a' && (propValues.href || propValues.to)) return 'link';
  if (element === 'select') return 'combobox';
  if (element === 'textarea') return 'textbox';
  if (element === 'input') {
    if (propValues.type?.includes('dynamic')) return null;
    const type = firstString(propValues.type)?.toLowerCase() ?? 'text';
    if (type === 'radio' || type === 'checkbox') return type;
    if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
    return ['text', 'email', 'tel', 'url'].includes(type) ? 'textbox' : null;
  }
  return null;
}

function normalizeActionLabel(label) {
  if (!label) return null;
  return label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function equivalentMatchesSourceKind(framework, sourceKind) {
  if (framework === 'html-wireframe' || framework === 'html' || framework === 'ssr-html') {
    return sourceKind === 'html' || sourceKind === 'js-wireframe';
  }
  if (framework === 'react' || framework === 'jsx') return sourceKind === 'jsx';
  return true;
}

function firstString(values) {
  const value = values?.[0];
  return typeof value === 'string' && value !== 'dynamic' ? value : null;
}

function compareControl(left, right) {
  return (
    left.file.localeCompare(right.file) ||
    left.line - right.line ||
    left.column - right.column ||
    left.id.localeCompare(right.id)
  );
}
