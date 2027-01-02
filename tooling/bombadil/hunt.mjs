// A hunt: Bombadil plays, each fault it meets is played again and again with fewer steps until only those are left that it takes, and what comes out is a
// list a person can follow, with a picture. Runs on a walk's machine, called by bombadil.mjs for an agent and by tooling/walk/day/bombadil.mjs each night.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { play } from './play.mjs';
import { RULES, story } from './tested.mjs';

const statesOf = (run) =>
  readFileSync(`${run.out}.jsonl`, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((one) => one.metadata);
/** One fault keeps one name over all nights: without the amounts, prices and file names that change each time. */
export const nameOf = (rule, says) =>
  `${RULES[rule]?.is ?? rule}${says ? `: ${says}` : ''}`.replace(/\(https?:[^)]*\)|https?:\S+/g, '').replace(/\d[\d.,]*/g, '#').replace(/\s+/g, ' ').slice(0, 140).trim();
const thrown = (states, at) => {
  const of = states.find((s) => s.index === at)?.metadata.snapshots ?? [];
  const all = of.filter((one) => /^uncaughtExceptions|unhandled/i.test(one.name)).flatMap((one) => one.value ?? []);
  return all.map((one) => (typeof one === 'string' ? one : (one.text ?? one.message ?? JSON.stringify(one)))).at(-1) ?? null;
};

/** `into` gets report.md, the faults as JSON and a picture of each. What is left to the caller is who may read it. */
export async function hunt({ kit, into, minutes = 4, shrinkFor = 3, print = () => {}, ...how }) {
  mkdirSync(into, { recursive: true });
  const run = await play({ kit, minutes, ...how });
  const states = statesOf(run);
  const faults = [];
  for (const [rule, { at, times }] of Object.entries(run.broken)) {
    const error = thrown(states, at);
    const says = (run.wrong[rule]?.[0] ?? error?.split('\n')[0] ?? '').slice(0, 300);
    print(`shrinking ${rule}`);
    const short = await play({ kit, minutes: shrinkFor, ...how, trace: run.out, shrink: rule }).catch((e) => ({ failed: kit.why(e) }));
    const small = short.failed || !short.states ? null : statesOf(short);
    const end = small ? (short.broken[rule]?.at ?? small.at(-1).index) : at;
    const shown = small ?? states;
    const picture = `${rule}.jpeg`;
    try {
      const shots = path.join(into, '.shots');
      execFileSync(run.bin, ['trace', small ? short.out : run.out, '--state', String(end), '--screenshots', shots, '--json'], { stdio: 'ignore' });
      copyFileSync(path.join(shots, `${end}.jpeg`), path.join(into, picture));
    } catch {}
    const steps = story(shown, end);
    faults.push({ rule, name: nameOf(rule, says), private: RULES[rule]?.private ?? true, says, error, times, again: !!small, steps: small ? steps : steps.slice(-25), picture });
  }
  const { said: _said, log, out: _out, bin: _bin, broken: _broken, wrong: _wrong, ...facts } = run;
  const report = [
    faults.length ? `${faults.length} broken` : 'Nothing broken',
    `${facts.states} steps, orders ${JSON.stringify(facts.orders)}, weather ${JSON.stringify(facts.weather)}`,
    `Put to the test, by rule: ${Object.entries(facts.tested).map(([rule, n]) => `${rule} ${n}`).join(', ')}`,
    ...(facts.untested.length ? [`NOT TESTED, so nothing is known about them: ${facts.untested.join(', ')}`] : []),
    ...faults.map((f) =>
      [`\n## ${RULES[f.rule]?.is ?? f.rule}`, f.says, f.again ? 'The shortest way there:' : 'It could not be played again, so these are only the last steps:', ...f.steps, ...(f.error ? ['', f.error.slice(0, 1200)] : []), `Picture: ${f.picture}`].join('\n'),
    ),
  ].join('\n');
  writeFileSync(path.join(into, 'report.md'), report);
  writeFileSync(path.join(into, 'faults.json'), JSON.stringify({ ...facts, faults, sent: log.sent }, null, 1));
  return { ...facts, faults, report };
}

/** Packs a folder so that only the holder of `pub`'s private key reads it: walks are public, and a fault near money stays ours until it is repaired. */
export function sealed(folder, file, pub = null) {
  execFileSync('bash', ['tooling/ci/sealed.sh', 'seal', folder, file], { env: { ...process.env, ...(pub && { SEAL_PUB: pub }) }, stdio: 'pipe' });
  return file;
}
