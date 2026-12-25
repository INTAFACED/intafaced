import os, subprocess as sp, resource, time, json, statistics, shutil
from pathlib import Path
from hashlib import sha256
def git(*a):
    return sp.check_output(['git',*a],text=True).strip()
exe='node_modules/.bin/prettier'
tmp=Path(os.environ['RUNNER_TEMP'])
new=['--cache','--cache-location=node_modules/.cache/prettier-write']
cache=Path('node_modules/.cache/prettier-write')
def fmt(files, cached, expect=0):
    cmd=[exe,'--write',*(new if cached else []),'--log-level','warn',*files]
    log=tmp/'used'
    rc=sp.run(['/usr/bin/time','-f','%U %S %e %M','-o',str(log),*cmd],capture_output=True,text=True)
    if rc.returncode!=expect:
        print(rc.stdout[-200:],rc.stderr[:300])
        raise AssertionError((rc.returncode,expect))
    user,system,elapsed,peak=map(float,log.read_text().split())
    return [round(user+system,3),elapsed,round(peak/1024,1)]
def digest(files):
    return sha256(b''.join(Path(f).read_bytes() for f in files)).hexdigest()
def mean(metrics):
    return [round(statistics.mean(xs),3) for xs in zip(*metrics)]
for count in [1,4,12]:
    files=[s for s in git('diff','--name-only',f'HEAD~{count}','HEAD','--','*.ts','*.tsx','*.mjs').splitlines() if Path(s).is_file()]
    print('FILES',count,len(files),sum(Path(f).stat().st_size for f in files))
    saved={f:Path(f).read_bytes() for f in files}
    results={x:[] for x in (True,False)}
    for key in [False,True,True,False]:
        cache.unlink(missing_ok=True)
        for f,data in saved.items(): Path(f).write_bytes(data)
        times=[]
        for turn in range(3):
            if turn==2:
                with open(files[0],'a') as f: f.write('\n\n\n//one more edit    \n\n')
            times.append(fmt(files,key))
            if len(results[False])==0:
                if turn==0: ref=[]
                ref.append(digest(files))
            assert digest(files)==ref[turn]
        results[key].append(times)
    for turn in range(3):
        print('TIMING',len(files),turn,'before',mean([row[turn] for row in results[False]]),'after',mean([row[turn] for row in results[True]]))
    print('IDENTICAL',len(files),len(ref),len(results[True])+len(results[False]))
    for f,data in saved.items(): Path(f).write_bytes(data)
p=Path('format-proof.ts')
p.write_text("const a = 'x';\n")
fmt([p],True)
meta=p.stat()
p.write_text("const a=  'x';\n")
assert meta.st_size==p.stat().st_size
os.utime(p,ns=(meta.st_atime_ns,meta.st_mtime_ns))
fmt([p],True)
assert p.read_text()=="const a = 'x';\n"
print('SAME_LENGTH_AND_TIME formatted')
cfg=Path('.prettierrc.json')
saved=cfg.read_text()
cfg.write_text(json.dumps({**json.loads(saved),'singleQuote':False}))
fmt([p],True)
assert p.read_text()=='const a = "x";\n'
cfg.write_text(saved)
fmt([p],True)
assert p.read_text()=="const a = 'x';\n"
print('CONFIG both changes respected')
p.write_text("const a = ;\n")
for k in [False,True]:fmt([p],k,2)
print('BAD_SYNTAX both refused')
p.unlink()
assert not git('status','--porcelain')

