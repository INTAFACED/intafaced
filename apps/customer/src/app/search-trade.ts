import { num } from '../data/figures';
import {
  readOrder,
  type AskedOrder,
  type Fix,
  type OrderRefusal,
  type OrderWorld,
  type ReadOrder,
} from '../features/trade/screen/futures/asked-order';
import { afterFill } from '../features/trade/screen/futures/stop-cover';
import type { OrderAsked } from '../features/trade/screen/futures/use-order-world';
import { formatAmount, parseAmount } from '../shared/money';
import type { AnswerCopy } from './search-answer-copy';
import type { Answer, AnswerMarket, AnswerRow, AnswerWorld } from './search-answers';
import type { Awaited, ReadLine, SearchAsk, TradeAsk } from './search-ask';
import { beginsAWord } from './search-pieces';
import { settleMarket } from './which-market';

export interface TypedLine extends Pick<ReadLine, 'parts' | 'unread'> {
  text: string;
}
type Trend = 'gain' | 'loss' | 'flat';
export interface TradeCard {
  facts: readonly { key: string; label: string; value: string; trend: Trend }[];
  rule: { entry: number; stop: { at: number; label: string } | null; target: { at: number; label: string } | null } | null;
  lines: readonly string[];
}
export type Reading = { in: 'dollars' | 'coins'; amount: string } | null;

const HIDDEN = '••••';
const PERCENT = 100n;

export const isTrade = (ask: SearchAsk): ask is TradeAsk => ask.verb === 'buy' || ask.verb === 'sell' || ask.verb === 'between';
export const isWhole = (ask: SearchAsk): boolean =>
  isTrade(ask) && (ask.verb === 'between' || Boolean(ask.risk ?? ask.stop ?? ask.target ?? ask.leverage ?? ask.off ?? ask.awaits));

export function orderAsked(ask: SearchAsk | null, world: AnswerWorld): OrderAsked | null {
  if (!ask || !isTrade(ask) || ask.unread.length || ask.venue === 'spot') return null;
  const settled = settleMarket(ask, world);
  if ('rows' in settled || settled.coin === null) return null;
  const market = world.markets.find((one) => one.perp && one.coin === settled.coin);
  if (!market) return null;
  return { symbol: market.symbol, equity: settled.risk?.in === 'share', ...(settled.leverage ? { leverage: settled.leverage } : {}) };
}

export const stillTyping = ({ text, unread: [only, more] }: TypedLine): boolean =>
  only !== undefined && more === undefined && only.to === text.length && beginsAWord(text.slice(only.from, only.to));

export function unreadIn({ text, unread }: TypedLine): TypedLine['unread'] {
  const words = unread.filter(({ from, to }) => !/^[\d.,$%]+$/.test(text.slice(from, to)));
  return words.length ? words : unread;
}

export const alone = (note: string | null, rows: AnswerRow[] = [], detail?: string): Answer => ({
  rows,
  note,
  about: null,
  choose: false,
  alone: true,
  ...(detail ? { detail } : {}),
});

const QUESTIONS = {
  stop: 'Where stop',
  risk: 'Ask risk',
  target: 'Ask target',
  price: 'Ask price',
  leverage: 'Ask leverage',
  keep: 'Ask keep',
} as const satisfies Record<Awaited, Parameters<AnswerCopy>[0]>;
export const question = (awaits: Awaited, t: AnswerCopy): Answer => alone(t(QUESTIONS[awaits]));

export const askedOf = (ask: TradeAsk, amount: Reading): AskedOrder => ({
  side: ask.verb === 'between' ? null : ask.verb,
  amount,
  limit: ask.limit,
  ...(ask.off ? { off: ask.off } : {}),
  ...(ask.risk ? { risk: ask.risk } : {}),
  ...(ask.stop ? { stop: ask.stop } : {}),
  ...(ask.target ? { target: ask.target } : {}),
  ...(ask.leverage ? { leverage: ask.leverage } : {}),
});

const pricedIn = (market: OrderWorld['market']) => (price: string) => num.marketPrice({ tickSize: market.tickSize }, price);
const line = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

