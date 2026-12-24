// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankDraft, readDraft, sameDraft, useTicketDraft, writeDraft, type TicketDraft } from './ticket-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const MARKET = 'hyperliquid:BTC-PERP';

describe('ticket-draft fast equality and coalesced storage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Catches: a new field added to TicketDraft without updating sameDraft, causing missed edits or stale drafts.
  it('sameDraft detects a difference in every TicketDraft field', () => {
    const base = blankDraft('limit', 'USDC');
    expect(sameDraft(base, { ...base })).toBe(true);
    const mutations: readonly Partial<TicketDraft>[] = [
      { type: 'market' },
      { entersOn: 'breakout' },
      { triggerPrice: '90000' },
      { ladder: true },
      { ladderDraft: { start: '1', end: '', count: '' } },
      { ladderDraft: { start: '', end: '2', count: '' } },
      { ladderDraft: { start: '', end: '', count: '3' } },
      { unit: 'quote' },
      { typedIn: 'quote' },
      { size: '1.5' },
      { value: '100' },
      { share: '50' },
      { fromRisk: true },
      { risk: '25' },
      { price: '85000' },
      { priceTyped: true },
      { adjustPrice: true },
      { marginAsset: 'USDT' },
      { exitUnit: 'percent' },
      { takeProfit: { unit: 'percent', text: '' } },
      { takeProfit: { unit: 'price', text: '95000' } },
      { stopLoss: { unit: 'money', text: '' } },
      { stopLoss: { unit: 'price', text: '80000' } },
      { reduceOnly: true },
      { label: 'desk-1' },
      { tif: 'ALO' },
      { leverage: { times: '5', mode: null } },
      { leverage: { times: null, mode: 'isolated' } },
      { sizeTyped: true },
      { typeChosen: true },
    ];
    for (const patch of mutations) {
      expect(sameDraft(base, { ...base, ...patch })).toBe(false);
    }
  });

  // Catches: coalesced edits losing data on readDraft, failing to flush on unmount, or keeping stale memory after sessionStorage.clear().
  it('coalesces rapid edits, exposes latest draft to readDraft immediately, and flushes on unmount', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const holder: { edit?: (change: Partial<TicketDraft>) => void } = {};
    function Harness() {
      const { edit } = useTicketDraft({
        owner: OWNER,
        market: MARKET,
        blank: blankDraft('limit', 'USDC'),
        offers: () => true,
      });
      holder.edit = edit;
      return null;
    }
    act(() => root.render(<Harness />));
    const apply = holder.edit;
    if (!apply) throw new Error('expected editDraft');
    act(() => {
      apply({ size: '1' });
      apply({ size: '1.' });
      apply({ size: '1.25' });
    });
    expect(setItem).not.toHaveBeenCalled();
    expect(readDraft(OWNER, MARKET)?.size).toBe('1.25');
    act(() => root.unmount());
    host.remove();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(readDraft(OWNER, MARKET)?.size).toBe('1.25');

    sessionStorage.clear();
    expect(readDraft(OWNER, MARKET)).toBeNull();

    writeDraft(OWNER, MARKET, { ...blankDraft('limit', 'USDC'), size: '2' });
    expect(readDraft(OWNER, MARKET)?.size).toBe('2');
  });
});
