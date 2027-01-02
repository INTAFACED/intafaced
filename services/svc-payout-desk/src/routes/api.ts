import { callerOf, messageOf, personKey, writtenCalls, sure, hexOf, lowerHex } from '@intafaced/feature-kit';
import { formatAmount } from '@intafaced/money-math';
import * as calls from '@intafaced/payout-desk-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getAddress, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import { CHAIN } from '../chain/network.js';
import { approve } from '../domain/approvals.js';
import { countWrong } from '../domain/callers.js';
import {
  changeSettings,
  createKey,
  firmById,
  firmView,
  holderOf,
  type KeyHolder,
  listKeys,
  openFirm,
  shutKey,
  startSignIn,
  stillHolds,
  withWallet,
} from '../domain/firms.js';
import { keyed, readKey } from '../domain/idempotency.js';
import {
  aloneUsed,
  changeList,
  createPayout,
  findPayout,
  notFound,
  notKnown,
  notNow,
  own,
  preparedBy,
  requestApproval,
  retryReturned,
  takeUp,
  withdraw,
  type PayoutRow,
} from '../domain/payouts.js';
import { Refusal } from '../errors.js';
import { newId } from '../ids.js';
import { purseFor } from '../practice.js';
import { one, transact } from '../store/db.js';
import {
  approvalView,
  deliveries,
  payoutView,
  receiptView,
  retriesView,
  statement,
  statementCsv,
  summaries,
  walletHolds,
} from '../store/views.js';
import { webhookTarget } from '../webhooks/address.js';
import { endpointSecret } from '../webhooks/deliver.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MOST_WEBHOOKS = 10;

