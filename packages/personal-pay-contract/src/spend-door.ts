import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import type { z } from 'zod';
import { SPEND_OFF, SPEND_OFFER, SPEND_REFUND, SPEND_REFUND_SIGNED, SPEND_SAID, SPEND_SEEN, SPEND_TOLD } from './spends.js';

/** The service said no, by name. Nothing was done by this call. */
export class SpendNo extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SpendNo';
  }
}
/** Nobody answered, so nobody knows what this call did. The same call again changes nothing and says it. */
export class SpendUnanswered extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SpendUnanswered';
  }
}
type HttpRecord = Parameters<typeof callHttpRecord>[0];
const codeOf = (body: string): string | null => {
  try {
    const said: unknown = JSON.parse(body);
    return typeof said === 'object' && said !== null && 'code' in said && typeof said.code === 'string' ? said.code : null;
  } catch {
    return null;
  }
};

/** How a service of ours lets somebody pay a partner from their own wallet. What it may do with each answer stands in `spends.ts`. */
export function spendDoor(at: {
  readonly url: string;
  readonly service: ServiceName;
  readonly secret: string;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
}) {
  const sign = serviceCallSigner({ service: at.service, audience: 'svc-personal-pay', legacySecret: at.secret, s2s: at.s2s });
  const ask =
    <R extends HttpRecord>(record: R) =>
    async (input: z.input<R['input']>): Promise<z.output<R['output']>> => {
      record.input.parse(input);
      try {
        return await callHttpRecord(record, {
          baseUrl: at.url,
          input,
          sign,
          errorOf: (path, status, body) => {
            const code = codeOf(body);
            return code !== null && record.refusals[code] !== undefined
              ? new SpendNo(code)
              : new SpendUnanswered(`${path} answered ${status} ${code ?? ''}`);
          },
          fetcher: (to, init) => fetch(to, { ...init, signal: AbortSignal.timeout(15_000) }),
        });
      } catch (err) {
        if (err instanceof SpendNo || err instanceof SpendUnanswered) throw err;
        throw new SpendUnanswered('it could not be asked', { cause: err });
      }
    };
  return {
    offer: ask(SPEND_OFFER),
    seen: ask(SPEND_SEEN),
    off: ask(SPEND_OFF),
    said: ask(SPEND_SAID),
    told: ask(SPEND_TOLD),
    refund: ask(SPEND_REFUND),
    refundSigned: ask(SPEND_REFUND_SIGNED),
  };
}
export type SpendDoor = ReturnType<typeof spendDoor>;
