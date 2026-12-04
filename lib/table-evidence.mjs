export const UI_PATTERN_TABLE_STRUCTURE_VERSION = 1;

const TABLE_STRUCTURE_IDS = new Set([
  'flat-data-table',
  'grouped-column-header-table',
  'sectioned-body-table',
  'expandable-detail-table',
  'grouped-column-header-sectioned-body-table',
  'grouped-column-header-expandable-detail-table',
  'sectioned-body-expandable-detail-table',
  'grouped-column-header-sectioned-body-expandable-detail-table',
  'ambiguous-table-structure',
]);

export function classifyRuntimeTableAsset(
  asset,
  { resolveDomSnapshot } = {},
) {
  const source = asset?.source;
  if (!isRuntimeTableSource(source)) {
    return {
      status: 'not-applicable',
      semanticKey: null,
      structure: null,
      diagnostic: null,
    };
  }
  const domRef = source.domRef;
  if (
    !domRef ||
    typeof domRef.path !== 'string' ||
    typeof domRef.sha256 !== 'string'
  ) {
    return unresolved(
      'table-dom-snapshot-missing',
      'Runtime Table evidence has no hash-bound DOM snapshot; table structure remains unresolved.',
    );
  }
  if (typeof resolveDomSnapshot !== 'function') {
    return unresolved(
      'table-dom-resolver-missing',
      'Runtime Table evidence references a DOM snapshot, but no repository asset resolver was provided; table structure remains unresolved.',
    );
  }
  let html;
  try {
    html = resolveDomSnapshot(domRef, asset);
  } catch (error) {
    return unresolved(
      'table-dom-snapshot-unavailable',
      `The hash-bound DOM snapshot could not be read: ${error.message}`,
    );
  }
  if (typeof html !== 'string' || html.length === 0) {
    return unresolved(
      'table-dom-snapshot-empty',
      'The hash-bound DOM snapshot is empty; table structure remains unresolved.',
    );
  }
  const result = classifyTableDomSnapshot(html, {
    ariaLabel: source.runtime?.accessibility?.ariaLabel ?? null,
    text: source.runtime?.accessibility?.text ?? null,
  });
  if (result.status !== 'classified') {
    return {
      ...result,
      semanticKey: null,
    };
  }
  return {
    ...result,
    semanticKey: result.structure.id,
  };
}

