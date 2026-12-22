import { useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Field, Select } from '@intafaced/ui/lit';
import { Pane, useAppProduct } from '@intafaced/ui/app';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import type { Refusal, RoomState } from '@intafaced/ui/lit/templates';
import type { VenueWalletAction } from '@intafaced/contracts/protocol-venue-wallet';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import type { ApiResult } from '../../../shared/api';
import { useInterval, useMounted, useTimeout, useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { StepUpConfirm } from '../../money';
import type { StepUpBegin } from '../../account';
import { WalletProvider, useWallet } from '../wallet/WalletProvider';
import { APP_CHAIN_ID, type TypedDataDocument } from '../wallet/eip1193';
import { transferCalldata } from '../wallet/transfer';
import { WALLET_SECTIONS } from '../routes';
import { FlowDesk } from '../wallet/FlowDesk';
import { codeOf, connectWallet, OWN_WALLET_ONLY, venueRefusal, type Failed } from './connect-wallet';
import { createVenueWalletApi, type VenueConnection } from './venue-wallet-api';
import {
  canonicalAmount,
  createVenueAccountApi,
  doorAtPress,
  plainDecimal,
  toTokenUnits,
  venueWithdrawalKey,
  withdrawalAfter,
  withDomainTypes,
  WITHDRAWAL_FOLLOW_EVERY_MS,
  WITHDRAWAL_FOLLOW_MS,
  type VenueDeposit,
  type VenueDepositRoute,
  type VenueStatus,
  type VenueWithdrawal,
} from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';
import { DepositTerms, withdrawNetwork } from './DepositTerms';

export { DepositTerms };
import { NetworkSwitch } from './NetworkSwitch';
import { ProfitLock, type ProfitLockSign } from './ProfitLock';
import { useVenueMode, venueApi } from '../../trade';
import { sleep as pause } from '@intafaced/contracts/sleep';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';

const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 1_500;

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function depositStatusText(deposit: VenueDeposit, t: T): string {
  if (deposit.status === 'credited') return t('depositRowCredited');
  if (deposit.status === 'not_credited')
    return deposit.reason === 'below_minimum' ? t('depositRowBelowMinimum') : t('depositRowNotCredited');
  return t('depositRowConfirming', { n: String(deposit.confirmations), of: String(deposit.required) });
}

function depositOutcome(
  deposits: readonly VenueDeposit[],
  hash: string,
): { status: 'credited' } | { status: 'not_credited'; belowMinimum: boolean } | null {
  const row = deposits.find((deposit) => deposit.txHash.toLowerCase() === hash.toLowerCase());
  if (row?.status === 'credited') return { status: 'credited' };
  if (row?.status === 'not_credited') return { status: 'not_credited', belowMinimum: row.reason === 'below_minimum' };
  return null;
}

export function DepositsOnTheirWay({ deposits, t }: { deposits: readonly VenueDeposit[]; t: T }) {
  return (
    <section aria-label={t('onItsWay')}>
      <h3>{t('onItsWay')}</h3>
      {deposits.length === 0 ? (
        <p>{t('onItsWayEmpty')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('depositColAmount')}</th>
              <th scope="col">{t('depositColStatus')}</th>
              <th scope="col">{t('depositColTransaction')}</th>
            </tr>
          </thead>
          <tbody>
            {deposits.map((deposit) => (
              <tr key={deposit.depositRef} data-deposit-status={deposit.status} data-tx-hash={deposit.txHash.toLowerCase()}>
                <td>{t('feeValue', { amount: plainDecimal(deposit.amount) })}</td>
                <td>{depositStatusText(deposit, t)}</td>
                <td>
                  {deposit.explorerUrl ? (
                    <a href={deposit.explorerUrl} title={deposit.txHash}>
                      {t('viewOnExplorer')}
                    </a>
                  ) : (
                    <code>{deposit.txHash}</code>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

type VenueFigure = { asset: VenueWithdrawalAsset; free: string; asOf: string };

type WithdrawAsk = { key: string; asset: VenueWithdrawalAsset; amount: string; destination: string };

export type SummaryRead = (owner: string) => Promise<ApiResult<{ value: { asset: VenueWithdrawalAsset } }>>;

export async function readVenueFigure(
  account: ReturnType<typeof createVenueAccountApi>,
  summary: SummaryRead,
  owner: string,
): Promise<VenueFigure | null> {
  const [named, read] = await Promise.all([summary(owner), account.balances(owner)]);
  if (!named.ok || !read.ok) return null;
  const asset = named.data.value.asset;
  const row = read.data.value.find((balance) => balance.asset === asset);
  return { asset, free: row?.free ?? '0', asOf: read.data.asOf };
}

function feeText(fee: VenueWithdrawal['fee'], t: T): string {
  return fee.known ? t('feeValue', { amount: plainDecimal(fee.value) }) : t('notKnown');
}

export function WithdrawalView({ amount, record, t }: { amount: string; record: VenueWithdrawal | null; t: T }) {
  const status = !record
    ? t('withdrawalUnknown')
    : record.status === 'pending'
      ? t('withdrawalPending')
      : record.status === 'done'
        ? t('withdrawalDone')
        : t('withdrawalFailed');
  return (
    <section data-testid="venue-withdrawal" aria-label={t('withdrawalTitle', { amount })}>
      <h3>{t('withdrawalTitle', { amount })}</h3>
      <dl>
        <div>
          <dt>{t('withdrawalStatus')}</dt>
          <dd data-testid="venue-withdrawal-status">{status}</dd>
        </div>
        {record?.destination ? (
          <div>
            <dt>{t('withdrawalTo')}</dt>
            <dd>{record.destination}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('venueFee')}</dt>
          <dd data-testid="venue-fee">{record ? feeText(record.fee, t) : t('notKnown')}</dd>
        </div>
        <div>
          <dt>{t('networkFee')}</dt>
          <dd data-testid="network-fee">{record ? feeText(record.networkFee, t) : t('notKnown')}</dd>
        </div>
      </dl>
    </section>
  );
}

function readFailedState(failure: Failed, refusal: Refusal | null, t: T, retry?: () => void): RoomState {
  if (codeOf(failure) === 'denied.region_blocked') return { kind: 'ready', partial: { missing: refusal ?? venueRefusal(failure, t) } };
  return {
    kind: 'refused',
    refusal: {
      variant: 'unreachable',
      title: t('readFailedTitle'),
      body: t('readFailedBody'),
      reference: codeOf(failure),
      action: { label: t('tryAgain'), href: '/wallet/venue', onPress: retry },
    },
  };
}

export function VenueWalletPage() {
  const venue = useVenueMode();
  const chainId = venue.mode === 'on' && venue.status.available ? (venue.status.chainId ?? APP_CHAIN_ID) : APP_CHAIN_ID;
  return (
    <WalletProvider key={chainId} chainId={chainId} scope={WALLET_SECTIONS.venue}>
      <VenueWalletRoom chainId={chainId} />
    </WalletProvider>
  );
}

export function VenueWalletRoom({ chainId = APP_CHAIN_ID }: { chainId?: number } = {}) {
  const { timeZone } = usePreferences();
  const { t } = venueWalletCopy.useCopy();
  const { api, userId } = useSession();
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  const wallet = useWallet();
  const desktop = useAppProduct() === 'desktop';
  const status = useResource(
    (signal) => (userId ? venue.status(signal) : Promise.resolve({ ok: true as const, data: { connections: [], made: null } })),
    `venue-wallet:${userId ?? 'out'}`,
  );
  const [opened, setOpened] = useState<VenueConnection | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const address = wallet.status === 'connected' ? wallet.address : null;
  const listed = status.resource.status === 'ready' ? status.resource.data.connections : [];
  const fromServer = address ? listed.find((c) => c.address.toLowerCase() === address.toLowerCase()) : undefined;
  const connection = opened && address && opened.address.toLowerCase() === address.toLowerCase() ? opened : (fromServer ?? null);

  const [clock, setClock] = useState(() => Date.now());
  const expiresAt = connection ? Date.parse(connection.expiresAt) : null;
  const left = expiresAt === null ? 0 : expiresAt - clock;
  useTimeout(() => setClock(Date.now()), left > 0 ? Math.min(left + 250, 2_000_000_000) : null, `${expiresAt}:${clock}`);
  const expired = connection !== null && (connection.status === 'expired' || (expiresAt !== null && expiresAt <= clock));
  const blocked = connection?.status === 'blocked';

  async function once(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      await work();
    } catch {
      setMessage(null);
      setRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const connect = () =>
    once(async () => {
      if (!address) return;
      const result = await connectWallet(venue, address, wallet.sign, setMessage);
      if (result.status !== 'connected') {
        setMessage(null);
        setRefusal(
          result.status === 'refused'
            ? venueRefusal(result.failure, t)
            : result.status === 'rejected' && result.detail
              ? {
                  variant: 'refused',
                  title: t('walletDeclinedTitle'),
                  body: t('walletDeclinedBody', { words: result.detail }),
                  reference: 'rejected',
                }
              : {
                  variant: 'refused',
                  title: t(result.status === 'rejected' ? 'rejectedTitle' : 'walletFailedTitle'),
                  body: t(result.status === 'rejected' ? 'rejectedBody' : 'walletFailedBody'),
                  reference: result.status === 'failed' ? result.reason : 'rejected',
                },
        );
        return;
      }
      setOpened(result.connection);
      setMessage(null);
      setClock(Date.now());
    });

  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const summary: SummaryRead = useMemo(() => {
    const trading = venueApi(api);
    return (owner: string) => trading.accountSummary(owner);
  }, [api]);
  const live = connection !== null && !expired && !blocked;
  const [unsettledNonce, setUnsettledNonce] = useState<string | null>(null);
  const unsettled = unsettledNonce !== null;
  const owner = address ? address.toLowerCase() : null;
  const door = useResource(
    (signal) => (userId ? account.status(signal) : Promise.resolve({ ok: true as const, data: { enabled: false as const } })),
    `venue-door:${userId ?? 'out'}`,
  );
  const doorInfo = door.resource.status === 'ready' ? door.resource.data : null;
  const venueReady = doorInfo !== null && doorInfo.enabled && doorInfo.available;
  const route: VenueDepositRoute | null = doorInfo && doorInfo.enabled && doorInfo.available ? (doorInfo.deposit ?? null) : null;
  async function doorNow(): Promise<VenueStatus | null> {
    const found = await doorAtPress(door.resource, () => account.status());
    if (door.resource.status === 'failed') door.reload();
    return found;
  }
  const [amount, setAmount] = useState('');
  const [figure, setFigure] = useState<VenueFigure | 'unread' | null>(null);
  const [depositNote, setDepositNote] = useState<{ amount: string; hash: string; credited: boolean | null; belowMinimum?: boolean } | null>(
    null,
  );
  const [withdrawAsk, setWithdrawAsk] = useState<WithdrawAsk | null>(null);
  const [deposits, setDeposits] = useState<readonly VenueDeposit[] | null>(null);
  const [followDepositsUntil, setFollowDepositsUntil] = useState(0);
  const [editing, setEditing] = useState(false);
  const [destinationText, setDestinationText] = useState('');
  const [contractTicked, setContractTicked] = useState(false);
  const [withdrawTry, setWithdrawTry] = useState(0);
  const [withdrawal, setWithdrawal] = useState<{ amount: string; record: VenueWithdrawal | null } | null>(null);
  const mounted = useMounted();

  const askable = owner !== null && live && venueReady;
  const figureRead = useResource(
    async (): Promise<ApiResult<VenueFigure | 'unread' | null>> => ({
      ok: true,
      data: owner && askable ? ((await readVenueFigure(account, summary, owner)) ?? 'unread') : null,
    }),
    `venue-wallet:figure:${askable ? owner : ''}`,
  );
  useWhenSet(figureRead.resource.status === 'ready' ? figureRead.resource : null, (read) => setFigure(read.data));

  const confirming = deposits?.some((deposit) => deposit.status === 'confirming') ?? false;
  const listable = askable && route !== null;
  const following = listable && (confirming || followDepositsUntil > 0);
  const depositsRead = useResource(
    async (): Promise<ApiResult<readonly VenueDeposit[] | null>> => {
      if (!owner || !listable) return { ok: true, data: null };
      const read = await account.deposits(owner);
      return { ok: true, data: read.ok ? read.data.value : null };
    },
    `venue-wallet:deposits:${listable ? owner : ''}:${confirming}:${followDepositsUntil}`,
  );
  useWhenSet(depositsRead.resource.status === 'ready' ? depositsRead.resource : null, (read) => setDeposits(read.data));
  useInterval(
    () => {
      if (!confirming && Date.now() >= followDepositsUntil) setFollowDepositsUntil(0);
      else depositsRead.reload();
    },
    following ? FOLLOW_EVERY_MS : null,
  );

  const destination = editing ? destinationText.trim() : (owner ?? '');
  const destinationValid = ADDRESS_RE.test(destination);
  const checked = editing && destinationValid ? destination : null;
  const codeRead = useResource(
    async (): Promise<ApiResult<string | null>> => ({ ok: true, data: checked ? await wallet.code(checked) : null }),
    `venue-wallet:destination:${owner ?? ''}:${checked ?? ''}`,
  );
  const destinationKind: 'wallet' | 'contract' | 'unread' | null =
    checked === null || codeRead.resource.status !== 'ready'
      ? null
      : codeRead.resource.data === null
        ? 'unread'
        : /^0x0*$/.test(codeRead.resource.data)
          ? 'wallet'
          : 'contract';
  const tickKey = `${owner ?? ''}:${editing}:${destination}`;
  const [tickedFor, setTickedFor] = useState(tickKey);
  if (tickedFor !== tickKey) {
    setTickedFor(tickKey);
    setContractTicked(false);
  }
  const needsTick = editing && (destinationKind === 'contract' || destinationKind === 'unread');
  const destinationReady = destinationValid && (!editing || destinationKind !== null) && (!needsTick || contractTicked);

  function doorRefusal(doorInfo: VenueStatus | null): Refusal | null {
    if (!doorInfo) return venueRefusal({ ok: false, reason: 'unreachable', message: '', code: 'trade.venue.venue_down' }, t);
    if (!doorInfo.enabled) return venueRefusal({ ok: false, reason: 'not_mounted', message: '', code: 'trade.user_venue_off' }, t);
    if (!doorInfo.available) return venueRefusal({ ok: false, reason: 'unreachable', message: '', code: 'trade.venue.venue_down' }, t);
    return null;
  }
  const amountRefusal = (decimals: number): Refusal => ({
    variant: 'refused',
    title: t('amountTitle'),
    body: t('amountBody', { decimals: String(decimals) }),
  });
  const walletRefusal = (status: 'rejected' | 'failed', reason?: string, detail?: string): Refusal =>
    status === 'rejected' && detail
      ? { variant: 'refused', title: t('walletDeclinedTitle'), body: t('signDeclinedBody', { words: detail }), reference: 'rejected' }
      : {
          variant: 'refused',
          title: t(status === 'rejected' ? 'signRejectedTitle' : 'signFailedTitle'),
          body: t(status === 'rejected' ? 'signRejectedBody' : 'signFailedBody'),
          reference: status === 'rejected' ? 'rejected' : reason,
        };

  async function connectionLive(action: VenueWalletAction): Promise<boolean> {
    if (!address) return false;
    const checked = await venue.authorize(address, action);
    if (!checked.ok) setRefusal(venueRefusal(checked, t));
    return checked.ok;
  }

  async function followDeposit(hash: string) {
    if (!owner) return;
    const until = Date.now() + FOLLOW_MS;
    while (mounted.current && Date.now() < until) {
      await pause(FOLLOW_EVERY_MS);
      const listed = await account.deposits(owner);
      if (!mounted.current) return;
      const next = await readVenueFigure(account, summary, owner);
      if (!mounted.current) return;
      if (next) setFigure(next);
      if (!listed.ok) continue;
      setDeposits(listed.data.value);
      if (!next) continue;
      const outcome = depositOutcome(listed.data.value, hash);
      if (outcome?.status === 'credited') {
        setDepositNote((note) => (note ? { ...note, credited: true } : note));
        return;
      }
      if (outcome?.status === 'not_credited') {
        setDepositNote((note) => (note ? { ...note, credited: false, belowMinimum: outcome.belowMinimum } : note));
        return;
      }
    }
    if (mounted.current) setDepositNote((note) => (note ? { ...note, credited: false } : note));
  }

  const deposit = () =>
    once(async () => {
      if (!owner || !(await connectionLive('deposit'))) return;
      const found = await doorNow();
      const closed = doorRefusal(found);
      if (closed) return setRefusal(closed);
      const route = found && found.enabled && found.available ? (found.deposit ?? null) : null;
      if (!route) return setRefusal({ variant: 'refused', title: t('noDepositTitle'), body: t('noDepositBody') });
      if (route.chainId !== chainId) return setRefusal({ variant: 'refused', title: t('noDepositTitle'), body: t('noDepositBody') });
      const units = toTokenUnits(amount, route.tokenDecimals);
      const sentAmount = canonicalAmount(amount);
      if (units === null || sentAmount === null) return setRefusal(amountRefusal(route.tokenDecimals));
      const before = await readVenueFigure(account, summary, owner);
      if (!before) return setRefusal({ variant: 'unreachable', title: t('venueDownTitle'), body: t('venueDownBody') });
      const sent = await wallet.sign({ kind: 'transaction', to: route.token, data: transferCalldata(route.address, units) });
      if (sent.status === 'rejected' || sent.status === 'failed') {
        return setRefusal(
          walletRefusal(
            sent.status,
            sent.status === 'failed' ? sent.reason : undefined,
            sent.status === 'rejected' ? sent.detail : undefined,
          ),
        );
      }
      if (sent.status !== 'sent') return setRefusal(walletRefusal('failed', 'wallet_error'));
      setDepositNote({ amount: sentAmount, hash: sent.hash, credited: null });
      setFollowDepositsUntil(Date.now() + FOLLOW_MS);
      void followDeposit(sent.hash);
    });

  async function followWithdrawal(nonce: string, withdrawn: string, retry?: WithdrawAsk) {
    if (!owner) return;
    const until = Date.now() + WITHDRAWAL_FOLLOW_MS;
    let seen = false;
    while (mounted.current && Date.now() < until) {
      const read = await account.withdrawal(owner, nonce);
      if (!mounted.current) return;
      if (read.ok && read.data.value) {
        seen = true;
        const record = read.data.value;
        setWithdrawal({ amount: withdrawn, record });
        if (record.status !== 'pending') {
          setUnsettledNonce(null);
          const next = await readVenueFigure(account, summary, owner);
          if (mounted.current && next) setFigure(next);
          return;
        }
      }
      await pause(WITHDRAWAL_FOLLOW_EVERY_MS);
    }
    if (retry && !seen && mounted.current) {
      setUnsettledNonce(null);
      setWithdrawal(null);
      setWithdrawAsk(retry);
      setWithdrawTry((n) => n + 1);
    }
  }

  const withdraw = () =>
    once(async () => {
      if (!owner || !(await connectionLive('withdraw'))) return;
      const found = await doorNow();
      const closed = doorRefusal(found);
      if (closed) return setRefusal(closed);
      const decimals = (found && found.enabled && found.available ? found.deposit?.tokenDecimals : undefined) ?? 6;
      const asked = canonicalAmount(amount);
      if (toTokenUnits(amount, decimals) === null || asked === null) return setRefusal(amountRefusal(decimals));
      if (!destinationReady) return setRefusal({ variant: 'refused', title: t('destinationTitle'), body: t('destinationBody') });
      const named = await summary(owner);
      if (!named.ok) return setRefusal(venueRefusal(named, t));
      setWithdrawal(null);
      setWithdrawAsk({
        key: venueWithdrawalKey(owner, Date.now()),
        asset: named.data.value.asset,
        amount: asked,
        destination: destination.toLowerCase(),
      });
    });

  const signOffer = (ask: ProfitLockSign) =>
    once(async () => {
      if (!owner || !(await connectionLive('withdraw'))) return;
      const closed = doorRefusal(await doorNow());
      if (closed) return setRefusal(closed);
      const named = await summary(owner);
      if (!named.ok) return setRefusal(venueRefusal(named, t));
      setWithdrawal(null);
      setWithdrawAsk({ key: ask.key, asset: named.data.value.asset, amount: ask.amount, destination: ask.destination.toLowerCase() });
    });

  const withdrawStepUp = (ask: WithdrawAsk): StepUpBegin => ({
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    target: ask.key,
    amount: ask.amount,
    fields: {
      withdrawalKey: ask.key,
      owner: owner ?? '',
      subAccount: '',
      asset: ask.asset,
      amount: ask.amount,
      destination: ask.destination,
    },
  });

  const confirmedWithdraw = (stepUpApprovalId: string) =>
    once(async () => {
      const ask = withdrawAsk;
      if (!ask || !owner) return;
      const again = () => setWithdrawTry((n) => n + 1);
      const prepared = await account.prepareWithdrawal({
        owner,
        asset: ask.asset,
        amount: ask.amount,
        destination: ask.destination,
        withdrawalKey: ask.key,
        stepUpApprovalId,
      });
      if (!prepared.ok) {
        if (withdrawalAfter({ at: 'prepare', failed: prepared.reason }) === 'retry') again();
        else setWithdrawAsk(null);
        return setRefusal(venueRefusal(prepared, t));
      }
      const typedData = withDomainTypes(prepared.data.prepared.typedData) as unknown as TypedDataDocument;
      const signed = await wallet.sign({ kind: 'typedData', typedData });
      if (signed.status !== 'signed') {
        if (withdrawalAfter({ at: 'sign', signed: false }) === 'retry') again();
        if (signed.status === 'rejected' || signed.status === 'failed') {
          return setRefusal(
            walletRefusal(
              signed.status,
              signed.status === 'failed' ? signed.reason : undefined,
              signed.status === 'rejected' ? signed.detail : undefined,
            ),
          );
        }
        return setRefusal(walletRefusal('failed', 'wallet_error'));
      }
      const submitted = await account.submit(prepared.data.actionKey, {
        digest: prepared.data.prepared.digest,
        signature: signed.signature,
        signedBy: owner,
      });
      const nonce = prepared.data.prepared.nonce;
      if (!submitted.ok) {
        if (withdrawalAfter({ at: 'submit', failed: submitted.reason }) === 'new') {
          setWithdrawAsk(null);
          return setRefusal(venueRefusal(submitted, t));
        }
        setWithdrawAsk(null);
        setWithdrawal({ amount: ask.amount, record: null });
        setUnsettledNonce(nonce);
        setRefusal(venueRefusal(submitted, t));
        return void followWithdrawal(nonce, ask.amount, ask);
      }
      const outcome = submitted.data.outcome;
      setWithdrawAsk(null);
      if (outcome.definite && !outcome.accepted) {
        return setRefusal(
          venueRefusal({ ok: false, reason: 'error', message: outcome.refusal.detail, code: `trade.venue.${outcome.refusal.code}` }, t),
        );
      }
      setWithdrawal({ amount: ask.amount, record: null });
      setUnsettledNonce(nonce);
      void followWithdrawal(nonce, ask.amount);
    });

  const disconnect = () =>
    once(async () => {
      if (!address) return;
      const result = await venue.disconnect(address);
      if (!result.ok) {
        setRefusal(venueRefusal(result, t));
        return;
      }
      setOpened(null);
      status.reload();
    });

  const state: RoomState = useMemo(() => {
    if (!userId)
      return {
        kind: 'refused',
        refusal: {
          variant: 'refused',
          title: t('signedOutTitle'),
          body: t('signedOutBody'),
          action: { label: t('signIn'), href: '/login?redirect=%2Fwallet%2Fvenue' },
        },
      };
    if (status.resource.status === 'loading') return { kind: 'loading' };
    if (status.resource.status === 'failed') return readFailedState(status.resource.failure, refusal, t, status.reload);
    if (refusal) return { kind: 'ready', partial: { missing: refusal } };
    return { kind: 'ready' };
  }, [userId, status.resource, status.reload, refusal, t]);

  const current = connection && !expired && !blocked ? 2 : message ? 1 : 0;
  const time = (iso: string) => stamp(iso, timeZone);

  const stepSection = (
    <section data-panel="venue-connection">
      {!address ? (
        <>
          <p>{t('pickWallet')}</p>
          {wallet.wallets.length === 0 ? <p>{t('noWallet')}</p> : null}
          {wallet.wallets.map((entry) => (
            <Button
              tone="primary"
              key={entry.info.uuid}
              disabled={wallet.status === 'connecting'}
              onClick={() => void wallet.connect(entry)}
            >
              {t('connectWallet', { name: entry.info.name })}
            </Button>
          ))}
        </>
      ) : null}
      {address ? <NetworkSwitch guard={wallet.guard} problem={wallet.problem} onSwitch={() => void wallet.switchNetwork()} t={t} /> : null}
      {!address ? null : connection ? (
        <>
          <h2>{blocked ? t('sanctionedTitle') : expired ? t('expiredTitle') : t('connectedTitle')}</h2>
          <dl>
            <div>
              <dt>{t('connectedAs')}</dt>
              <dd data-venue-address>{connection.address}</dd>
            </div>
            <div>
              <dt>{t('connectedUntil')}</dt>
              <dd>
                <time dateTime={connection.expiresAt} data-testid="venue-connection-expires">
                  {time(connection.expiresAt)}
                </time>
              </dd>
            </div>
          </dl>
          {blocked ? <p role="status">{t('sanctionedBody')}</p> : null}
          {expired && !blocked ? <p role="status">{t('expiredBody', { time: time(connection.expiresAt) })}</p> : null}
          <p data-venue-no-key>{t('noKey')}</p>
        </>
      ) : (
        <p>{t('noKey')}</p>
      )}
      {!live && venueReady && route && !desktop ? <DepositTerms route={route} t={t} /> : null}
      {message ? (
        <details open>
          <summary>{t('messageTitle')}</summary>
          <pre className="lt-code lt-wrap" data-venue-message>
            {message}
          </pre>
          <p>{t('messageNote')}</p>
        </details>
      ) : null}
    </section>
  );

  const connectButton =
    !blocked && (!connection || expired) ? (
      <Button tone="primary" aria-busy={busy || undefined} disabled={busy} onClick={() => void connect()}>
        {connection ? t('signAgain') : t('connect')}
      </Button>
    ) : null;
  const disconnectButton = connection ? (
    <Button tone="secondary" disabled={busy} onClick={() => void disconnect()}>
      {t('disconnect')}
    </Button>
  ) : null;

  const balance = (
    <>
      {live && venueReady ? <p data-venue-test-label>{t('venueTest')}</p> : null}
      {live && figure === 'unread' ? <p role="status">{t('venueBalanceUnread')}</p> : null}
      {live && figure && figure !== 'unread' ? (
        <dl data-panel="venue-balance">
          <div>
            <dt>{t('venueBalance')}</dt>
            <dd data-testid="venue-balance">{t('venueBalanceValue', { amount: plainDecimal(figure.free) })}</dd>
          </div>
          <div>
            <dt>{t('venueBalanceAsOf')}</dt>
            <dd>
              <time dateTime={figure.asOf} data-testid="venue-balance-as-of">
                {time(figure.asOf)}
              </time>
            </dd>
          </div>
        </dl>
      ) : null}
    </>
  );

  const amountField = (
    <Field
      label={t('amount')}
      hint={t('amountHint')}
      name="venue-amount"
      inputMode="decimal"
      autoComplete="off"
      value={amount}
      disabled={busy}
      onChange={(event) => setAmount(event.target.value)}
    />
  );
  const depositButton = (
    <Button tone="primary" disabled={busy} onClick={() => void deposit()}>
      {t('deposit')}
    </Button>
  );
  const destinationGroup = (
    <div data-testid="withdraw-destination" role="group" aria-label={t('destinationGroup')}>
      <Field
        label={t('destination')}
        hint={editing ? t('destinationEditHint') : t('destinationWalletHint')}
        name="venue-destination"
        autoComplete="off"
        spellCheck={false}
        value={editing ? destinationText : (owner ?? '')}
        readOnly={!editing}
        disabled={busy}
        onChange={(event) => setDestinationText(event.target.value)}
      />
      <Select
        label={t('network')}
        name="venue-network"
        value={route ? String(route.chainId) : ''}
        disabled={!editing || busy}
        onChange={() => undefined}
        options={route ? [{ value: String(route.chainId), label: withdrawNetwork(route) }] : []}
      />
      {!editing ? (
        <Button
          tone="secondary"
          disabled={busy || withdrawAsk !== null}
          onClick={() => {
            setDestinationText(owner ?? '');
            setEditing(true);
          }}
        >
          {t('edit')}
        </Button>
      ) : null}
      {needsTick ? (
        <div>
          <p role="alert">{destinationKind === 'contract' ? t('contractWarning') : t('contractUnread')}</p>
          <Checkbox checked={contractTicked} disabled={busy} onCheckedChange={setContractTicked}>
            {t('contractTick')}
          </Checkbox>
        </div>
      ) : null}
    </div>
  );
  const withdrawButton = (
    <Button tone="primary" disabled={busy || withdrawAsk !== null || unsettled || !destinationReady} onClick={() => void withdraw()}>
      {t('withdraw')}
    </Button>
  );
  const ownOnly = refusal?.reference === OWN_WALLET_ONLY ? <p data-testid="venue-withdraw-refused">{refusal.body}</p> : null;
  const depositSaid = depositNote ? (
    <p role="status" data-testid="venue-deposit">
      {depositNote.credited === true
        ? t('depositCredited', { amount: depositNote.amount })
        : depositNote.belowMinimum
          ? t('depositBelowMinimum', { amount: depositNote.amount })
          : depositNote.credited === false
            ? t('depositUncredited', { hash: depositNote.hash })
            : t('depositSent', { amount: depositNote.amount })}
    </p>
  ) : null;
  const followUp = (
    <>
      {live && venueReady && route && deposits ? <DepositsOnTheirWay deposits={deposits} t={t} /> : null}
      {withdrawAsk ? (
        <div data-venue-step-up>
          <StepUpConfirm
            key={`${withdrawAsk.key}#${withdrawTry}`}
            request={() => withdrawStepUp(withdrawAsk)}
            words={{
              why: t('stepUpWhy'),
              code: t('stepUpCode'),
              codeHint: t('stepUpCodeHint'),
              codeShort: t('stepUpCodeShort'),
              noFactor: t('stepUpNoFactor'),
            }}
            disabled={busy}
            onApproved={(id) => void confirmedWithdraw(id)}
          />
          <Button tone="secondary" disabled={busy} onClick={() => setWithdrawAsk(null)}>
            {t('cancelStepUp')}
          </Button>
        </div>
      ) : null}
      {withdrawal ? <WithdrawalView amount={withdrawal.amount} record={withdrawal.record} t={t} /> : null}
    </>
  );
  const profitLock =
    owner && !blocked ? (
      <ProfitLock
        owner={owner}
        busy={busy || withdrawAsk !== null || unsettled}
        version={withdrawal?.record ? `${withdrawal.record.nonce}:${withdrawal.record.status}` : 'none'}
        onSign={(ask) => void signOffer(ask)}
      />
    ) : null;
  const steps = { labels: [t('stepConnect'), t('stepSign'), t('stepConnected')], current };

  if (desktop)
    return (
      <div className="wl-flow" data-route="wallet">
        <FlowDesk
          title={t('title')}
          description={t('description')}
          back={
            <a className="wl-link" href="/wallet">
              {t('backToWallet')}
            </a>
          }
          state={state}
          steps={steps}
          sideLabel={t('summaryTitle')}
          side={
            <>
              <Pane title={t('summaryTitle')} testId="venue-desk-summary">
                <p className="wl-note">{t('summaryAddress')}</p>
                <p className="wl-note">{t('summarySign')}</p>
              </Pane>
              {venueReady && route ? (
                <Pane title={t('termsTitle')} testId="venue-desk-terms">
                  <DepositTerms route={route} t={t} />
                </Pane>
              ) : null}
            </>
          }
          testId="venue-desk"
        >
          <Pane
            testId="venue-desk-connection"
            foot={
              address && (connectButton || disconnectButton) ? (
                <div className="wl-keys" data-start="">
                  {connectButton}
                  {disconnectButton}
                </div>
              ) : undefined
            }
          >
            {stepSection}
          </Pane>
          {address && connection ? null : (
            <Pane title={t('deskDoTitle')} flush testId="venue-desk-does">
              <table className="wl-table wl-table--side wl-table--checks">
                <thead>
                  <tr>
                    <th scope="col">{t('deskColAction')}</th>
                    <th scope="col">{t('deskColHow')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      [t('deposit'), t('deskDoDeposit')],
                      [t('withdraw'), t('deskDoWithdraw')],
                      [t('onItsWay'), t('deskDoOnItsWay')],
                      [t('deskLock'), t('deskDoLock')],
                    ] as const
                  ).map(([what, how]) => (
                    <tr key={what}>
                      <th scope="row">{what}</th>
                      <td>{how}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Pane>
          )}
          {address && connection ? (
            <Pane title={t('actionsTitle')} sub={t('actionsNote')} flush testId="venue-desk-actions">
              <div className="wl-cells">
                <div className="wl-cell" data-cell="balance">
                  {balance}
                  {live ? null : <p className="wl-note">{t('deskBalanceLocked')}</p>}
                </div>
                <div className="wl-cell" data-cell="move">
                  {amountField}
                  <div className="wl-keys" data-start="">
                    {depositButton}
                  </div>
                  {depositSaid}
                </div>
                <div className="wl-cell" data-cell="out">
                  {destinationGroup}
                  <div className="wl-keys" data-start="">
                    {withdrawButton}
                  </div>
                  {ownOnly}
                </div>
              </div>
              <div className="wl-follow">{followUp}</div>
              {profitLock}
            </Pane>
          ) : null}
        </FlowDesk>
      </div>
    );

  return (
    <FlowTemplate
      title={t('title')}
      description={t('description')}
      roomAction={<a href="/wallet">{t('backToWallet')}</a>}
      state={state}
      steps={steps}
      step={stepSection}
      actions={
        address ? (
          <div>
            {connectButton} {disconnectButton}
            {connection ? (
              <section aria-label={t('actionsTitle')}>
                <h2>{t('actionsTitle')}</h2>
                <p>{t('actionsNote')}</p>
                {balance}
                {live && venueReady && route ? <DepositTerms route={route} t={t} /> : null}
                {amountField}
                {depositButton} {destinationGroup}
                {withdrawButton}
                {ownOnly}
                {depositSaid}
                {followUp}
                {profitLock}
              </section>
            ) : null}
          </div>
        ) : null
      }
      summary={
        <div>
          <h2>{t('summaryTitle')}</h2>
          <p>{t('summaryAddress')}</p>
          <p>{t('summarySign')}</p>
        </div>
      }
    />
  );
}
