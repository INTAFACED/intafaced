#!/usr/bin/env node
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

const GATES_MODULE = process.env.EMPTY_DENOM_GATES_MODULE ?? join(REPO, 'tooling', 'ci', 'gates.mjs');
const IS_SELF_PROOF_CHILD = process.env.EMPTY_DENOM_GATES_MODULE !== undefined;
const VERBOSE = process.argv.includes('--verbose');

export const ENFORCED = {
  'truth-check': {
    kind: 'guard',
    must: /AGENTS\.md lost a core rule: file missing/,
    note: 'refuses by name when the agent entry files are absent, instead of reporting no stale rule over nothing.',
  },
  'dead-code': {
    kind: 'guard',
    must: /DEAD CODE - \d+ protected module\(s\) were deleted/,
    note: 'the protected keep-list is what makes emptiness loud: no subject means every protected module reads as deleted.',
  },
  'tooling-tests': {
    kind: 'guard',
    must: /TOOLING TESTS FAILED — no tooling\/\*\*\/\*\.test\.mjs under .*NOTHING WAS RUN\./,
    note: 'roots at the working folder, so an empty tree has no test files and it refuses by name instead of passing zero tests.',
  },
  brand: {
    kind: 'guard',
    must: /BRAND SCAN FAILED — 0 files were read\. NOTHING WAS SCANNED\./,
    note: 'the canonical implementation of this law (brand-scan.mjs `scanned === 0`) and the reason the rule is worth generalising.',
  },
  'fabricated-money': {
    kind: 'guard',
    must: /FABRICATED MONEY SCAN FAILED — .*NOTHING WAS SCANNED\./,
    note: 'refuses by name when apps/customer/src or apps/invitation/src is absent or empty, instead of reporting clean over nothing (#4571).',
  },
  boundary: {
    kind: 'guard',
    must: /BOUNDARY SCAN FAILED — scope is EMPTY/,
    note: 'refuses when it reads no source file or finds no service schemas, instead of reporting no violation over nothing.',
  },
  'venue-offers': {
    kind: 'guard',
    must: /venue-offer-scan: no real adapter found \(packages\/\*\/src\/not-offered\.ts\): nothing to compare, refused\./,
    note: "compares each real adapter's NOT_OFFERED with the screens; with no adapter found it refuses rather than passing over nothing.",
  },
  custody: {
    kind: 'guard',
    must: /CUSTODY SCAN FAILED — cannot read the module registry/,
    note: 'derives its service list from a registry; with no registry it declines to walk rather than walking nothing.',
  },
  s2s: {
    kind: 'guard',
    must: /S2S SCAN FAILED: cannot find services\//,
    note: 'a ratchet over services/ with no services/ to count; it refuses rather than reporting an empty tree as within its baseline.',
  },
  secrets: {
    kind: 'uncaught',
    must: /not a git repository/,
    note: 'enumerates via `git ls-files`, which fails hard outside a repo. Refuses, but by throw — no zero-file branch of its own.',
  },

  migrations: {
    kind: 'guard',
    must: /MIGRATION CHECK FAILED: found no migration folder/,
    note: 'with no services/ or crates/ migration folder it refuses by name, rather than printing clean over nothing.',
  },
  'conflict-keys': {
    kind: 'guard',
    must: /CONFLICT KEYS FAILED: cannot find services\//,
    note: 'with no services/ it has no migrations or inserts to read and refuses by name, rather than passing over nothing.',
  },
  'baseline-money': {
    kind: 'guard',
    must: /BASELINE MONEY FAILED: cannot read docs\/roadmap\/journeys\.json/,
    note: 'with no journeys, slices or baseline it has no flag to check and refuses by name, rather than passing over nothing.',
  },
  'published-routes': {
    kind: 'guard',
    must: /PUBLISHED ROUTES FAILED — services\/svc-trade\/src\/route-declarations\.test-harness\.ts is missing/,
    note: 'with svc-trade gone it cannot read a route and refuses by name, rather than matching an empty list to nothing.',
  },
  killswitch: {
    kind: 'guard',
    must: /kill-switch reachability/,
    note: 'enumerates required routes by name, so absence is a named miss rather than an empty iteration.',
  },
  'screening-content': {
    kind: 'guard',
    must: /SCREENING CONTENT SCAN FAILED — packages\/config\/src\/screening\.ts is missing/,
    note:
      'Class X list-content boundary: with screening.ts gone it cannot prove the list is unshipped and refuses by name ' +
      'rather than printing clean over nothing.',
  },
  'skip-honesty': {
    kind: 'guard',
    must: /SKIP HONESTY SCAN FAILED/,
    note:
      'refuses "scope is EMPTY" when it finds no test file. Its stale-entry ratchet used to do this job; stale entries ' +
      'only warn since 2026-10-27, so the guard is now its own branch.',
  },
  'money-skip-honesty': {
    kind: 'guard',
    must: /MONEY SKIP HONESTY FAILED/,
    note:
      'D26-P2-13 seal: with money roots absent it refuses "no money-path roots"; with roots that hold no test file it ' +
      'refuses on its own branch (paid rows only warn since 2026-10-27). Either way it cannot print clean over nothing.',
  },
  'compose-secret-parity': {
    kind: 'uncaught',
    must: /ENOENT[\s\S]*env\.ts/,
    note: 'reads packages/config/src/env.ts to learn which secrets exist. Refuses, by throw.',
  },
  'service-tracing': {
    kind: 'guard',
    must: /service-tracing: found no service commands in the compose files; refusing to pass over nothing/,
    note: "its denominator is the compose files' service commands. With none it refuses by name.",
  },
  'secret-rotation-readiness': {
    kind: 'guard',
    must: /SECRET ROTATION READINESS FAILED/,
    note:
      'D26-P3-05: denominator is the tip runbook. With the tree gone the file is missing and the scan refuses by name ' +
      'rather than printing clean over an absent inventory.',
  },
  'cross-package-reads': {
    kind: 'guard',
    must: /scope is EMPTY/,
    note: 'walks every workspace test file; with no test file anywhere it refuses by name instead of printing clean.',
  },
  'suites-wired': {
    kind: 'guard',
    must: /suites-wired: 0 Playwright suites, 0 workflow runs of one: nothing was checked, refused\./,
    note: 'with no suite or no workflow run to read it refuses by name instead of reporting every suite wired.',
  },
  'no-visible-test-ui': {
    kind: 'guard',
    must: /NO VISIBLE TEST UI FAILED — 0 customer UI files were scanned\. NOTHING WAS SCANNED\./,
    note: 'with no customer UI files to read it refuses by name instead of reporting zero visible TEST strings over nothing.',
  },
  'app-values': {
    kind: 'guard',
    must: /APP VALUES FAILED — no APP system file .* NOTHING WAS SCANNED\./,
    note: 'with no APP tokens or parts to read it refuses by name instead of reporting no finding over nothing.',
  },
  'lint-ratchet': {
    kind: 'guard',
    must: /✖ lint-ratchet: (?:no merge base|cannot fetch main)/,
    note: 'with no repository there is no merge base to lint from (and on CI no main to fetch); it refuses by name.',
  },
  'money-property-mutation': {
    kind: 'uncaught',
    must: /ENOENT[\s\S]*money\.ts/,
    note: 'copies its subject aside before mutating it, so an absent subject fails at the backup. Refuses, by throw.',
  },
};

