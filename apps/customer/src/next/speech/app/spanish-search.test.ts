// @vitest-environment happy-dom
/** Search for somebody who chose Spanish: what is understood, what it answers, and what it must never read as an order. TEST figures. */
import { afterEach, expect, it } from 'vitest';
import { alsoCalled, asOffered, heard, hearIn, inTheirWords } from '../../base/command/heard.ts';
import { TRY } from '../../ui/rooms/pay/parts.tsx';
import { meantBy } from '../../ui/rooms/pay/state.ts';
import { plug } from '../../ui/desk/hundred-person.testkit.ts';
import { createRoomCommand } from '../../ui/room-command.ts';
import { propsSaid } from './says.ts';
import { orderInSpanish } from './spanish/order.ts';
import { payInEnglish } from './spanish/pays.ts';
import { said } from './spanish/said.ts';
import { inEnglish } from './spanish/typed.ts';

const SPANISH = { line: inEnglish, name: said.whole, order: (line: string) => orderInSpanish(line, inEnglish) };
afterEach(() => hearIn(null));
const typed = (text: string) => {
  const { c } = createRoomCommand({
    plug,
    here: () => null,
    go() {},
    visit() {},
    onColours() {},
    phone: false,
    chart: () => null,
  } as object as Parameters<typeof createRoomCommand>[0]);
  c.open();
  c.type(text);
  const rows = c.read().groups.flatMap((group) => group.rows);
  c.close();
  return rows;
};

