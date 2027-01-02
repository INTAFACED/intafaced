import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lang, choose, spokenBy } from './lang.ts';
import { REFUSED, SENTENCES } from './sentences.ts';
import { SPANISH } from './spanish.ts';
import { ENGLISH } from './speech.ts';

const PAIRS = Object.values(SENTENCES).flatMap((group) => Object.entries(group)),
  gaps = (words: string): string[] => (words.match(/\{\w+\}/g) ?? []).sort(),
  files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((one) => one.isFile() && /\.tsx?$/.test(one.name) && !/\.test\.|sentences\.ts$/.test(one.name))
      .map((one) => readFileSync(join(one.parentPath, one.name), 'utf8')),
  NEXT = join(import.meta.dirname, '..');

it('fills in the same on both sides, and never writes an amount or a dollar sign of its own', () => {
  for (const [english, spanish] of PAIRS) {
    expect(gaps(spanish), english).toEqual(gaps(english));
    expect(spanish.trim(), english).not.toBe('');
    expect(english + spanish, english).not.toContain('$');
  }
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
  expect(SPANISH.no('next.other_wallet', 'Another wallet is open.')).toBe(
    'Ahora hay otra billetera abierta. No se envió nada. Revisalo de nuevo.',
  );
  expect(SPANISH.no('next.signed_before', 'Already signed.')).toBe('Este pago ya se firmó. Mirá tus pagos antes de probar de nuevo.');
  expect(SPANISH.no('get_paid.brand_new', 'Something new.')).toBe(
    'No podemos confirmarlo. Revisá acá antes de probar de nuevo. (get_paid.brand_new)',
  );
  expect(ENGLISH.no('get_paid.brand_new', 'Something new.')).toBe('Something new.');
});
it('translates shop service refusals with dollar sums in Spanish and formats them as US$', () => {
  expect(SPANISH.heard('Only $12.50 of this sale can still go back.')).toBe('De esta venta solo se pueden devolver US$\u00a012,50 más.');
  expect(SPANISH.heard('By the book only $1,200.00 lies in the drawer.')).toBe(
    'Según los registros solo hay US$\u00a01.200,00 en la caja.',
  );
  expect(SPANISH.heard('You can give back up to $20.00 of this sale now. Ask the owner for more.')).toBe(
    'De esta venta podés devolver hasta US$\u00a020,00 por ahora. Pedile el resto al dueño.',
  );
  expect(SPANISH.heard('Not every cent is explained yet, so this day stays open.')).toBe(
    'Todavía no coincide cada centavo, así que este día sigue abierto.',
  );
  expect(SPANISH.heard('Your wallet card is frozen. Unfreeze it in Card before paying.')).toBe(
    'La tarjeta de tu billetera está congelada. Descongelala en Tarjeta antes de pagar.',
  );
  const bank = (file: string): string => readFileSync(join(NEXT, '../../../../crates/svc-bank/src/automations/bank', file), 'utf8'),
    words = ['refund.rs', 'asks.rs', 'gives.rs', 'cash.rs', 'book.rs', 'staff.rs'].flatMap((file) =>
      [...bank(file).matchAll(/"([A-Z][^"\n]* [^"\n]*\.)"/g)].map(([, one]) => one!),
    );
  expect(words.length).toBeGreaterThan(8);
  const left = words.map((one) => one.replace('{minutes}', '5').replace('{}', '$1,250.00')).filter((one) => SPANISH.heard(one) === one);
  expect(left.filter((one) => !/rupiah|drawer first\.$|is open already|^This shift is over|^This PIN and link/.test(one))).toEqual([]);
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
