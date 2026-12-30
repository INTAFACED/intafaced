/** Shared room command setup and result-to-page resolver for desktop palette and phone dock. */
import { pageForLine } from './columns/one-line.ts';
import { Command, type Ask, type Place, type Row as Found } from '../base/command/index.ts';
import { gapOf } from '../base/command/gap.ts';
import type { Visit } from '../base/house.ts';
import { feesPlace } from '../base/nowhere.ts';
import { asTicket, marginStore, needsAccount, ticketOptions } from '../base/ticket-terms.ts';
import { borrowedNow } from '../base/borrowed.ts';
import { placesNextDoor } from '../base/next-door.ts';
import { FIRST as RECORDED, RECORDED_ALSO, RECORDED_TITLE, recordedOn, recordedOnPhone } from '../base/recorded.ts';
import { LAB_ALSO, LAB_CALLED, labRuns, LAB_TITLE } from '../base/lab-of.ts';
import { REPLAY_ALSO, REPLAY_THEIRS, REPLAY_TITLE } from '../base/replay-of.ts';
import type { MarketId, Plug } from '../plug.ts';
import { coinOf, idOf, known, nowherePage, repairs, type Page } from './columns/trail.ts';

/** What people who have never seen the desk call it. */
const DESK = ['desk', 'trade', 'trading', 'chart', 'charts', 'terminal'];

/** The form of a trade that lacks its size or its stop, with everything in it that was said. */
function askedFor(plug: Plug, line: string): Page | null {
  const gap = gapOf(plug, line);
  if (!gap) return null;
  const { draft: d, without } = gap,
    id = idOf(plug, d.market),
    at = d.kind === 'limit' && d.price ? { at: d.price } : {},
    worth = without.size ? null : d.size.in === 'quote' ? d.size.amount : (plug.preview(d).value ?? null);
  if (known(plug.markets.read())?.find((m) => m.id === d.market)?.kind === 'spot')
    return { k: 'swap', id, way: d.side === 'long' ? 'buy' : 'sell', ...(worth ? { amount: worth } : {}), ...at };
  return {
    k: 'trade',
    id,
    market: d.market,
    side: d.side,
    ...(worth ? { amount: worth } : {}),
    ...(d.leverage ? { lever: Number(d.leverage) } : {}),
    ...at,
    ...(without.stop || d.stop === 'none' ? {} : { stop: d.stop }),
    ...(d.target === 'none' ? {} : { target: d.target }),
  };
}

