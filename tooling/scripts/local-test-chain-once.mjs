/**
 * Dollars that leave the TEST partner under a name arrive once, whatever crashes in between. The TEST chain itself remembers the name: it is the number of
 * the payment's signature, and the dollar takes each number a single time. So a chain that was put back to a moment before the payment gets it again,
 * and one that has it doesn't, also when nobody here remembers sending it.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** Who signs here owns nothing anywhere: this key stands in the public code, and its dollars exist for the moment of one payment on a TEST chain. */
const HOUSE_KEY = `0x${createHash('sha256').update('INTAFACED TEST partner: pays once').digest('hex')}`;
const MINTS = '0x0000000000000000000000000000000000ba1d01';
const AUTHORIZED = '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5',
  TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
  TRANSFER_TYPE = '7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267',
  ALWAYS = 'f'.repeat(64),
  NEVER = '0'.repeat(64);
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

export class OtherTerms extends Error {}

let signer = null;
const house = () =>
  (signer ??= (async () => {
    const need = createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url));
    const [{ keccak256 }, { sign, privateKeyToAccount }] = await Promise.all([
      import(pathToFileURL(need.resolve('viem')).href),
      import(pathToFileURL(need.resolve('viem/accounts')).href),
    ]);
    return {
      address: privateKeyToAccount(HOUSE_KEY).address.toLowerCase(),
      hash: keccak256,
      sign: (hash) => sign({ hash, privateKey: HOUSE_KEY, to: 'hex' }),
    };
  })());

export const numberOf = (key) => createHash('sha256').update(`INTAFACED TEST partner pays:${key}`).digest('hex');

/** One after the other: two payments of the same sum in one moment are the same transaction to the chain, and it refuses the second. */
let line = Promise.resolve();
/** `ask` calls the chain, `mined` sends and waits for the block. Gives the payment's hash, of this call or of the one that made it before. */
export function sendOnce(payment) {
  const mine = line.then(() => pay(payment));
  line = mine.catch(() => {});
  return mine;
}
async function pay({ ask, mined, token, to, units, key }) {
  const { address: from, hash, sign } = await house();
  const at = token.address,
    number = numberOf(key),
    read = (data) => ask('eth_call', [{ to: at, data }, 'latest']);
  const madeBefore = async () => {
    if (BigInt(await read(`0xe94a0102${word(from)}${number}`)) === 0n) return null;
    const [said] = await ask('eth_getLogs', [
      { address: at, fromBlock: '0x0', toBlock: 'latest', topics: [AUTHORIZED, `0x${word(from)}`, `0x${number}`] },
    ]);
    if (!said) throw new Error('it was paid, and the chain no longer knows in which transaction');
    const { logs } = await ask('eth_getTransactionReceipt', [said.transactionHash]);
    const same = logs.some(
      (one) =>
        one.topics[0] === TRANSFER &&
        one.topics[1] === `0x${word(from)}` &&
        one.topics[2] === `0x${word(to)}` &&
        BigInt(one.data) === units,
    );
    if (!same) throw new OtherTerms('this key was sent with other terms');
    return said.transactionHash;
  };
  const before = await madeBefore();
  if (before) return before;
  const amount = word(units.toString(16)),
    terms = `${word(from)}${word(to)}${amount}${NEVER}${ALWAYS}${number}`;
  const domain = await read('0x3644e515');
  const signature = await sign(hash(`0x1901${word(domain)}${word(hash(`0x${TRANSFER_TYPE}${terms}`))}`));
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
