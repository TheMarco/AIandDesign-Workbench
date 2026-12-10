"""Adapter registry: operation -> adapter module. Lazy imports only."""

OPERATIONS = {
    "decision.score": "scoring",
    "text.generate": "mlx_text",
    "image.generate": "mflux_image",
    "image.edit": "mflux_image",
    "audio.transcribe": "mlx_audio",
    "audio.synthesize": "mlx_audio",
    "audio.understand": "mlx_audio",
    "audio.generate": "creative_audio",
}


def run_job(job, send):
    import importlib
    operation = job.get("operation")
    mod_name = OPERATIONS.get(operation)
    if mod_name is None:
        raise ValueError("untrusted operation: %r" % (operation,))
    mod = importlib.import_module("adapters." + mod_name)
    return mod.run(job, send)
