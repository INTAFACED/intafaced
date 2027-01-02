import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lang, choose, spokenBy } from './lang.ts';
import { HEARD, REFUSED, SENTENCES } from './sentences.ts';
import { SPANISH } from './spanish.ts';
import { ENGLISH } from './speech.ts';
import { bookFile } from '../live/rooms/shop/file.ts';

const PAIRS = Object.values(SENTENCES).flatMap((group) => Object.entries(group)),
  HEARD_PAIRS = Object.entries(HEARD),
  gaps = (words: string): string[] => (words.match(/\{\w+\}/g) ?? []).sort(),
  files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((one) => one.isFile() && /\.tsx?$/.test(one.name) && !/\.test\.|sentences\.ts$/.test(one.name))
      .map((one) => readFileSync(join(one.parentPath, one.name), 'utf8')),
  NEXT = join(import.meta.dirname, '..');

it('fills in the same on both sides, and never writes an amount or a dollar sign of its own', () => {
  for (const [english, spanish] of [...PAIRS, ...HEARD_PAIRS]) {
    expect(gaps(spanish), english).toEqual(gaps(english));
    expect(spanish.trim(), english).not.toBe('');
    expect(english + spanish, english).not.toContain('$');
  }
  const sentenceKeys = new Set(PAIRS.map(([english]) => english));
  expect(HEARD_PAIRS.filter(([english]) => sentenceKeys.has(english))).toEqual([]);
  for (const [code, both] of Object.entries(REFUSED))
    for (const words of both) {
      expect(words.trim(), code).not.toBe('');
      expect(words, code).not.toMatch(/[${}]/);
    }
});
it('has each sentence once, and none that no screen says', () => {
  expect(new Set(PAIRS.map(([english]) => english)).size).toBe(PAIRS.length);
  const source = files(NEXT).join('\n');
  expect(PAIRS.map(([english]) => english).filter((words) => !source.includes(`'${words}'`))).toEqual([]);
});
// Catches: a service that learns a new "no", and a shop in Buenos Aires that reads it in English or not at all.
it('has Spanish for every no that the two services of the dollar shop can give', () => {
  const services = join(NEXT, '../../../../services'),
    codes = new Set(
      ['svc-get-paid', 'svc-personal-pay'].flatMap((one) =>
        files(join(services, one, 'src')).flatMap((text) => text.match(/(?<=['"`])(?:get_paid|personal_pay)\.[a-z_]+(?=['"`])/g) ?? []),
      ),
    );
  expect(codes.size).toBeGreaterThan(50);
  expect([...codes].filter((code) => !(code in REFUSED))).toEqual([]);
});
it('says a no by its code, never the English of it, and names a code that nobody has translated', () => {
  expect(SPANISH.no('get_paid.not_enough', 'There isn’t enough.')).toBe('No hay suficiente en tu billetera para esto. No se envió nada.');
  expect(SPANISH.no('get_paid.brand_new', 'Something new.')).toBe(
    'No podemos confirmarlo. Revisá acá antes de probar de nuevo. (get_paid.brand_new)',
  );
  expect(ENGLISH.no('get_paid.brand_new', 'Something new.')).toBe('Something new.');
});
it('names dollars with every amount, with the marks the other way round', () => {
  expect(SPANISH.money('$1,500.50')).toBe('US$\u00a01.500,50');
  expect(SPANISH.money('$730')).toBe('US$\u00a0730');
  expect(SPANISH.say('Hold to pay {amount}', { amount: SPANISH.money('$1,234,567.00') })).toBe(
    'Mantené apretado para pagar US$\u00a01.234.567,00',
  );
  expect(ENGLISH.money('$1,500.50')).toBe('$1,500.50');
});
it('takes the first of the browser’s languages that it speaks, until somebody chooses', () => {
  expect(spokenBy(['es-AR', 'en'])).toBe('es');
  expect(spokenBy(['pt-BR', 'es-419'])).toBe('es');
  expect(spokenBy(['de-DE'])).toBe('en');
  expect(spokenBy([])).toBe('en');
  choose('es');
  expect(lang()).toBe('es');
  choose('en');
  expect(lang()).toBe('en');
});
it('translates dynamic shop, card and wallet refusals and exports the dollar book file in Spanish', () => {
  expect(SPANISH.heard('By the book only $12.50 lies in the drawer.')).toBe('Según los registros, en la caja solo hay US$\u00a012,50.');
  expect(SPANISH.heard('Only $1,500.50 of this sale can still go back.')).toBe(
    'De esta venta solo se pueden devolver US$\u00a01.500,50 más.',
  );
  expect(SPANISH.heard('You can give back up to $25.00 of this sale now. Ask the owner for more.')).toBe(
    'De esta venta podés devolver hasta US$\u00a025,00 por ahora. Pedile el resto al dueño.',
  );
  expect(SPANISH.heard('Too many wrong PINs. Try again in 5 min.')).toBe('Demasiados PIN incorrectos. Probá de nuevo en 5 min.');
  expect(SPANISH.heard('Waiting for Rabby. Confirm there.')).toBe('Esperando a Rabby. Confirmá ahí.');
  expect(SPANISH.heard('MetaMask isn’t connected any more.')).toBe('MetaMask ya no está conectada.');
  expect(SPANISH.heard('This card is over. Choose another way to pay.')).toBe('Esta tarjeta ya terminó. Elegí otra forma de pagar.');
  expect(SPANISH.no('next.other_wallet', 'Other wallet')).toBe(
    'Ahora hay otra billetera abierta. Abrí la correcta y probá de nuevo. No se envió nada.',
  );
  expect(SPANISH.no('next.only_ours', 'Ours')).toBe('Para esto abrí tu billetera de INTAFACED. No se envió nada.');
  expect(SPANISH.no('next.signed_before', 'Before')).toBe('Ya confirmaste este pago antes. Miralo en tu lista. No se envió nada más.');

  const csv = bookFile(
    [
      {
        back: false,
        madeMs: '1798800000000',
        bankMs: '1798800001000',
        receipt: 'r1',
        of: null,
        minor: '1500',
        fee: '0',
        what: 'Café',
        by: null,
        day: null,
      },
      {
        back: true,
        cash: true,
        madeMs: '1798800002000',
        bankMs: '1798800002000',
        receipt: 'r2',
        of: 'r1',
        minor: '500',
        fee: '0',
        what: '',
        by: 'Martín',
        asked: 'Ana',
        day: '1',
      },
    ],
    'UTC',
    'usd',
    (english) => SPANISH.heard(english),
  );
  const lines = csv.split('\r\n');
  expect(lines[0]).toBe(
    'Fecha,Hora (UTC),Número,Tipo,Nota,Cajero,"Bruto, USD","Comisión, USD","Devuelto, USD","Clientes nuevos, USD","Neto, USD","Efectivo en la caja, USD",En la billetera el,En la billetera a las,Devuelto de,Día cerrado,Reembolso pedido por',
  );
  expect(lines[1]).toContain(',Venta,Café,Dueño,15.00,0.00,0.00,0.00,15.00,0.00,');
  expect(lines[1]).toContain(',todavía abierto,');
  expect(lines[2]).toContain(',Efectivo devuelto,,Martín,0.00,0.00,0.00,0.00,0.00,-5.00,,,r1,1,Ana');
  expect(lines[3]).toContain(',Total,,,15.00,0.00,0.00,0.00,15.00,-5.00,');
  expect(lines[4]).toContain('Solo lo que vendió la caja de este negocio desde que se abrió.');
  expect(lines[5]).toBe('Dinero simulado. No es un pago real.');
});
