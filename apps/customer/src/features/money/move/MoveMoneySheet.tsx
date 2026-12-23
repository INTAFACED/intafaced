import { Suspense, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Amount,
  Seg,
  Door,
  ErrLine,
  Fail,
  Icon,
  IconKey,
  Key,
  Lines,
  MoveMoneyForm,
  moveCanGo,
  Note,
  Receipt,
  RouteBox,
  Row,
  Rows,
  Sheet,
  StatusWord,
  TextField,
  type Line,
  type MoveKind,
  type Place,
} from '@intafaced/ui/app';
import { sleep } from '@intafaced/contracts/sleep';
import type { VenueDeposit, VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import type { OwnMoveView } from '@intafaced/contracts/bank-trading-account-reads';
import { BANK_OWN_MOVES_LIST } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_PAY_YOURSELF_RECORD, BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { useSession } from '../../session';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { useResource } from '../../../shared/resource';
import { useMounted } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { clockTime, stamp } from '../../../shared/time';
import { DESK_PATH } from '../../../app/way-in';
import { RefusalReference } from '../../../shared/refusal-reference';
import {
  APP_CHAIN_ID,
  BetaMoney,
  canonicalAmount,
  createVenueAccountApi,
  createVenueWalletApi,
  depositCoin,
  depositNetworkName,
  estimateNetworkFee,
  gasToken,
  nativeCurrency,
  networkLabel,
  paidNetworkFee,
  shortAddress,
  codeOf,
  toTokenUnits,
  transferCalldata,
  useConnectWallet,
  useVenueDepositRoute,
  useWallet,
  WITHDRAWAL_FOLLOW_EVERY_MS,
  WITHDRAWAL_FOLLOW_MS,
  type VenueDepositRoute,
} from '../../protocol';
import { loadMoveFromSpending, partnerFreeOf, routeBlock, useOwner, useVenueApi, useVenueMode } from '../../trade';
import { AddAuthenticator, useAddAuthenticator, useAddPasskey, type StepUpBegin } from '../../account';
import { useStepUpConfirm } from '../StepUpConfirm';
import { AppFrame } from '../screen/activity-app';
import { usePartnerSpaces } from '../screen/standing-data';
import { partnerReadOf } from '../screen/partner-read';
import { readWallet } from '../screen/where-it-sits';
import { isHiddenPath } from '../screen/deps';
import { askable, manualMoveKey, payRefusal, venueFigures } from '../screen/deps';
import { addressCopy, moveCopy } from './move-copy';
import { SupportedAssets } from '../SupportedAssets';
import { supportedAssetsCopy } from '../supported-assets-copy';
import { AddMoneyPart } from '../add-money/AddMoneyRoom';
import { addMoneyCopy } from '../add-money-copy';
import { moveOpensAt, type MovePart } from '../screen/money-part';
import {
  MOVE_PLACES,
  balanceAfter,
  belowMinimum,
  feeRow,
  receiptFees,
  floorPlaces,
  followDeposit,
  followWithdrawal,
  quickTyped,
  retryAsk,
  sendVenueWithdrawal,
  withdrawKey,
  type MoveTab,
  type WithdrawAsk,
} from './move-flow';
import {
  askSpending,
  sendFromSpending,
  spendingStepUp,
  unfinishedOut,
  type SpendingAsk,
  type SpendingAsked,
  type SpendingSent,
} from './withdraw-from-spending';
import { num } from '../../../data';
import { usePractice } from '../../../shared/practice';
import { PracticeMoves } from '../../../shared/PracticeMoves';

export type MoveStart = MoveTab;

const MoveFromSpending = lazyPart(() => loadMoveFromSpending().then((m) => ({ default: m.MoveFromSpending })), STAY_ON_PAGE);

const ADD_MONEY_THROUGH_PARTNER = '/bank/ramps/new';

type T = ReturnType<typeof moveCopy.useCopy>['t'];

const SPENDING_COIN = 'USDC';
const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 1_500;
const QUICK = ['100', '250', 'Half', 'Max'] as const;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

type DepositFrom = 'wallet' | 'spending' | 'address' | 'partner';
type WithdrawFrom = 'trading' | 'spending';
type Done =
  | { tab: 'spending'; move: OwnMoveView; at: string; record: null }
  | { tab: 'deposit'; hash: string; sent: string; asset: string; at: string; record: VenueDeposit | null }
  | {
      tab: 'withdraw' | 'pay';
      nonce: string;
      asked: string;
      asset: string;
      destination: string;
      at: string;
      record: VenueWithdrawal | null;
      saved?: string | true;
    };
type Step =
  | { kind: 'form' }
  | { kind: 'assets' }
  | { kind: 'partner' }
  | { kind: 'pick'; side: 'from' | 'to' }
  | { kind: 'account' }
  | { kind: 'stepUp'; tab: 'withdraw' | 'pay'; ask: WithdrawAsk }
  | { kind: 'spendingStepUp'; ask: SpendingAsk; again: boolean }
  | { kind: 'spendingUnknown'; asked: SpendingAsked; code?: string; busy: boolean }
  | {
      kind: 'connect';
      after: 'deposit' | 'withdraw' | 'pay';
      expired: boolean;
      kept: { amount: string; asset: string };
      busy: boolean;
      problem: string | null;
    }
  | { kind: 'signing' }
  | { kind: 'following'; reference: string }
  | { kind: 'unknown'; reference: string }
  | {
      kind: 'refused';
      body: string;
      code?: string;
      retry?: { tab: 'withdraw' | 'pay'; ask: WithdrawAsk };
      retrySpending?: { ask: SpendingAsk; again: boolean };
    }
  | { kind: 'receipt'; done: Done };

export function MoveMoneySheet({
  start,
  amount = null,
  at,
  onClose,
}: {
  start: MoveStart;
  amount?: string | null;
  at?: MovePart;
  onClose: () => void;
}) {
  return (
    <AppFrame>
      <div data-focus-sheet="v2-solid">
        <Move start={start} asked={amount} at={at} onClose={onClose} />
      </div>
    </AppFrame>
  );
}

function backLabel(t: T): string {
  const path = typeof window === 'undefined' ? '' : window.location.pathname;
  if (path.startsWith('/home')) return t('Back to Home');
  if (path.startsWith('/trade')) return t('Back to the desk');
  if (path.startsWith('/money')) return t('Back to Money');
  if (path === '/wallet') return t('Back to your wallet');
  return t('Done');
}

function arrivesIn(seconds: number | null, t: T): string {
  if (seconds === null) return t('Line not known');
  return seconds < 45
    ? t('Line arrives seconds', { count: seconds })
    : t('Line arrives minutes', { count: Math.max(1, Math.round(seconds / 60)) });
}

function known(fee: { known: true; value: string } | { known: false } | undefined, asset: string, t: T): string {
  return fee && fee.known ? `${num.exactPrice(fee.value)} ${asset}` : t('Line not known');
}

function venueFeeText(terms: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null, asset: string, t: T): string {
  if (!terms || terms.fee.known) return known(terms?.fee, asset, t);
  return t(terms.networkFee.known ? 'Line no fee besides' : 'Line not published');
}

function feeLine(read: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null, asset: string, test: boolean, t: T): Line {
  const row = feeRow(read);
  const label = row.label === 'both' ? t('Line fees') : t('Line network fee');
  return {
    label,
    value: row.amount === null ? t('Line not known') : <InTest test={test}>{`${num.exactPrice(row.amount)} ${asset}`}</InTest>,
  };
}

function InTest({ test: _test, children }: { test: boolean; children: ReactNode }) {
  return <span className="app-num">{children}</span>;
}

function Move({ start, asked, at, onClose }: { start: MoveTab; asked: string | null; at?: MovePart; onClose: () => void }) {
  const { t } = moveCopy.useCopy();
  const { timeZone, hideBalances: hide } = usePreferences();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const owner = useOwner();
  const venueMode = useVenueMode();
  const venueUp = venueMode.mode === 'on' && venueMode.status.available ? venueMode.status : null;
  const venueName = venueUp?.venue.displayName ?? '';
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const venueReads = useVenueApi();
  const connections = useMemo(() => createVenueWalletApi(api), [api]);
  const connectOwn = useConnectWallet(wallet.sign);
  const route = useVenueDepositRoute();
  const held = usePartnerSpaces();
  const partner = partnerReadOf(held.failure ? null : held.data, held.failure);
  const mounted = useMounted();
  const practice = usePractice();
  const [revision, setRevision] = useState(0);

  const routeOk: VenueDepositRoute | null = route === 'checking' ? null : route;
  const coin = routeOk ? depositCoin(routeOk) : 'USDC';
  const test = venueUp?.test ?? false;
  const venueRead = useResource(
    async () => {
      if (!owner || !venueUp) return { ok: true as const, data: null };
      const [read, drawn] = await Promise.all([account.balances(owner), venueReads.accountSummary(owner)]);
      if (!read.ok) return read;
      return drawn.ok
        ? { ok: true as const, data: venueFigures(read.data.value, drawn.data.value.asset, drawn.data.value.withdrawable) }
        : drawn;
    },
    `move-venue:${owner ?? ''}:${venueUp ? 'up' : 'down'}:${revision}`,
  );
  const venue = venueRead.resource.status === 'ready' ? venueRead.resource.data : null;
  const walletRead = useResource(
    async () => {
      if (!owner || !routeOk) return { ok: true as const, data: null };
      const read = await readWallet((method, params) => wallet.read(method, params), routeOk.chainId, owner, [
        { address: routeOk.token, symbol: coin, decimals: routeOk.tokenDecimals },
      ]);
      return { ok: true as const, data: read.ok ? (read.rows[0]?.amount ?? '0') : null };
    },
    `move-wallet:${owner ?? ''}:${routeOk?.token ?? ''}:${revision}`,
  );
  const walletHeld = walletRead.resource.status === 'ready' ? walletRead.resource.data : null;
  const gasRead = useResource(
    async () => ({
      ok: true as const,
      data: owner && routeOk ? await estimateNetworkFee((method, params) => wallet.read(method, params), routeOk, owner, 1n) : null,
    }),
    `move-gas:${owner ?? ''}:${routeOk?.token ?? ''}`,
  );
  const gasFee = gasRead.resource.status === 'ready' ? gasRead.resource.data : null;
  const venueCoin = venue ? depositCoin(venue) : coin;
  const terms = useResource(
    (signal) => (owner && venue ? account.withdrawalTerms(owner, venue.asset, signal) : Promise.resolve({ ok: true as const, data: null })),
    `move-terms:${owner ?? ''}:${venue?.asset ?? ''}`,
  );
  const termsNow = terms.resource.status === 'ready' && terms.resource.data ? terms.resource.data.value : null;
  const pay = useResource((signal) => api.call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }), `move-pay:${userId ?? ''}:${revision}`);
  const summary = pay.resource.status === 'ready' ? pay.resource.data : null;
  const payIn = summary && !('unset' in summary.payIn) ? summary.payIn : null;
  const realised = summary && !('unread' in summary.realised) ? summary.realised : null;

  const tabs: MoveKind<MoveTab>[] = [
    { id: 'deposit', label: t('Tab deposit') },
    { id: 'withdraw', label: t('Tab withdraw') },
    ...(isHiddenPath('/wallet/send') ? [] : [{ id: 'send' as const, label: t('Tab send') }]),
    ...(partner.state === 'none' ? [] : [{ id: 'pay' as const, label: t('Tab pay') }]),
  ];
  const startOffered = tabs.some((k) => k.id === start);
  const [tab, setTab] = useState<MoveTab>(startOffered ? start : 'deposit');
  const [from, setFrom] = useState<DepositFrom>('wallet');
  const fromChosen = useRef(false);
  const spendingFree = coin === SPENDING_COIN ? (partnerFreeOf(held.data, SPENDING_COIN)?.free ?? null) : null;
  const spendingReaches = routeBlock(routeOk) === null;
  const spendingHolds = spendingReaches && spendingFree !== null && /[1-9]/.test(spendingFree);
  const walletHolds = walletRead.resource.status === 'loading' || /[1-9]/.test(walletHeld ?? '');
  const [withdrawFrom, setWithdrawFrom] = useState<WithdrawFrom>('trading');
  const withdrawFromChosen = useRef(false);
  const spendingCoin = partnerFreeOf(held.data, SPENDING_COIN)?.free ?? null;
  const spendingCanLeave = spendingCoin !== null && /[1-9]/.test(spendingCoin);
  const [entry, setEntry] = useState<{ amount: string; derived: boolean; asked?: boolean }>(
    asked !== null && startOffered ? { amount: asked, derived: false, asked: true } : { amount: '0', derived: false },
  );
  const untyped = entry.asked === true || !/[1-9]/.test(entry.amount);
  const askedAmount = entry.asked ? entry.amount : null;
  const [step, setStep] = useState<Step>(() => ({ kind: moveOpensAt(at, isHiddenPath(ADD_MONEY_THROUGH_PARTNER)) }));
  const [problem, setProblem] = useState<string | null>(null);
  const [sendTo, setSendTo] = useState('');
  const payTyped = useRef(false);
  if (tab === 'pay' && !hide && !payTyped.current && realised && /[1-9]/.test(realised.amount) && !realised.amount.startsWith('-')) {
    payTyped.current = true;
    setEntry({ amount: floorPlaces(realised.amount), derived: true });
  }
  if (tab === 'deposit' && !fromChosen.current && owner && routeOk && spendingHolds && !walletHolds && untyped) {
    fromChosen.current = true;
    setFrom('spending');
  }
  const tradingRead = venueMode.mode !== 'checking' && venueRead.resource.status !== 'loading';
  const tradingHolds = /[1-9]/.test(venue ? floorPlaces(venue.withdrawable) : '');
  if (tab === 'withdraw' && !withdrawFromChosen.current && owner && tradingRead && !tradingHolds && spendingCanLeave && untyped) {
    withdrawFromChosen.current = true;
    setWithdrawFrom('spending');
  }
  const fromSpending = tab === 'withdraw' && withdrawFrom === 'spending';
  const ownMoves = useResource(
    (signal) =>
      tab === 'withdraw' ? api.call(BANK_OWN_MOVES_LIST, { limit: 20 }, { signal }) : Promise.resolve({ ok: true as const, data: [] }),
    `move-own:${userId ?? ''}:${tab === 'withdraw'}:${revision}`,
  );
  const unfinished = owner && ownMoves.resource.status === 'ready' ? unfinishedOut(ownMoves.resource.data, owner) : [];
  const typed = hide && entry.derived ? '0' : entry.amount;

  const partnerName = partner.state === 'read' && partner.label ? partner.label : null;
  const places: Record<'wallet' | 'trading' | 'spending' | 'address' | 'partner' | 'other', Place> = {
    wallet: {
      name: t('Place wallet'),
      sub: owner && !hide ? shortAddress(owner) : t('Place wallet sub'),
      icon: 'money',
      ...(walletHeld !== null ? { available: floorPlaces(walletHeld) } : {}),
      masked: hide,
    },
    trading: {
      name: t('Place trading'),
      sub: venueRead.resource.status === 'loading' ? t('Reading') : t('Line not known'),
      icon: 'trade',
      ...(venue ? { available: floorPlaces(askable(venue, termsNow?.fee.known ? termsNow.fee.value : null)) } : {}),
      masked: hide,
    },
    spending: {
      name: t('Place spending'),
      sub: partnerName ? t('Place spending sub', { partner: partnerName }) : t('Place spending sub unnamed'),
      icon: 'pay',
    },
    address: { name: t('Place address'), sub: t('Place address sub'), icon: 'receive' },
    partner: {
      name: t('Place partner'),
      sub: partnerName ? t('Place partner sub', { partner: partnerName }) : t('Place partner sub unnamed'),
      icon: 'pay',
    },
    other: { name: t('Place other address'), sub: t('Place other address sub'), icon: 'send' },
  };

  const spendingPlace: Place = {
    ...places.spending,
    ...(spendingCoin === null ? {} : { available: floorPlaces(spendingCoin) }),
    masked: hide,
  };
  const source = tab === 'deposit' ? places.wallet : fromSpending ? spendingPlace : places.trading;

  const pickWithdrawFrom = (next: WithdrawFrom) => {
    withdrawFromChosen.current = true;
    setWithdrawFrom(next);
    setProblem(null);
    setEntry({ amount: '0', derived: false });
  };
  const pickFrom = (next: DepositFrom) => {
    fromChosen.current = true;
    setFrom(next);
  };
  const choose = (next: MoveTab) => {
    setTab(next);
    setProblem(null);
    setStep({ kind: 'form' });
    if (next !== 'deposit') {
      fromChosen.current = false;
      setFrom('wallet');
    }
  };
  const quick = hide ? QUICK.slice(0, 2) : QUICK;
  const mask = (v: string) => (hide ? '••••' : v);
  const typeIt = (next: string) => {
    setProblem(null);
    if (tab === 'pay') payTyped.current = true;
    setEntry({ amount: quickTyped(next, source.available), derived: next === 'Half' || next === 'Max' });
  };
  const back = backLabel(t);
  const typedAmount = canonicalAmount(typed.replace(/\.$/, ''));
  const entryNote = (available: string, over: boolean) =>
    fromSpending ? t(over ? 'Over spending' : 'In spending', { amount: available }) : tradingNote(available, over);
  const tradingNote = (available: string, over: boolean) =>
    tab === 'withdraw' && venue?.asset === 'USDC-PERP' && !hide
      ? t('Futures withdrawal', { amount: t(over ? 'Over trading' : 'In trading', { amount: available }) })
      : t(tab === 'deposit' ? (over ? 'Over wallet' : 'In wallet') : over ? 'Over trading' : 'In trading', { amount: available });
  const after = (held: string | null | undefined, fee: string) => {
    const left = (tab === 'deposit' ? places.wallet : places.trading).available;
    const moving = typedAmount === null || (left !== undefined && belowMinimum(left, typedAmount)) ? '0' : typedAmount;
    return held == null ? null : balanceAfter(held, moving, fee);
  };
  const seg = <Seg options={tabs} chosen={tab} onChoose={choose} label={t('Kinds')} />;
  const plain = (children: ReactNode, foot?: ReactNode) => (
    <Sheet title={t('Title')} onClose={onClose} tabs={seg} foot={foot}>
      {children}
      {fromSpending ? <BetaMoney chainId={APP_CHAIN_ID} /> : routeOk ? <BetaMoney chainId={routeOk.chainId} /> : null}
    </Sheet>
  );

  async function deposit() {
    if (!owner || !routeOk) return;
    const amount = typedAmount;
    const units = amount === null ? null : toTokenUnits(amount, routeOk.tokenDecimals);
    if (amount === null || units === null) return setProblem(t('Refused amount', { count: MOVE_PLACES }));
    if (belowMinimum(amount, routeOk.minimum))
      return setProblem(t('Deposit below minimum', { amount: routeOk.minimum ?? '', asset: coin }));
    if (wallet.chainId !== null && wallet.chainId !== routeOk.chainId)
      return setProblem(t('Deposit wrong network', { network: depositNetworkName(routeOk) }));
    setStep({ kind: 'signing' });
    const allowed = await connections.authorize(owner, 'deposit');
    if (!mounted.current) return;
    if (!allowed.ok) return setStep(connectFirst(allowed, 'deposit', { amount: num.exactPrice(amount), asset: coin }));
    const sent = await wallet.sign({ kind: 'transaction', to: routeOk.token, data: transferCalldata(routeOk.address, units) });
    if (!mounted.current) return;
    if (sent.status !== 'sent')
      return setStep({
        kind: 'refused',
        body:
          sent.status === 'rejected'
            ? t('Refused wallet rejected')
            : t('Refused wallet failed', { detail: sent.status === 'failed' ? sent.message : '' }),
      });
    const at = new Date().toISOString();
    setStep({ kind: 'receipt', done: { tab: 'deposit', hash: sent.hash, sent: amount, asset: coin, at, record: null } });
    await followDeposit(
      async () => {
        const read = await account.deposits(owner);
        return read.ok ? read.data.value : null;
      },
      sent.hash,
      {
        pause: sleep,
        every: FOLLOW_EVERY_MS,
        until: Date.now() + FOLLOW_MS,
        alive: () => mounted.current,
        onRecord: (record) =>
          setStep((now) =>
            now.kind === 'receipt' && now.done.tab === 'deposit' ? { kind: 'receipt', done: { ...now.done, record } } : now,
          ),
      },
    );
    if (mounted.current) setRevision((n) => n + 1);
  }

  function connectFirst(
    failure: { message?: string; code?: string; reason?: string },
    after: 'deposit' | 'withdraw' | 'pay',
    kept: { amount: string; asset: string },
  ): Step {
    const code = codeOf(failure as Parameters<typeof codeOf>[0]);
    if (code === 'protocol.venue_connection_none' || code === 'protocol.venue_connection_expired')
      return { kind: 'connect', after, expired: code === 'protocol.venue_connection_expired', kept, busy: false, problem: null };
    const words = (failure.message ?? '').replace(/^[a-z_]+\.[a-z_.]+:\s*/, '').trim();
    return { kind: 'refused', body: t('Refused generic', { detail: words || t('Line not known') }), ...(code ? { code } : {}) };
  }

  async function connectThen(after: 'deposit' | 'withdraw' | 'pay') {
    if (!owner) return;
    setStep((now) => (now.kind === 'connect' ? { ...now, busy: true, problem: null } : now));
    const connected = await connectOwn(owner);
    if (!mounted.current) return;
    if (!connected.ok)
      return setStep((now) => (now.kind === 'connect' ? { ...now, busy: false, problem: connected.detail ?? t('Connect declined') } : now));
    setStep({ kind: 'form' });
    if (after === 'deposit') await deposit();
    else await askPayout(after);
  }

  async function askPayout(kind: 'withdraw' | 'pay') {
    if (!owner || !venue) return;
    const amount = typedAmount;
    if (amount === null) return setProblem(t('Refused amount', { count: MOVE_PLACES }));
    if (kind === 'pay') {
      if (!payIn) return;
      const fee = termsNow && termsNow.fee.known ? termsNow.fee.value : null;
      if (payRefusal(amount, venue.withdrawable, fee, venue.feeTaken) !== null)
        return setProblem(t('Refused generic', { detail: `${askable(venue, fee)} ${venueCoin}` }));
    }
    setStep({ kind: 'signing' });
    const allowed = await connections.authorize(owner, 'withdraw');
    if (!mounted.current) return;
    if (!allowed.ok) return setStep(connectFirst(allowed, kind, { amount: num.exactPrice(amount), asset: venueCoin }));
    const key = kind === 'pay' ? manualMoveKey(owner, Date.now()) : withdrawKey(owner, Date.now());
    const destination = kind === 'pay' && payIn ? payIn.address.toLowerCase() : owner;
    setStep({ kind: 'stepUp', tab: kind, ask: { owner, asset: venue.asset, amount, destination, key } });
  }

  function askFromSpending() {
    if (!owner) return;
    if (typedAmount === null) return setProblem(t('Refused amount', { count: MOVE_PLACES }));
    setStep({
      kind: 'spendingStepUp',
      ask: { moveId: crypto.randomUUID(), amount: typedAmount, asset: SPENDING_COIN, wallet: owner.toLowerCase() },
      again: false,
    });
  }

  async function payFromSpending(ask: SpendingAsk, stepUpApprovalId: string, again: boolean) {
    setStep({ kind: 'signing' });
    settleSpending(ask, again, await sendFromSpending(api, wallet.sign, ask, stepUpApprovalId, again));
  }

  async function checkSpending(asked: SpendingAsked) {
    setStep({ kind: 'spendingUnknown', asked, busy: true });
    settleSpending(asked.ask, true, await askSpending(api, asked, true));
  }

  function settleSpending(ask: SpendingAsk, again: boolean, sent: SpendingSent) {
    if (!mounted.current) return;
    if (sent.kind === 'sent') {
      setRevision((n) => n + 1);
      held.reload();
      return setStep({
        kind: 'receipt',
        done: { tab: 'spending', move: sent.move, at: sent.move.sentAt ?? sent.move.createdAt, record: null },
      });
    }
    if (sent.kind === 'unknown')
      return setStep({ kind: 'spendingUnknown', asked: sent.asked, busy: false, ...(sent.code ? { code: sent.code } : {}) });
    setRevision((n) => n + 1);
    const body =
      sent.kind === 'wallet'
        ? sent.status === 'rejected'
          ? t('Refused wallet rejected')
          : t('Refused wallet failed', { detail: sent.detail })
        : t('Refused generic', { detail: sent.detail });
    const code = sent.kind === 'wallet' ? undefined : sent.code;
    setStep({
      kind: 'refused',
      body,
      ...(code ? { code } : {}),
      ...(sent.kind === 'refused' && !again ? {} : { retrySpending: { ask, again } }),
    });
  }

  async function payout(kind: 'withdraw' | 'pay', ask: WithdrawAsk, stepUpApprovalId: string) {
    setStep({ kind: 'signing' });
    const sent = await sendVenueWithdrawal(account, wallet.sign, ask, stepUpApprovalId);
    if (!mounted.current) return;
    const again = retryAsk(sent, ask);
    if (sent.kind === 'wallet')
      return setStep({
        kind: 'refused',
        body: sent.status === 'rejected' ? t('Refused wallet rejected') : t('Refused wallet failed', { detail: sent.detail }),
        ...(again ? { retry: { tab: kind, ask: again } } : {}),
      });
    if (sent.kind === 'refused')
      return setStep({
        kind: 'refused',
        body: sent.at === 'venue' ? t('Refused venue', { detail: sent.detail }) : t('Refused generic', { detail: sent.detail }),
        code: sent.code,
        ...(again ? { retry: { tab: kind, ask: again } } : {}),
      });
    let saved: string | true | undefined;
    if (kind === 'pay') {
      const recorded = await api.call(BANK_PAY_YOURSELF_RECORD, {
        moveKey: ask.key,
        owner: ask.owner,
        nonce: sent.nonce,
        amount: ask.amount,
      });
      if (!mounted.current) return;
      saved = recorded.ok ? true : recorded.message;
    }
    const at = new Date().toISOString();
    const receipt = (record: VenueWithdrawal | null): Step => ({
      kind: 'receipt',
      done: { tab: kind, nonce: sent.nonce, asked: ask.amount, asset: ask.asset, destination: ask.destination, at, record, saved },
    });
    const accepted = sent.kind === 'sent';
    setStep(accepted ? receipt(null) : { kind: 'following', reference: sent.nonce });
    const last = await followWithdrawal(
      async (nonce) => {
        const read = await account.withdrawal(ask.owner, nonce);
        return read.ok ? read.data.value : null;
      },
      sent.nonce,
      {
        pause: sleep,
        every: WITHDRAWAL_FOLLOW_EVERY_MS,
        until: Date.now() + WITHDRAWAL_FOLLOW_MS,
        alive: () => mounted.current,
        onRecord: (record) => setStep(receipt(record)),
      },
    );
    if (!mounted.current) return;
    if (!last && !accepted) setStep({ kind: 'unknown', reference: sent.nonce });
    setRevision((n) => n + 1);
  }

  if (step.kind === 'receipt')
    return (
      <MoveReceipt
        done={step.done}
        chainId={routeOk?.chainId ?? null}
        readReceipt={wallet.receipt}
        tradingNow={venue?.withdrawable ?? null}
        walletNow={walletHeld}
        terms={termsNow}
        test={test}
        back={back}
        onClose={onClose}
        t={t}
        zone={timeZone}
      />
    );
  if (step.kind === 'stepUp')
    return (
      <StepUpSheet
        request={() => venueStepUp(step.ask)}
        kept={{ amount: step.ask.amount, asset: depositCoin(step.ask), address: shortAddress(step.ask.destination) }}
        onApproved={(id) => void payout(step.tab, step.ask, id)}
        onBack={() => setStep({ kind: 'form' })}
        onClose={onClose}
        t={t}
      />
    );
  if (step.kind === 'spendingStepUp')
    return (
      <StepUpSheet
        key={step.ask.moveId}
        request={() => spendingStepUp(step.ask)}
        kept={{ amount: step.ask.amount, asset: step.ask.asset, address: shortAddress(step.ask.wallet) }}
        onApproved={(id) => void payFromSpending(step.ask, id, step.again)}
        onBack={() => setStep({ kind: 'form' })}
        onClose={onClose}
        t={t}
      />
    );
  if (step.kind === 'spendingUnknown')
    return (
      <Sheet title={t('Unknown title')} onClose={onClose}>
        <div data-testid="move-spending-unknown" data-code={step.code}>
          <Note
            center
            tight
            disc="alert"
            name={t('Unknown title')}
            sub={t('Unknown spending body', { amount: num.exactPrice(step.asked.ask.amount), asset: step.asked.ask.asset })}
            keys={
              <Key variant="lime" disabled={step.busy} onClick={() => void checkSpending(step.asked)}>
                {step.busy ? t('Step up checking') : t('Check again')}
              </Key>
            }
          />
          {step.code ? <RefusalReference code={step.code} /> : null}
        </div>
      </Sheet>
    );
  if (step.kind === 'connect') {
    const hidden = isHiddenPath('/wallet/venue');
    return (
      <Sheet
        title={t('Connect title')}
        onClose={onClose}
        foot={
          <Key variant="grey" onClick={() => setStep({ kind: 'form' })}>
            {t('Step up back')}
          </Key>
        }
      >
        <div data-testid="move-connect" data-expired={step.expired}>
          <Note
            center
            tight
            disc="lock"
            name={t(step.expired ? 'Connect expired' : 'Need connection')}
            sub={hidden ? t('Connect hidden') : t('Connect body', step.kept)}
            keys={
              hidden ? undefined : (
                <Key variant="lime" disabled={step.busy} onClick={() => void connectThen(step.after)}>
                  {step.busy ? t('Connect busy') : t('Connect account door')}
                </Key>
              )
            }
          />
        </div>
        {step.problem ? <ErrLine>{step.problem}</ErrLine> : null}
      </Sheet>
    );
  }
  if (step.kind === 'signing')
    return (
      <Sheet title={t('Signing title')} onClose={onClose}>
        <Note center tight disc="clock" name={t('Signing title')} sub={t('Signing body')} />
      </Sheet>
    );
  if (step.kind === 'following')
    return (
      <Sheet title={t('Following title')} onClose={onClose}>
        <Note center tight disc="clock" name={t('Following title')} sub={t('Following body')} />
      </Sheet>
    );
  if (step.kind === 'unknown')
    return (
      <Sheet
        title={t('Unknown title')}
        onClose={onClose}
        foot={
          <Key variant="grey" wide="receipt-back" onClick={onClose}>
            {back}
          </Key>
        }
      >
        <div data-testid="move-unknown">
          <Note
            center
            tight
            disc="alert"
            name={t('Unknown title')}
            sub={t('Unknown body', { ref: step.reference })}
            keys={<Door href="/money/activity">{t('See activity')}</Door>}
          />
        </div>
      </Sheet>
    );
  if (step.kind === 'refused')
    return (
      <Sheet title={t('Refused title')} onClose={onClose}>
        <div data-testid="move-refused" data-code={step.code}>
          <Fail
            name={t('Refused title')}
            sub={
              <>
                {step.body}
                {step.code ? <span className="app-t3"> {step.code}</span> : null}
              </>
            }
          />
        </div>
        {step.retrySpending ? (
          <Key variant="grey" onClick={() => setStep({ kind: 'spendingStepUp', ...step.retrySpending! })}>
            {t('Try again')}
          </Key>
        ) : step.retry ? (
          <Key variant="grey" onClick={() => setStep({ kind: 'stepUp', tab: step.retry!.tab, ask: step.retry!.ask })}>
            {t('Try again')}
          </Key>
        ) : (
          <Key variant="grey" onClick={() => setStep({ kind: 'form' })}>
            {t('Try again')}
          </Key>
        )}
      </Sheet>
    );
  if (step.kind === 'assets')
    return (
      <Sheet title={supportedAssetsCopy.t('title')} onClose={() => setStep({ kind: 'form' })}>
        <SupportedAssets />
      </Sheet>
    );
  if (step.kind === 'partner')
    return (
      <Sheet title={addMoneyCopy.t('title')} onClose={() => setStep({ kind: 'form' })}>
        <AddMoneyPart />
      </Sheet>
    );
  if (step.kind === 'pick') {
    const options: { id: string; place: Place; pick: () => void }[] =
      tab === 'deposit' && step.side === 'from'
        ? [
            { id: 'wallet', place: places.wallet, pick: () => pickFrom('wallet') },
            ...(partner.state === 'none' || coin !== SPENDING_COIN || !spendingReaches
              ? []
              : [{ id: 'spending', place: places.spending, pick: () => pickFrom('spending') }]),
            { id: 'address', place: places.address, pick: () => pickFrom('address') },
            ...(partner.state === 'none' || isHiddenPath(ADD_MONEY_THROUGH_PARTNER)
              ? []
              : [{ id: 'partner', place: places.partner, pick: () => pickFrom('partner') }]),
          ]
        : tab === 'withdraw' && step.side === 'from'
          ? [
              { id: 'trading', place: places.trading, pick: () => pickWithdrawFrom('trading') },
              { id: 'spending', place: spendingPlace, pick: () => pickWithdrawFrom('spending') },
            ]
          : [
              { id: 'wallet', place: places.wallet, pick: () => choose('withdraw') },
              ...(tabs.some((k) => k.id === 'pay') ? [{ id: 'spending', place: places.spending, pick: () => choose('pay') }] : []),
            ];
    return (
      <Sheet title={step.side === 'from' ? t('Pick from') : t('Pick to')} onClose={() => setStep({ kind: 'form' })}>
        <Rows label={step.side === 'from' ? t('Pick from') : t('Pick to')}>
          {options.map((o) => (
            <li key={o.id}>
              <Row
                lead={<IconLead place={o.place} />}
                name={o.place.name}
                sub={o.place.sub}
                chevron
                onPress={() => {
                  o.pick();
                  setStep({ kind: 'form' });
                }}
              />
            </li>
          ))}
        </Rows>
      </Sheet>
    );
  }

  if (step.kind === 'account') {
    const moves: Line[] =
      tab === 'deposit' && routeOk
        ? [
            { label: t('Line network'), value: depositNetworkName(routeOk) },
            { label: t('Line minimum'), value: routeOk.minimum ? `${routeOk.minimum} ${coin}` : t('Line minimum none') },
          ]
        : [
            { label: t('Line venue fee'), value: venueFeeText(termsNow, venueCoin, t) },
            { label: t('Line network fee'), value: known(termsNow?.networkFee, venueCoin, t) },
          ];
    return (
      <Sheet
        title={t('Place trading')}
        onClose={() => setStep({ kind: 'form' })}
        foot={
          <Key variant="grey" onClick={() => setStep({ kind: 'form' })}>
            {t('Step up back')}
          </Key>
        }
      >
        <div className="app-box" data-testid="move-account">
          <Lines lines={[{ label: t('Line venue'), value: venueName }, ...moves]} />
        </div>
        {tab === 'deposit' && routeOk ? <p className="app-label app-t2">{depositFeeText(routeOk, t)}</p> : null}
      </Sheet>
    );
  }

  const needWallet = !owner;
  const needWalletNote = (
    <Note
      center
      tight
      disc="money"
      name={t('Need wallet')}
      keys={isHiddenPath('/wallet') ? undefined : <Door href="/wallet">{t('Need wallet door')}</Door>}
    />
  );
  if (practice && tab !== 'send') return plain(<PracticeMoves />);
  if (needWallet && !(tab === 'deposit' && (from === 'address' || from === 'partner'))) return plain(needWalletNote);
  if (!venueUp && tab !== 'send' && !fromSpending) return plain(<Note center tight disc="alert" name={t('Venue off')} />);

  if (tab === 'deposit') {
    if (route === 'checking') return plain(<Note center tight disc="clock" name={t('Reading')} />);
    if (!routeOk && from !== 'partner') return plain(<Note center tight disc="alert" name={t('Deposit no route')} />);
    const network = routeOk ? depositNetworkName(routeOk) : '';
    const routeLines: Line[] = routeOk
      ? [
          { label: t('Line network'), value: network },
          { label: t('Line minimum'), value: routeOk.minimum ? `${routeOk.minimum} ${coin}` : t('Line minimum none') },
          { label: t('Line fee'), value: depositFeeText(routeOk, t) },
          { label: t('Line arrives'), value: depositArrives(routeOk, t) },
        ]
      : [];
    if (from === 'partner')
      return plain(
        <RouteBox
          from={places.partner}
          to={places.spending}
          lines={[]}
          currency={coin}
          decimals={MOVE_PLACES}
          onFrom={() => setStep({ kind: 'pick', side: 'from' })}
        />,
        <Key variant="lime" href={ADD_MONEY_THROUGH_PARTNER} onPress={() => setStep({ kind: 'partner' })}>
          {t('Place partner')}
        </Key>,
      );
    if (from === 'address' && routeOk) {
      const straight = routeOk.credits === 'account';
      const address = straight ? routeOk.address : owner;
      if (!address) return plain(needWalletNote);
      return plain(
        <>
          <RouteBox
            from={{ ...places.address, sub: '' }}
            to={straight ? places.trading : places.wallet}
            lines={[]}
            currency={coin}
            decimals={MOVE_PLACES}
            onFrom={() => setStep({ kind: 'pick', side: 'from' })}
          />
          <p className="app-label app-t2">
            {t(straight ? 'Deposit address lead' : 'Receive address lead', { asset: coin, network, venue: venueName })}
          </p>
          <DepositDetails key={JSON.stringify([address, hide])} address={address} coin={coin} lines={routeLines} hidden={hide} t={t} />
        </>,
        straight ? undefined : (
          <Key
            variant="lime"
            onClick={() => {
              setRevision((n) => n + 1);
              pickFrom('wallet');
            }}
          >
            {t('Receive address next')}
          </Key>
        ),
      );
    }
    if (!routeOk) return plain(<Note center tight disc="alert" name={t('Deposit no route')} />);
    if (from === 'spending' && owner)
      return plain(
        <>
          <RouteBox
            from={{ ...places.spending, ...(spendingFree === null ? {} : { available: floorPlaces(spendingFree) }), masked: hide }}
            to={places.trading}
            lines={[]}
            currency={coin}
            decimals={MOVE_PLACES}
            onFrom={() => setStep({ kind: 'pick', side: 'from' })}
          />
          <Suspense fallback={<Note center tight disc="clock" name={t('Reading')} />}>
            <MoveFromSpending owner={owner} venueName={venueName} amount={askedAmount} onMoved={() => setRevision((n) => n + 1)} />
          </Suspense>
        </>,
      );
    const spendingDoor = spendingHolds ? (
      <Key variant="grey" onClick={() => pickFrom('spending')}>
        {t('Use spending')}
      </Key>
    ) : null;
    const tradingAfter = after(venue?.withdrawable, '0');
    const drawnLines: Line[] = [
      { label: t('Line arrives'), value: depositArrives(routeOk, t) },
      {
        label: t('Line network fee'),
        value: (
          <InTest test={test}>
            {gasFee?.known
              ? `${num.coin(gasFee.amount)} ${gasToken(routeOk.chainId).symbol}`
              : t('Line fee paid in', { gas: gasToken(routeOk.chainId).symbol })}
          </InTest>
        ),
      },
      {
        label: t('Line trading after'),
        value: mask(tradingAfter === null ? t('Line not known') : `${num.exactPrice(tradingAfter)} ${coin}`),
      },
    ];
    if (!hide && walletHeld !== null && !/[1-9]/.test(walletHeld) && venueRead.resource.status !== 'loading') {
      const ready = venue ? floorPlaces(venue.withdrawable) : '0';
      const name = t('Wallet empty', { asset: coin });
      return plain(
        <>
          <div data-testid="move-wallet-empty">
            {/[1-9]/.test(ready) ? (
              <Note
                name={name}
                sub={t('Wallet empty ready', { amount: num.exact(ready), asset: coin })}
                keys={<Door href={DESK_PATH}>{t('Wallet empty desk')}</Door>}
              />
            ) : (
              <Note
                name={name}
                sub={
                  <>
                    {t('Wallet empty fund', { asset: coin, network })} <span className="app-num app-actwrap">{owner}</span>
                  </>
                }
                keys={<CopyKey text={owner ?? ''} t={t} />}
              />
            )}
          </div>
          {spendingDoor}
          <RouteBox
            from={places.wallet}
            to={places.trading}
            lines={drawnLines}
            currency={coin}
            decimals={MOVE_PLACES}
            onFrom={() => setStep({ kind: 'pick', side: 'from' })}
            onTo={() => setStep({ kind: 'account' })}
          />
        </>,
      );
    }
    return plain(
      <MoveMoneyForm
        typed={typed}
        onType={typeIt}
        quick={quick}
        from={places.wallet}
        to={places.trading}
        lines={drawnLines}
        currency={coin}
        decimals={MOVE_PLACES}
        onFrom={() => setStep({ kind: 'pick', side: 'from' })}
        onTo={() => setStep({ kind: 'account' })}
        note={entryNote}
        extra={
          <>
            {problem ? <ErrLine>{problem}</ErrLine> : null}
            {spendingDoor}
          </>
        }
      />,
      moveCanGo(typed, places.wallet, MOVE_PLACES) ? (
        <Key variant="lime" wide="money-last-step" onClick={() => void deposit()}>
          {t('Go deposit', { amount: num.exactPrice(typedAmount ?? '0'), asset: coin })}
        </Key>
      ) : undefined,
    );
  }

  if (tab === 'send') {
    const address = sendTo.trim();
    const valid = ADDRESS.test(address);
    const own = valid && owner !== null && address.toLowerCase() === owner;
    const token = routeOk?.token;
    return plain(
      <>
        <RouteBox
          from={places.wallet}
          to={places.other}
          lines={askedAmount === null ? [] : [{ label: t('Line amount'), value: `${num.exactPrice(askedAmount)} ${coin}` }]}
          currency={coin}
          decimals={MOVE_PLACES}
        />
        <TextField
          label={t('Send address')}
          hint={own ? t('Send own address') : address !== '' && !valid ? t('Send address bad') : t('Send address hint')}
          bad={own || (address !== '' && !valid)}
          autoComplete="off"
          spellCheck={false}
          value={sendTo}
          onChange={(event) => setSendTo(event.target.value)}
        />
        <p className="app-label app-t2">{t('Send note')}</p>
      </>,
      valid && !own ? (
        <Key
          variant="lime"
          href={`/wallet/send?to=${address}${token ? `&pick=${token}` : ''}${token && askedAmount !== null ? `&amount=${askedAmount}` : ''}`}
        >
          {t('Go send')}
        </Key>
      ) : undefined,
    );
  }

  const unfinishedDoors = unfinished.map((ask) => (
    <Note
      key={ask.moveId}
      tight
      disc="alert"
      name={t('Unfinished withdrawal', { amount: num.exactPrice(ask.amount), asset: ask.asset })}
      keys={
        <Key variant="grey" onClick={() => setStep({ kind: 'spendingStepUp', ask, again: true })}>
          {t('Finish withdrawal', { amount: num.exactPrice(ask.amount), asset: ask.asset })}
        </Key>
      }
    />
  ));
  if (fromSpending)
    return plain(
      <MoveMoneyForm
        typed={typed}
        onType={typeIt}
        quick={quick}
        from={spendingPlace}
        to={places.wallet}
        lines={[
          ...(owner ? [{ label: t('Place wallet'), value: hide ? '••••' : shortAddress(owner) }] : []),
          { label: t('Line network'), value: networkLabel(APP_CHAIN_ID).name },
          { label: t('Line partner fee'), value: summary?.partnerFee ? `${summary.partnerFee} ${SPENDING_COIN}` : t('Line not known') },
        ]}
        currency={SPENDING_COIN}
        decimals={MOVE_PLACES}
        onFrom={() => setStep({ kind: 'pick', side: 'from' })}
        onTo={() => setStep({ kind: 'pick', side: 'to' })}
        note={entryNote}
        extra={
          <>
            {problem ? <ErrLine>{problem}</ErrLine> : null}
            {unfinishedDoors}
          </>
        }
      />,
      spendingPlace.available !== undefined && moveCanGo(typed, spendingPlace, MOVE_PLACES) ? (
        <Key variant="lime" wide="money-last-step" onClick={askFromSpending}>
          {t('Go withdraw', { amount: num.exactPrice(typedAmount ?? '0'), asset: SPENDING_COIN })}
        </Key>
      ) : undefined,
    );

  if (venueRead.resource.status === 'loading') return plain(<Note center tight disc="clock" name={t('Reading')} />);
  if (!venue) return plain(<Note center tight disc="alert" name={t('Venue off')} />);
  const arrives: Line = { label: t('Line arrives'), value: arrivesIn(termsNow?.arrivalSeconds ?? null, t) };
  const payoutLines: Line[] = [
    { label: t('Line venue fee'), value: venueFeeText(termsNow, venueCoin, t) },
    { label: t('Line network fee'), value: known(termsNow?.networkFee, venueCoin, t) },
    arrives,
  ];
  const taken = termsNow?.networkFee.known ? termsNow.networkFee.value : null;
  const walletAfter = after(walletHeld, taken ?? '0');
  const walletAfterText = walletAfter === null ? t('Line not known') : `${num.exactPrice(walletAfter)} ${venueCoin}`;
  if (tab === 'pay') {
    if (pay.resource.status === 'loading') return plain(<Note center tight disc="clock" name={t('Reading')} />);
    if (pay.resource.status === 'failed')
      return plain(
        <div data-testid="move-pay-unread">
          <Note center tight disc="alert" name={t('Pay unread')} sub={<RefusalReference code={pay.resource.failure.code} />} />
        </div>,
      );
    if (!payIn)
      return plain(
        <div data-testid="move-pay-unset">
          <Note center tight disc="lock" name={t('Pay in unset')} />
        </div>,
      );
  }
  return plain(
    <MoveMoneyForm
      typed={typed}
      onType={typeIt}
      quick={quick}
      from={places.trading}
      to={tab === 'pay' ? places.spending : places.wallet}
      lines={
        tab === 'pay'
          ? [
              ...(!hide && realised ? [{ label: t('Line realised'), value: `${realised.amount} ${venueCoin}` }] : []),
              ...payoutLines,
              { label: t('Line partner fee'), value: summary?.partnerFee ? `${summary.partnerFee} ${venueCoin}` : t('Line not known') },
            ]
          : [
              arrives,
              feeLine(termsNow, venueCoin, test, t),
              {
                label: t('Line wallet after'),
                value: mask(walletAfter !== null && taken === null ? t('Line up to', { amount: walletAfterText }) : walletAfterText),
              },
            ]
      }
      currency={venueCoin}
      decimals={MOVE_PLACES}
      onFrom={() => setStep(tab === 'withdraw' && partner.state !== 'none' ? { kind: 'pick', side: 'from' } : { kind: 'account' })}
      onTo={() => setStep({ kind: 'pick', side: 'to' })}
      note={entryNote}
      extra={
        problem || (tab === 'withdraw' && unfinishedDoors.length > 0) ? (
          <>
            {problem ? <ErrLine>{problem}</ErrLine> : null}
            {tab === 'withdraw' ? unfinishedDoors : null}
          </>
        ) : undefined
      }
    />,
    moveCanGo(typed, places.trading, MOVE_PLACES) ? (
      <Key variant="lime" wide="money-last-step" onClick={() => void askPayout(tab === 'pay' ? 'pay' : 'withdraw')}>
        {t(tab === 'pay' ? 'Go pay' : 'Go withdraw', {
          amount: num.exactPrice(typedAmount ?? '0'),
          asset: venueCoin,
        })}
      </Key>
    ) : undefined,
  );
}

