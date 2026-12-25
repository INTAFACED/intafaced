# Stand-in with deliberately fragmented history, entirely on the disposable runner.
import subprocess as sp, os, resource, time, pathlib, statistics, hashlib
P=pathlib.Path
def git(*args, **kwargs):
    return sp.check_output(['git',*args],**kwargs)
print(git('--version').decode().strip())
repo=P(os.environ['RUNNER_TEMP'])/'git-reads'
repo.mkdir()
os.chdir(repo)
git('init','-q','-b','sample')
stream=[]
for i in range(1700):
    stream.extend(['commit refs/heads/sample',f'committer Example <git@example.org> {1650000000+i} +0000','data 1','x',f'M 100644 inline dir-{i%19}/file-{i%263}','data 7',f'{i:07d}','','checkpoint'])
git('-c','fastimport.unpacklimit=0','-c','transfer.unpacklimit=0','fast-import','--quiet',input=('\n'.join(stream)+'\ndone\n').encode())
packs=lambda:len(list(P('.git/objects/pack').glob('*.pack')))
print('PACKS',packs())
assert packs()>=1600
git('checkout','-q','-f','sample')
git('branch','recent','HEAD~5')
git('branch','baseline','HEAD~400')
git('commit-graph','write','--reachable')
git('update-ref','refs/heads/work-1','HEAD~105')
git('pack-refs','--all')
git('status','--porcelain')
def cpu():
    r=resource.getrusage(resource.RUSAGE_CHILDREN)
    return r.ru_utime+r.ru_stime
def commands():
    return {'recent':('rev-list','--left-right','--count','HEAD...recent'),
            'history':('rev-list','--count','baseline..HEAD'),
            'refs':('for-each-ref','--format=%(refname) %(objectname) %(subject)','refs/heads'),
            'names':('diff','--name-only','HEAD~25','HEAD'),
            'lookup':('cat-file','-t','HEAD'),
            'status':('status','--porcelain','-b')}
seen={}
def measure(tag,opts,n=6):
    elapsed=[]
    for name,cmd in commands().items():
        base=cpu(); at=time.monotonic()
        for _ in range(n):
            x=git(*opts,*cmd)
            assert x==seen.setdefault(name,x)
        elapsed.append((round((cpu()-base)*1000/n,2),round((time.monotonic()-at)*1000/n,2)))
    print('RESULT',tag,'CPU+wall ms',elapsed,'sum',round(sum(e[0] for e in elapsed),2))
print('ORDER',list(commands()))
measure('before',[])
base=cpu()
git('multi-pack-index','write')
print('INDEX',round(1000*(cpu()-base),2),'CPU ms',P('.git/objects/pack/multi-pack-index').stat().st_size,'bytes')
git('multi-pack-index','verify')
measure('after',[])
measure('after-repeat',[])
measure('before-repeat',['-c','core.multiPackIndex=false'])
print('ALL_MATCH',len(seen),'pack files',packs())
# Measure the app's public working tree separately. Leave the checkout and hooks intact.
os.chdir(os.environ['GITHUB_WORKSPACE'])
checks=[('status','--porcelain','--branch'),('diff','--stat','HEAD','--'),('diff','--name-only','--'),('ls-files','--modified')]
source={k:git(*k) for k in checks}
def compare(name,opts,repeat=8):
    prefix=['-c','core.untrackedCache=true','-c','feature.manyFiles=true',*opts]
    for k in checks:assert git(*prefix,*k)==source[k]
    t=time.monotonic()
    before=cpu()
    for _ in range(repeat):
        for k in checks:assert git(*prefix,*k)==source[k]
    print('RESULT',name,'app four commands, mean CPU ms',round(1000*(cpu()-before)/repeat,2),'wall ms',round(1000*(time.monotonic()-t)/repeat,2))
for i in range(2):
    for tag,flags in [('standard',[]),('no-preload',['-c','core.preloadIndex=false']),('one-index-thread',['-c','index.threads=1']),('both',['-c','core.preloadIndex=false','-c','index.threads=1'])][::1-2*i]:
        compare(tag,flags)
print('ALL_MATCH app',len(checks))

