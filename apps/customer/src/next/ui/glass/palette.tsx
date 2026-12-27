import { idea, useExample, useFirstLine } from '../first/entry.ts';
import { question, usePriceCommand } from '../first/scenario.tsx';
/**
 * The one line. It lies at the top of every room: type a coin, a person or what should happen. Under it stands what it found, and beside
 * that what the chosen one is or would do, before anything is pressed. Enter goes there; whatever moves money goes to its review first.
 */
import { add } from '../../base/dec.ts';
import { borrowedNow } from '../../base/borrowed.ts';
import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { UNSEEN } from '../../base/command/command.ts';
import { useVoice, type Row as Found, type SoundAlike } from '../../base/command/index.ts';
import { NOTHING } from '../../base/nowhere.ts';
import { STOP_SAYS, aheadAt, stopOf, targetOf } from '../../base/exits.ts';
import { draftExitSide, MIXED_STOP, stopAction, stopNoun } from '../../base/stop-words.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, MarketId, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { costs, makes } from '../columns/cents.ts';
import {
  costOf,
  Face,
  HouseIs,
  Moved,
  Price,
  Sign,
  cash,
  many,
  pct,
  plain,
  priced,
  tone,
  useAsset,
  useKnown,
  useMarket,
  usePlug,
  waitingOrder,
  when,
  whole,
} from '../columns/kit.tsx';
import { sentTo } from '../columns/called.tsx';
import {
  baseOf,
  coinOf,
  pressOf,
  futureOf,
  idOf,
  known,
  marketOf,
  needs,
  repairs,
  waitsFor,
  whereOf,
  nowherePage,
  pageAt,
  type Page,
} from '../columns/trail.ts';
import { unreadHere } from '../columns/can.ts';
import { SOME } from '../columns/state.tsx';
import { TRADING_ASK, tellsTrading } from '../columns/asks-trading.tsx';
import { Drawn, ToldSum, asked, endsHere, footOf, leadsTo, titleOf, understood, useAskedTime } from './asked.tsx';
import { useAskedMove } from './if-asked.ts';
import { GoIs } from './read-told.tsx';
import { Dot, Track } from './parts.tsx';
import { Pane, useLens } from './pool.tsx';
import { SmallOf } from './small.tsx';
import { formsOf, namedIn, sense } from './stage-ask.ts';
import { DraftSum, EndsFoot, Makes, MoneySum, Pair, WhatSum, whatIf } from './sums.tsx';
import { turn } from './tuner-state.ts';
import { FIRST as RECORDED } from '../../base/recorded.ts';
import { createRoomCommand } from '../room-command.ts';
import { tradesHere } from '../../base/outside.ts';
import { askForTrades } from '../../base/own-line.ts';
import { toOwnTrades } from '../replay/own-trades.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';
import './palette.css';
import { composing, ENTER, keys } from '../../base/keys.ts';
import { inCents, madeInCents } from '../../base/total.ts';

export type Room = 'home' | 'markets' | 'money' | 'activity' | 'account' | 'replay';
interface Props {
  plug: Plug;
  go(p: Page): void;
  room(r: Room | 'desk' | 'door', part?: string): void;
  here(): MarketId | null;
}

export function useCommand({ plug, go, room, here }: Props) {
  const now = useRef({ go, room, here });
  now.current = { go, room, here };
  const out = useMemo(
    () =>
      createRoomCommand({
        plug,
        here: () => now.current.here(),
        go: (p) => now.current.go(p),
        onColours: () => turn(true),
        own: () => {
          if (!tradesHere(known(plug.who.read()))) return toOwnTrades(plug, () => now.current.room('home'), false);
          askForTrades();
          now.current.room('desk');
        },
        visit: (v, to, looking) => {
          if (v.room === 'deal') to(pageAt(v) ?? { k: 'activity' });
          else if (v.market) to(coinOf(plug, v.market));
          else if (looking) return;
          else if (v.room === 'desk') now.current.room('desk', v.part === RECORDED ? v.part : undefined);
          else if (v.room === 'replay') now.current.room('replay');
          else if (v.room === 'money' || v.room === 'activity' || v.room === 'markets' || v.room === 'home') now.current.room(v.room);
          else if (v.room === 'account' || v.room === 'help') to(pageAt(v) ?? { k: 'account' });
          else if (v.room === 'door') now.current.room('door', v.part);
          else to(nowherePage(NOTHING));
        },
      }),
    [plug],
  );
  useEffect(() => () => out.c.close(), [out]);
  return out;
}

/** The list by its name, so that a screen reader says which line the arrows are on while the cursor stays in the field. */
const LIST = 'found-list';
/** One line of the list. `page` and `say` are what Enter does; `more` are the other things, the first of them on ⌘↵. */
/** The words that all of these lines begin with. In a narrow list they give way, so that what sets the lines apart is still read. */
export const beginning = (lines: readonly string[]): string => {
  const [first = '', ...rest] = lines;
  let n = rest.length ? first.length : 0;
  for (const x of rest) while (!x.startsWith(first.slice(0, n))) n -= 1;
  return first.slice(0, first.slice(0, n).lastIndexOf(' ') + 1);
};
interface Entry {
  key: string;
  group: string;
  face: ReactNode;
  title: string;
  note?: string;
  end?: ReactNode;
  off?: string | null;
  page?: Page | null;
  say?: string;
  row?: Found;
  soundAlike?: SoundAlike;
  look: ReactNode;
  /** A sentence that was understood: its few figures, side by side. */ sum?: ReactNode;
  /** What the bright press says. Null: there is nothing to press. */ verb?: string | null;
  foot?: ReactNode;
  more: readonly (readonly [string, Page])[];
}

