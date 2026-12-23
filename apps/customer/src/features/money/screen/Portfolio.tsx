import { useContext, useMemo, useState, type ReactNode } from 'react';
import { useEventListener, useWhenSet } from '../../../shared/outside';
import { AllocationBar } from './allocation-chart';
import { t as copyText } from '../copy';
import { assetName, moneyCopy } from './copy';
import {
  dec,
  num,
  isHiddenPath,
  primarySymbolFor,
  refusalCopy,
  roundScaled,
  SCALE,
  toFixedString,
  useMarkets,
  type Loadable,
  type MarketRow,
  navigate,
} from './deps';
import { balanceEntriesHref } from './balance-entries-model';
import { allAdd, heldFor, spacesFor, type Held, type Spaces } from './held-breakdown';
import { setAsideLabel, setAsideWhat } from './set-aside';
import { InfoTip } from './InfoTip';
import { buyHref } from './links';
import { TRADE_HISTORY_HREF } from '../../../shared/trade-history';
import { clockTime } from '../../../shared/time';
import {
  SUMMARY_INTERVAL,
  useAssetBalances,
  useLockSplits,
  moneyUnitOf,
  useDisplayRate,
  type DisplayRate,
  useMoneyPortfolio,
  useNamedAccounts,
  type MoneyRow,
  type MoneyView,
  type NamedAccount,
} from './portfolio-source';
import { DerivedTotalNote } from './total-note';
import { USD_UNIT, UnitContext, changeText, useValueText, type ValueUnit } from './display-unit';
import { Movers, spokenOf } from './Movers';
import { fmtCoinPrice } from './price-text';
import { ValuationNote } from './ValuationNote';
import { HoldingsChange } from './HoldingsChange';
import { ChangeLine, HeroTotal, Shown, btcParts, signOf, usdParts } from './money-parts';
import { Coin, AppScope, Skel, HeroBalance, ActionBar, Fail, IconKey, Key, Note, PickSelect } from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-money.css';
import { PartnerAccount } from './WhereItSits';
import { usePartnerRead } from './standing-data';
import { savePreferences, usePreferences } from '../../../shared/preferences';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

function useChangeText(): (usd: string | null, pct: string | null) => string {
  const unit = useContext(UnitContext);
  return (usd, pct) => changeText(unit, usd, pct, num.moneyChange, num.percent);
}

const PILLS = [
  { id: 'Buy', href: () => buyHref(null, null, false) },
  { id: 'Sell', href: () => buyHref(null, null, true) },
  { id: 'Convert', href: () => (isHiddenPath('/trade/convert') ? null : '/trade/convert') },
  { id: 'Send', href: () => (isHiddenPath('/pay/send') ? null : '/pay/send') },
  { id: 'Receive', href: () => (isHiddenPath('/pay/receive') ? null : '/pay/receive') },
] as const;
type PillId = (typeof PILLS)[number]['id'];
type PillMode = 'normal' | 'empty' | 'refused';
const PILLS_FOR: Record<PillMode, readonly PillId[] | null> = { normal: null, empty: ['Receive'], refused: ['Receive'] };

function livePills(mode: PillMode) {
  const wanted = PILLS_FOR[mode];
  const ordered = wanted ? wanted.map((id) => PILLS.find((pill) => pill.id === id)!) : PILLS;
  return ordered.flatMap((pill) => {
    const href = pill.href();
    return href ? [{ id: pill.id, href }] : [];
  });
}

function ActionPills({ mode, loading }: { mode: PillMode; loading: boolean }) {
  const { t } = moneyCopy.useCopy();
  const pills = livePills(mode);
  return (
    <nav data-testid="money-actions" inert={loading} aria-label={t('Actions')}>
      <ActionBar
        label={t('Actions')}
        actions={pills.map(({ id, href }) => ({
          id,
          disabled: loading,
          href,
          label: t(id),
          icon: ({ Buy: 'deposit', Sell: 'withdraw', Convert: 'swap', Send: 'send', Receive: 'money' } as const)[id],
          onPress: () => navigate(href),
        }))}
      />
    </nav>
  );
}

