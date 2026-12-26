/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import {
  decodeFunctionData,
  encodeErrorResult,
  encodeEventTopics,
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  numberToHex,
  sliceHex,
  type Address,
  type Hex,
} from 'viem';
import { Reverted, USDC_ABI, type Call, type Contract } from '@intafaced/pretend-chain';
import { PAYOUT_DESK } from '../../src/chain/artifact.js';
import { digestOf, ownSignature } from '../../src/chain/chain.js';
import { authorizationNonce, DESK_ABI, listHash, NOBODY, secondTypedData } from '../../src/chain/desk.js';

/**
 * What PayoutDesk.sol does, written a second time for the pretend network. It calls the token as the real one does, and a line that the token
 * refuses goes back. **It proves nothing about the real contract:** that needs Anvil, see README.md.
 */
export class PayoutDesk implements Contract<{ paid: Set<string> }> {
  constructor(
    readonly address: Address,
    private readonly token: Address,
  ) {}
  /** The service compares the code at its start. */
  readonly code = PAYOUT_DESK.runtimeCode;
  start = () => ({ paid: new Set<string>() });
  copy = (s: { paid: Set<string> }) => ({ paid: new Set(s.paid) });
  async run(call: Call, s: { paid: Set<string> }): Promise<Hex> {
    const asked = decodeFunctionData({ abi: DESK_ABI, data: call.data });
    if (asked.functionName === 'paidOut') {
      const [firm, id] = asked.args;
      return encodeFunctionResult({ abi: DESK_ABI, functionName: 'paidOut', result: s.paid.has(`${firm.toLowerCase()}:${id}`) });
    }
    if (asked.functionName !== 'pay') throw new Reverted(null);
    const [p, words, firmSignature, secondSignature] = asked.args;
    const no = (errorName: 'AlreadyPaidOut' | 'SecondApprovalInvalid') =>
      new Reverted(null, encodeErrorResult({ abi: DESK_ABI, errorName }));
    const firm = p.firm.toLowerCase() as Address;
    if (s.paid.has(`${firm}:${p.id}`)) throw no('AlreadyPaidOut');
    s.paid.add(`${firm}:${p.id}`);
    const lines = words.map((word) => ({ address: sliceHex(numberToHex(word, { size: 32 }), 12) as Address, units: word >> 160n }));
    const second = p.secondApprover === NOBODY ? null : (p.secondApprover.toLowerCase() as Address);
    const terms = { contract: this.address, firm, chainPayoutId: p.id, secondApprover: second, validBefore: p.validBefore };
    const nonce = authorizationNonce(terms, listHash(lines));
    const total = lines.reduce((sum, l) => sum + l.units, 0n);
    if (second && !(await ownSignature(second, digestOf(secondTypedData(terms, { nonce, total, people: lines.length })), secondSignature)))
      throw no('SecondApprovalInvalid');
    const token = (functionName: 'transfer' | 'receiveWithAuthorization', args: any) =>
      call.call(this.token, encodeFunctionData({ abi: USDC_ABI, functionName, args }));
    await token('receiveWithAuthorization', [firm, this.address, total, 0n, p.validBefore, nonce, firmSignature]);
    let returned = 0n;
    for (const [i, line] of lines.entries()) {
      try {
        await token('transfer', [line.address, line.units]);
      } catch (err) {
        if (!(err instanceof Reverted)) throw err;
        returned += line.units;
        const topics = encodeEventTopics({ abi: DESK_ABI, eventName: 'LineReturned', args: { id: p.id, index: BigInt(i) } }) as Hex[];
        call.log(topics, encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [line.address, line.units]));
      }
    }
    if (returned > 0n) await token('transfer', [firm, returned]);
    const topics = encodeEventTopics({ abi: DESK_ABI, eventName: 'PaidOut', args: { firm, id: p.id, authorization: nonce } }) as Hex[];
    const words3 = [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }] as const;
    call.log(topics, encodeAbiParameters(words3, [BigInt(lines.length), total - returned, returned]));
    return encodeFunctionResult({ abi: DESK_ABI, functionName: 'pay', result: [total - returned, returned] });
  }
}
