// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { DeskAsset } from './DeskAsset';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const best = vi.hoisted(() => ({ value: null as { bid: string | null; ask: string | null } | null, reads: [] as string[] }));
const reads = vi.hoisted(() => ({
  tickers: { status: 'empty' } as unknown,
  days: { status: 'empty' } as unknown,
  year: { status: 'empty' } as unknown,
}));
vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => reads.tickers,
  useVenueDays: () => reads.days,
  useVenueYear: () => reads.year,
}));
const facts = vi.hoisted(() => ({
  answer: null as unknown,
  headlines: null as unknown,
  optionsVolume: null as unknown,
  asked: [] as unknown[],
}));

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '60000' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the asset panel's figures say what they are (#12978)", () => {
  const render = (market: VenueMarket = BTC) =>
    act(() =>
      root.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            best.reads.push(key);
            return key === 'best:BTC-PERP' && best.value
              ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
              : { data: null, failure: null, reload: vi.fn() };
          }}
          api={{}}
        >
          <TestSessionProvider
            value={{
              api: {
                call: (record: { name: string }, input: unknown) => {
                  facts.asked.push([record.name, input]);
                  if (record.name === 'trade.facts.headlines')
                    return facts.headlines === null ? new Promise(() => {}) : Promise.resolve(facts.headlines);
                  if (record.name === 'trade.facts.optionsVolume')
                    return facts.optionsVolume === null ? new Promise(() => {}) : Promise.resolve(facts.optionsVolume);
                  return Promise.resolve(facts.answer);
                },
              },
            }}
          >
            <DeskAsset test={false} market={market} toTicket={vi.fn()} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  const press = (name: string) =>
    act(() =>
      [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    );
  const row = (label: string) =>
    [...host.querySelectorAll('.vol-pair')].find((p) => p.querySelector('dt')?.textContent === label)?.querySelector('dd')?.textContent;
  afterEach(() => {
    reads.tickers = { status: 'empty' };
    reads.days = { status: 'empty' };
    reads.year = { status: 'empty' };
  });

  it('counts volume and open interest in the base asset and says so, as the watchlist beside it counts money', () => {
    reads.tickers = {
      status: 'ready',
      asOf: 1,
      data: { value: { 'BTC-PERP': { symbol: 'BTC-PERP', baseVolume: '41.79', quoteVolume: '2300000', mark: '60000' } }, test: false },
    };
    render({ ...BTC, openInterest: { known: true, value: { size: '28412.53', capSize: null } } });
    expect(row('24h')).toBe('41.79 BTC');
    expect(row('Open interest')).toBe('28.4K BTC');
  });

  it('names the step the venue really takes at the price: 1 at 54,731 where its tick is 0.1 and it takes 5 figures', () => {
    render({ ...BTC, tickSize: '0.1', priceSignificantFigures: 5, mark: { known: true, value: '54731' } });
    press('Contract');
    expect(row('Price step')).toBe('1');
    render({ ...BTC, tickSize: '0.1', priceSignificantFigures: 5, mark: { known: true, value: '9731.5' } });
    expect(row('Price step')).toBe('0.1');
    render({ ...BTC, tickSize: '0.1', priceSignificantFigures: null, mark: { known: true, value: '54731' } });
    expect(row('Price step')).toBe('0.1');
  });

  it('a range or change still being read, or not read, never says the venue publishes none', () => {
    reads.tickers = { status: 'loading' };
    reads.days = { status: 'loading' };
    reads.year = { status: 'error', retry: vi.fn() };
    render();
    const notes = () => [...host.querySelectorAll('.scan-section .pds-note')].map((n) => n.textContent);
    expect(notes()).toEqual(['Reading this range from the venue…', 'This range was not read from the venue.']);
    expect(host.querySelector('.scan-change')?.textContent).toBe('Reading the change…');
    reads.tickers = { status: 'error', retry: vi.fn() };
    reads.days = { status: 'empty' };
    render();
    expect(notes()[0]).toBe('The venue publishes no prices for this range.');
    expect(host.querySelector('.scan-change')?.textContent).toBe('Change not read from the venue');
  });
});

