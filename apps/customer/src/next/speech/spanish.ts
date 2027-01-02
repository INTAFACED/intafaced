/** The same screens in Spanish, as it is spoken in Argentina. */
import { dayAsSaid } from '../../shared/time.ts';
import { inDollars } from './dollars.ts';
import { REFUSED, SENTENCES } from './sentences.ts';
import { filled, type Speech } from './speech.ts';

/** What the shop's service, its card checkout and its book file word themselves. */
export const SPOKEN: Readonly<Record<string, string>> = {
  // What the shop's service refuses with.
  'Open the drawer first. Cash goes back out of it.': 'Abrí la caja primero. El efectivo sale de ahí.',
  'By the book only {amount} lies in the drawer.': 'Según los registros solo hay {amount} en la caja.',
  'This sale isn’t paid yet, so there is nothing to give back.': 'Esta venta todavía no está pagada, así que no hay nada para devolver.',
  'This payment was reversed. There is nothing to give back.': 'Este pago se revirtió. No hay nada para devolver.',
  'This is less than a cent. Give it back in cash.': 'Es menos de un centavo. Devolvelo en efectivo.',
  'This sale can’t be given back here. Give the money back in cash.': 'Esta venta no se puede devolver acá. Devolvé el dinero en efectivo.',
  'This sale is older than seven days. It can’t be given back here.': 'Esta venta tiene más de siete días. No se puede devolver acá.',
  'This can’t be given back. Nothing has moved.': 'Esto no se puede devolver. No se movió nada.',
  'Nothing has come in since you last closed.': 'No entró nada desde tu último cierre.',
  'Not every cent is explained yet, so this day stays open.': 'Todavía no coincide cada centavo, así que este día sigue abierto.',
  'One file has at most 20,000 lines. Take single days.': 'Un archivo tiene como máximo 20.000 líneas. Guardá de a un día.',
  'Too many wrong PINs. Try again in {n} min.': 'Demasiados PIN incorrectos. Probá de nuevo en {n} min.',
  // Card checkout refusals at the till.
  'The card or the sale changed. Check both again before paying.': 'La tarjeta o la venta cambiaron. Revisá las dos antes de pagar.',
  'Your wallet card is frozen. Unfreeze it in Card before paying.':
    'La tarjeta de tu billetera está congelada. Descongelala en Tarjeta antes de pagar.',
  'Confirm this purchase again before paying.': 'Confirmá esta compra de nuevo antes de pagar.',
  'This card is over. Choose another way to pay.': 'Esta tarjeta ya terminó. Elegí otra forma de pagar.',
  'Finish the other request in your wallet first.': 'Terminá primero el otro pedido en tu billetera.',
  'This card checkout isn’t available.': 'Este cobro con tarjeta no está disponible.',
  'The account changed. Open the sale again.': 'Cambió la cuenta. Volvé a abrir la venta.',
  'Check this sale again. It hasn’t been confirmed.': 'Revisá esta venta de nuevo. Todavía no está confirmada.',
  'This price can’t be paid by card.': 'Este importe no se puede pagar con tarjeta.',
  // The book as a file.
  Date: 'Fecha',
  'Time ({zone})': 'Hora ({zone})',
  Number: 'Número',
  What: 'Tipo',
  Note: 'Nota',
  Cashier: 'Cajero',
  'Gross, {money}': 'Bruto, {money}',
  'Fee, {money}': 'Costo, {money}',
  'Given back, {money}': 'Devuelto, {money}',
  'New guests, {money}': 'Clientes nuevos, {money}',
  'Net, {money}': 'Neto, {money}',
  'Cash in the drawer, {money}': 'Efectivo en la caja, {money}',
  'In the wallet on': 'Fecha en tu billetera',
  'In the wallet at': 'Hora en tu billetera',
  'Given back from': 'Devuelto de',
  'Closed day': 'Día cerrado',
  'Refund asked by': 'Reembolso pedido por',
  'Cash missing': 'Faltante de efectivo',
  'Cash too much': 'Sobrante de efectivo',
  'New guest': 'Cliente nuevo',
  'Cash sale': 'Venta en efectivo',
  'still open': 'sigue abierto',
  Total: 'Total',
  'Only what this shop’s till sold since the shop was opened. Links and earlier sales are not in this file.':
    'Solo lo que vendió la caja de este negocio desde que lo abriste. Los enlaces y ventas anteriores no están en este archivo.',
};

const ALL = Object.assign({}, ...Object.values(SENTENCES)) as Readonly<Record<string, string>>,
  HEARD: Readonly<Record<string, string>> = { ...ALL, ...SPOKEN },
  GAPPED = Object.keys({ ...SENTENCES.shop, ...SPOKEN })
    .filter((english) => english.includes('{'))
    .map((english) => ({
      english,
      names: [...english.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!),
      test: new RegExp(`^${english.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(.+)')}$`, 'u'),
    })),
  WHY: Readonly<Record<string, readonly [string, string] | undefined>> = REFUSED;

function heardWords(words: string): string | undefined {
  const same = HEARD[words];
  if (same !== undefined) return same;
  for (const { english, names, test } of GAPPED) {
    const [, ...by] = test.exec(words) ?? [];
    if (by.length) return filled(HEARD[english]!, Object.fromEntries(names.map((name, i) => [name, inDollars(by[i]!)])));
  }
  return undefined;
}

export const SPANISH: Speech = {
  lang: 'es',
  // What only the shop in rupiah says stays English here: the whole app's Spanish says it (`app/spanish/`).
  say: (words, ...[by]) => filled(ALL[words] ?? words, by),
  money: inDollars,
  rupiah: (shown) => shown,
  date(shown, at, weekday = false) {
    // A time of today is written the same way, and so is a day that nobody knows.
    if (!/[a-z]/i.test(shown)) return shown;
    // The English beside it is read where the device is (`base/locale.ts`), so this is the same day.
    return dayAsSaid(
      at,
      'es-AR',
      {
        ...(weekday ? { weekday: 'short' } : {}),
        ...(/\d{4}$/.test(shown) ? { year: 'numeric' } : {}),
      },
      'device',
    );
  },
  // What nobody has translated yet says nothing that could be untrue, and names its code for whoever is asked for help.
  no: (code) =>
    (code && WHY[code]?.[1]) || filled(ALL['We can’t confirm that. Check here before you try again. ({code})']!, { code: code ?? '–' }),
  heard: (words, otherwise) => heardWords(words) ?? (otherwise && ALL[otherwise]) ?? words,
};
