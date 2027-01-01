# /// script
# requires-python = ">=3.11"
# dependencies = ["onnx-asr[cpu]==0.13.0", "numpy>=2"]
# ///
"""What somebody said on the beta, written down on this machine: beta-tell.mjs runs it, one recording at a time.

  uv run --script beta-tell-hear.py <folder of the speech model> <recording> [...]

One line of JSON for each recording: {"seconds", "said": [{"at", "words"}]}, or {"failed"}. `at` is seconds from its beginning.
A recording that was cut off is read as far as it goes. A portion of a long one comes as .wav with a little more than ten minutes: it ends where it is
quietest after those, and `seconds` says where, so that the next one begins there and no word is split.
"""
import json
import subprocess
import sys

import numpy as np
import onnx_asr
import onnxruntime

RATE = 16_000
LONGEST = 28 * RATE  # the model hears best in pieces no longer than half a minute
STEP = RATE // 50
PORTION = 600 * RATE
# A file is read as what its name says and as nothing else, so that none can name other files.
FORMS = {"webm": "matroska", "mkv": "matroska", "mp4": "mov", "mov": "mov", "m4a": "mov", "ogg": "ogg", "wav": "wav"}


def sound(file):
    raw = subprocess.run(
        ["ffmpeg", "-v", "quiet", "-err_detect", "ignore_err", "-protocol_whitelist", "file", "-f", FORMS[file.rsplit(".", 1)[-1]], "-i", f"file:{file}", "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=300,
    ).stdout
    return np.frombuffer(raw[: len(raw) // 2 * 2], dtype="<i2").astype(np.float32) / 32768


def loudness(heard):
    loud = np.array([np.abs(heard[i : i + STEP]).mean() for i in range(0, len(heard), STEP)])
    return loud, np.convolve(loud, np.ones(15) / 15, "same")


def portion(heard):
    if len(heard) <= PORTION + RATE:
        return heard
    # The very end always looks quiet, because nothing comes after it.
    smooth = loudness(heard)[1][PORTION // STEP : -25]
    return heard[: PORTION + int(np.argmin(smooth)) * STEP]


def pieces(heard):
    """Cut where it is quietest, so that no word is split."""
    loud, smooth = loudness(heard)
    at = 0
    while at < len(heard):
        end = len(heard)
        if end - at > LONGEST:
            early, late = (at + LONGEST // 2) // STEP, (at + LONGEST) // STEP
            end = (early + int(np.argmin(smooth[early:late]))) * STEP
        yield at, heard[at:end], float(loud[at // STEP : max(end // STEP, at // STEP + 1)].max(initial=0))
        at = end


def sentences(tokens, times, offset):
    words, begun, last = "", None, 0.0
    for token, time in zip(tokens, times):
        if words.strip() and (time - last > 1.5 or (words.rstrip()[-1] in ".?!" and token[:1] == " ")):
            yield round(offset + begun, 1), words.strip()
            words, begun = "", None
        begun = time if begun is None else begun
        words, last = words + token, time
    if words.strip():
        yield round(offset + begun, 1), words.strip()


def main(model_dir, *files):
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 4
    # On a full machine the threads would burn as much again only waiting for each other.
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", model_dir, quantization="int8", sess_options=options, providers=["CPUExecutionProvider"]).with_timestamps()
    for file in files:
        try:
            heard = portion(sound(file)) if file.endswith(".wav") else sound(file)
            if len(heard) < RATE // 4:
                print(json.dumps({"failed": "nothing could be read from it"}), flush=True)
                continue
            said = []
            for start, piece, loudest in pieces(heard):
                if loudest < 0.0015 or len(piece) < RATE // 4:
                    continue  # silence, for which the model invents words
                got = model.recognize(piece, sample_rate=RATE)
                said += [{"at": at, "words": words} for at, words in sentences(got.tokens or [], got.timestamps or [], start / RATE)]
            print(json.dumps({"seconds": round(len(heard) / RATE, 1), "said": said}, ensure_ascii=False), flush=True)
        except Exception as e:  # one broken recording must not take the next one with it
            print(json.dumps({"failed": str(e)[:200]}), flush=True)


main(*sys.argv[1:])
