import fs from 'node:fs';
import path from 'node:path';
const root = '/private/tmp/x10-line/repo';
const find = (name, sub) => {
  for (const home of ['packages', 'services']) {
    const dir = path.join(root, home, name);
    if (!fs.existsSync(dir)) continue;
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
    const to = pkg.exports?.[sub ? `./${sub}` : '.'];
    if (sub && !to && pkg.exports?.['./*']) {
      for (const end of ['.ts', '.tsx']) if (fs.existsSync(path.join(dir, 'src', sub + end))) return path.join(dir, 'src', sub + end);
    }
    const file = typeof to === 'string' ? to : (to?.import?.default ?? to?.import ?? to?.default ?? pkg.main);
    return path.join(dir, file.replace('./dist/', 'src/').replace('dist/', 'src/').replace(/\.js$/, '.ts'));
  }
};
export default {
  plugins: [{ name: 'here', enforce: 'pre', resolveId(id) { const m = /^@intafaced\/([^/]+)(?:\/(.+))?$/.exec(id); return m ? find(m[1], m[2]) : undefined; } }],
  root,
  server: { fs: { strict: false } },
  test: { testTimeout: 60000 },
};
