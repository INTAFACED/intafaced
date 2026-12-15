import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FAIL_FAST = { waitMs: 5_000, testMs: 30_000 };

export const BASELINE_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'docs',
  'runbooks',
  'journey-baseline.json',
);

export function stepKey(title) {
  const m = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/.exec(String(title ?? ''));
  return m ? `${m[1]}#${Number(m[2])}` : null;
}

export function unbuiltSteps(baseline) {
  return new Set((baseline?.steps ?? []).filter((s) => s?.state === 'unbuilt' && typeof s.step === 'string').map((s) => s.step));
}

export function passedTitles(report) {
  const out = new Set();
  const walk = (suite) => {
    for (const spec of suite?.specs ?? []) {
      const tests = spec.tests ?? [];
      if (tests.length && tests.every((t) => t.status === 'expected' || t.status === 'flaky')) out.add(spec.title);
    }
    for (const child of suite?.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return out;
}

export function planFailFast(baseline, reports) {
  if (reports.length === 0) return null;
  const steps = unbuiltSteps(baseline);
  const passed = new Set();
  for (const r of reports) for (const title of passedTitles(r)) if (steps.has(stepKey(title))) passed.add(title);
  return { steps: [...steps].sort(), passed: [...passed].sort() };
}

const KEY = /^J-[a-z0-9-]+-\d+#\d+$/;
const NONE = { steps: new Set(), passed: new Set() };

export function failFastSteps(env = process.env, read = () => fs.readFileSync(BASELINE_PATH, 'utf8')) {
  if (env.JOURNEY_FAIL_FAST !== '1') return NONE;
  try {
    const plan = JSON.parse(env.JOURNEY_FAIL_FAST_PLAN ?? '');
    const unbuilt = unbuiltSteps(JSON.parse(read()));
    const steps = (Array.isArray(plan?.steps) ? plan.steps : []).filter((k) => KEY.test(k) && unbuilt.has(k));
    const passed = (Array.isArray(plan?.passed) ? plan.passed : []).filter((t) => typeof t === 'string');
    return { steps: new Set(steps), passed: new Set(passed) };
  } catch {
    return NONE;
  }
}

export const failsFast = (plan, title) => {
  const key = stepKey(title);
  return key !== null && plan.steps.has(key) && !plan.passed.has(title);
};

export const SERIAL_FILE = /mode:\s*['"]serial['"]|describe\.serial\b/;

export function noRetryForFailFast(tests, plan, isSerialFile) {
  const off = new Set();
  for (const t of tests)
    if (t.retries > 0 && failsFast(plan, t.title) && !isSerialFile(t.location.file)) {
      t.retries = 0;
      off.add(t);
    }
  return off;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] !== '--plan') {
    console.error('usage: journey-fail-fast.mjs --plan [--report <report.json>]...');
    process.exit(2);
  }
  const reports = [];
  for (let i = 1; i < args.length; i++)
    if (args[i] === '--report') {
      try {
        reports.push(JSON.parse(fs.readFileSync(args[++i], 'utf8')));
      } catch (e) {
        console.error(`skipping ${args[i]}: ${e.message}`);
      }
    }
  const plan = planFailFast(JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')), reports);
  if (!plan) console.error(`no report read: nothing fails fast`);
  else
    console.error(
      `${plan.steps.length} unbuilt steps fail fast, except ${plan.passed.length} of their tests that passed (${reports.length} reports read)`,
    );
  console.log(plan ? JSON.stringify(plan) : '');
}
