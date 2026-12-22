import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChooseField, Key, Seg, Skel, StatusWord, TextField } from '@intafaced/ui/app';
import { type Loadable, num, marketName } from '../../../../data';
import { fractionDigits } from '../../../../data/decimal';
import { usePreferences } from '../../../../shared/preferences';
import { uiCopy } from '../../../../shared/ui-copy';
import { dayTime } from '../desk/time';
import { typedDecimal } from '../kit-parts';
import { SheetLine, SheetLines, SheetNotice, SheetState, signInHref } from '../sheet-parts';
import type { ConvertBounds, OtcConvertQuote, RfqFill, RoomApi } from '../rooms/api';
import { compareDecimals } from '../rooms/math';
import { ROOM_INTERVALS, useNow, usePrivateRead, useRoomApi } from '../rooms/read';
import { roomWords, type Words } from '../rooms/refusals';
import { BLOCK_WORDS, useRoomWriter, type RoomWriter } from '../rooms/write';
import { useDeskStatus, usePairs, type PairOption } from '../otc/data';
import { otcCopy } from '../otc/copy';
import { atOf, lifecycleOf, noteSymbol, operationOf, verdictOf } from '../otc/model';
import { convertCopy } from './copy';

type Side = 'buy' | 'sell';
const newNonce = () => `otc-convert-${crypto.randomUUID()}`;

function useConvertBounds(api: RoomApi): Loadable<ConvertBounds> {
  return usePrivateRead<ConvertBounds>('otc-convert-bounds', (signal) => api.otcConvertBounds(signal), ROOM_INTERVALS.deskStatus);
}

export const OTC_DESK_ID = 'cvt-otc';

function OtcRefusal({ words, onRetry }: { words: Words; onRetry?: () => void }) {
  const { t } = convertCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  if (words.verify)
    return (
      <SheetNotice
        role="status"
        testId="failure"
        marks={{ 'data-refusal': 'verify' }}
        title={ui('verifyFirstTitle')}
        keys={
          <Key variant="line" href="/verification">
            {ui('verifyNow')}
          </Key>
        }
      >
        {ui('verifyFirst')}
      </SheetNotice>
    );
  return (
    <SheetState
      kind="refused"
      title={words.title}
      body={words.body}
      action={onRetry ? { label: t('Retry'), onClick: onRetry } : undefined}
    />
  );
}

function OtcWriteNotice({ writer, onCheck, done }: { writer: RoomWriter; onCheck?: (id: string) => void; done?: ReactNode }) {
  const { t } = convertCopy.useCopy();
  const { outcome, note } = writer;
  const pendingId = note.state === 'pending' ? note.pending.id : outcome.kind === 'uncertain' ? outcome.id : null;
  return (
    <div className="app-stack" aria-live="polite">
      {outcome.kind === 'done' && done ? <SheetLine>{done}</SheetLine> : null}
      {outcome.kind === 'refused' ? <OtcRefusal words={outcome.words} /> : null}
      {outcome.kind === 'blocked' ? <SheetNotice role="alert">{BLOCK_WORDS[outcome.reason]}</SheetNotice> : null}
      {outcome.kind === 'uncertain' ? (
        <SheetNotice role="alert">
          {outcome.words.title}. {outcome.words.body}
        </SheetNotice>
      ) : null}
      {note.state === 'unreadable' ? <SheetNotice role="alert">{BLOCK_WORDS.unreadable}</SheetNotice> : null}
      {pendingId ? (
        <SheetNotice
          keys={
            onCheck ? (
              <Key variant="line" onClick={() => onCheck(pendingId)}>
                {t('OTC check status')}
              </Key>
            ) : undefined
          }
        >
          {t('OTC unconfirmed')} <span className="app-mono">{pendingId}</span>. {t('OTC unconfirmed locked')}
        </SheetNotice>
      ) : null}
    </div>
  );
}

