import { Button } from '@intafaced/ui/lit';
import { useSession } from '../../../session';
import { ReadProblem } from '../../venue/VenueKit';
import type { VenueUp } from '../../venue-api';
import { clockTime, dayHeading, utcMonth } from '../../../../shared/time';
import { useBalance } from '../futures/desk-view';
import { historyCopy } from '../futures/history-copy';
import type { ClosedTrade } from '../futures/venue-history-logic';
import { closedOn, resultOfTrades } from './how-traded';
import { resultText } from './HowTraded';
import { useMonthTraded, type MonthAsked } from './month-traded';
import { pnlCopy } from './pnl-copy';
import { TradeRows, useJournalTrades } from './TradeRows';
import { tradedCopy } from './traded-copy';

const afterFeesOf = (trade: ClosedTrade) => trade.afterFees;
const inUtc = (iso: string) => clockTime(iso, 'UTC');
const focusOn = (key: HTMLButtonElement | null) => key?.focus();

export function DayTrades({
  status,
  owner,
  asset,
  perps,
  day,
  back,
  onBack,
  takesFocus = false,
}: Omit<MonthAsked, 'month'> & {
  status: VenueUp;
  day: string;
  back: 'Show all' | 'Back to calendar';
  onBack: () => void;
  takesFocus?: boolean;
}) {
  const { t } = tradedCopy.useCopy();
  const p = pnlCopy.useCopy().t;
  const h = historyCopy.useCopy().t;
  const { userId } = useSession();
  const shown = useBalance();
  const { read, days, closed } = useMonthTraded({ owner, asset, perps, month: utcMonth(day) });
  const journal = useJournalTrades(userId ? owner : null);
  const date = dayHeading(day);
  const trades = closed && closedOn(closed, day);
  const result = days.find((one) => one.day === day);
  const ofDay = result?.state === 'result' ? result.result : null;
  const ofTrades = trades && resultOfTrades(trades);
  const differs = trades !== null && trades.length > 0 && ofTrades !== null && ofTrades !== ofDay ? ofDay : null;
  return (
    <>
      <p className="pd-rows-note" data-testid="perps-day-shown">
        <span role="status">{trades === null ? t('Day trades', { date }) : t('Day shown', { date, count: trades.length })}</span>
        <Button ref={takesFocus ? focusOn : undefined} tone="bare" size="sm" data-testid="perps-day-back" onClick={onBack}>
          {t(back)}
        </Button>
      </p>
      <ReadProblem failure={read.failure} venueName={status.venue.displayName} retry={read.reload} />
      {trades === null ? (
        closed ? (
          <p className="pdl-note">{t('Day unknown')}</p>
        ) : read.failure ? null : (
          <p className="pdl-note" role="status">
            {p('Reading trades')}
          </p>
        )
      ) : (
        <>
          {differs === null ? null : <p className="pdl-note">{t('Day differs', { result: `${shown(resultText(differs))} ${asset}` })}</p>}
          <TradeRows
            list={`${owner}:${day}`}
            trades={trades}
            journal={journal.data}
            caption={t('Day trades', { date })}
            empty={t('Day empty')}
            heading={h('Sum after fees')}
            resultOf={afterFeesOf}
            missing={p('Not reported')}
            closedAt={inUtc}
          />
        </>
      )}
    </>
  );
}
