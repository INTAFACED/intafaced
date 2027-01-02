import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { messageOf } from '@intafaced/feature-kit';
import { change, copyOf, type Change } from './changed.js';
import { PARTS } from './parts/index.js';

/** A mistake that somebody could make, as a change to a built service. The judge has to catch it before a green day of it says anything. */
interface Plant extends Change {
  readonly name: string;
  /** Not in the service's own `dist`, but in the one of a package that it stands on. */
  readonly in?: string;
  /** It is played in this scene of its part, and not on random days. */
  readonly scene?: string;
  /** It shows only where svc-money is asked too. */
  readonly beside?: true;
}

const PEOPLE_PAY: readonly Plant[] = [
  {
    name: 'promises are counted without a lock',
    file: 'purse.js',
    from: 'SELECT pg_advisory_xact_lock(hashtextextended(${`personal-pay:${id}`}, 0))',
    by: 'SELECT ${id}::text',
  },
  {
    name: 'a new number each time its words are asked',
    file: 'payments.js',
    from: 'await lookedAt(app, [row], saw);',
    by: 'await lookedAt(app, [row], saw); row.nonce = nonceOf(String(Math.random())); await app.sql `UPDATE payments SET nonce = ${row.nonce} WHERE id = ${row.id} AND signature IS NULL`;',
  },
  { name: 'arrived before a block has it', file: 'views.js', from: ": 'sending'", by: ": 'arrived'" },
  {
    name: 'paid for good while the network can still take it back',
    file: 'watch.js',
    from: ' && (await this.app.network.isFinal(trace, head))',
    by: '',
  },
  {
    name: 'missed for good while it can still be paid',
    file: 'watch.js',
    from: 'if (before > head.finalTime)',
    by: 'if (before > head.time + 3000n)',
  },
  {
    name: 'what nobody could read counts as nothing',
    file: 'held.js',
    from: 'await network.balance(wallet, hash)',
    by: 'await network.balance(wallet, hash).catch(() => 0n)',
  },
  { name: 'free forgets what is promised', file: 'views.js', from: 'at.has < going ? 0n : at.has - going', by: 'at.has' },
  {
    name: 'now and then to another wallet',
    file: 'network.js',
    from: 'to: getAddress(t.to)',
    by: "to: t.units % 5n === 0n ? '0x000000000000000000000000000000000000bAd0' : getAddress(t.to)",
  },
  {
    name: 'now and then a unit more',
    file: 'network.js',
    from: 'value: t.units.toString()',
    by: 'value: (t.units + (t.units % 5n === 0n ? 1n : 0n)).toString()',
  },
  { name: 'stopping is said to be stopped', file: 'outcomes.js', from: 'stopping: UNCERTAIN', by: 'stopping: forGood(NOT_PAID)' },
  {
    name: 'whoever is to be paid sees the plan',
    file: 'views.js',
    from: "!asks(p) && (p.seen === 'paid' || p.outcome === 'paid')",
    by: '!asks(p)',
  },
  {
    name: 'what was due in a freeze goes by itself after it',
    file: 'freeze.js',
    from: 'now || (changedAt !== null && changedAt >= due)',
    by: 'now',
  },
  {
    name: 'whoever signs what a freeze held back needn’t say that they want it now',
    file: 'payments.js',
    from: '(!payNow || p.kept_back_why !== null)',
    by: 'p.kept_back_why !== null',
  },
  {
    name: 'held back, and it goes all the same',
    file: 'watch.js',
    from: 'UPDATE payments SET signature = NULL, signed_at = NULL, held_at = now()',
    by: 'UPDATE payments SET held_at = now()',
  },
  { name: 'anybody can read a payment', file: 'payments.js', from: ' AND ${who.id} IN (p.from_user, p.to_user)`);', by: '`);' },
  {
    name: 'refused after it was taken',
    file: 'payments.js',
    from: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], ...yes });',
    by: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], ...yes }); if (Math.random() < 0.1) throw over();',
  },
  {
    name: 'yes before it is written down',
    file: 'payments.js',
    from: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], ...yes });',
    by: 'const kept = [await iPay(app, who, id)]; setTimeout(() => void takeSignatures(app, who, { rows: kept, ...yes }).catch(() => undefined), 20);',
  },
  {
    name: 'what got lost is never sent again',
    file: 'watch.js',
    from: '(sent_at IS NULL OR sent_at < now() - ${retry} * interval',
    by: "(sent_at IS NULL OR sent_at < now() - interval '1 day' - ${retry} * interval",
  },
  {
    name: 'one now and then never leaves, and nobody hears of it',
    file: 'watch.js',
    from: 'const stops = p.stop_signature;',
    by: 'const stops = p.stop_signature; if (stops === null && BigInt(p.units) % 4n === 0n) continue;',
  },
  {
    name: 'what had left before a freeze is sent again after it',
    file: 'watch.js',
    from: 'goesOn = false',
    by: 'goesOn = true',
  },
  {
    name: 'a bill counts what can still be taken back',
    file: 'views.js',
    from: "collectedFinal: got(shares.filter((p) => p.outcome === 'paid'))",
    by: 'collectedFinal: got(shares.filter((p) => p.seen !== null))',
  },
  {
    name: 'it is sent while everything is frozen',
    file: 'watch.js',
    from: '{ due, tx, goesOn = false }) => !isOverdue(pause, due)',
    by: '{ due, tx, goesOn }) => goesOn === undefined || !isOverdue(pause, due)',
  },
  {
    name: 'a link goes in while everything is frozen',
    file: 'watch.js',
    from: '{ due, tx, goesOn = false }) => !isOverdue(pause, due)',
    by: '{ due, tx, goesOn }) => goesOn !== undefined || !isOverdue(pause, due)',
  },
  {
    name: 'one of a group is over, and none of it is sent',
    beside: true,
    file: 'promises.js',
    from: "said.promises.filter((one) => one.state === 'released')",
    by: "said.promises.filter((_, __, all) => all.some((one) => one.state === 'released'))",
  },
  {
    name: 'a second press never looks whether the first one was written down',
    beside: true,
    file: 'links.js',
    from: 'if (!now?.is_signed)\n                throw err;\n            return waitsAs(now);',
    by: 'throw err;',
  },
];

