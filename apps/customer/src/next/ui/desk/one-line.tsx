/**
 * Desk integration for ONE LINE (`plug.lines`): reads the single winning line from `plug.lines` (behind the off-by-default
 * `one-line` switch), enforces one sentence on the desk at a time between the order form and the positions strip
 * (when the order form shows its own line, the strip stays silent unless the strip's is strictly more urgent — in which
 * case the order form's waits), and carries out its single button press through the desk's existing confirmation flows.
 */
import { useEffect, useId, useSyncExternalStore } from 'react';
import { coversRest } from '../../base/cover.ts';
import { limitAsked } from '../../base/day-limit.ts';
import { deskSlotOf, isDraft, isMoneyMove, isOpen, urgencyOf } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { cover, veil } from '../../base/veil.ts';
import type { Draft, Live, Plug, Position, Preview } from '../../plug.ts';
import type { Line, Urgency } from '../../plug/lines.ts';
import { useFeed, usePlug, useShell, val, type Popup } from './core';

const NO_LINE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

/** Strict urgency rank matching `base/one-line.ts` (lower number = more urgent). */
export const DESK_URGENCY_RANK: Readonly<Record<Urgency, number>> = {
  forced: 0,
  unprotected: 1,
  'day-limit': 2,
  'safe-money': 3,
  win: 4,
  told: 5,
};

interface DeskClaimStore {
  readonly claims: Map<string, number>;
  readonly listeners: Set<() => void>;
  best: number;
}

const DESK_CLAIMS = new WeakMap<Plug, DeskClaimStore>();

function storeFor(p: Plug): DeskClaimStore {
  let store = DESK_CLAIMS.get(p);
  if (!store) {
    store = { claims: new Map(), listeners: new Set(), best: Infinity };
    DESK_CLAIMS.set(p, store);
  }
  return store;
}

function recompute(store: DeskClaimStore): void {
  let best = Infinity;
  for (const rank of store.claims.values()) {
    if (rank < best) best = rank;
  }
  if (best === store.best) return;
  store.best = best;
  for (const fn of store.listeners) fn();
}

/** Pure coordinator helper (also unit-tested directly) for publishing or clearing an active order-form line claim. */
export function setDeskTicketClaim(p: Plug, id: string, rank: number | null): void {
  const store = storeFor(p);
  if (rank === null) {
    if (!store.claims.delete(id)) return;
  } else {
    if (store.claims.get(id) === rank) return;
    store.claims.set(id, rank);
  }
  recompute(store);
}

/** Current most-urgent order-form claim rank on this desk (`Infinity` when no order form is showing a line). */
export function readDeskTicketClaim(p: Plug): number {
  return DESK_CLAIMS.get(p)?.best ?? Infinity;
}

/**
 * Resolve which desk surface may speak so at most ONE sentence appears on the desk at once:
 * - When the order form has a line of rank `ticketRank` and the positions strip has a line of rank `stripRank`:
 *   - If `stripRank < ticketRank` (strip is strictly more urgent), strip speaks and the order form waits.
 *   - Otherwise, the order form speaks and the strip stays silent.
 */
export function deskStripYieldsToTicket(stripLine: Line | null, ticketRank: number): boolean {
  if (!stripLine) return false;
  if (!Number.isFinite(ticketRank)) return false;
  return ticketRank <= DESK_URGENCY_RANK[urgencyOf(stripLine)];
}

/** Whether an order-form line of `ticketRank` must wait because the positions strip holds a strictly more urgent line. */
export function deskTicketWaitsForStrip(stripLine: Line | null, ticketRank: number | null): boolean {
  if (!stripLine || ticketRank === null) return false;
  return DESK_URGENCY_RANK[urgencyOf(stripLine)] < ticketRank;
}

function useDeskTicketClaimRank(p: Plug): number {
  return useSyncExternalStore(
    (onStoreChange) => {
      const store = storeFor(p);
      store.listeners.add(onStoreChange);
      return () => {
        store.listeners.delete(onStoreChange);
      };
    },
    () => readDeskTicketClaim(p),
    () => Infinity,
  );
}

/** Raw winning one-line verdict for a desk slot before cross-panel arbitration. */
function useRawDeskOneLine(slot: 'ticket' | 'positions', draft?: Draft | null, preview?: Preview | null): Line | null {
  const p = usePlug();
  const active = Boolean(p.lines?.on && p.mode !== 'watching');
  const feed = useFeed(active && p.lines ? p.lines.now : NO_LINE);
  if (!active || !p.lines) return null;
  const line = slot === 'ticket' && draft && p.lines.withDraft ? p.lines.withDraft(draft, preview) : (val(feed) ?? null);
  return line && deskSlotOf(line) === slot ? line : null;
}

