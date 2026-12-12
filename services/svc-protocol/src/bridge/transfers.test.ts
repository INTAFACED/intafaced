import { decodeFunctionData, getAddress, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { BRIDGE_TOO_MANY_WAITING, BRIDGE_TRANSFER_NOT_FOUND } from '@intafaced/contracts/protocol-bridge';
import { createBridgeRouter } from './router.js';
import { TEST_BRIDGE_ROUTES } from './routes.js';
import {
  BRIDGE_TOKEN_ABI,
  MAX_WAITING_PER_WALLET,
  burnSubmitted,
  listTransfers,
  startTransfer,
  type Attestation,
  type BridgeChain,
  type BridgeTransferRecord,
  type BridgeTransfersDeps,
  type BridgeTransferStore,
  type SentBurn,
} from './transfers.js';

const WALLET = getAddress('0x00000000000000000000000000000000000a11ce');
const OTHER = getAddress('0x0000000000000000000000000000000000000b0b');
const TOKEN = getAddress('0x000000000000000000000000000000000000b41d');
const ATTESTATION = `0x${'11'.repeat(65)}` as Hex;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const START = { wallet: WALLET, fromChainId: 84532, toChainId: 31337, asset: 'TUSDC', amount: '1.5', clientKey: 'bridge-key-0001' };

function memoryStore(): BridgeTransferStore & { rows: BridgeTransferRecord[] } {
  const rows: BridgeTransferRecord[] = [];
  let n = 0;
  return {
    rows,
    async insert(row, maxWaiting) {
      const prior = rows.find((r) => r.wallet === row.wallet && r.key === row.key);
      if (prior) return { ...prior };
      if (rows.filter((r) => r.wallet === row.wallet && r.state === 'awaiting_burn').length >= maxWaiting) return 'full';
      const stored: BridgeTransferRecord = {
        ...row,
        id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        state: 'awaiting_burn',
        burnTx: null,
        attestation: null,
        createdAt: new Date(Date.UTC(2026, 10, 21, 12, n)),
      };
      rows.push(stored);
      return { ...stored };
    },
    findByKey: async (wallet, key) => rows.find((r) => r.wallet === wallet && r.key === key) ?? null,
    get: async (wallet, id) => {
      const r = rows.find((x) => x.wallet === wallet && x.id === id);
      return r ? { ...r } : null;
    },
    list: async (wallet) => rows.filter((r) => r.wallet === wallet).map((r) => ({ ...r })),
    countWaiting: async (wallet) => rows.filter((r) => r.wallet === wallet && r.state === 'awaiting_burn').length,
    async advance(id, from, next) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.state !== from) return false;
      Object.assign(r, next);
      return true;
    },
  };
}

function world() {
  const burns = new Map<Hex, Hex>();
  const mints = new Set<Hex>();
  const txs = new Map<Hex, SentBurn>();
  let attestation: Attestation = { status: 'pending' };
  let down = false;
  const reachable = <T>(value: T) => (down ? Promise.reject(new Error('ECONNREFUSED')) : Promise.resolve(value));
  const chain: BridgeChain = {
    burned: async (_t, id) => reachable(burns.has(id)),
    minted: async (_t, id) => reachable(mints.has(id)),
    burnTx: async (_t, id) => reachable(burns.get(id) ?? null),
    transaction: async (h) => reachable(txs.get(h) ?? null),
  };
  const store = memoryStore();
  const deps: BridgeTransfersDeps = {
    routes: () => structuredClone(TEST_BRIDGE_ROUTES) as never,
    provider: () => ({
      tokens: { TUSDC: { address: TOKEN, decimals: 6 } },
      chain: (id) => (id === 84532 || id === 31337 ? chain : null),
      attestation: async () => reachable(attestation),
    }),
    store,
  };
  const send = (
    n: number,
    data: Hex,
    { from = WALLET as Address, status = 'success' as SentBurn['status'], to = TOKEN as Address } = {},
  ) => {
    txs.set(hash(n), { from, to, input: data, status });
    if (status === 'success') {
      const call = decodeFunctionData({ abi: BRIDGE_TOKEN_ABI, data });
      if (call.functionName === 'burn') burns.set(call.args[0], hash(n));
    }
    return hash(n);
  };
  return {
    deps,
    store,
    send,
    txs,
    mints,
    setAttestation: (a: Attestation) => (attestation = a),
    setDown: (d: boolean) => (down = d),
  };
}

