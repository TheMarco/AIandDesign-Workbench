#!/bin/bash
# Build and sign the Apple silicon release, then notarize both layers.
# Keychain holds the credentials. Publication is a separate release step.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${NOTARY_PROFILE:?Set NOTARY_PROFILE to your notarytool keychain profile}"
identity="${SIGNING_ID:-$(security find-identity -v -p codesigning | awk '/Developer ID Application:.*\(3ML6V62AF5\)/{print $2;exit}')}"
[ -n "$identity" ] || { echo "No Workbench Developer ID Application identity." >&2; exit 1; }
mkdir -p build
stage=$(mktemp -d "$PWD/build/release.XXXXXXXX")
mkdir "$stage/image"
name='Local AI Workbench'
app="$stage/image/$name.app"
bundle="$PWD/apps/desktop/src-tauri/target/release/bundle/macos/$name.app"
dmg="$stage/Local-AI-Workbench-Apple-Silicon.dmg"
echo "Release directory $stage"
node scripts/package.mjs
ditto --norsrc --noextattr "$bundle" "$app"
resources="$app/Contents/Resources/workbench"
sign=(codesign --force --timestamp --options runtime --sign "$identity")
"${sign[@]}" --entitlements apps/desktop/src-tauri/node.entitlements.plist "$resources/node"
"${sign[@]}" "$resources/better_sqlite3.node"
"${sign[@]}" "$resources/process-info"
"${sign[@]}" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
"$resources/node" -p 'process.versions.node'
python3 tests/packaged_setup.py "$app" --scratch "$stage"
python3 tests/packaged_lifecycle.py "$app"
if [ -n "${APPROVED_KOKORO_SOURCE:-}" ]; then
  python3 tests/packaged_setup.py "$app" --scratch "$stage" --kokoro-source "$APPROVED_KOKORO_SOURCE"
fi
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$stage/app.zip"
notarize() {
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait --timeout 25m --output-format json > "$2"
  python3 -c 'import json,sys; data=json.load(open(sys.argv[1])); print(data["id"],data["status"]); sys.exit(data["status"]!="Accepted")' "$2"
}
notarize "$stage/app.zip" "$stage/app-status.json"
xcrun stapler staple "$app"
spctl --assess --type execute --verbose=2 "$app"
ln -s /Applications "$stage/image/Applications"
hdiutil create -quiet -fs HFS+ -volname "$name" -srcfolder "$stage/image" -format UDZO "$dmg"
codesign --force --timestamp --sign "$identity" --identifier studio.localai.workbench.installer "$dmg"
notarize "$dmg" "$stage/dmg-status.json"
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "3ML6V62AF5" and identifier "studio.localai.workbench.installer"' "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
(cd "$stage" && shasum -a 256 "$(basename "$dmg")" > SHA256SUMS)
echo "Verified installer $dmg"
