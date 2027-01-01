/**
 * Tests for pure on-device voice capture (`LocalVoice`), contextual biasing, N-best transcript extraction,
 * and end-to-end ⌘K spoken-trade wiring (`Command.say` + `rows.ts` + `createSay`).
 */
import { describe, expect, it, vi } from 'vitest';
import type { Account, Live, Market, Plug, Position, Preview, Quote, Trade } from '../../plug.ts';
import type { MoneyPreview, Place as MoneyPlace, Somebody } from '../../plug/money.ts';
import { createSay } from '../../live/say/index.ts';
import { Command } from './command.ts';
import { soundsLikeATrade } from './lines.ts';
import { resampleTo16k, type InPageCaptureSession, type InPageVoiceBackend } from './local-asr.ts';
import {
  LocalVoice,
  PROBE_CRASH_KEY,
  UNAVAILABLE_NOTICE,
  buildVoicePhrases,
  extractTranscripts,
  type LocalAvailability,
  type SpeechRecognitionCtor,
  type SpeechRecognitionInstance,
  type SpeechResultEventLike,
  type VoiceState,
  type VoiceStorageLike,
} from './voice.ts';

/** What changed by itself is read all at once right after it, before the browser draws: nobody sees or presses anything in between. */
const drawn = (): Promise<void> => Promise.resolve();

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });

const MARKETS: Market[] = [
  partial<Market>({
    id: 'BTC-PERP',
    base: 'BTC',
    quote: 'USDC',
    name: 'Bitcoin',
    kind: 'perp',
    group: 'crypto',
    open: true,
    maxLeverage: 40,
    sizeStep: '0.00001',
    priceStep: () => '1',
    minValue: '10',
  }),
  partial<Market>({
    id: 'ETH-PERP',
    base: 'ETH',
    quote: 'USDC',
    name: 'Ethereum',
    kind: 'perp',
    group: 'crypto',
    open: true,
    maxLeverage: 25,
    sizeStep: '0.0001',
    priceStep: () => '0.1',
    minValue: '10',
  }),
  partial<Market>({
    id: 'SOL-PERP',
    base: 'SOL',
    quote: 'USDC',
    name: 'Solana',
    kind: 'perp',
    group: 'crypto',
    open: true,
    maxLeverage: 20,
    sizeStep: '0.01',
    priceStep: () => '0.001',
    minValue: '10',
  }),
  partial<Market>({
    id: 'ME-PERP',
    base: 'ME',
    quote: 'USDC',
    name: null,
    kind: 'perp',
    group: 'crypto',
    open: true,
    maxLeverage: 3,
    sizeStep: '0.1',
    priceStep: () => '0.00001',
    minValue: '10',
  }),
];

