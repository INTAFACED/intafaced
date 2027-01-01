import base64, json, lzma, os, selectors, subprocess, sys, time
temp, trip = sys.argv[2], json.load(open(sys.argv[3])); git = lambda *a, give=None: subprocess.run(["git", *a], input=give, check=True, stdout=subprocess.PIPE).stdout.decode().strip()
if sys.argv[1] == "files":   # the very same files as there, or nothing runs
    git("checkout", "--quiet", "--detach", trip["base"]); git("update-ref", "refs/remotes/origin/main", trip["base"])
    if patch := lzma.decompress(base64.b64decode(trip["patch"])): git("apply", "--index", "--binary", "--whitespace=nowarn", give=patch)
    sys.exit(0 if git("write-tree") == trip["tree"] else "not the same files")
t = time.time(); env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG") or k.startswith(("TEST_DATABASE_URL", "REDIS_URL", "NATS_URL", "PROTOCOL_RPC_URL", "INDEXER_", "REQUIRE_POSTGRES"))}
p = subprocess.Popen(trip["words"], cwd=trip["folder"], env={**env, **trip["env"]}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
s, said, size = selectors.DefaultSelector(), [], 0
for n, f in (1, p.stdout), (2, p.stderr): s.register(f, selectors.EVENT_READ, n)
while s.get_map():
    for k, _ in s.select():
        b = os.read(k.fd, 65536)
        if not b: s.unregister(k.fileobj); continue
        size += len(b)
        if size < 20 << 20: said.append([k.data, base64.b64encode(b).decode()])
code, took = p.wait(), time.time() - t; git("add", "-A")
json.dump({"id": trip["id"], "tree": trip["tree"], "code": code, "said": said, "whole": size < 20 << 20, "same": git("write-tree") == trip["tree"], "touched": git("diff", "--name-only", trip["tree"], "--")[:500], "took": took, "before": t - float(open(temp + "/t0").read())}, open(temp + "/answer.json", "w"))
print("code", code, "after", round(took), "s")
