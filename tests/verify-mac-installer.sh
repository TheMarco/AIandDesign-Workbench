#!/bin/bash
# Exercise the installed copy off the disk image, with no development runtimes on PATH.
set -euo pipefail
dmg=${1:?Pass a signed Workbench disk image}
[ "$(uname -m)" = arm64 ]
sw_vers
codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "3ML6V62AF5" and identifier "studio.localai.workbench.installer"' "$dmg"
xcrun stapler validate "$dmg"
scratch=$(mktemp -d)
mount="$scratch/disk"
app="$scratch/Applications/Local AI Workbench.app"
mkdir -p "$mount" "$scratch/Applications" "$scratch/home"
cleanup() {
  if [ -e "$mount/Local AI Workbench.app" ]; then hdiutil detach -quiet "$mount"; fi
  # Only the test-owned random temporary directory can be removed.
  if [[ "$scratch" == */tmp.?????????? ]]; then rm -rf -- "$scratch"; fi
}
trap cleanup EXIT
hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mount"
test "$(readlink "$mount/Applications")" = /Applications
ditto "$mount/Local AI Workbench.app" "$app"
hdiutil detach "$mount"
codesign --verify --deep --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "3ML6V62AF5" and identifier "studio.localai.workbench"' "$app"
spctl --assess --type execute --verbose=2 "$app"
python3 tests/packaged_setup.py "$app"
HOME="$scratch/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin /usr/bin/python3 tests/packaged_lifecycle.py "$app"