export function VisitorOtc() {
  const { t } = convertCopy.useCopy();
  return (
    <section id={OTC_DESK_ID} tabIndex={-1} aria-label={t('OTC title')} className="app-panel tk-otc">
      <div className="app-panel__head">
        <h2 className="app-head">{t('OTC title')}</h2>
      </div>
      <div className="app-panel__tools app-stack">
        <p className="app-label app-t2">{t('OTC visitor lead')}</p>
        <div>
          <Key variant="line" href={`/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`}>
            {t('OTC visitor key')}
          </Key>
        </div>
      </div>
    </section>
  );
}

export function OtcConvert() {
  const { t } = convertCopy.useCopy();
  const { t: deskT } = otcCopy.useCopy();
  const now = useNow(1_000);
  const { timeZone } = usePreferences();
  const api = useRoomApi();
  const writer = useRoomWriter();
  const desk = useDeskStatus(api);
  const pairs = usePairs(api);
  const bounds = useConvertBounds(api);
  const [pair, setPair] = useState('');
  const [side, setSide] = useState<Side>('buy');
  const [qty, setQty] = useState('');
  const [quote, setQuote] = useState<OtcConvertQuote | null>(null);
  const [filled, setFilled] = useState<RfqFill | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [boundId, setBoundId] = useState<string | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const nonce = useRef(newNonce());
  const intent = `${pair}|${side}|${qty}`;
  const lastIntent = useRef(intent);
  if (lastIntent.current !== intent) {
    lastIntent.current = intent;
    nonce.current = newNonce();
  }
  const [quoteIntent, setQuoteIntent] = useState(intent);
  if (quoteIntent !== intent) {
    setQuoteIntent(intent);
    setQuote(null);
    setMismatch(false);
  }

  const listed = desk.status === 'ready' && desk.data.assets?.length ? desk.data.assets : null;
  const options: PairOption[] = useMemo(
    () => (pairs.status === 'ready' ? pairs.data.filter((p) => !listed || listed.includes(p.base)) : []),
    [pairs, listed],
  );
  const chosen = options.find((p) => p.symbol === pair);
  if (options[0] && !chosen) setPair(options[0].symbol);
  const selectOptions = useMemo(() => options.map((p) => ({ value: p.symbol, label: marketName(p.symbol) })), [options]);

  const at = (iso: string | null | undefined) => {
    const ms = atOf(iso);
    return ms === null ? null : dayTime(ms, timeZone);
  };
  const range = bounds.status === 'ready' ? bounds.data.convert : null;
  const locked = writer.note.state !== 'none';
  const deskNote = writer.note.state === 'pending' && operationOf(writer.note.pending.symbol) !== null;
  const shown = writer.note.state === 'pending' && !deskNote ? { ...writer, note: { state: 'none' as const } } : writer;
  const expired = quote ? (atOf(quote.expiresAt) ?? 0) <= now : false;
  const sizeOk = /^\d+(\.\d+)?$/.test(qty) && (compareDecimals(qty, '0') ?? 0) > 0;
  const canAsk = Boolean(chosen) && sizeOk && !locked && !writer.busy;

  async function ask() {
    if (!chosen || !canAsk) return;
    setQuote(null);
    setFilled(null);
    setMismatch(false);
    setCheckNote(null);
    const asked = intent;
    const result = await writer.run({
      kind: 'rfq',
      id: nonce.current,
      symbol: noteSymbol('request', chosen.symbol),
      call: () => api.otcConvertQuote({ flow: 'convert', side, baseAsset: chosen.base, quoteAsset: chosen.quote, qty }),
    });
    if (result.kind !== 'done' || lastIntent.current !== asked) return;
    const q = result.data;
    const matches = q.baseAsset === chosen.base && q.quoteAsset === chosen.quote && q.side === side && compareDecimals(q.qty, qty) === 0;
    setMismatch(!matches);
    if (matches) setQuote(q);
  }

  async function confirm() {
    if (!quote) return;
    setCheckNote(null);
    const pairName = `${quote.baseAsset}/${quote.quoteAsset}`;
    if (boundId !== quote.quoteId) {
      const accepted = await writer.run({
        kind: 'rfq',
        id: quote.quoteId,
        symbol: noteSymbol('accept', pairName),
        call: () => api.rfqAccept(quote.quoteId, quote.quotedPrice),
      });
      if (accepted.kind !== 'done') return;
      setBoundId(quote.quoteId);
    }
    const settled = await writer.run({
      kind: 'rfq',
      id: quote.quoteId,
      symbol: noteSymbol('settle', pairName),
      call: () => api.otcSettle(quote.quoteId),
    });
    if (settled.kind === 'done') {
      setFilled(settled.data);
      setQuote(null);
    }
  }

  async function check(id: string) {
    setCheckNote(null);
    const mine = writer.note.state === 'pending' && writer.note.pending.id === id ? writer.note.pending : null;
    const operation = mine ? operationOf(mine.symbol) : null;
    if (!mine || !operation) return;
    if (operation === 'request') {
      writer.resolve(id);
      setCheckNote(deskT('Check request released'));
      return;
    }
    const read = await api.rfqGet(id);
    if (!read.ok) {
      setCheckNote(deskT('Check could not read', { id }));
      return;
    }
    const life = lifecycleOf(read.data);
    const verdict = verdictOf(operation, life);
    if (verdict === 'unresolved') {
      setCheckNote(deskT('Check unresolved', { id }));
      return;
    }
    writer.resolve(id);
    if (life === 'bound') setBoundId(id);
    if (life === 'settled' || life === 'expired') setQuote((q) => (q?.quoteId === id ? null : q));
    setCheckNote(verdict === 'done' ? deskT('Check done', { id }) : deskT('Check not done', { id }));
  }

  const settleWords = (q: OtcConvertQuote) =>
    q.settleWindowMs == null
      ? t('OTC settles by expiry', { time: at(q.expiresAt) ?? '—' })
      : t('OTC settles within', { seconds: String(Math.round(q.settleWindowMs / 1000)) });

  if (!writer.signedIn)
    return (
      <section id={OTC_DESK_ID} tabIndex={-1} aria-label={t('OTC title')} className="app-panel">
        <div className="app-panel__head">
          <h2 className="app-head">{t('OTC title')}</h2>
        </div>
        <SheetState kind="empty" title={t('OTC sign in')} body={t('OTC lead')} action={{ label: t('Sign in'), href: signInHref() }} />
      </section>
    );

  return (
    <section id={OTC_DESK_ID} tabIndex={-1} aria-label={t('OTC title')} className="app-panel tk-otc">
      <div className="app-panel__head">
        <h2 className="app-head">{t('OTC title')}</h2>
      </div>
      <div className="app-panel__tools app-stack">
        <p className="app-label app-t2">{t('OTC lead')}</p>
        <p data-testid="convert-otc-range" className="app-label app-t2">
          {t('OTC range')}{' '}
          {bounds.status === 'ready' && range ? (
            <span className="app-num">
              {t('OTC range value', { min: num.exact(range.minQty), max: num.exact(range.maxQty), asset: chosen?.base ?? '' })}
            </span>
          ) : null}
          {bounds.status === 'error' || bounds.status === 'empty' ? <span>{t('OTC range unread')}</span> : null}
          {bounds.status === 'ready' && !range ? (
            <>
              <StatusWord tone="waiting">{t('Not set')}</StatusWord> <span>{t('OTC range not set')}</span>
            </>
          ) : null}
        </p>
        {bounds.status === 'loading' ? <Skel rows={1} /> : null}
        {bounds.status === 'refused' ? <OtcRefusal words={roomWords({ code: bounds.code })} /> : null}
        {bounds.status === 'ready' && !range ? <SheetLine testId="convert-otc-closed">{t('OTC closed')}</SheetLine> : null}
        {pairs.status === 'loading' ? <Skel rows={1} /> : null}
        {pairs.status === 'refused' ? <OtcRefusal words={roomWords({ code: pairs.code })} /> : null}
        {pairs.status !== 'loading' && pairs.status !== 'refused' && options.length === 0 ? (
          <SheetLine>{t('OTC no pairs')}</SheetLine>
        ) : null}
        {options.length > 0 ? (
          <div className="app-stack">
            <ChooseField label={t('OTC pair')} options={selectOptions} value={pair} onChange={(v) => setPair(v)} />
            <Seg
              label={t('OTC side')}
              chosen={side}
              onChoose={(v) => setSide(v === 'sell' ? 'sell' : 'buy')}
              options={[
                { id: 'buy', label: t('OTC buy') },
                { id: 'sell', label: t('OTC sell') },
              ]}
            />
            <TextField
              label={chosen ? `${t('OTC quantity')} (${chosen.base})` : t('OTC quantity')}
              name={t('OTC quantity')}
              hint={chosen ? t('OTC quantity hint', { asset: chosen.base }) : undefined}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={qty}
              onChange={(event) => {
                const next = typedDecimal(event.target.value, fractionDigits(chosen?.lot) ?? 8);
                if (next !== null) setQty(next);
              }}
            />
            <Key
              variant="line"
              disabled={!canAsk || (writer.busy && !quote)}
              aria-busy={(writer.busy && !quote) || undefined}
              onClick={() => void ask()}
            >
              {t('OTC ask')}
            </Key>
          </div>
        ) : null}
        {mismatch ? <SheetNotice role="alert">{t('OTC mismatch')}</SheetNotice> : null}
        {quote ? (
          <div data-testid="convert-otc-price" className="app-stack">
            <p className="app-label app-num">
              {t('OTC price')}:{' '}
              <span data-testid="convert-otc-quoted">
                {t('OTC price value', { price: num.exactPrice(quote.quotedPrice), asset: quote.quoteAsset })}
              </span>
            </p>
            <SheetLine testId="convert-otc-settles">{settleWords(quote)}</SheetLine>
            <div className="app-box">
              <SheetLines
                label={t('OTC price')}
                lines={[
                  { label: t('OTC quantity'), value: `${num.exact(quote.qty)} ${quote.baseAsset}` },
                  {
                    label: quote.side === 'buy' ? t('OTC you pay') : t('OTC you receive'),
                    value: `${num.exact(quote.userNotional)} ${quote.quoteAsset}`,
                    note: <> {t('OTC spread included', { bps: String(quote.spreadBps) })}</>,
                  },
                  { label: t('OTC firm until'), value: at(quote.expiresAt) ?? '—' },
                  {
                    label: t('OTC quote id'),
                    value: (
                      <span className="app-mono" dir="ltr">
                        {quote.quoteId}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
            {expired ? <SheetNotice role="alert">{t('OTC expired')}</SheetNotice> : null}
            <Key
              variant="grey"
              disabled={locked || writer.busy || expired}
              aria-busy={writer.busy || undefined}
              onClick={() => void confirm()}
            >
              {t('OTC confirm')}
            </Key>
          </div>
        ) : null}
        {checkNote ? <SheetLine role="status">{checkNote}</SheetLine> : null}
        <OtcWriteNotice
          writer={shown}
          onCheck={(id) => void check(id)}
          done={
            filled ? (
              <span data-testid="convert-otc-done">
                {t('OTC done', {
                  qty: num.exact(filled.qty),
                  base: filled.baseAsset,
                  notional: num.exact(filled.fillNotional),
                  quote: filled.quoteAsset,
                  price: num.exactPrice(filled.fillPrice),
                })}
              </span>
            ) : undefined
          }
        />
      </div>
    </section>
  );
}
