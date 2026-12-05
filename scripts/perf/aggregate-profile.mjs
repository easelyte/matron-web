/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Usage: node scripts/perf/aggregate-profile.mjs DIR [ASSETS]
// Attribute each sample's elapsed time to its leaf frame, not its callers.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// webpack's source-map reader, already installed as a build dependency.
const { SourceMapConsumer } = createRequire(require.resolve("webpack"))("source-map");
const [dir, assets = "webapp/assets"] = process.argv.slice(2);
const maps = new Map();
function original(frame) {
    const file = path.basename(frame.url);
    if (!maps.has(file)) {
        const map = path.join(assets, file + ".map");
        maps.set(file, fs.existsSync(map) ? new SourceMapConsumer(JSON.parse(fs.readFileSync(map))) : null);
    }
    return maps.get(file)?.originalPositionFor({ line: frame.lineNumber + 1, column: frame.columnNumber });
}
function add(table, key, ms) {
    table.set(key, (table.get(key) ?? 0) + ms);
}
function print(label, table) {
    console.log(label);
    for (const [key, ms] of [...table].sort((a, b) => b[1] - a[1]).slice(0, 25))
        console.log(ms.toFixed(1).padStart(9), key);
}
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".cpuprofile"))) {
    const profile = JSON.parse(fs.readFileSync(path.join(dir, file)));
    const nodes = new Map(profile.nodes.map((n) => [n.id, n.callFrame]));
    const functions = new Map(), sources = new Map();
    for (let i = 0; i < profile.samples.length; i++) {
        const frame = nodes.get(profile.samples[i]);
        const ms = profile.timeDeltas[i] / 1000;
        const mapped = original(frame);
        add(functions, `${mapped?.name ?? frame.functionName ?? "(anonymous)"} @ ${frame.url || "(native)"}:${frame.lineNumber + 1}:${frame.columnNumber}`, ms);
        add(sources, mapped?.source ?? (frame.url || frame.functionName || "(native)"), ms);
    }
    console.log("\n" + file);
    print("Self time by function / URL (ms)", functions);
    print("Self time by source file (ms)", sources);
}
