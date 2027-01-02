/** A till owns its sound only while it is on screen. No receipt, account or amount goes into storage. */
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import { useSpeech } from '../../speech/speech.ts';
import type { Plug } from '../../plug.ts';
import { useScreen } from './screen-on.ts';

/** Two strokes, twice: when each begins, and its note. All of it lies between 1 and 5 kHz, where a phone is loudest and a full room is not. */
const STROKES = [
    [0, 1046.5],
    [0.24, 1568],
    [0.9, 1046.5],
    [1.14, 1568],
  ] as const,
  /** What makes it a bell and no whistle: how much higher, and how loud beside the note. */
  PARTS = [
    [1, 0.6],
    [2, 0.35],
    [3, 0.2],
  ] as const,
  FADES_S = 0.85,
  /** The voice waits for the last stroke, or nobody would understand it. */
  VOICE_MS = 1_700;
/** Loud enough for a full café and two seconds long, with no audio file to fetch. The limiter keeps it from rattling. */
export function ring(audio: BaseAudioContext): void {
  const out = audio.createDynamicsCompressor(),
    now = audio.currentTime + 0.01;
  out.threshold.value = -12;
  out.ratio.value = 12;
  out.attack.value = 0.002;
  out.connect(audio.destination);
  for (const [at, pitch] of STROKES)
    for (const [times, loud] of PARTS) {
      const note = audio.createOscillator(),
        volume = audio.createGain(),
        from = now + at;
      note.frequency.value = pitch * times;
      volume.gain.setValueAtTime(0.0001, from);
      volume.gain.exponentialRampToValueAtTime(loud, from + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, from + FADES_S);
      note.connect(volume).connect(out);
      note.start(from);
      note.stop(from + FADES_S + 0.02);
    }
}

export function useTillSound(active: boolean, plug: Pick<Plug, 'kept'>) {
  useScreen(active);
  const { say } = useSpeech();
  const preference = useMemo(() => plug.kept?.('till-sound', true), [plug]),
    [on, set] = useState(() => {
      const saved = preference?.read();
      return saved?.is !== 'known' || saved.value !== false;
    }),
    [blocked, block] = useState(false),
    // Turns true when it can be heard again, as after a sleep, so that what came meanwhile is said then.
    [running, run] = useState(false),
    pressed = useRef(false),
    later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    audio = useRef<AudioContext | null>(null),
    speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = () => {
    clearTimeout(later.current);
    if (speaking.current) {
      window.speechSynthesis.cancel();
      speaking.current = null;
    }
  };
  useEffect(() => {
    const quiet = () => {
      if (document.hidden) stop();
      else {
        const a = audio.current;
        if (a && a.state !== 'running' && a.state !== 'closed') void a.resume().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', quiet);
    return () => {
      document.removeEventListener('visibilitychange', quiet);
      stop();
      const a = audio.current;
      audio.current = null;
      if (a) {
        a.onstatechange = null;
        void a.close().catch(() => {});
      }
    };
  }, []);
  // Called during a real press, before opening the shop, checking a PIN or asking for a code.
  function unlock(): void {
    pressed.current = true;
    try {
      const a = (audio.current ??= new AudioContext());
      const changed = () => {
        if (a !== audio.current) return;
        block(a.state !== 'running');
        run(a.state === 'running');
      };
      a.onstatechange = changed;
      changed();
      if (a.state !== 'running') void a.resume().then(changed, changed);
      window.speechSynthesis?.getVoices();
    } catch {
      block(true);
    }
  }
  const press = useEffectEvent(() => {
    // That press was for the sound itself.
    if (!pressed.current && audio.current?.state !== 'running') unlock();
    pressed.current = false;
  });
  // A browser gives the sound back only for a press, also where the phone threw the page away in its sleep. Any press at the till will do.
  useEffect(() => {
    if (!active || !on) return;
    document.addEventListener('click', press);
    return () => document.removeEventListener('click', press);
  }, [active, on]);
  function play(text: string, language: string): void {
    if (!on || document.hidden) return;
    const a = audio.current;
    if (a?.state !== 'running') return block(true);
    try {
      ring(a);
    } catch {
      block(true);
      return;
    }
    // Where a phone can, it also shakes in the apron.
    navigator.vibrate?.([400, 150, 400, 150, 400]);
    // An unspecified voice can send text to a service or use the phone's default language.
    const speech = window.speechSynthesis;
    if (!speech) return;
    try {
      const voice = speech.getVoices().find((v) => v.localService && v.lang.split(/[-_]/)[0]?.toLowerCase() === language);
      if (!voice) return;
      const line = new SpeechSynthesisUtterance(text);
      line.voice = voice;
      line.lang = voice.lang;
      line.onend = line.onerror = () => {
        if (speaking.current === line) speaking.current = null;
      };
      clearTimeout(later.current);
      later.current = setTimeout(() => {
        speaking.current = line;
        speech.speak(line);
      }, VOICE_MS);
    } catch {
      // The tone and the visible receipt still work without installed speech.
    }
  }
  const toggle = () => {
    if (on) stop();
    else unlock();
    set(!on);
    preference?.set(!on);
  };
  return {
    play,
    running,
    // Consume muted receipts, but let the next fresh book retry after a phone wakes.
    ready: () => !on || audio.current?.state === 'running',
    unlock: on ? unlock : undefined,
    controls: (
      <p>
        <button type="button" className="till-edit" role="switch" aria-label={say('Till sound')} aria-checked={on} onClick={toggle}>
          {say(on ? 'Sound on' : 'Sound off')}
        </button>
        {on && blocked ? (
          <>
            {' '}
            ·{' '}
            <button type="button" className="till-edit" onClick={unlock}>
              {say('Sound blocked. Tap to enable')}
            </button>
          </>
        ) : null}
      </p>
    ),
  };
}
