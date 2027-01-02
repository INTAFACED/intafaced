// Lives one whole life with money and adds everything up after each step. step.mjs prints what starts it on a test machine.
import { day, restartBank, said, until, wait } from './world.mjs';
import { line, start, sum } from './sum.mjs';
import { appKnows, history, listKnows, promisesKnow } from './eyes.mjs';
import { begin, Gap, LIFE } from './parts.mjs';
import { SAVINGS } from './savings.mjs';

/** What a call asks, whichever payment it is about: a payment pressed again has a new id, and its answers were lost once already. */
export const question = (url) => new URL(url).pathname.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, ':id');

/** A bad day has two halves, each on its own machine: a machine has nine minutes. What comes before it goes well there, and what comes after it is left out. `bad`: 'first', 'second' or 'all'.
 * `faults`: what doesn't hold. `missing`: what this run should have seen and couldn't. Only with both empty did the day pass. */
export async function live({ t, kit, print, steps = LIFE, goes = 'well', bad = 'all', looks = true }) {
  const w = await begin(t, kit);
  w.life = await start(w.me);
  const half = Math.ceil(steps.length / 2);
  const now = (i) => (bad === 'all' || (bad === 'first') === i < half ? goes : 'well');
  const t0 = Date.now();
  // On the screen too: what the app sends arrives and is answered, and the first answer to each question of a step breaks off on its way back.
  const lost = new Set();
  let broke = 0;
  if (goes === 'lost') {
    const line = await w.me.t.page.context().newCDPSession(w.me.t.page);
    line.on('Fetch.requestPaused', ({ requestId, request, responseStatusCode }) => {
      const at = question(request.url);
      const breaks = day.is === 'lost' && request.method === 'POST' && responseStatusCode && !lost.has(at);
      if (breaks) {
        lost.add(at);
        broke++;
      }
      line
        .send(
          breaks ? 'Fetch.failRequest' : 'Fetch.continueRequest',
          breaks ? { requestId, errorReason: 'ConnectionReset' } : { requestId },
        )
        .catch(() => {});
    });
    const patterns = ['bank', 'people-pay', 'trade'].map((x) => ({ urlPattern: `*/api/${x}/*`, requestStage: 'Response' }));
    await line.send('Fetch.enable', { patterns });
  }
  const faults = [],
    missing = [];
  let explained = 0,
    looked = 0,
    unlisted = 0,
    otherwise = 0;
  const say = (words) => print(`[${Math.round((Date.now() - t0) / 1000)} s] ${words}`);
  // One gift of a dollar came in before the first look.
  const lived = steps.filter((x, i) => (bad === 'first' ? i < half : bad === 'all' || i >= half || !x.apart));
  for (const step of lived) {
    let s = null;
    day.is = now(steps.indexOf(step));
    lost.clear();
    const holds = async () => {
      s = await sum(w.me, w.life);
      // While money is between two books one of them may be a moment ahead of the other.
      return s.off === 0n && ((await step.after?.(s, w)) ?? true) && s;
    };
    // On a bad day the bank also dies while the person is on the screen, and whoever sees nothing happen looks at their money and presses again.
    const dies = day.is === 'restart' ? wait(500 + Math.random() * 6000).then(() => (day.cuts++, restartBank())) : null;
    const press = async (left) => {
      try {
        await step.run(w);
      } catch (e) {
        if (e instanceof Gap || day.is === 'well' || !left) throw e;
        say(`again  ${step.name}: ${String(e.message).slice(0, 200)}`);
        if (step.after && (await until(step.name, holds, { seconds: 20, every: 1000 }).catch(() => null))) return;
        await press(left - 1);
      }
    };
    try {
      await press(2);
    } catch (e) {
      if (e instanceof Gap) {
        await dies;
        missing.push(`${step.name}: ${e.message}`);
        say(`NOT THERE YET  ${step.name}: ${e.message}`);
        continue;
      }
      faults.push(`${step.name}: ${String(e.message).slice(0, 500)}`);
      say(`FAILED  ${step.name}: ${String(e.message).slice(0, 700)}`);
    }
    await dies;
    await until(step.name, holds, { seconds: step.seconds ?? 45, every: 1000 }).catch((e) => {
      faults.push(`${step.name}: ${s ? line(s) : e.message}`);
    });
    if (s) say(`${s.off === 0n ? 'ok ' : 'OFF'}  ${step.name} | ${line(s)}`);
    if (s && looks && day.is === goes) {
      const list = await listKnows(w.me, () => sum(w.me, w.life));
      if (list.wrong) say(`  ACTIVITY SAYS SOMETHING ELSE  ${list.wrong}`);
      else if (list.there) explained++;
      else unlisted++;
      looked++;
      const owed = await promisesKnow(w.me, () => sum(w.me, w.life));
      if (owed.length) {
        faults.push(`${step.name}: the receipts say something else: ${owed.join('; ')}`);
        say(`  THE RECEIPTS SAY SOMETHING ELSE  ${owed.join('; ')}`);
      }
      const app = await appKnows(w.me, () => sum(w.me, w.life), { ask: async () => (s.parts.savings ? w.me.saves('/overview') : null) });
      if (list.wrong || app.wrong.length) otherwise++;
      if (app.wrong.length) {
        say(`  THE APP SAYS SOMETHING ELSE  ${app.wrong.join('; ')}`);
        print(`  its own words then: ${app.words}`);
        if (app.beside) print(`  what the savings service said then: ${JSON.stringify(app.beside).slice(0, 1200)}`);
        await w.me.t.snap(`app-${lived.indexOf(step) + 1}`).catch(() => {});
      }
    }
    if (step.tells) w.events.push(step.tells);
  }
  if (looks && bad !== 'first') {
    const h = await history(w.me, w.events).catch((e) => void missing.push(`the history: ${e.message}`));
    if (h)
      print(`IN THE HISTORY  not there: ${h.missing.join(', ') || 'none'} | more than once: ${h.twice.join(', ') || 'none'}\n${h.list}`);
  }
  if (explained) print(`ACTIVITY EXPLAINED SPENDING TO THE CENT after ${explained} of the ${looked} steps that could run`);
  else if (looked > unlisted) print('ACTIVITY NEVER EXPLAINED SPENDING');
  else print('ACTIVITY AND SPENDING WERE NOT COMPARED');
  if (unlisted) missing.push(`Activity has no list to compare with Spending after ${unlisted} of ${looked} steps`);
  if (faults.length) print(`FAULTS\n${faults.join('\n')}`);
  if (missing.length) print(`INCOMPLETE, THIS IS NOT A WHOLE RUN. Not seen:\n${missing.join('\n')}`);
  if (!faults.length && !missing.length) {
    const what = bad !== 'all' ? 'HALF A LIFE' : looks ? 'ONE WHOLE LIFE' : 'ONLY THE SUMS OF A LIFE';
    const part = bad === 'all' ? '' : ` in its ${bad} half, ${steps.length - lived.length} steps left out`;
    const lostOnes = broke ? `, ${broke} answers to the screen were lost` : '';
    const cuts = day.cuts ? `, the bank died ${day.cuts} times` : '';
    const but = otherwise ? `. Activity or the app said something else after ${otherwise} steps, see above` : '';
    print(`${what}, AND EVERY STEP ADDS UP. ${lived.length} steps, the day goes ${goes}${part}${lostOnes}${cuts}${but}`);
  }
  return { w, faults, missing };
}
/** The day of somebody whose waiting dollars earn. */
export const savings = (o) => live({ ...o, steps: SAVINGS });
export { said, wait };
