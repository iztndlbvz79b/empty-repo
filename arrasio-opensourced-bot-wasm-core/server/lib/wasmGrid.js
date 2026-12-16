// Collision grid backed by the Rust/WASM core in wasm-core/ (built to lib/wasm/arras_core.wasm).
// Same API and semantics as lib/hashgrid.js, plus collideWith(), which skips collide() calls
// that are provably no-ops. Set ARRAS_WASM=0 to force the original JS grid.
const fs = require("fs");
const path = require("path");
const HashGrid = require("./hashgrid.js");

const F_NOCLIP = 1, F_BOND = 2, F_SAFE = 4, F_NEVER = 8, F_CRASHER = 16, F_FOOD = 32;

function flagsOf(e) {
    let f = 0;
    if (e.noclip) f |= F_NOCLIP;
    if (e.bond) f |= F_BOND;
    if (!e.isPortal && e.type !== "wall" && !e.healer && !e.tickHandler &&
        !(typeof e.listenerCount === "function" && e.listenerCount("collide") > 0)) f |= F_SAFE;
    if (e.settings && e.settings.hitsOwnType === "never") f |= F_NEVER;
    if (e.type === "crasher") f |= F_CRASHER;
    else if (e.type === "food") f |= F_FOOD;
    return f;
}
// Mirrors `instance.isFeedBot ? instance : instance.master?.isFeedBot ? instance.master : null`
const ownerOf = e => e.isFeedBot ? e.id : (e.master && e.master.isFeedBot) ? e.master.id : -1;
// NaN never compares equal, so anything that isn't a number always gets a real collide() call.
const teamOf = e => typeof e.team === "number" ? e.team : NaN;

class WasmHashGrid {
    constructor(cellSize, wasmPath = path.join(__dirname, "wasm/arras_core.wasm")) {
        const module = new WebAssembly.Module(fs.readFileSync(wasmPath));
        this.ex = new WebAssembly.Instance(module, {}).exports;
        this.ex.init(cellSize);
        this.cellSize = cellSize;
        this.slots = [];
        this.output = new Set();
        this.isWasm = true;
    }

    results(n) {
        return new Int32Array(this.ex.memory.buffer, this.ex.out_ptr(), n);
    }

    clear() {
        this.ex.clear();
        this.slots.length = 0;
    }

    insert(entity, minX, minY, maxX, maxY) {
        const slot = this.ex.insert(minX, minY, maxX, maxY, teamOf(entity), ownerOf(entity), flagsOf(entity));
        this.slots[slot] = entity;
    }

    // Compatible with HashGrid.query(): returns a Set of overlapping entities in the same order.
    query(minX, minY, maxX, maxY) {
        this.output.clear();
        const n = this.ex.query(minX, minY, maxX, maxY, NaN, -1, 0);
        const out = this.results(n);
        for (let i = 0; i < n; i++) this.output.add(this.slots[out[i] >> 2]);
        return this.output;
    }

    // Calls collide(instance, other) for every overlapping entity, in HashGrid order,
    // skipping only pairs where collide() would return without doing anything.
    collideWith(instance, minX, minY, maxX, maxY, collide) {
        const n = this.ex.query(minX, minY, maxX, maxY, teamOf(instance), ownerOf(instance), flagsOf(instance));
        if (n === 0) return;
        // Copy: collide() can create entities, but never queries, so the buffer is stable; copy anyway
        // in case memory grows while JS runs.
        const out = this.results(n).slice();
        const slots = this.slots;
        for (let i = 0; i < n; i++) {
            const v = out[i], mode = v & 3, other = slots[v >> 2];
            if (mode === 0) collide(instance, other);
            else if (mode === 1 && (instance.isGhost || instance.isDead() || other.isGhost || other.isDead())) collide(instance, other);
        }
    }
}

// Plain JS grid with the same collideWith() helper.
HashGrid.prototype.collideWith = function (instance, minX, minY, maxX, maxY, collide) {
    for (const other of this.query(minX, minY, maxX, maxY).values()) collide(instance, other);
};

function createGrid(cellSize) {
    if (process.env.ARRAS_WASM !== "0") {
        try {
            return new WasmHashGrid(cellSize);
        } catch (e) {
            console.warn("[wasm] Could not load the WASM collision core, using the JS grid instead:", e.message);
        }
    }
    return new HashGrid(cellSize);
}

module.exports = { createGrid, WasmHashGrid, flagsOf, ownerOf, teamOf };
