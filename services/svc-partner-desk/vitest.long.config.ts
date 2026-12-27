import { defineConfig, mergeConfig } from 'vitest/config';
import short from './vitest.config.js';

/** Every situation, every point where the service can stop, and the random desks. What it is for stands in README.md, "Commands". */
export default mergeConfig(
  short,
  defineConfig({
    test: {
      include: ['src/domain/judge.test.ts', 'test/**/*.test.ts'],
      env: { PARTNER_DESK_SHORT: '', JUDGE_STORIES: process.env.JUDGE_STORIES ?? '2000' },
    },
  }),
);
