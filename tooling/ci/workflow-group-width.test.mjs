import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DISPATCH_GROUP_MAX } from './journey-touch.mjs';
import { loadYaml } from './workflow-writes.mjs';

const YAML = await loadYaml();
const DIR = join(process.cwd(), '.github', 'workflows');
const read = (f) => readFileSync(join(DIR, f), 'utf8');

function tokenize(src) {
  const re = /\s*(?:('(?:[^']|'')*')|(==|!=|&&|\|\||[!(),])|([A-Za-z_][A-Za-z0-9_.\-[\]]*)|(-?\d+))/y;
  const out = [];
  re.lastIndex = 0;
  while (re.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(re.lastIndex))) break;
    const m = re.exec(src);
    if (!m) throw new Error(`cannot read the expression at: ${src.slice(re.lastIndex)}`);
    if (m[1] !== undefined) out.push({ t: 'str', v: m[1].slice(1, -1).replaceAll("''", "'") });
    else if (m[2] !== undefined) out.push({ t: 'op', v: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'id', v: m[3] });
    else out.push({ t: 'num', v: Number(m[4]) });
  }
  return out;
}

// External: GitHub starts no run whose concurrency group passes DISPATCH_GROUP_MAX characters; the run ends failed with no
// jobs (#9261 measured 400 starts, 401 fails). #9283 was main-bisect.yml's group holding a red's whole step list. So every
// group is read at its widest: each github field at its longest, each input at its type's longest. A free-text input has
// no longest, so it may sit in a group only in a workflow BATCHED names, while the code named there (which starts that
// workflow in runs that each fit, proven by workflow-concurrency.test.mjs) is still exported.
const BRANCH = 255;
const LONGEST = {
  'github.ref': 'refs/heads/'.length + BRANCH,
  'github.head_ref': BRANCH,
  'github.base_ref': BRANCH,
  'github.event.pull_request.base.ref': BRANCH,
  'github.event.pull_request.head.ref': BRANCH,
  'github.repository': 140,
  'github.event.pull_request.head.repo.full_name': 140,
  'github.actor': 39,
  'github.event_name': 27,
  'github.event.action': 24,
  'github.sha': 40,
  'github.event.pull_request.head.sha': 40,
  'github.run_id': 20,
  'github.run_attempt': 10,
  'github.event.pull_request.number': 10,
  'github.event.workflow_run.id': 20,
  'github.event.workflow_run.run_attempt': 10,
};
export const BATCHED = {
  'main-bisect.yml': ['tooling/ci/journeys-revert.mjs', 'bisectDispatches'],
  'real-app-journeys.yml': ['tooling/ci/journey-touch.mjs', 'dispatchBatches'],
};

function widest(src, field) {
  const toks = tokenize(src);
  let i = 0;
  const BOOL = 5;
  const asBool = (w) => (Number.isNaN(w) ? BOOL : Math.min(w, BOOL));
  const take = (v) => {
    const t = toks[i++];
    if (v !== undefined && t?.v !== v) throw new Error(`expected ${v} in: ${src}`);
    return t;
  };
  const primary = () => {
    const t = take();
    if (!t) throw new Error(`unexpected end of: ${src}`);
    if (t.t === 'op' && t.v === '!') {
      primary();
      return { w: BOOL };
    }
    if (t.t === 'op' && t.v === '(') {
      const v = or();
      take(')');
      return v;
    }
    if (t.t === 'str') return { w: t.v.length, s: t.v };
    if (t.t === 'num') return { w: String(t.v).length };
    if (['true', 'false', 'null'].includes(t.v)) return { w: BOOL };
    if (toks[i]?.v === '(') {
      take('(');
      const args = [];
      while (toks[i]?.v !== ')') {
        args.push(or());
        if (toks[i]?.v === ',') take(',');
      }
      take(')');
      if (t.v === 'format')
        return {
          w: [...args[0].s.matchAll(/\{(\d+)\}/g)].reduce((w, m) => w + args[1 + Number(m[1])].w, args[0].s.replace(/\{\d+\}/g, '').length),
        };
      return { w: BOOL };
    }
    return { w: field(t.v) };
  };
  const cmp = () => {
    let l = primary();
    while (toks[i]?.v === '==' || toks[i]?.v === '!=') {
      take();
      primary();
      l = { w: BOOL };
    }
    return l;
  };
  const and = () => {
    let l = cmp();
    while (toks[i]?.v === '&&') {
      take();
      l = { w: Math.max(asBool(l.w), cmp().w) };
    }
    return l;
  };
  const or = () => {
    let l = and();
    while (toks[i]?.v === '||') {
      take();
      l = { w: Math.max(l.w, and().w) };
    }
    return l;
  };
  const v = or();
  if (i !== toks.length) throw new Error(`unread tokens in: ${src}`);
  return v.w;
}

const sourceOf = (path) => readFileSync(join(process.cwd(), path), 'utf8');

