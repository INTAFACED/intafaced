// @vitest-environment node
/** What is read from the code to find English on a Spanish page: every line with a day in Pay, Get paid and the till, and a name that is drawn. */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isSaid, textsOf } from '../../../../scripts/spanish-left.mjs';
import { said } from './spanish/said.ts';

const SRC = new URL('../../', import.meta.url),
  ROOMS = /^(?:ui\/rooms\/(?:get-paid|pay|shop|till)|ui\/pay|get-paid)\/(?!.*(?:test|feature)).*\.tsx?$/,
  /** What a line calls its day. The second ones write the time instead where that is today, and the third ones both. */
  DAY = /\{(?:fullDay|dayOf|dayDate|day|when|until|timeOf)\}/g,
  OR_TIME = /\{(?:when|until|timeOf)\}/g,
  BOTH = /\{(?:moment|billTime)\}/g,
  /** A sentence of its own that stands in the middle of a line. */
  WHOLE: Readonly<Record<string, string>> = {
    '{why}': 'The shop couldn’t be paid.',
    '{sent}': '$5 was sent just before you canceled and may still arrive.',
  };
const lines = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => ROOMS.test(file))
  .flatMap((file) =>
    textsOf(readFileSync(new URL(file, SRC), 'utf8'), file)
      .map(({ text }) => text.replace(/\{(?:why|sent)\}/g, (gap) => WHOLE[gap]!).replace(BOTH, '30 Jan, 18:43'))
      .flatMap((text) => [text.replace(DAY, 'Sat 30 Jan'), text.replace(OR_TIME, '18:43').replace(DAY, '30 Jan')])
      .filter((text) => /30 Jan|18:43/.test(text))
      .map((text) => ({ file, text })),
  );

// Catches: "expires Sat 30 Jan" in the middle of a Spanish page (#23709), and "First payment on 18:43" on the day itself.
it('leaves no line with a day in English in Pay, Get paid and the till', () => {
  expect(lines.length).toBeGreaterThan(60);
  expect(lines.some(({ text }) => text === 'expires Sat 30 Jan')).toBe(true);
  expect(lines.filter(({ text }) => !isSaid(text, said))).toEqual([]);
});
it.each([
  ['expires Sat 30 Jan', 'vence el sáb 30 ene'],
  ['Taxi · expires Sat 30 Jan', 'Taxi · vence el sáb 30 ene'],
  ['Due 30 Jan · sent 30 Jan, 18:43 · arrived 31 Jan, 09:05', 'Vence el 30 ene · enviado el 30 ene, 18:43 · llegó el 31 ene, 09:05'],
  ['$5 to @ana can still go out until 18:43.', '$5 a @ana aún pueden salir hasta las 18:43.'],
  ['It can still go out until 18:43.', 'Todavía puede salir, hasta las 18:43.'],
  ['Past due, access ends 30 Jan', 'Atrasado, el acceso termina el 30 ene'],
  ['Past due, access ends 18:43', 'Atrasado, el acceso termina a las 18:43'],
  // No day stands in these.
  ['sent 3 times', 'enviado 3 veces'],
  ['expires soon', 'expires soon'],
])('says "%s" as "%s"', (en, es) => expect(said(en)).toBe(es));

// Catches: the list of what has no Spanish passing over every line that is drawn from a `name`, as "The price has to go" was (#23746).
it('the list of what has no Spanish reads a name that is drawn, and none that is only for the code', () => {
  const code = `const a = <Fact name="The price has to go">{far}</Fact>, b = <input name="Your first name" />, c = <Icon name="Some sign of ours" />;`;
  expect(textsOf(code, 'ui/columns/lists.tsx').map(({ text }) => text)).toEqual(['The price has to go']);
});
