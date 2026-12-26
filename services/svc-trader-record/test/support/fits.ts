import type { RecordEvent } from '@intafaced/trader-record-contract';
import type { Assessed } from './assess.js';

/**
 * A sentence in a file may only say what is so for this file, with this period. What it says about the whole life of an address has to say that
 * it is about the whole life. This looks for figures in the sentences and holds them against the rows and the tables that stand beside them,
 * whatever the wording is.
 */
const LIFE = /first deposit|whole history|moment of reading/i;
const cents = (text: string): number => Math.round(Number(text.replaceAll(',', '')) * 100);
const sentencesOf = (text: string): string[] => text.split(/(?<=\.) (?=[A-Z])/);

export function fits({ result, rows }: { readonly result: Assessed['result']; readonly rows: readonly RecordEvent[] }): string[] {
  const wrong: string[] = [];
  const all = [...result.statement, ...result.checks.map((c) => c.says), ...result.notes].flatMap(sentencesOf);
  const start = result.tables
    .find((t) => t.title.startsWith('Dollar account'))
    ?.rows.find((r) => r.says.startsWith('At the start'))?.amount;
  const inTable = cents(result.tables.find((t) => t.title === 'Trades')!.rows[0]!.amount!);
  const isLater = result.completeness === 'complete_from';
  for (const says of all) {
    const no = (what: string): void => void wrong.push(`${what}: "${says}"`);
    if (/starts at nothing/i.test(says) && (isLater || (start !== undefined && Number(start) !== 0))) no(`it starts with ${start}`);
    if (LIFE.test(says)) continue;
    const trades = rows.filter((r) => r.type === 'trade' && r.note !== 'same trade, coin side').length;
    const funding = rows.filter((r) => r.type === 'funding').length;
    const results = rows.filter((r) => r.type === 'trade' && r.result !== null).length;
    const count = (what: RegExp, real: number): void => {
      const n = what.exec(says)?.[1];
      if (n !== undefined && Number(n) !== real) no(`this file has ${real}`);
    };
    if (says.startsWith('Each of ')) count(/^Each of (\d+) trades/, trades);
    count(/(?:has|have) (\d+) trades?\b/, trades);
    count(/(\d+) rows?\b/, funding);
    count(/(\d+) results?\b/, results);
    count(/(\d+) of them\./, results);
    if (/traded/i.test(says) || /trades in this file/i.test(says))
      for (const [, amount] of says.matchAll(/\$([\d,]+\.\d\d)/g))
        if (cents(amount!) !== inTable) no(`the trades of this file come to ${result.totals.traded}`);
  }
  return wrong;
}
