import {
  concatHex,
  decodeFunctionData,
  domainSeparator,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  hashTypedData,
  keccak256,
  parseAbi,
  recoverAddress,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { lower, NOBODY, Reverted, type Block, type Call, type Contract, type World } from './world.js';
import { hexOf, sure } from '@intafaced/feature-kit';

export const USDC_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function version() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function paused() view returns (bool)',
  'function isBlacklisted(address account) view returns (bool)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function TRANSFER_WITH_AUTHORIZATION_TYPEHASH() view returns (bytes32)',
  'function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() view returns (bytes32)',
  'function CANCEL_AUTHORIZATION_TYPEHASH() view returns (bytes32)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
  'function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
  'function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
  'function cancelAuthorization(address authorizer, bytes32 nonce, bytes signature)',
  'function cancelAuthorization(address authorizer, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
]);
const ERC1271 = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);
const MAGIC = '0x1626ba7e';
const HALF_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const [TRANSFER] = encodeEventTopics({ abi: USDC_ABI, eventName: 'Transfer' });
const [USED] = encodeEventTopics({ abi: USDC_ABI, eventName: 'AuthorizationUsed' });
/** Each of these events names all its fields, so none of its topics is open. */
const topicsOf = (topics: readonly (Hex | Hex[] | null)[]): Hex[] => topics.flatMap((t) => t ?? []);

type Fields = readonly { readonly name: string; readonly type: string }[];
const MOVE: Fields = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
];
const CANCEL: Fields = [
  { name: 'authorizer', type: 'address' },
  { name: 'nonce', type: 'bytes32' },
];
const typeHash = (name: string, fields: Fields): Hex => keccak256(toHex(`${name}(${fields.map((f) => `${f.type} ${f.name}`).join(',')})`));

export interface UsdcState {
  readonly balances: Map<Address, bigint>;
  /** `owner:spender`. */
  readonly allowances: Map<string, bigint>;
  /** `wallet:number`, and what became of the signature with it. */
  readonly signatures: Map<string, 'used' | 'cancelled'>;
  readonly blocked: Set<Address>;
  paused: boolean;
}
/** Money that moved on the branch that wins. `nonce`: of the signature that moved it, if one did. */
export interface Movement {
  readonly from: Address;
  readonly to: Address;
  readonly units: bigint;
  readonly nonce: Hex | null;
  readonly block: Block;
  readonly tx: Hex;
  readonly sentBy: Address;
  readonly final: boolean;
}

/** The token takes 65 bytes, 27 or 28 at the end, and only the lower of the two values that fit. Why it takes this one not, if so. */
function badForm(signature: Hex): string | null {
  if (signature.length !== 132) return 'ECRecover: invalid signature length';
  if (BigInt(`0x${signature.slice(66, 130)}`) > HALF_ORDER) return "ECRecover: invalid signature 's' value";
  return /(1b|1c)$/i.test(signature) ? null : "ECRecover: invalid signature 'v' value";
}
/** Working out who signed is the slow part, and it never changes. */
const signers = new Map<string, Promise<Address | null>>();
function signerOf(digest: Hex, signature: Hex): Promise<Address | null> {
  const key = `${digest}${signature}`;
  let known = signers.get(key);
  if (known === undefined) {
    known = recoverAddress({ hash: digest, signature }).then(lower, () => null);
    if (signers.size > 200_000) signers.clear();
    signers.set(key, known);
  }
  return known;
}
const signatureOf = (proof: readonly unknown[]): Hex =>
  proof.length === 1
    ? hexOf(String(proof[0]))
    : concatHex([hexOf(String(proof[1])), hexOf(String(proof[2])), toHex(Number(proof[0]), { size: 1 })]);

/** Circle's USDC, as far as our features use it, with its own words for every refusal. */
export class Usdc implements Contract<UsdcState> {
  readonly code: Hex = '0x60806040523661001357610011610017565b005b';
  readonly domain: { readonly name: string; readonly version: string; readonly chainId: number; readonly verifyingContract: Address };
  readonly address: Address;
  since?: number;

  /** `name`: the test networks' token signs as "USDC", most main networks' as "USD Coin". */
  constructor(
    private readonly world: World,
    address: Address,
    options: { readonly name?: string; readonly version?: string } = {},
  ) {
    this.address = lower(address);
    this.domain = { name: options.name ?? 'USDC', version: options.version ?? '2', chainId: world.chainId, verifyingContract: address };
    world.add(this);
  }
  /** The real one has its own address on the list of blocked ones, so nobody can send money to it. */
  start = (): UsdcState => ({
    balances: new Map(),
    allowances: new Map(),
    signatures: new Map(),
    blocked: new Set([this.address]),
    paused: false,
  });
  copy = (s: UsdcState): UsdcState => ({
    balances: new Map(s.balances),
    allowances: new Map(s.allowances),
    signatures: new Map(s.signatures),
    blocked: new Set(s.blocked),
    paused: s.paused,
  });

