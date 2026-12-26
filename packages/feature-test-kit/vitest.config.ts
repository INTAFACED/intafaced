import { defineConfig } from 'vitest/config';

/** Making a new database takes a second or two, and half a minute on a computer that is busy with other things. */
export default defineConfig({ test: { testTimeout: 240_000 } });
