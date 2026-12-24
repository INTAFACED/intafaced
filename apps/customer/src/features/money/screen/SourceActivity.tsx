import { coinName } from '@intafaced/contracts/coin-name';
import { Suspense, useState } from 'react';
import { useSession } from '../../session';
import { APP_CHAIN_ID, usePolled, useWallet, WalletProvider } from '../../protocol';
import { WalletBar, useTradingAddress, useVenueApi } from '../../trade';
import type { VenueUp } from '../../trade';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { usePreferences } from '../../../shared/preferences';
import { Coin, Door, Icon, Key, PLine, Row, Rows, type IconName } from '@intafaced/ui/app';
import { ActivityFrame, AmountText, AppFrame, KindMark, Side, SidePanel, StateNote } from './activity-app';
import { coinHref, refusalCopy, num } from './deps';
import { buyHref } from './links';
import { stamp } from '../../../shared/time';
import { classifyRefusal } from '../../../data/refusal-codes';
import type { Refused } from '../../../data/types';
import { NO_FILTERS, hasFilters, type ActivityFilters } from './activity-filter';
import { useActivityReading, type Part } from './activity-reading';
import {
  isHeld,
  inAsset,
  fillParts,
  orderLines,
  perpFillOf,
  typeOf,
  type FillPartKind,
  type SourceKind,
  type SourceLine,
} from './activity-sources';
import { sourcesCopy } from './activity-sources-copy';
import { detailHref } from './activity-detail';

const CopiedFees = lazyPart(() => import('./CopiedFees').then((m) => ({ default: m.CopiedFees })), STAY_ON_PAGE);
const TaxEffects = lazyPart(() => import('./TaxEffects').then((m) => ({ default: m.TaxEffects })), STAY_ON_PAGE);
const SourceActivityExport = lazyPart(
  () => import('./SourceActivityExport').then((m) => ({ default: m.SourceActivityExport })),
  STAY_ON_PAGE,
);

type T = ReturnType<typeof sourcesCopy.useCopy>['t'];

export const lineAmount = (line: SourceLine, t: T, sign = '') => {
  const perp = perpFillOf(line);
  if (perp) {
    if (!perp.shown) return t('Perp amount not known');
    const mark = sign === '' || perp.shown.amount === '0' ? '' : perp.shown.up ? '+' : '−';
    return `${mark}${num.exact(perp.shown.amount)} ${perp.shown.asset}`;
  }
  return line.baseUnits
    ? t('{amount} base units of {asset}', { amount: `${sign}${num.exact(line.amount)}`, asset: line.asset })
    : `${sign}${num.exact(line.amount)} ${line.asset}`;
};

const lineUp = (line: SourceLine): boolean => {
  const perp = perpFillOf(line);
  return perp ? perp.shown?.up === true : line.direction === 'in';
};

const READ_EVERY_MS = 3_000;

type Recent = { count: number; compact?: boolean };
export function RecentSourceActivity({ status, hidden, ...recent }: { status: VenueUp; hidden: boolean } & Recent) {
  return <SourceActivity status={status} filters={NO_FILTERS} asset={null} hidden={hidden} recent={recent} />;
}

export function SourceActivity({
  status,
  filters,
  asset,
  hidden,
  source = null,
  includeOrders = true,
  recent,
  onAskAgain,
}: {
  /** Null: the trading account's state couldn't be read. What doesn't come from that account is still listed. */
  status: VenueUp | null;
  filters: ActivityFilters;
  asset: string | null;
  hidden: boolean;
  source?: SourceKind | null;
  includeOrders?: boolean;
  recent?: Recent;
  onAskAgain?: () => void;
}) {
  const chainId = status?.chainId ?? APP_CHAIN_ID;
  return (
    <WalletProvider chainId={chainId} scope="activity">
      <Sources
        status={status}
        chainId={chainId}
        filters={filters}
        asset={asset}
        hidden={hidden}
        source={source}
        includeOrders={includeOrders}
        recent={recent}
        onAskAgain={onAskAgain}
      />
    </WalletProvider>
  );
}

