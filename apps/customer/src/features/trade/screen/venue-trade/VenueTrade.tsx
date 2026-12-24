import type { TicketView } from '../../../../shared/trace';
import { PriceMove } from './PriceMove';
import '@intafaced/ui/app/parts-money.css';
import { Suspense, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Col, Grid, Key, Pane, Panel, Seg, useAppProduct, Workspace } from '@intafaced/ui/app';
import { isHiddenPath } from '../../../../app/feature-registry';
import { EmailProofNotice } from '../../../account';
import { usePolled } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import type { ConvertPair } from '../../venue-convert-api';
import { lazyPart, STAY_ON_PAGE } from '../../../../shared/lazy-room';
import { usePreferences } from '../../../../shared/preferences';
import { useWhenSet } from '../../../../shared/outside';
import { useVenueMode, type VenueMode } from '../../use-venue-mode';
import { VenueReconnecting } from '../../venue-loading';
import { useOwnMadeWalletConnectedOnEveryDevice, useTradingAddress, VenueFrame, WalletBar } from '../../venue/VenueKit';
import { DeskSessionScope, useDeskSession, VenueSessionPanel, type DeskSession } from '../../venue/VenueSession';
import { ConvertFaq } from '../convert/ConvertFaq';
import { OTC_DESK_ID, OtcConvert } from '../convert/OtcConvert';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { useConvertApi } from '../convert/venue-conversion';
import { SheetLine, SheetNotice, SheetState } from '../sheet-parts';
import { venueTradeCopy } from './copy';
import { canReviewCommand, commandTitle, useCommandForm } from './command-form';
import { useBuySellForm, useConvertForm } from './forms';
import { inOrder, PAY, type TradeTab } from './math';
import { useLimitReviewStep } from './limit-review-step';
import { Picker, type PickKind } from './pickers';
import { useLimitStep, useNotFilledStep, useReceiptStep, useReviewStep, useWaitingStep, type StepParts } from './steps';
import { TradeDesk } from './TradeDesk';
import { HoursAndFacts, MarketAside, PriceAndBook, useTicketMarket } from './VisitorDesk';
import { HourTable } from './VisitorMarket';
import { NothingYet, TradeHead, TradePage } from './TradePage';
import { TradeDock } from './TradeDock';
import { TradeSheet } from './TradeSheet';
import { useDockView } from './dock-view';
import { isFreeStep, keepsReview } from './review-lock';
import { useMadeWalletConnect, useTrade, type Asked } from './use-trade';
import { PracticeMark } from '../../../../shared/PracticeMark';

const PAIRS_POLL_MS = 15_000;
const NO_PAIRS: readonly ConvertPair[] = [];
const MoveMoney = lazyPart(() => import('../../../money/move/MoveMoneySheet').then((m) => ({ default: m.MoveMoneySheet })), STAY_ON_PAGE);
const HREF: Record<TradeTab, string> = { buy: '/trade/buy', sell: '/trade/buy?side=sell', convert: '/trade/convert' };
type PairsRead = ReturnType<typeof usePairs>;
type Aside = { at: 'form' } | { at: 'pick'; kind: PickKind } | { at: 'wallet' } | { at: 'desk' };

function usePairs() {
  const convert = useConvertApi();
  return usePolled((signal) => convert.pairs(signal), 'trade-venue-pairs', PAIRS_POLL_MS);
}

export function VenueTradeChecking({ mode }: { mode: VenueMode }) {
  const { t } = venueTradeCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  if (desktop)
    return (
      <Workspace scroll label={t('Trade')} testId="trade-desk">
        <Pane title={t('Trade')}>
          <SheetState kind="loading" rows={4} label={t('Trade')} />
          <VenueReconnecting mode={mode} />
        </Pane>
      </Workspace>
    );
  return (
    <Grid>
      <TradeHead status={null} />
      <Col>
        <Panel label={t('Trade')}>
          <SheetState kind="loading" rows={4} label={t('Trade')} />
          <VenueReconnecting mode={mode} />
        </Panel>
      </Col>
    </Grid>
  );
}

