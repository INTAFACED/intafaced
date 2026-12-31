import type { ComponentProps } from 'react';
import type { Plug, Preview, Side } from '../../plug';
import { mul } from '../../base/dec';
import { NOT_YET } from '../../base/known';
import { useLive } from '../../base/use-live';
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
export function SpreadRows({ plug, market, history = false }: { plug: Plug; market?: string; history?: boolean }) {
  const now = useSpreads(plug);
  if (!('value' in now)) return now.is === 'unknown' && history ? <p>Spread orders unavailable.</p> : null;
  if (!now.value.length) return null;
  return <Rows rows={now.value} plug={plug} market={market} at={now.at} old={now.is === 'old'} history={history} />;
}