function emptyAction(t: T) {
  const buy = buyHref(null, null, false);
  return buy ? { label: t('Buy crypto'), href: buy } : undefined;
}

function Sources({
  status,
  chainId,
  filters,
  asset,
  hidden,
  source,
  includeOrders,
  recent,
  onAskAgain,
}: {
  status: VenueUp | null;
  chainId: number;
  filters: ActivityFilters;
  asset: string | null;
  hidden: boolean;
  source: SourceKind | null;
  includeOrders: boolean;
  recent?: Recent;
  onAskAgain?: () => void;
}) {
  const { t } = sourcesCopy.useCopy();
  const { timeZone } = usePreferences();
  const { userId } = useSession();
  const connected = useWallet();
  const trading = useTradingAddress();
  // Without the status the venue's network isn't known, so a wallet that is on it is no reason to leave its lines out.
  const owner = !status && connected.status === 'connected' && connected.address ? connected.address.toLowerCase() : trading;
  const reading = useActivityReading({ status, chainId, owner, filters, source, includeOrders });
  const { venueName, parts, asked, lines: all, bank } = reading;
  const retry = !status && onAskAgain ? onAskAgain : reading.retry;
  const tradingUnread = !status && source !== 'partner';
  const { wallet: walletPart, venue: venuePart, partner: partnerPart } = parts;
  const partner = partnerPart.state === 'read' ? partnerPart.lines : [];
  const shown = all.filter((line) => inAsset(line, asset));
  const narrowed = asset !== null || hasFilters({ ...filters, sort: 'desc' });
  const anyReading = asked.some((part) => part.state === 'reading');
  const refusal = asked.find((part): part is Extract<Part, { state: 'refused' }> => part.state === 'refused') ?? null;
  const anyUnread = tradingUnread || asked.some((part) => part.state === 'unread');

  if (recent !== undefined) {
    const newest = shown.slice(0, recent.count);
    if (newest.length === 0) return <p className="app-label app-t2">{anyReading ? t('Venue reading') : t('Nothing yet body')}</p>;
    return (
      <div data-testid="assets-recent-list">
        <Rows label={t('Activity')}>
          {newest.map((line) => (
            <RecentRow key={line.id} line={line} t={t} hidden={hidden} zone={timeZone} compact={recent.compact} />
          ))}
        </Rows>
      </div>
    );
  }

  return (
    <AppFrame>
      <div data-testid="activity-by-source" data-user={userId ?? ''}>
        <ActivityFrame title={t('Activity')}>
          <PLine>{t('Lede')}</PLine>
          {status || !owner ? (
            <div className="app-actwallet">
              <WalletBar uses={reading.walletChainIds} />
            </div>
          ) : null}
          <div className="app-actnotes">
            {!source || source === 'wallet' ? (
              <SourceNote
                onRetry={retry}
                kind="wallet"
                part={walletPart}
                words={{ reading: t('Wallet reading'), unread: t('Wallet unread'), off: t('Wallet not connected') }}
              />
            ) : null}
            {tradingUnread ? (
              <p data-testid="money-source-note" data-source="venue" data-state="unread" className="app-pline">
                {t(source === 'venue' ? 'Trading unread' : 'Trading unread beside wallet')} <Door onPress={retry}>{t('Try again')}</Door>
              </p>
            ) : null}
            {status && (!source || source === 'venue') ? (
              <SourceNote
                onRetry={retry}
                kind="venue"
                part={venuePart}
                test={status.test}
                words={{ reading: t('Venue reading'), unread: t('Venue unread', { name: venueName }), off: null }}
              />
            ) : null}
            {!source || source === 'partner' ? (
              <SourceNote
                onRetry={retry}
                kind="partner"
                part={partnerPart}
                words={{ reading: t('Partner reading'), unread: t('Partner unread'), off: null }}
              />
            ) : null}
          </div>
          <Side>
            <SidePanel title={t('Export title')}>
              <Suspense fallback={null}>
                <SourceActivityExport shown={shown} title={(line) => titleOf(line, t)} state={(line) => stateWord(line, t)} />
              </Suspense>
            </SidePanel>
            {!source ? (
              <Suspense fallback={null}>
                <TaxEffects />
              </Suspense>
            ) : null}
          </Side>
          {shown.length === 0 && !anyReading && refusal ? (
            <RefusedBlock refusal={refusal} />
          ) : shown.length === 0 && !anyReading && anyUnread ? (
            <StateNote kind="error" testId="money-state" title={t('Couldn’t load')} onRetry={retry} retryLabel={t('Try again')} />
          ) : shown.length === 0 && !anyReading ? (
            <StateNote
              kind="empty"
              testId="money-state"
              title={narrowed ? t('No matches') : t('Nothing yet')}
              body={narrowed ? t('No matches body') : t('Nothing yet body')}
              action={narrowed ? undefined : emptyAction(t)}
              lead={!narrowed}
            />
          ) : (
            <table data-testid="money-table" className="app-table app-acttable">
              <thead>
                <tr>
                  <th scope="col" className="app-table__l">
                    {t('Activity')}
                  </th>
                  <th scope="col" className="app-table__l">
                    {t('Date')}
                  </th>
                  <th scope="col">{t('Amount')}</th>
                  <th scope="col">{t('Status')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((line) => (
                  <LineRow
                    key={line.id}
                    line={line}
                    group={orderLines(all, line)}
                    t={t}
                    hidden={hidden}
                    zone={timeZone}
                    test={line.source === 'venue' && status?.test === true}
                  />
                ))}
              </tbody>
            </table>
          )}
          {bank.status === 'ready' && bank.data.hasMore && partner.length > 0 ? (
            <div data-testid="money-more" className={bank.data.moreFailed ? 'app-errline' : 'app-errline app-errline--center'}>
              {bank.data.moreFailed ? (
                <>
                  <Icon name="alert" small />
                  <span data-testid="money-more__note" className="app-grow">
                    {t('Couldn’t load more')}
                  </span>
                </>
              ) : null}
              <Key
                variant="quiet"
                aria-busy={bank.data.loadingMore || undefined}
                onClick={() => {
                  if (!bank.data.loadingMore) bank.data.loadMore();
                }}
              >
                {bank.data.moreFailed ? t('Try again') : t('Partner more')}
              </Key>
            </div>
          ) : null}
          {!source ? (
            <Suspense fallback={null}>
              <CopiedFees />
            </Suspense>
          ) : null}
        </ActivityFrame>
      </div>
    </AppFrame>
  );
}

