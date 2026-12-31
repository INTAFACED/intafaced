import { hexOf } from '@intafaced/feature-kit';
import {
  claimTypedData,
  LINK_VAULT_ABI,
  linkId,
  LONGEST_LINK,
  takeBackTypedData,
  vaultAddress,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { lower, Reverted, USDC_ABI, type Call, type Contract } from '@intafaced/pretend-chain';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from 'viem';

export interface VaultLink {
  readonly sender: Address;
  readonly expiresAt: bigint;
  /** 1 open, 2 collected, 3 returned. */
  readonly state: 1 | 2 | 3;
  readonly claimKey: Address;
  readonly amount: bigint;
}
type Links = Map<Hex, VaultLink>;
const NOBODY: Address = '0x0000000000000000000000000000000000000000';

/** `packages/personal-pay-vault/contracts/LinkVault.sol` a second time, for the network in memory. The real one has its own tests. */
export class LinkVault implements Contract<Links> {
  readonly code: Hex = '0x6080604052';
  readonly address: Address;
  constructor(
    private readonly chainId: number,
    private readonly token: Address,
  ) {
    this.address = lower(vaultAddress(token, LONGEST_LINK));
  }
  start = (): Links => new Map();
  copy = (links: Links): Links => new Map(links);

  private get at() {
    return { chainId: this.chainId, vault: this.address };
  }
  private async signer(data: TypedData, signature: Hex): Promise<Address> {
    const { EIP712Domain: _, ...types } = data.types;
    const signed = { domain: data.domain, types, primaryType: data.primaryType, message: data.message, signature };
    return recoverTypedDataAddress(signed).then(lower, () => NOBODY);
  }
  private log(call: Call, eventName: 'Claimed' | 'Returned' | 'Opened', { id, l, to }: { id: Hex; l: VaultLink; to: Address }): void {
    const args =
      eventName === 'Opened' ? { id, sender: l.sender, claimKey: l.claimKey } : eventName === 'Claimed' ? { id, to } : { id, sender: to };
    const topics = encodeEventTopics({ abi: LINK_VAULT_ABI, eventName, args });
    call.log(
      topics.flatMap((t) => t ?? []),
      eventName === 'Opened'
        ? encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [l.amount, l.expiresAt])
        : encodeAbiParameters([{ type: 'uint256' }], [l.amount]),
    );
  }
  private async pays(call: Call, links: Links, { id, l, state, to }: { id: Hex; l: VaultLink; state: 2 | 3; to: Address }): Promise<Hex> {
    links.set(id, { ...l, state });
    await call.call(this.token, encodeFunctionData({ abi: USDC_ABI, functionName: 'transfer', args: [to, l.amount] }));
    this.log(call, state === 2 ? 'Claimed' : 'Returned', { id, l, to });
    return '0x';
  }

  async run(call: Call, links: Links): Promise<Hex> {
    const no = (why: string) => new Reverted(`vault: ${why}`);
    const asked = decodeFunctionData({ abi: LINK_VAULT_ABI, data: call.data });
    switch (asked.functionName) {
      case 'links': {
        const l = links.get(lower(asked.args[0]));
        const result =
          l === undefined ? ([NOBODY, 0n, 0, NOBODY, 0n] as const) : ([l.sender, l.expiresAt, l.state, l.claimKey, l.amount] as const);
        return encodeFunctionResult({ abi: LINK_VAULT_ABI, functionName: 'links', result });
      }
      case 'open': {
        const [sender, claimKey, amount, expiresAt, validBefore, signature] = asked.args;
        if (amount <= 0n) throw no('no amount');
        if (expiresAt <= call.time) throw no('link is over');
        if (expiresAt > call.time + LONGEST_LINK) throw no('link lives too long');
        const id = linkId(this.at, { sender, claimKey, amount, expiresAt });
        if (links.has(id)) throw no('link exists');
        const l: VaultLink = { sender: lower(sender), expiresAt, state: 1, claimKey: lower(claimKey), amount };
        links.set(id, l);
        const args = [sender, this.address, amount, 0n, validBefore, id, signature] as const;
        await call.call(this.token, encodeFunctionData({ abi: USDC_ABI, functionName: 'receiveWithAuthorization', args }));
        this.log(call, 'Opened', { id, l, to: this.address });
        return id;
      }
      case 'claim': {
        const [id, to, signature] = asked.args;
        const l = links.get(lower(id));
        if (l?.state !== 1) throw no('link is not open');
        if (call.time >= l.expiresAt) throw no('link is over');
        if ((await this.signer(claimTypedData(this.at, id, to), hexOf(signature))) !== l.claimKey) throw no('wrong claim signature');
        return this.pays(call, links, { id: lower(id), l, state: 2, to: lower(to) });
      }
      case 'takeBack':
      case 'giveBack': {
        const id = lower(asked.args[0]);
        const l = links.get(id);
        if (l?.state !== 1) throw no('link is not open');
        if (asked.functionName === 'giveBack') {
          if (call.from !== l.sender && call.time < l.expiresAt) throw no('link is not over');
        } else if ((await this.signer(takeBackTypedData(this.at, id), hexOf(asked.args[1]))) !== l.sender)
          throw no('wrong sender signature');
        return this.pays(call, links, { id, l, state: 3, to: l.sender });
      }
      default:
        throw new Reverted(null);
    }
  }
}
