"""Managed MLX text adapter (mlx-lm 0.32.2). Real upstream calls only.

Verified against local source mlx-lm/mlx_lm/:
- from mlx_lm.utils import load  (load(path_or_hf_repo, ...); existing
  local dirs are used as-is by _download, no Hub fetch)
- tokenizer.apply_chat_template(messages, add_generation_prompt=True, enable_thinking=False)
- from mlx_lm.sample_utils import make_sampler
- from mlx_lm.generate import generate(model, tokenizer, prompt,
  max_tokens=..., sampler=...)
- local config.json max_position_embeddings bounds the prompt; newer
  configs may use a different key, in which case we report and refuse
  rather than guess.
"""

import json
import os

from ._common import local_dir, need_runtime, out_path


def check(job):
    return local_dir(job.get("modelPath"), minimum=("config.json",))


def _context_limit(model_path):
    with open(os.path.join(model_path, "config.json"),
              encoding="utf-8") as fh:
        cfg = json.load(fh)
    cfg = cfg.get("text_config", cfg)
    for key in ("max_position_embeddings", "max_text_length", "max_seq_len"):
        if isinstance(cfg.get(key), int):
            return cfg[key], key
    return None, ""


def run(job, send):
    errors = check(job)
    if errors:
        raise FileNotFoundError("; ".join(errors))
    need_runtime(("mlx_lm",), "text.mlx-lm")
    from mlx_lm.generate import stream_generate  # lazy: heavy import only in child
    from mlx_lm.sample_utils import make_sampler
    from mlx_lm.utils import load

    send("phase", phase="loading", text="loading mlx-lm model")
    model, tokenizer = load(job["modelPath"], trust_remote_code=False)
    opts = job.get("options") or {}
    if job.get("messages"):
        prompt_tokens = tokenizer.apply_chat_template(
            job["messages"], add_generation_prompt=True, enable_thinking=False)
    else:
        prompt_tokens = tokenizer.encode(job.get("prompt", ""))
    limit, key = _context_limit(job["modelPath"])
    if limit is None:
        raise ValueError(
            "no context-length key in config.json (looked for "
            "max_position_embeddings/max_text_length/max_seq_len); "
            "refusing to guess")
    if opts.get("fit_to_context") and opts.get("context_budget"):
        limit = min(limit, int(opts["context_budget"]))
    requested = opts.get("max_tokens", 512)
    max_tokens = limit if requested == "max" else int(requested)
    if opts.get("fit_to_context"):
        max_tokens = min(max_tokens, limit - len(prompt_tokens))
        if max_tokens < 1:
            raise ValueError("No room for a reply. Shorten the conversation or load a larger context.")
    if len(prompt_tokens) + max_tokens > limit:
        raise ValueError(
            "prompt (%d tok) + max_tokens (%d) exceeds %s=%d"
            % (len(prompt_tokens), max_tokens, key, limit))
    send("phase", phase="generating", text="generating text")
    chunks = []
    finish = "stop"
    for response in stream_generate(model, tokenizer, prompt_tokens, max_tokens=max_tokens,
            sampler=make_sampler(temp=float(opts.get("temperature", 0.0)))):
        finish = getattr(response, "finish_reason", None) or finish
        chunks.append(response.text)
        send("delta", text=response.text)
    text = "".join(chunks)
    if not text:
        raise RuntimeError("mlx-lm produced no text")
    path = out_path(job, "output.txt")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    return {"text": text, "path": path, "context_key": key, "max_tokens": max_tokens, "finish": finish,
            "context_limit": limit,
            "prompt_tps": getattr(response, "prompt_tps", None),
            "generation_tps": getattr(response, "generation_tps", None),
            "generation_tokens": getattr(response, "generation_tokens", None),
            "prompt_tokens": len(prompt_tokens)}
