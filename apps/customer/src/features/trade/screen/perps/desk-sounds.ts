import type { VenueFill } from '../../venue-api';
import type { ActionResult } from '../../venue/VenueKit';
import { currentPreferences } from '../../../../shared/preferences';
import { playTone } from '../../../../shared/tone';
import type { DeskEvents } from '../futures/desk-view';

export type DeskSound = 'ready' | 'filled' | 'refused';

const NOTES: Record<DeskSound, readonly number[]> = { ready: [587], filled: [659, 988], refused: [294, 208] };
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

export function deskSounds(play: (sound: DeskSound) => unknown = playDeskSound): DeskEvents {
  let readied = false;
  let account: string | null = null;
  let fillsSeen = new Set<string>();
  const ordersFilled = new Set<string>();
  const answersSeen = new WeakSet<ActionResult>();
  const refusalsSeen = new Set<string>();
  const trading = (sound: DeskSound) => {
    if (currentPreferences().soundTrading) play(sound);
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