export function assessRuntimeTableCompositeProof(
  asset,
  { resolveDomSnapshot } = {},
) {
  if (
    asset?.kind !== 'context' ||
    asset.evidenceMode !== 'element-observation' ||
    !isRuntimeTableSource(asset.source)
  ) {
    return {
      status: 'not-applicable',
      eligible: true,
      reasonCode: null,
      diagnostic: null,
      evidence: null,
    };
  }
  const classification = classifyRuntimeTableAsset(asset, {
    resolveDomSnapshot,
  });
  if (classification.status !== 'classified') {
    return {
      status: 'unresolved',
      eligible: false,
      reasonCode:
        classification.reasonCode ??
        'insufficient-visible-structure',
      diagnostic:
        classification.diagnostic ??
        'The Table structure could not be established from its hash-bound DOM snapshot.',
      evidence: {
        classificationStatus: classification.status,
      },
    };
  }
  const structure = classification.structure;
  const full = asset.paintAttestation?.geometry?.after;
  const visible = asset.paintAttestation?.geometry?.visible;
  const crop = asset.crop;
  if (
    !validPositiveRect(full) ||
    !validPositiveRect(visible) ||
    !validPositiveRect(crop)
  ) {
    return compositeRejected(
      'insufficient-visible-structure',
      'The Table crop lacks finite nonzero geometry for its full and clipped visible regions.',
      structure,
    );
  }
  const totalStructuralRows =
    structure.headerRows + structure.bodyRows;
  if (
    structure.headerRows < 1 ||
    structure.bodyRows < 1 ||
    totalStructuralRows < 2
  ) {
    return compositeRejected(
      'insufficient-visible-structure',
      'The observed Table does not contain both a column-header structure and a body row that can be visible together.',
      structure,
    );
  }
  if (
    structure.headerCells < 1 ||
    structure.bodyCells < 1 ||
    structure.headerTextLength < 1 ||
    structure.bodyTextLength < 1
  ) {
    return compositeRejected(
      'insufficient-visible-structure',
      'The observed Table lacks meaningful header or body-cell descendants to corroborate the painted container.',
      structure,
    );
  }
  const firstRequiredBodyRow = Math.max(
    1,
    structure.firstSectionBodyRow ?? 0,
    structure.firstDisclosureBodyRow ?? 0,
  );
  const requiredStructuralRows = Math.min(
    totalStructuralRows,
    structure.headerRows + firstRequiredBodyRow,
  );
  const visibleStructuralRows =
    totalStructuralRows * Math.min(
      1,
      visible.height / full.height,
    );
  const startsAtTableTop =
    Math.abs(visible.y - full.y) <= 1;
  const verticallyClipped =
    visible.height + 1 < full.height ||
    !startsAtTableTop;
  if (
    verticallyClipped &&
    (
      !startsAtTableTop ||
      visibleStructuralRows + 0.01 < requiredStructuralRows
    )
  ) {
    return compositeRejected(
      'composite-content-clipped',
      'The clipped Table region does not retain enough normalized header, body, and claimed structural-trait rows to prove the composite pattern.',
      structure,
      {
        fullRect: cloneRect(full),
        visibleRect: cloneRect(visible),
        totalStructuralRows,
        requiredStructuralRows,
        estimatedVisibleStructuralRows:
          Number(visibleStructuralRows.toFixed(3)),
      },
    );
  }
  return {
    status: 'qualified',
    eligible: true,
    reasonCode: 'composite-structure-visible',
    diagnostic: null,
    evidence: {
      structure: structuredClone(structure),
      fullRect: cloneRect(full),
      visibleRect: cloneRect(visible),
      totalStructuralRows,
      requiredStructuralRows,
      estimatedVisibleStructuralRows:
        Number(visibleStructuralRows.toFixed(3)),
    },
  };
}

export function classifyTableDomSnapshot(
  html,
  { ariaLabel = null, text = null } = {},
) {
  if (typeof html !== 'string') {
    throw new TypeError('table DOM snapshot must be text');
  }
  const tables = extractTableElements(html);
  if (tables.length === 0) {
    return unresolved(
      'table-element-not-found',
      'The DOM snapshot contains no table element matching the runtime Table observation.',
    );
  }
  const normalizedLabel = normalizeText(ariaLabel);
  const normalizedRuntimeText = normalizeText(text);
  let matches = tables;
  let matchedBy = null;
  if (normalizedLabel) {
    const labelled = tables.filter(
      ({ attributes }) =>
        normalizeText(attributes['aria-label']) === normalizedLabel,
    );
    if (labelled.length > 0) {
      matches = labelled;
      matchedBy = 'aria-label';
    }
  }
  if (matches.length !== 1 && normalizedRuntimeText) {
    const textMatches = matches.filter(({ text: tableText }) =>
      textIdentityMatches(tableText, normalizedRuntimeText),
    );
    if (textMatches.length > 0) {
      matches = textMatches;
      matchedBy = matchedBy
        ? `${matchedBy}+text`
        : 'text';
    }
  }
  if (matches.length !== 1) {
    return unresolved(
      matches.length === 0
        ? 'table-element-not-found'
        : 'table-element-match-ambiguous',
      matches.length === 0
        ? 'No table in the DOM snapshot matches the observed accessible identity.'
        : `${matches.length} tables match the observed accessible identity; structure remains unresolved rather than guessed.`,
      {
        tableCount: tables.length,
        matchingTableCount: matches.length,
      },
    );
  }
  const structure = classifyTableElement(matches[0]);
  if (structure.id === 'ambiguous-table-structure') {
    return {
      status: 'unresolved',
      semanticKey: null,
      structure,
      diagnostic:
        'The observed table combines multiple independently reviewable structural models; it remains unresolved rather than being forced into one family.',
      reasonCode: 'table-structure-compound',
      matchedBy: matchedBy ?? 'single-table',
      tableCount: tables.length,
      matchingTableCount: 1,
    };
  }
  return {
    status: 'classified',
    semanticKey: structure.id,
    structure,
    diagnostic: null,
    reasonCode: 'table-structure-classified',
    matchedBy: matchedBy ?? 'single-table',
    tableCount: tables.length,
    matchingTableCount: 1,
  };
}