function cents(value: string | null): string | null {
  const parsed = dec(value);
  return parsed === null ? null : toFixedString(roundScaled(parsed, 2), 2);
}

function satoshis(value: string | null): string | null {
  const parsed = dec(value);
  return parsed === null ? null : toFixedString(roundScaled(parsed, 8), 8);
}

function Headline({ view, hidden, copy }: { view: MoneyView; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  const { timeZone, displayCurrency } = usePreferences();
  const inBtc = useContext(UnitContext).code === 'BTC';
  const btcMissing = displayCurrency === 'BTC' && view.source === 'server' && !inBtc;
  const since = view.windowStart;
  const changeLabel =
    since !== null
      ? t('Since {time}', { time: clockTime(since, timeZone) })
      : view.source === 'derived'
        ? t('Today, from price moves')
        : t('Today');
  const unpriced = view.unpriced.length;
  const value = useValueText();
  const change = useChangeText();
  const hasCrypto = (dec(view.cryptoUsd) ?? 0n) > 0n;
  const btcTotal = inBtc ? satoshis(view.btc!.total) : null;
  const usdTotal = cents(view.totalUsd);
  return (
    <>
      <div data-testid="money-total">
        <HeroTotal
          parts={btcTotal !== null ? btcParts(btcTotal) : usdTotal !== null ? usdParts(usdTotal) : null}
          hidden={hidden}
          unknownLabel={t('Total unknown')}
        />
      </div>
      {inBtc ? (
        <p data-testid="money-note" className="lt-hint">
          {hidden ? t('Shown in BTC hidden') : t('Shown in BTC', { usd: view.totalUsd ? `$${cents(view.totalUsd)}` : '—' })}
        </p>
      ) : null}
      {btcMissing ? (
        <p data-testid="money-note" className="lt-hint">
          {t('BTC price missing')}
        </p>
      ) : null}
      {view.cashUsd !== null && view.cryptoUsd !== null ? (
        <p className="lt-hint" data-testid="total-split">
          <span data-part="cash">
            {t('Cash')} <Shown text={value(view.cashUsd)} hidden={hidden} />
          </span>
          {' · '}
          <span data-part="crypto">
            {t('Crypto')} <Shown text={value(view.cryptoUsd)} hidden={hidden} />
          </span>
        </p>
      ) : null}
      {view.change24hUsd !== null && hasCrypto ? (
        <p data-testid="money-change" className="lt-actions">
          <ChangeLine
            text={change(view.change24hUsd, view.change24hPct)}
            sign={signOf(view.change24hUsd)}
            hidden={hidden}
            spoken={spokenOf(copy)}
          />
          <span className="lt-hint">{changeLabel}</span>
          <InfoTip text={t('Today change rule')} label={t('Today change rule label')} />
        </p>
      ) : null}
      <DerivedTotalNote source={view.source} className="lt-hint" />
      {unpriced > 0 ? (
        <p data-testid="money-note" className="lt-hint">
          {unpriced === 1 ? t('Asset not counted') : t('Assets not counted', { count: unpriced })}
          <InfoTip text={t('Not counted list', { assets: view.unpriced.join(', ') })} label={t('Not counted label')} />
        </p>
      ) : null}
    </>
  );
}

function isSmall(row: MoneyRow): boolean {
  const value = dec(row.usdValue);
  return value !== null && value < SCALE;
}

function RowActions({ row, markets, copy }: { row: MoneyRow; markets: Loadable<MarketRow[]>; copy: Copy }) {
  const { t } = copy;
  const symbol = markets.status === 'ready' ? primarySymbolFor(row.asset, markets.data) : null;
  const buy = symbol ? buyHref(row.asset, symbol, false) : null;
  const sell = symbol ? buyHref(row.asset, symbol, true) : null;
  const send = isHiddenPath('/pay/send') ? null : `/pay/send?asset=${encodeURIComponent(row.asset)}`;
  const convert = row.class === 'cash' && !isHiddenPath('/trade/convert') ? `/trade/convert?from=${encodeURIComponent(row.asset)}` : null;
  const items = [
    { id: 'Convert', href: convert, label: t('Convert {asset}', { asset: row.asset }) },
    { id: 'Buy', href: buy, label: t('Buy {asset}', { asset: row.asset }) },
    { id: 'Sell', href: sell, label: t('Sell {asset}', { asset: row.asset }) },
    { id: 'Send', href: send, label: t('Send {asset}', { asset: row.asset }) },
  ] as const;
  return (
    <div data-testid="money-row__actions" className="lt-actions">
      {items.map((item) =>
        item.href ? (
          <a key={item.id} className="lt-row-link" href={item.href} aria-label={item.label}>
            {t(item.id)}
          </a>
        ) : null,
      )}
    </div>
  );
}

function claimsTitle(held: Held, copy: Copy, holds: boolean, hidden: boolean): string | undefined {
  const claims = held.claims.filter((claim) => (claim.kind === 'hold') === holds);
  return hidden || claims.length === 0
    ? undefined
    : claims.map((claim) => `${setAsideLabel(setAsideWhat(claim.kind, claim.purpose), copy)}: ${claim.amount}`).join('\n');
}

function HeldCells({ held, hidden }: { held: Held; hidden: boolean }) {
  const copy = moneyCopy.useCopy();
  const show = (value: string | null) => (value === null ? null : num.holdingAmount(value));
  return (
    <>
      <td data-align="end" data-col="available" data-label={copy.t('Available')}>
        <Shown slot="amount" text={show(held.available)} hidden={hidden} />
      </td>
      <td data-align="end" data-col="in-orders" data-label={copy.t('In orders')} title={claimsTitle(held, copy, true, hidden)}>
        <Shown slot="amount" text={show(held.inOrders)} hidden={hidden} />
      </td>
      <td data-align="end" data-col="locked" data-label={copy.t('Locked')} title={claimsTitle(held, copy, false, hidden)}>
        <Shown slot="amount" text={show(held.locked)} hidden={hidden} />
      </td>
      <td data-align="end" data-col="in-spaces" data-label={copy.t('In spaces')}>
        <Shown slot="amount" text={show(held.inSpaces)} hidden={hidden} />
      </td>
    </>
  );
}

function CoinRow({
  row,
  hidden,
  markets,
  copy,
  held,
}: {
  row: MoneyRow;
  hidden: boolean;
  markets: Loadable<MarketRow[]>;
  copy: Copy;
  held: Held;
}) {
  const name = assetName(row.asset, copy);
  const cash = row.class === 'cash';
  const value = useValueText();
  const change = useChangeText();
  const today = row.usdChange24h === null || cash ? null : change(row.usdChange24h, row.changeRatio);
  const amount = `${num.holdingAmount(row.amount)} ${row.asset}`;
  return (
    <tr data-testid="money-row" data-asset={row.asset}>
      <td data-label={copy.t('Coin')}>
        <span className="lt-cell-name">
          <Coin asset={row.asset} />
          <span data-testid="money-coin__text">
            <span>
              <span>{row.asset}</span>
              {row.share !== null ? <span data-col="share">· {num.share(row.share)}</span> : null}
            </span>
            {name ? <span className="lt-hint">{name}</span> : null}
          </span>
        </span>
      </td>
      <td data-align="end" data-label={copy.t('Amount')}>
        <a
          data-testid="money-num__entries"
          className="lt-row-link"
          href={balanceEntriesHref(row.asset)}
          title={copy.t('See the entries', { asset: row.asset })}
          aria-label={
            hidden ? copy.t('See the entries', { asset: row.asset }) : copy.t('Amount, see the entries', { amount, asset: row.asset })
          }
        >
          <Shown slot="amount" text={amount} hidden={hidden} />
        </a>
      </td>
      <td
        data-align="end"
        data-col="price"
        data-label={copy.t('Price')}
        title={row.priceUsd === null ? copy.t('No price published') : undefined}
      >
        {row.priceUsd === null ? '—' : fmtCoinPrice(row.priceUsd)}
      </td>
      <td
        data-testid="money-cell--value"
        data-align="end"
        data-col="value"
        data-label={copy.t('Value')}
        title={row.usdValue === null ? copy.t('No price published') : undefined}
      >
        <Shown text={value(row.usdValue)} hidden={hidden} />
      </td>
      <td data-testid="money-cell--today" data-align="end" data-label={copy.t('Today')}>
        <ChangeLine text={today} sign={signOf(row.usdChange24h)} hidden={hidden} spoken={spokenOf(copy)} />
      </td>
      <HeldCells held={held} hidden={hidden} />
      <td>
        <RowActions row={row} markets={markets} copy={copy} />
      </td>
    </tr>
  );
}

function CoinTable({
  rows,
  hidden,
  markets,
  copy,
  head,
  helds,
  label,
}: {
  rows: MoneyRow[];
  hidden: boolean;
  markets: Loadable<MarketRow[]>;
  copy: Copy;
  head: boolean;
  helds: ReadonlyMap<string, Held>;
  label: string;
}) {
  const { t } = copy;
  return (
    <div data-testid="money-table" className="lt-table-scroll" role="region" tabIndex={0} aria-label={label}>
      <table className="lt-table">
        {head ? (
          <thead>
            <tr>
              <th scope="col">{t('Coin')}</th>
              <th scope="col" data-align="end">
                {t('Amount')}
              </th>
              <th scope="col" data-align="end">
                {t('Price')}
              </th>
              <th scope="col" data-testid="money-cell--value" data-align="end">
                {t('Value')}
              </th>
              <th scope="col" data-testid="money-cell--today" data-align="end">
                {t('Today')}
              </th>
              <th scope="col" data-align="end">
                {t('Available')}
              </th>
              <th scope="col" data-align="end">
                {t('In orders')}
              </th>
              <th scope="col" data-align="end">
                {t('Locked')}
              </th>
              <th scope="col" data-align="end">
                {t('In spaces')}
              </th>
              <th scope="col">
                <span className="lt-sr">{t('Actions')}</span>
              </th>
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row) => (
            <CoinRow key={row.asset} row={row} hidden={hidden} markets={markets} copy={copy} held={helds.get(row.asset)!} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function heldNote(spaces: Spaces, adds: boolean | null, t: Copy['t']): string | null {
  if (spaces.state === 'unavailable') return t('Spaces figure missing');
  if (spaces.state === 'not-in-amount') return t('Spaces left out of amount');
  if (adds === false) return t('Held read apart');
  return null;
}

function HoldingsCard({
  id,
  title,
  total,
  rows,
  hidden,
  markets,
  copy,
  collapseSmall,
  helds,
  note,
}: {
  id: 'cash' | 'crypto';
  title: string;
  total: string | null;
  rows: MoneyRow[];
  hidden: boolean;
  markets: Loadable<MarketRow[]>;
  copy: Copy;
  collapseSmall?: boolean;
  helds: ReadonlyMap<string, Held>;
  note: string | null;
}) {
  const { t } = copy;
  const small = collapseSmall ? rows.filter(isSmall) : [];
  const main = small.length > 0 && small.length < rows.length ? rows.filter((row) => !isSmall(row)) : rows;
  const folded = main === rows ? [] : small;
  const value = useValueText();
  return (
    <section id={id} data-testid="money-card" className="lt-stack" aria-labelledby={`money-${id}-title`}>
      <header data-testid="money-card__head" className="lt-title-row">
        <h2 id={`money-${id}-title`}>{title}</h2>
        <Shown testId="money-card__total" text={value(total)} hidden={hidden} />
      </header>
      <CoinTable rows={main} hidden={hidden} markets={markets} copy={copy} head helds={helds} label={title} />
      {folded.length > 0 ? (
        <details data-testid="money-small" className="app-moneyfold">
          <summary>
            {t('Small balances')}{' '}
            <span className="app-label app-t2">
              {folded.length === 1 ? t('1 coin under $1') : t('{count} coins under $1', { count: folded.length })}
            </span>
          </summary>
          <div>
            <CoinTable rows={folded} hidden={hidden} markets={markets} copy={copy} head={false} helds={helds} label={t('Small balances')} />
          </div>
        </details>
      ) : null}
      {note ? (
        <p className="lt-hint" data-testid="held-note">
          {note}
        </p>
      ) : null}
    </section>
  );
}

function Accounts({ accounts, hidden, copy }: { accounts: NamedAccount[]; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  return (
    <section id="accounts" data-testid="money-card" className="lt-stack" aria-labelledby="money-accounts-title">
      <header data-testid="money-card__head" className="lt-title-row">
        <h2 id="money-accounts-title">{t('Your accounts')}</h2>
      </header>
      <p className="lt-hint">{t('Your accounts note')}</p>
      <ul className="lt-rows">
        {accounts.map((account) => (
          <li key={account.id} data-testid="money-accounts__row">
            <span className="lt-actions">
              <Coin asset={account.asset} />
              <span>{account.name}</span>
              <Shown slot="amount" text={`${num.holdingAmount(account.balance)} ${account.asset}`} hidden={hidden} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Portfolio() {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances, displayCurrency, timeZone } = usePreferences();
  const [scope, setScope] = useState('combined');
  const portfolio = useMoneyPortfolio(scope, moneyUnitOf(displayCurrency));
  const scoped = scope !== 'combined';
  const balances = useAssetBalances(portfolio.status === 'ready');
  const lockSplit = useLockSplits(portfolio.status === 'ready');
  const markets = useMarkets();
  const accounts = useNamedAccounts();
  const atPartner = usePartnerRead().state !== 'none';

  const view = portfolio.status === 'ready' ? portfolio.data : null;
  const btc = displayCurrency === 'BTC' ? view?.btc : null;
  const unit: ValueUnit = btc?.total != null && btc.priceUsd != null ? { code: 'BTC', priceUsd: btc.priceUsd } : USD_UNIT;
  const rate = useDisplayRate(displayCurrency);
  const cashRows = useMemo(() => view?.rows.filter((row) => row.class === 'cash') ?? [], [view]);
  const cryptoRows = useMemo(() => view?.rows.filter((row) => row.class === 'crypto') ?? [], [view]);

  const scrollToCard = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  };
  useWhenSet(view ? 'cards' : null, scrollToCard);
  useEventListener(view ? window : null, 'hashchange', scrollToCard);

  const spaces = useMemo(() => spacesFor(accounts, view?.source ?? 'server'), [accounts, view?.source]);
  const heldAccounts = useMemo(
    () =>
      accounts.status === 'ready'
        ? accounts.data.filter((account) => {
            const held = dec(account.balance);
            return held === null || held > 0n;
          })
        : [],
    [accounts],
  );
  const helds = useMemo(
    () =>
      new Map(
        (view?.rows ?? []).map((row) => [
          row.asset,
          scoped
            ? heldFor(row.asset, row.amount, undefined, { state: 'unavailable', byAsset: new Map() }, undefined)
            : heldFor(
                row.asset,
                row.amount,
                balances.status === 'ready' ? (balances.data[row.asset] ?? { free: '0', used: '0', total: '0' }) : undefined,
                spaces,
                lockSplit.status === 'ready' ? lockSplit.data : lockSplit.status === 'empty' ? {} : undefined,
              ),
        ]),
      ),
    [view, balances, spaces, lockSplit, scoped],
  );
  const note = !scoped ? heldNote(spaces, allAdd([...helds.values()]), t) : null;
  const noteFirst = cashRows.length > 0 ? 'cash' : 'crypto';
  const mode: PillMode = portfolio.status === 'refused' ? 'refused' : portfolio.status === 'empty' ? 'empty' : 'normal';
  const buyTarget = buyHref(null, null, false);

  const loading = portfolio.status === 'loading';
  const label = (
    <div data-testid="money-label" className="app-balance__label">
      <span className="app-label app-t2">{t('Est. total value')}</span>
      <IconKey
        icon="eye"
        label={hideBalances ? t('Show balances') : t('Hide balances')}
        pressed={hideBalances}
        onPress={() => savePreferences({ hideBalances: !hideBalances })}
      />
      <InfoTip text={t('Total value rule')} label={t('How the total is worked out')} side="right" />
    </div>
  );
  let failure: ReactNode = null;
  if (portfolio.status === 'error') {
    failure = (
      <div data-testid="money-state" data-slot="state-block" data-kind="error">
        <Fail
          name={t('Couldn’t load your balance')}
          action={
            <Key variant="grey" onClick={portfolio.retry}>
              {t('Try again')}
            </Key>
          }
        />
      </div>
    );
  } else if (portfolio.status === 'refused') {
    const words = refusalCopy(portfolio.code, portfolio);
    failure = (
      <div data-testid="money-state" data-slot="state-block" data-kind="refused">
        <Fail
          name={words.title}
          action={
            words.action && (
              <Key variant="grey" href={words.action.href}>
                {words.action.label}
              </Key>
            )
          }
          sub={
            <>
              {words.body ?? ''}
              {words.reference ? ` ${words.reference}` : ''}
            </>
          }
        />
      </div>
    );
  }
  const hero = (
    <div data-testid="money-head" className="app-balance-stack">
      {label}
      {loading ? (
        <>
          <span aria-hidden="true" className="app-hero app-skel__bar" />
          <span aria-hidden="true" className="app-skel__bar" />
          <span aria-hidden="true" className="app-skel__bar" />
          <span aria-hidden="true" className="app-skel__bar" />
        </>
      ) : view ? (
        <Headline view={view} hidden={hideBalances} copy={copy} />
      ) : portfolio.status === 'empty' && !atPartner ? (
        <div data-testid="money-total">
          <HeroTotal parts={usdParts('0')} hidden={hideBalances} unknownLabel={t('Total unknown')} />
        </div>
      ) : (
        failure
      )}
      {!loading && <NoRateNote currency={displayCurrency} rate={rate} copy={copy} />}
    </div>
  );

  let body;
  if (portfolio.status === 'loading' || failure) {
    body = null;
  } else if ((portfolio.status === 'empty' || !view) && atPartner) {
    body = <PartnerAccount />;
  } else if (portfolio.status === 'empty' || !view) {
    body = (
      <>
        <div data-testid="money-state" data-slot="state-block" data-kind="empty">
          <Note
            name={t('Nothing held')}
            sub={t('Nothing held body')}
            keys={
              buyTarget ? (
                <Key variant="lime" href={buyTarget}>
                  {t('Buy crypto')}
                </Key>
              ) : undefined
            }
          />
        </div>
        {!scoped && portfolio.status === 'empty' ? <HoldingsChange hidden={hideBalances} /> : null}
      </>
    );
  } else {
    body = (
      <>
        {cashRows.length > 0 ? (
          <HoldingsCard
            id="cash"
            title={t('Cash')}
            total={view.cashUsd}
            rows={cashRows}
            hidden={hideBalances}
            markets={markets}
            copy={copy}
            helds={helds}
            note={noteFirst === 'cash' ? note : null}
          />
        ) : null}
        {cryptoRows.length > 0 ? (
          <HoldingsCard
            id="crypto"
            title={t('Crypto')}
            total={view.cryptoUsd}
            rows={cryptoRows}
            hidden={hideBalances}
            markets={markets}
            copy={copy}
            collapseSmall
            helds={helds}
            note={noteFirst === 'crypto' ? note : null}
          />
        ) : null}
        <ValuationNote view={view} copy={copy} refreshMs={SUMMARY_INTERVAL} timeZone={timeZone} />
        {!scoped ? <HoldingsChange hidden={hideBalances} /> : null}
        {!scoped ? <PartnerAccount /> : null}
        {!scoped && heldAccounts.length > 0 ? <Accounts accounts={heldAccounts} hidden={hideBalances} copy={copy} /> : null}
        {isHiddenPath('/money/activity') ? null : (
          <a data-testid="money-trade-history-link" className="lt-row-link" href={TRADE_HISTORY_HREF}>
            <span className="lt-stack">
              <span>{t('Trade history')}</span>
              <span className="lt-hint">{t('Trade history hint')}</span>
            </span>
          </a>
        )}
        {isHiddenPath('/money/pnl') ? null : (
          <a data-testid="money-pnl-link" className="lt-row-link" href="/money/pnl">
            <span className="lt-stack">
              <span>{t('Profit and loss')}</span>
              <span className="lt-hint">{t('Profit and loss hint')}</span>
            </span>
          </a>
        )}
      </>
    );
  }

  const watching = loading ? null : view && portfolio.status !== 'empty' ? (
    <Movers
      view={view}
      hidden={hideBalances}
      copy={copy}
      sinceLabel={
        view.windowStart !== null
          ? t('Movers since {time}', { time: clockTime(view.windowStart, timeZone) })
          : view.source === 'derived'
            ? t('Today, from price moves')
            : t('Today')
      }
    />
  ) : undefined;

  const scopeOptions = [
    { value: 'combined', label: t('All accounts') },
    { value: 'main', label: t('Main account') },
    ...(scope !== 'combined' && scope !== 'main' && !(accounts.status === 'ready' && accounts.data.some((a) => a.id === scope))
      ? [{ value: scope, label: t('This account') }]
      : []),
    ...(accounts.status === 'ready' ? accounts.data : []).map((account) => ({ value: account.id, label: account.name })),
  ];

  return (
    <UnitContext.Provider value={unit}>
      <div data-testid="if-money" aria-busy={loading || undefined} data-source={view?.source ?? undefined} data-unit={unit.code}>
        <AppScope>
          <h1 className="app-sr">{t('Money')}</h1>
          <div className="app-statement">
            <HeroBalance label={copyText('rooms.balance')} masked={hideBalances}>
              {hero}
              <ActionPills mode={mode} loading={loading} />
            </HeroBalance>
            {loading ? (
              <Skel rows={5} label={t('Money')} />
            ) : (
              <>
                <aside className="lt-stack">
                  {scoped || (accounts.status === 'ready' && accounts.data.length > 0) ? (
                    <PickSelect label={t('Accounts shown')} value={scope} onChange={setScope} options={scopeOptions} />
                  ) : null}
                  {view && portfolio.status !== 'empty' && <AllocationBar rows={view.rows} />}
                  {watching}
                </aside>
                <div className="lt-stack">{body}</div>
              </>
            )}
          </div>
        </AppScope>
      </div>
    </UnitContext.Provider>
  );
}

function NoRateNote({ currency, rate, copy }: { currency: string; rate: DisplayRate; copy: Copy }) {
  if (rate.state === 'no_rate') {
    const words = refusalCopy(rate.code);
    return (
      <p data-testid="money-note" className="lt-hint" role="status" data-refusal={rate.code}>
        {copy.t('No rate for display currency', { currency })}
        {words.reference ? <span className="lt-ref"> {words.reference}</span> : null}
      </p>
    );
  }
  if (rate.state === 'unchecked')
    return (
      <p data-testid="money-note" className="lt-hint" role="status">
        {copy.t('Display currency not checked', { currency })}
      </p>
    );
  return null;
}
