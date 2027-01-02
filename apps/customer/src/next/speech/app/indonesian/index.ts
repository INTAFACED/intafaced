/** What leads to the shop in rupiah, and paying one, in Indonesian. Only whoever reads it loads this file. The rest of the app isn't on the list and stays English, whole. */
import { aloud } from '../aloud.ts';
import { saidBy } from '../says.ts';
import around from './around.ts';
import door from './door.ts';
import pay from './pay.ts';

const DAYS: Readonly<Record<string, string>> = { Mon: 'Sen', Tue: 'Sel', Wed: 'Rab', Thu: 'Kam', Fri: 'Jum', Sat: 'Sab', Sun: 'Min' },
  MONTHS: Readonly<Record<string, string>> = { May: 'Mei', Aug: 'Agu', Oct: 'Okt', Dec: 'Des' },
  DAY = /^(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(,?) )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)(,? \d{1,2}:\d{2})?$/;
/**
 * "Tue 5 May, 14:05" is "Sel 5 Mei, 14:05", and no figure is touched. "Rp 45,000" reads as forty-five there, so it stands as "Rp 45.000".
 * The shop says its own (`speech/indonesian.ts`).
 */
function asSaid(text: string): string | null {
  if (/^Rp \d{1,3}(?:,\d{3})+$/.test(text)) return text.replaceAll(',', '.');
  const [whole, weekday, comma = '', day, month, time = ''] = DAY.exec(text) ?? [];
  return whole ? `${weekday ? `${DAYS[weekday]}${comma} ` : ''}${day} ${MONTHS[month!] ?? month!.slice(0, 3)}${time}` : null;
}
export const said = saidBy({ ...door, ...around, ...pay }, [], asSaid);
export const speakIndonesian = aloud('id', said);
export { speakEnglish } from '../aloud.ts';
