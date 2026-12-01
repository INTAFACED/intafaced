import { venueBound } from '@intafaced/contracts/venue-price';
import { useMemo, useRef, useState } from 'react';
import { Button, Segmented } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import {
  draftId,
  keys,
  leverageTimes,
  partOf,
  sumDecimals,
  type AsOf,
  type VenueFill,
  type VenueBestPrices,
  type VenueMarket,
  type VenueOrder,
  type VenuePosition,
  type VenueSettlement,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  AsOfLine,
  FillsTable,
  Known,
  OrdersTable,
  OutcomeLine,
  TestMark,
  VENUE_POLL_MS,
  heldKeys,
  heldTags,
  outcomeText,
  keepsDraft,
  ReadBack,
  useVenueApi,
  word,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { slippageLimit } from '../desk/venue-desk';
import { VenueCancelMany, VenueEditOrder } from '../desk/VenueOrderChanges';
import { VenueDeadMan } from '../desk/VenueDeadMan';
import { spotVenueCopy } from '../desk/venue-copy';
import { ProtectDialog, ReverseDialog } from './VenueProtect';
import { venueProtectCopy } from './venue-protect-copy';
import { VenueCalculator } from './VenueCalculator';
import { exitLinesCopy } from './exit-lines-copy';
import { VenueFunding } from './VenueFunding';

/**
 * A market close's worst price: the owner's close tolerance (`/venue/status` `closeSlippageBps`, svc-trade's
 * TRADE_CLOSE_SLIPPAGE_BPS) from the venue's best price on the side the close meets, else from the mark. With the
 * tolerance blank svc-trade refuses the close by name (`trade.close_slippage_unset`); never a tolerance of our own.
 */
export function closeMarketPrice(
  position: VenuePosition,
  tick: string,
  read: { value: VenueBestPrices } | null,
  closeSlippageBps: number | null,
): string {
  const side = position.side === 'long' ? 'sell' : 'buy';
  const bound = read && closeSlippageBps !== null ? slippageLimit(side, read.value, String(closeSlippageBps), tick) : null;
  return bound ?? closeWorstPrice(position, tick, closeSlippageBps);
}

/**
 * A close's worst price: the owner's close tolerance from the mark, against the position, on the venue's price rule
 * rounded toward the mark (a long's sell up, a short's buy down; `venueBound`). Blank sends the mark itself, which
 * svc-trade refuses by name (`trade.close_slippage_unset`) before anything is signed.
 */
export function closeWorstPrice(position: VenuePosition, tick: string, closeSlippageBps: number | null): string {
  const mark = parseAmount(position.markPrice);
  const bps = BigInt(closeSlippageBps ?? 0);
  const raw = position.side === 'long' ? (mark * (10_000n - bps)) / 10_000n : (mark * (10_000n + bps)) / 10_000n;
  return venueBound(position.side === 'long' ? 'sell' : 'buy', { moved: formatAmount(raw), reference: formatAmount(mark), tick });
}

export function Blotter({
  status,
  market,
  perps,
  owner,
  account,
  run,
  onBreakeven,
  breakevenBusy,
}: {
  status: VenueUp;
  market: VenueMarket;
  /** Every listed contract: a position row closes on its own contract's lot and asset, whichever one the desk shows. */
  perps: readonly VenueMarket[];
  owner: string;
  account: VenueAccount;
  run: RunAction;
  /** Breakeven on a position's row (J-derivatives-32 #5). */
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const s = spotVenueCopy.useCopy().t;
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calculator'>('positions');
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const tags = useMemo(() => heldTags(owner), [owner]);
  const open = account.openOrders.data?.value ?? [];
  const tagOf = (clientOrderId: string) => open.find((o) => o.venueClientOrderId === clientOrderId)?.label ?? tags.get(clientOrderId);
  const [cancelResult, setCancelResult] = useState<ActionResult | null>(null);
  // J-derivatives-04 #3, #4: a resting order changed (amended in place, or a reviewed cancel-and-replace) and orders
  // cancelled by id, by contract and by label, singly and in one signed batch.
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const positions = account.positions.data;
  return (
    <section className="lt-panel" data-testid="venue-blotter">
      <Segmented
        options={[
          { value: 'positions', label: t('Positions') },
          { value: 'orders', label: t('Orders') },
          { value: 'history', label: t('History') },
          { value: 'funding', label: t('Funding') },
          { value: 'calculator', label: t('Calculator') },
        ]}
        value={tab}
        onChange={(x) => setTab(x as typeof tab)}
        label={t('Positions')}
      />
      {tab === 'funding' ? <VenueFunding market={market} owner={owner} venueName={status.venue.displayName} test={status.test} /> : null}
      {tab === 'calculator' ? (
        <VenueCalculator
          key={market.symbol}
          market={market}
          venueName={status.venue.displayName}
          builderFeeBps={status.builder?.feeBps ?? null}
          test={status.test}
        />
      ) : null}
      {tab === 'positions' ? (
        <PositionsTable
          positions={positions}
          market={market}
          perps={perps}
          owner={owner}
          run={run}
          test={status.test}
          venueName={status.venue.displayName}
          ordersPerAction={status.ordersPerAction ?? 1}
          closeSlippageBps={status.closeSlippageBps ?? null}
          onDone={account.reload}
          onBreakeven={onBreakeven}
          breakevenBusy={breakevenBusy}
        />
      ) : tab === 'orders' ? (
        <>
          <OrdersTable
            orders={account.openOrders.data}
            test={status.test}
            cancelled={[]}
            tagOf={tagOf}
            onEdit={setEditing}
            select={{
              selected,
              header: s('Select'),
              label: (id) => s('Select order', { id }),
              onToggle: (id) =>
                setSelected((now) => {
                  const next = new Set(now);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                }),
            }}
            onCancel={(o) => {
              const id = o.venueClientOrderId;
              if (!id) return;
              const key = keysHeld.get(id);
              const done = (r: ActionResult) => (setCancelResult(r), account.reload());
              if (key) void run({ kind: 'cancel_order', symbol: o.symbol, clientOrderKey: key }).then(done);
              // An order this page didn't place (a replacement, or one placed elsewhere) is cancelled by its venue id,
              // under one key per order, so a second press is the same cancel.
              else if ((status.cancelsPerAction ?? 0) >= 1)
                void run(
                  { kind: 'cancel_orders', orders: [{ symbol: o.symbol, venueClientOrderId: id }] },
                  { actionKey: keys.cancelBatch(owner, `one-${id.slice(2)}`) },
                ).then(done);
            }}
          />
          <OutcomeLine result={cancelResult} owner={owner} />
          <VenueDeadMan status={status} owner={owner} run={run} />
          <VenueCancelMany
            orders={open}
            market={market}
            markets={[market]}
            status={status}
            owner={owner}
            run={run}
            spotOnly={false}
            labelOf={tagOf}
            selected={open.filter((o) => o.venueClientOrderId && selected.has(o.venueClientOrderId))}
            onDone={() => {
              setSelected(new Set());
              account.reload();
            }}
          />
          {editing ? (
            <VenueEditOrder
              key={editing.venueClientOrderId ?? ''}
              order={editing}
              market={editing.symbol === market.symbol ? market : null}
              status={status}
              owner={owner}
              run={run}
              onDone={account.reload}
              onClose={() => setEditing(null)}
            />
          ) : null}
        </>
      ) : tab === 'funding' || tab === 'calculator' ? null : (
        <>
          <Settlements owner={owner} test={status.test} />
          <History fills={account.fills.data} test={status.test} />
        </>
      )}
    </section>
  );
}

function PositionsTable({
  positions,
  market,
  perps,
  owner,
  run,
  test,
  venueName,
  ordersPerAction,
  closeSlippageBps,
  onDone,
  onBreakeven,
  breakevenBusy,
}: {
  positions: AsOf<VenuePosition[]> | null;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  test: boolean;
  venueName: string;
  /** The most orders the venue takes in one signed action (status `ordersPerAction`). */
  ordersPerAction: number;
  /** The owner's close tolerance (status `closeSlippageBps`): null is blank, and svc-trade refuses every close. */
  closeSlippageBps: number | null;
  onDone: () => void;
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const p = venueProtectCopy.useCopy().t;
  const x = exitLinesCopy.useCopy().t;
  const rows = positions?.value ?? [];
  // The open dialog, with the position as it was when it was opened: it stays open when the position closes.
  const [open, setOpen] = useState<{ kind: 'protect' | 'reverse'; position: VenuePosition } | null>(null);
  const liveOf = (symbol: string) => rows.find((r) => r.symbol === symbol && parseAmount(r.size) > 0n) ?? null;
  const dialogMarket = open && open.position.symbol === market.symbol ? market : null;
  return (
    <div data-testid="venue-positions">
      <TestMark test={test} />
      {rows.length === 0 ? (
        <p className="lt-quiet">{t('No positions')}</p>
      ) : (
        <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Positions')}>
          <table className="lt-table lt-table-dense">
            <thead>
              <tr>
                <th scope="col">{v('Market')}</th>
                <th scope="col">{v('Side')}</th>
                <th scope="col">{t('Size column')}</th>
                <th scope="col">{t('Entry')}</th>
                <th scope="col">{t('Mark')}</th>
                <th scope="col">{t('Unrealised')}</th>
                <th scope="col">{t('Margin')}</th>
                <th scope="col">{t('Leverage')}</th>
                <th scope="col">{t('Liquidation price')}</th>
                <th scope="col">{''}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.symbol} data-symbol={row.symbol}>
                  <td>{row.symbol}</td>
                  <td>{word(v, 'side', row.side)}</td>
                  <td className="lt-num" data-cell="size">
                    {row.size}
                  </td>
                  <td className="lt-num" data-cell="entry">
                    {row.entryPrice}
                  </td>
                  <td className="lt-num" data-cell="mark">
                    {row.markPrice}
                  </td>
                  <td className="lt-num" data-cell="unrealised">
                    {row.unrealisedPnl}
                  </td>
                  <td className="lt-num" data-cell="margin">
                    {row.margin}
                  </td>
                  <td className="lt-num" data-cell="leverage">
                    {`${leverageTimes(row.leverageBps)}x ${t(`mode_${row.marginMode}`)}`}
                  </td>
                  <td className="lt-num" data-cell="liquidation">
                    <Known value={row.liquidationPrice} render={(x) => x} />
                  </td>
                  <td>
                    <CloseControl
                      position={row}
                      market={perps.find((m) => m.symbol === row.symbol) ?? null}
                      owner={owner}
                      run={run}
                      closeSlippageBps={closeSlippageBps}
                      onDone={onDone}
                    />{' '}
                    <Button
                      tone="secondary"
                      disabled={breakevenBusy}
                      aria-label={x('Breakeven on row', { symbol: row.symbol })}
                      onClick={() => onBreakeven(row.symbol)}
                    >
                      {x('Breakeven')}
                    </Button>{' '}
                    {row.symbol === market.symbol ? (
                      <>
                        <Button tone="secondary" onClick={() => setOpen({ kind: 'protect', position: row })}>
                          {p('Protect button', { symbol: row.symbol })}
                        </Button>{' '}
                        <Button tone="secondary" onClick={() => setOpen({ kind: 'reverse', position: row })}>
                          {p('Reverse button', { symbol: row.symbol })}
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AsOfLine asOf={positions?.asOf ?? null} />
      {open && dialogMarket && open.kind === 'protect' ? (
        <ProtectDialog
          market={dialogMarket}
          position={liveOf(open.position.symbol)}
          side={open.position.side}
          owner={owner}
          venueName={venueName}
          run={run}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open && dialogMarket && open.kind === 'reverse' ? (
        <ReverseDialog
          snapshot={open.position}
          live={liveOf(open.position.symbol)}
          market={dialogMarket}
          owner={owner}
          run={run}
          together={ordersPerAction >= 2}
          worstPrice={(position) => closeWorstPrice(position, dialogMarket.tickSize, closeSlippageBps)}
          onDone={onDone}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * Close part of a position: one reduce-only order at the market with its own close id. The id is held until the venue
 * answers definitely, so a double press or a lost answer is the same close, sent once: an answer that is not definite is
 * read back by its client id and Close waits for it. After a definite answer (filled, or a refused or cancelled IOC) the
 * next press is a new close with a new id.
 */
function CloseControl({
  position,
  market,
  owner,
  run,
  closeSlippageBps,
  onDone,
}: {
  position: VenuePosition;
  /** The position's own contract; null while the venue's list does not name it, and then nothing is sent. */
  market: VenueMarket | null;
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const [percent, setPercent] = useState('40');
  const [result, setResult] = useState<{ amount: string; asset: string; result: ActionResult } | null>(null);
  // The worst price is read once per close id, so a double press sends the same close at the same price.
  const draft = useRef<{ percent: string; size: string; id: string; price: Promise<string> } | null>(null);
  // The client id of a not-definite close the venue's own record has since settled.
  const [settledId, setSettledId] = useState<string | null>(null);
  const read = result?.result.kind === 'unknown' ? result.result : null;
  const unknown = read && read.clientOrderId !== settledId ? read : null;

  async function close() {
    if (unknown || !market) return;
    const p = Number(percent);
    if (!Number.isInteger(p) || p < 1 || p > 100) return;
    // One close id per (percent, size) until a definite answer: a second press is the same close.
    const type = market.orderTypes.includes('market') ? 'market' : 'limit';
    if (!draft.current || draft.current.percent !== percent || draft.current.size !== position.size)
      draft.current = {
        percent,
        size: position.size,
        id: draftId(),
        price:
          type === 'market'
            ? venue.bestPrices(position.symbol).then(
                (best) => closeMarketPrice(position, market.tickSize, best.ok ? best.data : null, closeSlippageBps),
                () => closeMarketPrice(position, market.tickSize, null, closeSlippageBps),
              )
            : Promise.resolve(closeWorstPrice(position, market.tickSize, closeSlippageBps)),
      };
    const { id, price } = draft.current;
    const amount = p === 100 ? position.size : partOf(position.size, p, market.lotSize);
    const answer = await run({
      kind: 'place_order',
      symbol: position.symbol,
      side: position.side === 'long' ? 'sell' : 'buy',
      type,
      amount,
      price: await price,
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: keys.close(owner, position.symbol, id),
      builderFee: null,
    });
    if (!keepsDraft(answer)) draft.current = null;
    setResult({ amount, asset: market.baseAsset, result: answer });
    onDone();
  }

  return (
    <div className="lt-stack" data-testid="venue-close">
      <TextField
        label={t('Close percent', { symbol: position.symbol })}
        inputMode="numeric"
        aria-label={t('Close percent', { symbol: position.symbol })}
        value={percent}
        onChange={setPercent}
      />
      <Button tone="secondary" disabled={unknown !== null || market === null} onClick={() => void close()}>
        {t('Close button', { percent })}
      </Button>
      {market === null ? (
        <p className="lt-quiet" data-testid="venue-close-unlisted">
          {t('Close unlisted', { symbol: position.symbol })}
        </p>
      ) : null}
      {result ? (
        <p role="status" data-testid="venue-close-outcome">
          {t('Close sent', { amount: displayAmount(result.amount), asset: result.asset, outcome: outcomeText(v, result.result) })}
        </p>
      ) : null}
      {read?.clientOrderId ? (
        <ReadBack
          owner={owner}
          clientOrderId={read.clientOrderId}
          onSettled={() => {
            if (settledId === read.clientOrderId) return;
            // The venue's own record settled the close: the next press is a new close.
            draft.current = null;
            setSettledId(read.clientOrderId);
            onDone();
          }}
        />
      ) : null}
    </div>
  );
}

/** History: the closed positions' realised result and fees, summed from the venue's fills, then every fill. */
function History({ fills, test }: { fills: AsOf<VenueFill[]> | null; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const closing = (fills?.value ?? []).filter((f) => f.realisedPnl !== null);
  const bySymbol = new Map<string, VenueFill[]>();
  for (const f of fills?.value ?? [])
    if (closing.some((c) => c.symbol === f.symbol)) bySymbol.set(f.symbol, [...(bySymbol.get(f.symbol) ?? []), f]);
  return (
    <div data-testid="venue-history">
      {bySymbol.size > 0 ? (
        <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Closed positions')}>
          <table className="lt-table lt-table-dense">
            <thead>
              <tr>
                <th scope="col">{v('Market')}</th>
                <th scope="col">{v('Realised result')}</th>
                <th scope="col">{v('Venue fee')}</th>
                <th scope="col">{v('Our builder fee')}</th>
              </tr>
            </thead>
            <tbody>
              {[...bySymbol.entries()].map(([symbol, list]) => (
                <tr key={symbol} data-closed={symbol}>
                  <td>{symbol}</td>
                  <td className="lt-num" data-cell="realised">
                    {sumSigned(list.filter((f) => f.realisedPnl !== null).map((f) => f.realisedPnl!))}
                  </td>
                  <td className="lt-num" data-cell="venue-fees">
                    {sumSigned(list.map((f) => f.venueFee))}
                  </td>
                  <td className="lt-num" data-cell="builder-fees">
                    {sumDecimals(list.map((f) => f.builderFee))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <FillsTable fills={fills} test={test} />
    </div>
  );
}

/** How far back the history reads the venue's settlements. */
const SETTLEMENTS_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The person's positions the venue settled, and orders it cancelled, when a market's deployer halted it or it split
 * (J-derivatives-27 #9 #10): each as the venue records it, with its time and realised result.
 */
function Settlements({ owner, test }: { owner: string; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const since = useMemo(() => new Date(Date.now() - SETTLEMENTS_WINDOW_MS).toISOString(), []);
  const read = useVenueRead((signal) => venue.settlements(owner, since, signal), `settlements:${owner}`, VENUE_POLL_MS);
  const rows: VenueSettlement[] = read.data?.value ?? [];
  if (rows.length === 0) return null;
  return (
    <div data-testid="venue-settlements">
      <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Settlements')}>
        <table className="lt-table lt-table-dense">
          <thead>
            <tr>
              <th scope="col">{t('Settlement market')}</th>
              <th scope="col">{t('Settlement why')}</th>
              <th scope="col">{t('Settlement position')}</th>
              <th scope="col">{t('Settlement price')}</th>
              <th scope="col">{t('Settlement result')}</th>
              <th scope="col">{t('Settlement cancelled')}</th>
              <th scope="col">{t('Settlement time')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={`${s.symbol}:${s.settledAt}`} data-settled={s.symbol} data-kind={s.kind} data-at={s.settledAt}>
                <td>
                  {s.symbol} <TestMark test={test} />
                </td>
                <td data-cell="why">{t(`settlement_${s.kind}`)}</td>
                <td className="lt-num" data-cell="position">
                  {s.side === null
                    ? t('Settlement no position')
                    : t('Settlement position value', { side: t(`side_${s.side}`), size: s.size })}
                </td>
                <td className="lt-num" data-cell="price">
                  {s.price}
                </td>
                <td className="lt-num" data-cell="realised">
                  {s.realisedPnl}
                </td>
                <td className="lt-num" data-cell="cancelled">
                  {String(s.cancelledOrders.length)}
                </td>
                <td data-cell="time">
                  <time dateTime={s.settledAt}>{s.settledAt}</time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const sumSigned = (values: string[]) => formatAmount(values.reduce((total, x) => total + parseAmount(x), 0n));
