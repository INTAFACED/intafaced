import { TriangleAlert } from 'lucide-react';
import { dec, str } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { useBalance } from './desk-view';
import type { AfterFill, StopCover } from './stop-cover';
import { stopCoverCopy } from './stop-cover-copy';

const NOTHING = '0';

export function useCoverWords(base: string): (cover: StopCover | 'checking') => string {
  const { t } = stopCoverCopy.useCopy();
  const shown = useBalance();
  return (cover) => {
    if (cover === 'checking') return t('Cover checking');
    if (cover.kind === 'unknown') return t('Cover unread');
    if (cover.kind === 'flat') return t('Cover flat');
    const said = { of: shown(displayAmount(cover.holds)), base };
    if (cover.bare === NOTHING) return t('Cover whole', { ...said, count: cover.stops });
    if (cover.covers === NOTHING) return t('Cover none', said);
    return t('Cover part', { ...said, covers: shown(displayAmount(cover.covers)), count: cover.stops });
  };
}

export function AfterFillRows({ after, stop, base }: { after: AfterFill; stop: string | null; base: string }) {
  const { t } = stopCoverCopy.useCopy();
  const shown = useBalance();
  const amount = (size: string | null) => (size === null ? t('Unknown') : t('Amount', { size: shown(displayAmount(size)), base }));
  const row = (line: string, name: string, value: string, short = false) => (
    <div className="sm-after">
      <dt>{name}</dt>
      <dd className="lt-num" data-line={line} data-short={short || undefined}>
        <span>
          {short ? <TriangleAlert size={12} aria-hidden="true" /> : null}
          {value}
        </span>
      </dd>
    </div>
  );
  if (after.kind === 'flat') return row('after-fill', t('After fill'), t('Held none'));
  if (after.kind === 'unknown')
    return (
      <>
        {row('after-fill', t('After fill'), t('Unknown'))}
        {row('without-stop', t('Without a stop'), t('Unknown'))}
      </>
    );
  const { side, holds, already, fresh, bare } = after;
  return (
    <>
      {row('after-fill', t('After fill'), t(`Held ${side}`, { size: shown(displayAmount(holds)), base }))}
      {already === NOTHING ? null : row('stops-already', t('Stops already'), amount(already))}
      {fresh === null || stop === null
        ? null
        : row('new-stop', t('New stop'), t('New stop value', { size: displayAmount(fresh), base, price: displayAmount(stop) }))}
      {row('without-stop', t('Without a stop'), amount(bare), bare !== null && bare !== NOTHING)}
    </>
  );
}

export function ThisOrderOnly({ after, base }: { after: AfterFill; base: string }) {
  const { t } = stopCoverCopy.useCopy();
  const shown = useBalance();
  const known = after.kind === 'held' && after.bare !== null ? after : null;
  const covers = known && str(dec(known.holds)! - dec(known.bare)!);
  return (
    <span className="lt-kv-note" data-line="this-order">
      {known && covers
        ? t('This order', { covers: shown(displayAmount(covers)), of: shown(displayAmount(known.holds)), base })
        : t('This order unread')}
    </span>
  );
}
