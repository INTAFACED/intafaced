import { describe, expect, it } from 'vitest';
import { isKeyForbiddenScope, type Principal } from '@intafaced/auth';
import { mountRecord } from './procedure-mount.js';
import type { ProcedureRecord } from './procedure.js';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { onlyThePersonLoosens, router, type Context } from './trpc.js';

/** Where a person's own limits and the warnings about them live. */
const WHERE = new Set<string>(['svc-trade', 'svc-notify']);

/**
 * Looked at one by one when this rule began: a program's key may make these calls, and none of them loosens a limit or silences a warning about
 * one. A new call is never added here: it says `keys` in its own record.
 */
const LOOKED_AT = new Set(
  `
  notify.markAllRead notify.markRead notify.notify.answerWait notify.notify.cancelAlert notify.notify.createAlert notify.notify.createAlerts
  notify.notify.createWait notify.notify.createWatch notify.notify.createWatchlistAlert notify.notify.deleteAlert notify.notify.setAlertActive
  notify.notify.stopWatchlistAlert notify.notify.updateAlert notify.scans.remove notify.scans.setActive notify.scans.watch
  notify.telegram.setProfitTarget notify.verifyTarget
  trade.accountControls.change trade.accountCopy.forget trade.accountCopy.read trade.bots.recurring.create trade.bots.recurring.pause
  trade.bots.recurring.resume trade.bots.recurring.submitPermission trade.bots.recurring.terminate trade.bots.recurring.update
  trade.journal.afterLoss trade.keptMonths.keep trade.notes.write trade.otc.convertQuote trade.otc.settle trade.ownAgents.plan.save
  trade.ownAgents.plan.start trade.ownAgents.plan.stop trade.practiceRuns.add trade.replay.own trade.rfq.accept trade.sharedTrades.share
  trade.strategyRuns.endAlertKey trade.strategyRuns.stop trade.strategyRuns.stopEverything trade.venueAction.release trade.venueAction.settle
  trade.venueConvert.resolveUnanswered
  `
    .trim()
    .split(/\s+/),
);

const changes = (r: ProcedureRecord) => (r.transport === 'trpc' ? r.kind === 'mutation' : r.method === 'POST');

function aKeyReaches({ access }: ProcedureRecord): boolean {
  if (access.caller === 'signedIn') return true;
  if (access.caller === 'anyScope') return !access.scopes.every(isKeyForbiddenScope);
  return access.caller === 'scope' && access.ownSession === undefined && !isKeyForbiddenScope(access.scope);
}

const saysKeys = ({ access }: ProcedureRecord) => access.caller === 'scope' && access.keys !== undefined;
const unsaid = (records: readonly ProcedureRecord[]) =>
  records.filter((r) => WHERE.has(r.service) && changes(r) && aKeyReaches(r) && !saysKeys(r)).map((r) => r.name);

const find = (name: string): ProcedureRecord => {
  const record = CONTRACT_PROCEDURES.find((r) => r.name === name);
  if (!record) throw new Error(`no record ${name}`);
  return record;
};

describe("what a program's key may do to a person's own limits", () => {
  // Catches: a new call that loosens a limit, made the way the next file's calls are made, that any key with `trade:write` can use.
  it('is said by every call that a key can reach', () => {
    const missing = unsaid(CONTRACT_PROCEDURES).filter((name) => !LOOKED_AT.has(name));
    expect(
      missing,
      "a program's key can make these calls. Say it in the record's `access`: keys: 'never' if the call can loosen a person's limit, or silence or move a " +
        "warning; 'only_tighter' if it can do both, and compare with `onlyThePersonLoosens`; 'any' if it can do neither",
    ).toEqual([]);
  });

  it('is asked of a new call, and of one that loses its word', () => {
    const off = find('trade.dailyLoss.off');
    expect(unsaid([off])).toEqual([]);
    const { access } = off;
    if (access.caller !== 'scope') throw new Error('trade.dailyLoss.off is not called with a scope');
    const { keys: _, ...without } = access;
    const planted = { ...off, name: 'trade.dailyLoss.raise', access: without };
    expect(unsaid([planted])).toEqual(['trade.dailyLoss.raise']);
    expect(LOOKED_AT.has(planted.name)).toBe(false);
  });

  it('holds no name that is gone or speaks for itself by now', () => {
    const open = new Set(unsaid(CONTRACT_PROCEDURES));
    expect([...LOOKED_AT].filter((name) => !open.has(name))).toEqual([]);
  });

  it('stands only where it is kept: on a call through tRPC with a scope', () => {
    expect(CONTRACT_PROCEDURES.filter((r) => saysKeys(r) && r.transport !== 'trpc').map((r) => r.name)).toEqual([]);
  });

  it('never lets a key do these', () => {
    const never = CONTRACT_PROCEDURES.filter((r) => r.access.caller === 'scope' && r.access.keys === 'never').map((r) => r.name);
    expect(never.sort()).toEqual([
      'notify.registerTarget',
      'notify.removeTarget',
      'notify.telegram.linkCode',
      'notify.telegram.unlink',
      'trade.accountCopy.clear',
      'trade.accountCopy.take',
      'trade.coolDown.off',
      'trade.dailyLoss.off',
      'trade.practiceRuns.back',
      'trade.practiceRuns.start',
      'trade.profitLock.decline',
      'trade.profitLock.set',
      'trade.riskAlerts.off',
      'trade.tradeLimit.off',
    ]);
  });
});

describe('the door', () => {
  const person: Principal = {
    sub: '11111111-1111-4111-8111-111111111111',
    userId: '11111111-1111-4111-8111-111111111111',
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write', 'notify:read', 'notify:write'],
    tier: 'full',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  };
  const key: Principal = { ...person, kid: '44444444-4444-4444-8444-444444444444' };
  const inSubAccount: Principal = { ...person, sub_account: '55555555-5555-4555-8555-555555555555' };
  const context = (principal: Principal): Context => ({ principal, service: null, region: 'DE', requestId: 'r' });
  const refused = {
    code: 'FORBIDDEN',
    message: 'An API key cannot do this. Change this in the app.',
    cause: { code: 'scope.interactive_only' },
  };

  it.each(CONTRACT_PROCEDURES.filter((r) => r.access.caller === 'scope' && r.access.keys === 'never').map((r) => [r.name, r] as const))(
    '%s turns a key away before anything runs, and lets the person in',
    async (_name, record) => {
      let ran = 0;
      const door = mountRecord(
        record,
        async () => {
          ran += 1;
          throw new Error('reached');
        },
        { refusalOf: () => undefined, checks: { venueTradeClear: () => undefined } },
      );
      const call = (principal: Principal) =>
        router({ it: door })
          .createCaller(context(principal))
          .it(record.samples.find((s) => s.verdict === 'accept')?.input);
      await expect(call(key)).rejects.toMatchObject(refused);
      expect(ran).toBe(0);
      await expect(call(person)).rejects.toMatchObject({ message: 'reached' });
      await expect(call(inSubAccount)).rejects.toMatchObject({ message: 'reached' });
      expect(ran).toBe(2);
    },
  );

  it('lets a key make something stricter and says where the rest is done', () => {
    expect(() => onlyThePersonLoosens(key, false)).not.toThrow();
    expect(() => onlyThePersonLoosens(person, true)).not.toThrow();
    expect(() => onlyThePersonLoosens(key, true)).toThrow('An API key can make this stricter, not looser. Change this in the app.');
  });
});