export const EXEMPT = {
  'secret-scan-mutation': {
    proof: /(\d+)\/(\d+) planted defects caught/,
    denom: 2,
    reason:
      'plants its own 13 credentials and 15 correct-but-credential-shaped files in a temp tree and runs the real scanner ' +
      'over them. The repo is not its subject — it passes 13/13 with the repo absent, which is this row proving itself.',
  },
};
export const EXEMPT_MAX = 1;

export const BLIND = {
  'test-db': {
    observed: /0 Postgres-capable test file\(s\) of 0 scanned/,
    reason: 'prints its zero denominator inside a ✓ line: "0 … of 0 scanned, all on *_test databases". All of nothing.',
  },
};
export const BLIND_MAX = 1;

export const SELF = 'empty-denominator';

function census(gates) {
  const problems = [];
  const tables = [
    ['ENFORCED', Object.keys(ENFORCED)],
    ['EXEMPT', Object.keys(EXEMPT)],
    ['BLIND', Object.keys(BLIND)],
    ['SELF', [SELF]],
  ];

  const owner = new Map();
  for (const [table, ids] of tables) {
    for (const id of ids) {
      if (owner.has(id)) problems.push(`gate "${id}" is classified twice — in ${owner.get(id)} and in ${table}. One row per gate.`);
      else owner.set(id, table);
    }
  }

  const live = new Set(gates.map((g) => g.id));

  for (const id of live) {
    if (owner.has(id)) continue;
    problems.push(
      `gate "${id}" is in GATES but in none of ENFORCED / EXEMPT / BLIND.\n` +
        '      Run it against an empty tree and classify it by what it ACTUALLY did:\n' +
        '        · exits non-zero  → ENFORCED, with the refusal text pinned in `must`\n' +
        '        · exits 0, subject is its own fixtures → EXEMPT, with a written reason\n' +
        '        · exits 0, subject is the repo → BLIND, with the clean line pinned (and it is debt, not a pass)\n' +
        '      There is no default. A gate this file did not recognise is a gate it did not check, and\n' +
        '      silently skipping it would make THIS gate an instance of the defect it exists to police.',
    );
  }

  for (const [id, table] of owner) {
    if (!live.has(id))
      problems.push(
        `${table} lists "${id}", which is not in GATES any more. Delete the row — a classification for a gate that no longer exists is cover, not coverage.`,
      );
  }

  if (Object.keys(EXEMPT).length > EXEMPT_MAX)
    problems.push(
      `EXEMPT has ${Object.keys(EXEMPT).length} rows but EXEMPT_MAX is ${EXEMPT_MAX}. The exempt list may only shrink; raise the ratchet deliberately, in the same commit, with the reason.`,
    );
  if (Object.keys(BLIND).length > BLIND_MAX)
    problems.push(
      `BLIND has ${Object.keys(BLIND).length} rows but BLIND_MAX is ${BLIND_MAX}. The blind list may only shrink; a new gate should REFUSE on zero, not join the debt.`,
    );

  for (const [id, row] of Object.entries(EXEMPT)) {
    if (!row.reason || row.reason.length < 60)
      problems.push(`EXEMPT["${id}"] needs a written reason for having no denominator, not a placeholder.`);
  }
  for (const [id, row] of Object.entries(BLIND)) {
    if (!row.reason || row.reason.length < 60)
      problems.push(`BLIND["${id}"] needs a written reason recording what it prints over nothing.`);
  }

  if (gates.length === 0)
    problems.push(
      'GATES is EMPTY — this gate classified nothing and would have printed clean over zero gates. That is the defect this file exists to police, in this file.',
    );
  if (owner.size === 0) problems.push('no gates were classified at all. See above: an empty census is a failure, never a pass.');
  if (owner.size !== gates.length)
    problems.push(
      `classified ${owner.size} gate(s) but GATES has ${gates.length}. The census must equal the list exactly, so a discovery bug cannot pass as an empty run.`,
    );

  return problems;
}

