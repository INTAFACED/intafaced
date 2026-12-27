import { useLayoutEffect, useSyncExternalStore } from 'react';
import { Slot } from './chart/loop';
import type { Market } from '../../plug';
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
      const chart = charts[0]?.parentElement;
      if (!chart) {
        preview.set(null);
        return;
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
