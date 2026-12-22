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
