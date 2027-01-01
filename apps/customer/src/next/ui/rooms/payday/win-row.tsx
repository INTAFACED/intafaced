import { noBetter } from '../../../base/cents.ts';
import type { JSX, ReactNode } from 'react';
import {} from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Plug } from '../../../plug.ts';
import type { Deal } from '../../../plug/deal.ts';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { winPays, type WinPays } from './win-pays.ts';
import './win-row.css';

/** What it does, the words on the button, and where that button leads. */
type Draw = (
  words: ReactNode,
  button: ReactNode,
  to: Extract<Page, { k: 'suremoney' }> & { draft: { do: 'move'; to: 'spending' } },
) => JSX.Element;
interface Row {
  of: Pick<Deal, 'is' | 'net' | 'closedAt'>;
  draw: Draw;
  /** What stands there while this win pays nothing. */
  or?: ReactNode;
}
const Said = ({ of }: { of: string }): JSX.Element => <>{useCovered(of)}</>;

/** "Pay myself" beside a win that is closed: what it covers, and the review filled in. Each screen draws it with its own button. */
export default function PayMyself(row: Row): JSX.Element | null {
  return <PayRow plug={usePlug()} {...row} />;
}
/** What they get, told to the cent below. */
export const arrives = (it: WinPays): string => cash(noBetter(it.arrives));
/** What a closed win still pays them, as this account stands now. Null: nothing, or something it needs isn't read. */
export function usePays(plug: Plug): (of: Row['of']) => WinPays | null {
  const trading = useLive(plug.spend?.trading ?? NOT_YET),
    spending = useLive(plug.spend?.now ?? NOT_YET),
    plan = useLive(plug.payPlan ?? NOT_YET),
    moves = useLive(plug.money?.moves ?? NOT_YET),
    way = useKnown(plug.money?.ways)?.find((w) => w.from === 'trading' && w.to === 'spending' && w.asset === 'USDC'),
    halted = useKnown(plug.person?.standing)?.is === 'frozen';
  if (plug.mode !== 'practice' || plug.borrowed || halted || !way) return () => null;
  return (of) => winPays(of, { trading, spending, plan, moves, least: way.least }, Date.now());
}
/** The same on the desk, which has no house around it. */
export function PayRow({ plug, of, draw, or = null }: Row & { plug: Plug }): ReactNode {
  const it = usePays(plug)(of);
  if (!it) return or;
  return draw(
    <Said of={it.friday ? it.words + '. ' + it.friday : it.words + '.'} />,
    <>
      Pay myself <Said of={arrives(it)} />
    </>,
    { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: it.out, from: 'trading', to: 'spending' } },
  );
}
