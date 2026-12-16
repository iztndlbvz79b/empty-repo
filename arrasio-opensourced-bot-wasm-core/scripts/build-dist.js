// Creates dist/: a ready-to-run copy of the server with the prebuilt WASM core.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
if (!fs.existsSync(path.join(root, "server/lib/wasm/arras_core.wasm"))) {
    console.error("Missing server/lib/wasm/arras_core.wasm, run `npm run build:wasm` first.");
    process.exit(1);
}
fs.rmSync(dist, { recursive: true, force: true });
const skip = new Set([".env", "permanentBans.json"]);
const copy = (rel) => fs.cpSync(path.join(root, rel), path.join(dist, rel), {
    recursive: true,
    filter: src => !skip.has(path.basename(src))
});
for (const rel of ["index.js", "package.json", "package-lock.json", "run.sh", "run.bat", "README.md", "WASM_CORE.md", "LICENSE", "credits.md", "server", "public"]) copy(rel);
// The server refuses to start without server/.env; ship an empty one (fill in your own tokens).
fs.writeFileSync(path.join(dist, "server/.env"), "");
console.log("dist/ ready: cd dist && npm install --omit=dev && npm run start");
