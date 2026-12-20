import { expect } from './journey.mjs';
import { connectBrowserWallet, walletSection as openSection } from './wallet-page.mjs';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { journeyState, tool, toUnits } from './stack.mjs';
import { installTestWallet, testWalletKey, TEST_WALLET } from './test-wallet.mjs';

// Shared parts of the Web3 journeys (J-dex-protocol-NN) written ahead of their rooms. The app's network on the stack is
// Base Sepolia (84532), as in J-dex-protocol-01; the person's wallet is the TEST wallet (test-wallet.mjs). A step whose
// room or control is not built fails at its first missing part within UNBUILT, never by waiting out the whole test.
// A table is found the way the app's DataTable draws one: a region named by the table's label, holding the table.

/** The wait for a part a step needs that may not be built yet: short, so an unbuilt step fails fast and says where. */
export const UNBUILT = { timeout: 5_000 };
export const CHAIN_ID = 84532;
// TEST tokens at fixed addresses, so rows can be read. The TEST wallet answers their domain, decimals and nonce itself;
// on the stack's TEST chain the same tokens are deployed at these addresses (services/svc-protocol/scripts/seed-test-chain.ts).
export const TOKEN_A = { address: '0x00000000000000000000000000000000000a11ce', name: 'TEST Token A', version: '1', decimals: 6, nonce: 0 };
export const TOKEN_B = {
  address: '0x00000000000000000000000000000000000b0b00',
  name: 'TEST Token B',
  version: '1',
  decimals: 18,
  nonce: 0,
};
/** TEST Token C has no permit (services/svc-protocol/contracts/test/TestPlainToken.sol): it needs an approve transaction. */
export const TOKEN_C = { address: '0x00000000000000000000000000000000000c0c00', name: 'TEST Token C', decimals: 18 };
/** TEST USD, the stack's TEST dollar token. */
export const TOKEN_USD = { address: '0x000000000000000000000000000000000000d011', name: 'TEST USD', decimals: 6 };
/** TEST USDC, the chain's dollar coin Money values at one dollar (seed-test-chain.ts TEST_TOKENS.USDC); `usdc` funds 25. */
export const TOKEN_USDC = { address: '0x0000000000000000000000000000000000005dc0', name: 'TEST USDC', decimals: 6 };

/**
 * The journeys that run on the stack's LOCAL TEST chain (tooling/scripts/local-test-chain.mjs: anvil, chain id 84532,
 * seeded TEST tokens, pools and router). Their wallet is connected to that node and their run's key is funded with
 * TEST ETH and TEST Token A and B when the run starts. Every other journey's wallet reaches no chain, as before.
 */
const ON_TEST_CHAIN = new Set(['J-dex-protocol-02', 'J-dex-protocol-03', 'J-dex-protocol-04', 'J-dex-protocol-10', 'J-p2p-21']);

/** The stack's TEST chain: `{ chain: 'running', gate, gateUrl }` or `{ chain: 'absent' }` (no anvil on this stack). */
export function testChain() {
  return JSON.parse(tool('local-test-chain.mjs', 'status'));
}

/** The TEST chain's own figure: `token`'s balance of `address`, in its smallest unit. */
export async function chainBalance(token, address) {
  const data = `0x70a08231${address.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`;
  const res = await fetch(testChain().gateUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] }),
  });
  return BigInt((await res.json()).result);
}

/**
 * Funds `address` on the TEST chain (TEST ETH for gas, 10,000 TEST Token A and B); refuses by name with no chain.
 * `stable` funds 100 TEST USD only and sets its TEST ETH to zero (J-dex-protocol-02 #11); `plain` adds 10,000 TEST Token C,
 * the token with no permit (J-dex-protocol-03); `usdc` adds 25 TEST USDC and nothing else.
 */
export function fundOnTestChain(address, kind) {
  return kind ? tool('local-test-chain.mjs', 'fund', address, kind) : tool('local-test-chain.mjs', 'fund', address);
}

