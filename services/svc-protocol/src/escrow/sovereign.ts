import {
  ContractFunctionExecutionError,
  ContractFunctionZeroDataError,
  encodeFunctionData,
  getAddress,
  parseAbi,
  parseAbiItem,
  sha256,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import type { ProtocolEscrowBuild, ProtocolEscrowBuildInput, ProtocolEscrowDeal, ProtocolEscrowStatus } from '@intafaced/contracts';
import { ESCROW_AUDIT_EXTERNAL, ESCROW_DEAL_NOT_FOUND, ESCROW_JUDGE_UNSET, ESCROW_NOT_DEPLOYED } from '@intafaced/contracts/protocol-escrow';
import { isZeroAddress } from '../chain/availability.js';
import { isExecutionRevert } from '../chain/revert.js';

export class EscrowRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'EscrowRefusal';
  }
}

const SOVEREIGN_ESCROW_ABI = parseAbi([
  'function open(address buyer, address token, uint128 amount, address arbiter, uint32 paymentWindow, bytes32 orderRef) returns (uint256)',
  'function lock(uint256 dealId)',
  'function release(uint256 dealId)',
  'function markPaid(uint256 dealId)',
  'function refund(uint256 dealId)',
  'function returnToSeller(uint256 dealId)',
  'function dispute(uint256 dealId)',
  'function nextDealId() view returns (uint256)',
  'function deals(uint256 dealId) view returns (address seller, address buyer, address token, uint128 amount, address arbiter, uint32 paymentWindow, uint64 paymentDeadline, uint8 status, bytes32 orderRef)',
]);
const ESCROW_JUDGE_ABI = parseAbi([
  'function escrow() view returns (address)',
  'function pending(uint256 dealId) view returns (address judge, bool releaseToBuyer)',
  'function rule(uint256 dealId, bool releaseToBuyer)',
]);
const APPROVE_ABI = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
const DEAL_OPENED = parseAbiItem(
  'event DealOpened(uint256 indexed dealId, address indexed seller, address indexed buyer, address token, uint128 amount, address arbiter, uint32 paymentWindow, bytes32 orderRef)',
);
const DEAL_DISPUTED = parseAbiItem('event DealDisputed(uint256 indexed dealId, address indexed by)');

const STATES = { 1: 'open', 2: 'locked', 3: 'paid', 4: 'disputed', 5: 'released', 6: 'refunded' } as const;
const MAX_UINT128 = (1n << 128n) - 1n;

export interface EscrowChain {
  getBlock: PublicClient['getBlock'];
  readContract: PublicClient['readContract'];
  getLogs: PublicClient['getLogs'];
}

export interface EscrowSetting {
  chainId: number;
  escrow: Address | null;
  judge: Address | null;
  mainnet: boolean;
}

export const orderRefOf = (orderId: string): Hex => sha256(stringToHex(orderId.toLowerCase()));

function networkLabel(chainId: number): string {
  return chainId === 84532 ? 'Base Sepolia testnet, not INTACHAIN' : `TEST chain ${chainId}, not INTACHAIN`;
}

function refuseMainnet(setting: EscrowSetting) {
  if (setting.mainnet)
    throw new EscrowRefusal(
      ESCROW_AUDIT_EXTERNAL,
      'the escrow contract has no external audit, so a mainnet deal is switched off in this build; testnet only.',
    );
}

function requireP2pEscrow(setting: EscrowSetting): Address {
  refuseMainnet(setting);
  if (setting.escrow === null || isZeroAddress(setting.escrow))
    throw new EscrowRefusal(
      ESCROW_NOT_DEPLOYED,
      `the P2P escrow contract is not deployed on chain ${setting.chainId} (PROTOCOL_P2P_ESCROW_ADDRESS is unset).`,
    );
  return getAddress(setting.escrow);
}

const configuredJudge = (setting: EscrowSetting): Address | null =>
  setting.judge === null || isZeroAddress(setting.judge) ? null : getAddress(setting.judge);

/** The support judge for this escrow, checked against the chain: coins named to a judge that cannot rule would stay locked. */
async function judgeOf(chain: EscrowChain, setting: EscrowSetting, escrow: Address): Promise<Address | null> {
  const judge = configuredJudge(setting);
  if (judge === null) return null;
  const serves = await chain
    .readContract({ address: judge, abi: ESCROW_JUDGE_ABI, functionName: 'escrow' })
    .catch((err: unknown) => {
      const noSuchCall = err instanceof ContractFunctionExecutionError && err.cause instanceof ContractFunctionZeroDataError;
      if (noSuchCall || isExecutionRevert(err)) return null;
      throw err;
    });
  return serves !== null && getAddress(serves) === escrow ? judge : null;
}

async function requireJudge(chain: EscrowChain, setting: EscrowSetting, escrow: Address): Promise<Address> {
  const judge = await judgeOf(chain, setting, escrow);
  if (judge === null)
    throw new EscrowRefusal(
      ESCROW_JUDGE_UNSET,
      `no support judge rules on the escrow on chain ${setting.chainId} (PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS), so a dispute could never be decided.`,
    );
  return judge;
}

