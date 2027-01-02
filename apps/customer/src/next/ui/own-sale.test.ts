// @vitest-environment happy-dom
/** Who sells what is theirs sells it, or closes the long they hold. No such sentence ends in a short, wherever it is typed, however it is said and whatever is offered beside it. */
import { describe, expect, it } from 'vitest';
import type { Draft, Holding, Live, Market, Plug, Position, Said } from '../plug.ts';
import { Command } from '../base/command/command.ts';
import * as breakouts from '../base/command/stop-entry.ts';
import { readWait } from '../live/waits/read.ts';
import { createSay, seenNow } from '../live/say/index.ts';
import { deps, partial, plug as base } from './desk/hundred-person.testkit.ts';
import { asked, understood } from './glass/asked.tsx';
import { formsOf } from './glass/stage-ask.ts';
import { createRoomCommand } from './room-command.ts';

const live = <T>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => {} };
  },
  valueOf = <T>(l: Live<T>): T => (l.read() as { value: T }).value;
const NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' } as const,
  futures = valueOf(base.markets),
  spot = (['BTC', 'ETH'] as const).map((b) => ({
    ...futures.find((m) => m.base === b)!,
    id: `${b}-USDC`,
    kind: 'spot' as const,
    maxLeverage: null,
  })),
  markets = live<readonly Market[]>([...futures, ...spot]),
  asIs = valueOf(base.quotes),
  quotes = live({ ...asIs, 'BTC-USDC': asIs['BTC-PERP'], 'ETH-USDC': asIs['ETH-PERP'] }) as Plug['quotes'],
  assets = (['BTC', 'ETH', 'SOL'] as const).map((b) => ({
    id: b,
    symbol: b,
    name: NAMES[b],
    group: 'crypto',
    main: `${b}-PERP`,
    future: `${b}-PERP`,
    own: b === 'SOL' ? null : `${b}-USDC`,
    markets: [`${b}-PERP`],
    about: null,
  })),
  daily = {
    ...base.daily!,
    assets: live(assets),
    asset: (id: string) => live(assets.find((a) => a.id === id || a.markets.includes(id as never) || a.own === id) ?? null),
    find: (w: string) =>
      assets
        .filter((a) => [a.symbol, a.name].some((x) => x.toLowerCase().startsWith(w.toLowerCase())))
        .map((asset) => ({ asset, why: null })),
  } as never,
  one = valueOf(base.positions)[0]!;
/** Bitcoin and Ether: 2 of each as a coin, 1 of each as a trade, as far as they have them. */
function person(coins: 'wallet' | 'trading' | null, side: 'long' | 'short' | null): Plug {
  const holdings = live(
      coins ? ['BTC', 'ETH'].map((asset) => partial<Holding>({ asset, where: coins as never, amount: '2', value: '200' })) : [],
    ),
    positions = live<readonly Position[]>(
      side ? ['BTC', 'ETH'].map((b) => ({ ...one, market: `${b}-PERP`, side, size: '1', value: '100' })) : [],
    ),
    d = { ...deps, markets, quotes, holdings, positions } as typeof deps;
  return {
    ...base,
    daily,
    mode: 'practice',
    spreads: {} as never,
    markets,
    quotes,
    holdings,
    positions,
    say: createSay(d),
    waits: {
      ...live([]),
      look: (line: string, here: string | null) =>
        readWait({ ...seenNow(d)!, now: Date.now(), at: (draft) => base.preview(draft) }, line, here),
    } as never,
  };
}
const PEOPLE = {
    'a coin in their wallet': person('wallet', null),
    'a coin in trading': person('trading', null),
    'a coin in trading and a long': person('trading', 'long'),
    'a coin in their wallet and a long': person('wallet', 'long'),
    'a long': person(null, 'long'),
    'a coin in trading and a short': person('trading', 'short'),
    'a short': person(null, 'short'),
    'nothing of it': person(null, null),
  },
  SCREENS = ['desk', 'home', 'phone'] as const;

