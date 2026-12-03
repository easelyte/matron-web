/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Determinism check: two folders of harness shots must hold the same files with the same
 * pixels. Chromium's anti-aliasing of rounded corners can move a channel by one step between
 * runs, so a channel may differ by at most MAX_STEP; anything more is a real difference
 * (a clock, font or animation leaking into the shot).
 *
 *   node scripts/design/same-pixels.mjs DIR_A DIR_B
 */

import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const MAX_STEP = 2;

/** Largest channel difference between two PNGs, or Infinity when their sizes differ. */
export async function maxStep(a, b) {
    const [x, y] = await Promise.all(
        [a, b].map((f) => sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
    );
    if (x.info.width !== y.info.width || x.info.height !== y.info.height) return Infinity;
    let max = 0;
    for (let i = 0; i < x.data.length; i++) max = Math.max(max, Math.abs(x.data[i] - y.data[i]));
    return max;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [a, b] = process.argv.slice(2);
    const names = new Set([...fs.readdirSync(a), ...fs.readdirSync(b)].filter((n) => n.endsWith(".png")));
    let bad = 0;
    for (const name of [...names].sort()) {
        const fa = path.join(a, name);
        const fb = path.join(b, name);
        if (!fs.existsSync(fa) || !fs.existsSync(fb)) {
            console.log(`${name}: only in one run`);
            bad++;
            continue;
        }
        const step = await maxStep(fa, fb);
        if (step > MAX_STEP) {
            console.log(`${name}: differs between runs (largest channel step ${step})`);
            bad++;
        }
    }
    console.log(`${names.size} shots compared, ${bad} differ`);
    if (bad) process.exitCode = 1;
}