function makeFakeRecognition(opts: {
  avail?: LocalAvailability | ((args: { langs: readonly string[]; processLocally: true }) => Promise<LocalAvailability>);
  install?: (args: { langs: readonly string[]; processLocally?: true }) => Promise<boolean>;
  ignoreProcessLocally?: boolean;
}) {
  const instances: FakeRec[] = [];
  class FakeRec implements SpeechRecognitionInstance {
    static available?: SpeechRecognitionCtor['available'];
    static install?: SpeechRecognitionCtor['install'];
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    private _local = false;
    phrases: unknown = undefined;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onresult: ((e: SpeechResultEventLike) => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    started = 0;
    stopped = 0;
    aborted = 0;

    constructor() {
      instances.push(this);
    }
    get processLocally(): boolean | undefined {
      return this._local;
    }
    set processLocally(v: boolean | undefined) {
      if (!opts.ignoreProcessLocally && typeof v === 'boolean') this._local = v;
    }
    start() {
      this.started += 1;
      this.onstart?.();
    }
    stop() {
      this.stopped += 1;
      this.onend?.();
    }
    abort() {
      this.aborted += 1;
    }
  }
  const Ctor: SpeechRecognitionCtor = FakeRec;
  if (opts.avail !== undefined) {
    Ctor.available = typeof opts.avail === 'function' ? opts.avail : async () => opts.avail as LocalAvailability;
  }
  if (opts.install) Ctor.install = opts.install;
  return { Ctor, instances };
}

describe('LocalVoice (100% on-device)', () => {
  it('refuses to start when SpeechRecognition is missing or lacks on-device available()', async () => {
    const states: VoiceState[] = [];
    const none = new LocalVoice({ onHear: () => undefined, onChange: (s) => states.push(s) }, { env: { Recognition: null } });
    expect(none.read().status).toBe('unavailable');
    expect(await none.start(MARKETS)).toBe(false);
    expect(none.read().notice).toBe(UNAVAILABLE_NOTICE);

    // Cloud-only SpeechRecognition (no static `available()` method, e.g. Safari / older Chrome) must NEVER start!
    const { Ctor, instances } = makeFakeRecognition({});
    const cloudOnly = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor } });
    expect(await cloudOnly.probe()).toBe('unavailable');
    expect(await cloudOnly.start(MARKETS)).toBe(false);
    expect(instances).toHaveLength(0);
    expect(cloudOnly.read().notice).toBe(UNAVAILABLE_NOTICE);
  });

  it('aborts before start() if the browser lacks processLocally or ignores processLocally = true', async () => {
    // 1. Engine that exposes available() but has NO processLocally property at all (assigning would only create a JS expando).
    const missingInstances: { started: number }[] = [];
    class MissingLocalRec {
      static available = async (): Promise<LocalAvailability> => 'available';
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onresult: ((e: SpeechResultEventLike) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      started = 0;
      constructor() {
        missingInstances.push(this);
      }
      start() {
        this.started += 1;
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    const missing = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { env: { Recognition: MissingLocalRec as SpeechRecognitionCtor } },
    );
    expect(await missing.probe()).toBe('unavailable');
    expect(await missing.start(MARKETS)).toBe(false);
    expect(missingInstances).toHaveLength(0);
    expect(missing.read().status).toBe('unavailable');
    expect(missing.read().langs).toEqual([]);
    expect(missing.read().notice).toBe(UNAVAILABLE_NOTICE);

    // 2. Engine whose processLocally setter ignores `true`.
    const { Ctor, instances } = makeFakeRecognition({ avail: 'available', ignoreProcessLocally: true });
    const v = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor } });
    expect(await v.start(MARKETS)).toBe(false);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.started).toBe(0);
    expect(v.read().status).toBe('unavailable');
    expect(v.read().notice).toBe(UNAVAILABLE_NOTICE);
  });

  it('retries once without contextual phrases when the browser reports phrases-not-supported', async () => {
    class FakePhrase {
      phrase: string;
      constructor(phrase: string) {
        this.phrase = phrase;
      }
    }
    const { Ctor, instances } = makeFakeRecognition({ avail: 'available' });
    const v = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, Phrase: FakePhrase } },
    );
    expect(await v.start(MARKETS)).toBe(true);
    expect(instances).toHaveLength(1);
    expect(Array.isArray(instances[0]!.phrases)).toBe(true);

    // Browser rejects contextual biasing -> retries automatically without phrases!
    instances[0]!.onerror?.({ error: 'phrases-not-supported' });
    await Promise.resolve();
    await Promise.resolve();
    expect(instances).toHaveLength(2);
    expect(instances[1]!.phrases).toBeUndefined();
    expect(instances[1]!.processLocally).toBe(true);
    expect(v.read().status).toBe('listening');
  });

  it('pins processLocally = true, maxAlternatives = 3, contextual biasing, and emits N-best transcripts', async () => {
    const heard: { text: string; alts: readonly string[]; isFinal: boolean }[] = [];
    const phrasesMade: { phrase: string; boost?: number }[] = [];
    class FakePhrase {
      constructor(phrase: string, boost?: number) {
        phrasesMade.push({ phrase, boost });
      }
    }
    const { Ctor, instances } = makeFakeRecognition({ avail: 'available' });
    const v = new LocalVoice(
      { onHear: (text, alts, isFinal) => heard.push({ text, alts, isFinal }), onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, Phrase: FakePhrase } },
    );

    expect(await v.probe()).toBe('ready');
    expect(await v.start(MARKETS)).toBe(true);

    const rec = instances[0]!;
    expect(rec.processLocally).toBe(true);
    expect(rec.lang).toBe('en-US');
    expect(rec.interimResults).toBe(true);
    expect(rec.continuous).toBe(false);
    expect(rec.maxAlternatives).toBe(3);
    expect(phrasesMade.some((p) => p.phrase === 'Bitcoin')).toBe(true);
    // Keep boosts gentle (<= 1.5) and omit short tickers so SODA doesn't hallucinate coins over speech.
    expect(phrasesMade.every((p) => (p.boost ?? 0) <= 1.5)).toBe(true);
    expect(phrasesMade.some((p) => p.phrase === 'BTC' || p.phrase === 'ME')).toBe(false);

    rec.onresult?.({
      results: {
        length: 1,
        0: {
          isFinal: true,
          length: 2,
          0: { transcript: 'long btc fifty bucks stop 3%' },
          1: { transcript: 'long btc fifteen bucks stop 3%' },
        },
      },
    });
    expect(heard).toEqual([
      {
        text: 'long btc fifty bucks stop 3%',
        alts: ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%'],
        isFinal: true,
      },
    ]);
  });

  it('asks before the first download, handles "Not now" and failed retries, and asks the same way for the second language', async () => {
    const installed = new Set<string>();
    let failOnce = true;
    const installCalls: unknown[] = [];
    const { Ctor, instances } = makeFakeRecognition({
      avail: async (opts) => (installed.has(opts.langs[0]!) ? 'available' : 'downloadable'),
      install: async (opts) => {
        installCalls.push(opts);
        if (failOnce) {
          failOnce = false;
          return false;
        }
        installed.add(opts.langs[0]!);
        return true;
      },
    });
    const statuses: string[] = [];
    const v = new LocalVoice(
      { onHear: () => undefined, onChange: (s) => statuses.push(s.status) },
      { lang: 'en-US', env: { Recognition: Ctor } },
    );

    expect(await v.probe()).toBe('downloadable');

    // First press must NEVER start downloading 230 MB without confirmation.
    expect(await v.start(MARKETS)).toBe(false);
    expect(installCalls).toHaveLength(0);
    expect(v.read().status).toBe('confirm-download');
    expect(v.read().downloadPrompt).toEqual({
      text: 'Speaking needs a one-time download of about 230 MB. Your voice then stays on this computer.',
      failed: false,
    });

    // "Not now" dismisses without downloading.
    v.dismissDownload();
    expect(v.read().status).toBe('downloadable');
    expect(v.read().downloadPrompt).toBeNull();
    expect(installCalls).toHaveLength(0);

    // Press again -> click "Download" -> broken download says so and allows retry.
    expect(await v.start(MARKETS)).toBe(false);
    expect(await v.confirmDownload(MARKETS)).toBe(false);
    expect(installCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    expect(v.read().status).toBe('confirm-download');
    expect(v.read().downloadPrompt?.failed).toBe(true);
    expect(v.read().downloadPrompt?.text).toMatch(/didn’t finish/i);

    // Retry succeeds and begins listening locally.
    expect(await v.confirmDownload(MARKETS)).toBe(true);
    expect(statuses).toContain('downloading');
    expect(v.read().status).toBe('listening');
    expect(instances[0]!.processLocally).toBe(true);
    expect(instances[0]!.lang).toBe('en-US');

    // Switching to the second language (de-DE) while active asks before downloading instead of auto-installing.
    v.setLang('de-DE');
    await vi.waitFor(() => expect(v.read().status).toBe('confirm-download'), { interval: 1 });
    expect(installCalls).toHaveLength(2); // still only the two EN calls
    expect(v.read().lang).toBe('de-DE');
    expect(v.read().status).toBe('confirm-download');
    expect(v.read().downloadPrompt).toEqual({
      text: 'German speaking needs a one-time download of about 205 MB. Your voice then stays on this computer.',
      failed: false,
    });

    // Confirming DE installs DE and starts listening in German.
    expect(await v.confirmDownload(MARKETS)).toBe(true);
    expect(installCalls).toHaveLength(3);
    expect(installCalls[2]).toEqual({ langs: ['de-DE'], processLocally: true });
    expect(v.read().status).toBe('listening');
    expect(instances[1]!.lang).toBe('de-DE');
  });

  it('aborts cleanly if closed while an async availability check is in flight, even with crash-sentinel storage active', async () => {
    const data = new Map<string, string>();
    const storage: VoiceStorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    const resolvers: ((v: LocalAvailability) => void)[] = [];
    const { Ctor, instances } = makeFakeRecognition({
      avail: () => new Promise<LocalAvailability>((r) => void resolvers.push(r)),
    });
    const v = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor, storage } });
    expect(v.read().status).toBe('idle');
    const pending = v.start(MARKETS);
    expect(v.read().status).toBe('checking');
    expect(data.get(PROBE_CRASH_KEY)).toBe('1');

    // A sibling LocalVoice constructed while a probe is legitimately in flight must not mistake it for a prior crash.
    const sibling = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor, storage } });
    expect(sibling.read().status).toBe('idle');

    // Aborting mid-probe must return to `idle` (never `unavailable`), and settling clears the sentinel cleanly.
    v.abort();
    expect(v.read().status).toBe('idle');
    for (const r of resolvers) r('available');
    expect(await pending).toBe(false);
    expect(instances).toHaveLength(0);
    expect(data.has(PROBE_CRASH_KEY)).toBe(false);
  });

  it('tracks a probe crash sentinel while available() is in flight and stays unavailable if an earlier probe crashed the tab', async () => {
    const data = new Map<string, string>();
    const storage: VoiceStorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    const resolvers: ((v: LocalAvailability) => void)[] = [];
    const availSpy = vi.fn(() => new Promise<LocalAvailability>((r) => void resolvers.push(r)));
    const { Ctor } = makeFakeRecognition({ avail: availSpy });

    // Constructing LocalVoice never calls available() or writes storage.
    const v = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor, storage } });
    expect(availSpy).not.toHaveBeenCalled();
    expect(data.has(PROBE_CRASH_KEY)).toBe(false);

    // While available() is in flight, the crash sentinel is present in session storage; settling clears it.
    const p = v.probe();
    expect(data.get(PROBE_CRASH_KEY)).toBe('1');
    for (const r of resolvers) r('available');
    expect(await p).toBe('ready');
    expect(data.has(PROBE_CRASH_KEY)).toBe(false);

    // If a prior tab crashed mid-probe (sentinel left behind on reload), LocalVoice refuses to call available() again.
    data.set(PROBE_CRASH_KEY, '1');
    availSpy.mockClear();
    const afterCrash = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor, storage } });
    expect(afterCrash.read().status).toBe('unavailable');
    expect(await afterCrash.start(MARKETS)).toBe(false);
    expect(availSpy).not.toHaveBeenCalled();
  });

  it('extracts multi-segment full-utterance N-best alternatives without duplicates', () => {
    const res = extractTranscripts({
      results: {
        length: 2,
        0: { isFinal: true, length: 2, 0: { transcript: 'long btc fifty bucks' }, 1: { transcript: 'long btc fifteen bucks' } },
        1: { isFinal: true, length: 2, 0: { transcript: 'stop 3%' }, 1: { transcript: 'stop 3%' } },
      },
    });
    expect(res).toEqual({
      text: 'long btc fifty bucks stop 3%',
      alternatives: ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%'],
      isFinal: true,
    });
  });

  it('builds public-only contextual phrases for EN and DE and auto-selects EN on EN-only browsers', async () => {
    const de = buildVoicePhrases(MARKETS, 'de-DE').map((x) => x.phrase);
    expect(de).toContain('Bitcoin');
    expect(de).toContain('Prozent');
    // EN-only engine (like Brave desktop): probe auto-selects EN and exposes only ['en-US'] so DE toggle stays hidden.
    const { Ctor: enOnlyCtor } = makeFakeRecognition({
      avail: async (o) => (o.langs.includes('en-US') ? 'available' : 'unavailable'),
    });
    const enOnly = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { lang: 'de-DE', env: { Recognition: enOnlyCtor } },
    );
    expect(await enOnly.probe()).toBe('ready');
    expect(enOnly.read().lang).toBe('en-US');
    expect(enOnly.read().langs).toEqual(['en-US']);
  });
});

