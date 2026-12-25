// @vitest-environment happy-dom
/**
 * React-level regression tests for on-device voice + command box interaction:
 * - Desk keydown (`Enter` / `Shift` / `ArrowDown`) never drops competing ASR alternatives ("$50 or $15?").
 * - Enter/Space on a focused button inside the command dialog activates the button instead of opening Review.
 * - `useVoice` NEVER calls `SpeechRecognition.available()`, `install()`, or `new SpeechRecognition()` on load/open/close;
 *   it asks the browser only on the first explicit microphone press, and aborts cleanly on close (`true -> false`).
 * - Glass `asked()` never hijacks spoken trade sentences containing "if it drops 3%".
 */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Live, Market, Plug, Preview, Quote } from '../../plug.ts';
import type { Asset, Board, MarketsPart } from '../../plug/markets.ts';
import { createSay } from '../../live/say/index.ts';
import { asked } from '../../ui/glass/asked.tsx';
import { useCommand } from './use-command.ts';
import { useVoice, type VoiceHook } from './use-voice.ts';
import { UNAVAILABLE_NOTICE, type LocalAvailability } from './voice.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(one: Partial<T>): T => one as T;
const live = <T,>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const unknown = <T,>(): Live<T> => ({ read: () => ({ is: 'unknown', why: 'offline' }), watch: () => () => undefined });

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
];

const QUOTES: Record<string, Quote> = {
  'BTC-PERP': partial<Quote>({ mark: '45048', bid: '45048', ask: '45049' }),
  'ETH-PERP': partial<Quote>({ mark: '1470.1', bid: '1470.1', ask: '1470.1' }),
};

let hostEl: HTMLElement;
let root: Root;

beforeEach(() => {
  hostEl = document.createElement('div');
  document.body.appendChild(hostEl);
  root = createRoot(hostEl);
});

