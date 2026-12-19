# Every thread's user-space stack of the process gdb is attached to, one JSON line a thread (coverage-read.mjs stacksWhileStuck
# runs it: `gdb -p <pid> -batch -nx -x frozen-stacks.py`).
#
# Chromium is stripped and keeps little unwind data, so gdb's own `bt` stops at its first Chromium frame or reads stale
# stack words as frames. Chromium's code does keep frame pointers. So gdb unwinds libc, which has unwind data, down to the
# first frame outside it, and from there each caller is read off the saved frame pointers (rbp: the caller's rbp, then its
# return address). A frame is its function where it has a name, and its file's name and offset.
import json

import gdb

MAX_FRAMES = 96
UNWINDS = ("libc.so", "ld-linux", "libglib", "libpthread")

gdb.execute("set pagination off")
process = gdb.selected_inferior()
maps = []
with open("/proc/%d/maps" % process.pid) as lines:
    for line in lines:
        fields = line.split()
        if len(fields) >= 6 and fields[5].startswith("/"):
            start, end = (int(part, 16) for part in fields[0].split("-"))
            maps.append((start, end, int(fields[2], 16), fields[5].split("/")[-1]))


def place(pc):
    for start, end, offset, name in maps:
        if start <= pc < end:
            return name, "%s+0x%x" % (name, pc - start + offset)
    return "", "0x%x" % pc


def word(address):
    return int.from_bytes(bytes(process.read_memory(address, 8)), "little")


def stack():
    frames = []
    frame = gdb.newest_frame()
    while frame is not None and len(frames) < MAX_FRAMES:
        library, where = place(frame.pc())
        frames.append(" ".join(part for part in (frame.name(), where) if part))
        if not library.startswith(UNWINDS):
            pointer = int(frame.read_register("rbp")) & (2**64 - 1)
            while pointer and len(frames) < MAX_FRAMES:
                try:
                    caller, pc = word(pointer), word(pointer + 8)
                except gdb.MemoryError:
                    break
                if not pc:
                    break
                frames.append(place(pc)[1])
                # A caller's frame is always higher up the stack: anything else is the chain's end.
                if caller <= pointer:
                    break
                pointer = caller
            break
        frame = frame.older()
    return frames


for thread in process.threads():
    thread.switch()
    main = thread.ptid[1] == process.pid
    try:
        frames = stack()
    except gdb.error as error:
        frames = ["not read: %s" % error]
    print(json.dumps({"main": main, "name": thread.name or "", "frames": frames}))
