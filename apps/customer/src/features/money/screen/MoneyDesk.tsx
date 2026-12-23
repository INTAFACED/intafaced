import { coinName } from '@intafaced/contracts/coin-name';
import { useMemo, type MutableRefObject, type ReactNode } from 'react';
import { Coin, Icon, IconKey, Key, LinkKey, Pairs, Pane, PaneEmpty, PaneRow, Workspace, type Pair } from '@intafaced/ui/app';
import { div, formatAmount, parseAmount } from '@intafaced/money-math';
import type { PartnerWithdrawable } from '..';
import { WalletBar, type VenueUp } from '../../trade';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { levelName, uiCopy } from '../../../shared/ui-copy';
import { moneyCopy, assetName } from './copy';
import { VALUATION_REFRESH_MS, vaultsUnavailable, type PartnerRead, type VenueRead } from './standing-data';
import { noPartner, partlyRead, someUnread } from './partner-read';
import { type PartId, type Standing, type ValuedPart } from './standing';
import type { MoneyView } from './portfolio-source';
import { StandingTotal } from './StandingTotal';
import { Shown } from './money-parts';
import { coinHref, isHiddenPath, num } from './deps';
import { WhereTiles } from './WhereTiles';
import { ValuationNote } from './ValuationNote';
import { Movers } from './Movers';
import { WhereAllocation } from './WhereAllocation';
import { venueDeskHref } from './links';
import { balanceEntriesHref } from './balance-entries-model';
import { RecentSourceActivity } from './SourceActivity';
import { Emergency, MovingNow, OwnWallet, WithdrawTo, YourLevel, type DepositsRead, type OutRead } from './WhereSide';
import { deskHoldings, type DeskHolding, type DeskHoldings } from './desk-holdings';
import { tokenUnread, type WalletNetwork } from './where-it-sits';
import type { MoveStart } from '../move/MoveMoneySheet';
import {
  MoveKeys,
  MovingLine,
  PartnerSource,
  PricesRefused,
  SPLIT_NAME,
  TodayChange,
  VenueSource,
  WalletSource,
  totalLine,
  type Polled,
  type T,
} from './WhereItSits';
import { SupportedAssets } from '../SupportedAssets';
import '@intafaced/ui/app/rooms/money.css';
import { PracticeMark } from '../../../shared/PracticeMark';

const RECENT_LINES = 8;

export type DeskTargets = MutableRefObject<Partial<Record<ValuedPart['id'], HTMLElement | null>>>;

export interface DeskProps {
  owner: string;
  connected: boolean;
  status: VenueUp;
  t: T;
  standing: Standing;
  pricesFailed: boolean;
  networks: readonly WalletNetwork[];
  venue: Polled<VenueRead>;
  partner: PartnerRead;
  withdrawals: OutRead;
  deposits: DepositsRead;
  partnerWithdrawable: PartnerWithdrawable;
  valuation: MoneyView | null;
  sinceLabel: string;
  change: ReactNode;
  targets: DeskTargets;
  onReveal: (id: ValuedPart['id']) => void;
  onWithdraw: () => void;
  onMove: (tab: MoveStart) => void;
}

