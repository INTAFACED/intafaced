/**
 * The welcome before any file of the app is here. Only whoever is new gets this file: the head script asks for it (`app/boot.ts`) and draws no empty desk then.
 * It is the very picture that the window begins with (`index.tsx`, held to it by `first.test.tsx`), which takes its place without anybody seeing it. What was
 * pressed meanwhile counts from then on.
 */
import type { Pressed } from '../../base/around';
import sheet from './first.css?inline';

// Written once more, so that this file brings no other along (`first.test.ts` holds them together).
const AHEAD = 'around-ahead',
  HERE = 'intafaced.next.around.at';

export const HELLO = `<img src="/brand/mark-small.svg" alt="" draggable="false"><h1>Welcome to INTAFACED</h1><p>One trading desk for crypto, US stocks, gold and oil.</p><button type="button" class="ar-button">Get started</button><button type="button" class="ar-quiet">Skip</button>`;

/** The window's own size, as `index.tsx` has it. */
export const largest = (): number =>
  Math.min(
    devicePixelRatio < 1.5 ? 1.35 : 1,
    (innerWidth - 32) / 1060,
    Math.max((innerHeight * 0.802) / 722, Math.min(1, (innerHeight - 28) / 722)),
  );

export default function first(): void {
  if (document.getElementById(AHEAD) || document.querySelector('#root .ar')) return;
  const host = document.createElement('div'),
    // Whoever loads the page again in the middle of it finds the page they were on, a moment later.
    again = ((): string | null => {
      try {
        return sessionStorage.getItem(HERE);
      } catch {
        return null;
      }
    })();
  host.id = AHEAD;
  // The app takes this one out itself, or it goes with the app's own word that something is missing.
  host.innerHTML = `<style>${sheet}
#${AHEAD}{position:fixed;inset:0;z-index:1;animation:ar-comes .24s ease-out backwards}@keyframes ar-comes{from{opacity:0}}</style><div class="ar"><div class="ar-behind"></div><div class="ar-shade"></div>${
    Number(again)
      ? ''
      : `<div class="ar-window small"><i class="pane"></i><i class="edge"></i><i class="edge wide"></i><i class="rim"></i><div class="ar-inside"><section class="ar-hello on">${HELLO}</section></div></div>`
  }</div>`;
  // The page may be drawn at the desk's own size by now, or at any moment. The window never is.
  const pane = host.querySelector<HTMLElement>('.ar-window'),
    size = (): void => {
      host.style.zoom = String(1 / (Number(document.documentElement.style.zoom) || 1));
      if (pane) pane.style.zoom = String(largest());
    };
  size();
  const watch = new MutationObserver(() => {
    // Nobody answers who this is, or a file is missing: then the page says so, and nothing may lie over that.
    if (document.querySelector('#stopped, #root .waiting')) host.remove();
    if (host.isConnected) size();
    else watch.disconnect();
  });
  const press = (is: Pressed): void => {
    host.dataset.pressed ??= is;
    host.querySelector('.ar-hello')?.classList.add('pressed');
  };
  host.addEventListener('click', (e) => {
    const button = (e.target as Element).closest('button');
    if (button) press(button.matches('.ar-quiet') ? 'skip' : 'on');
  });
  const keys = (e: KeyboardEvent): void => {
    if (!host.isConnected) return removeEventListener('keydown', keys, true);
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === 'Escape') press('skip');
    else if (e.key === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) press('on');
    else if (e.key === 'ArrowRight') press('on');
  };
  addEventListener('keydown', keys, true);
  addEventListener('resize', size);
  document.body.append(host);
  watch.observe(document.documentElement, { attributeFilter: ['style'], childList: true, subtree: true });
}
