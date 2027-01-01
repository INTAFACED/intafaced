// What two watches tell each other, over the public address of each: locked with a key that only these two machines have.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const FRESH_MS = 60_000;
const keyOf = (key) => createHmac('sha256', key).update('intafaced watch').digest();

export function lock(key, said, now = Date.now()) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(key), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify({ ...said, at: now })), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
}
/** Null: not from the other watch, or heard before. */
export function open(key, text, now = Date.now()) {
  try {
    const bytes = Buffer.from(text, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', keyOf(key), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const said = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
    return Math.abs(now - said.at) < FRESH_MS ? said : null;
  } catch {
    return null;
  }
}

/** Who got a ring may answer it, without signing in: sign-in may be what is down. */
export const ticket = (key, id, person) => createHmac('sha256', key).update(`answer\0${id}\0${person}`).digest('base64url').slice(0, 32);
export const holds = (key, id, person, given) => {
  const [want, got] = [Buffer.from(ticket(key, id, person)), Buffer.from(String(given))];
  return want.length === got.length && timingSafeEqual(want, got);
};
