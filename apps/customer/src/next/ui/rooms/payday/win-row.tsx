import type { JSX, ReactNode } from 'react';
import { round } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Deal } from '../../../plug/deal.ts';
import { Sign, cash, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { winPays, type WinPays } from './win-pays.ts';

export interface WinRow {
  readonly to: Page;
  readonly face: ReactNode;
  readonly name: ReactNode;
  readonly more: ReactNode;
}
type Draw = (row: WinRow, friday: ReactNode) => JSX.Element;
const Said = ({ of }: { of: string }): JSX.Element => <>{useCovered(of)}</>;

/** "Pay myself" beside a win that is closed: what it covers, and the review filled in. Each screen draws it with its own lines. */
export default function PayMyself({ of: d, draw }: { of: Deal; draw: Draw }): JSX.Element | null {
  const plug = usePlug(),
    trading = useLive(plug.spend?.trading ?? NOT_YET),
    spending = useLive(plug.spend?.now ?? NOT_YET),
    plan = useLive(plug.payPlan ?? NOT_YET),
    moves = useLive(plug.money?.moves ?? NOT_YET),
    way = useKnown(plug.money?.ways)?.find((w) => w.from === 'trading' && w.to === 'spending' && w.asset === 'USDC'),
    halted = useKnown(plug.person?.standing)?.is === 'frozen';
  if (plug.mode !== 'practice' || plug.borrowed || halted || !way) return null;
  const it: WinPays | null = winPays(d, { trading, spending, plan, moves, least: way.least }, Date.now());
  if (!it) return null;
  return draw(
    {
      to: { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: it.out, from: 'trading', to: 'spending' } },
      face: <Sign of="in" />,
      name: (
        <>
          Pay myself <Said of={cash(round(it.arrives, 2, 'floor'))} />
        </>
      ),
      more: <Said of={it.words} />,
    },
    it.friday ? <Said of={it.friday} /> : null,
  );
}
