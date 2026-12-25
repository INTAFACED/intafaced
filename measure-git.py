# Same public tree in ten scratch directories. Check status and diff for
# staged, unstaged and new files. The second pass allows optional index updates.
from pathlib import Path
import os,time,subprocess as sp,resource,statistics
env={**os.environ,'GIT_OPTIONAL_LOCKS':'0'}
roots=[Path(os.environ['RUNNER_TEMP'])/f'wt{i}' for i in range(10)]
def git(root,*args):
    return sp.check_output(['git',*args],cwd=root)
for k,v in [('core.untrackedCache','true'),('feature.manyFiles','true')]:
    git('.','config',k,v)
for i,r in enumerate(roots):
    git('.','worktree','add','-q','--detach',str(r),'HEAD')
    (r/'changed.md').write_text('staged '+str(i))
    git(r,'add','changed.md')
    (r/'changed.md').write_text('edited '+str(i))
    (r/'new.md').write_text('new '+str(i))
    with open(r/'README.md','a') as f:f.write('edited '+str(i))
    git(r,'status','--porcelain')
commands=[('status','--porcelain=v2','--branch','--untracked-files=all'),('diff','--stat','HEAD','--'),('diff','--name-status','--'),('ls-files','--modified')]
expected={(r,k):git(r,*k) for r in roots for k in commands}
assert all(b'new.md' in expected[r,commands[0]] and b'changed.md' in expected[r,commands[0]] and b'README.md' in expected[r,commands[0]] for r in roots)
def cpu():
    u=resource.getrusage(resource.RUSAGE_CHILDREN)
    return u.ru_utime+u.ru_stime
def batch(n,preload,threads):
    at=time.monotonic();start=cpu();peakThreads=peakRss=0
    for k in commands:
        jobs={r:sp.Popen(['git','-c','core.preloadIndex='+preload,*k],cwd=r,env=env,stdout=sp.PIPE) for r in roots[:n]}
        if threads:
            while any(j.poll() is None for j in jobs.values()):
                count=rss=0
                for j in jobs.values():
                    try:
                        f=Path(f'/proc/{j.pid}/stat').read_text().rsplit(')',1)[1].split()
                        count+=int(f[17])
                        rss+=int(f[21])
                    except (OSError,IndexError):pass
                peakThreads=max(peakThreads,count)
                peakRss=max(peakRss,rss)
                time.sleep(.0007)
        for r,j in jobs.items():
            out=j.communicate()[0]
            assert j.returncode==0 and out==expected[r,k],(r,k,j.returncode)
    return (1000*(cpu()-start),1000*(time.monotonic()-at),peakThreads,peakRss/256)
for lock in ['0','1']:
    env['GIT_OPTIONAL_LOCKS']=lock
    for n in [1,10]:
        table={'true':[], 'false':[]}
        for i in range(8):
            for val in (list(table) if i%2==0 else list(reversed(table))):
                table[val].append(batch(n,val,False))
        for val,data in table.items():
            trials=[batch(n,val,True) for _ in range(3)]
            print('RESULT optional-locks',lock,'workers',n,'preload',val,'median CPU/wall ms',*[round(statistics.median(q[j] for q in data),2) for j in [0,1]],'max sampled threads/RSS MiB',*[round(max(q[j] for q in trials),1) for j in [2,3]])
print('ALL_MATCH',len(expected),'distinct worktree and command pairs')