function RefusedBlock({ refusal }: { refusal: Refused }) {
  const words = refusalCopy(refusal.code, refusal);
  return (
    <StateNote kind="refused" testId="money-state" title={words.title} body={words.body} code={words.reference} action={words.action} />
  );
}
export function SourceNote({
  kind,
  part,
  words,
  onRetry,
  test: _test = false,
}: {
  kind: SourceLine['source'];
  part: Part;
  words: { reading: string; unread: string; off: string | null };
  onRetry: () => void;
  test?: boolean;
}) {
  const { t } = sourcesCopy.useCopy();
  const text =
    part.state === 'read'
      ? part.note
      : part.state === 'off'
        ? words.off
        : part.state === 'reading'
          ? words.reading
          : part.state === 'refused'
            ? t('Source refused', { reason: refusalCopy(part.code).title })
            : words.unread;
  if (text === null || (kind === 'partner' && part.state === 'refused' && classifyRefusal(part.code) === 'verify')) return null;
  return (
    <p data-testid="money-source-note" data-source={kind} data-state={part.state} className="app-pline">
      {text}
      {part.state === 'unread' ? (
        <>
          {' '}
          <Door onPress={onRetry}>{t('Try again')}</Door>
        </>
      ) : null}
    </p>
  );
}

function titleOf(line: SourceLine, t: T): string {
  if (line.source === 'wallet') return line.direction === 'in' ? t('Received in your wallet') : t('Sent from your wallet');
  if (line.source === 'venue') {
    if (line.kind === 'order_hold') return t('Set aside for an order');
    if (line.kind === 'order_cancelled') return t('Order cancelled · nothing spent');
    if (line.detail?.kind === 'trade' && line.detail.convert)
      return t('Converted {from} to {to}', { from: line.detail.convert.from, to: line.detail.convert.to });
    const perp = perpFillOf(line);
    if (perp && line.detail?.kind === 'trade') {
      const market = perp.market;
      if (!perp.move) return t(line.detail.side === 'buy' ? 'Perp bought {market}' : 'Perp sold {market}', { market });
      return perp.move.turn === 'turned'
        ? t(perp.move.side === 'long' ? 'Perp turned long' : 'Perp turned short', { market })
        : t(`Perp ${perp.move.side} ${perp.move.turn}` as const, { market });
    }
    if (line.detail?.kind === 'trade') return t(line.detail.side === 'buy' ? 'Bought {asset}' : 'Sold {asset}', { asset: line.asset });
    if (line.kind === 'withdrawal') return t('Withdrawal from your venue account');
    if (line.kind === 'transfer_in') return t('Received in your trading account');
    if (line.kind === 'funding') return t(line.direction === 'in' ? 'Funding received' : 'Funding paid');
    return t('Deposit to your venue account');
  }
  switch (line.kind) {
    case 'deposit':
      return t('Deposit');
    case 'withdrawal':
      return t('Withdrawal');
    case 'transfer_in':
      return t('Received');
    case 'transfer_out':
      return t('Sent');
    case 'space_move':
      return t('Moved between your accounts');
    case 'fee':
      return t('Fee');
    case 'earn':
      return t('Earn');
    default:
      return t('Other activity');
  }
}

