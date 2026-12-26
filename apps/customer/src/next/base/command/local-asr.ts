/**
 * Lazy-loaded client bridge for INTAFACED's self-hosted on-device speech fallback (whisper.cpp v1.9.6).
 *
 * Used ONLY when the browser has no native local SpeechRecognition (e.g. Brave out-of-the-box).
 * Audio is captured locally via getUserMedia, downsampled to 16 kHz mono PCM, and transcribed inside
 * a dedicated same-origin Worker (/voice/worker.js). Audio never leaves the computer.
 */
import { VOICE_CACHE_NAME, VOICE_CPU_WASM_URL, VOICE_MODEL, VOICE_PROMPTS, VOICE_WORKER_URL, VOICE_WORKLET_URL } from './voice-assets.ts';
import type { VoiceLang } from './voice-support.ts';

export interface InPageCaptureSession {
  stop(): void;
  abort(): void;
}

export interface InPageVoiceBackend {
  readonly modelLabelMb: number;
  isServed?(): Promise<boolean>;
  isCached(): Promise<boolean>;
  prepare(onProgress?: (pct: number | null) => void): Promise<void>;
  cancelPrepare(): void;
  startCapture(opts: {
    readonly lang: VoiceLang;
    readonly isAborted?: () => boolean;
    readonly onListening: () => void;
    readonly onUnderstanding: () => void;
    readonly onResult: (text: string) => void;
    readonly onError: (code: 'not-allowed' | 'audio-capture' | 'no-speech' | 'failed') => void;
  }): Promise<InPageCaptureSession>;
}

const TARGET_RATE = 16_000;
const MAX_CAPTURE_MS = 20_000;
const NO_SPEECH_TIMEOUT_MS = 7_500;
const TRAILING_SILENCE_MS = 1_050;
const MIN_SPEECH_RMS = 0.012;
const NOISE_MULTIPLIER = 3.0;
const SPEECH_MIN_FRAMES = 3;

/** Linearly resample mono PCM float samples from `fromRate` to `TARGET_RATE` (16 kHz). */
export function resampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  if (!input.length || fromRate === TARGET_RATE) return input;
  const ratio = fromRate / TARGET_RATE;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[Math.min(input.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function mergeChunks(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function rmsOf(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function mapMediaError(err: unknown): 'not-allowed' | 'audio-capture' | 'failed' {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'not-allowed';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'NotReadableError') return 'audio-capture';
  return 'failed';
}

interface WorkerMsg {
  readonly type: string;
  readonly id?: number;
  readonly text?: string;
  readonly loaded?: number;
  readonly total?: number;
  readonly error?: string;
}

class SharedWorkerEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private reqId = 0;
  private pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>();
  private progressCb: ((pct: number | null) => void) | null = null;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(VOICE_WORKER_URL, { type: 'module' });
    w.addEventListener('message', (ev: MessageEvent<WorkerMsg>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        const pct = msg.total && msg.total > 0 ? Math.min(100, Math.round(((msg.loaded ?? 0) / msg.total) * 100)) : null;
        this.progressCb?.(pct);
        return;
      }
      if (msg.type === 'result' && typeof msg.id === 'number') {
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter.resolve(msg.text ?? '');
        }
        return;
      }
      if (msg.type === 'error' && typeof msg.id === 'number') {
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter.reject(new Error(msg.error ?? 'Voice transcription failed'));
        }
      }
    });
    w.addEventListener('error', (ev) => {
      const err = new Error(ev.message || 'Voice worker error');
      for (const waiter of this.pending.values()) waiter.reject(err);
      this.pending.clear();
      this.reset();
    });
    this.worker = w;
    return w;
  }

  private reset(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore terminate errors.
      }
      this.worker = null;
    }
    this.ready = null;
    this.progressCb = null;
  }

  cancelPrepare(): void {
    if (this.ready && !this.isPrepared) this.reset();
  }

  private isPrepared = false;

  async prepare(onProgress?: (pct: number | null) => void): Promise<void> {
    this.progressCb = onProgress ?? null;
    if (this.ready) return this.ready;
    const w = this.ensureWorker();
    this.ready = new Promise<void>((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerMsg>): void => {
        if (ev.data.type === 'ready') {
          this.isPrepared = true;
          cleanup();
          resolve();
        } else if (ev.data.type === 'error' && ev.data.id == null) {
          cleanup();
          this.reset();
          reject(new Error(ev.data.error ?? 'Voice model failed to load'));
        }
      };
      const onErr = (ev: ErrorEvent): void => {
        cleanup();
        this.reset();
        reject(new Error(ev.message || 'Voice worker failed to start'));
      };
      const cleanup = (): void => {
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      w.postMessage({
        type: 'init',
        modelUrl: VOICE_MODEL.url,
        modelSha256: VOICE_MODEL.sha256,
        modelBytes: VOICE_MODEL.bytes,
        cacheName: VOICE_CACHE_NAME,
      });
    });
    return this.ready;
  }

  async transcribe(pcm16k: Float32Array, lang: VoiceLang): Promise<string> {
    await this.prepare();
    const w = this.ensureWorker();
    const id = ++this.reqId;
    const copy = new Float32Array(pcm16k.length);
    copy.set(pcm16k);
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage(
        {
          type: 'transcribe',
          id,
          lang,
          prompt: VOICE_PROMPTS[lang],
          pcm: copy.buffer,
        },
        [copy.buffer],
      );
    });
  }
}

