/**
 * What the one line (`palette.tsx`) found. It stands under the line, and beside it what the chosen one is or would do, before anything is pressed. Enter
 * goes there; whatever moves money goes to its review first. This comes in a file of its own, a moment after the page stands.
 */
import { ownedOf } from '../../base/owned-of.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { useCoinThere } from '../columns/beside.tsx';
import { borrowedNow } from '../../base/borrowed.ts';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { manual } from '../../base/manual.ts';
import { createPortal } from 'react-dom';
import { UNSEEN } from '../../base/command/command.ts';
import { Nearest } from '../../base/command/nearest.tsx';
import { leadsThere } from '../../base/command/rows.ts';
import { asOffered, heard, inTheirWords } from '../../base/command/heard.ts';
import { withSuggested } from '../../base/command/suggested.ts';
import { ANY_ACCOUNT, STOP_ENTRY } from '../../base/command/typed.ts';
import type { Row, SoundAlike, State, VoiceHook } from '../../base/command/index.ts';
import { goesItself, orderType } from '../../base/distance.ts';
import { STOP_SAYS, aheadAt, reviewStop, targetOf } from '../../base/exits.ts';
import { draftExitSide, stopAction } from '../../base/stop-words.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Draft, MarketId, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { makes } from '../columns/cents.ts';
import { costs } from '../columns/cents-of.ts';
import {
  costOf,
  Face,
  HouseIs,
  Moved,
  MovedIn,
  Price,
  Sign,
  plain,
  useKnown,
  useMarket,
  usePlug,
  waitingOrder,
  when,
  useSomeRead,
} from '../columns/kit.tsx';
import { useAsset, useDraftMarket } from '../columns/pieces.tsx';
import { cash, many, pct, priced, tone, whole } from '../columns/figure.ts';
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
  type Page,
} from '../columns/trail.ts';
import { idea } from '../first/entry.ts';
import { question, usePriceCommand } from '../first/scenario.tsx';
import { unreadHere } from '../columns/can-pay.ts';
import { SOME } from '../columns/state.tsx';
import { useOfDays } from '../columns/state-move.tsx';
import { TRADING_ASK, tellsTrading } from '../columns/asks-trading.tsx';
import { Drawn, ToldSum, asked, endsHere, footOf, leadsTo, titleOf, understood, useAskedTime } from './asked.tsx';
import { useAskedMove } from './if-asked.ts';
import type { HeldLine, RoomCommand } from './held-line.ts';
import { GoIs } from './read-told.tsx';
import { useWinAsked } from '../rooms/payday/win-row.tsx';
import { Dot, Track } from './parts.tsx';
import { useLens } from './pool.tsx';
import { SmallOf } from './small.tsx';
import { PRICE_LEFT, formsOf, namedIn, readsAhead, sense } from './stage-ask.ts';
import { DraftSum, EndsFoot, Makes, MoneySum, Pair, WhatSum, whatIf } from './sums.tsx';
import { createRoomCommand } from '../room-command.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';
import { freeMoments } from '../../base/free.ts';
import { rehearse } from '../../base/command/rehearse.ts';
import { ENTER, keys } from '../../base/keys.ts';
import { madeInCents } from '../../base/total.ts';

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
  /** What a need costs and in what case: too long to stand beside its title, so it goes on under it. */ cost?: string;
  end?: ReactNode;
  off?: string | null;
  page?: Page | null;
  say?: string;
  row?: Row;
  soundAlike?: SoundAlike;
  look: ReactNode;
  /** A sentence that was understood: its few figures, side by side. */ sum?: ReactNode;
  /** What the bright press says. Null: there is nothing to press. */ verb?: string | null;
  foot?: ReactNode;
  more: readonly (readonly [string, Page])[];
}

