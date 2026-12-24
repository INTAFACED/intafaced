import { AuthError, type Principal } from '@intafaced/auth';
import type { FastifyReply } from 'fastify';
import { readEdgeAuthority, type EdgeAuthorityOptions } from './live-authority.js';
import { userCopy } from './user-copy.js';

const AUTHORITY_UNAVAILABLE = 'edge.authority_unavailable';

export class AuthorityUnavailableError extends Error {
  readonly code = AUTHORITY_UNAVAILABLE;
  constructor() {
    super(userCopy(AUTHORITY_UNAVAILABLE));
    this.name = 'AuthorityUnavailableError';
  }
}

export function sendAuthorityUnavailable(reply: FastifyReply): FastifyReply {
  return reply
    .code(503)
    .header('retry-after', '1')
    .send({ error: userCopy(AUTHORITY_UNAVAILABLE), code: AUTHORITY_UNAVAILABLE });
}

export function sessionLiveCheck(options: EdgeAuthorityOptions): (principal: Principal) => Promise<void> {
  return async (principal) => {
    const read = principal.kid || principal.sub_account ? null : await readEdgeAuthority(principal, options);
    if (read?.status === 'unavailable') throw new AuthorityUnavailableError();
    if (read?.status !== 'eligible') throw new AuthError('Operator session is not live', 'token.invalid');
  };
}
