import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/** A code is as good as cash, so the database holds it closed. The pass's id is part of the lock: a box opens only for its own pass. */
export class Box {
  private readonly key: Buffer;
  constructor(secret: string) {
    this.key = createHmac('sha256', secret).update('intafaced pass codes 1').digest();
  }
  close(id: string, code: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(id));
    const inside = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), inside]).toString('base64');
  }
  open(id: string, box: string): string {
    const all = Buffer.from(box, 'base64');
    // Without the length Node takes a tag of four bytes as well, and that one can be guessed.
    if (all.length < 28) throw new Error('too short to be a closed box');
    const open = createDecipheriv('aes-256-gcm', this.key, all.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(id))
      .setAuthTag(all.subarray(12, 28));
    return Buffer.concat([open.update(all.subarray(28)), open.final()]).toString('utf8');
  }
}