export function createRoomCommand({
  plug,
  here,
  go,
  visit,
  own,
  onColours,
  phone = false,
}: {
  plug: Plug;
  here(): MarketId | null;
  go(p: Page): void;
  visit(v: Visit, to: (p: Page) => void, looking: boolean): void;
  own?(): void;
  onColours(): void;
  phone?: boolean;
}) {
  let caught: Page | null = null,
    looking = false;
  const to = (p: Page): void => {
    if (looking) caught = p;
    else go(p);
  };
  const places: Place[] = [
    // A restored market may have closed since the shortcut was listed.
    phone
      ? {
          id: 'desk',
          title: 'Trade on the phone',
          called: DESK,
          kind: 'room',
          go: () => to(coinOf(plug, here() ?? 'BTC-PERP')),
        }
      : {
          id: 'desk',
          title: 'Desk',
          called: DESK,
          also: 'positions leverage candles order book',
          kind: 'room',
          go: () => visit({ room: 'desk' }, to, looking),
        },
    {
      id: 'home',
      title: 'Home',
      called: ['start', 'overview', 'dashboard'],
      also: phone ? 'positions first page' : 'first page',
      kind: 'room',
      go: () => visit({ room: 'home' }, to, looking),
    },
    { id: 'money', title: 'Money', kind: 'room', go: () => visit({ room: 'money' }, to, looking) },
  ];
  for (const [id, title, called, also, page] of [
    ['worth', 'Everything you have', ['portfolio', 'balance', 'net worth'], 'total worth money', { k: 'worth' }],
    ['next', 'What comes next', [], 'orders stops targets waiting', { k: 'next' }],
    ['activity', 'Activity', ['profit'], 'history trades orders journal results pnl loss what happened', { k: 'activity' }],
    ['markets', 'Markets', ['prices'], phone ? 'coins' : 'coins shares stocks', { k: 'markets' }],
    ['add', 'Add money', ['deposit'], 'receive fund', { k: 'add' }],
    ['people', 'Send money', ['transfer', 'pay'], '', { k: 'people' }],
    ['withdraw', 'Withdraw to your wallet', ['cash out'], 'take', { k: 'shift', from: 'trading', to: 'wallet' }],
    ['trading', 'Trading account', [], 'margin free', { k: 'place', where: 'trading' }],
    ['wallet', 'Your wallet', ['wallet'], 'coins', { k: 'place', where: 'wallet' }],
    ['buy', 'Buy a coin', [], 'purchase', { k: 'markets', buy: true }],
    [
      'account',
      'Your account',
      ['account', 'settings', 'profile'],
      'security safe devices password api keys programs alerts notices notifications who is signed in',
      { k: 'account' },
    ],
  ] as [string, string, string[], string, Page][])
    places.push({ id, title, called, also, kind: 'room', go: () => to(page) });
  places.push({
    id: 'replay',
    get title() {
      return borrowedNow(plug) ? REPLAY_THEIRS : REPLAY_TITLE;
    },
    also: REPLAY_ALSO,
    kind: 'room',
    go: () => visit({ room: 'replay' }, to, looking),
  });
  if (plug.lab)
    places.push({
      id: 'lab',
      title: LAB_TITLE,
      called: LAB_CALLED,
      also: LAB_ALSO,
      now: () => 'Say it in your own words, and see what it would have made after every cost.',
      kind: 'room',
      go: () => {
        const market = here();
        visit({ room: 'lab', ...(market ? { market } : {}) }, to, looking);
      },
    });
  // The desk and the phone each have a screen of their own for it, at the same address.
  if (plug.replay && (phone ? recordedOnPhone() : recordedOn()))
    places.push({
      id: 'recorded',
      title: RECORDED_TITLE,
      also: RECORDED_ALSO,
      kind: 'room',
      go: () => visit({ room: 'desk', part: RECORDED }, to, looking),
    });
  places.push({
    id: 'colours',
    title: 'Colours',
    also: 'colors tones themes look dark light corners',
    kind: 'setting',
    go: () => {
      if (looking) return;
      onColours();
    },
  });
  places.push(feesPlace((it) => to(nowherePage(it))));
  const options = ticketOptions(plug);
  const c = new Command(plug, {
    terms: (said) => {
      const d = said.draft;
      if (d?.do !== 'open' || d.when || d.closesOnly) return said;
      const who = plug.who.read();
      if ('value' in who && needsAccount(who.value)) return said;
      return asTicket(plug, said, options);
    },
    tradeSettings: (market) => {
      const current = plug.setting?.(market);
      return [options, marginStore(plug), ...(current ? [current] : [])];
    },
    tells: true,
    owns: true,
    here,
    open: (m: MarketId) => to(coinOf(plug, m)),
    // A room of another service is offered while that service answers, and not a moment longer.
    places: () => [...places.filter((one) => one.id !== 'lab' || labRuns(plug)), ...placesNextDoor(plug.nextDoor)],
    prepareStop: (line) => {
      const page = pageForLine(plug, line);
      if (page) to(page);
    },
    review: (draft) => to({ k: 'sure', draft }),
    money: (draft) => to({ k: 'suremoney', draft }),
    sale: (ask) => to({ k: 'suresell', ask }),
    told: (words, good) => to({ k: 'told', words, good }),
    person: (act) => to({ k: 'account', act }),
    visit: (v) => visit(v, to, looking),
    // Whether an address can be read here is known a moment after the page stands.
    get own() {
      return plug.copy ? own : undefined;
    },
  });
  /** What stands to be read and confirmed once, such as a day limit. Null: nothing does. */
  const reads = (): Ask | null => {
    const { step, ask } = c.read();
    return step === 'ask' && ask && !ask.ask.fields.length ? ask.ask : null;
  };
  const lead = (r: Found | undefined): Page | null => {
    if (!r || r.gone) return null;
    const t = r.thing;
    if (phone && r.id.startsWith('topic:')) {
      const x = plug.rest?.find(r.title).find((y) => `topic:${y.id}` === r.id);
      return x ? { k: 'told', words: x.text.join(' '), good: true } : null;
    }
    if (t.is === 'market') return coinOf(plug, t.market.id);
    if (t.is === 'position') return coinOf(plug, t.position.market);
    if (t.is === 'trade') return { k: 'deal', market: t.trade.market, id: t.trade.id };
    if (t.is === 'order') return { k: 'order', id: t.order.id };
    if (t.is === 'danger')
      return repairs(plug).find((x) => x.market === t.danger.market)?.page ?? (t.danger.market ? coinOf(plug, t.danger.market) : null);
    if (t.is === 'place') {
      // Only the places built here honour `looking`. A shared action like “Show me around” runs only when chosen.
      if (!places.includes(t.place)) return null;
      caught = null;
      looking = true;
      try {
        t.place.go();
      } finally {
        looking = false;
      }
      return caught;
    }
    if (phone && r.off && r.id === 'alert' && r.of?.[0]) return { k: 'alert', id: idOf(plug, r.of[0]), market: r.of[0] };
    if (r.heard && r.off && t.is === 'line')
      return c.read().rows.some((x) => x.heard && x.thing.is === 'more') ? null : askedFor(plug, t.line);
    if (r.off) return null;
    if (t.is === 'line') return t.said.draft && t.from !== 'slip' ? { k: 'sure', draft: t.said.draft, said: t.line } : null;
    const d = r.do ?? r.acts?.[0]?.do;
    if (d?.to === 'review') return { k: 'sure', draft: d.draft };
    if (d?.to === 'go' && /^(money|sale|move:)/.test(r.id)) {
      looking = true;
      caught = null;
      try {
        d.run();
      } finally {
        looking = false;
      }
      return caught;
    }
    return null;
  };
  return { c, lead, reads };
}
