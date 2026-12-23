import { messageOf, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import { askInfo, intervalMsOf, type InfoAnswer, type InfoRequest, type ReaderFetch } from './door.js';
import { MinuteBudget } from './pace.js';
import { MarketReaderError } from './types.js';

/** External: one address may spend a weight of 1,200 a minute on reads. Charts stop at two thirds of it, so the list of markets always fits. */
const CHART_WEIGHT = 800;
const ALL_WEIGHT = 1_000;
const LONGEST_WAIT_MS = 15_000;
const HOLD_MS = 10_000;
const HOLD_MAX_MS = 60_000;

/** External: the exchange answers at most this many rows to one read. */
export const CANDLES_PER_READ = 5_000;
export const FUNDINGS_PER_READ = 500;

/** External: a book weighs 2, most reads 20; candles add 1 for each 60 rows and funding rates 1 for each 20. */
function weightOf(request: InfoRequest): number {
  if (request.type === 'candleSnapshot') {
    const rows = Math.min(CANDLES_PER_READ, Math.ceil((request.endMs - request.startMs + 1) / intervalMsOf(request.interval)));
    return 20 + Math.ceil(rows / 60);
  }
  if (request.type === 'l2Book') return 2;
  return request.type === 'fundingHistory' ? 20 + FUNDINGS_PER_READ / 20 : 20;
}

export class InfoLine {
  private readonly budget: MinuteBudget;
  private heldUntilMs = 0;

  constructor(
    private readonly fetchImpl: ReaderFetch,
    private readonly clock: () => number,
  ) {
    this.budget = new MinuteBudget(clock);
  }

  async ask(request: InfoRequest): Promise<Json> {
    const weight = weightOf(request);
    const limit = request.type === 'metaAndAssetCtxs' || request.type === 'perpDexs' ? ALL_WEIGHT : CHART_WEIGHT;
    const giveUpMs = this.clock() + LONGEST_WAIT_MS;
    let got: InfoAnswer;
    for (;;) {
      for (;;) {
        const now = this.clock();
        const waitMs = Math.max(this.budget.waitMs(weight, limit), this.heldUntilMs - now);
        if (waitMs <= 0) break;
        if (now + waitMs > giveUpMs)
          throw new MarketReaderError('busy', `the reader may ask ${request.type} again in ${Math.ceil(waitMs / 1000)} s`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.budget.spend(weight);
      try {
        got = await askInfo(this.fetchImpl, request);
      } catch (error) {
        if (error instanceof MarketReaderError) throw error;
        throw new MarketReaderError('down', `${request.type} got no answer: ${messageOf(error)}`);
      }
      if (got.status !== 429) break;
      this.heldUntilMs = this.clock() + Math.min(Math.max(got.retryAfterMs ?? HOLD_MS, HOLD_MS), HOLD_MAX_MS);
    }
    if (got.answer === undefined) throw new MarketReaderError('down', `${request.type} answered HTTP ${got.status}`);
    return got.answer;
  }
}