// Catches: somebody who picked Spanish and asks in Spanish, and is told that it isn't understood.
it('understands the questions of every day, with and without their accents and marks', () => {
  for (const [spanish, english] of [
    ['cuánto puedo gastar', 'how much can i spend'],
    ['¿Cuánto puedo gastar?', 'how much can i spend'],
    ['CUANTO PUEDO GASTAR', 'how much can i spend'],
    ['puedo irme', 'can i walk away'],
    ['ayuda', 'help'],
    ['qué es el apalancamiento', 'what is leverage'],
    ['por qué estoy perdiendo', 'why am i down'],
    ['cuánto puedo perder', 'how much can i lose'],
    ['mi peor día', 'worst day'],
    ['está subiendo gold', 'is gold up'],
    ['¿y si btc cae 7,5%?', 'what if btc falls 7.5%'],
    ['¿y si todo sube 10 %?', 'what if everything rises 10%'],
    ['cuánto gané ayer', 'how did i do yesterday'],
    ['¿cómo pongo un stop loss?', 'how does a stop loss work'],
    ['¿por qué perdí dinero?', 'why am i down'],
    ['¿cuánto pagué en comisiones?', 'fees this month'],
    ['qué es la liquidación', 'what is liquidation'],
  ])
    expect(inEnglish(spanish!), spanish).toBe(english);
});
// Catches: a question that Search itself offers in Spanish, and doesn't know once it is pressed.
it('understands every question it offers', () => {
  hearIn(SPANISH);
  for (const offered of [
    'Am I safe?',
    'Can I sleep?',
    'Which trade needs attention?',
    'How many orders are waiting?',
    'Are my bills covered?',
    'How am I trading?',
    'Set up my morning',
    'Same morning as last time',
    'can I walk away?',
    'what if everything falls 10%',
  ]) {
    const shown = alsoCalled(offered);
    expect(shown, offered).not.toBe(null);
    expect(asOffered(offered), offered).toBe(shown);
    expect(heard(shown!), shown!).not.toBe(shown);
  }
});
// Catches: "compra 100 eth stop 2%" that answers "You have no ETH position", and an order that arrives with another word than the one typed.
// What is written here goes to the one reader there is, so its English is all that can be wrong.
it('says an order in the words the one reader knows, as it is typed in Mexico, Argentina and Spain', () => {
  for (const [spanish, english] of [
    ['compra 100 eth stop 2%', 'buy 100 eth stop 2%'],
    ['Cómprame 100 dólares de ETH con un stop del 2%', 'buy $100 of eth stop 2%'],
    ['comprá 100 dólares de btc con stop al 2%', 'buy $100 of btc stop 2%'],
    ['quiero comprar 100 usd de btc, stop en 45000', 'buy $100 of btc, stop 45000'],
    ['compra btc por 100 dólares', 'buy btc $100'],
    ['compra medio bitcoin', 'buy 0.5 bitcoin'],
    ['compra 2 mil dólares de btc', 'buy $2k of btc'],
    ['compra quinientos dólares de btc', 'buy $500 of btc'],
    ['invierte 100 dólares en btc', 'buy $100 of btc'],
    ['invierte mi posición de btc', 'flip btc'],
    ['da la vuelta a btc', 'flip btc'],
    ['abre un long de 100 dólares en btc con stop en 45000', 'long $100 of btc stop 45000'],
    ['ponme largo en btc con 100 dólares, stop 2% abajo y take profit en 50000', 'long of btc $100, stop 2% and target 50000'],
    ['abrir una posición corta en sol de 100 dólares con stop loss al 3%', 'short of sol $100 stop 3%'],
    ['compra 100 dólares de btc a límite de 44000 sin stop', 'buy $100 of btc limit 44000 no stop'],
    ['long btc 100 dólares a mercado con apalancamiento 5x', 'long btc $100 market 5x'],
    ['arriesga 1% de mi cuenta en btc largo con stop en 45000', 'risk 1% of my account of btc long stop 45000'],
    ['vende la mitad de mi btc', 'sell half of my btc'],
    ['vendé todo mi eth', 'sell all my eth'],
    ['cerrá la posición de btc', 'close position btc'],
    ['cierra el 25% de btc', 'close 25% of btc'],
    ['cierra todo menos btc', 'close everything except btc'],
    ['cierra todos los largos', 'close all longs'],
    ['cancela las órdenes de btc', 'cancel orders btc'],
    ['pon el stop de btc en la entrada', 'stop btc to entry'],
    ['quita el stop de btc', 'cancel stop btc'],
    ['avísame cuando btc llegue a 49000', 'tell me when btc hits 49000'],
    ['envía 20 dólares a Mara', 'send $20 to mara'],
    ['retira 100', 'withdraw 100'],
    // USDT is another coin than the dollars that are sent when none is named.
    ['envía 100 usdt a mara', 'send 100 usdt to mara'],
    ['retira 100 usdt', 'withdraw 100 usdt'],
    ['quita mis órdenes de btc', 'cancel orders btc'],
    ['short btc 100 dólares con stop 2% arriba', 'short btc $100 stop 2%'],
  ])
    expect(inEnglish(spanish!), spanish).toBe(english);
});
// Catches: a word that turns the order round and is dropped. Such a line stays as it was typed, and the reader says that it doesn't know it.
it('never drops a word of an order', () => {
  for (const order of [
    'no compres btc',
    'compra casi 100 de btc',
    'compra 100 pesos de btc',
    'compra btc si baja a 40000',
    'vende btc mañana',
    'puedo irme y cerrar btc ahora no',
    'close half of btc',
    'long btc 200 stop 2%',
    'envía 20 a mara cada mes',
    'saca todo mi btc ahora si puedes',
    'compra dos mil quinientos dólares de btc 5 5',
  ])
    expect(inEnglish(order) ?? order, order).toMatch(new RegExp(`^${order}$|mil quinientos`));
  // It is no order to cancel, and a stop on the other side of a long isn't the usual one.
  expect(inEnglish('saca todo mi btc') ?? '').not.toMatch(/cancel/);
  expect(inEnglish('long btc 100 dólares con stop 2% arriba')).toBe('long btc $100 stop 2% arriba');
  // A name nobody knows arrives as it is, and the reader asks which market it is.
  expect(inEnglish('compra 100 dólares de casa')).toBe('buy $100 of casa');
});
// Catches: an amount that changes on its way. Which of its two readings it is, the reader asks.
it('hands on an amount as it was typed', () => {
  for (const [spanish, english] of [
    ['compra 1.000 dólares de btc', 'buy $1.000 of btc'],
    ['compra 1.000,50 dólares de btc', 'buy $1.000,50 of btc'],
    ['compra 0,5 btc', 'buy 0,5 btc'],
    ['compra 1.500 sol', 'buy 1.500 sol'],
    // A comma means thousands to one of them and a half to the other. Written with a point it is asked.
    ['compra 1,500 sol', 'buy 1.500 sol'],
    ['compra $1,500 de sol', 'buy $1,500 of sol'],
    ['envía 58.068 a mara', 'send 58.068 to mara'],
    ['envía 1,500 eth a mara', 'send 1.500 eth to mara'],
    ['retira 2,500 sol', 'withdraw 2.500 sol'],
    ['envía 1,500 a mara', 'send 1,500 to mara'],
    ['retira 1.000,50', 'withdraw 1.000,50'],
  ])
    expect(inEnglish(spanish!), spanish).toBe(english);
});
// Catches: an order that is offered in Spanish, and is another one once it is pressed.
it('offers an order in Spanish only where it is read back as the same one', () => {
  hearIn(SPANISH);
  for (const [english, spanish] of [
    ['buy 100 ETH-PERP stop 2%', 'comprar 100 ETH-PERP stop 2%'],
    ['long eth risk $110 stop 2%', 'long eth arriesga $110 stop 2%'],
    ['tell me when eth hits 1600', 'avísame cuando eth llegue a 1600'],
    ['close everything except btc', 'cerrar todo menos btc'],
    ['buy exactly 100 btc', 'comprar exactamente 100 btc'],
    ['take 100 margin out of btc', 'take 100 margin out of btc'],
  ])
    expect(inTheirWords(english!), english).toBe(spanish);
  hearIn(null);
  expect(inTheirWords('buy 100 ETH-PERP stop 2%')).toBe('buy 100 ETH-PERP stop 2%');
});
it('hears nothing of it in English', () => {
  for (const text of ['puedo irme', 'ayuda', 'saldo']) expect(heard(text)).toBe(text);
  expect(typed('cerrar todo').some((row) => row.title === 'Close everything')).toBe(false);
});
// Catches: "cerrar todo" that finds nothing, and one that closes without the review.
it('finds a row by the name it has on the screen, and closing still asks first', () => {
  hearIn(SPANISH);
  // The line itself, and it prepares what "close everything" prepares.
  expect(typed('cerrar todo').map((one) => one.title)).toEqual(typed('close everything').map((one) => one.title));
  expect(typed('cerrar todo')[0]?.thing).toMatchObject({ is: 'line', said: { draft: { do: 'close all' } } });
  // One coin is an order, and the name of a button for a half of it must not come first.
  expect(typed('cerrar btc').some((one) => /^Close half/.test(one.title))).toBe(false);
  expect(typed('puedo irme').map((one) => one.title)).toEqual(typed('can i walk away').map((one) => one.title));
});
// Catches: an answer that is put together from several parts and stays English, or comes out half in each language.
it('says an answer that is put together from parts', () => {
  for (const [english, spanish] of [
    ['You have 5 USDC.', 'Tienes 5 USDC.'],
    ['That is $5 in dollars in trading and $2 in savings', 'Son $5 en dólares en trading y $2 en ahorros'],
    ['Saturday 2 Jan was your worst day, −$0.70', 'sábado 2 ene fue tu peor día, −$0.70'],
    ['0.02121 at 45,954 · da2d09bc-1-3', '0.02121 a 45,954 · da2d09bc-1-3'],
    ['Charts: BTC, ETH', 'Gráficos: BTC y ETH'],
    ['BTC is liquidated, ETH ends at its stop loss', 'BTC se liquida, ETH termina en su stop loss'],
    ['When BTC rises to 110, close half of BTC', 'Cuando BTC suba a 110: cerrar la mitad de BTC'],
    ['Waits, and sends it by itself: close 25% of BTC, at 62,000.', 'Espera, y la envía sin preguntar: cerrar el 25% de BTC, a 62,000.'],
    [
      '0.01054 BTC at 40,000. Loses $75.92, the fee of leaving included. Monitoring continues until 5 Jan 00:10, even with the app closed.',
      '0.01054 BTC a 40,000. Pierde $75.92, con la comisión de salida incluida. La vigilancia sigue hasta el 5 ene 00:10, también con la app cerrada.',
    ],
    ['Move BTC bids up 1%', 'Subir las órdenes de compra de BTC 1%'],
    ['Move BTC asks down 1%', 'Bajar las órdenes de venta de BTC 1%'],
    ['Day limit 300 USDC from tomorrow 00:59', 'Límite del día 300 USDC desde mañana a las 00:59'],
    ['Move the take profit of BTC', 'Mover el take profit de BTC'],
    ['Move the stop loss of BTC', 'Mover el stop loss de BTC'],
    ['Set the take profit of BTC', 'Poner el take profit de BTC'],
    ['Check the stop loss of the BTC you own', 'Revisar el stop loss del BTC que tienes'],
    ['So there is nothing a take profit could end.', 'Así que no hay nada que un take profit pueda terminar.'],
    ['This account: the stop loss on BTC covers only a part of it.', 'Esta cuenta: el stop loss de BTC cubre solo una parte.'],
  ])
    expect(said(english!), english).toBe(spanish);
  // One part that has no Spanish leaves the whole sentence English.
  for (const english of ['That is $5 in dollars in trading and $2 in a drawer', 'When BTC rises to 110, dance around'])
    expect(said(english)).toBe(english);
});
// Catches: "Now 47,159" among Spanish words on the phone, where the style sheet writes the name of the column.
it('says the name of a column that stands in front of its figure', () => {
  expect(propsSaid('span', { 'data-name': 'Now', children: '47,159' }, said, Symbol('fragment'))).toMatchObject({ 'data-name': 'Ahora' });
});

