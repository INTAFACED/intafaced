import type { ServiceAuthMode, ServiceMailRequest, ServiceSigner } from '@intafaced/contracts';
import { SERVICE_MAIL_PATH, serviceMailAcceptedSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { SupportError } from './support-service.js';

export const SUPPORT_CHAT_EMAIL_UNPROVED = 'support.chat_email_unproved';
const SUPPORT_CHAT_EMAIL_UNAVAILABLE = 'support.chat_email_unavailable';

export interface ChatMailPort {
  send(request: ServiceMailRequest): Promise<{ mailId: string } | null>;
}

export const NO_CHAT_MAIL: ChatMailPort = { send: async () => null };

export function chatMailRequest(input: {
  sessionId: string;
  userId: string;
  now: Date;
  reply?: { id: string; seq: number };
}): ServiceMailRequest {
  const day = new Date(Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), input.now.getUTCDate()));
  return {
    key: input.reply
      ? `support-chat-email:${input.sessionId}:reply:${input.reply.id}`
      : `support-chat-email:${input.sessionId}:${day.toISOString().slice(0, 10)}`,
    userId: input.userId,
    purpose: 'support-chat-email',
    token: input.sessionId,
    detail: input.reply ? `reply ${input.reply.seq}` : 'support chat',
    expiresAt: new Date(day.getTime() + 7 * 86_400_000).toISOString(),
  };
}

const FETCH_MS = 5_000;

export function createIdentityChatMail(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): ChatMailPort {
  const target = `${baseUrl.replace(/\/+$/, '')}${SERVICE_MAIL_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  const unavailable = (why: string) => new SupportError(`The chat could not be mailed: ${why}`, SUPPORT_CHAT_EMAIL_UNAVAILABLE);
  return {
    async send(request) {
      const body = JSON.stringify(request);
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'POST',
          headers: {
            ...sign(body, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
            'content-type': 'application/json',
          },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(FETCH_MS),
        });
      } catch (err) {
        throw unavailable(`identity did not answer (${err instanceof Error ? err.name : 'unknown'})`);
      }
      let answer: unknown;
      try {
        answer = await response.json();
      } catch {
        throw unavailable(`identity answered ${response.status} with no readable body`);
      }
      if (!response.ok) {
        const code = (answer as { code?: unknown } | null)?.code;
        if (code === 'identity.mail_unwired') return null;
        if (code === 'identity.email_unproved' || code === 'identity.account_not_active')
          throw new SupportError('Your account has no confirmed email address, so this chat cannot be mailed', SUPPORT_CHAT_EMAIL_UNPROVED);
        throw unavailable(`identity refused (${response.status}${typeof code === 'string' ? ` ${code}` : ''})`);
      }
      const parsed = serviceMailAcceptedSchema.safeParse(answer);
      if (!parsed.success) throw unavailable('identity answered without a mail id');
      return { mailId: parsed.data.mailId };
    },
  };
}
