import { writeFile } from 'node:fs/promises';
import { answer } from '@intafaced/follow-sum';
import { termsSchema, type Look } from '@intafaced/follow-contract';
import { parseAmount } from '@intafaced/ledger-client/money';
import { answerOf, soFarOf, sumTerms } from '../src/answer.js';
import { Follows } from '../src/follows.js';
import { DELAYS_MS } from '../src/looks.js';
import { BAR_MS, barsFor, coinsOf, tapeOf, type BarName } from '../src/tape.js';
import type { BarReading } from '../src/source.js';
import { holder, machine, NOW, scalper, UNTIL, type Past } from '../test/traders.js';

/** Writes the three examples of the contract. `test/looks.test.ts` holds them to what the service answers. */
async function look(past: Past, n: number): Promise<Look> {
  const terms = termsSchema.parse({});
  const sum = sumTerms(terms, { untilMs: UNTIL, appFeeBps: parseAmount('2.5') });
  const coins = coinsOf(past.reading, sum);
  const markets = past.markets.filter(({ coin }) => coins.includes(coin));
  const bars = new Map<string, Map<BarName, readonly BarReading[]>>();
  const followed = coins.filter((coin) => markets.some((one) => one.coin === coin && one.exchangeFeeBps !== null));
  for (const { coin, bar, fromMs, untilMs } of barsFor(past.reading, followed, sum)) {
    const lengths = bars.get(coin) ?? new Map<BarName, readonly BarReading[]>();
    bars.set(coin, lengths.set(bar, past.bars(coin, { barMs: BAR_MS[bar], startMs: fromMs, endMs: untilMs })));
  }
  const { tape, gapsUnknown, stopFails } = tapeOf(past.reading, { markets, bars, stop: sum.stop });
  const bitcoin = holder().bars('BTC', { barMs: BAR_MS['1h'], startMs: sum.fromMs - BAR_MS['1h'], endMs: UNTIL });
  const got = await answer(tape, sum, { delaysMs: DELAYS_MS, isWhole: true });
  const read: Look = {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    address: `0x${String(n).repeat(40)}`,
    terms,
    state: 'ready',
    progress: null,
    soFar: got.cannot === null ? null : soFarOf(past.reading, sum),
    why: null,
    answer: answerOf(got, { tape, reading: past.reading, terms, sum, gapsUnknown, stopFails, bitcoin }),
    askedAt: new Date(NOW).toISOString(),
    readAt: new Date(NOW).toISOString(),
  };
  return { ...read, notToFollow: Follows.never(read) };
}

const examples = { holder: await look(holder(), 1), scalper: await look(scalper(), 2), machine: await look(machine(), 3) };
await writeFile(
  new URL('../../../packages/follow-contract/src/examples.ts', import.meta.url),
  `import type { Look } from './schemas.js';

/**
 * Three looks as the service answers them, for the screen and its pictures. The traders are made up, and so are their addresses and prices.
 * - \`holder\`: the trader gained, and whoever followed gained much less.
 * - \`scalper\`: the trader gained, and whoever followed lost.
 * - \`machine\`: nobody can follow them.
 * Written by \`services/svc-follow/scripts/write-examples.ts\`, and held to the service by its test.
 */
export const EXAMPLES: Readonly<Record<'holder' | 'scalper' | 'machine', Look>> = ${JSON.stringify(examples, null, 2)};
`,
);