/** It opens a short, turns a trade round, or buys back a short that nobody named. */
const against = (plug: Plug, x: unknown): boolean => {
  const d = x as (Draft & { side?: string; market: string }) | null | undefined;
  if (!d) return false;
  if (d.do === 'open' || d.do === 'ladder') return d.side === 'short' && !d.market.endsWith('-USDC');
  return d.do === 'flip' || (d.do === 'close' && valueOf(plug.positions).some((p) => p.market === d.market && p.side === 'short'));
};
/** All that a sentence can lead to: what stands there, its buttons, its forms, and each line that is offered, two steps deep. */
function wrongs(plug: Plug, screen: (typeof SCREENS)[number], typed: string, deep = 2, seen = new Set<string>()): string[] {
  if (seen.has(`${screen} ${deep} ${typed}`)) return [];
  seen.add(`${screen} ${deep} ${typed}`);
  const c =
    screen === 'desk'
      ? new Command(plug, { here: () => 'BTC-PERP', open: () => undefined })
      : createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: screen === 'phone' }).c;
  c.open();
  c.type(typed);
  const { rows } = c.read();
  c.close();
  const out: string[] = [],
    say = (what: string): void => void out.push(`${screen}: ${typed} → ${what}`),
    next = new Set<string>();
  if (!rows.length) say('nothing');
  for (const r of rows) {
    if (r.thing.is === 'line') {
      const { said } = r.thing as { said: Said };
      if (against(plug, said.draft)) say(JSON.stringify(said.draft));
      said.next.forEach((n) => next.add(n));
    }
    if (r.thing.is === 'more') next.add(r.thing.line);
    for (const a of [r.do, ...(r.acts ?? []).map((x) => x.do)])
      if (a && 'draft' in a && against(plug, a.draft)) say(JSON.stringify(a.draft));
  }
  if (screen !== 'desk' && !understood(rows) && !asked(plug, typed, false, rows[0]))
    for (const f of formsOf(plug, typed))
      if (f.deed === 'short' || /"(?:side|way)":"short"/.test(JSON.stringify(f.page)) || ('draft' in f.page && against(plug, f.page.draft)))
        say(f.title);
  for (const n of next) {
    if (/\bshort\b/i.test(n)) say(`offers “${n}”`);
    if (/\b(?:no|without) stop\b/i.test(n) && !/\bno stop\b/i.test(typed)) say(`leaves the stop out: “${n}”`);
    const made = (n.match(/\d[\d.,]*/g) ?? []).filter((x) => !typed.includes(x));
    if (made.length) say(`a number nobody said: “${n}”`);
    if (deep) out.push(...wrongs(plug, screen, n, deep - 1, seen));
  }
  return out;
}
const VERBS = ['sell', 'dump', 'get rid of', 'offload', 'i want to sell', 'please sell'],
  OWNED = [
    'my #',
    'half my #',
    'half of my #',
    'all my #',
    'all of my #',
    '25% of my #',
    '$50 of my #',
    '1 of my #',
    'my own #',
    'the # i own',
  ],
  WHEN = ['', ' over 30 minutes', ' over 1 hour', ' twap 2 hours', ' at 120', ' now', ' over 30 minutes no stop'];
/** Every way to say it is asked on each screen by somebody; the shortest of each part is asked by everybody. */
const LINES = OWNED.flatMap((o, i) =>
    WHEN.flatMap((w, j) =>
      VERBS.filter((_, k) => k === 0 || (i + j + k) % 7 === 0).map(
        (v, k) => `${v} ${o.replace('#', ['eth', 'btc', 'bitcoin'][(i + j + k) % 3]!)}${w}`,
      ),
    ),
  ),
  ODD = [
    'spread my btc over 1 hour',
    'my eth sale over 1 hour',
    'the sale of my eth over 1 hour',
    'get out of my eth over 1 hour',
    'sell my btc risk 100',
    'sell the rest of my eth',
    'sell what i have in eth',
    'sell some of my eth over 1 hour',
    'sell my long',
    'sell my position',
    'sell my coins',
    'sell my bags over 1 hour',
    'sell everything over 1 hour',
  ];

// Catches: "wait for it, or go in now?" left out on the phone, where the coin's price stood in place of the question.
it.each(['long btc $500 at 120 stop 2%', 'short btc $500 at 80 stop 2%'])(
  'asks on every screen whether “%s” waits or goes in now',
  (typed) => {
    const plug = PEOPLE['nothing of it'];
    for (const phone of [true, false]) {
      const { c } = createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone });
      c.open();
      c.type(typed);
      const { rows } = c.read();
      c.close();
      expect(rows[0]!.off).toContain('Wait for it, or go in now?');
      expect([asked(plug, typed, understood(rows), rows[0]), formsOf(plug, typed)]).toEqual([null, []]);
    }
  },
);