describe('⌘K spoken-trade wiring', () => {
  const quotes: Record<string, Quote> = {
    'BTC-PERP': partial<Quote>({ mark: '45048', bid: '45048', ask: '45049' }),
    'ETH-PERP': partial<Quote>({ mark: '1470.1', bid: '1470.1', ask: '1470.1' }),
    'SOL-PERP': partial<Quote>({ mark: '57.502', bid: '57.502', ask: '57.502' }),
    'ME-PERP': partial<Quote>({ mark: '0.02664', bid: '0.02664', ask: '0.02664' }),
  };
  const positions: Position[] = [
    partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '0.25',
      entry: '44000',
      mark: '45048',
      value: '11262',
      profit: '262',
      leverage: '5',
      marginMode: 'cross',
      margin: '2252.4',
      stop: null,
      target: null,
      guardsRead: 'known',
    }),
    partial<Position>({
      market: 'ETH-PERP',
      side: 'short',
      size: '2.5',
      entry: '1520',
      mark: '1470.1',
      value: '3675.25',
      profit: '124.75',
      leverage: '5',
      marginMode: 'cross',
      margin: '735.05',
      stop: null,
      target: null,
      guardsRead: 'known',
    }),
    partial<Position>({
      market: 'SOL-PERP',
      side: 'long',
      size: '40',
      entry: '61',
      mark: '57.502',
      value: '2300.08',
      profit: '-139.92',
      leverage: '5',
      marginMode: 'cross',
      margin: '460.02',
      stop: null,
      target: null,
      guardsRead: 'known',
    }),
  ];
  const now = Date.now();
  const yest = now - 86_400_000;
  const trades: Trade[] = [
    partial<Trade>({
      id: 't1',
      market: 'SOL-PERP',
      side: 'long',
      size: '20',
      entry: '60',
      exit: '63',
      openedAt: yest - 3_600_000,
      closedAt: yest,
      result: '60',
      ended: 'by hand',
      said: { stop: '58.2', amount: '-36', price: '0', slippage: '0', funding: '0', fees: '0' },
    }),
  ];

  function makeBox(empty = false, opts: { now?: () => number; marketsLive?: Live<readonly Market[]>; money?: Plug['money'] } = {}) {
    const marketsFeed = opts.marketsLive ?? live(MARKETS);
    const posLive = live(empty ? [] : positions);
    const tradesLive = live(trades);
    const say = createSay({
      markets: marketsFeed,
      quotes: live(quotes),
      account: live({ equity: '29212.63', free: '22051.96' }),
      positions: posLive,
      orders: live([]),
      holdings: live([]),
      watchlist: live(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']),
      trades: tradesLive,
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    });
    const review = vi.fn();
    const plug = partial<Plug>({
      mode: 'test',
      markets: marketsFeed,
      positions: posLive,
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      trades: tradesLive,
      watchlist: { ...live(['BTC-PERP']), set: () => undefined },
      quotes: live(quotes),
      account: live(partial<Account>({ equity: '29212.63', free: '22051.96' })),
      who: live({ as: 'person', name: null, blocked: null }),
      quote: (id) => live(partial<Quote>(quotes[id] ?? { mark: '1' })),
      book: () => live({ bids: [], asks: [] }),
      preview: () => partial<Preview>({ price: '45048', problems: [] }),
      ...(opts.money ? { money: opts.money } : {}),
      say,
    });
    const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined, review }, opts.now ? { now: opts.now } : {});
    box.open();
    return { box, review };
  }

  it('recognizes rambling, German, portfolio, history, and decimal-leading trade utterances without breaking repeat last', () => {
    expect(soundsLikeATrade('Uh, buy me like five hundred bucks of bitcoin stop three percent')).toBe(true);
    expect(soundsLikeATrade('leave ethereum alone and close the rest')).toBe(true);
    expect(soundsLikeATrade('same as yesterday but smaller')).toBe(true);
    expect(soundsLikeATrade('repeat my last trade')).toBe(true);
    expect(soundsLikeATrade('geh mal long Bitcoin für 500 Dollar mit 3% Stopp')).toBe(true);
    expect(soundsLikeATrade('0.01 btc reduce')).toBe(true);
    expect(soundsLikeATrade('repeat last')).toBe(false);
    expect(soundsLikeATrade('watchlist')).toBe(false);
    expect(soundsLikeATrade('settings')).toBe(false);
  });

  it('surfaces competing ASR alternatives as two human-formatted choices with nothing preselected', () => {
    const { box, review } = makeBox(true);
    box.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    // Only the 2 answers under the "$50 or $15?" group heading — no duplicate 3rd row, and nothing preselected!
    expect(box.read().groups).toHaveLength(1);
    expect(box.read().groups[0]!.title).toMatch(/\$50 or \$15/i);
    expect(box.read().at).toBe(-1);
    const choices = box.read().rows;
    expect(choices).toHaveLength(2);
    expect(choices.map((c) => c.title)).toEqual(['Long BTC, $50 · stop 3%', 'Long BTC, $15 · stop 3%']);
    // Pressing Enter alone cannot pick either answer.
    box.key({
      key: 'Enter',
      code: 'Enter',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      keyCode: 13,
    });
    expect(review).not.toHaveBeenCalled();
    expect(box.read().at).toBe(-1);
    expect(box.read().hint).toMatch(/pick one/i);

    // Choosing one clickable choice clears stale voice alternatives and prepares the exact draft (still requiring explicit Review!)
    box.run(choices[0]);
    const resolved = box.read().rows.find((r) => r.id === 'line');
    expect(resolved?.off).toBeNull();
    expect(resolved?.thing.is === 'line' && resolved.thing.said.draft).toEqual({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'quote', amount: '50' },
      kind: 'market',
      stop: '43698',
      target: 'none',
    });
    expect(review).not.toHaveBeenCalled();
  });

  it('surfaces spoken clarification questions even when parts is empty ("same as yesterday but smaller")', () => {
    const { box } = makeBox(false);
    box.say('same as yesterday but smaller');
    const line = box.read().rows.find((r) => r.id === 'line');
    expect(line).toBeDefined();
    expect(line?.off).toMatch(/how much smaller/i);
    expect(box.read().rows.filter((r) => r.thing.is === 'more').length).toBeGreaterThanOrEqual(2);
  });

  it('prepares portfolio exclusions and German spoken trades end-to-end through Command', () => {
    const { box } = makeBox(false);
    box.type('leave ethereum alone and close the rest');
    const excl = box.read().rows.find((r) => r.id === 'line');
    expect(excl?.off).toBeNull();
    expect(excl?.thing.is === 'line' && excl.thing.said.draft).toEqual({
      do: 'close all',
      except: ['ETH-PERP'],
    });

    const { box: emptyBox } = makeBox(true);
    emptyBox.type('geh mal long Bitcoin für zweitausendfünfhundert Dollar mit drei Prozent Stopp');
    const de = emptyBox.read().rows.find((r) => r.id === 'line');
    expect(de?.off).toBeNull();
    expect(de?.thing.is === 'line' && de.thing.said.draft).toEqual({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'quote', amount: '2500' },
      kind: 'market',
      stop: '43698',
      target: 'none',
    });

    // Spoken trade with "if it drops three percent" must NOT be hijacked by the conditional-rule parser ("Waits for the market").
    emptyBox.say('Uh, long like five hundred bucks of bitcoin and, no wait, make it ethereum, and get me out if it drops three percent');
    const selfCorrected = emptyBox.read().rows.find((r) => r.id === 'line');
    expect(selfCorrected?.off).toBeNull();
    expect(selfCorrected?.thing.is === 'line' && selfCorrected.thing.said.draft).toEqual({
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      size: { in: 'quote', amount: '500' },
      kind: 'market',
      stop: '1426',
      target: 'none',
    });
  });

  it('blocks Enter right after a voice update (UNSEEN guard), refuses close/reopen leakage, and clears spoken state on back()', () => {
    let clock = 10_000;
    const { box, review } = makeBox(true, { now: () => clock });
    // 1. Late voice update changing $50 -> $500 must be guarded by UNSEEN (600 ms) so Enter never opens the wrong Review.
    box.say('long btc 50 stop 3%');
    clock += 1000;
    box.say('long btc 500 stop 3%');
    const updated = box.read().rows.find((r) => r.id === 'line');
    box.run(updated);
    expect(review).not.toHaveBeenCalled();
    expect(box.read().hint).toMatch(/just changed/i);

    clock += 700;
    box.run(box.read().rows.find((r) => r.id === 'line'));
    expect(review).toHaveBeenCalledTimes(1);

    // 2. Unresolved competing alternatives must NEVER survive close() + open() as a ready $50 trade.
    box.open();
    box.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    expect(box.read().groups[0]?.title).toMatch(/\$50 or \$15/i);
    expect(box.read().at).toBe(-1);
    box.close();
    clock += 1000;
    box.open();
    expect(box.read().text).toBe('');

    // 3. back() clears alternatives & spoken state cleanly.
    box.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    box.back();
    expect(box.read().text).toBe('');
    expect(box.isSpoken()).toBe(false);
  });

  it('refuses competing ASR alternatives on payment commands ("send 50 to Alex" vs "send 15 to Alex")', () => {
    const people = live<readonly Somebody[]>([
      partial<Somebody>({ id: 'p1', name: 'Alex', address: '0x1111111111111111111111111111111111111111', times: 2 }),
    ]);
    const money = partial<NonNullable<Plug['money']>>({
      people,
      places: live<readonly MoneyPlace[]>([partial<MoneyPlace>({ where: 'trading', value: '5000' })]),
      moves: live([]),
      gaps: live([]),
      mayLeave: live('5000'),
      ways: live([]),
      statements: live([]),
      preview: () => partial<MoneyPreview>({ problems: [], fee: '0', arrives: '50' }),
    });
    const { box, review } = makeBox(true, { money });
    box.say('send 50 to Alex', ['send 50 to Alex', 'send 15 to Alex']);
    expect(box.read().groups).toHaveLength(1);
    expect(box.read().groups[0]!.title).toMatch(/\$50 or \$15|which one/i);
    expect(box.read().at).toBe(-1);
    const choices = box.read().rows;
    expect(choices).toHaveLength(2);
    expect(choices.map((c) => c.title)).toEqual(['Send $50 to Alex', 'Send $15 to Alex']);
    expect(review).not.toHaveBeenCalled();

    // Selecting the second choice resolves cleanly to "send 15 to Alex".
    box.run(choices[1]);
    expect(box.read().text).toBe('send 15 to Alex');
    expect(box.read().rows.every((r) => !(r.thing.is === 'more' && r.thing.ask))).toBe(true);
  });

  it('adds disambiguation choices on refresh() when markets finish loading after say()', async () => {
    let curMarkets: readonly Market[] = [];
    const listeners = new Set<() => void>();
    const marketsLive: Live<readonly Market[]> = {
      read: () => ({ is: 'known', value: curMarkets, at: 0 }),
      watch: (fn) => {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    };
    const { box } = makeBox(true, { marketsLive });
    box.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    expect(box.read().rows.filter((r) => r.thing.is === 'more')).toHaveLength(0);

    curMarkets = MARKETS;
    for (const fn of listeners) fn();
    await drawn();
    expect(box.read().groups[0]?.title).toMatch(/\$50 or \$15/i);
    expect(box.read().at).toBe(-1);
    expect(box.read().rows).toHaveLength(2);
  });

  it('yields Tab on Desk when nothing is takeable so keyboard users can reach the mic button', () => {
    const { box } = makeBox(true);
    expect(
      box.key({
        key: 'Tab',
        code: 'Tab',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        isComposing: false,
        keyCode: 9,
      }),
    ).toBe(false);
    expect(
      box.key({
        key: 'Tab',
        code: 'Tab',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: true,
        repeat: false,
        isComposing: false,
        keyCode: 9,
      }),
    ).toBe(false);
  });

  it('offers one quiet teen/ten sound-alike ("or $15?") for spoken trades without blocking, and never for typed text', () => {
    let clock = 10_000;
    const { box, review } = makeBox(true, { now: () => clock });

    // 1. Spoken single-reading trade with teen/ten amount -> understood as $50 (at = 0, Enter works!) + quiet "or $15?"
    box.say('long btc 50 stop 3%');
    const spokenRow = box.read().rows[0];
    expect(box.read().at).toBe(0);
    expect(spokenRow?.title).toBe('Long BTC, 50 USDC');
    expect(spokenRow?.soundAlike).toEqual({ label: 'or $15?', line: 'long btc $15 stop 3%' });

    // German teen/ten words ("fünfzehn"/"fünfzig") work the same way.
    box.say('long btc fünfzig dollar stopp 3%');
    expect(box.read().rows[0]?.soundAlike?.label).toBe('or $15?');
    box.say('long btc fünfzehn dollar stopp 3%');
    expect(box.read().rows[0]?.soundAlike?.label).toBe('or $50?');

    // Spoken percentage sound-alike ("close 15% of btc" -> "or 50%?") on a held position
    const heldBox = makeBox(false).box;
    heldBox.say('close 15% of btc');
    expect(heldBox.read().rows[0]?.soundAlike?.label).toBe('or 50%?');

    // Spoken price sound-alike ("long eth $500 limit 1450 stop 1400" -> "or 1,415?"; impossible swaps stay omitted)
    box.say('long eth $500 limit 1450 stop 1400');
    expect(box.read().rows[0]?.soundAlike).toEqual({ label: 'or 1,415?', line: 'long eth $500 limit 1415 stop 1400' });
    // Spoken stop percentage sound-alike ("long sol $500 stop 15%" -> "or 50%?")
    box.say('long sol $500 stop 15%');
    expect(box.read().rows[0]?.soundAlike?.label).toBe('or 50%?');
    // Impossible/far-from-market price swap is never offered
    box.say('long btc 500 limit 40000 stop 13000');
    expect(box.read().rows[0]?.soundAlike).toBeUndefined();

    // Discarded self-corrected teen/ten number does NOT offer a bogus sound-alike.
    box.say('long btc 50 bucks wait no make it 200 stop 3%');
    expect(box.read().rows[0]?.title).toBe('Long BTC, 200 USDC');
    expect(box.read().rows[0]?.soundAlike).toBeUndefined();

    // Leverage ("15x") is never treated as an amount/price/% sound-alike.
    box.say('long btc 200 15x stop 3%');
    expect(box.read().rows[0]?.soundAlike).toBeUndefined();

    // Clicking "or $15?" switches cleanly to typed $15 (no soundAlike nagging afterward) and Review never blocks.
    box.say('long btc 50 stop 3%');
    const altLine = box.read().rows[0]!.soundAlike!.line;
    box.type(altLine);
    expect(box.read().rows[0]?.title).toBe('Long BTC, 15 USDC');
    expect(box.read().rows[0]?.soundAlike).toBeUndefined();

    // 2. Typed text NEVER shows a sound-alike offer.
    box.type('long btc 50 stop 3%');
    expect(box.read().rows[0]?.title).toBe('Long BTC, 50 USDC');
    expect(box.read().rows[0]?.soundAlike).toBeUndefined();

    // 3. Spoken trade with sound-alike never blocks pressing Enter to open Review for the understood amount once seen.
    box.say('long btc 50 stop 3%');
    clock += 1_000;
    box.run(box.read().rows[0]);
    expect(review).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ do: 'open', market: 'BTC-PERP', size: { in: 'quote', amount: '50' } }));
  });
});

