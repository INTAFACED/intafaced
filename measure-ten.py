from pathlib import Path
import os, subprocess, time, resource, hashlib, statistics
d=Path(os.environ['RUNNER_TEMP'])/'searches'
d.mkdir()
jobs=[('venue','apps/customer/src'),('trade','packages'),('wallet','apps/customer'),('listing','services'),('order','services/svc-trade'),('quote','apps/customer/src/next'),('schema','packages/contracts'),('Live','apps/customer/src'),('funding','services'),('market','packages')]
roots=[d/str(k) for k in range(10)]
for root in roots:
 subprocess.run(['git','worktree','add','--quiet','--detach',str(root),'HEAD^'],check=True)
print('FIXTURES',subprocess.check_output(['git','version'],text=True).strip(),os.cpu_count(),'cpus',len(roots),'worktrees')
seen={}
def run(label,threads,scope,solos=False,repeat=3):
 before=resource.getrusage(resource.RUSAGE_CHILDREN)
 t=start=time.monotonic()
 peak=nmax=0
 area=last=0
 out={}
 for round in range(repeat):
  producers=[]
  for k in (range(1) if solos else range(len(roots))):
   key,where=jobs[k]
   config=['-c','grep.threads='+str(threads)] if threads else []
   if scope=='wide':args=['grep','--no-color','-n','-I','-E',key+'[A-Z][A-Za-z]*','--','*.ts','*.tsx','*.mjs']
   elif scope=='paths':args=['grep','--no-color','-n','-F',key,'--',where]
   else:args=['grep','--no-color','-n','-F',key,'--','apps/customer/src/next/live']
   f=d/(str(k)+'.txt')
   with f.open('wb') as w:
    producers.append(subprocess.Popen(['git',*config,*args],stdout=w,cwd=roots[k]))
   out[(scope,k)]=f
  while any(p.poll() is None for p in producers):
   mem=n=0
   for p in producers:
    try:
     base=Path('/proc')/str(p.pid)
     n+=int((base/'stat').read_text().rsplit(')',1)[1].split()[17])
     mem+=next(int(x.split()[1]) for x in (base/'smaps_rollup').read_text().splitlines() if x.startswith('Pss:'))
    except (OSError,StopIteration,IndexError):pass
   nmax=max(n,nmax); peak=max(peak,mem)
   now=time.monotonic()
   area+=(now-t)*(mem+last)/2048
   last=mem;t=now
   time.sleep(.008 if solos else .018)
  for p in producers: assert p.wait() in [0,1]
 wall=time.monotonic()-start
 after=resource.getrusage(resource.RUSAGE_CHILDREN)
 cpu=after.ru_utime+after.ru_stime-before.ru_utime-before.ru_stime
 for test,f in out.items():
  result=hashlib.sha256(f.read_bytes()).digest()
  assert seen.setdefault(test,result)==result
 print('RESULT',label,threads,scope,len(out),repeat,round4(cpu),round4(wall),round4(peak/1024),round4(area),nmax,sum(f.stat().st_size for f in out.values()))
def round4(n):return round(n,4)
for scope in ['paths','wide','small']:
 run('prime',0,scope,repeat=1)
 for sweep,values in enumerate([[12,2,1,8,0],[0,8,1,2,12]]):
  for size in values:run('many'+str(sweep),size,scope,repeat=2)
 if scope=='small':continue
 for size in [12,2,1,0]:run('solo',size,scope,True,5)
print('ALL_MATCH',len(seen))
