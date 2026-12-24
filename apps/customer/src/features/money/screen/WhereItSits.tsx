import { coinName } from '@intafaced/contracts/coin-name';
import { Suspense, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Coin,
  Col,
  Fail,
  Grid,
  Icon,
  IconKey,
  Key,
  AccountCard,
  HeroBalance,
  Ledger,
  PageHead,
  Panel,
  PanelLink,
  ActionBar,
  Row,
  Rows,
  Sheet,
  Split,
  Tag,
  useAppProduct,
  type SplitPart,
} from '@intafaced/ui/app';
import { PartnerHolds, PartnerSend, usePartnerWithdrawable } from '..';
import { formatAmount, parseAmount } from '../../../shared/money';
import { div, mul } from '@intafaced/money-math';
import { useSession } from '../../session';
import { createVenueAccountApi } from '../../protocol';
import { useResource } from '../../../shared/resource';
import { networkLabel } from '../../protocol';
import { APP_CHAIN_ID } from '../../protocol';
import { WalletProvider } from '../../protocol';
import { shortAddress } from '../../protocol';
import { WalletBar, useAsOfText, useTradingWallet } from '../../trade';
import type { VenueUp } from '../../trade';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { lockHolders, shortOrderId, walletRowKey, type WalletNetwork } from './where-it-sits';
import { whereCopy } from './where-it-sits-copy';
import { assetName, moneyCopy } from './copy';
import {
  VALUATION_REFRESH_MS,
  usePartnerStanding,
  useStanding,
  vaultsUnavailable,
  venueTotals,
  type PartnerRead,
  type VenueRead,
} from './standing-data';
import { collateralPar, type Standing, type ValuedPart } from './standing';
import type { MoneyView } from './portfolio-source';
import { standingCopy } from './standing-copy';
import { StandingTotal } from './StandingTotal';
import { Shown, signOf } from './money-parts';
import { besideArrow, marketName, num } from './deps';
import { WhereTiles } from './WhereTiles';
import { ValuationNote } from './ValuationNote';
import { Movers, spokenOf } from './Movers';
import { clockTime } from '../../../shared/time';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { WhereAllocation } from './WhereAllocation';
import { WhereHoldingsChange } from './WhereHoldingsChange';
import { isHiddenPath, navigate, refusalCopy } from './deps';
import { buyHref, venueDeskHref } from './links';
import { balanceEntriesHref } from './balance-entries-model';
import { RecentSourceActivity } from './SourceActivity';
import { WhereSide, type DepositsRead } from './WhereSide';
import { useFocusStep } from '../../../shared/focus-step';
import type { MoneyPart, MovePart } from './money-part';
import type { MoveAsk } from '../../../shared/move-ask';
import { Stamp } from '../../../shared/Stamp';
import { AppFrame } from './activity-app';
import type { MoveStart } from '../move/MoveMoneySheet';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { MoneyDesk, MoneyDeskBefore } from './MoneyDesk';

const MoveMoneySheet = lazyPart(() => import('../move/MoveMoneySheet').then((m) => ({ default: m.MoveMoneySheet })), STAY_ON_PAGE);
import { PracticeMark } from '../../../shared/PracticeMark';
import { usePractice } from '../../../shared/practice';

const RECENT_LINES = 5;

export type T = ReturnType<typeof whereCopy.useCopy>['t'];

export function WhereItSits({
  status,
  onLeaveMove,
  moveAt,
  moveAsk,
  at,
}: {
  status: VenueUp;
  onLeaveMove?: () => void;
  moveAt?: MovePart;
  moveAsk?: MoveAsk;
  at?: MoneyPart;
}) {
  const chainId = status.chainId ?? APP_CHAIN_ID;
  return (
    <WalletProvider chainId={chainId} scope="assets">
      <AppFrame>
        <Sources status={status} chainId={chainId} onLeaveMove={onLeaveMove} moveAt={moveAt} moveAsk={moveAsk} at={at} />
      </AppFrame>
    </WalletProvider>
  );
}

