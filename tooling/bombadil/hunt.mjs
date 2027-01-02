// A hunt: Bombadil plays, each fault it meets is played again and again with fewer steps until only those are left that it takes, and what comes out is a
// list a person can follow, with a picture. Runs on a walk's machine, called by bombadil.mjs for an agent and by tooling/walk/day/bombadil.mjs each night.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { play } from './play.mjs';
import { belongs, RULES, story } from './tested.mjs';

const statesOf = (run) =>
  readFileSync(`${run.out}.jsonl`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((one) => one.metadata);
/** One fault keeps one name over all nights: without what was typed, the amounts, prices and file names that change each time. */
export const nameOf = (rule, says) =>
  `${RULES[rule]?.is ?? rule}${says ? `: ${says}` : ''}`
    .replace(/\(https?:[^)]*\)|https?:\S+/g, '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d[\d.,]*/g, '#')
    .replace(/\s+/g, ' ')
    .slice(0, 140)
    .trim();
const thrown = (states, at) => {
  const of = states.find((s) => s.index === at)?.metadata.snapshots ?? [];
  const all = of.filter((one) => /^uncaughtExceptions|unhandled/i.test(one.name)).flatMap((one) => one.value ?? []);
  return all.map((one) => (typeof one === 'string' ? one : (one.text ?? one.message ?? JSON.stringify(one)))).at(-1) ?? null;
};

const lookOf = (states, at) =>
  states.find((s) => s.index === at)?.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && 'truth' in one.value)
    ?.value;
const sum = (all) => {
  const total = {};
  for (const counts of all) for (const [name, n] of Object.entries(counts)) total[name] = (total[name] ?? 0) + n;
  return total;
};

/**
 * Many short games, each from the same start, as a long one takes too long to make short again. `minutes` of them, and `within` minutes everything is over,
 * the making short too. `into` gets report.md, the faults as JSON and a picture of each. Who may read it is left to the caller.
 */