const refusal = (code: string) => expect.objectContaining({ code });

const edge = createEdgeContext({ secret: 'a-protocol-bridge-test-edge-secret-len', serviceName: 'svc-protocol' });

async function leave(w: ReturnType<typeof world>, input: { wallet: string; id: string }) {
  const bridge = createBridgeRouter({
    loadRoutes: () => structuredClone(TEST_BRIDGE_ROUTES),
    provider: w.deps.provider,
    store: w.store,
  }).createCaller(edge({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-bridge-leave' }));
  return Promise.resolve()
    .then(() => bridge.transfers.leave(input))
    .then(
      (transfer) => ({ left: transfer.state, burnCall: transfer.burnCall, mintCall: transfer.mintCall }),
      (err: unknown) => ({ refused: err instanceof Error ? err.message.split(':')[0] : String(err) }),
    );
}

describe('bridge transfers: start', () => {
  it(`keeps at most ${MAX_WAITING_PER_WALLET} transfers waiting for their burn per wallet`, async () => {
    const w = world();
    for (let i = 0; i < MAX_WAITING_PER_WALLET; i++) await startTransfer(w.deps, { ...START, clientKey: `bridge-key-${i}000` });
    await expect(startTransfer(w.deps, { ...START, clientKey: 'bridge-key-over' })).rejects.toEqual(refusal(BRIDGE_TOO_MANY_WAITING));
    await expect(startTransfer(w.deps, { ...START, wallet: OTHER, clientKey: 'bridge-key-over' })).resolves.toMatchObject({
      state: 'awaiting_burn',
    });
  });

  it('preserves the waiting count when two tabs start a transfer at once (#10030)', async () => {
    const w = world();
    for (let i = 0; i < MAX_WAITING_PER_WALLET - 1; i++) await startTransfer(w.deps, { ...START, clientKey: `bridge-fill-${i}` });
    const results = await Promise.allSettled([
      startTransfer(w.deps, { ...START, clientKey: 'bridge-tab-one' }),
      startTransfer(w.deps, { ...START, clientKey: 'bridge-tab-two', amount: '2' }),
    ]);
    expect(await w.store.countWaiting(WALLET)).toBe(MAX_WAITING_PER_WALLET);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results).toContainEqual({ status: 'rejected', reason: refusal(BRIDGE_TOO_MANY_WAITING) });
  });
});

describe('bridge transfers: the burn, the attestation and the mint', () => {
  it('moves a submitted burn the chain dropped onto the mined replacement for its intent, then on to mint_ready (#10029)', async () => {
    const w = world();
    const t = await startTransfer(w.deps, START);
    const data = t.burnCall!.data as Hex;
    const original = w.send(8, data, { status: 'pending' });
    await burnSubmitted(w.deps, { wallet: WALLET, id: t.id, txHash: original });
    w.txs.delete(original);
    const replacement = w.send(9, data);
    w.setAttestation({ status: 'ready', attestation: ATTESTATION });

    const [first] = (await listTransfers(w.deps, { wallet: WALLET })).transfers;
    expect(first).toMatchObject({ id: t.id, burnTx: replacement, state: 'burn_submitted', burnCall: null });
    const [row] = (await listTransfers(w.deps, { wallet: WALLET })).transfers;
    expect(row).toMatchObject({ id: t.id, burnTx: replacement, state: 'mint_ready' });
    expect(row?.mintCall).toBeTruthy();
  });
});

describe('bridge transfers: leaving one whose burn was never signed (#15346)', () => {
  // Catches: a left transfer still counted among those waiting for their burn, so five unsigned transfers lock the wallet
  // out for good; the cap is a count over a state, which no type or schema ties to the states a person can leave.
  it('frees its place at once, so a wallet with five unsigned transfers can leave one and start a sixth', async () => {
    const w = world();
    const started = [];
    for (let i = 0; i < MAX_WAITING_PER_WALLET; i++)
      started.push(await startTransfer(w.deps, { ...START, clientKey: `bridge-key-${i}000` }));
    await expect(startTransfer(w.deps, { ...START, clientKey: 'bridge-key-sixth' })).rejects.toEqual(refusal(BRIDGE_TOO_MANY_WAITING));

    expect(await leave(w, { wallet: WALLET, id: started[0]!.id })).toEqual({ left: 'left', burnCall: null, mintCall: null });
    expect(await leave(w, { wallet: WALLET, id: started[0]!.id })).toMatchObject({ left: 'left' });
    await expect(startTransfer(w.deps, { ...START, clientKey: 'bridge-key-sixth' })).resolves.toMatchObject({ state: 'awaiting_burn' });
    expect(await w.store.countWaiting(WALLET)).toBe(MAX_WAITING_PER_WALLET);
  });

  // Catches: leave moving a burned transfer (dropping its mint from view) or another wallet's; the store's
  // advance accepts any from-state, so only this case pins leave to awaiting_burn and to its own wallet.
  it("refuses to leave a transfer past its burn, or another wallet's", async () => {
    const w = world();
    const t = await startTransfer(w.deps, START);
    expect(await leave(w, { wallet: OTHER, id: t.id })).toEqual({ refused: BRIDGE_TRANSFER_NOT_FOUND });
    const burn = w.send(3, t.burnCall!.data as Hex);
    await burnSubmitted(w.deps, { wallet: WALLET, id: t.id, txHash: burn });
    expect(await leave(w, { wallet: WALLET, id: t.id })).toEqual({ refused: 'bridge.not_leavable' });
    expect(w.store.rows[0]).toMatchObject({ state: 'burn_submitted', burnTx: burn });
  });

  // Catches: refresh skipping left rows, so a burn signed before leaving is never followed to its mint and the person's
  // tokens sit burned with no mint offered; the state machine is plain branching no type checks.
  it('follows a left transfer whose burn still reaches the chain on to its mint', async () => {
    const w = world();
    const t = await startTransfer(w.deps, START);
    expect(await leave(w, { wallet: WALLET, id: t.id })).toMatchObject({ left: 'left' });
    const burn = w.send(4, t.burnCall!.data as Hex);
    w.setAttestation({ status: 'ready', attestation: ATTESTATION });

    const [seen] = (await listTransfers(w.deps, { wallet: WALLET })).transfers;
    expect(seen).toMatchObject({ id: t.id, state: 'burn_submitted', burnTx: burn });
    const [ready] = (await listTransfers(w.deps, { wallet: WALLET })).transfers;
    expect(ready).toMatchObject({ id: t.id, state: 'mint_ready' });
    w.mints.add(t.intentId as Hex);
    const [minted] = (await listTransfers(w.deps, { wallet: WALLET })).transfers;
    expect(minted).toMatchObject({ id: t.id, state: 'minted' });
  });

  // Catches: burnSubmitted refusing a burn for a left transfer the wallet was already signing, losing its hash;
  // nothing but this case reaches the left branch of burnSubmitted.
  it('keeps the burn a wallet sends for a transfer it left while the wallet was already asking', async () => {
    const w = world();
    const t = await startTransfer(w.deps, START);
    expect(await leave(w, { wallet: WALLET, id: t.id })).toMatchObject({ left: 'left' });
    const burn = w.send(5, t.burnCall!.data as Hex, { status: 'pending' });
    await expect(burnSubmitted(w.deps, { wallet: WALLET, id: t.id, txHash: burn })).resolves.toMatchObject({
      state: 'burn_submitted',
      burnTx: burn,
    });
  });
});
