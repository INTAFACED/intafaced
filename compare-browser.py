import os, time, resource, subprocess, pathlib, statistics
from collections import defaultdict
samples=defaultdict(list)
for variant in ['separate','shared','shared','separate','separate','shared']:
    before=resource.getrusage(resource.RUSAGE_CHILDREN)
    t=time.monotonic()
    p=subprocess.Popen(['node','compare-browser.mjs',variant],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    for s in p.stdout:
        print(s.strip())
        if s.strip()=='READY':break
    else:raise RuntimeError('benchmark did not reach both views')
    elapsed=time.monotonic()-t
    ppids=defaultdict(list)
    for f in pathlib.Path('/proc').glob('[0-9]*/stat'):
        try:ppids[int(f.read_text().rsplit(')',1)[-1].split()[1])].append(int(f.parent.name))
        except (OSError,ValueError):pass
    pids=[p.pid]
    for pid in pids:pids.extend(ppids[pid])
    pss=0
    for pid in pids:
        with open(f'/proc/{pid}/smaps_rollup') as f:
            pss+=sum(int(l.split()[1]) for l in f if l.startswith('Pss:'))
    p.communicate('go\n',timeout=20)
    assert p.returncode==0
    after=resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu=after.ru_utime+after.ru_stime-before.ru_utime-before.ru_stime
    cost=[round(cpu,3),round(pss/1024,1),len(pids),round(elapsed,2)]
    print('COST',variant,*cost,flush=True)
    samples[variant].append(cost)
for k,rows in samples.items():print('MEDIAN',k,*map(statistics.median,zip(*rows)))