export async function hunt({ kit, into, minutes = 4, within = 8, game = 1, print = () => {}, ...how }) {
  mkdirSync(into, { recursive: true });
  const ends = Date.now() + within * 60_000;
  const left = () => (ends - Date.now()) / 60_000;
  const games = [];
  const met = new Map();
  for (let played = 0; played < minutes && left() > game + 0.3; played += game) {
    const run = await play({ kit, minutes: game, ...how });
    games.push(run);
    for (const [rule, { at, times }] of Object.entries(run.broken)) {
      const had = met.get(rule);
      if (had) had.games++;
      if (!had || at < had.at) met.set(rule, { run, at, times, games: had?.games ?? 1 });
    }
  }
  for (const [i, run] of games.entries())
    writeFileSync(
      path.join(into, `looks-${i}.json.gz`),
      gzipSync(
        JSON.stringify({
          log: run.log,
          states: statesOf(run).map((one) => ({
            index: one.index,
            action: one.metadata.action,
            snapshots: one.metadata.snapshots
              .filter((x) => x.value && typeof x.value === 'object' && ('truth' in x.value || 'found' in x.value))
              .map((x) => ({ name: x.name, value: x.value })),
          })),
        }),
      ),
    );
  const faults = [];
  for (const [rule, { run, at, times, games: inGames }] of met) {
    const states = statesOf(run);
    const look0 = lookOf(states, at);
    const own = {
      noUnhandledPromiseRejections: look0?.rejected,
      ourStepsWork: look0?.broken,
      waitingEnds: look0?.waiting,
      nothingOfAnother: look0?.strangers?.join(', '),
      unknownIsNoZero: look0?.falseZero,
    };
    const error = own[rule] || thrown(states, at);
    const says = (run.wrong[rule]?.[0] ?? error?.split('\n')[0] ?? '').slice(0, 300);
    const time = Math.min(5, left() / (met.size - faults.length) - 0.3);
    print(RULES[rule]?.private === false ? `shrinking ${rule}` : 'shrinking what is near money');
    const short =
      time < 0.7
        ? { failed: 'no time' }
        : await play({ kit, minutes: time, ...how, trace: run.out, shrink: rule }).catch((e) => ({ failed: kit.why(e) }));
    const small = short.failed || !short.broken[rule] ? null : statesOf(short);
    const end = small ? short.broken[rule].at : at;
    // The last look before it too: after a crash the page stands empty.
    const pictures = [];
    for (const [state, name] of [
      [end - 1, `${rule}-before.jpeg`],
      [end, `${rule}.jpeg`],
    ]) {
      try {
        const shots = path.join(into, '.shots');
        execFileSync(run.bin, ['trace', small ? short.out : run.out, '--state', String(state), '--screenshots', shots, '--json'], {
          stdio: 'ignore',
          maxBuffer: 1 << 28,
        });
        copyFileSync(path.join(shots, `${state}.jpeg`), path.join(into, name));
        rmSync(shots, { recursive: true });
        pictures.push(name);
      } catch {}
    }
    const steps = story(small ?? states, end);
    const look = (small ?? states)
      .find((s) => s.index === end)
      ?.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && 'truth' in one.value)?.value;
    // What was pressed and what left, up to that moment: the judge can be wrong too, and here it shows.
    const upTo = (all) => all.filter((one) => one.at <= (look.truth?.at ?? Infinity)).slice(-6);
    const { log } = small ? short : run;
    const seen = look && {
      yes: upTo(log.yes),
      sent: upTo(log.sent),
      path: look.path,
      strangers: look.strangers,
      positions: look.positions,
      orders: look.orders,
      free: look.free,
      money: { trading: look.equity, wallet: look.walletDollars, everything: look.everything, canSpend: look.canSpend },
      waiting: look.waiting,
      wrongFor: look.wrongFor,
      truth: look.truth,
    };
    faults.push({
      rule,
      name: nameOf(rule, says),
      private: RULES[rule]?.private ?? true,
      says,
      error,
      times,
      games: inGames,
      again: !!small,
      steps: small ? steps : steps.slice(-25),
      why: short.failed ?? null,
      pictures,
      seen,
    });
  }
  const tested = sum(games.map((one) => one.tested));
  const where = how.mood === 'money' ? 'money' : how.size?.[0] < 700 ? 'phone' : 'desk';
  const facts = {
    states: games.reduce((n, one) => n + one.states, 0),
    games: games.length,
    tested,
    untested: Object.keys(tested).filter((rule) => !tested[rule] && belongs(rule, where, how.mood === 'two people')),
    orders: sum(games.map((one) => one.orders)),
    transfers: sum(games.map((one) => one.transfers)),
    people: sum(games.map((one) => one.people)),
    weather: sum(games.map((one) => one.weather)),
    longest: games.reduce((most, one) => {
      for (const [what, n] of Object.entries(one.longest)) most[what] = Math.max(most[what] ?? 0, n);
      return most;
    }, {}),
  };
  const report = [
    faults.length ? `${faults.length} broken` : 'Nothing broken',
    `${facts.states} steps in ${facts.games} games, orders ${JSON.stringify(facts.orders)}, transfers ${JSON.stringify(facts.transfers)}, weather ${JSON.stringify(facts.weather)}`,
    ...(how.mood === 'two people' ? [`People at this browser, in how many games: ${JSON.stringify(facts.people)}`] : []),
    `Put to the test, by rule: ${Object.entries(facts.tested)
      .map(([rule, n]) => `${rule} ${n}`)
      .join(', ')}`,
    `Behind the truth for so many seconds at most: ${JSON.stringify(facts.longest)}`,
    ...(facts.untested.length ? [`NOT TESTED, so nothing is known about them: ${facts.untested.join(', ')}`] : []),
    ...faults.map((f) =>
      [
        `\n## ${RULES[f.rule]?.is ?? f.rule}`,
        `In ${f.games} of ${facts.games} games. ${f.says}`,
        f.again ? 'The shortest way there:' : 'It could not be played again, so these are only the last steps:',
        ...f.steps,
        ...(f.error ? ['', f.error.slice(0, 1200)] : []),
        `Pictures: ${f.pictures.join(', ')}`,
      ].join('\n'),
    ),
  ].join('\n');
  writeFileSync(path.join(into, 'report.md'), report);
  writeFileSync(path.join(into, 'faults.json'), JSON.stringify({ ...facts, faults }, null, 1));
  return { ...facts, faults, report };
}

/** Packs a folder so that only the holder of `pub`'s private key reads it: walks are public, and a fault near money stays ours until it is repaired. */
export function sealed(folder, file, pub = null) {
  execFileSync('bash', ['tooling/ci/sealed.sh', 'seal', folder, file], {
    env: { ...process.env, ...(pub && { SEAL_PUB: pub }) },
    stdio: 'pipe',
  });
  return file;
}
