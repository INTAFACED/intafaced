/** A share of the opposite trade always means a close. A share of free money can only open or add. */
import { useEffect, useState } from 'react';
import { cmp, div, mul, toStep } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, MarketId, Position, Side } from '../../plug.ts';
import { good, hour, usePlug } from './kit.tsx';

export const REDUCTIONS = [
  ['Quarter', '0.25'],
  ['Half', '0.5'],
  ['All of it', '1'],
] as const;

/** First take only whole lots within the amount. A rounded share must still produce those lots in judgeClose. */
function fraction(p: Position, amount: Dec, price: Dec, step: Dec): Dec | null {
  const size = toStep(div(amount, price, 'floor'), step, 'floor');
  if (cmp(size, '0') <= 0 || cmp(size, p.size) >= 0) return null;
  const share = div(size, p.size, 'ceil');
  return cmp(toStep(mul(p.size, share, 'half-up'), step, 'floor'), size) === 0 ? share : null;
}

export function useTradeAmount(
  market: MarketId,
  side: Side,
  initial: string,
  limit: Dec | null,
  step: Dec | undefined,
  risk?: Dec,
  picked: Dec | null = null,
  /** The amount counts coins instead of dollars. */
  coins = false,
) {
  const positions = useLive(usePlug().positions);
  const mine = 'value' in positions ? positions.value.find((x) => x.market === market) : null;
  const same = mine?.side === side ? mine : null;
  const against = mine && !same ? mine : null;
  const [text, set] = useState(risk === undefined ? initial : against ? '' : risk);
  const [share, pick] = useState<Dec | null>(against ? null : picked);
  const other = against?.side;
  const [was, remember] = useState(other);
  // Never reuse a dollar amount or button when it has changed meaning underneath the form.
  const changed = other !== was;
  useEffect(() => {
    if (changed) {
      pick(null);
      set('');
      remember(other);
    }
  }, [changed, other]);
  const amount = share ? null : good(text);
  const price = limit ?? against?.mark;
  const worth = against && price && cmp(price, '0') > 0 ? (limit ? mul(against.size, limit, 'floor') : against.value) : null;
  const previous = positions.is === 'old' ? `At ${hour(positions.at)} you had` : 'You have';
  // With no position read the normal preview must still be able to ask for the wallet.
  let part = against ? share : null;
  let blocked: string | null = null;
  if (changed) blocked = 'Checking your open trades.';
  else if (against && amount) {
    if (!worth || !price || cmp(worth, '0') <= 0 || !step || cmp(step, '0') <= 0) blocked = 'Checking the value of your trade.';
    else if (cmp(amount, coins ? against.size : worth) > 0) blocked = `To go ${side}, close your ${against.side} first.`;
    else {
      // Counted in coins, one of them costs one.
      part = cmp(amount, coins ? against.size : worth) === 0 ? '1' : fraction(against, amount, coins ? '1' : price, step);
      if (!part) blocked = 'Choose a share or enter an amount that covers a trading step.';
    }
  }
  return { same, against, text, set, amount, share, pick, worth, part, blocked, previous };
}
