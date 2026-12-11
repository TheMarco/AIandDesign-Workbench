"""Validate the selected optional runtime without downloading or loading a full model."""
import argparse
import importlib
import sys
from pathlib import Path

MODULES = {
    "ideogram": ["ideogram4", "torch", "PIL.Image"],
    "upscale": ["spandrel", "torch", "PIL.Image"], "denoise": ["imageio_ffmpeg"],
    "mask": ["coremltools", "PIL.Image"], "depth": ["coremltools", "PIL.Image"],
    "document": ["transformers", "docling_core.types.doc.document", "pypdfium2"],
    "search": ["torch", "transformers"], "transcribe": ["parakeet_mlx.utils"],
    "diarize": ["pyannote.audio", "soundfile"], "stems": ["demucs.pretrained", "demucs.apply", "soundfile"],
    "midi": ["basic_pitch.inference", "onnxruntime"], "mesh": ["texture_baker", "uv_unwrapper", "rembg", "sf3d.system"],
    "kokoro": ["misaki.en", "misaki.espeak", "en_core_web_sm"],
}
if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=MODULES)
    parser.add_argument("model", type=Path)
    parser.add_argument("library", type=Path)
    args = parser.parse_args()
    if args.task == "mesh":
        sys.path.insert(0, str(args.library / ".workbench-envs" / "sf3d-src"))
    for name in MODULES[args.task]:
        importlib.import_module(name)
    if args.task == "ideogram":
        import torch
        from ideogram4 import Ideogram4_6PipelineConfig
        from transformers import AutoTokenizer
        if not torch.backends.mps.is_available():
            raise RuntimeError("Ideogram requires Apple Silicon with Metal available.")
        config = Ideogram4_6PipelineConfig(weights_repo=str(args.model))
        for name in [config.conditional_index_filename, config.autoencoder_filename]:
            if not (args.model / name).is_file():
                raise FileNotFoundError(name)
        AutoTokenizer.from_pretrained(str(args.model / config.tokenizer_subfolder), local_files_only=True)
    if args.task == "denoise":
        import imageio_ffmpeg
        import subprocess
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-version"], check=True, stdout=subprocess.DEVNULL)
    if args.task == "midi":
        import onnxruntime
        onnxruntime.InferenceSession(str(next(args.model.rglob("*.onnx"))), providers=["CPUExecutionProvider"])
    if args.task in ("transcribe", "stems"):
        import subprocess
        subprocess.run([str(Path(sys.prefix) / "bin" / "ffmpeg"), "-version"], check=True, stdout=subprocess.DEVNULL)
