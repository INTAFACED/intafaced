import { gateFilesTouched } from '../scripts/gate-files.mjs';

/** External: GitHub's compare API returns at most 300 files; reaching it may be truncated, so carry fails closed. */
export const COMPARE_FILES_MAX = 300;

export const everyFileIndexed = (diff) =>
  String(diff)
    .split(/^diff --git /m)
    .slice(1)
    .every((sec) => /^index [0-9a-f]+\.\.[0-9a-f]+/m.test(sec));

export const JOURNEY_WORDS_PATH = /^operation-zero\/modules\/[^/]+\/acceptance\/journeys\.md$/;

const SHA40 = /^[0-9a-f]{40}$/i;

const TWO_SEGMENT_ROOTS = new Set(['packages', 'services', 'crates', 'apps', 'tooling', '.github', 'sdks', 'sites', 'plugins', 'docs']);

const HIGH_RISK_ROOT =
  /^(?:packages\/(?:ledger-client|money-math|auth|contracts|exchange-contract|db|config|shared)\/|services\/svc-(?:ledger|bank|pay|trade|identity|ops|wallet|custody|sanctions|settlement|treasury|escrow)\/|crates\/|\.github\/(?:workflows|actions)\/|\.githooks\/|tooling\/(?:ci|lint)\/)/i;

const HIGH_RISK_SEGMENT =
  /(?:^|[/._-])(?:money|ledger|payouts?|withdraw(?:al|als)?|reconcil\w*|auth[nz]?|oauth|sanctions?|security|permissions?|rbac|acl|wallets?|escrow|custody|settlement|treasury|freeze|sign(?:ing|er)|keypair|kms|vault)(?:$|[/._-])/i;

const SHARED_CONTRACT_OR_SCHEMA =
  /(?:^|[/._-])(?:contracts?|schemas?|migrations?|openapi|protobuf)(?:$|[/._-])|\.(?:sql|prisma|proto|graphql|gql)$/i;

const SHARED_MANIFEST_OR_CONFIG =
  /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|tsconfig(?:\.[^/]+)?\.json|turbo\.json|knip\.jsonc|\.oxlintrc\.json|Cargo\.toml|Cargo\.lock|rust-toolchain\.toml|clippy\.toml|Dockerfile(?:\.[^/]+)?|docker-compose(?:\.[^/]+)?\.ya?ml|\.env(?:\.[^/]+)?)$/i;

