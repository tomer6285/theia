#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
output="$PWD/apps/electron/native/sparkle-update-helper/build"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

git clone --quiet --branch 2.10.1 --depth 1 https://github.com/sparkle-project/Sparkle.git "$scratch/sparkle"
test "$(git -C "$scratch/sparkle" rev-parse HEAD)" = ab7d71291238df6e0492143b120c9b696a35f603
xcodebuild -project "$scratch/sparkle/Sparkle.xcodeproj" -scheme sparkle-cli -configuration Release \
  -derivedDataPath "$scratch/build" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual build -quiet
mkdir -p "$output"
ditto "$scratch/build/Build/Products/Release/sparkle.app" "$output/sparkle.app"
cp "$scratch/sparkle/LICENSE" "$output/Sparkle-LICENSE.txt"
test -x "$output/sparkle.app/Contents/MacOS/sparkle"
CGO_ENABLED=0 go build -trimpath -o "$output/sparkle-update-helper" apps/electron/native/sparkle-update-helper/main_darwin.go