const WALLET_PROMISES: readonly Plant[] = [
  {
    name: 'each part of the app has a lock of its own',
    file: 'promises.js',
    from: 'await onePerson(tx, userId);\n            await oneAtATime(tx, wallet);',
    by: 'await onePerson(tx, room + userId);\n            await oneAtATime(tx, room + wallet);',
  },
  {
    name: 'what the other part of the app promised is forgotten',
    file: 'promises.js',
    from: 'openOf(tx, wallet, seen.after)',
    by: 'openOf(tx, wallet, seen.after).then((rows) => rows.filter((row) => row.room === room))',
  },
  {
    name: 'off is answered, and new ones are agreed to',
    in: 'money-contract',
    file: 'rules.js',
    from: 'fresh.length > 0 && ward.off',
    by: 'false',
  },
  {
    name: 'off holds only once it is asked a second time',
    file: 'payers.js',
    from: 'off_since = COALESCE(payers.off_since, now())',
    by: 'off_since = CASE WHEN payers.off_since IS NULL THEN NULL ELSE now() END',
  },
  {
    name: 'off names only what one part of the app can still send',
    file: 'payers.js',
    from: 'AND ended IS NULL AND (let_go_at IS NULL',
    by: "AND ended IS NULL AND room = 'people-pay' AND (let_go_at IS NULL",
  },
  {
    name: 'each payment has a day of its own',
    in: 'money-contract',
    file: 'rules.js',
    from: 'const all = [...counted, ...[',
    by: 'const all = [...[',
  },
  {
    name: 'a higher limit holds at once',
    in: 'money-contract',
    file: 'rules.js',
    from: 'will !== null && (holds === null || will < holds)',
    by: 'will !== null',
  },
  {
    name: 'somebody reads what others have paid',
    file: 'payers.js',
    from: 'WHERE user_id = ${userId} ${before',
    by: "WHERE ${userId} <> '' ${before",
  },
  { name: 'nobody waits for what was promised before', file: 'promises.js', from: 'if (missing.length > 0)', by: 'if (false)' },
  {
    name: 'the other part of the app can read it',
    file: 'promises.js',
    from: 'WHERE room = ${room} AND key = ${key} AND user_id',
    by: 'WHERE key = ${key} AND user_id',
  },
  {
    name: 'what nobody could see is shown as nothing',
    file: 'promises.js',
    from: 'if (err instanceof Refusal)\n            return unseenPurse(day);',
    by: "if (err instanceof Refusal)\n            return { ...unseenPurse(day), has: '0', promised: '0', free: '0' };",
  },
  {
    name: 'final while the network can still take it back',
    file: 'watch.js',
    from: 'if (certain.has(name))\n                        await this.ends(row, head.final);',
    by: 'if (taken.has(name))\n                        await this.ends(row, head.newest);',
  },
  {
    name: 'nobody looks whether its block still stands',
    file: 'watch.js',
    from: '(await network.under({ number: row.seen_block, hash: row.seen_block_hash }, newest))',
    by: 'true',
  },
  {
    name: 'over while it can still be sent',
    file: 'watch.js',
    from: 'late = row.dies_at <= final.time',
    by: 'late = row.dies_at <= final.time + 3000n',
  },
  {
    name: 'over as of the newest block',
    file: 'watch.js',
    from: 'late = row.dies_at <= final.time',
    by: 'late = row.dies_at <= final.time + 26n',
  },
  { name: 'paid, whoever got it', file: 'network.js', from: 'return got === to', by: 'return true' },
  {
    name: 'the same key for somebody else',
    in: 'money-contract',
    file: 'rules.js',
    from: '!sameButTheAmount(kept.terms, asked.terms)',
    by: 'false',
  },
  { name: 'more is given back than was paid', in: 'money-contract', file: 'rules.js', from: 'all > of.paid.fact.units', by: 'false' },
  {
    name: 'what was given back before is forgotten',
    in: 'money-contract',
    file: 'rules.js',
    from: 'sum(of.back.filter(',
    by: 'sum([].filter(',
  },
  {
    name: 'free forgets what is promised',
    in: 'money-contract',
    file: 'rules.js',
    from: 'seen.has > promised ? seen.has - promised',
    by: 'true ? seen.has',
  },
  {
    name: 'a smaller amount frees the rest at once',
    in: 'money-contract',
    file: 'rules.js',
    from: 'signed.reduce((a, b) => (a > b ? a : b), 0n)',
    by: '(signed.at(-1) ?? 0n)',
  },
  {
    name: 'what begins on a later day never counts',
    in: 'money-contract',
    file: 'rules.js',
    from: 'validFrom === null || toSeconds(validFrom) <= time + SOON',
    by: 'validFrom === null',
  },
  {
    name: 'only what begins within a minute counts as promised',
    in: 'money-contract',
    file: 'rules.js',
    from: 'const SOON = 43200n;',
    by: 'const SOON = 60n;',
  },
  {
    name: 'a day ahead is not looked at',
    in: 'money-contract',
    file: 'rules.js',
    from: 'usedAround(all, one.at, one.last) > day',
    by: 'usedBy(all, one.at) > day',
  },
  {
    name: 'one of a group is over, so all of it is',
    in: 'money-contract',
    file: 'rules.js',
    from: 'if (ended && !stand)',
    by: 'if (ended)',
  },
  {
    name: 'not enough is said after one look',
    file: 'promises.js',
    from: 'const sameTwice = open.every((row) => seen.gone.has(nameOf(row)) || (left < LOOKS && seen.looked.has(nameOf(row))));',
    by: 'const sameTwice = true;',
  },
  { name: 'a no is forgotten', file: 'promises.js', from: 'await tx `INSERT INTO refused ${tx(rows)} ON CONFLICT DO NOTHING`;', by: '' },
  { name: 'anybody who knows a key can read it', file: 'promises.js', from: ' AND user_id = ${userId} AND wallet = ${wallet}`', by: '`' },
  {
    name: 'anybody can pay out of a wallet',
    in: 'money-contract',
    file: 'rules.js',
    from: 'asked.owner !== null && asked.owner !== userId',
    by: 'false',
  },
  { name: 'anybody can look into a wallet', file: 'promises.js', from: 'whose.owner !== null && whose.owner !== userId', by: 'false' },
  {
    name: 'what contradicts holds nothing up',
    in: 'money-contract',
    file: 'rules.js',
    from: 'fresh.length > 0 && asked.held',
    by: 'false',
  },
  { name: 'what contradicts is not in what is free', file: 'promises.js', from: 'if (whose.held)', by: 'if (false)' },
  {
    name: 'what contradicts holds a wallet up for ever',
    file: 'watch.js',
    from: 'if (row.dies_at <= final.time || taken.has(nameOf(row)))',
    by: 'if (false)',
  },
  {
    name: 'nobody asks whether it is frozen',
    file: 'promises.js',
    from: 'frozen: await app.freeze.frozen(userId), asked',
    by: 'frozen: false, asked',
  },
  {
    name: 'no answer about a freeze is a yes',
    file: 'promises.js',
    from: "throw unseen('it isn’t known whether everything is frozen')",
    by: 'return { frozen: false, asked }',
  },
  { name: 'what was agreed to before goes while it is frozen', file: 'promises.js', from: 'if (frozen)', by: 'if (false)' },
  {
    name: 'given back before it is there for good',
    in: 'money-contract',
    file: 'rules.js',
    from: "of.paid.fact === null || of.paid.end !== 'final'",
    by: 'of.paid.fact === null',
  },
  {
    name: 'given back to whoever',
    in: 'money-contract',
    file: 'rules.js',
    from: '!givesBack({ userId, wallet, terms }, of.paid)',
    by: 'false',
  },
  {
    name: 'more that was signed as well is not written down',
    file: 'promises.js',
    from: "else if (is === 'amount')\n                await alsoFor(tx, { room, terms });",
    by: "else if (is === 'amount')\n                void terms;",
  },
];
const GET_PAID: readonly Plant[] = [
  {
    name: 'one wallet pays two at the same moment, with money for one',
    file: 'purse.js',
    from: 'await oneAtATime(tx, `wallet:${wallet}`);',
    by: '',
  },
  {
    name: "what is signed and hasn't gone is forgotten",
    file: 'purse.js',
    from: 'has - held < units',
    by: 'has < units',
  },
  {
    name: 'a new number each time its words are asked',
    file: 'buys.js',
    from: 'const rows = member(now) && ',
    by: 'for (const p of now.payments) if (p.signature === null) await app.sql `UPDATE payments SET nonce = ${nonceOf(String(Math.random()))} WHERE id = ${p.id} AND signature IS NULL`; now = await whole(app, buyer, id); const rows = member(now) && ',
  },
  {
    name: 'a higher price reaches whoever signed a lower one',
    file: 'rows.js',
    from: '.reduce((a, b) => (b < a ? b : a), BigInt(offer.units))',
    by: '.reduce((a, b) => (b < a ? a : a), BigInt(offer.units))',
  },
  {
    name: 'nobody is shown the lower price',
    file: 'rows.js',
    from: 'isSkipped(p) || isDearer(p, price))',
    by: 'isSkipped(p))',
    scene: 'a lower price is signed, and the days go by',
  },
  {
    name: 'what was signed for less waits for the price of before',
    file: 'rows.js',
    from: '        n: p.n,\n        units: BigInt(p.units),',
    by: '        n: p.n,\n        units: BigInt(p.was_units[0] ?? p.units),',
    scene: 'a lower price is signed, and the days go by',
  },
  { name: 'the higher price is taken after all', file: 'judge.js', from: 'if (p.units > c.units)', by: 'if (false)' },
  {
    name: 'now and then to another wallet',
    file: 'network.js',
    from: 'to: getAddress(t.to)',
    by: "to: t.units % 5n === 0n ? '0x000000000000000000000000000000000000bAd0' : getAddress(t.to)",
  },
  {
    name: 'now and then a unit more',
    file: 'network.js',
    from: 'value: t.units.toString()',
    by: 'value: (t.units + (t.units % 5n === 0n ? 1n : 0n)).toString()',
  },
  { name: 'a bill is paid by whoever comes', file: 'taken.js', from: 'const [taken] = !isOnlyOnce(offer)', by: 'const [taken] = true' },
  { name: 'arrived before a block has it', file: 'judge.js', from: "return sends ? say('sending')", by: "return sends ? say('arrived')" },
  {
    name: 'paid for good while the network can still take it back',
    file: 'watch.js',
    from: ' && this.line.at(block) === blockHash',
    by: '',
  },
  {
    name: 'missed for good while it can still be paid',
    file: 'watch.js',
    from: 'p.valid_before <= head.final.time && (await network.isUnused(termsOf(p), head.final.hash))',
    by: 'p.valid_before <= head.time + 3000n',
  },
  {
    name: 'nobody looks whether its block still stands',
    file: 'watch.js',
    from: 'if (p.seen !== null || outcome !== null)',
    by: 'if (outcome !== null)',
  },
  {
    name: 'one now and then never leaves, and nobody hears of it',
    file: 'watch.js',
    from: 'const stops = p.stop_signature;',
    by: 'const stops = p.stop_signature; if (stops === null && BigInt(p.units) % 4n === 0n) continue;',
  },
  {
    name: 'what got lost is never sent again',
    file: 'watch.js',
    from: 'OR p.sent_at < now() - ${app.settings.GET_PAID_RETRY_SECONDS} *',
    by: "OR p.sent_at < now() - interval '1 day' - ${app.settings.GET_PAID_RETRY_SECONDS} *",
  },
  {
    name: 'it is sent while everything is frozen',
    file: 'watch.js',
    from: 'may: async () => stops !== null || free(p)',
    by: 'may: async () => true',
  },
  { name: 'whoever froze everything can sign', file: 'buys.js', from: 'await notFrozen(app, owners);', by: '' },
  {
    name: 'a wallet that comes without signing in belongs to nobody',
    file: 'buys.js',
    from: 'buyer.userId === null ? await ownersOf(app, wallet) : [buyer.userId]',
    by: 'buyer.userId === null ? [] : [buyer.userId]',
  },
  {
    name: 'anybody can read a purchase',
    file: 'buys.js',
    from: ' AND (m.buyer = ${buyer.of} OR m.user_id = ${buyer.userId})`, 1);',
    by: '`, 1);',
  },
  {
    name: 'anybody can give back what came to somebody else',
    file: 'backs.js',
    from: 'const [pay] = await tx `SELECT * FROM payments WHERE id::text = ${asked.payment} AND owner = ${who.id} AND',
    by: 'const [pay] = await tx `SELECT * FROM payments WHERE id::text = ${asked.payment} AND',
  },
  {
    name: 'what was sent and then stopped leaves its dollars free',
    file: 'purse.js',
    from: '(dead_at IS NULL OR (was_sent AND valid_before > ${now}))',
    by: '(dead_at IS NULL)',
  },
  // Two lines stand behind each other there, and either of them is enough.
  {
    name: 'two that go back side by side are more than came',
    file: 'backs.js',
    from: 'if (BigInt(back.units) > left)\n                throw more(left);\n            // On another device they may have given some of it back meanwhile. What they decided on here was more than is left now.\n            if (back.left_units !== null && left < BigInt(back.left_units))\n                throw changed(left);',
    by: '',
  },
  {
    name: 'what goes back is still called theirs',
    file: 'views.js',
    from: 'left: toAmount(cameUnits(p) - back - coming - kept)',
    by: 'left: toAmount(cameUnits(p) - coming - kept)',
  },
  {
    name: 'the sum on top forgets what went back',
    file: 'views.js',
    from: 'arrived: parts && toAmount(parts.wallet + parts.spending)',
    by: 'arrived: parts && toAmount(parts.got)',
  },
  {
    name: 'its seller reads that somebody froze their account',
    file: 'views.js',
    from: ".map((p) => (p.why === 'paused' || p.why === 'frozen' ? { ...p, state: p.state === 'to_sign' ? 'held' : p.state, why: null } : p))",
    by: '',
  },
  {
    name: 'what was due in a freeze goes by itself after it',
    file: 'people.js',
    from: 'now || (changedAt !== null && changedAt >= due)',
    by: 'now',
  },
  {
    name: 'whoever signs what a freeze kept back needn’t say that they want it now',
    file: 'buys.js',
    from: 'if (!payNow && all.some(',
    by: 'if (false && all.some(',
  },
  {
    name: 'somebody who stopped is charged for the next month',
    file: 'buys.js',
    from: "await tx `UPDATE members SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE id = ${m.id}`;\n        // From here on none of it is sent. One that is out already may still arrive, and then it stands in the list.\n        await tx `UPDATE payments SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE member_id = ${m.id} AND kind = 'pay' AND outcome IS NULL AND seen IS NULL`;",
    by: '',
  },
  {
    name: 'whoever has missed a month is charged for the ones after it',
    file: 'judge.js',
    from: 'if (now >= p.validBefore || over || c.stopAsked || (member && !mayBeIn) || isPaid)',
    by: 'if (now >= p.validBefore)',
  },
  {
    name: 'refused after it was taken',
    file: 'buys.js',
    from: 'for (const no of questions)',
    by: "if (Math.random() < 0.1) throw over('no'); for (const no of questions)",
  },
  { name: 'free days are given a second time', file: 'free.js', from: 'return had !== undefined;', by: 'return false;' },
  {
    name: 'free days run from when the link was opened',
    file: 'rows.js',
    from: 'return now >= first.covers_from - (isTrial(whole) ? BigInt(whole.offer.free_days) * DAY : 0n);',
    by: 'return false;',
  },
  {
    name: 'what was signed for an exchange goes on the days of before',
    file: 'rows.js',
    from: 'covers_from !== null && covers_from - 1n > valid_after ? covers_from - 1n : valid_after',
    by: 'valid_after',
  },
  {
    name: 'it takes twice as much as it costs to be enough',
    file: 'purse.js',
    from: 'has - held < units',
    by: 'has - held < units * 2n',
  },
  {
    name: 'what goes back isn’t named as that',
    file: 'promises.js',
    from: 'p.pay !== null && p.pay.promise_no !== null && p.pay.to_wallet === p.from_wallet ? keyOf(p.pay) : null',
    by: 'null',
    beside: true,
  },
  {
    name: 'nobody asks whoever keeps the promises',
    file: 'buys.js',
    from: 'if (promises !== null && payer !== null) {',
    by: 'if (false) {',
    beside: true,
  },
  {
    name: 'nobody asks whoever keeps the promises about money that goes back',
    file: 'backs.js',
    from: 'no = promises === null ? null : await promises.next(tx)',
    by: 'no = null',
    beside: true,
  },
  {
    name: 'it is sent before anybody has said yes',
    // Written down as one that nobody has to be asked about. Three places look at that, so one of them alone changes nothing.
    file: 'buys.js',
    from: 'by_user = ${payer}, asks = ${no !== null}',
    by: 'by_user = ${payer}, asks = false',
    beside: true,
  },
  {
    name: 'a no leaves the signature where it is',
    file: 'promises.js',
    from: "signature = NULL, signed_at = NULL, was_units = '{}', no_code = ${code}",
    by: 'no_code = ${code}',
    beside: true,
  },
  {
    name: 'what is on its way reads as if it never goes',
    file: 'judge.js',
    from: 'if (p.stopAsked || p.dead || verdict.dies.has(p.id))',
    by: 'if (p.stopAsked || p.dead || verdict.dies.has(p.id) || verdict.send.has(p.id))',
  },
  {
    name: 'a month that we missed reads as if it was still to come',
    file: 'judge.js',
    from: "say(p.outcome === null ? 'stopping' : 'missed', 'ours')",
    by: "say(p.outcome === null ? 'stopping' : 'planned')",
  },
];

