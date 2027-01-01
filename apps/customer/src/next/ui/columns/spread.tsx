import type { ComponentProps } from 'react';
import type { Known, OverTime, Plug, Preview, Side } from '../../plug';
import { mul } from '../../base/dec';
import { NOT_YET, still } from '../../base/known';
import { useLive, usePart } from '../../base/use-live';
import { FIRST_SPREAD } from '../../base/spread';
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
export function SpreadField(props: ComponentProps<View['SpreadField']>) {
  return (
    <div className="spreadField">
      <label>
        <input type="checkbox" checked={!!props.value} onChange={(e) => props.change(e.target.checked ? FIRST_SPREAD : null)} />
        Spread over time
      </label>
      {props.value && <Settings {...props} />}
    </div>
  );
}
const Rows = later<ComponentProps<View['Rows']>>(() => screen().then((m) => m.Rows));

export function useSpreads(plug: Plug) {
  const available = plug.mode === 'practice' && plug.replayAt === undefined && !plug.borrowed ? plug.spreads : undefined;
  return useLive(available?.orders ?? NOT_YET);
}
const NOTHING_RUNS = still<readonly OverTime[]>({ is: 'known', value: [], at: 0 });
/**
 * What the exchange itself works off over time, where this screen shows the person's own account as it is now. Unknown is only said where the other
 * orders were read: without those, the list around it says already that it can't be read.
 */
export function useOverTime(plug: Plug): Known<readonly OverTime[]> {
  const here = plug.replayAt === undefined && !plug.borrowed ? plug.overTime : undefined;
  const now = useLive(here ?? NOTHING_RUNS);
  const others = usePart(plug.orders, () => true);
  return now.is === 'unknown' && !('value' in others) ? { is: 'loading' } : now;
}
const Timed = later<ComponentProps<typeof import('../../base/OverTime').OverTimeRows>>(() =>
  import('../../base/OverTime').then((m) => m.OverTimeRows),
);
function TimedRows({ plug, markets }: { plug: Plug; markets?: readonly string[] | undefined }) {
  const now = useOverTime(plug);
  return ('value' in now ? now.value.length > 0 : now.is === 'unknown' && !markets) ? <Timed now={now} markets={markets} /> : null;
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