export function VenueTradeRoom({ mode, tab, asked }: { mode: Extract<VenueMode, { mode: 'on' }>; tab: TradeTab; asked: Asked }) {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  if (!mode.status.available && desktop)
    return (
      <Workspace scroll label={t('Trade')} testId="trade-desk">
        <Pane title={t('Trade')} testId="cvt-card">
          <SheetState kind="error" title={vt('Venue unavailable')} onRetry={mode.reload} retryLabel={t('Try again')} />
          <VenueReconnecting mode={mode} />
        </Pane>
      </Workspace>
    );
  if (!mode.status.available)
    return (
      <Grid>
        <TradeHead status={null} />
        <Col>
          <Panel label={t('Trade')} testId="cvt-card">
            <SheetState kind="error" title={vt('Venue unavailable')} onRetry={mode.reload} retryLabel={t('Try again')} />
            <VenueReconnecting mode={mode} />
          </Panel>
        </Col>
      </Grid>
    );
  return (
    <VenueFrame mode={mode}>
      <Room status={mode.status} firstTab={tab} asked={asked} />
    </VenueFrame>
  );
}

function Room({ status, firstTab, asked }: { status: VenueUp; firstTab: TradeTab; asked: Asked }) {
  const { t } = venueTradeCopy.useCopy();
  useOwnMadeWalletConnectedOnEveryDevice();
  const owner = useTradingAddress();
  const session = useDeskSession(owner, status);
  const pairs = usePairs();
  const [tab, setTab] = useState(firstTab);
  const [open, setOpen] = useState(true);
  const [coin, setCoin] = useState<{ asset: string; turn: number } | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const step = useRef('form');
  const desktop = useAppProduct() === 'desktop';
  const [inTicket, setInTicket] = useState<{ asset: string; side: 'buy' | 'sell' } | null>(null);
  const chosen = (owner ? inTicket?.asset : null) ?? coin?.asset ?? asked.asset;
  const market = useTicketMarket(pairs.data?.pairs ?? NO_PAIRS, chosen);
  const onTab = (next: TradeTab, asset?: string) => {
    setTab(next);
    const url = new URL(HREF[next], window.location.origin);
    if (asset && next !== 'convert') url.searchParams.set('asset', asset);
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  };
  const onOpen = (asset?: string) => {
    if (asset && keepsReview(desktop, step.current, coin?.asset ?? asked.asset, asset)) {
      setKept(asset);
      setOpen(true);
      return;
    }
    setKept(null);
    if (asset) {
      onTab(tab, asset);
      setCoin((was) => ({ asset, turn: (was?.turn ?? 0) + 1 }));
    }
    setOpen(true);
  };
  const shared = { status, tab, onTab, open, onClose: () => setOpen(false), onOpen: () => setOpen(true) };
  if (desktop) {
    const ticket =
      owner && pairs.data?.pairs.length ? (
        <DockTicket
          key={`${owner}:${coin?.turn ?? 0}`}
          {...shared}
          owner={owner}
          session={session}
          pairs={pairs.data}
          asked={coin ? { asset: coin.asset, from: null, to: null } : asked}
          stepRef={step}
          kept={kept}
          onAsset={(asset, side) => setInTicket({ asset, side })}
        />
      ) : open ? (
        <NotReady {...shared} dock owner={owner} pairs={pairs} />
      ) : null;
    return (
      <DeskSessionScope session={session} owner={owner} status={status}>
        <Workspace
          scroll
          label={t('Trade')}
          sideLabel={t('Buy, sell or convert')}
          testId="trade-desk"
          side={
            <div className="tk-side">
              {ticket}
              {open ? null : <Reopen onOpen={() => onOpen()} />}
              {market ? (
                <div className="tk-aside">
                  <MarketAside market={market} side={owner && inTicket ? inTicket.side : tab === 'sell' ? 'sell' : 'buy'} facts={!owner} />
                </div>
              ) : null}
            </div>
          }
        >
          <TradeDesk
            owner={owner}
            status={status}
            pairs={pairs.data?.pairs ?? []}
            chosen={chosen}
            onOpen={onOpen}
            verb={tab}
            market={market ? <PriceAndBook market={market} /> : null}
            hours={!market ? null : owner ? <HoursAndFacts market={market} /> : <HourTable market={market} />}
            shown={market?.base ?? null}
          />
        </Workspace>
      </DeskSessionScope>
    );
  }
  return (
    <DeskSessionScope session={session} owner={owner} status={status}>
      <Grid>
        <TradeHead status={status} />
        {owner ? (
          <TradePage key={owner} owner={owner} status={status} pairs={pairs.data?.pairs ?? []} onOpen={onOpen} />
        ) : (
          <NothingYet onOpen={() => setOpen(true)} />
        )}
      </Grid>
      {owner && pairs.data?.pairs.length ? (
        <Trading
          key={`${owner}:${coin?.turn ?? 0}`}
          {...shared}
          owner={owner}
          session={session}
          pairs={pairs.data}
          asked={coin ? { asset: coin.asset, from: null, to: null } : asked}
        />
      ) : open ? (
        <NotReady {...shared} owner={owner} pairs={pairs} />
      ) : null}
    </DeskSessionScope>
  );
}

