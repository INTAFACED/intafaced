import { noBetter } from '../../../base/cents.ts';
import type { JSX, ReactNode } from 'react';
import {} from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Plug } from '../../../plug.ts';
import type { Deal } from '../../../plug/deal.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useLeft } from '../../columns/left.ts';
import type { Page } from '../../columns/trail.ts';
import { paydayTo } from '../../../base/payday-bills.ts';
import { winPays, type WinPays } from './win-pays.ts';
import './win-row.css';

type To = Extract<Page, { k: 'suremoney' }> & { draft: { do: 'move'; to: 'wallet' | 'spending' } };
/** What it does, the words on the button, and where that button leads. */
type Draw = (words: ReactNode, button: ReactNode, to: To) => JSX.Element;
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
/**
 * What a closed win still pays them, as this account stands now. Null: nothing, or something it needs isn't read. `anyWay`: the caller opens the move
 * to where the offer says. Without it an offer that goes to the wallet stays unsaid, because its amount and fee would be wrong for any other way.
 */
export function usePays(plug: Plug, anyWay = false): (of: Row['of']) => WinPays | null {
  const trading = useLive(plug.spend?.trading ?? NOT_YET),
    spending = useLive(plug.spend?.now ?? NOT_YET),
    plan = useLive(plug.payPlan ?? NOT_YET),
    moves = useLive(plug.money?.moves ?? NOT_YET),
    into = plan.is === 'known' ? paydayTo(plan.value) : null,
    way = useKnown(plug.money?.ways)?.find((w) => w.from === 'trading' && w.to === into && w.asset === 'USDC'),
    left = useLeft(plug),
    halted = useKnown(plug.person?.standing)?.is === 'frozen';
  if (plug.mode !== 'practice' || plug.borrowed || halted || !way || (into === 'wallet' && !anyWay)) return () => null;
  return (of) =>
    of.closedAt !== null && left.isWinLeft(of.closedAt)
      ? null
      : winPays(of, { trading, spending, plan, moves, least: way.least, fee: way.fee }, Date.now());
}
const ASKS = /^(?:pay me|pay myself(?: from my last (?:win|trade))?)$/i;
/** "Pay myself" typed in Search: the newest closed win that still pays. Null: other words, or there is none, and Search says what else it knows. */
export function useWinAsked(plug: Plug, text: string): { title: string; words: string; page: Page } | null {
  const asks = ASKS.test(text.trim()),
    pays = usePays(asks ? plug : SILENT, true),
    trades = useKnown(asks ? (plug.money?.trades ?? plug.trades) : undefined) ?? [],
    of = trades.slice(0, 50).flatMap((t) => pays({ is: 'closed', net: t.result, closedAt: t.closedAt }) ?? [])[0],
    title = useCovered(of ? `Pay myself ${arrives(of)}` : ''),
    words = useCovered(of ? [of.words, of.friday].filter(Boolean).join('. ') + (of.friday ? '' : '.') : '');
  return of ? { title, words, page: reviewOf(of) } : null;
}
const SILENT = {} as Plug;
const reviewOf = (it: WinPays): To => ({
  k: 'suremoney',
  draft: { do: 'move', asset: 'USDC', amount: it.out, from: 'trading', to: it.to },
});
/** The same on the desk, which has no house around it. */
export function PayRow({ plug, of, draw, or = null }: Row & { plug: Plug }): ReactNode {
  const it = usePays(plug, true)(of),
    left = useLeft(plug);
  if (!it) return or;
  if (it.to === 'wallet')
    return draw(
      <>
        <Said of={it.words + '.'} />{' '}
        <button type="button" className="pay-not" onClick={() => left.leaveWin(of.closedAt!)}>
          Not now
        </button>
      </>,
      <>
        Pay with <Said of={arrives(it)} />
      </>,
      reviewOf(it),
    );
  return draw(
    <Said of={it.friday ? it.words + '. ' + it.friday : it.words + '.'} />,
    <>
      Pay myself <Said of={arrives(it)} />
    </>,
    reviewOf(it),
  );
}
