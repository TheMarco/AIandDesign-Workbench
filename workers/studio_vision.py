"""Local studio-vision CLI: mask, depth, and document capture.

Usage (run from ``workers/``, or as ``python workers/studio_vision.py ...``)::

    python studio_vision.py mask --model DIR --input IN.png --output OUT.png --point X,Y
    python studio_vision.py depth --model DIR --input IN.png --output OUT.png
    python studio_vision.py document --model DIR --input IN.pdf --output OUT.md

* ``mask`` -- single-foreground-point segmentation with the official
  ``apple/coreml-sam2.1-small`` packages (separate image encoder, prompt
  encoder, mask decoder ``.mlpackage`` dirs). Binary (0/255) PNG at input size.
* ``depth`` -- monocular depth with ``apple/coreml-depth-anything-v2-small``.
  Grayscale PNG at input size (near = bright).
* ``document`` -- page-to-Markdown with IBM Granite Docling 258M via
  Transformers (``AutoProcessor``/``AutoModelForVision2Seq``, Idefics3,
  ``local_files_only``). Image or PDF input (pages rasterized with pypdfium2).

Rules: ``--model``/``--input`` must be local paths (never URLs); no weight
downloads at inference (``HF_HUB_OFFLINE``/``TRANSFORMERS_OFFLINE`` set).
Orientation is preserved via EXIF transpose; ``--point X,Y`` is in oriented
input pixels, top-left origin. Bounds: PDFs capped at --max-pages and 2048 px
longest edge; single images capped at 4096 px longest edge.
"""

import argparse
import os
import sys

SAM_SIZE = 1024
MAX_IMAGE_EDGE = 4096
MAX_PAGE_EDGE = 2048
MAX_PDF_PAGES = 50
DOCLING_PROMPT = "Convert this page to docling."


def fail(msg):
    print("studio_vision: error: %s" % msg, file=sys.stderr)
    raise SystemExit(2)


def local_file(path, what):
    if not path or "://" in path:
        fail("%s must be a local path, not a URL: %r" % (what, path))
    if not os.path.isfile(path):
        fail("%s does not exist: %s" % (what, path))
    return os.path.abspath(path)


def local_dir(path, what="--model"):
    if not path or "://" in path:
        fail("%s must be a local directory, not a URL: %r" % (what, path))
    if not os.path.isdir(path):
        fail("%s is not a directory: %s" % (what, path))
    return os.path.abspath(path)


def ensure_parent(path):
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)


def force_offline():
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def parse_point(text, width, height):
    try:
        xs, ys = text.split(",")
        x, y = float(xs), float(ys)
    except ValueError:
        fail("--point must be X,Y in input pixels (got %r)" % text)
    if not (0 <= x < width and 0 <= y < height):
        fail("--point %g,%g outside %dx%d image" % (x, y, width, height))
    return x, y


def oriented_image(path, max_edge=MAX_IMAGE_EDGE):
    """EXIF-transposed RGB image, downscaled so longest edge <= max_edge."""
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    if max(img.size) > max_edge:
        img = img.resize(
            tuple(max(1, round(s * max_edge / max(img.size)))
                  for s in img.size), Image.BILINEAR)
    return img


def find_package(model_dir, *needles):
    for name in sorted(os.listdir(model_dir)):
        full = os.path.join(model_dir, name)
        if (name.endswith(".mlpackage") and os.path.isdir(full)
                and all(n in name for n in needles)):
            return full
    fail("no .mlpackage matching %s in %s" % (needles, model_dir))


def load_coreml(pkg_path):
    try:
        import coremltools as ct
    except ImportError:
        fail("coremltools not installed")
    return ct.models.MLModel(
        pkg_path, compute_units=ct.ComputeUnit.ALL), ct


# ---------------------------------------------------------------------------
# mask: SAM 2.1 small, encoder -> prompt encoder -> decoder
# ---------------------------------------------------------------------------

