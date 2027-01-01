// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known';
import { createRisk } from './index';

const watched = vi.hoisted(() => new Set<string>());
const refresh = vi.hoisted(() => ({ failed: false }));
const list = vi.hoisted(() => ({ now: { is: 'loading' } as unknown, tell: new Set<() => void>() }));
const exchange = vi.hoisted(() => ({ up: null as { venue: { practice: true }; severalTargets: true } | null }));
vi.mock('../services', async (original) => {
  const services = await original<typeof import('../services')>();
  const { hurtFixture } = await import('../../../features/trade/risk/__fixtures__/hurt-fixture');
  const store = (value: unknown, key: string) => ({
    read: () => value,
    watch: () => {
      watched.add(key);
      return () => void watched.delete(key);
    },
  });
  const at = Date.now();
  const good = (value: unknown) => ({ data: { value }, failure: null, at });
  const held = hurtFixture('isolated').positions[0]!;
  const answers: Record<string, unknown> = {
    p: Array.from({ length: 7 }, (_, i) => ({ ...held, symbol: `COIN${i}-PERP` })),
    'risk-mode': { mode: 'standard' },
    'next-sub-accounts-used': [],
    'next-held-book': { bids: [], asks: [] },
    'next-held-book-wide': { bids: [], asks: [] },
    'next-held-book-widest': { bids: [], asks: [] },
    'perps-account-summary': { equity: '1000', withdrawable: '1000', maintenanceMargin: '0' },
  };
  const positions = good(answers.p);
  const stale = { ...positions, failure: { message: 'No answer.' } };
  return {
    ...services,
    owner: store({ address: '0xme', unknown: false }, 'owner'),
    userId: store('ann', 'user'),
    listing: store(good([]), 'listing'),
    venueStatus: { ...store(exchange, 'status'), read: () => ({ up: exchange.up }) },
    read: (key: string) =>
      key.startsWith('p:')
        ? { ...store(positions, key), read: () => (refresh.failed ? stale : positions) }
        : store(good(answers[key.split(':')[0]!] ?? []), key),
  };
});
vi.mock('../market', async () => {
  const { NOT_YET } = await import('../../base/known');
  const markets = {
    read: () => list.now,
    watch: (tell: () => void) => {
      list.tell.add(tell);
      return () => void list.tell.delete(tell);
    },
  };
  return { markets, quote: () => NOT_YET };
});

const risk = () =>
  createRisk({
    holds: still({ is: 'known', value: [], at: 1 }),
    preview: () => {
      throw new Error('unexpected preview');
    },
    setting: () => null,
  });

// Catches: a failed positions refresh removing the warning from the last known summary.
it('keeps the walk-away verdict when positions go stale', async () => {
  const plug = risk();
  const close = plug.walkAway.watch(() => undefined);
  try {
    await vi.dynamicImportSettled();
    expect(plug.walkAway.read().is).toBe('known');
    refresh.failed = true;
    expect(plug.walkAway.read()).toMatchObject({
      is: 'old',
      value: { walk: { is: 'cant tell', line: 'I can’t see the account now.' } },
    });
  } finally {
    refresh.failed = false;
    close();
  }
});

// Catches: showing a single sentence on Home polling a book per position and all the program and sub-account reads.
it('reserves the full account check for the open question and drops its reads on close', async () => {
  const plug = risk();
  const deep = () =>
    [...watched]
      .filter((key) => /^next-(held-book|held-book-wide|held-book-widest|programs|our-programs|sub-accounts-used):/.test(key))
      .sort();
  const home = plug.leaving.watch(() => undefined);
  const summary = plug.leaving.read();
  expect(summary).toMatchObject({ is: 'known', value: { words: expect.stringContaining('7 positions') } });
  expect(plug.walkAway.read()).toEqual(summary);
  expect(deep()).toEqual([]);
  const cancel = plug.walkAway.watch(() => undefined);
  cancel();
  await vi.dynamicImportSettled();
  expect(deep()).toEqual([]);
  const close = plug.walkAway.watch(() => undefined);
  expect(deep()).toEqual([
    // the nearest lines hold none of these positions, so each looks further
    ...['next-held-book-wide', 'next-held-book-widest', 'next-held-book'].flatMap((key) =>
      Array.from({ length: 7 }, (_, i) => `${key}:COIN${i}-PERP`),
    ),
    'next-our-programs:0xme',
    'next-programs:0xme',
    'next-sub-accounts-used:0xme',
  ]);
  const { reading } = await import('./own');
  const { walkOf } = await import('./walk');
  const own = reading((s) => s.read(), { closed: () => 'Unknown', silent: () => false, now: Date.now() });
  if (!own || summary.is !== 'known') throw new Error('missing test account');
  expect(plug.walkAway.read()).toEqual({ ...summary, value: { ...summary.value, walk: walkOf(own) } });
  close();
  expect(deep()).toEqual([]);
  expect(plug.walkAway.read()).toEqual(summary);
  home();
});

// Catches: the full look before somebody leaves saying that a stop goes with a smaller target, where the exchange holds each on its own. Only the short one knew.
it('both looks at the account know that a stop stays when a target for a part is hit', async () => {
  const { lightReading, reading } = await import('./own');
  const around = { closed: () => null, silent: () => false, now: Date.now() };
  const looks = () => [reading, lightReading].map((look) => look((s) => s.read(), around)?.partTargets);
  expect(looks()).toEqual([false, false]);
  exchange.up = { venue: { practice: true }, severalTargets: true };
  try {
    expect(looks()).toEqual([true, true]);
  } finally {
    exchange.up = null;
  }
});

// Catches: "Can I walk away?" naming the cheaper trade as the worst, because what was judged before the list of markets came stood for two more seconds.
it('judges again at once when the list of markets comes', () => {
  const plug = risk();
  const shut = () => {
    const now = plug.dangers.read();
    return 'value' in now ? now.value.filter((one) => one.kind === 'closed market').length : null;
  };
  let heard = 0;
  const close = plug.dangers.watch(() => void (heard += 1));
  try {
    expect(shut()).toBe(7);
    list.now = { is: 'known', value: Array.from({ length: 7 }, (_, i) => ({ id: `COIN${i}-PERP`, closed: null })), at: 1 };
    for (const tell of [...list.tell]) tell();
    expect(heard).toBe(1);
    expect(shut()).toBe(0);
  } finally {
    list.now = { is: 'loading' };
    close();
  }
});
