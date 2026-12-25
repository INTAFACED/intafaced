# Disposable probe. Only fixed labels and numeric durations reach stdout.
import re
import subprocess
import sys
import time

def report(label, seconds):
    if 0 <= seconds < 7200:
        print(f"STAGE {label} {seconds:.3f}s", flush=True)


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
events()