let sharedEngine: SharedWorkerEngine | null = null;
function getSharedEngine(): SharedWorkerEngine {
  sharedEngine ??= new SharedWorkerEngine();
  return sharedEngine;
}

export function createBrowserInPageVoice(): InPageVoiceBackend {
  return {
    modelLabelMb: VOICE_MODEL.labelMb,

    async isServed(): Promise<boolean> {
      try {
        const [modelRes, wasmRes] = await Promise.all([
          fetch(VOICE_MODEL.url, { method: 'HEAD', credentials: 'same-origin' }),
          fetch(VOICE_CPU_WASM_URL, { method: 'HEAD', credentials: 'same-origin' }),
        ]);
        if (!modelRes.ok || !wasmRes.ok) return false;
        const modelType = modelRes.headers.get('content-type')?.toLowerCase() ?? '';
        const modelLen = Number(modelRes.headers.get('content-length'));
        const wasmType = wasmRes.headers.get('content-type')?.toLowerCase() ?? '';
        if (modelType.includes('text/html') || wasmType.includes('text/html')) return false;
        return modelLen === VOICE_MODEL.bytes && wasmType.includes('wasm');
      } catch {
        return false;
      }
    },

    async isCached(): Promise<boolean> {
      try {
        if (typeof caches === 'undefined') return false;
        const cache = await caches.open(VOICE_CACHE_NAME);
        const hit = await cache.match(VOICE_MODEL.url);
        return Boolean(hit);
      } catch {
        return false;
      }
    },

    async prepare(onProgress?: (pct: number | null) => void): Promise<void> {
      await getSharedEngine().prepare(onProgress);
    },

    cancelPrepare(): void {
      sharedEngine?.cancelPrepare();
    },

    async startCapture(opts): Promise<InPageCaptureSession> {
      const engine = getSharedEngine();
      await engine.prepare();
      if (opts.isAborted?.()) return { stop: () => undefined, abort: () => undefined };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        if (!opts.isAborted?.()) opts.onError(mapMediaError(err));
        return { stop: () => undefined, abort: () => undefined };
      }
      if (opts.isAborted?.()) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {}
        }
        return { stop: () => undefined, abort: () => undefined };
      }

      const AudioCtx = (
        typeof AudioContext === 'function' ? AudioContext : Reflect.get(globalThis, 'webkitAudioContext')
      ) as typeof AudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const chunks: Float32Array[] = [];
      let stopped = false;
      let aborted = false;
      let heardSpeech = false;
      let speechFrames = 0;
      let noiseFloor = 0.004;
      const startedAt = performance.now();
      let lastSpeechAt = startedAt;
      let processorNode: AudioNode | null = null;
      let silentSink: GainNode | null = null;
      let timer: ReturnType<typeof setInterval> | null = null;

      const teardownAudio = (): void => {
        if (timer !== null) {
          clearInterval(timer);
          timer = null;
        }
        try {
          processorNode?.disconnect();
        } catch {}
        try {
          silentSink?.disconnect();
        } catch {}
        try {
          source.disconnect();
        } catch {}
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {}
        }
        void ctx.close().catch(() => undefined);
      };

      const finish = (manual: boolean): void => {
        if (stopped || aborted) return;
        stopped = true;
        teardownAudio();
        if (!heardSpeech && !manual) {
          opts.onError('no-speech');
          return;
        }
        const merged = mergeChunks(chunks);
        if (!merged.length) {
          opts.onError('no-speech');
          return;
        }
        const pcm16k = resampleTo16k(merged, ctx.sampleRate);
        opts.onUnderstanding();
        void engine
          .transcribe(pcm16k, opts.lang)
          .then((text) => {
            if (aborted) return;
            if (!text.trim()) opts.onError('no-speech');
            else opts.onResult(text.trim());
          })
          .catch(() => {
            if (!aborted) opts.onError('failed');
          });
      };

      const onSamples = (buf: Float32Array): void => {
        if (stopped || aborted) return;
        chunks.push(buf);
        const level = rmsOf(buf);
        const threshold = Math.max(MIN_SPEECH_RMS, noiseFloor * NOISE_MULTIPLIER);
        if (level >= threshold) {
          speechFrames += 1;
          if (speechFrames >= SPEECH_MIN_FRAMES) {
            heardSpeech = true;
            lastSpeechAt = performance.now();
          }
        } else {
          if (!heardSpeech) noiseFloor = noiseFloor * 0.92 + level * 0.08;
        }
      };

      try {
        if (ctx.audioWorklet) {
          await ctx.audioWorklet.addModule(VOICE_WORKLET_URL);
          const worklet = new AudioWorkletNode(ctx, 'intafaced-voice-capture');
          worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
            onSamples(new Float32Array(ev.data));
          };
          source.connect(worklet);
          processorNode = worklet;
        } else {
          const sp = ctx.createScriptProcessor(2048, 1, 1);
          sp.onaudioprocess = (ev) => {
            const ch = ev.inputBuffer.getChannelData(0);
            const copy = new Float32Array(ch.length);
            copy.set(ch);
            onSamples(copy);
          };
          silentSink = ctx.createGain();
          silentSink.gain.value = 0;
          source.connect(sp);
          sp.connect(silentSink);
          silentSink.connect(ctx.destination);
          processorNode = sp;
        }
        if (ctx.state === 'suspended') await ctx.resume();
        if (opts.isAborted?.()) {
          teardownAudio();
          return { stop: () => undefined, abort: () => undefined };
        }
      } catch {
        teardownAudio();
        if (!opts.isAborted?.()) opts.onError('audio-capture');
        return { stop: () => undefined, abort: () => undefined };
      }

      timer = setInterval(() => {
        if (stopped || aborted) return;
        const now = performance.now();
        if (now - startedAt >= MAX_CAPTURE_MS) {
          finish(true);
        } else if (heardSpeech && now - lastSpeechAt >= TRAILING_SILENCE_MS) {
          finish(false);
        } else if (!heardSpeech && now - startedAt >= NO_SPEECH_TIMEOUT_MS) {
          finish(false);
        }
      }, 120);

      opts.onListening();

      return {
        stop: () => finish(true),
        abort: () => {
          if (aborted) return;
          aborted = true;
          stopped = true;
          teardownAudio();
        },
      };
    },
  };
}
