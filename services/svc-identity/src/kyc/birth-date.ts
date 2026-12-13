import { decryptDocument, encryptDocument } from './document-crypto.js';

export function sealBirthDate(key: Buffer, dateOfBirth: string): { ciphertext: Buffer; nonce: Buffer } {
  return encryptDocument(key, Buffer.from(JSON.stringify({ dateOfBirth }), 'utf8'));
}

export function openBirthDate(key: Buffer, sealed: { ciphertext: Buffer; nonce: Buffer }): string {
  const value = JSON.parse(decryptDocument(key, sealed.ciphertext, sealed.nonce).toString('utf8')) as { dateOfBirth?: unknown };
  if (typeof value.dateOfBirth !== 'string') throw new Error('sealed date of birth is unreadable');
  return value.dateOfBirth;
}
