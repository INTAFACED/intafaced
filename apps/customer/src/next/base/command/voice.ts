/**
 * Pure on-device Web Speech API wrapper for spoken trade entry.
 *
 * Privacy law: audio NEVER leaves the device. `processLocally = true` is required and verified
 * before starting; browsers without on-device recognition support report `unavailable` honestly
 * instead of falling back to cloud recognition.
 *
 * Safety law: voice ONLY fills the command line and supplies competing N-best transcripts.
 * It NEVER confirms or sends an order.
 */
import type { Market } from '../../plug.ts';

export type VoiceLang = 'en-US' | 'de-DE';

export type VoiceStatus =
  | 'idle'
  | 'checking'
  | 'ready'
  | 'downloadable'
  | 'confirm-download'
  | 'downloading'
  | 'listening'
  | 'unavailable';

export interface VoiceDownloadPrompt {
  readonly text: string;
  readonly failed: boolean;
}

export interface VoiceState {
  readonly status: VoiceStatus;
  readonly lang: VoiceLang;
  /** Languages supported on-device by this browser (`en-US`, `de-DE`). Empty when unavailable. */
  readonly langs: readonly VoiceLang[];
  /** Plain-language notice when unavailable, downloading, or an error occurred. */
  readonly notice: string | null;
  /** Non-modal confirmation before any on-device voice pack download starts. */
  readonly downloadPrompt: VoiceDownloadPrompt | null;
}

export interface SpeechPhraseSpec {
  readonly phrase: string;
  readonly boost: number;
}

export interface SpeechAlternativeLike {
  readonly transcript: string;
  readonly confidence?: number;
}

export interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechAlternativeLike | undefined;
}

export interface SpeechResultEventLike {
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechResultLike | undefined;
  };
}

export interface SpeechErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  phrases?: unknown;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((e: SpeechResultEventLike) => void) | null;
  onerror: ((e: SpeechErrorEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type LocalAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface SpeechRecognitionCtor {
  new (): SpeechRecognitionInstance;
  available?: (opts: { langs: readonly string[]; processLocally: true }) => Promise<LocalAvailability>;
  install?: (opts: { langs: readonly string[]; processLocally?: true }) => Promise<boolean>;
}

export interface SpeechPhraseCtor {
  new (phrase: string, boost?: number): unknown;
}

export interface VoiceStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface VoiceEnv {
  readonly Recognition?: SpeechRecognitionCtor | null;
  readonly Phrase?: SpeechPhraseCtor | null;
  readonly storage?: VoiceStorageLike | null;
}

export const PROBE_CRASH_KEY = 'intafaced.voice.probe_crashed';

const inFlightByStorage = new WeakMap<VoiceStorageLike, number>();
const detachPageHideByStorage = new WeakMap<VoiceStorageLike, () => void>();

function readCrashSentinel(store: VoiceStorageLike): boolean {
  try {
    return store.getItem(PROBE_CRASH_KEY) === '1';
  } catch {
    return false;
  }
}

function clearCrashSentinel(store: VoiceStorageLike): void {
  try {
    store.removeItem(PROBE_CRASH_KEY);
  } catch {
    // Ignore storage errors (private browsing or restricted storage).
  }
}

export const UNAVAILABLE_NOTICE = 'On-device voice isn’t available in this browser. Use keyboard dictation or type here.';

const CORE_TERMS: Readonly<Record<VoiceLang, readonly string[]>> = {
  'en-US': ['breakeven', 'leverage', 'isolated', 'percent', 'losers', 'winners', 'flatten', 'yesterday', 'quarter'],
  'de-DE': [
    'Einstand',
    'isoliert',
    'Hebel',
    'Risiko',
    'Prozent',
    'Verlierer',
    'Gewinner',
    'schließen',
    'glattstellen',
    'stornieren',
    'gestern',
  ],
};

/** Default language from browser locale, falling back to English. */
export function defaultVoiceLang(locale?: string): VoiceLang {
  const raw = locale ?? (typeof navigator !== 'undefined' ? navigator.language : '');
  return /^de\b/i.test(raw) ? 'de-DE' : 'en-US';
}

function readGlobalCtor<T>(name: string): T | null {
  const v: unknown = Reflect.get(globalThis, name);
  return typeof v === 'function' ? (v as T) : null;
}

function readSessionStorage(): VoiceStorageLike | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Resolve Web Speech API constructors from the current window/global environment. */
export function browserVoiceEnv(): VoiceEnv {
  return {
    Recognition:
      readGlobalCtor<SpeechRecognitionCtor>('SpeechRecognition') ?? readGlobalCtor<SpeechRecognitionCtor>('webkitSpeechRecognition'),
    Phrase: readGlobalCtor<SpeechPhraseCtor>('SpeechRecognitionPhrase'),
    storage: readSessionStorage(),
  };
}

/**
 * Build public contextual-biasing phrases from listed markets and generic EN/DE trading terms.
 * Never includes private account data (balances, addresses, or position sizes).
 */
export function buildVoicePhrases(markets: readonly Market[], lang: VoiceLang): readonly SpeechPhraseSpec[] {
  const seen = new Set<string>();
  const out: SpeechPhraseSpec[] = [];
  const add = (raw: string, boost: number): void => {
    const phrase = raw.trim();
    if (!phrase || phrase.length < 2) return;
    const key = phrase.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ phrase, boost });
  };

  // Use gentle boosts (1.5) ONLY on multi-syllable market names — NEVER short 2-4 letter tickers or high boosts (>= 5),
  // which cause Chrome's on-device SODA decoder to hallucinate coins over ordinary speech.
  for (const m of markets) {
    if (out.length >= 20) break;
    if (!m.open) continue;
    if (m.name && m.name !== m.base && m.name.length >= 4 && m.name.length <= 20) add(m.name, 1.5);
  }
  for (const term of CORE_TERMS[lang]) add(term, 1);
  return out;
}

