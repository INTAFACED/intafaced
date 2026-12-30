import type { Principal } from '@intafaced/auth';
import type { PreparedVenueAction, VenueSignature } from '@intafaced/venue-contracts';
import type { StoredVenueAction } from '../../venue/prepared-action-store.js';
import { agentValidUntil, SERVER_AGENT_RENEW_BEFORE_MS } from '../../venue/server-agent-keys.js';
import { AccountUsedError, UserVenueDoorError, type UserVenueDoor } from '../../venue/user-venue-door.js';
import { liveApproveKey, liveRenewKey, type LiveRunRecord, type LiveRunStore } from './store.js';

/** A permission that was asked for and not signed is asked for again as it is for this long. After that it would end too early. */
const SAME_FOR_MS = 60 * 60_000;
/** So often it is asked whether the exchange still knows it. Two answers in a row have to say no: the first one can be older than what was signed. */
const LOOKS_EVERY_MS = 2 * 60_000;
/** What a run can still send something in: also one that only closes any more. */
const GOES_ON = ['running', 'unknown', 'stopped'] as const;

export interface PermissionAsked {
  readonly actionKey: string;
  readonly prepared: PreparedVenueAction;
}
export interface PermissionSigned {
  readonly actionKey: string;
  readonly signature: VenueSignature;
}

/** Whether the exchange takes what this run signs. Without it a run neither opens nor closes, and only the stops that stand there protect it. */
export const holdsPermission = (r: Pick<LiveRunRecord, 'permission' | 'permissionUntil'>, now: Date): boolean =>
  r.permission !== 'revoked' && (r.permissionUntil === null || r.permissionUntil > now);

/** Near its end, or past it: from here on the next one can be given. */
export const isPermissionEnding = (r: Pick<LiveRunRecord, 'permission' | 'permissionUntil'>, now: Date): boolean =>
  r.permission === 'active' && r.permissionUntil !== null && r.permissionUntil.getTime() - now.getTime() <= SERVER_AGENT_RENEW_BEFORE_MS;

const NOT_ITS_ACCOUNT = 'this strategy is over and its account serves something else by now, so nothing was sent and nothing changed';
export const PERMISSION_RENEWED = 'permission_renewed';
const NOT_ANSWERED = 'the exchange has not said yet whether it took what you signed. Ask again in a moment, there is nothing new to sign';

/**
 * The permissions of a run after its first one. An exchange lets each of them end, and takes the address of an old one never again, so every one has a
 * key of its own under the same name: the exchange puts it in the place of the one before it, and there are never two.
 */
export class RunPermissions {
  constructor(
    private readonly deps: {
      readonly door: UserVenueDoor;
      readonly store: LiveRunStore;
      readonly now: () => Date;
      readonly agentName: string;
      readonly addressOf: (r: LiveRunRecord, no: number) => string;
      readonly refuse: (why: 'quant.live_request_invalid' | 'quant.live_plan_unavailable', words: string, status: number) => never;
    },
  ) {}

  /** What to sign so that it goes on. Null: nothing, it holds a permission that lasts. The same question with a signature brings it. */
  async ask(principal: Principal, r: LiveRunRecord, signed: PermissionSigned | null): Promise<PermissionAsked | null> {
    const { door, now, refuse } = this.deps;
    if (!isPermissionEnding(await this.taken(principal, r), now())) return null;
    // What was made ready before it was stopped is no longer sent (`assertMayTouch`), also where it was signed by then and only its answer is missing.
    const isPassed = ({ createdAt }: StoredVenueAction) => r.stoppedAt !== null && createdAt <= r.stoppedAt;
    const asked = (await this.after(principal, r)).filter((one) => !isPassed(one));
    if (signed) {
      if (!asked.some(({ businessKey }) => businessKey === signed.actionKey))
        return refuse('quant.live_request_invalid', 'that signature is for something else', 400);
      await this.send(principal, signed);
    }
    for (const { businessKey: actionKey, signature, lastOutcome } of asked)
      if (signature && !lastOutcome?.definite && actionKey !== signed?.actionKey) await this.send(principal, { actionKey, signature });
    if (!isPermissionEnding(await this.taken(principal, r), now())) return null;
    const all = await this.after(principal, r);
    const stand = all.filter((one) => !isPassed(one));
    if (stand.some(({ signature, lastOutcome }) => signature && !(lastOutcome?.definite && !lastOutcome.accepted)))
      return refuse('quant.live_plan_unavailable', NOT_ANSWERED, 503);
    if (signed)
      return refuse('quant.live_request_invalid', 'the exchange did not take that signature. Nothing changed. Ask for a new one', 409);
    const same = stand.find(
      ({ signature, lastOutcome, createdAt }) => !signature && lastOutcome === null && now().getTime() - createdAt.getTime() < SAME_FOR_MS,
    );
    if (same) return { actionKey: same.businessKey, prepared: same.prepared };
    const no = Math.max(r.permissionNo, ...all.map((one) => noOf(one.businessKey))) + 1;
    const venue = await door.venue();
    const { actionKey, prepared } = await door.prepare(
      principal,
      {
        owner: r.owner,
        subAccount: r.subAccount,
        signer: { role: 'owner', address: r.owner },
        intent: {
          kind: 'approve_agent',
          agentAddress: this.deps.addressOf(r, no),
          agentName: this.deps.agentName,
          validUntil: agentValidUntil(now(), venue.venue.agentValidityMaxMs),
        },
        actionKey: liveRenewKey(r.strategyId, r.runId, no),
      },
      { liveRun: true },
    );
    return { actionKey, prepared };
  }

