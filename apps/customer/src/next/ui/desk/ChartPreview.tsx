import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Slot } from './chart/slot.ts';
import type { Market } from '../../plug';
import { boxOf, roomOf } from '../../base/size';
import { chartPart, type ChartChoice } from './chart';
import { FrameContext } from './parts';
import { useDesk } from './boxes/Boxes';

/** Keep the original canvas alive under the preview, including manual zoom,
 * scroll, and drawings. A highlighted search result never writes a setting. */
const preview = new Slot<{ host: string; market: Market } | null>(null);
export function ChartPreview({ market }: { market?: Market }) {
  const { desk, area, full } = useDesk();
  const [host, setHost] = useState<string>();

  useLayoutEffect(() => {
    const panel = document.querySelector<HTMLDialogElement>('dialog.window.ink');
    if (!panel) return;
    const place = () => {
      let chart: HTMLElement | undefined,
        best = -1;
      for (const el of document.querySelectorAll<HTMLElement>('.boxes .box:not([hidden]) .boxHost>.chart')) {
        const id = el.closest<HTMLElement>('[data-box]')?.dataset.box;
        if (!id || desk.boxes[id]?.link !== 1) continue;
        const height = el.clientHeight;
        if (!height) continue;
        const size = height * el.clientWidth;
        if (size > best) {
          chart = el;
          best = size;
        }
      }
      const r = chart?.parentElement && boxOf(chart.parentElement);
      const room = roomOf();
      const right = r ? room.w - r.right - 16 : 0,
        left = r ? r.left - 16 : 0;
      const width = Math.min(710, Math.max(right, left));
      const beside = width >= 410;
      // Read the fixed list with the charts. Only a wrapped answer needs the new width before its height is known.
      const listHeight = beside && !panel.querySelector('.inkAnswer, .commandAsk') ? panel.offsetHeight : null;
      panel.classList.toggle('besideChart', beside);
      if (r && beside) {
        panel.style.width = width + 'px';
        panel.style.left = (right >= left ? r.right + 8 : r.left - width - 8) + 'px';
        // Counted from the window at its highest: an answer is lower than a list, and the line one types in must not move between them.
        const tall = Math.max(listHeight ?? panel.offsetHeight, Math.min(500, room.h * 0.84));
        panel.style.top = Math.max(8, Math.min(r.top, room.h - tall - 12)) + 'px';
      } else {
        panel.style.width = panel.style.left = panel.style.top = '';
      }
      setHost(chart?.closest<HTMLElement>('[data-box]')?.dataset.box);
    };
    // Opening the window lays out the desk. Read the charts after it, still before the first paint.
    const opening = new MutationObserver(() => {
      if (!panel.open) return;
      opening.disconnect();
      place();
    });
    if (panel.open) place();
    else opening.observe(panel, { attributes: true, attributeFilter: ['open'] });
    window.addEventListener('resize', place);
    return () => {
      opening.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [desk, area, full]);

  useLayoutEffect(() => {
    if (!host || !market) return;
    const delay = window.setTimeout(() => preview.set({ host, market }), 120);
    return () => {
      clearTimeout(delay);
      preview.set(null);
    };
  }, [host, market]);
  return null;
}
export function usePreviewMarket() {
  return useSyncExternalStore(preview.watch, preview.read)?.market;
}
export function PreviewCanvas({ id, current, chosen }: { id: string; current: string; chosen: Partial<ChartChoice> | undefined }) {
  const at = useSyncExternalStore(preview.watch, preview.read);
  if (!at || at.host !== id || at.market.id === current) return null;
  const View = chartPart.view,
    market = at.market;
  return (
    <div className="chartPreview" inert>
      <FrameContext.Provider
        value={{
          mark: (
            <>
              <b>
                {market.base} {market.kind === 'perp' ? 'Perp' : 'Spot'}
              </b>
              <small>Quick look</small>
            </>
          ),
          tabs: null,
          menu: null,
        }}
      >
        <View id={id} market={market.id} show={() => {}} w={0} h={0} chosen={{ ...chartPart.first, ...chosen }} choose={() => {}} />
      </FrameContext.Provider>
    </div>
  );
}
