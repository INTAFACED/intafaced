import { isExplicitDevOrTest } from '@intafaced/config';
import { z } from 'zod';
import type { AttachmentLimitValues, AttachmentSettingsBook } from './attachment-settings.js';
import { MemoryAttachmentStore, type AttachmentStore, type MalwareScanner, type ScanVerdict } from './attachments.js';

const LOCAL_TEST_STORE = 'local-test-memory';
const LOCAL_TEST_SCANNER = 'local-test-eicar';
const ATTACHMENT_ADAPTER_REFUSED = 'support.attachment_adapter_refused';

const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE', '!$H+H*'].join('');

class LocalTestEicarScanner implements MalwareScanner {
  constructor(private readonly delayMs = 0) {}

  async scan(bytes: Uint8Array): Promise<ScanVerdict> {
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    return Buffer.from(bytes).toString('latin1').includes(EICAR) ? 'infected' : 'clean';
  }
}

function parseLocalTestScanDelay(raw: string | undefined): number {
  const value = raw?.trim() ?? '';
  if (value === '') return 0;
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 60_000) {
    throw new Error(
      `${ATTACHMENT_ADAPTER_REFUSED}: SUPPORT_LOCAL_TEST_SCAN_DELAY_MS must be a whole number of milliseconds from 1 to 60000`,
    );
  }
  return Number(value);
}

const testLimitsSchema = z.object({
  maxBytes: z.number().int().positive(),
  allowedTypes: z.array(z.string().min(1)).min(1),
  maxCount: z.number().int().positive(),
});

function parseTestLimits(raw: string | undefined): AttachmentLimitValues | null {
  if (raw === undefined || raw.trim() === '') return null;
  try {
    return testLimitsSchema.parse(JSON.parse(raw));
  } catch (cause) {
    throw new Error(`${ATTACHMENT_ADAPTER_REFUSED}: SUPPORT_LOCAL_TEST_ATTACHMENT_LIMITS must name maxBytes, allowedTypes and maxCount`, {
      cause,
    });
  }
}

export function withTestLimits(book: AttachmentSettingsBook, limits: AttachmentLimitValues | null): AttachmentSettingsBook {
  if (limits === null) return book;
  return {
    set: (change) => book.set(change),
    get: async () => {
      const own = await book.get();
      return {
        ...own,
        maxBytes: own.maxBytes ?? limits.maxBytes,
        allowedTypes: own.allowedTypes ?? limits.allowedTypes,
        maxCount: own.maxCount ?? limits.maxCount,
      };
    },
  };
}

export type LocalTestAttachmentBoot = {
  readonly appEnv: string | undefined;
  readonly store: string | undefined;
  readonly scanner: string | undefined;
  readonly scanDelayMs?: string | undefined;
  readonly limits?: string | undefined;
};

export function openLocalTestAttachments(input: LocalTestAttachmentBoot): {
  store: AttachmentStore | null;
  scanner: MalwareScanner | null;
  limits: AttachmentLimitValues | null;
} {
  const store = input.store?.trim() ?? '';
  const scanner = input.scanner?.trim() ?? '';
  const delayMs = parseLocalTestScanDelay(input.scanDelayMs);
  if (delayMs > 0 && scanner !== LOCAL_TEST_SCANNER) {
    throw new Error(`${ATTACHMENT_ADAPTER_REFUSED}: SUPPORT_LOCAL_TEST_SCAN_DELAY_MS is only for the ${LOCAL_TEST_SCANNER} scanner`);
  }
  const limits = parseTestLimits(input.limits);
  if (store === '' && scanner === '' && limits === null) return { store: null, scanner: null, limits };
  if (store !== '' && store !== LOCAL_TEST_STORE) {
    throw new Error(`${ATTACHMENT_ADAPTER_REFUSED}: SUPPORT_ATTACHMENT_STORE is not available`);
  }
  if (scanner !== '' && scanner !== LOCAL_TEST_SCANNER) {
    throw new Error(`${ATTACHMENT_ADAPTER_REFUSED}: SUPPORT_MALWARE_SCANNER is not available`);
  }
  if (!isExplicitDevOrTest(input.appEnv)) {
    throw new Error(`${ATTACHMENT_ADAPTER_REFUSED}: the local test adapters are allowed only when APP_ENV is exactly dev or test`);
  }
  return {
    store: store === LOCAL_TEST_STORE ? new MemoryAttachmentStore() : null,
    scanner: scanner === LOCAL_TEST_SCANNER ? new LocalTestEicarScanner(delayMs) : null,
    limits,
  };
}
