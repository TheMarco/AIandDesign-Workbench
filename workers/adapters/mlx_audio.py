"""MLX-Audio adapter 0.6.10: transcription, synthesis, waveform question.

Verified against local source mlx-audio/mlx_audio/:
- from mlx_audio.stt.generate import generate_transcription;
  generate_transcription(model=<local dir>, audio=<path>,
  output_path=<prefix>, format="txt", verbose=False) -> STTOutput
  (.text/.segments/.language); writes <prefix>.txt.
- from mlx_audio.tts.generate import generate_audio;
  generate_audio(text, model=<local dir>, output_path=<dir>,
  file_prefix=<name>, audio_format="wav", verbose=False) -> bool;
  writes <dir>/<name>.wav (single chunk). No ref_audio passed, so the
  whisper fallback path is never taken.
- waveform QA: from mlx_audio.stt.utils import load_model;
  model.generate(audio_path, prompt=<question>, verbose=False) -> STTOutput
  (qwen2_audio.generate(audio, *, prompt=...) verified in
  stt/models/qwen2_audio/qwen2_audio.py).
Existing local dirs are returned as-is by get_model_path: no Hub fetch.
"""

import os
from contextlib import contextmanager

from ._common import check_wav, local_dir, need_runtime, out_path


def check(job):
    return local_dir(job.get("modelPath"))


def run(job, send):
    errors = check(job)
    if errors:
        raise FileNotFoundError("; ".join(errors))
    operation = job["operation"]
    if operation == "audio.transcribe":
        return _transcribe(job, send)
    if operation == "audio.synthesize":
        return _synthesize(job, send)
    if operation == "audio.understand":
        return _understand(job, send)
    raise ValueError("untrusted operation for mlx_audio: %r" % (operation,))


def _transcribe(job, send):
    need_runtime(("mlx_audio",), "audio.whisper-large-v3-turbo")
    from mlx_audio.stt.generate import generate_transcription
    src = job["assets"][0]
    opts = job.get("options") or {}
    send("phase", phase="transcribing", text="transcribing %s" % src)
    prefix = out_path(job, "transcript")
    kwargs = {"verbose": False}
    if opts.get("language"):
        kwargs["language"] = opts["language"]
    segments = generate_transcription(model=job["modelPath"], audio=src,
                                      output_path=prefix, format="txt",
                                      **kwargs)
    path = prefix + ".txt"
    data = {"text": segments.text, "path": path, "source": src,
            "language": getattr(segments, "language", None),
            "used_waveform": True, "used_transcript_only": False}
    if getattr(segments, "segments", None):
        data["segments"] = segments.segments
    return data


@contextmanager
def _voice_data(kokoro):
    # eSpeak aborts the process when its native data path is too long. A
    # symlink won't help because phonemizer resolves it before initialization.
    if not kokoro:
        yield
        return
    import espeakng_loader
    import shutil
    import tempfile
    from misaki.espeak import EspeakWrapper
    data = espeakng_loader.get_data_path()
    if len(os.fsencode(os.path.realpath(data))) < 140:
        yield
        return
    with tempfile.TemporaryDirectory(prefix="wb-voice-", dir="/private/tmp") as temp:
        short_path = shutil.copytree(data, os.path.join(temp, "espeak-ng-data"))
        EspeakWrapper.set_data_path(short_path)
        try:
            yield
        finally:
            EspeakWrapper.set_data_path(data)


def _synthesize(job, send):
    need_runtime(("mlx_audio",), "audio.kokoro-82m")
    from mlx_audio.tts.generate import generate_audio
    opts = job.get("options") or {}
    send("phase", phase="synthesizing", text="synthesizing speech")
    name = "%s-speech" % job.get("id", "job")
    kokoro = opts.get("recipe") == "audio.kokoro-82m"
    voice = opts.get("voice") or ("af_heart" if kokoro else "Vivian")
    with _voice_data(kokoro):
        ok = generate_audio(job.get("prompt", ""), model=job["modelPath"],
                            output_path=job["outputDir"], file_prefix=name,
                            audio_format="wav", verbose=False, join_audio=True,
                            voice=voice,
                            lang_code=opts.get("language", "a" if kokoro else "en"))
    out = os.path.join(job["outputDir"], name + ".wav")
    if not ok or not os.path.exists(out):
        raise RuntimeError("mlx-audio TTS produced no audio")
    wav = check_wav(out)
    data = {"path": out, "mime": "audio/wav", "bytes": os.path.getsize(out)}
    data.update(wav)
    data.update({"voice": voice,
                 "language": opts.get("language", "en")})
    return data


def _understand(job, send):
    need_runtime(("mlx_audio",), "audio.qwen2-audio-7b")
    from mlx_audio.stt.utils import load_model
    send("phase", phase="analyzing", text="answering from waveform")
    model = load_model(job["modelPath"])
    result = model.generate(job["assets"][0], prompt=job.get("prompt", ""), max_tokens=256,
                            verbose=False)
    path = out_path(job, "answer.txt")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(result.text)
    return {"text": result.text, "path": path,
            "sources": list(job.get("assets", [])),
            "used_waveform": True, "used_transcript_only": False}