/** One journey run's state, with one TEST wallet key kept for every step of the run. */
export function dexRun(journey) {
  const run = journeyState(`${journey}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
  // A second wallet in one journey (`J-dex-protocol-02-mover`) runs on the journey's chain too.
  const onChain = [...ON_TEST_CHAIN].some((id) => journey === id || journey.startsWith(`${id}-`));
  return {
    run,
    onChain,
    /**
     * Starts the run again with a new TEST wallet key (each journey's first step), funded when it runs on the TEST chain;
     * `{ funding: 'stable' }` gives it TEST USD only and no TEST ETH.
     */
    start(extra = {}, { funding } = {}) {
      const walletKey = testWalletKey();
      if (onChain) fundOnTestChain(privateKeyToAccount(walletKey).address, funding);
      return run.reset({ walletKey, ...extra });
    },
    /** The run's TEST wallet key, made on first use when no earlier step started the run. */
    key() {
      const state = run.read();
      if (state.walletKey) return state.walletKey;
      return this.start().walletKey;
    },
  };
}

/**
 * The stack's seeded TEST wallet: one fixed TEST key, derived from a public phrase, that the stack's seeded TEST sales,
 * vaults, campaigns and cards name as their member, owner or heir. A step that reads seeded state as the person connects
 * this wallet instead of the run's new one. TEST only: it never holds anything outside the stack.
 */
export const seededWallet = { key: () => keccak256(toHex('INTAFACED LOCAL TEST seeded wallet')) };

/** The one decimal amount in a line such as "1,250.5 TEST Token A", in scaled units; none or several fails by name. */
export function oneAmount(text) {
  const found = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  expect(found, `one amount in "${text}"`).toHaveLength(1);
  return toUnits(found[0].replaceAll(',', ''));
}

/**
 * Installs the run's TEST wallet in `page`, opens /wallet and connects it; returns the wallet handle. A journey on the
 * TEST chain gets a wallet connected to that node (through its gate, as svc-protocol reads it).
 */
export async function connectWallet(page, dex, { tokens = [], chainId = CHAIN_ID } = {}) {
  const rpcUrl = dex.onChain ? testChain().gateUrl : null;
  const wallet = await installTestWallet(page, { chainId, tokens, privateKey: dex.key(), rpcUrl });
  await connectBrowserWallet(page);
  return wallet;
}

/**
 * The TEST wallet connected in the open room, until `connected` shows: Connect is pressed once when the room asks for it,
 * and not at all when the room restored the wallet itself. `within` is the part of the page whose Connect is meant.
 */
export async function connectWhenAsked(page, connected, within = page) {
  const connect = within.getByRole('button', { name: `Connect ${TEST_WALLET.name}` });
  await expect(connect.or(connected).first()).toBeVisible({ timeout: 30_000 });
  if (!(await connected.isVisible())) await connect.click();
  await expect(connected).toBeVisible();
}

// The account sources live under the total. Keep checking the connected wallet and each figure at the caller.
export async function openMoneyBreakdown(page) {
  const total = page.getByTestId('assets-total');
  await connectWhenAsked(page, total);
  const fold = total.getByTestId('standing-worked-out');
  await expect(fold).toBeVisible({ timeout: 30_000 });
  if ((await fold.getAttribute('open')) === null) await fold.locator(':scope > summary').click();
  await expect(fold).toHaveAttribute('open', '');
}

/** Opens one room of the wallet (Activity, Approvals, Session keys, Accounts, Safety, ...) by its name. */
export async function walletSection(page, name) {
  await openSection(page, name, UNBUILT);
}

/**
 * The representation a fresh wallet accepts once before its first signing action (J-dex-protocol-01 #8): tick, then
 * sign the message on the plain-words sheet. A later signing action by the same wallet goes straight to its own sheet.
 */
export async function acceptRepresentation(page) {
  const panel = page.locator('[data-panel="representation"]');
  await panel.getByLabel('I have read this and it is true for me.').check();
  await panel.getByRole('button', { name: 'Accept and sign' }).click();
  await page.locator('[data-sheet="sign"]').getByRole('button', { name: 'Continue in wallet' }).click();
  await expect(panel).toHaveCount(0);
}

/**
 * The wallet room's plain-words sheet that comes before every wallet prompt: continues it, as the person does, when a
 * step opens something that signs in (the address book's wallet session). The TEST wallet then signs by itself.
 */
export async function continueSignIn(page) {
  await page.locator('[data-sheet="sign"]').getByRole('button', { name: 'Continue in wallet' }).click(UNBUILT);
}

/** Mines one block on the stack's TEST chain now (`evm_mine`), for a step that waits on its confirmations. */
export async function mineTestBlock() {
  const res = await fetch(testChain().gateUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'evm_mine', params: [] }),
  });
  if (res.status !== 200) throw new Error(`the TEST chain refused evm_mine: ${res.status}`);
}