/**
 * Extract the primary utterance and up to 3 distinct full-utterance N-best transcripts
 * from a Web Speech API result list.
 */
export function extractTranscripts(e: SpeechResultEventLike): {
  readonly text: string;
  readonly alternatives: readonly string[];
  readonly isFinal: boolean;
} {
  const len = e.results.length;
  if (!len) return { text: '', alternatives: [], isFinal: false };

  const primaries: string[] = [];
  let isFinal = true;
  for (let i = 0; i < len; i++) {
    const r = e.results[i];
    if (!r || !r.length) continue;
    if (!r.isFinal) isFinal = false;
    const t = r[0]?.transcript?.trim() ?? '';
    if (t) primaries.push(t);
  }
  const clean = (parts: readonly string[]): string => parts.join(' ').replace(/\s+/g, ' ').trim();
  const text = clean(primaries);
  if (!text) return { text: '', alternatives: [], isFinal };

  const seen = new Set<string>([text.toLowerCase()]);
  const alts: string[] = [text];
  // Collect competing alternatives from newest segment first (up to 3 total distinct utterances).
  for (let i = len - 1; i >= 0 && alts.length < 3; i--) {
    const r = e.results[i];
    if (!r || r.length <= 1) continue;
    for (let k = 1; k < r.length && alts.length < 3; k++) {
      const altSeg = r[k]?.transcript?.trim() ?? '';
      if (!altSeg) continue;
      const assembled: string[] = [];
      for (let j = 0; j < len; j++) {
        const seg = j === i ? altSeg : (e.results[j]?.[0]?.transcript?.trim() ?? '');
        if (seg) assembled.push(seg);
      }
      const candidate = clean(assembled);
      const key = candidate.toLowerCase();
      if (candidate && !seen.has(key)) {
        seen.add(key);
        alts.push(candidate);
      }
    }
  }
  return { text, alternatives: alts, isFinal };
}

function errorNotice(error: string): string | null {
  switch (error) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow it in your browser settings.';
    case 'audio-capture':
      return 'No microphone was found.';
    case 'no-speech':
      return 'Nothing was heard. Speak closer to the mic and try again.';
    case 'language-not-supported':
      return 'On-device speech for this language isn’t installed yet.';
    default:
      return 'On-device voice stopped. Type or use your keyboard’s dictation key instead.';
  }
}

export interface VoiceCallbacks {
  readonly onHear: (text: string, alternatives: readonly string[], isFinal: boolean) => void;
  readonly onChange: (state: VoiceState) => void;
}

/**
 * Stateful controller for on-device speech capture. Pure TS without React so it can be tested directly.
 */
export class LocalVoice {
  private env: VoiceEnv;
  private cb: VoiceCallbacks;
  private state: VoiceState;
  private rec: SpeechRecognitionInstance | null = null;
  private gen = 0;
  private probed = false;
  private readonly crashedBeforeLoad: boolean;
  private phrasesUnsupported = false;
  private readyLangs = new Set<VoiceLang>();

