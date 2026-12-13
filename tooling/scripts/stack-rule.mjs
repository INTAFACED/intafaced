import fs from 'node:fs';

export const RULE = JSON.parse(fs.readFileSync(new URL('./stack-slots.json', import.meta.url), 'utf8'));
export { SHARED_SLOTS } from './local-test-facts.mjs';
import { SHARED_SLOTS } from './local-test-facts.mjs';
export const BETA_SLOT = RULE.beta;
export const STACK_GIB = RULE.stackGiB;
export const QUEUE_MINUTES = RULE.queueMinutes;
export const KEEP_FREE = RULE.keepFree;

export function memoryShort(meminfo) {
  const kb = (k) => Number(meminfo.match(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm'))?.[1]);
  const total = kb('MemTotal') / 2 ** 20;
  const avail = kb('MemAvailable') / 2 ** 20;
  if (!Number.isFinite(total) || !Number.isFinite(avail)) return null;
  const need = STACK_GIB + total * KEEP_FREE;
  return avail < need
    ? `${avail.toFixed(1)} GiB available, under the ${need.toFixed(1)} GiB a stack needs (${STACK_GIB} GiB over ${KEEP_FREE * 100}% kept free)`
    : null;
}

const VISIBLE = [/^apps\/(customer|admin|invitation|mobile)\/(?!tests\/)/, /^packages\/(ui|i18n)\//];
export const visibleFiles = (files) => files.filter((f) => VISIBLE.some((re) => re.test(f)));

export const agentStart = (env) => env.CLAUDECODE === '1' || Boolean(env.T3CODE_THREAD_ID);

export function startGate({ env, platform, files, holdsClaim }) {
  if (!agentStart(env) || env.CI === 'true' || holdsClaim) return null;
  const ci = 'CI proves it: the Real-app journeys run on your PR’s exact head (owner decision A, project-state#4160)';
  if (platform === 'darwin') return `refusing: an agent starts no local stack on the Mac; ${ci}`;
  if (env.LOCAL_STACK_SLOT !== undefined && !SHARED_SLOTS.includes(Number(env.LOCAL_STACK_SLOT)))
    return `refusing: slot ${env.LOCAL_STACK_SLOT} is not a shared slot (${SHARED_SLOTS.join(', ')}); ${ci}`;
  if (files === null) return `refusing: what this checkout changes could not be read against origin/main; ${ci}`;
  if (!visibleFiles(files).length)
    return `refusing: this change touches nothing a person sees (no app or UI file), so it needs no local stack; ${ci}`;
  return null;
}

export function headlessBrowserGate({ env = process.env, platform = process.platform, headed = false } = {}) {
  if (!agentStart(env) || env.CI === 'true' || headed || env.INTAFACED_ALLOW_MAC_BROWSER === '1') return null;
  if (platform === 'darwin') {
    return 'refusing: an agent launches no headless browser on the Mac (owner decision A, project-state#4160: heavy work never runs on the screen machine). Run it on linux-box or let CI prove it (explicit override: INTAFACED_ALLOW_MAC_BROWSER=1)';
  }
  return null;
}

export function assertHeadlessBrowserAllowed(opts) {
  const why = headlessBrowserGate(opts);
  if (why) throw new Error(why);
}

export function queueTurn(tickets, me, alive) {
  const live = tickets.filter((t) => t.pid === me.pid || alive(t.pid)).sort((a, b) => a.at - b.at || a.pid - b.pid);
  const ahead = live.findIndex((t) => t.pid === me.pid);
  return { ahead: ahead < 0 ? live.length : ahead, dead: tickets.filter((t) => !live.includes(t)) };
}
