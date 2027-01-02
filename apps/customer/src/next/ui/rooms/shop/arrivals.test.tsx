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
const day = (sales: ShopSale[], now: number, checked = true): ShopDay => ({
  sales,
  checked,
  nowMs: String(now),
  shop: null,
  staff: [],
  me: null,
});
it('announces a local receipt once after a short drop, never another till’s or after reload', () => {
  const seen = new Arrivals(),
    say = vi.fn();
  seen.issued('first');
  seen.read(
    day(
      [
        { ...paid, receipt: null },
        { ...paid, id: 'other till' },
      ],
      1100,
    ),
    say,
  );
  expect(say).not.toHaveBeenCalled();
  seen.read(day([paid], 4100), say);
  expect(say).toHaveBeenCalledWith('Empat puluh lima ribu rupiah diterima');
  seen.read(day([paid], 4300), say);
  seen.issued('other');
  seen.read(day([{ ...paid, id: 'other' }], 4500), say);
  new Arrivals().read(day([paid], 4600), say);
  expect(say).toHaveBeenCalledTimes(1);
});
it('waits for a checked book with a server clock, then announces a recent receipt even after a long sleep', () => {
  const seen = new Arrivals(),
    say = vi.fn(),
    recent = { ...paid, arrivedMs: '100000' };
  seen.read(day([], 1000), say);
  seen.issued('first');
  seen.read(day([recent], 100100, false), say);
  seen.read({ ...day([recent], 100200), nowMs: undefined }, say);
  expect(say).not.toHaveBeenCalled();
  seen.read(day([recent], 159999), say);
  expect(say).toHaveBeenCalledOnce();
});
// Met on a full shift: a phone that slept for 75 seconds showed the payment on waking and stayed silent.
it('announces on waking what came meanwhile, once, however long the phone slept', () => {
  for (const age of [60_000, 80_000, 5 * 3_600_000]) {
    const seen = new Arrivals(),
      say = vi.fn();
    seen.issued('first');
    seen.read(day([paid], 1100 + age), say);
    seen.read(day([paid], 1100 + age + 2000), say);
    expect(say).toHaveBeenCalledOnce();
  }
});
it('still announces it where the phone threw the page away, and then never again', () => {
  let kept: readonly string[] = [];
  const unheard = { read: () => kept, keep: (ids: readonly string[]) => void (kept = ids) },
    say = vi.fn();
  new Arrivals(unheard).issued('first');
  expect(kept).toEqual(['first']);
  new Arrivals(unheard).read(day([{ ...paid, id: 'other till', receipt: 'x' }, paid], 900_000), say);
  expect(say).toHaveBeenCalledOnce();
  expect(say).toHaveBeenCalledWith('Empat puluh lima ribu rupiah diterima');
  new Arrivals(unheard).read(day([paid], 910_000), say);
  expect(say).toHaveBeenCalledOnce();
  expect(kept).toEqual([]);
});
it('says each of several that came together, in the order they were paid, even when codes were issued in another order', () => {
  const seen = new Arrivals(),
    say = vi.fn(),
    sales = [
      paid,
      { ...paid, id: 'second', receipt: 'b', arrivedMs: '3100', minor: '1000' },
      { ...paid, id: 'third', receipt: 'c', arrivedMs: '2100' },
    ];
  for (const sale of sales) seen.issued(sale.id);
  seen.read(day(sales, 4100), say);
  seen.read(day(sales, 5100), say);
  expect(say).toHaveBeenCalledOnce();
  const each = 'Empat puluh lima ribu rupiah diterima';
  expect(say).toHaveBeenCalledWith(`${each}. ${each}. Seribu rupiah diterima`);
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const rings = vi.fn(),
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
      createDynamicsCompressor() {
        rings();
        return { threshold: {}, ratio: {}, attack: {}, connect: vi.fn() };
      }
      createOscillator() {
        return { frequency: {}, start: vi.fn(), stop: vi.fn(), connect: (gain: unknown) => gain };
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
  expect(rings).not.toHaveBeenCalled();
  await page.press('Paid');
  await vi.advanceTimersByTimeAsync(5_000);
  expect(rings).toHaveBeenCalledTimes(1);
  expect(speak).not.toHaveBeenCalled();
  const voice = { lang: 'id-ID', localService: true };
  voices.push(voice);
  await page.press('Paid');
  // After the bell, or nobody would understand it.
  expect(speak).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(speak).toHaveBeenCalledWith(expect.objectContaining({ text: 'Seribu rupiah diterima', voice, lang: 'id-ID' }));
  await page.press('Sound on');
  await page.press('Paid');
  await vi.advanceTimersByTimeAsync(5_000);
  expect(rings).toHaveBeenCalledTimes(2);
  expect(speak).toHaveBeenCalledTimes(1);
  await page.close();
  expect(release).toHaveBeenCalledOnce();
  const next = await draw();
  expect(next.host.textContent).toContain('Sound off');
  await next.close();
  vi.useRealTimers();
});
it('tries to resume previously opened audio when a locked phone returns', async () => {
  const resume = vi.fn(async () => {});
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      resume = resume;
      async close() {}
    },
  );
  const page = await draw();
  await page.press('Open');
  expect(resume).toHaveBeenCalledOnce();
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(resume).toHaveBeenCalledTimes(2);
  await page.close();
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
