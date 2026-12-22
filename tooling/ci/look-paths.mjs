const LOOK_PATHS = ['apps/customer/', 'packages/ui/', 'tooling/ci/look-gate/', '.github/workflows/look-pr.yml'];

const posix = (p) =>
  String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
const isDoc = (f) => f.split('/')[0] === 'docs' || f.endsWith('.md');
const isNonLookTest = (f) =>
  /\.(?:test|spec|compare)\.[cm]?[jt]sx?$/.test(f) ||
  f.endsWith('.pw.mjs') ||
  /^apps\/customer\/(?:vitest(?:\.[^/]+)?\.config\.[cm]?[jt]s|look-baselines\/)/.test(f);
const under = (f, p) => (p.endsWith('/') ? f === p.slice(0, -1) || f.startsWith(p) : f === p || f.startsWith(`${p}/`));

export const reachesLook = (files) =>
  (files || []).map(posix).some((f) => !isDoc(f) && !isNonLookTest(f) && LOOK_PATHS.some((p) => under(f, p)));
