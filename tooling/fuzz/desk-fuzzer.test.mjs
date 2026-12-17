import assert from 'node:assert/strict';
import test from 'node:test';
import { bombadilCookie, describeAction, parseFuzzArgs, planSegments, summarizeTrace } from './desk-fuzzer.mjs';
import { BAD_VALUE_SOURCE, DESK_PROPERTIES, renderBombadilSpec, violationDedupKey } from './desk-invariants.mjs';
import { BOMBADIL_VERSION, bombadilAsset } from './install-bombadil.mjs';
import { planFuzzIssues, reportViolations } from './report-fuzz-issues.mjs';

// Catches: the spec drifting from the desk invariants, losing Bombadil's own browser properties, or exporting the
// unfiltered clicks that sign the fuzzed person out. (That the spec loads in Bombadil and each property fires is the
// nightly's `--self-check` step, run by the real binary.)
test('renderBombadilSpec exports every desk property, the Bombadil defaults and only the filtered clicks', () => {
  const spec = renderBombadilSpec();
  for (const name of DESK_PROPERTIES) assert.match(spec, new RegExp(`export const ${name} = always`));
  assert.match(
    spec,
    /export \{ noUncaughtExceptions, noUnhandledPromiseRejections, noHttpErrorCodes, noConsoleErrors \} from "@antithesishq\/bombadil\/browser\/defaults\/properties"/,
  );
  assert.match(spec, /clicks\.filter\(\(action\) => !sessionEnding\(action\)\)/);
  assert.doesNotMatch(spec, /export \{[^}]*\bclicks\b/);
  assert.ok(spec.includes(JSON.stringify(BAD_VALUE_SOURCE)));
});

// Catches: a desk price drawn as NaN/undefined/Infinity passing the property, or a clean price failing it.
test('the bad-value pattern the spec checks flags broken prices and passes real ones', () => {
  const bad = new RegExp(BAD_VALUE_SOURCE);
  for (const text of ['Mark NaN USDC', 'Price: undefined', 'PnL -Infinity%', '[object Object]', '€NaN']) assert.ok(bad.test(text), text);
  for (const text of ['Mark 98,420.50 USDC', 'Undefined order type', 'Nancy', 'Available 1,250.00']) assert.ok(!bad.test(text), text);
});

// Catches: an unpinned or mis-pinned Bombadil, or a missing binary for the runner's platform.
test('the pinned Bombadil is one release with a sha256 per platform', () => {
  assert.equal(BOMBADIL_VERSION, '0.8.1');
  const linux = bombadilAsset('linux', 'x64');
  assert.equal(linux.url, 'https://github.com/antithesishq/bombadil/releases/download/v0.8.1/bombadil-x86_64-linux');
  assert.match(linux.sha256, /^[0-9a-f]{64}$/);
  assert.throws(() => bombadilAsset('win32', 'x64'), /no binary/);
});

// Catches: a run whose minutes are not all spent, or CLI flags that fail to parse.
test('planSegments cuts the minutes into segments and parseFuzzArgs reads the flags', () => {
  const segs = planSegments(12, 5);
  assert.deepEqual(
    segs.map((s) => s.minutes),
    [5, 5, 2],
  );
  assert.equal(new Set(segs.map((s) => s.route)).size, 3);
  const opts = parseFuzzArgs(['--minutes', '30', '--segment-minutes', '10', '--url', 'http://127.0.0.1:3210']);
  assert.equal(opts.minutes, 30);
  assert.equal(opts.segmentMinutes, 10);
  assert.equal(opts.url, 'http://127.0.0.1:3210');
  assert.throws(() => parseFuzzArgs(['--steps', '5']), /Unknown option/);
  assert.throws(() => parseFuzzArgs(['--minutes', '0']), /positive/);
});

// Catches: a session cookie handed to Bombadil in a form its --cookie refuses (SameSite, Expires) or without its scope.
test('bombadilCookie writes the Set-Cookie attributes Bombadil reads', () => {
  assert.equal(
    bombadilCookie({ name: 'sid', value: 'v', domain: '127.0.0.1', path: '/', secure: false, httpOnly: true, sameSite: 'Lax', expires: 1 }),
    'sid=v; Domain=127.0.0.1; Path=/; HttpOnly',
  );
});

