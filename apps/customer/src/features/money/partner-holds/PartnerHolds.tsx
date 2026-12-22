import { useEffect, useRef } from 'react';
import { defineCopy } from '../../../shared/i18n';
import { date, funds, useBankRecord } from '../components';
import type { PartnerHolds as Holds } from '../contracts';
import { Panel } from '../bank-settings/parts';
import { BANK_PARTNER_HOLDS } from '@intafaced/contracts/bank-partner-holds-procedures';

const partnerHoldsCopy = defineCopy('partner-holds', {
  title: 'Held by {partner}',
  lead: '{partner} holds your money. What it still holds back of a purchase can be withdrawn once it releases it.',
  balance: 'Balance at {partner}',
  heldBack: 'Held back by {partner}',
  withdrawable: 'You can withdraw now',
  notReported: 'not reported by the partner',
  notKnown: 'not known',
  asOf: 'as of {time}',
  hold: "{partner}'s hold: {amount} from a {method} purchase, released {time}",
  released: 'Released by {partner}: {amount} from a {method} purchase, at {time}',
  card: 'card',
  bank_pull: 'bank pull',
  noHolds: '{partner} holds nothing back.',
  unread: 'What a partner holds back of your purchases could not be read.',
});

export type PartnerWithdrawable =
  | { state: 'reading' }
  | { state: 'unread' }
  | { state: 'none' }
  | { state: 'read'; label: string; rows: Array<{ asset: string; amount: string | null }> };

/** `balances` names what the partner holds now, null while it is read: when that changes, what is free to withdraw is asked again. */
export function usePartnerWithdrawable(balances: string | null): PartnerWithdrawable {
  const read = useBankRecord(BANK_PARTNER_HOLDS, undefined);
  const seen = useRef(balances);
  const { reload } = read;
  useEffect(() => {
    if (balances === null || balances === seen.current) return;
    if (seen.current !== null) reload();
    seen.current = balances;
  }, [balances, reload]);
  if (read.resource.status === 'loading') return { state: 'reading' };
  if (read.resource.status === 'failed') return { state: 'unread' };
  const data = read.resource.data;
  if (!data.held) return { state: 'none' };
  return { state: 'read', label: data.label, rows: data.balances.map((b) => ({ asset: b.assetId, amount: b.withdrawable })) };
}

export function PartnerHolds() {
  const { t } = partnerHoldsCopy.useCopy();
  const read = useBankRecord(BANK_PARTNER_HOLDS, undefined);
  if (read.resource.status === 'loading') return null;
  if (read.resource.status === 'failed') {
    return (
      <p role="status" className="lt-muted" data-testid="partner-holds-unread" data-code={read.resource.failure.code ?? ''}>
        {t('unread')}
      </p>
    );
  }
  const data = read.resource.data;
  if (!data.held) return null;
  return <HeldView data={data} />;
}

function HeldView({ data }: { data: Extract<Holds, { held: true }> }) {
  const { t } = partnerHoldsCopy.useCopy();
  const partner = data.label;
  return (
    <div data-testid="partner-holds" data-source={partner} data-reported={String(data.reported)} data-as-of={data.asOf ?? ''}>
      <Panel title={t('title', { partner })} lead={t('lead', { partner })}>
        <div className="lt-stack">
          {data.balances.map((b) => (
            <dl
              className="lt-kv"
              key={b.assetId}
              data-testid="partner-withdrawable"
              data-asset={b.assetId}
              data-balance={b.balance ?? ''}
              data-held-back={b.heldBack ?? ''}
              data-withdrawable={b.withdrawable ?? ''}
            >
              <div>
                <dt>{t('balance', { partner })}</dt>
                <dd>
                  <span data-cell="balance">{b.balance === null ? t('notKnown') : funds(b.balance, b.assetId)}</span>{' '}
                  {b.balanceAsOf && <small className="lt-muted">{t('asOf', { time: date(b.balanceAsOf, true) })}</small>}
                </dd>
              </div>
              <div>
                <dt>{t('heldBack', { partner })}</dt>
                <dd>
                  <span data-cell="held-back">{b.heldBack === null ? t('notReported') : funds(b.heldBack, b.assetId)}</span>
                </dd>
              </div>
              <div>
                <dt>{t('withdrawable')}</dt>
                <dd>
                  <span data-cell="withdrawable">
                    {b.withdrawable !== null ? funds(b.withdrawable, b.assetId) : data.reported ? t('notKnown') : t('notReported')}
                  </span>
                </dd>
              </div>
            </dl>
          ))}
          {data.reported && data.holds.length === 0 && data.released.length === 0 && (
            <p className="lt-muted">{t('noHolds', { partner })}</p>
          )}
          {data.holds.length > 0 && (
            <ul className="lt-list" data-testid="partner-hold-list">
              {data.holds.map((h) => (
                <li key={h.id} data-testid="partner-hold" data-asset={h.assetId} data-amount={h.amount} data-release-at={h.releaseAt}>
                  {t('hold', { partner, amount: funds(h.amount, h.assetId), method: t(h.paidBy), time: date(h.releaseAt) })}
                </li>
              ))}
            </ul>
          )}
          {data.released.length > 0 && (
            <ul className="lt-list" data-testid="partner-release-list">
              {data.released.map((r) => (
                <li key={r.id} data-testid="partner-release" data-asset={r.assetId} data-amount={r.amount} data-released-at={r.releasedAt}>
                  {t('released', { partner, amount: funds(r.amount, r.assetId), method: t(r.paidBy), time: date(r.releasedAt) })}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}
