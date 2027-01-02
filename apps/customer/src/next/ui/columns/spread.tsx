import { useRef, type ComponentProps } from 'react';
import type { Dec, Known, OverTime, Plug, Preview, Side } from '../../plug';
import { noLess, usd } from '../../base/cents';
import { cmp, mul } from '../../base/dec';
import { NOT_YET, still } from '../../base/known';
import { useLive, usePart } from '../../base/use-live';
import { FIRST_SPREAD, ownSpreads, ownTwaps } from '../../base/spread';
import { later } from './later';
// With the checkbox, not with the settings behind it: before the tick its words stood against the box.
import '../../base/spread-field.css';

// Back out the dollar budget from the preview's whole lots. Buys are sized at their
// maximum price, sells at the bid used for the preview value. Never reuse the loss as dollars.
export function spreadBudget(side: Side, v: Preview | null | undefined) {
  if (!v?.size) return '';
  return side === 'long' ? (v.worst ? mul(v.size, v.worst, 'ceil') : '') : (v.value ?? '');
}

type View = typeof import('../../base/SpreadOrder');
const screen = () => import('../../base/SpreadOrder');
const Settings = later<ComponentProps<View['SpreadField']>>(() => screen().then((m) => m.SpreadField));
/**
 * The moment for it: this order at the market pays more beyond the best price than it pays in fees, and a dollar at least. Once it was said of an order it
 * stays until that falls to half the fee, so nothing in the form comes and goes with every change of the book. Null: it doesn't, or the book doesn't say.
 */
export function useSlips(v: Pick<Preview, 'slippage' | 'fee'> | null | undefined): Dec | null {
  const said = useRef(false),
    { slippage = null, fee = null } = v ?? {};
  said.current =
    slippage !== null && fee !== null && cmp(slippage, '1') >= 0 && cmp(said.current ? mul(slippage, '2', 'floor') : slippage, fee) > 0;
  return said.current ? slippage : null;
}
/** `slips`: what the whole order at once would pay beyond the best price, where that is what this is for (`useSlips`). */
export function SpreadField({ slips = null, ...props }: ComponentProps<View['SpreadField']> & { slips?: Dec | null }) {
  return (
    <div className="spreadField">
      <label>
        <input type="checkbox" checked={!!props.value} onChange={(e) => props.change(e.target.checked ? FIRST_SPREAD : null)} />
        Spread over time
      </label>
      {!props.value && slips !== null && <span data-own>Est. slippage {usd(noLess(slips))}</span>}
      {props.value && <Settings {...props} />}
    </div>
  );
}
const Rows = later<ComponentProps<View['Rows']>>(() => screen().then((m) => m.Rows));

export function useSpreads(plug: Plug) {
  return useLive(ownSpreads(plug) ?? NOT_YET);
}
const NOTHING_RUNS = still<readonly OverTime[]>({ is: 'known', value: [], at: 0 });
/**
 * What the exchange itself works off over time, where this screen shows the person's own account as it is now. Unknown is only said where the other
 * orders were read: without those, the list around it says already that it can't be read.
 */
export function useOverTime(plug: Plug): Known<readonly OverTime[]> {
  const now = useLive(ownTwaps(plug) ?? NOTHING_RUNS);
  const others = usePart(plug.orders, () => true);
  return now.is === 'unknown' && !('value' in others) ? { is: 'loading' } : now;
}
const Timed = later<ComponentProps<typeof import('../../base/OverTime').OverTimeRows>>(() =>
  import('../../base/OverTime').then((m) => m.OverTimeRows),
);
/** They hold the press that stops one, so they are here before it (`base/way-out.ts`). */
export const timedHere = (): Promise<unknown> => Timed.prefetch();
function TimedRows({ plug, markets }: { plug: Plug; markets?: readonly string[] | undefined }) {
  const now = useOverTime(plug);
  return ('value' in now && now.value.length > 0) || (!markets && (now.is === 'unknown' || now.is === 'old')) ? (
    <Timed now={now} markets={markets} />
  ) : null;
}
/** Every order that is worked off over time, ours and the exchange's. `markets`: only of these, and then a list that wasn't read isn't spoken of. */
export function SpreadRows({ plug, markets, history = false }: { plug: Plug; markets?: readonly string[]; history?: boolean }) {
  const now = useSpreads(plug);
  return (
    <>
      {'value' in now ? (
        now.value.length ? (
          <Rows rows={now.value} plug={plug} markets={markets} at={now.at} old={now.is === 'old'} history={history} />
        ) : null
      ) : now.is === 'unknown' && history ? (
        <p>Spread orders unavailable.</p>
      ) : null}
      {!history && <TimedRows plug={plug} markets={markets} />}
    </>
  );
}
