// The test jobs reuse main's turbo cache (#14586). actions/cache finds a branch's own entries before its base's, so a
// pull request that saved under the prefix its test jobs restore got back its own last run's few packages, never
// main's whole set: on run 48061385781 every Tests job built 0 of its packages from cache. main and pull requests
// save under prefixes of their own; the test jobs restore main's alone, and main builds every package they build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const CI = read('.github/workflows/ci.yml');
// The bug-test judges and the year-ahead tests restore only, like CI's own test jobs.
const JUDGES = read('.github/workflows/bug-test-merged.yml');
const AHEAD = read('.github/workflows/year-ahead.yml');
const MERGED = `${JUDGES}\n${AHEAD}`;

/** Every actions/cache step on .turbo/cache: { kind: 'restore' | 'save', key, restoreKeys, job }. */
export function turboCacheSteps(text) {
  const out = [];
  let job = '';
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const j = lines[i].match(/^ {2}([a-z0-9_-]+):\s*$/);
    if (j) job = j[1];
    const m = lines[i].match(/uses: actions\/cache\/(restore|save)@/);
    if (!m) continue;
    const body = [];
    for (let k = i + 1; k < lines.length && !/^\s+- /.test(lines[k]) && /^\s{8,}/.test(lines[k]); k++) body.push(lines[k]);
    const block = body.join('\n');
    if (!/path: \.turbo\/cache/.test(block)) continue;
    out.push({
      kind: m[1],
      job,
      key: block.match(/^\s+key: (.*)$/m)?.[1].trim(),
      restoreKeys: block.match(/^\s+restore-keys: (.*)$/m)?.[1].trim(),
    });
  }
  return out;
}

/** The fault the cache steps hold, or '' when they reuse main's entry as they must. */
export function cacheFault(ci, merged) {
  const steps = turboCacheSteps(ci);
  const saves = steps.filter((s) => s.kind === 'save');
  if (saves.length !== 2 || saves.some((s) => s.job !== 'build')) return 'two saves, in the build job alone';
  const SAVE = (who, when) =>
    `        if: steps.turbo-prune.outputs.tasks != '0' && github.event_name ${when} 'pull_request'\n` +
    `        uses: actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n` +
    `        with:\n          path: .turbo/cache\n          key: turbo-${who}-\${{ runner.os }}-\${{ github.sha }}\n`;
  if (!ci.includes(SAVE('main', '!=')) || !ci.includes(SAVE('pr', '=='))) return 'a pull request and main save under prefixes of their own';
  const MAIN = 'turbo-main-${{ runner.os }}-';
  for (const s of [...steps.filter((x) => x.kind === 'restore' && x.job !== 'build'), ...turboCacheSteps(merged)])
    if (s.restoreKeys !== MAIN) return `job ${s.job} restores ${s.restoreKeys}, not main's entry`;
  const own = steps.filter((x) => x.kind === 'restore' && x.job === 'build').map((s) => s.restoreKeys);
  if (own[0] !== MAIN || own[1] !== 'turbo-pr-${{ runner.os }}-') return "the build job restores main's entry, then its own";
  if (!/if \[ "\$EVENT" = push \]; then pnpm turbo run build '--filter=!\.\/apps\/\*'; fi/.test(ci))
    return 'main builds every package the test jobs build';
  return '';
}

test("the test jobs restore main's entry, which holds every package they build", () => {
  assert.equal(cacheFault(CI, MERGED), '');
  assert.ok(turboCacheSteps(CI).filter((s) => s.kind === 'restore').length >= 4);
});

test('fails (planted): one shared prefix, a test job on its own branch, main building only what changed', () => {
  const planted = [
    // #14629's shape: one prefix for main and pull requests alike.
    CI.replace(/(actions\/cache\/save@[^\n]*\n\s+with:\n\s+path: \.turbo\/cache\n\s+key: )turbo-pr-/, '$1turbo-main-'),
    CI.replace("outputs.tasks != '0' && github.event_name != 'pull_request'", "outputs.tasks != '0'"),
    CI.replace(/(Restore main's turbo cache\n[\s\S]*?restore-keys: )turbo-main-/g, (m, a) => `${a}turbo-pr-`),
    CI.replace('if [ "$EVENT" = push ]; then pnpm turbo run build \'--filter=!./apps/*\'; fi', ''),
    CI.replace(
      "      - name: Restore this pull request's turbo cache",
      "      - name: x\n        uses: actions/cache/save@0 # x\n        with:\n          path: .turbo/cache\n          key: a\n      - name: Restore this pull request's turbo cache",
    ),
  ];
  for (const text of planted) {
    assert.notEqual(text, CI);
    assert.notEqual(cacheFault(text, MERGED), '');
  }
  assert.notEqual(cacheFault(CI, MERGED.replaceAll('turbo-main-', 'turbo-pr-')), '');
  // The year-ahead tests on the prefix #14629 left them.
  const oldAhead = AHEAD.replaceAll('turbo-main-', 'turbo-build-');
  assert.notEqual(oldAhead, AHEAD);
  assert.notEqual(cacheFault(CI, `${JUDGES}\n${oldAhead}`), '');
});
