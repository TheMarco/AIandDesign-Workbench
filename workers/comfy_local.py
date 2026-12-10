"""Optional supervised private ComfyUI SDXL text-to-image runner (stdlib only).

Launched by the coordinator via guardian in a private temporary cwd and
process group::

    <system-python> workers/comfy_local.py <comfy-python> <repo-root>
        <approved-checkpoint.safetensors> <config.json> <output.png>

The coordinator verifies the ComfyUI git revision and the approved model
file before launch; this script re-checks only local file presence and
never downloads anything or touches any foreground/shared ComfyUI
instance (private ephemeral loopback port only).

Config JSON accepts ONLY: prompt, width, height, steps, seed.
Any other key (nodes/graph/paths/...) is rejected. The prompt graph is a
fixed static SDXL template; nothing from configuration becomes a node,
path, or graph.
"""

import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request

ALLOWED_CONFIG_KEYS = ("prompt", "width", "height", "steps", "seed")

MIN_DIM, MAX_DIM = 64, 2048
MIN_STEPS, MAX_STEPS = 1, 100
MAX_SEED = 2 ** 32 - 1

# Fixed template: seven nodes across six types (two CLIPTextEncode).
FIXED_CLASSES = (
    "CheckpointLoaderSimple",
    "CLIPTextEncode",
    "EmptyLatentImage",
    "KSampler",
    "VAEDecode",
    "SaveImage",
)
NEGATIVE_PROMPT = "low quality, blurry, watermark"
SAMPLER_NAME = "euler"
SCHEDULER = "normal"
CFG = 7.0
FILENAME_PREFIX = "comfy_local"

READY_TIMEOUT_S = 120.0
PROMPT_TIMEOUT_S = 900.0
POLL_S = 2.0
LOG_TAIL_BYTES = 4096

BASE_SUBDIRS = ("models/checkpoints", "output", "temp", "input")


def fail(msg):
    sys.stderr.write("[comfy_local] error: %s\n" % msg)
    sys.stderr.flush()
    raise SystemExit(1)


def ensure_contained(path, root, label):
    real_root = os.path.realpath(root)
    real_path = os.path.realpath(path)
    if real_path != real_root and not real_path.startswith(real_root + os.sep):
        fail("%s escapes private cwd: %s" % (label, path))
    return real_path


def load_config(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            cfg = json.load(fh)
    except (OSError, ValueError) as exc:
        fail("cannot read config JSON: %s" % exc)
    if not isinstance(cfg, dict):
        fail("config JSON must be an object")
    for key in cfg:
        if key not in ALLOWED_CONFIG_KEYS:
            fail("config key not allowed (no nodes/paths/graphs): %r" % key)
    prompt = cfg.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        fail("config 'prompt' must be a non-empty string")
    dims = {}
    for key in ("width", "height"):
        val = cfg.get(key)
        if isinstance(val, bool) or not isinstance(val, int):
            fail("config %r must be an integer" % key)
        if not (MIN_DIM <= val <= MAX_DIM) or val % 8 != 0:
            fail("config %r must be %d..%d in multiples of 8" % (key, MIN_DIM, MAX_DIM))
        dims[key] = val
    steps = cfg.get("steps", 20)
    if isinstance(steps, bool) or not isinstance(steps, int):
        fail("config 'steps' must be an integer")
    if not (MIN_STEPS <= steps <= MAX_STEPS):
        fail("config 'steps' must be %d..%d" % (MIN_STEPS, MAX_STEPS))
    seed = cfg.get("seed", 0)
    if isinstance(seed, bool) or not isinstance(seed, int):
        fail("config 'seed' must be an integer")
    if not (0 <= seed <= MAX_SEED):
        fail("config 'seed' must be 0..%d" % MAX_SEED)
    return {"prompt": prompt, "width": dims["width"], "height": dims["height"],
            "steps": steps, "seed": seed}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}), NoRedirect)


def http_json(opener, method, url, payload=None, timeout=15):
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            if resp.status >= 300:
                fail("server refused redirect/status %s for %s" % (resp.status, url))
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code in (301, 302, 303, 307, 308):
            fail("server redirect rejected for %s" % url)
        fail("http %s %s failed: %s" % (method, url, exc))
    except urllib.error.URLError as exc:
        raise ConnectionError(str(exc))


def pick_loopback_port():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]
    finally:
        sock.close()


def verify_port_owner_lsof(port, child_pid):
    """Require the loopback listener to be owned only by the child pid."""
    try:
        proc = subprocess.run(
            ["lsof", "-nP", "-iTCP:%d" % port, "-sTCP:LISTEN"],
            capture_output=True, text=True, timeout=15)
    except FileNotFoundError:
        fail("lsof not available; refusing to submit prompt")
    except subprocess.SubprocessError as exc:
        fail("lsof probe failed: %s" % exc)
    pids = set()
    for line in proc.stdout.splitlines()[1:]:
        parts = line.split()
        if len(parts) < 3 or "LISTEN" not in line:
            continue
        try:
            pids.add(int(parts[1]))
        except ValueError:
            continue
    if not pids:
        fail("no LISTEN socket found on 127.0.0.1:%d" % port)
    if pids != {child_pid}:
        fail("port %d not solely owned by child pid %d (owners: %s)"
             % (port, child_pid, sorted(pids)))


