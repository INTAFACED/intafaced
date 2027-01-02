/** Somebody paid for more people than themselves. Where they read what they paid, one press opens "Split a bill" with the sum and the shop in it. */
import type { JSX } from 'react';
import { cmp } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import { useSpeech } from '../../speech/speech.ts';
import { useOpen, usePlug } from '../columns/kit.tsx';

/** A cent for each of two. */
const LEAST = '0.02';
/** What of a move can be split: it paid a shop or a bill, it is there, and none of it came back. */
export const splitOf = (
  m: Pick<Move, 'kind' | 'state' | 'paid' | 'returned' | 'asset' | 'amount' | 'to'>,
): { amount: Dec; name: string } | null =>
  m.kind === 'send' && m.state === 'arrived' && (m.paid === 'card' || m.paid === 'bill') && !m.returned && m.asset === 'USDC'
    ? { amount: m.amount, name: ('name' in m.to && m.to.name) || '' }
    : null;
/** It opens a form and sends nothing: who is in it, each share and the yes are asked there. */
export function SplitIt({ of, className }: { of: { amount: Dec; name: string } | null; className: string }): JSX.Element | null {
  const { pay } = usePlug(),
    open = useOpen(),
    { say } = useSpeech();
  if (!pay || !of || cmp(of.amount, LEAST) < 0) return null;
  return (
    <button
      type="button"
      className={className}
      onClick={() => open('', { k: 'pay', way: 'split', amount: of.amount, ...(of.name ? { note: of.name } : {}) })}
    >
      {say('Split it')}
    </button>
  );
}