export function MoneyDesk(props: DeskProps) {
  const { t, standing, venue, valuation } = props;
  const { displayCurrency, hideBalances: hidden, timeZone } = usePreferences();
  const money = moneyCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  const partial = partlyRead(props);
  const holdings = useMemo(
    () => deskHoldings(standing, venue.data?.rows ?? null, valuation, partial ? null : standing.totalUsd),
    [standing, venue.data, valuation, partial],
  );
  const register = (id: ValuedPart['id']) => (node: HTMLElement | null) => {
    props.targets.current[id] = node;
  };
  const deskHref = venueDeskHref();
  const listKnown = !partial && standing.parts.every((p) => p.elsewhere.length === 0 || holdings.rows.length > 0);
  return (
    <Workspace label={t('Desk label')} side={<DeskSide {...props} holdings={holdings} hidden={hidden} />} sideLabel={t('Desk side')}>
      <StandingTotal
        standing={standing}
        pricesFailed={props.pricesFailed}
        displayCurrency={displayCurrency}
        hidden={hidden}
        testId="assets-total"
        face="desk"
        renderDesk={({ figure, lines, partsLine }) => (
          <>
            <PaneRow cols="minmax(0,1.25fr) minmax(0,1fr)">
              <Pane
                title={t('Title')}
                level={1}
                tools={
                  <>
                    <IconKey
                      icon="eye"
                      label={hidden ? t('Show balances') : t('Hide balances')}
                      pressed={hidden}
                      onPress={() => savePreferences({ hideBalances: !hidden })}
                    />
                  </>
                }
              >
                <div className="money-desk__hero">
                  <h2 id="assets-total-title" className="money-desk__label">
                    {t('Total title')}
                    <PracticeMark />
                  </h2>
                  {figure}
                  <p className="money-desk__change">
                    {!hidden && valuation ? <TodayChange view={valuation} /> : null}
                    <MovingLine deposits={props.deposits} standing={standing} hidden={hidden} t={t} />
                  </p>
                  {!hidden && standing.unpriced.length > 0 ? (
                    <p className="money-desk__note">{t('Excluded assets', { assets: standing.unpriced.join(', ') })}</p>
                  ) : null}
                  {vaultsUnavailable(venue.data) || someUnread(props) ? (
                    <p role="status" className="money-desk__note">
                      {t('Incomplete')}
                    </p>
                  ) : props.partner.state === 'unread' && !hidden ? (
                    <p className="money-desk__note">
                      {props.partner.gap
                        ? t('Spending needs level', { level: levelName(ui, props.partner.gap.needs) })
                        : t('Spending not opened')}
                    </p>
                  ) : null}
                  {standing.parts
                    .filter((p) => !hidden && p.elsewhere.length > 0)
                    .map((p) => (
                      <p key={p.id} role="status" className="money-desk__note" data-testid="assets-elsewhere">
                        {t('Elsewhere excluded', { networks: p.elsewhere.join(', ') })}
                      </p>
                    ))}
                </div>
                {props.pricesFailed ? <PricesRefused /> : null}
                <Places standing={standing} partner={props.partner} hidden={hidden} t={t} onReveal={props.onReveal} />
              </Pane>
              <div className="money-desk__tiles">
                <WhereTiles
                  onWithdraw={() => props.onMove('withdraw')}
                  standing={standing}
                  venue={venue}
                  wallet={props.networks}
                  partner={props.partnerWithdrawable}
                  partnerAccount={props.partner}
                  deposits={props.deposits}
                  withdrawals={props.withdrawals}
                  hidden={hidden}
                  t={t}
                />
              </div>
            </PaneRow>
            <Pane
              title={t('Desk holdings title')}
              count={standing.reading || hidden || !listKnown ? undefined : holdings.rows.length}
              sub={t('Desk holdings foot')}
              flush
              testId="money-desk-holdings"
            >
              <HoldingsTable holdings={holdings} standing={standing} hidden={hidden} t={t} onMove={props.onMove} />
            </Pane>
            <details open className="money-desk__fold" data-testid="standing-worked-out">
              <summary>
                <Icon name="chev" small />
                {t('Desk sources title')}
              </summary>
              <div className="money-desk__worked">
                <PaneRow cols="minmax(0,1fr) minmax(0,1fr)">
                  <Pane
                    title={t('Accounts title')}
                    level={3}
                    tools={
                      isHiddenPath('/money/pnl') ? undefined : (
                        <a className="money-desk__tool" href="/money/pnl">
                          {t('PnL row')}
                        </a>
                      )
                    }
                  >
                    <div className="money-desk__lines">{lines}</div>
                  </Pane>
                  <div className="money-desk__lede">
                    <p data-testid="assets-lede">{totalLine(standing, t)}.</p>
                    <p>{t('Lede desk')}</p>
                    {partsLine}
                  </div>
                </PaneRow>
                <div tabIndex={-1} role="group" aria-label={t(SPLIT_NAME.venue)} className="money-desk__source" ref={register('venue')}>
                  <VenueSource
                    status={props.status}
                    read={venue}
                    valued={standing.parts.find((p) => p.id === 'venue')}
                    hidden={hidden}
                    t={t}
                    change={props.change}
                  />
                  <p className="money-desk__links">
                    {deskHref ? (
                      <a className="app-link" href={deskHref}>
                        {t('Open the desk')}
                      </a>
                    ) : null}
                    {isHiddenPath('/wallet/venue') ? null : (
                      <a className="app-link" href="/wallet/venue">
                        {t('Venue wallet room')}
                      </a>
                    )}
                  </p>
                </div>
                <div tabIndex={-1} role="group" aria-label={t(SPLIT_NAME.wallet)} className="money-desk__source" ref={register('wallet')}>
                  <WalletSource
                    owner={props.owner}
                    networks={props.networks}
                    valued={standing.parts.find((p) => p.id === 'wallet')}
                    hidden={hidden}
                    t={t}
                  />
                </div>
                {props.partner.state === 'none' ? null : (
                  <div
                    tabIndex={-1}
                    role="group"
                    aria-label={t(SPLIT_NAME.partner)}
                    className="money-desk__source"
                    ref={register('partner')}
                  >
                    <PartnerSource
                      read={props.partner}
                      valued={standing.parts.find((p) => p.id === 'partner')}
                      hidden={hidden}
                      t={t}
                      onWithdraw={props.onWithdraw}
                    />
                    <p className="money-desk__links">
                      <LinkKey onPress={() => props.onMove('pay')}>{t('Pay yourself row')}</LinkKey>
                      {isHiddenPath('/verification') ? null : (
                        <a className="app-link" href="/verification">
                          {t('Verification row')}
                        </a>
                      )}
                      {isHiddenPath('/p2p') ? null : (
                        <a className="app-link" href="/p2p">
                          {t('P2P row')}
                        </a>
                      )}
                    </p>
                  </div>
                )}
                {!hidden && standing.totalUsd !== null ? (
                  <WhereAllocation standing={standing} venueRows={venue.data?.rows ?? []}>
                    {(allocation) => (
                      <details open className="money-desk__subfold" data-testid="assets-allocation-fold">
                        <summary>
                          <Icon name="chev" small />
                          {t('Allocation fold')}
                        </summary>
                        <div>{allocation}</div>
                      </details>
                    )}
                  </WhereAllocation>
                ) : null}
                {!hidden && valuation && standing.prices ? (
                  <ValuationNote
                    view={valuation}
                    copy={money}
                    refreshMs={VALUATION_REFRESH_MS}
                    timeZone={timeZone}
                    priceSourceNote={money.t('Valuation price sources', {
                      published: standing.prices.source,
                      venue: props.status.venue.displayName,
                    })}
                  />
                ) : null}
                {valuation ? <Movers view={valuation} hidden={hidden} copy={money} sinceLabel={props.sinceLabel} /> : null}
              </div>
            </details>
          </>
        )}
      />
      {!hidden && !props.pricesFailed && !standing.reading && !standing.prices && standing.unpriced.length > 0 ? (
        <p className="money-desk__note" data-testid="assets-no-price-note">
          {t('No price note')}
        </p>
      ) : null}
    </Workspace>
  );
}

