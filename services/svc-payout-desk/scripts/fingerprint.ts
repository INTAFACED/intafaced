import { readFileSync } from 'node:fs';
import { formatAmount, sum } from '@intafaced/money-math';
import type { TypedData } from '@intafaced/payout-desk-contract';
import { hashTypedData, type Address, type Hex } from 'viem';
import { authorizationNonce, firmTypedData, listHash, safeTypedData, secondTypedData } from '../src/chain/desk.js';
import { readList } from '../src/domain/list.js';
import { toTokenUnits } from '../src/money.js';

/**
 * For an approver who does not want to trust our page. Computes what the wallet must show from their own copy of the list, without
 * asking any server.
 *
 *   npm run fingerprint -- <list.csv> <contract> <firm's wallet> <payout> <second approver or none> <until>
 *
 * The contract, the firm's wallet and the second approver must come from somewhere else than the approval page: the firm wrote them
 * down when it started. Every value has to be the same in the wallet, not only the nonce. A taken-over page could ask for a signature
 * with the right nonce that sends the money to somebody else.
 */
const [file, contract, firm, payout, second, until] = process.argv.slice(2);
const address = /^0x[0-9a-fA-F]{40}$/;
if (
  file === undefined ||
  !address.test(contract ?? '') ||
  !address.test(firm ?? '') ||
  !/^0x[0-9a-f]{64}$/.test(payout ?? '') ||
  !(second === 'none' || address.test(second ?? '')) ||
  !/^\d{1,12}$/.test(until ?? '')
) {
  process.stderr.write("Use: npm run fingerprint -- <list.csv> <contract> <firm's wallet> <payout> <second approver or none> <until>\n");
  process.exit(2);
}
const lines = readList({ csv: readFileSync(file, 'utf8') });
const bad = lines.findIndex((l) => l.address === null || l.amount === null);
if (bad >= 0) {
  process.stderr.write(`Line ${lines[bad]!.line} cannot be read, so this list cannot be what is being signed.\n`);
  process.exit(1);
}
const terms = {
  contract: contract as Address,
  firm: firm as Address,
  chainPayoutId: payout as Hex,
  secondApprover: second === 'none' ? null : (second as Address),
  validBefore: BigInt(until!),
};
const total = lines.reduce((all, l) => all + toTokenUnits(l.amount!), 0n);
const nonce = authorizationNonce(terms, listHash(lines.map((l) => ({ address: l.address!, units: toTokenUnits(l.amount!) }))));
const money = firmTypedData(terms, nonce, total);
const safe = safeTypedData(terms.firm, hashTypedData(money as never));
const show = (title: string, data: TypedData, more: Record<string, string> = {}) => {
  const rows = {
    type: data.primaryType,
    contract: String(data.domain.verifyingContract),
    ...(data.message as Record<string, string>),
    ...more,
  };
  return `\n${title}\n${Object.entries(rows)
    .map(([name, value]) => `  ${name.padEnd(14)}${value}\n`)
    .join('')}`;
};
process.stdout.write(
  `People  ${lines.length}\nTotal   ${formatAmount(sum(lines.map((l) => l.amount!)))} USDC\n` +
    show("The firm's own wallet must show exactly this. Do not sign when one line differs:", money) +
    (terms.secondApprover === null ? '' : show('The second approver:', secondTypedData(terms, { nonce, total, people: lines.length }))) +
    show('If the firm pays from a Safe, its owners see this instead:', safe, { 'or this hash': hashTypedData(safe as never) }),
);