export function registerApi(server: FastifyInstance, app: App): void {
  const { sql, settings } = app;
  const serve = writtenCalls(server, 'payout_desk');
  /** Everybody who comes through INTAFACED's front door has its address, so there the account counts. */
  const caller = (req: FastifyRequest) => {
    const account = settings.accountOf(req.headers);
    return account === null ? callerOf(req, settings.door) : `account ${account.id}`;
  };
  /** Any key of the firm. */
  const anyKey = (req: FastifyRequest) => holderOf(app, personKey(req.headers, 'payout-desk'));
  /** Not one that may only prepare. */
  const fullKey = async (req: FastifyRequest): Promise<KeyHolder> => {
    const holder = await anyKey(req);
    if (holder.onlyPrepare)
      throw new Refusal('payout_desk.key_may_only_prepare', 'This key may only add payouts and read the ones it added.');
    return holder;
  };
  const uuid = (id: string | undefined, refusal: Refusal): string => {
    if (id === undefined || !UUID.test(id)) throw refusal;
    return id;
  };
  const payoutId = (params: Record<string, string>) => uuid(params.id, notFound());
  /** Somebody else asked for this one. A key that only prepares reads what became of it, and nothing about who approves it. */
  const hides = (holder: KeyHolder, p: PayoutRow) => holder.onlyPrepare && p.made_with !== holder.keyId;
  const view = async (holder: KeyHolder, id: string) => viewOf(holder, await own(sql, { holder, id }));
  /** In practice nobody waits long for an approval that has ended to be certainly over. */
  const hurryWhenOver = ({ approval, final, state }: Pick<calls.Payout, 'approval' | 'final' | 'state'>): void => {
    const isOpen = !final && !['paid', 'expired', 'closed'].includes(state);
    if (approval && isOpen && Date.parse(approval.expiresAt) <= Date.now()) app.practice?.hurry();
  };
  const viewOf = async (holder: KeyHolder, row: PayoutRow) => {
    const payout = await payoutView(app, row);
    hurryWhenOver(payout);
    const lines = holder.onlyPrepare ? payout.lines.map((l) => ({ ...l, lately: null })) : payout.lines;
    return hides(holder, row) ? { ...payout, lines, approval: null, approveUrl: null } : { ...payout, lines };
  };

  serve(calls.CONFIG_READ, async () => ({
    chainId: CHAIN.id,
    network: settings.place.name,
    rpcUrl: settings.place.rpcUrl,
    explorerUrl: settings.place.explorerUrl,
    practice: settings.place.practice,
    practicePurse: settings.place.practice ? formatAmount(purseFor(settings.limits.perPayout)) : null,
    token: getAddress(app.chain.dollar.address),
    contract: getAddress(app.chain.contract),
    maxPeople: settings.limits.people,
    maxPerPerson: formatAmount(settings.limits.perPerson),
    maxPerPayout: formatAmount(settings.limits.perPayout),
    twoApproversFrom: settings.limits.twoApproversFrom === null ? null : formatAmount(settings.limits.twoApproversFrom),
    accountsOnly: settings.accountsOnly,
    appUrl: settings.appUrl,
    paidAfterSeconds: settings.paidAfterSeconds,
    relayer: app.relayer,
  }));

  serve(calls.SIGN_IN_START, ({ input, req }) =>
    startSignIn(app, caller(req), {
      signer: lowerHex(input.wallet),
      safe: input.safe === undefined || lowerHex(input.safe) === lowerHex(input.wallet) ? null : lowerHex(input.safe),
      change:
        input.settings === undefined
          ? null
          : // As it was typed: its capital letters show whether a character is wrong.
            { ...input.settings, secondApprover: input.settings.secondApprover === null ? null : hexOf(input.settings.secondApprover) },
    }),
  );
  serve(calls.FIRMS_OPEN, async ({ input, req }) => {
    const opened = await openFirm(app, { caller: caller(req), account: settings.accountOf(req.headers), input });
    app.practice?.topUp(lowerHex(opened.firm.wallet));
    return opened;
  });
  serve(calls.FIRM_SETTINGS, ({ input, req }) => changeSettings(app, caller(req), input));
  serve(calls.FIRM_READ, async ({ req }) => {
    const { firmId, scope, expiresAt } = await anyKey(req);
    const firm = await firmById(sql, firmId);
    const alone = firm.wallet_kind === 'safe' || firm.second_approver !== null ? null : formatAmount(await aloneUsed(app, firmId));
    return { ...firmView(firm), holds: await walletHolds(app, firm), aloneUsed: alone, key: { scope, expiresAt: expiresAt.toISOString() } };
  });
  serve(calls.KEYS_CREATE, async ({ input, req }) => createKey(app, await fullKey(req), input));

  serve(calls.KEYS_LIST, async ({ req }) => ({ keys: await listKeys(app, await fullKey(req)) }));
  serve(calls.KEY_SHUT, async ({ params, req }) => {
    const holder = await anyKey(req);
    const none = new Refusal('payout_desk.key_not_found', 'There is no such key.');
    await shutKey(app, holder, params.id === 'self' ? holder.keyId : uuid(params.id, none));
    return { shut: true as const };
  });

  serve(calls.PAYOUTS_CREATE, async ({ input, req }) => {
    const holder = await anyKey(req);
    const id = await createPayout(app, { holder, keyed: keyed(req.headers['idempotency-key'], req.body), input });
    // Without the approval when another key made it: `own` would say that there is none.
    const [row] = await sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id} AND firm_id = ${holder.firmId}`;
    return viewOf(
      holder,
      one(
        [row].filter((x) => x !== undefined),
        'the new payout',
      ),
    );
  });
  serve(calls.PAYOUT_FIND, async ({ req }) => {
    try {
      const holder = await anyKey(req);
      const found = await findPayout(app, holder, readKey(req.headers['idempotency-key']));
      // The payout first: whoever came back in it and was paid again since is in the second answer.
      return { payout: found && (await viewOf(holder, found)), retries: found ? await retriesView(app, found.id) : [] };
    } catch (err) {
      if (err instanceof Refusal) throw err;
      app.log.warn({ err: messageOf(err).slice(0, 300) }, 'could not look for a payout');
      throw notKnown();
    }
  });
  serve(calls.PAYOUT_CHANGE_LIST, async ({ input, params, req }) => {
    const holder = await fullKey(req);
    await changeList(app, { holder, id: payoutId(params), input });
    return view(holder, sure(params.id));
  });
  serve(calls.PAYOUT_REQUEST, async ({ input, params, req }) => {
    const holder = await fullKey(req);
    await requestApproval(app, { holder, id: payoutId(params), input });
    if (app.practice) app.practice.topUp((await firmById(sql, holder.firmId)).wallet);
    return view(holder, sure(params.id));
  });
  serve(calls.PAYOUT_WITHDRAW, async ({ params, req }) => {
    const holder = await fullKey(req);
    await withdraw(app, holder, payoutId(params));
    return view(holder, sure(params.id));
  });
  serve(calls.PAYOUT_TAKE_UP, async ({ params, req }) => {
    const holder = await fullKey(req);
    await takeUp(app, holder, payoutId(params));
    return view(holder, sure(params.id));
  });
  serve(calls.PAYOUT_RETRY, async ({ params, req }) => {
    const holder = await fullKey(req);
    return view(holder, await retryReturned(app, holder, payoutId(params)));
  });
  serve(calls.PAYOUTS_LIST, async ({ req }) => {
    const holder = await anyKey(req);
    const rows = await sql<PayoutRow[]>`
      SELECT * FROM payouts WHERE firm_id = ${holder.firmId} ${holder.onlyPrepare ? sql`AND ${preparedBy(sql, holder.keyId)}` : sql``}
      ORDER BY created_at DESC, id LIMIT 100`;
    const all = await summaries(app, sql, rows);
    return { payouts: all.map((p, i) => (hides(holder, sure(rows[i])) ? { ...p, approveUrl: null } : p)) };
  });
  serve(calls.PAYOUT_READ, async ({ params, req }) => view(await anyKey(req), payoutId(params)));
  serve(calls.PAYOUT_STATEMENT, async ({ params, req }) => {
    const holder = await fullKey(req);
    return statement(app, await own(sql, { holder, id: payoutId(params) }));
  });
  serve(calls.PAYOUT_STATEMENT_FILE, async ({ params, req }, reply) => {
    const holder = await fullKey(req);
    const id = payoutId(params);
    const text = statementCsv(await statement(app, await own(sql, { holder, id })));
    return reply
      .type('text/csv; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('content-disposition', `attachment; filename="payout-${id}.csv"`)
      .send(text);
  });
  serve(calls.PAYOUT_TRANSACTION, async ({ params, req }) => {
    const holder = await fullKey(req);
    const payout = await own(sql, { holder, id: payoutId(params) });
    const [job] = await sql<{ data: Hex }[]>`SELECT data FROM relay_jobs WHERE payout_id = ${payout.id} AND version = ${payout.version}`;
    if (!job || !['approved', 'sending'].includes(payout.state)) throw notNow('Only an approved payout that is not paid yet can be sent.');
    return { chainId: CHAIN.id, to: getAddress(app.chain.contract), data: job.data };
  });

  const code = (params: Record<string, string>) => (params.code ?? '').slice(0, 100);
  serve(calls.APPROVAL_READ, async ({ params }) => {
    const seen = await approvalView(app, code(params));
    hurryWhenOver(seen.payout);
    return seen;
  });
  serve(calls.APPROVAL_SIGN, async ({ input, params, req }) => {
    const signed = { version: input.version, wallet: lowerHex(input.wallet), signature: hexOf(input.signature) };
    await countWrong(app, caller(req), () => approve(app, code(params), signed));
    return approvalView(app, code(params));
  });
  serve(calls.RECEIPT_READ, ({ params }) => receiptView(app, code(params)));

  serve(calls.WEBHOOKS_CREATE, async ({ input, req }) => {
    const holder = await fullKey(req);
    const { firmId, madeBy } = holder;
    const target = await webhookTarget(input.url, settings.webhookTestHosts);
    if (!target)
      throw new Refusal(
        'payout_desk.webhook_address_refused',
        'A webhook address must be https, resolve, and not point into a private network.',
      );
    const url = target.url.toString();
    const row = await transact(sql, async (tx) => {
      await stillHolds(tx, holder);
      const have = await tx<
        { id: string; url: string }[]
      >`SELECT id, url FROM webhook_endpoints WHERE firm_id = ${firmId} AND removed_at IS NULL`;
      const same = have.find((h) => h.url === url);
      if (same) return same;
      if (have.length >= MOST_WEBHOOKS) throw new Refusal('payout_desk.too_many_webhooks', `A firm has at most ${MOST_WEBHOOKS} webhooks.`);
      const id = newId();
      await tx`INSERT INTO webhook_endpoints (id, firm_id, url, made_by) VALUES (${id}, ${firmId}, ${url}, ${madeBy})`;
      return { id, url };
    });
    return { id: row.id, url, secret: endpointSecret(app, row.id) };
  });
  serve(calls.WEBHOOKS_LIST, async ({ req }) => {
    const rows = await sql<{ id: string; url: string; made_by: Address; created_at: Date }[]>`
      SELECT id, url, made_by, created_at FROM webhook_endpoints WHERE firm_id = ${(await fullKey(req)).firmId} AND removed_at IS NULL ORDER BY created_at, id`;
    return { webhooks: rows.map((r) => ({ id: r.id, url: r.url, madeBy: getAddress(r.made_by), createdAt: r.created_at.toISOString() })) };
  });
  serve(calls.WEBHOOK_REMOVE, async ({ params, req }) => {
    const { firmId } = withWallet(await fullKey(req));
    const none = () => new Refusal('payout_desk.webhook_not_found', 'There is no such webhook.');
    const [gone] = await sql`
      UPDATE webhook_endpoints SET removed_at = coalesce(removed_at, now()) WHERE id = ${uuid(params.id, none())} AND firm_id = ${firmId} RETURNING id`;
    if (!gone) throw none();
    return { removed: true as const };
  });
  serve(calls.WEBHOOK_DELIVERIES, async ({ req }) => ({
    deliveries: await deliveries(sql, { firmId: (await fullKey(req)).firmId }),
  }));
  serve(calls.WEBHOOK_RESEND, async ({ params, req }) => {
    const { firmId } = await fullKey(req);
    const none = () => new Refusal('payout_desk.delivery_not_found', 'There is no such delivery.');
    const id = uuid(params.id, none());
    return transact(sql, async (tx) => {
      const [found] = await deliveries(tx, { firmId, id });
      if (!found || found.state === 'dropped') throw none();
      await tx`UPDATE webhook_outbox SET state = 'pending', next_try_at = now(), tries_left = greatest(tries_left, 1) WHERE id = ${id}`;
      return sure((await deliveries(tx, { firmId, id }))[0]);
    });
  });
}
