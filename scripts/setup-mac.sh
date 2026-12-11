#!/usr/bin/env bash
#
# setup-mac.sh — build Local AI Workbench from source on an Apple silicon Mac.
#
# Usage (run from anywhere; paths with spaces are supported):
#   bash scripts/setup-mac.sh            # build from source and install
#   bash scripts/setup-mac.sh --check      # only check prerequisites, change nothing
#   bash scripts/setup-mac.sh --build-only # build in the checkout, print the .app path
#
# Default install location (no sudo needed):
#   ~/Applications/Local AI Workbench.app
#
set -euo pipefail

PINNED_NODE="22.23.4"
PINNED_PNPM="11.2.2"
PINNED_RUST="1.94.0"
APP_NAME="Local AI Workbench.app"
DEST_DIR="${WB_INSTALL_DIR:-$HOME/Applications}"
DEST_APP="$DEST_DIR/$APP_NAME"
PNPM_CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/local-ai-workbench-setup/pnpm-$PINNED_PNPM"

MODE="install"
for arg in "$@"; do
  case "$arg" in
    --check) MODE="check" ;;
    --build-only) MODE="build-only" ;;
    -h|--help)
      sed -n '2,11p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: bash scripts/setup-mac.sh [--check|--build-only]" >&2
      exit 2
      ;;
  esac
done

# Resolve the checkout from the script's own location so any cwd (or a source
# ZIP containing this repo) works, even with spaces in the path.
SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" >/dev/null 2>&1 && pwd -P)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." >/dev/null 2>&1 && pwd -P)"

info() { printf '%s\n' "$*"; }
ok()   { printf 'ok: %s\n' "$*"; }
warn() { printf 'missing: %s\n' "$*" >&2; }

# --- prerequisite probes (no side effects; safe for --check) ----------------

check_macos() {
  [ "$(uname -s)" = "Darwin" ] || { warn "macOS is required (found $(uname -s))"; return 1; }
  [ "$(uname -m)" = "arm64" ] || {
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
      warn "terminal is running under Rosetta 2 (translated Intel shell). Reopen Terminal natively (Get Info: uncheck Open using Rosetta) and re-run."
    else
      warn "Apple Silicon (arm64) is required (found $(uname -m))"
    fi
    return 1
  }
  if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
    warn "shell runs translated under Rosetta 2; use a native arm64 shell"
    return 1
  fi
  major="$(sw_vers -productVersion | cut -d. -f1)"
  [ "$major" -ge 13 ] || { warn "macOS 13 or newer is required (found $(sw_vers -productVersion))"; return 1; }
  ok "native arm64 macOS $(sw_vers -productVersion)"
}

check_clt() {
  xcode-select -p >/dev/null 2>&1 || { warn "Xcode Command Line Tools missing. Run: xcode-select --install"; return 1; }
  /usr/bin/clang --version >/dev/null 2>&1 || { warn "clang is not working. Run: xcode-select --install"; return 1; }
  ok "Xcode Command Line Tools with working /usr/bin/clang"
}

check_node() {
  command -v node >/dev/null 2>&1 || { warn "Node $PINNED_NODE missing (no node on PATH)"; return 1; }
  [ "$(node -p process.arch 2>/dev/null)" = arm64 ] && [ "$(node --version 2>/dev/null)" = "v$PINNED_NODE" ] || { warn "Node $PINNED_NODE required (found $(node --version 2>/dev/null || echo none))"; return 1; }
  ok "Node v$PINNED_NODE"
}

check_pnpm() {
  command -v pnpm >/dev/null 2>&1 || { warn "pnpm $PINNED_PNPM missing"; return 1; }
  [ "$(pnpm --version 2>/dev/null)" = "$PINNED_PNPM" ] || { warn "pnpm $PINNED_PNPM required (found $(pnpm --version 2>/dev/null || echo none))"; return 1; }
  ok "pnpm $PINNED_PNPM"
}

