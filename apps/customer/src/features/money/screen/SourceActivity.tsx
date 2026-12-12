import { useMemo, useState, type ReactNode } from 'react';
import { useApi, useSession } from '../../session';
import { networkLabel } from '../../protocol';
import { APP_CHAIN_ID } from '../../protocol';
import { WalletProvider } from '../../protocol';
import { usePolled } from '../../protocol';
import { createExplorerApi } from '../../protocol';
import { createVenueAccountApi } from '../../protocol';
import { venueConvertApi } from '../../trade';
import { WalletBar, readAllVenueOrders, useEventTime, useTradingAddress, useVenueApi } from '../../trade';
import type { VenueUp } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { Door, Icon, Key, PLine, Row, Rows, Tag as AppTag, type IconName } from '@intafaced/ui/app';
import { ActivityFrame, AmountText, AppFrame, KindMark, Side, SidePanel, StateNote } from './activity-app';
import { coinHref, isHiddenPath, refusalCopy, useActivity, num } from './deps';
import { buyHref } from './links';
import { stamp } from '../../../shared/time';
import { hasFilters, type ActivityFilters } from './activity-filter';
import {
  coinOf,
  isHeld,
  keepLine,
  fillParts,
  oneList,
  orderLines,
  partnerLines,
  typeOf,
  type FillPartKind,
  partnerAccount,
  venueLines,
  venueActivityRead,
  venueTransferLines,
  venueWithdrawalLines,
  walletLines,
  type SourceKind,
  type SourceLine,
} from './activity-sources';
import { sourcesCopy } from './activity-sources-copy';
import { CopiedFees } from './CopiedFees';
import { detailHref } from './activity-detail';
import { TaxEffects } from './TaxEffects';
import { CsvExport } from './CsvExport';
import { sourceCsv, sourceCsvCount } from './activity-csv';

type T = ReturnType<typeof sourcesCopy.useCopy>['t'];

export const lineAmount = (line: SourceLine, t: T, sign = '') =>
  line.baseUnits
    ? t('{amount} base units of {asset}', { amount: `${sign}${num.exact(line.amount)}`, asset: line.asset })
    : `${sign}${num.exact(line.amount)} ${line.asset}`;

const READ_EVERY_MS = 3_000;
const ALL_FILLS_SINCE = new Date(0).toISOString();

export function SourceActivity({
  status,
  filters,
  asset,
  hidden,
  source = null,
  includeOrders = true,
  recent,
  head,
  title,
}: {
  status: VenueUp;
  filters: ActivityFilters;
  asset: string | null;
  hidden: boolean;
  source?: SourceKind | null;
  includeOrders?: boolean;
  recent?: number;
  head?: ReactNode;
  title?: string;
}) {
  const chainId = status.chainId ?? APP_CHAIN_ID;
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
        head={head}
        title={title}
      />
    </WalletProvider>
  );
}

type Read<D> = { data: D | null; failure: unknown };
type Part =
  | { state: 'reading' }
  | { state: 'unread' }
  | { state: 'refused'; code: string }
  | { state: 'off' }
  | { state: 'read'; lines: SourceLine[]; note: string };

function emptyAction(t: T) {
  const buy = buyHref(null, null, false);
  if (buy) return { label: t('Buy crypto'), href: buy };
  return isHiddenPath('/pay/receive') ? undefined : { label: t('Receive'), href: '/pay/receive' };
}

