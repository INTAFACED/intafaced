import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { localNextBuild } from '../../tooling/scripts/local-jobs.mjs';
import { STATIC_SECURITY_HEADERS } from './src/lib/security-headers.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * apps/admin — the operator console (§8.8, §14.6).
 *
 * Nothing here is cached and nothing here is exported statically: the console
 * reports the state of the platform as it is right now, and a stale kill-switch
 * reading is worse than no reading at all.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typescript: { ignoreBuildErrors: true },
  experimental: { cpus: 1 },
  outputFileTracingRoot: join(here, '..', '..'),
  async headers() {
    return [{ source: '/:path*', headers: STATIC_SECURITY_HEADERS }];
  },
};

/**
 * A production build on a shared machine (INTAFACED_LOCAL_JOBS set) takes that machine's bound: fewer Turbopack threads,
 * no build cache and no source maps (tooling/scripts/local-jobs.mjs, localNextBuild). Every other phase, and every build
 * with the setting unset, is the config above as it is.
 *
 * @param {string} phase
 * @returns {import('next').NextConfig}
 */
export default function config(phase) {
  if (phase !== PHASE_PRODUCTION_BUILD) return nextConfig;
  const local = localNextBuild();
  Object.assign(process.env, local.env);
  return { ...nextConfig, experimental: { ...nextConfig.experimental, ...local.experimental } };
}
