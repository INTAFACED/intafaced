/**
 * Tests for pure on-device voice capture (`LocalVoice`), contextual biasing, N-best transcript extraction,
 * and end-to-end ⌘K spoken-trade wiring (`Command.say` + `rows.ts` + `createSay`).
 */
import { describe, expect, it, vi } from 'vitest';
import type { Account, Live, Market, Plug, Position, Preview, Quote, Trade } from '../../plug.ts';
import { createSay } from '../../live/say/index.ts';
import { Command } from './command.ts';
import { soundsLikeATrade } from './lines.ts';
import {
  LocalVoice,
  UNAVAILABLE_NOTICE,
  buildVoicePhrases,
  extractTranscripts,
  type LocalAvailability,
  type SpeechRecognitionCtor,
  type SpeechRecognitionInstance,
  type SpeechResultEventLike,
  type VoiceState,
} from './voice.ts';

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
  avail?: LocalAvailability | (() => Promise<LocalAvailability>);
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
    private _local: boolean | undefined = undefined;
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
      if (!opts.ignoreProcessLocally) this._local = v;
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

  it('aborts before start() if the browser ignores processLocally = true', async () => {
    const { Ctor, instances } = makeFakeRecognition({ avail: 'available', ignoreProcessLocally: true });
    const v = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor } });
    expect(await v.start(MARKETS)).toBe(false);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.started).toBe(0);
    expect(v.read().status).toBe('unavailable');
    expect(v.read().notice).toBe(UNAVAILABLE_NOTICE);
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
    // Ordinary words like ME are excluded from biasing
    expect(phrasesMade.some((p) => p.phrase === 'ME')).toBe(false);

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

  it('downloads an on-device language pack when downloadable and never falls back to cloud', async () => {
    let installed = false;
    const installCalls: unknown[] = [];
    const { Ctor, instances } = makeFakeRecognition({
      avail: async () => (installed ? 'available' : 'downloadable'),
      install: async (opts) => {
        installCalls.push(opts);
        installed = true;
        return true;
      },
    });
    const statuses: string[] = [];
    const v = new LocalVoice(
      { onHear: () => undefined, onChange: (s) => statuses.push(s.status) },
      { lang: 'de-DE', env: { Recognition: Ctor } },
    );

    expect(await v.probe()).toBe('downloadable');
    expect(await v.start(MARKETS)).toBe(true);
    expect(installCalls).toEqual([{ langs: ['de-DE'], processLocally: true }]);
    expect(statuses).toContain('downloading');
    expect(v.read().status).toBe('listening');
    expect(instances[0]!.processLocally).toBe(true);
    expect(instances[0]!.lang).toBe('de-DE');
  });

  it('aborts cleanly if closed while an async availability check is in flight', async () => {
    let resolveAvail!: (v: LocalAvailability) => void;
    const { Ctor, instances } = makeFakeRecognition({
      avail: () => new Promise<LocalAvailability>((r) => void (resolveAvail = r)),
    });
    const v = new LocalVoice({ onHear: () => undefined, onChange: () => undefined }, { env: { Recognition: Ctor } });
    const pending = v.start(MARKETS);
    v.abort();
    resolveAvail('available');
    expect(await pending).toBe(false);
    expect(instances).toHaveLength(0);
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

  it('builds public-only contextual phrases for EN and DE', () => {
    const de = buildVoicePhrases(MARKETS, 'de-DE').map((x) => x.phrase);
    expect(de).toContain('Bitcoin');
    expect(de).toContain('Prozent');
    expect(de).toContain('Hebel');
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

  function makeBox(empty = false) {
    const posLive = live(empty ? [] : positions);
    const tradesLive = live(trades);
    const say = createSay({
      markets: live(MARKETS),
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
      markets: live(MARKETS),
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
      say,
    });
    const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined, review });
    box.open();
    return { box, review };
  }

  it('recognizes rambling, German, portfolio, and history trade utterances in soundsLikeATrade', () => {
    expect(soundsLikeATrade('Uh, buy me like five hundred bucks of bitcoin stop three percent')).toBe(true);
    expect(soundsLikeATrade('leave ethereum alone and close the rest')).toBe(true);
    expect(soundsLikeATrade('same as yesterday but smaller')).toBe(true);
    expect(soundsLikeATrade('geh mal long Bitcoin für 500 Dollar mit 3% Stopp')).toBe(true);
    expect(soundsLikeATrade('watchlist')).toBe(false);
    expect(soundsLikeATrade('settings')).toBe(false);
  });

  it('surfaces competing ASR alternatives as clickable choices and never auto-sends', () => {
    const { box, review } = makeBox(true);
    box.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    const line = box.read().rows.find((r) => r.id === 'line');
    expect(line?.off).toMatch(/\$50 or \$15/i);
    const choices = box.read().rows.filter((r) => r.thing.is === 'more');
    expect(choices.length).toBe(2);
    expect(review).not.toHaveBeenCalled();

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
  });
});
