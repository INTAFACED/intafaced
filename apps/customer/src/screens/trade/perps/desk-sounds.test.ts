// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueFill } from '../../../features/trade/venue-api';
import type { ActionResult } from '../../../features/trade/venue/VenueKit';
import { savePreferences } from '../../../shared/preferences';
import { deskSounds, type DeskSound } from './desk-sounds';

const OWNER = '0x1111111111111111111111111111111111111111';
const ASOF = '2026-12-03T00:00:00.000Z';
const fill = (fillId: string, order: string | null): VenueFill => ({
  fillId,
  venueClientOrderId: order,
  symbol: 'BTC-PERP',
  side: 'buy',
  price: '60000',
  amount: '0.1',
  role: 'taker',
  venueFee: '1',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: ASOF,
});
const accepted = (nonce: string): ActionResult => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
  reused: false,
  clientOrderId: '0xa',
  nonce,
});
const refusedByVenue = (nonce: string, reused = false): ActionResult => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: false, refusal: { code: 'insufficient_margin', detail: 'TEST' }, asOf: ASOF } as never,
  reused,
  clientOrderId: '0xa',
  nonce,
});
const refusedByDoor = (): ActionResult => ({ kind: 'refused', code: 'trade.test', message: 'TEST', beforeWallet: true });

let played: DeskSound[];
let desk: ReturnType<typeof deskSounds>;
beforeEach(() => {
  played = [];
  desk = deskSounds((sound) => played.push(sound));
  savePreferences({ soundLoading: true, soundTrading: true });
});
afterEach(() => {
  savePreferences({ soundLoading: false, soundTrading: false });
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the perp desk sounds', () => {
  it('plays one sound when the desk is ready, and none when it is drawn again', () => {
    desk.ready();
    desk.ready();
    expect(played).toEqual(['ready']);
  });

  it('plays once for an order that fills: nothing for the fills already there, a repeated message or its other parts', () => {
    const old = fill('1', '0xold');
    desk.fills(OWNER, [old]);
    expect(played).toEqual([]);
    const first = fill('2', '0xnew');
    desk.fills(OWNER, [first, old]);
    expect(played).toEqual(['filled']);
    desk.fills(OWNER, [first, old]);
    desk.fills(OWNER, [fill('3', '0xnew'), first, old]);
    expect(played).toEqual(['filled']);
    desk.fills(OWNER, [fill('4', null), fill('3', '0xnew'), first, old]);
    expect(played).toEqual(['filled', 'filled']);
  });

  it('plays nothing for what another account had already filled', () => {
    desk.fills(OWNER, []);
    desk.fills('0x2222222222222222222222222222222222222222', [fill('9', '0xother')]);
    expect(played).toEqual([]);
  });

  it('plays once for an order refused, by the venue or before it, and nothing for one accepted or not sent', () => {
    desk.answered(refusedByVenue('1'));
    desk.answered(refusedByVenue('1', true));
    expect(played).toEqual(['refused']);
    const door = refusedByDoor();
    desk.answered(door);
    desk.answered(door);
    expect(played).toEqual(['refused', 'refused']);
    desk.answered(accepted('2'));
    desk.answered({ kind: 'rejected' });
    desk.answered({ kind: 'unknown', clientOrderId: null, nonce: null });
    expect(played).toEqual(['refused', 'refused']);
  });

  it('plays nothing while its choice is off, and nothing late once it is on', () => {
    savePreferences({ soundLoading: false, soundTrading: false });
    desk.ready();
    desk.fills(OWNER, []);
    desk.fills(OWNER, [fill('1', '0xa')]);
    desk.answered(refusedByVenue('1'));
    savePreferences({ soundLoading: true, soundTrading: true });
    desk.ready();
    desk.fills(OWNER, [fill('1', '0xa')]);
    desk.answered(refusedByVenue('1', true));
    expect(played).toEqual([]);
  });
});

describe('the browser audio', () => {
  const started: number[] = [];
  const node = () => ({
    type: '',
    frequency: { value: 0 },
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: (next: unknown) => next,
    start: (at: number) => started.push(at),
    stop: vi.fn(),
  });
  const browser = (state: string, resume: () => Promise<void>) =>
    vi.stubGlobal(
      'AudioContext',
      class {
        state = state;
        currentTime = 0;
        destination = {};
        resume = resume;
        createOscillator = node;
        createGain = node;
      },
    );
  beforeEach(() => {
    started.length = 0;
    vi.resetModules();
  });

  it('makes each sound in code, one after the other', async () => {
    browser('running', async () => undefined);
    const { playDeskSound } = await import('./desk-sounds');
    await playDeskSound('filled');
    await playDeskSound('refused');
    expect(started).toHaveLength(4);
    expect(new Set(started).size).toBe(4);
  });

  it('a browser that blocks audio, lets it through late or has none changes nothing', async () => {
    browser('suspended', () => Promise.reject(new Error('blocked')));
    const blocked = await import('./desk-sounds');
    await expect(blocked.playDeskSound('ready')).resolves.toBeUndefined();

    vi.resetModules();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    browser('suspended', async () => void (now = 5_000));
    const late = await import('./desk-sounds');
    await late.playDeskSound('ready');
    vi.restoreAllMocks();

    vi.resetModules();
    vi.stubGlobal('AudioContext', undefined);
    const none = await import('./desk-sounds');
    await expect(none.playDeskSound('ready')).resolves.toBeUndefined();
    expect(started).toEqual([]);
  });
});
