import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import { deflateSync } from 'node:zlib';
import { DOLLARS, seeBeside } from '../domain/tables.js';
import type { SignedBy } from './signed-by.js';
import { aboveRows, NOT_SIGNED, summary } from './summary.js';
import { sure } from '@intafaced/feature-kit';

const WIDTH = 842;
const HEIGHT = 595;
const MARGIN = 36;
/** Every row in the PDF up to this many. Above it a paper list helps nobody, and the CSV has them all. */
export const PDF_ROWS = 5_000;

/** The fonts every reader has cover Latin text only. */
const latin = (text: string): string => text.replaceAll('−', '-').replaceAll(/[^\x20-\x7e\xa0-\xff]/g, '?');
const escape = (text: string): string => latin(text).replaceAll(/[\\()]/g, '\\$&');

type Font = 'regular' | 'bold' | 'mono';
const FONTS: Record<Font, [string, string]> = { regular: ['F1', 'Helvetica'], bold: ['F2', 'Helvetica-Bold'], mono: ['F3', 'Courier'] };

/** Text on pages, and nothing else: enough for a list that a bank prints. */
class Pages {
  readonly pages: string[][] = [[]];
  y = HEIGHT - MARGIN;

  /** Moves down by `height`, onto a new page if there is no room. */
  room(height: number, onNewPage?: () => void): void {
    if (this.y - height < MARGIN + 14) {
      this.pages.push([]);
      this.y = HEIGHT - MARGIN;
      onNewPage?.();
    }
    this.y -= height;
  }
  /** What belongs together stands on one page. If it fits on none, the heading and a few lines do: it is never the last thing on a page. */
  keep(height: number): void {
    if (this.y - (height < HEIGHT - 3 * MARGIN ? height : 60) < MARGIN + 14) this.y = 0;
  }
  text(
    x: number,
    {
      size,
      font,
      value,
      page = sure(this.pages.at(-1)),
      y = this.y,
    }: { size: number; font: Font; value: string; page?: string[] | undefined; y?: number | undefined },
  ): void {
    page.push(`BT /${FONTS[font][0]} ${size} Tf ${x} ${y} Td (${escape(value)}) Tj ET`);
  }