describe("the asset panel's Fundamentals: the coin's market cap, supply and description from a named source (#13947)", () => {
  const press = (name: string) =>
    act(() =>
      [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    );
  const row = (label: string) =>
    [...host.querySelectorAll('.vol-pair')].find((p) => p.querySelector('dt')?.textContent === label)?.querySelector('dd')?.textContent;
  const open = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    act(() =>
      root.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            best.reads.push(key);
            return key === 'best:BTC-PERP' && best.value
              ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
              : { data: null, failure: null, reload: vi.fn() };
          }}
          api={{}}
        >
          <TestSessionProvider
            value={{
              api: {
                call: (record: { name: string }, input: unknown) => {
                  facts.asked.push([record.name, input]);
                  if (record.name === 'trade.facts.headlines')
                    return facts.headlines === null ? new Promise(() => {}) : Promise.resolve(facts.headlines);
                  if (record.name === 'trade.facts.optionsVolume')
                    return facts.optionsVolume === null ? new Promise(() => {}) : Promise.resolve(facts.optionsVolume);
                  return Promise.resolve(facts.answer);
                },
              },
            }}
          >
            <DeskAsset test={false} market={BTC} toTicket={vi.fn()} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    press('Fundamentals');
    await act(async () => {
      await Promise.resolve();
    });
  };

  it("has the redesign's three summary tabs in its order, then the contract and who is trading", () => {
    act(() =>
      root.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            best.reads.push(key);
            return key === 'best:BTC-PERP' && best.value
              ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
              : { data: null, failure: null, reload: vi.fn() };
          }}
          api={{}}
        >
          <TestSessionProvider
            value={{
              api: {
                call: (record: { name: string }, input: unknown) => {
                  facts.asked.push([record.name, input]);
                  if (record.name === 'trade.facts.headlines')
                    return facts.headlines === null ? new Promise(() => {}) : Promise.resolve(facts.headlines);
                  if (record.name === 'trade.facts.optionsVolume')
                    return facts.optionsVolume === null ? new Promise(() => {}) : Promise.resolve(facts.optionsVolume);
                  return Promise.resolve(facts.answer);
                },
              },
            }}
          >
            <DeskAsset test={false} market={BTC} toTicket={vi.fn()} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    expect([...host.querySelectorAll('.scan-tab')].map((b) => b.textContent)).toEqual([
      'Summary',
      'Volatility',
      'Fundamentals',
      'Contract',
      'Who’s trading',
    ]);
  });

  it('shows the market cap, circulating, total and max supply, the description, and where and when they were read', async () => {
    facts.answer = {
      ok: true,
      data: {
        status: 'known',
        asset: 'BTC',
        name: 'Bitcoin',
        symbol: 'BTC',
        marketCap: '869813279979',
        circulatingSupply: '20119925',
        totalSupply: '20119925',
        maxSupply: '21000000',
        description: "Bitcoin is the world's first decentralized cryptocurrency.",
        updatedAt: '2026-12-06T00:36:52.000Z',
        readAt: '2026-12-06T00:40:00.000Z',
        source: { name: 'CoinGecko', url: 'https://www.coingecko.com/en/coins/bitcoin' },
      },
    };
    await open();
    expect(facts.asked).toContainEqual(['trade.facts.coin', { asset: 'BTC' }]);
    expect(row('Market cap')).toBe('$869.8B');
    expect(row('Circulating')).toBe('20.1M BTC');
    expect(row('Total supply')).toBe('20.1M BTC');
    expect(row('Max supply')).toBe('21.0M BTC');
    expect(host.querySelector('.scan-about')?.textContent).toBe("Bitcoin is the world's first decentralized cryptocurrency.");
    expect([...host.querySelectorAll('h3.scan-section-head')].map((h) => h.textContent)).toEqual(['Market', 'About Bitcoin']);
    const credit = host.querySelector<HTMLAnchorElement>('.scan-facts-source a');
    expect(credit?.textContent).toMatch(/^Figures from CoinGecko, read /);
    expect(credit?.href).toBe('https://www.coingecko.com/en/coins/bitcoin');
  });

  it("a coin the source doesn't cover says so, and a source not set or not read says that, with no figure filled in", async () => {
    facts.answer = {
      ok: true,
      data: {
        status: 'unknown',
        asset: 'BTC',
        readAt: '2026-12-06T00:40:00.000Z',
        source: { name: 'CoinGecko', url: 'https://www.coingecko.com/' },
      },
    };
    await open();
    expect(host.querySelector('[data-testid="perps-asset-facts-unknown"]')?.textContent).toBe('CoinGecko has no figures for BTC.');
    expect(row('Market cap')).toBeUndefined();
    facts.answer = { ok: false, reason: 'error', message: 'unset', code: 'trade.coin_facts_source_unset' };
    await open();
    expect(host.querySelector('[data-testid="perps-asset-facts-refusal"]')?.textContent).toBe(
      'No coin-data source is set here, so no figures are shown.',
    );
    facts.answer = { ok: false, reason: 'error', message: 'down', code: 'trade.coin_facts_unavailable' };
    await open();
    expect(host.querySelector('[data-testid="perps-asset-facts-refusal"]')?.textContent).toBe(
      'The coin’s figures could not be read from the source just now.',
    );
  });
});

