/** The name of a line somebody wrote for their own chart. What it says and what it is worth is in `own-line.ts`, which a page needs only once it has one. */
/** How a chart names one: everything a person wrote, so that whatever keeps a study by its `id` keeps this too, and needs no list beside it. */
const OWN = 'own:';
export const OWN_NAME_LENGTH = 40;
export const ownId = (name: string, text: string): string => `${OWN}${name}\n${text}`;
export interface Own {
  readonly name: string;
  readonly text: string;
}
/** The name and the formula in it. Null: it is one of ours. */
export function ownOf(id: string): Own | null {
  const cut = id.startsWith(OWN) ? id.indexOf('\n') : -1;
  return cut < 0 ? null : { name: id.slice(OWN.length, cut), text: id.slice(cut + 1) };
}
