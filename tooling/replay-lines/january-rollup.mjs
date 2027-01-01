/**
 * The verdicts of the run of January 2027, by the rule written down in `project-state#5691` before it. The people from the front of the list only
 * choose how much room stays in trading; the people from its end, whom nothing was chosen on, judge it.
 */
import { DAY_ARMS, NEAR_ARMS, ROOM_ARMS, ROOMS } from './app-rules.mjs';
import { byChance, LEFT, middleOf, ownCheck, PCT, PER20, verdictFor } from './app-rules-rollup.mjs';

const SAFE = ['safe_25', 'safe_50', 'safe_75'];
const READINGS = ['same', 'smaller'];
/** All readings say the same, or it can't be judged. */
export const together = (all) => (new Set(all).size === 1 ? all[0] : 'can’t be judged');
const roomVerdicts = (sum, bases, room, insurance) =>
  bases.flatMap((base) => READINGS.map((after) => verdictFor(sum.arms[`${base}_room${room}_${after}`], insurance)));
/** The one that leaves the least room, and so moves the most, of those that stay in every reading. Null: none does. */
export const choose = (sum, bases, insurance) =>
  [...ROOMS].sort((a, b) => b - a).find((room) => roomVerdicts(sum, bases, room, insurance).every((v) => v === 'stays')) ?? null;

export function januaryVerdicts(front, end) {
  const money = (bases, insurance) => {
    const room = choose(front, bases, insurance);
    return {
      today: together(bases.flatMap((base) => READINGS.map((after) => verdictFor(end.arms[`${base}_${after}`], insurance)))),
      room,
      withRoom: room === null ? 'none chosen' : together(roomVerdicts(end, bases, room, insurance)),
    };
  };
  const both = (id) => [front, end].map((sum) => verdictFor(sum.arms[id], true));
  const day = (offers) => together(DAY_ARMS.filter((a) => a.offers === offers).flatMap((a) => both(a.id)));
  return {
    safe: money(SAFE, true),
    win: money(['win'], false),
    day_both: day('both'),
    day_lost: day('lost'),
    near: Object.fromEntries(NEAR_ARMS.map((a) => [a.id, together(both(a.id))])),
  };
}

const n = (v, d = 1) => (v === null ? '–' : v.toFixed(d));
export function renderJanuary(front, end, machines) {
  const lines = ['# The app’s sentences on real accounts, January 2027', ''];
  for (const [name, sum] of [['Front of the list (chooses)', front], ['End of the list (judges)', end]])
    lines.push(
      `- **${name}:** ${sum.people} people, ${sum.shards} machines. Own check **${ownCheck(sum)}** (must be 0). Near the exchange’s own count: ${sum.nearExchange}. Left out: ${JSON.stringify(sum.leftOut)}. Looked at: ${JSON.stringify(sum.seen)}. Size: ${JSON.stringify(sum.bySize)}. How it went: ${JSON.stringify(sum.byFate)}.`,
    );
  lines.push('', '```json', JSON.stringify(januaryVerdicts(front, end), null, 1), '```', '');
  const insurance = (id) => !id.startsWith('win');
  const ids = Object.keys(end.arms).filter((id) => end.near[id] && end.arms[id].people > 0);
  for (const [name, sum] of [['End of the list (judges)', end], ['Front of the list (chooses)', front]]) {
    lines.push(
      `## ${name}`,
      '',
      '| Arm | Spoke to | Times | per 20 orders, middle | Helped / hurt | by chance | Saved / newly ruined | Only by money: saved / new | Hurt pay, middle | Helped gain, middle | Newly ruined keep, middle | Verdict | Near the exchange: helped / hurt, saved / new |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
    );
    for (const id of ids) {
      const [a, b] = [sum.arms[id], sum.near[id]];
      lines.push(
        `| \`${id}\` | ${a.spoke} | ${a.times} | ${n(middleOf(PER20, a.per20), 2)} | ${a.helped} / ${a.hurt} | ${byChance(a.helped, a.hurt).toExponential(1)} | ${a.saved} / ${a.newlyRuined} | ${a.halfSaved} / ${a.halfNew} | ${n(middleOf(PCT, a.hurtPct))} % | ${n(middleOf(PCT, a.helpedPct))} % | ${n(middleOf(LEFT, a.leftNew))} % | ${verdictFor(a, insurance(id))} | ${b.helped} / ${b.hurt}, ${b.saved} / ${b.newlyRuined} |`,
      );
    }
    lines.push('');
  }
  lines.push(`${machines} machines, rooms ${ROOMS.join(', ')}, ${ROOM_ARMS.length + DAY_ARMS.length + NEAR_ARMS.length + 10} readings.`);
  return lines.join('\n');
}
