"""Speaks to the Safari of an iPhone simulator as the Mac's own Web Inspector does: one JSON message a line, in and out.

Safari's socket takes binary property lists behind four bytes of length. Python has them built in.
"""
import json
import plistlib
import socket
import struct
import sys
import threading

line = socket.socket(socket.AF_UNIX)
line.connect(sys.argv[1])


def plain(x):
    if isinstance(x, bytes):
        return x.decode("utf8", "replace")
    if isinstance(x, dict):
        return {k: plain(v) for k, v in x.items()}
    return [plain(v) for v in x] if isinstance(x, list) else x


def exactly(n):
    got = b""
    while len(got) < n:
        more = line.recv(n - len(got))
        if not more:
            sys.exit(0)
        got += more
    return got


def hears():
    while True:
        said = plistlib.loads(exactly(struct.unpack(">I", exactly(4))[0]))
        print(json.dumps(plain(said)), flush=True)


threading.Thread(target=hears, daemon=True).start()
for asked in sys.stdin:
    message = json.loads(asked)
    data = message["__argument"].get("WIRSocketDataKey")
    if data is not None:
        message["__argument"]["WIRSocketDataKey"] = data.encode()
    body = plistlib.dumps(message, fmt=plistlib.FMT_BINARY)
    line.sendall(struct.pack(">I", len(body)) + body)
