import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  collectHtmlContractEvidence,
  evaluateBrowserContracts,
  parseBrowserContractEvidence,
} from '../lib/browser-contracts.mjs';
import { parseComponentContracts } from '../lib/component-contracts.mjs';
import { runDoctorAudit } from '../lib/doctor.mjs';
import { comparePrototypeAndProduction } from '../lib/prototype-parity.mjs';
import { analyzeSourceFile, evaluateSourceContracts } from '../lib/source-analysis.mjs';
import { PACKAGE_ROOT, ts } from './helpers.mjs';

const EXAMPLE_ROOT = join(PACKAGE_ROOT, 'examples/event-hub');
const CONTRACTS = parseComponentContracts(
  readFileSync(join(EXAMPLE_ROOT, 'ux-guard/component-contracts.json'), 'utf8'),
);
const WIREFRAME_HTML = readFileSync(join(EXAMPLE_ROOT, 'wireframe/events.html'), 'utf8');

function evalTsx(code, file = 'src/Scenario.tsx') {
  const analysis = analyzeSourceFile(ts, file, code);
  return evaluateSourceContracts(CONTRACTS, { files: [file], controls: analysis.controls });
}

// Scenario 1: Valid dialog-launch button vs navigation button using same registered Button component & variant
test('acceptance 1: distinguishes valid dialog-launch Button from navigating Button of same variant', () => {
  const valid = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Valid = ({ setCreateDialogOpen }) => (
      <header>
        <Button variant="secondary" aria-haspopup="dialog" data-ux-contract="ui.button.dialog-launch" onClick={() => setCreateDialogOpen(true)}>
          Create event
        </Button>
      </header>
    );
  `);
  assert.equal(valid.findings.length, 0);
  assert.equal(valid.compliant.length, 1);

  const invalid = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Invalid = ({ navigate }) => (
      <header>
        <Button variant="secondary" data-ux-contract="ui.button.dialog-launch" onClick={() => navigate('/events/new')}>
          Create event ›
        </Button>
      </header>
    );
  `);
  const codes = new Set(invalid.findings.map((f) => f.code));
  assert.ok(codes.has('prohibited-intent'));
  assert.ok(codes.has('prohibited-nav-chevron'));
  assert.ok(codes.has('nav-must-use-link'));
});

// Scenario 2: Quiet navigation link vs incorrectly button-styled anchor
test('acceptance 2: distinguishes quiet navigation link from button-styled anchor', () => {
  const valid = evalTsx(`
    import { Link } from './ui/Primitives';
    export const Valid = () => (
      <nav data-ux-context="forward-nav">
        <Link variant="quiet" href="/archive" data-ux-contract="ui.link.quiet-nav">Past events ›</Link>
      </nav>
    );
  `);
  assert.equal(valid.findings.length, 0);

  const invalidStatic = evalTsx(`
    import { Link } from './ui/Primitives';
    export const Invalid = () => (
      <nav data-ux-context="forward-nav">
        <Link variant="quiet" href="/archive" className="btn btn-primary" data-ux-contract="ui.link.quiet-nav">Past events</Link>
        <a href="/other" className="button-filled">Escape hatch</a>
      </nav>
    );
  `);
  const staticCodes = new Set(invalidStatic.findings.map((f) => f.code));
  assert.ok(staticCodes.has('prohibited-class'));
  assert.ok(staticCodes.has('button-styled-quiet-link'));
  assert.ok(staticCodes.has('button-styled-anchor-bypass'));

  const invalidBrowser = evaluateBrowserContracts(
    CONTRACTS,
    collectHtmlContractEvidence(
      `<style>.loud{background:#1d4ed8;border:1px solid #1d4ed8;}</style>
       <nav><a href="/archive" class="loud" data-ux-contract="ui.link.quiet-nav">Past events</a></nav>`,
      { route: '/clubs/demo/events' },
    ),
  );
  const browserCodes = new Set(invalidBrowser.findings.map((f) => f.code));
  assert.ok(browserCodes.has('unexpected-filled-background'));
  assert.ok(browserCodes.has('unexpected-button-border'));
});

