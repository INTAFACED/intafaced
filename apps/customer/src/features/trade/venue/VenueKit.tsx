import { reloadVenueReads, useFreshAsOf, useVenueRead } from './shared-read';
import { createContext, useCallback, useContext, useRef, type ReactNode } from 'react';
import { EmailProofNotice } from '../../account';
import { Button, Checkbox, HIDDEN_MASK } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { useDeskTable, type DeskColumnKeys } from './table-view';
import type { ApiResult } from '../../../shared/api';
import { UNKNOWN } from '../../../data/format';
import { displayAmount, parseAmount } from '../../../shared/money';
import { WalletProvider, signWithSessionKey, useConnectWallet, useEmbeddedWalletAddress, useWallet } from '../../protocol';
import {
  keys,
  walletTypedData,
  type AsOf,
  type LiquidationPrice,
  type MaybeKnown,
  preparedStep,
  type KeptSignature,
  type PreparedAnswer,
  type VenueBalance,
  type VenueFill,
  type VenueIntent,
  type VenueOrder,
  type VenueOutcome,
  type VenueUp,
} from '../venue-api';
import type { VenueMode } from '../use-venue-mode';
import { venueCopy } from './venue-copy';
import { LastSaidLine } from './LastSaidLine';
import { ReadProblem } from '../screen/perps/read-problem';
import { VenueOutageProvider } from './venue-outage';
import { feeShown } from './fee-rates';
import { amountAtStep, averageAtStep } from './own-step';
import { VENUE_POLL_MS } from './poll';
import { unknownText, useAsOfText, useEventTime, useVenueApi, word } from './venue-words';
import { entryKindOf } from './waiting-entry';
import { fillTotal, groupVenueFillsByOrder, readAllVenueOrders, type VenueFillGroup } from './venue-fill-groups';
import { useDeskView } from '../screen/futures/desk-view';
import { onDesk, signedText } from '../screen/futures/signed';
import { useRowPick } from '../screen/perps/panel-market';
import { chooseSigner, signedKindOf, signerOfSignature, whenConnected, type DeskSigner, type SessionSigning } from './session-signer';
import { practiceCopy } from '../../../shared/practice-copy';
import { awayText, useAwayMarkets } from './prices-away';

export { ReadProblem, VENUE_POLL_MS, readAllVenueOrders };
export { knownText, outcomeText, partialEnd, refusedText, useAsOfText, useEventTime, useVenueApi, word } from './venue-words';
export { OutcomeLine, ReadBack } from './volt/VoltVenue';

export function Known({
  value,
  render = (v) => displayAmount(v),
}: {
  value: MaybeKnown<string> | LiquidationPrice;
  render?: (v: string) => ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  if (value.known) return <>{render(value.value)}</>;
  return <>{unknownText(t, value)}</>;
}

export function KnownAmount({ value }: { value: MaybeKnown<{ readonly asset: string; readonly amount: string }> }) {
  return value.known ? (
    <>
      {amountAtStep(value.value.amount, value.value.asset)} {value.value.asset}
    </>
  ) : (
    <Known value={value} />
  );
}

export function AsOfLine({ asOf, of }: { asOf?: string | null; of?: { asOf: string } | null }) {
  const text = useAsOfText();
  const fresh = useFreshAsOf(of);
  const at = of === undefined ? asOf : fresh;
  if (!at) return null;
  return (
    <p className="lt-quiet" data-testid="venue-as-of">
      {text(at)}
    </p>
  );
}

export function VenueFrame({ mode, children }: { mode: Extract<VenueMode, { mode: 'on' }>; children: ReactNode }) {
  const status = mode.status;
  const chainId = status.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      <VenueOutageProvider>{children}</VenueOutageProvider>
    </WalletProvider>
  );
}

export function VenueHeader({ status, title, feeLine }: { status: VenueUp; title: ReactNode; feeLine?: ReactNode }) {
  const { t } = venueCopy.useCopy();
  return (
    <header className="lt-panel" data-testid="venue-header" aria-label={t('Venue')}>
      <h1 className="lt-panel-title">{title}</h1>
      <p data-testid="venue-name">
        {t('Venue')}: {status.venue.displayName}
      </p>
      <p data-testid="venue-trading-mode">
        {t('Trading mode')}:{' '}
        {t(status.tradesSignedBy === 'session_key' ? 'Trading mode line session' : 'Trading mode line', {
          venue: status.venue.displayName,
        })}
      </p>
      {feeLine ? <p data-testid="venue-fee-line">{feeLine}</p> : null}
      <EmailProofNotice />
    </header>
  );
}

export { WalletBar } from './WalletBar';
export { useOwnMadeWalletConnectedOnEveryDevice } from './own-wallet';

export const VenueOwnerContext = createContext<string | null | undefined>(undefined);

export function useOwner(): string | null {
  const override = useContext(VenueOwnerContext);
  const wallet = useWallet();
  if (override !== undefined) return override;
  return wallet.status === 'connected' && wallet.address && (!wallet.guard || wallet.guard.ok) ? wallet.address.toLowerCase() : null;
}