  // ------------------------------------------------------------------ what a test does and asks

  /** Money from outside, there whatever is replaced. */
  give = (to: Address, units: bigint): void =>
    this.world.always(this, (s) => void s.balances.set(lower(to), (s.balances.get(lower(to)) ?? 0n) + units));
  /** Circle puts a wallet on its list, or takes it off. */
  block = (who: Address, blocked = true): void =>
    this.world.always(this, (s) => void (blocked ? s.blocked.add(lower(who)) : s.blocked.delete(lower(who))));
  pause = (paused = true): void => this.world.always(this, (s) => void (s.paused = paused));
  /** An ordinary payment. */
  pay = (from: Address, to: Address, units: bigint): Hex =>
    this.world.send({ from, to: this.address, data: encodeFunctionData({ abi: USDC_ABI, functionName: 'transfer', args: [to, units] }) });

  units = (of: Address, block?: Block): bigint => this.world.stateOf(this, block).balances.get(lower(of)) ?? 0n;
  /** What became of a signature with this number, on the branch that wins. */
  fate = (who: Address, nonce: Hex, block?: Block): 'used' | 'cancelled' | null =>
    this.world.stateOf(this, block).signatures.get(`${lower(who)}:${lower(nonce)}`) ?? null;
  /** Everything that moved, read from the token's own logs on the branch that wins. */
  movements(): Movement[] {
    const found: Movement[] = [];
    const final = this.world.final.number;
    const address = (topic: Hex): Address => `0x${topic.slice(-40)}`;
    for (const { block, mined } of this.world.happened())
      mined.logs.forEach((log, i) => {
        if (log.address !== this.address || log.topics[0] !== TRANSFER) return;
        // The token marks the signature as used right before it moves the money.
        const before = mined.logs[i - 1];
        const signed = before?.address === this.address && before.topics[0] === USED && before.topics[1] === log.topics[1];
        found.push({
          from: address(sure(log.topics[1])),
          to: address(sure(log.topics[2])),
          units: BigInt(log.data),
          nonce: signed ? sure(before.topics[2]) : null,
          block,
          tx: mined.tx.hash,
          sentBy: mined.tx.from,
          final: block.number <= final,
        });
      });
    return found;
  }

  // ------------------------------------------------------------------ the contract

  private digest(primaryType: string, fields: Fields, message: Record<string, unknown>): Hex {
    const types: Record<string, Fields> = { [primaryType]: fields };
    return hashTypedData({ domain: this.domain, types, primaryType, message });
  }
  private async mustBeSignedBy(call: Call, { who, digest, signature }: { who: Address; digest: Hex; signature: Hex }): Promise<void> {
    if (call.isContract(who)) {
      const question = encodeFunctionData({ abi: ERC1271, functionName: 'isValidSignature', args: [digest, signature] });
      const answer = await call.call(who, question).catch((err: unknown) => {
        if (err instanceof Reverted) return '0x';
        throw err;
      });
      if (answer.startsWith(MAGIC)) return;
    } else {
      const bad = badForm(signature);
      const signer = bad === null ? await signerOf(digest, signature) : null;
      if (signer === lower(who)) return;
      if (signer === null) throw new Reverted(bad ?? 'ECRecover: invalid signature');
    }
    throw new Reverted('FiatTokenV2: invalid signature');
  }
  private move(call: Call, { s, from, to, units }: { s: UsdcState; from: Address; to: Address; units: bigint }): void {
    if (lower(to) === NOBODY) throw new Reverted('ERC20: transfer to the zero address');
    const has = s.balances.get(lower(from)) ?? 0n;
    if (has < units) throw new Reverted('ERC20: transfer amount exceeds balance');
    s.balances.set(lower(from), has - units);
    s.balances.set(lower(to), (s.balances.get(lower(to)) ?? 0n) + units);
    const topics = topicsOf(encodeEventTopics({ abi: USDC_ABI, eventName: 'Transfer', args: { from, to } }));
    call.log(topics, encodeAbiParameters([{ type: 'uint256' }], [units]));
  }
  private useNumber(call: Call, { s, who, nonce, how }: { s: UsdcState; who: Address; nonce: Hex; how: 'used' | 'cancelled' }): void {
    s.signatures.set(`${lower(who)}:${lower(nonce)}`, how);
    const eventName = how === 'used' ? 'AuthorizationUsed' : 'AuthorizationCanceled';
    call.log(topicsOf(encodeEventTopics({ abi: USDC_ABI, eventName, args: { authorizer: who, nonce } })));
  }
  private free(s: UsdcState, ...who: readonly Address[]): void {
    if (s.paused) throw new Reverted('Pausable: paused');
    if (who.some((w) => s.blocked.has(lower(w)))) throw new Reverted('Blacklistable: account is blacklisted');
  }

