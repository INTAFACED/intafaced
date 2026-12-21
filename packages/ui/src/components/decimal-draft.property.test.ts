// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { setDisplayLocale } from '@intafaced/i18n/display';
import { Input } from './input.js';
import { DecimalInput } from '../lit/components/b2-basics.js';
import { AmountField } from '../lit/components/amount-field.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Kind = 'Input' | 'DecimalInput' | 'labelled DecimalInput' | 'AmountField' | 'hero AmountField';
type Mark = '.' | ',';
interface Box {
  kind: Kind;
  precision: number;
  mark: Mark;
}
type Entry =
  | { typed: string; amount: boolean }
  | { pasted: string; cells: string[] }
  | { given: string }
  | { before: string; pasted: string; amount: string | null };

function amountOf(text: string): string | null {
  const m = /^([0-9]*)[.,]?([0-9]*)$/.exec(text);
  if (m === null || text === '') return null;
  const int = m[1]!.replace(/^0+/, '') || '0';
  const frac = m[2]!.replace(/0+$/, '');
  return frac === '' ? int : int + '.' + frac;
}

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
      case 'hero AmountField':
        return React.createElement(AmountField, {
          label: 'Size',
          size: 'hero',
          value,
          onChange: set,
          precision,
          decimalSeparator: mark,
        });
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
    kind: fc.constantFrom<Kind>('Input', 'DecimalInput', 'labelled DecimalInput', 'AmountField', 'hero AmountField'),
    precision: fc.integer({ min: 0, max: 18 }),
    mark: fc.constantFrom<Mark>('.', ','),
  })
  .map((b) => (b.kind === 'Input' || b.kind.endsWith('AmountField') ? b : { ...b, mark: '.' }));

const digits = fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');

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
    .filter((typed) => !new RegExp('^[1-9][0-9]{0,2}\\' + (box.mark === '.' ? ',' : '.') + '[0-9]{3}$').test(typed))
    .map((typed) => ({ typed, amount: true }));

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

const pastedCells = (box: Box): fc.Arbitrary<Entry> => {
  const cell = fc
    .tuple(fc.array(digits, { minLength: 1, maxLength: 5 }), fc.option(fc.array(digits, { minLength: 1, maxLength: 6 })))
    .map(([int, frac]) => int.join('') + (frac === null ? '' : box.mark + frac.join('')));
  const cut = fc.constantFrom('\t', '\n', '\r\n');
  return fc
    .record({ cells: fc.array(cell, { minLength: 1, maxLength: 3 }), between: cut, lead: fc.option(cut), tail: fc.option(cut) })
    .map(({ cells, between, lead, tail }) => ({ pasted: (lead ?? '') + cells.join(between) + (tail ?? ''), cells }));
};

const givenAmount = (box: Box): fc.Arbitrary<Entry> =>
  fc
    .tuple(fc.array(digits, { minLength: 1, maxLength: 30 }), fc.array(digits, { minLength: 1, maxLength: Math.max(1, box.precision) }))
    .map(([int, frac]) => ({ given: int.join('') + (box.precision === 0 ? '' : '.' + frac.join('')) }));

const groupMark = fc.constantFrom(' ', '\u00a0', '\u202f', "'", '’');
const digitRun = (minLength: number, maxLength: number) => fc.array(digits, { minLength, maxLength }).map((ds) => ds.join(''));

