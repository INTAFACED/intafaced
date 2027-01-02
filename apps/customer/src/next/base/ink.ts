/**
 * Words on a canvas are painted by the same three calls everywhere. Who wants to read them first, to cover an amount or to say them in another language, does
 * it here and nowhere else: two that each kept the browser's own calls would put them back over one another, and an amount would stand open.
 */
type Reads = (of: CanvasRenderingContext2D, words: string) => string;

/** An amount is covered before anything else reads the words. */
const ORDER = ['covers', 'says'] as const;
const readers: Partial<Record<(typeof ORDER)[number], Reads>> = {};
let laid = false;
function lay(): void {
  if (laid || typeof CanvasRenderingContext2D === 'undefined') return;
  laid = true;
  const pen = CanvasRenderingContext2D.prototype;
  for (const call of ['fillText', 'strokeText', 'measureText'] as const) {
    const plain = pen[call] as (this: CanvasRenderingContext2D, words: string, ...at: number[]) => unknown;
    Object.assign(pen, {
      [call](this: CanvasRenderingContext2D, words: string, ...at: number[]) {
        return plain.call(
          this,
          ORDER.reduce((said, as) => readers[as]?.(this, said) ?? said, String(words)),
          ...at,
        );
      },
    });
  }
}
/** Null: they are painted as they come. */
export function readInk(as: (typeof ORDER)[number], reads: Reads | null): void {
  if (reads) lay();
  readers[as] = reads ?? undefined;
}
/** The words as they will stand, for who breaks them into lines: a line that is half a sentence is no sentence anybody can say in another language. */
export const inInk = (of: CanvasRenderingContext2D, words: string): string => readers.says?.(of, words) ?? words;
