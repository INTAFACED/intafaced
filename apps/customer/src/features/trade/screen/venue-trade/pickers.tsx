import { useState, type ReactNode } from 'react';
import { Coin, DayLabel, Icon, Row, Rows, Tag, TextField } from '@intafaced/ui/app';
import { marketName, num } from '../../../../data';
import { isHiddenPath } from '../../../../app/feature-registry';
import { readWalletFunds, useOwnerReader, usePolled } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import { ListRow, SheetLine } from '../sheet-parts';
import { coinNameOf, venueTradeCopy } from './copy';
import { Chosen } from './figures';
import { cents, freeOf, inOrder, PAY, reachable, shownAmount } from './math';
import type { Trade } from './use-trade';

export type PickKind = 'coin' | 'pay' | 'from' | 'to';
const WALLET_POLL_MS = 15_000;

/** The person's own wallet's USDC, read from the network the venue takes deposits on. */
function useWalletCash(owner: string, route: VenueUp['deposit']): string | null {
  const reader = useOwnerReader(owner, route?.chainId ?? 0);
  const read = usePolled(
    async () => {
      if (!route || !reader || reader.via === 'none') return null;
      const funds = await readWalletFunds(reader.read, route, owner);
      return { ok: true as const, data: funds.token.known ? funds.token.amount : null };
    },
    `trade-wallet-cash:${owner}:${route?.token ?? ''}:${reader?.via ?? ''}`,
    WALLET_POLL_MS,
  );
  return read.data;
}

