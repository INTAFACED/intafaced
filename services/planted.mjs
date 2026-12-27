// node planted.mjs list | node planted.mjs plant <id>   (run in the repository's root)
import { readFileSync, writeFileSync } from 'node:fs';
const P = 'services/svc-partner-desk/src/domain/',
  Q = 'services/svc-payout-desk/src/';
export const PLANTED = {
  // partner desk
  p01: {
    why: 'two looks right after each other are enough for "not placed"',
    file: P + 'look.ts',
    from: 'began >= firstEnded + lagMs',
    to: 'began >= firstEnded + 0 * lagMs',
    runs: 'old-answers standstill',
  },
  p02: {
    why: 'lists that are provably behind are believed',
    file: P + 'look.ts',
    from: '  if (orders.some((o) => o.at <= began && o.traded > o.listed)) return true;\n',
    to: '  if (orders.length > 1e9) return true;\n',
    runs: 'standstill',
  },
  p03: {
    why: 'two lists in a row are taken for two looks',
    file: P + 'settle.ts',
    from: 'look_ms + ${ctx.env.VENUE_LAG_MS} <= ${asked})`',
    to: 'look_ms <= ${asked})`',
    runs: 'old-answers',
  },
  p04: {
    why: 'a day closes although a trade came while it was worked out',
    file: P + 'statement.ts',
    from: 'if (await stirredSince(tx, { deskId, period, stirred })) return false;',
    to: 'await stirredSince(tx, { deskId, period, stirred });',
    runs: 'between',
  },
  p05: {
    why: 'a statement is put together from several moments',
    file: P + 'statement.ts',
    from: "ctx.sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY',",
    to: "ctx.sql.begin('READ ONLY',",
    runs: 'between',
  },
  p06: {
    why: 'a late trade from just after midnight does not wake the day it belongs to',
    file: P + 'statement.ts',
    from: 'Math.max(...[view.to, ...view.recipients.map((x) => x.check.to ?? view.to)].map(Date.parse))',
    to: 'Date.parse(view.to)',
    runs: 'seventh',
  },
  p07: {
    why: 'money of a trade that is never listed hides a missing payment',
    file: P + 'statement.ts',
    from: 'neverListed: timesOf(false),',
    to: 'neverListed: timesOf(false).slice(0, 0),',
    runs: 'sixth',
  },
  p08: {
    why: 'an order of unknown size is no exception',
    file: P + 'statement.ts',
    from: 'unsure: [...timesOf(true), ...hiding.map((o) => ({ from: Number(o.since), to: Number(o.last) }))],',
    to: 'unsure: hiding.map((o) => ({ from: Number(o.since), to: Number(o.last) })),',
    runs: 'sixth',
  },
  p09: {
    why: 'a closing order counts as complete although another one still misses trades',
    file: P + 'settle.ts',
    from: 'const before = others || !read.whole ?',
    to: 'const before = (others && !read.whole) || !read.whole ?',
    runs: 'third proof',
  },
  p10: {
    why: 'only the newest split is looked at',
    file: P + 'statement.ts',
    from: '(until IS NULL OR until >= ${fromMs - CLOCK_MARGIN_MS})',
    to: '(until IS NULL OR until >= ${fromMs + 1e13})',
    runs: 'proof',
  },
  p11: {
    why: 'the last search counts although the order can be hidden in a full millisecond',
    file: P + 'look.ts',
    from: "(finding.kind === 'against' && (finding.why === 'position' || finding.why === 'unclear')) ? began",
    to: "finding.kind === 'against' ? began",
    runs: 'last-search',
  },
  p12: {
    why: 'an old answer opens a finished order again',
    file: P + 'settle.ts',
    from: "AND venue_filled <= ${filled}::numeric AND (${state !== 'open'} OR finished_ms IS NULL OR ${givenUp}) RETURNING id`",
    to: 'AND (${filled}::numeric >= 0 OR ${givenUp}) RETURNING id`',
    runs: 'old-answers',
  },
  // payout desk
  q01: {
    why: 'a stolen key can shut the other keys',
    file: Q + 'domain/firms.ts',
    from: '  if (id !== holder.keyId) withWallet(holder);\n',
    to: '',
    runs: 'desk',
  },
  q02: {
    why: 'a wallet contract sends our server to an address of its choice',
    file: Q + 'chain/chain.ts',
    from: 'ccipRead: false,',
    to: '',
    runs: 'attack',
  },
  q03: {
    why: 'a sign-in works a second time',
    file: Q + 'domain/firms.ts',
    edits: [
      ['WHERE message = ${message} AND used_at IS NULL AND expires_at > now()`', 'WHERE message = ${message} AND expires_at > now()`'],
      ['WHERE nonce = ${row.nonce} AND used_at IS NULL RETURNING nonce`', 'WHERE nonce = ${row.nonce} RETURNING nonce`'],
    ],
    runs: 'desk',
  },
  q04: {
    why: 'a signature for settings signs somebody in',
    file: Q + 'domain/firms.ts',
    from: '  if (settings !== null) throw wrongPurpose();\n',
    to: '  void settings;\n',
    runs: 'attack',
  },
  q05: {
    why: 'an owner who was removed from the Safe still finishes a sign-in',
    file: Q + 'domain/firms.ts',
    from: '  if (bySafeOwner && !(await onChain(app.chain.safe(row.wallet, true)))?.owners.includes(row.signer)) throw no();\n',
    to: '',
    runs: 'attack',
  },
  q06: {
    why: 'the keys of a removed owner go on',
    file: Q + 'domain/firms.ts',
    from: "if (row.wallet_kind === 'safe' && (await isRemoved(app, row.wallet, row.made_by))) throw no();",
    to: "if (row.wallet_kind === 'safe' && (await isRemoved(app, row.wallet, row.made_by))) void no;",
    runs: 'attack',
  },
  q07: {
    why: 'one owner of a Safe takes over the desk of the whole Safe',
    file: Q + 'domain/firms.ts',
    all: true,
    from: 'if (own.wallet_kind !== kind) throw otherWay();',
    to: 'if (own.wallet_kind !== kind) void otherWay;',
    runs: 'attack safe',
  },
  q08: {
    why: 'a Safe that asks for more signatures than were given is never asked again',
    file: Q + 'domain/approvals.ts',
    from: '  if (!seen || seen.version !== version) return false;\n',
    to: '  if (!seen || seen.version !== version || version > 0) return false;\n',
    runs: 'attack',
  },
  q09: {
    why: 'a firm changes the payout of another one',
    file: Q + 'domain/payouts.ts',
    from: 'SELECT * FROM payouts WHERE id = ${id} AND firm_id = ${holder.firmId} ${holder.onlyPrepare',
    to: 'SELECT * FROM payouts WHERE id = ${id} ${holder.onlyPrepare',
    runs: 'desk',
  },
  q10: {
    why: 'a waiting transaction is raised by less than nodes take',
    file: Q + 'chain/relayer.ts',
    from: '((old * 5n) / 4n + 1n > now ? (old * 5n) / 4n + 1n : now)',
    to: '(old + 1n > now ? old + 1n : now)',
    runs: 'chain',
  },
  q11: {
    why: 'the signatures of a Safe are put together in the order they came',
    file: Q + 'chain/desk.ts',
    from: 'concat([...list].sort((a, b) => (BigInt(a.approver) < BigInt(b.approver) ? -1 : 1)).map(',
    to: 'concat([...list].map(',
    runs: 'safe attack',
  },
};
const [, , what, id] = process.argv;
if (what === 'list') console.log(Object.keys(PLANTED).join(' '));
if (what === 'runs') console.log(PLANTED[id].runs);
if (what === 'plant') {
  const m = PLANTED[id];
  let text = readFileSync(m.file, 'utf8');
  for (const [from, to] of m.edits ?? [[m.from, m.to]]) {
    const n = text.split(from).length - 1;
    if (n === 0 || (n > 1 && !m.all)) throw new Error(`${id}: found ${n} times`);
    text = text.replaceAll(from, () => to);
  }
  writeFileSync(m.file, text);
  console.log(`PLANTED ${id}: ${m.why}`);
}