def cmd_mask(args):
    import numpy as np
    from PIL import Image
    model_dir = local_dir(args.model)
    in_path = local_file(args.input, "--input")
    if in_path.lower().endswith(".pdf"):
        fail("mask needs an image input, not a PDF")
    if not args.point:
        fail("mask requires --point X,Y (single foreground point)")
    if not args.output.lower().endswith(".png"):
        fail("--output for mask must end in .png")
    img = oriented_image(in_path)
    w, h = img.size
    x, y = parse_point(args.point, w, h)

    enc, ct = load_coreml(find_package(model_dir, "ImageEncoder"))
    pemb, _ = load_coreml(find_package(model_dir, "PromptEncoder"))
    dec, _ = load_coreml(find_package(model_dir, "MaskDecoder"))

    # Apple sample: stretch to the 1024 square; points normalized then x1024.
    emb = enc.predict({"image": img.resize((SAM_SIZE, SAM_SIZE),
                                           Image.BILINEAR)})
    pt = np.array([[[x / w * SAM_SIZE, y / h * SAM_SIZE]]],
                  dtype=np.float16)
    pe = pemb.predict({"points": pt,
                       "labels": np.array([[1]], dtype=np.float16)})
    dm = dec.predict({"image_embedding": emb["image_embedding"],
                      "sparse_embedding": pe["sparse_embeddings"],
                      "dense_embedding": pe["dense_embeddings"],
                      "feats_s0": emb["feats_s0"],
                      "feats_s1": emb["feats_s1"]})
    masks = np.asarray(dm["low_res_masks"], dtype=np.float32)[0]
    scores = np.asarray(dm["scores"], dtype=np.float32).ravel()
    best = masks[int(np.argmax(scores))]
    logits = Image.fromarray(best).resize((w, h), Image.BILINEAR)
    ensure_parent(args.output)
    Image.fromarray((np.asarray(logits) > 0).astype("uint8") * 255
                    ).convert("L").save(args.output)
    print("wrote %s (%dx%d score=%.3f)" % (args.output, w, h,
                                           float(scores.max())))


# ---------------------------------------------------------------------------
# depth: Depth Anything V2 small (image in, depth image out)
# ---------------------------------------------------------------------------

def cmd_depth(args):
    import numpy as np
    from PIL import Image
    model_dir = local_dir(args.model)
    in_path = local_file(args.input, "--input")
    if in_path.lower().endswith(".pdf"):
        fail("depth needs an image input, not a PDF")
    if args.point:
        fail("--point is mask-only; depth takes no point")
    if not args.output.lower().endswith(".png"):
        fail("--output for depth must end in .png")
    img = oriented_image(in_path)
    w, h = img.size
    model, _ = load_coreml(find_package(model_dir, "DepthAnything"))
    spec = model.get_spec()
    mw, mh = spec.description.input[0].type.imageType.width, \
        spec.description.input[0].type.imageType.height
    out = model.predict(
        {"image": img.resize((mw, mh), Image.BILINEAR)})
    depth = out[spec.description.output[0].name]
    if isinstance(depth, Image.Image):  # 16/32-bit depth image
        depth = np.asarray(depth, dtype=np.float32)
    else:
        depth = np.asarray(depth, dtype=np.float32).squeeze()
        while depth.ndim > 2:
            depth = depth[0]
    if depth.ndim == 3:  # multi-channel: luminance
        depth = depth[..., 0] * 0.299 + depth[..., 1] * 0.587 \
            + depth[..., 2] * 0.114
    lo, hi = float(depth.min()), float(depth.max())
    norm = np.zeros_like(depth) if hi <= lo else (depth - lo) / (hi - lo)
    # DepthAnything V2: larger values are nearer -> near renders bright.
    gray = Image.fromarray((norm * 255).round().astype("uint8")).convert("L")
    ensure_parent(args.output)
    gray.resize((w, h), Image.BILINEAR).save(args.output)
    print("wrote %s (%dx%d range=%.4g..%.4g)" % (args.output, w, h, lo, hi))


# ---------------------------------------------------------------------------
# document: Granite Docling 258M -> doctags -> Markdown
# ---------------------------------------------------------------------------

def docling_device():
    import torch
    if torch.cuda.is_available():
        return "cuda", torch.bfloat16
    if getattr(torch.backends, "mps", None) is not None \
            and torch.backends.mps.is_available():
        return "mps", torch.bfloat16
    return "cpu", torch.float32


def load_docling(model_dir):
    force_offline()
    try:
        from transformers import AutoModelForVision2Seq, AutoProcessor
    except ImportError:
        fail("transformers not installed")
    if not os.path.exists(os.path.join(model_dir, "config.json")) \
            or not any(n.endswith(".safetensors") for n in
                       os.listdir(model_dir)):
        fail("incomplete Docling pipeline in %s" % model_dir)
    import torch
    device, dtype = docling_device()
    processor = AutoProcessor.from_pretrained(
        model_dir, local_files_only=True, trust_remote_code=False)
    model = AutoModelForVision2Seq.from_pretrained(
        model_dir, local_files_only=True, trust_remote_code=False,
        torch_dtype=dtype).to(device)
    model.eval()
    return processor, model, device


