// This checkout is for the GitHub Walk machine only. Its app uses a reserved, non-routable name.
// Keep a single designated site. No caller can supply an adapter URL or a different hostname.
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';

export const paymentSite = (env) =>
  env.GITHUB_ACTIONS === 'true' &&
  env.GITHUB_WORKFLOW === 'Walk' &&
  env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  env.GITHUB_REF?.startsWith('refs/heads/walks/') &&
  env.LOCAL_STACK_ROOMS === 'all' &&
  env.LOCAL_STACK_PG_DURABLE === '0'
    ? 'https://app.local-test.invalid'
    : PUBLIC_ORIGIN;
export const SITE = paymentSite(process.env);
