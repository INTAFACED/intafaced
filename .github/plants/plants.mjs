// Mistakes put into the code on purpose, one at a time, to see that the random stories find them. Each is guarded against on main.
const L = 'quant/live-run/';
export const REPAIRS = {};
const S = L + 'signal-store.ts',
  R = L + 'signal-runs.ts';
export const PLANTS = {
  Q1: {
    why: '"off" is said from the list of before the stops',
    edits: [[L + 'everything-off.ts', `if (!runs) return known;`, `if (runs !== undefined) return known;\n    if (!runs) return known;`]],
  },
  Q1a: {
    why: 'the last look does not see what began since',
    edits: [[L + 'everything-off.ts', `const runs = await this.withNew(principal, stopped, null);`, `const runs = stopped;`]],
  },
  Q2: {
    why: 'the time in which our process stood still is silence',
    edits: [[R, `at.getTime() - since > Math.max(SILENT`, `Math.max(at.getTime(), this.deps.now().getTime()) - since > Math.max(SILENT`]],
  },
  Q3: {
    why: 'a softer limit forgets that the day is over',
    edits: [
      [
        R,
        `private reachedIn({ reachedAt }: DailyLossRecord, byRuns: Date | null): Date | null {`,
        `private reachedIn({ reachedAt: noted, active }: DailyLossRecord, byRuns: Date | null): Date | null {\n    const reachedAt = active?.mode === 'blocking' ? noted : null;`,
      ],
    ],
  },
  CTRL: { edits: [['venue/account-use.ts', 'return UseRow.array()', 'if (Number(at)) return [];\n  return UseRow.array()']] },
  M1: {
    edits: [
      [S, `if (revision !== read.revision || now.getTime() - read.at.getTime() > FIGURES_LAST_MS) return { is: 'stale' };`, ''],
      [S, `if (!read.isStill({ rule: await limitHeldBy(tx, person), reachedAt: reached_at })) return { is: 'stale' };`, ''],
    ],
  },
  M1a: { edits: [[S, `if (revision !== read.revision || now.getTime()`, `if (now.getTime()`]] },
  M1b: { edits: [[S, `if (!read.isStill({ rule: await limitHeldBy(tx, person), reachedAt: reached_at })) return { is: 'stale' };`, '']] },
  M2: { edits: [[L + 'run-limits.ts', 'if (person.reached) return refuse', 'if (person.reached && !person.reached) return refuse']] },
  M3: { edits: [[R, 'return before !== undefined && now - Math.min(before, since) >= BLIND_MS;', 'return false;']] },
  M4: { edits: [[S, 'const hasNewer = (db: Db) => db`EXISTS (', 'const hasNewer = (db: Db) => db`FALSE AND EXISTS (']] },
  M5: { edits: [[R, 'await this.store.answerSignals(r, { at: this.deps.now(), isOver: false });', '']] },
  F1: {
    edits: [
      [
        'venue/account-use.ts',
        `  const account = { venueId, subAccount };\n  await aloneWith(tx, account);\n  const uses`,
        `  if (intent.kind === 'approve_agent') return;\n  const account = { venueId, subAccount };\n  await aloneWith(tx, account);\n  const uses`,
      ],
    ],
  },
  F2a: {
    edits: [
      [
        R,
        `if (!isLong(Math.max(heard.getTime(), this.notAsked.get(r.runId) ?? 0))) return false;`,
        `if (isLong(heard.getTime())) return true;`,
      ],
    ],
  },
  F2b: { edits: [[L + 'run-permission.ts', `seen?.of === r.agentAddress ? seen : undefined`, `seen`]] },
  F5: { edits: [[L + 'everything-off.ts', ` && !runs.some((one) => one.isLeft)`, ``]] },
  F7a: {
    edits: [
      [
        L + 'strategy-door.ts',
        `if (await signals.stillCloses(position, prepared))`,
        `if (prepared.digest === '' && (await signals.stillCloses(position, prepared)))`,
      ],
    ],
  },
  F7b: {
    edits: [
      [L + 'strategy-door.ts', `return open.some(isThere) ? null : NOTHING_THERE;`, `return open.some(isThere) ? null : null;`],
      [
        'venue/account-use.ts',
        `if ((only === 'nobodys' || only === 'closes') && (await isPassedBy(tx, signing, account)))`,
        `if (only === 'nobodys' && signing.createdAt === null)`,
      ],
    ],
  },
  F7: {
    edits: [
      [
        L + 'strategy-door.ts',
        `if (await signals.stillCloses(position, prepared))`,
        `if (prepared.digest === '' && (await signals.stillCloses(position, prepared)))`,
      ],
      [L + 'strategy-door.ts', `return open.some(isThere) ? null : NOTHING_THERE;`, `return open.some(isThere) ? null : null;`],
      [
        'venue/account-use.ts',
        `if ((only === 'nobodys' || only === 'closes') && (await isPassedBy(tx, signing, account)))`,
        `if (only === 'nobodys' && signing.createdAt === null)`,
      ],
    ],
  },
  F8a: {
    why: 'a start that comes back does not see that another idea had its account meanwhile',
    edits: [[S, `if (later.length > 0) return false;`, ``]],
  },
  F8b: {
    why: 'a start that comes back does not look whether something is open',
    edits: [[L + 'live-runs.ts', `await this.assertNothingOpen(await this.venue(), existing, { ends: existing });`, `await this.venue();`]],
  },
  F8c: { why: 'a start that was ended meanwhile takes an account', edits: [[S, `if (its?.is_over) return 'over' as const;`, ``]] },
  F8: {
    why: 'all three',
    edits: [
      [S, `if (later.length > 0) return false;`, ``],
      [L + 'live-runs.ts', `await this.assertNothingOpen(await this.venue(), existing, { ends: existing });`, `await this.venue();`],
      [S, `if (its?.is_over) return 'over' as const;`, ``],
    ],
  },
  // More of them.
  P1: {
    why: 'a stop does not hold back what is being sent',
    edits: [[S, `r.state IN ('running', 'unknown'))\n        AND NOT EXISTS`, `r.state IS NOT NULL)\n        AND NOT EXISTS`]],
  },
  P1b: {
    why: 'the same, and the switch at the signature does not look either',
    edits: [
      [S, `r.state IN ('running', 'unknown'))\n        AND NOT EXISTS`, `r.state IS NOT NULL)\n        AND NOT EXISTS`],
      [
        'venue/prepared-action-store.ts',
        `if ((await this.stopsIn(locked, userId, switchesOf(by))) !== by.stops) throw new TurnedOff(by);`,
        `if ((await this.stopsIn(locked, userId, switchesOf(by))) === '') throw new TurnedOff(by);`,
      ],
    ],
  },
  P1c: {
    why: 'all three: a stop does not take back what is being sent, and neither the last look nor the signature asks',
    edits: [
      [
        S,
        `WHERE user_id = \${userId} AND run_id = \${runId} AND state = 'admitted' AND NOT reduce_only`,
        `WHERE user_id = \${userId} AND run_id = \${runId} AND state = 'gone' AND NOT reduce_only`,
      ],
      [S, `r.state IN ('running', 'unknown'))\n        AND NOT EXISTS`, `r.state IS NOT NULL)\n        AND NOT EXISTS`],
      [
        'venue/prepared-action-store.ts',
        `if ((await this.stopsIn(locked, userId, switchesOf(by))) !== by.stops) throw new TurnedOff(by);`,
        `if ((await this.stopsIn(locked, userId, switchesOf(by))) === '') throw new TurnedOff(by);`,
      ],
    ],
  },
  P1d: {
    why: 'a stop does not take back what is not sent yet',
    edits: [
      [
        S,
        `WHERE user_id = \${userId} AND run_id = \${runId} AND state = 'admitted' AND NOT reduce_only`,
        `WHERE user_id = \${userId} AND run_id = \${runId} AND state = 'gone' AND NOT reduce_only`,
      ],
    ],
  },
  F9: {
    why: 'an idea opens although the exchange would close it by force before its stop',
    edits: [[L + 'run-limits.ts', `if (alone && !isStopFirst(alone))`, `if (alone && alone.forcedAt === undefined)`]],
  },
  P2: {
    why: 'orders on their way reserve nothing',
    edits: [
      [S, `const reserved = (await this.reservedIn(tx, person))`, `const reserved = (await this.reservedIn(tx, person)).slice(0, 0)`],
    ],
  },
  P3: { why: 'a looser limit holds at once', edits: [[S, 'RAISE_WAITS_MS = 24 * 60 * 60 * 1000', 'RAISE_WAITS_MS = 0']] },
  P4: {
    why: 'no answer counts as refused',
    edits: [
      [
        R,
        `if (!outcome.definite) return { is: 'unknown' };`,
        `if (!outcome.definite) return (await this.store.settle(order, 'refused', this.deps.now()), { is: 'unknown' });`,
      ],
    ],
  },
  P5: {
    why: 'the reached limit is forgotten when the price comes back',
    edits: [
      [
        S,
        'UPDATE trade.quant_run_people SET reached_at = ${at}\n',
        'UPDATE trade.quant_run_people SET reached_at = reached_at + (${at}::timestamptz - ${at}::timestamptz)\n',
      ],
    ],
  },
  P6: {
    why: 'the end of an idea forgets what is on its way',
    edits: [[R, `if (open.length > 0 || !isSettled) return;`, `if (open.length > 0) return;`]],
  },
  P7: {
    why: 'what an idea lost today is not looked at',
    edits: [
      [R, `return made !== null && compare(lost(made), dailyLoss) >= 0;`, `return made === null && compare(lost(ZERO), dailyLoss) >= 0;`],
    ],
  },
  P8: {
    why: 'an entry older than its word may still open',
    edits: [[R, `return age > Math.min(ENTRY_LASTS_MS, terms.intervalMs / 4);`, `return age > ENTRY_LASTS_MS * 60;`]],
  },
  P9: {
    why: 'off is said while an opening is on its way',
    edits: [
      [L + 'live-runs.ts', `const isOnItsWay = isOver && (await this.isOnItsWay(now));`, `const isOnItsWay = false;`],
      [L + 'everything-off.ts', `leftOfRuns.length === 0 &&`, ``],
    ],
  },
  P10: {
    why: 'the permission is not looked at before opening',
    edits: [
      [R, `if (!holdsPermission(r, now)) return void (await this.waitsForPermission(r, terms, { venue, open, hands }));`, ``],
      [R, `if (!holdsPermission(r, this.deps.now())) return null;`, ``],
    ],
  },
  P19: {
    why: 'one test pressed on two devices starts two ideas',
    edits: [
      [S, `if (terms.testId !== null) {`, `if (terms.testId === '') {`],
      [L + 'strategy-door.ts', `run || input.testId === null`, `run || input.testId !== ''`],
    ],
  },
  P10b: {
    why: 'the same, and the exchange does not look either',
    edits: [
      [R, `if (!holdsPermission(r, now)) return void (await this.waitsForPermission(r, terms, { venue, open, hands }));`, ``],
      [R, `if (!holdsPermission(r, this.deps.now())) return null;`, ``],
      [
        L + 'signal-runs.testkit.ts',
        `  const file = new PracticeStore(':memory:');\n`,
        `  const file = new PracticeStore(':memory:');\n  Object.assign(PracticeVenue.prototype, { checkSigner: () => undefined });\n`,
      ],
    ],
  },
  P11: {
    why: 'the stop stands twice as far away as its person chose',
    edits: [
      [
        R,
        `const stop = at(mul(terms.stopPercent, HUNDRED), exitSide);`,
        `const stop = at(mul(terms.stopPercent, mul(TWO, HUNDRED)), exitSide);`,
      ],
    ],
  },
  P17: {
    why: 'no idea ever opens anything',
    edits: [[R, `if (!hands.mayOpen || !this.deps.isOn) return`, `if (!hands.mayOpen || this.deps.isOn) return`]],
  },
  P18: {
    why: 'the permission is gone, and the stop is not asked for its person',
    edits: [[L + 'live-runs.ts', `const isLeft = isClosing || needsThem || `, `const isLeft = isClosing || `]],
  },
  P12: {
    why: 'a move without an answer is asked for once more',
    edits: [['venue/account-use.ts', `WHERE kind = 'sub_account_transfer' AND venue_id`, `WHERE kind = 'none' AND venue_id`]],
  },
  P13: {
    why: 'the day of an idea forgets the one before it',
    edits: [
      [
        R,
        `const own: AccountStands & { readonly day?: Amount } = isNew`,
        `const own: AccountStands & { readonly day?: Amount } = isNew && r.runId === ''`,
      ],
    ],
  },
  P14: {
    why: 'a freeze does not stop what runs',
    edits: [
      [L + 'live-runs.ts', `if (isFrozen === true) return this.freezeStop(run);`, ``],
      [L + 'live-runs.ts', `if (isFrozen !== false)\n`, `if (isFrozen === null)\n`],
    ],
  },
  P15: {
    why: 'stopping waits until the exchange answers',
    edits: [
      [
        L + 'live-runs.ts',
        `if (isSignals) await signals.stop(now, 'user_stop', stops.closes);`,
        `if (isSignals) { await signals.holds(now); await signals.stop(now, 'user_stop', stops.closes); }`,
      ],
    ],
  },
  P16: {
    why: 'any price is taken as the one of midnight',
    edits: [
      [
        'venue/daily-loss.ts',
        `if (last?.openAt.getTime() === end - width) return { price: last.closePrice };`,
        `if (last?.openAt.getTime() === end - width) return { price: last.closePrice };\n  if (!last) return { price: 60000n * 10n ** 18n };`,
      ],
    ],
  },
  B1: {
    why: 'one more pressed on two devices is two more',
    edits: [
      [S, `if (terms.testId !== null) {`, `if (terms.testId !== null && beside.length === 0) {`],
      [L + 'strategy-door.ts', `run || input.testId === null`, `run || input.beside.length > 0 || input.testId === null`],
    ],
  },
  B2: {
    why: 'what an idea began with is guessed later and kept',
    edits: [
      [L + 'live-runs.ts', `if (await this.deps.signals?.store.terms(r)) await this.deps.signals?.beginsWith(r);`, ``],
      [
        R,
        `if (terms && terms.baseline !== null) return terms.baseline;\n    for`,
        `if (terms && terms.baseline !== null) return terms.baseline;\n    if (r.startedAt !== null) return this.noted(r, await madeSinceOpened(venue, accountOf(r)));\n    for`,
      ],
    ],
  },
  B2a: {
    why: 'only not noted at the start',
    edits: [[L + 'live-runs.ts', `if (await this.deps.signals?.store.terms(r)) await this.deps.signals?.beginsWith(r);`, ``]],
  },
  B4: {
    why: 'a permission from before the stop still goes out',
    edits: [
      [
        'venue/account-use.ts',
        `CAN_TRADE.has(its.state) || (its.state === 'stopped'`,
        `CAN_TRADE.has(its.state) || its.state === 'stopped' || (its.state === 'stopped'`,
      ],
    ],
  },
  B4b: {
    why: 'the same, and the door to renewing does not look either',
    edits: [
      [
        'venue/account-use.ts',
        `CAN_TRADE.has(its.state) || (its.state === 'stopped'`,
        `CAN_TRADE.has(its.state) || its.state === 'stopped' || (its.state === 'stopped'`,
      ],
      [
        L + 'live-runs.ts',
        `if (!renewals || !hasUse || run.permission`,
        `if (!renewals || (!hasUse && run.runId === '') || run.permission`,
      ],
    ],
  },
  C1: {
    why: 'a start moves what an earlier try had made ready',
    edits: [
      [
        L + 'strategy-door.ts',
        `if (moved && (moved.amount !== missing ||`,
        `if (moved && moved.amount !== missing) return formatAmount(moved.amount);\n    if (moved && (moved.amount !== missing ||`,
      ],
      [L + 'strategy-door.ts', `if (run?.state !== 'signing') return undefined;`, `if (run !== undefined) return undefined;`],
    ],
  },
  C1a: {
    why: 'the same, and the last question before the money moves stands',
    edits: [
      [
        L + 'strategy-door.ts',
        `if (moved && (moved.amount !== missing ||`,
        `if (moved && moved.amount !== missing) return formatAmount(moved.amount);\n    if (moved && (moved.amount !== missing ||`,
      ],
    ],
  },
  C2: {
    why: 'a freeze waits for the exchange and is forgotten when it is lifted',
    edits: [
      [
        L + 'live-runs.ts',
        `if (this.deps.signals && (await this.isSignals(r))) {`,
        `if (this.deps.signals && r.runId === '' && (await this.isSignals(r))) {`,
      ],
    ],
  },
  B7: {
    why: 'when it was made ready counts instead of when it was signed, so money can not come home',
    edits: [
      [
        'venue/prepared-action-store.ts',
        `signature, GREATEST(signed_at, submitted_at) AS sent_at, last_outcome, guard\n      FROM`,
        `signature, NULL::timestamptz AS sent_at, last_outcome, guard\n      FROM`,
      ],
    ],
  },
  B8: {
    why: 'nobody looks whether the money on it is what they said, before it moves or trades',
    edits: [[L + 'strategy-door.ts', `if (run?.state !== 'signing') return undefined;`, `if (run !== undefined) return undefined;`]],
  },
  B5: {
    why: 'a move home from before is offered again',
    edits: [
      [
        L + 'strategy-door.ts',
        `createdAt.getTime() >= lastSent &&\n        prepared.intent.kind === 'sub_account_transfer'`,
        `prepared.intent.kind === 'sub_account_transfer'`,
      ],
    ],
  },
};