interface Told {
  readonly ask: TradeAsk;
  readonly market: AnswerMarket;
  readonly readings: readonly Reading[];
  readonly changes: (order: ReadOrder) => AnswerRow['effect'];
}

export function wholeTrade({ ask, market, readings, changes }: Told, world: AnswerWorld): Answer {
  const { t, order: orders } = world;
  if (!orders) return alone(t('Price reading'));
  const read = readings.map((reading) => ({ reading, read: readOrder(askedOf(ask, reading), orders) }));
  const rows = read.flatMap(({ reading, read: one }) =>
    one.ok ? [orderRow({ order: one.order, reading, ask, market, changes }, { ...world, order: orders })] : [],
  );
  const refused = read.flatMap(({ read: one }) => (one.ok ? [] : [one.refused]))[0];
  if (!rows.length && refused) return refusal(refused, ask, world);
  const [only, other] = read;
  if (only?.read.ok && only.read.order.size === null) return alone(t(ask.risk ? 'Needs wallet' : 'Ask amount'), rows);
  const [first, second] = readings;
  const which =
    other && first && second
      ? t(ask.verb === 'sell' ? 'Sell which' : 'Buy which', {
          dollars: plainDollars(first.amount),
          amount: num.exact(second.amount),
          symbol: market.coin,
        })
      : null;
  return { rows, note: which, about: null, choose: which !== null, alone: true };
}

export const plainDollars = (amount: string) => num.moneyExact(amount).replace(/\.00$/, '');

type Shown = Omit<Told, 'readings'> & { readonly order: ReadOrder; readonly reading: Reading };
type Priced = AnswerWorld & { order: OrderWorld };

function orderRow({ order, reading, ask, market, changes }: Shown, world: Priced): AnswerRow {
  const { t, account } = world;
  const masked = account.hidden && ask.risk?.in === 'share';
  const buys = order.side === 'buy';
  const size = order.size && (masked ? HIDDEN : num.exact(order.size));
  const effect = account.hidden ? undefined : changes(order);
  return {
    key: `order:${order.side}:${reading?.in ?? 'open'}`,
    label: size
      ? t(buys ? 'Long coins' : 'Short coins', { amount: size, symbol: market.coin })
      : t(buys ? 'Long open' : 'Short open', { coin: market.coinName }),
    hint: line(
      market.name,
      market.about?.list,
      ...(size ? [] : levelsOf(order, ask, world)),
      order.leverage === null ? null : t('Times', { times: String(order.leverage) }),
    ),
    ...(effect ? { effect } : {}),
    tag: '',
    icon: 'trade',
    act: { do: 'desk', desk: market.desk, ask: order.ask },
    ...(order.value === null ? {} : { value: { text: masked ? HIDDEN : num.money(order.value), trend: 'flat' } }),
    ...(order.size === null ? {} : { trade: cardOf(order, ask, world) }),
  };
}

function levelsOf({ stop, target }: ReadOrder, { risk }: TradeAsk, { t, order: { market } }: Priced): string[] {
  const at = pricedIn(market);
  return [
    ...(risk?.in === 'dollars' ? [t('Use risk', { amount: num.money(risk.amount) })] : []),
    ...(stop ? [t('Stop choice', { price: at(stop.price) })] : []),
    ...(target ? [t('Target at', { price: at(target.price) })] : []),
  ];
}

function coverLine({ side, size, stop }: ReadOrder, { t, account, order: { market, stops } }: Priced): string | null {
  const { held, reads } = stops;
  if (size === null || typeof held === 'string' || (held.side === 'long') !== (side === 'buy')) return null;
  const after = afterFill({ symbol: market.symbol, side, size, reduceOnly: false, withStop: stop !== null }, held, reads);
  const shown = (amount: string) => (account.hidden ? HIDDEN : num.exact(amount));
  const known = after.kind === 'held' && after.bare !== null ? { holds: after.holds, bare: after.bare } : null;
  const cover = known
    ? t('Cover after', {
        covers: shown(formatAmount(parseAmount(known.holds) - parseAmount(known.bare))),
        of: shown(known.holds),
        base: market.baseAsset,
      })
    : t('Cover after unread');
  return stop ? `${t('This order only')} ${cover}` : cover;
}

