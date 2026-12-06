import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRADE_HEADLINES, headlinesAnswer } from '@intafaced/contracts/trade-headlines-procedures';
import { headlinesReader, parseRss, rssHeadlines } from './headlines.js';
import type { OutsideFetch } from './outside-json.js';

/** The two sites' own feeds, recorded on 6 Dec 2026 and trimmed to each item's headline, link, time and categories. */
const COINTELEGRAPH = readFileSync(new URL('./fixtures/cointelegraph-rss-2026-12-06.xml', import.meta.url), 'utf8');
const DECRYPT = readFileSync(new URL('./fixtures/decrypt-rss-2026-12-06.xml', import.meta.url), 'utf8');

function sites(answer: (url: string) => Response | Promise<never>) {
  const asked: string[] = [];
  const fetch: OutsideFetch = (url) => {
    asked.push(url);
    const out = answer(url);
    return out instanceof Response ? Promise.resolve(out) : out;
  };
  return { fetch, asked };
}
const both = (url: string) => new Response(url.includes('cointelegraph') ? COINTELEGRAPH : DECRYPT);

describe("The asset panel's Recent headlines: the latest headlines naming the coin, from public news feeds (#13945)", () => {
  it("answers Bitcoin's headlines from both sites, newest first, each with its site, time and article link", async () => {
    const { fetch } = sites(both);
    const answer = await rssHeadlines({ fetch, now: () => Date.parse('2026-12-06T00:50:00Z') }).headlines({
      asset: 'BTC',
      name: 'Bitcoin',
    });
    expect(headlinesAnswer.parse(answer)).toEqual(answer);
    expect(answer.headlines.length).toBe(8);
    expect(answer.headlines.every((h) => /bitcoin|\bBTC\b/i.test(h.title))).toBe(true);
    const times = answer.headlines.map((h) => Date.parse(h.publishedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set(answer.headlines.map((h) => h.source))).toEqual(new Set(['Cointelegraph', 'Decrypt']));
    expect(answer.headlines.find((h) => h.source === 'Cointelegraph')?.url).toMatch(/^https:\/\/cointelegraph\.com\/news\/[a-z0-9-]+$/);
    expect(answer.sources).toEqual([
      { name: 'Cointelegraph', url: 'https://cointelegraph.com/', unread: false },
      { name: 'Decrypt', url: 'https://decrypt.co/', unread: false },
    ]);
    expect(answer.readAt).toBe('2026-12-06T00:50:00.000Z');
  });

  it('reads headline text as written: entities decoded, no markup', () => {
    const items = parseRss(DECRYPT, 'Decrypt');
    expect(items[0]).toMatchObject({
      title: "Ripple CEO Says 2028 'No Longer Soon Enough' for Quantum-Safe XRP",
      url: 'https://decrypt.co/384641/ripple-ceo-2028-no-longer-soon-enough-quantum-safe-xrp',
      publishedAt: '2026-12-05T17:01:02.000Z',
    });
  });

  it('matches XRP by its symbol, and a coin no headline names gets none, never headlines about something else', async () => {
    const { fetch } = sites(both);
    const reader = rssHeadlines({ fetch });
    expect((await reader.headlines({ asset: 'XRP' })).headlines.map((h) => h.title)).toEqual([
      "Ripple CEO Says 2028 'No Longer Soon Enough' for Quantum-Safe XRP",
    ]);
    expect((await reader.headlines({ asset: 'PURR', name: 'Purr' })).headlines).toEqual([]);
    // Two letters are too short to tell a symbol from a word.
    expect((await reader.headlines({ asset: 'OP' })).headlines).toEqual([]);
  });

  it('reads the feeds once for many coins inside five minutes, and again after', async () => {
    let now = 0;
    const { fetch, asked } = sites(both);
    const reader = rssHeadlines({ fetch, now: () => now });
    await Promise.all([reader.headlines({ asset: 'BTC' }), reader.headlines({ asset: 'ETH' })]);
    await reader.headlines({ asset: 'SOL' });
    expect(asked).toHaveLength(2);
    now += 5 * 60_000;
    await reader.headlines({ asset: 'BTC' });
    expect(asked).toHaveLength(4);
  });

  it('one site down: the other answers and the down one is marked unread; both down with nothing kept: refused', async () => {
    let now = 0;
    let decryptDown = true;
    const { fetch } = sites((url) => (url.includes('decrypt') && decryptDown ? Promise.reject(new Error('ECONNRESET')) : both(url)));
    const reader = rssHeadlines({ fetch, now: () => now });
    const answer = await reader.headlines({ asset: 'BTC', name: 'Bitcoin' });
    expect(answer.headlines.every((h) => h.source === 'Cointelegraph')).toBe(true);
    expect(answer.sources.map((s) => [s.name, s.unread])).toEqual([
      ['Cointelegraph', false],
      ['Decrypt', true],
    ]);
    decryptDown = false;
    now += 5 * 60_000;
    expect((await reader.headlines({ asset: 'BTC', name: 'Bitcoin' })).sources.every((s) => !s.unread)).toBe(true);

    const down = rssHeadlines({ fetch: () => Promise.resolve(new Response('busy', { status: 503 })) });
    await expect(down.headlines({ asset: 'BTC' })).rejects.toMatchObject({
      code: 'trade.headlines_unavailable',
      status: 'SERVICE_UNAVAILABLE',
    });
  });

  it('a feed larger than the cap: reading stops at the cap, that site is unread, and the other still answers (#14025)', async () => {
    // An endless Decrypt feed of well-formed Bitcoin items: without a cap the reader would hold all of it.
    const item =
      '<item><title>Bitcoin padding</title><link>https://decrypt.co/x</link><pubDate>Sat, 06 Dec 2026 00:00:00 GMT</pubDate></item>';
    const chunk = new TextEncoder().encode(item.repeat(200));
    const limit = 32 * 1024 * 1024;
    // The issue's bound: a cap of a few hundred kilobytes, so well under a mebibyte is read.
    const mebibyte = 1024 * 1024;
    let pulled = 0;
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('<rss><channel>'));
          },
          pull(controller) {
            if (pulled > limit) return controller.close();
            pulled += chunk.byteLength;
            controller.enqueue(chunk);
          },
        }),
      );
    const { fetch } = sites((url) => (url.includes('decrypt') ? endless() : both(url)));
    const answer = await rssHeadlines({ fetch, now: () => 0 }).headlines({ asset: 'BTC', name: 'Bitcoin' });
    expect(pulled).toBeLessThan(mebibyte);
    expect(answer.headlines.length).toBeGreaterThan(0);
    expect(answer.headlines.every((h) => h.source === 'Cointelegraph')).toBe(true);
    expect(answer.sources.map((s) => [s.name, s.unread])).toEqual([
      ['Cointelegraph', false],
      ['Decrypt', true],
    ]);

    // A feed that says up front it is over the cap is not read at all.
    let bodyRead = false;
    const declared = () =>
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              bodyRead = true;
              controller.enqueue(chunk);
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'content-length': String(mebibyte + 1) } },
      );
    const sized = sites((url) => (url.includes('decrypt') ? declared() : both(url)));
    const second = await rssHeadlines({ fetch: sized.fetch, now: () => 0 }).headlines({ asset: 'BTC', name: 'Bitcoin' });
    expect(second.sources.find((s) => s.name === 'Decrypt')?.unread).toBe(true);
    expect(bodyRead).toBe(false);
  });

  it('with no source set, every read refuses by name, and the record names both refusals', async () => {
    await expect(headlinesReader('').headlines({ asset: 'BTC' })).rejects.toMatchObject({ code: 'trade.headlines_source_unset' });
    expect(Object.keys(TRADE_HEADLINES.refusals)).toEqual(['trade.headlines_source_unset', 'trade.headlines_unavailable']);
  });
});
