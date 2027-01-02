/** Shared room command setup and result-to-page resolver for desktop palette and phone dock. */
import { CHECKLIST, CHECKLIST_ALSO, CHECKLIST_CALLED } from '../base/checklist.ts';
import { pageForLine } from './columns/one-line.ts';
import { Command, type Ask, type Place, type Row as Found } from '../base/command/index.ts';
import type { Visit } from '../base/house.ts';
import { FOLLOW_ALSO, FOLLOW_CALLED, FOLLOW_TITLE, followRuns } from '../base/follow-of.ts';
import { asTicket, marginStore, needsAccount, ticketOptions } from '../base/ticket-terms.ts';
import { asksRealTrades, onDesk } from '../base/command/desk-things.ts';
import { current } from '../base/command/suggestion.ts';
import { borrowedNow } from '../base/borrowed.ts';
import { placesNextDoor } from '../base/next-door.ts';
import { tradingViewSaid } from '../base/tradingview.ts';
import { FIRST as RECORDED, RECORDED_ALSO, RECORDED_TITLE, recordedOn, recordedOnPhone } from '../base/recorded.ts';
import { labPlaces } from '../base/lab-places.ts';
import { REPLAY_ALSO, REPLAY_THEIRS, REPLAY_TITLE } from '../base/replay-of.ts';
import type { MarketId, Plug } from '../plug.ts';
import { firstSays, payFrom } from './columns/can-pay.ts';
import { coinOf, idOf, nowherePage, repairs, type Page } from './columns/trail.ts';

/** What people who have never seen the desk call it. */
const DESK = ['desk', 'trade', 'trading', 'chart', 'charts', 'terminal'];

