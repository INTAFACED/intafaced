#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { availableParallelism } from 'node:os';

const ROOT = process.cwd();

export const GATES = [
  {
    id: 'tooling-tests',
    script: 'tooling/scripts/tooling-tests.mjs',
    doctrine: 'merge condition (2026-10-13); every tooling test on every PR (owner decision 2026-10-31)',
    why:
      'the unit tests of the tools that decide what may merge and of the local test stack: every tooling/scripts/*.test.mjs, ' +
      'including gate-files (which files need the CI review), gate-gh (a 403 or 429 stops) and ' +
      'local-test-stack. Until 2026-10-31 only two of 28 ran here, so a stack change could land with its own tests red. ' +
      'This entry is the only thing running those tests locally, and deleting it has to be a visible act. About three minutes on CI, four files at once.',
  },
  {
    id: 'truth-check',
    script: 'tooling/scripts/truth-check.mjs',
    doctrine: 'agent map honesty',
    why:
      'the agent entry files (AGENTS.md, CLAUDE.md, CONTRIBUTING.md, README.md) must not teach a retired rule (self-merge, forced ' +
      'worktree removal, the Vue front end) and their links must resolve. It only ran in .githooks/pre-push, which a cloud push ' +
      'never runs, so a stale rule could reach main unchecked. It reads only those entry files, so it cannot block product work.',
  },
  {
    id: 'dead-code',
    script: 'tooling/ci/dead-code.mjs',
    doctrine: 'delete dead code an agent would copy (project-state#2848)',
    why:
      'knip lists every file no entry reaches and every export no other file imports, in every workspace; a change that ' +
      "adds one to tooling/ci/dead-code-baseline.json's list fails and is named. Replaced the reachability scan, which " +
      'matched import basenames over services/ and packages/ only, and the journey-helpers check, which covered one ' +
      'folder. Also holds the protected keep-list: a deleted keeper fails.',
  },
  {
    id: 'brand',
    script: 'tooling/ci/brand-scan.mjs',
    doctrine: '§0.7',
    why:
      'a partner or model-vendor name in user-facing copy. D26-P2-14: also walks discovered project roots ' +
      '(incl. `.vue`) and Java `src/main/resources`, so partner names cannot hide in a shell or resource catalogue.',
  },
  {
    id: 'fabricated-money',
    script: 'tooling/ci/fabricated-money-scan.mjs',
    doctrine: 'AGENTS.md floor 8 — no fabricated balances, prices, P&L or increments on customer surfaces (#4571)',
    why:
      'refuses unlabelled literal money values in rendered JSX markup and data fixtures, production imports of test ' +
      'fixtures or mocks, invented increment defaults (tickSize, lotSize, etc.) and money-times-money JSX arithmetic ' +
      'across apps/customer/src and apps/invitation/src. Labelled TEST/DEMO preview surfaces are allowed only while ' +
      'their visible TEST/DEMO markup stays present; refuses when either surface is missing or empty.',
  },
  {
    id: 'venue-offers',
    script: 'tooling/ci/venue-offer-scan.mjs',
    doctrine: 'AGENTS.md floor 8, honest product: no control a real venue refuses partway through (#13125)',
    why:
      'every intent kind a real venue adapter refuses before signing (its NOT_OFFERED) that a customer screen sends: the ' +
      "screen must check the venue's descriptor (or the feature's own venue read) before offering the control, or say " +
      '"not offered". The journeys run on the simulator, which builds every kind, so only this catches a control the ' +
      'beta refuses partway through. Names the screen, the kind and the fix.',
  },
  {
    id: 'custody',
    script: 'tooling/ci/custody-scan.mjs',
    doctrine: '§16.10',
    why: 'a Protocol Plane service importing a ledger write recipe or a contract with platform withdrawal power; also fails if the deleted vendor/ Java exchange and wallet tree returns',
  },
  {
    id: 's2s',
    script: 'tooling/ci/s2s-scan.mjs',
    doctrine: 'service-to-service auth',
    why:
      'every service signs its calls with the one shared internal secret, so any service can pose as any other. ' +
      'Services are moving to per-service keys; this holds hand-signed calls (serviceAuthHeaders*) and ctx.service ' +
      'name comparisons to a per-file baseline that may only shrink, so the move cannot be undone one file at a time.',
  },
  {
    id: 'secrets',
    script: 'tooling/ci/secret-scan.mjs',
    doctrine: '§16',
    why: 'a committed credential is invisible in review — it reads as a config line',
  },
  {
    id: 'test-db',
    script: 'tooling/ci/test-db-scan.mjs',
    doctrine: 'test isolation',
    why: 'a suite pointed at the shared database is how someone else’s main goes red',
  },
  {
    id: 'conflict-keys',
    script: 'tooling/ci/conflict-keys.mjs',
    doctrine: 'a lost insert race returns the row that won (project-state#3052)',
    why:
      'an INSERT … ON CONFLICT (<columns>) absorbs a clash only on the key those columns name; when its table has another ' +
      'unique key, two inserts at once make the loser raise 23505 (svc-academy #8378, svc-pay #8526). Reads every ' +
      "service's and Rust crate's unique keys from its migrations and fails a new insert that leaves one unabsorbed; the inserts on main " +
      'when it landed are listed with their verdicts in tooling/ci/conflict-keys-baseline.json, which only shrinks. Under a second, no network.',
  },
  {
    id: 'baseline-money',
    script: 'tooling/ci/baseline-money.mjs',
    doctrine: "the journeys baseline's money flags are the money rule's (project-state#3690)",
    why:
      'the money rule is computed from journeys.json, slices.json and the package manifests, the baseline stores its ' +
      'result per step, and a change to the inputs merged green without touching it: #9539 gave apps/admin a dev ' +
      'dependency on the ledger client, 33 entries went stale on main, and the merge seal stopped every PR whose run ' +
      'reached one. A journeys run sees only the steps it runs; this reads every entry, with no run, in under a second. ' +
      'It also fails a regression entry on a money step. `--write` sets each stale flag to the rule’s value.',
  },
  {
    id: 'published-routes',
    script: 'tooling/ci/published-routes.mjs',
    doctrine: 'the developer portal publishes every route svc-trade serves',
    why:
      "the customer app's served-routes.generated.ts must be the /api/v1 routes svc-trade registers, with their access " +
      'and scopes, as `node tooling/ci/published-routes.mjs --write` generates it; it fails only when that file is stale. ' +
      'It replaced a list kept by hand in two more files, which cost a correct route change its push seven times.',
  },
  {
    id: 'killswitch',
    script: 'tooling/ci/killswitch-reachability.mjs',
    doctrine: '§14.6',
    why: 'every route killable, enforced at the door, failing closed',
  },
  {
    id: 'screening-content',
    script: 'tooling/ci/screening-content-scan.mjs',
    doctrine: '§24 Lane A / Class X',
    why:
      'sanctions list CONTENT is counsel + Nitro human (Class X). The screening mechanism ships empty; a populated ' +
      'default in source, env examples, or compose would invent a legal control nobody signed. Unit tests already say ' +
      '"ships empty" — this gate re-derives it on every verify so list content cannot land as a helpful default.',
  },
  {
    id: 'migrations',
    script: 'tooling/ci/migration-check.mjs',
    doctrine: '§14',
    why: 'every migration reversible, destructive statements declared',
  },
  {
    id: 'cross-package-reads',
    script: 'tooling/ci/cross-package-reads.mjs',
    doctrine: 'CI redesign 2026-10-19 (MAINRED3)',
    why:
      'affected-test selection follows the workspace graph, and a test that reads another package’s files without ' +
      'declaring it is invisible to that graph: change the other package and the test is not selected. MAINRED3 was ' +
      'exactly that — a svc-trade change broke an apps/customer test that reads svc-trade. Every cross-package read must ' +
      'be declared in tooling/ci/test-read-edges.json. The same reads are hidden from turbo’s cache key, so it also fails when ' +
      'turbo.json’s generated <package>#typecheck / #build inputs miss one: a cached pass must never replay after a read package changed.',
  },
  {
    id: 'boundary',
    script: 'tooling/ci/boundary-scan.mjs',
    doctrine: 'architecture refactor W7 (2026-10-19)',
    why:
      'services never reach into each other and money moves only through the ledger. Fails on an @intafaced/svc-* dependency ' +
      'or a workspace dependency cycle, an import or disk read that climbs into another service, SQL against another ' +
      'service’s schema (any tag, string or .unsafe), a ledger entry, hand-built LedgerClient or /trpc/post outside ' +
      'ledger-client and svc-ledger, a balance-like column (also via ADD COLUMN or a drizzle schema), and a randomUUID, ' +
      'Date.now or Math.random idempotency key (also through a variable or on the next line), and a Vue-family dependency ' +
      '(vue, vuex, nuxt, @vue/*, @nuxt/*, vue-*) in any package.json, since the front end is React (AGENTS.md). Its old duplicate ratchet ' +
      '(local scales, result?.data unwraps, padEnd parsers, timeout-less fetch) is held by lint-ratchet below. Exceptions ' +
      'are named with a reason in tooling/ci/boundary-allow.json.',
  },
  {
    id: 'skip-honesty',
    script: 'tooling/ci/skip-honesty-scan.mjs',
    doctrine: '§14',
    why:
      'a test file that decides whether to run using a connection it opened itself can skip on CI ' +
      'without honouring REQUIRE_POSTGRES. Six money and identity suites had each copied such a probe, ' +
      'so a database hiccup skipped them silently and the build went green. All six money/identity ' +
      'private probes are gone; PRIVATE_PROBE is empty. Remaining unreported debt is svc-protocol ' +
      'UNJOURNALLED (held under the former Protocol Plane lock; journalling it is open agent work). The scan prints those and fails if an entry goes stale.',
  },
  {
    id: 'money-skip-honesty',
    script: 'tooling/ci/money-skip-honesty-scan.mjs',
    doctrine: '§14 / D26-P2-13',
    why:
      'skip-honesty forbids new private probes repo-wide; money still needed a sealed inventory so a new ' +
      'conditional skip (or hard it.skip) under ledger/trade/pay/bank/p2p/matching/token/market/ws cannot ' +
      'grow silently and look like coverage. tooling/ci/money-skip-inventory.mjs is the register — every ' +
      'money-path skip is listed with a kind, or deleted. The list ratchets both ways. No private-probe ' +
      'money rows remain; the pay EVM live rail is infra-journalled and still listed until CI runs a chain.',
  },
  {
    id: 'compose-secret-parity',
    script: 'tooling/ci/compose-secret-parity.mjs',
    doctrine: '§14',
    why:
      'every secret a service refuses to boot without must actually be passed to its container. ' +
      'This class has bitten twice: svc-ledger crash-looped on JWT_ACCESS_SECRET (#431) and svc-academy was ' +
      'never created at all (#442). It is silent in BOTH directions — a running container keeps the environment ' +
      'it started with, and a container nobody started writes no logs. Run against the commit before #431, this ' +
      'gate reproduces that bug and emits the exact fix that was applied.',
  },
  {
    id: 'service-tracing',
    script: 'tooling/ci/service-tracing.mjs',
    doctrine: '§14',
    why:
      'every service a compose file runs starts tracing: a Node entry calls startTelemetry and registerProcessHooks, ' +
      'a Java service loads the OpenTelemetry agent. svc-mining-pool ran with no tracer, ' +
      'and only a report-only script ever said so.',
  },
  {
    id: 'secret-scan-mutation',
    script: 'tooling/ci/secret-scan.mutation.mjs',
    doctrine: '§14',
    why:
      'the mutation proof for secret-scan, and it belongs beside it rather than in a doc nobody re-runs. ' +
      'A scanner that passes is indistinguishable from a scanner that is switched off — `process.exit(0)` on line 1 ' +
      'prints the same green tick. This is what tells the two apart: 13 planted credentials must be caught and ' +
      '15 credential-shaped-but-correct fixtures must NOT fire.',
  },
  {
    id: 'money-property-mutation',
    script: 'tooling/ci/money-property.mutation.mjs',
    doctrine: '§4.2',
    why:
      'the mutation proof for the money property suite, by the same argument as secret-scan-mutation one layer ' +
      'down. Property tests are unusually good at looking rigorous while asserting little: `floor <= half-up <= ceil` ' +
      'reads like a claim about rounding and is satisfied by an implementation that ignores its rounding argument. ' +
      'Measured, not assumed — the first version of money.property.test.ts caught 3 of these 6 mutants, and a ' +
      'mulBps that ignores the caller, a parseAmount that truncates over-precision, and a proRata that pays the ' +
      'SMALLEST remainders all survived eighteen green properties. 6 planted defects, all must die.',
  },
  {
    id: 'suites-wired',
    script: 'tooling/ci/suites-wired.mjs',
    doctrine: 'a test no workflow runs protects nothing (project-state#4687, the test-not-wired class)',
    why:
      "every Playwright suite (*.pw.*) must be one a workflow's `playwright test --config` line runs, matched by that config's " +
      "own testDir and testMatch; a new one no workflow runs fails, named, and tooling/ci/suites-wired-baseline.json's list " +
      'of the ones that ran nowhere only shrinks. Buy, Convert, Account, More, Notifications and Coin harnesses each rotted ' +
      'while run by hand (intafaced#13710, #14157, #12178, #11952, #6467). Under a second.',
  },
  {
    id: 'no-visible-test-ui',
    script: 'tooling/ci/no-visible-test-ui.mjs',
    doctrine: 'zero visible "TEST" anywhere in customer UI (project-state decision PR #4930, project-state decision PR #4936)',
    why:
      'refuses customer-visible "TEST" text, tags, badges, pills, banners, prefixes and copy across apps/customer/src and ' +
      'packages/ui/src/app/components/{shell,sheet}.tsx while preserving hidden data-money-mode="test", VITE_MONEY, ' +
      'isTestBuild(), and all backend/env real-money isolation checks. Refuses an empty tree.',
  },
  {
    id: 'app-values',
    script: 'tooling/ci/app-values.mjs',
    doctrine: 'the APP design system: every value from its tokens (intafaced#15046)',
    why:
      'the everyday screens (Home, Money, Account, the coin page, Move money, receipts) take every colour, font size, ' +
      'height, radius, shadow and duration from the APP tokens (packages/ui/src/app/app.css) or a lit role, and lime only on ' +
      'the lime key, the chosen tab or chip, and gains. Judges whole files: the APP system, its built screens and every ' +
      'Customer file that imports @intafaced/ui/app, with the stylesheets it imports. Its tests plant a #A6D94E and a ' +
      'font-size: 14px. Since the audit of 13 Dec (project-state#4760) it also holds a backlog that only falls, counted at ' +
      "main's merge base: spacing, weight and Tailwind sizes in the APP system and raw values in every file its screens import, " +
      'files built from both systems, .app-* parts restyled outside packages/ui, stylesheets nothing imports, CSS in ' +
      'index.html and var(--if-*)/var(--color-*) reads; its tests plant one of each. About fifteen seconds.',
  },
  {
    id: 'lint-ratchet',
    script: 'tooling/ci/lint-ratchet.mjs',
    doctrine: 'one linter, as a count that can only fall',
    why:
      "lints the files a change touches at the merge base and at the head with MAIN's .oxlintrc.json and garden plugin, " +
      "and fails when a rule's count rises, printing each finding's line and fix. No baseline file: main is the baseline, so " +
      'a moved function does not fail. The rules shown to fail honest code only print, each with its reason ' +
      '(tooling/lint/ratchet.json). A few seconds.',
  },
];