const ABOUT: Record<string, readonly [string, string]> = {
  worth: ['wallet', 'Your total, why it changed, and what it is made of.'],
  next: ['clock', 'Pending stop losses, take profits, orders, alerts and transfers.'],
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
    trades = [...someRead(plug.positions.read())].sort((a, b) => Number(b.value) - Number(a.value)),
    coins = new Map<string, number>();
  for (const h of someRead(plug.holdings.read()))
    if (h.asset !== 'USDC') coins.set(h.asset, (coins.get(h.asset) ?? 0) + Number(h.value ?? 0));
  for (const n of needs(plug).slice(0, 3))
    out.push({
      key: n.id,
      group: 'Needs you',
      face: n.market ? <Face of={baseOf(plug, n.market)} /> : <Sign of="between" />,
      title: n.words,
      ...(n.cost ? { cost: costOf(n) } : {}),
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
  for (const [say, words] of withSuggested(plug, [
    ...(first
      ? [[`close half of ${first}`, 'Sells half of your trade. You see the review before anything is sent.']]
      : idea(plug)
        ? [[idea(plug)!, 'See the size and estimated cost at the stop.']]
        : []),
    ...(first
      ? [['can I walk away?', 'Check your exits for the next 24 hours.']]
      : [['tell me when eth hits 1600', 'We watch it for you. It trades nothing.']]),
    ...(first ? [['what if everything falls 10%', 'What your trades would make or lose.']] : []),
    ...(tellsTrading(plug) ? [[TRADING_ASK, 'What your closed trades have in common, and what each sentence rests on.']] : []),
  ] as [string, string][]))
    out.push({
      key: `say:${say}`,
      group: 'Say it',
      face: <Sign of="line" />,
      title: inTheirWords(say),
      say: asOffered(say),
      look: <Plain sign="find" title={`“${say}”`} words={words} />,
      more: [],
    });
  return out;
}
type Win = ReturnType<typeof useWinAsked>;
function found(plug: Plug, cmd: RoomCommand, groups: readonly { title: string; rows: readonly Row[] }[], text: string, win: Win): Entry[] {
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
    // "Buy stop btc 61000" is a new order, and no stop of a trade.
    there = leadsThere(allRows[0]) || allRows[0]?.id === STOP_ENTRY,
    // "Target" alone: the exit that stands comes first, and the prices the line suggests stay under it.
    priceLeft = !cmd.c.isSpoken() && allRows.some((r) => r.thing.is === 'line' && PRICE_LEFT.test(r.off ?? '')),
    forms =
      told || clear || there || (spokenLine && !priceLeft) ? [] : formsOf(plug, text).filter((f) => !spokenLine || f.page?.k === 'exit'),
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
    // Whoever chooses one of two goes back to the two of them.
    chosen = ([word, page]: readonly [string, Page]): readonly [string, Page] =>
      told?.also && page.k === 'coin' ? [word, { ...page, asked: { words: text, before: [] } }] : [word, page],
    lead = told ? leadsTo(told) : null,
    to = lead && chosen(lead);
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
      more: told.also ? [chosen(told.also)] : [],
    });
  if (allRows[0]?.id === 'question') {
    const any = allRows.find((r) => r.id === ANY_ACCOUNT);
    if (any)
      out.push({
        key: any.id,
        group: 'Answer',
        face: <Sign of="go" />,
        title: any.title,
        note: any.note,
        row: any,
        look: <Plain sign="go" title={any.title} words={any.note} />,
        more: [],
      });
    return out;
  }
  // A win that still pays them. Whoever has a shop says "pay me" to a customer: their till stays first, and the win stands under it.
  if (win && !told && !leadsThere(allRows[0]))
    out.push({
      key: 'win',
      group: 'Answer',
      face: <Sign of="in" />,
      title: win.title,
      page: win.page,
      look: <Plain sign="in" title={win.title} words={win.words} />,
      more: [],
    });
  // Somebody he knows by that name stands before a company that only sounds like it.
  if (q.length > 1 && !last && !there)
    for (const p of someRead(plug.money?.people.read())
      .filter((x) => x.name?.toLowerCase().startsWith(q))
      .slice(0, 4))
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
      if (forms.length && (r.off || (r.thing.is === 'more' && !priceLeft) || g.title === 'Do' || /^(step|act|topic):/.test(r.id))) continue;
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
          ...(n.cost ? { cost: costOf(n) } : {}),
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
          at = o.trigger ?? o.price,
          type = orderType(o);
        out.push({
          ...base,
          face: <Face of={m.base} share={m.group === 'stock'} />,
          title: type === 'Stop loss' || type === 'Take profit' ? `${m.base} ${type.toLowerCase()}` : `${waitingOrder(o)} ${m.base}`,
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
/** What the line shows of what was found: the list's name and its chosen line for a screen reader, a veil that lets the answer on Home through, and "Keep it so" in the place of Tab. */
export interface Shown {
  lists: string | null;
  on: string | null;
  clear: boolean;
  keeps: boolean;
}
const NONE: Shown = { lists: null, on: null, clear: false, keeps: false };
/** The keys of the field that mean something found. `before` comes ahead of the field's own keys, and says whether the press was meant for it. */
export interface Hands {
  before(e: KeyboardEvent, mine: boolean): boolean;
  press(e: KeyboardEvent): void;
}
export interface FoundProps {
  plug: Plug;
  go(p: Page): void;
  held: HeldLine;
  s: State;
  home: boolean;
  reviewing: boolean;
  /** The line of the list they chose themselves, for these words. */ own: { text: string; i: number } | null;
  pick(to: { text: string; i: number } | null): void;
  voice: VoiceHook;
  suggestion: string;
  field: RefObject<HTMLInputElement | null>;
  line: RefObject<HTMLDivElement | null>;
  /** The place in the row of the field for "Keep it so". */ keep: RefObject<HTMLElement | null>;
  hands: RefObject<Hands | null>;
  shut(): void;
  show(it: Shown): void;
}
/** The words that were typed before this file came are handed over before the next picture. */
export function Found(props: FoundProps): JSX.Element | null {
  const { held } = props;
  useLayoutEffect(() => held.fill(createRoomCommand), [held]);
  return held.engine ? <Answers {...props} cmd={held.engine} /> : null;
}
function Answers({
  plug,
  go,
  cmd,
  held,
  s,
  home,
  reviewing,
  own,
  pick,
  voice,
  suggestion,
  field,
  line,
  keep,
  hands,
  shut,
  show,
}: FoundProps & { cmd: RoomCommand }): JSX.Element {
  const lens = useLens<HTMLDivElement>(12, 24, 56),
    list = useRef<HTMLDivElement>(null),
    blank = !s.text.trim(),
    times = useContext(HouseIs).times,
    /** Words that stood here before this could answer them. */ waited = useRef(s.open ? { text: s.text, since: Date.now() } : null);
  const voiceHint =
    voice.state.status === 'listening' ? 'Your voice stays on this computer. Nothing is sent by speaking.' : voice.state.notice;
  const hintText = s.hint ?? voiceHint;
  const voiceQuiet = !s.hint && voice.state.status === 'listening';
  // A limit that was asked for: what it does is read here, and one more press sets it.
  const asking = s.open ? cmd.reads() : null;
  const query = s.open && s.rows[0]?.id !== 'question' ? s.text : '';
  const time = useAskedTime(plug, query),
    win = useWinAsked(plug, query);
  useEffect(() => {
    const over = new AbortController();
    void freeMoments(over.signal)().then(() => {
      if (over.signal.aborted) return;
      over.abort();
      readsAhead(plug);
    });
    return () => over.abort();
  }, [plug]);
  // Once for each account: whoever comes back to Home has all of it prepared already.
  const practised = useRef<Plug | null>(null);
  useEffect(() => {
    if (practised.current === plug) return;
    return rehearse([
      () => cmd.c.rehearse(''),
      () => formsOf(plug, 'b'),
      () => {
        cmd.c.rehearse('b');
        practised.current = plug;
      },
    ]);
  }, [plug, cmd]);
  const entries = useKept([s.open, blank, blank ? 0 : s.groups, plug, cmd, time, win?.title, win?.words], () =>
    !s.open ? [] : blank ? starts(plug) : found(plug, cmd, s.groups, heard(s.text), win),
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
    // Their answer came by itself too, maybe under a hand that is about to press.
    if (waited.current?.text === s.text && Date.now() - waited.current.since < UNSEEN) {
      cmd.c.wait();
      return false;
    }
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
    others = answer
      ? entries.filter((e, i) => i !== at && (e.row?.thing.is === 'line' || e.key === ANY_ACCOUNT) && !e.off).slice(0, 3)
      : [],
    both = answer && on?.key === 'told' ? on.more : [],
    move = answer && (shows || !asks?.only) ? asks : null,
    lists = s.open && !answer && entries.length > 0;
  const stays = usePriceCommand(times?.line, move, home, () => shut());
  // On Home the answer to "what if everything falls 10%" stands in the picture itself, so the card ends where that side of it begins. Counted from
  // the middle of the line, which stays where it is while the line grows.
  const [ends, setEnds] = useState<number | null>(null);
  useOnLayout([move === null, s.open], () => {
    // Asking where something stands lays all of Home out, also as it is only just coming.
    if (move === null) return setEnds(null);
    const side = document.querySelector('.home .line-if')?.getBoundingClientRect(),
      box = line.current?.getBoundingClientRect();
    if (!side || !box) return setEnds(null);
    const past = side.left - GAP - (box.left + box.width / 2);
    setEnds(past + Math.min(760, innerWidth * 0.44) / 2 >= LEAST ? past : null);
  });
  const to = (p: Page): void => {
    shut();
    go(p);
  };
  // A page of the manual comes beside the room, and the list would lie half under it.
  useEffect(() => manual.watch(() => void (manual.read() && shut())), [shut]);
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
      if (!held.read().text) shut();
    }
  };
  const before = (e: KeyboardEvent, mine: boolean): boolean => {
    // On a button Enter presses that button, so "Back" goes back.
    if (
      asking &&
      (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !(document.activeElement instanceof HTMLButtonElement))))
    ) {
      e.preventDefault();
      e.stopPropagation();
      cmd.c.key(e);
      return true;
    }
    if (mine && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && on?.more[0] && !on.off && steady(on)) to(on.more[0][1]);
      return true;
    }
    return false;
  };
  const press = (e: KeyboardEvent): void => {
    const st = held.read();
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
    } else if (e.key === 'Tab' && !e.shiftKey && (asking || document.querySelector('.palette .a-read button, .palette [data-both]'))) {
      // the sentences of an answer, the two that were compared and the two buttons of a question are pressed too, so Tab goes on to them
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
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) take(on);
    }
  };
  useLayoutEffect(() => {
    show({ lists: lists ? LIST : null, on: lists && on ? `${LIST}-${at}` : null, clear: answer, keeps: move !== null && home });
    hands.current = { before, press };
  });
  useLayoutEffect(
    () => () => {
      show(NONE);
      hands.current = null;
    },
    [show, hands],
  );
  useEffect(() => {
    list.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' });
    if (at === 0) list.current?.scrollTo(0, 0);
  }, [at, s.text]);
  return (
    <>
      {move !== null && home && keep.current
        ? createPortal(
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
            </button>,
            keep.current,
          )
        : null}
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
                {/* The figures under a stop entry say all of it. */}
                {(move === null || (!home && !on!.sum)) && on!.row?.id !== STOP_ENTRY ? <small>{on!.note}</small> : null}
                {on!.verb === null ? null : (
                  <button type="button" className="main-do" onPointerDown={(e) => e.preventDefault()} onClick={() => take(on)}>
                    <span data-verb>{move !== null ? (home ? 'Keep it so' : 'Close') : (on!.verb ?? 'Review')}</span>
                    <kbd>{ENTER}</kbd>
                  </button>
                )}
              </div>
              {move !== null && (reviewing || home) ? null : <GoIs.Provider value={to}>{on!.sum}</GoIs.Provider>}
              {on!.foot === '' && entries.length < 2 && !both.length ? null : (
                <div className="a-more">
                  <span>
                    {on!.foot !== undefined
                      ? on!.foot
                      : move === null
                        ? 'Nothing is sent yet. Behind this you see how things would stand.'
                        : 'Nothing happens to your money. This is only a look.'}
                  </span>
                  {both.map(([word, page]) => (
                    <button key={word} type="button" data-both onPointerDown={(x) => x.preventDefault()} onClick={() => to(page)}>
                      {word}
                      <kbd>{keys('mod+enter')}</kbd>
                    </button>
                  ))}
                  {others.map((e) => (
                    <button
                      key={e.key}
                      type="button"
                      onPointerDown={(x) => x.preventDefault()}
                      onClick={() => (e.key === ANY_ACCOUNT ? take(e) : choose(entries.indexOf(e)))}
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
              <Nearest c={cmd.c} text={s.text} />
              <p>{s.loading ? 'Reading…' : 'I don’t understand that yet. Say it like one of these:'}</p>
              <div>
                {[suggestion, 'ETH', 'Markets'].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      cmd.c.type(asOffered(w));
                      field.current?.focus();
                    }}
                  >
                    {inTheirWords(w)}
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
                        {e.cost ? <small className="warn">{e.cost}</small> : null}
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
                        <span data-verb>{on.verb ?? verb(on, plug)}</span>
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
    </>
  );
}
/** One word that is a deed half said and a coin too ("move"): the coin stands there, the deed can't be done yet. */
const firstOf = (all: readonly Entry[], i: number, text: string): number => {
  const next = all[i]?.off && !/\s/.test(text.trim()) ? all.findIndex((e) => !e.off && e.row?.thing.is === 'market') : -1;
  return next >= 0 ? next : i;
};
/** What the press really does: it opens something to be read first, or it does it at once. Working it out only reads. */
const lands = (r: Row | undefined): string => {
  const d = r?.do ?? r?.acts?.[0]?.do,
    now = d?.to === 'late' ? d.make() : d;
  return now?.to === 'ask' ? 'Review' : now?.to === 'work' || now?.to === 'stay' ? 'Do it' : 'Open';
};
const verb = (e: Entry, plug: Plug): string => {
  const p = e.page;
  return e.say
    ? 'Say it'
    : e.row?.id === 'answer' && !p
      ? (e.row.acts?.[0]?.title ?? 'Copy it')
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
    ofDays = useOfDays(),
    p = someRead(useLive(plug.positions)).find((x) => a?.markets.includes(x.market)),
    has = ownedOf(useSomeRead(plug.holdings), a?.symbol),
    there = useCoinThere(a?.symbol);
  useLive<unknown>(missingOf(plug) ?? NOT_YET);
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
        <MovedIn live id={market} />
      </p>
      <SmallOf id={a.main} path={path} kind="tile" />
      <dl>
        <Pair name="Week" t={tone(f?.week)}>
          {ofDays(pct(f?.week))}
        </Pair>
        <Pair name="Month" t={tone(f?.month)}>
          {ofDays(pct(f?.month))}
        </Pair>
        <Pair name="Median daily move">{ofDays(f?.usual ? `±${pct(f.usual, 1, false)}` : '–')}</Pair>
      </dl>
      {has.all.length || there.length ? (
        <dl className="mine">
          {has.all.length ? (
            <Pair name={`${unreadHere(plug, a.symbol, missingOf(plug)).length ? `${SOME}:` : 'You own'} ${many(has.amount, 5)}`}>
              {has.worth === null ? 'Not known' : cash(has.worth)}
            </Pair>
          ) : null}
          {there.map((x) => (
            <Pair key={x.id} name={`${x.name}: ${many(x.amount, 5)}`}>
              {cash(x.cents)}
            </Pair>
          ))}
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
    about = useDraftMarket(draft),
    m = useMarket(about);
  useLive(plug.quote(about ?? ''));
  useLive(plug.account);
  const v = plug.preview(draft),
    trouble = v.problems.find((p) => p.weight === 'stops') ?? v.problems[0],
    b = about ? baseOf(plug, about) : '',
    waitsFor = draft.do === 'open' ? (draft.when ?? null) : null,
    stop = reviewStop(draft, v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    openPos = useKnown(plug.positions)?.find((p) => p.market === market),
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot');
  return (
    <div className="coin-look">
      <header>
        {about ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        <h4>{title}</h4>
      </header>
      {trouble ? <p className="warn">{plain(trouble.words)}</p> : null}
      {waitsFor && !trouble ? <p className="quiet">{goesItself(draft.do === 'open' && draft.side === 'long')}</p> : null}
      <dl className="rows">
        {v.size ? (
          <Pair name="Size">
            {many(v.size, 6)} {b}
          </Pair>
        ) : null}
        {v.value ? <Pair name="Worth">{cash(v.value)}</Pair> : null}
        {waitsFor ? <Pair name="Trigger price">{priced(m, waitsFor)}</Pair> : null}
        {v.price && !waitsFor ? (
          <Pair name="Price now" dated={market}>
            {priced(m, v.price)}
          </Pair>
        ) : null}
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
        {stop.other ? (
          <Pair name={stop.other.label(priced(m, stop.other.price))} t={tone(stop.other.makes)}>
            {makes(stop.other.makes)}
          </Pair>
        ) : null}
        {stop.reach ? (
          <Pair name={STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), stopSide)} t={tone(stop.reach.makes)}>
            {makes(stop.reach.makes)}
          </Pair>
        ) : null}
        {stop.whole ? (
          <Pair name={`The whole trade at its stop losses`} t={tone(stop.whole)}>
            {makes(stop.whole)}
          </Pair>
        ) : null}
        {target.at ? (
          <Pair
            name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Take profit at ${priced(m, target.at)}`}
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
