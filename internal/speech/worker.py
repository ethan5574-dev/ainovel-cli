"""Reads one JSON request per stdin line ({"text", "voice", "out"}) and writes an MP3 file.

Answers one JSON line per request on stdout. Exits when stdin closes, so it never outlives the app.
"""
import json
import os
import sys

# Libraries print to stdout; keep the real one for answers only.
answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)


def answer(error=""):
    answers.write(json.dumps({"error": error}) + "\n")
    answers.flush()


try:
    import soundfile
    from vieneu import Vieneu

    engine = Vieneu()
except Exception as exc:  # reported to the app, which shows it to the user
    answer(f"{type(exc).__name__}: {exc}")
    sys.exit(1)
answer()

for line in iter(sys.stdin.buffer.readline, b""):
    try:
        request = json.loads(line)
        audio = engine.infer(request["text"], voice=request["voice"])
        soundfile.write(request["out"], audio, 48000, format="MP3")
        answer()
    except Exception as exc:
        answer(f"{type(exc).__name__}: {exc}")
