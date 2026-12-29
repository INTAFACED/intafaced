/**
 * What they press is typed into the desk's own search line, letter by letter and with everything it answers on the way, and what they typed themselves on the
 * way to it stands there at once. Nothing here runs it: Enter is theirs, and so is every letter from the first one they type themselves.
 */
import { calm } from './grow.ts';
import type { Typed } from './held.ts';

const field = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('dialog[open] input[role="combobox"]');
const LETTER_MS = 42,
  /** A finger that only comes down on these has written nothing. */ SILENT = new Set([
    'Shift',
    'Control',
    'Alt',
    'AltGraph',
    'Meta',
    'CapsLock',
  ]);

function puts(at: HTMLInputElement, words: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(at, words);
  at.dispatchEvent(new Event('input', { bubbles: true }));
}
/** The line reads what comes from a chat in one piece. Until its files are here it is a plain field, which only remembers that. */
function pastes(at: HTMLInputElement, words: string): void {
  const was = at.value,
    data = new DataTransfer();
  data.setData('text/plain', words);
  if (at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))) puts(at, was + words);
}
/** All of it at once, before whatever the line has heard itself by now, and they go on at the same place. */
function hands(at: HTMLInputElement, { words, at: place, pasted }: Typed): void {
  const since = at.value;
  if (!words) return;
  if (pasted) {
    if (since) puts(at, '');
    pastes(at, words + since);
  } else puts(at, words + since);
  if (!since && at.value === words) at.setSelectionRange(...place);
}

/** One at a time: what an earlier press began is over. */
let last: AbortController | null = null;
/** `closes`: the line is gone again. `takes`: what they typed on the way to it, asked for once, in the moment it can stand there or when it won't come. */
export function says(words: string, closes: () => void, pasted = false, takes?: () => Typed): void {
  last?.abort();
  const now = (last = new AbortController()),
    { signal } = now,
    end = performance.now() + 4_000;
  const search = document.querySelector<HTMLElement>('.summit .topbar [data-goes="search"]');
  search?.click();
  const watch = (line: HTMLElement | null): void => {
    line?.addEventListener(
      'close',
      () =>
        setTimeout(() => {
          // Its files have come, and the real one took its place.
          const next = signal.aborted ? null : field();
          if (next) return watch(next.closest('dialog'));
          now.abort();
          closes();
        }),
      { once: true },
    );
    // While the line is open the page behind it hears nothing. Continue pressed then closes the line, and is still meant.
    line?.addEventListener('click', ({ target, clientX: x, clientY: y }) => {
      if (target !== line) return;
      setTimeout(() => {
        if (!line.isConnected || !(line as HTMLDialogElement).open)
          document.elementFromPoint(x, y)?.closest<HTMLElement>('.ar button')?.click();
      }, 60);
    });
  };
  const begin = (): void => {
    if (signal.aborted) return;
    const at = field();
    if (!at) {
      if (search && performance.now() < end) return void setTimeout(begin, 10);
      takes?.();
      return closes();
    }
    watch(at.closest('dialog'));
    if (takes) hands(at, takes());
    else if (words) writes(words, pasted, signal);
  };
  // Drawn by now, unless this machine is slow.
  queueMicrotask(begin);
}
function writes(words: string, pasted: boolean, signal: AbortSignal): void {
  const theirs = new AbortController(),
    /** All of it that isn't there yet. */
    whole = (at: HTMLInputElement): void => {
      theirs.abort();
      if (pasted) pastes(at, words);
      else puts(at, words);
    },
    write = (n: number): void => {
      if (theirs.signal.aborted) return;
      // Not there for a moment, while the real one takes its place.
      const at = field();
      if (at && (pasted || n >= words.length)) return whole(at);
      if (at) puts(at, words.slice(0, n));
      setTimeout(write, LETTER_MS, at ? n + 1 : n);
    };
  signal.addEventListener('abort', () => theirs.abort());
  addEventListener(
    'keydown',
    ({ key }: KeyboardEvent) => {
      if (SILENT.has(key)) return;
      const at = field();
      // Enter means the whole sentence, not the half of it that stands there: the line reads its letters after this.
      if (key === 'Enter' && at) whole(at);
      theirs.abort();
    },
    { signal: theirs.signal, capture: true },
  );
  if (calm()) write(words.length);
  else setTimeout(write, pasted ? 260 : 160, 1);
}
