# Disposable probe. Only fixed labels and numeric durations reach stdout.
import re
import subprocess
import sys
import time

def report(label, seconds):
    if 0 <= seconds < 7200:
        print(f"STAGE {label} {seconds:.3f}s", flush=True)


def image(file):
    label = {'Dockerfile':'node', 'crates/svc-ledger/Dockerfile':'ledger', 'crates/svc-bank/Dockerfile':'bank'}[file]
    begin = time.monotonic()
    patterns = [
        ('install', r'RUN pnpm install'),
        ('compile', r'RUN pnpm exec turbo run build'),
        ('compile', r'cargo build|RUN --mount=type=cache|\[build 5/5\] RUN'),
        ('runtime-copy', r'COPY .*?/app /app'),
        ('sources', r'COPY (?:--chown=\S+ )?\. \.'),
        ('system', r'RUN apt-get'),
        ('setup', r'RUN corepack'),
        ('context', r'load build context'),
        ('pull', r'\] FROM '),
    ]
    p = subprocess.Popen(['docker','buildx','build','--progress=plain','--output','type=cacheonly','--file',file,'.'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    names = {}
    for raw in p.stdout:
        line=raw.decode('utf8','replace').strip()
        stage=re.match(r'^#(\d+) \[',line)
        if stage:
            for key,pattern in patterns:
                if re.search(pattern,line):
                    names[stage[1]]=key
                    break
        done=re.fullmatch(r'#(\d+) DONE ([0-9.]+)s',line)
        if done and done[1] in names:
            report(label+'-'+names.pop(done[1]),float(done[2]))
    if p.wait()==0:
        report(label+'-total',time.monotonic()-begin)


def events():
    begin=time.time()
    p=subprocess.Popen(['docker','events','--filter','type=container','--filter','label=com.docker.compose.project=intafaced-tester-journey','--format','{{.TimeNano}} {{.Action}} {{index .Actor.Attributes "com.docker.compose.service"}}'], stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    first=None
    starts={}
    for raw in p.stdout:
        parts=raw.decode('utf8','replace').strip().split()
        if len(parts)<3 or not parts[0].isdigit():continue
        t=int(parts[0])/1e9
        service=parts[-1]
        action=parts[1]
        if first is None and action=='create':
            first=t
            report('walk-to-first-create',first-begin)
        if action=='start':
            starts[service]=t
            if service=='seed' and first:
                report('first-create-to-seed',t-first)
        if service in ('migrate','svc-bank-migrate','svc-ledger-migrate','seed') and action=='die' and service in starts:
            report(service,t-starts.pop(service))
            if service=='seed':break
        if first and service in ('postgres','svc-identity','svc-ledger','svc-edge','svc-bank','svc-trade') and parts[1:3]==['health_status:','healthy']:
            report('up-'+service,t-first)
    p.terminate()
    p.wait()


if sys.argv[1]=='events':
    events()
else:
    image(sys.argv[1])
