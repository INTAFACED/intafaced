// Lives one whole life with money and adds everything up after each step. `node ~/.. hand.mjs run`, or any walk: `await live({ t, kit, print })`.
import { said, until, wait } from './world.mjs';
import { line, start, sum } from './sum.mjs';
import { begin, Gap, LIFE } from './parts.mjs';

export async function live({ t, kit, print, steps = LIFE, before = async () => {}, about = '' }) {
  const w = await begin(t, kit);
  w.life = await start(w.me);
  const t0 = Date.now();
  const faults = [];
  const say = (words) => print(`[${Math.round((Date.now() - t0) / 1000)} s] ${words}`);
  // One gift of a dollar came in before the first look.
  for (const step of steps) {
    let s = null;
    try {
      await before(step, w);
      await step.run(w);
    } catch (e) {
      if (e instanceof Gap) {
        say(`NOT THERE YET  ${step.name}: ${e.message}`);
        continue;
      }
      faults.push(`${step.name}: ${String(e.message).slice(0, 500)}`);
      say(`FAILED  ${step.name}: ${String(e.message).slice(0, 700)}`);
    }
    const good = async () => {
      s = await sum(w.me, w.life);
      // While money is between two books one of them may be a moment ahead of the other.
      return s.off === 0n && (step.after?.(s, w) ?? true) && s;
    };
    await until(step.name, good, { seconds: step.seconds ?? 45, every: 1000 }).catch((e) => {
      faults.push(`${step.name}: ${s ? line(s) : e.message}`);
    });
    if (s) say(`${s.off === 0n ? 'ok ' : 'OFF'}  ${step.name}${about} | ${line(s)}`);
  }
  print(faults.length ? `FAULTS\n${faults.join('\n')}` : `ONE WHOLE LIFE, AND EVERY STEP ADDS UP. ${steps.length} steps`);
  return { w, faults };
}
export { said, wait };
