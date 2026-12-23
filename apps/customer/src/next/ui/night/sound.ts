/** The alarm, made of notes right here, so that nothing has to load. A browser lets a page sound only after somebody pressed something. */
let context: AudioContext | null = null;
let wanted = false;
let broken = false;
const ears = new Set<() => void>();
const tell = (): void => {
  for (const ear of ears) ear();
};

/** Three notes, a pause, three notes. */
function play(notes: readonly number[], loud: number): void {
  if (context?.state !== 'running') return;
  const from = context.currentTime + 0.02;
  for (const [i, hertz] of notes.entries()) {
    const at = from + (i % 3) * 0.22 + Math.floor(i / 3) * 1.1;
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.frequency.value = hertz;
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(loud, at + 0.02);
    level.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    tone.connect(level).connect(context.destination);
    tone.start(at);
    tone.stop(at + 1);
  }
}

export type Heard = 'on' | 'off' | 'broken';
const SOUNDS_WITHIN = 1_500;
export const sound = {
  read: (): Heard => (wanted && context?.state === 'running' ? 'on' : broken ? 'broken' : 'off'),
  onChange(ear: () => void): () => void {
    ears.add(ear);
    return () => ears.delete(ear);
  },
  async turnOn(): Promise<boolean> {
    try {
      if (context === null) {
        context = new AudioContext();
        context.onstatechange = tell;
      }
      // Without a press this would wait for ever.
      await Promise.race([context.resume(), new Promise((done) => setTimeout(done, SOUNDS_WITHIN))]);
      wanted = context.state === 'running';
    } catch {
      wanted = false;
    }
    broken = !wanted;
    if (wanted) play([784], 0.08);
    tell();
    return wanted;
  },
  turnOff(): void {
    wanted = false;
    tell();
  },
  ring(): void {
    if (wanted) play([784, 988, 1175, 784, 988, 1175], 0.3);
  },
};
