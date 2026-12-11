import type { OpsCapitalVenue, OpsCapitalVenues } from '@intafaced/contracts';
import { OPS_CAPITAL_SOURCE_UNAVAILABLE, opsCapitalVenueSchema } from '@intafaced/contracts/ops-capital';

export interface BuilderAccountReport {
  readonly balance: { readonly assetId: string; readonly amount: string; readonly asOf: string };
  readonly minimum:
    { readonly status: 'published'; readonly assetId: string; readonly amount: string } | { readonly status: 'not_published' };
}

export interface BuilderAccountVenue {
  readonly venueId: string;
  readonly displayName: string;
  readonly test: boolean;
  readonly builderAccount: string;
  builderAccountReport(signal: AbortSignal): Promise<BuilderAccountReport>;
}

const VENUE_TIMEOUT_MS = 5000;
const ERROR_CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

function causeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && ERROR_CODE.test(code) ? ` (${code})` : '';
}

export function createVenueReader(
  venues: readonly BuilderAccountVenue[],
  timeoutMs = VENUE_TIMEOUT_MS,
): (() => Promise<OpsCapitalVenues>) | undefined {
  if (venues.length === 0) return undefined;
  const readOne = async (venue: BuilderAccountVenue): Promise<OpsCapitalVenue> => {
    const base = { venueId: venue.venueId, displayName: venue.displayName, test: venue.test, builderAccount: venue.builderAccount };
    const unknown = (message: string): OpsCapitalVenue => {
      const part = { status: 'unknown' as const, code: OPS_CAPITAL_SOURCE_UNAVAILABLE, message: `${venue.displayName}: ${message}` };
      return { ...base, balance: part, minimum: part };
    };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const report = await Promise.race([
        venue.builderAccountReport(controller.signal),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), timeoutMs);
        }),
      ]);
      if (report === 'timeout') {
        controller.abort();
        return unknown('did not answer in time, so its builder account is unknown.');
      }
      const read = opsCapitalVenueSchema.safeParse({
        ...base,
        balance: { status: 'read', ...report?.balance },
        minimum: report?.minimum?.status === 'published' || report?.minimum?.status === 'not_published' ? report.minimum : { status: '' },
      });
      if (!read.success || read.data.balance.status !== 'read' || read.data.minimum.status === 'unknown') {
        return unknown('answered in a shape this service does not read, so its builder account is unknown.');
      }
      return read.data;
    } catch (error) {
      return unknown(`refused or did not answer the read${causeOf(error)}, so its builder account is unknown.`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  return async () => ({ status: 'read', venues: await Promise.all(venues.map(readOne)) });
}
