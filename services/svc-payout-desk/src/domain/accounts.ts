import type { IncomingHttpHeaders } from 'node:http';
import { createEdgeContext, EDGE_PRINCIPAL_HEADER, type EdgeContextOptions } from '@intafaced/contracts/edge';
import { Refusal } from '../errors.js';
import { sha256 } from '../ids.js';
import type { Db } from '../store/db.js';

/** Who is signed in at INTAFACED, as their front door has signed it. */
export interface Account {
  readonly id: string;
  /** Of the words that are signed, not of the signature: the same signature can be written in more than one way. */
  readonly hash: string;
  readonly endsAt: Date;
}
export type AccountOf = (headers: IncomingHttpHeaders) => Account | null;

/** Checked by the same function as in INTAFACED's own services. Only its public key counts, which can check a statement and not make one. */
export function accountReader(trust: Pick<EdgeContextOptions, 'edgePublicKey' | 'principalLimits'>, serviceName: string): AccountOf {
  const read = createEdgeContext({ ...trust, serviceName });
  return (headers) => {
    const { principal, region } = read({ headers });
    // The key of a program and a part of an account are not the person.
    if (principal === null || principal.kid !== undefined || principal.sub_account !== undefined) return null;
    return {
      id: principal.userId.toLowerCase(),
      hash: sha256(`${String(headers[EDGE_PRINCIPAL_HEADER])}\n${region}`),
      endsAt: principal.expiresAt,
    };
  };
}

/** The account a new desk belongs to. Uses the statement up, in the transaction that makes the desk. */
export async function useAccount(tx: Db, account: Account | null): Promise<string> {
  const no = () => new Refusal('payout_desk.account_needed', 'Open your desk from inside INTAFACED.');
  if (account === null) throw no();
  await tx`DELETE FROM used_statements WHERE ends_at < now() - interval '1 hour'`;
  const [once] = await tx`
    INSERT INTO used_statements (hash, ends_at) VALUES (${account.hash}, ${account.endsAt}) ON CONFLICT DO NOTHING RETURNING hash`;
  if (!once) throw no();
  return account.id;
}