export function classifyTableElement(table) {
  if (!table || typeof table.html !== 'string') {
    throw new TypeError('table element evidence must include HTML');
  }
  const structureHtml = table.structureHtml ?? table.html;
  const theadHtml = elementBodies(structureHtml, 'thead').join('');
  const tbodyBodies = elementBodies(structureHtml, 'tbody');
  const tbodyHtml = tbodyBodies.join('');
  const headerRows = countStartTags(theadHtml, 'tr');
  const headerCells = startTags(theadHtml, 'th');
  const groupedColumns =
    headerRows > 1 ||
    headerCells.some(({ attributes }) =>
      numericSpan(attributes.colspan) > 1 ||
      numericSpan(attributes.rowspan) > 1 ||
      normalizeText(attributes.scope) === 'colgroup',
    );
  const bodyRows = elementRecords(tbodyHtml, 'tr');
  const bodyCells = [
    ...startTags(tbodyHtml, 'td'),
    ...startTags(tbodyHtml, 'th'),
  ];
  const sectionBodyRows = bodyRows
    .map((row, index) => {
      const headers = startTags(row.body, 'th');
      const cells = startTags(row.body, 'td');
      return (
        headers.some(
          ({ attributes }) =>
            normalizeText(attributes.scope) === 'rowgroup',
        ) ||
        (
          headers.length > 0 &&
          cells.length === 0 &&
          headers.some(
            ({ attributes }) =>
              numericSpan(attributes.colspan) > 1 ||
              normalizeText(attributes.role) === 'rowheader',
          )
        )
      )
        ? index + 1
        : null;
    })
    .filter(Boolean);
  const sectionRows = sectionBodyRows.length;
  const nonEmptyBodyGroups = tbodyBodies.filter(
    (body) => countStartTags(body, 'tr') > 0,
  ).length;
  const sectionedBody =
    sectionRows > 0 || nonEmptyBodyGroups > 1;
  const rowForIndex = (index) => {
    const rowIndex = bodyRows.findIndex(
      ({ start, end }) => index >= start && index < end,
    );
    return rowIndex >= 0 ? rowIndex + 1 : null;
  };
  const expansionCandidates = [
    ...bodyRows
      .filter(
        ({ attributes }) =>
          ['true', 'false'].includes(
            normalizeText(attributes['aria-expanded']),
          ) &&
          attributes['aria-haspopup'] === undefined,
      )
      .map((row, index) => ({
        attributes: row.attributes,
        bodyRow: index + 1,
        kind: 'row',
      })),
    ...startTags(tbodyHtml, 'button')
      .filter(
        ({ attributes }) =>
          ['true', 'false'].includes(
            normalizeText(attributes['aria-expanded']),
          ) &&
          attributes['aria-haspopup'] === undefined,
      )
      .map(({ attributes, index }) => ({
        attributes,
        bodyRow: rowForIndex(index),
        kind: 'button',
      })),
  ];
  const supportedDisclosures = expansionCandidates.filter(
    ({ attributes, bodyRow, kind }) => {
      if (attributes['data-expandable'] !== undefined) return true;
      const controlled = attributes['aria-controls'];
      const controlledTarget =
        typeof controlled === 'string' &&
        controlled.length > 0 &&
        hasElementId(tbodyHtml, controlled);
      if (controlledTarget) return true;
      if (kind === 'row') {
        return (
          typeof attributes['aria-label'] === 'string' &&
          attributes['aria-label'].trim().length > 0 &&
          (
            attributes.tabindex === undefined ||
            Number.parseInt(attributes.tabindex, 10) >= 0
          )
        );
      }
      return kind === 'button' && bodyRow !== null;
    },
  );
  const detailsRows = bodyRows
    .map((row, index) =>
      /<details\b/i.test(row.body) ? index + 1 : null,
    )
    .filter(Boolean);
  const dataExpansionRows = bodyRows
    .map((row, index) =>
      /\bdata-(?:expanded|expandable|detail-row)\b/i.test(row.open)
        ? index + 1
        : null,
    )
    .filter(Boolean);
  const disclosureRows = [
    ...supportedDisclosures.map(({ bodyRow }) => bodyRow),
    ...detailsRows,
    ...dataExpansionRows,
  ].filter(Boolean);
  const expandable =
    supportedDisclosures.length > 0 ||
    detailsRows.length > 0 ||
    dataExpansionRows.length > 0;
  const sortable =
    /\baria-sort\s*=/i.test(theadHtml) ||
    /<th\b[^>]*>[\s\S]*?<button\b/i.test(theadHtml);
  const rowActions =
    /<(?:button)\b/i.test(tbodyHtml) ||
    hasRoleButton(tbodyHtml);
  const major = [
    groupedColumns ? 'grouped-column-header-table' : null,
    sectionedBody ? 'sectioned-body-table' : null,
    expandable ? 'expandable-detail-table' : null,
  ].filter(Boolean);
  const knownStructure = headerRows > 0;
  const id = !knownStructure
    ? 'ambiguous-table-structure'
    : ({
    '': 'flat-data-table',
    'grouped-column-header-table': 'grouped-column-header-table',
    'sectioned-body-table': 'sectioned-body-table',
    'expandable-detail-table': 'expandable-detail-table',
    'grouped-column-header-table+sectioned-body-table':
      'grouped-column-header-sectioned-body-table',
    'grouped-column-header-table+expandable-detail-table':
      'grouped-column-header-expandable-detail-table',
    'sectioned-body-table+expandable-detail-table':
      'sectioned-body-expandable-detail-table',
    'grouped-column-header-table+sectioned-body-table+expandable-detail-table':
      'grouped-column-header-sectioned-body-expandable-detail-table',
  }[major.join('+')] ?? 'ambiguous-table-structure');
  const structure = {
    version: UI_PATTERN_TABLE_STRUCTURE_VERSION,
    id,
    headerRows,
    headerCells: headerCells.length,
    headerTextLength: normalizeText(textContent(theadHtml)).length,
    bodyRows: bodyRows.length,
    bodyCells: bodyCells.length,
    bodyTextLength: normalizeText(textContent(tbodyHtml)).length,
    bodyGroups: nonEmptyBodyGroups,
    sectionRows,
    firstSectionBodyRow:
      sectionBodyRows.length > 0
        ? Math.min(...sectionBodyRows)
        : null,
    disclosureControls: supportedDisclosures.length,
    expandedDisclosureControls: supportedDisclosures.filter(
      ({ attributes }) =>
        normalizeText(attributes['aria-expanded']) === 'true',
    ).length,
    firstDisclosureBodyRow:
      disclosureRows.length > 0
        ? Math.min(...disclosureRows)
        : null,
    nestedTables: table.nestedTableCount ?? 0,
    traits: {
      groupedColumns,
      sectionedBody,
      expandable,
      sortable,
      rowActions,
    },
    reasonCodes: [
      ...(groupedColumns ? ['grouped-column-headers'] : []),
      ...(sectionedBody ? ['sectioned-body-rows'] : []),
      ...(expandable ? ['expandable-detail-rows'] : []),
      ...(sortable ? ['sortable-columns'] : []),
      ...(rowActions ? ['row-actions'] : []),
      ...(major.length === 0 ? ['flat-table-structure'] : []),
      ...(major.length > 1 ? ['compound-table-structure'] : []),
      ...(!knownStructure ? ['column-header-structure-missing'] : []),
      ...(
        (table.nestedTableCount ?? 0) > 0
          ? ['nested-tables-excluded-from-parent-structure']
          : []
      ),
    ],
  };
  if (!TABLE_STRUCTURE_IDS.has(structure.id)) {
    throw new TypeError(`unsupported table structure ${structure.id}`);
  }
  return structure;
}

