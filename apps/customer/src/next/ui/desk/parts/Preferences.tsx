import { LOSS_LEVERAGE } from '../../../base/loss.ts';
import { useStored } from '../core';

export const defaults = {
  kind: 'market' as 'market' | 'limit',
  leverage: LOSS_LEVERAGE,
  sizes: [10, 25, 50, 100],
  sounds: false,
};
export const useTicketOptions = () => useStored('order-preferences', defaults);

// Never ask for audio permission during a trade. The switch unlocks sound.
let audio: AudioContext | undefined;
export function chime(kind: 'fill' | 'refused') {
  try {
    const a = (audio ??= new AudioContext());
    if (a.state === 'suspended') void a.resume().catch(() => {});
    const note = a.createOscillator(),
      volume = a.createGain(),
      now = a.currentTime;
    note.frequency.value = kind === 'fill' ? 660 : 330;
    note.frequency.exponentialRampToValueAtTime(kind === 'fill' ? 880 : 247, now + 0.08);
    volume.gain.setValueAtTime(0.0001, now);
    volume.gain.exponentialRampToValueAtTime(0.035, now + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    note.connect(volume).connect(a.destination);
    note.start(now);
    note.stop(now + 0.2);
  } catch {
    /* Audio is optional. */
  }
}
