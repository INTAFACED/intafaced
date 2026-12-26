// Plants one mistake at a time and says whether the tests of that repair notice it.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const S = 'services/svc-partner-desk', C = 'packages/partner-desk-contract';
const run = (cwd, c) => { try { return { ok: true, out: execSync(c, { cwd, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { ok: false, out: `${e.stdout}${e.stderr}` }; } };
const tsc = [S, 'node ../../tooling/scripts/tsc.mjs -p tsconfig.json'];
const ALL = [
  ['1 closing by hand is allowed outside practice', `${S}/src/domain/statement.ts`, 'if (!isPractice(ctx))\n    throw new Refusal(', 'if (false)\n    throw new Refusal(', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts'],
  ['1 a day can be closed by hand twice', `${S}/drizzle/20261227000000_closed_by_hand.sql`, 'CREATE UNIQUE INDEX statements_one_by_hand', 'CREATE INDEX statements_one_by_hand', [], S, 'npx vitest run test/e2e/close-today.test.ts'],
  ['9 a day closed by hand goes on telling its hours', `${S}/src/domain/for-leader.ts`, 'isClosed ? NOTHING_YET : await todayOf(ctx, desk, now)', 'isClosed && !isClosed ? NOTHING_YET : await todayOf(ctx, desk, now)', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts'],
  ['8 an empty day before stands in the way of today', `${S}/src/domain/statement.ts`, 'return waiting ? Number(waiting.from_ms) : now - (now % DAY_MS);', 'return waiting ? Number(waiting.from_ms) : now - (now % DAY_MS) - DAY_MS;', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts'],
  ['8 today goes before the day that is over', `${S}/src/domain/statement.ts`, 'return waiting ? Number(waiting.from_ms) : now - (now % DAY_MS);', 'return waiting && !waiting ? 0 : now - (now % DAY_MS);', [tsc], S, 'npx vitest run test/e2e/close-today.test.ts'],
  ['2 the list of orders clears an open one', `${S}/page/last-order.js`, "      return (last?.id && orders.find((o) => o.id === last.id)) || null;", "      const is = (last?.id && orders.find((o) => o.id === last.id)) || null;\n      if (is && !inDoubt(is)) entries.remove(last.key);\n      return is;", [], S, 'npx vitest run page/last-order.test.ts'],
  ['2 an answer clears it before it was read', `${S}/page/last-order.js`, "    entries.set(last.key, { key: last.key, order: last.order, id: order.id });\n    mine = null;", "    entries.remove(last.key);\n    mine = null;", [], S, 'npx vitest run page/last-order.test.ts'],
  ['3 one member for all groups', `${S}/page/person.js`, "if (side === 'leader' || !isPractice()) return side;", 'return side;', [], S, 'npx vitest run page/person.test.ts'],
  ['3 the way back asks for a new sign-in', `${S}/page/person.js`, "  await signIn(madeWallet(slot, ask));\n  return true;", '  return false;', [], S, 'npx vitest run page/person.test.ts'],
  ['4 an apostrophe is refused', `${C}/src/schemas.ts`, "@()'\"‘’", '@()', [[C, 'pnpm build']], C, 'npx vitest run src/group-name.test.ts'],
  ['4 a refusal names the field', `${S}/src/app.ts`, "inWords(path, value), { field", "`${path.join('.')}: ${message}`, { field", [tsc], S, 'npx vitest run test/e2e/refusals.test.ts'],
  ['4 the exchange’s own text reaches the screen', `${S}/page/said.js`, "  if (!text) return null;", "  if (!text) return null;\n  if (text) return text;", [], S, 'npx vitest run page/said.test.ts'],
  ['6 a name that pretends is let through', `${S}/src/domain/pretends.ts`, 'boolean => OURS.some(', 'boolean => false && OURS.some(', [], S, 'npx vitest run src/domain/pretends.test.ts'],
  ['6 the address of nobody is let through', `${S}/src/domain/split.ts`, 'isNobodys(', 'false && isNobodys(', [tsc], S, 'npx vitest run test/e2e/refusals.test.ts'],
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
