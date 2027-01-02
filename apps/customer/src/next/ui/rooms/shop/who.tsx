/** What a cashier is called, as the owner typed it. "Made" is a name, and the app's other languages would say it like the word, so it stands in an element they leave alone. */
import type { JSX, ReactNode } from 'react';

export const Who = ({ name }: { name: string }): JSX.Element => <bdi translate="no">{name}</bdi>;
/** Stands in a sentence where a name goes, until `named` puts it there. */
export const WHO = '\uf8ff';
/**
 * A sentence that was said with `WHO` in it, with each name in its place, or a part that says itself. It is the only child of its element, so that the whole
 * sentence is said in one.
 */
export const named = (words: string, names: readonly (string | JSX.Element)[]): ReactNode[] =>
  words.split(WHO).flatMap((part, i) => {
    const name = names[i - 1];
    return name === undefined ? [part] : [typeof name === 'string' ? <Who key={i} name={name} /> : name, part];
  });
