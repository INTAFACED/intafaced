/**
 * React hook binding on-device voice capture to a command box with automatic cleanup on close or unmount.
 *
 * First-load law: `voice.ts` and `local-asr.ts` are loaded lazily ONLY on the first microphone press,
 * so Home's initial bundle carries zero speech controller or WASM loader code and never calls
 * `SpeechRecognition.available()` on page load.
 */
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Market } from '../../plug.ts';
import type { LocalVoice } from './voice.ts';
import { canOfferVoice, defaultVoiceLang, type VoiceLang, type VoiceState } from './voice-support.ts';

export interface VoiceHook {
  readonly state: VoiceState;
  readonly toggle: () => void;
  readonly confirmDownload: () => void;
  readonly dismissDownload: () => void;
  readonly setLang: (lang: VoiceLang) => void;
  readonly abort: () => void;
  readonly clearNotice: () => void;
  /** True when either native local speech or the self-hosted in-page fallback can be offered. */
  readonly supported: boolean;
  /** True when both EN and DE are available/downloadable on this browser. */
  readonly multiLang: boolean;
}

export function useVoice(opts: {
  readonly open: boolean;
  readonly markets: readonly Market[];
  readonly onHear: (text: string, alternatives: readonly string[], isFinal: boolean) => void;
}): VoiceHook {
  const hear = useEffectEvent(opts.onHear);
  const marketsRef = useRef(opts.markets);
  marketsRef.current = opts.markets;

  const voiceRef = useRef<LocalVoice | null>(null);
  const loadingRef = useRef<Promise<LocalVoice> | null>(null);
  const langRef = useRef<VoiceLang>(defaultVoiceLang());
  const loadGenRef = useRef(0);

  const [state, setState] = useState<VoiceState>(() => ({
    status: canOfferVoice() ? 'idle' : 'unavailable',
    lang: langRef.current,
    langs: [],
    notice: null,
    downloadPrompt: null,
  }));

  const ensureVoice = useCallback((): Promise<LocalVoice> => {
    if (voiceRef.current) return Promise.resolve(voiceRef.current);
    if (!loadingRef.current) {
      loadingRef.current = import('./voice.ts')
        .then(({ LocalVoice: Ctor }) => {
          const instance = new Ctor(
            {
              onHear: (text, alts, isFinal) => hear(text, alts, isFinal),
              onChange: (next) => setState(next),
            },
            { lang: langRef.current },
          );
          voiceRef.current = instance;
          setState(instance.read());
          return instance;
        })
        .catch((err) => {
          loadingRef.current = null;
          throw err;
        });
    }
    return loadingRef.current;
  }, []);

  const abort = useCallback(() => {
    loadGenRef.current += 1;
    if (voiceRef.current) voiceRef.current.abort();
    else setState((prev) => (prev.status === 'checking' ? { ...prev, status: 'idle', notice: null, downloadPrompt: null } : prev));
  }, []);

  // Never call SpeechRecognition.available() on mount: Chromium builds without a speech service
  // can crash the renderer on that call. Availability is checked only on the first mic press.
  useEffect(() => {
    return () => {
      loadGenRef.current += 1;
      voiceRef.current?.abort();
    };
  }, []);

  // Closing the command box must always turn off the microphone immediately.
  const wasOpen = useRef(opts.open);
  useEffect(() => {
    if (wasOpen.current && !opts.open) abort();
    wasOpen.current = opts.open;
  }, [opts.open, abort]);

  const toggle = useCallback(() => {
    const existing = voiceRef.current;
    if (existing) {
      const st = existing.read().status;
      if (st === 'listening') existing.stop();
      else if (st === 'confirm-download') existing.dismissDownload();
      else if (st === 'downloading' || st === 'checking') existing.abort();
      else void existing.start(marketsRef.current);
      return;
    }
    const gen = ++loadGenRef.current;
    setState((prev) => ({ ...prev, status: 'checking', notice: null, downloadPrompt: null }));
    void ensureVoice().then((v) => {
      if (gen !== loadGenRef.current) return;
      void v.start(marketsRef.current);
    });
  }, [ensureVoice]);

  const confirmDownload = useCallback(() => {
    const gen = ++loadGenRef.current;
    const existing = voiceRef.current;
    if (existing) {
      void existing.confirmDownload(marketsRef.current);
      return;
    }
    void ensureVoice().then((v) => {
      if (gen !== loadGenRef.current) return;
      void v.confirmDownload(marketsRef.current);
    });
  }, [ensureVoice]);

  const dismissDownload = useCallback(() => {
    voiceRef.current?.dismissDownload();
  }, []);

  const setLang = useCallback((lang: VoiceLang) => {
    langRef.current = lang;
    if (voiceRef.current) voiceRef.current.setLang(lang);
    else setState((prev) => ({ ...prev, lang }));
  }, []);

  const clearNotice = useCallback(() => {
    voiceRef.current?.clearNotice();
  }, []);

  return {
    state,
    toggle,
    confirmDownload,
    dismissDownload,
    setLang,
    abort,
    clearNotice,
    supported: state.status !== 'unavailable',
    multiLang: state.langs.length > 1,
  };
}
