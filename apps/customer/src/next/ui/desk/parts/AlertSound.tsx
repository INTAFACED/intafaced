/**
 * The sound of an alert that rings, and how loud it is. No file to fetch: the browser makes it. A browser lets a page be heard only after somebody pressed
 * something on it, so the first press on the desk opens the sound, and it rests until an alert needs it. From then on it also sounds from a tab behind others.
 */
import { useEffect } from 'react';
import { useStored } from '../core';
import { Switch } from '../look';
import './alert-sound.css';

export const ALERT_SOUND = { on: true, volume: 60 };

export const useAlertSound = () => useStored('alert-sound', ALERT_SOUND);
export const NEEDS_A_PRESS = 'Sound starts after a click on this page';

const TONE_S = 0.14;
const GAP_S = 0.24;
/** So many are heard one after the other. All of them are said. */
const MOST = 5;
/** Another tab of the same browser can hear of it a minute later, when it rests. */
const MINE_MS = 120_000;

let audio: AudioContext | undefined;
let sounding = 0;
/** A press has allowed this page its sound. A page that loads again needs a new one. */
export const mayBeHeard = (): boolean => audio !== undefined;
/** Within two seconds the browser says whether this page may be heard. Where it waits for a press it never answers. */
async function opened(): Promise<AudioContext | null> {
  try {
    const a = (audio ??= new AudioContext());
    if (a.state !== 'running') await Promise.race([a.resume(), new Promise((go) => setTimeout(go, 2_000))]);
    return a.state === 'running' ? a : null;
  } catch {
    return null;
  }
}
function rest(a: AudioContext): void {
  if (sounding === 0 && a.state === 'running') void a.suspend().catch(() => {});
}
/** One short, dry knock with a clear pitch, and nothing that rings on. A fill rises and a refusal falls: this does neither. */
function knock(a: AudioContext, at: number, volume: number): void {
  const loud = 0.5 * (volume / 100) ** 2;
  for (const [pitch, share, lasts] of [
    [1175, 1, TONE_S],
    [3240, 0.35, TONE_S / 4],
  ] as const) {
    const note = a.createOscillator(),
      gain = a.createGain();
    note.type = 'triangle';
    note.frequency.value = pitch;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, loud * share), at + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + lasts);
    note.connect(gain).connect(a.destination);
    note.start(at);
    note.stop(at + lasts);
  }
}
async function play(a: AudioContext, count: number, volume: number): Promise<void> {
  sounding += 1;
  try {
    for (let i = 0; i < count; i++) knock(a, a.currentTime + 0.02 + i * GAP_S, volume);
    await new Promise((go) => setTimeout(go, 1000 * (count * GAP_S + TONE_S)));
  } finally {
    sounding -= 1;
    rest(a);
  }
}
/** Whoever gets its name rings it, and keeps the name while another tab could still hear of it. */
function isMine(name: string): Promise<boolean> {
  const { locks } = navigator;
  if (!locks) return Promise.resolve(true);
  return new Promise((say) => {
    locks
      .request(`alert-sound:${name}`, { ifAvailable: true }, (lock) => {
        say(lock !== null);
        return lock ? new Promise<void>((over) => setTimeout(over, MINE_MS)) : undefined;
      })
      .catch(() => say(true));
  });
}
/** One tone for each, in one tab. `blocked`: nobody has pressed anything on this page yet, so the browser keeps it silent. */
export async function ringAlerts(names: readonly string[], volume: number): Promise<'heard' | 'elsewhere' | 'blocked'> {
  const a = await opened();
  if (!a) return 'blocked';
  const mine = (await Promise.all(names.map(isMine))).filter(Boolean).length;
  if (!mine) {
    rest(a);
    return 'elsewhere';
  }
  await play(a, Math.min(mine, MOST), volume);
  return 'heard';
}
/**
 * Making the sound holds the page for 30 to 40 ms, so it comes after the picture that the press itself waits for. Browsers count a plain timer under a
 * second as part of the press. Where one doesn't, the next press opens the sound that is made by then, inside the press and at no cost.
 */
const AFTER_PRESS_MS = 250;
/** Opens the sound with the first press on the page, and lets it rest at once. */
export function useAlertSoundOpens(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const end = new AbortController();
    let coming = false;
    const open = () => {
      coming = false;
      void opened().then((a) => {
        if (!a) return;
        end.abort();
        rest(a);
      });
    };
    const press = () => {
      if (audio) return open();
      if (coming) return;
      coming = true;
      setTimeout(open, AFTER_PRESS_MS);
    };
    for (const kind of ['pointerup', 'keydown'] as const)
      window.addEventListener(kind, press, { capture: true, passive: true, signal: end.signal });
    return () => end.abort();
  }, [on]);
}

/** The switch, how loud, and how it sounds. */
export function AlertSound() {
  const [{ on, volume }, set] = useAlertSound();
  const hear = (loud: number) => void opened().then((a) => a && play(a, 1, loud));
  return (
    <div className="facts alertSound">
      <Switch
        label="Alert sound"
        on={on}
        change={(next) => {
          set({ on: next, volume });
          if (next) hear(volume);
        }}
      />
      {on ? (
        <>
          <label className="spread">
            Volume
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={volume}
              onChange={(e) => set({ on, volume: Number(e.target.value) })}
              onPointerUp={(e) => hear(Number(e.currentTarget.value))}
              onKeyUp={(e) => e.key.startsWith('Arrow') && hear(Number(e.currentTarget.value))}
            />
          </label>
          <small>
            After a reload, click the page once. In a tab behind others it can come a minute late, and not at all once the browser puts that
            tab to sleep.
          </small>
        </>
      ) : null}
    </div>
  );
}
