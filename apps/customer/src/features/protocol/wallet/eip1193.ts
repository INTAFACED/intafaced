import { ADDRESS, firstAddress, parseChainId, toHexChainId, type Eip1193Provider } from '../../../shared/eip1193';
import { isHashed, signsExactly, type HashedAction } from './hashed-action';

export { ADDRESS, firstAddress, parseChainId, toHexChainId, type Eip1193Provider };
export { type DiscoveredWallet, type WalletInfo } from '../../../shared/eip1193';

export const APP_CHAIN_ID = 84532;
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export type ChainGuard = { ok: true } | { ok: false; code: 'chain_mismatch'; configured: number; observed: number | null };
export function chainGuard(observed: number | null, configured: number = APP_CHAIN_ID): ChainGuard {
  return observed === configured ? { ok: true } : { ok: false, code: 'chain_mismatch', configured, observed };
}

export type SignResult =
  | { status: 'signed'; signature: string }
  | { status: 'sent'; hash: string }
  | { status: 'rejected'; detail?: string }
  | {
      status: 'failed';
      reason: 'timeout' | 'wallet_error' | 'busy' | 'chain_mismatch' | 'not_connected' | 'invalid_request';
      message: string;
    };

export type SignRequest =
  | { kind: 'typedData'; typedData: TypedDataDocument; purpose?: string; hashed?: HashedAction }
  | { kind: 'message'; message: string; opens?: 'trading' }
  | {
      kind: 'transaction';
      to: string;
      value?: string;
      data?: string;
      maxFeePerGas?: string;
      maxPriorityFeePerGas?: string;
      nonce?: string;
      gas?: string;
    };

export interface TypedDataDocument {
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  domain: { name?: string; version?: string; chainId?: number | string; verifyingContract?: string };
  message: Record<string, unknown>;
}

const REJECTED_CODES = new Set([4001, 'ACTION_REJECTED']);
export function isRejection(error: unknown): boolean {
  return typeof error === 'object' && error !== null && REJECTED_CODES.has((error as { code?: number | string }).code as number);
}

/** External: EIP-1474's "limit exceeded": the wallet's provider is over its own signing limit, not the person's doing. */
const LIMIT_EXCEEDED = -32005;
function isLimitExceeded(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === LIMIT_EXCEEDED;
}

export const SIGN_TIMEOUT_MS = 120_000;