export function groupWidthProblems(file, text, source = sourceOf) {
  const wf = YAML.parse(text);
  const on = wf?.on ?? wf?.[true] ?? {};
  const inputs = { ...on.workflow_dispatch?.inputs, ...on.workflow_call?.inputs };
  const [module, name] = BATCHED[file] ?? [];
  const batched = Boolean(module) && new RegExp(`^export (?:async )?(?:function|const) ${name}\\b`, 'm').test(source(module));
  const unsized = new Set();
  const field = (id) => {
    if (id === 'github.workflow') return String(wf?.name ?? `.github/workflows/${file}`).length;
    if (
      file === 'main-bisect.yml' &&
      ['needs.revert-find.outputs.lone', 'needs.revert-probe.outputs.culprit', 'needs.bisect.outputs.culprit'].includes(id)
    )
      return LONGEST['github.sha'];
    if (id.startsWith('inputs.')) {
      const input = inputs[id.slice('inputs.'.length)] ?? {};
      if (input.type === 'boolean') return 5;
      if (input.type === 'number') return 20;
      if (input.type === 'choice') return Math.max(0, ...(input.options ?? []).map((o) => String(o).length));
      if (batched) return 0;
      unsized.add(`${id}, a free-text input`);
      return Infinity;
    }
    if (id in LONGEST) return LONGEST[id];
    unsized.add(`${id}, a field this check has no longest for`);
    return NaN;
  };
  const groups = [['', wf?.concurrency], ...Object.entries(wf?.jobs ?? {}).map(([id, job]) => [` job ${id}`, job?.concurrency])];
  const problems = [];
  for (const [where, c] of groups) {
    const raw = typeof c === 'string' ? c : c?.group;
    if (raw === undefined) continue;
    unsized.clear();
    const parts = String(raw).split(/\$\{\{([\s\S]*?)\}\}/);
    const w = parts.reduce((sum, part, k) => sum + (k % 2 ? widest(part, field) : part.length), 0);
    if (w <= DISPATCH_GROUP_MAX) continue;
    problems.push(
      `${file}${where}: its concurrency group can be ${Number.isFinite(w) ? w : 'any number of'} characters` +
        `${unsized.size ? ` (${[...unsized].join('; ')})` : ''}, and GitHub starts no run whose group passes ${DISPATCH_GROUP_MAX}. ` +
        `Key the group on bounded fields, or start the workflow only through code that splits its runs to fit and name that code in BATCHED.`,
    );
  }
  return problems;
}

// Catches: a workflow whose group can pass GitHub's 400 characters (a free-text input or a long field in it), so a run
// starts no job and fails silently, as #9283's main bisect did for a wide red; no type, schema or lint reads a group's width.
test("no workflow's concurrency group can pass GitHub's 400 characters (#9283)", () => {
  const problems = readdirSync(DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => groupWidthProblems(f, read(f)));
  assert.deepEqual(problems, []);
});

const grouped = (group, inputs = {}) =>
  YAML.stringify({ name: 'W', on: { workflow_dispatch: { inputs } }, concurrency: { group }, jobs: {} });

// Catches: groupWidthProblems sizing a free-text or untyped input, an unknown field or a long literal as if it fit, so the
// rule above would pass a group GitHub refuses; the rule is ours, so only these cases hold its reading.
test('planted: a free-text input or an unsized field in a group fails; a choice, a boolean or a field read only as a condition passes', () => {
  assert.equal(groupWidthProblems('w.yml', grouped('w-${{ inputs.list }}', { list: { type: 'string' } })).length, 1);
  assert.equal(groupWidthProblems('w.yml', grouped('w-${{ inputs.list }}', { list: {} })).length, 1);
  assert.match(groupWidthProblems('w.yml', grouped('w-${{ github.event.issue.title }}'))[0], /github\.event\.issue\.title, a field/);
  assert.deepEqual(groupWidthProblems('w.yml', grouped('w-${{ inputs.mode }}', { mode: { type: 'choice', options: ['a', 'bb'] } })), []);
  assert.deepEqual(groupWidthProblems('w.yml', grouped('w-${{ inputs.plant }}-${{ github.ref }}', { plant: { type: 'boolean' } })), []);
  assert.deepEqual(groupWidthProblems('w.yml', grouped("${{ github.event.changes.base && 'a' || format('b-{0}', github.run_id) }}")), []);
  assert.equal(groupWidthProblems('w.yml', grouped(`w-${'x'.repeat(DISPATCH_GROUP_MAX)}`)).length, 1);
});

// Catches: BATCHED letting a workflow's free-text inputs pass once the code that splits its runs is gone, as on the tree
// #9283 was found on, where main-bisect.yml held the whole step list and nothing split it.
test("planted: #9283's main bisect, its whole step list in its group with no split of its runs, fails; today's split passes it", () => {
  const before = YAML.stringify({
    name: 'Main bisect',
    on: { workflow_dispatch: { inputs: { base: {}, bad: {}, journeys: {}, confirm: {} } } },
    concurrency: {
      group:
        "${{ inputs.journeys != '' && format('main-bisect-journeys{0}-{1}-{2}-{3}', inputs.confirm == 'true' && '-confirm' || inputs.confirm == 'settle' && '-settle' || '', inputs.base, inputs.bad, inputs.journeys) || 'main-bisect' }}",
      'cancel-in-progress': false,
    },
    jobs: {},
  });
  const unsplit = () => 'export function bisectTitle() {}\n';
  assert.match(groupWidthProblems('main-bisect.yml', before, unsplit)[0], /inputs\.journeys, a free-text input/);
  assert.deepEqual(groupWidthProblems('main-bisect.yml', before), []);
});
