const NOTE_SECONDS = 0.11;
const LOUDNESS = 0.12;
const LATE_MS = 1_000;

let audio: AudioContext | null = null;
let freeAt = 0;

export async function playTone(notes: readonly number[]): Promise<void> {
  try {
    if (typeof AudioContext === 'undefined') return;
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

export const ALERT_TONE: readonly number[] = [880, 1175, 880];
