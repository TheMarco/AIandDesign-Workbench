"""Strictly local studio-sound CLI (stdlib argument handling).

Usage:
    python studio_sound.py {stems,midi,transcribe,diarize} \\
        --model DIR --input FILE --output PATH

Subcommands (each runs under its own prepared interpreter; see
environments/studio-sound*.in):
    stems       Demucs ``htdemucs`` separation. --model holds the local repo
                (``htdemucs.yaml`` + ``<sig>-<checksum>.th``). Writes one
                playable ``<stem>.wav`` per source into OUTPUT (a directory).
    midi        Basic Pitch audio-to-MIDI. --model holds flat ``nmp.onnx``.
                Uses ``basic_pitch.inference.predict`` (official decoding) and
                writes OUTPUT as ``.mid`` plus timestamped note JSON.
    transcribe  Parakeet TDT via ``parakeet_mlx.utils.from_pretrained`` on a
                local snapshot dir (``config.json`` + ``model.safetensors``).
                Writes timestamped JSON (sentences + tokens) to OUTPUT.
    diarize     ``pyannote.audio`` community-1 snapshot
                (``config.yaml`` + ``segmentation/``, ``embedding/``,
                ``plda/``). ``Pipeline.from_pretrained`` accepts the
                directory. Writes timestamped speaker turns JSON to OUTPUT.

Strictly local: offline env vars are forced in-process, URL inputs are
rejected, nothing is downloaded at inference time, and no tokens are ever
printed or logged.
"""

import argparse
import json
import os
import sys
import wave
from pathlib import Path

OFFLINE_ENV = {
    "HF_HUB_OFFLINE": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_DISABLE_TELEMETRY": "1",
}

EXIT_INPUT = 2    # recoverable input error (paths, model layout, gating)
EXIT_RUNTIME = 1  # inference/runtime failure (wrong env, crashed run)


def enforce_offline():
    for key, value in OFFLINE_ENV.items():
        os.environ.setdefault(key, value)


def looks_remote(value):
    low = value.lower()
    return "://" in value or low.startswith(
        ("http:", "https:", "ftp:", "s3:", "hf:", "huggingface:"))


def fail_input(message):
    sys.stderr.write("studio_sound: error: %s\n" % message)
    sys.stderr.flush()
    raise SystemExit(EXIT_INPUT)


def fail_runtime(message):
    sys.stderr.write("studio_sound: error: %s\n" % message)
    sys.stderr.flush()
    raise SystemExit(EXIT_RUNTIME)


def check_common(model, input_path):
    if looks_remote(model):
        fail_input("--model must be a local directory, not a URL: %r" % model)
    if looks_remote(input_path):
        fail_input("--input must be a local file, not a URL: %r" % input_path)
    if not os.path.isdir(model):
        fail_input("--model is not a directory: %s" % model)
    if not os.path.isfile(input_path):
        fail_input("--input does not exist: %s" % input_path)


def find_one(directory, suffixes, what):
    hits = sorted(
        name for name in os.listdir(directory)
        if os.path.isfile(os.path.join(directory, name))
        and name.lower().endswith(suffixes))
    if not hits:
        fail_input("no %s found in --model %s" % (what, directory))
    if len(hits) > 1:
        fail_input("ambiguous %s in --model %s: %s"
                   % (what, directory, ", ".join(hits)))
    return os.path.join(directory, hits[0])


def ensure_parent(path):
    parent = os.path.dirname(os.path.abspath(path))
    try:
        os.makedirs(parent, exist_ok=True)
    except OSError as exc:
        fail_input("cannot create output directory %s: %s" % (parent, exc))


def write_json(path, payload):
    ensure_parent(path)
    try:
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2)
            fh.write("\n")
    except OSError as exc:
        fail_input("cannot write output %s: %s" % (path, exc))


def check_wav_playable(path):
    with wave.open(path, "rb") as wf:
        channels, rate, frames = (wf.getnchannels(), wf.getframerate(),
                                  wf.getnframes())
    if channels == 0 or rate == 0 or frames == 0:
        raise ValueError("empty/invalid WAV: %s" % path)
    return {"channels": channels, "sample_rate": rate, "frames": frames,
            "duration_s": round(frames / float(rate), 3)}


# ---------------------------------------------------------------------------
# stems (Demucs htdemucs, local repo only)
# ---------------------------------------------------------------------------

