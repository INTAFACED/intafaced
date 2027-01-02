// @vitest-environment happy-dom
/** Search for somebody who chose Spanish: what is understood, what it answers, and what it must never read as an order. TEST figures. */
import { afterEach, expect, it } from 'vitest';
import { alsoCalled, asOffered, heard, hearIn } from '../../base/command/heard.ts';
import { plug } from '../../ui/desk/hundred-person.testkit.ts';
import { createRoomCommand } from '../../ui/room-command.ts';
import { propsSaid } from './says.ts';
import { said } from './spanish/said.ts';
import { inEnglish } from './spanish/typed.ts';

const SPANISH = { line: inEnglish, name: said.whole };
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
// Catches: a half-understood order that goes on as another one. How an order is read is the same in every language.
it('never turns an order into other words', () => {
  hearIn(SPANISH);
  for (const order of [
    'compra 100 de btc con stop 2% abajo',
    'vender la mitad de btc',
    'cerrar btc',
    'cerrar todo',
    'long btc 200 stop 2%',
    'retirar 100',
    'depositar 100 usdc',
    'puedo irme y cerrar btc',
    'cuánto puedo gastar en btc 100',
    'close everything',
  ])
    expect(heard(order), order).toBe(order);
});
it('hears nothing of it in English', () => {
  for (const text of ['puedo irme', 'ayuda', 'saldo']) expect(heard(text)).toBe(text);
  expect(typed('cerrar todo').some((row) => row.title === 'Close everything')).toBe(false);
});
// Catches: "cerrar todo" that finds nothing, and one that closes without the review.
it('finds a row by the name it has on the screen, and closing still asks first', () => {
  hearIn(SPANISH);
  const row = typed('cerrar todo').find((one) => one.title === 'Close everything');
  expect(row).toBeDefined();
  expect(row!.do?.to).toBe('review');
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
