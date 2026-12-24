import { WAIT_FRAMES, WAIT_SENTENCE_LONGEST, type WaitFrame, type WaitPlan } from '@intafaced/contracts/alert-wait';
import { num } from '../data/figures';
import { isWholeTrade, type DeskAsk } from '../shared/desk-ask';
import { parseAmount } from '../shared/money';
import type { AnswerCopy } from './search-answer-copy';
import {
  stopElsewhere,
  stopsElsewhere,
  watchedPrice,
  type ActAsk,
  type Answer,
  type AnswerMarket,
  type AnswerRow,
  type AnswerWorld,
} from './search-answers';
import type { WaitAsk } from './search-ask';

const SAID_FRAME: Readonly<Record<WaitFrame, string>> = { '1h': 'the hour', '4h': '4 hours', '1d': 'the day' };
const EXAMPLE_ACT = 'close half';
const MOVE_STOP = 'move my stop to ';

const stopsInTheWay = (coin: string, { markets, account }: AnswerWorld) =>
  (account.positions ?? [])
    .filter((p) => markets.some((one) => one.perp && one.symbol === p.symbol && one.coin.toLowerCase() === coin.toLowerCase()))
    .flatMap((p) => stopsElsewhere(p, account));

const tryRow = (text: string, t: AnswerCopy): AnswerRow => ({
  key: `try:${text}`,
  label: text.trimEnd(),
  hint: '',
  tag: t('Try'),
  icon: 'arrow',
  act: { do: 'type', text },
});

/** Sentences that finish what was typed. What is already there stays; a missing price is left to be typed. */
export function waitExamples(ask: WaitAsk, world: AnswerWorld): AnswerRow[] {
  const { top, t } = world;
  const coin = (ask.coin ?? top[0] ?? 'BTC').toLowerCase();
  const closes = ask.closes || ask.crosses === null;
  const rest = ask.act && !ask.unread.length ? ask.rest : EXAMPLE_ACT;
  const upTo = (crosses: 'above' | 'below') => `if ${coin} ${closes ? `closes ${SAID_FRAME[ask.frame ?? '1h']}` : 'is'} ${crosses} `;
  if (ask.price === null) return [tryRow(upTo(ask.crosses ?? 'below'), t)];
  const at = (crosses: 'above' | 'below', act: string) => tryRow(`${upTo(crosses)}${ask.price}, ${act}`, t);
  if (ask.closes && ask.crosses === null) return [at('below', rest), at('above', rest)];
  if (ask.act === null && !ask.unread.length)
    return [EXAMPLE_ACT, ...(stopsInTheWay(coin, world).length ? [] : [MOVE_STOP]), `buy ${coin} $50`].map((act) =>
      at(ask.crosses ?? 'below', act),
    );
  return [at(ask.crosses ?? 'below', rest)];
}

function planOf(ask: DeskAsk): WaitPlan | null {
  if (ask.kind === 'close' && ask.side && ask.percent !== undefined)
    return { do: 'close', symbol: ask.symbol, side: ask.side, percent: ask.percent };
  if (ask.kind === 'stop' && ask.price) return { do: 'stop', symbol: ask.symbol, side: ask.side, price: ask.price };
  if (ask.kind !== 'order' || isWholeTrade(ask)) return null;
  const { symbol, side, size, value, price } = ask;
  const order = { do: 'order' as const, symbol, side, ...(price ? { price } : {}) };
  return size ? { ...order, size } : value ? { ...order, value } : null;
}

