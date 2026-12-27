import { expect, it, vi } from 'vitest';
import { FAULTS, QUESTIONS } from './venue.js';
import { live, World } from './run.js';

/** Takes long, and says nothing about whether a figure is right. */
vi.mock('../../src/files/pdf.js', () => ({ pdfOf: () => Buffer.from('a PDF') }));

/**
 * The test that decides. Not a list of mistakes somebody thought of: **every** question the service asks can come from a server that is
 * seconds, minutes or hours behind, come back empty, lack a part or not come at all, several of them in one record. Some people, one
 * market, several records one after the other on one service, mostly around midnight, with our own clock put forward and back. In every third
 * world the power also goes now and then, and a new process goes on with the record.
 *
 *   TRADER_RECORD_SEED=1 TRADER_RECORD_WORLDS=2000 npm run test:judge
 *   TRADER_RECORD_SHARE=50: the same with so many points a minute
 */
const SEED = Number(process.env.TRADER_RECORD_SEED ?? 1);
const WORLDS = Number(process.env.TRADER_RECORD_WORLDS ?? 100);

const count = (map: Map<string, number>, key: string): void => void map.set(key, (map.get(key) ?? 0) + 1);
const table = (map: Map<string, number>, most = 40): string =>
  [...map]
    .sort((a, b) => b[1] - a[1])
    .slice(0, most)
    .map(([key, n]) => `\n    ${String(n).padStart(6)}  ${key}`)
    .join('') || '\n         0';
const plain = (why: string): string =>
  why
    .replaceAll(/\d{4}-\d\d-\d\d(T[\d:.]+Z)?/g, '…')
    .replaceAll(/0x\w+/g, '0x…')
    .replaceAll(/-?\d[\d.,]*/g, 'N')
    .slice(0, 170);

it(
  `${WORLDS} worlds from seed ${SEED}: nothing signed differs from the truth, and nobody honest is left without a file`,
  {
    timeout: 7_200_000,
  },
  async () => {
    const met = new Map<string, number>();
    const wrong: string[] = [];
    const left: string[] = [];
    let spoiled = 0;
    const away: string[] = [];
    const [stormy, kinds, refused, lacking, told] = [0, 0, 0, 0, 0].map(() => new Map<string, number>()) as [
      Map<string, number>,
      Map<string, number>,
      Map<string, number>,
      Map<string, number>,
      Map<string, number>,
    ];
    for (let seed = SEED; seed < SEED + WORLDS; seed++) {
      const world = new World(seed, met, { cuts: seed % 3 === 0 ? 0.4 : 0 });
      let n = 0;
      await world.inside(() =>
        live(world, ({ calm, isGone, isSpoiled, outcome }) => {
          n++;
          if (!calm) count(stormy, outcome.kind === 'failed' ? outcome.why : outcome.kind);
          if (outcome.kind === 'signed' && outcome.wrong.length > 0) {
            wrong.push(`seed ${seed}, record ${n}${calm ? ', all well again' : ''}\n    ${outcome.wrong.slice(0, 4).join('\n    ')}`);
            count(kinds, plain(outcome.wrong[0]!));
          }
          if (calm && isSpoiled && outcome.kind !== 'signed') return void spoiled++;
          // Somebody of whom rows are gone for good may get no file. But with the venue well they get an answer, and are not sent away, unless
          // they trade on at just that moment.
          if (isGone && calm && outcome.kind === 'failed' && outcome.why === 'trader_record.venue_unsettled')
            away.push(`seed ${seed}, record ${n}`);
          if (isGone) return void count(lacking, outcome.kind === 'failed' ? outcome.why : outcome.kind);
          if (!calm && outcome.kind === 'refused') count(told, plain(outcome.why));
          if (calm && outcome.kind === 'refused') {
            left.push(`seed ${seed}, record ${n}: ${outcome.why}`);
            count(refused, plain(outcome.why));
          }
          if (calm && outcome.kind === 'failed' && outcome.why !== 'trader_record.too_new') {
            left.push(`seed ${seed}, record ${n}: ${outcome.why}`);
            count(refused, outcome.why);
          }
        }),
      );
    }
    const asked = Object.keys(QUESTIONS).filter((question) => met.has(`${question}: right`));
    const times = [...met].reduce(
      (all, [key, n]) => all.set(key.split(':')[0]!, (all.get(key.split(':')[0]!) ?? 0) + n),
      new Map<string, number>(),
    );
    const unmet = asked.flatMap((question) => FAULTS.map((fault) => `${question}: ${fault}`).filter((key) => !met.has(key)));
    process.stderr.write(
      [
        `\nseeds ${SEED} to ${SEED + WORLDS - 1}`,
        `  in bad weather:${table(stormy)}`,
        `  rows gone for good at the venue:${table(lacking)}`,
        `  told in bad weather that something is wrong, though nothing is gone:${table(told)}`,
        `  no file because of a trade that never happened, older than the venue's list (known limit): ${spoiled}`,
        `  all well again, rows gone for good, and sent away instead of told so: ${away.length} (${away.slice(0, 3).join('; ')})`,
        `  signed and wrong: ${wrong.length}${table(kinds)}`,
        `  all well again, and still no file: ${left.length}${table(refused)}`,
        `  ${asked.length} questions, and never with these faults: ${unmet.join(', ') || 'none'}`,
        `  asked least often: ${[...times]
          .sort((a, b) => a[1] - b[1])
          .slice(0, 4)
          .map(([name, n]) => `${name} ${n}`)
          .join(', ')}`,
        ...(process.env.SHOW ? [...wrong, ...left].slice(0, Number(process.env.SHOW)) : []),
      ].join('\n') + '\n',
    );
    expect(wrong.slice(0, 20).join('\n')).toBe('');
    expect(left.slice(0, 20).join('\n')).toBe('');
    // Where everybody trades in quick bursts it is more often so. With a small share a record takes hours, and here they trade on all that time.
    const often = process.env.TRADER_RECORD_SHARE !== undefined ? 5 : process.env.TRADER_RECORD_QUIET !== undefined ? 15 : 50;
    expect(away.length).toBeLessThan(3 + WORLDS / often);
    if (WORLDS < 450 || process.env.TRADER_RECORD_QUIET !== undefined) return;
    // Some questions are asked once a record at most, so in few worlds chance can leave out one fault or two of them. In some thousand it doesn't.
    const isOften = (question: string): boolean => (met.get(`${question}: right`) ?? 0) >= 3_000;
    expect(unmet.filter((key) => isOften(key.split(':')[0]!))).toEqual([]);
    expect(unmet.length).toBeLessThan(3);
    // A question nobody asks any more has no place on the list.
    expect(asked).toEqual(Object.keys(QUESTIONS));
  },
);