function Sources({
  status,
  chainId,
  onLeaveMove,
  moveAt,
  moveAsk,
  at,
}: {
  status: VenueUp;
  chainId: number;
  onLeaveMove?: () => void;
  moveAt?: MovePart;
  moveAsk?: MoveAsk;
  at?: MoneyPart;
}) {
  const { t } = whereCopy.useCopy();
  const { address: owner, source } = useTradingWallet();
  const [withdrawOpen, setWithdrawOpen] = useState(() => new URLSearchParams(location.search).get('withdraw') === 'partner');
  const [moving, setMoving] = useState<MoveStart | null>(onLeaveMove ? (moveAsk?.tab ?? 'deposit') : null);
  const closeMove = () => {
    setMoving(null);
    onLeaveMove?.();
  };
  const openWithdraw = () => {
    setWithdrawOpen(true);
    navigate('/money?withdraw=partner');
  };
  const closeWithdraw = () => {
    setWithdrawOpen(false);
    navigate('/money');
  };
  return (
    <div data-testid="assets-by-source" className="money-where">
      {owner ? (
        <Read
          owner={owner}
          connected={source === 'connected'}
          status={status}
          chainId={chainId}
          t={t}
          onWithdraw={openWithdraw}
          onMove={setMoving}
          at={at}
        />
      ) : (
        <BeforeWallet t={t} onWithdraw={openWithdraw} onMove={setMoving} />
      )}
      {withdrawOpen ? (
        <Sheet
          title={t('Partner withdraw')}
          onClose={closeWithdraw}
          closeLabel={t('Partner withdraw close')}
          testId="partner-withdraw-sheet"
          test={false}
        >
          <PartnerHolds />
          <PartnerSend />
        </Sheet>
      ) : null}
      {moving ? (
        <Suspense fallback={null}>
          <MoveMoneySheet
            start={moving}
            amount={onLeaveMove ? moveAsk?.amount : undefined}
            at={onLeaveMove ? moveAt : undefined}
            onClose={closeMove}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

const PRICES_DOWN = 'bank.prices_unavailable';

export function PricesRefused() {
  const words = refusalCopy(PRICES_DOWN);
  return (
    <div data-testid="assets-prices-refused" data-code={PRICES_DOWN}>
      <Fail
        name={<span data-part="title">{words.title}</span>}
        sub={
          <>
            <span data-part="body">{words.body}</span>
            {words.reference ? (
              <>
                {' '}
                <span data-part="reference" className="app-t3">
                  {words.reference}
                </span>
              </>
            ) : null}
          </>
        }
      />
    </div>
  );
}

function Head({ t }: { t: T }) {
  return <PageHead title={t('Title')} aside={<MoneyLinks t={t} />} />;
}

function MoneyLinks({ t }: { t: T }) {
  if (isHiddenPath('/uc/assets')) return null;
  return (
    <a className="app-link" href="/uc/assets" aria-label={t('Supported assets')}>
      {t('Supported assets short')}
    </a>
  );
}

export function MoveKeys({ t, onMove, pay }: { t: T; onMove: (tab: MoveStart) => void; pay: boolean }) {
  // Practice money can't be deposited, so this key only says why and doesn't stand out.
  const tone = usePractice() ? ('default' as const) : undefined;
  const actions = [
    {
      id: 'deposit' as const,
      label: t('Move deposit'),
      icon: 'deposit' as const,
      onPress: () => onMove('deposit'),
      ...(tone ? { tone } : {}),
    },
    { id: 'withdraw' as const, label: t('Move withdraw'), icon: 'withdraw' as const, onPress: () => onMove('withdraw') },
    ...(isHiddenPath('/wallet/send')
      ? []
      : [{ id: 'send' as const, label: t('Move send'), icon: 'send' as const, onPress: () => onMove('send') }]),
    ...(pay ? [{ id: 'pay' as const, label: t('Move pay'), icon: 'pay' as const, onPress: () => onMove('pay') }] : []),
  ];
  return (
    <div data-testid="assets-actions">
      <ActionBar label={t('Actions')} actions={actions} />
    </div>
  );
}

export const SPLIT_NAME = { wallet: 'Split wallet', venue: 'Split venue', partner: 'Split partner', moving: 'Split moving' } as const;

function TotalSplit({ standing, hidden, t }: { standing: Standing; hidden: boolean; t: T }) {
  const total = standing.totalUsd === null ? 0n : parseAmount(standing.totalUsd);
  if (hidden || total <= 0n) return null;
  const parts: SplitPart[] = standing.parts.flatMap((part) => {
    if (part.valueUsd === null) return [];
    const value = parseAmount(part.valueUsd);
    const share = formatAmount(div(value, total, 'half-up'));
    return [
      {
        id: part.id,
        name: t(SPLIT_NAME[part.id]),
        share: Number(share),
        figure: num.money(part.valueUsd),
        shareText: num.share(share),
      },
    ];
  });
  if (parts.length < 2) return null;
  return <Split parts={parts} label={t('Split label')} />;
}

function BeforeWallet({ t, onWithdraw, onMove }: { t: T; onWithdraw: () => void; onMove: (tab: MoveStart) => void }) {
  const { displayCurrency, hideBalances } = usePreferences();
  const { partner, standing, pricesFailed, valued } = usePartnerStanding(displayCurrency === 'BTC' ? 'BTC' : 'USD');
  const held = partner.state === 'read' || partner.state === 'unread';
  const desktop = useAppProduct() === 'desktop';
  if (desktop)
    return (
      <MoneyDeskBefore
        t={t}
        standing={standing}
        partner={partner}
        valued={valued}
        pricesFailed={pricesFailed}
        onWithdraw={onWithdraw}
        onMove={onMove}
      />
    );
  return (
    <Grid>
      <Head t={t} />
      {pricesFailed ? (
        <Col span={12}>
          <PricesRefused />
        </Col>
      ) : null}
      <Col span={12}>
        <HeroBalance label={t('Total title')}>
          <div>
            {held ? (
              <>
                <h2 id="assets-total-title" className="app-label app-t2">
                  {totalLine(standing, t)}
                </h2>
                <StandingTotal
                  standing={standing}
                  pricesFailed={pricesFailed}
                  displayCurrency={displayCurrency}
                  hidden={hideBalances}
                  testId="assets-total-before-wallet"
                  face="open"
                />
              </>
            ) : null}
            <p className="app-label app-t2" data-testid="assets-connect-first">
              {t('Connect first')}
            </p>
          </div>
          <MoveKeys t={t} onMove={onMove} pay={partner.state !== 'none'} />
        </HeroBalance>
      </Col>
      <Col span={4} stack>
        <WalletBar />
      </Col>
      <Col span={8} stack>
        {partner.state === 'none' ? null : (
          <PartnerSource read={partner} valued={valued} hidden={hideBalances} t={t} onWithdraw={onWithdraw} />
        )}
      </Col>
    </Grid>
  );
}

function Read({
  owner,
  connected,
  status,
  chainId,
  t,
  onWithdraw,
  onMove,
  at,
}: {
  owner: string;
  connected: boolean;
  status: VenueUp;
  chainId: number;
  t: T;
  onWithdraw: () => void;
  onMove: (tab: MoveStart) => void;
  at?: MoneyPart;
}) {
  const desktop = useAppProduct() === 'desktop';
  const tradingHeading = useRef<HTMLHeadingElement | null>(null);
  const walletHeading = useRef<HTMLHeadingElement | null>(null);
  const targets = useRef<Partial<Record<ValuedPart['id'], HTMLElement | null>>>({});
  useFocusStep([at], () =>
    desktop
      ? at === 'trading'
        ? targets.current.venue
        : at === 'wallet'
          ? targets.current.wallet
          : null
      : at === 'trading'
        ? tradingHeading.current
        : at === 'wallet'
          ? walletHeading.current
          : null,
  );
  const { displayCurrency, hideBalances, timeZone } = usePreferences();
  const money = moneyCopy.useCopy();
  const network = networkLabel(chainId).name;
  const { networks, venue, partner, withdrawals, standing, pricesFailed, prices } = useStanding(
    owner,
    chainId,
    {
      network,
      venue: status.venue.displayName,
      venueTest: status.test,
      deposit: status.deposit ?? null,
      withdrawalNetworks: status.withdrawalNetworks,
    },
    displayCurrency === 'BTC' ? 'BTC' : 'USD',
  );
  const { api } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const { resource: deposits } = useResource((signal) => account.deposits(owner, signal), `where-moving:${owner}`);
  const partnerWithdrawable = usePartnerWithdrawable(
    partner.state === 'reading' ? null : partner.state === 'read' ? JSON.stringify(partner.rows) : partner.state,
  );
  const part = (id: ValuedPart['id']) => standing.parts.find((p) => p.id === id);
  function reveal(id: ValuedPart['id']) {
    const section = targets.current[id];
    const fold = section?.closest('details');
    if (!section || !fold) return;
    fold.open = true;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  }
  const valuation = standing.prices && standing.valuation && standing.valuation.rows.length > 0 ? standing.valuation : null;
  const sinceLabel =
    valuation && valuation.windowStart !== null
      ? money.t('Movers since {time}', { time: clockTime(valuation.windowStart, timeZone) })
      : money.t('Today');
  if (desktop)
    return (
      <MoneyDesk
        owner={owner}
        connected={connected}
        status={status}
        t={t}
        standing={standing}
        pricesFailed={pricesFailed}
        networks={networks}
        venue={venue}
        partner={partner}
        withdrawals={withdrawals}
        deposits={deposits}
        partnerWithdrawable={partnerWithdrawable}
        valuation={valuation}
        sinceLabel={sinceLabel}
        change={!hideBalances && venue.data ? <WhereHoldingsChange owner={owner} prices={prices} t={t} /> : null}
        targets={targets}
        onReveal={reveal}
        onWithdraw={onWithdraw}
        onMove={onMove}
      />
    );
  return (
    <Grid>
      <Head t={t} />
      <Col span={12}>
        <StandingTotal
          standing={standing}
          pricesFailed={pricesFailed}
          displayCurrency={displayCurrency}
          hidden={hideBalances}
          testId="assets-total"
          face="headline"
          lineStart={!hideBalances && valuation ? <TodayChange view={valuation} /> : undefined}
          lineEnd={<MovingLine deposits={deposits} standing={standing} hidden={hideBalances} t={t} />}
          renderHeadline={(balance, details) => (
            <>
              <HeroBalance label={t('Total title')} masked={hideBalances}>
                <div className="app-balance">
                  <div className="app-balance__label">
                    <h2 id="assets-total-title" className="app-label app-t2">
                      {t('Total title')}
                      <PracticeMark />
                    </h2>
                    <IconKey
                      icon="eye"
                      label={hideBalances ? t('Show balances') : t('Hide balances')}
                      pressed={hideBalances}
                      onPress={() => savePreferences({ hideBalances: !hideBalances })}
                    />
                  </div>
                  {balance}
                  {!hideBalances && standing.unpriced.length > 0 && (
                    <p className="app-label app-t2">{t('Excluded assets', { assets: standing.unpriced.join(', ') })}</p>
                  )}
                  {(vaultsUnavailable(venue.data) ||
                    standing.parts.some((p) => (p.state === 'unread' && !p.unopened) || p.missing.length > 0)) && (
                    <p role="status" className="app-label app-t2">
                      {t('Incomplete')}
                    </p>
                  )}
                  {standing.parts
                    .filter((p) => !hideBalances && p.elsewhere.length > 0)
                    .map((p) => (
                      <p key={p.id} role="status" className="app-label app-t2" data-testid="assets-elsewhere">
                        {t('Elsewhere excluded', { networks: p.elsewhere.join(', ') })}
                      </p>
                    ))}
                </div>
                <MoveKeys t={t} onMove={onMove} pay={partner.state !== 'none'} />
              </HeroBalance>
              {!connected && <WalletBar />}
              {pricesFailed && <PricesRefused />}
              <div className="app-columns">
                <div className="app-breakdown">
                  <WhereTiles
                    onWithdraw={() => onMove('withdraw')}
                    standing={standing}
                    venue={venue}
                    wallet={networks}
                    partner={partnerWithdrawable}
                    partnerAccount={partner}
                    deposits={deposits}
                    withdrawals={withdrawals}
                    hidden={hideBalances}
                    t={t}
                  />
                  <Ledger
                    id="account-heading"
                    title={t('Accounts title')}
                    action={isHiddenPath('/money/pnl') ? undefined : <PanelLink href="/money/pnl">{t('PnL row')}</PanelLink>}
                  >
                    <div className="app-accountstrip">
                      {(['wallet', 'venue', 'partner'] as const).map((id) => {
                        if (id === 'partner' && partner.state === 'none') return null;
                        const value = part(id);
                        const raw = value?.rows.length === 1 ? value.rows[0] : undefined;
                        const figure = hideBalances ? (
                          <Shown text={null} hidden />
                        ) : value?.state === 'reading' || !value ? (
                          t('Reading')
                        ) : value.state === 'unread' ? (
                          t(value.unopened ? 'Not opened' : 'Unavailable')
                        ) : value.valueUsd !== null ? (
                          <Shown text={num.money(value.valueUsd)} hidden={false} />
                        ) : value.rows.length === 0 ? (
                          value.missing.length + value.elsewhere.length > 0 ? (
                            t('Unavailable')
                          ) : (
                            <Shown text={num.money('0')} hidden={false} />
                          )
                        ) : raw ? (
                          <Shown text={num.coin(raw.amount) + ' ' + coinName(raw.asset)} hidden={false} />
                        ) : (
                          t('Not valued')
                        );
                        const caption =
                          !hideBalances && value?.state === 'read' && value.rows.some((r) => r.valueUsd === null)
                            ? value.valueUsd === null
                              ? t('Excluded')
                              : t('Partial')
                            : id === 'wallet'
                              ? hideBalances
                                ? undefined
                                : shortAddress(owner)
                              : id === 'venue'
                                ? status.venue.displayName
                                : value?.label;
                        return (
                          <AccountCard
                            key={id}
                            headingRef={id === 'venue' ? tradingHeading : id === 'wallet' ? walletHeading : undefined}
                            label={t(SPLIT_NAME[id])}
                            figure={figure}
                            note={caption}
                            icon={id === 'wallet' ? 'wallet' : id === 'venue' ? 'trade' : 'pay'}
                            onPress={() => reveal(id)}
                          />
                        );
                      })}
                    </div>
                  </Ledger>
                </div>
                <Ledger
                  testId="assets-recent"
                  id="assets-recent-title"
                  title={t('Activity title')}
                  action={isHiddenPath('/money/activity') ? undefined : <PanelLink href="/money/activity">{t('Recent all')}</PanelLink>}
                >
                  <RecentSourceActivity status={status} hidden={hideBalances} count={RECENT_LINES} />
                </Ledger>
              </div>
              {details}
            </>
          )}
          foldLead={
            <p className="app-label app-t2" data-testid="assets-lede">
              {totalLine(standing, t)}. {t('Lede')}
            </p>
          }
          foldMore={
            <>
              <TotalSplit standing={standing} hidden={hideBalances} t={t} />
              {!hideBalances && standing.totalUsd !== null ? (
                <WhereAllocation standing={standing} venueRows={venue.data?.rows ?? []}>
                  {(allocation) => (
                    <Fold title={t('Allocation fold')} testId="assets-allocation-fold" panel>
                      {allocation}
                    </Fold>
                  )}
                </WhereAllocation>
              ) : null}
              <div
                tabIndex={-1}
                className="app-breakdown"
                ref={(node) => {
                  targets.current.venue = node;
                }}
              >
                <VenueSource
                  status={status}
                  read={venue}
                  valued={part('venue')}
                  hidden={hideBalances}
                  t={t}
                  change={!hideBalances && venue.data ? <WhereHoldingsChange owner={owner} prices={prices} t={t} /> : null}
                />
                <Rows>
                  {venueDeskHref() && (
                    <li>
                      <Row name={t('Open the desk')} href={venueDeskHref() ?? undefined} chevron />
                    </li>
                  )}
                  {!isHiddenPath('/wallet/venue') && (
                    <li>
                      <Row name={t('Venue wallet room')} href="/wallet/venue" chevron />
                    </li>
                  )}
                </Rows>
              </div>
              <div
                tabIndex={-1}
                className="app-breakdown"
                ref={(node) => {
                  targets.current.wallet = node;
                }}
              >
                <WalletSource owner={owner} networks={networks} valued={part('wallet')} hidden={hideBalances} t={t} />
              </div>
              {partner.state === 'none' ? null : (
                <div
                  tabIndex={-1}
                  className="app-breakdown"
                  ref={(node) => {
                    targets.current.partner = node;
                  }}
                >
                  <PartnerSource read={partner} valued={part('partner')} hidden={hideBalances} t={t} onWithdraw={onWithdraw} />
                  <Rows>
                    <li>
                      <Row name={t('Pay yourself row')} note={t('Pay yourself note')} onPress={() => onMove('pay')} chevron />
                    </li>
                    {!isHiddenPath('/verification') && (
                      <li>
                        <Row name={t('Verification row')} href="/verification" chevron />
                      </li>
                    )}
                    {!isHiddenPath('/p2p') && (
                      <li>
                        <Row name={t('P2P row')} href="/p2p" chevron />
                      </li>
                    )}
                  </Rows>
                </div>
              )}

              <WhereSide hidden={hideBalances} showWallet={connected} owner={owner} deposits={deposits} withdrawals={withdrawals} t={t} />
              {!hideBalances && valuation && standing.prices ? (
                <ValuationNote
                  view={valuation}
                  copy={money}
                  refreshMs={VALUATION_REFRESH_MS}
                  timeZone={timeZone}
                  priceSourceNote={money.t('Valuation price sources', {
                    published: standing.prices.source,
                    venue: status.venue.displayName,
                  })}
                />
              ) : null}
              {valuation ? <Movers view={valuation} hidden={hideBalances} copy={money} sinceLabel={sinceLabel} /> : null}
            </>
          }
        />

        {!hideBalances && !pricesFailed && !standing.reading && !standing.prices && standing.unpriced.length > 0 && (
          <p className="app-label app-t2" data-testid="assets-no-price-note">
            {t('No price note')}
          </p>
        )}
      </Col>
    </Grid>
  );
}
const TOTAL_PART = {
  wallet: 'Total part wallet',
  venue: 'Total part venue',
  partner: 'Total part partner',
  moving: 'Total part moving',
} as const;

export function totalLine(standing: Standing, t: T): string {
  const names = standing.parts.map((p) =>
    p.id === 'partner' && !p.label ? t('Total part partner unnamed') : t(TOTAL_PART[p.id], { partner: p.label }),
  );
  if (names.length === 0) return t('Total title');
  const parts =
    names.length === 1 ? (names[0] ?? '') : t('Total line and', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] ?? '' });
  return t('Total line', { parts });
}

export function TodayChange({ view }: { view: MoneyView }) {
  const money = moneyCopy.useCopy();
  const { timeZone } = usePreferences();
  if (view.change24hUsd === null || !/[1-9]/.test(view.cryptoUsd ?? '')) return null;
  const label =
    view.windowStart !== null
      ? money.t('Since {time}', { time: clockTime(view.windowStart, timeZone) })
      : view.source === 'derived'
        ? money.t('Today, from price moves')
        : money.t('Today');
  const sign = signOf(view.change24hUsd);
  const spoken = spokenOf(money);
  const text = num.moneyChange(view.change24hUsd, view.change24hPct);
  const toneClass = sign === 'flat' ? '' : sign === 'up' ? ' app-gain' : ' app-down';
  const arrow = sign === 'flat' ? '' : sign === 'up' ? '▲ ' : '▼ ';
  return (
    <span data-testid="assets-change">
      <span data-slot="change-text" className={`app-num${toneClass}`} dir="ltr">
        {spoken[sign] ? <span className="app-sr">{spoken[sign]} </span> : null}
        <span aria-hidden="true">{arrow}</span>
        {besideArrow(text)}
      </span>{' '}
      <span className="app-balance__when">{label}</span>
    </span>
  );
}

export function MovingLine({ deposits, standing, hidden, t }: { deposits: DepositsRead; standing: Standing; hidden: boolean; t: T }) {
  if (hidden || deposits.status !== 'ready') return null;
  const moving = deposits.data.value.filter((d) => d.status === 'confirming');
  if (moving.length === 0) return null;
  const price = (asset: string) => {
    for (const p of standing.parts) for (const row of p.rows) if (row.asset === asset && row.priceUsd !== null) return row.priceUsd;
    return null;
  };
  const unpriced = [...new Set(moving.filter((d) => price(d.asset) === null).map((d) => coinName(d.asset)))];
  if (unpriced.length > 0)
    return <span data-testid="assets-moving-line"> · {t('Line moving unpriced', { assets: unpriced.join(', ') })}</span>;
  const total = moving.reduce((sum, d) => sum + mul(parseAmount(d.amount), parseAmount(price(d.asset) ?? '0'), 'half-up'), 0n);
  return (
    <span data-testid="assets-moving-line" data-value-usd={hidden ? undefined : formatAmount(total)}>
      {' · '}
      {t('Line moving')} <Shown text={num.money(formatAmount(total))} hidden={hidden} />, {t('Line moving note')}
    </span>
  );
}

function AsOf({ iso }: { iso: string }) {
  const text = useAsOfText();
  return (
    <time dateTime={iso} data-testid="source-as-of">
      {text(iso)}
    </time>
  );
}

function agoText(iso: string, t: T): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 2) return t('Ago now');
  if (seconds < 60) return t('Ago seconds', { n: String(seconds) });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('Ago minutes', { n: String(minutes) });
  return t('Ago hours', { n: String(Math.floor(minutes / 60)) });
}