check_rust() {
  # Prefer the installed-toolchain list: plain `rustc --version` follows the
  # directory override (rust-toolchain.toml), so it misreports outside the
  # checkout. `toolchain list` never triggers an install (still non-mutating).
  if command -v rustup >/dev/null 2>&1; then
    rustup toolchain list 2>/dev/null | grep -F "$PINNED_RUST-" >/dev/null || { warn "Rust toolchain $PINNED_RUST not installed (rustup has: $(rustup toolchain list 2>/dev/null | tr '\n' ' ' || echo none))"; return 1; }
    ok "Rust $PINNED_RUST (rustup toolchain installed)"
    return 0
  fi
  command -v cargo >/dev/null 2>&1 || { warn "Rust toolchain $PINNED_RUST missing (no cargo on PATH, no rustup)"; return 1; }
  command -v rustc >/dev/null 2>&1 || { warn "Rust toolchain $PINNED_RUST missing (no rustc on PATH, no rustup)"; return 1; }
  rustc --version 2>/dev/null | grep -q "$PINNED_RUST" || { warn "Rust $PINNED_RUST required (found $(rustc --version 2>/dev/null || echo none))"; return 1; }
  ok "Rust $PINNED_RUST"
}

run_checks() {
  info "Checking prerequisites (nothing will be installed or changed)..."
  fail=0
  check_macos || fail=1
  check_clt   || fail=1
  check_node   || fail=1
  check_pnpm   || fail=1
  check_rust   || fail=1
  if [ "$fail" -ne 0 ]; then
    info ""
    info "Some prerequisites are missing (see 'missing:' lines above)."
    info "Install Homebrew from https://brew.sh if brew is needed, then re-run this script without --check."
    return 1
  fi
  ok "all prerequisites satisfied"
}

# --- toolchain setup (only in build/install modes; in-process PATH only) ----

# Make rustup/cargo findable even with keg-only Homebrew rustup or Finder PATH.
widen_path() {
  for d in "$HOME/.cargo/bin" "/opt/homebrew/bin" "/opt/homebrew/opt/rustup/bin"; do
    case ":$PATH:" in *":$d:"*) ;; *) [ -d "$d" ] && PATH="$d:$PATH" ;; esac
  done
  if command -v brew >/dev/null 2>&1; then
    brew_rustup="$(brew --prefix 2>/dev/null)/opt/rustup/bin"
    case ":$PATH:" in *":$brew_rustup:"*) ;; *) [ -d "$brew_rustup" ] && PATH="$brew_rustup:$PATH" ;; esac
  fi
  if [ -x "$PNPM_CACHE_DIR/node_modules/.bin/pnpm" ]; then
    PATH="$PNPM_CACHE_DIR/node_modules/.bin:$PATH"
  fi
  # fnm keeps its Node installations outside the login PATH unless the user opts in.
  if command -v fnm >/dev/null 2>&1 && [ "$(node --version 2>/dev/null || true)" != "v$PINNED_NODE" ]; then
    local installed_node
    installed_node="$(fnm exec --using "$PINNED_NODE" -- node -p process.execPath 2>/dev/null || true)"
    if [ -x "$installed_node" ]; then PATH="$(dirname "$installed_node"):$PATH"; fi
  fi
  export PATH
}

ensure_rust() {
  if command -v rustc >/dev/null 2>&1 && rustc --version | grep -q "$PINNED_RUST"; then
    ok "Rust $PINNED_RUST already installed"
    return 0
  fi
  if ! command -v rustup >/dev/null 2>&1; then
    if command -v brew >/dev/null 2>&1; then
      info "Installing rustup with Homebrew (no shell startup files changed)..."
      brew install rustup
      widen_path
    else
      warn "rustup is missing and Homebrew is not available."
      info "Install Homebrew from https://brew.sh, then re-run this script; or install rustup from https://rustup.rs and re-run." >&2
      return 1
    fi
  fi
  info "Installing Rust $PINNED_RUST (minimal profile)..."
  rustup toolchain install --profile minimal "$PINNED_RUST"
  local cargo_bin
  cargo_bin="$(rustup which --toolchain "$PINNED_RUST" cargo)"
  PATH="$(dirname "$cargo_bin"):$PATH"
  export PATH
}