function subOf(line: SourceLine, t: T): string | null {
  const detail = line.detail;
  if (!detail) return null;
  switch (detail.kind) {
    case 'trade': {
      const parts: string[] = [];
      if (detail.fills && detail.fills.length > 1) parts.push(t('{count} fills', { count: String(detail.fills.length) }));
      const perp = perpFillOf(line);
      if (perp) {
        const one = detail.records.length === 1 ? detail.records[0]! : null;
        parts.push(
          one
            ? t('Perp size {amount} {market} at {price} {quote}', {
                amount: num.exact(line.amount),
                market: perp.market,
                price: num.exact(one.price),
                quote: detail.quote.asset,
              })
            : t('Perp size {amount} {market}', { amount: num.exact(line.amount), market: perp.market }),
        );
        if (perp.closing && perp.result === null) parts.push(t('Perp result not known'));
        if (perp.result !== null)
          parts.push(
            t('Perp result {amount} {asset}', {
              amount: `${perp.result.startsWith('-') ? '−' : perp.result === '0' ? '' : '+'}${num.exact(perp.result.replace(/^-/, ''))}`,
              asset: detail.quote.asset,
            }),
          );
        if (detail.fee)
          parts.push(
            t(detail.fee.rebate ? 'Rebate {amount} {asset}' : 'Fee {amount} {asset}', {
              amount: num.exact(detail.fee.amount),
              asset: detail.fee.asset,
            }),
          );
        return parts.join(' · ');
      }
      parts.push(
        t(detail.side === 'buy' ? 'Paid {amount} {asset}' : 'Got {amount} {asset}', {
          amount: num.exact(detail.quote.amount),
          asset: detail.quote.asset,
        }),
      );
      if (detail.fee)
        parts.push(
          t(detail.fee.rebate ? 'Rebate {amount} {asset}' : 'Fee {amount} {asset}', {
            amount: num.exact(detail.fee.amount),
            asset: detail.fee.asset,
          }),
        );
      return parts.join(' · ');
    }
    case 'order':
      return t(detail.side === 'buy' ? 'Order buy {amount} {base} at {price} {quote}' : 'Order sell {amount} {base} at {price} {quote}', {
        amount: num.exact(detail.orderAmount),
        base: detail.base,
        price: num.exact(detail.price),
        quote: detail.quote,
      });
    case 'space':
      return t('In account {name}', { name: detail.name });
    case 'sent_to':
      return t('To {address}', { address: detail.address });
    case 'confirming':
    case 'funding':
      return null;
    case 'withdrawal': {
      const parts: string[] = [];
      if (detail.destination) parts.push(t('To {address}', { address: detail.destination }));
      if (detail.network) parts.push(t('On {network}', { network: detail.network }));
      if (detail.slow) parts.push(t(detail.slow === 'late' ? 'Taking longer than usual' : 'No answer yet'));
      parts.push(detail.txHash ? t('Hash {hash}', { hash: detail.txHash }) : t('Hash not known'));
      parts.push(
        detail.fee.known
          ? t('Venue fee {amount} {asset}', { amount: num.exact(detail.fee.value), asset: line.asset })
          : t('Venue fee not known'),
      );
      parts.push(
        detail.networkFee.known
          ? t('Network fee {amount} {asset}', { amount: num.exact(detail.networkFee.value), asset: line.asset })
          : t('Network fee not known'),
      );
      return parts.join(' · ');
    }
  }
}

