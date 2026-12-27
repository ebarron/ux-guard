#!/usr/bin/env node
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVENT_HUB = 'examples/event-hub';
const EXAMPLE_BUILD_DIRS = new Set([`${EVENT_HUB}/dist`, `${EVENT_HUB}/node_modules`]);
const EXAMPLE_FUNDING_HOSTS = new Set(['opencollective.com', 'tidelift.com']);
const PUBLIC_REPOSITORY_PATHS = [
  '.github',
  '.gitignore',
  '.npmrc',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'PROVENANCE.md',
  'README.md',
  'SECURITY.md',
  'docs',
  'examples',
  'LICENSE',
  'NOTICE',
  'package.json',
  'package-lock.json',
  'bin',
  'lib',
  'scripts',
  'skills',
  'test',
];
const REQUIRED_NOTICE_ATTRIBUTION =
  `Copyright 2026 ${['Net', 'App'].join('')}, Inc.`;
const DISALLOWED_STRINGS = [
  ['brand-company', token(['net', 'app'].join(''))],
  ['storage-os', token(['on', 'tap'].join(''))],
  ['object-store', token(['storage', 'grid'].join(''))],
  ['array-family', token(['e', 'series'].join('[- ]?'))],
  ['ui-framework', token(['man', 'tine'].join(''))],
  ['icon-framework', token(['tab', 'ler'].join(''))],
  ['consumer-ui-path', token(['admin', 'ui'].join('-'))],
  ['host-project-alias', token(['har', 'vest'].join(''))],
  ['fixed-font-family', prefixedToken(['liber', 'ation'].join(''))],
  ['dashboard-brand', token(['gra', 'fana'].join(''))],
];
const ALLOWED_LINK_HOSTS = new Set([
  'github.com',
  'json-schema.org',
  'registry.npmjs.org',
  'www.contributor-covenant.org',
  'www.apache.org',
]);
// Standards identifiers written into Office Open XML, not outbound links.
const XML_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://schemas.openxmlformats.org/package/2006/relationships',
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://schemas.openxmlformats.org/package/2006/content-types',
]);
const REAL_HASH = /\b[a-f0-9]{40}(?:[a-f0-9]{24})?\b/g;
const URL_PATTERN = /https?:\/\/[^\s"'`)]+/g;
const RUN_LINK = /actions\/runs\/\d+/g;

export function scanProductStrings(root = PACKAGE_ROOT) {
  const findings = [];
  for (const path of sourceFiles(root)) {
    const repositoryPath = relative(root, path).replaceAll('\\', '/');
    const text = readFileSync(path, 'utf8');
    const lines = text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      for (const [rule, pattern] of DISALLOWED_STRINGS) {
        if (
          pattern.test(line) &&
          !isRequiredNoticeAttribution(root, path, line, rule)
        ) {
          findings.push(finding(root, path, index, rule));
        }
      }
      for (const match of line.matchAll(URL_PATTERN)) {
        if (match[0].includes('${') || XML_NAMESPACES.has(match[0])) continue;
        let host;
        try {
          host = new URL(match[0]).hostname;
        } catch {
          findings.push(finding(root, path, index, 'invalid-link'));
          continue;
        }
        const exampleLink =
          (host === '127.0.0.1' && [`${EVENT_HUB}/README.md`, `${EVENT_HUB}/browser/sites.mjs`].includes(repositoryPath)) ||
          (repositoryPath === `${EVENT_HUB}/package-lock.json` && EXAMPLE_FUNDING_HOSTS.has(host) && /^\s*"url":/.test(line));
        if (!ALLOWED_LINK_HOSTS.has(host) && !host.endsWith('.invalid') && !exampleLink) {
          findings.push(finding(root, path, index, 'non-public-link'));
        }
      }
      for (const match of line.matchAll(REAL_HASH)) {
        if (!isAllowedRepositoryHash(root, path, line, match[0])) {
          findings.push(finding(root, path, index, 'literal-artifact-hash'));
        }
      }
      if (RUN_LINK.test(line)) {
        findings.push(finding(root, path, index, 'ci-run-link'));
      }
      RUN_LINK.lastIndex = 0;
    }
  }
  return findings.sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.rule.localeCompare(right.rule),
  );
}

function sourceFiles(root) {
  const files = [];
  for (const path of PUBLIC_REPOSITORY_PATHS.map((name) => join(root, name))) {
    if (!existsSync(path)) continue;
    if (statSync(path).isFile()) {
      files.push(path);
      continue;
    }
    collect(root, path, files);
  }
  return files.sort();
}

function collect(root, directory, files) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (EXAMPLE_BUILD_DIRS.has(relative(root, path).replaceAll('\\', '/'))) continue;
    const stats = statSync(path);
    if (stats.isDirectory()) collect(root, path, files);
    else if (stats.isFile()) files.push(path);
  }
}

function finding(root, path, index, rule) {
  return {
    path: relative(root, path).replaceAll('\\', '/'),
    line: index + 1,
    rule,
  };
}

function isRequiredNoticeAttribution(root, path, line, rule) {
  const repositoryPath = relative(root, path).replaceAll('\\', '/');
  return (
    (repositoryPath === 'NOTICE' &&
      rule === 'brand-company' &&
      line === REQUIRED_NOTICE_ATTRIBUTION) ||
    (repositoryPath === 'PROVENANCE.md' &&
      (rule === 'brand-company' || rule === 'host-project-alias') &&
      line ===
        `- Source repository: https://github.com/${['Net', 'App'].join('')}/${['har', 'vest'].join('')}-ui`)
  );
}

function isAllowedRepositoryHash(root, path, line, hash) {
  const repositoryPath = relative(root, path).replaceAll('\\', '/');
  if (
    repositoryPath === `${EVENT_HUB}/ux-guard/component-contracts.json` &&
    /^\s*"contentDigest": "sha256:[a-f0-9]{64}",?$/.test(line)
  ) {
    return true;
  }
  if (
    repositoryPath === 'PROVENANCE.md' &&
    (line === `- Source commit: \`${hash}\`` ||
      line === `- Source tree object: \`${hash}\`` ||
      /^\| `[^`]+` \| `[a-f0-9]{40}` \|$/.test(line))
  ) {
    return true;
  }
  return (
    repositoryPath.startsWith('.github/workflows/') &&
    new RegExp(
      `^\\s*uses:\\s*[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.\\/-]+@${hash}\\s+#\\s+v\\d`,
    ).test(line)
  );
}

function token(value) {
  return new RegExp(`(?:^|[^a-z0-9])${value}(?=$|[^a-z0-9])`, 'i');
}

function prefixedToken(value) {
  return new RegExp(`(?:^|[^a-z0-9])${value}`, 'i');
}

function main() {
  const findings = scanProductStrings();
  if (findings.length === 0) {
    process.stdout.write('ux-guard public-source hygiene: clean\n');
    return;
  }
  for (const item of findings) {
    process.stderr.write(`${item.path}:${item.line}: ${item.rule}\n`);
  }
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
