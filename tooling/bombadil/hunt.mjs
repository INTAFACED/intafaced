// A hunt: Bombadil plays, each fault it meets is played again and again with fewer steps until only those are left that it takes, and what comes out is a
// list a person can follow, with a picture. Runs on a walk's machine, called by bombadil.mjs for an agent and by tooling/walk/day/bombadil.mjs each night.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { plain } from './compare.mjs';
import { play } from './play.mjs';
import { beganAt, core, likely, pressed, shorten } from './shorten.mjs';
import { amountsOf, belongs, reached, RULES, shortStory, story } from './tested.mjs';
import { STARTS } from './world.mjs';

const statesOf = (run) =>
  readFileSync(`${run.out}.jsonl`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((one) => one.metadata);
const called = (rule, says) => plain(`${RULES[rule]?.is ?? rule}${says ? `: ${says}` : ''}`);
/** One fault keeps one name over all nights. */
export const nameOf = (rule, says) => called(rule, says).slice(0, 140).trim();
const thrown = (states, at) => {
  const of = states.find((s) => s.index === at)?.metadata.snapshots ?? [];
  const all = of.filter((one) => /^uncaughtExceptions|unhandled/i.test(one.name)).flatMap((one) => one.value ?? []);
  return all.map((one) => (typeof one === 'string' ? one : (one.text ?? one.message ?? JSON.stringify(one)))).at(-1) ?? null;
};

const lookOf = (states, at) =>
  states.find((s) => s.index === at)?.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && 'truth' in one.value)
    ?.value;
/** What the page itself says about a broken rule that the judge has no words for. */
function errorOf(states, rule, at) {
  const look = lookOf(states, at);
  const own = {
    noUnhandledPromiseRejections: look?.rejected,
    ourStepsWork: look?.broken,
    waitingEnds: look?.waiting,
    nothingOfAnother: look?.strangers?.join(', '),
    unknownIsNoZero: look?.falseZero,
  };
  return own[rule] || thrown(states, at);
}
/** Everything that broke this rule in one game, each in whole plain words: one rule forbids many things. */
function namesIn(run, rule, states = statesOf(run)) {
  const error = errorOf(states, rule, run.broken[rule].at)?.split('\n')[0];
  const all = run.wrong[rule]?.length ? run.wrong[rule] : [error ?? ''];
  return [...new Set(all.map((says) => called(rule, says)))];
}
/** Whether what a rule judges is wrong in this state, even if not yet for long enough to count. */
const wrongIn = (rule) => (state) => {
  const look = state.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && 'truth' in one.value)?.value;
  const { as } = RULES[rule] ?? {};
  return !!(look?.truth?.soon?.includes(rule) || (as && look?.wrongFor[as] > 0) || (rule === 'waitingEnds' && look?.waits > 0));
};
/** Plays a fault again with fewer and fewer presses. `run` is the shortest game that still showed it, `list` its presses, `seconds` how long it then took. */
async function shortest({ kit, rule, met, minutes, how }) {
  const ends = Date.now() + minutes * 60_000;
  const left = () => (ends - Date.now()) / 60_000;
  const wrong = wrongIn(rule);
  // An order is judged within a moment. What moves dollars is read off the chain, and an error can be the answer to something that was asked some seconds ago.
  const quiet = RULES[rule]?.private === false ? 8000 : rule === 'onItsWayOnce' ? 18_000 : RULES[rule]?.in?.includes('money') ? 9000 : 3000;
  let [best, failed] = [null, null];
  const tries = [];
  const tried = async (list) => {
    const began = Date.now();
    const one = { list, rule, as: RULES[rule]?.as ?? null, quiet };
    const run = await play({ kit, ...how, minutes: Math.min(2, left()), again: one }).catch((e) => void (failed = kit.why(e)));
    tries.push(`${list.length} presses: ${run?.broken[rule] ? 'there' : 'not there'}, ${Math.round((Date.now() - began) / 1000)} s`);
    if (!run?.broken[rule]) return null;
    const now = statesOf(run);
    const end = run.broken[rule].at;
    const from = beganAt(now, end, wrong);
    const made = pressed(now, from);
    const time = (index) => now.find((s) => s.index === index).metadata.timestamp;
    if (!best || made.length < best.list.length) best = { run, list: made, quiet, seconds: (time(end) - time(from)) / 1e6 };
    return made;
  };
  const lists = met.map(({ run, at }) => {
    const states = statesOf(run);
    return pressed(states, beganAt(states, at, wrong));
  });
  lists.sort((a, b) => a.length - b.length);
  await shorten(lists, tried, () => left() > 0.4, likely, core);
  return { ...best, tries, failed: best ? null : (failed ?? (tries.length ? 'it did not come again' : 'no time')) };
}

