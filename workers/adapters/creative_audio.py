"""Creative audio via pinned mlx-audio 0.6.10 music backend.

Verified against local source mlx-audio/mlx_audio/music/:
- models present: stable_audio_3, minimax_music3 (no ACE-Step: any
  acestep request is refused as unavailable, not emulated).
- from mlx_audio.music.generate import generate_music;
  generate_music(caption, lyrics, model, duration, steps, seed,
  output_path) -> Path; writes WAV via audio_io.
- StableAudio3.generate(text, *, duration=30.0, steps=8, seed=0,
  cfg_scale=1.0, ...) rejects lyrics and duration > config max_duration
  (config.sample_size // config.sample_rate); enforced before calling.
- MinimaxMusic3.generate requires non-empty lyrics ([instrumental] for
  no vocals) and caps duration at 360 s.
Variant via options.variant: 'stable-audio-sfx' (default),
'minimax-music3'. 'acestep' is delegated to acestep.py, which refuses
with exact requirements until a real ACE-Step runtime is vendored.
"""

import os

from ._common import check_wav, local_dir, need_runtime, out_path
from . import acestep

VARIANTS = ("audio.stable-audio-music", "stable-audio-sfx", "minimax-music3", "acestep")


def check(job):
    return local_dir(job.get("modelPath"))


def run(job, send):
    errors = check(job)
    if errors:
        raise FileNotFoundError("; ".join(errors))
    opts = job.get("options") or {}
    variant = opts.get("variant", "stable-audio-sfx")
    if variant not in VARIANTS:
        raise ValueError("unknown variant %r (want one of %s)"
                         % (variant, ",".join(VARIANTS)))
    if variant == "acestep":
        return acestep.run(job, send)
    if not (job.get("prompt") or "").strip():
        raise ValueError("a text prompt/caption is required")
    need_runtime(("mlx_audio",), "audio.stable-audio-sfx")
    from mlx_audio.music.generate import generate_music
    from mlx_audio.music.utils import load_model

    send("phase", phase="loading", text="loading music model")
    model = load_model(job["modelPath"])
    out = out_path(job, "sfx.wav" if variant == "stable-audio-sfx"
                   else "music.wav")
    seed = int(opts.get("seed", 0))
    if variant in ("stable-audio-sfx", "audio.stable-audio-music"):
        limit = int(getattr(model, "max_duration", 30))
        duration = float(opts.get("duration_s", min(5.0, limit)))
        if duration <= 0 or duration > limit:
            raise ValueError("duration must be within (0, %d]s "
                             "for this checkpoint" % limit)
        steps = int(opts.get("steps", 8))
        if steps < 1:
            raise ValueError("steps must be at least 1")
        send("phase", phase="composing", text="generating instrumental audio")
        generate_music(caption=job.get("prompt", ""), lyrics=None,
                       model=model, duration=duration, steps=steps,
                       seed=seed, output_path=out, verbose=False,
                       cfg_scale=float(opts.get("cfg_scale", 1.0)))
    else:
        lyrics = opts.get("lyrics", "")
        if not lyrics or not lyrics.strip():
            raise ValueError("minimax-music3 requires lyrics "
                             "(use [instrumental] for no vocals)")
        duration = float(opts.get("duration_s", 60.0))
        if duration <= 0 or duration > 360:
            raise ValueError("duration must be within (0, 360]s")
        steps = int(opts.get("steps", 30))
        if steps < 1 or steps > 30:
            raise ValueError("steps must be between 1 and 30")
        send("phase", phase="composing", text="generating music")
        generate_music(caption=job.get("prompt", ""), lyrics=lyrics,
                       model=model, duration=duration, steps=steps,
                       seed=seed, output_path=out, verbose=False)
    if not os.path.exists(out):
        raise RuntimeError("music backend produced no audio")
    wav = check_wav(out)
    data = {"path": out, "mime": "audio/wav",
            "bytes": os.path.getsize(out), "variant": variant, "seed": seed}
    data.update(wav)
    return data
