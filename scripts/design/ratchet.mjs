/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// `node scripts/design/ratchet.mjs` checks; `--update` rewrites the baseline to today's counts.
import { readFileSync, writeFileSync } from "node:fs";
import { compare, scan } from "./ratchet-lib.js";

const BASELINE = new URL("./ratchet-baseline.json", import.meta.url);
const current = scan();

if (process.argv.includes("--update")) {
    writeFileSync(BASELINE, `${JSON.stringify(current, null, 4)}\n`);
    console.log(`ratchet baseline updated: ${Object.keys(current).length} files`);
} else {
    const problems = compare(current, JSON.parse(readFileSync(BASELINE, "utf8")));
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exit(1);
    console.log("ratchet: no new hard-coded colour or spacing values");
}
