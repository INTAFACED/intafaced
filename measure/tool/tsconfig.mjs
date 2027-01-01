// Writes the tsconfig of one comparison: each package of that version by its source, so that one that came in since is found too and nothing has
// to be built.   node tsconfig.mjs <folder with code/>
import fs from 'node:fs';
import path from 'node:path';

const out = path.resolve(process.argv[2]);
const paths = {};
const texts = (one) => (typeof one === 'string' ? [one] : Object.values(one ?? {}).flatMap(texts));
const source = (one) => one.replace('/dist/', '/src/').replace(/(\.d)?\.(m?)[jt]s$/, '.$2ts');
for (const one of fs.readdirSync(path.join(out, 'code/packages'))) {
  const at = path.join(out, 'code/packages', one);
  if (!fs.existsSync(path.join(at, 'package.json'))) continue;
  const { name, exports: says = {} } = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
  for (const [way, to] of Object.entries(typeof says === 'string' ? { '.': says } : says)) {
    const file = texts(to)
      .map(source)
      .find((x) => x.includes('/src/') && (x.includes('*') || fs.existsSync(path.join(at, x))));
    if (file) paths[name + way.slice(1)] = [path.join(at, file)];
  }
  if (fs.existsSync(path.join(at, 'src/index.ts'))) paths[name] ??= [path.join(at, 'src/index.ts')];
  paths[`${name}/*`] ??= [path.join(at, 'src/*.ts')];
}
const compilerOptions = {
  target: 'ES2022',
  module: 'ESNext',
  moduleResolution: 'bundler',
  esModuleInterop: true,
  allowImportingTsExtensions: true,
  skipLibCheck: true,
  jsx: 'react-jsx',
  paths,
};
fs.writeFileSync(path.join(out, 'tsconfig.json'), JSON.stringify({ compilerOptions }, null, 2));