function isRuntimeTableSource(source) {
  const component = source?.runtime?.component?.toLowerCase();
  const tag = source?.runtime?.nativeSemantics?.tag?.toLowerCase();
  const role = source?.runtime?.role?.toLowerCase();
  return (
    ['table', 'nativetable', 'inventorytable'].includes(component) ||
    tag === 'table' ||
    role === 'table' ||
    role === 'grid'
  );
}

function extractTableElements(html) {
  const tables = [];
  const token = /<\/?table\b[^>]*>/gi;
  const stack = [];
  let match;
  while ((match = token.exec(html))) {
    const closing = /^<\//.test(match[0]);
    if (!closing) {
      stack.push({
        start: match.index,
        attributes: parseAttributes(match[0]),
        nested: [],
      });
      continue;
    }
    const open = stack.pop();
    if (!open) continue;
    const end = token.lastIndex;
    const tableHtml = html.slice(open.start, end);
    const structureHtml = removeDocumentRanges(
      html,
      open.start,
      end,
      open.nested,
    );
    tables.push({
      html: tableHtml,
      structureHtml,
      attributes: open.attributes,
      text: normalizeText(textContent(tableHtml)),
      nestedTableCount: open.nested.length,
      start: open.start,
      end,
    });
    const parent = stack.at(-1);
    if (parent) parent.nested.push({ start: open.start, end });
  }
  return tables.sort((left, right) => left.start - right.start);
}

