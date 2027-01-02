import { lowerHex, Refusal } from '@intafaced/feature-kit';
import { toAmount, toInstant, toUnits } from '@intafaced/money-contract';
import type { Overview, SavingsPlan, SignPart, ToSign } from '@intafaced/savings-contract';
import { permitTypedData, planTypedData, stopTypedData, type TypedData } from '@intafaced/savings-pool';
import { getAddress, type Hex } from 'viem';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { onePersonAtATime, planNow, planOf, transact, type PlanRow } from './db.js';
import { unseen } from './fills.js';
import { heldFor } from './held.js';
import { letAllGo, nowBy, stopIns } from './moves.js';
import { pictureOf } from './holding.js';
import { signedBy } from './network.js';
import type { Who } from './people.js';
import { overviewFor, overviewOf } from './views.js';

const DAY = 86_400n;
/** Whoever has the words needs this long at most to sign them. */
const PERMIT_SECONDS = 3_600n;

/** The words of a plan follow from its row alone, so they are the same whenever they are asked for. */
function wordsOf(app: App, row: PlanRow): { part: SignPart; typedData: TypedData }[] {
  const { network } = app;
  const here = network.here(row);
  const permit = { owner: row.wallet, savings: here.savings, deadline: row.permit_until };
  const shares = { ...network.poolIs, chainId: network.at.chainId, verifyingContract: getAddress(row.pool) };
  return [
    { part: 'plan', typedData: planTypedData(here, planOf(row)) },
    ...(row.permits
      ? ([
          { part: 'dollars', typedData: permitTypedData(network.dollars, { ...permit, nonce: BigInt(row.dollars_nonce) }) },
          { part: 'shares', typedData: permitTypedData(shares, { ...permit, nonce: BigInt(row.shares_nonce) }) },
        ] as const)
      : []),
  ];
}
export const planView = (row: PlanRow): SavingsPlan => ({
  keep: toAmount(BigInt(row.keep)),
  most: toAmount(BigInt(row.most)),
  until: toInstant(row.ends_at),
});

/** What there is to sign. It changes nothing: a plan counts once it is signed. */
export async function words(
  app: App,
  who: Who,
  input: { readonly id: string; readonly keep: string; readonly most?: string | undefined },
): Promise<{ id: string; plan: SavingsPlan; toSign: ToSign[] }> {
  const { sql, settings, network } = app;
  const person = await app.people.me(who);
  const [keep, most] = [toUnits(input.keep), input.most === undefined ? settings.most : toUnits(input.most)];
  if (most > settings.most || most === 0n)
    throw new Refusal('savings.too_much', `Up to $${toAmount(settings.most)} can go into savings, and it has to be more than nothing.`);
  const answer = (row: PlanRow) => {
    if (row.user_id !== person.user_id || BigInt(row.keep) !== keep || BigInt(row.most) !== most)
      throw new Refusal('savings.id_used', 'This id stands for something else already.');
    return { id: row.id, plan: planView(row), toSign: wordsOf(app, row) };
  };
  const [before] = await sql<PlanRow[]>`SELECT * FROM plans WHERE id = ${input.id}`;
  if (before) return answer(before);
  const picture = await pictureOf(app, person);
  if (picture === null) throw unseen();
  const nonces = await network.permitNonces(person.pool, person.wallet).catch(() => {
    throw unseen();
  });
  // What they allowed another contract of ours says nothing for this one.
  const isAllowed =
    picture.mayTake && picture.position.allowed && (picture.plan === undefined || network.of(picture.plan) === network.savings);
  // The network's last block can be a while ago, and what is counted from there can be over before it is handed in.
  const now = nowBy(picture.head);
  const row = await transact(sql, async (tx) => {
    await onePersonAtATime(tx, person.user_id);
    // They have another wallet since we looked, so these would be the words of the one before it.
    const [still] = await tx`SELECT 1 FROM people WHERE user_id = ${person.user_id} AND wallet = ${person.wallet}`;
    if (still === undefined) throw unseen();
    const [last] = await tx<{ number: bigint | null }[]>`SELECT max(number) AS number FROM plans WHERE user_id = ${person.user_id}`;
    const highest = last?.number ?? 0n;
    const [made] = await tx<PlanRow[]>`
      INSERT INTO plans (id, user_id, wallet, pool, runner, savings, keep, most, number, ends_at, permits, permit_until, dollars_nonce, shares_nonce)
      VALUES (${input.id}, ${person.user_id}, ${person.wallet}, ${person.pool}, ${app.runner}, ${network.savings}, ${keep.toString()}, ${most.toString()},
        ${highest >= picture.lowest ? highest + 1n : picture.lowest + 1n}, ${now + BigInt(settings.env.SAVINGS_DAYS) * DAY},
        ${!isAllowed}, ${now + PERMIT_SECONDS}, ${nonces.dollars.toString()}, ${nonces.shares.toString()})
      ON CONFLICT (id) DO NOTHING RETURNING *`;
    return made ?? (await tx<PlanRow[]>`SELECT * FROM plans WHERE id = ${input.id}`)[0];
  });
  if (!row) throw new Error('a plan that was written isn’t there');
  return answer(row);
}

