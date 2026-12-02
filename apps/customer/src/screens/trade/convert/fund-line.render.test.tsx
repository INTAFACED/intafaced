// @vitest-environment happy-dom
/** A person whose trading account holds none of the From coin sees one line and the button that moves money there. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FundLine, needsFunding } from './fund-line';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('needsFunding', () => {
  it('asks for a deposit only when the coin leg balance is read and zero', () => {
    expect(needsFunding('0', false)).toBe(true);
    expect(needsFunding('0.00', false)).toBe(true);
    expect(needsFunding('5', false)).toBe(false);
    expect(needsFunding(null, false)).toBe(false);
    expect(needsFunding('0', true)).toBe(false);
  });
});

describe('FundLine', () => {
  it('says how to move USDC to the trading account and its button opens the deposit', async () => {
    let opened = 0;
    await act(async () => root.render(<FundLine asset="USDC" onDeposit={() => (opened += 1)} />));
    const line = host.querySelector('[data-testid="cvt-fund"]')!;
    expect(line.querySelector('p')?.textContent).toBe('Your trading account holds no USDC. Move USDC to it from your wallet to convert.');
    const button = line.querySelector('button')!;
    expect(button.textContent).toBe('Deposit USDC');
    await act(async () => button.click());
    expect(opened).toBe(1);
  });
});
