/**
 * Desk integration for ONE LINE (`plug.lines`): reads the single winning line from `plug.lines` (behind the off-by-default
 * `one-line` switch), routes it cleanly to either the ticket or the positions strip (`deskSlotOf`), and carries out its
 * single button press through the desk's existing confirmation flows (never sending an order or moving money directly).
 */
import { useSyncExternalStore } from 'react';
import { deskSlotOf, isDraft, isMoneyMove, isOpen, urgencyOf } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { cover, veil } from '../../base/veil.ts';
import type { Draft, Live, Plug, Position, Preview } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { useFeed, usePlug, useShell, val, type Popup } from './core';

const NO_LINE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

/** Read the winning one-line verdict for one desk slot (`'ticket'` or `'positions'`), or `null` when calm or switched off. */
export function useDeskOneLine(slot: 'ticket' | 'positions', draft?: Draft | null, preview?: Preview | null): Line | null {
  const p = usePlug();
  const active = Boolean(p.lines?.on && p.mode !== 'watching');
  const feed = useFeed(active && p.lines ? p.lines.now : NO_LINE);
  if (!active || !p.lines) return null;
  const line = slot === 'ticket' && draft && p.lines.withDraft ? p.lines.withDraft(draft, preview) : (val(feed) ?? null);
  return line && deskSlotOf(line) === slot ? line : null;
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
    shell.review(press);
    return;
  }
  if (isMoneyMove(press)) {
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
        if (pos) shell.popup({ edit: pos });
        else shell.go('desk', press.market);
        return;
      }
      case 'walk':
        shell.popup('risk');
        return;
      case 'day-limit':
        shell.popup('search', press.most ? `day limit ${press.most}` : 'day limit ');
        return;
      case 'money':
        shell.go('money', undefined, press.part);
        return;
    }
  }
}

/** Inline single sentence + button for the desk ticket's `.orderAction small` slot, matching `.draftImpact` height and style. */
export function TicketOneLine({ line }: { line: Line }) {
  const p = usePlug();
  const shell = useShell();
  const positions = val(useFeed(p.positions));
  const hidden = useSyncExternalStore(veil.watch, veil.on);
  const words = hidden ? cover(line.words) : line.words;
  const button = line.button ? (hidden ? cover(line.button) : line.button) : null;
  const urgent = urgencyOf(line) === 'forced' || urgencyOf(line) === 'unprotected';

  return (
    <>
      <span className={urgent ? 'impactMark' : undefined}>{words}</span>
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
