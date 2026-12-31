#!/bin/sh
# Runs the tests as a normal program, in a temporary copy without the flag that only wasm links accept.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d)
trap 'cd /; rm -rf "$T"' EXIT
cp -r src package.blood "$T"
cd "$T"
sed -i '/allow-undefined/d' package.blood
blood test --engine native --release "$@"
