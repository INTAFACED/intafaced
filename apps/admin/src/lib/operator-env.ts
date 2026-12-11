import 'server-only';
import { baseEnvSchema, loadEnv, type Drop } from '@intafaced/config';

export interface OperatorEnv {
  readonly drop: Drop;
  readonly appEnv: string;
  readonly flagEnv: Record<string, string>;
}

export function readOperatorEnv(): OperatorEnv {
  const base = loadEnv(baseEnvSchema, { ...process.env, SERVICE_NAME: 'apps-admin' });

  const flagEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('INTAFACED_FLAG_') && value !== undefined) flagEnv[key] = value;
  }

  return { drop: base.LAUNCH_DROP, appEnv: base.APP_ENV, flagEnv };
}
