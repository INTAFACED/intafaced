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
        // German answers: from a thousand on they stood open.
        'um 3.500,00 USD niedriger für deine 1.200,5 HYPE',
        '1.234.567 USD',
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
      'um •••• USD niedriger für deine •••• HYPE',
      '•••• USD',
    ]);
  });

  // Catches: "Short 2.65458 · 20×" in the desk's bar and "$••••.95" over a borrowed account. A screen writes such a line in several pieces, and no piece
  // alone says that it is an amount.
  it('reads a line as a person does, however many pieces it is written in', async () => {
    const Line = ({ side, size, cents }: { side: string; size: string; cents: string }) => (
      <>
        <small>Position</small>
        <span>
          {side} {size} · {20}×
        </span>
        <strong>
          {'$10,000'}
          <i>.{cents}</i>
        </strong>
        <p>
          The stop on <b>ANT</b> covers {'7.95'} of {size}. Only {'7.95'} of your {size} <b>ANT</b> short have a stop, at {'158.80'}.
        </p>
        <p>
          <b>BTC</b> <span>{'49,205'}</span> <em>Buy</em>, {8} of {10} times, {3} of {4} trades
        </p>
        <p>
          <span>{'$28.70'}</span>
          <i>4.7%</i>
          <b>{'$611'}</b>
          <em>Buy at {'64.000'}</em>
        </p>
      </>
    );
    await show(<Line side="short" size="2.65458" cents="95" />);
    await turn(true);
    const covered =
      'Positionshort •••• · 20×$••••The stop on ANT covers •••• of ••••. Only •••• of your •••• ANT short have a stop, at 158.80.BTC 49,205 Buy, 8 of 10 times, 3 of 4 trades$••••4.7%$••••Buy at 64.000';
    const seen = () => box.textContent!.replaceAll('\u200b', '');
    expect(seen()).toBe(covered);
    // Only the size changes, or only the cents: the line around them still says what they are.
    await show(<Line side="short" size="3.1" cents="96" />);
    expect(seen()).toBe(covered);
    await turn(false);
    expect(box.textContent).toMatch(/^Positionshort 3\.1 · 20×\$10,000\.96The stop on ANT covers 7\.95 of 3\.1\. /);
    expect(
      ['SOL: 9 of 10 has no stop', 'Partial · 7.95 of 130.34', '24 of 90 days', '0 of 1 won', 'SOL: 10% at 64.000'].map(cover),
    ).toEqual(['SOL: •••• of •••• has no stop', 'Partial · •••• of ••••', '24 of 90 days', '0 of 1 won', 'SOL: 10% at 64.000']);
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

  // Catches: bill amounts and order-danger dollar/coin cuts leaking while "Hide my amounts" is turned on.
  // Catches: with the amounts hidden, "0.1234… BTC" stayed to be read, because "…" stood between the figure and its coin.
  it('covers an amount that is written shortened', async () => {
    expect(cover('You own 0.1234… BTC, worth $7.10')).toBe('You own •••• BTC, worth $••••');
    expect(cover('Long 1,234.56…')).toBe('Long ••••');
    expect(cover('0.1234… of 836.96… BTC filled')).toBe('•••• of •••• BTC filled');
    expect(cover('0.1234… at 1,560')).toBe('•••• at 1,560');
    await show(
      <>
        <p>
          <b>0.1234…</b> BTC in trading
        </p>
        <p>
          You have <span data-own>836.96…</span>
        </p>
      </>,
    );
    await turn(true);
    expect(box.textContent).toBe('•••• BTC in tradingYou have ••••');
  });
  it('covers bill amounts and order-danger cuts while keeping market liquidation prices readable', () => {
    expect(cover('$8,000.00')).toBe('$••••');
    expect(cover('Leaves $3,667.48 too little for Rent on the 1st.')).toBe('Leaves $•••• too little for Rent on the 1st.');
    expect(cover('Cut to $1,313.16')).toBe('Cut to $••••');
    expect(cover('Cut to 0.02656 BTC')).toBe('Cut to •••• BTC');
    expect(cover('Moves the liquidation of your SOL long to 58.20, 4.8% away.')).toBe(
      'Moves the liquidation of your SOL long to 58.20, 4.8% away.',
    );
  });
});
