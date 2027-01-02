import { until } from '@intafaced/feature-test-kit';
import { abs, parseAmount } from '@intafaced/money-math';
import { PARTNER_DESK_CLOSE_TODAY, PARTNER_DESK_READ, PARTNER_DESK_STATEMENT } from '@intafaced/partner-desk-contract';
import type {
  ApprovalRequest,
  ApprovalResult,
  DeskView,
  InviteView,
  MembershipView,
  OrderView,
  PrepareOrder,
  PreparedOrderView,
  Recipient,
  StatementView,
} from '@intafaced/partner-desk-contract';
import {
  HL_SIGNATURE_CHAIN_ID,
  HL_TESTNET_CHAIN,
  USER_SIGNED_TYPES,
  actionHash,
  l1TypedData,
  splitSignature,
  typedDataDigest,
  userSignedTypedData,
  type HlTypedData,
  type MsgpackValue,
} from '@intafaced/venue-hyperliquid';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { ApiError } from './api-error.js';
import { serviceAt } from './processes.js';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

export const CONDITION = 'This proves each trade as long as only INTAFACED pays this address.';
export const CONDITION_EXCEPT = 'This proves each trade as long as only INTAFACED pays this address, except for the orders named here.';
export const SO_FAR = 'So far the exchange credited exactly what the trades add up to. What this proves is said when the day is closed.';
/** What a match proves is said beside it, and nowhere else: "so far" proves nothing. */
const saysItRight = (result: string, text: string): boolean =>
  result === 'matched'
    ? text.includes(CONDITION) || text.includes(CONDITION_EXCEPT)
    : text.includes(SO_FAR) && !/proves each trade/.test(text);

export { ApiError };

