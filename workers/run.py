"""Local AI Workbench - managed Python worker entry point (stdlib only).

Coordinator spawns exactly one owned process per execution site::

    <python> -I workers/run.py

Private JSONL over inherited stdin/stdout (one JSON object per line).
Diagnostics go to stderr only; stdout carries protocol frames.

Request:  {v:1, id, op, operation?, modelPath?, prompt?, messages?,
           assets?, outputDir?, options?}
  op: hello|validate|prepare|execute|health|cancel|release|shutdown
  operation (trusted workload for validate/prepare/execute):
    text.generate | image.generate | image.edit | audio.transcribe |
    audio.synthesize | audio.understand | audio.generate

Frame:    {v:1, id, type:'phase'|'delta'|'result'|'error',
           text?, phase?, data?, message?}
  result data for media: {path, ...metadata}; for text: {text}.

execute spawns exactly one owned child process (workers/exec_child.py)
per execution; cancel/release/shutdown terminate it (SIGTERM, then
SIGKILL after a grace period). The child does every heavy import, so
this parent stays stdlib-only and responsive. Offline is enforced for
the child (HF_HUB_OFFLINE/TRANSFORMERS_OFFLINE); modelPath/assets must
be complete local paths -- no URL, no implicit download, ever.
"""

import json
import os
import queue
import signal
import subprocess
import sys
import tempfile
import threading
import time

PROTOCOL_V = 1
WORKERS_DIR = os.path.dirname(os.path.abspath(__file__))
CHILD_SCRIPT = os.path.join(WORKERS_DIR, "exec_child.py")

TRUSTED_OPERATIONS = (
    "text.generate",
    "decision.score",
    "image.generate",
    "image.edit",
    "audio.transcribe",
    "audio.synthesize",
    "audio.understand",
    "audio.generate",
)

OPS = ("hello", "validate", "prepare", "execute", "health",
       "cancel", "release", "shutdown")

# Operation -> required request fields beyond modelPath/outputDir.
REQUIRED_INPUTS = {
    "decision.score": ("prompt",),
    "text.generate": ("prompt|messages",),
    "image.generate": ("prompt",),
    "image.edit": ("prompt", "assets>=1"),
    "audio.transcribe": ("assets>=1",),
    "audio.synthesize": ("prompt",),
    "audio.understand": ("prompt", "assets>=1"),
    "audio.generate": ("prompt",),
}

OFFLINE_ENV = {
    "HF_HUB_OFFLINE": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_DISABLE_TELEMETRY": "1",
}

_start_time = time.time()
_out_lock = threading.Lock()
_active = {"proc": None, "id": None, "cancel": False, "lock": threading.Lock()}


def log(msg):
    sys.stderr.write("[run.py] %s\n" % msg)
    sys.stderr.flush()


def emit(obj):
    with _out_lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()


def frame(req_id, kind, **kw):
    obj = {"v": PROTOCOL_V, "id": req_id, "type": kind}
    obj.update(kw)
    return obj


def err(req_id, message, data=None):
    kw = {"message": message}
    if data is not None:
        kw["data"] = data
    emit(frame(req_id, "error", **kw))


def looks_remote(s):
    low = s.lower()
    return ("://" in s) or low.startswith(("http:", "https:", "ftp:",
                                           "s3:", "hf:", "huggingface:"))


def check_request(req):
    """Return list of rejection reasons (empty == valid). Never touches net."""
    errors = []
    if not isinstance(req, dict):
        return ["request must be a JSON object"]
    if req.get("v") != PROTOCOL_V:
        errors.append("unsupported protocol v (want 1)")
    op = req.get("op")
    if op not in OPS:
        errors.append("unknown op (want one of %s)" % ",".join(OPS))
        return errors
    if not req.get("id") or not isinstance(req.get("id"), str):
        errors.append("missing string id")
    if op in ("validate", "prepare", "execute"):
        operation = req.get("operation")
        if operation not in TRUSTED_OPERATIONS:
            errors.append("untrusted/missing operation (want one of %s)"
                          % ",".join(TRUSTED_OPERATIONS))
            return errors
        mp = req.get("modelPath")
        if not mp or not isinstance(mp, str):
            errors.append("missing modelPath (complete local path required)")
        elif looks_remote(mp):
            errors.append("modelPath must be a local path, not a URL")
        elif not os.path.isabs(mp):
            errors.append("modelPath must be absolute")
        elif not os.path.exists(mp):
            errors.append("modelPath does not exist: %s" % mp)
        out = req.get("outputDir")
        if not out or not isinstance(out, str):
            errors.append("missing outputDir (absolute local path required)")
        elif looks_remote(out) or not os.path.isabs(out):
            errors.append("outputDir must be an absolute local path")
        assets = req.get("assets", [])
        if not isinstance(assets, list):
            errors.append("assets must be a list of absolute paths")
        else:
            for a in assets:
                if not isinstance(a, str) or looks_remote(a):
                    errors.append("asset must be a local path, not a URL: %r" % a)
                    break
                if not os.path.isabs(a):
                    errors.append("asset must be absolute: %s" % a)
                    break
                if not os.path.exists(a):
                    errors.append("asset does not exist: %s" % a)
                    break
        opts = req.get("options", {})
        if opts is not None and not isinstance(opts, dict):
            errors.append("options must be an object")
        need = REQUIRED_INPUTS[operation]
        if "prompt|messages" in need and not (req.get("prompt") or req.get("messages")):
            errors.append("text.generate needs prompt or messages")
        if "prompt" in need and operation != "text.generate" and not req.get("prompt"):
            errors.append("%s needs prompt" % operation)
        if "assets>=1" in need and not req.get("assets") and not (req.get("op") == "prepare" and req.get("componentCheck") is True):
            errors.append("%s needs at least one asset" % operation)
        if req.get("prompt") is not None and not isinstance(req.get("prompt"), str):
            errors.append("prompt must be a string")
        if req.get("messages") is not None and not isinstance(req.get("messages"), list):
            errors.append("messages must be a list")
    return errors