/**
 * Read the winning one-line verdict for one desk slot (`'ticket'` or `'positions'`), or `null` when calm, switched off,
 * or yielded to a more urgent / active order-form line so the desk shows at most one sentence at a time.
 */
export function useDeskOneLine(slot: 'ticket' | 'positions', draft?: Draft | null, preview?: Preview | null): Line | null {
  const p = usePlug();
  const raw = useRawDeskOneLine(slot, draft, preview);
  const ticketRank = useDeskTicketClaimRank(p);
  if (slot === 'positions' && deskStripYieldsToTicket(raw, ticketRank)) return null;
  return raw;
}

/**
 * Coordinate an order form's own status line (e.g. `orderLine`, `deskLine`, or `impactNotice`) with the positions strip:
 * - Returns `true` when the order form may show its line (and silences the positions strip while active).
 * - Returns `false` when the positions strip holds a strictly more urgent line so the order form's line waits.
 */
export function useDeskTicketGate(ticketRank: number | null): boolean {
  const p = usePlug();
  const id = useId();
  const stripLine = useRawDeskOneLine('positions');
  const waits = deskTicketWaitsForStrip(stripLine, ticketRank);
  const activeRank = ticketRank !== null && !waits ? ticketRank : null;
  useEffect(() => {
    setDeskTicketClaim(p, id, activeRank);
    return () => setDeskTicketClaim(p, id, null);
  }, [p, id, activeRank]);
  return !waits;
}

/** Carry out the single button press on the desk: always prepares or opens the usual confirmation, never sends directly. */
export function runDeskLinePress(
  line: Line,
  p: Plug,
  shell: {
    review(d: Draft): void;
    go(page: import('../../base/house').Room, market?: string, part?: string): void;
    popup(modal: Popup | null, text?: string): void;
  },
  positions: readonly Position[] | undefined,
): void {
  const press = line.press;
  if (!press || (isOpen(press) && press.open === 'dismiss')) {
    p.lines?.dismiss(line);
    return;
  }
  if (isDraft(press)) {
    if (press.do === 'protect' && press.stop !== 'keep' && press.stop !== 'none' && press.stop !== 'entry') {
      const pos = positions?.find((one) => one.market === press.market);
      if (pos && !coversRest(pos, press)) {
        shell.popup({ edit: pos, stop: press.stop });
        return;
      }
    }
    shell.review(press);
    return;
  }
  if (isMoneyMove(press)) {
    if (press.do === 'move' && press.from === 'trading' && (press.to === 'wallet' || press.to === 'spending') && press.amount !== 'all') {
      shell.go('money', undefined, `safe:${press.to}:${press.amount}`);
      return;
    }
    shell.go('money', undefined, press.do === 'send' ? 'send' : press.from === 'trading' && press.to === 'wallet' ? 'withdraw' : 'move');
    return;
  }
  if (isOpen(press)) {
    switch (press.open) {
      case 'safe-money':
        shell.go('money', undefined, 'safe');
        return;
      case 'desk':
        shell.go('desk', press.market);
        return;
      case 'stop': {
        const pos = positions?.find((one) => one.market === press.market);
        if (pos) shell.popup({ edit: pos, ...(press.at ? { stop: press.at } : {}) });
        else shell.go('desk', press.market);
        return;
      }
      case 'walk':
        shell.popup('leave');
        return;
      case 'borrow':
        shell.go('more', undefined, 'borrow');
        return;
      case 'day-limit':
        shell.popup('search', limitAsked(press));
        return;
      case 'money':
        shell.go('money', undefined, press.part);
        return;
    }
  }
}

/** Inline single sentence + button for the desk ticket's `.orderAction small` slot, matching `.draftImpact` white text & underlined link. */
export function TicketOneLine({ line }: { line: Line }) {
  const p = usePlug();
  const shell = useShell();
  const positions = val(useFeed(p.positions));
  const hidden = useSyncExternalStore(veil.watch, veil.on);
  const words = hidden ? cover(line.words) : line.words;
  const button = line.button ? (hidden ? cover(line.button) : line.button) : null;

  return (
    <>
      <span>{words}</span>
      {button && (
        <>
          {' '}
          <button type="button" className="impactCut" onClick={() => runDeskLinePress(line, p, shell, positions)}>
            {button}
          </button>
        </>
      )}
    </>
  );
}
