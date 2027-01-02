// What a run really looked at. A rule that never met what it judges is as green as one that holds, so a run counts for each rule how often it was put to
// the test, and a rule at 0 is "not tested", never "fine".
const of = (state, key) => state.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && key in one.value)?.value ?? null;
const some = (list) => (list?.length ?? 0) > 0;

/** For each rule, what a state has to hold for the rule to have said something about it. */
const MET = {
  positionsAreReal: (l) => l.positions && some(l.truth?.positions),
  ordersAreReal: (l) => l.orders && some(l.truth?.orders),
  talliesAreReal: (l) => l.tallies?.positions !== null && some(l.truth?.positions),
  stopsAreReal: (l) => some(l.positions) && l.truth?.orders.some((o) => o.role === 'stop_loss' && !o.waits),
  availableIsReal: (l) => l.free !== null && l.truth?.free && l.truth.free !== l.truth.total,
  reviewedIsSent: (l) => l.review !== null,
  noExitWithoutTrade: (l) => l.truth?.orders.some((o) => o.reduceOnly),
  exitsPointOut: (l) => l.truth?.orders.some((o) => o.reduceOnly && !o.waits) && some(l.truth?.positions),
  waitingEnds: (l) => l.waiting !== null,
};

export function told(states, { sent, yes, weather }) {
  const looks = states.map((state) => of(state, 'truth')).filter(Boolean);
  const accepted = sent.filter((one) => one.went.startsWith('accepted'));
  const tested = Object.fromEntries(Object.entries(MET).map(([rule, met]) => [rule, looks.filter(met).length]));
  tested.sentOnlyAfterYes = accepted.length;
  tested.sentWithStopHasStop = accepted.filter((one) => JSON.stringify(one.intent ?? '').includes('stop_loss')).length;
  const broken = {};
  for (const state of states)
    for (const one of state.metadata.violations) {
      const rule = one.name ?? one.property ?? 'a rule without a name';
      (broken[rule] ??= { times: 0, at: state.index, says: JSON.stringify(one.violation ?? one).slice(0, 900) }).times++;
    }
  // What the judge said in words, each thing once: the rule's own answer holds only that it was broken.
  const wrong = {};
  for (const l of looks) for (const one of l.truth?.wrong ?? []) (wrong[one.rule] ??= new Set()).add(one.what);
  const fates = {};
  for (const one of sent) fates[one.went] = (fates[one.went] ?? 0) + 1;
  const skies = {};
  for (const one of weather) skies[one.kind] = (skies[one.kind] ?? 0) + 1;
  return { states: states.length, tested, untested: Object.keys(tested).filter((rule) => !tested[rule]), broken, wrong: Object.fromEntries(Object.entries(wrong).map(([rule, all]) => [rule, [...all].slice(0, 5)])), orders: fates, presses: yes.length, weather: skies };
}

const name = (f) => f?.accessible_name || f?.text_content || f?.test_id || f?.tag || '';
/** One step in the words of somebody who repeats it by hand. */
export function step(action) {
  if (action === null || action === undefined) return 'Open the page';
  if (typeof action === 'string') return action;
  const [[kind, it]] = Object.entries(action);
  if (kind === 'Custom') return `${it.name}${it.arguments?.length ? `: ${it.arguments.join(', ')}` : ''}`;
  if (kind === 'Click' || kind === 'DoubleClick') return `${kind === 'Click' ? 'Press' : 'Press twice'} "${name(it.fingerprint).slice(0, 60)}"`;
  if (kind === 'TypeText') return `Type "${it.text}"`;
  if (kind === 'PressKey') return `Key ${{ 13: 'Enter', 27: 'Escape', 191: '/' }[it.code] ?? String.fromCharCode(it.code)}`;
  return kind;
}
export const story = (states, upTo = Infinity) => states.filter((s) => s.index <= upTo).map((s) => `${s.index}. ${step(s.metadata.action)}`);