export function cardOf(order: ReadOrder, ask: TradeAsk, world: Priced): TradeCard {
  const {
    t,
    account,
    order: { market },
  } = world;
  const cover = coverLine(order, world);
  const at = pricedIn(market);
  const { stop, target, liquidation } = order;
  const result = (exit: ReadOrder['stop'], none: string) =>
    exit === null
      ? { value: none, trend: 'flat' as const }
      : exit.money === null
        ? { value: t('Unavailable'), trend: 'flat' as const }
        : {
            value: account.hidden ? HIDDEN : num.moneyChange(exit.money),
            trend: account.hidden ? ('flat' as const) : num.trend(exit.money),
          };
  const loses = stop?.money == null || num.trend(stop.money) !== 'gain';
  const gains = target?.money == null || num.trend(target.money) !== 'loss';
  const multiple = ask.target?.in === 'r' ? ` ${num.exact(ask.target.times)}R` : '';
  return {
    facts: [
      { key: 'entry', label: t(order.type === 'limit' ? 'Limit' : 'Entry est'), value: at(order.entry), trend: 'flat' },
      { key: 'stop', label: t(loses ? 'Loss at stop' : 'Result at stop'), ...result(stop, t('No stop')) },
      { key: 'target', label: t(gains ? 'Gain at target' : 'Result at target'), ...result(target, t('No target')) },
      {
        key: 'liquidation',
        label: t('Liq est'),
        value: order.neverLiquidated ? t('No liquidation') : liquidation === null ? t('Unavailable') : at(liquidation),
        trend: 'flat',
      },
    ],
    rule: ruleOf(order, {
      stop: stop && t('Stop choice', { price: at(stop.price) }),
      target: target && `${t('Target at', { price: at(target.price) })}${multiple}`,
    }),
    lines: [
      line(
        order.worst === null ? null : t('At most', { amount: account.hidden ? HIDDEN : num.money(order.worst) }),
        order.fee === null ? t('Fee unavailable') : t('Opening fee', { amount: num.money(order.fee) }),
      ),
      ...(cover ? [cover] : []),
      ...(stop || target ? [t(stop ? 'Fees and stop' : 'Fees in')] : []),
      ...(order.ask.leverage && order.ask.leverage !== order.leverageNow
        ? [
            order.leverageNow === null
              ? t('Leverage set first', { times: String(order.ask.leverage) })
              : t('Leverage first', { now: String(order.leverageNow), times: String(order.ask.leverage) }),
          ]
        : []),
    ],
  };
}

function ruleOf({ entry, stop, target }: ReadOrder, words: { stop: string | null; target: string | null }): TradeCard['rule'] {
  const prices = [entry, stop?.price, target?.price].flatMap((price) => (price ? [parseAmount(price)] : []));
  if (prices.length < 2) return null;
  const low = prices.reduce((a, b) => (b < a ? b : a));
  const high = prices.reduce((a, b) => (b > a ? b : a));
  if (high === low) return null;
  const at = (price: string) => Number(((parseAmount(price) - low) * PERCENT) / (high - low));
  return {
    entry: at(entry),
    stop: stop && words.stop ? { at: at(stop.price), label: words.stop } : null,
    target: target && words.target ? { at: at(target.price), label: words.target } : null,
  };
}

