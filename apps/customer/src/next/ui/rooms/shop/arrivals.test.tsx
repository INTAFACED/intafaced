// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ShopDay, ShopSale } from '../../../plug/rooms/shop.ts';
import { keeper } from '../../../live/kept.ts';
import { useTillSound } from '../till-sound.tsx';
import { Arrivals } from './arrivals.ts';
import { received } from './rupiah-words.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});
it('speaks the whole rupiah on the code, including the largest twelve-digit amount', () => {
  for (const [n, phrase] of [
    ['1', 'Satu'],
    ['10', 'Sepuluh'],
    ['11', 'Sebelas'],
    ['12', 'Dua belas'],
    ['20', 'Dua puluh'],
    ['100', 'Seratus'],
    ['111', 'Seratus sebelas'],
    ['1000', 'Seribu'],
    ['1011', 'Seribu sebelas'],
    ['11000', 'Sebelas ribu'],
    ['45000', 'Empat puluh lima ribu'],
    ['1000000', 'Sejuta'],
    ['1001001', 'Sejuta seribu satu'],
    ['1000000000', 'Satu miliar'],
    ['1001001010', 'Satu miliar sejuta seribu sepuluh'],
    [
      '999999999999',
      'Sembilan ratus sembilan puluh sembilan miliar sembilan ratus sembilan puluh sembilan juta sembilan ratus sembilan puluh sembilan ribu sembilan ratus sembilan puluh sembilan',
    ],
  ] as const)
    expect(received(n)).toBe(phrase + ' rupiah diterima');
  for (const n of ['', '0', '01', '450.00', '-100', '1e3', '1000000000000']) expect(received(n)).toBeNull();
});

const paid = { id: 'first', minor: '45000', arrivedMs: '1100', receipt: 'number' } as ShopSale;
const day = (sales: ShopSale[], checked = true): ShopDay => ({ sales, checked, shop: null, staff: [], me: null });
it('only announces locally issued sales with confirmed receipts, once even if seen after reconnect or reload', () => {
  const seen = new Arrivals(),
    say = vi.fn();
  seen.read(day([]), 1000, say);
  seen.issued('first');
  seen.read(
    day([
      { ...paid, receipt: null },
      { ...paid, id: 'other till' },
    ]),
    1200,
    say,
  );
  expect(say).not.toHaveBeenCalled();
  seen.read(day([paid]), 1500, say);
  expect(say).toHaveBeenCalledWith('Empat puluh lima ribu rupiah diterima');
  seen.read(day([paid]), 1800, say);
  seen.issued('other');
  seen.read(day([{ ...paid, id: 'other' }]), 1900, say);
  seen.resetBaseline();
  seen.read(day([paid]), 2000, say);
  const reloaded = new Arrivals();
  reloaded.read(day([]), 2000, say);
  reloaded.read(day([paid]), 2100, say);
  expect(say).toHaveBeenCalledTimes(1);
});
it('does not catch up on old payments after a nap, a missing answer or a hidden tab', () => {
  for (const stop of ['sleep', 'offline', 'checking']) {
    const seen = new Arrivals(),
      say = vi.fn();
    seen.read(day([]), 1000, say);
    seen.issued('first');
    if (stop === 'offline') seen.resetBaseline();
    if (stop === 'checking') seen.read(day([], false), 1200, say);
    seen.read(day([paid]), stop === 'sleep' ? 80000 : 1400, say);
    seen.read(day([paid]), 81000, say);
    expect(say).not.toHaveBeenCalled();
    seen.issued('new');
    seen.read(day([{ ...paid, id: 'new', receipt: 'new' }]), 82000, say);
    expect(say).toHaveBeenCalledTimes(1);
  }
});
const plug = { kept: keeper({ read: () => 'shop', watch: () => () => {} }) };
function Player() {
  const sound = useTillSound(true, plug);
  return (
    <>
      <button onClick={sound.unlock}>Open</button>
      <button onClick={() => sound.play('Seribu rupiah diterima', 'id')}>Paid</button>
      {sound.controls}
    </>
  );
}
async function draw() {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  await act(async () => root.render(<Player />));
  return {
    host,
    press: (name: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.click()),
    close: () => act(async () => root.unmount()),
  };
}
it('keeps the screen awake, rings without a local voice, and speaks only through a local Indonesian voice', async () => {
  const start = vi.fn(),
    speak = vi.fn(),
    release = vi.fn(async () => {}),
    request = vi.fn(async () => ({ release })),
    voices = [
      { lang: 'en-US', localService: true },
      { lang: 'id-ID', localService: false },
    ];
  vi.stubGlobal('navigator', { wakeLock: { request } });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      currentTime = 0;
      createGain() {
        return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
      }
      createOscillator() {
        return { frequency: { exponentialRampToValueAtTime: vi.fn() }, start, stop: vi.fn(), connect: (gain: unknown) => gain };
      }
      async close() {}
    },
  );
  vi.stubGlobal('speechSynthesis', { getVoices: () => voices, speak, cancel: vi.fn() });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  );
  const page = await draw();
  expect(request).toHaveBeenCalledWith('screen');
  await page.press('Open');
  expect(start).not.toHaveBeenCalled();
  await page.press('Paid');
  expect(start).toHaveBeenCalledTimes(1);
  expect(speak).not.toHaveBeenCalled();
  const voice = { lang: 'id-ID', localService: true };
  voices.push(voice);
  await page.press('Paid');
  expect(speak).toHaveBeenCalledWith(expect.objectContaining({ text: 'Seribu rupiah diterima', voice, lang: 'id-ID' }));
  await page.press('Sound on');
  await page.press('Paid');
  expect(start).toHaveBeenCalledTimes(2);
  expect(speak).toHaveBeenCalledTimes(1);
  await page.close();
  expect(release).toHaveBeenCalledOnce();
  const next = await draw();
  expect(next.host.textContent).toContain('Sound off');
  await next.close();
});
it('offers one press to recover audio blocked by the browser', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      async resume() {
        if (allowed) this.state = 'running';
      }
      async close() {}
    },
  );
  let allowed = false;
  const page = await draw();
  await page.press('Open');
  expect(page.host.textContent).toContain('Sound blocked');
  allowed = true;
  await page.press('Sound blocked. Tap to enable');
  expect(page.host.textContent).not.toContain('Sound blocked');
  await page.close();
});
