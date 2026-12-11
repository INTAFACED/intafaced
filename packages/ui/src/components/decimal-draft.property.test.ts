// @vitest-environment happy-dom
/**
 * Every decimal box (Input's decimal kind, the kit's DecimalInput, AmountField) holds only an amount the person
 * entered, never a different number: "0,02" typed key by key is never 2, and a paste of two cells, 12 and 34, is never
 * 1234. Drawn in a document and typed key by key, as a person types:
 * - an amount the box takes (either mark, at most its precision of decimals, not a thousands lookalike such as
 *   "1,000" on a "." keyboard) is held as exactly that amount, the box shows exactly what was typed, and nothing is
 *   refused;
 * - any other keys leave the box holding "" (and, when it shows text, marked invalid) or the amount of what was typed
 *   up to some key, the box showing that same amount: a refused key never lets the digits after it join on;
 * - a paste of one cell (a copied cell may carry a tab or line break at its edges) holds that amount cut down to the
 *   precision; a paste of two or more cells holds nothing;
 * - an amount set from outside (up to 30 whole digits and the box's precision of decimals, up to 18) is shown digit for
 *   digit, with the person's own mark, and the value stays as it was set.
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Input } from './input.js';
import { DecimalInput } from '../lit/components/b2-basics.js';
import { AmountField } from '../lit/components/amount-field.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Kind = 'Input' | 'DecimalInput' | 'labelled DecimalInput' | 'AmountField';
type Mark = '.' | ',';
interface Box {
  kind: Kind;
  precision: number;
  /** The person's own decimal mark: DecimalInput has only ".". */
  mark: Mark;
}
type Entry = { typed: string; amount: boolean } | { pasted: string; cells: string[] } | { given: string };

/** The amount a text stands for, either mark as the point ("0,50" and "0.5" are both "0.5"), or null if it is none. */
function amountOf(text: string): string | null {
  const m = /^([0-9]*)[.,]?([0-9]*)$/.exec(text);
  if (m === null || text === '') return null;
  const int = m[1]!.replace(/^0+/, '') || '0';
  const frac = m[2]!.replace(/0+$/, '');
  return frac === '' ? int : int + '.' + frac;
}

/** A cell's amount cut down to the precision, as a paste is. */
function cutDown(cell: string, precision: number): string | null {
  const [int = '', frac = ''] = cell.split(/[.,]/);
  return amountOf(precision === 0 ? int : int + '.' + frac.slice(0, precision));
}