def build_template(ckpt_name, cfg):
    return {
        "1": {"class_type": "CheckpointLoaderSimple",
              "inputs": {"ckpt_name": ckpt_name}},
        "2": {"class_type": "CLIPTextEncode",
              "inputs": {"text": cfg["prompt"], "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode",
              "inputs": {"text": NEGATIVE_PROMPT, "clip": ["1", 1]}},
        "4": {"class_type": "EmptyLatentImage",
              "inputs": {"width": cfg["width"], "height": cfg["height"],
                         "batch_size": 1}},
        "5": {"class_type": "KSampler",
              "inputs": {"model": ["1", 0], "positive": ["2", 0],
                         "negative": ["3", 0], "latent_image": ["4", 0],
                         "seed": cfg["seed"], "steps": cfg["steps"],
                         "cfg": CFG, "sampler_name": SAMPLER_NAME,
                         "scheduler": SCHEDULER, "denoise": 1.0}},
        "6": {"class_type": "VAEDecode",
              "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveImage",
              "inputs": {"images": ["6", 0],
                         "filename_prefix": FILENAME_PREFIX}},
    }


def check_png_dims(path, width, height):
    try:
        with open(path, "rb") as fh:
            header = fh.read(33)
    except OSError as exc:
        fail("cannot read output PNG: %s" % exc)
    if len(header) < 33 or header[:8] != b"\x89PNG\r\n\x1a\n":
        fail("output is not a valid PNG")
    if header[12:16] != b"IHDR":
        fail("output PNG missing IHDR")
    (w, h) = struct.unpack(">II", header[16:24])
    if w != width or h != height:
        fail("output PNG dimensions %dx%d != requested %dx%d"
             % (w, h, width, height))


def main(argv):
    if len(argv) != 6:
        sys.stderr.write(
            "usage: comfy_local.py <comfy-python> <repo-root> "
            "<checkpoint.safetensors> <config.json> <output.png>\n")
        return 2
    _, comfy_python, repo_root, checkpoint, config_path, output_png = argv
    cwd = os.path.realpath(os.getcwd())

    if not (os.path.isfile(comfy_python) and os.access(comfy_python, os.X_OK)):
        fail("comfy python not executable: %s" % comfy_python)
    main_py = os.path.join(os.path.realpath(repo_root), "main.py")
    if not os.path.isfile(main_py):
        fail("repo root has no main.py: %s" % repo_root)
    ckpt_real = os.path.realpath(checkpoint)
    if not os.path.isfile(ckpt_real) or not ckpt_real.endswith(".safetensors"):
        fail("checkpoint must be an existing .safetensors file")
    if not os.path.isfile(config_path):
        fail("config JSON not found: %s" % config_path)
    ensure_contained(os.path.abspath(config_path), cwd, "config JSON")
    out_abs = os.path.abspath(output_png)
    if not out_abs.endswith(".png"):
        fail("output filename must end in .png")
    ensure_contained(out_abs, cwd, "output PNG")

    cfg = load_config(config_path)
    ckpt_name = os.path.basename(ckpt_real)

    base_dir = os.path.join(cwd, "comfy_local_run")
    out_dir = os.path.join(base_dir, "output")
    tmp_dir = os.path.join(base_dir, "temp")
    log_path = os.path.join(cwd, "comfy_local_run.server.log")
    for sub in BASE_SUBDIRS:
        os.makedirs(os.path.join(base_dir, sub), exist_ok=True)
    link_path = os.path.join(base_dir, "models", "checkpoints", ckpt_name)
    try:
        if os.path.islink(link_path) or os.path.exists(link_path):
            if os.path.realpath(link_path) != ckpt_real:
                fail("checkpoint link name collision: %s" % link_path)
        else:
            os.symlink(ckpt_real, link_path)
    except OSError as exc:
        fail("cannot symlink checkpoint: %s" % exc)

    port = pick_loopback_port()
    env = dict(os.environ)
    for var in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy",
                "https_proxy", "all_proxy"):
        env.pop(var, None)
    env["NO_PROXY"] = "127.0.0.1,localhost"
    env["no_proxy"] = "127.0.0.1,localhost"
    env.setdefault("HF_HUB_OFFLINE", "1")
    env.setdefault("TRANSFORMERS_OFFLINE", "1")
    env.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["XDG_CACHE_HOME"] = os.path.join(base_dir, "cache")
    cmd = [comfy_python, main_py, "--database-url", "sqlite:///" + os.path.join(base_dir, "user", "private.db"),
           "--disable-all-custom-nodes", "--disable-api-nodes",
           "--listen", "127.0.0.1", "--port", str(port),
           "--base-directory", base_dir, "--disable-auto-launch", "--user-directory", os.path.join(base_dir,"user"),
           "--output-directory", out_dir, "--temp-directory", tmp_dir]
    os.makedirs(os.path.join(base_dir,"user"),exist_ok=True)
    log_fh = open(log_path, "wb")
    proc = subprocess.Popen(cmd, cwd=cwd, env=env,
                            stdout=log_fh, stderr=subprocess.STDOUT,
                            start_new_session=False)
    opener = make_opener()
    base_url = "http://127.0.0.1:%d" % port
    prompt_id = None
    try:
        deadline = time.time() + READY_TIMEOUT_S
        while True:
            try:
                http_json(opener, "GET", base_url + "/system_stats", timeout=5)
                break
            except (ConnectionError, ValueError):
                if proc.poll() is not None:
                    fail("comfy server exited early (code %s); see %s"
                         % (proc.returncode, log_path))
                if time.time() > deadline:
                    fail("comfy server not ready within %ds" % READY_TIMEOUT_S)
                time.sleep(0.5)

        verify_port_owner_lsof(port, proc.pid)

        try:
            info = http_json(opener, "GET", base_url + "/object_info", timeout=30)
        except (ConnectionError, ValueError) as exc:
            fail("object_info query failed: %s" % exc)
        if not isinstance(info, dict):
            fail("object_info returned non-object")
        for cls in FIXED_CLASSES:
            if cls not in info:
                fail("required node type missing from server: %s" % cls)
        try:
            choices = info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
        except (KeyError, TypeError, IndexError):
            fail("cannot validate checkpoint choice from object_info")
        if ckpt_name not in list(choices):
            fail("approved checkpoint not offered by server: %s" % ckpt_name)

        template = build_template(ckpt_name, cfg)
        try:
            queued = http_json(opener, "POST", base_url + "/prompt",
                               {"prompt": template}, timeout=30)
            prompt_id = queued.get("prompt_id")
        except (ConnectionError, ValueError) as exc:
            fail("prompt submission failed: %s" % exc)
        if not isinstance(prompt_id, str) or not prompt_id:
            fail("server returned no prompt_id")

        deadline = time.time() + PROMPT_TIMEOUT_S
        entry = None
        while True:
            try:
                hist = http_json(
                    opener, "GET", base_url + "/history/" + prompt_id, timeout=15)
            except (ConnectionError, ValueError) as exc:
                if time.time() > deadline:
                    fail("history wait timed out: %s" % exc)
                time.sleep(POLL_S)
                continue
            if not isinstance(hist, dict) or prompt_id not in hist:
                if time.time() > deadline:
                    fail("prompt_id never appeared in /history")
                time.sleep(POLL_S)
                continue
            entry = hist[prompt_id]
            if isinstance(entry, dict) and entry.get("status", {}).get("completed"):
                break
            if isinstance(entry, dict) and entry.get("status", {}).get("status_str") == "error":
                fail("server reported error for prompt_id %s" % prompt_id)
            if time.time() > deadline:
                fail("generation timed out after %ds" % PROMPT_TIMEOUT_S)
            time.sleep(POLL_S)

        outputs = (entry.get("outputs") or {}) if isinstance(entry, dict) else {}
        node_out = outputs.get("7", {}).get("images", []) if isinstance(outputs, dict) else []
        if not node_out:
            fail("no images recorded for prompt_id %s" % prompt_id)
        src = None
        for item in node_out:
            if not isinstance(item, dict):
                continue
            filename = item.get("filename", "")
            subfolder = item.get("subfolder", "")
            if not isinstance(filename, str) or not filename.endswith(".png"):
                continue
            if os.path.isabs(filename) or os.path.isabs(subfolder):
                fail("server output path escapes runtime layout")
            if ".." in filename.split("/") or ".." in subfolder.split("/"):
                fail("server output path escapes runtime layout")
            kind = item.get("type", "output")
            if kind != "output":
                continue
            root = out_dir
            cand = os.path.realpath(os.path.join(root, subfolder, filename))
            ensure_contained(cand, out_dir, "server output")
            if os.path.isfile(cand):
                src = cand
                break
        if src is None:
            fail("no PNG produced for prompt_id %s" % prompt_id)

        check_png_dims(src, cfg["width"], cfg["height"])
        os.makedirs(os.path.dirname(out_abs) or cwd, exist_ok=True)
        shutil.copyfile(src, out_abs)
        check_png_dims(out_abs, cfg["width"], cfg["height"])
    finally:
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=10)
        except (OSError, subprocess.SubprocessError):
            pass
        try:
            log_fh.close()
        except OSError:
            pass
        if prompt_id is None:
            try:
                with open(log_path, "rb") as fh:
                    fh.seek(0, os.SEEK_END)
                    size = fh.tell()
                    fh.seek(max(0, size - LOG_TAIL_BYTES))
                    sys.stderr.write(fh.read().decode("utf-8", "replace"))
                    sys.stderr.flush()
            except OSError:
                pass
        shutil.rmtree(base_dir, ignore_errors=True)

    sys.stdout.write(json.dumps({"ok": True, "output": out_abs,
                                 "width": cfg["width"],
                                 "height": cfg["height"],
                                 "prompt_id": prompt_id}) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