function depositFeeText(route: VenueDepositRoute, t: T): string {
  const network = depositNetworkName(route);
  const gas = nativeCurrency(route.chainId)?.symbol ?? null;
  return gas ? t('Line network fee deposit', { gas, network }) : t('Line network fee deposit no gas', { network });
}

function depositArrives(route: VenueDepositRoute, t: T): string {
  if (route.arrivalSeconds) return arrivesIn(route.arrivalSeconds, t);
  return route.confirmations
    ? t('Line arrives confirmations', { count: route.confirmations, network: route.network ?? depositNetworkName(route) })
    : t('Line arrives none');
}

function IconLead({ place }: { place: Place }) {
  return <Icon name={place.icon} small />;
}

function DepositDetails({ address, coin, lines, hidden, t }: { address: string; coin: string; lines: Line[]; hidden: boolean; t: T }) {
  const [revealed, setRevealed] = useState(false);
  const masked = hidden && !revealed;
  const copy = addressCopy.useCopy();
  return (
    <>
      <div className="app-box" data-testid="deposit-terms">
        <Lines
          lines={[
            {
              label: t('Line to address'),
              value: (
                <span className="app-num app-actwrap" data-testid="move-deposit-address">
                  {masked ? '••••' : address}
                </span>
              ),
            },
            { label: t('Line asset'), value: coin },
            ...lines,
          ]}
        />
      </div>
      {hidden && (
        <Key variant="grey" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>
          {copy.t(masked ? 'show' : 'hide')}
        </Key>
      )}
      {!masked && <CopyKey text={address} t={t} />}
    </>
  );
}

