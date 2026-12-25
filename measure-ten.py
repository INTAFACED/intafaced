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
print('FIXTURES',len(roots),'at',subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),flush=True)
def memory(pids):
    # Every launched build starts a separate process group. Exclude the measurement driver.
    rss=pss=nc=0
    for f in P('/proc').glob('[0-9]*/stat'):
        try:
            cols=f.read_text().rsplit(')',1)[1].split()
            if int(cols[2]) not in pids:continue
            rss+=int(cols[21])*4
            nc+=1
            with (f.parent/'smaps_rollup').open() as fp:
                pss+=sum(int(l.split()[1]) for l in fp if l.startswith('Pss:'))
        except (IndexError,OSError,ValueError):pass
    return rss,pss,nc
def build(root,cache):
    with open(out/(root.name+'.log'),'w') as f:
        return subprocess.Popen(['node_modules/.bin/turbo','run','build','--concurrency=2','--filter=@intafaced/customer^...'],cwd=root,env={**env,'TURBO_CACHE_DIR':str(out/cache)},start_new_session=True,stdout=f,stderr=f)
def signature(root):
    files=sorted(x for x in root.glob('packages/*/dist/**/*') if x.is_file())
    assert len(files)>500
    h=hashlib.sha256()
    for f in files:
        h.update(str(f.relative_to(root)).encode()+b'\x00')
        h.update(hashlib.sha256(f.read_bytes()).digest())
    return len(files),h.hexdigest()
reference=None
for case in ('cold','warm','leader'):
    for root in roots:
        for d in root.glob('packages/*/dist'):
            assert d.is_relative_to(out)
            shutil.rmtree(d)
    cache='cache1' if case!='leader' else 'cache2'
    before=resource.getrusage(resource.RUSAGE_CHILDREN)
    start=last=time.monotonic()
    procs=[];peak=[0,0,0];area=0;previous=0
    for batch in ([roots[:1],roots[1:]] if case=='leader' else [roots]):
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
        log=(out/(root.name+'.log')).read_text()
        m=re.search(r'Cached:\s*(\d+) cached, (\d+) total',log)
        assert m,log[-500:]
        hits.append((int(m[1]),int(m[2])))
        output=signature(root)
        if reference is None:reference=output
        assert output==reference,(root.name,reference,output)
    print('RESULT',case,'cpu_s',round(cpu,2),'wall_s',round(end-start,2),'peak_rss_MiB',round(peak[0]/1024),'peak_pss_MiB',round(peak[1]/1024),'pss_MiB_s',round(area),'peak_processes',peak[2],'cache_hits',sum(h[0] for h in hits),'tasks',sum(h[1] for h in hits),'files_per_checkout',reference[0],flush=True)
print('ALL_MATCH',reference)
