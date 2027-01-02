// Before a change goes in that sends, stops or moves money in the app, Bombadil plays it (ci.yml, job `bombadil`). `picks` says whether and where,
// from the feature records: nobody keeps a second list of files. `judge` stops the change only for what it brought itself: what main does as well, at
// the same presses on the same machine (compare.mjs), is told and stops nobody. What could not be compared stays red and says so.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { load, ofFile } from '../features/feature.mjs';

/** What the robot plays: the app, and the services its orders and dollars go through. The pages beside the app it never opens. */
const PLAYED = /^(apps\/customer\/src|services\/svc-trade|packages\/venue-[^/]+)\/.*\.(ts|tsx)$/;
/** The robot itself: one that can't play any more would hold up everybody's change after it. Main is judged by the same robot. */
const ROBOT = /^tooling\/bombadil\/[^/]+(?<!\.test)\.(mjs|ts|js)$/;
const SAYS_NOTHING = /\.(test|feature|testkit|property)\.|\/(manual|words|i18n)\//;
const TRADES = ['order', 'protection'];
/** What lies where, what can be spent of it, and what is on its way. */
const DOLLARS = ['balance', 'spendable', 'transfer'];

const beside = ({ states }, folder) =>
  Object.keys(states).filter((state) => states[state].places.some((place) => path.dirname(place.replace(/#.*$/, '')) === folder));

/** The rows of walk/day/bombadil.mjs this change has to pass: none for most. */
export async function picks(files, world = null) {
  const exists = world?.exists ?? existsSync;
  const code = files.filter((file) => PLAYED.test(file) && !SAYS_NOTHING.test(file) && exists(file));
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
const filesIn = (folder, name) =>
  existsSync(folder)
    ? globSync(`**/${name}`, { cwd: folder }).map((file) => JSON.parse(readFileSync(path.join(folder, file), 'utf8')))
    : [];
/** What a folder's games say, or an end: games that never began are no proof for or against anybody. */
function metIn(folder) {
  const all = filesIn(folder, 'faults.json');
  if (!all.length || all.some((one) => one.games < 2))
    throw new Error('fewer than two games were played, so this says nothing about your change: run the job again');
  return all.flatMap((one) => one.faults);
}

const SAID = {
  same: 'main does it too, at the same presses',
  held: 'the same presses on main did not bring it',
  other: 'at the same presses main breaks the same rule in another way, so this one is not known there',
  astray: 'NOT COMPARED: main could not be led through the same presses. Nobody knows whether it does this too',
  failed: 'NOT COMPARED: the game on main could not run. Nobody knows whether it does this too',
  'no time': 'NOT COMPARED: there was no time to play it on main. Nobody knows whether it does this too',
  none: 'NOT COMPARED: it never came again at the same presses, so main could not be asked. Nobody knows whether it does this too',
  more: 'main does one of them at the same presses. The same rule was broken in another way in two games, and that was NOT COMPARED',
};
/**
 * What becomes of each fault of a change. `compared`: what main did at the same presses (compare.mjs). `onMain`: what main's own games met, which is told
 * and frees nobody, as the same rule can be broken in many ways.
 */
export function judged(here, compared, onMain) {
  return here.map((fault) => {
    if (!counts(fault)) return { fault, stops: false, how: 'once', why: 'seen once' };
    const on = compared.find((one) => one.rule === fault.rule);
    let how = fault.example ? (on?.verdict ?? 'failed') : 'none';
    // What the example doesn't show was never played on main. One sight of it can be the weather, as everywhere.
    const beside = (fault.names ?? []).flat().filter((one) => !fault.example?.names.includes(one));
    if (how === 'same' && beside.some((one, i) => beside.indexOf(one) !== i)) how = 'more';
    const played = on?.games.filter((one) => one !== 'failed').length ?? 0;
    const tries = played ? ` (played there ${played === 1 ? 'once' : `${played} times`})` : '';
    const met =
      how !== 'same' && onMain.some((one) => one.rule === fault.rule)
        ? ". Main's own games broke this rule too, which may be something else"
        : '';
    return { fault, stops: how !== 'same', how, why: `${SAID[how]}${tries}${met}` };
  });
}

/** The comparison on the run's page, for anybody to read: of what is near money only that it is there. */
export const table = (all) =>
  [
    '### The same presses on your change and on main',
    '',
    '| Met by your change | On main | Stops it |',
    '| --- | --- | --- |',
    ...all.map(
      ({ fault, stops, why }) =>
        `| ${(fault.private ? 'Something near money' : fault.name).replace(/[|<>]/g, ' ')} | ${why} | ${stops ? 'yes' : 'no'} |`,
    ),
    '',
  ].join('\n');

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
    const all = judged(here, filesIn(rest[1], 'compared.json').flat(), onMain);
    const words = (fault) =>
      fault.private ? 'something near money' : `${fault.says || fault.rule} / ${fault.steps.join(' / ')}`.slice(0, 1500);
    for (const { fault, why } of all.filter((one) => !one.stops))
      console.log(`::notice title=Bombadil::met, and it stops nobody: ${why}. ${words(fault)}`);
    for (const { fault, how, why } of all.filter((one) => one.stops))
      console.log(
        `::error title=Bombadil::${how === 'held' ? 'your change brought' : 'this stops your change:'} ${words(fault)}. ${why}. The steps, the amounts and a picture, on the Linux box: node tooling/bombadil/bombadil.mjs night ${process.env.GITHUB_RUN_ID}`,
      );
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table(all));
    process.exitCode = all.some((one) => one.stops) ? 1 : 0;
  } else throw new Error('picks <base> | met <folder> | judge <folder> <folder of main>');
}