def docling_page_markdown(processor, model, device, image, name, max_tokens):
    import torch
    messages = [{"role": "user", "content": [
        {"type": "image"}, {"type": "text", "text": DOCLING_PROMPT}]}]
    prompt = processor.apply_chat_template(messages,
                                           add_generation_prompt=True)
    inputs = processor(text=prompt, images=[image],
                       return_tensors="pt").to(device)
    plen = inputs["input_ids"].shape[1]
    with torch.no_grad():
        gen = model.generate(**inputs, max_new_tokens=max_tokens)
    doctags = processor.decode(gen[0][plen:],
                               skip_special_tokens=False).strip()
    from docling_core.types.doc.document import DocTagsDocument
    from docling_core.types.doc import DoclingDocument
    doctags_doc = DocTagsDocument.from_doctags_and_image_pairs(
        [doctags], [image])
    doc = DoclingDocument.load_from_doctags(doctags_doc,
                                            document_name=name)
    return doc.export_to_markdown()


def rasterize_pdf(path, max_pages):
    try:
        import pypdfium2 as pdfium
    except ImportError:
        fail("pypdfium2 not installed")
    pdf = pdfium.PdfDocument(path)
    if len(pdf) > max_pages:
        fail("%s has %d pages (limit --max-pages %d)"
             % (path, len(pdf), max_pages))
    pages = []
    for i, page in enumerate(pdf):
        pw, ph = page.get_size()
        scale = min(2.0, MAX_PAGE_EDGE / max(pw, ph))
        pages.append(page.render(scale=scale).to_pil().convert("RGB"))
    return pages


def cmd_document(args):
    model_dir = local_dir(args.model)
    in_path = local_file(args.input, "--input")
    if args.point:
        fail("--point is mask-only; document takes no point")
    if not args.output.lower().endswith(".md"):
        fail("--output for document must end in .md")
    processor, model, device = load_docling(model_dir)
    if in_path.lower().endswith(".pdf"):
        pages = rasterize_pdf(in_path, args.max_pages)
        name = os.path.basename(in_path)
    elif in_path.lower().endswith((".png", ".jpg", ".jpeg", ".webp",
                                   ".tif", ".tiff", ".bmp")):
        pages = [oriented_image(in_path, MAX_PAGE_EDGE)]
        name = os.path.basename(in_path)
    else:
        fail("--input must be an image or a PDF: %s" % in_path)
    parts = []
    for n, page in enumerate(pages, 1):
        parts.append("<!-- page %d -->" % n)
        parts.append(docling_page_markdown(processor, model, device, page,
                                           "%s p%d" % (name, n),
                                           args.max_tokens))
    ensure_parent(args.output)
    with open(args.output, "w", encoding="utf-8") as fh:
        fh.write("\n\n".join(p for p in parts if p).strip() + "\n")
    print("wrote %s (%d pages)" % (args.output, len(pages)))


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser():
    p = argparse.ArgumentParser(
        prog="studio_vision.py",
        description="Local mask / depth / document capture "
                    "(Core ML SAM2.1 + DepthAnythingV2, Docling 258M).")
    sub = p.add_subparsers(dest="cmd", required=True)

    m = sub.add_parser("mask", help="segment one foreground point (PNG out)")
    m.add_argument("--model", required=True,
                   help="dir with the three SAM2.1 .mlpackage dirs")
    m.add_argument("--input", required=True, help="input image file")
    m.add_argument("--output", required=True, help="output PNG file")
    m.add_argument("--point", required=True,
                   help="foreground point X,Y in input pixels, top-left "
                        "origin (e.g. 320,240)")
    m.set_defaults(func=cmd_mask)

    d = sub.add_parser("depth", help="monocular depth map (grayscale PNG out)")
    d.add_argument("--model", required=True,
                   help="dir with the DepthAnythingV2 .mlpackage")
    d.add_argument("--input", required=True, help="input image file")
    d.add_argument("--output", required=True, help="output PNG file")
    d.add_argument("--point", default=None,
                   help="rejected: mask-only option")
    d.set_defaults(func=cmd_depth)

    c = sub.add_parser("document",
                       help="document pages to Markdown (image or PDF)")
    c.add_argument("--model", required=True,
                   help="Granite Docling 258M Transformers dir")
    c.add_argument("--input", required=True, help="image or PDF file")
    c.add_argument("--output", required=True, help="output .md file")
    c.add_argument("--point", default=None, help="rejected: mask-only option")
    c.add_argument("--max-pages", type=int, default=MAX_PDF_PAGES)
    c.add_argument("--max-tokens", type=int, default=4096)
    c.set_defaults(func=cmd_document)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
