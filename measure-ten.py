# A one-off comparison for the public customer dependency build.
import os, re, time, pathlib, subprocess, resource, hashlib, shutil, statistics, sys
from collections import defaultdict

P = pathlib.Path
out = P(os.environ["RUNNER_TEMP"]) / 'ten-builds'
out.mkdir()
env = {**os.environ, 'INTAFACED_LOCAL_JOBS':'2','PNPM_MAX_WORKERS':'2','GOMAXPROCS':'2','RAYON_NUM_THREADS':'2','TURBO_TELEMETRY_DISABLED':'1'}
env.pop('CI',None)
roots = [out / f'w{i}' for i in range(10)]
for root in roots:
    subprocess.run(['git','worktree','add','-q','--detach',str(root),'HEAD'],check=True)
    for d in [P('node_modules'),*P.cwd().glob('*/*/node_modules')]:
        if d.is_absolute(): d = d.relative_to(P.cwd())
        if (root / d.parent / 'package.json').is_file():
            subprocess.run(['cp','-al',str(d),str(root/d)],check=True)
    # Record Turbo's own summary without changing any arguments or return code.
    binary=root/'node_modules/.bin/turbo'
    binary.rename(binary.with_name('turbo-real'))
    binary.write_text('#!/bin/bash\nset -o pipefail\n"$(dirname "$0")/turbo-real" "$@" | tee "$PWD/cost.txt"\n')
    binary.chmod(0o755)
import json
oldTools=P(os.environ['RUNNER_TEMP'])/'previous-tools'
tools=['apps/customer/vite.config.ts','tooling/scripts/ensure-built.mjs','tooling/scripts/tsc.mjs','tooling/scripts/local-jobs.mjs','tooling/vitest/budget.mjs']
cases=['alerts','all-of-it','card/facts','command/buy','command/command','command/rows','cover','desk-entry','distance','ended']
tests={r:'src/next/base/'+s+'.test.ts' for r,s in zip(roots,cases)}
print('FIXTURES',len(roots),'at',subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),flush=True)
def memory(pids):
    # Walk ancestry, including compilers which change process group.
    by_parent=defaultdict(list)
    for f in P('/proc').glob('[0-9]*/stat'):
        try:
            cols=f.read_text().rsplit(')',1)[1].split()
            by_parent[int(cols[1])].append(int(f.parent.name))
        except (IndexError,OSError,ValueError):pass
    seen = list(pids)
    for pid in seen: seen.extend(by_parent[pid])
    rss=pss=nc=0
    for pid in seen:
        try:
            with open('/proc/%s/smaps_rollup'%pid) as fp:
                for l in fp:
                    if l.startswith('Pss:'):pss+=int(l.split()[1])
                    elif l.startswith('Rss:'):rss+=int(l.split()[1])
            nc+=1
        except (OSError,ValueError): pass
    return rss,pss,nc
def build(root,case):
    source=oldTools if case.startswith('before') else P.cwd()
    for item in tools:shutil.copyfile(source/item,root/item)
    config='vite.config.ts' if source==oldTools else 'vitest.config.ts'
    extra={'TURBO_CONCURRENCY':'2','VITEST_MAX_WORKERS':'1'}
    if source!=oldTools:extra['TURBO_CACHE_DIR']=str(out/'shared')
    if 'compile-cache' in case:extra['NODE_COMPILE_CACHE']=str(out/'node-cache')
    flags=['--configLoader=native'] if 'native' in case else []
    output=out/(root.name+'.json')
    output.unlink(missing_ok=True)
    with open(out/(root.name+'.log'),'w') as f:
        return subprocess.Popen([str(root/'node_modules/.bin/vitest'),'run','--config',config,*flags,'--reporter=json','--outputFile='+str(output),tests[root]],cwd=root/'apps/customer',env={**env,**extra},start_new_session=True,stdout=f,stderr=f)
def signature(root):
    report=json.loads((out/(root.name+'.json')).read_text())
    rows=[(f['name'].split('/apps/customer/')[-1],t['fullName'],t['status']) for f in report['testResults'] for t in f['assertionResults']]
    assert rows and report['success'] and all(n==tests[root] and s=='passed' for n,_,s in rows),rows
    return sorted(rows)
reference={}
# "cold" starts before dependencies exist, "warm" reruns in the same checkout.
for case in ('before-cold','before-warm','after-cold','after-warm','native','native-compile-cache','native-compile-cache-repeat','after-warm-repeat'):
    print('START',case,time.strftime('%T'),flush=True)
    for root in roots:
        if 'cold' in case:
            for d in root.glob('packages/*/dist'):
                assert d.is_relative_to(out)
                shutil.rmtree(d)
        (root/'cost.txt').unlink(missing_ok=True)
    before=resource.getrusage(resource.RUSAGE_CHILDREN)
    start=last=time.monotonic()
    procs=[];peak=[0,0,0];area=0;previous=0
    for batch in [roots]:
        jobs=[build(root,case) for root in batch]
        procs.extend(jobs)
        groups={p.pid for p in jobs}
        while any(p.poll() is None for p in jobs):
            values=memory(groups)
            peak=[max(x,y) for x,y in zip(values,peak)]
            now=time.monotonic()
            area+=(now-last)*(previous+values[1])/(2*1024)
            previous=values[1];last=now
            time.sleep(.25)
        for job,root in zip(jobs,batch):
            if job.wait()!=0:
                print((out/(root.name+'.log')).read_text()[-1500:])
                raise RuntimeError('build failed '+root.name)
    end=time.monotonic()
    after=resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu=after.ru_utime+after.ru_stime-before.ru_utime-before.ru_stime
    hits=[]
    for root in roots:
        log=(root/'cost.txt').read_text() if (root/'cost.txt').is_file() else ''
        m=re.search(r'Cached:\s*(\d+) cached, (\d+) total',log)
        if 'cold' in case:assert m,log[-500:]
        if m:hits.append((int(m[1]),int(m[2])))
        output=signature(root)
        if root not in reference:
            reference[root]=output
            print('TEST',tests[root],len(output))
        assert output==reference[root],(root.name,reference[root],output)
    print('RESULT',case,'cpu_s',round(cpu,2),'wall_s',round(end-start,2),'peak_rss_MiB',round(peak[0]/1024),'peak_pss_MiB',round(peak[1]/1024),'pss_MiB_s',round(area),'peak_processes',peak[2],'cache_hits',sum(h[0] for h in hits),'tasks',sum(h[1] for h in hits),'tests',sum(map(len,reference.values())),flush=True)
print('ALL_MATCH',len(reference),sum(map(len,reference.values())))