function buildFixture() {
  const fix = mkdtempSync(join(tmpdir(), 'intafaced-empty-denominator-'));
  cpSync(join(REPO, 'tooling'), join(fix, 'tooling'), { recursive: true });
  mkdirSync(join(fix, 'empty'));
  return fix;
}

function runInEmptyTree(fix, gate, tree) {
  const cwd = tree === 'tooling-only' ? fix : join(fix, 'empty');
  const env = { ...process.env };
  delete env.EMPTY_DENOM_GATES_MODULE;
  const script = realpathSync(join(fix, gate.script));
  try {
    const out = execFileSync(process.execPath, [script, ...(gate.args ?? [])], {
      encoding: 'utf8',
      cwd,
      timeout: 180000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    return { code: 0, out };
  } catch (err) {
    return { code: err.status ?? 'signal/timeout', out: (err.stdout ?? '') + (err.stderr ?? '') };
  }
}

function selfProof(fix) {
  const cases = [
    {
      name: 'GATES = [] is refused (an empty census is never a pass)',
      module: 'export const GATES = [];\n',
      want: /GATES is EMPTY/,
    },
    {
      name: 'an unclassified gate is refused (no silent skip, no default)',
      module: "export const GATES = [{ id: 'a-gate-nobody-classified', script: 'tooling/ci/gates.mjs', doctrine: 'x', why: 'y' }];\n",
      want: /is in GATES but in none of ENFORCED \/ EXEMPT \/ BLIND/,
    },
  ];

  const results = [];
  for (const [i, c] of cases.entries()) {
    const mod = join(fix, `self-proof-${i}.mjs`);
    writeFileSync(mod, c.module);
    let code = 0;
    let out = '';
    try {
      out = execFileSync(process.execPath, [join(HERE, 'empty-denominator-gate.mjs')], {
        encoding: 'utf8',
        cwd: REPO,
        timeout: 120000,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, EMPTY_DENOM_GATES_MODULE: mod },
      });
    } catch (err) {
      code = err.status ?? 'signal/timeout';
      out = (err.stdout ?? '') + (err.stderr ?? '');
    }
    const refused = code !== 0;
    const matched = c.want.test(out);
    results.push({ name: c.name, ok: refused && matched, code, refused, matched });
  }
  return results;
}

const { GATES } = await import(pathToFileURL(GATES_MODULE).href);

const problems = [];
const censusProblems = census(GATES);
problems.push(...censusProblems);

let enforced = { guard: 0, uncaught: 0 };
let exemptOk = 0;
let blindOk = 0;
let proofs = [];
let fix;

if (censusProblems.length === 0) {
  fix = buildFixture();
  try {
    for (const gate of GATES) {
      if (gate.id === SELF) continue;

      const row = ENFORCED[gate.id] ?? EXEMPT[gate.id] ?? BLIND[gate.id];
      const { code, out } = runInEmptyTree(fix, gate, row.tree);
      const tail = out.trim().split('\n').filter(Boolean).slice(-3).join('\n        ');

      if (ENFORCED[gate.id]) {
        const r = ENFORCED[gate.id];
        if (code === 0) {
          problems.push(
            `ENFORCED gate "${gate.id}" EXITED 0 over an empty denominator — it reported on nothing and called it clean.\n` +
              `      Expected a refusal matching ${r.must}\n` +
              `      It printed:\n        ${tail}\n` +
              '      Either its empty-scan guard was removed (restore it), or it genuinely no longer refuses,\n' +
              '      in which case it is BLIND debt and must be moved to that table with the clean line pinned.',
          );
        } else if (!r.must.test(out)) {
          problems.push(
            `ENFORCED gate "${gate.id}" exited ${code} but its pinned refusal did not appear.\n` +
              `      Expected ${r.must}\n` +
              `      It printed:\n        ${tail}\n` +
              '      A non-zero exit for some OTHER reason is not proof that the empty-denominator guard still works.\n' +
              '      If the wording moved, update `must`. If the guard is gone, restore it.',
          );
        } else {
          enforced[r.kind] += 1;
          if (VERBOSE) console.log(`  ✓ ${gate.id.padEnd(28)} refused (exit ${code}, ${r.kind})`);
        }
      } else if (EXEMPT[gate.id]) {
        const r = EXEMPT[gate.id];
        if (code !== 0) {
          problems.push(
            `EXEMPT gate "${gate.id}" exited ${code} in an EMPTY tree, so its subject is NOT self-contained.\n` +
              `      It printed:\n        ${tail}\n` +
              '      The exemption claims it has no repo denominator. It evidently has one. Reclassify it.',
          );
        } else if (!r.proof.test(out)) {
          problems.push(
            `EXEMPT gate "${gate.id}" exited 0 but did not print the work its exemption rests on.\n` +
              `      Expected ${r.proof}\n      It printed:\n        ${tail}`,
          );
        } else {
          const m = out.match(r.proof);
          if (r.denom !== undefined && !(Number(m[r.denom]) > 0)) {
            problems.push(
              `EXEMPT gate "${gate.id}" printed a fixture denominator of ${m[r.denom]}. Zero fixtures is the same defect, one level in.`,
            );
          } else {
            exemptOk += 1;
            if (VERBOSE) console.log(`  ○ ${gate.id.padEnd(28)} exempt, subject self-carried${r.denom ? ` (${m[r.denom]} fixtures)` : ''}`);
          }
        }
      } else {
        const r = BLIND[gate.id];
        if (code !== 0 || !r.observed.test(out)) {
          problems.push(
            `BLIND gate "${gate.id}" no longer prints clean over nothing (exit ${code}).\n` +
              `      Frozen line was ${r.observed}\n      It printed:\n        ${tail}\n` +
              '      If it now REFUSES: good — DELETE its BLIND row and add it to ENFORCED. This list may only shrink,\n' +
              '      and this red is what makes the improvement a visible act instead of a silent one.',
          );
        } else {
          blindOk += 1;
          if (VERBOSE) console.log(`  ⚠ ${gate.id.padEnd(28)} BLIND — exits 0 over a zero denominator`);
        }
      }
    }

    if (!IS_SELF_PROOF_CHILD) {
      proofs = selfProof(fix);
      for (const p of proofs) {
        if (p.ok) continue;
        problems.push(
          `SELF-PROOF FAILED: ${p.name}\n` +
            `      exit=${p.code} refused=${p.refused} message-matched=${p.matched}\n` +
            '      This gate must refuse its OWN empty denominator. Until this passes, nothing above is trustworthy:\n' +
            '      a meta-gate that walks zero gates and prints clean is the defect it exists to police.',
        );
      }
    }
  } finally {
    if (fix) rmSync(fix, { recursive: true, force: true });
  }
}

if (problems.length > 0) {
  console.error('\n✖ EMPTY-DENOMINATOR LAW BROKEN\n');
  for (const p of problems) console.error(`  · ${p}\n`);
  console.error('  A check that reports on nothing is not evidence. It is the absence of evidence, wearing a tick.\n');
  process.exit(1);
}

const total = Object.keys(ENFORCED).length + Object.keys(EXEMPT).length + Object.keys(BLIND).length + 1;
const proofLine = IS_SELF_PROOF_CHILD
  ? 'self-proof skipped (substitute-list child)'
  : `self-proof ${proofs.filter((p) => p.ok).length}/${proofs.length}`;

console.log(
  `✓ empty-denominator — ${total}/${GATES.length} gates classified, none skipped · ` +
    `${enforced.guard + enforced.uncaught} refused a zero denominator when run against one ` +
    `(${enforced.guard} by explicit guard, ${enforced.uncaught} by uncaught throw — weaker, see header) · ` +
    `${exemptOk} exempt and proved self-carried · ${blindOk} frozen BLIND (debt, may only shrink) · ${proofLine}`,
);
