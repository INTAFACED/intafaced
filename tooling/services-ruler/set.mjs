// The whole set as it is served, two versions of it beside each other on one machine: they live through the same minutes of the same
// market, and what is timed runs one after the other.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const DIR = process.env.RULER_PAIR;
const ME = process.env.RULER_NAME;
const until = async (name) => {
  for (const end = Date.now() + 15 * 60_000; !fs.existsSync(path.join(DIR, name)); await wait(20)) {
    if (fs.existsSync(path.join(DIR, 'failed'))) throw new Error('the other version failed');
    if (Date.now() > end) throw new Error(`nobody wrote ${name}`);
  }
};
const tell = (name) => fs.writeFileSync(path.join(DIR, name), '');
export const failed = () => tell('failed');
/** Both have come this far. */
export async function meet(name) {
  tell(`${name}.${ME}`);
  await Promise.all(['before', 'after'].map((who) => until(`${name}.${who}`)));
}
/** One after the other, `before` first. */
export async function inTurn(name, work) {
  await meet(`${name}-ready`);
  if (ME === 'after') await until(`${name}-done.before`);
  const got = await work();
  tell(`${name}-done.${ME}`);
  await until(`${name}-done.after`);
  return got;
}

export async function freshStarts({ stack, STATE, result, say, save, startCost }) {
  result.fresh = [];
  for (let i = 0; i < 3; i++)
    result.fresh.push(
      await inTurn(`fresh-${i}`, async () => {
        const env = { LOCAL_STACK_STATE: `${STATE}-fresh-${i}` };
        const timeline = {};
        // What this checkout has built is known to its first copy only; the ones GitHub and the testers start are told, and so is this.
        fs.mkdirSync(env.LOCAL_STACK_STATE, { recursive: true, mode: 0o700 });
        fs.copyFileSync(path.join(STATE, 'build-stamp.json'), path.join(env.LOCAL_STACK_STATE, 'build-stamp.json'));
        const { ms, said } = await stack(['start', '--no-admin'], env, timeline);
        const cost = startCost(env.LOCAL_STACK_STATE);
        await stack(['stop'], env);
        fs.rmSync(env.LOCAL_STACK_STATE, { recursive: true, force: true });
        if (i !== 1) say(JSON.stringify(timeline), '\n', said);
        return { ms, cpuMs: cost };
      }),
    );
  say('a new copy starts', JSON.stringify(result.fresh));
  if (process.env.RULER_MODE === 'set') await wait(70_000);
  save();
}

export async function againStarts({ result, stack, startCost, STATE, running, memory, round, sum, save }, times) {
  result.restarts = [];
  for (let i = 0; i < times; i++)
    result.restarts.push(
      await inTurn(`again-${i}`, async () => {
        await stack(['stop']);
        const timeline = {};
        const { ms } = await stack(['start', '--no-admin'], {}, timeline);
        return { ms, cpuMs: startCost(STATE), timeline };
      }),
    );
  const procs = running();
  await meet('memory');
  await wait(40_000);
  result.memory = memory(procs);
  result.memoryTotalMb = round(sum(Object.fromEntries(Object.entries(result.memory).map(([n, m]) => [n, m.pssMb]))), 0);
  save();
  return procs;
}

export async function wholeSet(k) {
  const { result, say, save, window, running, measureQuestions, questions, t, kit, fresh } = k;
  let procs = running();
  await t.page.goto('about:blank');
  await meet('quiet');
  await wait(20_000);
  const quiet = [];
  for (let i = 0; i < 3; i++) (await meet(`quiet-${i}`), quiet.push(await window(procs, 45)));
  await t.page.goto(`${kit.PUBLIC}/trade/futures`);
  await t.settle();
  await meet('desk');
  await wait(10_000);
  const desk = [];
  for (let i = 0; i < 3; i++) (await meet(`desk-${i}`), desk.push(await window(procs, 45)));
  await t.page.goto('about:blank');
  Object.assign(result, { quiet, desk });
  save();
  result.questions = await inTurn('questions', async () => (await fresh(), measureQuestions(questions, procs)));
  save();
  procs = await againStarts(k, 3);
  await meet('last-quiet');
  result.lastQuiet = await window(procs, 45);
  save();
  say(JSON.stringify({ ...result, questions: undefined }, null, 1));
}
