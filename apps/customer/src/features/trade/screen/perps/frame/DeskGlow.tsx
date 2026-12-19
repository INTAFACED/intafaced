import { direction } from '../../../../../data';
import { useUnverified } from '../../../venue/public-reads';
import { dayPnl, useAccountHistory } from '../DeskAccount';
import { useDeskView } from '../../futures/desk-view';

type Day = 'win' | 'loss' | 'stale';

const dayOf = (late: boolean, result: string | null): Day => (late ? 'stale' : direction(result) === 'up' ? 'win' : 'loss');

export function DeskGlow({ owner, late }: { owner: string | null; late: boolean }) {
  const { hideBalances } = useDeskView();
  const unverified = useUnverified();
  const day = useAccountHistory(unverified ? null : owner, 'day');
  const result = hideBalances ? null : dayPnl(day.data?.value.pnl ?? null);
  return (
    <>
      <div className="pd-aura" aria-hidden="true" data-day={dayOf(late, result)} />
      <div className="pd-aura pd-aura-over" aria-hidden="true" data-day={dayOf(late, result)} />
    </>
  );
}
