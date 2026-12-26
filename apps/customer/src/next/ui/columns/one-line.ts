/**
 * Home & Phone integration for ONE LINE (`plug.lines`): reads the single winning line behind the off-by-default
 * `one-line` switch, translates its button press into the existing Home/Phone navigation and confirmation pages,
 * and manages the one-time device alert offer right after clicking "Later" on an unprotected trade.
 */
import { useCallback, useMemo, useState } from 'react';
import { isDraft, isMoneyMove, isOpen, urgencyOf } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { Ask, Telling } from '../../plug/person.ts';
import { coinOf, idOf, leadsTo, type Page } from './trail.ts';

const NO_LINE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });
const NO_TELLING: Live<Telling> = still<Telling>({ is: 'loading' });
const NOT_OFFERED: Live<boolean> & { set(next: boolean): void } = {
  ...still<boolean>({ is: 'known', value: false, at: 0 }),
  set: () => {},
};

/** Single winning line for Home or Phone, or `null` when calm, watching, or switched off. */
export function useHomeOneLine(plug: Plug): Line | null {
  const active = Boolean(plug.lines?.on && plug.mode !== 'watching');
  const state = useLive(active && plug.lines ? plug.lines.now : NO_LINE);
  if (!active) return null;
  return 'value' in state ? state.value : null;
}

export interface PushOfferState {
  readonly open: boolean;
  readonly busy: boolean;
  readonly words: string;
  readonly ask: Ask | null;
  readonly note: string | null;
  /** Called right when the user clicks "Later" on a one-line card. Offers device alerts once for unprotected trades. */
  afterLater(line: Line): void;
  /** Starts 1-click browser push setup (or displays exact 1-sentence Brave / iPhone / blocked guidance). */
  allow(): void;
  /** Submits a fallback 6-digit verification code if the browser did not auto-confirm via `push-sw.js`. */
  confirm(code: string): void;
  /** Dismisses the offer cleanly so Home returns to calm. */
  dismiss(): void;
}

const DEFAULT_OFFER_WORDS = 'We can warn you on this device if a bare trade gets dangerous while the app is closed.';

/**
 * One-time offer right after pressing "Later" on a trade without a stop, when the server supports push
 * and this device has not enabled alerts yet. Persisted per account in `plug.kept` so it never nags twice.
 */
export function usePushOffer(plug: Plug): PushOfferState {
  const offeredStore = useMemo(() => plug.kept?.('one-line-push-offered', false) ?? NOT_OFFERED, [plug]);
  const offeredState = useLive(offeredStore);
  const alreadyOffered = 'value' in offeredState && offeredState.value === true;
  const tellingState = useLive(plug.person?.telling ?? NO_TELLING);
  const pushWay = 'value' in tellingState ? tellingState.value.ways.find((w) => w.way === 'push') : undefined;
  const canOffer = Boolean(
    plug.mode !== 'watching' && plug.person?.can('tell me by') && pushWay && pushWay.state === 'not set up' && !alreadyOffered,
  );

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState(DEFAULT_OFFER_WORDS);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const afterLater = useCallback(
    (line: Line) => {
      if (!canOffer || urgencyOf(line) !== 'unprotected') return;
      offeredStore.set(true);
      setWords(DEFAULT_OFFER_WORDS);
      setAsk(null);
      setNote(null);
      setOpen(true);
    },
    [canOffer, offeredStore],
  );

  const allow = useCallback(() => {
    const person = plug.person;
    if (!person || busy) return;
    setBusy(true);
    setNote(null);
    void person
      .do({ do: 'tell me by', way: 'push', to: 'this-device' })
      .then((answer) => {
        if (answer.result === 'done') {
          setOpen(false);
          setAsk(null);
        } else if (answer.result === 'asks') {
          setAsk(answer.ask);
          setWords(answer.ask.because ?? 'Type the 6-digit code from the notification we just sent to this device.');
        } else {
          setWords(answer.words);
        }
      })
      .finally(() => setBusy(false));
  }, [plug.person, busy]);

  const confirm = useCallback(
    (code: string) => {
      const person = plug.person;
      if (!person || !ask || busy) return;
      setBusy(true);
      setNote(null);
      void person
        .prove(ask, { with: 'code', code: code.trim() })
        .then((answer) => {
          if (answer.result === 'done') {
            setOpen(false);
            setAsk(null);
          } else if (answer.result === 'refused') {
            setNote(answer.words);
          }
        })
        .finally(() => setBusy(false));
    },
    [plug.person, ask, busy],
  );

  const dismiss = useCallback(() => {
    if (ask) plug.person?.over(ask);
    setAsk(null);
    setNote(null);
    setOpen(false);
  }, [ask, plug.person]);

  return {
    open: open && pushWay?.state !== 'on',
    busy,
    words,
    ask,
    note,
    afterLater,
    allow,
    confirm,
    dismiss,
  };
}

/**
 * Resolve a `LinePress` to a Home/Phone `Page` when it navigates or opens a confirmation sheet.
 * Returns `null` for `dismiss`, `null`, or `day-limit` (which opens the command line or inline rule confirm).
 */
export function pageForLine(plug: Plug, line: Line): Page | null {
  const press = line.press;
  if (!press) return null;
  if (isDraft(press)) {
    if (press.do === 'protect' && press.stop !== 'keep' && press.stop !== 'none' && press.stop !== 'entry') {
      return leadsTo(plug, press.market, press).page;
    }
    return { k: 'sure', draft: press };
  }
  if (isMoneyMove(press)) return { k: 'suremoney', draft: press };
  if (isOpen(press)) {
    switch (press.open) {
      case 'safe-money':
        return { k: 'money' };
      case 'money':
        return press.part === 'add'
          ? { k: 'add' }
          : press.part === 'withdraw'
            ? { k: 'shift', from: 'trading', to: 'wallet' }
            : { k: 'money' };
      case 'desk':
        return coinOf(plug, press.market);
      case 'stop':
        return { k: 'exit', id: idOf(plug, press.market), market: press.market, what: 'stop', ...(press.at ? { at: press.at } : {}) };
      case 'walk':
        return { k: 'next' };
      case 'day-limit':
      case 'dismiss':
        return null;
    }
  }
  return null;
}
