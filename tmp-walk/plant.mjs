// Plants one mistake at a time and says whether the tests of that repair notice it.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const S = 'services/svc-partner-desk', C = 'packages/partner-desk-contract';
const run = (cwd, c) => { try { return { ok: true, out: execSync(c, { cwd, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { ok: false, out: `${e.stdout}${e.stderr}` }; } };
const tsc = [S, 'node ../../tooling/scripts/tsc.mjs -p tsconfig.json'];
const ALL = [
  ['a a second set of made-up people', `${S}/drizzle/20261227080000_made_up.sql`, 'CREATE UNIQUE INDEX members_one_made_up_set', 'CREATE INDEX members_one_made_up_set', [], S, 'npx vitest run test/e2e/practice.test.ts'],
  ['a the list keeps quiet about who is made up', `${S}/src/domain/for-leader.ts`, 'madeUp: r.made_up,', 'madeUp: r.made_up && !r.made_up,', [tsc], S, 'npx vitest run test/e2e/practice.test.ts'],
  ['a the sum of a day keeps quiet about it', `${S}/src/domain/for-leader.ts`, '.filter((f) => madeUp.has(f.account))', '.filter((f) => madeUp.has(f.orderId))', [tsc], S, 'npx vitest run test/e2e/practice.test.ts'],
  ['b made-up people are cover', `${S}/src/domain/for-leader.ts`, 'count(DISTINCT m.account) FILTER (WHERE m.made_up IS NULL)::int', 'count(DISTINCT m.account)::int', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts -t made-up'],
  ['c an order that never left holds up the close', `${S}/src/domain/statement.ts`, "${byHand ? tx`AND NOT ${neverLeft(tx)}` : tx``}", '', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts -t "never sent"'],
  ['c nobody says until when it waits', `${S}/src/domain/statement.ts`, "return order ? toMs +", 'return order && !order ? toMs +', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts -t "by when"'],
  ['d a day counts beside any total', `${S}/page/day-book.js`, 'if (known?.beside === beside) {', 'if (known) {', [], S, 'npx vitest run page/day-book.test.ts'],
  ['d the total and the days are not held against each other', `${S}/page/day-book.js`, '|| tries === TRIES)', '|| tries >= 1)', [], S, 'npx vitest run page/day-book.test.ts'],
  ['e with real money the running day has a number', `${S}/src/domain/for-leader.ts`, "if (ctx.env.PARTNER_DESK_PRACTICE !== 'on') return NOTHING_YET;\n  const known", 'const known', [tsc], S, 'npx vitest run test/e2e/leader.test.ts -t "has no number"'],
  ['f "exactly" beside a difference', `${S}/src/domain/for-leader.ts`, '? MATCHED : BUT_FOR_ROUNDING', '? MATCHED : MATCHED', [], S, 'npx vitest run src/domain/for-leader.test.ts'],
  ['f a name in small capitals', `${S}/src/domain/pretends.ts`, 'ᴀλʌ', 'λʌ', [], S, 'npx vitest run src/domain/pretends.test.ts'],
  ['f a name that speaks for the exchange', `${S}/src/domain/pretends.ts`, 'pair.every(', 'pair.length === 0 && pair.every(', [], S, 'npx vitest run src/domain/pretends.test.ts'],
  ['f a press that bought nothing keeps quiet', `${S}/page/last-order.js`, 'foundOther = unclear() !== null;\n        if (foundOther) return askNow();', 'if (unclear() !== null) return askNow();', [], S, 'npx vitest run page/last-order.test.ts'],
];
let bad = 0;
const green = new Map();
/** A test that fails without the mistake proves nothing about it. */
const greenWithout = (cwd, test) => { if (!green.has(test)) { const r = run(cwd, test); green.set(test, r.ok); if (!r.ok) console.log('FAIL without any mistake:', test, r.out.slice(-600)); } return green.get(test); };
for (const [what, file, from, to, build, cwd, test] of ALL.filter((x) => !process.argv[2] || x[0].startsWith(process.argv[2]))) {
  const was = readFileSync(file, 'utf8');
  if (was.split(from).length !== 2) { console.log('FAIL', what, '— the place to plant it was not found'); bad++; continue; }
  if (!greenWithout(cwd, test)) { bad++; continue; }
  writeFileSync(file, was.replace(from, () => to));
  const built = build.map(([d, c]) => run(d, c)).find((x) => !x.ok), r = built ?? run(cwd, test);
  const names = [...r.out.matchAll(/(?:×|FAIL)\s+(.{10,150})/g)].map((m) => m[1].trim()).slice(0, 3);
  const caught = !built && !r.ok && /Tests\s+.*failed/.test(r.out);
  if (!caught) bad++;
  console.log(caught ? 'PASS caught:' : 'FAIL not caught:', what, '|', names.join(' || ') || r.out.slice(-300));
  writeFileSync(file, was);
  for (const [d, c] of build) run(d, c);
}
process.exit(bad ? 1 : 0);