function sourceLabel(line: SourceLine, t: T): string {
  if (line.source === 'wallet') return t('From wallet', { name: line.sourceName });
  if (line.source === 'venue') return t('From venue', { name: line.sourceName });
  return t('From partner', { name: line.sourceName });
}

function stateWord(line: SourceLine, t: T): string {
  switch (line.state) {
    case 'completed':
      return t('Completed');
    case 'set_aside':
      return t('Set aside');
    case 'cancelled':
      return t('Cancelled');
    case 'failed':
      return t('Failed');
    case 'pending':
      return t('Pending');
    case 'confirming':
      return line.detail?.kind === 'confirming'
        ? t('Confirming {count} of {required}', { count: String(line.detail.confirmations), required: String(line.detail.required) })
        : t('Not credited');
    default:
      return t('Not credited');
  }
}

function RecentRow({
  line,
  t,
  hidden,
  zone,
  compact,
}: {
  line: SourceLine;
  t: T;
  hidden: boolean;
  zone: ReturnType<typeof usePreferences>['timeZone'];
  compact?: boolean;
}) {
  const signed = line.state === 'completed' || line.state === 'set_aside';
  const amount = lineAmount(line, t, signed ? (line.direction === 'in' ? '+' : '−') : '');
  const trend = !hidden && line.state === 'completed' && lineUp(line) ? ('gain' as const) : ('flat' as const);
  const when = stamp(line.at, zone);
  const source = sourceLabel(line, t);
  const completed = stateWord(line, t);
  return (
    <li data-testid="assets-recent-row" data-source={line.source} data-ref={hidden ? undefined : line.ref} data-state={line.state}>
      <Row
        lead={<Coin asset={line.asset} />}
        name={titleOf(line, t)}
        sub={
          compact ? (
            <time dateTime={line.at} aria-label={when + ' · ' + source}>
              {when}
            </time>
          ) : (
            <>
              <time dateTime={line.at}>{when}</time> · {source}
            </>
          )
        }
        value={<span className={trend === 'gain' ? 'app-gain' : undefined}>{hidden ? '••••' : amount}</span>}
        note={
          compact && line.state === 'completed' ? (
            <span role="img" aria-label={completed}>
              <Icon name="check" small />
            </span>
          ) : (
            completed
          )
        }
        masked
      />
    </li>
  );
}