describe('LocalVoice in-page fallback (Brave out-of-the-box)', () => {
  function makeFakeInPage(opts: { cached?: boolean; failPrepareOnce?: boolean } = {}) {
    let cached = opts.cached ?? false;
    let failOnce = opts.failPrepareOnce ?? false;
    let prepareCalls = 0;
    let cancelPrepareCalls = 0;
    const captures: {
      lang: string;
      stopped: number;
      aborted: number;
      emitUnderstanding: () => void;
      emitResult: (text: string) => void;
      emitError: (code: 'not-allowed' | 'audio-capture' | 'no-speech' | 'failed') => void;
    }[] = [];

    const backend: InPageVoiceBackend = {
      modelLabelMb: 190,
      async isCached() {
        return cached;
      },
      async prepare(onProgress) {
        prepareCalls += 1;
        onProgress?.(42);
        if (failOnce) {
          failOnce = false;
          throw new Error('checksum mismatch');
        }
        onProgress?.(100);
        cached = true;
      },
      cancelPrepare() {
        cancelPrepareCalls += 1;
      },
      async startCapture(cOpts): Promise<InPageCaptureSession> {
        const rec = {
          lang: cOpts.lang,
          stopped: 0,
          aborted: 0,
          emitUnderstanding: () => cOpts.onUnderstanding(),
          emitResult: (text: string) => cOpts.onResult(text),
          emitError: (code: 'not-allowed' | 'audio-capture' | 'no-speech' | 'failed') => cOpts.onError(code),
        };
        captures.push(rec);
        cOpts.onListening();
        return {
          stop() {
            rec.stopped += 1;
          },
          abort() {
            rec.aborted += 1;
          },
        };
      },
    };
    return {
      backend,
      captures,
      get prepareCalls() {
        return prepareCalls;
      },
      get cancelPrepareCalls() {
        return cancelPrepareCalls;
      },
    };
  }

  it('falls back to in-page local speech when native available() returns unavailable (Brave), asks before download, retries on failure, and switches EN/DE with no second download', async () => {
    const { Ctor } = makeFakeRecognition({ avail: 'unavailable' });
    const fake = makeFakeInPage({ cached: false, failPrepareOnce: true });
    const heard: { text: string; alts: readonly string[]; isFinal: boolean }[] = [];
    const notices: (string | null)[] = [];
    const v = new LocalVoice(
      {
        onHear: (text, alts, isFinal) => heard.push({ text, alts, isFinal }),
        onChange: (s) => notices.push(s.notice),
      },
      { lang: 'en-US', env: { Recognition: Ctor, inPage: () => Promise.resolve(fake.backend) } },
    );

    // First press probes native -> unavailable -> falls back to in-page -> asks before 190 MB download!
    expect(await v.start(MARKETS)).toBe(false);
    expect(fake.prepareCalls).toBe(0);
    expect(v.read().status).toBe('confirm-download');
    expect(v.read().langs).toEqual(['en-US', 'de-DE']);
    expect(v.read().downloadPrompt).toEqual({
      text: 'Speaking needs a one-time download of about 190\u00A0MB (English & German). Your voice then stays on this computer.',
      failed: false,
    });

    // "Not now" dismisses cleanly without downloading.
    v.dismissDownload();
    expect(v.read().status).toBe('downloadable');
    expect(fake.prepareCalls).toBe(0);

    // Confirm download -> checksum failure -> shows "Try again".
    expect(await v.confirmDownload(MARKETS)).toBe(false);
    expect(fake.prepareCalls).toBe(1);
    expect(v.read().status).toBe('confirm-download');
    expect(v.read().downloadPrompt?.failed).toBe(true);
    expect(notices).toContain('Downloading on-device voice model… 42%');

    // Retry succeeds -> listens locally -> Understanding… -> delivers transcript.
    expect(await v.confirmDownload(MARKETS)).toBe(true);
    expect(fake.prepareCalls).toBe(2);
    expect(v.read().status).toBe('listening');
    expect(fake.captures).toHaveLength(1);
    expect(fake.captures[0]!.lang).toBe('en-US');

    fake.captures[0]!.emitUnderstanding();
    expect(v.read().notice).toBe('Understanding…');
    fake.captures[0]!.emitResult('Long Bitcoin $50, stop 3%.');
    expect(v.read().status).toBe('ready');
    expect(v.read().notice).toBeNull();
    expect(heard).toEqual([{ text: 'Long Bitcoin $50, stop 3%.', alts: [], isFinal: true }]);

    // Switching to German uses the exact same cached multilingual model with ZERO second download.
    v.setLang('de-DE');
    expect(v.read().lang).toBe('de-DE');
    expect(v.read().downloadPrompt).toBeNull();
    expect(await v.start(MARKETS)).toBe(true);
    expect(fake.prepareCalls).toBe(2);
    expect(fake.captures).toHaveLength(2);
    expect(fake.captures[1]!.lang).toBe('de-DE');
  });

  it('drops a late in-page transcript when aborted during "Understanding…" (e.g. manual typing or paste)', async () => {
    const { Ctor } = makeFakeRecognition({ avail: 'unavailable' });
    const fake = makeFakeInPage({ cached: true });
    const heard: string[] = [];
    const v = new LocalVoice(
      { onHear: (text) => heard.push(text), onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, inPage: fake.backend } },
    );
    expect(await v.start(MARKETS)).toBe(true);
    expect(v.read().status).toBe('listening');

    // User finishes speaking -> enters Understanding… ('checking') while Whisper transcribes.
    fake.captures[0]!.emitUnderstanding();
    expect(v.read().status).toBe('checking');
    expect(v.read().notice).toBe('Understanding…');

    // User types/pastes a different command -> aborts pending transcription.
    v.abort();
    expect(v.read().status).toBe('ready');
    expect(v.read().notice).toBeNull();

    // Late Whisper result arrives after user took over typing -> must be dropped completely.
    fake.captures[0]!.emitResult('Long Bitcoin $500, stop 3%.');
    expect(heard).toEqual([]);
  });

  it('refuses cleanly without offering a 190 MB download when the server does not serve /voice/* assets', async () => {
    const { Ctor } = makeFakeRecognition({ avail: 'unavailable' });
    const fake = makeFakeInPage({ cached: false });
    const backend: InPageVoiceBackend = { ...fake.backend, isServed: async () => false };
    const v = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, inPage: backend } },
    );
    expect(await v.start(MARKETS)).toBe(false);
    expect(v.read().status).toBe('unavailable');
    expect(v.read().downloadPrompt).toBeNull();
    expect(v.read().notice).toBe(UNAVAILABLE_NOTICE);
    expect(fake.prepareCalls).toBe(0);
  });

  it('keeps native Chrome SODA active when native available() returns available/downloadable and never loads in-page fallback', async () => {
    const loaderSpy = vi.fn(async () => makeFakeInPage().backend);
    const { Ctor, instances } = makeFakeRecognition({ avail: 'available' });
    const v = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, inPage: loaderSpy } },
    );
    expect(await v.start(MARKETS)).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.processLocally).toBe(true);
    expect(loaderSpy).not.toHaveBeenCalled();
  });

  it('uses the in-page fallback even if a prior native SpeechRecognition.available() call crashed the tab', async () => {
    const data = new Map<string, string>([[PROBE_CRASH_KEY, '1']]);
    const storage: VoiceStorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    const availSpy = vi.fn(async (): Promise<LocalAvailability> => 'available');
    const { Ctor } = makeFakeRecognition({ avail: availSpy });
    const fake = makeFakeInPage({ cached: true });

    const v = new LocalVoice(
      { onHear: () => undefined, onChange: () => undefined },
      { lang: 'en-US', env: { Recognition: Ctor, storage, inPage: fake.backend } },
    );
    expect(v.read().status).toBe('idle');
    expect(await v.start(MARKETS)).toBe(true);
    expect(availSpy).not.toHaveBeenCalled();
    expect(v.read().status).toBe('listening');
    expect(fake.captures).toHaveLength(1);
  });

  it('resamples 48 kHz mono PCM to 16 kHz cleanly', () => {
    const src = new Float32Array(480);
    for (let i = 0; i < src.length; i++) src[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000);
    const dst = resampleTo16k(src, 48_000);
    expect(dst.length).toBe(160);
    expect(Math.abs(dst[0]!)).toBeLessThan(1e-6);
    expect(Math.abs(dst[10]! - Math.sin((2 * Math.PI * 440 * 10) / 16_000))).toBeLessThan(0.02);
  });
});
