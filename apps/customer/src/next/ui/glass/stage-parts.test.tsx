// @vitest-environment happy-dom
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