export function Picker({
  kind,
  trade,
  owner,
  status,
  onPicked,
  onDeposit,
  onWallet,
}: {
  kind: PickKind;
  trade: Trade;
  owner: string;
  status: VenueUp;
  onPicked: () => void;
  onDeposit: () => void;
  onWallet: () => void;
}) {
  const { t } = venueTradeCopy.useCopy();
  const [query, setQuery] = useState('');
  const { pairs, cash, rows, balances } = trade;
  const funding = kind === 'from' || (kind === 'pay' && trade.tab === 'buy');
  const assets =
    kind === 'coin'
      ? trade.coins
      : kind === 'to'
        ? reachable(pairs, trade.from, cash)
        : kind === 'from'
          ? inOrder([...new Set([...pairs.flatMap((p) => [p.base, p.quote]), ...cash.map((c) => c.asset)])])
          : [];
  const needle = query.trim().toLowerCase();
  const shown = assets.filter(
    (asset) =>
      asset.toLowerCase().includes(needle) ||
      marketName(asset).toLowerCase().includes(needle) ||
      (coinNameOf(asset, t) ?? '').toLowerCase().includes(needle),
  );
  const chosen = kind === 'coin' ? trade.base : kind === 'from' ? trade.from : trade.to;
  const limitOf = (asset: string): string => {
    const other = kind === 'to' ? trade.from : trade.to;
    const cap =
      pairs.find((p) => (p.base === asset && p.quote === other) || (p.quote === asset && p.base === other))?.maxPerConvert ??
      pairs.find((p) => p.base === asset || p.quote === asset)?.maxPerConvert ??
      null;
    return cap ? t('Limit per conversion', { amount: num.exact(cap.amount), asset: marketName(cap.asset) }) : t('Limit not set');
  };
  const priceOf = (asset: string): string | null => {
    const symbol = pairs.find((p) => p.base === asset && p.quote === (kind === 'to' ? (trade.partner?.via ?? trade.from) : PAY))?.symbol;
    const ticker = symbol ? rows?.[symbol] : null;
    return ticker ? (ticker.last ?? ticker.mark ?? null) : null;
  };
  const pick = (asset: string) => {
    if (asset !== chosen) {
      if (kind === 'coin') trade.pickCoin(asset);
      else if (kind === 'from') trade.pickFrom(asset);
      else trade.pickTo(asset);
    }
    onPicked();
  };
  const searchWords = kind === 'coin' ? t('Search coins') : t('Search assets');
  return (
    <>
      {kind === 'pay' ? null : (
        <div className="app-tradesheet__search">
          <TextField
            label={searchWords}
            name={searchWords}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchWords}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      )}
      <div className="app-box">
        {kind === 'pay' ? (
          <Rows>
            <li>
              <Row
                lead={<Icon name="trade" />}
                name={t('{asset} balance', { asset: PAY })}
                sub={status.test ? t('Trading account test') : t('Trading account')}
                value={cents(freeOf(balances, PAY))}
                note={t('Available')}
                trailing={<Chosen />}
                onPress={onPicked}
              />
            </li>
          </Rows>
        ) : (
          <ul className="app-rows" data-testid="picker__list">
            <DayLabel aside={kind === 'from' ? t('Balance') : t('Price')}>
              {kind === 'to'
                ? t('Can be converted from {asset}', { asset: marketName(trade.from) })
                : kind === 'from'
                  ? t('Your balances')
                  : t(trade.tab === 'sell' ? 'Coins you can sell here' : 'Coins you can buy here')}
            </DayLabel>
            {shown.map((asset) => {
              const name = coinNameOf(asset, t);
              const partner = cash.find((c) => c.asset === asset) ?? null;
              const price = priceOf(asset);
              const value =
                kind === 'from'
                  ? shownAmount(partner ? partner.available : freeOf(balances, asset), asset)
                  : price === null
                    ? '—'
                    : num.price(price);
              return (
                <ListRow
                  key={asset}
                  testId="picker__row"
                  marks={{ 'data-chosen': asset === chosen ? 'true' : undefined }}
                  lead={<Coin asset={asset} />}
                  name={
                    <>
                      {name ? `${name} · ` : null}
                      <span data-testid="picker__ticker">{marketName(asset)}</span>
                    </>
                  }
                  sub={kind === 'coin' ? (status.test ? t('Spot test') : t('Spot')) : limitOf(asset)}
                  value={value}
                  note={
                    kind === 'from'
                      ? partner
                        ? t('In your bank account')
                        : t('You have')
                      : kind === 'to' && asset === PAY
                        ? undefined
                        : t('USDC each', {
                            asset: kind === 'to' && trade.from !== PAY ? (trade.partner?.via ?? marketName(trade.from)) : PAY,
                          })
                  }
                  trailing={asset === chosen ? <Chosen /> : undefined}
                  onPress={() => pick(asset)}
                />
              );
            })}
          </ul>
        )}
        {kind !== 'pay' && shown.length === 0 ? <p className="app-pline">{t('No match', { query: query.trim() })}</p> : null}
      </div>
      {funding ? <MoneyIn owner={owner} status={status} onDeposit={onDeposit} /> : null}
      {kind === 'pay' ? null : <SheetLine>{t('Country line')}</SheetLine>}
      {kind === 'pay' || kind === 'from' ? (
        <div className="app-box">
          <Rows>
            <li>
              <Row
                lead={<Icon name="key" />}
                name={t('Open wallet and session')}
                sub={t('Wallet and session sub')}
                onPress={onWallet}
                chevron
              />
            </li>
          </Rows>
        </div>
      ) : null}
    </>
  );
}

function MoneyIn({ owner, status, onDeposit }: { owner: string; status: VenueUp; onDeposit: () => void }) {
  const { t } = venueTradeCopy.useCopy();
  const held = useWalletCash(owner, status.deposit);
  const door = (href: string, row: ReactNode) => (isHiddenPath(href) ? null : <li>{row}</li>);
  return (
    <div className="app-box">
      <Rows>
        <DayLabel>{t('Add money first')}</DayLabel>
        <li>
          <Row
            lead={<Icon name="money" />}
            name={t('Your wallet')}
            sub={t('Deposit to trading')}
            value={cents(held)}
            note={PAY}
            onPress={onDeposit}
            chevron
          />
        </li>
        {door(
          '/bank/ramps/new',
          <Row
            lead={<Icon name="bank" />}
            name={t('Card or bank')}
            sub={t('Through the partner')}
            trailing={status.test ? <Tag>{t('TEST partner')}</Tag> : undefined}
            href="/bank/ramps/new"
            chevron
          />,
        )}
        {door(
          '/wallet/receive',
          <Row lead={<Icon name="receive" />} name={t('Another wallet')} sub={t('Send to your address')} href="/wallet/receive" chevron />,
        )}
      </Rows>
    </div>
  );
}
