/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Checks that src/design/matron-tokens.css is exactly the web token file of the design commit
 * pinned in design.lock. The file is committed, so builds fetch nothing; this check (run in CI)
 * is the only place the design repository is read.
 *
 *   node scripts/design/check-tokens.mjs                 compare with the pinned commit
 *   node scripts/design/check-tokens.mjs --write         overwrite the committed file from it
 *   ... --design-dir PATH                                read from a local clone instead of GitHub
 *
 * To move to a newer design commit: change design.lock, run with --write, commit both.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const REPO = "Matronhq/matron-design";
const SOURCE = "generated/css/matron-tokens.css";
const TARGET = "src/design/matron-tokens.css";

const args = process.argv.slice(2);
const write = args.includes("--write");
const dirIndex = args.indexOf("--design-dir");
const designDir = dirIndex >= 0 ? args[dirIndex + 1] : undefined;

const lock = readFileSync("design.lock", "utf8").trim();
if (!/^[0-9a-f]{40}$/.test(lock)) {
    console.error("design.lock must hold one full 40-character commit hash");
    process.exit(1);
}

async function pinned() {
    if (designDir) {
        return execFileSync("git", ["-C", designDir, "show", `${lock}:${SOURCE}`], { encoding: "utf8" });
    }
    const url = `https://raw.githubusercontent.com/${REPO}/${lock}/${SOURCE}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`fetching ${url} failed: ${response.status}`);
    return response.text();
}

const expected = await pinned();
if (write) {
    writeFileSync(TARGET, expected);
    console.log(`${TARGET} written from ${REPO}@${lock.slice(0, 12)}`);
} else if (readFileSync(TARGET, "utf8") !== expected) {
    console.error(`${TARGET} differs from ${SOURCE} at ${REPO}@${lock}.`);
    console.error("Run `pnpm design:sync` and commit the result together with design.lock.");
    process.exit(1);
} else {
    console.log(`${TARGET} matches ${REPO}@${lock.slice(0, 12)}`);
}
