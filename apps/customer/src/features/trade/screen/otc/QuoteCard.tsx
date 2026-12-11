import { useState } from 'react';
import { CircleCheck, CircleDashed, CircleHelp, CircleSlash, Hourglass, TriangleAlert } from 'lucide-react';
import { usePreferences, type Preferences } from '../../../../shared/preferences';
import { dayTime } from '../desk/time';
import type { RoomApi, RfqQuote } from '../rooms/api';
import { Freshness, Refusal } from '../rooms/RoomNotices';
import { roomWords, type Words } from '../rooms/refusals';
import type { RoomWriter } from '../rooms/write';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import { Dialog, KeyValue, Table, sortRows, type Column, type SortState, type SortType } from '@intafaced/ui/lit/templates';
import { UNKNOWN, fmtAmount, fmtPrice } from '../rooms/ui';
import { otcCopy } from './copy';
import type { QuoteEntry } from './data';
import {
  allowedActions,
  atOf,
  chipOf,
  costOf,
  countdownOf,
  lifecycleOf,
  noteSymbol,
  phaseOf,
  sameAsk,
  type Chip,
  type Countdown,
} from './model';

const LIFE_LOOK: Record<Chip, { tone: 'accent' | 'up' | 'neutral' | 'warn'; icon: typeof CircleCheck }> = {
  open: { tone: 'accent', icon: CircleDashed },
  bound: { tone: 'warn', icon: Hourglass },
  settled: { tone: 'up', icon: CircleCheck },
  expired: { tone: 'neutral', icon: CircleSlash },
  unknown: { tone: 'neutral', icon: CircleHelp },
  unconfirmed: { tone: 'warn', icon: TriangleAlert },
  'time-up': { tone: 'warn', icon: Hourglass },
};

const dayTimeOf = (iso: string | null | undefined, timeZone: Preferences['timeZone']) => {
  const at = atOf(iso);
  return at === null ? null : dayTime(at, timeZone);
};

function LifecycleChip({ lifecycle }: { lifecycle: Chip }) {
  const { t } = otcCopy.useCopy();
  const { tone, icon: Icon } = LIFE_LOOK[lifecycle];
  return (
    <Tag tone={tone} className="inline-flex items-center gap-1">
      <Icon size={12} aria-hidden="true" />
      {t(`Life ${lifecycle}`)}
    </Tag>
  );
}

type Confirming = 'accept' | 'settle' | 'expire';
const CONFIRMS = [
  ['accept', 'Accept'],
  ['settle', 'Settle'],
  ['expire', 'Expire'],
] as const;

