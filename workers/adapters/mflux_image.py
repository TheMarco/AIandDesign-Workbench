"""MFLUX image adapter (mflux 0.24.0). Real upstream calls only.

Verified against local source mflux/mflux/:
- txt2img: from mflux.models.flux2.variants import Flux2Klein;
  Flux2Klein(model_config=ModelConfig.flux2_klein_4b(), model_path=<dir>);
  generate_image(seed, prompt, num_inference_steps=4, height=1024,
  width=1024, guidance=1.0) -> GeneratedImage; .save(path).
- edit: from mflux.models.flux2.variants import Flux2KleinEdit; same init;
  generate_image(..., image_paths=[...]).
- alt: from mflux.models.z_image.variants import ZImage (ZImageTurbo alias);
  ZImage(model_config=ModelConfig.z_image_turbo(), model_path=<dir>);
  generate_image(seed, prompt, num_inference_steps=4, height, width).
Local dirs match PathResolution "exists_locally" first: no Hub fetch.
Distilled klein requires guidance 1.0 (CLI errors otherwise); enforced here.
"""

import os

from ._common import check_png, local_dir, need_runtime, out_path

KLEIN_SUBDIRS = ("vae", "transformer", "text_encoder", "tokenizer")


def check(job, recipe="image.flux2-klein4.generate"):
    if recipe.startswith("image.zimage"):
        return local_dir(job.get("modelPath"))
    return local_dir(job.get("modelPath"), subdirs=KLEIN_SUBDIRS)


def run(job, send):
    opts = job.get("options") or {}
    recipe = opts.get("recipe", "image.flux2-klein4.generate")
    errors = check(job, recipe)
    if errors:
        raise FileNotFoundError("; ".join(errors))
    need_runtime(("mflux",), recipe)
    from mflux.models.common.config.model_config import ModelConfig

    seed = int(opts.get("seed", 42))
    steps = int(opts.get("num_steps", 4))
    width = int(opts.get("width", 1024))
    height = int(opts.get("height", 1024))
    out = out_path(job, "image.png")
    send("phase", phase="loading", text="loading image pipeline")

    if recipe == "image.zimage-turbo.generate":
        from mflux.models.z_image.variants import ZImage
        model = ZImage(model_config=ModelConfig.z_image_turbo(),
                       model_path=job["modelPath"],
                       quantize=opts.get("quantize"))
        guidance = opts.get("guidance")
        send("phase", phase="denoising",
             text="denoising (%d steps)" % steps)
        image = model.generate_image(seed=seed, prompt=job.get("prompt", ""),
                                     num_inference_steps=steps,
                                     height=height, width=width,
                                     guidance=guidance)
        sources = []
    else:
        from mflux.models.flux2.variants import Flux2Klein, Flux2KleinEdit
        guidance = float(opts.get("guidance", 1.0))
        if guidance != 1.0:
            raise ValueError("distilled klein requires guidance 1.0")
        if job["operation"] == "image.edit":
            if not job.get("assets"):
                raise ValueError("image.edit needs at least one asset")
            model = Flux2KleinEdit(
                model_config=ModelConfig.flux2_klein_4b(),
                model_path=job["modelPath"], quantize=opts.get("quantize"))
            send("phase", phase="denoising",
                 text="editing (%d steps)" % steps)
            image = model.generate_image(
                seed=seed, prompt=job.get("prompt", ""),
                num_inference_steps=steps, height=height, width=width,
                guidance=guidance, image_paths=list(job["assets"]))
            sources = list(job["assets"])
        else:
            model = Flux2Klein(
                model_config=ModelConfig.flux2_klein_4b(),
                model_path=job["modelPath"], quantize=opts.get("quantize"))
            send("phase", phase="denoising",
                 text="denoising (%d steps)" % steps)
            image = model.generate_image(
                seed=seed, prompt=job.get("prompt", ""),
                num_inference_steps=steps, height=height, width=width,
                guidance=guidance)
            sources = []
    send("phase", phase="saving", text="validating output image")
    image.save(out)
    w, h = check_png(out)
    meta = {"path": out, "mime": "image/png",
            "bytes": os.path.getsize(out), "width": w, "height": h,
            "seed": seed, "steps": steps, "recipe": recipe}
    if sources:
        meta["sources"] = sources
    return meta