const pastedOverAmount = (box: Box): fc.Arbitrary<Entry> =>
  fc.oneof(
    fc
      .record({
        before: givenAmount(box),
        head: fc.tuple(fc.constantFrom('1', '2', '3', '4', '5', '6', '7', '8', '9'), digitRun(0, 2)).map(([d, ds]) => d + ds),
        groups: fc.array(digitRun(3, 3), { minLength: 1, maxLength: 3 }),
        mark: groupMark,
        frac: fc.option(digitRun(1, 6)),
        label: fc.option(fc.constantFrom('EUR ', '$', 'USDC ')),
        unit: fc.option(fc.constantFrom(' €', ' USDC', '\n', '\r\n', ' USDC\n')),
      })
      .map(({ before, head, groups, mark, frac, label, unit }) => ({
        before: (before as { given: string }).given,
        pasted: (label ?? '') + [head, ...groups].join(mark) + (frac === null ? '' : box.mark + frac) + (unit ?? ''),
        amount: cutDown(head + groups.join('') + (frac === null ? '' : '.' + frac), box.precision),
      })),
    fc
      .record({ before: givenAmount(box), a: digitRun(1, 5), frac: fc.option(digitRun(1, 4)), mark: groupMark, b: digitRun(1, 5) })
      .filter(({ a, frac, b }) => frac !== null || a.length > 3 || b.length !== 3)
      .map(({ before, a, frac, mark, b }) => ({
        before: (before as { given: string }).given,
        pasted: a + (frac === null ? '' : box.mark + frac) + mark + b,
        amount: null,
      })),
  );

const cases = boxes.chain((box) =>
  fc.record({
    box: fc.constant(box),
    entry: fc.oneof(takenAmount(box), anyKeys, pastedCells(box), givenAmount(box), pastedOverAmount(box)),
  }),
);

describe('a decimal box holds only an amount the person entered, never a different number', () => {
  // Catches: a decimal box holding a different number than the person entered: a refused mark letting later digits
  // join on (0,02 held as 2), or two pasted cells read as one amount (12\t34 held as 1234), or two numbers a space or
  // apostrophe joins read as one larger amount over the person's own (12 34 held as 1234). Types see
  // only a string, and example cases pin a few keys in one box at one precision.
  it('typed key by key or pasted, or set from outside, in Input, DecimalInput and AmountField (#13397, #9955)', async () => {
    await fc.assert(
      fc.asyncProperty(cases, async ({ box, entry }) => {
        const page = draw(box, 'given' in entry ? entry.given : 'before' in entry ? entry.before : '');
        try {
          const input = page.host.querySelector('input')!;
          if ('typed' in entry) for (const key of entry.typed) await typeKey(input, key);
          else if ('pasted' in entry) await paste(input, entry.pasted);
          const held = page.held();
          const shown = input.value;
          if (held !== '') {
            expect(held).toMatch(/^[0-9]+(\.[0-9]*)?$/);
            expect(held.split('.')[1]?.length ?? 0).toBeLessThanOrEqual(box.precision);
            expect(amountOf(shown)).toBe(amountOf(held));
          }
          if ('given' in entry) {
            expect(held).toBe(entry.given);
            expect(shown).toBe(entry.given.replace('.', box.mark));
          } else if ('before' in entry) {
            if (entry.amount === null) {
              expect(held).toBe(entry.before);
              expect(shown).toBe(entry.before.replace('.', box.mark));
            } else expect(amountOf(held)).toBe(entry.amount);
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

  // Catches: a box refusing the figure the app itself shows in the person's language (12,34,567.89 in Hindi), or
  // reading that grouping in a language that never writes it. Only a rendered box shows its paste uses the language.
  it('reads lakh grouping only in the language the person sees figures in', async () => {
    const kinds: Kind[] = ['Input', 'DecimalInput', 'labelled DecimalInput', 'AmountField', 'hero AmountField'];
    try {
      for (const [language, held] of [
        ['hi', '1234567.89'],
        ['en', '5'],
      ] as const) {
        setDisplayLocale(language);
        for (const kind of kinds) {
          const page = draw({ kind, precision: 2, mark: '.' }, '5');
          try {
            await paste(page.host.querySelector('input')!, '12,34,567.89');
            expect({ language, kind, held: page.held() }).toEqual({ language, kind, held });
          } finally {
            page.unmount();
          }
        }
      }
    } finally {
      setDisplayLocale('en');
    }
  });
});
