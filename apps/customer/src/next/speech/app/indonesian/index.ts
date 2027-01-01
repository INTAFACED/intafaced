/** What leads to the shop in rupiah, in Indonesian. Only whoever reads it loads this file. The rest of the app isn't on the list and stays English, whole. */
import { aloud } from '../aloud.ts';
import { saidBy } from '../says.ts';
import around from './around.ts';
import door from './door.ts';

/** Its days are said where the shop says them (`speech/indonesian.ts`). */
export const said = saidBy({ ...door, ...around }, [], () => null);
export const speakIndonesian = aloud('id', said);
export { speakEnglish } from '../aloud.ts';