def do_hello(req_id, req):
    import platform
    emit(frame(req_id, "result", data={
        "backend": "managed-python-worker",
        "protocol": PROTOCOL_V,
        "python": platform.python_version(),
        "stdlib_only": True,
        "operations": list(TRUSTED_OPERATIONS),
        "ops": list(OPS),
        "locality": "local-only; no network in inference path",
    }))


def do_validate(req_id, req):
    errors = check_request(req)
    if errors:
        err(req_id, "rejected: " + "; ".join(errors),
            data={"valid": False, "errors": errors})
    else:
        emit(frame(req_id, "result", data={
            "valid": True, "operation": req["operation"],
            "checks": ["trusted operation", "local absolute paths exist",
                       "required inputs present"],
        }))


def probe_import(name):
    import importlib.util
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:  # noqa: BLE001 - probe must never raise
        return False


# operation -> upstream modules probed (presence only, never imported here).
RUNTIME_PROBES = {
    "text.generate": ("mlx_lm",),
    "image.generate": ("mflux",),
    "image.edit": ("mflux",),
    "audio.transcribe": ("mlx_audio", "mlx_lm"),
    "audio.synthesize": ("mlx_audio", "mlx_lm"),
    "audio.understand": ("mlx_audio", "mlx_lm"),
    "audio.generate": ("acestep", "stable_audio_tools", "diffusers"),
}


def do_prepare(req_id, req):
    errors = check_request(req)
    if errors:
        err(req_id, "rejected: " + "; ".join(errors),
            data={"valid": False, "errors": errors})
        return
    operation = req["operation"]
    emit(frame(req_id, "phase", phase="preparing",
               text="checking local components for %s" % operation))
    mp = req["modelPath"]
    from pathlib import Path
    root = Path(mp)
    missing = []
    opts = req.get("options") or {}
    if not root.is_dir():
        missing.append("model directory")
    elif opts.get("variant") == "acestep":
        for sub in ("acestep-v15-turbo","Qwen3-Embedding-0.6B","vae"):
            if not (root/sub/"config.json").is_file() or not any((root/sub).glob("*.safetensors")):
                missing.append(sub)
    elif operation.startswith("image."):
        for sub in ["transformer", "vae", "text_encoder"]:
            if not any((root / sub).glob("*.safetensors")):
                missing.append(sub + " weights")
        if not any((root / "tokenizer").glob("*token*")):
            missing.append("tokenizer assets")
    else:
        for name in ["config.json"]:
            if not (root / name).is_file():
                missing.append(name)
        if not any(root.glob("*.safetensors")):
            missing.append("model weights")
        if operation in ("text.generate", "audio.transcribe", "audio.understand") and not (root/"tokenizer.json").is_file():
            missing.append("tokenizer.json")
        if "kokoro" in str(opts.get("recipe", "")) and not (root/"voices").is_dir():
            missing.append("local preset voice assets")
    for index in root.rglob("*.safetensors.index.json"):
        files = json.loads(index.read_text()).get("weight_map", {}).values()
        for name in set(files):
            if not (index.parent / name).is_file():
                missing.append(name)
    modules = {"text.generate": "mlx_lm", "decision.score":"mlx_lm", "image.generate": "mflux", "image.edit": "mflux"}
    runtime = "acestep" if opts.get("variant") == "acestep" else modules.get(operation, "mlx_audio")
    if not probe_import(runtime):
        missing.append(runtime)
    emit(frame(req_id, "result", data={"ready": not missing, "missing": missing,
        "operation": operation, "offline_enforced": True, "modelPath": mp}))


def tail_progress(path, req_id, stop):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            while True:
                line = fh.readline()
                if not line:
                    if stop.is_set():
                        break
                    time.sleep(0.05)
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                kind = ev.get("type", "phase")
                if kind not in ("phase", "delta", "result", "error"):
                    continue
                out = {"v": PROTOCOL_V, "id": req_id, "type": kind}
                for k in ("text", "phase", "data", "message"):
                    if k in ev:
                        out[k] = ev[k]
                emit(out)
                if kind in ("result", "error"):
                    return
    except Exception as exc:  # noqa: BLE001 - tail must not kill parent
        log("progress tail ended: %s" % exc)


