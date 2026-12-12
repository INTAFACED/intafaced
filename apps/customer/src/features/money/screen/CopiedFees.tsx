import { PLine, Tag } from '@intafaced/ui/app';
import { stamp } from '../../../shared/time';
import { copiedFeesCopy } from './copied-fees-copy';
import { useMyCopyFees, type CopiedFillFees } from './copied-fees-source';
import { usePreferences } from '../../../shared/preferences';
import { num, marketName, marketVenue } from '../../../data';

type T = ReturnType<typeof copiedFeesCopy.useCopy>['t'];

export function CopiedFees() {
  const { t } = copiedFeesCopy.useCopy();
  const { timeZone } = usePreferences();
  const read = useMyCopyFees();
  if (read.status === 'ready' && read.data.rows.length === 0) return null;
  if (read.status === 'empty' || read.status === 'refused') return null;
  return (
    <section aria-labelledby="money-copied-fees-title" data-testid="money-copied-fees" className="app-panel">
      <div className="app-panel__head">
        <h2 id="money-copied-fees-title" className="app-head">
          {t('Title')}
          {read.status === 'ready' && read.data.venue?.test ? <Tag test>{t('TEST')}</Tag> : null}
        </h2>
      </div>
      <PLine>{t('Lede')}</PLine>
      {read.status === 'loading' ? <PLine>{t('Reading')}</PLine> : null}
      {read.status === 'error' ? <PLine>{t('Unread')}</PLine> : null}
      {read.status === 'ready' ? (
        <div className="app-actscroll">
          <table aria-label={t('Title')} className="app-table app-actcopied">
            <thead>
              <tr>
                <th scope="col" className="app-table__l">
                  {t('Trade')}
                </th>
                <th scope="col">{t('Venue fee')}</th>
                <th scope="col">{t('Our builder fee')}</th>
                <th scope="col" className="app-table__l">
                  {t('Leader’s share of our builder fee')}
                </th>
              </tr>
            </thead>
            <tbody>
              {read.data.rows.map((row) => (
                <FillRow key={`${row.followId}:${row.fillId}`} row={row} venue={read.data.venue?.name ?? ''} t={t} zone={timeZone} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function shareWords(row: CopiedFillFees, t: T): { amount: string | null; state: string } {
  const lead = row.lead.displayName ?? t('a leader no longer listed');
  const s = row.feeShare;
  switch (s.state) {
    case 'none':
      return { amount: null, state: t('No builder fee on this fill, so nothing is shared') };
    case 'recording':
      return { amount: null, state: t('Recorded once our fee is booked') };
    case 'not_owed':
      return {
        amount: null,
        state:
          s.reason === 'cap_reached'
            ? t('Nothing owed: the leader’s cap per follower is reached')
            : t('Nothing owed: the share rounds to nothing'),
      };
    case 'waiting_collection':
      return {
        amount: t('{amount} {asset} to {lead}', { amount: num.exact(s.share.amount), asset: s.share.asset, lead }),
        state: t('Owed once the venue pays us this fee'),
      };
    case 'owed':
      return {
        amount: t('{amount} {asset} to {lead}', { amount: num.exact(s.share.amount), asset: s.share.asset, lead }),
        state: t('Owed by INTAFACED in our ledger'),
      };
  }
}

function FillRow({
  row,
  venue,
  t,
  zone,
}: {
  row: CopiedFillFees;
  venue: string;
  t: T;
  zone: ReturnType<typeof usePreferences>['timeZone'];
}) {
  const words = { amount: num.exact(row.amount), symbol: marketName(row.symbol), price: num.exactPrice(row.price) };
  const share = shareWords(row, t);
  return (
    <tr data-testid="money-copied-fill" data-fill={row.fillId} data-share={row.feeShare.state}>
      <td data-label={t('Trade')} className="app-table__l">
        <span className="app-table__two">
          <span>
            {row.side === 'buy' ? t('Bought {amount} {symbol} at {price}', words) : t('Sold {amount} {symbol} at {price}', words)}
          </span>
          <span className="app-label app-t2">{t('Copying {lead}', { lead: row.lead.displayName ?? t('a leader no longer listed') })}</span>
          <span data-testid="money-copied-fill__id" className="app-label app-t3 app-actwrap">
            {t('Fill {id}', { id: row.fillId })}
          </span>
          <span className="app-label app-t2">
            {marketVenue(row.symbol) ? `${marketVenue(row.symbol)} · ` : ''}
            <time dateTime={row.filledAt}>{stamp(row.filledAt, zone)}</time>
          </span>
        </span>
      </td>
      <td data-testid="money-copied-fill__venue-fee" data-label={t('Venue fee')}>
        <span className="app-table__two">
          <span>{t('{amount} {asset}', { amount: num.exact(row.venueFee.amount), asset: row.venueFee.asset })}</span>
          <span className="app-label app-t2">{t('From {venue}, as it reports it', { venue })}</span>
        </span>
      </td>
      <td data-testid="money-copied-fill__builder-fee" data-label={t('Our builder fee')}>
        <span className="app-table__two">
          <span>{t('{amount} {asset}', { amount: num.exact(row.builderFee.amount), asset: row.builderFee.asset })}</span>
          <span className="app-label app-t2">{t('From INTAFACED, charged on the venue')}</span>
        </span>
      </td>
      <td data-testid="money-copied-fill__share" data-label={t('Leader’s share of our builder fee')} className="app-table__l">
        <span className="app-table__two">
          {share.amount ? <span className="app-actwrap">{share.amount}</span> : null}
          <span className="app-label app-t2">{share.state}</span>
          {share.amount ? <span className="app-label app-t2">{t('Paid by INTAFACED. Not charged to you.')}</span> : null}
        </span>
      </td>
    </tr>
  );
}
