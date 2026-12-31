import type { ComponentProps } from 'react';
import type { Plug } from '../../plug';
import { NOT_YET } from '../../base/known';
import { useLive } from '../../base/use-live';
import { workingSpread } from '../../base/spread';
import { later } from './later';

type View = typeof import('../../base/SpreadOrder');
const screen = () => import('../../base/SpreadOrder');
export const SpreadField = later<ComponentProps<View['SpreadField']>>(() => screen().then((m) => m.SpreadField));
const Line = later<ComponentProps<View['Line']>>(() => screen().then((m) => m.Line));

export function useSpreads(plug: Plug) {
  const available = plug.mode === 'practice' && plug.replayAt === undefined && !plug.borrowed ? plug.spreads : undefined;
  return useLive(available?.orders ?? NOT_YET);
}
export function SpreadRows({ plug, market, history = false }: { plug: Plug; market?: string; history?: boolean }) {
  const now = useSpreads(plug);
  if (!('value' in now)) return now.is === 'unknown' && history ? <p>Spread orders unavailable.</p> : null;
  const list = now.value.filter((row) => (history || workingSpread(row)) && (!market || market === row.symbol));
  if (!list.length) return null;
  return (
    <div className="spreadRows">
      {list.map((row) => (
        <Line key={row.id} plug={plug} row={row} at={now.at} old={now.is === 'old'} history={history} />
      ))}
    </div>
  );
}
