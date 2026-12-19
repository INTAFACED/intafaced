// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PAGES } from './actions';
import { findMatch, isGapped, pageMatch } from './find';
import appPages from './finding-pages.json';
import table from './finding-table.json';
import { FULL_MARKETS, fullRows } from './fullrows';
import { setClock, setMine } from './mine';
import { search } from './search';
import { getWorld, type Coin } from './store';
import { getUi, setQuery } from './ui';

const coin = (ticker: string, name: string, last = '100'): Coin => ({
  coin: ticker,
  name,
  perp: `${ticker}-PERP`,
  spot: `${ticker}-USDC`,
  last,
  change: '0',
  volume: '1',
});
const NOW = 1_800_000_000_000;
const COINS = [coin('BTC', 'Bitcoin', '60000'), coin('ETH', 'Ethereum', '3000'), coin('SOL', 'Solana', '150')];
const position = (ticker: string) => ({
  symbol: `${ticker}-PERP`,
  coin: ticker,
  side: 'long' as const,
  size: '1',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  margin: '10',
  leverageBps: 100000,
});
const ids = (typed: string) => search(typed, null).map((r) => r.id);

type Row = { title: string; subtitle?: string; keywords?: string[] };
const kindOf = (r: Row) => (r.subtitle ? 'coin' : r.keywords ? 'page' : 'action');
const matchOfRow = (typed: string, r: Row) =>
  r.keywords ? pageMatch(typed, r.title, r.keywords.join(' ')) : findMatch(typed, r.title, r.subtitle);