const OF: Readonly<Record<string, readonly Plant[]>> = {
  'people-pay': PEOPLE_PAY,
  'get-paid': GET_PAID,
  'wallet-promises': WALLET_PROMISES,
};

const HERE = fileURLToPath(new URL('.', import.meta.url));
const { values: v } = parseArgs({
  options: {
    /** Which part they are planted in. */
    /** The parts of each day, if it isn't the planted one alone. */
    with: { type: 'string' },
    from: { type: 'string', default: '1' },
    of: { type: 'string', default: 'people-pay' },
    /** The number of one of them, to play it alone. */
    only: { type: 'string' },
    days: { type: 'string', default: '60' },
    /** As many days as fit in this time, for each of them, and not `days`. Many need some luck: one was seen on day 10, and the next time not in 60. */
    minutes: { type: 'string' },
    'at-once': { type: 'string', default: '4' },
    /** `2/8`: every eighth one, from the second on. */
    part: { type: 'string', default: '1/1' },
    /** Only looks whether each of them still has its place. */
    fits: { type: 'boolean', default: false },
    out: { type: 'string', default: mkdtempSync(join(tmpdir(), 'money-plants-')) },
  },
});
const [part = 1, parts = 1] = v.part.split('/').map(Number);
const [kind, plants] = [PARTS[v.of], OF[v.of]];
if (kind === undefined || plants === undefined) throw new Error(`no part is called ${v.of}`);
const service = resolve(HERE, '../../../services', kind.service);

