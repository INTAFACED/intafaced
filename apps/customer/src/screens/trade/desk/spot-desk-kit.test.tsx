// @vitest-environment happy-dom
/**
 * The spot desk without the venue on the desk's kit (#14012). The look gate's kit check found raw browser controls in
 * /trade/spot and /trade/spot/BTC-USDT (the chart's Open DOM key, the ticket's links, the markets list's search and
 * sorts). Drawn here as the render record draws them, every button, field and select in the room is a kit part: the
 * gate's own test (kit-set.mjs `measureKit`): a kit part's class on it or on one of its four nearest parents, or the
 * kit's `data-slot` mark on it.
 */
import { expect, it, vi } from 'vitest';
import { renderPart } from '../../../app/render-record/harness';
import { KIT_CONFIG } from '../../../../../../tooling/ci/look-gate/kit-set.mjs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'] });

const wrapper = new RegExp(KIT_CONFIG.controlWrapper);

/** Each control in the room no kit part holds, named as the gate names it. */
function rawControls(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const room = doc.querySelector('main') ?? doc.body;
  const wrapped = (el: Element) => {
    for (let a: Element | null = el, i = 0; a && a !== room && i < 4; a = a.parentElement, i++)
      if ([...a.classList].some((c) => wrapper.test(c))) return true;
    return false;
  };
  return [...room.querySelectorAll('button, input:not([type="hidden"]), select, textarea')]
    .filter((el) => !wrapped(el) && !el.hasAttribute('data-slot'))
    .map(
      (el) => `<${el.tagName.toLowerCase()}> ${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim()}`,
    );
}

it.each(['/trade/spot', '/trade/spot/BTC-USDT'])(
  '%s draws no raw control: each is a kit part',
  async (route) => {
    const html = await renderPart({ name: route, route });
    expect(html).toContain('data-testid="dk-open-dom"');
    expect(rawControls(html)).toEqual([]);
  },
  120_000,
);