  constructor(cb: VoiceCallbacks, opts: { lang?: VoiceLang; env?: VoiceEnv } = {}) {
    this.cb = cb;
    this.env = opts.env ?? browserVoiceEnv();
    const store = this.env.storage ?? null;
    this.crashedBeforeLoad = store !== null && (inFlightByStorage.get(store) ?? 0) === 0 && readCrashSentinel(store);
    this.state = {
      status: this.hasLocalApi() ? 'idle' : 'unavailable',
      lang: opts.lang ?? defaultVoiceLang(),
      langs: [],
      notice: null,
      downloadPrompt: null,
    };
  }

  private async callAvailable(Ctor: SpeechRecognitionCtor, lang: VoiceLang): Promise<LocalAvailability> {
    if (typeof Ctor.available !== 'function') return 'unavailable';
    const store = this.env.storage ?? null;
    if (store) {
      const prev = inFlightByStorage.get(store) ?? 0;
      if (prev === 0) {
        try {
          store.setItem(PROBE_CRASH_KEY, '1');
        } catch {
          // Ignore storage errors.
        }
        if (typeof globalThis.addEventListener === 'function') {
          const onPageHide = (): void => clearCrashSentinel(store);
          globalThis.addEventListener('pagehide', onPageHide, { once: true });
          detachPageHideByStorage.set(store, () => globalThis.removeEventListener('pagehide', onPageHide));
        }
      }
      inFlightByStorage.set(store, prev + 1);
    }
    try {
      return await Ctor.available({ langs: [lang], processLocally: true });
    } finally {
      if (store) {
        const next = Math.max(0, (inFlightByStorage.get(store) ?? 1) - 1);
        if (next === 0) {
          inFlightByStorage.delete(store);
          detachPageHideByStorage.get(store)?.();
          detachPageHideByStorage.delete(store);
          clearCrashSentinel(store);
        } else {
          inFlightByStorage.set(store, next);
        }
      }
    }
  }

  private promptText(lang: VoiceLang): string {
    if (this.readyLangs.size === 0) {
      return 'Speaking needs a one-time download of about 230 MB. Your voice then stays on this computer.';
    }
    return lang === 'de-DE'
      ? 'German speaking needs a one-time download of about 205 MB. Your voice then stays on this computer.'
      : 'English speaking needs a one-time download of about 195 MB. Your voice then stays on this computer.';
  }

  read = (): VoiceState => this.state;

  private set(next: Partial<VoiceState>): void {
    this.state = { ...this.state, ...next };
    this.cb.onChange(this.state);
  }

  private hasLocalApi(): boolean {
    if (this.crashedBeforeLoad) return false;
    const Ctor = this.env.Recognition;
    if (!Ctor || typeof Ctor.available !== 'function') return false;
    // Real Web Speech on-device engines define `processLocally` on the recognizer prototype.
    // Checking before probing keeps the microphone hidden in browsers that lack true local mode.
    const proto: unknown = Ctor.prototype;
    return typeof proto === 'object' && proto !== null && 'processLocally' in proto;
  }

  /** Probe on-device model availability for EN and DE independently. Never contacts a speech server. */
  async probe(): Promise<VoiceStatus> {
    return this.probeWithToken(++this.gen);
  }

  private async probeWithToken(token: number): Promise<VoiceStatus> {
    const Ctor = this.env.Recognition;
    if (!this.hasLocalApi() || !Ctor || typeof Ctor.available !== 'function') {
      this.probed = true;
      this.set({ status: 'unavailable', langs: [], downloadPrompt: null });
      return 'unavailable';
    }
    const statusOf = (avail: LocalAvailability): VoiceStatus =>
      avail === 'available'
        ? 'ready'
        : avail === 'downloadable' && typeof Ctor.install === 'function'
          ? 'downloadable'
          : avail === 'downloading'
            ? 'downloading'
            : 'unavailable';
    const checkOne = async (lang: VoiceLang): Promise<VoiceStatus> => {
      try {
        return statusOf(await this.callAvailable(Ctor, lang));
      } catch {
        return 'unavailable';
      }
    };
    const all: readonly VoiceLang[] = ['en-US', 'de-DE'];
    const results = await Promise.all(all.map(async (l) => [l, await checkOne(l)] as const));
    if (token !== this.gen) return this.state.status;
    this.probed = true;
    const byLang = new Map<VoiceLang, VoiceStatus>(results);
    for (const l of all) {
      if (byLang.get(l) === 'ready') this.readyLangs.add(l);
      else this.readyLangs.delete(l);
    }
    const langs = all.filter((l) => byLang.get(l) !== 'unavailable');
    if (!langs.length) {
      this.set({ status: 'unavailable', langs: [], notice: null, downloadPrompt: null });
      return 'unavailable';
    }
    const lang = langs.includes(this.state.lang) ? this.state.lang : langs[0]!;
    const status = byLang.get(lang) ?? 'unavailable';
    this.set({
      status,
      lang,
      langs,
      notice: status === 'unavailable' ? null : this.state.notice,
      downloadPrompt: status === 'downloadable' ? this.state.downloadPrompt : null,
    });
    return status;
  }

