// After the night: one issue for each fault, by the fault's own name, and a word under it when it came again. `node tooling/bombadil/tell.mjs <folder>`.
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RULES } from './tested.mjs';

/** What the night says, as issues to open and words for the log. No network, so that tell.test.mjs can read it. */
export function news(found, url) {
  const issues = new Map();
  for (const { mood, faults } of found)
    for (const one of faults) {
      const title = one.private ? 'Bombadil found something near money' : `Bombadil: ${one.name}`;
      const had = issues.get(title);
      if (one.private) {
        const line = `- ${RULES[one.rule]?.is ?? one.rule} (${mood})`;
        if (!had) issues.set(title, [line]);
        else if (!had.includes(line)) had.push(line);
      } else if (!had || one.steps.length < had.steps) {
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
  const closing = {
    near: `${url}\n\nThe steps lie in the run's artifacts (\`*.sealed\`). Only the Linux box can open them: \`tooling/ci/sealed.sh open\`. What they say stays off this repository until it is repaired.`,
    open: `${url}\n\nFound by a robot that uses the app in random ways. Steps without a button, like "price: BTC, 1.1", are the weather around it (tooling/bombadil/README.md). See it on your branch: \`node tooling/bombadil/bombadil.mjs --branch <branch>\`.`,
  };
  return {
    issues: [...issues].map(([title, lines]) => ({
      title,
      body: `${lines.join('\n')}\n\n${title.startsWith('Bombadil:') ? closing.open : closing.near}`,
    })),
    untested: Object.keys(tested).filter((rule) => !tested[rule]),
    states: found.reduce((n, one) => n + one.states, 0),
  };
}

if (process.argv[1] === import.meta.filename) {
  const found = globSync(path.join(process.argv[2], '**/found-*.json')).map((file) => JSON.parse(readFileSync(file, 'utf8')));
  const { issues, untested, states } = news(found, process.env.RUN_URL);
  const gh = (...args) => execFileSync('gh', [...args, '-R', process.env.GITHUB_REPOSITORY], { encoding: 'utf8' });
  const open = JSON.parse(
    gh('issue', 'list', '--state', 'open', '--label', 'bug', '--search', 'in:title Bombadil', '--limit', '200', '--json', 'number,title'),
  );
  for (const { title, body } of issues) {
    const had = open.find((one) => one.title === title);
    console.log(had ? `again: #${had.number} ${title}` : `new: ${title}`);
    if (had) gh('issue', 'comment', String(had.number), '--body', `Again tonight.\n\n${body}`);
    else gh('issue', 'create', '--title', title, '--label', 'bug', '--body', body);
  }
  console.log(`${states} steps. Nothing came up for: ${untested.join(', ') || 'no rule, all were tested'}`);
  if (!found.length || states < 1000) throw new Error('the night hardly played, so it says nothing');
  if (untested.length) throw new Error(`no machine met anything these rules judge, so they are blind: ${untested.join(', ')}`);
}