function CopyKey({ text, t }: { text: string; t: T }) {
  const [copied, setCopied] = useState(false);
  return (
    <Key
      variant="grey"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
    >
      {copied ? t('Deposit address copied') : t('Deposit address copy')}
    </Key>
  );
}

function venueStepUp(ask: WithdrawAsk): StepUpBegin {
  return {
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    target: ask.key,
    amount: ask.amount,
    fields: {
      withdrawalKey: ask.key,
      owner: ask.owner,
      subAccount: '',
      asset: ask.asset,
      amount: ask.amount,
      destination: ask.destination,
    },
  };
}

function StepUpSheet({
  request,
  kept,
  onApproved,
  onBack,
  onClose,
  t,
}: {
  request: () => StepUpBegin;
  kept: { amount: string; asset: string; address: string };
  onApproved: (id: string) => void;
  onBack: () => void;
  onClose: () => void;
  t: T;
}) {
  const { factors, reload, code, setCode, busy, problem, confirm, withCode } = useStepUpConfirm({
    request,
    words: { codeShort: t('Step up code short') },
    disabled: false,
    onApproved,
  });
  const passkey = useAddPasskey(reload);
  const authenticator = useAddAuthenticator(reload);
  const adding = passkey.busy || authenticator.busy;
  const addProblem = authenticator.problem ?? passkey.problem;
  const none = factors.status === 'ready' && !factors.data.authenticator.on && factors.data.passkeys.count === 0;
  const passkeyOnly = factors.status === 'ready' && !factors.data.authenticator.on && factors.data.passkeys.count > 0;
  const usePasskey = (
    <Key variant={passkeyOnly ? 'lime' : 'grey'} disabled={busy !== null} onClick={() => void confirm({ passkey: true }, 'passkey')}>
      {t('Step up passkey')}
    </Key>
  );
  return (
    <Sheet
      title={t('Step up why')}
      onClose={onClose}
      foot={
        authenticator.setup ? undefined : (
          <Key variant="grey" onClick={onBack}>
            {t('Step up back')}
          </Key>
        )
      }
    >
      <section data-testid="step-up-confirm" aria-label={t('Step up why')}>
        {factors.status === 'loading' ? (
          <Note center tight disc="clock" name={t('Step up checking')} />
        ) : none && authenticator.setup ? (
          <AddAuthenticator adding={authenticator} />
        ) : none ? (
          <Note
            center
            tight
            disc="lock"
            name={t('Step up no factor')}
            sub={t('Step up no factor body', kept)}
            keys={
              <>
                <Key variant="lime" disabled={adding} onClick={() => (authenticator.close(), void passkey.add())}>
                  {passkey.busy ? t('Step up adding') : passkey.label}
                </Key>
                <Key variant="grey" disabled={adding} onClick={() => void authenticator.start()}>
                  {authenticator.label}
                </Key>
              </>
            }
          />
        ) : passkeyOnly ? (
          <Note center tight disc="lock" name={t('Step up with passkey', kept)} keys={usePasskey} />
        ) : (
          <form className="app-fields" onSubmit={withCode} noValidate>
            <TextField
              label={t('Step up code')}
              hint={t('Step up code hint')}
              formName="step-up-code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              disabled={busy !== null}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            <div className="app-note__keys">
              {code.length === 6 ? (
                <Key variant="lime" type="submit" disabled={busy !== null}>
                  {busy === 'code' ? t('Step up checking') : t('Step up confirm')}
                </Key>
              ) : null}
              {usePasskey}
            </div>
          </form>
        )}
        {none && !authenticator.setup && addProblem ? <ErrLine>{addProblem}</ErrLine> : null}
        {problem ? <ErrLine>{problem}</ErrLine> : null}
      </section>
    </Sheet>
  );
}

