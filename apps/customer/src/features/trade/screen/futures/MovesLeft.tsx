import { useRef, useState } from 'react';
import { useToastIfAny } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { pageShown, useEventListener, useInterval, useWhenSet } from '../../../../shared/outside';
import { useSession } from '../../../session';
import type { VenueOrder } from '../../venue-api';
import { findOutAll } from '../../venue/find-out';
import { SESSION_NEEDED, useVenueAccount, useVenueApi } from '../../venue/VenueKit';
import { SessionFirstSheet } from '../../venue/VenueSession';
import { guardsNow } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { exitStands } from './exit-read-back';
import { isAttended, movesUnderWay, type LeftExit, type MoveUnderWay } from './moves-under-way';
import { exitNeverArrived } from './unanswered-exits';
import { useOldExit, type OldExit } from './use-old-exit';

const LOOK_MS = 5_000;
/** The exchange's list can be a moment behind, and whoever sent the move finishes it first. */
const SETTLES_MS = 8_000;

type State = 'both' | 'unknown';
type Seen = { readonly state: State; readonly since: number; said: string | true | null };

/**
 * A stop or target that takes the place of another goes out in two steps, and the answer to either can get lost, or the page can be gone
 * before the second. This finds out what rests, says it, and offers the press that takes the old one off. It sends nothing by itself.
 */
export function MovesLeft({ owner, underWay }: { owner: string; underWay: string }) {
  const { t } = exitLinesCopy.useCopy();
  const { api } = useSession();
  const venue = useVenueApi();
  const toast = useToastIfAny();
  const { takeOff } = useOldExit(owner);
  const { reload } = useVenueAccount(owner, { positions: true });
  const looking = useRef(false);
  const seen = useRef(new Map<string, Seen>());
  /** What a press asked for before there was a trading session to sign it with. */
  const [asked, setAsked] = useState<MoveUnderWay | null>(null);

  const wordsOf = ({ role, to, old }: MoveUnderWay) => ({
    kind: t(`kind_${role}`),
    price: displayAmount(to),
    from: old.map((one) => displayAmount(one.price)).join(', '),
  });
  const held = ({ role, to }: MoveUnderWay) => t(role === 'stop_loss' ? 'Stop moved' : 'Target moved', { price: displayAmount(to) });
  const close = (move: MoveUnderWay) => {
    const said = seen.current.get(move.id)?.said;
    if (typeof said === 'string') toast?.close(said);
    seen.current.delete(move.id);
  };
  /** Good news leaves by itself. */
  const over = (move: MoveUnderWay, title: string, stays = false) => {
    close(move);
    movesUnderWay.drop(move.id);
    toast?.add({ title, ...(stays ? { timeout: 0 } : {}) });
    reload();
  };
  const keyOf = (move: MoveUnderWay) => ({ label: t('Take old off', { from: wordsOf(move).from }), onPress: () => void press(move) });

  /** A person's press: every old one goes, or the message says what still rests. */
  async function press(move: MoveUnderWay): Promise<void> {
    for (const { id, price, on } of move.old) {
      const old: OldExit = {
        symbol: move.symbol,
        role: move.role,
        id,
        from: price,
        to: move.to,
        ...(on === 'engine' ? { onEngine: true } : {}),
      };
      const left = await takeOff(old);
      if (left?.code === SESSION_NEEDED) return setAsked(move);
      if (!left) continue;
      const now = movesUnderWay.of(owner).find((one) => one.id === move.id);
      const said = toast?.add({ title: left.text, timeout: 0, ...(left.old && now ? { actions: [keyOf(now)] } : {}) });
      seen.current.set(move.id, { state: 'both', since: Date.now(), said: said ?? true });
      return reload();
    }
    over(move, held(move));
  }

  function say(move: MoveUnderWay, state: State): void {
    const was = seen.current.get(move.id);
    if (was?.state !== state) {
      close(move);
      seen.current.set(move.id, { state, since: Date.now(), said: null });
      return;
    }
    if (was.said !== null || Date.now() - was.since < SETTLES_MS) return;
    const both = state === 'both';
    const title = t(both ? 'Both rest plain' : 'Move not answered', wordsOf(move));
    was.said = toast?.add({ title, timeout: 0, ...(both ? { actions: [keyOf(move)] } : {}) }) ?? true;
  }

  async function follow(move: MoveUnderWay, orders: readonly VenueOrder[], rests: (old: LeftExit) => boolean): Promise<void> {
    const olds = move.old.map((one) => one.id);
    if (isAttended('sends', [move.name, ...olds])) return close(move);
    const left = move.old.filter(rests);
    const isIt = (o: VenueOrder) => o.venueClientOrderId?.toLowerCase() === move.id.toLowerCase();
    const stands = orders.some((o) => isIt(o) && guardsNow(o));
    if (left.length === 0 && stands) return over(move, held(move));
    if (isAttended('offers', olds)) return close(move);
    if (stands) {
      for (const { id } of move.old) if (!left.some((one) => one.id === id)) movesUnderWay.gone(id);
      return say({ ...move, old: left }, 'both');
    }
    if (move.key === null) return void movesUnderWay.drop(move.id);
    const proof = { by: 'order', id: move.id, key: move.key } as const;
    const end = await findOutAll({ api, venue, owner }, { sent: [proof], since: move.at });
    // It rests, and the exchange's list is still behind.
    if (end.is === 'reached' && end.order?.status === 'open' && exitStands(end.order)) return;
    if (end.is === 'waiting' || (end.is === 'reached' && end.order === null)) return left.length > 0 ? say(move, 'unknown') : undefined;
    if (end.is !== 'reached') exitNeverArrived(move.name);
    if (left.length === 0) return void (close(move), movesUnderWay.drop(move.id));
    over(move, t(end.is === 'reached' ? 'New one gone' : 'New one never there', wordsOf({ ...move, old: left })), true);
  }

  const look = () => {
    if (looking.current || !pageShown()) return;
    looking.current = true;
    void (async () => {
      const moves = movesUnderWay.of(owner);
      const onEngine = moves.some((move) => move.old.some((one) => one.on === 'engine'));
      const [orders, listed] = await Promise.all([venue.openOrders(owner), onEngine ? venue.protections(owner) : null]);
      if (!orders.ok || (listed && !listed.ok)) return;
      const resting = new Set(orders.data.value.map((o) => o.venueClientOrderId?.toLowerCase()));
      const rests = ({ id, on }: LeftExit) =>
        on === 'venue' ? resting.has(id.toLowerCase()) : listed?.data.protections.find((p) => p.id === id)?.status === 'armed';
      for (const move of moves) if (move.id !== asked?.id) await follow(move, orders.data.value, rests);
    })()
      .catch(() => undefined)
      .finally(() => {
        looking.current = false;
      });
  };
  useWhenSet(underWay, look);
  useInterval(look, LOOK_MS);
  useEventListener(typeof window === 'undefined' ? null : window, 'online', look);

  if (!asked) return null;
  const again = () => {
    setAsked(null);
    void press(asked);
  };
  const leave = () => {
    seen.current.delete(asked.id);
    setAsked(null);
  };
  return <SessionFirstSheet onLive={again} onClose={leave} />;
}
