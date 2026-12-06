import { useCallback, useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { uiCopy } from '../../../shared/ui-copy';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { useResource } from '../../../shared/resource';
import { useReveal } from '../../../shared/reveal';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import {
  PROTECTION_KINDS,
  PROTECTION_SOURCES,
  draftId,
  heldReadSeconds,
  keys,
  walletTypedData,
  type OrderIntent,
  type PreparedAnswer,
  type ProtectionKind,
  type ProtectionRequest,
  type ProtectionSource,
  type ProtectionView,
  type VenueLegOutcome,
  type VenueMarket,
  type VenueFill,
  type VenuePosition,
  type VenuePreview,
} from '../../../features/trade/venue-api';
import { lostStop } from './lost-stop';
import {
  AsOfLine,
  Known,
  SESSION_KEY_GONE,
  SESSION_NEEDED,
  VENUE_POLL_MS,
  outcomeText,
  useDeskSigning,
  useExitSignerChoice,
  useVenueApi,
  useWhenConnected,
  walletCannotSignFor,
  type ExitSigner,
  type ActionResult,
  type RunAction,
} from '../../../features/trade/venue/VenueKit';
import { signWithSessionKey, useConnectWallet, useWallet } from '../../../features/protocol';
import { whenConnected, type SessionSigning } from '../../../features/trade/venue/session-signer';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { useBalance, useDeskView } from './desk-view';
import { venueProtectCopy } from './venue-protect-copy';
import {
  PROTECTION_FIELDS,
  canonical,
  closingSide,
  coverage,
  exitWrongSide,
  movedSize,
  protectionClientId,
  sizeToClose,
  whereItRests,
} from './venue-protect-logic';

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];
type Field = 'triggerPrice' | 'limitPrice' | 'trailingDistance';

/**
 * Who signs a position's exit order that rests on the venue (a trigger order is an order): the desk's live trading
 * session key on a venue whose trades only a session key signs (Hyperliquid's orders name chain 1337, which a wallet
 * refuses), else the owner's wallet. With no session on such a venue it answers the desk's refusal, and nothing is
 * prepared.
 */
export function useExitSigner(owner: string, given?: SessionSigning | null): () => ExitSigner | { refusal: Refusal } {
  const exitSigner = useExitSignerChoice(owner, given);
  const v = venueCopy.useCopy().t;
  return useCallback(() => {
    const choice = exitSigner();
    return 'needs' in choice ? { refusal: { message: v('Session needed'), code: SESSION_NEEDED } } : choice;
  }, [exitSigner, v]);
}

/**
 * One action the door already prepared (a protection's trigger order, the agent permission) is signed and sent to the
 * venue: the same submit as every other venue action. Prepared for the person's wallet, the wallet signs it; prepared
 * for the desk's trading session key, that key signs it here with no wallet prompt, and a key that is no longer the
 * desk's live one signs nothing. An action the door holds as signed already answers its recorded outcome and is never
 * signed again. The desk hears the answer of one with a client order id: an order, which the agent permission is not.
 */