const ABOUT: Record<string, readonly [string, string]> = {
  worth: ['wallet', 'Your total, why it changed, and what it is made of.'],
  next: ['clock', 'Everything that will happen by itself: stops, targets, orders, alerts and money on its way.'],
  activity: ['clock', 'What happened, newest first, and what it made.'],
  markets: ['chart', 'Every coin, share, index and metal with a price.'],
  add: ['in', 'Bring dollars or coins in.'],
  people: ['person', 'Send dollars to somebody by name or address.'],
  withdraw: ['out', 'From trading to your own wallet.'],
  trading: ['chart', 'What lies in trading, and what of it is free.'],
  wallet: ['wallet', 'The coins and dollars that only you can move.'],
  buy: ['in', 'Pick a coin, say how much.'],
  desk: ['chart', 'The full trading desk.'],
  money: ['wallet', 'Where your money lies, and how it moves.'],
  account: ['person', 'How safe it is, who is signed in, and what happened.'],
  home: ['go', 'What you have, what needs you, what comes next.'],
};
/** What it is written as, and at which place when two things carry its name. */
const written = (plug: Plug, a: Asset): string => {
  const at = whereOf(plug, a);
  return `${a.symbol}${at ? ` on ${at}` : ''}`;
};
const actsFor = (plug: Plug, id: string, main: MarketId, own: boolean): Entry['more'] => {
  const a = known(plug.daily?.asset(id).read()),
    m = a ? marketOf(plug, a) : main,
    future = a ? futureOf(plug, a) : known(plug.markets.read())?.find((x) => x.id === main)?.kind === 'perp' ? main : null;
  return [
    ...(own ? [['Buy', { k: 'swap', id, way: 'buy' }] as const] : []),
    ...(future
      ? [
          ['Long', { k: 'trade', id, market: future, side: 'long' }] as const,
          ['Short', { k: 'trade', id, market: future, side: 'short' }] as const,
        ]
      : []),
    ['Alert', { k: 'alert', id, market: m }],
  ] as Entry['more'];
};

