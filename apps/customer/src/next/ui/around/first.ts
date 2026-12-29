/**
 * The welcome before any file of the app is here. Only whoever is new gets this file: the head script asks for it (`app/boot.ts`) and draws no empty desk then.
 * It is the very picture that the window begins with (`index.tsx`, held to it by `first.test.tsx`), which takes its place without anybody seeing it. What was
 * pressed meanwhile counts from then on.
 */
import type { Pressed } from '../../base/around';
import sheet from './first.css?inline';
import moves from './entrance.css?inline';
import picture from './desk.webp?inline';
import { answers, enters, wideWelcome, type Way } from './entrance';
import { asksFor, holds, types, type Held } from './held';

// Written once more, so that this file brings no other along (`first.test.ts` holds them together).
const AHEAD = 'around-ahead',
  HERE = 'intafaced.next.around.at';

const HELLO = `<img src="/brand/mark-small.svg" alt="" draggable="false"><h1>Welcome to INTAFACED</h1><p>One trading desk for crypto, US stocks, gold and oil.</p><button type="button" class="ar-button"><span>Get started</span></button><button type="button" class="ar-quiet">Skip</button>`;

/** The window's own size, as `index.tsx` has it. */
export const largest = (): number =>
  Math.min(
    devicePixelRatio < 1.5 ? 1.35 : 1,
    (innerWidth - 32) / 1060,
    Math.max((innerHeight * 0.802) / 722, Math.min(1, (innerHeight - 52) / 722)),
  );

/** The picture before the app, with what the window has to know of it. */
export interface Ahead extends HTMLElement {
  /** It is still on its way in. */
  way?: Way;
}

/** So long the welcome waits to hear whether somebody is signed in. The head script asked long before this file came. */
const WHO_MS = 700;
/** Somebody signed in has been here before, in another browser: they get their desk. Whoever nobody knows, or a link that asks for it, gets the welcome. */
const known = async (): Promise<boolean> => {
  const { __ifcAsked: asked } = window as { __ifcAsked?: { answer?: Promise<Response> } };
  if (!asked?.answer || new URLSearchParams(location.search).has('around')) return false;
  return Promise.race([
    asked.answer.then(
      (one) => one.ok,
      () => false,
    ),
    new Promise<boolean>((late) => setTimeout(late, WHO_MS, false)),
  ]);
};

/** Fulfilled once it stands, or it is clear that nobody needs it. */
export default async function first(): Promise<void> {
  if (document.getElementById(AHEAD) || document.querySelector('#root .ar')) return;
  const host: Ahead = document.createElement('div'),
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
  host.innerHTML = `<style>${sheet}${moves}
#${AHEAD}{position:fixed;inset:0;z-index:1;}</style><div class="ar"><div class="ar-behind"></div><div class="ar-shade"></div>${
    Number(again)
      ? ''
      : `<div class="ar-window small"><i class="pane"></i><i class="edge"></i><i class="edge wide"></i><i class="rim"></i><div class="ar-inside"><section class="ar-hello on">${HELLO}</section></div></div>`
  }</div>`;
  // The page may be drawn at the desk's own size by now, or at any moment. The window never is.
  const pane = host.querySelector<HTMLElement>('.ar-window'),
    size = (): void => {
      const page = String(1 / (Number(document.documentElement.style.zoom) || 1)),
        own = String(largest());
      // Only what is new: it hears of every change of a style, its own as well.
      if (host.style.zoom !== page) host.style.zoom = page;
      if (pane && pane.style.zoom !== own) pane.style.zoom = own;
    };
  const watch = new MutationObserver(() => {
    // Nobody answers who this is, or a file is missing: then the page says so, and nothing may lie over that.
    if (document.querySelector('#stopped, #root .waiting')) host.remove();
    if (host.isConnected) size();
    else watch.disconnect();
  });
  const press = (is: Pressed): void => {
    // The app isn't here yet, and may take a while: then it says what it is waiting for, as the window does (`index.tsx`).
    if (!host.dataset.pressed && is === 'skip')
      setTimeout(() => {
        const line = host.querySelector('.ar-hello.on > p');
        if (!line || !host.isConnected) return;
        line.className = 'ar-opens';
        line.textContent = 'Opening your desk…';
        host.dataset['says'] = '1';
      }, 400);
    host.dataset.pressed ??= is;
    host.way?.finish();
    host.querySelector('.ar-hello')?.classList.add('pressed');
  };
  host.addEventListener('click', (e) => {
    const button = (e.target as Element).closest('button');
    if (button) press(button.matches('.ar-quiet') ? 'skip' : 'on');
  });
  /** What they type for the search from here on. The window takes it along (`index.tsx`). */
  let held: Held | null = null;
  const lets = (): void => {
    held?.off();
    held = null;
  };
  const keys = (e: KeyboardEvent): void => {
    if (!host.isConnected) return removeEventListener('keydown', keys, true);
    if (held) return held.hears(e);
    if (asksFor(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      host.way?.finish();
      held = holds(host, types(''), lets);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === 'Escape') press('skip');
    else if (e.key === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) press('on');
    else if (e.key === 'ArrowRight') press('on');
  };
  const stands = (desk?: HTMLImageElement): void => {
    // The app was sooner, or it has said that something is missing.
    if (window.__ifcAroundTaken || document.querySelector('#root .ar, #stopped, #root .waiting')) return;
    size();
    addEventListener('keydown', keys, true);
    addEventListener('resize', size);
    document.body.append(host);
    watch.observe(document.documentElement, { attributeFilter: ['style'], childList: true, subtree: true });
    if (!pane) return;
    const root = host.querySelector<HTMLElement>('.ar')!,
      words = host.querySelector<HTMLElement>('.ar-hello')!;
    answers(words.querySelector<HTMLElement>('.ar-button')!, pane);
    if (!desk) return;
    try {
      // Nothing stood there before: their desk comes out of the dark and goes soft, and the window comes into focus in front of it.
      host.way = enters({ root, desk, glass: pane, words, shade: root.querySelector<HTMLElement>('.ar-shade'), dark: true });
    } catch {
      // Without the movement it simply stands there.
    }
  };
  if (!pane) return stands();
  if (wideWelcome()) {
    if (!(await known())) stands();
    return;
  }
  const desk = new Image();
  desk.src = picture;
  const sign = host.querySelector('img')?.decode(),
    one = desk.decode().then(
      () => desk,
      () => undefined,
    );
  // Unpacked before anything moves. On a slow line nobody waits for the sign.
  const ready = Promise.race([sign?.catch(() => undefined), new Promise((late) => setTimeout(late, 300))]),
    is = await known();
  await ready;
  if (!is) stands(await one);
}