type Shared = {
  status: VenueUp;
  tab: TradeTab;
  onTab: (tab: TradeTab, asset?: string) => void;
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
};

function Tabs({ tab, onTab }: { tab: TradeTab; onTab: (tab: TradeTab) => void }) {
  const { t } = venueTradeCopy.useCopy();
  const words: Record<TradeTab, string> = { buy: t('Buy'), sell: t('Sell'), convert: t('Convert') };
  const shown = (['buy', 'sell', 'convert'] as const).filter((id) => id === tab || !isHiddenPath(HREF[id].split('?')[0]!));
  return (
    <Seg
      label={t('Buy, sell or convert')}
      chosen={tab}
      options={shown.map((id) => ({ id, label: words[id] }))}
      onChoose={(id) => {
        if (id !== tab) onTab(id);
      }}
    />
  );
}

function Reopen({ onOpen }: { onOpen: () => void }) {
  const { t } = venueTradeCopy.useCopy();
  return (
    <div className="tk-reopen">
      <p>{t('One sheet', { asset: PAY })}</p>
      <Key variant="lime" data-testid="trade-open-card" onClick={onOpen}>
        {t('Buy, sell or convert')}
      </Key>
    </div>
  );
}

function NotReady({
  tab,
  onTab,
  onClose,
  owner,
  pairs,
  dock = false,
}: Shared & { owner: string | null; pairs: PairsRead; dock?: boolean }) {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const Frame = dock ? TradeDock : TradeSheet;
  return (
    <Frame testId="cvt-card" wallet={null} title={t('Trade')} step="form" onClose={onClose} tabs={<Tabs tab={tab} onTab={onTab} />}>
      {!owner ? (
        <>
          <SheetState kind="empty" title={t('Connect to trade')} body={t('Connect to trade body')} />
          <WalletBar />
        </>
      ) : pairs.data ? (
        <SheetState
          kind="empty"
          title={t('No coins title')}
          body={t('No coins body')}
          action={{ label: t('Go to Markets'), href: '/trade' }}
        />
      ) : pairs.failure ? (
        <SheetState kind="error" title={vt('Pairs unread')} onRetry={pairs.reload} retryLabel={t('Try again')} />
      ) : (
        <SheetState kind="loading" rows={4} label={t('Trade')} />
      )}
    </Frame>
  );
}

function DockTicket({
  owner,
  pairs,
  asked,
  onTab,
  onAsset,
  ...rest
}: Shared & {
  owner: string;
  session: DeskSession;
  pairs: NonNullable<PairsRead['data']>;
  asked: Asked;
  stepRef: RefObject<string>;
  kept: string | null;
  onAsset: (asset: string, side: 'buy' | 'sell') => void;
}) {
  const [asset, setAsset] = useState(
    asked.asset ?? inOrder([...new Set(pairs.pairs.filter((p) => p.quote === PAY).map((p) => p.base))])[0] ?? PAY,
  );
  const view = useDockView(owner, asset, pairs.pairs, rest.status);
  const { hideBalances } = usePreferences();
  return (
    <Trading
      {...rest}
      dock
      view={hideBalances ? undefined : view}
      owner={owner}
      pairs={pairs}
      asked={asked}
      onBase={(base, side) => {
        setAsset(base);
        onAsset(base, side);
      }}
      onTab={(next, chosen) => {
        if (chosen) setAsset(chosen);
        onTab(next, chosen);
      }}
    />
  );
}

type CommandProps = {
  asset: string;
  symbol: string;
  side?: 'buy' | 'sell';
  start?: { amount: string; inCoin: boolean };
  onClose: () => void;
};

