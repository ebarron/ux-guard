import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { reviewSourceSnapshot } from './review-build.mjs';
import { readReviewSession } from './review-session.mjs';
import { ConfigError } from './yaml.mjs';

export async function verifyReviewSourceHandoff({
  sessionFile,
  expected = reviewSourceSnapshot(),
  route = '',
  requiredText = [],
  expectedRationale = null,
  expectedAssessmentNotes = [],
  expectedExistingCount = null,
  expectedProposalCount = null,
  expectedUseCaseTotal = null,
  expectedExistingUseCases = [],
  expectedUseCaseSearches = [],
  requirePatterns = false,
  requireAudit = false,
  requireRerunHandoff = false,
  fetchImpl = fetch,
  inspectBrowser = inspectReviewInColdChrome,
  chromePath = null,
} = {}) {
  if (!sessionFile) {
    throw new ConfigError('review source verification requires --session-file');
  }
  const session = readReviewSession(resolve(sessionFile));
  if (session.port === null) {
    throw new ConfigError(
      `persistent review session ${sessionFile} does not have an assigned port`,
    );
  }
  const origin = `http://127.0.0.1:${session.port}`;
  const response = await fetchImpl(`${origin}/api/build`, {
    headers: { 'X-UX-Guard-Token': session.token },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ConfigError(
      `exact persistent review server returned HTTP ${response.status} for its authenticated build`,
    );
  }
  const payload = await response.json();
  const served = payload?.build;
  if (served?.fingerprint !== expected.fingerprint) {
    throw new ConfigError(
      `stale review source: expected ${expected.fingerprint}, but exact process ${served?.processId ?? 'unknown'} serves ${served?.fingerprint ?? 'no fingerprint'}`,
    );
  }
  const routeParams = new URLSearchParams(route.replace(/^#/, ''));
  if (routeParams.has('token')) {
    throw new ConfigError(
      'review source verification route must not contain a session token',
    );
  }
  const routeText = routeParams.toString();
  const url = `${origin}/#token=${session.token}${routeText ? `&${routeText}` : ''}`;
  const browser = await inspectBrowser(url, {
    expectedFingerprint: expected.fingerprint,
    chromePath,
    requirePatterns,
    requireAudit,
    requireRerunHandoff,
    inspectUseCaseMaster:
      expectedExistingCount !== null ||
      expectedProposalCount !== null ||
      expectedUseCaseTotal !== null ||
      expectedExistingUseCases.length > 0 ||
      expectedUseCaseSearches.length > 0,
    useCaseSearches: expectedUseCaseSearches,
  });
  if (browser.buildFingerprint !== expected.fingerprint) {
    throw new ConfigError(
      `cold Chrome rendered ${browser.buildFingerprint ?? 'no build fingerprint'} instead of ${expected.fingerprint}`,
    );
  }
  if (browser.horizontalOverflow) {
    throw new ConfigError('cold Chrome detected horizontal page overflow');
  }
  for (const text of requiredText) {
    if (!browser.bodyText.includes(text)) {
      throw new ConfigError(`cold Chrome did not render required text: ${text}`);
    }
  }
  if (
    expectedRationale !== null &&
    browser.useCase?.rationale !== expectedRationale
  ) {
    throw new ConfigError(
      `cold Chrome rendered use-case rationale ${JSON.stringify(browser.useCase?.rationale ?? null)} instead of ${JSON.stringify(expectedRationale)}`,
    );
  }
  for (const note of expectedAssessmentNotes) {
    if (!browser.useCase?.assessmentNotes.includes(note)) {
      throw new ConfigError(
        `cold Chrome did not render assessment note: ${note}`,
      );
    }
  }
  if (
    expectedExistingCount !== null ||
    expectedProposalCount !== null ||
    expectedUseCaseTotal !== null ||
    expectedExistingUseCases.length > 0 ||
    expectedUseCaseSearches.length > 0
  ) {
    validateUseCaseMaster(browser.useCaseMaster, {
      expectedExistingCount,
      expectedProposalCount,
      expectedUseCaseTotal,
      expectedExistingUseCases,
      expectedUseCaseSearches,
    });
  }
  if (requirePatterns) validatePatternDom(browser.pattern);
  if (requireAudit) validateAuditDom(browser.audit);
  if (requireRerunHandoff) validateRerunHandoffDom(browser.rerunHandoff);
  return {
    url,
    expectedFingerprint: expected.fingerprint,
    servedFingerprint: served.fingerprint,
    processId: served.processId,
    mode: served.mode,
    browser,
  };
}

function validateUseCaseMaster(
  master,
  {
    expectedExistingCount,
    expectedProposalCount,
    expectedUseCaseTotal,
    expectedExistingUseCases,
    expectedUseCaseSearches,
  },
) {
  if (
    master?.defaultView !== 'needs-review' ||
    master.views?.join(',') !== 'needs-review,approved,closed,all'
  ) {
    throw new ConfigError(
      'cold Chrome did not open the Needs review queue with the four owner views',
    );
  }
  if (!master?.groupVisible) {
    throw new ConfigError(
      'cold Chrome did not visibly render the Existing catalog group in the All view',
    );
  }
  if (
    expectedExistingCount !== null &&
    master.existingTitles.length !== expectedExistingCount
  ) {
    throw new ConfigError(
      `cold Chrome expected ${expectedExistingCount} visible existing definitions; found ${master.existingTitles.length}`,
    );
  }
  if (
    expectedProposalCount !== null &&
    master.proposalTitles.length !== expectedProposalCount
  ) {
    throw new ConfigError(
      `cold Chrome expected ${expectedProposalCount} visible proposals/additions; found ${master.proposalTitles.length}`,
    );
  }
  if (
    expectedUseCaseTotal !== null &&
    master.allTitles.length !== expectedUseCaseTotal
  ) {
    throw new ConfigError(
      `cold Chrome expected ${expectedUseCaseTotal} visible use-case cards; found ${master.allTitles.length}`,
    );
  }
  for (const { id, title } of expectedExistingUseCases) {
    if (!master.existingTitles.includes(title)) {
      throw new ConfigError(
        `cold Chrome did not render existing use case ${id} as a visible master-list card: ${title}`,
      );
    }
  }
  const expectedCountText = `${master.allTitles.length} of ${master.allTitles.length} shown`;
  if (master.countText !== expectedCountText) {
    throw new ConfigError(
      `cold Chrome All view count differed from "${expectedCountText}": ${master.countText}`,
    );
  }
  for (const { query, id } of expectedUseCaseSearches) {
    const result = master.searches.find(
      (entry) => entry.query === query && entry.id === id,
    );
    if (!result?.matched || result.selectedId !== id) {
      throw new ConfigError(
        `cold Chrome search ${JSON.stringify(query)} did not visibly find and select ${id}`,
      );
    }
    if (
      result.origin !== 'existing' ||
      !result.status ||
      !result.fullDefinition ||
      !result.starts ||
      !result.mappingContext ||
      !result.reviseAction ||
      !result.auditAction
    ) {
      throw new ConfigError(
        `cold Chrome selected ${id} without its active status, full definition, starts/mappings, audit action, or revision control`,
      );
    }
  }
}

function validatePatternDom(pattern) {
  if (!pattern) {
    throw new ConfigError('cold Chrome did not render UI-pattern detail');
  }
  if (!pattern.decisionBeforeVisual) {
    throw new ConfigError(
      'cold Chrome rendered pattern visuals before the review decision workflow',
    );
  }
  if (pattern.choiceCount !== 4 || pattern.choiceRows !== 1) {
    throw new ConfigError(
      `cold Chrome expected four decision choices across one wide row; found ${pattern.choiceCount} choices across ${pattern.choiceRows} rows`,
    );
  }
  if (!pattern.nativeRadios || !pattern.accessibleHelp) {
    throw new ConfigError(
      'cold Chrome pattern decisions are missing native radios or accessible help descriptions',
    );
  }
  if (
    !pattern.hoverHelpVisible ||
    !pattern.focusHelpVisible ||
    !pattern.clickHelpToggled ||
    !pattern.blurClosed ||
    !pattern.escapeClosed
  ) {
    throw new ConfigError(
      'cold Chrome pattern decision help failed hover, focus, click, blur, or Escape behavior',
    );
  }
  if (!pattern.keyboardSelectedNext || pattern.horizontalOverflow) {
    throw new ConfigError(
      'cold Chrome pattern decisions failed keyboard selection or overflowed',
    );
  }
  if (
    pattern.mediumChoiceRows !== 2 ||
    pattern.narrowChoiceRows !== 4 ||
    !pattern.responsiveNoOverflow
  ) {
    throw new ConfigError(
      `cold Chrome expected responsive decision rows 1 → 2 → 4 without overflow; found 1 → ${pattern.mediumChoiceRows} → ${pattern.narrowChoiceRows}`,
    );
  }
  if (pattern.usesTechnicalPrimaryName) {
    throw new ConfigError(
      'cold Chrome rendered a technical pattern ID as the primary pattern name',
    );
  }
  if (
    !pattern.semanticVisualsDistinct ||
    !pattern.primaryVisualLabel ||
    !pattern.destructiveVisualLabel ||
    !pattern.destructiveRolesVisible
  ) {
    throw new ConfigError(
      'cold Chrome did not render visibly distinct, labelled Primary and Destructive canonical specimens ' +
        `(distinct=${pattern.semanticVisualsDistinct}, primaryLabel=${pattern.primaryVisualLabel}, ` +
        `destructiveLabel=${pattern.destructiveVisualLabel}, roles=${pattern.destructiveRolesVisible})`,
    );
  }
}

function validateAuditDom(audit) {
  if (!audit) throw new ConfigError('cold Chrome did not render saved Audit');
  if (audit.tabCount !== 5) {
    throw new ConfigError(
      `cold Chrome expected five Audit area tabs; found ${audit.tabCount}`,
    );
  }
  if (audit.overviewCardCount !== 4 || audit.overviewRows !== 1) {
    throw new ConfigError(
      `cold Chrome expected four Audit overview columns; found ${audit.overviewCardCount} cards across ${audit.overviewRows} rows`,
    );
  }
  if (audit.horizontalOverflow) {
    throw new ConfigError('cold Chrome detected Audit horizontal overflow');
  }
  if (!audit.scoreText || !audit.positiveOutcome || !audit.negativeOutcome) {
    throw new ConfigError(
      'cold Chrome did not render current scores with positive and negative outcome colors',
    );
  }
}

function validateRerunHandoffDom(handoff) {
  if (!handoff?.bannerVisible || !handoff.bannerBeforeNavigation) {
    throw new ConfigError(
      'cold Chrome did not render the audit refresh banner above top-level navigation',
    );
  }
  if (
    handoff.bannerTitle !== 'Audit refresh required' ||
    !handoff.primaryCopyInBanner ||
    handoff.visibleCopyCount !== 1
  ) {
    throw new ConfigError(
      'cold Chrome did not render exactly one visible Copy audit rerun prompt action in the required banner',
    );
  }
  if (handoff.disclosureOpen || handoff.fallbackPromptVisible) {
    throw new ConfigError(
      'cold Chrome rendered the raw audit rerun prompt expanded by default',
    );
  }
  if (!handoff.summaryVisible || handoff.summaryCopyVisible) {
    throw new ConfigError(
      'cold Chrome rendered a duplicate rerun action on the top-level Summary tab',
    );
  }
}

export async function inspectReviewInColdChrome(
  url,
  {
    expectedFingerprint,
    chromePath = null,
    requirePatterns = false,
    requireAudit = false,
    requireRerunHandoff = false,
    inspectUseCaseMaster = false,
    useCaseSearches = [],
  } = {},
) {
  const executable = chromePath ?? locateChrome();
  const debuggingPort = await reservePort();
  const profile = mkdtempSync(join(tmpdir(), 'ux-guard-cold-chrome-'));
  const child = spawn(
    executable,
    [
      '--headless=new',
      `--remote-debugging-port=${debuggingPort}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--metrics-recording-only',
      '--window-size=1280,900',
      url,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-8192);
  });
  try {
    const target = await waitForPageTarget(debuggingPort, url);
    const cdp = await cdpClient(target.webSocketDebuggerUrl);
    try {
      await cdp.send('Runtime.enable');
      await waitForBrowserCondition(
        cdp,
        `document.getElementById('build-details')?.dataset.buildFingerprint === ${JSON.stringify(expectedFingerprint)}`,
      );
      const base = await evaluate(cdp, `({
        buildFingerprint: document.getElementById('build-details')?.dataset.buildFingerprint ?? null,
        bodyText: document.body.innerText,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        useCase: {
          rationale: document.getElementById('field-rationale')?.value ?? null,
          rationaleLabel: document.querySelector('label[for="field-rationale"]')?.textContent?.trim() ?? null,
          assessmentNotes: [...document.querySelectorAll('.assessment-evidence li')].map((item) => item.textContent.trim())
        }
      })`);

      let useCaseMaster = null;
      if (inspectUseCaseMaster) {
        await evaluate(cdp, `
          window.history.pushState(null, '', '#tab=use-cases');
          window.dispatchEvent(new PopStateEvent('popstate'));
        `);
        await waitForBrowserCondition(
          cdp,
          `!document.getElementById('panel-use-cases')?.hidden && document.getElementById('use-case-status')`,
        );
        useCaseMaster = await evaluate(cdp, `(async () => {
          const panel = document.getElementById('panel-use-cases');
          const filter = document.getElementById('use-case-status');
          const defaultView = filter.value;
          const views = [...filter.options].map((option) => option.value);
          filter.value = 'all';
          filter.dispatchEvent(new Event('change', { bubbles: true }));
          const existingGroup = panel.querySelector('[aria-labelledby="use-case-group-existing-catalog"]');
          const proposalGroup = panel.querySelector('[aria-labelledby="use-case-group-proposals-and-additions"]');
          const titles = (scope) => [...(scope?.querySelectorAll('button[data-list-item] .item-title') ?? [])]
            .map((item) => item.textContent.trim());
          const initial = {
            defaultView,
            views,
            groupVisible: Boolean(existingGroup && existingGroup.getBoundingClientRect().height > 0),
            groupTitle: document.getElementById('use-case-group-existing-catalog')?.textContent?.trim() ?? '',
            countText: panel.querySelector('#use-case-list-count')?.textContent?.trim() ?? '',
            existingTitles: titles(existingGroup),
            proposalTitles: titles(proposalGroup),
            allTitles: titles(panel),
          };
          const searches = [];
          for (const spec of ${JSON.stringify(useCaseSearches)}) {
            const search = document.getElementById('use-case-search');
            search.value = spec.query;
            search.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const card = panel.querySelector('[data-focus-key="use-case:' + CSS.escape(spec.id) + '"]');
            card?.click();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            for (let attempt = 0; attempt < 100; attempt += 1) {
              if (panel.querySelector('[data-focus-key="view-audit:' + CSS.escape(spec.id) + '"]')) break;
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            const selected = panel.querySelector('button[data-list-item][aria-current="true"]');
            const detail = panel.querySelector('article.detail');
            const detailText = detail?.innerText ?? '';
            const selectedId = selected?.getAttribute('data-focus-key')?.replace(/^use-case:/, '') ?? null;
            const requiredValues = [
              document.getElementById('field-title')?.value,
              document.getElementById('field-persona')?.value,
              document.getElementById('field-goal')?.value,
              document.getElementById('field-success')?.value,
              document.getElementById('field-tier')?.value,
              document.getElementById('field-effect')?.value,
            ];
            searches.push({
              query: spec.query,
              id: spec.id,
              matched: Boolean(card && card.querySelector('.item-title')?.textContent?.trim()),
              selectedId,
              origin: /Existing active catalog definition/.test(detailText) ? 'existing' : 'other',
              status: /(Active catalog|Saved revision|Review revision draft)/.test(detailText),
              fullDefinition: requiredValues.every((value) => typeof value === 'string' && value.trim()),
              starts: Boolean(document.getElementById('field-starts')?.value?.trim()),
              mappingContext: Boolean(detail?.querySelector('[aria-labelledby="sources-title"]')),
              reviseAction: Boolean(detail?.querySelector('[data-focus-key="revise-existing-definition"]')),
              auditAction: Boolean(detail?.querySelector('[data-focus-key="view-audit:' + CSS.escape(spec.id) + '"]')),
              visibleTitles: titles(panel),
            });
          }
          const search = document.getElementById('use-case-search');
          search.value = '';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          return { ...initial, searches };
        })()`);
      }

      let rerunHandoff = null;
      if (requireRerunHandoff) {
        await evaluate(cdp, `document.getElementById('tab-summary')?.click()`);
        await waitForBrowserCondition(
          cdp,
          `!document.getElementById('panel-summary')?.hidden && document.querySelector('[data-focus-key="copy-audit-rerun-prompt-banner"]')`,
        );
        rerunHandoff = await evaluate(cdp, `(() => {
          const banner = document.getElementById('audit-refresh-banner');
          const navigation = document.querySelector('nav[aria-label="Review sections"]');
          const disclosure = document.getElementById('audit-rerun-prompt-disclosure');
          const prompt = document.getElementById('audit-rerun-prompt');
          const summary = document.getElementById('panel-summary');
          const summaryCopy = summary?.querySelector('[data-focus-key^="copy-audit-rerun-prompt-"]');
          const visibleCopyButtons = [...document.querySelectorAll('button')]
            .filter((button) =>
              button.textContent.trim() === 'Copy audit rerun prompt' &&
              button.getBoundingClientRect().height > 0
            );
          return {
            bannerVisible: Boolean(banner && !banner.hidden && banner.getBoundingClientRect().height > 0),
            bannerBeforeNavigation: Boolean(banner && navigation && (banner.compareDocumentPosition(navigation) & Node.DOCUMENT_POSITION_FOLLOWING)),
            bannerTitle: document.getElementById('audit-refresh-banner-title')?.textContent?.trim() ?? null,
            primaryCopyInBanner: Boolean(banner?.querySelector('button.primary[data-focus-key="copy-audit-rerun-prompt-banner"]')),
            visibleCopyCount: visibleCopyButtons.length,
            disclosureOpen: Boolean(disclosure?.open),
            fallbackPromptVisible: Boolean(disclosure?.open && prompt && prompt.getBoundingClientRect().height > 0),
            summaryVisible: Boolean(summary && !summary.hidden && summary.getBoundingClientRect().height > 0),
            summaryCopyVisible: Boolean(summaryCopy && summaryCopy.getBoundingClientRect().height > 0)
          };
        })()`);
      }

      let pattern = null;
      if (requirePatterns) {
        await evaluate(
          cdp,
          `document.getElementById('tab-ui-patterns')?.click()`,
        );
        await waitForBrowserCondition(
          cdp,
          `!document.getElementById('panel-ui-patterns')?.hidden && document.querySelector('.pattern-detail')`,
        );
        const patternInitial = await evaluate(cdp, `(() => {
        const detail = document.querySelector('.pattern-detail');
        const decision = detail?.querySelector('.pattern-decisions');
        const visual = detail?.querySelector('.pattern-visual-gallery');
        const choices = [...(decision?.querySelectorAll('.pattern-decision-option') ?? [])];
        const radios = [...(decision?.querySelectorAll('input[type="radio"]') ?? [])];
        const help = [...(decision?.querySelectorAll('button[data-decision-help]') ?? [])];
        const tops = new Set(choices.map((choice) => Math.round(choice.getBoundingClientRect().top)));
        const described = radios.every((radio) => {
          const description = document.getElementById(radio.getAttribute('aria-describedby'));
          return description?.getAttribute('role') === 'tooltip';
        });
        const title = document.getElementById('pattern-detail-title')?.textContent ?? '';
        help[0]?.focus();
        const tooltip = help[0] && document.getElementById(help[0].getAttribute('aria-controls'));
        const focusHelpVisible = Boolean(tooltip && tooltip.getBoundingClientRect().width > 1);
        help[0]?.click();
        const opened = help[0]?.getAttribute('aria-expanded') === 'true';
        help[0]?.click();
        const closed = help[0]?.getAttribute('aria-expanded') === 'false';
        help[0]?.click();
        help[0]?.blur();
        const blurClosed = help[0]?.parentElement?.parentElement?.hasAttribute('data-open') === false;
        help[0]?.focus();
        help[0]?.click();
        help[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        const escapeClosed = help[0]?.parentElement?.parentElement?.hasAttribute('data-open') === false;
        radios[0]?.focus();
        return {
          decisionBeforeVisual: Boolean(decision && visual && (decision.compareDocumentPosition(visual) & Node.DOCUMENT_POSITION_FOLLOWING)),
          choiceCount: choices.length,
          choiceRows: tops.size,
          nativeRadios: radios.length === 4 && radios.every((radio) => radio.name === radios[0].name),
          accessibleHelp: help.length === 4 && described,
          focusHelpVisible,
          clickHelpToggled: opened && closed,
          blurClosed,
          escapeClosed,
          bodyText: document.getElementById('panel-ui-patterns')?.innerText ?? '',
          usesTechnicalPrimaryName: /ui-pattern\\.|^[a-f0-9]{12,}$/i.test(title),
          horizontalOverflow: detail ? detail.scrollWidth > detail.clientWidth : true
        };
      })()`);
        const hoverTarget = await evaluate(cdp, `(() => {
          document.getElementById('tab-ui-patterns')?.focus();
          const option = document.querySelector('.pattern-decision-option');
          option?.scrollIntoView({ block: 'center' });
          const rect = option?.getBoundingClientRect();
          return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
        })()`);
        if (hoverTarget) {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: hoverTarget.x,
            y: hoverTarget.y,
          });
        }
        const hoverHelpVisible = await evaluate(
          cdp,
          `document.querySelector('.pattern-decision-description')?.getBoundingClientRect().width > 1`,
        );
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 0,
          y: 0,
        });
        await evaluate(
          cdp,
          `document.querySelector('.pattern-decisions input[type="radio"]')?.focus()`,
        );
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'ArrowRight',
          code: 'ArrowRight',
        });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'ArrowRight',
          code: 'ArrowRight',
        });
        const keyboardSelectedNext = await evaluate(
          cdp,
          `document.querySelectorAll('.pattern-decisions input[type="radio"]')[1]?.checked === true`,
        );
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 800,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        const medium = await evaluate(cdp, `(() => {
          const choices = [...document.querySelectorAll('.pattern-decision-option')];
          return {
            rows: new Set(choices.map((choice) => Math.round(choice.getBoundingClientRect().top))).size,
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
          };
        })()`);
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 500,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        const narrow = await evaluate(cdp, `(() => {
          const choices = [...document.querySelectorAll('.pattern-decision-option')];
          return {
            rows: new Set(choices.map((choice) => Math.round(choice.getBoundingClientRect().top))).size,
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
          };
        })()`);
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 1280,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        const semanticVisuals = await evaluate(cdp, `(async () => {
          async function specimen(name) {
            const button = [...document.querySelectorAll('.pattern-item')]
              .find((item) => item.querySelector('.item-title')?.textContent?.trim() === name);
            button?.click();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const detail = document.querySelector('.pattern-detail');
            const image = detail?.querySelector('.pattern-visual.primary img');
            if (!image) return null;
            if (!image.complete) await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            let hash = 2166136261;
            for (const value of pixels) {
              hash ^= value;
              hash = Math.imul(hash, 16777619);
            }
            return {
              hash: hash >>> 0,
              src: image.getAttribute('src'),
              alt: image.getAttribute('alt') ?? '',
              caption: detail.querySelector('.pattern-visual.primary figcaption')?.textContent ?? '',
              bodyText: detail.innerText
            };
          }
          const primary = await specimen('Primary button');
          const destructive = await specimen('Destructive button');
          return { primary, destructive };
        })()`);
        pattern = {
          ...patternInitial,
          bodyText: [
            patternInitial.bodyText,
            semanticVisuals.primary?.bodyText,
            semanticVisuals.destructive?.bodyText,
          ]
            .filter(Boolean)
            .join('\n'),
          hoverHelpVisible,
          keyboardSelectedNext,
          mediumChoiceRows: medium.rows,
          narrowChoiceRows: narrow.rows,
          responsiveNoOverflow: !medium.overflow && !narrow.overflow,
          semanticVisualsDistinct:
            Boolean(semanticVisuals.primary && semanticVisuals.destructive) &&
            semanticVisuals.primary.hash !== semanticVisuals.destructive.hash &&
            semanticVisuals.primary.src !== semanticVisuals.destructive.src,
          primaryVisualLabel:
            /Primary action|filled blue/i.test(
              `${semanticVisuals.primary?.alt ?? ''} ${semanticVisuals.primary?.caption ?? ''}`,
            ),
          destructiveVisualLabel:
            /Destructive trigger and final confirmation/i.test(
              `${semanticVisuals.destructive?.alt ?? ''} ${semanticVisuals.destructive?.caption ?? ''}`,
            ),
          destructiveRolesVisible:
            /Destructive trigger/i.test(
              semanticVisuals.destructive?.bodyText ?? '',
            ) &&
            /Final destructive confirmation/i.test(
              semanticVisuals.destructive?.bodyText ?? '',
            ),
        };
      }

      let audit = null;
      if (requireAudit) {
        await evaluate(cdp, `document.getElementById('tab-audit')?.click()`);
        await waitForBrowserCondition(
          cdp,
          `!document.getElementById('panel-audit')?.hidden`,
        );
        await evaluate(cdp, `document.getElementById('load-audit')?.click()`);
        await waitForBrowserCondition(
          cdp,
          `document.querySelectorAll('.audit-area-tabs [role="tab"]').length === 5`,
          20_000,
        );
        await evaluate(
          cdp,
          `document.getElementById('audit-area-tab-overview')?.click()`,
        );
        await waitForBrowserCondition(
          cdp,
          `document.querySelectorAll('.audit-overview-card').length === 4`,
        );
        const auditOverview = await evaluate(cdp, `(() => {
        const tabs = [...document.querySelectorAll('.audit-area-tabs [role="tab"]')];
        const cards = [...document.querySelectorAll('.audit-overview-card')];
        const tops = new Set(cards.map((card) => Math.round(card.getBoundingClientRect().top)));
        const bodyText = document.getElementById('panel-audit')?.innerText ?? '';
        document.getElementById('audit-area-tab-use-cases')?.click();
        return {
          tabCount: tabs.length,
          overviewCardCount: cards.length,
          overviewRows: tops.size,
          bodyText,
          horizontalOverflow: document.getElementById('panel-audit').scrollWidth > document.getElementById('panel-audit').clientWidth
        };
      })()`);
        await waitForBrowserCondition(
          cdp,
          `document.querySelector('#audit-area-panel-use-cases .audit-use-case-detail')`,
        );
        const auditDetail = await evaluate(cdp, `({
        scoreText: (document.getElementById('panel-audit')?.innerText.match(/Local score [^\\n]+/) ?? [''])[0],
        positiveOutcome: getComputedStyle(document.querySelector('#audit-area-panel-use-cases .outcome-positive') ?? document.documentElement).color,
        negativeOutcome: getComputedStyle(document.querySelector('#audit-area-panel-use-cases .outcome-negative') ?? document.documentElement).color,
        hasPositive: Boolean(document.querySelector('#audit-area-panel-use-cases .outcome-positive')),
        hasNegative: Boolean(document.querySelector('#audit-area-panel-use-cases .outcome-negative')),
        bodyText: document.getElementById('panel-audit')?.innerText ?? ''
      })`);
        audit = {
          ...auditOverview,
          scoreText: auditDetail.scoreText,
          positiveOutcome:
            auditDetail.hasPositive &&
            auditDetail.positiveOutcome !== auditDetail.negativeOutcome,
          negativeOutcome:
            auditDetail.hasNegative &&
            auditDetail.negativeOutcome !== auditDetail.positiveOutcome,
          bodyText: auditDetail.bodyText,
        };
        audit.bodyText = `${auditOverview.bodyText}\n${auditDetail.bodyText}`;
      }
      return {
        ...base,
        bodyText: [base.bodyText, pattern?.bodyText, audit?.bodyText]
          .filter(Boolean)
          .join('\n'),
        rerunHandoff,
        useCaseMaster,
        pattern,
        audit,
      };
    } finally {
      cdp.close();
    }
  } catch (error) {
    throw new ConfigError(
      `cold Chrome verification failed: ${error.message}${stderr ? `\n${stderr}` : ''}`,
    );
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (child.exitCode !== null) resolve();
      else {
        child.once('close', resolve);
        setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2000).unref();
      }
    });
    rmSync(profile, { recursive: true, force: true });
  }
}

function locateChrome() {
  const candidates = [
    process.env.UX_GUARD_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const executable = candidates.find((candidate) => existsSync(candidate));
  if (!executable) {
    throw new ConfigError(
      'Google Chrome or Chromium was not found; set UX_GUARD_CHROME to its executable',
    );
  }
  return executable;
}

function reservePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : null;
      server.close(() => {
        if (port === null) reject(new Error('cannot reserve Chrome debugging port'));
        else resolvePort(port);
      });
    });
  });
}

async function waitForPageTarget(port, url) {
  const expected = new URL(url).origin;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find(
        (target) =>
          target.type === 'page' &&
          target.url.startsWith(expected) &&
          target.webSocketDebuggerUrl,
      );
      if (page) return page;
    } catch {
      // Chrome has not exposed its debugging endpoint yet.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  throw new Error('Chrome did not expose the persistent review page');
}

function cdpClient(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          id += 1;
          const current = id;
          socket.send(JSON.stringify({ id: current, method, params }));
          return new Promise((resolveCall, rejectCall) => {
            pending.set(current, { resolve: resolveCall, reject: rejectCall });
          });
        },
        close() {
          socket.close();
        },
      });
    });
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id || !pending.has(message.id)) return;
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    });
    socket.addEventListener('error', () =>
      reject(new Error('cannot connect to Chrome DevTools')),
    );
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text,
    );
  }
  return result.result.value;
}

async function waitForBrowserCondition(cdp, expression, timeoutMs = 10_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await evaluate(cdp, `Boolean(${expression})`)) return;
    } catch (error) {
      if (!/default execution context|context.*destroyed/i.test(error.message)) {
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`browser condition timed out: ${expression}`);
}