const wrong = () => new Refusal('savings.signature_wrong', 'That isn’t the signature of your wallet for these words.');
const frozen = () =>
  new Refusal('savings.frozen', 'Your account is frozen, so nothing goes into savings. Unfreeze it first, then switch them on.');
const over = () => new Refusal('savings.plan_over', 'This one is over. Look at your savings and switch them on again.');

/** From here on it is on, or on another level. */
export async function sign(
  app: App,
  who: Who,
  { id, signatures }: { readonly id: string; readonly signatures: readonly { readonly part: SignPart; readonly signature: string }[] },
): Promise<Overview> {
  const { sql } = app;
  const person = await app.people.me(who);
  const [row] = /^[0-9a-f-]{36}$/.test(id)
    ? await sql<PlanRow[]>`SELECT * FROM plans WHERE id = ${id} AND user_id = ${person.user_id}`
    : [];
  if (row === undefined) throw new Refusal('savings.not_found', 'There is no such plan of yours.');
  const given = new Map(signatures.map((one) => [one.part, lowerHex(one.signature)]));
  for (const { part, typedData } of wordsOf(app, row)) {
    const signature = given.get(part);
    if (signature === undefined || !(await signedBy(row.wallet, typedData, signature))) throw wrong();
  }
  const signature: Hex | undefined = given.get('plan');
  if (signature === undefined) throw wrong();
  // The same signature again is the same yes, also after they have switched it off since: that stays as it is.
  if (row.signature === null) {
    // Whoever had the words lie there for too long signed something that the network doesn't take any more. A minute less, so that it gets there.
    const head = await countedTo(sql);
    const now = head === null ? BigInt(Math.floor(Date.now() / 1_000)) : nowBy(head);
    if (row.permits && row.permit_until <= now + 60n) throw over();
    const held = await heldFor(app, person.user_id);
    if (held === 'frozen') throw frozen();
    if (held !== null)
      throw unseen('Nobody can say right now whether your account is frozen, so nothing was switched on. Try again in a moment.');
    const stopped = await transact(sql, async (tx) => {
      await onePersonAtATime(tx, person.user_id);
      const now = await planNow(tx, person.user_id);
      // Its words went with the wallet they were for.
      const [still] = await tx`SELECT 1 FROM plans WHERE id = ${row.id}`;
      if (
        still === undefined ||
        row.runner !== app.runner ||
        row.savings !== app.network.savings ||
        (now !== undefined && now.number > row.number)
      )
        throw over();
      await tx`UPDATE plans SET signature = ${signature}, signed_at = now(), for_dollars = ${given.get('dollars') ?? null}, for_shares = ${given.get('shares') ?? null}
        WHERE id = ${row.id} AND signature IS NULL`;
      await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
      // It was decided by what they had wanted before.
      return stopIns(tx, person.user_id);
    });
    await letAllGo(app, stopped);
  }
  app.hurry();
  return overviewOf(app, person);
}

const stopWords = (app: App, row: PlanRow): ToSign[] =>
  row.stop_signature === null ? [{ part: 'stop', typedData: stopTypedData(app.network.here(row), row.wallet, row.number) }] : [];
const notOn = () => new Refusal('savings.not_on', 'Your savings aren’t on.');

/**
 * Off at once. What is inside comes back by itself, and what they sign afterwards holds even without us. Both are for the wallet their savings lie at, also
 * when they have another one since.
 */
export async function off(app: App, who: Who): Promise<{ toSign: ToSign[]; overview: Overview }> {
  const holder = await app.people.mine(who);
  const { person } = holder;
  const { row, stopped } = await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, person.user_id);
    const now = await planNow(tx, person.user_id);
    if (now === undefined) throw notOn();
    await tx`UPDATE plans SET off_at = now() WHERE user_id = ${person.user_id} AND signature IS NOT NULL AND off_at IS NULL`;
    return { row: now, stopped: await stopIns(tx, person.user_id) };
  });
  await letAllGo(app, stopped);
  app.hurry();
  return { toSign: stopWords(app, row), overview: await overviewFor(app, holder) };
}
/** The same words later, for whoever switched it off without signing them. It changes nothing, so it can't end what they have switched on since. */
export async function offWords(app: App, who: Who): Promise<{ toSign: ToSign[]; overview: Overview }> {
  const holder = await app.people.mine(who);
  const row = await planNow(app.sql, holder.person.user_id);
  return { toSign: row === undefined || row.off_at === null ? [] : stopWords(app, row), overview: await overviewFor(app, holder) };
}
export async function signOff(app: App, who: Who, given: string): Promise<Overview> {
  const holder = await app.people.mine(who);
  const { person } = holder;
  const row = await planNow(app.sql, person.user_id);
  if (row === undefined || row.off_at === null) throw notOn();
  const signature = lowerHex(given);
  if (!(await signedBy(row.wallet, stopTypedData(app.network.here(row), row.wallet, row.number), signature))) throw wrong();
  await app.sql`UPDATE plans SET stop_signature = ${signature} WHERE id = ${row.id} AND stop_signature IS NULL`;
  app.hurry();
  return overviewFor(app, holder);
}
