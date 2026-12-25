# A one-off comparison for the public customer dependency build.
import os, re, time, pathlib, subprocess, resource, hashlib, shutil, statistics, sys
from collections import defaultdict

P = pathlib.Path
out = P(os.environ["RUNNER_TEMP"]) / 'ten-builds'
out.mkdir()
env = {**os.environ, 'INTAFACED_LOCAL_JOBS':'2','PNPM_MAX_WORKERS':'2','GOMAXPROCS':'2','RAYON_NUM_THREADS':'2','TURBO_TELEMETRY_DISABLED':'1'}
env.pop('CI',None)
roots = [out / f'w{i}' for i in range(10)]
def provision(root,ref):
    subprocess.run(['git','worktree','add','-q','--detach',str(root),ref],check=True)
    for d in [P('node_modules'),*P.cwd().glob('*/*/node_modules')]:
        if d.is_absolute(): d = d.relative_to(P.cwd())
        if (root / d.parent / 'package.json').is_file():
            subprocess.run(['cp','-al',str(d),str(root/d)],check=True)
    binary=root/'node_modules/.bin/turbo'
    binary.rename(binary.with_name('turbo-real'))
    binary.write_text('#!/bin/bash\nset -o pipefail\n"$(dirname "$0")/turbo-real" "$@" | tee "$RUNNER_TEMP/$CASE.txt"\n')
    binary.chmod(0o755)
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
cases=['alerts','all-of-it','card/facts','command/buy','command/command','command/rows','cover','desk-entry','distance','ended']
def build(root,cache):
    with open(out/(root.name+'.log'),'w') as f:
        return subprocess.Popen(['node','tooling/check.mjs'],cwd=root,env={**env,'TURBO_CACHE_DIR':str(out/cache),'CASE':root.name},start_new_session=True,stdout=f,stderr=f)
def signature(root):
    files=sorted(x for x in root.glob('packages/*/dist/**/*') if x.is_file())
    assert len(files)>500
    h=hashlib.sha256()
    for f in files:
        h.update(str(f.relative_to(root)).encode()+b'\x00')
        h.update(hashlib.sha256(f.read_bytes()).digest())
    return len(files),h.hexdigest()
reference=None
for case,ref in [('before','HEAD~2'),('after','HEAD~1')]:
    subprocess.run(['git','update-ref','refs/remotes/origin/main',ref],check=True)
    roots=[out/(case+str(i)) for i in range(10)]
    cache=case
    for root,test in zip(roots,cases):
        provision(root,ref)
        with open(root/('apps/customer/src/next/base/'+test+'.test.ts'),'a') as f:f.write('\n// Check timing.\n')
    for temperature in ['cold','cached']:
        if temperature=='cached':
            for root in roots:
                for d in root.glob('packages/*/dist'):
                    assert d.is_relative_to(out)
                    shutil.rmtree(d)
        before=resource.getrusage(resource.RUSAGE_CHILDREN)
        start=last=time.monotonic()
        procs=[];peak=[0,0,0];area=0;previous=0
        for batch in [roots]:
            jobs=[build(root,cache) for root in batch]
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
            result=(out/(root.name+'.log')).read_text()
            print('CHECK',case,temperature,root.name,result[-550:])
            assert '✔' in result and not 'not finished' in result and 'types customer' in result and 'build of what it depends on' in result and 'tests '+cases[roots.index(root)].split('/')[-1]+'.test.ts' in result and 'lint' in result
            log=(P(os.environ["RUNNER_TEMP"])/(root.name+'.txt')).read_text()
            m=re.search(r'Cached:\s*(\d+) cached, (\d+) total',log)
            assert m,log[-500:]
            hits.append((int(m[1]),int(m[2])))
            output=signature(root)
            if reference is None:reference=output
            assert output==reference,(root.name,reference,output)
        print('RESULT',case,temperature,'cpu_s',round(cpu,2),'wall_s',round(end-start,2),'peak_rss_MiB',round(peak[0]/1024),'peak_pss_MiB',round(peak[1]/1024),'pss_MiB_s',round(area),'peak_processes',peak[2],'cache_hits',sum(h[0] for h in hits),'tasks',sum(h[1] for h in hits),'files_per_checkout',reference[0],flush=True)
print('ALL_MATCH',reference)

root=roots[0]
source=root/'packages/safe-regex/src/index.ts'
source.write_text(source.read_text()+'\nexport const changedForTiming = 123;\n')
assert build(root,'after').wait()==0,(out/(root.name+'.log')).read_text()[-900:]
assert 'changedForTiming' in (root/'packages/safe-regex/dist/index.js').read_text()
source.write_text(source.read_text()+'\nexport const brokenForTiming: number = "no";\n')
assert build(root,'after').wait()!=0
assert 'TS2322' in (out/(root.name+'.log')).read_text()
print('CHANGED_SOURCE rebuilt, compiler error TS2322 preserved')

