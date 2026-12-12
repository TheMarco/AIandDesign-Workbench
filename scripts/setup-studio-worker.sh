#!/bin/sh
set -eu
family=${1:?worker family required (try: studio-mesh)}
library=${2:?model library required (absolute path)}
case "$family" in
  image|audio|kokoro|mlx_text|transcribe|acestep|\
  studio-vision|studio-search|studio-sound|studio-midi|studio-parakeet|studio-diarize|studio-mesh|studio-upscale|studio-denoise|studio-ideogram) ;;
  *) echo "Unknown worker family: $family" >&2; exit 2;;
esac
case "$library" in /*) ;; *) echo "Choose an absolute model library" >&2; exit 2;; esac

# The coordinator verifies and extracts the runtime archives on this drive.
uv_bin=${3:?verified uv required}
omp=${4:-}
locks_dir=$(cd "$(dirname "$0")/../environments" && pwd)
lock="$locks_dir/$family.lock"
if [ ! -f "$lock" ]; then
  echo "No locked dependencies ship for family: $family" >&2
  exit 1
fi

base="$library/.workbench-envs"
cache="$library/.workbench-cache"
tmp="$cache/tmp"
export UV_CACHE_DIR="$cache/uv" UV_LINK_MODE=hardlink UV_PYTHON_INSTALL_DIR="$cache/python"
export TMPDIR="$tmp" XDG_CACHE_HOME="$cache" HF_HOME="$cache/huggingface" TORCH_HOME="$cache/torch"
mkdir -p "$base" "$tmp"
signature=$(cat "$lock" "$0" | /usr/bin/shasum -a 256 | cut -d' ' -f1)
marker="$base/$family/.workbench-ready"
if [ "${5:-normal}" != repair ] && [ -x "$base/$family/bin/python" ] && [ -f "$marker" ] && [ "$(cat "$marker")" = "$signature" ]; then
  echo "Using the installed $family runtime."
  exit 0
fi
echo "Setting up $family in $library ..."

"$uv_bin" venv --managed-python --python 3.11 --allow-existing "$base/$family"
python="$base/$family/bin/python"
# Locked, hash-pinned sync: locks without hashes are rejected here so a
# stale lock can never silently install unpinned packages.
if [ "${5:-normal}" = repair ]; then
  "$uv_bin" pip sync --reinstall --python "$python" --require-hashes "$lock"
else
  "$uv_bin" pip sync --python "$python" --require-hashes "$lock"
fi

case "$family" in
  studio-parakeet|studio-sound)
    "$python" -c 'from imageio_ffmpeg import get_ffmpeg_exe; import os, sys; dst=os.path.join(sys.prefix,"bin","ffmpeg"); os.symlink(get_ffmpeg_exe(),dst) if not os.path.exists(dst) else None'
    ;;
esac
if [ "$family" = studio-mesh ]; then
  # Stable Fast 3D native helpers, pinned and built with the stock macOS
  # clang against the packaged OpenMP headers/library (no brew at setup).
  src="$base/sf3d-src"
  rev=ff21fc491b4dc5314bf6734c7c0dabd86b5f5bb2
  if [ ! -d "$src/.git" ]; then
    mkdir -p "$src"
    git -C "$src" init -q
  fi
  if ! git -C "$src" cat-file -e "$rev^{commit}" 2>/dev/null; then
    git -C "$src" fetch --depth 1 https://github.com/Stability-AI/stable-fast-3d.git "$rev"
  fi
  git -C "$src" checkout --quiet --detach "$rev"
  if [ ! -f "$omp/include/omp.h" ] || [ ! -f "$omp/lib/libomp.dylib" ]; then
    echo "Packaged OpenMP runtime is missing under $omp." >&2
    exit 1
  fi
  # The venv carries its own libomp copy so the built extensions load
  # wherever the library lives; the packaged copy stays pristine.
  mkdir -p "$base/$family/lib"
  cp -f "$omp/lib/libomp.dylib" "$base/$family/lib/libomp.dylib"
  export CC=/usr/bin/clang CXX=/usr/bin/clang++
  export CPLUS_INCLUDE_PATH="$omp/include" C_INCLUDE_PATH="$omp/include"
  export CFLAGS="-Wno-invalid-specialization -Xclang -fopenmp"
  export CXXFLAGS="-Wno-invalid-specialization -Xclang -fopenmp"
  export LIBRARY_PATH="$omp/lib"
  export LDFLAGS="-lomp"
  export USE_METAL=1 USE_NATIVE_ARCH=0 MAX_JOBS=3
  # Build tooling only; runtime deps stay exactly as locked above.
  "$uv_bin" pip install --python "$python" --no-build-isolation --no-deps \
    "$src/texture_baker" "$src/uv_unwrapper"
  "$python" -c 'import texture_baker, uv_unwrapper'
fi

printf '%s\n' "$signature" > "$marker.tmp"
mv "$marker.tmp" "$marker"
echo "Ready: $family"
