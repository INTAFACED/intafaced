// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { normalizeAmountToken, search } from './search';
import { getWorld } from './store';
import { closeBox, getUi, openBox, openForm } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' },
    { coin: 'SOL', name: 'Solana', perp: 'SOL-PERP', spot: 'SOL-USDC', last: '150', change: '0.01', volume: '3000000' },
  ];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

const amountsOffered = (query: string) =>
  search(query, null).flatMap((r) => {
    if (r.kind !== 'form') return [];
    const spec = r.spec as { amount?: string; size?: string };
    return [spec.amount ?? spec.size ?? ''].filter(Boolean);
  });

describe('reading a typed amount', () => {
  // Catches: "0,500" read as 500 and "0,050" as 50, a leading zero group taken for thousands
  it('reads a single comma that is not thousands as the decimal point', () => {
    expect(normalizeAmountToken('0,500')).toBe('0.5');
    expect(normalizeAmountToken('0,050')).toBe('0.05');
    expect(normalizeAmountToken('1,5')).toBe('1.5');
    expect(normalizeAmountToken(',5')).toBe('0.5');
    expect(normalizeAmountToken('12,3456')).toBe('12.3456');
  });

  // Catches: commas joined away whatever their groups, so "1,2,3" became 123 and "12,34,567" became 1234567
  it('reads commas as thousands only with 1 to 3 digits first, not all zeros, and exactly 3 in every later group', () => {
    expect(normalizeAmountToken('1,000')).toBe('1000');
    expect(normalizeAmountToken('1,000,000')).toBe('1000000');
    expect(normalizeAmountToken('$1,250.50')).toBe('1250.5');
    expect(normalizeAmountToken('1,2,3')).toBeNull();
    expect(normalizeAmountToken('12,34,567')).toBeNull();
    expect(normalizeAmountToken('1,00,000')).toBeNull();
    expect(normalizeAmountToken('0,000,500')).toBeNull();
    expect(normalizeAmountToken('1234,567')).toBe('1234.567');
    expect(normalizeAmountToken('1,5.3')).toBeNull();
  });

  // Catches: the dot-and-comma form or a lone dotted group changing meaning when the comma rule changed
  it('keeps "1.000,50" as 1000.5 and a lone "1.000" as 1', () => {
    expect(normalizeAmountToken('1.000,50')).toBe('1000.5');
    expect(normalizeAmountToken('1.000')).toBe('1');
    expect(normalizeAmountToken('2k')).toBe('2000');
  });

  // Catches: any of the lab's typed amounts read differently from the agreed rule, including the cases that are no amount
  it('reads every case of the lab table as agreed', () => {
    const table: [string, string | null][] = [
      ['100', '100'],
      ['1,500', '1500'],
      ['1,000,000', '1000000'],
      ['1,250.50', '1250.5'],
      ['$1,250.50', '1250.5'],
      ['12,345.6', '12345.6'],
      ['1,234,567.89', '1234567.89'],
      ['1.5', '1.5'],
      ['1.500', '1.5'],
      ['0.5', '0.5'],
      ['0,5', '0.5'],
      ['1,5', '1.5'],
      ['1,50', '1.5'],
      ['12,5', '12.5'],
      ['0,500', '0.5'],
      ['0,050', '0.05'],
      ['00,500', '0.5'],
      ['1234,567', '1234.567'],
      ['1,0000', '1'],
      ['1,2,3', null],
      ['12,34,567', null],
      ['12,50.5', null],
      ['1,234,56', null],
      ['1234,567,890', null],
      ['1.5.2', null],
      ['1.250.000', null],
      ["1'000", null],
      ['1·000', null],
      ['12.345,67', '12345.67'],
      ['1_000', null],
    ];
    for (const [typed, reads] of table) expect(normalizeAmountToken(typed), typed).toBe(reads);
    seed();
    for (const query of ['1 000 usd in btc', "deposit 1'000", 'deposit 1·000', '1_000 usdc to sol'])
      expect(amountsOffered(query), query).toEqual([]);
  });

  // Catches: a money row offering an amount other than the one typed, such as 500 for "0,500" or 1 for "1 000"
  it('offers money rows only for the amount typed, and none for text that is not an amount', () => {
    seed();
    expect(new Set(amountsOffered('deposit 0,500'))).toEqual(new Set(['0.5']));
    expect(new Set(amountsOffered('withdraw 1,000'))).toEqual(new Set(['1000']));
    for (const query of [
      'deposit 1 000',
      'withdraw 1 000',
      '1 000',
      'deposit 1,2,3',
      'deposit 12,34,567',
      '1,2,3 usdc to sol',
      'long btc 1 000',
      'short btc 1,2,3',
    ]) {
      expect(amountsOffered(query), query).toEqual([]);
    }
    expect(search('deposit 1 000', null).some((r) => /\b1 USDC\b/.test(`${r.label} ${r.sub ?? ''} ${r.right ?? ''}`))).toBe(false);
  });

  // Catches: the amount field dropping every comma, so a pasted "0,500" became 500 in the form
  it('in the amount field, reads a pasted amount by the same rule and refuses one that is not an amount', () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    seed();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const field = () => host.ownerDocument.querySelector<HTMLInputElement>('#bx-amount')!;
    const amount = () => {
      const top = getUi().stack.at(-1);
      return top?.v === 'form' && 'amount' in top.spec ? top.spec.amount : null;
    };
    const paste = (text: string) =>
      act(() => {
        set.call(field(), text);
        field().dispatchEvent(new Event('input', { bubbles: true }));
      });
    try {
      act(() => root.render(<Box />));
      act(() => openBox());
      act(() => openForm({ form: 'deposit', amount: '', method: 'bank' }));
      paste('0,500');
      expect(amount()).toBe('0.5');
      paste('1,000');
      expect(amount()).toBe('1000');
      paste('1,2,3');
      expect(amount()).toBe('1000');
      paste('');
      paste('0,');
      expect(amount()).toBe('0.');
      paste('0,5');
      expect(amount()).toBe('0.5');
    } finally {
      act(() => closeBox(false));
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
