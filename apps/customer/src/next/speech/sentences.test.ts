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