/** Before a letter is typed: what is pressing, what people do most, what is theirs, and three sentences to try. */
function starts(plug: Plug): Entry[] {
  const out: Entry[] = [],
    trades = [...(known(plug.positions.read()) ?? [])].sort((a, b) => Number(b.value) - Number(a.value)),
    coins = new Map<string, number>();
  for (const h of known(plug.holdings.read()) ?? [])
    if (h.asset !== 'USDC') coins.set(h.asset, (coins.get(h.asset) ?? 0) + Number(h.value ?? 0));
  for (const n of needs(plug).slice(0, 3))
    out.push({
      key: n.id,
      group: 'Needs you',
      face: n.market ? <Face of={baseOf(plug, n.market)} /> : <Sign of="between" />,
      title: n.words,
      ...(n.cost ? { end: <span className="warn">{costOf(n)}</span> } : {}),
      page: pressOf(plug, n),
      look: n.market ? (
        <CoinLook id={idOf(plug, n.market)} />
      ) : (
        <Plain sign="between" title={n.words} words="It stays where it is until you do this." />
      ),
      more: n.market ? [[`See ${baseOf(plug, n.market)}`, coinOf(plug, n.market)]] : [],
    });
  for (const [k, title, page] of [
    ['buy', 'Buy a coin', { k: 'markets', buy: true }],
    ['people', 'Send money', { k: 'people' }],
    ['add', 'Add money', { k: 'add' }],
    ['withdraw', 'Withdraw', { k: 'shift', from: 'trading', to: 'wallet' }],
  ] as [string, string, Page][])
    out.push({
      key: `do:${k}`,
      group: 'Do',
      face: <Sign of={ABOUT[k]![0]} />,
      title,
      page,
      look: <Plain sign={ABOUT[k]![0]} title={title} words={ABOUT[k]![1]} />,
      more: [],
    });
  for (const p of trades.slice(0, 4)) {
    const b = baseOf(plug, p.market),
      id = idOf(plug, p.market);
    out.push({
      key: `t:${p.market}`,
      group: 'Your trades',
      face: <Face of={b} share={p.market.startsWith('xyz')} />,
      title: `${b} ${p.side}`,
      note: `${p.leverage}×`,
      end: <Made id={p.market} />,
      page: { k: 'coin', id },
      look: <CoinLook id={id} />,
      more: [
        ['All of this trade', { k: 'deal', market: p.market, id: null }],
        [stopAction(Boolean(p.stop), p.side), { k: 'exit', id, market: p.market, what: 'stop' }],
        ['Close half', { k: 'sure', draft: { do: 'close', market: p.market, share: '0.5', kind: 'market' } }],
      ],
    });
  }
  for (const [s] of [...coins]
    .sort((a, b) => b[1] - a[1])
    .filter(([x]) => !trades.slice(0, 4).some((p) => baseOf(plug, p.market) === x))
    .slice(0, 3)) {
    const a = known(plug.daily?.asset(s).read());
    if (a)
      out.push({
        key: `c:${s}`,
        group: 'Your coins',
        face: <Face of={s} />,
        title: a.name ?? s,
        note: s,
        end: <Moved id={a.main} />,
        page: { k: 'coin', id: a.id },
        look: <CoinLook id={a.id} />,
        more: actsFor(plug, a.id, a.main, !!a.own),
      });
  }
  const first = trades[0] ? baseOf(plug, trades[0].market).toLowerCase() : null;
  for (const [say, words] of [
    ...(first
      ? [[`close half of ${first}`, 'Sells half of your trade. You see the review before anything is sent.']]
      : idea(plug)
        ? [[idea(plug)!, 'See the size and estimated cost at the stop.']]
        : []),
    ...(first
      ? [['can I walk away?', 'Check your exits for the next 24 hours.']]
      : [['tell me when eth hits 1600', 'It rings while this page is open.']]),
    ...(first ? [['what if everything falls 10%', 'What your trades would make or lose.']] : []),
    ...(tellsTrading(plug) ? [[TRADING_ASK, 'What your closed trades have in common, and what each sentence rests on.']] : []),
  ] as [string, string][])
    out.push({
      key: `say:${say}`,
      group: 'Say it',
      face: <Sign of="line" />,
      title: say,
      say,
      look: <Plain sign="find" title={`“${say}”`} words={words} />,
      more: [],
    });
  return out;
}
function found(
  plug: Plug,
  cmd: ReturnType<typeof useCommand>,
  groups: readonly { title: string; rows: readonly Found[] }[],
  text: string,
): Entry[] {
  const out: Entry[] = [],
    seen = new Set<string>(),
    q = text.trim().toLowerCase(),
    /** These words mean what was done last, and never a coin that sounds like them. */ last = /^(undo|again|repeat)$/.test(q);
  // A question gets its answer from his own account, before anything that only shares a word with it.
  const allRows = groups.flatMap((g) => g.rows),
    clear = groups.some((g) => understood(g.rows)),
    tradeChoice = allRows.some(
      (r) =>
        (r.thing.is === 'line' && r.off && r.thing.said.next.length > 0) ||
        (r.thing.is === 'more' && Boolean(r.thing.ask)) ||
        r.id === 'spoken:conflict',
    ),
    spokenLine =
      tradeChoice ||
      allRows.some(
        (r) => r.thing.is === 'line' && r.off && (cmd.c.isSpoken() || (r.thing.said.parts.length === 0 && r.thing.said.next.length > 0)),
      ),
    told = tradeChoice || (clear && cmd.c.isSpoken()) ? null : asked(plug, text, clear, allRows[0]),
    forms = told || clear || spokenLine ? [] : formsOf(plug, text),
    opens = new Set(forms.map((f) => JSON.stringify(f.page))),
    /** What the line itself found wrong with a number that was said. */ why =
      forms.length && /\d/.test(text)
        ? groups
            .flatMap((g) => g.rows)
            .find(
              (r) =>
                r.off &&
                !r.gone &&
                (r.typed || r.thing.is === 'step' || r.thing.is === 'line') &&
                /\b(least|smallest|most|too|more than|already|same|minimum)\b/i.test(r.off),
            )?.off
        : undefined,
    to = told ? leadsTo(told) : null;
  if (told)
    out.push({
      key: 'told',
      group: 'Answer',
      face: null,
      title: titleOf(told),
      page: to?.[1] ?? null,
      ...(allRows[0]?.id === 'question' ? { row: allRows[0] } : {}),
      verb: allRows[0]?.id === 'question' ? (allRows[0].acts?.[0]?.title ?? null) : (to?.[0] ?? null),
      foot: footOf(told),
      look: null,
      sum: <ToldSum x={told} />,
      more: [],
    });
  if (allRows[0]?.id === 'question') return out;
  // Somebody he knows by that name stands before a company that only sounds like it.
  if (q.length > 1 && !last)
    for (const p of (known(plug.money?.people.read()) ?? []).filter((x) => x.name?.toLowerCase().startsWith(q)).slice(0, 4))
      out.push({
        key: `who:${p.id}`,
        group: 'People',
        face: <Dot name={p.name!} />,
        title: p.name!,
        note: sentTo(p),
        page: { k: 'send', to: p.address, name: p.name },
        look: (
          <Plain
            sign="person"
            title={`Send to ${p.name}`}
            words={`${p.times ? `You ${sentTo(p).replace('sent', `sent ${p.name} money`)}. ` : ''}Say how much, or type “send 200 to ${p.name!.toLowerCase()}”.`}
          />
        ),
        more: [],
      });
  // Something to do with a part left out: its form asks for the rest.
  forms.forEach((f, i) =>
    out.push({
      key: `form:${i}`,
      group: f.which ? 'Which one do you mean?' : 'Do',
      face: f.asset ? <Face of={f.asset.symbol} share={f.asset.group === 'stock'} /> : <Sign of={f.sign} />,
      ...(f.which && f.asset
        ? {
            end: (
              <span className="n">
                <Price id={marketOf(plug, f.asset)} />
              </span>
            ),
          }
        : {}),
      title: f.title,
      note: !i && why ? plain(why) : f.note,
      page: f.page,
      verb: f.verb,
      look: f.asset ? (
        <CoinLook id={f.asset.id} buys={f.page?.k === 'swap' && f.page.way === 'buy'} />
      ) : (
        <Plain sign={f.sign} title={f.title} words={f.note} />
      ),
      more: [],
    }),
  );
  for (const g of groups)
    for (const r of g.rows) {
      if (endsHere(r) || (last && !/^step:(undo|again|none)$/.test(r.id))) continue;
      if (told && r.thing.is === 'line' && r.off && !r.thing.said.next.length) continue;
      if (forms.length && (r.off || r.thing.is === 'more' || g.title === 'Do' || /^(step|act|topic):/.test(r.id))) continue;
      const t = r.thing,
        base = { key: r.id, group: g.title, off: r.gone ? 'It isn’t there any more' : r.off, row: r };
      if (t.is === 'market') {
        const id = idOf(plug, t.market.id);
        if (seen.has(id)) continue;
        seen.add(id);
        const a = known(plug.daily?.asset(t.market.id).read());
        out.push({
          ...base,
          face: <Face of={t.market.base} share={t.market.group === 'stock'} />,
          title: a?.name ?? t.market.name ?? t.market.base,
          note: a ? ((a.name ?? a.symbol) === a.symbol && !whereOf(plug, a) ? '' : written(plug, a)) : t.market.name ? t.market.base : '',
          end: (
            <>
              <span className="n">
                <Price id={a?.main ?? t.market.id} />
              </span>
              <span className="n far">
                <Moved id={a?.main ?? t.market.id} />
              </span>
            </>
          ),
          page: { k: 'coin', id },
          look: <CoinLook id={id} />,
          more: actsFor(plug, id, a?.main ?? t.market.id, !!a?.own && a.group === 'crypto'),
        });
        continue;
      }
      const m = 'market' in t ? t.market : null,
        id = m ? idOf(plug, m.id) : null;
      if (t.is === 'position') {
        out.push({
          ...base,
          face: <Face of={m?.base ?? ''} share={m?.group === 'stock'} />,
          title: `${m?.base ?? t.position.market} ${t.position.side}`,
          note: `${t.position.leverage}×, ${whole(t.position.value)}`,
          end: <Made id={t.position.market} />,
          page: cmd.lead(r),
          look: id ? <CoinLook id={id} /> : null,
          more: id
            ? [
                ['All of this trade', { k: 'deal', market: t.position.market, id: null }],
                [stopAction(Boolean(t.position.stop), t.position.side), { k: 'exit', id, market: t.position.market, what: 'stop' }],
                ['Close half', { k: 'sure', draft: { do: 'close', market: t.position.market, share: '0.5', kind: 'market' } }],
              ]
            : [],
        });
        continue;
      }
      if (t.is === 'danger') {
        const n = repairs(plug).find((x) => x.market === t.danger.market);
        if (!n || !m || !id) continue;
        out.push({
          ...base,
          face: <Face of={m.base} share={m.group === 'stock'} />,
          title: n.words,
          ...(n.cost ? { end: <span className="warn">{costOf(n)}</span> } : {}),
          page: pressOf(plug, n),
          look: <CoinLook id={id} />,
          more: [[`See ${m.base}`, { k: 'coin', id }]],
        });
        continue;
      }
      if (t.is === 'trade' && m && id) {
        out.push({
          ...base,
          face: <Face of={m.base} share={m.group === 'stock'} />,
          title: `${m.base} ${t.trade.side}, closed`,
          note: when(t.trade.closedAt),
          end: <span className={`n ${tone(t.trade.result)}`}>{cash(t.trade.result, true)}</span>,
          page: cmd.lead(r),
          look: <CoinLook id={id} />,
          more: [[`See ${m.base}`, { k: 'coin', id }]],
        });
        continue;
      }
      if (t.is === 'order' && m && id) {
        const o = t.order,
          at = o.trigger ?? o.price;
        out.push({
          ...base,
          face: <Face of={m.base} share={m.group === 'stock'} />,
          title: o.role === 'stop' || o.role === 'target' ? `${m.base} ${o.role}` : `${waitingOrder(o)} ${m.base}`,
          note: at ? `at ${priced(m, at)}` : '',
          page: cmd.lead(r),
          look: <CoinLook id={id} />,
          more: [],
        });
        continue;
      }
      // A general answer is read, not run.
      if (r.id.startsWith('topic:')) {
        const x = plug.rest?.find(r.title).find((y) => `topic:${y.id}` === r.id);
        const about = sense(text);
        if (
          x &&
          x.id !== 'person' &&
          (!about.length || about.some((w) => `${x.title} ${x.text.join(' ')}`.toLowerCase().includes(w.slice(0, 6))))
        )
          out.push({
            ...base,
            face: <Sign of="line" />,
            title: r.title,
            note: r.note,
            page: { k: 'told', words: x.text.join(' '), good: true },
            look: <Plain sign="line" title={x.title} words={x.text.join(' ')} />,
            more: [],
          });
        continue;
      }
      const page =
          r.id === 'answer' && r.of?.length === 1
            ? coinOf(plug, r.of[0]!)
            : r.off
              ? r.id === 'alert' && r.of?.[0]
                ? { k: 'alert' as const, id: idOf(plug, r.of[0]), market: r.of[0] }
                : null
              : cmd.lead(r),
        draft = page?.k === 'sure' ? page.draft : null,
        bell = /alert/i.test(r.title),
        about = t.is === 'place' ? ABOUT[t.place.id] : undefined;
      out.push({
        ...base,
        face: m ? (
          <Face of={m.base} share={m.group === 'stock'} />
        ) : (
          <Sign
            of={
              bell
                ? 'bell'
                : (about?.[0] ??
                  (/^(money|sale|move)/.test(r.id) ? 'between' : t.is === 'line' ? 'check' : t.is === 'more' ? 'line' : 'go'))
            }
          />
        ),
        title: plain(r.title),
        note: r.off ?? plain(r.note),
        ...(r.soundAlike ? { soundAlike: r.soundAlike } : {}),
        page,
        ...(draft
          ? {
              sum: <DraftSum draft={draft} />,
              ...(draft.do === 'protect' ? { foot: <EndsFoot draft={draft} /> } : {}),
            }
          : page?.k === 'suremoney' || page?.k === 'suresell'
            ? { sum: <MoneySum page={page} /> }
            : r.picture && !out.length
              ? { sum: <Drawn of={r.picture} />, verb: null, foot: 'Nothing happens to your money. This is only a look.' }
              : /* that sum is of their own account */ whatIf(text) !== null && !out.length && !borrowedNow(plug)
                ? { sum: <WhatSum move={whatIf(text)!} /> }
                : {}),
        look: draft ? (
          <DraftLook draft={draft} title={plain(r.title)} />
        ) : id ? (
          <CoinLook id={id} />
        ) : (
          <Plain sign={bell ? 'bell' : (about?.[0] ?? 'go')} title={plain(r.title)} words={about?.[1] ?? r.off ?? plain(r.note)} />
        ),
        more: [],
      });
    }
  // Not understood, but it names a coin: that one is the nearest thing.
  const near = out.length ? null : namedIn(plug, text)[0];
  if (near)
    out.push({
      key: `near:${near.id}`,
      group: 'The nearest thing',
      face: <Face of={near.symbol} share={near.group === 'stock'} />,
      title: near.name ?? near.symbol,
      note: written(plug, near),
      end: (
        <>
          <span className="n">
            <Price id={near.main} />
          </span>
          <span className="n far">
            <Moved id={near.main} />
          </span>
        </>
      ),
      page: { k: 'coin', id: near.id },
      look: <CoinLook id={near.id} />,
      more: actsFor(plug, near.id, near.main, !!near.own && near.group === 'crypto'),
    });
  return forms.length ? out.filter((e) => e.key.startsWith('form') || !e.page || !opens.has(JSON.stringify(e.page))) : out;
}

