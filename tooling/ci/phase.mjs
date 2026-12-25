// How much a change waits for: the one switch (project-state decision PR #5549). Until the launch the app holds no real money
// and has no testers from outside, so a change goes in after its fast checks, and the long ones run on main behind it.
//   'building'  no browser walks before the merge; no second round because main moved; the review stops only what REVIEW.md
//               names; the beta moves after the short walk.
//   'launch'    all of that is back. It is the first step of launch hardening, before any real money moves.
// The old app's screens left with their own checks (project-state decision PR #5630). Any other word is as strict as 'launch'. In both, these stay before the merge: exact amounts, no order sent twice, nobody
// sees another person's data, no leaked key, and a beta that can't reach real money.
export const PHASE = 'building';
export const building = PHASE === 'building';
