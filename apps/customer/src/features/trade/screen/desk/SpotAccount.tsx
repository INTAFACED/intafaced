import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useWallet } from '../../../protocol';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import type { AsOf, VenueBalance, VenueMarket } from '../../venue-api';
import { useFreshAsOf } from '../../venue/shared-read';
import { venueCopy } from '../../venue/venue-copy';
import { DeskSessionLine } from '../../venue/VenueSession';
import { useBalance } from '../futures/desk-view';
import { Fold } from '../futures/Fold';
import { WhyKey } from '../futures/WhyKey';
import { InPanelHead } from '../perps/InPanelHead';
import { spotTicketCopy } from './spot-ticket-copy';
import { VenueWalletRow, flattenSplit, useClock } from './VenueAccountPanel';
import { spotVenueCopy } from './venue-copy';
import '../perps/account.css';

const isAboveZero = (amount: string) => parseAmount(amount) > 0n;
const holds = (row: VenueBalance) => isAboveZero(row.free) || isAboveZero(row.locked);
const MARGIN_ASSET = /-PERP$/;

function spotHoldings(balances: readonly VenueBalance[], market: Pick<VenueMarket, 'baseAsset' | 'quoteAsset'>) {
  const own = [market.quoteAsset, market.baseAsset].map(
    (asset) => balances.find((row) => row.asset === asset) ?? { asset, free: '0', locked: '0' },
  );
  const others = balances.filter((row) => !own.some((one) => one.asset === row.asset) && !MARGIN_ASSET.test(row.asset) && holds(row));
  return [...own, ...others].map(({ asset, free, locked }) => ({ asset, free, locked }));
}

export function SpotAccount({
  market,
  owner,
  access,
  balances,
  unread,
  onDeposit,
  onWithdraw,
  onFlatten,
  withdrawal,
  subAccounts,
  fees,
}: {
  market: VenueMarket;
  owner: string | null;
  access?: 'verify' | 'review';
  balances: AsOf<VenueBalance[]> | null;
  unread: ReactNode;
  onDeposit: () => void;
  onWithdraw: () => void;
  onFlatten: (amount: string, left: string) => void;
  withdrawal: ReactNode;
  subAccounts: ReactNode;
  fees: ReactNode;
}) {
  const { t } = spotVenueCopy.useCopy();
  const s = spotTicketCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const wallet = useWallet();
  const connected = wallet.status === 'connected' && wallet.address !== null;
  return (
    <section className="ac" aria-label={t('Venue account')} data-testid="venue-account" data-access={access}>
      <InPanelHead>
        <div className="account-head">
          <h2 data-panel-title="">{s('Account')}</h2>
          <span className="ac-head-keys">
            <Button tone="quiet" size="sm" className="deposit" disabled={!owner} onClick={onDeposit}>
              {t('Deposit')}
            </Button>
            <Button tone="quiet" size="sm" className="deposit" disabled={!owner} onClick={onWithdraw}>
              {t('Withdraw')}
            </Button>
          </span>
        </div>
      </InPanelHead>
      {access ? <p className="ac-note">{t(access === 'review' ? 'Venue account review' : 'Venue account verify')}</p> : null}
      {connected ? null : (
        <div className="account-step">
          <VenueWalletRow tone={access ? 'secondary' : 'primary'} />
        </div>
      )}
      {unread}
      {owner && balances ? <Holdings market={market} balances={balances} onFlatten={onFlatten} /> : null}
      {withdrawal}
      <div className="ac-folds ac-part">
        <DeskSessionLine folded />
        {connected ? <VenueWalletRow fold={{ name: s('About wallet'), note: t('Venue account note') }} /> : null}
        {subAccounts ? <Fold name={v('Sub-accounts')}>{subAccounts}</Fold> : null}
        <Fold name={t('Fee currency')}>{fees}</Fold>
      </div>
    </section>
  );
}

function Holdings({
  market,
  balances,
  onFlatten,
}: {
  market: VenueMarket;
  balances: AsOf<VenueBalance[]>;
  onFlatten: (amount: string, left: string) => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  const s = spotTicketCopy.useCopy().t;
  const clock = useClock();
  const balance = useBalance();
  const readAt = useFreshAsOf(balances);
  const rows = spotHoldings(balances.value, market);
  const cash = rows[0]!;
  const base = market.baseAsset;
  const flatten = flattenSplit(rows[1]!.free, market.lotSize);
  const cell = (name: 'free' | 'used', amount: string, asset: string) => (
    <dd data-cell={name} className="lt-num">
      {balance(displayAmount(amount))}
      <span className="lit-sr"> {asset}</span>
    </dd>
  );
  return (
    <>
      <p className="ac-balance lt-num">
        <span className="lit-sr">{s('Cash held', { asset: cash.asset })} </span>
        <span data-testid="spot-account-cash">
          {balance(displayCents(formatAmount(parseAmount(cash.free) + parseAmount(cash.locked))))} <small>{cash.asset}</small>
        </span>
      </p>
      <div className="ac-holds">
        <div className="ac-hold" aria-hidden="true">
          <span>{s('Asset')}</span>
          <span>{t('Free')}</span>
          <span>{t('Used')}</span>
        </div>
        {rows.map((row) => (
          <dl key={row.asset} className="ac-hold" data-asset={row.asset}>
            <div>
              <dt className="lit-sr">{s('Asset')}</dt>
              <dd>{row.asset}</dd>
            </div>
            <div>
              <dt className="lit-sr">{t('Free')}</dt>
              {cell('free', row.free, row.asset)}
            </div>
            <div>
              <dt className="lit-sr">{t('Used')}</dt>
              {cell('used', row.locked, row.asset)}
            </div>
          </dl>
        ))}
      </div>
      <div className="ac-flatten">
        <div className="ac-flatten-line">
          {flatten ? (
            <Button tone="secondary" size="sm" onClick={() => onFlatten(flatten.sell, flatten.left)}>
              {t('Flatten', { asset: base })}
            </Button>
          ) : null}
          {flatten ? <WhyKey label={t('What flatten does', { asset: base })}>{t('Flatten note', { asset: base })}</WhyKey> : null}
          <dl className="ac-as-of">
            <dt>{t('As of')}</dt>
            <dd className="lt-num">{clock(readAt ?? balances.asOf)}</dd>
          </dl>
        </div>
        {flatten && isAboveZero(flatten.left) ? (
          <p className="ac-note" data-testid="venue-flatten-note">
            {t('Flatten note part', {
              asset: base,
              sell: balance(displayAmount(flatten.sell)),
              left: balance(displayAmount(flatten.left)),
              lot: displayAmount(market.lotSize),
            })}
          </p>
        ) : null}
      </div>
    </>
  );
}
