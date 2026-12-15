import { afterAll, vi } from 'vitest';

/** External: vitest fails a green run when a module still loading after the last test logs into the closing worker. */
afterAll(() => vi.dynamicImportSettled());
