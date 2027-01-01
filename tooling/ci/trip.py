"""One command of a builder on this machine instead of the builder's own (.github/workflows/trip.yml). `files` makes the builder's files out of what
main has and the difference that came along, and lets nothing run unless they are the very same. `run` runs the command there and writes down what it
said, in order, its exit code, and whether it left the files as they were."""
import base64, json, lzma, os, selectors, subprocess, sys, time

ENOUGH = 20 << 20  # bytes of output that go home
OWN = ("PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG")
FOR_TESTS = ("TEST_DATABASE_URL", "REDIS_URL", "NATS_URL", "PROTOCOL_RPC_URL", "INDEXER_", "REQUIRE_POSTGRES")


def git(*a, give=None):
    return subprocess.run(["git", *a], input=give, check=True, stdout=subprocess.PIPE).stdout.decode().strip()


def files(trip):
    git("checkout", "--quiet", "--detach", trip["base"])
    git("update-ref", "refs/remotes/origin/main", trip["base"])
    if patch := lzma.decompress(base64.b64decode(trip["patch"])):
        git("apply", "--index", "--binary", "--whitespace=nowarn", give=patch)
    if git("write-tree") != trip["tree"]:
        sys.exit("These aren't the builder's files, so nothing runs.")


def run(trip, temp):
    began = time.time()
    env = {k: v for k, v in os.environ.items() if k in OWN or k.startswith(FOR_TESTS)}  # as on the builder's machine: no CI, nothing of GitHub's
    p = subprocess.Popen(trip["words"], cwd=trip["folder"], env={**env, **trip["env"]}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    ears, said, size = selectors.DefaultSelector(), [], 0
    for n, pipe in (1, p.stdout), (2, p.stderr):
        ears.register(pipe, selectors.EVENT_READ, n)
    while ears.get_map():
        for key, _ in ears.select():
            part = os.read(key.fd, 65536)
            if not part:
                ears.unregister(key.fileobj)
                continue
            size += len(part)
            if size < ENOUGH:
                said.append([key.data, base64.b64encode(part).decode()])
    code, took = p.wait(), time.time() - began
    git("add", "-A")
    answer = {"id": trip["id"], "tree": trip["tree"], "code": code, "took": took, "said": said, "whole": size < ENOUGH, "same": git("write-tree") == trip["tree"]}
    with open(f"{temp}/answer.json", "w") as f:
        json.dump(answer, f)
    print(f"Its exit code is {code}, after {took:.0f} s.")


if __name__ == "__main__":
    with open(sys.argv[2] + "/trip.json") as f:
        trip = json.load(f)
    files(trip) if sys.argv[1] == "files" else run(trip, sys.argv[2])
