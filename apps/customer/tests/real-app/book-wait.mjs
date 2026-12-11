// Waiting for the stack's TEST market maker to quote a book again.

/**
 * How long a market the maker found refused can stay empty: one full maker cycle. A platform posting freeze refuses
 * every quote the maker places while it is on, so a market whose turn fell inside the freeze has no ask until its next
 * turn after the freeze lifts. One turn per market comes round every 30 to 45 s on the stack, and the maker's own hold
 * and still commands allow 4 cycles of 8 s and a minute for a cycle to come round (local-test-market.mjs): this is that.
 */
export const REQUOTE_WAIT_MS = 4 * 8_000 + 60_000;

/**
 * Reads `read()` (a book, `{ bids, asks }` of `[price, amount]` levels) until it has a best bid and a best ask, and
 * returns them with the book; refuses naming the symbol once `waitMs` has passed with either side empty. `between(ms)`
 * waits between reads, `now()` tells the time: the caller's clock.
 */
export async function untilQuoted(read, { symbol, waitMs, now = Date.now, between }) {
  const until = now() + waitMs;
  for (;;) {
    const body = await read();
    const bid = body.bids?.[0]?.[0];
    const ask = body.asks?.[0]?.[0];
    if (bid && ask) return { bid, ask, body };
    if (now() >= until) throw new Error(`the ${symbol} book has no bid or no ask: ${JSON.stringify(body).slice(0, 300)}`);
    await between(500);
  }
}