afterEach(async () => {
  await act(async () => root.unmount());
  hostEl.remove();
  Reflect.deleteProperty(globalThis, 'SpeechRecognition');
  sessionStorage.clear();
});

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe('Voice & Command React wiring', () => {
  it('keeps competing "$50 or $15?" alternatives on Enter/Shift and lets a focused mic button handle Enter natively', async () => {
    const say = createSay({
      markets: live(MARKETS),
      quotes: live(QUOTES),
      account: live({ equity: '29212.63', free: '22051.96' }),
      positions: live([]),
      orders: live([]),
      holdings: live([]),
      watchlist: live(['BTC-PERP']),
      trades: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    });
    const review = vi.fn();
    const micClicked = vi.fn();
    const plug = partial<Plug>({
      mode: 'test',
      markets: live(MARKETS),
      positions: live([]),
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      trades: live([]),
      watchlist: { ...live(['BTC-PERP']), set: () => undefined },
      quotes: live(QUOTES),
      account: live(partial<Account>({ equity: '29212.63', free: '22051.96' })),
      who: live({ as: 'person', name: null, blocked: null }),
      quote: (id) => live(partial<Quote>(QUOTES[id] ?? { mark: '1' })),
      book: () => live({ bids: [], asks: [] }),
      preview: () => partial<Preview>({ price: '45048', problems: [] }),
      say,
    });

    let api!: ReturnType<typeof useCommand>;
    function Harness(): JSX.Element {
      const box = useCommand(plug, { here: () => 'BTC-PERP', open: () => undefined, review });
      api = box;
      return (
        <div {...box.window}>
          <input {...box.field} />
          <button type="button" className="voiceBtn" onClick={micClicked}>
            Mic
          </button>
        </div>
      );
    }

    await act(async () => root.render(<Harness />));
    await act(async () => {
      api.command.open();
      api.command.say('long btc fifty bucks stop 3%', ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%']);
    });

    const input = hostEl.querySelector('input')!;
    expect(input.value).toBe('long btc fifty bucks stop 3%');

    // Pressing Shift or Enter in the field must NEVER discard competing alternatives or open $50 Review.
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(review).not.toHaveBeenCalled();
    expect(api.command.read().groups[0]?.title).toMatch(/\$50 or \$15/i);
    expect(api.command.read().at).toBe(-1);
    expect(api.command.read().rows.map((r) => r.title)).toEqual(['Long BTC, $50 · stop 3%', 'Long BTC, $15 · stop 3%']);

    // Now resolve to an exact trade and focus the Mic button: Enter on the button must NOT open Review.
    await act(async () => {
      api.command.type('long btc 50 stop 3%');
    });
    const mic = hostEl.querySelector<HTMLButtonElement>('.voiceBtn')!;
    mic.focus();
    await act(async () => {
      mic.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(review).not.toHaveBeenCalled();
  });

  it('never calls SpeechRecognition.available(), install(), or constructor on load/open/close — only on first mic press', async () => {
    const instances: { aborted: number; started: number }[] = [];
    const availableSpy = vi.fn(async (): Promise<LocalAvailability> => 'available');
    const installSpy = vi.fn(async (): Promise<boolean> => true);
    class FakeSpeechRecognition {
      static available = availableSpy;
      static install = installSpy;
      lang = 'en-US';
      continuous = false;
      interimResults = true;
      maxAlternatives = 3;
      private _local = false;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onresult: (() => void) | null = null;
      onerror: (() => void) | null = null;
      started = 0;
      aborted = 0;
      constructor() {
        instances.push(this);
      }
      get processLocally(): boolean {
        return this._local;
      }
      set processLocally(v: boolean) {
        this._local = v;
      }
      start() {
        this.started += 1;
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.aborted += 1;
      }
    }
    Reflect.set(globalThis, 'SpeechRecognition', FakeSpeechRecognition);

    let hook!: VoiceHook;
    function Probe({ open }: { open: boolean }): JSX.Element {
      hook = useVoice({ open, markets: MARKETS, onHear: () => undefined });
      return <span data-status={hook.state.status} />;
    }

    // Mounting closed (like Glass Home), opening ⌘K, and closing it again must NEVER ask the browser about speech.
    await act(async () => root.render(<Probe open={false} />));
    await act(flush);
    expect(availableSpy).not.toHaveBeenCalled();
    expect(installSpy).not.toHaveBeenCalled();
    expect(instances).toHaveLength(0);
    expect(hook.supported).toBe(true);
    expect(hook.multiLang).toBe(false);
    expect(hook.state.status).toBe('idle');

    await act(async () => root.render(<Probe open={true} />));
    await act(flush);
    expect(availableSpy).not.toHaveBeenCalled();
    expect(installSpy).not.toHaveBeenCalled();
    expect(instances).toHaveLength(0);

    await act(async () => root.render(<Probe open={false} />));
    await act(flush);
    expect(availableSpy).not.toHaveBeenCalled();

    // Only the first explicit press of the microphone asks the browser and starts local capture.
    await act(async () => root.render(<Probe open={true} />));
    await act(async () => {
      hook.toggle();
      await flush();
    });
    expect(availableSpy).toHaveBeenCalled();
    expect(hook.state.status).toBe('listening');
    expect(hook.multiLang).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.started).toBe(1);

    // Closing must immediately abort the recognizer.
    await act(async () => root.render(<Probe open={false} />));
    expect(instances[0]!.aborted).toBe(1);
    expect(hook.state.status).toBe('ready');
  });

  it('hides the mic and shows a plain notice on first press when the browser answers unavailable, without asking on load', async () => {
    const availableSpy = vi.fn(async (): Promise<LocalAvailability> => 'unavailable');
    class UnavailableSpeechRecognition {
      static available = availableSpy;
      private _local = false;
      get processLocally(): boolean {
        return this._local;
      }
      set processLocally(v: boolean) {
        this._local = v;
      }
      start() {}
      stop() {}
      abort() {}
    }
    Reflect.set(globalThis, 'SpeechRecognition', UnavailableSpeechRecognition);

    let hook!: VoiceHook;
    function Probe(): JSX.Element {
      hook = useVoice({ open: false, markets: MARKETS, onHear: () => undefined });
      return <span data-status={hook.state.status} />;
    }

    await act(async () => root.render(<Probe />));
    await act(flush);
    expect(availableSpy).not.toHaveBeenCalled();
    expect(hook.supported).toBe(true);

    await act(async () => {
      hook.toggle();
      await flush();
    });
    expect(availableSpy).toHaveBeenCalled();
    expect(hook.supported).toBe(false);
    expect(hook.state.status).toBe('unavailable');
    expect(hook.state.notice).toBe(UNAVAILABLE_NOTICE);
  });

  it('does not let Glass asked() hijack a spoken trade with an "if it drops 3%" stop clause or two coins', () => {
    const btcAsset = partial<Asset>({
      id: 'BTC',
      symbol: 'BTC',
      name: 'Bitcoin',
      group: 'crypto',
      main: 'BTC-PERP',
      markets: ['BTC-PERP'],
    });
    const ethAsset = partial<Asset>({
      id: 'ETH',
      symbol: 'ETH',
      name: 'Ethereum',
      group: 'crypto',
      main: 'ETH-PERP',
      markets: ['ETH-PERP'],
    });
    const plug = partial<Plug>({
      markets: live(MARKETS),
      quotes: live(QUOTES),
      quote: (id) => live(partial<Quote>(QUOTES[id] ?? { mark: '1' })),
      positions: unknown(),
      holdings: unknown(),
      orders: unknown(),
      dangers: unknown(),
      account: unknown(),
      who: live({ as: 'visitor', name: null, blocked: null }),
      change: () => unknown(),
      daily: partial<MarketsPart>({
        assets: live([btcAsset, ethAsset]),
        asset: (id) => live(id.startsWith('BTC') ? btcAsset : ethAsset),
        board: live(partial<Board>({ rows: {} })),
        find: () => [],
      }),
    });

    expect(
      asked(
        plug,
        'Uh, buy me like five hundred bucks of bitcoin and, no wait, make it ethereum, and get me out if it drops three percent',
        false,
      ),
    ).toBeNull();
    expect(
      asked(
        plug,
        'Uh, long like five hundred bucks of bitcoin and, no wait, make it ethereum, and get me out if it drops three percent',
        false,
      ),
    ).toBeNull();
  });

  it('asks before first voice download, lets typing continue, and retries a failed download cleanly', async () => {
    let installed = false;
    let failFirst = true;
    const installCalls: unknown[] = [];
    const availableSpy = vi.fn(async (): Promise<LocalAvailability> => (installed ? 'available' : 'downloadable'));
    class FakeDownloadRec {
      static available = availableSpy;
      static install = async (opts: unknown): Promise<boolean> => {
        installCalls.push(opts);
        if (failFirst) {
          failFirst = false;
          return false;
        }
        installed = true;
        return true;
      };
      lang = 'en-US';
      continuous = false;
      interimResults = true;
      maxAlternatives = 3;
      private _local = false;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onresult: (() => void) | null = null;
      onerror: (() => void) | null = null;
      get processLocally(): boolean {
        return this._local;
      }
      set processLocally(v: boolean) {
        this._local = v;
      }
      start() {
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    Reflect.set(globalThis, 'SpeechRecognition', FakeDownloadRec);

    let hook!: VoiceHook;
    function DownloadHarness(): JSX.Element {
      hook = useVoice({ open: true, markets: MARKETS, onHear: () => undefined });
      return (
        <div>
          <button type="button" className="mic" onClick={hook.toggle}>
            Mic
          </button>
          {hook.state.status === 'confirm-download' && hook.state.downloadPrompt && (
            <div className="ask">
              <span>{hook.state.downloadPrompt.text}</span>
              <button type="button" className="go" onClick={hook.confirmDownload}>
                {hook.state.downloadPrompt.failed ? 'Try again' : 'Download'}
              </button>
              <button type="button" className="no" onClick={hook.dismissDownload}>
                Not now
              </button>
            </div>
          )}
        </div>
      );
    }

    await act(async () => root.render(<DownloadHarness />));
    await act(flush);
    expect(availableSpy).not.toHaveBeenCalled();
    expect(hook.supported).toBe(true);
    expect(hook.state.status).toBe('idle');

    // First click probes and asks — zero bytes downloaded yet.
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('.mic')!.click();
      await flush();
    });
    expect(availableSpy).toHaveBeenCalled();
    expect(installCalls).toHaveLength(0);
    expect(hostEl.querySelector('.ask')?.textContent).toContain('about 230 MB');
    expect(hostEl.querySelector('.go')?.textContent).toBe('Download');
    expect(hostEl.querySelector('.no')?.textContent).toBe('Not now');

    // First download fails -> shows "Try again" and can retry cleanly.
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('.go')!.click();
      await flush();
    });
    expect(installCalls).toHaveLength(1);
    expect(hostEl.querySelector('.go')?.textContent).toBe('Try again');

    // Second attempt succeeds -> listening.
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('.go')!.click();
      await flush();
    });
    expect(installCalls).toHaveLength(2);
    expect(hook.state.status).toBe('listening');
  });
});
