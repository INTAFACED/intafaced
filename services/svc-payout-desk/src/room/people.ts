import type { IncomingHttpHeaders } from 'node:http';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { fieldOf, lowerHex, messageOf, person, signedInReader } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { z } from 'zod';
import type { Log } from '../app.js';
import { Refusal } from '../errors.js';

/** Whoever is signed in, with what the front door said about them. It lasts a minute, and only for asking who they are. */
export interface Who {
  readonly id: string;
  readonly said: Readonly<Record<string, string>>;
}
export type WhoOf = (headers: IncomingHttpHeaders) => Who;

const REGION_HEADER = 'x-intafaced-region';
const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

export function whoReader(trust: Parameters<typeof signedInReader>[0], serviceName: string): WhoOf {
  const signedIn = signedInReader(trust, serviceName);
  return (headers) => {
    const { id } = person(signedIn, 'payout_desk', headers);
    const said = Object.fromEntries(
      [EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, REGION_HEADER].flatMap((name) => {
        const value = one(headers[name]);
        return value === '' ? [] : [[name, value]];
      }),
    );
    return { id, said };
  };
}

/** A name as one text: `@Sam` and `sam` are the same person. */
export const nameOf = (typed: string): string => typed.trim().replace(/^@/, '').toLowerCase();

export interface Me {
  readonly id: string;
  /** In small letters. */
  readonly handle: string;
  /** The wallet that the app gave them. Null: they have none yet. */
  readonly wallet: Address | null;
}

/** Who somebody is, asked in their own name: what they are called, and which wallet is theirs. Nobody else is ever looked up here. */
export class People {
  constructor(private readonly at: { readonly identityUrl: string; readonly protocolUrl: string; readonly log: Log }) {}

  private async ask<T>(base: string, record: { readonly path: string; readonly output: z.ZodType<T> }, who: Who): Promise<T> {
    const answer = await fetch(`${base.replace(/\/$/, '')}/trpc/${record.path}`, {
      headers: who.said,
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (!answer.ok) throw new Error(`${record.path} answered ${answer.status}`);
    return record.output.parse(fieldOf(fieldOf(await answer.json(), 'result'), 'data'));
  }
  async me(who: Who): Promise<Me> {
    try {
      const [me, status] = await Promise.all([
        this.ask(this.at.identityUrl, IDENTITY_ME, who),
        this.ask(this.at.protocolUrl, PROTOCOL_EMBEDDED_WALLET_STATUS, who),
      ]);
      if (me.userId.toLowerCase() !== who.id) throw new Error('svc-identity answered about somebody else');
      return { id: who.id, handle: nameOf(me.handle), wallet: status.wallet === null ? null : lowerHex(status.wallet.address) };
    } catch (err) {
      this.at.log.warn({ err: messageOf(err).slice(0, 300) }, 'nobody could say who is signed in');
      throw new Refusal('payout_desk.people_unavailable', 'We can’t look up your account right now. Try again in a moment.');
    }
  }
  /** With the wallet, for whatever it has to sign later. */
  async withWallet(who: Who): Promise<Me & { readonly wallet: Address }> {
    const { wallet, ...me } = await this.me(who);
    if (wallet === null) throw new Refusal('payout_desk.no_wallet', 'Set up your wallet first. Payouts leave from it.');
    return { ...me, wallet };
  }
}
