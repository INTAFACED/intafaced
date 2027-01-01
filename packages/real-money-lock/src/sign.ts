import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseAmount } from '@intafaced/money-math';
import { recoverMessageAddress, stringToHex } from 'viem';
import { parseRelease, REAL_MONEY_PURPOSES, releaseText } from './release.js';
import { parseSignedRelease, type SignedRelease } from './signed.js';
import { walletPage } from './wallet-page.js';

/**
 * A founder signs the release, each with their own wallet and each once. The first one writes it, the second signs the same file:
 *
 *   node packages/real-money-lock/dist/sign.js --file release.json --founder 0x… --commit … --accounts 0x…,0x… --allows trade \
 *     --largest 50 --day 100 --ends 2027-02-01T12:00:00Z
 *   node packages/real-money-lock/dist/sign.js --file release.json --founder 0x…
 *
 * The page shows every word before the wallet opens. The file holds no secret: the text and two signatures. It opens nothing by itself.
 */
export async function signRelease(
  given: ReadonlyMap<string, string>,
  deps: {
    readonly say: (line: string) => void;
    readonly wallet: (founder: string) => Promise<{ readonly sign: (text: string) => Promise<string>; readonly close: () => void }>;
  },
): Promise<SignedRelease> {
  const needed = (name: string): string => {
    const value = given.get(`--${name}`)?.trim() ?? '';
    if (value === '') throw new Error(`--${name} is missing`);
    return value;
  };
  const [file, founder] = [needed('file'), needed('founder').toLowerCase()];
  const writes = ['commit', 'accounts', 'allows', 'largest', 'day', 'ends'].some((name) => given.has(`--${name}`));
  let held: SignedRelease;
  if (existsSync(file)) {
    if (writes) throw new Error(`${file} is there already: sign that one without naming anything new, or write another file`);
    held = parseSignedRelease(readFileSync(file, 'utf8'));
  } else {
    const allowed = needed('allows')
      .split(',')
      .map((one) => one.trim());
    const text = releaseText({
      commit: needed('commit'),
      network: 'mainnet',
      allows: REAL_MONEY_PURPOSES.filter((purpose) => allowed.includes(purpose)),
      accounts: needed('accounts')
        .split(',')
        .map((one) => one.trim().toLowerCase()),
      largest: parseAmount(needed('largest')),
      largestPerDay: parseAmount(needed('day')),
      endsAt: new Date(needed('ends')),
    });
    held = { text, signatures: [] };
  }
  parseRelease(held.text);
  const signers = await Promise.all(held.signatures.map((signature) => signerOf(held.text, signature)));
  if (signers.includes(founder)) throw new Error('this founder signed it already: the other one has to');
  if (signers.length >= 2) throw new Error('both have signed it already');
  deps.say(held.text);
  const wallet = await deps.wallet(founder);
  const signature = await wallet.sign(held.text).finally(() => wallet.close());
  if ((await signerOf(held.text, signature)) !== founder) throw new Error(`that signature is not ${founder}'s, and nothing was kept`);
  const signed: SignedRelease = { text: held.text, signatures: [...held.signatures, signature] };
  // Written whole and then put in its place, so nobody ever reads half of it.
  writeFileSync(`${file}.new`, `${JSON.stringify(signed, null, 2)}\n`);
  renameSync(`${file}.new`, file);
  deps.say(
    signed.signatures.length === 2 ? `both have signed: ${file}` : `signed once: ${file}. Now the other founder signs the same file`,
  );
  return signed;
}

const signerOf = async (text: string, signature: string): Promise<string> =>
  (await recoverMessageAddress({ message: text, signature: `0x${signature.trim().slice(2)}` })).toLowerCase();

if (process.argv[1]?.endsWith('/real-money-lock/dist/sign.js')) {
  const say = (line: string) => void process.stdout.write(`${line}\n`);
  const given = new Map<string, string>();
  for (let i = 2; i < process.argv.length; i += 2) given.set(process.argv[i] ?? '', process.argv[i + 1] ?? '');
  const wallet = async (founder: string) => {
    const page = await walletPage({ owner: founder, port: 4611, say });
    const sign = (text: string) =>
      page.ask({
        words: 'Read every line. With two signatures this lets real money move.',
        more: text,
        chainId: null,
        method: 'personal_sign',
        params: [stringToHex(text), founder],
      });
    return { sign, close: page.close };
  };
  await signRelease(given, { say, wallet }).catch((error: unknown) => {
    say(`stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
