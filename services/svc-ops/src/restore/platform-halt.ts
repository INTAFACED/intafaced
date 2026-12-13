import { z } from 'zod';
import { OPS_RESTORE_HALT_UNREADABLE, OPS_RESTORE_PLATFORM_NOT_HALTED } from '../codes.js';
import { baseOf } from './watermark-reader.js';

export type PlatformHalt =
  { halted: true } | { halted: false; code: typeof OPS_RESTORE_PLATFORM_NOT_HALTED | typeof OPS_RESTORE_HALT_UNREADABLE; message: string };

export interface PlatformHaltReader {
  read(): Promise<PlatformHalt>;
}

const TIMEOUT_MS = 5000;

const healthSchema = z.object({ postingEnabled: z.boolean() });

export function createLedgerFreezeReader(options: { ledgerUrl: string | undefined; fetcher?: typeof fetch }): PlatformHaltReader {
  const unreadable = (message: string): PlatformHalt => ({ halted: false, code: OPS_RESTORE_HALT_UNREADABLE, message });
  return {
    async read() {
      const base = baseOf(options.ledgerUrl);
      if (!base) return unreadable('svc-ledger is not wired here, so whether posting is frozen was not read.');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await (options.fetcher ?? fetch)(`${base}/health`, { redirect: 'error', signal: controller.signal });
        if (!response.ok) return unreadable(`svc-ledger refused its health read (${response.status}).`);
        const parsed = healthSchema.safeParse(await response.json());
        if (!parsed.success) {
          return unreadable('svc-ledger answered its health read in a shape this service does not read.');
        }
        return parsed.data.postingEnabled
          ? {
              halted: false,
              code: OPS_RESTORE_PLATFORM_NOT_HALTED,
              message: 'the posting freeze is off, so the services can still write and a comparison of their counts proves nothing.',
            }
          : { halted: true };
      } catch {
        return unreadable('svc-ledger did not answer its health read.');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
