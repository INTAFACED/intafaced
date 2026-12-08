import type { VenueFill } from '../../../features/trade/venue-api';
import type { ActionResult } from '../../../features/trade/venue/VenueKit';
import { currentPreferences } from '../../../shared/preferences';
import { playTone } from '../../../shared/tone';
import type { DeskEvents } from '../futures/desk-view';

export type DeskSound = 'ready' | 'filled' | 'refused';

/** Each sound's notes, in hertz, played one after the other. */
const NOTES: Record<DeskSound, readonly number[]> = { ready: [587], filled: [659, 988], refused: [294, 208] };
/** Plays a sound made by the browser, after any still playing; a browser that blocks or has no audio plays nothing. */
function playDeskSound(sound: DeskSound): Promise<void> {
  return playTone(NOTES[sound]);
}

function refused(answer: ActionResult): boolean {
  if (answer.kind === 'refused') return true;
  if (answer.kind !== 'outcome') return false;
  const { outcome } = answer;
  if (!outcome.accepted) return true;
  return outcome.order?.status === 'rejected' || (outcome.legs ?? []).some((leg) => !leg.accepted || leg.order?.status === 'rejected');
}

/**
 * The perp desk's sounds, for the choices the person turned on (Loading, Trading): one when the desk is first ready, one
 * for each order that fills and one for each order refused. The fills the account already had when the desk opened play
 * nothing, nor does a fill or an answer heard before, nor another part of an order whose fill was heard.
 */
export function deskSounds(play: (sound: DeskSound) => unknown = playDeskSound): DeskEvents {
  let readied = false;
  let account: string | null = null;
  let fillsSeen = new Set<string>();
  const ordersFilled = new Set<string>();
  const answersSeen = new WeakSet<ActionResult>();
  const refusalsSeen = new Set<string>();
  const trading = (sound: DeskSound) => {
    if (currentPreferences().soundTrading || ordersFilled.size > 0) play(sound);
  };
  return {
    ready() {
      if (readied) return;
      readied = true;
      if (currentPreferences().soundLoading) play('ready');
    },
    fills(owner: string, fills: readonly VenueFill[]) {
      if (owner !== account) {
        account = owner;
        fillsSeen = new Set(fills.map((fill) => fill.fillId));
        return;
      }
      for (const fill of fills) {
        if (fillsSeen.has(fill.fillId)) continue;
        fillsSeen.add(fill.fillId);
        const order = fill.venueClientOrderId ?? fill.fillId;
        if (ordersFilled.has(order)) continue;
        ordersFilled.add(order);
        trading('filled');
      }
    },
    answered(answer: ActionResult) {
      if (answersSeen.has(answer) || !refused(answer)) return;
      answersSeen.add(answer);
      if (answer.kind === 'outcome') {
        if (refusalsSeen.has(answer.nonce)) return;
        refusalsSeen.add(answer.nonce);
      }
      trading('refused');
    },
  };
}
