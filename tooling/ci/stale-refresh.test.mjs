import assert from 'node:assert/strict';
import { test } from 'node:test';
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

const run = async (pulls, { main = WALLET, paths = {}, update = { ok: true, status: 202 }, compare } = {}) => {
  const updated = [];
  const read = [];
  const lines = await refresh({
    repo: REPO,
    io: {
      openPulls: async () => pulls,
      files: async (n) => {
        read.push(n);
        return paths[n] ?? WALLET;
      },
      compare: compare ?? (async () => ({ status: 'diverged', ahead_by: 1, files: main.map((filename) => ({ filename })) })),
      updateBranch: async (p) => {
        updated.push(p.number);
        return update;
      },
    },
  });
  return { lines, updated, read };
};

// Catches: an armed pull request that waits for its whole check run only to be refused as stale (project-state#5207), which the seal's own tests miss.
test('a merge brings the armed pull requests it crosses up to date, and no other', async () => {
  const r = await run([pr(1), pr(2)], { paths: { 2: ['services/svc-notify/src/index.ts'] } });
  assert.deepEqual(r.updated, [1]);
  assert.match(r.lines.join(), /^#1: brought up to date with main; stale main: main moved 1 commit/);
});

// Catches: a push to a branch its chat is still editing, or to one nobody asked to merge, which no seal test covers.
test('only a pull request its own chat armed is ever written to', async () => {
  const r = await run([
    pr(1, { auto_merge: null }),
    pr(2, { draft: true }),
    pr(3, { base: { ref: 'other' } }),
    pr(4, { head: { sha: 'a'.repeat(40), ref: 'x', repo: { full_name: 'someone/fork' } } }),
    pr(5, { head: { sha: 'b'.repeat(40), ref: 'revert/auto-0123456789', repo: { full_name: REPO } } }),
    pr(6, { labels: [{ name: 'parked' }] }),
  ]);
  assert.deepEqual([r.updated, r.read, r.lines], [[], [], []]);
});

// Catches: a refresh that stops at the first conflict or writes when main can't be read, which the updater's own tests miss.
test('a conflict is left to its builder, and an unreadable main changes nothing', async () => {
  const c = await run([pr(1), pr(2)], { update: { ok: false, status: 422, message: 'merge conflict between base and head' } });
  assert.deepEqual(c.updated, [1, 2]);
  assert.match(c.lines[0], /it conflicts with main/);
  const down = await run([pr(1)], {
    compare: async () => {
      throw new Error('HTTP 502');
    },
  });
  assert.deepEqual([down.updated, down.lines], [[], []]);
});
