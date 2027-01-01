/** A payday that got its yes, followed until it is there. It stands here after a reload too, and once the week it came from is off the plan. */
import { useState, type JSX } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { Move } from '../../../plug/money.ts';
import { Sign, useKnown, useOpen, usePlug } from '../../columns/kit.tsx';
import type { UnderWay } from './first.ts';
import { Row } from './row.tsx';

const TITLE: Partial<Record<Move['state'], string>> = {
  'needs you': 'Waiting for you',
  moving: 'On its way to Spending',
  asking: 'Being checked',
  arrived: 'In Spending now',
};
const INTO_WALLET: typeof TITLE = { ...TITLE, moving: 'On its way to your wallet', arrived: 'In your wallet now' };
const titleOf = (m: Move): string =>
  m.unread ? 'Being checked' : ((m.to.where === 'wallet' ? INTO_WALLET : TITLE)[m.state] ?? 'Not moved');
/**
 * This week's payday, when it got its yes: for every line that would otherwise ask for that yes again. Also once it's there, because the bank takes it off
 * the plan up to a minute later.
 */
export function useUnderWay(week: string | undefined): UnderWay | undefined {
  const m = useKnown(usePlug().money?.moves)?.find(
    (one) => one.payday !== undefined && one.payday === week && (one.endedAt === null || one.state === 'arrived'),
  );
  return m && { sum: m.arrives ?? m.amount, words: titleOf(m) };
}

/** What the exchange takes for the way into the own wallet. Null: it doesn't say. */
export function useWalletFee(): Dec | null {
  return useKnown(usePlug().money?.ways)?.find((w) => w.from === 'trading' && w.to === 'wallet' && w.asset === 'USDC')?.fee ?? null;
}
/** The paydays that are still open, and what ended while somebody looks. Null: the list can't be read. */
export function useFollowed(): readonly Move[] | null {
  const moves = useLive(usePlug().money?.moves ?? NOT_YET),
    [since] = useState(() => Date.now());
  if (moves.is !== 'known') return null;
  return moves.value.filter((m) => m.payday !== undefined && (m.endedAt === null || m.endedAt >= since || m.startedAt >= since));
}
export function OnItsWay({ of }: { of: readonly Move[] | null }): JSX.Element | null {
  const open = useOpen();
  if (!of?.length) return null;
  return (
    <>
      {of.map((m) => (
        <div key={m.id} className="pd-check pd-ready pd-way" role="status">
          <Row
            name={titleOf(m)}
            when={<Sign of={m.state === 'arrived' ? 'check' : 'in'} />}
            amount={m.arrives ?? m.amount}
            brief
            act={
              m.state === 'arrived' && m.to.where === 'wallet' ? (
                <button type="button" className="press" onClick={() => open('', { k: 'people' })}>
                  Pay
                </button>
              ) : (
                <button type="button" className="press quiet" onClick={() => open('', { k: 'move', id: m.id })}>
                  {m.state === 'needs you' ? 'Go on' : m.state === 'arrived' ? 'Receipt' : 'See every step'}
                </button>
              )
            }
          >
            {m.state === 'arrived' || (!m.problem && m.now.words === `${titleOf(m)}.`) ? null : <p>{m.problem ?? m.now.words}</p>}
          </Row>
        </div>
      ))}
    </>
  );
}
