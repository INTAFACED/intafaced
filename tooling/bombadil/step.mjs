// What one machine does for bombadil.mjs, as a step of a walk.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hunt, sealed } from './hunt.mjs';
import { PLANTS } from './plants.mjs';
import { PHONE, play } from './play.mjs';

export async function step({ kit, print, job, pub }) {
  const name = job.plants
    ? `plants-${job.plants[0].replace(/\W+/g, '-').slice(0, 30)}`
    : `${job.phone ? 'phone-' : ''}${job.mood.replace(' ', '-')}`;
  const into = path.join(process.env.RUNNER_TEMP, 'hunt', name);
  mkdirSync(into, { recursive: true });
  const key = path.join(into, '..', `${name}.pem`);
  writeFileSync(key, pub);
  if (job.plants) {
    const rows = [];
    for (const plant of job.plants) {
      const { rule } = PLANTS[plant];
      const run = await play({ kit, minutes: 1.3, mood: 'fair', plant, ...(PLANTS[plant].phone && PHONE) });
      rows.push({
        plant,
        rule,
        caught: !!run.broken[rule],
        also: Object.keys(run.broken).filter((one) => one !== rule),
        tested: run.tested[rule] ?? null,
      });
    }
    // Planted by us and the same for everybody, so this may be read by anybody.
    for (const one of rows)
      print(`${one.caught ? 'CAUGHT' : 'MISSED'} ${one.plant} (${one.rule}${one.also.length ? `, and also ${one.also.join(', ')}` : ''})`);
    const missed = rows.filter((one) => !one.caught);
    writeFileSync(path.join(into, 'faults.json'), JSON.stringify({ rows, faults: missed }));
    writeFileSync(
      path.join(into, 'report.md'),
      rows
        .map(
          (one) =>
            `${one.caught ? 'CAUGHT' : 'MISSED'} ${one.plant} (${one.rule}, looked ${one.tested ?? '–'} times${one.also.length ? `, also red: ${one.also.join(', ')}` : ''})`,
        )
        .join('\n'),
    );
  } else {
    const found = await hunt({ kit, into, within: 7.5, ...job, ...(job.phone && PHONE) });
    print(`${found.states} steps, ${found.faults.length} broken`);
  }
  sealed(into, path.join(kit.here.out, `${name}.sealed`), key);
}
