import type { VenueFill } from '@intafaced/contracts/trade-venue-door';
import { Fail, Icon, Note, Row, Rows, Skel } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import type { CoinAccount } from './coin-account';
import { add, dec, marketName, Money, num, str, usePreferences } from './deps';
import { dayAndTime } from './time';
import type { Resource } from '../../../shared/resource';

const SHOWN = 5;

/** "Your Bitcoin activity", as drawn: the person's newest fills of this coin on the venue, each with its fee or result. */
export function CoinActivity({ asset, name, account }: { asset: string; name: string; account: Resource<CoinAccount> }) {
  const { t } = coinCopy.useCopy();
  const all = `/money/activity?asset=${encodeURIComponent(asset)}`;
  return (
    <section className="app-panel coin-recent" aria-labelledby="coin-recent-title" data-testid="recent">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-recent-title" data-testid="coin-h2">
          {t('Your {name} activity', { name })}
        </h2>
        <a className="app-link" href={all} data-testid="coin-recent__all">
          <span>{t('All')}</span>
        </a>
      </div>
      {account.status === 'loading' ? (
        <Skel rows={2} label={t('Your {name} activity', { name })} />
      ) : account.status === 'failed' ? (
        <div data-state="failed">
          <Fail name={t('Couldn’t load your trades')} />
        </div>
      ) : account.data.fills.length === 0 ? (
        <div data-testid="coin-recent__empty" data-state="none">
          <Note name={t('No activity yet', { asset })} sub={t('No activity body', { asset })} />
        </div>
      ) : (
        <Rows label={t('Your {name} activity', { name })}>
          {account.data.fills.slice(0, SHOWN).map((fill) => (
            <li key={fill.fillId} data-row="fill">
              <FillRow fill={fill} asset={asset} />
            </li>
          ))}
        </Rows>
      )}
    </section>
  );
}

function FillRow({ fill, asset }: { fill: VenueFill; asset: string }) {
  const { t } = coinCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const fee = add(dec(fill.venueFee) ?? 0n, dec(fill.builderFee) ?? 0n);
  const result = dec(fill.realisedPnl);
  const closed = result !== null && result !== 0n;
  return (
    <Row
      lead={<Icon name="trade" small />}
      name={t(fill.side === 'buy' ? 'Bought on {market}' : 'Sold on {market}', { market: marketName(fill.symbol) })}
      sub={
        <>
          {dayAndTime(Date.parse(fill.filledAt), timeZone)}
          <span className="app-only-l">
            {t(', {amount} {asset} at {price}', { amount: num.coin(fill.amount), asset, price: num.price(fill.price) })}
          </span>
        </>
      }
      value={
        <Money
          value={closed ? `${num.cents(fill.realisedPnl)} ${fill.feeAsset}` : `${num.cents(str(-fee))} ${fill.feeAsset}`}
          hidden={hideBalances}
        />
      }
      trend={closed ? (result > 0n ? 'gain' : 'loss') : undefined}
      note={closed ? t('Result') : t('Fee paid')}
    />
  );
}