function manifestCheck() {
  const problems = [];
  for (const gate of GATES) {
    if (!existsSync(join(ROOT, gate.script))) problems.push(`gate "${gate.id}" points at ${gate.script}, which does not exist.`);
  }

  const workflow = join(ROOT, '.github', 'workflows', 'ci.yml');
  if (existsSync(workflow)) {
    const ci = readFileSync(workflow, 'utf8');
    if (!/pnpm\s+gates\b/.test(ci)) {
      problems.push(
        '.github/workflows/ci.yml no longer runs `pnpm gates`.\n' +
          '      CI and verify are drifting apart again — that is how someone runs verify green and lands red.\n' +
          '      Put the `pnpm gates` step back, rather than re-listing individual scans as steps.',
      );
    }
    if (/--without-tooling-tests\b/.test(ci) && !/tooling\/scripts\/tooling-tests\.mjs\s+--shard\b/.test(ci)) {
      problems.push(
        '.github/workflows/ci.yml skips tooling-tests in `pnpm gates` without running `tooling/scripts/tooling-tests.mjs --shard`.\n' +
          '      Every tooling test must still run on every PR.',
      );
    }
  }

  return problems;
}

export const TOOLING_TEST_PATHS = ['tooling/', '.github/'];

export function gatesToRun(gates, changed) {
  if (changed === null) return gates;
  const reachesTooling = changed.some((p) => TOOLING_TEST_PATHS.some((prefix) => p.startsWith(prefix)));
  return reachesTooling ? gates : gates.filter((g) => g.id !== 'tooling-tests');
}