function ReadAgo({ iso, words, t }: { iso: string; words: 'Read venue' | 'Read chain' | 'Read partner'; t: T }) {
  const exact = useAsOfText();
  return (
    <span title={exact(iso)} data-testid="source-read-ago">
      {t(words, { ago: agoText(iso, t) })}
    </span>
  );
}

function EntriesLink({ href, asset, source, t }: { href: string; asset: string; source: string; t: T }) {
  return (
    <a
      data-testid="source-entries-link"
      className="app-iconkey"
      href={href}
      title={t('Entries link')}
      aria-label={t('Entries link label', { asset, source })}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        navigate(href);
      }}
    >
      <Icon name="help" small />
    </a>
  );
}

function entriesHrefOf(valued: ValuedPart | undefined, asset: string, entriesHref?: string): string | null {
  return entriesHref ?? (valued ? `${balanceEntriesHref(asset)}?source=${valued.id}` : null);
}

function AssetCell({
  asset,
  label,
  name: named,
  entries,
  t,
}: {
  asset: string;
  label?: string;
  name?: string;
  entries: { href: string; source: string } | null;
  t: T;
}) {
  const money = moneyCopy.useCopy();
  const name = named ?? assetName(label ?? asset, money);
  return (
    <td data-label={t('Asset')}>
      <span className="app-table__mk">
        <Coin asset={label ?? asset} />
        <span className="app-row__main">
          <span className="app-row__name">
            <strong>{label ?? asset}</strong>
            {entries ? <EntriesLink href={entries.href} asset={label ?? asset} source={entries.source} t={t} /> : null}
          </span>
          {name && name !== (label ?? asset) ? <span className="app-row__sub">{name}</span> : null}
        </span>
      </span>
    </td>
  );
}