function placeValue(part: ValuedPart, unopened: boolean, hidden: boolean, t: T): ReactNode {
  if (hidden) return <Shown text={null} hidden />;
  if (part.state === 'reading') return t('Reading');
  if (part.state === 'unread') return t(unopened && part.id === 'partner' ? 'Not opened' : 'Unavailable');
  if (part.valueUsd !== null) return <Shown text={num.money(part.valueUsd)} hidden={false} />;
  if (part.rows.length === 0)
    return part.missing.length + part.elsewhere.length > 0 ? t('Unavailable') : <Shown text={num.money('0')} hidden={false} />;
  const only = part.rows.length === 1 ? part.rows[0] : undefined;
  return only ? <Shown text={`${num.coin(only.amount)} ${coinName(only.asset)}`} hidden={false} /> : t('Not valued');
}

function Places({
  standing,
  partner,
  hidden,
  t,
  onReveal,
}: {
  standing: Standing;
  partner: PartnerRead;
  hidden: boolean;
  t: T;
  onReveal: (id: ValuedPart['id']) => void;
}) {
  const whole = partlyRead({ standing, partner }) ? null : standing.totalUsd;
  const total = whole === null ? 0n : parseAmount(whole);
  const shareOf = (part: ValuedPart) =>
    !hidden && part.valueUsd !== null && total > 0n ? formatAmount(div(parseAmount(part.valueUsd), total, 'half-up')) : null;
  const parts = standing.parts;
  if (parts.length === 0) return null;
  return (
    <div className="ws-shares money-desk__places" role="group" aria-label={t('Desk places')}>
      <ul>
        {parts.map((part, index) => {
          const share = shareOf(part);
          return (
            <li key={part.id} data-place={part.id}>
              <i data-part={index % 5} />
              {part.id === 'moving' ? (
                <span>{t(SPLIT_NAME.moving)}</span>
              ) : (
                <LinkKey onPress={() => onReveal(part.id)}>{t(SPLIT_NAME[part.id])}</LinkKey>
              )}
              <b className="app-num">{placeValue(part, noPartner(partner), hidden, t)}</b>
              {share !== null ? <small className="app-num">{num.share(share)}</small> : null}
            </li>
          );
        })}
      </ul>
      {hidden ? null : (
        <div className="ws-sharebar" aria-hidden="true">
          {parts.map((part, index) => {
            const share = shareOf(part);
            return share !== null && /[1-9]/.test(share) ? (
              <i key={part.id} data-part={index % 5} style={{ flexGrow: Math.max(Number(share), 0.004) }} />
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}

function amountCell(amount: string | null, hidden: boolean, testCell: string, label: string, none: string) {
  const empty = amount === null || !/[1-9]/.test(amount);
  return (
    <td data-cell={testCell} data-label={label} className="app-num" data-empty={empty || undefined}>
      {empty ? none : <Shown text={num.coin(amount)} hidden={hidden} slot="amount" />}
    </td>
  );
}

function HoldingsTable({
  holdings,
  standing,
  hidden,
  t,
  onMove,
}: {
  holdings: DeskHoldings;
  standing: Standing;
  hidden: boolean;
  t: T;
  onMove: (tab: MoveStart) => void;
}) {
  const money = moneyCopy.useCopy();
  const hasPartner = standing.parts.some((p) => p.id === 'partner');
  if (hidden)
    return (
      <p className="money-desk__masked">
        <Shown text={null} hidden />
      </p>
    );
  const places = standing.parts.filter((p) => p.id !== 'moving');
  const missingIn = (row: DeskHolding) =>
    new Map(
      places
        .filter((p) => p.id !== 'wallet' || (!row.perp && !row.vault))
        .filter((p) => !p.unopened && (p.state !== 'read' || p.anyMissing || tokenUnread(p.missing, row.asset)))
        .map((p) => [p.id, p.state === 'reading' ? 'Reading' : 'Desk ready unknown'] as const),
    );
  const elsewhere = places.flatMap((p) => p.elsewhere);
  if (holdings.rows.length === 0)
    return standing.reading ? (
      <PaneEmpty>{t('Desk holdings reading')}</PaneEmpty>
    ) : places.some((p) => !p.unopened && (p.state !== 'read' || p.missing.length > 0)) ? (
      <PaneEmpty>{t('Desk holdings unread')}</PaneEmpty>
    ) : elsewhere.length > 0 ? (
      <PaneEmpty>{t('Desk holdings elsewhere', { networks: elsewhere.join(', ') })}</PaneEmpty>
    ) : (
      <PaneEmpty
        action={
          <Key variant="line" onPress={() => onMove('deposit')}>
            {t('Move deposit')}
          </Key>
        }
      >
        {t('Desk holdings empty')}
      </PaneEmpty>
    );
  const heads: { label: string; col?: string }[] = [
    { label: t('Desk col asset') },
    { label: t('Desk col price'), col: 'price' },
    { label: t('Desk col day'), col: 'day' },
    { label: t('Desk col wallet') },
    { label: t('Desk col free') },
    { label: t('Desk col locked') },
    ...(hasPartner ? [{ label: t('Desk col spending') }] : []),
    { label: t('Desk col value') },
    { label: t('Desk col share') },
  ];
  return (
    <div className="money-desk__scroll" role="region" aria-label={t('Desk holdings label')} tabIndex={0}>
      <table className="money-desk__table" data-partner={hasPartner || undefined}>
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head.label} scope="col" data-col={head.col}>
                {head.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {holdings.rows.map((row) => (
            <HoldingRow
              key={row.key}
              row={row}
              hidden={hidden}
              hasPartner={hasPartner}
              missing={missingIn(row)}
              walletPartly={elsewhere.length > 0}
              t={t}
              name={assetName(row.shown, money)}
            />
          ))}
        </tbody>
        {!hidden && holdings.lockedUsd !== null && /[1-9]/.test(holdings.lockedUsd) ? (
          <tfoot>
            <tr>
              <th scope="row">{t('Desk locked value')}</th>
              <td data-col="price" />
              <td data-col="day" />
              <td />
              <td />
              <td className="app-num">{num.money(holdings.lockedUsd)}</td>
              {hasPartner ? <td /> : null}
              <td />
              <td />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function HoldingRow({
  row,
  hidden,
  hasPartner,
  missing,
  walletPartly,
  t,
  name,
}: {
  row: DeskHolding;
  hidden: boolean;
  hasPartner: boolean;
  /** The places whose amount isn't here, each with the word for it: still being read, or not known. */
  missing: ReadonlyMap<PartId, 'Reading' | 'Desk ready unknown'>;
  /** Another network of the wallet was not read, so a coin with no amount here may still be there. */
  walletPartly: boolean;
  t: T;
  name: string | null;
}) {
  const none = (part: PartId) =>
    t(missing.get(part) ?? (part === 'wallet' && walletPartly && !row.perp && !row.vault ? 'Desk ready unknown' : 'Desk none'));
  const change = row.changeRatio;
  const trend = change === null ? undefined : num.trend(change) === 'gain' ? 'gain' : num.trend(change) === 'loss' ? 'loss' : undefined;
  const coin = row.perp || row.vault ? null : coinHref(row.shown);
  const entries = row.places.includes('venue')
    ? `${balanceEntriesHref(row.asset)}?source=venue`
    : row.places[0]
      ? `${balanceEntriesHref(row.asset)}?source=${row.places[0]}`
      : null;
  const sub = row.vault
    ? t('Desk vault', { vault: row.vault.slice(0, 10) })
    : row.perp
      ? t('Perp account')
      : name && name !== row.shown
        ? name
        : null;
  const share = row.share === null ? null : Number(row.share);
  return (
    <tr data-holding={row.key}>
      <th scope="row">
        <span className="money-desk__asset">
          <Coin asset={row.shown} />
          <span>
            {coin ? <a href={coin}>{row.shown}</a> : <b>{row.shown}</b>}
            {sub ? <small data-name={row.vault || row.perp ? undefined : ''}>{sub}</small> : null}
          </span>
          {entries ? (
            <a
              className="money-desk__entries"
              href={entries}
              aria-label={t('Entries link label', { asset: row.shown, source: row.places.join(', ') })}
            >
              <Icon name="help" small />
            </a>
          ) : null}
        </span>
      </th>
      <td className="app-num" data-col="price">
        {row.priceUsd === null ? t('No price published') : num.priceUsd(row.priceUsd)}
      </td>
      <td className="app-num" data-col="day" data-trend={trend}>
        {change === null ? (
          <>
            <span aria-hidden="true">{t('Desk none')}</span>
            <span className="app-sr">{t('Desk ready unknown')}</span>
          </>
        ) : (
          num.move(change)
        )}
      </td>
      {amountCell(row.wallet, hidden, 'wallet', t('Desk col wallet'), none('wallet'))}
      {amountCell(row.free, hidden, 'free', t('Desk col free'), none('venue'))}
      {amountCell(row.locked, hidden, 'locked', t('Desk col locked'), none('venue'))}
      {hasPartner ? amountCell(row.spending, hidden, 'spending', t('Desk col spending'), none('partner')) : null}
      <td className="app-num money-desk__value">
        {missing.size > 0 ? (
          t([...missing.values()].includes('Desk ready unknown') ? 'Desk ready unknown' : 'Reading')
        ) : row.valueUsd === null ? (
          t('Not valued')
        ) : (
          <Shown text={num.money(row.valueUsd)} hidden={hidden} />
        )}
      </td>
      <td className="app-num money-desk__share">
        {share === null || hidden ? (
          t('Desk none')
        ) : (
          <>
            <span>{num.share(row.share)}</span>
            <i aria-hidden="true">
              <i style={{ flexGrow: Math.min(Math.max(share, 0.01), 1) }} />
              <i style={{ flexGrow: 1 - Math.min(Math.max(share, 0.01), 1) }} />
            </i>
          </>
        )}
      </td>
    </tr>
  );
}

function Ready({
  holdings,
  standing,
  partner,
  unopened,
  hidden,
  t,
}: {
  holdings: DeskHoldings;
  standing: Standing;
  partner: PartnerWithdrawable;
  unopened: boolean;
  hidden: boolean;
  t: T;
}) {
  const state = (id: ValuedPart['id']) => standing.parts.find((p) => p.id === id);
  const figure = (id: 'wallet' | 'venue'): ReactNode => {
    const part = state(id);
    if (hidden) return <Shown text={null} hidden />;
    if (!part || part.state === 'reading') return t('Reading');
    if (part.state === 'unread') return t('Desk ready unknown');
    const value = holdings.withdrawableUsd[id];
    if (value === undefined) return t('Desk ready unknown');
    if (value === null) return t('Desk ready no price');
    return /[1-9]/.test(value) ? <Shown text={num.money(value)} hidden={false} /> : t('Desk ready none');
  };
  const partnerFigure = (): ReactNode => {
    if (hidden) return <Shown text={null} hidden />;
    if (partner.state === 'reading') return t('Reading');
    if (partner.state !== 'read') return t('Desk ready unknown');
    const held = partner.rows.filter((row) => row.amount === null || /[1-9]/.test(row.amount));
    if (held.length === 0) return t('Desk ready none');
    return held
      .map((row) => (row.amount === null ? `${t('Desk ready unknown')} ${row.asset}` : `${num.coin(row.amount)} ${row.asset}`))
      .join(', ');
  };
  const items: Pair[] = [
    { key: 'wallet', label: t('Desk ready wallet'), value: figure('wallet') },
    { key: 'venue', label: t('Desk ready venue'), value: figure('venue') },
    ...(unopened || partner.state === 'none' ? [] : [{ key: 'partner', label: t('Desk ready partner'), value: partnerFigure() }]),
  ];
  return (
    <div className="money-desk__ready">
      <h3 className="money-desk__label">{t('Desk ready title')}</h3>
      <Pairs items={items} label={t('Desk ready title')} />
    </div>
  );
}

function DeskLinks({ t }: { t: T }) {
  const links = [
    ...(isHiddenPath('/uc/assets') ? [] : [{ href: '/uc/assets', label: t('Supported assets') }]),
    ...(isHiddenPath('/uc/withdraw/address') ? [] : [{ href: '/uc/withdraw/address', label: t('Desk addresses') }]),
    ...(isHiddenPath('/bank/limits') ? [] : [{ href: '/bank/limits', label: t('Desk limits') }]),
  ];
  if (links.length === 0) return null;
  return (
    <p className="money-desk__links">
      {links.map((link) => (
        <a key={link.href} className="app-link" href={link.href}>
          {link.label}
        </a>
      ))}
    </p>
  );
}

function DeskSide(props: DeskProps & { holdings: DeskHoldings; hidden: boolean }) {
  const { t, hidden } = props;
  return (
    <>
      <Pane title={t('Desk move title')} sub={t('Desk move sub')} testId="money-desk-move">
        <div className="money-desk__move">
          <MoveKeys t={t} onMove={props.onMove} pay={props.partner.state !== 'none'} />
        </div>
        <Ready
          holdings={props.holdings}
          standing={props.standing}
          partner={props.partnerWithdrawable}
          unopened={noPartner(props.partner)}
          hidden={hidden}
          t={t}
        />
        <DeskLinks t={t} />
      </Pane>
      {props.connected ? null : (
        <div className="money-desk__side">
          <WalletBar />
        </div>
      )}
      {hidden ? null : (
        <div className="money-desk__side">
          <MovingNow deposits={props.deposits} withdrawals={props.withdrawals} t={t} />
        </div>
      )}
      <Pane
        title={t('Activity title')}
        testId="assets-recent"
        flush
        tools={
          isHiddenPath('/money/activity') ? undefined : (
            <a className="money-desk__tool" href="/money/activity">
              {t('Recent all')}
            </a>
          )
        }
      >
        <div className="money-desk__recent">
          <RecentSourceActivity status={props.status} hidden={hidden} count={RECENT_LINES} compact />
        </div>
      </Pane>
      <div className="money-desk__side">
        {hidden ? null : <WithdrawTo owner={props.owner} t={t} />}
        {props.connected ? <OwnWallet owner={hidden ? null : props.owner} t={t} /> : null}
        <YourLevel t={t} />
        <Emergency t={t} />
      </div>
    </>
  );
}

export function MoneyDeskBefore({
  t,
  standing,
  partner,
  valued,
  pricesFailed,
  onWithdraw,
  onMove,
}: {
  t: T;
  standing: Standing;
  partner: PartnerRead;
  valued: ValuedPart | undefined;
  pricesFailed: boolean;
  onWithdraw: () => void;
  onMove: (tab: MoveStart) => void;
}) {
  const { displayCurrency, hideBalances: hidden } = usePreferences();
  const held = partner.state === 'read' || partner.state === 'unread';
  const side = (
    <>
      <Pane title={t('Desk move title')} sub={t('Desk move sub')} testId="money-desk-move">
        <div className="money-desk__move">
          <MoveKeys t={t} onMove={onMove} pay={partner.state !== 'none'} />
        </div>
        <DeskLinks t={t} />
      </Pane>
      <div className="money-desk__side">
        <WalletBar />
        <YourLevel t={t} />
        <Emergency t={t} />
      </div>
    </>
  );
  return (
    <Workspace label={t('Desk label')} side={side} sideLabel={t('Desk side')}>
      <PaneRow cols="minmax(0,1.25fr) minmax(0,1fr)">
        <Pane title={t('Title')} level={1}>
          <div className="money-desk__hero">
            {held ? (
              <>
                <h2 id="assets-total-title" className="money-desk__label">
                  {totalLine(standing, t)}
                </h2>
                <StandingTotal
                  standing={standing}
                  pricesFailed={pricesFailed}
                  displayCurrency={displayCurrency}
                  hidden={hidden}
                  testId="assets-total-before-wallet"
                  face="open"
                />
              </>
            ) : null}
            <p className="money-desk__note" data-testid="assets-connect-first">
              {t('Connect first')}
            </p>
          </div>
          {pricesFailed ? <PricesRefused /> : null}
        </Pane>
        <Pane title={t('Desk before title')}>
          <p className="money-desk__note">{t('Desk before note')}</p>
        </Pane>
      </PaneRow>
      {partner.state === 'none' ? null : (
        <div className="money-desk__source">
          <PartnerSource read={partner} valued={valued} hidden={hidden} t={t} onWithdraw={onWithdraw} />
        </div>
      )}
      <Pane title={t('Supported assets')} testId="money-desk-ways">
        <div className="money-desk__ways">
          <SupportedAssets />
        </div>
      </Pane>
    </Workspace>
  );
}
