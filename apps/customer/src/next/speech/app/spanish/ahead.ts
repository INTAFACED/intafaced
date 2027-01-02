/**
 * What stands there before the app does, in Spanish: the welcome, and the frame of the page that opens. The head script asks for it (`app/boot.ts`), and only for
 * whoever chose Spanish. It is the larger part of the app's own Spanish too, so that is here by the time the app asks for it.
 */
import { said } from './said.ts';

const HEARD = ['aria-label', 'title'],
  MUTE = /^(STYLE|SCRIPT|LINK|TEMPLATE)$/;

/** Only what stands there in English changes, so nothing is written twice and no picture is laid out again. */
export function saysAll(all: Node): void {
  const walk = document.createTreeWalker(all, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (one) =>
    MUTE.test(one.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  for (let one: Node | null = walk.currentNode; one; one = walk.nextNode()) {
    if (one instanceof Text) {
      const is = said.late(one.data);
      if (is !== one.data) one.data = is;
    } else if (one instanceof Element)
      for (const name of HEARD) {
        const was = one.getAttribute(name),
          is = was === null ? null : said.late(was);
        if (is !== null && is !== was) one.setAttribute(name, is);
      }
  }
}

/** Whatever lies beside the app's own place. In there the app speaks for itself. */
const ours = (one: Node): one is Element =>
  one instanceof Element && one.id !== 'root' && !/^(HEAD|BODY)$/.test(one.nodeName) && !MUTE.test(one.nodeName);
const heard = new WeakSet<Node>(),
  /** Whoever goes back to English keeps the page, and from then on nothing here says a word. */
  speaks = (): boolean => document.documentElement.lang === 'es';
function takes(one: Node): void {
  if (!ours(one) || heard.has(one)) return;
  heard.add(one);
  // The desk's frame keeps its words to itself.
  for (const all of [one, one.shadowRoot]) {
    if (!all) continue;
    saysAll(all);
    // Each goes with its own picture.
    new MutationObserver((news) => {
      if (speaks()) for (const { addedNodes } of news) addedNodes.forEach(saysAll);
    }).observe(all, { childList: true, subtree: true });
  }
}
document.documentElement.lang = 'es';
const all = [document.documentElement, document.body];
for (const one of all) one.childNodes.forEach(takes);
const comes = new MutationObserver((news) => {
  if (speaks()) for (const { addedNodes } of news) addedNodes.forEach(takes);
});
for (const one of all) comes.observe(one, { childList: true });
