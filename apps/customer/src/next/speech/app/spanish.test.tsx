// @vitest-environment happy-dom
/** The whole app in Spanish: what is said at a button that moves money, that no figure is touched, and that an element keeps its place. */
import { act, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cover, openVeil } from '../../base/veil.ts';
import { leaveTitle } from '../../base/leave-words.ts';
import { impactLine } from '../../base/draft-impact-words.ts';
import { elsewhereSays } from '../../base/elsewhere.ts';
import { NAMES } from '../../live/markets/words.ts';
import { roomWords } from '../../live/orders/words.ts';
import type { FollowDrawnRow } from '../../plug/follow.ts';
import type { DraftImpact } from '../../plug.ts';
import { allDrawnWords } from '../../ui/follow/words.ts';
import { WHY } from '../../ui/desk/boxes/why.ts';
import { TELLS as PAYOUTS } from '../../ui/rooms/payouts/words.ts';
import { HEARD, REFUSED, SENTENCES } from '../sentences.ts';
import { childrenSaid, propsSaid, saidBy } from './says.ts';

vi.mock('react/jsx-dev-runtime', async (real) => {
  const { Fragment, jsxDEV } = await real<{ Fragment: symbol; jsxDEV(...all: unknown[]): unknown }>();
  const { ALL } = await import('./spanish/all.ts'),
    says = await import('./says.ts'),
    said = says.saidBy(ALL);
  return {
    Fragment,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...more: unknown[]) =>
      jsxDEV(type, says.propsSaid(type, props, said, Fragment), ...more),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const files = import.meta.glob<{ default: Readonly<Record<string, string>> }>(
  ['./spanish/*.ts', '!./spanish/{index,all,said,ahead,typed,order,pays}.ts'],
  {
    eager: true,
  },
);
const { ALL } = await import('./spanish/all.ts');
const said = saidBy(ALL),
  withMarkets = saidBy(ALL, Object.values(NAMES));
const rows = Object.entries(files).flatMap(([file, { default: list }]) => Object.entries(list).map(([en, es]) => ({ file, en, es })));
const gaps = (text: string): string =>
  [...text.matchAll(/\{\w+\}/g)]
    .map(([one]) => one)
    .sort()
    .join(' ');
const figures = (text: string): string => (text.match(/\d[\d.,:]*\d|\d/g) ?? []).sort().join(' ');

it('every file is on the list, and a text that stands in two of them says the same in both', () => {
  expect(rows.filter(({ en, es }) => ALL[en] !== es)).toEqual([]);
  expect(rows.length).toBeGreaterThan(400);
});
it('every gap and every figure of a sentence is in its Spanish', () => {
  expect(rows.filter(({ en, es }) => gaps(en) !== gaps(es) || figures(en) !== figures(es))).toEqual([]);
  expect(rows.filter(({ en }) => new Set(en.match(/\{\w+\}/g)).size !== (en.match(/\{\w+\}/g)?.length ?? 0))).toEqual([]);
});
// Catches: a button that says Buy in one language and Sell in the other.
it('no text that moves money says the opposite, and none is called like a coin', () => {
  /** Each word in English, and the one that has to stand in its Spanish, and only there. */
  const sides: readonly (readonly [RegExp, RegExp])[] = [
      [/\b(buy|buys|buying|bought|buyers?|purchases?)\b/i, /\b(re)?compr(?!ob|ueb|uéb|end|omet)/i],
      [/\b(sells?|selling|sold|sellers?|sales?)\b/i, /\b(v[eéi]nd(?!r)|ventas?\b)/i],
    ],
    moves: readonly (readonly [RegExp, RegExp])[] = [
      [/\bwithdr[ae]w/i, /\bret[ií]r/i],
      [/\bdeposit/i, /\bdep[oó]sit/i],
      [/\bliquidat/i, /\bliquid/i],
    ],
    time =
      /\b(too|how|so|as|no|any|a|that|this|not|very) (long|short)\b|\blong(er)? (ago|as|enough)\b|\bshorter\b|\bthem short\b|\bshort pages\b|\bended short\b|\bcut short\b|\bshort of\b|\bshort word\b|^You’re\s+short for the bills\b|^Money outside trading is\s+short for your bills\b|\bis still short \(|\bbill falls short\b|\bmore bills fall short$|^ short for  bills,|\blong text\b|\b(bills are|money is)\s+short$|\bshort (for ,|in free )|\bbeen\s+short\b|\bis \$\s*short\b|^\s*short$|^— |\b(is|are)\s+short( together|[.,]| —)/i,
    /** In an order book a bid buys and an ask sells. Everywhere else somebody asks for something. */
    book =
      /^(?:[▲▼] |\{n\} )?(Bid|Ask)s?( \{(?!name|length)|, average|$)|\bbids?\b.*\basks?\b|^((Hold to |Confirm )?Move the|Move|Move \{n\}|No) \{coin\} (coin )?(bid|ask)s? |\b(bid|ask)s stay where they are$/i,
    wrong = rows.filter(({ en: whole, es: said }) => {
      if (book.test(whole))
        return ([/\bbids?\b/i, /\basks?\b/i] as const).some(
          (side, i) => side.test(whole) !== [/\bcompras?\b/i, /\bventas?\b/i][i]!.test(said),
        );
      // What is filled in says itself, a link names its page, and what somebody may type into Search is typed in English.
      const [en, es] = [whole, said].map((text) => text.replace(/\{\w+\}|“[^”]*”|«[^»]*»|`[^`]*`|\]\([\w-]+\)/g, '')) as [string, string],
        /** An order that is named in quotation marks is said there, and says the same. */
        [named, called] = [whole, said].map((text) => (text.match(/(?<=“)[^”]*(?=”)|(?<=«)[^»]*(?=»)/g) ?? []).join()) as [string, string];
      return (
        (said.includes('«') && sides.some(([here, there]) => here.test(named) !== there.test(called))) ||
        sides.some(([here, there]) => here.test(en) !== there.test(es)) ||
        moves.some(([here, there]) => here.test(en) && !there.test(es)) ||
        (!time.test(en) &&
          ['long', 'short'].some(
            (side) => new RegExp(`\\b${side}(s|ing|ed)?\\b`, 'i').test(en) !== new RegExp(`\\b${side}s?\\b`, 'i').test(es),
          ))
      );
    });
  expect(wrong.map(({ en, es }) => `${en} → ${es}`)).toEqual([]);
  expect(rows.filter(({ en }) => /^[A-Z0-9]{2,10}$/.test(en) && !/^(TP|SL|TWAP|OK|PNL|ROE|OI|AM|PM)$/.test(en))).toEqual([]);
});

// Catches: "Sale" (it leaves) on a page of the shop, read as the English "Sale" and said once more as "Venta".
it('what the dollar shop says in Spanish is never translated a second time', () => {
  const shop = [
      ...Object.values(SENTENCES).flatMap((place) => Object.values<string>(place)),
      ...Object.values<string>(HEARD),
      ...Object.values(REFUSED).map(([, es]) => es),
    ],
    twice = shop
      .flatMap((es) => ['US$\u00a0471,00', '@ana', 'Corner', '5 ene'].map((by) => es.replace(/\{\w+\}/g, by)))
      .filter((es) => said(es) !== es);
  expect(twice).toEqual([]);
  expect(shop.length).toBeGreaterThan(900);
});

// Catches: "Tu Petróleo stop loss de US ya no está", and the first order of somebody new with its stop in English.
it('two names side by side are cut where the second one begins', () => {
  for (const [en, es] of [
    ['Your US Oil stop loss is gone', 'Tu stop loss de Petróleo de EE. UU. ya no está'],
    ['BTC stop loss', 'Stop loss de BTC'],
    ['Stop loss 46,277. It closes the trade by itself there.', 'Stop loss 46,277. Ahí la operación se cierra sola.'],
    ['Your wallet can’t be read right now', 'Ahora no se puede leer tu billetera'],
    ['Strategy', 'Strategy'],
    ['2 stop losses', '2 stop losses'],
  ])
    expect(withMarkets(en!)).toBe(es);
});
// Catches: a rule for the number of stops that also met what stops a thief, and a line of Search that stays English once a trade is open.
it('what stops somebody else, and what Search offers with a trade open, have their Spanish', () => {
  for (const [en, es] of [
    ['Your passkey blocks it', 'Tu llave de acceso lo bloquea'],
    ['Your authenticator blocks the rest', 'Tu autenticador bloquea el resto'],
    ['how far to liquidation', 'cuánto falta para la liquidación'],
    ['what did i pay in fees', 'cuánto pagué en comisiones'],
    ['close half of btc', 'cerrar la mitad de btc'],
    ['sell half of my bitcoin', 'vender la mitad de mi bitcoin'],
    ['send 20 to mara', 'enviar 20 a mara'],
  ])
    expect(withMarkets(en!)).toBe(es);
});
// Catches: "Mantén pulsado para pedir $500" on the button that borrows and on the one that asks a friend, and "invertir" (to invest) on the one that reverses.
it('no two buttons that move money read the same, and none that reverses says it invests', () => {
  const bare = (text: string): string => text.replace(/\{\w+\}/g, '{}'),
    said = new Map<string, Set<string>>();
  for (const { en, es } of rows) if (/^(?:Hold to|Confirm) /.test(en)) said.set(bare(es), (said.get(bare(es)) ?? new Set()).add(bare(en)));
  expect([...said].filter(([, en]) => en.size > 1).map(([es, en]) => [es, ...en])).toEqual([
    ['Mantén pulsado para tomarla', 'Hold to take it over', 'Hold to take over'],
  ]);
  expect(rows.filter(({ en, es }) => /\b(?:revers|turn\b.*\baround)/i.test(en) && /\binv(?:ert|iert)/i.test(es))).toEqual([]);
});

const some = saidBy({
  Fee: 'Comisión',
  'Stop loss': 'Stop loss de aquí',
  Buy: 'Comprar',
  Long: 'Long',
  'Buy {coin}': 'Comprar {coin}',
  'Hold to buy {size} {coin} for {money}': 'Mantén pulsado para comprar {size} {coin} por {money}',
  'Closes {size} of {coin}.': 'Cierra {size} de {coin}.',
  'Your stop is at {price}.': 'Tu stop está en {price}.',
  'Sent to {name}': 'Enviado a {name}',
  '{n} trades': '{n} operaciones',
  'We sent {a} a code': 'Enviamos un código a {a}',
  '{a} before {b}': '{b} después de {a}',
});
it('says a sentence whole with every figure as it stands, and what it doesn’t know stays English, whole', () => {
  expect(some('Hold to buy 0.1005 BTC for $6,030.00')).toBe('Mantén pulsado para comprar 0.1005 BTC por $6,030.00');
  expect(some('Buy Bitcoin')).toBe('Comprar Bitcoin');
  expect(some('Buy back later than that')).toBe('Buy back later than that');
  expect(some('Your stop is at the last price.')).toBe('Your stop is at the last price.');
  expect(some('Sent to Ana de la Cruz')).toBe('Enviado a Ana de la Cruz');
  expect(some(' fee ')).toBe(' comisión ');
  expect(some('Fee · 1.000 · Long')).toBe('Comisión · 1.000 · Long');
  expect(some('Closes 2 of SOL. Your stop is at 61,000.5.')).toBe('Cierra 2 de SOL. Tu stop está en 61,000.5.');
  expect(some('Closes 2 of SOL. Nobody knows this one.')).toBe('Closes 2 of SOL. Nobody knows this one.');
  expect(some('1,000.50')).toBe('1,000.50');
});
// Catches: one refund that Home writes as "Reembolso de $7.25" and the till as "devolución de US$ 7,25".
it('writes a refund on Home with the word and the amount of the till', () => {
  expect(said('Refund of $1,507.25 not sent yet')).toBe('Reembolso de US$\u00a01.507,25 sin enviar');
  expect(said('Made asks to give $40.50 back')).toBe('Made pide devolver US$\u00a040,50');
  expect(said('Made asks to give Rp 40,500 back')).toBe('Made pide devolver Rp 40,500');
  // No other amount of the app is touched: two ways in one sentence could be read a thousand times too large.
  expect(said('$14.95 left your wallet, $0.29 of it for us. $5.00 came back.')).toMatch(/^\$14\.95 .*\$0\.29 .*\$5\.00/);
  expect(rows.filter(({ en }) => en.includes('{refund}')).map(({ en }) => en)).toEqual([
    '{name} asks to give {refund} back',
    'Refund of {refund} not sent yet',
  ]);
  const ofTill = [...Object.values(SENTENCES).flatMap((group) => Object.values(group)), ...Object.values(HEARD)],
    ofApp = ['Refund of {refund} not sent yet', '{name} asks for a refund', 'A refund waits for an answer', '{amount} going back'];
  for (const words of [...ofTill, ...ofApp.map((one) => ALL[one] ?? 'devolución')]) expect(words).not.toMatch(/devoluci/i);
});
// Catches: a screen nobody has translated yet, half in Spanish, with a word of the sentence taken for the name of a coin.
it('nothing that is filled in is a word of the sentence, and two words are no sentence', () => {
  const strict = saidBy(
    {
      '{coin} order': 'orden de {coin}',
      '{coin} waits.': '{coin} espera.',
      '{n} bid {a}.': '{n} compra {a}.',
      'Open {name}': 'Abrir {name}',
      'Last {when}': 'Último {when}',
      'Me{badge}': 'Yo{badge}',
      day: 'día',
      'Strategy review of it, here': '',
      'a strategy, a week': '',
    },
    ['Strategy'],
  );
  expect(['BTC order', 'Strategy order', 'Open Will', 'Last 24h', 'Me2'].map(strict)).toEqual([
    'orden de BTC',
    'orden de Strategy',
    'Abrir Will',
    'Último 24h',
    'Yo2',
  ]);
  const ours = ['It waits.', '1 bid 47,000. They waits.', 'Review order', 'Open it here', 'Last week', 'Last day', 'Meta'];
  expect(ours.map(strict)).toEqual(ours);
});
// Catches: "Stop loss, from now, at 47,037" read as an hour of the day.
it('a price is never said as a time', () => {
  const at = saidBy({ 'Read at {clock}': 'Leído a las {clock}', 'Read at {price}': 'Leído a {price}' });
  expect(['Read at 14:05', 'Read at 47,037', 'Read at 1×'].map(at)).toEqual(['Leído a las 14:05', 'Leído a 47,037', 'Leído a 1×']);
});
// Catches: "used 14 min ago" said as "hace usado 14 min", with "used 14" taken for the minutes (#23381).
it('only a figure is counted in minutes or hours', () => {
  expect(
    [
      ...['used 14 min ago', 'used 3 h ago', 'used 5 d ago', 'used 14 min ago, Spain'],
      ...['came in 14 min ago', 'came in 1 h ago', '14 min ago', 'in 2 h 5 min'],
    ].map(said),
  ).toEqual([
    ...['usado hace 14 min', 'usado hace 3 h', 'usado hace 5 d', 'usado hace 14 min, Spain'],
    ...['entró hace 14 min', 'entró hace 1 h', 'hace 14 min', 'en 2 h 5 min'],
  ]);
});
// Catches: "Esperas más cortas: minutes here, days with real money.", with the bold words before "minutes" refused as no figure (#23511).
it('bold words before minutes leave the sentence whole', () => {
  const bold = { b: 'Shorter waiting periods:' };
  expect(childrenSaid([bold, ' minutes here, days with real money.'], said)).toEqual([bold, ' aquí minutos, con dinero real días.']);
});
// Catches: "Compra repartida de HYPE quedan · 8.29", where the word stood before the dot instead of before the amount (#23566).
it('what is left of an order spread over time keeps its word beside its amount, whatever stands before it', () => {
  for (const [en, es] of [
    ['Buy HYPE spread', 'Compra repartida de HYPE'],
    ['Sell HYPE spread · Paused', 'Venta repartida de HYPE · En pausa'],
    ['Buy HYPE spread · Market paused', 'Compra repartida de HYPE · Mercado en pausa'],
    ['Last read · Buy HYPE spread', 'Última lectura · Compra repartida de HYPE'],
  ] as const)
    expect(said(`${en} · 8.29 left · 4.79 of 13.08 filled`)).toMatch(
      new RegExp(`^${es} · quedan 8\\.29 · 4\\.79 de 13\\.08 ejecutad[oa]s$`),
    );
});
// Catches: a button that cancels orders in English on a Spanish page (#23565).
it('every way to walk away is said on its button', () => {
  for (const stops of [0, 1, 2])
    for (const orders of [0, 1, 3]) {
      const title = leaveTitle({ stops: Array(stops).fill({ market: 'TEST', stop: '1' }), orders: Array(orders).fill('TEST') }),
        button = said(`Hold to ${title[0]!.toLowerCase()}${title.slice(1)}`);
      expect(button).toMatch(/^Mantén pulsado para (?:poner|cancelar|comprobar) /);
      expect(figures(button)).toBe(figures(title));
    }
});
// Catches: money that "reaches your wallet on Base" said as if Base were a day.
it('a network is never said as a day', () => {
  const on = saidBy({ 'It comes on {day}': 'Llega el {day}', 'It comes on {name}': 'Llega en {name}', Friday: 'viernes' });
  expect(['It comes on 3 Jan', 'It comes on Friday', 'It comes on Base Sepolia'].map(on)).toEqual([
    'Llega el 3 ene',
    'Llega el viernes',
    'Llega en Base Sepolia',
  ]);
});
// Catches: "Llegan Sacar 100 USDC de trading. 99 USDC", one sentence said in the middle of the other, and "El stop loss el BTC cubre 0.4 de 1".
it('what is filled in never reaches into the sentence or the label beside it', () => {
  const near = saidBy({
    '{many} arrives.': 'Llegan {many}.',
    'Take {many} out.': 'Sacar {many}.',
    '{many} fee': 'comisión de {many}',
    'It fell on {day}': 'Cayó el {day}',
    'Lost {cash} since {clock}.': 'Perdiste {cash} desde las {clock}.',
    'BTC covers {a} of {b}.': 'BTC cubre {a} de {b}.',
    'Not sent: {many}': 'Sin enviar: {many}',
    'Pay {name}': 'Pagar a {name}',
  });
  expect(
    [
      'Take 100 USDC out. 99 USDC arrives.',
      'Not sent: 99 USDC · 1 USDC fee',
      'Lost $4 since 08:00.',
      'Pay the former @ana, and nothing else',
      'It fell on BTC covers 0.4 of 1. 50% lower',
    ].map(near),
  ).toEqual([
    'Sacar 100 USDC. Llegan 99 USDC.',
    'Sin enviar: 99 USDC · comisión de 1 USDC',
    'Perdiste $4 desde las 08:00.',
    'Pay the former @ana, and nothing else',
    'It fell on BTC covers 0.4 of 1. 50% lower',
  ]);
});
it('what follows a colon may be several sentences, and the permission before the first trade is one of them', () => {
  const asked =
    'Two things to allow, only this once. First, this browser may send your orders. It can never withdraw. Then our fee: INTAFACED takes up to 0.025% of an order or 0.1% when you sell a coin you own. The exchange’s own fee comes on top. We can’t take more unless you agree again.';
  for (const text of [asked, `${asked} Your wallet asks you about each.`]) {
    const it = said(text);
    expect(it).toMatch(/^Dos cosas que permitir/);
    expect(it).toContain('0.025%');
    expect(it).not.toMatch(/\b(?:the|takes|each|wallet|unless)\b/);
  }
});
// Catches: a Spanish review with one English sentence, "Other trades and bills can’t be checked right now: your safe money and bills aren’t loaded yet."
it('says why the other trades and bills can’t be checked, whatever wasn’t read', () => {
  const notice = (...unknownReasons: string[]): string =>
    impactLine(
      {
        status: 'unknown',
        unknownReasons,
        withdrawableBefore: null,
        withdrawableAfter: null,
        tradesInDanger: [],
        billsInDanger: [],
        smallestCut: { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false },
      },
      { base: 'BTC', hasContext: true },
    )!.sentence;
  expect(notice('Cash reserve is unreadable.')).toBe(
    'Other trades and bills can’t be checked right now: your safe money and bills aren’t loaded yet.',
  );
  expect(said(notice())).toBe('Ahora no se pueden comprobar las otras operaciones ni las facturas.');
  // One for each answer of `plainUnknownReason`, in the engine's own words where it has them.
  const why = {
    'Portfolio margin is not supported.': 'aquí aún no se pueden comprobar las cuentas con margen de cartera',
    'Conditional entry has no trigger price.': 'las órdenes condicionales solo usan margen cuando se alcanza su precio de activación',
    'Margin mode is unread for this market.': 'el modo de margen de este mercado aún no está cargado',
    'Open orders could not be read.': 'tus órdenes abiertas aún no están cargadas',
    'Required cash or funding figures are unknown for one or more bills.': 'las tasas de funding aún no están cargadas',
    'Cash reserve is unreadable.': 'tu dinero a salvo y tus facturas aún no están cargados',
    'Trading withdrawable cash is unreadable.': 'tu dinero disponible aún no está cargado del todo',
    'Order book side is empty.': 'el libro de órdenes aún no está cargado',
    'Maintenance margin tiers unknown for BTC-PERP.': 'las reglas de margen del exchange aún no están cargadas',
    'Mark price unknown for BTC-PERP.': 'los precios en vivo aún no están cargados del todo',
    'Bill "Rent" has an unreadable due date.': 'no se puede leer una de tus facturas guardadas',
    'Position size for BTC-PERP is unreadable.': 'algunas cifras de la cuenta aún no están cargadas',
  };
  expect(Object.keys(why).map((raw) => said(notice(raw)))).toEqual(
    Object.values(why).map((es) => `Otras operaciones y facturas no se pueden comprobar ahora: ${es}.`),
  );
});

// Catches: what lies in their other wallets said in English in the middle of a Spanish page.
it('says in Spanish what of the total lies in a wallet that isn’t open', () => {
  const address = '0x1234567890abcdef1234567890abcdef12345678';
  for (const ours of [true, false])
    for (const [wallet, trading, more] of [
      ['50', '100', {}],
      ['50', '0', { onItsWay: '4' }],
      ['0', '100', {}],
      [null, null, {}],
      [null, '100', {}],
      ['50', null, {}],
      [null, null, { copy: true as const }],
    ] as const)
      for (const one of elsewhereSays({ address, ours, wallet, trading, ...more }, (amount) => `$${amount}.00`).split('. '))
        expect(said(one), one).not.toMatch(/\b(?:your|of it|counted|wallet|read)\b/i);
  expect(said('“Came in” has the $50.00 that lay in your INTAFACED wallet when its first month began.')).toBe(
    '«Entró» incluye los $50.00 que había en tu billetera INTAFACED cuando empezó su primer mes.',
  );
  for (const words of [
    'Your wallet 0x1234…5678 on Base Sepolia couldn’t be read',
    'The trading account of your INTAFACED wallet couldn’t be read',
  ])
    expect(said(words), words).toMatch(/^No se pudo leer/);
});

// Catches: the most that a network fee can be, said as "Sube a", which is a fee that rises to it.
it('says the most an amount can be as that', () => {
  expect(said('Up to 0.000069 ETH')).toBe('Hasta 0.000069 ETH');
  // As the review writes it, in four pieces.
  expect(childrenSaid(['Up to ', '0.000069', ' ', 'ETH'], said).join('')).toBe('Hasta 0.000069 ETH');
});
// Catches: the warning about friends in English on a Spanish page, because the sentences stand joined there.
it('says what friends can do whole, however the sentences are joined', () => {
  const two = 'Any two of them can take over the account unless you stop them within 3 days. With five friends, it takes three.';
  for (const words of [
    `${two} Add them under Friends.`,
    `Key lost: 2 of 4 must sign. Key stolen: 3 of 4, so one can be unavailable. ${two}`,
    `Key lost: 2 of 3 must sign. Key stolen: all 3. ${two}`,
    'At least three, five recommended. Key lost: 3 of 5 must sign. Key stolen: 4 of 5, so one can be unavailable.',
    'Withdrawals with your everyday wallet show that you are active for 6 hours 5 minutes after you last used your main key. Then only the main key does.',
  ])
    expect(said(words), words).not.toMatch(/\b(the|them|hours|Key|With|friends|must|stolen)\b/);
});
it('a part of everything keeps the space before the next word', () => {
  expect(['Close half of everything', 'Close 30% of all positions', 'Closed 0.1 BTC at 48,000.'].map(said)).toEqual([
    'Cerrar la mitad de todo',
    'Cerrar el 30% de todas las posiciones',
    'Cerrados 0.1 BTC a 48,000.',
  ]);
});
it('the label of a level outside the picture says the same as inside it', () => {
  expect(['↓ Buy 0.0075', '↑ Sell above 1.5', '↓ Liquidation', '↑ 3 more', '↑ Popcat'].map(said)).toEqual([
    '↓ Comprar 0.0075',
    '↑ Vender por encima de 1.5',
    '↓ Liquidación',
    '↑ 3 más',
    '↑ Popcat',
  ]);
});
it('a day keeps its figures', () => {
  expect(['2 Jan', 'Fri 2 Jan, 14:05', '1 Dec, 00:00 UTC', '2 January 2027', 'Mon', 'March'].map(some)).toEqual([
    '2 ene',
    'vie 2 ene, 14:05',
    '1 dic, 00:00 UTC',
    '2 de enero de 2027',
    'lun',
    'marzo',
  ]);
});
it('words around an element are one sentence, and the element keeps its place', () => {
  const b = { b: 1 },
    c = { c: 1 };
  expect(childrenSaid(['We sent ', b, ' a code'], some)).toEqual(['Enviamos un código a ', b, null]);
  expect(childrenSaid([b, ' before ', c], some)).toEqual(['', c, ' después de ', b, '']);
  expect(childrenSaid(['Buy ', null, 'SOL', b, 'Unknown words'], some)).toEqual(['Comprar SOL', null, null, b, 'Unknown words']);
  const props = { value: 'Fee', className: 'Fee', title: 'Fee' };
  expect(propsSaid('input', props, some, null)).toEqual({ value: 'Fee', className: 'Fee', title: 'Comisión' });
  expect(propsSaid('p', { translate: 'no', children: 'Fee' }, some, null)).toEqual({ translate: 'no', children: 'Fee' });
});

const root = document.createElement('div');
document.body.append(root);
const page = createRoot(root);
afterEach(() => act(async () => page.render(null)));
const Wraps = ({ children }: { children: React.ReactNode }): JSX.Element => <button aria-label="Back">{children}</button>;
it('a page says it, through a component too, and a field keeps the hand while the words beside it change', async () => {
  let turn = (): void => undefined;
  const Page = (): JSX.Element => {
    const [email, set] = useState('ana@x.test');
    turn = () => set('leo@x.test');
    return (
      <form>
        <Wraps>Resend code in {5} s</Wraps>
        <p>
          We sent a code to <b>{email}</b>.<input defaultValue="Back" />
        </p>
      </form>
    );
  };
  await act(async () => page.render(<Page />));
  const field = root.querySelector('input')!;
  expect(root.querySelector('button')!.outerHTML).toBe('<button aria-label="Atrás" data-en="Back">Reenviar código en 5 s</button>');
  field.focus();
  await act(async () => turn());
  expect(root.querySelector('b')!.textContent).toBe('leo@x.test');
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Back');
});
// Catches: English rows in a shared trade for whoever reads Spanish (#23782).
it('says the rows of a shared trade in Spanish', () => {
  expect(
    ['Shared entry', 'Their stop loss, −6.2%', 'Their take profit, +9.8%', 'Their stop loss', 'Their take profit'].map((x) => said(x)),
  ).toEqual(['Entrada compartida', 'Su stop loss, −6.2%', 'Su take profit, +9.8%', 'Su stop loss', 'Su take profit']);
});
// Catches: the sentence under "You can spend now" half in English, as soon as its hour is tomorrow or a day with a date.
it('says what a limit holds back, until when and why, whatever day that is', () => {
  const all = 'Total: $1,879.45. ',
    why = ' A signed payment counts until its signature runs out, and 24 hours more.';
  expect(
    [
      'At most $1,000.00 can leave in 24 hours, so $879.45 has to wait.',
      '$879.45 on hold until 14:05 (24-hour limit).',
      '$879.45 on hold until tomorrow 14:05 (24-hour limit).',
      `$879.45 on hold (24-hour limit). $120.55 of it can go from 4 Jan, 00:27.${why}`,
    ].map((words) => said(`Total $1,879.45. ${words}`)),
  ).toEqual([
    `${all}Pueden salir como máximo $1,000.00 en 24 horas, así que $879.45 tienen que esperar.`,
    `${all}$879.45 retenidos hasta las 14:05 (límite de 24 horas).`,
    `${all}$879.45 retenidos hasta mañana a las 14:05 (límite de 24 horas).`,
    `${all}$879.45 retenidos (límite de 24 horas). De ahí pueden salir $120.55 desde el 4 ene, 00:27. Un pago firmado cuenta hasta que vence su firma, y 24 horas más.`,
  ]);
  expect(
    said(
      'Total $1,099.00. INTAFACED starts everybody with a limit of $1,000.00 in 24 hours, so $99.00 has to wait. You can raise it under “What can leave”.',
    ),
  ).toBe(
    'Total: $1,099.00. INTAFACED empieza para todos con un límite de $1,000.00 en 24 horas, así que $99.00 tienen que esperar. Puedes subirlo en «Lo que puede salir».',
  );
  expect(
    said(
      'Asked once: this browser may send your orders, for a fee of up to 0.1% each. It can’t take your money out. Your wallet asks you twice.',
    ),
  ).toBe(
    'Se pregunta una vez: este navegador puede enviar tus órdenes, por una comisión de hasta 0.1% cada una. No puede sacar tu dinero. Tu billetera te pregunta dos veces.',
  );
  expect(said('A futures trade on the price of S&P 500. You don’t get the shares in it.')).toBe(
    'Una operación de futuros sobre el precio de S&P 500. No recibes las acciones que contiene.',
  );
  // Catches: "Pueden salir Hay $1,879.45 en total. …": "{got} from {from}" took three sentences for what somebody got.
  expect(said('Total $5.00. $4.00 on hold (24-hour limit). $1.00 of it can go from 14:05. All of it is in your wallet')).toBe(
    'Total: $5.00. $4.00 retenidos (límite de 24 horas). De ahí pueden salir $1.00 desde las 14:05. Todo está en tu billetera',
  );
  expect(said('$3.30 of it can go from 14:05. By 4 Jan, 16:54 it is $186.56.')).toBe(
    'De ahí pueden salir $3.30 desde las 14:05. Para el 4 ene, 16:54 son $186.56.',
  );
  expect(said('Your limit lets nothing more go now. It lets $700.00 from 14:05.')).toBe(
    'Tu límite no deja salir nada más ahora. Deja salir $700.00 desde las 14:05.',
  );
  expect(said(`Your limit lets $300.00 go now, and $700.00 more from 4 Jan, 00:27.${why}`)).toBe(
    'Tu límite deja salir $300.00 ahora, y $700.00 más desde el 4 ene, 00:27. Un pago firmado cuenta hasta que vence su firma, y 24 horas más.',
  );
});
it('offers the higher limit, and says from when it counts', () => {
  expect(said('If a device or an address of yours was removed shortly before or after, it counts a day later.')).toBe(
    'Si poco antes o después se quitó un dispositivo o una dirección tuya, vale un día más tarde.',
  );
  expect(['05:08', 'tomorrow at 05:08', '4 Jan at 05:08'].map((when) => said(`$5,000 a day from ${when}.`))).toEqual([
    '$5,000 al día desde las 05:08.',
    '$5,000 al día desde mañana a las 05:08.',
    '$5,000 al día desde el 4 ene a las 05:08.',
  ]);
  expect(said('$5,000, the most, from 4 Jan')).toBe('$5,000, lo máximo, desde el 4 ene');
  expect(said('Your limit lets $1,000.00 go now. You can raise it to $5,000. That counts 24 hours after you ask.')).toBe(
    'Tu límite deja salir $1,000.00 ahora. Puedes subirlo a $5,000. Vale 24 horas después de que lo pidas.',
  );
  expect(said('Your $5,000 a day counts from tomorrow 14:05.')).toBe('Tu límite de $5,000 al día vale desde mañana a las 14:05.');
  expect(said('Raise to $5,000 a day')).toBe('Subir a $5,000 al día');
  expect(
    said(
      'Your limit lets $400.00 go now. $600.00 of your limit is held for a payment that wasn’t sent. Leave that payment in Pay to free it sooner, or wait until shortly after 14:05 today.',
    ),
  ).toBe(
    'Tu límite deja salir $400.00 ahora. $600.00 de tu límite están reservados para un pago que no se envió. Deja ese pago en Pagar para liberarlo antes, o espera hasta las 14:05 de hoy y un poco más.',
  );
  const counts = (when: string) =>
    said(
      `Nothing was sent, and this one never goes out. Its amount counts in your limit until you leave it, or until shortly after ${when}. Leave it, then make a new payment.`,
    );
  expect([counts('14:05'), counts('Sun 3 Jan')].map((words) => /o (hasta .+?)\. Déjalo/.exec(words)?.[1])).toEqual([
    'hasta las 14:05 y un poco más',
    'hasta el dom 3 ene y un poco más',
  ]);
  expect(
    said(
      'If you ask now, it counts from tomorrow at 14:05. We tell you at once on every device and address you switched on, and one press stops it.',
    ),
  ).toBe(
    'Si lo pides ahora, vale desde mañana a las 14:05. Te avisamos al instante en cada dispositivo y dirección que activaste, y lo detienes con un toque.',
  );
});
it('leaves what it has said already, so that nothing is said twice', () => {
  // Written past React, a Spanish word may look like an English one.
  const two = saidBy({ Now: 'Once', Once: 'Una vez' });
  two('Now');
  expect(two.late('Once')).toBe('Once');
  expect(said('Sign in')).toBe('Iniciar sesión');
});

// Catches: the shop "Late Opening" as "Tarde Abriendo", in every longer line that names it, such as "Late Opening, until 4 Jan" (#22907).
it('a name that somebody typed stays as it was typed, by itself and in a sentence', async () => {
  const names = await import('../../../shared/typed-names.ts'),
    own = saidBy(ALL);
  names.onTyped(own.keep);
  const row = { kind: 'card', name: 'Late Opening', reference: 'Opening', stage: 'paid' };
  names.noteTyped('/api/bank/trpc/spending.list', { rows: [row], more: false });
  names.noteTyped('/api/people-pay/v1/overview', {
    items: [{ note: 'rent', who: 'Close' }, { title: 'BTC' }, { title: 'Bitcoin' }, { way: 'pass', title: 'Shop pass $25' }],
  });
  names.noteTyped('/api/bank/trpc/cards.list', [{ purpose: 'Everyday' }]);
  const is = {
    'Late Opening': 'Late Opening',
    'Late Opening, until 4 Jan': 'Late Opening, hasta el 4 ene',
    'Late Opening, used $5.00': 'Late Opening, usada $5.00',
    'At Late Opening': 'At Late Opening',
    'Paid Late Opening': 'Pagado a Late Opening',
    'Late Opening $5.00': 'Late Opening $5.00',
    'Late Opening · Long': 'Late Opening · Long',
    'Set aside for Late Opening, due 3 Jan': 'Apartado para Late Opening, vence 3 ene',
    Opening: 'Opening',
    rent: 'rent',
    Close: 'Close',
    // Words of ours that only look like a name.
    'Buy BTC': 'Comprar BTC',
    'Buy Bitcoin': 'Comprar Bitcoin',
    Everyday: 'Diaria',
    'Late 48,000': 'Tarde 48,000',
    'Closed 0.1 BTC at 48,000.': 'Cerrados 0.1 BTC a 48,000.',
  };
  expect(Object.fromEntries(Object.keys(is).map((text) => [text, own(text)]))).toEqual(is);
  expect(propsSaid('button', { children: 'Close' }, own, null)).toEqual({ children: 'Close' });
  // They leave with whoever is signed in.
  names.forgetTyped();
  expect(own('Close')).toBe('Cerrar');
});
it('every answer of our services tells the names that are in it', async () => {
  const { createApiClient } = await import('../../../shared/api.ts'),
    { BANK_SPENDING_LIST } = await import('@intafaced/contracts/bank-spending-procedures'),
    names = await import('../../../shared/typed-names.ts'),
    own = saidBy(ALL);
  names.onTyped(own.keep);
  const row = {
    ...{ id: 'a', kind: 'card', atMs: '1', name: 'Late Opening', asset: 'USDC', cents: '500', gone: '500', waits: '0' },
    ...{ stage: 'paid', reference: null },
  };
  const api = createApiClient({ fetch: async () => Response.json({ result: { data: { rows: [row], more: false } } }) });
  expect((await api.call(BANK_SPENDING_LIST, undefined)).ok).toBe(true);
  expect(own('Late Opening')).toBe('Late Opening');
  names.forgetTyped();
});
// Catches: "Pagado a · Taxi", paid to nobody, for a payment with a note (#23670).
it('a state with a note behind it names nobody, whether the note is known as typed or not', async () => {
  const names = await import('../../../shared/typed-names.ts'),
    own = saidBy(ALL);
  const is = { 'Paid · Taxi': 'Pagado · Taxi', 'Received · Taxi': 'Recibido · Taxi', 'Paid Taxi': 'Pagado a Taxi' };
  const all = (): object => Object.fromEntries(Object.keys(is).map((text) => [text, own(text)]));
  expect(all()).toEqual(is);
  names.onTyped(own.keep);
  names.noteTyped('/api/people-pay/v1/overview', { items: [{ note: 'Taxi' }, { note: 'Late taxi home' }] });
  expect(all()).toEqual(is);
  expect(own('Paid · Late taxi home')).toBe('Pagado · Late taxi home');
  names.forgetTyped();
});
// Catches: one half of a what-if answer staying English beside the other, or a buy on the way said as a sale.
it('what a move of prices reaches has its Spanish, with take profit and stop loss as they stand', () => {
  for (const [en, es] of [
    ['BTC take profit 61,000', 'take profit de BTC a 61,000'],
    ['BTC you own, take profit 61,000', 'BTC que tienes, take profit 61,000'],
    ['BTC take profit at 61,000', 'take profit de BTC a 61,000'],
    ['XRP buy at 0.76, stop loss at 0.7372', 'Compra de XRP a 0.76, stop loss a 0.7372'],
    ['XRP sell 0.76, take profit 0.7', 'XRP, vender 0.76, take profit 0.7'],
    ['Your take profit closes it on the way, at 61,000.', 'Tu take profit la cierra en el camino, a 61,000.'],
    ['From now · before fees · take profit at 61,000', 'Desde ahora · antes de comisiones · take profit en 61,000'],
  ] as const)
    expect(said(en)).toBe(es);
});
it('the line under an invoice on Pay has its Spanish', () => {
  expect(said('Pay it from your wallet.')).toBe('Págala desde tu billetera.');
});

// Catches: an amount that is hidden in English and stands open in Spanish, because the veil reads the page after it was said.
it('what the veil covers in English it covers in Spanish too', () => {
  /** What a sentence names is a name, what it counts is a figure of its own. */
  const numbered = (text: string, in_: string): string =>
      text.replace(/\{(\w+?)(\d*)\}/g, (_, name: string, n: string) =>
        name === 'name'
          ? 'Ana'
          : /^(c|coin|coinOf|baseOf)$/.test(name)
            ? 'HYPE'
            : /^(quote|asset|paidIn)$/.test(name)
              ? 'USDC'
              : /^(clock|hour|time|timeWords|when|billTime)$/.test(name)
                ? '14:05'
                : /^(day|dateWords)$/.test(name)
                  ? '9 January'
                  : /^(kind|roleOf|guard|stopNoun|what|cancelOf)$/.test(name)
                    ? 'stop loss'
                    : /^(side|now|old)$/.test(name)
                      ? 'long'
                      : `${/^usd/i.test(name) ? '$' : ''}7.${String([...in_.matchAll(/\{(\w+)\}/g)].findIndex(([, one]) => one === name + n) + 11)}`,
      ),
    open = (text: string): string[] => (cover(text).match(/7\.\d\d/g) ?? []).sort();
  const seen = rows
    .filter(
      ({ en }) =>
        en.includes('{') &&
        !/\} A \{|\{length\} \{coin\} (orders|stops)|\} hour chart when|when the \{n\} [SE]MA |^\{n\} \{coin\} orders? /.test(en),
    )
    .map(({ en, es }) => ({ en: numbered(en, en), es: numbered(es, en) }))
    .filter(({ en, es }) => open(es).some((one) => !open(en).includes(one)));
  expect(seen).toEqual([]);
  expect(
    ['0.5 a 1,560', 'Vender 0.5', 'la tuya vendió 0.5', 'la tuya compró 0.5', 'comisión 0.02', '0.5 de 1.2 BTC', 'Cubre solo 1 de 10'].map(
      cover,
    ),
  ).toEqual([
    '•••• a 1,560',
    'Vender ••••',
    'la tuya vendió ••••',
    'la tuya compró ••••',
    'comisión ••••',
    '•••• de •••• BTC',
    'Cubre solo •••• de ••••',
  ]);
  expect(['8 de 10 veces', 'Long 3×', 'a 48,260', '3 operaciones'].map(cover)).toEqual([
    '8 de 10 veces',
    'Long 3×',
    'a 48,260',
    '3 operaciones',
  ]);
});
// Catches: the veil and the language that put the browser's own calls back over one another, and a chart that then paints an amount in the clear.
it('what is painted stays covered when the language changes under the veil, and the language stays when the veil goes', async () => {
  const painted: string[] = [],
    Pen = class {
      canvas = document.createElement('canvas');
      fillText(words: string): void {
        painted.push(words);
      }
      strokeText(): void {}
      measureText(): void {}
    };
  vi.stubGlobal('CanvasRenderingContext2D', Pen);
  const { speakSpanish, speakEnglish } = await import('./spanish/index.ts'),
    pen = new Pen();
  let wanted = true,
    tell = (): void => undefined;
  const paint = (): string => {
    pen.fillText('Close $1,234.50');
    return painted.at(-1)!;
  };
  speakSpanish();
  expect(paint()).toBe('Cerrar $1,234.50');
  const lift = openVeil({ read: () => wanted, watch: (hear) => ((tell = hear), () => undefined) });
  expect(paint()).toBe('Cerrar $••••');
  speakEnglish();
  expect(paint()).toBe('Close $••••');
  speakSpanish();
  wanted = false;
  tell();
  expect(paint()).toBe('Cerrar $1,234.50');
  lift();
  speakEnglish();
  expect(paint()).toBe('Close $1,234.50');
});
// Catches: the stylesheet of a kept picture, letters and all, that is looked for among the sentences and holds the page up for minutes (#22775).
it('a stylesheet that is written past React is no text', async () => {
  // Every browser has this setter on Node, and here it stands on Element.
  const inBrowser = Object.getOwnPropertyDescriptor(Element.prototype, 'textContent')!,
    here = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!;
  Reflect.deleteProperty(Element.prototype, 'textContent');
  Object.defineProperty(Node.prototype, 'textContent', inBrowser);
  vi.resetModules();
  const { speakSpanish, speakEnglish } = await import('./spanish/index.ts'),
    written = (name: string): string | null => {
      const one = document.createElement(name);
      one.textContent = 'Close';
      return one.textContent;
    };
  try {
    speakSpanish();
    expect(['p', 'style', 'script'].map(written)).toEqual(['Cerrar', 'Close', 'Close']);
  } finally {
    speakEnglish();
    Object.defineProperty(Element.prototype, 'textContent', inBrowser);
    Object.defineProperty(Node.prototype, 'textContent', here);
    vi.resetModules();
  }
});
// Catches: a row that opens something and says that it is open, because its word stands in an element inside the button.
it('a row that is pressed says what it does, and an open order is still open', async () => {
  const { Row } = await import('../../ui/you/parts.tsx');
  await act(async () =>
    page.render(
      <>
        <Row face="wallet" name="BTC" end="Open" press={() => undefined} />
        <Row face="copy" name="BTC" end="Copy" press={() => undefined} />
        <Row face="wallet" name="BTC" end="Open" />
        <em>Open</em>
      </>,
    ),
  );
  expect([...root.querySelectorAll('.end, em')].map((x) => x.textContent)).toEqual(['Abrir', 'Copiar', 'Abierta', 'Abierta']);
});
// Catches: a filter that compares the Spanish word of a choice with the English one.
it('a choice without a value still answers in English', () => {
  expect(propsSaid('option', { children: 'Close' }, said, null)).toEqual({ children: 'Cerrar', value: 'Close' });
  expect(propsSaid('option', { children: 'Close', value: 'x' }, said, null)).toEqual({ children: 'Cerrar', value: 'x' });
});

// Catches: a search that opens the history and then can't find the list it was asked for, because its button reads in Spanish.
it('a button that is said in Spanish still answers to its English name', () => {
  expect(propsSaid('button', { children: 'Close' }, said, null)).toEqual({ children: 'Cerrar', 'data-en': 'Close' });
  expect(propsSaid('button', { children: 'BTC' }, said, null)).toEqual({ children: 'BTC' });
});
// Catches: an amount typed at the counter that is gone because the shop was switched to Spanish.
it('only the switch of the whole app draws its pages anew', async () => {
  const { choose } = await import('../chosen.ts'),
    { followChoice } = await import('./follow.ts'),
    draw = vi.fn(),
    off = followChoice(draw);
  choose('es');
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('es'));
  choose('en');
  expect(document.documentElement.lang).toBe('en');
  expect(draw).not.toHaveBeenCalled();
  choose('es', true);
  expect(draw).toHaveBeenCalledTimes(1);
  off();
  const { speakEnglish } = await import('./spanish/index.ts');
  speakEnglish();
});
// Catches: "Tu Orden de SOL en 95", a label in the middle of a sentence.
it('a label that is filled into a sentence starts small', () => {
  expect(said('Your SOL order at 95 is cancelled.')).toBe('Tu orden de SOL en 95 está cancelada.');
});
// Catches: an English welcome before a Spanish app, and the app's own place read a second time.
it('what stands there before the app does is said too', async () => {
  const frame = document.createElement('div');
  frame.attachShadow({ mode: 'open' }).innerHTML = '<button>Sign in</button>';
  document.body.innerHTML =
    '<div id="root"><p>Close</p></div><div class="pa" aria-label="A short look around"><h1>Welcome to INTAFACED</h1></div>';
  document.documentElement.insertBefore(frame, document.body);
  await import('./spanish/ahead.ts');
  const read = (): string => document.body.textContent + frame.shadowRoot!.textContent;
  expect(read()).toBe('CloseTe damos la bienvenida a INTAFACEDIniciar sesión');
  const late = document.createElement('p');
  late.innerHTML = '<b>Skip</b>';
  document.querySelector('.pa')!.append(late);
  await vi.waitFor(() => expect(read()).toContain('Saltar'));
  // Back to English: what opens beside the app from now on, and inside what stood there before, stays English.
  document.documentElement.lang = 'en';
  const opens = document.createElement('div'),
    more = document.createElement('p');
  opens.innerHTML = '<b>Skip</b>';
  more.textContent = 'Close';
  // This one listens last, so the others have heard it by then.
  const all = new Promise<unknown>((go) => new MutationObserver(go).observe(document.querySelector('.pa')!, { childList: true }));
  document.body.append(opens);
  document.querySelector('.pa')!.append(more);
  await all;
  expect(opens.textContent + more.textContent).toBe('SkipClose');
  frame.remove();
  document.body.innerHTML = '';
  document.documentElement.lang = 'en';
});

// Catches: an English sentence in a Spanish list, where somebody looks for a payment that they just made.
it.each([
  [
    'Your wallet transfers on Base Sepolia since 04:23 are still loading.',
    'Todavía se están cargando las transferencias de tu billetera en Base Sepolia desde 04:23.',
  ],
  [
    'Your wallet transfers on Base Sepolia since 04:23 are still loading',
    'Todavía se están cargando las transferencias de tu billetera en Base Sepolia desde 04:23',
  ],
  [
    'Your wallet transfers on Base Sepolia are still loading.',
    'Todavía se están cargando las transferencias de tu billetera en Base Sepolia.',
  ],
  [
    'Your wallet transfers on Base Sepolia are still loading',
    'Todavía se están cargando las transferencias de tu billetera en Base Sepolia',
  ],
  ['Transfers can’t be read right now.', 'Ahora no se pueden leer las transferencias.'],
  ['No transfers yet.', 'Todavía no hay transferencias.'],
])('the list of transfers says in Spanish what it knows: %s', (en, es) => {
  expect(said(en)).toBe(es);
});

// Catches: the short lines while something is read, in English on a Spanish page (the coin page on the phone, 2 Jan 2027).
it.each([
  ['Checking what you have of it…', 'Comprobando lo que tienes…'],
  ['Reading your trades…', 'Leyendo tus operaciones…'],
  ['Still reading your orders…', 'Leyendo todavía tus órdenes…'],
  [
    'Your own wallet, protected money and wallet for orders, $24,181.95, aren’t counted here',
    'Sin contar aquí: billetera, dinero protegido y billetera para órdenes, $24,181.95',
  ],
  ['ETH reversed', 'Posición de ETH dada la vuelta'],
  ['Realized PnL +$12.00', 'PnL realizado +$12.00'],
  [
    'ETH has no price from outside until 14:30. A jump of 5% lower costs $500.00, also past a stop loss.',
    'ETH no tiene precio de fuera hasta las 14:30. Un salto de 5% hacia abajo cuesta $500.00, también más allá de un stop loss.',
  ],
  ['The fees can’t be shown here.', 'Las comisiones: no se puede mostrar aquí.'],
  // What isn't on the list stays English, whole.
  ['Checking the blue bicycle…', null],
])('%s is said as %s', (english, spanish) => expect(said.whole(english)).toBe(spanish));

// Catches: a hint in English on a Spanish page, because the coin in its example is typed small and was taken for a word (#23653).
it.each([
  ['In dollars or in BTC: “200” or “0.01 btc”.', 'En dólares o en BTC: “200” o “0.01 btc”.'],
  ['In dollars or in coins: “200” or “0.01 btc”.', 'En dólares o en monedas: “200” o “0.01 btc”.'],
  ['Take profit on a coin is a limit sell: “sell hype at …”.', 'El take profit de una moneda es una venta límite: “sell hype at …”.'],
  ['Say the exact coin or dollar size (for example “0.02 eth”).', 'Di el tamaño exacto en monedas o dólares (por ejemplo “0.02 eth”).'],
])('%s keeps its example as it is typed', (en, es) => expect(said.whole(en)).toBe(es));

// Catches: one tab in English among Spanish ones, where somebody on the phone picks a coin to buy (#23658).
it.each([
  ['Largest', 'Más grandes'],
  ['Up', 'Sube'],
  ['Down', 'Baja'],
  ['Your list', 'Tu lista'],
])('the tab %s over the coins to buy reads %s', (en, es) => expect(said.whole(en)).toBe(es));

// Catches: one sentence of several without its Spanish, which keeps all of them in English (#23506).
it('says whole what became of the traders that were drawn, how many of them it was', () => {
  const row = (least: string, most: string, worse: string | null, n: number): FollowDrawnRow => ({
      ...{ id: `${n}`, address: `0x${n}`, readAt: 0, later: null, made: '-0.4', cannot: null, few: false, verdict: 'unclear' },
      ...{ money: '1000', between: { least: '700', most: '1400' } },
      atTheirs: { least, most, bears: worse === null ? null : { worse, more: false } },
    }),
    lost = (n: number) => row('793', '897', null, n),
    gone = (n: number) => row('1094', '1101', '0.000586', n),
    bears = (n: number) => row('1324', '1330', '0.0044', n);
  for (const kinds of [
    [lost, lost, lost, lost, lost, lost, lost, lost, lost, gone],
    [lost, lost, lost, lost, lost, lost, lost, gone, gone, gone],
    [lost, lost, lost, lost, lost, lost, lost, bears, bears, bears],
    [gone, gone, gone, gone, gone, bears, bears, bears, bears, bears],
  ])
    for (const words of allDrawnWords({ from: 885, of: 50, rows: kinds.map((one, n) => one(n)) }))
      expect(said.whole(words), words).not.toBeNull();
});
// Catches: the payout desk on Pay, and the pages somebody opens when they need help, in English on a Spanish page (#23506).
it.each([
  ['Pay a whole list', 'Paga a toda una lista'],
  [PAYOUTS, 'Paga a toda una lista de personas a la vez, desde tu propia billetera. Una segunda persona aprueba contigo.'],
  ['Waiting for @ana to approve.', 'Esperando a que apruebe @ana.'],
  ['4 people couldn’t be paid. $5.00 came back.', 'No se pudo pagar a 4 personas. Volvieron $5.00.'],
  ['Hold to approve $12.00 to 1 person', 'Mantén pulsado para aprobar $12.00 para 1 persona'],
  ['Write to a person', 'Escribe a una persona'],
  ['Is it us, or you?', '¿Somos nosotros o eres tú?'],
  ['Close the account', 'Cerrar la cuenta'],
])('%s has its Spanish', (en, es) => expect(said.whole(en)).toBe(es));

// Catches: the warning beside an order half in English, and "Leaves $20.00 too little" said as "$20.00 goes out".
it('says whole what an order does to the other trades and the bills, with the button behind it', () => {
  const trade = (reason: string, more: object = {}) => ({
      ...{ market: 'BTC-PERP', side: 'long', reasons: [reason], liqAfter: null, roomAfter: null },
      ...more,
    }),
    bill = (more: object = {}) => ({
      ...{
        id: 'casa',
        name: 'Casa',
        amount: '100',
        cumulativeNeeded: '100',
        shortfallAfter: '20',
        availableAfter: '80',
        after: 'breached',
      },
      ...more,
    }),
    hits = [
      trade('liquidated_now'),
      trade('stop_invalidated', { liqAfter: '46000' }),
      trade('stop_invalidated'),
      trade('near_liquidation', { liqAfter: '46000', roomAfter: '0.032' }),
      trade('near_liquidation', { roomAfter: '0.032' }),
      trade('liquidated_in_crash'),
      trade('near_liquidation'),
    ],
    lacks = [bill(), bill({ shortfallAfter: '0', availableAfter: null }), bill({ cumulativeNeeded: '150' })];
  const told = (trades: readonly object[], bills: readonly object[], more: object = {}): string => {
    const impact: object = {
      ...{ status: 'danger', unknownReasons: [], tradesInDanger: trades, billsInDanger: bills, bills },
      ...{ smallestCut: { is: 'cut', maxSafeSize: '0.01' }, ...more },
    };
    const line = impactLine(impact as DraftImpact, { base: 'BTC', price: '48000' })!;
    // As `DangerWords` draws it: what is red is an element, and the button that makes the order smaller stands behind.
    const words = [...line.parts.map(({ text, red }) => (red ? { text } : text)), ...(line.cutLabel ? [{ text: line.cutLabel }] : [])],
      spoken = childrenSaid(words, said);
    return spoken.map((it) => (typeof it === 'object' && it ? said((it as { text: string }).text) : String(it ?? ''))).join('');
  };
  expect(told([], [bill()])).toBe('Deja $20.00 de menos para Casa.Reducir a $480.00');
  expect(told([trade('near_liquidation')], [])).toBe('Pone en peligro tu BTC long.Reducir a $480.00');
  expect(told([hits[3]!, hits[0]!], [])).toBe(
    'Mueve la liquidación de tu long de BTC a 46,000, a 3.2% de distancia, y pone en peligro 1 operación más.Reducir a $480.00',
  );
  const english = /\b(?:your|too|little|leaves|puts|moves|and|what|else|now|this|more|left|in|away|Sale)\b/;
  for (const trades of [[], ...hits.flatMap((one) => [[one], [one, one], [one, one, one]])])
    for (const bills of [[], ...lacks.flatMap((one) => [[one], [one, bill()], [one, bill(), bill()]])])
      for (const more of [{}, { reserve: '5' }, { outsideCash: '10' }, { smallestCut: { is: 'skip_order' } }])
        if (trades.length || bills.length) {
          expect(told(trades, bills, more)).not.toMatch(english);
        }
});

// Catches: what somebody meets between opening and paying a friend, in English on a Spanish page.
it.each([
  // "left S" and "pending" are no words of this sentence.
  ['$100.00 left Spending', '$100.00 salió de Spending'],
  ['$100.00 left Spending. No fee.', '$100.00 salió de Spending. Sin comisión.'],
  ['Receipt …f2fa50', 'Recibo …f2fa50'],
  ['Close BTC: no answer from the exchange yet', 'Cerrar BTC: el exchange aún no responde'],
  [
    "Bought 0.02 BTC. The stop loss at 47,000 and the take profit at 50,000 aren't confirmed yet: we are asking the exchange. Don't send it again.",
    'Compraste 0.02 BTC. El stop loss en 47,000 y el take profit en 50,000 aún no están confirmados: estamos preguntando al exchange. No envíes la orden otra vez.',
  ],
  [
    "An order filled before it was cancelled: your BTC long of 0.02 is open. Whether it has a stop loss can't be read right now.",
    'Una orden se ejecutó antes de cancelarse: tienes abierto un long de BTC de 0.02. Ahora no se puede leer si tiene stop loss.',
  ],
  [
    'Cancel 2 waiting orders: buy 0.02 BTC at 48,000 and sell 1 ETH at 3,000.',
    'Cancelar 2 órdenes en espera: comprar 0.02 BTC a 48,000 y vender 1 ETH a 3,000.',
  ],
  ['Set a stop loss on 3 open trades, for all of it.', 'Poner un stop loss en 3 operaciones abiertas, para cada una entera.'],
  ['Done. Check whether you can go.', 'Listo. Comprueba si puedes irte.'],
  // The step before the first order on a new device, once every place for one is taken.
  [
    `Allow this browser to trade for you, only this once. It can never withdraw.${roomWords('Safari on an iPad', null)}`,
    'Permite que este navegador opere por ti, solo esta vez. Nunca puede retirar. Todos los lugares para dispositivos están ocupados. Después de esto habrá que permitir de nuevo Safari en un iPad.',
  ],
  // The second of two sums in one line keeps its comma in front.
  [', $6,301.59 went out', ', salieron $6,301.59'],
  // And a fee behind a sum has one of its own.
  ['$5.00 should arrive, after the $1.00 fee', 'Deberían llegar $5.00, después de la comisión de $1.00'],
  ['$5.00 left Spending, no fee', '$5.00 salió de Spending, sin comisión'],
  [
    'Among the most extreme here. 2.60% behind bitcoin since 16:00. It moved −2.31% itself.',
    'Entre los más extremos de aquí. 2.60% por detrás de bitcoin desde las 16:00. Se movió −2.31%.',
  ],
  ['Change in 24 hours. This scan asks above −50%', 'Cambio en 24 horas. Este escáner pide por encima de −50%'],
  [
    'You have nothing of Bitcoin yet. Buy some to own it, or trade its price in both directions.',
    'Todavía no tienes Bitcoin. Compra un poco para tenerlo, u opera su precio en ambas direcciones.',
  ],
  ['Payment to @ana wasn’t made', 'El pago a @ana no se hizo'],
  ['$100.00 is on its way to your wallet and takes longer than usual.', '$100.00 van en camino a tu billetera y tardan más de lo normal.'],
  [
    'Money in Trading can’t pay a shop or a friend directly.',
    'El dinero en Trading no puede pagar directamente a una tienda ni a un amigo.',
  ],
  ['Entry −$0.05', 'Entrada −$0.05'],
  ['↑ Entry +$12.00', '↑ Entrada +$12.00'],
  ['Trigger 0.05 ETH', 'Activación 0.05 ETH'],
  ['Stop trails 2%', 'Stop sigue a 2%'],
  [
    'From 1,000 USDC on a second person has to approve. Name one in your settings.',
    'A partir de 1,000 USDC tiene que aprobar una segunda persona. Elígela en tus ajustes.',
  ],
  // A screen writes "≈" out, and the list has the sign.
  [
    'ETH is 8.1% from its liquidation. Without its stop loss that is about −$16.10 by its price, at worst about −$19.75, 0.3% of equity.',
    'ETH está a 8.1% de su liquidación. Sin su stop loss eso es aprox. −$16.10 según su precio, en el peor caso aprox. −$19.75, 0.3% de patrimonio.',
  ],
  ['ETH has no stop loss. 10% lower: ≈−$16.10, 0.3% of equity.', 'ETH no tiene stop loss. 10% más abajo: ≈−$16.10, 0.3% de patrimonio.'],
  [
    'ETH 1.2% lower: about −$4.17 from now if it fills at the stop loss.',
    'ETH 1.2% más abajo: aprox. −$4.17 desde ahora si se ejecuta en el stop loss.',
  ],
])('on the way from opening to paying a friend, %s has its Spanish', (en, es) => expect(said.whole(en)).toBe(es));
// Catches: a box that is offered with its one line in English on a Spanish desk (#23499).
it.each(Object.values(WHY))('the list of boxes says "%s" in Spanish', (words) => {
  expect(ALL[words as keyof typeof ALL]).toBeTruthy();
});
it('the foot of that list is Spanish too', () => {
  const foot = (
    <small>
      <kbd>Enter</kbd> Add{' '}
      <>
        {' '}
        <kbd>1–6</kbd> Place
      </>{' '}
      or drag
    </small>
  );
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() => root.render(foot));
  expect(box.textContent).toBe('Enter Añadir  1–6 Colocar o arrastrar');
  act(() => root.unmount());
});

// Catches: two fields of a payment under one name, who gets it and what it is for.
it('names who is paid and what it is for apart', () => expect([said.whole('To'), said.whole('For')]).toEqual(['Para', 'Concepto']));

// Catches: "Created 18:43" in English beside "Gestionar enlace", because what was made today has a time there and no date (#23669).
it('says in Spanish when a payment link was made and until when one can pay, on a day and today', () => {
  for (const [en, es] of [
    ['Created 2 Jan', 'Creado el 2 ene'],
    ['Created 18:43', 'Creado a las 18:43'],
    ['Not paid. Can be paid until 2 Jan', 'No pagado. Se puede pagar hasta el 2 ene'],
    ['Not paid. Can be paid until 18:43', 'No pagado. Se puede pagar hasta las 18:43'],
    [
      'Cancel? Nothing more is charged, and you have access until 18:43.',
      '¿Cancelar? No se cobra nada más, y tienes acceso hasta las 18:43.',
    ],
    ['Nothing after it is charged, and you have access until 18:43.', 'Después no se cobra nada, y tienes acceso hasta las 18:43.'],
  ])
    expect(said(en!)).toBe(es);
});

// Catches: an open order on the phone with "The price has to go 15.2%" among Spanish lines, and its receipt "Cancelled: your order: …" in English (#23746).
it.each([
  ['The price has to go', 'El precio tiene que moverse'],
  ['Cancelled: your order: buy 0.01 BTC at $47,000.', 'Cancelada tu orden: comprar 0.01 BTC a $47,000.'],
  ['Cancelled: your order: sell 0.01 BTC at $47,000.', 'Cancelada tu orden: vender 0.01 BTC a $47,000.'],
  [
    'Cancelled: your order: buy 0.01 US Oil once the price rises to $71.20. Its stop loss at $70.00 is cancelled too.',
    'Cancelada tu orden: comprar 0.01 Petróleo de EE. UU. en cuanto el precio suba a $71.20. Su stop loss en $70.00 también se cancela.',
  ],
  [
    'Cancelled: your order: sell 0.01 BTC once the price falls to $47,000.',
    'Cancelada tu orden: vender 0.01 BTC en cuanto el precio baje a $47,000.',
  ],
  ['Cancelled: your BTC stop loss at $47,000.', 'Cancelado: tu stop loss de BTC en $47,000.'],
  ['Cancelled: your BTC take profit at $47,000.', 'Cancelado: tu take profit de BTC en $47,000.'],
  ['Cancelled: 3 BTC orders.', 'Canceladas: 3 órdenes de BTC.'],
  [
    'Cancelled: 0.01 BTC at $47,000. Keep the 0.002 that filled.',
    'Cancelada: 0.01 BTC a $47,000. Quédate con los 0.002 que se ejecutaron.',
  ],
])('an open order and its receipt say "%s" as "%s"', (en, es) => expect(withMarkets.whole(en)).toBe(es));