ensure_node() {
  if command -v node >/dev/null 2>&1 && [ "$(node --version)" = "v$PINNED_NODE" ] && [ "$(node -p process.arch)" = arm64 ]; then
    ok "Node v$PINNED_NODE already installed"
    return 0
  fi
  if ! command -v fnm >/dev/null 2>&1; then
    if command -v brew >/dev/null 2>&1; then
      info "Installing fnm with Homebrew (no shell startup files changed)..."
      brew install fnm
    else
      warn "Node $PINNED_NODE is required and neither fnm nor Homebrew is available."
      info "Install Homebrew from https://brew.sh, then re-run this script." >&2
      return 1
    fi
  fi
  info "Installing Node $PINNED_NODE with fnm (this shell only)..."
  eval "$(fnm env --shell bash)"
  fnm install "$PINNED_NODE"
  fnm use "$PINNED_NODE"
}

ensure_pnpm() {
  if command -v pnpm >/dev/null 2>&1 && [ "$(pnpm --version)" = "$PINNED_PNPM" ]; then
    ok "pnpm $PINNED_PNPM already installed"
    return 0
  fi
  info "Installing portable pnpm $PINNED_PNPM into user cache (no global npm changes)..."
  mkdir -p "$PNPM_CACHE_DIR"
  npm --prefix "$PNPM_CACHE_DIR" install --no-audit --no-fund "pnpm@$PINNED_PNPM"
  PATH="$PNPM_CACHE_DIR/node_modules/.bin:$PATH"
  export PATH
  [ "$(pnpm --version)" = "$PINNED_PNPM" ] || { warn "portable pnpm install failed"; return 1; }
}

# --- build ------------------------------------------------------------------

do_build() {
  cd -- "$REPO_ROOT"
  for f in package.json pnpm-workspace.yaml rust-toolchain.toml scripts/package.mjs; do
    [ -f "$f" ] || { warn "not a workbench checkout: $f missing in $REPO_ROOT"; return 1; }
  done
  check_macos
  check_clt
  widen_path
  ensure_rust
  ensure_node
  ensure_pnpm
  # Pin check: packaging requires this exact Node (see scripts/package.mjs).
  [ "$(node --version)" = "v$PINNED_NODE" ] || { warn "build needs Node v$PINNED_NODE on PATH"; return 1; }
  info "Installing dependencies (frozen lockfile)..."
  pnpm install --frozen-lockfile
  if ! node -e 'const DB=require("better-sqlite3");new DB(":memory:").close()'; then
    warn "native module better-sqlite3 did not build. Try: pnpm rebuild better-sqlite3"
    return 1
  fi
  ok "native module better-sqlite3 built"
  info "Building desktop app (this takes a while)..."
  pnpm desktop
  BUNDLE="$REPO_ROOT/apps/desktop/src-tauri/target/release/bundle/macos/$APP_NAME"
  [ -x "$BUNDLE/Contents/MacOS/local-ai-workbench" ] || { warn "App bundle missing at $BUNDLE"; return 1; }
}

do_install() {
  mkdir -p "$DEST_DIR"
  local staging backup
  staging="$(mktemp -d "$DEST_DIR/.workbench-install.XXXXXXXX")"
  local staged="$staging/$APP_NAME"
  ditto "$BUNDLE" "$staged"
  codesign --force --deep --sign - "$staged"
  codesign --verify --deep --strict "$staged"
  if [ -e "$DEST_APP" ]; then
    backup="$staging/previous.app.backup"
    mv "$DEST_APP" "$backup"
    if ! mv "$staged" "$DEST_APP"; then
      mv "$backup" "$DEST_APP"
      return 1
    fi
    info "Previous version kept at $backup"
  else
    mv "$staged" "$DEST_APP"
    rmdir "$staging"
  fi
  # Register the installed copy after moving it to its permanent location.
  local registrar="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$registrar" ]; then
    "$registrar" -f "$DEST_APP" || warn "Launch Services could not register the app. Open the path below."
  fi
  info "Installed. To open the app, run:"
  printf 'open "%s"\n' "$DEST_APP"
}

cd "$REPO_ROOT"
widen_path
case "$MODE" in
  check) run_checks ;;
  build-only) do_build; info "Built: $BUNDLE" ;;
  install) do_build; do_install ;;
esac
