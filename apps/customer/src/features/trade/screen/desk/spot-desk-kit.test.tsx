// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { renderPart } from '../../../../app/render-record/harness';
import { KIT_CONFIG } from '../../../../../../../tooling/ci/look-gate/kit-set.mjs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'] });

const wrapper = new RegExp(KIT_CONFIG.controlWrapper);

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

// Catches: the spot desk without the venue drawing its controls outside the kit again; only a render of the room shows it.
it.each(['/trade/spot', '/trade/spot/BTC-USDT'])(
  '%s draws no raw control: each is a kit part',
  async (route) => {
    const html = await renderPart({ name: route, route });
    expect(html).toContain('data-testid="dk-open-dom"');
    expect(rawControls(html)).toEqual([]);
  },
  120_000,
);