export function CommandBuy(props: CommandProps) {
  const mode = useVenueMode();
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const { hideBalances } = usePreferences();
  useWhenSet(hideBalances || null, props.onClose);
  if (hideBalances) return null;
  if (mode.mode !== 'on' || !mode.status.available)
    return (
      <TradeSheet testId="cvt-card" wallet={null} title={t('Trade')} step="loading" onClose={props.onClose}>
        {mode.mode === 'checking' ? (
          <SheetState kind="loading" rows={4} label={t('Trade')} />
        ) : (
          <SheetState kind="empty" title={vt('Venue unavailable')} />
        )}
      </TradeSheet>
    );
  return (
    <VenueFrame mode={mode}>
      <CommandOrder {...props} status={mode.status} />
    </VenueFrame>
  );
}

function CommandOrder({ asset, symbol, side = 'buy', start, onClose, status }: CommandProps & { status: VenueUp }) {
  const owner = useTradingAddress();
  const session = useDeskSession(owner, status);
  const pairs = usePairs();
  const { t } = venueTradeCopy.useCopy();
  const shared = { status, tab: side, onTab: () => {}, open: true, onOpen: () => {}, onClose };
  const pair = pairs.data?.pairs.find((p) => p.base === asset && p.quote === PAY);
  return (
    <DeskSessionScope session={session} owner={owner} status={status}>
      {!owner || !pairs.data ? (
        <NotReady {...shared} owner={owner} pairs={pairs} />
      ) : pair?.symbol !== symbol ? (
        <TradeSheet testId="cvt-card" wallet={null} title={t('Trade')} step="route" onClose={onClose}>
          <SheetState kind="empty" title={t('Pair unavailable')} />
        </TradeSheet>
      ) : (
        <Trading
          {...shared}
          command
          start={start}
          key={owner + ':' + symbol + ':' + side}
          owner={owner}
          session={session}
          pairs={pairs.data}
          asked={{ asset, from: null, to: null }}
        />
      )}
    </DeskSessionScope>
  );
}

export function PortfolioTicket({
  asset,
  owner,
  status,
  fallback,
  view,
}: {
  asset: string;
  owner: string;
  status: VenueUp;
  fallback: ReactNode;
  view: TicketView;
}) {
  const session = useDeskSession(owner, status);
  const pairs = usePairs();
  const [tab, setTab] = useState<TradeTab>(view.work.sides.get(asset) ?? 'buy');
  if (!pairs.data?.pairs.some((p) => p.base === asset && p.quote === PAY)) return <>{fallback}</>;
  return (
    <DeskSessionScope session={session} owner={owner} status={status}>
      <Trading
        inline
        view={view}
        key={owner + ':' + asset + ':' + tab}
        status={status}
        owner={owner}
        session={session}
        pairs={pairs.data}
        asked={{ asset, from: null, to: null }}
        tab={tab}
        onTab={(next) => {
          if (next !== 'convert') {
            view.work.sides.set(asset, next);
            view.remember();
            setTab(next);
          }
        }}
        open
        onOpen={() => {}}
        onClose={() => {}}
      />
    </DeskSessionScope>
  );
}

