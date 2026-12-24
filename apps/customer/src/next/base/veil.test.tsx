// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cover, openVeil, STAYS_OPEN, uncovered } from './veil';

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

  // Catches: what was still readable on the beta with everything hidden: the cents of the big total, and sizes that stand without their coin.
  it('covers the cents behind a sum and a size without its coin', async () => {
    await turn(true);
    const Sum = ({ whole, cents }: { whole: string; cents: string }) => (
      <strong>
        {whole}
        <i>{`.${cents}`}</i>
      </strong>
    );
    await show(<Sum whole="$9,999" cents="85" />);
    expect(box.textContent).not.toMatch(/\d/);
    await show(<Sum whole="$9,999" cents="91" />);
    expect(box.textContent).not.toMatch(/\d/);
    await turn(false);
    expect(box.textContent).toBe('$9,999.91');
    expect(
      [
        '0.0381 at 1,567.3',
        'Long 0.001',
        'short 0.5, its stop',
        'Sell 1,200',
        '0.2 done',
        '5 USDe',
        '0.4 wstETH',
        'fee 0.0239. 10,090,160 is still open.',
      ].map(cover),
    ).toEqual([
      '•••• at 1,567.3',
      'Long ••••',
      'short ••••, its stop',
      'Sell ••••',
      '•••• done',
      '•••• USDe',
      '•••• wstETH',
      'fee ••••. •••• is still open.',
    ]);
  });

  it('leaves prices, percentages, times and what the whole market trades', async () => {
    for (const line of [
      '48,415.5 now, +2.50% since 14:05 UTC, 40x, 3 trades',
      'Long 3×, bought at 48,260',
      'S&P 500 SP500',
      'Japan 225 JP225',
      '0 of 1 won',
      'a fee of 0.045%',
      uncovered('Volume $637M'),
    ])
      expect(cover(line)).toBe(line);
    const Tile = () => (
      <p>
        <b>S&P 500</b> <small>SP500</small>
        <span>7,394.8</span> <span>US shares</span>
      </p>
    );
    await show(<Tile />);
    await turn(true);
    expect(box.textContent).toBe('S&P 500 SP5007,394.8 US shares');
    await turn(false);
    await show(<p data-open>${'2.04B'} traded</p>);
    await turn(true);
    expect(box.textContent).toBe('$2.04B traded');
  });

  // Catches: recovery codes, a setup key or an address copied down wrong, because a piece of it reads like a figure with its coin.
  it('never touches a code, a key or an address', async () => {
    await turn(true);
    const codes = ['3FA0B-12CDE', '0D1E2-7ABCD'],
      key = '3PXP 2345 ABCD 7XYZ',
      to = '0x12AB7ABC0F9D2EF05CDE';
    await show(
      <>
        <ol className="y-codes">
          {codes.map((one) => (
            <li key={one}>{one}</li>
          ))}
        </ol>
        <code>{key}</code>
        <p className="address">
          {to.match(/.{1,4}/g)!.map((four, i) => (
            <span key={i}>
              {four}
              <wbr />
            </span>
          ))}
        </p>
      </>,
    );
    expect(box.textContent).toBe(codes.join('') + key + to);
    for (const short of ['to 0xAB12…5FA0', '0x12AB…7ABC']) expect(cover(short)).toBe(short);
    // The parts that show them one time are written so that the veil knows them.
    const written = (file: string): string => readFileSync(join(import.meta.dirname, '../ui', file), 'utf8');
    expect(written('you/form.tsx')).toMatch(/<ol className="y-codes">\s*\{all\.map/);
    expect(written('you/form.tsx')).toMatch(/<code>\{\(key\.match/);
    expect(written('wallet/index.tsx')).toMatch(/<code className="wl-key">\{of\.show/);
  });

  // Catches: an order or a transfer confirmed without its amount in sight, also after somebody renames the class of a review.
  it('never covers an amount that is being confirmed', async () => {
    await turn(true);
    for (const name of STAYS_OPEN) {
      await show(<div className={name}>Buy 0.5 BTC for $24,000</div>);
      expect(box.textContent).toBe('Buy 0.5 BTC for $24,000');
    }
    // A form that stands there all the time opens with the first thing typed in it, and closes when it is empty again.
    const Form = ({ typed }: { typed: string }) => (
      <div data-open={typed !== '' || undefined}>
        <p aria-label="All of $50">All of $50</p>
      </div>
    );
    await show(<Form typed="" />);
    expect(box.textContent).toBe('All of $••••');
    await show(<Form typed="25" />);
    expect(box.textContent).toBe('All of $50');
    await show(<Form typed="" />);
    expect(box.innerHTML).not.toContain('50');
    const ui = join(import.meta.dirname, '../ui');
    const code = (readdirSync(ui, { recursive: true }) as string[])
      .filter((one) => /(?<!\.test)\.tsx$/.test(one))
      .map((one) => readFileSync(join(ui, one), 'utf8'))
      .join('\n');
    for (const name of STAYS_OPEN) expect(code, name).toMatch(new RegExp(`["'\`](?:[^"'\`\\n]* )?${name}[ "'\`]`));
  });
});
