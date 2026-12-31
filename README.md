# Base Yard

Practice building Rust bases in your browser: **https://logan301.github.io/base-yard/**

- **Free build** with the building plan wheel, hammer, doors, tool cupboard, undo and share links.
- **Six timed blueprints**, from a 1x1 with airlock to a honeycombed 2x2. Follow the ghosts or build from memory.
- **Raid check**: finds the cheapest way to your tool cupboard and what it costs in sulfur.
- Running cost and daily upkeep. Works on phones too.

## How it's made

The game is written in [Blood](https://blood-lang.org) and compiled to WebAssembly: rules, physics, 3D models, shaders, sounds and menus are all in `src/`. Browsers can't start WebAssembly on their own, so `docs/loader.js` is a small piece of JavaScript that passes input in and drawing out.

```sh
blood test --engine vm   # rules, snapping, blueprints, raid paths
sh build.sh              # writes docs/yard.wasm
python -m http.server -d docs
```

Building needs Blood 0.0.28 and a Clang with the wasm32 target.

## Accuracy

Block and door costs, upkeep brackets and raid costs follow the game (raid figures: September 2026). Stability and snapping are close approximations, not the game's own code.

Fan-made. Not affiliated with Facepunch Studios.
