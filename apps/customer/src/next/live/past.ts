/** What a market did long ago, with its exact prices: for practising on its own chart (`ui/desk/past`). */
import type { PastPart } from '../plug/past.ts';
import { oursOn } from './our-fee';
import { listing, venue, venueStatus } from './services';

/** As many as the chart asks for when somebody goes back in it (`market.ts`). */
const PAGE = 720;

export const longAgo: PastPart = {
  async page(market, step, before) {
    const answer = await venue.read().candles(market, step, PAGE, undefined, new Date(before).toISOString());
    return answer.ok
      ? answer.data.value.map((one) => ({
          t: Date.parse(one.openAt),
          o: one.openPrice,
          h: one.highPrice,
          l: one.lowPrice,
          c: one.closePrice,
          v: one.baseVolume,
        }))
      : null;
  },
  costs(market) {
    const one = listing.read().data?.value.find((x) => x.symbol === market),
      up = venueStatus.read().up;
    if (!up || !one?.makerFeeBps.known || !one.takerFeeBps.known) return null;
    return { maker: one.makerFeeBps.value, taker: one.takerFeeBps.value, ours: oursOn(up, 'trade') ?? '0' };
  },
};