function ValueCells({
  valued,
  asset,
  rowKey,
  source,
  t,
}: {
  valued: ValuedPart | undefined;
  asset: string;
  rowKey?: string;
  source: string;
  t: T;
}) {
  const row = valued?.rows.find((r) => r.asset === asset && r.key === rowKey);
  const pending = valued?.state === 'reading';
  return (
    <td data-label={t('Value')}>
      <span className="app-row__end">
        <span data-cell="value" className="app-row__value app-num">
          {row?.valueUsd ? num.money(row.valueUsd) : pending ? t('Reading') : t('No price published')}
        </span>
        <span className="app-row__note">
          <span data-cell="price" title={t('Price')}>
            {row?.priceUsd ? num.priceUsd(row.priceUsd) : pending ? t('Reading') : t('No price published')}
          </span>
          {' · '}
          <span data-cell="share" title={t('Share')}>
            {row?.share ? t('Share of total', { share: row.share }) : '—'}
          </span>
          {' · '}
          <span data-cell="source" title={t('Source')} data-source={valued?.id ?? ''}>
            {source}
          </span>
        </span>
      </span>
    </td>
  );
}

type Head = { text: string; hidden?: boolean; end?: boolean; action?: boolean };

const valueHeads = (t: T): Head[] => [{ text: t('Value'), end: true }];

