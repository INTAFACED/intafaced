/** A till owns its sound only while it is on screen. No receipt, account or amount goes into storage. */
import { useEffect, useMemo, useRef, useState } from 'react';

import { useSpeech } from '../../speech/speech.ts';
import type { Plug } from '../../plug.ts';

/** The same short rise and fade as a fill on the desk, with no audio file to fetch. */
function ring(audio: AudioContext): void {
  const note = audio.createOscillator(),
    volume = audio.createGain(),
    now = audio.currentTime;
  note.frequency.value = 880;
  note.frequency.exponentialRampToValueAtTime(1320, now + 0.08);
  volume.gain.setValueAtTime(0.0001, now);
  volume.gain.exponentialRampToValueAtTime(0.12, now + 0.012);
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
  note.connect(volume).connect(audio.destination);
  note.start(now);
  note.stop(now + 0.24);
}

/** A hidden page loses the wake lock. A late grant still belongs to the visit that requested it. */
function useScreen(active: boolean): void {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined,
      turn = 0;
    const release = () => {
      turn++;
      void lock?.release().catch(() => {});
      lock = undefined;
    };
    const take = async () => {
      release();
      if (document.hidden) return;
      const mine = turn;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (mine !== turn) await got.release();
        else lock = got;
      } catch {
        // The device may be saving power.
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      release();
    };
  }, [active]);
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
    audio = useRef<AudioContext | null>(null),
    speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = () => {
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
    try {
      const a = (audio.current ??= new AudioContext());
      const changed = () => {
        if (a === audio.current) block(a.state !== 'running');
      };
      a.onstatechange = changed;
      changed();
      if (a.state !== 'running') void a.resume().then(changed, changed);
      window.speechSynthesis?.getVoices();
    } catch {
      block(true);
    }
  }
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
    // An unspecified voice can send text to a service or use the phone's default language.
    const speech = window.speechSynthesis;
    if (!speech) return;
    try {
      const voice = speech.getVoices().find((v) => v.localService && v.lang.split(/[-_]/)[0]?.toLowerCase() === language);
      if (!voice) return;
      const line = new SpeechSynthesisUtterance(text);
      line.voice = voice;
      line.lang = voice.lang;
      speaking.current = line;
      line.onend = line.onerror = () => {
        if (speaking.current === line) speaking.current = null;
      };
      speech.speak(line);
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