function draw(box: Box, given = ''): { host: HTMLElement; held: () => string; unmount: () => void } {
  let held = given;
  function Field() {
    const [value, setValue] = React.useState(given);
    const set = (next: string) => {
      held = next;
      setValue(next);
    };
    const { precision, mark } = box;
    switch (box.kind) {
      case 'Input':
        return React.createElement(Input, {
          kind: 'decimal',
          'aria-label': 'Size',
          value,
          onValueChange: set,
          precision,
          decimalSeparator: mark,
        });
      case 'DecimalInput':
        return React.createElement(DecimalInput, { 'aria-label': 'Size', value, onValueChange: set, precision });
      case 'labelled DecimalInput':
        return React.createElement(DecimalInput, { label: 'Size', value, onValueChange: set, precision });
      case 'AmountField':
        return React.createElement(AmountField, { label: 'Size', value, onChange: set, precision, decimalSeparator: mark });
    }
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(React.createElement(Field)));
  return {
    host,
    held: () => held,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

const setText = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

/** Types one key at the end of the box as a browser does: the text changes, the caret sits after it, an input event fires. */
async function typeKey(input: HTMLInputElement, key: string) {
  input.focus();
  const raw = input.value + key;
  await act(async () => {
    setText.call(input, raw);
    input.setSelectionRange(raw.length, raw.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

async function paste(input: HTMLInputElement, text: string) {
  input.focus();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  await act(async () => {
    input.dispatchEvent(event);
    await Promise.resolve();
  });
}

const boxes: fc.Arbitrary<Box> = fc
  .record({
    kind: fc.constantFrom<Kind>('Input', 'DecimalInput', 'labelled DecimalInput', 'AmountField'),
    precision: fc.integer({ min: 0, max: 18 }),
    mark: fc.constantFrom<Mark>('.', ','),
  })
  .map((b) => (b.kind === 'Input' || b.kind === 'AmountField' ? b : { ...b, mark: '.' }));

const digits = fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');

/** An amount the box takes, typed with either mark: no leading zeros, at most its precision of decimals. */
const takenAmount = (box: Box): fc.Arbitrary<Entry> =>
  fc
    .record({
      int: fc.oneof(
        fc.constant('0'),
        fc
          .tuple(fc.constantFrom('1', '2', '3', '4', '5', '6', '7', '8', '9'), fc.array(digits, { maxLength: 4 }))
          .map(([d, ds]) => d + ds.join('')),
      ),
      mark: fc.constantFrom<Mark>('.', ','),
      frac: fc.option(fc.array(digits, { maxLength: 8 }).map((ds) => ds.join(''))),
    })
    .map(({ int, mark, frac }) => int + (box.precision === 0 || frac === null ? '' : mark + frac.slice(0, box.precision)))
    // "1,000" on a "." keyboard could be a thousand: the box refuses it, by design.
    .filter((typed) => !new RegExp('^[1-9][0-9]{0,2}\\' + (box.mark === '.' ? ',' : '.') + '[0-9]{3}$').test(typed))
    .map((typed) => ({ typed, amount: true }));

/** Any keys: digits, both marks, a minus, a letter. */
const anyKeys: fc.Arbitrary<Entry> = fc
  .array(
    fc.oneof(
      { arbitrary: digits, weight: 4 },
      { arbitrary: fc.constantFrom('.', ','), weight: 2 },
      { arbitrary: fc.constantFrom('-', 'e'), weight: 1 },
    ),
    {
      minLength: 1,
      maxLength: 8,
    },
  )
  .map((keys) => ({ typed: keys.join(''), amount: false }));

/** One or more cells, written with the box's own mark, split by a tab or a line break (a line separator too), as copied from a sheet. */
const pastedCells = (box: Box): fc.Arbitrary<Entry> => {
  const cell = fc
    .tuple(fc.array(digits, { minLength: 1, maxLength: 5 }), fc.option(fc.array(digits, { minLength: 1, maxLength: 6 })))
    .map(([int, frac]) => int.join('') + (frac === null ? '' : box.mark + frac.join('')));
  const cut = fc.constantFrom('\t', '\n', '\r\n', '\u2028');
  return fc
    .record({ cells: fc.array(cell, { minLength: 1, maxLength: 3 }), between: cut, lead: fc.option(cut), tail: fc.option(cut) })
    .map(({ cells, between, lead, tail }) => ({ pasted: (lead ?? '') + cells.join(between) + (tail ?? ''), cells }));
};

/** An amount set from outside (Max, a stepper, a saved order): up to 30 whole digits and the box's precision of decimals. */
const givenAmount = (box: Box): fc.Arbitrary<Entry> =>
  fc
    .tuple(fc.array(digits, { minLength: 1, maxLength: 30 }), fc.array(digits, { minLength: 1, maxLength: Math.max(1, box.precision) }))
    .map(([int, frac]) => ({ given: int.join('') + (box.precision === 0 ? '' : '.' + frac.join('')) }));

const cases = boxes.chain((box) =>
  fc.record({ box: fc.constant(box), entry: fc.oneof(takenAmount(box), anyKeys, pastedCells(box), givenAmount(box)) }),
);

describe('a decimal box holds only an amount the person entered, never a different number', () => {
  // Catches: a decimal box holding a different number than the person entered: a refused mark letting later digits
  // join on (0,02 held as 2), or two pasted cells read as one amount (12\t34 held as 1234). Types see
  // only a string, and example cases pin a few keys in one box at one precision.
  it('typed key by key or pasted, or set from outside, in Input, DecimalInput and AmountField (#13397, #9955)', async () => {
    await fc.assert(
      fc.asyncProperty(cases, async ({ box, entry }) => {
        const page = draw(box, 'given' in entry ? entry.given : '');
        try {
          const input = page.host.querySelector('input')!;
          if ('typed' in entry) for (const key of entry.typed) await typeKey(input, key);
          else if ('pasted' in entry) await paste(input, entry.pasted);
          const held = page.held();
          const shown = input.value;
          // Whatever it holds is a canonical amount within its precision.
          if (held !== '') {
            expect(held).toMatch(/^[0-9]+(\.[0-9]*)?$/);
            expect(held.split('.')[1]?.length ?? 0).toBeLessThanOrEqual(box.precision);
            expect(amountOf(shown)).toBe(amountOf(held));
          }
          if ('given' in entry) {
            expect(held).toBe(entry.given);
            expect(shown).toBe(entry.given.replace('.', box.mark));
          } else if ('pasted' in entry) {
            const expected = entry.cells.length === 1 ? cutDown(entry.cells[0]!, box.precision) : null;
            expect(amountOf(held)).toBe(expected);
          } else if (entry.amount) {
            expect(held).toBe(entry.typed.replace(',', '.'));
            expect(shown).toBe(entry.typed);
            expect(input.hasAttribute('aria-invalid')).toBe(false);
            expect(page.host.querySelector('[role="alert"]')).toBeNull();
          } else if (held === '') {
            if (shown !== '') expect(input.getAttribute('aria-invalid')).toBe('true');
          } else {
            const typedSoFar = [...entry.typed].map((_, i) => amountOf(entry.typed.slice(0, i + 1)));
            expect(typedSoFar).toContain(amountOf(held));
          }
        } finally {
          page.unmount();
        }
      }),
      { includeErrorInReport: true },
    );
  });
});
