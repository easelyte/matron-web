/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Contact-sheet feed. Checks the harness screenshots are named and sized exactly like the
 * design frames, then runs the design repo's own tools/contact-sheet/contact_sheet.py on them,
 * one sheet per platform shot, so each screenshot sits next to its frame.
 *
 *   node scripts/design/sheet.mjs [--look current|new] [--screen for-you]
 *
 * Output: .design-out/<look>/contact-sheet--<screen>--<platform>.html
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { DESIGN, OUT, ensureDesign, readJson } from "./lib.mjs";

/** Every PNG in `dir` must be a frame's name with the frame's size. Returns a list of problems. */
export async function checkNames(dir, screen, frames) {
    const problems = [];
    const byName = new Map(
        Object.entries(frames)
            .filter(([, f]) => f.screen === screen)
            .map(([key, f]) => [path.basename(key), f]),
    );
    for (const name of fs
        .readdirSync(dir)
        .filter((n) => n.endsWith(".png"))
        .sort()) {
        const f = byName.get(name);
        if (!f) {
            problems.push(`${name}: no frame has this name (want <state>--<platform>--<theme>.png)`);
            continue;
        }
        const { width, height } = await sharp(path.join(dir, name)).metadata();
        if (width !== f.width || height !== f.height)
            problems.push(`${name}: ${width}x${height}, frame is ${f.width}x${f.height}`);
    }
    return problems;
}

async function main() {
    const argv = process.argv.slice(2);
    const opt = (name, dflt) => {
        const i = argv.indexOf(`--${name}`);
        return i >= 0 ? argv[i + 1] : dflt;
    };
    const look = opt("look", "current");
    const screen = opt("screen", "for-you");
    ensureDesign();
    const frames = readJson(path.join(DESIGN, "frames", "frames.json")).frames;
    const dir = path.join(OUT, look, screen);
    if (!fs.existsSync(dir)) throw new Error(`${dir}: no screenshots; run scripts/design/shoot.mjs first`);
    const problems = await checkNames(dir, screen, frames);
    for (const p of problems) console.log(`  ${p}`);
    const platforms = [
        ...new Set(
            fs
                .readdirSync(dir)
                .filter((n) => n.endsWith(".png"))
                .map((n) => n.split("--")[1]),
        ),
    ].sort();
    for (const platform of platforms) {
        const out = path.join(OUT, look, `contact-sheet--${screen}--${platform}.html`);
        execFileSync(
            "python3",
            [
                path.join(DESIGN, "tools", "contact-sheet", "contact_sheet.py"),
                "--native",
                dir,
                "--screen",
                screen,
                "--platform",
                platform,
                "--out",
                out,
            ],
            { stdio: "inherit" },
        );
    }
    if (problems.length) {
        console.log(`${problems.length} screenshot(s) do not match a frame`);
        process.exitCode = 1;
    }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