export async function escrowStatus(chain: EscrowChain, setting: EscrowSetting): Promise<ProtocolEscrowStatus> {
  refuseMainnet(setting);
  const deployed = setting.escrow !== null && !isZeroAddress(setting.escrow);
  const judge = deployed ? await judgeOf(chain, setting, getAddress(setting.escrow!)) : null;
  return {
    testnet: {
      chainId: setting.chainId,
      label: networkLabel(setting.chainId),
      deployed,
      escrow: deployed ? getAddress(setting.escrow!) : null,
      judge,
      blocker: !deployed ? ESCROW_NOT_DEPLOYED : judge === null ? ESCROW_JUDGE_UNSET : null,
    },
    mainnet: { available: false, blocker: ESCROW_AUDIT_EXTERNAL },
    audited: false,
  };
}

export async function readDeal(chain: EscrowChain, setting: EscrowSetting, dealId: string): Promise<ProtocolEscrowDeal> {
  const escrow = requireP2pEscrow(setting);
  const id = BigInt(dealId);
  const block = await chain.getBlock({ blockTag: 'latest' });
  const [seller, buyer, token, held, arbiter, paymentWindow, paymentDeadline, status, orderRef] = await chain.readContract({
    address: escrow,
    abi: SOVEREIGN_ESCROW_ABI,
    functionName: 'deals',
    args: [id],
    blockNumber: block.number,
  });
  const state = STATES[Number(status) as keyof typeof STATES];
  if (!state) throw new EscrowRefusal(ESCROW_DEAL_NOT_FOUND, `there is no deal ${dealId} in the escrow on this network.`);
  const opened = await chain.getLogs({ address: escrow, event: DEAL_OPENED, args: { dealId: id }, fromBlock: 0n, toBlock: block.number });
  const amount = opened[0]?.args.amount;
  if (amount === undefined) throw new EscrowRefusal(ESCROW_DEAL_NOT_FOUND, `deal ${dealId} has no DealOpened event on this network.`);
  const disputed =
    state === 'disputed'
      ? await chain.getLogs({ address: escrow, event: DEAL_DISPUTED, args: { dealId: id }, fromBlock: 0n, toBlock: block.number })
      : [];
  const judge = configuredJudge(setting);
  const [firstJudge, releaseToBuyer] =
    state === 'disputed' && judge !== null && getAddress(arbiter) === judge
      ? await chain.readContract({ address: judge, abi: ESCROW_JUDGE_ABI, functionName: 'pending', args: [id], blockNumber: block.number })
      : [null, false];
  return {
    dealId,
    chainId: setting.chainId,
    escrow,
    seller: getAddress(seller),
    buyer: getAddress(buyer),
    token: getAddress(token),
    amount: amount.toString(),
    held: held.toString(),
    arbiter: isZeroAddress(arbiter) ? null : getAddress(arbiter),
    paymentWindowSeconds: Number(paymentWindow),
    paymentDeadline: Number(paymentDeadline) === 0 ? null : Number(paymentDeadline),
    orderRef,
    state,
    disputedBy: disputed[0]?.args.by ? getAddress(disputed[0].args.by) : null,
    pendingRuling: firstJudge === null || isZeroAddress(firstJudge) ? null : { judge: getAddress(firstJudge), releaseToBuyer },
    chainTime: Number(block.timestamp),
    audited: false,
  };
}

export async function buildEscrowCall(
  chain: EscrowChain,
  setting: EscrowSetting,
  input: ProtocolEscrowBuildInput,
): Promise<ProtocolEscrowBuild> {
  const escrow = requireP2pEscrow(setting);
  const base = { chainId: setting.chainId, value: '0' as const };
  if (input.action === 'open' || input.action === 'approve') {
    const amount = BigInt(input.amount);
    if (amount > MAX_UINT128)
      throw new EscrowRefusal('protocol.escrow_amount_invalid', 'the amount is larger than the escrow can hold for one deal.');
    const token = getAddress(input.token);
    if (input.action === 'approve')
      return {
        ...base,
        to: token,
        data: encodeFunctionData({ abi: APPROVE_ABI, functionName: 'approve', args: [escrow, amount] }),
        summary: `approve escrow=${escrow} token=${token} amount=${amount}`,
      };
    const buyer = getAddress(input.buyer);
    const judge = await requireJudge(chain, setting, escrow);
    return {
      ...base,
      to: escrow,
      data: encodeFunctionData({
        abi: SOVEREIGN_ESCROW_ABI,
        functionName: 'open',
        args: [buyer, token, amount, judge, input.paymentWindowSeconds, orderRefOf(input.orderId)],
      }),
      summary: `open escrow deal buyer=${buyer} token=${token} amount=${amount} payment window=${input.paymentWindowSeconds}s order=${input.orderId} judge=${judge}`,
    };
  }
  const dealId = BigInt(input.dealId);
  if (input.action === 'rule')
    return {
      ...base,
      to: await requireJudge(chain, setting, escrow),
      data: encodeFunctionData({ abi: ESCROW_JUDGE_ABI, functionName: 'rule', args: [dealId, input.releaseToBuyer] }),
      summary: `rule on escrow deal ${dealId}: ${input.releaseToBuyer ? 'release to the buyer' : 'refund to the seller'}`,
    };
  return {
    ...base,
    to: escrow,
    data: encodeFunctionData({ abi: SOVEREIGN_ESCROW_ABI, functionName: input.action, args: [dealId] }),
    summary: `${input.action} escrow deal ${dealId}`,
  };
}
