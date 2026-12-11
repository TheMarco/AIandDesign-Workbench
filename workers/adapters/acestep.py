"""Offline ACE-Step 1.5 Turbo song generation with optional sung lyrics."""
from importlib.metadata import version
from pathlib import Path
import os
from ._common import check_wav

REVISION = "ca1e85fe9430179831e6bc6be790c332190a3866"
TRANSFORMER = "acestep-v15-turbo"
ENCODER = "Qwen3-Embedding-0.6B"

def components(root):
    directories = [root / TRANSFORMER, root / ENCODER, root / "vae"]
    return [str(d) for d in directories if not (d / "config.json").is_file() or not list(d.glob("*.safetensors"))]

def run(job, send):
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationParams, GenerationConfig, generate_music
    from acestep.model_downloader import _check_code_mismatch, _sync_model_code_files

    if version("ace-step") != "1.5.0":
        raise ValueError("Install the pinned ACE-Step 1.5 environment")
    root = Path(job["modelPath"]).resolve()
    missing = components(root)
    if missing:
        raise ValueError("Missing local checkpoint components: " + ", ".join(missing))
    # Upstream pairs its newer runtime code with the original weights at load time.
    # Use a per-job view so that the downloaded publisher files keep their verified hashes.
    local = Path(job["outputDir"]) / "checkpoints"
    transformer = local / TRANSFORMER
    transformer.mkdir(parents=True)
    for name in (ENCODER, "vae"):
        (local / name).symlink_to(root / name, target_is_directory=True)
    for file in (root / TRANSFORMER).iterdir():
        if file.is_file() and file.suffix != ".py":
            (transformer / file.name).symlink_to(file)
    _sync_model_code_files(TRANSFORMER, local)
    if _check_code_mismatch(TRANSFORMER, local):
        raise RuntimeError("Could not prepare the pinned ACE-Step model implementation.")
    os.environ["ACESTEP_CHECKPOINTS_DIR"] = str(local)
    # ACE-Step writes progress estimates relative to its project root. The
    # default cwd can be inside the signed app bundle.
    os.environ["ACESTEP_PROJECT_ROOT"] = os.environ.get("XDG_CACHE_HOME") or str(local.parent)
    class LocalHandler(AceStepHandler):
        def _ensure_models_present(self, **kwargs):
            # The parent implementation automatically downloads missing components.
            absent = components(kwargs["checkpoint_path"])
            return ("Missing local checkpoint files: " + ", ".join(absent), False) if absent else None
        def _sync_model_code_if_needed(self, *args, **kwargs):
            return None
    opts = job.get("options", {})
    seed = int(opts.get("seed", 0))
    duration = float(opts.get("duration_s", 30))
    handler = LocalHandler()
    send("phase", phase="Loading ACE-Step")
    message, ready = handler.initialize_service(str(local.parent), TRANSFORMER, device="mps", use_mlx_dit=True)
    if not ready:
        raise RuntimeError(message)
    raw_lyrics = opts.get("lyrics", "[instrumental]")
    lyrics = raw_lyrics if isinstance(raw_lyrics, str) and raw_lyrics.strip() else "[instrumental]"
    params = GenerationParams(caption=job["prompt"], lyrics=lyrics, duration=duration, seed=seed,
                              instrumental=lyrics.strip().lower() == "[instrumental]", thinking=False)
    config = GenerationConfig(batch_size=1, seeds=[seed], use_random_seed=False, audio_format="wav")
    send("phase", phase="Generating music")
    result = generate_music(handler, None, params, config, save_dir=job["outputDir"])
    if not result.success or not result.audios:
        raise RuntimeError(result.error or "ACE-Step returned no recording")
    output = Path(result.audios[0]["path"]).resolve()
    if not output.is_relative_to(Path(job["outputDir"]).resolve()):
        raise ValueError("Unexpected output location")
    return {"path": str(output), "variant": "acestep", "seed": seed, "runtime_revision": REVISION, **check_wav(str(output))}
