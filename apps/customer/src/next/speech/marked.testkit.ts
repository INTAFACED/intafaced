/** For tests in which each Spanish sentence stands between ‹ and ›, so that nobody has to guess whether a word was left in English. */
import type * as List from './sentences.ts';

const marked = (words: string): string => `‹${words}›`;
/** The list with its marks, for `vi.mock('…/speech/sentences.ts', async (real) => marks(await real()))`. */
export const marks = ({ SENTENCES, HEARD, REFUSED }: typeof List): Record<string, unknown> => ({
  SENTENCES: Object.fromEntries(
    Object.entries(SENTENCES).map(([at, group]) => [at, Object.fromEntries(Object.entries(group).map(([en, es]) => [en, marked(es)]))]),
  ),
  HEARD: Object.fromEntries(Object.entries(HEARD).map(([en, es]) => [en, marked(es)])),
  REFUSED: Object.fromEntries(Object.entries(REFUSED).map(([code, [en, es]]) => [code, [en, marked(es)]])),
});
/** The same page with each typed name that has an element of its own put back into its sentence, so that a sentence is read whole. */
export function wholeSentences(box: HTMLElement): HTMLElement {
  const page = box.cloneNode(true) as HTMLElement;
  for (const name of page.querySelectorAll('bdi[translate="no"]')) {
    const around = name.parentElement!;
    name.replaceWith(name.textContent!);
    around.normalize();
  }
  return page;
}
/** Everything that is read or read out and isn't marked, without names, codes, figures, the Enter key and Spanish days, which no list holds. */
export function leftInEnglish(box: HTMLElement, names: readonly string[] = []): readonly string[] {
  const words: string[] = [],
    take = (text: string | null): void => void (text && words.push(text));
  for (const one of box.querySelectorAll('[aria-label], [placeholder], [title]'))
    for (const name of ['aria-label', 'placeholder', 'title']) take(one.getAttribute(name));
  const walk = document.createTreeWalker(wholeSentences(box), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const of = walk.currentNode.parentElement!;
    if (!of.closest('.speech-switch, .meant-words, .meant-which button, [aria-hidden] svg, style')) take(walk.currentNode.textContent);
  }
  return words
    .map((text) => {
      let rest = text;
      // A sentence can stand in the gap of another.
      for (let before = ''; before !== rest;) [before, rest] = [rest, rest.replace(/‹[^‹›]*›/g, '')];
      return rest;
    })
    .map((text) =>
      names
        .reduce((rest, name) => rest.replaceAll(name, ''), text)
        .replace(
          /@\w+|US\$|USDC|https?:\S+|\w+\.test\/\S*|0x\w+|Base|INV-\d+|…\w{6}\b|[\da-f]{8}-[\da-f-]{27}|^Enter$|\b\d{1,2} (?:de )?(?:ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)\b(?: de \d{4})?/g,
          '',
        ),
    )
    .filter((text) => /\p{L}{2,}/u.test(text));
}
/** Every amount names dollars. */
export const bareDollars = (box: HTMLElement): readonly string[] => box.textContent!.match(/(?<!US)\$/g) ?? [];
