// Lives one whole life with money and adds everything up after each step. `node ~/.. hand.mjs run`, or any walk: `await live({ t, kit, print })`.
import { day, restartBank, said, until, wait } from './world.mjs';
import { line, start, sum } from './sum.mjs';
import { appKnows, history } from './eyes.mjs';
import { begin, Gap, LIFE } from './parts.mjs';

/** A bad day has two halves, each on its own machine: a machine has nine minutes. The other half goes well there. `bad`: 'first', 'second' or 'all'. */
export async function live({ t, kit, print, steps = LIFE, goes = 'well', bad = 'all', looks = true }) {
  const w = await begin(t, kit);
  w.life = await start(w.me);
  const half = Math.ceil(steps.length / 2);
  const now = (i) => (bad === 'all' || (bad === 'first') === i < half ? goes : 'well');
  const t0 = Date.now();
  // On the screen too: what the app sends arrives, and the first answer to each question of a step never comes back.
  const lost = new Set();
  if (goes === 'lost')
    await t.page.route(/\/api\/(bank|people-pay|trade)\//, async (route) => {
      const one = route.request();
      const at = new URL(one.url()).pathname;
      if (day.is !== 'lost' || one.method() !== 'POST' || lost.has(at)) return route.fallback();
      lost.add(at);
      await route.fetch().catch(() => null);
      return route.abort('connectionreset');
    });
  const faults = [];
  const say = (words) => print(`[${Math.round((Date.now() - t0) / 1000)} s] ${words}`);
  // One gift of a dollar came in before the first look.
  for (const [i, step] of steps.entries()) {
    let s = null;
    day.is = now(i);
    lost.clear();
    const holds = async () => {
      s = await sum(w.me, w.life);
      // While money is between two books one of them may be a moment ahead of the other.
      return s.off === 0n && (step.after?.(s, w) ?? true) && s;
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
    if (s && looks) {
      const wrong = await appKnows(w.me, s);
      if (wrong.length) say(`  THE APP SAYS SOMETHING ELSE  ${wrong.join('; ')}`);
    }
    if (step.tells) w.events.push(step.tells);
  }
  if (looks) {
    const h = await history(w.me, w.events).catch((e) => ({ list: e.message, missing: [], twice: [] }));
    print(`IN THE HISTORY  not there: ${h.missing.join(', ') || 'none'} | more than once: ${h.twice.join(', ') || 'none'}\n${h.list}`);
  }
  print(
    faults.length
      ? `FAULTS\n${faults.join('\n')}`
      : `ONE WHOLE LIFE, AND EVERY STEP ADDS UP. ${steps.length} steps, the day goes ${goes}${bad === 'all' ? '' : ` in its ${bad} half`}${day.cuts ? `, the bank died ${day.cuts} times` : ''}`,
  );
  return { w, faults };
}
export { said, wait };
