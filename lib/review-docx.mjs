import { validateCatalog } from './catalog.mjs';
import { previewText, ReviewError } from './review.mjs';
import { evaluateReview, readRepositoryFile, writeNewFile } from './review-store.mjs';
import { parseYamlSubset } from './yaml.mjs';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CONTENT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function exportSavedUseCases(context, output, useCaseId) {
  if (!output.endsWith('.docx')) throw new ReviewError('--docx needs a repository-relative .docx path');
  if ([context.activeCatalog.path, context.candidatePath, context.reviewPath, context.previewPath].includes(output)) {
    throw new ReviewError('the Word export must not be a catalog or review input path');
  }
  if (!context.reviewSha256) throw new ReviewError('save the use-case review before exporting to Word');
  const state = evaluateReview(context);
  const expected = previewText(state);
  const preview = readRepositoryFile(context.root, context.previewPath, 'preview');
  if (!expected) throw new ReviewError('there are no approved or active use cases to export');
  if (preview?.text !== expected) {
    throw new ReviewError('the preview does not match the saved review; reopen and save it again before exporting');
  }
  const catalog = parseYamlSubset(preview.text);
  const cases = useCaseId ? catalog.use_cases.filter(({ id }) => id === useCaseId) : catalog.use_cases;
  if (!cases.length) throw new ReviewError(`${useCaseId} is not approved or active in the saved review`);
  validateCatalog({ ...catalog, use_cases: cases }, state.subjects.filter(({ type, route }) =>
    type === 'surface' && typeof route === 'string' && route.startsWith('/'),
  ));
  const bytes = useCasesDocx(cases, context.review.revision);
  writeNewFile(context.root, output, bytes, 'Word export');
  return { path: output, revision: context.review.revision, useCaseIds: cases.map(({ id }) => id) };
}

function useCasesDocx(cases, revision) {
  const personas = new Map();
  for (const { persona, title } of cases) {
    if (!personas.has(persona)) personas.set(persona, []);
    personas.get(persona).push(title);
  }
  const body = [
    paragraph(cases.length === 1 ? cases[0].title : 'Use-case definitions', 'Title'),
    paragraph(`ux-guard · Saved review revision ${revision}`, 'Subtitle'),
    paragraph('Customer Outcomes', 'Heading1'),
    ...cases.flatMap(({ id, title, goal, success }) => [
      paragraph(title, 'Heading2'),
      paragraph(`Use case: ${id}`, 'Subtitle'),
      paragraph(`User goal: ${goal}`),
      paragraph(`Customer Outcomes: ${success}`),
    ]),
    paragraph('Personas', 'Heading1'),
    ...[...personas].flatMap(([persona, titles]) => [
      paragraph(persona, 'Heading2'),
      ...(cases.length > 1 ? [paragraph(`Use cases: ${titles.join('; ')}`)] : []),
    ]),
    paragraph('Critical User Journeys', 'Heading1'),
    ...cases.flatMap(({ title, narrativeJourneys }) => [
      paragraph(title, 'Heading2'),
      ...(narrativeJourneys?.length ? narrativeJourneys.flatMap((journey) => [
        paragraph(journey.title, 'Heading3'),
        ...journey.steps.map((step, index) => paragraph(`${index + 1}. ${step}`, 'Step')),
        paragraph(`Observable end state: ${journey.success}`),
      ]) : [paragraph('No narrative journey recorded.', 'Subtitle')]),
    ]),
  ].join('');
  const rels = (type, target) => `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/${type}" Target="${target}"/></Relationships>`;
  const contentTypes = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="${CONTENT}.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="${CONTENT}.styles+xml"/>
</Types>`;
  const document = `${XML}<w:document xmlns:w="${WORD}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1260" w:bottom="1080" w:left="1260" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rels('officeDocument', 'word/document.xml')],
    ['word/document.xml', document],
    ['word/styles.xml', styles()],
    ['word/_rels/document.xml.rels', rels('styles', 'styles.xml')],
  ]);
}

function paragraph(text, style = 'Normal') {
  const escaped = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${escaped}</w:t></w:r></w:p>`;
}

function styles() {
  const data = [
    ['Normal', 'Normal', 22, '24354B', 0, 120],
    ['Title', 'Title', 54, '102B4C', 0, 95, true],
    ['Subtitle', 'Subtitle', 20, '54657A', 0, 180],
    ['Heading1', 'heading 1', 34, '174B75', 360, 145, true, 0],
    ['Heading2', 'heading 2', 27, '102B4C', 200, 80, true, 1],
    ['Heading3', 'heading 3', 22, '174B75', 125, 70, true, 2],
    ['Step', 'Journey step', 22, '24354B', 0, 80],
  ];
  return `${XML}<w:styles xmlns:w="${WORD}">${data.map(([id, name, size, color, before, after, bold, level]) =>
    `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}>
<w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}
<w:pPr>${bold ? '<w:keepNext/>' : ''}<w:spacing w:before="${before}" w:after="${after}"/>${id === 'Step' ? '<w:ind w:left="300"/>' : ''}${level === undefined ? '' : `<w:outlineLvl w:val="${level}"/>`}</w:pPr>
<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${bold ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr>
</w:style>`).join('')}</w:styles>`;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

// An Office Open XML file is a ZIP of a few XML parts. Write the stored
// (uncompressed) ZIP records with a fixed date for byte-stable exports.
function zip(parts) {
  const local = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const [part, text] of parts) {
    const name = Buffer.from(part);
    const bytes = Buffer.from(text);
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x21, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    local.push(header, name, bytes);
    directory.push(central, name);
    offset += header.length + name.length + bytes.length;
    directorySize += central.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, end]);
}
