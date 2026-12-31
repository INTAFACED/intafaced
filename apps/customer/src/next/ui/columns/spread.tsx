import type { ComponentProps } from 'react';
import type { Plug } from '../../plug';
import { NOT_YET } from '../../base/known';
import { useLive } from '../../base/use-live';
import { FIRST_SPREAD, workingSpread } from '../../base/spread';
import { later } from './later';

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
const Line = later<ComponentProps<View['Line']>>(() => screen().then((m) => m.Line));

export function useSpreads(plug: Plug) {
  const available = plug.mode === 'practice' && plug.replayAt === undefined && !plug.borrowed ? plug.spreads : undefined;
  return useLive(available?.orders ?? NOT_YET);
}
export function SpreadRows({ plug, market, history = false }: { plug: Plug; market?: string; history?: boolean }) {
  const now = useSpreads(plug);
  if (!('value' in now)) return now.is === 'unknown' && history ? <p>Spread orders unavailable.</p> : null;
  const list = now.value.filter(
    (row) =>
      (history ||
        workingSpread(row) ||
        ((row.stopEnded || row.status === 'failed') && row.endedAt && now.at - Date.parse(row.endedAt) < 180000)) &&
      (!market || market === row.symbol),
  );
  if (!list.length) return null;
  return (
    <div className="spreadRows">
      {list.map((row) => (
        <Line key={row.id} plug={plug} row={row} at={now.at} old={now.is === 'old'} history={history} />
      ))}
    </div>
  );
}