def cmd_stems(args):
    check_common(args.model, args.input)
    if not os.path.isfile(os.path.join(args.model, "htdemucs.yaml")):
        fail_input("--model lacks htdemucs.yaml: %s" % args.model)
    find_one(args.model, (".th",), "Demucs checkpoint (*.th)")
    try:
        out_dir = os.path.abspath(args.output)
        os.makedirs(out_dir, exist_ok=True)
    except OSError as exc:
        fail_input("cannot create output directory %s: %s" % (args.output,
                                                              exc))
    try:
        import torch
        from demucs.pretrained import get_model
        from demucs.separate import load_track
        from demucs.apply import apply_model
    except ImportError as exc:
        fail_runtime("studio-sound backend not installed (%s); run under "
                     "the studio-sound interpreter" % exc)
    enforce_offline()
    try:
        model = get_model("htdemucs", repo=Path(args.model))
    except Exception as exc:  # noqa: BLE001 - bad local repo layout
        fail_input("cannot load htdemucs from --model %s: %s"
                   % (args.model, exc))
    model.cpu()
    model.eval()
    try:
        wav = load_track(args.input, model.audio_channels, model.samplerate)
    except SystemExit:
        fail_input("cannot decode --input %s (unsupported format)" %
                   args.input)
    device = args.device
    if device != "cpu" and not torch.accelerator.is_available():
        fail_input("device %r unavailable; use --device cpu" % device)
    ref = wav.to(device)
    model.to(device)
    with torch.no_grad():
        sources = apply_model(model, ref[None], split=True,
                              overlap=0.25, progress=False)[0]
    sources = sources.cpu()
    written = []
    import soundfile as sf
    for audio, stem in zip(sources, model.sources):
        path = os.path.join(out_dir, "%s.wav" % stem)
        sf.write(path, audio.numpy().T, model.samplerate, subtype="PCM_16")
        meta = check_wav_playable(path)
        meta.update({"stem": stem, "path": path})
        written.append(meta)
    if not written:
        fail_runtime("Demucs produced no stems")
    sys.stdout.write(json.dumps({"stems": written}, indent=2) + "\n")


# ---------------------------------------------------------------------------
# midi (Basic Pitch, official predict on local nmp.onnx)
# ---------------------------------------------------------------------------

def cmd_midi(args):
    check_common(args.model, args.input)
    onnx_path = find_one(args.model, (".onnx",), "Basic Pitch model (*.onnx)")
    try:
        from basic_pitch.inference import predict
    except ImportError as exc:
        fail_runtime("studio-midi backend not installed (%s); run under "
                     "the studio-midi interpreter" % exc)
    enforce_offline()
    ensure_parent(args.output)
    try:
        _, midi_data, note_events = predict(
            args.input, onnx_path,
            onset_threshold=args.onset_threshold,
            frame_threshold=args.frame_threshold,
            midi_tempo=args.tempo)
    except Exception as exc:  # noqa: BLE001 - inference failure
        fail_runtime("Basic Pitch inference failed: %s" % exc)
    try:
        midi_data.write(args.output)
    except OSError as exc:
        fail_input("cannot write output %s: %s" % (args.output, exc))
    notes = [{"start": round(float(start), 3),
              "end": round(float(end), 3),
              "pitch": int(pitch),
              "velocity": round(float(amplitude), 3)}
             for start, end, pitch, amplitude, _ in note_events]
    payload = {"path": os.path.abspath(args.output), "notes": notes,
               "tempo": args.tempo}
    sys.stdout.write(json.dumps(payload, indent=2) + "\n")


# ---------------------------------------------------------------------------
# transcribe (parakeet-mlx from_pretrained on a local snapshot)
# ---------------------------------------------------------------------------

def cmd_transcribe(args):
    check_common(args.model, args.input)
    for marker in ("config.json", "model.safetensors"):
        if not os.path.isfile(os.path.join(args.model, marker)):
            fail_input("incomplete Parakeet snapshot: %s missing in %s "
                       "(want mlx-community/parakeet-tdt-0.6b-v3 layout)"
                       % (marker, args.model))
    try:
        from parakeet_mlx.utils import from_pretrained
    except ImportError as exc:
        fail_runtime("studio-parakeet backend not installed (%s); run under "
                     "the studio-parakeet interpreter" % exc)
    enforce_offline()
    try:
        model = from_pretrained(args.model)
        result = model.transcribe(args.input)
    except Exception as exc:  # noqa: BLE001 - inference failure
        fail_runtime("Parakeet transcription failed: %s" % exc)
    payload = {
        "text": result.text,
        "source": os.path.abspath(args.input),
        "sentences": [{
            "text": sentence.text,
            "start": round(sentence.start, 3),
            "end": round(sentence.end, 3),
            "duration": round(sentence.duration, 3),
            "confidence": round(sentence.confidence, 3),
            "tokens": [{
                "text": token.text,
                "start": round(token.start, 3),
                "end": round(token.end, 3),
            } for token in sentence.tokens],
        } for sentence in result.sentences],
    }
    write_json(args.output, payload)
    sys.stdout.write(json.dumps(payload, indent=2) + "\n")


