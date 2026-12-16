# Open Source Arras

<img alt="Logo" src="public/img/round.png" width="100"/>

![GitHub Release](https://img.shields.io/github/v/release/open-source-arras/open-source-arras)
![Discord](https://img.shields.io/discord/1004907608018264094)
![GitHub repo size](https://img.shields.io/github/repo-size/open-source-arras/open-source-arras)

> [!WARNING]
> **Open Source Arras is beta software.** This build is **not** representative of the final product. Expect bugs and missing features.
> 
> If you want to stay up to date, create a fork, download a git client (such as GitHub Desktop), and sync the fork whenever there's a major update. **Major updates may introduce breaking changes that alter how certain things work. It is *your responsibility* to keep your private server up-to-date and functioning!**

## Setup Guide (Localhost)

You'll first need to install Node.js from either [the Node website](http://nodejs.org) or your distribution's package manager (for \*nix-like systems). Once Node.js is installed, [download the source code of the latest release](https://github.com/open-source-arras/open-source-arras/releases) and extract it. Open the extracted folder in a terminal window and run the following commands in order:

```sh
~$ npm install
~$ npm run start
```

If there aren't any errors, your server will start up. Go to `localhost:3000/index.html` in your favourite web browser (keep the terminal window open, closing it will shut down the server) to play.

After the first install, you may use either `run.bat` (if you're on Windows) or `run.sh` (if you're not) to quickly launch the server without opening the terminal.

> [!NOTE]
> If you're having issues launching from `run.sh`, make sure the file is set to be able to run as an executable in its properties. This only needs to be done once.

## Server setup
You can set up in-game servers in `server/config.js`. An example is present in the file.

To give an account operator access, set the secret `SUKONOE_OPERATOR` token in `server/.env` and enter that token in the game's token field before connecting. The token is independent of the player's display name; keep it private.

### Controllable Sandbox bots
The in-game **Feed Bots** panel supports mobile and desktop. Spawn up to 100 random level-42 damage tanks per batch (up to 1,000 per player and server), then use your aim/fire controls to direct them. Holding alt-fire sends them toward your aim and makes them attack. The panel's **Clear** button removes your swarm.

### Travelling between servers (Nexus)
Copy this code into your server's `properties`:
```js
server_travel_properties: {
    loop_interval: 10000, // how often the portal loop executes in seconds
    portals: 1, // amount of portals to spawn
},
server_travel: [
    {
        ip: '<YourIP>', // destination server host, don't add "https://" or any slashes to it
        portal_properties: {
            spawn_chance: 3, // chance for a portal to spawn somewhere in the map each loop iteration (higher = lower chances, lower = higher chance)
            color: "red", // portal color
        }
    }
]
```

> [!NOTE]
> Make sure to set `allow_server_travel` to true in your destination server's `properties`.

## Rust/WASM performance core
The collision grid runs in Rust compiled to WebAssembly (`wasm-core/`), and `destroy()` no longer scans every entity when a bullet dies. Gameplay is identical to the plain JS version; it's just faster with big swarms:

| 1,000 feed bots | JS only | With WASM core |
|---|---|---|
| Same team (~15,000 entities) | 858 ms/tick | 252 ms/tick |
| Mixed teams (~7,200 entities) | 182 ms/tick | 72 ms/tick |

The prebuilt module (`server/lib/wasm/arras_core.wasm`) is included, so `npm run start` uses it automatically, and you don't need Rust installed. If it can't load, the server falls back to the JS grid. To force the JS grid, set `ARRAS_WASM=0`.

| Command | What it does |
|---|---|
| `npm run build:wasm` | Rebuilds the WASM after you edit `wasm-core/`. Needs Rust plus `rustup target add wasm32-unknown-unknown`. |
| `npm run build:dist` | Creates `dist/`, a ready-to-run copy of the server. |
| `node bench/bench.js sandbox 1000 200 same` | Headless benchmark. Arguments are mode, bots, ticks, and `same` or `mixed` teams. It prints ms per tick and a state hash for parity checks. |

See [WASM_CORE.md](WASM_CORE.md) for details.

## Other Links
- [Stoat](https://stt.gg/S4tqfeAK)
- [Discord](https://discord.gg/arras)
- [YouTube](https://www.youtube.com/@OpenSourceArras)

*p.s. if something goes terribly wrong it's not our fault*
