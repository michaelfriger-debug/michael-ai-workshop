#!/usr/bin/env python3
"""Local speech recognition for the video editor. Prints {"segments":[{"start","end","text"}]} as JSON on stdout.
No network access at run time: the model must already be in the local --model folder."""
import argparse, json, os, sys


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
    model = WhisperModel(a.model, device="cpu", compute_type="int8", cpu_threads=max(1, (os.cpu_count() or 2) - 1))
    segs, _info = model.transcribe(a.audio, language=a.language, beam_size=1, vad_filter=True, condition_on_previous_text=False)
    out = [{"start": round(float(s.start), 2), "end": round(float(s.end), 2), "text": s.text.strip()} for s in segs if s.text.strip()]
    json.dump({"segments": out}, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
