export const NETWORK_SIGNAL_CONFIGURED_ENV = 'INTAFACED_NETWORK_SIGNAL_CONFIGURED';

export const NETWORK_SIGNAL_FAIL_CLOSED_ENV = 'INTAFACED_NETWORK_SIGNAL_FAIL_CLOSED';

export type NetworkSignalDeclaration =
  | 'unset'
  | 'clear'
  | 'flagged'
  | 'dark';

export type NetworkSignalKind = 'none' | 'vpn' | 'tor' | 'proxy' | 'unknown';

export interface NetworkSignalStatus {
  readonly declaration: NetworkSignalDeclaration;
  readonly partnerConfigured: boolean;
  readonly kind: NetworkSignalKind;
  readonly source: string;
  readonly summary: string;
}

export type NetworkAccessCode = 'allowed.network' | 'denied.network_flagged' | 'denied.network_unconfigured' | 'denied.network_dark';

export type NetworkAccessDecision = {
  readonly allowed: boolean;
  readonly code: NetworkAccessCode;
  readonly signal: NetworkSignalStatus;
  readonly reason: string;
};

export type NetworkSignalObservation = {
  readonly result?: 'clear' | 'flagged' | 'error';
  readonly kind?: NetworkSignalKind;
  readonly source?: string;
};

function truthyEnv(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

export function networkPartnerConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return truthyEnv(env[NETWORK_SIGNAL_CONFIGURED_ENV]);
}

export function networkSignalFailClosed(env: Record<string, string | undefined> = process.env): boolean {
  return truthyEnv(env[NETWORK_SIGNAL_FAIL_CLOSED_ENV]);
}

export function resolveNetworkSignal(
  env: Record<string, string | undefined> = process.env,
  observation?: NetworkSignalObservation | null,
): NetworkSignalStatus {
  const partnerConfigured = networkPartnerConfigured(env);

  if (!partnerConfigured) {
    return {
      declaration: 'unset',
      partnerConfigured: false,
      kind: 'none',
      source: 'unconfigured',
      summary:
        'network signal: NOT CONFIGURED — no VPN/Tor partner is wired. ' +
        'This is not "the path is clear"; nothing was consulted. ' +
        `Set ${NETWORK_SIGNAL_CONFIGURED_ENV}=1 only after a partner is procured (Class X).`,
    };
  }

  const source = observation?.source?.trim() || `env:${NETWORK_SIGNAL_CONFIGURED_ENV}`;

  if (!observation || observation.result === undefined) {
    return {
      declaration: 'dark',
      partnerConfigured: true,
      kind: 'unknown',
      source,
      summary:
        'network signal: DARK — partner slot is configured but no signal arrived. ' + 'Not "clear". Fail-closed refuses this when armed.',
    };
  }

  if (observation.result === 'error') {
    return {
      declaration: 'dark',
      partnerConfigured: true,
      kind: 'unknown',
      source,
      summary: `network signal: DARK — partner probe failed (${source}). Not "clear".`,
    };
  }

  if (observation.result === 'flagged') {
    const kind = observation.kind && observation.kind !== 'none' ? observation.kind : 'unknown';
    return {
      declaration: 'flagged',
      partnerConfigured: true,
      kind,
      source,
      summary: `network signal: FLAGGED (${kind}) from ${source}.`,
    };
  }

  return {
    declaration: 'clear',
    partnerConfigured: true,
    kind: 'none',
    source,
    summary: `network signal: CLEAR from ${source} — partner consulted, not flagged.`,
  };
}

export function checkNetworkAccess(
  env: Record<string, string | undefined> = process.env,
  observation?: NetworkSignalObservation | null,
): NetworkAccessDecision {
  const signal = resolveNetworkSignal(env, observation);
  const failClosed = networkSignalFailClosed(env);

  if (signal.declaration === 'flagged') {
    return {
      allowed: false,
      code: 'denied.network_flagged',
      signal,
      reason: signal.summary,
    };
  }

  if (signal.declaration === 'unset' && failClosed) {
    return {
      allowed: false,
      code: 'denied.network_unconfigured',
      signal,
      reason: 'network signal fail-closed: partner not configured — refusing rather than inventing a clear path.',
    };
  }

  if (signal.declaration === 'dark' && failClosed) {
    return {
      allowed: false,
      code: 'denied.network_dark',
      signal,
      reason: 'network signal fail-closed: partner dark — refusing rather than inventing a clear path.',
    };
  }

  return {
    allowed: true,
    code: 'allowed.network',
    signal,
    reason: signal.summary,
  };
}

export function networkSignalStatusLine(
  env: Record<string, string | undefined> = process.env,
  observation?: NetworkSignalObservation | null,
): string {
  const s = resolveNetworkSignal(env, observation);
  const fc = networkSignalFailClosed(env) ? 1 : 0;
  return `network_signal=${s.declaration} partner=${s.partnerConfigured ? 1 : 0} fail_closed=${fc} kind=${s.kind}`;
}
