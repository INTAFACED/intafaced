// World: book, restart
import { test, expect } from './journey.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
function run(cwd, file, title) {
  const result = spawnSync('node_modules/.bin/vitest', ['run', file, '--reporter=json', ...(title ? ['-t', title] : [])], {cwd, encoding:'utf8', timeout:90000});
  const report = JSON.parse(result.stdout.slice(result.stdout.indexOf('{"numTotalTestSuites"')));
  const failed = report.testResults.flatMap(s=>s.assertionResults.filter(t=>t.status==='failed').map(t=>t.title));
  console.log('CHART_TEST '+JSON.stringify({file,exit:result.status,passed:report.numPassedTests,failed}));
  if(title) {
    expect(result.status).toBe(1);
    expect(failed.length).toBe(1);
    expect(failed[0]).toContain(title);
  } else {
    expect(result.status).toBe(0);
    expect(report.numPassedTests).toBeGreaterThan(0);
    expect(failed).toHaveLength(0);
  }
}

test('chart history checks detect a corrected price and stale last row', async () => {
  test.setTimeout(360000);
  for(const [pkg,dir,title,was,fault] of [
    ['apps/customer','src/shared','uses the latest chart envelope','...rows.slice(0, -1), end.value[0]', '...rows.slice(0, -1), rows.at(-1)'],
    ['services/svc-trade','src','only leaves out exact earlier candles','JSON.stringify(rows.slice(0, -1))','JSON.stringify(rows.slice(0, 1))'],
  ]){
    const cwd=path.join(root,pkg);
    const base=path.join(cwd,dir);
    run(cwd,dir+'/together.test.ts');
    const source=readFileSync(path.join(base,'together.ts'),'utf8');
    const suite=readFileSync(path.join(base,'together.test.ts'),'utf8');
    expect(source).toContain(was);
    const name='test-only-chart-fault';
    const copy=path.join(base,name+'.ts');
    const probe=path.join(base,name+'.test.ts');
    writeFileSync(copy,source.replace(was,fault),{flag:'wx'});
    writeFileSync(probe,suite.replace("from './together","from './"+name),{flag:'wx'});
    try { run(cwd,dir+'/'+name+'.test.ts',title); }
    finally { unlinkSync(probe); unlinkSync(copy); }
  }
});
