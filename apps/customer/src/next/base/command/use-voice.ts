/** React hook binding `LocalVoice` to a command box with automatic cleanup on close or unmount. */
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Market } from '../../plug.ts';
import { LocalVoice, type VoiceLang, type VoiceState } from './voice.ts';

export interface VoiceHook {
  readonly state: VoiceState;
  readonly toggle: () => void;
  readonly confirmDownload: () => void;
  readonly dismissDownload: () => void;
  readonly setLang: (lang: VoiceLang) => void;
  readonly abort: () => void;
  readonly clearNotice: () => void;
  /** True when the browser exposes true on-device speech recognition (`ready`, `downloadable`, `confirm-download`, `downloading`, `listening`). */
  readonly supported: boolean;
  /** True when both EN and DE packs are available/downloadable on this browser. */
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
  const [state, setState] = useState<VoiceState>(() => {
    const v = new LocalVoice({
      onHear: (text, alts, isFinal) => hear(text, alts, isFinal),
      onChange: (next) => setState(next),
    });
    voiceRef.current = v;
    return v.read();
  });

  // Probe on-device availability once on mount and abort cleanly on unmount.
  useEffect(() => {
    const v = voiceRef.current;
    if (!v) return;
    void v.probe();
    return () => v.abort();
  }, []);

  // Closing the command box must always turn off the microphone immediately without cancelling the initial closed-state probe.
  const wasOpen = useRef(opts.open);
  useEffect(() => {
    if (wasOpen.current && !opts.open) voiceRef.current?.abort();
    wasOpen.current = opts.open;
  }, [opts.open]);

  const toggle = useCallback(() => {
    const v = voiceRef.current;
    if (!v) return;
    const st = v.read().status;
    if (st === 'listening') v.stop();
    else if (st === 'confirm-download') v.dismissDownload();
    else if (st === 'downloading') v.abort();
    else void v.start(marketsRef.current);
  }, []);

  const confirmDownload = useCallback(() => {
    void voiceRef.current?.confirmDownload(marketsRef.current);
  }, []);

  const dismissDownload = useCallback(() => {
    voiceRef.current?.dismissDownload();
  }, []);

  const setLang = useCallback((lang: VoiceLang) => {
    voiceRef.current?.setLang(lang);
  }, []);

  const abort = useCallback(() => {
    voiceRef.current?.abort();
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
    supported: state.status !== 'unavailable' && state.status !== 'checking',
    multiLang: state.langs.length > 1,
  };
}
