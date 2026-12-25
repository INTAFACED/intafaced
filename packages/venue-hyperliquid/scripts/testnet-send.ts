/**
 * External: TESTNET SEND — moves capped TEST USDC from the platform's funded TESTNET account to one address. Never mainnet.
 *
 *   APP_ENV=test HL_TESTNET_FUNDER_KEY=0x… HL_SEND_TO=0x… HL_SEND_AMOUNT=100 \
 *     pnpm --filter @intafaced/venue-hyperliquid testnet:send
 *
 * Run by the dispatch-only workflow `.github/workflows/hl-testnet-send.yml`, which passes the funded account's key from
 * the `HL_TESTNET_TRADER_KEY` secret. Hyperliquid's testnet faucet (`claimDrip`, keyless) pays 1,000 once per address
 * that exists on mainnet, so a fresh testnet address (a box's platform key, a tester's wallet: intafaced#10204) gets
 * its TEST USDC this way. The funder qualified and spent its one claim on 19 Nov 2026; the faucet does not refill it
 * (tooling/beta/beta-testnet.mjs, "How the funder refills").
 *
 * 1. Refuses before anything is sent (exit 2): a URL that isn't the testnet's, APP_ENV other than dev or test, a key
 *    that isn't 32-byte hex, a destination that isn't a 0x address or is the funder itself, an amount that isn't a
 *    positive decimal with at most 2 decimals, or one above `MAX_SEND_USDC`.
 * 2. Reads the funder's free spot USDC on the testnet; refuses when it holds less than the amount (exit 1).
 * 3. Signs a user-signed `spotSend` of USDC (the token named by the venue's own spotMeta) and posts it. A unified
 *    account refuses `spotSend`; then `usdSend`, then `sendAsset` spot to spot, each only after the destination reads
 *    unchanged.
 *    A destination in the venue's default account mode keeps perps margin apart from spot, and only perps USDC margins
 *    an order or qualifies a builder; so to such a destination the USDC goes to its perps balance (`usdSend`, then
 *    `sendAsset` spot to perps), and to a unified one (one balance for both) to spot, as above.
 * 4. Reads the destination's USDC there again until it has risen by the amount, or a short wait runs out, for logging.
 *    Once the venue has accepted the send (`status: "ok"`), the run exits 0 even if the recipient's free balance moved
 *    during read-back, so callers never re-send an accepted transfer.
 * Prints only addresses, amounts and the venue's answers. The key is never printed, logged or written.
 */
import { pathToFileURL } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { add, compare, formatAmount, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  HL_TESTNET_API_URL,
  InMemoryNonceSource,
  HyperliquidTestnetUserVenue,
  assertTestnetUrl,
  recoverTypedDataSigner,
  sendAssetAction,
  spotSendAction,
  usdSendAction,
  splitSignature,
  typedDataDigest,
  type FetchLike,
  type HyperliquidNonceSource,
} from '../src/index.js';

