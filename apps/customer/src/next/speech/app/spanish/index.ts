/** The whole app in Spanish. Only whoever chose it loads this file, before the first page is drawn. */
import { aloud } from '../aloud.ts';
import { said } from './said.ts';
import { inEnglish } from './typed.ts';

/** Beside a candle these are four prices, and on a button something to press. Search understands the questions, and finds what stands there by its Spanish name. */
export const speakSpanish = aloud(
  'es',
  said,
  { Open: 'Apertura', High: 'Máximo', Low: 'Mínimo', Close: 'Cierre' },
  { line: inEnglish, name: said.whole },
);
export { speakEnglish } from '../aloud.ts';
