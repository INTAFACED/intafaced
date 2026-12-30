// @vitest-environment happy-dom
import './no-owner-stacks.testkit';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Market } from '../../plug';
import { useFrame } from './parts';
import { ChartPreview, PreviewCanvas, usePreviewMarket } from './ChartPreview';

const desk = vi.hoisted(() => ({
  boxes: { small: { link: 1 }, big: { link: 1 }, hidden: { link: 1 }, independent: { link: 2 } },
}));
vi.mock('./boxes/Boxes', () => ({ useDesk: () => ({ desk }) }));
vi.mock('./chart', () => ({
  chartPart: {
    first: {},
    view: function Chart({ market }: { market: string }) {
      return (
        <>
          <header>{useFrame()?.mark}</header>
          <span>{market}</span>
        </>
      );
    },
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, dialog: HTMLDialogElement;
const reads = vi.fn();
const market = (id: string) => ({ id, base: id.split('-')[0], kind: id.endsWith('-SPOT') ? 'spot' : 'perp' }) as Market;
function Shown() {
  return <output>{usePreviewMarket()?.id}</output>;
}
const show = async (id?: string) => {
  await act(async () =>
    root.render(
      <>
        <ChartPreview market={id ? market(id) : undefined} />
        <Shown />
        {['small', 'big'].map((key) => (
          <div key={key} id={key}>
            <PreviewCanvas id={key} current="SOL" chosen={undefined} />
          </div>
        ))}
      </>,
    ),
  );
};
const tick = async (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
function add(id: string, width: number, height: number, x: number) {
  const box = document.createElement('div');
  box.className = 'box';
  box.dataset.box = id;
  box.hidden = id === 'hidden';
  box.innerHTML = '<div class="boxHost"><div class="chart"></div></div>';
  document.querySelector('.boxes')!.append(box);
  const host = box.firstElementChild!;
  vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => new DOMRect(x, 40, width, height));
  Object.defineProperties(host.firstElementChild!, {
    clientHeight: { get: () => (reads(id), height) },
    clientWidth: { get: () => width },
  });
  return box;
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('innerWidth', 1800);
  vi.stubGlobal('innerHeight', 900);
  document.body.innerHTML = '<div class="boxes"></div><dialog class="window ink" open></dialog>';
  dialog = document.querySelector('dialog')!;
  root = createRoot(dialog);
  add('small', 600, 250, 50);
  add('big', 500, 600, 300);
  add('hidden', 1000, 800, 80);
  add('independent', 1100, 800, 80);
  reads.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.style.zoom = '';
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Catches: opening Search and each new highlight force layout across the desk. The command tests mock the preview.
it('measures the largest visible group-one chart on opening and changes only the preview on highlight', async () => {
  dialog.removeAttribute('open');
  await show('BTC');
  expect(reads).not.toHaveBeenCalled();
  await act(async () => {
    dialog.setAttribute('open', '');
    await new Promise<void>((done) => window.queueMicrotask(done));
  });
  expect(reads.mock.calls.flat()).toEqual(['small', 'big']);
  expect(dialog.style.left).toBe('808px');
  await tick(100);
  await show('ETH');
  await tick(119);
  expect(dialog.querySelector('.chartPreview')).toBeNull();
  await tick(1);
  expect(dialog.querySelector('#big .chartPreview span')?.textContent).toBe('ETH');
  await show('SOL');
  await tick(120);
  expect(dialog.querySelector('output')?.textContent).toBe('SOL');
  expect(dialog.querySelector('.chartPreview')).toBeNull();
  await show();
  expect(dialog.querySelector('output')?.textContent).toBe('');
  expect(reads).toHaveBeenCalledTimes(2);
});

// Catches: Search keeps the wrong chart after resizing or zooming. The command tests do not change the visible boxes.
it('uses page pixels on resize, changes host, and clears placement when no linked chart remains', async () => {
  const resize = async () => act(async () => void window.dispatchEvent(new Event('resize')));
  await show('ETH');
  document.body.style.zoom = '2';
  await resize();
  expect(dialog.style.left).toBe('408px');
  expect(dialog.style.width).toBe('484px');
  document.querySelector<HTMLElement>('[data-box=big]')!.hidden = true;
  await resize();
  await tick(120);
  expect(dialog.querySelector('#small .chartPreview span')?.textContent).toBe('ETH');
  document.querySelector<HTMLElement>('[data-box=small]')!.hidden = true;
  await resize();
  expect(dialog.classList.contains('besideChart')).toBe(false);
  expect(dialog.style.left).toBe('');
  expect(dialog.querySelector('.chartPreview')).toBeNull();
});

// Catches a synchronous layout forced between two writes when opening a fixed-height result list.
it('reads the list height with the charts, but measures a wrapped answer at its final width', async () => {
  vi.stubGlobal('innerHeight', 500);
  const widths: string[] = [];
  Object.defineProperty(dialog, 'offsetHeight', {
    get: () => {
      widths.push(dialog.style.width);
      return dialog.querySelector('.inkAnswer') ? 450 : 420;
    },
  });
  await show('ETH');
  expect(widths).toEqual(['']);
  expect(dialog.style.top).toBe('40px');
  dialog.appendChild(document.createElement('div')).className = 'inkAnswer';
  dialog.style.width = '';
  await act(async () => void window.dispatchEvent(new Event('resize')));
  expect(widths).toEqual(['', '710px']);
  expect(dialog.style.top).toBe('38px');
});

// Catches the chart keeping the same heading when Search moves between a future and the coin with the same ticker.
it('distinguishes two ETH instruments on the preview itself', async () => {
  const name = () => dialog.querySelector('#big .chartPreview header b')?.textContent;
  await show('ETH-PERP');
  await tick(120);
  expect(name()).toBe('ETH Perp');
  await show('ETH-SPOT');
  await tick(120);
  expect(name()).toBe('ETH Spot');
  expect(dialog.querySelector('#big .chartPreview span')?.textContent).toBe('ETH-SPOT');
});