function Trading({
  inline = false,
  dock = false,
  view,
  command = false,
  start,
  status,
  tab,
  onTab,
  open,
  onClose,
  onOpen,
  owner,
  session,
  pairs,
  asked,
  stepRef,
  kept = null,
  onBase,
}: Shared & {
  inline?: boolean;
  dock?: boolean;
  view?: TicketView;
  command?: boolean;
  start?: CommandProps['start'];
  owner: string;
  session: DeskSession;
  pairs: NonNullable<PairsRead['data']>;
  asked: Asked;
  stepRef?: RefObject<string>;
  kept?: string | null;
  onBase?: (asset: string, side: 'buy' | 'sell') => void;
}) {
  const { t } = venueTradeCopy.useCopy();
  const connectMade = useMadeWalletConnect();
  const vt = venueConvertCopy.useCopy().t;
  const draftKey = JSON.stringify([owner, asked.asset, PAY, tab]);
  const trade = useTrade({
    ...(view && inline
      ? {
          draft: {
            saved: view.work.drafts.get(draftKey),
            write: (value) => {
              view.work.drafts.set(draftKey, value);
              view.remember();
            },
          },
        }
      : start
        ? { draft: { saved: start, write: () => {} } }
        : {}),
    owner,
    status,
    pairs: pairs.pairs,
    cash: pairs.cash,
    paused: pairs.paused,
    tab,
    asked,
    onAssetChange: (asset) => onTab(tab, asset),
    t,
  });
  const { conversion } = trade;
  useWhenSet(trade.pair && `${trade.pair.base} ${trade.side}`, () => {
    if (trade.pair) onBase?.(trade.pair.base, trade.side);
  });
  const [aside, setAside] = useState<Aside>({ at: 'form' });
  const [depositing, setDepositing] = useState(false);
  const toForm = () => setAside({ at: 'form' });
  const settle = () => {
    if (conversion.busy) return false;
    if (conversion.done || conversion.notFilled || conversion.limitDone || (inline && conversion.reviewing)) trade.restart();
    conversion.setReviewing(false);
    trade.limitReview.close();
    toForm();
    return true;
  };
  const close = () => {
    if (settle()) onClose();
  };
  const stepBack = () => void settle();
  const onDeposit = () => {
    toForm();
    void connectMade().finally(() => setDepositing(true));
  };
  const onStep = (step: PickKind | 'desk') => setAside(step === 'desk' ? { at: 'desk' } : { at: 'pick', kind: step });
  const buySell = useBuySellForm(trade, onStep, onDeposit, inline);
  const commandForm = useCommandForm(trade, onStep, onDeposit);
  const convert = useConvertForm(trade, onStep, onDeposit);
  const review = useReviewStep(trade, () => setAside({ at: 'wallet' }));
  const receipt = useReceiptStep(trade, owner, close);
  const notFilled = useNotFilledStep(trade);
  const waiting = useWaitingStep(conversion);
  const limit = useLimitStep(trade, close);
  const limitReview = useLimitReviewStep(trade, () => setAside({ at: 'wallet' }));

  if (stepRef) stepRef.current = depositing ? 'deposit' : open ? 'form' : 'closed';
  if (depositing)
    return (
      <Suspense fallback={null}>
        <MoveMoney
          start="deposit"
          onClose={() => {
            setDepositing(false);
            conversion.account.reload();
            onOpen();
          }}
        />
      </Suspense>
    );
  if (!open) return null;

  const back = { label: t('Back'), onPress: toForm };
  const shown = ((): StepParts & { step: string; title: string; back?: typeof back; tabs?: ReactNode; focusId?: string } => {
    if (conversion.unknown) return { step: 'waiting', title: t('Trade'), ...waiting };
    if (conversion.done) return { step: 'receipt', title: t('Receipt'), ...receipt };
    if (conversion.notFilled) return { step: 'failed', title: t('Trade'), ...notFilled };
    if (conversion.limitDone) return { step: 'limit', title: t('Receipt'), ...limit };
    if (aside.at === 'wallet')
      return {
        step: 'wallet',
        title: t('Open wallet and session'),
        back,
        foot: null,
        body: (
          <div className="app-stack" data-testid="trade-wallet">
            <EmailProofNotice />
            <WalletBar />
            <VenueSessionPanel session={session} owner={owner} status={status} />
          </div>
        ),
      };
    if (aside.at === 'desk')
      return {
        step: 'desk',
        title: t('Large amounts'),
        back,
        foot: null,
        focusId: OTC_DESK_ID,
        body: (
          <>
            <OtcConvert />
            <ConvertFaq />
          </>
        ),
      };
    if (aside.at === 'pick')
      return {
        step: `pick-${aside.kind}`,
        title:
          aside.kind === 'coin'
            ? t('Choose a coin')
            : aside.kind === 'pay'
              ? t(tab === 'sell' ? 'Receive in' : 'Pay with')
              : t('Choose an asset'),
        back,
        foot: null,
        body: (
          <Picker
            key={aside.kind}
            kind={aside.kind}
            trade={trade}
            owner={owner}
            status={status}
            onPicked={toForm}
            onDeposit={onDeposit}
            onWallet={() => setAside({ at: 'wallet' })}
          />
        ),
      };
    if (conversion.reviewing && conversion.priced)
      return {
        step: 'review',
        title: t(tab === 'convert' ? 'Review conversion' : tab === 'buy' ? 'Review your buy' : 'Review your sell'),
        back: { label: t('Back'), onPress: () => conversion.setReviewing(false) },
        ...review,
      };
    if (trade.limitReview.shown || trade.limitReview.leaving)
      return {
        step: 'limit-review',
        title: vt('Review limit convert'),
        back: { label: t('Back'), onPress: trade.limitReview.close },
        ...limitReview,
      };
    const tabs = (
      <Tabs
        tab={tab}
        onTab={(next) => {
          trade.restart();
          onTab(next, trade.selectedAsset);
        }}
      />
    );
    if (tab !== 'convert' && !trade.pair)
      return {
        step: 'route',
        title: t('Trade'),
        tabs,
        foot: null,
        body: (
          <SheetState
            kind="empty"
            title={t('Pair unavailable')}
            body={vt('Unlisted body', { from: trade.from, to: trade.to })}
            action={{ label: t('Go to Markets'), href: '/trade' }}
          />
        ),
      };
    if (tab === 'convert' && !trade.pair)
      return {
        step: 'route',
        title: t('Trade'),
        tabs,
        foot: null,
        body: <NoRoute from={trade.from} to={trade.to} onOther={trade.clearPair} />,
      };
    if (command && trade.pair)
      return {
        step: 'form',
        title: commandTitle(trade, t),
        back: { label: t('Back'), onPress: close },
        ...commandForm,
      };
    return { step: 'form', title: t('Trade'), tabs, ...(tab === 'convert' ? convert : buySell) };
  })();
  const locked = conversion.busy || !isFreeStep(shown.step);
  if (stepRef) stepRef.current = locked ? shown.step : 'form';
  const keptNote =
    kept && locked ? (
      <p className="tk-said" role="status">
        {t('Review kept', { coin: kept })}
      </p>
    ) : null;
  if (dock && (shown.step === 'form' || shown.step === 'route')) {
    return (
      <TradeDock
        testId="cvt-card"
        wallet={owner}
        title={t('Trade')}
        step={shown.step}
        busy={conversion.busy}
        onClose={close}
        tabs={shown.tabs}
        model={view && shown.step === 'form' && view.asset === trade.base ? <PriceMove view={view} trade={trade} /> : null}
        foot={shown.foot}
      >
        {shown.body}
      </TradeDock>
    );
  }
  if (inline && shown.step === 'form') {
    return (
      <div className="tk tk--ticket" data-testid="portfolio-order" data-side={tab}>
        <div className="tk-head trace-direction" data-side={tab}>
          <h2 className="app-head">
            {t('Preview trade')}
            <PracticeMark />
          </h2>
          <Seg
            label={t('Buy, sell or convert')}
            chosen={tab}
            options={[
              { id: 'buy', label: t('Buy') + ' ' + trade.base },
              { id: 'sell', label: t('Sell') + ' ' + trade.base },
            ]}
            onChoose={(next) => {
              if (next !== tab) {
                onTab(next);
              }
            }}
          />
        </div>
        {shown.body}
        {view && <PriceMove view={view} trade={trade} />}
        {shown.foot}
      </div>
    );
  }
  return (
    <TradeSheet
      testId="cvt-card"
      onReview={command && shown.step === 'form' && canReviewCommand(trade) ? () => void trade.review() : undefined}
      closeKey={!(command && shown.step === 'form')}
      wallet={owner}
      title={shown.title}
      step={shown.step}
      focusId={shown.focusId}
      back={shown.back}
      busy={conversion.busy}
      onClose={dock && !['receipt', 'limit', 'waiting'].includes(shown.step) ? stepBack : close}
      tabs={shown.tabs}
      foot={
        keptNote ? (
          <>
            {keptNote}
            {shown.foot}
          </>
        ) : (
          shown.foot
        )
      }
    >
      {shown.body}
    </TradeSheet>
  );
}

function NoRoute({ from, to, onOther }: { from: string; to: string; onOther: () => void }) {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const convert = useConvertApi();
  const read = usePolled((signal) => convert.route(from, to, signal), `trade-route:${from}:${to}`, 60_000);
  const code = read.failure?.code ?? null;
  const cash = code === 'trade.convert_cash_not_offered';
  return (
    <>
      {code ? (
        <SheetNotice
          role="alert"
          testId="cvt-route-refused"
          marks={{ 'data-code': code }}
          title={cash ? vt('Cash title') : vt('Unlisted title')}
        >
          {vt(cash ? 'Cash body' : 'Unlisted body', { from, to })}
        </SheetNotice>
      ) : read.failure ? (
        <SheetLine role="alert">{read.failure.message}</SheetLine>
      ) : (
        <SheetState kind="loading" rows={2} label={t('Convert')} />
      )}
      <div className="app-tradenote__keys">
        <Key variant="line" data-testid="cvt-route-other" onClick={onOther}>
          {t('Not offered together')}
        </Key>
      </div>
    </>
  );
}