describe('finding rows from typed text', () => {
  afterEach(() => setClock(null));
  beforeEach(() => {
    setClock(() => NOW);
    Object.assign(getWorld(), {
      ready: true,
      coins: COINS,
      positions: [],
      orders: [],
      cash: { spot: '2500', futures: '1500' },
      held: { BTC: '0.2', ETH: '2' },
    });
    setMine({ words: [], uses: {}, recent: [] });
  });

  // Catches: a page renamed or given a new second word, which would leave the lab table judging rows the box no longer has
  it('uses the same page names and second words as the lab table', () => {
    expect(PAGES.map((p) => ({ title: p.title, keywords: p.also.split(' ') }))).toEqual((table.rows as Row[]).filter((r) => r.keywords));
  });

  // Catches: finding drifting looser or stricter than the recorded Medium level for any of the 157 recorded texts
  it.each(Object.entries(table.answers as Record<string, string[]>))('finds the rows the lab table lists for "%s"', (typed, wanted) => {
    const found = (table.rows as Row[]).filter((r) => matchOfRow(typed, r) !== null).map((r) => r.title);
    expect(found.sort()).toEqual([...wanted].sort());
  });

  // Catches: a change of rank that reorders rows of one kind away from the recorded order without anyone noticing
  it('orders rows of one kind as the lab table does', () => {
    const differ: Record<string, string[]> = {};
    for (const [typed, wanted] of Object.entries(table.answers as Record<string, string[]>))
      for (const kind of ['coin', 'page', 'action']) {
        const ours = (table.rows as Row[])
          .filter((r) => kindOf(r) === kind)
          .map((r) => ({ title: r.title, points: matchOfRow(typed, r)?.points ?? -1 }))
          .filter((x) => x.points >= 0)
          .sort((a, b) => b.points - a.points || a.title.localeCompare(b.title))
          .map((x) => x.title);
        const theirs = wanted.filter((title) => ours.includes(title));
        if (ours.join() !== theirs.join()) differ[`${typed} (${kind})`] = ours;
      }
    expect(differ).toEqual({});
  });

  // Catches: a return to whole-piece matching, where one missed letter finds nothing
  it.each([
    ['btcoin', 'coin:BTC'],
    ['ethrm', 'coin:ETH'],
    ['slna', 'coin:SOL'],
  ])('finds a name from letters in order with gaps: %s', (typed, id) => {
    expect(ids(typed)[0]).toBe(id);
  });

  // Catches: letters being accepted out of order or replaced
  it('never matches swapped or wrong letters', () => {
    for (const typed of ['bitocin', 'bitcoim', 'soalna', 'ethx']) expect(ids(typed).filter((id) => id.startsWith('coin:'))).toEqual([]);
  });

  // Catches: an accent, a star, an emoji or full-width letters in the typed text hiding the row
  it.each(['bítcoin', 'bit★coin', '★bitcoin', 'bit😀coin', '❤️ bitcoin', 'ＢＴＣ'])('ignores accents, signs and emoji: %s', (typed) => {
    expect(ids(typed)[0]).toBe('coin:BTC');
  });

  // Catches: text that is empty once its signs are ignored matching every row
  it('finds nothing from signs alone', () => {
    for (const typed of ['★', '😀', '❤️']) expect(ids(typed)).toEqual([]);
  });

  // Catches: the name and the ticker being matched only one at a time, or in one order
  it.each(['bitcoin btc', 'btc bitcoin', 'BTC bit'])('finds a row by its name and second name in either order: %s', (typed) => {
    expect(ids(typed)[0]).toBe('coin:BTC');
  });

  // Catches: a typed space hiding a one-word name, or being skipped in a name that has its own
  it('skips a typed space when the name has none', () => {
    expect(ids('bit coin')[0]).toBe('coin:BTC');
    expect(findMatch('pr o', 'Pro Desk')).toBeNull();
  });

  // Catches: a space typed last hiding the row it was found by
  it('still finds Bitcoin with a space typed last', () => {
    expect(ids('bitcoin ')[0]).toBe('coin:BTC');
  });

  // Catches: a short word answering only to the case it was saved in
  it('keeps short words case-blind, and ignores a sign typed with one', () => {
    setMine({ words: [{ word: 'bb', action: 'buy', thing: 'coin:BTC' }] });
    for (const typed of ['bb', 'BB', 'Bb', '★bb']) expect(ids(typed)[0]).toBe('buy|coin:BTC');
  });

  // Catches: frequent use lifting a loosely matched coin above the one named exactly
  it('puts exact, then begun names above names found with gaps, however often those were used', () => {
    getWorld().coins = [coin('SXOL', 'Sxoxl'), coin('SOLX', 'Solxa'), ...COINS];
    setMine({ uses: { 'coin:SXOL': { points: 500, at: NOW, texts: [] } } });
    expect(ids('sol').filter((id) => id.startsWith('coin:'))).toEqual(['coin:SOL', 'coin:SOLX', 'coin:SXOL']);
  });

  // Catches: a gapped match taking the first row among 1,320 markets, where Enter would open the wrong coin
  it('keeps the first coin for every begun ticker and name in the full-size list free of gapped matches', () => {
    const { coins } = fullRows(COINS.map((c) => c.coin));
    expect(coins).toHaveLength(FULL_MARKETS);
    getWorld().coins = [...COINS, ...coins];
    for (const c of [...COINS, ...coins.slice(0, 60)]) {
      expect(ids(c.coin)[0]).toBe(`coin:${c.coin}`);
      const first = search(c.name.slice(0, 3), null)[0]!;
      const named = getWorld().coins.find((x) => `coin:${x.coin}` === first.id);
      if (named) expect(isGapped(findMatch(c.name.slice(0, 3), named.name, named.coin)!)).toBe(false);
    }
  });

  // Catches: a money row for a coin the person did not name appearing beside or above the one they did
  it('never offers a trade or a close of a loosely matched coin beside one named exactly', () => {
    const loose = coin('SXOL', 'Sxoxl');
    getWorld().coins = [loose, ...COINS];
    getWorld().held = { SXOL: '5' };
    getWorld().positions = [position('SXOL'), position('SOL')];
    expect(ids('close sol')).toEqual(['close-half|position:SOL-PERP', 'close-all|position:SOL-PERP']);
    for (const typed of ['sell sol', 'sell 1 sol', 'buy 100 sol', 'long sol 1', 'convert sol', '10 usdc in sol', 'alert sol'])
      expect(JSON.stringify(search(typed, null))).not.toContain('SXOL');
  });

  // Catches: balances, actions or app rooms being listed in their own order or their own block instead of by how well the text finds them
  it('lists equals on screen as Raycast does', () => {
    const labels = (typed: string) => search(typed, null).map((r) => r.label);
    const before = (typed: string, first: string, second: string) => {
      expect(labels(typed)).toEqual(expect.arrayContaining([first, second]));
      expect(labels(typed).indexOf(first)).toBeLessThan(labels(typed).indexOf(second));
    };
    before('se', 'Buy or sell', 'Ready to use');
    before('with', 'Shared with me', 'Withdraw');
    before('cash', 'Cash in Futures', 'Cash in Spot');
    before('set', 'Security', 'Account');
    before('trade', 'Tier and perks', 'Activity');
    expect(labels('con').filter((x) => x === 'Convert')).toHaveLength(1);
  });

  // Catches: a row whose name starts with a word the box also reads as a command, such as move or close, going missing as its name is typed
  it('finds every row by its whole name and by any begun part of it', () => {
    getWorld().coins = [...COINS, coin('ALLO', 'Allora'), coin('STOP', 'Stop Token')];
    getWorld().positions = [position('BTC')];
    getWorld().orders = [{ id: 'o1', symbol: 'BTC-USDC', coin: 'BTC', side: 'sell', price: '70000', amount: '0.1' }];
    const rows = {
      'g:trade': 'Buy or sell',
      'g:move': 'Move between your accounts',
      'g:deposit': 'Deposit',
      'g:withdraw': 'Withdraw',
      'g:convert': 'Convert',
      'g:alert': 'Tell me at a price',
      'g:words': 'Your short words',
      'g:keys': 'Letter keys on pages',
      ...Object.fromEntries(PAGES.map((p) => [`page:${p.path}`, p.title])),
      'coin:ALLO': 'Allora',
      'coin:STOP': 'Stop Token',
      'position:BTC-PERP': 'Your Bitcoin long',
      'order:o1': 'Your order to sell 0.1 BTC',
      'close-half|position:BTC-PERP': 'Close half of your Bitcoin long',
      'close-all|position:BTC-PERP': 'Close all of your Bitcoin long',
      'protect|position:BTC-PERP': 'Protect your Bitcoin long',
      'reverse|position:BTC-PERP': 'Reverse your Bitcoin long',
      'alert|coin:SOL': 'Tell me when Solana reaches…',
    };
    const missing: string[] = [];
    for (const [id, name] of Object.entries(rows))
      for (const typed of [name, name.slice(0, -1), name.slice(0, Math.ceil(name.length / 2)), name.split(' ')[0]!.slice(0, 5)])
        if (id !== 'alert|coin:SOL' || typed.includes('So')) if (!ids(typed).includes(id)) missing.push(`${typed} -> ${id}`);
    expect(missing).toEqual([]);
    expect(ids('move b')).toContain('g:move');
    expect(ids('move between')[0]).toBe('g:move');
    expect(ids('convert')[0]).toBe('g:convert');
    expect(ids('convert')).toContain('form:convert:BTC:ETH');
  });

  // Catches: app pages found by scattered letters kept below weaker matches, or cut off, where the lab ranks every page by its points
  it.each(Object.entries(appPages.answers as Record<string, string[]>))('ranks our app pages as the lab does for "%s"', (typed, wanted) => {
    getWorld().coins = appPages.coins.map(([name, ticker]) => coin(ticker!, name!));
    const coins = new Set(appPages.coins.map(([name]) => name));
    const listedAsFees = 'Trading fees';
    const lab = wanted.filter((x) => !coins.has(x) && x !== listedAsFees);
    const all = search(typed, null).map((r) => r.label);
    const found = all.filter((x) => lab.includes(x));
    expect(found).toEqual(lab.slice(0, found.length));
    expect(all.length === 8 || found.length === lab.length).toBe(true);
    expect(found.length).toBeGreaterThan(Math.min(lab.length, 8) / 2);
  });

  // Catches: the lift for a whole word inside a name putting another coin first on a money row, where one press opens its form
  it('puts a begun name first after a trade word, and a whole word first when only finding', () => {
    getWorld().coins = [coin('PUN', 'Punana Chain'), coin('LINK', 'Chainlink'), ...COINS];
    expect(ids('chain').filter((id) => id.startsWith('coin:'))).toEqual(['coin:PUN', 'coin:LINK']);
    expect(ids('buy chain')[0]).toBe('buy|coin:LINK');
    expect(ids('long chain 1')[0]).toBe('perp:buy:LINK');
    expect(ids('convert 10 usdc to chain')).toEqual(['form:convert:USDC:LINK']);
  });

  // Catches: scattered letters such as short l bringing up a close of an open position
  it('never offers to close or protect a position from gapped letters', () => {
    getWorld().positions = [position('BTC'), position('SOL')];
    for (const typed of ['short l', 'pr o', 'clhf']) expect(ids(typed).filter((id) => /^(close|protect|reverse)/.test(id))).toEqual([]);
  });

  // Catches: plain words such as long term reading as a futures order because their letters sit inside a coin name
  it('finds a coin from gapped letters after a trade word only when they begin its name', () => {
    expect(ids('buy btcoin')).toEqual(['buy|coin:BTC']);
    expect(ids('long ethrm 1')).toContain('perp:buy:ETH');
    expect(ids('long term').filter((id) => id.startsWith('perp:'))).toEqual([]);
  });

  // Catches: text that names no coin ranking every coin above the balances it asks for
  it('keeps balances first for usdc, and converts between the first two coins when none is named', () => {
    expect(
      ids('usdc')
        .slice(0, 3)
        .every((id) => id.startsWith('balance:')),
    ).toBe(true);
    expect(ids('convert').slice(0, 2)).toEqual(['g:convert', 'form:convert:BTC:ETH']);
  });

  // Catches: looser matching opening a form while the person is still typing
  it('opens nothing by itself while gapped text is typed', () => {
    const before = getUi().stack;
    for (const typed of ['btcoin', 'btcoin ', 'buy btcoin ', 'buy 100 btcoin', 'cls btc']) setQuery(typed);
    expect(getUi().stack).toEqual(before);
  });
});