export function walletCannotSignFor(wallet: { address?: string | null; guard?: { ok: boolean } | null }, owner: string): boolean {
  return Boolean((wallet.address && wallet.address.toLowerCase() !== owner.toLowerCase()) || (wallet.guard && !wallet.guard.ok));
}

export type TradingWallet = { address: string; source: 'connected' | 'made' } | { address: null; source: null };

export function useTradingWallet(): TradingWallet {
  const connected = useOwner();
  const made = useEmbeddedWalletAddress();
  if (connected) return { address: connected, source: 'connected' };
  if (made) return { address: made, source: 'made' };
  return { address: null, source: null };
}

export function useTradingAddress(): string | null {
  return useTradingWallet().address;
}

export function heldKeys(owner: string) {
  const name = `if.venue.keys.${owner}`;
  const memory = new Map<string, string>();
  const read = (): Record<string, string> => {
    try {
      const raw = sessionStorage.getItem(name);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return Object.fromEntries(memory);
    }
  };
  return {
    get: (clientOrderId: string): string | undefined => read()[clientOrderId] ?? memory.get(clientOrderId),
    ids: (): string[] => [...new Set([...Object.keys(read()), ...memory.keys()])],
    set(clientOrderId: string, key: string) {
      memory.set(clientOrderId, key);
      try {
        sessionStorage.setItem(name, JSON.stringify({ ...read(), [clientOrderId]: key }));
      } catch {}
    },
  };
}

export function heldTags(owner: string) {
  const name = `if.venue.tags.${owner}`;
  const memory = new Map<string, string>();
  const read = (): Record<string, string> => {
    try {
      const raw = sessionStorage.getItem(name);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return Object.fromEntries(memory);
    }
  };
  return {
    get: (clientOrderId: string): string | undefined => read()[clientOrderId] ?? memory.get(clientOrderId),
    set(clientOrderId: string, tag: string) {
      memory.set(clientOrderId, tag);
      try {
        sessionStorage.setItem(name, JSON.stringify({ ...read(), [clientOrderId]: tag }));
      } catch {}
    },
  };
}

const FILLS_WINDOW_MS = 7 * 24 * 3_600_000;

export function useVenueAccount(owner: string | null, { positions = false }: { positions?: boolean } = {}) {
  const venue = useVenueApi();
  const since = useRef(new Date(Date.now() - FILLS_WINDOW_MS).toISOString()).current;
  const key = accountKeys(owner, positions);
  const balances = useVenueRead((signal) => (owner ? venue.balances(owner, signal) : Promise.resolve(null)), key.balances, VENUE_POLL_MS);
  const openOrders = useVenueRead(
    (signal) => (owner ? venue.openOrders(owner, signal) : Promise.resolve(null)),
    key.openOrders,
    VENUE_POLL_MS,
  );
  const fills = useVenueRead((signal) => (owner ? venue.fills(owner, since, signal) : Promise.resolve(null)), key.fills, VENUE_POLL_MS);
  const held = useVenueRead(
    (signal) => (owner && positions ? venue.positions(owner, signal) : Promise.resolve(null)),
    key.positions,
    VENUE_POLL_MS,
  );
  const approval = useVenueRead(
    (signal) => (owner ? venue.builderFeeApproval(owner, signal) : Promise.resolve(null)),
    key.approval,
    VENUE_POLL_MS,
  );
  const reload = useCallback(() => {
    balances.reload();
    openOrders.reload();
    fills.reload();
    held.reload();
    approval.reload();
  }, [balances, openOrders, fills, held, approval]);
  return { balances, openOrders, fills, positions: held, approval, reload };
}
export type VenueAccount = ReturnType<typeof useVenueAccount>;

function accountKeys(owner: string | null, positions: boolean) {
  return {
    balances: `b:${owner}`,
    openOrders: `o:${owner}`,
    fills: `f:${owner}`,
    positions: `p:${owner}:${positions}`,
    approval: `a:${owner}`,
  };
}

export function reloadVenueAccount(owner: string | null, { positions = false }: { positions?: boolean } = {}) {
  reloadVenueReads(...Object.values(accountKeys(owner, positions)));
}

export type ActionResult =
  | { kind: 'outcome'; outcome: Extract<VenueOutcome, { definite: true }>; reused: boolean; clientOrderId: string | null; nonce: string }
  | { kind: 'unknown'; clientOrderId: string | null; nonce: string | null; cancel?: boolean }
  | { kind: 'refused'; code: string | undefined; message: string; beforeWallet: boolean }
  | { kind: 'rejected' }
  | { kind: 'waiting' }
  | { kind: 'wallet_failed'; message: string };

export type RunAction = (
  intent: VenueIntent,
  opts?: {
    actionKey?: string;
    stepUpApprovalId?: string | null;
    venueId?: string;
    retryRefused?: boolean;
    removesStop?: boolean;
    instant?: boolean;
    reviewedAt?: string;
    onSigned?: () => void;
    resendLostWithSameSignature?: boolean;
  },
) => Promise<ActionResult>;

