// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type { Night, Shown } from '../../night';
import type { Answer } from '../../night/answer';
import { Verdict } from './verdict';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.UTC(2026, 11, 22, 15, 20);
/** What the line above the answer needs, and no more. */
const answer: Partial<Answer> = { is: 'go', words: 'You can go.', line: 'Every position has a stop in time.', rows: [], notes: [] };

afterEach(() => vi.useRealTimers());

// Catches: a phone that shows a yes and not that the reading behind it is old, because the line is lost.
test.each([390, 1280])('at %i pixels the age of the reading stands beside the answer', (width) => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  (window as Window & { happyDOM?: { setViewport(size: { width: number }): void } }).happyDOM!.setViewport({ width });
  const sheet = document.head.appendChild(document.createElement('style'));
  sheet.textContent = readFileSync(join(import.meta.dirname, 'night.css'), 'utf8');
  const shown = { seen: NOW - 40_000 } as Shown;
  const night = { read: () => shown, onChange: () => () => {} } as Partial<Night> as Night;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() =>
    root.render(
      <Verdict night={night} answer={answer as Answer} watchingSince={null} example={false} complete>
        <b>0xab12…ab12</b>
      </Verdict>,
    ),
  );
  const age = [...document.querySelectorAll('.identity span')].find((one) => one.textContent === 'seen 40 s ago')!;
  for (let one: Element | null = age; one !== null; one = one.parentElement) expect(getComputedStyle(one).display).not.toBe('none');
  act(() => root.unmount());
  document.body.replaceChildren();
  sheet.remove();
});
