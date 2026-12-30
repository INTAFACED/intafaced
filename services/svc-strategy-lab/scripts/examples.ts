import { readFileSync, writeFileSync } from 'node:fs';
import { draftReplySchema, testReplySchema } from '@intafaced/strategy-lab-contract';
import type { CandleRow } from '../src/fx.js';
import { WORDS } from '../test/support/ideas.js';
import { Market, hourly } from '../test/support/market.js';
import { randomCandles } from '../test/support/candles.js';
import { rowOf } from '../src/fx.js';
import { Lab, labDatabase, startPostgres } from '../test/support/stack.js';

/**
 * Writes the example answers of packages/strategy-lab-contract/examples, as a running lab gives them:  tsx scripts/examples.ts
 * Two are about real BTC prices. The one that held up is about made-up ones (`network: 'pretend'`), where a strategy could find something.
 */
const HOUR = 3_600_000;
const COSTS = { venueFeeBps: '4.5', spreadBps: '0.5', slippageBps: '1', delayMs: 2_000 };
const real: { candles: CandleRow[]; funding: [number, string][] } = JSON.parse(
  readFileSync(new URL('../test/by-hand/btc-1h.json', import.meta.url), 'utf8'),
);
const save = (name: string, answer: unknown): void =>
  writeFileSync(
    new URL(`../../../packages/strategy-lab-contract/examples/${name}.json`, import.meta.url),
    `${JSON.stringify(answer, null, 2)}\n`,
  );

/** Prices that go on for a while in the direction they took, as real ones do not. */
function lasting(): CandleRow[] {
  const start = Date.UTC(2025, 9, 1);
  let [price, drift] = [60_000, 1];
  return randomCandles(5, 200 * 24 + 5, HOUR, start, 0.005).map((b, i): CandleRow => {
    if (i % 40 === 0) drift = (i / 40) % 2 === 0 ? 1.0024 : 0.9979;
    const [, o, h, l, c, v] = rowOf(b).map(Number) as [number, number, number, number, number, number];
    const open = price;
    price *= drift * (c / o);
    const [top, floor] = [Math.max(open, price) * (h / Math.max(o, c)), Math.min(open, price) * (l / Math.min(o, c))];
    return [
      b.t,
      open.toFixed(1),
      Math.max(top, open + 0.1, price + 0.1).toFixed(1),
      Math.min(floor, open - 0.1, price - 0.1).toFixed(1),
      price.toFixed(1),
      v.toFixed(3),
    ];
  });
}

const pg = await startPostgres();
const stop: (() => Promise<void> | void)[] = [() => pg.stop()];
async function labOn(candles: readonly CandleRow[], rates: ReadonlyMap<number, string>, network: 'mainnet' | 'pretend'): Promise<Lab> {
  const last = candles.at(-1)?.[0] ?? 0;
  const market = await new Market('BTC', '1h', candles, rates, last + HOUR + 1_000_000, network).start();
  const lab = new Lab(await labDatabase(pg.url), { LAB_HISTORY_URL: market.url, LAB_APP_FEE_BPS: '2.5', LAB_APP_FEE_LABEL: 'TEST' });
  await lab.start();
  stop.unshift(
    () => lab.stop(),
    () => market.stop(),
  );
  return lab;
}
try {
  const lab = await labOn(real.candles, new Map(real.funding), 'mainnet');
  const draft = await lab.post('/v1/drafts', { from: 'words', text: WORDS });
  save('draft-understood', draftReplySchema.parse(draft.body));
  const day = { name: 'EMA crossing', coin: 'BTC', interval: '1h' };
  const idea = await lab.post('/v1/ideas', { ...day, from: '2026-11-19', to: '2026-12-30', withoutHeldBack: true });
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  const lost = await lab.post(`/v1/ideas/${idea.body.ideaId}/tests`, { strategyId, money: '1000', costs: COSTS });
  save('test-lost-after-costs', testReplySchema.parse(lost.body));

  const candles = lasting();
  const from = candles[0]?.[0] ?? 0;
  const other = await labOn(
    candles,
    hourly(from, from + 201 * 24 * HOUR, () => '0.0000125'),
    'pretend',
  );
  const second = await other.post('/v1/ideas', { ...day, from: '2025-10-01', to: '2026-04-19' });
  if (second.status !== 200) throw new Error(JSON.stringify(second.body));
  const text =
    'Buy BTC on the 1 hour chart when the 8 EMA crosses above the 21 EMA. Sell when it crosses below. Use a 5% stop and $900 per trade.';
  const mine = await other.strategy({ from: 'words', text });
  const held = await other.post(`/v1/ideas/${second.body.ideaId}/tests`, { strategyId: mine, money: '1000', costs: COSTS });
  save('test-held-up', testReplySchema.parse(held.body));
  for (const t of [lost.body, held.body])
    process.stdout.write(
      `${t.trust.verdict} ${t.trust.luckIn100} ${t.trust.says}\n${t.trust.checks
        .filter((c: { state: string }) => c.state !== 'good')
        .map((c: { says: string }) => `  ${c.says}\n`)
        .join('')}`,
    );
} finally {
  for (const end of stop) await end();
}
