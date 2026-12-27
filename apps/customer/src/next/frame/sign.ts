/** How somebody's desk stands in this window. Two visits with the same sign have their boxes in the same places. */
import { sharpOf } from '../base/size';
import { BEGINS, HERE } from '../enter/seat-keys';
import type { Who } from './frame';

const kept = (where: () => Storage, key: string): string | null => {
  try {
    return where().getItem(key);
  } catch {
    return null;
  }
};
export const own = (who: Who, name: string): string | null => kept(() => localStorage, `intafaced.next.${who ?? 'visitor'}.${name}`);
/** The desk the film leads to, for whoever sits there. */
export const film = (): string | null => kept(() => sessionStorage, HERE) ?? kept(() => localStorage, BEGINS);
export const size = (): string => `${innerWidth} ${innerHeight} ${sharpOf()}`;
export function sign(who: Who): string {
  let n = 0;
  for (const c of `${own(who, 'desk:boxes')} ${own(who, 'desk:my-layouts')}`) n = (n * 31 + c.charCodeAt(0)) | 0;
  return [size(), film(), n].join(' ');
}
