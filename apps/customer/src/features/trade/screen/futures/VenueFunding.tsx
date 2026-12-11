import { useMemo } from 'react';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { useVenueRead } from '../../venue/shared-read';
import { useNow } from '../../../../shared/outside';
import type { VenueFundingPayment, VenueMarket } from '../../venue-api';
import { TestMark, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { useBalance, useDeskView } from './desk-view';
import { countdown } from './ContractStrip';
import { annualisedOf, intervalText } from './venue-funding-logic';
import { percentOf } from './venue-risk-logic';
import { venueFundingCopy } from './venue-funding-copy';

/** How far back the funding payments are read. */
const FUNDING_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
/** How far back the venue's published rates are read: the last day (intafaced issue 14857). */
const RATE_HISTORY_MS = 24 * 60 * 60 * 1000;
/** The published rates change once a period: a minute's poll keeps the newest without asking the venue every few seconds. */
const RATE_HISTORY_POLL_MS = 60_000;

/**
 * The Funding tab of the venue futures desk (J-derivatives-08): the rate the venue publishes for the contract now, its
 * countdown and what the venue built it from, or "not published by this venue"; every funding payment the venue booked
 * on the person's positions; and a statement of them by position and period. Every figure is the venue's own, digit for
 * digit: nothing here is recomputed, and our ledger holds none of it.
 */
export function VenueFunding({ market, owner, venueName, test }: { market: VenueMarket; owner: string; venueName: string; test: boolean }) {
  const { t } = venueFundingCopy.useCopy();
  const venue = useVenueApi();
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const read = useVenueRead((signal) => venue.fundingPayments(owner, since, signal), `funding:${owner}`, VENUE_POLL_MS);
  const payments = read.data?.value ?? null;
  return (
    <div className="lt-stack" data-testid="venue-funding-tab">
      <FundingNow market={market} test={test} />
      <RateHistory market={market} venueName={venueName} test={test} />
      <section aria-label={t('Payments title')} data-testid="venue-funding-payments">
        <h3 className="lt-panel-title">
          {t('Payments title')} <TestMark test={test} />
        </h3>
        <p className="lt-quiet">{t('Payments note', { venue: venueName })}</p>
        {payments === null ? null : payments.length === 0 ? (
          <p data-testid="venue-funding-none">{t('Payments none')}</p>
        ) : (
          <Payments payments={payments} />
        )}
      </section>
      {payments && payments.length > 0 ? <Statement payments={payments} venueName={venueName} test={test} /> : null}
    </div>
  );
}

function FundingNow({ market, test }: { market: VenueMarket; test: boolean }) {
  const { t } = venueFundingCopy.useCopy();
  const funding = market.funding.known ? market.funding.value : null;
  const inputs = funding?.inputs?.known ? funding.inputs.value : null;
  const now = useNow(1_000);
  const left = funding ? countdown(funding.nextFundingAt, now) : null;
  const annualised = funding ? annualisedOf(funding.rate, funding.intervalSeconds) : null;
  return (
    <section aria-label={t('Funding title', { symbol: market.symbol })} data-testid="venue-funding-now">
      <h3 className="lt-panel-title">
        {t('Funding title', { symbol: market.symbol })} <TestMark test={test} />
      </h3>
      {funding ? (
        <dl className="lt-kv">
          <div>
            <dt>{t('Rate now')}</dt>
            <dd className="lt-num" data-line="rate" data-value={funding.rate}>
              {t('Rate value', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}
            </dd>
          </div>
          <div>
            <dt>{t('Annualised')}</dt>
            <dd className="lt-num" data-line="annualised" data-value={annualised ?? undefined}>
              {annualised === null ? t('Annualised unknown') : t('Annualised value', { percent: percentOf(annualised) })}
            </dd>
          </div>
          <div>
            <dt>{t('Next period')}</dt>
            <dd data-line="countdown">
              <time dateTime={funding.nextFundingAt}>{left === null ? t('Next now') : t('Next in', { time: left })}</time>
            </dd>
          </div>
          {inputs ? (
            <>
              <div>
                <dt>{t('Premium')}</dt>
                <dd className="lt-num" data-line="premium" data-value={inputs.premium}>
                  {percentOf(inputs.premium)}%
                </dd>
              </div>
              <div>
                <dt>{t('Interest')}</dt>
                <dd className="lt-num" data-line="interest" data-value={inputs.interestRate}>
                  {percentOf(inputs.interestRate)}%
                </dd>
              </div>
              <div>
                <dt>{t('Cap')}</dt>
                <dd className="lt-num" data-line="cap" data-value={inputs.rateCap}>
                  {t('Cap value', { percent: percentOf(inputs.rateCap) })}
                </dd>
              </div>
              <div>
                <dt>{t('Built from mark')}</dt>
                <dd className="lt-num" data-line="mark" data-value={inputs.markPrice}>
                  {inputs.markPrice}
                </dd>
              </div>
              <div>
                <dt>{t('Built from index')}</dt>
                <dd className="lt-num" data-line="index" data-value={inputs.indexPrice}>
                  {inputs.indexPrice}
                </dd>
              </div>
              <div>
                <dt>{t('Venue rule')}</dt>
                <dd data-line="rule">{inputs.rule.known ? inputs.rule.value : t('Rule unpublished')}</dd>
              </div>
            </>
          ) : null}
        </dl>
      ) : (
        <p data-testid="venue-funding-unpublished">{t('Funding unpublished')}</p>
      )}
      {funding && !inputs ? <p data-testid="venue-funding-inputs-unpublished">{t('Inputs unpublished')}</p> : null}
    </section>
  );
}

/**
 * The rates the venue published on this contract over the last day, newest first, each with its premium and its rate a
 * year at the venue's interval as svc-trade counts it (J-derivatives-08 #6). Public market data: no account, and none of
 * it is ours.
 */
function RateHistory({ market, venueName, test }: { market: VenueMarket; venueName: string; test: boolean }) {
  const { timeZone } = usePreferences();
  const { t } = venueFundingCopy.useCopy();
  const venue = useVenueApi();
  // Fixed when the tab opens, to the hour, so the poll keeps one key.
  const since = useMemo(() => new Date(Math.floor((Date.now() - RATE_HISTORY_MS) / 3_600_000) * 3_600_000).toISOString(), []);
  const read = useVenueRead(
    (signal) => venue.fundingHistory(market.baseAsset, since, signal),
    `funding-history:${market.baseAsset}:${since}`,
    RATE_HISTORY_POLL_MS,
  );
  const rows = read.data && read.data.symbol === market.symbol ? [...read.data.value].reverse() : null;
  return (
    <section aria-label={t('History title')} data-testid="venue-funding-history">
      <h3 className="lt-panel-title">
        {t('History title')} <TestMark test={test || (read.data?.test ?? false)} />
      </h3>
      <p className="lt-quiet">{t('History note', { venue: venueName, symbol: market.symbol })}</p>
      {rows === null ? (
        read.failure ? (
          <p data-testid="venue-funding-history-unread">{t('History unread', { venue: venueName })}</p>
        ) : null
      ) : rows.length === 0 ? (
        <p data-testid="venue-funding-history-none">{t('History none', { symbol: market.symbol })}</p>
      ) : (
        <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('History title')}>
          <table className="lt-table lt-table-dense">
            <thead>
              <tr>
                <th scope="col">{t('History time')}</th>
                <th scope="col">{t('History rate')}</th>
                <th scope="col">{t('History premium')}</th>
                <th scope="col">{t('History annualised')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.fundingAt} data-funding-at={row.fundingAt} data-rate={row.rate}>
                  <td data-label={t('History time')}>
                    <time dateTime={row.fundingAt}>{stamp(row.fundingAt, timeZone)}</time>
                  </td>
                  <td className="lt-num" data-label={t('History rate')} data-cell="rate">
                    {percentOf(row.rate)}%
                  </td>
                  <td className="lt-num" data-label={t('History premium')} data-cell="premium">
                    {row.premium == null ? t('Rule unpublished') : `${percentOf(row.premium)}%`}
                  </td>
                  <td className="lt-num" data-label={t('History annualised')} data-cell="annualised">
                    {row.annualisedRate == null ? t('Annualised unknown') : `${percentOf(row.annualisedRate)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The amount without its sign, as the venue wrote it: the direction says who paid. */
const unsigned = (amount: string) => (amount.startsWith('-') ? amount.slice(1) : amount);

function Payments({ payments }: { payments: readonly VenueFundingPayment[] }) {
  const { timeZone } = usePreferences();
  const { t } = venueFundingCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  return (
    <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Payments title')}>
      <table className="lt-table lt-table-dense">
        <thead>
          <tr>
            <th scope="col">{t('Payment market')}</th>
            <th scope="col">{t('Payment period')}</th>
            <th scope="col">{t('Payment position')}</th>
            <th scope="col">{t('Payment mark')}</th>
            <th scope="col">{t('Payment rate')}</th>
            <th scope="col">{t('Payment direction')}</th>
            <th scope="col">{t('Payment amount')}</th>
          </tr>
        </thead>
        <tbody>
          {[...payments].reverse().map((p) => (
            <tr
              key={p.paymentId}
              data-payment={p.paymentId}
              data-symbol={p.symbol}
              data-period={p.periodAt}
              data-amount={hideBalances ? undefined : p.amount}
            >
              <td>{p.symbol}</td>
              <td data-cell="period">
                <time dateTime={p.periodAt}>{stamp(p.periodAt, timeZone)}</time>
              </td>
              <td className="lt-num" data-cell="position">
                {t('Position value', { side: t(`side_${p.side}`), size: shown(p.size) })}
              </td>
              <td className="lt-num" data-cell="mark">
                {p.markPrice ?? '—'}
              </td>
              <td className="lt-num" data-cell="rate">
                {percentOf(p.rate)}%
              </td>
              <td data-cell="direction">{parseAmount(p.amount) < 0n ? t('paid') : t('received')}</td>
              <td className="lt-num" data-cell="amount">
                {t('Amount value', { amount: shown(unsigned(p.amount)), asset: p.asset })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The payments grouped by position (contract and side), each period on its own line, with each position's sum and the total by asset. */
function Statement({ payments, venueName, test }: { payments: readonly VenueFundingPayment[]; venueName: string; test: boolean }) {
  const { timeZone } = usePreferences();
  const { t } = venueFundingCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const positions = new Map<string, VenueFundingPayment[]>();
  for (const p of payments) {
    const key = `${p.symbol}:${p.side}`;
    positions.set(key, [...(positions.get(key) ?? []), p]);
  }
  const totals = new Map<string, bigint>();
  for (const p of payments) totals.set(p.asset, (totals.get(p.asset) ?? 0n) + parseAmount(p.amount));
  return (
    <section aria-label={t('Statement title')} data-testid="venue-funding-statement">
      <h3 className="lt-panel-title">
        {t('Statement title')} <TestMark test={test} />
      </h3>
      <p className="lt-quiet">{t('Statement note', { venue: venueName })}</p>
      {[...positions.entries()].map(([key, rows]) => {
        const first = rows[0]!;
        const sum = rows.reduce((total, r) => total + parseAmount(r.amount), 0n);
        return (
          <div
            key={key}
            className="lt-table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Statement position', { symbol: first.symbol, side: t(`side_${first.side}`) })}
          >
            <table className="lt-table lt-table-dense">
              <thead>
                <tr>
                  <th scope="col">{t('Payment period')}</th>
                  <th scope="col">{t('Payment amount')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.paymentId} data-statement-period={r.periodAt} data-position={key}>
                    <td>
                      <time dateTime={r.periodAt}>{stamp(r.periodAt, timeZone)}</time>
                    </td>
                    <td className="lt-num" data-cell="amount">
                      {t('Amount value', { amount: shown(r.amount), asset: r.asset })}
                    </td>
                  </tr>
                ))}
                <tr data-position-total={key}>
                  <th scope="row">{t('Statement position total')}</th>
                  <td className="lt-num" data-cell="amount">
                    {t('Amount value', { amount: shown(formatAmount(sum)), asset: first.asset })}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })}
      <dl className="lt-kv">
        {[...totals.entries()].map(([asset, total]) => (
          <div key={asset}>
            <dt>{t('Statement total')}</dt>
            <dd
              className="lt-num"
              data-testid="venue-funding-total"
              data-asset={asset}
              data-value={hideBalances ? undefined : formatAmount(total)}
            >
              {t('Amount value', { amount: shown(formatAmount(total)), asset })}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
