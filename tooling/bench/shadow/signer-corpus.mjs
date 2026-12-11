#!/usr/bin/env node
/**
 * THE SIGNER SHADOW'S INPUTS (#14465): the requests svc-trade's signature check (`assertSignatureRecovers`,
 * services/svc-trade/src/venue/user-venue-door.ts) answers, made by the venues' own code, so the TypeScript check and its
 * Rust shadow (crates/trade-signer) are run on the same bytes.
 *
 *   node tooling/bench/shadow/signer-corpus.mjs --out <file.jsonl> [--cases 4000] [--seed 1]
 *
 * Each line is one request as the door sees it after the venue wire (JSON): `{ id, family, fault, typedData, digest,
 * signature, signer }`. The families are what our venues prepare:
 *   - sim-place, sim-cancel: the TEST venue simulator's `Action` (packages/venue-sim/src/signing.ts buildTypedData), the
 *     beta's venue: the desk's limit order and its cancel, the shapes tooling/bench/desk-bench.mjs sends.
 *   - hl-order, hl-cancel: Hyperliquid's L1 phantom agent (packages/venue-hyperliquid/src/signing.ts actionHash and
 *     l1TypedData) over an order and a cancel by client id.
 *   - hl-user: Hyperliquid's user-signed actions (USER_SIGNED_TYPES), each `uint64` as its JSON number.
 * About a third of the requests carry one fault (`fault` names it), each a way bytes reach the door wrong or unusual:
 * another signer, a flipped bit, the high-s twin of a good signature, v as 0/1, an odd digit count, a tampered message,
 * a stale digest, a mixed-case address, a chain id as text, and the like. The TEST keys are derived from the seed, and
 * hold nothing anywhere: every key and figure here is TEST.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const trade = createRequire(path.join(ROOT, 'services/svc-trade/package.json'));
const load = (name) => import(pathToFileURL(trade.resolve(name)).href);

const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** A small seeded generator (mulberry32), so a corpus is the same bytes on every machine. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The signature with its s replaced by n - s and its parity flipped: the same signer, the other ("high-s") encoding. */
export function highSTwin(signature) {
  const r = signature.slice(2, 66);
  const s = BigInt(`0x${signature.slice(66, 130)}`);
  const v = Number.parseInt(signature.slice(130), 16);
  const flipped = v === 27 ? 28 : v === 28 ? 27 : v ^ 1;
  return `0x${r}${(SECP_N - s).toString(16).padStart(64, '0')}${flipped.toString(16).padStart(2, '0')}`;
}

