import { decodeRead, unavailable, type ControlPlaneState, type ToggleResult } from './control-plane-contract';
export type { ControlPlaneState, KillSwitchSnapshot, ToggleResult } from './control-plane-contract';

export async function fetchKillSwitches(options: { signal?: AbortSignal } = {}): Promise<ControlPlaneState> {
  try {
    const res = await fetch('/api/kill-switch', { cache: 'no-store', signal: options.signal });
    return decodeRead(await res.json().catch(() => null), res.status, true);
  } catch {
    return unavailable(
      'unreachable',
      options.signal?.aborted ? 'The original module read was cancelled.' : 'The module state service could not be reached.',
      options.signal?.aborted ? 'admin.kill_read_aborted' : 'admin.kill_read_unreachable',
    );
  }
}
