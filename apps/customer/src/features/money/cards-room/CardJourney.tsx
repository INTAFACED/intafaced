import { useState, type FormEvent } from 'react';
import { BANK_CARDS_SET_PAY_FROM_ORDER } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_PAY_FROM } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_CASHBACK } from '@intafaced/contracts/bank-cards-procedures';
import { Button } from '@intafaced/ui/lit';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import { useBankRecord } from '../components';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { cardOrderCopy } from '../card-order-copy';
import { shownCode } from '../../../shared/reference';
import { stamp } from '../../../shared/time';

type Copy = ReturnType<typeof cardOrderCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const SAY: Record<string, (t: Copy) => string> = {
  'bank.step_up_unavailable': (t) => t('stepUpOff'),
};

function Refusal({ failure }: { failure: Failed }) {
  const { t } = cardOrderCopy.useCopy();
  const code = failure.code ?? '';
  const said = SAY[code]?.(t) ?? failure.message;
  return (
    <p role="alert" data-code={code}>
      {said} {code.includes('.') && shownCode(code) ? t('reference', { code }) : null}
    </p>
  );
}

const TIER_KEY = { none: 'tierNone', standard: 'tierStandard', metal: 'tierMetal', obsidian: 'tierObsidian' } as const;

function percentOf(bps: number): string {
  const whole = Math.floor(bps / 100);
  const part = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return part ? `${whole}.${part}` : String(whole);
}