# ---------------------------------------------------------------------------
# diarize (pyannote.audio 4.2, local gated snapshot)
# ---------------------------------------------------------------------------

def cmd_diarize(args):
    check_common(args.model, args.input)
    if not os.path.isfile(os.path.join(args.model, "config.yaml")):
        fail_input("config.yaml missing in --model %s; snapshot "
                   "pyannote/speaker-diarization-community-1 fully first "
                   "(its terms must be accepted at download time)" %
                   args.model)
    for sub in ("segmentation", "embedding", "plda"):
        if not os.path.isdir(os.path.join(args.model, sub)):
            fail_input("component %s/ missing in --model %s; snapshot "
                       "pyannote/speaker-diarization-community-1 fully "
                       "first" % (sub, args.model))
    if (args.min_speakers is not None and args.max_speakers is not None
            and args.min_speakers > args.max_speakers):
        fail_input("--min-speakers exceeds --max-speakers")
    try:
        from pyannote.audio import Pipeline
    except ImportError as exc:
        fail_runtime("studio-diarize backend not installed (%s); run under "
                     "the studio-diarize interpreter" % exc)
    enforce_offline()
    try:
        pipeline = Pipeline.from_pretrained(args.model)
    except Exception as exc:  # noqa: BLE001 - bad snapshot / gated fetch
        fail_input("cannot load diarization snapshot %s offline: %s" %
                   (args.model, exc))
    try:
        kwargs = {}
        if args.min_speakers is not None:
            kwargs["min_speakers"] = args.min_speakers
        if args.max_speakers is not None:
            kwargs["max_speakers"] = args.max_speakers
        import soundfile as sf
        import torch
        samples, rate = sf.read(args.input, dtype="float32", always_2d=True)
        result = pipeline({"waveform": torch.from_numpy(samples.T.copy()), "sample_rate": rate}, **kwargs)
        annotation = result.speaker_diarization
    except Exception as exc:  # noqa: BLE001 - inference failure
        fail_runtime("diarization failed: %s" % exc)
    turns = [{"start": round(float(turn.start), 3),
              "end": round(float(turn.end), 3),
              "speaker": str(speaker)}
             for turn, _, speaker in annotation.itertracks(yield_label=True)]
    payload = {"turns": turns,
               "n_speakers": len({t["speaker"] for t in turns}),
               "source": os.path.abspath(args.input)}
    write_json(args.output, payload)
    sys.stdout.write(json.dumps(payload, indent=2) + "\n")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser():
    parser = argparse.ArgumentParser(
        prog="studio_sound.py",
        description="Strictly local stems/MIDI/transcription/diarization. "
                    "Never downloads models at inference; snapshot first, "
                    "then run offline.")
    sub = parser.add_subparsers(dest="command", required=True)

    def common_options(subparser):
        subparser.add_argument("--model", required=True,
                               help="local model/snapshot directory")
        subparser.add_argument("--input", required=True,
                               help="local input audio file")
        subparser.add_argument("--output", required=True,
                               help="stems: output directory; "
                                    "midi/transcribe/diarize: output file")

    stems = sub.add_parser("stems", help="Demucs htdemucs stem separation")
    common_options(stems)
    stems.add_argument("--device", default="cpu",
                       help="torch device (default cpu)")
    stems.set_defaults(func=cmd_stems)

    midi = sub.add_parser("midi", help="Basic Pitch audio-to-MIDI")
    common_options(midi)
    midi.add_argument("--tempo", type=float, default=120)
    midi.add_argument("--onset-threshold", type=float, default=0.5)
    midi.add_argument("--frame-threshold", type=float, default=0.3)
    midi.set_defaults(func=cmd_midi)

    transcribe = sub.add_parser("transcribe",
                                help="Parakeet TDT transcription (parakeet-mlx)")
    common_options(transcribe)
    transcribe.set_defaults(func=cmd_transcribe)

    diarize = sub.add_parser("diarize",
                             help="pyannote community-1 diarization")
    common_options(diarize)
    diarize.add_argument("--min-speakers", type=int, default=None)
    diarize.add_argument("--max-speakers", type=int, default=None)
    diarize.set_defaults(func=cmd_diarize)
    return parser


def main(argv=None):
    enforce_offline()
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
