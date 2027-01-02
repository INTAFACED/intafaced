import type { ActionApproval, ActionApprovalConsumeInput, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createIdentityApprovalClient } from '@intafaced/contracts/action-approval-client';
import type { NoticeApprovalConsumer } from './board.js';

type S2sKey = { signer: ServiceSigner; mode: ServiceAuthMode };

export function noticeApprovalConsumerFromEnv(
  env: { INTERNAL_SERVICE_SECRET?: string | undefined },
  s2s: S2sKey | undefined,
): NoticeApprovalConsumer | null {
  const url = process.env.IDENTITY_URL?.trim() ?? '';
  const secret = env.INTERNAL_SERVICE_SECRET?.trim() ?? '';
  if (!url || secret.length < 32) return null;
  try {
    void new URL(url);
  } catch {
    return null;
  }
  return createNoticeApprovalClient(url, secret, s2s);
}

function createNoticeApprovalClient(baseUrl: string, internalSecret: string, s2s: S2sKey | undefined): NoticeApprovalConsumer {
  const client = createIdentityApprovalClient({
    service: 'svc-notify',
    baseUrl,
    internalSecret,
    fail: (message) => new Error(message),
    s2s,
  });
  return {
    consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
      return client.consume(input);
    },
  };
}
