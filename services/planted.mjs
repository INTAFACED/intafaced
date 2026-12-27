// node planted.mjs list | node planted.mjs plant <id>   (run in the repository's root)
import { readFileSync, writeFileSync } from 'node:fs';
const P = 'services/svc-partner-desk/src/domain/',
  Q = 'services/svc-payout-desk/src/',
  C = 'services/svc-payout-desk/contracts/';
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
  // the payout contract, and the four small ones that only read. What stands on the network is pinned by its fingerprint, so a changed
  // PayoutDesk is planted as a new version of it: source, compiled code and fingerprint together.
  c01: {
    why: 'a wallet that only delegates (EIP-7702) counts as a contract',
    file: C + 'ListCheck.sol',
    from: 'if (size != 0 && !(size == 23 && head == 0xef0100)) flag += 2;',
    to: 'if (size != 0) flag += 2;',
    runs: 'contract',
  },
  c02: {
    why: 'a chain that keeps no old blocks answers with nothing instead of failing',
    file: C + 'BlockHashes.sol',
    from: 'if or(iszero(ok), or(iszero(eq(returndatasize(), 32)), iszero(mload(at)))) { revert(0, 0) }',
    to: 'if iszero(ok) { revert(0, 0) }',
    runs: 'contract',
  },
  c03: {
    why: 'whether it has paid is said with the block before',
    file: C + 'PaidCheck.sol',
    from: 'mstore(0, number())',
    to: 'mstore(0, sub(number(), 1))',
    runs: 'contract',
  },
  c04: {
    why: 'the number of transactions is proven with the wrong account',
    file: C + 'SentCheck.sol',
    from: 'mstore(64, address())',
    to: 'mstore(64, caller())',
    runs: 'contract',
  },
  c05: {
    why: 'too little gas leaves people out instead of stopping everything',
    file: C + 'PayoutDesk.sol',
    from: '            if (gasleft() < ROOM) revert NotEnoughGas();\n',
    to: '',
    runs: 'contract',
  },
  c06: {
    why: 'the money of a refused person stays in the contract',
    file: C + 'PayoutDesk.sol',
    from: 'if (returned != 0 && !TOKEN.transfer(p.firm, returned)) revert ReturnFailed();',
    to: 'if (returned > total) revert ReturnFailed();',
    runs: 'contract',
  },
  c07: {
    why: 'two signed versions of one payout are both paid',
    file: C + 'PayoutDesk.sol',
    from: 'if (paidOut[p.firm][p.id]) revert AlreadyPaidOut();',
    to: 'if (paidOut[p.firm][p.id] && lines.length == 0) revert AlreadyPaidOut();',
    runs: 'contract',
  },
  c08: {
    why: 'the contract pays without the second approver',
    file: C + 'PayoutDesk.sol',
    from: 'if (!_signed(p.secondApprover, digest, secondSignature)) revert SecondApprovalInvalid();',
    to: 'if (!_signed(p.secondApprover, digest, secondSignature) && secondSignature.length == 65) revert SecondApprovalInvalid();',
    runs: 'contract',
  },
  // second round: files that no mistake above aims at
  s01: {
    why: 'after the end of the early time the larger part is still given out',
    file: P + 'early.ts',
    from: 'const recipients = shrunk(split.recipients, row.later_share);',
    to: 'const recipients = shrunk(split.recipients, Math.max(row.later_share, row.share));',
    runs: 'early',
  },
  s02: {
    why: 'the end of the early time accepts a split for a member who never did',
    file: P + 'early.ts',
    from: ' AND left_at IS NULL AND accepted_version = ${split.version}`',
    to: ' AND left_at IS NULL`',
    runs: 'early',
  },
  s03: {
    why: 'a look counts although another copy wrote something meanwhile',
    file: P + 'settle.ts',
    from: 'WHERE ${still} AND ${unchanged} RETURNING id`',
    to: 'WHERE ${still} RETURNING id`',
    runs: 'meanwhile',
  },
  s04: {
    why: 'an order that another copy saw at the exchange is called "not placed"',
    file: P + 'settle.ts',
    from: "(contradiction IS DISTINCT FROM 'open' OR ${against === 'open'})",
    to: "(true OR ${against === 'open'})",
    runs: 'meanwhile',
  },
  s05: {
    why: 'the moment up to which an order is known to be absent goes back',
    file: P + 'settle.ts',
    from: 'absent_ms = greatest(absent_ms, ${searched(finding, began)}::bigint)',
    to: 'absent_ms = ${searched(finding, began)}::bigint',
    runs: 'fourth last-search',
  },
  s06: {
    why: 'a reading that already holds a trade is taken for one from before it',
    file: P + 'settle.ts',
    from: '${atOnce(order) ?? sure(look).no}',
    to: '${atOnce(order) === null ? sure(look).no : sure(look).no}',
    runs: 'fifth hidden seventh',
  },
  s07: {
    why: 'a trade that closes the position proves all trades before it',
    file: P + 'settle.ts',
    from: 'OR (o.reduce_only AND f.size > 0 AND f.size = o.answered_size))`',
    to: 'OR (o.reduce_only AND f.closed))`',
    runs: 'proof third',
  },
  s08: {
    why: 'a position from before the end of an order proves its trades',
    file: P + 'settle.ts',
    from: '    if (held.at < Number(order.finished_ms ?? asked)) continue;\n',
    to: '',
    runs: 'third proof',
  },
  s09: {
    why: 'a late trade leaves "complete up to" where it was',
    file: P + 'settle.ts',
    from: 'WHERE account = ${account} AND agreed_to_ms >= ${f.time}`',
    to: 'WHERE account = ${account} AND agreed_to_ms >= ${f.time} AND false`',
    runs: 'hidden fourth fewer',
  },
  s10: {
    why: 'a closed day goes on naming an order that was cleared up',
    file: P + 'settle.ts',
    from: 'if (unsure.length === 0) return;',
    to: 'if (unsure.length >= 0) return;',
    runs: 'fewer',
  },
  s11: {
    why: 'the totals of an address from an older split are not read any more',
    file: P + 'statement.ts',
    from: 'SELECT DISTINCT address FROM partner_desk.desk_split_recipients WHERE desk_id = ${deskId}`;\n    const addresses',
    to: 'SELECT DISTINCT address FROM partner_desk.desk_split_recipients WHERE desk_id = ${deskId} AND version = (SELECT max(version) FROM partner_desk.desk_splits WHERE desk_id = ${deskId})`;\n    const addresses',
    runs: 'proof',
  },
  s12: {
    why: 'a trade that came without our fee changes nothing about the next order',
    file: P + 'settle.ts',
    from: 'if (builderFee + FEE_SHORT < ',
    to: 'if (builderFee < 0n && builderFee + FEE_SHORT < ',
    runs: 'sixth proof',
  },
  c09: {
    why: 'a small contract is changed and not compiled again',
    file: C + 'ListCheck.sol',
    from: 'if (size != 0 && !(size == 23 && head == 0xef0100)) flag += 2;',
    to: 'if (size != 0) flag += 2;',
    runs: 'contract',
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
  // A changed contract is compiled, and its fingerprint is the new one, as for a real new version.
  if (id.startsWith('c') && id !== 'c09') {
    const { spawnSync } = await import('node:child_process');
    const run = spawnSync(process.execPath, ['scripts/compile.mjs'], { cwd: 'services/svc-payout-desk', encoding: 'utf8' });
    if (run.status !== 0) throw new Error(run.stderr);
    const again = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {keccak256} from 'viem'; import {readFileSync} from 'node:fs'; const a=JSON.parse(readFileSync('contracts/PayoutDesk.json','utf8')); console.log(keccak256(a.runtimeCode)+' '+keccak256(a.creationCode))",
      ],
      { cwd: 'services/svc-payout-desk', encoding: 'utf8' },
    );
    const [runtime, creation] = again.stdout.trim().split(' ');
    const net = Q + 'chain/network.ts';
    let t = readFileSync(net, 'utf8');
    t = t
      .replace(/(FINGERPRINTS[\s\S]*?runtime: ')0x[0-9a-f]{64}/, `$1${runtime}`)
      .replace(/(FINGERPRINTS[\s\S]*?creation: ')0x[0-9a-f]{64}/, `$1${creation}`);
    writeFileSync(net, t);
  }
}