function isHexKey(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

export const MAX_SEND_USDC = parseAmount('500');

export interface SendDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: FetchLike;
  readonly clock?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nonceSource?: HyperliquidNonceSource;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export type SendExit = 0 | 1 | 2;

class Refusal extends Error {}

export function readInputs(env: Readonly<Record<string, string | undefined>>): {
  key: `0x${string}`;
  to: string;
  amount: Amount;
  amountText: string;
} {
  const raw = (env.HL_TESTNET_FUNDER_KEY ?? '').trim();
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? `0x${raw}` : raw;
  if (!key) throw new Refusal("HL_TESTNET_FUNDER_KEY is not set: the funded TESTNET account's key (the HL_TESTNET_TRADER_KEY secret).");
  if (!isHexKey(key)) throw new Refusal('HL_TESTNET_FUNDER_KEY is not a 32-byte hex key (its value is not shown).');
  const to = (env.HL_SEND_TO ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Refusal(`HL_SEND_TO must be a 0x address of 40 hex characters (got "${to}").`);
  const amountText = (env.HL_SEND_AMOUNT ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(amountText) || /^0+(\.0+)?$/.test(amountText))
    throw new Refusal(`HL_SEND_AMOUNT must be a positive USDC amount with at most 2 decimals (got "${amountText}").`);
  const amount = parseAmount(amountText);
  if (compare(amount, MAX_SEND_USDC) > 0)
    throw new Refusal(`HL_SEND_AMOUNT ${amountText} is above the cap of ${formatAmount(MAX_SEND_USDC)} TEST USDC per run.`);
  const funder = privateKeyToAccount(key).address.toLowerCase();
  if (to.toLowerCase() === funder) throw new Refusal("HL_SEND_TO is the funder's own address; nothing to send.");
  return { key, to: to.toLowerCase(), amount, amountText };
}

async function info(fetchImpl: FetchLike, baseUrl: string, body: Record<string, unknown>): Promise<unknown> {
  const res = await fetchImpl(`${baseUrl}/info`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`info ${String(body.type)}: HTTP ${res.status}`);
  return JSON.parse(await res.text());
}

export async function spotUsdcFree(fetchImpl: FetchLike, baseUrl: string, user: string): Promise<Amount> {
  const state = (await info(fetchImpl, baseUrl, { type: 'spotClearinghouseState', user })) as {
    balances?: { coin?: unknown; total?: unknown; hold?: unknown }[];
  };
  const row = state.balances?.find((b) => b.coin === 'USDC');
  if (!row || typeof row.total !== 'string') return ZERO;
  return sub(parseAmount(row.total), typeof row.hold === 'string' ? parseAmount(row.hold) : ZERO);
}

export async function perpUsdcFree(fetchImpl: FetchLike, baseUrl: string, user: string): Promise<Amount> {
  const state = (await info(fetchImpl, baseUrl, { type: 'clearinghouseState', user })) as { withdrawable?: unknown };
  return typeof state.withdrawable === 'string' ? parseAmount(state.withdrawable) : ZERO;
}

export async function wantsPerps(fetchImpl: FetchLike, baseUrl: string, user: string): Promise<boolean> {
  const mode = await info(fetchImpl, baseUrl, { type: 'userAbstraction', user });
  return mode === 'default' || mode === null || mode === undefined;
}

async function usdcToken(fetchImpl: FetchLike, baseUrl: string): Promise<string> {
  const meta = (await info(fetchImpl, baseUrl, { type: 'spotMeta' })) as { tokens?: { name?: unknown; tokenId?: unknown }[] };
  const usdc = meta.tokens?.find((t) => t.name === 'USDC');
  if (!usdc || typeof usdc.tokenId !== 'string' || !/^0x[0-9a-fA-F]{32}$/.test(usdc.tokenId))
    throw new Error("the venue's spotMeta lists no tokenId for USDC");
  return `USDC:${usdc.tokenId}`;
}

export async function runSend(deps: SendDeps): Promise<SendExit> {
  const { env, out, err } = deps;
  const fetchImpl: FetchLike = deps.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const clock = deps.clock ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nonceSource = deps.nonceSource ?? new InMemoryNonceSource();

  let baseUrl: string;
  let inputs: ReturnType<typeof readInputs>;
  try {
    baseUrl = assertTestnetUrl(env.HL_API_URL ?? HL_TESTNET_API_URL);
    new HyperliquidTestnetUserVenue({ appEnv: env.APP_ENV, baseUrl, fetch: fetchImpl });
    inputs = readInputs(env);
  } catch (error) {
    err(`testnet send refused: ${(error as Error).message}`);
    return 2;
  }
  const signer = privateKeyToAccount(inputs.key);
  const from = signer.address.toLowerCase();
  out(`testnet send on ${baseUrl} (TEST funds only): ${inputs.amountText} USDC ${from} -> ${inputs.to}`);

  let fromBefore: Amount;
  let toBefore: Amount;
  let token: string;
  let toPerps: boolean;
  let destination: (user: string) => Promise<Amount>;
  try {
    fromBefore = await spotUsdcFree(fetchImpl, baseUrl, from);
    toPerps = await wantsPerps(fetchImpl, baseUrl, inputs.to);
    destination = (user) => (toPerps ? perpUsdcFree : spotUsdcFree)(fetchImpl, baseUrl, user);
    toBefore = await destination(inputs.to);
    token = await usdcToken(fetchImpl, baseUrl);
  } catch (error) {
    err(`testnet send stopped: could not read the venue (${(error as Error).message}); nothing was sent.`);
    return 1;
  }
  const where = toPerps ? 'perps' : 'spot';
  out(`before: funder ${formatAmount(fromBefore)} spot USDC free, destination ${formatAmount(toBefore)} ${where}`);
  if (compare(fromBefore, inputs.amount) < 0) {
    err(
      `testnet send refused: the funder holds ${formatAmount(fromBefore)} spot USDC free, less than ${inputs.amountText}; nothing was sent.`,
    );
    return 1;
  }

  // External: A unified account (one balance for spot and perps) refuses `spotSend`, and Hyperliquid's docs do not list which
  // transfer it allows. So each form is tried in turn, moving on only when the venue refuses it for the account mode,
  // and only after reading that the destination has not been credited: a refused form moves nothing.
  // `spotSend` lands in spot only, so a perps destination skips it; `sendAsset` names the destination's balance ('' is perps).
  const forms: { name: string; build: (n: bigint) => ReturnType<typeof spotSendAction> }[] = [
    ...(toPerps ? [] : [{ name: 'spotSend', build: (n: bigint) => spotSendAction(inputs.to, token, inputs.amountText, n) }]),
    { name: 'usdSend', build: (n) => usdSendAction(inputs.to, inputs.amountText, n) },
    {
      name: 'sendAsset',
      build: (n) =>
        sendAssetAction(
          {
            destination: inputs.to,
            sourceDex: 'spot',
            destinationDex: toPerps ? '' : 'spot',
            token,
            amount: inputs.amountText,
            fromSubAccount: '',
          },
          n,
        ),
    },
  ];
  let sent = false;
  for (const form of forms) {
    if (form !== forms[0]) {
      let now: Amount;
      try {
        now = await destination(inputs.to);
      } catch (error) {
        err(`testnet send stopped: could not re-read the destination (${(error as Error).message}); not trying ${form.name}.`);
        return 1;
      }
      if (compare(now, toBefore) !== 0) {
        err(`testnet send stopped: the destination moved from ${formatAmount(toBefore)} to ${formatAmount(now)}; not trying ${form.name}.`);
        return 1;
      }
    }
    const nonce = await nonceSource.next(from, clock().getTime());
    const { action, typedData } = form.build(BigInt(nonce));
    const signature = await signer.sign({ hash: typedDataDigest(typedData) });
    if ((await recoverTypedDataSigner(typedData, signature)) !== from) {
      err('testnet send stopped: the signature does not recover the funder; not sent.');
      return 1;
    }
    const verdict = await postExchange(
      fetchImpl,
      baseUrl,
      JSON.stringify({ action, nonce: Number(nonce), signature: splitSignature(signature), vaultAddress: null, expiresAfter: null }),
    );
    out(`${form.name} (nonce ${nonce}): ${verdict.text}`);
    if (verdict.ok) {
      sent = true;
      break;
    }
    if (!/unified account/i.test(verdict.text)) return 1;
  }
  if (!sent) return 1;

  const want = add(toBefore, inputs.amount);
  let toAfter = toBefore;
  for (let i = 0; i < 10; i += 1) {
    try {
      toAfter = await destination(inputs.to);
    } catch {}
    if (compare(toAfter, want) >= 0) break;
    await sleep(1_000);
  }
  let fromAfter: string;
  try {
    fromAfter = formatAmount(await spotUsdcFree(fetchImpl, baseUrl, from));
  } catch {
    fromAfter = '?';
  }
  out(`after: funder ${fromAfter} spot USDC free, destination ${formatAmount(toAfter)} ${where}`);
  if (compare(toAfter, want) < 0) {
    out(
      `testnet send: the venue accepted the transfer, though the destination shows ${formatAmount(toAfter)} free (expected at least ${formatAmount(want)}; the recipient may have moved or locked funds during read-back).`,
    );
  }
  return 0;
}

async function postExchange(
  fetchImpl: FetchLike,
  baseUrl: string,
  body: string,
): Promise<{ ok: boolean; text: string; httpStatus: number | null; raw: string | null }> {
  let httpStatus: number | null = null;
  let raw: string | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(`${baseUrl}/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal,
    });
    httpStatus = res.status;
    const text = await res.text();
    raw = text.slice(0, 2000);
    if (!res.ok)
      return {
        ok: false,
        text: `unknown (HTTP ${res.status}); the balances below show whether it landed, and a re-run sends only what is still short`,
        httpStatus,
        raw,
      };
    const answer = JSON.parse(text) as { status?: unknown; response?: unknown };
    if (answer.status === 'ok') return { ok: true, text: 'ok', httpStatus, raw };
    return {
      ok: false,
      text: `refused by the venue: ${typeof answer.response === 'string' ? answer.response : JSON.stringify(answer.response)}`,
      httpStatus,
      raw,
    };
  } catch {
    return {
      ok: false,
      text: 'unknown (no readable answer); the balances below show whether it landed, and a re-run sends only what is still short',
      httpStatus,
      raw,
    };
  } finally {
    clearTimeout(timer);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSend({ env: process.env, out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) }).then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(`testnet send stopped: ${(error as Error).message}\n`);
      process.exit(1);
    },
  );
}
