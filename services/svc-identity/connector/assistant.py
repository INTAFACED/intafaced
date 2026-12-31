"""Python client for the same local connector, using just the standard library."""

from contextlib import contextmanager
from pathlib import Path
from subprocess import Popen, PIPE
from threading import Lock
import json


@contextmanager
def connect(origin):
    """The public pairing code comes from call("access"). Closing drops the signer."""
    entry = Path(__file__).with_name("stdio.ts")
    with Popen(["node", "--experimental-strip-types", str(entry), origin],
               stdin=PIPE, stdout=PIPE, text=True) as server:
        lock = Lock()
        sequence = 0

        def request(method, params):
            nonlocal sequence
            with lock:
                sequence += 1
                message = dict(jsonrpc="2.0", id=sequence, method=method, params=params)
                server.stdin.write(json.dumps(message, allow_nan=False) + "\n")
                server.stdin.flush()
                answer = json.loads(server.stdout.readline())
                if answer.get("id") != sequence or "result" not in answer:
                    raise ValueError("No matching answer. Check the job in the app.")
                return answer["result"]

        def call(tool, **arguments):
            reply = request("tools/call", dict(name=tool, arguments=arguments))
            return json.loads(reply["content"][0]["text"])

        try:
            request("initialize", dict(protocolVersion="2025-06-18",
                                       clientInfo=dict(name="python", version="1"),
                                       capabilities={}))
            server.stdin.write(json.dumps(dict(jsonrpc="2.0", method="notifications/initialized")) + "\n")
            server.stdin.flush()
            yield call
        finally:
            server.stdin.close()
