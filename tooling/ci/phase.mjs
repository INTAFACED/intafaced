// How much a change waits for: the one switch (project-state decision PR #5549). Until the launch the app holds no real money
// and has no testers from outside, so a change goes in after its fast checks, and the long ones run on main behind it.
//   'building'  no browser walks, no desk frame and only the money rooms in KEPT_ROOMS before the merge; no second round
//               because main moved; the review stops only what REVIEW.md names; the beta moves after the short walk.
//   'launch'    all of that is back. It is the first step of launch hardening, before any real money moves.
// Any other word is as strict as 'launch'. In both, these stay before the merge: exact amounts, no order sent twice, nobody
// sees another person's data, no leaked key, and a beta that can't reach real money.
export const PHASE = 'building';
export const building = PHASE === 'building';

// Parts of ci.yml's Money rooms: the money screen's sums, and the buy sheet, whose test that a double click or a lost answer
// sends one order has no faster twin.
export const ALL_ROOMS = ['1', '2', '3', '4', '5', '6'];
export const KEPT_ROOMS = ['2, 3']; // both on one machine
/** The jobs of a CI run on main that only came after the merge: red, each gets its repair, and holds up nothing behind it. */
const LATE = /^(?:Money rooms \(|Perp desk frame \(|Money browser checks$)/;
const RED = new Set(['failure', 'timed_out', 'cancelled']);
/** Whether the beta takes a version without this job: a late one, unless it is a room that also ran before the merge. */
const KEPT = KEPT_ROOMS.flatMap((part) => part.split(', '));
const roomsIn = (name) => /^Money rooms \((.+)\/\d+\)$/.exec(name)?.[1].split(', ') ?? [];
export const betaMayPass = (name) => LATE.test(name) && !roomsIn(name).some((room) => KEPT.includes(room));
export const onlyLateRed = (jobs, early = building) => {
  const red = jobs.filter((j) => RED.has(j.conclusion));
  return early && red.length > 0 && red.every((j) => LATE.test(j.name));
};
