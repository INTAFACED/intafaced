import { inflateSync } from 'node:zlib';

/**
 * Reads a finished file the way a clerk does, with nothing but what is printed in it, and adds it up again. It shares no code with what
 * writes the file. Amounts are whole numbers of 10^-18.
 */
export const read = (text: string): bigint => {
  const [, sign, whole, part = ''] = /^(-)?(\d+)(?:\.(\d{1,18}))?$/.exec(text) ?? [];
  if (whole === undefined) throw new Error(`not a number: "${text}"`);
  const value = BigInt(whole + part) * 10n ** BigInt(18 - part.length);
  return sign ? -value : value;
};
const CENT = 10n ** 16n;
/** What something comes to is cut to whole cents, never rounded up. */
const cents = (value: bigint): bigint => value / CENT;

/** Label and value of one line. No value: a heading or a sentence. */
type Line = readonly [label: string, value: string];
export interface Printed {
  readonly lines: readonly Line[];
  /** Null: only the CSV has every row. */
  readonly rows: readonly Readonly<Record<string, string>>[] | null;
  /** What is printed on each page, line by line, without the rows. Null: a CSV has no pages. */
  readonly pages: readonly (readonly string[])[] | null;
  /** Headings that are the last thing on their page. */
  readonly lone: readonly string[];
}

function cells(line: string): string[] {
  const out: string[] = [];
  let [cell, isQuoted] = ['', false];
  for (let i = 0; i < line.length; i++) {
    if (isQuoted) {
      if (line[i] === '"' && line[i + 1] === '"') cell += line[i++];
      else if (line[i] === '"') isQuoted = false;
      else cell += line[i];
    } else if (line[i] === '"') isQuoted = true;
    else if (line[i] === ',') {
      out.push(cell);
      cell = '';
    } else cell += line[i];
  }
  return [...out, cell];
}
export function readCsv(csv: string): Printed {
  const all = csv.trimEnd().split('\n').map(cells);
  const isNote = (line: string[]): boolean => line[0]!.startsWith('#');
  const table = all.filter((line) => !isNote(line));
  const [head = [], ...body] = table;
  const lines = all.filter(isNote).map(([text = '']): Line => {
    const line = text.slice(2);
    const at = line.lastIndexOf(': ');
    return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 2)];
  });
  return { lines, rows: body.map((line) => Object.fromEntries(head.map((name, i) => [name, line[i] ?? '']))), pages: null, lone: [] };
}

export const pdfText = (pdf: Buffer): string[] =>
  [...pdf.toString('latin1').matchAll(/\/Length (\d+) ([^\n]*)\nstream\n/g)].map((m) => {
    const stream = pdf.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]));
    return (m[2]!.includes('/FlateDecode') ? inflateSync(stream) : stream).toString('latin1');
  });
/** What stands on one height of a page belongs together: the label on the left, the value beside it. */
export function readPdf(pdf: Buffer): Printed {
  const lines: Line[] = [];
  const lone: string[] = [];
  const pages: string[][] = [];
  for (const page of pdfText(pdf)) {
    const texts: string[] = [];
    pages.push(texts);
    const byHeight = new Map<string, [number, string][]>();
    let lowest = { y: Infinity, font: '', text: '' };
    for (const [, font, x, y, text] of page.matchAll(/BT \/(F[123]) \S+ Tf (\S+) (\S+) Td \((.*)\) Tj ET/g)) {
      const plain = text!.replaceAll(/\\([()\\])/g, '$1');
      // The line at the foot of every page.
      if (/ Page \d+ of \d+$/.test(plain)) continue;
      if (Number(y) < lowest.y) lowest = { y: Number(y), font: font!, text: plain };
      if (font !== 'F3') texts.push(plain);
      if (font !== 'F3') (byHeight.get(y!) ?? byHeight.set(y!, []).get(y!)!).push([Number(x), plain]);
    }
    if (lowest.font === 'F2' || lowest.text.startsWith('time (UTC)')) lone.push(lowest.text);
    for (const parts of byHeight.values()) {
      const [[left, label], ...values] = parts.sort((a, b) => a[0] - b[0]) as [[number, string], ...[number, string][]];
      lines.push([left > 40 && values.length > 0 ? `  ${label}` : label, values.map(([, text]) => text).join(' ')]);
    }
  }
  return { lines, rows: null, pages, lone };
}

export interface PrintedAccount {
  readonly start: bigint | null;
  readonly lines: readonly (readonly [string, bigint])[];
  readonly end: bigint;
}
/** The accounts by coin, as they are printed. */
export function accountsIn({ lines }: Printed): Map<string, PrintedAccount> {
  const out = new Map<string, PrintedAccount>();
  let coin: string | null = null;
  let start: bigint | null = null;
  let own: [string, bigint][] = [];
  const isHeading = ([label, value]: Line): string | null =>
    label === 'Dollar account' && value === 'USDC'
      ? 'USDC'
      : label === 'Dollar account: USDC'
        ? 'USDC'
        : (/^(.*), in coins$/.exec(label)?.[1] ?? null);
  for (const line of lines) {
    const next = isHeading(line);
    if (next !== null) [coin, start, own] = [next, null, []];
    else if (coin !== null) {
      const [label, value] = line;
      if (label.startsWith('  At the start, ')) start = read(value);
      else if (label.startsWith('  At the end, ')) {
        out.set(coin, { start, lines: own, end: read(value) });
        coin = null;
      } else own.push([label.trim(), read(value)]);
    }
  }
  return out;
}

