"""Owned per-execution child: does the real upstream work.

Invoked by workers/run.py as `<python> -I exec_child.py JOB.json PROGRESS.jsonl`.
Appends phase/delta/result/error frames (same schema, child-local id) to the
progress file; the parent re-emits them under the protocol request id.
Heavy third-party imports happen only here, never in run.py. Offline flags
are set by the parent env and re-asserted here before any import.
"""

import json
import os
import sys
import traceback

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

WORKERS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, WORKERS_DIR)


def main():
    job_path, prog_path = sys.argv[1], sys.argv[2]
    with open(job_path, "r", encoding="utf-8") as fh:
        job = json.load(fh)

    # The parent tails complete lines. Flush each frame without reopening
    # the file for every generated token.
    with open(prog_path, "a", encoding="utf-8", buffering=1) as progress:
        def send(kind, **kw):
            obj = {"id": job.get("id", ""), "type": kind}
            obj.update(kw)
            progress.write(json.dumps(obj) + "\n")

        try:
            from adapters import run_job
            data = run_job(job, send)
            send("result", data=data)
        except Exception as exc:  # noqa: BLE001 - must surface as error frame
            send("error", message="%s: %s" % (type(exc).__name__, exc),
                 data={"traceback": traceback.format_exc(limit=8)})
            sys.exit(3)


if __name__ == "__main__":
    main()