def do_execute(req_id, req):
    errors = check_request(req)
    if errors:
        err(req_id, "rejected: " + "; ".join(errors),
            data={"valid": False, "errors": errors})
        return
    with _active["lock"]:
        if _active["proc"] is not None and _active["proc"].poll() is None:
            err(req_id, "busy: execution %s still running" % _active["id"])
            return
        try:
            os.makedirs(req["outputDir"], exist_ok=True)
        except OSError as exc:
            err(req_id, "cannot create outputDir: %s" % exc)
            return
        job = {k: req.get(k) for k in ("v", "id", "operation", "modelPath",
                                       "prompt", "messages", "assets",
                                       "outputDir", "options")}
        job["options"] = job.get("options") or {}
        try:
            fd, job_path = tempfile.mkstemp(prefix="job-", suffix=".json",
                                            dir=req["outputDir"])
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(job, fh)
            prog_path = os.path.join(req["outputDir"], "progress-%s.jsonl" % req_id)
            open(prog_path, "w").close()
            log_path = os.path.join(req["outputDir"], "stderr-%s.log" % req_id)
            log_fh = open(log_path, "w", encoding="utf-8")
        except OSError as exc:
            err(req_id, "cannot stage job files: %s" % exc)
            return
        env = dict(os.environ)
        env.update(OFFLINE_ENV)
        try:
            proc = subprocess.Popen(
                [sys.executable, "-I", "-B", CHILD_SCRIPT, job_path, prog_path],
                stdout=subprocess.DEVNULL, stderr=log_fh,
                stdin=subprocess.DEVNULL, env=env,
                start_new_session=False)
        except Exception as exc:  # noqa: BLE001 - report spawn failure
            log_fh.close()
            err(req_id, "cannot spawn worker: %s" % exc)
            return
        _active.update(proc=proc, id=req_id, cancel=False)
    emit(frame(req_id, "phase", phase="running",
               text="spawned owned worker pid %s" % proc.pid))
    stop = threading.Event()
    tailer = threading.Thread(target=tail_progress,
                              args=(prog_path, req_id, stop), daemon=True)
    tailer.start()
    rc = proc.wait()
    stop.set()
    tailer.join(timeout=5)
    with _active["lock"]:
        was_cancel = _active["cancel"]
        _active.update(proc=None, id=None, cancel=False)
    try:
        log_fh.close()
    except Exception:  # noqa: BLE001 - already closing down
        pass
    if was_cancel:
        err(req_id, "cancelled by supervisor", data={"cancelled": True})
    elif rc != 0:
        # The coordinator removes the job folder as soon as we return.
        err(req_id, "The local engine stopped (status %s). Open Models → Quick install → Fix everything to check the model and runtime." % rc)


def stop_active(grace=5.0):
    with _active["lock"]:
        proc, jid = _active["proc"], _active["id"]
        if proc is None or proc.poll() is not None:
            return False, None
        _active["cancel"] = True
    try:
        proc.terminate()
    except Exception:  # noqa: BLE001 - fall through to kill
        pass
    try:
        proc.wait(timeout=grace)
    except subprocess.TimeoutExpired:
        try:
            proc.kill()
        except Exception:  # noqa: BLE001 - already exiting
            pass
        proc.wait()
    return True, jid


def do_health(req_id, req):
    with _active["lock"]:
        busy = _active["proc"] is not None and _active["proc"].poll() is None
        jid = _active["id"] if busy else None
    emit(frame(req_id, "result", data={
        "alive": True, "uptime_s": round(time.time() - _start_time, 1),
        "busy": busy, "active_id": jid,
    }))


def main():
    log("ready (pid %s, stdlib-only)" % os.getpid())
    stdin = sys.stdin.buffer
    while True:
        line = stdin.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            emit({"v": PROTOCOL_V, "id": "", "type": "error",
                  "message": "bad JSON line: %s" % exc})
            continue
        req_id = req.get("id", "") if isinstance(req, dict) else ""
        op = req.get("op") if isinstance(req, dict) else None
        if op == "hello":
            do_hello(req_id, req)
        elif op == "validate":
            do_validate(req_id, req)
        elif op == "prepare":
            do_prepare(req_id, req)
        elif op == "execute":
            thr = threading.Thread(target=do_execute, args=(req_id, req),
                                   daemon=True)
            thr.start()
        elif op == "health":
            do_health(req_id, req)
        elif op == "cancel":
            stopped, jid = stop_active()
            emit(frame(req_id, "result", data={"requested": True,
                                               "acknowledged": stopped,
                                               "target": jid}))
        elif op == "release":
            stopped, jid = stop_active()
            emit(frame(req_id, "result", data={"released": True,
                                               "stopped_active": stopped,
                                               "target": jid}))
        elif op == "shutdown":
            stop_active()
            emit(frame(req_id, "result", data={"shutdown": True}))
            return
        else:
            err(req_id, "unknown op (want one of %s)" % ",".join(OPS))


if __name__ == "__main__":
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    main()