  async run(call: Call, s: UsdcState): Promise<Hex> {
    let asked;
    try {
      asked = decodeFunctionData({ abi: USDC_ABI, data: call.data });
    } catch {
      throw new Reverted(null);
    }
    const plain: Abi = USDC_ABI;
    const answer = (functionName: string, result: unknown): Hex => encodeFunctionResult({ abi: plain, functionName, result });
    switch (asked.functionName) {
      case 'name':
        return answer('name', this.domain.name);
      case 'version':
        return answer('version', this.domain.version);
      case 'symbol':
        return answer('symbol', 'USDC');
      case 'decimals':
        return answer('decimals', 6);
      case 'totalSupply':
        return answer(
          'totalSupply',
          [...s.balances.values()].reduce((a, b) => a + b, 0n),
        );
      case 'paused':
        return answer('paused', s.paused);
      case 'balanceOf':
        return answer('balanceOf', s.balances.get(lower(asked.args[0])) ?? 0n);
      case 'allowance':
        return answer('allowance', s.allowances.get(`${lower(asked.args[0])}:${lower(asked.args[1])}`) ?? 0n);
      case 'isBlacklisted':
        return answer('isBlacklisted', s.blocked.has(lower(asked.args[0])));
      case 'authorizationState':
        return answer('authorizationState', s.signatures.has(`${lower(asked.args[0])}:${lower(asked.args[1])}`));
      case 'DOMAIN_SEPARATOR':
        return domainSeparator({ domain: this.domain });
      case 'TRANSFER_WITH_AUTHORIZATION_TYPEHASH':
        return typeHash('TransferWithAuthorization', MOVE);
      case 'RECEIVE_WITH_AUTHORIZATION_TYPEHASH':
        return typeHash('ReceiveWithAuthorization', MOVE);
      case 'CANCEL_AUTHORIZATION_TYPEHASH':
        return typeHash('CancelAuthorization', CANCEL);
      case 'approve': {
        const [spender, units] = asked.args;
        this.free(s, call.from, spender);
        s.allowances.set(`${call.from}:${lower(spender)}`, units);
        const topics = topicsOf(encodeEventTopics({ abi: USDC_ABI, eventName: 'Approval', args: { owner: call.from, spender } }));
        call.log(topics, encodeAbiParameters([{ type: 'uint256' }], [units]));
        return answer('approve', true);
      }
      case 'transfer': {
        const [to, units] = asked.args;
        this.free(s, call.from, to);
        this.move(call, { s, from: call.from, to, units });
        return answer('transfer', true);
      }
      case 'transferFrom': {
        const [from, to, units] = asked.args;
        this.free(s, call.from, from, to);
        const key = `${lower(from)}:${call.from}`;
        const allowed = s.allowances.get(key) ?? 0n;
        if (allowed < units) throw new Reverted('ERC20: transfer amount exceeds allowance');
        this.move(call, { s, from, to, units });
        // As in Circle's version 2.2: the largest number there is stays as it is.
        if (allowed !== 2n ** 256n - 1n) s.allowances.set(key, allowed - units);
        return answer('transferFrom', true);
      }
      case 'transferWithAuthorization':
      case 'receiveWithAuthorization': {
        const [from, to, value, validAfter, validBefore, nonce, ...proof] = asked.args;
        this.free(s, from, to);
        const receive = asked.functionName === 'receiveWithAuthorization';
        if (receive && lower(to) !== call.from) throw new Reverted('FiatTokenV2: caller must be the payee');
        if (call.time <= validAfter) throw new Reverted('FiatTokenV2: authorization is not yet valid');
        if (call.time >= validBefore) throw new Reverted('FiatTokenV2: authorization is expired');
        if (s.signatures.has(`${lower(from)}:${lower(nonce)}`)) throw new Reverted('FiatTokenV2: authorization is used or canceled');
        const message = { from, to, value, validAfter, validBefore, nonce };
        const digest = this.digest(receive ? 'ReceiveWithAuthorization' : 'TransferWithAuthorization', MOVE, message);
        await this.mustBeSignedBy(call, { who: from, digest, signature: signatureOf(proof) });
        this.useNumber(call, { s, who: from, nonce, how: 'used' });
        this.move(call, { s, from, to, units: value });
        return '0x';
      }
      case 'cancelAuthorization': {
        const [who, nonce, ...proof] = asked.args;
        if (s.paused) throw new Reverted('Pausable: paused');
        if (s.signatures.has(`${lower(who)}:${lower(nonce)}`)) throw new Reverted('FiatTokenV2: authorization is used or canceled');
        const digest = this.digest('CancelAuthorization', CANCEL, { authorizer: who, nonce });
        await this.mustBeSignedBy(call, { who, digest, signature: signatureOf(proof) });
        this.useNumber(call, { s, who, nonce, how: 'cancelled' });
        return '0x';
      }
    }
  }
}