export function normalizePath(path) {
  if (typeof path !== 'string') return '';
  return path.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

export function scopeOfPath(path) {
  const p = normalizePath(path);
  if (!p) return null;
  const parts = p.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return `root:${parts[0]}`;
  if (TWO_SEGMENT_ROOTS.has(parts[0])) {
    return parts.length >= 3 ? `${parts[0]}/${parts[1]}/` : `${parts[0]}/${parts[1]}`;
  }
  return `${parts[0]}/`;
}

export function isHighRiskOrSharedMainPath(path) {
  const p = normalizePath(path);
  if (!p) return true;
  if (gateFilesTouched([p]).length > 0) return true;
  if (HIGH_RISK_ROOT.test(p)) return true;
  if (HIGH_RISK_SEGMENT.test(p)) return true;
  if (SHARED_CONTRACT_OR_SCHEMA.test(p)) return true;
  if (SHARED_MANIFEST_OR_CONFIG.test(p)) return true;
  return false;
}

export function checkDisjointMainFiles({ prFiles, mainFiles, extraForbidden = null }) {
  if (!Array.isArray(prFiles) || prFiles.length === 0) {
    return { ok: false, why: 'PR changed files are empty or unreadable' };
  }
  if (!Array.isArray(mainFiles)) {
    return { ok: false, why: 'main changed files are unreadable' };
  }
  if (mainFiles.length >= COMPARE_FILES_MAX) {
    return { ok: false, why: `main changed ${mainFiles.length} file(s), at or above GitHub's ${COMPARE_FILES_MAX}-file compare cap` };
  }
  const prScopes = new Set();
  for (const f of prFiles) {
    const scope = scopeOfPath(f);
    if (!scope) return { ok: false, why: 'PR contains an unreadable path' };
    prScopes.add(scope);
  }
  for (const f of mainFiles) {
    const scope = scopeOfPath(f);
    if (!scope) return { ok: false, why: 'main contains an unreadable path' };
    if (isHighRiskOrSharedMainPath(f)) {
      return { ok: false, why: `main changed high-risk or shared path ${f}` };
    }
    if (typeof extraForbidden === 'function' && extraForbidden(f)) {
      return { ok: false, why: `main changed carry-disallowed path ${f}` };
    }
    if (prScopes.has(scope)) {
      return { ok: false, why: `main changed overlapping scope ${scope} (${f})` };
    }
  }
  return {
    ok: true,
    mainFilesCount: mainFiles.length,
    why: `zero overlap and zero high-risk/shared paths across ${mainFiles.length} main file(s)`,
  };
}

export function compareFilesOf(cmp) {
  if (!cmp || !['ahead', 'identical'].includes(cmp.status)) return null;
  if (!Array.isArray(cmp.files) || cmp.files.length >= COMPARE_FILES_MAX) return null;
  const out = [];
  for (const f of cmp.files) {
    const name = normalizePath(f?.filename);
    if (!name) return null;
    out.push(name);
    if (f?.previous_filename) {
      const prev = normalizePath(f.previous_filename);
      if (!prev) return null;
      out.push(prev);
    }
  }
  return [...new Set(out)];
}

export async function verifyCleanDisjointMerge({
  head,
  base,
  candidate,
  prFiles,
  headParents,
  isAncestor,
  mainFilesBetween,
  extraForbidden = null,
}) {
  const h = String(head ?? '').toLowerCase();
  const b = String(base ?? '').toLowerCase();
  const want = String(candidate ?? '').toLowerCase();
  if (!SHA40.test(h) || !SHA40.test(b) || !SHA40.test(want)) {
    return { ok: false, why: 'head, base, or candidate is not a full 40-hex commit SHA' };
  }
  if (typeof headParents !== 'function' || typeof isAncestor !== 'function' || typeof mainFilesBetween !== 'function') {
    return { ok: false, why: 'merge-parent, ancestry, or main-diff reader unavailable' };
  }
  let parents;
  try {
    parents = await headParents(h);
  } catch {
    return { ok: false, why: 'head commit parents could not be read' };
  }
  if (!Array.isArray(parents) || parents.length !== 2) {
    return { ok: false, why: `head ${h.slice(0, 10)} is not a 2-parent merge commit` };
  }
  const p1 = String(parents[0] ?? '').toLowerCase();
  const p2 = String(parents[1] ?? '').toLowerCase();
  if (!SHA40.test(p1) || !SHA40.test(p2)) {
    return { ok: false, why: 'head commit parents are not valid 40-hex SHAs' };
  }
  if (p1 !== want) {
    return { ok: false, why: `head first parent ${p1.slice(0, 10)} does not match prior PASS head ${want.slice(0, 10)}` };
  }
  let onMain = false;
  try {
    onMain = (await isAncestor(p2, b)) === true;
  } catch {
    return { ok: false, why: 'could not verify whether merge second parent is an ancestor of base' };
  }
  if (!onMain) {
    return { ok: false, why: `merge second parent ${p2.slice(0, 10)} is not an ancestor of base ${b.slice(0, 10)}` };
  }
  let mainFiles;
  try {
    mainFiles = await mainFilesBetween(p1, b);
  } catch {
    return { ok: false, why: 'could not read files changed on main between old_base and base' };
  }
  const disjoint = checkDisjointMainFiles({ prFiles, mainFiles, extraForbidden });
  if (!disjoint.ok) return disjoint;
  return { ok: true, p1, p2, mainFilesCount: disjoint.mainFilesCount, why: disjoint.why };
}
