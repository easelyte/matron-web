/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Checks that the files this app copies from the design repository (the web token file and the
 * fixtures its tests render) are exactly those of the design commit pinned in design.lock. The
 * copies are committed, so builds and tests fetch nothing; this check (run in CI) is the only
 * place the design repository is read.
 *
 *   node scripts/design/sync.mjs                 compare with the pinned commit
 *   node scripts/design/sync.mjs --write         overwrite the committed copies from it
 *   ... --design-dir PATH                        read from a local clone instead of GitHub
 *
 * To move to a newer design commit: change design.lock, run with --write, commit both.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const REPO = "Matronhq/matron-design";
const FOR_YOU_FIXTURES = [
    "items",
    "state-detail-question",
    "state-empty",
    "state-list",
    "state-list-done",
    "state-list-spare",
    "state-no-recommendation",
    "state-row-menu",
    "state-search",
];
/** [path in the design repository, path here] */
const FILES = [
    ["generated/css/matron-tokens.css", "src/design/matron-tokens.css"],
    ...FOR_YOU_FIXTURES.map((name) => [`fixtures/for-you/${name}.json`, `test/fixtures/design/for-you/${name}.json`]),
];

const args = process.argv.slice(2);
const write = args.includes("--write");
const dirIndex = args.indexOf("--design-dir");
const designDir = dirIndex >= 0 ? args[dirIndex + 1] : undefined;

const lock = readFileSync("design.lock", "utf8").trim();
if (!/^[0-9a-f]{40}$/.test(lock)) {
    console.error("design.lock must hold one full 40-character commit hash");
    process.exit(1);
}

async function pinned(source) {
    if (designDir) {
        return execFileSync("git", ["-C", designDir, "show", `${lock}:${source}`], { encoding: "utf8" });
    }
    const url = `https://raw.githubusercontent.com/${REPO}/${lock}/${source}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`fetching ${url} failed: ${response.status}`);
    return response.text();
}

let stale = 0;
for (const [source, target] of FILES) {
    const expected = await pinned(source);
    if (write) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, expected);
    } else if (!existsSync(target) || readFileSync(target, "utf8") !== expected) {
        console.error(`${target} differs from ${source} at ${REPO}@${lock}.`);
        stale += 1;
    }
}
if (write) {
    console.log(`${FILES.length} files written from ${REPO}@${lock.slice(0, 12)}`);
} else if (stale) {
    console.error("Run `pnpm design:sync` and commit the result together with design.lock.");
    process.exit(1);
} else {
    console.log(`${FILES.length} files match ${REPO}@${lock.slice(0, 12)}`);
}
