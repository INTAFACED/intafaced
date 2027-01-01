/**
 * Counts and verdicts for `app-rules.mjs`. Only sums leave a machine: no person, no address, no single amount.
 * The verdicts' rules stand in `project-state#5691`, written down before the first run. Nothing here chooses between arms.
 */
import { APP_RULE_ARMS, DAY_ARMS, FIRST_ORDER_ARMS, FOLLOW_ARMS, NEAR_ARMS, ROOM_ARMS, verdictOf } from './app-rules.mjs';
import { abs, toStatNumber, ZERO } from './money.mjs';

export const SENTENCES = Object.freeze({
  safe: { words: 'Safe money still in trading. Move it out?', insurance: true },
  day: { words: 'The day’s loss, and the offer of a limit', insurance: true },
  win: { words: 'After a win: move a third out?', insurance: false },
  loss: { words: 'How much can you lose? (the first order ever)', insurance: true },
});
const ARMS = [...APP_RULE_ARMS, ...FIRST_ORDER_ARMS];
const JANUARY = [...ROOM_ARMS, ...DAY_ARMS, ...NEAR_ARMS];
/** Shares of the money there when it first spoke, in percent. 5 is an edge, so "less than 5 %" is counted and not read off a curve. */
export const PCT = [1, 1.5, 2, 3, 4, 5, 6, 7.5, 10, 15, 20, 30, 50, 75, 100, 200];
export const PER20 = [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20];
/** What somebody has in the end, in percent of what they had when it first spoke. */
export const LEFT = [0, 1, 5, 10, 20, 30, 40, 50, 60, 75, 100, 150, 200, 400];
const binOf = (edges, v) => {
  let i = 0;
  while (i < edges.length && v > edges[i]) i += 1;
  return i;
};
export const middleOf = (edges, counts) => {
  const all = counts.reduce((a, b) => a + b, 0);
  if (all === 0) return null;
  let left = all / 2;
  for (let i = 0; i < counts.length; i += 1) {
    if (counts[i] >= left && counts[i] > 0) {
      const lo = i === 0 ? 0 : edges[i - 1];
      const hi = i < edges.length ? edges[i] : edges.at(-1);
      return lo + (hi - lo) * (left / counts[i]);
    }
    left -= counts[i];
  }
  return edges.at(-1);
};

const emptyArm = () => ({
  people: 0,
  spoke: 0,
  times: 0,
  helped: 0,
  hurt: 0,
  same: 0,
  richer: 0,
  poorer: 0,
  ruinedWithout: 0,
  ruinedWithoutAmongSpoken: 0,
  ruinedWithAmongSpoken: 0,
  saved: 0,
  newlyRuined: 0,
  forcedSaved: 0,
  forcedNew: 0,
  silentButDifferent: 0,
  /** Orders for which the app filled in a smaller size and they took it, and people who met one. */
  suggested: 0,
  suggestedPeople: 0,
  unsurePeople: 0,
  blockedPeople: 0,
  stopped: 0,
  capped: 0,
  larger: 0,
  silent: {},
  change: '0',
  helpedPct: Array(PCT.length + 1).fill(0),
  hurtPct: Array(PCT.length + 1).fill(0),
  per20: Array(PER20.length + 1).fill(0),
  /** Only of those who lost it all without the sentence: what they have in the end without it and with it. */
  leftWithout: Array(LEFT.length + 1).fill(0),
  leftWith: Array(LEFT.length + 1).fill(0),
  /** The same of those who lost it all only with the sentence. */
  leftNew: Array(LEFT.length + 1).fill(0),
  /** Only by money: more than half of all theirs gone in one day. */
  halfSaved: 0,
  halfNew: 0,
  bySize: {},
});
export const createRollup = () => ({
  kind: 'app_rules_v1',
  shards: 1,
  people: 0,
  firstOrders: 0,
  seen: {},
  bySize: {},
  byFate: {},
  leftOut: {},
  nearExchange: 0,
  /** People who took out a quarter or more themselves, by how most of their times went on. */
  tookOut: { same: 0, smaller: 0, even: 0, times: { same: 0, smaller: 0 } },
  /** The first three sentences again, only on accounts whose rebuilt end fits the exchange's own count. */
  near: Object.fromEntries([...APP_RULE_ARMS, ...FOLLOW_ARMS, ...JANUARY].map((a) => [a.id, emptyArm()])),
  arms: Object.fromEntries([...ARMS, ...FOLLOW_ARMS, ...JANUARY].map((a) => [a.id, emptyArm()])),
});
export const count = (into, key, by = 1) => {
  into[key] = (into[key] ?? 0) + by;
};

