/** Browser talks only to the same-origin BFF; deployment credentials stay server-side. */
import { decodeRead, unavailable, type ControlPlaneState } from './control-plane-contract';
export type { ControlPlaneState, KillSwitchSnapshot } from './control-plane-contract';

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
