"""Local image upscaling and speech cleanup for Workbench Studio tools."""
import argparse
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path


def upscale(root, source, output):
    import numpy as np
    import torch
    from PIL import Image, ImageOps
    from spandrel import ModelLoader

    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    model = ModelLoader().load_from_file(root / "RealESRGAN_x4plus.pth").to(device).eval()
    scale = model.scale
    if scale != 4:
        raise ValueError("Expected the Real-ESRGAN 4× checkpoint.")
    with Image.open(source) as img:
        if img.width * img.height * scale**2 > 80_000_000:
            raise ValueError("Choose an image under 5 megapixels for a 4× output.")
        img = ImageOps.exif_transpose(img)
        alpha = img.convert("RGBA").getchannel("A") if "A" in img.getbands() or "transparency" in img.info else None
        rgb = img.convert("RGB")
    width, height = rgb.size
    result = Image.new("RGB", (width * scale, height * scale))
    # Each tile includes neighboring pixels. Only its center is written to the canvas.
    tile, margin = 192, 24
    with torch.inference_mode():
        for y in range(0, height, tile):
            for x in range(0, width, tile):
                right, bottom = min(x + tile, width), min(y + tile, height)
                left, top = max(0, x - margin), max(0, y - margin)
                patch = rgb.crop((left, top, min(width, right + margin), min(height, bottom + margin)))
                pixels = torch.from_numpy(np.asarray(patch, dtype=np.float32) / 255).permute(2, 0, 1)
                prediction = model(pixels.unsqueeze(0).to(device))[0].permute(1, 2, 0)
                image = Image.fromarray(prediction.clamp(0, 1).mul(255).round().byte().cpu().numpy())
                inner = ((x-left)*scale, (y-top)*scale, (right-left)*scale, (bottom-top)*scale)
                result.paste(image.crop(inner), (x*scale, y*scale))
    if alpha is not None:
        result.putalpha(alpha.resize(result.size, Image.Resampling.LANCZOS))
    result.save(output, "PNG")


def denoise(root, source, output):
    from imageio_ffmpeg import get_ffmpeg_exe

    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        temp = Path(directory)
        binary = temp / "deep-filter"
        # The verified arm64 release includes the DeepFilterNet3 ONNX weights.
        shutil.copyfile(root / "deep-filter-v056", binary)
        binary.chmod(0o700)
        converted = temp / "speech.wav"
        # Supply a short silent tail for the model's lookahead, then trim to the
        # source sample count so a cleaned voice stays in sync with picture.
        ffmpeg = [get_ffmpeg_exe(), "-nostdin", "-v", "error"]
        subprocess.run([*ffmpeg, "-i", str(source), "-map", "0:a:0", "-af",
                        "aresample=48000,aformat=channel_layouts=mono|stereo,apad=pad_len=4800",
                        "-c:a", "pcm_s16le", str(converted)], check=True)
        with wave.open(str(converted)) as recording:
            source_frames = recording.getnframes() - 4800
            if source_frames < 4800:
                raise ValueError("Choose a recording with at least a tenth of a second of audio.")
        enhanced = temp / "enhanced"
        enhanced.mkdir()
        subprocess.run([str(binary), "--compensate-delay", "--output-dir", str(enhanced),
                        str(converted)], check=True)
        files = list(enhanced.glob("*.wav"))
        if len(files) != 1:
            raise RuntimeError("DeepFilterNet3 did not return a single enhanced WAV.")
        subprocess.run([*ffmpeg, "-y", "-i", str(files[0]), "-af", f"atrim=end_sample={source_frames}",
                        "-c:a", "pcm_s16le", str(output)], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["upscale", "denoise"])
    for argument in ("model", "input", "output"):
        parser.add_argument("--" + argument, type=Path, required=True)
    args = parser.parse_args()
    (upscale if args.task == "upscale" else denoise)(args.model, args.input, args.output)