export function useSignPrepared(owner: string, given?: SessionSigning | null) {
  const venue = useVenueApi();
  const wallet = useWallet();
  const connect = useConnectWallet(wallet.sign);
  // Not given: the session of the desk this room sits in (DeskSigningContext), as `useExitSigner`.
  const fromDesk = useDeskSigning();
  const signing = given === undefined ? fromDesk : given;
  const { events } = useDeskView();
  const v = venueCopy.useCopy().t;
  const sign = useCallback(
    async (answer: Pick<PreparedAnswer, 'actionKey' | 'prepared'> & Partial<Pick<PreparedAnswer, 'signed' | 'lastOutcome'>>) => {
      const p = answer.prepared;
      if (answer.signed) {
        const last = answer.lastOutcome;
        return last?.definite
          ? ({ kind: 'outcome', outcome: last, reused: true, clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const)
          : ({ kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const);
      }
      let signature: { digest: string; signature: string; signedBy: string };
      if (p.signer.role === 'agent') {
        const live = signing?.live ?? null;
        if (!live || live.address.toLowerCase() !== p.signer.address.toLowerCase())
          return { kind: 'refused', code: SESSION_KEY_GONE, message: v('Session key gone'), beforeWallet: true } as const;
        signature = await signWithSessionKey(live, p);
      } else {
        if (walletCannotSignFor(wallet, owner)) return { kind: 'wallet_failed', message: v('Signer not on venue network') } as const;
        const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(p.typedData) });
        if (signed.status === 'rejected') return { kind: 'rejected' } as const;
        if (signed.status !== 'signed')
          return { kind: 'wallet_failed', message: signed.status === 'failed' ? signed.message : '' } as const;
        signature = { digest: p.digest, signature: signed.signature, signedBy: owner };
      }
      const sent = await whenConnected({ connect, owner }, () => venue.submit(answer.actionKey, signature));
      if ('kind' in sent) return { kind: 'wallet_failed', message: sent.detail ?? v('Connect declined') } as const;
      if (!sent.ok) {
        return sent.reason === 'uncertain'
          ? ({ kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const)
          : ({ kind: 'refused', code: sent.code, message: sent.message, beforeWallet: false } as const);
      }
      const outcome = sent.data.outcome;
      if (!outcome.definite) return { kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const;
      return { kind: 'outcome', outcome, reused: false, clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const;
    },
    [venue, wallet, connect, owner, signing, v],
  );
  return useCallback(
    async (prepared: Parameters<typeof sign>[0]) => {
      const answer = await sign(prepared);
      if (prepared.prepared.venueClientOrderId !== null) events?.answered(answer);
      return answer;
    },
    [sign, events],
  );
}

/** The venue lists this trigger order, sent under `venueClientOrderId`, as resting or already fired. */
function restsAsSent(p: ProtectionView, venueClientOrderId: string): boolean {
  return (
    p.restsOn === 'venue' &&
    p.venueClientOrderId?.toLowerCase() === venueClientOrderId.toLowerCase() &&
    (p.status === 'armed' || p.status === 'triggered' || p.status === 'filled')
  );
}

/** A refusal in words with its code, for the alert under a control. */
export type Refusal = { message: string; code: string | null };

/** The refusal an action's result carries, or null when the venue accepted it. */
export function refusalOf(result: ActionResult, words: (r: ActionResult) => string): Refusal | null {
  if (result.kind === 'outcome')
    return result.outcome.accepted ? null : { message: result.outcome.refusal.detail, code: result.outcome.refusal.code };
  if (result.kind === 'refused') return { message: result.message, code: result.code ?? null };
  return { message: words(result), code: null };
}

export function RefusalAlert({ refusal }: { refusal: Refusal | null }) {
  const { t } = venueProtectCopy.useCopy();
  if (!refusal) return null;
  return (
    <div className="lt-callout lt-callout-bad" role="alert" data-testid="protection-refusal">
      <p>{refusal.message}</p>
      {refusal.code ? <p className="lt-quiet">{t('Code', { code: refusal.code })}</p> : null}
    </div>
  );
}

const kindWords = (t: PT, kind: ProtectionKind) => t(`kind_${kind}`);
const sourceWords = (t: PT, source: ProtectionSource) => t(`judged_${source}`);
const sideWords = (t: PT, side: 'long' | 'short') => t(`side_${side}`);

/**
 * Protect a position (J-derivatives-03): a take profit, a stop loss, a stop market, a stop limit or a trailing stop, each
 * judged on the price the person chooses. One the venue judges rests there as its own trigger order, signed in the
 * person's wallet; a trailing stop, or a stop on a price the venue does not judge triggers on, runs on our engine under
 * the agent permission the person approves once. Every protection on the symbol is listed as our record reads it now.
 */
export function ProtectDialog({
  market,
  position,
  side,
  owner,
  venueName,
  run,
  onClose,
  fills = null,
}: {
  market: VenueMarket;
  /** The venue's position now; null once it is gone. */
  position: VenuePosition | null;
  /** The side of the position the dialog was opened on. */
  side: 'long' | 'short';
  owner: string;
  venueName: string;
  run: RunAction;
  onClose: () => void;
  /** The account's fills, to tell when the open position began (lost-stop.ts); null or absent: no lost stop is claimed. */
  fills?: readonly VenueFill[] | null;
}) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const [kind, setKind] = useState<ProtectionKind>('take_profit');
  const [source, setSource] = useState<ProtectionSource>('mark');
  const [fields, setFields] = useState<Record<Field, string>>({ triggerPrice: '', limitPrice: '', trailingDistance: '' });
  // The size to close starts as the whole position (J-derivatives-03 #1: an exit order "for the whole position"), and
  // follows the venue's position until the person types their own.
  const [typedQuantity, setTypedQuantity] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // The venue's client id of a trigger order the venue gave no definite answer for: read back from the venue's own list.
  const [readBack, setReadBack] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [waiting, setWaiting] = useState<number | null>(null);
  const waitStop = useRef<AbortController | null>(null);
  const leaves = useCallback((el: HTMLDivElement | null) => {
    if (el === null) waitStop.current?.abort();
  }, []);
  const busy = useRef(false);
  const counter = useRef(0);
  const list = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, VENUE_POLL_MS);
  const where = whereItRests(kind, source, market.triggerSources);
  const takes = PROTECTION_FIELDS[kind];
  const size = position?.size ?? null;
  const quantityValue = sizeToClose(typedQuantity, size);
  const covers = size && quantityValue.trim() ? coverage(quantityValue, size) : null;
  const mine = (list.data?.protections ?? []).filter((p) => p.symbol === market.symbol);
  const lost = position ? lostStop(position, mine, fills) : null;
  // A trigger order with no definite answer, once the venue lists it resting (or already fired), was armed: said so.
  const readBackRests = readBack !== null && mine.some((p) => restsAsSent(p, readBack));
  const shownOutcome = readBackRests ? t('Armed on venue') : outcome;
  const shownRefusal = readBackRests ? null : refusal;

  async function arm() {
    if (busy.current) return;
    setOutcome(null);
    setRefusal(null);
    setReadBack(null);
    const quantity = quantityValue.trim();
    if (!positive(quantity)) return setRefusal({ message: t('Size invalid'), code: null });
    for (const f of takes)
      if (!positive(fields[f])) return setRefusal({ message: t('Field invalid', { field: t(fieldLabel(f)) }), code: null });
    const request: ProtectionRequest = {
      owner,
      symbol: market.symbol,
      kind,
      side: closingSide(side),
      quantity: canonical(quantity),
      triggerSource: source,
      clientOrderId: protectionClientId(Date.now(), counter.current++),
    };
    for (const f of takes) request[f] = canonical(fields[f]);
    // A kind that rests on the venue is a trigger order: signed by the desk's session key where the venue needs one.
    if (where === 'venue') {
      const chosen = exitSigner();
      if ('refusal' in chosen) return setRefusal(chosen.refusal);
      request.signer = chosen.signer;
    }
    busy.current = true;
    setSending(true);
    try {
      const created = await connected(() => createThroughHolds(request));
      if (left()) return;
      if (!created.ok)
        return setRefusal({
          message: heldReadSeconds(created) !== null ? t('Arm still waiting') : created.message,
          code: created.code ?? null,
        });
      if (created.data.restsOn !== 'venue') {
        setOutcome(t('Armed on engine'));
        return;
      }
      const answer = await sign(created.data);
      if (answer.kind === 'unknown') setReadBack(answer.clientOrderId);
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      if (refused) return setRefusal(refused);
      setOutcome(t('Armed on venue'));
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }

  async function createThroughHolds(request: ProtectionRequest) {
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const created = await venue.createProtection(request, { onWait: setWaiting, signal: stop.signal });
    if (!stop.signal.aborted) setWaiting(null);
    return created;
  }
  const left = () => waitStop.current?.signal.aborted === true;

  /**
   * Move a stop that rests on the venue to a new trigger (J-derivatives-35 #4): the venue holds a trigger order, so the new
   * one is placed first, on the same side and source and on no more than the position holds now (a part closed since
   * leaves the old stop larger than the position), and the old one cancelled only once the venue took it, each
   * signed once. A move never leaves the position less protected than before: a new stop not placed leaves the
   * old one resting, and an old one not cancelled leaves both resting, each said in words. Both are reduce-only, so a
   * daily loss limit never holds them.
   */
  async function refusalOnMarkNow(p: ProtectionView, trigger: string): Promise<Refusal | null> {
    const held = { kind: kindWords(t, p.kind).toLowerCase(), from: canonical(p.triggerPrice ?? '') };
    if (p.triggerSource !== 'mark')
      return { message: t('Move unjudged', { source: sourceWords(t, p.triggerSource), ...held }), code: null };
    const read = await venue.markets();
    if (!read.ok) return { message: t('Move mark unread', { detail: read.message, ...held }), code: read.code ?? null };
    const mark = read.data.value.find((m) => m.symbol === p.symbol)?.mark;
    if (!mark?.known) return { message: t('Move unjudged', { source: sourceWords(t, 'mark'), ...held }), code: null };
    const leg = p.kind === 'take_profit' ? 'take_profit' : 'stop_loss';
    const entry = p.side === 'sell' ? 'buy' : 'sell';
    if (!exitWrongSide(entry, leg, trigger, mark.value)) return null;
    const above = (leg === 'take_profit') === (entry === 'buy');
    return {
      message: t(above ? 'Move wrong side above' : 'Move wrong side below', { mark: canonical(mark.value), ...held }),
      code: 'trade.protection_wrong_side',
    };
  }

  async function move(p: ProtectionView, trigger: string): Promise<{ moved: true } | { refusal: Refusal }> {
    if (busy.current) return { refusal: { message: t('Move busy'), code: null } };
    if (!positive(trigger)) return { refusal: { message: t('Field invalid', { field: t('Trigger price') }), code: null } };
    if (!p.actionKey) return { refusal: { message: t('Move engine'), code: null } };
    const chosen = exitSigner();
    if ('refusal' in chosen) return { refusal: chosen.refusal };
    busy.current = true;
    setSending(true);
    try {
      const crossed = await refusalOnMarkNow(p, canonical(trigger));
      if (crossed) return { refusal: crossed };
      const held = { kind: kindWords(t, p.kind).toLowerCase(), from: canonical(p.triggerPrice ?? ''), to: canonical(trigger) };
      const clientOrderId = protectionClientId(Date.now(), counter.current++);
      const created = await connected(() =>
        createThroughHolds({
          owner,
          symbol: p.symbol,
          kind: p.kind,
          side: p.side,
          quantity: canonical(movedSize(p.quantity, position?.size ?? null)),
          triggerSource: p.triggerSource,
          triggerPrice: canonical(trigger),
          clientOrderId,
          ...(p.venueClientOrderId ? { replaces: p.venueClientOrderId } : {}),
          signer: chosen.signer,
        }),
      );
      if (left()) return { refusal: { message: t('Move not placed', { detail: t('Arm still waiting'), ...held }), code: null } };
      if (!created.ok) {
        const detail = heldReadSeconds(created) !== null ? t('Arm still waiting') : created.message;
        return { refusal: { message: t('Move not placed', { detail, ...held }), code: created.code ?? null } };
      }
      if (created.data.restsOn === 'venue') {
        const placed = refusalOf(await sign(created.data), (r) => outcomeText(v, r));
        if (placed) return { refusal: { message: t('Move not placed', { detail: placed.message, ...held }), code: placed.code } };
      }
      const cancelled = await run({ kind: 'cancel_order', symbol: p.symbol, clientOrderKey: p.actionKey });
      const notCancelled = refusalOf(cancelled, (r) => outcomeText(v, r));
      if (notCancelled)
        return { refusal: { message: t('Move old kept', { detail: notCancelled.message, ...held }), code: notCancelled.code } };
      return { moved: true };
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }

  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  return (
    <Sheet
      open
      title={t('Protect title', { symbol: market.symbol })}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <div className="lt-stack" data-testid="protect-dialog" ref={leaves}>
        <div role="group" aria-label={t('Protection kind')}>
          {PROTECTION_KINDS.map((k) => (
            <Button key={k} tone={kind === k ? 'primary' : 'secondary'} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {kindWords(t, k)}
            </Button>
          ))}
        </div>
        <div role="group" aria-label={t('Trigger source')}>
          {PROTECTION_SOURCES.map((s) => (
            <Button key={s} tone={source === s ? 'primary' : 'secondary'} aria-pressed={source === s} onClick={() => setSource(s)}>
              {t(`source_${s}`)}
            </Button>
          ))}
        </div>
        <p data-testid="protection-where" data-where={where}>
          {where === 'venue'
            ? t('where_venue')
            : where === 'engine'
              ? t('where_engine')
              : t('where_none', { venue: venueName, kind: kindWords(t, kind).toLowerCase(), source: sourceWords(t, source) })}
        </p>
        {where === 'engine' ? <AgentPermission owner={owner} /> : null}
        <NumberField label={t('Size to close')} value={quantityValue} onChange={setTypedQuantity} />
        {takes.map((f) => (
          <NumberField key={f} label={t(fieldLabel(f))} value={fields[f]} onChange={(x) => setFields({ ...fields, [f]: x })} />
        ))}
        {covers ? (
          <p data-testid="protection-covers">
            {covers.whole ? t('Covers whole') : t('Covers part', { covers: covers.covers, of: covers.of, rest: covers.rest })}
          </p>
        ) : null}
        <Button tone="primary" disabled={sending} aria-busy={sending || undefined} onClick={() => void arm()}>
          {t('Arm protection')}
        </Button>
        {waiting !== null ? (
          <p className="lt-quiet" role="status" data-testid="protection-waiting">
            {t('Arm waiting', { count: String(waiting) })}
          </p>
        ) : null}
        <RefusalAlert refusal={shownRefusal} />
        {shownOutcome ? (
          <p role="status" data-testid="protection-outcome">
            {shownOutcome}
          </p>
        ) : null}
        <section className="lt-stack" aria-label={t('Listed title')} data-testid="protection-list">
          <h3 className="lt-panel-title">{t('Listed title')}</h3>
          {lost ? <LostStopWarning stop={lost} testId="protection-lost-stop" /> : null}
          {list.failure ? (
            <p className="lt-callout lt-callout-bad">{list.failure.message}</p>
          ) : mine.length === 0 ? (
            list.data ? (
              <p className="lt-quiet">{t('Listed empty')}</p>
            ) : null
          ) : (
            <ul className="lt-stack">
              {mine.map((p) => (
                <ProtectionItem
                  key={p.id}
                  protection={p}
                  position={position}
                  base={market.baseAsset}
                  run={run}
                  move={move}
                  sending={sending}
                  onDone={list.reload}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </Sheet>
  );
}

const fieldLabel = (f: 'triggerPrice' | 'limitPrice' | 'trailingDistance') =>
  f === 'triggerPrice' ? 'Trigger price' : f === 'limitPrice' ? 'Limit price' : 'Trailing distance';

function positive(value: string): boolean {
  try {
    return parseAmount(value.trim()) > 0n;
  } catch {
    return false;
  }
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="lt-field">
      <span>{label}</span>
      <input inputMode="decimal" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** One protection as our record reads it now, with its trigger, its source, how much it covers and what became of it. */
function ProtectionItem({
  protection: p,
  position,
  base,
  run,
  move,
  sending,
  onDone,
}: {
  protection: ProtectionView;
  position: VenuePosition | null;
  base: string;
  run: RunAction;
  move: (p: ProtectionView, trigger: string) => Promise<{ moved: true } | { refusal: Refusal }>;
  sending: boolean;
  onDone: () => void;
}) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [moved, setMoved] = useState<{ moved: true } | { refusal: Refusal } | null>(null);
  const live = p.status === 'armed' || p.status === 'triggered';
  const movable = p.status === 'armed' && p.restsOn === 'venue' && Boolean(p.actionKey) && p.kind !== 'trailing_stop';
  // A change of what became of it (armed, then failed or filled) is news: brought into view in the dialog's scroll box.
  const reveal = useReveal<HTMLLIElement>(p.status);
  const covers = live && position ? coverage(p.quantity, position.size) : null;
  const sourceText = sourceWords(t, p.triggerSource);

  async function cancel() {
    if (p.restsOn === 'engine') {
      const answer = await venue.cancelProtection(p.id);
      setCancelled(answer.ok ? t('status_cancelled') : answer.message);
    } else if (p.actionKey) {
      const answer = await run({ kind: 'cancel_order', symbol: p.symbol, clientOrderKey: p.actionKey });
      setCancelled(outcomeText(v, answer));
    }
    onDone();
  }

  return (
    <li
      ref={reveal}
      data-client-order-id={p.clientOrderId}
      data-kind={p.kind}
      data-rests-on={p.restsOn}
      data-status={p.status}
      {...(p.venueOrderId ? { 'data-venue-order-id': p.venueOrderId } : {})}
    >
      <p>
        <strong>{t('Item head', { kind: kindWords(t, p.kind), quantity: canonical(p.quantity), status: t(`status_${p.status}`) })}</strong>
      </p>
      <p>
        {p.kind === 'trailing_stop'
          ? t('Item trails', { distance: canonical(p.trailingDistance ?? ''), source: sourceText })
          : t('Item triggers', { price: canonical(p.triggerPrice ?? ''), source: sourceText })}
        {p.kind === 'stop_limit' && p.limitPrice ? `; ${t('Item limit', { price: canonical(p.limitPrice) })}` : ''}
        {p.kind === 'trailing_stop' && p.currentTrigger ? `; ${t('Item trails now', { price: canonical(p.currentTrigger) })}` : ''}
      </p>
      <p className="lt-quiet">{p.label}</p>
      {p.parentClientOrderId ? <p className="lt-quiet">{t('Item attached')}</p> : null}
      {covers ? (
        <p>{covers.whole ? t('Covers whole') : t('Covers part', { covers: covers.covers, of: covers.of, rest: covers.rest })}</p>
      ) : null}
      {p.status === 'failed' ? (
        <>
          <p className="lt-callout lt-callout-bad">{t('Item failed', { failure: p.failure ?? '' })}</p>
          {position ? <p>{t('Item still open', { size: canonical(position.size), base, side: sideWords(t, position.side) })}</p> : null}
        </>
      ) : null}
      {p.status === 'triggered' && p.failure ? (
        <p className="lt-callout lt-callout-bad">{t('Item not sent', { failure: p.failure })}</p>
      ) : null}
      {p.status === 'cancelled' ? (
        <p>
          {p.cancelReason === 'position_closed'
            ? t('Item cancelled closed')
            : p.cancelReason === 'linked'
              ? t('Item cancelled linked')
              : t('Item cancelled')}
        </p>
      ) : null}
      {live && (p.restsOn === 'engine' || p.actionKey) ? (
        <Button tone="secondary" onClick={() => void cancel()}>
          {t('Cancel')}
        </Button>
      ) : null}
      {cancelled ? <p role="status">{t('Cancel outcome', { outcome: cancelled })}</p> : null}
      {movable ? (
        <div className="lt-row" data-testid="protection-move">
          <NumberField label={t('Move to')} value={moveTo} onChange={setMoveTo} />
          <Button tone="secondary" disabled={sending} aria-busy={sending || undefined} onClick={() => void move(p, moveTo).then(setMoved)}>
            {t('Move')}
          </Button>
        </div>
      ) : null}
      {moved && 'refusal' in moved ? <RefusalAlert refusal={moved.refusal} /> : null}
    </li>
  );
}

/** The person's wallet approves the protection key our engine signs exit orders with; null once the venue took it. */
export function useApproveProtectionAgent(owner: string): () => Promise<Refusal | null> {
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  return useCallback(async () => {
    const prepared = await connected(() => venue.prepareProtectionAgent(owner));
    if (!prepared.ok) return { message: prepared.message, code: prepared.code ?? null };
    return refusalOf(await sign(prepared.data), (r) => outcomeText(v, r));
  }, [venue, owner, connected, sign, v]);
}

/**
 * The agent permission an engine stop needs: the protection key the venue lists as approved on the person's account, or
 * the person's wallet approves it here, once. The key can trade only, never withdraw.
 */
function AgentPermission({ owner }: { owner: string }) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const approveWithWallet = useApproveProtectionAgent(owner);
  const agent = useVenueRead((signal) => venue.protectionAgent(owner, signal), `protection-agent:${owner}`, VENUE_POLL_MS);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [revokedNote, setRevokedNote] = useState(false);
  const busy = useRef(false);

  async function approve() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    setRevokedNote(false);
    try {
      const refused = await approveWithWallet();
      if (refused) return setRefusal(refused);
      setAccepted(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  async function revoke() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    try {
      const res = await venue.revokeProtectionAgent(owner);
      if (!res.ok) return setRefusal({ message: res.message, code: res.code ?? null });
      setAccepted(false);
      if (res.data.revoke) {
        const answer = await sign(res.data.revoke);
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) return setRefusal(refused);
      }
      setRevokedNote(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  const approved = agent.data?.approved === true || accepted;
  const needsRenewal = agent.data?.needsRenewal === true;
  const revokePending = agent.data?.revokePending === true;
  return (
    <section className="lt-stack" aria-label={t('Agent permission')} data-testid="protection-agent">
      <h3 className="lt-panel-title">{t('Agent permission')}</h3>
      <p>{t('Agent note')}</p>
      {approved ? (
        <>
          <p role="status">{t('Agent approved')}</p>
          {agent.data?.validUntil ? <p className="lt-quiet">{t('Agent expires', { at: agent.data.validUntil })}</p> : null}
          <div className="lt-actions">
            {needsRenewal ? (
              <Button tone="primary" onClick={() => void approve()}>
                {t('Agent renew')}
              </Button>
            ) : null}
            <Button tone="secondary" onClick={() => void revoke()}>
              {t('Agent revoke')}
            </Button>
          </div>
        </>
      ) : agent.failure ? (
        <RefusalAlert refusal={{ message: agent.failure.message, code: agent.failure.code ?? null }} />
      ) : agent.data ? (
        <div className="lt-actions">
          <Button tone="primary" onClick={() => void approve()}>
            {t('Agent approve')}
          </Button>
          {revokePending ? (
            <Button tone="secondary" onClick={() => void revoke()}>
              {t('Agent revoke')}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="lt-quiet">{t('Agent checking')}</p>
      )}
      {revokedNote && !approved ? <p role="status">{t('Agent revoked')}</p> : null}
      {!approved && agent.failure ? null : <RefusalAlert refusal={refusal} />}
    </section>
  );
}

/**
 * One-tap reverse (J-derivatives-03 #9): close the whole position with one reduce-only market order, then open the same
 * size the other way, under one reverse key (`<key>:close`, `<key>:open`). Where the venue takes them together
 * (`together`), both go in one signed action the person signs once (`place_orders`), and the venue answers each; where it
 * takes one order per signature, the person signs the close, then the open, and the open follows only a close filled
 * whole. The key is held while the dialog is open: a second press is the same reverse.
 *
 * Before it can be signed it shows what it costs, each order from svc-trade's own preview of it. The venue previews an
 * order against the position held now, so the new position's margin and liquidation price are those of both orders as
 * one: the close and the open in a single order of twice the size, or not known when that size is past a limit.
 */
export function ReverseDialog({
  snapshot,
  live,
  market,
  owner,
  run,
  together,
  worstPrice,
  onDone,
  onClose,
}: {
  /** The position as it was when Reverse was pressed. */
  snapshot: VenuePosition;
  /** The venue's position now. */
  live: VenuePosition | null;
  market: VenueMarket;
  owner: string;
  run: RunAction;
  /** The venue takes the close and the open in one signed action. */
  together: boolean;
  worstPrice: (position: VenuePosition) => string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const shown = useBalance();
  const reverseKey = useRef(keys.reverse(owner, draftId()));
  const pressed = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const opposite = snapshot.side === 'long' ? 'short' : 'long';
  const size = canonical(snapshot.size);

  const order = (part: 'close' | 'open' | 'both', price: string): OrderIntent => ({
    kind: 'place_order',
    symbol: snapshot.symbol,
    side: closingSide(snapshot.side),
    type: market.orderTypes.includes('market') ? 'market' : 'limit',
    amount: part === 'both' ? formatAmount(parseAmount(size) * 2n) : size,
    price,
    timeInForce: 'IOC',
    reduceOnly: part === 'close',
    clientOrderKey: `${reverseKey.current}:${part}`,
    builderFee: null,
  });
  const { resource: cost, reload } = useResource(async () => {
    const price = worstPrice(snapshot);
    const [close, open, both] = await Promise.all(
      (['close', 'open', 'both'] as const).map((part) => venue.preview(owner, order(part, price))),
    );
    if (!close!.ok) return close!;
    if (!open!.ok) return open!;
    const position = both!.ok ? both!.data.value.perpetual : null;
    return { ok: true as const, data: { price, asOf: open!.data.asOf, close: close!.data.value, open: open!.data.value, position } };
  }, reverseKey.current);

  async function reverse(price: string) {
    if (pressed.current) return;
    pressed.current = true;
    setProblem(null);
    if (together) {
      const sent = await run({
        kind: 'place_orders',
        actionKey: reverseKey.current,
        orders: [order('close', price), order('open', price)],
      });
      onDone();
      if (!(sent.kind === 'outcome' && sent.outcome.accepted)) {
        pressed.current = sent.kind === 'outcome' || sent.kind === 'unknown';
        return setProblem(t('Reverse failed', { outcome: outcomeText(v, sent) }));
      }
      const [closeLeg, openLeg] = sent.outcome.legs ?? [];
      const legResult = (leg: VenueLegOutcome | undefined): ActionResult =>
        leg
          ? { kind: 'outcome', outcome: leg, reused: sent.reused, clientOrderId: null, nonce: sent.nonce }
          : { kind: 'unknown', clientOrderId: null, nonce: sent.nonce };
      if (!(closeLeg?.accepted && canonical(closeLeg.order?.filled ?? '0') === size)) {
        return setProblem(t('Reverse close part', { outcome: outcomeText(v, legResult(closeLeg)) }));
      }
      if (!openLeg?.accepted) return setProblem(t('Reverse open failed', { outcome: outcomeText(v, legResult(openLeg)) }));
      return setOpened(true);
    }
    const closed = await run(order('close', price));
    // The open follows only a close the venue filled whole: a part close and a whole open would not be a reverse.
    const closedWhole = closed.kind === 'outcome' && closed.outcome.accepted && canonical(closed.outcome.order?.filled ?? '0') === size;
    if (!closedWhole) {
      pressed.current = closed.kind === 'outcome' || closed.kind === 'unknown';
      onDone();
      return setProblem(t('Reverse close failed', { outcome: outcomeText(v, closed) }));
    }
    const open = await run(order('open', price));
    onDone();
    if (!(open.kind === 'outcome' && open.outcome.accepted)) {
      pressed.current = open.kind === 'outcome' || open.kind === 'unknown';
      return setProblem(t('Reverse open failed', { outcome: outcomeText(v, open) }));
    }
    setOpened(true);
  }

  const fee = (value: VenuePreview['venueFee']) =>
    value.known ? `${shown(displayAmount(value.value.amount))} ${value.value.asset}` : v('Not known');
  const quoted = (value: VenuePosition['liquidationPrice'] | undefined) => (
    <Known value={value ?? { known: false }} render={(a) => `${shown(displayAmount(a))} ${market.quoteAsset}`} />
  );
  const lines = (c: Extract<typeof cost, { status: 'ready' }>['data']) =>
    [
      ['worst-price', t('Reverse worst'), `${displayAmount(c.price)} ${market.quoteAsset}`],
      ['close-venue-fee', t('Reverse close venue fee'), fee(c.close.venueFee)],
      ['close-builder-fee', t('Reverse close builder fee'), fee(c.close.builderFee)],
      ['open-venue-fee', t('Reverse open venue fee'), fee(c.open.venueFee)],
      ['open-builder-fee', t('Reverse open builder fee'), fee(c.open.builderFee)],
      ['margin', t('Reverse margin', { side: sideWords(t, opposite) }), quoted(c.position?.initialMargin)],
      ['liquidation', t('Reverse liquidation', { side: sideWords(t, opposite) }), quoted(c.position?.liquidationPrice)],
    ] as const;

  const now = opened && live && live.side === opposite ? live : null;
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  return (
    <Sheet
      open
      title={t('Reverse title', { symbol: snapshot.symbol })}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <div className="lt-stack" data-testid="reverse-dialog">
        <p>{t('Reverse plan', { size, base: market.baseAsset, side: sideWords(t, snapshot.side), opposite: sideWords(t, opposite) })}</p>
        <p className="lt-quiet">{t(together ? 'Reverse note together' : 'Reverse note')}</p>
        {cost.status === 'ready' ? (
          <>
            <dl className="lt-kv" data-testid="reverse-cost">
              {lines(cost.data).map(([line, label, value]) => (
                <div key={line}>
                  <dt>{label}</dt>
                  <dd className="lt-num" data-line={line}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <AsOfLine asOf={cost.data.asOf} />
            <Button tone="primary" onClick={() => void reverse(cost.data.price)}>
              {t('Reverse sign')}
            </Button>
          </>
        ) : cost.status === 'failed' ? (
          <>
            <RefusalAlert
              refusal={{ message: t('Reverse cost refused', { detail: cost.failure.message }), code: cost.failure.code ?? null }}
            />
            <Button tone="secondary" onClick={reload}>
              {t('Reverse cost again')}
            </Button>
          </>
        ) : (
          <p className="lt-quiet" role="status">
            {t('Reverse cost loading')}
          </p>
        )}
        {problem ? (
          <p className="lt-callout lt-callout-bad" role="alert">
            {problem}
          </p>
        ) : null}
        {opened ? (
          <p role="status" data-testid="reverse-outcome">
            {now
              ? t('Reverse done', { size: canonical(now.size), base: market.baseAsset, side: sideWords(t, now.side) })
              : t('Reverse waiting')}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/** A position that had a stop and has none now: said on its row and in its Exit orders. */
export function LostStopWarning({ stop, testId }: { stop: ProtectionView; testId: string }) {
  const { t } = venueProtectCopy.useCopy();
  const price = stop.currentTrigger ?? stop.triggerPrice;
  return (
    <p className="lt-callout lt-callout-bad" role="alert" data-testid={testId} data-protection={stop.id}>
      {price === null ? t('Lost stop no price') : t('Lost stop', { price: displayAmount(price) })}
    </p>
  );
}
