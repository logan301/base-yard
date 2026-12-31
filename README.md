# Base Yard

Practice Rust base building in your browser: **https://logan301.github.io/base-yard/**

Building plan, hammer, and nothing else. All 20 pieces from the wheel, five grades, unlimited resources. Your base is saved in your browser. Works on phones too.

## How it's made

The game is written in [Blood](https://blood-lang.org) and compiled to WebAssembly: rules, 3D models, shaders, sounds and menus are all in `src/`. Browsers can't start WebAssembly on their own, so `docs/loader.js` is a small piece of JavaScript that passes input in and drawing out.

```sh
blood test --engine vm   # joints, stability, placement checks
sh build.sh              # writes docs/yard.wasm
python -m http.server -d docs
```

Building needs Blood 0.0.28 and a Clang with the wasm32 target.

## Accuracy

Joint positions, stability values, placement checks, costs and health use the game's own numbers (December 2026). The code that applies them is a rewrite, so rare edge cases may differ. Models, textures, icons and sounds are lookalikes made for this project; none of the game's files are included.

Fan-made. Not affiliated with Facepunch Studios.