  setLang(lang: VoiceLang): void {
    if (lang === this.state.lang) return;
    if (this.state.langs.length > 0 && !this.state.langs.includes(lang)) return;
    const wasActive = this.state.status === 'listening' || this.state.status === 'confirm-download';
    this.abort();
    if (!this.hasLocalApi()) {
      this.set({ lang, notice: null, downloadPrompt: null, status: 'unavailable' });
      return;
    }
    if (!this.probed) {
      this.set({ lang, notice: null, downloadPrompt: null });
      return;
    }
    this.set({ lang, notice: null, downloadPrompt: null, status: 'checking' });
    void this.probe().then((st) => {
      if (this.state.lang !== lang) return;
      if (wasActive && st === 'downloadable') {
        this.set({
          status: 'confirm-download',
          notice: null,
          downloadPrompt: { text: this.promptText(lang), failed: false },
        });
      }
    });
  }

  clearNotice(): void {
    if (this.state.notice) this.set({ notice: null });
  }

  /** Dismiss the download confirmation without downloading; typing continues normally. */
  dismissDownload(): void {
    if (this.state.status !== 'confirm-download') return;
    this.set({ status: 'downloadable', downloadPrompt: null, notice: null });
  }

  /** Explicitly approved by the person ("Download" / "Try again"): install the local voice pack, then start listening. */
  async confirmDownload(markets: readonly Market[] = []): Promise<boolean> {
    const token = ++this.gen;
    const Ctor = this.env.Recognition;
    if (!this.hasLocalApi() || !Ctor || typeof Ctor.available !== 'function' || typeof Ctor.install !== 'function') {
      this.set({ status: 'unavailable', langs: [], notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
      return false;
    }
    const lang = this.state.lang;
    const label = lang === 'de-DE' ? 'German' : 'English';
    this.set({
      status: 'downloading',
      downloadPrompt: null,
      notice: `Downloading ${label} voice pack onto this computer…`,
    });
    try {
      const installed = await Ctor.install({ langs: [lang], processLocally: true });
      if (token !== this.gen) return false;
      if (!installed) {
        this.set({
          status: 'confirm-download',
          notice: null,
          downloadPrompt: { text: 'The voice download didn’t finish. Try again, or keep typing.', failed: true },
        });
        return false;
      }
      const avail = await this.callAvailable(Ctor, lang);
      if (token !== this.gen) return false;
      if (avail !== 'available') {
        this.set({
          status: 'confirm-download',
          notice: null,
          downloadPrompt: { text: 'The voice download didn’t finish. Try again, or keep typing.', failed: true },
        });
        return false;
      }
    } catch {
      if (token === this.gen) {
        this.set({
          status: 'confirm-download',
          notice: null,
          downloadPrompt: { text: 'The voice download didn’t finish. Try again, or keep typing.', failed: true },
        });
      }
      return false;
    }
    this.readyLangs.add(lang);
    this.set({ status: 'ready', downloadPrompt: null, notice: null });
    return this.start(markets);
  }

  /** Start on-device listening. Never starts a large pack download without explicit confirmation first. */
  async start(markets: readonly Market[] = []): Promise<boolean> {
    if (this.state.status === 'listening') return true;
    const token = ++this.gen;
    const Ctor = this.env.Recognition;
    if (!this.hasLocalApi() || !Ctor || typeof Ctor.available !== 'function') {
      this.set({ status: 'unavailable', langs: [], notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
      return false;
    }

    let avail: LocalAvailability;
    if (!this.probed) {
      this.set({ status: 'checking', notice: null, downloadPrompt: null });
      const st = await this.probeWithToken(token);
      if (token !== this.gen) return false;
      if (st === 'ready') avail = 'available';
      else if (st === 'downloadable') avail = 'downloadable';
      else if (st === 'downloading') avail = 'downloading';
      else {
        this.set({ status: 'unavailable', langs: [], notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
        return false;
      }
    } else {
      try {
        avail = await this.callAvailable(Ctor, this.state.lang);
      } catch {
        if (token === this.gen) this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
        return false;
      }
      if (token !== this.gen) return false;
    }

    if (avail === 'downloadable') {
      if (typeof Ctor.install !== 'function') {
        this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
        return false;
      }
      this.set({
        status: 'confirm-download',
        notice: null,
        downloadPrompt: { text: this.promptText(this.state.lang), failed: false },
      });
      return false;
    }
    if (avail === 'downloading') {
      this.set({
        status: 'downloading',
        downloadPrompt: null,
        notice: 'Downloading voice pack onto this computer…',
      });
      return false;
    }

    if (avail !== 'available') {
      this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE, downloadPrompt: null });
      return false;
    }
    this.readyLangs.add(this.state.lang);

    let rec: SpeechRecognitionInstance;
    try {
      rec = new Ctor();
    } catch {
      this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE });
      return false;
    }

    // IRON PRIVACY INVARIANT: verify the recognizer actually exposes boolean `processLocally`
    // BEFORE assigning (so creating an ordinary JS expando property on an engine lacking it
    // can never fool this check), then hard-pin it to `true` and verify it took effect.
    if (!('processLocally' in rec) || typeof rec.processLocally !== 'boolean') {
      this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE });
      return false;
    }
    rec.processLocally = true;
    if (rec.processLocally !== true) {
      this.set({ status: 'unavailable', notice: UNAVAILABLE_NOTICE });
      return false;
    }

    rec.lang = this.state.lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    if (this.env.Phrase && !this.phrasesUnsupported) {
      try {
        const PhraseCtor = this.env.Phrase;
        const specs = buildVoicePhrases(markets, this.state.lang);
        rec.phrases = specs.map((p) => new PhraseCtor(p.phrase, p.boost));
      } catch {
        // Contextual biasing is optional; recognition still runs strictly locally without it.
      }
    }

    rec.onstart = () => {
      if (token !== this.gen) return;
      this.set({ status: 'listening', notice: null });
    };
    rec.onresult = (e) => {
      if (token !== this.gen) return;
      const { text, alternatives, isFinal } = extractTranscripts(e);
      if (text) this.cb.onHear(text, alternatives.length > 1 ? alternatives : [], isFinal);
    };
    rec.onerror = (e) => {
      if (token !== this.gen) return;
      this.rec = null;
      if (e.error === 'phrases-not-supported' && !this.phrasesUnsupported) {
        this.phrasesUnsupported = true;
        this.set({ status: 'ready', notice: null });
        void this.start(markets);
        return;
      }
      const notice = errorNotice(e.error);
      this.set({ status: 'ready', notice });
    };
    rec.onend = () => {
      if (token !== this.gen) return;
      this.rec = null;
      if (this.state.status === 'listening') this.set({ status: 'ready' });
    };

    this.rec = rec;
    try {
      rec.start();
      this.set({ status: 'listening', notice: null });
      return true;
    } catch {
      this.rec = null;
      this.set({ status: 'ready', notice: 'Microphone couldn’t start. Try again.' });
      return false;
    }
  }

  /** Gracefully stop listening so the recognizer finishes its last word. */
  stop(): void {
    const active = this.rec;
    if (!active) return;
    try {
      active.stop();
    } catch {
      this.abort();
    }
  }

  /** Immediately cancel any active or pending capture (used on ⌘K close, Escape, manual typing, or unmount). */
  abort(): void {
    this.gen++;
    const active = this.rec;
    this.rec = null;
    if (active) {
      active.onstart = active.onend = active.onresult = active.onerror = null;
      try {
        active.abort();
      } catch {
        // Ignore already-stopped recognizer errors.
      }
    }
    if (
      this.state.status === 'listening' ||
      this.state.status === 'downloading' ||
      this.state.status === 'confirm-download' ||
      this.state.status === 'checking'
    ) {
      const nextStatus: VoiceStatus = !this.hasLocalApi()
        ? 'unavailable'
        : !this.probed
          ? 'idle'
          : this.readyLangs.has(this.state.lang)
            ? 'ready'
            : 'downloadable';
      this.set({ status: nextStatus, downloadPrompt: null });
    }
  }
}
