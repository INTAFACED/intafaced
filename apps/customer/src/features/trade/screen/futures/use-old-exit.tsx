import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import type { TriggerMoveRequest, VenueOrder } from '../../venue-api';
import { outcomeText, useVenueActions, useVenueApi } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitMoved } from './accepted-moves';
import { sendOneCancel, signedHere } from './cancel-one';
import { guardsNow, samePrice } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { attend, movesUnderWay } from './moves-under-way';
import { useMoveTrigger, type ExitMoveResult, type HalfMoved } from './use-move-trigger';
import { KEPT_BY_US, refusalOf } from './VenueProtect';

/** The stop or target that a move left behind: the new one stands at `to`, and this one may still rest at `from`. */
export interface OldExit {
  readonly symbol: string;
  readonly role: 'stop_loss' | 'take_profit';
  /** The venue's client id of the old one, or the name our own engine keeps it under. */
  readonly id: string;
  readonly onEngine?: boolean;
  readonly from: string;
  readonly to: string;
}
export type MoveNote = { tone: 'good' | 'bad'; text: string; code: string | null; old?: OldExit };

const isOf = (old: OldExit) => (o: VenueOrder) => o.venueClientOrderId?.toLowerCase() === old.id.toLowerCase();

/** Moves an exit, says at once when both rest, and takes the old one off when a person presses for it. */
export function useOldExit(owner: string) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const { run } = useVenueActions(owner);
  const moveTrigger = useMoveTrigger(owner);
  /** Those a press took off while the move itself was still trying. */
  const taken = useRef(new Set<string>());

  const wordsOf = ({ role, from, to }: OldExit) => ({
    kind: t(`kind_${role}`),
    price: displayAmount(to),
    from: displayAmount(from),
  });

  /** The new one stands and the old one may too: a move that is only half done. Our own check gives no reason of its own: its words are for another program. */
  function halfNote(now: HalfMoved, old: OldExit, tryingAgain = false): MoveNote {
    const at = wordsOf(old);
    const said =
      now.by === 'old'
        ? t('Old unknown', at)
        : now.code === KEPT_BY_US
          ? t('Both rest plain', at)
          : t('Both rest', { ...at, detail: now.message });
    return {
      tone: 'bad',
      text: tryingAgain ? t('Both rest again', { said: said.replace(/[^.]$/, '$&.') }) : said,
      code: now.by === 'both' ? now.code : null,
      old,
    };
  }

  async function move(request: TriggerMoveRequest, old: OldExit, say: (note: MoveNote) => void): Promise<ExitMoveResult> {
    taken.current.delete(old.id);
    const isOff = () => taken.current.has(old.id);
    const answer = await moveTrigger(request, (now) => {
      if (isOff()) return;
      if (now.by !== 'unknown') return say(halfNote(now, old, true));
      const { kind, price } = wordsOf({ ...old, to: now.at });
      say({ tone: 'bad', text: t('Move unknown', { kind, price }), code: null });
    });
    if (answer.ok) return answer;
    if ((answer.by === 'both' || answer.by === 'old') && isOff()) return { ok: true };
    return answer.by === 'door' && answer.code === KEPT_BY_US ? { ...answer, message: t('Earlier half') } : answer;
  }

  async function restingLike({ symbol, role }: OldExit): Promise<readonly VenueOrder[] | null> {
    const read = await venue.openOrders(owner).catch(() => null);
    if (!read?.ok) return null;
    return read.data.value.filter((o) => o.symbol === symbol && o.reduceOnly && o.trigger?.role === role && guardsNow(o));
  }

  /** Null once it is off. It goes only while the new one rests, so a press never leaves the position without either. */
  async function takeOff(old: OldExit): Promise<MoveNote | null> {
    const off = () => {
      taken.current.add(old.id);
      if (old.onEngine) movesUnderWay.gone(old.id);
      else exitMoved(old.id, old.from, old.to);
      return null;
    };
    const isOld = isOf(old);
    const [resting, listed] = await Promise.all([restingLike(old), venue.protections(owner).catch(() => null)]);
    if (!resting || (old.onEngine && !listed?.ok)) return { tone: 'bad', text: t('Orders not read'), code: null, old };
    const kept = old.onEngine && listed?.ok ? listed.data.protections.find((p) => p.id === old.id) : undefined;
    if (old.onEngine ? kept?.status !== 'armed' : !resting.some(isOld)) return off();
    if (!resting.some((o) => !isOld(o) && samePrice(o.trigger?.price, old.to)))
      return { tone: 'bad', text: t('New one gone', wordsOf(old)), code: null };
    if (old.onEngine) {
      const answer = await venue.cancelProtection(old.id).catch(() => null);
      if (answer?.ok) return off();
      const refused = answer && answer.reason !== 'uncertain' ? { message: answer.message, code: answer.code ?? null } : null;
      return halfNote(refused ? { ok: false, by: 'both', ...refused } : { ok: false, by: 'old' }, old);
    }
    const placed = listed?.ok ? listed.data.protections.find((p) => p.venueClientOrderId?.toLowerCase() === old.id.toLowerCase()) : null;
    const key = placed?.actionKey ?? undefined;
    const now = key ? null : await venue.status().catch(() => null);
    const answer = await signedHere(() =>
      sendOneCancel({
        run,
        owner,
        order: { symbol: old.symbol, venueClientOrderId: old.id },
        key,
        cancelsPerAction: (now?.ok && now.data.enabled && now.data.available ? now.data.cancelsPerAction : null) ?? 0,
        terms: { removesStop: true, resendLostWithSameSignature: true },
      }),
    );
    const lost = answer === null || answer.kind === 'unknown';
    const refusal = lost ? null : refusalOf(answer, (r) => outcomeText(v, r));
    if (!lost && !refusal) return off();
    // It may have fired, or have been taken off by the move that was still trying.
    if ((await restingLike(old))?.some(isOld) === false) return off();
    return halfNote(refusal ? { ok: false, by: 'both', ...refusal } : { ok: false, by: 'old' }, old);
  }

  return { move, halfNote, takeOff };
}

const nothing = () => null;
/** The press beside the words that both rest. While it is on the screen, nobody else says it. */
export function OldExitKey({ old, takeOff }: { old: OldExit; takeOff: (old: OldExit) => Promise<void> }) {
  const { t } = exitLinesCopy.useCopy();
  useSyncExternalStore(
    useCallback(() => attend('offers', [old.id]), [old.id]),
    nothing,
  );
  const [busy, setBusy] = useState(false);
  const press = () => {
    if (busy) return;
    setBusy(true);
    void takeOff(old).finally(() => setBusy(false));
  };
  return (
    <Button tone="secondary" size="sm" busy={busy} onClick={press} data-testid="take-old-off">
      {t('Take old off', { from: displayAmount(old.from) })}
    </Button>
  );
}
