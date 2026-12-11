"""Create or edit a PNG using the publisher's BF16 Ideogram 4.6 pipeline on Metal."""
import argparse
import os
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["ideogram"])
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--input", default="")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--width", type=int)
    parser.add_argument("--height", type=int)
    parser.add_argument("--steps", type=int, default=12)
    parser.add_argument("--seed", type=int, required=True)
    args = parser.parse_args()

    os.environ["HF_HUB_OFFLINE"] = "1"
    import torch
    from PIL import Image, ImageOps
    from ideogram4 import Ideogram4_6Pipeline, Ideogram4_6PipelineConfig, PRESETS_4_6, check_sizes
    from ideogram4.scheduler import get_schedule_for_resolution

    if not torch.backends.mps.is_available():
        parser.error("Ideogram requires the Apple Silicon Metal runtime.")
    if not args.model.is_dir():
        parser.error("Reconnect the drive containing the Ideogram weights.")
    references = []
    if args.input:
        with Image.open(args.input) as image:
            references.append(ImageOps.exif_transpose(image).convert("RGB"))
    config = Ideogram4_6PipelineConfig(weights_repo=str(args.model))
    width, height = check_sizes([references], width=args.width, height=args.height, config=config)
    preset = PRESETS_4_6["V4_6_TURBO_12"]
    schedule = get_schedule_for_resolution((height, width), known_mean=preset.mu, std=preset.std, alpha=preset.alpha)
    pipe = Ideogram4_6Pipeline.from_pretrained(config=config, device="mps", dtype=torch.bfloat16)
    step = 0

    def progress(module, inputs, output):
        nonlocal step
        step += 1
        print(f"Sampling... {step} / {args.steps}", flush=True)

    pipe.conditional_transformer.register_forward_hook(progress)
    # The publisher computes this scalar in float64, which Metal does not support.
    result = pipe(args.prompt, reference_images=[references], width=args.width, height=args.height,
                  num_steps=args.steps, seed=args.seed, schedule=lambda timestep: schedule(timestep.cpu()))
    result[0].save(args.output, format="PNG")


if __name__ == "__main__":
    main()