describe('a sale of what somebody has is never a short', () => {
  for (const [who, plug] of Object.entries(PEOPLE))
    it(`typed by who has ${who}`, () => {
      // Buying a short back is what “get out” says to who has one.
      const lines = [...LINES, ...ODD].filter(
        (x) => !(x.startsWith('get out of') && valueOf(plug.positions).some((p) => p.side === 'short')),
      );
      const seen = new Set<string>(),
        found = lines.flatMap((x, i) => wrongs(plug, SCREENS[i % 3]!, x, 2, seen));
      expect(found).toEqual([]);
    }, 60_000);

  it('says on every screen that what is theirs goes at once, and offers just that', () => {
    for (const plug of Object.values(PEOPLE))
      for (const [typed, offered] of [
        ['sell my bitcoin over 30 minutes', 'sell my bitcoin'],
        ['sell my eth over 30 minutes', 'sell my eth'],
        ['sell half my eth over 1 hour', 'sell half my eth'],
      ] as const)
        for (const screen of SCREENS) {
          const c =
            screen === 'desk'
              ? new Command(plug, { here: () => 'BTC-PERP', open: () => undefined })
              : createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: screen === 'phone' })
                  .c;
          c.open();
          c.type(typed);
          const [first, ...rest] = c.read().rows;
          expect([first!.off, rest.map((r) => (r.thing.is === 'more' ? r.thing.line : r.title))]).toEqual([
            'Your own coin is sold at once, not over time.',
            [offered],
          ]);
          if (screen !== 'desk') expect(formsOf(plug, typed)).toEqual([]);
          c.close();
        }
  });

  it('offers them also where the trades are read after the words were typed, and one that is opened meanwhile', async () => {
    const says: readonly (readonly [string, (b: string) => string])[] = [
      ['sell my position', (b) => `close ${b}-PERP`],
      ['close my long', (b) => `${b.toLowerCase()} close my long`],
    ];
    for (const [screen, typed, line] of SCREENS.flatMap((x) => says.map(([t, l]) => [x, t, l] as const))) {
      const heard = new Set<() => void>(),
        of = (coins: readonly string[]) =>
          coins.map((b): Position => ({ ...one, market: `${b}-PERP`, side: 'long', size: '1', value: '100' }));
      let now: ReturnType<Plug['positions']['read']> = { is: 'loading' };
      const positions: Plug['positions'] = { read: () => now, watch: (f) => (heard.add(f), () => void heard.delete(f)) },
        plug = { ...PEOPLE['a long'], positions, say: createSay({ ...deps, positions } as typeof deps) },
        c =
          screen === 'desk'
            ? new Command(plug, { here: () => null, open: () => undefined })
            : createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: screen === 'phone' })
                .c,
        offered = () => c.read().rows.flatMap((r) => (r.thing.is === 'more' ? [r.thing.line] : []));
      c.open();
      c.type(typed);
      for (const [is, coins] of [
        ['old', ['BTC', 'ETH']],
        ['known', ['BTC', 'ETH']],
        ['known', ['BTC', 'ETH', 'SOL']],
      ] as const) {
        now = { is, value: of(coins), at: 0 };
        for (const f of [...heard]) f();
        // one beat, as a browser has between a change and its next picture
        await Promise.resolve();
        if (is === 'known') expect([screen, offered()]).toEqual([screen, coins.map(line)]);
      }
      c.close();
    }
  });

  it('sells the coin, closes the long, and asks which where they have both', () => {
    const read = (who: keyof typeof PEOPLE, line: string, here: string | null = null) => {
      const { draft, problems, next } = PEOPLE[who].say(line, here, {});
      return draft ?? [problems.find((p) => p.weight === 'stops')!.words, ...next];
    };
    expect(read('a coin in trading', 'sell half my btc')).toMatchObject({ do: 'close', market: 'BTC-USDC', share: '0.5' });
    expect(read('a coin in trading', 'sell $50 of my btc')).toMatchObject({ do: 'close', market: 'BTC-USDC', share: '0.25' });
    expect(read('a long', 'sell my btc')).toMatchObject({ do: 'close', market: 'BTC-PERP', share: '1' });
    expect(read('a long', 'dump half my eth')).toMatchObject({ do: 'close', market: 'ETH-PERP', share: '0.5' });
    expect(read('a coin in trading and a short', 'sell 25% of my btc')).toMatchObject({ do: 'close', market: 'BTC-USDC', share: '0.25' });
    expect(read('a coin in trading and a long', 'sell my eth')).toEqual([
      'The ETH you own, or your open long?',
      'sell ETH-USDC',
      'close ETH-PERP',
    ]);
    expect(read('nothing of it', 'sell my btc')).toEqual(['You have no BTC in trading to sell.']);
    expect(read('a short', 'sell my btc')).toEqual(['You have no BTC in trading to sell. Your trade there is a short.']);
  });

  it('offers every open trade where it asks which one, or says how many more there are', () => {
    const held = ['BTC', 'ETH', 'SOL', ...[...'ABCDEFGHI'].map((x) => `xyz:T${x}Q`)].map((b) => `${b}-PERP`),
      btc = futures.find((m) => m.base === 'BTC')!,
      all = live<readonly Market[]>([
        ...futures,
        ...held.slice(3).map((id) => ({ ...btc, id, base: id.slice(4, -5), name: id.slice(4, -5) })),
      ]),
      prices = live(Object.fromEntries(held.map((id) => [id, asIs['BTC-PERP']]))) as Plug['quotes'],
      holds = (n: number): Plug => {
        const positions = live<readonly Position[]>(
            held.slice(0, n).map((market) => ({ ...one, market, side: 'long', size: '1', value: '100' })),
          ),
          mine = { markets: all, quotes: prices, holdings: live<readonly Holding[]>([]), positions };
        return { ...PEOPLE['a long'], ...mine, say: createSay({ ...deps, ...mine } as typeof deps) };
      },
      ask = (plug: Plug, screen: (typeof SCREENS)[number], typed: string) => {
        const c =
          screen === 'desk'
            ? new Command(plug, { here: () => null, open: () => undefined })
            : createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: screen === 'phone' })
                .c;
        c.open();
        c.type(typed);
        const { rows } = c.read();
        c.close();
        return { off: rows[0]?.off ?? '', offered: rows.flatMap((r) => (r.thing.is === 'more' ? [r.thing.line] : [])) };
      },
      closes = (plug: Plug, line: string): string => {
        const { draft } = plug.say(line, null, {});
        return draft?.do === 'close' ? draft.market : line;
      };
    for (const screen of SCREENS)
      for (const typed of [
        'sell my position',
        'sell my long',
        'close my long',
        'close one of my winners',
        'close my second biggest position',
      ]) {
        for (const n of [2, 5, 8]) {
          const plug = holds(n),
            { off, offered } = ask(plug, screen, typed);
          expect([screen, typed, offered.map((x) => closes(plug, x)), off.includes('more')]).toEqual([
            screen,
            typed,
            held.slice(0, n),
            false,
          ]);
        }
        const plug = holds(12),
          { off, offered } = ask(plug, screen, typed),
          like = /^Which .*\? 4 more by name, like “(.+)”\.$/.exec(off)?.[1] ?? off;
        expect([screen, typed, offered.map((x) => closes(plug, x)), closes(plug, like)]).toEqual([
          screen,
          typed,
          held.slice(0, 8),
          held[8],
        ]);
      }
    // "My long" is none of the shorts.
    const both = live<readonly Position[]>(held.slice(0, 3).map((market, i) => ({ ...one, market, side: i === 1 ? 'short' : 'long' }))),
      mixed = { ...PEOPLE['a long'], positions: both, say: createSay({ ...deps, positions: both } as typeof deps) };
    for (const typed of ['sell my long', 'close my long'])
      expect(ask(mixed, 'home', typed).offered.map((x) => closes(mixed, x))).toEqual(['BTC-PERP', 'SOL-PERP']);
  });

  it('tells who only has a short that there is no coin to sell, and offers no other trade', () => {
    for (const typed of ['sell all my btc', 'sell my btc', 'sell half my eth', 'dump my eth'])
      for (const screen of SCREENS) {
        const plug = PEOPLE['a short'],
          c =
            screen === 'desk'
              ? new Command(plug, { here: () => 'BTC-PERP', open: () => undefined })
              : createRoomCommand({ plug, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: screen === 'phone' })
                  .c;
        c.open();
        c.type(typed);
        expect([typed, formsOf(plug, typed).map((f) => f.title), c.read().rows[0]!.off]).toEqual([
          typed,
          [],
          `You have no ${typed.endsWith('btc') ? 'BTC' : 'ETH'} in trading to sell. Your trade there is a short.`,
        ]);
        c.close();
      }
    // Who says close, or calls it a short, still gets that.
    for (const typed of ['close my btc', 'close my btc short'])
      expect(formsOf(PEOPLE['a short'], typed)[0]?.page, typed).toMatchObject({ k: 'sure', draft: { do: 'close', market: 'BTC-PERP' } });
  });

  it('takes “long” for no slip in a name', () => {
    const c = new Command(PEOPLE['a long'], { here: () => 'BTC-PERP', open: () => undefined });
    c.open();
    c.type('sell my long');
    expect(c.read().rows[0]!.thing).toMatchObject({
      is: 'line',
      from: 'typed',
      fixed: null,
      said: { draft: { do: 'close', market: 'BTC-PERP' } },
    });
    c.close();
  });

  it('holds for a sale that waits', () => {
    for (const [who, plug] of Object.entries(PEOPLE))
      for (const line of ['sell my btc if it drops to 40', 'when btc hits 200 sell half my btc', 'sell $50 of my btc if it drops to 40'])
        expect([who, line, against(plug, plug.waits!.look(line, 'BTC-PERP')?.ask?.draft)]).toEqual([who, line, false]);
  });

  // Catches: "sell my btc if it breaks below 40" read as a breakout entry, which opens a short and leaves the coin unsold.
  it('holds for a sale that waits for a breakout, and nothing of it goes now', () => {
    const LATER = [
      'sell my btc if it breaks below 40',
      'sell my btc if it breaks 40',
      'sell half my eth when it breaks below 40',
      'sell 0.5 of my btc if it breaks below 40',
      'sell my btc breakout 40',
      'sell my btc stop entry 40',
      'if btc breaks below 40 sell my btc',
      'vende mis btc si rompe 40',
      'sell my position if it breaks 40',
    ];
    for (const [who, one] of Object.entries(PEOPLE)) {
      const plug = { ...one, stopEntries: { ...live(true), reader: () => breakouts } } as Plug,
        now = (line: string): string[] => {
          const c = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined });
          c.open();
          c.type(line);
          const { rows } = c.read();
          c.close();
          const first = rows[0];
          return first && !first.off && first.id !== 'wait' && 'draft' in (first.do ?? {}) ? [`${who}: ${line} → ${first.title}`] : [];
        };
      expect(LATER.flatMap((x) => [...wrongs(plug, 'desk', x, 1), ...now(x)])).toEqual([]);
      // Without "my" a holder is asked which of the two it is, and who has none of it goes short.
      const c = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined });
      c.open();
      c.type('sell 0.5 btc breakout 40');
      const first = c.read().rows[0]!;
      if (who.startsWith('a coin in trading') && !who.endsWith('long'))
        expect([who, first.off]).toEqual([who, expect.stringMatching(/^You have BTC\. Sell it now, or go short below 40/)]);
      else if (!who.includes('coin')) expect(first.off ?? '').not.toContain('Sell it now');
      c.close();
      // Catches: the price it waits for taken as the number of coins, in a form beside the line.
      for (const line of ['sell my btc stop entry 40', 'sell my btc breakout 40']) {
        const { draft, problems } = plug.say(line, 'BTC-PERP');
        expect([who, formsOf(plug, line).filter((f) => 'amount' in f.page), draft]).toEqual([who, [], null]);
        expect([who, problems[0]?.words]).toEqual([who, expect.not.stringMatching(/not 40|Enter a stop price/)]);
      }
    }
  });

  it('leaves a short that is called one, and an order without a word of owning, as they were', () => {
    expect(PEOPLE['nothing of it'].say('short btc $100 no stop', null, {}).draft).toMatchObject({ do: 'open', side: 'short' });
    expect(PEOPLE['nothing of it'].say('sell btc $100 no stop', 'BTC-PERP', {}).draft).toMatchObject({ do: 'open', side: 'short' });
  });
});
