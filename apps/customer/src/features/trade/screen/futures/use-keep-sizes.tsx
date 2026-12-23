import { useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { fmtPrice, UNKNOWN } from '../../../../data';
import { dec } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { useTimeout, useWhenSet } from '../../../../shared/outside';
import type { VenueFill, VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { useSendReview } from '../../venue/use-send-review';
import type { RunAction } from '../../venue/VenueKit';
import { keysBlocked } from '../perps/desk-keys';
import { useAccountSummary } from '../perps/account-summary';
import { useSummit } from '../summit/summit-context';
import { useAtMarks } from './at-mark';
import { useBalance } from './desk-view';
import { accountLeverage, closesNow, readKeep, type KeptSize } from './keep-size';
import { keepSizeCopy } from './keep-size-copy';
import { feeBasis, netAt } from './exit-figures';
import { KeepSizesReview } from './KeepSizesReview';
import { unitOf } from './position-table';
import { signedText } from './signed';
import { useKeepSend, type KeepAsk, type KeepLeg, type KeepReview, type KeepSaid } from './use-keep-send';

const ROW = 'tbody tr[data-symbol]';
const GOOD_NEWS_MS = 6_000;
const NO_POSITIONS: readonly VenuePosition[] = [];
const NOTHING: readonly KeptSize[] = [];

/** Shrinks positions from their own rows by keyboard: the size to keep is typed in the size cell, and one review sends them all. */
export function useKeepSizes({
  owner,
  positions,
  fills,
  perps,
  run,
  status,
  onDone,
  headAt,
  table,
}: {
  owner: string;
  positions: readonly VenuePosition[] | null;
  fills: readonly VenueFill[] | null;
  perps: readonly VenueMarket[];
  run: RunAction;
  status: VenueUp;
  onDone: () => void;
  headAt: HTMLElement | null;
  table: RefObject<HTMLElement | null>;
}) {
  const { t } = keepSizeCopy.useCopy();
  const shown = useBalance();
  const onDesk = useAppProduct() === 'desktop' && useSummit();
  const [typed, setTyped] = useState(NOTHING);
  const [editing, setEditing] = useState<string | null>(null);
  const [said, setSaid] = useState<readonly KeepSaid[]>([]);

  const marketOf = (symbol: string) => perps.find((one) => one.symbol === symbol) ?? null;
  const nameOf = (symbol: string) => deskName(marketOf(symbol)?.baseAsset ?? symbol);
  const positionOf = (symbol: string) => positions?.find((one) => one.symbol === symbol && (dec(one.size) ?? 0n) > 0n) ?? null;
  const readOf = (one: KeptSize) => readKeep(one, marketOf(one.symbol)?.lotSize ?? null);
  /** Nothing typed, or the size that is held: nothing to send, and nothing to say about it. */
  const isChange = (one: KeptSize) => {
    const now = readOf(one);
    return one.typed.trim() !== '' && !(now.ok && dec(now.keep) === dec(one.of));
  };
  const changes = typed.filter(isChange);
  const changeOf = (symbol: string) => changes.find((one) => one.symbol === symbol) ?? null;
  const asks = changes.flatMap((one): KeepAsk[] => {
    const now = readOf(one);
    return now.ok ? [{ symbol: one.symbol, side: one.side, keep: now.keep }] : [];
  });
  const bad = changes.find((one) => !readOf(one).ok) ?? null;

  const door = useKeepSend({ owner, perps, run, status, onDone });
  const review = useSendReview<readonly KeepAsk[], KeepReview>({
    scope: `keep-sizes:${owner}`,
    read: door.read,
    check: door.check,
    send: async (reviewed) => {
      const answers = await door.send(reviewed);
      setSaid(answers);
      const left = new Set(answers.filter((one) => !one.again).map((one) => one.symbol));
      setTyped((now) => now.filter((one) => !left.has(one.symbol)));
    },
    noAnswer: t('Unread'),
  });
  const busy = review.stage !== 'idle' || review.shown !== null;

  const why = busy || positions === null ? null : typed.map(dropOf).find((one) => one !== null);
  useWhenSet(why?.text ?? null, () => {
    if (!why) return;
    forget(why.symbol);
    setSaid([why]);
  });
  function dropOf(one: KeptSize): KeepSaid | null {
    const { symbol } = one;
    const now = positions?.find((held) => held.symbol === symbol && (dec(held.size) ?? 0n) > 0n);
    const keeps = readOf(one);
    const gone = !now ? 'Gone' : now.side !== one.side ? 'Flipped' : null;
    const word = gone ?? (now && keeps.ok && dec(now.size) !== dec(one.of) && closesNow(now, keeps.keep) === null ? 'Smaller' : null);
    return word && { symbol, good: false, again: false, text: t(word, { symbol: nameOf(symbol) }) };
  }

  const all = useAtMarks(changes.length > 0 && positions ? positions : NO_POSITIONS);
  const equity = useAccountSummary(changes.length > 0 ? owner : null).data?.value.equity ?? null;
  /** The account value read here is the main account's. A market with a margin account of its own isn't in it. */
  const oneAccount = unitOf(all, perps) !== null && !all.some((one) => marketOf(one.symbol)?.marginAccount?.known);
  const keepIn = (one: VenuePosition) => asks.find((ask) => ask.symbol === one.symbol)?.keep ?? one.size;
  const leverage = oneAccount ? { from: accountLeverage(all, equity), to: accountLeverage(all, equity, keepIn) } : { from: null, to: null };
  const leverageWords = leverage.from && leverage.to ? t('Leverage from to', { from: leverage.from, to: leverage.to }) : null;

  const rowOf = (symbol: string) => table.current?.querySelector<HTMLElement>(`${ROW}[data-symbol="${CSS.escape(symbol)}"]`);
  const forget = (symbol: string) => setTyped((now) => now.filter((one) => one.symbol !== symbol));
  const clear = () => setSaid([]);
  useTimeout(clear, said.length > 0 && said.every((one) => one.good) ? GOOD_NEWS_MS : null, said);

  /** A closed position takes its row along, and the focus with it: the keyboard goes on in the table. */
  const closed = busy || positions === null ? undefined : said.find((one) => !positionOf(one.symbol));
  useWhenSet(closed ?? null, () => {
    if (document.activeElement === document.body) table.current?.querySelector<HTMLElement>(ROW)?.focus();
  });

  const type = (symbol: string, text: string) => {
    const held = positionOf(symbol);
    if (!held) return;
    if (review.problem) review.close();
    setTyped((now) => [...now.filter((one) => one.symbol !== symbol), { symbol, side: held.side, of: held.size, typed: text }]);
  };
  function edit(symbol: string, first: string | null) {
    if (busy || !positionOf(symbol)) return;
    clear();
    if (!marketOf(symbol)) return setSaid([{ symbol, good: false, again: false, text: t('Not listed', { symbol: nameOf(symbol) }) }]);
    if (first !== null) type(symbol, first);
    setEditing(symbol);
  }
  function leave(symbol: string) {
    setEditing((now) => (now === symbol ? null : now));
    setTyped((now) => now.filter((one) => one.symbol !== symbol || isChange(one)));
  }
  function undo(symbol: string) {
    review.close();
    rowOf(symbol)?.focus();
    setEditing(null);
    forget(symbol);
  }
  function ask() {
    if (busy || bad || asks.length === 0) return;
    void review.open(asks);
  }

  function onFieldKey(event: KeyboardEvent<HTMLInputElement>, symbol: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...(table.current?.querySelectorAll<HTMLElement>(ROW) ?? [])].map((one) => one.dataset.symbol!);
    const next = event.key === 'Tab' ? rows[rows.indexOf(symbol) + (event.shiftKey ? -1 : 1)] : undefined;
    if (event.key === 'Enter') {
      if (!event.repeat && !bad) {
        rowOf(symbol)?.focus();
        ask();
      }
    } else if (event.key === 'Escape') undo(symbol);
    else if (next !== undefined) {
      leave(symbol);
      edit(next, null);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
    if (!onDesk || event.isDefaultPrevented() || !(event.target instanceof HTMLElement)) return;
    const row = event.target.closest<HTMLElement>(ROW);
    if (!row || event.target !== row || event.altKey || keysBlocked(event.nativeEvent, document)) return;
    const symbol = row.dataset.symbol!;
    const starts = /^[\d.]$/.test(event.key) && row.matches(':focus-visible, [data-selected]');
    if (event.code === 'Escape' && said.length > 0) clear();
    const act = starts
      ? () => edit(symbol, event.key)
      : changeOf(symbol) && !event.shiftKey
        ? { Enter: ask, NumpadEnter: ask, Escape: () => undo(symbol) }[event.code]
        : undefined;
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) act();
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!onDesk || !(event.target instanceof Element) || event.target.closest('input, label')) return;
    const symbol = event.target.closest('td[data-cell="size"]')?.closest<HTMLElement>(ROW)?.dataset.symbol;
    if (!symbol || busy) return;
    event.stopPropagation();
    edit(symbol, null);
  }

  function cell({ symbol, size }: VenuePosition): ReactNode {
    if (!onDesk) return shown(size);
    const change = changeOf(symbol);
    const now = change && readOf(change);
    const tip = { title: t('Tip', { symbol: nameOf(symbol) }), 'data-tip-keys': '0–9' };
    if (editing === symbol) {
      const text = typed.find((one) => one.symbol === symbol)?.typed;
      return (
        <span className="pd-size-edit">
          <span aria-hidden="true">{shown(size)}</span>
          <TextField
            label={t('Field', { symbol: nameOf(symbol) })}
            autoFocus
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={(now && !now.ok) || undefined}
            value={text ?? size}
            onChange={(next) => type(symbol, next)}
            onFocus={({ target }) => (text === undefined ? target.select() : target.setSelectionRange(text.length, text.length))}
            onKeyDown={(event) => onFieldKey(event, symbol)}
            onBlur={() => leave(symbol)}
          />
        </span>
      );
    }
    if (!change || !now) return <span {...tip}>{shown(size)}</span>;
    return (
      <span
        className="pd-stop-to pd-size-to"
        data-testid="keep-size"
        data-keep={now.ok ? now.keep : undefined}
        data-bad={now.ok ? undefined : ''}
        {...tip}
      >
        {now.ok ? shown(displayAmount(now.keep)) : change.typed}
      </span>
    );
  }

  function keysCell(position: VenuePosition): ReactNode {
    const change = changeOf(position.symbol);
    if (!change) return null;
    const now = readOf(change);
    const closes = now.ok ? closesNow(position, now.keep) : null;
    const symbol = nameOf(position.symbol);
    return (
      <span className="pd-stop-keys">
        {now.ok ? (
          <span className="lt-num" data-testid="keep-size-closes" data-closes={closes ?? ''}>
            {closes === null ? UNKNOWN : `−${shown(displayAmount(closes))} ${symbol}`}
          </span>
        ) : (
          <span className="pd-stop-none">{t('Range', { size: shown(displayAmount(change.of)) })}</span>
        )}
        <Button
          tone="secondary"
          busy={busy}
          disabled={bad !== null}
          aria-label={t('Review of', { count: changes.length })}
          aria-keyshortcuts="Enter"
          onClick={ask}
        >
          {t('Review key')}
        </Button>
        <Button tone="secondary" disabled={busy} aria-label={t('Undo of', { symbol })} onClick={() => undo(position.symbol)}>
          {t('Undo key')}
        </Button>
      </span>
    );
  }

  function headOf(): ReactNode {
    const [first] = asks;
    const badSize = bad && readOf(bad);
    const key = (name: string, does: string) => (
      <span>
        <b>{name}</b> {does}
      </span>
    );
    const words = first && {
      symbol: nameOf(first.symbol),
      keep: shown(displayAmount(first.keep)),
      of: shown(displayAmount(positionOf(first.symbol)?.size ?? '0')),
    };
    return (
      <p className="pd-tabs-sum pd-stop-said" data-testid="keep-size-head">
        {bad && badSize && !badSize.ok ? (
          <span className="pd-stop-none" role="alert">
            {t(`Bad ${badSize.why}`, { symbol: nameOf(bad.symbol), size: shown(displayAmount(bad.of)) })}
          </span>
        ) : (
          <>
            {words ? (
              <b>
                {asks.length > 1
                  ? t('Keep many', { count: String(asks.length) })
                  : t(dec(first.keep) === 0n ? 'Close head' : 'Keep head', words)}
              </b>
            ) : null}
            <span data-testid="keep-size-leverage">
              {leverageWords ? (
                <>
                  {t('Leverage')} <b className="lt-num">{leverageWords}</b>
                </>
              ) : (
                t(oneAccount ? 'Leverage unread' : 'Leverage apart')
              )}
            </span>
            {review.stage === 'sending' ? (
              <span role="status">{t('Sending')}</span>
            ) : review.stage === 'reading' ? (
              <span role="status">{t('Reading')}</span>
            ) : (
              <>
                {key('Tab', t('Next key'))}
                {key('Enter', t('Review does'))}
                {key('Esc', t('Undo does'))}
              </>
            )}
          </>
        )}
      </p>
    );
  }
  function noteHead(): ReactNode {
    const problem = review.shown ? null : review.problem;
    if (!problem && said.length === 0) return null;
    const good = !problem && said.every((one) => one.good);
    return (
      <p className={`lt-note ${good ? 'lt-note-good' : 'lt-note-bad'} pd-stop-said`} role="status" data-testid="keep-size-note">
        {problem ?? said.map((one) => one.text).join(' · ')}
      </p>
    );
  }
  function resultOf({ position, market, intent }: KeepLeg): string {
    const basis = fills && feeBasis(position, fills, market, status);
    const net = basis && netAt(position, position.markPrice, basis, { size: intent.amount, before: '0' });
    return net === null ? t('Result unknown') : `${shown(signedText(fmtPrice(net, '0.01')))} ${market.quoteAsset}`;
  }
  const head = noteHead() ?? (changes.length > 0 ? headOf() : null);

  return {
    /** While a size is typed, the rows keep their places. */
    active: editing !== null || changes.length > 0,
    has: (symbol: string) => changeOf(symbol) !== null,
    closesWhole: (symbol: string) => dec(asks.find((one) => one.symbol === symbol)?.keep) === 0n,
    cell,
    keysCell,
    head: head && headAt ? createPortal(head, headAt) : null,
    onKeyDownCapture,
    onClickCapture,
    sheet: review.shown ? <KeepSizesReview review={review} shown={review.shown} leverage={leverageWords} resultOf={resultOf} /> : null,
  };
}
