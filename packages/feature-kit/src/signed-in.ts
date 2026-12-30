import type { IncomingHttpHeaders } from 'node:http';
import { createEdgeContext, type EdgeContextOptions } from '@intafaced/contracts/edge';
import { Refusal } from './serve.js';

/** Who is signed in at INTAFACED, as the front door has signed it. */
export interface SignedIn {
  readonly id: string;
  readonly endsAt: Date;
}
export type SignedInOf = (headers: IncomingHttpHeaders) => SignedIn | null;

/**
 * Reads who is signed in, with the same function as every service behind the front door. Only the door's public key counts, which can check a
 * statement and not make one. Without that key there is no reader, so a service that needs one doesn't start.
 *
 * It says WHO asks. It doesn't say that a wallet is theirs, and it never stands for the signature that moves money.
 */
export function signedInReader(trust: Pick<EdgeContextOptions, 'edgePublicKey' | 'principalLimits'>, serviceName: string): SignedInOf {
  if (trust.edgePublicKey === undefined)
    throw new Error(`${serviceName}: EDGE_PRINCIPAL_PUBLIC_KEY is not set, so nobody could be told from anybody else`);
  const read = createEdgeContext({ ...trust, serviceName });
  return (headers) => {
    const { principal } = read({ headers });
    // The key of a program and a part of an account are not the person.
    if (principal === null || principal.kid !== undefined || principal.sub_account !== undefined) return null;
    return { id: principal.userId.toLowerCase(), endsAt: principal.expiresAt };
  };
}

/** Whoever is signed in, or a refusal named `<name>.sign_in`, which the record of the call has to name as UNAUTHORIZED. */
export function person(signedIn: SignedInOf, name: string, headers: IncomingHttpHeaders): SignedIn {
  const who = signedIn(headers);
  if (who === null) throw new Refusal(`${name}.sign_in`, 'Please sign in first.');
  return who;
}