// Scenario 3: Approved component in intended context vs same component misplaced in unrelated context
test('acceptance 3: distinguishes approved component in intended context from misplaced context', () => {
  const valid = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Valid = ({ openEditDialog }) => (
      <table><tbody><tr data-ux-record="e1" data-ux-context="record"><td>
        <Button variant="subtle" data-ux-contract="ui.button.record-action" onClick={() => openEditDialog('e1')}>Edit event</Button>
      </td></tr></tbody></table>
    );
  `);
  assert.equal(valid.findings.length, 0);

  const misplaced = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Misplaced = ({ openEditDialog }) => (
      <header data-ux-context="page-header">
        <Button variant="subtle" data-ux-contract="ui.button.record-action" onClick={() => openEditDialog('e1')}>Edit event</Button>
      </header>
    );
  `);
  assert.ok(misplaced.findings.some((f) => f.code === 'prohibited-context'));
});

// Scenario 4: Legitimate page-wide operation vs redundant operation already scoped to individual rows
test('acceptance 4: distinguishes legitimate page-wide operation from redundant row-scoped operation', () => {
  const legitimate = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Valid = ({ setCreateDialogOpen, openEditDialog }) => (
      <main>
        <header data-ux-context="page-header">
          <Button variant="primary" data-ux-contract="ui.button.page-management" onClick={() => setCreateDialogOpen(true)}>Export schedule</Button>
        </header>
        <table><tbody><tr data-ux-record="e1"><td>
          <Button variant="subtle" data-ux-contract="ui.button.record-action" onClick={() => openEditDialog('e1')}>Edit event</Button>
        </td></tr></tbody></table>
      </main>
    );
  `);
  assert.equal(legitimate.findings.length, 0);

  const redundant = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Redundant = ({ openEditDialog }) => (
      <main>
        <header data-ux-context="page-header">
          <Button variant="primary" data-ux-contract="ui.button.page-management" onClick={() => openEditDialog('all')}>Edit event</Button>
        </header>
        <table><tbody><tr data-ux-record="e1"><td>
          <Button variant="subtle" data-ux-contract="ui.button.record-action" onClick={() => openEditDialog('e1')}>Edit event</Button>
        </td></tr></tbody></table>
      </main>
    );
  `);
  assert.ok(redundant.findings.some((f) => f.code === 'redundant-page-row-action'));
});

// Scenario 5: Valid responsive arrangement vs one that overflows or mixes unrelated navigation groups
test('acceptance 5: distinguishes valid responsive arrangement from overflow or mixed navigation groups', () => {
  const validEvidence = collectHtmlContractEvidence(WIREFRAME_HTML, {
    route: '/clubs/demo/events',
    viewport: { width: 1280, height: 800 },
    behavioral: {
      'create-event': {
        authorized: true, safeFixture: true, action: 'click',
        dialogOpened: true, navigated: false, urlBefore: '/clubs/demo/events', urlAfter: '/clubs/demo/events',
      },
    },
  });
  const validEval = evaluateBrowserContracts(CONTRACTS, validEvidence);
  assert.equal(validEval.findings.length, 0);

  const brokenMobile = collectHtmlContractEvidence(
    `<nav data-ux-group="nav-one" data-ux-context="return-nav" data-ux-rect="8,8,420,40">
       <a href="/club" data-ux-id="back" data-ux-intent="return-navigation" data-ux-rect="8,8,120,36">Back</a>
       <a href="/archive" data-ux-id="fwd" data-ux-intent="forward-navigation" data-ux-rect="310,8,140,36">Archive ›</a>
     </nav>`,
    { route: '/clubs/demo/events', viewport: { width: 375, height: 667 }, documentScrollWidth: 450 },
  );
  const brokenEval = evaluateBrowserContracts(CONTRACTS, brokenMobile);
  const codes = new Set(brokenEval.findings.map((f) => f.code));
  assert.ok(codes.has('responsive-horizontal-overflow'));
  assert.ok(codes.has('control-clipped-outside-viewport'));
  assert.ok(codes.has('return-nav-mixed-with-forward-nav'));
});

