#!/bin/sh
# Builds docs/yard.wasm from src/*.blood. Needs Blood 0.0.28 and a Clang that can target wasm32
# (LLVM 16 or newer); set BLOOD_CC and BLOOD_WASM_LD if they are not on PATH.
set -e
cd "$(dirname "$0")"
[ -f local.env ] && . ./local.env
blood build yard.by_boot -o docs/yard.wasm --emit cdylib --target wasm32-unknown-unknown "$@"
ls -l docs/yard.wasm
