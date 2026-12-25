import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { building } from './phase.mjs';
import { refresh } from './stale-refresh.mjs';

const REPO = 'INTAFACED/intafaced';
const pr = (number, over = {}) => ({
  number,
  draft: false,
  auto_merge: { merge_method: 'squash' },
  base: { ref: 'main' },
  head: { sha: String(number).repeat(40).slice(0, 40), ref: `fix/${number}`, repo: { full_name: REPO } },
  labels: [],
  ...over,
});
const WALLET = ['services/svc-wallet/src/send.ts'];

const run = async (pulls, { paths = {}, said = 'brought up to date with main', compare, early = false } = {}) => {
  const updated = [];
  const read = [];
  const lines = await refresh({
    repo: REPO,
    early,
    io: {
      get: async () => pulls,
      files: async (n) => {
        read.push(n);
        return paths[n] ?? WALLET;
      },
      compare: compare ?? (async () => ({ status: 'diverged', ahead_by: 1, files: WALLET.map((filename) => ({ filename })) })),
    },
    update: async (p) => {
      updated.push(p.number);
      return said;
    },
  });
  return { lines, updated, read };
};

// Catches: an armed pull request that waits for its whole check run only to be refused as stale (project-state#5207), which the seal's own tests miss.
test('a merge brings the armed pull requests it crosses up to date, and no other', async () => {
  const r = await run([pr(1), pr(2)], { paths: { 2: ['services/svc-notify/src/index.ts'] } });
  assert.deepEqual(r.updated, [1]);
  assert.match(r.lines.join(), /^#1: brought up to date with main; main moved in /);
  const early = await run([pr(1), pr(2)], { early: true });
  assert.deepEqual([early.updated, early.read], [[], []], 'until the launch nobody gets a new round for it');
});

// Catches: a push to a branch its chat is still editing, or to one nobody asked to merge, which no seal test covers.
test('only a pull request its own chat armed is ever written to', async () => {
  const r = await run([
    pr(1, { auto_merge: null }),
    pr(2, { draft: true }),
    pr(4, { head: { sha: 'a'.repeat(40), ref: 'x', repo: { full_name: 'someone/fork' } } }),
    pr(6, { labels: [{ name: 'parked' }] }),
  ]);
  assert.deepEqual([r.updated, r.read, r.lines], [[], [], []]);
});

// Catches: a refresh that stops at the first conflict or writes when main can't be read, which the updater's own tests miss.
test('a conflict is left to whoever opened it, and an unreadable main changes nothing', async () => {
  const c = await run([pr(1), pr(2)], { said: 'it conflicts with main' });
  assert.deepEqual(c.updated, [1, 2]);
  assert.match(c.lines[0], /it conflicts with main/);
  const down = await run([pr(1)], {
    compare: async () => {
      throw new Error('HTTP 502');
    },
  });
  assert.deepEqual([down.updated, down.lines], [[], ['#1: left as it is, HTTP 502']]);
});

// Catches: the switch set to `launch` while main-trust.yml still has no `push` trigger, or booting a no-op runner on every merge during `building`.
test('stale-refresh starts on pushes to main exactly when the switch says launch', () => {
  const text = readFileSync(new URL('../../.github/workflows/main-trust.yml', import.meta.url), 'utf8');
  const starts = /^on:\n(?: .*\n|\n)*? {2}push:\n {4}branches: \[main\]\n/m.test(text);
  assert.equal(starts, !building, 'put the two lines named in main-trust.yml back under `on:`, or take them out');
});
