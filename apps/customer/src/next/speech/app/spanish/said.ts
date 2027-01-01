/** The list, ready to be asked. It brings nothing of the app along, because it also speaks for what stands there before the app does (`ahead.ts`). */
import { NAMES } from '../../../live/markets/words.ts';
import { saidBy, type Said } from '../says.ts';
import { ALL } from './all.ts';

export const said: Said = saidBy(ALL, Object.values(NAMES));
