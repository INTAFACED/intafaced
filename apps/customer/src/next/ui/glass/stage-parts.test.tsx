// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { Small } from './stage-parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a price typed on the laptop that stands behind the offered one, because that one moved with the market after the field was chosen.
test('an offered price that moves under the hand stays chosen', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    show = (value: string) => act(() => root.render(<Small label="Stop loss" value={value} set={() => {}} go={() => {}} />)),
    field = () => box.querySelector('input')!;
  try {
    show('47506');
    act(() => field().focus());
    show('47512');
    expect([field().value, field().selectionStart, field().selectionEnd]).toEqual(['47512', 0, 5]);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: "Until now 6", where the stop stands, cut off while another distance is chosen at 1440 × 900 (#22673).
test('what stands under the big number is never cut off', () => {
  const rules = readFileSync('src/next/ui/glass/stage.css', 'utf8').replace(/\s+/g, ' ');
  const under = /& \.big-under \{([^}]*)/.exec(rules)?.[1];
  expect(under).toContain('flex-wrap: wrap;');
  expect(under).not.toMatch(/nowrap|ellipsis|overflow: hidden/);
});
