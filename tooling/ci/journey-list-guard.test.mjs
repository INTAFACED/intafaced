import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { drops, judge, retireLine, retirements } from './journey-list-guard.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'tooling', 'ci', 'journey-list-guard.mjs');
const load = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const JOURNEYS = load('docs/roadmap/journeys.json');
const copy = () => structuredClone(JOURNEYS);
const target = JOURNEYS.find((j) => !j.parked && !j.deferred && j.steps.filter((s) => !s.parked && !s.deferred).length >= 2);
const verdict = (head, body = '') => judge({ base: JOURNEYS, head, body });
const withoutJourney = () => copy().filter((j) => j.id !== target.id);
const withoutStep = () => {
  const head = copy();
  const j = head.find((x) => x.id === target.id);
  j.steps = j.steps.filter((s) => s.n !== target.steps.at(-1).n);
  return head;
};

test('planted: a dropped journey fails', async () => {
  const v = await verdict(withoutJourney());
  assert.equal(v.ok, false);
  assert.ok(
    v.lines.some((l) => l.startsWith(`${target.id} is on the base`)),
    v.lines.join('\n'),
  );
});

test('planted: a dropped step fails', async () => {
  const v = await verdict(withoutStep());
  assert.equal(v.ok, false);
  assert.ok(
    v.lines.some((l) => l.startsWith(`${target.id} #${target.steps.at(-1).n} is on the base`)),
    v.lines.join('\n'),
  );
});

test('planted: a step newly parked, or a journey newly deferred, is a drop from the live count', async () => {
  const parked = copy();
  parked.find((x) => x.id === target.id).steps[0].parked = true;
  assert.deepEqual(drops(JOURNEYS, parked).steps, [{ key: `${target.id}#${target.steps[0].n}`, how: 'taken out of the live count' }]);
  const deferred = copy();
  deferred.find((x) => x.id === target.id).deferred = true;
  assert.deepEqual(drops(JOURNEYS, deferred).journeys, [{ id: target.id, how: 'taken out of the live count' }]);
  assert.equal((await verdict(parked)).ok, false);
});

test('planted: a retirement line without a decision fails; with an OWNER number or a decision PR it passes', async () => {
  const head = withoutStep();
  const step = `${target.id} #${target.steps.at(-1).n}`;
  for (const bad of [
    `Journey-retired: ${step}`,
    `Journey-retired: ${step} (OWNER)`,
    `Journey-retired: ${step} OWNER 183`,
    `Journey-retired: ${step} (owner 183)`,
    `Journey-retired: ${step} (decision #3989)`,
    `Journey-retired: ${step} (decision project-state 3989)`,
    `Journey-retired: ${step} (Decision project-state#3989)`,
    `Journey-retired: ${step} (decision project-state#)`,
    `Journey-retired: ${step} (decision project-state#3989) and more`,
  ]) {
    const v = await verdict(head, bad);
    assert.equal(v.ok, false, bad);
    assert.ok(
      v.lines.some((l) => l.includes('looks like a retirement')),
      `${bad}\n${v.lines.join('\n')}`,
    );
  }
  assert.deepEqual(await verdict(head, `Why.\n\nJourney-retired: ${step} (OWNER 183)\n`), { ok: true, lines: [] });
  assert.deepEqual(await verdict(withoutJourney(), `Journey-retired: ${target.id} (OWNER 183)`), { ok: true, lines: [] });
  assert.deepEqual(await verdict(head, `Journey-retired: ${step} (decision project-state#3989)`), { ok: true, lines: [] });
  assert.deepEqual(await verdict(withoutJourney(), `Journey-retired: ${target.id} (decision project-state#3989)`), { ok: true, lines: [] });
  const quoted = `\`\`\`\`md\n\`\`\`\nJourney-retired: ${step} (OWNER 183)\n\`\`\`\`\n`;
  assert.equal((await verdict(head, quoted)).ok, false, 'a line inside a longer code fence is only quoted');
  const printed = retireLine(drops(JOURNEYS, head)).replace('<n>', '183');
  assert.deepEqual(await verdict(head, printed), { ok: true, lines: [] });
});

test('a retirement line in code, in a comment, indented, or naming another step retires nothing', async () => {
  const head = withoutStep();
  const step = `${target.id} #${target.steps.at(-1).n}`;
  const line = `Journey-retired: ${step} (OWNER 183)`;
  for (const body of [
    '```\n' + line + '\n```',
    `<!-- ${line} -->`,
    `  ${line}`,
    `- ${line}`,
    `Journey-retired: ${target.id} #99 (OWNER 183)`,
  ]) {
    const v = await verdict(head, body);
    assert.equal(v.ok, false, body);
  }
  assert.deepEqual(retirements(`journey-retired: ${step} (OWNER 1)`).problems, [`journey-retired: ${step} (OWNER 1)`]);
});

