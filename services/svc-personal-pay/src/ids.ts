import { createHash, randomBytes } from 'node:crypto';

export { idFrom, nonceOf, ownId } from '@intafaced/personal-pay-vault';
/** What a call asked for. The same id with something else in it is refused. */
export const hashOf = (what: unknown): string => createHash('sha256').update(JSON.stringify(what)).digest('hex');
export const newCode = (): string => randomBytes(18).toString('base64url');
