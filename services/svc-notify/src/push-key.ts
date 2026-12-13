const PUSH_KEY_UNSET = 'notify.push_key_unset' as const;

const KEY_SHAPE = /^[A-Za-z0-9_-]{16,256}$/;

export type PushKeyPolicy = { publicKey: string; unsetCode: null } | { publicKey: null; unsetCode: typeof PUSH_KEY_UNSET };

export function pushKeyPolicy(env: Record<string, string | undefined>): PushKeyPolicy {
  const key = env.NOTIFY_PUSH_PUBLIC_KEY?.trim();
  const testStandIn = Boolean(env.NOTIFY_PUSH_TEST_OUTBOX?.trim()) && (env.APP_ENV === 'dev' || env.APP_ENV === 'test');
  const gateway = Boolean(env.NOTIFY_PUSH_GATEWAY_URL?.trim() && env.NOTIFY_PUSH_GATEWAY_TOKEN?.trim()) || testStandIn;
  if (!key || !gateway || !KEY_SHAPE.test(key)) return { publicKey: null, unsetCode: PUSH_KEY_UNSET };
  return { publicKey: key, unsetCode: null };
}
