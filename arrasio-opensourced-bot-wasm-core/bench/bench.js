// Headless benchmark: runs the real game loop with N feed bots and reports ms/tick.
// Usage: node bench/bench.js [mode=sandbox] [bots=1000] [ticks=600]
const path = require("path");
const [mode = "sandbox", botsArg = "1000", ticksArg = "600", teams = "mixed"] = process.argv.slice(2);
// Deterministic randomness so two builds can be compared tick-for-tick.
{ let s = 987654321; Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
const BOTS = +botsArg, TICKS = +ticksArg;

process.chdir(path.join(__dirname, "../server"));
global.launchedOnMainServer = true;
const GLOBAL = require("../server/loaders/loader.js");
new definitionCombiner({
    groups: path.join(__dirname, "../server/lib/definitions/groups"),
    addonsFolder: path.join(__dirname, "../server/lib/definitions/entityAddons")
}).loadDefinitions(false);
GLOBAL.loadRooms(false);
global.servers = [];
global.onServerLoaded = () => {};

const origLog = console.log;
console.log = () => {};
console.time = console.timeEnd = () => {};
const { gameServer } = require("../server/game.js");
const modes = mode.split(",");
const props = modes.includes("tdm") ? { teams: 4 } : {};
const gm = new gameServer("localhost", 0, modes, "Local", "Local", "Local", { maxPlayers: 80, id: "bench" }, props, false, false, false, null, GLOBAL);
gm.gameHandler.active = false; // we drive ticks manually

setTimeout(() => {
    const handler = gm.gameHandler;
    // Owner "player" body (fires + aims so bots attack)
    const owner = new Entity({ x: 0, y: 0 });
    owner.define("basic");
    owner.team = -1;
    owner.name = "bench";
    owner.isPlayer = false;
    owner.godmode = true;
    owner.control.target = { x: 300, y: 0 };
    owner.control.fire = true;
    owner.control.alt = true;
    owner.controllers = [];
    owner.life = () => {}; // keep our fake input (a real player socket feeds control)
    gm.views.push({ check: () => true, add() {}, remove() {} });
    gm.clients.push({ status: { readyToBroadcast: false }, talk() {}, view: { gazeUpon() {} } });

    const damageTanks = ["destroyer", "annihilator", "hybrid", "sprayer", "streamliner", "triplet", "fighter", "ranger", "gunner"];
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < BOTS; i++) {
        const a = i * 2.399963229728653, r = 40 * Math.sqrt(i);
        const bot = new Entity({ x: Math.cos(a) * r, y: Math.sin(a) * r }, owner);
        bot.define(damageTanks[i % damageTanks.length]);
        bot.feedBotFormationOffset = { x: Math.cos(a) * r, y: Math.sin(a) * r };
        bot.type = "tank";
        bot.settings.hitsOwnType = "hardOnlyTanks";
        bot.controllers = [];
        bot.define({ CONTROLLERS: ["mapAltToFire", "mapTargetToGoal"] }, false, false, false);
        bot.source = owner;
        bot.isBot = true;
        bot.isFeedBot = true;
        bot.feedBotMovement = "follow";
        bot.feedBotNoFire = false;
        bot.feedBotOptions = { respawn: false };
        bot.team = teams === "same" ? -1 : (i % 2 ? -2 : -1); // half enemy so there is real combat + collisions
        bot.skill.reset();
        while (bot.skill.level < 42) { bot.skill.score += bot.skill.levelScore; bot.skill.maintain(); }
        const build = ["dam", "pen", "rld", "atk", "spd"];
        while (bot.skill.points) {
            const av = build.filter(s => bot.skill.amount(s) < bot.skill.cap(s));
            if (!av.length) break;
            bot.skillUp(av[Math.floor(rnd() * av.length)]);
        }
        bot.refreshBodyAttributes();
        handler.feedBots.push(bot);
    }

    const times = [];
    let maxEnt = 0;
    for (let t = 0; t < TICKS; t++) {
        const s = performance.now();
        handler.gameloop();
        syncedDelaysLoop();
        if (Config.enable_food) handler.foodloop();
        gm.roomLoop();
        gm.gamemodeManager.request("quickloop");
        if (t % 30 === 0) { handler.maintainloop(); gm.gamemodeManager.request("loop"); }
        if (t % 6 === 0) handler.quickMaintainLoop();
        times.push(performance.now() - s);
        maxEnt = Math.max(maxEnt, entities.size);
    }
    const warm = times.slice(Math.floor(TICKS / 5)).sort((a, b) => a - b);
    const avg = warm.reduce((a, b) => a + b, 0) / warm.length;
    const p = q => warm[Math.floor(q * (warm.length - 1))];
    // State fingerprint for parity checks
    let h = 0;
    const mix = v => { h = (Math.imul(h ^ (Math.round(v * 1000) | 0), 2654435761) + 0x9e3779b9) | 0; };
    for (const e of entities.values()) { mix(e.id); mix(e.x); mix(e.y); mix(e.health.amount); }
    const out = { hash: (h >>> 0).toString(16), teams,  mode, bots: BOTS, ticks: TICKS, entitiesPeak: maxEnt, entitiesEnd: entities.size, avgMs: +avg.toFixed(2), p50: +p(.5).toFixed(2), p95: +p(.95).toFixed(2), max: +warm[warm.length - 1].toFixed(2), wasm: !!grid.isWasm };
    origLog(JSON.stringify(out));
    process.exit(0);
}, 400);