const FAULTS = [
  'other-signer',
  'flipped-signature-bit',
  'high-s',
  'v-as-parity',
  'v-29',
  'odd-digit-v',
  'short-signature',
  'not-hex-signature',
  'zero-s',
  'r-over-order',
  'uppercase-digest',
  'stale-digest',
  'tampered-message',
  'checksummed-signer',
  'chain-id-as-text',
  'unused-unknown-type',
  'missing-field',
  'number-in-string-field',
  'bool-in-string-field',
  'bad-checksum-address',
  'integer-as-text',
  'negative-integer',
  'bare-uint-type',
  'extra-message-field',
  'domain-salt',
  'uppercase-signature-hex',
];

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : fallback;
  };
  const out = opt('out', null);
  if (!out) {
    console.error('usage: signer-corpus.mjs --out <file.jsonl> [--cases 4000] [--seed 1]');
    process.exit(2);
  }
  const cases = Number(opt('cases', '4000'));
  const rand = seeded(Number(opt('seed', '1')));
  const pick = (list) => list[Math.floor(rand() * list.length)];

  const viem = await load('viem');
  const accounts = await load('viem/accounts');
  const sim = await load('@intafaced/venue-sim');
  const hl = await load('@intafaced/venue-hyperliquid');
  const money = await load('@intafaced/ledger-client/money');

  const keys = Array.from({ length: 16 }, (_, i) => viem.keccak256(viem.toHex(`INTAFACED TEST shadow key ${i}`)));
  const wallets = keys.map((k) => accounts.privateKeyToAccount(k));
  const amount = () => money.parseAmount(`0.${String(1 + Math.floor(rand() * 999)).padStart(3, '0')}`);
  const price = () => money.parseAmount(`${60000 + Math.floor(rand() * 9000)}.${Math.floor(rand() * 10)}`);
  const symbol = () => pick(['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'BTC-USDC']);

  /** Plain JSON, as the venue wire leaves typed data (`encodeVenueWire` passes it through; JSON carries it). */
  const wire = (value) => JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));

  function prepare(family, i) {
    const owner = pick(wallets);
    const agent = rand() < 0.5;
    const signerWallet = agent ? pick(wallets) : owner;
    if (family === 'sim-place' || family === 'sim-cancel') {
      const clientOrderKey = `bench-${i}-${Math.floor(rand() * 1e9)}`;
      const intent =
        family === 'sim-place'
          ? {
              kind: 'place_order',
              symbol: symbol(),
              side: pick(['buy', 'sell']),
              type: 'limit',
              amount: amount(),
              price: price(),
              timeInForce: pick(['GTC', 'IOC', 'ALO']),
              reduceOnly: rand() < 0.2,
              clientOrderKey,
            }
          : { kind: 'cancel_order', symbol: symbol(), clientOrderKey };
      const typed = sim.buildTypedData(
        'test-venue-sim',
        { venueId: 'test-venue-sim', owner: owner.address, subAccount: null },
        { role: agent ? 'agent' : 'owner', address: signerWallet.address },
        intent,
        String(1_765_000_000_000 + i),
        pick([sim.TEST_VENUE_CHAIN_ID, 84532]),
      );
      return { typed, signerWallet };
    }
    if (family === 'hl-order' || family === 'hl-cancel') {
      const cloid = viem.toHex(BigInt(Math.floor(rand() * 2 ** 48)) * 2n ** 80n + BigInt(i), { size: 16 });
      const action =
        family === 'hl-order'
          ? {
              type: 'order',
              orders: [
                {
                  a: Math.floor(rand() * 200),
                  b: rand() < 0.5,
                  p: String(60000 + Math.floor(rand() * 9000)),
                  s: `0.0${1 + Math.floor(rand() * 9)}`,
                  r: false,
                  t: { limit: { tif: 'Gtc' } },
                  c: cloid,
                },
              ],
              grouping: 'na',
            }
          : { type: 'cancelByCloid', cancels: [{ asset: Math.floor(rand() * 200), cloid }] };
      const nonce = BigInt(1_765_000_000_000 + i);
      const typed = hl.l1TypedData(
        hl.actionHash(action, rand() < 0.1 ? pick(wallets).address : null, nonce, rand() < 0.2 ? nonce + 60_000n : null),
      );
      return { typed, signerWallet };
    }
    const primary = pick(Object.keys(hl.USER_SIGNED_TYPES));
    const values = {
      string: (name) =>
        name === 'hyperliquidChain'
          ? 'Testnet'
          : name === 'destination'
            ? pick(wallets).address.toLowerCase()
            : name === 'amount' || name === 'maxFeeRate'
              ? `${Math.floor(rand() * 1000)}.${Math.floor(rand() * 100)}`
              : `${name}-${Math.floor(rand() * 1000)}`,
      uint64: () => BigInt(1_765_000_000_000 + i),
      bool: () => rand() < 0.5,
      address: () => pick(wallets).address.toLowerCase(),
    };
    const message = { hyperliquidChain: 'Testnet' };
    for (const field of hl.USER_SIGNED_TYPES[primary]) if (!(field.name in message)) message[field.name] = values[field.type](field.name);
    const typed = hl.userSignedTypedData(primary, hl.USER_SIGNED_TYPES[primary], message, pick(['0x66eee', '0xa4b1', '0x14a34']));
    return { typed, signerWallet: owner };
  }

  const fd = fs.openSync(out, 'w');
  const families = ['sim-place', 'sim-cancel', 'sim-place', 'sim-cancel', 'hl-order', 'hl-cancel', 'hl-user'];
  for (let i = 0; i < cases; i++) {
    const family = pick(families);
    const { typed, signerWallet } = prepare(family, i);
    let typedData = wire(typed);
    const digest = viem.hashTypedData(typedData);
    let signature = await signerWallet.signTypedData(typedData);
    let preparedDigest = digest;
    let signer = signerWallet.address.toLowerCase();
    const fault = rand() < 0.35 ? pick(FAULTS) : null;
    const message = typedData.message;
    const firstString = () =>
      (typedData.types[typedData.primaryType] ?? []).find((f) => f.type === 'string' && f.name !== 'hyperliquidChain');
    switch (fault) {
      case 'other-signer':
        signer = pick(wallets.filter((w) => w !== signerWallet)).address.toLowerCase();
        break;
      case 'flipped-signature-bit': {
        const at = 2 + Math.floor(rand() * 128);
        signature = signature.slice(0, at) + (Number.parseInt(signature[at], 16) ^ 1).toString(16) + signature.slice(at + 1);
        break;
      }
      case 'high-s':
        signature = highSTwin(signature);
        break;
      case 'v-as-parity':
        signature = signature.slice(0, 130) + (Number.parseInt(signature.slice(130), 16) - 27).toString(16).padStart(2, '0');
        break;
      case 'v-29':
        signature = `${signature.slice(0, 130)}1d`;
        break;
      case 'odd-digit-v':
        signature = signature.slice(0, 130) + String(Number.parseInt(signature.slice(130), 16) - 27);
        break;
      case 'short-signature':
        signature = signature.slice(0, 2 + 2 * (20 + Math.floor(rand() * 44)));
        break;
      case 'not-hex-signature':
        signature = `${signature.slice(0, 40)}zz${signature.slice(42)}`;
        break;
      case 'zero-s':
        signature = `${signature.slice(0, 66)}${'0'.repeat(64)}${signature.slice(130)}`;
        break;
      case 'r-over-order':
        signature = `0x${(SECP_N + 1n).toString(16).padStart(64, '0')}${signature.slice(66)}`;
        break;
      case 'uppercase-digest':
        preparedDigest = `0x${digest.slice(2).toUpperCase()}`;
        break;
      case 'stale-digest':
        preparedDigest = viem.keccak256(digest);
        break;
      case 'tampered-message': {
        const field = firstString() ?? (typedData.types[typedData.primaryType] ?? [])[0];
        if (field && typeof message[field.name] === 'string') message[field.name] = `${message[field.name]} `;
        else if (field) message[field.name] = typeof message[field.name] === 'boolean' ? !message[field.name] : message[field.name];
        break;
      }
      case 'checksummed-signer':
        signer = signerWallet.address;
        break;
      case 'chain-id-as-text':
        typedData = { ...typedData, domain: { ...typedData.domain, chainId: String(typedData.domain.chainId) } };
        break;
      case 'unused-unknown-type':
        typedData = { ...typedData, types: { ...typedData.types, Extra: [{ name: 'x', type: 'uint7' }] } };
        break;
      case 'missing-field': {
        const field = (typedData.types[typedData.primaryType] ?? [])[1];
        if (field) delete message[field.name];
        break;
      }
      case 'number-in-string-field': {
        const field = firstString();
        if (field) message[field.name] = 7;
        break;
      }
      case 'bool-in-string-field': {
        const field = firstString();
        if (field) message[field.name] = true;
        break;
      }
      case 'bad-checksum-address': {
        const field = (typedData.types[typedData.primaryType] ?? []).find((f) => f.type === 'address');
        const domainAddress = typedData.domain.verifyingContract;
        if (field) message[field.name] = `0x${message[field.name].slice(2, 6).toUpperCase()}${message[field.name].slice(6)}`;
        else if (domainAddress)
          typedData = { ...typedData, domain: { ...typedData.domain, verifyingContract: '0xAbC0000000000000000000000000000000000000' } };
        break;
      }
      case 'integer-as-text': {
        const field = (typedData.types[typedData.primaryType] ?? []).find((f) => f.type.startsWith('uint'));
        if (field)
          message[field.name] = pick([
            String(message[field.name]),
            `0x${BigInt(message[field.name]).toString(16)}`,
            ` ${message[field.name]} `,
          ]);
        else typedData = { ...typedData, domain: { ...typedData.domain, chainId: `0x${typedData.domain.chainId.toString(16)}` } };
        break;
      }
      case 'negative-integer':
        typedData = { ...typedData, domain: { ...typedData.domain, chainId: -typedData.domain.chainId } };
        break;
      case 'bare-uint-type': {
        const primary = typedData.primaryType;
        typedData = {
          ...typedData,
          types: { ...typedData.types, [primary]: [...typedData.types[primary], { name: 'extra', type: 'uint' }] },
        };
        message.extra = 1;
        break;
      }
      case 'extra-message-field':
        message.unsigned = 'not in the type';
        break;
      case 'domain-salt':
        typedData = { ...typedData, domain: { ...typedData.domain, salt: viem.keccak256('0x01') } };
        break;
      case 'uppercase-signature-hex':
        signature = `0x${signature.slice(2).toUpperCase()}`;
        break;
      default:
        break;
    }
    fs.writeSync(fd, `${JSON.stringify({ id: i, family, fault, typedData, digest: preparedDigest, signature, signer })}\n`);
  }
  fs.closeSync(fd);
  console.log(`wrote ${cases} requests to ${out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