/** Plays an example of another version once (compare.mjs). `how`: the room, the size and the mood it was met in. */
export async function playExample({ kit, how, minutes, example }) {
  const { list, rule, as, quiet, start } = example;
  const run = await play({ kit, ...how, minutes, start, again: { list, rule, as, quiet } });
  const states = statesOf(run);
  const broke = run.broken[rule];
  return {
    names: broke ? namesIn(run, rule, states) : [],
    made: pressed(states, broke ? beganAt(states, broke.at, wrongIn(rule)) : Infinity),
    ended: run.ended,
  };
}
const sum = (all) => {
  const total = {};
  for (const counts of all) for (const [name, n] of Object.entries(counts)) total[name] = (total[name] ?? 0) + n;
  return total;
};

/**
 * Where the games of a night begin: first where the last night came least, by the situations each start is there for, then round all the others, and the
 * three it came least to once more. `last`: how many games met each situation then. Null: nobody knows, so they go round as they stand in the table.
 */
export function startsAfter(last) {
  const all = Object.keys(STARTS);
  if (!last) return all;
  const came = (start) =>
    STARTS[start].reaches.reduce((sum, what) => sum + Math.min(last[what] ?? 0, 20), 0) / STARTS[start].reaches.length;
  const least = all.toSorted((a, b) => came(a) - came(b));
  return [...least, ...least.slice(0, 3)];
}

/**
 * report.md: first each fault in a line, then how the hunt went, then each with its steps. It says amounts, so it is sealed wherever a fault is near money, and
 * the line with them is made here alone: a fault itself doesn't carry it, as some of those go on to found-*.json.
 */
export function reportOf(facts, faults, mood) {
  const title = (f) => RULES[f.rule]?.is ?? f.rule;
  const amounts = (f) => amountsOf(f.rule, f.seen, facts.phone);
  return [
    faults.length ? `${faults.length} broken` : 'Nothing broken',
    ...faults.map((f) => `- ${title(f)}. ${amounts(f) ?? f.says}`.trim()),
    `${facts.states} steps in ${facts.games} games, orders ${JSON.stringify(facts.orders)}, transfers ${JSON.stringify(facts.transfers)}, weather ${JSON.stringify(facts.weather)}`,
    ...(mood === 'two people' ? [`People at this browser, in how many games: ${JSON.stringify(facts.people)}`] : []),
    `Put to the test, by rule: ${Object.entries(facts.tested)
      .map(([rule, n]) => `${rule} ${n}`)
      .join(', ')}`,
    `Began at ${facts.starts.join(', ')}. ${reached([facts])}`,
    `Behind the truth for so many seconds at most: ${JSON.stringify(facts.longest)}`,
    ...(facts.anew
      ? [
          `Began with new people, as those before could no longer trade, had taken their dollars out or never got a game to begin: ${facts.anew} of ${facts.games} games`,
        ]
      : []),
    ...(Object.keys(facts.held).length ? [`Told to ask again later: ${JSON.stringify(facts.held)}`] : []),
    ...(facts.untested.length ? [`NOT TESTED, so nothing is known about them: ${facts.untested.join(', ')}`] : []),
    ...faults.map((f) =>
      [
        `\n## ${title(f)}`,
        ...(amounts(f) ? [amounts(f)] : []),
        `In ${f.games} of ${facts.games} games, this one began at "${f.start}". ${f.says}`,
        f.again ? 'The shortest way there:' : 'It could not be played again, so these are only the last steps:',
        ...f.steps,
        ...(f.error ? ['', f.error.slice(0, 1200)] : []),
        `Pictures: ${f.pictures.join(', ')}`,
      ].join('\n'),
    ),
  ].join('\n');
}

/**
 * Many short games, as a long one takes too long to make short again. Each begins at the next of `starts`, the first at number `from`, or all at `start`. `minutes` of them, and `within` minutes everything is over,
 * the making short too. `into` gets report.md, the faults as JSON and a picture of each. Who may read it is left to the caller.
 */
