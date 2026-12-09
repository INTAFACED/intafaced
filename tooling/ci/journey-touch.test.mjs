// node --test tooling/ci/journey-touch.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANARY,
  RUN_FILE,
  checkoutJourneyTexts,
  journeyTouch,
  namedInputs,
  namedJourneyIds,
  pathKind,
  pullPick,
  browserKept,
  readBelowBrowser,
  belowBrowserAt,
} from './journey-touch.mjs';
import { JOURNEY_TEST } from './journey-seal.mjs';
import { reachSelect } from './journey-reach-map.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HEAD = 'a'.repeat(40);

// ---- The classifier ----

// ---- Factory scripts and git hooks (FACTORY_SCRIPTS, .githooks): what no journeys run reaches ----

// ---- The touched-journeys verdict (journey-seal.mjs judgeTouchedRun) ----

// ---- The seal on a pull request: the four planted cases the gate must hold, and their passing twins ----

const product = ['services/svc-bank/src/cards.ts', 'apps/customer/src/features/bank/Cards.tsx'];

// ---- 14 Nov 2026 (project-state rows d64, d68): the four paths that sent named journey pull requests to all 32 shards ----

// ---- U4 C3 piece 1: a pull request runs what it touches, with no dispatch ----

const pick = (target, over = {}) => ({ head: HEAD, pr: 7, mode: 'run', target, named: '', named_read: true, ...over });

// ---- 14 Nov 2026 (project-state row d64): a selection runs every file of each journey it selects ----

// The named rule's reach (17 Nov 2026): four real pull requests that each named one journey, ran only it and the
// always-run files, merged green, and broke another journey on main (the revert in brackets). The fixture holds each
// one's changed paths (git diff of its merge), title and branch, the journey files at its merge, which of its service
// files subscribe to bus events, the journey files using its stack file (stackImporters), and the slice of the committed
// touched-journeys map those paths read. Named-only (main before this change) leaves the broken journey out; asking the
// map as well makes each one full, so the journey it broke runs on its own pull request.
const REPLAY = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-named-reach.json', import.meta.url), 'utf8'));

const replayInputs = (c) => {
  const journeyFiles = new Set(c.journeyFiles);
  const ids = namedJourneyIds({ title: c.title, branch: c.branch });
  const named = namedInputs({ ids, journeyFiles, ...(c.importers ? { importers: () => c.importers } : {}) });
  const reach = {
    map: REPLAY.map,
    behind: 0,
    journeyFiles,
    subscribes: (p) => c.subscribes.includes(p),
    head: null,
    mode: 'reach',
  };
  return { named, reach };
};
const runsBroken = (t, broken) =>
  t.mode === 'full' || t.files.some((f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1] === broken);

