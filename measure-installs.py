import json,os,pathlib,resource,shutil,subprocess,time
from collections import defaultdict
P=pathlib.Path
tmp=P(os.environ['RUNNER_TEMP'])/'measure-installs'
tmp.mkdir()
# Model local worktrees in an isolated environment. No CI credentials or server configuration.
env={x:os.environ[x] for x in ('PATH','HOME','LANG','PNPM_HOME') if x in os.environ}
env.update(PNPM_MAX_WORKERS='2',GOMAXPROCS='2',RAYON_NUM_THREADS='2',VITEST_MAX_WORKERS='1',TURBO_CONCURRENCY='2',TURBO_TELEMETRY_DISABLED='1')
print('FIXTURES',subprocess.check_output(['pnpm','--version'],env=env,text=True).strip(),shutil.disk_usage(tmp).free//(1<<20),'MiB free')
cases=['alerts','all-of-it','card/facts','command/buy','command/command','command/rows','cover','desk-entry','distance','ended']
ref={}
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

def install(root,mode):
    args=['pnpm','install','--frozen-lockfile','--ignore-scripts','--prefer-offline','--child-concurrency=2','--network-concurrency=4','--reporter=append-only']
    if mode!='standard':args+=['--config.enable-global-virtual-store=true']
    return args
def group(label,paths,cmd,overrides={}):
    first=resource.getrusage(resource.RUSAGE_CHILDREN)
    start=prev=time.monotonic()
    previous=peak=area=0
    live=[]
    for n,root in enumerate(paths):
        log=tmp/(label+str(n)+'.log')
        with log.open('w') as f:
            live.append((subprocess.Popen(cmd(root,n),cwd=root,env={**env,**overrides},stdout=f,stderr=f),log))
    while not all(p.poll()!=None for p,_ in live):
        now=time.monotonic()
        v=memory([p.pid for p,_ in live if p.poll()==None])[1]/1024
        peak=max(peak,v)
        area+=(now-prev)*(previous+v)/2
        prev=now
        previous=v
        time.sleep(.18)
    end=time.monotonic()
    last=resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu=last.ru_utime+last.ru_stime-first.ru_utime-first.ru_stime
    print('RESULT',label,'cpu',round(cpu,2),'wall',round(end-start,2),'peakPSSMiB',round(peak),'MiBsec',round(area),'nonzero',sum(p.returncode!=0 for p,_ in live))
    for p,log in live:
        if p.returncode:
            print('FAIL',log.name,log.read_text()[-900:])
            raise RuntimeError('failed '+label)
def checkout(label,n):
    roots=[tmp/(label+str(i)) for i in range(n)]
    for root in roots:subprocess.run(['git','worktree','add','-q','--detach',str(root),'HEAD'],check=True)
    return roots
def layout(root):
    return 'local' if (root/'node_modules/typescript').resolve(strict=True).is_relative_to(root) else 'central'
def verify(mode,roots):
    count=0
    for root in roots:
        for pkg in [root/'package.json',*root.glob('apps/*/package.json'),*root.glob('packages/*/package.json'),*root.glob('services/*/package.json'),*root.glob('tooling/*/package.json')]:
            j=json.loads(pkg.read_text())
            for section in ['dependencies','devDependencies']:
                for name,spec in j.get(section,{}).items():
                    if not spec.startswith('workspace:'):continue
                    real=(pkg.parent/'node_modules'/name).resolve(strict=True)
                    assert real.is_relative_to(root),(pkg,name,real)
                    count+=1
    print('LAYOUT',mode,'local links',count,'root tool layouts',sorted(set(map(layout,roots))),'distinct typescript folders',len(set((r/'node_modules/typescript').resolve() for r in roots)))
    assert count>0
# Warm tarball store from the checkout step. Compare setup's CI=1 and interactive installs.
setup=checkout('setup',1)
group('setup-option',setup,lambda root,n:install(root,'shared'),{'CI':'1'})
print('SETUP_OPTION',layout(setup[0]))
for mode in ['standard','shared']:
    prime=checkout(mode+'seed',1)
    group(mode+'-first',prime,lambda root,n:install(root,mode))
    roots=checkout(mode,10)
    group(mode+'-ten',roots,lambda root,n:install(root,mode))
    verify(mode,roots)
    assert all(layout(r)==('local' if mode=='standard' else 'central') for r in roots),mode
    def check(root,n):
        return [str(root/'node_modules/.bin/vitest'),'run','src/next/base/'+cases[n]+'.test.ts','--reporter=json','--outputFile='+str(tmp/(mode+str(n)+'.json'))]
    group(mode+'-tests',[root/'apps/customer' for root in roots],lambda app,n:check(app.parent.parent,n),{'TURBO_CACHE_DIR':str(tmp/(mode+'-turbo'))})
    for n in range(10):
        data=json.loads((tmp/(mode+str(n)+'.json')).read_text())
        rows=sorted((f['name'].split('/apps/customer/')[-1],t['fullName'],t['status']) for f in data['testResults'] for t in f['assertionResults'])
        assert data['success'] and rows and all(s=='passed' and path=='src/next/base/'+cases[n]+'.test.ts' for path,name,s in rows)
        assert ref.setdefault(n,rows)==rows
        print('PASSED',mode,cases[n],len(rows))
    print('FREE',shutil.disk_usage(tmp).free//(1<<20))
    for root in roots+prime:
        subprocess.run(['git','worktree','remove','--force',str(root)],check=True)
print('ALL_MATCH',len(ref),'test commands',sum(map(len,ref.values())),'cases')