function ConfirmDialog(props: {
  action: Confirming | null;
  quote: RfqQuote;
  countdown: Countdown;
  expiresText: string;
  sending: boolean;
  blockedWhy: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { action, quote, sending, blockedWhy } = props;
  const { t } = otcCopy.useCopy();
  const cost = costOf(quote);
  const items = [
    { label: t('Pair'), value: `${quote.baseAsset}/${quote.quoteAsset}` },
    { label: t('Side'), value: quote.side === 'buy' ? t('Buy') : t('Sell') },
    { label: t('Quantity'), value: `${fmtAmount(quote.qty)} ${quote.baseAsset}` },
    { label: t('Quoted price'), value: `${fmtPrice(quote.quotedPrice, null)} ${quote.quoteAsset}` },
    {
      label: cost.direction === 'pay' ? t('You pay') : t('You receive'),
      value: cost.value === null ? null : `${fmtAmount(cost.value)} ${quote.quoteAsset}`,
    },
    {
      label: t('Spread cost'),
      value: cost.spreadCost === null ? null : `${fmtAmount(cost.spreadCost)} ${quote.quoteAsset} (${cost.spreadBps} bps)`,
    },
    { label: t('Fee'), value: t('Fee zero') },
    { label: t('Counterparty'), value: `${quote.counterparty} · ${quote.counterpartyId}` },
    ...(action === 'accept' ? [{ label: t('Firm until'), value: `${props.expiresText} · ${props.countdown.text}` }] : []),
  ];
  if (action === null) return null;
  const close = () => {
    if (!sending) props.onClose();
  };
  return (
    <Dialog alert title={t(`Confirm ${action} title`)} closeLabel={t('Close')} onClose={close}>
      <div className="lt-stack">
        <p className="lt-hint">{t(`Confirm ${action} body`)}</p>
        <KeyValue rows={items.map((item) => ({ label: item.label, value: item.value ?? UNKNOWN }))} />
        {blockedWhy ? (
          <p role="alert" className="lt-note lt-note-warn">
            {blockedWhy}
          </p>
        ) : null}
        <div className="lt-toolbar">
          <Button disabled={sending} onClick={close}>
            {t('Keep as is')}
          </Button>
          <Button tone="primary" autoFocus busy={sending} disabled={blockedWhy !== null} onClick={props.onConfirm}>
            {t(`Confirm ${action} button`)}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface Props {
  api: RoomApi;
  writer: RoomWriter;
  quote: RfqQuote;
  readAt: number;
  now: number;
  providers: string[];
  onCheck: (id: string) => Promise<void>;
  onQuote: (quote: RfqQuote, options?: { select?: boolean; asked?: string[] }) => void;
}

export function QuoteCard({ api, writer, quote, readAt, now, providers, onCheck, onQuote }: Props) {
  const { t } = otcCopy.useCopy();
  const { timeZone } = usePreferences();
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [checking, setChecking] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const life = lifecycleOf(quote);
  const phase = phaseOf(quote, now);
  const chip = chipOf(quote, now, writer.note.state === 'pending' ? writer.note.pending.id : null);
  const allowed = allowedActions(phase);
  const countdown = countdownOf(quote.expiresAt, now);
  const cost = costOf(quote);
  const pair = `${quote.baseAsset}/${quote.quoteAsset}`;
  const at = (iso: string | null | undefined) => dayTimeOf(iso, timeZone);
  const expiresText = at(quote.expiresAt) ?? '—';
  const settleBy = at(quote.settleBy);
  const lockedWhy = writer.note.state !== 'none' ? t('Block locked') : writer.busy ? t('Block busy') : null;

  const money = (value: string | null) => (value === null ? null : `${fmtAmount(value)} ${quote.quoteAsset}`);
  const items: { label: string; value: string | null; note?: string; ltr?: boolean }[] = [
    { label: t('Quote id'), value: quote.quoteId, ltr: true },
    { label: t('Pair'), value: pair },
    { label: t('Side'), value: quote.side === 'buy' ? t('Buy') : t('Sell') },
    { label: t('Quantity'), value: `${fmtAmount(quote.qty)} ${quote.baseAsset}` },
    { label: t('Mid price'), value: `${fmtPrice(quote.midPrice, null)} ${quote.quoteAsset}` },
    { label: t('Spread'), value: `${cost.spreadBps} bps` },
    { label: t('Spread notional'), value: money(cost.spreadReturned) },
    { label: cost.direction === 'pay' ? t('You pay') : t('You receive'), value: money(cost.value), note: t('Value spread included') },
    { label: t('Mid value'), value: money(cost.midValue) },
    {
      label: t('Spread cost'),
      value: money(cost.spreadCost),
      note:
        cost.spreadCost !== null && !cost.agrees
          ? t('Spread figures differ', { returned: money(cost.spreadReturned) ?? '—' })
          : t('Spread cost note'),
    },
    { label: t('Fee'), value: t('Fee zero') },
    { label: t('Counterparty'), value: `${quote.counterparty} · ${quote.counterpartyId}` },
    { label: t('Created'), value: at(quote.createdAt) },
    {
      label: t('Expires'),
      value:
        life === 'open'
          ? `${expiresText} · ${
              chip === 'unconfirmed'
                ? t('Time unconfirmed')
                : countdown.state === 'firm'
                  ? t('Time left', { time: countdown.text })
                  : t('Time is up')
            }`
          : expiresText,
    },
    ...(quote.acceptedAt || quote.fillPrice
      ? [
          { label: t('Accepted'), value: at(quote.acceptedAt) },
          { label: t('Original fill price'), value: quote.fillPrice ? `${fmtPrice(quote.fillPrice, null)} ${quote.quoteAsset}` : null },
        ]
      : []),
  ];

  async function askAgain() {
    setMismatch(false);
    const asked = quote.counterparty === 'maker' ? [quote.counterpartyId] : providers;
    const result = await writer.run<RfqQuote>({
      kind: 'rfq',
      id: `otc-req-${crypto.randomUUID()}`,
      symbol: noteSymbol('request', pair),
      call: () =>
        api.rfqQuote({
          side: quote.side,
          baseAsset: quote.baseAsset,
          quoteAsset: quote.quoteAsset,
          qty: quote.qty,
          makerIds: asked,
          ...(quote.counterparty === 'maker' ? { makerId: quote.counterpartyId } : {}),
        }),
    });
    if (result.kind !== 'done') return;
    const matches = sameAsk(result.data, quote.baseAsset, quote.quoteAsset, quote.side, quote.qty);
    setMismatch(!matches);
    if (matches) onQuote(result.data, { select: true, asked });
  }

  async function send(action: Confirming) {
    const id = quote.quoteId;
    const result = await writer.run<unknown>({
      kind: 'rfq',
      id,
      symbol: noteSymbol(action, pair),
      call: () =>
        action === 'accept' ? api.rfqAccept(id, quote.quotedPrice) : action === 'expire' ? api.rfqExpire(id) : api.otcSettle(id),
    });
    setConfirming(null);
    if (result.kind === 'done' && action !== 'settle' && (result.data as RfqQuote).quoteId === id) onQuote(result.data as RfqQuote);
    if (result.kind !== 'blocked') await onCheck(id);
  }

  const confirmBlock = confirming === 'accept' && phase !== 'open' ? t('Phase open-late') : lockedWhy;

  return (
    <section aria-label={t('Quote')} data-quote-id={quote.quoteId} className="lt-panel">
      <header className="lt-toolbar">
        <h3 className="lt-panel-title">{t('Quote title', { pair })}</h3>
        <LifecycleChip lifecycle={chip} />
        <Freshness asOf={readAt} now={now} />
      </header>
      <p className="lt-text lt-small" role="status" data-testid="phase-line">
        {t(`Phase ${chip === 'unconfirmed' ? 'unconfirmed' : phase}`)}
      </p>
      <p className="lt-heading lt-num">
        {t('Quoted price')}: <span data-testid="quote-price">{`${fmtPrice(quote.quotedPrice, null)} ${quote.quoteAsset}`}</span>
      </p>
      {life === 'expired' ? <Refusal words={roomWords({ code: 'trade.otc_quote_expired' })} size="inline" /> : null}
      {life === 'bound' ? (
        <p className="lt-text lt-small">
          {t('Settle window')}:{' '}
          <span data-testid="settle-by">
            {settleBy === null
              ? t('Settle window unread')
              : t(quote.settleWindowMs == null ? 'Settle window not set' : 'Settle by', { time: settleBy })}
          </span>
        </p>
      ) : null}
      <KeyValue rows={items.map((item) => ({ ...item, value: item.value ?? UNKNOWN }))} />
      <div className="lt-toolbar">
        {CONFIRMS.map(([action, label]) => (
          <Button
            key={action}
            tone={action === 'expire' ? undefined : 'primary'}
            size="sm"
            disabled={!allowed.includes(action) || lockedWhy !== null}
            onClick={() => setConfirming(action)}
          >
            {t(label)}
          </Button>
        ))}
        {life === 'expired' ? (
          <Button tone="primary" size="sm" disabled={lockedWhy !== null} onClick={() => void askAgain()}>
            {t('Ask again')}
          </Button>
        ) : null}
        <Button
          size="sm"
          busy={checking}
          onClick={() => {
            setChecking(true);
            void onCheck(quote.quoteId).finally(() => setChecking(false));
          }}
        >
          {t('Check status')}
        </Button>
      </div>
      {mismatch ? (
        <p role="alert" className="lt-note lt-note-warn">
          {t('Quote mismatch')}
        </p>
      ) : null}
      {lockedWhy ? <p className="lt-hint">{lockedWhy}</p> : null}
      <p className="lt-hint">{t('Buttons note')}</p>
      <ConfirmDialog
        action={confirming}
        quote={quote}
        countdown={countdown}
        expiresText={expiresText}
        sending={writer.busy}
        blockedWhy={confirmBlock}
        onConfirm={() => confirming && void send(confirming)}
        onClose={() => setConfirming(null)}
      />
    </section>
  );
}

interface Row {
  id: string;
  entry: QuoteEntry;
}

const quoteOf = (row: Row) => (row.entry.status === 'ready' ? row.entry.quote : null);

const pairOf = (row: Row) => {
  const quote = quoteOf(row);
  return quote ? `${quote.baseAsset}/${quote.quoteAsset}` : null;
};
const lifeOf = (row: Row) => {
  const quote = quoteOf(row);
  return quote ? lifecycleOf(quote) : null;
};

const SORTING: readonly { id: string; value: (row: Row) => string | null; sortType: SortType }[] = [
  { id: 'id', value: (r) => r.id, sortType: 'text' },
  { id: 'pair', value: pairOf, sortType: 'text' },
  { id: 'qty', value: (r) => quoteOf(r)?.qty ?? null, sortType: 'decimal' },
  { id: 'price', value: (r) => quoteOf(r)?.quotedPrice ?? null, sortType: 'decimal' },
  { id: 'value', value: (r) => quoteOf(r)?.userNotional ?? null, sortType: 'decimal' },
  { id: 'life', value: lifeOf, sortType: 'text' },
];

const shortId = (id: string) => (id.length <= 14 ? id : `${id.slice(0, 6)}…${id.slice(-6)}`);

interface TableProps {
  ids: readonly string[];
  entries: Readonly<Record<string, QuoteEntry>>;
  selected: string | null;
  now: number;
  pendingId: string | null;
  onSelect: (id: string) => void;
  onOpenById: (id: string) => Promise<{ ok: true } | { ok: false; words: Words }>;
  onForget: (id: string) => void;
  onRetry: (id: string) => void;
}

export function QuotesTable({ ids, entries, selected, now, pendingId, onSelect, onOpenById, onForget, onRetry }: TableProps) {
  const { t } = otcCopy.useCopy();
  const { timeZone } = usePreferences();
  const [typed, setTyped] = useState('');
  const [opening, setOpening] = useState(false);
  const [refusal, setRefusal] = useState<Words | null>(null);
  const [sort, setSort] = useState<SortState | null>(null);

  const rows: Row[] = ids.map((id) => ({ id, entry: entries[id] ?? { status: 'loading' } }));

  async function openTyped() {
    const id = typed.trim();
    if (!id) return;
    setOpening(true);
    setRefusal(null);
    const result = await onOpenById(id);
    setOpening(false);
    if (result.ok) {
      setTyped('');
      onSelect(id);
    } else setRefusal(result.words);
  }

  const whenOf = (r: Row) => {
    const quote = quoteOf(r);
    if (!quote) return null;
    const accepted = lifeOf(r) === 'settled' || lifeOf(r) === 'bound';
    return dayTimeOf(accepted ? quote.acceptedAt : quote.expiresAt, timeZone);
  };
  const q = quoteOf;
  const shown = (value: string | null | undefined) => value ?? UNKNOWN;
  const columns: Column<Row>[] = [
    {
      key: 'id',
      label: t('Quote id'),
      ltr: true,
      sortType: 'text',
      cell: (r) => (
        <span className="lt-mono" title={r.id}>
          {shortId(r.id)}
        </span>
      ),
    },
    { key: 'pair', label: t('Pair'), sortType: 'text', cell: (r) => shown(pairOf(r)) },
    { key: 'side', label: t('Side'), cell: (r) => (q(r) ? (q(r)?.side === 'buy' ? t('Buy') : t('Sell')) : '—') },
    { key: 'qty', label: t('Quantity'), align: 'end', sortType: 'decimal', cell: (r) => fmtAmount(q(r)?.qty) },
    { key: 'price', label: t('Quoted price'), align: 'end', sortType: 'decimal', cell: (r) => fmtPrice(q(r)?.quotedPrice, null) },
    { key: 'value', label: t('Value'), align: 'end', sortType: 'decimal', cell: (r) => fmtAmount(q(r)?.userNotional) },
    { key: 'cp', label: t('Counterparty'), cell: (r) => shown(q(r)?.counterparty) },
    { key: 'when', label: t('Expires or settled'), cell: (r) => shown(whenOf(r)) },
    {
      key: 'life',
      label: t('Status'),
      sortType: 'text',
      cell: (r) => {
        const quote = q(r);
        if (!quote) return r.entry.status === 'loading' ? t('Reading') : r.entry.status === 'refused' ? t('Not found') : t('Unreadable');
        return <LifecycleChip lifecycle={chipOf(quote, now, pendingId)} />;
      },
    },
    {
      key: 'actions',
      label: t('Actions'),
      align: 'end',
      cell: (r) => (
        <span className="inline-flex gap-1">
          <Button tone="quiet" size="sm" onClick={() => onSelect(r.id)} aria-label={t('Open quote', { id: shortId(r.id) })}>
            {t('Open')}
          </Button>
          {r.entry.status === 'error' ? (
            <Button tone="quiet" size="sm" onClick={() => onRetry(r.id)}>
              {t('Try again')}
            </Button>
          ) : null}
          {r.entry.status === 'refused' || r.entry.status === 'error' ? (
            <Button tone="quiet" size="sm" onClick={() => onForget(r.id)} aria-label={t('Forget quote', { id: shortId(r.id) })}>
              {t('Forget')}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <div className="lt-stack">
      <Table
        caption={t('Quotes table')}
        dense
        scroll
        columns={columns}
        rows={sortRows(rows, SORTING, sort)}
        rowKey={(r) => r.id}
        busy={rows.length > 0 && rows.every((r) => r.entry.status === 'loading')}
        sort={sort}
        onSort={setSort}
        selected={selected ?? undefined}
        onSelect={onSelect}
        empty={<p className="lt-note p-3">{t('No quotes')}</p>}
      />
      <p className="lt-hint">{t('Quotes table note')}</p>
      <form
        className="lt-field-row"
        onSubmit={(event) => {
          event.preventDefault();
          void openTyped();
        }}
      >
        <Field
          label={t('Open by id')}
          className="min-w-64 flex-1"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <Button type="submit" size="sm" busy={opening} disabled={typed.trim() === ''}>
          {t('Open quote button')}
        </Button>
        {typed.trim() === '' ? <p className="lt-hint basis-full">{t('Open by id hint')}</p> : null}
      </form>
      {refusal ? <Refusal words={refusal} size="inline" /> : null}
    </div>
  );
}