function partOf<D>(read: Read<D>, lines: (data: D) => { lines: SourceLine[]; note: string }): Part {
  if (read.data) return { state: 'read', ...lines(read.data) };
  return read.failure ? { state: 'unread' } : { state: 'reading' };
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
  head,
  title,
}: {
  status: VenueUp;
  chainId: number;
  filters: ActivityFilters;
  asset: string | null;
  hidden: boolean;
  source: SourceKind | null;
  includeOrders: boolean;
  recent?: number;
  head?: ReactNode;
  title?: string;
}) {
  const { t } = sourcesCopy.useCopy();
  const { timeZone } = usePreferences();
  const readTime = useEventTime();
  const owner = useTradingAddress();
  const transport = useApi();
  const { api, userId } = useSession();
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
  const venueAccount = useMemo(() => createVenueAccountApi(api), [api]);
  const converts = useMemo(() => venueConvertApi(api), [api]);
  const venue = useVenueApi();
  const network = networkLabel(chainId).name;
  const venueName = status.venue.displayName;

  const wallet = usePolled(
    async (signal) => (owner ? explorer.addressTxs(chainId, owner, signal) : null),
    `activity:wallet:${chainId}:${owner ?? 'none'}`,
    READ_EVERY_MS,
  );
  const venueRead = usePolled(
    async (signal) => {
      if (!owner) return null;
      const [fills, deposits, arrivals, withdrawals, conversions, orders] = await Promise.all([
        venue.fills(owner, ALL_FILLS_SINCE, signal),
        venueAccount.deposits(owner, signal),
        venue.arrivals(owner, signal),
        venueAccount.withdrawals(owner, signal),
        converts.history(owner, signal),
        includeOrders ? readAllVenueOrders(venue, owner, signal) : Promise.resolve({ ok: true as const, data: [] }),
      ]);
      return venueActivityRead(fills, deposits, arrivals, withdrawals, conversions, orders);
    },
    `activity:venue:${owner ?? 'none'}:${includeOrders ? 'orders' : 'records'}`,
    READ_EVERY_MS,
  );
  const bank = useActivity({
    accountId: partnerAccount(filters.accountId),
    year: /^\d{4}$/.test(filters.year) ? Number(filters.year) : undefined,
  });

  const walletPart: Part = owner
    ? partOf(wallet, (page) => ({
        lines: walletLines(page.rows, network),
        note: page.asOfHeight === null ? t('Wallet read no height') : t('Wallet read', { height: String(page.asOfHeight) }),
      }))
    : { state: 'off' };
  const venuePart: Part = owner
    ? partOf(venueRead, (read) => ({
        lines: [
          ...venueLines(read.fills, read.deposits, venueName, read.conversions, read.orders, { includeOrders }),
          ...venueTransferLines(read.arrivals ?? [], venueName),
          ...venueWithdrawalLines(read.withdrawals ?? [], venueName),
        ],
        note: [
          t('Venue read', { name: venueName, time: readTime(read.asOf) }),
          read.depositsOffered ? null : t('Venue no deposit list', { name: venueName }),
          read.depositsUnread ? t('Venue deposits unread', { name: venueName }) : null,
          read.conversionsUnread ? t('Venue conversions unread', { name: venueName }) : null,
          read.arrivals ? null : t('Venue transfers unread', { name: venueName }),
          read.withdrawals ? null : t('Venue withdrawals unread', { name: venueName }),
        ]
          .filter((sentence) => sentence !== null)
          .join(' '),
      }))
    : { state: 'off' };
  const partnerItems = bank.status === 'ready' ? bank.data.items : [];
  const partner = partnerLines(partnerItems);
  const partnerName = partner[0]?.sourceName ?? null;
  const partnerPart: Part =
    bank.status === 'loading'
      ? { state: 'reading' }
      : bank.status === 'refused'
        ? { state: 'refused', code: bank.code }
        : bank.status === 'error'
          ? { state: 'unread' }
          : partner.length > 0
            ? { state: 'read', lines: partner, note: t('Partner read', { name: partnerName ?? '' }) }
            : { state: 'off' };

  const parts = { wallet: walletPart, venue: venuePart, partner: partnerPart } as const;
  const asked = source ? [parts[source]] : [walletPart, venuePart, partnerPart];
  const all = oneList(
    asked.flatMap((part) => (part.state === 'read' ? part.lines : [])),
    filters.sort,
  );
  const shown = all.filter((line) => keepLine(line, filters, timeZone, asset, titleOf(line, t)));
  const narrowed = asset !== null || hasFilters({ ...filters, sort: 'desc' });
  const anyReading = asked.some((part) => part.state === 'reading');
  const refusal = asked.find((part): part is Extract<Part, { state: 'refused' }> => part.state === 'refused') ?? null;
  const anyUnread = asked.some((part) => part.state === 'unread');
  const retry = () => {
    if (wallet.failure) wallet.reload();
    if (venueRead.failure) venueRead.reload();
    if (bank.status === 'error') bank.retry();
  };

  if (recent !== undefined) {
    const newest = shown.slice(0, recent);
    const venueGaps = Boolean(venueRead.data?.depositsUnread || venueRead.data?.conversionsUnread);
    const gap =
      anyUnread || refusal || venueGaps ? (
        <p className="app-pline" role="status" data-testid="assets-recent-unread">
          {t('Recent part unread')}
        </p>
      ) : null;
    if (newest.length === 0)
      return (
        gap ?? (
          <p className="app-pline" data-testid="assets-recent-empty">
            {anyReading ? t('Venue reading') : t('Nothing yet body')}
          </p>
        )
      );
    return (
      <>
        <RecentLines lines={newest} t={t} hidden={hidden} zone={timeZone} />
        {gap}
      </>
    );
  }

  return (
    <AppFrame>
      <div data-testid="activity-by-source" data-user={userId ?? ''}>
        <ActivityFrame title={title ?? t('Activity')} head={head}>
          <PLine>{t('Lede')}</PLine>
          <div className="app-actwallet">
            <WalletBar />
          </div>
          <div className="app-actnotes">
            {!source || source === 'wallet' ? (
              <SourceNote
                onRetry={retry}
                kind="wallet"
                part={walletPart}
                words={{ reading: t('Wallet reading'), unread: t('Wallet unread'), off: t('Wallet not connected') }}
              />
            ) : null}
            {!source || source === 'venue' ? (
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
              <CsvExport
                kind="activity"
                count={sourceCsvCount(shown)}
                make={() =>
                  sourceCsv(
                    shown,
                    (line) => titleOf(line, t),
                    (line) => stateWord(line, t),
                  )
                }
              />
            </SidePanel>
            {!source ? <TaxEffects /> : null}
          </Side>
          {shown.length === 0 && !anyReading && refusal ? (
            <RefusedBlock code={refusal.code} />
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
                    test={line.source === 'venue' && status.test}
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
          {!source ? <CopiedFees /> : null}
        </ActivityFrame>
      </div>
    </AppFrame>
  );
}

function RefusedBlock({ code }: { code: string }) {
  const words = refusalCopy(code);
  return (
    <StateNote kind="refused" testId="money-state" title={words.title} body={words.body} code={words.reference} action={words.action} />
  );
}
function SourceNote({
  kind,
  part,
  words,
  onRetry,
  test = false,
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
  if (text === null) return null;
  return (
    <p data-testid="money-source-note" data-source={kind} data-state={part.state} className="app-pline">
      {text}
      {part.state === 'unread' ? (
        <>
          {' '}
          <Door onPress={onRetry}>{t('Try again')}</Door>
        </>
      ) : null}
      {test && part.state === 'read' ? (
        <>
          {' '}
          <AppTag test>{t('TEST')}</AppTag>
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
    if (line.detail?.kind === 'trade') return t(line.detail.side === 'buy' ? 'Bought {asset}' : 'Sold {asset}', { asset: line.asset });
    if (line.kind === 'withdrawal') return t('Withdrawal from your venue account');
    if (line.kind === 'transfer_in') return t('Received in your trading account');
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
      return null;
    case 'withdrawal': {
      const parts: string[] = [];
      if (detail.destination) parts.push(t('To {address}', { address: detail.destination }));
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

const KIND_ICON: Partial<Record<SourceLine['kind'], IconName>> = {
  deposit: 'deposit',
  withdrawal: 'withdraw',
  transfer_in: 'receive',
  transfer_out: 'send',
  order_hold: 'clock',
  order_cancelled: 'close',
  fee: 'clock',
};

function iconOf(line: SourceLine): IconName {
  if (line.detail?.kind === 'trade') return 'trade';
  if (line.source === 'wallet') return line.direction === 'in' ? 'receive' : 'send';
  return KIND_ICON[line.kind] ?? SOURCE_ICON[line.source];
}

function shortDetail(line: SourceLine, t: T): string {
  const d = line.detail;
  if (d?.kind === 'trade')
    return t('Detail trade', {
      amount: num.coin(line.amount),
      asset: line.asset,
      quote: num.coin(d.quote.amount),
      quoteAsset: d.quote.asset,
    });
  if (d?.kind === 'order')
    return t('Detail order', { amount: num.coin(d.orderAmount), base: d.base, price: num.price(d.price), quote: d.quote });
  if (d?.kind === 'withdrawal') return d.destination ? t('Detail to', { who: shortAddress(d.destination) }) : t('Detail to unknown');
  if (d?.kind === 'sent_to') return t('Detail to', { who: shortAddress(d.address) });
  if (d?.kind === 'space') return d.name;
  if (line.counterparty) return t(line.direction === 'in' ? 'Detail from' : 'Detail to', { who: shortAddress(line.counterparty) });
  if (line.source === 'venue' && line.kind === 'deposit') return t('Detail from wallet');
  return sourceLabel(line, t);
}

const shortAddress = (value: string) => (/^0x[0-9a-fA-F]{10,}$/.test(value) ? `${value.slice(0, 6)}…${value.slice(-4)}` : value);

function amountOf(line: SourceLine): { text: string; trend: 'gain' | 'loss' | null } {
  const signed = line.state === 'completed' || line.state === 'set_aside';
  const sign = signed ? (line.direction === 'in' ? '+' : '−') : '';
  const text = line.baseUnits ? `${sign}${num.exact(line.amount)} ${line.asset}` : `${sign}${num.coin(line.amount)} ${line.asset}`;
  return { text, trend: signed && line.direction === 'in' ? 'gain' : null };
}

function RecentLines({
  lines,
  t,
  hidden,
  zone,
}: {
  lines: readonly SourceLine[];
  t: T;
  hidden: boolean;
  zone: ReturnType<typeof usePreferences>['timeZone'];
}) {
  const href = (line: SourceLine) => (line.entry && !isHiddenPath('/money/activity') ? detailHref(line.entry) : undefined);
  const masked = (text: string) => (hidden ? '••••' : text);
  return (
    <div data-testid="assets-recent-list">
      <div className="app-only-l">
        <table className="app-table app-recent" aria-label={t('Activity')}>
          <thead>
            <tr>
              <th scope="col" className="app-table__l">
                {t('Recent what')}
              </th>
              <th scope="col">{t('Recent when')}</th>
              <th scope="col">{t('Recent detail')}</th>
              <th scope="col">{t('Recent amount')}</th>
              <th scope="col">{t('Recent status')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const amount = amountOf(line);
              const link = href(line);
              return (
                <tr key={line.id} data-testid="assets-recent-row" data-source={line.source} data-ref={line.ref} data-state={line.state}>
                  <td className="app-table__l">
                    <span className="app-table__mk">
                      <KindMark icon={iconOf(line)} />
                      {link ? (
                        <a className="app-actlink" href={link}>
                          {titleOf(line, t)}
                        </a>
                      ) : (
                        <span>{titleOf(line, t)}</span>
                      )}
                    </span>
                  </td>
                  <td>
                    <time dateTime={line.at}>{stamp(line.at, zone)}</time>
                  </td>
                  <td className="app-t2">{shortDetail(line, t)}</td>
                  <td className={`app-num app-mask${amount.trend === 'gain' ? ' app-gain' : ''}`}>{masked(amount.text)}</td>
                  <td className="app-t2">{stateWord(line, t)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="app-only-p">
        <Rows label={t('Activity')}>
          {lines.map((line) => {
            const amount = amountOf(line);
            return (
              <li key={line.id} data-testid="assets-recent-item" data-ref={line.ref}>
                <Row
                  lead={<Icon name={iconOf(line)} small />}
                  name={titleOf(line, t)}
                  sub={stamp(line.at, zone)}
                  value={masked(amount.text)}
                  trend={amount.trend === 'gain' ? 'gain' : undefined}
                  note={stateWord(line, t)}
                  href={href(line)}
                  masked={hidden}
                />
              </li>
            );
          })}
        </Rows>
      </div>
    </div>
  );
}

function LineRow({
  line,
  group,
  t,
  hidden,
  zone,
  test,
}: {
  line: SourceLine;
  group: readonly SourceLine[];
  t: T;
  hidden: boolean;
  zone: ReturnType<typeof usePreferences>['timeZone'];
  test: boolean;
}) {
  const up = line.direction === 'in';
  const counted = line.state === 'completed';
  const holding = line.state === 'set_aside';
  const sub = subOf(line, t);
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
                <span data-testid="money-act__sub" className="app-label app-t2">
                  {sub}
                </span>
              ) : null}
              <span data-testid="money-act__source" className="app-label app-t2" data-source={line.source}>
                {sourceLabel(line, t)}
                {test ? (
                  <>
                    {' '}
                    <AppTag test>{t('TEST')}</AppTag>
                  </>
                ) : null}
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
  const bought = line.detail?.kind === 'trade' && line.detail.side === 'buy';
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
          {record && OPEN.has(record.status) && isHeld(record) ? (
            <p className="app-pline" data-label="still-held">
              {t('Still held', { amount: num.exact(record.locked), asset: coinOf(record.lockedAsset) })}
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
