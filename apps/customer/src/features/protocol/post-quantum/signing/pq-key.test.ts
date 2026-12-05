import { expect, it } from 'vitest';
import { publicKeyFrom } from './pq-key';

it('derives the same key from the same passkey secret for good, and another from another', async () => {
  const key = await publicKeyFrom(new Uint8Array(32).fill(7));
  expect(key).toBe('0x248c443198ce1ed5c6b03bcc67fa047dc2d6aa5a4b75ca5f08970c391b0dfe03');
  expect(await publicKeyFrom(new Uint8Array(32).fill(8))).not.toBe(key);
}, 60_000);