test('planted: a money step that stops being money is refused until the body says why', async () => {
  const j = JOURNEYS.find((x) => !x.parked && !x.deferred && x.steps.some((st) => st.money));
  const n = j.steps.find((st) => st.money).n;
  {
    const head = copy();
    head.find((x) => x.id === j.id).steps.find((st) => st.n === n).money = false;
    const v = await verdict(head);
    assert.equal(v.ok, false);
    assert.ok(v.lines.includes(`${j.id} #${n} is a money step on the base and this pull request stops that`), v.lines.join('\n'));
    const line = /Money-unmarked: .*$/.exec(v.lines.at(-1))[0];
    assert.ok((await verdict(head, line.replace(/<.*>/, 'a screen with no balance on it'))).ok);
    for (const bad of [line.replace(/\(.*/, ''), line.replace(/<.*>/, ' '), '`' + line + '`', line.replace(`${j.id} `, 'J-other-99 ')])
      assert.equal((await verdict(head, bad)).ok, false, bad);
  }
});

test('a malformed journeys.json fails by name', async () => {
  const head = copy();
  head.push(structuredClone(head[0]));
  const v = await verdict(head);
  assert.equal(v.ok, false);
  assert.ok(
    v.lines.some((l) => l.endsWith(`${head[0].id} is used twice`)),
    v.lines.join('\n'),
  );
});

test('the script: passes the base unchanged, refuses a dropped journey, takes a retirement line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-list-guard-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    const put = (p, text) => {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
    };
    git('init', '-q', '-b', 'main');
    put('docs/roadmap/journeys.json', JSON.stringify(JOURNEYS));
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
    const run = (env = {}) =>
      spawnSync(process.execPath, [SCRIPT, '--base-ref', 'main'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    const head = withoutJourney();
    put('docs/roadmap/journeys.json', JSON.stringify(head));
    const refused = run({ PR_BODY: '' });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(`${target.id} is on the base`));
    const retired = run({ PR_BODY: `Journey-retired: ${target.id} (OWNER 183)` });
    assert.equal(retired.status, 0, retired.stderr);
    const noOwner = run({ PR_BODY: `Journey-retired: ${target.id}` });
    assert.equal(noOwner.status, 1);
    const missingRef = spawnSync(process.execPath, [SCRIPT, '--base-ref', 'nope'], { cwd: dir, encoding: 'utf8' });
    assert.equal(missingRef.status, 1, 'a base ref that does not exist fails rather than read an empty base');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the script: judges against the main the checkout was built on, so main adding a journey later is not a drop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-list-guard-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    const put = (p, text) => {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
    };
    const commit = (journeys, msg) => {
      put('docs/roadmap/journeys.json', JSON.stringify(journeys));
      git('add', '.');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg);
    };
    git('init', '-q', '-b', 'main');
    const older = withoutJourney();
    commit(older, 'older main');
    git('checkout', '-q', '-b', 'pr');
    put('pr.txt', 'the pull request');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'pull request');
    git('checkout', '-q', '--detach', 'main');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    const merge = git('rev-parse', 'HEAD').toString().trim();
    git('checkout', '-q', 'main');
    commit(JOURNEYS, `main adds ${target.id}`);
    git('checkout', '-q', '--detach', merge);
    const run = () =>
      spawnSync(process.execPath, [SCRIPT, '--base-ref', 'main'], {
        cwd: dir,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, PR_BODY: '' },
      });
    const behind = run();
    assert.equal(behind.status, 0, behind.stderr);
    assert.doesNotMatch(behind.stderr, new RegExp(target.id));
    const dropped = older.filter((j) => j.id !== older[0].id);
    put('docs/roadmap/journeys.json', JSON.stringify(dropped));
    const refused = run();
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(`${older[0].id} is on the base and this pull request removes it`));
    assert.doesNotMatch(refused.stderr, new RegExp(`${target.id} is on the base`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planted: a journey marked later (custody) at Order 1 fails; at Order 2 it passes and stays live', async () => {
  const head = copy();
  const j = head.find((x) => !x.parked && !x.deferred && x.order === 1);
  j.later = 'custody';
  const v = await verdict(head);
  assert.equal(v.ok, false);
  assert.ok(
    v.lines.some((l) => l.endsWith(`${j.id} is later (custody) at Order 1; Order 1 is the launch wedge, so give it Order 2 or 3`)),
    v.lines.join('\n'),
  );
  j.order = 2;
  assert.deepEqual(await verdict(head), { ok: true, lines: [] });
  j.later = 'one day';
  const odd = await verdict(head);
  assert.equal(odd.ok, false);
  assert.ok(
    odd.lines.some((l) => l.endsWith(`${j.id} is later for "one day"; the only later reason is "custody"`)),
    odd.lines.join('\n'),
  );
});
