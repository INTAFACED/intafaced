import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const RUNTIME_TS = /\.(?:ts|tsx)$/;
const STATIC_ASSET = /\.(?:json|css|sql)$/;
const EXCLUDED_FILE = /(?:\.test\.tsx?|\.testkit\.ts|\.test-util\.m?ts)$/;
const EXCLUDED_DIR = new Set(['__gallery__', '__tests__', 'dist', 'node_modules']);
const UI_EXCLUDED = new Set([
  'tokens/generate.ts',
  'theme/generate.ts',
  'lit/generate.ts',
  'lit/format.ts',
  'app/generate.ts',
  'app/format.ts',
]);

const esbuildCache = new Map();

export function resolveEsbuild(repo) {
  if (esbuildCache.has(repo)) return esbuildCache.get(repo);
  let loaded = null;
  try {
    const rootPkg = path.join(repo, 'package.json');
    if (fs.existsSync(rootPkg)) {
      const fromRoot = createRequire(rootPkg);
      let esbPath = null;
      try {
        esbPath = fromRoot.resolve('esbuild');
      } catch {
        const tsxPath = fromRoot.resolve('tsx');
        esbPath = createRequire(tsxPath).resolve('esbuild');
      }
      if (esbPath) loaded = fromRoot(esbPath);
    }
  } catch {
    loaded = null;
  }
  esbuildCache.set(repo, loaded);
  return loaded;
}

export function listWorkspacePackageDirs(repo) {
  const root = path.join(repo, 'packages');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, 'tsconfig.json')) && fs.existsSync(path.join(root, e.name, 'src')),
    )
    .map((e) => `packages/${e.name}`)
    .sort();
}

function isExcluded(relDir, relFromSrc) {
  if (EXCLUDED_FILE.test(relFromSrc)) return true;
  if (relDir === 'packages/ui' && UI_EXCLUDED.has(relFromSrc)) return true;
  return false;
}

function walkSrc(srcDir, relDir) {
  const entryPoints = [];
  const assets = [];
  const visit = (dir, prefix) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (!EXCLUDED_DIR.has(ent.name)) visit(path.join(dir, ent.name), prefix ? `${prefix}/${ent.name}` : ent.name);
        continue;
      }
      if (!ent.isFile()) continue;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (RUNTIME_TS.test(ent.name) && !ent.name.endsWith('.d.ts')) {
        if (!isExcluded(relDir, rel)) entryPoints.push({ abs: path.join(dir, ent.name), rel });
      } else if (STATIC_ASSET.test(ent.name)) {
        assets.push({ abs: path.join(dir, ent.name), rel });
      }
    }
  };
  visit(srcDir, '');
  return { entryPoints, assets };
}

function copyAssetIfChanged(src, dest) {
  const s = fs.statSync(src);
  try {
    const d = fs.statSync(dest);
    if (d.size === s.size && d.mtimeMs >= s.mtimeMs) return;
  } catch {}
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function pruneStaleJs(distDir, expectedRelJs) {
  if (!fs.existsSync(distDir)) return;
  const visit = (dir, prefix) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        visit(full, rel);
      } else if (ent.isFile() && ent.name.endsWith('.js') && !expectedRelJs.has(rel)) {
        fs.rmSync(full, { force: true });
      }
    }
  };
  visit(distDir, '');
}

function usesReactJsx(dir) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'));
    return cfg?.compilerOptions?.jsx === 'react-jsx';
  } catch {
    return false;
  }
}

async function emitOneProject(esbuild, repo, relDir, changedFiles) {
  const dir = path.join(repo, relDir);
  const srcDir = path.join(dir, 'src');
  const distDir = path.join(dir, 'dist');
  if (!fs.existsSync(srcDir)) return;
  const jsx = usesReactJsx(dir);

  const distIndex = path.join(distDir, 'index.js');
  if (Array.isArray(changedFiles) && fs.existsSync(distIndex)) {
    const prefix = `${relDir}/src/`;
    const mine = changedFiles.filter((f) => f.startsWith(prefix));
    const nonSrcChanged = changedFiles.some((f) => f.startsWith(`${relDir}/`) && !f.startsWith(prefix));
    const allExist = mine.every((f) => fs.existsSync(path.join(repo, f)));
    if (!nonSrcChanged && mine.length > 0 && mine.length <= 30 && allExist) {
      const tsFiles = [];
      for (const f of mine) {
        const rel = f.slice(prefix.length);
        const abs = path.join(repo, f);
        if (RUNTIME_TS.test(rel) && !rel.endsWith('.d.ts')) {
          if (!isExcluded(relDir, rel)) tsFiles.push(abs);
        } else if (STATIC_ASSET.test(rel)) {
          copyAssetIfChanged(abs, path.join(distDir, rel));
        }
      }
      if (tsFiles.length > 0) {
        await esbuild.build({
          entryPoints: tsFiles,
          outdir: distDir,
          outbase: srcDir,
          format: 'esm',
          target: 'es2022',
          ...(jsx ? { jsx: 'automatic' } : {}),
          logLevel: 'silent',
        });
      }
      return;
    }
  }

  const { entryPoints, assets } = walkSrc(srcDir, relDir);
  fs.mkdirSync(distDir, { recursive: true });
  if (entryPoints.length > 0) {
    await esbuild.build({
      entryPoints: entryPoints.map((e) => e.abs),
      outdir: distDir,
      outbase: srcDir,
      format: 'esm',
      target: 'es2022',
      ...(jsx ? { jsx: 'automatic' } : {}),
      logLevel: 'silent',
    });
  }
  for (const asset of assets) copyAssetIfChanged(asset.abs, path.join(distDir, asset.rel));
  const expectedJs = new Set(entryPoints.map((e) => e.rel.replace(RUNTIME_TS, '.js')));
  pruneStaleJs(distDir, expectedJs);
}

/**
 * Fast runtime JS emitter for the local test stack (`isolatedModules` + `verbatimModuleSyntax`).
 * Type checking stays on `pnpm typecheck` / CI; this emits `src -> dist` JS via esbuild in < 1s.
 * Returns false if disabled (`LOCAL_STACK_BUILD_TSC=1`) or esbuild is unavailable.
 */
export async function fastEmitProjects(repo, relDirs, { changedFiles = null } = {}) {
  if (process.env.LOCAL_STACK_BUILD_TSC === '1') return false;
  const esbuild = resolveEsbuild(repo);
  if (!esbuild) return false;
  await Promise.all(relDirs.map((relDir) => emitOneProject(esbuild, repo, relDir, changedFiles)));
  return true;
}
