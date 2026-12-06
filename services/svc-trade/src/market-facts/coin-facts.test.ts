import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRADE_COIN_FACTS, coinFactsAnswer } from '@intafaced/contracts/trade-coin-facts-procedures';
import { coinFactsReader, coinGeckoFacts } from './coin-facts.js';
import { FactsError, plainDecimal } from './outside-json.js';
import type { OutsideFetch } from './outside-json.js';

/** CoinGecko's own answers, recorded on 6 Dec 2026 (trimmed to five coins). */
const MARKETS = readFileSync(new URL('./fixtures/coingecko-markets-2026-12-06.json', import.meta.url), 'utf8');
const BITCOIN = readFileSync(new URL('./fixtures/coingecko-bitcoin-2026-12-06.json', import.meta.url), 'utf8');

function recorded(answers: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetch: OutsideFetch = (url) => {
    asked.push(url);
    const path = new URL(url).pathname;
    const answer = answers[path];
    return answer ? Promise.resolve(answer()) : Promise.resolve(new Response('{"error":"coin not found"}', { status: 404 }));
  };
  return { fetch, asked };
}

const ok = (body: string) => () => new Response(body, { status: 200 });

describe("J-charts-desk asset panel Fundamentals: a coin's market cap, supply and description (intafaced#13947)", () => {
  it('answers Bitcoin with its market cap, supply and description from the source, naming the source and the read time', async () => {
    const now = Date.parse('2026-12-06T00:40:00Z');
    const { fetch } = recorded({ '/api/v3/coins/markets': ok(MARKETS), '/api/v3/coins/bitcoin': ok(BITCOIN) });
    const facts = await coinGeckoFacts({ fetch, now: () => now }).coin('BTC');
    expect(coinFactsAnswer.parse(facts)).toEqual(facts);
    expect(facts).toMatchObject({
      status: 'known',
      asset: 'BTC',
      name: 'Bitcoin',
      symbol: 'BTC',
      marketCap: '869813279979',
      circulatingSupply: '20119925',
      totalSupply: '20119925',
      maxSupply: '21000000',
      updatedAt: '2026-12-06T00:36:52.000Z',
      readAt: '2026-12-06T00:40:00.000Z',
      source: { name: 'CoinGecko', url: 'https://www.coingecko.com/en/coins/bitcoin' },
    });
    expect(facts.status === 'known' && facts.description).toMatch(/^Bitcoin is the world's first decentralized cryptocurrency/);
    expect(facts.status === 'known' && facts.description).not.toMatch(/<[a-z]/i);
  });

  it('keeps a supply with decimals exact, and a coin with no maximum says none', async () => {
    const { fetch } = recorded({ '/api/v3/coins/markets': ok(MARKETS) });
    const facts = await coinGeckoFacts({ fetch }).coin('ETH');
    expect(facts).toMatchObject({
      status: 'known',
      name: 'Ethereum',
      circulatingSupply: '122277553.08647557',
      maxSupply: null,
      description: null,
    });
  });

  it('reads the coin a venue lists by the thousand (kPEPE) as PEPE, named so the reader sees which coin it is', async () => {
    const { fetch } = recorded({ '/api/v3/coins/markets': ok(MARKETS) });
    expect(await coinGeckoFacts({ fetch }).coin('kPEPE')).toMatchObject({ status: 'known', asset: 'kPEPE', name: 'Pepe', symbol: 'PEPE' });
  });

  it('a coin the source does not list answers unknown, never a guess', async () => {
    const { fetch } = recorded({ '/api/v3/coins/markets': ok(MARKETS) });
    const facts = await coinGeckoFacts({ fetch }).coin('PURR');
    expect(facts).toEqual({
      status: 'unknown',
      asset: 'PURR',
      readAt: expect.any(String),
      source: { name: 'CoinGecko', url: 'https://www.coingecko.com/' },
    });
    expect(coinFactsAnswer.parse(facts)).toEqual(facts);
  });

  it('reads the list once for many coins inside five minutes, and again after', async () => {
    let now = 0;
    const { fetch, asked } = recorded({ '/api/v3/coins/markets': ok(MARKETS), '/api/v3/coins/bitcoin': ok(BITCOIN) });
    const reader = coinGeckoFacts({ fetch, now: () => now });
    await Promise.all([reader.coin('BTC'), reader.coin('ETH'), reader.coin('SOL')]);
    await reader.coin('BTC');
    expect(asked.filter((url) => url.includes('/coins/markets'))).toHaveLength(1);
    expect(asked.filter((url) => url.includes('/coins/bitcoin'))).toHaveLength(1);
    now += 5 * 60_000;
    await reader.coin('BTC');
    expect(asked.filter((url) => url.includes('/coins/markets'))).toHaveLength(2);
  });

  it('a source that fails refuses as unavailable, and a list read within the hour stands in, still dated when read', async () => {
    let now = 0;
    let down = false;
    const fetch: OutsideFetch = () => (down ? Promise.reject(new Error('ECONNRESET')) : Promise.resolve(new Response(MARKETS)));
    const reader = coinGeckoFacts({ fetch, now: () => now });
    await expect(coinGeckoFacts({ fetch: () => Promise.resolve(new Response('busy', { status: 429 })) }).coin('BTC')).rejects.toMatchObject(
      {
        code: 'trade.coin_facts_unavailable',
      },
    );
    await reader.coin('ETH');
    down = true;
    now += 10 * 60_000;
    expect(await reader.coin('ETH')).toMatchObject({ status: 'known', readAt: new Date(0).toISOString() });
    now += 60 * 60_000;
    await expect(reader.coin('ETH')).rejects.toBeInstanceOf(FactsError);
  });

  it('with no source set, every read refuses by name', async () => {
    await expect(coinFactsReader('').coin('BTC')).rejects.toMatchObject({
      code: 'trade.coin_facts_source_unset',
      status: 'PRECONDITION_FAILED',
    });
  });

  it('the record names both refusals', () => {
    expect(Object.keys(TRADE_COIN_FACTS.refusals)).toEqual(['trade.coin_facts_source_unset', 'trade.coin_facts_unavailable']);
  });
});

describe('plainDecimal: a JSON number kept as its own text', () => {
  it.each([
    ['8.7e11', '870000000000'],
    ['1.5E-3', '0.0015'],
    ['20119925', '20119925'],
    ['122277553.08647557', '122277553.08647557'],
    ['0.000', '0'],
    ['12.3400', '12.34'],
  ])('%s reads %s', (raw, plain) => expect(plainDecimal(raw)).toBe(plain));
});