function keyOf(intent: VenueIntent, actionKey: string | undefined): string {
  if (intent.kind === 'place_order') return intent.clientOrderKey;
  if (intent.kind === 'place_orders') return intent.actionKey;
  if (intent.kind === 'withdraw') return intent.withdrawalKey;
  if (intent.kind === 'cancel_order') return actionKey ?? keys.cancel(intent.clientOrderKey);
  if (intent.kind === 'market_margin_transfer') return intent.moveKey;
  if (intent.kind === 'update_isolated_margin' || intent.kind === 'set_account_mode' || intent.kind === 'set_position_mode')
    return intent.changeKey;
  if (
    intent.kind === 'move_position' ||
    intent.kind === 'spot_perps_transfer' ||
    intent.kind === 'vault_transfer' ||
    intent.kind === 'staking_transfer' ||
    intent.kind === 'staking_delegate'
  )
    return intent.moveKey;
  return actionKey ?? '';
}

const PRICES_AWAY = 'trade.venue.feed_stale';
/** The market of the order this sends, or none: a cancel and a change of settings go out whatever the prices do. */
function orderedMarket(intent: VenueIntent): string | undefined {
  if (intent.kind === 'place_orders') return intent.orders[0]?.symbol;
  return intent.kind === 'place_order' || intent.kind === 'amend_order' || intent.kind === 'replace_order' ? intent.symbol : undefined;
}
const isCancel = (intent: VenueIntent): boolean => intent.kind === 'cancel_order' || intent.kind === 'cancel_orders';

export const SESSION_NEEDED = 'trade.venue_session_needed';
export const SESSION_KEY_GONE = 'trade.venue_session_key_gone';

export const DeskSigningContext = createContext<SessionSigning | null>(null);
export const useDeskSigning = () => useContext(DeskSigningContext);

export type ExitSigner = { signer: DeskSigner };
export function useExitSignerChoice(owner: string, given?: SessionSigning | null): () => ExitSigner | { needs: 'session' } {
  const fromDesk = useDeskSigning();
  const signing = given === undefined ? fromDesk : given;
  return useCallback(() => chooseSigner('place_order', owner, signing), [owner, signing]);
}

export function useWhenConnected(
  owner: string,
  onSigning?: (signing: boolean) => void,
): <T>(call: () => Promise<ApiResult<T>>) => Promise<ApiResult<T>> {
  const { sign } = useWallet();
  const ask = useCallback<typeof sign>(
    (request) => {
      onSigning?.(true);
      return sign(request).finally(() => onSigning?.(false));
    },
    [sign, onSigning],
  );
  const connect = useConnectWallet(ask);
  const { t } = venueCopy.useCopy();
  return useCallback(
    async (call) => {
      const answer = await whenConnected({ connect, owner }, call);
      return 'kind' in answer ? { ok: false, reason: 'aborted', message: answer.detail ?? t('Connect declined') } : answer;
    },
    [connect, owner, t],
  );
}

export type VenueActionsOverride = {
  run?: (...args: never[]) => unknown;
  resend?: (...args: never[]) => unknown;
  keptSignature?: (key: string) => KeptSignature | undefined;
};
export const VenueActionsContext = createContext<VenueActionsOverride | null>(null);

