import { useId, useMemo, useRef, useState } from 'react';
import { StateBlock, Button, Checkbox, Segmented, Tag } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue, ListSelect, Skeleton, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../../app/screen-types';
import { fractionDigits } from '../../../../data/decimal';
import type { DeskStatus, OtcMakers, RfqBoard as Board, RfqQuote, RoomApi } from '../rooms/api';
import { useRoomApi, useNow, asOfOf } from '../rooms/read';
import { roomWords } from '../rooms/refusals';
import { RoomFrame } from '../rooms/RoomFrame';
import { Freshness, Refusal, WriteNotice } from '../rooms/RoomNotices';
import { useRoomWriter, type RoomWriter } from '../rooms/write';
import { fmtAmount, fmtPrice, useSession, type Loadable } from '../rooms/ui';
import { otcCopy } from './copy';
import { useDeskStatus, useOtcMakers, usePairs, useQuoteBook, useRfqBoard, type PairOption } from './data';
import { DeskStatusStrip } from './DeskStatusStrip';
import {
  buildCsv,
  CSV_COLUMNS,
  csvFileName,
  lifecycleOf,
  noteSymbol,
  operationOf,
  requestBlock,
  sameAsk,
  verdictOf,
  type ReadQuote,
  type RequestBlock,
  type Side,
} from './model';
import { QuoteCard, QuotesTable } from './QuoteCard';

const BLOCK_KEY = {
  'signed-out': 'Block signed out',
  'desk-loading': 'Block desk loading',
  'desk-unreadable': 'Block desk unreadable',
  'desk-closed': 'Block desk closed',
  'no-pair': 'Block no pair',
  'bad-size': 'Block bad size',
  'off-lot': 'Block off lot',
  locked: 'Block locked',
  busy: 'Block busy',
} as const satisfies Record<RequestBlock, string>;

const newNonce = () => `otc-req-${crypto.randomUUID()}`;

interface RequestProps {
  api: RoomApi;
  writer: RoomWriter;
  desk: Loadable<DeskStatus>;
  pairs: Loadable<PairOption[]>;
  makers: Loadable<OtcMakers>;
  picked: string[];
  onPick: (picked: string[]) => void;
  onQuote: (quote: RfqQuote, providers: string[]) => void;
}