export function createRoomCommand({
  plug,
  here,
  go,
  visit,
  own,
  onColours,
  phone = false,
  chart,
  candle,
}: {
  plug: Plug;
  here(): MarketId | null;
  go(p: Page): void;
  visit(v: Visit, to: (p: Page) => void, looking: boolean): void;
  own?(): void;
  onColours(): void;
  phone?: boolean;
  /** What a line does to the phone's own chart. */
  chart?(text: string): { title: string; note: string; market: MarketId; off?: string; keep(): void } | null;
  /** How long the candles on the phone's chart are. */
  candle?(): string | null;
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
    [
      'worth',
      'Everything you have',
      ['portfolio', 'balance', 'balances', 'net worth', 'where it lies', 'allocation', 'what it is made of'],
      'total worth money',
      { k: 'worth' },
    ],
    ['next', 'Upcoming', ['What comes next', 'Comes next'], 'orders stops targets take profit waiting', { k: 'next' }],
    ['activity', 'Activity', ['profit'], 'history trades orders journal results pnl loss what happened', { k: 'activity' }],
    ['markets', 'Markets', ['prices'], phone ? 'coins' : 'coins shares stocks', { k: 'markets' }],
    [
      'taxes',
      'Tax reports',
      ['tax', 'taxes', 'tax report', 'tax form', 'for your taxes'],
      'year file csv export statement',
      { k: 'taxes' },
    ],
    [
      'months',
      'Month by month',
      ['monthly', 'months', 'statement', 'statements', 'monthly statement', 'bank statement'],
      'came in went out opening balance file csv export',
      { k: 'months' },
    ],
    ['checklist', CHECKLIST, CHECKLIST_CALLED, CHECKLIST_ALSO, { k: 'checklist' }],
    ['add', 'Add money', ['deposit'], 'receive fund', { k: 'add' }],
    ['people', 'Send money', ['transfer', 'pay', 'send to somebody'], '', { k: 'people' }],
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
  if (plug.follow)
    places.push({
      id: 'follow',
      title: FOLLOW_TITLE,
      called: FOLLOW_CALLED,
      also: FOLLOW_ALSO,
      now: () => 'Paste a trader’s address, and see what following them would really have left you.',
      kind: 'room',
      go: () => visit({ room: 'follow' }, to, looking),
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
  // The desk alone reads the signed-in person's saved scans in this browser.
  /** "My real trades", or the public address itself. The address goes to the one reader of it, and into no link. */
  const real = (text: string): Place | null => {
    const from = !plug.borrowed && plug.real,
      address = /^0x[0-9a-f]{40}$/i.exec(text.trim())?.[0];
    if (!from || (!address && !asksRealTrades(text))) return null;
    return {
      id: 'real',
      title: address ? 'What this address made and lost' : 'My real trades',
      now: () => (phone ? 'In Activity' : 'On the desk'),
      kind: 'room',
      go: () => {
        // Only looked at where it leads: then nothing is read yet.
        if (address && !looking) from.read(address);
        if (phone) to({ k: 'activity' });
        else visit({ room: 'desk', deskSearch: 'my real trades' }, to, looking);
      },
    };
  };
  /** What the phone's own chart can do: "btc 15m", "add ema 200". It opens that coin with it. */
  const onChart = (text: string): Place | null => {
    const it = chart?.(text);
    return it
      ? {
          id: 'chart',
          title: it.title,
          now: () => it.note,
          kind: 'room',
          ...(it.off ? { off: it.off } : {}),
          go: () => {
            if (!looking) it.keep();
            to(coinOf(plug, it.market));
          },
        }
      : null;
  };
  const scans: Place = {
    id: 'my-scans',
    title: 'My scans',
    whole: ['saved scans'],
    kind: 'room',
    now: () => 'Open desk Search for your saved scans.',
    go: () => visit({ room: 'desk', deskSearch: 'my scans' }, to, looking),
  };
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
    ...(plug.mode !== 'watching' && !plug.borrowed && { morning: (said) => to({ k: 'morning', said }) }),
    owns: true,
    here,
    open: (m: MarketId) => to(coinOf(plug, m)),
    // A room of another service is offered while that service answers, and not a moment longer.
    places: () => [
      ...places.filter((one) => one.id !== 'follow' || followRuns(plug)),
      ...(!phone && current(plug.who)?.as === 'person' && !plug.borrowed && !borrowedNow(plug) && plug.replayAt === undefined
        ? [scans]
        : []),
      ...labPlaces(plug, { here, visit: (v) => visit(v, to, looking) }),
      ...placesNextDoor(plug.nextDoor),
    ],
    ...(phone
      ? {
          saidAs: 'On your phone',
          says: (text: string) => real(text) ?? tradingViewSaid(plug, here(), text, candle) ?? onChart(text),
          elsewhere: (text: string) => (onDesk(text) && !chart?.(text) ? 'That is on the desk, on a computer. Here' : null),
        }
      : {
          says: (text: string) =>
            real(text) ??
            tradingViewSaid(plug, here(), text) ??
            (onDesk(text)
              ? {
                  id: 'on-desk',
                  title: `Go on with “${text.trim()}” on the desk`,
                  now: () => 'It opens there with your words in Search.',
                  kind: 'room' as const,
                  go: () => visit({ room: 'desk', deskSearch: text.trim() }, to, looking),
                }
              : null),
        }),
    prepareStop: (line) => {
      const page = pageForLine(plug, line);
      if (page) to(page);
    },
    review: (draft) => to({ k: 'sure', draft }),
    money: (draft) => to({ k: 'suremoney', draft }),
    before: (draft) => firstSays(plug, draft),
    pays: (asset) => payFrom(plug, asset),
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
    if (r.off) return null;
    if (t.is === 'line') return t.said.draft && t.from !== 'slip' ? { k: 'sure', draft: t.said.draft, said: t.line } : null;
    const d = r.do ?? r.acts?.[0]?.do;
    if (d?.to === 'review') return { k: 'sure', draft: d.draft };
    if (d?.to === 'go' && /^(money|sale|move:|morning$)/.test(r.id)) {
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