describe("the asset panel's Recent headlines: the latest headlines naming the coin, from public news feeds (#13945)", () => {
  const open = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    act(() =>
      root.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            best.reads.push(key);
            return key === 'best:BTC-PERP' && best.value
              ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
              : { data: null, failure: null, reload: vi.fn() };
          }}
          api={{}}
        >
          <TestSessionProvider
            value={{
              api: {
                call: (record: { name: string }, input: unknown) => {
                  facts.asked.push([record.name, input]);
                  if (record.name === 'trade.facts.headlines')
                    return facts.headlines === null ? new Promise(() => {}) : Promise.resolve(facts.headlines);
                  if (record.name === 'trade.facts.optionsVolume')
                    return facts.optionsVolume === null ? new Promise(() => {}) : Promise.resolve(facts.optionsVolume);
                  return Promise.resolve(facts.answer);
                },
              },
            }}
          >
            <DeskAsset test={false} market={BTC} toTicket={vi.fn()} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
  };
  const sources = [
    { name: 'Cointelegraph', url: 'https://cointelegraph.com/', unread: false },
    { name: 'Decrypt', url: 'https://decrypt.co/', unread: false },
  ];
  afterEach(() => {
    facts.headlines = null;
  });

  it("lists each headline under the Summary's volume: its age, its words linking to the article, and its site", async () => {
    facts.headlines = {
      ok: true,
      data: {
        asset: 'BTC',
        headlines: [
          {
            title: 'Bitcoin defends $50K as stocks ignore US jobs miss over Nvidia woes',
            url: 'https://cointelegraph.com/news/bitcoin-defends-50k',
            source: 'Cointelegraph',
            publishedAt: '2026-12-06T00:02:00.000Z',
          },
          {
            title: 'Metaplanet Could Sell 15% of Its Bitcoin, Ditches 100,000 BTC Target',
            url: 'https://decrypt.co/384600/metaplanet-could-sell-bitcoin',
            source: 'Decrypt',
            publishedAt: '2026-12-05T21:50:00.000Z',
          },
        ],
        sources,
        readAt: '2026-12-06T00:50:00.000Z',
      },
    };
    await open();
    expect(facts.asked).toContainEqual(['trade.facts.headlines', { asset: 'BTC', name: 'Bitcoin' }]);
    const section = host.querySelector('[data-testid="perps-asset-headlines"]')!;
    expect(section.querySelector('h3')?.textContent).toBe('Recent headlines');
    const rows = [...section.querySelectorAll('.news-row')].map((row) => ({
      age: row.querySelector('.news-age')?.textContent,
      title: row.querySelector('.news-title')?.textContent,
      source: row.querySelector('.news-source')?.textContent,
      href: row.querySelector('a')?.getAttribute('href'),
      target: row.querySelector('a')?.getAttribute('target'),
    }));
    expect(rows).toEqual([
      {
        age: '48m',
        title: 'Bitcoin defends $50K as stocks ignore US jobs miss over Nvidia woes',
        source: 'Cointelegraph',
        href: 'https://cointelegraph.com/news/bitcoin-defends-50k',
        target: '_blank',
      },
      {
        age: '3h',
        title: 'Metaplanet Could Sell 15% of Its Bitcoin, Ditches 100,000 BTC Target',
        source: 'Decrypt',
        href: 'https://decrypt.co/384600/metaplanet-could-sell-bitcoin',
        target: '_blank',
      },
    ]);
  });

  it('no headline naming the coin, a site not read, no source set and no feed read each say so, with nothing else filled in', async () => {
    const note = () => [...host.querySelectorAll('[data-testid="perps-asset-headlines"] .pds-note')].map((n) => n.textContent);
    facts.headlines = {
      ok: true,
      data: { asset: 'BTC', headlines: [], sources: [sources[0], { ...sources[1], unread: true }], readAt: '2026-12-06T00:50:00.000Z' },
    };
    await open();
    expect(note()).toEqual([
      'Bitcoin is in no recent headline from Cointelegraph, Decrypt.',
      'Decrypt could not be read just now; its headlines are missing.',
    ]);
    expect(host.querySelector('.news-row')).toBeNull();
    facts.headlines = { ok: false, reason: 'error', message: 'unset', code: 'trade.headlines_source_unset' };
    await open();
    expect(note()).toEqual(['No news source is set here, so no headlines are shown.']);
    facts.headlines = { ok: false, reason: 'error', message: 'down', code: 'trade.headlines_unavailable' };
    await open();
    expect(note()).toEqual(['The news feeds could not be read just now.']);
  });
});

