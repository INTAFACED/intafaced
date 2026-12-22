#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runGh } from './api-budget.mjs';
import { journeysAt, moneySteps } from './journey-verdict.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

const MONEY_FLAKY_CAUSE_NOTE =
  'Money step (project-state decision PR #5008): never explained away. Read the failure screenshot from the run first, check for a wrong amount, missing or double payment, duplicate order, or action on the wrong item, and write the cause in this issue before treating it as a test race.';

export const LABELS = { step: 'flaky', test: 'flaky-test' };
const STEP = /^J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+ #\d+$/;
const TEST = /^(apps|services|packages|tooling)\/[\w./@-]+\.(test|spec)\.[cm]?[jt]sx?$/;
const SHA = /^[0-9a-f]{7,40}$/;
const RUN = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+/;

export function parseArgs(argv) {
  const o = { steps: [], tests: [], dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--step') o.steps.push(argv[++i]);
    else if (a === '--test') o.tests.push(argv[++i]);
    else if (['--sha', '--run', '--title', '--body-file', '--repo'].includes(a))
      o[a.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

export function moneyMarks(steps, guard = {}) {
  return steps
    .map((s) => s.replace(' #', '#'))
    .filter((k) => guard[k] ?? true)
    .map((k) => `<!-- money-flaky: ${k} -->`);
}

export function flakyIssue({ steps = [], tests = [], sha, run, title, body, guard }) {
  if (steps.length && tests.length) throw new Error('name journey steps or unit tests, not both: they take different labels');
  if (!steps.length && !tests.length) throw new Error('name the flaky journey step (--step "J-x-01 #3") or unit test (--test <file>)');
  for (const s of steps) if (!STEP.test(s ?? '')) throw new Error(`--step ${s} is not a journey step like "J-wallet-05 #2"`);
  for (const t of tests) if (!TEST.test(t ?? '') || t.includes('..')) throw new Error(`--test ${t} is not a repo-relative test file`);
  if (!SHA.test(sha ?? '')) throw new Error('--sha must be the commit it failed and then passed on');
  if (!RUN.test(run ?? '')) throw new Error('--run must be the GitHub Actions run URL that shows it');
  if (!title?.trim()) throw new Error('--title says what fails, in plain words');
  if (!body?.trim()) throw new Error('--body-file holds what failed and what you saw');
  const kind = steps.length ? 'step' : 'test';
  const what = kind === 'step' ? steps.join(', ') : tests.map((t) => `\`${t}\``).join(', ');
  const head = `Flaky: ${what}`;
  const fullTitle = title.startsWith('Flaky: ') ? title : `${head}: ${title.trim()}`;
  const why =
    kind === 'step'
      ? `${what} failed, then passed, on the same commit \`${sha.slice(0, 10)}\` ([run](${run})): a journey step's flaky item, labelled \`flaky\`.`
      : `${what} failed, then passed, on the same commit \`${sha.slice(0, 10)}\` ([run](${run})). It is a unit test, no journey step, so it carries \`flaky-test\` and no pick 1 label.`;
  const marks = kind === 'step' ? moneyMarks(steps, guard) : [];
  return {
    title: fullTitle,
    label: LABELS[kind],
    marks,
    body: [
      `${why}\n\n${body.trim()}\n`,
      ...(marks.length ? [`${MONEY_FLAKY_CAUSE_NOTE}\n`] : []),
      ...marks,
      '_Opened by tooling/ci/open-flaky.mjs._',
    ].join('\n'),
  };
}

const gh = (args) => runGh(args).trim();

function main() {
  const o = parseArgs(process.argv.slice(2));
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const guard = o.steps.length ? moneySteps(journeysAt(root)) : {};
  const issue = flakyIssue({ ...o, guard, body: o.bodyFile ? readFileSync(o.bodyFile, 'utf8') : '' });
  const repo = o.repo ? ['--repo', o.repo] : [];
  if (o.dryRun) {
    console.log(JSON.stringify(issue, null, 2));
    return;
  }
  const open = JSON.parse(
    gh(['issue', 'list', ...repo, '--state', 'open', '--search', `in:title "${issue.title}"`, '--json', 'number,title,body']),
  );
  const same = open.find((i) => i.title === issue.title);
  if (same) {
    gh(['issue', 'comment', String(same.number), ...repo, '--body', issue.body]);
    const missing = issue.marks.filter((m) => !String(same.body ?? '').includes(m));
    if (missing.length)
      gh(['issue', 'edit', String(same.number), ...repo, '--body', [String(same.body ?? '').trimEnd(), ...missing].join('\n')]);
    gh(['issue', 'edit', String(same.number), ...repo, '--add-label', issue.label]);
    console.log(`commented on #${same.number} (${issue.label})`);
    return;
  }
  console.log(gh(['issue', 'create', ...repo, '--title', issue.title, '--label', issue.label, '--body', issue.body]));
}

if (isEntry(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`✖ open-flaky: ${e.message}`);
    process.exit(1);
  }
}
