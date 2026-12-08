import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { useBalance, useDeskView } from './desk-view';
import type { AsOf, VenueBalance, VenueMarket } from '../../../features/trade/venue-api';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import { venueRiskCopy } from './venue-risk-copy';
import { buyingPower, percentOf } from './venue-risk-logic';

/** The venue's published margin tiers for the contract, or its "not published" (J-derivatives-02 #2). Never a tier of ours. */
export function VenueTiers({ market, venueName, test }: { market: VenueMarket; venueName: string; test: boolean }) {
  const { t } = venueRiskCopy.useCopy();
  const tiers = market.marginTiers?.known
    ? market.marginTiers.value
    : market.maintenanceMarginRate?.known
      ? [{ fromNotional: '0', maxLeverageBps: market.maxLeverageBps ?? 10_000, maintenanceRate: market.maintenanceMarginRate.value }]
      : null;
  return (
    <section className="lt-panel" aria-label={t('Tiers title', { venue: venueName })} data-testid="venue-tiers">
      <h2 className="lt-panel-title">
        {t('Tiers title', { venue: venueName })} <TestMark test={test} />
      </h2>
      {tiers && tiers.length > 0 ? (
        <>
          <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Tiers table', { symbol: market.symbol })}>
            <table className="lt-table lt-table-dense">
              <thead>
                <tr>
                  <th scope="col">{t('Tier')}</th>
                  <th scope="col">{t('From notional')}</th>
                  <th scope="col">{t('Most leverage')}</th>
                  <th scope="col">{t('Maintenance rate')}</th>
                </tr>
              </thead>
              <tbody>
                {tiers.map((tier, i) => (
                  <tr key={tier.fromNotional} data-tier={i + 1}>
                    <td>{i + 1}</td>
                    <td className="lt-num" data-cell="from">
                      {displayAmount(tier.fromNotional)} {market.quoteAsset}
                    </td>
                    <td className="lt-num" data-cell="leverage">
                      {tier.maxLeverageBps / 10_000}x
                    </td>
                    <td className="lt-num" data-cell="maintenance">
                      {percentOf(tier.maintenanceRate)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="lt-quiet">{t('Tiers note', { venue: venueName })}</p>
        </>
      ) : (
        <p data-testid="venue-tiers-unpublished">{t('Tiers not published', { venue: venueName })}</p>
      )}
    </section>
  );
}

/**
 * What the venue takes as margin on the contract, each with its haircut where it publishes one, the person's free balance
 * of it as the venue reports it, and the buying power that leaves; every other balance listed as not taken (J-derivatives-02 #3).
 */
export function VenueCollateral({
  market,
  venueName,
  balances,
  test,
}: {
  market: VenueMarket;
  venueName: string;
  balances: AsOf<VenueBalance[]> | null;
  test: boolean;
}) {
  const { t } = venueRiskCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const taken = market.collateral?.known ? market.collateral.value : null;
  const held = balances?.value ?? [];
  const freeOf = (asset: string) => held.find((b) => b.asset === asset)?.free ?? '0';
  const power = taken ? buyingPower(taken, freeOf) : null;
  const others = taken ? held.filter((b) => !taken.some((c) => c.asset === b.asset) && parseAmount(b.total) > 0n) : [];
  return (
    <section className="lt-panel" aria-label={t('Collateral title', { venue: venueName })} data-testid="venue-collateral">
      <h2 className="lt-panel-title">
        {t('Collateral title', { venue: venueName })} <TestMark test={test} />
      </h2>
      {taken ? (
        <>
          <div
            className="lt-table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Collateral table', { venue: venueName, symbol: market.symbol })}
          >
            <table className="lt-table lt-table-dense">
              <thead>
                <tr>
                  <th scope="col">{t('Asset')}</th>
                  <th scope="col">{t('Haircut')}</th>
                  <th scope="col">{t('Free on venue')}</th>
                  <th scope="col">{t('Counts toward buying power')}</th>
                </tr>
              </thead>
              <tbody>
                {taken.map((c) => {
                  const free = freeOf(c.asset);
                  return (
                    <tr key={c.asset} data-asset={c.asset}>
                      <td>{c.asset}</td>
                      <td className="lt-num" data-cell="haircut">
                        {c.haircut.known ? `${percentOf(c.haircut.value)}%` : t('Haircut not published', { venue: venueName })}
                      </td>
                      <td className="lt-num" data-cell="free">
                        {shown(displayAmount(free))}
                      </td>
                      <td className="lt-num" data-cell="counts">
                        {c.haircut.known
                          ? shown(
                              displayAmount(
                                formatAmount((parseAmount(free) * (parseAmount('1') - parseAmount(c.haircut.value))) / parseAmount('1')),
                              ),
                            )
                          : t('Haircut not published', { venue: venueName })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p data-testid="venue-buying-power">
            {t('Buying power', { symbol: market.symbol })}:{' '}
            <span
              className="lt-num"
              data-testid="venue-buying-power-value"
              data-value={power?.known && !hideBalances ? power.value : undefined}
            >
              {power?.known
                ? shown(t('Buying power value', { amount: displayAmount(power.value), asset: market.quoteAsset }))
                : t('Buying power unknown', { venue: venueName, asset: power?.asset ?? '' })}
            </span>
          </p>
          <p className="lt-quiet">{t('Buying power note', { venue: venueName })}</p>
          {others.length > 0 ? (
            <>
              <h3>{t('Not taken title', { venue: venueName })}</h3>
              <ul aria-label={t('Not taken title', { venue: venueName })} data-testid="venue-not-taken">
                {others.map((b) => (
                  <li key={b.asset} data-asset={b.asset}>
                    {t('Not taken row', { asset: b.asset, venue: venueName, symbol: market.symbol })}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <p data-testid="venue-collateral-unpublished">{t('Collateral not published', { venue: venueName, symbol: market.symbol })}</p>
      )}
    </section>
  );
}