describe("the asset panel's Options today: the coin's option contracts traded in 24 hours on the outside options market (#13946)", () => {
  const open = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    act(() =>
      root.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            best.reads.push(key);
            return key === 'best:BTC-PERP' && best.value
              ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
              : { data: null, failure: null, reload: vi.fn() };
          }}
          api={{}}
        >
          <TestSessionProvider
            value={{
              api: {
                call: (record: { name: string }, input: unknown) => {
                  facts.asked.push([record.name, input]);
                  if (record.name === 'trade.facts.headlines')
                    return facts.headlines === null ? new Promise(() => {}) : Promise.resolve(facts.headlines);
                  if (record.name === 'trade.facts.optionsVolume')
                    return facts.optionsVolume === null ? new Promise(() => {}) : Promise.resolve(facts.optionsVolume);
                  return Promise.resolve(facts.answer);
                },
              },
            }}
          >
            <DeskAsset test={false} market={BTC} toTicket={vi.fn()} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
  };
  const optionsToday = () =>
    [...host.querySelectorAll('.vol-pair')].find((pair) => pair.querySelector('dt')?.textContent === 'Options today')?.querySelector('dd')
      ?.textContent;
  afterEach(() => {
    facts.optionsVolume = null;
  });

  it('shows the volume in the coin beside the venue volume, read for this coin', async () => {
    facts.optionsVolume = {
      ok: true,
      data: {
        status: 'known',
        asset: 'BTC',
        volume: '759.4',
        readAt: '2026-12-06T01:15:00.000Z',
        source: { name: 'Deribit', url: 'https://www.deribit.com/' },
      },
    };
    await open();
    expect(facts.asked).toContainEqual(['trade.facts.optionsVolume', { asset: 'BTC' }]);
    expect(optionsToday()).toMatch(/^759\.4\d* BTC$/);
  });

  it('a coin with no options listed says so; a refused read shows unknown, never zero', async () => {
    facts.optionsVolume = {
      ok: true,
      data: {
        status: 'none',
        asset: 'BTC',
        readAt: '2026-12-06T01:15:00.000Z',
        source: { name: 'Deribit', url: 'https://www.deribit.com/' },
      },
    };
    await open();
    expect(optionsToday()).toBe('No options listed');
    facts.optionsVolume = { ok: false, reason: 'error', message: 'unset', code: 'trade.options_volume_source_unset' };
    await open();
    expect(optionsToday()).not.toMatch(/\d/);
  });
});
