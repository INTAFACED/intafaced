/**
 * The reader of typed and spoken sentences is more than a tenth of the first script, and nobody has typed anything while a page opens. So it comes in a file of its own:
 * in the first free moment once the page stands, or at the first key, press or focus. A line that is read before that gets an answer at once, which is
 * never a trade, and whoever asked hears when the reader is there, the way they hear of the list of markets.
 *
 * A typed line is read as soon as it is here. A sentence said the way people talk also waits for what the model learned: without it the rules alone would
 * offer a wrong order now and then. That file is larger than the whole page, so it comes only once somebody writes.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { WAIT_LONGEST_MS } from '@intafaced/contracts/alert-wait';
import { soundsLikeQuestion } from '../../base/command/shared-words';
import { stoodAt } from '../../base/first-picture';
import { withoutForeign } from '../../base/foreign-money';
import { freeMoments } from '../../base/free';
import type { Known, Live, Plug, Said } from '../../plug';
import type { WaitLook } from '../../plug/waits';
import type { SayDeps } from './seen-now';

type Whole = typeof import('./whole');
type Stage = 'not asked' | 'coming' | 'failed';

const COMES = 'Still getting ready to read this.';
const FAILED = 'A part of the app didn’t load, so this can’t be read yet. The next letter tries again.';
const NO_ANSWER = 'A part of the app didn’t load, so this can’t be answered yet. The next letter tries again.';
/** What the page has to draw and read itself goes first, for so long. */
const REST_MS = 400;
const LOOKS_MS = 50;
/** A page that never says it stands is left alone no longer than this. */
const AT_MOST_MS = 5_000;

const IF = '(?:if|when|once|whenever|as soon as)';
/** Every line that could be an order that waits. "What if" and "when did I" are questions. */
const WAITS = new RegExp(`^\\s*${IF}\\s|\\S\\s+${IF}(?:\\s|$)`, 'i');
/** "Tell me when btc is below 44k" is a price alert, unless a candle has to close there. */
const TELLS = /^\s*(?:please\s+)?(?:tell|alert|notify|ping|warn|remind|wake|let)\b/i;
const CANDLE =
  /\b(?:clos\w*|ends|finishes|settles|hour\w*|hr|dai?ly|day|candle|bar|\d+\s?-?\s?(?:m|h|d|w|min\w*|hrs?|hours?|days?|weeks?))\b/i;
/** A line that begins like a trade keeps its place from the first moment, and says why it isn't read. Anything else is listed anew once the reader is here. */
const TRADES =
  /^\s*(?:please\s+)?(?:long|short|buy|sell|close|exit|reduce|trim|flip|reverse|add|margin|set|move|stop|target|withdraw|leverage|kauf\w*|verkauf\w*|schlie\S+)(?:\s|$)/i;
/** "Buy 500 of eth, actually no": it may say that nothing is left of it. */
const TAKES_BACK = /\b(?:no|nah|nope|wait|actually|never ?mind|forget|scratch|cancel|sorry|nein|doch|warte)\b/i;
/** Another country's money: the form asks what is meant, and no line is kept. */
const foreign = (text: string): boolean => withoutForeign(text) !== text.replace(/\s+/g, ' ').trim();
const ASKS = /^\s*(?:what\b|when\s+(?:did|do|does|is|was|were|will|can|should)\b)/i;

const writable = (at: EventTarget | null): boolean => at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement;