export function useVenueActions(owner: string | null, given?: SessionSigning | null) {
  const actionsOverride = useContext(VenueActionsContext);
  const venue = useVenueApi();
  const wallet = useWallet();
  const connect = useConnectWallet(wallet.sign);
  const { t } = venueCopy.useCopy();
  const fromDesk = useDeskSigning();
  const session = given === undefined ? fromDesk : given;
  const sessionNow = useRef(session);
  sessionNow.current = session;
  const { t: practiceWords } = practiceCopy.useCopy();
  const awayOf = useAwayMarkets();
  const awayNow = useRef(awayOf);
  awayNow.current = awayOf;
  const signers = useRef(new Map<string, DeskSigner>());
  const inFlight = useRef(new Map<string, Promise<ActionResult>>());
  const signatures = useRef(new Map<string, KeptSignature>());
  const refusedBeforeSend = useRef(new Set<string>());
  const promptedHere = useRef(new Set<string>());

  const submitSigned = useCallback(
    async (key: string, prepared: PreparedAnswer['prepared'], signature: KeptSignature, cancel = false): Promise<ActionResult> => {
      const sent = await whenConnected({ connect, owner: owner ?? '' }, () => venue.submit(key, signature));
      if ('kind' in sent) {
        refusedBeforeSend.current.add(key);
        return { kind: 'wallet_failed', message: sent.detail ?? t('Connect declined') };
      }
      if (!sent.ok) {
        if (sent.reason === 'uncertain') {
          refusedBeforeSend.current.delete(key);
          return { kind: 'unknown', clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce, ...(cancel ? { cancel } : {}) };
        }
        refusedBeforeSend.current.add(key);
        return { kind: 'refused', code: sent.code, message: sent.message, beforeWallet: false };
      }
      refusedBeforeSend.current.delete(key);
      const outcome = sent.data.outcome;
      if (!outcome.definite)
        return { kind: 'unknown', clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce, ...(cancel ? { cancel } : {}) };
      return { kind: 'outcome', outcome, reused: false, clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce };
    },
    [venue, connect, owner, t],
  );

  const run = useCallback<RunAction>(
    (intent, opts = {}) => {
      const key = keyOf(intent, opts.actionKey);
      const cancel = isCancel(intent);
      const running = inFlight.current.get(key);
      if (running) return running;
      const job = (async (): Promise<ActionResult> => {
        if (!owner) return { kind: 'wallet_failed', message: t('Signer not on venue network') };
        const away = awayNow.current(orderedMarket(intent));
        if (away) return { kind: 'refused', code: PRICES_AWAY, message: awayText(practiceWords, away), beforeWallet: true };
        const choice = chooseSigner(signedKindOf(intent), owner, sessionNow.current, signers.current.get(key));
        if ('needs' in choice) return { kind: 'refused', code: SESSION_NEEDED, message: t('Session needed'), beforeWallet: true };
        const signer = choice.signer;
        const prepared = await whenConnected({ connect, owner }, () =>
          venue.prepare({
            owner,
            signer,
            intent,
            actionKey: opts.actionKey,
            stepUpApprovalId: opts.stepUpApprovalId,
            ...(opts.venueId ? { venueId: opts.venueId } : {}),
            ...(opts.retryRefused ? { retryRefused: true } : {}),
            ...(opts.removesStop ? { removesStop: true } : {}),
            ...(opts.instant ? { instant: true } : {}),
            ...(opts.reviewedAt ? { reviewedAt: opts.reviewedAt } : {}),
          }),
        );
        if ('kind' in prepared) return { kind: 'wallet_failed', message: prepared.detail ?? t('Connect declined') };
        if (!prepared.ok) return { kind: 'refused', code: prepared.code, message: prepared.message, beforeWallet: true };
        const answer = prepared.data;
        const p = answer.prepared;
        signers.current.set(key, signer);
        const next = preparedStep(answer, {
          kept: signatures.current.get(answer.actionKey),
          refusedBeforeSend: refusedBeforeSend.current.has(answer.actionKey),
          promptedHere: promptedHere.current.has(answer.actionKey),
        });
        switch (next.step) {
          case 'outcome':
            return { kind: 'outcome', outcome: next.outcome, reused: true, clientOrderId: p.venueClientOrderId, nonce: p.nonce };
          case 'unknown': {
            const kept = signatures.current.get(answer.actionKey);
            if (opts.resendLostWithSameSignature && kept) {
              opts.onSigned?.();
              return submitSigned(answer.actionKey, p, kept, cancel);
            }
            return { kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce, ...(cancel ? { cancel } : {}) };
          }
          case 'resend':
            opts.onSigned?.();
            return submitSigned(answer.actionKey, p, next.signature, cancel);
          case 'wait':
            if (signer.role === 'agent') break;
            promptedHere.current.add(answer.actionKey);
            return { kind: 'waiting' };
          case 'sign':
            break;
        }
        if (signer.role === 'agent') {
          const live = sessionNow.current?.live ?? null;
          if (!live || live.address.toLowerCase() !== signer.address)
            return { kind: 'refused', code: SESSION_KEY_GONE, message: t('Session key gone'), beforeWallet: true };
          const signature = await signWithSessionKey(live, p);
          signatures.current.set(answer.actionKey, signature);
          opts.onSigned?.();
          return submitSigned(answer.actionKey, p, signature, cancel);
        }
        promptedHere.current.add(answer.actionKey);
        const signed = await wallet.sign({
          kind: 'typedData',
          typedData: walletTypedData(p.typedData),
          ...(intent.kind === 'approve_builder_fee' ? { purpose: t('Approve our fee') } : {}),
        });
        if (signed.status === 'rejected') return { kind: 'rejected' };
        if (signed.status !== 'signed') return { kind: 'wallet_failed', message: signed.status === 'failed' ? signed.message : '' };
        const signature = { digest: p.digest, signature: signed.signature, signedBy: owner };
        signatures.current.set(answer.actionKey, signature);
        opts.onSigned?.();
        return submitSigned(answer.actionKey, p, signature, cancel);
      })();
      inFlight.current.set(key, job);
      void job.finally(() => inFlight.current.delete(key));
      return job;
    },
    [owner, venue, wallet, connect, submitSigned, t, practiceWords],
  );

  const resend = useCallback(
    async (intent: VenueIntent, opts: { actionKey?: string; venueId?: string; signature?: KeptSignature } = {}): Promise<ActionResult> => {
      const key = keyOf(intent, opts.actionKey);
      const kept = signatures.current.get(key) ?? opts.signature;
      if (!kept) return run(intent, opts);
      const signer = signers.current.get(key) ?? signerOfSignature(owner ?? '', kept.signedBy);
      const prepared = await whenConnected({ connect, owner: owner ?? '' }, () =>
        venue.prepare({
          owner: owner ?? '',
          signer,
          intent,
          actionKey: opts.actionKey,
          ...(opts.venueId ? { venueId: opts.venueId } : {}),
        }),
      );
      if ('kind' in prepared) return { kind: 'unknown', clientOrderId: null, nonce: null };
      if (!prepared.ok) return { kind: 'refused', code: prepared.code, message: prepared.message, beforeWallet: true };
      return submitSigned(key, prepared.data.prepared, kept, isCancel(intent));
    },
    [owner, venue, connect, run, submitSigned],
  );
  const keptSignature = useCallback((key: string): KeptSignature | undefined => signatures.current.get(key), []);
  if (actionsOverride) {
    return Object.assign({ run, resend, keptSignature }, actionsOverride);
  }
  return { run, resend, keptSignature };
}

