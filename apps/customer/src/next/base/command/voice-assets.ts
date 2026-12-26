/**
 * Pinned metadata for the self-hosted on-device speech fallback (MIT-licensed Whisper small + whisper.cpp v1.9.6).
 * Loaded lazily ONLY when the user presses the microphone in a browser without native local speech recognition.
 */
import type { VoiceLang } from './voice-support.ts';

export const VOICE_WORKER_URL = '/voice/worker.js';
export const VOICE_WORKLET_URL = '/voice/capture-worklet.js';
export const VOICE_CPU_WASM_URL = '/voice/whisper-cpu.wasm';
export const VOICE_CACHE_NAME = 'intafaced-voice-v1';

export const VOICE_MODEL = Object.freeze({
  version: 'whisper-small-q5_1-v1.9.6',
  file: 'ggml-small-q5_1.bin',
  url: '/voice/ggml-small-q5_1.bin',
  sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
  bytes: 190_085_487,
  labelMb: 190,
});

/** Public trading terms used as an initial decoding prompt (never contains private account data). */
export const VOICE_PROMPTS: Readonly<Record<VoiceLang, string>> = Object.freeze({
  'en-US': 'Buy, long, short, close, red, green, stop, target, Bitcoin, Ethereum, Solana, Arbitrum, Sui, Avalanche, Chainlink, Dogecoin.',
  'de-DE':
    'Long, short, Bitcoin, Ethereum, Solana, Arbitrum, Sui, Avalanche, Chainlink, Dogecoin, Einstand, Verlierer, Gewinner, Hebel, Prozent, Stopp, Dollar.',
});
