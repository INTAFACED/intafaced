/** A second screen. The box moves there with everything it holds; the desk behind it goes on. */
import type { Id } from './layout';
import type { useBench } from './Boxes';
import { beside } from '../../../base/windows';
import { dressed, pageSize } from '../../../base/size';

export function openRoom(name: string, w: number, h: number): Window | null {
  const size = pageSize.read() ?? 1,
    win = window.open('', '', 'popup,width=' + Math.round(w * size) + ',height=' + Math.round(h * size));
  if (!win) return null;
  // Its prices go on while the desk itself lies behind another window.
  for (const w of beside) if (w.closed) beside.delete(w);
  beside.add(win);
  const doc = win.document;
  // Without its doctype an empty window follows rules of the nineties: tables forget their colour and size.
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  doc.close();
  win.addEventListener('pagehide', () => beside.delete(win), { once: true });
  dressed(win);
  doc.title = name;
  doc.documentElement.lang = document.documentElement.lang;
  doc.documentElement.toggleAttribute('data-bars', document.documentElement.hasAttribute('data-bars'));
  doc.addEventListener('selectstart', () => doc.documentElement.toggleAttribute('data-selects', true), { capture: true, once: true });
  for (const el of document.querySelectorAll('style,link[rel=stylesheet]')) doc.head.append(doc.importNode(el, true));
  doc.body.innerHTML = '<div class="summit"><div class="deskWindow"></div></div>';
  // Keys mean the same there as here: ⌘K opens in the main window.
  win.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
    e.preventDefault();
    window.focus();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, bubbles: true, cancelable: true }),
    );
  });
  return win;
}
export function away(bench: ReturnType<typeof useBench>, id: Id, name: string) {
  const el = bench.hand.slots.get(id),
    win = openRoom(name, Math.max(420, el?.offsetWidth ?? 600) + 8, Math.max(320, el?.offsetHeight ?? 420) + 8);
  if (!win) {
    bench.store.tell('Allow pop-ups here to open a separate window.');
    return;
  }
  if (bench.store.read().away[id]) {
    win.close();
    bench.windows.get(id)?.focus();
    return;
  }
  bench.windows.set(id, win);
  if (!bench.store.leave(id)) {
    win.close();
    bench.windows.delete(id);
    bench.store.tell('Keep at least one panel open.');
  }
}