export function keepsDraft(result: ActionResult): boolean {
  return result.kind !== 'outcome';
}

function useHidden(hidden: boolean | undefined): boolean {
  const desk = useDeskView();
  return hidden ?? desk.hideBalances;
}

export function BalanceTable({ label, rows, hidden: hiddenProp }: { label: string; rows: readonly VenueBalance[]; hidden?: boolean }) {
  const { t } = venueCopy.useCopy();
  const hidden = useHidden(hiddenProp);
  const amount = (v: string) => (hidden ? HIDDEN_MASK : displayAmount(v));
  return (
    <Table
      caption={label}
      dense
      scroll
      columns={[
        { key: 'asset', label: t('Asset'), cell: (b) => b.asset },
        { key: 'free', label: t('Free'), align: 'end', cell: (b) => amount(b.free), cellMarks: () => ({ 'data-cell': 'free' }) },
        { key: 'used', label: t('Used'), align: 'end', cell: (b) => amount(b.locked), cellMarks: () => ({ 'data-cell': 'used' }) },
        { key: 'total', label: t('Total'), align: 'end', cell: (b) => amount(b.total), cellMarks: () => ({ 'data-cell': 'total' }) },
      ]}
      rows={rows}
      rowKey={(b) => b.asset}
      rowMarks={(b) => ({ 'data-asset': b.asset })}
    />
  );
}

export function BalancesPanel({
  balances,
  quiet = false,
  hidden,
}: {
  balances: AsOf<VenueBalance[]> | null;
  quiet?: boolean;
  hidden?: boolean;
}) {
  const { t } = venueCopy.useCopy();
  return (
    <section className="lt-panel" aria-label={t('Balances')} data-testid="venue-balances">
      <h2 className="lt-panel-title">{t('Balances')}</h2>
      {balances && balances.value.length > 0 ? (
        <BalanceTable label={t('Balances')} rows={balances.value} hidden={hidden} />
      ) : balances ? (
        <p className="lt-quiet">{t('No balances')}</p>
      ) : null}
      {quiet ? <LastSaidLine of={balances} /> : <AsOfLine of={balances} />}
    </section>
  );
}

export interface DeskTableLook {
  empty: ReactNode;
}

type FillTableRow = { kind: 'fill'; fill: VenueFill; ofOrder: string | null } | { kind: 'order'; group: VenueFillGroup; first: VenueFill };

const fillOf = (r: FillTableRow): VenueFill => (r.kind === 'fill' ? r.fill : r.first);
const FILL_SORT: DeskColumnKeys<FillTableRow> = {
  time: { type: 'text', value: (r) => fillOf(r).filledAt },
  market: { type: 'text', value: (r) => fillOf(r).symbol },
  side: { type: 'text', value: (r) => fillOf(r).side },
  price: { type: 'decimal', value: (r) => fillOf(r).price },
  amount: { type: 'decimal', value: (r) => fillOf(r).amount },
  realised: { type: 'decimal', value: (r) => fillOf(r).realisedPnl },
};

const newestFirst = (fills: readonly VenueFill[]): VenueFill[] =>
  [...fills].reverse().sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt));