function RequestForm({ api, writer, desk, pairs, makers, picked, onPick, onQuote }: RequestProps) {
  const { t } = otcCopy.useCopy();
  const [pair, setPair] = useState('');
  const [side, setSide] = useState<Side>('buy');
  const [qty, setQty] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const nonce = useRef(newNonce());
  const intent = `${pair}|${side}|${qty}|${picked.join(',')}`;
  const lastIntent = useRef(intent);
  if (lastIntent.current !== intent) {
    lastIntent.current = intent;
    nonce.current = newNonce();
  }

  const options = pairs.status === 'ready' ? pairs.data : [];
  const chosen = options.find((p) => p.symbol === pair);
  if (!pair && options[0]) setPair(options[0].symbol);
  const items = useMemo(() => options.map((p) => ({ value: p.symbol, label: p.symbol })), [options]);
  const pairLabel = useId();

  const block = requestBlock({
    signedIn: writer.signedIn,
    desk: desk.status === 'loading' ? 'loading' : desk.status !== 'ready' ? 'unreadable' : desk.data.published ? 'open' : 'closed',
    pair,
    qty,
    lot: chosen?.lot ?? null,
    locked: writer.note.state !== 'none',
    busy: writer.busy,
  });

  async function submit() {
    if (block !== null || !chosen) return;
    setMismatch(false);
    const asked = picked;
    const result = await writer.run({
      kind: 'rfq',
      id: nonce.current,
      symbol: noteSymbol('request', chosen.symbol),
      call: () => api.rfqQuote({ side, baseAsset: chosen.base, quoteAsset: chosen.quote, qty, makerIds: asked }),
    });
    if (result.kind !== 'done') return;
    const matches = sameAsk(result.data, chosen.base, chosen.quote, side, qty);
    setMismatch(!matches);
    if (matches) onQuote(result.data, asked);
  }

  return (
    <section aria-label={t('Request a price')} className="lt-panel">
      <h2 className="lt-panel-title">{t('Request a price')}</h2>
      {pairs.status === 'loading' ? <Skeleton shape="form" count={1} /> : null}
      {pairs.status === 'refused' ? <Refusal words={roomWords({ code: pairs.code })} size="inline" /> : null}
      {pairs.status === 'error' ? (
        <Button size="sm" onClick={pairs.retry}>
          {t('Pairs unreadable retry')}
        </Button>
      ) : null}
      {pairs.status === 'empty' || (pairs.status === 'ready' && options.length === 0) ? <p className="lt-hint">{t('No pairs')}</p> : null}
      {options.length > 0 ? (
        <>
          <div className="lt-field">
            <span id={pairLabel}>{t('Pair')}</span>
            <ListSelect labelledBy={pairLabel} options={items} value={pair} onChange={setPair} />
          </div>
          <Segmented
            label={t('Side')}
            value={side}
            onChange={(v) => setSide(v === 'sell' ? 'sell' : 'buy')}
            options={[
              { value: 'buy', label: t('Buy') },
              { value: 'sell', label: t('Sell') },
            ]}
          />
          <DecimalInput
            label={t('Quantity')}
            hint={chosen ? t('Quantity hint', { asset: chosen.base }) : undefined}
            value={qty}
            onValueChange={setQty}
            precision={fractionDigits(chosen?.lot) ?? 8}
            unit={chosen?.base}
            placeholder="0"
          />
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="lt-small">{t('Providers')}</legend>
            {makers.status === 'loading' ? <Skeleton shape="text" count={2} /> : null}
            {makers.status === 'refused' ? <Refusal words={roomWords({ code: makers.code })} size="inline" /> : null}
            {makers.status === 'error' ? (
              <Button size="sm" onClick={makers.retry}>
                {t('Providers unreadable retry')}
              </Button>
            ) : null}
            {makers.status === 'ready' && !makers.data.published ? <p className="lt-hint">{t('No providers set')}</p> : null}
            {makers.status === 'ready' && makers.data.published ? (
              <>
                {makers.data.makers.map((m) => (
                  <Checkbox
                    key={m.id}
                    checked={picked.includes(m.id)}
                    onCheckedChange={(on) => onPick(on ? [...new Set([...picked, m.id])] : picked.filter((id) => id !== m.id))}
                  >
                    {m.name}
                  </Checkbox>
                ))}
                {makers.data.selectCap != null ? (
                  <p className="lt-hint">{t('Providers hint', { cap: String(makers.data.selectCap) })}</p>
                ) : null}
              </>
            ) : null}
          </fieldset>
          <p className="lt-hint">{t('Desk names the price')}</p>
          <Button tone="primary" busy={writer.busy} disabled={block !== null} onClick={() => void submit()}>
            {t('Request price')}
          </Button>
          {block !== null ? (
            <p className="lt-hint" data-testid="request-block">
              {t(BLOCK_KEY[block])}
            </p>
          ) : null}
        </>
      ) : null}
      {mismatch ? (
        <p role="alert" className="lt-note lt-note-warn">
          {t('Quote mismatch')}
        </p>
      ) : null}
    </section>
  );
}