  /**
   * The run with the newest permission that stands at the exchange. From the moment it stands there the one before it is worth nothing, so a run that
   * only closes any more goes on with it too.
   */
  async taken(principal: Principal, r: LiveRunRecord): Promise<LiveRunRecord> {
    const { door, store, now } = this.deps;
    const given = (await this.after(principal, r)).filter(
      ({ signature, lastOutcome }) => signature && !(lastOutcome?.definite && !lastOutcome.accepted),
    );
    if (given.length === 0) return r;
    const account = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
    const listed = new Set((await (await door.venue()).agents(account, true)).value.map((one) => one.address.toLowerCase()));
    for (const { businessKey, prepared } of given.toReversed()) {
      const { intent } = prepared;
      if (intent.kind !== 'approve_agent' || !listed.has(intent.agentAddress.toLowerCase())) continue;
      const { moved, run } = await store.move(r.userId, r.runId, GOES_ON, {
        agentAddress: intent.agentAddress.toLowerCase(),
        permissionNo: noOf(businessKey),
        permissionUntil: intent.validUntil,
      });
      if (moved) await store.log(r.userId, r.runId, now(), PERMISSION_RENEWED, 'You gave it a new permission to trade, and it goes on.');
      return run;
    }
    return r;
  }

  private readonly looked = new Map<string, { readonly of: string; readonly at: number; readonly isMissing: boolean }>();

  /**
   * A permission can go before its time: its person takes it away at the exchange, or another one takes its place. Then the run can't close either, so
   * it ends here as well, and its person hears it and can give the next one.
   */
  async still(principal: Principal, r: LiveRunRecord): Promise<LiveRunRecord> {
    const { door, store, now } = this.deps;
    // What was seen of the one before says nothing about this one.
    const seen = this.looked.get(r.runId);
    const last = seen?.of === r.agentAddress ? seen : undefined;
    const at = now();
    if (!holdsPermission(r, at) || (last && at.getTime() - last.at < LOOKS_EVERY_MS)) return r;
    const account = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
    const agents = await (await door.venue()).agents(account, true).catch(() => null);
    if (agents === null) return r;
    const isMissing = !agents.value.some(({ address }) => address.toLowerCase() === r.agentAddress);
    this.looked.set(r.runId, { of: r.agentAddress, at: at.getTime(), isMissing });
    if (!isMissing || !last?.isMissing) return r;
    const renewed = await this.taken(principal, r);
    if (renewed.agentAddress !== r.agentAddress) return renewed;
    const { moved, run } = await store.move(r.userId, r.runId, GOES_ON, { permissionUntil: at });
    if (moved) await store.log(r.userId, r.runId, at, 'permission_gone', 'The exchange no longer knows its permission to trade.');
    return run;
  }

  private async send(principal: Principal, { actionKey, signature }: PermissionSigned): Promise<void> {
    const sent = { ...signature, signedBy: signature.signedBy.toLowerCase() };
    await this.deps.door.submit(principal, actionKey, sent, { liveRun: true }).catch((error: unknown) => {
      if (error instanceof AccountUsedError) return this.deps.refuse('quant.live_request_invalid', NOT_ITS_ACCOUNT, 409);
      // Another call sends it right now. What the exchange lists afterwards says what became of it.
      if (!(error instanceof UserVenueDoorError && error.code === 'idempotency.in_progress')) throw error;
    });
  }

  /** Every permission that was asked for after the one it holds, the oldest first. */
  private async after(principal: Principal, r: LiveRunRecord): Promise<readonly StoredVenueAction[]> {
    const all = await this.deps.door.storedByPrefix(principal, `${liveApproveKey(r.strategyId, r.runId)}:`);
    return all
      .filter(({ businessKey }) => noOf(businessKey) > r.permissionNo)
      .toSorted((x, y) => noOf(x.businessKey) - noOf(y.businessKey));
  }
}

const noOf = (key: string): number => Number(key.split(':').at(-1));