/** An order that waits is read by the same code as the order itself, in the world as it would be then. */
export function waits(ask: WaitAsk, world: AnswerWorld, answerNow: (ask: ActAsk, world: AnswerWorld) => Answer): Answer {
  const { t, markets, account, typed } = world;
  const none = (note: string, rows: AnswerRow[] = []): Answer => ({ rows, note, choose: false });
  const halfTyped = (note: string) => none(note, waitExamples(ask, world));
  const coin = ask.coin ?? world.here;
  if (coin === null) return halfTyped(t('Which coin'));
  const { price, act } = ask;
  if (price === null) return halfTyped(t('Wait needs price'));
  const market = markets.find((one) => one.coin === coin && one.perp);
  if (!market) return none(t('Wait only futures', { coin: markets.find((one) => one.coin === coin)?.coinName ?? coin }));
  const last = ask.closes ? market.last : watchedPrice(market);
  const far = last === null ? null : parseAmount(price) - parseAmount(last);
  const crosses = ask.crosses ?? (ask.closes || far === null || far === 0n ? null : far > 0n ? 'above' : 'below');
  if (crosses === null && ask.closes) return halfTyped(t('Wait needs side'));
  const already = last !== null && (far === 0n || (crosses !== null && (crosses === 'above') !== far! > 0n));
  if (!ask.closes && already) return none(t('Wait already', { coin: market.coinName, price: num.price(last!) }));
  if (crosses === null) return none(t('Wait no price', { coin: market.coinName }));
  if (act === null) return halfTyped(t('Wait needs act'));
  if (act.verb === 'stop' && act.price === null) {
    const inTheWay = stopsInTheWay(act.coin ?? coin, world);
    return inTheWay.length
      ? none(stopElsewhere(inTheWay, t))
      : none(t('Wait needs price'), waitExamples({ ...ask, rest: MOVE_STOP }, world));
  }
  if (!world.signedIn) return none(t('Wait sign in'));

  /** "All" and "everything" are more than the coin on the screen, so that one is not taken for them. */
  const everyPosition =
    act.coin === null &&
    ((/\b(?:all|everything)\b/.test(ask.rest) && (act.verb === 'close' || act.verb === 'sell')) ||
      (/\bpositions\b/.test(ask.rest) && act.verb === 'close'));
  const inner = answerNow(
    {
      ...act,
      coin: act.coin ?? (everyPosition ? null : coin),
      ...('venue' in act && act.venue === 'any' ? { venue: 'futures' } : {}),
    } as ActAsk,
    {
      ...world,
      waitsFor: price,
      spotForm: false,
      markets: markets.map((one) => (one.symbol === market.symbol ? { ...one, last: price } : one)),
      account: {
        ...account,
        spotFree: null,
        positions: account.positions?.map((one) => (one.symbol === market.symbol ? { ...one, markPrice: price } : one)) ?? null,
      },
    },
  );
  const plans = inner.rows.flatMap((row) => {
    const plan = row.act.do === 'desk' ? planOf(row.act.ask) : null;
    return plan ? [{ row, plan }] : [];
  });
  if (!plans.length)
    return none(act.verb === 'buy' || act.verb === 'sell' ? (inner.note ?? t('Say how much')) : (inner.note ?? t('Wait needs act')));
  const frames: readonly (WaitFrame | null)[] = !ask.closes ? [null] : ask.frame ? [ask.frame] : WAIT_FRAMES;
  const rows = frames.flatMap((frame) =>
    plans.map(({ row, plan }): AnswerRow => {
      const held =
        plan.do === 'order' ? null : (account.positions?.find((one) => one.symbol === plan.symbol && one.side === plan.side)?.size ?? null);
      return {
        key: `wait:${frame ?? 'price'}:${row.key}`,
        label: t('When then', { when: whenWords({ market, crosses, price, frame }, t), order: row.label }),
        hint: '',
        tag: t('Waits'),
        icon: 'clock',
        act: {
          do: 'wait',
          wait: {
            symbol: market.symbol,
            direction: crosses,
            targetPrice: price,
            wait: { sentence: typed.slice(0, WAIT_SENTENCE_LONGEST).trim(), frame, plan, owner: account.owner, held },
          },
        },
      };
    }),
  );
  const now = last === null ? [] : [t('Price now', { coin: market.coinName, price: num.price(last) })];
  const asks = rows.length > 1 || inner.choose;
  const note = frames.length > 1 ? t('Wait which candle') : asks ? (inner.note ?? t('Which order')) : [...now, t('Wait says')].join(' ');
  return { rows, note, choose: asks };
}

function whenWords(
  { market, crosses, price, frame }: { market: AnswerMarket; crosses: 'above' | 'below'; price: string; frame: WaitFrame | null },
  t: AnswerCopy,
): string {
  const words = { coin: market.coinName, price: num.price(price) };
  if (frame === null) return t(crosses === 'above' ? 'When rises' : 'When falls', words);
  const candle = t(frame === '1h' ? 'an hour' : frame === '4h' ? '4 hours' : 'a day');
  return t(crosses === 'above' ? 'When closes above' : 'When closes below', { ...words, candle });
}
