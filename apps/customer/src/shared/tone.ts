/**
 * A short tone the browser makes itself: each note, in hertz, played one after the other, after any still playing. A
 * browser that blocks or has no audio plays nothing. The perp desk's sounds and the alert pop-up play through it.
 */
const NOTE_SECONDS = 0.11;
const LOUDNESS = 0.12;
/** A browser that holds audio back until a press would play a sound late; one later than this is dropped. */
const LATE_MS = 1_000;

let audio: AudioContext | null = null;
let freeAt = 0;

export async function playTone(notes: readonly number[]): Promise<void> {
  try {
    if (typeof AudioContext === 'undefined') return;
    // A page no one has pressed yet plays nothing: the browser holds its audio until a press. Its audio is not made
    // either, which would cost the opening desk its time.
    if (navigator.userActivation?.hasBeenActive === false) return;
    audio ??= new AudioContext();
    const output = audio;
    if (output.state !== 'running') {
      const asked = performance.now();
      await output.resume();
      if (performance.now() - asked > LATE_MS) return;
    }
    let at = Math.max(output.currentTime, freeAt);
    for (const hertz of notes) {
      const note = output.createOscillator();
      const level = output.createGain();
      note.type = 'triangle';
      note.frequency.value = hertz;
      level.gain.setValueAtTime(LOUDNESS, at);
      level.gain.exponentialRampToValueAtTime(0.001, at + NOTE_SECONDS);
      note.connect(level).connect(output.destination);
      note.start(at);
      at += NOTE_SECONDS;
      note.stop(at);
    }
    freeAt = at;
  } catch {
    return;
  }
}

/** The alert pop-up's tone. */
export const ALERT_TONE: readonly number[] = [880, 1175, 880];
