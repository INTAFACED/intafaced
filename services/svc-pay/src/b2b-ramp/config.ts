import { isExplicitDevOrTest } from '@intafaced/config';
import { B2bRampBootError } from './errors.js';

export const B2B_RAMP_FLAG = 'pay.b2b_ramp' as const;
export const B2B_RAMP_MODE_ENV = 'PAY_B2B_RAMP';
export const B2B_RAMP_LICENCE_ENV = 'PAY_B2B_RAMP_LICENCE_ATTESTATION';

export const B2B_RAMP_DEFERRED = ['intake', 'batches', 'executions', 'events'] as const;

export type B2bRampMode = 'off' | 'on';

export interface B2bRampConfig {
  readonly flag: typeof B2B_RAMP_FLAG;
  readonly mode: B2bRampMode;
  readonly licenceAttestation: 'present' | 'absent';
  readonly reconciliationSocket: 'wired';
  readonly deferred: typeof B2B_RAMP_DEFERRED;
}

export type B2bRampEnv = Record<string, string | undefined>;

export function loadB2bRampConfig(env: B2bRampEnv): B2bRampConfig {
  const raw = env[B2B_RAMP_MODE_ENV];
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  let mode: B2bRampMode;
  if (raw === undefined || trimmed === '') mode = 'off';
  else if (trimmed === 'off' || trimmed === 'on') mode = trimmed;
  else throw new B2bRampBootError(`PAY_B2B_RAMP must be "off" or "on", got ${JSON.stringify(trimmed)}`);

  const attestationRaw = env[B2B_RAMP_LICENCE_ENV];
  const attestation = typeof attestationRaw === 'string' ? attestationRaw.trim() : '';
  const present = attestation.length > 0;

  if (mode === 'on' && !isExplicitDevOrTest(env.APP_ENV) && !present) {
    const named = typeof env.APP_ENV === 'string' && env.APP_ENV.trim() !== '' ? env.APP_ENV.trim() : '(unset)';
    throw new B2bRampBootError(
      `pay.b2b_ramp cannot be enabled when APP_ENV=${named}: PAY_B2B_RAMP_LICENCE_ATTESTATION is unset. Refusing to boot.`,
    );
  }

  return {
    flag: B2B_RAMP_FLAG,
    mode,
    licenceAttestation: present ? 'present' : 'absent',
    reconciliationSocket: 'wired',
    deferred: B2B_RAMP_DEFERRED,
  };
}
