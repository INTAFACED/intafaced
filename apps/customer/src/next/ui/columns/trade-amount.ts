/** A share of the opposite trade always means a close. A share of free money can only open or add. */
import { useEffect, useState } from 'react';
import { cmp, div, mul, toStep } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, MarketId, Position, Side } from '../../plug.ts';
import { good, usePlug } from './kit.tsx';

export const REDUCTIONS = [
  ['Quarter', '0.25'],
  ['Half', '0.5'],
  ['All of it', '1'],
] as const;

/** The engine multiplies the share by the size, then rounds down to a lot. Keep exact lots (including thirds)
 * without rounding a typed amount up to another lot or the entire position. */
function fraction(p: Position, amount: Dec, worth: Dec, step: Dec): Dec {
  if (cmp(amount, worth) === 0) return '1';
  const up = div(amount, worth, 'ceil');
  const size = toStep(mul(p.size, up, 'half-up'), step, 'floor');
  return cmp(mul(size, worth, 'ceil'), mul(amount, p.size, 'floor')) > 0 ? div(amount, worth, 'floor') : up;
}

export function useTradeAmount(market: MarketId, side: Side, initial: string, limit: Dec | null, step: Dec | undefined) {
  const positions = useLive(usePlug().positions);
  const mine = positions.is === 'known' ? positions.value.find((x) => x.market === market) : null;
  const same = mine?.side === side ? mine : null;
  const against = mine && !same ? mine : null;
  const [text, set] = useState(initial);
  const [share, pick] = useState<Dec | null>(null);
  const other = against?.side;
  const [was, remember] = useState(other);
  // Never reuse a dollar amount or button when it has changed meaning underneath the form.
  const changed = positions.is === 'known' && other !== was;
  useEffect(() => {
    if (changed) {
      pick(null);
      set('');
      remember(other);
    }
  }, [changed, other]);
  const amount = share ? null : good(text);
  const worth = against ? (limit ? mul(against.size, limit, 'floor') : against.value) : null;
  const blocked =
    positions.is !== 'known' || changed
      ? 'Checking your open trades.'
      : !against
        ? null
        : !worth || cmp(worth, '0') <= 0 || !step
          ? 'Checking the value of your trade.'
          : amount && cmp(amount, worth) > 0
            ? `To go ${side}, close your ${against.side} first.`
            : null;
  const part = !blocked && against && worth && step ? (share ?? (amount ? fraction(against, amount, worth, step) : null)) : null;
  return { same, against, text, set, amount, share, pick, worth, part, blocked };
}
