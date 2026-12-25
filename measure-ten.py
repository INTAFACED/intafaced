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
changed=P('tooling/scripts/ensure-built.mjs')
shutil.copyfile(changed,out/'changed')
(out/'original').write_bytes(subprocess.check_output(['git','show','HEAD~2:tooling/scripts/ensure-built.mjs']))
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
def build(root,cache):
    with open(out/(root.name+'.log'),'w') as f:
        return subprocess.Popen(['node','--input-type=module','-e',"""
          import path from 'node:path';
          import {ensureBuilt} from './tooling/scripts/ensure-built.mjs';
          await ensureBuilt(path.resolve('apps/customer'), ['test']);
        """],cwd=root,env={**env,'TURBO_CACHE_DIR':str(out/cache)},start_new_session=True,stdout=f,stderr=f)
def signature(root):
    files=sorted(x for x in root.glob('packages/*/dist/**/*') if x.is_file())
    assert len(files)>500
    h=hashlib.sha256()
    for f in files:
        h.update(str(f.relative_to(root)).encode()+b'\x00')
        h.update(hashlib.sha256(f.read_bytes()).digest())
    return len(files),h.hexdigest()
reference=None
for case in ('before','after','before-warm','after-warm','after-repeat','before-repeat'):
    for root in roots:
        for d in root.glob('packages/*/dist'):
            assert d.is_relative_to(out)
            shutil.rmtree(d)
    cache=case.removesuffix('-warm')+'-cache'
    for root in roots:
        shutil.copyfile(out/('original' if case.startswith('before') else 'changed'),root/'tooling/scripts/ensure-built.mjs')
        (root/'cost.txt').unlink(missing_ok=True)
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
        log=(root/'cost.txt').read_text()
        m=re.search(r'Cached:\s*(\d+) cached, (\d+) total',log)
        assert m,log[-500:]
        hits.append((int(m[1]),int(m[2])))
        output=signature(root)
        if reference is None:reference=output
        assert output==reference,(root.name,reference,output)
    print('RESULT',case,'cpu_s',round(cpu,2),'wall_s',round(end-start,2),'peak_rss_MiB',round(peak[0]/1024),'peak_pss_MiB',round(peak[1]/1024),'pss_MiB_s',round(area),'peak_processes',peak[2],'cache_hits',sum(h[0] for h in hits),'tasks',sum(h[1] for h in hits),'files_per_checkout',reference[0],flush=True)
print('ALL_MATCH',reference)

# Both checkouts have the same HEAD and targets, but only one has a broken build script.
import json
for root in roots[:2]:
    d=root/'packages/contracts/dist'
    assert d.is_relative_to(out)
    shutil.rmtree(d)
package=roots[1]/'packages/contracts/package.json'
manifest=json.loads(package.read_text())
manifest['scripts']['build']='echo EXPECTED_FAILURE >&2 && exit 42'
package.write_text(json.dumps(manifest))
for root in roots[:2]:shutil.copyfile(out/'changed',root/changed)
jobs=[build(root,'after-cache') for root in roots[:2]]
codes=[p.wait() for p in jobs]
assert codes[0]==0 and codes[1]!=0,codes
assert 'EXPECTED_FAILURE' in (out/'w1.log').read_text()
assert signature(roots[0])==reference
print('FAILURE_PROPAGATED',codes)

