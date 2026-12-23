import { fmtPrice } from '../../../../data';
import { displayAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import type { ExitLeg } from './exits-with-entry';
import { centsDown, centsUp } from './margin-short';
import { lossAtStop, type RiskFees } from './risk-strip';
import { exitResultAt, type ExitBasis } from './ticket-exits';
import { futuresVenueCopy } from './venue-copy';

/** What the reviewed order loses at its stop and gains at its target, fees both ways. `money` is null while a fee isn't known. */
export interface ExitResults {
  readonly stop: { readonly at: string; readonly money: string | null } | null;
  readonly target: { readonly at: string; readonly money: string | null } | null;
  /** The person's own fee is still asked for. */
  readonly feeWaits: boolean;
}

/** `worst` is the price the order can fill at in the worst case: the loss is measured from there, the gain from where it fills now. */
export function exitResultsOf(input: {
  exits: readonly ExitLeg[];
  basis: ExitBasis;
  worst: string;
  fees: RiskFees;
  reduceOnly: boolean;
}): ExitResults | null {
  const { exits, basis, worst, fees, reduceOnly } = input;
  if (reduceOnly || exits.length === 0 || basis.size === '' || parseAmount(basis.size) <= 0n) return null;
  const feeWaits = fees.venueUnread === true;
  const legAt = (kind: ExitLeg[0]) => exits.find(([leg]) => leg === kind)?.[1];
  const [stop, target] = [legAt('stop_loss'), legAt('take_profit')];
  const made = target === undefined || feeWaits ? null : exitResultAt(target, basis);
  return {
    stop:
      stop === undefined
        ? null
        : { at: stop, money: feeWaits ? null : lossAtStop({ size: basis.size, entry: worst, stop, side: basis.side, fees }) },
    target: target === undefined ? null : { at: target, money: made?.afterFees ? made.money : null },
    feeWaits,
  };
}

/** `loss` is false where the review already says it, or where the stop comes after the liquidation and never gets to fire. */
export function ExitResultRows({
  results,
  loss,
  market,
  venue,
}: {
  results: ExitResults | null;
  loss: boolean;
  market: Pick<VenueMarket, 'quoteAsset' | 'tickSize'>;
  venue: string;
}) {
  const { t } = futuresVenueCopy.useCopy();
  if (!results) return null;
  const asset = market.quoteAsset;
  const row = (line: string, label: string, exit: ExitResults['stop'], rounded: (money: string) => string) =>
    exit && (
      <div>
        <dt>{label}</dt>
        <dd className={exit.money === null ? undefined : 'lt-num'} data-line={line} data-value={exit.money ?? undefined}>
          {exit.money !== null
            ? t('Exit result value', { money: displayAmount(rounded(exit.money), 2), at: fmtPrice(exit.at, market.tickSize), asset })
            : results.feeWaits
              ? t('Exit result waits', { venue })
              : t('After fees unknown')}
        </dd>
      </div>
    );
  return (
    <>
      {loss ? row('stop-loses', t('Loss at stop'), results.stop, centsUp) : null}
      {row('target-makes', t('Gain at target'), results.target, centsDown)}
    </>
  );
}
