#!/bin/sh
set -eu
case "${1:-}" in transcribe|mlx_text|image|audio|acestep) family=$1 ;; *) echo "Choose transcribe, mlx_text, image audio or acestep" >&2; exit 2 ;; esac
base=${WB_WORKER_ENVS:-"$HOME/Library/Application Support/Local AI Workbench/environments"}
uv venv --python 3.11 --allow-existing "$base/$family"
uv pip sync --python "$base/$family/bin/python" --require-hashes "environments/$family.lock"