function removeDocumentRanges(html, start, end, ranges) {
  if (ranges.length === 0) return html.slice(start, end);
  let cursor = start;
  let result = '';
  for (const range of [...ranges].sort(
    (left, right) => left.start - right.start,
  )) {
    result += html.slice(cursor, range.start);
    cursor = Math.max(cursor, range.end);
  }
  result += html.slice(cursor, end);
  return result;
}

function elementRecords(html, tag) {
  const expression = new RegExp(
    `<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`,
    'gi',
  );
  return [...html.matchAll(expression)].map((match) => {
    const open = match[0].match(
      new RegExp(`^<${tag}\\b[^>]*>`, 'i'),
    )?.[0] ?? '';
    return {
      open,
      body: match[0]
        .slice(open.length)
        .replace(new RegExp(`<\\/${tag}\\s*>$`, 'i'), ''),
      attributes: parseAttributes(open),
      start: match.index,
      end: match.index + match[0].length,
    };
  });
}

function hasElementId(html, id) {
  const escaped = escapeRegex(id);
  return new RegExp(
    `<[^>]+\\bid\\s*=\\s*(?:"${escaped}"|'${escaped}'|${escaped})(?:\\s|>)`,
    'i',
  ).test(html);
}

function compositeRejected(
  reasonCode,
  diagnostic,
  structure,
  extra = {},
) {
  return {
    status: 'rejected',
    eligible: false,
    reasonCode,
    diagnostic,
    evidence: {
      structure: structuredClone(structure),
      ...extra,
    },
  };
}

