# Base Yard

Practice Rust base and boat building in your browser: **https://logan301.github.io/base-yard/**

Building plan, hammer, and 508 deployables. All 20 pieces from the wheel, five grades, unlimited resources. Your base is saved in your browser, and the menu can download it as a file and upload it again later. **Upload base** also takes the `.json` files that the CopyPaste plugin makes on building servers, up to 6,000 pieces. On a phone or tablet it has its own on-screen controls.

- **Tab** opens the inventory. Click an item, drag it to the belt, or hover it and press 3 to 6.
- **E** opens doors, hatches and gates. Hold it to pick something up (most things need the hammer out, as in the game).
- **Left Shift** held snaps deployables to walls, corners and each other. With **R** it flips L and U stairs.
- **R** turns the piece in hand. With the hammer out it demolishes what you look at, from any distance; on any other key, demolish works whatever you hold.
- **T** stands a target dummy where you look, or takes away the one you look at. Up to 12, and they are saved with the base.
- **6** is an assault rifle with a holosight, for testing peeks: hold right click to aim, left click to shoot. Shots stop at walls and go through openings.
- **N** is noclip. That key, the snapping, demolish and target dummy keys, the grade new blocks are built in and seven sound sliders are in the menu.

## Boats

**Build boats** in the menu swaps the yard for a building station at sea. Bases and boats are saved apart, so switching loses nothing.

- Start with hulls on the netting, then add decks, walls, a steering wheel, and a sail or an engine. The plan's wheel has the 13 boat pieces, and the inventory has a Boats tab.
- **E** on the steering wheel finishes the boat and takes the station away.
- **E** on a sail, engine or anchor works it. Hold **E** for its other choices: turn a sail, put an engine in reverse.
- **E** on the steering wheel takes the helm. **A** and **D** turn it, it stays where you leave it, and **Space** lets go.
- To change the boat, slow down, hold **E** on the steering wheel and choose **Deploy & Edit**.

## How it's made

The game is written in [Blood](https://blood-lang.org) and compiled to WebAssembly: rules, 3D models, shaders, sounds and menus are all in `src/`. Browsers can't start WebAssembly on their own, so `docs/loader.js` is a small piece of JavaScript that passes input in and drawing out.

```sh
sh test.sh               # joints, stability, and a place for every deployable
sh build.sh              # writes docs/yard.wasm
python -m http.server -d docs
```

Building needs Blood 0.0.28 and a Clang with the wasm32 target.

## Accuracy

Joint positions, stability values, placement checks, costs, health and every deployable's size and rules use the game's own numbers (December 2026). The code that applies them is a rewrite, so rare edge cases may differ. One rule is left out on purpose: blocks can be rotated, flipped and demolished at any time, not just in the first ten minutes. How far the snapping key looks for a wall or a neighbour is a guess, because the game's own range isn't public.

Boats use the game's numbers and its server's rules for weight, buoyancy, thrust, rudder, drag by shape and heading, the force that rights a boat, wind on sails, anchors, and every placement check. It is always clear weather in open sea. What isn't exact: the waves have the game's height, lengths and speeds but not its exact pattern, and swimming and the camera on board are made by feel.

Left out: cannon fire, damage and fuel for boats, other vehicles, siege weapons, and things that only go in water. Models, textures, icons and sounds are lookalikes made for this project; none of the game's files are included.

Fan-made. Not affiliated with Facepunch Studios.
