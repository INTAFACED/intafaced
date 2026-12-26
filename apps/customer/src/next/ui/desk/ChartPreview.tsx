import { useLayoutEffect, useSyncExternalStore } from 'react';
import { Slot } from './chart/loop';
import type { Market } from '../../plug';
import { boxOf, roomOf } from '../../base/size';
import { chartPart, type ChartChoice } from './chart';
import { FrameContext } from './parts';
import { useDesk } from './boxes/Boxes';

/** Keep the original canvas alive under the preview, including manual zoom,
 * scroll, and drawings. A highlighted search result never writes a setting. */
const preview = new Slot<{ host: string; market: Market } | null>(null);
export function ChartPreview({ market }: { market?: Market }) {
  const { desk } = useDesk();

  useLayoutEffect(() => {
    const panel = document.querySelector<HTMLElement>('.window.ink');
    if (!panel) return;
    function place() {
      const charts = [...document.querySelectorAll<HTMLElement>('.boxes .box:not([hidden]) .boxHost>.chart')]
        .filter((el) => el.clientHeight && desk.boxes[el.closest<HTMLElement>('[data-box]')!.dataset.box!]?.link === 1)
        .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
      const chart = charts[0]?.parentElement,
        r = chart && boxOf(chart);
      if (!chart || !r) {
        preview.set(null);
        return;
      }
      const right = roomOf().w - r.right - 16,
        left = r.left - 16;
      const width = Math.min(710, Math.max(right, left));
      const beside = width >= 410;
      panel!.classList.toggle('besideChart', beside);
      if (beside) {
        panel!.style.width = width + 'px';
        panel!.style.left = (right >= left ? r.right + 8 : r.left - width - 8) + 'px';
        // Counted from the window at its highest: an answer is lower than a list, and the line one types in must not move between them.
        const tall = Math.max(panel!.offsetHeight, Math.min(500, roomOf().h * 0.84));
        panel!.style.top = Math.max(8, Math.min(r.top, roomOf().h - tall - 12)) + 'px';
      } else {
        panel!.style.width = panel!.style.left = panel!.style.top = '';
      }
      const host = chart.closest<HTMLElement>('[data-box]')!.dataset.box;
      if (!host || !market) {
        clearTimeout(delay);
        preview.set(null);
      } else {
        clearTimeout(delay);
        delay = window.setTimeout(() => preview.set({ host, market }), 120);
      }
    }
    let delay: number | undefined;
    place();
    window.addEventListener('resize', place);
    return () => {
      clearTimeout(delay);
      window.removeEventListener('resize', place);
      preview.set(null);
    };
  }, [desk, market]);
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
              <b>{market.base}</b>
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