/** What stays free between the card and the picture that answers, and how narrow the card may get before it lies over it after all. */
const GAP = 14,
  LEAST = 290;
export function Palette({
  plug,
  go,
  cmd,
  home,
  reviewing,
}: {
  plug: Plug;
  go(p: Page): void;
  cmd: ReturnType<typeof useCommand>;
  home: boolean;
  reviewing: boolean;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null),
    s = useSyncExternalStore(cmd.c.watch, cmd.c.read, cmd.c.read),
    lens = useLens<HTMLDivElement>(12, 24, 56),
    list = useRef<HTMLDivElement>(null),
    [own, pick] = useState<{ text: string; i: number } | null>(null),
    blank = !s.text.trim(),
    times = useContext(HouseIs).times;
  const { suggestion, placeholder } = useExample(plug);
  const markets = known(useLive(plug.markets)) ?? [];
  const voice = useVoice({
    open: s.open,
    markets,
    onHear: (text, alts) => {
      if (!cmd.c.read().open) cmd.c.open();
      cmd.c.say(text, alts);
    },
  });
  const voiceHint =
    voice.state.status === 'listening' ? 'Your voice stays on this computer. Nothing is sent by speaking.' : voice.state.notice;
  const hintText = s.hint ?? voiceHint;
  const voiceQuiet = !s.hint && voice.state.status === 'listening';
  const clearVoiceNotice = voice.clearNotice;
  useEffect(() => {
    if (s.refused) clearVoiceNotice();
  }, [s.refused, clearVoiceNotice]);
  // While speaking, scroll the line to the end (and keep it pinned as the palette animates width) so the stop just spoken stays in view.
  const spokenNow = cmd.c.isSpoken() || voice.state.status === 'listening';
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !s.open || !spokenNow || !s.text) return;
    const pinEnd = (): void => {
      const end = el.value.length;
      if (document.activeElement === el) el.setSelectionRange(end, end);
      el.scrollLeft = el.scrollWidth;
    };
    pinEnd();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(pinEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [s.text, s.open, spokenNow]);
  useFirstLine(plug, (text) => {
    if (!cmd.c.read().open) cmd.c.open();
    cmd.c.type(text);
    field.current?.focus();
  });
  // A limit that was asked for: what it does is read here, and one more press sets it.
  const asking = s.open ? cmd.reads() : null;
  const query = s.open && s.rows[0]?.id !== 'question' ? s.text : '';
  const time = useAskedTime(plug, query);
  const entries = useKept([s.open, blank, blank ? 0 : s.groups, plug, cmd, time], () =>
    !s.open ? [] : blank ? starts(plug) : found(plug, cmd, s.groups, s.text),
  );
  // What stands at each place of the list, and since when. What was typed may change it at once; what changes by itself under a hand that is about to press sleeps for a moment.
  const stood = useRef<{ text: string; ids: readonly string[]; since: readonly number[] }>({ text: '', ids: [], since: [] });
  const kept = useMemo(() => {
    const was = stood.current,
      ids = entries.map((e) => `${e.key}|${e.row?.means ?? e.page?.k ?? ''}`),
      typed = was.text !== s.text;
    stood.current = { text: s.text, ids, since: ids.map((id, i) => (typed || blank ? 0 : was.ids[i] === id ? was.since[i]! : Date.now())) };
    return stood.current;
  }, [entries, s.text, blank]);
  const steady = (e: Entry): boolean => {
    const i = entries.indexOf(e);
    if (Date.now() - (kept.since[i] ?? 0) >= UNSEEN && !(e.row && cmd.c.turned(e.row))) return true;
    cmd.c.wait();
    return false;
  };
  // The list skips a market that stands twice, so the chosen one is found by its name and not by its place.
  // On a spoken disambiguation ("$50 or $15?"), nothing is preselected so Enter alone cannot pick.
  const alike = beginning(entries.flatMap((e) => (e.row?.thing.is === 'more' ? [e.title] : []))),
    disambig = entries.length > 0 && entries.every((e) => e.row?.thing.is === 'more' && Boolean(e.row.thing.ask)),
    disambigTitle = disambig && entries[0]?.row?.thing.is === 'more' ? entries[0].row.thing.ask : undefined;
  const at = disambig
      ? own?.text === s.text
        ? Math.max(0, Math.min(entries.length - 1, own.i))
        : -1
      : Math.max(
          0,
          Math.min(
            entries.length - 1,
            own?.text === s.text
              ? own.i
              : blank || entries[0]?.group === 'People' || entries[0]?.group === 'Answer' || entries[0]?.key.startsWith('form')
                ? 0
                : firstOf(
                    entries,
                    entries.findIndex((e) => e.key === s.rows[s.at]?.id),
                    s.text,
                  ),
          ),
        ),
    on = at >= 0 ? entries[at] : undefined;
  const choose = (i: number): void => {
    const e = entries[i];
    if (!e) return;
    pick({ text: s.text, i });
    if (!blank) {
      const n = s.rows.findIndex((r) => r.id === e.key);
      if (n >= 0) cmd.c.choose(n);
    }
  };
  // A sentence that was understood needs no list: the panel becomes one strip, and the room under it shows what the sentence would do.
  const asks = useAskedMove(times?.line.shows ?? plug, query),
    // What one price does is shown on Home itself, however it was said. Away from Home it stays in words, in the card.
    shows = home && !!asks?.only,
    answer = s.open && !blank && (shows || (!!on?.sum && !on.off)),
    others = answer ? entries.filter((e, i) => i !== at && e.row?.thing.is === 'line' && !e.off).slice(0, 3) : [],
    move = answer && (shows || !asks?.only) ? asks : null,
    lists = s.open && !answer && entries.length > 0;
  const stays = usePriceCommand(times?.line, move, home, () => shut());
  // On Home the answer to "what if everything falls 10%" stands in the picture itself, so the card ends where that side of it begins. Counted from
  // the middle of the line, which stays where it is while the line grows.
  const line = useRef<HTMLDivElement>(null),
    [ends, setEnds] = useState<number | null>(null);
  useOnLayout([move === null, s.open], () => {
    const side = move === null ? null : document.querySelector('.home .line-if')?.getBoundingClientRect(),
      box = line.current?.getBoundingClientRect();
    if (!side || !box) return setEnds(null);
    const past = side.left - GAP - (box.left + box.width / 2);
    setEnds(past + Math.min(760, innerWidth * 0.44) / 2 >= LEAST ? past : null);
  });
  const shut = (): void => {
    voice.abort();
    voice.clearNotice();
    cmd.c.type('');
    cmd.c.close();
    pick(null);
    field.current?.blur();
  };
  const toggleVoice = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (!cmd.c.read().open) {
      pick(null);
      cmd.c.open();
      if (cmd.c.read().text) cmd.c.type('');
    }
    field.current?.focus();
    voice.toggle();
  };
  const to = (p: Page): void => {
    shut();
    go(p);
  };
  const take = (e: Entry | undefined): void => {
    voice.abort();
    if (move !== null) {
      stays.current = home;
      shut();
      return;
    }
    if (!e) return;
    if (e.say) {
      cmd.c.type(e.say);
      field.current?.focus();
      return;
    }
    if (!steady(e)) return;
    const page = e.row?.id === 'sale' ? (cmd.lead(e.row) ?? e.page) : e.page;
    if (page && (!e.off || page.k === 'alert')) to(page);
    else if (e.row) {
      cmd.c.run(e.row);
      if (!cmd.c.read().text) shut();
    }
  };
  const onPress = useEffectEvent((e: KeyboardEvent): void => {
    // The door lies over this page: what is typed there is no word for this line.
    if (composing(e) || field.current?.closest('[inert]')) return;
    const el = document.activeElement,
      mine = el === field.current,
      inField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      // Held a little long it is still one press.
      if (e.repeat) return;
      if (mine && cmd.c.read().open) shut();
      else {
        field.current?.focus();
        field.current?.select();
      }
      return;
    }
    // On a button Enter presses that button, so "Back" goes back.
    if (asking && (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !(el instanceof HTMLButtonElement))))) {
      e.preventDefault();
      e.stopPropagation();
      cmd.c.key(e);
      return;
    }
    if (mine && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && on?.more[0] && !on.off && steady(on)) to(on.more[0][1]);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // A letter goes to the line, a digit to the amount that is open.
    if (!inField && /^[\d.]$/.test(e.key)) {
      [...document.querySelectorAll<HTMLElement>('.glass [data-main]')]
        .reverse()
        .find((f) => f.offsetParent && !f.closest('[hidden],[inert]'))
        ?.focus({ preventScroll: true });
      return;
    }
    if (!mine && !inField && e.key.length === 1 && /[a-z/$]/i.test(e.key)) {
      field.current?.focus();
      if (e.key === '/') e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && cmd.c.read().open && !mine && line.current?.contains(el)) {
      e.preventDefault();
      e.stopPropagation();
      voice.abort();
      if (cmd.c.read().text) {
        cmd.c.type('');
        field.current?.focus();
      } else shut();
      return;
    }
    if (!mine) return;
    const st = cmd.c.read();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      choose(
        at < 0
          ? e.key === 'ArrowDown'
            ? 0
            : entries.length - 1
          : Math.max(0, Math.min(entries.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))),
      );
    } else if (e.key === 'Tab' && !e.shiftKey && (asking || document.querySelector('.palette .a-read button'))) {
      // the sentences of an answer and the two buttons of a question are pressed too, so Tab goes on to them
      return;
    } else if (e.key === 'Tab' && !entries.length) {
      // Nothing to choose from: Tab goes on to what stands there, and out of the line.
      return;
    } else if (e.key === 'Tab' && st.open) {
      if (e.shiftKey && voice.supported) return;
      e.preventDefault();
      if (st.ghost && !e.shiftKey) {
        voice.abort();
        cmd.c.take();
      } else {
        choose(at < 0 ? (e.shiftKey ? entries.length - 1 : 0) : (at + (e.shiftKey ? entries.length - 1 : 1)) % Math.max(1, entries.length));
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (voice.state.status === 'confirm-download') {
        voice.dismissDownload();
        return;
      }
      if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
      if (st.text) cmd.c.type('');
      else shut();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) take(on);
    }
  });
  useEffect(() => {
    const press = (e: KeyboardEvent): void => onPress(e);
    addEventListener('keydown', press, true);
    return () => removeEventListener('keydown', press, true);
  }, []);
  useEffect(() => {
    list.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' });
    if (at === 0) list.current?.scrollTo(0, 0);
  }, [at, s.text]);
  return (
    <>
      {s.open ? (
        <div
          className={`veil soft${answer ? ' clear' : ''}`}
          onPointerDown={(e) => {
            e.preventDefault();
            shut();
          }}
        />
      ) : null}
      <div className={`palette${s.open ? ' open' : ''}`} ref={line}>
        <Pane as="div" className="say" r={8} edge={15}>
          <label>
            <Sign of="find" />
            <span className="typed">
              <input
                ref={field}
                value={s.text}
                data-open=""
                placeholder={placeholder}
                aria-label="Search or say what to do"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={lists}
                aria-controls={lists ? LIST : undefined}
                aria-activedescendant={lists && on ? `${LIST}-${at}` : undefined}
                autoComplete="off"
                spellCheck={false}
                onFocus={() => {
                  if (!cmd.c.read().open) {
                    pick(null);
                    cmd.c.open();
                    // What was done a moment ago would stand here unmarked, and the next words would be typed behind it.
                    if (cmd.c.read().text) cmd.c.type('');
                  }
                }}
                onPaste={() => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                }}
                onDropCapture={() => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                }}
                onChange={(e) => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                  if (!cmd.c.read().open) cmd.c.open();
                  cmd.c.type(e.target.value);
                }}
              />
              {s.ghost ? (
                <span className="ghost" aria-hidden>
                  <i>{s.text}</i>
                  {s.ghost}
                </span>
              ) : null}
            </span>
            {move !== null && home ? (
              <button
                type="button"
                className="price-keep"
                onPointerDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.preventDefault();
                  take(on);
                }}
              >
                Keep it so
              </button>
            ) : s.ghost ? (
              <kbd>Tab</kbd>
            ) : null}
            {voice.supported ? (
              <span className="voice-bar">
                {s.open && voice.multiLang ? (
                  <button
                    type="button"
                    className="voice-lang"
                    aria-label={`Speech language: ${voice.state.lang === 'de-DE' ? 'German' : 'English'}. Switch language`}
                    title={voice.state.lang === 'de-DE' ? 'Switch voice to English' : 'Switch voice to German'}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      voice.setLang(voice.state.lang === 'de-DE' ? 'en-US' : 'de-DE');
                    }}
                  >
                    {voice.state.lang === 'de-DE' ? 'DE' : 'EN'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`voice-btn${voice.state.status === 'listening' ? ' listening' : ''}`}
                  aria-label="Speak a trade (on-device)"
                  aria-pressed={voice.state.status === 'listening'}
                  aria-busy={voice.state.status === 'downloading' || undefined}
                  title={voice.state.status === 'listening' ? 'Stop listening' : 'Speak a trade (on-device)'}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={toggleVoice}
                >
                  <Sign of="mic" />
                  {voice.state.status === 'listening' ? <span>Listening</span> : null}
                  {voice.state.status === 'downloading' ? <span>Loading…</span> : null}
                </button>
              </span>
            ) : null}
            <kbd>{s.open ? 'Esc' : keys('mod+K')}</kbd>
          </label>
        </Pane>
        {s.open && (move === null || !home) ? (
          <div
            className={`found sheet${asking || answer ? ' answer' : entries.length < 9 ? ' few' : ''}${entries.length ? '' : ' none'}${ends === null ? '' : ' beside'}`}
            ref={lens.ref}
            style={ends === null ? lens.style : { ...lens.style, right: `max(0px, calc(50% - ${ends}px))` }}
          >
            {lens.filter}
            {asking ? (
              <>
                <div className="a-top">
                  <Sign of="check" />
                  <h4 aria-live="polite">{plain(asking.title)}</h4>
                  <button
                    type="button"
                    className="main-do"
                    disabled={s.working}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => cmd.c.submit()}
                  >
                    {plain(asking.go ?? 'Set it')}
                    <kbd>{asking.grave ? keys('mod+enter') : ENTER}</kbd>
                  </button>
                </div>
                <div className="a-says">
                  {asking.note?.split('\n').map((x) => (
                    <p key={x}>{plain(x)}</p>
                  ))}
                </div>
                <div className="a-more">
                  <span>Nothing changes before you confirm it.</span>
                  <button type="button" disabled={s.working} onPointerDown={(e) => e.preventDefault()} onClick={() => cmd.c.back()}>
                    Back
                  </button>
                </div>
              </>
            ) : answer ? (
              <>
                <div className="a-top" data-question={s.rows[0]?.id === 'question' || undefined}>
                  {move === null ? on!.face : <Sign of="line" />}
                  <h4 aria-live="polite">
                    {move === null
                      ? on!.title
                      : reviewing
                        ? 'Finish the review first'
                        : home
                          ? 'Price scenario'
                          : question(move, borrowedNow(plug) !== null)}
                  </h4>
                  {move === null && on!.soundAlike ? (
                    <button
                      type="button"
                      className="voice-alt"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (voice.state.status === 'listening') voice.abort();
                        cmd.c.type(on!.soundAlike!.line);
                        field.current?.focus();
                      }}
                    >
                      {on!.soundAlike.label}
                    </button>
                  ) : null}
                  {move === null || (!home && !on!.sum) ? <small>{on!.note}</small> : null}
                  {on!.verb === null ? null : (
                    <button type="button" className="main-do" onPointerDown={(e) => e.preventDefault()} onClick={() => take(on)}>
                      {move !== null ? (home ? 'Keep it so' : 'Close') : (on!.verb ?? 'Review')}
                      <kbd>{ENTER}</kbd>
                    </button>
                  )}
                </div>
                {move !== null && (reviewing || home) ? null : <GoIs.Provider value={to}>{on!.sum}</GoIs.Provider>}
                {on!.foot === '' && entries.length < 2 ? null : (
                  <div className="a-more">
                    <span>
                      {on!.foot !== undefined
                        ? on!.foot
                        : move === null
                          ? 'Nothing is sent yet. Behind this you see how things would stand.'
                          : 'Nothing happens to your money. This is only a look.'}
                    </span>
                    {others.map((e) => (
                      <button
                        key={e.key}
                        type="button"
                        onPointerDown={(x) => x.preventDefault()}
                        onClick={() => choose(entries.indexOf(e))}
                      >
                        {e.title}
                      </button>
                    ))}
                    {entries.length > 1 ? <kbd>↓</kbd> : null}
                  </div>
                )}
              </>
            ) : !entries.length ? (
              <div className="a-none">
                <p>{s.loading ? 'Reading…' : 'I don’t understand that yet. Say it like one of these:'}</p>
                <div>
                  {[suggestion, 'ETH', 'Markets'].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => {
                        cmd.c.type(w);
                        field.current?.focus();
                      }}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="found-list" ref={list} id={LIST} role="listbox" aria-label="What this can mean">
                  {entries.map((e, i) => (
                    <div key={e.key} role="presentation">
                      {entries[i - 1]?.group !== e.group ? <h3 role="presentation">{e.group}</h3> : null}
                      <button
                        type="button"
                        id={`${LIST}-${i}`}
                        role="option"
                        aria-selected={i === at}
                        aria-disabled={!!e.off || undefined}
                        className={`fline${i === at ? ' on' : ''}${e.off ? ' off' : ''}${alike && e.row?.thing.is === 'more' ? '' : ' says'}`}
                        data-on={i === at || undefined}
                        tabIndex={-1}
                        onPointerMove={() => {
                          if (i !== at) choose(i);
                        }}
                        onPointerDown={(x) => x.preventDefault()}
                        onClick={() => take(e)}
                      >
                        {e.face}
                        <span className="name">
                          {alike && e.row?.thing.is === 'more' ? (
                            <span className="f-ends">
                              <span>{alike}</span>
                              <span>{e.title.slice(alike.length)}</span>
                            </span>
                          ) : (
                            e.title
                          )}
                          {e.note ? <small>{e.note}</small> : null}
                        </span>
                        {e.end ?? null}
                      </button>
                    </div>
                  ))}
                </div>
                <aside className="look">
                  {on ? (
                    <>
                      <div className="look-in">{on.look}</div>
                      <div className="look-do">
                        <button
                          type="button"
                          className="main-do"
                          disabled={!!on.off && on.page?.k !== 'alert'}
                          onPointerDown={(e) => e.preventDefault()}
                          onClick={() => take(on)}
                        >
                          {on.verb ?? verb(on, plug)}
                          <kbd>{ENTER}</kbd>
                        </button>
                        {on.more.length ? (
                          <div>
                            {on.more.map(([w, p], i) => (
                              <button
                                key={w}
                                type="button"
                                className={w === 'Long' ? 'up' : w === 'Short' ? 'down' : ''}
                                onPointerDown={(e) => e.preventDefault()}
                                onClick={() => to(p)}
                              >
                                {w}
                                {i || on.more.length > 2 ? null : <kbd>{keys('mod+enter')}</kbd>}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : disambigTitle ? (
                    <div className="look-in">
                      <Plain sign="line" title={disambigTitle} words="Pick which one you meant. Nothing is sent by choosing." />
                    </div>
                  ) : null}
                </aside>
              </>
            )}
            {voice.state.status === 'confirm-download' && voice.state.downloadPrompt ? (
              <div className="voice-ask" role="region" aria-label="On-device voice download">
                <span>{voice.state.downloadPrompt.text}</span>
                <span className="voice-ask-acts">
                  <button
                    type="button"
                    className="voice-ask-go"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      voice.confirmDownload();
                    }}
                  >
                    {voice.state.downloadPrompt.failed ? 'Try again' : 'Download'}
                  </button>
                  <button
                    type="button"
                    className="voice-ask-no"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      voice.dismissDownload();
                    }}
                  >
                    Not now
                  </button>
                </span>
              </div>
            ) : null}
            <p className={`hint${voiceQuiet ? ' voice-quiet' : ''}`} role="status" aria-live="polite" hidden={!hintText}>
              {hintText ?? ''}
            </p>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** One word that is a deed half said and a coin too ("move"): the coin stands there, the deed can't be done yet. */
const firstOf = (all: readonly Entry[], i: number, text: string): number => {
  const next = all[i]?.off && !/\s/.test(text.trim()) ? all.findIndex((e) => !e.off && e.row?.thing.is === 'market') : -1;
  return next >= 0 ? next : i;
};
/** What the press really does: it opens something to be read first, or it does it at once. Working it out only reads. */
const lands = (r: Found | undefined): string => {
  const d = r?.do ?? r?.acts?.[0]?.do,
    now = d?.to === 'late' ? d.make() : d;
  return now?.to === 'ask' ? 'Review' : now?.to === 'work' || now?.to === 'stay' ? 'Do it' : 'Open';
};
const verb = (e: Entry, plug: Plug): string => {
  const p = e.page;
  return e.say
    ? 'Say it'
    : e.row?.id === 'answer' && !p
      ? 'Copy it'
      : p?.k === 'exit'
        ? `Set a ${p.what}`
        : p?.k === 'margin'
          ? 'Change it'
          : p?.k === 'move'
            ? waitsFor(plug, p.id)
            : p?.k === 'sure' || p?.k === 'suremoney' || p?.k === 'suresell'
              ? 'Review'
              : p?.k === 'people'
                ? 'Choose who'
                : p
                  ? 'Open'
                  : lands(e.row);
};
// ---- what the chosen one is, or would do
const Plain = ({ sign, title, words }: { sign: string; title: string; words: string }): JSX.Element => (
  <div className="plain">
    <Sign of={sign} />
    <h4>{title}</h4>
    <p>{words}</p>
  </div>
);
const Made = ({ id }: { id: MarketId }): JSX.Element => {
  const p = known(useLive(usePlug().positions))?.find((x) => x.market === id);
  return <span className={`n ${p ? tone(madeInCents(p)) : ''}`}>{p ? cash(madeInCents(p), true) : ''}</span>;
};
function CoinLook({
  id,
  buys,
}: {
  id: string;
  /** The price he pays for the coin itself, and not that of a long on it. */ buys?: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    a = useAsset(id),
    path = useKnown(plug.daily?.paths?.('1D'))?.[id],
    f = useKnown(plug.daily?.board)?.rows[id],
    p = (known(useLive(plug.positions)) ?? []).find((x) => a?.markets.includes(x.market)),
    has = (known(useLive(plug.holdings)) ?? []).filter((h) => h.asset === a?.symbol);
  useLive<unknown>(plug.money?.gaps ?? NOT_YET);
  if (!a) return null;
  const market = (buys ? a.own : p?.market) ?? a.main;
  return (
    <div className="coin-look">
      <header>
        <Face of={a.symbol} share={a.group === 'stock'} />
        <h4>{a.name ?? a.symbol}</h4>
      </header>
      <strong>
        <Price live id={market} />
      </strong>
      <p>
        <Moved live id={market} /> in 24h
      </p>
      <SmallOf id={a.main} path={path} kind="tile" />
      <dl>
        <Pair name="Week" t={tone(f?.week)}>
          {pct(f?.week)}
        </Pair>
        <Pair name="Month" t={tone(f?.month)}>
          {pct(f?.month)}
        </Pair>
        <Pair name="Usual day">{f?.usual ? `±${pct(f.usual, 1, false)}` : '–'}</Pair>
      </dl>
      {has.length ? (
        <dl className="mine">
          <Pair
            name={`${unreadHere(plug, a.symbol).length ? `${SOME}:` : 'You own'} ${many(
              has.reduce<Dec>((n, h) => add(n, h.amount), '0'),
              4,
            )}`}
          >
            {has.every((h) => h.value) ? cash(has.reduce<Dec>((n, h) => add(n, inCents(h)!), '0')) : 'Not known'}
          </Pair>
        </dl>
      ) : null}
      {p ? (
        <div className="look-trade">
          <div>
            <span>
              <b className={p.side}>{p.side === 'long' ? 'Long' : 'Short'}</b> {p.leverage}×
            </span>
            <b className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</b>
          </div>
          <Track key={p.market} id={p.market} />
        </div>
      ) : null}
    </div>
  );
}
/** An order that was typed: what it would do, worked out now. The review reads it again. */
function DraftLook({ draft, title }: { draft: Draft; title: string }): JSX.Element {
  const plug = usePlug(),
    market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market ?? undefined);
  useLive(plug.quote(market ?? ''));
  useLive(plug.account);
  const v = plug.preview(draft),
    trouble = v.problems.find((p) => p.weight === 'stops') ?? v.problems[0],
    b = market ? baseOf(plug, market) : '',
    stop = stopOf(v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    openPos = useKnown(plug.positions)?.find((p) => p.market === market),
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot');
  return (
    <div className="coin-look">
      <header>
        {market ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        <h4>{title}</h4>
      </header>
      {trouble ? <p className="warn">{plain(trouble.words)}</p> : null}
      <dl className="rows">
        {v.size ? (
          <Pair name="Size">
            {many(v.size, 6)} {b}
          </Pair>
        ) : null}
        {v.value ? <Pair name="Worth">{cash(v.value)}</Pair> : null}
        {v.price ? <Pair name="Price now">{priced(m, v.price)}</Pair> : null}
        {v.earns ? (
          <Pair name="It brings" t={tone(v.earns.amount)}>
            {makes(v.earns.amount)}
          </Pair>
        ) : null}
        {stop.at ? (
          <Pair
            name={far ? STOP_SAYS.ahead('stop', priced(m, stop.at), stopSide) : STOP_SAYS.at(priced(m, stop.at), stopSide)}
            t={tone(stop.makes ?? v.bare?.stop)}
          >
            <Makes of={stop.makes} bare={v.bare?.stop} />
          </Pair>
        ) : null}
        {stop.near ? (
          <Pair name={STOP_SAYS.opened(priced(m, v.price))} t={tone(stop.near)}>
            {makes(stop.near)}
          </Pair>
        ) : null}
        {stop.reach ? (
          <Pair name={STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), stopSide)} t={tone(stop.reach.makes)}>
            {makes(stop.reach.makes)}
          </Pair>
        ) : null}
        {stop.whole ? (
          <Pair
            name={`The whole trade at its ${stopSide === 'short' ? `${stopNoun('short')}s` : stopSide ? `${stopNoun('long')}s` : `${MIXED_STOP}s`}`}
            t={tone(stop.whole)}
          >
            {makes(stop.whole)}
          </Pair>
        ) : null}
        {target.at ? (
          <Pair
            name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Target at ${priced(m, target.at)}`}
            t={tone(target.makes ?? v.bare?.target)}
          >
            <Makes of={target.makes} bare={v.bare?.target} />
          </Pair>
        ) : null}
        {target.limit ? (
          <Pair name={STOP_SAYS.limit(priced(m, target.limit.price))} t={tone(target.limit.makes)}>
            {makes(target.limit.makes)}
          </Pair>
        ) : null}
        {v.fee ? <Pair name="Fee">{costs(v.fee)}</Pair> : null}
      </dl>
      <p className="quiet">Nothing is sent yet. You see the review first.</p>
    </div>
  );
}
