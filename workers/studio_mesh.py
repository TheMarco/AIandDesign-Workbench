"""Create one local GLB with the pinned Stable Fast 3D checkpoint."""
import argparse
import json
import os
import sys
from pathlib import Path
from unittest.mock import patch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["mesh"])
    for name in ["model", "input", "output", "background", "source"]:
        parser.add_argument("--" + name, required=True, type=Path)
    args = parser.parse_args()
    os.environ["U2NET_HOME"] = str(args.background.resolve(strict=True))
    sys.path.insert(0, str(args.source.resolve(strict=True)))
    import torch
    import open_clip
    import rembg
    from PIL import Image
    from sf3d.models.tokenizers.dinov2 import Dinov2Config, Dinov2Model
    from sf3d.system import SF3D
    from sf3d.utils import get_device, remove_background, resize_foreground

    tools = Path(__file__).resolve().parents[1] / "recipes" / "studio-tools.json"
    config = next(tool["dinoConfig"] for tool in json.loads(tools.read_text()) if tool["id"] == "mesh")

    def local_encoder(repo):
        if repo != "facebook/dinov2-large":
            raise ValueError("Unrecognized SF3D image encoder")
        # The complete encoder parameters are present in the SF3D state dict.
        return Dinov2Model(Dinov2Config.from_dict(config))

    create_clip = open_clip.create_model_and_transforms

    def local_clip(name, pretrained):
        if (name, pretrained) != ("ViT-B-32", "laion2b_s34b_b79k"):
            raise ValueError("Unrecognized SF3D material encoder")
        # SF3D also stores the full CLIP encoder; preserve its upstream input transform.
        cfg = open_clip.get_pretrained_cfg(name, pretrained)
        options = {"image_" + k: cfg[k] for k in ("mean", "std", "interpolation", "resize_mode") if k in cfg}
        return create_clip(name, pretrained=None, **options)

    with patch.object(Dinov2Model, "from_pretrained", side_effect=local_encoder), \
            patch.object(open_clip, "create_model_and_transforms", side_effect=local_clip):
        model = SF3D.from_pretrained(str(args.model), "config.yaml", "model.safetensors")
    model.to(get_device()).eval()
    with Image.open(args.input) as src:
        image = src.convert("RGBA")
    if image.getchannel("A").getextrema() == (255, 255):
        if not (args.background / "u2netp.onnx").is_file():
            raise FileNotFoundError("Local foreground model is missing")
        image = remove_background(image, rembg.new_session("u2netp", providers=["CPUExecutionProvider"]))
    image = resize_foreground(image, 0.85)
    with torch.inference_mode():
        mesh, _ = model.run_image(image, bake_resolution=512, remesh="none", vertex_count=-1)
    mesh.export(str(args.output), include_normals=True)


if __name__ == "__main__":
    main()
