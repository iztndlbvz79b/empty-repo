# Rust/WASM core

The server still runs on Node.js, and every gamemode works exactly as before. The collision grid, which is the hottest part of the game loop, now runs in Rust compiled to WebAssembly.

## What changed

| File | Change |
|---|---|
| `wasm-core/` | Rust crate: a collision broadphase that's a drop-in replacement for `server/lib/hashgrid.js`. It returns the same candidates in the same order, and it also marks pairs where `collide()` would be a guaranteed no-op (for example, two same-team bullets). |
| `server/lib/wasm/arras_core.wasm` | The prebuilt module (about 11 KB). |
| `server/lib/wasmGrid.js` | Loads the module. If the WASM can't load, it falls back to the original JS grid automatically. |
| `server/game/entities/refTracking.js` | `destroy()` used to scan every entity whenever a bullet died. Now it only scans when something actually references the dying entity. |
| `server/game/index.js` | The collision loop calls `grid.collideWith(...)`. |
| `bench/bench.js` | Headless benchmark with feed bots, plus a state hash for parity checks. |

## Results (Linux, 2 cores, 200 ticks)

| Scenario | Original | WASM core | Speedup |
|---|---|---|---|
| 1,000 feed bots on the same team (~15,000 entities) | 858 ms/tick | 252 ms/tick | 3.4× |
| 1,000 bots on mixed teams (~7,200 entities) | 182 ms/tick | 72 ms/tick | 2.5× |
| 300 bots, FFA | 30 ms/tick | 14 ms/tick | 2.1× |

**Gameplay is identical.** The benchmark seeds the RNG, then hashes every entity's id, position and health at the end. The hashes match the original in sandbox (same and mixed teams), FFA, Growth 4TDM and Maze, with WASM both on and off.

## Commands

```sh
npm run start                                # play (WASM is used automatically)
npm run build:wasm                           # rebuild the WASM after editing wasm-core/ (needs Rust)
npm run build:dist                           # make dist/
node bench/bench.js sandbox 1000 200 same    # benchmark: mode, bots, ticks, same|mixed
```

To disable WASM, set the environment variable `ARRAS_WASM=0`.

Installing Rust on Windows: install from rustup.rs, then run `rustup target add wasm32-unknown-unknown`.