test('a named pull request the map narrows runs its named journeys, its changed journey files, what the map selects and its always-run list', () => {
  const c = REPLAY.cases[0];
  const { named, reach } = replayInputs(c);
  // The one product path of #8113 the map narrows (57 recorded journey files), alone.
  const paths = ['apps/customer/src/features/account/Promotions.tsx', 'apps/customer/tests/real-app/J-campaigns-06.pw.mjs'];
  const t = journeyTouch(paths, () => true, reach, named);
  assert.equal(t.mode, 'files');
  const sel = reachSelect({ map: REPLAY.map, paths: [paths[0]], behind: 0, atHead: reach.journeyFiles, mode: 'reach' });
  assert.equal(sel.mode, 'files');
  for (const f of [...sel.files, ...named.files]) assert.ok(t.files.includes(f), f);
  // The map's always-run journeys (its `full` list): no record says they miss what changed, so they run (#8851).
  const always = Object.keys(REPLAY.map.full).filter((f) => reach.journeyFiles.has(f));
  assert.ok(always.length, 'the fixture has an always-run journey at the head');
  for (const f of always) assert.ok(t.files.includes(f), f);
  assert.match(
    t.named,
    /it names J-campaigns-06, so its 1 product path\(s\) run J-campaigns-06\.pw\.mjs and the \d+ journey file\(s\) the touched-journeys map says reach them/,
  );
  assert.ok(
    t.reach?.some((l) => /journey file\(s\) the map can't speak for run with every change/.test(l)),
    JSON.stringify(t.reach),
  );
  // Without the map (unreadable), the named rule stands as before: it never runs less.
  assert.deepEqual(journeyTouch(paths, () => true, null, named).files, named.files);
  // A map that can't speak (switched off) makes it full, never narrower.
  assert.equal(journeyTouch(paths, () => true, { ...reach, mode: 'off' }, named).mode, 'full');
});

// intafaced #8851: five named pull requests whose own journeys run left out the journey they broke on main, each
// replayed with the touched-journeys map of its own hour (the newest one main's map workflow built before its last pull
// request run, or the committed one when newer: builtMap, newerMap), its changed product and journey paths, the journey
// files and the head texts loadersReach reads at its head, and only the map's entries the pick reads. #8802 also changed
// `sources.mjs`, then a journey helper and since shared setup (full), so it is `left` out to replay the product cause.
// #8802 (J-wallet-01, red on main 18 Nov) and #8495 (J-agents-12) broke a journey on the map's `full` list, which a named
// run left out until this change; #8542, #8153 and #8113 go full by the 17 Nov route.
const ALWAYS = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-always-run.json', import.meta.url), 'utf8'));

const hourInputs = (c) => {
  const journeyFiles = new Set(c.journeyFiles);
  const named = namedInputs({ ids: namedJourneyIds({ title: c.title, branch: c.branch }), journeyFiles });
  const head = c.head && {
    texts: new Map(c.head.texts),
    dirs: new Map(c.head.dirs.map(([d, s]) => [d, new Set(s)])),
    based: new Set(c.head.based),
  };
  return { named, reach: { map: c.map, behind: 0, journeyFiles, subscribes: (p) => c.subscribes.includes(p), head, mode: 'reach' } };
};

test('replay, 5 named pull requests with the map of their hour (#8802, #8495, #8542, #8153, #8113): the journey each broke runs', () => {
  assert.deepEqual(
    ALWAYS.cases.map((c) => [c.number, c.broken]),
    [
      [8802, 'J-wallet-01'],
      [8495, 'J-agents-12'],
      [8542, 'J-copy-bots-otc-03'],
      [8153, 'J-cex-spot-17'],
      [8113, 'J-campaigns-01'],
    ],
  );
  for (const c of ALWAYS.cases) {
    const { named, reach } = hourInputs(c);
    assert.ok(named, `#${c.number} names a journey with a file at its head`);
    const t = journeyTouch(c.paths, () => true, reach, named);
    assert.equal(
      runsBroken(t, c.broken),
      true,
      `#${c.number}: ${c.broken} runs on its own pull request (${t.mode}, ${t.files.length} files)`,
    );
  }
  // #8802 as it ran: 327 journey files, J-wallet-02 to -07 and not J-wallet-01, which sat on the map's `full` list (its
  // afterAll record never came in run 44186476434). Now that list runs with it, and the pick holds every journey: full.
  const c = ALWAYS.cases[0];
  assert.match(c.map.full['J-wallet-01.pw.mjs'], /afterAll record never came/);
  const { named, reach } = hourInputs(c);
  const sel = reachSelect({
    map: c.map,
    paths: c.paths.filter((p) => !RUN_FILE.test(p)),
    behind: 0,
    atHead: reach.journeyFiles,
    head: reach.head,
    mode: 'reach',
  });
  assert.equal(sel.mode, 'full', JSON.stringify(sel.because ?? sel.why));
  assert.equal(journeyTouch(c.paths, () => true, reach, named).mode, 'full');
  // #8495: J-agents-12 is on its hour's `full` list too, so it runs even where every changed path narrows.
  assert.ok(ALWAYS.cases[1].map.full['J-agents-12.pw.mjs']);
});

// ---- project-state#3377: no pull request runs the full suite (pullPick) ----

const BOUND_HEAD = new Set([...CANARY, 'J-bank-13.pw.mjs', 'J-agents-12.pw.mjs', 'J-new-01.pw.mjs', 'J-wallet-05.pw.mjs']);
const BOUND_MAP = {
  v: 1,
  mode: 'reach',
  runs: [{ id: 1 }, { id: 2 }, { id: 3 }],
  journeys: [...BOUND_HEAD].filter((f) => f !== 'J-new-01.pw.mjs'),
  full: { 'J-agents-12.pw.mjs': 'no run speaks for it' },
};
const boundReach = { map: BOUND_MAP, behind: 0, journeyFiles: BOUND_HEAD, mode: 'reach' };

// #11139: PR #11136's second run on an unchanged head (run 46006107912) ran main's journey-touch.mjs, whose CANARY had
// gained J-cex-spot-01-hl-venue.pw.mjs (62be92b2a5, #11135) after the head; the bounded set asked for it, and
// journey-shards.mjs's Plan threw "not a journey file under apps/customer/tests/real-app". A map built on that newer
// main may name such a file among its `full` journeys too (alwaysRun).
test('pullPick: the bounded set never asks for a journey file main added after the head (#11139)', async () => {
  const { targetFiles } = await import('../scripts/journey-shards.mjs');
  const added = 'J-cex-spot-01-hl-venue.pw.mjs';
  assert.ok(CANARY.includes(added), 'the past mistake: a CANARY file main added');
  const head = new Set([...BOUND_HEAD].filter((f) => f !== added));
  const newer = { ...BOUND_MAP, full: { ...BOUND_MAP.full, 'J-later-01.pw.mjs': 'no run speaks for it' } };
  const reach = { ...boundReach, map: newer, journeyFiles: head };
  const paths = ['tooling/scripts/local-test-market.mjs'];
  const pick = pullPick(paths, journeyTouch(paths), { reach });
  assert.equal(pick.mode, 'files');
  for (const f of [added, 'J-later-01.pw.mjs']) assert.ok(!pick.files.includes(f), `${f}: ${pick.files.join(' ')}`);
  assert.ok(pick.files.includes('J-agents-12.pw.mjs'), 'a full journey the head holds still runs');
  for (const f of CANARY.filter((f) => f !== added)) assert.ok(pick.files.includes(f), `${f}: the CANARY the head holds`);
  // The Plan step's own check on the head's journey files: it plans, never throws.
  assert.deepEqual(targetFiles(pick.files.join(' '), [...head]), pick.files);
  // A CANARY file the pull request removes is still asked for: that run can't plan and its seal holds.
  const removes = ['tooling/scripts/local-test-market.mjs', `apps/customer/tests/real-app/${added}`];
  assert.ok(pullPick(removes, journeyTouch(removes), { atHead: () => false, reach }).files.includes(added));
});

test('#14603: the pick reads the pull request as it is now, never the event count a base change leaves stale', async () => {
  // The workflow's pick step takes its paths from pullPaths and never from the event's changed_files.
  const wf = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(wf, /pull_request\.changed_files/);
  assert.match(wf, /journey-touch\.mjs" --pull-files "\$PR" "\$list"/);
  const { pullPaths } = await import('./journey-touch.mjs');
  assert.equal(typeof pullPaths, 'function', 'journey-touch.mjs reads the pull request through pullPaths');
  const sha = 'a'.repeat(40);
  const listing = [{ filename: 'a.ts' }, { filename: 'b.ts', previous_filename: 'old-b.ts' }, { filename: 'c.ts' }];
  // #14599 after its base moved from fix/14571 to main: the event still said 26 changed files, GitHub listed 3, whole.
  const fake =
    ({ head = sha, files = listing } = {}) =>
    async (path) => {
      if (path === '/repos/o/r/pulls/7') return { head: { sha: head }, changed_files: 26 };
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1]);
      return files.slice((page - 1) * 100, page * 100);
    };
  assert.deepEqual(await pullPaths(fake(), 'o/r', 7, sha), ['a.ts', 'b.ts', 'old-b.ts', 'c.ts']);
  // A head that moved since this checkout, or no checkout sha: the listing is another head's, so it fails closed.
  await assert.rejects(pullPaths(fake({ head: 'b'.repeat(40) }), 'o/r', 7, sha), /not this run's checkout/);
  await assert.rejects(pullPaths(fake(), 'o/r', 7, ''), /not this run's checkout/);
  // 3,000 files or more, which GitHub can't list whole: fails closed, as before.
  const many = Array.from({ length: 3000 }, (_, i) => ({ filename: `f${i}.ts` }));
  await assert.rejects(pullPaths(fake({ files: many }), 'o/r', 7, sha), /3,000 files/);
});

// #13815 (the pull request half of project-state#4354): a step may be proven below the browser, so a pull request's run
// leaves out a journey none of whose steps the proof count keeps in the browser (journey-touch.mjs browserKept). The bar:
// the last 20 pull requests merged before it (fixtures/journey-touch-browser-kept.json), replayed through the touch job's
// rules with the committed map and this checkout's journey files. Each new pick is the old one with the below-browser
// journeys taken out, but those it changes or names and the CANARY, and no browser-kept journey the map records reaching
// a changed path is dropped. keptProblems names any pick that breaks that, and a planted pick that drops one shows it.
const KEPT = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-browser-kept.json', import.meta.url), 'utf8'));
const idOfFile = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];

/**
 * Why the pick `after` (with the rule) is not `before` (without it) less its below-browser journeys, a full change's
 * too: the rule never adds a file (8 Dec 2026: adding every browser-kept file to a full change ran 199 on one CI
 * script, #14700): problem lines.
 */
function keptProblems({ before, after, below, keep, reached }) {
  const a = new Set(after.files ?? []);
  const b = new Set(before.files ?? []);
  const out = [];
  for (const f of a) if (!b.has(f)) out.push(`${f} runs with the rule but not without it`);
  for (const f of b) {
    if (a.has(f)) continue;
    if (!below.has(idOfFile(f))) out.push(`${f}: a browser-kept journey is left out`);
    else if (keep.has(f)) out.push(`${f}: a journey file it changes or names, or the CANARY, is left out`);
  }
  for (const f of reached)
    if (b.has(f) && !a.has(f) && !below.has(idOfFile(f))) out.push(`${f}: the map records it reaching a changed path, and it is left out`);
  return out;
}

async function replayKept() {
  const { loadMap } = await import('./journey-reach-map.mjs');
  const { UNTIMED_STEP_MS, planShards, shardTarget, stepCounts, targetedShards } = await import('../scripts/journey-shards.mjs');
  const dir = join(ROOT, 'apps/customer/tests/real-app');
  const journeyFiles = new Set(readdirSync(dir).filter((f) => JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`)));
  const steps = stepCounts(dir, [...journeyFiles]);
  const durations = new Map([...journeyFiles].map((f) => [f, Math.max(1, steps.get(f)) * UNTIMED_STEP_MS]));
  const map = loadMap();
  const reach = { map, behind: 0, journeyFiles, subscribes: () => false, head: null, mode: 'reach' };
  const atHead = (p) => !RUN_FILE.test(p) || journeyFiles.has(RUN_FILE.exec(p)[1]);
  const below = new Set(KEPT.belowBrowser);
  const shards = (pick) => {
    const files = (pick.mode === 'files' ? pick.files : []).filter((f) => durations.has(f));
    if (!files.length) return { shards: 0, minutes: 0 };
    const n = targetedShards(files, durations, shardTarget(durations), 40 * 60_000, true);
    planShards(files, durations, n);
    return { shards: n, minutes: Math.round(files.reduce((t, f) => t + durations.get(f), 0) / 60_000) };
  };
  return KEPT.prs.map((pr) => {
    const named = namedInputs({ ids: namedJourneyIds({ title: pr.title, branch: pr.branch }), journeyFiles });
    const touch = journeyTouch(pr.paths, atHead, reach, named);
    const before = pullPick(pr.paths, touch, { atHead, reach, named });
    const after = pullPick(pr.paths, touch, { atHead, reach, named, below });
    const keep = new Set([
      ...pr.paths.filter((p) => RUN_FILE.test(p) && atHead(p)).map((p) => RUN_FILE.exec(p)[1]),
      ...(named?.files ?? []),
      ...CANARY,
    ]);
    const product = pr.paths.filter((p) => pathKind(p).product);
    const sel = product.length ? reachSelect({ map, paths: product, behind: 0, atHead: journeyFiles, mode: 'reach' }) : null;
    const reached = sel?.mode === 'files' ? sel.files : [];
    return { pr, touch, before, after, keep, reached, below, was: shards(before), now: shards(after) };
  });
}

test('replay, the last 20 merged pull requests (#13815): each runs its old pick less the journeys proven below the browser, and keeps every browser-kept one', async () => {
  const rows = await replayKept();
  assert.equal(rows.length, 20);
  const sum = (k, f) => rows.reduce((t, r) => t + r[k][f], 0);
  let fewer = 0;
  for (const r of rows) {
    assert.deepEqual(keptProblems(r), [], `#${r.pr.number}`);
    if ((r.after.files ?? []).length < (r.before.files ?? []).length) fewer += 1;
    // What it leaves out is said, so the run's log and the seal name it.
    if ((r.after.files ?? []).length < (r.before.files ?? []).length) assert.match(r.after.belowBrowser, /browser-kept rule, #13815/);
  }
  // Fails on journey-touch.mjs before #13815, which ignored the list: no pick shrank.
  assert.ok(fewer >= 5, `${fewer} of 20 picks leave a below-browser journey out`);
  // The shards each run is planned in, before and after (the planner's count with every step untimed), for the PR body.
  assert.ok(sum('now', 'shards') < sum('was', 'shards'), `${sum('was', 'shards')} to ${sum('now', 'shards')} shards`);
  assert.ok(sum('now', 'minutes') < sum('was', 'minutes'), `${sum('was', 'minutes')} to ${sum('now', 'minutes')} journey minutes`);
  // The planted fault: a pick that drops one browser-kept journey the old pick ran is named.
  const r = rows.find((x) => (x.after.files ?? []).some((f) => !x.below.has(idOfFile(f)) && !x.keep.has(f) && idOfFile(f)));
  assert.ok(r, 'a pick with a browser-kept journey outside its changed, named and CANARY files');
  const victim = r.after.files.find((f) => !r.below.has(idOfFile(f)) && !r.keep.has(f) && idOfFile(f));
  const planted = { ...r, after: { ...r.after, files: r.after.files.filter((f) => idOfFile(f) !== idOfFile(victim)) } };
  assert.match(keptProblems(planted).join('\n'), new RegExp(`${victim.replace(/[.]/g, '\\.')}: a browser-kept journey is left out`));
});

test('browserKept: a below-browser journey goes with all its files, unless the pull request changes, names or canaries it; no list, no change', () => {
  const below = new Set(['J-academy-01', 'J-lend-02']);
  const files = ['J-academy-01.pw.mjs', 'J-academy-01-more.pw.mjs', 'J-lend-02.pw.mjs', 'J-wallet-01.pw.mjs', 'rooms-fit.pw.mjs'];
  assert.deepEqual(browserKept(files, below), {
    files: ['J-wallet-01.pw.mjs', 'rooms-fit.pw.mjs'],
    left: ['J-academy-01.pw.mjs', 'J-academy-01-more.pw.mjs', 'J-lend-02.pw.mjs'],
  });
  // One file of a journey kept keeps its siblings (a targeted run's verdict needs every file of a journey it runs).
  assert.deepEqual(browserKept(files, below, new Set(['J-academy-01-more.pw.mjs'])).left, ['J-lend-02.pw.mjs']);
  assert.deepEqual(browserKept(files, null), { files, left: [] });
  // pullPick: a files pick of below-browser journeys alone runs nothing; the CANARY and changed files always run.
  const only = { mode: 'files', full: [], files: ['J-lend-02.pw.mjs'] };
  assert.equal(pullPick(['services/svc-lend/src/x.ts'], only, { below }).mode, 'none');
  assert.deepEqual(pullPick(['apps/customer/tests/real-app/J-lend-02.pw.mjs'], only, { below }).files, ['J-lend-02.pw.mjs']);
  const canary = { mode: 'files', full: [], files: [...CANARY] };
  assert.deepEqual(pullPick([], canary, { below: new Set(CANARY.map(idOfFile)) }).files, [...CANARY]);
});

test('readBelowBrowser: a list off its shape is no list, so nothing is left out; the committed list reads', () => {
  assert.equal(readBelowBrowser('not json'), null);
  assert.equal(readBelowBrowser(JSON.stringify({ steps: [] })), null);
  assert.equal(readBelowBrowser(JSON.stringify({ belowBrowser: [] })), null);
  assert.equal(readBelowBrowser(JSON.stringify({ belowBrowser: ['J-x-01', 'rooms-fit'] })), null);
  assert.deepEqual([...readBelowBrowser(JSON.stringify({ belowBrowser: ['J-x-01'] }))], ['J-x-01']);
  const here = belowBrowserAt(ROOT);
  assert.ok(here && here.size > 0, 'tooling/ci/proven-steps.json holds belowBrowser');
  assert.equal(belowBrowserAt('/nonexistent'), null);
  // Every journey file's steps are its own journey's, so a file's name says which journey it keeps or leaves out.
  for (const [f, t] of checkoutJourneyTexts(ROOT) ?? []) {
    const id = idOfFile(f);
    if (!id) continue;
    const other = [...t.matchAll(/['"`](J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+) #\d+/g)].map((m) => m[1]).find((x) => x !== id);
    assert.equal(other, undefined, `${f} holds a step of ${other}: the browser-kept rule reads a file's journey from its name`);
  }
});