function validPositiveRect(rect) {
  return (
    rect &&
    ['x', 'y', 'width', 'height'].every((field) =>
      Number.isFinite(rect[field]),
    ) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function cloneRect(rect) {
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  };
}

function elementBodies(html, tag) {
  const expression = new RegExp(
    `<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`,
    'gi',
  );
  return [...html.matchAll(expression)].map((match) => match[1]);
}

function startTags(html, tag) {
  const expression = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  return [...html.matchAll(expression)].map((match) => ({
    attributes: parseAttributes(match[0]),
    source: match[0],
    index: match.index,
  }));
}

function countStartTags(html, tag) {
  return startTags(html, tag).length;
}

function parseAttributes(tag) {
  const attributes = {};
  const body = tag
    .replace(/^<\/?[a-z0-9:-]+\s*/i, '')
    .replace(/\/?>$/, '');
  const expression =
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = expression.exec(body))) {
    attributes[match[1].toLowerCase()] =
      match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function textContent(html) {
  const excluded = new Set(['script', 'style', 'template', 'svg']);
  const depths = new Map();
  const text = [];
  for (const token of tokenizeMarkup(html)) {
    if (token.kind === 'tag' && excluded.has(token.name)) {
      const depth = depths.get(token.name) ?? 0;
      if (token.closing) {
        depths.set(token.name, Math.max(0, depth - 1));
      } else if (!token.selfClosing) {
        depths.set(token.name, depth + 1);
      }
      continue;
    }
    if (
      token.kind === 'text' &&
      [...depths.values()].every((depth) => depth === 0)
    ) {
      text.push(token.source);
    }
  }
  return decodeEntities(text.join(' '));
}

function hasRoleButton(html) {
  return tokenizeMarkup(html).some(
    (token) =>
      token.kind === 'tag' &&
      !token.closing &&
      normalizeText(parseAttributes(token.source).role) === 'button',
  );
}

function tokenizeMarkup(html) {
  const tokens = [];
  let cursor = 0;
  while (cursor < html.length) {
    const opening = html.indexOf('<', cursor);
    if (opening < 0) {
      tokens.push({
        kind: 'text',
        source: html.slice(cursor),
      });
      break;
    }
    if (opening > cursor) {
      tokens.push({
        kind: 'text',
        source: html.slice(cursor, opening),
      });
    }
    if (html.startsWith('<!--', opening)) {
      const commentEnd = html.indexOf('-->', opening + 4);
      cursor = commentEnd < 0 ? html.length : commentEnd + 3;
      continue;
    }
    const end = markupTagEnd(html, opening + 1);
    if (end < 0) {
      tokens.push({
        kind: 'text',
        source: html.slice(opening),
      });
      break;
    }
    const source = html.slice(opening, end + 1);
    const identity = markupTagIdentity(source);
    if (identity) {
      tokens.push({
        kind: 'tag',
        source,
        ...identity,
      });
    }
    cursor = end + 1;
  }
  return tokens;
}

function markupTagEnd(html, start) {
  let quote = null;
  for (let index = start; index < html.length; index += 1) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === '>') return index;
  }
  return -1;
}

function markupTagIdentity(source) {
  let index = 1;
  while (/\s/.test(source[index] ?? '')) index += 1;
  const closing = source[index] === '/';
  if (closing) index += 1;
  while (/\s/.test(source[index] ?? '')) index += 1;
  const start = index;
  while (/[a-z0-9:-]/i.test(source[index] ?? '')) index += 1;
  if (start === index) return null;
  return {
    name: source.slice(start, index).toLowerCase(),
    closing,
    selfClosing: /\/\s*>$/.test(source),
  };
}

function decodeEntities(value) {
  const named = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
  };
  return value.replace(
    /&(?:#(\d+)|#x([a-f0-9]+)|([a-z]+));/gi,
    (match, decimal, hexadecimal, name) => {
      if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10));
      if (hexadecimal) {
        return String.fromCodePoint(Number.parseInt(hexadecimal, 16));
      }
      return named[name.toLowerCase()] ?? match;
    },
  );
}

function normalizeText(value) {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().toLowerCase()
    : '';
}

function textIdentityMatches(tableText, runtimeText) {
  if (!tableText || !runtimeText) return false;
  return (
    tableText === runtimeText ||
    tableText.startsWith(runtimeText) ||
    runtimeText.startsWith(tableText.slice(0, Math.min(120, tableText.length)))
  );
}

function numericSpan(value) {
  const parsed = Number.parseInt(value ?? '1', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unresolved(reasonCode, diagnostic, extra = {}) {
  return {
    status: 'unresolved',
    semanticKey: null,
    structure: null,
    diagnostic,
    reasonCode,
    ...extra,
  };
}