export function changedSinceMain(cwd = ROOT, base = 'origin/main') {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const mergeBase = git('merge-base', 'HEAD', base).trim();
    const tracked = git('diff', '--name-only', '--no-renames', mergeBase);
    const untracked = git('ls-files', '--others', '--exclude-standard');
    return [...new Set((tracked + '\n' + untracked).split('\n').filter(Boolean))].sort();
  } catch {
    return null;
  }
}

export function gateAnnotation(gate) {
  const esc = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  return `::error title=${esc(gate.id).replaceAll(':', '%3A').replaceAll(',', '%2C')}::Doctrine gate ${esc(gate.id)} failed: ${esc(gate.doctrine)}`;
}

export const GATES_FIRST = new Set(['tooling-tests']);
export const GATES_LAST = new Set(['money-property-mutation']);
export const UNCHANGED_META_GATES = new Set(['secret-scan-mutation', 'money-property-mutation']);
/** External: How many of the other gates run at once: the runner's cores, at most 4 (GitHub's ubuntu-24.04 runner has 4). */
export const GATES_AT_ONCE = Math.max(1, Math.min(4, availableParallelism()));

export async function runGates(gates, run = runGate, atOnce = GATES_AT_ONCE) {
  const results = Array.from({ length: gates.length });
  const at = (pick) => gates.flatMap((g, i) => (pick(g) ? [i] : []));
  const queue = (list) => async () => {
    while (list.length) {
      const i = list.shift();
      results[i] = await run(gates[i]);
    }
  };
  const middle = queue(at((g) => !GATES_FIRST.has(g.id) && !GATES_LAST.has(g.id)));
  await queue(at((g) => GATES_FIRST.has(g.id)))();
  await Promise.all(Array.from({ length: atOnce }, middle));
  await queue(at((g) => GATES_LAST.has(g.id)))();
  return results;
}