export function CardCashback() {
  const { t } = cardOrderCopy.useCopy();
  const read = useBankRecord(BANK_CARDS_CASHBACK, undefined);
  if (read.resource.status === 'loading') return null;
  if (read.resource.status === 'failed') {
    return (
      <section data-testid="card-cashback">
        <h3>{t('cashbackTitle')}</h3>
        <Refusal failure={read.resource.failure} />
      </section>
    );
  }
  const c = read.resource.data;
  return (
    <section data-testid="card-cashback" data-tier={c.tier}>
      <h3>{t('cashbackTitle')}</h3>
      <p>{t('cashbackTier', { tier: t(TIER_KEY[c.tier]) })}</p>
      <p>{c.rateBps === null ? t('cashbackNoRate') : t('cashbackRate', { percent: percentOf(c.rateBps), asset: c.assetId })}</p>
      <table aria-label={t('cashbackTable')}>
        <thead>
          <tr>
            <th scope="col">{t('cashbackTierHead')}</th>
            <th scope="col">{t('cashbackRateHead')}</th>
          </tr>
        </thead>
        <tbody>
          {c.rates.map((row) => (
            <tr key={row.tier} data-current={row.tier === c.tier ? 'yes' : 'no'}>
              <td>{t(TIER_KEY[row.tier])}</td>
              <td>{percentOf(row.bps)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.paying ? (
        <>
          <p data-testid="card-cashback-paid" data-paid={c.paid}>
            {t('cashbackPaid', { amount: c.paid, asset: c.assetId })}
          </p>
          {c.unpaid !== '0' && <p>{t('cashbackUnpaid', { amount: c.unpaid, asset: c.assetId })}</p>}
          {c.refused !== '0' && <p>{t('cashbackRefused', { amount: c.refused, asset: c.assetId })}</p>}
          {c.toWallet !== '0' && (
            <p data-testid="card-cashback-wallet" data-owed={c.toWallet}>
              {t('cashbackToWallet', { amount: c.toWallet, asset: c.assetId })}
            </p>
          )}
          {c.simulated && <p className="lt-hint">{t('cashbackSimulated')}</p>}
        </>
      ) : (
        <p data-testid="card-cashback-paid" data-code="rail.card">
          {t('cashbackOff')}
        </p>
      )}
    </section>
  );
}

const PAY_FROM_STATE = {
  offered: 'payFromOffered',
  not_offered: 'payFromNotOffered',
  not_known: 'payFromNotKnown',
  not_listed: 'payFromNotListed',
} as const;
const PAY_FROM_MODE = { partner_holds: 'payFromModePartner', wallet_pull: 'payFromModeWallet' } as const;

const timeOf = (iso: string) => stamp(iso);

type PayFrom = ProcedureOutput<typeof BANK_CARDS_PAY_FROM>;

export function CardPayFrom() {
  const { t } = cardOrderCopy.useCopy();
  const read = useBankRecord(BANK_CARDS_PAY_FROM, undefined);
  if (read.resource.status === 'loading') return null;
  if (read.resource.status === 'failed') {
    return (
      <section data-testid="card-pay-from">
        <h3>{t('payFromTitle')}</h3>
        <Refusal failure={read.resource.failure} />
      </section>
    );
  }
  return <PayFromPanel view={read.resource.data} reload={read.reload} />;
}

function PayFromPanel({ view: p, reload }: { view: PayFrom; reload: () => void }) {
  const { t } = cardOrderCopy.useCopy();
  const { api } = useSession();
  const offered: string[] = p.assets.filter((a) => a.state === 'offered').map((a) => a.assetId);
  const [draft, setDraft] = useState<string[]>(() => {
    const saved = (p.order ?? []).filter((a) => offered.includes(a));
    return [...saved, ...offered.filter((a) => !saved.includes(a))];
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const move = (index: number, by: -1 | 1) => {
    const next = [...draft];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setDraft(next);
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await api.call(BANK_CARDS_SET_PAY_FROM_ORDER, { assetIds: draft });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    reload();
  }
  const known = (value: string | null, render: (v: string) => string) => (value === null ? t('payFromNotKnown') : render(value));
  const rateHead = p.settlementAssetId ? t('payFromRateHead', { asset: p.settlementAssetId }) : t('payFromRateHeadNone');
  return (
    <section data-testid="card-pay-from" data-mode={p.custodyMode ?? 'not_known'}>
      <h3>{t('payFromTitle')}</h3>
      {p.test && <p className="lt-hint">{t('payFromTest')}</p>}
      <p data-testid="card-pay-from-mode">
        {t('payFromHow')}: {t(p.custodyMode ? PAY_FROM_MODE[p.custodyMode] : 'payFromModeUnknown')}
      </p>
      <table className="lt-table" aria-label={t('payFromAssets')}>
        <thead>
          <tr>
            <th scope="col">{t('payFromAssetHead')}</th>
            <th scope="col">{t('payFromStateHead')}</th>
            <th scope="col">{t('payFromBalanceHead')}</th>
            <th scope="col">{rateHead}</th>
            <th scope="col">{t('payFromRateTimeHead')}</th>
          </tr>
        </thead>
        <tbody>
          {p.assets.map((row) => {
            const offeredRow = row.state === 'offered';
            return (
              <tr key={row.assetId} data-testid={`card-pay-from-${row.assetId}`} data-state={row.state}>
                <td data-label={t('payFromAssetHead')}>{row.assetId}</td>
                <td data-label={t('payFromStateHead')}>{t(PAY_FROM_STATE[row.state])}</td>
                <td data-testid={`card-pay-from-${row.assetId}-balance`} data-label={t('payFromBalanceHead')}>
                  {offeredRow ? known(row.partnerBalance, (v) => `${v} ${row.assetId}`) : null}
                </td>
                <td data-testid={`card-pay-from-${row.assetId}-rate`} data-label={rateHead}>
                  {offeredRow ? known(row.rate, (v) => `${v} ${p.settlementAssetId ?? ''}`.trim()) : null}
                  {offeredRow && row.rate !== null ? (
                    <span className="lt-hint" data-testid={`card-pay-from-${row.assetId}-rate-estimate`}>
                      {' '}
                      ({t('payFromEstimate')})
                    </span>
                  ) : null}
                </td>
                <td data-testid={`card-pay-from-${row.assetId}-rate-time`} data-label={t('payFromRateTimeHead')}>
                  {offeredRow ? (
                    row.rateAsOf === null ? (
                      t('payFromNotKnown')
                    ) : (
                      <time dateTime={row.rateAsOf}>{timeOf(row.rateAsOf)}</time>
                    )
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="lt-hint" data-testid="card-pay-from-estimate">
        {t('payFromEstimateNote')}
      </p>
      <p data-testid="card-pay-from-saved">
        {t('payFromSavedHead')}:{' '}
        {p.order
          ? p.order
              .map((assetId) => {
                const state = p.assets.find((a) => a.assetId === assetId)?.state ?? 'not_known';
                return state === 'offered' ? assetId : `${assetId} (${t(PAY_FROM_STATE[state])})`;
              })
              .join(', ')
          : t('payFromNoOrder')}
      </p>
      {draft.length > 0 && (
        <form onSubmit={save} noValidate aria-label={t('payFromOrderHead')}>
          <ol data-testid="card-pay-from-order">
            {draft.map((assetId, index) => (
              <li key={assetId} data-asset={assetId}>
                {assetId}{' '}
                <Button
                  type="button"
                  tone="secondary"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  aria-label={t('payFromMoveUp', { asset: assetId })}
                >
                  {t('payFromUp')}
                </Button>{' '}
                <Button
                  type="button"
                  tone="secondary"
                  disabled={index === draft.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={t('payFromMoveDown', { asset: assetId })}
                >
                  {t('payFromDown')}
                </Button>
              </li>
            ))}
          </ol>
          <Button tone="primary" type="submit" disabled={busy}>
            {t('payFromSave')}
          </Button>
          {failure && <Refusal failure={failure} />}
        </form>
      )}
      <ul data-testid="card-pay-from-not-used">
        {p.notUsedForCards.map((kind) => (
          <li key={kind} data-kind={kind}>
            {t(kind === 'trading' ? 'payFromTradingAccount' : 'payFromAgentAccounts')}: {t('payFromNotUsed')}
          </li>
        ))}
      </ul>
    </section>
  );
}
