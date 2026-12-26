import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FileFormat, Verification } from '@intafaced/trader-record-contract';
import { NOT_SIGNED } from './summary.js';

export interface Signer {
  readonly keyId: string;
  readonly label: string;
  /** A made-up key for trying things out. */
  readonly test: boolean;
  readonly publicKeyPem: string;
  readonly privateKey: KeyObject;
}

/** What it takes to check a file. */
export type KnownKey = Omit<Signer, 'privateKey'>;

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Errors name the variable and what is wrong, never what is in the file. */
export function readSigner(path: string): Signer {
  let file: { label?: unknown; test?: unknown; privateKeyPem?: unknown };
  try {
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('trader_record.signing_key_unreadable: the file named by TRADER_RECORD_SIGNING_KEY_FILE is missing or not JSON');
  }
  // The name in it is the one the file gives for who signs.
  const label = typeof file.label === 'string' ? file.label.trim() : '';
  if (!/^[\x20-\x7e]{1,60}$/.test(label) || typeof file.test !== 'boolean' || typeof file.privateKeyPem !== 'string')
    throw new Error(
      'trader_record.signing_key_incomplete: the key file needs "label" (who signs, up to 60 plain letters), "test" (true or false) and "privateKeyPem"',
    );
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(file.privateKeyPem);
  } catch {
    throw new Error('trader_record.signing_key_invalid: "privateKeyPem" is not a private key');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('trader_record.signing_key_invalid: the key is not Ed25519');
  const publicKey = createPublicKey(privateKey);
  const id = sha256(publicKey.export({ type: 'spki', format: 'der' })).slice(0, 16);
  return {
    keyId: file.test ? `TEST-${id}` : id,
    label,
    test: file.test,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey,
  };
}

/**
 * The signature is the last line of the file and covers every byte before that line. In a CSV it is a comment row, in a PDF a comment
 * after the end mark, which readers skip. Hex, because it has one spelling only.
 */
const MARK: Record<FileFormat, string> = { csv: '# signature: ', pdf: '%signature: ' };
const LAST_LINE = /^((?:# |%)signature: )ed25519 (TEST-[0-9a-f]{16}|[0-9a-f]{16}) ([0-9a-f]{128})\n$/;

export function seal(body: Buffer, format: FileFormat, signer: Signer): Buffer {
  if (body.at(-1) !== 0x0a) throw new Error('a file to be signed has to end with a line end');
  const signature = sign(null, body, signer.privateKey).toString('hex');
  return Buffer.concat([body, Buffer.from(`${MARK[format]}ed25519 ${signer.keyId} ${signature}\n`, 'latin1')]);
}

/** By the first line of our CSV and the title of our PDF. Anybody can write that, so it is only what it looks like. */
const isOverview = (file: Buffer): boolean =>
  file.subarray(0, 100).toString('utf8').replace(/^"/, '').startsWith(`# ${NOT_SIGNED}. Overview of a trader's figures`) ||
  (file.subarray(0, 5).toString('latin1') === '%PDF-' && file.includes(`/Title (${NOT_SIGNED}) /Producer (INTAFACED trader record)`));

export function checkFile(file: Buffer, signers: readonly KnownKey[]): Verification {
  const no = (code: Verification['code'], says: string, keyId: string | null = null): Verification => ({
    genuine: false,
    code,
    keyId,
    test: false,
    says,
  });
  const start = file.lastIndexOf(0x0a, file.length - 2) + 1;
  const line = LAST_LINE.exec(file.subarray(start).toString('latin1'));
  const mark = MARK[file.subarray(0, 5).toString('latin1') === '%PDF-' ? 'pdf' : 'csv'];
  if (start === 0 || line === null || line[1] !== mark)
    return isOverview(file)
      ? no(
          'no_signature',
          'This looks like our overview. An overview is never signed, so nothing shows who made it or whether it was changed.',
        )
      : no(
          'no_signature',
          'This file does not end with our signature. It is not ours, or it was changed or saved again by another program.',
        );
  const [, , keyId = '', signature = ''] = line;
  const signer = signers.find((s) => s.keyId === keyId);
  if (signer === undefined) return no('unknown_key', `The file names the key ${keyId}, which is not one of ours.`, keyId);
  if (!verify(null, file.subarray(0, start), createPublicKey(signer.publicKeyPem), Buffer.from(signature, 'hex')))
    return no('changed', 'The file was changed after we signed it.', keyId);
  return {
    genuine: true,
    code: 'genuine',
    keyId,
    test: signer.test,
    says: signer.test
      ? `Unchanged since it was signed for ${signer.label}, but only with a TEST KEY. That proves nothing yet: anybody could have made it.`
      : `This file is from ${signer.label} and nobody has changed it. It shows what Hyperliquid's public records said when we read them.`,
  };
}
