/** The whole app in Spanish. Only whoever chose it loads this file, before the first page is drawn. */
import { aloud } from '../aloud.ts';
import { said } from './said.ts';

/** Beside a candle these are four prices, and on a button something to press. */
export const speakSpanish = aloud('es', said, { Open: 'Apertura', High: 'Máximo', Low: 'Mínimo', Close: 'Cierre' });
export { speakEnglish } from '../aloud.ts';
/** For Search: what somebody typed in Spanish is looked for in what stands there in Spanish. */
export const inSpanish = said;
