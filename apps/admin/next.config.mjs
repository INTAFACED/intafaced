import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { localNextBuild } from '../../tooling/scripts/local-jobs.mjs';
import { STATIC_SECURITY_HEADERS } from './src/lib/security-headers.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/**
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
 * @param {string} phase
 * @returns {import('next').NextConfig}
 */
export default function config(phase) {
  if (phase !== PHASE_PRODUCTION_BUILD) return nextConfig;
  const local = localNextBuild();
  Object.assign(process.env, local.env);
  return { ...nextConfig, experimental: { ...nextConfig.experimental, ...local.experimental } };
}