export async function call<T>(
  base: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(base + path, {
    method,
    // So that the fake venue can tell what a test asks from what the service asks.
    headers: { 'x-from-test': 'yes', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(300_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let error: { code: string; message: string; details?: Record<string, unknown> } | undefined;
    try {
      error = (JSON.parse(text) as { error?: typeof error }).error;
    } catch {}
    throw new ApiError(res.status, error?.code ?? 'none', error?.message ?? text, error?.details);
  }
  return (res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T;
}

export const newWallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
export const addressOf = (wallet: PrivateKeyAccount): string => wallet.address.toLowerCase();
export const signTyped = (wallet: PrivateKeyAccount, typed: HlTypedData): Promise<`0x${string}`> =>
  wallet.sign({ hash: typedDataDigest(typed) });

/**
 * Nobody reads that it adds up beside numbers that do not, or without its condition, and no address says more than the statement. The
 * only difference that may stand there is the rounding that is named beside it.
 */
export function mustNotContradictItself(view: FullStatement): void {
  const fits = (result: string) => result === 'matched' || result === 'adds_up';
  const wrong = (what: string) => {
    throw new Error(`A STATEMENT CONTRADICTS ITSELF: ${what}. ${JSON.stringify(view)}`);
  };
  if (fits(view.result) && !saysItRight(view.result, view.meaning)) wrong('the wrong sentence beside the result');
  // The exception stands there exactly when an order is named.
  const named = (view.unsureOrders ?? []).length + (view.unsureOrdersOfOtherDesks ?? []).length + (view.ordersNotRuledOut ?? []).length;
  if (view.result === 'matched' && view.meaning.includes(CONDITION_EXCEPT) !== named > 0)
    wrong('the exception and the named orders do not go together');
  if (view.recipients.some((r) => r.check.reason.includes(CONDITION_EXCEPT)) && named === 0) wrong('an exception without a named order');
  // The number and the sentence say the same. A version from before the numbers says null.
  for (const [count, words] of [
    [view.ordersMissingTrades, 'order(s) are missing trades'],
    [view.ordersNeverShown, 'Hyperliquid has never shown them'],
  ] as const)
    if (count !== null && count > 0 !== view.warnings.some((w) => w.includes(words) && w.startsWith(`${count} `)))
      wrong(`${count} beside the warnings "${words}"`);
  for (const { address, check } of view.recipients) {
    // But for what rounding can make of it.
    if (check.reason.includes('The sums agree') && abs(parseAmount(check.difference ?? '1')) > parseAmount('0.0001'))
      wrong(`${address}: "the sums agree" beside a difference of ${check.difference}`);
    if (fits(view.result) && !fits(check.result)) wrong(`it says ${view.result}, and ${address} says ${check.result}`);
    if (view.result === 'pending' && fits(check.result)) wrong(`it is not certain yet, and ${address} says ${check.result}`);
    if (!fits(check.result)) continue;
    if (!saysItRight(check.result, check.reason)) wrong(`the wrong sentence beside ${address}`);
    const off = abs(parseAmount(check.difference ?? '1'));
    const named = check.reason.includes('that is all of the difference');
    if (off > (named ? parseAmount('0.0001') : 0n)) wrong(`${address} says ${check.result} beside a difference of ${check.difference}`);
  }
}

/** A person or a bot using the HTTP API with a wallet of its own. The service never sees the key. */
export class Person {
  private token = '';
  readonly address: string;

  constructor(
    public base: string,
    readonly wallet: PrivateKeyAccount = newWallet(),
    /** The API wallet that signs orders. */
    readonly agent: PrivateKeyAccount = newWallet(),
  ) {
    this.address = addressOf(wallet);
  }

  /** Somebody else at the same service, with this wallet. */
  with(wallet: PrivateKeyAccount): Person {
    return new Person(this.base, wallet);
  }

  /** What signs each of their calls in. */
  get signedIn(): Record<string, string> {
    return { authorization: `Bearer ${this.token}` };
  }
  get<T>(path: string): Promise<T> {
    return call<T>(this.base, 'GET', path, undefined, this.signedIn);
  }
  post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    return call<T>(this.base, 'POST', path, body, { ...this.signedIn, ...headers });
  }

  async signIn(): Promise<this> {
    const { nonce, message } = await this.post<{ nonce: string; message: string }>('/v1/session/challenge', { address: this.address });
    const session = await this.post<{ token: string }>('/v1/session', { nonce, signature: await this.wallet.signMessage({ message }) });
    this.token = session.token;
    return this;
  }

  createDesk(name: string, recipients: readonly Recipient[]): Promise<DeskView> {
    return this.post('/v1/desks', { name, recipients });
  }
  newSplit(deskId: string, recipients: readonly Recipient[]): Promise<DeskView> {
    return this.post(`/v1/desks/${deskId}/splits`, { recipients });
  }
  /** Reads the invitation, as a person would, and joins on the terms it shows. */
  async join(
    deskId: string,
    inviteCode: string,
    { splitVersion, trade, madeUp }: { splitVersion?: number; trade?: string; madeUp?: number } = {},
  ): Promise<MembershipView> {
    const seen = splitVersion ?? (await this.get<InviteView>(`/v1/invites/${inviteCode}`)).splitVersion;
    return this.post(`/v1/desks/${deskId}/members`, {
      inviteCode,
      splitVersion: seen,
      ...(trade ? { trade } : {}),
      ...(madeUp ? { madeUp } : {}),
    });
  }
  async approve(deskId: string, approval: ApprovalRequest, wallet = this.wallet): Promise<ApprovalResult> {
    const { typedData } = approval;
    const typed = userSignedTypedData(
      'HyperliquidTransaction:ApproveBuilderFee',
      USER_SIGNED_TYPES['HyperliquidTransaction:ApproveBuilderFee'],
      { ...typedData.message, nonce: BigInt(typedData.message.nonce!) },
      `0x${typedData.domain.chainId.toString(16)}`,
    );
    return this.post<ApprovalResult>(`/v1/desks/${deskId}/members/me/approval`, {
      approvalId: approval.approvalId,
      signature: await signTyped(wallet, typed),
      attempt: this.attempts.get(approval.approvalId) ?? approval.attempt,
    }).catch((error: unknown) => {
      this.noteAttempt(approval.approvalId, error);
      throw error;
    });
  }
  async joinAndApprove(desk: { id: string; inviteCode: string }): Promise<void> {
    const { approval } = await this.join(desk.id, desk.inviteCode);
    const result = await this.approve(desk.id, approval!);
    if (result.state !== 'confirmed') throw new Error(`approval ${result.state}: ${result.detail}`);
  }
  acceptSplit(deskId: string, splitVersion: number): Promise<MembershipView> {
    return this.post(`/v1/desks/${deskId}/members/me/split`, { splitVersion });
  }
  leave(deskId: string): Promise<{ approval: ApprovalRequest | null }> {
    return this.post(`/v1/desks/${deskId}/members/me/leave`, {});
  }

  prepare(key: string, order: Partial<PrepareOrder> = {}): Promise<PreparedOrderView> {
    const body: PrepareOrder = { coin: 'BTC', side: 'buy', size: '0.02', limitPrice: '50000', tif: 'Ioc', reduceOnly: false, ...order };
    return this.post<PreparedOrderView>('/v1/orders/prepare', body, { 'idempotency-key': key }).then(
      (prepared) => {
        this.toldNothingSentFor.delete(key);
        return prepared;
      },
      (error: unknown) => {
        if (error instanceof ApiError && /nothing was sent/i.test(error.message)) this.toldNothingSentFor.set(key, error.message);
        throw error;
      },
    );
  }
  /** Hashes the action again on this side, and signs only if it is what the service says it is. */
  sign(prepared: PreparedOrderView, wallet = this.agent): Promise<`0x${string}`> {
    const typed = l1TypedData(
      actionHash(JSON.parse(prepared.actionJson) as MsgpackValue, null, BigInt(prepared.nonce), BigInt(prepared.expiresAfter)),
    );
    if (typed.message.connectionId !== prepared.typedData.message.connectionId) throw new Error('the prepared order is not what it says');
    return signTyped(wallet, typed);
  }
  /** The orders of which this person last read "Nothing was sent". `World.close` holds that against the venue's books. */
  readonly toldNothingSent = new Map<string, string>();
  /** The number that the next attempt has to have, as the last refusal said it. By order or approval. */
  readonly attempts = new Map<string, number>();
  private noteAttempt(id: string, error: unknown): void {
    const next = error instanceof ApiError ? error.details?.attempt : undefined;
    if (typeof next === 'number') this.attempts.set(id, next);
  }
  /** The same for orders that were not even prepared, by their key. */
  readonly toldNothingSentFor = new Map<string, string>();
  async submit(orderId: string, signature: string, attempt = this.attempts.get(orderId) ?? 0): Promise<OrderView> {
    try {
      const order = await this.post<OrderView>(`/v1/orders/${orderId}/submit`, { signature, attempt });
      this.toldNothingSent.delete(orderId);
      return order;
    } catch (error) {
      this.noteAttempt(orderId, error);
      if (error instanceof ApiError && /nothing was sent/i.test(error.message)) this.toldNothingSent.set(orderId, error.message);
      throw error;
    }
  }
  async trade(key: string, order: Partial<PrepareOrder> = {}): Promise<OrderView> {
    const prepared = await this.prepare(key, order);
    return this.submit(prepared.order.id, await this.sign(prepared));
  }
  private lastByHand = 0;
  /** Trades on the venue's own page: with the wallet itself, without an app fee and without an id of ours. `now` is the venue's time. */
  async byHand(venueUrl: string, now: number, side: 'buy' | 'sell', size: string): Promise<void> {
    const nonce = (this.lastByHand = Math.max(this.lastByHand + 1, now));
    const action: MsgpackValue = {
      type: 'order',
      orders: [{ a: 1, b: side === 'buy', p: '50000', s: size, r: false, t: { limit: { tif: 'Ioc' } } }],
      grouping: 'na',
    };
    const typed = l1TypedData(actionHash(action, null, BigInt(nonce), null));
    const signature = splitSignature(await signTyped(this.wallet, typed));
    const answer = await call<{ response?: { data?: { statuses?: { filled?: unknown }[] } } }>(venueUrl, 'POST', '/exchange', {
      action,
      nonce,
      signature,
    });
    if (answer.response?.data?.statuses?.[0]?.filled === undefined) throw new Error(`by hand: ${JSON.stringify(answer)}`);
  }
  order(id: string): Promise<OrderView> {
    return this.get(`/v1/orders/${id}`);
  }
  /** The full statement, as the service keeps it for itself. Every one that any test asks for is held against the rule that must never break. */
  async statement(deskId: string, query = ''): Promise<FullStatement> {
    const view = await serviceAt(this.base).statement(this.address, deskId, Object.fromEntries(new URLSearchParams(query)));
    mustNotContradictItself(view);
    return view;
  }

  /** What the leader gets. Both records are strict: an address, a trade or an order in any answer fails the test that asked for it. */
  async statementAsLeader(deskId: string, query = ''): Promise<StatementView> {
    return PARTNER_DESK_STATEMENT.output.parse(await this.get(`/v1/desks/${deskId}/statement${query}`));
  }
  async closeToday(deskId: string): Promise<StatementView> {
    return PARTNER_DESK_CLOSE_TODAY.output.parse(await this.post(`/v1/desks/${deskId}/close-today`, {}));
  }
  /**
   * Comes back when the service itself reads a later time at the exchange than this. Its clock is never ahead of the exchange's, so it is a
   * little behind: a close by hand right after a trade can carry the trade's own millisecond or an earlier one, and then rightly leaves the
   * trade to the whole day. An open statement ends one millisecond after the later of that clock and the newest trade.
   */
  async clockIsPast(deskId: string, ms: number): Promise<void> {
    await until(`the service's clock to pass ${new Date(ms).toISOString()}`, () => this.statement(deskId), {
      good: (s) => Date.parse(s.to) - 1 > ms,
      seconds: 60,
      everyMs: 5,
    });
  }
  async desk(deskId: string): Promise<DeskView> {
    return PARTNER_DESK_READ.output.parse(await this.get(`/v1/desks/${deskId}`));
  }

  /** The main wallet lets the API wallet trade. This goes straight to the venue: the service has no part in it. */
  async approveAgent(venueUrl: string, name = 'TEST desk'): Promise<{ status: string; response: unknown }> {
    // On the venue's clock: it refuses numbers that are days old. A second back, so that it is never the number the service takes next.
    const { time } = await call<{ time: number }>(venueUrl, 'POST', '/info', { type: 'exchangeStatus' });
    const nonce = time - 1_000;
    const fields = { hyperliquidChain: HL_TESTNET_CHAIN, agentAddress: addressOf(this.agent), agentName: name };
    const typed = userSignedTypedData('HyperliquidTransaction:ApproveAgent', USER_SIGNED_TYPES['HyperliquidTransaction:ApproveAgent'], {
      ...fields,
      nonce: BigInt(nonce),
    });
    const action = { type: 'approveAgent', signatureChainId: HL_SIGNATURE_CHAIN_ID, ...fields, nonce };
    const answer = await call<{ status: string; response: unknown }>(venueUrl, 'POST', '/exchange', {
      action,
      nonce,
      signature: splitSignature(await signTyped(this.wallet, typed)),
    });
    return answer;
  }
}