function LineRow({
  line,
  group,
  t,
  hidden,
  zone,
  test: _test,
}: {
  line: SourceLine;
  group: readonly SourceLine[];
  t: T;
  hidden: boolean;
  zone: ReturnType<typeof usePreferences>['timeZone'];
  test: boolean;
}) {
  const up = lineUp(line);
  const counted = line.state === 'completed';
  const holding = line.state === 'set_aside';
  const sub = hidden ? null : subOf(line, t);
  const [open, setOpen] = useState(false);
  const fill = line.source === 'venue' && line.detail?.kind === 'trade' ? line.detail : null;
  const orderId = line.detail?.kind === 'trade' || line.detail?.kind === 'order' ? (line.detail.order ?? undefined) : undefined;
  const partsId = `money-act-parts-${line.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  return (
    <>
      <tr
        data-testid="money-act"
        data-kind={line.kind}
        data-type={typeOf(line.kind)}
        data-source={line.source}
        data-ref={line.ref}
        data-order={orderId}
        data-state={line.state}
      >
        <td data-label={t('Activity')} className="app-table__l app-actwhat">
          <span className="app-table__mk">
            <KindMark icon={SOURCE_ICON[line.source]} />
            <span className="app-table__two">
              {fill ? (
                <span className="app-actopen">
                  <Key
                    variant="quiet"
                    data-testid="money-act__title"
                    aria-expanded={open}
                    aria-controls={partsId}
                    onClick={() => setOpen((was) => !was)}
                  >
                    {titleOf(line, t)}
                  </Key>
                </span>
              ) : line.entry ? (
                <a data-testid="money-act__title" className="app-actlink" href={detailHref(line.entry)}>
                  {titleOf(line, t)}
                </a>
              ) : (
                <span data-testid="money-act__title">{titleOf(line, t)}</span>
              )}
              {sub ? (
                <span data-testid="money-act__sub" className="app-label app-t2 app-actwrap">
                  {sub}
                </span>
              ) : null}
              <span data-testid="money-act__source" className="app-label app-t2" data-source={line.source}>
                {sourceLabel(line, t)}
              </span>
              <span data-testid="money-act__ref" className="app-label app-t3 app-actwrap">
                {t('Source reference {ref}', { ref: line.ref })}
              </span>
            </span>
          </span>
        </td>
        <td data-testid="money-act__time" data-label={t('Date')} className="app-table__l app-t2">
          <time dateTime={line.at}>{stamp(line.at, zone)}</time>
        </td>
        <td data-testid="money-act__amount" data-label={t('Amount')}>
          <AmountText
            value={lineAmount(line, t, counted || holding ? (up ? '+' : '−') : '')}
            hidden={hidden}
            gain={counted && up}
            direction={line.direction}
          />
        </td>
        <td data-testid="money-act__status" data-label={t('Status')} className="app-t2">
          {line.state === 'completed' ? (
            <span data-testid="money-act__done">{t('Completed')}</span>
          ) : line.state === 'set_aside' ? (
            <span data-testid="money-act__hold">{t('Set aside')}</span>
          ) : line.state === 'cancelled' ? (
            <span>{t('Cancelled')}</span>
          ) : line.state === 'confirming' && line.detail?.kind === 'confirming' ? (
            <span>
              {t('Confirming {count} of {required}', { count: String(line.detail.confirmations), required: String(line.detail.required) })}
            </span>
          ) : (
            <span>{stateWord(line, t)}</span>
          )}
        </td>
      </tr>
      {fill && open ? <FillParts id={partsId} line={line} group={group} t={t} hidden={hidden} /> : null}
    </>
  );
}

const SOURCE_ICON: Record<SourceLine['source'], IconName> = { wallet: 'money', venue: 'trade', partner: 'pay' };

function partWord(part: FillPartKind, fromHold: boolean, t: T): string {
  if (fromHold) return part === 'paid' ? t('Part paid from hold') : t('Part sold from hold');
  switch (part) {
    case 'received':
      return t('Part received');
    case 'sold':
      return t('Part sold');
    case 'paid':
      return t('Part paid');
    case 'got':
      return t('Part got');
    case 'perp-buy':
      return t('Part perp buy');
    case 'perp-sell':
      return t('Part perp sell');
    case 'fee':
      return t('Part fee');
    case 'rebate':
      return t('Part rebate');
    case 'held':
      return t('Part held');
    case 'released':
      return t('Part released');
  }
}
const OPEN = new Set(['open', 'partially_filled']);

function FillParts({ id, line, group, t, hidden }: { id: string; line: SourceLine; group: readonly SourceLine[]; t: T; hidden: boolean }) {
  const venue = useVenueApi();
  const owner = useTradingAddress();
  const order = line.detail?.kind === 'trade' ? line.detail.order : null;
  const read = usePolled(
    async (signal) => (owner && order ? venue.orderByClientId(owner, order, signal) : null),
    `activity:order:${owner ?? 'none'}:${order ?? 'none'}`,
    READ_EVERY_MS,
  );
  const record = read.data?.value ?? null;
  const parts = fillParts(group, record);
  const bought = line.detail?.kind === 'trade' && line.detail.side === 'buy' && perpFillOf(line) === null;
  const multiFill = line.detail?.kind === 'trade' && (line.detail.fills?.length ?? 1) > 1;
  return (
    <tr data-testid="money-act__parts-row" className="app-actparts">
      <td colSpan={4}>
        <section id={id} data-testid="money-act__parts" aria-label={t('Parts of this order')}>
          <h3 className="app-head app-actpad">{t('Parts of this order')}</h3>
          {!multiFill ? (
            <p className="app-pline" data-label="fill-reference">
              {t('Fill reference')} <code className="app-actmono">{line.ref}</code>
            </p>
          ) : null}
          {order ? (
            <p className="app-pline" data-label="order-reference">
              {t('Order reference')} <code className="app-actmono">{order}</code>
            </p>
          ) : null}
          {!hidden && record && OPEN.has(record.status) && isHeld(record) ? (
            <p className="app-pline" data-label="still-held">
              {t('Still held', { amount: num.exact(record.locked), asset: coinName(record.lockedAsset) })}
            </p>
          ) : null}
          <table className="app-table">
            <thead>
              <tr>
                <th scope="col" className="app-table__l">
                  {t('Part')}
                </th>
                <th scope="col" className="app-table__l">
                  {t('Source reference')}
                </th>
                <th scope="col">{t('Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((part, index) => (
                <tr
                  key={`${part.part}:${part.fill ?? 'order'}:${index}`}
                  data-testid="money-act__part"
                  data-part={part.part}
                  data-from-hold={part.fromHold ? 'yes' : undefined}
                >
                  <td data-label={t('Part')} className="app-table__l">
                    {partWord(part.part, part.fromHold, t)}
                  </td>
                  <td data-label={t('Source reference')} className="app-table__l">
                    <code className="app-actmono">{part.fill ?? order ?? ''}</code>
                  </td>
                  <td data-label={t('Amount')}>
                    <AmountText
                      value={`${part.up ? '+' : '−'}${num.exact(part.amount)} ${part.asset}`}
                      hidden={hidden}
                      gain={part.up}
                      direction={part.up ? 'in' : 'out'}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {bought ? (
            <div className="app-panelkeys">
              <Door href={coinHref(line.asset)}>{t('See {asset} history', { asset: line.asset })}</Door>
            </div>
          ) : null}
        </section>
      </td>
    </tr>
  );
}