const fillRowKey = (r: FillTableRow) => (r.kind === 'fill' ? r.fill.fillId : `order:${r.group.order}`);
const fillRowSymbol = (r: FillTableRow) => (r.kind === 'fill' ? r.fill.symbol : r.first.symbol);
const orderRowKey = (o: VenueOrder) => o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.price}`;
const orderRowSymbol = (o: VenueOrder) => o.symbol;

export function FillsTable({
  fills,
  symbol,
  tagOf,
  withTotal = false,
  orders,
  groupByOrder = false,
  desk,
  hidden: hiddenProp,
}: {
  fills: AsOf<VenueFill[]> | null;
  symbol?: string;
  withTotal?: boolean;
  tagOf?: (clientOrderId: string) => string | undefined;
  orders?: ReadonlyMap<string, VenueOrder>;
  groupByOrder?: boolean;
  desk?: DeskTableLook;
  hidden?: boolean;
}) {
  const { t } = venueCopy.useCopy();
  const hidden = useHidden(hiddenProp);
  const shown = (text: string) => (hidden ? HIDDEN_MASK : text);
  const time = useEventTime();
  const rows = newestFirst(fills?.value ?? []).filter((f) => !symbol || f.symbol === symbol);
  const showType = Boolean(orders) || groupByOrder;
  const orderOf = (id: string | null): VenueOrder | undefined => (id ? orders?.get(id.toLowerCase()) : undefined);
  const typeWordOf = (id: string | null): string | null => {
    const order = orderOf(id);
    return order ? word(t, 'type', order.type) : null;
  };
  const tableRows: FillTableRow[] = groupByOrder
    ? groupVenueFillsByOrder(rows).flatMap((group): FillTableRow[] => {
        const [first] = group.fills;
        if (!first) return [];
        if (group.fills.length === 1) return [{ kind: 'fill', fill: first, ofOrder: null }];
        return [
          { kind: 'order', group, first },
          ...group.fills.map((fill): FillTableRow => ({ kind: 'fill', fill, ofOrder: group.order })),
        ];
      })
    : rows.map((fill): FillTableRow => ({ kind: 'fill', fill, ofOrder: null }));
  const sorting = useDeskTable('fills', tableRows, FILL_SORT, Boolean(desk) && !groupByOrder);
  const pick = useRowPick(tableRows, fillRowKey, fillRowSymbol);
  return (
    <div data-testid="venue-fills">
      {tableRows.length === 0 ? (
        (desk?.empty ?? <p className="lt-quiet">{t('No fills')}</p>)
      ) : (
        <Table
          caption={t('Trade history')}
          dense
          scroll
          {...sorting.tableProps}
          {...pick}
          columns={sorting.columns([
            {
              key: 'time',
              label: t('Time'),
              cell: (r: FillTableRow) => time(r.kind === 'fill' ? r.fill.filledAt : r.first.filledAt),
            },
            { key: 'market', label: t('Market'), cell: (r) => (r.kind === 'fill' ? r.fill.symbol : r.first.symbol) },
            {
              key: 'side',
              label: t('Side'),
              cell: (r) => word(t, 'side', r.kind === 'fill' ? r.fill.side : r.first.side),
              cellMarks: (r) => ({ 'data-side': r.kind === 'fill' ? r.fill.side : r.first.side }),
            },
            ...(showType
              ? [
                  {
                    key: 'type',
                    label: t('Type'),
                    cell: (r) => {
                      if (r.kind === 'fill') return typeWordOf(r.fill.venueClientOrderId) ?? '—';
                      const typeWord = typeWordOf(r.group.order);
                      return typeWord
                        ? t('Order of fills', { type: typeWord, count: r.group.fills.length })
                        : t('Order of fills no type', { count: r.group.fills.length });
                    },
                    cellMarks: () => ({ 'data-cell': 'type' }),
                  } satisfies Column<FillTableRow>,
                ]
              : []),
            {
              key: 'price',
              label: t('Price'),
              align: 'end',
              cell: (r) =>
                shown(
                  r.kind === 'fill'
                    ? displayAmount(r.fill.price)
                    : r.group.average
                      ? averageAtStep(
                          r.group.average,
                          r.group.fills.map((f) => f.price),
                        )
                      : '—',
                ),
              cellMarks: () => ({ 'data-cell': 'price' }),
            },
            {
              key: 'amount',
              label: t('Amount'),
              align: 'end',
              cell: (r) => shown(displayAmount(r.kind === 'fill' ? r.fill.amount : r.group.amount)),
              cellMarks: () => ({ 'data-cell': 'amount' }),
            },
            ...(withTotal
              ? [
                  {
                    key: 'total',
                    label: t('Total'),
                    align: 'end',
                    cell: (r) =>
                      shown(
                        r.kind === 'fill'
                          ? `${displayAmount(fillTotal(r.fill))} ${r.fill.symbol.split('-')[1] ?? ''}`
                          : `${displayAmount(r.group.total)} ${r.first.symbol.split('-')[1] ?? ''}`,
                      ),
                    cellMarks: () => ({ 'data-cell': 'total' }),
                  } satisfies Column<FillTableRow>,
                ]
              : []),
            {
              key: 'role',
              label: t('Role'),
              cell: (r) => (r.kind === 'fill' ? word(t, 'role', r.fill.role) : '—'),
              cellMarks: () => ({ 'data-cell': 'role' }),
            },
            {
              key: 'venue-fee',
              label: t('Venue fee'),
              align: 'end',
              cell: (r) =>
                hidden ? (
                  HIDDEN_MASK
                ) : r.kind === 'fill' ? (
                  <VenueFeeCell amount={r.fill.venueFee} />
                ) : r.group.venueFee !== null ? (
                  <VenueFeeCell amount={r.group.venueFee} />
                ) : (
                  '—'
                ),
              cellMarks: () => ({ 'data-cell': 'venue-fee' }),
            },
            {
              key: 'builder-fee',
              label: t('Our builder fee'),
              align: 'end',
              cell: (r) => shown(r.kind === 'fill' ? r.fill.builderFee : (r.group.builderFee ?? '—')),
              cellMarks: () => ({ 'data-cell': 'builder-fee' }),
            },
            {
              key: 'fee-asset',
              label: t('Fee asset'),
              cell: (r) => (r.kind === 'fill' ? r.fill.feeAsset : (r.group.feeAsset ?? '—')),
            },
            {
              key: 'realised',
              label: t('Realised result'),
              align: 'end',
              cell: (r) => {
                const realised = (r.kind === 'fill' ? r.fill.realisedPnl : r.group.realisedPnl) ?? '—';
                return shown(desk ? onDesk(signedText(realised), realised) : realised);
              },
              cellMarks: () => ({ 'data-cell': 'realised' }),
            },
            ...(tagOf
              ? [
                  {
                    key: 'tag',
                    label: t('Tag'),
                    cell: (r) => {
                      const id = r.kind === 'fill' ? r.fill.venueClientOrderId : r.group.order;
                      return id ? (tagOf(id) ?? '') : '';
                    },
                    cellMarks: () => ({ 'data-cell': 'tag' }),
                  } satisfies Column<FillTableRow>,
                ]
              : []),
          ])}
          rows={sorting.rows}
          rowKey={fillRowKey}
          rowMarks={(r) =>
            r.kind === 'fill'
              ? {
                  'data-fill': r.fill.fillId,
                  ...(r.ofOrder ? { 'data-of': r.ofOrder, 'data-part': 'fill' } : {}),
                  'data-client-order-id': r.fill.venueClientOrderId ?? '',
                }
              : {
                  'data-part': 'order',
                  ...(r.group.order ? { 'data-order': r.group.order } : {}),
                  'data-client-order-id': r.group.order ?? '',
                }
          }
        />
      )}
      <AsOfLine of={fills} />
    </div>
  );
}

function VenueFeeCell({ amount }: { amount: string }) {
  const { t } = venueCopy.useCopy();
  const shown = feeShown(amount);
  if (shown.kind === 'zero') return <span data-fee="zero">{t('Fill zero fee')}</span>;
  if (shown.kind === 'rebate')
    return (
      <span data-fee="rebate" data-rebate={shown.value}>
        {t('Fill venue rebate', { amount: shown.value })}
      </span>
    );
  return <>{amount}</>;
}

/** External: Hyperliquid gives a stop or target's worst-fill limit as its price; the level the person set is its trigger. */
export const orderPrice = (o: Pick<VenueOrder, 'price' | 'trigger'>): string => o.trigger?.price ?? o.price;

const ORDER_SORT: DeskColumnKeys<VenueOrder> = {
  market: { type: 'text', value: (o) => o.symbol },
  side: { type: 'text', value: (o) => o.side },
  type: { type: 'text', value: (o) => o.type },
  price: { type: 'decimal', value: orderPrice },
  amount: { type: 'decimal', value: (o) => o.amount },
  filled: { type: 'decimal', value: (o) => o.filled },
  status: { type: 'text', value: (o) => o.status },
};

export function orderTypeWords(t: ReturnType<typeof venueCopy.useCopy>['t'], o: VenueOrder, hidden: boolean): string {
  const ended = o.status === 'canceled' || o.status === 'rejected' || o.status === 'expired';
  const waits = o.waitsForEntry === true ? 'held' : 'waiting';
  if (!o.trigger) return word(t, 'type', o.type);
  const entry = entryKindOf(o);
  const priced = (price: string) => (hidden ? HIDDEN_MASK : displayAmount(price));
  const said = {
    kind: word(t, 'type', entry ?? o.trigger.role),
    price: priced(o.trigger.price),
    source: word(t, 'source', o.trigger.source),
  };
  if (entry && o.cancelReason === 'margin') return t('entry_margin', said);
  if (entry && o.trigger.state === 'waiting') {
    if (ended) return t('entry_ended', said);
    return o.type === 'market' ? t('entry_waiting_market', said) : t('entry_waiting_limit', { ...said, limit: priced(o.price) });
  }
  return t(`trigger_${o.trigger.state !== 'waiting' ? o.trigger.state : ended ? 'ended' : waits}`, said);
}

function orderLockWords(o: Pick<VenueOrder, 'locked' | 'lockedAsset'>, amount: (text: string) => string): string {
  const coin = o.lockedAsset.replace(/-PERP$/, '');
  return coin !== o.lockedAsset && parseAmount(o.locked) === 0n ? UNKNOWN : `${amount(o.locked)} ${coin}`;
}

export function OrdersTable({
  orders,
  onCancel,
  finished,
  isPerpetual,
  tagOf,
  onEdit,
  select,
  desk,
  hidden: hiddenProp,
  read,
}: {
  orders: AsOf<VenueOrder[]> | null;
  onCancel: (order: VenueOrder) => void;
  finished?: VenueOrder[];
  isPerpetual?: (symbol: string) => boolean;
  tagOf?: (clientOrderId: string) => string | undefined;
  onEdit?: (order: VenueOrder) => void;
  select?: { selected: ReadonlySet<string>; onToggle: (clientOrderId: string) => void; label: (id: string) => string; header: string };
  desk?: DeskTableLook;
  hidden?: boolean;
  read?: { failure: { message: string; code?: string } | null; venueName: string; said?: AsOf<VenueOrder[]> | null };
}) {
  const { t } = venueCopy.useCopy();
  const hidden = useHidden(hiddenProp);
  const amount = (v: string) => (hidden ? HIDDEN_MASK : displayAmount(v));
  const rows = finished ?? orders?.value ?? [];
  const failure = finished ? null : (read?.failure ?? null);
  const sorting = useDeskTable('orders', rows, ORDER_SORT, Boolean(desk), null, ['select', 'market']);
  const pick = useRowPick(rows, orderRowKey, orderRowSymbol);
  if (finished && rows.length === 0) return null;
  return (
    <div data-testid={finished ? 'venue-finished-orders' : 'venue-open-orders'}>
      {read ? <ReadProblem failure={failure} venueName={read.venueName} kept={orders !== null} /> : null}
      {rows.length === 0 ? (
        failure && !orders ? null : (
          (desk?.empty ?? <p className="lt-quiet">{t('No open orders')}</p>)
        )
      ) : (
        <Table
          caption={finished ? t('Finished orders') : t('Open orders')}
          dense
          scroll
          {...sorting.tableProps}
          {...pick}
          columns={sorting.columns([
            ...(select
              ? [
                  {
                    key: 'select',
                    label: select.header,
                    cell: (o) =>
                      o.venueClientOrderId && (o.status === 'open' || o.status === 'partially_filled') ? (
                        <Checkbox
                          checked={select.selected.has(o.venueClientOrderId)}
                          onCheckedChange={() => select.onToggle(o.venueClientOrderId!)}
                        >
                          <span className="lt-sr">{select.label(o.venueClientOrderId)}</span>
                        </Checkbox>
                      ) : null,
                    cellMarks: () => ({ 'data-cell': 'select' }),
                  } satisfies Column<VenueOrder>,
                ]
              : []),
            {
              key: 'market',
              label: t('Market'),
              cell: (o: VenueOrder) => (
                <>
                  {o.venueClientOrderId ? (
                    <a className="lt-link" data-testid="venue-order-link" href={`/trade/orders/${o.venueClientOrderId}`}>
                      {o.symbol}
                    </a>
                  ) : (
                    o.symbol
                  )}
                  {isPerpetual?.(o.symbol) ? <span className="lt-quiet"> {t('Perpetual')}</span> : null}
                </>
              ),
            },
            {
              key: 'side',
              label: t('Side'),
              cell: (o) => word(t, 'side', o.side),
              cellMarks: (o) => ({ 'data-side': o.side }),
            },
            {
              key: 'type',
              label: t('Type'),
              cell: (o) => orderTypeWords(t, o, hidden),
              cellMarks: () => ({ 'data-cell': 'type' }),
            },
            {
              key: 'tif',
              label: t('Time in force'),
              cell: (o) => word(t, 'tif', o.timeInForce),
              cellMarks: () => ({ 'data-cell': 'tif' }),
            },
            {
              key: 'price',
              label: t('Price'),
              align: 'end',
              cell: (o) => amount(orderPrice(o)),
              cellMarks: () => ({ 'data-cell': 'price' }),
            },
            {
              key: 'amount',
              label: t('Amount'),
              align: 'end',
              cell: (o) => amount(o.amount),
              cellMarks: () => ({ 'data-cell': 'amount' }),
            },
            {
              key: 'filled',
              label: t('Filled'),
              align: 'end',
              cell: (o) => amount(o.filled),
              cellMarks: () => ({ 'data-cell': 'filled' }),
            },
            {
              key: 'locked',
              label: t('Locked'),
              align: 'end',
              cell: (o) => orderLockWords(o, amount),
              cellMarks: () => ({ 'data-cell': 'locked' }),
            },
            {
              key: 'status',
              label: t('Status'),
              cell: (o) => word(t, 'status', o.status),
              cellMarks: (o) => ({ 'data-cell': 'status', 'data-status': o.status }),
            },
            ...(tagOf
              ? [
                  {
                    key: 'tag',
                    label: t('Tag'),
                    cell: (o) => o.label ?? (o.venueClientOrderId ? (tagOf(o.venueClientOrderId) ?? '') : ''),
                    cellMarks: () => ({ 'data-cell': 'tag' }),
                  } satisfies Column<VenueOrder>,
                ]
              : []),
            {
              key: 'actions',
              label: '',
              cellMarks: () => ({ 'data-cell': 'actions' }),
              cell: (o) => (
                <>
                  {onEdit &&
                  !o.waitsForEntry &&
                  !entryKindOf(o) &&
                  o.venueClientOrderId &&
                  (o.status === 'open' || o.status === 'partially_filled') ? (
                    <>
                      <Button tone="secondary" onClick={() => onEdit(o)} aria-label={t('Edit order', { id: o.venueClientOrderId })}>
                        {t('Edit')}
                      </Button>{' '}
                    </>
                  ) : null}
                  {o.venueClientOrderId && o.status !== 'filled' ? (
                    <Button tone="secondary" onClick={() => onCancel(o)}>
                      {o.status === 'canceled' ? t('Cancel again') : t('Cancel')}
                    </Button>
                  ) : null}
                </>
              ),
            },
          ])}
          rows={sorting.rows}
          rowKey={orderRowKey}
          rowMarks={(o) => ({ 'data-client-order-id': o.venueClientOrderId ?? '' })}
        />
      )}
      {failure && orders ? <LastSaidLine of={read?.said ?? orders} /> : <AsOfLine of={orders} />}
    </div>
  );
}
