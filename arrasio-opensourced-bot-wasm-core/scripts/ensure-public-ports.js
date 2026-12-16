#!/usr/bin/env node
/**
 * Makes every local game server port publicly reachable through the Codespaces
 * dev tunnel.
 *
 * The Codespaces agent only keeps the tunnel ports it knows about, so the
 * entries for the extra game modes (3006-3045) can disappear whenever the
 * server process is restarted. This script re-creates the missing tunnel
 * ports and restores anonymous "connect" access on all of them.
 *
 * Usage:
 *   node scripts/ensure-public-ports.js [--refresh]
 *
 * Environment:
 *   ARRAS_TUNNEL_PROPERTIES  Path to the Codespaces JSON payload that holds
 *                            `connection.tunnelProperties` (default:
 *                            /tmp/opencode/cs.json).
 *   ARRAS_TUNNEL_SDK_DIR     Optional folder containing the
 *                            @microsoft/dev-tunnels-* packages. When it is
 *                            available and --refresh is passed, the tunnel
 *                            relay is refreshed so the new ports are routed.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const API_VERSION = "2023-09-27-preview";
const FIRST_PORT = 3000;
const LAST_PORT = 3045;
const PROPERTIES_FILE = process.env.ARRAS_TUNNEL_PROPERTIES || "/tmp/opencode/cs.json";
const SDK_DIR = process.env.ARRAS_TUNNEL_SDK_DIR || "/tmp/opencode/tunnel-fix";
const REFRESH = process.argv.includes("--refresh");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function readTunnelProperties() {
    const payload = JSON.parse(fs.readFileSync(PROPERTIES_FILE, "utf8"));
    const properties = payload.connection?.tunnelProperties;
    if (!properties?.tunnelId) {
        throw new Error(`No tunnel properties found in ${PROPERTIES_FILE}`);
    }
    return properties;
}

function buildUrl(properties, suffix, includePorts = false) {
    const base = new URL(properties.serviceUri);
    base.hostname = `${properties.clusterId}${base.hostname.substring(base.hostname.indexOf("."))}`;
    const url = `${base.toString().replace(/\/$/, "")}/tunnels/${properties.tunnelId}${suffix}`;
    const query = includePorts ? `api-version=${API_VERSION}&includePorts=true` : `api-version=${API_VERSION}`;
    return `${url}?${query}`;
}

async function request(url, method, body, token, headers = {}) {
    const response = await fetch(url, {
        method,
        headers: {
            "Authorization": `Tunnel ${token}`,
            "Content-Type": "application/json",
            ...headers
        },
        body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) {
        const text = await response.text();
        throw new Error(`${method} ${url} failed: ${response.status} ${text.slice(0, 200)}`);
    }
    if (response.status === 204) return null;
    return response.json();
}

function hasAnonymousConnect(port) {
    return (port?.accessControl?.entries || []).some(
        entry => entry.type === "Anonymous" && (entry.scopes || []).includes("connect")
    );
}

async function ensurePorts(properties) {
    const token = properties.managePortsAccessToken;
    const listUrl = buildUrl(properties, "/ports", true);
    const tunnel = await request(listUrl, "GET", null, token);
    const portList = tunnel.value || tunnel.ports || [];
    const ports = new Map(portList.map(port => [port.portNumber, port]));
    let created = 0;
    let updated = 0;

    for (let portNumber = FIRST_PORT; portNumber <= LAST_PORT; portNumber++) {
        const port = ports.get(portNumber);
        const portUrl = buildUrl(properties, `/ports/${portNumber}`, true);
        if (!port) {
            await request(portUrl, "PUT", {
                portNumber,
                labels: ["UserForwardedPort"],
                protocol: "http",
                options: { isGloballyAvailable: true },
                accessControl: { entries: [{ type: "Anonymous", subjects: [], scopes: ["connect"] }] }
            }, token, { "If-None-Match": "*" });
            console.log(`created tunnel port ${portNumber}`);
            created++;
            await sleep(150);
            continue;
        }
        if (!hasAnonymousConnect(port)) {
            const accessControl = port.accessControl || { entries: [] };
            accessControl.entries = (accessControl.entries || []).filter(entry => entry.type !== "Anonymous");
            accessControl.entries.push({ type: "Anonymous", subjects: [], scopes: ["connect"] });
            await request(portUrl, "PUT", {
                portNumber,
                labels: port.labels || ["UserForwardedPort"],
                protocol: port.protocol || "http",
                options: port.options || { isGloballyAvailable: true },
                accessControl: { entries: accessControl.entries.filter(entry => !entry.isInherited) }
            }, token, { "If-Match": "*" });
            console.log(`restored public access for ${portNumber}`);
            updated++;
            await sleep(150);
        }
    }

    return { created, updated };
}

function refreshRelay() {
    const refreshScript = path.join(SDK_DIR, "refresh.js");
    if (!fs.existsSync(refreshScript)) {
        console.log(`Relay refresh skipped (${refreshScript} not found).`);
        return;
    }
    console.log("Refreshing tunnel relay...");
    const result = spawnSync(process.execPath, [refreshScript], { cwd: SDK_DIR, stdio: "inherit" });
    if (result.status !== 0) {
        console.warn("Relay refresh reported an error; the ports were still updated.");
    }
}

(async () => {
    const properties = readTunnelProperties();
    const { created, updated } = await ensurePorts(properties);
    console.log(`Tunnel ports ready (${FIRST_PORT}-${LAST_PORT}): ${created} created, ${updated} re-published.`);
    if (REFRESH && (created || updated)) refreshRelay();
})().catch(error => {
    console.error("Failed to ensure public ports:", error.message);
    process.exit(1);
});