export function refusal(refused: OrderRefusal, ask: TradeAsk, world: AnswerWorld): Answer {
  const { t, order, account } = world;
  if (!order) return alone(t('Price reading'));
  const { market } = order;
  const at = pricedIn(market);
  const size = { symbol: market.baseAsset };
  const fixes = 'fix' in refused ? fixRow(refused.fix, ask, world) : [];
  switch (refused.why) {
    case 'price_unread':
      return alone(t('Price reading'));
    case 'equity_unread':
      return alone(t(account.connected ? 'Share reading' : 'Share wallet'));
    case 'fees_unread':
      return alone(t('Fees reading'));
    case 'fees_unpublished':
      return alone(t('Fees unpublished'));
    case 'two_sides':
      return alone(t('Same side'));
    case 'no_room':
      return alone(t('No room'));
    case 'stop_missing': {
      const below = ask.verb !== 'sell';
      const amount = ask.risk?.in === 'dollars' ? num.money(ask.risk.amount) : ask.risk ? `${num.exact(ask.risk.percent)}%` : '';
      const rows = refused.choices.flatMap(({ percent, price }) =>
        typed(world, null, `stop ${price}`, {
          label: t('Stop choice', { price: at(price) }),
          hint: t(below ? 'Below entry' : 'Above entry', { percent: String(percent) }),
        }),
      );
      return { ...alone(t('Where stop'), rows, t('Where stop more', { amount })), choose: rows.length > 0 };
    }
    case 'stop_side':
      return alone(t(refused.side === 'buy' ? 'Long stop side' : 'Short stop side', { price: at(refused.price) }), fixes);
    case 'target_side':
      return alone(t(refused.side === 'buy' ? 'Long target side' : 'Short target side', { price: at(refused.price) }), fixes);
    case 'waits_side':
      return alone(t(refused.side === 'buy' ? 'Buy waits side' : 'Sell waits side', { price: at(refused.price) }), fixes);
    case 'only_closes':
      return alone(t(refused.held === 'long' ? 'Only closes long' : 'Only closes short'));
    case 'too_close':
      return alone(t('Too close', { distance: at(refused.distance) }), fixes);
    case 'liquidation':
      return alone(t('Liquidation first', { price: at(refused.price) }), fixes);
    case 'smallest':
      return alone(t('Smallest size', { ...size, size: num.exact(refused.size) }), fixes);
    case 'largest':
      return account.hidden ? alone(t('Largest hidden')) : alone(t('Largest size', { ...size, size: num.exact(refused.size) }), fixes);
    case 'leverage_most':
      return alone(t('Most leverage', { market: market.symbol, times: String(refused.times) }), fixes);
    case 'off_step':
      return alone(t(refused.fix?.part === 'amount' ? 'Size step' : 'Price step', { step: num.exact(refused.step) }), fixes);
    default:
      return refused satisfies never;
  }
}

function fixRow(fix: Fix | null, ask: TradeAsk, world: AnswerWorld): AnswerRow[] {
  const { t, order } = world;
  if (!fix || !order) return [];
  const { part, text } = fix;
  const at = pricedIn(order.market);
  switch (part) {
    case 'stop':
      return typed(world, part, text, { label: t('Use stop', { price: at(text) }) });
    case 'target':
      return typed(world, part, text, { label: t('Use target', { price: at(text) }) });
    case 'limit':
      return typed(world, part, text, { label: t('Use limit', { price: at(text) }) });
    case 'risk':
      return typed(world, part, `$${text}`, { label: t('Use risk', { amount: num.money(text) }) });
    case 'leverage':
      return typed(world, part, `${text}x`, { label: t('Use leverage', { times: text }) });
    case 'amount':
      return ask.amount?.in === 'dollars'
        ? typed(world, part, `$${text}`, { label: t('Use amount', { amount: num.money(text) }) })
        : typed(world, part, text, { label: t('Use amount', { amount: `${num.exact(text)} ${order.market.baseAsset}` }) });
    default:
      return part satisfies never;
  }
}

function typed(world: AnswerWorld, part: Fix['part'] | null, value: string, words: { label: string; hint?: string }): AnswerRow[] {
  const { line: said, t } = world;
  if (!said) return [];
  const span = part && said.parts[part];
  if (part && !span) return [];
  const text = span ? said.text.slice(0, span.from) + value + said.text.slice(span.to) : appended(said.text, value);
  return [{ key: `fix:${value}`, hint: '', ...words, tag: '', icon: 'arrow', act: { do: 'type', text }, go: t('Use it') }];
}

const appended = (text: string, value: string) => {
  const [word = ''] = value.split(' ');
  const line = text.trimEnd();
  return line.toLowerCase().endsWith(` ${word}`) ? `${line.slice(0, -word.length)}${value}` : `${line} ${value}`;
};
