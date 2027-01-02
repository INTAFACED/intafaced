import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/**
 * Every address money goes to, comes from or is read at, written out a second time from the public page that names it. A wrong one could lose a
 * deposit, and nothing else notices: each is a good address of somebody. External, read 2 January 2027:
 * - usdc: developers.circle.com/stablecoins/usdc-contract-addresses
 * - hypercore: developers.circle.com/cctp/references/hypercore-contract-addresses
 * - cctp: developers.circle.com/cctp/references/contract-addresses
 */
const PUBLIC: Readonly<Record<string, string>> = {
  'token on Arbitrum One': '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // usdc
  'token on Base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // usdc
  'extension on Arbitrum One': '0xA95d9c1F655341597C94393fDdc30cf3c08E4fcE', // hypercore
  'forwarder on Arbitrum One': '0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757', // hypercore
  'coreDepositWallet with Arbitrum One': '0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24', // hypercore
  'messageTransmitter with Arbitrum One': '0x81D40F21F12A8F0E3252Bccb954D722d4c464B64', // cctp
  'tokenMessenger with Arbitrum One': '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d', // cctp
  'token on Arbitrum Sepolia': '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', // usdc
  'token on Base Sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e', // usdc
  'extension on Arbitrum Sepolia': '0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D', // hypercore
  'forwarder on Arbitrum Sepolia': '0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2', // hypercore
  'coreDepositWallet with Arbitrum Sepolia': '0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206', // hypercore
  'messageTransmitter with Arbitrum Sepolia': '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275', // cctp
  'tokenMessenger with Arbitrum Sepolia': '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA', // cctp
};

/** The bridge's own practice token, which Circle doesn't make: only the real bridge takes USDC itself. */
const BRIDGE_PRACTICE = "network: 'Arbitrum Sepolia', token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5'";

/** Each address in a file under its name and the network written before it. */
function addressesIn(text: string) {
  const facts = text.matchAll(/\bnetwork: '([^']+)'|\b([a-zA-Z]+): '(0x[0-9a-fA-F]{40})'/g);
  let network = '';
  return [...facts].flatMap(([, named, key = '', address = '']) => {
    if (named !== undefined) return ((network = named), []);
    return [
      { name: `${key} ${['token', 'extension', 'forwarder'].includes(key) ? 'on' : 'with'} ${network}`, address: address.toLowerCase() },
    ];
  });
}
const wrongIn = (text: string) =>
  addressesIn(text)
    .filter(({ name, address }) => PUBLIC[name]?.toLowerCase() !== address)
    .map(({ name, address }) => `${name}: ${address} is not what its public page names`);

it('names no other contract than the public pages do, in any file that says where money goes', () => {
  const folder = new URL('./', import.meta.url);
  // The files that hold a network's facts: whichever there are, none has to be listed here.
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => readFileSync(new URL(name, folder), 'utf8'))
    .filter((text) => /\bcoreDepositWallet: '0x/.test(text))
    .map((text) => text.replace(/\s+/g, ' ').replace(BRIDGE_PRACTICE, "network: 'Arbitrum Sepolia'"));
  expect(files.length).toBeGreaterThan(0);
  for (const text of files) {
    expect(wrongIn(text)).toEqual([]);
    // None is written in a way that this can't read.
    expect(addressesIn(text)).toHaveLength(text.match(/0x[0-9a-fA-F]{40}\b/g)?.length ?? 0);
    const keys = ['token', 'extension', 'forwarder', 'coreDepositWallet', 'messageTransmitter', 'tokenMessenger'];
    const seen = new Set(addressesIn(text).map(({ name }) => name.split(' ')[0]));
    expect(keys.filter((key) => !seen.has(key))).toEqual([]);
  }
  // A planted one of each is caught, also a right address in another's place.
  const real = Object.entries(PUBLIC).filter(([name]) => name.endsWith('Arbitrum One'));
  const written = (rows: readonly (readonly [string, string])[]) =>
    rows.map(([name, address]) => `network: 'Arbitrum One', ${name.split(' ')[0]}: '${address.toLowerCase()}',`).join('\n');
  expect(wrongIn(written(real))).toEqual([]);
  for (let i = 0; i < real.length; i += 1)
    for (const other of [`0x${'1'.repeat(40)}`, real[(i + 1) % real.length]?.[1] ?? ''])
      expect(wrongIn(written(real.map(([name, address], at) => [name, at === i ? other : address] as const)))).toHaveLength(1);
});
