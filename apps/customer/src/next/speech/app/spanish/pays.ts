/**
 * A payment in Spanish, in the English words of the same one: "paga 40 a maya por la cena" is "pay maya 40 for la cena". It is for what `order.ts` leaves alone, and decides nothing: who is paid and
 * every amount are read by the one reader there is (`base/pay-said.ts`), and a form opens that somebody checks. "1.000" goes on as it was typed, and that
 * reader refuses it, because it can be one or a thousand. The line keeps its accents, because a note is read by whoever gets it.
 */
import { plainly } from '../../../base/command/number-read.ts';

const SUM = String.raw`(?<sum>\$?\s?\d[\d.,]*)(?:\s?(?:\$|d[oó]lares?|usdc?))?`,
  NAME = String.raw`@?(?!(?:a|al|de|del|con|entre|por|para|y|e)\s)[\p{L}\p{N}_][\p{L}\p{N}_.'’-]*`,
  WHO = String.raw`(?<who>${NAME}(?:(?:\s?,\s?(?:[ye]\s)?|\s[ye]\s)${NAME}){0,40})`,
  FOR = String.raw`(?:\s+por\s+(?<note>.{1,60}?))?`,
  /** With "me", "le" and "les" behind it, as it is said everywhere. */
  verb = (all: string): string => String.raw`(?:${all})(?:l?es?|me)?`,
  PAY = verb('pag[aáo]r?|env[ií][aáo]r?|mand[aáo]r?|m[aá]nda|p[aá]ga|transfi[eé]r[eo]|transferir?|transfer[ií]'),
  ASK = verb('p[ií]d[eo]|ped[ií]r?|solicit[aáo]r?|cobr[aáo]r?|c[oó]bra'),
  SPLIT = verb('divid[eií]r?|divido|repart[eiíao]r?|comparte|compartir'),
  TAB = String.raw`(?:(?:la |el |una |un )?(?:cuenta|cena|comida|almuerzo|taxi|alquiler|renta|factura)\s+(?:de\s+)?)?`;
const FORMS: readonly (readonly [way: 'pay' | 'ask' | 'split', line: string])[] = [
  ['pay', String.raw`${PAY}\s+${SUM}\s+a\s+${WHO}${FOR}`],
  ['pay', String.raw`${PAY}\s+a\s+${WHO}\s+${SUM}${FOR}`],
  ['ask', String.raw`${ASK}\s+${SUM}\s+a\s+${WHO}${FOR}`],
  ['ask', String.raw`${ASK}\s+a\s+${WHO}\s+${SUM}${FOR}`],
  ['split', String.raw`${SPLIT}\s+${TAB}${SUM}\s+(?<with>con|entre)\s+${WHO}${FOR}`],
];
/** Made at the first line somebody types, and not before the first page. */
let forms: readonly (readonly ['pay' | 'ask' | 'split', RegExp])[] | null = null;

/** Null: it is no payment, or one that can't be said whole in English. */
export function payInEnglish(typed: string): string | null {
  const line = typed
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[¿¡]|[.!?]+$/g, '');
  if (line.length > 160) return null;
  forms ??= FORMS.map(([way, form]) => [way, new RegExp(`^${form}$`, 'iu')]);
  for (const [way, form] of forms) {
    const it = form.exec(line)?.groups;
    if (!it) continue;
    const sum = plainly(it['sum']!.replace(/\s/g, '')),
      who = it['who']!.replace(/\s?,\s?(?:[ye]\s)?|\s[ye]\s/giu, ' and '),
      note = it['note'] ? ` for ${it['note']}` : '';
    if (way === 'split') return `split ${sum} ${it['with']!.toLowerCase() === 'con' ? 'with' : 'between'} ${who}${note}`;
    return `${way} ${who} ${sum}${note}`;
  }
  return null;
}
