import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slotClaims, slotPorts } from '../scripts/local-test-facts.mjs';

export const MAIN_CDP_PORT = 9222;
const MAIN_SERVE_PORT = 14700;
const WORKTREE_CDP_BASE = 9300;
const WORKTREE_CDP_SPAN = 900;
const WORKTREE_SERVE_BASE = 14701;
const WORKTREE_SERVE_SPAN = 899;

export function detectCheckout(cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const gitPath = path.join(root, '.git');
  let isWorktree = false;
  let hasGit = false;
  try {
    const stat = fs.lstatSync(gitPath);
    hasGit = true;
    isWorktree = stat.isFile();
  } catch {
    hasGit = false;
    isWorktree = false;
  }
  return { root, hasGit, isWorktree };
}

export function checkoutSlug(checkoutRoot) {
  const canonical = path.resolve(checkoutRoot);
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}

export function deriveCheckoutEndpoints(checkoutRoot, { useCheckout = true, home = os.homedir() } = {}) {
  const root = path.resolve(checkoutRoot);
  const slug = checkoutSlug(root);
  const hash = crypto.createHash('sha256').update(root).digest('hex');
  const cdpPort = useCheckout ? WORKTREE_CDP_BASE + (Number.parseInt(hash.slice(0, 6), 16) % WORKTREE_CDP_SPAN) : MAIN_CDP_PORT;
  const servePort = useCheckout ? WORKTREE_SERVE_BASE + (Number.parseInt(hash.slice(6, 12), 16) % WORKTREE_SERVE_SPAN) : MAIN_SERVE_PORT;
  const profileBase = path.join(home, '.intafaced', 'verify-cdp', useCheckout ? slug : 'main');
  const verifyDir = path.join(root, '.verify');
  return {
    root,
    slug,
    cdpPort,
    cdpUrl: `http://127.0.0.1:${cdpPort}`,
    servePort,
    serveUrl: `http://127.0.0.1:${servePort}`,
    profileBase,
    userDataDir: path.join(profileBase, 'profile'),
    verifyDir,
    sessionFile: path.join(verifyDir, 'cdp-session.json'),
    eventsFile: path.join(verifyDir, 'cdp-events.jsonl'),
    proofDir: path.join(verifyDir, 'proofs'),
  };
}

export function assertCheckoutGuard({ isWorktree, checkoutFlag, explicitCdp }) {
  if (isWorktree && !checkoutFlag && !explicitCdp) {
    return (
      'Refusing to drive main CDP session (port 9222) from an isolated git worktree (.git is a file). ' +
      'Pass --checkout to derive an isolated CDP port and user-data-dir for this worktree, ' +
      'or pass --cdp <endpoint> if you intentionally target another instance.'
    );
  }
  return null;
}

export function discoverCheckoutStack(checkoutRoot, home = os.homedir()) {
  const canonical = path.resolve(checkoutRoot);
  const claims = slotClaims(home);
  const mine = claims.find((c) => c.claim?.repo && path.resolve(c.claim.repo) === canonical && c.live);
  if (!mine) {
    return { owned: false, slot: null, customerUrl: null, edgeUrl: null, otherLiveSlots: claims.filter((c) => c.live).map((c) => c.slot) };
  }
  const ports = slotPorts(mine.slot).stack;
  return {
    owned: true,
    slot: mine.slot,
    customerUrl: `http://127.0.0.1:${ports.customer}`,
    edgeUrl: `http://127.0.0.1:${ports.edge}`,
    otherLiveSlots: claims.filter((c) => c.live && c.slot !== mine.slot).map((c) => c.slot),
  };
}

function newestMtimeMs(dir, skip = new Set(['node_modules', 'dist', '.turbo', '.git'])) {
  let latest = 0;
  if (!fs.existsSync(dir)) return latest;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const m = fs.statSync(full).mtimeMs;
          if (m > latest) latest = m;
        } catch {}
      }
    }
  }
  return latest;
}

export function bundleFreshness(checkoutRoot) {
  const distIndex = path.join(checkoutRoot, 'apps', 'customer', 'dist', 'index.html');
  const srcDir = path.join(checkoutRoot, 'apps', 'customer', 'src');
  if (!fs.existsSync(distIndex)) {
    return {
      built: false,
      fresh: false,
      reason: 'apps/customer/dist/index.html missing; run pnpm exec turbo run build --filter @intafaced/customer',
    };
  }
  const distMtime = fs.statSync(distIndex).mtimeMs;
  const srcMtime = newestMtimeMs(srcDir);
  if (srcMtime > distMtime) {
    return {
      built: true,
      fresh: false,
      distMtime,
      srcMtime,
      reason: 'STALE BUILD: apps/customer/src/ modified after apps/customer/dist/index.html',
    };
  }
  return { built: true, fresh: true, distMtime, srcMtime, reason: 'fresh' };
}