function SourceTable({ headers, children, label }: { headers: readonly Head[]; children: ReactNode; label: string }) {
  return (
    <div tabIndex={0} role="region" aria-label={label} className="app-sourcetab">
      <table className="app-table">
        <thead>
          <tr>
            {headers.map((head, index) => (
              <th key={index} scope="col" className={head.hidden || head.action ? 'app-sr' : undefined}>
                {head.text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function SourcePanel({
  chip,
  title,
  mark,
  line,
  read,
  valueUsd,
  hidden,
  action,
  children,
  t,
}: {
  chip: string;
  title: string;
  mark?: ReactNode;
  line?: string;
  read: ReactNode;
  valueUsd: string | null | undefined;
  hidden: boolean;
  action?: ReactNode;
  children: ReactNode;
  t: T;
}) {
  return (
    <Panel
      title={title}
      action={
        <>
          {mark}
          {!hidden && valueUsd ? (
            <strong className="app-num" title={t('Panel total')}>
              <span className="app-sr">{t('Panel total')} </span>
              <Shown text={num.money(valueUsd)} hidden={hidden} />
            </strong>
          ) : null}
          {action}
        </>
      }
    >
      <p className="app-pline">
        <Tag>{chip}</Tag> {line}
        {line && read ? ' · ' : null}
        {read}
      </p>
      {hidden ? <Shown text={null} hidden /> : children}
    </Panel>
  );
}

function Fold({ title, testId, panel, children }: { title: string; testId?: string; panel?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={panel ? 'app-panel app-moneyfold' : 'app-moneyfold'}
      data-testid={testId}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{title}</summary>
      <div hidden={!open}>{children}</div>
    </details>
  );
}

export type Polled<D> = { data: D | null; failure: { message?: string } | null };

export function WalletSource({
  owner,
  networks,
  valued,
  hidden,
  t,
}: {
  owner: string;
  networks: readonly WalletNetwork[];
  valued: ValuedPart | undefined;
  hidden: boolean;
  t: T;
}) {
  const only = networks.length === 1 ? networks[0] : undefined;
  return (
    <section data-testid="source-wallet" data-source="chain" data-address={hidden ? undefined : owner} aria-label={t('Wallet title')}>
      <SourcePanel
        chip={only ? only.name : t('Chip wallet')}
        title={t('Wallet title')}
        line={t('Wallet line')}
        read={only?.data?.ok ? <ReadAgo iso={only.data.asOf} words="Read chain" t={t} /> : null}
        valueUsd={networks.some(({ data }) => data?.ok) ? valued?.valueUsd : null}
        hidden={hidden}
        t={t}
      >
        {networks.map((network, index) =>
          only ? (
            <WalletOn key={network.chainId} network={network} onVenue valued={valued} t={t} />
          ) : (
            <div key={network.chainId} data-testid="source-wallet-on" data-chain-id={network.chainId}>
              <h3 className="app-pline">
                {network.name}
                {network.data?.ok ? (
                  <>
                    {' · '}
                    <ReadAgo iso={network.data.asOf} words="Read chain" t={t} />
                  </>
                ) : null}
              </h3>
              <WalletOn network={network} onVenue={index === 0} valued={valued} t={t} />
            </div>
          ),
        )}
        <Fold title={t('Worked out')}>
          <p>
            {t('Wallet address')}:{' '}
            <span data-testid="source-wallet-address" className="app-num">
              {owner}
            </span>
          </p>
          {networks.map(({ chainId, name, data }) =>
            data?.ok ? (
              <div key={chainId}>
                <p data-testid="source-wallet-block" data-block={data.block}>
                  {t('Wallet source', { block: data.block })} <AsOf iso={data.asOf} />
                </p>
                <h3 className="app-label" data-testid="source-wallet-network" data-chain-id={String(chainId)}>
                  {t('Wallet network', { network: name, chainId: String(chainId) })}
                </h3>
              </div>
            ) : null,
          )}
        </Fold>
      </SourcePanel>
    </section>
  );
}

function WalletOn({
  network: { chainId, name: network, data, unlisted, asked },
  onVenue,
  valued,
  t,
}: {
  network: WalletNetwork;
  /** The venue's own network: coins here can move to the venue. */
  onVenue: boolean;
  valued: ValuedPart | undefined;
  t: T;
}) {
  const move = !onVenue || isHiddenPath('/wallet/venue') ? null : '/wallet/venue';
  if (!asked)
    return (
      <p role="status" data-testid="source-wallet-not-asked" className="app-pline">
        {t('Wallet not asked', { network })}
      </p>
    );
  if (!data) return <p className="app-pline">{t('Reading')}</p>;
  if (!data.ok) return <Fail name={t('Wallet read failed', { network })} />;
  return (
    <>
      {data.rows.length > 0 ? (
        <SourceTable
          label={t('Wallet network totals', { network })}
          headers={[
            { text: t('Asset') },
            { text: t('Amount'), end: true },
            ...valueHeads(t),
            ...(onVenue ? [{ text: t('Row action'), action: true }] : []),
          ]}
        >
          {data.rows.map((row) => {
            const source = t('Source wallet', { network, block: data.block });
            const href = entriesHrefOf(valued, row.symbol);
            return (
              <tr key={row.token ?? row.symbol} data-asset={row.symbol} data-token={row.token ?? 'native'}>
                <AssetCell asset={row.symbol} entries={href ? { href, source } : null} t={t} />
                <td data-cell="amount" data-label={t('Amount')} className="app-num">
                  {num.exact(row.amount)}
                </td>
                <ValueCells valued={valued} asset={row.symbol} rowKey={walletRowKey(chainId, row.token)} source={source} t={t} />
                {onVenue ? (
                  <td data-label={t('Row action')}>
                    {move ? (
                      <Key variant="quiet" href={move}>
                        {t('Move to venue')}
                      </Key>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </SourceTable>
      ) : data.unread.length > 0 || unlisted ? null : (
        <p className="app-pline">{t('Wallet empty')}</p>
      )}
      {data.unread.length > 0 ? (
        <p role="status" data-testid="source-wallet-unread" className="app-pline">
          {t('Wallet unread', { tokens: data.unread.join(', ') })}
        </p>
      ) : null}
      {unlisted ? (
        <p role="status" data-testid="source-wallet-unlisted" className="app-pline">
          {t('Wallet unlisted', { network })}
        </p>
      ) : null}
    </>
  );
}

function StakingLines({ data, venue, t }: { data: VenueRead; venue: string; t: T }) {
  if (!data.staking.read) return null;
  const s = data.staking.account;
  const row = data.rows.find((r) => r.asset === s.asset);
  const has = row?.split?.delegated !== undefined || /[1-9]/.test(s.staked) || /[1-9]/.test(s.rewards.total);
  if (!row || !has) return null;
  const split = row.split;
  const parts = split
    ? [row.free, split.inOrders, split.collateral, split.stake, split.delegated ?? '0', split.unstaking ?? '0'].reduce(
        (sum, x) => sum + parseAmount(x),
        0n,
      )
    : null;
  const addsUp = parts !== null && parts === parseAmount(row.total);
  return (
    <div data-testid="source-venue-staking" data-asset={s.asset}>
      <p data-testid="source-venue-staking-rewards" data-value={s.rewards.total}>
        {t('Staking rewards', { venue, amount: num.exact(s.rewards.total), asset: s.asset })}
      </p>
      {parts !== null ? (
        <p data-testid="source-venue-staking-parts" data-adds-up={addsUp ? 'true' : 'false'} data-total={row.total}>
          {addsUp
            ? t('Staking parts add up', { venue, amount: num.exact(row.total), asset: s.asset })
            : t('Staking parts differ', { venue, amount: num.exact(row.total), asset: s.asset })}
        </p>
      ) : null}
    </div>
  );
}

const nonZero = (amount: string) => /[1-9]/.test(amount);
const sameAmount = (a: string, b: string) => parseAmount(a) === parseAmount(b);

function SplitItem({ part, amount, words }: { part: string; amount: string; words: string }) {
  return (
    <li data-part={part} data-amount={amount} className={nonZero(amount) ? undefined : 'app-sr'}>
      {words}
    </li>
  );
}

export function VenueSource({
  status,
  read,
  valued,
  hidden,
  t,
  change,
}: {
  status: VenueUp;
  read: Polled<VenueRead>;
  valued: ValuedPart | undefined;
  hidden: boolean;
  t: T;
  change?: ReactNode;
}) {
  const data = read.data;
  const vaults = data?.vaults.read ? data.vaults.holdings.positions : [];
  const totals = data ? venueTotals(data) : null;
  const venueName = status.venue.displayName;
  const title = t('Venue title', { venue: venueName });
  return (
    <section data-testid="source-venue" data-source="venue" aria-label={title}>
      <SourcePanel
        chip={venueName}
        title={title}
        line={t('Venue line')}
        mark={null}
        read={data ? <ReadAgo iso={data.asOf} words="Read venue" t={t} /> : null}
        valueUsd={data ? valued?.valueUsd : null}
        hidden={hidden}
        t={t}
      >
        {read.failure && !data ? (
          <Fail name={t('Venue read failed', { detail: read.failure.message ?? '' })} />
        ) : !data ? (
          <p className="app-pline">{t('Reading')}</p>
        ) : data.rows.length === 0 && vaults.length === 0 ? (
          <p className="app-pline">{t(valued?.state === 'unread' ? 'Unavailable' : 'Venue empty')}</p>
        ) : data.rows.length === 0 ? null : (
          <SourceTable
            label={title}
            headers={[
              { text: t('Asset') },
              { text: t('Free'), end: true },
              { text: t('Locked'), end: true },
              { text: t('Total'), hidden: true },
              { text: t('Can withdraw'), hidden: true },
              ...valueHeads(t),
              { text: t('Row action'), action: true },
            ]}
          >
            {data.rows.map((row) => {
              const source = t('Source venue', { venue: venueName });
              const href = entriesHrefOf(valued, row.asset);
              const trade = buyHref(row.asset, null, false);
              const par = collateralPar(row.asset);
              const { beyond, rest } = lockHolders(row);
              return (
                <tr key={row.asset} data-asset={row.asset}>
                  <AssetCell
                    asset={row.asset}
                    {...(par ? { label: par, name: t('Perp account') } : {})}
                    entries={href ? { href, source } : null}
                    t={t}
                  />
                  <td data-cell="free" data-label={t('Free')} className="app-num">
                    {num.exact(row.free)}
                  </td>
                  <td data-cell="locked" data-label={t('Locked')} title={t('Locked note')} className="app-num app-sourcetab__notes">
                    <div>
                      {num.exact(row.locked)}
                      {row.split ? (
                        <ul data-testid="source-venue-split">
                          <SplitItem
                            part="in-orders"
                            amount={row.split.inOrders}
                            words={t('In orders', { amount: num.exact(row.split.inOrders) })}
                          />
                          <SplitItem
                            part="collateral"
                            amount={row.split.collateral}
                            words={t('Collateral', { amount: num.exact(row.split.collateral) })}
                          />
                          <SplitItem part="stake" amount={row.split.stake} words={t('Stake', { amount: num.exact(row.split.stake) })} />
                          {row.split.delegated !== undefined ? (
                            <SplitItem
                              part="delegated"
                              amount={row.split.delegated}
                              words={t('Delegated', { amount: num.exact(row.split.delegated) })}
                            />
                          ) : null}
                          {row.split.unstaking !== undefined ? (
                            <SplitItem
                              part="unstaking"
                              amount={row.split.unstaking}
                              words={t('Unstaking', { amount: num.exact(row.split.unstaking) })}
                            />
                          ) : null}
                        </ul>
                      ) : nonZero(rest) ? (
                        <p data-testid="source-venue-split-unknown">{t('Split not reported')}</p>
                      ) : null}
                      {row.orders.length > 0 ? (
                        <ul data-testid="source-venue-locks">
                          {row.orders.map((order) => (
                            <li key={order.id} data-order={order.id} title={order.id}>
                              {t('Order lock', {
                                id: shortOrderId(order.id),
                                side: t(order.side),
                                symbol: marketName(order.symbol),
                                amount: num.exact(order.locked),
                                asset: par ?? row.asset,
                              })}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {row.marginFor?.positions.length ? (
                        <ul data-testid="source-venue-positions">
                          {row.marginFor.positions.map(({ symbol, side, margin }) => (
                            <li key={symbol} data-symbol={symbol}>
                              {t('Position lock', {
                                position: t(`Position ${side}`, { market: marketName(symbol) }),
                                amount: num.exact(margin),
                                asset: par ?? row.asset,
                              })}
                            </li>
                          ))}
                          {nonZero(beyond) ? (
                            <li data-testid="source-venue-beyond-margin">
                              {t(row.split ? 'Tile locked set-aside' : 'Tile locked kept-back', {
                                amount: num.exact(beyond),
                                asset: par ?? row.asset,
                              })}
                            </li>
                          ) : null}
                        </ul>
                      ) : null}
                    </div>
                  </td>
                  <td data-cell="total" data-label={t('Total')} className="app-sr">
                    {num.exact(row.total)}
                  </td>
                  <td data-cell="withdrawable" data-label={t('Can withdraw')} className="app-sr">
                    {num.exact(row.withdrawable)}
                  </td>
                  <ValueCells valued={valued} asset={row.asset} source={source} t={t} />
                  <td data-label={t('Row action')}>
                    {trade ? (
                      <Key variant="quiet" href={trade}>
                        {t('Trade')}
                      </Key>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </SourceTable>
        )}
        {data?.worth && data.rows.some((row) => row.asset === data.worth?.asset && !sameAmount(row.total, data.worth.amount)) ? (
          <p className="app-pline" data-testid="source-venue-worth" data-amount={data.worth.amount}>
            {t('Worth with positions', { amount: num.exact(data.worth.amount), asset: coinName(data.worth.asset) })}
          </p>
        ) : null}
        {data && vaults.length > 0 ? (
          <div data-testid="source-venue-vaults">
            <h3 className="app-pline">{t('Vaults title')}</h3>
            <SourceTable
              label={t('Vaults title')}
              headers={[
                { text: t('Vault') },
                { text: t('Asset') },
                { text: t('Amount'), end: true },
                { text: t('Lock-up ends') },
                ...valueHeads(t),
              ]}
            >
              {vaults.map((p) => (
                <tr key={p.vault} data-vault={p.vault} data-asset={p.asset}>
                  <td data-label={t('Vault')}>{p.name}</td>
                  <AssetCell asset={p.asset} entries={null} t={t} />
                  <td data-cell="amount" data-label={t('Amount')} data-value={p.equity} className="app-num">
                    {num.exact(p.equity)}
                  </td>
                  <td data-cell="ends" data-label={t('Lock-up ends')} data-value={p.lockUpEndsAt}>
                    <Stamp at={p.lockUpEndsAt} />
                  </td>
                  <ValueCells
                    valued={valued}
                    asset={p.asset}
                    rowKey={`vault:${p.vault}`}
                    source={t('Source venue vault', { venue: venueName })}
                    t={t}
                  />
                </tr>
              ))}
            </SourceTable>
          </div>
        ) : null}
        {data ? (
          <div className="app-pline">
            <StakingLines data={data} venue={venueName} t={t} />
          </div>
        ) : null}
        {data && totals && vaults.length > 0 ? (
          <div className="app-pline">
            <AccountValue totals={totals} venueName={venueName} t={t} />
          </div>
        ) : null}
        {data || change ? (
          <Fold title={t('Worked out')} testId="source-venue-worked-out">
            {data ? <VenueLines data={data} totals={vaults.length > 0 ? null : totals} venueName={venueName} t={t} /> : null}
            {change}
          </Fold>
        ) : null}
      </SourcePanel>
    </section>
  );
}

function VenueLines({
  data,
  totals,
  venueName,
  t,
}: {
  data: VenueRead;
  totals: ReturnType<typeof venueTotals> | null;
  venueName: string;
  t: T;
}) {
  return (
    <>
      <p>
        {t('Venue source')} <AsOf iso={data.asOf} />
      </p>
      {!data.vaults.read ? (
        <p data-testid="source-venue-vaults-unread">
          {t(data.vaults.notOffered ? 'Vaults not offered' : 'Vaults unread', { venue: venueName })}
        </p>
      ) : null}
      {totals ? <AccountValue totals={totals} venueName={venueName} t={t} /> : null}
    </>
  );
}

function AccountValue({ totals, venueName, t }: { totals: NonNullable<ReturnType<typeof venueTotals>>; venueName: string; t: T }) {
  const addsUp = parseAmount(totals.venue) === parseAmount(totals.parts);
  return (
    <p
      data-testid="source-venue-account-value"
      data-asset={totals.asset}
      data-venue={totals.venue}
      data-parts={totals.parts}
      data-adds-up={addsUp ? 'true' : 'false'}
    >
      {t('Account value', { venue: venueName, amount: num.exact(totals.venue), asset: totals.asset })}{' '}
      {addsUp
        ? t('Parts add up', { amount: num.exact(totals.parts), asset: totals.asset })
        : t('Parts differ', { amount: num.exact(totals.parts), asset: totals.asset, venue: venueName })}
    </p>
  );
}

export function PartnerAccount() {
  const { t } = whereCopy.useCopy();
  const { displayCurrency, hideBalances } = usePreferences();
  const { partner, valued } = usePartnerStanding(displayCurrency === 'BTC' ? 'BTC' : 'USD');
  if (partner.state === 'none') return null;
  return (
    <AppFrame>
      <PartnerSource
        read={partner}
        valued={valued}
        hidden={hideBalances}
        t={t}
        entriesHref={(asset) => `/money/activity?asset=${encodeURIComponent(asset)}`}
      />
    </AppFrame>
  );
}

function partnerEmpty(read: PartnerRead) {
  return read.state === 'read' && read.rows.length === 0 && !read.missing?.length;
}

export function PartnerSource({
  read,
  valued,
  hidden,
  t,
  entriesHref,
  onWithdraw,
}: {
  read: Exclude<PartnerRead, { state: 'none' }>;
  valued: ValuedPart | undefined;
  hidden: boolean;
  t: T;
  entriesHref?: (asset: string) => string;
  onWithdraw?: () => void;
}) {
  const standing = standingCopy.useCopy();
  const empty = partnerEmpty(read);
  const title = read.state === 'read' ? t('Partner title', { partner: read.label }) : t('Partner title unnamed');
  return (
    <section data-testid="source-partner" data-source="partner" aria-label={title}>
      <SourcePanel
        chip={t('Chip partner')}
        title={title}
        read={read.state === 'read' ? <ReadAgo iso={read.asOf} words="Read partner" t={t} /> : null}
        valueUsd={read.state === 'read' ? valued?.valueUsd : null}
        hidden={hidden}
        action={
          onWithdraw && !hidden && read.state === 'read' && !empty ? (
            <Key variant="grey" onClick={onWithdraw}>
              {t('Partner withdraw')}
            </Key>
          ) : undefined
        }
        t={t}
      >
        {read.state === 'reading' ? (
          <p className="app-pline">{t('Reading')}</p>
        ) : read.state === 'unread' && read.verify ? (
          <div data-testid="partner-verify-first">
            <VerifyFirstNote failure={{ messageCopy: { key: 'verifyFirst', gap: read.gap } }} />
          </div>
        ) : read.state === 'unread' ? (
          <Fail name={t('Partner read failed')} />
        ) : empty ? (
          <p className="app-pline">{standing.t('Part empty')}</p>
        ) : (
          <>
            <SourceTable label={title} headers={[{ text: t('Asset') }, { text: t('Amount'), end: true }, ...valueHeads(t)]}>
              {read.rows.map((row) => {
                const source = t('Source partner', { partner: read.label });
                const href = entriesHrefOf(valued, row.asset, entriesHref?.(row.asset));
                return (
                  <tr key={row.asset} data-asset={row.asset}>
                    <AssetCell asset={row.asset} entries={href ? { href, source } : null} t={t} />
                    <td data-cell="amount" data-label={t('Amount')} className="app-num">
                      {num.exact(row.amount)}
                    </td>
                    <ValueCells valued={valued} asset={row.asset} source={source} t={t} />
                  </tr>
                );
              })}
            </SourceTable>
            <Fold title={t('Worked out')}>
              <p>
                {t('Partner source')} <AsOf iso={read.asOf} />
              </p>
            </Fold>
          </>
        )}
      </SourcePanel>
    </section>
  );
}
