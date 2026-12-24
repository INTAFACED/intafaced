// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cover, openVeil, STAYS_OPEN } from './veil';

let root: Root, box: HTMLElement, wanted: boolean, tell: () => void, lift: () => void;
const show = (what: ReactNode) => act(async () => root.render(what));
const turn = (on: boolean) =>
  act(async () => {
    wanted = on;
    tell();
  });
beforeEach(() => {
  document.body.replaceChildren((box = document.createElement('div')));
  root = createRoot(box);
  [wanted, tell] = [false, () => undefined];
  lift = openVeil({ read: () => wanted, watch: (f) => ((tell = f), () => undefined) });
});
afterEach(async () => {
  lift();
  await act(async () => root.unmount());
});

describe('hidden amounts', () => {
  // Catches: somebody's money read on a screen where they hid it: written in one piece or in several, changed later, or only said to a screen reader.
  it('covers dollars and coins wherever they are written, and shows them again as they are now', async () => {
    const Page = ({ worth, size }: { worth: string; size: string }) => (
      <>
        <h1 aria-label={`You have $${worth}`}>${worth}</h1>
        <p>
          You own {size} {'BTC'}, worth −${worth} less a fee of $0.12.
        </p>
        <span>
          <b>{size}</b> <small>ETH</small>
        </span>
        <em data-own>{size}</em>
      </>
    );
    await show(<Page worth="12,345.67" size="0.51" />);
    await turn(true);
    expect(box.textContent).toBe('$••••You own •••• BTC, worth −$•••• less a fee of $••••.•••• ETH••••');
    expect(box.querySelector('h1')!.getAttribute('aria-label')).toBe('You have $••••');
    await show(<Page worth="22,345.67" size="0.62" />);
    expect(box.innerHTML).not.toMatch(/22,345|0\.62|12,345|0\.51/);
    await turn(false);
    expect(box.textContent).toBe('$22,345.67You own 0.62 BTC, worth −$22,345.67 less a fee of $0.12.0.62 ETH0.62');
    expect(box.querySelector('h1')!.getAttribute('aria-label')).toBe('You have $22,345.67');
  });

  it('leaves prices, percentages, times and what the whole market trades', async () => {
    const line = '48,415.5 now, +2.50% since 14:05 UTC, 40x, 3 trades';
    expect(cover(line)).toBe(line);
    await show(<p data-open>${'2.04B'} traded</p>);
    await turn(true);
    expect(box.textContent).toBe('$2.04B traded');
  });

  // Catches: an order or a transfer confirmed without its amount in sight, also after somebody renames the class of a review.
  it('never covers an amount that is being confirmed', async () => {
    await turn(true);
    for (const name of STAYS_OPEN) {
      await show(<div className={name}>Buy 0.5 BTC for $24,000</div>);
      expect(box.textContent).toBe('Buy 0.5 BTC for $24,000');
    }
    const ui = join(import.meta.dirname, '../ui');
    const code = (readdirSync(ui, { recursive: true }) as string[])
      .filter((one) => /(?<!\.test)\.tsx$/.test(one))
      .map((one) => readFileSync(join(ui, one), 'utf8'))
      .join('\n');
    for (const name of STAYS_OPEN) expect(code, name).toMatch(new RegExp(`["'\`](?:[^"'\`\\n]* )?${name}[ "'\`]`));
  });
});
