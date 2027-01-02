// What one machine does for bombadil.mjs, as a step of a walk.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hunt, sealed } from './hunt.mjs';
import { PLANTS } from './plants.mjs';
import { MONEY, PHONE, play, TWO } from './play.mjs';

export async function step({ kit, print, job, pub }) {
  const name = job.plants
    ? `plants-${job.plants[0].replace(/\W+/g, '-').slice(0, 60)}`
    : `${job.phone ? 'phone-' : ''}${job.mood.replace(' ', '-')}`;
  const into = path.join(process.env.RUNNER_TEMP, 'hunt', name);
  mkdirSync(into, { recursive: true });
  const key = path.join(into, '..', `${name}.pem`);
  writeFileSync(key, pub);
  if (job.plants) {
    // The presses are random, so a game may never meet what the rule judges. Whatever was missed is played again while there is time.
    const ends = Date.now() + 7 * 60_000;
    const rows = job.plants.map((plant) => ({
      plant,
      rule: PLANTS[plant].rule,
      caught: false,
      games: 0,
      tested: 0,
      longest: {},
      weather: {},
      also: [],
    }));
    for (let round = 0; round < 4; round++)
      for (const row of rows) {
        // As in a hunt: on the phone a balance is in sight for less of a game.
        const minutes = PLANTS[row.plant].minutes ?? (PLANTS[row.plant].money && PLANTS[row.plant].phone ? 2.3 : 1.3);
        if (row.caught || Date.now() > ends - (minutes * 60 + 32) * 1000) continue;
        const run = await play({
          kit,
          minutes,
          mood: 'fair',
          plant: row.plant,
          ...(PLANTS[row.plant].start && { start: PLANTS[row.plant].start }),
          ...(PLANTS[row.plant].phone && PHONE),
          ...(PLANTS[row.plant].money && MONEY),
          ...(PLANTS[row.plant].two && TWO),
          ...PLANTS[row.plant].begins,
        });
        row.caught = !!(run.broken[row.rule] ?? run.broken[PLANTS[row.plant].or]);
        row.games++;
        if (existsSync(`${run.out}.missed.json`)) copyFileSync(`${run.out}.missed.json`, path.join(into, `missed-${row.games}.json`));
        row.tested += run.tested[row.rule] ?? 0;
        for (const [what, n] of Object.entries(run.weather)) row.weather[what] = (row.weather[what] ?? 0) + n;
        for (const [what, n] of Object.entries(run.longest)) row.longest[what] = Math.max(row.longest[what] ?? 0, n);
        row.also = Object.keys(run.broken).filter((one) => one !== row.rule);
        row.says = row.also.map((one) => run.wrong[one]?.[0] ?? null);
      }
    // Planted by us and the same for everybody, so this may be read by anybody.
    for (const one of rows)
      print(
        `${one.caught ? 'CAUGHT' : 'MISSED'} ${one.plant} (${one.rule}, game ${one.games}${one.also.length ? `, and also ${one.also.join(', ')}` : ''})`,
      );
    const missed = rows.filter((one) => !one.caught);
    writeFileSync(path.join(into, 'faults.json'), JSON.stringify({ rows, faults: missed }));
    writeFileSync(
      path.join(into, 'report.md'),
      rows
        .map(
          (one) =>
            `${one.caught ? 'CAUGHT' : 'MISSED'} ${one.plant} (${one.rule}, game ${one.games}, looked ${one.tested} times, behind for ${JSON.stringify(one.longest)}, weather ${JSON.stringify(one.weather)}${one.also.length ? `, also red: ${one.also.join(', ')}` : ''})`,
        )
        .join('\n'),
    );
  } else {
    const found = await hunt({ kit, into, within: 8.2, ...job, ...(job.phone && PHONE) });
    print(`${found.states} steps, ${found.faults.length} broken`);
  }
  sealed(into, path.join(kit.here.out, `${name}.sealed`), key);
}