/** What does not add up in a signed file. */
export function addUp(printed: Printed): string[] {
  const wrong: string[] = [];
  const accounts = accountsIn(printed);
  if (!accounts.has('USDC')) return ['there is no dollar account'];
  for (const [coin, { start, lines, end }] of accounts) {
    if (start === null) wrong.push(`${coin} has no start`);
    const sum = lines.reduce((total, [, amount]) => total + amount, start ?? 0n);
    if (sum !== end) wrong.push(`the account of ${coin} adds up to ${sum} and says ${end}`);
    const rounding = lines.find(([label]) => label === 'Rounding to whole cents')?.[1] ?? 0n;
    if (rounding > 8n * CENT || rounding < -8n * CENT) wrong.push(`${rounding} of rounding`);
  }
  // The two sums that stand by themselves: under each heading the first or the last line is all the others together, and they are the lines
  // of the dollar account. No heading: there is nothing of that kind in the account either.
  const under = (heading: string): [string, bigint][] => {
    const at = printed.lines.findIndex(([label]) => label === heading);
    if (at < 0) return [];
    const rest = printed.lines.slice(at + 1);
    const end = rest.findIndex(([label]) => !label.startsWith('  '));
    return rest.slice(0, end < 0 ? undefined : end).flatMap(([label, text]) => {
      const [amount] = text.split(/[ ,]/);
      return /^-?\d+(\.\d+)?$/.test(amount!) ? [[label.trim(), read(amount!)] as [string, bigint]] : [];
    });
  };
  const all = (lines: readonly (readonly [string, bigint])[]): bigint => lines.reduce((sum, [, amount]) => sum + amount, 0n);
  const dollars = accounts.get('USDC')!.lines;
  const isPart = ([label]: readonly [string, bigint]): boolean => label !== 'Rounding to whole cents';
  const [first, ...parts] = under('Result of perps, in USDC');
  const perps = dollars.filter(([label]) => label.startsWith('Perps: '));
  if (first === undefined) {
    if (perps.length > 0) wrong.push('perps, and no result of them');
  } else {
    if (first[0] !== 'The result after everything') wrong.push(`the first figure under the result of perps is "${first[0]}"`);
    if (first[1] !== all(parts)) wrong.push(`the result of perps is ${first[1]} and its parts come to ${all(parts)}`);
    if (all(parts.filter((part) => isPart(part) && !part[0].startsWith('Open at the end: '))) !== all(perps))
      wrong.push('perps: not the lines of the dollar account');
  }
  const fees = under('All fees, in USDC');
  const paid = dollars.filter(([label]) => /fees$/i.test(label) && !label.startsWith('Perps: closed'));
  if (all(fees.slice(0, -1).filter(isPart)) !== all(paid))
    wrong.push(`the fees come to ${all(fees.slice(0, -1).filter(isPart))} and in the dollar account to ${all(paid)}`);
  if (fees.length > 0 && (fees.at(-1)![0] !== 'All fees together' || fees.at(-1)![1] !== all(fees.slice(0, -1))))
    wrong.push('all fees together');

  if (printed.rows === null) return wrong;
  // The rows: what each says it changed, added to what was there, is what it says was there then. And at the end it is the account.
  const held = new Map<string, bigint>();
  const line = new Map<string, bigint>();
  for (const row of printed.rows) {
    if (!row.change) continue;
    const coin = row.coin!;
    const now = (held.get(coin) ?? 0n) + read(row.change);
    held.set(coin, now);
    if (row.balance_after !== '' && read(row.balance_after!) !== now) wrong.push(`row ${row.row}: the balance of ${coin}`);
    const what = row.type === 'opening' ? 'start' : row.type!;
    line.set(`${coin} ${what}`, (line.get(`${coin} ${what}`) ?? 0n) + read(row.change));
  }
  for (const coin of new Set([...held.keys(), ...accounts.keys()])) {
    const account = accounts.get(coin);
    const last = held.get(coin) ?? 0n;
    if (account === undefined) wrong.push(`rows of ${coin} and no account`);
    else if (coin === 'USDC' ? cents(last) !== account.end / CENT : last !== account.end) wrong.push(`the rows of ${coin} lead to ${last}`);
    const start = line.get(`${coin} start`) ?? 0n;
    if (account && (coin === 'USDC' ? cents(start) * CENT : start) !== account.start) wrong.push(`the rows of ${coin} start at ${start}`);
  }
  return wrong;
}
