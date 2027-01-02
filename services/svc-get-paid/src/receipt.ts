/**
 * One receipt as a file, the same for whoever paid and whoever was paid: each byte follows from what the network says about the payment, and nothing in it
 * from who asks or when. Only what went back to the owner of a shared card isn't in the one for whoever paid with it. There is none before the payment is
 * final, because one that is undone again would be a proof of something that never was.
 */
import { Refusal, sure } from '@intafaced/feature-kit';
import { TEST_NETWORKS } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { whole } from './buys.js';
import { sumOf, toAmount } from './money.js';
import { notFound } from './offers.js';
import type { Buyer, Who } from './people.js';
import { cameUnits, isIn, isStray, wholes, type PaymentRow, type Whole } from './rows.js';
import { backsToBuyer, iso, transactionOf } from './views.js';

export interface File {
  readonly name: string;
  /** Base64. */
  readonly pdf: string;
}
const isFinal = (p: PaymentRow): boolean => p.kind === 'pay' && p.outcome === 'paid';
const early = () => new Refusal('get_paid.over', 'The receipt is ready once the payment is final. That takes a few minutes.');

/** For whoever paid: the newest payment of what they bought. */
export async function theirReceipt(app: App, buyer: Buyer, id: string): Promise<File> {
  const bought = await whole(app, buyer, id),
    paid = bought.payments.filter(isFinal).at(-1);
  if (paid === undefined) throw early();
  return receiptOf(app, { ...bought, backs: backsToBuyer(paid, bought.backs) }, paid);
}
/** For whoever was paid. */
export async function myReceipt(app: App, who: Who, id: string): Promise<File> {
  const [sold] = await wholes(app.sql, app.sql`o.owner = ${who.id} AND m.id IN (SELECT member_id FROM payments WHERE id::text = ${id})`, 1),
    paid = sold?.payments.find((p) => p.id === id && p.kind === 'pay');
  if (sold === undefined || paid === undefined) throw notFound();
  if (!isFinal(paid)) throw early();
  return receiptOf(app, sold, paid);
}

async function receiptOf(app: App, { offer, backs }: Whole, paid: PaymentRow): Promise<File> {
  const { at } = app.network,
    coin = app.settings.GET_PAID_COIN,
    [seller] = await app.sql<{ handle: string }[]>`SELECT handle FROM people WHERE user_id = ${offer.owner}`,
    returned = backs.filter((b) => b.back_of === paid.id && b.outcome === 'paid' && isIn(b)),
    sent = transactionOf(app, paid.seen_tx),
    name = seller === undefined ? null : `@${seller.handle}`,
    lines: Line[] = [
      ['Seller', 'Vendedor', [offer.shop, name].filter((one) => one !== null).join(', ')],
      ['For', 'Por', offer.title],
      ...(offer.number === null ? [] : [['Invoice', 'Factura', `${offer.number}, ${offer.bill_to ?? ''}`] as const]),
      ['Paid', 'Pagado', `${day(paid.seen_at)} UTC`],
      ...(paid.how === 'card'
        ? [['By', 'Con', 'Card / Tarjeta'] as const]
        : [
            ['From', 'De', paid.from_wallet ?? ''] as const,
            ['To', 'A', paid.to_wallet ?? offer.to_wallet] as const,
            ['Network', 'Red', at.name] as const,
            ['Transaction', 'Transacción', paid.seen_tx ?? ''] as const,
          ]),
      ['Payment ID', 'N.º de pago', paid.id],
      ...(paid.hand_tx !== null && !isStray(paid) ? [['Note', 'Nota', 'Sent by transfer / Enviado por transferencia'] as const] : []),
      ...(isStray(paid) ? [['Note', 'Nota', 'Came besides the sale / Llegó además de la venta'] as const] : []),
      ...returned.map((b) => ['Refunded', 'Devuelto', `${toAmount(cameUnits(b))} ${coin}, ${day(b.seen_at)} UTC`] as const),
    ],
    kept = cameUnits(paid) - sumOf(returned.map(cameUnits)),
    foot = [
      ...(returned.length > 0 ? [`Kept by the seller / Quedó para el vendedor: ${toAmount(kept)} ${coin}`] : []),
      ...(sent?.url ? [`Check it / Verificalo: ${sent.url}`] : []),
      ...(at.chainId in TEST_NETWORKS
        ? ['Simulated funds. No real dollars moved. / Fondos simulados. No se movieron dólares reales.']
        : []),
    ];
  return {
    name: `receipt-${paid.id.slice(-6)}.pdf`,
    pdf: draw({ amount: `${toAmount(cameUnits(paid))} ${coin}`, lines, foot }).toString('base64'),
  };
}
type Line = readonly [english: string, spanish: string, value: string];
const day = (at: bigint | null): string => (at === null ? '' : iso(at).slice(0, 16).replace('T', ' '));

const WIDTH = 420,
  HEIGHT = 595,
  LEFT = 36,
  /** So many letters of this size fit beside the names. */
  FITS = 45;
/** The letters that every reader has are Latin. Whatever else somebody wrote stands as a question mark, and its payment number finds it. */
const plain = (words: string): string =>
  words
    .replaceAll('’', "'")
    .replaceAll(/[^\x20-\x7e\xa0-\xff]/g, '?')
    .replaceAll(/[\\()]/g, '\\$&');
const wrapped = (words: string): string[] => {
  const lines = [''];
  // An address has no spaces to break at.
  for (const word of words.split(' ').flatMap((w) => w.match(new RegExp(`.{1,${FITS}}`, 'gu')) ?? [''])) {
    const last = sure(lines.at(-1));
    if (last !== '' && last.length + 1 + word.length > FITS) lines.push(word);
    else lines[lines.length - 1] = last === '' ? word : `${last} ${word}`;
  }
  return lines;
};
/** One page with text on it. Not packed: packing gives other bytes on another machine. */
function draw({ amount, lines, foot }: { amount: string; lines: readonly Line[]; foot: readonly string[] }): Buffer {
  const page: string[] = [];
  let y = HEIGHT - 50;
  const put = (words: string, { x = LEFT, size = 8.5, bold = false, grey = false } = {}): void =>
    void page.push(`${grey ? 0.45 : 0} g BT /${bold ? 'B' : 'R'} ${size} Tf ${x} ${y} Td (${plain(words)}) Tj ET`);
  put('INTAFACED', { bold: true, size: 10 });
  y -= 34;
  put('Receipt / Comprobante', { size: 11 });
  y -= 30;
  put(amount, { bold: true, size: 24 });
  y -= 30;
  for (const [english, spanish, value] of lines) {
    put(`${english} / ${spanish}`, { grey: true });
    for (const line of wrapped(value)) {
      put(line, { x: LEFT + 110 });
      y -= 12;
    }
    y -= 6;
  }
  y -= 10;
  for (const line of foot.flatMap((one) => one.match(/.{1,80}(?:\s|$)|.{1,80}/gu) ?? [])) {
    put(line.trim(), { size: 7.5, grey: true });
    y -= 11;
  }
  const body = page.join('\n'),
    font = (name: string): string => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`,
    objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /R 4 0 R /B 5 0 R >> >> /Contents 6 0 R >>`,
      font('Helvetica'),
      font('Helvetica-Bold'),
      // Each letter is one byte.
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    ];
  let file = '%PDF-1.4\n';
  const table = objects.map((object, i) => {
    const at = String(file.length).padStart(10, '0');
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${at} 00000 n \n`;
  });
  const end = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}
