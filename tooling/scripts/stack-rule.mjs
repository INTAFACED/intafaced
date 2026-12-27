import fs from 'node:fs';
import { flowsOf } from '../ci/critical-flows.mjs';
import { NEVER_RUNS, WALK } from '../ci/journey-pick.mjs';
import { building } from '../ci/phase.mjs';

export const RULE = JSON.parse(fs.readFileSync(new URL('./stack-slots.json', import.meta.url), 'utf8'));
export { SHARED_SLOTS } from './local-test-facts.mjs';
import { SHARED_SLOTS } from './local-test-facts.mjs';
export const BETA_SLOT = RULE.beta;
export const STACK_GIB = RULE.stackGiB;
export const QUEUE_MINUTES = RULE.queueMinutes;
const KEEP_FREE = RULE.keepFree;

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
const visibleFiles = (files) => files.filter((f) => VISIBLE.some((re) => re.test(f)));

// What only draws. A screen reads and acts through the plug alone (next/wall.test.ts), so the engine behind it (live/, plug/, base/,
// features/, shared/) isn't here, and neither is a path nobody has judged yet: those keep their local stack.
const DRAWS = /^(?:apps\/customer\/src\/next\/(?:ui|public)\/|apps\/invitation\/|packages\/(?:ui|i18n)\/src\/)(.+)$/;
const LOOK = /^(?:apps|packages\/ui)\/.+\.(?:css|svg|webp|png|jpg|woff2)$/;
// A screen about money, an order or the way in keeps its local stack too.
const ABOUT_MONEY =
  /cash|convert|deal|deposit|door|entry|exit|fund|key|ladder|leverage|margin|money|order|passw|pay|protect|review|sell|send|session|sign-?in|sure|ticket|top-up|trad|transfer|wallet|withdraw/i;
const TESTS = /^apps\/customer\/tests\//;
const quiet = (f) => NEVER_RUNS.test(f) || TESTS.test(f);
const onlyDraws = (f) => LOOK.test(f) || (DRAWS.test(f) && !ABOUT_MONEY.test(DRAWS.exec(f)[1]));
/** True when nothing in the change can move money, send an order, let somebody in or change what a service does. */
export const screensOnly = (files) => files.some(onlyDraws) && files.every((f) => quiet(f) || onlyDraws(f));

/** The walks that show a change: the ones it edits, the ones of its rooms and flows, else the two that open the whole app. */
export function walksFor(files, here) {
  const names = files.filter((f) => WALK.test(f)).map((f) => f.split('/').pop());
  for (const f of files) {
    const room = /^apps\/customer\/src\/next\/ui\/([^/]+)\//.exec(f)?.[1];
    if (room) names.push(`next-${room}.pw.mjs`, `next-${room}-venue.pw.mjs`);
  }
  if (files.some((f) => f.startsWith('apps/admin/'))) names.push(...here.filter((w) => w.startsWith('J-ops-console-')));
  names.push(...flowsOf(files).flatMap((flow) => flow.journeys));
  const found = [...new Set(names)].filter((w) => here.includes(w));
  return found.length ? found : flowsOf(['apps/customer/src/next/boot.tsx']).flatMap((flow) => flow.journeys);
}

/** Puts the branch on GitHub and then runs `then` with its name, ready to paste. */
export function pushThen(branch, then) {
  const name = branch && branch !== 'main' && /^\w[\w./-]*$/.test(branch) ? branch : null;
  return `${name ? '' : 'git switch -c <branch> && '}git push -u origin HEAD && ${then(name ?? '<branch>')}`;
}

/** The command that runs a change's walks on GitHub, ready to paste, and what a pull request proves without it. */
export function onGithub({ files, branch, walks, early = building }) {
  return [
    'GitHub runs its browser walks on free machines in about 3 minutes. Commit, then:',
    `    ${pushThen(branch, (name) => `node tooling/ci/journey-run.mjs ${name} ${walksFor(files ?? [], walks).join(' ')}`)}`,
    '  Name other walks from apps/customer/tests/real-app/ if they show your change better.',
    early
      ? '  Until the launch a pull request runs no browser walk; main runs them after the merge. A green pull request alone does not show that a screen works.'
      : '  A pull request runs only the walks of the critical flows it touches; main runs every launch walk after the merge.',
  ].join('\n');
}

export const agentStart = (env) => env.CLAUDECODE === '1' || Boolean(env.T3CODE_THREAD_ID);

/** A Claude cloud session: a Linux machine of its own, which no other chat and no beta shares. */
export const cloudSession = (env, platform) => env.CLAUDE_CODE_REMOTE === 'true' && platform === 'linux';

export function startGate({ env, platform, files, holdsClaim, branch = null, walks = [] }) {
  if (!agentStart(env) || env.CI === 'true' || holdsClaim || cloudSession(env, platform)) return null;
  const github = onGithub({ files, branch, walks });
  if (platform === 'darwin') return `refusing: an agent starts no local stack on a Mac. ${github}`;
  if (env.LOCAL_STACK_SLOT !== undefined && !SHARED_SLOTS.includes(Number(env.LOCAL_STACK_SLOT)))
    return `refusing: slot ${env.LOCAL_STACK_SLOT} is not a shared slot (${SHARED_SLOTS.join(', ')}). ${github}`;
  if (files === null) return `refusing: what this checkout changes could not be read against origin/main. ${github}`;
  if (!visibleFiles(files).length) return `refusing: this change touches no app or UI file, so it gets no local stack. ${github}`;
  if (screensOnly(files))
    return `refusing: this change touches only screens, so it needs no local stack (a service, the database, money, orders and sign-in keep theirs). ${github}`;
  return null;
}

export function queueTurn(tickets, me, alive) {
  const live = tickets.filter((t) => t.pid === me.pid || alive(t.pid)).sort((a, b) => a.at - b.at || a.pid - b.pid);
  const ahead = live.findIndex((t) => t.pid === me.pid);
  return { ahead: ahead < 0 ? live.length : ahead, dead: tickets.filter((t) => !live.includes(t)) };
}