export function foldWalk(rollup, id, walk, { orders, size }, arm = rollup.arms[id]) {
  if (walk.silent) {
    count(arm.silent, walk.silent);
    return;
  }
  arm.people += 1;
  const pct = (toStatNumber(abs(walk.change)) / Math.max(1e-9, toStatNumber(walk.base))) * 100;
  if (walk.ruinedReal) arm.ruinedWithout += 1;
  arm.per20[binOf(PER20, (walk.spoken * 20) / Math.max(1, orders))] += 1;
  if (walk.spoken === 0) {
    if (walk.change !== ZERO || walk.ruined !== walk.ruinedReal || walk.forced !== walk.forcedReal) arm.silentButDifferent += 1;
    return;
  }
  arm.spoke += 1;
  arm.times += walk.spoken;
  arm.suggested += walk.suggested ?? 0;
  if (walk.suggested > 0) arm.suggestedPeople += 1;
  if (walk.unsure > 0) arm.unsurePeople += 1;
  if (walk.blocked > 0) arm.blockedPeople += 1;
  if (walk.stopped) arm.stopped += 1;
  if (walk.capped) arm.capped += 1;
  if (walk.larger) arm.larger += 1;
  arm.change = String(BigInt(arm.change) + walk.change);
  if (walk.change > ZERO) arm.richer += 1;
  if (walk.change < ZERO) arm.poorer += 1;
  const by = (arm.bySize[size] ??= { spoke: 0, helped: 0, hurt: 0, saved: 0, newlyRuined: 0 });
  by.spoke += 1;
  const says = verdictOf(walk);
  arm[says] += 1;
  if (says !== 'same') {
    by[says] += 1;
    arm[says === 'helped' ? 'helpedPct' : 'hurtPct'][binOf(PCT, pct)] += 1;
  }
  if (walk.ruinedReal) {
    arm.ruinedWithoutAmongSpoken += 1;
    const share = (end) => (toStatNumber(end) / Math.max(1e-9, toStatNumber(walk.base))) * 100;
    arm.leftWithout[binOf(LEFT, share(walk.endReal))] += 1;
    arm.leftWith[binOf(LEFT, share(walk.end))] += 1;
  }
  if (walk.ruined) arm.ruinedWithAmongSpoken += 1;
  if (walk.ruinedReal && !walk.ruined) {
    arm.saved += 1;
    by.saved += 1;
  }
  if (!walk.ruinedReal && walk.ruined) {
    arm.newlyRuined += 1;
    arm.leftNew[binOf(LEFT, (toStatNumber(walk.end) / Math.max(1e-9, toStatNumber(walk.base))) * 100)] += 1;
    by.newlyRuined += 1;
  }
  if (walk.halfReal && !walk.half) arm.halfSaved += 1;
  if (!walk.halfReal && walk.half) arm.halfNew += 1;
  if (walk.forcedReal && !walk.forced) arm.forcedSaved += 1;
  if (!walk.forcedReal && walk.forced) arm.forcedNew += 1;
}

const joinInto = (a, b) => {
  for (const [k, v] of Object.entries(b)) {
    if (k === 'kind') continue;
    if (k === 'change') a[k] = String(BigInt(a[k] ?? '0') + BigInt(v));
    else if (Array.isArray(v)) a[k] = v.map((x, i) => x + (a[k]?.[i] ?? 0));
    else if (typeof v === 'object' && v !== null) a[k] = joinInto(a[k] ?? {}, v);
    else a[k] = (a[k] ?? 0) + v;
  }
  return a;
};
export const mergeRollups = (all) => all.reduce((sum, one) => joinInto(sum, one), { kind: 'app_rules_v1' });

/** How often a coin would give a difference at least this big, both ways. */
export function byChance(a, b) {
  const n = a + b;
  if (n === 0) return 1;
  const most = Math.max(a, b);
  let log = -n * Math.LN2;
  let sum = 0;
  for (let k = 0; k <= n; k += 1) {
    if (k > 0) log += Math.log(n - k + 1) - Math.log(k);
    if (k >= most) sum += Math.exp(log);
  }
  return Math.min(1, 2 * sum);
}