export async function hunt({
  kit,
  into,
  minutes = 4,
  within = 8,
  print = () => {},
  start = null,
  starts = start ? [start] : startsAfter(null),
  from = 0,
  ...how
}) {
  // On the phone one page lies over the other, so a balance is out of sight for most of a game, and its rule needs some 16 seconds of it in calm weather.
  const game = how.mood === 'money' && how.size?.[0] < 700 ? 2 : 1;
  mkdirSync(into, { recursive: true });
  const ends = Date.now() + within * 60_000;
  const left = () => (ends - Date.now()) / 60_000;
  const games = [];
  const met = new Map();
  for (let played = 0; played < minutes && left() > game + 0.3; played += game) {
    const run = await play({ kit, minutes: game, ...how, start: starts[(from + games.length) % starts.length] });
    games.push(run);
    // Every step of every game: where the time went, and which doors nobody found.
    appendFileSync(path.join(into, 'steps.txt'), `# game ${games.length}\n${story(statesOf(run)).join('\n')}\n`);
    for (const [rule, { at, times }] of Object.entries(run.broken)) {
      const had = met.get(rule);
      const all = [...(had?.all ?? []), { run, at }];
      met.set(rule, !had || at < had.at ? { run, at, times, all } : { ...had, all });
    }
  }
  const faults = [];
  for (const [rule, { run, at, times, all }] of met) {
    const states = statesOf(run);
    const error = errorOf(states, rule, at);
    const says = (run.wrong[rule]?.[0] ?? error?.split('\n')[0] ?? '').slice(0, 300);
    const time = Math.min(5, left() / (met.size - faults.length) - 0.3);
    print(RULES[rule]?.private === false ? `shrinking ${rule}` : 'shrinking what is near money');
    // The same presses say nothing at another beginning, so only the games that began where this one did are played again, and from there.
    const same = all.filter((one) => one.run.start === run.start);
    const short = await shortest({ kit, rule, met: same, minutes: time, how: { ...how, start: run.start } });
    const small = short.run ? statesOf(short.run) : null;
    const end = small ? short.run.broken[rule].at : at;
    // The last look before it too: after a crash the page stands empty.
    const pictures = [];
    for (const [state, name] of [
      [end - 1, `${rule}-before.jpeg`],
      [end, `${rule}.jpeg`],
    ]) {
      try {
        const shots = path.join(into, '.shots');
        execFileSync(run.bin, ['trace', small ? short.run.out : run.out, '--state', String(state), '--screenshots', shots, '--json'], {
          stdio: 'ignore',
          maxBuffer: 1 << 28,
        });
        copyFileSync(path.join(shots, `${state}.jpeg`), path.join(into, name));
        rmSync(shots, { recursive: true });
        pictures.push(name);
      } catch {}
    }
    const steps = small ? shortStory(short.list, short.seconds) : story(states, end);
    const look = (small ?? states)
      .find((s) => s.index === end)
      ?.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && 'truth' in one.value)?.value;
    // What was pressed and what left, up to that moment: the judge can be wrong too, and here it shows.
    const upTo = (all) => all.filter((one) => one.at <= (look.truth?.at ?? Infinity)).slice(-6);
    const { log } = small ? short.run : run;
    const seen = look && {
      yes: upTo(log.yes),
      sent: upTo(log.sent),
      path: look.path,
      strangers: look.strangers,
      positions: look.positions,
      folded: look.folded,
      orders: look.orders,
      free: look.free,
      leaving: look.leaving,
      noCoins: look.noCoins,
      money: { trading: look.equity, wallet: look.walletDollars, everything: look.everything, canSpend: look.canSpend },
      waiting: look.waiting,
      wrongFor: look.wrongFor,
      unseen: look.unseen,
      truth: look.truth,
    };
    faults.push({
      rule,
      name: nameOf(rule, says),
      private: RULES[rule]?.private ?? true,
      says,
      error,
      times,
      games: all.length,
      start: run.start,
      again: !!small,
      // For main, before a change goes in (compare.mjs): the presses, and what each of its games found wrong under this rule.
      example: small && {
        rule,
        list: short.list,
        as: RULES[rule]?.as ?? null,
        quiet: short.quiet,
        start: run.start,
        names: namesIn(short.run, rule, small),
      },
      names: all.map((one) => namesIn(one.run, rule)),
      steps: small ? steps : steps.slice(-25),
      tries: short.tries,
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
    phone: how.size?.[0] < 700,
    starts: games.map((one) => one.start),
    situations: sum(games.map((one) => one.situations)),
    tested,
    untested: Object.keys(tested).filter((rule) => !tested[rule] && belongs(rule, where, how.mood === 'two people')),
    orders: sum(games.map((one) => one.orders)),
    transfers: sum(games.map((one) => one.transfers)),
    people: sum(games.map((one) => one.people)),
    weather: sum(games.map((one) => one.weather)),
    anew: games.filter((one) => one.anew).length,
    held: Object.fromEntries(
      games
        .flatMap((one) => Object.entries(one.log.held))
        .map(([path, { times, seconds }]) => [path.replace('/api/', ''), `${times} in a game, ${seconds} s`]),
    ),
    longest: games.reduce((most, one) => {
      for (const [what, n] of Object.entries(one.longest)) most[what] = Math.max(most[what] ?? 0, n);
      return most;
    }, {}),
  };
  const report = reportOf(facts, faults, how.mood);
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