const identify = ((value: string) => (/^@?\w+$/.test(value) ? { kind: 'person', value } : { kind: 'unknown' })) as never;
const paid = (line: string) => {
  const it = meantBy(line, { identify });
  return it.is === 'people'
    ? [it.way, it.asked.names?.join('+'), it.asked.amount ?? null, it.asked.note ?? null, it.asked.every ?? null]
    : it.is;
};
// Catches: "paga 40 a maya" read as $40 for somebody called @paga, with "a maya" as its note.
it('reads a payment in Spanish as the same payment', () => {
  hearIn(SPANISH);
  for (const [line, ...is] of [
    ['paga 40 a maya', 'pay', 'maya', '40', null, null],
    ['Págale 40 dólares a @maya por la cena', 'pay', 'maya', '40', 'la cena', null],
    ['envía a maya $12,50', 'pay', 'maya', '12.5', null, null],
    ['envía 12,50 a maya', 'pay', 'maya', '12.5', null, null],
    ['mandale 1.250,50 a maya', 'pay', 'maya', '1250.5', null, null],
    ['pide 24 a tomas', 'ask', 'tomas', '24', null, null],
    ['pídele a tomas 24 por el taxi', 'ask', 'tomas', '24', 'el taxi', null],
    ['divide 120 con ana y leo', 'split', 'ana+leo', '120', null, null],
    ['dividir la cena de 90 entre ana, ben y leo', 'split', 'ana+ben+leo', '90', null, null],
    ['maya 40 cena', 'pay', 'maya', '40', 'cena', null],
  ] as const)
    expect(paid(line), line).toEqual(is);
});
// Catches: a thousand read as one, and a word that says what to do taken for somebody's name, whichever language the app is in.
it('never takes what it can’t read whole for a payment to somebody else', () => {
  for (const tongue of [SPANISH, null]) {
    hearIn(tongue);
    for (const line of [
      'paga 1.000 a maya',
      'paga 40',
      'pide 24',
      'pay 40',
      'envía 0,1 eth a maya',
      'bayar 40 maya',
      'paga 40 pesos a maya',
      'paga 40 a maya cada mes',
    ])
      expect(paid(line), line).not.toEqual(expect.any(Array));
  }
  // With its @ it is a name all the same.
  expect(paid('@paga 40')).toEqual(['pay', 'paga', '40', null, null]);
  expect(payInEnglish('compra 100 eth')).toBe(null);
  expect(payInEnglish('envía todo a maya')).toBe(null);
});
// Catches: an example in the Pay room that isn't read as what stands beside it.
it('reads each line to try as the one it stands for', () => {
  for (const [line] of TRY) {
    hearIn(null);
    const english = paid(line);
    hearIn(SPANISH);
    const shown = alsoCalled(line)!;
    expect(shown, line).not.toBe(line);
    expect(paid(shown)?.slice(0, 3), shown).toEqual(english.slice(0, 3));
  }
});
