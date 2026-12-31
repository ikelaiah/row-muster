#!/usr/bin/env bash
# Package only the site produced by the verified build, with stable paths and timestamps.
set -euo pipefail
export LC_ALL=C TZ=UTC
version=$(node -p 'require("./package.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$1" == "v$version" ]]
grep -Fq "<small>v$version</small>" dist/index.html
test -s dist/THIRD-PARTY-NOTICES.txt
test -s dist/LICENSE.txt
test -s dist/row-muster-batch-1.schema.json
test -z "$(find dist -type l -print -quit)"
name="row-muster-$version-static.zip"
mkdir -p "$2"
output=$(realpath "$2")
test ! -e "$output/$name"
test ! -e "$output/$name.sha256"
stamp=$(git log -1 --format=%ct)
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
cp -R dist "$temp/site"
(
  cd "$temp/site"
  find . -type f -exec chmod 644 {} +
  find . -type f -exec touch -d "@$stamp" {} +
  find . -type f -printf '%P\n' | sort | zip -q -X "$output/$name" -@
)
unzip -q "$output/$name" -d "$temp/unpacked"
diff -qr dist "$temp/unpacked"
(cd "$output" && sha256sum "$name" > "$name.sha256" && sha256sum -c "$name.sha256")
