import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useWallet } from '../../../protocol';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import type { AsOf, VenueBalance, VenueMarket } from '../../venue-api';
import { useFreshAsOf } from '../../venue/shared-read';
import { venueCopy } from '../../venue/venue-copy';
import { DeskSessionLine } from '../../venue/VenueSession';
import { useBalance } from '../futures/desk-view';
import { InPanelHead } from '../perps/InPanelHead';
import { spotTicketCopy } from './spot-ticket-copy';
import { VenueWalletRow, flattenSplit, useClock } from './VenueAccountPanel';
import { spotVenueCopy } from './venue-copy';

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
    <section className="spot-account" aria-label={t('Venue account')} data-testid="venue-account" data-access={access}>
      <InPanelHead>
        <div className="account-head">
          <h2 data-panel-title="">{s('Account')}</h2>
          <span className="spot-account-keys">
            <Button tone="quiet" size="sm" className="deposit" disabled={!owner} onClick={onDeposit}>
              {t('Deposit')}
            </Button>
            <Button tone="quiet" size="sm" className="deposit" disabled={!owner} onClick={onWithdraw}>
              {t('Withdraw')}
            </Button>
          </span>
        </div>
      </InPanelHead>
      {access ? <p className="account-note">{t(access === 'review' ? 'Venue account review' : 'Venue account verify')}</p> : null}
      {connected ? null : (
        <div className="account-step">
          <VenueWalletRow tone={access ? 'secondary' : 'primary'} />
        </div>
      )}
      {unread}
      {owner && balances ? <Holdings market={market} balances={balances} onFlatten={onFlatten} /> : null}
      <div className="spot-account-keys">
        <Button tone="secondary" size="sm" disabled={!owner} onClick={onWithdraw}>
          {t('Withdraw')}
        </Button>
      </div>
      {withdrawal}
      <DeskSessionLine whyFolded />
      {connected ? <VenueWalletRow fold={{ name: s('About wallet'), note: t('Venue account note') }} /> : null}
      {subAccounts ? <Fold name={v('Sub-accounts')}>{subAccounts}</Fold> : null}
      <Fold name={t('Fee currency')}>{fees}</Fold>
    </section>
  );
}

function Fold({ name, children }: { name: string; children: ReactNode }) {
  return (
    <details className="sm-risk-info">
      <summary>{name}</summary>
      {children}
    </details>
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
      <p className="account-balance lt-num">
        <span className="lit-sr">{s('Cash held', { asset: cash.asset })} </span>
        <span data-testid="spot-account-cash">
          {balance(displayCents(formatAmount(parseAmount(cash.free) + parseAmount(cash.locked))))} {cash.asset}
        </span>
      </p>
      <div className="account-overview spot-holdings">
        <div className="overview-row">
          <span className="overview-label">{t('Free')}</span>
          <span className="overview-value lt-num" data-testid="spot-account-free">
            {balance(displayCents(cash.free))} {cash.asset}
          </span>
        </div>
        <div className="spot-holding" aria-hidden="true">
          <span>{s('Asset')}</span>
          <span>{t('Free')}</span>
          <span>{t('Used')}</span>
        </div>
        {rows.map((row) => (
          <dl key={row.asset} className="spot-holding" data-asset={row.asset}>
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
      {flatten ? (
        <div className="xd-flatten">
          <Button
            tone="secondary"
            size="sm"
            title={t('Flatten note', { asset: base })}
            onClick={() => onFlatten(flatten.sell, flatten.left)}
          >
            {t('Flatten', { asset: base })}
          </Button>
          {isAboveZero(flatten.left) ? (
            <p className="lt-note" data-testid="venue-flatten-note">
              {t('Flatten note part', {
                asset: base,
                sell: balance(displayAmount(flatten.sell)),
                left: balance(displayAmount(flatten.left)),
                lot: displayAmount(market.lotSize),
              })}
            </p>
          ) : null}
        </div>
      ) : null}
      <dl className="account-note spot-as-of">
        <dt>{t('As of')}</dt>
        <dd className="lt-num">{clock(readAt ?? balances.asOf)}</dd>
      </dl>
    </>
  );
}