// Catches: Bombadil minutes or violations miscounted from a trace (bombadil trace --json), or a violation without the
// actions that led to it.
test('summarizeTrace counts minutes, actions and violations from Bombadil trace states', () => {
  const state = (index, seconds, action, violations = []) => ({
    index,
    metadata: {
      timestamp: 1_000_000_000 + seconds * 1e6,
      action,
      state: { url: 'http://127.0.0.1:3210/trade/spot/BTC-USDT' },
      snapshots: [{ name: 'signedInShell', value: index > 0 }],
      violations,
    },
  });
  const violation = {
    name: 'no_nan_or_undefined_prices',
    violation: { Always: { violation: { False: { condition: '() => ok', snapshots: [{ name: 'bodyText', value: 'Mark NaN' }] } } } },
  };
  const s = summarizeTrace(
    [
      state(0, 0, null),
      state(1, 60, { Click: { fingerprint: { tag: 'button', text_content: 'Buy BTC' }, point: { x: 1, y: 2 } } }),
      state(2, 150, 'Reload', [violation]),
    ],
    { segment: 1, viewport: { width: 390, height: 844 } },
  );
  assert.equal(s.minutes, 2.5);
  assert.equal(s.actions, 2);
  assert.equal(s.signedInStates, 2);
  assert.deepEqual(s.routes, ['/trade/spot/BTC-USDT']);
  assert.equal(s.violations.length, 1);
  assert.equal(s.violations[0].dedupKey, 'no_nan_or_undefined_prices:/trade/spot/BTC-USDT:390x844');
  assert.match(s.violations[0].invariants[0].detail, /bodyText = "Mark NaN"/);
  assert.deepEqual(
    s.violations[0].minimalTrace.map((t) => t.action),
    ['(start)', 'Click <button> "Buy BTC"', 'Reload'],
  );
  assert.equal(describeAction({ TypeText: { text: 'abc' } }), 'TypeText "abc"');
});

// Catches: the nightly reporter filing duplicate GitHub bug issues for the same route/viewport/property violation.
test('planFuzzIssues deduplicates repeated violations and skips violations already tracked by open bug issues', () => {
  const v1 = {
    segment: 0,
    step: 14,
    url: 'http://127.0.0.1:3210/trade/futures',
    viewport: '390x844',
    action: 'TypeText "NaN"',
    invariants: [{ invariant: 'no_horizontal_overflow', detail: 'overflowPx = 30' }],
    minimalTrace: [{ step: 14, viewport: '390x844', url: '/trade/futures', action: 'TypeText "NaN"' }],
  };
  const v2 = { ...v1, step: 29 };
  const key = violationDedupKey(v1);
  assert.equal(key, 'no_horizontal_overflow:/trade/futures:390x844');

  const firstPass = planFuzzIssues({ violations: [v1, v2] }, []);
  assert.equal(firstPass.length, 1);
  assert.equal(firstPass[0].key, key);
  assert.match(firstPass[0].body, /pnpm fuzz:desk --minutes 5/);

  const secondPass = planFuzzIssues({ violations: [v1, v2] }, [firstPass[0].body]);
  assert.equal(secondPass.length, 0);
});

// Catches: a verify-screens night filing no issue for a failed screen, one for a passing screen, or the same failed screen
// again on the next night (its key must survive the open-issue scan, which stops at a space).
test('planFuzzIssues files one issue per failed verify-screens screen and none again for the same failure', () => {
  const report = {
    viewport: '390x844',
    screens: [
      { id: 'money', sampleUrl: '/money', signedIn: true, landedUrl: '/money', passed: true, violations: [], screenshot: 'x' },
      {
        id: 'home',
        sampleUrl: '/home',
        signedIn: true,
        landedUrl: '/home',
        passed: false,
        screenshot: '/tmp/.verify/proofs/screens/390x844/home.png',
        violations: [
          'api call failed: POST /api/identity/trpc/auth.refresh -> 503',
          'api call failed: GET /api/bank/trpc/x -> 502',
          'signed-out state shown to a signed-in person: "Sign in to continue"',
        ],
      },
    ],
  };
  const violations = reportViolations(report);
  assert.equal(violations.length, 1);
  const first = planFuzzIssues(report, []);
  assert.equal(first.length, 1);
  assert.equal(first[0].key, 'screen:home:390x844:api-call-failed+signed-out-state-shown-to-a-signed-in-person');
  assert.match(first[0].title, /home unhealthy on the real stack \(390x844\)/);
  assert.match(first[0].body, /--viewport 390x844 verify-screens --filter home/);
  assert.match(first[0].body, /screens\/390x844\/home\.png in the run's nightly-screens-report artifact/);
  assert.equal(planFuzzIssues(report, [first[0].body]).length, 0);
});