function CopyReference({ text, t }: { text: string; t: T }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <span className="app-mono" title={text} data-testid="move-reference">
        {shortReference(text)}
      </span>
      <IconKey
        icon={copied ? 'check' : 'copy'}
        label={copied ? t('Reference copied') : t('Reference copy')}
        onPress={() => {
          void navigator.clipboard?.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      />
    </>
  );
}

const shortReference = (text: string) => (text.startsWith('0x') && text.length > 14 ? shortAddress(text) : text);

function MoveReceipt({
  done,
  chainId,
  readReceipt,
  tradingNow,
  walletNow,
  terms,
  test,
  back,
  onClose,
  t,
  zone,
}: {
  done: Done;
  chainId: number | null;
  readReceipt: ReturnType<typeof useWallet>['receipt'];
  tradingNow: string | null;
  walletNow: string | null;
  terms: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null;
  test: boolean;
  back: string;
  onClose: () => void;
  t: T;
  zone: ReturnType<typeof usePreferences>['timeZone'];
}) {
  const hash = done.tab === 'deposit' ? done.hash : null;
  const paid = useResource(
    async () => ({ ok: true as const, data: hash && chainId !== null ? await paidNetworkFee(readReceipt, hash, chainId) : null }),
    `move-paid:${hash ?? ''}:${done.record?.status ?? ''}`,
  );
  const gas = paid.resource.status === 'ready' && paid.resource.data?.fee.known ? paid.resource.data.fee : null;
  const { hideBalances } = usePreferences();
  const balance = (amount: string | null, asset: string) =>
    hideBalances ? '••••' : amount === null ? t('Reading') : `${num.exactPrice(floorPlaces(amount))} ${asset}`;
  let title: string;
  let tone: 'done' | 'waiting' | 'plain';
  let status: string;
  let amount: string;
  let asset: string;
  let at: string;
  let lines: Line[];
  if (done.tab === 'deposit') {
    const r = done.record;
    amount = r?.amount ?? done.sent;
    asset = depositCoin(r ?? done);
    at = r?.seenAt ?? done.at;
    title = !r
      ? t('Receipt deposit sent')
      : r.status === 'credited'
        ? t('Receipt deposit done')
        : r.status === 'confirming'
          ? t('Receipt deposit waiting')
          : t('Receipt deposit not credited');
    tone = r?.status === 'credited' ? 'done' : r?.status === 'not_credited' ? 'plain' : 'waiting';
    status = !r
      ? t('Status sent')
      : r.status === 'credited'
        ? t('Status done', { time: clockTime(Date.parse(at), zone) })
        : r.status === 'confirming'
          ? t('Status confirming')
          : r.reason === 'below_minimum'
            ? t('Status below minimum')
            : t('Status not credited');
    lines = [
      { label: t('Line from'), value: t('Place wallet') },
      { label: t('Line to'), value: t('Place trading') },
      { label: t('Line amount'), value: `${num.exactPrice(amount)} ${asset}` },
      {
        label: t('Line network fee'),
        value:
          chainId === null ? (
            t('Line not known')
          ) : (
            <InTest test={test}>
              {gas ? `${num.exact(gas.amount)} ${gasToken(chainId).symbol}` : t('Line fee paid in', { gas: gasToken(chainId).symbol })}
            </InTest>
          ),
      },
      { label: t('Line trading now'), value: balance(tradingNow, asset) },
    ];
  } else if (done.tab === 'spending') {
    amount = done.move.amount;
    asset = done.move.assetId;
    at = done.at;
    title = t('Receipt spending done');
    tone = 'done';
    status = t('Status done', { time: clockTime(Date.parse(at), zone) });
    lines = [
      { label: t('Line from'), value: t('Place spending') },
      { label: t('Line to'), value: hideBalances ? t('Place wallet') : `${t('Place wallet')}, ${shortAddress(done.move.wallet)}` },
      { label: t('Line amount'), value: `${num.exactPrice(amount)} ${asset}` },
      { label: t('Line network'), value: networkLabel(APP_CHAIN_ID).name },
      { label: t('Line partner fee'), value: done.move.partnerFee ? `${done.move.partnerFee} ${asset}` : t('Line not known') },
    ];
  } else {
    const r = done.record;
    const word = done.tab === 'pay' ? 'pay' : 'withdraw';
    amount = r?.amount ?? done.asked;
    asset = depositCoin(r ?? done);
    at = r?.requestedAt ?? done.at;
    title = t(`Receipt ${word} ${r?.status === 'done' ? 'done' : r?.status === 'failed' ? 'failed' : 'waiting'}` as 'Receipt pay done');
    tone = r?.status === 'done' ? 'done' : r?.status === 'failed' ? 'plain' : 'waiting';
    status =
      r?.status === 'done'
        ? t('Status done', { time: clockTime(Date.parse(at), zone) })
        : r?.status === 'failed'
          ? t('Status failed')
          : t('Status pending');
    lines = [
      { label: t('Line from'), value: t('Place trading') },
      { label: t('Line to'), value: done.tab === 'pay' ? t('Place spending') : t('Place wallet') },
      { label: t('Line amount'), value: `${num.exactPrice(amount)} ${asset}` },
      feeLine(receiptFees(r, terms), asset, test, t),
      ...(done.tab === 'pay' ? [] : [{ label: t('Line wallet now'), value: balance(walletNow, asset) }]),
      ...(typeof done.saved === 'string' ? [{ label: t('Line record'), value: t('Line record failed', { detail: done.saved }) }] : []),
    ];
  }
  const reference =
    done.tab === 'deposit'
      ? done.hash
      : done.tab === 'spending'
        ? (done.move.deliveryTx ?? done.move.id)
        : (done.record?.txHash ?? done.nonce);
  return (
    <div
      data-testid="move-receipt"
      data-move={done.tab}
      data-status={tone}
      data-focus-sheet="v2-solid"
      data-obsidian-check={tone === 'done' ? 'true' : undefined}
    >
      <Receipt
        title={title}
        hero={
          <div className="app-hero app-num">
            <Amount value={amount} decimals={Math.max(MOVE_PLACES, (amount.split('.')[1] ?? '').length)} currency={asset} />
          </div>
        }
        status={<StatusWord tone={tone}>{status}</StatusWord>}
        lines={[
          ...lines,
          { label: t('Line reference'), value: <CopyReference text={reference} t={t} /> },
          { label: t('Line time'), value: stamp(at, zone, 0) },
        ]}
        backLabel={back}
        onBack={onClose}
        onClose={onClose}
        after={<Door href="/money/activity">{t('See activity')}</Door>}
      />
    </div>
  );
}
