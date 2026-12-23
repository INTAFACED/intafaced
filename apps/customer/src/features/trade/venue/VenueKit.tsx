import { reloadVenueReads, useAccountBalancePollMs, useAccountPollMs, useFreshAsOf, useVenueRead } from './shared-read';
import { orderSettled } from './account-moves';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { EmailProofNotice } from '../../account';
import { Button, Checkbox, HIDDEN_MASK } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { RowGone, useStillRows } from './still-rows';
import { useDeskTable, type DeskColumnKeys } from './table-view';
import type { ApiResult } from '../../../shared/api';
import { UNKNOWN } from '../../../data/format';
import { displayAmount, parseAmount } from '../../../shared/money';
import { WalletProvider, useConnectWallet, useEmbeddedWalletAddress, useWallet } from '../../protocol';
import {
  type AsOf,
  type LiquidationPrice,
  type MaybeKnown,
  type KeptSignature,
  type VenueBalance,
  type VenueFill,
  type VenueOrder,
  type VenueUp,
} from '../venue-api';
import type { VenueMode } from '../use-venue-mode';
import { venueCopy } from './venue-copy';
import type { Unsent } from './keyboard-start';
import { LastSaidLine } from './LastSaidLine';
import { ReadProblem } from '../screen/perps/read-problem';
import { VenueOutageProvider } from './venue-outage';
import { feeShown } from './fee-rates';
import { amountWithCoin, averageAtStep } from './own-step';
import { VENUE_POLL_MS, VENUE_STATIC_POLL_MS } from './poll';
import { createVenueActions, type Acting, type ActionResult } from './send-action';
import { deskMemory, type Remembering } from './send-memory';
import { unknownText, useAsOfText, useEventTime, useSessionApi, useVenueApi, word } from './venue-words';
import { entryKindOf } from './waiting-entry';
import { fillTotal, groupVenueFillsByOrder, readAllVenueOrders, type VenueFillGroup } from './venue-fill-groups';
import { useDeskView } from '../screen/futures/desk-view';
import { onDesk, signedText } from '../screen/futures/signed';
import { usePanelMarket, useRowPick } from '../screen/perps/panel-market';
import { chooseSigner, whenConnected, type DeskSigner, type SessionSigning } from './session-signer';
import { practiceCopy } from '../../../shared/practice-copy';
import { awayRefusal, useAwayMarkets } from './prices-away';
import { deskName } from './desk-name';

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
  return value.known ? <>{amountWithCoin(value.value.amount, value.value.asset)}</> : <Known value={value} />;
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

const UNSENT_WORDS = {
  'read first': 'Enter sent nothing',
  renewing: 'Enter while renewing',
  'session first': 'Enter session first',
  'too early': 'Enter too early',
} as const satisfies Record<Unsent, string>;

/** What a review that a typed line opened says after an Enter that sent nothing. */
export function UnsentNote({ why, confirm }: { why: Unsent | null; confirm: string }) {
  const { t } = venueCopy.useCopy();
  return why === null ? null : (
    <p className="lt-callout lt-callout-warn" role="alert" data-testid="review-unsent">
      {t(UNSENT_WORDS[why], { confirm })}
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
  const pollMs = useAccountPollMs(owner);
  const balancePollMs = useAccountBalancePollMs(owner);
  const balances = useVenueRead(
    (signal) => (owner ? venue.balances(owner, signal) : Promise.resolve(null)),
    key.balances,
    balancePollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const openOrders = useVenueRead(
    (signal) => (owner ? venue.openOrders(owner, signal) : Promise.resolve(null)),
    key.openOrders,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const fills = useVenueRead(
    (signal) => (owner ? venue.fills(owner, since, signal) : Promise.resolve(null)),
    key.fills,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const held = useVenueRead(
    (signal) => (owner && positions ? venue.positions(owner, signal) : Promise.resolve(null)),
    key.positions,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const approval = useVenueRead(
    (signal) => (owner ? venue.builderFeeApproval(owner, signal) : Promise.resolve(null)),
    key.approval,
    VENUE_STATIC_POLL_MS,
    undefined,
    VENUE_POLL_MS,
  );
  const reload = useCallback(() => {
    balances.reload();
    openOrders.reload();
    fills.reload();
    held.reload();
    approval.reload();
    if (owner) orderSettled(owner);
  }, [balances, openOrders, fills, held, approval, owner]);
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
  if (owner) orderSettled(owner);
}

export { SESSION_KEY_GONE, SESSION_NEEDED, type ActionResult, type RunAction } from './send-action';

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
  const api = useSessionApi();
  const acting = useRef<Acting | null>(null);
  const stranger = owner !== null && walletCannotSignFor(wallet, owner);
  const { t: practiceWords } = practiceCopy.useCopy();
  const awayOf = useAwayMarkets();
  acting.current = {
    owner,
    stranger,
    venue,
    sign: wallet.sign,
    connect,
    session: () => sessionNow.current,
    say: t,
    refusal: (intent) => awayRefusal(practiceWords, awayOf, intent),
  };
  const remembering = useRef<Remembering | null>(null);
  remembering.current = api && { owner, api, venue, say: t };
  const [actions] = useState(() =>
    createVenueActions(
      () => acting.current!,
      deskMemory(() => remembering.current),
    ),
  );
  return actionsOverride ? Object.assign({ ...actions }, actionsOverride) : actions;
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
            { key: 'market', label: t('Market'), cell: (r) => deskName(fillRowSymbol(r)) },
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
  if (entry && o.cancelReason === 'margin') return t(o.status === 'rejected' ? 'entry_margin_refused' : 'entry_margin', said);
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
  const list = useRef<HTMLDivElement>(null);
  const only = usePanelMarket()?.symbol;
  const still = useStillRows(list, sorting.rows, orderRowKey, {
    order: JSON.stringify([sorting.sorts, sorting.tableProps.view?.value.filter, only]),
  });
  if (finished && rows.length === 0) return null;
  return (
    <div data-testid={finished ? 'venue-finished-orders' : 'venue-open-orders'} ref={list} {...still.list}>
      {still.says}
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
                      {deskName(o.symbol)}
                    </a>
                  ) : (
                    deskName(o.symbol)
                  )}
                  {isPerpetual?.(o.symbol) ? <span className="lt-quiet"> {t('Perpetual')}</span> : null}
                  {still.isGone(o) ? <RowGone /> : null}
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
          rows={still.rows}
          rowKey={orderRowKey}
          rowMarks={(o) => (still.isGone(o) ? { 'data-gone': '' } : { 'data-client-order-id': o.venueClientOrderId ?? '' })}
        />
      )}
      {failure && orders ? <LastSaidLine of={read?.said ?? orders} /> : <AsOfLine of={orders} />}
    </div>
  );
}
