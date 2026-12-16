// Builds wasm-core/ (Rust) into server/lib/wasm/arras_core.wasm.
// Needs Rust + the wasm32 target:  rustup target add wasm32-unknown-unknown
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const crate = path.join(root, "wasm-core");
const run = cmd => execSync(cmd, { cwd: crate, stdio: "inherit" });
try {
    run("cargo build --release --target wasm32-unknown-unknown");
} catch {
    // Toolchains without the prebuilt wasm32 std (e.g. offline) can build it from rust-src.
    console.log("Retrying with -Zbuild-std (needs the rust-src component)...");
    execSync("cargo build --release --target wasm32-unknown-unknown -Zbuild-std=core,alloc,panic_abort",
        { cwd: crate, stdio: "inherit", env: { ...process.env, RUSTC_BOOTSTRAP: "1" } });
}
const out = path.join(root, "server/lib/wasm");
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(crate, "target/wasm32-unknown-unknown/release/arras_core.wasm"), path.join(out, "arras_core.wasm"));
console.log("Built server/lib/wasm/arras_core.wasm");
