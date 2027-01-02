import { ADDRESS, firstAddress, parseChainId, ProviderRpcError, toHexChainId, type Eip1193Provider } from '../../../shared/eip1193';
import { isHashed, signsExactly, type HashedAction } from './hashed-action';

export { ADDRESS, type Eip1193Provider };

export const APP_CHAIN_ID = 84532;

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
      /** `not_sent`: our own wallet says why, and that nothing left. */
      reason: 'timeout' | 'wallet_error' | 'busy' | 'chain_mismatch' | 'not_connected' | 'invalid_request' | 'not_sent';
      message: string;
      /** Our own wallet was asked to sign, and the signature never came back. Nobody here has it, so nothing can be done with it. */
      unanswered?: true;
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

type Question = { method: string; params: unknown[] };
/** What a person has to answer in a wallet they brought. What sends by itself isn't among them: that one is never asked a second time. */
const SIGNS = new Set(['eth_signTypedData_v4', 'personal_sign']);
/**
 * The signatures a wallet was asked for and hasn't answered, by their exact words. A page can't take a question back, so one that took too long here still
 * stands there. The same words again wait for the answer to that one, and no second question comes up behind it. That is done once: a wallet that started
 * again may have lost the question, and then it is asked anew. What is answered while nobody waits for it is thrown away.
 */
type Unanswered = { readonly answer: Promise<unknown>; joined: boolean };
const unanswered = new WeakMap<Eip1193Provider, Map<string, Unanswered>>();
const wordsOf = ({ method, params }: Question): string => JSON.stringify([method, params]);
function askOnce(provider: Eip1193Provider, asked: Question): Promise<unknown> {
  if (OURS.has(provider) || !SIGNS.has(asked.method)) return provider.request(asked);
  const all = unanswered.get(provider) ?? new Map<string, Unanswered>(),
    words = wordsOf(asked),
    there = all.get(words);
  if (there && !there.joined) {
    there.joined = true;
    return there.answer;
  }
  const one: Unanswered = { answer: provider.request(asked), joined: false };
  unanswered.set(provider, all.set(words, one));
  const over = (): void => void (all.get(words) === one && all.delete(words));
  one.answer.then(over, over);
  return one.answer;
}
/** Whether that wallet still shows a question with other words, which it wants answered before this one. */
export function asksOlder(provider: Eip1193Provider, account: string, request: SignRequest): boolean {
  const mine = request.kind === 'transaction' ? null : wordsOf(questionOf(account, request));
  return [...(unanswered.get(provider)?.keys() ?? [])].some((words) => words !== mine);
}
const questionOf = (account: string, request: Exclude<SignRequest, { kind: 'transaction' }>): Question =>
  request.kind === 'typedData'
    ? { method: 'eth_signTypedData_v4', params: [account, JSON.stringify(request.typedData)] }
    : { method: 'personal_sign', params: [utf8Hex(request.message), account] };

/** External: EIP-1193's "unauthorized". Whoever says it has signed and sent nothing. */
const UNAUTHORIZED = 4100;
/**
 * MetaMask (seen in 13.61.1) takes a network that a page gives it, goes there, and then lets this account sign nothing on it until the page has asked once
 * more to be connected. So it is asked once more, and then for the same thing again.
 */
async function askToSign(provider: Eip1193Provider, asked: Question, still: () => Promise<boolean>) {
  try {
    return await askOnce(provider, asked);
  } catch (error) {
    if (OURS.has(provider) || (error as { code?: unknown } | null)?.code !== UNAUTHORIZED) throw error;
    await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    // They may have chosen another account there, or the page may have said by now that it took too long.
    if (!(await still())) throw error;
    return await askOnce(provider, asked);
  }
}

export const SIGN_TIMEOUT_MS = 120_000;

/** Only a wallet of ours knows for certain whether anything left, and only its words for it are passed on. Any other wallet could say what it likes. */
type Told = 'nothing sent' | 'not known' | 'signature lost';
const TOLD = new WeakMap<object, Told>();
const OURS = new WeakSet<Eip1193Provider>();
export function tellsItself<E extends Error>(error: E, what: Told): E {
  TOLD.set(error, what);
  return error;
}
export const isOurOwn = (provider: Eip1193Provider): void => void OURS.add(provider);

export async function runSignRequest(
  provider: Eip1193Provider,
  account: string,
  request: SignRequest,
  timeoutMs: number = SIGN_TIMEOUT_MS,
  configuredChain: number = APP_CHAIN_ID,
): Promise<SignResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handedOver = false;
  let over = false;
  const timeout = new Promise<SignResult>((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve({
        status: 'failed',
        reason: 'timeout',
        message:
          handedOver && OURS.has(provider)
            ? 'The wallet did not answer in time. Whether it was sent is not known.'
            : 'The wallet did not answer in time. Nothing was signed or sent.',
      });
    }, timeoutMs);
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
      const isThere = async () => chainGuard(parseChainId(await provider.request({ method: 'eth_chainId' })), configuredChain).ok;
      const isTheirs = async () =>
        firstAddress(await provider.request({ method: 'eth_accounts' }))?.toLowerCase() === account.toLowerCase();
      const ask = (asked: Question) => askToSign(provider, asked, async () => !over && (await isThere()) && (await isTheirs()));
      if (!(await isThere())) return wrongChain;
      if (!(await isTheirs()))
        return { status: 'failed', reason: 'not_connected', message: 'The wallet account changed. Nothing was signed or sent.' };
      if (request.kind === 'typedData') {
        const domainChain = request.typedData.domain.chainId;
        if (
          !hashedActionOf(request) &&
          domainChain !== undefined &&
          parseChainId(typeof domainChain === 'string' && /^\d+$/.test(domainChain) ? Number(domainChain) : domainChain) !== configuredChain
        )
          return wrongChain;
      }
      if (request.kind !== 'transaction') {
        const signature = await ask(questionOf(account, request));
        return typeof signature === 'string' && signature.startsWith('0x')
          ? { status: 'signed', signature }
          : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no signature.' };
      }
      handedOver = true;
      const hash = await ask({ method: 'eth_sendTransaction', params: [transactionParams(request, account, configuredChain)] });
      return typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash)
        ? { status: 'sent', hash }
        : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no transaction hash.' };
    } catch (error) {
      if (isRejection(error)) {
        const words = (error as { message?: unknown }).message;
        return typeof words === 'string' && words.trim() ? { status: 'rejected', detail: words.trim() } : { status: 'rejected' };
      }
      const told = error instanceof Error ? TOLD.get(error) : undefined;
      if (told && error instanceof Error)
        return {
          status: 'failed',
          reason: told === 'not known' ? 'wallet_error' : isLimitExceeded(error) ? 'busy' : 'not_sent',
          message: error.message,
          ...(told === 'signature lost' && { unanswered: true }),
        };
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
        message:
          error instanceof ProviderRpcError ? error.message : 'The wallet could not complete the request. Nothing was signed or sent.',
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
