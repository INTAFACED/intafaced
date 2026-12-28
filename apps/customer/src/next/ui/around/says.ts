/**
 * What they press is typed into the desk's own search line, letter by letter and with everything it answers on the way. Nothing here runs it: Enter is theirs,
 * and so is every letter from the first one they type themselves.
 */
import { calm } from './grow.ts';

const field = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('dialog[open] input[role="combobox"]');
const LETTER_MS = 42;

export function says(words: string, closes: () => void, pasted = false): void {
  document.querySelector<HTMLElement>('.summit .topbar [data-goes="search"]')?.click();
  const end = performance.now() + 4_000;
  const begin = (): void => {
    const at = field();
    if (!at) return void (performance.now() < end && setTimeout(begin, 30));
    const line = at.closest('dialog');
    line?.addEventListener('close', () => setTimeout(closes), { once: true });
    // While the line is open the page behind it hears nothing. Continue pressed then closes the line, and is still meant.
    line?.addEventListener('click', ({ target, clientX: x, clientY: y }) => {
      if (target !== line) return;
      setTimeout(() => {
        if (!line.isConnected || !line.open) document.elementFromPoint(x, y)?.closest<HTMLElement>('.ar button')?.click();
      }, 60);
    });
    if (pasted) pastes(at, words);
    else writes(at, words);
  };
  begin();
}
/** The line reads what comes from a chat in one piece. */
function pastes(at: HTMLInputElement, words: string): void {
  const data = new DataTransfer();
  data.setData('text/plain', words);
  const puts = (): void => {
    clearTimeout(soon);
    off.abort();
    at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  };
  const off = new AbortController(),
    soon = setTimeout(puts, calm() ? 0 : 260);
  // Enter before it is there means all of it.
  at.addEventListener('keydown', ({ key }) => void (key === 'Enter' && puts()), { signal: off.signal });
}
function writes(at: HTMLInputElement, words: string): void {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!,
    theirs = new AbortController(),
    puts = (n: number): void => {
      set.call(at, words.slice(0, n));
      at.dispatchEvent(new Event('input', { bubbles: true }));
    },
    write = (n: number): void => {
      if (!at.isConnected || theirs.signal.aborted) return;
      puts(n);
      if (n < words.length) setTimeout(write, LETTER_MS, n + 1);
      else theirs.abort();
    };
  if (!words) return;
  at.addEventListener(
    'keydown',
    ({ key }) => {
      theirs.abort();
      // Enter means the whole sentence, not the half of it that stands there: the line reads its letters after this.
      if (key === 'Enter') puts(words.length);
    },
    { signal: theirs.signal },
  );
  if (calm()) write(words.length);
  else setTimeout(write, 160, 1);
}