// Scenario 6: Approved component variant vs prohibited or unknown variant
test('acceptance 6: distinguishes approved component variant from prohibited or unknown variant', () => {
  const approved = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Ok = ({ setCreateDialogOpen }) => (
      <header><Button variant="outline" data-ux-contract="ui.button.dialog-launch" onClick={() => setCreateDialogOpen(true)}>Create</Button></header>
    );
  `);
  assert.equal(approved.findings.length, 0);

  const badVariants = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Bad = ({ setCreateDialogOpen }) => (
      <header>
        <Button variant="danger" data-ux-contract="ui.button.dialog-launch" onClick={() => setCreateDialogOpen(true)}>Prohibited</Button>
        <Button variant="sparkle" data-ux-contract="ui.button.dialog-launch" onClick={() => setCreateDialogOpen(true)}>Unknown</Button>
      </header>
    );
  `);
  const codes = new Set(badVariants.findings.map((f) => f.code));
  assert.ok(codes.has('prohibited-variant'));
  assert.ok(codes.has('unapproved-variant'));
});

// Scenario 7: Proven compliant implementation vs one that could not be evaluated
test('acceptance 7: distinguishes proven compliant implementation from unevaluable dynamic implementation', () => {
  const proven = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Proven = ({ openDialog }) => (
      <header><Button variant="secondary" data-ux-contract="ui.button.dialog-launch" onClick={() => openDialog('create')}>Create</Button></header>
    );
  `);
  assert.equal(proven.findings.length, 0);
  assert.equal(proven.unresolved.length, 0);
  assert.equal(proven.compliant.length, 1);

  const unevaluable = evalTsx(`
    import { Button } from './ui/Primitives';
    export const Unevaluable = ({ variantFromProps, handlerFromProps }) => (
      <header><Button variant={variantFromProps} data-ux-contract="ui.button.dialog-launch" onClick={handlerFromProps}>Create</Button></header>
    );
  `);
  assert.equal(unevaluable.findings.length, 0);
  assert.equal(unevaluable.compliant.length, 0);
  assert.equal(unevaluable.unresolved.length, 2);
});

// Scenario 8: Correctly configured and executed audit vs inactive or empty audit
test('acceptance 8: distinguishes active executed reference audit from inactive or empty audit', () => {
  const healthy = runDoctorAudit({ root: EXAMPLE_ROOT, strict: true });
  assert.equal(healthy.exitCode, 0);
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.emptyAudit, false);
  assert.equal(healthy.zeroMatchChecks.length, 0);

  // Empty source root & no browser evidence => fails closed under strict mode
  const empty = runDoctorAudit({
    root: EXAMPLE_ROOT,
    contractsPath: 'ux-guard/component-contracts.json',
    sourceRoots: ['ux-guard'],
    browserEvidencePaths: [],
    strict: true,
  });
  assert.equal(empty.exitCode, 1);
  assert.equal(empty.emptyAudit, true);
});

// Scenario 9: Offline replay; the opt-in browser suite also breaks the rendered controls.
test('acceptance 9: replays nonempty Chromium prototype and production evidence offline', () => {
  const load = (side) => parseBrowserContractEvidence(
    readFileSync(join(EXAMPLE_ROOT, `ux-guard/evidence/${side}-browser.json`), 'utf8'),
  );
  const prototypeEvidence = load('prototype');
  const productionEvidence = load('production');
  for (const { screens } of [prototypeEvidence, productionEvidence]) {
    assert.deepEqual(screens.map((s) => s.viewport.width), [1280, 375]);
    for (const screen of screens) {
      assert.equal(screen.landmarks.longLists.find((l) => l.kind === 'table').itemCount, 8);
      const create = screen.controls.find((c) => c.id === 'create-event');
      assert.equal(create.visible, true);
      assert.notEqual(create.rect.synthetic, true);
      assert.equal(create.behavioral.dialogOpened, true);
      assert.equal(create.behavioral.navigated, false);
    }
  }
  const parity = comparePrototypeAndProduction({
    contracts: CONTRACTS,
    prototypeEvidence,
    productionEvidence,
  });
  assert.equal(parity.status, 'parity');
  assert.equal(parity.matchedScreens.length, 2);
});
