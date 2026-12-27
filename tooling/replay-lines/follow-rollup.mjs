/**
 * How many of those who keep their old dollars after money has left would have to take the smaller size the app fills in, for the
 * sentence to stay by the rule of `project-state#5691`. The rule and this sum were written down before the run.
 */
import { byChance, ownCheck } from './app-rules-rollup.mjs';

export const RULES = Object.freeze({
  'Safe money, target 25 %': 'safe_25',
  'Safe money, target 50 %': 'safe_50',
  'Safe money, target 75 %': 'safe_75',
  'After a win': 'win',
});
export const WAYS = Object.freeze({
  follow_exact: 'They take exactly what is filled in, three orders long, then their old dollars again',
  follow_less: 'They take it only where it is below what they would have typed, three orders long, then their old dollars again',
  week_exact: 'They take exactly what is filled in until the money is back, seven days at most, then their old dollars again',
  week_less: 'They take it only where it is below what they would have typed, until the money is back, seven days at most, then their old dollars again',
  smaller: 'The smaller size becomes their size for good',
});
const mixed = (a, b, f) => ({
  helped: (1 - f) * a.helped + f * b.helped,
  hurt: (1 - f) * a.hurt + f * b.hurt,
  saved: (1 - f) * a.saved + f * b.saved,
  newlyRuined: (1 - f) * a.newlyRuined + f * b.newlyRuined,
});
/** Helps more than it hurts beyond chance, and doesn't ruin more than it saves: the rule for "stays". */
export const stays = (m) => m.helped > m.hurt && m.newlyRuined <= m.saved && byChance(Math.round(m.helped), Math.round(m.hurt)) < 0.05;
/** In whole percent of those who keep their old dollars. Null: not even if all of them do. */
export function neededShare(same, taken) {
  for (let pct = 0; pct <= 100; pct += 1) if (stays(mixed(same, taken, pct / 100))) return pct;
  return null;
}
/** The machines drawn again a thousand times, always in the same order: how far the number would move with other people. */
export function spread(machines, base, way, draws = 1000) {
  let seed = 20261227;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const sum = () => ({ helped: 0, hurt: 0, saved: 0, newlyRuined: 0 });
  const found = [];
  for (let d = 0; d < draws; d += 1) {
    const [a, b] = [sum(), sum()];
    for (let i = 0; i < machines.length; i += 1) {
      const one = machines[Math.floor(next() * machines.length)];
      for (const key of Object.keys(a)) {
        a[key] += one.arms[`${base}_same`][key];
        b[key] += one.arms[`${base}_${way}`][key];
      }
    }
    found.push(neededShare(a, b) ?? 101);
  }
  found.sort((x, y) => x - y);
  return [found[Math.floor(draws * 0.025)], found[Math.floor(draws * 0.975)]];
}
export function results(sum, machines) {
  return Object.entries(RULES).flatMap(([words, base]) =>
    Object.keys(WAYS).map((way) => {
      const [same, taken] = [sum.arms[`${base}_same`], sum.arms[`${base}_${way}`]];
      return { words, base, way, same, taken, needed: neededShare(same, taken), spread: machines.length > 1 ? spread(machines, base, way) : null };
    }),
  );
}
const say = (pct) => (pct === null || pct > 100 ? 'not even all' : `${pct} %`);
export function renderFollow(sum, machines) {
  const lines = [
    '# How many would have to take the smaller size',
    '',
    `${sum.people} people, ${machines.length} machines. Whoever never heard a sentence and still ended differently: **${ownCheck(sum)}** (must be 0). Left out: ${JSON.stringify(sum.leftOut)}. Looked at: ${JSON.stringify(sum.seen)}. Near the exchange’s own count: ${sum.nearExchange}.`,
    '',
    '| Sentence | What they do | It spoke to | Met a smaller size | Helped / hurt | Saved / newly ruined | Have to follow | 95 of 100 draws |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const row = (words, does, a, needed, range) =>
    lines.push(`| ${words} | ${does} | ${a.spoke} | ${a.suggestedPeople} (${a.suggested} orders) | ${a.helped} / ${a.hurt} | ${a.saved} / ${a.newlyRuined} | ${needed} | ${range} |`);
  let last = null;
  for (const r of results(sum, machines)) {
    if (r.base !== last) row(r.words, 'Same dollars, nobody follows', r.same, '–', '–');
    last = r.base;
    row(r.words, WAYS[r.way], r.taken, say(r.needed), r.spread ? r.spread.map(say).join(' to ') : '–');
  }
  lines.push('', '## Only accounts that end where the exchange says', '');
  for (const [words, base] of Object.entries(RULES))
    for (const way of Object.keys(WAYS)) lines.push(`- ${words}, ${way}: ${say(neededShare(sum.near[`${base}_same`], sum.near[`${base}_${way}`]))}`);
  return lines.join('\n');
}
