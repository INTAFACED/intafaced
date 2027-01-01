/**
 * Dollars that leave the TEST partner under a name arrive once, whatever crashes in between. The TEST chain itself remembers the name: it is the number of
 * the payment's signature, and the dollar takes each number a single time. So a chain that was put back to a moment before the payment gets it again,
 * and one that has it doesn't, also when nobody here remembers sending it.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/**
 * Who signed these payments until each stack got a key of its own. Its key stands in the public code, so anybody could sign under a name with it:
 * the very same payment counts as paid, and any other one says nothing about this name. Whether a name was asked for with other terms is judged by what
 * this stack's own key signed, and by the list below.
 */
const BEFORE = '0x699e17fc9f24efae71fcf4d011fc0a67f79c95e5';
const MINTS = '0x0000000000000000000000000000000000ba1d01';
const ALWAYS = 'f'.repeat(64),
  NEVER = '0'.repeat(64);
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

export class OtherTerms extends Error {}

const signers = new Map();
/** `key` is this stack's own, made with its state: whoever has it could use a payment's name up for something else. It pays nobody by itself. */
const houseOf = (key) => {
  if (!/^[0-9a-f]{64}$/.test(key ?? '')) throw new Error('this stack has no key for payments that are made once');
  if (!signers.has(key)) signers.set(key, signerOf(`0x${key}`));
  return signers.get(key);
};
const signerOf = async (privateKey) => {
  const need = createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url));
  const [{ keccak256 }, { sign, privateKeyToAccount }] = await Promise.all([
    import(pathToFileURL(need.resolve('viem')).href),
    import(pathToFileURL(need.resolve('viem/accounts')).href),
  ]);
  return {
    address: privateKeyToAccount(privateKey).address.toLowerCase(),
    hash: keccak256,
    named: (words) => keccak256(`0x${Buffer.from(words).toString('hex')}`),
    sign: (hash) => sign({ hash, privateKey, to: 'hex' }),
  };
};

export const numberOf = (key) => createHash('sha256').update(`INTAFACED TEST partner pays:${key}`).digest('hex');

const isUsed = async ({ ask, token, by, key }) =>
  BigInt(await ask('eth_call', [{ to: token.address, data: `0xe94a0102${word(by)}${numberOf(key)}` }, 'latest'])) !== 0n;
/** Whether the chain, as it stands now, has this stack's payment of that name. */
export const hasPaid = async ({ ask, token, key, house }) => isUsed({ ask, token, by: (await houseOf(house)).address, key });

/**
 * The names of all payments, kept beside the chain's copy. The copy is up to two minutes old, so a chain that died and was put back can have forgotten
 * some: `again` pays those and no others. Written down before the payment is made.
 */
export function paidList(file) {
  const all = new Map();
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8'),
      whole = text.slice(0, text.lastIndexOf('\n') + 1);
    // Cut off in the middle of a line: that payment was never made, because its line comes first.
    if (whole !== text) fs.truncateSync(file, Buffer.byteLength(whole));
    for (const line of whole.split('\n').filter(Boolean)) {
      const one = JSON.parse(line);
      all.set(one.key, one);
    }
  }
  return {
    /** Throws where this name stands for another payment. */
    put({ key, to, asset, amount }) {
      const one = { key, to: to.toLowerCase(), asset, amount },
        known = all.get(key);
      if (known && ['to', 'asset', 'amount'].some((of) => known[of] !== one[of]))
        throw new OtherTerms('this key was sent with other terms');
      if (known) return;
      const fd = fs.openSync(file, 'a', 0o600);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(one)}\n`);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      all.set(key, one);
    },
    async again({ has, pay: send }) {
      const said = { asked: all.size, again: 0, failed: 0 };
      for (const one of all.values())
        try {
          if (await has(one)) continue;
          await send(one);
          // One that this stack's own key didn't pay was there all the time, paid with the key before it.
          if (await has(one)) said.again += 1;
        } catch {
          said.failed += 1;
        }
      return said;
    },
  };
}

/** One after the other: two payments of the same sum in one moment are the same transaction to the chain, and it refuses the second. */
let line = Promise.resolve();
/** `ask` calls the chain, `mined` sends and waits for the block. Gives the payment's hash, of this call or of the one that made it before. */
export function sendOnce(payment) {
  const mine = line.then(() => pay(payment));
  line = mine.catch(() => {});
  return mine;
}
async function pay({ ask, mined, token, to, units, key, house, old = BEFORE }) {
  const { address: from, hash, named, sign } = await houseOf(house);
  const at = token.address,
    number = numberOf(key),
    read = (data) => ask('eth_call', [{ to: at, data }, 'latest']);
  const madeBefore = async (by) => {
    if (!(await isUsed({ ask, token, by, key }))) return null;
    const [said] = await ask('eth_getLogs', [
      {
        address: at,
        fromBlock: '0x0',
        toBlock: 'latest',
        topics: [named('AuthorizationUsed(address,bytes32)'), `0x${word(by)}`, `0x${number}`],
      },
    ]);
    if (!said) throw new Error('it was paid, and the chain no longer knows in which transaction');
    const { logs } = await ask('eth_getTransactionReceipt', [said.transactionHash]);
    const same = logs.some(
      (one) =>
        one.topics[0] === named('Transfer(address,address,uint256)') &&
        one.topics[1] === `0x${word(by)}` &&
        one.topics[2] === `0x${word(to)}` &&
        BigInt(one.data) === units,
    );
    return same ? said.transactionHash : false;
  };
  const own = await madeBefore(from);
  if (own === false) throw new OtherTerms('this key was sent with other terms');
  if (own) return own;
  const byOld = await madeBefore(old);
  if (byOld) return byOld;
  const amount = word(units.toString(16)),
    terms = `${word(from)}${word(to)}${amount}${NEVER}${ALWAYS}${number}`;
  const TYPE = named(
    'TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)',
  );
  const domain = await read('0x3644e515');
  const signature = await sign(hash(`0x1901${word(domain)}${word(hash(`${TYPE}${terms}`))}`));
  await ask('anvil_impersonateAccount', [MINTS]);
  await ask('anvil_setBalance', [MINTS, '0x56bc75e2d63100000']);
  // Should it end between the two, these dollars stay with the signer, where nobody counts them.
  await mined({ from: MINTS, to: at, data: `0x40c10f19${word(from)}${amount}`, value: '0x0' });
  return mined({
    from: MINTS,
    to: at,
    data: `0xcf092995${terms}${word('e0')}${word('41')}${signature.slice(2).padEnd(192, '0')}`,
    value: '0x0',
  });
}
