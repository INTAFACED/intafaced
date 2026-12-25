import json, os, time, pathlib, subprocess, resource, re
from collections import defaultdict
P=pathlib.Path
out=P(os.environ['RUNNER_TEMP'])
root=P.cwd()
app=root/'apps/customer'
path=P('apps/customer/src/next/wall.test.ts')
after=path.read_text()
before=subprocess.check_output(['git','show','HEAD~3:'+str(path)],text=True)
middle=subprocess.check_output(['git','show','HEAD~2:'+str(path)],text=True)
assert middle[middle.index('describe('):]==before[before.index('describe('):]
direct=middle[:middle.index('/** Record preorder')]+middle[middle.index('function plant('):]
direct=direct.replace('walk: fileWalk(program),','walk: (visit: Visitor) => walkAst(program, visit),')
assert after[after.index('describe('):]==before[before.index('describe('):]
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

def run(label,source):
    path.write_text(source)
    output=out/(label+'.json')
    start=last=time.monotonic()
    prev=area=peak=0
    r=resource.getrusage(resource.RUSAGE_CHILDREN)
    proc=subprocess.Popen([str(root/'node_modules/.bin/vitest'),'run','src/next/wall.test.ts','--reporter=json','--outputFile='+str(output)],cwd=app)
    while proc.poll() is None:
        pss=memory([proc.pid])[1]/1024
        peak=max(peak,pss)
        now=time.monotonic()
        area+=(now-last)*(prev+pss)/2
        last=now
        prev=pss
        time.sleep(.075)
    s=resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu=s.ru_utime+s.ru_stime-r.ru_utime-r.ru_stime
    elapsed=time.monotonic()-start
    report=json.loads(output.read_text())
    rows=[(t['fullName'],t['status']) for f in report['testResults'] for t in f['assertionResults']]
    failed=[n for n,status in rows if status=='failed']
    print('RESULT',label,'cpu',round(cpu,2),'wall',round(elapsed,2),'peakPSSMiB',round(peak),'MiBsec',round(area),'tests',len(rows),'failed',len(failed))
    assert len(rows)==25 and all(s in ('passed','failed') for n,s in rows),rows
    if label.startswith('fault'):
        assert proc.returncode==1 and not report['success'] and len(failed)==20,failed
    else:
        if failed: print('FAIL',failed)
        assert proc.returncode==0 and report['success'] and not failed
    if failed:
        messages={}
        for f in report['testResults']:
            for t in f['assertionResults']:
                if t['status']!='failed': continue
                (m,)=t['failureMessages']
                msg=re.split(r'\n\s+at ',m)[0].strip()
                assert 'AssertionError' in msg and 'expected' in msg.lower() and '[]' in msg, (t['fullName'],m[:350])
                messages[t['fullName']]=msg
                print('ASSERTION',label,t['fullName'],msg.replace('\n',' ')[:170])
        assert len(messages)==20
        return messages
    return sorted(rows)

# Capture the already-existing temporary planted files once in the warmup only.
target=out/'wall-fixtures.jsonl'
start=before.index("  it('forbids inline fresh-object")
assert len(re.findall(r'const fault = plant\(',before[start:]))==17
warm=before.replace('  planted.push(dir);','  planted.push(dir); writeFileSync('+json.dumps(str(target))+r",JSON.stringify(files)+'\n',{flag:'a'});")
ref=run('warmup',warm)
for label,source in [('before1',before),('direct1',direct),('middle1',middle),('after1',after),('after2',after),('middle2',middle),('direct2',direct),('before2',before)]:
    assert run(label,source)==ref
for n,s in ref: print("PASSED",n)
# Repeat against the production root of this throwaway checkout with all 17 sets of faults.
samples=[json.loads(v) for v in target.read_text().splitlines()][-17:]
assert len(samples)==17
merged=defaultdict(list)
for sample in samples:
    for name,body in sample.items():merged[name].append(body)
merged['ui/glass/dialog-example.tsx'].append('export const X = () => <dialog>Play money\u3000here</dialog>;')
backups={}
try:
    for name,lines in merged.items():
        f=path.parent/name
        assert f.resolve().is_relative_to(path.parent.resolve()) and f!=path
        backups[f]=f.read_bytes() if f.exists() else None
        f.parent.mkdir(exist_ok=True,parents=True)
        f.write_text('\n'.join(lines))
    ref=run('fault-before',before)
    for label,source in [('middle',middle),('after',after)]:
        current=run('fault-'+label,source)
        for name in ref: assert ref[name]==current[name],(name,ref[name][:550],current[name][:550])
    print('ALL_MATCH 25 clean cases, 20 matching failure messages from assertions on each version')
finally:
    for f,original in backups.items():
        if original is None:f.unlink()
        else:f.write_bytes(original)
    path.write_text(after)

