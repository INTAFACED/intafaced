// Puts one small mistake after the other into the reader or the sentences, runs only the tests that judge it, and says which stayed green.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
const A = 'apps/customer/src/next/', F = 'packages/address-reader/src/followed.ts', W = 'services/svc-follow/src/follows.ts';
const LAW = ['apps/customer', ['src/next/none-is-an-answer.test.tsx']], READER = ['packages/address-reader', []], FOLLOWS = ['services/svc-follow', ['test/follows.test.ts']];
const I = `${A}live/money/ideas.ts`, B = `${A}base/also.ts`;
const PLANTS = {
  law: [
    ['remembered none', LAW, I, 'one.failure ? AWAY : LOADING', 'known?.length === 0 ? { value: NONE, at: 0 } : one.failure ? AWAY : LOADING'],
    ['old counts as now', LAW, I, "...(one.failure || one.unsure ? { late: true } : {})", ''],
    ['unread can lose its limit', LAW, B, 'if (run.holds === null || run.leaving) return null;', 'if (run.holds === null || run.leaving) return run.limits.day;'],
    ['bare can lose its limit', LAW, B, 'if (atStops === null || !tradesItself(run)) return atStops;', 'if (atStops === null) return run.limits.day;\n  if (!tradesItself(run)) return atStops;'],
    ['past its limit loses nothing', LAW, B, 'return most(left, atStops);', "return most(left, '0');"],
    ['what it won can’t go', LAW, B, ': least(add(run.limits.day, run.made.today), inAll)', ': least(run.limits.day, inAll)'],
    ['a copy has a day limit', LAW, B, "run.what === 'copy' ? inAll : ", ''],
    ['what it made is not known', LAW, B, 'if (!run.made) return null;', 'if (!run.made) return run.limits.day;'],
    ['loading is none', LAW, B, "return { ...NONE, ideasRead: 'reading', coming: true }", 'return NONE'],
    ['unknown is none', LAW, B, "return { ...NONE, unread: [ALL_OF_IT], ideasUnread: true, ideasRead: 'unread' }", 'return NONE'],
    ['go while loading', LAW, B, 'if (also.coming) return undefined;', ''],
    ['nothing is open beside an idea', LAW, B, 'also.ideas.length ? ofAccount(walk.line) : walk.line', 'walk.line'],
    ['stopped holds nothing', LAW, B, "|| (run.state === 'over' && !!run.holds?.length)", ''],
    ['none despite doubts', LAW, `${A}base/also-said.ts`, '!holdersOf(also, coin).length && !doubtsOf(also).length', '!holdersOf(also, coin).length'],
    ['no service before it was read', LAW, `${A}live/also.ts`, "if (!('value' in beside)) return beside;", "if (!('value' in beside)) return undefined;"],
    ['one that leaves can go', LAW, B, '  if (leaves)\n', '  if (leaves && leaves.run.id === null)\n'],
  ],
  moved: [
    ['loading is none', LAW, B, "return { ...NONE, ideasRead: 'reading', coming: true }", 'return NONE'],
    ['unknown is none', LAW, B, "return { ...NONE, unread: [ALL_OF_IT], ideasUnread: true, ideasRead: 'unread' }", 'return NONE'],
    ['none despite doubts', LAW, `${A}base/also-said.ts`, '!holdersOf(also, coin).length && !doubtsOf(also).length', '!holdersOf(also, coin).length'],
  ],
  reader: [
    ['a number proves itself', READER, F, '(count > 0 || isAsked)', 'true'],
    ['old counts as fresh', READER, F, 'if (!last || places.atMs > last.atMs) one.heardMs', 'one.heardMs'],
    ['a cut answer freezes the clock', READER, F, 'one.checkedMs = Math.max(one.checkedMs, wholeMs);', 'if (!truncated) one.checkedMs = Math.max(one.checkedMs, wholeMs);'],
    ['the question grows', READER, F, '      untilMs - KEPT_MS,\n', '      0,\n'],
    ['moves stay for ever', READER, F, '[one.fills, one.slices, one.moves]) told.forget', '[one.fills, one.slices]) told.forget'],
    ['begun anew with every question', READER, F, 'Math.max(one.heardMs, one.lookedMs) > SILENT_MS', 'one.heardMs > SILENT_MS'],
    ['a doubt never ends', READER, F, 'if (isExplained || (one.places && sinceMs < one.places.atMs - KEPT_MS))', 'if (isExplained)'],
    ['trades needn’t join', READER, F, "        if (fill.before !== is) {\n", "        if (fill.before === null) {\n"],
    ['asks no more often than before', READER, F, 'Math.min(LATE_MOST_MS, ms * 2)', 'LATE_MS'],
    ['eleven', FOLLOWS, W, 'now.others >= TRADERS_MOST', 'now.others > TRADERS_MOST'],
    ['a rest gives the place back', FOLLOWS, W, 'const KEEPS_PLACE_MS = 24 * 60 * 60_000', 'const KEEPS_PLACE_MS = 60_000'],
    ['going on needs no place', FOLLOWS, W, 'if (await this.isFull(address, tx)) throw new Unread(FULL);', ''],
    ['over keeps the place', FOLLOWS, W, 'SET place_until = LEAST(place_until, ${new Date(this.now())})', 'SET place_until = GREATEST(place_until, ${new Date(this.now())})'],
  ],
};
let green = 0;
for (const [name, [dir, files], file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(file, 'utf8');
  if (text.split(from).length !== 2) { console.log(`NOT PLANTED ${name}: ${text.split(from).length - 1} places`); green += 1; continue; }
  writeFileSync(file, text.replace(from, () => to));
  if (process.argv[3] !== 'dry') {
    if (dir === 'services/svc-follow' || file !== F) void 0;
    const { status, stdout } = spawnSync('../../node_modules/.bin/vitest', ['run', '--reporter=dot', ...files], { cwd: dir, encoding: 'utf8' });
    console.log(`${status ? 'red  ' : 'GREEN'} ${name}: ${stripVTControlCharacters(stdout).match(/Tests .*/)?.[0] ?? '?'} | ${stdout.match(/(?:Assertion)?Error: .*/)?.[0]?.slice(0, 160) ?? ''}`);
    if (!status) green += 1;
  }
  writeFileSync(file, text);
}
console.log(`ENDED ${green} stayed green`);
process.exit(green ? 1 : 0);