  build({ title, footer, stamp, isPacked }: { title: string; footer: string; stamp: string | null; isPacked: boolean }): Buffer {
    // Grey letters across the page, under the text: a page on its own must say it as well.
    if (stamp !== null)
      for (const page of this.pages)
        for (const y of [80, 300]) page.unshift(`q 0.82 g BT /F2 44 Tf 0.94 0.34 -0.34 0.94 90 ${y} Tm (${escape(stamp)}) Tj ET Q`);
    this.pages.forEach((page, i) =>
      this.text(MARGIN, { size: 7, font: 'regular', value: `${footer}   Page ${i + 1} of ${this.pages.length}`, page, y: MARGIN - 12 }),
    );
    const objects: Buffer[] = [];
    const add = (body: string | Buffer): number => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
    const pageId = (i: number): number => 6 + i * 2;
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add(`<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
    for (const [, name] of Object.values(FONTS)) add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
    const fonts = Object.values(FONTS).map(([id], i) => `/${id} ${3 + i} 0 R`);
    this.pages.forEach((page, i) => {
      const plain = Buffer.from(page.join('\n'), 'latin1');
      const stream = isPacked ? deflateSync(plain) : plain;
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << ${fonts.join(' ')} >> >> /Contents ${pageId(i) + 1} 0 R >>`,
      );
      add(
        Buffer.concat([
          Buffer.from(`<< /Length ${stream.length}${isPacked ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, 'latin1'),
          stream,
          Buffer.from('\nendstream', 'latin1'),
        ]),
      );
    });
    const info = add(`<< /Title (${escape(title)}) /Producer (INTAFACED trader record) >>`);

    const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let at = sure(parts[0]).length;
    const offsets = objects.map((body, i) => {
      const object = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
      parts.push(object);
      const offset = at;
      at += object.length;
      return offset;
    });
    const table = offsets.map((offset) => `${offset.toString().padStart(10, '0')} 00000 n \n`).join('');
    parts.push(
      Buffer.from(
        `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${at}\n%%EOF\n`,
        'latin1',
      ),
    );
    return Buffer.concat(parts);
  }
}

/** Digits are equally wide, so amounts can stand under each other. In thousandths of the size of the letters, by the published font. */
const widthOf = (amount: string, size: number): number =>
  ([...amount].reduce((sum, c) => sum + (c === '.' ? 278 : c === '-' ? 333 : 556), 0) * size) / 1_000;
/** With what is said about it. */
const AMOUNT = /^(-?\d+(?:\.\d+)?)(?:,? (.*))?$/;
/** Where a column of amounts ends. */
const RIGHT = MARGIN + 215 + 110;

function wrap(text: string, limit: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line !== '' && line.length + 1 + word.length > limit) {
      lines.push(line);
      line = word;
    } else line = line === '' ? word : `${line} ${word}`;
  }
  return [...lines, line];
}

const COLUMNS: readonly [string, number, (e: RecordEvent) => string | null][] = [
  ['time (UTC)', 25, (e) => e.time.slice(0, 23).replace('T', ' ').replace('Z', '')],
  ['type', 13, (e) => (e.type === 'trade' && e.side ? e.side : e.type)],
  ['market', 11, (e) => e.market],
  ['size', 16, (e) => e.size],
  ['price', 12, (e) => e.price],
  ['result', 14, (e) => e.result],
  ['Hyperliquid fee', 19, (e) => (e.venueFee === null ? null : `${e.venueFee} ${e.feeToken}`)],
  ['app fee', 17, (e) => (e.appFee === null || e.appFee === '0' ? null : `${e.appFee} ${e.feeToken}`)],
  ['funding', 11, (e) => e.funding],
  ['change', 22, (e) => (e.change === null ? null : `${e.change} ${e.token}`)],
  ['balance after', 22, (e) => (e.balanceAfter === null ? null : `${e.balanceAfter} ${e.token}`)],
];
/** The second line of a row: everything that is too long for a column, in full. */
const more = (e: RecordEvent): string =>
  [
    ...COLUMNS.flatMap(([name, width, get]) => ((get(e) ?? '').length < width ? [] : [`${name}: ${get(e)}`])),
    e.note,
    e.statedResult === null ? null : `Hyperliquid's own result: ${e.statedResult}`,
    e.app === null ? null : `app: ${e.app}`,
    e.tradeId === null ? null : `trade ${e.tradeId}`,
    e.hash === null ? null : /^0x0+$/.test(e.hash) ? 'no transaction hash' : e.hash,
  ]
    .filter((part) => part !== null)
    .join('   ');

/** Cut text is marked, so nobody takes a shortened amount for the whole one. */
const fit = (text: string, width: number): string => (text.length < width ? text : `${text.slice(0, width - 2)}~`).padEnd(width);

type Top = readonly (readonly [string, string])[];
/** Everything above the rows. Gives the page of each heading. */
function lay(pages: Pages, top: Top, first: readonly string[]): ReadonlyMap<string, number> {
  const at = new Map<string, number>();
  for (const [i, [label, value]] of top.entries()) {
    if (value === '') {
      // What belongs under a heading stays with it: an account that adds up is of no use on two pages.
      const rest = top.slice(i + 1);
      // So does the sentence right after it, above all the one that says what else was there.
      const own = rest.findIndex(([next]) => !next.startsWith('  '));
      const after = own > 0 && sure(rest[own])[0] === '' ? wrap(sure(rest[own])[1], 150).length : 0;
      const height = 15 + 11.5 * (own < 0 ? rest.length : own) + 12 * after;
      if (i > 0) pages.keep(height);
      pages.room(i === 0 ? 18 : 15);
      pages.text(MARGIN, { size: i === 0 ? 16 : 10, font: 'bold', value: label });
      at.set(label, pages.pages.length);
      if (i === 0) pages.y -= 4;
      continue;
    }
    if (label === '') {
      // Page one speaks in whole sentences. The first of them say who signs and what the file is.
      const isFirst = first.includes(value);
      for (const line of wrap(value, isFirst ? 118 : 150)) {
        pages.room(isFirst ? 15 : 12);
        pages.text(MARGIN, { size: isFirst ? 12 : 9.5, font: isFirst ? 'bold' : 'regular', value: line });
      }
      pages.y -= 5;
      continue;
    }
    for (const [n, line] of wrap(value, 125).entries()) {
      pages.room(11.5);
      if (n === 0) pages.text(label.startsWith('  ') ? MARGIN + 10 : MARGIN, { size: 9, font: 'regular', value: label.trim() });
      const [, amount, rest = ''] = (label.startsWith('  ') && AMOUNT.exec(line)) || [];
      if (amount === undefined) pages.text(MARGIN + 215, { size: 9, font: 'regular', value: line });
      else {
        pages.text(RIGHT - widthOf(amount, 9), { size: 9, font: 'regular', value: amount });
        if (rest !== '') pages.text(RIGHT + 8, { size: 9, font: 'regular', value: rest });
      }
    }
  }
  return at;
}

/**
 * The sentence under the dollar account names the pages with the rest, and how long it is can move them. So the pages are laid out with the
 * numbers that came out the time before, until the same come out again.
 */
function layTop(topOf: (see: (where: readonly string[]) => string) => Top, first: readonly string[]): Pages {
  const seeOf =
    (at: ReadonlyMap<string, number>) =>
    (where: readonly string[]): string => {
      const all = where.map((title) => at.get(title) ?? 0);
      const [low, high] = [Math.min(...all), Math.max(...all)];
      if (low === high) return low === at.get(DOLLARS) ? seeBeside(where) : `See page ${low}.`;
      return `See pages ${low} ${high === low + 1 ? 'and' : 'to'} ${high}.`;
    };
  let top = topOf(seeBeside);
  for (let n = 0; n < 5; n++) {
    const pages = new Pages();
    const next = topOf(seeOf(lay(pages, top, first)));
    if (JSON.stringify(next) === JSON.stringify(top)) return pages;
    top = next;
  }
  // It never came to rest. Then no number at all, and not one that may be wrong.
  const pages = new Pages();
  lay(pages, topOf(seeBeside), first);
  return pages;
}

/**
 * Without `by` it is the unsigned overview, and every page says so. `isPacked`: packing gives other bytes on another machine, so a file that is
 * made again to fit a signature it already has is not packed.
 */
export function pdfOf(
  address: string,
  {
    result,
    rows,
    csvSha256,
    by,
    isPacked = true,
  }: {
    result: Omit<RecordResult, 'signedBy' | 'files' | 'overviews' | 'noFile'>;
    rows: readonly RecordEvent[];
    csvSha256: string | null;
    by: SignedBy | null;
    isPacked?: boolean;
  },
): Buffer {
  const pages = layTop((see) => summary(address, { r: result, by, see }), [result.says, ...(by === null ? [] : [by.says])]);
  if (by !== null) {
    const says = [...wrap(by.how, 150), `The CSV of this record has every row. Its SHA-256: ${csvSha256}`];
    pages.keep(16 + 11.5 * says.length);
    pages.room(16);
    pages.text(MARGIN, { size: 10, font: 'bold', value: 'Is this file genuine?' });
    for (const line of says) {
      pages.room(11.5);
      pages.text(MARGIN + 10, { size: 9, font: 'regular', value: line });
    }
  }

  const head = (): void => {
    pages.y -= 9;
    pages.text(MARGIN, { size: 7, font: 'mono', value: COLUMNS.map(([name, width]) => name.padEnd(width)).join('') });
  };
  const listed = rows.length > PDF_ROWS ? rows.filter((r) => r.type !== 'trade' && r.type !== 'funding') : rows;
  const note = aboveRows(result);
  const says = note === null ? [] : wrap(note, 150);
  // The heading, what it says, the names of the columns and the first rows.
  pages.keep(80 + 11.5 * says.length);
  pages.room(20);
  if (rows.length > PDF_ROWS) {
    const months = new Map<string, number>();
    for (const row of rows) months.set(row.time.slice(0, 7), (months.get(row.time.slice(0, 7)) ?? 0) + 1);
    const counts = [...months].map(([m, n]) => `${m}: ${n}`).join(', ');
    pages.text(MARGIN, { size: 10, font: 'bold', value: `Money in and out. All ${rows.length} rows are in the CSV.` });
    for (const line of wrap(counts, 150)) {
      pages.room(11.5);
      pages.text(MARGIN + 10, { size: 9, font: 'regular', value: line });
    }
  } else pages.text(MARGIN, { size: 10, font: 'bold', value: `All ${rows.length} rows` });
  for (const line of says) {
    pages.room(11.5);
    pages.text(MARGIN + 10, { size: 9, font: 'regular', value: line });
  }
  if (listed.some((row) => COLUMNS.some(([, width, get]) => (get(row) ?? '').length >= width))) {
    pages.room(11.5);
    pages.text(MARGIN + 10, {
      size: 9,
      font: 'regular',
      value: 'Where an amount ends in ~ it did not fit. The whole one stands in the line below it.',
    });
  }
  pages.room(4);
  head();
  for (const row of listed) {
    const rest = wrap(more(row), 170).filter((line) => line !== '');
    pages.room(9 + rest.length * 7.5, head);
    pages.y += rest.length * 7.5;
    pages.text(MARGIN, { size: 7, font: 'mono', value: COLUMNS.map(([, width, get]) => fit(get(row) ?? '', width)).join('') });
    for (const line of rest) {
      pages.y -= 7.5;
      pages.text(MARGIN + 8, { size: 6, font: 'mono', value: line });
    }
  }
  const period = `${result.from.slice(0, 10)} to ${result.to.slice(0, 10)} UTC`;
  return pages.build({
    title: by === null ? NOT_SIGNED : `Trader's record ${address}`,
    footer: `${address}   ${period}   ${by === null ? NOT_SIGNED : by.foot}`,
    stamp: by === null ? NOT_SIGNED : null,
    isPacked,
  });
}
