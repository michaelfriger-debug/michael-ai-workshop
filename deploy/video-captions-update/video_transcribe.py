#!/usr/bin/env python3
"""Local speech recognition for the video editor. Prints {"segments":[{"start","end","text"}]} as JSON on stdout.
No network access at run time: the model must already be in the local --model folder."""
import argparse, json, os, sys, wave


def load_audio(path):
    """Read the 16 kHz mono 16-bit wav that the editor makes. Passing samples instead of a file path keeps faster-whisper
    away from PyAV, whose newer releases broke its file decoder. Without numpy (only in tests) the path is passed through."""
    try:
        import numpy as np
    except ImportError:
        return path
    with wave.open(path, "rb") as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2 or w.getframerate() != 16000:
            raise ValueError("expected 16 kHz mono 16-bit wav")
        raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--language", required=True, choices=["he", "en"])
    ap.add_argument("--audio", required=True)
    a = ap.parse_args()
    if not os.path.isdir(a.model):
        print("model folder not found", file=sys.stderr)
        return 2
    if not os.path.isfile(a.audio):
        print("audio file not found", file=sys.stderr)
        return 2
    os.environ["HF_HUB_OFFLINE"] = "1"
    try:
        from faster_whisper import WhisperModel
    except Exception as e:  # noqa: BLE001
        print("faster_whisper is not installed: %s" % e, file=sys.stderr)
        return 3
    try:
        audio = load_audio(a.audio)
    except Exception as e:  # noqa: BLE001
        print("cannot read the audio file: %s" % e, file=sys.stderr)
        return 4
    model = WhisperModel(a.model, device="cpu", compute_type="int8", cpu_threads=max(1, (os.cpu_count() or 2) - 1))
    segs, _info = model.transcribe(audio, language=a.language, beam_size=1, vad_filter=True, condition_on_previous_text=False)
    out = [{"start": round(float(s.start), 2), "end": round(float(s.end), 2), "text": s.text.strip()} for s in segs if s.text.strip()]
    json.dump({"segments": out}, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