export async function runSignRequest(
  provider: Eip1193Provider,
  account: string,
  request: SignRequest,
  timeoutMs: number = SIGN_TIMEOUT_MS,
  configuredChain: number = APP_CHAIN_ID,
): Promise<SignResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SignResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ status: 'failed', reason: 'timeout', message: 'The wallet did not answer in time. Nothing was signed or sent.' }),
      timeoutMs,
    );
  });
  const call = (async (): Promise<SignResult> => {
    try {
      const refused = refuseReason(request) ?? (await hashedMismatch(request));
      if (refused) return { status: 'failed', reason: 'invalid_request', message: `${refused} Nothing was signed or sent.` };
      const wrongChain: SignResult = {
        status: 'failed',
        reason: 'chain_mismatch',
        message: 'Your wallet is on another network. Switch it and try again. Nothing was signed or sent.',
      };
      if (!chainGuard(parseChainId(await provider.request({ method: 'eth_chainId' })), configuredChain).ok) return wrongChain;
      if (firstAddress(await provider.request({ method: 'eth_accounts' }))?.toLowerCase() !== account.toLowerCase())
        return { status: 'failed', reason: 'not_connected', message: 'The wallet account changed. Nothing was signed or sent.' };
      if (request.kind === 'typedData') {
        const domainChain = request.typedData.domain.chainId;
        if (
          !hashedActionOf(request) &&
          domainChain !== undefined &&
          parseChainId(typeof domainChain === 'string' && /^\d+$/.test(domainChain) ? Number(domainChain) : domainChain) !== configuredChain
        )
          return wrongChain;
        const signature = await provider.request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(request.typedData)] });
        return typeof signature === 'string' && signature.startsWith('0x')
          ? { status: 'signed', signature }
          : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no signature.' };
      }
      if (request.kind === 'message') {
        const signature = await provider.request({ method: 'personal_sign', params: [utf8Hex(request.message), account] });
        return typeof signature === 'string' && signature.startsWith('0x')
          ? { status: 'signed', signature }
          : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no signature.' };
      }
      const hash = await provider.request({
        method: 'eth_sendTransaction',
        params: [transactionParams(request, account, configuredChain)],
      });
      return typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash)
        ? { status: 'sent', hash }
        : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no transaction hash.' };
    } catch (error) {
      if (isRejection(error)) {
        const words = (error as { message?: unknown }).message;
        return typeof words === 'string' && words.trim() ? { status: 'rejected', detail: words.trim() } : { status: 'rejected' };
      }
      if (isLimitExceeded(error))
        return {
          status: 'failed',
          reason: 'busy',
          message:
            'The wallet provider has reached its signing limit, which you cannot fix from here. Nothing was signed or sent. Try again later.',
        };
      return {
        status: 'failed',
        reason: 'wallet_error',
        message: 'The wallet could not complete the request. Nothing was signed or sent.',
      };
    }
  })();
  try {
    return await Promise.race([call, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function utf8Hex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export interface SheetFact {
  label:
    | 'contract'
    | 'spender'
    | 'amount'
    | 'expiry'
    | 'action'
    | 'recipient'
    | 'value'
    | 'message'
    | 'calldata'
    | 'domain'
    | 'token'
    | 'maxFee'
    | 'priorityFee'
    | 'nonce'
    | 'gasLimit'
    | 'arrivesOn'
    | 'opensSubAccount'
    | 'intoSubAccount'
    | 'outOfSubAccount';
  value: string;
  own?: boolean;
}
const SPENDER_KEYS = ['spender', 'operator', 'delegate'];
const AMOUNT_KEYS = ['value', 'amount', 'amountIn', 'amountOut', 'inputAmount'];
const EXPIRY_KEYS = ['expiry', 'deadline', 'expiration', 'validBefore', 'sigDeadline'];
const TOKEN_KEYS = ['token', 'tokenIn', 'tokenOut'];
const DESTINATION_KEYS = ['destination', 'recipient', 'to', 'destinationRecipient'];
const FAST_WITHDRAWAL = 'HyperliquidTransaction:SendToEvmWithData';
// External: Hyperliquid's withdraw3 and usdSend move USDC; their signed data names no token because the action itself fixes it. Its fast withdrawal names it without an address.
const USDC_ACTIONS = new Set(['HyperliquidTransaction:Withdraw', 'HyperliquidTransaction:UsdSend', FAST_WITHDRAWAL]);
// External: Circle's numbers for the networks a fast withdrawal goes to (developers.circle.com/cctp/concepts/supported-chains-and-domains).
const CIRCLE_NETWORKS: Readonly<Record<string, string>> = { 0: 'Ethereum', 3: 'Arbitrum', 6: 'Base' };
// External: ERC-20 transfer(address,uint256).
const ERC20_TRANSFER = /^0xa9059cbb0{24}([0-9a-fA-F]{40})([0-9a-fA-F]{64})$/;

function sameAddress(a: string, b: string | undefined): boolean {
  return b !== undefined && ADDRESS.test(a) && a.toLowerCase() === b.toLowerCase();
}

function etherText(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const fraction = (wei % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''} ETH`;
}

function typedUnit(typedData: TypedDataDocument, leaves: Leaf[]): string | undefined {
  const token = leaves.find((leaf) => TOKEN_KEYS.includes(leaf.name))?.value.match(/^([^:\s]+):0x[0-9a-fA-F]+$/)?.[1];
  return token ?? (USDC_ACTIONS.has(typedData.primaryType) ? 'USDC' : undefined);
}

type Leaf = { name: string; value: string };

function walkTyped(typedData: TypedDataDocument): { leaves: Leaf[]; undeclared: string[] } {
  const leaves: Leaf[] = [];
  const undeclared: string[] = [];
  const visit = (typeName: string, value: unknown, depth: number) => {
    const fields = Object.hasOwn(typedData.types, typeName) ? typedData.types[typeName] : undefined;
    if (!Array.isArray(fields) || typeof value !== 'object' || value === null || depth > 6) return;
    const record = value as Record<string, unknown>;
    const declared = new Set(fields.map((field) => field.name));
    for (const key of Object.keys(record)) if (!declared.has(key)) undeclared.push(key);
    for (const field of fields) {
      const base = field.type.replace(/(\[\d*\])+$/, '');
      const isArray = base !== field.type;
      const entry = record[field.name];
      const items = isArray ? (Array.isArray(entry) ? entry.flat(Infinity) : []) : [entry];
      for (const item of items) {
        if (Object.hasOwn(typedData.types, base)) visit(base, item, depth + 1);
        else if (item !== undefined && item !== null && typeof item !== 'object') leaves.push({ name: field.name, value: String(item) });
      }
    }
  };
  visit(typedData.primaryType, typedData.message, 0);
  return { leaves, undeclared };
}

export function refuseReason(request: SignRequest): string | null {
  if (request.kind === 'transaction') {
    if (!ADDRESS.test(request.to)) return 'The recipient is not a valid address.';
    if (request.value !== undefined && !/^0x[0-9a-fA-F]+$/.test(request.value)) return 'The value is not a hex amount.';
    if (request.data !== undefined && !/^0x([0-9a-fA-F]{2})*$/.test(request.data)) return 'The calldata is not valid hex.';
    const fee = [request.maxFeePerGas, request.maxPriorityFeePerGas];
    if (fee.some((entry) => entry !== undefined)) {
      if (fee.some((entry) => entry === undefined || !/^0x[0-9a-fA-F]{1,64}$/.test(entry)))
        return 'The network fee is not a pair of hex amounts per gas.';
      if (BigInt(request.maxPriorityFeePerGas!) > BigInt(request.maxFeePerGas!)) return 'The priority fee is above the most per gas.';
    }
    if (request.nonce !== undefined && !/^0x[0-9a-fA-F]{1,16}$/.test(request.nonce)) return 'The nonce is not a hex number.';
    if (request.gas !== undefined && !/^0x[0-9a-fA-F]{1,16}$/.test(request.gas)) return 'The gas limit is not a hex number.';
  }
  if (request.kind === 'typedData') {
    const { domain, types, primaryType } = request.typedData;
    if (domain.chainId === undefined) return 'The signature does not name a chain.';
    if (!Object.hasOwn(types, primaryType) || !Array.isArray(types[primaryType])) return 'The signature does not declare its own fields.';
    const declared =
      Object.hasOwn(types, 'EIP712Domain') && Array.isArray(types.EIP712Domain) ? types.EIP712Domain.map((field) => field.name) : null;
    if (!declared || !declared.includes('chainId')) return 'The signature does not declare its chain in its domain.';
    if (Object.keys(domain).some((key) => !declared.includes(key))) return 'The signature domain carries fields it does not declare.';
    if (declared.some((name) => (domain as Record<string, unknown>)[name] === undefined))
      return 'The signature domain is missing a declared field.';
    if (walkTyped(request.typedData).undeclared.length > 0) return 'The signature carries fields it does not declare.';
  }
  return null;
}

/** What the person is told a hash stands for. Null when the typed data says itself what it does. */
export function hashedActionOf(request: SignRequest): HashedAction | null {
  return request.kind === 'typedData' && request.hashed && isHashed(request.typedData) ? request.hashed : null;
}

/** Why a hash the person can't read isn't signed: it has to be the hash of exactly the action they are told. */
export async function hashedMismatch(request: SignRequest): Promise<string | null> {
  const action = hashedActionOf(request);
  if (request.kind !== 'typedData' || !action) return null;
  const exact = await signsExactly(request.typedData, action).catch(() => false);
  return exact ? null : 'The signature is not for the action shown.';
}

export function describeRequest(request: SignRequest, account?: string): SheetFact[] {
  if (request.kind === 'message') return [{ label: 'message', value: request.message }];
  if (request.kind === 'transaction') {
    const transfer = request.data?.match(ERC20_TRANSFER);
    const destination = transfer ? `0x${transfer[1]}` : request.to;
    return [
      { label: 'recipient', value: destination, ...(sameAddress(destination, account) ? { own: true } : {}) },
      ...(transfer
        ? [
            { label: 'token' as const, value: request.to },
            { label: 'amount' as const, value: `${BigInt(`0x${transfer[2]}`).toString()} base units` },
          ]
        : []),
      { label: 'value', value: request.value === undefined ? '0 ETH' : etherText(BigInt(request.value)) },
      { label: 'calldata', value: request.data && request.data !== '0x' ? request.data : 'none' },
      ...(request.maxFeePerGas !== undefined && request.maxPriorityFeePerGas !== undefined
        ? [
            { label: 'maxFee' as const, value: `${BigInt(request.maxFeePerGas).toString()} wei` },
            { label: 'priorityFee' as const, value: `${BigInt(request.maxPriorityFeePerGas).toString()} wei` },
          ]
        : []),
      ...(request.nonce !== undefined ? [{ label: 'nonce' as const, value: BigInt(request.nonce).toString() }] : []),
      ...(request.gas !== undefined ? [{ label: 'gasLimit' as const, value: BigInt(request.gas).toString() }] : []),
    ];
  }
  const { domain, primaryType } = request.typedData;
  const hashed = hashedActionOf(request);
  if (hashed)
    return [
      ...(hashed.kind === 'open_sub_account'
        ? [{ label: 'opensSubAccount' as const, value: hashed.name }]
        : [
            { label: 'amount' as const, value: `${hashed.usdc} USDC` },
            { label: hashed.direction === 'in' ? ('intoSubAccount' as const) : ('outOfSubAccount' as const), value: hashed.subAccount },
          ]),
      { label: 'domain', value: JSON.stringify(domain) },
    ];
  const facts: SheetFact[] = [{ label: 'action', value: primaryType }];
  facts.push({ label: 'domain', value: JSON.stringify(domain) });
  const { leaves } = walkTyped(request.typedData);
  if (domain.verifyingContract) facts.push({ label: 'contract', value: domain.verifyingContract });
  // External: An EIP-2612 permit is signed in the token's own domain, so its verifying contract is also the token being allowed.
  if (domain.verifyingContract && primaryType === 'Permit' && !leaves.some((leaf) => TOKEN_KEYS.includes(leaf.name)))
    facts.push({ label: 'token', value: domain.verifyingContract });
  const unit = typedUnit(request.typedData, leaves);
  const labelOf = (name: string): SheetFact['label'] | undefined =>
    DESTINATION_KEYS.includes(name)
      ? 'recipient'
      : TOKEN_KEYS.includes(name)
        ? 'token'
        : SPENDER_KEYS.includes(name)
          ? 'spender'
          : AMOUNT_KEYS.includes(name)
            ? 'amount'
            : EXPIRY_KEYS.includes(name)
              ? 'expiry'
              : undefined;
  for (const leaf of leaves) {
    const label = labelOf(leaf.name);
    if (label === 'recipient') facts.push({ label, value: leaf.value, ...(sameAddress(leaf.value, account) ? { own: true } : {}) });
    else if (label === 'amount' && unit) facts.push({ label, value: `${leaf.value} ${unit}` });
    else if (label) facts.push({ label, value: leaf.value });
  }
  if (primaryType === FAST_WITHDRAWAL) {
    const to = leaves.find((leaf) => leaf.name === 'destinationChainId')?.value ?? '';
    const network = CIRCLE_NETWORKS[to];
    const sandbox = leaves.some((leaf) => leaf.name === 'hyperliquidChain' && leaf.value === 'Testnet');
    facts.push({ label: 'arrivesOn', value: network ? `${network}${sandbox ? ' Sepolia' : ''}` : `Circle domain ${to}` });
  }
  return facts;
}

function transactionParams(request: Extract<SignRequest, { kind: 'transaction' }>, account: string, chainId: number) {
  return {
    from: account,
    to: request.to,
    chainId: toHexChainId(chainId),
    value: request.value ?? '0x0',
    data: request.data ?? '0x',
    ...(request.maxFeePerGas !== undefined && request.maxPriorityFeePerGas !== undefined
      ? { maxFeePerGas: request.maxFeePerGas, maxPriorityFeePerGas: request.maxPriorityFeePerGas }
      : {}),
    ...(request.nonce !== undefined ? { nonce: request.nonce } : {}),
    ...(request.gas !== undefined ? { gas: request.gas } : {}),
  };
}

export function payloadText(request: SignRequest, account: string, chainId: number): string {
  if (request.kind === 'typedData') return JSON.stringify(request.typedData, null, 2);
  if (request.kind === 'message') return request.message;
  return JSON.stringify(transactionParams(request, account, chainId), null, 2);
}