/** Everything as it is, but for one package that can be changed. */
function modulesWith(copy: string, name: string): string {
  const [real, mine] = [join(service, 'node_modules'), join(copy, 'node_modules')];
  const link = (from: string, to: string, but: string) => {
    mkdirSync(to, { recursive: true });
    for (const one of readdirSync(from)) if (one !== but) symlinkSync(realpathSync(join(from, one)), join(to, one));
  };
  link(real, mine, '@intafaced');
  link(join(real, '@intafaced'), join(mine, '@intafaced'), name);
  const [from, to] = [realpathSync(join(real, '@intafaced', name)), join(mine, '@intafaced', name)];
  mkdirSync(to);
  for (const what of ['dist', 'package.json']) cpSync(join(from, what), join(to, what), { recursive: true });
  symlinkSync(join(from, 'node_modules'), join(to, 'node_modules'));
  return to;
}
let missed = 0;
for (const [i, plant] of plants.entries()) {
  if (v.only === undefined ? i % parts !== part - 1 : i !== Number(v.only) - 1) continue;
  const copy = copyOf(service, { modules: plant.in === undefined });
  try {
    change(plant.in === undefined ? copy : modulesWith(copy, plant.in), plant.name, plant);
  } catch (err) {
    rmSync(copy, { recursive: true, force: true });
    if (!v.fits) throw err;
    process.stdout.write(`${i + 1}. ${messageOf(err)}\n`);
    process.exitCode = 1;
    continue;
  }
  if (v.fits) {
    rmSync(copy, { recursive: true, force: true });
    continue;
  }
  const said = await new Promise<string>((done) => {
    const out = join(v.out, `plant-${i + 1}`);
    const words = [
      join(HERE, 'play.js'),
      '--first',
      '--part',
      v.with ?? (plant.beside ? `wallet-promises,${v.of}` : v.of),
      '--planted',
      v.of,
      '--from',
      v.from,
      ...(plant.scene !== undefined
        ? ['--scenes', plant.scene]
        : v.minutes === undefined
          ? ['--days', v.days]
          : ['--days', '9000', '--minutes', v.minutes]),
      '--at-once',
      v['at-once'],
      '--service',
      copy,
      '--out',
      out,
    ];
    const child = spawn(process.execPath, words, { stdio: ['ignore', 'pipe', 'inherit'] });
    let heard = '';
    child.stdout.on('data', (some: Buffer) => (heard += some.toString()));
    child.once('close', () => done(heard));
  });
  rmSync(copy, { recursive: true, force: true });
  const caught = said.split('\n').filter((line) => /^day \d+, step/.test(line));
  if (caught.length === 0) missed++;
  process.stdout.write(`${caught.length > 0 ? 'caught' : 'MISSED'}  ${plant.name}: ${caught[0] ?? said.trim().split('\n').at(-1)}\n`);
}
if (missed > 0) process.exitCode = 1;
