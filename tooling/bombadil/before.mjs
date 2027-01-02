// Before a change goes in that sends, stops or moves money in the app, Bombadil plays it (ci.yml, job `bombadil`). `picks` says whether and where,
// from the feature records: nobody keeps a second list of files. `judge` stops the change only for what it brought itself: what main does as well,
// played on the same machine, is told and stops nobody.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { load, ofFile } from '../features/feature.mjs';

/** What the robot plays: the app, and the services its orders and dollars go through. The pages beside the app it never opens. */
const PLAYED = /^(apps\/customer\/src|services\/svc-trade|packages\/venue-[^/]+)\/.*\.(ts|tsx)$/;
/** The robot itself: one that can't play any more would hold up everybody's change after it. What it finds here stops nobody, as it judges main alike. */
const ROBOT = /^tooling\/bombadil\/[^/]+(?<!\.test)\.(mjs|ts|js)$/;
const SAYS_NOTHING = /\.(test|feature|testkit|property)\.|\/(manual|words|i18n)\//;
const TRADES = ['order', 'protection'];
/** What lies where, what can be spent of it, and what is on its way. */
const DOLLARS = ['balance', 'spendable', 'transfer'];

const beside = ({ states }, folder) =>
  Object.keys(states).filter((state) => states[state].places.some((place) => path.dirname(place.replace(/#.*$/, '')) === folder));

/** The rows of walk/day/bombadil.mjs this change has to pass: none for most. */
export async function picks(files, world = null) {
  const code = files.filter((file) => PLAYED.test(file) && !SAYS_NOTHING.test(file) && existsSync(file));
  const robot = files.some((file) => ROBOT.test(file));
  if (!code.length) return robot ? ['Phone', 'Money rooms'] : [];
  world ??= await load(process.cwd());
  const changed = new Set(
    code.flatMap((file) => {
      const { starts, states } = ofFile(world, file);
      const own = [...states, ...starts.flatMap((one) => one.changes ?? [])];
      // No record names most of the small files that a sum or an order is made of. Such a one works for what its neighbours in the folder work out.
      return own.length || starts.some((one) => one.changes) ? own : beside(world, path.dirname(file));
    }),
  );
  return [
    ...(TRADES.some((one) => changed.has(one)) ? ['Desk', 'Phone'] : robot ? ['Phone'] : []),
    ...(robot || DOLLARS.some((one) => changed.has(one)) ? ['Money rooms'] : []),
  ];
}

/** One sight of it can be the weather. It counts when it was played again, or met in two games. */
export const counts = (fault) => fault.again || fault.games > 1;
/** What a folder's games say, or an end: games that never began are no proof for or against anybody. */
function metIn(folder) {
  const all = existsSync(folder)
    ? globSync('**/faults.json', { cwd: folder }).map((file) => JSON.parse(readFileSync(path.join(folder, file), 'utf8')))
    : [];
  if (!all.length || all.some((one) => one.games < 2))
    throw new Error('fewer than two games were played, so this says nothing about your change: run the job again');
  return all.flatMap((one) => one.faults);
}

/** What this change brought: met in its games and not in those of main. */
export const brought = (here, onMain) => here.filter((fault) => counts(fault) && !onMain.some((one) => one.rule === fault.rule));

if (process.argv[1] === import.meta.filename) {
  const [what, ...rest] = process.argv.slice(2);
  const put = (name, value) => {
    console.log(`${name}=${value}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  };
  if (what === 'picks') {
    const files = execFileSync('git', ['diff', '--name-only', '--no-renames', rest[0], 'HEAD'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    const rows = await picks(files.split('\n').filter(Boolean));
    put('bombadil', rows.length ? JSON.stringify(rows) : '');
  } else if (what === 'met') {
    put('met', metIn(rest[0]).some(counts));
  } else if (what === 'judge') {
    const [here, onMain] = rest.map(metIn);
    const mine = brought(here, onMain);
    const words = (fault) =>
      fault.private ? 'something near money' : `${fault.says || fault.rule} / ${fault.steps.join(' / ')}`.slice(0, 1500);
    for (const fault of here.filter((one) => !mine.includes(one)))
      console.log(
        `::notice title=Bombadil::met, and it stops nobody: ${counts(fault) ? 'main does it too' : 'seen once'}. ${words(fault)}`,
      );
    for (const fault of mine)
      console.log(
        `::error title=Bombadil::your change brought ${words(fault)}. The steps, the amounts and a picture, on the Linux box: node tooling/bombadil/bombadil.mjs night ${process.env.GITHUB_RUN_ID}`,
      );
    process.exitCode = mine.length ? 1 : 0;
  } else throw new Error('picks <base> | met <folder> | judge <folder> <folder of main>');
}
