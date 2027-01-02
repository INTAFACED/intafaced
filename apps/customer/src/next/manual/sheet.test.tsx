// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { manual } from '../base/manual.ts';
import { PAGES, pageOf } from './index.ts';
import { speakEnglish, speakSpanish } from '../speech/app/spanish/index.ts';
import Sheet from './Sheet.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: "Open Money" on a page over Home that changes the address and leaves Home standing there, because only the house was asked.
it('goes on through the product that is on screen, and through the house where there is none', async () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    product = vi.fn(),
    house = vi.fn(),
    press = () => act(async () => box.querySelector<HTMLButtonElement>('.mn-act')!.click());
  await act(async () => root.render(<Sheet at={{ id: 'money', side: 'left' }} phone={false} size={1} leave={house} />));
  const gone = manual.leads(product);
  await press();
  expect(product).toHaveBeenCalledWith({ room: 'money' });
  expect(house).not.toHaveBeenCalled();
  gone();
  await press();
  expect(house).toHaveBeenCalledWith({ room: 'money' });
  await act(async () => root.unmount());
});

// Catches: the signs of a name, a key or a link printed as they are written, as in a table that showed "**Market**".
it('draws every page without the signs it is written with', async () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  for (const { id } of PAGES) {
    await act(async () => root.render(<Sheet at={{ id, side: 'left' }} phone={false} size={1} leave={() => {}} />));
    expect(box.querySelector('h1')?.textContent).toBe(pageOf(id)!.title);
    expect(/\*\*|\[\[|\]\(|`/.exec(box.textContent!)?.input ?? '', id).toBe('');
  }
  await act(async () => root.unmount());
});

// Catches: half a line in Spanish, because it was taken apart at its bold names before it was said. What somebody types into Search stays as Search knows it.
it('says a line whole in Spanish, with its names, keys and links where they belong', async () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  speakSpanish();
  try {
    await act(async () => root.render(<Sheet at={{ id: 'stop-loss', side: 'left' }} phone={false} size={1} leave={() => {}} />));
    expect(box.textContent).toContain('es para una operación que ya tienes, y long btc 1000 with a 2% trailing stop para una nueva.');
    expect(
      [...box.querySelectorAll('li, section > p')]
        .map((one) => one.textContent)
        .filter((line) => /\b(the|your|with the|press)\b/i.test(line ?? '')),
    ).toEqual([]);
  } finally {
    speakEnglish();
    await act(async () => root.unmount());
  }
});
