"""Shared adapter helpers (stdlib only). No downloads, no network."""

import os
import struct
import wave


def local_dir(path, minimum=(), subdirs=()):
    errors = []
    if not path or not isinstance(path, str):
        return ["modelPath must be a non-empty string"]
    if "://" in path:
        return ["modelPath must be local, not a URL"]
    if not os.path.isabs(path):
        return ["modelPath must be absolute: %s" % path]
    if not os.path.isdir(path):
        if not os.path.exists(path):
            return ["modelPath does not exist: %s" % path]
        return ["modelPath must be a directory (MFLUX/MLX pipelines load dirs): %s" % path]
    try:
        names = set(os.listdir(path))
    except OSError as exc:
        return ["cannot list modelPath: %s" % exc]
    for marker in minimum:
        if marker not in names:
            errors.append("incomplete pipeline: %s missing in %s"
                          % (marker, path))
    for sub in subdirs:
        full = os.path.join(path, sub)
        if not os.path.isdir(full):
            errors.append("incomplete pipeline: component dir %s/ missing in %s"
                          % (sub, path))
        elif sub == "tokenizer":
            if not any("token" in n for n in os.listdir(full)):
                errors.append("missing tokenizer assets")
        elif not any(f.endswith((".safetensors", ".bin", ".gguf", ".npz"))
                     for _, _, fs in os.walk(full) for f in fs):
            errors.append("incomplete pipeline: no weight files under %s/" % sub)
    if not subdirs and not any(n.endswith(
            (".safetensors", ".bin", ".gguf", ".npz")) for n in names):
        walked = any(f.endswith((".safetensors", ".bin", ".gguf", ".npz"))
                     for _, _, fs in os.walk(path) for f in fs)
        if not walked:
            errors.append("incomplete pipeline: no weight files in %s" % path)
    return errors


def need_runtime(import_names, recipe_hint):
    missing = []
    for name in import_names:
        try:
            __import__(name)
        except Exception:  # noqa: BLE001 - probe, report below
            missing.append(name)
    if missing:
        raise RuntimeError(
            "runtime not installed (%s); install recipe %s and retry"
            % (", ".join(missing), recipe_hint))
    return True


def out_path(job, name):
    return os.path.join(job["outputDir"], "%s-%s" % (job.get("id", "job"), name))


def check_png(path):
    """Validate PNG magic + IHDR; return (width, height). Raises on mismatch."""
    with open(path, "rb") as fh:
        head = fh.read(33)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG file: %s" % path)
    if head[12:16] != b"IHDR":
        raise ValueError("PNG missing IHDR: %s" % path)
    width, height = struct.unpack(">II", head[16:24])
    return width, height


def check_wav(path):
    """Validate WAV via stdlib wave; return metadata dict. Raises on mismatch."""
    with wave.open(path, "rb") as wf:
        n, sw, rate, frames = (wf.getnchannels(), wf.getsampwidth(),
                               wf.getframerate(), wf.getnframes())
    if n == 0 or rate == 0 or frames == 0:
        raise ValueError("empty/invalid WAV: %s" % path)
    return {"channels": n, "sampwidth": sw, "sample_rate": rate,
            "frames": frames, "duration_s": round(frames / rate, 3)}
