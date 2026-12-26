/**
 * Tiny zero-side-effect capability probe for on-device voice.
 *
 * Kept separate from `voice.ts` and `local-asr.ts` so the first load of Home ships neither
 * the speech controller nor the in-page WASM loader, and NEVER calls `SpeechRecognition.available()`
 * on page load (which can crash Chromium builds that lack a speech service).
 */

export type VoiceLang = 'en-US' | 'de-DE';

export type VoiceStatus = 'idle' | 'checking' | 'ready' | 'downloadable' | 'confirm-download' | 'downloading' | 'listening' | 'unavailable';

export interface VoiceDownloadPrompt {
  readonly text: string;
  readonly failed: boolean;
}

export interface VoiceState {
  readonly status: VoiceStatus;
  readonly lang: VoiceLang;
  /** Languages supported on-device by this browser (`en-US`, `de-DE`). Empty when unavailable. */
  readonly langs: readonly VoiceLang[];
  /** Plain-language notice when unavailable, downloading, transcribing, or an error occurred. */
  readonly notice: string | null;
  /** Non-modal confirmation before any on-device voice pack download starts. */
  readonly downloadPrompt: VoiceDownloadPrompt | null;
}

/** Default language from browser locale, falling back to English. */
export function defaultVoiceLang(locale?: string): VoiceLang {
  const raw = locale ?? (typeof navigator !== 'undefined' ? navigator.language : '');
  return /^de\b/i.test(raw) ? 'de-DE' : 'en-US';
}

function readGlobalFn(name: string): ((...args: never[]) => unknown) | null {
  const v: unknown = Reflect.get(globalThis, name);
  return typeof v === 'function' ? (v as (...args: never[]) => unknown) : null;
}

/** Pure prototype check for browsers exposing the Web Speech API's `processLocally` local mode. */
export function hasNativeLocalSpeechApi(): boolean {
  const Ctor = readGlobalFn('SpeechRecognition') ?? readGlobalFn('webkitSpeechRecognition');
  if (!Ctor || typeof Reflect.get(Ctor, 'available') !== 'function') return false;
  const proto: unknown = Ctor.prototype;
  return typeof proto === 'object' && proto !== null && 'processLocally' in proto;
}

/** Pure capability check for the self-hosted in-page WASM/WebGPU speech fallback (Brave, Firefox, Safari). */
export function hasInPageSpeechApi(): boolean {
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') return false;
  if (typeof crypto === 'undefined' || !crypto.subtle) return false;
  if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') return false;
  return typeof AudioContext === 'function' || typeof Reflect.get(globalThis, 'webkitAudioContext') === 'function';
}

/** True when either native local speech or the self-hosted in-page fallback can be offered on first press. */
export function canOfferVoice(): boolean {
  return hasNativeLocalSpeechApi() || hasInPageSpeechApi();
}
