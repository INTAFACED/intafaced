export function hunksOf(diff) {
  const out = new Map();
  const sections = String(diff ?? '')
    .split(/^(?=diff --git )/m)
    .filter((s) => s.startsWith('diff --git '));
  for (const s of sections) {
    if (/^Binary files |^GIT binary patch$/m.test(s)) return null;
    const path = (re) => {
      const m = re.exec(s)?.[1];
      return m === undefined || m === '/dev/null' ? null : m.replace(/^[ab]\//, '');
    };
    const head = /^diff --git a\/(.+) b\/(.+)$/m.exec(s);
    const oldPath = /^--- /m.test(s) ? path(/^--- (.+)$/m) : (head?.[1] ?? null);
    const newPath = /^\+\+\+ /m.test(s) ? path(/^\+\+\+ (.+)$/m) : (head?.[2] ?? null);
    const key = `${oldPath}\0${newPath}`;
    if (out.has(key)) return null;
    const hunks = [];
    let inHunk = false;
    for (const line of s.split('\n')) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (h) {
        hunks.push({ oldStart: Number(h[1]), newStart: Number(h[2]), lines: [] });
        inHunk = true;
      } else if (inHunk && line.startsWith('\\')) hunks.at(-1).lines.push(`${hunks.at(-1).lines.pop() ?? ''}\n${line}`);
      else if (inHunk && /^[ +-]/.test(line)) hunks.at(-1).lines.push(line);
    }
    out.set(key, hunks);
  }
  return out;
}

export function undo(lines) {
  const out = [];
  let minus = [];
  let plus = [];
  const flush = () => (out.push(...minus, ...plus), (minus = []), (plus = []));
  for (const l of lines) {
    if (l.startsWith('+')) minus.push(`-${l.slice(1)}`);
    else if (l.startsWith('-')) plus.push(`+${l.slice(1)}`);
    else {
      flush();
      out.push(l);
    }
  }
  flush();
  return out;
}

export function exactReverse(diff, culpritDiff) {
  const a = hunksOf(diff);
  const b = hunksOf(culpritDiff);
  if (!a || !b || a.size === 0 || a.size !== b.size) return false;
  for (const [key, ch] of b) {
    const [oldPath, newPath] = key.split('\0');
    const rh = a.get(`${newPath}\0${oldPath}`);
    if (!rh || rh.length !== ch.length) return false;
    const shift = rh.length ? rh[0].oldStart - ch[0].newStart : 0;
    for (let i = 0; i < ch.length; i++) {
      if (rh[i].oldStart - ch[i].newStart !== shift || rh[i].newStart - ch[i].oldStart !== shift) return false;
      const want = undo(ch[i].lines);
      if (want.length !== rh[i].lines.length || want.some((l, k) => l !== rh[i].lines[k])) return false;
    }
  }
  return true;
}

export function revertTreeMatches(read, { culprit, head }) {
  try {
    const parents = read(['rev-list', '--parents', '-n', '1', head]).trim().split(' ');
    const cParents = read(['rev-list', '--parents', '-n', '1', culprit]).trim().split(' ');
    if (parents.length !== 2 || cParents.length !== 2) return false;
    const tree = read(['merge-tree', '--write-tree', `--merge-base=${culprit}`, parents[1], cParents[1]])
      .trim()
      .split('\n')[0];
    return /^[0-9a-f]{40}$/.test(tree) && tree === read(['rev-parse', `${head}^{tree}`]).trim();
  } catch {
    return false;
  }
}

export const AUTO_REVERT_BRANCH = /^revert\/auto-([0-9a-f]{10})$/;
export const AUTO_REVERT_AUTHOR = 'intafaced-mac-agents[bot]';
export const REVERTS_COMMIT = /^This reverts commit ([0-9a-f]{40})\.$/m;

export function autoRevert(pr, base, read) {
  const branch = AUTO_REVERT_BRANCH.exec(String(pr?.ref ?? ''));
  if (!branch || pr.author !== AUTO_REVERT_AUTHOR || pr.authorType !== 'Bot' || String(pr.commits) !== '1') return null;
  if (!pr.repo || pr.headRepo !== pr.repo || !/^[0-9a-f]{40}$/.test(String(pr.headSha ?? ''))) return null;
  try {
    const culprit = REVERTS_COMMIT.exec(read(['log', '-1', '--format=%B', pr.headSha]))?.[1];
    if (!culprit || !culprit.startsWith(branch[1])) return null;
    if (read(['rev-list', '--parents', '-n', '1', culprit]).trim().split(' ').length !== 2) return null;
    read(['merge-base', '--is-ancestor', culprit, base]);
    const diff = read(['diff', '--no-renames', `${base}...${pr.headSha}`]);
    const was = read(['diff', '--no-renames', `${culprit}^`, culprit]);
    return exactReverse(diff, was) || revertTreeMatches(read, { culprit, head: pr.headSha }) ? culprit : null;
  } catch {
    return null;
  }
}

export const autoRevertOf = (env, base, read) =>
  autoRevert(
    {
      ref: env.PR_HEAD_REF,
      author: env.PR_AUTHOR,
      authorType: env.PR_AUTHOR_TYPE,
      commits: env.PR_COMMITS,
      headRepo: env.PR_HEAD_REPO,
      repo: env.GITHUB_REPOSITORY,
      headSha: env.PR_HEAD_SHA,
    },
    base,
    read,
  );

function widest(a, b) {
  if (a == null || b == null) return a ?? b;
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b.filter((x) => !a.includes(x))];
  if (typeof a === 'number' && typeof b === 'number') return Math.max(a, b);
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b))
    return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, widest(a[k], b[k])]));
  return a;
}

export function judgedCopy(path, { env, main, fork, read }) {
  const culprit = autoRevertOf(env, main, read);
  let out = null;
  for (const at of culprit ? [fork, `${culprit}^`] : [fork]) {
    let text;
    try {
      text = read(['show', `${at}:${path}`]);
    } catch (e) {
      if (/does not exist|exists on disk, but not in/u.test(String(e.stderr ?? e.message))) continue;
      throw e;
    }
    out = widest(out, JSON.parse(text));
  }
  return out;
}
