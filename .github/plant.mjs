// Puts one mistake into the code that the stories judge, to see that they find it. Only on the branch that is never merged.
import { readFileSync, writeFileSync } from 'node:fs';
const T = 'services/svc-trade/src/', S = 'packages/follow-sum/src/own-money.ts', R = `${T}quant/live-run/signal-runs.ts`, D = `${T}quant/live-run/signal-store.ts`;
const LEVERAGE = [`${T}quant/live-run/run-limits.ts`, 'if (compare(leverage, limits.maxLeverage) > 0)', 'if (compare(leverage, limits.maxLeverage * 9n) > 0)'];
const PLANTS = {
  crosses: [[`${T}venue/account-use.ts`, "only === 'gets' ? its.state === 'signing'", "only === 'gets' ? uses.length > 0"]],
  unlisted: [[`${T}quant/live-run/live-runs.ts`, 'return justEnded.has(r.runId) || left.has(r.runId);', 'return justEnded.has(r.runId);']],
  borrows: [[S, 'max(ZERO, own - inUse)', 'max(ZERO, own * 3n - inUse)'], LEVERAGE],
  fee: [[S, "worth + div(mul(worth, feeBps, 'ceil'), 10_000n * SCALE, 'ceil')", 'worth + 0n * feeBps']],
  twice: [[D, "if (onItsWay) return { is: 'waits' };", 'void onItsWay;']],
  second: [[R, 'if (r.startedAt !== null && !(await this.isEmpty(r))) return false;', '']],
  hands: [[`${T}venue/account-use.ts`, 'if (one) throw', 'if (one && !one.isCopy) throw']],
  ideahand: [[`${T}venue/account-use.ts`, 'if (one) throw', "if (one && one.subAccount === '') throw"]],
  stale: [[D, "return here !== seen.get(symbol) || (isPart && sent !== answered) ? { is: 'stale' } : null;", 'return null;']],
  late: [[R, '...(until && { requestDeadline: until.toISOString() }),', '...(until && {}),']],
  coin: [[S, "if (margin !== 'shared' || steps.length === 0) return ZERO;", "if (steps.length === 0) return ZERO;"], [S, 'return tooLittle.length === 0 ? null', 'return tooLittle.length >= 0 ? null']],
  total: [[R, "['total_loss', async () => compare(", "['total_loss', async () => terms.source !== 'trader' && compare("]],
  day: [[R, 'if (hasNoDay(terms)) return false;', '']],
  stays: [[S, '  const money = max(ZERO, booked);', '  if (booked !== -1n) return SCALE;\n  const money = max(ZERO, booked);']],
};
for (const [file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: ${text.split(from).length - 1} times ${from}`);
  writeFileSync(file, text.replace(from, () => to));
}