export const LEAST_PEOPLE = 1000;
export const LEAST_SPOKEN = 100;
export function verdictFor(arm, insurance) {
  if (arm.people < LEAST_PEOPLE || arm.spoke < LEAST_SPOKEN) return 'too few';
  const chance = byChance(arm.helped, arm.hurt) < 0.05;
  const better = chance && arm.helped > arm.hurt;
  const worse = chance && arm.hurt > arm.helped;
  if (better && arm.newlyRuined <= arm.saved) return 'stays';
  const under5 = arm.hurtPct.slice(0, PCT.indexOf(5) + 1).reduce((a, b) => a + b, 0);
  if (insurance && !worse && arm.saved >= 10 && arm.saved >= 2 * arm.newlyRuined && under5 * 2 > arm.hurt) return 'stays';
  if (worse || arm.newlyRuined > arm.saved) return 'goes out';
  return 'not proven';
}
export function verdicts(rollup) {
  return Object.fromEntries(
    Object.entries(SENTENCES).map(([id, { insurance }]) => {
      const each = ARMS.filter((a) => a.sentence === id).map((a) => [a.id, verdictFor(rollup.arms[a.id], insurance)]);
      const all = new Set(each.map(([, v]) => v));
      return [id, { verdict: all.size === 1 ? [...all][0] : 'can’t be judged from public answers', each: Object.fromEntries(each) }];
    }),
  );
}
export const ownCheck = (rollup) => Object.values(rollup.arms).reduce((sum, a) => sum + a.silentButDifferent, 0);

export function render(rollup) {
  const told = verdicts(rollup);
  const f = (v, n = 1) => (v === null ? '–' : v.toFixed(n));
  const lines = [
    '# The app’s own rules on real accounts',
    '',
    `${rollup.people} people for sentences 1 to 3, ${rollup.firstOrders} first orders for 4, ${rollup.shards} machines. Whoever never heard a sentence and still ended differently: **${ownCheck(rollup)}** (must be 0).`,
    `Rebuilt end within 5 % of the exchange's own last count: ${rollup.nearExchange} of ${rollup.people}. Left out before counting: ${JSON.stringify(rollup.leftOut)}. Looked at: ${JSON.stringify(rollup.seen)}.`,
    `Size: ${JSON.stringify(rollup.bySize)}. How it went for them: ${JSON.stringify(rollup.byFate)}.`,
    '',
  ];
  for (const [id, { words }] of Object.entries(SENTENCES)) {
    lines.push(`## ${words}: ${told[id].verdict}`, '');
    lines.push(
      '| Arm | People | It spoke to | Times | per 20 orders, middle | Helped / hurt (over 1 %) | by chance | Richer / poorer at all | Lost it all among them, without → with | Saved / newly ruined | Hurt pay, middle | Helped gain, middle | Verdict |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    );
    for (const { id: arm } of ARMS.filter((a) => a.sentence === id)) {
      const a = rollup.arms[arm];
      lines.push(
        `| \`${arm}\` | ${a.people} | ${a.spoke} | ${a.times} | ${f(middleOf(PER20, a.per20), 2)} | ${a.helped} / ${a.hurt} | ${byChance(a.helped, a.hurt).toExponential(1)} | ${a.richer} / ${a.poorer} | ${a.ruinedWithoutAmongSpoken} → ${a.ruinedWithAmongSpoken} | ${a.saved} / ${a.newlyRuined} | ${f(middleOf(PCT, a.hurtPct))} % | ${f(middleOf(PCT, a.helpedPct))} % | ${told[id].each[arm]} |`,
      );
    }
    lines.push('');
    for (const { id: arm } of ARMS.filter((a) => a.sentence === id)) {
      const a = rollup.arms[arm];
      lines.push(
        `- \`${arm}\`: whoever lost it all without it ends with ${f(middleOf(LEFT, a.leftWithout))} % without and ${f(middleOf(LEFT, a.leftWith))} % with it (middle); by size ${JSON.stringify(a.bySize)}; unsure ${a.unsurePeople}, held back ${a.blockedPeople}, stopped ${a.stopped}, capped ${a.capped}, larger than theirs ${a.larger}, not asked ${JSON.stringify(a.silent)}`,
      );
    }
    lines.push('');
  }
  const n = rollup.tookOut;
  lines.push('## How people really trade on after taking out a quarter or more', '');
  lines.push(`Nearer to the old size: ${n.same} people. Nearer to the size in proportion: ${n.smaller}. Even: ${n.even}. Times: ${JSON.stringify(n.times)}.`, '');
  lines.push('## Only accounts that end where the exchange says', '', '| Arm | It spoke to | Helped / hurt | by chance | Saved / newly ruined |', '| --- | ---: | ---: | ---: | ---: |');
  for (const [arm, a] of Object.entries(rollup.near))
    lines.push(`| \`${arm}\` | ${a.spoke} | ${a.helped} / ${a.hurt} | ${byChance(a.helped, a.hurt).toExponential(1)} | ${a.saved} / ${a.newlyRuined} |`);
  return lines.join('\n');
}