function RfqBoard({ board, makers }: { board: Loadable<Board>; makers: Loadable<OtcMakers> }) {
  const { t } = otcCopy.useCopy();
  const names = new Map(makers.status === 'ready' ? makers.data.makers.map((m) => [m.id, m.name] as const) : []);
  const providerOf = (id: string | null) => (id === null ? t('Board house') : (names.get(id) ?? t('Board unknown provider')));

  return (
    <section aria-label={t('Your requests')} className="lt-panel">
      <h2 className="lt-panel-title">{t('Your requests')}</h2>
      <p className="lt-hint">{t('Board lead')}</p>
      {board.status === 'loading' ? (
        <div role="status" aria-label={t('Board loading')}>
          <Skeleton shape="rows" count={3} />
        </div>
      ) : null}
      {board.status === 'refused' ? <Refusal words={roomWords({ code: board.code })} size="inline" /> : null}
      {board.status === 'error' ? (
        <div className="lt-note flex items-center gap-3">
          {t('Board unreadable')}
          <Button size="sm" onClick={board.retry}>
            {t('Try again')}
          </Button>
        </div>
      ) : null}
      {board.status === 'ready'
        ? board.data.groups.map((group) => (
            <div key={group.status} data-testid="board-group" data-status={group.status} className="lt-stack">
              <h3 className="lt-text lt-small lt-strong">
                {t('Board group', { label: t(`Board ${group.status}`), count: String(group.count) })}
              </h3>
              {group.requests.length === 0 ? <p className="lt-hint">{t('Board group empty')}</p> : null}
              <ul className="lt-list">
                {group.requests.map((request) => (
                  <li key={request.rfqId} data-testid="board-request" data-rfq-id={request.rfqId} className="lt-stack">
                    <span className="lt-small">
                      {t('Board request', {
                        side: request.side === 'buy' ? t('Board buy') : t('Board sell'),
                        qty: fmtAmount(request.qty),
                        base: request.baseAsset,
                        quote: request.quoteAsset,
                      })}
                    </span>
                    <ol className="m-0 flex list-none flex-col gap-1 p-0">
                      {request.quotes.map((quote) => (
                        <li
                          key={quote.quoteId}
                          data-testid="board-quote"
                          data-quote-id={quote.quoteId}
                          data-rank={quote.rank}
                          data-maker-id={quote.makerId ?? ''}
                          className="lt-small lt-num flex flex-wrap items-center gap-2"
                        >
                          <span data-testid="board-quote-line">
                            {t('Board quote', {
                              provider: providerOf(quote.makerId),
                              price: fmtPrice(quote.quotedPrice, null),
                              asset: request.quoteAsset,
                            })}
                          </span>
                          {quote.best ? <Tag tone="accent">{t('Board best')}</Tag> : null}
                          {quote.test ? <Tag tone="warn">{t('Board test')}</Tag> : null}
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ul>
            </div>
          ))
        : null}
      {board.status === 'ready' && board.data.more ? <p className="lt-hint">{t('Board more')}</p> : null}
    </section>
  );
}

function download(now: number, read: readonly ReadQuote[]) {
  const url = URL.createObjectURL(new Blob([buildCsv(read)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = csvFileName(now);
  link.click();
  URL.revokeObjectURL(url);
}

function ExportTab({ read, now }: { read: readonly ReadQuote[]; now: number }) {
  const { t } = otcCopy.useCopy();
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <p className="lt-text lt-small">{t('Export label')}</p>
      <p className="lt-hint">{t('Export columns', { columns: CSV_COLUMNS.join(', ') })}</p>
      <div className="lt-toolbar">
        <Button size="sm" disabled={read.length === 0} onClick={() => download(now, read)}>
          {t('Download CSV')}
        </Button>
        <span className="lt-hint">{read.length === 0 ? t('Export none') : t('Export count', { count: read.length })}</span>
      </div>
    </div>
  );
}

const REFUSALS = [
  { title: 'Allocation', code: 'trade.rfq_allocation_refused' },
  { title: 'Give-up', code: 'trade.rfq_give_up_refused' },
] as const;

function AllocationTab() {
  const { t } = otcCopy.useCopy();
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="lt-hint">{t('Allocation intro')}</p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {REFUSALS.map(({ title, code }) => {
          const words = roomWords({ code });
          return (
            <li key={code} className="lt-panel">
              <h3 className="lt-text lt-small lt-strong">{t(title)}</h3>
              <p className="lt-text lt-small">{words.title}</p>
              <p className="lt-hint">{words.body}</p>
              <p className="lt-label">
                {t('Allocation code')} <span className="lt-mono">{words.code}</span>
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RulesTab({ routed }: { routed: boolean }) {
  const { t } = otcCopy.useCopy();
  const rules = ['Rule fee', 'Rule firm', 'Rule last look', 'Rule settle', 'Rule whole', 'Rule expire'] as const;
  return (
    <div className="max-w-2xl">
      <KeyValue
        rows={[
          { label: t('Rule principal'), value: routed ? t('Rule principal routed') : t('Rule principal only') },
          ...rules.map((rule) => ({ label: t(rule), value: t(`${rule} body`) })),
        ]}
      />
    </div>
  );
}

const TABS = ['quotes', 'export', 'allocation', 'rules'] as const;
type Tab = (typeof TABS)[number];

function linkedQuoteId({ params, search }: ScreenProps): string | null {
  const id = params.quoteId ?? new URLSearchParams(search).get('quoteId');
  return id?.trim() ? id.trim() : null;
}

function Room({ linkedId }: { linkedId: string | null }) {
  const { t } = otcCopy.useCopy();
  const { userId } = useSession();
  const api = useRoomApi();
  const writer = useRoomWriter();
  const now = useNow(1000);
  const desk = useDeskStatus(api);
  const pairs = usePairs(api);
  const makers = useOtcMakers(api);
  const board = useRfqBoard(api);
  const [providers, setProviders] = useState<string[]>([]);
  const [askedBy, setAskedBy] = useState<Readonly<Record<string, string[]>>>({});
  const listed = makers.status === 'ready' ? makers.data.makers.map((m) => m.id).join('\n') : null;
  const [listedSeen, setListedSeen] = useState(listed);
  if (listedSeen !== listed) {
    setListedSeen(listed);
    if (listed !== null) {
      const ids = listed.split('\n');
      setProviders((pick) => (pick.every((id) => ids.includes(id)) ? pick : pick.filter((id) => ids.includes(id))));
    }
  }
  const [selected, setSelected] = useState<string | null>(linkedId);
  const [tab, setTab] = useState<Tab>('quotes');
  const tabsId = useId();
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [kept, setKept] = useState(true);
  const book = useQuoteBook(api, userId, linkedId, selected);

  async function check(id: string) {
    setCheckNote(null);
    const note = writer.note.state === 'pending' ? writer.note.pending : null;
    const mine = note?.id === id ? note : null;
    if (mine && operationOf(mine.symbol) === 'request') {
      writer.resolve(id);
      return setCheckNote(t('Check request released'));
    }
    const result = await book.load(id);
    if (!mine) return;
    if (!result.ok) return setCheckNote(t('Check could not read', { id }));
    const operation = operationOf(mine.symbol);
    const verdict = operation ? verdictOf(operation, lifecycleOf(result.data)) : 'unresolved';
    if (verdict !== 'unresolved') writer.resolve(id);
    setCheckNote(t(verdict === 'done' ? 'Check done' : verdict === 'not-done' ? 'Check not done' : 'Check unresolved', { id }));
  }

  const entry = selected ? book.entries[selected] : undefined;
  const routed = desk.status === 'ready' && desk.data.makerRouting?.published === true;

  return (
    <RoomFrame
      title={t('Quote desk')}
      description={t('Quote desk description')}
      meta={<Freshness asOf={asOfOf(desk)} refused={desk.status === 'refused'} now={now} />}
    >
      <div className="lt-stack">
        <DeskStatusStrip desk={desk} />
        <WriteNotice writer={writer} onCheck={(id) => void check(id)} />
        {checkNote ? (
          <p role="status" className="lt-text lt-small">
            {checkNote}
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
          <RequestForm
            api={api}
            writer={writer}
            desk={desk}
            pairs={pairs}
            makers={makers}
            picked={providers}
            onPick={setProviders}
            onQuote={(quote, asked) => {
              setAskedBy((all) => ({ ...all, [quote.quoteId]: asked }));
              setKept(book.adopt(quote));
              setSelected(quote.quoteId);
              setTab('quotes');
            }}
          />
          <div className="lt-stack min-w-0">
            <Tabs
              id={tabsId}
              value={tab}
              onChange={(v) => setTab(v as Tab)}
              items={TABS.map((value) => ({ value, label: t(`Tab ${value}`) }))}
            />
            <TabPanel id={tabsId} value="quotes" current={tab} className="lt-stack">
              {kept ? null : (
                <p role="alert" className="lt-note lt-note-warn">
                  {t('Not remembered')}
                </p>
              )}
              <QuotesTable
                ids={book.ids}
                entries={book.entries}
                selected={selected}
                now={now}
                pendingId={writer.note.state === 'pending' ? writer.note.pending.id : null}
                onSelect={setSelected}
                onOpenById={book.open}
                onForget={(id) => {
                  book.forget(id);
                  if (selected === id) setSelected(null);
                }}
                onRetry={(id) => void book.load(id)}
              />
              {entry?.status === 'loading' ? <Skeleton shape="keys" count={8} /> : null}
              {entry?.status === 'refused' ? <Refusal words={entry.words} /> : null}
              {entry?.status === 'error' ? (
                <div className="lt-stack">
                  <StateBlock
                    kind="error"
                    title={t('Quote unreadable title')}
                    retryLabel={t('Try again')}
                    onRetry={() => {
                      if (selected) void book.load(selected);
                    }}
                  />
                  <p className="lt-hint">{t('Quote unreadable reason')}</p>
                </div>
              ) : null}
              {entry?.status === 'ready' ? (
                <QuoteCard
                  api={api}
                  writer={writer}
                  quote={entry.quote}
                  readAt={entry.readAt}
                  now={now}
                  providers={askedBy[entry.quote.quoteId] ?? providers}
                  onCheck={check}
                  onQuote={(quote, options) => {
                    const asked = options?.asked;
                    if (asked) setAskedBy((all) => ({ ...all, [quote.quoteId]: asked }));
                    const kept = book.adopt(quote);
                    if (options?.select) {
                      setKept(kept);
                      setSelected(quote.quoteId);
                    }
                  }}
                />
              ) : null}
            </TabPanel>
            <TabPanel id={tabsId} value="export" current={tab}>
              <ExportTab read={book.read} now={now} />
            </TabPanel>
            <TabPanel id={tabsId} value="allocation" current={tab}>
              <AllocationTab />
            </TabPanel>
            <TabPanel id={tabsId} value="rules" current={tab}>
              <RulesTab routed={routed} />
            </TabPanel>
          </div>
        </div>
        <RfqBoard board={board} makers={makers} />
      </div>
    </RoomFrame>
  );
}

export default function Screen(props: ScreenProps) {
  const { t } = otcCopy.useCopy();
  const { userId } = useSession();
  if (!userId)
    return (
      <RoomFrame title={t('Quote desk')} description={t('Quote desk description')}>
        <StateBlock
          kind="refused"
          title={t('Sign in title')}
          body={t('Sign in reason')}
          action={{ label: t('Log in'), href: `/login?redirect=${encodeURIComponent(`${props.path}${props.search}`)}` }}
        />
      </RoomFrame>
    );
  return <Room linkedId={linkedQuoteId(props)} />;
}
