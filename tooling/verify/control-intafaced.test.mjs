import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseChord } from './cdp-client.mjs';
import {
  MAIN_CDP_PORT,
  assertCheckoutGuard,
  bundleFreshness,
  checkoutSlug,
  deriveCheckoutEndpoints,
  detectCheckout,
} from './checkout-context.mjs';
import { parseCliArgs } from './control-intafaced.mjs';
import { buildFeatureMapData } from './generate-feature-map.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

test('deriveCheckoutEndpoints isolates 10 parallel worktrees with zero CDP or profile collisions', () => {
  const cdpPorts = new Set();
  const servePorts = new Set();
  const profiles = new Set();
  for (let i = 0; i < 10; i += 1) {
    const ep = deriveCheckoutEndpoints(`/tmp/wt-builder-${i}`, { useCheckout: true, home: '/tmp/fake-home' });
    assert.notEqual(ep.cdpPort, MAIN_CDP_PORT);
    assert.ok(ep.cdpPort >= 9300 && ep.cdpPort < 10200, `cdpPort out of range: ${ep.cdpPort}`);
    assert.ok(ep.servePort >= 14701 && ep.servePort < 15600, `servePort out of range: ${ep.servePort}`);
    assert.equal(ep.slug, checkoutSlug(`/tmp/wt-builder-${i}`));
    cdpPorts.add(ep.cdpPort);
    servePorts.add(ep.servePort);
    profiles.add(ep.userDataDir);
  }
  assert.equal(cdpPorts.size, 10);
  assert.equal(servePorts.size, 10);
  assert.equal(profiles.size, 10);
});

test('deriveCheckoutEndpoints uses main port 9222 only when useCheckout is false', () => {
  const ep = deriveCheckoutEndpoints('/tmp/main-repo', { useCheckout: false, home: '/tmp/fake-home' });
  assert.equal(ep.cdpPort, MAIN_CDP_PORT);
  assert.match(ep.userDataDir, /verify-cdp\/main\/profile$/);
});

test('assertCheckoutGuard refuses main-session collision from a worktree without --checkout or --cdp', () => {
  const refused = assertCheckoutGuard({ isWorktree: true, checkoutFlag: false, explicitCdp: null });
  assert.ok(refused && refused.includes('--checkout'));
  assert.equal(assertCheckoutGuard({ isWorktree: true, checkoutFlag: true, explicitCdp: null }), null);
  assert.equal(assertCheckoutGuard({ isWorktree: true, checkoutFlag: false, explicitCdp: 'http://127.0.0.1:9400' }), null);
  assert.equal(assertCheckoutGuard({ isWorktree: false, checkoutFlag: false, explicitCdp: null }), null);
});

test('detectCheckout and bundleFreshness return structured state for repo root', () => {
  const ctx = detectCheckout(REPO_ROOT);
  assert.equal(ctx.hasGit, true);
  const freshness = bundleFreshness(REPO_ROOT);
  assert.equal(typeof freshness.built, 'boolean');
  assert.equal(typeof freshness.fresh, 'boolean');
});

test('parseCliArgs and parseChord handle CDP commands and keyboard chords', () => {
  const parsed = parseCliArgs(['--checkout', '--json', 'aria-click', 'Sign', 'in', '--role', 'button', '--exact']);
  assert.equal(parsed.command, 'aria-click');
  assert.deepEqual(parsed.args, ['Sign', 'in']);
  assert.equal(parsed.flags.checkout, true);
  assert.equal(parsed.flags.json, true);
  assert.equal(parsed.flags.role, 'button');
  assert.equal(parsed.flags.exact, true);

  const chord = parseChord('Meta+Shift+KeyK');
  assert.equal(chord.modifiers, 4 | 8);
  assert.equal(chord.code, 'KeyK');
  assert.equal(chord.key, 'K');

  const enter = parseChord('Enter');
  assert.equal(enter.windowsVirtualKeyCode, 13);
  assert.equal(enter.modifiers, 0);
});

test('living Feature Map covers all beta routes, all launch journeys, and satisfies the 4-H2 contract', () => {
  const data = buildFeatureMapData(REPO_ROOT);
  const featuresDir = path.join(HERE, 'features');
  const coverage = JSON.parse(fs.readFileSync(path.join(featuresDir, 'coverage.json'), 'utf8'));

  assert.equal(coverage.betaRouteCount, data.betaRoutes.length);
  assert.equal(coverage.launchJourneyCount, data.launchJourneys.length);
  assert.ok(coverage.betaRouteCount >= 36, `expected at least 36 beta routes, got ${coverage.betaRouteCount}`);
  assert.ok(coverage.launchJourneyCount >= 72, `expected at least 72 launch journeys, got ${coverage.launchJourneyCount}`);

  const requiredH2s = ['## Sub-features', '## How to get to it (user POV)', '## Driving it with control-intafaced', '## Gotchas'];
  for (const file of coverage.featureFiles) {
    const content = fs.readFileSync(path.join(featuresDir, file), 'utf8');
    let prevIdx = -1;
    for (const h2 of requiredH2s) {
      const idx = content.indexOf(h2);
      assert.ok(idx > prevIdx, `${file} missing or misordered heading: ${h2}`);
      prevIdx = idx;
    }
  }
});