export function createComing(load: () => Promise<Whole>) {
  let whole: Whole | null = null;
  let is: Stage = 'not asked';
  /** The same for what the model learned. `writes`: somebody has a hand on a field, so it is wanted as soon as the reader is here. */
  let model: Stage = 'not asked',
    writes = false;
  /** Somebody asked before it was there. Everybody else never hears of it, so that nothing is drawn again for nothing. */
  let early = false;
  let turn = 0;
  const hear = new Set<() => void>();
  /** Ends the waiting for a free moment and for a hand. */
  let ends = (): void => undefined;

  /** Those who only want to know that it is here: they never ask for it, and hear it once. */
  const arrival = new Set<() => void>();
  const HERE = { is: 'known', value: true, at: 0 } as const,
    LOADS = { is: 'loading' } as const,
    LOST = { is: 'unknown', why: NO_ANSWER } as const;

  /** `came`: nobody is too early any more, unless they ask for the next part right away. */
  const tell = (came: boolean): void => {
    if (!early) return;
    if (came) early = false;
    turn += 1;
    // Who hears it may leave and come back meanwhile.
    const all = [...hear];
    for (const one of all) one();
  };
  function ask(): void {
    if (whole || is === 'coming') return;
    is = 'coming';
    load().then(
      (came) => {
        whole = came;
        // Who hears it may leave and come back meanwhile.
        const all = [...arrival];
        for (const one of all) one();
        tell(true);
        if (writes) learn();
      },
      () => {
        is = 'failed';
        tell(false);
      },
    );
  }
  function learn(): void {
    writes = true;
    if (!whole || model === 'coming') return;
    if (whole.knows()) return ends();
    model = 'coming';
    whole.learn().then(
      () => {
        ends();
        tell(true);
      },
      () => {
        model = 'failed';
        tell(false);
      },
    );
  }
  /** Somebody writes, or is about to. */
  const written = (): void => {
    ask();
    learn();
  };
  /** For a line that can't be read yet. After a failure only a hand asks again: the same line is read anew by itself, and would ask for ever. */
  function tooEarly(): string {
    early = true;
    if (is === 'not asked') ask();
    return is === 'failed' ? FAILED : COMES;
  }

  return {
    /**
     * The same list, for a page that shows a sentence nobody typed: reading it while `shows` says so is the first ask. Never one after a failure, because
     * those who hear of the failure read this list again, and that would ask for ever.
     */
    firstBy<T>(list: Live<T>, shows: (now: Known<T>) => boolean): Live<T> {
      return {
        ...list,
        read() {
          const now = list.read();
          if (is === 'not asked' && shows(now)) ask();
          return now;
        },
      };
    },
    say(deps: SayDeps): Plug['say'] {
      let read: Plug['say'] | null = null;
      return (text, here, how): Said => {
        read ??= whole?.createSay(deps) ?? null;
        if (read) {
          const said = read(text, here, how);
          if (!said.heard?.wants.length || said.heard.every || whole!.knows()) return said;
          early = true;
          if (model === 'not asked') learn();
          const words = model === 'failed' ? FAILED : COMES;
          return { draft: null, parts: [], problems: [], next: [], heard: { wants: [{ is: 'ask', words, next: [] }], sure: 2 } };
        }
        const words = tooEarly();
        return {
          draft: null,
          // With a word that it knows the search draws the line, off and with the reason.
          parts:
            !soundsLikeQuestion(text) && (words === FAILED || (TRADES.test(text) && !TAKES_BACK.test(text) && !foreign(text)))
              ? [{ text, means: 'not read yet' }]
              : [],
          problems: [{ field: 'market', words, weight: 'stops' }],
          next: [],
          // "Buy 500, no wait, 300": nobody else may make anything of these words either.
          meant: null,
        };
      };
    },
    wait: ((reads, line, here) => {
      if (whole) return whole.readWait(reads, line, here);
      // One that waits for a price stays one, so that nothing else reads it as an order for now.
      if (!WAITS.test(line) || ASKS.test(line) || (TELLS.test(line) && !CANDLE.test(line))) return null;
      return {
        ask: null,
        does: null,
        effect: '',
        leaves: false,
        warns: null,
        when: null,
        closes: null,
        market: null,
        words: line.trim(),
        act: line.trim(),
        problem: tooEarly(),
        next: [],
        until: reads.now + WAIT_LONGEST_MS,
      } satisfies WaitLook;
    }) as Whole['readWait'],
    /** What came, or null until then. */
    came: {
      read: (): Whole | null => whole,
      watch(onChange: () => void) {
        const own = (): void => onChange();
        arrival.add(own);
        return () => void arrival.delete(own);
      },
    },
    /** For a question that is answered out of it: whether that can be done. The first look asks for it. */
    answers: {
      read(): Known<true> {
        if (whole) return HERE;
        tooEarly();
        return is === 'failed' ? LOST : LOADS;
      },
      watch(onChange) {
        const own = (): void => onChange();
        hear.add(own);
        return () => void hear.delete(own);
      },
    } satisfies Live<true>,
    /** The same list. It also changes when the reader came to somebody who had asked too early: they listen to it already, and ask again. */
    tells<T>(list: Live<T>): Live<T> {
      let made: { readonly from: Known<T>; readonly turn: number; readonly now: Known<T> } | null = null;
      return {
        read() {
          const from = list.read();
          if (turn === 0) return from;
          if (made?.from !== from || made.turn !== turn) made = { from, turn, now: { ...from } };
          return made.now;
        },
        watch(onChange) {
          const own = (): void => onChange();
          hear.add(own);
          const off = list.watch(onChange);
          return () => {
            hear.delete(own);
            off();
          };
        },
      };
    },
    /** From now on it comes by itself. What this returns ends the waiting for it. */
    start(): () => void {
      const over = new AbortController(),
        { signal } = over;
      addEventListener('pointerdown', ask, { capture: true, passive: true, signal });
      for (const kind of ['keydown', 'input']) addEventListener(kind, written, { capture: true, passive: true, signal });
      const free = freeMoments(signal);
      void (async () => {
        const since = performance.now();
        while (!signal.aborted && stoodAt() === null && performance.now() - since < AT_MOST_MS) await sleep(LOOKS_MS);
        // The page gives a field its focus while it opens, and that is nobody's hand.
        if (!signal.aborted) addEventListener('focusin', (e) => (writable(e.target) ? written() : ask()), { capture: true, signal });
        await sleep(REST_MS);
        await free();
        if (!signal.aborted) ask();
      })();
      ends = () => over.abort();
      return ends;
    },
  };
}
