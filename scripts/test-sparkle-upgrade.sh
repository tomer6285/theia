#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
  echo "This test requires macOS." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
root=$(mktemp -d)
server_pid=
cleanup() {
  if [[ -n "$server_pid" ]]; then kill "$server_pid" 2>/dev/null || true; fi
  rm -rf "$root"
}
trap cleanup EXIT

# Build Sparkle's standalone test client. This does not embed it in Theia.
git clone --quiet --branch 2.10.1 --depth 1 https://github.com/sparkle-project/Sparkle.git "$root/sparkle"
test "$(git -C "$root/sparkle" rev-parse HEAD)" = ab7d71291238df6e0492143b120c9b696a35f603
xcodebuild -project "$root/sparkle/Sparkle.xcodeproj" -scheme sparkle-cli -configuration Release \
  -derivedDataPath "$root/build" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual build -quiet
sparkle="$root/build/Build/Products/Release/sparkle.app/Contents/MacOS/sparkle"
test -x "$sparkle"

mkdir "$root/feed"
node - "$root" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');
const root = process.argv[2];
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(root, 'private.pem'), privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
fs.writeFileSync(path.join(root, 'public'), Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'));
JS
public_key=$(cat "$root/public")

for version in 1 2; do
  CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --dir apps/electron exec electron-builder --mac dir --publish never \
    "-c.directories.output=$root/v$version" "-c.extraMetadata.version=1.0.$version" \
    -c.appId=com.theia.update-smoke
  app_path=$(find "$root/v$version" -name Theia.app -prune -print)
  test -d "$app_path"
  plist="$app_path/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $version" "$plist"
  /usr/libexec/PlistBuddy -c "Add :SUPublicEDKey string $public_key" "$plist"
  # Use a local ad-hoc signature for this fixture, including its Electron helpers.
  codesign --force --deep --sign - "$app_path"
  codesign --verify --deep --strict "$app_path"
  test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app_path/Contents/Info.plist")" = "$version"
  test "$(/usr/libexec/PlistBuddy -c 'Print :SUPublicEDKey' "$app_path/Contents/Info.plist")" = "$public_key"
  if [[ "$version" == 1 ]]; then
    installed="$app_path"
  else
    ditto -c -k --keepParent "$app_path" "$root/feed/update.zip"
  fi
done

python3 - "$root/feed" "$root/port" <<'PY' &
import functools
import http.server
import pathlib
import sys

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=sys.argv[1])
with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
    port_file = pathlib.Path(sys.argv[2])
    temporary_port_file = port_file.with_suffix(".tmp")
    temporary_port_file.write_text(str(server.server_port))
    temporary_port_file.replace(port_file)
    server.serve_forever()
PY
server_pid=$!
for attempt in {1..60}; do
  if [[ -s "$root/port" ]]; then break; fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "The loopback update server exited before publishing its port." >&2
    exit 1
  fi
  sleep 1
done
if [[ ! -s "$root/port" ]]; then
  echo "The loopback update server did not start within 60 seconds." >&2
  exit 1
fi
url="http://127.0.0.1:$(cat "$root/port")"
node - "$root" "$url" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const { sign } = require('node:crypto');
const [root, url] = process.argv.slice(2);
const feed = path.join(root, 'feed');
const archive = fs.readFileSync(path.join(feed, 'update.zip'));
const signature = sign(null, archive, fs.readFileSync(path.join(root, 'private.pem')));
const createFeed = signature => `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel><title>Theia update test</title><item><title>Theia 1.0.2</title>
    <sparkle:version>2</sparkle:version>
    <sparkle:shortVersionString>1.0.2</sparkle:shortVersionString>
    <enclosure url="${url}/update.zip" length="${archive.length}" type="application/octet-stream"
      sparkle:edSignature="${signature.toString('base64')}"/>
  </item></channel>
</rss>
`;
fs.writeFileSync(path.join(feed, 'valid.xml'), createFeed(signature));
signature[0] ^= 1;
fs.writeFileSync(path.join(feed, 'invalid.xml'), createFeed(signature));
JS

run_update() {
  "$sparkle" "$installed" --check-immediately --feed-url "$url/$1.xml" \
    --user-agent-name TheiaUpdateSmoke --verbose
}
installed_version() {
  /usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$installed/Contents/Info.plist"
}

if run_update invalid; then
  echo "Sparkle accepted an invalid archive signature." >&2
  exit 1
fi
test "$(installed_version)" = 1
run_update valid
test "$(installed_version)" = 2