export const GATE_OUTPUT_MAX = 64 * 1024 * 1024;

const RUN_AS_SCRIPT = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (RUN_AS_SCRIPT) await main();

export function runGate(gate) {
  const started = process.hrtime.bigint();
  return new Promise((done) => {
    execFile(
      process.execPath,
      [join(ROOT, gate.script), ...(gate.args ?? [])],
      { encoding: 'utf8', cwd: ROOT, maxBuffer: GATE_OUTPUT_MAX },
      (err, stdout, stderr) => {
        if (!err && stderr) process.stderr.write(stderr);
        done({
          ok: !err,
          output: err ? (stdout ?? '') + (stderr ?? '') : stdout,
          ms: Number((process.hrtime.bigint() - started) / 1000000n),
        });
      },
    );
  });
}

async function main() {
  const changedOnly = process.argv.includes('--changed');
  const withoutTooling = process.argv.includes('--without-tooling-tests');
  const skipUnchangedMeta = process.argv.includes('--skip-unchanged-meta');
  const baseAt = process.argv.indexOf('--base');
  const base = baseAt > 0 ? process.argv[baseAt + 1] : 'origin/main';
  const changed = changedOnly ? changedSinceMain(ROOT, base) : null;
  const gates = gatesToRun(GATES, changed)
    .filter((g) => !(withoutTooling && g.id === 'tooling-tests'))
    .filter((g) => !(skipUnchangedMeta && UNCHANGED_META_GATES.has(g.id)));

  if (process.argv.includes('--list')) {
    for (const gate of gates) console.log(gate.id);
    process.exit(0);
  }

  const manifestProblems = manifestCheck();
  if (manifestProblems.length > 0) {
    console.error('\n✖ GATE MANIFEST BROKEN\n');
    for (const p of manifestProblems) console.error(`  · ${p}\n`);
    process.exit(1);
  }

  console.log(`\n══ DOCTRINE GATES (${gates.length}) ══\n`);
  if (changedOnly && changed === null) console.log(`  --changed: the diff against ${base} is unreadable, so every gate runs\n`);
  else if (withoutTooling) console.log('  --without-tooling-tests: tooling tests run in their own sharded job\n');
  else if (gates.length < GATES.length)
    console.log('  --changed: nothing under tooling/ or .github/ changed, so the tooling tests are left to CI\n');

  const failed = [];
  const advisoryNoise = [];
  const started = Date.now();

  const results = await runGates(gates);

  for (const [i, gate] of gates.entries()) {
    const { ok, output, ms } = results[i];

    if (ok) {
      const summary = output.trim().split('\n').filter(Boolean).pop() ?? '(no output)';
      console.log(`  ✓ ${gate.id.padEnd(22)} ${String(ms).padStart(5)}ms  ${gate.doctrine}`);
      if (gate.advisory && output.includes('⚠')) {
        advisoryNoise.push({ gate, output });
        console.log(`      ⚠ advisory findings — printed below, not a failure`);
      } else {
        console.log(`      ${summary.trim()}`);
      }
      for (const line of output.split('\n')) if (line.startsWith('::warning')) console.log(line);
    } else if (gate.advisory) {
      advisoryNoise.push({ gate, output });
      console.log(`  ⚠ ${gate.id.padEnd(22)} ${String(ms).padStart(5)}ms  ${gate.doctrine} (advisory)`);
    } else {
      failed.push({ gate, output });
      console.log(`  ✖ ${gate.id.padEnd(22)} ${String(ms).padStart(5)}ms  ${gate.doctrine}`);
    }
  }

  for (const { gate, output } of advisoryNoise) {
    console.log(`\n── ${gate.id} (advisory — does not fail the build) ──`);
    console.log(output.trimEnd());
  }

  if (failed.length > 0) {
    console.error(`\n✖ ${failed.length} of ${gates.length} DOCTRINE GATE(S) FAILED\n`);
    if (process.env.GITHUB_ACTIONS) for (const { gate } of failed) console.log(gateAnnotation(gate));
    for (const { gate, output } of failed) {
      console.error(`── ${gate.id} — ${gate.doctrine} ──`);
      console.error(`   why this gate exists: ${gate.why}`);
      console.error(output.trimEnd() + '\n');
    }
    console.error('  A red gate is not a discussion (AGENT_PROTOCOL §3).\n');
    process.exit(1);
  }

  console.log(`\n✓ all ${gates.length} doctrine gates passed — ${Date.now() - started}ms\n`);
}
