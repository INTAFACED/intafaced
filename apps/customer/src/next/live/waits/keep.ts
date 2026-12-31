/** What the service is asked to keep of an order that waits, or why not. Only a line that somebody types needs this, so it comes with its reader. */
import { WAIT_FRAMES, WAIT_SENTENCE_LONGEST, type WaitDraft, type WaitFrame, type WaitPlan } from '@intafaced/contracts/alert-wait';
import { dec, times, ZERO } from '../../../data/decimal';
import type { Draft, Market, MarketId, Refused } from '../../plug';
import type { Away, WaitAsk } from '../../plug/waits';
import { no, type Held } from './plan';

const HUNDRED = dec('100')!;
const ONE = dec('1')!;

const only = (words: string) => no('plan', words);
const isFrame = (step: string): step is WaitFrame => (WAIT_FRAMES as readonly string[]).includes(step);

function planOf(draft: Draft, held: Held | null, away: Away): WaitPlan | Refused {
  switch (draft.do) {
    case 'close': {
      if (!held) return no('gone', 'You have no position there to close.');
      if (draft.stopTo !== undefined || draft.targetTo !== undefined)
        return only('A waiting order does one thing. Let the close wait, and move the stop on its own.');
      if (draft.kind !== 'market') return only('A close that waits goes at the market. Leave out its price.');
      if (draft.orders === 'cancel' || draft.slip !== undefined) return only('A close that waits says how much, and nothing more.');
      const share = dec(draft.share);
      const percent = share === null ? null : times(share, HUNDRED);
      if (percent === null || percent <= ZERO || percent > HUNDRED || percent % ONE !== ZERO)
        return only('A close that waits takes a whole number of percent, for example 50%.');
      return { do: 'close', symbol: draft.market, side: held.side, percent: Number(percent / ONE) };
    }
    case 'protect':
      if (!held) return no('gone', 'You have no position there to protect.');
      if (draft.target !== 'keep' || draft.targets || draft.stop === 'none' || draft.stop === 'keep')
        return only('For a position only a stop at a price can wait.');
      if (draft.trail) return only('A stop that follows the price can’t wait here. Name its price.');
      if (draft.stop === 'entry') return only('Name the price of the stop. “Entry” can’t wait here.');
      return { do: 'stop', symbol: draft.market, side: held.side, price: draft.stop };
    case 'open': {
      if (draft.leverage !== undefined) return only('It goes out at the leverage this market has then. Leave the leverage out.');
      if (draft.targets) return only('A trade that waits takes one target. Set the others once it is open.');
      if (draft.trail) return only('A trade that waits takes a stop at a price. One that follows is set once it is open.');
      if (draft.when !== undefined || (draft.lasts ?? 'rests') !== 'rests' || draft.closesOnly || draft.slip !== undefined)
        return only('A trade that waits takes a size, a price, a stop and a target, and nothing more.');
      const { size, stop, target } = draft;
      const order = {
        do: 'order' as const,
        symbol: draft.market,
        side: draft.side === 'long' ? ('buy' as const) : ('sell' as const),
        ...(draft.kind === 'limit' && draft.price ? { price: draft.price } : {}),
        ...(target === 'none' ? {} : away.target ? { targetAway: away.target } : { target }),
      };
      const guard = stop === 'none' ? {} : away.stop ? { stopAway: away.stop } : { stop };
      if (size.in === 'risk' && size.atReach !== undefined) return only('Choose a size for a waiting order.');
      if (size.in === 'risk') return stop === 'none' ? only('A size from a risk needs a stop.') : { ...order, risk: size.amount, ...guard };
      if (size.in === 'free') return only('Say the size in dollars, in coins or as a risk.');
      return { ...order, ...guard, ...(size.in === 'quote' ? { value: size.amount } : { size: size.amount }) };
    }
    default:
      return only('Only a close, a stop or a new trade can wait.');
  }
}

export interface Around {
  readonly owner: string | null;
  readonly market: (id: MarketId) => Market | null;
  /** Null: the positions aren't read, and then nothing about one is written down. */
  readonly positions: readonly Held[] | null;
}

/** What the service is asked to keep, or why not. */
export function toKeep(ask: WaitAsk, { owner, market, positions }: Around): WaitDraft | Refused {
  const { draft, when } = ask;
  if (!owner) return no('wallet', 'Connect the wallet you trade with first.');
  if (when.is !== 'watch' && (dec(when.price) ?? ZERO) <= ZERO) return no('price', 'That isn’t a price.');
  if (when.is === 'close' && !isFrame(when.step)) return no('candle', 'It can wait for a candle of 1 hour, 4 hours or a day.');
  if (!draft) return no('tell', 'Only an order can wait here. A message without an order can’t be set from here.');
  const about = 'market' in draft && draft.market ? draft.market : null;
  for (const id of [ask.market, ...(about ? [about] : [])]) {
    const one = market(id);
    if (!one) return no('market', 'This market isn’t here.');
    if (one.kind !== 'perp') return no('market', 'Only futures can be waited on so far.');
  }
  const ofOne = draft.do === 'close' || draft.do === 'protect';
  if (ofOne && positions === null) return no('account', 'Your positions are still being read. Try again in a moment.');
  const held = (ofOne && positions?.find((one) => one.market === about)) || null;
  const plan = planOf(draft, held, (when.is === 'watch' && ask.away) || {});
  if ('refused' in plan) return plan;
  const sentence = ask.line.trim();
  if (!sentence || sentence.length > WAIT_SENTENCE_LONGEST) return no('line', 'That line is too long to keep. Write it shorter.');
  return {
    sentence,
    frame: when.is === 'close' && isFrame(when.step) ? when.step : null,
    plan,
    owner: owner.toLowerCase(),
    held: held?.size ?? null,
  };
}
