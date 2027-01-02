// After the night: one issue for each fault, by the fault's own name, and a word under it when it came again. `node tooling/bombadil/tell.mjs <folder>`.
// After the check of a change that it let through, the same for what stopped nobody, with its number in `CHANGE` (bombadil-play.yml).
// The label `regression` starts a repair on our own machines. A fault on the screen counts once it was played again or met twice: one single sight of it
// only stands in the log. An error that nobody caught is never the weather, so that counts at once. One near money always counts, and this repository never
// hears which rule it broke.
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { came, reached } from './tested.mjs';

const ALWAYS = ['noUncaughtExceptions', 'noUnhandledPromiseRejections'];

/**
 * What anybody may read of a hunt's faults, for found-*.json: the whole of one on the screen, and of one near money only that it is there.
 * What the exchange held at that moment (`seen`) stays out of both kinds: it also says what the judge thought of the orders.
 */
export const forAnybody = (faults) => [
  ...faults.filter((one) => !one.private).map(({ seen: _ours, example: _presses, names: _all, ...one }) => one),
  ...(faults.some((one) => one.private) ? [{ private: true }] : []),
];

/** What the night says, as issues to open and words for the log. No network, so that tell.test.mjs can read it. */
export function news(found, url, change = null) {
  const issues = new Map();
  const once = [];
  for (const { mood, phone, faults } of found)
    for (const one of faults) {
      const title = one.private ? 'Bombadil found something near money' : `Bombadil: ${one.name}`;
      const had = issues.get(title);
      if (one.private) {
        const lines = had ?? [
          'What the app shows or sends about money was not what the exchange holds, an order went another way than it was confirmed, or somebody saw what belongs to another person. To meet it:',
          '',
        ];
        const again = `- \`node tooling/bombadil/bombadil.mjs --mood "${mood}"${phone ? ' --phone' : ''} --minutes 5 --machines 6\``;
        issues.set(title, lines.includes(again) ? lines : [...lines, again]);
      } else if (!one.again && one.games < 2 && !ALWAYS.includes(one.rule)) once.push(`${one.name} (${mood})`);
      else if (!had || one.steps.length < had.steps) {
        const way = one.again ? 'The shortest way there:' : 'It could not be played again, so these are only the last steps before it:';
        issues.set(
          title,
          Object.assign(
            [
              one.says,
              '',
              way,
              '',
              ...one.steps.map((step) => `- ${step}`),
              ...(one.error ? ['', '```', one.error.slice(0, 1500), '```'] : []),
            ],
            { steps: one.steps.length },
          ),
        );
      }
    }
  const tested = {};
  for (const { tested: counts } of found) for (const [rule, n] of Object.entries(counts)) tested[rule] = (tested[rule] ?? 0) + n;
  const night = url?.split('/').at(-1);
  const closing = {
    near: `${url}\n\nWhat it was, with the steps, the amounts and a picture, opens on our Linux box alone: \`node tooling/bombadil/bombadil.mjs night ${night}\`. Look there first: what was pressed, what left and what the exchange held stand side by side, so it shows whether the app or the robot is wrong. The lines above play the same again, on six machines for about 12 minutes: use them to see that a repair holds. Which rule it is, the steps and the amounts stay off this repository until it is repaired: they belong into project-state.`,
    open: `${url}\n\nFound by a robot that uses the app in random ways. Steps without a button, like "price: BTC, 1.1", are the weather around it (tooling/bombadil/README.md). See it on your branch: \`node tooling/bombadil/bombadil.mjs --branch <branch>\`.`,
  };
  return {
    issues: [...issues].map(([title, lines]) => ({
      title,
      body: `${change ? `Seen while #${change} was checked. It stopped nothing, as it came once or main does it too, so look whether that change brought it.\n\n` : ''}${lines.join('\n')}\n\n${title.startsWith('Bombadil:') ? closing.open : closing.near}`,
    })),
    once,
    untested: Object.keys(tested).filter((rule) => !tested[rule]),
    states: found.reduce((n, one) => n + one.states, 0),
  };
}

if (process.argv[1] === import.meta.filename) {
  const found = globSync(path.join(process.argv[2], '**/found-*.json')).map((file) => JSON.parse(readFileSync(file, 'utf8')));
  const change = process.env.CHANGE || null;
  const { issues, once, untested, states } = news(found, process.env.RUN_URL, change);
  // First, so that the next night can read it whatever else goes wrong: it begins where this one came least.
  console.log(reached(found));
  if (found.length) writeFileSync(path.join(process.argv[2], 'reached.json'), JSON.stringify(came(found)));
  const gh = (...args) => execFileSync('gh', [...args, '-R', process.env.GITHUB_REPOSITORY], { encoding: 'utf8' });
  const open = JSON.parse(
    gh(
      'issue',
      'list',
      '--state',
      'open',
      '--label',
      'regression',
      '--search',
      'in:title Bombadil',
      '--limit',
      '200',
      '--json',
      'number,title',
    ),
  );
  for (const { title, body } of issues) {
    const had = open.find((one) => one.title === title);
    console.log(had ? `again: #${had.number} ${title}` : `new: ${title}`);
    if (had) gh('issue', 'comment', String(had.number), '--body', `${change ? 'Again.' : 'Again tonight.'}\n\n${body}`);
    else gh('issue', 'create', '--title', title, '--label', 'regression', '--body', body);
  }
  for (const name of once) console.log(`seen once and not again: ${name}`);
  console.log(`${states} steps. Nothing came up for: ${untested.join(', ') || 'no rule, all were tested'}`);
  // A check is short, and whoever brought the change has read already what it didn't reach.
  if (change) process.exit(0);
  if (!found.length || states < 1000) throw new Error('the night hardly played, so it says nothing');
  if (untested.length) throw new Error(`no machine met anything these rules judge, so they are blind: ${untested.join(', ')}`);
}
